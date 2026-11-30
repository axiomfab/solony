import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseIssueKey,
  normalizeIssueKey,
  getIssueKey,
  compareIssueKeys,
  extractIssueKeyReferences,
  issueKeyToWorktreeSlugPrefix
} from '../src/core/issue-keys.mjs';

import {
  extractIssueReferences,
  normalizeSessionIssues,
  categorizeIssue,
  assembleIssueHierarchy,
  sortIssuesByGroupAndOrder,
  summarizeIssueBundles,
  enrichIssuesWithSessions,
  filterIssuesBySearchQuery
} from '../src/core/github-issues.mjs';

import {
  formatWorkerSessionTitle,
  prepareWorkerLaunch
} from '../src/core/worker-launcher.mjs';

import { evaluateAutoElevation } from '../src/core/session-manager.mjs';
import { attachSessionIssues, detachSessionIssues } from '../src/core/session-mutations.mjs';
import { collectIssueNumbersForClose } from '../src/core/solony-core.mjs';
import { buildWorkspaceIssuesSummary } from '../src/core/portfolio-aggregator.mjs';
import { paginateLinearIssues } from '../src/core/linear-issues.mjs';

import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

const {
  parseDirectIssueToken,
  normalizePickerValues,
  buildIssuePickerCatalog,
  filterIssuePickerItems
} = globalThis.SolonyChipPicker;

const {
  resolveIssueEntries,
  parseFocusIssueNumbers,
  resolveIssueFocusPlan,
  renderIssueChip
} = globalThis.SolonyChipPopovers;

const {
  renderIssuePills,
  renderSessionIssueLink,
  resolveSessionIssues,
  renderIssuePriorityPicker,
  renderIssueModelPicker,
  renderIssueStatusPicker,
  renderIssueRow,
  renderIssueBundleRow
} = globalThis.SolonyCards;

const {
  parseEditSessionIssuesInput,
  resolveRecommendedModelDetailsForIssues
} = globalThis.SolonyModals;

