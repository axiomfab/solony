import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, readCurrentBranchFast, resolveCanonicalRootFast } from './git-resolver.mjs';
import { cleanPromptText } from './brain-inspector.mjs';
import {
  readPersistedDefaultBranchStrategy,
  readPersistedIssueTracker,
  readPersistedIssueViews,
  readPersistedMilestoneSource,
  resolveEffectiveMilestoneSource
} from './initializers.mjs';
import {
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  buildPostConflictWrapUpState,
  clearSessionResolvingMergeConflict,
  extractSessionSummaryFromBrain,
  isMergeConflictResolutionCompleted,
  isSessionAlertSilenced,
  resolveEffectiveSessionProgress
} from './session-manager.mjs';
import {
  compareIssueKeys,
  computeIssuesVersion,
  enrichIssuesWithSessions,
  extractIssueKeyReferences,
  fetchGitHubIssues,
  getGitHubIssuesMeta,
  getGitHubIssuesVersion,
  getIssueKey,
  getRepoRemoteInfo,
  hasCachedGitHubIssues,
  parseIssueKey
} from './github-issues.mjs';
import {
  enrichIssuesWithMilestones,
  getWorkspaceLinearMilestones
} from './linear-milestones.mjs';
import { getWorkspaceLinearIssues } from './linear-issues.mjs';
import { buildCustomOrderMap, sortSessionsStably } from './card-ordering.mjs';
import { getWorkspaceArchiveWrapUpJobs, recoverOrphanedArchiveWrapUpJobs } from './archive-job-runner.mjs';
import { formatModelDisplayLabel, labelToModelId } from './worker-launcher.mjs';
import {
  buildProvisionalGitState,
  clearSessionGitStateCache,
  invalidateSessionGitStateCache,
  primeSessionGitStateCache,
  resolveSessionGitForRead
} from './state-hydration.mjs';

/**
 * Detects the Solony operating mode for a target workspace path:
 * - 'UNINITIALIZED' (Mode 0)
 * - 'WORKSPACE' (Mode 1: .solony/workspace.json present)
 * - 'PROGRAM' (Mode 2: .solony/program.json present)
 * @param {string} targetPath
 * @returns {{ mode: 'UNINITIALIZED' | 'WORKSPACE' | 'PROGRAM', canonicalRoot: string, worktreePath: string, isLinkedWorktree: boolean }}
 */
export function detectWorkspaceMode(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new TypeError('CRITICAL: targetPath must be a non-empty string.');
  }
  // Filesystem-only resolution: this runs on every 3s /api/state poll.
  const rootInfo = resolveCanonicalRootFast(targetPath);
  const { canonicalRoot, worktreePath, isLinkedWorktree } = rootInfo;

  const programFile = join(canonicalRoot, '.solony', 'program.json');
  const workspaceFile = join(canonicalRoot, '.solony', 'workspace.json');

  if (existsSync(programFile)) {
    return { mode: 'PROGRAM', canonicalRoot, worktreePath, isLinkedWorktree };
  }
  if (existsSync(workspaceFile)) {
    return { mode: 'WORKSPACE', canonicalRoot, worktreePath, isLinkedWorktree };
  }
  return { mode: 'UNINITIALIZED', canonicalRoot, worktreePath, isLinkedWorktree };
}

/**
 * Reads all JSON files from a directory cleanly, skipping temporary atomic files
 * (`.tmp`) and corrupted/NUL-filled files.
 * @param {string} dirPath
 * @returns {Array<object>}
 */
function readJsonDirectory(dirPath) {
  if (!existsSync(dirPath)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    if (entry.endsWith('.json') && !entry.startsWith('.')) {
      const fullPath = join(dirPath, entry);
      const parsed = readJsonSafe(fullPath, null);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        results.push(parsed);
      }
    }
  }
  return results;
}

// Tiered Git state TTL cache + background hydration live in state-hydration.mjs
// (each uncached resolution spawns 3-6 git processes, ~200-500ms on Windows).
export { clearSessionGitStateCache, invalidateSessionGitStateCache, primeSessionGitStateCache };

/**
 * Validates the optional board-read options and returns the hydration mode.
 * - `'sync'` (default): probes live git / `gh` synchronously (mutation responses need fresh state).
 * - `'background'`: returns cached/stored state immediately and refreshes live data asynchronously
 *   (used by the `/api/state` poll so cold starts render without waiting on subprocesses).
 * @param {object} options
 * @returns {'sync' | 'background'}
 */
function resolveHydrationMode(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.onProgress !== undefined && typeof options.onProgress !== 'function') {
    throw new TypeError('CRITICAL: options.onProgress must be a function when provided.');
  }
  if (options.hydration === undefined) return 'sync';
  if (options.hydration !== 'sync' && options.hydration !== 'background') {
    throw new TypeError("CRITICAL: options.hydration must be 'sync' or 'background'.");
  }
  return options.hydration;
}

function resolveIssuesMode(options) {
  if (options.issuesMode === undefined) return 'full';
  if (options.issuesMode !== 'full' && options.issuesMode !== 'summary') {
    throw new TypeError("CRITICAL: options.issuesMode must be 'full' or 'summary'.");
  }
  return options.issuesMode;
}

/**
 * Builds a lightweight issues summary + active-worker linked issue subset for lean `/api/state`
 * polling so large repositories (hundreds/thousands of issues) are not re-serialized every 3 seconds.
 * @param {Array<object>} rawIssues
 * @param {Array<object>} atomicProjects
 * @param {Array<object>} scratchSessions
 * @param {object|null} issuesMeta
 * @param {string|null} issuesVersion
 * @returns {{ linkedIssues: Array<object>, issuesSummary: object }}
 */
