import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import {
  findBaseBranch,
  findBaseBranchSteps,
  getGitMetadata,
  gitMetadataSteps,
  resolveCleanedBranch,
  resolveExecFileFn,
  runGitStepsAsync,
  runGitStepsSync
} from './git-status-reader.mjs';

// Read-only status probes live in git-status-reader.mjs (shared sync/async drivers);
// re-exported here so existing `git-resolver.mjs` importers keep working.
export {
  findBaseBranch,
  detectBranchMergeConflict,
  getGitMetadata,
  getGitMetadataAsync,
  resolveSessionGitState,
  resolveSessionGitStateAsync
} from './git-status-reader.mjs';

export const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);
const GIT_EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
const WINDOWS_DRIVE_PATH_RE = /^[A-Za-z]:[\\/]/;

/**
 * Normalizes a filesystem path to forward slashes for cross-platform consistency.
 * Handles Windows drive-letter paths cleanly even when executed on POSIX platforms.
 * @param {string} targetPath
 * @returns {string}
 */
export function normalizePath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new TypeError('CRITICAL: targetPath must be a non-empty string.');
  }
  const trimmed = targetPath.trim();
  const resolved = WINDOWS_DRIVE_PATH_RE.test(trimmed) ? win32.resolve(trimmed) : resolve(trimmed);
  return resolved.replace(/\\/g, '/');
}

/**
 * Resolves an existing path to its canonical real path (expanding Windows 8.3 short names
 * and POSIX symlinks) with forward slashes and an upper-case Windows drive letter.
 * Falls back to `normalizePath(targetPath)` when the path does not exist on disk.
 * @param {string} targetPath
 * @returns {string}
 */
export function resolveRealPath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new TypeError('CRITICAL: targetPath must be a non-empty string.');
  }
  const normalized = normalizePath(targetPath);
  let resolved = normalized;
  try {
    resolved = typeof realpathSync.native === 'function'
      ? realpathSync.native(normalized)
      : realpathSync(normalized);
  } catch {
    resolved = normalized;
  }
  return normalizePath(resolved).replace(/^([a-z]):/, (_m, drive) => `${drive.toUpperCase()}:`);
}

/**
 * Resolves the canonical repository root and worktree status for a given path.
 * Uses `git rev-parse --path-format=absolute --git-common-dir` to resolve linked worktrees.
 * @param {string} worktreePath
 * @returns {{ canonicalRoot: string, worktreePath: string, isLinkedWorktree: boolean, isGitRepo: boolean }}
 */
export function resolveCanonicalRoot(worktreePath) {
  if (typeof worktreePath !== 'string' || !worktreePath.trim()) {
    throw new TypeError('CRITICAL: worktreePath must be a non-empty string.');
  }
  const normalizedWorktree = normalizePath(worktreePath);
  if (!existsSync(normalizedWorktree)) {
    throw new Error(`CRITICAL: worktreePath does not exist on disk: '${normalizedWorktree}'.`);
  }
  const realWorktree = resolveRealPath(normalizedWorktree);

  try {
    const commonDirRaw = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      GIT_EXEC_OPTS
    ).trim();
    const topLevelRaw = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'rev-parse', '--path-format=absolute', '--show-toplevel'],
      GIT_EXEC_OPTS
    ).trim();

    const commonDir = resolveRealPath(commonDirRaw);
    const topLevel = resolveRealPath(topLevelRaw);
    const canonicalRoot = commonDir.endsWith('/.git') ? dirname(commonDir).replace(/\\/g, '/') : topLevel;
    const isLinkedWorktree = canonicalRoot.toLowerCase() !== topLevel.toLowerCase();

    return { canonicalRoot, worktreePath: topLevel, isLinkedWorktree, isGitRepo: true };
  } catch {
    return { canonicalRoot: realWorktree, worktreePath: realWorktree, isLinkedWorktree: false, isGitRepo: false };
  }
}

/**
 * Resolves the canonical repository root using only filesystem reads (no `git` subprocess).
 * Walks up from `targetPath` to the nearest `.git` entry:
 * - `.git` directory → regular checkout (canonical root = that directory's parent).
 * - `.git` file with `gitdir: <root>/.git/worktrees/<name>` → linked worktree.
 * Falls back to {@link resolveCanonicalRoot} for layouts it cannot parse (e.g. submodules)
 * or when no `.git` entry exists.
 * Designed for short-lived hook processes where every spawned `git` costs ~30-80ms on Windows.
 * @param {string} targetPath
 * @returns {{ canonicalRoot: string, worktreePath: string, isLinkedWorktree: boolean, isGitRepo: boolean }}
 */
