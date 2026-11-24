import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';

import {
  compareWaveValues,
  sortIssuesByWave
} from '../src/core/solony-core.mjs';

const {
  compareWaveValues: uiCompareWaveValues,
  persistIssuesSortMode,
  renderIssuesSortSelect,
  renderWaveBadge,
  renderWorkspaceTabPanel,
  resolveInitialIssuesSortMode,
  sortIssuesByWave: uiSortIssuesByWave
} = globalThis.SolonyCards;

test('compareWaveValues & sortIssuesByWave - Happy Path: natural ordering (1 < 1a < 1b < 2 < 2.1 < 2.10 < 10) and un-waved items last', () => {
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

  const issues = [
    { number: 1, title: 'Unwaved First', state: 'OPEN', wave: null },
    { number: 2, title: 'Wave Ten', state: 'OPEN', wave: 10 },
    { number: 3, title: 'Wave Two', state: 'OPEN', wave: 2 },
    { number: 4, title: 'Wave One', state: 'OPEN', wave: 1 }
  ];
  const ordered = sortIssuesByWave(issues);
  assert.deepEqual(ordered.map((i) => i.number), [4, 3, 2, 1]);
  assert.deepEqual(uiSortIssuesByWave(issues).map((i) => i.number), [4, 3, 2, 1]);
});

test('compareWaveValues & sortIssuesByWave - Failure Path 1 & 2: rejects invalid wave types and non-array/non-object items', () => {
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

  assert.throws(() => sortIssuesByWave(/** @type {any} */ ('not-array')), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => sortIssuesByWave(/** @type {any} */ ([null])), {
    name: 'TypeError',
    message: /CRITICAL: issues\[0\] must be a non-null plain object\./
  });
});

test('renderWaveBadge, Issues Sort Persistence & renderWorkspaceTabPanel - Happy Path', () => {
  assert.equal(renderWaveBadge(null), '');
  assert.equal(renderWaveBadge(''), '');
  assert.match(renderWaveBadge('1'), /<span class="wave-pill" data-wave="1" title="Execution Wave 1">Wave 1<\/span>/);
  assert.match(renderWaveBadge('2.1'), /Wave 2\.1/);

  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, v); }
  };
  assert.equal(resolveInitialIssuesSortMode(mockStorage, 'solony'), 'default');
  assert.equal(persistIssuesSortMode(mockStorage, 'wave', 'solony'), 'wave');
  assert.equal(resolveInitialIssuesSortMode(mockStorage, 'solony'), 'wave');

  const selectHtml = renderIssuesSortSelect('wave');
  assert.match(selectHtml, /id="select-issues-sort"/);
  assert.match(selectHtml, /<option value="wave" selected>Execution Wave<\/option>/);

  const issues = [
    { number: 1, title: 'Closed Wave 1', state: 'CLOSED', type: 'task', wave: 1, subIssues: [] },
    { number: 2, title: 'Open Unwaved', state: 'OPEN', type: 'task', wave: null, subIssues: [] },
    { number: 3, title: 'Open Wave 10', state: 'OPEN', type: 'feature', wave: 10, subIssues: [] },
    { number: 6, title: 'Open Wave 1', state: 'OPEN', type: 'feature', wave: 1, subIssues: [] }
  ];

  const panelHtml = renderWorkspaceTabPanel(
    { workspace: { name: 'Solony', issues } },
    { activeTab: 'issues', scratchExpanded: false, issuesSortMode: 'wave' }
  );
  assert.match(panelHtml, /id="btn-toggle-issues-sort"/);
  assert.match(panelHtml, /id="issues-sort-drawer"/);
  assert.match(panelHtml, /data-issues-section="wave-1"/);
  assert.match(panelHtml, /data-issues-section="wave-10"/);
  assert.match(panelHtml, /data-issues-section="wave-unassigned"/);

  const stylesCss = fs.readFileSync(path.resolve('sidecars/solony-panel/ui/styles.css'), 'utf8');
  assert.match(stylesCss, /\.wave-pill\s*\{/);
});

test('Issues UI wave helpers - Failure Path 1 & 2: strict input validation throws CRITICAL TypeError', () => {
  assert.throws(() => renderWaveBadge(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: wave must be a string, finite number, null, or undefined\./
  });
  assert.throws(() => renderWaveBadge(Number.NaN), {
    name: 'TypeError',
    message: /CRITICAL: wave must be a string, finite number, null, or undefined\./
  });

  assert.throws(() => uiSortIssuesByWave(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => uiSortIssuesByWave(/** @type {any} */ (['bad'])), {
    name: 'TypeError',
    message: /CRITICAL: issues\[0\] must be a non-null plain object\./
  });

  assert.throws(() => resolveInitialIssuesSortMode(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: storage must be null, undefined, or a Storage-like object/
  });
  assert.throws(() => persistIssuesSortMode(null, 'invalid-mode'), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of/
  });
  assert.throws(() => renderIssuesSortSelect(/** @type {any} */ (42)), {
    name: 'TypeError',
    message: /CRITICAL: currentSortMode must be a string, null, or undefined\./
  });
  assert.throws(
    () => renderWorkspaceTabPanel(
      { workspace: { name: 'Solony', issues: [] } },
      { activeTab: 'issues', scratchExpanded: false, issuesSortMode: 'bogus' }
    ),
    {
      name: 'TypeError',
      message: /CRITICAL: viewOpts\.issuesSortMode must be one of/
    }
  );
});
