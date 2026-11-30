import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DEFAULT_MILESTONE_SOURCE,
  VALID_MILESTONE_SOURCES,
  GH_GRAPHQL_ISSUES_QUERY,
  GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY,
  GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY,
  normalizeMilestoneSource,
  readPersistedMilestoneSource,
  resolveEffectiveMilestoneSource,
  normalizeGitHubMilestone,
  parseGitHubIssuesGraphQlPage,
  parseGitHubSearchIssuesResponse,
  categorizeIssue,
  clearGitHubIssuesCache,
  clearLinearMilestonesCache,
  writeCachedLinearMilestones,
  enrichIssuesWithMilestones,
  initWorkspace,
  getWorkspaceConfig,
  updateWorkspaceConfig,
  getWorkspaceBoardState
} from '../src/core/solony-core.mjs';
import { executeToolCall } from '../src/mcp/solony-mcp-server.mjs';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

function createTempDir(prefix = 'solony-gh-ms-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('normalizeMilestoneSource, readPersistedMilestoneSource & resolveEffectiveMilestoneSource (#177) - Happy Path & Failure Paths', () => {
  assert.equal(DEFAULT_MILESTONE_SOURCE, 'auto');
  assert.deepEqual(Array.from(VALID_MILESTONE_SOURCES).sort(), ['auto', 'github', 'linear']);

  // Happy paths
  assert.equal(normalizeMilestoneSource(undefined), 'auto');
  assert.equal(normalizeMilestoneSource(null), 'auto');
  assert.equal(normalizeMilestoneSource('auto'), 'auto');
  assert.equal(normalizeMilestoneSource(' Linear '), 'linear');
  assert.equal(normalizeMilestoneSource('GITHUB'), 'github');

  assert.equal(readPersistedMilestoneSource('github'), 'github');
  assert.equal(readPersistedMilestoneSource('invalid-legacy'), 'auto');

  assert.equal(resolveEffectiveMilestoneSource('auto', null), 'github');
  assert.equal(resolveEffectiveMilestoneSource('auto', { team: 'ENG', project: 'Solony' }), 'linear');
  assert.equal(resolveEffectiveMilestoneSource('linear', null), 'linear');
  assert.equal(resolveEffectiveMilestoneSource('github', { team: 'ENG', project: 'Solony' }), 'github');

  // Failure Path 1: non-string input throws TypeError with CRITICAL prefix
  assert.throws(() => normalizeMilestoneSource(123), { name: 'TypeError', message: /CRITICAL: milestoneSource/ });
  assert.throws(() => normalizeMilestoneSource(['auto']), { name: 'TypeError', message: /CRITICAL: milestoneSource/ });

  // Failure Path 2: unsupported string value or invalid linearConfig throws TypeError with CRITICAL prefix
  assert.throws(() => normalizeMilestoneSource('jira'), { name: 'TypeError', message: /CRITICAL: milestoneSource/ });
  assert.throws(() => resolveEffectiveMilestoneSource('auto', 'not-an-object'), {
    name: 'TypeError',
    message: /CRITICAL: linearConfig/
  });
});

