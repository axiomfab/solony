import { execFile, execFileSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { runGitStepsSync } from './git-status-reader.mjs';

/**
 * Structured error codes for Solony Git operations.
 */
export const GIT_ERROR_CODES = Object.freeze({
  MERGE_CONFLICT: 'MERGE_CONFLICT',
  RESOLVING_MERGE_CONFLICT: 'RESOLVING_MERGE_CONFLICT',
  DIRTY_CANONICAL_ROOT: 'DIRTY_CANONICAL_ROOT',
  DIRTY_WORKER_WORKTREE: 'DIRTY_WORKER_WORKTREE',
  WRONG_BASE_BRANCH: 'WRONG_BASE_BRANCH',
  ALREADY_MERGED: 'ALREADY_MERGED',
  NO_AHEAD_COMMITS: 'NO_AHEAD_COMMITS',
  NOT_FEATURE_BRANCH: 'NOT_FEATURE_BRANCH',
  NO_BASE_BRANCH: 'NO_BASE_BRANCH',
  GIT_ERROR: 'GIT_ERROR'
});

const VALID_GIT_ERROR_CODE_SET = new Set(Object.values(GIT_ERROR_CODES));

/**
 * Creates an Error instance tagged with a structured `GIT_ERROR_CODES` code and metadata.
 * @param {string} code
 * @param {string} message
 * @param {object} [details={}]
 * @returns {Error}
 */
export function createGitActionError(code, message, details = {}) {
  if (typeof code !== 'string' || !VALID_GIT_ERROR_CODE_SET.has(code)) {
    throw new TypeError(`CRITICAL: code must be a valid GIT_ERROR_CODES value (received '${code}').`);
  }
  if (typeof message !== 'string' || !message.trim()) {
    throw new TypeError('CRITICAL: message must be a non-empty string.');
  }
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw new TypeError('CRITICAL: details must be a non-null plain object.');
  }
  const err = new Error(message);
  err.code = code;
  err.details = { ...details };
  return err;
}

/**
 * Classifies a raw Error, JSON response string, or error object into a structured Git error descriptor.
 * @param {string | object | Error} errorInput
 * @returns {{ code: string, message: string, overlappingFiles: string[], baseBranch: string | null, currentBranch: string | null }}
 */
export function classifyGitActionError(errorInput) {
  if (
    errorInput === null ||
    errorInput === undefined ||
    Array.isArray(errorInput) ||
    (typeof errorInput !== 'string' && typeof errorInput !== 'object')
  ) {
    throw new TypeError('CRITICAL: errorInput must be a non-empty string or Error/object.');
  }
  if (typeof errorInput === 'string' && !errorInput.trim()) {
    throw new TypeError('CRITICAL: errorInput must be a non-empty string or Error/object.');
  }

  let rawMessage = '';
  let explicitCode = '';
  let overlappingFiles = [];
  let baseBranch = null;
  let currentBranch = null;

  if (typeof errorInput === 'string') {
    const trimmed = errorInput.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          rawMessage = String(parsed.error || parsed.message || trimmed).trim();
          explicitCode = typeof parsed.errorCode === 'string' ? parsed.errorCode.trim() : (typeof parsed.code === 'string' ? parsed.code.trim() : '');
          if (Array.isArray(parsed.overlappingFiles)) overlappingFiles = parsed.overlappingFiles.filter((f) => typeof f === 'string');
          if (typeof parsed.baseBranch === 'string' && parsed.baseBranch.trim()) baseBranch = parsed.baseBranch.trim();
          if (typeof parsed.currentBranch === 'string' && parsed.currentBranch.trim()) currentBranch = parsed.currentBranch.trim();
        } else {
          rawMessage = trimmed;
        }
      } catch {
        rawMessage = trimmed;
      }
    } else {
      rawMessage = trimmed;
    }
  } else {
    const details = errorInput.details && typeof errorInput.details === 'object' ? errorInput.details : {};
    rawMessage = String(errorInput.error || errorInput.message || '').trim();
    if (!rawMessage) {
      throw new TypeError('CRITICAL: errorInput must include a non-empty error or message.');
    }
    explicitCode = typeof errorInput.errorCode === 'string'
      ? errorInput.errorCode.trim()
      : (typeof errorInput.code === 'string' ? errorInput.code.trim() : '');
    const rawOverlap = Array.isArray(errorInput.overlappingFiles) ? errorInput.overlappingFiles : details.overlappingFiles;
    if (Array.isArray(rawOverlap)) overlappingFiles = rawOverlap.filter((f) => typeof f === 'string');
    const rawBase = errorInput.baseBranch || details.baseBranch;
    if (typeof rawBase === 'string' && rawBase.trim()) baseBranch = rawBase.trim();
    const rawCurrent = errorInput.currentBranch || details.currentBranch;
    if (typeof rawCurrent === 'string' && rawCurrent.trim()) currentBranch = rawCurrent.trim();
  }

  const message = rawMessage.replace(/^CRITICAL:\s*/i, '').trim();
  let code = VALID_GIT_ERROR_CODE_SET.has(explicitCode) ? explicitCode : '';

  if (!code) {
    if (/CONFLICT|merge conflict|Automatic merge failed|Merge of .* failed and was aborted/i.test(message)) {
      code = GIT_ERROR_CODES.MERGE_CONFLICT;
    } else if (/canonical root .* has (?:\d+ )?uncommitted|overlapping incoming branch file|stashed canonical root changes/i.test(message)) {
      code = GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT;
    } else if (/Cannot merge branch .* because it has \d+ uncommitted file|Commit working tree changes first/i.test(message)) {
      code = GIT_ERROR_CODES.DIRTY_WORKER_WORKTREE;
    } else if (/canonical root .* is currently checked out on/i.test(message)) {
      code = GIT_ERROR_CODES.WRONG_BASE_BRANCH;
    } else if (/already merged/i.test(message)) {
      code = GIT_ERROR_CODES.ALREADY_MERGED;
    } else if (/no new commits ahead/i.test(message)) {
      code = GIT_ERROR_CODES.NO_AHEAD_COMMITS;
    } else if (/is not a feature branch/i.test(message)) {
      code = GIT_ERROR_CODES.NOT_FEATURE_BRANCH;
    } else if (/Could not locate a base branch/i.test(message)) {
      code = GIT_ERROR_CODES.NO_BASE_BRANCH;
    } else {
      code = GIT_ERROR_CODES.GIT_ERROR;
    }
  }

  if (!baseBranch) {
    const baseMatch = message.match(/Cannot merge into '([^']+)'/i);
    if (baseMatch) baseBranch = baseMatch[1];
  }
  if (!currentBranch) {
    const curMatch = message.match(/currently checked out on '([^']+)'/i);
    if (curMatch) currentBranch = curMatch[1];
  }

  return {
    code,
    message,
    overlappingFiles,
    baseBranch,
    currentBranch
  };
}

