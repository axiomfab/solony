import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { normalizePath } from './git-resolver.mjs';

const DEFAULT_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);

function cleanPromptText(rawText, maxLen) {
  if (typeof rawText !== 'string') return '';
  let text = rawText;
  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  } else {
    text = text.replace(/<ADDITIONAL_METADATA>[\s\S]*$/i, '');
  }
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (!singleLine) return '';
  return singleLine.length > maxLen ? `${singleLine.slice(0, maxLen - 1)}…` : singleLine;
}

/**
 * Reads the official Antigravity conversation title and flags from
 * `~/.gemini/antigravity/annotations/<conversationId>.pbtxt`.
 */
export function readAnnotationMetadata(conversationId, explicitAnnotationsDir) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (explicitAnnotationsDir !== undefined && explicitAnnotationsDir !== null && typeof explicitAnnotationsDir !== 'string') {
    throw new TypeError('CRITICAL: explicitAnnotationsDir must be a string or null.');
  }

  const convId = conversationId.trim();
  const annotationsDir = (explicitAnnotationsDir && explicitAnnotationsDir.trim())
    ? normalizePath(explicitAnnotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));

  const pbtxtPath = join(annotationsDir, `${convId}.pbtxt`);
  if (!existsSync(pbtxtPath)) {
    return { annotationTitle: '', pinned: false, archived: false };
  }

  const raw = readFileSync(pbtxtPath, 'utf8');
  const titleMatch = raw.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
  const annotationTitle = titleMatch
    ? titleMatch[1].replace(/\\"/g, '"').replace(/\\\\/g, '\\').trim()
    : '';
  const pinned = /\bpinned:\s*true\b/.test(raw);
  const archived = /\barchived:\s*true\b/.test(raw);

  return { annotationTitle, pinned, archived };
}

/**
 * Extracts human-readable session title, latest user prompt, subagent status/parent, and artifact count.
 */
export function extractSessionSummaryFromBrain(
  conversationId,
  explicitBrainDir,
  lastUserInput,
  explicitAnnotationsDir
) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (explicitBrainDir !== null && typeof explicitBrainDir !== 'string') {
    throw new TypeError('CRITICAL: explicitBrainDir must be a string or null.');
  }

  const convId = conversationId.trim();
  const { annotationTitle, pinned, archived } = readAnnotationMetadata(convId, explicitAnnotationsDir);

  const brainDir = (explicitBrainDir && explicitBrainDir.trim())
    ? normalizePath(explicitBrainDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'brain', convId));

  let firstPrompt = '';
  let latestPrompt = lastUserInput ? cleanPromptText(lastUserInput, 110) : '';
  let isSubagent = false;
  let parentConversationId = null;
  let artifactCount = 0;
  let firstArtifactSummary = '';

  if (existsSync(brainDir)) {
    for (const entry of readdirSync(brainDir)) {
      if (entry.endsWith('.metadata.json')) {
        artifactCount += 1;
        if (!firstArtifactSummary) {
          try {
            const meta = JSON.parse(readFileSync(join(brainDir, entry), 'utf8'));
            if (meta && typeof meta.summary === 'string' && meta.summary.trim()) {
              firstArtifactSummary = cleanPromptText(meta.summary, 100);
            }
          } catch {
            // ignore malformed metadata sidecar
          }
        }
      }
    }

    const transcriptFile = join(brainDir, '.system_generated', 'logs', 'transcript.jsonl');
    if (existsSync(transcriptFile)) {
      const lines = readFileSync(transcriptFile, 'utf8').split(/\r?\n/).filter(Boolean);
      let seenUserInput = false;
      for (const line of lines) {
        try {
          const step = JSON.parse(line);
          if (step.type === 'USER_INPUT' && typeof step.content === 'string') {
            seenUserInput = true;
            const cleaned = cleanPromptText(step.content, 110);
            if (cleaned) {
              if (!firstPrompt) firstPrompt = cleaned;
              latestPrompt = cleaned;
            }
          } else if (!seenUserInput && step.type === 'SYSTEM_MESSAGE' && typeof step.content === 'string') {
            const senderMatch = step.content.match(/\bsender=([0-9a-f-]{36})\b/i);
            if (senderMatch || step.content.includes('Assigned Working Directory:') || step.content.includes('Target Manifest / Stage Guide:')) {
              isSubagent = true;
              parentConversationId = senderMatch ? senderMatch[1] : null;
            }
          }
        } catch {
          // ignore partial jsonl line
        }
      }
    }
  }

  const summary = annotationTitle || firstPrompt || latestPrompt || firstArtifactSummary || `Session ${convId.slice(0, 8)}`;
  return {
    summary,
    annotationTitle,
    lastPrompt: latestPrompt || firstPrompt || summary,
    isSubagent,
    parentConversationId,
    pinned,
    archived,
    artifactCount
  };
}

