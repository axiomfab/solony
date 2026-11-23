import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, resolveCanonicalRootFast } from './git-resolver.mjs';
import { isRoadmapItemShipped, loadWorkspaceRoadmap, readRoadmapItemInDir, resolveRoadmapFilePath } from './roadmap-markdown.mjs';
import { cleanPromptText } from './brain-inspector.mjs';
import {
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  buildPostConflictWrapUpState,
  clearSessionResolvingMergeConflict,
  extractSessionSummaryFromBrain,
  isMergeConflictResolutionCompleted,
  isSessionAlertSilenced,
  normalizeSessionRoadmapIds,
  resolveEffectiveSessionProgress
} from './session-manager.mjs';
import { enrichIssuesWithSessions, enrichMilestonesWithIssues, extractIssueReferences, fetchGitHubIssues, getRepoRemoteInfo, hasCachedGitHubIssues, normalizeSessionIssues } from './github-issues.mjs';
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
  if (options.hydration === undefined) return 'sync';
  if (options.hydration !== 'sync' && options.hydration !== 'background') {
    throw new TypeError("CRITICAL: options.hydration must be 'sync' or 'background'.");
  }
  return options.hydration;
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
 * Aggregates the complete Workspace Board State (Mode 1), including reverse-indexed Roadmap,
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
      description: '',
      roadmap: []
    };
    writeJsonAtomic(workspaceFile, workspace);
  }
  const sessionsDir = join(root, '.solony', 'sessions');
  const gitStateCache = new Map();
  const hydrationTracker = { cold: false };
  recoverOrphanedArchiveWrapUpJobs(root);
  const inMemoryArchiveJobs = getWorkspaceArchiveWrapUpJobs(root);
  const enrichedAll = readJsonDirectory(sessionsDir).map((s) => enrichSessionForRead(s, gitStateCache, inMemoryArchiveJobs, hydration, hydrationTracker, root));

  const { displayPath: roadmapFileDisplay } = resolveRoadmapFilePath(root, workspace);
  const rawRoadmap = loadWorkspaceRoadmap(root, workspace);
  const milestoneIssuesMap = new Map();
  for (const item of rawRoadmap) {
    const itemIssues = extractIssueReferences(item.title || '').map((n) => `#${n}`);
    if (itemIssues.length > 0) {
      milestoneIssuesMap.set(item.id, itemIssues);
    }
    for (const st of item.subTasks || []) {
      const subIssues = extractIssueReferences(`${st.title || ''} ${st.description || ''}`).map((n) => `#${n}`);
      if (subIssues.length > 0) {
        milestoneIssuesMap.set(st.id, subIssues);
        if (itemIssues.length === 0) {
          const combinedParent = normalizeSessionIssues([...(milestoneIssuesMap.get(item.id) || []), ...subIssues]);
          milestoneIssuesMap.set(item.id, combinedParent);
        }
      } else if (itemIssues.length > 0) {
        milestoneIssuesMap.set(st.id, itemIssues);
      }
    }
  }

  const collectSafeIssues = (values) => {
    const nums = new Set();
    for (const val of values) {
      if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
        nums.add(val);
      } else if (typeof val === 'string' && val.trim()) {
        const trimmed = val.trim();
        if (/^[1-9]\d*$/.test(trimmed)) {
          nums.add(Number.parseInt(trimmed, 10));
        } else {
          for (const n of extractIssueReferences(trimmed)) {
            nums.add(n);
          }
        }
      }
    }
    return Array.from(nums).sort((a, b) => a - b).map((n) => `#${n}`);
  };

  // Filter out child subagents and archived conversations
  const worktreeRoadmapCache = new Map();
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
    let finalRoadmapIds = [];
    try {
      const fromArr = Array.isArray(sess.roadmapItemIds) ? normalizeSessionRoadmapIds(sess.roadmapItemIds) : [];
      const fromPrimary = typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim()
        ? normalizeSessionRoadmapIds([sess.roadmapItemId.trim()])
        : [];
      finalRoadmapIds = fromArr.length > 0
        ? normalizeSessionRoadmapIds([...fromArr, ...fromPrimary])
        : fromPrimary;
    } catch {
      finalRoadmapIds = typeof sess.roadmapItemId === 'string' && sess.roadmapItemId.trim()
        ? [sess.roadmapItemId.trim()]
        : [];
    }
    const finalPrimaryRoadmap = finalRoadmapIds.length > 0 ? finalRoadmapIds[0] : null;

    const storedIssues = collectSafeIssues([
      ...(Array.isArray(sess.issues) ? sess.issues : []),
      ...(sess.issue ? [sess.issue] : [])
    ]);
    const legacyTitleIssues = (!sess.issuesExplicit && !Array.isArray(sess.issues))
      ? collectSafeIssues([sess.annotationTitle || '', sess.title || ''])
      : [];
    let finalIssues = collectSafeIssues([...storedIssues, ...legacyTitleIssues]);
    if (finalIssues.length === 0 && !sess.issuesExplicit && normalizedTier === 'ATOMIC' && finalRoadmapIds.length > 0) {
      finalIssues = collectSafeIssues(finalRoadmapIds.flatMap((rmId) => milestoneIssuesMap.get(rmId) || []));
    }
    const finalPrimaryIssue = finalIssues.length > 0 ? finalIssues[0] : null;
    const hasActiveWorktree = Boolean(
      sess.isLinkedWorktree
      && !sess.git?.worktreeCleaned
      && typeof sess.worktreePath === 'string'
      && sess.worktreePath.trim()
      && finalPrimaryRoadmap
    );
    const worktreeRoadmapShipped = hasActiveWorktree
      ? isRoadmapItemShipped(readRoadmapItemInDir(sess.worktreePath.trim(), finalPrimaryRoadmap, worktreeRoadmapCache))
      : false;
    const { clusterId: _legacyClusterId, ...cleanSess } = sess;
    rawSessions.push({
      ...cleanSess,
      tier: normalizedTier,
      roadmapItemId: finalPrimaryRoadmap,
      roadmapItemIds: finalRoadmapIds,
      worktreeRoadmapShipped,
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

  const sessionMatchesRoadmap = (proj, predicate) => {
    const ids = Array.isArray(proj.roadmapItemIds) && proj.roadmapItemIds.length > 0
      ? proj.roadmapItemIds
      : (proj.roadmapItemId ? [proj.roadmapItemId] : []);
    return ids.some(predicate);
  };

  const roadmap = rawRoadmap.map((item) => {
    const matchesItemOrChild = (rmId) => rmId === item.id || (typeof rmId === 'string' && rmId.startsWith(`${item.id}.`));
    const linkedAtomics = atomicProjects.filter((a) => sessionMatchesRoadmap(a, matchesItemOrChild));

    const enrichedSubTasks = (item.subTasks || []).map((st) => {
      const subLinked = atomicProjects.filter((a) => sessionMatchesRoadmap(a, (rmId) => rmId === st.id));
      let subPct = st.done ? 100 : 0;
      if (!st.done && subLinked.length > 0) {
        subPct = Math.round(subLinked.reduce((s, p) => s + (p.progress?.percent || 0), 0) / subLinked.length);
      }
      return {
        ...st,
        issues: collectSafeIssues(subLinked.flatMap((p) => [
          ...(Array.isArray(p.issues) ? p.issues : []),
          ...(p.issue ? [p.issue] : [])
        ])),
        progressPercent: subPct,
        linkedCount: subLinked.length,
        isWorking: subLinked.some((a) => Boolean(a.isWorking)),
        activeAtomicProjects: subLinked.map((a) => ({
          conversationId: a.conversationId,
          title: a.title,
          issue: a.issue,
          issues: Array.isArray(a.issues) ? a.issues : (a.issue ? [a.issue] : []),
          isWorking: Boolean(a.isWorking),
          ...(typeof a.model === 'string' && a.model.trim() ? { model: a.model.trim() } : {}),
          ...(typeof a.modelLabel === 'string' && a.modelLabel.trim() ? { modelLabel: a.modelLabel.trim() } : {}),
          progress: a.progress
        }))
      };
    });

    let derivedPercent = item.status === 'SHIPPED' ? 100 : 0;
    let subProgress = item.subProgress;

    if (enrichedSubTasks.length > 0) {
      const doneCount = enrichedSubTasks.filter((t) => t.done || t.progressPercent === 100).length;
      const total = enrichedSubTasks.length;
      const weightedSum = enrichedSubTasks.reduce((sum, t) => sum + (t.progressPercent || 0), 0);
      derivedPercent = item.status === 'SHIPPED' ? 100 : Math.round(weightedSum / total);
      subProgress = { percent: derivedPercent, done: doneCount, total };
    } else if (item.status !== 'SHIPPED' && linkedAtomics.length > 0) {
      derivedPercent = Math.round(
        linkedAtomics.reduce((sum, p) => sum + (p.progress?.percent || 0), 0) / linkedAtomics.length
      );
    }

    const effectiveStatus = item.status === 'SHIPPED'
      ? 'SHIPPED'
      : (derivedPercent > 0 || linkedAtomics.length > 0 ? 'IN_PROGRESS' : item.status);

    return {
      ...item,
      status: effectiveStatus,
      subTasks: enrichedSubTasks,
      subProgress,
      progress: { percent: derivedPercent, source: 'DERIVED' },
      isWorking: linkedAtomics.some((a) => Boolean(a.isWorking)),
      activeAtomicProjects: linkedAtomics.map((a) => ({
        conversationId: a.conversationId,
        title: a.title,
        issue: a.issue,
        issues: Array.isArray(a.issues) ? a.issues : (a.issue ? [a.issue] : []),
        isWorking: Boolean(a.isWorking),
        ...(typeof a.model === 'string' && a.model.trim() ? { model: a.model.trim() } : {}),
        ...(typeof a.modelLabel === 'string' && a.modelLabel.trim() ? { modelLabel: a.modelLabel.trim() } : {}),
        progress: a.progress
      }))
    };
  });

  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  const issuesCold = hydration === 'background' && !hasCachedGitHubIssues(root);
  const rawIssues = fetchGitHubIssues(root, { remoteInfo, nonBlocking: hydration === 'background' });
  const enrichedRoadmap = enrichMilestonesWithIssues(roadmap, rawIssues, remoteInfo);
  const issues = enrichIssuesWithSessions(rawIssues, atomicProjects, enrichedRoadmap);

  return {
    mode: 'WORKSPACE',
    canonicalRoot: root,
    workspace: {
      ...workspace,
      roadmapFile: roadmapFileDisplay,
      roadmap: enrichedRoadmap,
      issues,
      repoWebUrl: remoteInfo?.webUrl || null
    },
    atomicProjects,
    scratchSessions,
    archiveJobs,
    ...(hydration === 'background' ? { hydrating: hydrationTracker.cold || issuesCold } : {})
  };
}

/**
 * Aggregates the Program HQ Portfolio State (Mode 2) across all enrolled Workspaces.
 * @param {string} programRoot
 * @param {{ hydration?: 'sync' | 'background' }} [options={}] Forwarded to {@link getWorkspaceBoardState}.
 * @returns {object}
 */
export function getProgramPortfolioState(programRoot, options = {}) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  const hydration = resolveHydrationMode(options);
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
  const enrolled = Array.isArray(program.workspaces) ? program.workspaces : [];

  const workspaceRollups = enrolled.map((entry) => {
    const wsPath = entry.path ? normalizePath(entry.path) : '';
    const wsConfigPath = wsPath ? join(wsPath, '.solony', 'workspace.json') : '';
    if (!wsPath || !existsSync(wsConfigPath)) {
      return {
        ...entry,
        workspaceId: entry.workspaceId || basename(wsPath) || 'unknown',
        name: entry.name || entry.workspaceId || basename(wsPath) || 'Unreachable Workspace',
        path: wsPath || entry.path || '',
        reachable: false,
        activeWorkersCount: 0,
        waitingForUserCount: 0,
        isWorking: false,
        board: null
      };
    }
    const board = getWorkspaceBoardState(wsPath, { hydration });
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
      activeWorkersCount,
      waitingForUserCount,
      isWorking,
      board
    };
  });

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
      ? { hydrating: workspaceRollups.some((w) => Boolean(w && w.board && w.board.hydrating)) }
      : {})
  };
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
