import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ensureRoadmapWorktree,
  getGitMetadata,
  normalizePath,
  resolveCanonicalRoot
} from '../src/core/git-resolver.mjs';
import {
  evaluateAutoElevation,
  extractSessionSummaryFromBrain,
  harvestArtifactMetadata,
  writeScratchSession
} from '../src/core/session-manager.mjs';
import { loadWorkspaceRoadmap } from '../src/core/roadmap-markdown.mjs';
import { formatWorkerSessionTitle, syncAnnotationTitle } from '../src/core/worker-launcher.mjs';

/**
 * Loads all active cluster definitions from `<canonicalRoot>/.solony/projects/`.
 * @param {string} canonicalRoot
 * @returns {Array<object>}
 */
function loadClusters(canonicalRoot) {
  const projectsDir = join(canonicalRoot, '.solony', 'projects');
  if (!existsSync(projectsDir)) {
    return [];
  }
  const clusters = [];
  for (const entry of readdirSync(projectsDir)) {
    if (entry.endsWith('.json')) {
      clusters.push(JSON.parse(readFileSync(join(projectsDir, entry), 'utf8')));
    }
  }
  return clusters;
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

  const { canonicalRoot, worktreePath, isLinkedWorktree } = resolveCanonicalRoot(rawWsPath);
  const workspaceFile = join(canonicalRoot, '.solony', 'workspace.json');

  // Fast Gatekeeper: exit immediately if Solony is not initialized or disabled on this workspace
  if (!existsSync(workspaceFile)) {
    return {};
  }

  const workspace = JSON.parse(readFileSync(workspaceFile, 'utf8'));
  if (workspace.enabled === false) {
    return {};
  }

  const rawConvId = typeof payload.conversationId === 'string' ? payload.conversationId.trim() : '';
  if (!rawConvId) {
    return {};
  }

  const initialBrainCheck = extractSessionSummaryFromBrain(
    rawConvId,
    payload.artifactDirectoryPath || null,
    payload.lastUserInput || null
  );

  const cleanEvent = eventName.trim();

  // Never create standalone session entries for child subagents
  if (initialBrainCheck.isSubagent) {
    if (initialBrainCheck.parentConversationId) {
      const git = getGitMetadata(worktreePath);
      writeScratchSession(canonicalRoot, {
        conversationId: initialBrainCheck.parentConversationId,
        lastEvent: cleanEvent,
        isWorking: cleanEvent !== 'Stop',
        git
      });
    }
    return {};
  }

  const conversationId = rawConvId;

  if (cleanEvent === 'SessionStart') {
    const existingFile = join(canonicalRoot, '.solony', 'sessions', `${conversationId}.json`);
    const existingSession = existsSync(existingFile)
      ? JSON.parse(readFileSync(existingFile, 'utf8'))
      : { tier: 'SCRATCH', clusterId: null };

    if (existingSession.roadmapItemId || existingSession.title) {
      const sidebarTitle = formatWorkerSessionTitle({
        title: existingSession.title || initialBrainCheck.annotationTitle || `Session ${conversationId.slice(0, 8)}`,
        roadmapItemId: existingSession.roadmapItemId,
        issue: existingSession.issue
      });
      syncAnnotationTitle(conversationId, sidebarTitle);
    }

    const roadmapItems = loadWorkspaceRoadmap(canonicalRoot, workspace);
    const roadmapLines = roadmapItems
      .map((r) => `  - [${r.id}] ${r.title} (${r.status}${r.targetDate ? `, Target: ${r.targetDate}` : ''})`)
      .join('\n');

    const msg = [
      `[Solony v0.2 Workspace Context]`,
      `- Workspace: ${workspace.name} (${workspace.workspaceId})`,
      `- Canonical Root: ${canonicalRoot}`,
      `- Session ID: ${conversationId} | Current Tier: ${existingSession.tier}${existingSession.clusterId ? ` | Cluster: ${existingSession.clusterId}` : ''}`,
      roadmapLines ? `- Roadmap Milestones:\n${roadmapLines}` : `- Roadmap Milestones: (none defined)`,
      `- Chat Project Management Paths:`,
      `  * Session file: ${canonicalRoot}/.solony/sessions/${conversationId}.json`,
      `  * Cluster Projects dir: ${canonicalRoot}/.solony/projects/<cluster-id>.json`,
      `  * Workspace Roadmap file: ${canonicalRoot}/.solony/ROADMAP.md`,
      `  * Progress Checkpoints: At major milestone/stage checkpoints (or when asked to estimate progress), output "[Solony Progress: <0-100>% — <1-sentence justification>]" in your response so the Solony Board updates automatically.`
    ].join('\n');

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
    const git = getGitMetadata(worktreePath);
    const sessionsDir = join(canonicalRoot, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const existingFile = join(sessionsDir, `${conversationId}.json`);
    let activeWtPath = worktreePath;
    let activeBranch = git.branch;
    let isLinkedWt = isLinkedWorktree;
    let prunedNotice = '';

    if (existsSync(existingFile)) {
      const existing = JSON.parse(readFileSync(existingFile, 'utf8'));
      existing.lastEvent = 'PreInvocation';
      existing.isWorking = true;
      existing.summary = initialBrainCheck.annotationTitle || existing.summary || initialBrainCheck.summary;
      if (existing.worktreePath && existsSync(existing.worktreePath)) {
        existing.git = getGitMetadata(existing.worktreePath);
        activeWtPath = existing.worktreePath;
        activeBranch = existing.git.branch;
        isLinkedWt = Boolean(existing.isLinkedWorktree);
      } else if (existing.git && existing.git.worktreeCleaned) {
        activeWtPath = canonicalRoot;
        activeBranch = existing.git.branch || 'main';
        isLinkedWt = false;
      }
      if (existing.worktreePrunedNoticePending === true) {
        const cleanedBranchName = existing.cleanedBranch || existing.git?.cleanedBranch || 'feature branch';
        const cleanedWtPath = existing.cleanedWorktreePath || `${canonicalRoot}/.solony/worktrees`;
        const mainBranch = existing.git?.branch || 'main';
        prunedNotice = `\n[Solony Git Notice] Your isolated worktree ("${cleanedWtPath}") and branch ("${cleanedBranchName}") have been merged and pruned. You are now on "${mainBranch}" in the canonical root ("${canonicalRoot}"). Execute all file changes and shell commands inside "${canonicalRoot}".`;
        existing.worktreePrunedNoticePending = false;
      }
      if (existing.roadmapItemId || existing.title) {
        const sidebarTitle = formatWorkerSessionTitle({
          title: existing.title || existing.summary,
          roadmapItemId: existing.roadmapItemId,
          issue: existing.issue
        });
        syncAnnotationTitle(conversationId, sidebarTitle);
      }
      existing.updatedAt = new Date().toISOString();
      writeFileSync(existingFile, JSON.stringify(existing, null, 2) + '\n', 'utf8');
    } else {
      const created = writeScratchSession(canonicalRoot, {
        conversationId,
        lastEvent: 'PreInvocation',
        isWorking: true,
        git,
        artifactDirectoryPath: payload.artifactDirectoryPath,
        lastUserInput: payload.lastUserInput
      });
      const clusters = loadClusters(canonicalRoot);
      const evaluated = evaluateAutoElevation({ ...created, annotationTitle: initialBrainCheck.annotationTitle }, clusters);
      if (evaluated.tier === 'ATOMIC') {
        if (evaluated.roadmapItemId && !evaluated.isLinkedWorktree) {
          const wt = ensureRoadmapWorktree(canonicalRoot, evaluated.roadmapItemId, evaluated.title || evaluated.summary || '');
          evaluated.worktreePath = wt.worktreePath;
          evaluated.isLinkedWorktree = wt.isLinkedWorktree;
          evaluated.git = wt.git;
          activeWtPath = wt.worktreePath;
          activeBranch = wt.git.branch;
          isLinkedWt = wt.isLinkedWorktree;
        }
        const sidebarTitle = formatWorkerSessionTitle({
          title: evaluated.title || evaluated.summary || `Session ${conversationId.slice(0, 8)}`,
          roadmapItemId: evaluated.roadmapItemId,
          issue: evaluated.issue
        });
        syncAnnotationTitle(conversationId, sidebarTitle);
        writeFileSync(existingFile, JSON.stringify({ ...evaluated, isWorking: true, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
      }
    }
    const wtNote = isLinkedWt
      ? `\n[Solony Worktree Isolation] Dedicated Git worktree active at "${activeWtPath}" on branch "${activeBranch}". Execute all file changes and shell commands for this project inside "${activeWtPath}".`
      : '';
    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: `[Solony Checkpoint Rule] Whenever you complete a stage, milestone, or deliverable in this turn (or when asked to estimate progress), include a single line at the end of your response: [Solony Progress: <0-100>% — <1-sentence justification>].${wtNote}${prunedNotice}`
          }
        }
      ]
    };
  }

  if (cleanEvent === 'Stop') {
    const sessionsDir = join(canonicalRoot, '.solony', 'sessions');
    mkdirSync(sessionsDir, { recursive: true });
    const sessionFile = join(sessionsDir, `${conversationId}.json`);
    const prevRecord = existsSync(sessionFile) ? JSON.parse(readFileSync(sessionFile, 'utf8')) : null;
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

    const clusters = loadClusters(canonicalRoot);
    const candidate = {
      ...existing,
      workspaceRoot: canonicalRoot,
      worktreePath: isPrunedRecord ? null : effectiveWtPath,
      isLinkedWorktree: effectiveIsLinked,
      summary: initialBrainCheck.summary || existing.summary,
      lastPrompt: initialBrainCheck.lastPrompt || existing.lastPrompt,
      pinned: initialBrainCheck.pinned,
      artifactCount: initialBrainCheck.artifactCount,
      isWorking: false,
      lastEvent: 'Stop',
      git,
      ...(payload.artifactDirectoryPath ? { artifactDirectoryPath: normalizePath(payload.artifactDirectoryPath) } : {}),
      ...(payload.transcriptPath ? { transcriptPath: normalizePath(payload.transcriptPath) } : {}),
      ...(Object.keys(harvested.artifacts).length > 0 ? { artifacts: harvested.artifacts } : {}),
      ...(harvested.taskProgress ? { progress: harvested.taskProgress } : {})
    };

    const evaluated = evaluateAutoElevation(candidate, clusters);
    const finalSession = evaluated.tier === 'SCRATCH'
      ? {
          schemaVersion: '0.2.0',
          conversationId,
          workspaceRoot: canonicalRoot,
          tier: 'SCRATCH',
          summary: candidate.summary,
          lastPrompt: candidate.lastPrompt,
          pinned: candidate.pinned,
          artifactCount: candidate.artifactCount,
          isWorking: false,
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
          isWorking: false,
          updatedAt: new Date().toISOString()
        };

    if (finalSession.tier === 'ATOMIC' && (finalSession.title || finalSession.roadmapItemId)) {
      const sidebarTitle = formatWorkerSessionTitle({
        title: finalSession.title || candidate.summary,
        roadmapItemId: finalSession.roadmapItemId,
        issue: finalSession.issue
      });
      syncAnnotationTitle(conversationId, sidebarTitle);
    }

    writeFileSync(sessionFile, JSON.stringify(finalSession, null, 2) + '\n', 'utf8');

    if (finalSession.clusterId) {
      const clusterFile = join(canonicalRoot, '.solony', 'projects', `${finalSession.clusterId}.json`);
      if (existsSync(clusterFile)) {
        const clusterData = JSON.parse(readFileSync(clusterFile, 'utf8'));
        const bundled = Array.isArray(clusterData.bundledSessions) ? clusterData.bundledSessions : [];
        if (!bundled.includes(conversationId)) {
          clusterData.bundledSessions = [...bundled, conversationId];
          writeFileSync(clusterFile, JSON.stringify(clusterData, null, 2) + '\n', 'utf8');
        }
      }
    }

    return {};
  }

  return {};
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
      process.stdout.write(JSON.stringify(out) + '\n');
    } catch {
      process.stdout.write('{}\n');
    }
  });
}
