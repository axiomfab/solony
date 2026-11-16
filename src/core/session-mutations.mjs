import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath, resolveCanonicalRootFast } from './git-resolver.mjs';
import { normalizeSessionIssues } from './github-issues.mjs';
import { CHECKPOINT_STATUS_VALUES } from './brain-inspector.mjs';
import { demoteSessionToScratch, elevateSession, updateSessionInline } from './session-manager.mjs';
import { formatWorkerSessionTitle, syncAnnotationTitle } from './worker-launcher.mjs';

/**
 * Validated, high-level session mutations backing the Solony MCP service.
 * Every mutation goes through `session-manager.mjs` (atomic JSON writes) and keeps the
 * Antigravity `.pbtxt` sidebar title in sync so agents never edit `.solony/sessions/*.json` directly.
 */

/** Progress source tag for checkpoints reported through the MCP service. */
export const MCP_PROGRESS_SOURCE = 'AGENT_MCP';

/** Tiers an agent may move a session into via `solony_update_session`. */
export const MCP_SETTABLE_TIERS = Object.freeze(['ATOMIC', 'SCRATCH_LOCKED']);

const CONVERSATION_ID_REGEX = /^[A-Za-z0-9._-]+$/;
const ROADMAP_ID_REGEX = /^R\d+(?:\.\d+)*$/;

/**
 * @typedef {Object} SessionTarget
 * @property {string} canonicalRoot - Canonical repository root holding `.solony/`.
 * @property {string} conversationId - Trimmed conversation id.
 * @property {string} sessionFile - Absolute path to `.solony/sessions/<id>.json`.
 */

/**
 * @typedef {Object} MutationOptions
 * @property {string|null} [annotationsDir] - Override for the `.pbtxt` annotations directory (tests).
 * @property {boolean} [syncTitle] - Whether to rewrite the `.pbtxt` sidebar title (default true).
 */

/**
 * Resolves and validates the target session file from any path inside the workspace or a linked worktree.
 * @param {string} workspacePath - Any path inside the Solony workspace (repo root or worktree).
 * @param {string} conversationId - Antigravity conversation id.
 * @returns {SessionTarget}
 */
export function resolveSessionTarget(workspacePath, conversationId) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    throw new TypeError('CRITICAL: workspacePath must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  const convId = conversationId.trim();
  if (!CONVERSATION_ID_REGEX.test(convId)) {
    throw new TypeError(`CRITICAL: conversationId contains invalid characters: '${convId}'.`);
  }
  const { canonicalRoot } = resolveCanonicalRootFast(workspacePath.trim());
  const root = normalizePath(canonicalRoot);
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'. Is this conversation tracked by Solony?`);
  }
  return { canonicalRoot: root, conversationId: convId, sessionFile };
}

/**
 * Reads a session file, failing loudly on corruption.
 * @param {string} sessionFile
 * @returns {Record<string, unknown>}
 */
function readSessionStrict(sessionFile) {
  const data = readJsonSafe(sessionFile, null);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`CRITICAL: Corrupted session file: '${sessionFile}'.`);
  }
  return data;
}

/**
 * Validates the optional mutation options bag.
 * @param {MutationOptions} options
 * @returns {{ annotationsDir: string|null, syncTitle: boolean }}
 */
function validateOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.annotationsDir !== undefined && options.annotationsDir !== null && typeof options.annotationsDir !== 'string') {
    throw new TypeError('CRITICAL: options.annotationsDir must be a string or null.');
  }
  if (options.syncTitle !== undefined && typeof options.syncTitle !== 'boolean') {
    throw new TypeError('CRITICAL: options.syncTitle must be a boolean.');
  }
  return { annotationsDir: options.annotationsDir || null, syncTitle: options.syncTitle !== false };
}

/**
 * Normalizes a non-empty issue reference list (`8`, `'#8'`, `['#8', 9]`, `'#8, #9'`).
 * @param {unknown} issues
 * @returns {string[]}
 */
function requireIssueList(issues) {
  if (issues === null || issues === undefined) {
    throw new TypeError('CRITICAL: issues is required (number, "#N" string, or array of them).');
  }
  if (typeof issues !== 'number' && typeof issues !== 'string' && !Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be a number, a string, or an array.');
  }
  const normalized = normalizeSessionIssues(issues);
  if (normalized.length === 0) {
    throw new Error('CRITICAL: issues must reference at least one positive issue number.');
  }
  return normalized;
}

/**
 * Rewrites the `.pbtxt` sidebar title (`[R20][#50] Title`) and persists `annotationTitle`.
 * @param {SessionTarget} target
 * @param {Record<string, unknown>} session
 * @param {string|null} annotationsDir
 * @returns {Record<string, unknown>}
 */
