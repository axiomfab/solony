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
  updateSessionInline,
  detectWorkspaceMode,
  getWorkspaceBoardState,
  getProgramPortfolioState,
  enrollWorkspaceInProgram,
  removeWorkspaceFromProgram,
  reorderProgramWorkspaces
} from '../src/core/solony-core.mjs';

test('detectWorkspaceMode & getWorkspaceBoardState - Happy Path: aggregates reverse-indexed roadmap, atomics, scratch, and ignores legacy cluster data', () => {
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

    // Legacy session with leftover clusterId and legacy .solony/projects/*.json file on disk
    const legacyProjectsDir = path.join(tmpDir, '.solony', 'projects');
    fs.mkdirSync(legacyProjectsDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyProjectsDir, 'webgpu-core.json'),
      JSON.stringify({ clusterId: 'webgpu-core', title: 'Legacy Cluster', bundledSessions: ['legacy-clustered-1'] }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(legacyProjectsDir, 'corrupt.json'),
      '\u0000\u0000{truncated',
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'legacy-clustered-1.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'legacy-clustered-1',
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        clusterId: 'webgpu-core',
        title: 'Legacy Bundled Worker',
        roadmapItemId: 'R2',
        progress: { percent: 50, source: 'DERIVED' },
        git: { branch: 'main', uncommittedFiles: 0 }
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'legacy-tier-cluster.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'legacy-tier-cluster',
        workspaceRoot: tmpDir,
        tier: 'CLUSTER',
        clusterId: 'webgpu-core',
        title: 'Legacy Tier Cluster Worker',
        progress: { percent: 20, source: 'DERIVED' },
        git: { branch: 'main', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmpDir);
    assert.equal(board.mode, 'WORKSPACE');
    assert.equal('clusters' in board, false);
    assert.equal(board.atomicProjects.length, 3);
    assert.equal(board.atomicProjects.every((s) => s.tier === 'ATOMIC' && !('clusterId' in s)), true);
    assert.equal(board.scratchSessions.length, 1);

    const r2 = board.workspace.roadmap[0];
    assert.equal('activeClusters' in r2, false);
    assert.equal(r2.activeAtomicProjects.length, 2);
    assert.equal(r2.progress.percent, 65); // average of 80% and 50% atomic sessions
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

test('getProgramPortfolioState - Happy Path & Failure Paths: rolls up enrolled workspaces and summary metrics', () => {
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-prog-'));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-subws-'));
  const idleWsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-idlews-'));
  try {
    initWorkspace(wsDir, {
      workspaceId: 'sub-ws',
      name: 'Sub Workspace',
      description: 'Child repo'
    });
    elevateSession(wsDir, 'sub-atomic-1', {
      title: 'Active Worker 1',
      roadmapItemId: 'R1',
      progress: { percent: 50, source: 'DERIVED' }
    });
    initWorkspace(idleWsDir, {
      workspaceId: 'idle-ws',
      name: 'Idle Workspace',
      description: 'Idle repo'
    });
    initProgram(progDir, {
      programId: 'q4-hq',
      name: 'Q4 Program HQ',
      objective: 'Deliver all milestones',
      workspaces: [
        { workspaceId: 'sub-ws', path: wsDir, priority: 'P0', active: true },
        { workspaceId: 'idle-ws', path: idleWsDir, priority: 'P1', active: true }
      ]
    });

    assert.equal(detectWorkspaceMode(progDir).mode, 'PROGRAM');
    const state = getProgramPortfolioState(progDir);
    assert.equal(state.mode, 'PROGRAM');
    assert.equal(state.workspaces.length, 2);
    assert.equal(state.workspaces[0].reachable, true);
    assert.equal(state.workspaces[0].activeWorkersCount, 1);
    assert.equal(state.workspaces[1].activeWorkersCount, 0);
    assert.equal(state.workspaces[0].board.workspace.workspaceId, 'sub-ws');
    assert.deepEqual(state.summary, {
      workspaceCount: 2,
      activeWorkspaceCount: 1,
      idleWorkspaceCount: 1,
      totalActiveWorkers: 1,
      totalWorkingNow: 0
    });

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
    fs.rmSync(idleWsDir, { recursive: true, force: true });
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

test('enrollWorkspaceInProgram & removeWorkspaceFromProgram (R1 / #15) - Happy Path: validates .solony/workspace.json, persists { workspaceId, name, path } in program.json, and un-enrolls workspace', () => {
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r1-prog-'));
  const ws1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r1-ws1-'));
  const ws2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r1-ws2-'));
  try {
    initProgram(progDir, {
      programId: 'hq-portfolio',
      name: 'Program HQ Portfolio',
      objective: 'Multi-workspace portfolio prototype'
    });
    initWorkspace(ws1Dir, {
      workspaceId: 'alpha-engine',
      name: 'Alpha Engine',
      description: 'Core engine workspace',
      roadmap: [{ id: 'R1', title: 'Implement Portfolio prototype', status: 'IN_PROGRESS', horizon: 'NOW' }]
    });
    initWorkspace(ws2Dir, {
      workspaceId: 'beta-ui',
      name: 'Beta UI',
      description: 'Frontend workspace'
    });

    const afterFirst = enrollWorkspaceInProgram(progDir, { path: ws1Dir, priority: 'P0' });
    assert.equal(afterFirst.mode, 'PROGRAM');
    assert.equal(afterFirst.workspaces.length, 1);
    assert.equal(afterFirst.workspaces[0].workspaceId, 'alpha-engine');
    assert.equal(afterFirst.workspaces[0].name, 'Alpha Engine');
    assert.equal(afterFirst.workspaces[0].priority, 'P0');
    assert.equal(afterFirst.workspaces[0].reachable, true);

    // Re-enrolling same workspace updates in place without duplicating
    const afterUpdate = enrollWorkspaceInProgram(progDir, { path: ws1Dir, priority: 'P1' });
    assert.equal(afterUpdate.workspaces.length, 1);
    assert.equal(afterUpdate.workspaces[0].priority, 'P1');

    const afterSecond = enrollWorkspaceInProgram(progDir, { path: ws2Dir });
    assert.equal(afterSecond.workspaces.length, 2);
    assert.equal(afterSecond.workspaces[1].workspaceId, 'beta-ui');
    assert.equal(afterSecond.workspaces[1].name, 'Beta UI');

    // Verify persistence on disk in .solony/program.json
    const storedProgram = JSON.parse(fs.readFileSync(path.join(progDir, '.solony', 'program.json'), 'utf8'));
    assert.equal(storedProgram.workspaces.length, 2);
    assert.equal(storedProgram.workspaces[0].workspaceId, 'alpha-engine');
    assert.equal(storedProgram.workspaces[0].name, 'Alpha Engine');
    assert.ok(storedProgram.workspaces[0].path.endsWith(path.basename(ws1Dir)));

    // Remove first workspace
    const afterRemove = removeWorkspaceFromProgram(progDir, { workspaceId: 'alpha-engine' });
    assert.equal(afterRemove.workspaces.length, 1);
    assert.equal(afterRemove.workspaces[0].workspaceId, 'beta-ui');
  } finally {
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(ws1Dir, { recursive: true, force: true });
    fs.rmSync(ws2Dir, { recursive: true, force: true });
  }
});

test('enrollWorkspaceInProgram & removeWorkspaceFromProgram (R1 / #15) - Failure Path 1 & 2: invalid arguments or uninitialized workspace path throws descriptive Error/TypeError', () => {
  assert.throws(() => enrollWorkspaceInProgram('', { path: 'C:/tmp' }), {
    name: 'TypeError',
    message: /CRITICAL: programRoot must be a non-empty string\./
  });
  assert.throws(() => enrollWorkspaceInProgram('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => enrollWorkspaceInProgram('C:/tmp', { path: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.path must be a non-empty string\./
  });
  assert.throws(() => removeWorkspaceFromProgram('', { workspaceId: 'ws-1' }), {
    name: 'TypeError',
    message: /CRITICAL: programRoot must be a non-empty string\./
  });
  assert.throws(() => removeWorkspaceFromProgram('C:/tmp', { workspaceId: '' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.workspaceId must be a non-empty string\./
  });

  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r1-prog-fail-'));
  const emptyWsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r1-uninit-'));
  try {
    initProgram(progDir, {
      programId: 'hq-fail',
      name: 'Program HQ Fail Test',
      objective: 'Test failure paths'
    });
    assert.throws(() => enrollWorkspaceInProgram(progDir, { path: emptyWsDir }), {
      name: 'Error',
      message: /CRITICAL: Target path .* does not contain an initialized Solony workspace/
    });
    assert.throws(() => removeWorkspaceFromProgram(progDir, { workspaceId: 'nonexistent-ws' }), {
      name: 'Error',
      message: /CRITICAL: Workspace 'nonexistent-ws' is not enrolled/
    });
  } finally {
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(emptyWsDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState (R13) - Happy Path: inherits all milestone issues, preserves issuesExplicit clearing, upgrades legacy titles, and rolls up subTasks', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-agg-multi-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'multi-ws',
      name: 'Multi Issue Board',
      description: 'Multi issue portfolio test',
      type: 'web'
    });
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'ROADMAP.md'),
      [
        '# Roadmap',
        '- [ ] [R10] Multi-Issue Polish [#35][#33][#34]',
        '  - [ ] [R10.1] Child task'
      ].join('\n'),
      'utf8'
    );

    // 1. Atomic session inheriting all issues from R10
    elevateSession(tmpDir, 'sess-inherit', {
      title: 'Polish Cards',
      roadmapItemId: 'R10',
      issue: null
    });

    // 2. Atomic session where user explicitly cleared issues inline
    elevateSession(tmpDir, 'sess-cleared', {
      title: 'No Issues Session',
      roadmapItemId: 'R10',
      issue: '#33'
    });
    updateSessionInline(tmpDir, 'sess-cleared', { issues: [], issue: null });

    // 3. Legacy scalar-only session file on disk with multi-issue title
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'sess-legacy-scalar.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'sess-legacy-scalar',
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        roadmapItemId: 'R10.1',
        issue: '#33',
        title: '[R10.1][#33][#36] Legacy Task',
        progress: { percent: 40, status: 'IN_PROGRESS' },
        git: { branch: 'feat/legacy', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmpDir);
    const byId = new Map(board.atomicProjects.map((a) => [a.conversationId, a]));

    assert.equal(byId.get('sess-inherit').issue, '#33');
    assert.deepEqual(byId.get('sess-inherit').issues, ['#33', '#34', '#35']);

    assert.equal(byId.get('sess-cleared').issue, null);
    assert.deepEqual(byId.get('sess-cleared').issues, []);

    assert.equal(byId.get('sess-legacy-scalar').issue, '#33');
    assert.deepEqual(byId.get('sess-legacy-scalar').issues, ['#33', '#36']);

    const r10 = board.workspace.roadmap.find((r) => r.id === 'R10');
    assert.ok(r10);
    assert.deepEqual(r10.subTasks[0].issues, ['#33', '#36']);
    const inheritActive = r10.activeAtomicProjects.find((a) => a.conversationId === 'sess-inherit');
    assert.deepEqual(inheritActive.issues, ['#33', '#34', '#35']);
    assert.deepEqual(r10.linkedIssues.map((i) => i.number), [33, 34, 35, 36]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('reorderProgramWorkspaces (R18 / #46) - Happy Path: persists custom workspace order in program.json and preserves unlisted workspaces', () => {
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r18-prog-'));
  const ws1Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r18-ws1-'));
  const ws2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r18-ws2-'));
  const ws3Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r18-ws3-'));
  try {
    initProgram(progDir, {
      programId: 'hq-reorder',
      name: 'Program HQ Reorder',
      objective: 'Test workspace reordering'
    });
    initWorkspace(ws1Dir, { workspaceId: 'ws-alpha', name: 'Alpha', description: 'Alpha' });
    initWorkspace(ws2Dir, { workspaceId: 'ws-beta', name: 'Beta', description: 'Beta' });
    initWorkspace(ws3Dir, { workspaceId: 'ws-gamma', name: 'Gamma', description: 'Gamma' });

    enrollWorkspaceInProgram(progDir, { path: ws1Dir });
    enrollWorkspaceInProgram(progDir, { path: ws2Dir });
    enrollWorkspaceInProgram(progDir, { path: ws3Dir });

    const reorderedAll = reorderProgramWorkspaces(progDir, {
      orderedIds: ['ws-gamma', 'ws-alpha', 'ws-beta']
    });
    assert.deepEqual(
      reorderedAll.workspaces.map((w) => w.workspaceId),
      ['ws-gamma', 'ws-alpha', 'ws-beta']
    );

    // Partial reorder (e.g., when idle workspace ws-alpha is hidden in UI) preserves unlisted ws-alpha
    const reorderedPartial = reorderProgramWorkspaces(progDir, {
      orderedIds: ['ws-beta', 'ws-gamma']
    });
    assert.deepEqual(
      reorderedPartial.workspaces.map((w) => w.workspaceId),
      ['ws-beta', 'ws-gamma', 'ws-alpha']
    );

    // Verify persistence on disk and across fresh getProgramPortfolioState
    const persisted = getProgramPortfolioState(progDir);
    assert.deepEqual(
      persisted.workspaces.map((w) => w.workspaceId),
      ['ws-beta', 'ws-gamma', 'ws-alpha']
    );
  } finally {
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(ws1Dir, { recursive: true, force: true });
    fs.rmSync(ws2Dir, { recursive: true, force: true });
    fs.rmSync(ws3Dir, { recursive: true, force: true });
  }
});

test('reorderProgramWorkspaces (R18 / #46) - Failure Path 1 & 2: invalid arguments or missing/corrupted program.json throws TypeError/Error', () => {
  assert.throws(() => reorderProgramWorkspaces('', { orderedIds: ['ws-1'] }), {
    name: 'TypeError',
    message: /CRITICAL: programRoot must be a non-empty string\./
  });
  assert.throws(() => reorderProgramWorkspaces('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => reorderProgramWorkspaces('C:/tmp', { orderedIds: [] }), {
    name: 'TypeError',
    message: /CRITICAL: options\.orderedIds must be a non-empty Array\./
  });
  assert.throws(() => reorderProgramWorkspaces('C:/tmp', { orderedIds: ['ws-1', '  '] }), {
    name: 'TypeError',
    message: /CRITICAL: orderedIds\[1\] must be a non-empty string\./
  });

  const missingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r18-missing-'));
  try {
    assert.throws(() => reorderProgramWorkspaces(missingDir, { orderedIds: ['ws-1'] }), {
      name: 'Error',
      message: /CRITICAL: program\.json not found/
    });
  } finally {
    fs.rmSync(missingDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState (R19 / #49) - Happy Path: preserves non-empty issues when issuesExplicit is true, while suppressing fallback when issuesExplicit is true and issues is empty', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-agg-r19-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'r19-ws',
      name: 'R19 Issue Persistence',
      description: 'Test issuesExplicit with empty and non-empty issues',
      type: 'web'
    });
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'ROADMAP.md'),
      [
        '# Roadmap',
        '- [ ] [R1] Milestone One [#99]'
      ].join('\n'),
      'utf8'
    );

    // 1. Session with issuesExplicit: true AND non-empty issues -> must preserve #1 and #8
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'sess-explicit-nonempty.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'sess-explicit-nonempty',
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        roadmapItemId: 'R1',
        issue: null,
        issues: ['#8', '#1'],
        issuesExplicit: true,
        title: '[R1][#1][#8] Fix Persistence',
        progress: { percent: 25, status: 'IN_PROGRESS' },
        git: { branch: 'feat/r1', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    // 2. Session with issuesExplicit: true AND empty issues -> must suppress #99 milestone fallback
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'sessions', 'sess-explicit-empty.json'),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: 'sess-explicit-empty',
        workspaceRoot: tmpDir,
        tier: 'ATOMIC',
        roadmapItemId: 'R1',
        issue: null,
        issues: [],
        issuesExplicit: true,
        title: '[R1][#77] Explicitly Cleared',
        progress: { percent: 10, status: 'IN_PROGRESS' },
        git: { branch: 'feat/r1-cleared', uncommittedFiles: 0 }
      }),
      'utf8'
    );

    const board = getWorkspaceBoardState(tmpDir);
    const byId = new Map(board.atomicProjects.map((a) => [a.conversationId, a]));

    assert.equal(byId.get('sess-explicit-nonempty').issue, '#1');
    assert.deepEqual(byId.get('sess-explicit-nonempty').issues, ['#1', '#8']);

    assert.equal(byId.get('sess-explicit-empty').issue, null);
    assert.deepEqual(byId.get('sess-explicit-empty').issues, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState & getProgramPortfolioState hydration: background (R33 / #66) - Happy Path: renders provisional state immediately, then hydrated state', async () => {
  const { resetHydrationState, waitForHydrationIdle, clearGitHubIssuesCache } = await import('../src/core/solony-core.mjs');
  resetHydrationState();
  clearGitHubIssuesCache();
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r33-prog-'));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r33-ws-'));
  try {
    initWorkspace(wsDir, { workspaceId: 'r33-ws', name: 'R33 WS', description: '' });
    elevateSession(wsDir, 'r33-atomic', { title: 'Cold start', roadmapItemId: null });
    updateSessionInline(wsDir, 'r33-atomic', { title: 'Cold start' });

    const cold = getWorkspaceBoardState(wsDir, { hydration: 'background' });
    assert.equal(cold.hydrating, true);
    assert.equal(cold.atomicProjects.length, 1);
    assert.equal(cold.atomicProjects[0].git.provisional, true, 'git comes from the session file, not a live probe');

    await waitForHydrationIdle();
    // gh hydrates on its own deduped promise; wait for it via a second non-blocking read.
    const { refreshGitHubIssuesInBackground } = await import('../src/core/solony-core.mjs');
    await refreshGitHubIssuesInBackground(wsDir);
    const warm = getWorkspaceBoardState(wsDir, { hydration: 'background' });
    assert.equal(warm.hydrating, false);
    assert.equal(warm.atomicProjects[0].git.provisional, undefined);

    initProgram(progDir, { programId: 'r33-prog', name: 'R33 Program', objective: '' });
    enrollWorkspaceInProgram(progDir, { path: wsDir });
    const portfolio = getProgramPortfolioState(progDir, { hydration: 'background' });
    assert.equal(portfolio.hydrating, false);
    assert.equal(portfolio.workspaces[0].board.hydrating, false);
    assert.equal('hydrating' in getWorkspaceBoardState(wsDir), false, 'default sync mode keeps the legacy payload shape');
  } finally {
    resetHydrationState();
    clearGitHubIssuesCache();
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState & getProgramPortfolioState hydration (R33 / #66) - Failure Paths 1 & 2: invalid options or hydration mode throw TypeError', () => {
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r33-ws-fail-'));
  try {
    initWorkspace(wsDir, { workspaceId: 'r33-fail', name: 'R33 Fail', description: '' });
    assert.throws(() => getWorkspaceBoardState(wsDir, null), { name: 'TypeError', message: /CRITICAL: options must be a plain object/ });
    assert.throws(() => getWorkspaceBoardState(wsDir, { hydration: 'lazy' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.hydration must be 'sync' or 'background'/
    });
    assert.throws(() => getProgramPortfolioState(wsDir, { hydration: 42 }), { name: 'TypeError' });
  } finally {
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState & resolveEffectiveSessionProgress (R47 / #86) - Happy Path: keeps orchestrator active >10m while child subagent runs and clears stale WAITING_FOR_USER after newer USER_INPUT', async () => {
  const { clearBrainInspectorCache, resolveEffectiveSessionProgress } = await import('../src/core/solony-core.mjs');
  clearBrainInspectorCache();
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-ws-'));
  const brainsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r47-agg-brains-'));
  try {
    initWorkspace(wsDir, { workspaceId: 'r47-ws', name: 'R47 WS', description: '' });
    const nowMs = Date.now();
    const twentyFiveMinAgoMs = nowMs - 25 * 60_000;
    const twentyMinAgoMs = nowMs - 20 * 60_000;
    const fifteenSecAgoMs = nowMs - 15_000;

    // 1. Orchestrator with prior AGENT_MCP WAITING_FOR_USER, answered by USER_INPUT 20m ago, waiting on active child subagent
    const orchId = 'orch-active-sub-r47';
    const childId = 'child-active-sub-r47';
    const orchBrain = path.join(brainsRoot, orchId);
    const childBrain = path.join(brainsRoot, childId);

    fs.mkdirSync(path.join(childBrain, '.system_generated', 'logs'), { recursive: true });
    const childTranscript = path.join(childBrain, '.system_generated', 'logs', 'transcript.jsonl');
    fs.writeFileSync(
      childTranscript,
      [
        JSON.stringify({ type: 'SYSTEM_MESSAGE', created_at: new Date(twentyMinAgoMs).toISOString(), content: `[Message] sender=${orchId} content=Run Stage 3` }),
        JSON.stringify({ type: 'GENERIC', created_at: new Date(fifteenSecAgoMs).toISOString(), content: 'Drafting segment 12...' })
      ].join('\n') + '\n',
      'utf8'
    );
    fs.utimesSync(childTranscript, fifteenSecAgoMs / 1000, fifteenSecAgoMs / 1000);

    fs.mkdirSync(path.join(orchBrain, '.system_generated', 'logs'), { recursive: true });
    const orchTranscript = path.join(orchBrain, '.system_generated', 'logs', 'transcript.jsonl');
    fs.writeFileSync(
      orchTranscript,
      [
        JSON.stringify({ type: 'USER_INPUT', created_at: new Date(twentyMinAgoMs).toISOString(), content: '<USER_REQUEST>ok, go ahead</USER_REQUEST>' }),
        JSON.stringify({ type: 'GENERIC', created_at: new Date(twentyMinAgoMs + 1_000).toISOString(), content: `Created the following subagent:\n{\n  "conversationId": "${childId}"\n}` }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date(twentyMinAgoMs + 2_000).toISOString(), content: 'Stage 3 is running via stage_orchestrator.', tool_calls: [] })
      ].join('\n') + '\n',
      'utf8'
    );
    fs.utimesSync(orchTranscript, (twentyMinAgoMs + 2_000) / 1000, (twentyMinAgoMs + 2_000) / 1000);

    fs.writeFileSync(
      path.join(wsDir, '.solony', 'sessions', `${orchId}.json`),
      JSON.stringify({
        schemaVersion: '0.2.0',
        conversationId: orchId,
        workspaceRoot: wsDir,
        artifactDirectoryPath: orchBrain,
        tier: 'ATOMIC',
        title: '[R47] Orchestrator Session',
        status: 'WAITING_FOR_USER',
        isWorking: false,
        progress: {
          percent: 30,
          status: 'WAITING_FOR_USER',
          reason: 'Stage 2 awaiting review',
          source: 'AGENT_MCP',
          updatedAtMs: twentyFiveMinAgoMs
        },
        git: { branch: 'feat/r47', uncommittedFiles: 0 },
        updatedAt: new Date(twentyFiveMinAgoMs).toISOString()
      }),
      'utf8'
    );

    const boardWhileSubagentRuns = getWorkspaceBoardState(wsDir);
    const activeProj = boardWhileSubagentRuns.atomicProjects.find((p) => p.conversationId === orchId);
    assert.ok(activeProj);
    assert.equal(activeProj.isWorking, true, 'orchestrator stays active past 10m while child subagent runs');
    assert.equal(activeProj.isWaitingForUser, false);
    assert.equal(activeProj.status, 'IN_PROGRESS');
    assert.equal(activeProj.progress.status, 'IN_PROGRESS');

    // 2. Even after child subagent stops without setting a new checkpoint, answered WAITING_FOR_USER stays IN_PROGRESS (never reverts to yellow)
    fs.writeFileSync(
      childTranscript,
      [
        JSON.stringify({ type: 'SYSTEM_MESSAGE', created_at: new Date(twentyMinAgoMs).toISOString(), content: `[Message] sender=${orchId} content=Run Stage 3` }),
        JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: new Date(fifteenSecAgoMs).toISOString(), content: 'Finished.', tool_calls: [] })
      ].join('\n') + '\n',
      'utf8'
    );
    fs.utimesSync(childTranscript, fifteenSecAgoMs / 1000, fifteenSecAgoMs / 1000);
    clearBrainInspectorCache();

    const boardAfterIdle = getWorkspaceBoardState(wsDir);
    const idleProj = boardAfterIdle.atomicProjects.find((p) => p.conversationId === orchId);
    assert.equal(idleProj.isWorking, false);
    assert.equal(idleProj.isWaitingForUser, false, 'stale WAITING_FOR_USER must not re-appear after newer USER_INPUT');
    assert.equal(idleProj.status, 'IN_PROGRESS');
    assert.equal(idleProj.progress.status, 'IN_PROGRESS');
    assert.equal(idleProj.progress.percent, 30);

    // Direct resolveEffectiveSessionProgress check
    const directResolved = resolveEffectiveSessionProgress({
      storedProgress: { percent: 45, status: 'WAITING_FOR_USER', source: 'AGENT_MCP', updatedAtMs: 1000 },
      storedStatus: 'WAITING_FOR_USER',
      lastUserInputMs: 2000,
      isWorking: false,
      brainIsWaitingForUser: false
    });
    assert.equal(directResolved.checkpointStatus, 'IN_PROGRESS');
    assert.equal(directResolved.isWaitingForUser, false);
    assert.equal(directResolved.staleWaitingCleared, true);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(brainsRoot, { recursive: true, force: true });
  }
});

test('resolveEffectiveSessionProgress (R47 / #86) - Failure Paths 1 & 2: invalid options, isWorking, or lastUserInputMs throws TypeError', async () => {
  const { resolveEffectiveSessionProgress } = await import('../src/core/solony-core.mjs');
  assert.throws(() => resolveEffectiveSessionProgress(null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => resolveEffectiveSessionProgress({ isWorking: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.isWorking must be a boolean\./
  });
  assert.throws(() => resolveEffectiveSessionProgress({ isWorking: false, lastUserInputMs: -1 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.lastUserInputMs must be a non-negative finite number\./
  });
});
