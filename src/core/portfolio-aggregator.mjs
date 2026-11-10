import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, resolveCanonicalRootFast, resolveSessionGitState } from './git-resolver.mjs';
import { computeProgress } from './initializers.mjs';
import { loadWorkspaceRoadmap, resolveRoadmapFilePath } from './roadmap-markdown.mjs';
import { extractSessionSummaryFromBrain } from './session-manager.mjs';
import { enrichMilestonesWithIssues, extractIssueReferences, fetchGitHubIssues, getRepoRemoteInfo } from './github-issues.mjs';
import { buildCustomOrderMap, sortClustersStably, sortSessionsStably } from './card-ordering.mjs';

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

// Tiered Git state TTLs: working sessions refresh near poll rate, idle sessions rarely
// (each uncached resolution spawns 3-6 git processes, ~200ms on Windows).
const SESSION_GIT_CACHE_TTL_ACTIVE_MS = 3500;
const SESSION_GIT_CACHE_TTL_IDLE_MS = 30_000;
const sessionGitStateCache = new Map();

/**
 * Clears the in-memory session Git state cache.
 * @returns {void}
 */
export function clearSessionGitStateCache() {
  sessionGitStateCache.clear();
}

/**
 * Enriches a session record on read with the latest Antigravity annotation title (`pbtxt`),
 * prompt summary, subagent status, and live Git worktree status.
 * @param {object} sess
 * @returns {object}
 */
function enrichSessionForRead(sess, gitStateCache = null) {
  if (!sess || typeof sess.conversationId !== 'string') {
    return sess;
  }
  const brainInfo = extractSessionSummaryFromBrain(
    sess.conversationId,
    sess.artifactDirectoryPath || null,
    null,
    null
  );
  const hookWorkingRecent = Boolean(
    sess.isWorking &&
    sess.updatedAt &&
    (Date.now() - new Date(sess.updatedAt).getTime() < 180_000)
  );
  const storedPctTime = sess.progress?.updatedAtMs || 0;
  const brainPctTime = brainInfo.derivedProgress?.updatedAtMs || 0;
  const isUserManual = sess.progress && sess.progress.source === 'USER_MANUAL' && storedPctTime >= brainPctTime;
  const resolvedProgress = isUserManual
    ? sess.progress
    : (brainInfo.derivedProgress || sess.progress || { percent: 0, source: 'DERIVED' });

  const isWorking = Boolean(brainInfo.isWorking || hookWorkingRecent);
  const targetDir = sess.isLinkedWorktree ? (sess.worktreePath || '') : (sess.workspaceRoot || '');
  const gitKey = `${Boolean(sess.isLinkedWorktree)}|${targetDir}|${sess.git?.branch || ''}|${sess.git?.lastCommit || ''}|${Boolean(sess.git?.worktreeCleaned)}|${sess.cleanedBranch || sess.git?.cleanedBranch || ''}`;
  const nowMs = Date.now();
  let liveGit;
  if (gitStateCache instanceof Map && gitStateCache.has(gitKey)) {
    liveGit = gitStateCache.get(gitKey);
  } else {
    const ttlEntry = sessionGitStateCache.get(gitKey);
    const gitTtlMs = isWorking ? SESSION_GIT_CACHE_TTL_ACTIVE_MS : SESSION_GIT_CACHE_TTL_IDLE_MS;
    if (ttlEntry && (nowMs - ttlEntry.ts < gitTtlMs)) {
      liveGit = ttlEntry.value;
    } else {
      liveGit = resolveSessionGitState(sess);
      sessionGitStateCache.set(gitKey, { ts: nowMs, value: liveGit });
    }
    if (gitStateCache instanceof Map) gitStateCache.set(gitKey, liveGit);
  }
  return {
    ...sess,
    ...(liveGit.cleanedBranch && !sess.cleanedBranch ? { cleanedBranch: liveGit.cleanedBranch } : {}),
    git: liveGit,
    summary: brainInfo.annotationTitle || sess.summary || brainInfo.summary,
    annotationTitle: brainInfo.annotationTitle || sess.annotationTitle || '',
    lastPrompt: sess.lastPrompt || brainInfo.lastPrompt,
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
    progress: resolvedProgress,
    isWorking,
    isWaitingForUser: Boolean(!isWorking && brainInfo.isWaitingForUser)
  };
}

