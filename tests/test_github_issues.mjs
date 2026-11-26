import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_CLOSED_ISSUES_LIMIT,
  DEFAULT_ISSUES_PAGE_SIZE,
  DEFAULT_OPEN_ISSUES_LIMIT,
  GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY,
  GH_GRAPHQL_ISSUES_QUERY,
  GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY,
  GITHUB_ISSUE_STATE_REASONS,
  MAX_ISSUES_PAGE_SIZE,
  assembleIssueHierarchy,
  categorizeIssue,
  compareClosedIssuesDesc,
  getIssuePriorityRank,
  getIssueCreatedBucket,
  parseIssueClosedAtMs,
  sortIssuesByGroupAndOrder,
  clearGitHubIssuesCache,
  closeGitHubIssue,
  closeGitHubIssueAsync,
  computeIssuesVersion,
  refreshGitHubIssuesInBackground,
  extractIssueReferences,
  fetchGitHubIssues,
  fetchMoreGitHubIssuesAsync,
  getGitHubIssuesMeta,
  getGitHubIssuesVersion,
  getRepoRemoteInfo,
  hasCachedGitHubIssues,
  isGitHubRateLimitError,
  normalizeIssueStateReason,
  normalizeSessionIssues,
  paginateGitHubIssues,
  parseGitHubIssuesGraphQlPage,
  parseGitHubIssuesPayload,
  parseGitHubRemote,
  parseHttpHeadersAndBody,
  parseIssueSearchQuery,
  buildGitHubSearchQuery,
  filterIssuesBySearchQuery,
  parseGitHubSearchIssuesResponse,
  invalidateGitHubIssuesSearchCache,
  searchGitHubIssuesAsync,
  enrichIssuesWithSessions,
  setGitHubIssueStateAsync
} from '../src/core/github-issues.mjs';
import { buildWorkspaceIssuesSummary, getWorkspaceBoardState } from '../src/core/portfolio-aggregator.mjs';
import { initWorkspace } from '../src/core/initializers.mjs';

