import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  assertSessionGitActionUnlocked,
  createLoadingProgressTracker,
  demoteSessionToScratch,
  detectWorkspaceMode,
  discoverAntigravityWorkspaces,
  discoverAvailableModels,
  dismissArchiveWrapUpJob,
  dispatchMergeConflictResolutionAsync,
  elevateSession,
  enrollWorkspaceInProgram,
  executeArchiveWrapUpPipeline,
  getProgramPortfolioState,
  getProgramPortfolioStateAsync,
  getModelCatalogForState,
  getWorkspaceBoardState,
  GIT_UI_ACTIONS,
  initProgram,
  initWorkspace,
  getWorkspaceConfig,
  readPersistedIssueTracker,
  resolveEffectiveMilestoneSource,
  resolveWorkspaceIssueViews,
  updateWorkspaceConfig,
  invalidateSessionGitStateCache,
  mergeSessionWithAutoConflictResolutionAsync,
  normalizePath,
  readJsonSafe,
  removeWorkspaceFromProgram,
  reorderProgramWorkspaces,
  recoverOrphanedArchiveWrapUpJobs,
  resumeResolvedArchiveWrapUpJobs,
  runScopedGitBoardMutationAsync,
  startArchiveWrapUpJob,
  watchConflictResolutionForResume,
  updateSessionInline,
  setSessionAlertSilence,
  fetchGitHubIssues,
  fetchMoreGitHubIssuesAsync,
  getGitHubIssuesMeta,
  getGitHubIssuesVersion,
  VALID_ISSUE_GROUP_BY,
  VALID_ISSUE_ORDER_BY,
  paginateGitHubIssues,
  searchGitHubIssuesAsync,
  enrichIssuesWithSessions,
  refreshGitHubIssuesInBackground,
  setGitHubIssueStateAsync,
  updateWorkspaceIssue,
  formatWorkerSessionTitle,
  syncAnnotationTitle,
  prepareWorkerLaunchAsync,
  extractPromptExecutionModel,
  executeAgentApiNewConversationAsync,
  buildConflictResolutionPrompt,
  buildDirtyWorktreeCommitPrompt,
  executeAgentApiSendMessageAsync,
  executeAgentApiGetConversationMetadataAsync,
  buildLaunchRequestSignature,
  createPreparedLaunchRegistry,
  resolveHostTheme,
  formatInitialThemeBootScript,
  writeJsonAtomic,
  readUiPrefs,
  updateUiPrefs,
  clearLinearCatalogCache,
  clearLinearIssuesCache,
  clearLinearMilestonesCache,
  closeLinearIssue,
  enrichIssuesWithMilestones,
  fetchLinearCatalog,
  getLinearCredentialStatus,
  getWorkspaceLinearIssues,
  getWorkspaceLinearMilestones,
  paginateLinearIssues,
  refreshLinearIssuesInBackground,
  refreshLinearMilestonesInBackground,
  reopenLinearIssue,
  searchLinearIssuesAsync,
  setLinearApiKey,
  updateLinearIssue
} from '../../src/core/solony-core.mjs';

export {
  executeArchiveWrapUpPipeline,
  startArchiveWrapUpJob,
  dismissArchiveWrapUpJob,
  recoverOrphanedArchiveWrapUpJobs,
  resumeResolvedArchiveWrapUpJobs,
  watchConflictResolutionForResume
};

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = process.cwd();
const preparedLaunchRegistry = createPreparedLaunchRegistry();
const loadingTracker = createLoadingProgressTracker();
let lastPreparedLaunch = null;

const app = new SidecarApp();
const readLocal = (rel) => readFileSync(join(HERE, rel), 'utf8');

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-cache, no-store, must-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0'
};