/**
 * Aggregates the complete Workspace Board State (Mode 1), including reverse-indexed Roadmap,
 * Cluster Projects with bundled sessions, standalone Atomic Projects, and Scratch Sessions.
 * Automatically filters out child subagent sessions and removes stale subagent files.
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
  const rawClusters = readJsonDirectory(join(root, '.solony', 'projects'));
  const sessionsDir = join(root, '.solony', 'sessions');
  const gitStateCache = new Map();
  const enrichedAll = readJsonDirectory(sessionsDir).map((s) => enrichSessionForRead(s, gitStateCache));

  const { displayPath: roadmapFileDisplay } = resolveRoadmapFilePath(root, workspace);
  const rawRoadmap = loadWorkspaceRoadmap(root, workspace);
  const milestoneIssueMap = new Map();
  for (const item of rawRoadmap) {
    const itemRefs = extractIssueReferences(item.title || '');
    if (itemRefs.length > 0) {
      milestoneIssueMap.set(item.id, `#${itemRefs[0]}`);
    }
    for (const st of item.subTasks || []) {
      const subRefs = extractIssueReferences(`${st.title || ''} ${st.description || ''}`);
      if (subRefs.length > 0) {
        milestoneIssueMap.set(st.id, `#${subRefs[0]}`);
        if (!milestoneIssueMap.has(item.id)) {
          milestoneIssueMap.set(item.id, `#${subRefs[0]}`);
        }
      } else if (itemRefs.length > 0) {
        milestoneIssueMap.set(st.id, `#${itemRefs[0]}`);
      }
    }
  }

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
    const inheritedIssue = (sess.tier === 'ATOMIC' && !sess.issue && sess.roadmapItemId && milestoneIssueMap.has(sess.roadmapItemId))
      ? milestoneIssueMap.get(sess.roadmapItemId)
      : (sess.issue || null);
    rawSessions.push(inheritedIssue && !sess.issue ? { ...sess, issue: inheritedIssue } : sess);
  }

  const orderFile = join(root, '.solony', 'board-order.json');
  const customOrders = existsSync(orderFile) ? readJsonSafe(orderFile, null) : null;
  const activeOrderMap = Array.isArray(customOrders?.active) ? buildCustomOrderMap(customOrders.active) : null;
  const scratchOrderMap = Array.isArray(customOrders?.scratch) ? buildCustomOrderMap(customOrders.scratch) : null;
  const clusterOrderMap = Array.isArray(customOrders?.clusters) ? buildCustomOrderMap(customOrders.clusters) : null;

  const sortedRawSessions = sortSessionsStably(rawSessions);

  const sessionMap = new Map();
  for (const sess of sortedRawSessions) {
    if (sess && sess.conversationId) {
      sessionMap.set(sess.conversationId, sess);
    }
  }

  const clusters = sortClustersStably(rawClusters.map((cluster) => {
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
      isWorking: memberSessions.some((s) => Boolean(s.isWorking)),
      progress,
      sessions: memberSessions
    };
  }), { customOrderMap: clusterOrderMap });

  const atomicProjects = sortSessionsStably(sortedRawSessions.filter(
    (s) => s.tier === 'ATOMIC' && (!s.clusterId || !rawClusters.some((c) => c.clusterId === s.clusterId))
  ), { customOrderMap: activeOrderMap });

  const scratchSessions = sortSessionsStably(sortedRawSessions.filter(
    (s) => s.tier === 'SCRATCH' || s.tier === 'SCRATCH_LOCKED'
  ), { customOrderMap: scratchOrderMap });

  const roadmap = rawRoadmap.map((item) => {
    const matchesItemOrChild = (rmId) => rmId === item.id || (typeof rmId === 'string' && rmId.startsWith(`${item.id}.`));
    const linkedClusters = clusters.filter((c) => matchesItemOrChild(c.roadmapItemId));
    const linkedAtomics = atomicProjects.filter((a) => matchesItemOrChild(a.roadmapItemId));
    const allLinked = [...linkedClusters, ...linkedAtomics];

    const enrichedSubTasks = (item.subTasks || []).map((st) => {
      const subLinked = [
        ...clusters.filter((c) => c.roadmapItemId === st.id),
        ...atomicProjects.filter((a) => a.roadmapItemId === st.id)
      ];
      let subPct = st.done ? 100 : 0;
      if (!st.done && subLinked.length > 0) {
        subPct = Math.round(subLinked.reduce((s, p) => s + (p.progress?.percent || 0), 0) / subLinked.length);
      }
      return {
        ...st,
        issues: subLinked.map((p) => p.issue).filter(Boolean),
        progressPercent: subPct,
        linkedCount: subLinked.length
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
    } else if (item.status !== 'SHIPPED' && allLinked.length > 0) {
      derivedPercent = Math.round(
        allLinked.reduce((sum, p) => sum + (p.progress?.percent || 0), 0) / allLinked.length
      );
    }

    const effectiveStatus = item.status === 'SHIPPED'
      ? 'SHIPPED'
      : (derivedPercent > 0 || allLinked.length > 0 ? 'IN_PROGRESS' : item.status);

    return {
      ...item,
      status: effectiveStatus,
      subTasks: enrichedSubTasks,
      subProgress,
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

  let remoteInfo = null;
  try { remoteInfo = getRepoRemoteInfo(root); } catch { /* optional remote */ }
  const issues = fetchGitHubIssues(root, { remoteInfo });
  const enrichedRoadmap = enrichMilestonesWithIssues(roadmap, issues, remoteInfo);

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
