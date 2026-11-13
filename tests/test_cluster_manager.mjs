import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { initWorkspace } from '../src/core/initializers.mjs';
import {
  bundleSessionsToCluster,
  unbundleSession,
  upsertClusterDeliverable,
  upsertRoadmapItem
} from '../src/core/cluster-manager.mjs';
import {
  parseRoadmapMarkdown,
  serializeRoadmapMarkdown,
  loadWorkspaceRoadmap
} from '../src/core/roadmap-markdown.mjs';

test('bundleSessionsToCluster & unbundleSession - Happy Path: bundles sessions and unbundles cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-cluster-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'diorama',
      name: 'Diorama',
      description: '3D builder'
    });

    const cluster = bundleSessionsToCluster(tmpDir, {
      clusterId: 'webgpu-migration',
      title: 'WebGPU Migration',
      roadmapItemId: 'R2',
      sessionIds: ['sess-1', 'sess-2'],
      deliverables: [
        { id: 'D1', title: 'Init WebGPU', done: true },
        { id: 'D2', title: 'Water Shader', done: false }
      ]
    });

    assert.equal(cluster.clusterId, 'webgpu-migration');
    assert.equal(cluster.progress.percent, 50);
    assert.deepEqual(cluster.bundledSessions, ['sess-1', 'sess-2']);

    const sess1 = JSON.parse(
      fs.readFileSync(path.join(tmpDir, '.solony', 'sessions', 'sess-1.json'), 'utf8')
    );
    assert.equal(sess1.tier, 'ATOMIC');
    assert.equal(sess1.clusterId, 'webgpu-migration');

    const { cluster: afterUnbundle, session: unbundledSess } = unbundleSession(
      tmpDir,
      'sess-2',
      'webgpu-migration'
    );
    assert.deepEqual(afterUnbundle.bundledSessions, ['sess-1']);
    assert.equal(unbundledSess.clusterId, null);
    assert.equal(unbundledSess.tier, 'ATOMIC');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bundleSessionsToCluster - Failure Path 1 & 2: missing clusterId or sessionIds throws TypeError', () => {
  assert.throws(() => bundleSessionsToCluster('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: clusterConfig must be a non-null object\./
  });
  assert.throws(
    () => bundleSessionsToCluster('C:/tmp', { clusterId: 'c1', title: 'T1', sessionIds: null }),
    {
      name: 'TypeError',
      message: /CRITICAL: clusterConfig\.sessionIds must be an Array\./
    }
  );
});

test('unbundleSession - Failure Path 1 & 2: invalid arguments or missing cluster file', () => {
  assert.throws(() => unbundleSession('', 'sess-1', 'c1'), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => unbundleSession('C:/tmp', 'sess-1', 'nonexistent-cluster-999'), {
    name: 'Error',
    message: /CRITICAL: Cluster file not found/
  });
});

test('upsertClusterDeliverable & upsertRoadmapItem - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-deliv-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'diorama',
      name: 'Diorama',
      description: '3D builder'
    });
    bundleSessionsToCluster(tmpDir, {
      clusterId: 'c1',
      title: 'Cluster 1',
      sessionIds: [],
      deliverables: [{ id: 'D1', title: 'First step', done: false }]
    });

    const updatedCluster = upsertClusterDeliverable(tmpDir, 'c1', { id: 'D1', done: true });
    assert.equal(updatedCluster.progress.percent, 100);

    const wsPath = path.join(tmpDir, '.solony', 'workspace.json');
    const beforeWsRaw = fs.readFileSync(wsPath, 'utf8');

    const updatedWs = upsertRoadmapItem(tmpDir, {
      id: 'R2',
      title: 'WebGPU Pipeline',
      status: 'IN_PROGRESS',
      targetDate: '2026-12-31',
      timeframe: 'Q4 2026',
      horizon: 'NOW'
    });
    assert.equal(updatedWs.roadmap.length, 1);
    assert.equal(updatedWs.roadmap[0].targetDate, '2026-12-31');
    assert.equal(fs.readFileSync(wsPath, 'utf8'), beforeWsRaw);

    assert.throws(() => upsertClusterDeliverable(tmpDir, 'c1', null), {
      name: 'TypeError',
      message: /CRITICAL: deliverableUpdate with a non-empty id string is required\./
    });
    assert.throws(() => upsertRoadmapItem(tmpDir, { id: '', title: 'X', status: 'PLANNED' }), {
      name: 'TypeError',
      message: /CRITICAL: item\.id must be a non-empty string\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseRoadmapMarkdown, serializeRoadmapMarkdown & loadWorkspaceRoadmap - Happy Path & Failure Paths', () => {
  const md = [
    '# Radio — Workspace Roadmap',
    '- [/] **[R1]** Folk & Roots *(2026-12-15 | Q4 2026)*',
    '  - [x] Bob Dylan / Big Pink',
    '  - [ ] Neil Young',
    '- [x] **[R2]** Jazz Foundations *(2026-11-01)*',
    '- [ ] **[R3]** Synthwave *(Q1 2027)*'
  ].join('\n');

  const items = parseRoadmapMarkdown(md);
  assert.equal(items.length, 3);
  assert.equal(items[0].id, 'R1');
  assert.equal(items[0].status, 'IN_PROGRESS');
  assert.equal(items[0].targetDate, '2026-12-15');
  assert.equal(items[0].timeframe, 'Q4 2026');
  assert.equal(items[0].subProgress.percent, 50);
  assert.equal(items[1].status, 'SHIPPED');
  assert.equal(items[2].status, 'PLANNED');

  const roundTrip = parseRoadmapMarkdown(serializeRoadmapMarkdown(items, 'Radio'));
  assert.equal(roundTrip.length, 3);
  assert.equal(roundTrip[0].subProgress.percent, 50);

  // Heading-based hierarchy (e.g., backlog/topics.md) -> R1 -> R1.1, R1.2
  const headingMd = [
    '# Radio Show Backlog',
    '## 7. Heavy Riffs & Proto-Metal',
    '- [x] **Jimi Hendrix: The Sonic Alchemist**: Monterey and Electric Lady.',
    '- [ ] **Black Sabbath**: Birmingham Foundry.',
    '## 9. Cosmic Country & Folk Roots',
    '- [ ] **The Band at Big Pink**: Upstate New York.'
  ].join('\n');
  const hItems = parseRoadmapMarkdown(headingMd);
  assert.equal(hItems.length, 2);
  assert.equal(hItems[0].id, 'R7');
  assert.equal(hItems[0].subTasks[0].id, 'R7.1');
  assert.equal(hItems[0].subTasks[0].title, 'Jimi Hendrix: The Sonic Alchemist');
  assert.equal(hItems[0].subTasks[0].done, true);
  assert.equal(hItems[0].subProgress.percent, 50);
  assert.equal(hItems[1].id, 'R9');
  assert.equal(hItems[1].subTasks[0].id, 'R9.1');

  assert.throws(() => parseRoadmapMarkdown(null), {
    name: 'TypeError',
    message: /CRITICAL: markdown must be a string\./
  });
  assert.throws(() => serializeRoadmapMarkdown('not-array', 'Radio'), {
    name: 'TypeError',
    message: /CRITICAL: items must be an Array\./
  });
  assert.throws(() => loadWorkspaceRoadmap('', {}), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
});
