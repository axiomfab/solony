import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { computeProgress } from './initializers.mjs';
import { parseRoadmapMarkdown, resolveRoadmapFilePath, updateRoadmapMarkdownInPlace } from './roadmap-markdown.mjs';
import { elevateSession } from './session-manager.mjs';

/**
 * Bundles 1..N sessions into a Cluster Project (.solony/projects/<clusterId>.json)
 * and links each member session's `clusterId` and `tier: "ATOMIC"`.
 * @param {string} canonicalRoot
 * @param {{ clusterId: string, title: string, sessionIds: Array<string>, roadmapItemId?: string | null, branchPatterns?: Array<string>, deliverables?: Array<object>, decisions?: Array<string> }} clusterConfig
 * @returns {object}
 */
export function bundleSessionsToCluster(canonicalRoot, clusterConfig) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!clusterConfig || typeof clusterConfig !== 'object') {
    throw new TypeError('CRITICAL: clusterConfig must be a non-null object.');
  }
  if (typeof clusterConfig.clusterId !== 'string' || !clusterConfig.clusterId.trim()) {
    throw new TypeError('CRITICAL: clusterConfig.clusterId must be a non-empty string.');
  }
  if (typeof clusterConfig.title !== 'string' || !clusterConfig.title.trim()) {
    throw new TypeError('CRITICAL: clusterConfig.title must be a non-empty string.');
  }
  if (!Array.isArray(clusterConfig.sessionIds)) {
    throw new TypeError('CRITICAL: clusterConfig.sessionIds must be an Array.');
  }

  const root = normalizePath(canonicalRoot);
  const projectsDir = join(root, '.solony', 'projects');
  mkdirSync(projectsDir, { recursive: true });

  const clusterId = clusterConfig.clusterId.trim();
  const clusterFile = join(projectsDir, `${clusterId}.json`);
  const now = new Date().toISOString();

  const existing = existsSync(clusterFile)
    ? readJsonSafe(clusterFile, null)
    : null;

  const mergedSessions = Array.from(
    new Set([
      ...(existing && Array.isArray(existing.bundledSessions) ? existing.bundledSessions : []),
      ...clusterConfig.sessionIds.map((id) => String(id).trim()).filter(Boolean)
    ])
  );

  const deliverables = Array.isArray(clusterConfig.deliverables)
    ? clusterConfig.deliverables
    : (existing && Array.isArray(existing.deliverables) ? existing.deliverables : []);

  const progress = clusterConfig.progress && clusterConfig.progress.source === 'MANUAL'
    ? clusterConfig.progress
    : computeProgress(deliverables, 'done');

  const clusterData = {
    schemaVersion: '0.2.0',
    clusterId,
    title: clusterConfig.title.trim(),
    roadmapItemId: clusterConfig.roadmapItemId !== undefined
      ? clusterConfig.roadmapItemId
      : (existing ? existing.roadmapItemId : null),
    status: clusterConfig.status || (existing ? existing.status : 'ACTIVE'),
    progress,
    createdAt: existing ? existing.createdAt : now,
    completedAt: clusterConfig.status === 'COMPLETED' ? now : null,
    branchPatterns: Array.isArray(clusterConfig.branchPatterns)
      ? clusterConfig.branchPatterns
      : (existing && Array.isArray(existing.branchPatterns) ? existing.branchPatterns : []),
    bundledSessions: mergedSessions,
    deliverables,
    decisions: Array.isArray(clusterConfig.decisions)
      ? clusterConfig.decisions
      : (existing && Array.isArray(existing.decisions) ? existing.decisions : [])
  };

  writeJsonAtomic(clusterFile, clusterData);

  for (const sessionId of mergedSessions) {
    elevateSession(root, sessionId, {
      clusterId,
      ...(clusterData.roadmapItemId ? { roadmapItemId: clusterData.roadmapItemId } : {})
    });
  }

  return clusterData;
}

/**
 * Unbundles a session from a Cluster Project and returns it to a standalone Atomic Project.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {string} clusterId
 * @returns {{ cluster: object, session: object }}
 */
