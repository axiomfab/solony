import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  normalizePath,
  resolveCanonicalRoot,
  resolveCanonicalRootFast,
  getGitMetadata,
  resolveSessionGitState,
  ensureGitExclude,
  cleanupBrokenWorktreeDir,
  ensureRoadmapWorktree,
  ensureRoadmapWorktreeAsync,
  commitSessionChanges,
  pushSessionBranch,
  mergeSessionBranch,
  cleanupSessionWorktree,
  findBaseBranch,
  detectBranchMergeConflict,
  GIT_ERROR_CODES,
  createGitActionError,
  classifyGitActionError,
  isSolonyMetadataPath,
  listDirtyRepoPaths,
  listBranchModifiedPaths,
  reconcileSolonyRoadmapMergeConflict
} from '../src/core/git-resolver.mjs';
import { clearSessionGitStateCache } from '../src/core/portfolio-aggregator.mjs';

test('normalizePath - Happy Path: normalizes Windows and POSIX paths', () => {
  const result = normalizePath('C:\\Users\\lukas\\Desktop\\solony');
  assert.equal(result, 'C:/Users/lukas/Desktop/solony');
});

test('normalizePath - Failure Path 1: empty string throws TypeError', () => {
  assert.throws(() => normalizePath('   '), {
    name: 'TypeError',
    message: /CRITICAL: targetPath must be a non-empty string\./
  });
});

test('normalizePath - Failure Path 2: non-string throws TypeError', () => {
  assert.throws(() => normalizePath(null), {
    name: 'TypeError',
    message: /CRITICAL: targetPath must be a non-empty string\./
  });
});

test('resolveCanonicalRoot & getGitMetadata - Happy Path: resolves real git repo and metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-git-test-'));
  try {
    execFileSync('git', ['init', '-b', 'feat/issue-42-test'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'file.txt'), 'hello', 'utf8');

    const rootInfo = resolveCanonicalRoot(tmpDir);
    assert.equal(rootInfo.isGitRepo, true);
    assert.equal(rootInfo.isLinkedWorktree, false);
    assert.equal(rootInfo.canonicalRoot.toLowerCase(), normalizePath(tmpDir).toLowerCase());

    const gitMeta = getGitMetadata(tmpDir);
    assert.equal(gitMeta.branch, 'feat/issue-42-test');
    assert.equal(gitMeta.uncommittedFiles, 1);

    const excluded = ensureGitExclude(tmpDir);
    assert.equal(excluded, true);
    const excludeContent = fs.readFileSync(path.join(tmpDir, '.git', 'info', 'exclude'), 'utf8');
    assert.match(excludeContent, /\.solony\/sessions\//);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveCanonicalRoot - Failure Path 1: invalid input type throws TypeError', () => {
  assert.throws(() => resolveCanonicalRoot(''), {
    name: 'TypeError',
    message: /CRITICAL: worktreePath must be a non-empty string\./
  });
});

test('resolveCanonicalRoot - Failure Path 2: non-existent directory throws Error', () => {
  assert.throws(() => resolveCanonicalRoot('C:/non_existent_solony_dir_999999'), {
    name: 'Error',
    message: /CRITICAL: worktreePath does not exist on disk/
  });
});

test('getGitMetadata - Failure Path 1: invalid input throws TypeError', () => {
  assert.throws(() => getGitMetadata(undefined), {
    name: 'TypeError',
    message: /CRITICAL: worktreePath must be a non-empty string\./
  });
});

test('getGitMetadata - Failure Path 2: missing path throws Error', () => {
  assert.throws(() => getGitMetadata('C:/non_existent_solony_dir_999999'), {
    name: 'Error',
    message: /CRITICAL: worktreePath does not exist on disk/
  });
});

