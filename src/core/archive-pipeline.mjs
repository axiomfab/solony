import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import {
  cleanupSessionWorktree,
  getGitMetadata,
  getGitMetadataAsync,
  mergeSessionBranch,
  normalizePath,
  returnCheckoutToBaseBranch
} from './git-resolver.mjs';
import { closeGitHubIssue, parseIssueKey } from './github-issues.mjs';
import { findTrackerForKey, getIssueTracker, hasIssueTracker, resolveWorkspaceTracker } from './issue-tracker.mjs';
import { compareIssueKeys, extractIssueKeyReferences } from './issue-keys.mjs';
import { invalidateSessionGitStateCache, primeSessionGitStateCache } from './portfolio-aggregator.mjs';
import {
  MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE,
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  archiveSession
} from './session-manager.mjs';

export const DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS = 30_000;

export const ARCHIVE_WRAP_UP_STEP_IDS = Object.freeze([
  'commit',
  'merge',
  'checkout_base',
  'prune',
  'push',
  'close_issue',
  'archive'
]);

const VALID_STEP_SET = new Set(ARCHIVE_WRAP_UP_STEP_IDS);

/**
 * Validates and normalizes an archive subprocess timeout duration in milliseconds.
 * @param {number} [timeoutMs=DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS]
 * @returns {number}
 */
export function resolveArchiveSubprocessTimeoutMs(timeoutMs = DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS) {
  if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError('CRITICAL: subprocessTimeoutMs must be a positive finite number when provided.');
  }
  return Math.max(1, Math.floor(timeoutMs));
}

/**
 * Determines whether a thrown Error or error object represents a subprocess timeout (`ETIMEDOUT` or killed on timeout).
 * @param {Error|object} err
 * @returns {boolean}
 */
export function isSubprocessTimeoutError(err) {
  if (!err || typeof err !== 'object' || Array.isArray(err)) {
    throw new TypeError('CRITICAL: err must be a non-null Error or plain object.');
  }
  if (err.code === 'ABORT_ERR' || err.name === 'AbortError') {
    return false;
  }
  if (err.code === 'ETIMEDOUT' || err.code === 'SUBPROCESS_TIMEOUT') {
    return true;
  }
  if (
    err.killed === true &&
    (err.signal === 'SIGTERM' || err.signal === 'SIGKILL' || err.code === null || err.code === undefined || typeof err.code === 'number')
  ) {
    return true;
  }
  return typeof err.message === 'string' && /\b(?:ETIMEDOUT|timed?\s*out)\b/i.test(err.message);
}

function buildGitSyncExecOptions(timeoutMs) {
  return {
    encoding: 'utf8',
    timeout: timeoutMs,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
  };
}

/**
 * Creates a standardized `SUBPROCESS_TIMEOUT` error for timed-out archive `git` or `gh` invocations.
 * @param {string} actionDescription
 * @param {number} timeoutMs
 * @returns {Error}
 */
export function createSubprocessTimeoutError(actionDescription, timeoutMs) {
  if (typeof actionDescription !== 'string' || !actionDescription.trim()) {
    throw new TypeError('CRITICAL: actionDescription must be a non-empty string.');
  }
  const resolvedMs = resolveArchiveSubprocessTimeoutMs(timeoutMs);
  const err = new Error(`CRITICAL: Timed out after ${resolvedMs}ms while ${actionDescription.trim()}.`);
  err.code = 'SUBPROCESS_TIMEOUT';
  return err;
}

function parsePositiveIssueNumber(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const parsed = parseIssueKey(raw);
  return parsed && parsed.provider === 'github' ? parsed.number : null;
}

function parseCanonicalIssueKey(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const parsed = parseIssueKey(raw);
  return parsed ? parsed.key : null;
}

function resolveArchiveTrackerProvider(root, data) {
  if (data && typeof data === 'object' && !Array.isArray(data) && typeof data.issueTracker === 'string' && data.issueTracker.trim()) {
    const candidate = data.issueTracker.trim().toLowerCase();
    return hasIssueTracker(candidate) ? getIssueTracker(candidate) : getIssueTracker('github');
  }
  if (typeof root === 'string' && root.trim()) {
    const wsFile = join(normalizePath(root), '.solony', 'workspace.json');
    if (existsSync(wsFile)) {
      const ws = readJsonSafe(wsFile, null);
      if (ws && typeof ws === 'object' && !Array.isArray(ws) && typeof ws.issueTracker === 'string' && ws.issueTracker.trim()) {
        return resolveWorkspaceTracker(root, { workspace: ws });
      }
    }
  }
  return null;
}

function filterIssueKeysByTracker(keys, tracker) {
  if (!tracker) return keys;
  return keys.filter((k) => Boolean(tracker.parseKey(k)));
}

/**
 * Collects unique, naturally sorted canonical issue keys (`#123`, `AXI-37`) to close
 * from wrap-up request options and session metadata.
 * When `data.issueTracker` or `.solony/workspace.json` specifies `'linear'` or `'github'`,
 * filters out keys belonging to the other tracker so stray `#N` or `ABC-12` tokens are ignored.
 * @param {string|null|undefined} root
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {string[]}
 */