export function buildWorkspaceIssuesSummary(rawIssues, atomicProjects = [], scratchSessions = [], issuesMeta = null, issuesVersion = null) {
  if (!Array.isArray(rawIssues)) {
    throw new TypeError('CRITICAL: rawIssues must be an Array.');
  }
  if (!Array.isArray(atomicProjects)) {
    throw new TypeError('CRITICAL: atomicProjects must be an Array.');
  }
  if (!Array.isArray(scratchSessions)) {
    throw new TypeError('CRITICAL: scratchSessions must be an Array.');
  }
  if (issuesMeta !== null && issuesMeta !== undefined && (typeof issuesMeta !== 'object' || Array.isArray(issuesMeta))) {
    throw new TypeError('CRITICAL: issuesMeta must be a plain object, null, or undefined.');
  }

  const allKeysSet = new Set();
  const allNumbersSet = new Set();
  for (const iss of rawIssues) {
    if (!iss || typeof iss !== 'object') continue;
    try {
      allKeysSet.add(getIssueKey(iss));
    } catch { /* ignore */ }
    if (Number.isInteger(iss.number) && iss.number > 0) {
      allNumbersSet.add(iss.number);
    }
  }

  let topLevelOpenCount = 0;
  let topLevelClosedCount = 0;
  let loadedOpenCount = 0;
  let loadedClosedCount = 0;
  for (const iss of rawIssues) {
    if (!iss || typeof iss !== 'object') continue;
    const isClosed = String(iss.state || 'OPEN').toUpperCase() === 'CLOSED';
    if (isClosed) loadedClosedCount += 1;
    else loadedOpenCount += 1;
    const rawParentKey = typeof iss.parentIssueKey === 'string' && iss.parentIssueKey.trim() ? iss.parentIssueKey.trim() : null;
    const parentKey = rawParentKey ? (parseIssueKey(rawParentKey)?.key || rawParentKey.toUpperCase()) : null;
    const parentNum = Number(iss.parentIssueNumber);
    const fallbackParentKey = (Number.isInteger(parentNum) && parentNum > 0) ? `#${parentNum}` : null;
    const isChild = (parentKey && allKeysSet.has(parentKey))
      || (fallbackParentKey && allKeysSet.has(fallbackParentKey))
      || (Number.isInteger(parentNum) && parentNum > 0 && allNumbersSet.has(parentNum));
    if (!isChild) {
      if (isClosed) topLevelClosedCount += 1;
      else topLevelOpenCount += 1;
    }
  }

  const linkedKeySet = new Set();
  const linkedNumSet = new Set();
  for (const sess of [...atomicProjects, ...scratchSessions]) {
    if (!sess || typeof sess !== 'object') continue;
    const refs = [
      ...(Array.isArray(sess.issues) ? sess.issues : []),
      ...(sess.issue ? [sess.issue] : [])
    ];
    for (const ref of refs) {
      if (typeof ref === 'number' && Number.isInteger(ref) && ref > 0) {
        linkedKeySet.add(`#${ref}`);
        linkedNumSet.add(ref);
      } else if (typeof ref === 'string' && ref.trim()) {
        const direct = parseIssueKey(ref.trim());
        if (direct) {
          linkedKeySet.add(direct.key);
          if (direct.provider === 'github') linkedNumSet.add(direct.number);
        } else {
          for (const k of extractIssueKeyReferences(ref)) {
            linkedKeySet.add(k);
            const p = parseIssueKey(k);
            if (p && p.provider === 'github') linkedNumSet.add(p.number);
          }
        }
      }
    }
  }

  const linkedRaw = linkedKeySet.size > 0
    ? rawIssues.filter((iss) => {
        if (!iss || typeof iss !== 'object') return false;
        try {
          return linkedKeySet.has(getIssueKey(iss));
        } catch {
          return false;
        }
      })
    : [];
  const linkedIssues = linkedRaw.length > 0
    ? enrichIssuesWithSessions(linkedRaw, atomicProjects)
    : [];

  const openTruncated = Boolean(issuesMeta?.openTruncated);
  const closedTruncated = Boolean(issuesMeta?.closedTruncated);
  const openCount = (openTruncated && Number.isInteger(issuesMeta?.openCount))
    ? Math.max(issuesMeta.openCount, topLevelOpenCount)
    : topLevelOpenCount;
  const closedCount = (closedTruncated && Number.isInteger(issuesMeta?.closedCount))
    ? Math.max(issuesMeta.closedCount, topLevelClosedCount)
    : topLevelClosedCount;
  const version = (typeof issuesVersion === 'string' && issuesVersion.trim())
    ? issuesVersion.trim()
    : computeIssuesVersion(rawIssues, issuesMeta || null);

  return {
    linkedIssues,
    issuesSummary: {
      version,
      openCount,
      closedCount,
      topLevelOpenCount,
      topLevelClosedCount,
      loadedOpenCount,
      loadedClosedCount,
      openTruncated,
      closedTruncated,
      linkedIssueNumbers: Array.from(linkedNumSet).sort((a, b) => a - b),
      linkedIssueKeys: Array.from(linkedKeySet).sort(compareIssueKeys)
    }
  };
}

/**
 * Enriches a session record on read with the latest Antigravity annotation title (`pbtxt`),
 * prompt summary, subagent status, and live Git worktree status.
 * @param {object} sess
 * @param {Map|null} gitStateCache Per-request git result cache.
 * @param {object|null} inMemoryArchiveJobs
 * @param {'sync' | 'background'} hydration
 * @param {{ cold: boolean }} hydrationTracker Set to `cold: true` when provisional git data is returned.
 * @returns {object}
 */
