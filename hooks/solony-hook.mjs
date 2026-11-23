import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isArchiveOwnerProcessRunning } from '../src/core/archive-job-runner.mjs';
import { readJsonSafe, writeJsonAtomic } from '../src/core/fs-atomic.mjs';
import {
  ensureRoadmapWorktree,
  getGitMetadata,
  normalizePath,
  resolveCanonicalRootFast
} from '../src/core/git-resolver.mjs';
import {
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  buildPostConflictWrapUpState,
  detectSubagentFromBrain,
  evaluateAutoElevation,
  extractSessionSummaryFromBrain,
  harvestArtifactMetadata,
  isMergeConflictResolutionCompleted,
  resolveEffectiveSessionProgress,
  writeScratchSession
} from '../src/core/session-manager.mjs';
import { loadWorkspaceRoadmap } from '../src/core/roadmap-markdown.mjs';
import { normalizeSessionIssues } from '../src/core/github-issues.mjs';
import { formatWorkerSessionTitle, syncAnnotationTitle } from '../src/core/worker-launcher.mjs';

/** Heartbeat interval: `PreInvocation` rewrites the session file at most this often while working. */
const HEARTBEAT_INTERVAL_MS = 30_000;

/**
 * Builds the one-time `[Solony Git Notice]` shown after a session's worktree was merged and pruned.
 * @param {object} session
 * @param {string} canonicalRoot
 * @returns {string}
 */
export function buildPrunedWorktreeNotice(session, canonicalRoot) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null object.');
  }
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const cleanedBranchName = session.cleanedBranch || session.git?.cleanedBranch || 'feature branch';
  const cleanedWtPath = session.cleanedWorktreePath || `${canonicalRoot}/.solony/worktrees`;
  const mainBranch = session.git?.branch || 'main';
  return `[Solony Git Notice] Your isolated worktree ("${cleanedWtPath}") and branch ("${cleanedBranchName}") have been merged and pruned. You are now on "${mainBranch}" in the canonical root ("${canonicalRoot}"). Execute all file changes and shell commands inside "${canonicalRoot}".`;
}

/**
 * Short per-invocation reminder delivered as an `ephemeralMessage` (never persisted in the transcript).
 */
export const CHECKPOINT_RULE_MESSAGE = '[Solony Checkpoint Rule] Whenever you complete a stage, milestone, or deliverable in this turn (or when asked to estimate progress), call `solony_set_progress` (preferred) or include a single line at the end of your response: [Solony Progress: <0-100>% | <IN_PROGRESS|WAITING_FOR_USER|BLOCKED|COMPLETED> — <1-sentence justification>].';

/**
 * Builds the key describing which project context the agent has been told about.
 * A change in tier, milestone, or linked worktree changes the key and
 * triggers exactly one `[Solony Active Project Context]` injection.
 * @param {object} session
 * @returns {string}
 */
export function buildSessionContextKey(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null object.');
  }
  if (typeof session.tier !== 'string' || !session.tier.trim()) {
    throw new TypeError('CRITICAL: session.tier must be a non-empty string.');
  }
  const worktree = session.isLinkedWorktree && typeof session.worktreePath === 'string' ? session.worktreePath : '';
  return [session.tier, session.roadmapItemId || '', worktree].join('|');
}

/**
 * Builds the one-time `[Solony Active Project Context]` system message for an ATOMIC session.
 * @param {object} session
 * @param {string} canonicalRoot
 * @returns {string}
 */
