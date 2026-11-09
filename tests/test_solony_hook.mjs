import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initWorkspace } from '../src/core/initializers.mjs';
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
