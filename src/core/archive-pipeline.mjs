import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { cleanupSessionWorktree, getGitMetadata, getGitMetadataAsync, mergeSessionBranch, normalizePath } from './git-resolver.mjs';
import { closeGitHubIssue, extractIssueReferences } from './github-issues.mjs';
import { isRoadmapItemShipped, loadWorkspaceRoadmap, parseRoadmapMarkdown, readRoadmapItemInDir, resolveRoadmapFilePath } from './roadmap-markdown.mjs';
import { invalidateSessionGitStateCache, primeSessionGitStateCache } from './portfolio-aggregator.mjs';
import {
  MERGE_CONFLICT_RESOLVED_WRAPUP_MESSAGE,
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  archiveSession
} from './session-manager.mjs';
import { upsertRoadmapItem } from './roadmap-updater.mjs';

export const DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS = 30_000;

export const ARCHIVE_WRAP_UP_STEP_IDS = Object.freeze([
  'ship_milestone',
  'commit',
  'merge',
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
  const parsed = typeof raw === 'string' ? parseInt(raw.replace(/\D/g, ''), 10) : Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Resolves the target milestone ID from wrap-up request data or existing session metadata.
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {string}
 */
export function resolveTargetMilestoneId(data, existingSession = null) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null plain object.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }
  if (typeof data.milestoneId === 'string' && data.milestoneId.trim()) {
    return data.milestoneId.trim();
  }
  if (typeof existingSession?.roadmapItemId === 'string' && existingSession.roadmapItemId.trim()) {
    return existingSession.roadmapItemId.trim();
  }
  return '';
}

/**
 * Collects unique, ascending GitHub issue numbers to close from wrap-up request options,
 * session metadata, and linked roadmap milestone definitions.
 * @param {string|null|undefined} root
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @param {string} [targetMilestoneId='']
 * @returns {number[]}
 */
