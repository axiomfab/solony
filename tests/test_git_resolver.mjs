import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  normalizePath,
  resolveCanonicalRoot,
  getGitMetadata,
  ensureGitExclude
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
