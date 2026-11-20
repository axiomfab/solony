import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { dispatchMergeConflictResolutionAsync } from './agentapi-runner.mjs';
import { readJsonSafe } from './fs-atomic.mjs';
import {
  GIT_ERROR_CODES,
  cleanupSessionWorktreeAsync,
  commitSessionChangesAsync,
  createGitActionError,
  mergeSessionBranchAsync,
  normalizePath,
  pushSessionBranchAsync
} from './git-resolver.mjs';
import { getWorkspaceBoardState } from './portfolio-aggregator.mjs';
import {
  clearSessionResolvingMergeConflict,
  extractSessionSummaryFromBrain,
  isSessionResolvingMergeConflict
} from './session-manager.mjs';
import { invalidateSessionGitStateCache, primeSessionGitStateCache } from './state-hydration.mjs';

/**
 * Supported UI Git action identifiers for scoped board mutations.
 */
export const GIT_UI_ACTIONS = Object.freeze({
  COMMIT: 'commit',
  PUSH: 'push',
  MERGE: 'merge',
  CLEANUP: 'cleanup'
});

const VALID_GIT_ACTION_SET = new Set(Object.values(GIT_UI_ACTIONS));

function assertValidAction(action) {
  if (typeof action !== 'string' || !VALID_GIT_ACTION_SET.has(action)) {
    throw new TypeError(`CRITICAL: action must be one of ${Array.from(VALID_GIT_ACTION_SET).join(', ')}.`);
  }
}

function buildInvalidationScope(root, action, convId, sess) {
  const wtPath = (typeof sess.worktreePath === 'string' && sess.worktreePath.trim())
    ? normalizePath(sess.worktreePath.trim())
    : '';
  const cleanedWt = (typeof sess.cleanedWorktreePath === 'string' && sess.cleanedWorktreePath.trim())
    ? normalizePath(sess.cleanedWorktreePath.trim())
    : '';

  if (action === GIT_UI_ACTIONS.MERGE) {
    return { workspaceRoot: root };
  }
  if (action === GIT_UI_ACTIONS.CLEANUP) {
    return {
      conversationId: convId,
      ...(cleanedWt ? { worktreePath: cleanedWt } : {})
    };
  }
  if (action === GIT_UI_ACTIONS.PUSH) {
    const targetPath = (!sess.git?.worktreeCleaned && sess.isLinkedWorktree && wtPath) ? wtPath : root;
    return { conversationId: convId, worktreePath: targetPath };
  }
  // COMMIT: isolated linked worktree commits only affect that worktree/session;
  // commits on canonical root/main advance base branch and invalidate the workspace.
  if (!sess.git?.worktreeCleaned && sess.isLinkedWorktree && wtPath && wtPath.toLowerCase() !== root.toLowerCase()) {
    return { conversationId: convId, worktreePath: wtPath };
  }
  return { workspaceRoot: root };
}

/**
 * Applies scoped Git cache invalidation for a completed UI Git action and immediately primes
 * the cache with the resulting session Git metadata so board reads need zero redundant git spawns.
 * @param {string} canonicalRoot
 * @param {'commit' | 'push' | 'merge' | 'cleanup'} action
 * @param {{ conversationId: string, session: object }} actionResult
 * @returns {{ scope: { conversationId?: string, worktreePath?: string, workspaceRoot?: string }, invalidatedCount: number, primed: boolean }}
 */