app.page('/', () => new Response(readLocal('ui/index.html'), { contentType: 'text/html; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/theme-init.js', () => new Response(formatInitialThemeBootScript(resolveHostTheme()), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/theme-bridge.js', () => new Response(readLocal('ui/theme-bridge.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/primitives.js', () => new Response(readLocal('ui/primitives.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/sortable.min.js', () => new Response(readLocal('ui/sortable.min.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/chip-popovers.js', () => new Response(readLocal('ui/chip-popovers.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/chip-picker.js', () => new Response(readLocal('ui/chip-picker.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/cards.js', () => new Response(readLocal('ui/cards.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/masonry.js', () => new Response(readLocal('ui/masonry.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/reconciler.js', () => new Response(readLocal('ui/reconciler.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/modals.js', () => new Response(readLocal('ui/modals.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/drag-drop.js', () => new Response(readLocal('ui/drag-drop.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.page('/ui/app.js', () => new Response(readLocal('ui/app.js'), { contentType: 'application/javascript; charset=utf-8', headers: NO_CACHE_HEADERS }));
app.api('/ui/styles.css', () => new Response(readLocal('ui/styles.css'), { contentType: 'text/css; charset=utf-8', headers: NO_CACHE_HEADERS }), 'GET');
app.api('/ui/tabs.css', () => new Response(readLocal('ui/tabs.css'), { contentType: 'text/css; charset=utf-8', headers: NO_CACHE_HEADERS }), 'GET');
app.api('/api/theme', () => resolveHostTheme(), 'GET');
app.api('/api/ui-prefs', () => readUiPrefs(), 'GET');
app.api('/api/ui-prefs', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: Request body must be a non-null plain object.');
  }
  const patch = {};
  if (data.global !== undefined) patch.global = data.global;
  if (data.workspaceId !== undefined) patch.workspaceId = data.workspaceId;
  if (data.workspace !== undefined) patch.workspace = data.workspace;
  return updateUiPrefs(patch);
}, 'POST');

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

app.api('/api/models', () => discoverAvailableModels(), 'GET');

/**
 * Builds the `/api/state` payload without blocking on `git`, `gh`, or model discovery (R33 / #66):
 * cached/stored data is returned immediately and live values hydrate in the background,
 * surfacing on the next poll. `hydrating: true` tells the UI to poll again sooner.
 * @param {string} wsPath
 * @returns {object}
 */
function resumeProgramArchiveWrapUps(programRoot) {
  try {
    const programFile = join(programRoot, '.solony', 'program.json');
    const program = existsSync(programFile) ? readJsonSafe(programFile, null) : null;
    const workspaces = Array.isArray(program?.workspaces) ? program.workspaces : [];
    for (const entry of workspaces) {
      const targetWs = entry && typeof entry.path === 'string' && entry.path.trim()
        ? normalizePath(entry.path.trim())
        : '';
      if (!targetWs || !existsSync(join(targetWs, '.solony', 'workspace.json'))) continue;
      resumeResolvedArchiveWrapUpJobs(targetWs);
    }
  } catch {
    // Non-fatal auto-resume scan error during state read
  }
}

function yieldEventLoop() {
  return new Promise((resolve) => setImmediate(resolve));
}

function buildStateSnapshot(wsPath, options = {}) {
  const issuesMode = options.issuesMode === 'full' ? 'full' : 'summary';
  const modeInfo = detectWorkspaceMode(wsPath);

  if (modeInfo.mode === 'PROGRAM') {
    resumeProgramArchiveWrapUps(modeInfo.canonicalRoot);
    const modelCatalog = getModelCatalogForState();
    const portfolio = getProgramPortfolioState(modeInfo.canonicalRoot, { hydration: 'background', issuesMode });
    const hydrationDetails = {
      git: Boolean(portfolio.hydrationDetails?.git),
      issues: Boolean(portfolio.hydrationDetails?.issues),
      models: Boolean(modelCatalog.hydrating)
    };
    return {
      ...portfolio,
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId,
      uiPrefs: readUiPrefs(),
      linearCredentials: getLinearCredentialStatus(),
      hydrating: Boolean(portfolio.hydrating || modelCatalog.hydrating),
      hydrationDetails
    };
  }
  if (modeInfo.mode === 'WORKSPACE') {
    try {
      resumeResolvedArchiveWrapUpJobs(modeInfo.canonicalRoot);
    } catch {
      // Non-fatal auto-resume scan error during state read
    }
    const modelCatalog = getModelCatalogForState();
    const board = getWorkspaceBoardState(modeInfo.canonicalRoot, { hydration: 'background', issuesMode });
    const hydrationDetails = {
      git: Boolean(board.hydrationDetails?.git),
      issues: Boolean(board.hydrationDetails?.issues),
      models: Boolean(modelCatalog.hydrating)
    };
    return {
      ...board,
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId,
      uiPrefs: readUiPrefs(),
      linearCredentials: getLinearCredentialStatus(),
      worktreePath: modeInfo.worktreePath,
      isLinkedWorktree: modeInfo.isLinkedWorktree,
      hydrating: Boolean(board.hydrating || modelCatalog.hydrating),
      hydrationDetails
    };
  }
  return {
    mode: 'UNINITIALIZED',
    canonicalRoot: modeInfo.canonicalRoot,
    worktreePath: modeInfo.worktreePath,
    isLinkedWorktree: modeInfo.isLinkedWorktree,
    suggestedName: basename(modeInfo.canonicalRoot)
  };
}

/**
 * Async state snapshot builder for `/api/state` (#137, #141).
 * Reports live stage progress into `loadingTracker` and yields between stages/workspaces
 * so concurrent `/api/loading-status` polls return real-time startup feedback.
 * Uses `issuesMode: 'summary'` by default so large issue lists are decoupled from the 3s poll.
 * @param {string} wsPath
 * @param {{ issuesMode?: 'summary' | 'full' }} [options={}]
 * @returns {Promise<object>}
 */
async function buildStateSnapshotAsync(wsPath, options = {}) {
  const issuesMode = options.issuesMode === 'full' ? 'full' : 'summary';
  loadingTracker.begin(wsPath, {
    phase: 'detecting',
    step: 1,
    totalSteps: 5,
    label: 'Detecting workspace mode…'
  });
  const modeInfo = detectWorkspaceMode(wsPath);
  await yieldEventLoop();

  if (modeInfo.mode === 'PROGRAM') {
    const programFile = join(modeInfo.canonicalRoot, '.solony', 'program.json');
    const programManifest = existsSync(programFile) ? readJsonSafe(programFile, null) : null;
    const wsCount = Array.isArray(programManifest?.workspaces) ? programManifest.workspaces.length : 0;
    const totalSteps = Math.max(4, wsCount + 3);
    loadingTracker.update(wsPath, {
      phase: 'workspaces',
      step: 2,
      totalSteps,
      label: wsCount > 0 ? `Loading Program Portfolio (${wsCount} workspaces)…` : 'Loading Program Portfolio…'
    });
    resumeProgramArchiveWrapUps(modeInfo.canonicalRoot);
    await yieldEventLoop();

    const portfolio = await getProgramPortfolioStateAsync(modeInfo.canonicalRoot, {
      hydration: 'background',
      issuesMode,
      onProgress: (stage) => {
        const wsIdx = Number.isInteger(stage.workspaceIndex) ? stage.workspaceIndex : 1;
        loadingTracker.update(wsPath, {
          phase: stage.phase || 'workspaces',
          step: Math.min(totalSteps - 1, 1 + wsIdx),
          totalSteps,
          label: stage.label || 'Loading portfolio workspaces…',
          detail: stage.detail || '',
          workspaceIndex: stage.workspaceIndex,
          workspaceTotal: stage.workspaceTotal,
          workspaceName: stage.workspaceName || ''
        });
      }
    });

    loadingTracker.update(wsPath, {
      phase: 'models',
      step: totalSteps - 1,
      totalSteps,
      label: 'Loading AI model catalog…',
      detail: ''
    });
    const modelCatalog = getModelCatalogForState();
    const hydrationDetails = {
      git: Boolean(portfolio.hydrationDetails?.git),
      issues: Boolean(portfolio.hydrationDetails?.issues),
      models: Boolean(modelCatalog.hydrating)
    };
    loadingTracker.complete(wsPath, { label: 'Program Portfolio ready', totalSteps });
    return {
      ...portfolio,
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId,
      uiPrefs: readUiPrefs(),
      linearCredentials: getLinearCredentialStatus(),
      hydrating: Boolean(portfolio.hydrating || modelCatalog.hydrating),
      hydrationDetails
    };
  }

  if (modeInfo.mode === 'WORKSPACE') {
    try {
      resumeResolvedArchiveWrapUpJobs(modeInfo.canonicalRoot);
    } catch {
      // Non-fatal auto-resume scan error during state read
    }
    loadingTracker.update(wsPath, {
      phase: 'sessions',
      step: 2,
      totalSteps: 5,
      label: 'Scanning active sessions & brain state…'
    });
    await yieldEventLoop();

    const board = getWorkspaceBoardState(modeInfo.canonicalRoot, {
      hydration: 'background',
      issuesMode,
      onProgress: (stage) => {
        const step = stage.phase === 'issues' ? 3 : 2;
        loadingTracker.update(wsPath, {
          phase: stage.phase || 'sessions',
          step,
          totalSteps: 5,
          label: stage.label || 'Hydrating workspace state…',
          detail: stage.detail || ''
        });
      }
    });

    loadingTracker.update(wsPath, {
      phase: 'models',
      step: 4,
      totalSteps: 5,
      label: 'Loading AI model catalog…',
      detail: board.workspace?.name || ''
    });
    await yieldEventLoop();

    const modelCatalog = getModelCatalogForState();
    const hydrationDetails = {
      git: Boolean(board.hydrationDetails?.git),
      issues: Boolean(board.hydrationDetails?.issues),
      models: Boolean(modelCatalog.hydrating)
    };
    loadingTracker.complete(wsPath, { label: 'Workspace ready', totalSteps: 5 });
    return {
      ...board,
      availableModels: modelCatalog.models,
      activeModelId: modelCatalog.activeModelId,
      uiPrefs: readUiPrefs(),
      linearCredentials: getLinearCredentialStatus(),
      worktreePath: modeInfo.worktreePath,
      isLinkedWorktree: modeInfo.isLinkedWorktree,
      hydrating: Boolean(board.hydrating || modelCatalog.hydrating),
      hydrationDetails
    };
  }

  loadingTracker.complete(wsPath, { label: 'Uninitialized repository', totalSteps: 2 });
  return {
    mode: 'UNINITIALIZED',
    canonicalRoot: modeInfo.canonicalRoot,
    worktreePath: modeInfo.worktreePath,
    isLinkedWorktree: modeInfo.isLinkedWorktree,
    suggestedName: basename(modeInfo.canonicalRoot)
  };
}

app.api('/api/loading-status', (data) => loadingTracker.getStatus(resolveTargetWorkspace(data)), 'GET');
app.api('/api/state', (data) => {
  const includeIssues = data && (data.includeIssues === '1' || data.includeIssues === 'true' || data.includeIssues === true);
  return buildStateSnapshotAsync(resolveTargetWorkspace(data), { issuesMode: includeIssues ? 'full' : 'summary' });
}, 'GET');

app.api('/api/init-workspace', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const folderName = basename(canonicalRoot) || 'workspace';
  const workspaceId = (data && data.workspaceId) ? String(data.workspaceId).trim() : folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
  const name = (data && data.name) ? String(data.name).trim() : folderName;
  const description = (data && typeof data.description === 'string') ? data.description : '';
  const linear = (data && data.linear !== undefined) ? data.linear : undefined;
  const issueViews = (data && data.issueViews !== undefined) ? data.issueViews : undefined;

  initWorkspace(canonicalRoot, {
    workspaceId,
    name,
    description,
    ...(linear !== undefined ? { linear } : {}),
    ...(issueViews !== undefined ? { issueViews } : {})
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/workspace-config', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: Request body must be a non-null plain object.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  let credentialChanged = false;
  if (data.clearLinearApiKey === true) {
    setLinearApiKey(null);
    credentialChanged = true;
  } else if (typeof data.linearApiKey === 'string' && data.linearApiKey.trim()) {
    setLinearApiKey(data.linearApiKey.trim());
    credentialChanged = true;
  }

  const patch = {};
  for (const key of ['name', 'description', 'enabled', 'linear', 'issueViews', 'defaultBranchStrategy', 'milestoneSource', 'issueTracker']) {
    if (data[key] !== undefined) patch[key] = data[key];
  }
  if (Object.keys(patch).length > 0) {
    updateWorkspaceConfig(canonicalRoot, patch);
  } else if (!credentialChanged) {
    updateWorkspaceConfig(canonicalRoot, patch);
  }

  if (credentialChanged) {
    clearLinearCatalogCache();
  }
  if (data.linear !== undefined || data.milestoneSource !== undefined || data.issueTracker !== undefined || credentialChanged) {
    clearLinearMilestonesCache(canonicalRoot);
    clearLinearIssuesCache(canonicalRoot);
    refreshLinearMilestonesInBackground(canonicalRoot).catch(() => {});
    try {
      const updatedCfg = getWorkspaceConfig(canonicalRoot)?.workspace;
      if (readPersistedIssueTracker(updatedCfg?.issueTracker) === 'linear') {
        refreshLinearIssuesInBackground(canonicalRoot).catch(() => {});
      }
    } catch { /* ignore */ }
  }

  return {
    ...getWorkspaceBoardState(canonicalRoot),
    linearCredentials: getLinearCredentialStatus()
  };
}, 'POST');

app.api('/api/linear-catalog', async (data) => {
  const creds = getLinearCredentialStatus();
  if (!creds.hasLinearApiKey) {
    return { configured: false, teams: [], projects: [] };
  }
  const forceRefresh = Boolean(
    data && (data.forceRefresh === '1' || data.forceRefresh === 'true' || data.forceRefresh === true)
  );
  try {
    const catalog = await fetchLinearCatalog({ forceRefresh });
    return {
      configured: true,
      teams: catalog.teams,
      projects: catalog.projects
    };
  } catch (err) {
    return {
      configured: true,
      teams: [],
      projects: [],
      error: String(err?.message || 'Failed to load Linear catalog').replace(/^CRITICAL:\s*/i, '')
    };
  }
}, 'GET');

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

app.api('/api/discover-workspaces', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return discoverAntigravityWorkspaces(canonicalRoot);
}, 'GET');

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
  const updated = elevateSession(canonicalRoot, data.conversationId, {
    title: data.title,
    issue: data.issue,
    issues: data.issues
  });
  if (updated.title || updated.issue || (Array.isArray(updated.issues) && updated.issues.length > 0)) {
    const formatted = formatWorkerSessionTitle({
      title: updated.title || `Session ${data.conversationId.slice(0, 8)}`,
      issue: updated.issue,
      issues: updated.issues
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
  demoteSessionToScratch(canonicalRoot, data.conversationId);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/session-update', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to update a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  if (data.clearArchiveWrapUp === true) {
    dismissArchiveWrapUpJob(canonicalRoot, data.conversationId.trim());
  }
  const updated = updateSessionInline(canonicalRoot, data.conversationId, {
    title: data.title,
    issue: data.issue,
    issues: data.issues,
    progress: data.progress,
    ...(data.clearArchiveWrapUp === true ? { clearArchiveWrapUp: true } : {}),
    ...(data.silencedUntil !== undefined ? { silencedUntil: data.silencedUntil } : {}),
    ...(data.isMinimized !== undefined ? { isMinimized: data.isMinimized } : {})
  });
  if (
    updated.title ||
    data.issue !== undefined ||
    data.issues !== undefined
  ) {
    const formatted = formatWorkerSessionTitle({
      title: updated.title || `Session ${data.conversationId.slice(0, 8)}`,
      issue: updated.issue,
      issues: updated.issues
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

async function runGitApiWithStructuredErrors(fn) {
  try {
    return await fn();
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

app.api('/api/git-commit', async (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to commit session changes.');
  }
  const convId = data.conversationId.trim();
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(async () => {
    assertSessionGitActionUnlocked(canonicalRoot, convId);
    return runScopedGitBoardMutationAsync(canonicalRoot, GIT_UI_ACTIONS.COMMIT, {
      conversationId: convId,
      commitMessage: typeof data.commitMessage === 'string' ? data.commitMessage : undefined,
      pushRemote: Boolean(data.pushRemote)
    });
  });
}, 'POST');

app.api('/api/git-push', async (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to push session changes.');
  }
  const convId = data.conversationId.trim();
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(async () => {
    assertSessionGitActionUnlocked(canonicalRoot, convId);
    return runScopedGitBoardMutationAsync(canonicalRoot, GIT_UI_ACTIONS.PUSH, {
      conversationId: convId,
      remote: typeof data.remote === 'string' && data.remote.trim() ? data.remote.trim() : undefined
    });
  });
}, 'POST');

app.api('/api/git-merge', async (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to merge a session branch.');
  }
  const convId = data.conversationId.trim();
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(() => mergeSessionWithAutoConflictResolutionAsync(canonicalRoot, {
    conversationId: convId,
    stashDirtyRoot: Boolean(data.stashDirtyRoot),
    checkoutBaseBranch: Boolean(data.checkoutBaseBranch)
  }));
}, 'POST');

app.api('/api/git-cleanup', async (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to clean up a session worktree.');
  }
  const convId = data.conversationId.trim();
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return runGitApiWithStructuredErrors(async () => {
    assertSessionGitActionUnlocked(canonicalRoot, convId);
    return runScopedGitBoardMutationAsync(canonicalRoot, GIT_UI_ACTIONS.CLEANUP, {
      conversationId: convId,
      deleteBranch: data.deleteBranch !== false
    });
  });
}, 'POST');

app.api('/api/resolve-merge-conflict', async (data) => {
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
  if (mode === 'resolve_conflict') {
    const dispatchRes = await dispatchMergeConflictResolutionAsync(canonicalRoot, convId, {
      errorMessage: errMsg,
      source: 'manual',
      onlyIfAutoTriggerable: false
    });
    if (dispatchRes?.session?.archiveWrapUp?.status === 'RESOLVING_CONFLICT') {
      watchConflictResolutionForResume(canonicalRoot, convId);
    }
    return getWorkspaceBoardState(canonicalRoot, { hydration: 'background' });
  }
  return runGitApiWithStructuredErrors(async () => {
    assertSessionGitActionUnlocked(canonicalRoot, convId);
    const sessFile = join(canonicalRoot, '.solony', 'sessions', `${convId}.json`);
    const sessionData = existsSync(sessFile) ? (readJsonSafe(sessFile, null) || { conversationId: convId }) : { conversationId: convId };
    const prompt = buildDirtyWorktreeCommitPrompt(sessionData, errMsg);
    await executeAgentApiSendMessageAsync({
      conversationId: convId,
      message: prompt,
      canonicalRoot,
      lastEvent: 'Dirty Worktree Commit Requested'
    });
    invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: canonicalRoot });
    return getWorkspaceBoardState(canonicalRoot, { hydration: 'background' });
  });
}, 'POST');

app.api('/api/prepare-launch', async (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null object.');
  }
  if (typeof data.title !== 'string' || !data.title.trim()) {
    throw new TypeError('CRITICAL: title is required to prepare a worker launch.');
  }
  const startedAtMs = Date.now();
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const requestSignature = buildLaunchRequestSignature(canonicalRoot, data);

  if (typeof data.launchId === 'string' && data.launchId.trim()) {
    const reused = preparedLaunchRegistry.reuseIfValid(data.launchId.trim(), canonicalRoot, requestSignature);
    if (reused) {
      lastPreparedLaunch = {
        launchId: reused.launchId,
        model: reused.launchConfig.model,
        title: reused.formattedTitle,
        rawTitle: data.title.trim(),
        canonicalRoot,
        worktree: reused.worktree,
        launchConfig: reused.launchConfig
      };
      return reused;
    }
  }

  try {
    const prep = await prepareWorkerLaunchAsync(canonicalRoot, data);
    const registered = preparedLaunchRegistry.register({
      canonicalRoot,
      rawTitle: data.title.trim(),
      requestSignature,
      previousLaunchId: typeof data.previousLaunchId === 'string' ? data.previousLaunchId : undefined,
      prep
    });
    lastPreparedLaunch = {
      launchId: registered.launchId,
      model: prep.launchConfig.model,
      title: prep.formattedTitle,
      rawTitle: data.title.trim(),
      canonicalRoot,
      worktree: prep.worktree,
      launchConfig: prep.launchConfig
    };
    return { ...prep, launchId: registered.launchId };
  } catch (err) {
    console.error('[solony:launch] /api/prepare-launch failed', {
      durationMs: Math.max(0, Date.now() - startedAtMs),
      branchStrategy: data.branchStrategy || 'isolated_worktree',
      error: err?.message || String(err)
    });
    throw err;
  }
}, 'POST');

function parseOptionalPositiveIntParam(raw) {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw).trim(), 10);
  if (!Number.isInteger(parsed) || parsed < 1) return undefined;
  return parsed;
}

