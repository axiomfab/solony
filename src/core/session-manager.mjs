import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { extractIssueReferences, normalizeSessionIssues } from './github-issues.mjs';
import {
  CHECKPOINT_STATUS_VALUES,
  clearBrainInspectorCache,
  deriveSessionProgress,
  detectSubagentFromBrain,
  extractSessionSummaryFromBrain,
  isChildSubagentWorking,
  isSessionWaitingForUser,
  isTranscriptStepWorking,
  normalizeCheckpointStatus,
  parseAgentProgressFromText,
  readAnnotationMetadata
} from './brain-inspector.mjs';

export {
  CHECKPOINT_STATUS_VALUES,
  deriveSessionProgress,
  detectSubagentFromBrain,
  extractSessionSummaryFromBrain,
  isChildSubagentWorking,
  isSessionWaitingForUser,
  isTranscriptStepWorking,
  normalizeCheckpointStatus,
  parseAgentProgressFromText,
  readAnnotationMetadata
};

/**
 * Merges stored session progress (`AGENT_MCP`, `USER_MANUAL`, or prior checkpoint) with
 * brain-derived progress (`transcript.jsonl` / `task.md` / stage files), preserving newer
 * authoritative `AGENT_MCP` / `USER_MANUAL` checkpoints and automatically transitioning stale
 * `WAITING_FOR_USER` states to `IN_PROGRESS` once the session resumes (`isWorking`) or receives
 * a newer `USER_INPUT` (`lastUserInputMs > checkpointTimestampMs`).
 * @param {{
 *   storedProgress?: object|null,
 *   storedStatus?: string|null,
 *   storedUpdatedAtMs?: number,
 *   brainProgress?: object|null,
 *   fallbackTaskProgress?: object|null,
 *   lastUserInputMs?: number,
 *   isWorking: boolean,
 *   brainIsWaitingForUser?: boolean
 * }} options
 * @returns {{
 *   progress: object,
 *   checkpointStatus: 'IN_PROGRESS'|'WAITING_FOR_USER'|'BLOCKED'|'COMPLETED',
 *   isWaitingForUser: boolean,
 *   staleWaitingCleared: boolean
 * }}
 */
export function resolveEffectiveSessionProgress(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.isWorking !== 'boolean') {
    throw new TypeError('CRITICAL: options.isWorking must be a boolean.');
  }
  if (options.lastUserInputMs !== undefined && (typeof options.lastUserInputMs !== 'number' || !Number.isFinite(options.lastUserInputMs) || options.lastUserInputMs < 0)) {
    throw new TypeError('CRITICAL: options.lastUserInputMs must be a non-negative finite number.');
  }

  const {
    storedProgress = null,
    storedStatus = null,
    storedUpdatedAtMs = 0,
    brainProgress = null,
    fallbackTaskProgress = null,
    lastUserInputMs = 0,
    isWorking,
    brainIsWaitingForUser = false
  } = options;

  const storedPctTime = Number(storedProgress?.updatedAtMs) || 0;
  const brainPctTime = Number(brainProgress?.updatedAtMs) || 0;
  const isAuthoritativeStored = Boolean(
    storedProgress &&
    (
      ((storedProgress.source === 'USER_MANUAL' || storedProgress.source === 'AGENT_MCP') && storedPctTime >= brainPctTime) ||
      (storedPctTime > 0 && brainPctTime > 0 && storedPctTime > brainPctTime)
    )
  );
  const rawProgress = isAuthoritativeStored
    ? storedProgress
    : (brainProgress || fallbackTaskProgress || storedProgress || { percent: 0, source: 'DERIVED' });

  const clampedPercent = Math.max(0, Math.min(100, Number(rawProgress?.percent) || 0));
  const fallbackStoredStatus = (typeof storedStatus === 'string' && storedStatus !== 'IDLE' && storedStatus !== 'ARCHIVED')
    ? storedStatus
    : null;
  let checkpointStatus = normalizeCheckpointStatus(
    rawProgress?.status || fallbackStoredStatus,
    clampedPercent
  );

  const progressUpdatedAtMs = Number(rawProgress?.updatedAtMs) || 0;
  const effectiveCheckpointMs = progressUpdatedAtMs > 0
    ? progressUpdatedAtMs
    : (typeof storedUpdatedAtMs === 'number' && Number.isFinite(storedUpdatedAtMs) && storedUpdatedAtMs > 0 ? storedUpdatedAtMs : 0);
  const answeredByNewerUserInput = Boolean(
    lastUserInputMs > 0 &&
    effectiveCheckpointMs > 0 &&
    lastUserInputMs > effectiveCheckpointMs
  );
  const staleWaitingCleared = Boolean(
    checkpointStatus === 'WAITING_FOR_USER' &&
    (isWorking || answeredByNewerUserInput)
  );
  if (staleWaitingCleared) {
    checkpointStatus = 'IN_PROGRESS';
  }

  const isWaitingForUser = Boolean(
    !isWorking &&
    (brainIsWaitingForUser || checkpointStatus === 'WAITING_FOR_USER')
  );
  if (isWaitingForUser && checkpointStatus === 'IN_PROGRESS') {
    checkpointStatus = 'WAITING_FOR_USER';
  }

  const progress = {
    ...rawProgress,
    percent: clampedPercent,
    status: checkpointStatus,
    ...(answeredByNewerUserInput && staleWaitingCleared && !isWaitingForUser && lastUserInputMs > progressUpdatedAtMs
      ? { updatedAtMs: lastUserInputMs }
      : {})
  };

  return {
    progress,
    checkpointStatus,
    isWaitingForUser,
    staleWaitingCleared: Boolean(staleWaitingCleared && !isWaitingForUser)
  };
}