export function collectIssueKeysForClose(root, data, existingSession = null) {
  if (root !== null && root !== undefined && typeof root !== 'string') {
    throw new TypeError('CRITICAL: root must be a string, null, or undefined.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null plain object.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }

  const activeTracker = resolveArchiveTrackerProvider(root, data);
  // Union of the global GitHub/Linear parser and the active provider's own key grammar, so
  // custom trackers (e.g. Buganizer `b/123`) participate without changing built-in semantics.
  const parseKey = (raw) => {
    const builtIn = parseCanonicalIssueKey(raw);
    if (builtIn !== null) return builtIn;
    if (!activeTracker || (typeof raw !== 'string' && typeof raw !== 'number')) return null;
    return activeTracker.parseKey(raw)?.key || null;
  };
  const extractKeys = (text) => {
    const refs = new Set(extractIssueKeyReferences(text));
    if (activeTracker) {
      for (const k of activeTracker.extractKeys(text)) refs.add(k);
    }
    return [...refs];
  };

  const issueKeys = new Set();
  if (Array.isArray(data.issueKeys)) {
    for (const k of data.issueKeys) {
      const parsed = parseKey(k);
      if (parsed !== null) issueKeys.add(parsed);
    }
  }
  if (Array.isArray(data.issueNumbers)) {
    for (const n of data.issueNumbers) {
      const parsed = parseKey(n);
      if (parsed !== null) issueKeys.add(parsed);
    }
  }
  if (data.issueKey !== undefined && data.issueKey !== null) {
    const parsed = parseKey(data.issueKey);
    if (parsed !== null) issueKeys.add(parsed);
  }
  if (data.issueNumber !== undefined && data.issueNumber !== null) {
    const parsed = parseKey(data.issueNumber);
    if (parsed !== null) issueKeys.add(parsed);
  }
  if (issueKeys.size === 0) {
    if (Array.isArray(existingSession?.issues)) {
      for (const entry of existingSession.issues) {
        const direct = parseKey(entry);
        if (direct !== null) {
          issueKeys.add(direct);
        } else if (typeof entry === 'string') {
          for (const ref of extractKeys(entry)) {
            issueKeys.add(ref);
          }
        }
      }
    }
    const textSources = `${existingSession?.issue || ''} ${existingSession?.title || ''} ${existingSession?.annotationTitle || ''}`;
    for (const ref of extractKeys(textSources)) {
      issueKeys.add(ref);
    }
  }
  return filterIssueKeysByTracker([...issueKeys], activeTracker).sort(compareIssueKeys);
}

/**
 * Collects unique, ascending GitHub issue numbers to close from wrap-up request options
 * and session metadata.
 * @param {string|null|undefined} root
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {number[]}
 */
export function collectIssueNumbersForClose(root, data, existingSession = null) {
  const keys = collectIssueKeysForClose(root, data, existingSession);
  const nums = [];
  for (const k of keys) {
    const num = parsePositiveIssueNumber(k);
    if (num !== null) nums.push(num);
  }
  return nums.sort((a, b) => a - b);
}

function stripCriticalPrefix(rawMessage) {
  return String(rawMessage || 'Wrap-up failed')
    .replace(/^CRITICAL:\s*/i, '')
    .trim();
}

const BASE_BRANCH_NAMES = new Set(['main', 'master']);
const WORKTREE_DIR_RE = /[\\/]\.solony[\\/]worktrees[\\/]/i;
const WORKTREE_SLUG_RE = /[\\/]\.solony[\\/]worktrees[\\/]([^\\/]+)[\\/]?$/i;

/**
 * Returns true when a session is already back on a base branch (`main`/`master`/configured `baseBranch`)
 * after its linked worktree or feature branch was merged/pruned — used to make `merge` and `prune`
 * wrap-up steps idempotent on Retry / post-conflict auto-resume while still rejecting direct merges
 * of canonical base-branch sessions that never had a feature branch.
 *
 * @param {object|null|undefined} sessionData
 * @returns {boolean}
 */
export function isSessionAlreadyMergedOnBaseBranch(sessionData) {
  if (sessionData === null || sessionData === undefined) return false;
  if (typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a plain object, null, or undefined.');
  }
  const branch = typeof sessionData.git?.branch === 'string' ? sessionData.git.branch.trim() : '';
  if (!branch) return false;
  const configuredBase = typeof sessionData.baseBranch === 'string' ? sessionData.baseBranch.trim() : '';
  const onBaseBranch = BASE_BRANCH_NAMES.has(branch) || (Boolean(configuredBase) && branch === configuredBase);
  if (!onBaseBranch) return false;

  const hasCleanedMeta = Boolean(
    sessionData.git?.worktreeCleaned === true
    || sessionData.git?.worktreeMissing === true
    || sessionData.git?.isMerged === true
    || (typeof sessionData.cleanedBranch === 'string' && sessionData.cleanedBranch.trim())
    || (typeof sessionData.git?.cleanedBranch === 'string' && sessionData.git.cleanedBranch.trim())
    || (typeof sessionData.cleanedWorktreePath === 'string' && sessionData.cleanedWorktreePath.trim())
  );
  if (hasCleanedMeta) return true;

  const wtPath = typeof sessionData.worktreePath === 'string' ? sessionData.worktreePath.trim() : '';
  if (sessionData.isLinkedWorktree === true) {
    return !wtPath || !existsSync(wtPath);
  }
  if (wtPath && WORKTREE_DIR_RE.test(wtPath)) {
    return !existsSync(wtPath);
  }
  return false;
}

/**
 * Resolves a leftover local feature branch name from session cleanup metadata or a `.solony/worktrees/<slug>` path
 * so idempotent post-prune wrap-up retries can safely delete merged local branches via `git branch -d`.
 *
 * @param {object|null|undefined} sessionData
 * @returns {string|null}
 */
export function resolveLeftoverFeatureBranch(sessionData) {
  if (sessionData === null || sessionData === undefined) return null;
  if (typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a plain object, null, or undefined.');
  }
  for (const raw of [sessionData.cleanedBranch, sessionData.git?.cleanedBranch]) {
    if (typeof raw === 'string' && raw.trim() && !BASE_BRANCH_NAMES.has(raw.trim())) {
      return raw.trim();
    }
  }
  for (const rawWt of [sessionData.worktreePath, sessionData.cleanedWorktreePath]) {
    if (typeof rawWt !== 'string' || !rawWt.trim()) continue;
    const match = rawWt.trim().match(WORKTREE_SLUG_RE);
    if (match && match[1]) {
      return `feat/${match[1]}`;
    }
  }
  return null;
}

/**
 * Builds the ordered list of active archive & wrap-up pipeline steps based on selected flags.
 * Always ends with `archive` as the final step.
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {Array<{ id: string, index: number, total: number, activeLabel: string, doneLabel: string }>}
 */
export function buildArchiveWrapUpPlan(data, existingSession = null, options = {}) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: data must be a non-null plain object with a non-empty conversationId.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }
  if (options !== undefined && options !== null && (typeof options !== 'object' || Array.isArray(options))) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }

  const root = typeof options?.root === 'string' && options.root.trim() ? options.root.trim() : null;
  const previewKeys = collectIssueKeysForClose(root, data, existingSession);
  const issueTag = previewKeys.length > 0 ? previewKeys.join(', ') : '';
  const providersInKeys = new Set(
    previewKeys
      .map((k) => findTrackerForKey(k)?.tracker?.displayName)
      .filter((name) => typeof name === 'string' && name)
  );
  const trackerPrefix = providersInKeys.size === 1
    ? `${[...providersInKeys][0]} `
    : '';

  const baseBranchLabel = (typeof existingSession?.baseBranch === 'string' && existingSession.baseBranch.trim())
    ? existingSession.baseBranch.trim()
    : 'main';

  const steps = [];
  if (data.commitChanges) {
    steps.push({ id: 'commit', activeLabel: 'Committing uncommitted changes…', doneLabel: 'Committed changes' });
  }
  if (data.mergeWorktree) {
    steps.push({ id: 'merge', activeLabel: `Merging branch into ${baseBranchLabel}…`, doneLabel: `Merged into ${baseBranchLabel}` });
  }
  if (data.returnToBaseBranch) {
    steps.push({ id: 'checkout_base', activeLabel: `Returning checkout to ${baseBranchLabel}…`, doneLabel: `Returned checkout to ${baseBranchLabel}` });
  }
  if (data.pruneWorktree) {
    steps.push({ id: 'prune', activeLabel: 'Pruning worktree & feature branch…', doneLabel: 'Pruned worktree' });
  }
  if (data.pushRemote) {
    steps.push({ id: 'push', activeLabel: `Pushing ${baseBranchLabel} to origin…`, doneLabel: `Pushed ${baseBranchLabel}` });
  }
  if (data.closeIssue) {
    const noun = previewKeys.length > 1 ? 'issues' : 'issue';
    steps.push({
      id: 'close_issue',
      activeLabel: issueTag ? `Closing ${trackerPrefix}${noun} ${issueTag}…` : `Closing linked ${trackerPrefix}issue(s)…`,
      doneLabel: issueTag ? `Closed ${issueTag}` : 'Closed issue(s)'
    });
  }
  steps.push({ id: 'archive', activeLabel: 'Archiving worker session…', doneLabel: 'Archived session' });

  const total = steps.length;
  return steps.map((step, idx) => ({
    ...step,
    index: idx + 1,
    total
  }));
}