function resolveEffectiveIssuesSearchQuery(canonicalRoot, data) {
  const rawQ = (data && typeof data.q === 'string') ? data.q.trim() : '';
  const rawViewId = (data && typeof data.view === 'string' && data.view.trim()) ? data.view.trim().toLowerCase() : '';
  let matchedView = null;
  if (rawViewId && rawViewId !== 'all') {
    let customViews = [];
    try {
      const cfg = getWorkspaceConfig(canonicalRoot);
      customViews = Array.isArray(cfg.workspace?.issueViews) ? cfg.workspace.issueViews : [];
    } catch {
      // Uninitialized workspace: built-in views still work
    }
    const allViews = resolveWorkspaceIssueViews(customViews);
    matchedView = allViews.find((v) => v.id === rawViewId) || null;
  }
  const viewQuery = matchedView && typeof matchedView.query === 'string' ? matchedView.query.trim() : '';
  let effectiveQuery = rawQ;
  if (viewQuery) {
    if (!rawQ || rawQ === viewQuery) {
      effectiveQuery = viewQuery;
    } else {
      effectiveQuery = `${viewQuery} ${rawQ}`;
    }
  }
  return {
    effectiveQuery,
    viewId: matchedView ? matchedView.id : (rawViewId === 'all' ? 'all' : null)
  };
}

