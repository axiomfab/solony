import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizePath, resolveCanonicalRoot } from './git-resolver.mjs';
import { computeProgress } from './initializers.mjs';
import { extractSessionSummaryFromBrain } from './session-manager.mjs';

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
  const rootInfo = resolveCanonicalRoot(targetPath);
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
 * Reads all JSON files from a directory cleanly.
 * @param {string} dirPath
 * @returns {Array<object>}
 */
function readJsonDirectory(dirPath) {
  if (!existsSync(dirPath)) {
    return [];
  }
  const results = [];
  for (const entry of readdirSync(dirPath)) {
    if (entry.endsWith('.json')) {
      const fullPath = join(dirPath, entry);
      results.push(JSON.parse(readFileSync(fullPath, 'utf8')));
    }
  }
  return results;
}

/**
 * Enriches a session record on read if `summary` or `artifactCount` is missing.
 * @param {object} sess
 * @returns {object}
 */
function enrichSessionForRead(sess) {
  if (!sess || typeof sess.conversationId !== 'string') {
    return sess;
  }
  if (sess.summary && sess.artifactCount !== undefined) {
    return sess;
  }
  const brainInfo = extractSessionSummaryFromBrain(
    sess.conversationId,
    sess.artifactDirectoryPath || null,
    null
  );
  return {
    ...sess,
    summary: sess.summary || brainInfo.summary,
    lastPrompt: sess.lastPrompt || brainInfo.lastPrompt,
    isSubagent: sess.isSubagent !== undefined ? sess.isSubagent : brainInfo.isSubagent,
    artifactCount: sess.artifactCount !== undefined ? sess.artifactCount : brainInfo.artifactCount
  };
}

/**
 * Aggregates the complete Workspace Board State (Mode 1), including reverse-indexed Roadmap,
 * Cluster Projects with bundled sessions, standalone Atomic Projects, and Scratch Sessions.
 * @param {string} canonicalRoot
 * @returns {object}
 */
export function getWorkspaceBoardState(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  const workspaceFile = join(root, '.solony', 'workspace.json');
  if (!existsSync(workspaceFile)) {
    throw new Error(`CRITICAL: workspace.json not found at '${workspaceFile}'.`);
  }

  const workspace = JSON.parse(readFileSync(workspaceFile, 'utf8'));
  const rawClusters = readJsonDirectory(join(root, '.solony', 'projects'));
  const rawSessions = readJsonDirectory(join(root, '.solony', 'sessions')).map(enrichSessionForRead);

  rawSessions.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

  const sessionMap = new Map();
  for (const sess of rawSessions) {
    if (sess && sess.conversationId) {
      sessionMap.set(sess.conversationId, sess);
    }
  }

  const clusters = rawClusters.map((cluster) => {
    const memberIds = Array.isArray(cluster.bundledSessions) ? cluster.bundledSessions : [];
    const memberSessions = memberIds
      .map((id) => sessionMap.get(id))
      .filter(Boolean);

    let progress = cluster.progress || { percent: 0, source: 'DERIVED' };
    if (!cluster.progress || cluster.progress.source !== 'MANUAL') {
      if (Array.isArray(cluster.deliverables) && cluster.deliverables.length > 0) {
        progress = computeProgress(cluster.deliverables, 'done');
      } else if (memberSessions.length > 0) {
        const avg = Math.round(
          memberSessions.reduce((acc, s) => acc + (s.progress?.percent || 0), 0) /
            memberSessions.length
        );
        progress = { percent: avg, source: 'DERIVED' };
      }
    }

    return {
      ...cluster,
      progress,
      sessions: memberSessions
    };
  });

  const atomicProjects = rawSessions.filter(
    (s) => s.tier === 'ATOMIC' && (!s.clusterId || !rawClusters.some((c) => c.clusterId === s.clusterId))
  );

  const scratchSessions = rawSessions.filter((s) => s.tier === 'SCRATCH');

  const roadmap = (Array.isArray(workspace.roadmap) ? workspace.roadmap : []).map((item) => {
    const linkedClusters = clusters.filter((c) => c.roadmapItemId === item.id);
    const linkedAtomics = atomicProjects.filter((a) => a.roadmapItemId === item.id);
    const allLinked = [...linkedClusters, ...linkedAtomics];

    let derivedPercent = item.status === 'SHIPPED' ? 100 : 0;
    if (item.status !== 'SHIPPED' && allLinked.length > 0) {
      derivedPercent = Math.round(
        allLinked.reduce((sum, p) => sum + (p.progress?.percent || 0), 0) / allLinked.length
      );
    }

    return {
      ...item,
      progress: { percent: derivedPercent, source: 'DERIVED' },
      activeClusters: linkedClusters.map((c) => ({
        clusterId: c.clusterId,
        title: c.title,
        progress: c.progress
      })),
      activeAtomicProjects: linkedAtomics.map((a) => ({
        conversationId: a.conversationId,
        title: a.title,
        issue: a.issue,
        progress: a.progress
      }))
    };
  });

  return {
    mode: 'WORKSPACE',
    canonicalRoot: root,
    workspace: {
      ...workspace,
      roadmap
    },
    clusters,
    atomicProjects,
    scratchSessions
  };
}

/**
 * Aggregates the Program HQ Portfolio State (Mode 2) across all enrolled Workspaces.
 * @param {string} programRoot
 * @returns {object}
 */
export function getProgramPortfolioState(programRoot) {
  if (typeof programRoot !== 'string' || !programRoot.trim()) {
    throw new TypeError('CRITICAL: programRoot must be a non-empty string.');
  }
  const root = normalizePath(programRoot);
  const programFile = join(root, '.solony', 'program.json');
  if (!existsSync(programFile)) {
    throw new Error(`CRITICAL: program.json not found at '${programFile}'.`);
  }

  const program = JSON.parse(readFileSync(programFile, 'utf8'));
  const enrolled = Array.isArray(program.workspaces) ? program.workspaces : [];

  const workspaceRollups = enrolled.map((entry) => {
    const wsPath = entry.path ? normalizePath(entry.path) : '';
    const wsConfigPath = wsPath ? join(wsPath, '.solony', 'workspace.json') : '';
    if (!wsPath || !existsSync(wsConfigPath)) {
      return {
        ...entry,
        reachable: false,
        board: null
      };
    }
    const board = getWorkspaceBoardState(wsPath);
    return {
      ...entry,
      reachable: true,
      board
    };
  });

  return {
    mode: 'PROGRAM',
    programRoot: root,
    program,
    workspaces: workspaceRollups,
    crossWorkspaceDependencies: Array.isArray(program.crossWorkspaceDependencies)
      ? program.crossWorkspaceDependencies
      : []
  };
}