function enrichSessionForRead(sess, gitStateCache, inMemoryArchiveJobs, hydration, hydrationTracker, workspaceRoot) {
  if (!sess || typeof sess.conversationId !== 'string') {
    return sess;
  }
  // Fast-path: sessions already marked archived or subagent on disk are immediately filtered out
  // by getWorkspaceBoardState, so scanning their brain/transcript files on every read only adds
  // hundreds of milliseconds of synchronous cold-start latency per workspace (#137).
  if (sess.isSubagent === true || sess.archived === true || sess.tier === 'ARCHIVED') {
    return {
      ...sess,
      git: buildProvisionalGitState(sess),
      isSubagent: Boolean(sess.isSubagent),
      archived: Boolean(sess.archived || sess.tier === 'ARCHIVED'),
      status: (sess.archived || sess.tier === 'ARCHIVED') ? 'ARCHIVED' : (sess.status || 'IDLE'),
      isWorking: false,
      isWaitingForUser: false
    };
  }
  const brainInfo = extractSessionSummaryFromBrain(
    sess.conversationId,
    sess.artifactDirectoryPath || null,
    null,
    null
  );
  const nowMs = Date.now();
  const sessUpdatedAtMs = sess.updatedAt ? new Date(sess.updatedAt).getTime() : 0;
  const hookWorkingRecent = Boolean(
    sess.isWorking &&
    Number.isFinite(sessUpdatedAtMs) &&
    sessUpdatedAtMs > 0 &&
    (nowMs - sessUpdatedAtMs < 180_000)
  );
  const isWorking = Boolean(brainInfo.isWorking || hookWorkingRecent);
  const lastUserInputMs = brainInfo.lastUserInputMs || sess.lastUserInputMs || 0;
  const {
    progress: resolvedProgress,
    checkpointStatus: resolvedCheckpointStatus,
    isWaitingForUser
  } = resolveEffectiveSessionProgress({
    storedProgress: sess.progress || null,
    storedStatus: sess.status || null,
    storedUpdatedAtMs: Number.isFinite(sessUpdatedAtMs) ? sessUpdatedAtMs : 0,
    brainProgress: brainInfo.derivedProgress || null,
    lastUserInputMs,
    isWorking,
    brainIsWaitingForUser: Boolean(brainInfo.isWaitingForUser)
  });
  const isSilenced = isSessionAlertSilenced({ ...sess, isWorking }, { nowMs, lastUserInputMs });
  const resolvedSessionStatus = (sess.archived || sess.status === 'ARCHIVED' || sess.tier === 'ARCHIVED')
    ? 'ARCHIVED'
    : (sess.tier === 'SCRATCH' || sess.tier === 'SCRATCH_LOCKED'
        ? (sess.status || 'IDLE')
        : resolvedCheckpointStatus);

  const isHiddenFromBoard = Boolean(
    sess.isSubagent || brainInfo.isSubagent || brainInfo.archived || sess.archived || sess.tier === 'ARCHIVED'
  );
  let liveGit;
  if (isHiddenFromBoard) {
    // Archived/subagent sessions are dropped from the board below; probing git for them
    // dominated cold-start time (dozens of archived sessions × 3-6 git spawns each).
    liveGit = buildProvisionalGitState(sess);
  } else {
    const gitRead = resolveSessionGitForRead(sess, {
      isWorking,
      hydration,
      requestCache: gitStateCache instanceof Map ? gitStateCache : undefined,
      nowMs,
      workspaceRoot
    });
    liveGit = gitRead.git;
    if (gitRead.cold) hydrationTracker.cold = true;
  }
  const storedSummary = typeof sess.summary === 'string' ? cleanPromptText(sess.summary) : '';
  const healedSummary = (
    storedSummary.endsWith('…') &&
    brainInfo.firstPrompt &&
    brainInfo.firstPrompt.startsWith(storedSummary.slice(0, -1))
  )
    ? brainInfo.firstPrompt
    : storedSummary;
  const storedLastPrompt = typeof sess.lastPrompt === 'string' ? cleanPromptText(sess.lastPrompt) : '';
  const resolvedLastPrompt = brainInfo.latestPrompt || storedLastPrompt || brainInfo.lastPrompt;
  const liveArchiveJob = (inMemoryArchiveJobs && typeof inMemoryArchiveJobs === 'object' && inMemoryArchiveJobs[sess.conversationId])
    ? inMemoryArchiveJobs[sess.conversationId]
    : null;
  let archiveWrapUp = liveArchiveJob
    ? { ...liveArchiveJob }
    : ((sess.archiveWrapUp && typeof sess.archiveWrapUp === 'object' && !Array.isArray(sess.archiveWrapUp))
        ? { ...sess.archiveWrapUp }
        : null);

  const storedResolvingRaw = sess.resolvingMergeConflict;
  const storedResolving = storedResolvingRaw === true
    || (Boolean(storedResolvingRaw) && typeof storedResolvingRaw === 'object' && !Array.isArray(storedResolvingRaw) && storedResolvingRaw.active !== false);
  const conflictStartedMs = Number(sess.mergeConflictResolution?.startedAtMs) || 0;
  const completedSinceConflictStart = isMergeConflictResolutionCompleted(resolvedProgress, {
    startedAtMs: conflictStartedMs
  });
  let effectiveResolvingMergeConflict = storedResolving;
  let finalProgress = resolvedProgress;
  if (storedResolving && (!isWorking || completedSinceConflictStart)) {
    effectiveResolvingMergeConflict = false;
    if (!isWorking && finalProgress && finalProgress.reason === MERGE_CONFLICT_RESOLVING_MESSAGE) {
      finalProgress = { ...finalProgress, reason: 'Merge conflict resolution turn completed.' };
    }
    if (archiveWrapUp && archiveWrapUp.status === 'RESOLVING_CONFLICT') {
      archiveWrapUp = buildPostConflictWrapUpState(
        archiveWrapUp,
        completedSinceConflictStart,
        new Date(nowMs).toISOString()
      );
    }
    if (workspaceRoot && !isHiddenFromBoard) {
      try {
        clearSessionResolvingMergeConflict(workspaceRoot, sess.conversationId, {
          nowMs,
          completed: completedSinceConflictStart
        });
      } catch {
        // Non-fatal read-time healing error
      }
    }
  }

  const storedModel = (typeof sess.model === 'string' && sess.model.trim() && sess.model.trim().toLowerCase() !== 'default')
    ? sess.model.trim()
    : null;
  const storedModelLabel = (typeof sess.modelLabel === 'string' && sess.modelLabel.trim())
    ? sess.modelLabel.trim()
    : null;
  const switchedModelId = brainInfo.detectedModelFromSwitch && brainInfo.detectedModelLabel
    ? (labelToModelId(brainInfo.detectedModelLabel) || brainInfo.detectedModel || null)
    : null;
  const resolvedModel = brainInfo.detectedModelFromSwitch
    ? (switchedModelId || storedModel)
    : (storedModel || brainInfo.detectedModel || (brainInfo.detectedModelLabel ? labelToModelId(brainInfo.detectedModelLabel) : null) || null);
  const resolvedModelLabel = brainInfo.detectedModelFromSwitch
    ? (brainInfo.detectedModelLabel || (resolvedModel ? formatModelDisplayLabel(resolvedModel) : null) || storedModelLabel)
    : (storedModelLabel || brainInfo.detectedModelLabel || (resolvedModel ? formatModelDisplayLabel(resolvedModel) : null) || null);

  return {
    ...sess,
    ...(liveGit.cleanedBranch && !sess.cleanedBranch ? { cleanedBranch: liveGit.cleanedBranch } : {}),
    git: liveGit,
    summary: brainInfo.annotationTitle || healedSummary || brainInfo.summary,
    annotationTitle: brainInfo.annotationTitle || sess.annotationTitle || '',
    lastPrompt: resolvedLastPrompt,
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(resolvedModelLabel ? { modelLabel: resolvedModelLabel } : {}),
    resolvingMergeConflict: Boolean(effectiveResolvingMergeConflict),
    archiveWrapUp,
    isSubagent: Boolean(sess.isSubagent || brainInfo.isSubagent),
    parentConversationId: sess.parentConversationId || brainInfo.parentConversationId || null,
    pinned: Boolean(brainInfo.pinned || sess.pinned),
    archived: Boolean(brainInfo.archived || sess.archived || sess.tier === 'ARCHIVED'),
    artifactCount: brainInfo.artifactCount || sess.artifactCount || (Array.isArray(brainInfo.artifacts) && brainInfo.artifacts.length > 0 ? brainInfo.artifacts.length : (Array.isArray(sess.artifacts) ? sess.artifacts.length : (sess.artifacts && typeof sess.artifacts === 'object' ? Object.keys(sess.artifacts).length : 0))) || 0,
    artifacts: (Array.isArray(brainInfo.artifacts) && brainInfo.artifacts.length > 0)
      ? brainInfo.artifacts
      : (Array.isArray(sess.artifacts)
          ? sess.artifacts
          : (sess.artifacts && typeof sess.artifacts === 'object' ? Object.keys(sess.artifacts).sort() : [])),
    status: resolvedSessionStatus,
    progress: finalProgress,
    isWorking,
    isWaitingForUser,
    lastUserInputMs,
    silencedUntil: sess.silencedUntil || null,
    silencedAt: sess.silencedAt || null,
    isSilenced
  };
}