app.api('/api/github-issues', async (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const wantsRefresh = Boolean(data && (data.refresh === '1' || data.refresh === 'true' || data.refresh === true));
  const { effectiveQuery, viewId } = resolveEffectiveIssuesSearchQuery(canonicalRoot, data);
  const wantsSearch = effectiveQuery.length > 0;
  const wantsPagination = Boolean(
    wantsSearch ||
    (data && (
      data.paginated === '1' ||
      data.paginated === 'true' ||
      data.paginated === true ||
      data.page !== undefined ||
      data.openPage !== undefined ||
      data.closedPage !== undefined ||
      data.pageSize !== undefined ||
      data.limit !== undefined ||
      data.cursor !== undefined ||
      data.section !== undefined ||
      data.view !== undefined ||
      data.groupBy !== undefined ||
      data.orderBy !== undefined
    ))
  );

  let wsCfg = null;
  let issueTracker = 'github';
  let effectiveMilestoneSource = 'github';
  try {
    wsCfg = getWorkspaceConfig(canonicalRoot)?.workspace || null;
    issueTracker = readPersistedIssueTracker(wsCfg?.issueTracker);
    effectiveMilestoneSource = issueTracker === 'linear'
      ? 'linear'
      : resolveEffectiveMilestoneSource(wsCfg?.milestoneSource, wsCfg?.linear || null);
  } catch {
    issueTracker = 'github';
    effectiveMilestoneSource = 'github';
  }

  if (issueTracker === 'linear') {
    if (!wantsPagination) {
      if (wantsRefresh) {
        const snap = await refreshLinearIssuesInBackground(canonicalRoot, { linear: wsCfg?.linear || null }).catch(() => null);
        return Array.isArray(snap?.issues) ? snap.issues : [];
      }
      const snap = getWorkspaceLinearIssues(canonicalRoot, { linear: wsCfg?.linear || null });
      return Array.isArray(snap?.issues) ? snap.issues : [];
    }

    const sectionRaw = typeof data?.section === 'string' && data.section.trim() ? data.section.trim().toLowerCase() : 'all';
    const section = sectionRaw === 'completed' ? 'closed' : sectionRaw;
    const page = parseOptionalPositiveIntParam(data?.page);
    const openPage = parseOptionalPositiveIntParam(data?.openPage);
    const closedPage = parseOptionalPositiveIntParam(data?.closedPage);
    const pageSize = parseOptionalPositiveIntParam(data?.pageSize !== undefined ? data?.pageSize : data?.limit);
    const cursor = (typeof data?.cursor === 'string' && data.cursor.trim()) ? data.cursor.trim() : undefined;
    const upToPage = Boolean(data && (data.upToPage === '1' || data.upToPage === 'true' || data.upToPage === true));
    const sort = data?.sort === 'wave' ? 'wave' : 'default';
    const rawGroupBy = typeof data?.groupBy === 'string' && data.groupBy.trim() ? data.groupBy.trim().toLowerCase() : undefined;
    const groupBy = rawGroupBy && VALID_ISSUE_GROUP_BY.includes(rawGroupBy) ? rawGroupBy : undefined;
    const rawOrderBy = typeof data?.orderBy === 'string' && data.orderBy.trim() ? data.orderBy.trim().toLowerCase() : undefined;
    const orderBy = rawOrderBy && VALID_ISSUE_ORDER_BY.includes(rawOrderBy) ? rawOrderBy : undefined;

    let atomicProjects = [];
    try {
      const board = getWorkspaceBoardState(canonicalRoot, { hydration: 'background', issuesMode: 'summary' });
      atomicProjects = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
    } catch {
      // Workspace may not be initialized yet
    }

    if (wantsSearch) {
      const searched = await searchLinearIssuesAsync(canonicalRoot, {
        query: effectiveQuery,
        section,
        ...(page !== undefined ? { page } : {}),
        ...(openPage !== undefined ? { openPage } : {}),
        ...(closedPage !== undefined ? { closedPage } : {}),
        ...(pageSize !== undefined ? { pageSize: Math.min(pageSize, 100) } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
        upToPage,
        sort,
        ...(groupBy !== undefined ? { groupBy } : {}),
        ...(orderBy !== undefined ? { orderBy } : {}),
        forceRefresh: wantsRefresh
      });
      if (searched.section === 'all') {
        return {
          ...searched,
          ...(viewId ? { view: viewId } : {}),
          open: {
            ...searched.open,
            items: enrichIssuesWithSessions(searched.open.items, atomicProjects)
          },
          closed: {
            ...searched.closed,
            items: enrichIssuesWithSessions(searched.closed.items, atomicProjects)
          },
          issues: enrichIssuesWithSessions(searched.issues, atomicProjects)
        };
      }
      return {
        ...searched,
        ...(viewId ? { view: viewId } : {}),
        items: enrichIssuesWithSessions(searched.items, atomicProjects)
      };
    }

    let snap = null;
    if (wantsRefresh) {
      snap = await refreshLinearIssuesInBackground(canonicalRoot, { linear: wsCfg?.linear || null }).catch(() => null);
    }
    if (!snap) {
      snap = getWorkspaceLinearIssues(canonicalRoot, { linear: wsCfg?.linear || null });
    }
    const rawIssues = Array.isArray(snap?.issues) ? snap.issues : [];
    const paged = paginateLinearIssues(rawIssues, {
      section,
      ...(page !== undefined ? { page } : {}),
      ...(openPage !== undefined ? { openPage } : {}),
      ...(closedPage !== undefined ? { closedPage } : {}),
      ...(pageSize !== undefined ? { pageSize } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
      upToPage,
      sort,
      ...(groupBy !== undefined ? { groupBy } : {}),
      ...(orderBy !== undefined ? { orderBy } : {}),
      meta: snap?.meta || null,
      version: snap?.version || null
    });

    if (paged.section === 'all') {
      return {
        ...paged,
        ...(viewId ? { view: viewId } : {}),
        open: {
          ...paged.open,
          items: enrichIssuesWithSessions(paged.open.items, atomicProjects)
        },
        closed: {
          ...paged.closed,
          items: enrichIssuesWithSessions(paged.closed.items, atomicProjects)
        },
        issues: enrichIssuesWithSessions(paged.issues, atomicProjects)
      };
    }
    return {
      ...paged,
      ...(viewId ? { view: viewId } : {}),
      items: enrichIssuesWithSessions(paged.items, atomicProjects)
    };
  }

  const useLinearMilestones = effectiveMilestoneSource === 'linear';
  const applyMilestones = (items, linearSnap) => (useLinearMilestones
    ? enrichIssuesWithMilestones(items, linearSnap, { stripGitHubMilestones: true })
    : items);

  if (!wantsPagination) {
    if (wantsRefresh) {
      const [freshIssues, linearSnapshot] = await Promise.all([
        refreshGitHubIssuesInBackground(canonicalRoot),
        useLinearMilestones
          ? refreshLinearMilestonesInBackground(canonicalRoot).catch(() => null)
          : Promise.resolve(null)
      ]);
      return applyMilestones(freshIssues, linearSnapshot);
    }
    const linearSnapshot = useLinearMilestones
      ? getWorkspaceLinearMilestones(canonicalRoot, { nonBlocking: true })
      : null;
    return applyMilestones(fetchGitHubIssues(canonicalRoot), linearSnapshot);
  }

  const sectionRaw = typeof data?.section === 'string' && data.section.trim() ? data.section.trim().toLowerCase() : 'all';
  const section = sectionRaw === 'completed' ? 'closed' : sectionRaw;
  const page = parseOptionalPositiveIntParam(data?.page);
  const openPage = parseOptionalPositiveIntParam(data?.openPage);
  const closedPage = parseOptionalPositiveIntParam(data?.closedPage);
  const pageSize = parseOptionalPositiveIntParam(data?.pageSize !== undefined ? data?.pageSize : data?.limit);
  const cursor = (typeof data?.cursor === 'string' && data.cursor.trim()) ? data.cursor.trim() : undefined;
  const upToPage = Boolean(data && (data.upToPage === '1' || data.upToPage === 'true' || data.upToPage === true));
  const sort = data?.sort === 'wave' ? 'wave' : 'default';
  const rawGroupBy = typeof data?.groupBy === 'string' && data.groupBy.trim() ? data.groupBy.trim().toLowerCase() : undefined;
  const groupBy = rawGroupBy && VALID_ISSUE_GROUP_BY.includes(rawGroupBy) ? rawGroupBy : undefined;
  const rawOrderBy = typeof data?.orderBy === 'string' && data.orderBy.trim() ? data.orderBy.trim().toLowerCase() : undefined;
  const orderBy = rawOrderBy && VALID_ISSUE_ORDER_BY.includes(rawOrderBy) ? rawOrderBy : undefined;

  let atomicProjects = [];
  try {
    const board = getWorkspaceBoardState(canonicalRoot, { hydration: 'background', issuesMode: 'summary' });
    atomicProjects = Array.isArray(board.atomicProjects) ? board.atomicProjects : [];
  } catch {
    // Workspace may not be initialized yet
  }

  if (wantsSearch) {
    const [searched, linearSnapshot] = await Promise.all([
      searchGitHubIssuesAsync(canonicalRoot, {
        query: effectiveQuery,
        section,
        ...(page !== undefined ? { page } : {}),
        ...(openPage !== undefined ? { openPage } : {}),
        ...(closedPage !== undefined ? { closedPage } : {}),
        ...(pageSize !== undefined ? { pageSize: Math.min(pageSize, 100) } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
        upToPage,
        sort,
        ...(groupBy !== undefined ? { groupBy } : {}),
        ...(orderBy !== undefined ? { orderBy } : {}),
        forceRefresh: wantsRefresh
      }),
      useLinearMilestones
        ? (wantsRefresh
            ? refreshLinearMilestonesInBackground(canonicalRoot).catch(() => null)
            : Promise.resolve(getWorkspaceLinearMilestones(canonicalRoot, { nonBlocking: true })))
        : Promise.resolve(null)
    ]);

    const enrichList = (items) => enrichIssuesWithSessions(
      applyMilestones(items, linearSnapshot),
      atomicProjects
    );

    if (searched.section === 'all') {
      return {
        ...searched,
        ...(viewId ? { view: viewId } : {}),
        open: {
          ...searched.open,
          items: enrichList(searched.open.items)
        },
        closed: {
          ...searched.closed,
          items: enrichList(searched.closed.items)
        },
        issues: enrichList(searched.issues)
      };
    }
    return {
      ...searched,
      ...(viewId ? { view: viewId } : {}),
      items: enrichList(searched.items)
    };
  }

  let linearSnapshot = null;
  if (wantsRefresh) {
    const [, freshLinear] = await Promise.all([
      refreshGitHubIssuesInBackground(canonicalRoot),
      useLinearMilestones
        ? refreshLinearMilestonesInBackground(canonicalRoot).catch(() => null)
        : Promise.resolve(null)
    ]);
    linearSnapshot = freshLinear;
  } else if (useLinearMilestones) {
    linearSnapshot = getWorkspaceLinearMilestones(canonicalRoot, { nonBlocking: true });
  }

  let rawIssues = fetchGitHubIssues(canonicalRoot, { nonBlocking: false });
  let meta = getGitHubIssuesMeta(canonicalRoot);
  let version = getGitHubIssuesVersion(canonicalRoot);

  // If the user paginates beyond the currently cached window and GitHub has more remote pages, fetch on demand.
  if ((section === 'open' || section === 'closed') && meta) {
    const effectivePageSize = pageSize || 50;
    const requestedEnd = cursor && /^o:(\d+)$/.test(cursor)
      ? (Number.parseInt(cursor.slice(2), 10) + effectivePageSize)
      : ((page || 1) * effectivePageSize);
    const loadedCount = section === 'open' ? meta.loadedOpenCount : meta.loadedClosedCount;
    const isTruncated = section === 'open' ? meta.openTruncated : meta.closedTruncated;
    if (isTruncated && requestedEnd > loadedCount) {
      const more = await fetchMoreGitHubIssuesAsync(canonicalRoot, {
        section,
        ...(orderBy !== undefined ? { orderBy } : {})
      });
      rawIssues = more.issues;
      meta = more.meta;
      version = more.version;
    }
  }

  const milestoneEnrichedRaw = applyMilestones(rawIssues, linearSnapshot);

  const paged = paginateGitHubIssues(milestoneEnrichedRaw, {
    section,
    ...(page !== undefined ? { page } : {}),
    ...(openPage !== undefined ? { openPage } : {}),
    ...(closedPage !== undefined ? { closedPage } : {}),
    ...(pageSize !== undefined ? { pageSize } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
    upToPage,
    sort,
    ...(groupBy !== undefined ? { groupBy } : {}),
    ...(orderBy !== undefined ? { orderBy } : {}),
    meta,
    version
  });

  if (paged.section === 'all') {
    return {
      ...paged,
      ...(viewId ? { view: viewId } : {}),
      open: {
        ...paged.open,
        items: enrichIssuesWithSessions(paged.open.items, atomicProjects)
      },
      closed: {
        ...paged.closed,
        items: enrichIssuesWithSessions(paged.closed.items, atomicProjects)
      },
      issues: enrichIssuesWithSessions(paged.issues, atomicProjects)
    };
  }

  return {
    ...paged,
    ...(viewId ? { view: viewId } : {}),
    items: enrichIssuesWithSessions(paged.items, atomicProjects)
  };
}, 'GET');

// R23 (#53) & #128: Worker-card & Issues-tab status transitions — close (Done/Canceled) / reopen GitHub issues.
app.api('/api/issue-state', async (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: request body must be a JSON object.');
  }
  if (data.issueNumber === undefined || data.issueNumber === null || data.issueNumber === '') {
    throw new TypeError('CRITICAL: issueNumber is required to change an issue state.');
  }
  if (typeof data.state !== 'string' || !data.state.trim()) {
    throw new TypeError('CRITICAL: state ("OPEN" or "CLOSED") is required to change an issue state.');
  }
  const rawStateReason = data.stateReason !== undefined ? data.stateReason : data.state_reason;
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  let issueTracker = 'github';
  try {
    issueTracker = readPersistedIssueTracker(getWorkspaceConfig(canonicalRoot)?.workspace?.issueTracker);
  } catch {
    issueTracker = 'github';
  }
  if (issueTracker === 'linear') {
    const issueKey = String(data.issueNumber).trim();
    const normState = data.state.trim().toUpperCase();
    if (normState === 'CLOSED') {
      const reason = typeof rawStateReason === 'string' && rawStateReason.trim().toUpperCase() === 'NOT_PLANNED'
        ? 'NOT_PLANNED'
        : 'COMPLETED';
      await closeLinearIssue(canonicalRoot, { issueKey, stateReason: reason });
    } else if (normState === 'OPEN') {
      await reopenLinearIssue(canonicalRoot, { issueKey });
    } else {
      throw new TypeError('CRITICAL: state must be "OPEN" or "CLOSED".');
    }
  } else {
    await setGitHubIssueStateAsync(canonicalRoot, {
      issueNumber: data.issueNumber,
      state: data.state,
      ...(rawStateReason !== undefined ? { stateReason: rawStateReason } : {})
    });
  }
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

// #126, #127: Inline issue priority & AI model picker updates.
app.api('/api/issue-update', async (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: request body must be a JSON object.');
  }
  if (data.issueNumber === undefined || data.issueNumber === null || data.issueNumber === '') {
    throw new TypeError('CRITICAL: issueNumber is required to update an issue.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  let issueTracker = 'github';
  try {
    issueTracker = readPersistedIssueTracker(getWorkspaceConfig(canonicalRoot)?.workspace?.issueTracker);
  } catch {
    issueTracker = 'github';
  }
  if (issueTracker === 'linear') {
    await updateLinearIssue(canonicalRoot, {
      issueKey: String(data.issueNumber).trim(),
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.body !== undefined ? { description: data.body } : {}),
      ...(data.modelTag !== undefined ? { modelTag: data.modelTag } : {}),
      ...(data.wave !== undefined ? { wave: data.wave } : {}),
      ...(data.bundle !== undefined ? { bundle: data.bundle } : {}),
      ...(data.priority !== undefined ? { priority: data.priority } : {}),
      ...(data.addLabels !== undefined ? { addLabels: data.addLabels } : {}),
      ...(data.removeLabels !== undefined ? { removeLabels: data.removeLabels } : {})
    });
  } else {
    const patch = {
      issueNumber: data.issueNumber,
      ...(data.title !== undefined ? { title: data.title } : {}),
      ...(data.body !== undefined ? { body: data.body } : {}),
      ...(data.modelTag !== undefined ? { modelTag: data.modelTag } : {}),
      ...(data.wave !== undefined ? { wave: data.wave } : {}),
      ...(data.bundle !== undefined ? { bundle: data.bundle } : {}),
      ...(data.priority !== undefined ? { priority: data.priority } : {}),
      ...(data.addLabels !== undefined ? { addLabels: data.addLabels } : {}),
      ...(data.removeLabels !== undefined ? { removeLabels: data.removeLabels } : {})
    };
    updateWorkspaceIssue(canonicalRoot, patch);
  }
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/archive-session', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to archive a session.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const convId = data.conversationId.trim();
  try {
    assertSessionGitActionUnlocked(canonicalRoot, convId);
    const { job, alreadyRunning } = startArchiveWrapUpJob(canonicalRoot, data);
    invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: canonicalRoot });
    return {
      ...getWorkspaceBoardState(canonicalRoot, { hydration: 'background' }),
      archiveJob: job,
      alreadyRunning
    };
  } catch (err) {
    const payload = {
      error: err?.message || 'Archive wrap-up failed',
      errorCode: (err && typeof err.code === 'string' && err.code.trim()) ? err.code.trim() : 'ARCHIVE_WRAP_UP_FAILED',
      ...(err && typeof err.failedStepId === 'string' ? { failedStepId: err.failedStepId } : {}),
      ...(err && err.archiveWrapUp && typeof err.archiveWrapUp === 'object' ? { archiveWrapUp: err.archiveWrapUp } : {}),
      ...(err && err.details && typeof err.details === 'object' ? err.details : {})
    };
    return new Response(JSON.stringify(payload), {
      status: 409,
      contentType: 'application/json; charset=utf-8',
      headers: NO_CACHE_HEADERS
    });
  }
}, 'POST');

app.api('/api/dismiss-archive-wrapup', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to dismiss an archive wrap-up error.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  const convId = data.conversationId.trim();
  try {
    dismissArchiveWrapUpJob(canonicalRoot, convId);
    invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: canonicalRoot });
    return getWorkspaceBoardState(canonicalRoot, { hydration: 'background' });
  } catch (err) {
    const payload = {
      error: err?.message || 'Failed to dismiss archive wrap-up error',
      errorCode: 'ARCHIVE_WRAP_UP_ACTIVE'
    };
    return new Response(JSON.stringify(payload), {
      status: 409,
      contentType: 'application/json; charset=utf-8',
      headers: NO_CACHE_HEADERS
    });
  }
}, 'POST');