export function resolveCanonicalRootFast(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new TypeError('CRITICAL: targetPath must be a non-empty string.');
  }
  const normalizedTarget = normalizePath(targetPath).replace(/^([a-z]):/, (_m, drive) => `${drive.toUpperCase()}:`);
  if (!existsSync(normalizedTarget)) {
    throw new Error(`CRITICAL: targetPath does not exist on disk: '${normalizedTarget}'.`);
  }
  // Match `git rev-parse` output on Windows (expanded 8.3 short paths & upper-case drive letter)
  // and POSIX (resolved symlinks) so string comparisons stay stable across callers.
  const start = resolveRealPath(normalizedTarget);

  let dir = start;
  while (true) {
    const dotGit = join(dir, '.git');
    if (existsSync(dotGit)) {
      if (statSync(dotGit).isDirectory()) {
        return { canonicalRoot: dir, worktreePath: dir, isLinkedWorktree: false, isGitRepo: true };
      }
      const gitdirMatch = readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
      if (gitdirMatch) {
        const rawGitdir = normalizePath(isAbsolute(gitdirMatch[1]) ? gitdirMatch[1] : join(dir, gitdirMatch[1]));
        const gitdir = existsSync(rawGitdir) ? resolveRealPath(rawGitdir) : rawGitdir;
        const wtMatch = gitdir.match(/^(.+)\/\.git\/worktrees\/[^/]+$/);
        if (wtMatch && existsSync(wtMatch[1])) {
          return { canonicalRoot: wtMatch[1], worktreePath: dir, isLinkedWorktree: true, isGitRepo: true };
        }
      }
      return resolveCanonicalRoot(start);
    }
    const parent = dirname(dir).replace(/\\/g, '/');
    if (parent === dir) break;
    dir = parent;
  }
  return resolveCanonicalRoot(start);
}

/**
 * Reads the currently checked-out branch name from `.git/HEAD` without spawning a `git` subprocess.
 * Returns `null` when `HEAD` is detached, missing, or unreadable.
 * @param {string} repoPath
 * @returns {string | null}
 */
export function readCurrentBranchFast(repoPath) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new TypeError('CRITICAL: repoPath must be a non-empty string.');
  }
  const root = normalizePath(repoPath);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: repoPath does not exist: '${root}'.`);
  }
  const dotGit = join(root, '.git');
  if (!existsSync(dotGit)) return null;

  let headPath = null;
  try {
    if (statSync(dotGit).isDirectory()) {
      headPath = join(dotGit, 'HEAD');
    } else {
      const gitdirMatch = readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
      if (gitdirMatch) {
        const rawGitdir = normalizePath(isAbsolute(gitdirMatch[1]) ? gitdirMatch[1] : join(root, gitdirMatch[1]));
        headPath = join(rawGitdir, 'HEAD');
      }
    }
  } catch {
    return null;
  }
  if (!headPath || !existsSync(headPath)) return null;

  try {
    const headRaw = readFileSync(headPath, 'utf8').trim();
    const prefix = 'ref: refs/heads/';
    if (headRaw.startsWith(prefix)) {
      const branch = headRaw.slice(prefix.length).trim();
      return branch || null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Ensures runtime-generated `.solony/` files are listed in `<canonicalRoot>/.git/info/exclude` if `.git` exists.
 * @param {string} canonicalRoot
 * @returns {boolean}
 */
export function ensureGitExclude(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const gitDir = join(root, '.git');
  if (!existsSync(gitDir)) return false;

  const infoDir = join(gitDir, 'info');
  mkdirSync(infoDir, { recursive: true });
  const excludeFile = join(infoDir, 'exclude');
  const requiredRules = ['.solony/sessions/', '.solony/worktrees/', '.solony/board-order.json', '.solony/issues.json'];

  const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = requiredRules.filter((r) => !lines.has(r));
  if (missing.length === 0) return true;

  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  writeFileAtomic(excludeFile, `${existing}${prefix}${missing.join('\n')}\n`);
  return true;
}

/**
 * Removes an empty, half-initialized worktree directory (lacking a `.git` entry) left behind by
 * an interrupted or failed `git worktree add`, leaving populated directories and valid worktrees untouched.
 * @param {string} worktreePath
 * @returns {boolean} `true` when an empty broken directory was removed; `false` otherwise.
 */
export function cleanupBrokenWorktreeDir(worktreePath) {
  if (typeof worktreePath !== 'string' || !worktreePath.trim()) {
    throw new TypeError('CRITICAL: worktreePath must be a non-empty string.');
  }
  const normalized = normalizePath(worktreePath);
  if (!existsSync(normalized) || existsSync(join(normalized, '.git'))) {
    return false;
  }
  let st;
  try {
    st = statSync(normalized);
  } catch {
    return false;
  }
  if (!st.isDirectory()) {
    return false;
  }
  let entries;
  try {
    entries = readdirSync(normalized);
  } catch {
    return false;
  }
  if (entries.length > 0) {
    return false;
  }
  try {
    rmdirSync(normalized);
    return true;
  } catch {
    return false;
  }
}

function resolveWorktreeTarget(canonicalRoot, worktreeKey, title) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof worktreeKey !== 'string' || !worktreeKey.trim()) {
    throw new TypeError('CRITICAL: worktreeKey must be a non-empty string.');
  }
  if (typeof title !== 'string') {
    throw new TypeError('CRITICAL: title must be a string.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cleanKey = worktreeKey.trim();
  const escapedKey = cleanKey.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const cleanedTitle = title
    .replace(/^(?:\s*\[[^\]]+\]\s*)+/, '')
    .replace(new RegExp(`^${escapedKey}:?\\s*`, 'i'), '')
    .replace(/(?:\s*\[(?:(?:#|GH-|issue-)?\d+|[A-Z][A-Z0-9]+-[1-9]\d*)\])+\s*$/i, '')
    .trim();
  const rawSlug = `${cleanKey}-${cleanedTitle}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '') || cleanKey.toLowerCase();

  const branchName = `feat/${rawSlug}`;
  const worktreePath = normalizePath(join(root, '.solony', 'worktrees', rawSlug));
  return { root, branchName, worktreePath };
}

