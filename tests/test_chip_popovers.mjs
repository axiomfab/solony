import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/cards.js';
import {
  clearGitHubIssuesCache,
  closeGitHubIssue,
  fetchGitHubIssues,
  refreshGitHubIssuesInBackground,
  setGitHubIssueStateAsync
} from '../src/core/github-issues.mjs';

const {
  buildChipPopoverKey,
  parseChipPopoverKey,
  formatIssueChipLabel,
  resolveIssueEntries,
  parseFocusIssueNumbers,
  resolveIssueFocusPlan,
  renderIssueChip
} = globalThis.SolonyChipPopovers;
const { renderSessionCard, hasCardOpenPopover } = globalThis.SolonyCards;

const ISSUES = [
  { number: 53, title: 'Consolidated issue chip', state: 'OPEN', type: 'feature', url: 'https://github.com/o/r/issues/53' },
  { number: 54, title: 'Closed issue popover', state: 'CLOSED', type: 'feature', url: 'https://github.com/o/r/issues/54' },
  { number: 55, title: 'Third issue', state: 'OPEN', type: 'bug', url: 'https://github.com/o/r/issues/55' }
];

function createWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'solony-chip-popovers-'));
  mkdirSync(join(root, '.solony'), { recursive: true });
  writeFileSync(join(root, '.solony', 'workspace.json'), JSON.stringify({ workspaceId: 'ws', name: 'WS' }));
  return root;
}

// ---------------------------------------------------------------------------
// Chip popover keys
// ---------------------------------------------------------------------------

test('buildChipPopoverKey / parseChipPopoverKey - Happy Path: round-trips issue keys, ignores Git and removed roadmap keys', () => {
  assert.equal(buildChipPopoverKey('issues', ' abc '), 'issues:abc');
  assert.deepEqual(parseChipPopoverKey('issues:abc'), { kind: 'issues', conversationId: 'abc' });
  assert.equal(parseChipPopoverKey('roadmap:abc'), null);
  assert.equal(parseChipPopoverKey('abc-123'), null);
  assert.equal(parseChipPopoverKey('sess:abc'), null);
});

test('buildChipPopoverKey / parseChipPopoverKey - Failure Path 1: unknown or removed kind throws TypeError', () => {
  assert.throws(() => buildChipPopoverKey('git', 'abc'), { name: 'TypeError', message: /CRITICAL: kind must be one of/ });
  assert.throws(() => buildChipPopoverKey('roadmap', 'abc'), { name: 'TypeError', message: /CRITICAL: kind must be one of/ });
});

test('buildChipPopoverKey / parseChipPopoverKey - Failure Path 2: empty id or non-string key throws TypeError', () => {
  assert.throws(() => buildChipPopoverKey('issues', '  '), { name: 'TypeError', message: /CRITICAL: conversationId/ });
  assert.throws(() => parseChipPopoverKey(null), { name: 'TypeError', message: /CRITICAL: key must be a string/ });
});

// ---------------------------------------------------------------------------
// Label formatting
// ---------------------------------------------------------------------------

test('formatIssueChipLabel - Happy Path: single, pair, and bounded overflow labels', () => {
  assert.equal(formatIssueChipLabel(['#12']), '#12');
  assert.equal(formatIssueChipLabel(['#12', '#13']), '#12, #13');
  assert.equal(formatIssueChipLabel(['#12', '#13', '#14', '#15']), '#12, #13 (+2)');
});

test('formatIssueChipLabel - Failure Path 1: empty or non-array input throws TypeError', () => {
  assert.throws(() => formatIssueChipLabel([]), TypeError);
  assert.throws(() => formatIssueChipLabel('#12'), TypeError);
});

test('formatIssueChipLabel - Failure Path 2: blank entries throw TypeError', () => {
  assert.throws(() => formatIssueChipLabel(['#12', ' ']), { message: /CRITICAL: every issue label/ });
});

// ---------------------------------------------------------------------------
// Entry resolution
// ---------------------------------------------------------------------------