function createTempDir(prefix = 'solony-test-issues-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

test('parseGitHubRemote - Happy Path: parses SSH and HTTPS remote URLs', () => {
  const ssh = parseGitHubRemote('git@github.com:axiomfab/solony.git');
  assert.equal(ssh.owner, 'axiomfab');
  assert.equal(ssh.repo, 'solony');
  assert.equal(ssh.webUrl, 'https://github.com/axiomfab/solony');

  const https = parseGitHubRemote('https://github.com/owner-org/sample-app');
  assert.equal(https.owner, 'owner-org');
  assert.equal(https.repo, 'sample-app');
  assert.equal(https.webUrl, 'https://github.com/owner-org/sample-app');
});

test('parseGitHubRemote - Failure Path 1: non-string or empty input throws TypeError', () => {
  assert.throws(() => parseGitHubRemote(null), TypeError);
  assert.throws(() => parseGitHubRemote(''), TypeError);
  assert.throws(() => parseGitHubRemote('   '), TypeError);
});

test('parseGitHubRemote - Failure Path 2: invalid or non-github remote URL throws Error', () => {
  assert.throws(() => parseGitHubRemote('https://gitlab.com/user/project.git'), /Invalid or unsupported/);
  assert.throws(() => parseGitHubRemote('not-a-url'), /Invalid or unsupported/);
});

test('getRepoRemoteInfo - Happy Path: resolves git remote info from real git worktree', () => {
  const currentRoot = process.cwd();
  const info = getRepoRemoteInfo(currentRoot);
  assert.ok(info.owner);
  assert.ok(info.repo);
  assert.equal(info.host, 'github.com');
});

test('getRepoRemoteInfo - Failure Path 1: non-string or empty canonicalRoot throws TypeError', () => {
  assert.throws(() => getRepoRemoteInfo(null), TypeError);
  assert.throws(() => getRepoRemoteInfo(123), TypeError);
  assert.throws(() => getRepoRemoteInfo(''), TypeError);
});

test('getRepoRemoteInfo - Failure Path 2: non-existent directory throws Error', () => {
  assert.throws(() => getRepoRemoteInfo('C:/non-existent-directory-solony-12345'), /does not exist/);
});

test('extractIssueReferences - Happy Path: extracts #123, GH-123, issue-123 and URLs', () => {
  const text = 'Fix crash (#42) and link GH-99 along with issue-101 and https://github.com/org/repo/issues/105.';
  const issues = extractIssueReferences(text);
  assert.deepEqual(issues, [42, 99, 101, 105]);
});

test('extractIssueReferences - Failure Path 1: non-string throws TypeError', () => {
  assert.throws(() => extractIssueReferences(null), TypeError);
  assert.throws(() => extractIssueReferences(42), TypeError);
});

test('extractIssueReferences - Failure Path 2: text with no issue tags returns empty array', () => {
  assert.deepEqual(extractIssueReferences(''), []);
  assert.deepEqual(extractIssueReferences('Routine refactoring without any ticket references.'), []);
});

test('categorizeIssue - Happy Path: categorizes bugs, features, and tasks accurately', () => {
  const bugIssue = categorizeIssue({
    number: 12,
    title: 'Null pointer exception on session start',
    labels: ['bug', 'high-priority'],
    state: 'OPEN',
    url: 'https://github.com/owner/repo/issues/12'
  });
  assert.equal(bugIssue.type, 'bug');
  assert.equal(bugIssue.state, 'OPEN');

  const featIssue = categorizeIssue({
    number: 15,
    title: '[Feature] Dark mode palette selector',
    labels: ['enhancement'],
    state: 'CLOSED',
    url: 'https://github.com/owner/repo/issues/15'
  });
  assert.equal(featIssue.type, 'feature');
  assert.equal(featIssue.state, 'CLOSED');

  const taskIssue = categorizeIssue({
    number: 18,
    title: 'Clean up unused dependencies',
    labels: ['chore'],
    state: 'open'
  });
  assert.equal(taskIssue.type, 'task');
  assert.equal(taskIssue.state, 'OPEN');

  const labelPrecedence = categorizeIssue({
    number: 19,
    title: 'Add error boundary feature',
    labels: ['enhancement'],
    state: 'OPEN'
  });
  assert.equal(labelPrecedence.type, 'feature');
});

test('categorizeIssue - Failure Path 1: null or non-object throws TypeError', () => {
  assert.throws(() => categorizeIssue(null), TypeError);
  assert.throws(() => categorizeIssue('not-an-issue'), TypeError);
  assert.throws(() => categorizeIssue([]), TypeError);
});

test('categorizeIssue - Failure Path 2: missing or invalid number throws TypeError', () => {
  assert.throws(() => categorizeIssue({ title: 'No number' }), TypeError);
  assert.throws(() => categorizeIssue({ number: -5 }), TypeError);
  assert.throws(() => categorizeIssue({ number: 3.14 }), TypeError);
  assert.throws(() => categorizeIssue({ number: '42abc' }), TypeError);
  assert.throws(() => categorizeIssue({ number: 'abc' }), TypeError);
});

test('fetchGitHubIssues - Happy Path: reads mock gh CLI and merges local issues.json', () => {
  const tmp = createTempDir();
  try {
    const solonyDir = join(tmp, '.solony');
    mkdirSync(solonyDir, { recursive: true });

    const localIssues = [
      { number: 42, title: 'Crash on startup', labels: ['bug'], state: 'OPEN' },
      { number: 55, title: 'Roadmap filters', labels: ['feature'], state: 'CLOSED' }
    ];
    writeFileSync(join(solonyDir, 'issues.json'), JSON.stringify(localIssues), 'utf8');

    const mockExec = () => JSON.stringify([
      { number: 10, title: 'Live issue from gh CLI', labels: ['enhancement'], state: 'OPEN', url: 'https://github.com/owner/repo/issues/10' }
    ]);

    const issues = fetchGitHubIssues(tmp, { execFn: mockExec });
    assert.equal(issues.length, 3);
    assert.equal(issues[0].number, 10);
    assert.equal(issues[0].type, 'feature');
    assert.equal(issues[1].number, 42);
    assert.equal(issues[1].type, 'bug');
    assert.equal(issues[2].number, 55);
    assert.equal(issues[2].state, 'CLOSED');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('fetchGitHubIssues - Failure Path 1: invalid canonicalRoot throws TypeError', () => {
  assert.throws(() => fetchGitHubIssues(null), TypeError);
  assert.throws(() => fetchGitHubIssues(''), TypeError);
});

test('fetchGitHubIssues - Failure Path 2: non-existent directory throws Error', () => {
  assert.throws(() => fetchGitHubIssues('C:/non-existent-directory-solony-xyz'), /does not exist/);
});

const fakeGh = (payload) => (_file, _args, _opts, cb) => setImmediate(() => cb(null, JSON.stringify(payload)));
const ghIssue = (number) => ({ number, title: `[Bug] issue ${number}`, state: 'OPEN', labels: [], url: `https://github.com/o/r/issues/${number}` });

test('fetchGitHubIssues (R8.2) - Happy Path: stale cache is served immediately while gh refreshes in the background', async () => {
  const dir = createTempDir('solony-swr-');
  const remoteInfo = { host: 'github.com', owner: 'o', repo: 'r', webUrl: 'https://github.com/o/r' };
  clearGitHubIssuesCache();
  try {
    await refreshGitHubIssuesInBackground(dir, { remoteInfo, execFileFn: fakeGh([ghIssue(1)]) });
    assert.deepEqual(fetchGitHubIssues(dir, { remoteInfo }).map((i) => i.number), [1]);

    // Stale: returns the cached list synchronously and kicks off a non-blocking refresh
    const stale = fetchGitHubIssues(dir, { remoteInfo, nowMs: Date.now() + 61_000, refreshExecFileFn: fakeGh([ghIssue(1), ghIssue(2)]) });
    assert.deepEqual(stale.map((i) => i.number), [1]);
    await refreshGitHubIssuesInBackground(dir, { remoteInfo }); // joins the in-flight refresh
    assert.deepEqual(fetchGitHubIssues(dir, { remoteInfo }).map((i) => i.number), [1, 2]);

    // gh failure (offline) keeps the previous list instead of wiping it
    const kept = await refreshGitHubIssuesInBackground(dir, { remoteInfo, execFileFn: (_f, _a, _o, cb) => cb(new Error('offline')) });
    assert.deepEqual(kept.map((i) => i.number), [1, 2]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('refreshGitHubIssuesInBackground - Failure Path 1: invalid canonicalRoot or execFileFn throws TypeError', () => {
  assert.throws(() => refreshGitHubIssuesInBackground(''), { name: 'TypeError', message: /CRITICAL: canonicalRoot must be a non-empty string\./ });
  assert.throws(() => refreshGitHubIssuesInBackground('C:/tmp', { execFileFn: 'gh' }), { name: 'TypeError', message: /CRITICAL: options\.execFileFn must be a function when provided\./ });
});

test('refreshGitHubIssuesInBackground & fetchGitHubIssues - Failure Path 2: missing root throws Error, invalid nowMs throws TypeError', () => {
  assert.throws(() => refreshGitHubIssuesInBackground('C:/non_existent_solony_swr_999'), { name: 'Error', message: /CRITICAL: canonicalRoot does not exist/ });
  const dir = createTempDir('solony-swr-bad-');
  try {
    assert.throws(() => fetchGitHubIssues(dir, { nowMs: 'soon' }), { name: 'TypeError', message: /CRITICAL: options\.nowMs must be a finite number when provided\./ });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getRepoRemoteInfo (R8.2) - negative results are cached so remote-less repos do not spawn git every poll', () => {
  const dir = createTempDir('solony-noremote-');
  clearGitHubIssuesCache();
  try {
    execFileSync('git', ['init'], { cwd: dir, stdio: 'ignore' });
    let firstError = null;
    try { getRepoRemoteInfo(dir); } catch (err) { firstError = err; }
    assert.match(String(firstError?.message), /CRITICAL: (No remote\.origin\.url configured|Failed to retrieve git remote\.origin\.url)/);
    let secondError = null;
    try { getRepoRemoteInfo(dir); } catch (err) { secondError = err; }
    assert.equal(secondError, firstError, 'second lookup must be served from the negative cache');
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('closeGitHubIssue (R12 / #11) - Happy Path: executes gh issue close with optional comment and updates issues.json', async () => {
  const { readFileSync } = await import('node:fs');
  const dir = createTempDir('solony-close-issue-');
  clearGitHubIssuesCache();
  try {
    const solonyDir = join(dir, '.solony');
    mkdirSync(solonyDir, { recursive: true });
    writeFileSync(
      join(solonyDir, 'issues.json'),
      JSON.stringify([
        { number: 11, title: '[Feature] Archive worker session', state: 'OPEN', labels: ['enhancement'] }
      ]),
      'utf8'
    );

    const capturedCalls = [];
    const res = closeGitHubIssue(dir, {
      issueNumber: '#11',
      comment: 'Completed and verified in R12.',
      execFn: (cmd, args) => {
        capturedCalls.push({ cmd, args });
        return '';
      }
    });

    assert.equal(res.number, 11);
    assert.equal(res.state, 'CLOSED');
    assert.equal(res.ghClosed, true);
    assert.equal(capturedCalls.length, 1);
    assert.equal(capturedCalls[0].cmd, 'gh');
    assert.deepEqual(capturedCalls[0].args, ['issue', 'close', '11', '--comment', 'Completed and verified in R12.']);

    const updatedLocal = JSON.parse(readFileSync(join(solonyDir, 'issues.json'), 'utf8'));
    assert.equal(updatedLocal[0].state, 'CLOSED');
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('closeGitHubIssue (#62) - Happy Path: upserts uncached issue into issuesCache and issues.json', async () => {
  const { readFileSync } = await import('node:fs');
  const dir = createTempDir('solony-close-uncached-');
  clearGitHubIssuesCache();
  try {
    const solonyDir = join(dir, '.solony');
    mkdirSync(solonyDir, { recursive: true });
    writeFileSync(
      join(solonyDir, 'issues.json'),
      JSON.stringify([{ number: 11, title: 'Existing issue', state: 'OPEN' }]),
      'utf8'
    );
    // Populate issuesCache without #62
    fetchGitHubIssues(dir, { execFn: () => JSON.stringify([{ number: 11, title: 'Existing issue', state: 'OPEN', labels: [] }]) });
    // Now warm cache via normal path so issuesCache is populated
    const { refreshGitHubIssuesInBackground } = await import('../src/core/github-issues.mjs');
    await refreshGitHubIssuesInBackground(dir, {
      execFileFn: (_f, _a, _o, cb) => cb(null, JSON.stringify([{ number: 11, title: 'Existing issue', state: 'OPEN', labels: [] }]))
    });

    closeGitHubIssue(dir, { issueNumber: 62, execFn: () => '' });

    const cachedList = fetchGitHubIssues(dir);
    const upserted = cachedList.find((i) => i.number === 62);
    assert.ok(upserted);
    assert.equal(upserted.state, 'CLOSED');

    const localList = JSON.parse(readFileSync(join(solonyDir, 'issues.json'), 'utf8'));
    const upsertedLocal = localList.find((i) => i.number === 62);
    assert.ok(upsertedLocal);
    assert.equal(upsertedLocal.state, 'CLOSED');
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('closeGitHubIssue (R12 / #11) - Failure Path 1 & 2: invalid arguments throw TypeError and missing root throws Error', () => {
  assert.throws(() => closeGitHubIssue('', { issueNumber: 11 }), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => closeGitHubIssue('C:/tmp', null), {
    name: 'TypeError',
    message: /CRITICAL: params must be a non-null plain object\./
  });
  assert.throws(() => closeGitHubIssue('C:/tmp', { issueNumber: 'invalid' }), {
    name: 'TypeError',
    message: /CRITICAL: params\.issueNumber must be a positive integer\./
  });
  assert.throws(() => closeGitHubIssue('C:/non_existent_solony_close_issue_999', { issueNumber: 11 }), {
    name: 'Error',
    message: /CRITICAL: canonicalRoot does not exist/
  });
});

test('normalizeSessionIssues (R13) - Happy Path: normalizes strings, arrays, numbers, URLs, and brackets into sorted #N list', () => {
  assert.deepEqual(normalizeSessionIssues(null), []);
  assert.deepEqual(normalizeSessionIssues(undefined), []);
  assert.deepEqual(normalizeSessionIssues('   '), []);
  assert.deepEqual(normalizeSessionIssues(39), ['#39']);
  assert.deepEqual(normalizeSessionIssues('#35, #33, 34, #33'), ['#33', '#34', '#35']);
  assert.deepEqual(normalizeSessionIssues('[#36][GH-33][issue-34]'), ['#33', '#34', '#36']);
  assert.deepEqual(
    normalizeSessionIssues(['https://github.com/lukas/solony/issues/39', 12, 'GH-15']),
    ['#12', '#15', '#39']
  );
});

test('normalizeSessionIssues (R13) - Failure Path 1 & 2: invalid container/element types and unparseable strings throw', () => {
  assert.throws(() => normalizeSessionIssues({}), {
    name: 'TypeError',
    message: /CRITICAL: issues must be a string, positive integer, Array, or null\./
  });
  assert.throws(() => normalizeSessionIssues(['#33', null]), {
    name: 'TypeError',
    message: /CRITICAL: Issue list element at index 1 must be a string or positive integer\./
  });
  assert.throws(() => normalizeSessionIssues(0), {
    name: 'RangeError',
    message: /CRITICAL: Issue number must be a positive integer/
  });
  assert.throws(() => normalizeSessionIssues('#12, not-an-issue'), {
    name: 'Error',
    message: /CRITICAL: Invalid GitHub issue reference 'not-an-issue'/
  });
  assert.throws(() => normalizeSessionIssues(['#12', '']), {
    name: 'Error',
    message: /CRITICAL: Issue list element at index 1 must not be empty\./
  });
});

test('fetchGitHubIssues nonBlocking (R33 / #66) - Happy Path: cold cache serves .solony/issues.json immediately and hydrates gh in the background', async () => {
  clearGitHubIssuesCache();
  const root = createTempDir('solony-r33-issues-');
  try {
    mkdirSync(join(root, '.solony'), { recursive: true });
    writeFileSync(join(root, '.solony', 'issues.json'), JSON.stringify([{ number: 66, title: 'Local cached issue', state: 'OPEN' }]));
    let ghCallback = null;
    let ghCallCount = 0;
    const deferredGh = (_file, args, _opts, cb) => {
      ghCallCount += 1;
      if (ghCallCount === 1) {
        ghCallback = cb;
      } else {
        // Subsequent split closed-state fallback resolves immediately with no closed issues
        setImmediate(() => cb(null, JSON.stringify([])));
      }
    };

    assert.equal(hasCachedGitHubIssues(root), false);
    const cold = fetchGitHubIssues(root, { nonBlocking: true, refreshExecFileFn: deferredGh });
    assert.deepEqual(cold.map((i) => i.number), [66], 'returns the local snapshot without waiting on gh');
    assert.equal(typeof ghCallback, 'function', 'gh refresh was started asynchronously');
    assert.equal(hasCachedGitHubIssues(root), false);

    const inflight = refreshGitHubIssuesInBackground(root);
    ghCallback(null, JSON.stringify([{ number: 66, title: 'Live issue', state: 'OPEN' }, { number: 67, title: 'New issue', state: 'OPEN' }]));
    await inflight;
    assert.equal(hasCachedGitHubIssues(root), true);
    assert.deepEqual(fetchGitHubIssues(root, { nonBlocking: true }).map((i) => i.number), [66, 67]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(root, { recursive: true, force: true });
  }
});

test('fetchGitHubIssues nonBlocking & hasCachedGitHubIssues (R33 / #66) - Failure Paths 1 & 2: invalid option and root types throw TypeError', () => {
  const root = createTempDir('solony-r33-issues-fail-');
  try {
    assert.throws(() => fetchGitHubIssues(root, { nonBlocking: 'yes' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.nonBlocking must be a boolean/
    });
    assert.throws(() => hasCachedGitHubIssues(''), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
    assert.throws(() => hasCachedGitHubIssues(42), { name: 'TypeError' });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('parseGitHubIssuesPayload (#110) - Happy Path: parses GraphQL sub-issue nodes, gh issue list arrays, and rejects GraphQL error payloads', () => {
  const gqlPayload = JSON.stringify({
    data: {
      repository: {
        issues: {
          nodes: [
            {
              number: 100,
              title: 'Parent Epic',
              state: 'OPEN',
              url: 'https://github.com/axiomfab/solony/issues/100',
              labels: { nodes: [{ name: 'enhancement' }] },
              parent: null,
              subIssues: {
                nodes: [
                  {
                    number: 101,
                    title: 'Child Task',
                    state: 'CLOSED',
                    url: 'https://github.com/axiomfab/solony/issues/101',
                    labels: { nodes: [{ name: 'bug' }] },
                    parent: { number: 100 },
                    subIssuesSummary: { total: 0, completed: 0 }
                  }
                ]
              },
              subIssuesSummary: { total: 1, completed: 1 }
            }
          ]
        }
      }
    }
  });
  const parsedGql = parseGitHubIssuesPayload(gqlPayload);
  assert.equal(parsedGql.length, 1);
  assert.equal(parsedGql[0].number, 100);
  assert.deepEqual(parsedGql[0].labels, [{ name: 'enhancement' }]);
  assert.equal(parsedGql[0].subIssues[0].number, 101);
  assert.equal(parsedGql[0].subIssues[0].parentIssueNumber, 100);

  const listPayload = JSON.stringify([{ number: 5, title: 'Flat issue', state: 'OPEN', labels: [] }]);
  assert.equal(parseGitHubIssuesPayload(listPayload).length, 1);

  const gqlError = JSON.stringify({ data: { repository: null }, errors: [{ message: 'Field subIssues does not exist' }] });
  assert.equal(parseGitHubIssuesPayload(gqlError), null);
});

test('parseGitHubIssuesPayload (#110) - Failure Paths 1 & 2: non-string throws TypeError and empty/malformed returns null', () => {
  assert.throws(() => parseGitHubIssuesPayload(null), { name: 'TypeError', message: /CRITICAL: rawOut must be a string\./ });
  assert.throws(() => parseGitHubIssuesPayload(123), { name: 'TypeError', message: /CRITICAL: rawOut must be a string\./ });
  assert.equal(parseGitHubIssuesPayload(''), null);
  assert.equal(parseGitHubIssuesPayload('{not-json'), null);
});

test('assembleIssueHierarchy (#110) - Happy Path: builds multi-level subIssues tree, links parentIssueNumber, and guards against cycles', () => {
  const assembled = assembleIssueHierarchy([
    { number: 10, title: 'Parent', state: 'OPEN', labels: ['enhancement'] },
    { number: 11, title: 'Child A', state: 'CLOSED', parentIssueNumber: 10, labels: [] },
    { number: 12, title: 'Child B', state: 'OPEN', parentIssueNumber: 10, labels: ['bug'] },
    { number: 13, title: 'Grandchild', state: 'OPEN', parentIssueNumber: 12, labels: [] }
  ]);

  const parent = assembled.find((i) => i.number === 10);
  assert.equal(parent.subIssues.length, 2);
  assert.deepEqual(parent.subIssues.map((s) => s.number), [11, 12]);
  assert.deepEqual(parent.subIssuesSummary, { total: 2, completed: 1, percent: 50 });

  const childB = parent.subIssues.find((s) => s.number === 12);
  assert.equal(childB.parentIssueNumber, 10);
  assert.equal(childB.subIssues.length, 1);
  assert.equal(childB.subIssues[0].number, 13);
  assert.equal(childB.subIssues[0].parentIssueNumber, 12);

  // Cycle guard: 20 -> 21 -> 20 must terminate cleanly
  const cyclic = assembleIssueHierarchy([
    { number: 20, title: 'Cycle A', state: 'OPEN', parentIssueNumber: 21 },
    { number: 21, title: 'Cycle B', state: 'OPEN', parentIssueNumber: 20 }
  ]);
  assert.equal(cyclic.length, 2);
});

test('assembleIssueHierarchy (#110) - Failure Paths 1 & 2: non-array or invalid issue entries throw TypeError', () => {
  assert.throws(() => assembleIssueHierarchy(null), { name: 'TypeError', message: /CRITICAL: issues must be an Array\./ });
  assert.throws(() => assembleIssueHierarchy([null]), { name: 'TypeError', message: /CRITICAL: issues\[0\] must be a non-null plain object\./ });
  assert.throws(() => assembleIssueHierarchy([{ title: 'Missing number' }]), { name: 'TypeError', message: /CRITICAL: issue must have a positive integer number\./ });
});

test('fetchGitHubIssues & refreshGitHubIssuesInBackground (#110) - Happy Path: fetches GraphQL sub-issues, caches to .solony/issues.json, and falls back to gh issue list on GraphQL failure', async () => {
  const { readFileSync } = await import('node:fs');
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-subissues-fetch-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    const calls = [];
    const gqlResponse = {
      data: {
        repository: {
          issues: {
            nodes: [
              {
                number: 100,
                title: 'Parent Epic',
                state: 'OPEN',
                url: 'https://github.com/axiomfab/solony/issues/100',
                labels: { nodes: [{ name: 'enhancement' }] },
                parent: null,
                subIssues: {
                  nodes: [
                    {
                      number: 101,
                      title: 'Sub-task 1',
                      state: 'CLOSED',
                      url: 'https://github.com/axiomfab/solony/issues/101',
                      labels: { nodes: [] },
                      parent: { number: 100 },
                      subIssuesSummary: { total: 0, completed: 0 }
                    }
                  ]
                },
                subIssuesSummary: { total: 1, completed: 1 }
              },
              {
                number: 101,
                title: 'Sub-task 1',
                state: 'CLOSED',
                url: 'https://github.com/axiomfab/solony/issues/101',
                labels: { nodes: [] },
                parent: { number: 100 },
                subIssues: { nodes: [] },
                subIssuesSummary: { total: 0, completed: 0 }
              }
            ]
          }
        }
      }
    };

    const issues = fetchGitHubIssues(dir, {
      remoteInfo,
      execFn: (_cmd, args) => {
        calls.push(args[0]);
        if (args[0] === 'api') return JSON.stringify(gqlResponse);
        throw new Error('unexpected fallback');
      }
    });

    assert.deepEqual(calls, ['api']);
    const parent = issues.find((i) => i.number === 100);
    const child = issues.find((i) => i.number === 101);
    assert.equal(parent.subIssues.length, 1);
    assert.equal(parent.subIssues[0].number, 101);
    assert.deepEqual(parent.subIssuesSummary, { total: 1, completed: 1, percent: 100 });
    assert.equal(child.parentIssueNumber, 100);

    // Persisted to .solony/issues.json
    const persisted = JSON.parse(readFileSync(join(dir, '.solony', 'issues.json'), 'utf8'));
    assert.equal(persisted.find((i) => i.number === 100).subIssues.length, 1);

    // Graceful fallback when GraphQL fails in background refresh
    clearGitHubIssuesCache();
    const fallbackCalls = [];
    const bgResult = await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        fallbackCalls.push(args[0]);
        if (args[0] === 'api') {
          cb(new Error('GraphQL subIssues unsupported'));
          return;
        }
        cb(null, JSON.stringify([{ number: 200, title: 'Fallback issue', state: 'OPEN', labels: [] }]));
      }
    });
    assert.deepEqual(fallbackCalls, ['api', 'issue', 'issue']);
    assert.equal(bgResult.some((i) => i.number === 200), true);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('GH_GRAPHQL_ISSUES_QUERY (#121) - omits nested subIssues(first: 100) and assembles hierarchy purely from parent.number', () => {
  assert.equal(/\bsubIssues\s*\(/.test(GH_GRAPHQL_ISSUES_QUERY), false, 'must not nest subIssues(first: ...)');
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /parent\s*\{\s*number\s*\}/);
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /subIssuesSummary\s*\{\s*total\s+completed\s*\}/);

  clearGitHubIssuesCache();
  const dir = createTempDir('solony-gql-lean-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    const leanGqlResponse = {
      data: {
        repository: {
          issues: {
            nodes: [
              {
                number: 10,
                title: 'Parent Epic',
                state: 'OPEN',
                url: 'https://github.com/axiomfab/solony/issues/10',
                labels: { nodes: [{ name: 'enhancement' }] },
                parent: null,
                subIssuesSummary: { total: 2, completed: 1 }
              },
              {
                number: 11,
                title: 'Child Done',
                state: 'CLOSED',
                url: 'https://github.com/axiomfab/solony/issues/11',
                labels: { nodes: [] },
                parent: { number: 10 },
                subIssuesSummary: { total: 0, completed: 0 }
              },
              {
                number: 12,
                title: 'Child Open',
                state: 'OPEN',
                url: 'https://github.com/axiomfab/solony/issues/12',
                labels: { nodes: [{ name: 'bug' }] },
                parent: { number: 10 },
                subIssuesSummary: { total: 0, completed: 0 }
              }
            ]
          }
        }
      }
    };

    const issues = fetchGitHubIssues(dir, {
      remoteInfo,
      execFn: () => JSON.stringify(leanGqlResponse)
    });
    const parent = issues.find((i) => i.number === 10);
    assert.deepEqual(parent.subIssues.map((s) => s.number), [11, 12]);
    assert.deepEqual(parent.subIssuesSummary, { total: 2, completed: 1, percent: 50 });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('isGitHubRateLimitError (#121) - Happy Path & Failure Paths', () => {
  // Happy Path: detects GraphQL RATE_LIMITED, HTTP 403/429, and secondary rate limits
  assert.equal(isGitHubRateLimitError(new Error('gh: API rate limit already exceeded for user ID 123')), true);
  assert.equal(isGitHubRateLimitError(null, JSON.stringify({ errors: [{ type: 'RATE_LIMITED', message: 'API rate limit exceeded' }] })), true);
  assert.equal(isGitHubRateLimitError(null, '', 'HTTP 429: Too Many Requests'), true);
  assert.equal(isGitHubRateLimitError({ stderr: Buffer.from('You have exceeded a secondary rate limit') }), true);

  // Failure Path 1: invalid argument types throw TypeError with CRITICAL prefix
  assert.throws(() => isGitHubRateLimitError(123), { name: 'TypeError', message: /CRITICAL: err must be/ });
  assert.throws(() => isGitHubRateLimitError([]), { name: 'TypeError', message: /CRITICAL: err must be/ });
  assert.throws(() => isGitHubRateLimitError(null, 42), { name: 'TypeError', message: /CRITICAL: stdout must be a string/ });
  assert.throws(() => isGitHubRateLimitError(null, '', false), { name: 'TypeError', message: /CRITICAL: stderr must be a string/ });

  // Failure Path 2: non-rate-limit errors and empty inputs return false
  assert.equal(isGitHubRateLimitError(new Error('Field parent does not exist')), false);
  assert.equal(isGitHubRateLimitError(null, '', ''), false);
});

test('parseHttpHeadersAndBody (#121) - Happy Path & Failure Paths', () => {
  // Happy Path: parses 304 Not Modified and 200 OK with Etag + JSON body
  const notMod = parseHttpHeadersAndBody('HTTP/2.0 304 Not Modified\r\nEtag: W/"abc123"\r\nX-Ratelimit-Remaining: 4999\r\n\r\n');
  assert.equal(notMod.status, 304);
  assert.equal(notMod.etag, 'W/"abc123"');
  assert.equal(notMod.body, '');

  const okResp = parseHttpHeadersAndBody('HTTP/2.0 200 OK\nEtag: "xyz789"\nContent-Type: application/json\n\n[{"number":1}]');
  assert.equal(okResp.status, 200);
  assert.equal(okResp.etag, '"xyz789"');
  assert.equal(okResp.body, '[{"number":1}]');

  // Failure Path 1: non-string input throws TypeError
  assert.throws(() => parseHttpHeadersAndBody(null), { name: 'TypeError', message: /CRITICAL: rawOut must be a string\./ });
  assert.throws(() => parseHttpHeadersAndBody({}), { name: 'TypeError', message: /CRITICAL: rawOut must be a string\./ });

  // Failure Path 2: raw JSON without HTTP status line returns status null and original body
  const rawJson = '[{"number":1}]';
  const plain = parseHttpHeadersAndBody(rawJson);
  assert.equal(plain.status, null);
  assert.equal(plain.etag, null);
  assert.equal(plain.body, rawJson);
});

test('Rate-limit backoff (#121) - does not fall back to gh issue list on rate limit, preserves cache, and skips gh during backoff', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-ratelimit-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    // Seed cache with issue #1
    await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        if (args[0] === 'api' && args[1] === 'graphql') {
          cb(null, JSON.stringify({
            data: { repository: { issues: { nodes: [{ number: 1, title: 'Cached', state: 'OPEN', url: '', labels: { nodes: [] }, parent: null }] } } }
          }));
          return;
        }
        cb(null, '[]');
      }
    });

    // Trigger rate-limit on GraphQL refresh: must NOT call gh issue list and must preserve [#1]
    const callsOnRateLimit = [];
    const preserved = await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        callsOnRateLimit.push(args.slice(0, 2));
        if (args[0] === 'api' && args[1] === '-i') {
          cb(null, 'HTTP/2.0 200 OK\r\nEtag: W/"v2"\r\n\r\n[]');
          return;
        }
        if (args[0] === 'api' && args[1] === 'graphql') {
          cb(new Error('exit 1'), '', 'gh: API rate limit already exceeded for user ID 99');
          return;
        }
        cb(new Error('unexpected fallback to gh issue list'));
      }
    });
    assert.deepEqual(preserved.map((i) => i.number), [1]);
    assert.equal(callsOnRateLimit.some((c) => c[0] === 'issue'), false, 'must NOT fall back to gh issue list on rate limit');

    // Subsequent refresh during backoff window must not spawn gh at all
    let spawnedDuringBackoff = false;
    const duringBackoff = await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: () => {
        spawnedDuringBackoff = true;
      }
    });
    assert.equal(spawnedDuringBackoff, false);
    assert.deepEqual(duringBackoff.map((i) => i.number), [1]);

    // Sync fetchGitHubIssues also refuses to fall back to gh issue list on rate-limit error
    clearGitHubIssuesCache();
    mkdirSync(join(dir, '.solony'), { recursive: true });
    writeFileSync(join(dir, '.solony', 'issues.json'), JSON.stringify([{ number: 7, title: 'Local fallback', state: 'OPEN' }]));
    const syncCalls = [];
    const syncResult = fetchGitHubIssues(dir, {
      remoteInfo,
      execFn: (_cmd, args) => {
        syncCalls.push(args.slice(0, 2));
        if (args[0] === 'api' && args[1] === 'graphql') {
          const err = new Error('API rate limit exceeded');
          throw err;
        }
        throw new Error('unexpected gh issue list fallback');
      }
    });
    assert.deepEqual(syncCalls, [['api', 'graphql']]);
    assert.deepEqual(syncResult.map((i) => i.number), [7]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Conditional ETag polling (#121) - 304 Not Modified skips GraphQL completely on warm refresh', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-etag-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    // 1. Cold load via GraphQL
    await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        if (args[0] === 'api' && args[1] === 'graphql') {
          cb(null, JSON.stringify({
            data: { repository: { issues: { nodes: [{ number: 121, title: 'Rate limit bug', state: 'OPEN', url: '', labels: { nodes: [] }, parent: null }] } } }
          }));
          return;
        }
        cb(new Error('unexpected'));
      }
    });

    // 2. First warm refresh captures ETag from REST probe and fetches GraphQL
    const warm1Calls = [];
    await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        warm1Calls.push(args);
        if (args[0] === 'api' && args[1] === '-i') {
          cb(null, 'HTTP/2.0 200 OK\r\nEtag: W/"etag-121"\r\n\r\n[{"number":121}]');
          return;
        }
        if (args[0] === 'api' && args[1] === 'graphql') {
          cb(null, JSON.stringify({
            data: { repository: { issues: { nodes: [{ number: 121, title: 'Rate limit bug', state: 'OPEN', url: '', labels: { nodes: [] }, parent: null }] } } }
          }));
          return;
        }
        cb(new Error('unexpected'));
      }
    });
    assert.equal(warm1Calls.length, 2);

    // 3. Second warm refresh sends If-None-Match and receives 304 -> 0 GraphQL calls!
    const warm2Calls = [];
    const res304 = await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        warm2Calls.push(args);
        if (args[0] === 'api' && args[1] === '-i') {
          assert.ok(args.includes('If-None-Match: W/"etag-121"'), 'must send cached ETag');
          cb(null, 'HTTP/2.0 304 Not Modified\r\nEtag: W/"etag-121"\r\n\r\n');
          return;
        }
        cb(new Error('GraphQL must not be called on 304 Not Modified'));
      }
    });
    assert.equal(warm2Calls.length, 1);
    assert.deepEqual(res304.map((i) => i.number), [121]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('REST PATCH state mutations (#121) - setGitHubIssueStateAsync, closeGitHubIssue, and closeGitHubIssueAsync use REST API when remoteInfo is known', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-rest-state-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    writeFileSync(join(dir, '.solony', 'issues.json'), JSON.stringify([{ number: 121, title: 'Rate limit', state: 'OPEN' }]));

    const stateCalls = [];
    await setGitHubIssueStateAsync(dir, {
      issueNumber: 121,
      state: 'CLOSED',
      remoteInfo,
      execFileFn: (_file, args, _opts, cb) => {
        stateCalls.push(args);
        cb(null, '{"number":121,"state":"closed"}', '');
      }
    });
    assert.deepEqual(stateCalls, [['api', '-X', 'PATCH', 'repos/axiomfab/solony/issues/121', '-f', 'state=closed']]);

    const closeSyncCalls = [];
    closeGitHubIssue(dir, {
      issueNumber: 121,
      comment: 'Fixed via REST',
      remoteInfo,
      execFn: (_file, args) => {
        closeSyncCalls.push(args);
        return '{}';
      }
    });
    assert.deepEqual(closeSyncCalls, [
      ['api', '-X', 'POST', 'repos/axiomfab/solony/issues/121/comments', '-f', 'body=Fixed via REST'],
      ['api', '-X', 'PATCH', 'repos/axiomfab/solony/issues/121', '-f', 'state=closed']
    ]);

    const closeAsyncCalls = [];
    await closeGitHubIssueAsync(dir, {
      issueNumber: 121,
      comment: 'Done async',
      remoteInfo,
      execAsyncFn: async (_file, args) => {
        closeAsyncCalls.push(args);
        return '{}';
      }
    });
    assert.deepEqual(closeAsyncCalls, [
      ['api', '-X', 'POST', 'repos/axiomfab/solony/issues/121/comments', '-f', 'body=Done async'],
      ['api', '-X', 'PATCH', 'repos/axiomfab/solony/issues/121', '-f', 'state=closed']
    ]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('closeGitHubIssue & closeGitHubIssueAsync (#119) - Failure Paths: fail loud with GITHUB_ISSUE_CLOSE_FAILED and preserve OPEN cache/issues.json on REST and CLI errors', async () => {
  const { readFileSync } = await import('node:fs');
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-close-fail-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    const issuesFile = join(dir, '.solony', 'issues.json');
    writeFileSync(
      issuesFile,
      JSON.stringify([
        { number: 119, title: 'Bug 119', state: 'OPEN', labels: ['bug'] },
        { number: 120, title: 'Bug 120', state: 'OPEN', labels: ['bug'] }
      ]),
      'utf8'
    );

    // Failure Path 1: REST PATCH error (e.g. HTTP 403 rate limit) throws loudly and keeps #119 OPEN
    assert.throws(
      () => closeGitHubIssue(dir, {
        issueNumber: 119,
        comment: 'Closing via REST',
        remoteInfo,
        execFn: (_cmd, args) => {
          if (args.includes('PATCH')) {
            const err = new Error('Command failed');
            err.stderr = 'gh: API rate limit exceeded (HTTP 403)\nMore details';
            throw err;
          }
          return '{}';
        }
      }),
      (err) => err.code === 'GITHUB_ISSUE_CLOSE_FAILED'
        && /CRITICAL: Failed to close GitHub issue #119: gh: API rate limit exceeded \(HTTP 403\)/.test(err.message)
    );

    // Failure Path 2: async CLI fallback error (no remoteInfo, GraphQL rate limit) rejects loudly and keeps #120 OPEN
    await assert.rejects(
      () => closeGitHubIssueAsync(dir, {
        issueNumber: 120,
        execAsyncFn: async () => {
          const err = new Error('gh failed');
          err.stderr = 'GraphQL: API rate limit already exceeded for user ID 1234';
          throw err;
        }
      }),
      (err) => err.code === 'GITHUB_ISSUE_CLOSE_FAILED'
        && /CRITICAL: Failed to close GitHub issue #120: GraphQL: API rate limit already exceeded/.test(err.message)
    );

    const saved = JSON.parse(readFileSync(issuesFile, 'utf8'));
    assert.equal(saved.find((i) => i.number === 119)?.state, 'OPEN');
    assert.equal(saved.find((i) => i.number === 120)?.state, 'OPEN');
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeIssueStateReason & stateReason persistence (#128) - Happy Path: parses GraphQL/REST stateReason and mutates via REST & CLI', async () => {
  const { readFileSync } = await import('node:fs');
  clearGitHubIssuesCache();

  // 1. GH_GRAPHQL_ISSUES_QUERY fetches stateReason
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /\bstateReason\b/);
  assert.deepEqual(GITHUB_ISSUE_STATE_REASONS, ['COMPLETED', 'NOT_PLANNED', 'REOPENED']);

  // 2. normalizeIssueStateReason normalizes variants and returns null for empty/unknown
  assert.equal(normalizeIssueStateReason('completed'), 'COMPLETED');
  assert.equal(normalizeIssueStateReason('not_planned'), 'NOT_PLANNED');
  assert.equal(normalizeIssueStateReason('not planned'), 'NOT_PLANNED');
  assert.equal(normalizeIssueStateReason('REOPENED'), 'REOPENED');
  assert.equal(normalizeIssueStateReason(null), null);
  assert.equal(normalizeIssueStateReason(''), null);
  assert.equal(normalizeIssueStateReason('unknown_reason'), null);

  // 3. parseGitHubIssuesPayload & categorizeIssue preserve stateReason (camelCase & snake_case)
  const gqlOut = JSON.stringify({
    data: {
      repository: {
        issues: {
          nodes: [
            { number: 128, title: 'Status icons', state: 'CLOSED', stateReason: 'NOT_PLANNED', url: 'https://github.com/axiomfab/solony/issues/128', labels: { nodes: [] }, parent: null }
          ]
        }
      }
    }
  });
  const parsed = parseGitHubIssuesPayload(gqlOut);
  assert.equal(parsed?.[0]?.stateReason, 'NOT_PLANNED');
  assert.equal(categorizeIssue(parsed[0]).stateReason, 'NOT_PLANNED');
  assert.equal(categorizeIssue({ number: 129, title: 'Done', state: 'CLOSED', state_reason: 'completed' }).stateReason, 'COMPLETED');

  // 4. setGitHubIssueStateAsync sends state_reason on REST PATCH & --reason on CLI fallback and persists to issues.json
  const dir = createTempDir('solony-state-reason-');
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    const issuesFile = join(dir, '.solony', 'issues.json');
    writeFileSync(issuesFile, JSON.stringify([
      { number: 128, title: 'Status icons', state: 'OPEN', stateReason: null }
    ]), 'utf8');
    const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };

    const restCalls = [];
    const canceledRes = await setGitHubIssueStateAsync(dir, {
      issueNumber: 128,
      state: 'CLOSED',
      stateReason: 'not_planned',
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        restCalls.push(args);
        cb(null, '{}', '');
      }
    });
    assert.deepEqual(canceledRes, { number: 128, state: 'CLOSED', stateReason: 'NOT_PLANNED' });
    assert.deepEqual(restCalls[0], ['api', '-X', 'PATCH', 'repos/axiomfab/solony/issues/128', '-f', 'state=closed', '-f', 'state_reason=not_planned']);
    assert.equal(JSON.parse(readFileSync(issuesFile, 'utf8'))[0].stateReason, 'NOT_PLANNED');

    const reopenRes = await setGitHubIssueStateAsync(dir, {
      issueNumber: 128,
      state: 'OPEN',
      stateReason: 'reopened',
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        restCalls.push(args);
        cb(null, '{}', '');
      }
    });
    assert.deepEqual(reopenRes, { number: 128, state: 'OPEN', stateReason: 'REOPENED' });
    assert.deepEqual(restCalls[1], ['api', '-X', 'PATCH', 'repos/axiomfab/solony/issues/128', '-f', 'state=open', '-f', 'state_reason=reopened']);
    assert.equal(JSON.parse(readFileSync(issuesFile, 'utf8'))[0].stateReason, 'REOPENED');

    // CLI fallback without remoteInfo passes --reason "not planned"
    const cliCalls = [];
    await setGitHubIssueStateAsync(dir, {
      issueNumber: 128,
      state: 'CLOSED',
      stateReason: 'NOT_PLANNED',
      execFileFn: (_cmd, args, _opts, cb) => {
        cliCalls.push(args);
        cb(null, '', '');
      }
    });
    assert.deepEqual(cliCalls[0], ['issue', 'close', '128', '--reason', 'not planned']);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('normalizeIssueStateReason & setGitHubIssueStateAsync (#128) - Failure Paths 1 & 2: invalid stateReason throws TypeError with CRITICAL prefix', async () => {
  assert.throws(() => normalizeIssueStateReason(/** @type {any} */ (123)), {
    name: 'TypeError',
    message: /CRITICAL: stateReason must be a string, null, or undefined\./
  });

  const dir = createTempDir('solony-state-reason-err-');
  try {
    await assert.rejects(
      () => setGitHubIssueStateAsync(dir, { issueNumber: 128, state: 'CLOSED', stateReason: 'BOGUS_REASON' }),
      {
        name: 'TypeError',
        message: /CRITICAL: params\.stateReason must be one of: COMPLETED, NOT_PLANNED, REOPENED\./
      }
    );
    await assert.rejects(
      () => setGitHubIssueStateAsync(dir, { issueNumber: 128, state: 'CLOSED', stateReason: /** @type {any} */ (42) }),
      {
        name: 'TypeError',
        message: /CRITICAL: params\.stateReason must be one of: COMPLETED, NOT_PLANNED, REOPENED\./
      }
    );
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseGitHubIssuesGraphQlPage (#139) - Happy Path & Failure Paths: parses split OPEN/CLOSED GraphQL responses with totalCount and pageInfo', () => {
  // Verify split GraphQL queries omit nested subIssues and include states, totalCount, and pageInfo
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /openIssues:\s*issues\(states:\s*\[OPEN\]/);
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /closedIssues:\s*issues\(states:\s*\[CLOSED\]/);
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /\btotalCount\b/);
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /pageInfo\s*\{\s*hasNextPage\s+endCursor\s*\}/);
  assert.match(GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY, /after:\s*\$after/);
  assert.equal(/\bsubIssues\s*\(/.test(GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY), false);
  assert.equal(DEFAULT_OPEN_ISSUES_LIMIT, 300);
  assert.equal(DEFAULT_CLOSED_ISSUES_LIMIT, 50);

  // Happy Path: split GraphQL payload
  const splitPayload = JSON.stringify({
    data: {
      repository: {
        openIssues: {
          totalCount: 145,
          pageInfo: { hasNextPage: true, endCursor: 'cursor-page-1' },
          nodes: [
            { number: 12, title: 'Old open bug', state: 'OPEN', url: 'https://github.com/o/r/issues/12', labels: { nodes: [{ name: 'bug' }] }, parent: null }
          ]
        },
        closedIssues: {
          totalCount: 420,
          nodes: [
            { number: 500, title: 'Recent closed issue', state: 'CLOSED', stateReason: 'COMPLETED', url: 'https://github.com/o/r/issues/500', labels: { nodes: [] }, parent: null }
          ]
        }
      }
    }
  });
  const parsed = parseGitHubIssuesGraphQlPage(splitPayload);
  assert.ok(parsed);
  assert.deepEqual(parsed.issues.map((i) => i.number), [12, 500]);
  assert.equal(parsed.openTotalCount, 145);
  assert.equal(parsed.closedTotalCount, 420);
  assert.deepEqual(parsed.openPageInfo, { hasNextPage: true, endCursor: 'cursor-page-1' });

  // Failure Path 1: non-string throws TypeError
  assert.throws(() => parseGitHubIssuesGraphQlPage(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: rawOut must be a string\./
  });
  assert.throws(() => parseGitHubIssuesGraphQlPage(/** @type {any} */ ({})), {
    name: 'TypeError',
    message: /CRITICAL: rawOut must be a string\./
  });

  // Failure Path 2: empty, invalid JSON, or GraphQL error returns null
  assert.equal(parseGitHubIssuesGraphQlPage(''), null);
  assert.equal(parseGitHubIssuesGraphQlPage('{broken'), null);
  assert.equal(parseGitHubIssuesGraphQlPage(JSON.stringify({ data: { repository: null }, errors: [{ message: 'fail' }] })), null);
});

test('Split OPEN/CLOSED pagination & getGitHubIssuesMeta (#139) - Happy Path: paginates OPEN issues past 100, caps CLOSED, tracks totalCount, and updates meta on close/reopen', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-split-fetch-');
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  try {
    const gqlCalls = [];
    const mockAsyncGh = (_cmd, args, _opts, cb) => {
      gqlCalls.push(args);
      const afterArg = args.find((a) => typeof a === 'string' && a.startsWith('after='));
      if (!afterArg) {
        // Page 1: 2 open issues (simulating page 1 of 3 total open) + 1 closed issue (of 250 total closed)
        cb(null, JSON.stringify({
          data: {
            repository: {
              openIssues: {
                totalCount: 3,
                pageInfo: { hasNextPage: true, endCursor: 'cursor-p1' },
                nodes: [
                  { number: 201, title: 'Open recent', state: 'OPEN', url: 'https://github.com/axiomfab/solony/issues/201', labels: { nodes: [] }, parent: null },
                  { number: 200, title: 'Open mid', state: 'OPEN', url: 'https://github.com/axiomfab/solony/issues/200', labels: { nodes: [] }, parent: null }
                ]
              },
              closedIssues: {
                totalCount: 250,
                nodes: [
                  { number: 300, title: 'Closed recent', state: 'CLOSED', stateReason: 'COMPLETED', url: 'https://github.com/axiomfab/solony/issues/300', labels: { nodes: [] }, parent: null }
                ]
              }
            }
          }
        }));
        return;
      }
      assert.equal(afterArg, 'after=cursor-p1');
      // Page 2: older open issue #5 that would have been truncated in a mixed 100-item query
      cb(null, JSON.stringify({
        data: {
          repository: {
            openIssues: {
              totalCount: 3,
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                { number: 5, title: 'Old open bug #5', state: 'OPEN', url: 'https://github.com/axiomfab/solony/issues/5', labels: { nodes: [{ name: 'bug' }] }, parent: null }
              ]
            }
          }
        }
      }));
    };

    const issues = await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      openLimit: 10,
      closedLimit: 25,
      execFileFn: mockAsyncGh
    });

    assert.equal(gqlCalls.length, 2, 'fetches page 1 (open + closed) and page 2 (remaining open)');
    assert.ok(gqlCalls[0].includes('openFirst=10'));
    assert.ok(gqlCalls[0].includes('closedFirst=25'));
    assert.deepEqual(issues.map((i) => i.number), [5, 200, 201, 300]);

    const meta = getGitHubIssuesMeta(dir);
    assert.deepEqual(meta, {
      openCount: 3,
      closedCount: 250,
      loadedOpenCount: 3,
      loadedClosedCount: 1,
      openTruncated: false,
      closedTruncated: true
    });

    // Closing #5 updates cached meta counts immediately
    await setGitHubIssueStateAsync(dir, {
      issueNumber: 5,
      state: 'CLOSED',
      remoteInfo,
      execFileFn: (_cmd, _args, _opts, cb) => cb(null, '{}', '')
    });
    const metaAfterClose = getGitHubIssuesMeta(dir);
    assert.equal(metaAfterClose?.openCount, 2);
    assert.equal(metaAfterClose?.closedCount, 251);
    assert.equal(metaAfterClose?.loadedOpenCount, 2);
    assert.equal(metaAfterClose?.loadedClosedCount, 2);
    assert.equal(metaAfterClose?.closedTruncated, true);

    // Sync fetchGitHubIssues also paginates OPEN issues and splits CLI fallback into --state open & --state closed
    const cliCalls = [];
    const cliResult = fetchGitHubIssues(dir, {
      openLimit: 150,
      closedLimit: 30,
      execFn: (_cmd, args) => {
        cliCalls.push(args);
        if (args.includes('open')) {
          return JSON.stringify([{ number: 7, title: 'CLI open issue', state: 'OPEN', labels: [] }]);
        }
        return JSON.stringify([{ number: 99, title: 'CLI closed issue', state: 'CLOSED', labels: [] }]);
      }
    });
    assert.equal(cliCalls.length, 2);
    assert.ok(cliCalls[0].includes('--state') && cliCalls[0].includes('open') && cliCalls[0].includes('150'));
    assert.ok(cliCalls[1].includes('--state') && cliCalls[1].includes('closed') && cliCalls[1].includes('30'));
    assert.deepEqual(cliResult.map((i) => i.number), [5, 7, 99, 200, 201, 300]);
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('getGitHubIssuesMeta & fetch limit options (#139) - Failure Paths 1 & 2: invalid root or openLimit/closedLimit throws TypeError', () => {
  assert.throws(() => getGitHubIssuesMeta(/** @type {any} */ ('')), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => getGitHubIssuesMeta(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });

  const dir = createTempDir('solony-limits-fail-');
  try {
    assert.equal(getGitHubIssuesMeta(dir), null);
    assert.throws(() => fetchGitHubIssues(dir, { openLimit: 0 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.openLimit must be a positive integer/
    });
    assert.throws(() => fetchGitHubIssues(dir, { openLimit: 5000 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.openLimit must be a positive integer/
    });
    assert.throws(() => fetchGitHubIssues(dir, { closedLimit: -1 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.closedLimit must be a non-negative integer/
    });
    assert.throws(() => refreshGitHubIssuesInBackground(dir, { closedLimit: /** @type {any} */ ('50') }), {
      name: 'TypeError',
      message: /CRITICAL: options\.closedLimit must be a non-negative integer/
    });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('computeIssuesVersion & getGitHubIssuesVersion (#141) - Happy Path & Failure Paths', () => {
  const sample = [
    categorizeIssue({ number: 1, title: 'Alpha', state: 'OPEN', labels: ['bug'] }),
    categorizeIssue({ number: 2, title: 'Beta', state: 'CLOSED', labels: [] })
  ];
  const v1 = computeIssuesVersion(sample);
  const v1Again = computeIssuesVersion(sample);
  assert.equal(v1, v1Again, 'version hash is deterministic');
  assert.match(v1, /^v1:2:[0-9a-f]{12}$/);

  const mutated = [
    categorizeIssue({ number: 1, title: 'Alpha updated', state: 'OPEN', labels: ['bug'] }),
    categorizeIssue({ number: 2, title: 'Beta', state: 'CLOSED', labels: [] })
  ];
  assert.notEqual(computeIssuesVersion(mutated), v1, 'title mutation changes version hash');

  // Failure Path 1 & 2
  assert.throws(() => computeIssuesVersion(/** @type {any} */ ('not-array')), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => computeIssuesVersion([], /** @type {any} */ ([])), {
    name: 'TypeError',
    message: /CRITICAL: meta must be a plain object, null, or undefined\./
  });
  assert.throws(() => getGitHubIssuesVersion(/** @type {any} */ ('')), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
  assert.throws(() => getGitHubIssuesVersion(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: canonicalRoot must be a non-empty string\./
  });
});

test('paginateGitHubIssues (#141) - Happy Path: paginates open/closed independently by page, cursor, and upToPage', () => {
  const list = [];
  for (let i = 1; i <= 120; i += 1) {
    list.push(categorizeIssue({ number: i, title: `Open ${i}`, state: 'OPEN', labels: [] }));
  }
  for (let i = 121; i <= 195; i += 1) {
    list.push(categorizeIssue({ number: i, title: `Closed ${i}`, state: 'CLOSED', labels: [] }));
  }

  const meta = {
    openCount: 412,
    closedCount: 75,
    loadedOpenCount: 120,
    loadedClosedCount: 75,
    openTruncated: true,
    closedTruncated: false
  };

  const pageAll = paginateGitHubIssues(list, { section: 'all', pageSize: DEFAULT_ISSUES_PAGE_SIZE, meta });
  assert.equal(pageAll.open.items.length, 50);
  assert.equal(pageAll.open.totalCount, 412);
  assert.equal(pageAll.open.hasMore, true);
  assert.equal(pageAll.open.nextCursor, 'o:50');
  assert.equal(pageAll.closed.items.length, 50);
  assert.equal(pageAll.closed.totalCount, 75);
  assert.equal(pageAll.closed.hasMore, true);
  assert.equal(pageAll.closed.nextCursor, 'o:50');
  assert.match(pageAll.version, /^v1:195:/);

  // Cursor pagination for closed page 2
  const closedPage2 = paginateGitHubIssues(list, { section: 'completed', cursor: 'o:50', pageSize: 50, meta });
  assert.equal(closedPage2.section, 'closed');
  assert.equal(closedPage2.items.length, 25);
  assert.equal(closedPage2.items[0].number, 171);
  assert.equal(closedPage2.hasMore, false);
  assert.equal(closedPage2.nextCursor, null);

  // upToPage refresh returns cumulative 0..100
  const cumulative = paginateGitHubIssues(list, { section: 'open', page: 2, pageSize: 50, upToPage: true, meta });
  assert.equal(cumulative.items.length, 100);
  assert.equal(cumulative.hasMore, true);
  assert.equal(cumulative.nextCursor, 'o:100');
});

test('paginateGitHubIssues (#141) - Failure Paths 1 & 2: invalid issues, section, cursor, or pageSize throw TypeError', () => {
  assert.throws(() => paginateGitHubIssues(/** @type {any} */ (null)), {
    name: 'TypeError',
    message: /CRITICAL: issues must be an Array\./
  });
  assert.throws(() => paginateGitHubIssues([], { section: /** @type {any} */ ('bogus') }), {
    name: 'TypeError',
    message: /CRITICAL: options\.section must be one of/
  });
  assert.throws(() => paginateGitHubIssues([], { cursor: 'bad-cursor' }), {
    name: 'TypeError',
    message: /CRITICAL: options\.cursor must be a valid cursor string/
  });
  assert.throws(() => paginateGitHubIssues([], { pageSize: MAX_ISSUES_PAGE_SIZE + 1 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.pageSize must be a positive integer/
  });
});

test('fetchMoreGitHubIssuesAsync (#141) - Happy Path & Failure Paths: fetches next closed GraphQL page on demand and validates inputs', async () => {
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /closedIssues:\s*issues\(states:\s*\[CLOSED\][\s\S]*pageInfo\s*\{\s*hasNextPage\s+endCursor\s*\}/);
  assert.match(GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY, /closedIssues:\s*issues\(states:\s*\[CLOSED\].*after:\s*\$after/);

  clearGitHubIssuesCache();
  const dir = createTempDir();
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'huge', webUrl: 'https://github.com/axiomfab/huge' };

    await refreshGitHubIssuesInBackground(dir, {
      remoteInfo,
      openLimit: 10,
      closedLimit: 2,
      execFileFn: (_cmd, _args, _opts, cb) => {
        cb(null, JSON.stringify({
          data: {
            repository: {
              openIssues: {
                totalCount: 1,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [{ number: 10, title: 'Open 10', state: 'OPEN', url: 'https://github.com/axiomfab/huge/issues/10', labels: { nodes: [] }, parent: null }]
              },
              closedIssues: {
                totalCount: 4,
                pageInfo: { hasNextPage: true, endCursor: 'CLOSED_CUR_1' },
                nodes: [
                  { number: 1, title: 'Closed 1', state: 'CLOSED', url: 'https://github.com/axiomfab/huge/issues/1', labels: { nodes: [] }, parent: null },
                  { number: 2, title: 'Closed 2', state: 'CLOSED', url: 'https://github.com/axiomfab/huge/issues/2', labels: { nodes: [] }, parent: null }
                ]
              }
            }
          }
        }), '');
      }
    });

    const vBefore = getGitHubIssuesVersion(dir);
    assert.ok(vBefore);

    const more = await fetchMoreGitHubIssuesAsync(dir, {
      section: 'closed',
      count: 2,
      remoteInfo,
      execFileFn: (_cmd, args, _opts, cb) => {
        assert.ok(args.includes('after=CLOSED_CUR_1'));
        cb(null, JSON.stringify({
          data: {
            repository: {
              closedIssues: {
                totalCount: 4,
                pageInfo: { hasNextPage: false, endCursor: null },
                nodes: [
                  { number: 3, title: 'Closed 3', state: 'CLOSED', url: 'https://github.com/axiomfab/huge/issues/3', labels: { nodes: [] }, parent: null },
                  { number: 4, title: 'Closed 4', state: 'CLOSED', url: 'https://github.com/axiomfab/huge/issues/4', labels: { nodes: [] }, parent: null }
                ]
              }
            }
          }
        }), '');
      }
    });

    assert.equal(more.fetchedCount, 2);
    assert.equal(more.hasNextPage, false);
    assert.equal(more.meta.loadedClosedCount, 4);
    assert.equal(more.meta.closedTruncated, false);
    assert.notEqual(more.version, vBefore);

    // Failure Paths 1 & 2
    await assert.rejects(() => fetchMoreGitHubIssuesAsync('', { section: 'open' }), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    await assert.rejects(() => fetchMoreGitHubIssuesAsync(dir, { section: /** @type {any} */ ('all') }), {
      name: 'TypeError',
      message: /CRITICAL: options\.section must be 'open' or 'closed'\./
    });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildWorkspaceIssuesSummary & getWorkspaceBoardState(issuesMode=summary) (#141) - Happy Path & Failure Paths', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir();
  try {
    initWorkspace(dir, { workspaceId: 'lean-ws', name: 'Lean Workspace', description: '' });
    const manyIssues = [];
    for (let i = 1; i <= 120; i += 1) {
      manyIssues.push({ number: i, title: `Issue ${i}`, state: i <= 90 ? 'OPEN' : 'CLOSED', labels: [] });
    }
    writeFileSync(join(dir, '.solony', 'issues.json'), JSON.stringify(manyIssues), 'utf8');
    writeFileSync(
      join(dir, '.solony', 'sessions', 'conv-1.json'),
      JSON.stringify({ conversationId: 'conv-1', tier: 'ATOMIC', title: 'Worker 1', issue: '#42', issues: ['#42'], status: 'IN_PROGRESS' }),
      'utf8'
    );
    // Prime cache with mock runner so background hydration does not spawn a live gh subprocess locking temp dir on Windows
    await refreshGitHubIssuesInBackground(dir, {
      execFileFn: (_cmd, _args, _opts, cb) => cb(new Error('offline'), '', '')
    });

    const summaryBoard = getWorkspaceBoardState(dir, { hydration: 'background', issuesMode: 'summary' });
    assert.equal(summaryBoard.workspace.issuesDecoupled, true);
    assert.equal(summaryBoard.workspace.issues.length, 1, 'only active-worker linked issue #42 is serialized');
    assert.equal(summaryBoard.workspace.issues[0].number, 42);
    assert.equal(summaryBoard.workspace.issuesSummary.openCount, 90);
    assert.equal(summaryBoard.workspace.issuesSummary.closedCount, 30);
    assert.deepEqual(summaryBoard.workspace.issuesSummary.linkedIssueNumbers, [42]);
    assert.match(summaryBoard.workspace.issuesSummary.version, /^v1:120:/);

    // Default mode ('full') remains backward-compatible
    const fullBoard = getWorkspaceBoardState(dir, { hydration: 'background' });
    assert.equal(fullBoard.workspace.issues.length, 120);
    assert.equal(fullBoard.workspace.issuesDecoupled, undefined);

    // Failure Paths 1 & 2
    assert.throws(() => buildWorkspaceIssuesSummary(/** @type {any} */ (null)), {
      name: 'TypeError',
      message: /CRITICAL: rawIssues must be an Array\./
    });
    assert.throws(() => getWorkspaceBoardState(dir, { issuesMode: /** @type {any} */ ('invalid') }), {
      name: 'TypeError',
      message: /CRITICAL: options\.issuesMode must be 'full' or 'summary'\./
    });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parseIssueSearchQuery & buildGitHubSearchQuery (#140) - Happy Path & Failure Paths', () => {
  const remoteInfo = { owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };

  const parsed = parseIssueSearchQuery('is:open priority <= P2 wave:3 bundle:ui-core model:carbon label:bug -label:wontfix assignee:@me #140 pagination "fast search"');
  assert.equal(parsed.state, 'open');
  assert.deepEqual(parsed.priorities, ['P0', 'P1', 'P2']);
  assert.deepEqual(parsed.waves.values, ['3']);
  assert.deepEqual(parsed.bundles, ['ui-core']);
  assert.deepEqual(parsed.models, ['carbon']);
  assert.deepEqual(parsed.labels, ['bug']);
  assert.deepEqual(parsed.excludedLabels, ['wontfix']);
  assert.deepEqual(parsed.assignees, ['@me']);
  assert.deepEqual(parsed.issueNumbers, [140]);
  assert.deepEqual(parsed.textTerms, ['pagination', '"fast search"']);

  const compiled = buildGitHubSearchQuery(remoteInfo, 'is:open priority <= P2 wave:3 label:bug assignee:@me pagination');
  assert.equal(
    compiled,
    'is:issue repo:axiomfab/solony is:open label:P0,P1,P2 label:"wave:3" label:bug assignee:@me pagination'
  );

  // Wildcard wave:* includes default waves + custom workspace waves
  const compiledWaveWildcard = buildGitHubSearchQuery(remoteInfo, 'is:open wave:*', { knownWaves: ['1a', '20'] });
  assert.match(compiledWaveWildcard, /^is:issue repo:axiomfab\/solony is:open label:"wave:1"/);
  assert.match(compiledWaveWildcard, /"wave:1a"/);
  assert.match(compiledWaveWildcard, /"wave:20"/);

  // Failure paths (2+ per function)
  assert.throws(() => parseIssueSearchQuery(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL: rawQuery must be a string/ });
  assert.throws(() => parseIssueSearchQuery(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL: rawQuery must be a string/ });

  assert.throws(() => buildGitHubSearchQuery(/** @type {any} */ (null), 'is:open'), { name: 'TypeError', message: /CRITICAL: remoteInfo/ });
  assert.throws(() => buildGitHubSearchQuery(remoteInfo, /** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL: rawQuery must be a string/ });
  assert.throws(() => buildGitHubSearchQuery(remoteInfo, 'is:open', /** @type {any} */ ([])), { name: 'TypeError', message: /CRITICAL: options must be a plain object/ });
});

test('filterIssuesBySearchQuery & parseGitHubSearchIssuesResponse (#140) - Happy Path & Failure Paths', () => {
  const sampleIssues = [
    categorizeIssue({ number: 10, title: 'Critical crash on startup', state: 'OPEN', labels: ['bug', 'P0', 'wave:1', 'model:carbon'], assignees: [{ login: 'marty' }] }),
    categorizeIssue({ number: 20, title: 'Add saved views toolbar', state: 'OPEN', labels: ['enhancement', 'P2', 'wave:2', 'bundle:issues-ui'], assignees: [] }),
    categorizeIssue({ number: 30, title: 'Polish spacing', state: 'OPEN', labels: ['P4'], assignees: [] }),
    categorizeIssue({ number: 40, title: 'Legacy search cleanup', state: 'CLOSED', labels: ['P2'], assignees: [{ login: 'marty' }] })
  ];

  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'is:open priority <= P2').map((i) => i.number), [10, 20]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'is:open wave:*').map((i) => i.number), [10, 20]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'wave:<=1').map((i) => i.number), [10]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'bundle:issues-ui').map((i) => i.number), [20]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'assignee:marty is:open').map((i) => i.number), [10]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, 'no:assignee is:open -label:p4').map((i) => i.number), [20]);
  assert.deepEqual(filterIssuesBySearchQuery(sampleIssues, '#40').map((i) => i.number), [40]);

  // REST /search/issues parser normalizes html_url over api.github.com url and filters out pull_request entries
  const parsedSearch = parseGitHubSearchIssuesResponse(JSON.stringify({
    total_count: 2,
    incomplete_results: false,
    items: [
      {
        number: 140,
        title: 'Server-side GitHub Search',
        state: 'open',
        url: 'https://api.github.com/repos/axiomfab/solony/issues/140',
        html_url: 'https://github.com/axiomfab/solony/issues/140',
        labels: [{ name: 'enhancement' }, { name: 'P2' }, { name: 'wave:3' }, { name: 'model:carbon' }],
        assignees: [{ login: 'marty' }]
      },
      {
        number: 141,
        title: 'PR masquerading in search',
        state: 'open',
        pull_request: { url: 'https://api.github.com/repos/axiomfab/solony/pulls/141' },
        labels: []
      }
    ]
  }));
  assert.ok(parsedSearch);
  assert.equal(parsedSearch.totalCount, 2);
  assert.equal(parsedSearch.items.length, 1);
  assert.equal(parsedSearch.items[0].number, 140);
  assert.equal(parsedSearch.items[0].url, 'https://github.com/axiomfab/solony/issues/140');
  assert.equal(parsedSearch.items[0].priority, 'P2');
  assert.equal(parsedSearch.items[0].wave, '3');
  assert.equal(parsedSearch.items[0].recommendedModel, 'carbon');
  assert.deepEqual(parsedSearch.items[0].assignees, ['marty']);
  assert.equal(parseGitHubSearchIssuesResponse(''), null);
  assert.equal(parseGitHubSearchIssuesResponse('not-json'), null);

  // Failure paths
  assert.throws(() => filterIssuesBySearchQuery(/** @type {any} */ (null), 'is:open'), { name: 'TypeError', message: /CRITICAL: issues must be an Array/ });
  assert.throws(() => filterIssuesBySearchQuery([], /** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL: rawQuery must be a string/ });
  assert.throws(() => parseGitHubSearchIssuesResponse(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL: rawOut must be a string/ });
  assert.throws(() => parseGitHubSearchIssuesResponse(/** @type {any} */ ({})), { name: 'TypeError', message: /CRITICAL: rawOut must be a string/ });
});

test('searchGitHubIssuesAsync & invalidateGitHubIssuesSearchCache (#140) - Happy Path & Failure Paths: caches by query, augments #number, preserves worker enrichment, and falls back offline', async () => {
  clearGitHubIssuesCache();
  const dir = createTempDir('solony-search-issues-');
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    writeFileSync(
      join(dir, '.solony', 'issues.json'),
      JSON.stringify([
        { number: 140, title: 'Feature: Add server-side GitHub Search', state: 'OPEN', labels: ['enhancement', 'P2', 'wave:3', 'model:carbon'] },
        { number: 99, title: 'Minor backlog tweak', state: 'OPEN', labels: ['P4'] }
      ]),
      'utf8'
    );
    const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };

    const apiCalls = [];
    const mockExecFile = (_cmd, args, _opts, cb) => {
      apiCalls.push(args);
      const endpoint = args[1] || '';
      if (endpoint.startsWith('search/issues?')) {
        cb(null, JSON.stringify({
          total_count: 1,
          incomplete_results: false,
          items: [
            {
              number: 140,
              title: 'Feature: Add server-side GitHub Search',
              state: 'open',
              html_url: 'https://github.com/axiomfab/solony/issues/140',
              labels: [{ name: 'enhancement' }, { name: 'P2' }, { name: 'wave:3' }, { name: 'model:carbon' }]
            }
          ]
        }), '');
        return;
      }
      cb(new Error('unexpected endpoint'), '', '');
    };

    // 1. Server-side search for `is:open priority <= P2` only queries OPEN (1 REST call, 0 CLOSED calls)
    const res1 = await searchGitHubIssuesAsync(dir, {
      query: 'is:open priority <= P2',
      remoteInfo,
      execFileFn: mockExecFile,
      nowMs: 1_000_000
    });
    assert.equal(apiCalls.length, 1);
    assert.match(decodeURIComponent(apiCalls[0][1]), /is:issue repo:axiomfab\/solony is:open label:P0,P1,P2/);
    assert.equal(res1.isSearch, true);
    assert.equal(res1.searchSource, 'github_rest');
    assert.equal(res1.open.items.length, 1);
    assert.equal(res1.closed.items.length, 0);

    // 2. Second identical query within 30s hits query-keyed cache (0 extra REST calls)
    const res2 = await searchGitHubIssuesAsync(dir, {
      query: 'is:open priority <= P2',
      remoteInfo,
      execFileFn: mockExecFile,
      nowMs: 1_010_000
    });
    assert.equal(apiCalls.length, 1);
    assert.equal(res2.open.items[0].number, 140);

    // 3. Local enrichment (`enrichIssuesWithSessions`) preserves active worker progress, priority, wave, and model
    const enriched = enrichIssuesWithSessions(res2.open.items, [
      { conversationId: 'conv-140', title: 'Search worker', issue: '#140', issues: ['#140'], isWorking: true, progress: { percent: 70, source: 'AGENT_MCP' } }
    ]);
    assert.equal(enriched[0].effectiveStatus, 'IN_PROGRESS');
    assert.equal(enriched[0].isWorking, true);
    assert.equal(enriched[0].progress.percent, 70);
    assert.equal(enriched[0].priority, 'P2');
    assert.equal(enriched[0].wave, '3');
    assert.equal(enriched[0].recommendedModel, 'carbon');

    // 4. invalidateGitHubIssuesSearchCache evicts cached search entries
    assert.equal(invalidateGitHubIssuesSearchCache(dir), 1);
    await searchGitHubIssuesAsync(dir, {
      query: 'is:open priority <= P2',
      remoteInfo,
      execFileFn: mockExecFile,
      nowMs: 1_011_000
    });
    assert.equal(apiCalls.length, 2);

    // 5. Offline / network error falls back cleanly to local `.solony/issues.json` filtering
    const offlineRes = await searchGitHubIssuesAsync(dir, {
      query: 'is:open priority <= P2',
      remoteInfo,
      forceRefresh: true,
      execFileFn: (_cmd, _args, _opts, cb) => cb(new Error('offline'), '', '')
    });
    assert.equal(offlineRes.searchSource, 'local_fallback');
    assert.deepEqual(offlineRes.open.items.map((i) => i.number), [140]);

    // Failure paths
    await assert.rejects(() => searchGitHubIssuesAsync('', { query: 'is:open' }), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
    await assert.rejects(() => searchGitHubIssuesAsync(dir, { query: '   ' }), { name: 'TypeError', message: /CRITICAL: options\.query/ });
    assert.throws(() => invalidateGitHubIssuesSearchCache(''), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
    assert.throws(() => invalidateGitHubIssuesSearchCache(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL: canonicalRoot/ });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Server-side sort-before-slice groupBy / orderBy & createdAt extraction (#150) - Happy Path & Failure Paths', async () => {
  // 1. GraphQL queries include createdAt and updatedAt
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /\bcreatedAt\b/);
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /\bupdatedAt\b/);
  assert.match(GH_GRAPHQL_OPEN_ISSUES_PAGE_QUERY, /\bcreatedAt\b/);
  assert.match(GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY, /\bcreatedAt\b/);

  // 2. categorizeIssue preserves createdAt & updatedAt (camelCase & snake_case)
  const catCamel = categorizeIssue({
    number: 150,
    title: 'Sort drawer',
    state: 'OPEN',
    createdAt: '2026-11-24T10:00:00Z',
    updatedAt: '2026-11-24T12:00:00Z'
  });
  assert.equal(catCamel.createdAt, '2026-11-24T10:00:00Z');
  assert.equal(catCamel.updatedAt, '2026-11-24T12:00:00Z');

  const catSnake = categorizeIssue({
    number: 151,
    title: 'REST issue',
    state: 'OPEN',
    created_at: '2026-11-01T08:00:00Z',
    updated_at: '2026-11-02T09:00:00Z'
  });
  assert.equal(catSnake.createdAt, '2026-11-01T08:00:00Z');
  assert.equal(catSnake.updatedAt, '2026-11-02T09:00:00Z');

  // 3. getIssuePriorityRank & getIssueCreatedBucket
  const nowMs = Date.parse('2026-11-24T12:00:00Z');
  assert.equal(getIssuePriorityRank('P0'), 0);
  assert.equal(getIssuePriorityRank({ priority: 'P2' }), 2);
  assert.equal(getIssuePriorityRank({ labels: ['P3'] }), 3);
  assert.equal(getIssuePriorityRank(null), 5);
  assert.throws(() => getIssuePriorityRank(/** @type {any} */ (123)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getIssuePriorityRank(/** @type {any} */ ([])), { name: 'TypeError', message: /CRITICAL:/ });

  assert.equal(getIssueCreatedBucket('2026-11-24T06:00:00Z', nowMs), 'today');
  assert.equal(getIssueCreatedBucket('2026-11-20T06:00:00Z', nowMs), 'week');
  assert.equal(getIssueCreatedBucket('2026-11-01T06:00:00Z', nowMs), 'month');
  assert.equal(getIssueCreatedBucket('2026-09-01T06:00:00Z', nowMs), 'older');
  assert.equal(getIssueCreatedBucket(null, nowMs), 'older');
  assert.throws(() => getIssueCreatedBucket('2026-11-24T06:00:00Z', Number.NaN), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => getIssueCreatedBucket(/** @type {any} */ (42), nowMs), { name: 'TypeError', message: /CRITICAL:/ });

  // 4. sortIssuesByGroupAndOrder & paginateGitHubIssues sort-before-slice:
  //    Create 70 open issues where #65 is P0 and #68 is the oldest issue; both sit past index 50!
  const pool = [];
  for (let i = 1; i <= 70; i += 1) {
    const day = String(Math.max(1, 24 - (i % 20))).padStart(2, '0');
    pool.push(categorizeIssue({
      number: i,
      title: `Issue ${i}`,
      state: 'OPEN',
      labels: i === 65 ? ['P0'] : ['P2'],
      createdAt: i === 68 ? '2025-01-01T00:00:00Z' : `2026-11-${day}T10:00:00Z`
    }));
  }

  const byPriorityPage1 = paginateGitHubIssues(pool, {
    section: 'open',
    page: 1,
    pageSize: 50,
    groupBy: 'priority',
    orderBy: 'number'
  });
  assert.equal(byPriorityPage1.items.length, 50);
  assert.equal(byPriorityPage1.items[0].number, 65, 'P0 issue beyond index 50 must surface first on Page 1');

  const byOldestPage1 = paginateGitHubIssues(pool, {
    section: 'open',
    page: 1,
    pageSize: 50,
    groupBy: 'none',
    orderBy: 'oldest'
  });
  assert.equal(byOldestPage1.items[0].number, 68, 'Oldest issue beyond index 50 must surface first on Page 1');

  const byCreatedBuckets = sortIssuesByGroupAndOrder([
    categorizeIssue({ number: 1, title: 'Old', state: 'OPEN', createdAt: '2026-08-01T00:00:00Z' }),
    categorizeIssue({ number: 2, title: 'Today', state: 'OPEN', createdAt: '2026-11-24T10:00:00Z' }),
    categorizeIssue({ number: 3, title: 'Week', state: 'OPEN', createdAt: '2026-11-21T00:00:00Z' })
  ], { groupBy: 'created', orderBy: 'number', nowMs });
  assert.deepEqual(byCreatedBuckets.map((i) => i.number), [2, 3, 1]);

  // Failure paths for sortIssuesByGroupAndOrder & paginateGitHubIssues
  assert.throws(() => sortIssuesByGroupAndOrder(/** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => sortIssuesByGroupAndOrder([], { groupBy: /** @type {any} */ ('bogus') }), { name: 'TypeError', message: /CRITICAL: options\.groupBy/ });
  assert.throws(() => sortIssuesByGroupAndOrder([], { orderBy: /** @type {any} */ ('bogus') }), { name: 'TypeError', message: /CRITICAL: options\.orderBy/ });
  assert.throws(() => paginateGitHubIssues(pool, { groupBy: /** @type {any} */ ('invalid') }), { name: 'TypeError', message: /CRITICAL: options\.groupBy/ });
  assert.throws(() => paginateGitHubIssues(pool, { orderBy: /** @type {any} */ ('invalid') }), { name: 'TypeError', message: /CRITICAL: options\.orderBy/ });

  // 5. searchGitHubIssuesAsync passes sort=created&order=asc for orderBy='oldest'
  clearGitHubIssuesCache();
  const dir = mkdtempSync(join(tmpdir(), 'solony-search-order-150-'));
  try {
    const remoteInfo = { owner: 'lukas', repo: 'solony', webUrl: 'https://github.com/lukas/solony' };
    const capturedEndpoints = [];
    const mockExecFile = (_cmd, args, _opts, cb) => {
      capturedEndpoints.push(String(args[1] || ''));
      cb(null, JSON.stringify({
        total_count: 1,
        incomplete_results: false,
        items: [{ number: 5, title: 'Oldest match', state: 'open', labels: [{ name: 'P1' }], created_at: '2025-01-01T00:00:00Z', html_url: 'https://github.com/lukas/solony/issues/5' }]
      }), '');
    };
    const res = await searchGitHubIssuesAsync(dir, {
      query: 'is:open',
      section: 'open',
      groupBy: 'none',
      orderBy: 'oldest',
      remoteInfo,
      execFileFn: mockExecFile,
      nowMs
    });
    assert.equal(res.searchSource, 'github_rest');
    assert.equal(capturedEndpoints.length, 1);
    assert.match(capturedEndpoints[0], /&sort=created&order=asc$/);
    await assert.rejects(() => searchGitHubIssuesAsync(dir, { query: 'is:open', groupBy: /** @type {any} */ ('bad'), remoteInfo }), {
      name: 'TypeError',
      message: /CRITICAL: options\.groupBy/
    });
    await assert.rejects(() => searchGitHubIssuesAsync(dir, { query: 'is:open', orderBy: /** @type {any} */ ('bad'), remoteInfo }), {
      name: 'TypeError',
      message: /CRITICAL: options\.orderBy/
    });
  } finally {
    clearGitHubIssuesCache();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Closed issues closedAt extraction, legacy cache fallback & descending sort (#161) - Happy Path & Failure Paths', async () => {
  // 1. GraphQL queries include closedAt on closedIssues
  assert.match(GH_GRAPHQL_ISSUES_QUERY, /closedIssues:[\s\S]*\bclosedAt\b/);
  assert.match(GH_GRAPHQL_CLOSED_ISSUES_PAGE_QUERY, /closedIssues:[\s\S]*\bclosedAt\b/);

  // 2. categorizeIssue normalizes closedAt / closed_at and leaves null when absent
  const catClosed = categorizeIssue({
    number: 161,
    title: 'Closed issue',
    state: 'CLOSED',
    closedAt: '2026-11-26T08:00:00Z',
    updatedAt: '2026-11-26T08:00:00Z'
  });
  assert.equal(catClosed.closedAt, '2026-11-26T08:00:00Z');
  const catSnake = categorizeIssue({
    number: 162,
    title: 'Closed REST issue',
    state: 'closed',
    closed_at: '2026-11-25T10:00:00Z'
  });
  assert.equal(catSnake.closedAt, '2026-11-25T10:00:00Z');
  const catMissing = categorizeIssue({ number: 163, title: 'No closedAt', state: 'CLOSED' });
  assert.equal(catMissing.closedAt, null);

  // 3. parseIssueClosedAtMs & compareClosedIssuesDesc
  assert.equal(parseIssueClosedAtMs(catClosed), Date.parse('2026-11-26T08:00:00Z'));
  assert.equal(parseIssueClosedAtMs(catMissing), null);
  assert.ok(compareClosedIssuesDesc(catClosed, catSnake) < 0);
  assert.ok(compareClosedIssuesDesc(catSnake, catMissing) < 0);

  // 4. sortIssuesByGroupAndOrder & paginateGitHubIssues always sort closed issues descending by closedAt
  const mixed = [
    categorizeIssue({ number: 10, title: 'Open 10', state: 'OPEN', labels: ['P2'] }),
    categorizeIssue({ number: 20, title: 'Closed oldest', state: 'CLOSED', closedAt: '2026-11-01T10:00:00Z' }),
    categorizeIssue({ number: 30, title: 'Closed newest', state: 'CLOSED', closedAt: '2026-11-26T10:00:00Z' }),
    categorizeIssue({ number: 25, title: 'Closed middle', state: 'CLOSED', closedAt: '2026-11-20T10:00:00Z' }),
    categorizeIssue({ number: 40, title: 'Closed missing', state: 'CLOSED' })
  ];
  const sorted = sortIssuesByGroupAndOrder(mixed, { groupBy: 'priority', orderBy: 'number' });
  assert.deepEqual(sorted.map((i) => i.number), [10, 30, 25, 20, 40]);

  const pagedClosed = paginateGitHubIssues(mixed, { section: 'closed', page: 1, pageSize: 10 });
  assert.deepEqual(pagedClosed.items.map((i) => i.number), [30, 25, 20, 40]);

  // 5. Legacy .solony/issues.json fallback to updatedAt when closedAt is absent
  clearGitHubIssuesCache();
  const dir = mkdtempSync(join(tmpdir(), 'solony-closed-legacy-161-'));
  try {
    mkdirSync(join(dir, '.solony'), { recursive: true });
    writeFileSync(join(dir, '.solony', 'issues.json'), JSON.stringify([
      { number: 99, title: 'Legacy closed', state: 'CLOSED', updatedAt: '2026-11-15T12:00:00Z' }
    ]), 'utf8');
    const fetched = fetchGitHubIssues(dir, { nonBlocking: true });
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].closedAt, '2026-11-15T12:00:00Z');
  } finally {
    clearGitHubIssuesCache();
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); } catch { /* Windows handle release */ }
  }

  // 6. Failure Paths 1 & 2 (strict input validation)
  assert.throws(() => parseIssueClosedAtMs(/** @type {any} */ (null)), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => compareClosedIssuesDesc(/** @type {any} */ ([]), catClosed), { name: 'TypeError', message: /CRITICAL:/ });
  assert.throws(() => compareClosedIssuesDesc(catClosed, /** @type {any} */ ('bad')), { name: 'TypeError', message: /CRITICAL:/ });
});