export function collectIssueNumbersForClose(root, data, existingSession = null, targetMilestoneId = '') {
  if (root !== null && root !== undefined && typeof root !== 'string') {
    throw new TypeError('CRITICAL: root must be a string, null, or undefined.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null plain object.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }
  if (typeof targetMilestoneId !== 'string') {
    throw new TypeError('CRITICAL: targetMilestoneId must be a string.');
  }

  const normRoot = (typeof root === 'string' && root.trim()) ? normalizePath(root) : null;
  const issueNums = new Set();
  if (Array.isArray(data.issueNumbers)) {
    for (const n of data.issueNumbers) {
      const parsed = parsePositiveIssueNumber(n);
      if (parsed !== null) issueNums.add(parsed);
    }
  }
  if (data.issueNumber !== undefined && data.issueNumber !== null) {
    const parsed = parsePositiveIssueNumber(data.issueNumber);
    if (parsed !== null) issueNums.add(parsed);
  }
  if (issueNums.size === 0) {
    if (Array.isArray(existingSession?.issues)) {
      for (const entry of existingSession.issues) {
        const direct = parsePositiveIssueNumber(entry);
        if (direct !== null) {
          issueNums.add(direct);
        } else if (typeof entry === 'string') {
          for (const n of extractIssueReferences(entry)) issueNums.add(n);
        }
      }
    }
    const textSources = `${existingSession?.issue || ''} ${existingSession?.title || ''} ${existingSession?.annotationTitle || ''}`;
    for (const n of extractIssueReferences(textSources)) {
      issueNums.add(n);
    }
    if (targetMilestoneId && normRoot) {
      const wsFile = join(normRoot, '.solony', 'workspace.json');
      const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
      const roadmapItems = loadWorkspaceRoadmap(normRoot, wsConfig || {});
      for (const rm of roadmapItems) {
        if (rm.id === targetMilestoneId) {
          const rmRefs = extractIssueReferences(rm.title || '');
          for (const n of rmRefs) issueNums.add(n);
          if (issueNums.size === 0) {
            for (const st of rm.subTasks || []) {
              for (const n of extractIssueReferences(`${st.title || ''} ${st.description || ''}`)) {
                issueNums.add(n);
              }
            }
          }
        }
        for (const st of rm.subTasks || []) {
          if (st.id === targetMilestoneId) {
            const subRefs = extractIssueReferences(`${st.title || ''} ${st.description || ''}`);
            for (const n of subRefs) issueNums.add(n);
            if (issueNums.size === 0) {
              for (const n of extractIssueReferences(rm.title || '')) {
                issueNums.add(n);
              }
            }
          }
        }
      }
    }
  }
  return [...issueNums].sort((a, b) => a - b);
}

function stripCriticalPrefix(rawMessage) {
  return String(rawMessage || 'Wrap-up failed')
    .replace(/^CRITICAL:\s*/i, '')
    .trim();
}

/**
 * Builds the ordered list of active archive & wrap-up pipeline steps based on selected flags.
 * Always ends with `archive` as the final step.
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {Array<{ id: string, index: number, total: number, activeLabel: string, doneLabel: string }>}
 */
export function buildArchiveWrapUpPlan(data, existingSession = null) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: data must be a non-null plain object with a non-empty conversationId.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }

  const targetMilestoneId = resolveTargetMilestoneId(data, existingSession);
  const previewIssues = collectIssueNumbersForClose(null, data, existingSession, targetMilestoneId);
  const issueTag = previewIssues.length > 0 ? previewIssues.map((n) => `#${n}`).join(', ') : '';

  const steps = [];
  if (data.shipMilestone && targetMilestoneId) {
    steps.push({
      id: 'ship_milestone',
      activeLabel: `Shipping milestone ${targetMilestoneId}…`,
      doneLabel: `Shipped ${targetMilestoneId}`
    });
  }
  if (data.commitChanges) {
    steps.push({ id: 'commit', activeLabel: 'Committing uncommitted changes…', doneLabel: 'Committed changes' });
  }
  if (data.mergeWorktree) {
    steps.push({ id: 'merge', activeLabel: 'Merging branch into main…', doneLabel: 'Merged into main' });
  }
  if (data.pruneWorktree) {
    steps.push({ id: 'prune', activeLabel: 'Pruning worktree & feature branch…', doneLabel: 'Pruned worktree' });
  }
  if (data.pushRemote) {
    steps.push({ id: 'push', activeLabel: 'Pushing main to origin…', doneLabel: 'Pushed main' });
  }
  if (data.closeIssue) {
    const noun = previewIssues.length > 1 ? 'issues' : 'issue';
    steps.push({
      id: 'close_issue',
      activeLabel: issueTag ? `Closing GitHub ${noun} ${issueTag}…` : 'Closing linked GitHub issue(s)…',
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
  'pruneWorktree',
  'pushRemote',
  'shipMilestone',
  'closeIssue'
];

const OPTIONAL_STRING_KEYS = [
  'commitMessage',
  'milestoneId',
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
 *   milestoneId: string|null,
 *   shipMilestone: boolean,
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

  const issueNumbers = [];
  const seenNums = new Set();
  if (Array.isArray(data.issueNumbers)) {
    for (const raw of data.issueNumbers) {
      const parsed = typeof raw === 'string' ? parseInt(raw.replace(/\D/g, ''), 10) : Number(raw);
      if (Number.isInteger(parsed) && parsed > 0 && !seenNums.has(parsed)) {
        seenNums.add(parsed);
        issueNumbers.push(parsed);
      }
    }
  }

  return {
    conversationId: data.conversationId.trim(),
    commitChanges: Boolean(data.commitChanges),
    commitMessage: typeof data.commitMessage === 'string' ? data.commitMessage.trim() : '',
    mergeWorktree: Boolean(data.mergeWorktree),
    pruneWorktree: Boolean(data.pruneWorktree),
    pushRemote: Boolean(data.pushRemote),
    milestoneId: typeof data.milestoneId === 'string' && data.milestoneId.trim() ? data.milestoneId.trim() : null,
    shipMilestone: Boolean(data.shipMilestone),
    closeIssue: Boolean(data.closeIssue),
    issueNumbers: issueNumbers.sort((a, b) => a - b),
    issueComment: typeof data.issueComment === 'string' ? data.issueComment.trim() : ''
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

function runCloseIssueStep(root, data, existingSession, targetMilestoneId, closeIssueFn, timeoutMs) {
  const issueNums = collectIssueNumbersForClose(root, data, existingSession, targetMilestoneId);
  const comment = typeof data.issueComment === 'string' && data.issueComment.trim()
    ? data.issueComment.trim()
    : '';
  for (const num of issueNums) {
    const res = closeIssueFn(root, { issueNumber: num, comment, timeoutMs });
    if (res && typeof res === 'object' && res.ghClosed === false) {
      const detail = typeof res.error === 'string' && res.error.trim() ? `: ${res.error.trim()}` : '';
      const closeErr = new Error(`CRITICAL: Failed to close GitHub issue #${num}${detail}`);
      closeErr.code = 'GITHUB_ISSUE_CLOSE_FAILED';
      throw closeErr;
    }
  }
}

function findRoadmapItemById(dir, milestoneId) {
  if (!milestoneId) return null;
  const wsPath = join(dir, '.solony', 'workspace.json');
  if (!existsSync(wsPath)) return null;
  const wsCfg = readJsonSafe(wsPath, null);
  if (!wsCfg || typeof wsCfg !== 'object' || Array.isArray(wsCfg)) return null;
  const { path: rmPath } = resolveRoadmapFilePath(dir, wsCfg);
  if (!existsSync(rmPath)) return null;
  const items = parseRoadmapMarkdown(readFileSync(rmPath, 'utf8').replace(/\0/g, ''));
  for (const rm of items) {
    if (rm.id === milestoneId) return rm;
    const sub = (rm.subTasks || []).find((st) => st.id === milestoneId);
    if (sub) return sub;
  }
  return null;
}

/**
 * Resolves the target checkout directory, roadmap item payload, and auto-commit behavior for `ship_milestone`.
 * Targets the worker's linked worktree when `commitChanges` or `mergeWorktree` will run (omitting a separate
 * commit when `commitChanges` is enabled so `commit` stages it together with worker edits, and auto-committing
 * on the worktree branch when `commitChanges` is false so `merge` never encounters a dirty worktree).
 * Falls back to `canonicalRoot` (`main`) when no feature commit/merge is occurring.
 *
 * @param {string} root
 * @param {string} convId
 * @param {object} data
 * @param {object|null} [existingSession=null]
 * @returns {{
 *   sessionFile: string,
 *   targetDir: string,
 *   isWorktreeTarget: boolean,
 *   shouldAutoCommit: boolean,
 *   targetMilestoneId: string,
 *   roadmapItem: { id: string, title: string, status: 'SHIPPED', targetDate?: string, timeframe?: string, horizon?: string }
 * }}
 */
export function resolveArchiveShipMilestoneTarget(root, convId, data, existingSession = null) {
  if (typeof root !== 'string' || !root.trim()) {
    throw new TypeError('CRITICAL: root must be a non-empty string.');
  }
  if (typeof convId !== 'string' || !convId.trim()) {
    throw new TypeError('CRITICAL: convId must be a non-empty string.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null plain object.');
  }
  if (existingSession !== undefined && existingSession !== null && (typeof existingSession !== 'object' || Array.isArray(existingSession))) {
    throw new TypeError('CRITICAL: existingSession must be a plain object, null, or undefined.');
  }

  const cleanRoot = normalizePath(root);
  const cleanConvId = convId.trim();
  const sessionFile = join(cleanRoot, '.solony', 'sessions', `${cleanConvId}.json`);
  const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
  const targetMilestoneId = resolveTargetMilestoneId(data, latestSession);
  const onlyStep = data.onlyStep !== undefined && data.onlyStep !== null ? String(data.onlyStep).trim() : '';

  const isPruned = Boolean(latestSession?.git?.worktreeCleaned);
  const isMerged = Boolean(latestSession?.git?.isMerged);
  const rawWt = (!isPruned && latestSession && latestSession.isLinkedWorktree && typeof latestSession.worktreePath === 'string' && latestSession.worktreePath.trim())
    ? latestSession.worktreePath.trim()
    : '';
  const wtDir = rawWt ? normalizePath(rawWt) : '';
  const hasLinkedWorktree = Boolean(wtDir && wtDir.toLowerCase() !== cleanRoot.toLowerCase() && existsSync(wtDir));
  let canUpdateInWorktree = Boolean(hasLinkedWorktree && existsSync(join(wtDir, '.solony', 'workspace.json')));
  if (canUpdateInWorktree && targetMilestoneId.includes('.')) {
    canUpdateInWorktree = Boolean(findRoadmapItemById(wtDir, targetMilestoneId));
  }

  const willCommitStepRun = Boolean(data.commitChanges) && !onlyStep;
  const willMergeStepRun = Boolean(data.mergeWorktree) && !onlyStep && !isMerged;
  const isWorktreeTarget = Boolean(canUpdateInWorktree && (willCommitStepRun || willMergeStepRun));
  const targetDir = isWorktreeTarget ? wtDir : cleanRoot;
  const willCommitInTargetDir = willCommitStepRun && (isWorktreeTarget || !hasLinkedWorktree);
  const shouldAutoCommit = !willCommitInTargetDir;

  const matched = findRoadmapItemById(cleanRoot, targetMilestoneId)
    || (targetDir !== cleanRoot ? findRoadmapItemById(targetDir, targetMilestoneId) : null);
  const resolvedTitle = (matched && typeof matched.title === 'string' && matched.title.trim())
    ? matched.title.trim()
    : targetMilestoneId;
  const roadmapItem = {
    id: targetMilestoneId,
    title: resolvedTitle,
    status: 'SHIPPED',
    ...(matched?.targetDate ? { targetDate: matched.targetDate } : {}),
    ...(matched?.timeframe ? { timeframe: matched.timeframe } : {}),
    ...(matched?.horizon ? { horizon: matched.horizon } : {})
  };

  return { sessionFile, targetDir, isWorktreeTarget, shouldAutoCommit, targetMilestoneId, roadmapItem };
}

function runShipMilestoneStep(root, convId, data, existingSession, targetMilestoneId, upsertRoadmapFn, exec, timeoutMs) {
  const shipTarget = resolveArchiveShipMilestoneTarget(
    root,
    convId,
    { ...data, milestoneId: targetMilestoneId },
    existingSession
  );
  if (isRoadmapItemShipped(readRoadmapItemInDir(shipTarget.targetDir, targetMilestoneId))) {
    return;
  }
  upsertRoadmapFn(shipTarget.targetDir, shipTarget.roadmapItem);
  if (!shipTarget.shouldAutoCommit || !existsSync(join(shipTarget.targetDir, '.git'))) {
    return;
  }

  const execOpts = buildGitSyncExecOptions(timeoutMs);
  const wsFile = join(shipTarget.targetDir, '.solony', 'workspace.json');
  const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
  const roadmapRel = (typeof wsConfig?.roadmapFile === 'string' && wsConfig.roadmapFile.trim())
    ? wsConfig.roadmapFile.trim()
    : '.solony/ROADMAP.md';
  const dirtyTracked = [];
  try {
    for (const rel of [roadmapRel, '.solony/workspace.json']) {
      const tracked = String(exec('git', ['-C', shipTarget.targetDir, 'ls-files', '--', rel], execOpts) || '').trim();
      if (!tracked) continue;
      const dirty = String(exec('git', ['-C', shipTarget.targetDir, 'status', '--porcelain', '--', rel], execOpts) || '').trim();
      if (dirty) dirtyTracked.push(rel);
    }
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError(`shipping milestone ${targetMilestoneId}`, timeoutMs);
    }
    return;
  }

  if (dirtyTracked.length > 0) {
    try {
      exec('git', ['-C', shipTarget.targetDir, 'add', '--', ...dirtyTracked], execOpts);
      exec('git', ['-C', shipTarget.targetDir, 'commit', '-m', `chore(solony): ship milestone ${targetMilestoneId}`, '--', ...dirtyTracked], execOpts);
    } catch (err) {
      if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
        throw createSubprocessTimeoutError(`shipping milestone ${targetMilestoneId}`, timeoutMs);
      }
      const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Failed to commit shipped milestone '${targetMilestoneId}' in '${shipTarget.targetDir}': ${detail}`);
    }
    if (shipTarget.isWorktreeTarget) {
      refreshSessionGitAfterCommit(shipTarget.sessionFile, shipTarget.targetDir);
    } else {
      invalidateSessionGitStateCache({ workspaceRoot: root });
    }
  }
}

/**
 * Executes the end-to-end Git lifecycle and wrap-up pipeline in strict sequence:
 * 1. upsertRoadmapItem (`ship_milestone`) -> 2. Commit in worktree -> 3. mergeSessionBranch ->
 * 4. cleanupSessionWorktree -> 5. git push origin main -> 6. closeGitHubIssue -> 7. archiveSession.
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
 *   upsertRoadmapFn?: Function,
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
  const cleanupFn = deps.cleanupFn || cleanupSessionWorktree;
  const closeIssueFn = deps.closeIssueFn || closeGitHubIssue;
  const upsertRoadmapFn = deps.upsertRoadmapFn || upsertRoadmapItem;
  const archiveFn = deps.archiveFn || archiveSession;
  const onStepProgress = typeof deps.onStepProgress === 'function' ? deps.onStepProgress : null;

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const targetMilestoneId = resolveTargetMilestoneId(data, existingSession);
  const shouldPersistProgress = () => existsSync(sessionFile) || existsSync(join(root, '.solony', 'sessions'));

  const plan = buildArchiveWrapUpPlan(data, existingSession);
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

  // Step 1: Ship Milestone (before commit/merge/push so [x] lands cleanly with the branch/push)
  if (shouldRun('ship_milestone', data.shipMilestone && targetMilestoneId)) {
    if (!targetMilestoneId) {
      return { ok: true, step: 'ship_milestone', skipped: true, completedSteps: [...completedSteps] };
    }
    const meta = stepMetaFor('ship_milestone', `Shipping milestone ${targetMilestoneId}…`, `Shipped ${targetMilestoneId}`);
    runTrackedStep(meta, () => runShipMilestoneStep(root, convId, data, existingSession, targetMilestoneId, upsertRoadmapFn, exec, timeoutMs));
    if (onlyStep === 'ship_milestone') return { ok: true, step: 'ship_milestone', completedSteps: [...completedSteps] };
  }

  // Step 2: Commit uncommitted changes in worktree (or canonical checkout)
  if (shouldRun('commit', data.commitChanges)) {
    const meta = stepMetaFor('commit', 'Committing uncommitted changes…', 'Committed changes');
    runTrackedStep(meta, () => runCommitStep(root, convId, data, exec, timeoutMs));
    if (onlyStep === 'commit') return { ok: true, step: 'commit', completedSteps: [...completedSteps] };
  }

  // Step 3: Merge worktree branch into main
  if (shouldRun('merge', data.mergeWorktree)) {
    const meta = stepMetaFor('merge', 'Merging branch into main…', 'Merged into main');
    runTrackedStep(meta, () => {
      mergeFn(root, convId);
      invalidateSessionGitStateCache({ workspaceRoot: root });
    });
    if (onlyStep === 'merge') return { ok: true, step: 'merge', completedSteps: [...completedSteps] };
  }

  // Step 4: Prune worktree & delete branch
  if (shouldRun('prune', data.pruneWorktree)) {
    const meta = stepMetaFor('prune', 'Pruning worktree & feature branch…', 'Pruned worktree');
    runTrackedStep(meta, () => {
      cleanupFn(root, convId, { deleteBranch: true });
      invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
    });
    if (onlyStep === 'prune') return { ok: true, step: 'prune', completedSteps: [...completedSteps] };
  }

  // Step 5: Push main to origin
  if (shouldRun('push', data.pushRemote)) {
    const meta = stepMetaFor('push', 'Pushing main to origin…', 'Pushed main');
    runTrackedStep(meta, () => runPushStep(root, exec, timeoutMs));
    if (onlyStep === 'push') return { ok: true, step: 'push', completedSteps: [...completedSteps] };
  }

  // Step 6: Close linked GitHub Issue(s)
  if (shouldRun('close_issue', data.closeIssue)) {
    const meta = stepMetaFor('close_issue', 'Closing linked GitHub issue(s)…', 'Closed issue(s)');
    runTrackedStep(meta, () => {
      const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
      runCloseIssueStep(root, data, latestSession, targetMilestoneId, closeIssueFn, timeoutMs);
    });
    if (onlyStep === 'close_issue') return { ok: true, step: 'close_issue', completedSteps: [...completedSteps] };
  }

  // Step 7: Archive Session
  if (!onlyStep || onlyStep === 'archive') {
    const meta = stepMetaFor('archive', 'Archiving worker session…', 'Archived session');
    return runTrackedStep(meta, () => archiveFn(root, convId));
  }

  return { ok: true, step: onlyStep, completedSteps: [...completedSteps] };
}
