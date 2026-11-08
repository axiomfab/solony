import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  matchBranchPattern,
  harvestArtifactMetadata,
  writeScratchSession,
  evaluateAutoElevation,
  elevateSession
} from '../src/core/session-manager.mjs';

test('matchBranchPattern - Happy Path: matches wildcard patterns', () => {
  assert.equal(matchBranchPattern('feat/webgpu-water', 'feat/webgpu*'), true);
  assert.equal(matchBranchPattern('fix/issue-42-shader', 'fix/issue-42*'), true);
  assert.equal(matchBranchPattern('main', 'feat/*'), false);
});

test('matchBranchPattern - Failure Path 1 & 2: non-string inputs throw TypeError', () => {
  assert.throws(() => matchBranchPattern(null, 'feat/*'), {
    name: 'TypeError',
    message: /CRITICAL: branch and pattern must be strings\./
  });
  assert.throws(() => matchBranchPattern('main', undefined), {
    name: 'TypeError',
    message: /CRITICAL: branch and pattern must be strings\./
  });
});

test('harvestArtifactMetadata - Happy Path: parses metadata.json and task.md checkboxes', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-artifacts-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'task.md.metadata.json'),
      JSON.stringify({
        artifactType: 'ARTIFACT_TYPE_TASK',
        summary: 'Working on shader nodes',
        updatedAt: '2026-11-08T18:00:00Z'
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'task.md'),
      '- [x] Task 1\n- [x] Task 2\n- [/] Task 3\n- [ ] Task 4\n',
      'utf8'
    );

    const res = harvestArtifactMetadata(tmpDir);
    assert.equal(res.artifacts['task.md'].summary, 'Working on shader nodes');
    assert.deepEqual(res.taskProgress, { percent: 50, source: 'DERIVED' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('harvestArtifactMetadata - Failure Path 1 & 2: invalid path throws TypeError', () => {
  assert.throws(() => harvestArtifactMetadata(''), {
    name: 'TypeError',
    message: /CRITICAL: artifactDirectoryPath must be a non-empty string\./
  });
  assert.throws(() => harvestArtifactMetadata(null), {
    name: 'TypeError',
    message: /CRITICAL: artifactDirectoryPath must be a non-empty string\./
  });
});

test('writeScratchSession & evaluateAutoElevation - Happy Path: creates thin scratch and auto-elevates on feature branch', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-sess-'));
  try {
    const scratch = writeScratchSession(tmpDir, {
      conversationId: 'conv-12345678',
      lastEvent: 'PreInvocation',
      git: { branch: 'main', uncommittedFiles: 0 }
    });
    assert.equal(scratch.tier, 'SCRATCH');
    assert.equal(scratch.title, undefined);

    const elevated = evaluateAutoElevation(
      {
        ...scratch,
        git: { branch: 'fix/issue-42-water', uncommittedFiles: 2 }
      },
      []
    );
    assert.equal(elevated.tier, 'ATOMIC');
    assert.equal(elevated.elevationReason, 'feature_or_issue_branch');
    assert.equal(elevated.issue, '#42');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('writeScratchSession - Failure Path 1 & 2: missing payload or conversationId throws TypeError', () => {
  assert.throws(() => writeScratchSession('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: payload must be a non-null object\./
  });
  assert.throws(
    () => writeScratchSession('C:/tmp', { conversationId: '', git: { branch: 'main' } }),
    {
      name: 'TypeError',
      message: /CRITICAL: payload\.conversationId must be a non-empty string\./
    }
  );
});

test('evaluateAutoElevation - Failure Path 1 & 2: invalid arguments throw TypeError', () => {
  assert.throws(() => evaluateAutoElevation(null, []), {
    name: 'TypeError',
    message: /CRITICAL: sessionData must be a non-null object\./
  });
  assert.throws(() => evaluateAutoElevation({}, null), {
    name: 'TypeError',
    message: /CRITICAL: clusters must be an Array\./
  });
});

test('elevateSession - Happy Path & Failure Paths: promotes session and validates inputs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-elevate-'));
  try {
    writeScratchSession(tmpDir, {
      conversationId: 'conv-9999',
      lastEvent: 'Stop',
      git: { branch: 'main', uncommittedFiles: 0 }
    });

    const atomic = elevateSession(tmpDir, 'conv-9999', {
      title: 'Implement Exporter',
      roadmapItemId: 'R3',
      issue: '#99'
    });
    assert.equal(atomic.tier, 'ATOMIC');
    assert.equal(atomic.title, 'Implement Exporter');
    assert.equal(atomic.roadmapItemId, 'R3');
    assert.equal(atomic.issue, '#99');

    assert.throws(() => elevateSession('', 'conv-9999', {}), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => elevateSession(tmpDir, 'conv-9999', null), {
      name: 'TypeError',
      message: /CRITICAL: enrichment must be a non-null object\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