/**
 * Formats a concise human-readable wrap-up progress or error message for display inside `.card-narrative`.
 * @param {object} progressState
 * @returns {string}
 */
export function formatArchiveWrapUpProgressMessage(progressState) {
  if (!progressState || typeof progressState !== 'object' || Array.isArray(progressState)) {
    throw new TypeError('CRITICAL: progressState must be a non-null plain object.');
  }
  if (progressState.active !== undefined && typeof progressState.active !== 'boolean') {
    throw new TypeError('CRITICAL: progressState.active must be a boolean when provided.');
  }

  const completedList = Array.isArray(progressState.completedSteps)
    ? progressState.completedSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
    : [];

  if (progressState.status === 'RESOLVING_CONFLICT') {
    return MERGE_CONFLICT_RESOLVING_MESSAGE;
  }
  if (progressState.status === 'CONFLICT_RESOLVED') {
    return MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE;
  }

  const rawError = typeof progressState.error === 'string' ? progressState.error.trim() : '';
  if (rawError) {
    const cleanErr = stripCriticalPrefix(rawError);
    const stepIdx = Number(progressState.currentStepIndex);
    const total = Number(progressState.totalSteps);
    const rawStepLabel = typeof progressState.currentLabel === 'string'
      ? progressState.currentLabel.replace(/…+$/, '').replace(/\.+$/, '').trim()
      : '';
    const hasFraction = Number.isInteger(stepIdx) && stepIdx > 0 && Number.isInteger(total) && total > 0;
    const stepScope = hasFraction && rawStepLabel
      ? ` (${stepIdx}/${total} — ${rawStepLabel})`
      : (rawStepLabel ? ` (${rawStepLabel})` : (hasFraction ? ` (${stepIdx}/${total})` : ''));
    const doneSuffix = completedList.length > 0 ? ` • Completed: ${completedList.join(', ')}` : '';
    return `⚠️ Wrap-up failed${stepScope}: ${cleanErr}${doneSuffix}`;
  }

  if (progressState.active === true) {
    const stepIdx = Number(progressState.currentStepIndex) > 0 ? Math.floor(Number(progressState.currentStepIndex)) : 1;
    const total = Number(progressState.totalSteps) > 0 ? Math.floor(Number(progressState.totalSteps)) : 1;
    const label = (typeof progressState.currentLabel === 'string' && progressState.currentLabel.trim())
      ? progressState.currentLabel.trim()
      : 'Archiving worker session…';
    return `${stepIdx}/${total} - ${label}`;
  }

  return '';
}