/**
 * Returns true if a repo-relative path belongs to Solony workspace metadata (`.solony/*`),
 * excluding runtime worktrees and session files.
 * @param {string} relPath
 * @returns {boolean}
 */
export function isSolonyMetadataPath(relPath) {
  if (typeof relPath !== 'string' || !relPath.trim()) {
    throw new TypeError('CRITICAL: relPath must be a non-empty string.');
  }
  const norm = relPath.trim().replace(/\\/g, '/').replace(/^(?:\.\/)+/, '').replace(/^\/+/, '');
  if (!norm) {
    throw new TypeError('CRITICAL: relPath must be a non-empty string.');
  }
  return norm.startsWith('.solony/') &&
    !norm.startsWith('.solony/worktrees/') &&
    !norm.startsWith('.solony/sessions/');
}

/**
 * Step generator listing all dirty repo-relative paths via `git status --porcelain=v1 -z -uall`.
 * @param {string} root
 */
export function* listDirtyRepoPathsSteps(root) {
  const raw = yield { args: ['-C', root, 'status', '--porcelain=v1', '-z', '-uall'], pipeStderr: true, timeoutMs: 30_000 };
  if (!raw) return [];

  const tokens = raw.split('\0');
  const paths = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (!entry) continue;
    const xy = entry.slice(0, 2);
    const filePath = entry.slice(3).replace(/\\/g, '/');
    if (filePath) paths.add(filePath);
    if (xy[0] === 'R' || xy[0] === 'C' || xy[1] === 'R' || xy[1] === 'C') {
      i += 1;
      const origPath = tokens[i] ? tokens[i].replace(/\\/g, '/') : '';
      if (origPath) paths.add(origPath);
    }
  }
  return Array.from(paths);
}

/**
 * Lists all dirty (modified, staged, deleted, renamed, or untracked) repo-relative paths via `git status --porcelain=v1 -z -uall`.
 * @param {string} repoPath
 * @returns {string[]}
 */
export function listDirtyRepoPaths(repoPath) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new TypeError('CRITICAL: repoPath must be a non-empty string.');
  }
  const root = normalizePath(repoPath);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: repoPath does not exist on disk: '${root}'.`);
  }
  return runGitStepsSync(listDirtyRepoPathsSteps(root));
}

/**
 * Step generator listing repo-relative paths modified on `branchName` relative to `baseBranch`.
 * @param {string} root
 * @param {string} baseBranch
 * @param {string} branchName
 */
export function* listBranchModifiedPathsSteps(root, baseBranch, branchName) {
  const raw = yield {
    args: ['-C', root, 'diff', '--name-only', '-z', `${baseBranch.trim()}...${branchName.trim()}`],
    pipeStderr: true,
    timeoutMs: 30_000
  };
  if (!raw) return [];
  return Array.from(new Set(raw.split('\0').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean)));
}

/**
 * Lists repo-relative file paths modified on `branchName` relative to its merge base with `baseBranch`.
 * @param {string} repoPath
 * @param {string} baseBranch
 * @param {string} branchName
 * @returns {string[]}
 */
export function listBranchModifiedPaths(repoPath, baseBranch, branchName) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new TypeError('CRITICAL: repoPath must be a non-empty string.');
  }
  if (typeof baseBranch !== 'string' || !baseBranch.trim()) {
    throw new TypeError('CRITICAL: baseBranch must be a non-empty string.');
  }
  if (typeof branchName !== 'string' || !branchName.trim()) {
    throw new TypeError('CRITICAL: branchName must be a non-empty string.');
  }
  const root = normalizePath(repoPath);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: repoPath does not exist on disk: '${root}'.`);
  }
  return runGitStepsSync(listBranchModifiedPathsSteps(root, baseBranch, branchName));
}