export function matchBranchPattern(branch, pattern) {
  if (typeof branch !== 'string' || typeof pattern !== 'string') {
    throw new TypeError('CRITICAL: branch and pattern must be strings.');
  }
  const cleanBranch = branch.trim();
  const cleanPattern = pattern.trim();
  if (!cleanBranch || !cleanPattern) return false;
  const escaped = cleanPattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(cleanBranch);
}

export function harvestArtifactMetadata(artifactDirectoryPath) {
  if (typeof artifactDirectoryPath !== 'string' || !artifactDirectoryPath.trim()) {
    throw new TypeError('CRITICAL: artifactDirectoryPath must be a non-empty string.');
  }
  const dir = normalizePath(artifactDirectoryPath);
  if (!existsSync(dir)) return { artifacts: {}, taskProgress: null };

  const artifacts = {};
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith('.metadata.json')) {
      const fullPath = join(dir, entry);
      const artifactName = entry.slice(0, -'.metadata.json'.length);
      const raw = JSON.parse(readFileSync(fullPath, 'utf8'));
      const fileStat = statSync(fullPath);
      artifacts[artifactName] = {
        artifactType: raw.artifactType || 'ARTIFACT_TYPE_OTHER',
        summary: raw.summary || '',
        updatedAt: raw.updatedAt || fileStat.mtime.toISOString()
      };
    }
  }

  let taskProgress = null;
  const taskFile = join(dir, 'task.md');
  if (existsSync(taskFile)) {
    const taskContent = readFileSync(taskFile, 'utf8');
    const doneCount = (taskContent.match(/^\s*[-*]\s*\[[xX]\]/gm) || []).length;
    const openCount = (taskContent.match(/^\s*[-*]\s*\[[ /]\]/gm) || []).length;
    const total = doneCount + openCount;
    if (total > 0) {
      taskProgress = { percent: Math.round((doneCount / total) * 100), source: 'DERIVED' };
    }
    if (!artifacts['task.md']) {
      artifacts['task.md'] = {
        artifactType: 'ARTIFACT_TYPE_TASK',
        summary: `${doneCount}/${total} tasks completed`,
        updatedAt: statSync(taskFile).mtime.toISOString()
      };
    }
  }

  const planFile = join(dir, 'implementation_plan.md');
  if (existsSync(planFile) && !artifacts['implementation_plan.md']) {
    artifacts['implementation_plan.md'] = {
      artifactType: 'ARTIFACT_TYPE_IMPLEMENTATION_PLAN',
      summary: 'Implementation plan present',
      updatedAt: statSync(planFile).mtime.toISOString()
    };
  }

  return { artifacts, taskProgress };
}