test('normalizeGitHubMilestone & GitHub issue parsing (#177) - Happy Path & Failure Paths', () => {
  // Happy Path: null/undefined returns null
  assert.equal(normalizeGitHubMilestone(null), null);
  assert.equal(normalizeGitHubMilestone(undefined), null);

  // Happy Path: GraphQL milestone shape
  assert.deepEqual(
    normalizeGitHubMilestone({
      number: 4,
      title: 'v1.0 Launch',
      dueOn: '2026-12-31T08:00:00Z',
      state: 'OPEN',
      url: 'https://github.com/acme/repo/milestone/4'
    }),
    {
      id: 'gh-milestone-4',
      name: 'v1.0 Launch',
      sortOrder: null,
      targetDate: '2026-12-31',
      source: 'github',
      url: 'https://github.com/acme/repo/milestone/4',
      number: 4,
      state: 'OPEN'
    }
  );

  // Happy Path: REST /search/issues milestone shape (due_on + html_url)
  assert.deepEqual(
    normalizeGitHubMilestone({
      number: 7,
      title: 'Q1 Polish',
      due_on: '2027-01-15T00:00:00Z',
      state: 'open',
      html_url: 'https://github.com/acme/repo/milestone/7'
    }),
    {
      id: 'gh-milestone-7',
      name: 'Q1 Polish',
      sortOrder: null,
      targetDate: '2027-01-15',
      source: 'github',
      url: 'https://github.com/acme/repo/milestone/7',
      number: 7,
      state: 'OPEN'
    }
  );

  // Failure Path 1: non-object or array throws TypeError with CRITICAL prefix
  assert.throws(() => normalizeGitHubMilestone('v1.0'), { name: 'TypeError', message: /CRITICAL: rawMilestone/ });
  assert.throws(() => normalizeGitHubMilestone(['v1.0']), { name: 'TypeError', message: /CRITICAL: rawMilestone/ });

  // Failure Path 2: missing/empty title or name throws TypeError with CRITICAL prefix
  assert.throws(() => normalizeGitHubMilestone({ number: 1, title: '   ' }), {
    name: 'TypeError',
    message: /CRITICAL: rawMilestone\.title/
  });
  assert.throws(() => normalizeGitHubMilestone({ number: 2 }), {
    name: 'TypeError',
    message: /CRITICAL: rawMilestone\.title/
  });

  // GraphQL queries request milestone fields
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /milestone \{ number title dueOn state url \}/);
  assert.match(GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY, /milestone \{ number title dueOn state url \}/);
  assert.match(GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY, /milestone \{ number title dueOn state url \}/);

  // GraphQL page parser normalizes milestone
  const gqlPayload = JSON.stringify({
    data: {
      repository: {
        openIssues: {
          totalCount: 1,
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: [
            {
              number: 42,
              title: 'Ship milestones',
              state: 'OPEN',
              url: 'https://github.com/acme/repo/issues/42',
              labels: { nodes: [] },
              milestone: {
                number: 2,
                title: 'Beta',
                dueOn: '2026-11-20T00:00:00Z',
                state: 'OPEN',
                url: 'https://github.com/acme/repo/milestone/2'
              }
            }
          ]
        },
        closedIssues: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, nodes: [] }
      }
    }
  });
  const parsedGql = parseGitHubIssuesGraphQlPage(gqlPayload);
  assert.equal(parsedGql.issues.length, 1);
  assert.equal(parsedGql.issues[0].milestone.id, 'gh-milestone-2');
  assert.equal(parsedGql.issues[0].milestone.name, 'Beta');
  assert.equal(parsedGql.issues[0].milestone.targetDate, '2026-11-20');
  assert.equal(parsedGql.issues[0].milestone.source, 'github');

  // REST search parser normalizes milestone through categorizeIssue
  const restPayload = JSON.stringify({
    total_count: 1,
    incomplete_results: false,
    items: [
      {
        number: 55,
        title: 'REST milestone issue',
        state: 'open',
        html_url: 'https://github.com/acme/repo/issues/55',
        labels: [],
        milestone: {
          number: 9,
          title: 'GA Release',
          due_on: '2026-12-01T00:00:00Z',
          state: 'open',
          html_url: 'https://github.com/acme/repo/milestone/9'
        }
      }
    ]
  });
  const parsedRest = parseGitHubSearchIssuesResponse(restPayload);
  assert.equal(parsedRest.items.length, 1);
  assert.deepEqual(parsedRest.items[0].milestone, {
    id: 'gh-milestone-9',
    name: 'GA Release',
    sortOrder: null,
    targetDate: '2026-12-01',
    source: 'github',
    url: 'https://github.com/acme/repo/milestone/9',
    number: 9,
    state: 'OPEN'
  });

  // categorizeIssue round-trips already-normalized GitHub milestone
  const recategorized = categorizeIssue(parsedRest.items[0]);
  assert.deepEqual(recategorized.milestone, parsedRest.items[0].milestone);
});

