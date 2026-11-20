import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';

import {
  addRoadmapItem,
  compareWaveValues,
  extractInlineWaveTag,
  formatWorkerSessionTitle,
  getWorkspaceRoadmap,
  parseRoadmapMarkdown,
  prepareWorkerLaunch,
  serializeRoadmapMarkdown,
  setRoadmapItemWave,
  sortRoadmapItemsByWave,
  upsertRoadmapItem
} from '../src/core/solony-core.mjs';
import { updateRoadmapMarkdownInPlace } from '../src/core/roadmap-updater.mjs';
import { executeToolCall } from '../src/mcp/solony-mcp-server.mjs';

const { buildRoadmapPickerCatalog } = globalThis.SolonyChipPicker;
const {
  compareWaveValues: uiCompareWaveValues,
  persistRoadmapSortMode,
  renderRoadmapRow,
  renderRoadmapSortSelect,
  renderWaveBadge,
  renderWorkspaceTabPanel,
  resolveInitialRoadmapSortMode,
  sortRoadmapByWave
} = globalThis.SolonyCards;

// ===========================================================================
// 1. Inline `[wave:N]` Parser, Natural Comparator & Updater
// ===========================================================================

test('extractInlineWaveTag - Happy Path: extracts [wave:<N>] while preserving backtick code spans', () => {
  assert.deepEqual(
    extractInlineWaveTag('Implement Wave Support [#91] [wave:1]'),
    { cleanText: 'Implement Wave Support [#91]', wave: '1' }
  );
  assert.deepEqual(
    extractInlineWaveTag('Support Sortable `[wave:N]` Tag [#91] [wave:2.1]'),
    { cleanText: 'Support Sortable `[wave:N]` Tag [#91]', wave: '2.1' }
  );
  assert.deepEqual(
    extractInlineWaveTag('Support Sortable `[wave:1]` Tag [#91]'),
    { cleanText: 'Support Sortable `[wave:1]` Tag [#91]', wave: null }
  );
  assert.deepEqual(
    extractInlineWaveTag('Sub-wave item [Wave: 1a ]'),
    { cleanText: 'Sub-wave item', wave: '1a' }
  );
});