const DEFAULT_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);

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
      const raw = readJsonSafe(fullPath, null);
      if (!raw || typeof raw !== 'object') {
        continue;
      }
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
      const percent = Math.round((doneCount / total) * 100);
      taskProgress = { percent, status: normalizeCheckpointStatus(null, percent), source: 'DERIVED' };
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
  const isWorking = payload.isWorking !== undefined ? Boolean(payload.isWorking) : brainInfo.isWorking;

  const existing = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const resolvedModel = (typeof payload.model === 'string' && payload.model.trim() && payload.model.trim().toLowerCase() !== 'default')
    ? payload.model.trim()
    : (brainInfo.detectedModelFromSwitch
        ? (brainInfo.detectedModel || null)
        : (existing?.model || brainInfo.detectedModel || null));
  const resolvedModelLabel = (typeof payload.modelLabel === 'string' && payload.modelLabel.trim())
    ? payload.modelLabel.trim()
    : (brainInfo.detectedModelFromSwitch
        ? (brainInfo.detectedModelLabel || null)
        : (existing?.modelLabel || brainInfo.detectedModelLabel || null));
  if (existing && typeof existing === 'object') {
    existing.lastEvent = payload.lastEvent || existing.lastEvent;
    existing.isWorking = isWorking;
    if (isWorking) {
      existing.silencedUntil = null;
      existing.silencedAt = null;
      if (
        existing.archiveWrapUp &&
        existing.archiveWrapUp.active !== true &&
        existing.archiveWrapUp.status !== 'RESOLVING_CONFLICT' &&
        existing.archiveWrapUp.autoResumePending !== true
      ) {
        existing.archiveWrapUp = null;
      }
    } else if (existing.resolvingMergeConflict) {
      existing.resolvingMergeConflict = false;
    }
    existing.summary = brainInfo.summary || existing.summary;
    existing.firstPrompt = brainInfo.firstPrompt || existing.firstPrompt;
    existing.lastPrompt = brainInfo.lastPrompt || existing.lastPrompt;
    if (resolvedModel) existing.model = resolvedModel;
    if (resolvedModelLabel) existing.modelLabel = resolvedModelLabel;
    existing.isSubagent = brainInfo.isSubagent || Boolean(existing.isSubagent);
    existing.pinned = brainInfo.pinned;
    existing.artifactCount = brainInfo.artifactCount;
    existing.git = {
      branch: payload.git.branch,
      uncommittedFiles: Number(payload.git.uncommittedFiles) || 0,
      ...(payload.git.lastCommit ? { lastCommit: payload.git.lastCommit } : {})
    };
    if (!existing.createdAt) existing.createdAt = existing.updatedAt || now;
    existing.updatedAt = now;
    writeJsonAtomic(sessionFile, existing);
    return existing;
  }

  const thinSession = {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    tier: 'SCRATCH',
    summary: brainInfo.summary,
    firstPrompt: brainInfo.firstPrompt,
    lastPrompt: brainInfo.lastPrompt,
    ...(resolvedModel ? { model: resolvedModel } : {}),
    ...(resolvedModelLabel ? { modelLabel: resolvedModelLabel } : {}),
    isSubagent: brainInfo.isSubagent,
    pinned: brainInfo.pinned,
    artifactCount: brainInfo.artifactCount,
    isWorking,
    status: 'IDLE',
    lastEvent: payload.lastEvent || 'PreInvocation',
    git: { branch: payload.git.branch, uncommittedFiles: Number(payload.git.uncommittedFiles) || 0 },
    createdAt: now,
    updatedAt: now
  };

  writeJsonAtomic(sessionFile, thinSession);
  return thinSession;
}

/**
 * Extracts and normalizes `#N` issue identifiers from free-form metadata values
 * (branches, titles, legacy session scalars) without throwing on prose noise.
 *
 * @param {Array<string|number>} values - Raw metadata fields or issue entries.
 * @returns {string[]} Sorted canonical `#N` strings.
 */
function collectSafeIssuesFromMetadata(values) {
  const nums = new Set();
  for (const val of values) {
    if (typeof val === 'number' && Number.isInteger(val) && val > 0) {
      nums.add(val);
    } else if (typeof val === 'string' && val.trim()) {
      const trimmed = val.trim();
      if (/^[1-9]\d*$/.test(trimmed)) {
        nums.add(Number.parseInt(trimmed, 10));
      } else {
        for (const n of extractIssueReferences(trimmed)) {
          nums.add(n);
        }
      }
    }
  }
  return Array.from(nums).sort((a, b) => a - b).map((n) => `#${n}`);
}

/**
 * Validates and merges explicit `issues` and scalar `issue` inputs.
 *
 * @param {string|number|Array<string|number>|null|undefined} issuesInput - Explicit `issues` field.
 * @param {string|number|null|undefined} issueInput - Explicit scalar `issue` field.
 * @returns {string[]} Normalized, deduplicated ascending `#N` array.
 */
function resolveExplicitIssuePatch(issuesInput, issueInput) {
  const fromArray = issuesInput !== undefined ? normalizeSessionIssues(issuesInput) : [];
  const fromScalar = issueInput !== undefined ? normalizeSessionIssues(issueInput) : [];
  return normalizeSessionIssues([...fromArray, ...fromScalar]);
}

const ROADMAP_TOKEN_REGEX = /^[A-Za-z][A-Za-z0-9._-]*$/;

/**
 * Validates and normalizes roadmap milestone/sub-task identifiers (`'R14'`, `'R14, R15.1'`, `['R14', 'R15']`),
 * preserving first-seen selection order so index `0` remains the primary `roadmapItemId`.
 *
 * @param {string|Array<string>|null|undefined} roadmapInput
 * @returns {string[]} Deduplicated ordered array of roadmap milestone IDs.
 */
export function normalizeSessionRoadmapIds(roadmapInput) {
  if (roadmapInput === undefined || roadmapInput === null) {
    return [];
  }
  if (typeof roadmapInput !== 'string' && !Array.isArray(roadmapInput)) {
    throw new TypeError('CRITICAL: roadmapInput must be a string, Array of strings, null, or undefined.');
  }

  const rawTokens = [];
  if (typeof roadmapInput === 'string') {
    const trimmed = roadmapInput.trim();
    if (!trimmed) return [];
    const parts = trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean);
    rawTokens.push(...parts);
  } else {
    for (let i = 0; i < roadmapInput.length; i += 1) {
      const entry = roadmapInput[i];
      if (entry === null || entry === undefined) continue;
      if (typeof entry !== 'string') {
        throw new TypeError(`CRITICAL: roadmapInput[${i}] must be a string.`);
      }
      const trimmed = entry.trim();
      if (!trimmed) continue;
      const parts = trimmed.replace(/\]\s*\[/g, ' ').split(/[\s,;]+/).filter(Boolean);
      rawTokens.push(...parts);
    }
  }

  const seenLower = new Set();
  const normalized = [];
  for (const raw of rawTokens) {
    const cleaned = raw.replace(/^\[+|\]+$/g, '').trim();
    if (!cleaned || !ROADMAP_TOKEN_REGEX.test(cleaned)) {
      throw new Error(`CRITICAL: Invalid roadmap milestone ID '${raw}'. Expected 'R<n>' or 'R<n>.<m>'.`);
    }
    const canonical = /^r\d/i.test(cleaned) ? `R${cleaned.slice(1)}` : cleaned;
    const key = canonical.toLowerCase();
    if (!seenLower.has(key)) {
      seenLower.add(key);
      normalized.push(canonical);
    }
  }
  return normalized;
}