export function applyScopedGitActionCacheInvalidation(canonicalRoot, action, actionResult) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  assertValidAction(action);
  if (!actionResult || typeof actionResult !== 'object' || Array.isArray(actionResult)) {
    throw new TypeError('CRITICAL: actionResult must be a non-null plain object.');
  }
  if (typeof actionResult.conversationId !== 'string' || !actionResult.conversationId.trim()) {
    throw new TypeError('CRITICAL: actionResult.conversationId must be a non-empty string.');
  }
  if (!actionResult.session || typeof actionResult.session !== 'object' || Array.isArray(actionResult.session)) {
    throw new TypeError('CRITICAL: actionResult.session must be a non-null plain object.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = actionResult.conversationId.trim();
  const sess = actionResult.session;
  const scope = buildInvalidationScope(root, action, convId, sess);
  const { invalidatedCount } = invalidateSessionGitStateCache(scope);

  let primed = false;
  if (sess.git && typeof sess.git === 'object' && !Array.isArray(sess.git)) {
    primeSessionGitStateCache(sess, sess.git, { workspaceRoot: root });
    primed = true;
  }

  return { scope, invalidatedCount, primed };
}

/**
 * Executes a non-blocking UI Git action (`commit`, `push`, `merge`, or `cleanup`), applies scoped
 * cache invalidation + priming, and returns the refreshed workspace board state without stalling
 * on unrelated sessions or Program Portfolio workspaces.
 * @param {string} canonicalRoot
 * @param {'commit' | 'push' | 'merge' | 'cleanup'} action
 * @param {{ conversationId: string, commitMessage?: string, pushRemote?: boolean, remote?: string, stashDirtyRoot?: boolean, checkoutBaseBranch?: boolean, deleteBranch?: boolean }} payload
 * @param {{ execFileFn?: Function, hydration?: 'sync' | 'background' }} [options={}]
 * @returns {Promise<object>}
 */
export async function runScopedGitBoardMutationAsync(canonicalRoot, action, payload, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  assertValidAction(action);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.conversationId !== 'string' || !payload.conversationId.trim()) {
    throw new TypeError('CRITICAL: payload must be a non-null plain object with a non-empty conversationId.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  const hydration = options.hydration === undefined ? 'background' : options.hydration;
  if (hydration !== 'sync' && hydration !== 'background') {
    throw new TypeError("CRITICAL: options.hydration must be 'sync' or 'background' when provided.");
  }

  const root = normalizePath(canonicalRoot);
  const convId = payload.conversationId.trim();
  const execOpt = options.execFileFn ? { execFileFn: options.execFileFn } : {};

  let actionResult;
  try {
    if (action === GIT_UI_ACTIONS.COMMIT) {
      actionResult = await commitSessionChangesAsync(root, convId, {
        ...(typeof payload.commitMessage === 'string' ? { commitMessage: payload.commitMessage } : {}),
        ...(payload.pushRemote !== undefined ? { pushRemote: Boolean(payload.pushRemote) } : {}),
        ...execOpt
      });
    } else if (action === GIT_UI_ACTIONS.PUSH) {
      actionResult = await pushSessionBranchAsync(root, convId, {
        ...(typeof payload.remote === 'string' && payload.remote.trim() ? { remote: payload.remote.trim() } : {}),
        ...execOpt
      });
    } else if (action === GIT_UI_ACTIONS.MERGE) {
      actionResult = await mergeSessionBranchAsync(root, convId, {
        stashDirtyRoot: Boolean(payload.stashDirtyRoot),
        checkoutBaseBranch: Boolean(payload.checkoutBaseBranch),
        ...execOpt
      });
    } else {
      actionResult = await cleanupSessionWorktreeAsync(root, convId, {
        deleteBranch: payload.deleteBranch !== false,
        ...execOpt
      });
    }
  } catch (err) {
    invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
    throw err;
  }

  applyScopedGitActionCacheInvalidation(root, action, actionResult);
  return getWorkspaceBoardState(root, { hydration });
}

/**
 * Throws a structured `RESOLVING_MERGE_CONFLICT` Git error if the session is actively resolving
 * a merge conflict, or clears a stale `resolvingMergeConflict` flag when the worker is no longer running.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ nowMs?: number }} [options={}]
 * @returns {void}
 */
export function assertSessionGitActionUnlocked(canonicalRoot, conversationId, options = {}) {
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
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number.');
  }

  const root = normalizePath(canonicalRoot);
  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) return;
  const sess = readJsonSafe(sessionFile, null);
  if (!sess || typeof sess !== 'object' || Array.isArray(sess)) return;
  if (!isSessionResolvingMergeConflict(sess)) return;

  const brainInfo = extractSessionSummaryFromBrain(convId, sess.artifactDirectoryPath || null, null, null);
  const sessUpdatedAtMs = sess.updatedAt ? Date.parse(sess.updatedAt) : 0;
  const hookWorkingRecent = Boolean(
    sess.isWorking &&
    Number.isFinite(sessUpdatedAtMs) &&
    sessUpdatedAtMs > 0 &&
    (nowMs - sessUpdatedAtMs < 180_000)
  );
  if (!brainInfo.isWorking && !hookWorkingRecent) {
    clearSessionResolvingMergeConflict(root, convId, { nowMs });
    return;
  }

  throw createGitActionError(
    GIT_ERROR_CODES.RESOLVING_MERGE_CONFLICT,
    'CRITICAL: Git actions are locked while the worker is resolving a merge conflict with main.'
  );
}

