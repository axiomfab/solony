import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BUILTIN_ISSUE_VIEWS,
  normalizeIssueView,
  normalizeIssueViews,
  readPersistedIssueViews,
  resolveWorkspaceIssueViews,
  normalizeLinearConfig,
  DEFAULT_BRANCH_STRATEGY,
  normalizeDefaultBranchStrategy,
  readPersistedDefaultBranchStrategy,
  initWorkspace,
  getWorkspaceConfig,
  updateWorkspaceConfig,
  initProgram,
  computeProgress
} from '../src/core/initializers.mjs';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/modals.js';

test('initWorkspace - Happy Path: scaffolds .solony/workspace.json and sessions/ without roadmap fields', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-init-ws-'));
  try {
    const ws = initWorkspace(tmpDir, {
      workspaceId: 'core-engine',
      name: 'Core Engine',
      description: 'Low-latency compute runtime.'
    });

    assert.equal(ws.workspaceId, 'core-engine');
    assert.equal(ws.enabled, true);
    assert.equal('roadmap' in ws, false);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'workspace.json')), true);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'projects')), false);
    assert.equal(fs.existsSync(path.join(tmpDir, '.solony', 'sessions')), true);

    // Legacy workspace.json with roadmap/roadmapFile is stripped cleanly on read
    fs.writeFileSync(
      path.join(tmpDir, '.solony', 'workspace.json'),
      JSON.stringify({ ...ws, roadmap: [{ id: 'R1' }], roadmapFile: '.solony/ROADMAP.md' }, null, 2)
    );
    const loaded = getWorkspaceConfig(tmpDir);
    assert.equal('roadmap' in loaded.workspace, false);
    assert.equal('roadmapFile' in loaded.workspace, false);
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

test('normalizeLinearConfig (#113) - Happy Path: normalizes team, project, githubSync, and null/undefined', () => {
  assert.equal(normalizeLinearConfig(null), null);
  assert.equal(normalizeLinearConfig(undefined), null);
  assert.deepEqual(normalizeLinearConfig({ team: ' ENG ', project: ' Solony ' }), {
    team: 'ENG',
    project: 'Solony',
    githubSync: true
  });
  assert.deepEqual(normalizeLinearConfig({ project: 'Solony', githubSync: false }), {
    team: null,
    project: 'Solony',
    githubSync: false
  });
});

test('normalizeLinearConfig (#113) - Failure Path 1: non-object or unknown field throws TypeError', () => {
  assert.throws(() => normalizeLinearConfig(['ENG']), {
    name: 'TypeError',
    message: /CRITICAL: linear must be a non-null plain object or null\./
  });
  assert.throws(() => normalizeLinearConfig({ team: 'ENG', extra: true }), {
    name: 'TypeError',
    message: /CRITICAL: Unsupported linear config field\(s\): extra\./
  });
});

test('normalizeLinearConfig (#113) - Failure Path 2: missing team/project or non-boolean githubSync throws TypeError', () => {
  assert.throws(() => normalizeLinearConfig({ team: '  ', project: '' }), {
    name: 'TypeError',
    message: /CRITICAL: linear must specify a non-empty team or project\./
  });
  assert.throws(() => normalizeLinearConfig({ team: 'ENG', githubSync: 'yes' }), {
    name: 'TypeError',
    message: /CRITICAL: linear\.githubSync must be a boolean\./
  });
});