app.api('/api/reorder-cards', (data) => {
  if (!data || typeof data !== 'object') {
    throw new TypeError('CRITICAL: payload must be a non-null object.');
  }
  if (data.targetTier !== 'ATOMIC' && data.targetTier !== 'SCRATCH') {
    throw new TypeError('CRITICAL: targetTier must be ATOMIC or SCRATCH.');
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
  const defaultOrder = { active: [], scratch: [] };
  const parsed = existsSync(orderFilePath) ? readJsonSafe(orderFilePath, null) : null;
  const currentOrder = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : defaultOrder;

  const cleanIds = data.orderedIds.map((id) => id.trim());
  if (data.targetTier === 'ATOMIC') currentOrder.active = cleanIds;
  else if (data.targetTier === 'SCRATCH') currentOrder.scratch = cleanIds;

  writeJsonAtomic(orderFilePath, currentOrder);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/reorder-workspaces', (data) => {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: payload must be a non-null object.');
  }
  if (!Array.isArray(data.orderedIds) || data.orderedIds.length === 0) {
    throw new TypeError('CRITICAL: orderedIds must be a non-empty Array.');
  }
  for (let i = 0; i < data.orderedIds.length; i += 1) {
    if (typeof data.orderedIds[i] !== 'string' || !data.orderedIds[i].trim()) {
      throw new TypeError(`CRITICAL: ID at index ${i} must be a non-empty string.`);
    }
  }

  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  return reorderProgramWorkspaces(canonicalRoot, {
    orderedIds: data.orderedIds.map((id) => id.trim())
  });
}, 'POST');

