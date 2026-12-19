import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { DEFAULT_BASE_BRANCHES, ensureGitExclude, normalizePath } from './git-resolver.mjs';
import {
  findBaseBranchSteps,
  gitMetadataSteps,
  resolveExecFileFn,
  runGitStepsAsync,
  runGitStepsSync,
  sessionGitStateSteps
} from './git-status-reader.mjs';
import {
  GIT_ERROR_CODES,
  applyStashSteps,
  classifyGitActionError,
  createGitActionError,
  dropStashIfTopSteps,
  getStashTopShaSteps,
  isSolonyMetadataPath,
  listBranchModifiedPaths,
  listBranchModifiedPathsSteps,
  listDirtyRepoPaths,
  listDirtyRepoPathsSteps,
  resetAndCleanUntrackedFromStashSteps,
  runNonFatalPluginSync,
  scheduleNonFatalPluginSync
} from './git-merge-helpers.mjs';

export {
  GIT_ERROR_CODES,
  createGitActionError,
  classifyGitActionError,
  isSolonyMetadataPath,
  listDirtyRepoPaths,
  listBranchModifiedPaths
};

function validateMergeInputs(canonicalRoot, conversationId, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.stashDirtyRoot !== undefined && typeof options.stashDirtyRoot !== 'boolean') {
    throw new TypeError('CRITICAL: options.stashDirtyRoot must be a boolean when provided.');
  }
  if (options.checkoutBaseBranch !== undefined && typeof options.checkoutBaseBranch !== 'boolean') {
    throw new TypeError('CRITICAL: options.checkoutBaseBranch must be a boolean when provided.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'.`);
  }

  const sessionData = readJsonSafe(sessionFile);
  if (!sessionData) {
    throw new Error(`CRITICAL: Session file is corrupted or unreadable: '${sessionFile}'.`);
  }

  return { root, convId, sessionFile, sessionData };
}

function* mergeSessionBranchSteps(canonicalRoot, conversationId, options, { isAsync }) {
  const { root, convId, sessionFile, sessionData } = validateMergeInputs(canonicalRoot, conversationId, options);
  ensureGitExclude(root);

  const liveGit = yield* sessionGitStateSteps(sessionData);
  const branchName = (liveGit.branch || sessionData.git?.branch || '').trim();

  if (!branchName || DEFAULT_BASE_BRANCHES.has(branchName)) {
    throw createGitActionError(
      GIT_ERROR_CODES.NOT_FEATURE_BRANCH,
      `CRITICAL: Cannot merge session '${convId}' because '${branchName || 'HEAD'}' is not a feature branch.`,
      { branchName: branchName || 'HEAD' }
    );
  }
  if ((Number(liveGit.uncommittedFiles) || 0) > 0) {
    throw createGitActionError(
      GIT_ERROR_CODES.DIRTY_WORKER_WORKTREE,
      `CRITICAL: Cannot merge branch '${branchName}' for session '${convId}' because it has ${liveGit.uncommittedFiles} uncommitted file(s). Commit working tree changes first.`,
      { branchName, uncommittedFiles: Number(liveGit.uncommittedFiles) || 0 }
    );
  }
  if (liveGit.isMerged) {
    throw createGitActionError(
      GIT_ERROR_CODES.ALREADY_MERGED,
      `CRITICAL: Branch '${branchName}' for session '${convId}' is already merged.`,
      { branchName }
    );
  }
  if ((Number(liveGit.aheadCount) || 0) <= 0) {
    throw createGitActionError(
      GIT_ERROR_CODES.NO_AHEAD_COMMITS,
      `CRITICAL: Cannot merge branch '${branchName}' for session '${convId}' because it has no new commits ahead of base branch.`,
      { branchName }
    );
  }

  let baseBranch = null;
  if (typeof sessionData.baseBranch === 'string' && sessionData.baseBranch.trim() && sessionData.baseBranch.trim() !== branchName) {
    const recordedBase = sessionData.baseBranch.trim();
    try {
      yield { args: ['-C', root, 'rev-parse', '--verify', `refs/heads/${recordedBase}`], timeoutMs: 20_000 };
      baseBranch = recordedBase;
    } catch {
      baseBranch = null;
    }
  }
  if (!baseBranch) {
    baseBranch = yield* findBaseBranchSteps(root);
  }
  if (!baseBranch) {
    throw createGitActionError(
      GIT_ERROR_CODES.NO_BASE_BRANCH,
      `CRITICAL: Could not locate a base branch ('main' or 'master') in '${root}'.`
    );
  }

  let autoCommittedSolony = false;
  let autoStashed = false;
  let stashPreserved = false;
  let createdStashSha = '';

  function* createStashSteps() {
    const beforeSha = yield* getStashTopShaSteps(root);
    yield {
      args: ['-C', root, 'stash', 'push', '--include-untracked', '-m', `solony-auto-merge:${convId}`],
      pipeStderr: true,
      timeoutMs: 30_000
    };
    const afterSha = yield* getStashTopShaSteps(root);
    if (afterSha && afterSha !== beforeSha) {
      createdStashSha = afterSha;
      autoStashed = true;
    }
  }

  let currentRootBranch = 'main';
  try {
    const branchOut = String(yield { args: ['-C', root, 'branch', '--show-current'], timeoutMs: 20_000 }).trim();
    currentRootBranch = branchOut || 'HEAD';
  } catch {
    currentRootBranch = 'main';
  }

  const isInPlaceSelfBranch = !sessionData.isLinkedWorktree && currentRootBranch === branchName;
  if (currentRootBranch !== baseBranch) {
    if (!options.checkoutBaseBranch && !isInPlaceSelfBranch) {
      throw createGitActionError(
        GIT_ERROR_CODES.WRONG_BASE_BRANCH,
        `CRITICAL: Cannot merge into '${baseBranch}' because canonical root '${root}' is currently checked out on '${currentRootBranch}'.`,
        { baseBranch, currentBranch: currentRootBranch }
      );
    }

    const preSwitchDirty = yield* listDirtyRepoPathsSteps(root);
    if (preSwitchDirty.length > 0 && !options.stashDirtyRoot) {
      throw createGitActionError(
        GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT,
        `CRITICAL: Cannot switch canonical root '${root}' from '${currentRootBranch}' to '${baseBranch}' because it has ${preSwitchDirty.length} uncommitted file(s).`,
        { baseBranch, currentBranch: currentRootBranch, dirtyFiles: preSwitchDirty }
      );
    }
    if (preSwitchDirty.length > 0 && options.stashDirtyRoot) {
      yield* createStashSteps();
    }
    try {
      yield { args: ['-C', root, 'checkout', baseBranch], pipeStderr: true, timeoutMs: 30_000 };
    } catch (err) {
      if (createdStashSha) {
        if (yield* applyStashSteps(root, createdStashSha)) {
          yield* dropStashIfTopSteps(root, createdStashSha);
        }
      }
      const detail = (err?.stderr || err?.stdout || err?.message || 'checkout failed').toString().trim().split(/\r?\n/)[0];
      throw createGitActionError(
        GIT_ERROR_CODES.GIT_ERROR,
        `CRITICAL: Failed to switch canonical root '${root}' to '${baseBranch}': ${detail}`,
        { baseBranch, currentBranch: currentRootBranch }
      );
    }
  }

  let dirtyPaths = yield* listDirtyRepoPathsSteps(root);
  if (dirtyPaths.length > 0) {
    const incomingSet = new Set(yield* listBranchModifiedPathsSteps(root, baseBranch, branchName));
    const overlapping = dirtyPaths.filter((p) => incomingSet.has(p));
    const overlappingUser = overlapping.filter((p) => !isSolonyMetadataPath(p));
    const overlappingSolony = overlapping.filter((p) => isSolonyMetadataPath(p));

    if (overlappingUser.length > 0 && !options.stashDirtyRoot) {
      throw createGitActionError(
        GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT,
        `CRITICAL: Cannot merge '${branchName}' into '${baseBranch}' because canonical root '${root}' has uncommitted changes overlapping incoming branch file(s): ${overlappingUser.join(', ')}.`,
        { baseBranch, branchName, overlappingFiles: overlappingUser, dirtyFiles: dirtyPaths }
      );
    }

    if (overlappingSolony.length > 0 && !options.stashDirtyRoot) {
      const allDirtySolony = dirtyPaths.filter((p) => isSolonyMetadataPath(p));
      if (allDirtySolony.length > 0) {
        yield { args: ['-C', root, 'add', '--', ...allDirtySolony], pipeStderr: true, timeoutMs: 30_000 };
        yield { args: ['-C', root, 'commit', '-m', 'chore(solony): sync workspace metadata before merge'], pipeStderr: true, timeoutMs: 30_000 };
        autoCommittedSolony = true;
        dirtyPaths = yield* listDirtyRepoPathsSteps(root);
      }
    }

    if (dirtyPaths.length > 0) {
      yield* createStashSteps();
    }
  }

  const headBeforeMerge = String(yield { args: ['-C', root, 'rev-parse', 'HEAD'], timeoutMs: 30_000 }).trim();

  try {
    yield {
      args: ['-C', root, 'merge', '--no-ff', '-m', `Merge branch '${branchName}' into ${baseBranch}`, branchName],
      pipeStderr: true,
      timeoutMs: 30_000
    };
  } catch (err) {
    try {
      yield { args: ['-C', root, 'merge', '--abort'], timeoutMs: 30_000 };
    } catch {
      // ignore if no merge state to abort
    }
    yield* resetAndCleanUntrackedFromStashSteps(root, headBeforeMerge, '');
    if (createdStashSha) {
      if (yield* applyStashSteps(root, createdStashSha)) {
        yield* dropStashIfTopSteps(root, createdStashSha);
      }
    }
    const rawOut = `${err?.stderr || ''}\n${err?.stdout || ''}\n${err?.message || ''}`.trim();
    const lines = rawOut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const conflictLines = lines.filter((l) => /CONFLICT/i.test(l));
    const detail = conflictLines.length > 0 ? conflictLines.join('; ') : (lines[0] || 'merge conflict');
    throw createGitActionError(
      GIT_ERROR_CODES.MERGE_CONFLICT,
      `CRITICAL: Merge of '${branchName}' into '${baseBranch}' failed and was aborted: ${detail}`,
      { baseBranch, branchName, conflictLines }
    );
  }

  if (createdStashSha) {
    const applied = yield* applyStashSteps(root, createdStashSha);
    if (applied) {
      yield* dropStashIfTopSteps(root, createdStashSha);
    } else {
      const headAfterMerge = String(yield { args: ['-C', root, 'rev-parse', 'HEAD'], timeoutMs: 30_000 }).trim();
      if (options.stashDirtyRoot) {
        yield* resetAndCleanUntrackedFromStashSteps(root, headAfterMerge, createdStashSha);
        stashPreserved = true;
      } else {
        yield* resetAndCleanUntrackedFromStashSteps(root, headBeforeMerge, createdStashSha);
        if (yield* applyStashSteps(root, createdStashSha)) {
          yield* dropStashIfTopSteps(root, createdStashSha);
        }
        throw createGitActionError(
          GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT,
          `CRITICAL: Merge of '${branchName}' into '${baseBranch}' was rolled back because stashed canonical root changes could not be cleanly re-applied.`,
          { baseBranch, branchName }
        );
      }
    }
  }

  let mergeCommit = '';
  try {
    mergeCommit = String(yield { args: ['-C', root, 'log', '-1', '--oneline'], timeoutMs: 20_000 }).trim();
  } catch {
    mergeCommit = liveGit.lastCommit || '';
  }

  const wtPath = typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim()
    ? normalizePath(sessionData.worktreePath)
    : '';
  const refreshedGit = (sessionData.isLinkedWorktree && wtPath && existsSync(wtPath))
    ? (yield* gitMetadataSteps(wtPath))
    : { ...liveGit, aheadCount: 0, isMerged: true, uncommittedFiles: 0, dirtyFiles: [], hasMergeConflict: false, conflictFiles: [] };

  const updatedSession = {
    ...sessionData,
    git: {
      ...refreshedGit,
      branch: branchName,
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 0,
      isMerged: true,
      hasMergeConflict: false,
      conflictFiles: []
    },
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);
  if (isAsync) {
    scheduleNonFatalPluginSync(root);
  } else {
    runNonFatalPluginSync(root);
  }

  return {
    conversationId: convId,
    branch: branchName,
    baseBranch,
    merged: true,
    mergeCommit,
    autoStashed,
    stashPreserved,
    autoCommittedSolony,
    session: updatedSession
  };
}

/**
 * Merges a session's feature branch into the canonical repository's base branch (`main` / `master`).
 * Resilient to unrelated uncommitted files (auto-stash & pop), Solony metadata changes, and provides
 * explicit recovery options (`stashDirtyRoot`, `checkoutBaseBranch`) plus fail-fast rollback on conflicts.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ stashDirtyRoot?: boolean, checkoutBaseBranch?: boolean }} [options={}]
 * @returns {{ conversationId: string, branch: string, baseBranch: string, merged: boolean, mergeCommit: string, autoStashed: boolean, stashPreserved: boolean, autoCommittedSolony: boolean, session: object }}
 */
export function mergeSessionBranch(canonicalRoot, conversationId, options = {}) {
  return runGitStepsSync(mergeSessionBranchSteps(canonicalRoot, conversationId, options, { isAsync: false }));
}

/**
 * Non-blocking variant of {@link mergeSessionBranch} executing git subprocesses via async `execFile`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ stashDirtyRoot?: boolean, checkoutBaseBranch?: boolean, execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof mergeSessionBranch>>}
 */
export async function mergeSessionBranchAsync(canonicalRoot, conversationId, options = {}) {
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(mergeSessionBranchSteps(canonicalRoot, conversationId, options, { isAsync: true }), runner);
}

function validateCleanupInputs(canonicalRoot, conversationId, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-array object.');
  }
  if (options.deleteBranch !== undefined && typeof options.deleteBranch !== 'boolean') {
    throw new TypeError('CRITICAL: options.deleteBranch must be a boolean when provided.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const convId = conversationId.trim();
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (!existsSync(sessionFile)) {
    throw new Error(`CRITICAL: Session file not found: '${sessionFile}'.`);
  }

  const sessionData = readJsonSafe(sessionFile, null);
  if (!sessionData || typeof sessionData !== 'object') {
    throw new Error(`CRITICAL: Session file is corrupted or unreadable: '${sessionFile}'.`);
  }

  return { root, convId, sessionFile, sessionData };
}

function* cleanupSessionWorktreeSteps(canonicalRoot, conversationId, options, { isAsync }) {
  const { root, convId, sessionFile, sessionData } = validateCleanupInputs(canonicalRoot, conversationId, options);
  const liveGit = yield* sessionGitStateSteps(sessionData);

  const wtPath = typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim()
    ? normalizePath(sessionData.worktreePath)
    : '';
  const worktreeAlreadyGone = Boolean(
    liveGit.worktreeMissing ||
    liveGit.worktreeCleaned ||
    (sessionData.isLinkedWorktree && (!wtPath || !existsSync(wtPath)))
  );

  if (!worktreeAlreadyGone && (Number(liveGit.uncommittedFiles) || 0) > 0) {
    throw new Error(`CRITICAL: Cannot clean up worktree for session '${convId}' because it has ${liveGit.uncommittedFiles} uncommitted file(s).`);
  }
  if (!liveGit.isMerged) {
    throw new Error(`CRITICAL: Cannot clean up worktree for session '${convId}' because branch '${liveGit.branch}' is not merged.`);
  }

  let worktreeRemoved = false;

  if (wtPath && wtPath.toLowerCase() !== root.toLowerCase()) {
    if (existsSync(wtPath)) {
      try {
        yield { args: ['-C', root, 'worktree', 'remove', wtPath], timeoutMs: 30_000 };
        worktreeRemoved = true;
      } catch {
        rmSync(wtPath, { recursive: true, force: true });
        try {
          yield { args: ['-C', root, 'worktree', 'prune'], timeoutMs: 30_000 };
        } catch {
          // ignore prune failure if not a git repo
        }
        worktreeRemoved = !existsSync(wtPath);
      }
    } else {
      try {
        yield { args: ['-C', root, 'worktree', 'prune'], timeoutMs: 30_000 };
      } catch {
        // ignore
      }
      worktreeRemoved = true;
    }
  }

  const shouldDeleteBranch = options.deleteBranch !== false;
  const inferredWtSlugMatch = wtPath ? wtPath.match(/\/\.solony\/worktrees\/([^/]+)\/?$/i) : null;
  const inferredWtBranch = inferredWtSlugMatch && inferredWtSlugMatch[1] ? `feat/${inferredWtSlugMatch[1]}` : '';
  const candidateBranch = liveGit.cleanedBranch || sessionData.cleanedBranch || liveGit.branch || sessionData.git?.branch || 'main';
  const branchName = (DEFAULT_BASE_BRANCHES.has(candidateBranch) && inferredWtBranch)
    ? inferredWtBranch
    : candidateBranch;
  let branchDeleted = false;

  if (shouldDeleteBranch && branchName && !DEFAULT_BASE_BRANCHES.has(branchName)) {
    try {
      const currentRootBranch = String(yield { args: ['-C', root, 'branch', '--show-current'], timeoutMs: 20_000 }).trim();
      if (currentRootBranch !== branchName) {
        yield { args: ['-C', root, 'show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], timeoutMs: 20_000 };
        yield { args: ['-C', root, 'branch', '-d', branchName], timeoutMs: 30_000 };
        branchDeleted = true;
      }
    } catch {
      branchDeleted = false;
    }
  }

  const baseBranch = (yield* findBaseBranchSteps(root)) || 'main';
  const rootGit = existsSync(join(root, '.git')) ? (yield* gitMetadataSteps(root)) : null;
  const resolvedBranch = (rootGit && rootGit.branch && rootGit.branch !== 'HEAD') ? rootGit.branch : baseBranch;
  const cleanedBranch = branchName;

  const updatedSession = {
    ...sessionData,
    isLinkedWorktree: false,
    worktreePath: null,
    ...(wtPath ? { cleanedWorktreePath: wtPath } : {}),
    cleanedBranch,
    worktreePrunedNoticePending: true,
    git: {
      ...(rootGit || liveGit),
      branch: resolvedBranch,
      cleanedBranch,
      lastCommit: (rootGit && rootGit.lastCommit) || liveGit.lastCommit || '',
      uncommittedFiles: Number(rootGit?.uncommittedFiles) || 0,
      dirtyFiles: Array.isArray(rootGit?.dirtyFiles) ? rootGit.dirtyFiles : [],
      aheadCount: Number(rootGit?.aheadCount) || 0,
      unpushedCommits: Number(rootGit?.unpushedCommits ?? rootGit?.aheadCount) || 0,
      isMerged: true,
      hasMergeConflict: false,
      conflictFiles: [],
      worktreeCleaned: true
    },
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);
  if (isAsync) {
    scheduleNonFatalPluginSync(root);
  } else {
    runNonFatalPluginSync(root);
  }

  return {
    conversationId: convId,
    branch: resolvedBranch,
    cleanedBranch,
    worktreeRemoved,
    branchDeleted,
    session: updatedSession
  };
}

/**
 * Prunes/deletes a session's linked Git worktree and merged feature branch once the branch
 * is merged and the working tree is clean.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ deleteBranch?: boolean }} [options={}]
 * @returns {{ conversationId: string, branch: string, cleanedBranch: string, worktreeRemoved: boolean, branchDeleted: boolean, session: object }}
 */
export function cleanupSessionWorktree(canonicalRoot, conversationId, options = {}) {
  return runGitStepsSync(cleanupSessionWorktreeSteps(canonicalRoot, conversationId, options, { isAsync: false }));
}

/**
 * Non-blocking variant of {@link cleanupSessionWorktree} executing git subprocesses via async `execFile`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ deleteBranch?: boolean, execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof cleanupSessionWorktree>>}
 */
export async function cleanupSessionWorktreeAsync(canonicalRoot, conversationId, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-array object.');
  }
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(cleanupSessionWorktreeSteps(canonicalRoot, conversationId, options, { isAsync: true }), runner);
}

function validateReturnToBaseInputs(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.baseBranch !== undefined && options.baseBranch !== null && typeof options.baseBranch !== 'string') {
    throw new TypeError('CRITICAL: options.baseBranch must be a string or null when provided.');
  }
  if (options.strict !== undefined && typeof options.strict !== 'boolean') {
    throw new TypeError('CRITICAL: options.strict must be a boolean when provided.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  return root;
}

function* returnCheckoutToBaseBranchSteps(canonicalRoot, options) {
  const root = validateReturnToBaseInputs(canonicalRoot, options);
  if (!existsSync(join(root, '.git'))) {
    return { switched: false, reason: 'not_git_repo', previousBranch: null, currentBranch: null, baseBranch: null };
  }

  let baseBranch = null;
  if (typeof options.baseBranch === 'string' && options.baseBranch.trim()) {
    const candidate = options.baseBranch.trim();
    try {
      yield { args: ['-C', root, 'rev-parse', '--verify', `refs/heads/${candidate}`], timeoutMs: 20_000 };
      baseBranch = candidate;
    } catch {
      baseBranch = null;
    }
  }
  if (!baseBranch) {
    baseBranch = yield* findBaseBranchSteps(root);
  }
  if (!baseBranch) {
    return { switched: false, reason: 'no_base_branch', previousBranch: null, currentBranch: null, baseBranch: null };
  }

  let currentBranch = '';
  try {
    currentBranch = String(yield { args: ['-C', root, 'branch', '--show-current'], timeoutMs: 20_000 }).trim();
  } catch {
    currentBranch = '';
  }

  if (!currentBranch || currentBranch === 'HEAD') {
    return { switched: false, reason: 'detached_head', previousBranch: currentBranch || 'HEAD', currentBranch: currentBranch || 'HEAD', baseBranch };
  }
  if (currentBranch === baseBranch || DEFAULT_BASE_BRANCHES.has(currentBranch)) {
    return { switched: false, reason: 'already_on_base', previousBranch: currentBranch, currentBranch, baseBranch };
  }

  const dirtyPaths = yield* listDirtyRepoPathsSteps(root);
  if (dirtyPaths.length > 0) {
    if (options.strict === true) {
      throw createGitActionError(
        GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT,
        `CRITICAL: Cannot switch canonical root '${root}' from '${currentBranch}' back to '${baseBranch}' because it has ${dirtyPaths.length} uncommitted file(s).`,
        { baseBranch, currentBranch, dirtyFiles: dirtyPaths }
      );
    }
    return { switched: false, reason: 'dirty_worktree', previousBranch: currentBranch, currentBranch, baseBranch, dirtyFiles: dirtyPaths };
  }

  try {
    yield { args: ['-C', root, 'checkout', baseBranch], pipeStderr: true, timeoutMs: 30_000 };
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'checkout failed').toString().trim().split(/\r?\n/)[0];
    throw createGitActionError(
      GIT_ERROR_CODES.GIT_ERROR,
      `CRITICAL: Failed to switch canonical root '${root}' from '${currentBranch}' back to '${baseBranch}': ${detail}`,
      { baseBranch, currentBranch }
    );
  }

  return { switched: true, reason: 'switched', previousBranch: currentBranch, currentBranch: baseBranch, baseBranch };
}

/**
 * Safely switches the canonical repository checkout from a feature branch back to its base branch
 * (`options.baseBranch`, or auto-detected `main`/`master`) when the working tree is clean.
 * Leaves dirty working trees untouched unless `options.strict === true` (which throws `DIRTY_CANONICAL_ROOT`).
 * @param {string} canonicalRoot
 * @param {{ baseBranch?: string|null, strict?: boolean }} [options={}]
 * @returns {{ switched: boolean, reason: string, previousBranch: string|null, currentBranch: string|null, baseBranch: string|null, dirtyFiles?: string[] }}
 */
export function returnCheckoutToBaseBranch(canonicalRoot, options = {}) {
  return runGitStepsSync(returnCheckoutToBaseBranchSteps(canonicalRoot, options));
}

/**
 * Non-blocking variant of {@link returnCheckoutToBaseBranch} executing git subprocesses via async `execFile`.
 * @param {string} canonicalRoot
 * @param {{ baseBranch?: string|null, strict?: boolean, execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof returnCheckoutToBaseBranch>>}
 */
export async function returnCheckoutToBaseBranchAsync(canonicalRoot, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(returnCheckoutToBaseBranchSteps(canonicalRoot, options), runner);
}