export function writeScratchSession(canonicalRoot, payload) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!payload || typeof payload !== 'object') {
    throw new TypeError('CRITICAL: payload must be a non-null object.');
  }
  if (typeof payload.conversationId !== 'string' || !payload.conversationId.trim()) {
    throw new TypeError('CRITICAL: payload.conversationId must be a non-empty string.');
  }
  if (!payload.git || typeof payload.git !== 'object' || typeof payload.git.branch !== 'string') {
    throw new TypeError('CRITICAL: payload.git with a valid branch string is required.');
  }

  const root = normalizePath(canonicalRoot);
  const sessionsDir = join(root, '.solony', 'sessions');
  mkdirSync(sessionsDir, { recursive: true });

  const convId = payload.conversationId.trim();
  const sessionFile = join(sessionsDir, `${convId}.json`);
  const now = new Date().toISOString();
  const brainInfo = extractSessionSummaryFromBrain(convId, payload.artifactDirectoryPath || null, payload.lastUserInput || null, null);

  if (existsSync(sessionFile)) {
    const existing = JSON.parse(readFileSync(sessionFile, 'utf8'));
    existing.lastEvent = payload.lastEvent || existing.lastEvent;
    existing.summary = brainInfo.summary || existing.summary;
    existing.lastPrompt = brainInfo.lastPrompt || existing.lastPrompt;
    existing.isSubagent = brainInfo.isSubagent || Boolean(existing.isSubagent);
    existing.pinned = brainInfo.pinned;
    existing.artifactCount = brainInfo.artifactCount;
    existing.git = {
      branch: payload.git.branch,
      uncommittedFiles: Number(payload.git.uncommittedFiles) || 0,
      ...(payload.git.lastCommit ? { lastCommit: payload.git.lastCommit } : {})
    };
    existing.updatedAt = now;
    writeFileSync(sessionFile, JSON.stringify(existing, null, 2) + '\n', 'utf8');
    return existing;
  }

  const thinSession = {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    tier: 'SCRATCH',
    summary: brainInfo.summary,
    lastPrompt: brainInfo.lastPrompt,
    isSubagent: brainInfo.isSubagent,
    pinned: brainInfo.pinned,
    artifactCount: brainInfo.artifactCount,
    status: 'IDLE',
    lastEvent: payload.lastEvent || 'PreInvocation',
    git: { branch: payload.git.branch, uncommittedFiles: Number(payload.git.uncommittedFiles) || 0 },
    updatedAt: now
  };

  writeFileSync(sessionFile, JSON.stringify(thinSession, null, 2) + '\n', 'utf8');
  return thinSession;
}

export function evaluateAutoElevation(sessionData, clusters) {
  if (!sessionData || typeof sessionData !== 'object') {
    throw new TypeError('CRITICAL: sessionData must be a non-null object.');
  }
  if (!Array.isArray(clusters)) {
    throw new TypeError('CRITICAL: clusters must be an Array.');
  }

  const lockedTiers = new Set(['ATOMIC', 'ARCHIVED', 'SCRATCH_LOCKED']);
  const branch = sessionData.git && typeof sessionData.git.branch === 'string' ? sessionData.git.branch.trim() : '';
  const uncommitted = sessionData.git ? Number(sessionData.git.uncommittedFiles) || 0 : 0;
  const artifacts = sessionData.artifacts || {};

  let matchedCluster = null;
  if (branch) {
    for (const cluster of clusters) {
      if (cluster.status === 'ACTIVE' && Array.isArray(cluster.branchPatterns)) {
        if (cluster.branchPatterns.some((pat) => matchBranchPattern(branch, pat))) {
          matchedCluster = cluster;
          break;
        }
      }
    }
  }

  let shouldElevate = false;
  let elevationReason = sessionData.elevationReason || null;

  if (!lockedTiers.has(sessionData.tier)) {
    if (matchedCluster) {
      shouldElevate = true;
      elevationReason = 'cluster_pattern_match';
    } else if (branch && !DEFAULT_BRANCHES.has(branch)) {
      shouldElevate = true;
      elevationReason = 'feature_or_issue_branch';
    } else if (Boolean(artifacts['implementation_plan.md']) || (Boolean(artifacts['task.md']) && uncommitted > 0)) {
      shouldElevate = true;
      elevationReason = 'artifact_and_code_activity';
    }
  }

  if (!shouldElevate && sessionData.tier !== 'ATOMIC') {
    return sessionData;
  }

  const issueMatch = branch.match(/(?:#|GH-|issue-)(\d+)/i);
  const extractedIssue = issueMatch ? `#${issueMatch[1]}` : (sessionData.issue || null);
  const firstArtifactSummary = artifacts['task.md']?.summary || artifacts['implementation_plan.md']?.summary;

  return {
    ...sessionData,
    tier: 'ATOMIC',
    elevationReason: elevationReason || 'manual_promotion',
    clusterId: sessionData.clusterId || (matchedCluster ? matchedCluster.clusterId : null),
    roadmapItemId: sessionData.roadmapItemId || (matchedCluster ? matchedCluster.roadmapItemId : null),
    issue: extractedIssue,
    title: sessionData.title || sessionData.summary || firstArtifactSummary || (branch && !DEFAULT_BRANCHES.has(branch) ? branch : `Atomic Project ${basename(sessionData.conversationId).slice(0, 8)}`),
    status: sessionData.status === 'IDLE' ? 'IN_PROGRESS' : (sessionData.status || 'IN_PROGRESS'),
    progress: sessionData.progress || { percent: 0, source: 'DERIVED' },
    decisions: Array.isArray(sessionData.decisions) ? sessionData.decisions : []
  };
}

export function elevateSession(canonicalRoot, conversationId, enrichment) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!enrichment || typeof enrichment !== 'object') {
    throw new TypeError('CRITICAL: enrichment must be a non-null object.');
  }

  const root = normalizePath(canonicalRoot);
  const sessionsDir = join(root, '.solony', 'sessions');
  mkdirSync(sessionsDir, { recursive: true });

  const convId = conversationId.trim();
  const sessionFile = join(sessionsDir, `${convId}.json`);
  const existing = existsSync(sessionFile)
    ? JSON.parse(readFileSync(sessionFile, 'utf8'))
    : { schemaVersion: '0.2.0', conversationId: convId, workspaceRoot: root, git: { branch: 'main', uncommittedFiles: 0 } };

  const brainInfo = extractSessionSummaryFromBrain(convId, existing.artifactDirectoryPath || null, null, null);
  const resolvedSummary = brainInfo.annotationTitle || existing.summary || brainInfo.summary;

  const updated = {
    ...existing,
    tier: 'ATOMIC',
    summary: resolvedSummary,
    elevationReason: enrichment.elevationReason || existing.elevationReason || 'manual_promotion',
    clusterId: enrichment.clusterId !== undefined ? enrichment.clusterId : (existing.clusterId || null),
    roadmapItemId: enrichment.roadmapItemId !== undefined ? enrichment.roadmapItemId : (existing.roadmapItemId || null),
    issue: enrichment.issue !== undefined ? enrichment.issue : (existing.issue || null),
    title: enrichment.title || existing.title || resolvedSummary || `Atomic Project ${convId.slice(0, 8)}`,
    status: enrichment.status || existing.status || 'IN_PROGRESS',
    progress: enrichment.progress || existing.progress || { percent: 0, source: 'DERIVED' },
    decisions: Array.isArray(enrichment.decisions) ? enrichment.decisions : (Array.isArray(existing.decisions) ? existing.decisions : []),
    updatedAt: new Date().toISOString()
  };

  writeFileSync(sessionFile, JSON.stringify(updated, null, 2) + '\n', 'utf8');
  return updated;
}

