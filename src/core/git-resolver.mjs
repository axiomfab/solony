import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);
const GIT_EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };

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
      GIT_EXEC_OPTS
    ).trim();
    const topLevelRaw = execFileSync(
      'git',
      ['-C', normalizedWorktree, 'rev-parse', '--path-format=absolute', '--show-toplevel'],
      GIT_EXEC_OPTS
    ).trim();

    const commonDir = normalizePath(commonDirRaw);
    const topLevel = normalizePath(topLevelRaw);
    const canonicalRoot = commonDir.endsWith('/.git') ? dirname(commonDir).replace(/\\/g, '/') : topLevel;
    const isLinkedWorktree = canonicalRoot.toLowerCase() !== topLevel.toLowerCase();

    return { canonicalRoot, worktreePath: topLevel, isLinkedWorktree, isGitRepo: true };
  } catch {
    return { canonicalRoot: normalizedWorktree, worktreePath: normalizedWorktree, isLinkedWorktree: false, isGitRepo: false };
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
  const start = normalizePath(targetPath);
  if (!existsSync(start)) {
    throw new Error(`CRITICAL: targetPath does not exist on disk: '${start}'.`);
  }

  let dir = start;
  while (true) {
    const dotGit = join(dir, '.git');
    if (existsSync(dotGit)) {
      if (statSync(dotGit).isDirectory()) {
        return { canonicalRoot: dir, worktreePath: dir, isLinkedWorktree: false, isGitRepo: true };
      }
      const gitdirMatch = readFileSync(dotGit, 'utf8').match(/^gitdir:\s*(.+?)\s*$/m);
      if (gitdirMatch) {
        const gitdir = normalizePath(isAbsolute(gitdirMatch[1]) ? gitdirMatch[1] : join(dir, gitdirMatch[1]));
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

function findBaseBranch(repoPath) {
  for (const candidate of ['main', 'master']) {
    try {
      execFileSync('git', ['-C', repoPath, 'rev-parse', '--verify', candidate], GIT_EXEC_OPTS);
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

/**
 * Reads Git branch, uncommitted file count, last commit summary, ahead count, and merge status for a worktree.
 * @param {string} worktreePath
 * @returns {{ branch: string, uncommittedFiles: number, lastCommit: string, aheadCount: number, isMerged: boolean }}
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
  let aheadCount = 0;
  let isMerged = false;

  try {
    const currentBranch = execFileSync('git', ['-C', normalizedWorktree, 'branch', '--show-current'], GIT_EXEC_OPTS).trim();
    branch = currentBranch || 'HEAD';
  } catch {
    branch = 'main';
  }

  try {
    const statusOut = execFileSync('git', ['-C', normalizedWorktree, 'status', '--porcelain'], GIT_EXEC_OPTS).trim();
    uncommittedFiles = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0;
  } catch {
    uncommittedFiles = 0;
  }

  try {
    lastCommit = execFileSync('git', ['-C', normalizedWorktree, 'log', '-1', '--oneline'], GIT_EXEC_OPTS).trim();
  } catch {
    lastCommit = '';
  }

  if (branch && !DEFAULT_BASE_BRANCHES.has(branch)) {
    const baseRef = findBaseBranch(normalizedWorktree);
    if (baseRef) {
      try {
        const aheadRaw = execFileSync('git', ['-C', normalizedWorktree, 'rev-list', '--count', `${baseRef}..HEAD`], GIT_EXEC_OPTS).trim();
        aheadCount = Number(aheadRaw) || 0;

        if (aheadCount === 0) {
          const reflogRaw = execFileSync('git', ['-C', normalizedWorktree, 'rev-list', '-g', '--count', `refs/heads/${branch}`], GIT_EXEC_OPTS).trim();
          const mergesOnBase = execFileSync('git', ['-C', normalizedWorktree, 'log', baseRef, '--merges', '--ancestry-path', `HEAD..${baseRef}`, '--oneline'], GIT_EXEC_OPTS).trim();
          isMerged = (Number(reflogRaw) || 0) > 1 || Boolean(mergesOnBase);
        } else {
          const cherryOut = execFileSync('git', ['-C', normalizedWorktree, 'cherry', baseRef, 'HEAD'], GIT_EXEC_OPTS).trim();
          const cherryLines = cherryOut ? cherryOut.split(/\r?\n/).filter(Boolean) : [];
          if (cherryLines.length > 0 && cherryLines.every((l) => l.startsWith('-'))) {
            isMerged = true;
            aheadCount = 0;
          }
        }
      } catch {
        isMerged = false;
      }
    }
  }

  return { branch, uncommittedFiles, lastCommit, aheadCount, isMerged };
}

/**
 * Resolves live Git metadata for a session across active worktrees, canonical workspaces,
 * and post-merge deleted worktrees.
 * @param {object} sess
 * @returns {{ branch: string, uncommittedFiles: number, lastCommit: string, aheadCount: number, isMerged: boolean }}
 */
export function resolveSessionGitState(sess) {
  if (!sess || typeof sess !== 'object') {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }

  if (sess.isLinkedWorktree && typeof sess.worktreePath === 'string' && sess.worktreePath.trim() && existsSync(sess.worktreePath)) {
    return getGitMetadata(sess.worktreePath);
  }

  const storedGit = sess.git && typeof sess.git === 'object' ? sess.git : { branch: 'main', uncommittedFiles: 0, lastCommit: '' };
  const root = typeof sess.workspaceRoot === 'string' && sess.workspaceRoot.trim() ? normalizePath(sess.workspaceRoot) : '';

  if (!root || !existsSync(join(root, '.git'))) {
    return {
      branch: storedGit.branch || 'main',
      uncommittedFiles: storedGit.uncommittedFiles || 0,
      lastCommit: storedGit.lastCommit || '',
      aheadCount: storedGit.aheadCount || 0,
      isMerged: Boolean(storedGit.isMerged)
    };
  }

  if (!sess.isLinkedWorktree) {
    const liveRootGit = getGitMetadata(root);
    if (!storedGit.branch || storedGit.branch === liveRootGit.branch) {
      return liveRootGit;
    }
  }

  const baseRef = findBaseBranch(root) || 'HEAD';
  const shaMatch = String(storedGit.lastCommit || '').match(/^([0-9a-f]{7,40})\b/i);
  const targetRef = shaMatch ? shaMatch[1] : storedGit.branch;
  let mergedInRoot = Boolean(storedGit.isMerged);
  if (targetRef && !DEFAULT_BASE_BRANCHES.has(storedGit.branch || '')) {
    try {
      execFileSync('git', ['-C', root, 'merge-base', '--is-ancestor', targetRef, baseRef], GIT_EXEC_OPTS);
      mergedInRoot = true;
    } catch {
      // not an ancestor
    }
  }

  return {
    branch: storedGit.branch || 'main',
    uncommittedFiles: sess.isLinkedWorktree ? 0 : (storedGit.uncommittedFiles || 0),
    lastCommit: storedGit.lastCommit || '',
    aheadCount: mergedInRoot ? 0 : (storedGit.aheadCount || 0),
    isMerged: mergedInRoot
  };
}

/**
 * Ensures `.solony/sessions/` is listed in `<canonicalRoot>/.git/info/exclude` if `.git` exists.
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
  const requiredRules = ['.solony/sessions/', '.solony/worktrees/'];

  const existing = existsSync(excludeFile) ? readFileSync(excludeFile, 'utf8') : '';
  const lines = new Set(existing.split(/\r?\n/).map((line) => line.trim()));
  const missing = requiredRules.filter((r) => !lines.has(r));
  if (missing.length === 0) return true;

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
 * @returns {{ branchName: string, worktreePath: string, isLinkedWorktree: boolean, git: { branch: string, uncommittedFiles: number, lastCommit: string, aheadCount: number, isMerged: boolean } }}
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
    return { branchName, worktreePath, isLinkedWorktree: true, git: getGitMetadata(worktreePath) };
  }

  try {
    execFileSync('git', ['-C', root, 'rev-parse', '--verify', 'HEAD'], GIT_EXEC_OPTS);
    mkdirSync(dirname(worktreePath), { recursive: true });
    execFileSync('git', ['-C', root, 'worktree', 'add', '-B', branchName, worktreePath], GIT_EXEC_OPTS);
    return { branchName, worktreePath, isLinkedWorktree: true, git: getGitMetadata(worktreePath) };
  } catch {
    const fallbackGit = getGitMetadata(root);
    return { branchName: fallbackGit.branch, worktreePath: root, isLinkedWorktree: false, git: fallbackGit };
  }
}
