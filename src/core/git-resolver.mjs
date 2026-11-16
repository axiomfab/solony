import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';

export const DEFAULT_BASE_BRANCHES = new Set(['main', 'master', 'dev', 'HEAD']);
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
  // Match `git rev-parse` output on Windows (upper-case drive letter) so string comparisons stay stable.
  const start = normalizePath(targetPath).replace(/^([a-z]):/, (_m, drive) => `${drive.toUpperCase()}:`);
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

/**
 * Resolves the active base branch (`main` or `master`) for a Git repository.
 * @param {string} repoPath
 * @returns {string | null}
 */
export function findBaseBranch(repoPath) {
  if (typeof repoPath !== 'string' || !repoPath.trim()) {
    throw new TypeError('CRITICAL: repoPath must be a non-empty string.');
  }
  const normalized = normalizePath(repoPath);
  if (!existsSync(normalized)) {
    throw new Error(`CRITICAL: repoPath does not exist on disk: '${normalized}'.`);
  }
  for (const candidate of ['main', 'master']) {
    try {
      execFileSync('git', ['-C', normalized, 'rev-parse', '--verify', candidate], GIT_EXEC_OPTS);
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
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
  const root = normalizePath(repoPath);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: repoPath does not exist on disk: '${root}'.`);
  }

  try {
    execFileSync(
      'git',
      ['-C', root, 'merge-tree', '--write-tree', '--name-only', baseBranch.trim(), branchName.trim()],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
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
 * Reads Git branch, uncommitted file count, dirty file list, last commit summary, ahead count,
 * unpushed commit count, merge status, and pre-flight 3-way merge conflict state for a worktree.
 * @param {string} worktreePath
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, unpushedCommits: number, isMerged: boolean, hasMergeConflict: boolean, conflictFiles: string[] }}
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
  let dirtyFiles = [];
  let lastCommit = '';
  let aheadCount = 0;
  let unpushedCommits = 0;
  let isMerged = false;
  let hasMergeConflict = false;
  let conflictFiles = [];

  try {
    const currentBranch = execFileSync('git', ['-C', normalizedWorktree, 'branch', '--show-current'], GIT_EXEC_OPTS).trim();
    branch = currentBranch || 'HEAD';
  } catch {
    branch = 'main';
  }

  try {
    const statusOut = execFileSync('git', ['-C', normalizedWorktree, 'status', '--porcelain'], GIT_EXEC_OPTS);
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
          } else {
            const conflictCheck = detectBranchMergeConflict(normalizedWorktree, baseRef, branch);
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
        remoteAheadRaw = execFileSync(
          'git',
          ['-C', normalizedWorktree, 'rev-list', '--count', `refs/remotes/origin/${branch}..HEAD`],
          GIT_EXEC_OPTS
        ).trim();
      } catch {
        try {
          remoteAheadRaw = execFileSync(
            'git',
            ['-C', normalizedWorktree, 'rev-list', '--count', '@{u}..HEAD'],
            GIT_EXEC_OPTS
          ).trim();
        } catch {
          const originUrl = execFileSync(
            'git',
            ['-C', normalizedWorktree, 'config', '--get', 'remote.origin.url'],
            GIT_EXEC_OPTS
          ).trim();
          if (originUrl) {
            remoteAheadRaw = execFileSync(
              'git',
              ['-C', normalizedWorktree, 'rev-list', '--count', 'HEAD'],
              GIT_EXEC_OPTS
            ).trim();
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

function resolveCleanedBranch(sess, storedGit) {
  if (typeof sess.cleanedBranch === 'string' && sess.cleanedBranch.trim()) {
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
 * Resolves live Git metadata for a session across active worktrees, canonical workspaces,
 * and post-merge deleted worktrees.
 * @param {object} sess
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles?: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, unpushedCommits?: number, isMerged: boolean, worktreeCleaned?: boolean, cleanedBranch?: string }}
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

  if (storedGit.worktreeCleaned) {
    const cleanedBranch = resolveCleanedBranch(sess, storedGit);
    if (root && existsSync(join(root, '.git'))) {
      const liveRootGit = getGitMetadata(root);
      const activeBase = (liveRootGit.branch && liveRootGit.branch !== 'HEAD')
        ? liveRootGit.branch
        : (findBaseBranch(root) || 'main');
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

  if (!root || !existsSync(join(root, '.git'))) {
    return {
      branch: storedGit.branch || 'main',
      uncommittedFiles: storedGit.uncommittedFiles || 0,
      dirtyFiles: Array.isArray(storedGit.dirtyFiles) ? storedGit.dirtyFiles : [],
      lastCommit: storedGit.lastCommit || '',
      aheadCount: storedGit.aheadCount || 0,
      isMerged: Boolean(storedGit.isMerged)
    };
  }

  if (!sess.isLinkedWorktree && !storedGit.worktreeCleaned) {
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
    dirtyFiles: sess.isLinkedWorktree ? [] : (Array.isArray(storedGit.dirtyFiles) ? storedGit.dirtyFiles : []),
    lastCommit: storedGit.lastCommit || '',
    aheadCount: mergedInRoot ? 0 : (storedGit.aheadCount || 0),
    isMerged: mergedInRoot,
    hasMergeConflict: mergedInRoot ? false : Boolean(storedGit.hasMergeConflict),
    conflictFiles: mergedInRoot ? [] : (Array.isArray(storedGit.conflictFiles) ? storedGit.conflictFiles : [])
  };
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
 * Creates or reuses an isolated Git worktree and feature branch (`feat/<slug>`) under
 * `<canonicalRoot>/.solony/worktrees/<slug>` for a Roadmap Atomic Project.
 * @param {string} canonicalRoot
 * @param {string} roadmapItemId
 * @param {string} title
 * @returns {{ branchName: string, worktreePath: string, isLinkedWorktree: boolean, git: { branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, isMerged: boolean, hasMergeConflict: boolean, conflictFiles: string[] } }}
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
  const escapedId = cleanId.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const cleanedTitle = title
    .replace(/^(?:\s*\[[^\]]+\]\s*)+/, '')
    .replace(new RegExp(`^${escapedId}:?\\s*`, 'i'), '')
    .replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/i, '')
    .trim();
  const rawSlug = `${cleanId}-${cleanedTitle}`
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
    try {
      execFileSync('git', ['-C', root, 'worktree', 'prune'], GIT_EXEC_OPTS);
    } catch {
      // Non-fatal stale worktree prune error
    }
    execFileSync('git', ['-C', root, 'worktree', 'add', '-B', branchName, worktreePath], GIT_EXEC_OPTS);
    return { branchName, worktreePath, isLinkedWorktree: true, git: getGitMetadata(worktreePath) };
  } catch {
    const fallbackGit = getGitMetadata(root);
    return { branchName: fallbackGit.branch, worktreePath: root, isLinkedWorktree: false, git: fallbackGit };
  }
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

/**
 * Stages and commits all uncommitted changes (`git add -A && git commit -m <msg>`) in a session's
 * linked worktree (or canonical checkout), optionally pushes to `origin`, and updates the session file.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ commitMessage?: string, pushRemote?: boolean }} [options={}]
 * @returns {{ conversationId: string, branch: string, commitMessage: string, lastCommit: string, pushed: boolean, session: object }}
 */
export function commitSessionChanges(canonicalRoot, conversationId, options = {}) {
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

  const liveGitBefore = getGitMetadata(targetDir);
  if ((Number(liveGitBefore.uncommittedFiles) || 0) <= 0) {
    throw new Error(`CRITICAL: Cannot commit changes for session '${convId}' because working tree '${targetDir}' has 0 uncommitted files.`);
  }

  const milestoneId = typeof sessionData.roadmapItemId === 'string' && sessionData.roadmapItemId.trim()
    ? sessionData.roadmapItemId.trim()
    : '';
  const rawTitle = (sessionData.title || sessionData.annotationTitle || sessionData.summary || '')
    .replace(/^(?:\[[^\]]+\]\s*)+/, '')
    .trim();
  const defaultScope = milestoneId ? `feat(${milestoneId.toLowerCase()})` : 'feat';
  const defaultSummary = rawTitle ? `update ${rawTitle}` : 'update deliverables';
  const resolvedMessage = (typeof options.commitMessage === 'string' && options.commitMessage.trim())
    ? options.commitMessage.trim()
    : `${defaultScope}: ${defaultSummary}`;

  try {
    execFileSync('git', ['-C', targetDir, 'add', '-A'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('git', ['-C', targetDir, 'commit', '-m', resolvedMessage], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
  }

  let pushed = false;
  let refreshedGit = getGitMetadata(targetDir);
  if (options.pushRemote) {
    const pushBranch = refreshedGit.branch && refreshedGit.branch !== 'HEAD' ? refreshedGit.branch : 'main';
    try {
      execFileSync('git', ['-C', targetDir, 'push', 'origin', pushBranch], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      pushed = true;
      refreshedGit = getGitMetadata(targetDir);
    } catch (err) {
      const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Committed changes in '${targetDir}', but failed to push '${pushBranch}' to 'origin': ${detail}`);
    }
  }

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
 * Pushes local commits on a session's active branch (including post-prune `main` canonical root)
 * to a configured Git remote (`origin` by default) and refreshes the persisted session Git metadata.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ remote?: string }} [options={}]
 * @returns {{ conversationId: string, branch: string, remote: string, lastCommit: string, pushed: boolean, session: object }}
 */