function syncSessionTitle(target, session, annotationsDir) {
  const baseTitle = typeof session.title === 'string' && session.title.trim()
    ? session.title.trim()
    : `Session ${target.conversationId.slice(0, 8)}`;
  const formatted = formatWorkerSessionTitle({
    title: baseTitle,
    roadmapItemId: typeof session.roadmapItemId === 'string' && session.roadmapItemId.trim() ? session.roadmapItemId : null,
    issues: Array.isArray(session.issues) ? session.issues : []
  });
  const { annotationTitle } = syncAnnotationTitle(target.conversationId, formatted, annotationsDir);
  if (session.annotationTitle === annotationTitle) return session;
  const updated = { ...readSessionStrict(target.sessionFile), annotationTitle };
  writeJsonAtomic(target.sessionFile, updated);
  return updated;
}

/**
 * Returns the stored Solony session record.
 * @param {string} workspacePath
 * @param {string} conversationId
 * @returns {{ canonicalRoot: string, sessionFile: string, session: Record<string, unknown> }}
 */
export function getSessionRecord(workspacePath, conversationId) {
  const target = resolveSessionTarget(workspacePath, conversationId);
  return { canonicalRoot: target.canonicalRoot, sessionFile: target.sessionFile, session: readSessionStrict(target.sessionFile) };
}

/**
 * Attaches one or more GitHub issues to a session (merging with existing ones).
 * @param {string} workspacePath
 * @param {string} conversationId
 * @param {number|string|Array<number|string>} issues
 * @param {MutationOptions} [options={}]
 * @returns {Record<string, unknown>} Updated session.
 */
export function attachSessionIssues(workspacePath, conversationId, issues, options = {}) {
  const opts = validateOptions(options);
  const toAdd = requireIssueList(issues);
  const target = resolveSessionTarget(workspacePath, conversationId);
  const existing = readSessionStrict(target.sessionFile);
  const current = normalizeSessionIssues([
    ...(Array.isArray(existing.issues) ? existing.issues : []),
    ...(existing.issue ? [existing.issue] : [])
  ]);
  const next = normalizeSessionIssues([...current, ...toAdd]);
  const updated = updateSessionInline(target.canonicalRoot, target.conversationId, { issues: next });
  return opts.syncTitle ? syncSessionTitle(target, updated, opts.annotationsDir) : updated;
}

/**
 * Detaches GitHub issues from a session. Detaching the last issue sets `issuesExplicit: true`
 * so title/branch heuristics do not re-attach it.
 * @param {string} workspacePath
 * @param {string} conversationId
 * @param {number|string|Array<number|string>} issues
 * @param {MutationOptions} [options={}]
 * @returns {Record<string, unknown>} Updated session.
 */
export function detachSessionIssues(workspacePath, conversationId, issues, options = {}) {
  const opts = validateOptions(options);
  const toRemove = new Set(requireIssueList(issues));
  const target = resolveSessionTarget(workspacePath, conversationId);
  const existing = readSessionStrict(target.sessionFile);
  const current = normalizeSessionIssues([
    ...(Array.isArray(existing.issues) ? existing.issues : []),
    ...(existing.issue ? [existing.issue] : [])
  ]);
  const missing = [...toRemove].filter((iss) => !current.includes(iss));
  if (missing.length > 0) {
    throw new Error(`CRITICAL: Issue(s) ${missing.join(', ')} are not attached to session '${target.conversationId}' (attached: ${current.join(', ') || 'none'}).`);
  }
  const next = current.filter((iss) => !toRemove.has(iss));
  const updated = updateSessionInline(target.canonicalRoot, target.conversationId, { issues: next });
  return opts.syncTitle ? syncSessionTitle(target, updated, opts.annotationsDir) : updated;
}

/**
 * @typedef {Object} SessionUpdatePatch
 * @property {string} [title] - New human title (without `[R..][#..]` tags).
 * @property {string|null} [roadmapItemId] - Roadmap milestone (`R20`, `R3.1`) or null to unlink.
 * @property {'ATOMIC'|'SCRATCH_LOCKED'} [tier] - Promote to Atomic Project or demote to locked scratch.
 */

/**
 * Updates session title, roadmap link, and/or tier through `session-manager.mjs`.
 * @param {string} workspacePath
 * @param {string} conversationId
 * @param {SessionUpdatePatch} patch
 * @param {MutationOptions} [options={}]
 * @returns {Record<string, unknown>} Updated session.
 */