/**
 * Resolves explicit `roadmapItemIds` and scalar `roadmapItemId` inputs into a synchronized
 * `{ roadmapItemId, roadmapItemIds }` patch where `roadmapItemId` is always the primary (first) ID.
 *
 * @param {string|Array<string>|null|undefined} idsInput
 * @param {string|null|undefined} primaryInput
 * @returns {{ roadmapItemId: string|null, roadmapItemIds: string[] }}
 */
function resolveExplicitRoadmapPatch(idsInput, primaryInput) {
  if (idsInput !== undefined) {
    const fromArray = normalizeSessionRoadmapIds(idsInput);
    const fromPrimary = (primaryInput !== undefined && primaryInput !== null && String(primaryInput).trim())
      ? normalizeSessionRoadmapIds(String(primaryInput))
      : [];
    const merged = normalizeSessionRoadmapIds([...fromPrimary, ...fromArray]);
    // Preserve explicit idsInput ordering when primaryInput already matches its head or wasn't set
    const ordered = (fromArray.length > 0 && (fromPrimary.length === 0 || fromArray[0].toLowerCase() === fromPrimary[0].toLowerCase()))
      ? normalizeSessionRoadmapIds([...fromArray, ...fromPrimary])
      : merged;
    return {
      roadmapItemId: ordered.length > 0 ? ordered[0] : null,
      roadmapItemIds: ordered
    };
  }
  const single = normalizeSessionRoadmapIds(primaryInput ? String(primaryInput) : null);
  return {
    roadmapItemId: single.length > 0 ? single[0] : null,
    roadmapItemIds: single
  };
}

function collectSafeRoadmapIds(sessionObj, fallbackPrimary = null) {
  const candidates = [];
  if (fallbackPrimary && typeof fallbackPrimary === 'string' && fallbackPrimary.trim()) {
    candidates.push(fallbackPrimary.trim());
  }
  if (Array.isArray(sessionObj?.roadmapItemIds)) {
    for (const item of sessionObj.roadmapItemIds) {
      if (typeof item === 'string' && item.trim()) candidates.push(item.trim());
    }
  }
  if (typeof sessionObj?.roadmapItemId === 'string' && sessionObj.roadmapItemId.trim()) {
    candidates.push(sessionObj.roadmapItemId.trim());
  }
  const seen = new Set();
  const out = [];
  for (const raw of candidates) {
    const clean = raw.replace(/^\[+|\]+$/g, '').trim();
    if (!clean || !ROADMAP_TOKEN_REGEX.test(clean)) continue;
    const canonical = /^r\d/i.test(clean) ? `R${clean.slice(1)}` : clean;
    const key = canonical.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(canonical);
    }
  }
  return out;
}