test('ensureGitExclude - Failure Path 1: invalid root throws TypeError', () => {
  assert.throws(() => ensureGitExclude(null), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
});

test('ensureGitExclude - Failure Path 2: non-existent root throws Error', () => {
  assert.throws(() => ensureGitExclude('C:/non_existent_solony_dir_999999'), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
});

test('ensureRoadmapWorktree - Happy Path: creates isolated git worktree on feat/<slug> branch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-wt-test-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Repo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R7.1', 'Jimi Hendrix Show');
    assert.equal(wt.isLinkedWorktree, true);
    assert.equal(wt.branchName, 'feat/r7-1-jimi-hendrix-show');
    assert.equal(wt.git.branch, 'feat/r7-1-jimi-hendrix-show');
    assert.equal(wt.git.isMerged, false);
    assert.ok(fs.existsSync(path.join(wt.worktreePath, 'README.md')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ensureRoadmapWorktree - Failure Path 1 & 2: invalid arguments or missing root throw errors', () => {
  assert.throws(() => ensureRoadmapWorktree('', 'R1', 'Title'), /CRITICAL: canonicalRoot must be a non-empty string/);
  assert.throws(() => ensureRoadmapWorktree('C:/tmp', '', 'Title'), /CRITICAL: roadmapItemId must be a non-empty string/);
  assert.throws(() => ensureRoadmapWorktree('C:/non_existent_solony_dir_999999', 'R1', 'Title'), /CRITICAL: canonicalRoot does not exist/);
});

test('resolveSessionGitState & getGitMetadata - Happy Path: detects aheadCount, uncommittedFiles, and merged worktree status', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-merge-test-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R1', 'Tab Feature');
    assert.equal(wt.git.isMerged, false);
    assert.equal(wt.git.aheadCount, 0);
    assert.equal(wt.git.uncommittedFiles, 0);

    // Create dirty file in worktree
    fs.writeFileSync(path.join(wt.worktreePath, 'feature.txt'), 'tab feature\n', 'utf8');
    const dirtyMeta = getGitMetadata(wt.worktreePath);
    assert.equal(dirtyMeta.uncommittedFiles, 1);
    assert.equal(dirtyMeta.isMerged, false);

    // Commit in worktree -> aheadCount = 1, uncommittedFiles = 0, isMerged = false
    execFileSync('git', ['add', 'feature.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat: add tab feature'], { cwd: wt.worktreePath, stdio: 'ignore' });
    const aheadMeta = getGitMetadata(wt.worktreePath);
    assert.equal(aheadMeta.uncommittedFiles, 0);
    assert.equal(aheadMeta.aheadCount, 1);
    assert.equal(aheadMeta.isMerged, false);

    // Merge worktree branch into main -> aheadCount = 0, isMerged = true
    execFileSync('git', ['merge', wt.branchName], { cwd: tmpDir, stdio: 'ignore' });
    const mergedMeta = resolveSessionGitState({
      workspaceRoot: tmpDir,
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: aheadMeta
    });
    assert.equal(mergedMeta.isMerged, true);
    assert.equal(mergedMeta.aheadCount, 0);
    assert.equal(mergedMeta.uncommittedFiles, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveSessionGitState - Failure Path 1 & 2: invalid session argument throws TypeError', () => {
  assert.throws(() => resolveSessionGitState(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null object\./
  });
  assert.throws(() => resolveSessionGitState('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null object\./
  });
});

test('cleanupSessionWorktree - Happy Path: prunes linked worktree, sets branch to main, stores cleanedBranch, and sets worktreePrunedNoticePending', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-cleanup-test-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R7', 'Git Cleanup');
    fs.writeFileSync(path.join(wt.worktreePath, 'cleanup.txt'), 'clean me\n', 'utf8');
    execFileSync('git', ['add', 'cleanup.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(r7): add cleanup'], { cwd: wt.worktreePath, stdio: 'ignore' });

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-cleanup-001';
    const sessFile = path.join(sessionsDir, `${convId}.json`);
    const metaBeforeMerge = getGitMetadata(wt.worktreePath);
    fs.writeFileSync(sessFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: metaBeforeMerge
    }, null, 2), 'utf8');

    // Merge into main
    execFileSync('git', ['merge', wt.branchName], { cwd: tmpDir, stdio: 'ignore' });

    clearSessionGitStateCache();
    const res = cleanupSessionWorktree(tmpDir, convId);
    assert.equal(res.conversationId, convId);
    assert.equal(res.branch, 'main');
    assert.equal(res.cleanedBranch, wt.branchName);
    assert.equal(res.worktreeRemoved, true);
    assert.equal(res.branchDeleted, true);
    assert.equal(fs.existsSync(wt.worktreePath), false);
    assert.equal(res.session.isLinkedWorktree, false);
    assert.equal(res.session.worktreePath, null);
    assert.equal(res.session.cleanedWorktreePath, wt.worktreePath);
    assert.equal(res.session.cleanedBranch, wt.branchName);
    assert.equal(res.session.worktreePrunedNoticePending, true);
    assert.equal(res.session.git.branch, 'main');
    assert.equal(res.session.git.cleanedBranch, wt.branchName);
    assert.equal(res.session.git.isMerged, true);
    assert.equal(res.session.git.worktreeCleaned, true);

    const postCleanupState = resolveSessionGitState(res.session);
    assert.equal(postCleanupState.branch, 'main');
    assert.equal(postCleanupState.cleanedBranch, wt.branchName);
    assert.equal(postCleanupState.isMerged, true);
    assert.equal(postCleanupState.worktreeCleaned, true);

    // Also verify legacy pruned session records where git.branch was still the deleted feature branch
    const legacyState = resolveSessionGitState({
      workspaceRoot: normalizePath(tmpDir),
      isLinkedWorktree: false,
      worktreePath: null,
      git: {
        branch: 'feat/r7-legacy-branch',
        uncommittedFiles: 0,
        aheadCount: 0,
        isMerged: true,
        worktreeCleaned: true
      }
    });
    assert.equal(legacyState.branch, 'main');
    assert.equal(legacyState.cleanedBranch, 'feat/r7-legacy-branch');
    assert.equal(legacyState.worktreeCleaned, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cleanupSessionWorktree - Failure Path 1 & 2: invalid arguments, unmerged branch, or dirty worktree throw errors', () => {
  assert.throws(() => cleanupSessionWorktree('', 'sess-1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => cleanupSessionWorktree('C:/tmp', ''), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => cleanupSessionWorktree('C:/tmp', 'sess-1', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-array object\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-cleanup-fail-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R7', 'Dirty Branch');
    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-dirty-001';
    const sessFile = path.join(sessionsDir, `${convId}.json`);
    fs.writeFileSync(sessFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: wt.git
    }, null, 2), 'utf8');

    // Unmerged branch should fail
    assert.throws(() => cleanupSessionWorktree(tmpDir, convId), {
      name: 'Error',
      message: /not merged/
    });

    // Dirty worktree should fail
    fs.writeFileSync(path.join(wt.worktreePath, 'uncommitted.txt'), 'dirty\n', 'utf8');
    assert.throws(() => cleanupSessionWorktree(tmpDir, convId), {
      name: 'Error',
      message: /uncommitted file\(s\)/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveCanonicalRootFast - Happy Path: resolves regular checkout and linked worktree without spawning git', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-fast-root-'));
  const savedPath = process.env.PATH;
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Repo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });
    const wt = ensureRoadmapWorktree(tmpDir, 'R8.1', 'Fast Root');
    fs.mkdirSync(path.join(wt.worktreePath, 'nested', 'dir'), { recursive: true });

    // With git unreachable, only the filesystem-based resolution can produce isGitRepo: true.
    process.env.PATH = '';
    const regular = resolveCanonicalRootFast(tmpDir);
    assert.equal(regular.isGitRepo, true);
    assert.equal(regular.isLinkedWorktree, false);
    assert.equal(regular.canonicalRoot.toLowerCase(), normalizePath(tmpDir).toLowerCase());

    const linked = resolveCanonicalRootFast(path.join(wt.worktreePath, 'nested', 'dir'));
    assert.equal(linked.isGitRepo, true);
    assert.equal(linked.isLinkedWorktree, true);
    assert.equal(linked.canonicalRoot.toLowerCase(), normalizePath(tmpDir).toLowerCase());
    assert.equal(linked.worktreePath.toLowerCase(), wt.worktreePath.toLowerCase());

    if (process.platform === 'win32') {
      const lowerDrive = tmpDir.replace(/^([A-Za-z]):/, (_m, d) => `${d.toLowerCase()}:`);
      assert.match(resolveCanonicalRootFast(lowerDrive).canonicalRoot, /^[A-Z]:\//);
    }
  } finally {
    process.env.PATH = savedPath;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveCanonicalRootFast - Failure Path 1: empty or non-string input throws TypeError', () => {
  assert.throws(() => resolveCanonicalRootFast(''), {
    name: 'TypeError',
    message: /CRITICAL: targetPath must be a non-empty string\./
  });
  assert.throws(() => resolveCanonicalRootFast(42), {
    name: 'TypeError',
    message: /CRITICAL: targetPath must be a non-empty string\./
  });
});