test('resolveIssueEntries - Happy Path: enriches issues and constructs fallback GitHub URLs', () => {
  const entries = resolveIssueEntries(['#53', 'https://github.com/o/r/issues/54', '#99', 'JIRA-7'], { issues: ISSUES, repoWebUrl: 'https://github.com/o/r/' });
  assert.deepEqual(entries.map((e) => [e.number, e.state]), [[53, 'OPEN'], [54, 'CLOSED'], [99, 'UNKNOWN'], [null, 'UNKNOWN']]);
  assert.equal(entries[0].title, 'Consolidated issue chip');
  assert.equal(entries[2].url, 'https://github.com/o/r/issues/99');
  assert.equal(entries[3].label, 'JIRA-7');
});

test('resolveIssueEntries - Failure Path 1: invalid containers throw TypeError', () => {
  assert.throws(() => resolveIssueEntries('#1'), { message: /CRITICAL: issueRefs must be an Array/ });
  assert.throws(() => resolveIssueEntries(['#1'], { issues: 'bad' }), { message: /CRITICAL: options.issues/ });
});

test('resolveIssueEntries - Failure Path 2: blank refs throw TypeError', () => {
  assert.throws(() => resolveIssueEntries(['#1', '']), { message: /CRITICAL: every issue reference/ });
});

// ---------------------------------------------------------------------------
// Issue chip rendering
// ---------------------------------------------------------------------------