function runStartupArchiveRecovery(workspacePath) {
  try {
    const modeInfo = detectWorkspaceMode(workspacePath);
    if (modeInfo.mode === 'WORKSPACE') {
      recoverOrphanedArchiveWrapUpJobs(modeInfo.canonicalRoot, { startupRecovery: true });
      resumeResolvedArchiveWrapUpJobs(modeInfo.canonicalRoot);
      return;
    }
    if (modeInfo.mode === 'PROGRAM') {
      const programFile = join(modeInfo.canonicalRoot, '.solony', 'program.json');
      const program = existsSync(programFile) ? readJsonSafe(programFile, null) : null;
      const workspaces = Array.isArray(program?.workspaces) ? program.workspaces : [];
      for (const entry of workspaces) {
        const wsPath = entry && typeof entry.path === 'string' && entry.path.trim()
          ? normalizePath(entry.path.trim())
          : '';
        if (!wsPath || !existsSync(join(wsPath, '.solony', 'workspace.json'))) continue;
        recoverOrphanedArchiveWrapUpJobs(wsPath, { startupRecovery: true });
        resumeResolvedArchiveWrapUpJobs(wsPath);
      }
    }
  } catch {
    // Ignore uninitialized or unreachable startup workspace paths
  }
}

app.run();

// Non-blocking startup recovery & pre-warm (R33 / #137): start HTTP listening first so `/` and
// `/api/loading-status` respond immediately while recovery and initial hydration run asynchronously.
setImmediate(() => {
  runStartupArchiveRecovery(DEFAULT_WORKSPACE);
  buildStateSnapshotAsync(DEFAULT_WORKSPACE).catch((err) => {
    console.warn(`[solony] startup state pre-warm skipped for '${DEFAULT_WORKSPACE}': ${err?.message || err}`);
  });
});