export function buildActiveProjectContextMessage(session, canonicalRoot) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null object.');
  }
  if (typeof session.conversationId !== 'string' || !session.conversationId.trim()) {
    throw new TypeError('CRITICAL: session.conversationId must be a non-empty string.');
  }
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  let resolvedIssues = [];
  try {
    const fromArray = Array.isArray(session.issues) ? normalizeSessionIssues(session.issues) : [];
    const fromScalar = session.issue ? normalizeSessionIssues(session.issue) : [];
    resolvedIssues = normalizeSessionIssues([...fromArray, ...fromScalar]);
  } catch {
    resolvedIssues = session.issue ? [String(session.issue)] : [];
  }
  const issueAssignment = resolvedIssues.length > 1
    ? `Issues: ${resolvedIssues.join(', ')}`
    : (resolvedIssues.length === 1 ? `Issue: ${resolvedIssues[0]}` : null);

  const assignment = [
    session.roadmapItemId ? `Roadmap Milestone: ${session.roadmapItemId}` : null,
    issueAssignment
  ].filter(Boolean).join(' | ');

  const lines = [
    '[Solony Active Project Context] This conversation is tracked as an Atomic Project on the Solony board.',
    `- Title: ${session.title || session.summary || `Session ${session.conversationId.slice(0, 8)}`}`,
    assignment ? `- ${assignment}` : null,
    `- Session file: ${canonicalRoot}/.solony/sessions/${session.conversationId}.json`,
    `- Mandatory Progress Reporting: Call \`solony_set_progress\` (workspacePath="${canonicalRoot}", conversationId="${session.conversationId}") when starting work (IN_PROGRESS), at meaningful intermediate milestones (~every 10–20% or each completed sub-step) with a concise 1-sentence reason, and upon completion (100, COMPLETED) before concluding.`
  ];
  if (session.isLinkedWorktree && typeof session.worktreePath === 'string' && session.worktreePath) {
    const branch = session.git && typeof session.git.branch === 'string' ? session.git.branch : 'unknown';
    lines.push(`[Solony Worktree Isolation] Dedicated Git worktree active at "${session.worktreePath}" on branch "${branch}". Execute all file changes and shell commands for this project inside "${session.worktreePath}". Commit your completed changes to "${branch}" and leave merging into main to the user via the Solony UI.`);
  }
  return lines.filter(Boolean).join('\n');
}

/**
 * Reads a session JSON file, returning `null` when it is missing, empty, or corrupted
 * (callers fall back to the slow path, which recreates or reports it).
 * @param {string} sessionFile
 * @returns {object|null}
 */
