import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Normalizes a filesystem path to forward slashes for cross-platform consistency.
 * @param {string} targetPath
 * @returns {string}
 */
export function normalizePath(targetPath) {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new TypeError('CRITICAL: targetPath must be a non-empty string.');
  }
  return resolve(targetPath.trim()).replace(/\\/g, '/');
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

  try {
    const commonDirRaw = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'rev-parse', '--path-format=absolute', '--git-common-dir'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();

    const topLevelRaw = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'rev-parse', '--path-format=absolute', '--show-toplevel'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();

    const commonDir = normalizePath(commonDirRaw);
    const topLevel = normalizePath(topLevelRaw);
    const canonicalRoot = commonDir.endsWith('/.git')
      ? dirname(commonDir).replace(/\\/g, '/')
      : topLevel;
    const isLinkedWorktree = canonicalRoot.toLowerCase() !== topLevel.toLowerCase();

    return {
      canonicalRoot,
      worktreePath: topLevel,
      isLinkedWorktree,
      isGitRepo: true
    };
  } catch {
    return {
      canonicalRoot: normalizedWorktree,
      worktreePath: normalizedWorktree,
      isLinkedWorktree: false,
      isGitRepo: false
    };
  }
}

/**
 * Reads Git branch, uncommitted file count, and last commit summary for a worktree.
 * @param {string} worktreePath
 * @returns {{ branch: string, uncommittedFiles: number, lastCommit: string }}
 */
export function getGitMetadata(worktreePath) {
  if (typeof worktreePath !== 'string' || !worktreePath.trim()) {
    throw new TypeError('CRITICAL: worktreePath must be a non-empty string.');
  }
  const normalizedWorktree = normalizePath(worktreePath);
  if (!existsSync(normalizedWorktree)) {
    throw new Error(`CRITICAL: worktreePath does not exist on disk: '${normalizedWorktree}'.`);
  }

  let branch = 'HEAD';
  let uncommittedFiles = 0;
  let lastCommit = '';

  try {
    const currentBranch = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'branch', '--show-current'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    branch = currentBranch || 'HEAD';
  } catch {
    branch = 'main';
  }

  try {
    const statusOut = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'status', '--porcelain'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
    uncommittedFiles = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0;
  } catch {
    uncommittedFiles = 0;
  }

  try {
    lastCommit = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'log', '-1', '--oneline'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
    ).trim();
  } catch {
    lastCommit = '';
  }

  return {
    branch,
    uncommittedFiles,
    lastCommit
  };
}

/**
 * Ensures `.solony/sessions/` is listed in `<canonicalRoot>/.git/info/exclude` if `.git` exists.
 * @param {string} canonicalRoot
 * @returns {boolean} True if exclude file was updated or already had entry, false if no .git dir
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
  if (!existsSync(gitDir)) {
    return false;
  }

  const infoDir = join(gitDir, 'info');
  mkdirSync(infoDir, { recursive: true });
  const excludeFile = join(infoDir, 'exclude');
  const requiredRules = ['.solony/sessions/', '.solony/worktrees/'];

  let existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = requiredRules.filter((r) => !lines.has(r));
  if (missing.length === 0) {
    return true;
  }

  const prefix = existing && !existing.endsWith('\n') ? '\n' : '';
  writeFileSync(excludeFile, `${existing}${prefix}${missing.join('\n')}\n`, 'utf8');
  return true;
}

/**
 * Creates or reuses an isolated Git worktree and feature branch (`feat/<slug>`) under
 * `<canonicalRoot>/.solony/worktrees/<slug>` for a Roadmap Atomic Project.
 * @param {string} canonicalRoot
 * @param {string} roadmapItemId
 * @param {string} title
 * @returns {{ branchName: string, worktreePath: string, isLinkedWorktree: boolean, git: { branch: string, uncommittedFiles: number, lastCommit: string } }}
 */
export function ensureRoadmapWorktree(canonicalRoot, roadmapItemId, title) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof roadmapItemId !== 'string' || !roadmapItemId.trim()) {
    throw new TypeError('CRITICAL: roadmapItemId must be a non-empty string.');
  }
  if (typeof title !== 'string') {
    throw new TypeError('CRITICAL: title must be a string.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const cleanId = roadmapItemId.trim();
  const rawSlug = `${cleanId}-${title}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/g, '') || cleanId.toLowerCase();

  const branchName = `feat/${rawSlug}`;
  const worktreePath = normalizePath(join(root, '.solony', 'worktrees', rawSlug));

  ensureGitExclude(root);

  if (existsSync(join(worktreePath, '.git'))) {
    return {
      branchName,
      worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(worktreePath)
    };
  }

  try {
    execFileSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    mkdirSync(dirname(worktreePath), { recursive: true });
    execFileSync('git', ['-C', root, 'worktree', 'add', '-B', branchName, worktreePath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    });
    return {
      branchName,
      worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(worktreePath)
    };
  } catch {
    const fallbackGit = getGitMetadata(root);
    return {
      branchName: fallbackGit.branch,
      worktreePath: root,
      isLinkedWorktree: false,
      git: fallbackGit
    };
  }
}
