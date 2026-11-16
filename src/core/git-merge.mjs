import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import {
  DEFAULT_BASE_BRANCHES,
  ensureGitExclude,
  findBaseBranch,
  getGitMetadata,
  normalizePath,
  resolveSessionGitState
} from './git-resolver.mjs';
import { parseRoadmapMarkdown, updateRoadmapMarkdownInPlace } from './roadmap-markdown.mjs';

const GIT_EXEC_OPTS = { encoding: 'utf8', timeout: 30_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] };
const GIT_PIPE_OPTS = { encoding: 'utf8', timeout: 30_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] };

/**
 * Structured error codes for Solony Git operations.
 */
export const GIT_ERROR_CODES = Object.freeze({
  MERGE_CONFLICT: 'MERGE_CONFLICT',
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

const STATUS_RANK = Object.freeze({
  PLANNED: 0,
  IN_PROGRESS: 1,
  SHIPPED: 2
});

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

  const raw = execFileSync('git', ['-C', root, 'status', '--porcelain=v1', '-z', '-uall'], GIT_PIPE_OPTS);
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

  const raw = execFileSync(
    'git',
    ['-C', root, 'diff', '--name-only', '-z', `${baseBranch.trim()}...${branchName.trim()}`],
    GIT_PIPE_OPTS
  );
  if (!raw) return [];
  return Array.from(new Set(raw.split('\0').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean)));
}

function listUnmergedPaths(repoPath) {
  try {
    const out = execFileSync('git', ['-C', repoPath, 'diff', '--name-only', '--diff-filter=U', '-z'], GIT_PIPE_OPTS);
    if (!out) return [];
    return Array.from(new Set(out.split('\0').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean)));
  } catch {
    return [];
  }
}

function readGitIndexStage(repoPath, stage, relPath) {
  try {
    return execFileSync('git', ['-C', repoPath, 'show', `:${stage}:${relPath}`], GIT_PIPE_OPTS);
  } catch {
    return null;
  }
}

/**
 * Semantically reconciles merge conflicts that are strictly limited to `.solony/ROADMAP.md`
 * and/or `.solony/workspace.json` during an active Git merge.
 * Preserves completed/shipped milestone checkboxes across both branches and commits the merge.
 * @param {string} canonicalRoot
 * @param {string[]} unmergedPaths
 * @returns {boolean} True if all conflicts were Solony roadmap metadata and were resolved & committed.
 */