function readSessionFile(sessionFile) {
  const parsed = readJsonSafe(sessionFile, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

/**
 * Syncs the sidebar `.pbtxt` title for sessions that carry a title or milestone.
 * @param {string} conversationId
 * @param {object} session
 */
function syncSidebarTitle(conversationId, session, fallbackTitle = null) {
  if (!session.roadmapItemId && !session.title) return;
  const sidebarTitle = formatWorkerSessionTitle({
    title: session.title || fallbackTitle || session.summary || `Session ${conversationId.slice(0, 8)}`,
    roadmapItemId: session.roadmapItemId,
    issue: session.issue,
    issues: session.issues
  });
  syncAnnotationTitle(conversationId, sidebarTitle);
}

/**
 * Computes `PreInvocation` injections for a session and mutates it to record
 * delivered context. ATOMIC sessions always receive the ephemeral checkpoint reminder;
 * the persistent project context is injected only when `injectedContextKey` changes.
 * @param {object} session Mutated in place (`injectedContextKey`).
 * @param {string} canonicalRoot
 * @returns {{ injectSteps: Array<object>, contextChanged: boolean }}
 */
function computePreInvocationInjection(session, canonicalRoot) {
  if (session.tier !== 'ATOMIC') {
    // Clearing the key guarantees a fresh injection if the session is promoted again later.
    const hadKey = session.injectedContextKey !== undefined;
    delete session.injectedContextKey;
    return { injectSteps: [], contextChanged: hadKey };
  }
  const injectSteps = [];
  const contextKey = buildSessionContextKey(session);
  const contextChanged = session.injectedContextKey !== contextKey;
  if (contextChanged) {
    injectSteps.push({ systemMessage: { systemMessage: buildActiveProjectContextMessage(session, canonicalRoot) } });
    session.injectedContextKey = contextKey;
  }
  injectSteps.push({ ephemeralMessage: CHECKPOINT_RULE_MESSAGE });
  return { injectSteps, contextChanged };
}

/**
 * Walks up a subagent's parent chain (e.g. `worker` -> `stage_orchestrator` -> `root_orchestrator`)
 * and refreshes the heartbeat on an already-tracked top-level session without spawning `git`
 * subprocesses or creating phantom `.solony/sessions/<subagentId>.json` files.
 * @param {string} canonicalRoot
 * @param {string|null|undefined} initialParentId
 */
function touchTopLevelParentHeartbeat(canonicalRoot, initialParentId) {
  if (typeof initialParentId !== 'string' || !initialParentId.trim()) return;
  const visited = new Set();
  let currId = initialParentId.trim();
  for (let depth = 0; depth < 5 && currId && !visited.has(currId); depth += 1) {
    visited.add(currId);
    const sessionFile = join(canonicalRoot, '.solony', 'sessions', `${currId}.json`);
    const existing = readSessionFile(sessionFile);
    if (existing && !existing.isSubagent && existing.tier !== 'ARCHIVED' && !existing.archived) {
      const nowMs = Date.now();
      const lastUpdateMs = Date.parse(existing.updatedAt || '');
      if (existing.isWorking !== true || Number.isNaN(lastUpdateMs) || nowMs - lastUpdateMs >= HEARTBEAT_INTERVAL_MS) {
        existing.isWorking = true;
        existing.updatedAt = new Date(nowMs).toISOString();
        writeJsonAtomic(sessionFile, existing);
      }
      return;
    }
    try {
      const parentCheck = detectSubagentFromBrain(currId, null);
      currId = parentCheck.isSubagent && parentCheck.parentConversationId ? parentCheck.parentConversationId : '';
    } catch {
      return;
    }
  }
}

/**
 * Processes a Solony lifecycle hook event (`SessionStart`, `PreInvocation`, `Stop`).
 * Ignores child subagents (or attributes their activity to the parent conversation).
 * @param {string} eventName
 * @param {object} payload
 * @returns {object} Hook stdout JSON response
 */
export function processHookEvent(eventName, payload) {
  if (typeof eventName !== 'string' || !eventName.trim()) {
    throw new TypeError('CRITICAL: eventName must be a non-empty string.');
  }
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('CRITICAL: payload must be a non-null object.');
  }

  const workspacePaths = Array.isArray(payload.workspacePaths) ? payload.workspacePaths : [];
  if (workspacePaths.length === 0 || typeof workspacePaths[0] !== 'string' || !workspacePaths[0].trim()) {
    return {};
  }

  const rawWsPath = workspacePaths[0].trim();
  if (!existsSync(rawWsPath)) {
    return {};
  }

  // Filesystem-only root resolution: no `git` subprocess on the hot path.
  const { canonicalRoot, worktreePath, isLinkedWorktree } = resolveCanonicalRootFast(rawWsPath);
  const workspaceFile = join(canonicalRoot, '.solony', 'workspace.json');

  // Fast Gatekeeper: exit immediately if Solony is not initialized or disabled on this workspace
  if (!existsSync(workspaceFile)) {
    return {};
  }

  const workspace = readJsonSafe(workspaceFile, null);
  if (!workspace || typeof workspace !== 'object' || workspace.enabled === false) {
    return {};
  }

  const rawConvId = typeof payload.conversationId === 'string' ? payload.conversationId.trim() : '';
  if (!rawConvId) {
    return {};
  }

  const cleanEvent = eventName.trim();

  // Fast check: direct payload exemption for subagents
  if (payload.isSubagent === true || (typeof payload.parentConversationId === 'string' && payload.parentConversationId.trim())) {
    if (cleanEvent !== 'Stop' && typeof payload.parentConversationId === 'string' && payload.parentConversationId.trim()) {
      touchTopLevelParentHeartbeat(canonicalRoot, payload.parentConversationId);
    }
    return {};
  }

  const initialBrainCheck = extractSessionSummaryFromBrain(
    rawConvId,
    payload.artifactDirectoryPath || null,
    payload.lastUserInput || null
  );

  // Subagents are completely exempt: never inject workspace/project context or checkpoint rules
  if (initialBrainCheck.isSubagent) {
    if (cleanEvent !== 'Stop' && initialBrainCheck.parentConversationId) {
      touchTopLevelParentHeartbeat(canonicalRoot, initialBrainCheck.parentConversationId);
    }
    return {};
  }

  // PreInvocation fires before EVERY model call of a turn. Existing session files belong to
  // top-level conversations (subagent files are never kept), so we can skip git calls:
  // read one JSON file, maybe write it, and return.
  if (cleanEvent === 'PreInvocation') {
    const sessionFile = join(canonicalRoot, '.solony', 'sessions', `${rawConvId}.json`);
    const existing = readSessionFile(sessionFile);
    if (existing) {
      if (existing.tier !== 'ATOMIC' && existing.tier !== 'ARCHIVED') {
        const evaluated = evaluateAutoElevation({
          ...existing,
          annotationTitle: initialBrainCheck.annotationTitle,
          firstPrompt: initialBrainCheck.firstPrompt
        });
        if (evaluated.tier === 'ATOMIC') {
          Object.assign(existing, evaluated);
        }
      }
      const nowMs = Date.now();
      const { injectSteps, contextChanged: assignmentChanged } = computePreInvocationInjection(existing, canonicalRoot);
      // R7: one-time notice after the worktree was merged and pruned from the board.
      const prunedNoticeDue = existing.worktreePrunedNoticePending === true;
      if (prunedNoticeDue) {
        injectSteps.unshift({ systemMessage: { systemMessage: buildPrunedWorktreeNotice(existing, canonicalRoot) } });
        existing.worktreePrunedNoticePending = false;
      }
      const contextChanged = assignmentChanged || prunedNoticeDue;
      const hadSilence = Boolean(existing.silencedUntil || existing.silencedAt);
      if (hadSilence) {
        existing.silencedUntil = null;
        existing.silencedAt = null;
      }
      const progressUpdatedAtMs = Number(existing.progress?.updatedAtMs) || 0;
      const existingUpdatedMs = Date.parse(existing.updatedAt || '');
      const lastUserInputMs = initialBrainCheck.lastUserInputMs || 0;
      const isResumingAfterWaiting = progressUpdatedAtMs > 0
        ? (lastUserInputMs > progressUpdatedAtMs)
        : (
            (lastUserInputMs > 0 && Number.isFinite(existingUpdatedMs) && lastUserInputMs > existingUpdatedMs) ||
            existing.lastEvent === 'Stop' ||
            existing.isWorking === false
          );
      let waitingCleared = false;
      if (isResumingAfterWaiting) {
        if (existing.status === 'WAITING_FOR_USER') {
          existing.status = 'IN_PROGRESS';
          waitingCleared = true;
        }
        if (existing.progress && typeof existing.progress === 'object' && existing.progress.status === 'WAITING_FOR_USER') {
          existing.progress = {
            ...existing.progress,
            status: 'IN_PROGRESS',
            updatedAtMs: lastUserInputMs || nowMs
          };
          waitingCleared = true;
        }
      }
      if (lastUserInputMs > (existing.lastUserInputMs || 0)) {
        existing.lastUserInputMs = lastUserInputMs;
      }
      let modelChanged = false;
      if (initialBrainCheck.detectedModelFromSwitch) {
        if (initialBrainCheck.detectedModelLabel && existing.modelLabel !== initialBrainCheck.detectedModelLabel) {
          existing.modelLabel = initialBrainCheck.detectedModelLabel;
          modelChanged = true;
        }
        if (initialBrainCheck.detectedModel && existing.model !== initialBrainCheck.detectedModel) {
          existing.model = initialBrainCheck.detectedModel;
          modelChanged = true;
        }
      } else {
        if (!existing.model && initialBrainCheck.detectedModel) {
          existing.model = initialBrainCheck.detectedModel;
          modelChanged = true;
        }
        if (!existing.modelLabel && initialBrainCheck.detectedModelLabel) {
          existing.modelLabel = initialBrainCheck.detectedModelLabel;
          modelChanged = true;
        }
      }
      const lastUpdateMs = Date.parse(existing.updatedAt || '');
      const heartbeatDue = existing.isWorking !== true ||
        existing.lastEvent !== 'PreInvocation' ||
        Number.isNaN(lastUpdateMs) ||
        nowMs - lastUpdateMs >= HEARTBEAT_INTERVAL_MS;

      if (contextChanged && existing.tier === 'ATOMIC') {
        syncSidebarTitle(rawConvId, existing);
      }
      if (contextChanged || heartbeatDue || hadSilence || modelChanged || waitingCleared) {
        existing.isWorking = true;
        existing.lastEvent = 'PreInvocation';
        existing.updatedAt = new Date(nowMs).toISOString();
        writeJsonAtomic(sessionFile, existing);
      }
      return injectSteps.length > 0 ? { injectSteps } : {};
    }
  }

  const conversationId = rawConvId;

  if (cleanEvent === 'SessionStart') {
    const existingFile = join(canonicalRoot, '.solony', 'sessions', `${conversationId}.json`);
    const existingSession = readSessionFile(existingFile) || { tier: 'SCRATCH' };

    syncSidebarTitle(conversationId, existingSession, initialBrainCheck.annotationTitle);

    const roadmapItems = loadWorkspaceRoadmap(canonicalRoot, workspace);
    const roadmapLines = roadmapItems
      .map((r) => `  - [${r.id}] ${r.title} (${r.status}${r.targetDate ? `, Target: ${r.targetDate}` : ''}${r.wave ? `, Wave: ${r.wave}` : ''}${r.recommendedModel ? `, Model: ${r.recommendedModel}` : ''})`)
      .join('\n');

    const linearCfg = (workspace.linear && typeof workspace.linear === 'object' && !Array.isArray(workspace.linear) && (workspace.linear.team || workspace.linear.project))
      ? workspace.linear
      : null;
    const linearSyncEnabled = Boolean(linearCfg && linearCfg.githubSync !== false);
    const linearBindingLine = linearCfg
      ? `- Linear Binding: ${[
          linearCfg.team ? `Team: ${linearCfg.team}` : null,
          linearCfg.project ? `Project: ${linearCfg.project}` : null,
          `GitHub Sync: ${linearSyncEnabled ? 'ENABLED' : 'DISABLED'}`
        ].filter(Boolean).join(' | ')}`
      : null;

    const msg = [
      `[Solony v0.2 Workspace Context]`,
      `- Workspace: ${workspace.name} (${workspace.workspaceId})`,
      `- Canonical Root: ${canonicalRoot}`,
      `- Session ID: ${conversationId} | Current Tier: ${existingSession.tier}`,
      linearBindingLine,
      roadmapLines ? `- Roadmap Milestones:\n${roadmapLines}` : `- Roadmap Milestones: (none defined)`,
      `- Chat Project Management Paths:`,
      `  * Session file: ${canonicalRoot}/.solony/sessions/${conversationId}.json`,
      `  * Workspace Roadmap file: ${canonicalRoot}/.solony/ROADMAP.md`,
      `  * Session Mutations: Use the Solony MCP tools (solony_get_session, solony_attach_issue, solony_detach_issue, solony_update_session, solony_set_progress) with workspacePath="${canonicalRoot}" and conversationId="${conversationId}" instead of editing the session JSON directly.`,
      `  * Workspace, Roadmap & GitHub Issue Tools: Use solony_get_workspace_config, solony_update_workspace_config, solony_get_roadmap, solony_set_roadmap_status, solony_add_roadmap_item, solony_set_roadmap_model, solony_link_roadmap_issue, solony_get_available_models, solony_list_issues, solony_create_issue, solony_update_issue, solony_close_issue, and solony_reopen_issue with workspacePath="${canonicalRoot}" instead of hand-editing workspace.json, ROADMAP.md, or issues.json.`,
      `  * Issue Labeling, Priority, Waves & Bundling Rule: Whenever filing or updating a GitHub issue in this Solony project, always attach and maintain a single \`model:<tag>\` label (validated against \`solony_get_available_models\`, e.g. \`model:hydrogen\`, \`model:neon\`, \`model:carbon\`) matching task complexity and a \`P0\`–\`P4\` priority label (default \`P2\`; \`P0\`/\`P1\` for security/data-loss/breaking core UX; \`P3\`/\`P4\` for minor polish/backlog). Use \`wave:<INTEGER>\` (execution ordering — ignore \`P3\`/\`P4\` issues by default unless the user explicitly asks) and \`bundle:<slug>\` (cohesive single-worker peer bundles) via \`solony_create_issue\` / \`solony_update_issue\` which auto-create missing labels and swap outdated \`model:*\` / \`wave:*\` / \`bundle:*\` / \`P0\`–\`P4\` labels.`,
      linearSyncEnabled
        ? `  * Linear + GitHub Sync Rule: Two-way Linear ↔ GitHub sync is active for this workspace. To avoid duplicate issues, either (A) create issues Linear-first via Linear \`save_issue\` with team/project/milestone + \`model:<tag>\` label and then call \`solony_list_issues(forceRefresh: true)\`, OR (B) if creating via \`solony_create_issue\`, NEVER call Linear \`save_issue\` without an \`id\` afterward — look up and update the auto-synced Linear issue instead.`
        : null,
      `  * Progress Checkpoints: Mandatory for Atomic Projects — call \`solony_set_progress\` (preferred) when starting work (IN_PROGRESS), at meaningful intermediate milestones (~every 10–20% or each completed sub-step) with a concise 1-sentence reason, and upon completion (100, COMPLETED); as fallback, output "[Solony Progress: <0-100>% | <IN_PROGRESS|WAITING_FOR_USER|BLOCKED|COMPLETED> — <1-sentence justification>]" in your response.`
    ].filter(Boolean).join('\n');

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: msg
          }
        }
      ]
    };
  }

  if (cleanEvent === 'PreInvocation') {
    // Slow path: first PreInvocation of a conversation that has no session file yet.
    const git = getGitMetadata(worktreePath);
    const sessionsDir = join(canonicalRoot, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const existingFile = join(sessionsDir, `${conversationId}.json`);

    const created = writeScratchSession(canonicalRoot, {
      conversationId,
      lastEvent: 'PreInvocation',
      isWorking: true,
      git,
      artifactDirectoryPath: payload.artifactDirectoryPath,
      lastUserInput: payload.lastUserInput
    });
    const evaluated = evaluateAutoElevation({ ...created, annotationTitle: initialBrainCheck.annotationTitle });
    if (evaluated.tier !== 'ATOMIC') {
      return {};
    }

    if (evaluated.roadmapItemId && !evaluated.isLinkedWorktree) {
      const wt = ensureRoadmapWorktree(canonicalRoot, evaluated.roadmapItemId, evaluated.title || evaluated.summary || '');
      evaluated.worktreePath = wt.worktreePath;
      evaluated.isLinkedWorktree = wt.isLinkedWorktree;
      evaluated.git = wt.git;
    } else if (isLinkedWorktree && !evaluated.worktreePath) {
      evaluated.worktreePath = worktreePath;
      evaluated.isLinkedWorktree = true;
    }
    syncSidebarTitle(conversationId, evaluated);
    const { injectSteps } = computePreInvocationInjection(evaluated, canonicalRoot);
    writeJsonAtomic(existingFile, { ...evaluated, isWorking: true, updatedAt: new Date().toISOString() });
    return { injectSteps };
  }

  if (cleanEvent === 'Stop') {
    const sessionsDir = join(canonicalRoot, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const sessionFile = join(sessionsDir, `${conversationId}.json`);
    const prevRecord = readSessionFile(sessionFile);
    const isPrunedRecord = Boolean(prevRecord?.git?.worktreeCleaned);
    const effectiveWtPath = (prevRecord?.isLinkedWorktree && prevRecord?.worktreePath && existsSync(prevRecord.worktreePath))
      ? prevRecord.worktreePath
      : (isPrunedRecord ? canonicalRoot : worktreePath);
    const effectiveIsLinked = isPrunedRecord
      ? false
      : (Boolean(prevRecord?.isLinkedWorktree && effectiveWtPath !== canonicalRoot) || isLinkedWorktree);
    const rawGit = getGitMetadata(effectiveWtPath);
    const git = isPrunedRecord
      ? {
          ...rawGit,
          branch: 'main',
          ...(prevRecord.cleanedBranch || prevRecord.git?.cleanedBranch ? { cleanedBranch: prevRecord.cleanedBranch || prevRecord.git.cleanedBranch } : {}),
          isMerged: true,
          worktreeCleaned: true
        }
      : rawGit;

    const existing = prevRecord || writeScratchSession(canonicalRoot, {
      conversationId,
      lastEvent: 'Stop',
      isWorking: false,
      git,
      artifactDirectoryPath: payload.artifactDirectoryPath,
      lastUserInput: payload.lastUserInput
    });

    let harvested = { artifacts: {}, taskProgress: null };
    if (typeof payload.artifactDirectoryPath === 'string' && payload.artifactDirectoryPath.trim()) {
      harvested = harvestArtifactMetadata(payload.artifactDirectoryPath);
    }
    const stopIsWorking = Boolean(initialBrainCheck.hasActiveSubagents);
    const existingUpdatedMs = existing?.updatedAt ? Date.parse(existing.updatedAt) : 0;
    const effectiveLastUserMs = initialBrainCheck.lastUserInputMs || existing?.lastUserInputMs || 0;
    const hasAnyProgress = Boolean(initialBrainCheck.derivedProgress || harvested.taskProgress || existing?.progress);
    let stopProgress = hasAnyProgress
      ? resolveEffectiveSessionProgress({
          storedProgress: existing?.progress || null,
          storedStatus: existing?.status || null,
          storedUpdatedAtMs: Number.isFinite(existingUpdatedMs) ? existingUpdatedMs : 0,
          brainProgress: initialBrainCheck.derivedProgress || null,
          fallbackTaskProgress: harvested.taskProgress || null,
          lastUserInputMs: effectiveLastUserMs,
          isWorking: stopIsWorking,
          brainIsWaitingForUser: Boolean(initialBrainCheck.isWaitingForUser)
        }).progress
      : null;

    const wasResolvingConflict = Boolean(
      existing.resolvingMergeConflict === true ||
      (existing.resolvingMergeConflict && typeof existing.resolvingMergeConflict === 'object' && !Array.isArray(existing.resolvingMergeConflict) && existing.resolvingMergeConflict.active !== false)
    );
    const conflictStartedMs = Number(existing.mergeConflictResolution?.startedAtMs) || 0;
    const conflictResolvedOnStop = isMergeConflictResolutionCompleted(stopProgress, {
      startedAtMs: conflictStartedMs
    }) || Boolean(
      existing.archiveWrapUp &&
      existing.archiveWrapUp.status === 'CONFLICT_RESOLVED' &&
      existing.archiveWrapUp.autoResumePending === true
    );
    const stopNowIso = new Date().toISOString();
    const shouldClearConflictOnStop = Boolean(
      wasResolvingConflict &&
      (!stopIsWorking || conflictResolvedOnStop)
    );
    if (shouldClearConflictOnStop && stopProgress && stopProgress.reason === MERGE_CONFLICT_RESOLVING_MESSAGE) {
      stopProgress = {
        ...stopProgress,
        reason: 'Merge conflict resolution turn completed.'
      };
    }
    const stopArchiveWrapUp = (shouldClearConflictOnStop && existing.archiveWrapUp && existing.archiveWrapUp.status === 'RESOLVING_CONFLICT')
      ? buildPostConflictWrapUpState(existing.archiveWrapUp, conflictResolvedOnStop, stopNowIso)
      : existing.archiveWrapUp;

    const candidate = {
      ...existing,
      workspaceRoot: canonicalRoot,
      worktreePath: isPrunedRecord ? null : effectiveWtPath,
      isLinkedWorktree: effectiveIsLinked,
      summary: initialBrainCheck.summary || existing.summary,
      ...(initialBrainCheck.annotationTitle || existing.annotationTitle
        ? { annotationTitle: initialBrainCheck.annotationTitle || existing.annotationTitle }
        : {}),
      lastPrompt: initialBrainCheck.lastPrompt || existing.lastPrompt,
      ...(effectiveLastUserMs > 0 ? { lastUserInputMs: effectiveLastUserMs } : {}),
      pinned: initialBrainCheck.pinned,
      artifactCount: initialBrainCheck.artifactCount,
      isWorking: stopIsWorking,
      ...(shouldClearConflictOnStop ? { resolvingMergeConflict: false } : {}),
      ...(shouldClearConflictOnStop && existing.mergeConflictResolution && typeof existing.mergeConflictResolution === 'object'
        ? {
            mergeConflictResolution: {
              ...existing.mergeConflictResolution,
              active: false,
              completed: conflictResolvedOnStop,
              resolvedAt: stopNowIso
            }
          }
        : {}),
      ...(stopArchiveWrapUp !== existing.archiveWrapUp ? { archiveWrapUp: stopArchiveWrapUp } : {}),
      lastEvent: 'Stop',
      git,
      ...(existing.silencedUntil || existing.silencedAt ? { silencedUntil: null, silencedAt: null } : {}),
      ...(payload.artifactDirectoryPath ? { artifactDirectoryPath: normalizePath(payload.artifactDirectoryPath) } : {}),
      ...(payload.transcriptPath ? { transcriptPath: normalizePath(payload.transcriptPath) } : {}),
      ...(Object.keys(harvested.artifacts).length > 0 ? { artifacts: harvested.artifacts } : {}),
      ...(stopProgress ? { progress: stopProgress } : {}),
      ...(stopProgress?.status ? { status: stopProgress.status } : {})
    };

    const latestOnDisk = readSessionFile(sessionFile);
    if (latestOnDisk && (latestOnDisk.archived === true || latestOnDisk.status === 'ARCHIVED')) {
      return {};
    }

    const isAlreadyArchived = Boolean(existing.archived || initialBrainCheck.archived || existing.status === 'ARCHIVED');
    const evaluated = isAlreadyArchived
      ? { ...candidate, archived: true, status: 'ARCHIVED' }
      : evaluateAutoElevation(candidate);
    const finalSession = (!isAlreadyArchived && evaluated.tier === 'SCRATCH')
      ? {
          schemaVersion: '0.2.0',
          conversationId,
          workspaceRoot: canonicalRoot,
          tier: 'SCRATCH',
          summary: candidate.summary,
          lastPrompt: candidate.lastPrompt,
          pinned: candidate.pinned,
          artifactCount: candidate.artifactCount,
          isWorking: stopIsWorking,
          status: 'IDLE',
          lastEvent: 'Stop',
          git: {
            branch: git.branch,
            uncommittedFiles: git.uncommittedFiles
          },
          updatedAt: new Date().toISOString()
        }
      : {
          ...evaluated,
          ...(latestOnDisk?.archiveWrapUp?.active === true ? { archiveWrapUp: latestOnDisk.archiveWrapUp } : {}),
          ...(isAlreadyArchived ? { archived: true, status: 'ARCHIVED' } : {}),
          isWorking: stopIsWorking,
          updatedAt: new Date().toISOString()
        };

    if (finalSession.tier === 'ATOMIC') {
      syncSidebarTitle(conversationId, finalSession, candidate.summary);
    }

    writeJsonAtomic(sessionFile, finalSession);

    return {};
  }

  return {};
}

function maybeSpawnDetachedArchiveResumeOnStop(payload) {
  try {
    const wsPaths = Array.isArray(payload?.workspacePaths) ? payload.workspacePaths : [];
    const rawWs = typeof wsPaths[0] === 'string' ? wsPaths[0].trim() : '';
    const convId = typeof payload?.conversationId === 'string' ? payload.conversationId.trim() : '';
    if (!rawWs || !convId || !existsSync(rawWs)) return;
    const { canonicalRoot } = resolveCanonicalRootFast(rawWs);
    const sessionFile = join(canonicalRoot, '.solony', 'sessions', `${convId}.json`);
    const sess = readSessionFile(sessionFile);
    if (!sess || sess.archived === true || sess.isWorking === true) return;
    const wrap = sess.archiveWrapUp;
    if (!wrap || wrap.status !== 'CONFLICT_RESOLVED' || wrap.autoResumePending !== true) return;
    if (isArchiveOwnerProcessRunning(wrap.ownerPid)) {
      // Sidecar process is alive and owns in-memory resume via its watcher / /api/state poll.
      return;
    }
    const runnerPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'core', 'archive-job-runner.mjs');
    if (!existsSync(runnerPath)) return;
    const child = spawn(process.execPath, [runnerPath, '--resume', canonicalRoot, convId], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    });
    child.unref();
  } catch {
    // Non-fatal detached fallback error
  }
}

// CLI execution handler when invoked by Antigravity hook runner
const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const eventArgIdx = process.argv.indexOf('--event');
  const eventName = eventArgIdx >= 0 && process.argv[eventArgIdx + 1]
    ? process.argv[eventArgIdx + 1]
    : 'Stop';

  let rawStdin = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    rawStdin += chunk;
  });
  process.stdin.on('end', () => {
    try {
      const payload = rawStdin.trim() ? JSON.parse(rawStdin) : {};
      const out = processHookEvent(eventName, payload);
      if (eventName.trim() === 'Stop') {
        maybeSpawnDetachedArchiveResumeOnStop(payload);
      }
      process.stdout.write(JSON.stringify(out) + '\n');
    } catch {
      process.stdout.write('{}\n');
    }
  });
}