/**
 * Aggregates the complete Workspace Board State (Mode 1), including GitHub Issues,
 * Atomic Projects, and Scratch Sessions.
 * Automatically filters out child subagent sessions and removes stale subagent files.
 * Gracefully ignores any legacy `.solony/projects/*.json` files and treats legacy `clusterId`
 * or `tier: "CLUSTER"` session records cleanly as `ATOMIC`.
 * @param {string} canonicalRoot
 * @param {{ hydration?: 'sync' | 'background' }} [options={}] With `hydration: 'background'` the
 *   result never waits on `git`/`gh` subprocesses and carries `hydrating: true` while live data is
 *   still being fetched.
 * @returns {object}
 */
export function getWorkspaceBoardState(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const hydration = resolveHydrationMode(options);
  const issuesMode = resolveIssuesMode(options);
  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }

  let workspace = readJsonSafe(workspaceFile, null);
  if (!workspace || typeof workspace !== 'object') {
    const folderName = basename(root) || 'Workspace';
    workspace = {
      schemaVersion: '0.2.0',
      workspaceId: folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'workspace',
      name: folderName,
      enabled: true,
      description: ''
    };
    writeJsonAtomic(workspaceFile, workspace);
  }
  const { roadmap: _legacyRoadmap, roadmapFile: _legacyRoadmapFile, ...cleanWorkspace } = workspace;
  cleanWorkspace.defaultBranchStrategy = readPersistedDefaultBranchStrategy(cleanWorkspace.defaultBranchStrategy);
  cleanWorkspace.milestoneSource = readPersistedMilestoneSource(cleanWorkspace.milestoneSource);
  cleanWorkspace.issueTracker = readPersistedIssueTracker(cleanWorkspace.issueTracker);
  const normalizedIssueViews = readPersistedIssueViews(cleanWorkspace.issueViews);
  if (normalizedIssueViews.length > 0) {
    cleanWorkspace.issueViews = normalizedIssueViews;
  } else {
    delete cleanWorkspace.issueViews;
  }

  const sessionsDir = join(root, '.solony', 'sessions');
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
  const gitStateCache = new Map();
  const hydrationTracker = { cold: false };
  if (onProgress) {
    onProgress({ phase: 'sessions', label: 'Scanning active sessions & brain state…', detail: cleanWorkspace.name || basename(root) });
  }
  recoverOrphanedArchiveWrapUpJobs(root);
  const inMemoryArchiveJobs = getWorkspaceArchiveWrapUpJobs(root);
  const enrichedAll = readJsonDirectory(sessionsDir).map((s) => enrichSessionForRead(s, gitStateCache, inMemoryArchiveJobs, hydration, hydrationTracker, root));

  const collectSafeIssues = (values) => {
    const keys = new Set();
    for (const val of values) {
      if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
        keys.add(`#${val}`);
      } else if (typeof val === 'string' && val.trim()) {
        const trimmed = val.trim();
        const direct = parseIssueKey(trimmed);
        if (direct) {
          keys.add(direct.key);
        } else {
          for (const k of extractIssueKeyReferences(trimmed)) {
            keys.add(k);
          }
        }
      }
    }
    return Array.from(keys).sort(compareIssueKeys);
  };

  // Filter out child subagents and archived conversations
  const rawSessions = [];
  for (const sess of enrichedAll) {
    if (sess.isSubagent) {
      const stalePath = join(sessionsDir, `${sess.conversationId}.json`);
      if (existsSync(stalePath)) {
        try {
          unlinkSync(stalePath);
        } catch {
          // ignore deletion race
        }
      }
      continue;
    }
    if (sess.archived) {
      continue;
    }
    const normalizedTier = sess.tier === 'CLUSTER' ? 'ATOMIC' : sess.tier;

    const storedIssues = collectSafeIssues([
      ...(Array.isArray(sess.issues) ? sess.issues : []),
      ...(sess.issue ? [sess.issue] : [])
    ]);
    const legacyTitleIssues = (!sess.issuesExplicit && !Array.isArray(sess.issues))
      ? collectSafeIssues([sess.annotationTitle || '', sess.title || ''])
      : [];
    const finalIssues = collectSafeIssues([...storedIssues, ...legacyTitleIssues]);
    const finalPrimaryIssue = finalIssues.length > 0 ? finalIssues[0] : null;
    const {
      clusterId: _legacyClusterId,
      roadmapItemId: _legacyRoadmapItemId,
      roadmapItemIds: _legacyRoadmapItemIds,
      ...cleanSess
    } = sess;
    rawSessions.push({
      ...cleanSess,
      tier: normalizedTier,
      issue: finalPrimaryIssue,
      issues: finalIssues,
      isMinimized: Boolean(cleanSess.isMinimized)
    });
  }

  const orderFile = join(root, '.solony', 'board-order.json');
  const customOrders = existsSync(orderFile) ? readJsonSafe(orderFile, null) : null;
  const activeOrderMap = Array.isArray(customOrders?.active) ? buildCustomOrderMap(customOrders.active) : null;
  const scratchOrderMap = Array.isArray(customOrders?.scratch) ? buildCustomOrderMap(customOrders.scratch) : null;

  const sortedRawSessions = sortSessionsStably(rawSessions);

  const sessionMap = new Map();
  for (const sess of sortedRawSessions) {
    if (sess && sess.conversationId) {
      sessionMap.set(sess.conversationId, sess);
    }
  }

  const archiveJobs = {};
  for (const [convId, job] of Object.entries(inMemoryArchiveJobs)) {
    if (sessionMap.has(convId)) {
      archiveJobs[convId] = { ...job };
    }
  }
  for (const sess of rawSessions) {
    if (sess.archiveWrapUp && !archiveJobs[sess.conversationId]) {
      if (
        sess.archiveWrapUp.active === true ||
        sess.archiveWrapUp.status === 'RESOLVING_CONFLICT' ||
        sess.archiveWrapUp.status === 'CONFLICT_RESOLVED' ||
        (typeof sess.archiveWrapUp.error === 'string' && sess.archiveWrapUp.error.trim())
      ) {
        archiveJobs[sess.conversationId] = {
          conversationId: sess.conversationId,
          ...sess.archiveWrapUp
        };
      }
    }
  }

  const atomicProjects = sortSessionsStably(sortedRawSessions.filter(
    (s) => s.tier === 'ATOMIC'
  ), { customOrderMap: activeOrderMap });

  const scratchSessions = sortSessionsStably(sortedRawSessions.filter(
    (s) => s.tier === 'SCRATCH' || s.tier === 'SCRATCH_LOCKED'
  ), { customOrderMap: scratchOrderMap });

  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }

  let rawIssues = [];
  let issuesMeta = null;
  let issuesVersion = null;
  let issuesCold = false;
  let effectiveMilestoneSource = 'github';
  let milestoneEnrichedIssues = [];
  let linearMilestonesMeta = null;

  if (cleanWorkspace.issueTracker === 'linear') {
    if (onProgress) {
      onProgress({ phase: 'issues', label: 'Loading Linear issues…', detail: cleanWorkspace.name || basename(root) });
    }
    let linearIssuesSnapshot = null;
    try {
      linearIssuesSnapshot = getWorkspaceLinearIssues(root, { linear: cleanWorkspace.linear || null });
    } catch {
      // Graceful degradation when Linear issues are unavailable
    }
    rawIssues = Array.isArray(linearIssuesSnapshot?.issues) ? linearIssuesSnapshot.issues : [];
    issuesMeta = linearIssuesSnapshot?.meta || null;
    issuesVersion = linearIssuesSnapshot?.version || computeIssuesVersion(rawIssues, issuesMeta);
    issuesCold = hydration === 'background' && !linearIssuesSnapshot && Boolean(
      cleanWorkspace.linear && (cleanWorkspace.linear.team || cleanWorkspace.linear.project)
    );
    effectiveMilestoneSource = 'linear';
    milestoneEnrichedIssues = rawIssues;
    if (linearIssuesSnapshot) {
      linearMilestonesMeta = {
        project: linearIssuesSnapshot.project || null,
        milestones: Array.isArray(linearIssuesSnapshot.milestones) ? linearIssuesSnapshot.milestones : [],
        fetchedAt: linearIssuesSnapshot.fetchedAt || null
      };
    }
  } else {
    if (onProgress) {
      onProgress({ phase: 'issues', label: 'Loading GitHub issues…', detail: cleanWorkspace.name || basename(root) });
    }
    issuesCold = hydration === 'background' && !hasCachedGitHubIssues(root);
    rawIssues = fetchGitHubIssues(root, { remoteInfo, nonBlocking: hydration === 'background' });
    issuesMeta = getGitHubIssuesMeta(root);
    issuesVersion = getGitHubIssuesVersion(root) || computeIssuesVersion(rawIssues, issuesMeta);

    effectiveMilestoneSource = resolveEffectiveMilestoneSource(
      cleanWorkspace.milestoneSource,
      cleanWorkspace.linear || null
    );
    let linearSnapshot = null;
    if (effectiveMilestoneSource === 'linear') {
      try {
        linearSnapshot = getWorkspaceLinearMilestones(root, {
          linear: cleanWorkspace.linear || null,
          remoteInfo,
          nonBlocking: hydration === 'background'
        });
      } catch {
        // Graceful degradation when Linear milestones are unavailable
      }
    }
    milestoneEnrichedIssues = effectiveMilestoneSource === 'linear'
      ? enrichIssuesWithMilestones(rawIssues, linearSnapshot, { stripGitHubMilestones: true })
      : rawIssues;
    linearMilestonesMeta = (effectiveMilestoneSource === 'linear' && linearSnapshot)
      ? {
          project: linearSnapshot.project || null,
          milestones: Array.isArray(linearSnapshot.milestones) ? linearSnapshot.milestones : [],
          fetchedAt: linearSnapshot.fetchedAt || null
        }
      : null;
  }

  let workspaceIssuesPayload;
  if (issuesMode === 'summary') {
    const { linkedIssues, issuesSummary } = buildWorkspaceIssuesSummary(
      milestoneEnrichedIssues,
      atomicProjects,
      scratchSessions,
      issuesMeta,
      issuesVersion
    );
    workspaceIssuesPayload = {
      issues: linkedIssues,
      issuesSummary,
      issuesDecoupled: true,
      ...(issuesMeta ? { issuesMeta } : {})
    };
  } else {
    const issues = enrichIssuesWithSessions(milestoneEnrichedIssues, atomicProjects);
    workspaceIssuesPayload = {
      issues,
      issuesVersion,
      ...(issuesMeta ? { issuesMeta } : {})
    };
  }

  return {
    mode: 'WORKSPACE',
    canonicalRoot: root,
    workspace: {
      ...cleanWorkspace,
      effectiveMilestoneSource,
      ...workspaceIssuesPayload,
      ...(linearMilestonesMeta ? { linearMilestones: linearMilestonesMeta } : {}),
      currentBranch: readCurrentBranchFast(root),
      repoWebUrl: remoteInfo?.webUrl || null
    },
    atomicProjects,
    scratchSessions,
    archiveJobs,
    ...(hydration === 'background'
      ? {
          hydrating: hydrationTracker.cold || issuesCold,
          hydrationDetails: {
            git: hydrationTracker.cold,
            issues: issuesCold
          }
        }
      : {})
  };
}

