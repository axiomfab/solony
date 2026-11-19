import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { initWorkspace } from '../src/core/initializers.mjs';
import {
  cleanSubTaskTitle,
  loadWorkspaceRoadmap,
  parseRoadmapMarkdown,
  resolveRoadmapFilePath,
  serializeRoadmapMarkdown,
  updateRoadmapMarkdownInPlace,
  upsertRoadmapItem
} from '../src/core/roadmap-markdown.mjs';

test('parseRoadmapMarkdown - Happy Path: resilient bullets, headings, marks and indentation', () => {
  const diverseMarkdown = [
    '# Workspace Roadmap',
    '',
    '> A general overview of the quarterly plan.',
    '',
    '## Phase 1: Core Engine',
    '+ [x] **[R1.1]** Fast Parser: handles all bullets',
    '* [/] **[R1.2]** Indented Workers: sub-workers setup',
    '',
    '### [R2] Extended Capabilities (2026-12-31 | Q4 2026)',
    '- [v] Milestone Subtask A',
    '\t- [X] Subtask B with tab indent',
    '  * [ ] Subtask C with space indent',
    '',
    '+ [ ] [R3] Loose Milestone *(2027-01-15)*'
  ].join('\n');

  const items = parseRoadmapMarkdown(diverseMarkdown);
  assert.equal(items.length, 3);

  // Milestone 1 (Phase 1)
  assert.equal(items[0].id, 'R1');
  assert.equal(items[0].title, 'Core Engine');
  assert.equal(items[0].subTasks.length, 2);
  assert.equal(items[0].subTasks[0].id, 'R1.1');
  assert.equal(items[0].subTasks[0].done, true);
  assert.equal(items[0].subTasks[1].status, 'IN_PROGRESS');
  assert.equal(items[0].subProgress.percent, 50);

  // Milestone 2 (R2)
  assert.equal(items[1].id, 'R2');
  assert.equal(items[1].targetDate, '2026-12-31');
  assert.equal(items[1].timeframe, 'Q4 2026');
  assert.equal(items[1].subTasks.length, 3);
  assert.equal(items[1].subTasks[0].done, true);
  assert.equal(items[1].subTasks[1].done, true);
  assert.equal(items[1].subTasks[2].done, false);

  // Milestone 3 (R3)
  assert.equal(items[2].id, 'R3');
  assert.equal(items[2].title, 'Loose Milestone');
  assert.equal(items[2].targetDate, '2027-01-15');
});

