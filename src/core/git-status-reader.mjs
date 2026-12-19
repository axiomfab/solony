import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_BASE_BRANCHES, normalizePath } from './git-resolver.mjs';

/**
 * Read-only Git status probing (branch, dirty files, ahead/merged state, merge-conflict
 * pre-flight) shared by a blocking driver (`execFileSync`, used by mutations and hooks) and a
 * non-blocking driver (`execFile`, used by `/api/state` background hydration).
 *
 * Each probe is written once as a generator that yields `{ args, pipeStderr }` git steps and
 * receives stdout (or a thrown error) back, so both drivers share identical logic.
 */

const ASYNC_GIT_TIMEOUT_MS = 20_000;
const SYNC_GIT_TIMEOUT_MS = 30_000;
const ASYNC_GIT_MAX_BUFFER = 16 * 1024 * 1024;

function buildGitEnv() {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never'
  };
}

/**
 * @typedef {{ args: string[], pipeStderr?: boolean, timeoutMs?: number }} GitStep
 * @typedef {(file: string, args: string[], opts: object, cb: (err: Error|null, stdout: string, stderr: string) => void) => void} ExecFileFn
 */

/**
 * Drives a git-step generator synchronously with `execFileSync`.
 * @param {Generator<GitStep, any, string>} gen
 * @returns {any}
 */
export function runGitStepsSync(gen) {
  let input;
  let error = null;
  for (;;) {
    const step = error ? gen.throw(error) : gen.next(input);
    if (step.done) return step.value;
    error = null;
    try {
      const timeout = (typeof step.value.timeoutMs === 'number' && step.value.timeoutMs > 0)
        ? step.value.timeoutMs
        : SYNC_GIT_TIMEOUT_MS;
      input = execFileSync('git', step.value.args, {
        encoding: 'utf8',
        timeout,
        windowsHide: true,
        stdio: step.value.pipeStderr ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'pipe', 'ignore'],
        env: buildGitEnv()
      });
    } catch (err) {
      error = err || new Error('git failed');
    }
  }
}

/**
 * Runs one git step via a callback-style `execFile`, normalizing failures to the
 * `execFileSync` error shape (`status` = exit code, `stdout` and `stderr` captured).
 * @param {ExecFileFn} runner
 * @param {GitStep} step
 * @returns {Promise<string>}
 */
function execGitStepAsync(runner, step) {
  const timeout = (typeof step.timeoutMs === 'number' && step.timeoutMs > 0)
    ? step.timeoutMs
    : ASYNC_GIT_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    runner('git', step.args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout,
      maxBuffer: ASYNC_GIT_MAX_BUFFER,
      env: buildGitEnv()
    }, (err, stdout, stderr) => {
      if (err) {
        const normalized = err instanceof Error ? err : new Error(String(err));
        normalized.status = typeof normalized.code === 'number' ? normalized.code : (normalized.status ?? null);
        normalized.stdout = (stdout !== undefined && stdout !== '') ? String(stdout) : String(normalized.stdout || '');
        normalized.stderr = (stderr !== undefined && stderr !== '') ? String(stderr) : String(normalized.stderr || '');
        reject(normalized);
        return;
      }
      resolve(String(stdout || ''));
    });
  });
}

/**
 * Drives a git-step generator asynchronously (non-blocking for the Node event loop).
 * @param {Generator<GitStep, any, string>} gen
 * @param {ExecFileFn} runner
 * @returns {Promise<any>}
 */
export async function runGitStepsAsync(gen, runner) {
  let input;
  let error = null;
  for (;;) {
    const step = error ? gen.throw(error) : gen.next(input);
    if (step.done) return step.value;
    error = null;
    try {
      input = await execGitStepAsync(runner, step.value);
    } catch (err) {
      error = err;
    }
  }
}

/**
 * Validates optional `{ execFileFn }` options and returns the async runner function.
 * @param {object} [options={}]
 * @returns {ExecFileFn}
 */
export function resolveExecFileFn(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  return options.execFileFn || execFile;
}

