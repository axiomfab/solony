import {
  cleanupSessionWorktreeAsync,
  commitSessionChangesAsync,
  mergeSessionBranchAsync,
  normalizePath,
  pushSessionBranchAsync
} from './git-resolver.mjs';
import { getWorkspaceBoardState } from './portfolio-aggregator.mjs';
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