test('portfolio-aggregator milestoneSource precedence: auto / linear / github (#177)', () => {
  const dir = createTempDir();
  try {
    initWorkspace(dir, {
      workspaceId: 'ms-test',
      name: 'Milestone Test',
      description: 'Tests milestoneSource resolution'
    });

    // Seed .solony/issues.json with native GitHub milestones (no git remote -> offline fallback)
    const seededIssues = [
      {
        number: 101,
        title: 'Issue with both GH and Linear milestones',
        state: 'OPEN',
        labels: [],
        milestone: {
          number: 1,
          title: 'GH v1.0',
          dueOn: '2026-12-10T00:00:00Z',
          state: 'OPEN',
          url: 'https://github.com/acme/repo/milestone/1'
        }
      },
      {
        number: 102,
        title: 'Issue with only GH milestone',
        state: 'OPEN',
        labels: [],
        milestone: {
          number: 2,
          title: 'GH v2.0',
          dueOn: '2027-01-20T00:00:00Z',
          state: 'OPEN',
          url: 'https://github.com/acme/repo/milestone/2'
        }
      }
    ];
    writeFileSync(join(dir, '.solony', 'issues.json'), JSON.stringify(seededIssues, null, 2));

    // Seed cached Linear milestones snapshot mapping only #101
    writeCachedLinearMilestones(dir, {
      fetchedAt: new Date().toISOString(),
      project: { id: 'proj-1', name: 'Solony' },
      milestones: [
        { id: 'lin-m1', name: 'Linear Alpha', sortOrder: 1, targetDate: '2026-12-01' }
      ],
      issueMap: {
        '101': {
          milestoneId: 'lin-m1',
          milestoneName: 'Linear Alpha',
          sortOrder: 1,
          targetDate: '2026-12-01',
          linearIdentifier: 'ENG-101',
          linearUrl: 'https://linear.app/acme/issue/ENG-101'
        }
      }
    });

    // 1. Default milestoneSource='auto' with NO Linear binding -> falls back to GitHub milestones
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    const stateAutoNoLinear = getWorkspaceBoardState(dir, { hydration: 'sync' });
    assert.equal(stateAutoNoLinear.workspace.milestoneSource, 'auto');
    assert.equal(stateAutoNoLinear.workspace.effectiveMilestoneSource, 'github');
    const byNum1 = new Map(stateAutoNoLinear.workspace.issues.map((i) => [i.number, i]));
    assert.equal(byNum1.get(101).milestone.source, 'github');
    assert.equal(byNum1.get(101).milestone.name, 'GH v1.0');
    assert.equal(byNum1.get(102).milestone.source, 'github');
    assert.equal(byNum1.get(102).milestone.name, 'GH v2.0');

    // 2. Bind Linear with milestoneSource='auto' -> uses Linear milestones and strips unmapped GitHub milestones
    updateWorkspaceConfig(dir, { linear: { team: 'ENG', project: 'Solony', githubSync: true } });
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    const stateAutoWithLinear = getWorkspaceBoardState(dir, { hydration: 'sync' });
    assert.equal(stateAutoWithLinear.workspace.milestoneSource, 'auto');
    assert.equal(stateAutoWithLinear.workspace.effectiveMilestoneSource, 'linear');
    const byNum2 = new Map(stateAutoWithLinear.workspace.issues.map((i) => [i.number, i]));
    assert.equal(byNum2.get(101).milestone.source, 'linear');
    assert.equal(byNum2.get(101).milestone.name, 'Linear Alpha');
    assert.equal(byNum2.get(102).milestone, undefined);

    // 3. Explicit milestoneSource='github' while Linear IS bound -> uses GitHub milestones
    updateWorkspaceConfig(dir, { milestoneSource: 'github' });
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    const stateForceGitHub = getWorkspaceBoardState(dir, { hydration: 'sync' });
    assert.equal(stateForceGitHub.workspace.milestoneSource, 'github');
    assert.equal(stateForceGitHub.workspace.effectiveMilestoneSource, 'github');
    const byNum3 = new Map(stateForceGitHub.workspace.issues.map((i) => [i.number, i]));
    assert.equal(byNum3.get(101).milestone.source, 'github');
    assert.equal(byNum3.get(101).milestone.name, 'GH v1.0');
    assert.equal(byNum3.get(102).milestone.source, 'github');
    assert.equal(byNum3.get(102).milestone.name, 'GH v2.0');

    // 4. Explicit milestoneSource='linear' -> uses Linear milestones only and strips GitHub milestones
    updateWorkspaceConfig(dir, { milestoneSource: 'linear' });
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    const stateForceLinear = getWorkspaceBoardState(dir, { hydration: 'sync' });
    assert.equal(stateForceLinear.workspace.milestoneSource, 'linear');
    assert.equal(stateForceLinear.workspace.effectiveMilestoneSource, 'linear');
    const byNum4 = new Map(stateForceLinear.workspace.issues.map((i) => [i.number, i]));
    assert.equal(byNum4.get(101).milestone.source, 'linear');
    assert.equal(byNum4.get(102).milestone, undefined);

    // 4b. Explicit milestoneSource='linear' with NO Linear snapshot -> strips all GitHub milestones
    updateWorkspaceConfig(dir, { linear: null, milestoneSource: 'linear' });
    rmSync(join(dir, '.solony', 'linear-milestones.json'), { force: true });
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    const stateForceLinearEmpty = getWorkspaceBoardState(dir, { hydration: 'sync' });
    assert.equal(stateForceLinearEmpty.workspace.milestoneSource, 'linear');
    assert.equal(stateForceLinearEmpty.workspace.effectiveMilestoneSource, 'linear');
    const byNum4b = new Map(stateForceLinearEmpty.workspace.issues.map((i) => [i.number, i]));
    assert.equal(byNum4b.get(101).milestone, undefined);
    assert.equal(byNum4b.get(102).milestone, undefined);

    // 5. MCP round-trip for milestoneSource
    const mcpUpdated = executeToolCall('solony_update_workspace_config', {
      workspacePath: dir,
      milestoneSource: 'github'
    });
    assert.equal(mcpUpdated.workspace.milestoneSource, 'github');
    const mcpRead = executeToolCall('solony_get_workspace_config', { workspacePath: dir });
    assert.equal(mcpRead.workspace.milestoneSource, 'github');
    assert.equal(getWorkspaceConfig(dir).workspace.milestoneSource, 'github');

    // 6. enrichIssuesWithMilestones stripGitHubMilestones option validation
    assert.throws(() => enrichIssuesWithMilestones([], null, 'invalid'), {
      name: 'TypeError',
      message: /CRITICAL: options/
    });
  } finally {
    clearGitHubIssuesCache(dir);
    clearLinearMilestonesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cards.js Group by Milestone with native GitHub milestones & Settings modal Milestone Source UI (#177)', async () => {
  const {
    groupOpenIssuesByMode,
    renderWorkspaceTabPanel,
    filterIssuesForUi
  } = globalThis.SolonyCards;
  const { buildWorkspaceSettingsForm, promptWorkspaceSettings } = globalThis.SolonyModals;

  // 1. GitHub milestones (sortOrder: null) sort by targetDate (dueOn) ascending, then title, with No Milestone last
  const ghEntries = [
    { number: 4, title: 'Unassigned', state: 'OPEN', milestone: null },
    { number: 3, title: 'Undated B', state: 'OPEN', milestone: { id: 'gh-milestone-3', name: 'Zeta', sortOrder: null, targetDate: null, source: 'github', url: null } },
    { number: 2, title: 'Later due', state: 'OPEN', milestone: { id: 'gh-milestone-2', name: 'v2.0', sortOrder: null, targetDate: '2027-02-01', source: 'github', url: null } },
    { number: 1, title: 'Earlier due', state: 'OPEN', milestone: { id: 'gh-milestone-1', name: 'v1.0', sortOrder: null, targetDate: '2026-12-15', source: 'github', url: null } },
    { number: 5, title: 'Undated A', state: 'OPEN', milestone: { id: 'gh-milestone-5', name: 'Alpha', sortOrder: null, targetDate: null, source: 'github', url: null } }
  ];
  const grouped = groupOpenIssuesByMode(ghEntries, 'milestone');
  assert.equal(grouped.hasGroups, true);
  assert.deepEqual(grouped.groups.map((g) => g.title), ['v1.0', 'v2.0', 'Alpha', 'Zeta', 'No Milestone']);
  assert.equal(grouped.groups[0].targetDate, '2026-12-15');
  assert.equal(grouped.groups[4].sectionKey, 'milestone-unassigned');

  // 2. renderWorkspaceTabPanel exposes Milestone pill when NO Linear binding exists, if at least one issue has a GitHub milestone
  const panelWithGhMilestones = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'gh-only',
        name: 'GitHub Only Repo',
        linear: null,
        issues: ghEntries
      }
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesGroupBy: 'wave',
      issuesOrderBy: 'number',
      issuesSortDrawerExpanded: true
    }
  );
  assert.match(panelWithGhMilestones, /data-issues-group-by="milestone"/);

  // Hidden when neither Linear binding nor any GitHub milestone exists
  const panelWithoutMilestones = renderWorkspaceTabPanel(
    {
      workspace: {
        workspaceId: 'plain-repo',
        name: 'Plain Repo',
        linear: null,
        issues: [{ number: 1, title: 'No ms', state: 'OPEN', milestone: null }]
      }
    },
    {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesGroupBy: 'wave',
      issuesOrderBy: 'number',
      issuesSortDrawerExpanded: true
    }
  );
  assert.doesNotMatch(panelWithoutMilestones, /data-issues-group-by="milestone"/);

  // 3. filterIssuesForUi works with GitHub milestones
  assert.deepEqual(filterIssuesForUi(ghEntries, 'milestone:v1.0').map((i) => i.number), [1]);
  assert.deepEqual(filterIssuesForUi(ghEntries, 'milestone:*').map((i) => i.number), [3, 2, 1, 5]);
  assert.deepEqual(filterIssuesForUi(ghEntries, 'no:milestone').map((i) => i.number), [4]);

  // 4. Settings modal Integrations tab renders Milestone Source selector and submits value
  const formHtml = buildWorkspaceSettingsForm(
    { name: 'Solony', description: 'Board', milestoneSource: 'github' },
    { activeTab: 'integrations' }
  );
  const integrationsSplit = formHtml.split('id="panel-settings-integrations"');
  assert.equal(integrationsSplit.length, 2);
  assert.doesNotMatch(integrationsSplit[0], /id="inp-ws-milestone-source"/);
  assert.match(integrationsSplit[1], /id="inp-ws-milestone-source"/);
  assert.match(integrationsSplit[1], /<option value="auto">Auto \(Linear if bound, else GitHub\)<\/option>/);
  assert.match(integrationsSplit[1], /<option value="linear">Linear<\/option>/);
  assert.match(integrationsSplit[1], /<option value="github" selected>GitHub<\/option>/);

  const elements = {
    'modal-title': { textContent: '' },
    'modal-body': { innerHTML: '' },
    'modal-overlay': { classList: { add() {}, remove() {} } },
    'inp-ws-name': { value: 'Solony' },
    'inp-ws-desc': { value: 'Board' },
    'inp-ws-branch-strategy': { value: 'isolated_worktree' },
    'inp-ws-milestone-source': { value: 'github' },
    'inp-ws-linear-team': { value: '' },
    'inp-ws-linear-project': { value: '' },
    'inp-ws-linear-sync': { checked: true },
    'ws-settings-error': { textContent: '', classList: { add() {}, remove() {} } }
  };
  const doc = { getElementById: (id) => elements[id] || null };
  let capturedBody = null;
  const confirmFn = promptWorkspaceSettings({
    doc,
    workspace: { name: 'Solony', description: 'Board', milestoneSource: 'auto' },
    apiCall: async (_url, _method, body) => {
      capturedBody = body;
      return { mode: 'WORKSPACE', workspace: { name: 'Solony', milestoneSource: body.milestoneSource } };
    },
    onCompleted: () => {}
  });
  await confirmFn();
  assert.equal(capturedBody.milestoneSource, 'github');
});