function requireExistingDir(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    throw new TypeError(`CRITICAL: ${label} must be a non-empty string.`);
  }
  const normalized = normalizePath(rawPath);
  if (!existsSync(normalized)) {
    throw new Error(`CRITICAL: ${label} does not exist on disk: '${normalized}'.`);
  }
  return normalized;
}

/**
 * Generator yielding git steps to locate `main` or `master`.
 * @param {string} normalized
 */
export function* findBaseBranchSteps(normalized) {
  for (const candidate of ['main', 'master']) {
    try {
      yield { args: ['-C', normalized, 'rev-parse', '--verify', candidate] };
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function* mergeConflictSteps(root, baseBranch, branchName) {
  try {
    yield { args: ['-C', root, 'merge-tree', '--write-tree', '--name-only', baseBranch, branchName], pipeStderr: true };
    return { hasConflict: false, conflictFiles: [], supported: true };
  } catch (err) {
    if (err && err.status === 1) {
      const stdout = String(err.stdout || '');
      const sections = stdout.split(/\r?\n\r?\n/);
      const headerSection = sections[0] || '';
      const rawLines = headerSection.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const fileLines = (rawLines.length > 0 && /^[0-9a-f]{40,64}$/i.test(rawLines[0]))
        ? rawLines.slice(1)
        : rawLines;
      const conflictSet = new Set(fileLines.map((p) => p.replace(/\\/g, '/')).filter(Boolean));
      if (conflictSet.size === 0) {
        const re = /CONFLICT \([^)]+\): .*? in ([^\r\n]+)/g;
        let m;
        while ((m = re.exec(stdout)) !== null) {
          if (m[1] && m[1].trim()) conflictSet.add(m[1].trim().replace(/\\/g, '/'));
        }
      }
      return {
        hasConflict: true,
        conflictFiles: Array.from(conflictSet),
        supported: true
      };
    }
    return { hasConflict: false, conflictFiles: [], supported: false };
  }
}

/**
 * Generator yielding git steps to collect full worktree/repo metadata.
 * @param {string} normalizedWorktree
 */
export function* gitMetadataSteps(normalizedWorktree) {
  let branch = 'HEAD';
  let uncommittedFiles = 0;
  let dirtyFiles = [];
  let lastCommit = '';
  let aheadCount = 0;
  let unpushedCommits = 0;
  let isMerged = false;
  let hasMergeConflict = false;
  let conflictFiles = [];

  try {
    const currentBranch = String(yield { args: ['-C', normalizedWorktree, 'branch', '--show-current'] }).trim();
    branch = currentBranch || 'HEAD';
  } catch {
    branch = 'main';
  }

  try {
    const statusOut = yield { args: ['-C', normalizedWorktree, 'status', '--porcelain'] };
    const statusLines = statusOut ? statusOut.split(/\r?\n/).filter((line) => line.trim().length > 0) : [];
    uncommittedFiles = statusLines.length;
    dirtyFiles = statusLines.map((line) => {
      const status = line.slice(0, 2).trim() || 'M';
      const filePath = line.slice(3).trim();
      return { status, path: filePath };
    });
  } catch {
    uncommittedFiles = 0;
    dirtyFiles = [];
  }

  try {
    lastCommit = String(yield { args: ['-C', normalizedWorktree, 'log', '-1', '--oneline'] }).trim();
  } catch {
    lastCommit = '';
  }

  if (branch && !DEFAULT_BASE_BRANCHES.has(branch)) {
    const baseRef = yield* findBaseBranchSteps(normalizedWorktree);
    if (baseRef) {
      try {
        const aheadRaw = String(yield { args: ['-C', normalizedWorktree, 'rev-list', '--count', `${baseRef}..HEAD`] }).trim();
        aheadCount = Number(aheadRaw) || 0;

        if (aheadCount === 0) {
          const reflogRaw = String(yield { args: ['-C', normalizedWorktree, 'rev-list', '-g', '--count', `refs/heads/${branch}`] }).trim();
          const mergesOnBase = String(yield { args: ['-C', normalizedWorktree, 'log', baseRef, '--merges', '--ancestry-path', `HEAD..${baseRef}`, '--oneline'] }).trim();
          isMerged = (Number(reflogRaw) || 0) > 1 || Boolean(mergesOnBase);
        } else {
          const cherryOut = String(yield { args: ['-C', normalizedWorktree, 'cherry', baseRef, 'HEAD'] }).trim();
          const cherryLines = cherryOut ? cherryOut.split(/\r?\n/).filter(Boolean) : [];
          if (cherryLines.length > 0 && cherryLines.every((l) => l.startsWith('-'))) {
            isMerged = true;
            aheadCount = 0;
          } else {
            const conflictCheck = yield* mergeConflictSteps(normalizedWorktree, baseRef, branch);
            hasMergeConflict = conflictCheck.hasConflict;
            conflictFiles = conflictCheck.conflictFiles;
          }
        }
      } catch {
        isMerged = false;
      }
    }
  } else if (branch && branch !== 'HEAD') {
    try {
      let remoteAheadRaw = '';
      try {
        remoteAheadRaw = String(yield { args: ['-C', normalizedWorktree, 'rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`] }).trim();
      } catch {
        try {
          remoteAheadRaw = String(yield { args: ['-C', normalizedWorktree, 'rev-list', '--count', '@{u}..HEAD'] }).trim();
        } catch {
          const originUrl = String(yield { args: ['-C', normalizedWorktree, 'config', '--get', 'remote.origin.url'] }).trim();
          if (originUrl) {
            remoteAheadRaw = String(yield { args: ['-C', normalizedWorktree, 'rev-list', '--count', 'HEAD'] }).trim();
          }
        }
      }
      aheadCount = Number(remoteAheadRaw) || 0;
      unpushedCommits = aheadCount;
    } catch {
      aheadCount = 0;
      unpushedCommits = 0;
    }
  }

  return { branch, uncommittedFiles, dirtyFiles, lastCommit, aheadCount, unpushedCommits, isMerged, hasMergeConflict, conflictFiles };
}

/**
 * Resolves the branch name a pruned (merged + cleaned-up) session worktree used to live on.
 * @param {object} sess
 * @param {object|null|undefined} storedGit
 * @returns {string|null}
 */
export function resolveCleanedBranch(sess, storedGit) {
  if (typeof sess?.cleanedBranch === 'string' && sess.cleanedBranch.trim()) {
    return sess.cleanedBranch.trim();
  }
  if (typeof storedGit?.cleanedBranch === 'string' && storedGit.cleanedBranch.trim()) {
    return storedGit.cleanedBranch.trim();
  }
  if (storedGit?.branch && !DEFAULT_BASE_BRANCHES.has(storedGit.branch)) {
    return storedGit.branch;
  }
  return null;
}

/**
 * Generator yielding git steps to resolve live Git state for a Solony session record.
 * @param {object} sess
 */
export function* sessionGitStateSteps(sess) {
  if (sess.isLinkedWorktree && typeof sess.worktreePath === 'string' && sess.worktreePath.trim() && existsSync(sess.worktreePath)) {
    return yield* gitMetadataSteps(requireExistingDir(sess.worktreePath, 'worktreePath'));
  }

  const storedGit = sess.git && typeof sess.git === 'object' ? sess.git : { branch: 'main', uncommittedFiles: 0, lastCommit: '' };
  const root = typeof sess.workspaceRoot === 'string' && sess.workspaceRoot.trim() ? normalizePath(sess.workspaceRoot) : '';

  if (storedGit.worktreeCleaned) {
    const cleanedBranch = resolveCleanedBranch(sess, storedGit);
    if (root && existsSync(join(root, '.git'))) {
      const liveRootGit = yield* gitMetadataSteps(root);
      const activeBase = (liveRootGit.branch && liveRootGit.branch !== 'HEAD')
        ? liveRootGit.branch
        : ((yield* findBaseBranchSteps(root)) || 'main');
      return {
        ...liveRootGit,
        branch: activeBase,
        lastCommit: liveRootGit.lastCommit || storedGit.lastCommit || '',
        isMerged: true,
        hasMergeConflict: false,
        conflictFiles: [],
        worktreeCleaned: true,
        ...(cleanedBranch ? { cleanedBranch } : {})
      };
    }
    const storedAhead = Number(storedGit.aheadCount) || 0;
    const storedUnpushed = Number(storedGit.unpushedCommits ?? storedAhead) || 0;
    return {
      branch: 'main',
      uncommittedFiles: Number(storedGit.uncommittedFiles) || 0,
      dirtyFiles: Array.isArray(storedGit.dirtyFiles) ? storedGit.dirtyFiles : [],
      lastCommit: storedGit.lastCommit || '',
      aheadCount: storedAhead,
      unpushedCommits: storedUnpushed,
      isMerged: true,
      worktreeCleaned: true,
      ...(cleanedBranch ? { cleanedBranch } : {})
    };
  }

  const hasWorktreePath = typeof sess.worktreePath === 'string' && sess.worktreePath.trim().length > 0;
  const missingLinkedWorktree = Boolean(sess.isLinkedWorktree && (!hasWorktreePath || !existsSync(sess.worktreePath)));

  if (!root || !existsSync(join(root, '.git'))) {
    const storedOnBase = DEFAULT_BASE_BRANCHES.has(storedGit.branch || '');
    const cleanedBranch = resolveCleanedBranch(sess, storedGit);
    return {
      branch: storedGit.branch || 'main',
      uncommittedFiles: storedGit.uncommittedFiles || 0,
      dirtyFiles: Array.isArray(storedGit.dirtyFiles) ? storedGit.dirtyFiles : [],
      lastCommit: storedGit.lastCommit || '',
      aheadCount: storedGit.aheadCount || 0,
      isMerged: Boolean(storedGit.isMerged || (missingLinkedWorktree && storedOnBase)),
      ...(missingLinkedWorktree ? { worktreeMissing: true } : {}),
      ...(missingLinkedWorktree && storedOnBase ? { worktreeCleaned: true } : {}),
      ...(missingLinkedWorktree && storedOnBase && cleanedBranch ? { cleanedBranch } : {})
    };
  }

  if (!sess.isLinkedWorktree && !storedGit.worktreeCleaned) {
    const liveRootGit = yield* gitMetadataSteps(root);
    if (!storedGit.branch || storedGit.branch === liveRootGit.branch) {
      return liveRootGit;
    }
  }

  const baseRef = (yield* findBaseBranchSteps(root)) || 'HEAD';
  const shaMatch = String(storedGit.lastCommit || '').match(/^([0-9a-f]{7,40})\b/i);
  const targetRef = shaMatch ? shaMatch[1] : storedGit.branch;
  const storedOnBase = DEFAULT_BASE_BRANCHES.has(storedGit.branch || '');
  let mergedInRoot = Boolean(storedGit.isMerged);
  if (targetRef && !storedOnBase) {
    try {
      yield { args: ['-C', root, 'merge-base', '--is-ancestor', targetRef, baseRef] };
      mergedInRoot = true;
    } catch {
      // not an ancestor
    }
  }

  if (missingLinkedWorktree && (storedOnBase || mergedInRoot)) {
    const liveRootGit = yield* gitMetadataSteps(root);
    const activeBase = (liveRootGit.branch && liveRootGit.branch !== 'HEAD')
      ? liveRootGit.branch
      : (baseRef !== 'HEAD' ? baseRef : 'main');
    const cleanedBranch = !storedOnBase
      ? storedGit.branch
      : resolveCleanedBranch(sess, storedGit);
    return {
      ...liveRootGit,
      branch: activeBase,
      lastCommit: liveRootGit.lastCommit || storedGit.lastCommit || '',
      isMerged: true,
      hasMergeConflict: false,
      conflictFiles: [],
      worktreeCleaned: true,
      worktreeMissing: true,
      ...(cleanedBranch ? { cleanedBranch } : {})
    };
  }

  return {
    branch: storedGit.branch || 'main',
    uncommittedFiles: sess.isLinkedWorktree ? 0 : (storedGit.uncommittedFiles || 0),
    dirtyFiles: sess.isLinkedWorktree ? [] : (Array.isArray(storedGit.dirtyFiles) ? storedGit.dirtyFiles : []),
    lastCommit: storedGit.lastCommit || '',
    aheadCount: mergedInRoot ? 0 : (storedGit.aheadCount || 0),
    isMerged: mergedInRoot,
    hasMergeConflict: mergedInRoot ? false : Boolean(storedGit.hasMergeConflict),
    conflictFiles: mergedInRoot ? [] : (Array.isArray(storedGit.conflictFiles) ? storedGit.conflictFiles : []),
    ...(missingLinkedWorktree ? { worktreeMissing: true } : {})
  };
}

/**
 * Resolves the active base branch (`main` or `master`) for a Git repository.
 * @param {string} repoPath
 * @returns {string | null}
 */
export function findBaseBranch(repoPath) {
  return runGitStepsSync(findBaseBranchSteps(requireExistingDir(repoPath, 'repoPath')));
}

/**
 * Performs zero-touch in-memory 3-way merge conflict detection via `git merge-tree --write-tree --name-only`
 * (Git 2.38+, never modifies working tree or index).
 * @param {string} repoPath
 * @param {string} baseBranch
 * @param {string} branchName
 * @returns {{ hasConflict: boolean, conflictFiles: string[], supported: boolean }}
 */
export function detectBranchMergeConflict(repoPath, baseBranch, branchName) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new TypeError('CRITICAL: repoPath must be a non-empty string.');
  }
  if (typeof baseBranch !== 'string' || !baseBranch.trim()) {
    throw new TypeError('CRITICAL: baseBranch must be a non-empty string.');
  }
  if (typeof branchName !== 'string' || !branchName.trim()) {
    throw new TypeError('CRITICAL: branchName must be a non-empty string.');
  }
  const root = requireExistingDir(repoPath, 'repoPath');
  return runGitStepsSync(mergeConflictSteps(root, baseBranch.trim(), branchName.trim()));
}

/**
 * Reads Git branch, uncommitted file count, dirty file list, last commit summary, ahead count,
 * unpushed commit count, merge status, and pre-flight 3-way merge conflict state for a worktree.
 * Blocks the event loop (`execFileSync`); prefer {@link getGitMetadataAsync} on hot server paths.
 * @param {string} worktreePath
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, unpushedCommits: number, isMerged: boolean, hasMergeConflict: boolean, conflictFiles: string[] }}
 */
export function getGitMetadata(worktreePath) {
  return runGitStepsSync(gitMetadataSteps(requireExistingDir(worktreePath, 'worktreePath')));
}

/**
 * Non-blocking variant of {@link getGitMetadata} (spawns git via async `execFile`).
 * @param {string} worktreePath
 * @param {{ execFileFn?: ExecFileFn }} [options={}]
 * @returns {Promise<ReturnType<typeof getGitMetadata>>}
 */
export async function getGitMetadataAsync(worktreePath, options = {}) {
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(gitMetadataSteps(requireExistingDir(worktreePath, 'worktreePath')), runner);
}

/**
 * Resolves live Git metadata for a session across active worktrees, canonical workspaces,
 * and post-merge deleted worktrees.
 * @param {object} sess
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles?: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, unpushedCommits?: number, isMerged: boolean, worktreeCleaned?: boolean, cleanedBranch?: string }}
 */
export function resolveSessionGitState(sess) {
  if (!sess || typeof sess !== 'object') {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }
  return runGitStepsSync(sessionGitStateSteps(sess));
}

/**
 * Non-blocking variant of {@link resolveSessionGitState} used by background state hydration.
 * @param {object} sess
 * @param {{ execFileFn?: ExecFileFn }} [options={}]
 * @returns {Promise<ReturnType<typeof resolveSessionGitState>>}
 */
export async function resolveSessionGitStateAsync(sess, options = {}) {
  if (!sess || typeof sess !== 'object') {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }
  const runner = resolveExecFileFn(options);
  return runGitStepsAsync(sessionGitStateSteps(sess), runner);
}
