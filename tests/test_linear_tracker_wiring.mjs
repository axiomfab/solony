import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  DEFAULT_ISSUE_TRACKER,
  VALID_ISSUE_TRACKERS,
  clearLinearIssuesCache,
  enrichPaginatedLinearIssues,
  getWorkspaceBoardState,
  getWorkspaceConfig,
  initWorkspace,
  normalizeIssueTracker,
  paginateLinearIssues,
  prepareWorkerLaunch,
  readPersistedIssueTracker,
  searchLinearIssuesAsync,
  updateWorkspaceConfig,
  writeCachedLinearIssues
} from '../src/core/solony-core.mjs';
import { executeToolCall, handleMessage } from '../src/mcp/solony-mcp-server.mjs';
import '../sidecars/solony-panel/ui/modals.js';
import '../sidecars/solony-panel/ui/cards.js';

const MOCK_MODELS = [
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' }
];

function makeLinearSnapshot(overrides = {}) {
  const nowMs = Date.now();
  return {
    schemaVersion: 1,
    bindingKey: 'axi::solony',
    scope: 'project',
    project: { id: 'proj-1', name: 'Solony', url: 'https://linear.app/axi/project/solony' },
    team: { id: 'team-1', key: 'AXI', name: 'Axiom' },
    milestones: [{ id: 'ms-1', name: 'M1 Launch', sortOrder: 1 }],
    workflowStates: [
      { id: 'st-open', name: 'Todo', type: 'unstarted' },
      { id: 'st-done', name: 'Done', type: 'completed' },
      { id: 'st-cancel', name: 'Canceled', type: 'canceled' }
    ],
    labels: [
      { id: 'lbl-model', name: 'model:hydrogen', color: '#60A5FA' },
      { id: 'lbl-p2', name: 'P2', color: '#fbca04' },
      { id: 'lbl-wave', name: 'wave:1', color: '#0e8a16' },
      { id: 'lbl-bundle', name: 'bundle:wiring', color: '#fbca04' }
    ],
    issues: [
      {
        id: 'iss-1',
        key: 'AXI-10',
        identifier: 'AXI-10',
        number: 10,
        provider: 'linear',
        title: 'Linear Issue Ten',
        body: 'Details for AXI-10',
        state: 'OPEN',
        type: 'feature',
        priority: 'P2',
        modelTag: 'hydrogen',
        wave: '1',
        bundle: 'wiring',
        branchName: 'axi-10-linear-issue-ten',
        url: 'https://linear.app/axi/issue/AXI-10',
        labels: [{ name: 'model:hydrogen' }, { name: 'P2' }, { name: 'wave:1' }, { name: 'bundle:wiring' }],
        milestone: { id: 'ms-1', name: 'M1 Launch' },
        subIssues: []
      },
      {
        id: 'iss-2',
        key: 'AXI-11',
        identifier: 'AXI-11',
        number: 11,
        provider: 'linear',
        title: 'Linear Issue Eleven',
        body: 'Details for AXI-11',
        state: 'CLOSED',
        type: 'task',
        priority: 'P2',
        modelTag: 'hydrogen',
        wave: null,
        bundle: null,
        branchName: 'axi-11-linear-issue-eleven',
        url: 'https://linear.app/axi/issue/AXI-11',
        labels: [{ name: 'model:hydrogen' }, { name: 'P2' }],
        milestone: null,
        subIssues: []
      }
    ],
    meta: { totalCount: 2, openCount: 1, closedCount: 1 },
    version: 'v-linear-1',
    fetchedAt: new Date(nowMs).toISOString(),
    fetchedAtMs: nowMs,
    ...overrides
  };
}

function makeTempWorkspace(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'solony-tracker-wiring-'));
  initWorkspace(dir, {
    workspaceId: 'ws-tracker-test',
    name: 'Tracker Test',
    description: 'Test workspace',
    ...opts
  });
  return dir;
}

test('normalizeIssueTracker & readPersistedIssueTracker (#181) - Happy Path & Failure Paths', () => {
  assert.equal(DEFAULT_ISSUE_TRACKER, 'github');
  assert.deepEqual([...VALID_ISSUE_TRACKERS].sort(), ['github', 'linear']);
  assert.equal(normalizeIssueTracker(undefined), 'github');
  assert.equal(normalizeIssueTracker(null), 'github');
  assert.equal(normalizeIssueTracker('  LINEAR '), 'linear');
  assert.equal(normalizeIssueTracker('GitHub'), 'github');
  assert.equal(readPersistedIssueTracker('linear'), 'linear');
  assert.equal(readPersistedIssueTracker('invalid-value'), 'github');

  assert.throws(() => normalizeIssueTracker(123), { name: 'TypeError', message: /CRITICAL: issueTracker/ });
  assert.throws(() => normalizeIssueTracker('jira'), { name: 'TypeError', message: /CRITICAL: issueTracker/ });
});

