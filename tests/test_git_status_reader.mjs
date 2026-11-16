import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  getGitMetadata,
  getGitMetadataAsync,
  resolveSessionGitState,
  resolveSessionGitStateAsync
} from '../src/core/git-status-reader.mjs';

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

function createRepoOnFeatureBranch() {
  const dir = mkdtempSync(join(tmpdir(), 'solony-status-reader-'));
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'user.name', 'Solony Test');
  git(dir, 'config', 'commit.gpgsign', 'false');
  writeFileSync(join(dir, 'a.txt'), 'base\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feat/r33');
  writeFileSync(join(dir, 'b.txt'), 'feature\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feature work');
  writeFileSync(join(dir, 'dirty.txt'), 'uncommitted\n');
  return dir;
}

test('getGitMetadataAsync & resolveSessionGitStateAsync - Happy Path: non-blocking probes match the sync results exactly', async () => {
  const dir = createRepoOnFeatureBranch();
  try {
    const syncMeta = getGitMetadata(dir);
    assert.equal(syncMeta.branch, 'feat/r33');
    assert.equal(syncMeta.aheadCount, 1);
    assert.equal(syncMeta.uncommittedFiles, 1);
    assert.deepEqual(await getGitMetadataAsync(dir), syncMeta);

    const sess = { conversationId: 'c1', isLinkedWorktree: true, worktreePath: dir, git: { branch: 'feat/r33' } };
    assert.deepEqual(await resolveSessionGitStateAsync(sess), resolveSessionGitState(sess));

    const rootSess = { conversationId: 'c2', isLinkedWorktree: false, workspaceRoot: dir, git: { branch: 'feat/r33' } };
    assert.deepEqual(await resolveSessionGitStateAsync(rootSess), resolveSessionGitState(rootSess));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getGitMetadataAsync & resolveSessionGitStateAsync - Failure Path 1: invalid inputs reject with TypeError/Error', async () => {
  await assert.rejects(getGitMetadataAsync(''), { name: 'TypeError', message: /CRITICAL: worktreePath must be a non-empty string/ });
  await assert.rejects(getGitMetadataAsync('C:/nonexistent_solony_status_reader_999'), { name: 'Error', message: /does not exist on disk/ });
  await assert.rejects(resolveSessionGitStateAsync(null), { name: 'TypeError', message: /CRITICAL: sess must be a non-null object/ });
  await assert.rejects(getGitMetadataAsync(tmpdir(), { execFileFn: 'git' }), { name: 'TypeError', message: /execFileFn must be a function/ });
});

test('getGitMetadataAsync - Failure Path 2: failing git subprocesses degrade to safe defaults like the sync driver', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-status-reader-fail-'));
  try {
    const calls = [];
    const failingExecFile = (file, args, _opts, cb) => {
      calls.push([file, ...args]);
      setImmediate(() => cb(Object.assign(new Error('git: not a repository'), { code: 128 }), '', 'fatal'));
    };
    const meta = await getGitMetadataAsync(dir, { execFileFn: failingExecFile });
    assert.equal(meta.branch, 'main');
    assert.equal(meta.uncommittedFiles, 0);
    assert.equal(meta.lastCommit, '');
    assert.equal(meta.aheadCount, 0);
    assert.ok(calls.length >= 3);
    assert.ok(calls.every((c) => c[0] === 'git'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