function buildProgramWorkspaceRollup(entry, hydration, issuesMode = 'full') {
  const wsPath = entry.path ? normalizePath(entry.path) : '';
  const wsConfigPath = wsPath ? join(wsPath, '.solony', 'workspace.json') : '';
  if (!wsPath || !existsSync(wsConfigPath)) {
    return {
      ...entry,
      workspaceId: entry.workspaceId || basename(wsPath) || 'unknown',
      name: entry.name || entry.workspaceId || basename(wsPath) || 'Unreachable Workspace',
      path: wsPath || entry.path || '',
      reachable: false,
      currentBranch: null,
      activeWorkersCount: 0,
      waitingForUserCount: 0,
      isWorking: false,
      board: null
    };
  }
  const board = getWorkspaceBoardState(wsPath, { hydration, issuesMode });
  const allActiveSessions = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
  const activeWorkersCount = allActiveSessions.length;
  const waitingForUserCount = allActiveSessions.filter(
    (s) => s && !s.isWorking && Boolean(s.isWaitingForUser) && !Boolean(s.isSilenced)
  ).length;
  const isWorking = allActiveSessions.some((a) => Boolean(a.isWorking));
  return {
    ...entry,
    workspaceId: board.workspace?.workspaceId || entry.workspaceId || basename(wsPath),
    name: board.workspace?.name || entry.name || entry.workspaceId || basename(wsPath),
    path: wsPath,
    reachable: true,
    currentBranch: board.workspace?.currentBranch ?? readCurrentBranchFast(wsPath),
    activeWorkersCount,
    waitingForUserCount,
    isWorking,
    board
  };
}