/**
 * Atomically persists or clears `archiveWrapUp` state on `.solony/sessions/<conversationId>.json`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {object|null} archiveWrapUp
 * @returns {object}
 */
export function writeSessionArchiveProgress(canonicalRoot, conversationId, archiveWrapUp) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (archiveWrapUp !== null && (typeof archiveWrapUp !== 'object' || Array.isArray(archiveWrapUp))) {
    throw new TypeError('CRITICAL: archiveWrapUp must be a plain object or null.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existing = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const baseRecord = (existing && typeof existing === 'object' && !Array.isArray(existing))
    ? existing
    : {
        schemaVersion: '0.2.0',
        conversationId: convId,
        workspaceRoot: root,
        tier: 'ATOMIC',
        git: { branch: 'main', uncommittedFiles: 0 }
      };

  const nextWrapUp = archiveWrapUp ? { ...archiveWrapUp } : null;
  const updated = {
    ...baseRecord,
    archiveWrapUp: nextWrapUp,
    updatedAt: new Date().toISOString()
  };
  writeJsonAtomic(sessionFile, updated);
  return updated;
}

const OPTIONAL_BOOL_KEYS = [
  'commitChanges',
  'mergeWorktree',
  'returnToBaseBranch',
  'pruneWorktree',
  'pushRemote',
  'closeIssue'
];

const OPTIONAL_STRING_KEYS = [
  'commitMessage',
  'issueComment'
];

/**
 * Validates and normalizes archive & wrap-up request options into a strict payload.
 * @param {object} data
 * @returns {{
 *   conversationId: string,
 *   commitChanges: boolean,
 *   commitMessage: string,
 *   mergeWorktree: boolean,
 *   pruneWorktree: boolean,
 *   pushRemote: boolean,
 *   closeIssue: boolean,
 *   issueNumbers: number[],
 *   issueComment: string
 * }}
 */
export function sanitizeArchiveWrapUpOptions(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: data must be a non-null plain object with a non-empty conversationId.');
  }
  for (const key of OPTIONAL_BOOL_KEYS) {
    if (data[key] !== undefined && typeof data[key] !== 'boolean') {
      throw new TypeError(`CRITICAL: data.${key} must be a boolean when provided.`);
    }
  }
  for (const key of OPTIONAL_STRING_KEYS) {
    if (data[key] !== undefined && data[key] !== null && typeof data[key] !== 'string') {
      throw new TypeError(`CRITICAL: data.${key} must be a string or null when provided.`);
    }
  }
  if (data.issueNumbers !== undefined && data.issueNumbers !== null && !Array.isArray(data.issueNumbers)) {
    throw new TypeError('CRITICAL: data.issueNumbers must be an Array when provided.');
  }
  if (data.issueKeys !== undefined && data.issueKeys !== null && !Array.isArray(data.issueKeys)) {
    throw new TypeError('CRITICAL: data.issueKeys must be an Array when provided.');
  }

  const issueNumbers = [];
  const seenNums = new Set();
  const issueKeys = [];
  const seenKeys = new Set();
  const addKey = (raw) => {
    const parsed = parseIssueKey(raw);
    if (!parsed) return;
    if (!seenKeys.has(parsed.key)) {
      seenKeys.add(parsed.key);
      issueKeys.push(parsed.key);
    }
    if (parsed.provider === 'github' && !seenNums.has(parsed.number)) {
      seenNums.add(parsed.number);
      issueNumbers.push(parsed.number);
    }
  };

  if (Array.isArray(data.issueKeys)) {
    for (const raw of data.issueKeys) {
      if (typeof raw === 'string' || typeof raw === 'number') addKey(raw);
    }
  }
  if (Array.isArray(data.issueNumbers)) {
    for (const raw of data.issueNumbers) {
      const parsed = typeof raw === 'string' ? parseInt(raw.replace(/\D/g, ''), 10) : Number(raw);
      if (Number.isInteger(parsed) && parsed > 0) {
        addKey(parsed);
      }
    }
  }

  const rawIssueTracker = typeof data.issueTracker === 'string' && data.issueTracker.trim()
    ? data.issueTracker.trim().toLowerCase()
    : undefined;
  const issueTracker = rawIssueTracker
    ? (hasIssueTracker(rawIssueTracker) ? rawIssueTracker : 'github')
    : undefined;

  return {
    conversationId: data.conversationId.trim(),
    commitChanges: Boolean(data.commitChanges),
    commitMessage: typeof data.commitMessage === 'string' ? data.commitMessage.trim() : '',
    mergeWorktree: Boolean(data.mergeWorktree),
    returnToBaseBranch: Boolean(data.returnToBaseBranch),
    pruneWorktree: Boolean(data.pruneWorktree),
    pushRemote: Boolean(data.pushRemote),
    closeIssue: Boolean(data.closeIssue),
    issueNumbers: issueNumbers.sort((a, b) => a - b),
    issueKeys: issueKeys.sort(compareIssueKeys),
    issueComment: typeof data.issueComment === 'string' ? data.issueComment.trim() : '',
    ...(issueTracker ? { issueTracker } : {})
  };
}

