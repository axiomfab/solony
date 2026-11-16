import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ensureRoadmapWorktree } from '../src/core/git-resolver.mjs';
import {
  ROADMAP_STATUS_VALUES,
  addRoadmapItem,
  getWorkspaceRoadmap,
  linkRoadmapIssues,
  resolveSolonyWorkspace,
  setRoadmapItemStatus
} from '../src/core/roadmap-mutations.mjs';

const DEFAULT_ROADMAP = [
  '# Demo — Workspace Roadmap',
  '',
  '> Important custom roadmap notes that must stay untouched.',
  '',
  '- [x] **[R1]** Bootstrap Core [#10]',
  '- [ ] **[R2]** Expand API [#12] *(2026-12-31 | Q4 2026)*',
  '  - [ ] **[R2.1]** Add read endpoints [#13]',
  '  - [ ] **[R2.2]** Add write endpoints',
  ''
].join('\n');

/**
 * @param {string|null} [roadmapMarkdown=DEFAULT_ROADMAP]
 * @returns {{ root: string, roadmapFile: string, cleanup: () => void }}
 */
function makeRoadmapWorkspace(roadmapMarkdown = DEFAULT_ROADMAP) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-rm-mut-')).replace(/\\/g, '/');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.solony'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.solony', 'workspace.json'),
    JSON.stringify({ schemaVersion: '0.2.0', workspaceId: 'demo', name: 'Demo', enabled: true, roadmap: [] }, null, 2),
    'utf8'
  );
  const roadmapFile = path.join(root, '.solony', 'ROADMAP.md');
  if (roadmapMarkdown !== null) {
    fs.writeFileSync(roadmapFile, roadmapMarkdown, 'utf8');
  }
  return { root, roadmapFile, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

// resolveSolonyWorkspace
test('resolveSolonyWorkspace - Happy Path: resolves root from nested dir and linked git worktree', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-rm-wt-')).replace(/\\/g, '/');
  try {
    execFileSync('git', ['init', '-b', 'main'], { cwd: tmpRoot, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRoot, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRoot, stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpRoot, 'README.md'), '# Demo\n', 'utf8');
    execFileSync('git', ['add', 'README.md'], { cwd: tmpRoot, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: tmpRoot, stdio: 'ignore' });

    fs.mkdirSync(path.join(tmpRoot, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, '.solony', 'workspace.json'), JSON.stringify({ name: 'Demo' }), 'utf8');
    fs.writeFileSync(path.join(tmpRoot, '.solony', 'ROADMAP.md'), DEFAULT_ROADMAP, 'utf8');

    const wt = ensureRoadmapWorktree(tmpRoot, 'R2', 'Expand API');
    const resolved = resolveSolonyWorkspace(wt.worktreePath);
    assert.equal(resolved.canonicalRoot.toLowerCase(), tmpRoot.toLowerCase());
    assert.equal(resolved.roadmapDisplayPath, '.solony/ROADMAP.md');
    assert.equal(resolved.workspaceConfig?.name, 'Demo');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('resolveSolonyWorkspace - Failure Path 1 & 2: rejects invalid paths and uninitialized workspaces', () => {
  assert.throws(() => resolveSolonyWorkspace(''), { name: 'TypeError', message: /CRITICAL: workspacePath must be a non-empty string\./ });
  assert.throws(() => resolveSolonyWorkspace(/** @type {string} */ (/** @type {unknown} */ (123))), { name: 'TypeError' });
  assert.throws(() => resolveSolonyWorkspace('C:/non-existent-solony-ws-99999'), /CRITICAL: workspacePath does not exist/);

  const uninitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-uninit-'));
  try {
    fs.mkdirSync(path.join(uninitDir, '.git'), { recursive: true });
    assert.throws(() => resolveSolonyWorkspace(uninitDir), /CRITICAL: Solony workspace is not initialized/);
  } finally {
    fs.rmSync(uninitDir, { recursive: true, force: true });
  }
});

// getWorkspaceRoadmap
test('getWorkspaceRoadmap - Happy Path: parses milestones, subtasks, counts, issues, and filters by status', () => {
  const ws = makeRoadmapWorkspace();
  try {
    assert.deepEqual(ROADMAP_STATUS_VALUES, ['PLANNED', 'IN_PROGRESS', 'SHIPPED']);
    const full = getWorkspaceRoadmap(ws.root);
    assert.equal(full.roadmapFile, '.solony/ROADMAP.md');
    assert.deepEqual(full.counts, { total: 2, planned: 1, inProgress: 0, shipped: 1 });
    assert.deepEqual(full.items[0].issues, ['#10']);
    assert.deepEqual(full.items[1].issues, ['#12', '#13']);
    assert.deepEqual(full.items[1].issueNumbers, [12, 13]);
    assert.equal(full.items[1].targetDate, '2026-12-31');
    assert.equal(full.items[1].timeframe, 'Q4 2026');
    assert.equal(full.items[1].subTasks.length, 2);
    assert.deepEqual(full.items[1].subTasks[0].issues, ['#13']);

    const plannedOnly = getWorkspaceRoadmap(ws.root, { status: 'PLANNED' });
    assert.equal(plannedOnly.items.length, 1);
    assert.equal(plannedOnly.items[0].id, 'R2');
    assert.deepEqual(plannedOnly.counts, { total: 2, planned: 1, inProgress: 0, shipped: 1 });
  } finally {
    ws.cleanup();
  }
});

test('getWorkspaceRoadmap - Failure Path 1 & 2: rejects invalid options/status and missing ROADMAP.md without fallback', () => {
  const ws = makeRoadmapWorkspace(null);
  try {
    fs.writeFileSync(path.join(ws.root, '.solony', 'workspace.json'), JSON.stringify({ name: 'Demo' }), 'utf8');
    assert.throws(() => getWorkspaceRoadmap(ws.root, /** @type {Record<string, unknown>} */ (/** @type {unknown} */ ([]))), TypeError);
    assert.throws(() => getWorkspaceRoadmap(ws.root, { status: /** @type {'PLANNED'} */ ('DONE') }), /CRITICAL: options\.status/);
    assert.throws(() => getWorkspaceRoadmap(ws.root), /CRITICAL: Roadmap file not found/);
    assert.equal(fs.existsSync(ws.roadmapFile), false);
  } finally {
    ws.cleanup();
  }
});

// setRoadmapItemStatus
test('setRoadmapItemStatus - Happy Path: updates subtask with parent rollup and supports cascadeSubTasks', () => {
  const ws = makeRoadmapWorkspace();
  try {
    const subProg = setRoadmapItemStatus(ws.root, { id: 'R2.1', status: 'IN_PROGRESS' });
    assert.equal(subProg.item.status, 'IN_PROGRESS');
    assert.equal(subProg.parent?.status, 'IN_PROGRESS');

    const subDone = setRoadmapItemStatus(ws.root, { id: 'R2.1', status: 'SHIPPED' });
    assert.equal(subDone.item.done, true);
    assert.equal(subDone.parent?.subProgress?.percent, 50);

    const cascaded = setRoadmapItemStatus(ws.root, { id: 'R2', status: 'SHIPPED', cascadeSubTasks: true });
    assert.equal(cascaded.item.status, 'SHIPPED');
    assert.equal(cascaded.item.subTasks.every((st) => st.status === 'SHIPPED' && st.done === true), true);
    assert.match(fs.readFileSync(ws.roadmapFile, 'utf8'), /Important custom roadmap notes/);
  } finally {
    ws.cleanup();
  }
});

test('setRoadmapItemStatus - Failure Path 1 & 2: rejects invalid inputs, unknown ids, and heading-only milestones', () => {
  const ws = makeRoadmapWorkspace('# Roadmap\n\n## [R1] Heading Only Milestone\n- [ ] **[R1.1]** Subtask\n');
  try {
    assert.throws(() => setRoadmapItemStatus(ws.root, { id: 'M1', status: 'SHIPPED' }), /CRITICAL: id must match/);
    assert.throws(() => setRoadmapItemStatus(ws.root, { id: 'R1.1', status: /** @type {'SHIPPED'} */ ('DONE') }), /CRITICAL: status must be one of/);
    assert.throws(() => setRoadmapItemStatus(ws.root, { id: 'R1.1', status: 'SHIPPED', cascadeSubTasks: /** @type {boolean} */ (/** @type {unknown} */ ('yes')) }), TypeError);
    assert.throws(() => setRoadmapItemStatus(ws.root, { id: 'R999', status: 'SHIPPED' }), /CRITICAL: Roadmap item 'R999' not found/);
    assert.throws(() => setRoadmapItemStatus(ws.root, { id: 'R1', status: 'SHIPPED' }), /does not have a checkbox line/);
  } finally {
    ws.cleanup();
  }
});

// addRoadmapItem
test('addRoadmapItem - Happy Path: auto-assigns milestone & subtask ids, appends issues/dates, preserves prose', () => {
  const ws = makeRoadmapWorkspace();
  try {
    const addedTop = addRoadmapItem(ws.root, {
      title: 'Add telemetry pipeline',
      issues: ['#55', 56],
      targetDate: '2026-12-20',
      timeframe: 'Q4 2026'
    });
    assert.equal(addedTop.item.id, 'R3');
    assert.equal(addedTop.item.status, 'PLANNED');
    assert.deepEqual(addedTop.item.issues, ['#55', '#56']);
    assert.equal(addedTop.item.targetDate, '2026-12-20');
    assert.equal(addedTop.item.timeframe, 'Q4 2026');

    const addedSub = addRoadmapItem(ws.root, {
      parentId: 'R3',
      title: 'Emit telemetry spans',
      status: 'IN_PROGRESS',
      issues: '#57'
    });
    assert.equal(addedSub.item.id, 'R3.1');
    assert.equal(addedSub.parent?.id, 'R3');
    assert.equal(addedSub.parent?.status, 'IN_PROGRESS');
    assert.deepEqual(addedSub.item.issues, ['#57']);

    const raw = fs.readFileSync(ws.roadmapFile, 'utf8');
    assert.match(raw, /Important custom roadmap notes/);
    assert.match(raw, /- \[\/\] \*\*\[R3\]\*\* Add telemetry pipeline \[#55\] \[#56\] \*\(2026-12-20 \| Q4 2026\)\*/);
    assert.match(raw, /^  - \[\/\] \*\*\[R3\.1\]\*\* Emit telemetry spans \[#57\]$/m);
  } finally {
    ws.cleanup();
  }
});

test('addRoadmapItem - Failure Path 1 & 2: rejects invalid fields, duplicate ids, and missing parent', () => {
  const ws = makeRoadmapWorkspace();
  try {
    assert.throws(() => addRoadmapItem(ws.root, { title: 'Line1\nLine2' }), /CRITICAL: title must be a non-empty single-line string/);
    assert.throws(() => addRoadmapItem(ws.root, { title: 'Sub', parentId: 'R2', targetDate: '2026-12-31' }), /only supported on top-level milestones/);
    assert.throws(() => addRoadmapItem(ws.root, { id: 'R2.3', parentId: 'R1', title: 'Mismatch' }), /does not match subtask id/);
    assert.throws(() => addRoadmapItem(ws.root, { id: 'R2', title: 'Duplicate' }), /already exists/);
    assert.throws(() => addRoadmapItem(ws.root, { parentId: 'R99', title: 'Orphan sub' }), /Parent milestone 'R99' not found/);
  } finally {
    ws.cleanup();
  }
});

// linkRoadmapIssues
test('linkRoadmapIssues - Happy Path: links and unlinks multiple issues on milestone and subtask', () => {
  const ws = makeRoadmapWorkspace();
  try {
    const linked = linkRoadmapIssues(ws.root, { id: 'R2.2', issues: ['#21', 20] });
    assert.deepEqual(linked.item.issues, ['#20', '#21']);
    assert.deepEqual(linked.parent?.issues, ['#12', '#13', '#20', '#21']);

    const unlinked = linkRoadmapIssues(ws.root, { id: 'R2.2', issues: 20, action: 'remove' });
    assert.deepEqual(unlinked.item.issues, ['#21']);
  } finally {
    ws.cleanup();
  }
});

test('linkRoadmapIssues - Failure Path 1 & 2: rejects invalid args and unknown milestone ids', () => {
  const ws = makeRoadmapWorkspace();
  try {
    assert.throws(() => linkRoadmapIssues(ws.root, { id: 'bad-id', issues: 1 }), /CRITICAL: id must match/);
    assert.throws(() => linkRoadmapIssues(ws.root, { id: 'R2', issues: [] }), /CRITICAL: issues must reference at least one/);
    assert.throws(() => linkRoadmapIssues(ws.root, { id: 'R2', issues: 1, action: /** @type {'add'} */ ('toggle') }), /CRITICAL: action must be 'add' or 'remove'/);
    assert.throws(() => linkRoadmapIssues(ws.root, { id: 'R999', issues: 1 }), /Milestone with id 'R999' not found/);
  } finally {
    ws.cleanup();
  }
});