export function unbundleSession(canonicalRoot, conversationId, clusterId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (typeof clusterId !== 'string' || !clusterId.trim()) {
    throw new TypeError('CRITICAL: clusterId must be a non-empty string.');
  }

  const root = normalizePath(canonicalRoot);
  const cleanClusterId = clusterId.trim();
  const cleanConvId = conversationId.trim();
  const clusterFile = join(root, '.solony', 'projects', `${cleanClusterId}.json`);

  if (!existsSync(clusterFile)) {
    throw new Error(`CRITICAL: Cluster file not found: '${clusterFile}'.`);
  }

  const cluster = readJsonSafe(clusterFile, {
    schemaVersion: '0.2.0',
    clusterId: cleanClusterId,
    title: cleanClusterId,
    status: 'ACTIVE',
    bundledSessions: [],
    deliverables: [],
    decisions: []
  });
  cluster.bundledSessions = Array.isArray(cluster.bundledSessions)
    ? cluster.bundledSessions.filter((id) => id !== cleanConvId)
    : [];

  writeJsonAtomic(clusterFile, cluster);

  const session = elevateSession(root, cleanConvId, {
    clusterId: null
  });

  return { cluster, session };
}

/**
 * Adds or toggles a deliverable on a Cluster Project and recomputes derived progress.
 * @param {string} canonicalRoot
 * @param {string} clusterId
 * @param {{ id: string, title?: string, done: boolean }} deliverableUpdate
 * @returns {object}
 */
export function upsertClusterDeliverable(canonicalRoot, clusterId, deliverableUpdate) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof clusterId !== 'string' || !clusterId.trim()) {
    throw new TypeError('CRITICAL: clusterId must be a non-empty string.');
  }
  if (!deliverableUpdate || typeof deliverableUpdate !== 'object' || typeof deliverableUpdate.id !== 'string' || !deliverableUpdate.id.trim()) {
    throw new TypeError('CRITICAL: deliverableUpdate with a non-empty id string is required.');
  }

  const root = normalizePath(canonicalRoot);
  const cleanClusterId = clusterId.trim();
  const clusterFile = join(root, '.solony', 'projects', `${cleanClusterId}.json`);
  if (!existsSync(clusterFile)) {
    throw new Error(`CRITICAL: Cluster file not found: '${clusterFile}'.`);
  }

  const cluster = readJsonSafe(clusterFile, {
    schemaVersion: '0.2.0',
    clusterId: cleanClusterId,
    title: cleanClusterId,
    status: 'ACTIVE',
    bundledSessions: [],
    deliverables: [],
    decisions: []
  });
  const deliverables = Array.isArray(cluster.deliverables) ? cluster.deliverables : [];
  const targetId = deliverableUpdate.id.trim();
  const idx = deliverables.findIndex((d) => d.id === targetId);

  if (idx >= 0) {
    deliverables[idx] = {
      ...deliverables[idx],
      ...(deliverableUpdate.title ? { title: deliverableUpdate.title.trim() } : {}),
      done: Boolean(deliverableUpdate.done)
    };
  } else {
    if (typeof deliverableUpdate.title !== 'string' || !deliverableUpdate.title.trim()) {
      throw new TypeError('CRITICAL: deliverableUpdate.title is required when adding a new deliverable.');
    }
    deliverables.push({
      id: targetId,
      title: deliverableUpdate.title.trim(),
      done: Boolean(deliverableUpdate.done)
    });
  }

  cluster.deliverables = deliverables;
  cluster.progress = computeProgress(deliverables, 'done');
  writeJsonAtomic(clusterFile, cluster);
  return cluster;
}

/**
 * Adds or updates a Roadmap milestone item in `.solony/workspace.json`.
 * @param {string} canonicalRoot
 * @param {{ id: string, title: string, status: string, targetDate?: string, timeframe?: string, horizon?: string }} item
 * @returns {object}
 */