export function evaluateAutoElevation(sessionData) {
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a non-null object.');
  }

  const lockedTiers = new Set(['ATOMIC', 'ARCHIVED', 'SCRATCH_LOCKED']);
  const branch = sessionData.git && typeof sessionData.git.branch === 'string' ? sessionData.git.branch.trim() : '';
  const uncommitted = sessionData.git ? Number(sessionData.git.uncommittedFiles) || 0 : 0;
  const artifacts = sessionData.artifacts || {};

  let shouldElevate = false;
  let elevationReason = sessionData.elevationReason || null;
  let extractedRoadmapId = sessionData.roadmapItemId || null;
  let extractedTitle = sessionData.title || null;

  // Detect sessions launched via "+ New Session" on a Roadmap/Issue row or titled with [R...] / [#...]
  const promptText = String(sessionData.firstPrompt || sessionData.lastPrompt || sessionData.summary || '');
  const rmPromptMatch = promptText.match(/Start an Atomic Project addressing Roadmap Milestone \[([A-Za-z0-9._-]+)\]\s*([^\r\n.]+)/i);
  const issPromptMatch = promptText.match(/Start an Atomic Project addressing GitHub Issues?\s*(?:\[[^\]]+\]\s*)+([^\r\n.]+)/i);
  const titleText = String(sessionData.annotationTitle || sessionData.title || sessionData.summary || '');
  const titleMatch = titleText.match(/\[(R[0-9]+(?:\.[0-9]+)?)\]\s*([^\r\n.]+)/i);

  if (rmPromptMatch) {
    if (!extractedRoadmapId) extractedRoadmapId = rmPromptMatch[1].trim();
    if (!extractedTitle) extractedTitle = rmPromptMatch[2].trim();
  } else if (titleMatch) {
    if (!extractedRoadmapId) extractedRoadmapId = titleMatch[1].trim();
    if (!extractedTitle) extractedTitle = titleMatch[2].trim();
  } else if (issPromptMatch) {
    if (!extractedTitle) extractedTitle = issPromptMatch[1].trim();
  }

  if (!lockedTiers.has(sessionData.tier)) {
    if (rmPromptMatch) {
      shouldElevate = true;
      elevationReason = 'roadmap_milestone_launch';
    } else if (issPromptMatch) {
      shouldElevate = true;
      elevationReason = 'github_issue_launch';
    } else if (titleMatch) {
      shouldElevate = true;
      elevationReason = 'roadmap_milestone_title';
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

  const existingStoredIssues = collectSafeIssuesFromMetadata([
    ...(Array.isArray(sessionData.issues) ? sessionData.issues : []),
    ...(sessionData.issue ? [sessionData.issue] : [])
  ]);
  const hasStoredArrayIssues = Array.isArray(sessionData.issues) && sessionData.issues.length > 0;
  let resolvedIssues = [];
  if (hasStoredArrayIssues) {
    resolvedIssues = existingStoredIssues;
  } else if (!sessionData.issuesExplicit) {
    resolvedIssues = collectSafeIssuesFromMetadata([
      ...existingStoredIssues,
      ...extractIssueReferences(branch),
      ...extractIssueReferences(sessionData.annotationTitle || sessionData.title || '')
    ]);
  } else if (existingStoredIssues.length > 0) {
    resolvedIssues = existingStoredIssues;
  }
  const extractedIssue = resolvedIssues.length > 0 ? resolvedIssues[0] : null;
  const resolvedIssuesExplicit = resolvedIssues.length > 0
    ? false
    : Boolean(sessionData.issuesExplicit);
  const firstArtifactSummary = artifacts['task.md']?.summary || artifacts['implementation_plan.md']?.summary;
  const resolvedProgress = sessionData.progress || { percent: 0, status: 'IN_PROGRESS', source: 'DERIVED' };
  const resolvedStatus = resolvedProgress.status
    ? normalizeCheckpointStatus(resolvedProgress.status, Number(resolvedProgress.percent) || 0)
    : (sessionData.status === 'IDLE' ? 'IN_PROGRESS' : (sessionData.status || 'IN_PROGRESS'));

  const resolvedRoadmapIds = collectSafeRoadmapIds(sessionData, extractedRoadmapId);
  const resolvedPrimaryRoadmap = extractedRoadmapId || (resolvedRoadmapIds.length > 0 ? resolvedRoadmapIds[0] : null);

  return {
    ...sessionData,
    tier: 'ATOMIC',
    elevationReason: elevationReason || 'manual_promotion',
    roadmapItemId: resolvedPrimaryRoadmap,
    ...(resolvedRoadmapIds.length > 0 ? { roadmapItemIds: resolvedRoadmapIds } : {}),
    issue: extractedIssue,
    issues: resolvedIssues,
    ...(sessionData.issuesExplicit !== undefined || resolvedIssuesExplicit ? { issuesExplicit: resolvedIssuesExplicit } : {}),
    title: sessionData.annotationTitle || extractedTitle || sessionData.summary || firstArtifactSummary || (branch && !DEFAULT_BRANCHES.has(branch) ? branch : `Atomic Project ${basename(sessionData.conversationId).slice(0, 8)}`),
    status: resolvedStatus,
    progress: resolvedProgress,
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
  const fallbackExisting = { schemaVersion: '0.2.0', conversationId: convId, workspaceRoot: root, git: { branch: 'main', uncommittedFiles: 0 } };
  const existing = (existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null) || fallbackExisting;

  const brainInfo = extractSessionSummaryFromBrain(convId, existing.artifactDirectoryPath || null, null, null);
  const resolvedSummary = brainInfo.annotationTitle || existing.summary || brainInfo.summary;

  const hasExplicitIssues = enrichment.issues !== undefined || enrichment.issue !== undefined;
  const nextIssues = hasExplicitIssues
    ? resolveExplicitIssuePatch(enrichment.issues, enrichment.issue)
    : collectSafeIssuesFromMetadata([
        ...(Array.isArray(existing.issues) ? existing.issues : []),
        ...(existing.issue ? [existing.issue] : [])
      ]);
  const nextIssue = nextIssues.length > 0 ? nextIssues[0] : null;

  const hasExplicitRoadmap = enrichment.roadmapItemIds !== undefined || enrichment.roadmapItemId !== undefined;
  const roadmapPatch = hasExplicitRoadmap
    ? resolveExplicitRoadmapPatch(enrichment.roadmapItemIds, enrichment.roadmapItemId)
    : (() => {
        const existingIds = collectSafeRoadmapIds(existing);
        return {
          roadmapItemId: existing.roadmapItemId || (existingIds.length > 0 ? existingIds[0] : null),
          roadmapItemIds: existingIds
        };
      })();

  const updated = {
    ...existing,
    tier: 'ATOMIC',
    createdAt: existing.createdAt || existing.updatedAt || new Date().toISOString(),
    summary: resolvedSummary,
    elevationReason: enrichment.elevationReason || existing.elevationReason || 'manual_promotion',
    roadmapItemId: roadmapPatch.roadmapItemId,
    roadmapItemIds: roadmapPatch.roadmapItemIds,
    issue: nextIssue,
    issues: nextIssues,
    ...(nextIssues.length > 0 ? { issuesExplicit: false } : {}),
    title: enrichment.title || existing.title || resolvedSummary || `Atomic Project ${convId.slice(0, 8)}`,
    status: enrichment.status || existing.status || 'IN_PROGRESS',
    progress: enrichment.progress || existing.progress || { percent: 0, source: 'DERIVED' },
    ...(typeof enrichment.position === 'number' ? { position: enrichment.position } : {}),
    decisions: Array.isArray(enrichment.decisions) ? enrichment.decisions : (Array.isArray(existing.decisions) ? existing.decisions : []),
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updated);
  return updated;
}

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

  const existing = readJsonSafe(sessionFile, {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    git: { branch: 'main', uncommittedFiles: 0 }
  });
  const demoted = {
    ...existing,
    createdAt: existing.createdAt || existing.updatedAt || new Date().toISOString(),
    tier: 'SCRATCH_LOCKED',
    status: 'IDLE',
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, demoted);
  return demoted;
}

export const SILENCE_DURATION_PRESETS = Object.freeze({
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
  indefinite: 'indefinite',
  off: null
});

/**
 * Resolves a silence preset (`'1d'`, `'1w'`, `'indefinite'`, `'off'`, `null`) or ISO timestamp
 * into `{ silencedUntil, silencedAt }` fields for session persistence.
 * @param {string|null} durationOrUntil
 * @param {number} [nowMs=Date.now()]
 * @returns {{ silencedUntil: string|null, silencedAt: string|null }}
 */
export function resolveSilenceUntilValue(durationOrUntil, nowMs = Date.now()) {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: nowMs must be a positive finite number.');
  }
  if (durationOrUntil !== null && typeof durationOrUntil !== 'string') {
    throw new TypeError('CRITICAL: durationOrUntil must be a string or null.');
  }
  if (durationOrUntil === null) {
    return { silencedUntil: null, silencedAt: null };
  }
  const clean = durationOrUntil.trim();
  if (!clean) {
    throw new TypeError('CRITICAL: durationOrUntil cannot be an empty string; pass null or "off" to unsilence.');
  }
  if (clean === 'off') {
    return { silencedUntil: null, silencedAt: null };
  }
  const nowIso = new Date(nowMs).toISOString();
  if (clean === 'indefinite') {
    return { silencedUntil: 'indefinite', silencedAt: nowIso };
  }
  if (clean === '1d' || clean === '1w') {
    return {
      silencedUntil: new Date(nowMs + SILENCE_DURATION_PRESETS[clean]).toISOString(),
      silencedAt: nowIso
    };
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(clean)) {
    const parsedMs = Date.parse(clean);
    if (Number.isFinite(parsedMs)) {
      return { silencedUntil: new Date(parsedMs).toISOString(), silencedAt: nowIso };
    }
  }
  throw new TypeError(`CRITICAL: Unsupported silence duration or timestamp: '${clean}'.`);
}

