import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LINEAR_ISSUES_CACHE_TTL_MS,
  LINEAR_ISSUES_GRAPHQL_PAGE_SIZE,
  LINEAR_PROJECT_ISSUES_FULL_QUERY,
  LINEAR_TEAM_ISSUES_FULL_QUERY,
  mapLinearPriorityToSolony,
  mapSolonyPriorityToLinear,
  mapLinearStateToSolony,
  normalizeLinearIssue,
  assembleLinearIssueHierarchy,
  computeLinearIssuesVersion,
  readCachedLinearIssues,
  writeCachedLinearIssues,
  isLinearIssuesCacheFresh,
  clearLinearIssuesCache,
  fetchLinearIssuesAsync,
  refreshLinearIssuesInBackground,
  getWorkspaceLinearIssues,
  parseLinearSearchQuery,
  filterLinearIssuesBySearchQuery,
  paginateLinearIssues,
  searchLinearIssuesAsync,
  createLinearIssue,
  updateLinearIssue,
  closeLinearIssue,
  reopenLinearIssue,
  initWorkspace
} from '../src/core/solony-core.mjs';

const MOCK_MODELS = [
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)' }
];

function makeJsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return payload;
    }
  };
}

function makeRawLinearIssue(overrides = {}) {
  return {
    id: 'iss-uuid-12',
    identifier: 'AXI-12',
    number: 12,
    title: 'Implement Linear GraphQL provider',
    description: 'Direct Linear GraphQL read/cache/mutation support.',
    url: 'https://linear.app/axi/issue/AXI-12/implement-linear-graphql-provider',
    branchName: 'axi-12-implement-linear-graphql-provider',
    priority: 2,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-25T12:00:00.000Z',
    completedAt: null,
    canceledAt: null,
    state: { id: 'st-inprog', name: 'In Progress', type: 'started', color: '#f2c94c' },
    assignee: { id: 'usr-1', name: 'Marty', displayName: 'marty', email: 'marty@example.com' },
    team: { id: 'team-axi', key: 'AXI', name: 'Axiom' },
    project: { id: 'proj-solony', name: 'Solony', slugId: 'solony' },
    projectMilestone: { id: 'ms-1', name: 'v1.0 Alpha', sortOrder: 1, targetDate: '2026-12-15' },
    parent: null,
    labels: {
      nodes: [
        { id: 'lbl-feat', name: 'feature', color: '#a2eeef' },
        { id: 'lbl-model', name: 'model:neon', color: '#5319e7' },
        { id: 'lbl-wave', name: 'wave:1', color: '#0e8a16' },
        { id: 'lbl-bundle', name: 'bundle:linear-tracker', color: '#fbca04' }
      ]
    },
    ...overrides
  };
}

