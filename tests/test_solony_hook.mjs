import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initWorkspace } from '../src/core/initializers.mjs';
import { cleanupSessionWorktree, ensureRoadmapWorktree } from '../src/core/git-resolver.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';

test('processHookEvent - Happy Path: SessionStart injects context and Stop auto-elevates on feature branch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-test-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-brain-test-'));
  try {
    execFileSync('git', ['init', '-b', 'feat/issue-77-lighting'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'shader.ts'), 'export const x = 1;', 'utf8');

    initWorkspace(tmpDir, {
      workspaceId: 'lighting-engine',
      name: 'Lighting Engine',
      description: 'Real-time GI',
      roadmap: [{ id: 'R1', title: 'GI Probe Core', status: 'IN_PROGRESS', targetDate: '2026-12-15' }]
    });

    const startRes = processHookEvent('SessionStart', {
      conversationId: 'conv-hook-77',
      workspacePaths: [tmpDir]
    });
    assert.equal(Array.isArray(startRes.injectSteps), true);
    assert.match(startRes.injectSteps[0].systemMessage.systemMessage, /Lighting Engine/);

    fs.writeFileSync(path.join(brainDir, 'task.md'), '- [x] Done\n- [ ] Todo\n', 'utf8');

    const stopRes = processHookEvent('Stop', {
      conversationId: 'conv-hook-77',
      workspacePaths: [tmpDir],
      artifactDirectoryPath: brainDir
    });
    assert.deepEqual(stopRes, {});

    const sessionData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-hook-77.json'), 'utf8')
    );
    assert.equal(sessionData.tier, 'ATOMIC');
    assert.equal(sessionData.issue, '#77');
    assert.equal(sessionData.progress.percent, 50);

    // PreInvocation immediately registers a new session and auto-elevates Roadmap launches
    processHookEvent('PreInvocation', {
      conversationId: 'conv-rm-launch',
      workspacePaths: [tmpDir],
      lastUserInput: 'Start an Atomic Project addressing Roadmap Milestone [R7.1] Jimi Hendrix.'
    });
    const preData = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'conv-rm-launch.json'), 'utf8')
    );
    assert.equal(preData.tier, 'ATOMIC');
    assert.equal(preData.roadmapItemId, 'R7.1');
    assert.equal(preData.isWorking, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test('processHookEvent - Happy Path: injects one-time [Solony Git Notice] on next PreInvocation turn after worktree pruning and clears worktreePrunedNoticePending', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-pruned-'));
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpDir, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, 'README.md'), '# Main\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: tmpDir, stdio: 'ignore' });

    initWorkspace(tmpDir, {
      workspaceId: 'solony-repo',
      name: 'Solony Repo',
      description: 'Test repo',
      roadmap: [{ id: 'R7', title: 'Git management', status: 'IN_PROGRESS' }]
    });

    const wt = ensureRoadmapWorktree(tmpDir, 'R7', 'Worktree Prune Notice');
    fs.writeFileSync(path.join(wt.worktreePath, 'work.txt'), 'done\n', 'utf8');
    execFileSync('git', ['add', 'work.txt'], { cwd: wt.worktreePath, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'feat(r7): work'], { cwd: wt.worktreePath, stdio: 'ignore' });

    const convId = 'conv-pruned-notice-1';
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', `${convId}.json`);
    fs.mkdirSync(path.dirname(sessionFile), { recursive: true });
    fs.writeFileSync(sessionFile, JSON.stringify({
      conversationId: convId,
      tier: 'ATOMIC',
      roadmapItemId: 'R7',
      title: 'Worktree Prune Notice',
      workspaceRoot: tmpDir.replace(/\\/g, '/'),
      worktreePath: wt.worktreePath,
      isLinkedWorktree: true,
      git: wt.git
    }, null, 2), 'utf8');

    // Merge and prune worktree
    execFileSync('git', ['merge', wt.branchName], { cwd: tmpDir, stdio: 'ignore' });
    const cleaned = cleanupSessionWorktree(tmpDir, convId);
    assert.equal(cleaned.session.worktreePrunedNoticePending, true);

    // Next PreInvocation turn should inject [Solony Git Notice] and clear worktreePrunedNoticePending
    const firstTurn = processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    const injectedMsg1 = firstTurn.injectSteps[0].systemMessage.systemMessage;
    assert.match(injectedMsg1, /\[Solony Git Notice\]/);
    assert.match(injectedMsg1, /feat\/r7-worktree-prune-notice/);
    assert.match(injectedMsg1, /"main"/);
    assert.doesNotMatch(injectedMsg1, /\[Solony Worktree Isolation\]/);

    const afterFirstTurn = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterFirstTurn.worktreePrunedNoticePending, false);
    assert.equal(afterFirstTurn.git.branch, 'main');
    assert.equal(afterFirstTurn.git.worktreeCleaned, true);

    // Stop event should preserve worktreeCleaned: true and cleanedBranch on main
    processHookEvent('Stop', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.git.branch, 'main');
    assert.equal(afterStop.git.worktreeCleaned, true);
    assert.equal(afterStop.git.cleanedBranch, 'feat/r7-worktree-prune-notice');
    assert.equal(afterStop.worktreePrunedNoticePending, false);

    // Subsequent PreInvocation turn should NOT re-inject [Solony Git Notice]
    const secondTurn = processHookEvent('PreInvocation', {
      conversationId: convId,
      workspacePaths: [tmpDir]
    });
    const injectedMsg2 = secondTurn.injectSteps[0].systemMessage.systemMessage;
    assert.doesNotMatch(injectedMsg2, /\[Solony Git Notice\]/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('processHookEvent - Failure Path 1: empty eventName throws TypeError', () => {
  assert.throws(() => processHookEvent('', {}), {
    name: 'TypeError',
    message: /CRITICAL: eventName must be a non-empty string\./
  });
});

test('processHookEvent - Failure Path 2: null payload throws TypeError', () => {
  assert.throws(() => processHookEvent('Stop', null), {
    name: 'TypeError',
    message: /CRITICAL: payload must be a non-null object\./
  });
});