test('initWorkspace, getWorkspaceConfig & updateWorkspaceConfig (#113) - Happy Path: persists, reads, updates, preserves, and clears Linear binding', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-linear-ws-'));
  try {
    const created = initWorkspace(tmpDir, {
      workspaceId: 'solony',
      name: 'Solony',
      description: 'PM plugin',
      linear: { team: 'ENG', project: 'Solony', githubSync: true }
    });
    assert.deepEqual(created.linear, { team: 'ENG', project: 'Solony', githubSync: true });

    // Re-init without specifying linear preserves existing linear binding
    const reinit = initWorkspace(tmpDir, {
      workspaceId: 'solony',
      name: 'Solony v2',
      description: 'Updated desc'
    });
    assert.deepEqual(reinit.linear, { team: 'ENG', project: 'Solony', githubSync: true });

    const loaded = getWorkspaceConfig(tmpDir);
    assert.equal(loaded.workspace.name, 'Solony v2');
    assert.deepEqual(loaded.workspace.linear, { team: 'ENG', project: 'Solony', githubSync: true });

    const updated = updateWorkspaceConfig(tmpDir, {
      name: 'Solony Core',
      linear: { team: 'PROD', project: 'Solony Board', githubSync: false }
    });
    assert.equal(updated.workspace.name, 'Solony Core');
    assert.deepEqual(updated.workspace.linear, { team: 'PROD', project: 'Solony Board', githubSync: false });

    // Clear linear binding via null
    const unbound = updateWorkspaceConfig(tmpDir, { linear: null });
    assert.equal(unbound.workspace.linear, null);
    const onDisk = JSON.parse(fs.readFileSync(path.join(tmpDir, '.solony', 'workspace.json'), 'utf8'));
    assert.equal('linear' in onDisk, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getWorkspaceConfig (#113) - Failure Paths 1 & 2: empty path or uninitialized workspace throws', () => {
  assert.throws(() => getWorkspaceConfig(''), {
    name: 'TypeError',
    message: /CRITICAL: workspacePath must be a non-empty string\./
  });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-uninit-ws-'));
  try {
    assert.throws(() => getWorkspaceConfig(tmpDir), {
      name: 'Error',
      message: /CRITICAL: Solony workspace is not initialized/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('updateWorkspaceConfig (#113) - Failure Paths 1 & 2: invalid patch, empty patch, or invalid linear throws TypeError', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-upd-ws-'));
  try {
    initWorkspace(tmpDir, { workspaceId: 'ws', name: 'WS', description: '' });
    assert.throws(() => updateWorkspaceConfig(tmpDir, {}), {
      name: 'TypeError',
      message: /CRITICAL: patch must specify at least one field/
    });
    assert.throws(() => updateWorkspaceConfig(tmpDir, { linear: { team: '', project: '' } }), {
      name: 'TypeError',
      message: /CRITICAL: linear must specify a non-empty team or project\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildWorkspaceSettingsForm & promptWorkspaceSettings (#113) - Happy Path & Failure Paths: renders and saves/clears Linear binding', async () => {
  const { buildWorkspaceSettingsForm, promptWorkspaceSettings } = globalThis.SolonyModals;
  const html = buildWorkspaceSettingsForm({
    name: 'Solony',
    description: 'Board plugin',
    linear: { team: 'ENG', project: 'Solony', githubSync: true }
  });
  assert.match(html, /value="ENG"/);
  assert.match(html, /value="Solony"/);
  assert.match(html, /id="inp-ws-linear-sync" checked/);
  assert.match(html, /class="badge badge-wip"[^>]*>WIP<\/span>/);
  assert.match(html, /class="modal-wip-note"[^>]*>[\s\S]*Work in progress:/);

  assert.throws(() => buildWorkspaceSettingsForm(null), { name: 'TypeError', message: /CRITICAL: workspace/ });
  assert.throws(() => buildWorkspaceSettingsForm({ name: '' }), { name: 'TypeError', message: /CRITICAL: workspace\.name/ });
  assert.throws(() => promptWorkspaceSettings(null), { name: 'TypeError', message: /CRITICAL: ctx/ });
  assert.throws(() => promptWorkspaceSettings({ doc: { getElementById: () => null }, workspace: null, apiCall: () => {}, onCompleted: () => {} }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.workspace/
  });

  // Mock DOM submission saving Linear binding & defaultBranchStrategy
  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { add() {}, remove() {} } },
    'inp-ws-name': { value: 'Solony' },
    'inp-ws-desc': { value: 'Updated' },
    'inp-ws-branch-strategy': { value: 'isolated_worktree' },
    'inp-ws-linear-team': { value: 'ENG' },
    'inp-ws-linear-project': { value: 'Solony' },
    'inp-ws-linear-sync': { checked: true },
    'ws-settings-error': { textContent: '', classList: { add() {}, remove() {} } }
  };
  const doc = { getElementById: (id) => elements[id] || null };
  let apiPayload = null;
  let completedState = null;
  const confirmFn = promptWorkspaceSettings({
    doc,
    workspace: { name: 'Solony', description: '' },
    apiCall: async (url, method, body) => {
      apiPayload = { url, method, body };
      return { mode: 'WORKSPACE', workspace: { name: 'Solony', defaultBranchStrategy: body.defaultBranchStrategy, linear: body.linear } };
    },
    onCompleted: (st) => { completedState = st; }
  });
  await confirmFn();
  assert.deepEqual(apiPayload, {
    url: '/api/workspace-config',
    method: 'POST',
    body: {
      name: 'Solony',
      description: 'Updated',
      defaultBranchStrategy: 'isolated_worktree',
      milestoneSource: 'auto',
      issueTracker: 'github',
      linear: { team: 'ENG', project: 'Solony', githubSync: true }
    }
  });
  assert.ok(completedState);

  // Switching defaultBranchStrategy to current_branch & clearing team/project sends linear: null
  elements['inp-ws-branch-strategy'].value = 'current_branch';
  elements['inp-ws-linear-team'].value = '';
  elements['inp-ws-linear-project'].value = '';
  await confirmFn();
  assert.equal(apiPayload.body.defaultBranchStrategy, 'current_branch');
  assert.equal(apiPayload.body.linear, null);
});

test('normalizeIssueView, normalizeIssueViews, readPersistedIssueViews & resolveWorkspaceIssueViews (#140) - Happy Path & Failure Paths', () => {
  assert.equal(BUILTIN_ISSUE_VIEWS.length, 5);
  assert.deepEqual(
    BUILTIN_ISSUE_VIEWS.map((v) => v.id),
    ['all', 'active-waved', 'high-priority', 'assigned-to-me', 'all-open']
  );

  // Happy path: single view & array normalization + slug deduplication
  assert.deepEqual(normalizeIssueView({ name: ' P0 Bugs ', query: ' is:open priority:P0 label:bug ' }), {
    id: 'p0-bugs',
    name: 'P0 Bugs',
    query: 'is:open priority:P0 label:bug'
  });
  assert.equal(normalizeIssueViews(null), null);
  assert.equal(normalizeIssueViews(undefined), null);
  const views = normalizeIssueViews([
    { name: 'My Bugs', query: 'is:open label:bug' },
    { name: 'My Bugs', query: 'is:closed label:bug' },
    { name: 'All Open', query: 'is:open label:frontend' }
  ]);
  assert.deepEqual(views, [
    { id: 'my-bugs', name: 'My Bugs', query: 'is:open label:bug' },
    { id: 'my-bugs-2', name: 'My Bugs', query: 'is:closed label:bug' },
    { id: 'custom-all-open', name: 'All Open', query: 'is:open label:frontend' }
  ]);

  // readPersistedIssueViews skips malformed entries without crashing
  const persisted = readPersistedIssueViews([
    { id: 'v1', name: 'Valid View', query: 'is:open wave:1' },
    { name: '', query: 'bad' },
    null
  ]);
  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, 'v1');

  const resolved = resolveWorkspaceIssueViews(persisted);
  assert.equal(resolved.length, BUILTIN_ISSUE_VIEWS.length + 1);
  assert.equal(resolved[resolved.length - 1].id, 'v1');
  assert.equal(resolved[resolved.length - 1].builtIn, false);

  // Failure paths (2+ per function)
  assert.throws(() => normalizeIssueView(null), { name: 'TypeError', message: /CRITICAL: issueViews\[0\] must be a non-null plain object/ });
  assert.throws(() => normalizeIssueView({ name: 'Valid', query: '' }), { name: 'TypeError', message: /CRITICAL: issueViews\[0\]\.query/ });
  assert.throws(() => normalizeIssueView({ id: 'all', name: 'Override', query: 'is:open' }), { name: 'TypeError', message: /CRITICAL: .*reserved by a built-in issue view/ });

  assert.throws(() => normalizeIssueViews('not-array'), { name: 'TypeError', message: /CRITICAL: issueViews must be an Array/ });
  assert.throws(
    () => normalizeIssueViews([{ id: 'dup', name: 'One', query: 'is:open' }, { id: 'dup', name: 'Two', query: 'is:closed' }]),
    { name: 'TypeError', message: /CRITICAL: Duplicate issueViews id 'dup'/ }
  );

  assert.throws(() => resolveWorkspaceIssueViews(/** @type {any} */ ('invalid')), { name: 'TypeError', message: /CRITICAL: customViews must be an Array/ });
  assert.throws(() => resolveWorkspaceIssueViews(/** @type {any} */ ({})), { name: 'TypeError', message: /CRITICAL: customViews must be an Array/ });
});

test('initWorkspace, getWorkspaceConfig & updateWorkspaceConfig issueViews (#140) - Happy Path: persists, updates, and clears custom issueViews', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-views-ws-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'solony',
      name: 'Solony',
      description: '',
      issueViews: [{ name: 'Urgent Wave 1', query: 'is:open priority <= P1 wave:1' }]
    });
    const loaded = getWorkspaceConfig(tmpDir);
    assert.deepEqual(loaded.workspace.issueViews, [
      { id: 'urgent-wave-1', name: 'Urgent Wave 1', query: 'is:open priority <= P1 wave:1' }
    ]);

    const updated = updateWorkspaceConfig(tmpDir, {
      issueViews: [
        { id: 'urgent-wave-1', name: 'Urgent Wave 1', query: 'is:open priority <= P1 wave:1' },
        { name: 'My Triage', query: 'is:open no:assignee' }
      ]
    });
    assert.equal(updated.workspace.issueViews.length, 2);

    const cleared = updateWorkspaceConfig(tmpDir, { issueViews: null });
    assert.deepEqual(cleared.workspace.issueViews, []);
    const disk = JSON.parse(fs.readFileSync(path.join(tmpDir, '.solony', 'workspace.json'), 'utf8'));
    assert.equal('issueViews' in disk, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('normalizeDefaultBranchStrategy & readPersistedDefaultBranchStrategy (#165) - Happy Path & Failure Paths', () => {
  assert.equal(DEFAULT_BRANCH_STRATEGY, 'isolated_worktree');
  assert.equal(normalizeDefaultBranchStrategy(undefined), 'isolated_worktree');
  assert.equal(normalizeDefaultBranchStrategy(null), 'isolated_worktree');
  assert.equal(normalizeDefaultBranchStrategy('isolated_worktree'), 'isolated_worktree');
  assert.equal(normalizeDefaultBranchStrategy(' current_branch '), 'current_branch');

  // Safe persisted reader falls back to isolated_worktree on malformed values
  assert.equal(readPersistedDefaultBranchStrategy('current_branch'), 'current_branch');
  assert.equal(readPersistedDefaultBranchStrategy('custom_branch'), 'isolated_worktree');
  assert.equal(readPersistedDefaultBranchStrategy(123), 'isolated_worktree');

  // Failure paths
  assert.throws(() => normalizeDefaultBranchStrategy(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: defaultBranchStrategy must be "isolated_worktree" or "current_branch"\./
  });
  assert.throws(() => normalizeDefaultBranchStrategy('custom_branch'), {
    name: 'TypeError',
    message: /CRITICAL: defaultBranchStrategy must be "isolated_worktree" or "current_branch"\./
  });
});

test('initWorkspace, getWorkspaceConfig & updateWorkspaceConfig defaultBranchStrategy (#165) - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-branch-strat-ws-'));
  try {
    const created = initWorkspace(tmpDir, {
      workspaceId: 'paper-repo',
      name: 'Paper Repo',
      description: 'LaTeX manuscript',
      defaultBranchStrategy: 'current_branch'
    });
    assert.equal(created.defaultBranchStrategy, 'current_branch');

    // Re-init without specifying defaultBranchStrategy preserves existing setting
    const reinit = initWorkspace(tmpDir, {
      workspaceId: 'paper-repo',
      name: 'Paper Repo v2',
      description: 'Updated'
    });
    assert.equal(reinit.defaultBranchStrategy, 'current_branch');

    const loaded = getWorkspaceConfig(tmpDir);
    assert.equal(loaded.workspace.defaultBranchStrategy, 'current_branch');

    // Reset via null -> defaults to isolated_worktree
    const reset = updateWorkspaceConfig(tmpDir, { defaultBranchStrategy: null });
    assert.equal(reset.workspace.defaultBranchStrategy, 'isolated_worktree');

    // Update to current_branch
    const updated = updateWorkspaceConfig(tmpDir, { defaultBranchStrategy: 'current_branch' });
    assert.equal(updated.workspace.defaultBranchStrategy, 'current_branch');

    // Failure paths
    assert.throws(() => updateWorkspaceConfig(tmpDir, { defaultBranchStrategy: /** @type {any} */ (42) }), {
      name: 'TypeError',
      message: /CRITICAL: defaultBranchStrategy must be "isolated_worktree" or "current_branch"\./
    });
    assert.throws(() => updateWorkspaceConfig(tmpDir, { defaultBranchStrategy: 'invalid_mode' }), {
      name: 'TypeError',
      message: /CRITICAL: defaultBranchStrategy must be "isolated_worktree" or "current_branch"\./
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildWorkspaceSettingsForm & promptLaunchWorkerSession defaultBranchStrategy (#165) - preselection and validation', () => {
  const { buildWorkspaceSettingsForm, promptLaunchWorkerSession } = globalThis.SolonyModals;

  const settingsHtmlCurrent = buildWorkspaceSettingsForm({
    name: 'Paper Repo',
    description: '',
    defaultBranchStrategy: 'current_branch'
  });
  assert.match(settingsHtmlCurrent, /<option value="current_branch" selected>Current Branch \(In-place\)<\/option>/);

  const settingsHtmlDefault = buildWorkspaceSettingsForm({
    name: 'App Repo',
    description: ''
  });
  assert.match(settingsHtmlDefault, /<option value="isolated_worktree" selected>Dedicated Worktree \(Isolated Branch\)<\/option>/);

  // promptLaunchWorkerSession preselects current_branch when workspace defaultBranchStrategy is current_branch
  const modalBody = { innerHTML: '', querySelector: () => null, querySelectorAll: () => [] };
  const doc = {
    getElementById: (id) => {
      if (id === 'modal-title') return { textContent: '' };
      if (id === 'modal-body') return modalBody;
      if (id === 'modal-overlay') return { classList: { add() {}, remove() {} } };
      return null;
    }
  };
  promptLaunchWorkerSession({
    doc,
    issues: [],
    defaultBranchStrategy: 'current_branch',
    currentBranch: 'main',
    apiCall: async () => ({}),
    onCompleted: () => {}
  });
  assert.match(modalBody.innerHTML, /<option id="opt-lw-current-branch" value="current_branch" selected>/);

  // Failure path: non-string defaultBranchStrategy throws TypeError
  assert.throws(() => promptLaunchWorkerSession({
    doc,
    issues: [],
    defaultBranchStrategy: /** @type {any} */ (123),
    apiCall: async () => ({}),
    onCompleted: () => {}
  }), {
    name: 'TypeError',
    message: /CRITICAL: ctx\.defaultBranchStrategy must be a string or null when provided\./
  });
});
