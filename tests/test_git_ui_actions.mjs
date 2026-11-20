import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  GIT_ERROR_CODES,
  GIT_UI_ACTIONS,
  applyScopedGitActionCacheInvalidation,
  assertSessionGitActionUnlocked,
  cleanupSessionWorktreeAsync,
  commitSessionChangesAsync,
  ensureGitExclude,
  ensureRoadmapWorktree,
  getGitMetadata,
  getWorkspaceBoardState,
  initWorkspace,
  markSessionResolvingMergeConflict,
  mergeSessionBranchAsync,
  mergeSessionWithAutoConflictResolutionAsync,
  normalizePath,
  pushSessionBranchAsync,
  refreshSessionGitAfterCommitAsync,
  resetHydrationState,
  resolveSessionGitForRead,
  runScopedGitBoardMutationAsync,
  waitForHydrationIdle
} from '../src/core/solony-core.mjs';

const gitSync = (cwd, ...args) =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

function createRepoWithRemote(prefix = 'solony-r26-repo-') {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const remoteDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}remote-`));
  gitSync(remoteDir, 'init', '--bare', '-b', 'main');
  gitSync(rootDir, 'init', '-q', '-b', 'main');
  gitSync(rootDir, 'config', 'user.email', 'test@example.com');
  gitSync(rootDir, 'config', 'user.name', 'Solony Test');
  gitSync(rootDir, 'config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(rootDir, 'README.md'), '# Main\n', 'utf8');
  gitSync(rootDir, 'add', '-A');
  gitSync(rootDir, 'commit', '-q', '-m', 'Initial commit');
  gitSync(rootDir, 'remote', 'add', 'origin', remoteDir);
  gitSync(rootDir, 'push', '-u', 'origin', 'main');
  ensureGitExclude(rootDir);
  return { rootDir, remoteDir };
}

function writeAtomicSession(rootDir, convId, fields = {}) {
  const sessionsDir = path.join(rootDir, '.solony', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const record = {
    schemaVersion: '0.2.0',
    conversationId: convId,
    tier: 'ATOMIC',
    workspaceRoot: normalizePath(rootDir),
    isLinkedWorktree: false,
    worktreePath: null,
    git: { branch: 'main', uncommittedFiles: 0 },
    ...fields
  };
  const sessionFile = path.join(sessionsDir, `${convId}.json`);
  fs.writeFileSync(sessionFile, JSON.stringify(record, null, 2), 'utf8');
  return { sessionFile, record };
}

test('commitSessionChangesAsync & pushSessionBranchAsync (R26 / #59) - Happy Path: commits and pushes non-blockingly while keeping event loop responsive', async () => {
  const { rootDir, remoteDir } = createRepoWithRemote('solony-r26-cp-');
  try {
    const wt = ensureRoadmapWorktree(rootDir, 'R26', 'Async Commit Push');
    const convId = 'conv-r26-cp';
    writeAtomicSession(rootDir, convId, {
      title: '[R26] Async Commit Push',
      roadmapItemId: 'R26',
      isLinkedWorktree: true,
      worktreePath: wt.worktreePath,
      git: getGitMetadata(wt.worktreePath)
    });

    fs.writeFileSync(path.join(wt.worktreePath, 'feature.mjs'), 'export const fast = true;\n', 'utf8');

    const spawnedCommands = [];
    let timerTicks = 0;
    const tickTimer = setInterval(() => {
      timerTicks += 1;
    }, 1);

    const wrappedExecFile = (file, args, opts, cb) => {
      spawnedCommands.push(args.join(' '));
      return execFile(file, args, opts, (err, stdout, stderr) => {
        setTimeout(() => cb(err, stdout, stderr), 5);
      });
    };

    try {
      const commitRes = await commitSessionChangesAsync(rootDir, convId, {
        commitMessage: 'feat(r26): non-blocking commit',
        execFileFn: wrappedExecFile
      });
      assert.equal(commitRes.conversationId, convId);
      assert.equal(commitRes.branch, wt.branchName);
      assert.equal(commitRes.commitMessage, 'feat(r26): non-blocking commit');
      assert.equal(commitRes.pushed, false);
      assert.equal(commitRes.session.git.uncommittedFiles, 0);
      assert.equal(commitRes.session.git.aheadCount, 1);
      assert.ok(timerTicks >= 1, 'event loop ticks must advance while async git commit executes');
      assert.ok(
        spawnedCommands.filter((c) => c.includes('status --porcelain')).length <= 2,
        'should avoid redundant full pre-commit git metadata scan'
      );

      const ticksBeforePush = timerTicks;
      const pushRes = await pushSessionBranchAsync(rootDir, convId, { execFileFn: wrappedExecFile });
      assert.equal(pushRes.pushed, true);
      assert.equal(pushRes.remote, 'origin');
      assert.equal(pushRes.branch, wt.branchName);
      assert.ok(timerTicks > ticksBeforePush, 'event loop ticks must advance while async git push executes');

      const wtHead = gitSync(wt.worktreePath, 'rev-parse', 'HEAD').trim();
      const remoteHead = gitSync(remoteDir, 'rev-parse', `refs/heads/${wt.branchName}`).trim();
      assert.equal(remoteHead, wtHead);
    } finally {
      clearInterval(tickTimer);
    }
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});

test('commitSessionChangesAsync & pushSessionBranchAsync (R26 / #59) - Failure Paths 1 & 2: validate inputs and surface clean/missing-remote errors', async () => {
  await assert.rejects(() => commitSessionChangesAsync('', 'c1'), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  await assert.rejects(() => commitSessionChangesAsync('C:/tmp', 'c1', { execFileFn: 'nope' }), { name: 'TypeError', message: /CRITICAL: options\.execFileFn/ });
  await assert.rejects(() => pushSessionBranchAsync('', 'c1'), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  await assert.rejects(() => pushSessionBranchAsync('C:/tmp', 'c1', { remote: '' }), { name: 'TypeError', message: /CRITICAL: options\.remote/ });
  await assert.rejects(() => pushSessionBranchAsync('C:/tmp', 'c1', { execFileFn: 42 }), { name: 'TypeError', message: /CRITICAL: options\.execFileFn/ });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r26-cp-fail-'));
  try {
    gitSync(dir, 'init', '-q', '-b', 'main');
    gitSync(dir, 'config', 'user.email', 'test@example.com');
    gitSync(dir, 'config', 'user.name', 'Solony Test');
    fs.writeFileSync(path.join(dir, 'README.md'), '# Clean\n', 'utf8');
    gitSync(dir, 'add', '-A');
    gitSync(dir, 'commit', '-q', '-m', 'init');
    writeAtomicSession(dir, 'conv-clean', { git: getGitMetadata(dir) });

    await assert.rejects(() => commitSessionChangesAsync(dir, 'conv-clean'), {
      name: 'Error',
      message: /0 uncommitted files/
    });
    await assert.rejects(() => pushSessionBranchAsync(dir, 'conv-clean'), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.GIT_ERROR);
      assert.match(err.message, /not configured/);
      return true;
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('mergeSessionBranchAsync & cleanupSessionWorktreeAsync (R26 / #59) - Happy Path: merges with unrelated dirty root auto-stash and prunes worktree while tracking unpushed main commits', async () => {
  const { rootDir, remoteDir } = createRepoWithRemote('solony-r26-mc-');
  try {
    const wt = ensureRoadmapWorktree(rootDir, 'R26', 'Async Merge Cleanup');
    const convId = 'conv-r26-mc';
    fs.writeFileSync(path.join(wt.worktreePath, 'deliverable.txt'), 'async merge ok\n', 'utf8');
    gitSync(wt.worktreePath, 'add', '-A');
    gitSync(wt.worktreePath, 'commit', '-q', '-m', 'feat(r26): deliverable');

    writeAtomicSession(rootDir, convId, {
      title: '[R26] Async Merge Cleanup',
      roadmapItemId: 'R26',
      isLinkedWorktree: true,
      worktreePath: wt.worktreePath,
      git: getGitMetadata(wt.worktreePath)
    });

    // Unrelated dirty file in canonical root should auto-stash and re-apply cleanly.
    fs.writeFileSync(path.join(rootDir, 'notes.tmp.txt'), 'keep me\n', 'utf8');

    const mergeRes = await mergeSessionBranchAsync(rootDir, convId);
    assert.equal(mergeRes.merged, true);
    assert.equal(mergeRes.autoStashed, true);
    assert.equal(mergeRes.session.git.isMerged, true);
    assert.equal(mergeRes.session.git.aheadCount, 0);
    assert.equal(fs.readFileSync(path.join(rootDir, 'deliverable.txt'), 'utf8').replace(/\r\n/g, '\n'), 'async merge ok\n');
    assert.equal(fs.readFileSync(path.join(rootDir, 'notes.tmp.txt'), 'utf8').replace(/\r\n/g, '\n'), 'keep me\n');

    fs.rmSync(path.join(rootDir, 'notes.tmp.txt'));

    const cleanupRes = await cleanupSessionWorktreeAsync(rootDir, convId);
    assert.equal(cleanupRes.worktreeRemoved, true);
    assert.equal(cleanupRes.branchDeleted, true);
    assert.equal(cleanupRes.branch, 'main');
    assert.equal(cleanupRes.cleanedBranch, wt.branchName);
    assert.equal(cleanupRes.session.git.worktreeCleaned, true);
    assert.equal(cleanupRes.session.git.cleanedBranch, wt.branchName);
    assert.ok(cleanupRes.session.git.aheadCount >= 1);
    assert.ok(cleanupRes.session.git.unpushedCommits >= 1);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});

test('mergeSessionBranchAsync & cleanupSessionWorktreeAsync (R26 / #59) - Failure Paths 1 & 2: validate inputs, reject conflicts cleanly, and reject unmerged/dirty cleanup', async () => {
  await assert.rejects(() => mergeSessionBranchAsync('', 'c1'), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  await assert.rejects(() => mergeSessionBranchAsync('C:/tmp', 'c1', { execFileFn: 'bad' }), { name: 'TypeError', message: /CRITICAL: options\.execFileFn/ });
  await assert.rejects(() => cleanupSessionWorktreeAsync('', 'c1'), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  await assert.rejects(() => cleanupSessionWorktreeAsync('C:/tmp', 'c1', null), { name: 'TypeError', message: /CRITICAL: options must be a non-array object/ });

  const { rootDir, remoteDir } = createRepoWithRemote('solony-r26-mc-fail-');
  try {
    const wt = ensureRoadmapWorktree(rootDir, 'R26', 'Conflict Async');
    const convId = 'conv-r26-conflict';
    fs.writeFileSync(path.join(wt.worktreePath, 'README.md'), '# Branch Conflict\n', 'utf8');
    gitSync(wt.worktreePath, 'add', 'README.md');
    gitSync(wt.worktreePath, 'commit', '-q', '-m', 'branch edit');
    writeAtomicSession(rootDir, convId, {
      isLinkedWorktree: true,
      worktreePath: wt.worktreePath,
      git: getGitMetadata(wt.worktreePath)
    });

    // Unmerged cleanup must fail
    await assert.rejects(() => cleanupSessionWorktreeAsync(rootDir, convId), { name: 'Error', message: /not merged/ });

    // Conflicting edit on main -> MERGE_CONFLICT and clean rollback
    fs.writeFileSync(path.join(rootDir, 'README.md'), '# Main Conflict\n', 'utf8');
    gitSync(rootDir, 'add', 'README.md');
    gitSync(rootDir, 'commit', '-q', '-m', 'main edit');

    await assert.rejects(() => mergeSessionBranchAsync(rootDir, convId), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.MERGE_CONFLICT);
      return true;
    });
    assert.equal(getGitMetadata(rootDir).uncommittedFiles, 0);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});

test('refreshSessionGitAfterCommitAsync (R26 / #59) - Happy Path & Failure Paths', async () => {
  await assert.rejects(() => refreshSessionGitAfterCommitAsync('', 'C:/tmp'), { name: 'TypeError', message: /CRITICAL: sessionFile/ });
  await assert.rejects(() => refreshSessionGitAfterCommitAsync('C:/tmp/s.json', ''), { name: 'TypeError', message: /CRITICAL: targetDir/ });
  await assert.rejects(() => refreshSessionGitAfterCommitAsync('C:/tmp/s.json', 'C:/tmp', null), { name: 'TypeError', message: /CRITICAL: options must be a plain object/ });
  await assert.rejects(() => refreshSessionGitAfterCommitAsync('C:/tmp/s.json', 'C:/tmp', { execFileFn: 99 }), { name: 'TypeError', message: /CRITICAL: options\.execFileFn/ });

  resetHydrationState();
  const { rootDir, remoteDir } = createRepoWithRemote('solony-r26-refresh-');
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r26-refresh-other-'));
  try {
    const { sessionFile } = writeAtomicSession(rootDir, 'conv-refresh', {
      git: { branch: 'main', uncommittedFiles: 1, lastCommit: 'stale' }
    });
    const otherSess = {
      conversationId: 'conv-other-ws',
      workspaceRoot: normalizePath(otherDir),
      isLinkedWorktree: false,
      git: { branch: 'main', lastCommit: 'other123' }
    };
    resolveSessionGitForRead(otherSess, { isWorking: false, hydration: 'sync', resolveSync: () => otherSess.git });

    await refreshSessionGitAfterCommitAsync(sessionFile, rootDir);
    const updated = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(updated.git.uncommittedFiles, 0);
    assert.match(updated.git.lastCommit, /Initial commit/);

    // Primed entry serves sync reads immediately without re-probing, and unrelated workspace remains warm.
    assert.equal(
      resolveSessionGitForRead(updated, { isWorking: false, hydration: 'sync', resolveSync: () => { throw new Error('must hit primed cache'); } }).cold,
      false
    );
    assert.equal(
      resolveSessionGitForRead(otherSess, { isWorking: false, hydration: 'sync', resolveSync: () => { throw new Error('must preserve unrelated ws'); } }).cold,
      false
    );
  } finally {
    resetHydrationState();
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
    fs.rmSync(otherDir, { recursive: true, force: true });
  }
});

test('applyScopedGitActionCacheInvalidation & runScopedGitBoardMutationAsync (R26 / #59) - Happy Path: scopes invalidation per action, primes target card, and never wipes unrelated siblings/workspaces', async () => {
  resetHydrationState();
  const { rootDir: wsA, remoteDir: remoteA } = createRepoWithRemote('solony-r26-wsa-');
  const { rootDir: wsB, remoteDir: remoteB } = createRepoWithRemote('solony-r26-wsb-');
  try {
    initWorkspace(wsA, { workspaceId: 'ws-a', name: 'Workspace A', description: '' });
    initWorkspace(wsB, { workspaceId: 'ws-b', name: 'Workspace B', description: '' });
    // Pre-seed issues.json so getWorkspaceBoardState(..., { hydration: 'background' }) doesn't mark issuesCold.
    fs.writeFileSync(path.join(wsA, '.solony', 'issues.json'), '[]', 'utf8');
    fs.writeFileSync(path.join(wsB, '.solony', 'issues.json'), '[]', 'utf8');

    const wt1 = ensureRoadmapWorktree(wsA, 'R26', 'Primary Worker');
    const wt2 = ensureRoadmapWorktree(wsA, 'R27', 'Sibling Worker');
    const wtB = ensureRoadmapWorktree(wsB, 'R1', 'Other Portfolio Worker');

    const { record: s1 } = writeAtomicSession(wsA, 'conv-wt1', {
      title: '[R26] Primary Worker',
      roadmapItemId: 'R26',
      isLinkedWorktree: true,
      worktreePath: wt1.worktreePath,
      git: getGitMetadata(wt1.worktreePath)
    });
    const { record: s2 } = writeAtomicSession(wsA, 'conv-wt2', {
      title: '[R27] Sibling Worker',
      roadmapItemId: 'R27',
      isLinkedWorktree: true,
      worktreePath: wt2.worktreePath,
      git: getGitMetadata(wt2.worktreePath)
    });
    const { record: sB } = writeAtomicSession(wsB, 'conv-wtb', {
      title: '[R1] Other Portfolio Worker',
      roadmapItemId: 'R1',
      isLinkedWorktree: true,
      worktreePath: wtB.worktreePath,
      git: getGitMetadata(wtB.worktreePath)
    });

    // Warm all caches in both workspaces.
    getWorkspaceBoardState(wsA, { hydration: 'sync' });
    getWorkspaceBoardState(wsB, { hydration: 'sync' });

    // 1. COMMIT in isolated wt1: updates conv-wt1 immediately, keeps wt2 AND wsB warm!
    fs.writeFileSync(path.join(wt1.worktreePath, 'work.txt'), 'committed\n', 'utf8');
    const boardAfterCommit = await runScopedGitBoardMutationAsync(wsA, GIT_UI_ACTIONS.COMMIT, {
      conversationId: 'conv-wt1',
      commitMessage: 'feat(r26): scoped work'
    });
    const card1Commit = boardAfterCommit.atomicProjects.find((p) => p.conversationId === 'conv-wt1');
    assert.equal(card1Commit.git.uncommittedFiles, 0);
    assert.equal(card1Commit.git.aheadCount, 1);
    assert.equal(card1Commit.git.provisional, undefined);
    assert.equal(boardAfterCommit.hydrating, false, 'primed conv-wt1 + warm wt2 need zero hydration');
    assert.equal(resolveSessionGitForRead(s2, { isWorking: false, hydration: 'sync', workspaceRoot: wsA, resolveSync: () => { throw new Error('wt2 evicted unexpectedly'); } }).cold, false);
    assert.equal(resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => { throw new Error('wsB evicted unexpectedly'); } }).cold, false);

    // 2. PUSH in isolated wt1: keeps wt2 AND wsB warm!
    const boardAfterPush = await runScopedGitBoardMutationAsync(wsA, GIT_UI_ACTIONS.PUSH, {
      conversationId: 'conv-wt1'
    });
    assert.equal(boardAfterPush.hydrating, false);
    assert.equal(resolveSessionGitForRead(s2, { isWorking: false, hydration: 'sync', workspaceRoot: wsA, resolveSync: () => { throw new Error('wt2 evicted unexpectedly on push'); } }).cold, false);
    assert.equal(resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => { throw new Error('wsB evicted unexpectedly on push'); } }).cold, false);

    // 3. MERGE wt1 -> main in wsA: conv-wt1 is immediately primed (isMerged: true), wt2 invalidates & hydrates in background without blocking, wsB stays warm!
    const boardAfterMerge = await runScopedGitBoardMutationAsync(wsA, GIT_UI_ACTIONS.MERGE, {
      conversationId: 'conv-wt1'
    });
    const card1Merge = boardAfterMerge.atomicProjects.find((p) => p.conversationId === 'conv-wt1');
    assert.equal(card1Merge.git.isMerged, true);
    assert.equal(card1Merge.git.provisional, undefined);
    assert.equal(boardAfterMerge.hydrating, true, 'sibling wt2 in wsA re-hydrates asynchronously after main moved');
    assert.equal(resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => { throw new Error('wsB evicted unexpectedly on merge'); } }).cold, false);
    await waitForHydrationIdle();

    // 4. CLEANUP wt1 in wsA: conv-wt1 primed on main (worktreeCleaned: true), wt2 and wsB stay warm!
    const boardAfterCleanup = await runScopedGitBoardMutationAsync(wsA, GIT_UI_ACTIONS.CLEANUP, {
      conversationId: 'conv-wt1'
    });
    const card1Cleanup = boardAfterCleanup.atomicProjects.find((p) => p.conversationId === 'conv-wt1');
    assert.equal(card1Cleanup.git.worktreeCleaned, true);
    assert.equal(card1Cleanup.git.branch, 'main');
    assert.equal(card1Cleanup.git.provisional, undefined);
    assert.equal(boardAfterCleanup.hydrating, false);
    assert.equal(resolveSessionGitForRead(s2, { isWorking: false, hydration: 'sync', workspaceRoot: wsA, resolveSync: () => { throw new Error('wt2 evicted unexpectedly on cleanup'); } }).cold, false);
    assert.equal(resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => { throw new Error('wsB evicted unexpectedly on cleanup'); } }).cold, false);

    // Direct helper scope selection check for main-branch commit vs worktree cleanup
    const mainCommitScope = applyScopedGitActionCacheInvalidation(wsA, GIT_UI_ACTIONS.COMMIT, {
      conversationId: 'conv-wt1',
      session: { ...card1Cleanup, git: { ...card1Cleanup.git, lastCommit: 'newsha msg' } }
    });
    assert.deepEqual(mainCommitScope.scope, { workspaceRoot: normalizePath(wsA) });
    assert.equal(mainCommitScope.primed, true);
    assert.equal(s1.conversationId, 'conv-wt1');
  } finally {
    resetHydrationState();
    fs.rmSync(wsA, { recursive: true, force: true });
    fs.rmSync(remoteA, { recursive: true, force: true });
    fs.rmSync(wsB, { recursive: true, force: true });
    fs.rmSync(remoteB, { recursive: true, force: true });
  }
});

test('applyScopedGitActionCacheInvalidation & runScopedGitBoardMutationAsync (R26 / #59) - Failure Paths 1 & 2: validate inputs and preserve unrelated workspace caches on merge failure', async () => {
  assert.throws(() => applyScopedGitActionCacheInvalidation('', GIT_UI_ACTIONS.COMMIT, { conversationId: 'c1', session: {} }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot/
  });
  assert.throws(() => applyScopedGitActionCacheInvalidation('C:/tmp', 'rebase', { conversationId: 'c1', session: {} }), {
    name: 'TypeError',
    message: /CRITICAL: action must be one of/
  });
  assert.throws(() => applyScopedGitActionCacheInvalidation('C:/tmp', GIT_UI_ACTIONS.PUSH, { conversationId: 'c1', session: null }), {
    name: 'TypeError',
    message: /CRITICAL: actionResult\.session/
  });

  await assert.rejects(() => runScopedGitBoardMutationAsync('', GIT_UI_ACTIONS.COMMIT, { conversationId: 'c1' }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot/
  });
  await assert.rejects(() => runScopedGitBoardMutationAsync('C:/tmp', 'bogus', { conversationId: 'c1' }), {
    name: 'TypeError',
    message: /CRITICAL: action must be one of/
  });
  await assert.rejects(() => runScopedGitBoardMutationAsync('C:/tmp', GIT_UI_ACTIONS.COMMIT, { conversationId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: payload/
  });
  await assert.rejects(() => runScopedGitBoardMutationAsync('C:/tmp', GIT_UI_ACTIONS.COMMIT, { conversationId: 'c1' }, { hydration: 'eager' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.hydration/
  });

  resetHydrationState();
  const { rootDir: wsA, remoteDir: remoteA } = createRepoWithRemote('solony-r26-err-a-');
  const { rootDir: wsB, remoteDir: remoteB } = createRepoWithRemote('solony-r26-err-b-');
  try {
    initWorkspace(wsA, { workspaceId: 'ws-err-a', name: 'Err A', description: '' });
    initWorkspace(wsB, { workspaceId: 'ws-err-b', name: 'Err B', description: '' });
    const wtA = ensureRoadmapWorktree(wsA, 'R26', 'Conflict');
    const wtB = ensureRoadmapWorktree(wsB, 'R1', 'Safe');
    fs.writeFileSync(path.join(wtA.worktreePath, 'README.md'), 'branch\n', 'utf8');
    gitSync(wtA.worktreePath, 'add', 'README.md');
    gitSync(wtA.worktreePath, 'commit', '-q', '-m', 'branch edit');
    fs.writeFileSync(path.join(wsA, 'README.md'), 'main\n', 'utf8');
    gitSync(wsA, 'add', 'README.md');
    gitSync(wsA, 'commit', '-q', '-m', 'main edit');

    writeAtomicSession(wsA, 'conv-err-a', { isLinkedWorktree: true, worktreePath: wtA.worktreePath, git: getGitMetadata(wtA.worktreePath) });
    const { record: sB } = writeAtomicSession(wsB, 'conv-safe-b', { isLinkedWorktree: true, worktreePath: wtB.worktreePath, git: getGitMetadata(wtB.worktreePath) });
    resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => sB.git });

    await assert.rejects(() => runScopedGitBoardMutationAsync(wsA, GIT_UI_ACTIONS.MERGE, { conversationId: 'conv-err-a' }), (err) => {
      assert.equal(err.code, GIT_ERROR_CODES.MERGE_CONFLICT);
      return true;
    });
    assert.equal(resolveSessionGitForRead(sB, { isWorking: false, hydration: 'sync', workspaceRoot: wsB, resolveSync: () => { throw new Error('wsB must remain cached'); } }).cold, false);
  } finally {
    resetHydrationState();
    fs.rmSync(wsA, { recursive: true, force: true });
    fs.rmSync(remoteA, { recursive: true, force: true });
    fs.rmSync(wsB, { recursive: true, force: true });
    fs.rmSync(remoteB, { recursive: true, force: true });
  }
});

test('Sidecar server.mjs & app.js wiring (R26 / #59): async Git handlers, scoped invalidation, and post-mutation hydration polling', () => {
  const serverSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/app.js'), 'utf8');

  assert.match(serverSrc, /async function runGitApiWithStructuredErrors\(/);
  assert.match(serverSrc, /app\.api\('\/api\/git-commit',\s*async\s*\(data\)/);
  assert.match(serverSrc, /app\.api\('\/api\/git-push',\s*async\s*\(data\)/);
  assert.match(serverSrc, /app\.api\('\/api\/git-merge',\s*async\s*\(data\)/);
  assert.match(serverSrc, /app\.api\('\/api\/git-cleanup',\s*async\s*\(data\)/);
  assert.match(serverSrc, /runScopedGitBoardMutationAsync\(/);
  assert.match(serverSrc, /invalidateSessionGitStateCache\(/);
  assert.doesNotMatch(serverSrc, /clearSessionGitStateCache\(/);
  assert.match(appSrc, /function applyNextState\(nextState\)[\s\S]*scheduleHydrationPollIfNeeded\(\);/);
});

test('assertSessionGitActionUnlocked & mergeSessionWithAutoConflictResolutionAsync (R53 / #93, #94) - Happy Path & Failure Paths', async () => {
  // Input validation failure paths
  assert.throws(() => assertSessionGitActionUnlocked('', 'c1'), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  assert.throws(() => assertSessionGitActionUnlocked('C:/tmp', ''), { name: 'TypeError', message: /CRITICAL: conversationId/ });
  assert.throws(() => assertSessionGitActionUnlocked('C:/tmp', 'c1', null), { name: 'TypeError', message: /CRITICAL: options/ });

  await assert.rejects(() => mergeSessionWithAutoConflictResolutionAsync('', { conversationId: 'c1' }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot/
  });
  await assert.rejects(() => mergeSessionWithAutoConflictResolutionAsync('C:/tmp', { conversationId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: payload/
  });
  await assert.rejects(() => mergeSessionWithAutoConflictResolutionAsync('C:/tmp', { conversationId: 'c1' }, { autoResolveConflict: 'nope' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.autoResolveConflict/
  });

  const { rootDir, remoteDir } = createRepoWithRemote('solony-r53-ui-merge-');
  try {
    initWorkspace(rootDir, { workspaceId: 'ws-r53-ui', name: 'WS R53 UI', description: '' });
    const wt = ensureRoadmapWorktree(rootDir, 'R53', 'UI Merge Auto Resolve');
    const convId = 'conv-r53-ui-merge';

    fs.writeFileSync(path.join(wt.worktreePath, 'README.md'), '# Branch Version\n', 'utf8');
    gitSync(wt.worktreePath, 'add', 'README.md');
    gitSync(wt.worktreePath, 'commit', '-q', '-m', 'feat: branch conflict');

    fs.writeFileSync(path.join(rootDir, 'README.md'), '# Main Version\n', 'utf8');
    gitSync(rootDir, 'add', 'README.md');
    gitSync(rootDir, 'commit', '-q', '-m', 'feat: main conflict');

    writeAtomicSession(rootDir, convId, {
      title: '[R53] UI Merge Auto Resolve',
      roadmapItemId: 'R53',
      isLinkedWorktree: true,
      worktreePath: wt.worktreePath,
      git: getGitMetadata(wt.worktreePath)
    });

    const sent = [];
    const boardState = await mergeSessionWithAutoConflictResolutionAsync(
      rootDir,
      { conversationId: convId },
      {
        hydration: 'sync',
        sendMessageAsyncFn: async (opts) => {
          sent.push(opts);
          return { response: { delivered: true } };
        }
      }
    );
    assert.equal(boardState.autoTriggeredConflictResolution, true);
    assert.equal(sent.length, 1);
    const lockedCard = boardState.atomicProjects.find((p) => p.conversationId === convId);
    assert.equal(lockedCard.resolvingMergeConflict, true);
    assert.equal(lockedCard.isWorking, true);

    // While actively resolving, assertSessionGitActionUnlocked rejects concurrent Git mutations with RESOLVING_MERGE_CONFLICT
    markSessionResolvingMergeConflict(rootDir, convId, { source: 'auto_merge', nowMs: Date.now() });
    assert.throws(
      () => assertSessionGitActionUnlocked(rootDir, convId),
      (err) => {
        assert.equal(err.code, GIT_ERROR_CODES.RESOLVING_MERGE_CONFLICT);
        return true;
      }
    );
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(remoteDir, { recursive: true, force: true });
  }
});