export function updateSessionFields(workspacePath, conversationId, patch, options = {}) {
  const opts = validateOptions(options);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new TypeError('CRITICAL: patch must be a non-null plain object.');
  }
  const allowed = new Set(['title', 'roadmapItemId', 'tier']);
  const unknownKeys = Object.keys(patch).filter((k) => !allowed.has(k));
  if (unknownKeys.length > 0) {
    throw new TypeError(`CRITICAL: Unsupported session field(s): ${unknownKeys.join(', ')}.`);
  }
  const hasTitle = patch.title !== undefined;
  const hasRoadmap = patch.roadmapItemId !== undefined;
  const hasTier = patch.tier !== undefined;
  if (!hasTitle && !hasRoadmap && !hasTier) {
    throw new TypeError('CRITICAL: patch must include at least one of title, roadmapItemId, or tier.');
  }
  if (hasTitle && (typeof patch.title !== 'string' || !patch.title.trim())) {
    throw new TypeError('CRITICAL: title must be a non-empty string.');
  }
  if (hasRoadmap && patch.roadmapItemId !== null && (typeof patch.roadmapItemId !== 'string' || !ROADMAP_ID_REGEX.test(patch.roadmapItemId.trim()))) {
    throw new TypeError(`CRITICAL: roadmapItemId must match 'R<n>' or 'R<n>.<m>' (or be null), received '${patch.roadmapItemId}'.`);
  }
  if (hasTier && !MCP_SETTABLE_TIERS.includes(patch.tier)) {
    throw new TypeError(`CRITICAL: tier must be one of ${MCP_SETTABLE_TIERS.join(', ')}.`);
  }

  const target = resolveSessionTarget(workspacePath, conversationId);
  const currentTier = readSessionStrict(target.sessionFile).tier;
  if (hasTier && patch.tier !== currentTier) {
    if (patch.tier === 'ATOMIC') {
      elevateSession(target.canonicalRoot, target.conversationId, { elevationReason: 'agent_mcp' });
    } else {
      demoteSessionToScratch(target.canonicalRoot, target.conversationId);
    }
  }
  const inlinePatch = {
    ...(hasTitle ? { title: patch.title.trim() } : {}),
    ...(hasRoadmap ? { roadmapItemId: patch.roadmapItemId === null ? null : patch.roadmapItemId.trim() } : {})
  };
  const updated = Object.keys(inlinePatch).length > 0
    ? updateSessionInline(target.canonicalRoot, target.conversationId, inlinePatch)
    : readSessionStrict(target.sessionFile);
  return opts.syncTitle && (hasTitle || hasRoadmap) ? syncSessionTitle(target, updated, opts.annotationsDir) : updated;
}

/**
 * @typedef {Object} ProgressCheckpoint
 * @property {number} percent - Integer 0..100.
 * @property {'IN_PROGRESS'|'WAITING_FOR_USER'|'BLOCKED'|'COMPLETED'} status
 * @property {string} reason - One-sentence justification.
 */

/**
 * Records an authoritative progress checkpoint (`source: 'AGENT_MCP'`) without text-tag parsing.
 * @param {string} workspacePath
 * @param {string} conversationId
 * @param {ProgressCheckpoint} checkpoint
 * @param {{ nowMs?: number }} [options={}]
 * @returns {Record<string, unknown>} Updated session.
 */
export function setSessionProgress(workspacePath, conversationId, checkpoint, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (!checkpoint || typeof checkpoint !== 'object' || Array.isArray(checkpoint)) {
    throw new TypeError('CRITICAL: checkpoint must be a non-null plain object.');
  }
  const { percent, status, reason } = checkpoint;
  if (typeof percent !== 'number' || !Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new RangeError(`CRITICAL: percent must be an integer between 0 and 100, received ${percent}.`);
  }
  if (typeof status !== 'string' || !CHECKPOINT_STATUS_VALUES.includes(status)) {
    throw new TypeError(`CRITICAL: status must be one of ${CHECKPOINT_STATUS_VALUES.join(', ')}.`);
  }
  if (typeof reason !== 'string' || !reason.trim()) {
    throw new TypeError('CRITICAL: reason must be a non-empty string.');
  }
  if (status === 'COMPLETED' && percent !== 100) {
    throw new RangeError('CRITICAL: status COMPLETED requires percent 100.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
  }

  const target = resolveSessionTarget(workspacePath, conversationId);
  return updateSessionInline(target.canonicalRoot, target.conversationId, {
    progress: { percent, status, reason: reason.trim(), source: MCP_PROGRESS_SOURCE, updatedAtMs: nowMs },
    status
  });
}
