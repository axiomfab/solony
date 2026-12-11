import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  GITHUB_TRACKER_CAPABILITIES,
  ISSUE_TRACKER_CAPABILITY_KEYS,
  LINEAR_TRACKER_CAPABILITIES,
  REQUIRED_TRACKER_METHODS,
  buildArchiveWrapUpPlan,
  clearGitHubIssuesCache,
  clearLinearIssuesCache,
  collectIssueKeysForClose,
  extractGitHubMilestonesFromIssues,
  findTrackerForKey,
  getIssueTracker,
  getWorkspaceBoardState,
  githubTrackerProvider,
  hasIssueTracker,
  initWorkspace,
  linearTrackerProvider,
  listIssueTrackers,
  listValidIssueTrackerIds,
  normalizeIssueTracker,
  normalizeTrackerIssuesResult,
  readPersistedIssueTracker,
  registerIssueTracker,
  resolveWorkspaceTracker,
  unregisterIssueTracker,
  updateWorkspaceConfig,
  validateIssueTrackerProvider,
  writeCachedLinearIssues
} from '../src/core/solony-core.mjs';
import { executeToolCall } from '../src/mcp/solony-mcp-server.mjs';
import '../sidecars/solony-panel/ui/chip-picker.js';
import '../sidecars/solony-panel/ui/cards.js';
import '../sidecars/solony-panel/ui/modals.js';

function makeTempWorkspace(opts = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'solony-issue-tracker-'));
  initWorkspace(dir, {
    workspaceId: 'ws-contract-test',
    name: 'Contract Test',
    description: 'IssueTrackerProvider contract test workspace',
    ...opts
  });
  return dir;
}

/**
 * Creates a mock 3rd-party IssueTrackerProvider (`buganizer` with `b/123456789` keys)
 * to verify pluggability and strict cross-tracker key isolation.
 */