/**
 * Resolves the target checkout directory, session file path, and commit message for the archive commit step.
 * @param {string} root
 * @param {string} convId
 * @param {string} [commitMessage='']
 * @returns {{ sessionFile: string, targetDir: string, commitMessage: string }}
 */
export function resolveArchiveCommitTarget(root, convId, commitMessage = '') {
  if (typeof root !== 'string' || !root.trim()) {
    throw new TypeError('CRITICAL: root must be a non-empty string.');
  }
  if (typeof convId !== 'string' || !convId.trim()) {
    throw new TypeError('CRITICAL: convId must be a non-empty string.');
  }
  if (commitMessage !== undefined && commitMessage !== null && typeof commitMessage !== 'string') {
    throw new TypeError('CRITICAL: commitMessage must be a string when provided.');
  }
  const cleanRoot = normalizePath(root);
  const cleanConvId = convId.trim();
  const sessionFile = join(cleanRoot, '.solony', 'sessions', `${cleanConvId}.json`);
  const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const rawTargetDir = (latestSession && latestSession.isLinkedWorktree && typeof latestSession.worktreePath === 'string' && latestSession.worktreePath.trim())
    ? latestSession.worktreePath.trim()
    : cleanRoot;
  const targetDir = normalizePath(rawTargetDir);
  if (!existsSync(targetDir)) {
    throw new Error(`CRITICAL: Cannot commit changes because target directory does not exist: '${targetDir}'.`);
  }
  const resolvedMessage = (typeof commitMessage === 'string' && commitMessage.trim())
    ? commitMessage.trim()
    : `feat: wrap up ${latestSession?.title || cleanConvId.slice(0, 8)}`;
  return { sessionFile, targetDir, commitMessage: resolvedMessage };
}

function readRefreshTargetSession(sessionFile) {
  if (!existsSync(sessionFile)) return null;
  const fresh = readJsonSafe(sessionFile, null);
  return (fresh && typeof fresh === 'object') ? fresh : null;
}

function resolveConvIdFromSession(fresh) {
  return (fresh && typeof fresh.conversationId === 'string' && fresh.conversationId.trim())
    ? fresh.conversationId.trim()
    : '';
}

function persistAndPrimeRefreshedGit(sessionFile, targetDir, fresh, refreshedGit) {
  const convId = resolveConvIdFromSession(fresh);
  const updatedSession = {
    ...fresh,
    git: refreshedGit,
    updatedAt: new Date().toISOString()
  };
  writeJsonAtomic(sessionFile, updatedSession);
  invalidateSessionGitStateCache({
    worktreePath: targetDir,
    ...(convId ? { conversationId: convId } : {})
  });
  primeSessionGitStateCache(updatedSession, refreshedGit);
}

