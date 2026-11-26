import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  UI_PREFS_SCHEMA_VERSION,
  createDefaultUiPrefs,
  resolveUiPrefsFilePath,
  normalizeUiPrefsPayload,
  readUiPrefs,
  updateUiPrefs,
  resolveEffectiveUiPrefs
} from '../src/core/solony-core.mjs';

await import('../sidecars/solony-panel/ui/cards.js');
const {
  resolveInitialActiveTab,
  persistActiveTab,
  hydrateUiPrefsIntoStorage,
  resolveInitialIssuesGroupOrder,
  resolveInitialIssuesSortMode,
  resolveInitialIssuesViewState,
  resolveInitialIssuesSectionState,
  resolveInitialCollapsedIssueBundles,
  resolveInitialWorkspaceCollapseState,
  resolveInitialWorkersSortMode,
  resolveInitialHideIdleWorkspaces,
  resolveInitialScratchExpanded,
  resolveInitialMinimizedCardIds
} = globalThis.SolonyCards;

function createMockStorage() {
  const map = new Map();
  return {
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(k, String(v)); },
    dump() { return Object.fromEntries(map.entries()); }
  };
}

test('resolveUiPrefsFilePath (#169) - Happy Path & Failure Paths', () => {
  const defaultPath = resolveUiPrefsFilePath();
  assert.match(defaultPath.replace(/\\/g, '/'), /\.gemini\/antigravity\/plugin_data\/solony\/ui-prefs\.json$/);

  const fromEnv = resolveUiPrefsFilePath({ env: { SOLONY_UI_PREFS_PATH: '  /tmp/custom-ui-prefs.json  ' } });
  assert.equal(fromEnv, '/tmp/custom-ui-prefs.json');

  const explicit = resolveUiPrefsFilePath({ filePath: ' /tmp/explicit.json ' });
  assert.equal(explicit, '/tmp/explicit.json');

  assert.throws(() => resolveUiPrefsFilePath(/** @type {any} */ ('bad')), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => resolveUiPrefsFilePath({ filePath: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('readUiPrefs & updateUiPrefs (#169) - Happy Path: persists global and per-workspace prefs atomically across restarts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-ui-prefs-'));
  const filePath = join(dir, 'nested', 'ui-prefs.json');
  try {
    const initial = readUiPrefs({ filePath });
    assert.equal(initial.version, UI_PREFS_SCHEMA_VERSION);
    assert.deepEqual(initial, createDefaultUiPrefs());

    const updated = updateUiPrefs({
      global: {
        scratchExpanded: true,
        hideIdleWorkspaces: true,
        collapsedWorkspaceIds: ['ws-a', 'ws-a', ' ws-b '],
        expandedIdleWorkspaceIds: ['ws-idle-1'],
        minimizedCardIds: ['conv-1'],
        activeTab: 'workers',
        workersSortMode: 'triage'
      },
      workspaceId: 'solony',
      workspace: {
        activeTab: 'issues',
        workersSortMode: 'recent',
        issuesSortMode: 'wave',
        issuesGroupOrder: { groupBy: 'priority', orderBy: 'newest' },
        issuesSectionState: { openExpanded: false, completedExpanded: true },
        issuesViewState: { viewId: 'high-priority', query: 'is:open priority:<=P2' },
        collapsedIssueBundles: ['UI-Polish', 'auth-flow', 'ui-polish']
      }
    }, { filePath });

    assert.equal(updated.global.scratchExpanded, true);
    assert.equal(updated.global.hideIdleWorkspaces, true);
    assert.deepEqual(updated.global.collapsedWorkspaceIds, ['ws-a', 'ws-b']);
    assert.deepEqual(updated.global.expandedIdleWorkspaceIds, ['ws-idle-1']);
    assert.deepEqual(updated.global.minimizedCardIds, ['conv-1']);
    assert.equal(updated.global.activeTab, 'workers');
    assert.equal(updated.global.workersSortMode, 'triage');

    assert.deepEqual(updated.workspaces.solony, {
      activeTab: 'issues',
      workersSortMode: 'recent',
      issuesSortMode: 'wave',
      issuesGroupOrder: { groupBy: 'priority', orderBy: 'newest' },
      issuesSectionState: { openExpanded: false, completedExpanded: true },
      issuesViewState: { viewId: 'high-priority', query: 'is:open priority:<=P2' },
      collapsedIssueBundles: ['auth-flow', 'ui-polish']
    });

    // Simulate plugin restart by reading fresh from disk
    const reloaded = readUiPrefs({ filePath });
    assert.deepEqual(reloaded, updated);
    assert.ok(readFileSync(filePath, 'utf8').endsWith('\n'));

    // Corrupt file with NUL bytes falls back safely to defaults
    writeFileSync(filePath, '\u0000\u0000{bad', 'utf8');
    const recovered = readUiPrefs({ filePath });
    assert.deepEqual(recovered, createDefaultUiPrefs());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('updateUiPrefs & resolveEffectiveUiPrefs (#169) - Failure Paths: strict validation throws TypeError with CRITICAL prefix', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-ui-prefs-err-'));
  const filePath = join(dir, 'ui-prefs.json');
  try {
    assert.throws(() => updateUiPrefs(/** @type {any} */ (null), { filePath }), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => updateUiPrefs({ global: /** @type {any} */ ([]), }, { filePath }), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => updateUiPrefs({ workspace: { activeTab: 'issues' } }, { filePath }), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => updateUiPrefs({ workspaceId: /** @type {any} */ (123) }, { filePath }), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => resolveEffectiveUiPrefs(/** @type {any} */ (null)), {
      name: 'TypeError',
      message: /CRITICAL:/
    });
    assert.throws(() => resolveEffectiveUiPrefs(createDefaultUiPrefs(), /** @type {any} */ (42)), {
      name: 'TypeError',
      message: /CRITICAL:/
    });

    const prefs = normalizeUiPrefsPayload({
      global: { issuesSortMode: 'invalid-mode', activeTab: 'workers' },
      workspaces: { ws1: { issuesSortMode: 'wave' } }
    });
    assert.equal(resolveEffectiveUiPrefs(prefs, 'ws1').issuesSortMode, 'wave');
    assert.equal(resolveEffectiveUiPrefs(prefs, 'ws1').activeTab, 'workers');
    assert.equal(resolveEffectiveUiPrefs(prefs, 'ws-other').issuesSortMode, 'default');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SolonyCards resolveInitialActiveTab, persistActiveTab & hydrateUiPrefsIntoStorage (#169) - Happy Path & Failure Paths', () => {
  const storage = createMockStorage();
  assert.equal(resolveInitialActiveTab(null), 'issues');
  assert.equal(resolveInitialActiveTab(storage, 'ws-a'), 'issues');

  persistActiveTab(storage, 'workers', 'ws-a');
  assert.equal(resolveInitialActiveTab(storage, 'ws-a'), 'workers');
  assert.equal(resolveInitialActiveTab(storage, 'ws-b'), 'workers');

  const freshStorage = createMockStorage();
  const effective = hydrateUiPrefsIntoStorage(freshStorage, {
    global: {
      scratchExpanded: true,
      hideIdleWorkspaces: true,
      collapsedWorkspaceIds: ['ws-1'],
      expandedIdleWorkspaceIds: ['ws-2'],
      minimizedCardIds: ['conv-9'],
      activeTab: 'issues',
      workersSortMode: 'progress-desc'
    },
    workspaces: {
      solony: {
        activeTab: 'workers',
        workersSortMode: 'recent',
        issuesSortMode: 'wave',
        issuesGroupOrder: { groupBy: 'priority', orderBy: 'oldest' },
        issuesSectionState: { openExpanded: false, completedExpanded: true },
        issuesViewState: { viewId: 'active-waved', query: 'is:open wave:*' },
        collapsedIssueBundles: ['bundle-a', 'bundle-b']
      }
    }
  }, 'solony');

  assert.equal(effective.activeTab, 'workers');
  assert.equal(effective.workersSortMode, 'recent');
  assert.equal(effective.issuesSortMode, 'wave');
  assert.deepEqual(effective.issuesGroupOrder, { groupBy: 'priority', orderBy: 'oldest' });
  assert.deepEqual(effective.issuesSectionState, { openExpanded: false, completedExpanded: true });
  assert.deepEqual(effective.issuesViewState, { viewId: 'active-waved', query: 'is:open wave:*' });
  assert.deepEqual(Array.from(effective.collapsedIssueBundles).sort(), ['bundle-a', 'bundle-b']);

  assert.equal(resolveInitialScratchExpanded(freshStorage), true);
  assert.equal(resolveInitialHideIdleWorkspaces(freshStorage), true);
  assert.deepEqual(Array.from(resolveInitialWorkspaceCollapseState(freshStorage).collapsedWorkspaceIds), ['ws-1']);
  assert.deepEqual(Array.from(resolveInitialWorkspaceCollapseState(freshStorage).expandedIdleWorkspaceIds), ['ws-2']);
  assert.deepEqual(Array.from(resolveInitialMinimizedCardIds(freshStorage)), ['conv-9']);
  assert.equal(resolveInitialActiveTab(freshStorage, 'solony'), 'workers');
  assert.equal(resolveInitialWorkersSortMode(freshStorage, 'solony'), 'recent');
  assert.equal(resolveInitialIssuesSortMode(freshStorage, 'solony'), 'wave');
  assert.deepEqual(resolveInitialIssuesGroupOrder(freshStorage, 'solony'), { groupBy: 'priority', orderBy: 'oldest' });
  assert.deepEqual(resolveInitialIssuesSectionState(freshStorage, 'solony'), { openExpanded: false, completedExpanded: true });
  assert.deepEqual(resolveInitialIssuesViewState(freshStorage, 'solony'), { viewId: 'active-waved', query: 'is:open wave:*' });
  assert.deepEqual(Array.from(resolveInitialCollapsedIssueBundles(freshStorage, 'solony')).sort(), ['bundle-a', 'bundle-b']);

  assert.throws(() => resolveInitialActiveTab(/** @type {any} */ ({})), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => persistActiveTab(storage, 'invalid-tab'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => hydrateUiPrefsIntoStorage(storage, /** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => hydrateUiPrefsIntoStorage(/** @type {any} */ ({}), {}), { name: 'TypeError', message: /CRITICAL:/ });
});