function createMockBuganizerProvider(initialIssues = []) {
  const store = initialIssues.map((i) => ({ ...i }));
  const BUGANIZER_EXACT_RE = /^b\/([1-9]\d*)$/i;
  const BUGANIZER_URL_RE = /^https?:\/\/issuetracker\.google\.com\/issues\/([1-9]\d*)(?:[/?#].*)?$/i;

  const provider = {
    id: 'buganizer',
    displayName: 'Buganizer',
    keyPlaceholder: 'Search b/123456789 or title…',
    capabilities: Object.freeze({
      milestones: false,
      subIssues: false,
      nativePriority: true,
      branchName: false
    }),

    parseKey(raw) {
      if (typeof raw !== 'string' && typeof raw !== 'number') {
        throw new TypeError('CRITICAL: raw issue key must be a string or number.');
      }
      if (typeof raw === 'number') return null;
      const trimmed = raw.trim().replace(/^\[+|\]+$/g, '').trim();
      const match = trimmed.match(BUGANIZER_EXACT_RE) || trimmed.match(BUGANIZER_URL_RE);
      if (!match) return null;
      const number = Number.parseInt(match[1], 10);
      return { provider: 'buganizer', key: `b/${number}`, number, prefix: 'b' };
    },

    formatKey(issue) {
      if (typeof issue === 'string') {
        const parsed = this.parseKey(issue);
        if (!parsed) throw new TypeError(`CRITICAL: Invalid Buganizer key '${issue}'.`);
        return parsed.key;
      }
      if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
        throw new TypeError('CRITICAL: issue must be a non-null plain object or Buganizer key string.');
      }
      const parsed = this.parseKey(issue.key || issue.identifier || '');
      if (!parsed) throw new TypeError('CRITICAL: Buganizer issue object must have a valid b/N key.');
      return parsed.key;
    },

    extractKeys(text) {
      if (typeof text !== 'string') {
        throw new TypeError('CRITICAL: text must be a string.');
      }
      const keys = new Set();
      const re = /(?:^|[^\w/])b\/([1-9]\d*)\b/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        keys.add(`b/${Number.parseInt(m[1], 10)}`);
      }
      return Array.from(keys).sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
    },

    getIssues(canonicalRoot) {
      if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
        throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
      }
      return normalizeTrackerIssuesResult(
        {
          issues: store,
          milestones: [],
          meta: { totalCount: store.length, openCount: store.filter((i) => i.state !== 'CLOSED').length, closedCount: store.filter((i) => i.state === 'CLOSED').length },
          version: `v-buganizer-${store.length}`,
          cold: false,
          needsAsyncRefresh: false
        },
        'buganizer'
      );
    },

    async refreshInBackground(canonicalRoot) {
      return this.getIssues(canonicalRoot);
    },

    async searchAndPaginate(canonicalRoot, opts = {}) {
      const snap = this.getIssues(canonicalRoot);
      const q = typeof opts?.query === 'string' ? opts.query.trim().toLowerCase() : '';
      const filtered = q
        ? snap.issues.filter((i) => i.title.toLowerCase().includes(q) || i.key.toLowerCase().includes(q))
        : snap.issues;
      const openItems = filtered.filter((i) => i.state !== 'CLOSED');
      const closedItems = filtered.filter((i) => i.state === 'CLOSED');
      const section = typeof opts?.section === 'string' ? opts.section.toLowerCase() : 'all';
      if (section === 'all') {
        return normalizeTrackerIssuesResult(
          {
            section: 'all',
            issues: filtered,
            items: filtered,
            milestones: [],
            meta: snap.meta,
            version: snap.version,
            open: { items: openItems, totalCount: openItems.length, loadedCount: openItems.length, page: 1, pageSize: 50, hasMore: false, nextCursor: null },
            closed: { items: closedItems, totalCount: closedItems.length, loadedCount: closedItems.length, page: 1, pageSize: 50, hasMore: false, nextCursor: null }
          },
          'buganizer'
        );
      }
      const sectionItems = section === 'closed' ? closedItems : openItems;
      return normalizeTrackerIssuesResult(
        {
          section,
          issues: sectionItems,
          items: sectionItems,
          milestones: [],
          meta: snap.meta,
          version: snap.version,
          totalCount: sectionItems.length,
          loadedCount: sectionItems.length,
          page: 1,
          pageSize: 50,
          hasMore: false,
          nextCursor: null
        },
        'buganizer'
      );
    },

    getStatus(canonicalRoot) {
      if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
        throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
      }
      return {
        provider: 'buganizer',
        displayName: 'Buganizer',
        configured: true,
        ready: true,
        subtitle: 'Buganizer · Component 12345',
        subtitleUrl: null,
        hintTitle: 'Buganizer Issue Tracker',
        capabilities: this.capabilities,
        details: { componentId: 12345 }
      };
    },

    async createIssue(canonicalRoot, input) {
      if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
        throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
      }
      const nextNum = 123456790 + store.length;
      const created = {
        key: `b/${nextNum}`,
        identifier: `b/${nextNum}`,
        number: nextNum,
        provider: 'buganizer',
        title: input.title,
        state: 'OPEN',
        type: 'bug',
        priority: input.priority || 'P2',
        labels: []
      };
      store.push(created);
      return { canonicalRoot, issue: created };
    },

    async updateIssue(canonicalRoot, key, patch) {
      const parsed = this.parseKey(key);
      if (!parsed) throw new TypeError(`CRITICAL: Invalid Buganizer key '${key}'.`);
      const target = store.find((i) => i.key === parsed.key);
      if (!target) throw new Error(`CRITICAL: Issue ${parsed.key} not found.`);
      if (patch.title) target.title = patch.title;
      return { canonicalRoot, issue: target };
    },

    async closeIssue(canonicalRoot, key) {
      const parsed = this.parseKey(key);
      if (!parsed) throw new TypeError(`CRITICAL: Invalid Buganizer key '${key}'.`);
      const target = store.find((i) => i.key === parsed.key);
      if (target) target.state = 'CLOSED';
      return { canonicalRoot, issue: target || { key: parsed.key, state: 'CLOSED' } };
    },

    async reopenIssue(canonicalRoot, key) {
      const parsed = this.parseKey(key);
      if (!parsed) throw new TypeError(`CRITICAL: Invalid Buganizer key '${key}'.`);
      const target = store.find((i) => i.key === parsed.key);
      if (target) target.state = 'OPEN';
      return { canonicalRoot, issue: target || { key: parsed.key, state: 'OPEN' } };
    }
  };
  return provider;
}