function finalizeProgramPortfolioState(root, program, workspaceRollups, hydration) {
  const totalActiveWorkers = workspaceRollups.reduce(
    (sum, w) => sum + (w && w.reachable ? (Number(w.activeWorkersCount) || 0) : 0),
    0
  );
  const activeWorkspaceCount = workspaceRollups.filter(
    (w) => w && w.reachable && (Number(w.activeWorkersCount) || 0) > 0
  ).length;
  const idleWorkspaceCount = workspaceRollups.filter(
    (w) => w && w.reachable && (Number(w.activeWorkersCount) || 0) === 0
  ).length;
  const totalWorkingNow = workspaceRollups.reduce((sum, w) => {
    if (!w || !w.reachable || !w.board) return sum;
    return sum + (w.board.atomicProjects || []).filter((a) => Boolean(a.isWorking)).length;
  }, 0);

  const archiveJobs = {};
  for (const w of workspaceRollups) {
    if (w && w.reachable && w.board && w.board.archiveJobs && typeof w.board.archiveJobs === 'object') {
      Object.assign(archiveJobs, w.board.archiveJobs);
    }
  }

  return {
    mode: 'PROGRAM',
    programRoot: root,
    program,
    summary: {
      workspaceCount: workspaceRollups.length,
      activeWorkspaceCount,
      idleWorkspaceCount,
      totalActiveWorkers,
      totalWorkingNow
    },
    workspaces: workspaceRollups,
    crossWorkspaceDependencies: Array.isArray(program.crossWorkspaceDependencies)
      ? program.crossWorkspaceDependencies
      : [],
    archiveJobs,
    ...(hydration === 'background'
      ? {
          hydrating: workspaceRollups.some((w) => Boolean(w && w.board && w.board.hydrating)),
          hydrationDetails: {
            git: workspaceRollups.some((w) => Boolean(w && w.board && w.board.hydrationDetails && w.board.hydrationDetails.git)),
            issues: workspaceRollups.some((w) => Boolean(w && w.board && w.board.hydrationDetails && w.board.hydrationDetails.issues))
          }
        }
      : {})
  };
}

