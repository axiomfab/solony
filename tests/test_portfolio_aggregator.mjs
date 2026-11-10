import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  initWorkspace,
  initProgram,
  writeScratchSession,
  elevateSession,
  bundleSessionsToCluster,
  detectWorkspaceMode,
  getWorkspaceBoardState,
  getProgramPortfolioState
} from '../src/core/solony-core.mjs';

test('detectWorkspaceMode & getWorkspaceBoardState - Happy Path: aggregates reverse-indexed roadmap, clusters, atomics, and scratch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-board-'));
  try {
    assert.equal(detectWorkspaceMode(tmpDir).mode, 'UNINITIALIZED');

    initWorkspace(tmpDir, {
      workspaceId: 'r3f-diorama',
      name: '3D Diorama Builder',
      description: 'WebGPU 3D tool',
      roadmap: [
        {
          id: 'R2',
          title: 'WebGPU Rendering Pipeline',
          status: 'IN_PROGRESS',
          targetDate: '2026-12-31',
          timeframe: 'Q4 2026',
          horizon: 'NOW'
        }
      ]
    });

    assert.equal(detectWorkspaceMode(tmpDir).mode, 'WORKSPACE');

    // 1 Scratch session
    writeScratchSession(tmpDir, {
      conversationId: 'scratch-1',
      lastEvent: 'Stop',
      git: { branch: 'main', uncommittedFiles: 0 }
    });

    // 1 Standalone Atomic project linked to R2
    elevateSession(tmpDir, 'atomic-1', {
      title: 'Lighting Buffer Fix',
      roadmapItemId: 'R2',
      issue: '#50',
      progress: { percent: 80, source: 'DERIVED' }
    });

    // 1 Cluster project linked to R2 bundling session 'clustered-1'
    bundleSessionsToCluster(tmpDir, {
      clusterId: 'webgpu-core',
      title: 'WebGPU Core Migration',
      roadmapItemId: 'R2',
      sessionIds: ['clustered-1'],
      deliverables: [
        { id: 'D1', title: 'Context init', done: true },
        { id: 'D2', title: 'Shader port', done: false }
      ]
    });

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.mode, 'WORKSPACE');
    assert.equal(board.clusters.length, 1);
    assert.equal(board.atomicProjects.length, 1);
    assert.equal(board.scratchSessions.length, 1);

    const r2 = board.workspace.roadmap[0];
    assert.equal(r2.activeClusters.length, 1);
    assert.equal(r2.activeAtomicProjects.length, 1);
    assert.equal(r2.progress.percent, 65); // average of 50% cluster and 80% atomic
    assert.equal('repoWebUrl' in board.workspace, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('detectWorkspaceMode & getWorkspaceBoardState - Failure Paths: invalid or uninitialized paths', () => {
  assert.throws(() => detectWorkspaceMode(''), {
    name: 'TypeError',
    message: /CRITICAL: targetPath must be a non-empty string\./
  });
  assert.throws(() => getWorkspaceBoardState(''), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => getWorkspaceBoardState('C:/nonexistent_solony_ws_999'), {
    name: 'Error',
    message: /CRITICAL: workspace\.json not found/
  });
});

test('getProgramPortfolioState - Happy Path & Failure Paths: rolls up enrolled workspaces', () => {
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-prog-'));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-subws-'));
  try {
    initWorkspace(wsDir, {
      workspaceId: 'sub-ws',
      name: 'Sub Workspace',
      description: 'Child repo'
    });
    initProgram(progDir, {
      programId: 'q4-hq',
      name: 'Q4 Program HQ',
      objective: 'Deliver all milestones',
      workspaces: [{ workspaceId: 'sub-ws', path: wsDir, priority: 'P0', active: true }]
    });

    assert.equal(detectWorkspaceMode(progDir).mode, 'PROGRAM');
    const state = getProgramPortfolioState(progDir);
    assert.equal(state.mode, 'PROGRAM');
    assert.equal(state.workspaces.length, 1);
    assert.equal(state.workspaces[0].reachable, true);
    assert.equal(state.workspaces[0].board.workspace.workspaceId, 'sub-ws');

    assert.throws(() => getProgramPortfolioState(''), {
      name: 'TypeError',
      message: /CRITICAL: programRoot must be a non-empty string\./
    });
    assert.throws(() => getProgramPortfolioState('C:/nonexistent_solony_prog_999'), {
      name: 'Error',
      message: /CRITICAL: program\.json not found/
    });
  } finally {
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState - Resilience: ignores NUL-byte and malformed JSON crash artifacts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-corrupt-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'resilience-test',
      name: 'Resilience Test',
      description: 'Testing crash recovery'
    });

    // Valid session
    writeScratchSession(tmpDir, {
      conversationId: 'valid-sess',
      lastEvent: 'Stop',
      git: { branch: 'main', uncommittedFiles: 0 }
    });

    // Corrupted NUL-byte session (mimicking abrupt power loss on Windows NTFS)
    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.writeFileSync(path.join(sessionsDir, 'corrupt-nul.json'), Buffer.from([0, 0, 0, 0, 0]));

    // Corrupted truncated JSON
    fs.writeFileSync(path.join(sessionsDir, 'corrupt-half.json'), '{"schemaVersion": "0.2.0", "convers');

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.mode, 'WORKSPACE');
    assert.equal(board.scratchSessions.length, 1);
    assert.equal(board.scratchSessions[0].conversationId, 'valid-sess');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState (R11 / #10) - Happy Path: exposes session artifacts array from brain dir or stored session record', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r11-board-'));
  const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r11-board-brain-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'r11-ws',
      name: 'R11 Workspace',
      description: 'Testing artifact list exposure'
    });
    fs.writeFileSync(path.join(tmpBrain, 'walkthrough.md.metadata.json'), JSON.stringify({ summary: 'Walkthrough' }), 'utf8');
    fs.writeFileSync(path.join(tmpBrain, 'implementation_plan.md.metadata.json'), JSON.stringify({ summary: 'Plan' }), 'utf8');

    const sessionsDir = path.join(tmpDir, '.solony', 'sessions');
    fs.mkdirSync(sessionsDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionsDir, 'sess-r11-brain.json'),
      JSON.stringify({
        conversationId: 'sess-r11-brain',
        tier: 'ATOMIC',
        title: 'R11 Worker',
        artifactDirectoryPath: tmpBrain,
        git: { branch: 'feat/r11', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.atomicProjects.length, 1);
    assert.equal(board.atomicProjects[0].artifactCount, 2);
    assert.deepEqual(board.atomicProjects[0].artifacts, ['implementation_plan.md', 'walkthrough.md']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(tmpBrain, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState (R13 / #12) - Happy Path: ATOMIC session with null issue falls back to milestone linked issue', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r13-board-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'r13-ws',
      name: 'R13 Workspace',
      description: 'Testing milestone issue inheritance on read',
      roadmap: [
        {
          id: 'R12',
          title: 'Archive worker session from card close button [#11]',
          status: 'SHIPPED',
          horizon: 'NOW'
        },
        {
          id: 'R13',
          title: 'Inherit milestone linked issues on worker session launch [#12]',
          status: 'IN_PROGRESS',
          horizon: 'NOW'
        }
      ]
    });

    elevateSession(tmpDir, 'sess-r12-legacy', {
      title: '[R12] Archive worker session',
      roadmapItemId: 'R12',
      issue: null,
      progress: { percent: 100, source: 'DERIVED' }
    });

    elevateSession(tmpDir, 'sess-r13-explicit', {
      title: '[R13][#99] Explicit override',
      roadmapItemId: 'R13',
      issue: '#99',
      progress: { percent: 50, source: 'DERIVED' }
    });

    const board = getWorkspaceBoardState(tmpDir);
    const r12Sess = board.atomicProjects.find((s) => s.conversationId === 'sess-r12-legacy');
    const r13Sess = board.atomicProjects.find((s) => s.conversationId === 'sess-r13-explicit');
    assert.ok(r12Sess);
    assert.equal(r12Sess.issue, '#11');
    assert.ok(r13Sess);
    assert.equal(r13Sess.issue, '#99');

    const r12Milestone = board.workspace.roadmap.find((m) => m.id === 'R12');
    assert.equal(r12Milestone.activeAtomicProjects[0].issue, '#11');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState (R13 / #12) - Failure Paths 1 & 2: non-string canonicalRoot throws TypeError; unlinked milestone leaves issue null', () => {
  assert.throws(() => getWorkspaceBoardState(null), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => getWorkspaceBoardState(12345), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r13-board-null-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'r13-null-ws',
      name: 'R13 Null Workspace',
      description: 'Milestone without issue tag test',
      roadmap: [
        { id: 'R1', title: 'Milestone without issue tag', status: 'IN_PROGRESS', horizon: 'NOW' }
      ]
    });
    elevateSession(tmpDir, 'sess-no-issue', {
      title: 'No issue session',
      roadmapItemId: 'R1',
      issue: null
    });
    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.atomicProjects.length, 1);
    assert.equal(board.atomicProjects[0].issue, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
