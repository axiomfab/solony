import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  resolveCredentialsFilePath,
  maskApiKey,
  getLinearApiKey,
  getLinearCredentialStatus,
  setLinearApiKey,
  parseGitHubIssueAttachmentUrl,
  compareLinearMilestones,
  buildMilestoneIssueMap,
  executeLinearGraphQl,
  verifyLinearApiKeyAsync,
  fetchLinearCatalog,
  fetchLinearProjectMilestonesAsync,
  readCachedLinearMilestones,
  writeCachedLinearMilestones,
  isLinearMilestonesCacheFresh,
  clearLinearCatalogCache,
  clearLinearMilestonesCache,
  refreshLinearMilestonesInBackground,
  getWorkspaceLinearMilestones,
  enrichIssuesWithMilestones,
  initWorkspace,
  updateWorkspaceConfig,
  getWorkspaceBoardState,
  sortIssuesByGroupAndOrder,
  VALID_ISSUE_GROUP_BY
} from '../src/core/solony-core.mjs';

test('resolveCredentialsFilePath, maskApiKey, getLinearApiKey, getLinearCredentialStatus & setLinearApiKey (#170) - Happy Path & Security Isolation', () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-creds-'));
  try {
    const credsPath = join(dir, 'credentials.json');
    assert.equal(resolveCredentialsFilePath({ filePath: credsPath }), credsPath);
    assert.equal(resolveCredentialsFilePath({ env: { SOLONY_CREDENTIALS_PATH: credsPath } }), credsPath);
    assert.match(resolveCredentialsFilePath({ env: {} }), /plugin_data[\\/]+solony[\\/]+credentials\.json$/);

    // Masking never exposes full key
    const sampleKey = 'lin_api_secret_token_9876543210';
    const masked = maskApiKey(sampleKey);
    assert.equal(masked, 'lin_api_••••3210');
    assert.ok(!masked.includes('secret_token'));
    assert.equal(maskApiKey('short'), '••••');

    // Empty initially
    assert.deepEqual(getLinearApiKey({ filePath: credsPath, env: {} }), { apiKey: null, source: null });
    assert.deepEqual(getLinearCredentialStatus({ filePath: credsPath, env: {} }), {
      hasLinearApiKey: false,
      source: null,
      maskedKey: null
    });

    // Env fallback when config absent
    const envStatus = getLinearCredentialStatus({ filePath: credsPath, env: { LINEAR_API_KEY: 'lin_api_env_key_abcd' } });
    assert.equal(envStatus.hasLinearApiKey, true);
    assert.equal(envStatus.source, 'env');
    assert.equal(envStatus.maskedKey, 'lin_api_••••abcd');
    assert.equal(Object.prototype.hasOwnProperty.call(envStatus, 'apiKey'), false);

    // Save to credentials.json takes precedence over env
    const savedStatus = setLinearApiKey(sampleKey, { filePath: credsPath, env: { LINEAR_API_KEY: 'lin_api_env_key_abcd' } });
    assert.equal(savedStatus.hasLinearApiKey, true);
    assert.equal(savedStatus.source, 'config');
    assert.equal(savedStatus.maskedKey, 'lin_api_••••3210');
    assert.equal(Object.prototype.hasOwnProperty.call(savedStatus, 'apiKey'), false);
    assert.deepEqual(getLinearApiKey({ filePath: credsPath, env: {} }), { apiKey: sampleKey, source: 'config' });

    // Clear removes stored key and falls back cleanly
    const clearedStatus = setLinearApiKey(null, { filePath: credsPath, env: {} });
    assert.deepEqual(clearedStatus, { hasLinearApiKey: false, source: null, maskedKey: null });

    // Verify workspace.json and board state NEVER contain the raw API key
    const wsDir = join(dir, 'repo');
    initWorkspace(dir, { workspaceId: 'demo', name: 'Demo', description: 'Test', linear: { team: 'ENG', project: 'Solony' } });
    const wsRaw = readFileSync(join(dir, '.solony', 'workspace.json'), 'utf8');
    assert.ok(!wsRaw.includes(sampleKey));
    assert.throws(
      () => updateWorkspaceConfig(dir, { linearApiKey: sampleKey }),
      { name: 'TypeError', message: /CRITICAL: Unsupported workspace config patch field/ }
    );
    const board = getWorkspaceBoardState(dir);
    assert.ok(!JSON.stringify(board).includes(sampleKey));
    void wsDir;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Credential helpers (#170) - Failure Paths 1 & 2: strict input validation', () => {
  assert.throws(() => resolveCredentialsFilePath(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => resolveCredentialsFilePath({ filePath: '   ' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => maskApiKey(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => maskApiKey('   '), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getLinearApiKey(/** @type {any} */ ([])), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getLinearCredentialStatus(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => setLinearApiKey(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => setLinearApiKey('line1\nline2'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => setLinearApiKey('lin_api_valid_1234', /** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
});

test('parseGitHubIssueAttachmentUrl & compareLinearMilestones (#170) - Happy Path & Failure Paths', () => {
  assert.deepEqual(
    parseGitHubIssueAttachmentUrl('https://github.com/Marty/Solony/issues/170?foo=bar#issuecomment-1'),
    { owner: 'Marty', repo: 'Solony', slug: 'marty/solony', issueNumber: 170 }
  );
  assert.equal(parseGitHubIssueAttachmentUrl('https://github.com/Marty/Solony/pull/170'), null);
  assert.equal(parseGitHubIssueAttachmentUrl('https://linear.app/team/issue/ENG-12'), null);
  assert.equal(parseGitHubIssueAttachmentUrl('   '), null);

  assert.throws(() => parseGitHubIssueAttachmentUrl(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => parseGitHubIssueAttachmentUrl(/** @type {any} */ (42)), { name: 'TypeError', message: /CRITICAL:/ });

  const sorted = [
    null,
    { name: 'Beta', sortOrder: 2, targetDate: '2026-12-20' },
    { name: 'Alpha', sortOrder: 1, targetDate: '2026-12-30' },
    { name: 'Gamma', sortOrder: 2, targetDate: '2026-12-01' }
  ].sort(compareLinearMilestones);
  assert.deepEqual(sorted.map((m) => m?.name || null), ['Alpha', 'Gamma', 'Beta', null]);
});

test('buildMilestoneIssueMap (#170) - Happy Path & Failure Paths: matches repo attachments and ignores other repos', () => {
  const snapshot = buildMilestoneIssueMap(
    {
      project: { id: 'proj-1', name: 'Solony', slugId: 'solony-123' },
      milestones: [
        { id: 'ms-2', name: 'Milestone 2', sortOrder: 2, targetDate: '2026-12-20' },
        { id: 'ms-1', name: 'Milestone 1', sortOrder: 1, targetDate: '2026-12-05' }
      ],
      issues: [
        {
          id: 'lin-1',
          identifier: 'ENG-10',
          url: 'https://linear.app/eng/issue/ENG-10',
          projectMilestone: { id: 'ms-1', name: 'Milestone 1', sortOrder: 1, targetDate: '2026-12-05' },
          attachments: {
            nodes: [
              { url: 'https://github.com/marty/solony/issues/170', sourceType: 'github' },
              { url: 'https://github.com/other/repo/issues/999', sourceType: 'github' }
            ]
          }
        },
        {
          id: 'lin-2',
          identifier: 'ENG-11',
          url: 'https://linear.app/eng/issue/ENG-11',
          projectMilestone: null,
          attachments: {
            nodes: [{ url: 'https://github.com/marty/solony/issues/171', sourceType: 'github' }]
          }
        }
      ]
    },
    { owner: 'Marty', repo: 'Solony' },
    { fetchedAtMs: 1_700_000_000_000 }
  );

  assert.equal(snapshot.repoSlug, 'marty/solony');
  assert.deepEqual(snapshot.milestones.map((m) => m.id), ['ms-1', 'ms-2']);
  assert.deepEqual(Object.keys(snapshot.issueMap), ['170']);
  assert.deepEqual(snapshot.issueMap['170'], {
    milestoneId: 'ms-1',
    milestoneName: 'Milestone 1',
    sortOrder: 1,
    targetDate: '2026-12-05',
    linearIdentifier: 'ENG-10',
    linearUrl: 'https://linear.app/eng/issue/ENG-10'
  });

  assert.throws(() => buildMilestoneIssueMap(/** @type {any} */ (null), { owner: 'a', repo: 'b' }), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => buildMilestoneIssueMap({}, /** @type {any} */ ({ owner: '', repo: 'b' })), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => buildMilestoneIssueMap({}, { owner: 'a', repo: 'b' }, /** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
});

test('executeLinearGraphQl & fetchLinearProjectMilestonesAsync (#170) - Happy Path (paginated) & Failure Paths', async () => {
  const calls = [];
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ auth: init.headers.Authorization, query: body.query, variables: body.variables });
    if (body.query.includes('SolonyLinearProjects')) {
      assert.equal(body.query.includes('projectMilestones'), false);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            projects: {
              nodes: [
                {
                  id: 'proj-solony',
                  name: 'Solony',
                  slugId: 'solony-abc',
                  teams: { nodes: [{ id: 't1', key: 'ENG', name: 'Engineering' }] }
                }
              ],
              pageInfo: { hasNextPage: false, endCursor: null }
            }
          }
        })
      };
    }
    assert.equal(body.query.includes('projectMilestones'), true);
    if (body.variables.after === null) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            project: {
              id: 'proj-solony',
              projectMilestones: {
                nodes: [
                  { id: 'ms-b', name: 'Phase 2', sortOrder: 20, targetDate: '2027-01-15' },
                  { id: 'ms-a', name: 'Phase 1', sortOrder: 10, targetDate: '2026-12-10' }
                ]
              },
              issues: {
                nodes: [
                  {
                    id: 'i1',
                    identifier: 'ENG-1',
                    url: 'https://linear.app/eng/issue/ENG-1',
                    projectMilestone: { id: 'ms-a', name: 'Phase 1', sortOrder: 10, targetDate: '2026-12-10' },
                    attachments: { nodes: [{ url: 'https://github.com/marty/solony/issues/101', sourceType: 'github' }] }
                  }
                ],
                pageInfo: { hasNextPage: true, endCursor: 'cursor-2' }
              }
            }
          }
        })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        data: {
          project: {
            id: 'proj-solony',
            issues: {
              nodes: [
                {
                  id: 'i2',
                  identifier: 'ENG-2',
                  url: 'https://linear.app/eng/issue/ENG-2',
                  projectMilestone: { id: 'ms-b', name: 'Phase 2', sortOrder: 20, targetDate: '2027-01-15' },
                  attachments: { nodes: [{ url: 'https://github.com/marty/solony/issues/102', sourceType: 'github' }] }
                }
              ],
              pageInfo: { hasNextPage: false, endCursor: null }
            }
          }
        }
      })
    };
  };

  const result = await fetchLinearProjectMilestonesAsync(
    'lin_api_test_1234',
    { team: 'ENG', project: 'Solony' },
    { owner: 'marty', repo: 'solony' },
    { fetchImpl: mockFetch }
  );

  assert.equal(calls.length, 3);
  assert.equal(calls[0].auth, 'lin_api_test_1234');
  assert.equal(result.project.id, 'proj-solony');
  assert.deepEqual(result.milestones.map((m) => m.name), ['Phase 1', 'Phase 2']);
  assert.equal(result.issueMap['101'].milestoneName, 'Phase 1');
  assert.equal(result.issueMap['102'].milestoneName, 'Phase 2');

  // Failure paths
  await assert.rejects(() => executeLinearGraphQl('', 'query {}'), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(() => executeLinearGraphQl('lin_api_x', ''), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(
    () => executeLinearGraphQl('lin_api_x', 'query {}', {}, { fetchImpl: async () => ({ ok: false, status: 401 }) }),
    { message: /HTTP 401/ }
  );
  await assert.rejects(
    () => executeLinearGraphQl('lin_api_x', 'query {}', {}, {
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({
          errors: [{
            message: 'Query too complex',
            extensions: {
              code: 'INPUT_ERROR',
              statusCode: 400,
              userPresentableMessage: 'The query is too complex. Complexity: 25850. Maximum allowed complexity: 10000.'
            }
          }]
        })
      })
    }),
    { message: /HTTP 400: Query too complex.*Complexity: 25850/ }
  );
  await assert.rejects(
    () => executeLinearGraphQl('lin_api_x', 'query {}', {}, {
      fetchImpl: async () => ({
        ok: false,
        status: 502,
        json: async () => { throw new SyntaxError('Unexpected token <'); }
      })
    }),
    { message: /HTTP 502\.$/ }
  );
  await assert.rejects(
    () => executeLinearGraphQl('lin_api_x', 'query {}', {}, {
      fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ message: 'Invalid token' }] }) })
    }),
    { message: /Invalid token/ }
  );
  await assert.rejects(() => fetchLinearProjectMilestonesAsync('', { project: 'Solony' }, { owner: 'a', repo: 'b' }), { name: 'TypeError', message: /CRITICAL:/ });
  await assert.rejects(() => fetchLinearProjectMilestonesAsync('lin_api_x', { project: '' }, { owner: 'a', repo: 'b' }), { name: 'TypeError', message: /CRITICAL:/ });
});

test('Cache read/write, TTL, background refresh, graceful degradation & enrichIssuesWithMilestones (#170)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-cache-'));
  try {
    initWorkspace(dir, { workspaceId: 'demo', name: 'Demo', description: 'Test', linear: { team: 'ENG', project: 'Solony' } });
    const credsPath = join(dir, 'creds.json');
    clearLinearMilestonesCache(dir);

    assert.equal(readCachedLinearMilestones(dir), null);
    assert.equal(isLinearMilestonesCacheFresh(null), false);

    const snapshot = buildMilestoneIssueMap(
      {
        project: { id: 'p1', name: 'Solony', slugId: 'solony' },
        milestones: [{ id: 'm1', name: 'v1.0', sortOrder: 1, targetDate: '2026-12-15' }],
        issues: [
          {
            identifier: 'ENG-5',
            url: 'https://linear.app/eng/issue/ENG-5',
            projectMilestone: { id: 'm1', name: 'v1.0', sortOrder: 1, targetDate: '2026-12-15' },
            attachments: { nodes: [{ url: 'https://github.com/marty/solony/issues/50' }] }
          }
        ]
      },
      { owner: 'marty', repo: 'solony' },
      { fetchedAtMs: 1_000_000 }
    );

    writeCachedLinearMilestones(dir, snapshot);
    const loaded = readCachedLinearMilestones(dir);
    assert.equal(loaded.issueMap['50'].milestoneName, 'v1.0');
    assert.equal(isLinearMilestonesCacheFresh(loaded, 60_000, 1_030_000), true);
    assert.equal(isLinearMilestonesCacheFresh(loaded, 60_000, 1_090_000), false);

    // Enrich top-level and subIssues
    const enriched = enrichIssuesWithMilestones(
      [
        { number: 50, title: 'Parent', subIssues: [{ number: 51, title: 'Child' }] },
        { number: 52, title: 'Unassigned' }
      ],
      loaded
    );
    assert.equal(enriched[0].milestone.name, 'v1.0');
    assert.equal(enriched[0].milestone.linearIdentifier, 'ENG-5');
    assert.equal(enriched[1].milestone, undefined);

    // Graceful degradation when no API key is set
    const degraded = await refreshLinearMilestonesInBackground(dir, {
      credentialsOptions: { filePath: credsPath, env: {} },
      remoteInfo: { owner: 'marty', repo: 'solony' }
    });
    assert.equal(degraded.issueMap['50'].milestoneName, 'v1.0');

    // Graceful degradation on network error
    setLinearApiKey('lin_api_demo_1234', { filePath: credsPath, env: {} });
    const afterNetErr = await refreshLinearMilestonesInBackground(dir, {
      credentialsOptions: { filePath: credsPath, env: {} },
      remoteInfo: { owner: 'marty', repo: 'solony' },
      fetchImpl: async () => { throw new Error('ECONNREFUSED'); }
    });
    assert.equal(afterNetErr.issueMap['50'].milestoneName, 'v1.0');

    // getWorkspaceLinearMilestones returns cached immediately
    const cachedSnap = getWorkspaceLinearMilestones(dir, {
      nowMs: 1_010_000,
      credentialsOptions: { filePath: credsPath, env: {} }
    });
    assert.equal(cachedSnap.issueMap['50'].milestoneName, 'v1.0');

    // sortIssuesByGroupAndOrder supports groupBy: 'milestone'
    assert.ok(VALID_ISSUE_GROUP_BY.includes('milestone'));
    const sorted = sortIssuesByGroupAndOrder(
      [
        { number: 3, state: 'OPEN', milestone: null },
        { number: 2, state: 'OPEN', milestone: { id: 'm2', name: 'M2', sortOrder: 2, targetDate: '2026-12-20' } },
        { number: 1, state: 'OPEN', milestone: { id: 'm1', name: 'M1', sortOrder: 1, targetDate: '2026-12-10' } },
        { number: 4, state: 'CLOSED', closedAt: '2026-11-29T00:00:00Z' }
      ],
      { groupBy: 'milestone', orderBy: 'number' }
    );
    assert.deepEqual(sorted.map((i) => i.number), [1, 2, 3, 4]);

    // Failure paths
    assert.throws(() => readCachedLinearMilestones(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => writeCachedLinearMilestones('', snapshot), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => writeCachedLinearMilestones(dir, /** @type {any} */ ({})), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => isLinearMilestonesCacheFresh(snapshot, -1), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => isLinearMilestonesCacheFresh(snapshot, 100, Number.NaN), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => clearLinearMilestonesCache('   '), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => getWorkspaceLinearMilestones(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => refreshLinearMilestonesInBackground(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => enrichIssuesWithMilestones(/** @type {any} */ (null), snapshot), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => enrichIssuesWithMilestones([], /** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  } finally {
    clearLinearMilestonesCache(dir);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fetchLinearCatalog (#172) - Happy Path: queries teams & projects, caches by TTL, and invalidates on key update', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-catalog-'));
  try {
    clearLinearCatalogCache();
    const credsPath = join(dir, 'credentials.json');
    setLinearApiKey('lin_api_catalog_1234', { filePath: credsPath, env: {} });

    let fetchCount = 0;
    const mockFetch = async (_url, init) => {
      fetchCount += 1;
      const body = JSON.parse(init.body);
      assert.match(body.query, /teams\(first:\s*100\)/);
      assert.match(body.query, /projects\(first:\s*100\)/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            teams: {
              nodes: [
                { id: 't2', key: 'OPS', name: 'Operations' },
                { id: 't1', key: 'ENG', name: 'Engineering' }
              ]
            },
            projects: {
              nodes: [
                {
                  id: 'p2',
                  name: 'Zeta',
                  slugId: 'zeta',
                  state: 'started',
                  teams: { nodes: [{ id: 't2', key: 'OPS', name: 'Operations' }] }
                },
                {
                  id: 'p1',
                  name: 'Solony',
                  slugId: 'solony',
                  state: 'started',
                  teams: { nodes: [{ id: 't1', key: 'ENG', name: 'Engineering' }] }
                }
              ]
            }
          }
        })
      };
    };

    const first = await fetchLinearCatalog({
      credentialsOptions: { filePath: credsPath, env: {} },
      fetchImpl: mockFetch,
      nowMs: 1_000_000
    });
    assert.equal(fetchCount, 1);
    assert.deepEqual(first.teams.map((t) => t.key), ['ENG', 'OPS']);
    assert.deepEqual(first.projects.map((p) => p.name), ['Solony', 'Zeta']);
    assert.equal(first.projects[0].teams[0].key, 'ENG');

    // Cached hit within TTL
    const second = await fetchLinearCatalog({
      credentialsOptions: { filePath: credsPath, env: {} },
      fetchImpl: mockFetch,
      nowMs: 1_005_000
    });
    assert.equal(fetchCount, 1);
    assert.equal(second.fetchedAt, first.fetchedAt);

    // forceRefresh bypasses cache
    await fetchLinearCatalog({
      credentialsOptions: { filePath: credsPath, env: {} },
      fetchImpl: mockFetch,
      forceRefresh: true,
      nowMs: 1_006_000
    });
    assert.equal(fetchCount, 2);

    // Updating API key via setLinearApiKey invalidates catalog cache
    setLinearApiKey('lin_api_catalog_1234', { filePath: credsPath, env: {} });
    await fetchLinearCatalog({
      credentialsOptions: { filePath: credsPath, env: {} },
      fetchImpl: mockFetch,
      nowMs: 1_007_000
    });
    assert.equal(fetchCount, 3);
  } finally {
    clearLinearCatalogCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyLinearApiKeyAsync (#193) - Happy Path (Read+Write, Read-only, Invalid 401) & Failure Paths', async () => {
  const sampleKey = 'lin_api_test_secret_nuSj';

  // Happy Path 1: Read + Write access (Entity not found / INPUT_ERROR on nil UUID write probe)
  let callIndex = 0;
  const rwResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async (_url, init) => {
      callIndex += 1;
      const body = JSON.parse(init.body);
      if (callIndex === 1) {
        assert.match(body.query, /viewer/);
        assert.match(body.query, /organization/);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: { id: 'usr_1', name: 'Martin Luka', email: 'martin@axiomfab.io', active: true },
              organization: { id: 'org_1', name: 'Axiomfab', urlKey: 'axiomfab' }
            }
          })
        };
      }
      assert.match(body.query, /issueUpdate/);
      assert.match(body.query, /00000000-0000-0000-0000-000000000000/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'Entity not found', extensions: { code: 'INPUT_ERROR' } }]
        })
      };
    }
  });
  assert.deepEqual(rwResult, {
    valid: true,
    canRead: true,
    canWrite: true,
    viewerName: 'Martin Luka',
    viewerEmail: 'martin@axiomfab.io',
    organizationName: 'Axiomfab',
    organizationUrlKey: 'axiomfab',
    maskedKey: 'lin_api_••••nuSj',
    errorCode: null,
    error: null
  });
  assert.ok(!JSON.stringify(rwResult).includes('test_secret'));

  // Happy Path 2: Read-only key (FORBIDDEN on write probe)
  let roCall = 0;
  const roResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async () => {
      roCall += 1;
      if (roCall === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: { id: 'usr_1', name: 'Martin Luka', email: 'martin@axiomfab.io', active: true },
              organization: { id: 'org_1', name: 'Axiomfab', urlKey: 'axiomfab' }
            }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }]
        })
      };
    }
  });
  assert.equal(roResult.valid, true);
  assert.equal(roResult.canRead, true);
  assert.equal(roResult.canWrite, false);
  assert.equal(roResult.organizationName, 'Axiomfab');

  // Happy Path 3: Invalid / revoked key (HTTP 401)
  const invalidResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }]
      })
    })
  });
  assert.equal(invalidResult.valid, false);
  assert.equal(invalidResult.canRead, false);
  assert.equal(invalidResult.canWrite, false);
  assert.equal(invalidResult.errorCode, 'UNAUTHORIZED');
  assert.match(invalidResult.error, /Invalid or revoked Linear API key \(HTTP 401\)/);

  // Failure Path 1 & 2: strict input validation
  await assert.rejects(
    () => verifyLinearApiKeyAsync(/** @type {any} */ ('   ')),
    { name: 'TypeError', message: /CRITICAL: apiKey/ }
  );
  await assert.rejects(
    () => verifyLinearApiKeyAsync('lin_api_valid', /** @type {any} */ ('bad-options')),
    { name: 'TypeError', message: /CRITICAL: options/ }
  );
});

test('fetchLinearCatalog (#172) - Failure Paths 1 & 2: invalid options/missing key and GraphQL/HTTP errors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'solony-linear-catalog-err-'));
  try {
    clearLinearCatalogCache();
    const credsPath = join(dir, 'credentials.json');

    await assert.rejects(
      () => fetchLinearCatalog(/** @type {any} */ ('bad')),
      { name: 'TypeError', message: /CRITICAL: options/ }
    );
    await assert.rejects(
      () => fetchLinearCatalog({ apiKey: '   ' }),
      { name: 'TypeError', message: /CRITICAL: options\.apiKey/ }
    );
    await assert.rejects(
      () => fetchLinearCatalog({ credentialsOptions: { filePath: credsPath, env: {} } }),
      { name: 'Error', message: /CRITICAL: Linear API key is not configured/ }
    );

    // HTTP 401 failure
    await assert.rejects(
      () => fetchLinearCatalog({
        apiKey: 'lin_api_invalid',
        useCache: false,
        fetchImpl: async () => ({ ok: false, status: 401 })
      }),
      { name: 'Error', message: /HTTP 401/ }
    );

    // GraphQL error payload
    await assert.rejects(
      () => fetchLinearCatalog({
        apiKey: 'lin_api_invalid',
        useCache: false,
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ errors: [{ message: 'Authentication required' }] })
        })
      }),
      { name: 'Error', message: /Authentication required/ }
    );
  } finally {
    clearLinearCatalogCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('verifyLinearApiKeyAsync (#193) - Happy Path (Read+Write, Read-only, Invalid 401) & Failure Paths', async () => {
  const sampleKey = 'lin_api_test_secret_nuSj';

  // Happy Path 1: Read + Write access (Entity not found / INPUT_ERROR on nil UUID write probe)
  let callIndex = 0;
  const rwResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async (_url, init) => {
      callIndex += 1;
      const body = JSON.parse(init.body);
      if (callIndex === 1) {
        assert.match(body.query, /viewer/);
        assert.match(body.query, /organization/);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: { id: 'usr_1', name: 'Martin Luka', email: 'martin@axiomfab.io', active: true },
              organization: { id: 'org_1', name: 'Axiomfab', urlKey: 'axiomfab' }
            }
          })
        };
      }
      assert.match(body.query, /issueUpdate/);
      assert.match(body.query, /00000000-0000-0000-0000-000000000000/);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'Entity not found', extensions: { code: 'INPUT_ERROR' } }]
        })
      };
    }
  });
  assert.deepEqual(rwResult, {
    valid: true,
    canRead: true,
    canWrite: true,
    viewerName: 'Martin Luka',
    viewerEmail: 'martin@axiomfab.io',
    organizationName: 'Axiomfab',
    organizationUrlKey: 'axiomfab',
    maskedKey: 'lin_api_••••nuSj',
    errorCode: null,
    error: null
  });
  assert.ok(!JSON.stringify(rwResult).includes('test_secret'));

  // Happy Path 2: Read-only key (FORBIDDEN on write probe)
  let roCall = 0;
  const roResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async () => {
      roCall += 1;
      if (roCall === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            data: {
              viewer: { id: 'usr_1', name: 'Martin Luka', email: 'martin@axiomfab.io', active: true },
              organization: { id: 'org_1', name: 'Axiomfab', urlKey: 'axiomfab' }
            }
          })
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          errors: [{ message: 'Forbidden', extensions: { code: 'FORBIDDEN' } }]
        })
      };
    }
  });
  assert.equal(roResult.valid, true);
  assert.equal(roResult.canRead, true);
  assert.equal(roResult.canWrite, false);
  assert.equal(roResult.organizationName, 'Axiomfab');

  // Happy Path 3: Invalid / revoked key (HTTP 401)
  const invalidResult = await verifyLinearApiKeyAsync(sampleKey, {
    fetchImpl: async () => ({
      ok: false,
      status: 401,
      json: async () => ({
        errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }]
      })
    })
  });
  assert.equal(invalidResult.valid, false);
  assert.equal(invalidResult.canRead, false);
  assert.equal(invalidResult.canWrite, false);
  assert.equal(invalidResult.errorCode, 'UNAUTHORIZED');
  assert.match(invalidResult.error, /Invalid or revoked Linear API key \(HTTP 401\)/);

  // Failure Path 1 & 2: strict input validation
  await assert.rejects(
    () => verifyLinearApiKeyAsync(/** @type {any} */ ('   ')),
    { name: 'TypeError', message: /CRITICAL: apiKey/ }
  );
  await assert.rejects(
    () => verifyLinearApiKeyAsync('lin_api_valid', /** @type {any} */ ('bad-options')),
    { name: 'TypeError', message: /CRITICAL: options/ }
  );
});
