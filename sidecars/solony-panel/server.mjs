import { readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  bundleSessionsToCluster,
  detectWorkspaceMode,
  elevateSession,
  getProgramPortfolioState,
  getWorkspaceBoardState,
  initProgram,
  initWorkspace,
  unbundleSession,
  upsertClusterDeliverable,
  upsertRoadmapItem
} from '../../src/core/solony-core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_WORKSPACE = process.cwd();

const app = new SidecarApp();
const readLocal = (rel) => readFileSync(join(HERE, rel), 'utf8');

app.page('/', () => readLocal('ui/index.html'));
app.page('/ui/app.js', () => readLocal('ui/app.js'));
app.api('/ui/styles.css', () => new Response(readLocal('ui/styles.css'), { contentType: 'text/css' }), 'GET');

/**
 * Resolves the target workspace path from request query/body `workspaceUri` or `workspacePath`.
 * @param {object} data
 * @returns {string}
 */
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

// GET /api/state -> Detects mode (UNINITIALIZED | WORKSPACE | PROGRAM) and returns corresponding state
app.api('/api/state', (data) => {
  const wsPath = resolveTargetWorkspace(data);
  const modeInfo = detectWorkspaceMode(wsPath);

  if (modeInfo.mode === 'PROGRAM') {
    return getProgramPortfolioState(modeInfo.canonicalRoot);
  }
  if (modeInfo.mode === 'WORKSPACE') {
    return {
      ...getWorkspaceBoardState(modeInfo.canonicalRoot),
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

// POST /api/init-workspace -> Mode 0 action: Activate Solony Workspace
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

// POST /api/init-program -> Mode 0 action: Initialize as Program HQ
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

// POST /api/elevate -> Elevate a SCRATCH session to ATOMIC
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
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

// POST /api/bundle -> Bundle 1..N sessions into a Cluster Project
app.api('/api/bundle', (data) => {
  if (!data || typeof data.clusterId !== 'string' || typeof data.title !== 'string') {
    throw new TypeError('CRITICAL: clusterId and title are required to bundle sessions.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  bundleSessionsToCluster(canonicalRoot, {
    clusterId: data.clusterId,
    title: data.title,
    roadmapItemId: data.roadmapItemId || null,
    sessionIds: Array.isArray(data.sessionIds) ? data.sessionIds : [],
    branchPatterns: Array.isArray(data.branchPatterns) ? data.branchPatterns : [],
    deliverables: Array.isArray(data.deliverables) ? data.deliverables : []
  });
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

// POST /api/unbundle -> Unbundle a session from a Cluster Project
app.api('/api/unbundle', (data) => {
  if (!data || typeof data.conversationId !== 'string' || typeof data.clusterId !== 'string') {
    throw new TypeError('CRITICAL: conversationId and clusterId are required to unbundle.');
  }
  const wsPath = resolveTargetWorkspace(data);
  const { canonicalRoot } = detectWorkspaceMode(wsPath);
  unbundleSession(canonicalRoot, data.conversationId, data.clusterId);
  return getWorkspaceBoardState(canonicalRoot);
}, 'POST');

// POST /api/roadmap -> Add or update a Roadmap Milestone item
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

// POST /api/cluster-deliverable -> Add or toggle a Cluster deliverable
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

app.run();