test('extractInlineWaveTag - Failure Path 1 & 2: rejects non-string input and ignores malformed wave tokens', () => {
  assert.throws(() => extractInlineWaveTag(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.throws(() => extractInlineWaveTag(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: rawText must be a string\./
  });
  assert.deepEqual(extractInlineWaveTag('Title [wave:...]'), {
    cleanText: 'Title [wave:...]',
    wave: null
  });
  assert.deepEqual(extractInlineWaveTag('Title [wave:]'), {
    cleanText: 'Title [wave:]',
    wave: null
  });
});

test('compareWaveValues & sortRoadmapItemsByWave - Happy Path: natural ordering (1 < 1a < 1b < 2 < 2.1 < 2.10 < 10) and un-waved items last', () => {
  const rawWaves = [null, '10', '2.10', '1b', '1', undefined, '2.1', '2', '1a', ''];
  const sorted = [...rawWaves].sort(compareWaveValues);
  assert.deepEqual(sorted.slice(0, 7), ['1', '1a', '1b', '2', '2.1', '2.10', '10']);
  assert.equal(compareWaveValues('1', 1), 0);
  assert.equal(compareWaveValues(null, undefined), 0);

  // Parity between core and UI wave comparators
  for (const a of ['1', '1a', '1b', '2', '2.1', '2.10', '10', null]) {
    for (const b of ['1', '1a', '1b', '2', '2.1', '2.10', '10', null]) {
      assert.equal(Math.sign(compareWaveValues(a, b)), Math.sign(uiCompareWaveValues(a, b)));
    }
  }

  const milestones = [
    { id: 'R1', title: 'Unwaved First', wave: null },
    { id: 'R2', title: 'Wave Ten', wave: '10' },
    { id: 'R3', title: 'Wave Two Point One', wave: '2.1' },
    { id: 'R4', title: 'Wave One B', wave: '1b' },
    { id: 'R5', title: 'Wave One A', wave: '1a' },
    { id: 'R6', title: 'Wave One Base', wave: '1' },
    { id: 'R7', title: 'Wave Two Base', wave: '2' },
    { id: 'R8', title: 'Wave One Tie', wave: '1' }
  ];
  const ordered = sortRoadmapItemsByWave(milestones);
  assert.deepEqual(
    ordered.map((m) => m.id),
    ['R6', 'R8', 'R5', 'R4', 'R7', 'R3', 'R2', 'R1']
  );
  // Does not mutate input array
  assert.equal(milestones[0].id, 'R1');
});

test('compareWaveValues & sortRoadmapItemsByWave - Failure Path 1 & 2: rejects invalid wave types and non-array/non-object items', () => {
  assert.throws(() => compareWaveValues(/** @type {any} */ ({}), '1'), {
    name: 'TypeError',
    message: /CRITICAL: waveA/
  });
  assert.throws(() => compareWaveValues('1', Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: waveB/
  });
  assert.throws(() => uiCompareWaveValues(/** @type {any} */ ([]), '1'), {
    name: 'TypeError',
    message: /CRITICAL: waveA/
  });
  assert.throws(() => uiCompareWaveValues('1', Number.POSITIVE_INFINITY), {
    name: 'TypeError',
    message: /CRITICAL: waveB/
  });

  assert.throws(() => sortRoadmapItemsByWave(/** @type {any} */ ('not-array')), {
    name: 'TypeError',
    message: /CRITICAL: items must be an Array\./
  });
  assert.throws(() => sortRoadmapItemsByWave(/** @type {any} */ ([null])), {
    name: 'TypeError',
    message: /CRITICAL: items\[0\] must be a non-null plain object\./
  });
});

test('parseRoadmapMarkdown, serializeRoadmapMarkdown, updateRoadmapMarkdownInPlace & upsertRoadmapItem - Happy Path: parses and preserves [wave:N] across formats and rollups', () => {
  const md = [
    '# Solony — Workspace Roadmap',
    '',
    '- [ ] **[R51]** Support Sortable `[wave:N]` Tag [#91] [wave:1] [model:carbon] *(2026-12-15 | Q4 2026)*',
    '  - [ ] **[R51.1]** **Parser**: Parse wave tokens [wave:1a] [model:flash]',
    '  - [ ] **[R51.2]** UI sorting [model:hydrogen] [wave:1b]',
    '- [ ] **[R52]** Post-date wave placement *(2026-12-31)* [wave:2.1] [model:argon]'
  ].join('\n');

  const parsed = parseRoadmapMarkdown(md);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, 'R51');
  assert.equal(parsed[0].title, 'Support Sortable `[wave:N]` Tag [#91]');
  assert.equal(parsed[0].wave, '1');
  assert.equal(parsed[0].recommendedModel, 'carbon');
  assert.equal(parsed[0].targetDate, '2026-12-15');
  assert.equal(parsed[0].timeframe, 'Q4 2026');
  assert.equal(parsed[0].subTasks[0].wave, '1a');
  assert.equal(parsed[0].subTasks[0].recommendedModel, 'flash');
  assert.equal(parsed[0].subTasks[0].description, 'Parse wave tokens');
  assert.equal(parsed[0].subTasks[1].wave, '1b');
  assert.equal(parsed[0].subTasks[1].recommendedModel, 'hydrogen');
  assert.equal(parsed[1].id, 'R52');
  assert.equal(parsed[1].wave, '2.1');
  assert.equal(parsed[1].recommendedModel, 'argon');
  assert.equal(parsed[1].targetDate, '2026-12-31');

  // Heading mode support
  const headingMd = '## [R1] Foundation [wave:1] [model:carbon] (2026-11-30)\n- [ ] **[R1.1]** Subtask [wave:1a]\n';
  const headingParsed = parseRoadmapMarkdown(headingMd);
  assert.equal(headingParsed[0].wave, '1');
  assert.equal(headingParsed[0].recommendedModel, 'carbon');
  assert.equal(headingParsed[0].subTasks[0].wave, '1a');

  // Round-trip serialization preserves wave & recommendedModel
  const serialized = serializeRoadmapMarkdown(parsed, 'Solony');
  const reparsed = parseRoadmapMarkdown(serialized);
  assert.equal(reparsed[0].wave, '1');
  assert.equal(reparsed[0].recommendedModel, 'carbon');
  assert.equal(reparsed[0].subTasks[0].wave, '1a');
  assert.equal(reparsed[0].subTasks[1].wave, '1b');
  assert.equal(reparsed[1].wave, '2.1');

  // In-place rollup and append preserve [wave:N]
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r51-upd-')).replace(/\\/g, '/');
  try {
    fs.mkdirSync(path.join(tmpDir, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'demo', name: 'Demo', roadmap: [] }));
    const rmPath = path.join(tmpDir, '.solony', 'ROADMAP.md');
    fs.writeFileSync(rmPath, md + '\n', 'utf8');

    const rolled = updateRoadmapMarkdownInPlace(rmPath, { id: 'R51.1', status: 'SHIPPED' });
    assert.equal(rolled[0].status, 'IN_PROGRESS');
    assert.equal(rolled[0].wave, '1');
    assert.equal(rolled[0].subTasks[0].wave, '1a');
    assert.match(fs.readFileSync(rmPath, 'utf8'), /- \[\/\] \*\*\[R51\]\*\* .* \[wave:1\] \[model:carbon\]/);

    const upserted = upsertRoadmapItem(tmpDir, {
      id: 'R53',
      title: 'Appended Wave Milestone',
      status: 'PLANNED',
      wave: '3',
      recommendedModel: 'hydrogen',
      targetDate: '2027-01-15'
    });
    assert.equal(upserted.roadmap[2].wave, '3');
    assert.match(fs.readFileSync(rmPath, 'utf8'), /- \[ \] \*\*\[R53\]\*\* Appended Wave Milestone \[wave:3\] \[model:hydrogen\] \*\(2027-01-15\)\*/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ===========================================================================
// 2. Roadmap Mutations & Solony MCP Tools (`solony_get_roadmap`, `solony_add_roadmap_item`, `solony_set_roadmap_wave`)
// ===========================================================================

test('MCP & Roadmap Mutations (wave) - Happy Path: solony_add_roadmap_item, solony_set_roadmap_wave, solony_get_roadmap, and worker title stripping', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r51-mcp-')).replace(/\\/g, '/');
  try {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'demo', name: 'Demo', roadmap: [] }));

    const r1 = executeToolCall('solony_add_roadmap_item', {
      workspacePath: root,
      title: 'Late Wave Ten',
      wave: 10,
      issues: [91]
    });
    assert.equal(r1.item.id, 'R1');
    assert.equal(r1.item.wave, '10');

    const r2 = executeToolCall('solony_add_roadmap_item', {
      workspacePath: root,
      title: 'First Wave [wave:1a]',
      recommendedModel: 'carbon',
      targetDate: '2026-12-20'
    });
    assert.equal(r2.item.id, 'R2');
    assert.equal(r2.item.wave, '1a');
    assert.equal(r2.item.recommendedModel, 'carbon');
    assert.equal(r2.item.title, 'First Wave');

    const r2Sub = addRoadmapItem(root, {
      parentId: 'R2',
      title: 'Subtask Wave',
      wave: '1b'
    });
    assert.equal(r2Sub.item.id, 'R2.1');
    assert.equal(r2Sub.item.wave, '1b');

    // Update wave via MCP setter while preserving [model:carbon] and *(2026-12-20)*
    const updatedR2 = executeToolCall('solony_set_roadmap_wave', {
      workspacePath: root,
      id: 'R2',
      wave: '2.1'
    });
    assert.equal(updatedR2.item.wave, '2.1');
    assert.equal(updatedR2.item.recommendedModel, 'carbon');
    assert.equal(updatedR2.item.targetDate, '2026-12-20');

    // Read sorted by wave via MCP solony_get_roadmap
    const sortedRoadmap = executeToolCall('solony_get_roadmap', {
      workspacePath: root,
      sortBy: 'wave'
    });
    assert.deepEqual(sortedRoadmap.items.map((i) => i.id), ['R2', 'R1']);
    assert.equal(sortedRoadmap.items[0].wave, '2.1');
    assert.equal(sortedRoadmap.items[0].subTasks[0].wave, '1b');

    // Filter by wave
    const waveFiltered = getWorkspaceRoadmap(root, { wave: 10 });
    assert.deepEqual(waveFiltered.items.map((i) => i.id), ['R1']);

    // Clear wave via null
    const clearedR1 = executeToolCall('solony_set_roadmap_wave', {
      workspacePath: root,
      id: 'R1',
      wave: null
    });
    assert.equal(clearedR1.item.wave, null);

    // Worker title & prompt strip unquoted [wave:...] while keeping backtick `[wave:N]`
    assert.equal(
      formatWorkerSessionTitle({ title: 'Support `[wave:N]` Tag [wave:1] [#91]', roadmapItemId: 'R51', issue: '#91' }),
      '[R51][#91] Support `[wave:N]` Tag'
    );
    const prep = prepareWorkerLaunch(root, {
      milestoneId: 'R2',
      title: 'First Wave [wave:2.1] [model:carbon]',
      branchStrategy: 'current_branch',
      model: 'gemini-4-carbon-medium'
    });
    assert.doesNotMatch(prep.prompt, /\[wave:2\.1\]/);

    // Chip picker catalog strips unquoted [wave:...]
    const pickerCat = buildRoadmapPickerCatalog([{ id: 'R51', title: 'Wave Feature [wave:1] [#91]', status: 'PLANNED' }]);
    assert.equal(pickerCat[0].title, 'Wave Feature');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('MCP & Roadmap Mutations (wave) - Failure Path 1 & 2: rejects malformed inline [wave:...], invalid wave values, unknown ids, and bad sortBy', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r51-fail-')).replace(/\\/g, '/');
  try {
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(path.join(root, '.solony'), { recursive: true });
    fs.writeFileSync(path.join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'demo', name: 'Demo', roadmap: [] }));
    fs.writeFileSync(path.join(root, '.solony', 'ROADMAP.md'), '# Demo\n\n- [ ] **[R1]** First\n', 'utf8');

    assert.throws(
      () => addRoadmapItem(root, { title: 'Bad inline [wave:...]' }),
      /CRITICAL: Malformed inline \[wave:\.\.\.\] tag/
    );
    assert.throws(
      () => addRoadmapItem(root, { title: 'Bad explicit wave', wave: 'bad wave!' }),
      /CRITICAL: Invalid wave/
    );
    assert.throws(
      () => addRoadmapItem(root, { title: 'Negative wave', wave: -1 }),
      /CRITICAL: wave must be a non-negative finite number/
    );
    assert.throws(
      () => setRoadmapItemWave(root, /** @type {any} */ ({ id: 'R1' })),
      /CRITICAL: wave \(string, number, or null\) is required\./
    );
    assert.throws(
      () => setRoadmapItemWave(root, { id: 'R999', wave: '1' }),
      /CRITICAL: Roadmap item 'R999' not found/
    );
    assert.throws(
      () => getWorkspaceRoadmap(root, { sortBy: /** @type {any} */ ('random') }),
      /CRITICAL: options\.sortBy must be one of/
    );
    assert.throws(
      () => executeToolCall('solony_set_roadmap_wave', { workspacePath: root, id: 'bad-id', wave: '1' }),
      /CRITICAL: id must match/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ===========================================================================
// 3. Roadmap UI (`SolonyCards` wave pill, natural sorting of open milestones, sort select, CSS)
// ===========================================================================

test('renderWaveBadge, sortRoadmapByWave, Roadmap Sort Persistence & renderWorkspaceTabPanel - Happy Path', () => {
  assert.equal(renderWaveBadge(null), '');
  assert.equal(renderWaveBadge(''), '');
  assert.match(renderWaveBadge('1'), /<span class="wave-pill" data-wave="1" title="Execution Wave 1">Wave 1<\/span>/);
  assert.match(renderWaveBadge('2.1'), /Wave 2\.1/);

  // Roadmap sort mode persistence
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, v); }
  };
  assert.equal(resolveInitialRoadmapSortMode(mockStorage, 'solony'), 'default');
  assert.equal(persistRoadmapSortMode(mockStorage, 'wave', 'solony'), 'wave');
  assert.equal(resolveInitialRoadmapSortMode(mockStorage, 'solony'), 'wave');

  const selectHtml = renderRoadmapSortSelect('wave');
  assert.match(selectHtml, /id="select-roadmap-sort"/);
  assert.match(selectHtml, /<option value="wave" selected>Execution Wave<\/option>/);

  // Natural sorting of open milestones by wave (with un-waved open items after waved open items, and shipped items below)
  const roadmap = [
    { id: 'R1', title: 'Shipped Wave 1', status: 'SHIPPED', wave: '1', subTasks: [] },
    { id: 'R2', title: 'Open Unwaved', status: 'PLANNED', wave: null, subTasks: [] },
    { id: 'R3', title: 'Open Wave 10', status: 'PLANNED', wave: '10', subTasks: [] },
    { id: 'R4', title: 'Open Wave 1b', status: 'IN_PROGRESS', wave: '1b', subTasks: [] },
    { id: 'R5', title: 'Support `[wave:N]` Tag [wave:1a] [#91]', status: 'PLANNED', wave: '1a', linkedIssues: [{ number: 91, title: 'Wave', state: 'OPEN', type: 'feature', url: 'https://github.com/org/repo/issues/91' }], subTasks: [] },
    { id: 'R6', title: 'Open Wave 1', status: 'PLANNED', wave: '1', subTasks: [] }
  ];

  const sorted = sortRoadmapByWave(roadmap);
  assert.deepEqual(sorted.map((m) => m.id), ['R6', 'R5', 'R4', 'R3', 'R2', 'R1']);

  // Row rendering omits inline Wave pill (replaced by wave-grouped sections), strips [wave:1a] & duplicate [#91], keeps backtick `[wave:N]`
  const rowHtml = renderRoadmapRow(roadmap[4], false, new Set());
  assert.doesNotMatch(rowHtml, /wave-pill/);
  assert.match(rowHtml, /<span class="roadmap-title">Support `\[wave:N\]` Tag<\/span>/);
  assert.doesNotMatch(rowHtml, /\[wave:1a\]/);

  // Panel rendering with roadmapSortMode: 'wave' groups open milestones into wave sections in natural order
  const panelHtml = renderWorkspaceTabPanel(
    { workspace: { name: 'Solony', roadmapFile: '.solony/ROADMAP.md', roadmap } },
    { activeTab: 'roadmap', scratchExpanded: false, roadmapSortMode: 'wave' }
  );
  assert.match(panelHtml, /id="select-roadmap-sort"/);
  assert.doesNotMatch(panelHtml, /wave-pill/);
  assert.match(panelHtml, /data-roadmap-section="wave-1"/);
  assert.match(panelHtml, /data-roadmap-section="wave-1a"/);
  assert.match(panelHtml, /data-roadmap-section="wave-1b"/);
  assert.match(panelHtml, /data-roadmap-section="wave-10"/);
  assert.match(panelHtml, /data-roadmap-section="wave-unassigned"/);
  const idxR6 = panelHtml.indexOf('>R6<');
  const idxR5 = panelHtml.indexOf('>R5<');
  const idxR4 = panelHtml.indexOf('>R4<');
  const idxR3 = panelHtml.indexOf('>R3<');
  const idxR2 = panelHtml.indexOf('>R2<');
  const idxR1 = panelHtml.indexOf('>R1<');
  assert.ok(idxR6 > 0 && idxR6 < idxR5 && idxR5 < idxR4 && idxR4 < idxR3 && idxR3 < idxR2 && idxR2 < idxR1);

  // Verify styles.css defines .wave-pill
  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.wave-pill\s*\{/);
});

test('Roadmap UI wave helpers - Failure Path 1 & 2: strict input validation throws CRITICAL TypeError', () => {
  assert.throws(() => renderWaveBadge(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: wave must be a string, finite number, null, or undefined\./
  });
  assert.throws(() => renderWaveBadge(Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: wave must be a string, finite number, null, or undefined\./
  });

  assert.throws(() => sortRoadmapByWave(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: roadmap must be an Array\./
  });
  assert.throws(() => sortRoadmapByWave(/** @type {any} */ (['bad'])), {
    name: 'TypeError',
    message: /CRITICAL: roadmap\[0\] must be a non-null plain object\./
  });

  assert.throws(() => resolveInitialRoadmapSortMode(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object/
  });
  assert.throws(() => resolveInitialRoadmapSortMode(null, /** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: workspaceId must be null, undefined, or a string\./
  });

  assert.throws(() => persistRoadmapSortMode(null, 'invalid-mode'), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of/
  });
  assert.throws(() => persistRoadmapSortMode(/** @type {any} */ ({}), 'wave'), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object/
  });

  assert.throws(() => renderRoadmapSortSelect(/** @type {any} */ (42)), {
    name: 'TypeError',
    message: /CRITICAL: currentSortMode must be a string, null, or undefined\./
  });
  assert.throws(() => renderRoadmapRow(/** @type {any} */ (null), false, new Set()), {
    name: 'TypeError',
    message: /CRITICAL: r must be a non-null plain object\./
  });
  assert.throws(
    () => renderWorkspaceTabPanel(
      { workspace: { name: 'Solony', roadmap: [] } },
      { activeTab: 'roadmap', scratchExpanded: false, roadmapSortMode: 'bogus' }
    ),
    {
      name: 'TypeError',
      message: /CRITICAL: viewOpts\.roadmapSortMode must be one of/
    }
  );
});
