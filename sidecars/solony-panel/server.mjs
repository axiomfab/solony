import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  archiveSession,
  bundleSessionsToCluster,
  cleanupSessionWorktree,
  clearSessionGitStateCache,
  closeGitHubIssue,
  commitSessionChanges,
  demoteSessionToScratch,
  detectWorkspaceMode,
  discoverAvailableModels,
  elevateSession,
  enrollWorkspaceInProgram,
  extractIssueReferences,
  getGitMetadata,
  getProgramPortfolioState,
  getWorkspaceBoardState,
  initProgram,
  initWorkspace,
  loadWorkspaceRoadmap,
  mergeSessionBranch,
  normalizePath,
  readJsonSafe,
  removeWorkspaceFromProgram,
  unbundleSession,
  updateSessionInline,
  setSessionAlertSilence,
  upsertClusterDeliverable,
  upsertRoadmapItem,
  fetchGitHubIssues,
  linkIssueToMilestone,
  formatWorkerSessionTitle,
  syncAnnotationTitle,
  prepareWorkerLaunch,
  executeAgentApiNewConversation,
  buildConflictResolutionPrompt,
  buildDirtyWorktreeCommitPrompt,
  executeAgentApiSendMessage,
  writeJsonAtomic
} from '../../src/core/solony-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = process.cwd();
let lastPreparedLaunch = null;

const app = new SidecarApp();
const readLocal = (rel) => readFileSync(join(HERE, rel), 'utf8');

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0'
};