/**
 * Executes a UI branch merge (`GIT_UI_ACTIONS.MERGE`) and automatically dispatches the worker once
 * if the merge fails with `MERGE_CONFLICT` (without auto-triggering on non-conflict errors or looping).
 * @param {string} canonicalRoot
 * @param {{ conversationId: string, stashDirtyRoot?: boolean, checkoutBaseBranch?: boolean }} payload
 * @param {{ execFileFn?: Function, hydration?: 'sync' | 'background', autoResolveConflict?: boolean, sendMessageAsyncFn?: Function, agentApiExecFileFn?: Function }} [options={}]
 * @returns {Promise<object>}
 */
export async function mergeSessionWithAutoConflictResolutionAsync(canonicalRoot, payload, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || typeof payload.conversationId !== 'string' || !payload.conversationId.trim()) {
    throw new TypeError('CRITICAL: payload must be a non-null plain object with a non-empty conversationId.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.autoResolveConflict !== undefined && typeof options.autoResolveConflict !== 'boolean') {
    throw new TypeError('CRITICAL: options.autoResolveConflict must be a boolean when provided.');
  }
  if (options.sendMessageAsyncFn !== undefined && typeof options.sendMessageAsyncFn !== 'function') {
    throw new TypeError('CRITICAL: options.sendMessageAsyncFn must be a function when provided.');
  }
  if (options.agentApiExecFileFn !== undefined && typeof options.agentApiExecFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.agentApiExecFileFn must be a function when provided.');
  }
  const hydration = options.hydration === undefined ? 'background' : options.hydration;
  if (hydration !== 'sync' && hydration !== 'background') {
    throw new TypeError("CRITICAL: options.hydration must be 'sync' or 'background' when provided.");
  }

  const root = normalizePath(canonicalRoot);
  const convId = payload.conversationId.trim();
  assertSessionGitActionUnlocked(root, convId);

  try {
    return await runScopedGitBoardMutationAsync(root, GIT_UI_ACTIONS.MERGE, payload, {
      ...(options.execFileFn ? { execFileFn: options.execFileFn } : {}),
      hydration
    });
  } catch (err) {
    if (err && err.code === GIT_ERROR_CODES.MERGE_CONFLICT && options.autoResolveConflict !== false) {
      let autoDispatched = false;
      try {
        const baseBranch = (err.details && typeof err.details.baseBranch === 'string' && err.details.baseBranch.trim())
          ? err.details.baseBranch.trim()
          : 'main';
        const dispatchRes = await dispatchMergeConflictResolutionAsync(root, convId, {
          errorMessage: err.message,
          baseBranch,
          source: 'auto_merge',
          onlyIfAutoTriggerable: true,
          ...(options.sendMessageAsyncFn ? { sendMessageAsyncFn: options.sendMessageAsyncFn } : {}),
          ...(options.agentApiExecFileFn ? { execFileFn: options.agentApiExecFileFn } : {})
        });
        autoDispatched = Boolean(dispatchRes && dispatchRes.dispatched === true);
      } catch {
        autoDispatched = false;
      }
      if (autoDispatched) {
        return {
          ...getWorkspaceBoardState(root, { hydration }),
          autoTriggeredConflictResolution: true
        };
      }
    }
    throw err;
  }
}
