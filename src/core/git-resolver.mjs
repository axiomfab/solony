import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';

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
 * Reads Git branch, uncommitted file count, dirty file list, last commit summary, ahead count, and merge status for a worktree.
 * @param {string} worktreePath
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, isMerged: boolean }}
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
  let isMerged = false;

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
          }
        }
      } catch {
        isMerged = false;
      }
    }
  }

  return { branch, uncommittedFiles, dirtyFiles, lastCommit, aheadCount, isMerged };
}

/**
 * Resolves live Git metadata for a session across active worktrees, canonical workspaces,
 * and post-merge deleted worktrees.
 * @param {object} sess
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles?: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, isMerged: boolean, worktreeCleaned?: boolean, cleanedBranch?: string }}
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
    const cleanedBranch = (typeof sess.cleanedBranch === 'string' && sess.cleanedBranch.trim())
      ? sess.cleanedBranch.trim()
      : ((typeof storedGit.cleanedBranch === 'string' && storedGit.cleanedBranch.trim())
        ? storedGit.cleanedBranch.trim()
        : (!DEFAULT_BASE_BRANCHES.has(storedGit.branch || '') ? storedGit.branch : null));
    const activeBase = (root && existsSync(join(root, '.git')) && findBaseBranch(root)) || 'main';
    return {
      branch: activeBase,
      uncommittedFiles: 0,
      dirtyFiles: [],
      lastCommit: storedGit.lastCommit || '',
      aheadCount: 0,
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
  writeFileAtomic(excludeFile, `${existing}${prefix}${missing.join('\n')}\n`);
  return true;
}

/**
 * Creates or reuses an isolated Git worktree and feature branch (`feat/<slug>`) under
 * `<canonicalRoot>/.solony/worktrees/<slug>` for a Roadmap Atomic Project.
 * @param {string} canonicalRoot
 * @param {string} roadmapItemId
 * @param {string} title
 * @returns {{ branchName: string, worktreePath: string, isLinkedWorktree: boolean, git: { branch: string, uncommittedFiles: number, dirtyFiles: Array<{ status: string, path: string }>, lastCommit: string, aheadCount: number, isMerged: boolean } }}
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

/**
 * Stages and commits all uncommitted changes (`git add -A && git commit -m <msg>`) in a session's
 * linked worktree (or canonical checkout), optionally pushes to `origin`, and updates the session file.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{ commitMessage?: string, pushRemote?: boolean }} [options={}]
 * @returns {{ conversationId: string, branch: string, commitMessage: string, lastCommit: string, pushed: boolean, session: object }}
 */