function readProgramManifestForPortfolio(programRoot) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  const root = normalizePath(programRoot);
  const programFile = join(root, '.solony', 'program.json');
  if (!existsSync(programFile)) {
    throw new Error(`CRITICAL: program.json not found at '${programFile}'.`);
  }
  let program = readJsonSafe(programFile, null);
  if (!program || typeof program !== 'object') {
    const folderName = basename(root) || 'Program HQ';
    program = {
      schemaVersion: '0.2.0',
      programId: folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'program-hq',
      name: `${folderName} Program`,
      objective: '',
      workspaces: [],
      crossWorkspaceDependencies: []
    };
    writeJsonAtomic(programFile, program);
  }
  return { root, program };
}

/**
 * Aggregates the Program HQ Portfolio State (Mode 2) across all enrolled Workspaces.
 * @param {string} programRoot
 * @param {{ hydration?: 'sync' | 'background', onProgress?: (stage: object) => void }} [options={}] Forwarded to {@link getWorkspaceBoardState}.
 * @returns {object}
 */
export function getProgramPortfolioState(programRoot, options = {}) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  const hydration = resolveHydrationMode(options);
  const issuesMode = resolveIssuesMode(options);
  const { root, program } = readProgramManifestForPortfolio(programRoot);
  const enrolled = Array.isArray(program.workspaces) ? program.workspaces : [];
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const workspaceRollups = enrolled.map((entry, idx) => {
    const wsPath = entry.path ? normalizePath(entry.path) : '';
    const displayName = entry.name || entry.workspaceId || basename(wsPath) || 'Workspace';
    if (onProgress) {
      onProgress({
        phase: 'workspaces',
        label: `Loading workspace ${idx + 1}/${enrolled.length}: ${displayName}…`,
        detail: displayName,
        workspaceIndex: idx + 1,
        workspaceTotal: enrolled.length,
        workspaceName: displayName
      });
    }
    return buildProgramWorkspaceRollup(entry, hydration, issuesMode);
  });

  return finalizeProgramPortfolioState(root, program, workspaceRollups, hydration);
}

/**
 * Async variant of {@link getProgramPortfolioState} that yields to the event loop between
 * enrolled workspaces so concurrent `/api/loading-status` polls can report live per-workspace progress.
 * @param {string} programRoot
 * @param {{ hydration?: 'sync' | 'background', onProgress?: (stage: object) => void }} [options={}]
 * @returns {Promise<object>}
 */
export async function getProgramPortfolioStateAsync(programRoot, options = {}) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  const hydration = resolveHydrationMode(options);
  const issuesMode = resolveIssuesMode(options);
  const { root, program } = readProgramManifestForPortfolio(programRoot);
  const enrolled = Array.isArray(program.workspaces) ? program.workspaces : [];
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const workspaceRollups = [];
  for (let idx = 0; idx < enrolled.length; idx += 1) {
    const entry = enrolled[idx];
    const wsPath = entry.path ? normalizePath(entry.path) : '';
    const displayName = entry.name || entry.workspaceId || basename(wsPath) || 'Workspace';
    if (onProgress) {
      onProgress({
        phase: 'workspaces',
        label: `Loading workspace ${idx + 1}/${enrolled.length}: ${displayName}…`,
        detail: displayName,
        workspaceIndex: idx + 1,
        workspaceTotal: enrolled.length,
        workspaceName: displayName
      });
    }
    await new Promise((resolve) => setImmediate(resolve));
    workspaceRollups.push(buildProgramWorkspaceRollup(entry, hydration, issuesMode));
  }

  return finalizeProgramPortfolioState(root, program, workspaceRollups, hydration);
}

/**
 * Enrolls an existing Solony workspace into a Program HQ (.solony/program.json).
 * Validates that the target path contains an initialized Solony workspace (.solony/workspace.json)
 * and persists `{ workspaceId, name, path }` in `.solony/program.json`.
 * @param {string} programRoot
 * @param {{ path: string, priority?: string }} options
 * @returns {object} Updated Program HQ portfolio state
 */