/**
 * Evaluates whether a worker session's waiting-for-user alert is currently silenced.
 * Automatically resets to false when the session resumes working, the user sends a newer
 * prompt (`lastUserInputMs > silencedAt`), or a timed silence expires.
 * @param {object} session
 * @param {{ nowMs?: number, lastUserInputMs?: number }} [options={}]
 * @returns {boolean}
 */
export function isSessionAlertSilenced(session, options = {}) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null plain object.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
  }
  if (options.lastUserInputMs !== undefined && (typeof options.lastUserInputMs !== 'number' || !Number.isFinite(options.lastUserInputMs) || options.lastUserInputMs < 0)) {
    throw new TypeError('CRITICAL: options.lastUserInputMs must be a non-negative finite number.');
  }

  if (Boolean(session.isWorking)) {
    return false;
  }

  const rawUntil = session.silencedUntil;
  if (rawUntil === undefined) {
    return Boolean(session.isSilenced);
  }
  if (rawUntil === null || typeof rawUntil !== 'string' || !rawUntil.trim()) {
    return false;
  }

  const effectiveLastUserMs = options.lastUserInputMs !== undefined
    ? options.lastUserInputMs
    : (typeof session.lastUserInputMs === 'number' && Number.isFinite(session.lastUserInputMs) ? session.lastUserInputMs : 0);
  const silencedAtMs = typeof session.silencedAt === 'string' && session.silencedAt.trim()
    ? Date.parse(session.silencedAt.trim())
    : NaN;
  if (Number.isFinite(silencedAtMs) && effectiveLastUserMs > silencedAtMs) {
    return false;
  }

  const cleanUntil = rawUntil.trim();
  if (cleanUntil === 'indefinite') {
    return true;
  }
  const untilMs = Date.parse(cleanUntil);
  if (!Number.isFinite(untilMs)) {
    return false;
  }
  return nowMs < untilMs;
}

/**
 * Persists or clears the waiting-for-user alert silence window in `.solony/sessions/<conversationId>.json`
 * without altering `updatedAt` so card age and `recent` sort stability are preserved.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {string|null} durationOrUntil
 * @param {{ nowMs?: number }} [options={}]
 * @returns {object}
 */
export function setSessionAlertSilence(canonicalRoot, conversationId, durationOrUntil, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }

  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  const { silencedUntil, silencedAt } = resolveSilenceUntilValue(durationOrUntil, nowMs);

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'.`);
  }

  const existing = readJsonSafe(sessionFile, null);
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
    throw new Error(`CRITICAL: Corrupted session file: '${sessionFile}'.`);
  }

  const updated = {
    ...existing,
    silencedUntil,
    silencedAt
  };
  writeJsonAtomic(sessionFile, updated);
  return updated;
}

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

  const existing = readJsonSafe(sessionFile, {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    tier: 'SCRATCH',
    git: { branch: 'main', uncommittedFiles: 0 }
  });
  const nextProgress = patch.progress !== undefined ? patch.progress : existing.progress;
  const nextStatus = patch.status !== undefined
    ? String(patch.status).trim()
    : (patch.progress && typeof patch.progress === 'object' && typeof patch.progress.percent === 'number'
        ? normalizeCheckpointStatus(patch.progress.status || null, Math.max(0, Math.min(100, patch.progress.percent)))
        : existing.status);
  const silencePatch = patch.silencedUntil !== undefined
    ? resolveSilenceUntilValue(patch.silencedUntil)
    : null;

  let issuePatch = {};
  if (patch.issues !== undefined || patch.issue !== undefined) {
    const nextIssues = resolveExplicitIssuePatch(patch.issues, patch.issue);
    issuePatch = {
      issue: nextIssues.length > 0 ? nextIssues[0] : null,
      issues: nextIssues,
      issuesExplicit: nextIssues.length === 0
    };
  }

  let roadmapPatch = {};
  if (patch.roadmapItemIds !== undefined || patch.roadmapItemId !== undefined) {
    roadmapPatch = resolveExplicitRoadmapPatch(patch.roadmapItemIds, patch.roadmapItemId);
  }

  if (patch.model !== undefined && patch.model !== null && typeof patch.model !== 'string') {
    throw new TypeError('CRITICAL: patch.model must be a string or null when provided.');
  }
  if (patch.modelLabel !== undefined && patch.modelLabel !== null && typeof patch.modelLabel !== 'string') {
    throw new TypeError('CRITICAL: patch.modelLabel must be a string or null when provided.');
  }
  if (patch.isMinimized !== undefined && typeof patch.isMinimized !== 'boolean') {
    throw new TypeError('CRITICAL: patch.isMinimized must be a boolean when provided.');
  }
  if (patch.resolvingMergeConflict !== undefined && typeof patch.resolvingMergeConflict !== 'boolean') {
    throw new TypeError('CRITICAL: patch.resolvingMergeConflict must be a boolean when provided.');
  }
  const modelPatch = {};
  if (patch.model !== undefined) {
    const trimmedModel = typeof patch.model === 'string' ? patch.model.trim() : '';
    modelPatch.model = trimmedModel && trimmedModel.toLowerCase() !== 'default' ? trimmedModel : null;
  }
  if (patch.modelLabel !== undefined) {
    const trimmedLabel = typeof patch.modelLabel === 'string' ? patch.modelLabel.trim() : '';
    modelPatch.modelLabel = trimmedLabel || null;
  }

  const wasResolvingConflict = Boolean(
    existing.resolvingMergeConflict === true ||
    (existing.resolvingMergeConflict && typeof existing.resolvingMergeConflict === 'object' && !Array.isArray(existing.resolvingMergeConflict) && existing.resolvingMergeConflict.active !== false)
  );
  const conflictStartedMs = Number(existing.mergeConflictResolution?.startedAtMs) || 0;
  const progressSignalsResolved = isMergeConflictResolutionCompleted(nextProgress, {
    startedAtMs: conflictStartedMs
  });
  const autoClearedConflict = Boolean(
    patch.resolvingMergeConflict === undefined &&
    wasResolvingConflict &&
    progressSignalsResolved
  );

  const nowIso = new Date().toISOString();
  const conflictPatch = {};
  if (patch.resolvingMergeConflict !== undefined) {
    conflictPatch.resolvingMergeConflict = patch.resolvingMergeConflict;
    if (patch.resolvingMergeConflict === false && existing.mergeConflictResolution && typeof existing.mergeConflictResolution === 'object') {
      conflictPatch.mergeConflictResolution = {
        ...existing.mergeConflictResolution,
        active: false,
        completed: progressSignalsResolved,
        resolvedAt: nowIso
      };
    }
  } else if (autoClearedConflict) {
    conflictPatch.resolvingMergeConflict = false;
    if (existing.mergeConflictResolution && typeof existing.mergeConflictResolution === 'object') {
      conflictPatch.mergeConflictResolution = {
        ...existing.mergeConflictResolution,
        active: false,
        completed: true,
        resolvedAt: nowIso
      };
    }
  }

  let wrapUpPatch = {};
  if (patch.clearArchiveWrapUp === true) {
    wrapUpPatch = { archiveWrapUp: null };
  } else if ((patch.resolvingMergeConflict === false || autoClearedConflict) && existing.archiveWrapUp && existing.archiveWrapUp.status === 'RESOLVING_CONFLICT') {
    wrapUpPatch = {
      archiveWrapUp: buildPostConflictWrapUpState(existing.archiveWrapUp, progressSignalsResolved, nowIso)
    };
  }

  const updated = {
    ...existing,
    createdAt: existing.createdAt || existing.updatedAt || nowIso,
    ...(patch.title !== undefined ? { title: String(patch.title).trim(), summary: String(patch.title).trim() } : {}),
    ...issuePatch,
    ...roadmapPatch,
    ...modelPatch,
    ...(nextProgress !== undefined ? { progress: nextProgress } : {}),
    ...(nextStatus !== undefined ? { status: nextStatus } : {}),
    ...(silencePatch ? { silencedUntil: silencePatch.silencedUntil, silencedAt: silencePatch.silencedAt } : {}),
    ...conflictPatch,
    ...wrapUpPatch,
    ...(patch.isMinimized !== undefined ? { isMinimized: patch.isMinimized } : {}),
    ...(typeof patch.position === 'number' ? { position: patch.position } : {}),
    ...(typeof patch.order === 'number' ? { order: patch.order } : {}),
    updatedAt: nowIso
  };

  writeJsonAtomic(sessionFile, updated);
  return updated;
}