export function upsertRoadmapItem(canonicalRoot, item) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!item || typeof item !== 'object') {
    throw new TypeError('CRITICAL: item must be a non-null object.');
  }
  if (typeof item.id !== 'string' || !item.id.trim()) {
    throw new TypeError('CRITICAL: item.id must be a non-empty string.');
  }
  if (typeof item.title !== 'string' || !item.title.trim()) {
    throw new TypeError('CRITICAL: item.title must be a non-empty string.');
  }
  if (typeof item.status !== 'string' || !item.status.trim()) {
    throw new TypeError('CRITICAL: item.status must be a non-empty string.');
  }

  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }

  const folderName = basename(root) || 'Workspace';
  const rawWorkspace = readJsonSafe(workspaceFile, null);
  const needsWorkspaceRepair = !rawWorkspace || typeof rawWorkspace !== 'object' || Array.isArray(rawWorkspace);
  const workspace = needsWorkspaceRepair
    ? {
        schemaVersion: '0.2.0',
        workspaceId: folderName.toLowerCase().replace(/[^a-z0-9-_]/g, '-') || 'workspace',
        name: folderName,
        enabled: true,
        description: '',
        roadmap: []
      }
    : rawWorkspace;
  const cleanItem = {
    id: item.id.trim(),
    title: item.title.trim(),
    status: item.status.trim(),
    targetDate: item.targetDate ? String(item.targetDate).trim() : null,
    timeframe: item.timeframe ? String(item.timeframe).trim() : null,
    horizon: item.horizon ? String(item.horizon).trim() : 'NOW'
  };

  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, workspace);
  const updatedRoadmap = updateRoadmapMarkdownInPlace(roadmapMdPath, cleanItem, workspace.name || 'Workspace');

  const updatedWorkspace = {
    ...workspace,
    roadmap: updatedRoadmap
  };
  if (needsWorkspaceRepair) {
    writeJsonAtomic(workspaceFile, updatedWorkspace);
  }
  return updatedWorkspace;
}

export const ROADMAP_ITEM_STATUSES = Object.freeze(['PLANNED', 'IN_PROGRESS', 'SHIPPED']);

/**
 * Sets the status of an EXISTING roadmap milestone (`R1`) or sub-task (`R1.2`) to
 * `PLANNED` (`[ ]`), `IN_PROGRESS` (`[/]`), or `SHIPPED` (`[x]`), preserving its title and the
 * surrounding Markdown. Unlike `upsertRoadmapItem`, unknown ids are rejected instead of appended.
 *
 * @param {string} canonicalRoot
 * @param {{ id: string, status: 'PLANNED' | 'IN_PROGRESS' | 'SHIPPED' }} params
 * @returns {object} Updated workspace config (same shape as `upsertRoadmapItem`).
 */
export function setRoadmapItemStatus(canonicalRoot, params) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    throw new TypeError('CRITICAL: params must be a non-null plain object.');
  }
  if (typeof params.id !== 'string' || !params.id.trim()) {
    throw new TypeError('CRITICAL: params.id must be a non-empty string.');
  }
  const status = typeof params.status === 'string' ? params.status.trim().toUpperCase() : '';
  if (!ROADMAP_ITEM_STATUSES.includes(status)) {
    throw new TypeError(`CRITICAL: params.status must be one of: ${ROADMAP_ITEM_STATUSES.join(', ')}.`);
  }

  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }
  const workspace = readJsonSafe(workspaceFile, null);
  if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) {
    throw new Error(`CRITICAL: workspace.json at '${workspaceFile}' is not a valid JSON object.`);
  }
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, workspace);
  if (!existsSync(roadmapMdPath)) {
    throw new Error(`CRITICAL: roadmap file not found at '${roadmapMdPath}'.`);
  }

  const targetId = params.id.trim();
  const roadmap = parseRoadmapMarkdown(readFileSync(roadmapMdPath, 'utf8').replace(/\0/g, ''));
  let existing = null;
  for (const item of roadmap) {
    if (item && item.id === targetId) { existing = item; break; }
    const sub = (item?.subTasks || []).find((st) => st && st.id === targetId);
    if (sub) { existing = sub; break; }
  }
  if (!existing) {
    throw new Error(`CRITICAL: roadmap item '${targetId}' does not exist in '${roadmapMdPath}'.`);
  }

  return upsertRoadmapItem(root, {
    id: targetId,
    title: typeof existing.title === 'string' && existing.title.trim() ? existing.title.trim() : targetId,
    status
  });
}
