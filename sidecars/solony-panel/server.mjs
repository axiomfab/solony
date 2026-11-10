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
  demoteSessionToScratch,
  detectWorkspaceMode,
  discoverAvailableModels,
  elevateSession,
  extractIssueReferences,
  getProgramPortfolioState,
  getWorkspaceBoardState,
  initProgram,
  initWorkspace,
  loadWorkspaceRoadmap,
  mergeSessionBranch,
  readJsonSafe,
  unbundleSession,
  updateSessionInline,
  upsertClusterDeliverable,
  upsertRoadmapItem,
  fetchGitHubIssues,
  linkIssueToMilestone,
  formatWorkerSessionTitle,
  syncAnnotationTitle,
  prepareWorkerLaunch,
  executeAgentApiNewConversation,
  writeJsonAtomic
} from '../../src/core/solony-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = process.cwd();
let lastPreparedLaunch = null;

const app = new SidecarApp();
const readLocal = (rel) => readFileSync(join(HERE, rel), 'utf8');

app.page('/', () => readLocal('ui/index.html'));
app.page('/ui/sortable.min.js', () => readLocal('ui/sortable.min.js'));
app.page('/ui/cards.js', () => readLocal('ui/cards.js'));
app.page('/ui/reconciler.js', () => readLocal('ui/reconciler.js'));
app.page('/ui/modals.js', () => readLocal('ui/modals.js'));
app.page('/ui/drag-drop.js', () => readLocal('ui/drag-drop.js'));
app.page('/ui/app.js', () => readLocal('ui/app.js'));
app.api('/ui/styles.css', () => new Response(readLocal('ui/styles.css'), { contentType: 'text/css' }), 'GET');
app.api('/ui/tabs.css', () => new Response(readLocal('ui/tabs.css'), { contentType: 'text/css' }), 'GET');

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

app.api('/api/state', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const modeInfo = detectWorkspaceMode(wsPath);

  if (modeInfo.mode === 'PROGRAM') {
    return getProgramPortfolioState(modeInfo.canonicalRoot);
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
    progress: data.progress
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

app.api('/api/git-merge', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to merge a session branch.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  mergeSessionBranch(canonicalRoot, data.conversationId.trim());
  clearSessionGitStateCache();
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

app.api('/api/git-cleanup', (data) => {
  if (!data || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to clean up a session worktree.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  cleanupSessionWorktree(canonicalRoot, data.conversationId.trim(), {
    deleteBranch: data.deleteBranch !== false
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
  const convId = data.conversationId.trim();
  const sessionFile = join(canonicalRoot, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;

  const targetMilestoneId = (typeof data.milestoneId === 'string' && data.milestoneId.trim())
    ? data.milestoneId.trim()
    : (typeof existingSession?.roadmapItemId === 'string' && existingSession.roadmapItemId.trim() ? existingSession.roadmapItemId.trim() : '');

  if (data.shipMilestone && targetMilestoneId) {
    upsertRoadmapItem(canonicalRoot, {
      id: targetMilestoneId,
      title: targetMilestoneId,
      status: 'SHIPPED'
    });
  }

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
        const wsFile = join(canonicalRoot, '.solony', 'workspace.json');
        const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
        const roadmapItems = loadWorkspaceRoadmap(canonicalRoot, wsConfig || {});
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
      closeGitHubIssue(canonicalRoot, { issueNumber: num, comment });
    }
  }

  archiveSession(canonicalRoot, convId);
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
  return executeAgentApiNewConversation({
    message: data?.message || '',
    model: resolvedModel,
    title: resolvedTitle,
    projectId: data?.projectId || null,
    preparedLaunch: prep
  });
}, 'POST');