/**
 * Step generator returning the SHA of `refs/stash` or empty string.
 * @param {string} repoPath
 */
export function* getStashTopShaSteps(repoPath) {
  try {
    return String(yield { args: ['-C', repoPath, 'rev-parse', '--verify', '--quiet', 'refs/stash'], timeoutMs: 30_000 }).trim();
  } catch {
    return '';
  }
}

function* getStashUntrackedPathsSteps(repoPath, stashSha) {
  if (!stashSha) return [];
  try {
    yield { args: ['-C', repoPath, 'rev-parse', '--verify', '--quiet', `${stashSha}^3`], timeoutMs: 30_000 };
    const out = yield { args: ['-C', repoPath, 'ls-tree', '-r', '--name-only', '-z', `${stashSha}^3`], pipeStderr: true, timeoutMs: 30_000 };
    return out ? out.split('\0').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function* isFileInCommitSteps(repoPath, commitSha, relPath) {
  try {
    yield { args: ['-C', repoPath, 'cat-file', '-e', `${commitSha}:${relPath}`], timeoutMs: 30_000 };
    return true;
  } catch {
    return false;
  }
}

/**
 * Step generator applying a stash SHA (trying `--index` first).
 * @param {string} repoPath
 * @param {string} stashSha
 */
export function* applyStashSteps(repoPath, stashSha) {
  try {
    yield { args: ['-C', repoPath, 'stash', 'apply', '--index', stashSha], pipeStderr: true, timeoutMs: 30_000 };
    return true;
  } catch {
    try {
      yield { args: ['-C', repoPath, 'stash', 'apply', stashSha], pipeStderr: true, timeoutMs: 30_000 };
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Step generator dropping `stash@{0}` when it matches `stashSha`.
 * @param {string} repoPath
 * @param {string} stashSha
 */
export function* dropStashIfTopSteps(repoPath, stashSha) {
  if (!stashSha) return;
  if ((yield* getStashTopShaSteps(repoPath)) === stashSha) {
    try {
      yield { args: ['-C', repoPath, 'stash', 'drop', 'stash@{0}'], pipeStderr: true, timeoutMs: 30_000 };
    } catch {
      // ignore if already dropped
    }
  }
}

/**
 * Step generator resetting repo to `targetSha` and removing untracked files introduced by a stash apply.
 * @param {string} repoPath
 * @param {string} targetSha
 * @param {string} stashSha
 */
export function* resetAndCleanUntrackedFromStashSteps(repoPath, targetSha, stashSha) {
  const untrackedInStash = yield* getStashUntrackedPathsSteps(repoPath, stashSha);
  yield { args: ['-C', repoPath, 'reset', '--hard', targetSha], pipeStderr: true, timeoutMs: 30_000 };
  for (const rel of untrackedInStash) {
    if (!(yield* isFileInCommitSteps(repoPath, targetSha, rel))) {
      const full = join(repoPath, rel);
      if (existsSync(full)) {
        rmSync(full, { recursive: true, force: true });
      }
    }
  }
}

function resolveSolonySyncScript(root) {
  const pkgFile = join(root, 'package.json');
  if (!existsSync(pkgFile)) return '';
  const pkg = readJsonSafe(pkgFile, {});
  if (pkg?.name !== 'solony') return '';
  const syncScript = join(root, 'scripts', 'sync-plugin.mjs');
  return existsSync(syncScript) ? syncScript : '';
}

/**
 * Synchronously runs `scripts/sync-plugin.mjs` when inside the `solony` repo (non-fatal).
 * @param {string} root
 * @returns {void}
 */
export function runNonFatalPluginSync(root) {
  try {
    const syncScript = resolveSolonySyncScript(root);
    if (syncScript) {
      execFileSync(process.execPath, [syncScript], { cwd: root, timeout: 15_000, windowsHide: true, stdio: 'ignore' });
    }
  } catch {
    // Non-fatal background sync
  }
}

/**
 * Schedules `scripts/sync-plugin.mjs` asynchronously off the critical HTTP response path.
 * @param {string} root
 * @returns {void}
 */
export function scheduleNonFatalPluginSync(root) {
  try {
    const syncScript = resolveSolonySyncScript(root);
    if (!syncScript) return;
    const timer = setTimeout(() => {
      try {
        execFile(process.execPath, [syncScript], { cwd: root, timeout: 15_000, windowsHide: true }, () => {
          // Non-fatal background sync
        });
      } catch {
        // Non-fatal background sync
      }
    }, 100);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
  } catch {
    // Non-fatal background sync
  }
}