/**
 * Refreshes cached Git metadata inside a session JSON file after a commit step,
 * applies scoped cache invalidation, and primes the updated session Git state.
 * @param {string} sessionFile
 * @param {string} targetDir
 * @returns {void}
 */
export function refreshSessionGitAfterCommit(sessionFile, targetDir) {
  if (typeof sessionFile !== 'string' || !sessionFile.trim()) {
    throw new TypeError('CRITICAL: sessionFile must be a non-empty string.');
  }
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    throw new TypeError('CRITICAL: targetDir must be a non-empty string.');
  }
  let convId = '';
  try {
    const fresh = readRefreshTargetSession(sessionFile);
    convId = resolveConvIdFromSession(fresh);
    if (fresh) {
      persistAndPrimeRefreshedGit(sessionFile, targetDir, fresh, getGitMetadata(targetDir));
      return;
    }
  } catch {
    // ignore optional metadata refresh if mocked in tests
  }
  invalidateSessionGitStateCache({
    worktreePath: targetDir,
    ...(convId ? { conversationId: convId } : {})
  });
}

/**
 * Non-blocking variant of {@link refreshSessionGitAfterCommit} using `getGitMetadataAsync`.
 * @param {string} sessionFile
 * @param {string} targetDir
 * @param {{ execFileFn?: Function }} [options={}]
 * @returns {Promise<void>}
 */
export async function refreshSessionGitAfterCommitAsync(sessionFile, targetDir, options = {}) {
  if (typeof sessionFile !== 'string' || !sessionFile.trim()) {
    throw new TypeError('CRITICAL: sessionFile must be a non-empty string.');
  }
  if (typeof targetDir !== 'string' || !targetDir.trim()) {
    throw new TypeError('CRITICAL: targetDir must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  let convId = '';
  try {
    const fresh = readRefreshTargetSession(sessionFile);
    convId = resolveConvIdFromSession(fresh);
    if (fresh) {
      const refreshedGit = await getGitMetadataAsync(targetDir, options);
      persistAndPrimeRefreshedGit(sessionFile, targetDir, fresh, refreshedGit);
      return;
    }
  } catch {
    // ignore optional metadata refresh if mocked in tests
  }
  invalidateSessionGitStateCache({
    worktreePath: targetDir,
    ...(convId ? { conversationId: convId } : {})
  });
}

function runCommitStep(root, convId, data, exec, timeoutMs) {
  const { sessionFile, targetDir, commitMessage } = resolveArchiveCommitTarget(root, convId, data.commitMessage || '');
  const execOpts = buildGitSyncExecOptions(timeoutMs);
  try {
    exec('git', ['-C', targetDir, 'add', '-A'], execOpts);
    exec('git', ['-C', targetDir, 'commit', '-m', commitMessage], execOpts);
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError(`committing changes in '${targetDir}'`, timeoutMs);
    }
    const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
  }
  refreshSessionGitAfterCommit(sessionFile, targetDir);
}

function runPushStep(root, exec, timeoutMs) {
  try {
    exec('git', ['-C', root, 'push', 'origin', 'main'], buildGitSyncExecOptions(timeoutMs));
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError("pushing 'main' to 'origin'", timeoutMs);
    }
    const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to push 'main' to 'origin': ${detail}`);
  }
}

function runCloseIssueStep(root, data, existingSession, closeIssueFn, closeLinearIssueFn, timeoutMs) {
  const issueKeys = collectIssueKeysForClose(root, data, existingSession);
  const comment = typeof data.issueComment === 'string' && data.issueComment.trim()
    ? data.issueComment.trim()
    : '';
  for (const key of issueKeys) {
    const match = findTrackerForKey(key);
    if (!match) continue;
    const { tracker, parsed } = match;
    if (tracker.id !== 'github') {
      if (typeof closeLinearIssueFn !== 'function') {
        const err = new Error(`CRITICAL: Synchronous archive pipeline cannot close ${tracker.displayName} issue ${parsed.key}; use executeArchiveWrapUpPipelineAsync.`);
        err.code = `${tracker.id.toUpperCase()}_ISSUE_CLOSE_FAILED`;
        throw err;
      }
      closeLinearIssueFn(root, { issueKey: parsed.key, comment }, { timeoutMs });
      continue;
    }
    const res = closeIssueFn(root, { issueNumber: parsed.number, comment, timeoutMs });
    if (res && typeof res === 'object' && res.ghClosed === false) {
      const detail = typeof res.error === 'string' && res.error.trim() ? `: ${res.error.trim()}` : '';
      const closeErr = new Error(`CRITICAL: Failed to close ${tracker.displayName} issue #${parsed.number}${detail}`);
      closeErr.code = 'GITHUB_ISSUE_CLOSE_FAILED';
      throw closeErr;
    }
  }
}