function* ensureWorktreeSteps(root, branchName, worktreePath) {
  ensureGitExclude(root);

  if (existsSync(join(worktreePath, '.git'))) {
    const git = yield* gitMetadataSteps(worktreePath);
    return { branchName, worktreePath, isLinkedWorktree: true, git };
  }

  try {
    yield { args: ['-C', root, 'rev-parse', '--verify', 'HEAD'], timeoutMs: 20_000 };
    cleanupBrokenWorktreeDir(worktreePath);
    mkdirSync(dirname(worktreePath), { recursive: true });
    try {
      yield { args: ['-C', root, 'worktree', 'prune'], timeoutMs: 20_000 };
    } catch {
      // Non-fatal stale worktree prune error
    }
    yield { args: ['-C', root, 'worktree', 'add', '-B', branchName, worktreePath], pipeStderr: true, timeoutMs: 60_000 };
    const git = yield* gitMetadataSteps(worktreePath);
    return { branchName, worktreePath, isLinkedWorktree: true, git };
  } catch {
    cleanupBrokenWorktreeDir(worktreePath);
    const fallbackGit = yield* gitMetadataSteps(root);
    return { branchName: fallbackGit.branch, worktreePath: root, isLinkedWorktree: false, git: fallbackGit };
  }
}

/**
 * Creates or reuses an isolated Git worktree and feature branch (`feat/<slug>`) under
 * `<canonicalRoot>/.solony/worktrees/<slug>` for an Atomic Project.
 * @param {string} canonicalRoot
 * @param {string} worktreeKey
 * @param {string} title
 * @returns {{ branchName: string, worktreePath: string, isLinkedWorktree: boolean, git: { branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, isMerged: boolean, hasMergeConflict: boolean, conflictFiles: string[] } }}
 */
export function ensureWorktree(canonicalRoot, worktreeKey, title) {
  const { root, branchName, worktreePath } = resolveWorktreeTarget(canonicalRoot, worktreeKey, title);
  return runGitStepsSync(ensureWorktreeSteps(root, branchName, worktreePath));
}

/**
 * Non-blocking variant of {@link ensureWorktree} executing git subprocesses via async `execFile`
 * so sidecar HTTP handlers remain responsive during worktree provisioning.
 * @param {string} canonicalRoot
 * @param {string} worktreeKey
 * @param {string} title
 * @param {{ execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof ensureWorktree>>}
 */