test('validateIssueTrackerProvider & Registry APIs (#196) - Happy Path & Failure Paths', () => {
  // Happy Path: built-ins registered
  assert.equal(hasIssueTracker('github'), true);
  assert.equal(hasIssueTracker('linear'), true);
  assert.equal(hasIssueTracker('LINEAR'), true);
  assert.equal(hasIssueTracker('nonexistent'), false);
  assert.equal(getIssueTracker('github'), githubTrackerProvider);
  assert.equal(getIssueTracker('linear'), linearTrackerProvider);
  assert.equal(validateIssueTrackerProvider(githubTrackerProvider), true);
  assert.equal(validateIssueTrackerProvider(linearTrackerProvider), true);

  const listed = listIssueTrackers();
  assert.ok(listed.some((t) => t.id === 'github' && t.displayName === 'GitHub'));
  assert.ok(listed.some((t) => t.id === 'linear' && t.displayName === 'Linear'));

  // Register & unregister custom 3rd provider
  const buganizer = createMockBuganizerProvider();
  try {
    registerIssueTracker('buganizer', buganizer);
    assert.equal(hasIssueTracker('buganizer'), true);
    assert.equal(getIssueTracker('buganizer'), buganizer);
    assert.ok(listIssueTrackers().some((t) => t.id === 'buganizer' && t.capabilities.milestones === false));
  } finally {
    assert.equal(unregisterIssueTracker('buganizer'), true);
    assert.equal(hasIssueTracker('buganizer'), false);
  }

  // Failure Paths 1 & 2 for each registry function
  assert.throws(() => validateIssueTrackerProvider(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => validateIssueTrackerProvider(/** @type {any} */ ({ id: 'bad', displayName: 'Bad', capabilities: { milestones: 'yes' } })), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => registerIssueTracker('Bad ID!', buganizer), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => registerIssueTracker('jira', buganizer), { name: 'TypeError', message: /CRITICAL: provider\.id/ });

  assert.throws(() => unregisterIssueTracker(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => unregisterIssueTracker(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => hasIssueTracker(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => hasIssueTracker(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });

  assert.throws(() => getIssueTracker(''), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getIssueTracker('unknown-tracker'), { name: 'Error', message: /CRITICAL: Issue tracker provider 'unknown-tracker' is not registered/ });
});

test('normalizeTrackerIssuesResult & extractGitHubMilestonesFromIssues (#196) - Happy Path & Failure Paths', () => {
  const sampleIssues = [
    {
      number: 10,
      key: '#10',
      title: 'Open Issue',
      state: 'OPEN',
      milestone: { id: 'ms-2', title: 'v2.0', number: 2 }
    },
    {
      number: 11,
      key: '#11',
      title: 'Closed Issue',
      state: 'CLOSED',
      milestone: { id: 'ms-1', title: 'v1.0', number: 1 }
    }
  ];

  const milestones = extractGitHubMilestonesFromIssues(sampleIssues);
  assert.equal(milestones.length, 2);
  assert.equal(milestones[0].name, 'v1.0');
  assert.equal(milestones[1].name, 'v2.0');

  const normalized = normalizeTrackerIssuesResult({ issues: sampleIssues, milestones }, 'github');
  assert.equal(normalized.provider, 'github');
  assert.equal(normalized.issues.length, 2);
  assert.equal(normalized.items.length, 2);
  assert.equal(normalized.milestones.length, 2);
  assert.equal(normalized.open.length, 1);
  assert.equal(normalized.closed.length, 1);
  assert.equal(typeof normalized.version, 'string');
  assert.ok(normalized.version.length > 0);

  // Failure Paths 1 & 2
  assert.throws(() => extractGitHubMilestonesFromIssues(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => extractGitHubMilestonesFromIssues(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeTrackerIssuesResult(/** @type {any} */ (null), 'github'), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => normalizeTrackerIssuesResult({ issues: [] }, ''), { name: 'TypeError', message: /CRITICAL:/ });
});

test('resolveWorkspaceTracker (#196) - Happy Path & Failure Paths', () => {
  const dir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'Solony' } });
  try {
    assert.equal(resolveWorkspaceTracker(dir).id, 'linear');
    assert.equal(resolveWorkspaceTracker(dir, { issueTracker: 'github' }).id, 'github');
    assert.equal(resolveWorkspaceTracker(dir, { issueTracker: 'unknown-fallback' }).id, 'github');

    // Failure Paths 1 & 2
    assert.throws(() => resolveWorkspaceTracker(''), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => resolveWorkspaceTracker(dir, /** @type {any} */ ('bad-opts')), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => resolveWorkspaceTracker(dir, { issueTracker: 'unknown-strict', strict: true }), {
      name: 'Error',
      message: /CRITICAL: Issue tracker provider 'unknown-strict' is not registered/
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Shared IssueTrackerProvider Contract Compliance Suite: GitHub, Linear & mock Buganizer (#196)', async () => {
  const buganizer = createMockBuganizerProvider([
    { key: 'b/123456789', identifier: 'b/123456789', number: 123456789, provider: 'buganizer', title: 'Fix GPU shader crash', state: 'OPEN', type: 'bug', priority: 'P1', labels: [] },
    { key: 'b/123456790', identifier: 'b/123456790', number: 123456790, provider: 'buganizer', title: 'Resolved shader warning', state: 'CLOSED', type: 'task', priority: 'P2', labels: [] }
  ]);
  registerIssueTracker('buganizer', buganizer);

  const ghDir = makeTempWorkspace({ issueTracker: 'github' });
  const linDir = makeTempWorkspace({ issueTracker: 'linear', linear: { team: 'AXI', project: 'example-project' } });
  const bugDir = makeTempWorkspace({ issueTracker: 'github' });
  // Persist custom tracker id directly in workspace.json for pluggable 3rd-party test
  const bugWsPath = join(bugDir, '.solony', 'workspace.json');
  const bugWsJson = JSON.parse(readFileSync(bugWsPath, 'utf8'));
  bugWsJson.issueTracker = 'buganizer';
  writeFileSync(bugWsPath, JSON.stringify(bugWsJson, null, 2), 'utf8');

  try {
    // Seed GitHub snapshot with native GitHub milestone
    clearGitHubIssuesCache();
    writeFileSync(
      join(ghDir, '.solony', 'issues.json'),
      JSON.stringify([
        {
          number: 42,
          title: 'GitHub Open Issue',
          state: 'OPEN',
          labels: ['bug', 'P1', 'model:neon'],
          milestone: { id: 'gh-ms-1', title: 'Release 1.0', number: 1 }
        },
        {
          number: 43,
          title: 'GitHub Closed Issue',
          state: 'CLOSED',
          labels: ['enhancement', 'P2'],
          milestone: null
        }
      ]),
      'utf8'
    );

    // Seed Linear snapshot with native Linear milestone
    clearLinearIssuesCache(linDir);
    writeCachedLinearIssues(linDir, {
      schemaVersion: 1,
      bindingKey: 'axi::example-project',
      scope: 'project',
      project: { id: 'proj-1', name: 'example-project' },
      team: { id: 'team-1', key: 'AXI', name: 'Axiom' },
      milestones: [{ id: 'lin-ms-1', name: 'M1 Launch', sortOrder: 1 }],
      workflowStates: [{ id: 'st-1', name: 'Todo', type: 'unstarted' }],
      labels: [],
      issues: [
        {
          id: 'lin-iss-1',
          key: 'AXI-24',
          identifier: 'AXI-24',
          number: 24,
          provider: 'linear',
          title: 'Linear Open Issue',
          state: 'OPEN',
          type: 'feature',
          priority: 'P1',
          milestone: { id: 'lin-ms-1', name: 'M1 Launch' },
          labels: [],
          subIssues: []
        },
        {
          id: 'lin-iss-2',
          key: 'AXI-25',
          identifier: 'AXI-25',
          number: 25,
          provider: 'linear',
          title: 'Linear Closed Issue',
          state: 'CLOSED',
          type: 'task',
          priority: 'P2',
          milestone: null,
          labels: [],
          subIssues: []
        }
      ],
      meta: { totalCount: 2, openCount: 1, closedCount: 1 },
      version: 'v-lin-contract',
      fetchedAt: new Date().toISOString(),
      fetchedAtMs: Date.now()
    });

    const cases = [
      {
        id: 'github',
        root: ghDir,
        expectedDisplayName: 'GitHub',
        expectedCapabilities: GITHUB_TRACKER_CAPABILITIES,
        validKey: '#42',
        validKeyAliases: ['#42', 42, 'GH-42', 'https://github.com/org/repo/issues/42'],
        foreignKeys: ['AXI-24', 'b/123456789'],
        mixedText: 'Fixes #42, AXI-24, and b/123456789 (#42 duplicate)',
        expectedExtracted: ['#42'],
        expectedMilestonesCount: 1,
        searchQuery: 'Open'
      },
      {
        id: 'linear',
        root: linDir,
        expectedDisplayName: 'Linear',
        expectedCapabilities: LINEAR_TRACKER_CAPABILITIES,
        validKey: 'AXI-24',
        validKeyAliases: ['AXI-24', 'axi-24', '[AXI-24]', 'https://linear.app/axi/issue/AXI-24/some-slug'],
        foreignKeys: ['#42', 42, 'GH-42', 'b/123456789'],
        mixedText: 'Fixes #42, AXI-24, and b/123456789 (AXI-24 duplicate)',
        expectedExtracted: ['AXI-24'],
        expectedMilestonesCount: 1,
        searchQuery: 'Open'
      },
      {
        id: 'buganizer',
        root: bugDir,
        expectedDisplayName: 'Buganizer',
        expectedCapabilities: { milestones: false, subIssues: false, nativePriority: true, branchName: false },
        validKey: 'b/123456789',
        validKeyAliases: ['b/123456789', 'B/123456789', 'https://issuetracker.google.com/issues/123456789'],
        foreignKeys: ['#42', 42, 'AXI-24'],
        mixedText: 'Fixes #42, AXI-24, and b/123456789 (b/123456789 duplicate)',
        expectedExtracted: ['b/123456789'],
        expectedMilestonesCount: 0,
        searchQuery: 'shader'
      }
    ];

    for (const tc of cases) {
      const tracker = resolveWorkspaceTracker(tc.root);
      assert.equal(tracker.id, tc.id, `resolveWorkspaceTracker should resolve ${tc.id}`);
      assert.equal(tracker.displayName, tc.expectedDisplayName);
      for (const cap of ISSUE_TRACKER_CAPABILITY_KEYS) {
        assert.equal(tracker.capabilities[cap], tc.expectedCapabilities[cap], `${tc.id}.capabilities.${cap}`);
      }
      for (const method of REQUIRED_TRACKER_METHODS) {
        assert.equal(typeof tracker[method], 'function', `${tc.id}.${method} must be a function`);
      }

      // Key parsing & cross-tracker isolation
      for (const alias of tc.validKeyAliases) {
        const parsed = tracker.parseKey(alias);
        assert.ok(parsed, `${tc.id}.parseKey(${alias}) must succeed`);
        assert.equal(parsed.key, tc.validKey);
        assert.equal(parsed.provider, tc.id);
      }
      for (const foreign of tc.foreignKeys) {
        assert.equal(tracker.parseKey(foreign), null, `${tc.id}.parseKey(${foreign}) must return null (no cross-tracker leak)`);
      }
      assert.equal(tracker.formatKey({ key: tc.validKey }), tc.validKey);
      assert.deepEqual(tracker.extractKeys(tc.mixedText), tc.expectedExtracted);

      // Strict CRITICAL validation on key helpers
      assert.throws(() => tracker.parseKey(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
      assert.throws(() => tracker.formatKey(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
      assert.throws(() => tracker.extractKeys(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });

      // Unified getIssues shape
      const snap = tracker.getIssues(tc.root, { nonBlocking: true });
      assert.equal(snap.provider, tc.id);
      assert.ok(Array.isArray(snap.issues), `${tc.id}.getIssues().issues must be Array`);
      assert.ok(Array.isArray(snap.items), `${tc.id}.getIssues().items must be Array`);
      assert.ok(Array.isArray(snap.milestones), `${tc.id}.getIssues().milestones must be Array`);
      assert.ok(Array.isArray(snap.open), `${tc.id}.getIssues().open must be Array`);
      assert.ok(Array.isArray(snap.closed), `${tc.id}.getIssues().closed must be Array`);
      assert.equal(typeof snap.version, 'string');
      assert.equal(snap.issues.length, 2);
      assert.equal(snap.items.length, 2);
      assert.equal(snap.open.length, 1);
      assert.equal(snap.closed.length, 1);
      assert.equal(snap.milestones.length, tc.expectedMilestonesCount);

      // Unified searchAndPaginate shape (section=all and section=open)
      const pagedAll = await tracker.searchAndPaginate(tc.root, { section: 'all', pageSize: 10 });
      assert.equal(pagedAll.provider, tc.id);
      assert.equal(pagedAll.section, 'all');
      assert.ok(Array.isArray(pagedAll.issues));
      assert.ok(Array.isArray(pagedAll.items));
      assert.ok(Array.isArray(pagedAll.milestones));
      assert.ok(pagedAll.open && Array.isArray(pagedAll.open.items));
      assert.ok(pagedAll.closed && Array.isArray(pagedAll.closed.items));
      assert.equal(pagedAll.open.items.length, 1);
      assert.equal(pagedAll.closed.items.length, 1);

      const searched = await tracker.searchAndPaginate(tc.root, { query: tc.searchQuery, section: 'all', pageSize: 10 });
      assert.equal(searched.provider, tc.id);
      assert.ok(Array.isArray(searched.issues));
      assert.ok(Array.isArray(searched.items));
      assert.ok(searched.issues.length >= 1);

      // Unified getStatus shape
      const status = tracker.getStatus(tc.root);
      assert.equal(status.provider, tc.id);
      assert.equal(status.displayName, tc.expectedDisplayName);
      assert.equal(typeof status.configured, 'boolean');
      assert.equal(typeof status.ready, 'boolean');
      assert.equal(typeof status.subtitle, 'string');
      assert.ok(status.subtitle.length > 0);
      assert.deepEqual(status.capabilities, tc.expectedCapabilities);

      // End-to-end getWorkspaceBoardState integration (zero caller branching!)
      const board = getWorkspaceBoardState(tc.root, { hydration: 'background' });
      assert.equal(board.workspace.issueTracker, tc.id);
      assert.equal(board.workspace.trackerDisplayName, tc.expectedDisplayName);
      assert.deepEqual(board.workspace.trackerCapabilities, tc.expectedCapabilities);
      assert.equal(board.workspace.trackerStatus.provider, tc.id);
      assert.equal(board.workspace.issues.length, 2);
      assert.equal(board.workspace.issues[0].key, tc.validKey);
    }

    // Verify UI capability-driven rendering for Buganizer (milestones: false)
    const bugBoard = getWorkspaceBoardState(bugDir, { hydration: 'background' });
    const bugHtml = globalThis.SolonyCards.renderWorkspaceTabPanel(bugBoard, {
      activeTab: 'issues',
      scratchExpanded: false,
      issuesSortDrawerExpanded: true
    });
    assert.match(bugHtml, /Buganizer · Component 12345/);
    assert.match(bugHtml, /Refresh Buganizer issues and labels/);
    assert.doesNotMatch(bugHtml, /data-issues-group-by="milestone"/, 'Milestone group option should be hidden when trackerCapabilities.milestones is false');

    const launchHtml = globalThis.SolonyModals.buildLaunchWorkerForm({
      title: 'Fix shader crash',
      issueTracker: 'buganizer',
      trackerDisplayName: 'Buganizer',
      trackerKeyPlaceholder: 'Search b/123456789 or title…',
      issueCatalog: bugBoard.workspace.issues,
      availableModels: [{ id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' }]
    });
    assert.match(launchHtml, /Buganizer Issues/);
    assert.match(launchHtml, /Search b\/123456789 or title…/);
  } finally {
    unregisterIssueTracker('buganizer');
    clearGitHubIssuesCache();
    clearLinearIssuesCache(linDir);
    rmSync(ghDir, { recursive: true, force: true });
    rmSync(linDir, { recursive: true, force: true });
    rmSync(bugDir, { recursive: true, force: true });
  }
});

test('Zero issueTracker === linear caller branching across core, MCP, and sidecar server (#196)', () => {
  const callerFiles = [
    'sidecars/solony-panel/server.mjs',
    'src/core/portfolio-aggregator.mjs',
    'src/core/issue-mutations.mjs',
    'src/core/archive-pipeline.mjs',
    'src/core/archive-job-runner.mjs',
    'src/core/worker-launcher.mjs',
    'src/mcp/solony-mcp-server.mjs'
  ];
  for (const relPath of callerFiles) {
    const src = readFileSync(resolve(relPath), 'utf8');
    assert.doesNotMatch(
      src,
      /issueTracker\s*===\s*'linear'|issueTracker\s*===\s*"linear"/,
      `${relPath} must not branch on issueTracker === 'linear'`
    );
  }
});

test('findTrackerForKey & custom-tracker archive key collection (#196) - Happy Path & Failure Paths', () => {
  const buganizer = createMockBuganizerProvider();
  registerIssueTracker('buganizer', buganizer);
  const dir = makeTempWorkspace({ issueTracker: 'github' });
  try {
    // Happy Path: registry lookup resolves each canonical key to its provider
    assert.equal(findTrackerForKey('#42').tracker.id, 'github');
    assert.equal(findTrackerForKey('AXI-24').tracker.id, 'linear');
    assert.equal(findTrackerForKey('b/123456789').tracker.id, 'buganizer');
    assert.equal(findTrackerForKey('b/123456789', buganizer).parsed.key, 'b/123456789');
    assert.equal(findTrackerForKey('not a key'), null);

    // Archive wrap-up collects custom-tracker keys from session metadata and labels the step by displayName
    const wsPath = join(dir, '.solony', 'workspace.json');
    const ws = JSON.parse(readFileSync(wsPath, 'utf8'));
    ws.issueTracker = 'buganizer';
    writeFileSync(wsPath, JSON.stringify(ws, null, 2), 'utf8');
    const session = { issues: ['b/123456789'], title: '[b/123456789] Fix shader crash (see #42, AXI-24)' };
    assert.deepEqual(collectIssueKeysForClose(dir, { conversationId: 'c1' }, session), ['b/123456789']);
    const plan = buildArchiveWrapUpPlan({ conversationId: 'c1', closeIssue: true }, session, { root: dir });
    assert.match(plan.find((s) => s.id === 'close_issue').activeLabel, /Closing Buganizer issue b\/123456789/);

    // Paginated single-section results keep the pagination contract (no synthesized open/closed arrays)
    const pagedSingle = normalizeTrackerIssuesResult({ section: 'open', items: [{ key: 'b/1' }] }, 'buganizer');
    assert.equal(pagedSingle.open, undefined);
    assert.equal(pagedSingle.closed, undefined);
    assert.equal(pagedSingle.items.length, 1);

    // Failure Paths 1 & 2
    assert.throws(() => findTrackerForKey(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
    assert.throws(() => findTrackerForKey('#1', /** @type {any} */ ({ id: 'x' })), { name: 'TypeError', message: /CRITICAL:/ });
  } finally {
    unregisterIssueTracker('buganizer');
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Launch modal & /api/issue-state wiring carry tracker metadata and stateReason (#196)', () => {
  const appSrc = readFileSync(resolve('sidecars/solony-panel/ui/app.js'), 'utf8');
  const modalsSrc = readFileSync(resolve('sidecars/solony-panel/ui/modals.js'), 'utf8');
  const serverSrc = readFileSync(resolve('sidecars/solony-panel/server.mjs'), 'utf8');
  assert.equal((appSrc.match(/trackerDisplayName: launchOpts\.trackerDisplayName/g) || []).length, 3);
  assert.equal((appSrc.match(/trackerKeyPlaceholder: launchOpts\.trackerKeyPlaceholder/g) || []).length, 3);
  assert.match(modalsSrc, /trackerDisplayName: ctx\.trackerDisplayName/);
  assert.match(serverSrc, /stateReason: rawStateReason !== undefined \? rawStateReason : null/);
});

test('Registry-aware issueTracker config: normalizeIssueTracker, listValidIssueTrackerIds, MCP & Settings UI (#196) - Happy Path & Failure Paths', async () => {
  const dir = makeTempWorkspace({ issueTracker: 'github' });
  try {
    // Failure Path 1: unregistered custom tracker is rejected with the list of valid ids
    assert.deepEqual(listValidIssueTrackerIds(), ['github', 'linear']);
    assert.throws(() => normalizeIssueTracker('buganizer'), { name: 'TypeError', message: /CRITICAL: issueTracker must be one of: "github", "linear"\./ });
    assert.throws(() => updateWorkspaceConfig(dir, { issueTracker: 'buganizer' }), { name: 'TypeError', message: /CRITICAL: issueTracker/ });
    // Failure Path 2: non-string / empty values are rejected
    assert.throws(() => normalizeIssueTracker(/** @type {any} */ (7)), { name: 'TypeError', message: /CRITICAL: issueTracker/ });
    assert.throws(() => normalizeIssueTracker('   '), { name: 'TypeError', message: /CRITICAL: issueTracker/ });

    // Happy Path: once registered, the custom tracker is a valid setting everywhere
    registerIssueTracker('buganizer', createMockBuganizerProvider());
    assert.deepEqual(listValidIssueTrackerIds(), ['buganizer', 'github', 'linear']);
    assert.equal(normalizeIssueTracker(' Buganizer '), 'buganizer');
    assert.equal(updateWorkspaceConfig(dir, { issueTracker: 'buganizer' }).workspace.issueTracker, 'buganizer');
    const mcpRead = executeToolCall('solony_get_workspace_config', { workspacePath: dir });
    assert.equal(mcpRead.workspace.issueTracker, 'buganizer');
    const mcpUpdated = executeToolCall('solony_update_workspace_config', { workspacePath: dir, issueTracker: 'github' });
    assert.equal(mcpUpdated.workspace.issueTracker, 'github');
    executeToolCall('solony_update_workspace_config', { workspacePath: dir, issueTracker: 'buganizer' });

    const board = getWorkspaceBoardState(dir, { hydration: 'background' });
    assert.equal(board.workspace.issueTracker, 'buganizer');
    assert.equal(board.workspace.trackerDisplayName, 'Buganizer');
    assert.ok(board.workspace.availableIssueTrackers.some((t) => t.id === 'buganizer' && t.displayName === 'Buganizer'));

    // Settings modal lists registered trackers, shows the plugin-managed section, and submits the custom id
    const { buildWorkspaceSettingsForm, promptWorkspaceSettings, resolveIssueTrackerOptions } = globalThis.SolonyModals;
    assert.deepEqual(resolveIssueTrackerOptions(null).map((t) => t.id), ['github', 'linear']);
    assert.deepEqual(resolveIssueTrackerOptions([{ id: 'buganizer', displayName: 'Buganizer' }, { id: 'Bad Id!' }]).map((t) => t.id), ['github', 'linear', 'buganizer']);
    const formHtml = buildWorkspaceSettingsForm(board.workspace, { activeTab: 'integrations' });
    assert.match(formHtml, /<option value="buganizer" selected>Buganizer<\/option>/);
    assert.match(formHtml, /id="ws-custom-tracker-section" class="modal-section"/);
    assert.match(formHtml, /id="ws-github-integration-section" class="modal-section hidden"/);
    assert.match(formHtml, /id="ws-linear-integration-section" class="hidden"/);

    let submitted = null;
    const elements = {
      'inp-ws-name': { value: 'Contract Test' },
      'inp-ws-desc': { value: '' },
      'inp-ws-branch-strategy': { value: 'isolated_worktree' },
      'inp-ws-issue-tracker': { value: 'buganizer', onchange: null },
      'ws-settings-error': { textContent: '', classList: { remove() {}, add() {} } },
      'modal-overlay': { classList: { remove() {}, add() {} }, style: {} },
      'modal-title': { textContent: '' },
      'modal-body': { innerHTML: '' },
      'modal-confirm': { onclick: null, textContent: '' },
      'modal-cancel': { onclick: null }
    };
    const mockDoc = { getElementById: (id) => elements[id] || null, querySelectorAll: () => [] };
    const action = promptWorkspaceSettings({
      doc: mockDoc,
      workspace: board.workspace,
      apiCall: async (_url, _method, body) => { submitted = body; return { workspace: body }; },
      onCompleted: () => {}
    });
    await action();
    assert.equal(submitted.issueTracker, 'buganizer');

    // After unregistering, persisted custom value degrades gracefully to the default tracker
    unregisterIssueTracker('buganizer');
    assert.equal(readPersistedIssueTracker('buganizer'), 'github');
    writeFileSync(join(dir, '.solony', 'issues.json'), '[]', 'utf8');
    assert.equal(getWorkspaceBoardState(dir, { hydration: 'sync' }).workspace.issueTracker, 'github');
  } finally {
    if (hasIssueTracker('buganizer')) unregisterIssueTracker('buganizer');
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