export const MERGE_CONFLICT_RESOLVING_MESSAGE = 'Merge conflict detected — worker is resolving it now…';
export const MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE = 'Merge conflict resolved — resuming wrap-up…';
export const MERGE_CONFLICT_RESOLUTION_INCOMPLETE_ERROR =
  'Automatic merge conflict resolution did not complete — review worker session and retry wrap-up.';
const VALID_CONFLICT_RESOLUTION_SOURCES = new Set(['manual', 'auto_wrapup', 'auto_merge']);

/**
 * Checks whether a session progress payload carries the explicit, unambiguous merge-conflict
 * resolution completion signal (`percent: 100`, `status: 'COMPLETED'`, and reason mentioning
 * `Merge conflict resolved`, recorded on or after `startedAtMs` when timestamps exist).
 * @param {object|null|undefined} progress
 * @param {{ startedAtMs?: number }} [options={}]
 * @returns {boolean}
 */
export function isMergeConflictResolutionCompleted(progress, options = {}) {
  if (progress !== undefined && progress !== null && (typeof progress !== 'object' || Array.isArray(progress))) {
    throw new TypeError('CRITICAL: progress must be a plain object, null, or undefined.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (
    options.startedAtMs !== undefined &&
    (typeof options.startedAtMs !== 'number' || !Number.isFinite(options.startedAtMs) || options.startedAtMs < 0)
  ) {
    throw new TypeError('CRITICAL: options.startedAtMs must be a non-negative finite number when provided.');
  }
  if (!progress) return false;
  if (Number(progress.percent) !== 100 || progress.status !== 'COMPLETED') {
    return false;
  }
  if (!/\bmerge\s+conflicts?\s+resolved\b/i.test(String(progress.reason || ''))) {
    return false;
  }
  const startedAtMs = Number(options.startedAtMs) || 0;
  const updatedAtMs = Number(progress.updatedAtMs) || 0;
  if (startedAtMs > 0 && updatedAtMs > 0 && updatedAtMs < startedAtMs) {
    return false;
  }
  return true;
}

function formatIncompleteConflictWrapUpMessage(wrap, cleanErr) {
  const completedList = Array.isArray(wrap?.completedSteps)
    ? wrap.completedSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
    : [];
  const stepIdx = Number(wrap?.currentStepIndex);
  const total = Number(wrap?.totalSteps);
  const rawStepLabel = typeof wrap?.currentLabel === 'string'
    ? wrap.currentLabel.replace(/…+$/, '').replace(/\.+$/, '').trim()
    : '';
  const hasFraction = Number.isInteger(stepIdx) && stepIdx > 0 && Number.isInteger(total) && total > 0;
  const stepScope = hasFraction && rawStepLabel
    ? ` (${stepIdx}/${total} — ${rawStepLabel})`
    : (rawStepLabel ? ` (${rawStepLabel})` : (hasFraction ? ` (${stepIdx}/${total})` : ''));
  const doneSuffix = completedList.length > 0 ? ` • Completed: ${completedList.join(', ')}` : '';
  return `⚠️ Wrap-up failed${stepScope}: ${cleanErr}${doneSuffix}`;
}

/**
 * Builds the post-conflict `archiveWrapUp` state: marks `CONFLICT_RESOLVED` with
 * `autoResumePending: true` when the worker emitted the explicit completion signal, or `FAILED`
 * when the worker stopped without completing conflict resolution.
 * @param {object} existingWrapUp
 * @param {boolean} completed
 * @param {string} nowIso
 * @returns {object}
 */
export function buildPostConflictWrapUpState(existingWrapUp, completed, nowIso) {
  if (!existingWrapUp || typeof existingWrapUp !== 'object' || Array.isArray(existingWrapUp)) {
    throw new TypeError('CRITICAL: existingWrapUp must be a non-null plain object.');
  }
  if (typeof completed !== 'boolean') {
    throw new TypeError('CRITICAL: completed must be a boolean.');
  }
  if (typeof nowIso !== 'string' || !nowIso.trim()) {
    throw new TypeError('CRITICAL: nowIso must be a non-empty string.');
  }
  if (completed) {
    return {
      ...existingWrapUp,
      active: false,
      status: 'CONFLICT_RESOLVED',
      autoResumePending: true,
      error: null,
      message: MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE,
      updatedAt: nowIso
    };
  }
  const cleanErr = (typeof existingWrapUp.conflictError === 'string' && existingWrapUp.conflictError.trim())
    ? existingWrapUp.conflictError.replace(/^CRITICAL:\s*/i, '').trim()
    : MERGE_CONFLICT_RESOLUTION_INCOMPLETE_ERROR;
  return {
    ...existingWrapUp,
    active: false,
    status: 'FAILED',
    autoResumePending: false,
    error: cleanErr,
    errorCode: existingWrapUp.errorCode || 'MERGE_CONFLICT',
    message: formatIncompleteConflictWrapUpMessage(existingWrapUp, cleanErr),
    updatedAt: nowIso
  };
}

/**
 * Evaluates whether a worker session is currently locked for active merge-conflict resolution.
 * Accepts boolean `resolvingMergeConflict: true` (or `{ active: true }`) and treats explicit
 * `isWorking: false` as unlocked.
 * @param {object} session
 * @returns {boolean}
 */
export function isSessionResolvingMergeConflict(session) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null plain object.');
  }
  const raw = session.resolvingMergeConflict;
  const flagActive = raw === true || (Boolean(raw) && typeof raw === 'object' && !Array.isArray(raw) && raw.active !== false);
  if (!flagActive) return false;
  return session.isWorking !== false;
}