test('mapLinearPriorityToSolony & mapSolonyPriorityToLinear (#180) - Happy Path & Failure Paths', () => {
  // Happy paths
  assert.equal(mapLinearPriorityToSolony(0), null);
  assert.equal(mapLinearPriorityToSolony(1), 'P0');
  assert.equal(mapLinearPriorityToSolony(2), 'P1');
  assert.equal(mapLinearPriorityToSolony(3), 'P2');
  assert.equal(mapLinearPriorityToSolony(4), 'P3');
  assert.equal(mapLinearPriorityToSolony(null), null);
  assert.equal(mapLinearPriorityToSolony(undefined), null);

  assert.equal(mapSolonyPriorityToLinear('P0'), 1);
  assert.equal(mapSolonyPriorityToLinear('p1'), 2);
  assert.equal(mapSolonyPriorityToLinear('priority:P2'), 3);
  assert.equal(mapSolonyPriorityToLinear('P3'), 4);
  assert.equal(mapSolonyPriorityToLinear('P4'), 4);
  assert.equal(mapSolonyPriorityToLinear(null), 0);
  assert.equal(mapSolonyPriorityToLinear(''), 0);
  assert.equal(mapSolonyPriorityToLinear(2), 2);

  // Failure paths (2 per function)
  assert.throws(() => mapLinearPriorityToSolony(5), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mapLinearPriorityToSolony(/** @type {any} */ ('P1')), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => mapSolonyPriorityToLinear('P9'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mapSolonyPriorityToLinear(/** @type {any} */ ({})), { name: 'TypeError', message: /CRITICAL:/ });
});

test('mapLinearStateToSolony (#180) - Happy Path & Failure Paths', () => {
  const backlog = mapLinearStateToSolony({ id: 's1', name: 'Backlog', type: 'backlog', color: '#999' });
  assert.equal(backlog.state, 'OPEN');
  assert.equal(backlog.stateReason, null);
  assert.equal(backlog.linearState, 'Backlog');
  assert.equal(backlog.linearStateType, 'backlog');

  const done = mapLinearStateToSolony({ id: 's2', name: 'Done', type: 'completed', color: '#0f0' });
  assert.equal(done.state, 'CLOSED');
  assert.equal(done.stateReason, 'COMPLETED');
  assert.equal(done.linearState, 'Done');

  const canceled = mapLinearStateToSolony({ id: 's3', name: 'Canceled', type: 'canceled', color: '#888' });
  assert.equal(canceled.state, 'CLOSED');
  assert.equal(canceled.stateReason, 'NOT_PLANNED');

  const fromStr = mapLinearStateToSolony('In Progress');
  assert.equal(fromStr.state, 'OPEN');
  assert.equal(fromStr.linearStateType, 'started');

  // Failure paths
  assert.throws(() => mapLinearStateToSolony(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mapLinearStateToSolony('   '), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => mapLinearStateToSolony({}), { name: 'TypeError', message: /CRITICAL:/ });
});

test('normalizeLinearIssue (#180) - Happy Path & Failure Paths', () => {
  const norm = normalizeLinearIssue(makeRawLinearIssue());
  assert.equal(norm.key, 'AXI-12');
  assert.equal(norm.identifier, 'AXI-12');
  assert.equal(norm.id, 'iss-uuid-12');
  assert.equal(norm.number, 12);
  assert.equal(norm.title, 'Implement Linear GraphQL provider');
  assert.equal(norm.description, 'Direct Linear GraphQL read/cache/mutation support.');
  assert.equal(norm.branchName, 'axi-12-implement-linear-graphql-provider');
  assert.equal(norm.state, 'OPEN');
  assert.equal(norm.stateReason, null);
  assert.equal(norm.linearState, 'In Progress');
  assert.equal(norm.linearStateType, 'started');
  assert.equal(norm.priority, 'P1');
  assert.equal(norm.linearPriority, 2);
  assert.equal(norm.recommendedModel, 'neon');
  assert.equal(norm.wave, '1');
  assert.equal(norm.bundle, 'linear-tracker');
  assert.equal(norm.type, 'feature');
  assert.equal(norm.source, 'linear');
  assert.deepEqual(norm.milestone, {
    id: 'ms-1',
    name: 'v1.0 Alpha',
    sortOrder: 1,
    targetDate: '2026-12-15',
    source: 'linear'
  });
  assert.deepEqual(norm.assignees, ['marty']);

  // Closed issue derives closedAt from canceledAt/completedAt
  const closedNorm = normalizeLinearIssue(makeRawLinearIssue({
    id: 'iss-uuid-13',
    identifier: 'AXI-13',
    number: 13,
    priority: 0,
    state: { id: 'st-cancel', name: 'Canceled', type: 'canceled', color: '#888' },
    canceledAt: '2026-11-28T09:00:00.000Z',
    labels: { nodes: [{ id: 'lbl-bug', name: 'bug', color: '#f00' }] }
  }));
  assert.equal(closedNorm.state, 'CLOSED');
  assert.equal(closedNorm.stateReason, 'NOT_PLANNED');
  assert.equal(closedNorm.closedAt, '2026-11-28T09:00:00.000Z');
  assert.equal(closedNorm.priority, null);
  assert.equal(closedNorm.type, 'bug');

  // Native Linear priority: 0 (No priority) must NOT be overridden by stale P0-P4 labels (#197)
  const clearedWithStaleLabel = normalizeLinearIssue(makeRawLinearIssue({
    id: 'iss-uuid-26',
    identifier: 'AXI-26',
    number: 26,
    priority: 0,
    labels: { nodes: [{ id: 'lbl-p2', name: 'P2', color: '#999' }] }
  }));
  assert.equal(clearedWithStaleLabel.linearPriority, 0);
  assert.equal(clearedWithStaleLabel.priority, null);

  // Failure paths
  assert.throws(() => normalizeLinearIssue(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeLinearIssue({ id: 'iss-1', title: 'Missing key' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeLinearIssue({ identifier: 'AXI-1', title: 'Missing id' }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('assembleLinearIssueHierarchy & computeLinearIssuesVersion (#180) - Happy Path & Failure Paths', () => {
  const parent = makeRawLinearIssue({ id: 'p1', identifier: 'AXI-10', number: 10, title: 'Epic' });
  const child1 = makeRawLinearIssue({
    id: 'c1',
    identifier: 'AXI-11',
    number: 11,
    title: 'Sub 1',
    parent: { id: 'p1', identifier: 'AXI-10' },
    state: { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0' }
  });
  const child2 = makeRawLinearIssue({
    id: 'c2',
    identifier: 'AXI-12',
    number: 12,
    title: 'Sub 2',
    parent: { id: 'p1', identifier: 'AXI-10' }
  });

  const assembled = assembleLinearIssueHierarchy([child2, parent, child1]);
  assert.deepEqual(assembled.map((i) => i.key), ['AXI-10', 'AXI-11', 'AXI-12']);
  const epic = assembled.find((i) => i.key === 'AXI-10');
  assert.equal(epic.subIssues.length, 2);
  assert.deepEqual(epic.subIssues.map((s) => s.key), ['AXI-11', 'AXI-12']);
  assert.deepEqual(epic.subIssuesSummary, { total: 2, completed: 1, percent: 50 });

  const v1 = computeLinearIssuesVersion(assembled, { openCount: 2, closedCount: 1, truncated: false });
  const v2 = computeLinearIssuesVersion(assembled, { openCount: 2, closedCount: 1, truncated: false });
  assert.equal(v1, v2);
  assert.match(v1, /^v1:3:[0-9a-f]{12}$/);

  const mutated = assembled.map((i) => (i.key === 'AXI-12' ? { ...i, title: 'Sub 2 Updated' } : i));
  assert.notEqual(v1, computeLinearIssuesVersion(mutated, { openCount: 2, closedCount: 1, truncated: false }));

  // Failure paths
  assert.throws(() => assembleLinearIssueHierarchy(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => assembleLinearIssueHierarchy([/** @type {any} */ (null)]), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeLinearIssuesVersion(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => computeLinearIssuesVersion([], /** @type {any} */ ('bad-meta')), { name: 'TypeError', message: /CRITICAL:/ });
});

test('readCachedLinearIssues, writeCachedLinearIssues, isLinearIssuesCacheFresh & clearLinearIssuesCache (#180) - Happy Path & Failure Paths', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-issues-cache-'));
  try {
    assert.equal(readCachedLinearIssues(dir), null);
    const nowMs = Date.now();
    const snapshot = {
      schemaVersion: 1,
      bindingKey: 'axi::solony',
      issues: [normalizeLinearIssue(makeRawLinearIssue())],
      fetchedAt: new Date(nowMs).toISOString(),
      fetchedAtMs: nowMs
    };
    const writtenPath = writeCachedLinearIssues(dir, snapshot);
    assert.match(writtenPath, /\.solony\/linear-issues\.json$/);
    const loaded = readCachedLinearIssues(dir);
    assert.equal(loaded.issues.length, 1);
    assert.equal(loaded.issues[0].key, 'AXI-12');

    assert.equal(isLinearIssuesCacheFresh(loaded, LINEAR_ISSUES_CACHE_TTL_MS, nowMs + 1000), true);
    assert.equal(isLinearIssuesCacheFresh(loaded, LINEAR_ISSUES_CACHE_TTL_MS, nowMs + LINEAR_ISSUES_CACHE_TTL_MS + 1), false);
    assert.equal(isLinearIssuesCacheFresh(null, LINEAR_ISSUES_CACHE_TTL_MS, nowMs), false);

    // Corrupted JSON returns null safely
    writeFileSync(join(dir, '.solony', 'linear-issues.json'), '{not-json', 'utf8');
    assert.equal(readCachedLinearIssues(dir), null);

    clearLinearIssuesCache(dir);
    clearLinearIssuesCache();

    // Failure paths (2 per function)
    assert.throws(() => readCachedLinearIssues(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => readCachedLinearIssues(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });

    assert.throws(() => writeCachedLinearIssues('', snapshot), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => writeCachedLinearIssues(dir, /** @type {any} */ ({ bad: true })), { name: 'TypeError', message: /CRITICAL:/ });

    assert.throws(() => isLinearIssuesCacheFresh(snapshot, -1), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => isLinearIssuesCacheFresh(snapshot, 1000, NaN), { name: 'TypeError', message: /CRITICAL:/ });

    assert.throws(() => clearLinearIssuesCache(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => clearLinearIssuesCache(/** @type {any} */ (42)), { name: 'TypeError', message: /CRITICAL:/ });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fetchLinearIssuesAsync (#180) - Happy Path: complexity-safe pagination for project & team scopes', async () => {
  assert.ok(LINEAR_ISSUES_GRAPHQL_PAGE_SIZE <= 50);
  assert.ok(LINEAR_PROJECT_ISSUES_FULL_QUERY.includes('projectMilestones'));
  assert.ok(LINEAR_TEAM_ISSUES_FULL_QUERY.includes('team(id: $teamId)'));

  const queriesSeen = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    queriesSeen.push({ query: body.query, variables: body.variables });

    if (body.query.includes('SolonyLinearResolveScope')) {
      return makeJsonResponse({
        data: {
          teams: { nodes: [{ id: 'team-axi', key: 'AXI', name: 'Axiom' }] },
          projects: {
            nodes: [
              { id: 'proj-solony', name: 'Solony', slugId: 'solony', state: 'started', teams: { nodes: [{ id: 'team-axi', key: 'AXI', name: 'Axiom' }] } }
            ],
            pageInfo: { hasNextPage: false, endCursor: null }
          }
        }
      });
    }

    if (body.query.includes('SolonyLinearProjectIssuesFull')) {
      if (!body.variables.after) {
        return makeJsonResponse({
          data: {
            project: {
              id: 'proj-solony',
              name: 'Solony',
              slugId: 'solony',
              projectMilestones: {
                nodes: [
                  { id: 'ms-2', name: 'v2.0', sortOrder: 2, targetDate: '2027-01-15' },
                  { id: 'ms-1', name: 'v1.0 Alpha', sortOrder: 1, targetDate: '2026-12-15' }
                ]
              },
              issues: {
                nodes: [makeRawLinearIssue({ id: 'u1', identifier: 'AXI-1', number: 1, title: 'Parent Epic' })],
                pageInfo: { hasNextPage: true, endCursor: 'cursor-page-2' }
              }
            }
          }
        });
      }
      return makeJsonResponse({
        data: {
          project: {
            id: 'proj-solony',
            name: 'Solony',
            slugId: 'solony',
            projectMilestones: { nodes: [] },
            issues: {
              nodes: [
                makeRawLinearIssue({
                  id: 'u2',
                  identifier: 'AXI-2',
                  number: 2,
                  title: 'Child Task',
                  parent: { id: 'u1', identifier: 'AXI-1' },
                  state: { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0' }
                })
              ],
              pageInfo: { hasNextPage: false, endCursor: null }
            }
          }
        }
      });
    }

    if (body.query.includes('SolonyLinearTeamMeta')) {
      return makeJsonResponse({
        data: {
          team: {
            id: 'team-axi',
            key: 'AXI',
            name: 'Axiom',
            states: {
              nodes: [
                { id: 'st-todo', name: 'Todo', type: 'unstarted', color: '#ccc', position: 1 },
                { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0', position: 2 }
              ]
            },
            labels: { nodes: [{ id: 'lbl-1', name: 'model:neon', color: '#5319e7' }] }
          },
          issueLabels: { nodes: [{ id: 'lbl-ws', name: 'bug', color: '#f00' }] }
        }
      });
    }

    throw new Error(`Unexpected query: ${body.query}`);
  };

  const snap = await fetchLinearIssuesAsync('lin_api_test_1234', { team: 'AXI', project: 'Solony' }, { fetchImpl });
  assert.equal(snap.scope, 'project');
  assert.equal(snap.issues.length, 2);
  assert.equal(snap.issues[0].key, 'AXI-1');
  assert.equal(snap.issues[0].subIssues.length, 1);
  assert.equal(snap.issues[0].subIssues[0].key, 'AXI-2');
  assert.deepEqual(snap.milestones.map((m) => m.name), ['v1.0 Alpha', 'v2.0']);
  assert.equal(snap.workflowStates.length, 2);
  assert.equal(snap.labels.length, 2);
  assert.equal(snap.meta.openCount, 1);
  assert.equal(snap.meta.closedCount, 1);
  assert.equal(snap.meta.truncated, false);
  assert.ok(queriesSeen.some((q) => q.variables?.after === 'cursor-page-2'));

  // Failure paths
  await assert.rejects(() => fetchLinearIssuesAsync('', { project: 'Solony' }), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(() => fetchLinearIssuesAsync('lin_api_123', {}), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(() => fetchLinearIssuesAsync('lin_api_123', { project: 'Solony' }, { pageSize: 500 }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('refreshLinearIssuesInBackground & getWorkspaceLinearIssues (#180) - Happy Path (SWR + dedupe) & Failure Paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-swr-'));
  try {
    initWorkspace(dir, { workspaceId: 'axi', name: 'Axiom', description: 'Test workspace', linear: { team: 'AXI', project: 'Solony' } });
    clearLinearIssuesCache(dir);

    let fetchCount = 0;
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.query.includes('SolonyLinearResolveScope')) {
        fetchCount += 1;
        return makeJsonResponse({
          data: {
            teams: { nodes: [{ id: 'team-axi', key: 'AXI', name: 'Axiom' }] },
            projects: {
              nodes: [{ id: 'proj-solony', name: 'Solony', slugId: 'solony', teams: { nodes: [{ id: 'team-axi', key: 'AXI', name: 'Axiom' }] } }],
              pageInfo: { hasNextPage: false, endCursor: null }
            }
          }
        });
      }
      if (body.query.includes('SolonyLinearProjectIssuesFull')) {
        return makeJsonResponse({
          data: {
            project: {
              id: 'proj-solony',
              name: 'Solony',
              slugId: 'solony',
              projectMilestones: { nodes: [] },
              issues: {
                nodes: [makeRawLinearIssue()],
                pageInfo: { hasNextPage: false, endCursor: null }
              }
            }
          }
        });
      }
      return makeJsonResponse({ data: { team: { states: { nodes: [] }, labels: { nodes: [] } }, issueLabels: { nodes: [] } } });
    };

    // Concurrent refreshes deduplicate
    const [r1, r2] = await Promise.all([
      refreshLinearIssuesInBackground(dir, { apiKey: 'lin_api_test_1', fetchImpl }),
      refreshLinearIssuesInBackground(dir, { apiKey: 'lin_api_test_1', fetchImpl })
    ]);
    assert.equal(fetchCount, 1);
    assert.equal(r1.issues.length, 1);
    assert.equal(r2.issues.length, 1);

    // SWR read returns cached snapshot immediately without blocking
    const cached = getWorkspaceLinearIssues(dir, { apiKey: 'lin_api_test_1', fetchImpl });
    assert.equal(cached.issues[0].key, 'AXI-12');
    assert.equal(fetchCount, 1);

    // Persisted file exists on disk
    const rawDisk = JSON.parse(readFileSync(join(dir, '.solony', 'linear-issues.json'), 'utf8'));
    assert.equal(rawDisk.issues[0].key, 'AXI-12');

    // Failure paths
    assert.throws(() => refreshLinearIssuesInBackground(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => refreshLinearIssuesInBackground(dir, /** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => getWorkspaceLinearIssues(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => getWorkspaceLinearIssues(dir, /** @type {any} */ ([])), { name: 'TypeError', message: /CRITICAL:/ });
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseLinearSearchQuery, filterLinearIssuesBySearchQuery, paginateLinearIssues & searchLinearIssuesAsync (#180) - Happy Path & Failure Paths', async () => {
  const parsed = parseLinearSearchQuery('is:open priority:<=P1 wave:1 milestone:"v1.0 Alpha" model:neon label:feature AXI-12 graphql');
  assert.equal(parsed.state, 'open');
  assert.deepEqual(parsed.priorities, ['P0', 'P1']);
  assert.deepEqual(parsed.waves.values, ['1']);
  assert.deepEqual(parsed.milestones, ['v1.0 alpha']);
  assert.deepEqual(parsed.models, ['neon']);
  assert.deepEqual(parsed.labels, ['feature']);
  assert.deepEqual(parsed.issueKeys, ['AXI-12']);
  assert.deepEqual(parsed.textTerms, ['graphql']);

  const iss1 = normalizeLinearIssue(makeRawLinearIssue({
    id: 'u1',
    identifier: 'AXI-12',
    number: 12,
    priority: 2,
    projectMilestone: { id: 'ms-1', name: 'v1.0 Alpha', sortOrder: 1, targetDate: '2026-12-15' }
  }));
  const iss2 = normalizeLinearIssue(makeRawLinearIssue({
    id: 'u2',
    identifier: 'AXI-13',
    number: 13,
    title: 'Fix login bug',
    description: 'Auth regression',
    priority: 4,
    state: { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0' },
    completedAt: '2026-11-29T10:00:00.000Z',
    projectMilestone: null,
    labels: { nodes: [{ id: 'lbl-bug', name: 'bug', color: '#f00' }] }
  }));
  const iss3 = normalizeLinearIssue(makeRawLinearIssue({
    id: 'u3',
    identifier: 'AXI-14',
    number: 14,
    title: 'Add metrics dashboard',
    priority: 3,
    projectMilestone: { id: 'ms-2', name: 'v2.0 Beta', sortOrder: 2, targetDate: '2027-01-15' },
    labels: { nodes: [{ id: 'lbl-w2', name: 'wave:2', color: '#0e8a16' }] }
  }));

  const all = [iss1, iss2, iss3];

  assert.deepEqual(filterLinearIssuesBySearchQuery(all, 'is:open milestone:"v1.0 Alpha"').map((i) => i.key), ['AXI-12']);
  assert.deepEqual(filterLinearIssuesBySearchQuery(all, 'is:closed').map((i) => i.key), ['AXI-13']);
  assert.deepEqual(filterLinearIssuesBySearchQuery(all, 'no:milestone').map((i) => i.key), ['AXI-13']);
  assert.deepEqual(filterLinearIssuesBySearchQuery(all, 'AXI-14').map((i) => i.key), ['AXI-14']);
  assert.deepEqual(filterLinearIssuesBySearchQuery(all, 'priority:<=P1 model:neon').map((i) => i.key), ['AXI-12']);

  // Pagination
  const page1 = paginateLinearIssues(all, { section: 'open', pageSize: 1, page: 1 });
  assert.equal(page1.items.length, 1);
  assert.equal(page1.hasMore, true);
  assert.equal(page1.nextCursor, 'o:1');
  const page2 = paginateLinearIssues(all, { section: 'open', pageSize: 1, cursor: page1.nextCursor });
  assert.equal(page2.items.length, 1);
  assert.equal(page2.hasMore, false);

  // searchLinearIssuesAsync using cached snapshot
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-search-'));
  try {
    const nowMs = Date.now();
    writeCachedLinearIssues(dir, {
      schemaVersion: 1,
      bindingKey: 'axi::solony',
      issues: all,
      fetchedAt: new Date(nowMs).toISOString(),
      fetchedAtMs: nowMs
    });
    const res = await searchLinearIssuesAsync(dir, {
      query: 'is:open wave:2',
      linear: { team: 'AXI', project: 'Solony' }
    });
    assert.equal(res.totalCount, 1);
    assert.equal(res.items[0].key, 'AXI-14');
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }

  // Failure paths (2 per function)
  assert.throws(() => parseLinearSearchQuery(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => parseLinearSearchQuery(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => filterLinearIssuesBySearchQuery(/** @type {any} */ (null), ''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => filterLinearIssuesBySearchQuery([], /** @type {any} */ (42)), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => paginateLinearIssues(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => paginateLinearIssues(all, { cursor: 'bad-cursor' }), { name: 'TypeError', message: /CRITICAL:/ });

  await assert.rejects(() => searchLinearIssuesAsync(''), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(() => searchLinearIssuesAsync('/tmp', { query: /** @type {any} */ (123) }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('createLinearIssue, updateLinearIssue, closeLinearIssue & reopenLinearIssue (#180) - Happy Path & Failure Paths', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-mut-'));
  try {
    initWorkspace(dir, { workspaceId: 'axi', name: 'Axiom', description: 'Test workspace', linear: { team: 'AXI', project: 'Solony' } });
    clearLinearIssuesCache(dir);

    const nowMs = Date.now();
    const initialIssue = normalizeLinearIssue(makeRawLinearIssue({
      id: 'iss-10',
      identifier: 'AXI-10',
      number: 10,
      title: 'Original Issue',
      priority: 3,
      labels: { nodes: [{ id: 'lbl-model-h', name: 'model:hydrogen', color: '#5319e7' }, { id: 'lbl-w1', name: 'wave:1', color: '#0e8a16' }] }
    }));

    writeCachedLinearIssues(dir, {
      schemaVersion: 1,
      bindingKey: 'axi::solony',
      scope: 'project',
      project: { id: 'proj-solony', name: 'Solony', slugId: 'solony' },
      team: { id: 'team-axi', key: 'AXI', name: 'Axiom' },
      milestones: [{ id: 'ms-1', name: 'v1.0 Alpha', sortOrder: 1, targetDate: '2026-12-15', source: 'linear' }],
      workflowStates: [
        { id: 'st-backlog', name: 'Backlog', type: 'backlog', color: '#999', position: 0 },
        { id: 'st-todo', name: 'Todo', type: 'unstarted', color: '#ccc', position: 1 },
        { id: 'st-inprog', name: 'In Progress', type: 'started', color: '#f2c94c', position: 2 },
        { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0', position: 3 },
        { id: 'st-cancel', name: 'Canceled', type: 'canceled', color: '#888', position: 4 }
      ],
      labels: [
        { id: 'lbl-model-h', name: 'model:hydrogen', color: '#5319e7' },
        { id: 'lbl-w1', name: 'wave:1', color: '#0e8a16' }
      ],
      issues: [initialIssue],
      fetchedAt: new Date(nowMs).toISOString(),
      fetchedAtMs: nowMs
    });

    const mutationsLog = [];
    let labelCounter = 0;
    const fetchImpl = async (_url, init) => {
      const body = JSON.parse(init.body);
      mutationsLog.push({ query: body.query, variables: body.variables });

      if (body.query.includes('SolonyLinearIssueLabelCreate')) {
        labelCounter += 1;
        return makeJsonResponse({
          data: {
            issueLabelCreate: {
              success: true,
              issueLabel: {
                id: `lbl-new-${labelCounter}`,
                name: body.variables.input.name,
                color: body.variables.input.color
              }
            }
          }
        });
      }

      if (body.query.includes('SolonyLinearIssueCreate')) {
        return makeJsonResponse({
          data: {
            issueCreate: {
              success: true,
              issue: makeRawLinearIssue({
                id: 'iss-99',
                identifier: 'AXI-99',
                number: 99,
                title: body.variables.input.title,
                priority: body.variables.input.priority,
                labels: {
                  nodes: [
                    { id: 'lbl-new-1', name: 'model:neon', color: '#5319e7' },
                    { id: 'lbl-new-2', name: 'wave:2', color: '#0e8a16' }
                  ]
                }
              })
            }
          }
        });
      }

      if (body.query.includes('SolonyLinearIssueUpdate')) {
        const inp = body.variables.input;
        const nextState = inp.stateId === 'st-done'
          ? { id: 'st-done', name: 'Done', type: 'completed', color: '#0f0' }
          : (inp.stateId === 'st-cancel'
              ? { id: 'st-cancel', name: 'Canceled', type: 'canceled', color: '#888' }
              : (inp.stateId === 'st-todo'
                  ? { id: 'st-todo', name: 'Todo', type: 'unstarted', color: '#ccc' }
                  : { id: 'st-inprog', name: 'In Progress', type: 'started', color: '#f2c94c' }));
        return makeJsonResponse({
          data: {
            issueUpdate: {
              success: true,
              issue: makeRawLinearIssue({
                id: body.variables.id,
                identifier: 'AXI-10',
                number: 10,
                title: inp.title || 'Original Issue',
                priority: inp.priority ?? 1,
                state: nextState,
                completedAt: nextState.type === 'completed' ? '2026-11-30T12:00:00.000Z' : null,
                labels: {
                  nodes: [
                    { id: 'lbl-new-1', name: 'model:neon', color: '#5319e7' },
                    { id: 'lbl-new-2', name: 'wave:2', color: '#0e8a16' }
                  ]
                }
              })
            }
          }
        });
      }

      if (body.query.includes('SolonyLinearCommentCreate')) {
        return makeJsonResponse({
          data: {
            commentCreate: {
              success: true,
              comment: { id: 'cmt-1', body: body.variables.input.body }
            }
          }
        });
      }

      throw new Error(`Unexpected mutation: ${body.query}`);
    };

    const opts = { apiKey: 'lin_api_mut_1', availableModels: MOCK_MODELS, fetchImpl };

    // 1. createLinearIssue auto-creates missing model:neon & wave:2 labels
    const created = await createLinearIssue(dir, {
      title: 'New Linear Feature',
      priority: 'P0',
      modelTag: 'neon',
      wave: 2,
      milestone: 'v1.0 Alpha'
    }, opts);
    assert.equal(created.issue.key, 'AXI-99');
    assert.equal(created.issue.priority, 'P0');
    assert.equal(created.createdLabels.length, 2);
    assert.equal(readCachedLinearIssues(dir).issues.length, 2);

    // 2. updateLinearIssue swaps model:hydrogen -> model:neon & wave:1 -> wave:2, updates priority & state
    const updated = await updateLinearIssue(dir, {
      issueKey: 'AXI-10',
      priority: 'P0',
      workflowState: 'In Progress',
      modelTag: 'neon',
      wave: 2
    }, opts);
    assert.equal(updated.issue.priority, 'P0');
    assert.equal(updated.issue.linearState, 'In Progress');
    assert.equal(updated.issue.recommendedModel, 'neon');
    assert.equal(updated.issue.wave, '2');

    // 3. closeLinearIssue transitions to completed and posts comment
    const closed = await closeLinearIssue(dir, {
      issueKey: 'AXI-10',
      stateReason: 'COMPLETED',
      comment: 'Implemented and verified.'
    }, opts);
    assert.equal(closed.issue.state, 'CLOSED');
    assert.equal(closed.issue.stateReason, 'COMPLETED');
    assert.ok(mutationsLog.some((m) => m.query.includes('SolonyLinearCommentCreate') && m.variables.input.body === 'Implemented and verified.'));

    // 4. reopenLinearIssue transitions back to Todo (unstarted)
    const reopened = await reopenLinearIssue(dir, {
      issueKey: 'AXI-10',
      comment: 'Reopening for follow-up.'
    }, opts);
    assert.equal(reopened.issue.state, 'OPEN');
    assert.equal(reopened.issue.linearState, 'Todo');

    // Failure paths (2 per exported mutation function)
    await assert.rejects(() => createLinearIssue('', { title: 'Test' }, opts), { name: 'TypeError', message: /CRITICAL:/ });
    await assert.rejects(() => createLinearIssue(dir, { title: '   ' }, opts), { name: 'TypeError', message: /CRITICAL:/ });

    await assert.rejects(() => updateLinearIssue(dir, /** @type {any} */ ({}), opts), { name: 'TypeError', message: /CRITICAL:/ });
    await assert.rejects(() => updateLinearIssue(dir, { issueKey: 'AXI-10' }, opts), { name: 'TypeError', message: /CRITICAL:/ });

    await assert.rejects(() => closeLinearIssue('', { issueKey: 'AXI-10' }, opts), { name: 'TypeError', message: /CRITICAL:/ });
    await assert.rejects(() => closeLinearIssue(dir, { issueKey: '' }, opts), { name: 'TypeError', message: /CRITICAL:/ });

    await assert.rejects(() => reopenLinearIssue('', { issueKey: 'AXI-10' }, opts), { name: 'TypeError', message: /CRITICAL:/ });
    await assert.rejects(() => reopenLinearIssue(dir, { issueKey: 'AXI-10', comment: /** @type {any} */ (123) }, opts), { name: 'TypeError', message: /CRITICAL:/ });
  } finally {
    clearLinearIssuesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});
