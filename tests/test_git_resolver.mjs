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
  ensureRoadmapWorktree
} from '../src/core/git-resolver.mjs';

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