/**
 * Demotes an ATOMIC session back to SCRATCH_LOCKED (via drag-and-drop to Scratch Tray).
 */
export function demoteSessionToScratch(canonicalRoot, conversationId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'.`);
  }

  const existing = JSON.parse(readFileSync(sessionFile, 'utf8'));
  const demoted = {
    ...existing,
    tier: 'SCRATCH_LOCKED',
    clusterId: null,
    status: 'IDLE',
    updatedAt: new Date().toISOString()
  };

  writeFileSync(sessionFile, JSON.stringify(demoted, null, 2) + '\n', 'utf8');
  return demoted;
}

/**
 * Updates inline editable fields (`title`, `issue`, `roadmapItemId`, `progress`) on a session independently of promotion.
 */
export function updateSessionInline(canonicalRoot, conversationId, patch) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!patch || typeof patch !== 'object') {
    throw new TypeError('CRITICAL: patch must be a non-null object.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'.`);
  }

  const existing = JSON.parse(readFileSync(sessionFile, 'utf8'));
  const updated = {
    ...existing,
    ...(patch.title !== undefined ? { title: String(patch.title).trim(), summary: String(patch.title).trim() } : {}),
    ...(patch.issue !== undefined ? { issue: patch.issue ? String(patch.issue).trim() : null } : {}),
    ...(patch.roadmapItemId !== undefined ? { roadmapItemId: patch.roadmapItemId ? String(patch.roadmapItemId).trim() : null } : {}),
    ...(patch.progress !== undefined ? { progress: patch.progress } : {}),
    updatedAt: new Date().toISOString()
  };

  writeFileSync(sessionFile, JSON.stringify(updated, null, 2) + '\n', 'utf8');
  return updated;
}