function createTempGitRepo() {
  const dir = mkdtempSync(join(tmpdir(), 'solony-issue-keys-'));
  execFileSync('git', ['init', '-b', 'main'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@solony.dev'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Solony Test'], { cwd: dir, stdio: 'ignore' });
  writeFileSync(join(dir, 'README.md'), '# test\n');
  execFileSync('git', ['add', '.'], { cwd: dir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: dir, stdio: 'ignore' });
  mkdirSync(join(dir, '.solony', 'sessions'), { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// 1. Core issue-keys.mjs (1 Happy Path + 2 Failure Paths per exported fn)
// ---------------------------------------------------------------------------

test('parseIssueKey (#179) - Happy Path & Failure Paths', () => {
  assert.deepEqual(parseIssueKey(42), { provider: 'github', key: '#42', number: 42, prefix: null });
  assert.deepEqual(parseIssueKey('#42'), { provider: 'github', key: '#42', number: 42, prefix: null });
  assert.deepEqual(parseIssueKey('GH-42'), { provider: 'github', key: '#42', number: 42, prefix: null });
  assert.deepEqual(parseIssueKey('issue-42'), { provider: 'github', key: '#42', number: 42, prefix: null });
  assert.deepEqual(parseIssueKey('https://github.com/org/repo/issues/42'), { provider: 'github', key: '#42', number: 42, prefix: null });
  assert.deepEqual(parseIssueKey('AXI-12'), { provider: 'linear', key: 'AXI-12', number: 12, prefix: 'AXI' });
  assert.deepEqual(parseIssueKey('axi-12'), { provider: 'linear', key: 'AXI-12', number: 12, prefix: 'AXI' });
  assert.deepEqual(parseIssueKey('[SOL-42]'), { provider: 'linear', key: 'SOL-42', number: 42, prefix: 'SOL' });
  assert.deepEqual(
    parseIssueKey('https://linear.app/acme/issue/ENG2-9/generalize-keys'),
    { provider: 'linear', key: 'ENG2-9', number: 9, prefix: 'ENG2' }
  );

  // Failure path 1: invalid input types throw TypeError
  assert.throws(() => parseIssueKey(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => parseIssueKey({}), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: invalid numbers/strings return null
  assert.equal(parseIssueKey(0), null);
  assert.equal(parseIssueKey(-5), null);
  assert.equal(parseIssueKey('not-an-issue'), null);
  assert.equal(parseIssueKey('AXI-0'), null);
});

test('normalizeIssueKey (#179) - Happy Path & Failure Paths', () => {
  assert.equal(normalizeIssueKey(123), '#123');
  assert.equal(normalizeIssueKey('#123'), '#123');
  assert.equal(normalizeIssueKey('axi-12'), 'AXI-12');
  assert.equal(normalizeIssueKey('https://linear.app/acme/issue/SOL-7/slug'), 'SOL-7');

  // Failure path 1: non-string/non-number throws TypeError
  assert.throws(() => normalizeIssueKey(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeIssueKey([]), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: non-positive number or malformed string throws RangeError/Error
  assert.throws(() => normalizeIssueKey(0), { name: 'RangeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeIssueKey('bad-ref'), { name: 'Error', message: /CRITICAL:/ });
});

test('getIssueKey (#179) - Happy Path & Failure Paths', () => {
  assert.equal(getIssueKey({ number: 179 }), '#179');
  assert.equal(getIssueKey({ key: 'AXI-12', number: 12 }), 'AXI-12');
  assert.equal(getIssueKey({ identifier: 'sol-42' }), 'SOL-42');

  // Failure path 1: non-object throws TypeError
  assert.throws(() => getIssueKey(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getIssueKey([]), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: missing or invalid key/identifier/number throws TypeError
  assert.throws(() => getIssueKey({ title: 'No key' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getIssueKey({ key: 'bad' }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('compareIssueKeys (#179) - Happy Path & Failure Paths', () => {
  const unsorted = ['SOL-10', 'AXI-10', '#100', 'AXI-2', '#12', 'SOL-2'];
  assert.deepEqual([...unsorted].sort(compareIssueKeys), ['#12', '#100', 'AXI-2', 'AXI-10', 'SOL-2', 'SOL-10']);

  // Failure path 1: invalid keyA throws TypeError
  assert.throws(() => compareIssueKeys('', '#1'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => compareIssueKeys(null, '#1'), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: invalid keyB throws TypeError
  assert.throws(() => compareIssueKeys('#1', ''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => compareIssueKeys('#1', 42), { name: 'TypeError', message: /CRITICAL:/ });
});

test('extractIssueKeyReferences & extractIssueReferences (#179) - Happy Path & Failure Paths', () => {
  const text = 'Fix #42, GH-99, AXI-12, [sol-7], https://linear.app/acme/issue/ENG-3/title, ignore UTF-8 and SHA-256.';
  assert.deepEqual(extractIssueKeyReferences(text), ['#42', '#99', 'AXI-12', 'ENG-3', 'SOL-7']);
  assert.deepEqual(extractIssueReferences(text), [42, 99, 'AXI-12', 'ENG-3', 'SOL-7']);
  // GitHub-only text still returns pure numbers for backward compatibility
  assert.deepEqual(extractIssueReferences('Fix #42 and issue-101'), [42, 101]);

  // Failure path 1: non-string throws TypeError
  assert.throws(() => extractIssueKeyReferences(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => extractIssueKeyReferences(123), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: empty or noise-only string returns empty array
  assert.deepEqual(extractIssueKeyReferences(''), []);
  assert.deepEqual(extractIssueKeyReferences('Use UTF-8 and SHA-256 over HTTP-2'), []);
});

test('issueKeyToWorktreeSlugPrefix (#179) - Happy Path & Failure Paths', () => {
  assert.equal(issueKeyToWorktreeSlugPrefix('#179'), 'issue-179');
  assert.equal(issueKeyToWorktreeSlugPrefix(179), 'issue-179');
  assert.equal(issueKeyToWorktreeSlugPrefix('AXI-12'), 'axi-12');
  assert.equal(issueKeyToWorktreeSlugPrefix('sol-42'), 'sol-42');

  // Failure path 1: invalid type throws TypeError
  assert.throws(() => issueKeyToWorktreeSlugPrefix(null), { name: 'TypeError', message: /CRITICAL:/ });

  // Failure path 2: invalid key throws Error
  assert.throws(() => issueKeyToWorktreeSlugPrefix('invalid-key'), { name: 'Error', message: /CRITICAL:/ });
});

// ---------------------------------------------------------------------------
// 2. Core github-issues.mjs, worker-launcher.mjs, session-manager & mutations
// ---------------------------------------------------------------------------

test('normalizeSessionIssues, categorizeIssue, hierarchy, bundles, sort, search & enrichment (#179)', () => {
  assert.deepEqual(
    normalizeSessionIssues(['#42', 'axi-12', 'SOL-3', '[AXI-12]', 7]),
    ['#7', '#42', 'AXI-12', 'SOL-3']
  );

  const linearParent = categorizeIssue({
    identifier: 'AXI-10',
    title: 'Linear Epic',
    state: 'OPEN',
    labels: ['enhancement', 'P1', 'wave:1', 'bundle:linear-core'],
    branchName: 'lukas/axi-10-linear-epic',
    url: 'https://linear.app/acme/issue/AXI-10/linear-epic'
  });
  assert.equal(linearParent.key, 'AXI-10');
  assert.equal(linearParent.number, 10);
  assert.equal(linearParent.branchName, 'lukas/axi-10-linear-epic');
  assert.equal(linearParent.provider, 'linear');

  const linearChild = categorizeIssue({
    key: 'AXI-12',
    title: 'Generalize keys',
    state: 'OPEN',
    labels: ['P2', 'wave:1', 'bundle:linear-core'],
    parentIssueKey: 'AXI-10'
  });

  const hierarchy = assembleIssueHierarchy([linearChild, linearParent]);
  const parentEntry = hierarchy.find((i) => i.key === 'AXI-10');
  assert.ok(parentEntry);
  assert.equal(parentEntry.subIssues.length, 1);
  assert.equal(parentEntry.subIssues[0].key, 'AXI-12');

  const sorted = sortIssuesByGroupAndOrder([linearChild, linearParent], { groupBy: 'none', orderBy: 'number' });
  assert.deepEqual(sorted.map((i) => i.key), ['AXI-10', 'AXI-12']);

  const bundles = summarizeIssueBundles([linearParent, linearChild]);
  assert.equal(bundles.length, 1);
  assert.deepEqual(bundles[0].issueKeys, ['AXI-10', 'AXI-12']);

  const enriched = enrichIssuesWithSessions([linearParent, linearChild], [
    {
      conversationId: 'conv-linear-1',
      title: 'Working on AXI-12',
      issues: ['AXI-12'],
      isWorking: true,
      progress: { percent: 60, source: 'AGENT_MCP' }
    }
  ]);
  const enrichedChild = enriched.find((i) => i.key === 'AXI-12');
  assert.equal(enrichedChild.linkedCount, 1);
  assert.equal(enrichedChild.progress.percent, 60);
  assert.equal(enrichedChild.effectiveStatus, 'IN_PROGRESS');

  const filtered = filterIssuesBySearchQuery([linearParent, linearChild], 'AXI-12');
  assert.deepEqual(filtered.map((i) => i.key), ['AXI-12']);
});

test('formatWorkerSessionTitle, prepareWorkerLaunch, evaluateAutoElevation & session mutations with AXI-12 (#179)', () => {
  assert.equal(
    formatWorkerSessionTitle({ title: '[AXI-12] Generalize issue keys', issues: ['AXI-12'] }),
    '[AXI-12] Generalize issue keys'
  );
  assert.equal(
    formatWorkerSessionTitle({ title: 'Multi issue work', issues: ['SOL-5', '#12', 'AXI-2'] }),
    '[#12][AXI-2][SOL-5] Multi issue work'
  );

  const repo = createTempGitRepo();
  try {
    // 1. Default Linear worktree slug (`axi-12-...`)
    const launch1 = prepareWorkerLaunch(repo, {
      title: 'Generalize issue keys',
      issues: ['AXI-12'],
      branchStrategy: 'isolated_worktree'
    });
    assert.equal(launch1.formattedTitle, '[AXI-12] Generalize issue keys');
    assert.match(launch1.prompt, /Start an Atomic Project addressing Issue \[AXI-12\] Generalize issue keys\./);
    assert.match(launch1.worktree.branchName, /^feat\/axi-12-/);
    assert.deepEqual(launch1.launchConfig.issues, ['AXI-12']);

    // 2. Prefer explicit `branchName` from cached Linear issue when provided
    writeFileSync(
      join(repo, '.solony', 'issues.json'),
      JSON.stringify([{ key: 'AXI-20', title: 'Custom branch test', state: 'OPEN', branchName: 'lukas/axi-20-custom-branch' }])
    );
    const launch2 = prepareWorkerLaunch(repo, {
      title: 'Custom branch test',
      issues: ['AXI-20'],
      branchStrategy: 'isolated_worktree'
    });
    assert.equal(launch2.worktree.branchName, 'lukas/axi-20-custom-branch');

    // 3. Auto-elevation recognizes `[AXI-12] Title` and `Start an Atomic Project addressing Issue [AXI-12]`
    const elevated = evaluateAutoElevation({
      conversationId: 'conv-lin-elev',
      tier: 'SCRATCH',
      annotationTitle: '[AXI-12] Generalize issue keys',
      git: { branch: 'main', uncommittedFiles: 0 }
    });
    assert.equal(elevated.tier, 'ATOMIC');
    assert.equal(elevated.issue, 'AXI-12');
    assert.deepEqual(elevated.issues, ['AXI-12']);

    // 4. Session mutations attach/detach AXI-12
    writeFileSync(
      join(repo, '.solony', 'sessions', 'conv-lin-mut.json'),
      JSON.stringify({
        conversationId: 'conv-lin-mut',
        tier: 'ATOMIC',
        title: 'Linear task',
        git: { branch: 'main', uncommittedFiles: 0 }
      })
    );
    const attached = attachSessionIssues(repo, 'conv-lin-mut', 'AXI-12', { syncTitle: false });
    assert.deepEqual(attached.issues, ['AXI-12']);
    assert.equal(attached.issue, 'AXI-12');

    // Archive pipeline close collector ignores Linear keys so GitHub CLI isn't called with bogus integer 12
    assert.deepEqual(collectIssueNumbersForClose(repo, {}, attached), []);

    const detached = detachSessionIssues(repo, 'conv-lin-mut', 'AXI-12', { syncTitle: false });
    assert.deepEqual(detached.issues, []);
    assert.equal(detached.issue, null);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Sidecar UI: cards.js, modals.js, chip-picker.js, chip-popovers.js
// ---------------------------------------------------------------------------

test('UI ChipPicker, ChipPopovers, Cards & Modals support both #123 and AXI-12 (#179)', () => {
  // chip-picker.js
  assert.deepEqual(parseDirectIssueToken('axi-12'), { id: 'AXI-12', number: 12, provider: 'linear', prefix: 'AXI' });
  assert.deepEqual(normalizePickerValues('issues', ['#42', 'axi-12', 'SOL-3']), ['#42', 'AXI-12', 'SOL-3']);

  const catalog = buildIssuePickerCatalog([
    { number: 42, title: 'GitHub issue', state: 'OPEN', labels: ['model:neon'] },
    { key: 'AXI-12', title: 'Linear issue', state: 'OPEN', labels: ['model:carbon'], url: 'https://linear.app/acme/issue/AXI-12' }
  ]);
  assert.deepEqual(catalog.map((c) => c.id), ['#42', 'AXI-12']);

  const filteredLinear = filterIssuePickerItems(catalog, 'axi-12', []);
  assert.equal(filteredLinear[0].id, 'AXI-12');
  const directLinear = filterIssuePickerItems(catalog, 'SOL-99', []);
  assert.equal(directLinear[0].id, 'SOL-99');
  assert.equal(directLinear[0].isDirectEntry, true);

  // chip-popovers.js
  const entries = resolveIssueEntries(['#42', 'AXI-12'], {
    issues: [
      { number: 42, title: 'GitHub issue', state: 'OPEN', url: 'https://github.com/o/r/issues/42' },
      { key: 'AXI-12', title: 'Linear issue', state: 'OPEN', url: 'https://linear.app/acme/issue/AXI-12' }
    ]
  });
  assert.equal(entries[0].label, '#42');
  assert.equal(entries[1].label, 'AXI-12');
  assert.equal(entries[1].title, 'Linear issue');

  assert.deepEqual(parseFocusIssueNumbers('42,AXI-12'), [42, 'AXI-12']);
  const focusPlan = resolveIssueFocusPlan(['AXI-12'], [
    { key: 'AXI-10', state: 'OPEN', subIssues: [{ key: 'AXI-12', state: 'OPEN' }] }
  ]);
  assert.deepEqual(focusPlan.parentIssueNumbersToExpand, ['AXI-10']);

  const chipHtml = renderIssueChip('conv-1', ['AXI-12'], {
    issues: [{ key: 'AXI-12', title: 'Linear issue', state: 'OPEN', url: 'https://linear.app/acme/issue/AXI-12' }]
  });
  assert.match(chipHtml, /AXI-12/);
  assert.match(chipHtml, /data-focus-issues="AXI-12"/);

  // cards.js
  const linearIssue = {
    key: 'AXI-12',
    number: 12,
    title: 'Generalize keys',
    state: 'OPEN',
    type: 'feature',
    priority: 'P1',
    url: 'https://linear.app/acme/issue/AXI-12'
  };
  assert.match(renderIssuePills([linearIssue]), /AXI-12/);
  assert.match(renderSessionIssueLink('AXI-12', { issues: [linearIssue] }), /AXI-12/);
  assert.deepEqual(resolveSessionIssues({ issues: ['SOL-4', '#12', 'AXI-2'] }), ['#12', 'AXI-2', 'SOL-4']);

  assert.match(renderIssuePriorityPicker('AXI-12', 'P1'), /data-issue-priority-toggle="AXI-12"/);
  assert.match(renderIssueModelPicker('AXI-12', 'neon', []), /data-issue-model-toggle="AXI-12"/);
  assert.match(renderIssueStatusPicker(linearIssue), /data-issue-status-toggle="AXI-12"/);

  const rowHtml = renderIssueRow(linearIssue);
  assert.match(rowHtml, /data-issue-row-number="AXI-12"/);
  assert.match(rowHtml, /data-issue-row-key="AXI-12"/);
  assert.match(rowHtml, /data-new-sess-issue="AXI-12"/);
  assert.match(rowHtml, /data-issue-key="AXI-12"/);

  const bundleHtml = renderIssueBundleRow({
    bundle: 'linear-core',
    items: [linearIssue]
  });
  assert.match(bundleHtml, /data-bundle-issues="AXI-12"/);
  assert.match(bundleHtml, /AXI-12/);

  // modals.js
  assert.deepEqual(parseEditSessionIssuesInput('#42, axi-12, [SOL-3]'), ['#42', 'AXI-12', 'SOL-3']);
  const recDetails = resolveRecommendedModelDetailsForIssues(catalog, ['AXI-12']);
  assert.ok(recDetails);
  assert.equal(recDetails.issueId, 'AXI-12');
  assert.equal(recDetails.tag, 'carbon');
});

test('buildWorkspaceIssuesSummary & paginateLinearIssues (#189) - deduplicate Linear sub-issues by parentIssueKey', () => {
  const parent = {
    key: 'AXI-37',
    number: 37,
    title: 'Parent Epic',
    state: 'OPEN',
    subIssues: [
      { key: 'AXI-39', number: 39, title: 'Child A', state: 'OPEN', parentIssueKey: 'AXI-37', parentIssueNumber: null }
    ]
  };
  const childOpen = {
    key: 'AXI-39',
    number: 39,
    title: 'Child A',
    state: 'OPEN',
    parentIssueKey: 'AXI-37',
    parentIssueNumber: null
  };
  const childClosed = {
    key: 'AXI-40',
    number: 40,
    title: 'Child B',
    state: 'CLOSED',
    parentIssueKey: 'axi-37',
    parentIssueNumber: null
  };
  const orphanOpen = {
    key: 'AXI-41',
    number: 41,
    title: 'Orphan Child',
    state: 'OPEN',
    parentIssueKey: 'AXI-999',
    parentIssueNumber: null
  };

  const { issuesSummary } = buildWorkspaceIssuesSummary([parent, childOpen, childClosed, orphanOpen]);
  assert.equal(issuesSummary.topLevelOpenCount, 2);
  assert.equal(issuesSummary.topLevelClosedCount, 0);
  assert.equal(issuesSummary.loadedOpenCount, 3);
  assert.equal(issuesSummary.loadedClosedCount, 1);

  const paged = paginateLinearIssues([parent, childOpen, childClosed, orphanOpen], { section: 'all', pageSize: 10 });
  assert.equal(paged.openCount, 2);
  assert.equal(paged.closedCount, 0);
  assert.deepEqual(paged.items.map((i) => i.key), ['AXI-37', 'AXI-41']);

  const orphanOnlyPaged = paginateLinearIssues([childOpen], { section: 'open', pageSize: 10 });
  assert.equal(orphanOnlyPaged.openCount, 1);
  assert.deepEqual(orphanOnlyPaged.items.map((i) => i.key), ['AXI-39']);
});