test('updateRoadmapMarkdownInPlace - Happy Path: non-destructive updates & parent-child status sync', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-roadmap-test-'));
  try {
    const filePath = join(tmpDir, 'ROADMAP.md');
    const initialContent = [
      '# Custom Project Document',
      '',
      'Some important prose documentation that must never be destroyed by serialization.',
      '',
      '- [ ] **[R1]** Foundation Features',
      '  - [ ] **[R1.1]** Architecture spec',
      '  - [ ] **[R1.2]** Implementation',
      ''
    ].join('\n');
    writeFileSync(filePath, initialContent, 'utf8');

    // Update subtask R1.1 to IN_PROGRESS -> parent becomes IN_PROGRESS (`[/]`), then back to PLANNED -> `[ ]`
    updateRoadmapMarkdownInPlace(filePath, { id: 'R1.1', status: 'IN_PROGRESS' });
    let currentRaw = readFileSync(filePath, 'utf8');
    assert.match(currentRaw, /-\s*\[\/\]\s*\*\*\[R1\]\*\*/);
    assert.match(currentRaw, /-\s*\[\/\]\s*\*\*\[R1\.1\]\*\*/);

    updateRoadmapMarkdownInPlace(filePath, { id: 'R1.1', status: 'PLANNED' });
    currentRaw = readFileSync(filePath, 'utf8');
    assert.match(currentRaw, /-\s*\[\s\]\s*\*\*\[R1\]\*\*/);
    assert.match(currentRaw, /-\s*\[\s\]\s*\*\*\[R1\.1\]\*\*/);

    // Update subtask R1.1 to SHIPPED -> parent should become IN_PROGRESS (`[/]`)
    updateRoadmapMarkdownInPlace(filePath, { id: 'R1.1', status: 'SHIPPED' });
    currentRaw = readFileSync(filePath, 'utf8');
    assert.match(currentRaw, /-\s*\[\/\]\s*\*\*\[R1\]\*\*/);
    assert.match(currentRaw, /-\s*\[x\]\s*\*\*\[R1.1\]\*\*/);
    assert.match(currentRaw, /Some important prose documentation/);

    // Update subtask R1.2 to SHIPPED -> all subtasks done, parent should become SHIPPED (`[x]`)
    updateRoadmapMarkdownInPlace(filePath, { id: 'R1.2', status: 'SHIPPED' });
    currentRaw = readFileSync(filePath, 'utf8');
    assert.match(currentRaw, /-\s*\[x\]\s*\*\*\[R1\]\*\*/);

    // Non-destructive append: add milestone R2 without destroying custom prose
    updateRoadmapMarkdownInPlace(filePath, { id: 'R2', title: 'New Feature', status: 'PLANNED' });
    currentRaw = readFileSync(filePath, 'utf8');
    assert.match(currentRaw, /-\s*\[\s*\]\s*\*\*\[R2\]\*\* New Feature/);
    assert.match(currentRaw, /Some important prose documentation/);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('parseRoadmapMarkdown - Failure Path 1: invalid argument types throw TypeError', () => {
  assert.throws(() => parseRoadmapMarkdown(null), {
    name: 'TypeError',
    message: /CRITICAL: markdown must be a string\./
  });
  assert.throws(() => parseRoadmapMarkdown(123), {
    name: 'TypeError',
    message: /CRITICAL: markdown must be a string\./
  });
});

test('parseRoadmapMarkdown - Failure Path 2: empty, whitespace or null-byte corrupted content handles safely', () => {
  assert.deepEqual(parseRoadmapMarkdown(''), []);
  assert.deepEqual(parseRoadmapMarkdown('   \r\n\t  '), []);
  assert.deepEqual(parseRoadmapMarkdown('\0\0\0\0'), []);
});

test('updateRoadmapMarkdownInPlace - Failure Path 1 & 2: invalid inputs throw TypeError', () => {
  assert.throws(() => updateRoadmapMarkdownInPlace('', { id: 'R1' }), {
    name: 'TypeError',
    message: /CRITICAL: filePath must be a non-empty string\./
  });
  assert.throws(() => updateRoadmapMarkdownInPlace('/some/path.md', null), {
    name: 'TypeError',
    message: /CRITICAL: item with a valid non-empty id string is required\./
  });
  assert.throws(() => updateRoadmapMarkdownInPlace('/some/path.md', { id: '' }), {
    name: 'TypeError',
    message: /CRITICAL: item with a valid non-empty id string is required\./
  });
});

test('upsertRoadmapItem, serializeRoadmapMarkdown & loadWorkspaceRoadmap - Happy Path & Failure Paths', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'solony-roadmap-upsert-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'diorama',
      name: 'Diorama',
      description: '3D builder'
    });
    const wsPath = join(tmpDir, '.solony', 'workspace.json');
    const beforeWsRaw = readFileSync(wsPath, 'utf8');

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
    assert.equal(readFileSync(wsPath, 'utf8'), beforeWsRaw);

    const roundTrip = parseRoadmapMarkdown(serializeRoadmapMarkdown(updatedWs.roadmap, 'Diorama'));
    assert.equal(roundTrip.length, 1);
    assert.equal(roundTrip[0].id, 'R2');

    const loaded = loadWorkspaceRoadmap(tmpDir, updatedWs);
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].id, 'R2');

    assert.throws(() => upsertRoadmapItem('', { id: 'R1', title: 'X', status: 'PLANNED' }), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => upsertRoadmapItem(tmpDir, { id: '', title: 'X', status: 'PLANNED' }), {
      name: 'TypeError',
      message: /CRITICAL: item\.id must be a non-empty string\./
    });
    assert.throws(() => serializeRoadmapMarkdown('not-array', 'Radio'), {
      name: 'TypeError',
      message: /CRITICAL: items must be an Array\./
    });
    assert.throws(() => loadWorkspaceRoadmap('', {}), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
