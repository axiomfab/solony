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
  ensureRoadmapWorktree,
  commitSessionChanges,
  mergeSessionBranch,
  cleanupSessionWorktree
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