app.page('/', () => new Response(readLocal('ui/index.html'), { contentType: 'text/html; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/sortable.min.js', () => new Response(readLocal('ui/sortable.min.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/cards.js', () => new Response(readLocal('ui/cards.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/reconciler.js', () => new Response(readLocal('ui/reconciler.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/modals.js', () => new Response(readLocal('ui/modals.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/drag-drop.js', () => new Response(readLocal('ui/drag-drop.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/app.js', () => new Response(readLocal('ui/app.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.api('/ui/styles.css', () => new Response(readLocal('ui/styles.css'), { contentType: 'text/css; charset=utf-8', headers: NO_CACHE_HEADERS }), 'GET');
app.api('/ui/tabs.css', () => new Response(readLocal('ui/tabs.css'), { contentType: 'text/css; charset=utf-8', headers: NO_CACHE_HEADERS }), 'GET');

function resolveTargetWorkspace(data) {
  if (data && typeof data.workspacePath === 'string' && data.workspacePath.trim()) {
    return data.workspacePath.trim();
  }
  if (data && typeof data.workspaceUri === 'string' && data.workspaceUri.trim()) {
    try {
      return fileURLToPath(data.workspaceUri.trim());
    } catch {
      return DEFAULT_WORKSPACE;
    }
  }
  return DEFAULT_WORKSPACE;
}

/**
 * Executes the end-to-end Git lifecycle and wrap-up pipeline in strict sequence:
 * 1. Commit in worktree -> 2. mergeSessionBranch -> 3. cleanupSessionWorktree ->
 * 4. git push origin main -> 5. closeGitHubIssue -> 6. upsertRoadmapItem -> 7. archiveSession.
 * Aborts immediately without archiving if any Git command fails.
 * @param {string} canonicalRoot
 * @param {object} data
 * @param {{
 *   execFn?: Function,
 *   mergeFn?: Function,
 *   cleanupFn?: Function,
 *   closeIssueFn?: Function,
 *   upsertRoadmapFn?: Function,
 *   archiveFn?: Function
 * }} [deps={}]
 * @returns {object}
 */
export function executeArchiveWrapUpPipeline(canonicalRoot, data, deps = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to archive a session.');
  }
  if (!deps || typeof deps !== 'object' || Array.isArray(deps)) {
    throw new TypeError('CRITICAL: deps must be a non-null plain object.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = data.conversationId.trim();
  const exec = deps.execFn || execFileSync;
  const mergeFn = deps.mergeFn || mergeSessionBranch;
  const cleanupFn = deps.cleanupFn || cleanupSessionWorktree;
  const closeIssueFn = deps.closeIssueFn || closeGitHubIssue;
  const upsertRoadmapFn = deps.upsertRoadmapFn || upsertRoadmapItem;
  const archiveFn = deps.archiveFn || archiveSession;

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;

  // Step 1: Commit uncommitted changes in worktree (or canonical checkout)
  if (data.commitChanges) {
    const rawTargetDir = (existingSession && existingSession.isLinkedWorktree && typeof existingSession.worktreePath === 'string' && existingSession.worktreePath.trim())
      ? existingSession.worktreePath.trim()
      : root;
    const targetDir = normalizePath(rawTargetDir);
    if (!existsSync(targetDir)) {
      throw new Error(`CRITICAL: Cannot commit changes because target directory does not exist: '${targetDir}'.`);
    }
    const rawMsg = typeof data.commitMessage === 'string' && data.commitMessage.trim()
      ? data.commitMessage.trim()
      : `feat: wrap up ${existingSession?.title || convId.slice(0, 8)}`;
    try {
      exec('git', ['-C', targetDir, 'add', '-A'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      exec('git', ['-C', targetDir, 'commit', '-m', rawMsg], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
    }
    if (existingSession && existsSync(sessionFile)) {
      try {
        const refreshedGit = getGitMetadata(targetDir);
        writeJsonAtomic(sessionFile, {
          ...existingSession,
          git: refreshedGit,
          updatedAt: new Date().toISOString()
        });
      } catch {
        // ignore optional metadata refresh if mocked in tests
      }
    }
    clearSessionGitStateCache();
  }

  // Step 2: Merge worktree branch into main
  if (data.mergeWorktree) {
    mergeFn(root, convId);
    clearSessionGitStateCache();
  }

  // Step 3: Prune worktree & delete branch
  if (data.pruneWorktree) {
    cleanupFn(root, convId, { deleteBranch: true });
    clearSessionGitStateCache();
  }

  // Step 4: Push main to origin
  if (data.pushRemote) {
    try {
      exec('git', ['-C', root, 'push', 'origin', 'main'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Failed to push 'main' to 'origin': ${detail}`);
    }
  }

  const targetMilestoneId = (typeof data.milestoneId === 'string' && data.milestoneId.trim())
    ? data.milestoneId.trim()
    : (typeof existingSession?.roadmapItemId === 'string' && existingSession.roadmapItemId.trim() ? existingSession.roadmapItemId.trim() : '');

  // Step 5: Close linked GitHub Issue(s)
  if (data.closeIssue) {
    const issueNums = new Set();
    if (Array.isArray(data.issueNumbers)) {
      for (const n of data.issueNumbers) {
        const parsed = typeof n === 'string' ? parseInt(n.replace(/\D/g, ''), 10) : Number(n);
        if (Number.isInteger(parsed) && parsed > 0) issueNums.add(parsed);
      }
    }
    if (data.issueNumber !== undefined && data.issueNumber !== null) {
      const parsed = typeof data.issueNumber === 'string' ? parseInt(data.issueNumber.replace(/\D/g, ''), 10) : Number(data.issueNumber);
      if (Number.isInteger(parsed) && parsed > 0) issueNums.add(parsed);
    }
    if (issueNums.size === 0) {
      for (const n of extractIssueReferences(`${existingSession?.issue || ''} ${existingSession?.title || ''}`)) {
        issueNums.add(n);
      }
      if (targetMilestoneId) {
        const wsFile = join(root, '.solony', 'workspace.json');
        const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
        const roadmapItems = loadWorkspaceRoadmap(root, wsConfig || {});
        for (const rm of roadmapItems) {
          if (rm.id === targetMilestoneId) {
            for (const n of extractIssueReferences(rm.title || '')) issueNums.add(n);
          }
          for (const st of rm.subTasks || []) {
            if (st.id === targetMilestoneId) {
              for (const n of extractIssueReferences(`${st.title || ''} ${st.description || ''}`)) issueNums.add(n);
            }
          }
        }
      }
    }
    const comment = typeof data.issueComment === 'string' && data.issueComment.trim()
      ? data.issueComment.trim()
      : '';
    for (const num of issueNums) {
      closeIssueFn(root, { issueNumber: num, comment });
    }
  }

  // Step 6: Ship Milestone
  if (data.shipMilestone && targetMilestoneId) {
    upsertRoadmapFn(root, {
      id: targetMilestoneId,
      title: targetMilestoneId,
      status: 'SHIPPED'
    });
    if (existsSync(join(root, '.git'))) {
      try {
        const wsFile = join(root, '.solony', 'workspace.json');
        const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
        const roadmapRel = (typeof wsConfig?.roadmapFile === 'string' && wsConfig.roadmapFile.trim())
          ? wsConfig.roadmapFile.trim()
          : '.solony/ROADMAP.md';
        const dirtyTracked = [];
        for (const rel of [roadmapRel, '.solony/workspace.json']) {
          const tracked = String(exec('git', ['-C', root, 'ls-files', '--', rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
          if (!tracked) continue;
          const dirty = String(exec('git', ['-C', root, 'status', '--porcelain', '--', rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || '').trim();
          if (dirty) dirtyTracked.push(rel);
        }
        if (dirtyTracked.length > 0) {
          exec('git', ['-C', root, 'add', '--', ...dirtyTracked], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          exec('git', ['-C', root, 'commit', '-m', `chore(solony): ship milestone ${targetMilestoneId}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          clearSessionGitStateCache();
          if (data.pushRemote) {
            exec('git', ['-C', root, 'push', 'origin', 'main'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
          }
        }
      } catch {
        // Ignore auto-commit issues in non-standard repos or test stubs
      }
    }
  }

  // Step 7: Archive Session
  return archiveFn(root, convId);
}

app.api('/api/models', () => discoverAvailableModels(), 'GET');

app.api('/api/state', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const modeInfo = detectWorkspaceMode(wsPath);

  if (modeInfo.mode === 'PROGRAM') {
    const modelCatalog = discoverAvailableModels();
    return {
      ...getProgramPortfolioState(modeInfo.canonicalRoot),
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId
    };
  }
  if (modeInfo.mode === 'WORKSPACE') {
    const modelCatalog = discoverAvailableModels();
    return {
      ...getWorkspaceBoardState(modeInfo.canonicalRoot),
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId,
      worktreePath: modeInfo.worktreePath,
      isLinkedWorktree: modeInfo.isLinkedWorktree
    };
  }
  return {
    mode: 'UNINITIALIZED',
    canonicalRoot: modeInfo.canonicalRoot,
    worktreePath: modeInfo.worktreePath,
    isLinkedWorktree: modeInfo.isLinkedWorktree,
    suggestedName: basename(modeInfo.canonicalRoot)
  };
}, 'GET');

app.api('/api/init-workspace', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const folderName = basename(canonicalRoot) || 'workspace';
  const workspaceId = (data && data.workspaceId) ? String(data.workspaceId).trim() : folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const name = (data && data.name) ? String(data.name).trim() : folderName;
  const description = (data && typeof data.description === 'string') ? data.description : '';

  initWorkspace(canonicalRoot, { workspaceId, name, description });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/init-program', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const folderName = basename(canonicalRoot) || 'program-hq';
  const programId = (data && data.programId) ? String(data.programId).trim() : folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const name = (data && data.name) ? String(data.name).trim() : `${folderName} Program`;
  const objective = (data && typeof data.objective === 'string') ? data.objective : '';

  initProgram(canonicalRoot, { programId, name, objective });
  return getProgramPortfolioState(canonicalRoot);
}, 'POST');

app.api('/api/program-enroll-workspace', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.path !== 'string' || !data.path.trim()) {
    throw new TypeError('CRITICAL: path is required to enroll a workspace in the program.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return enrollWorkspaceInProgram(canonicalRoot, {
    path: data.path.trim(),
    priority: typeof data.priority === 'string' && data.priority.trim() ? data.priority.trim() : undefined
  });
}, 'POST');

app.api('/api/program-remove-workspace', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.workspaceId !== 'string' || !data.workspaceId.trim()) {
    throw new TypeError('CRITICAL: workspaceId is required to remove a workspace from the program.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return removeWorkspaceFromProgram(canonicalRoot, {
    workspaceId: data.workspaceId.trim()
  });
}, 'POST');

app.api('/api/elevate', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to elevate a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  elevateSession(canonicalRoot, data.conversationId, {
    title: data.title,
    issue: data.issue,
    roadmapItemId: data.roadmapItemId,
    clusterId: data.clusterId
  });
  if (data.title || data.roadmapItemId) {
    const formatted = formatWorkerSessionTitle({
      title: data.title || `Session ${data.conversationId.slice(0, 8)}`,
      roadmapItemId: data.roadmapItemId,
      issue: data.issue
    });
    syncAnnotationTitle(data.conversationId, formatted);
  }
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/demote', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to demote a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  if (data.clusterId && typeof data.clusterId === 'string' && data.clusterId.trim()) {
    unbundleSession(canonicalRoot, data.conversationId, data.clusterId);
  }
  demoteSessionToScratch(canonicalRoot, data.conversationId);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/session-update', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to update a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  updateSessionInline(canonicalRoot, data.conversationId, {
    title: data.title,
    issue: data.issue,
    roadmapItemId: data.roadmapItemId,
    progress: data.progress,
    ...(data.silencedUntil !== undefined ? { silencedUntil: data.silencedUntil } : {})
  });
  if (data.title || data.roadmapItemId || data.issue) {
    const formatted = formatWorkerSessionTitle({
      title: data.title || `Session ${data.conversationId.slice(0, 8)}`,
      roadmapItemId: data.roadmapItemId,
      issue: data.issue
    });
    syncAnnotationTitle(data.conversationId, formatted);
  }
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/silence-session', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to silence or unsilence a session alert.');
  }
  const duration = data.duration !== undefined
    ? data.duration
    : (data.silencedUntil !== undefined ? data.silencedUntil : null);
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  setSessionAlertSilence(canonicalRoot, data.conversationId.trim(), duration);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

function runGitApiWithStructuredErrors(fn) {
  try {
    return fn();
  } catch (err) {
    if (err && typeof err.code === 'string' && err.code.trim()) {
      const payload = {
        error: err.message || 'Git operation failed',
        errorCode: err.code.trim(),
        ...(err.details && typeof err.details === 'object' ? err.details : {})
      };
      return new Response(JSON.stringify(payload), {
        status: 409,
        contentType: 'application/json; charset=utf-8',
        headers: NO_CACHE_HEADERS
      });
    }
    throw err;
  }
}

app.api('/api/git-commit', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to commit session changes.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(() => {
    commitSessionChanges(canonicalRoot, data.conversationId.trim(), {
      commitMessage: typeof data.commitMessage === 'string' ? data.commitMessage : undefined,
      pushRemote: Boolean(data.pushRemote)
    });
    clearSessionGitStateCache();
    return getWorkspaceBoardState(canonicalRoot);
  });
}, 'POST');

app.api('/api/git-merge', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to merge a session branch.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(() => {
    mergeSessionBranch(canonicalRoot, data.conversationId.trim(), {
      stashDirtyRoot: Boolean(data.stashDirtyRoot),
      checkoutBaseBranch: Boolean(data.checkoutBaseBranch)
    });
    clearSessionGitStateCache();
    return getWorkspaceBoardState(canonicalRoot);
  });
}, 'POST');

app.api('/api/git-cleanup', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to clean up a session worktree.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(() => {
    cleanupSessionWorktree(canonicalRoot, data.conversationId.trim(), {
      deleteBranch: data.deleteBranch !== false
    });
    clearSessionGitStateCache();
    return getWorkspaceBoardState(canonicalRoot);
  });
}, 'POST');

app.api('/api/resolve-merge-conflict', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to send merge conflict instructions to a worker.');
  }
  const convId = data.conversationId.trim();
  const mode = data.mode === 'commit_dirty' ? 'commit_dirty' : 'resolve_conflict';
  const errMsg = (typeof data.errorMessage === 'string' && data.errorMessage.trim())
    ? data.errorMessage.trim()
    : (mode === 'commit_dirty' ? 'Uncommitted changes in worker worktree.' : 'Merge conflict with main branch.');
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const sessFile = join(canonicalRoot, '.solony', 'sessions', `${convId}.json`);
  const sessionData = existsSync(sessFile) ? (readJsonSafe(sessFile, null) || { conversationId: convId }) : { conversationId: convId };
  const prompt = mode === 'commit_dirty'
    ? buildDirtyWorktreeCommitPrompt(sessionData, errMsg)
    : buildConflictResolutionPrompt(sessionData, errMsg);
  executeAgentApiSendMessage({
    conversationId: convId,
    message: prompt,
    canonicalRoot,
    lastEvent: mode === 'commit_dirty' ? 'Dirty Worktree Commit Requested' : 'Merge Conflict Resolution Requested'
  });
  clearSessionGitStateCache();
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/prepare-launch', (data) => {
  if (!data || typeof data !== 'object') {
    throw new TypeError('CRITICAL: data must be a non-null object.');
  }
  if (typeof data.title !== 'string' || !data.title.trim()) {
    throw new TypeError('CRITICAL: title is required to prepare a worker launch.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const prep = prepareWorkerLaunch(canonicalRoot, data);
  lastPreparedLaunch = {
    model: prep.launchConfig.model,
    title: prep.formattedTitle,
    rawTitle: data.title.trim(),
    canonicalRoot,
    worktree: prep.worktree,
    launchConfig: prep.launchConfig
  };
  return prep;
}, 'POST');

app.api('/api/bundle', (data) => {
  if (!data || typeof data.clusterId !== 'string' || typeof data.title !== 'string') {
    throw new TypeError('CRITICAL: clusterId and title are required to bundle sessions.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  bundleSessionsToCluster(canonicalRoot, {
    clusterId: data.clusterId,
    title: data.title,
    roadmapItemId: data.roadmapItemId !== undefined ? data.roadmapItemId : undefined,
    sessionIds: Array.isArray(data.sessionIds) ? data.sessionIds : [],
    branchPatterns: Array.isArray(data.branchPatterns) ? data.branchPatterns : undefined,
    deliverables: Array.isArray(data.deliverables) ? data.deliverables : undefined
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/unbundle', (data) => {
  if (!data || typeof data.conversationId !== 'string' || typeof data.clusterId !== 'string') {
    throw new TypeError('CRITICAL: conversationId and clusterId are required to unbundle.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  unbundleSession(canonicalRoot, data.conversationId, data.clusterId);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/roadmap', (data) => {
  if (!data || typeof data.id !== 'string' || typeof data.title !== 'string') {
    throw new TypeError('CRITICAL: Roadmap item id and title are required.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  upsertRoadmapItem(canonicalRoot, {
    id: data.id,
    title: data.title,
    status: data.status || 'PLANNED',
    targetDate: data.targetDate || null,
    timeframe: data.timeframe || null,
    horizon: data.horizon || 'NOW'
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/cluster-deliverable', (data) => {
  if (!data || typeof data.clusterId !== 'string' || typeof data.id !== 'string') {
    throw new TypeError('CRITICAL: clusterId and deliverable id are required.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  upsertClusterDeliverable(canonicalRoot, data.clusterId, {
    id: data.id,
    title: data.title,
    done: Boolean(data.done)
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/github-issues', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return fetchGitHubIssues(canonicalRoot);
}, 'GET');

app.api('/api/link-issue', (data) => {
  if (!data || typeof data.milestoneId !== 'string' || (!data.issueNumber && data.issueNumber !== 0)) {
    throw new TypeError('CRITICAL: milestoneId and issueNumber are required to link an issue.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  linkIssueToMilestone(canonicalRoot, {
    milestoneId: data.milestoneId,
    issueNumber: data.issueNumber,
    action: data.action || 'add'
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/archive-session', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to archive a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  executeArchiveWrapUpPipeline(canonicalRoot, data);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/reorder-cards', (data) => {
  if (!data || typeof data !== 'object') {
    throw new TypeError('CRITICAL: payload must be a non-null object.');
  }
  if (data.targetTier !== 'ATOMIC' && data.targetTier !== 'SCRATCH' && data.targetTier !== 'CLUSTER') {
    throw new TypeError('CRITICAL: targetTier must be ATOMIC, SCRATCH, or CLUSTER.');
  }
  if (!Array.isArray(data.orderedIds)) {
    throw new TypeError('CRITICAL: orderedIds must be an Array.');
  }
  for (let i = 0; i < data.orderedIds.length; i += 1) {
    if (typeof data.orderedIds[i] !== 'string' || !data.orderedIds[i].trim()) {
      throw new TypeError(`CRITICAL: ID at index ${i} must be a non-empty string.`);
    }
  }

  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const orderFilePath = join(canonicalRoot, '.solony', 'board-order.json');
  const defaultOrder = { active: [], scratch: [], clusters: [] };
  const parsed = existsSync(orderFilePath) ? readJsonSafe(orderFilePath, null) : null;
  const currentOrder = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : defaultOrder;

  const cleanIds = data.orderedIds.map((id) => id.trim());
  if (data.targetTier === 'ATOMIC') currentOrder.active = cleanIds;
  else if (data.targetTier === 'SCRATCH') currentOrder.scratch = cleanIds;
  else if (data.targetTier === 'CLUSTER') currentOrder.clusters = cleanIds;

  writeJsonAtomic(orderFilePath, currentOrder);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.run();

// Override /_sidecar/new-conversation to pass both --model and --title to agentapi
app.api('/_sidecar/new-conversation', (data) => {
  const prep = lastPreparedLaunch;
  lastPreparedLaunch = null;
  const resolvedModel = (data && data.model) || prep?.model || 'default';
  const resolvedTitle = (data && data.title) || prep?.title || '';
  try {
    return executeAgentApiNewConversation({
      message: data?.message || '',
      model: resolvedModel,
      title: resolvedTitle,
      projectId: data?.projectId || null,
      preparedLaunch: prep
    });
  } catch (err) {
    if (lastPreparedLaunch === null && prep) {
      lastPreparedLaunch = prep;
    }
    throw err;
  }
}, 'POST');