export function pushSessionBranch(canonicalRoot, conversationId, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.remote !== undefined && (typeof options.remote !== 'string' || !options.remote.trim())) {
    throw new TypeError('CRITICAL: options.remote must be a non-empty string when provided.');
  }
  const { root, convId, sessionFile, sessionData, targetDir, isPruned, cleanedBranch } =
    resolveSessionCheckoutTarget(canonicalRoot, conversationId, options);

  ensureGitExclude(root);

  const liveBefore = getGitMetadata(targetDir);
  const pushBranch = (liveBefore.branch && liveBefore.branch !== 'HEAD')
    ? liveBefore.branch
    : (findBaseBranch(targetDir) || 'main');
  const remoteName = options.remote ? options.remote.trim() : 'origin';

  try {
    execFileSync('git', ['-C', targetDir, 'remote', 'get-url', remoteName], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    const err = new Error(`CRITICAL: Git remote '${remoteName}' is not configured in '${targetDir}'.`);
    err.code = 'GIT_ERROR';
    err.details = { branch: pushBranch, remote: remoteName };
    throw err;
  }

  try {
    execFileSync('git', ['-C', targetDir, 'push', remoteName, pushBranch], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
    const pushErr = new Error(`CRITICAL: Failed to push '${pushBranch}' to '${remoteName}' in '${targetDir}': ${detail}`);
    pushErr.code = 'GIT_ERROR';
    pushErr.details = { branch: pushBranch, remote: remoteName };
    throw pushErr;
  }

  const refreshedGit = getGitMetadata(targetDir);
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

export {
  GIT_ERROR_CODES,
  createGitActionError,
  classifyGitActionError,
  isSolonyMetadataPath,
  listDirtyRepoPaths,
  listBranchModifiedPaths,
  reconcileSolonyRoadmapMergeConflict,
  mergeSessionBranch,
  cleanupSessionWorktree
} from './git-merge.mjs';