test('resolveCanonicalRootFast - Failure Path 2: non-existent directory throws Error', () => {
  assert.throws(() => resolveCanonicalRootFast('C:/non_existent_solony_dir_999999'), {
    name: 'Error',
    message: /CRITICAL: targetPath does not exist on disk/
  });
});

test('mergeSessionBranch (R10.1 / #9) - Happy Path: merges clean ahead feature branch into main and updates session git metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-merge-branch-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R10', 'UI Merge Workflow');
    fs.writeFileSync(path.join(wt.worktreePath, 'merge-feature.txt'), 'merged via UI\n', 'utf8');
    execFileSync('git', ['add', 'merge-feature.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(r10): add merge feature'], { cwd: wt.worktreePath, stdio: 'ignore' });

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-merge-001';
    const sessFile = path.join(sessionsDir, `${convId}.json`);
    fs.writeFileSync(sessFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt.worktreePath)
    }, null, 2), 'utf8');

    const res = mergeSessionBranch(tmpDir, convId);
    assert.equal(res.conversationId, convId);
    assert.equal(res.branch, wt.branchName);
    assert.equal(res.baseBranch, 'main');
    assert.equal(res.merged, true);
    assert.equal(res.session.git.isMerged, true);
    assert.equal(res.session.git.aheadCount, 0);
    assert.equal(res.session.git.uncommittedFiles, 0);
    assert.equal(fs.existsSync(path.join(tmpDir, 'merge-feature.txt')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeSessionBranch (R10.1 / #9) - Failure Path 1 & 2: validates inputs, rejects dirty or 0-ahead branches, and aborts cleanly on merge conflict', () => {
  assert.throws(() => mergeSessionBranch('', 'sess-1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => mergeSessionBranch('C:/tmp', ''), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-merge-conflict-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shared.txt'), 'line 1\n', 'utf8');
    execFileSync('git', ['add', 'shared.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R10', 'Conflict Test');
    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-conflict-001';
    const sessFile = path.join(sessionsDir, `${convId}.json`);
    fs.writeFileSync(sessFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: wt.git
    }, null, 2), 'utf8');

    // 0 ahead commits -> fails fast
    assert.throws(() => mergeSessionBranch(tmpDir, convId), {
      name: 'Error',
      message: /no new commits ahead/
    });

    // Dirty worktree -> fails fast
    fs.writeFileSync(path.join(wt.worktreePath, 'shared.txt'), 'worktree change\n', 'utf8');
    assert.throws(() => mergeSessionBranch(tmpDir, convId), {
      name: 'Error',
      message: /uncommitted file\(s\)/
    });

    // Commit conflicting changes on worktree and main -> fails fast and runs git merge --abort
    execFileSync('git', ['add', 'shared.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat: worktree change'], { cwd: wt.worktreePath, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shared.txt'), 'conflicting main change\n', 'utf8');
    execFileSync('git', ['add', 'shared.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'main conflicting change'], { cwd: tmpDir, stdio: 'ignore' });

    assert.throws(() => mergeSessionBranch(tmpDir, convId), {
      name: 'Error',
      message: /failed and was aborted/
    });

    // Verify canonical root was rolled back cleanly (0 uncommitted/unmerged files)
    const rootMetaAfterAbort = getGitMetadata(tmpDir);
    assert.equal(rootMetaAfterAbort.uncommittedFiles, 0);
    assert.equal(rootMetaAfterAbort.branch, 'main');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitSessionChanges (#21) - Happy Path: stages and commits dirty files in worktree or canonical checkout, extracts dirtyFiles, and updates session metadata', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-commit-changes-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R3', 'Compact Git Popover');
    fs.writeFileSync(path.join(wt.worktreePath, 'popover.js'), 'export const ok = true;\n', 'utf8');
    fs.writeFileSync(path.join(wt.worktreePath, 'README.md'), '# Updated\n', 'utf8');

    const dirtyMeta = getGitMetadata(wt.worktreePath);
    assert.equal(dirtyMeta.uncommittedFiles, 2);
    assert.equal(Array.isArray(dirtyMeta.dirtyFiles), true);
    assert.equal(dirtyMeta.dirtyFiles.length, 2);
    assert.ok(dirtyMeta.dirtyFiles.some((df) => df.path === 'popover.js'));

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-commit-001';
    const sessFile = path.join(sessionsDir, `${convId}.json`);
    fs.writeFileSync(sessFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      title: '[R3] Compact Git Popover',
      roadmapItemId: 'R3',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: dirtyMeta
    }, null, 2), 'utf8');

    const res = commitSessionChanges(tmpDir, convId);
    assert.equal(res.conversationId, convId);
    assert.equal(res.branch, wt.branchName);
    assert.equal(res.commitMessage, 'feat(r3): update Compact Git Popover');
    assert.equal(res.pushed, false);
    assert.equal(res.session.git.uncommittedFiles, 0);
    assert.deepEqual(res.session.git.dirtyFiles, []);
    assert.equal(res.session.git.aheadCount, 1);
    assert.match(res.lastCommit, /feat\(r3\): update Compact Git Popover/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('commitSessionChanges (#21) - Failure Path 1 & 2: validates input types and throws when working tree has 0 uncommitted files', () => {
  assert.throws(() => commitSessionChanges('', 'sess-1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => commitSessionChanges('C:/tmp', ''), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => commitSessionChanges('C:/tmp', 'sess-1', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => commitSessionChanges('C:/tmp', 'sess-1', { commitMessage: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.commitMessage must be a string when provided\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-commit-clean-fail-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Clean\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-clean-001';
    fs.writeFileSync(path.join(sessionsDir, `${convId}.json`), JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      isLinkedWorktree: false,
      git: getGitMetadata(tmpDir)
    }, null, 2), 'utf8');

    assert.throws(() => commitSessionChanges(tmpDir, convId), {
      name: 'Error',
      message: /0 uncommitted files/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function initTempGitRepo(prefix = 'solony-r9-git-') {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
  return tmpDir;
}

test('findBaseBranch & detectBranchMergeConflict - Happy Path & Failure Paths', () => {
  assert.throws(() => findBaseBranch(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => findBaseBranch(path.join(os.tmpdir(), 'does-not-exist-solony-999')), { name: 'Error', message: /CRITICAL:/ });
  assert.throws(() => detectBranchMergeConflict('', 'main', 'feat/x'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => detectBranchMergeConflict(os.tmpdir(), '', 'feat/x'), { name: 'TypeError', message: /CRITICAL:/ });

  const tmpDir = initTempGitRepo('solony-conflict-probe-');
  try {
    fs.writeFileSync(path.join(tmpDir, 'shared.txt'), 'line 1\n', 'utf8');
    execFileSync('git', ['add', 'shared.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: tmpDir, stdio: 'ignore' });

    assert.equal(findBaseBranch(tmpDir), 'main');

    execFileSync('git', ['checkout', '-b', 'feat/clean'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'clean.txt'), 'clean file\n', 'utf8');
    execFileSync('git', ['add', 'clean.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'clean change'], { cwd: tmpDir, stdio: 'ignore' });

    const cleanProbe = detectBranchMergeConflict(tmpDir, 'main', 'feat/clean');
    assert.equal(cleanProbe.supported, true);
    assert.equal(cleanProbe.hasConflict, false);
    assert.deepEqual(cleanProbe.conflictFiles, []);

    execFileSync('git', ['checkout', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['checkout', '-b', 'feat/conflict'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shared.txt'), 'from branch\n', 'utf8');
    execFileSync('git', ['add', 'shared.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'branch edit'], { cwd: tmpDir, stdio: 'ignore' });

    execFileSync('git', ['checkout', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shared.txt'), 'from main\n', 'utf8');
    execFileSync('git', ['add', 'shared.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'main edit'], { cwd: tmpDir, stdio: 'ignore' });

    const conflictProbe = detectBranchMergeConflict(tmpDir, 'main', 'feat/conflict');
    assert.equal(conflictProbe.supported, true);
    assert.equal(conflictProbe.hasConflict, true);
    assert.deepEqual(conflictProbe.conflictFiles, ['shared.txt']);

    // Verify getGitMetadata surfaces pre-flight conflict in linked worktree without touching main
    const wtPath = path.join(tmpDir, '.solony', 'worktrees', 'conflict-wt');
    execFileSync('git', ['worktree', 'add', wtPath, 'feat/conflict'], { cwd: tmpDir, stdio: 'ignore' });
    const meta = getGitMetadata(wtPath);
    assert.equal(meta.hasMergeConflict, true);
    assert.deepEqual(meta.conflictFiles, ['shared.txt']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('createGitActionError & classifyGitActionError - Happy Path & Failure Paths', () => {
  const created = createGitActionError(GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT, 'CRITICAL: dirty root', {
    overlappingFiles: ['src/app.js'],
    baseBranch: 'main'
  });
  assert.equal(created.code, GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT);
  assert.deepEqual(created.details.overlappingFiles, ['src/app.js']);

  assert.throws(() => createGitActionError('NOT_A_CODE', 'msg'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => createGitActionError(GIT_ERROR_CODES.GIT_ERROR, ''), { name: 'TypeError', message: /CRITICAL:/ });

  const classifiedObj = classifyGitActionError(created);
  assert.equal(classifiedObj.code, GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT);
  assert.deepEqual(classifiedObj.overlappingFiles, ['src/app.js']);

  const classifiedJson = classifyGitActionError(JSON.stringify({
    error: 'CRITICAL: Merge conflict in src/x.mjs',
    errorCode: 'MERGE_CONFLICT'
  }));
  assert.equal(classifiedJson.code, GIT_ERROR_CODES.MERGE_CONFLICT);
  assert.equal(classifiedJson.message, 'Merge conflict in src/x.mjs');

  assert.throws(() => classifyGitActionError('   '), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => classifyGitActionError({}), { name: 'TypeError', message: /CRITICAL:/ });
});

test('isSolonyMetadataPath, listDirtyRepoPaths, listBranchModifiedPaths & reconcileSolonyRoadmapMergeConflict - Happy & Failure Paths', () => {
  assert.equal(isSolonyMetadataPath('.solony/ROADMAP.md'), true);
  assert.equal(isSolonyMetadataPath('.solony\\workspace.json'), true);
  assert.equal(isSolonyMetadataPath('.solony/worktrees/r9/file.js'), false);
  assert.equal(isSolonyMetadataPath('.solony/sessions/abc.json'), false);
  assert.equal(isSolonyMetadataPath('src/core/index.mjs'), false);
  assert.throws(() => isSolonyMetadataPath(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => isSolonyMetadataPath(null), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => listDirtyRepoPaths(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => listDirtyRepoPaths(path.join(os.tmpdir(), 'missing-dir-999')), { name: 'Error', message: /CRITICAL:/ });
  assert.throws(() => listBranchModifiedPaths('', 'main', 'feat/x'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => listBranchModifiedPaths(os.tmpdir(), '', 'feat/x'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => reconcileSolonyRoadmapMergeConflict('', ['.solony/ROADMAP.md']), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => reconcileSolonyRoadmapMergeConflict(os.tmpdir(), []), { name: 'TypeError', message: /CRITICAL:/ });

  const tmpDir = initTempGitRepo('solony-helpers-');
  try {
    fs.mkdirSync(path.join(tmpDir, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'base.txt'), 'a\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), '# Roadmap\n- [ ] **[R1]** First [#1]\n- [ ] **[R2]** Second [#2]\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });

    execFileSync('git', ['checkout', '-b', 'feat/r2'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), '# Roadmap\n- [ ] **[R1]** First [#1]\n- [x] **[R2]** Second [#2]\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'feature.txt'), 'feat\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'complete r2'], { cwd: tmpDir, stdio: 'ignore' });

    const modified = listBranchModifiedPaths(tmpDir, 'main', 'feat/r2');
    assert.deepEqual(modified.sort(), ['.solony/ROADMAP.md', 'feature.txt']);

    execFileSync('git', ['checkout', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), '# Roadmap\n- [x] **[R1]** First [#1]\n- [ ] **[R2]** Second [#2]\n', 'utf8');
    execFileSync('git', ['add', '.solony/ROADMAP.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'complete r1'], { cwd: tmpDir, stdio: 'ignore' });

    fs.writeFileSync(path.join(tmpDir, 'untracked-note.txt'), 'temp', 'utf8');
    assert.deepEqual(listDirtyRepoPaths(tmpDir), ['untracked-note.txt']);
    fs.rmSync(path.join(tmpDir, 'untracked-note.txt'));

    // Trigger conflict only on .solony/ROADMAP.md and reconcile semantically
    assert.throws(() => execFileSync('git', ['merge', '--no-ff', 'feat/r2'], { cwd: tmpDir, stdio: 'ignore' }));
    const resolved = reconcileSolonyRoadmapMergeConflict(tmpDir, ['.solony/ROADMAP.md']);
    assert.equal(resolved, true);
    const mergedRoadmap = fs.readFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), 'utf8');
    assert.match(mergedRoadmap, /- \[x\] \*\*\[R1\]\*\*/);
    assert.match(mergedRoadmap, /- \[x\] \*\*\[R2\]\*\*/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('ensureGitExclude ignores .solony/board-order.json and .solony/issues.json; ensureRoadmapWorktree strips tags', () => {
  const tmpDir = initTempGitRepo('solony-exclude-wt-');
  try {
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Repo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });

    ensureGitExclude(tmpDir);
    const excludeContent = fs.readFileSync(path.join(tmpDir, '.git', 'info', 'exclude'), 'utf8');
    assert.ok(excludeContent.includes('.solony/board-order.json'));
    assert.ok(excludeContent.includes('.solony/issues.json'));

    const res = ensureRoadmapWorktree(tmpDir, 'R9', '[R9][#32] Make Worktree Merging Resilient');
    assert.ok(res.worktreePath.endsWith('/.solony/worktrees/r9-make-worktree-merging-resilient'));
    assert.equal(res.branchName, 'feat/r9-make-worktree-merging-resilient');
    assert.ok(!res.branchName.includes('r9-r9'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mergeSessionBranch resilience: non-overlapping dirty root auto-stash/pop, overlapping solony reconciliation, overlapping user file rejection & stashDirtyRoot, WRONG_BASE_BRANCH & checkoutBaseBranch, and MERGE_CONFLICT restore', () => {
  const tmpDir = initTempGitRepo('solony-merge-resilience-');
  try {
    fs.mkdirSync(path.join(tmpDir, '.solony', 'sessions'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, 'src-main.txt'), 'v1\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'src-other.txt'), 'other v1\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), '# Roadmap\n- [ ] **[R1]** First [#1]\n- [ ] **[R2]** Second [#2]\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'initial'], { cwd: tmpDir, stdio: 'ignore' });

    // 1) Non-overlapping dirty modified + untracked files on main auto-stash and re-apply
    const wt1 = ensureRoadmapWorktree(tmpDir, 'R1', 'First');
    fs.writeFileSync(path.join(wt1.worktreePath, 'src-main.txt'), 'v2 from r1\n', 'utf8');
    fs.writeFileSync(path.join(wt1.worktreePath, '.solony', 'ROADMAP.md'), '# Roadmap\n- [x] **[R1]** First [#1]\n- [ ] **[R2]** Second [#2]\n', 'utf8');
    execFileSync('git', ['add', '-A'], { cwd: wt1.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'r1 work'], { cwd: wt1.worktreePath, stdio: 'ignore' });

    const conv1 = 'conv-r1';
    fs.writeFileSync(path.join(tmpDir, '.solony', 'sessions', `${conv1}.json`), JSON.stringify({
      conversationId: conv1,
      tier: 'ATOMIC',
      workspaceRoot: wt1.worktreePath,
      worktreePath: wt1.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt1.worktreePath)
    }, null, 2), 'utf8');

    // Dirty non-overlapping file + untracked file + overlapping .solony/ROADMAP.md change on main!
    fs.writeFileSync(path.join(tmpDir, 'src-other.txt'), 'dirty unrelated edit\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, 'scratch-note.txt'), 'untracked scratch\n', 'utf8');
    fs.writeFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), '# Roadmap\n- [ ] **[R1]** First [#1]\n- [x] **[R2]** Second [#2]\n', 'utf8');

    clearSessionGitStateCache();
    const merge1 = mergeSessionBranch(tmpDir, conv1);
    assert.equal(merge1.merged, true);
    assert.equal(merge1.autoStashed, true);
    assert.equal(merge1.autoCommittedSolony, true);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'src-main.txt'), 'utf8').replace(/\r\n/g, '\n'), 'v2 from r1\n');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'src-other.txt'), 'utf8').replace(/\r\n/g, '\n'), 'dirty unrelated edit\n');
    assert.equal(fs.readFileSync(path.join(tmpDir, 'scratch-note.txt'), 'utf8').replace(/\r\n/g, '\n'), 'untracked scratch\n');
    const rmAfter1 = fs.readFileSync(path.join(tmpDir, '.solony', 'ROADMAP.md'), 'utf8');
    assert.match(rmAfter1, /- \[x\] \*\*\[R1\]\*\*/);
    assert.match(rmAfter1, /- \[x\] \*\*\[R2\]\*\*/);
    fs.rmSync(path.join(tmpDir, 'scratch-note.txt'));
    execFileSync('git', ['checkout', '--', 'src-other.txt'], { cwd: tmpDir, stdio: 'ignore' });

    // 2) Overlapping dirty user file throws DIRTY_CANONICAL_ROOT; stashDirtyRoot recovers
    const wt2 = ensureRoadmapWorktree(tmpDir, 'R3', 'Overlap');
    fs.writeFileSync(path.join(wt2.worktreePath, 'src-other.txt'), 'from r3\n', 'utf8');
    execFileSync('git', ['add', 'src-other.txt'], { cwd: wt2.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'r3 edit'], { cwd: wt2.worktreePath, stdio: 'ignore' });
    const conv2 = 'conv-r3';
    fs.writeFileSync(path.join(tmpDir, '.solony', 'sessions', `${conv2}.json`), JSON.stringify({
      conversationId: conv2,
      tier: 'ATOMIC',
      workspaceRoot: wt2.worktreePath,
      worktreePath: wt2.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt2.worktreePath)
    }, null, 2), 'utf8');

    fs.writeFileSync(path.join(tmpDir, 'src-other.txt'), 'local conflict dirty\n', 'utf8');
    clearSessionGitStateCache();
    assert.throws(() => mergeSessionBranch(tmpDir, conv2), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.DIRTY_CANONICAL_ROOT);
      assert.deepEqual(err.details.overlappingFiles, ['src-other.txt']);
      return true;
    });

    const merge2 = mergeSessionBranch(tmpDir, conv2, { stashDirtyRoot: true });
    assert.equal(merge2.merged, true);
    assert.equal(merge2.stashPreserved, true);
    assert.equal(fs.readFileSync(path.join(tmpDir, 'src-other.txt'), 'utf8').replace(/\r\n/g, '\n'), 'from r3\n');

    // 3) WRONG_BASE_BRANCH & checkoutBaseBranch
    const wt3 = ensureRoadmapWorktree(tmpDir, 'R4', 'WrongBase');
    fs.writeFileSync(path.join(wt3.worktreePath, 'r4.txt'), 'r4 content\n', 'utf8');
    execFileSync('git', ['add', 'r4.txt'], { cwd: wt3.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'r4 commit'], { cwd: wt3.worktreePath, stdio: 'ignore' });
    const conv3 = 'conv-r4';
    fs.writeFileSync(path.join(tmpDir, '.solony', 'sessions', `${conv3}.json`), JSON.stringify({
      conversationId: conv3,
      tier: 'ATOMIC',
      workspaceRoot: wt3.worktreePath,
      worktreePath: wt3.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt3.worktreePath)
    }, null, 2), 'utf8');

    execFileSync('git', ['checkout', '-b', 'side-branch'], { cwd: tmpDir, stdio: 'ignore' });
    clearSessionGitStateCache();
    assert.throws(() => mergeSessionBranch(tmpDir, conv3), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.WRONG_BASE_BRANCH);
      assert.equal(err.details.baseBranch, 'main');
      assert.equal(err.details.currentBranch, 'side-branch');
      return true;
    });

    const merge3 = mergeSessionBranch(tmpDir, conv3, { checkoutBaseBranch: true });
    assert.equal(merge3.merged, true);
    assert.equal(execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: tmpDir, encoding: 'utf8' }).trim(), 'main');

    // 4) MERGE_CONFLICT restores auto-stashed non-overlapping dirty files on main
    const wt4 = ensureRoadmapWorktree(tmpDir, 'R5', 'TrueConflict');
    fs.writeFileSync(path.join(wt4.worktreePath, 'src-main.txt'), 'conflicting branch edit\n', 'utf8');
    execFileSync('git', ['add', 'src-main.txt'], { cwd: wt4.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'r5 conflict'], { cwd: wt4.worktreePath, stdio: 'ignore' });
    const conv4 = 'conv-r5';
    fs.writeFileSync(path.join(tmpDir, '.solony', 'sessions', `${conv4}.json`), JSON.stringify({
      conversationId: conv4,
      tier: 'ATOMIC',
      workspaceRoot: wt4.worktreePath,
      worktreePath: wt4.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt4.worktreePath)
    }, null, 2), 'utf8');

    fs.writeFileSync(path.join(tmpDir, 'src-main.txt'), 'conflicting main edit\n', 'utf8');
    execFileSync('git', ['add', 'src-main.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'main conflict edit'], { cwd: tmpDir, stdio: 'ignore' });

    fs.writeFileSync(path.join(tmpDir, 'r4.txt'), 'kept across failed merge\n', 'utf8');
    clearSessionGitStateCache();
    assert.throws(() => mergeSessionBranch(tmpDir, conv4), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.MERGE_CONFLICT);
      return true;
    });
    assert.equal(fs.readFileSync(path.join(tmpDir, 'r4.txt'), 'utf8').replace(/\r\n/g, '\n'), 'kept across failed merge\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R17.1 (#48) resolveSessionGitState, commitSessionChanges & pushSessionBranch - Happy Path: inspects live main post-prune, commits on main, tracks unpushed commits, and pushes to origin', async () => {
  const coreMod = await import('../src/core/solony-core.mjs');
  assert.equal(typeof coreMod.pushSessionBranch, 'function');

  const tmpDir = initTempGitRepo('solony-r17-main-local-');
  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r17-main-remote-'));
  try {
    execFileSync('git', ['init', '--bare', '-b', 'main'], { cwd: remoteDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', remoteDir], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: tmpDir, stdio: 'ignore' });

    const wt = ensureRoadmapWorktree(tmpDir, 'R17', 'Commit Push Main');
    fs.writeFileSync(path.join(wt.worktreePath, 'feature.txt'), 'worktree change\n', 'utf8');
    execFileSync('git', ['add', 'feature.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(r17): add feature'], { cwd: wt.worktreePath, stdio: 'ignore' });

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-r17-postprune';
    fs.writeFileSync(path.join(sessionsDir, `${convId}.json`), JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      title: '[R17] Commit Push Main',
      roadmapItemId: 'R17',
      workspaceRoot: normalizePath(tmpDir),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: getGitMetadata(wt.worktreePath)
    }, null, 2), 'utf8');

    mergeSessionBranch(tmpDir, convId);
    const cleaned = cleanupSessionWorktree(tmpDir, convId);
    assert.equal(cleaned.session.git.worktreeCleaned, true);

    // 1. Live post-prune state reflects unpushed commits on main relative to origin/main
    const postPruneLive = resolveSessionGitState(cleaned.session);
    assert.equal(postPruneLive.branch, 'main');
    assert.equal(postPruneLive.worktreeCleaned, true);
    assert.equal(postPruneLive.cleanedBranch, wt.branchName);
    assert.equal(postPruneLive.uncommittedFiles, 0);
    assert.ok(postPruneLive.aheadCount >= 1);
    assert.equal(postPruneLive.unpushedCommits, postPruneLive.aheadCount);
    const aheadAfterMerge = postPruneLive.aheadCount;

    // 2. Uncommitted change on main is surfaced live even though worktreeCleaned is true
    fs.writeFileSync(path.join(tmpDir, 'followup.txt'), 'main hotfix\n', 'utf8');
    const dirtyLive = resolveSessionGitState(cleaned.session);
    assert.equal(dirtyLive.worktreeCleaned, true);
    assert.equal(dirtyLive.cleanedBranch, wt.branchName);
    assert.equal(dirtyLive.uncommittedFiles, 1);
    assert.ok(dirtyLive.dirtyFiles.some((df) => df.path === 'followup.txt'));

    // 3. Committing on main preserves worktreeCleaned & cleanedBranch and increments aheadCount
    const commitRes = commitSessionChanges(tmpDir, convId, { commitMessage: 'fix(r17): follow up on main' });
    assert.equal(commitRes.branch, 'main');
    assert.equal(commitRes.session.git.worktreeCleaned, true);
    assert.equal(commitRes.session.git.cleanedBranch, wt.branchName);
    assert.equal(commitRes.session.git.uncommittedFiles, 0);
    assert.equal(commitRes.session.git.aheadCount, aheadAfterMerge + 1);
    assert.equal(commitRes.session.git.unpushedCommits, aheadAfterMerge + 1);

    // 4. Pushing main to origin resets unpushed count to 0 while preserving pruned state
    const pushRes = pushSessionBranch(tmpDir, convId);
    assert.equal(pushRes.conversationId, convId);
    assert.equal(pushRes.branch, 'main');
    assert.equal(pushRes.remote, 'origin');
    assert.equal(pushRes.pushed, true);
    assert.equal(pushRes.session.git.worktreeCleaned, true);
    assert.equal(pushRes.session.git.cleanedBranch, wt.branchName);
    assert.equal(pushRes.session.git.aheadCount, 0);
    assert.equal(pushRes.session.git.unpushedCommits, 0);

    const localHead = execFileSync('git', ['-C', tmpDir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
    const remoteHead = execFileSync('git', ['-C', remoteDir, 'rev-parse', 'refs/heads/main'], { encoding: 'utf8' }).trim();
    assert.equal(remoteHead, localHead);

    const syncedState = resolveSessionGitState(pushRes.session);
    assert.equal(syncedState.aheadCount, 0);
    assert.equal(syncedState.unpushedCommits, 0);
    assert.equal(syncedState.uncommittedFiles, 0);
    assert.equal(syncedState.worktreeCleaned, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});

test('R17.1 (#48) pushSessionBranch - Failure Path 1 & 2: validates input types, missing remote, and rejected push', () => {
  assert.throws(() => pushSessionBranch('', 'sess-1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => pushSessionBranch('C:/tmp', ''), {
    name: 'TypeError',
    message: /CRITICAL: conversationId must be a non-empty string\./
  });
  assert.throws(() => pushSessionBranch('C:/tmp', 'sess-1', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => pushSessionBranch('C:/tmp', 'sess-1', { remote: '' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.remote must be a non-empty string when provided\./
  });
  assert.throws(() => pushSessionBranch('C:/tmp', 'sess-1', { remote: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.remote must be a non-empty string when provided\./
  });

  const tmpDir = initTempGitRepo('solony-r17-push-fail-');
  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r17-push-fail-remote-'));
  const otherClone = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r17-push-fail-clone-'));
  try {
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    const convId = 'sess-r17-push-fail';
    fs.writeFileSync(path.join(sessionsDir, `${convId}.json`), JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      workspaceRoot: normalizePath(tmpDir),
      isLinkedWorktree: false,
      git: getGitMetadata(tmpDir)
    }, null, 2), 'utf8');

    // Failure Path 1: Missing origin remote
    assert.throws(() => pushSessionBranch(tmpDir, convId), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.GIT_ERROR);
      assert.match(err.message, /CRITICAL: Git remote 'origin' is not configured/);
      return true;
    });

    // Failure Path 2: Non-fast-forward rejected push
    execFileSync('git', ['init', '--bare', '-b', 'main'], { cwd: remoteDir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', remoteDir], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['push', '-u', 'origin', 'main'], { cwd: tmpDir, stdio: 'ignore' });

    execFileSync('git', ['clone', remoteDir, otherClone], { stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'other@example.com'], { cwd: otherClone, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Other User'], { cwd: otherClone, stdio: 'ignore' });
    fs.writeFileSync(path.join(otherClone, 'upstream.txt'), 'remote ahead\n', 'utf8');
    execFileSync('git', ['add', 'upstream.txt'], { cwd: otherClone, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'remote commit'], { cwd: otherClone, stdio: 'ignore' });
    execFileSync('git', ['push', 'origin', 'main'], { cwd: otherClone, stdio: 'ignore' });

    fs.writeFileSync(path.join(tmpDir, 'local.txt'), 'diverged local\n', 'utf8');
    execFileSync('git', ['add', 'local.txt'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'local diverged commit'], { cwd: tmpDir, stdio: 'ignore' });

    assert.throws(() => pushSessionBranch(tmpDir, convId), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.GIT_ERROR);
      assert.match(err.message, /CRITICAL: Failed to push 'main' to 'origin'/);
      return true;
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
    fs.rmSync(otherClone, { recursive: true, force: true });
  }
});

test('cleanupBrokenWorktreeDir & ensureRoadmapWorktreeAsync (R31 / #63) - Happy Path: removes empty half-initialized dir, provisions worktree non-blockingly, and reuses existing worktree', async () => {
  const tmpDir = initTempGitRepo('solony-r31-async-wt-');
  try {
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# R31\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpDir, stdio: 'ignore' });

    // Pre-create an empty half-initialized directory lacking .git to simulate an interrupted prior launch
    const brokenDir = path.join(tmpDir, '.solony', 'worktrees', 'r31-make-worker-launch-non-blocking');
    fs.mkdirSync(brokenDir, { recursive: true });
    assert.equal(cleanupBrokenWorktreeDir(brokenDir), true);
    assert.equal(fs.existsSync(brokenDir), false);

    // Non-empty directory without .git is NOT removed
    const populatedDir = path.join(tmpDir, 'keep-me');
    fs.mkdirSync(populatedDir, { recursive: true });
    fs.writeFileSync(path.join(populatedDir, 'note.txt'), 'keep\n', 'utf8');
    assert.equal(cleanupBrokenWorktreeDir(populatedDir), false);
    assert.equal(fs.existsSync(populatedDir), true);

    // Recreate empty broken worktree dir right before ensureRoadmapWorktreeAsync to prove automatic recovery
    fs.mkdirSync(brokenDir, { recursive: true });
    let timerFiredWhileRunning = false;
    const timer = setTimeout(() => {
      timerFiredWhileRunning = true;
    }, 1);

    const wt = await ensureRoadmapWorktreeAsync(tmpDir, 'R31', 'Make Worker Launch Non-Blocking [#63]');
    clearTimeout(timer);
    assert.equal(wt.isLinkedWorktree, true);
    assert.equal(wt.branchName, 'feat/r31-make-worker-launch-non-blocking');
    assert.ok(fs.existsSync(path.join(wt.worktreePath, '.git')));
    assert.equal(wt.git.branch, 'feat/r31-make-worker-launch-non-blocking');
    assert.equal(timerFiredWhileRunning, true, 'event loop timers must run while async git worktree add executes');

    // Valid linked worktree is preserved by cleanupBrokenWorktreeDir and reused by ensureRoadmapWorktreeAsync
    assert.equal(cleanupBrokenWorktreeDir(wt.worktreePath), false);
    const reused = await ensureRoadmapWorktreeAsync(tmpDir, 'R31', 'Make Worker Launch Non-Blocking [#63]');
    assert.equal(reused.worktreePath, wt.worktreePath);
    assert.equal(reused.isLinkedWorktree, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('cleanupBrokenWorktreeDir & ensureRoadmapWorktreeAsync (R31 / #63) - Failure Paths 1 & 2: invalid arguments throw TypeError/Error', async () => {
  assert.throws(() => cleanupBrokenWorktreeDir(''), {
    name: 'TypeError',
    message: /CRITICAL: worktreePath must be a non-empty string\./
  });
  assert.throws(() => cleanupBrokenWorktreeDir(null), {
    name: 'TypeError',
    message: /CRITICAL: worktreePath must be a non-empty string\./
  });

  await assert.rejects(
    () => ensureRoadmapWorktreeAsync('', 'R31', 'Title'),
    { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ }
  );
  await assert.rejects(
    () => ensureRoadmapWorktreeAsync(path.join(os.tmpdir(), 'nonexistent-r31-dir-99999'), 'R31', 'Title'),
    { name: 'Error', message: /CRITICAL: canonicalRoot does not exist/ }
  );
  await assert.rejects(
    () => ensureRoadmapWorktreeAsync(os.tmpdir(), 'R31', 'Title', { execFileFn: 'not-a-fn' }),
    { name: 'TypeError', message: /CRITICAL: options\.execFileFn must be a function when provided\./ }
  );
});