test('renderIssueChip - Happy Path: one consolidated chip with read-only hover popover, jump-to-Issues attributes, external links, and missing-meta placeholder', () => {
  const html = renderIssueChip('conv-1', ['#53', '#54', '#55', '#99'], { issues: ISSUES, isOpen: true });
  assert.equal((html.match(/data-git-chip-toggle=/g) || []).length, 1);
  assert.match(html, /data-git-chip-wrap="issues:conv-1"/);
  assert.match(html, /class="git-chip-wrap chip-popover-wrap chip-kind-issues is-open"/);
  assert.match(html, /data-git-chip-toggle="issues:conv-1"[^>]*data-focus-issues="53,54,55,99"/);
  assert.match(html, /<span class="chip-label">#53, #54 \(\+2\)<\/span>/);
  assert.match(html, /class="git-chip-dropdown chip-popover-dropdown" data-git-dropdown="issues:conv-1"/);
  assert.doesNotMatch(html, /role="checkbox"/);
  assert.doesNotMatch(html, /data-issue-state-set=/);
  assert.doesNotMatch(html, /chip-issue-check/);
  assert.match(html, /class="chip-issue-row is-jumpable is-open" data-issue-row="53" data-focus-issues="53"/);
  assert.match(html, /class="chip-issue-row is-jumpable is-closed" data-issue-row="54" data-focus-issues="54"/);
  assert.match(html, /href="https:\/\/github\.com\/o\/r\/issues\/55"[^>]*onclick="event\.stopPropagation\(\)"/);
  assert.match(html, /data-issue-row="99" data-focus-issues="99"[^>]*data-issue-missing-meta="true"/);
  assert.match(html, /class="chip-issue-title is-loading-title">Loading title…</);
  assert.doesNotMatch(html, /chip-issue-state/);
  assert.doesNotMatch(html, /chip-issue-action/);

  const opaqueHtml = renderIssueChip('conv-1', ['JIRA-7'], { issues: ISSUES, isOpen: true });
  assert.doesNotMatch(opaqueHtml, /data-focus-issues=/);
  assert.doesNotMatch(opaqueHtml, /is-jumpable/);

  const closedHtml = renderIssueChip('conv-1', ['#54'], { issues: ISSUES });
  assert.match(closedHtml, /git-status-chip chip-kind-issues is-closed/);
  assert.match(closedHtml, /chip-popover-dropdown hidden/);
  assert.equal(renderIssueChip('conv-1', []), '');
});

// ---------------------------------------------------------------------------
// Issue jump & highlight helpers (#129)
// ---------------------------------------------------------------------------

test('parseFocusIssueNumbers - Happy Path: parses comma-separated strings and arrays into unique positive integers', () => {
  assert.deepEqual(parseFocusIssueNumbers('126,127,126'), [126, 127]);
  assert.deepEqual(parseFocusIssueNumbers(' #10 ; 20,  30 '), [10, 20, 30]);
  assert.deepEqual(parseFocusIssueNumbers([53, '#54', 'bad', 0, -2, 53]), [53, 54]);
  assert.deepEqual(parseFocusIssueNumbers(''), []);
});

test('parseFocusIssueNumbers - Failure Path 1: null or non-string/non-array throws TypeError', () => {
  assert.throws(() => parseFocusIssueNumbers(null), { name: 'TypeError', message: /CRITICAL: raw focus issue numbers/ });
  assert.throws(() => parseFocusIssueNumbers(126), { name: 'TypeError', message: /CRITICAL: raw focus issue numbers/ });
});

test('parseFocusIssueNumbers - Failure Path 2: plain object throws TypeError', () => {
  assert.throws(() => parseFocusIssueNumbers({ issues: [126] }), { name: 'TypeError', message: /CRITICAL: raw focus issue numbers/ });
});

test('resolveIssueFocusPlan - Happy Path: expands open/completed sections and parent issues for sub-issues', () => {
  const workspaceIssues = [
    { number: 120, state: 'OPEN', subIssues: [{ number: 121, state: 'CLOSED' }] },
    { number: 126, state: 'OPEN' },
    { number: 127, state: 'CLOSED' },
    { number: 130, state: 'CLOSED', subIssues: [{ number: 131, state: 'CLOSED' }] }
  ];

  assert.deepEqual(
    resolveIssueFocusPlan([126], workspaceIssues, { openExpanded: false, completedExpanded: false }),
    { openExpanded: true, completedExpanded: false, parentIssueNumbersToExpand: [], sectionStateChanged: true }
  );

  assert.deepEqual(
    resolveIssueFocusPlan([127], workspaceIssues, { openExpanded: true, completedExpanded: false }),
    { openExpanded: true, completedExpanded: true, parentIssueNumbersToExpand: [], sectionStateChanged: true }
  );

  assert.deepEqual(
    resolveIssueFocusPlan([121], workspaceIssues, { openExpanded: false, completedExpanded: false }),
    { openExpanded: true, completedExpanded: false, parentIssueNumbersToExpand: [120], sectionStateChanged: true }
  );

  assert.deepEqual(
    resolveIssueFocusPlan([126, 131], workspaceIssues, { openExpanded: true, completedExpanded: false }),
    { openExpanded: true, completedExpanded: true, parentIssueNumbersToExpand: [130], sectionStateChanged: true }
  );

  assert.deepEqual(
    resolveIssueFocusPlan([126], workspaceIssues, { openExpanded: true, completedExpanded: false }),
    { openExpanded: true, completedExpanded: false, parentIssueNumbersToExpand: [], sectionStateChanged: false }
  );
});

test('resolveIssueFocusPlan - Failure Path 1: invalid targetNumbers or issues containers throw TypeError', () => {
  assert.throws(() => resolveIssueFocusPlan('126', ISSUES), { name: 'TypeError', message: /CRITICAL: targetNumbers must be an Array/ });
  assert.throws(() => resolveIssueFocusPlan([126], null), { name: 'TypeError', message: /CRITICAL: issues must be an Array/ });
});

test('resolveIssueFocusPlan - Failure Path 2: non-positive target numbers or invalid sectionState throw TypeError', () => {
  assert.throws(() => resolveIssueFocusPlan([0], ISSUES), { name: 'TypeError', message: /CRITICAL: every target issue number/ });
  assert.throws(() => resolveIssueFocusPlan([53], ISSUES, null), { name: 'TypeError', message: /CRITICAL: currentSectionState/ });
});

test('Issue chip jump-to-Issues wiring (#129) - Happy Path: app.js and styles.css define focusIssuesInTab and issue highlight animation', () => {
  const appSrc = readFileSync(join(process.cwd(), 'sidecars', 'solony-panel', 'ui', 'app.js'), 'utf8');
  const cssSrc = readFileSync(join(process.cwd(), 'sidecars', 'solony-panel', 'ui', 'styles.css'), 'utf8');

  assert.match(appSrc, /function focusIssuesInTab\(/);
  assert.match(appSrc, /btn\.hasAttribute\('data-focus-issues'\)/);
  assert.match(appSrc, /\.chip-issue-row\[data-focus-issues\]/);
  assert.match(appSrc, /a\.chip-issue-link/);
  assert.doesNotMatch(appSrc, /data-issue-state-set/);

  assert.match(cssSrc, /@keyframes solony-issue-focus-highlight/);
  assert.match(cssSrc, /\.issue-row\.is-highlighted,\s*\.issue-subrow\.is-highlighted/);
  assert.match(cssSrc, /\.chip-issue-row\.is-jumpable/);
});

test('renderIssueChip - Failure Path 1: loading disables actions and error surfaces as alert', () => {
  const loading = renderIssueChip('conv-1', ['#53'], { issues: ISSUES, isOpen: true, isLoading: true });
  assert.match(loading, /chip-popover-dropdown hidden/);
  assert.match(loading, /working-dots/);
  assert.match(loading, /data-git-chip-toggle="issues:conv-1" disabled/);

  const errored = renderIssueChip('conv-1', ['#53'], { issues: ISSUES, isOpen: true, errorMessage: 'gh issue close #53 failed' });
  assert.match(errored, /<div class="git-dropdown-error" role="alert">gh issue close #53 failed<\/div>/);
  assert.match(errored, /tone-error has-error/);
});

test('renderIssueChip - Failure Path 2: invalid arguments throw TypeError', () => {
  assert.throws(() => renderIssueChip('', ['#1']), { message: /CRITICAL: conversationId/ });
  assert.throws(() => renderIssueChip('c', '#1'), { message: /CRITICAL: issueRefs must be an Array/ });
  assert.throws(() => renderIssueChip('c', ['#1'], { isOpen: 'yes' }), { message: /CRITICAL: options.isOpen/ });
});

// ---------------------------------------------------------------------------
// Session card integration
// ---------------------------------------------------------------------------

test('renderSessionCard (R23) - Happy Path: footer renders consolidated issue chip without roadmap chip, open via chip keys', () => {
  const sess = { conversationId: 'conv-9', title: 'R23 work', tier: 'ATOMIC', issues: ['#53', '#54', '#55'], progress: { percent: 10 } };
  const html = renderSessionCard(sess, false, { issues: ISSUES, openGitDropdownId: 'issues:conv-9' });
  assert.equal((html.match(/chip-kind-issues/g) || []).length >= 1, true);
  assert.equal((html.match(/data-git-chip-wrap="issues:conv-9"/g) || []).length, 1);
  assert.doesNotMatch(html, /inline-pill-link/);
  assert.doesNotMatch(html, /chip-kind-roadmap/);
  assert.match(html, /chip-kind-issues is-open/);
  assert.match(html, /has-open-popover/);
  assert.equal(hasCardOpenPopover(sess, { openGitDropdownId: 'issues:conv-9' }), true);
});

test('renderSessionCard (R23) - Failure Path 1: pending chip key shows loader and suppresses open popover lift', () => {
  const sess = { conversationId: 'conv-9', title: 'R23 work', tier: 'ATOMIC', issues: ['#53'] };
  const pending = new Set(['issues:conv-9']);
  const html = renderSessionCard(sess, false, { issues: ISSUES, openGitDropdownId: 'issues:conv-9', pendingGitIds: pending });
  assert.match(html, /data-git-chip-toggle="issues:conv-9" disabled/);
  assert.equal(hasCardOpenPopover(sess, { openGitDropdownId: 'issues:conv-9', pendingGitIds: pending }), false);
  assert.equal(hasCardOpenPopover(sess, { openGitDropdownId: 'issues:other' }), false);
});

test('renderSessionCard (R23) - Failure Path 2: chip errors from gitActionErrors render inside the issue popover', () => {
  const sess = { conversationId: 'conv-9', title: 'R23 work', tier: 'ATOMIC', issues: ['#53'] };
  const errors = new Map([['issues:conv-9', { message: 'gh issue fetch failed' }]]);
  const html = renderSessionCard(sess, false, { issues: ISSUES, openGitDropdownId: 'issues:conv-9', gitActionErrors: errors });
  assert.match(html, /role="alert">gh issue fetch failed</);
});

// ---------------------------------------------------------------------------
// Core: setGitHubIssueStateAsync
// ---------------------------------------------------------------------------

test('renderIssueChip + closeGitHubIssue (#62) - Happy Path: closing an uncached issue immediately marks footer chip is-closed', async () => {
  const root = createWorkspace();
  try {
    clearGitHubIssuesCache();
    writeFileSync(join(root, '.solony', 'issues.json'), JSON.stringify([{ number: 53, title: 'Old issue', state: 'OPEN' }]));
    await refreshGitHubIssuesInBackground(root, {
      remoteInfo: { webUrl: 'https://github.com/o/r' },
      execFileFn: (_f, _a, _o, cb) => cb(null, JSON.stringify([{ number: 53, title: 'Old issue', state: 'OPEN', labels: [] }]))
    });

    closeGitHubIssue(root, { issueNumber: '#62', execFn: () => '' });
    const cachedIssues = fetchGitHubIssues(root);
    const closedEntry = cachedIssues.find((i) => i.number === 62);
    assert.ok(closedEntry);
    assert.equal(closedEntry.state, 'CLOSED');

    const chipHtml = renderIssueChip('conv-62', ['#62'], { issues: cachedIssues });
    assert.match(chipHtml, /git-status-chip chip-kind-issues is-closed/);
  } finally {
    clearGitHubIssuesCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('setGitHubIssueStateAsync - Happy Path: runs gh close/reopen and updates cache + .solony/issues.json', async () => {
  const root = createWorkspace();
  try {
    clearGitHubIssuesCache();
    writeFileSync(join(root, '.solony', 'issues.json'), JSON.stringify([{ number: 7, title: 'Seven', state: 'OPEN' }]));
    await refreshGitHubIssuesInBackground(root, {
      remoteInfo: { webUrl: 'https://github.com/o/r' },
      execFileFn: (_f, _a, _o, cb) => cb(null, JSON.stringify([{ number: 7, title: 'Seven', state: 'OPEN', labels: [] }]))
    });
    const calls = [];
    const runner = (file, args, _opts, cb) => { calls.push([file, ...args]); cb(null, '', ''); };

    const closed = await setGitHubIssueStateAsync(root, { issueNumber: '#7', state: 'closed', execFileFn: runner });
    assert.deepEqual(closed, { number: 7, state: 'CLOSED' });
    assert.equal(fetchGitHubIssues(root).find((i) => i.number === 7).state, 'CLOSED');
    assert.equal(JSON.parse(readFileSync(join(root, '.solony', 'issues.json'), 'utf8'))[0].state, 'CLOSED');

    const reopened = await setGitHubIssueStateAsync(root, { issueNumber: 7, state: 'OPEN', execFileFn: runner });
    assert.equal(reopened.state, 'OPEN');
    assert.equal(fetchGitHubIssues(root).find((i) => i.number === 7).state, 'OPEN');
    assert.deepEqual(calls, [['gh', 'issue', 'close', '7'], ['gh', 'issue', 'reopen', '7']]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('setGitHubIssueStateAsync - Failure Path 1: invalid number, state, or runner throws TypeError', async () => {
  await assert.rejects(setGitHubIssueStateAsync('', { issueNumber: 1, state: 'OPEN' }), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  await assert.rejects(setGitHubIssueStateAsync(tmpdir(), { issueNumber: 'abc', state: 'OPEN' }), { name: 'TypeError', message: /CRITICAL: params.issueNumber/ });
  await assert.rejects(setGitHubIssueStateAsync(tmpdir(), { issueNumber: 1, state: 'MERGED' }), { name: 'TypeError', message: /CRITICAL: params.state must be one of/ });
  await assert.rejects(setGitHubIssueStateAsync(tmpdir(), { issueNumber: 1, state: 'OPEN', execFileFn: 'gh' }), { name: 'TypeError', message: /CRITICAL: params.execFileFn/ });
});

test('setGitHubIssueStateAsync - Failure Path 2: gh failure rejects loudly and leaves local state untouched', async () => {
  const root = createWorkspace();
  try {
    writeFileSync(join(root, '.solony', 'issues.json'), JSON.stringify([{ number: 8, title: 'Eight', state: 'OPEN' }]));
    const failing = (_f, _a, _o, cb) => cb(new Error('exit 1'), '', 'GraphQL: Could not resolve to an issue');
    await assert.rejects(
      setGitHubIssueStateAsync(root, { issueNumber: 8, state: 'CLOSED', execFileFn: failing }),
      { message: /CRITICAL: gh issue close #8 failed: GraphQL: Could not resolve to an issue/ }
    );
    assert.equal(JSON.parse(readFileSync(join(root, '.solony', 'issues.json'), 'utf8'))[0].state, 'OPEN');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('applyFreshIssuesToState - Happy Path: updates board.issues in PROGRAM mode and workspace.issues in WORKSPACE mode', () => {
  const { applyFreshIssuesToState } = globalThis.SolonyChipPopovers;
  const fresh = [{ number: 64, title: 'Independent heights', state: 'OPEN' }];
  const programState = {
    mode: 'PROGRAM',
    workspaces: [
      { path: 'C:/repo/solony', board: { issues: [], workspace: { issues: [] } } },
      { path: 'C:/repo/other', board: { issues: [] } }
    ]
  };
  assert.equal(applyFreshIssuesToState(programState, 'C:/repo/solony', fresh), true);
  assert.deepEqual(programState.workspaces[0].board.issues, fresh);
  assert.deepEqual(programState.workspaces[0].board.workspace.issues, fresh);
  assert.deepEqual(programState.workspaces[1].board.issues, []);

  const wsState = { mode: 'WORKSPACE', workspace: { issues: [] } };
  assert.equal(applyFreshIssuesToState(wsState, null, fresh), true);
  assert.deepEqual(wsState.workspace.issues, fresh);
});

test('applyFreshIssuesToState - Failure Path 1: invalid state or freshIssues throws TypeError', () => {
  const { applyFreshIssuesToState } = globalThis.SolonyChipPopovers;
  assert.throws(() => applyFreshIssuesToState(null, null, []), { name: 'TypeError', message: /CRITICAL: state/ });
  assert.throws(() => applyFreshIssuesToState({}, null, 'not-an-array'), { name: 'TypeError', message: /CRITICAL: freshIssues/ });
});

test('applyFreshIssuesToState - Failure Path 2: invalid workspacePath throws TypeError and unknown workspace returns false', () => {
  const { applyFreshIssuesToState } = globalThis.SolonyChipPopovers;
  assert.throws(() => applyFreshIssuesToState({ mode: 'PROGRAM' }, 123, []), { name: 'TypeError', message: /CRITICAL: workspacePath/ });
  assert.equal(applyFreshIssuesToState({ mode: 'PROGRAM', workspaces: [] }, 'C:/missing', []), false);
});

test('appendWorkspaceQuery (#112) - Happy Path: joins with ? for bare paths and & for paths that already contain query params', () => {
  const { appendWorkspaceQuery } = globalThis.SolonyChipPopovers;
  assert.equal(
    appendWorkspaceQuery('/api/state', '?workspaceUri=file%3A%2F%2FC%3A%2Frepo'),
    '/api/state?workspaceUri=file%3A%2F%2FC%3A%2Frepo'
  );
  assert.equal(
    appendWorkspaceQuery('/api/github-issues?refresh=1', '?workspaceUri=file%3A%2F%2FC%3A%2Frepo'),
    '/api/github-issues?refresh=1&workspaceUri=file%3A%2F%2FC%3A%2Frepo'
  );
  assert.equal(
    appendWorkspaceQuery('/api/github-issues?refresh=1&workspacePath=C%3A%2Frepo', '?workspaceUri=file%3A%2F%2FC%3A%2Frepo'),
    '/api/github-issues?refresh=1&workspacePath=C%3A%2Frepo&workspaceUri=file%3A%2F%2FC%3A%2Frepo'
  );
  assert.equal(appendWorkspaceQuery('/api/github-issues?refresh=1&', '&workspaceUri=abc'), '/api/github-issues?refresh=1&workspaceUri=abc');
  assert.equal(appendWorkspaceQuery('/api/state', ''), '/api/state');
  assert.equal(appendWorkspaceQuery('/api/state', null), '/api/state');
});

test('appendWorkspaceQuery (#112) - Failure Path 1 & 2: invalid path or workspaceQuery throws TypeError', () => {
  const { appendWorkspaceQuery } = globalThis.SolonyChipPopovers;
  assert.throws(() => appendWorkspaceQuery('', '?workspaceUri=a'), { name: 'TypeError', message: /CRITICAL: path/ });
  assert.throws(() => appendWorkspaceQuery(null, '?workspaceUri=a'), { name: 'TypeError', message: /CRITICAL: path/ });
  assert.throws(() => appendWorkspaceQuery('/api/state', 123), { name: 'TypeError', message: /CRITICAL: workspaceQuery/ });
  assert.throws(() => appendWorkspaceQuery('/api/state', {}), { name: 'TypeError', message: /CRITICAL: workspaceQuery/ });
});

test('applyFreshIssuesToState (#112) - Happy Path: preserves existing session enrichment and updates state transitions without flicker', () => {
  const { applyFreshIssuesToState } = globalThis.SolonyChipPopovers;
  const wsState = {
    mode: 'WORKSPACE',
    workspace: {
      issues: [
        {
          number: 112,
          title: 'Old title',
          state: 'OPEN',
          activeAtomicProjects: [{ conversationId: 'conv-1', title: 'Worker 1', isWorking: true }],
          linkedCount: 1,
          isWorking: true,
          effectiveStatus: 'IN_PROGRESS',
          progress: { percent: 45, source: 'DERIVED' },
          subIssues: [
            {
              number: 113,
              title: 'Subtask',
              state: 'OPEN',
              activeAtomicProjects: [{ conversationId: 'conv-2', title: 'Subworker', isWorking: false }],
              linkedCount: 1,
              isWorking: false,
              effectiveStatus: 'IN_PROGRESS',
              progress: { percent: 50, source: 'DERIVED' }
            }
          ]
        },
        {
          number: 114,
          title: 'Closing soon',
          state: 'OPEN',
          activeAtomicProjects: [],
          linkedCount: 0,
          isWorking: false,
          effectiveStatus: 'OPEN',
          progress: { percent: 0, source: 'DERIVED' }
        }
      ]
    }
  };

  const freshFromApi = [
    {
      number: 112,
      title: 'Updated title',
      state: 'OPEN',
      subIssues: [{ number: 113, title: 'Subtask', state: 'CLOSED' }]
    },
    { number: 114, title: 'Closing soon', state: 'CLOSED' },
    { number: 115, title: 'Brand new issue', state: 'OPEN' }
  ];

  assert.equal(applyFreshIssuesToState(wsState, null, freshFromApi), true);
  assert.equal(wsState.workspace.issues.length, 3);
  const iss112 = wsState.workspace.issues.find((i) => i.number === 112);
  assert.equal(iss112.title, 'Updated title');
  assert.equal(iss112.linkedCount, 1);
  assert.equal(iss112.isWorking, true);
  assert.equal(iss112.effectiveStatus, 'IN_PROGRESS');
  assert.equal('linkedRoadmapIds' in iss112, false);
  assert.deepEqual(iss112.progress, { percent: 45, source: 'DERIVED' });
  assert.equal(iss112.subIssues[0].effectiveStatus, 'CLOSED');
  assert.deepEqual(iss112.subIssues[0].progress, { percent: 100, source: 'DERIVED' });

  const iss114 = wsState.workspace.issues.find((i) => i.number === 114);
  assert.equal(iss114.effectiveStatus, 'CLOSED');
  assert.deepEqual(iss114.progress, { percent: 100, source: 'DERIVED' });

  const iss115 = wsState.workspace.issues.find((i) => i.number === 115);
  assert.equal(iss115.title, 'Brand new issue');
});

test('renderIssueChip (#155) - suppresses redundant native title tooltip on hover-popover button while preserving aria-label', () => {
  const { renderIssueChip } = globalThis.SolonyChipPopovers;
  const closedChip = renderIssueChip('conv-155', ['#53'], { issues: ISSUES, isOpen: false });
  assert.doesNotMatch(closedChip, /<button[^>]*data-git-chip-toggle="issues:conv-155"[^>]*title=/);
  assert.match(closedChip, /<button[^>]*data-git-chip-toggle="issues:conv-155"[^>]*aria-label="Issue #53: Consolidated issue chip/);

  const openChip = renderIssueChip('conv-155', ['#53'], { issues: ISSUES, isOpen: true });
  assert.doesNotMatch(openChip, /<button[^>]*data-git-chip-toggle="issues:conv-155"[^>]*title=/);

  const loadingChip = renderIssueChip('conv-155', ['#53'], { issues: ISSUES, isLoading: true });
  assert.match(loadingChip, /<button[^>]*data-git-chip-toggle="issues:conv-155"[^>]*disabled[^>]*title="/);
});