test('initWorkspace, getWorkspaceConfig & updateWorkspaceConfig issueTracker (#181) - Happy Path & Failure Paths', () => {
  const dir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'Solony' } });
  try {
    const cfg1 = getWorkspaceConfig(dir);
    assert.equal(cfg1.workspace.issueTracker, 'linear');

    const cfg2 = updateWorkspaceConfig(dir, { issueTracker: 'github' });
    assert.equal(cfg2.workspace.issueTracker, 'github');

    assert.throws(() => updateWorkspaceConfig(dir, { issueTracker: /** @type {any} */ ('asana') }), {
      name: 'TypeError',
      message: /CRITICAL: issueTracker/
    });
    assert.throws(() => updateWorkspaceConfig(dir, { issueTracker: /** @type {any} */ (42) }), {
      name: 'TypeError',
      message: /CRITICAL: issueTracker/
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState & prepareLaunchPlan route through Linear when issueTracker is linear (#181)', () => {
  const dir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'Solony' } });
  try {
    clearLinearIssuesCache(dir);
    writeFileSync(
      join(dir, '.solony', 'issues.json'),
      JSON.stringify([{ number: 999, title: 'GitHub Issue Should Not Appear', state: 'OPEN', labels: [] }]),
      'utf8'
    );
    writeCachedLinearIssues(dir, makeLinearSnapshot());

    const board = getWorkspaceBoardState(dir, { hydration: 'background' });
    assert.equal(board.workspace.issueTracker, 'linear');
    assert.equal(board.workspace.effectiveMilestoneSource, 'linear');
    assert.equal(board.workspace.issues.length, 2);
    assert.equal(board.workspace.issues[0].key, 'AXI-10');
    assert.equal(board.workspace.linearMilestones.milestones[0].name, 'M1 Launch');
    assert.ok(!board.workspace.issues.some((i) => i.number === 999));

    const launch = prepareWorkerLaunch(dir, {
      title: 'Work on AXI-10 and AXI-11',
      issues: ['AXI-10', 'AXI-11'],
      branchStrategy: 'current_branch'
    });
    assert.deepEqual(launch.launchConfig.issues, ['AXI-10', 'AXI-11']);
    assert.match(launch.prompt, /AXI-10 \(Linear Issue Ten\)/);
    assert.match(launch.prompt, /AXI-11 \(Linear Issue Eleven\)/);
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('SolonyModals & SolonyCards render Linear tracker Settings and Issues UI (#181) - Happy Path & Failure Paths', async () => {
  const { buildWorkspaceSettingsForm, promptWorkspaceSettings } = globalThis.SolonyModals;
  const { renderWorkspaceTabPanel } = globalThis.SolonyCards;

  const linearFormHtml = buildWorkspaceSettingsForm(
    {
      name: 'Solony',
      description: 'Linear Workspace',
      issueTracker: 'linear',
      linear: { team: 'AXI', project: 'Solony' }
    },
    {
      activeTab: 'integrations',
      linearCredentials: { hasLinearApiKey: false, source: null, maskedKey: null }
    }
  );
  assert.match(linearFormHtml, /id="inp-ws-issue-tracker"/);
  assert.match(linearFormHtml, /<option value="linear" selected>/);
  assert.match(linearFormHtml, /id="ws-linear-tracker-hint"/);
  assert.match(linearFormHtml, /id="ws-github-integration-section" class="modal-section hidden"/);
  assert.match(linearFormHtml, /id="ws-linear-integration-section" class=""/);
  assert.doesNotMatch(linearFormHtml, /id="ws-linear-hybrid-sync-group"/);
  assert.doesNotMatch(linearFormHtml, /id="ws-milestone-source-section"/);

  // promptWorkspaceSettings submits issueTracker
  let submittedPayload = null;
  const elements = {
    'inp-ws-name': { value: 'Solony' },
    'inp-ws-desc': { value: 'Desc' },
    'inp-ws-branch-strategy': { value: 'isolated_worktree' },
    'inp-ws-issue-tracker': { value: 'linear', onchange: null },
    'inp-ws-linear-api-key': { value: '' },
    'inp-ws-linear-team': { value: 'AXI' },
    'inp-ws-linear-project': { value: 'Solony' },
    'inp-ws-linear-sync': { checked: false },
    'inp-ws-milestone-source': { value: 'auto' },
    'ws-settings-error': { textContent: '', classList: { remove() {}, add() {} } },
    'modal-overlay': { classList: { remove() {}, add() {} }, style: {} },
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-confirm': { onclick: null, textContent: '' },
    'modal-cancel': { onclick: null }
  };
  const mockDoc = {
    getElementById(id) { return elements[id] || null; },
    querySelectorAll() { return []; }
  };
  const action = promptWorkspaceSettings({
    doc: mockDoc,
    workspace: { name: 'Solony', issueTracker: 'github' },
    apiCall: async (_url, _method, body) => {
      submittedPayload = body;
      return { workspace: body };
    },
    onCompleted: () => {}
  });
  await action();
  assert.equal(submittedPayload.issueTracker, 'linear');

  // Issues tab subtitle in Linear mode
  const issuesHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'ws-1',
        name: 'Solony',
        issueTracker: 'linear',
        linear: { team: 'AXI', project: 'Solony' },
        repoWebUrl: 'https://github.com/org/repo',
        issues: makeLinearSnapshot().issues
      },
      atomicProjects: [],
      scratchSessions: []
    },
    { activeTab: 'issues', scratchExpanded: false, availableModels: MOCK_MODELS }
  );
  assert.match(issuesHtml, /Linear · AXI \/ Solony/);
  assert.doesNotMatch(issuesHtml, /org\/repo/);

  const unboundHtml = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'ws-1',
        name: 'Solony',
        issueTracker: 'linear',
        linear: null,
        issues: []
      },
      linearCredentials: { hasLinearApiKey: true },
      atomicProjects: [],
      scratchSessions: []
    },
    { activeTab: 'issues', scratchExpanded: false, availableModels: MOCK_MODELS }
  );
  assert.match(unboundHtml, /Linear · Unbound/);
  assert.match(unboundHtml, /No Linear team or project selected — open /);
  assert.match(unboundHtml, /data-open-settings="integrations"/);

  assert.throws(() => buildWorkspaceSettingsForm(null), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => buildWorkspaceSettingsForm({ name: 'Ok' }, { activeTab: /** @type {any} */ ('bad') }), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('MCP issue tools route through Linear when issueTracker is linear (#182) - Happy Path & Failure Paths', async () => {
  const dir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'Solony' } });
  const sessDir = join(dir, '.solony', 'sessions');
  mkdirSync(sessDir, { recursive: true });
  const convId = 'conv-linear-mcp-1';
  writeFileSync(
    join(sessDir, `${convId}.json`),
    JSON.stringify({ conversationId: convId, tier: 'ATOMIC', title: 'Test', issues: [], updatedAt: new Date().toISOString() }),
    'utf8'
  );
  const annotationsDir = join(dir, 'annotations');
  mkdirSync(annotationsDir, { recursive: true });

  try {
    clearLinearIssuesCache(dir);
    writeCachedLinearIssues(dir, makeLinearSnapshot());

    // 1. solony_get_workspace_config & solony_update_workspace_config expose issueTracker
    const cfg = executeToolCall('solony_get_workspace_config', { workspacePath: dir });
    assert.equal(cfg.workspace.issueTracker, 'linear');
    const updatedCfg = executeToolCall('solony_update_workspace_config', {
      workspacePath: dir,
      issueTracker: 'linear'
    });
    assert.equal(updatedCfg.workspace.issueTracker, 'linear');

    // 2. solony_list_issues reads Linear cache and filters
    const listed = await executeToolCall('solony_list_issues', { workspacePath: dir, state: 'OPEN' });
    assert.equal(listed.issues.length, 1);
    assert.equal(listed.issues[0].key, 'AXI-10');

    // 3. solony_attach_issue & solony_detach_issue with Linear keys
    const attached = executeToolCall('solony_attach_issue', {
      workspacePath: dir,
      conversationId: convId,
      issues: 'AXI-10'
    }, { annotationsDir });
    assert.deepEqual(attached.session.issues, ['AXI-10']);
    const detached = executeToolCall('solony_detach_issue', {
      workspacePath: dir,
      conversationId: convId,
      issues: 'AXI-10'
    }, { annotationsDir });
    assert.deepEqual(detached.session.issues, []);

    // 4. solony_create_issue, solony_update_issue, solony_close_issue, solony_reopen_issue via mocked fetchImpl
    const fetchCalls = [];
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      fetchCalls.push(body.query);
      if (/issueCreate/.test(body.query)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              data: {
                issueCreate: {
                  success: true,
                  issue: {
                    id: 'iss-created-99',
                    identifier: 'AXI-99',
                    number: 99,
                    title: body.variables.input.title,
                    description: body.variables.input.description || '',
                    url: 'https://linear.app/axi/issue/AXI-99',
                    branchName: 'axi-99-new',
                    priority: 2,
                    state: { id: 'st-open', name: 'Todo', type: 'unstarted' },
                    labels: { nodes: [{ id: 'lbl-model', name: 'model:hydrogen', color: '#60A5FA' }] },
                    project: { id: 'proj-1', name: 'Solony', url: 'https://linear.app/axi/project/solony' },
                    projectMilestone: null,
                    team: { id: 'team-1', key: 'AXI', name: 'Axiom' },
                    parent: null,
                    children: { nodes: [] },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                  }
                }
              }
            };
          }
        };
      }
      if (/issueUpdate/.test(body.query)) {
        return {
          ok: true,
          status: 200,
          async json() {
            return {
              data: {
                issueUpdate: {
                  success: true,
                  issue: {
                    id: 'iss-1',
                    identifier: 'AXI-10',
                    number: 10,
                    title: body.variables.input.title || 'Linear Issue Ten',
                    description: 'Details for AXI-10',
                    url: 'https://linear.app/axi/issue/AXI-10',
                    branchName: 'axi-10-linear-issue-ten',
                    priority: 2,
                    state: body.variables.input.stateId === 'st-done'
                      ? { id: 'st-done', name: 'Done', type: 'completed' }
                      : { id: 'st-open', name: 'Todo', type: 'unstarted' },
                    labels: { nodes: [{ id: 'lbl-model', name: 'model:hydrogen', color: '#60A5FA' }] },
                    project: { id: 'proj-1', name: 'Solony', url: 'https://linear.app/axi/project/solony' },
                    projectMilestone: null,
                    team: { id: 'team-1', key: 'AXI', name: 'Axiom' },
                    parent: null,
                    children: { nodes: [] },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                  }
                }
              }
            };
          }
        };
      }
      if (/commentCreate/.test(body.query)) {
        return { ok: true, status: 200, async json() { return { data: { commentCreate: { success: true } } }; } };
      }
      return { ok: true, status: 200, async json() { return { data: {} }; } };
    };

    const mcpCtx = { availableModels: MOCK_MODELS, linearApiKey: 'lin_api_test_key', fetchImpl };
    const created = await executeToolCall('solony_create_issue', {
      workspacePath: dir,
      title: 'Created in Linear',
      modelTag: 'hydrogen'
    }, mcpCtx);
    assert.equal(created.issue.key, 'AXI-99');

    const updated = await executeToolCall('solony_update_issue', {
      workspacePath: dir,
      issueNumber: 'AXI-10',
      title: 'Updated Linear Issue Ten'
    }, mcpCtx);
    assert.equal(updated.issue.title, 'Updated Linear Issue Ten');

    const closed = await executeToolCall('solony_close_issue', {
      workspacePath: dir,
      issueNumber: 'AXI-10',
      comment: 'Done!'
    }, mcpCtx);
    assert.equal(closed.issue.state, 'CLOSED');

    const reopened = await executeToolCall('solony_reopen_issue', {
      workspacePath: dir,
      issueNumber: 'AXI-10'
    }, mcpCtx);
    assert.equal(reopened.issue.state, 'OPEN');

    // handleMessage async support
    const rpcRes = await handleMessage(
      { jsonrpc: '2.0', id: 99, method: 'tools/call', params: { name: 'solony_list_issues', arguments: { workspacePath: dir } } },
      mcpCtx
    );
    assert.equal(rpcRes.id, 99);
    assert.equal(rpcRes.result.isError, undefined);

    // Failure Paths: invalid Linear issueNumber & unsupported issueTracker
    assert.throws(
      () => executeToolCall('solony_close_issue', { workspacePath: dir, issueNumber: 10 }, mcpCtx),
      { name: 'TypeError', message: /CRITICAL: issueNumber must be a non-empty Linear issue key/ }
    );
    assert.throws(
      () => executeToolCall('solony_update_workspace_config', { workspacePath: dir, issueTracker: 'jira' }),
      { name: 'TypeError', message: /CRITICAL: issueTracker/ }
    );
    assert.ok(fetchCalls.length >= 4);
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('enrichPaginatedLinearIssues & /api/github-issues Linear section=all regression (#186) - Happy Path & Failure Paths', async () => {
  const dir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'Solony' } });
  try {
    clearLinearIssuesCache(dir);
    const snap = makeLinearSnapshot();
    writeCachedLinearIssues(dir, snap);

    const atomicProjects = [
      {
        conversationId: 'conv-linear-10',
        title: '[AXI-10] Linear Issue Ten',
        issue: 'AXI-10',
        issues: ['AXI-10'],
        status: 'IN_PROGRESS',
        progress: { percent: 45 }
      }
    ];

    // 1. Happy Path: paginateLinearIssues(section: 'all') returns items (without .issues); enrichPaginatedLinearIssues must succeed
    const pagedAll = paginateLinearIssues(snap.issues, { section: 'all', pageSize: 10 });
    assert.equal(pagedAll.issues, undefined);
    assert.ok(Array.isArray(pagedAll.items));

    const enrichedPaged = enrichPaginatedLinearIssues(pagedAll, atomicProjects, { viewId: 'active-wave' });
    assert.equal(enrichedPaged.view, 'active-wave');
    assert.equal(enrichedPaged.open.items.length, 1);
    assert.equal(enrichedPaged.closed.items.length, 1);
    assert.equal(enrichedPaged.items.length, 2);
    assert.equal(enrichedPaged.issues.length, 2);
    assert.equal(enrichedPaged.open.items[0].linkedCount, 1);
    assert.equal(enrichedPaged.open.items[0].progress.percent, 45);
    assert.equal(enrichedPaged.items[0].linkedCount, 1);
    assert.equal(enrichedPaged.issues[0].linkedCount, 1);

    // 2. Happy Path: searchLinearIssuesAsync(section: 'all')
    const searchedAll = await searchLinearIssuesAsync(dir, { query: 'Ten', section: 'all' });
    assert.equal(searchedAll.issues, undefined);
    const enrichedSearched = enrichPaginatedLinearIssues(searchedAll, atomicProjects);
    assert.equal(enrichedSearched.open.items.length, 1);
    assert.equal(enrichedSearched.items.length, 1);
    assert.equal(enrichedSearched.issues.length, 1);
    assert.equal(enrichedSearched.issues[0].key, 'AXI-10');
    assert.equal(enrichedSearched.issues[0].linkedCount, 1);

    // 3. Happy Path: single section ('open')
    const pagedOpen = paginateLinearIssues(snap.issues, { section: 'open', pageSize: 10 });
    const enrichedOpen = enrichPaginatedLinearIssues(pagedOpen, atomicProjects);
    assert.equal(enrichedOpen.items.length, 1);
    assert.equal(enrichedOpen.items[0].linkedCount, 1);

    // 4. Server & provider wiring check (#196): server.mjs delegates via resolveWorkspaceTracker with zero tracker branching,
    //    and linear-tracker.mjs routes Linear search & pagination through enrichPaginatedLinearIssues
    const serverSrc = readFileSync(resolve('sidecars/solony-panel/server.mjs'), 'utf8');
    assert.doesNotMatch(serverSrc, /issueTracker\s*===\s*'linear'/, 'server.mjs must have zero issueTracker === linear branches');
    assert.match(serverSrc, /resolveWorkspaceTracker\(canonicalRoot\)/);
    assert.match(serverSrc, /tracker\.searchAndPaginate\(canonicalRoot/);
    const linearTrackerSrc = readFileSync(resolve('src/core/trackers/linear-tracker.mjs'), 'utf8');
    assert.match(linearTrackerSrc, /enrichPaginatedLinearIssues\(searched,\s*atomicProjects/);
    assert.match(linearTrackerSrc, /enrichPaginatedLinearIssues\(paged,\s*atomicProjects/);
    assert.doesNotMatch(linearTrackerSrc, /enrichIssuesWithSessions\(searched\.issues/);
    assert.doesNotMatch(linearTrackerSrc, /enrichIssuesWithSessions\(paged\.issues/);

    // 5. Failure Paths
    assert.throws(() => enrichPaginatedLinearIssues(/** @type {any} */ (null)), {
      name: 'TypeError',
      message: /CRITICAL: paginatedResult must be a non-null plain object\./
    });
    assert.throws(() => enrichPaginatedLinearIssues({ section: 'all', items: [] }, /** @type {any} */ ('bad')), {
      name: 'TypeError',
      message: /CRITICAL: atomicProjects must be an Array\./
    });
    assert.throws(() => enrichPaginatedLinearIssues({ section: 'all' }, []), {
      name: 'TypeError',
      message: /CRITICAL: issues must be an Array\./
    });
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});