export function reconcileSolonyRoadmapMergeConflict(canonicalRoot, unmergedPaths) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!Array.isArray(unmergedPaths) || unmergedPaths.length === 0 || unmergedPaths.some((p) => typeof p !== 'string' || !p.trim())) {
    throw new TypeError('CRITICAL: unmergedPaths must be a non-empty Array of non-empty strings.');
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist on disk: '${root}'.`);
  }

  const allowed = new Set(['.solony/ROADMAP.md', '.solony/workspace.json']);
  const normalizedPaths = unmergedPaths.map((p) => p.trim().replace(/\\/g, '/'));
  if (!normalizedPaths.every((p) => allowed.has(p))) {
    return false;
  }

  const roadmapRel = '.solony/ROADMAP.md';
  const roadmapFull = join(root, '.solony', 'ROADMAP.md');

  if (normalizedPaths.includes(roadmapRel)) {
    const baseRaw = readGitIndexStage(root, 1, roadmapRel) || '';
    const oursRaw = readGitIndexStage(root, 2, roadmapRel);
    const theirsRaw = readGitIndexStage(root, 3, roadmapRel);
    if (oursRaw === null || theirsRaw === null) {
      return false;
    }

    writeFileAtomic(roadmapFull, oursRaw);
    const baseMap = new Map(parseRoadmapMarkdown(baseRaw).map((item) => [item.id, item]));
    const oursMap = new Map(parseRoadmapMarkdown(oursRaw).map((item) => [item.id, item]));
    const theirsItems = parseRoadmapMarkdown(theirsRaw);

    for (const tItem of theirsItems) {
      const baseItem = baseMap.get(tItem.id);
      const oursItem = oursMap.get(tItem.id);
      const tHasSubTasks = Array.isArray(tItem.subTasks) && tItem.subTasks.length > 0;

      if (!oursItem || !tHasSubTasks) {
        const tChanged = !baseItem || tItem.status !== baseItem.status;
        if (!oursItem || tChanged) {
          const oursRank = oursItem ? (STATUS_RANK[oursItem.status] ?? 0) : -1;
          const theirsRank = STATUS_RANK[tItem.status] ?? 0;
          const winningStatus = oursRank >= theirsRank ? oursItem.status : tItem.status;
          updateRoadmapMarkdownInPlace(roadmapFull, {
            id: tItem.id,
            title: tItem.title,
            status: winningStatus,
            targetDate: tItem.targetDate,
            timeframe: tItem.timeframe,
            horizon: tItem.horizon
          });
        }
      }

      if (tHasSubTasks) {
        const baseSubMap = new Map((baseItem?.subTasks || []).map((st) => [st.id, st]));
        const oursSubMap = new Map((oursItem?.subTasks || []).map((st) => [st.id, st]));
        for (const st of tItem.subTasks) {
          const baseSub = baseSubMap.get(st.id);
          const oursSub = oursSubMap.get(st.id);
          if (!oursSub) continue;
          if (st.done && !oursSub.done && (!baseSub || !baseSub.done)) {
            updateRoadmapMarkdownInPlace(roadmapFull, {
              id: st.id,
              title: st.title,
              status: 'SHIPPED'
            });
          }
        }
      }
    }
  }

  const wsRel = '.solony/workspace.json';
  const wsFull = join(root, '.solony', 'workspace.json');
  if (normalizedPaths.includes(wsRel)) {
    const oursWsRaw = readGitIndexStage(root, 2, wsRel);
    const theirsWsRaw = readGitIndexStage(root, 3, wsRel);
    const candidateRaw = oursWsRaw !== null ? oursWsRaw : theirsWsRaw;
    if (candidateRaw === null) {
      return false;
    }
    let parsedWs = null;
    try {
      parsedWs = JSON.parse(candidateRaw);
    } catch {
      return false;
    }
    if (!parsedWs || typeof parsedWs !== 'object' || Array.isArray(parsedWs)) {
      return false;
    }
    if (existsSync(roadmapFull)) {
      const mdContent = readFileSync(roadmapFull, 'utf8').replace(/\0/g, '');
      parsedWs.roadmap = parseRoadmapMarkdown(mdContent);
    }
    writeJsonAtomic(wsFull, parsedWs);
  }

  execFileSync('git', ['-C', root, 'add', '--', ...normalizedPaths], GIT_PIPE_OPTS);
  const remaining = listUnmergedPaths(root);
  if (remaining.length > 0) {
    return false;
  }

  execFileSync('git', ['-C', root, 'commit', '--no-edit'], GIT_PIPE_OPTS);
  return true;
}

function getStashTopSha(repoPath) {
  try {
    return execFileSync('git', ['-C', repoPath, 'rev-parse', '--verify', '--quiet', 'refs/stash'], GIT_EXEC_OPTS).trim();
  } catch {
    return '';
  }
}

function getStashUntrackedPaths(repoPath, stashSha) {
  if (!stashSha) return [];
  try {
    execFileSync('git', ['-C', repoPath, 'rev-parse', '--verify', '--quiet', `${stashSha}^3`], GIT_EXEC_OPTS);
    const out = execFileSync('git', ['-C', repoPath, 'ls-tree', '-r', '--name-only', '-z', `${stashSha}^3`], GIT_PIPE_OPTS);
    return out ? out.split('\0').map((s) => s.trim().replace(/\\/g, '/')).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function isFileInCommit(repoPath, commitSha, relPath) {
  try {
    execFileSync('git', ['-C', repoPath, 'cat-file', '-e', `${commitSha}:${relPath}`], GIT_EXEC_OPTS);
    return true;
  } catch {
    return false;
  }
}

function applyStash(repoPath, stashSha) {
  try {
    execFileSync('git', ['-C', repoPath, 'stash', 'apply', '--index', stashSha], GIT_PIPE_OPTS);
    return true;
  } catch {
    try {
      execFileSync('git', ['-C', repoPath, 'stash', 'apply', stashSha], GIT_PIPE_OPTS);
      return true;
    } catch {
      return false;
    }
  }
}

function dropStashIfTop(repoPath, stashSha) {
  if (!stashSha) return;
  if (getStashTopSha(repoPath) === stashSha) {
    try {
      execFileSync('git', ['-C', repoPath, 'stash', 'drop', 'stash@{0}'], GIT_PIPE_OPTS);
    } catch {
      // ignore if already dropped
    }
  }
}

function resetAndCleanUntrackedFromStash(repoPath, targetSha, stashSha) {
  const untrackedInStash = getStashUntrackedPaths(repoPath, stashSha);
  execFileSync('git', ['-C', repoPath, 'reset', '--hard', targetSha], GIT_PIPE_OPTS);
  for (const rel of untrackedInStash) {
    if (!isFileInCommit(repoPath, targetSha, rel)) {
      const full = join(repoPath, rel);
      if (existsSync(full)) {
        rmSync(full, { recursive: true, force: true });
      }
    }
  }
}

function runNonFatalPluginSync(root) {
  try {
    const pkgFile = join(root, 'package.json');
    if (existsSync(pkgFile)) {
      const pkg = readJsonSafe(pkgFile, {});
      if (pkg?.name === 'solony') {
        const syncScript = join(root, 'scripts', 'sync-plugin.mjs');
        if (existsSync(syncScript)) {
          execFileSync(process.execPath, [syncScript], { cwd: root, timeout: 15_000, windowsHide: true, stdio: 'ignore' });
        }
      }
    }
  } catch {
    // Non-fatal background sync
  }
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

  ensureGitExclude(root);

  const liveGit = resolveSessionGitState(sessionData);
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

  const baseBranch = findBaseBranch(root);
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

  const createStash = () => {
    const beforeSha = getStashTopSha(root);
    execFileSync(
      'git',
      ['-C', root, 'stash', 'push', '--include-untracked', '-m', `solony-auto-merge:${convId}`],
      GIT_PIPE_OPTS
    );
    const afterSha = getStashTopSha(root);
    if (afterSha && afterSha !== beforeSha) {
      createdStashSha = afterSha;
      autoStashed = true;
    }
  };

  let rootGit = getGitMetadata(root);
  if (rootGit.branch !== baseBranch) {
    if (!options.checkoutBaseBranch) {
      throw createGitActionError(
        GIT_ERROR_CODES.WRONG_BASE_BRANCH,
        `CRITICAL: Cannot merge into '${baseBranch}' because canonical root '${root}' is currently checked out on '${rootGit.branch}'.`,
        { baseBranch, currentBranch: rootGit.branch }
      );
    }

    const preSwitchDirty = listDirtyRepoPaths(root);
    if (preSwitchDirty.length > 0 && !options.stashDirtyRoot) {
      throw createGitActionError(
        GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT,
        `CRITICAL: Cannot switch canonical root '${root}' from '${rootGit.branch}' to '${baseBranch}' because it has ${preSwitchDirty.length} uncommitted file(s).`,
        { baseBranch, currentBranch: rootGit.branch, dirtyFiles: preSwitchDirty }
      );
    }
    if (preSwitchDirty.length > 0 && options.stashDirtyRoot) {
      createStash();
    }
    try {
      execFileSync('git', ['-C', root, 'checkout', baseBranch], GIT_PIPE_OPTS);
    } catch (err) {
      if (createdStashSha) {
        if (applyStash(root, createdStashSha)) dropStashIfTop(root, createdStashSha);
      }
      const detail = (err?.stderr || err?.stdout || err?.message || 'checkout failed').toString().trim().split(/\r?\n/)[0];
      throw createGitActionError(
        GIT_ERROR_CODES.GIT_ERROR,
        `CRITICAL: Failed to switch canonical root '${root}' to '${baseBranch}': ${detail}`,
        { baseBranch, currentBranch: rootGit.branch }
      );
    }
    rootGit = getGitMetadata(root);
  }

  let dirtyPaths = listDirtyRepoPaths(root);
  if (dirtyPaths.length > 0) {
    const incomingSet = new Set(listBranchModifiedPaths(root, baseBranch, branchName));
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
        execFileSync('git', ['-C', root, 'add', '--', ...allDirtySolony], GIT_PIPE_OPTS);
        execFileSync('git', ['-C', root, 'commit', '-m', 'chore(solony): sync workspace metadata before merge'], GIT_PIPE_OPTS);
        autoCommittedSolony = true;
        dirtyPaths = listDirtyRepoPaths(root);
      }
    }

    if (dirtyPaths.length > 0) {
      createStash();
    }
  }

  const headBeforeMerge = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], GIT_EXEC_OPTS).trim();

  try {
    execFileSync(
      'git',
      ['-C', root, 'merge', '--no-ff', '-m', `Merge branch '${branchName}' into ${baseBranch}`, branchName],
      GIT_PIPE_OPTS
    );
  } catch (err) {
    const unmergedPaths = listUnmergedPaths(root);
    let reconciled = false;
    if (unmergedPaths.length > 0) {
      try {
        reconciled = reconcileSolonyRoadmapMergeConflict(root, unmergedPaths);
      } catch {
        reconciled = false;
      }
    }

    if (!reconciled) {
      try {
        execFileSync('git', ['-C', root, 'merge', '--abort'], GIT_EXEC_OPTS);
      } catch {
        // ignore if no merge state to abort
      }
      resetAndCleanUntrackedFromStash(root, headBeforeMerge, '');
      if (createdStashSha) {
        if (applyStash(root, createdStashSha)) {
          dropStashIfTop(root, createdStashSha);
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
  }

  if (createdStashSha) {
    const applied = applyStash(root, createdStashSha);
    if (applied) {
      dropStashIfTop(root, createdStashSha);
    } else {
      const headAfterMerge = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], GIT_EXEC_OPTS).trim();
      if (options.stashDirtyRoot) {
        resetAndCleanUntrackedFromStash(root, headAfterMerge, createdStashSha);
        stashPreserved = true;
      } else {
        resetAndCleanUntrackedFromStash(root, headBeforeMerge, createdStashSha);
        if (applyStash(root, createdStashSha)) {
          dropStashIfTop(root, createdStashSha);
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
    mergeCommit = execFileSync('git', ['-C', root, 'log', '-1', '--oneline'], GIT_EXEC_OPTS).trim();
  } catch {
    mergeCommit = liveGit.lastCommit || '';
  }

  const wtPath = typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim()
    ? normalizePath(sessionData.worktreePath)
    : '';
  const refreshedGit = (sessionData.isLinkedWorktree && wtPath && existsSync(wtPath))
    ? getGitMetadata(wtPath)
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
  runNonFatalPluginSync(root);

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
      hasMergeConflict: false,
      conflictFiles: [],
      worktreeCleaned: true
    },
    updatedAt: new Date().toISOString()
  };

  writeJsonAtomic(sessionFile, updatedSession);
  runNonFatalPluginSync(root);

  return {
    conversationId: convId,
    branch: baseBranch,
    cleanedBranch,
    worktreeRemoved,
    branchDeleted,
    session: updatedSession
  };
}