/**
 * Builds a deterministic signature for a branch + commit + baseBranch merge attempt so automatic
 * conflict-resolution dispatch triggers at most once per commit without looping.
 * @param {object} session
 * @param {string} [baseBranch='main']
 * @returns {string}
 */
export function buildMergeConflictAutoTriggerKey(session, baseBranch = 'main') {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null plain object.');
  }
  if (typeof baseBranch !== 'string' || !baseBranch.trim()) {
    throw new TypeError('CRITICAL: baseBranch must be a non-empty string.');
  }
  const branch = (typeof session.git?.branch === 'string' && session.git.branch.trim())
    ? session.git.branch.trim()
    : 'feature';
  const lastCommit = (typeof session.git?.lastCommit === 'string' && session.git.lastCommit.trim())
    ? session.git.lastCommit.trim()
    : 'uncommitted';
  return `${branch}::${lastCommit}->${baseBranch.trim()}`;
}

/**
 * Checks whether automatic merge-conflict resolution may be triggered for `session`.
 * Returns `false` if the session is already actively resolving a conflict or has already
 * auto-triggered on the exact same branch commit signature.
 * @param {object} session
 * @param {{ baseBranch?: string }} [options={}]
 * @returns {boolean}
 */
export function canAutoTriggerMergeConflictResolution(session, options = {}) {
  if (!session || typeof session !== 'object' || Array.isArray(session)) {
    throw new TypeError('CRITICAL: session must be a non-null plain object.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  if (isSessionResolvingMergeConflict(session)) {
    return false;
  }
  const key = buildMergeConflictAutoTriggerKey(session, baseBranch);
  if (typeof session.mergeConflictAutoTriggerKey === 'string' && session.mergeConflictAutoTriggerKey === key) {
    return false;
  }
  return true;
}

/**
 * Atomically marks a worker session as actively resolving a merge conflict, setting `isWorking: true`,
 * transitioning stale `COMPLETED` / `WAITING_FOR_USER` status to `IN_PROGRESS`, recording the loop-guard
 * signature, and clearing or transitioning any stale `archiveWrapUp` error banner.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{
 *   source?: 'manual' | 'auto_wrapup' | 'auto_merge',
 *   baseBranch?: string,
 *   errorMessage?: string,
 *   nowMs?: number
 * }} [options={}]
 * @returns {object}
 */
export function markSessionResolvingMergeConflict(canonicalRoot, conversationId, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const source = options.source !== undefined ? options.source : 'manual';
  if (!VALID_CONFLICT_RESOLUTION_SOURCES.has(source)) {
    throw new TypeError(`CRITICAL: options.source must be one of: ${[...VALID_CONFLICT_RESOLUTION_SOURCES].join(', ')}.`);
  }
  const baseBranch = options.baseBranch !== undefined ? options.baseBranch : 'main';
  if (typeof baseBranch !== 'string' || !baseBranch.trim()) {
    throw new TypeError('CRITICAL: options.baseBranch must be a non-empty string.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  const convId = conversationId.trim();
  const sessionsDir = join(root, '.solony', 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  const sessionFile = join(sessionsDir, `${convId}.json`);
  const nowIso = new Date(nowMs).toISOString();

  const existing = (existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null) || {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    tier: 'ATOMIC',
    git: { branch: 'main', uncommittedFiles: 0 }
  };
  const autoTriggerKey = buildMergeConflictAutoTriggerKey(existing, baseBranch.trim());
  const cleanErr = (typeof options.errorMessage === 'string' && options.errorMessage.trim())
    ? options.errorMessage.replace(/^CRITICAL:\s*/i, '').trim()
    : 'Merge conflict with main branch.';

  const prevPercent = Math.max(0, Math.min(100, Number(existing.progress?.percent) || 0));
  const nextProgress = {
    ...(existing.progress && typeof existing.progress === 'object' ? existing.progress : { source: 'DERIVED' }),
    percent: prevPercent,
    status: 'IN_PROGRESS',
    reason: MERGE_CONFLICT_RESOLVING_MESSAGE,
    updatedAtMs: nowMs
  };

  let nextArchiveWrapUp = existing.archiveWrapUp ?? null;
  if (nextArchiveWrapUp && typeof nextArchiveWrapUp === 'object' && !Array.isArray(nextArchiveWrapUp)) {
    if (nextArchiveWrapUp.failedStepId === 'merge' || nextArchiveWrapUp.currentStepId === 'merge' || nextArchiveWrapUp.status === 'RESOLVING_CONFLICT') {
      nextArchiveWrapUp = {
        ...nextArchiveWrapUp,
        active: false,
        status: 'RESOLVING_CONFLICT',
        failedStepId: 'merge',
        error: null,
        conflictError: cleanErr,
        errorCode: 'MERGE_CONFLICT',
        message: MERGE_CONFLICT_RESOLVING_MESSAGE,
        updatedAt: nowIso
      };
    } else if (nextArchiveWrapUp.active !== true) {
      nextArchiveWrapUp = null;
    }
  }

  const updated = {
    ...existing,
    conversationId: convId,
    workspaceRoot: existing.workspaceRoot || root,
    createdAt: existing.createdAt || existing.updatedAt || nowIso,
    resolvingMergeConflict: true,
    mergeConflictAutoTriggerKey: autoTriggerKey,
    mergeConflictResolution: {
      active: true,
      source,
      baseBranch: baseBranch.trim(),
      errorMessage: cleanErr,
      startedAt: nowIso,
      startedAtMs: nowMs
    },
    archiveWrapUp: nextArchiveWrapUp,
    isWorking: true,
    status: 'IN_PROGRESS',
    progress: nextProgress,
    silencedUntil: null,
    silencedAt: null,
    lastEvent: source === 'manual' ? 'Merge Conflict Resolution Requested' : 'Auto Merge Conflict Resolution Requested',
    updatedAt: nowIso
  };
  writeJsonAtomic(sessionFile, updated);
  return updated;
}

/**
 * Clears the `resolvingMergeConflict` lock on `.solony/sessions/<conversationId>.json` once the
 * worker finishes conflict resolution, unlocking UI Git actions and transitioning any paused
 * `RESOLVING_CONFLICT` wrap-up state to `CONFLICT_RESOLVED` (`autoResumePending: true`) when
 * completed cleanly or `FAILED` otherwise.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ nowMs?: number, completed?: boolean }} [options={}]
 * @returns {object|null}
 */
export function clearSessionResolvingMergeConflict(canonicalRoot, conversationId, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.completed !== undefined && typeof options.completed !== 'boolean') {
    throw new TypeError('CRITICAL: options.completed must be a boolean when provided.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    return null;
  }
  const existing = readJsonSafe(sessionFile, null);
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
    return null;
  }

  const startedAtMs = Number(existing.mergeConflictResolution?.startedAtMs) || 0;
  const completed = options.completed !== undefined
    ? options.completed
    : isMergeConflictResolutionCompleted(existing.progress, { startedAtMs });
  const nowIso = new Date(nowMs).toISOString();
  const nextWrapUp = (existing.archiveWrapUp && typeof existing.archiveWrapUp === 'object' && existing.archiveWrapUp.status === 'RESOLVING_CONFLICT')
    ? buildPostConflictWrapUpState(existing.archiveWrapUp, completed, nowIso)
    : existing.archiveWrapUp;

  const updated = {
    ...existing,
    resolvingMergeConflict: false,
    ...(existing.mergeConflictResolution && typeof existing.mergeConflictResolution === 'object'
      ? {
          mergeConflictResolution: {
            ...existing.mergeConflictResolution,
            active: false,
            completed,
            resolvedAt: nowIso
          }
        }
      : {}),
    ...(nextWrapUp !== existing.archiveWrapUp ? { archiveWrapUp: nextWrapUp } : {}),
    updatedAt: nowIso
  };
  writeJsonAtomic(sessionFile, updated);
  return updated;
}

/**
 * Archives a worker session both in Antigravity's `.pbtxt` annotation store and in
 * `.solony/sessions/<conversationId>.json` so the conversation moves to Antigravity's
 * Archived list and disappears from the Solony active board/scratch tray.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ annotationsDir?: string | null, epochSeconds?: number }} [options={}]
 * @returns {{ session: object, pbtxtPath: string }}
 */
export function archiveSession(canonicalRoot, conversationId, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.annotationsDir !== undefined && options.annotationsDir !== null && typeof options.annotationsDir !== 'string') {
    throw new TypeError('CRITICAL: options.annotationsDir must be a string or null when provided.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionsDir = join(root, '.solony', 'sessions');
  mkdirSync(sessionsDir, { recursive: true });
  const sessionFile = join(sessionsDir, `${convId}.json`);

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const epochSec = (typeof options.epochSeconds === 'number' && Number.isFinite(options.epochSeconds) && options.epochSeconds > 0)
    ? Math.floor(options.epochSeconds)
    : Math.floor(nowMs / 1000);

  const resolvedAnnotDir = (options.annotationsDir && options.annotationsDir.trim())
    ? normalizePath(options.annotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));
  mkdirSync(resolvedAnnotDir, { recursive: true });
  const pbtxtPath = join(resolvedAnnotDir, `${convId}.pbtxt`);

  const archivalBlock = `archived:true archival_status_timestamp:{seconds:${epochSec} nanos:0}`;
  if (!existsSync(pbtxtPath)) {
    writeFileAtomic(pbtxtPath, `${archivalBlock} last_user_view_time:{seconds:${epochSec} nanos:0}\n`);
  } else {
    let raw = readFileSync(pbtxtPath, 'utf8').replace(/\0/g, '').trim();
    if (/\barchived:\s*(?:true|false)\b/.test(raw)) {
      raw = raw.replace(/\barchived:\s*(?:true|false)\b/, 'archived:true');
    } else {
      raw = raw ? `${raw} archived:true` : 'archived:true';
    }
    if (/\barchival_status_timestamp:\s*\{[^}]*\}/.test(raw)) {
      raw = raw.replace(/\barchival_status_timestamp:\s*\{[^}]*\}/, `archival_status_timestamp:{seconds:${epochSec} nanos:0}`);
    } else {
      raw = `${raw} archival_status_timestamp:{seconds:${epochSec} nanos:0}`;
    }
    writeFileAtomic(pbtxtPath, `${raw.trim()}\n`);
  }
  clearBrainInspectorCache();

  const existing = (existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null) || {
    schemaVersion: '0.2.0',
    conversationId: convId,
    workspaceRoot: root,
    tier: 'ATOMIC',
    git: { branch: 'main', uncommittedFiles: 0 }
  };

  const archivedRecord = {
    ...existing,
    conversationId: convId,
    workspaceRoot: existing.workspaceRoot || root,
    createdAt: existing.createdAt || existing.updatedAt || nowIso,
    archived: true,
    archivedAt: nowIso,
    archiveWrapUp: null,
    resolvingMergeConflict: false,
    isWorking: false,
    status: 'ARCHIVED',
    updatedAt: nowIso
  };
  writeJsonAtomic(sessionFile, archivedRecord);

  return { session: archivedRecord, pbtxtPath };
}