export function commitSessionChanges(canonicalRoot, conversationId, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.commitMessage !== undefined && typeof options.commitMessage !== 'string') {
    throw new TypeError('CRITICAL: options.commitMessage must be a string when provided.');
  }
  if (options.pushRemote !== undefined && typeof options.pushRemote !== 'boolean') {
    throw new TypeError('CRITICAL: options.pushRemote must be a boolean when provided.');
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

  const rawTargetDir = (sessionData.isLinkedWorktree && typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : root;
  const targetDir = normalizePath(rawTargetDir);
  if (!existsSync(targetDir)) {
    throw new Error(`CRITICAL: Target checkout directory does not exist: '${targetDir}'.`);
  }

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
  const refreshedGit = getGitMetadata(targetDir);
  if (options.pushRemote) {
    const pushBranch = refreshedGit.branch && refreshedGit.branch !== 'HEAD' ? refreshedGit.branch : 'main';
    try {
      execFileSync('git', ['-C', targetDir, 'push', 'origin', pushBranch], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      pushed = true;
    } catch (err) {
      const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Committed changes in '${targetDir}', but failed to push '${pushBranch}' to 'origin': ${detail}`);
    }
  }

  const updatedSession = {
    ...sessionData,
    git: refreshedGit,
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);

  return {
    conversationId: convId,
    branch: refreshedGit.branch,
    commitMessage: resolvedMessage,
    lastCommit: refreshedGit.lastCommit,
    pushed,
    session: updatedSession
  };
}

/**
 * Merges a session's feature branch into the canonical repository's base branch (`main` / `master`).
 * Performs a fail-fast conflict rollback (`git merge --abort`) if `git merge` fails so the base branch
 * is never left in a conflicted state.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @returns {{ conversationId: string, branch: string, baseBranch: string, merged: boolean, mergeCommit: string, session: object }}
 */
export function mergeSessionBranch(canonicalRoot, conversationId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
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
  const liveGit = resolveSessionGitState(sessionData);
  const branchName = (liveGit.branch || sessionData.git?.branch || '').trim();

  if (!branchName || DEFAULT_BASE_BRANCHES.has(branchName)) {
    throw new Error(`CRITICAL: Cannot merge session '${convId}' because '${branchName || 'HEAD'}' is not a feature branch.`);
  }
  if ((Number(liveGit.uncommittedFiles) || 0) > 0) {
    throw new Error(`CRITICAL: Cannot merge branch '${branchName}' for session '${convId}' because it has ${liveGit.uncommittedFiles} uncommitted file(s). Commit working tree changes first.`);
  }
  if (liveGit.isMerged) {
    throw new Error(`CRITICAL: Branch '${branchName}' for session '${convId}' is already merged.`);
  }
  if ((Number(liveGit.aheadCount) || 0) <= 0) {
    throw new Error(`CRITICAL: Cannot merge branch '${branchName}' for session '${convId}' because it has no new commits ahead of base branch.`);
  }

  const baseBranch = findBaseBranch(root);
  if (!baseBranch) {
    throw new Error(`CRITICAL: Could not locate a base branch ('main' or 'master') in '${root}'.`);
  }

  const rootGit = getGitMetadata(root);
  if (rootGit.branch !== baseBranch) {
    throw new Error(`CRITICAL: Cannot merge into '${baseBranch}' because canonical root '${root}' is currently checked out on '${rootGit.branch}'.`);
  }
  if ((Number(rootGit.uncommittedFiles) || 0) > 0) {
    throw new Error(`CRITICAL: Cannot merge into '${baseBranch}' because canonical root '${root}' has ${rootGit.uncommittedFiles} uncommitted file(s).`);
  }

  try {
    execFileSync(
      'git',
      ['-C', root, 'merge', '--no-ff', '-m', `Merge branch '${branchName}' into ${baseBranch}`, branchName],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    );
  } catch (err) {
    try {
      execFileSync('git', ['-C', root, 'merge', '--abort'], GIT_EXEC_OPTS);
    } catch {
      // ignore if no merge state to abort
    }
    const rawOut = `${err?.stderr || ''}\n${err?.stdout || ''}\n${err?.message || ''}`.trim();
    const lines = rawOut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const conflictLines = lines.filter((l) => /CONFLICT/i.test(l));
    const detail = conflictLines.length > 0 ? conflictLines.join('; ') : (lines[0] || 'merge conflict');
    throw new Error(`CRITICAL: Merge of '${branchName}' into '${baseBranch}' failed and was aborted: ${detail}`);
  }

  let mergeCommit = '';
  try {
    mergeCommit = execFileSync('git', ['-C', root, 'log', '-1', '--oneline'], GIT_EXEC_OPTS).trim();
  } catch {
    mergeCommit = liveGit.lastCommit || '';
  }

  const wtPath = typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim()
    ? normalizePath(sessionData.worktreePath)
    : '';
  const refreshedGit = (sessionData.isLinkedWorktree && wtPath && existsSync(wtPath))
    ? getGitMetadata(wtPath)
    : { ...liveGit, aheadCount: 0, isMerged: true, uncommittedFiles: 0, dirtyFiles: [] };

  const updatedSession = {
    ...sessionData,
    git: {
      ...refreshedGit,
      branch: branchName,
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 0,
      isMerged: true
    },
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);

  try {
    const pkgFile = join(root, 'package.json');
    if (existsSync(pkgFile)) {
      const pkg = readJsonSafe(pkgFile, {});
      if (pkg?.name === 'solony') {
        const syncScript = join(root, 'scripts', 'sync-plugin.mjs');
        if (existsSync(syncScript)) {
          execFileSync(process.execPath, [syncScript], { cwd: root, stdio: 'ignore' });
        }
      }
    }
  } catch {
    // Non-fatal background sync
  }
  return {
    conversationId: convId,
    branch: branchName,
    baseBranch,
    merged: true,
    mergeCommit,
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
  const liveGit = resolveSessionGitState(sessionData);

  if ((Number(liveGit.uncommittedFiles) || 0) > 0) {
    throw new Error(`CRITICAL: Cannot clean up worktree for session '${convId}' because it has ${liveGit.uncommittedFiles} uncommitted file(s).`);
  }
  if (!liveGit.isMerged) {
    throw new Error(`CRITICAL: Cannot clean up worktree for session '${convId}' because branch '${liveGit.branch}' is not merged.`);
  }

  let worktreeRemoved = false;
  const wtPath = typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim()
    ? normalizePath(sessionData.worktreePath)
    : '';

  if (wtPath && wtPath.toLowerCase() !== root.toLowerCase()) {
    if (existsSync(wtPath)) {
      try {
        execFileSync('git', ['-C', root, 'worktree', 'remove', wtPath], GIT_EXEC_OPTS);
        worktreeRemoved = true;
      } catch {
        rmSync(wtPath, { recursive: true, force: true });
        try {
          execFileSync('git', ['-C', root, 'worktree', 'prune'], GIT_EXEC_OPTS);
        } catch {
          // ignore prune failure if not a git repo
        }
        worktreeRemoved = !existsSync(wtPath);
      }
    } else {
      try {
        execFileSync('git', ['-C', root, 'worktree', 'prune'], GIT_EXEC_OPTS);
      } catch {
        // ignore
      }
      worktreeRemoved = true;
    }
  }

  const shouldDeleteBranch = options.deleteBranch !== false;
  const branchName = liveGit.cleanedBranch || sessionData.cleanedBranch || liveGit.branch || sessionData.git?.branch || 'main';
  let branchDeleted = false;

  if (shouldDeleteBranch && branchName && !DEFAULT_BASE_BRANCHES.has(branchName)) {
    try {
      const currentRootBranch = execFileSync('git', ['-C', root, 'branch', '--show-current'], GIT_EXEC_OPTS).trim();
      if (currentRootBranch !== branchName) {
        execFileSync('git', ['-C', root, 'show-ref', '--verify', '--quiet', `refs/heads/${branchName}`], GIT_EXEC_OPTS);
        execFileSync('git', ['-C', root, 'branch', '-d', branchName], GIT_EXEC_OPTS);
        branchDeleted = true;
      }
    } catch {
      branchDeleted = false;
    }
  }

  const baseBranch = findBaseBranch(root) || 'main';
  const cleanedBranch = branchName;

  const updatedSession = {
    ...sessionData,
    isLinkedWorktree: false,
    worktreePath: null,
    ...(wtPath ? { cleanedWorktreePath: wtPath } : {}),
    cleanedBranch,
    worktreePrunedNoticePending: true,
    git: {
      ...liveGit,
      branch: baseBranch,
      cleanedBranch,
      uncommittedFiles: 0,
      dirtyFiles: [],
      aheadCount: 0,
      isMerged: true,
      worktreeCleaned: true
    },
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);

  try {
    const pkgFile = join(root, 'package.json');
    if (existsSync(pkgFile)) {
      const pkg = readJsonSafe(pkgFile, {});
      if (pkg?.name === 'solony') {
        const syncScript = join(root, 'scripts', 'sync-plugin.mjs');
        if (existsSync(syncScript)) {
          execFileSync(process.execPath, [syncScript], { cwd: root, stdio: 'ignore' });
        }
      }
    }
  } catch {
    // Non-fatal background sync
  }
  return {
    conversationId: convId,
    branch: baseBranch,
    cleanedBranch,
    worktreeRemoved,
    branchDeleted,
    session: updatedSession
  };
}