export function enrollWorkspaceInProgram(programRoot, options) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.path !== 'string' || !options.path.trim()) {
    throw new TypeError('CRITICAL: options.path must be a non-empty string.');
  }
  if (options.priority !== undefined && options.priority !== null && (typeof options.priority !== 'string' || !options.priority.trim())) {
    throw new TypeError('CRITICAL: options.priority must be a non-empty string when provided.');
  }

  const root = normalizePath(programRoot);
  const programFile = join(root, '.solony', 'program.json');
  if (!existsSync(programFile)) {
    throw new Error(`CRITICAL: program.json not found at '${programFile}'.`);
  }

  const targetRootInfo = resolveCanonicalRootFast(options.path.trim());
  const wsCanonicalRoot = targetRootInfo.canonicalRoot;
  const wsConfigFile = join(wsCanonicalRoot, '.solony', 'workspace.json');
  if (!existsSync(wsConfigFile)) {
    throw new Error(`CRITICAL: Target path '${wsCanonicalRoot}' does not contain an initialized Solony workspace (.solony/workspace.json).`);
  }

  const wsConfig = readJsonSafe(wsConfigFile, null);
  if (!wsConfig || typeof wsConfig !== 'object' || Array.isArray(wsConfig)) {
    throw new Error(`CRITICAL: Invalid or corrupted .solony/workspace.json at '${wsConfigFile}'.`);
  }

  const folderName = basename(wsCanonicalRoot) || 'workspace';
  const workspaceId = (typeof wsConfig.workspaceId === 'string' && wsConfig.workspaceId.trim())
    ? wsConfig.workspaceId.trim()
    : (folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'workspace');
  const workspaceName = (typeof wsConfig.name === 'string' && wsConfig.name.trim())
    ? wsConfig.name.trim()
    : folderName;
  const priority = (typeof options.priority === 'string' && options.priority.trim())
    ? options.priority.trim()
    : 'P1';

  const program = readJsonSafe(programFile, null);
  if (!program || typeof program !== 'object' || Array.isArray(program)) {
    throw new Error(`CRITICAL: Invalid or corrupted program.json at '${programFile}'.`);
  }

  const existingList = Array.isArray(program.workspaces) ? [...program.workspaces] : [];
  const nextEntry = {
    workspaceId,
    name: workspaceName,
    path: wsCanonicalRoot,
    priority,
    active: true
  };

  const existingIdx = existingList.findIndex(
    (entry) => entry && (entry.workspaceId === workspaceId || (entry.path && normalizePath(entry.path) === wsCanonicalRoot))
  );
  if (existingIdx >= 0) {
    existingList[existingIdx] = {
      ...existingList[existingIdx],
      ...nextEntry
    };
  } else {
    existingList.push(nextEntry);
  }

  const updatedProgram = {
    ...program,
    workspaces: existingList
  };
  writeJsonAtomic(programFile, updatedProgram);

  return getProgramPortfolioState(root);
}

/**
 * Un-enrolls / removes a workspace from a Program HQ (.solony/program.json) by workspaceId.
 * @param {string} programRoot
 * @param {{ workspaceId: string }} options
 * @returns {object} Updated Program HQ portfolio state
 */
export function removeWorkspaceFromProgram(programRoot, options) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.workspaceId !== 'string' || !options.workspaceId.trim()) {
    throw new TypeError('CRITICAL: options.workspaceId must be a non-empty string.');
  }

  const root = normalizePath(programRoot);
  const programFile = join(root, '.solony', 'program.json');
  if (!existsSync(programFile)) {
    throw new Error(`CRITICAL: program.json not found at '${programFile}'.`);
  }

  const program = readJsonSafe(programFile, null);
  if (!program || typeof program !== 'object' || Array.isArray(program)) {
    throw new Error(`CRITICAL: Invalid or corrupted program.json at '${programFile}'.`);
  }

  const targetId = options.workspaceId.trim();
  const existingList = Array.isArray(program.workspaces) ? program.workspaces : [];
  const filteredList = existingList.filter((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    return entry.workspaceId !== targetId;
  });

  if (filteredList.length === existingList.length) {
    throw new Error(`CRITICAL: Workspace '${targetId}' is not enrolled in program '${program.programId || root}'.`);
  }

  const updatedProgram = {
    ...program,
    workspaces: filteredList
  };
  writeJsonAtomic(programFile, updatedProgram);

  return getProgramPortfolioState(root);
}

/**
 * Reorders enrolled workspaces in a Program HQ (.solony/program.json) according to `orderedIds`.
 * Any enrolled workspaces not present in `orderedIds` (e.g., hidden idle workspaces) are preserved
 * in their relative order after the reordered entries.
 * @param {string} programRoot
 * @param {{ orderedIds: string[] }} options
 * @returns {object} Updated Program HQ portfolio state
 */
export function reorderProgramWorkspaces(programRoot, options) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (!Array.isArray(options.orderedIds) || options.orderedIds.length === 0) {
    throw new TypeError('CRITICAL: options.orderedIds must be a non-empty Array.');
  }

  const seenIds = new Set();
  const cleanIds = [];
  for (let i = 0; i < options.orderedIds.length; i += 1) {
    const id = options.orderedIds[i];
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError(`CRITICAL: orderedIds[${i}] must be a non-empty string.`);
    }
    const trimmed = id.trim();
    if (!seenIds.has(trimmed)) {
      seenIds.add(trimmed);
      cleanIds.push(trimmed);
    }
  }

  const root = normalizePath(programRoot);
  const programFile = join(root, '.solony', 'program.json');
  if (!existsSync(programFile)) {
    throw new Error(`CRITICAL: program.json not found at '${programFile}'.`);
  }

  const program = readJsonSafe(programFile, null);
  if (!program || typeof program !== 'object' || Array.isArray(program)) {
    throw new Error(`CRITICAL: Invalid or corrupted program.json at '${programFile}'.`);
  }

  const existingList = Array.isArray(program.workspaces) ? program.workspaces : [];
  const byId = new Map();
  for (const entry of existingList) {
    if (entry && typeof entry === 'object' && typeof entry.workspaceId === 'string' && entry.workspaceId.trim()) {
      byId.set(entry.workspaceId.trim(), entry);
    }
  }

  const reordered = [];
  const placedIds = new Set();
  for (const id of cleanIds) {
    if (byId.has(id)) {
      reordered.push(byId.get(id));
      placedIds.add(id);
    }
  }

  for (const entry of existingList) {
    const id = entry && typeof entry === 'object' && typeof entry.workspaceId === 'string'
      ? entry.workspaceId.trim()
      : '';
    if (!id || !placedIds.has(id)) {
      reordered.push(entry);
    }
  }

  const updatedProgram = {
    ...program,
    workspaces: reordered
  };
  writeJsonAtomic(programFile, updatedProgram);

  return getProgramPortfolioState(root);
}
