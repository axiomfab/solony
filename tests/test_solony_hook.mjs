import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initWorkspace } from '../src/core/initializers.mjs';
import {
  buildActiveProjectContextMessage,
  buildSessionContextKey,
  CHECKPOINT_RULE_MESSAGE,
  processHookEvent
} from '../hooks/solony-hook.mjs';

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

/**
 * Seeds a Solony workspace with one session file and returns helpers to read/patch it.
 * Sessions carry no title/roadmapItemId so no real `.pbtxt` annotation is written.
 */
function seedHookWorkspace(sessionRecord) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-r8-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: tmpDir, stdio: 'ignore' });
  initWorkspace(tmpDir, { workspaceId: 'r8-ws', name: 'R8 WS', description: 'Hook de-pollution' });
  const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
  fs.mkdirSync(sessionsDir, { recursive: true });
  const file = path.join(sessionsDir, `${sessionRecord.conversationId}.json`);
  fs.writeFileSync(file, JSON.stringify(sessionRecord, null, 2), 'utf8');
  return {
    tmpDir,
    read: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    patch: (fields) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...fields }, null, 2), 'utf8')
  };
}

const systemMessagesOf = (res) => (res.injectSteps || []).filter((s) => s.systemMessage).map((s) => s.systemMessage.systemMessage);
const ephemeralOf = (res) => (res.injectSteps || []).filter((s) => typeof s.ephemeralMessage === 'string').map((s) => s.ephemeralMessage);

test('PreInvocation (R8.1) - Happy Path: SCRATCH stays silent, promotion injects context once, repeats send only the ephemeral reminder', () => {
  const convId = 'conv-r8-promote';
  const ws = seedHookWorkspace({
    conversationId: convId,
    tier: 'SCRATCH',
    isWorking: false,
    lastEvent: 'Stop',
    git: { branch: 'main', uncommittedFiles: 0 },
    updatedAt: new Date(Date.now() - 600_000).toISOString()
  });
  const payload = { conversationId: convId, workspacePaths: [ws.tmpDir] };
  try {
    // SCRATCH: no injections at all, heartbeat recorded
    assert.deepEqual(processHookEvent('PreInvocation', payload), {});
    assert.equal(ws.read().isWorking, true);

    // Promote SCRATCH -> ATOMIC (as /api/elevate or /api/bundle would)
    ws.patch({ tier: 'ATOMIC', clusterId: 'monitoring', isLinkedWorktree: true, worktreePath: 'C:/wt/r8', git: { branch: 'feat/r8' } });
    const first = processHookEvent('PreInvocation', payload);
    const firstSys = systemMessagesOf(first);
    assert.equal(firstSys.length, 1);
    assert.match(firstSys[0], /\[Solony Active Project Context\]/);
    assert.match(firstSys[0], /Cluster: monitoring/);
    assert.match(firstSys[0], /\[Solony Worktree Isolation\].*C:\/wt\/r8.*feat\/r8/);
    assert.deepEqual(ephemeralOf(first), [CHECKPOINT_RULE_MESSAGE]);
    const afterFirst = ws.read();
    assert.equal(afterFirst.injectedContextKey, 'ATOMIC||monitoring|C:/wt/r8');

    // Subsequent tool steps: no persistent message, no rewrite within the heartbeat window
    for (let i = 0; i < 5; i += 1) {
      const repeat = processHookEvent('PreInvocation', payload);
      assert.equal(systemMessagesOf(repeat).length, 0);
      assert.deepEqual(ephemeralOf(repeat), [CHECKPOINT_RULE_MESSAGE]);
    }
    assert.equal(ws.read().updatedAt, afterFirst.updatedAt);

    // Reassignment changes the key -> exactly one new injection
    ws.patch({ clusterId: 'monitoring-v2' });
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 1);
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 0);

    // Demote then re-promote with identical assignment -> context injected again
    ws.patch({ tier: 'SCRATCH_LOCKED' });
    assert.deepEqual(processHookEvent('PreInvocation', payload), {});
    assert.equal(ws.read().injectedContextKey, undefined);
    ws.patch({ tier: 'ATOMIC' });
    assert.equal(systemMessagesOf(processHookEvent('PreInvocation', payload)).length, 1);
  } finally {
    fs.rmSync(ws.tmpDir, { recursive: true, force: true });
  }
});

test('buildSessionContextKey - Happy Path & Failure Paths: keys on tier, milestone, cluster and linked worktree only', () => {
  assert.equal(buildSessionContextKey({ tier: 'ATOMIC', roadmapItemId: 'R8', clusterId: null, isLinkedWorktree: true, worktreePath: 'C:/wt' }), 'ATOMIC|R8||C:/wt');
  assert.equal(buildSessionContextKey({ tier: 'ATOMIC', roadmapItemId: 'R8', isLinkedWorktree: false, worktreePath: 'C:/repo' }), 'ATOMIC|R8||');
  assert.throws(() => buildSessionContextKey(null), { name: 'TypeError', message: /CRITICAL: session must be a non-null object\./ });
  assert.throws(() => buildSessionContextKey({ roadmapItemId: 'R8' }), { name: 'TypeError', message: /CRITICAL: session\.tier must be a non-empty string\./ });
});

test('buildActiveProjectContextMessage - Happy Path & Failure Paths: renders assignment and validates inputs', () => {
  const msg = buildActiveProjectContextMessage({ conversationId: 'conv-1', title: 'Monitoring', roadmapItemId: 'R8', issue: '#4' }, 'C:/repo');
  assert.match(msg, /- Title: Monitoring/);
  assert.match(msg, /Roadmap Milestone: R8 \| Issue: #4/);
  assert.match(msg, /C:\/repo\/\.solony\/sessions\/conv-1\.json/);
  assert.doesNotMatch(msg, /Worktree Isolation/);
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: '' }, 'C:/repo'), { name: 'TypeError', message: /CRITICAL: session\.conversationId must be a non-empty string\./ });
  assert.throws(() => buildActiveProjectContextMessage({ conversationId: 'conv-1' }, ''), { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ });
});