/**
 * Executes the end-to-end Git lifecycle and wrap-up pipeline in strict sequence:
 * 1. Commit in worktree -> 2. mergeSessionBranch -> 3. cleanupSessionWorktree ->
 * 4. git push origin main -> 5. closeGitHubIssue -> 6. archiveSession.
 * Supports either full-pipeline execution or single-step (`data.onlyStep`) orchestration,
 * persisting live step progress and error status to `.solony/sessions/<conversationId>.json`
 * and aborting immediately without archiving if any step fails.
 *
 * @param {string} canonicalRoot
 * @param {object} data
 * @param {{
 *   execFn?: Function,
 *   mergeFn?: Function,
 *   cleanupFn?: Function,
 *   closeIssueFn?: Function,
 *   archiveFn?: Function,
 *   onStepProgress?: Function,
 *   subprocessTimeoutMs?: number
 * }} [deps={}]
 * @returns {object}
 */
export function executeArchiveWrapUpPipeline(canonicalRoot, data, deps = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId is required to archive a session.');
  }
  if (!deps || typeof deps !== 'object' || Array.isArray(deps)) {
    throw new TypeError('CRITICAL: deps must be a non-null plain object.');
  }
  const onlyStep = data.onlyStep !== undefined && data.onlyStep !== null ? String(data.onlyStep).trim() : '';
  if (data.onlyStep !== undefined && data.onlyStep !== null && !VALID_STEP_SET.has(onlyStep)) {
    throw new TypeError(`CRITICAL: data.onlyStep must be one of: ${ARCHIVE_WRAP_UP_STEP_IDS.join(', ')}.`);
  }
  const timeoutMs = deps.subprocessTimeoutMs !== undefined
    ? resolveArchiveSubprocessTimeoutMs(deps.subprocessTimeoutMs)
    : DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS;

  const root = normalizePath(canonicalRoot);
  const convId = data.conversationId.trim();
  const exec = deps.execFn || execFileSync;
  const mergeFn = deps.mergeFn || mergeSessionBranch;
  const returnToBaseFn = deps.returnToBaseFn || returnCheckoutToBaseBranch;
  const cleanupFn = deps.cleanupFn || cleanupSessionWorktree;
  const closeIssueFn = deps.closeIssueFn || closeGitHubIssue;
  const closeLinearIssueFn = typeof deps.closeLinearIssueFn === 'function' ? deps.closeLinearIssueFn : null;
  const archiveFn = deps.archiveFn || archiveSession;
  const onStepProgress = typeof deps.onStepProgress === 'function' ? deps.onStepProgress : null;

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const shouldPersistProgress = () => existsSync(sessionFile) || existsSync(join(root, '.solony', 'sessions'));

  const plan = buildArchiveWrapUpPlan(data, existingSession, { root });
  const planById = new Map(plan.map((s) => [s.id, s]));
  const totalSteps = (typeof data.totalSteps === 'number' && Number.isFinite(data.totalSteps) && data.totalSteps > 0)
    ? Math.floor(data.totalSteps)
    : plan.length;
  const completedSteps = Array.isArray(data.completedSteps)
    ? data.completedSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
    : [];

  const emitAndPersist = (progressState) => {
    const withMsg = {
      ...progressState,
      message: formatArchiveWrapUpProgressMessage(progressState),
      updatedAt: new Date().toISOString()
    };
    if (shouldPersistProgress()) {
      try {
        writeSessionArchiveProgress(root, convId, withMsg);
      } catch {
        // ignore optional persistence when canonicalRoot is a virtual/temp stub
      }
    }
    if (onStepProgress) {
      onStepProgress(withMsg);
    }
    return withMsg;
  };

  const runTrackedStep = (stepMeta, fn) => {
    const stepIndex = (onlyStep && typeof data.stepIndex === 'number' && Number.isFinite(data.stepIndex) && data.stepIndex > 0)
      ? Math.floor(data.stepIndex)
      : stepMeta.index;
    emitAndPersist({
      active: true,
      currentStepId: stepMeta.id,
      currentStepIndex: stepIndex,
      totalSteps,
      completedSteps: [...completedSteps],
      currentLabel: stepMeta.activeLabel,
      error: null
    });
    try {
      const result = fn();
      completedSteps.push(stepMeta.doneLabel);
      return result;
    } catch (err) {
      const errorCode = (err && typeof err.code === 'string' && err.code.trim())
        ? err.code.trim()
        : 'ARCHIVE_WRAP_UP_FAILED';
      const failedState = emitAndPersist({
        active: false,
        failedStepId: stepMeta.id,
        currentStepIndex: stepIndex,
        totalSteps,
        completedSteps: [...completedSteps],
        currentLabel: stepMeta.activeLabel,
        error: stripCriticalPrefix(err?.message || String(err || 'Wrap-up step failed')),
        errorCode
      });
      if (err && typeof err === 'object' && Object.isExtensible(err)) {
        err.failedStepId = stepMeta.id;
        err.archiveWrapUp = failedState;
      }
      throw err;
    }
  };

  const shouldRun = (stepId, condition) => {
    if (onlyStep) return onlyStep === stepId;
    return Boolean(condition);
  };

  const stepMetaFor = (stepId, fallbackActive, fallbackDone) => (
    planById.get(stepId) || { id: stepId, index: 1, total: totalSteps, activeLabel: fallbackActive, doneLabel: fallbackDone }
  );

  // Step 1: Commit uncommitted changes in worktree (or canonical checkout)
  if (shouldRun('commit', data.commitChanges)) {
    const meta = stepMetaFor('commit', 'Committing uncommitted changes…', 'Committed changes');
    runTrackedStep(meta, () => runCommitStep(root, convId, data, exec, timeoutMs));
    if (onlyStep === 'commit') return { ok: true, step: 'commit', completedSteps: [...completedSteps] };
  }

  // Step 2: Merge worktree/feature branch into base branch
  if (shouldRun('merge', data.mergeWorktree)) {
    const meta = stepMetaFor('merge', 'Merging branch into main…', 'Merged into main');
    runTrackedStep(meta, () => {
      try {
        mergeFn(root, convId);
      } catch (err) {
        const msg = String(err?.message || '');
        const isAlreadyMerged = err?.code === 'ALREADY_MERGED' || /is already merged/i.test(msg);
        const isNotFeature = err?.code === 'NOT_FEATURE_BRANCH' || /is not a feature branch/i.test(msg);
        const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
        if (!isAlreadyMerged && (!isNotFeature || !isSessionAlreadyMergedOnBaseBranch(latestSession))) {
          throw err;
        }
      }
      invalidateSessionGitStateCache({ workspaceRoot: root });
    });
    if (onlyStep === 'merge') return { ok: true, step: 'merge', completedSteps: [...completedSteps] };
  }

  // Step 2b: Return canonical checkout to base branch (when clean)
  if (shouldRun('checkout_base', data.returnToBaseBranch)) {
    const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
    const baseBranchTarget = (typeof latestSession?.baseBranch === 'string' && latestSession.baseBranch.trim())
      ? latestSession.baseBranch.trim()
      : null;
    const baseBranchLabel = baseBranchTarget || 'main';
    const meta = stepMetaFor('checkout_base', `Returning checkout to ${baseBranchLabel}…`, `Returned checkout to ${baseBranchLabel}`);
    runTrackedStep(meta, () => {
      returnToBaseFn(root, { baseBranch: baseBranchTarget });
      invalidateSessionGitStateCache({ workspaceRoot: root });
    });
    if (onlyStep === 'checkout_base') return { ok: true, step: 'checkout_base', completedSteps: [...completedSteps] };
  }

  // Step 3: Prune worktree & delete branch
  if (shouldRun('prune', data.pruneWorktree)) {
    const meta = stepMetaFor('prune', 'Pruning worktree & feature branch…', 'Pruned worktree');
    runTrackedStep(meta, () => {
      try {
        cleanupFn(root, convId, { deleteBranch: true });
      } catch (err) {
        const isNotMerged = /is not merged/i.test(String(err?.message || ''));
        const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
        const wtPath = typeof latestSession?.worktreePath === 'string' ? latestSession.worktreePath.trim() : '';
        const alreadyPrunedOnBase = isSessionAlreadyMergedOnBaseBranch(latestSession) && (!wtPath || !existsSync(wtPath));
        if (!isNotMerged || !alreadyPrunedOnBase) {
          throw err;
        }
        const leftoverBranch = resolveLeftoverFeatureBranch(latestSession);
        if (existsSync(join(root, '.git'))) {
          const execOpts = buildGitSyncExecOptions(timeoutMs);
          try { exec('git', ['-C', root, 'worktree', 'prune'], execOpts); } catch { /* non-fatal */ }
          if (leftoverBranch) {
            try { exec('git', ['-C', root, 'branch', '-d', leftoverBranch], execOpts); } catch { /* non-fatal */ }
          }
        }
      }
      invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
    });
    if (onlyStep === 'prune') return { ok: true, step: 'prune', completedSteps: [...completedSteps] };
  }

  // Step 4: Push main to origin
  if (shouldRun('push', data.pushRemote)) {
    const meta = stepMetaFor('push', 'Pushing main to origin…', 'Pushed main');
    runTrackedStep(meta, () => runPushStep(root, exec, timeoutMs));
    if (onlyStep === 'push') return { ok: true, step: 'push', completedSteps: [...completedSteps] };
  }

  // Step 5: Close linked Issue(s)
  if (shouldRun('close_issue', data.closeIssue)) {
    const meta = stepMetaFor('close_issue', 'Closing linked issue(s)…', 'Closed issue(s)');
    runTrackedStep(meta, () => {
      const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
      runCloseIssueStep(root, data, latestSession, closeIssueFn, closeLinearIssueFn, timeoutMs);
    });
    if (onlyStep === 'close_issue') return { ok: true, step: 'close_issue', completedSteps: [...completedSteps] };
  }

  // Step 6: Archive Session
  if (!onlyStep || onlyStep === 'archive') {
    const meta = stepMetaFor('archive', 'Archiving worker session…', 'Archived session');
    return runTrackedStep(meta, () => archiveFn(root, convId));
  }

  return { ok: true, step: onlyStep, completedSteps: [...completedSteps] };
}
