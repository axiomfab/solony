import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initWorkspace, initProgram, computeProgress } from '../src/core/initializers.mjs';

test('initWorkspace - Happy Path: scaffolds .solony/workspace.json, projects/, and sessions/', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-init-ws-'));
  try {
    const ws = initWorkspace(tmpDir, {
      workspaceId: 'core-engine',
      name: 'Core Engine',
      description: 'Low-latency compute runtime.',
      roadmap: [
        {
          id: 'R1',
          title: 'Initial release',
          status: 'IN_PROGRESS',
          targetDate: '2026-12-31',
          timeframe: 'Q4 2026',
          horizon: 'NOW'
        }
      ]
    });

    assert.equal(ws.workspaceId, 'core-engine');
    assert.equal(ws.enabled, true);
    assert.equal(ws.roadmap.length, 1);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'workspace.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'projects')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'sessions')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('initWorkspace - Failure Path 1: missing options throws TypeError', () => {
  assert.throws(() => initWorkspace('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null object\./
  });
});

test('initWorkspace - Failure Path 2: empty workspaceId throws TypeError', () => {
  assert.throws(
    () => initWorkspace('C:/tmp', { workspaceId: '  ', name: 'Test', description: 'Desc' }),
    {
      name: 'TypeError',
      message: /CRITICAL: options\.workspaceId must be a non-empty string\./
    }
  );
});

test('initProgram - Happy Path: creates .solony/program.json', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-init-prog-'));
  try {
    const prog = initProgram(tmpDir, {
      programId: 'q4-portfolio',
      name: 'Q4 Portfolio',
      objective: 'Ship v0.2 across all repositories.',
      workspaces: [{ workspaceId: 'core-engine', path: tmpDir, priority: 'P0', active: true }]
    });

    assert.equal(prog.programId, 'q4-portfolio');
    assert.equal(prog.workspaces.length, 1);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'program.json')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('initProgram - Failure Path 1: invalid programRoot throws TypeError', () => {
  assert.throws(() => initProgram('', { programId: 'p1', name: 'P1', objective: 'Obj' }), {
    name: 'TypeError',
    message: /CRITICAL: programRoot must be a non-empty string\./
  });
});

test('initProgram - Failure Path 2: missing programId throws TypeError', () => {
  assert.throws(() => initProgram('C:/tmp', { programId: '', name: 'P1', objective: 'Obj' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.programId must be a non-empty string\./
  });
});

test('computeProgress - Happy Path: calculates accurate percentage', () => {
  const deliverables = [
    { id: 'D1', done: true },
    { id: 'D2', done: true },
    { id: 'D3', done: false },
    { id: 'D4', done: true }
  ];
  const progress = computeProgress(deliverables, 'done');
  assert.deepEqual(progress, { percent: 75, source: 'DERIVED' });
});

test('computeProgress - Failure Path 1: non-array items throws TypeError', () => {
  assert.throws(() => computeProgress(null, 'done'), {
    name: 'TypeError',
    message: /CRITICAL: items must be an Array\./
  });
});

test('computeProgress - Failure Path 2: invalid doneField throws TypeError', () => {
  assert.throws(() => computeProgress([], ''), {
    name: 'TypeError',
    message: /CRITICAL: doneField must be a non-empty string\./
  });
});