// Override sidecar_sdk agentapi routes with non-blocking async execFile handlers (R31 / #63)
// so language_server.exe RPC calls never stall the HTTP event loop and trigger 'plugin unavailable'.
app.api('/_sidecar/get-conversation-metadata', async (data) => {
  return executeAgentApiGetConversationMetadataAsync({
    conversationId: data?.conversationId || ''
  });
}, 'POST');

app.api('/_sidecar/send-message', async (data) => {
  return executeAgentApiSendMessageAsync({
    conversationId: data?.conversationId || '',
    message: data?.message || '',
    title: data?.title || null,
    projectId: data?.projectId || null
  });
}, 'POST');

app.api('/_sidecar/new-conversation', async (data) => {
  const claimed = preparedLaunchRegistry.claim({
    launchId: typeof data?.launchId === 'string' ? data.launchId : undefined,
    title: typeof data?.title === 'string' ? data.title : undefined,
    message: typeof data?.message === 'string' ? data.message : undefined
  });
  const prep = claimed || lastPreparedLaunch;
  if (!claimed || lastPreparedLaunch?.launchId === claimed.launchId) {
    lastPreparedLaunch = null;
  }
  const promptModel = extractPromptExecutionModel(typeof data?.message === 'string' ? data.message : null);
  const resolvedModel = (data && data.model) || prep?.model || promptModel || 'default';
  const resolvedTitle = (data && data.title) || prep?.title || '';
  try {
    const result = await executeAgentApiNewConversationAsync({
      message: data?.message || '',
      model: resolvedModel,
      title: resolvedTitle,
      projectId: data?.projectId || null,
      preparedLaunch: prep
    });
    if (claimed) {
      preparedLaunchRegistry.complete(claimed.launchId);
    }
    return result;
  } catch (err) {
    if (claimed) {
      preparedLaunchRegistry.restore(claimed.launchId);
    }
    if (lastPreparedLaunch === null && prep) {
      lastPreparedLaunch = prep;
    }
    throw err;
  }
}, 'POST');