export async function ensureWorktreeAsync(canonicalRoot, worktreeKey, title, options = {}) {
  const runner = resolveExecFileFn(options);
  const { root, branchName, worktreePath } = resolveWorktreeTarget(canonicalRoot, worktreeKey, title);
  return runGitStepsAsync(ensureWorktreeSteps(root, branchName, worktreePath), runner);
}

function resolveSessionCheckoutTarget(canonicalRoot, conversationId, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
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

  const isPruned = Boolean(sessionData.git?.worktreeCleaned);
  const rawTargetDir = (!isPruned && sessionData.isLinkedWorktree && typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : root;
  const targetDir = normalizePath(rawTargetDir);
  if (!existsSync(targetDir)) {
    throw new Error(`CRITICAL: Target checkout directory does not exist: '${targetDir}'.`);
  }

  const cleanedBranch = resolveCleanedBranch(sessionData, sessionData.git);
  return { root, convId, sessionFile, sessionData, targetDir, isPruned, cleanedBranch };
}

function preservePrunedGitState(refreshedGit, isPruned, cleanedBranch) {
  if (!isPruned) {
    return refreshedGit;
  }
  return {
    ...refreshedGit,
    isMerged: true,
    hasMergeConflict: false,
    conflictFiles: [],
    worktreeCleaned: true,
    ...(cleanedBranch ? { cleanedBranch } : {})
  };
}

function* commitSessionChangesSteps(canonicalRoot, conversationId, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.commitMessage !== undefined && typeof options.commitMessage !== 'string') {
    throw new TypeError('CRITICAL: options.commitMessage must be a string when provided.');
  }
  if (options.pushRemote !== undefined && typeof options.pushRemote !== 'boolean') {
    throw new TypeError('CRITICAL: options.pushRemote must be a boolean when provided.');
  }
  const { root, convId, sessionFile, sessionData, targetDir, isPruned, cleanedBranch } =
    resolveSessionCheckoutTarget(canonicalRoot, conversationId, options);

  ensureGitExclude(root);

  let uncommittedBefore = 0;
  try {
    const statusOut = String(yield { args: ['-C', targetDir, 'status', '--porcelain'], timeoutMs: 30_000 });
    uncommittedBefore = statusOut ? statusOut.split(/\r?\n/).filter((line) => line.trim().length > 0).length : 0;
  } catch {
    uncommittedBefore = 0;
  }
  if (uncommittedBefore <= 0) {
    throw new Error(`CRITICAL: Cannot commit changes for session '${convId}' because working tree '${targetDir}' has 0 uncommitted files.`);
  }

  const rawTitle = (sessionData.title || sessionData.annotationTitle || sessionData.summary || '')
    .replace(/^(?:\[[^\]]+\]\s*)+/, '')
    .trim();
  const defaultSummary = rawTitle ? `update ${rawTitle}` : 'update deliverables';
  const resolvedMessage = (typeof options.commitMessage === 'string' && options.commitMessage.trim())
    ? options.commitMessage.trim()
    : `feat: ${defaultSummary}`;

  try {
    yield { args: ['-C', targetDir, 'add', '-A'], pipeStderr: true, timeoutMs: 30_000 };
    yield { args: ['-C', targetDir, 'commit', '-m', resolvedMessage], pipeStderr: true, timeoutMs: 30_000 };
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
  }

  let pushed = false;
  if (options.pushRemote) {
    let currentBranch = '';
    try {
      currentBranch = String(yield { args: ['-C', targetDir, 'branch', '--show-current'], timeoutMs: 20_000 }).trim();
    } catch {
      currentBranch = '';
    }
    const pushBranch = currentBranch && currentBranch !== 'HEAD' ? currentBranch : 'main';
    try {
      yield { args: ['-C', targetDir, 'push', 'origin', pushBranch], pipeStderr: true, timeoutMs: 30_000 };
      pushed = true;
    } catch (err) {
      const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Committed changes in '${targetDir}', but failed to push '${pushBranch}' to 'origin': ${detail}`);
    }
  }

  const refreshedGit = yield* gitMetadataSteps(targetDir);
  const nextGit = preservePrunedGitState(refreshedGit, isPruned, cleanedBranch);
  const updatedSession = {
    ...sessionData,
    git: nextGit,
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);

  return {
    conversationId: convId,
    branch: nextGit.branch,
    commitMessage: resolvedMessage,
    lastCommit: nextGit.lastCommit,
    pushed,
    session: updatedSession
  };
}

/**
 * Stages and commits all uncommitted changes (`git add -A && git commit -m <msg>`) in a session's
 * linked worktree (or canonical checkout), optionally pushes to `origin`, and updates the session file.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ commitMessage?: string, pushRemote?: boolean }} [options={}]
 * @returns {{ conversationId: string, branch: string, commitMessage: string, lastCommit: string, pushed: boolean, session: object }}
 */
export function commitSessionChanges(canonicalRoot, conversationId, options = {}) {
  return runGitStepsSync(commitSessionChangesSteps(canonicalRoot, conversationId, options));
}

/**
 * Non-blocking variant of {@link commitSessionChanges} executing git subprocesses via async `execFile`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ commitMessage?: string, pushRemote?: boolean, execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof commitSessionChanges>>}
 */
export async function commitSessionChangesAsync(canonicalRoot, conversationId, options = {}) {
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(commitSessionChangesSteps(canonicalRoot, conversationId, options), runner);
}

function* pushSessionBranchSteps(canonicalRoot, conversationId, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.remote !== undefined && (typeof options.remote !== 'string' || !options.remote.trim())) {
    throw new TypeError('CRITICAL: options.remote must be a non-empty string when provided.');
  }
  const { root, convId, sessionFile, sessionData, targetDir, isPruned, cleanedBranch } =
    resolveSessionCheckoutTarget(canonicalRoot, conversationId, options);

  ensureGitExclude(root);

  let currentBranch = '';
  try {
    currentBranch = String(yield { args: ['-C', targetDir, 'branch', '--show-current'], timeoutMs: 20_000 }).trim();
  } catch {
    currentBranch = '';
  }
  const pushBranch = (currentBranch && currentBranch !== 'HEAD')
    ? currentBranch
    : ((yield* findBaseBranchSteps(targetDir)) || 'main');
  const remoteName = options.remote ? options.remote.trim() : 'origin';

  try {
    yield { args: ['-C', targetDir, 'remote', 'get-url', remoteName], pipeStderr: true, timeoutMs: 20_000 };
  } catch {
    const err = new Error(`CRITICAL: Git remote '${remoteName}' is not configured in '${targetDir}'.`);
    err.code = 'GIT_ERROR';
    err.details = { branch: pushBranch, remote: remoteName };
    throw err;
  }

  try {
    yield { args: ['-C', targetDir, 'push', remoteName, pushBranch], pipeStderr: true, timeoutMs: 30_000 };
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
    const pushErr = new Error(`CRITICAL: Failed to push '${pushBranch}' to '${remoteName}' in '${targetDir}': ${detail}`);
    pushErr.code = 'GIT_ERROR';
    pushErr.details = { branch: pushBranch, remote: remoteName };
    throw pushErr;
  }

  const refreshedGit = yield* gitMetadataSteps(targetDir);
  const nextGit = preservePrunedGitState(refreshedGit, isPruned, cleanedBranch);
  const updatedSession = {
    ...sessionData,
    git: nextGit,
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);

  return {
    conversationId: convId,
    branch: nextGit.branch,
    remote: remoteName,
    lastCommit: nextGit.lastCommit,
    pushed: true,
    session: updatedSession
  };
}

/**
 * Pushes local commits on a session's active branch (including post-prune `main` canonical root)
 * to a configured Git remote (`origin` by default) and refreshes the persisted session Git metadata.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ remote?: string }} [options={}]
 * @returns {{ conversationId: string, branch: string, remote: string, lastCommit: string, pushed: boolean, session: object }}
 */
export function pushSessionBranch(canonicalRoot, conversationId, options = {}) {
  return runGitStepsSync(pushSessionBranchSteps(canonicalRoot, conversationId, options));
}

/**
 * Non-blocking variant of {@link pushSessionBranch} executing git subprocesses via async `execFile`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ remote?: string, execFileFn?: Function }} [options={}]
 * @returns {Promise<ReturnType<typeof pushSessionBranch>>}
 */
export async function pushSessionBranchAsync(canonicalRoot, conversationId, options = {}) {
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(pushSessionBranchSteps(canonicalRoot, conversationId, options), runner);
}

export {
  GIT_ERROR_CODES,
  createGitActionError,
  classifyGitActionError,
  isSolonyMetadataPath,
  listDirtyRepoPaths,
  listBranchModifiedPaths,
  mergeSessionBranch,
  mergeSessionBranchAsync,
  cleanupSessionWorktree,
  cleanupSessionWorktreeAsync,
  returnCheckoutToBaseBranch,
  returnCheckoutToBaseBranchAsync
} from './git-merge.mjs';
