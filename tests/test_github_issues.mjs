import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  categorizeIssue,
  clearGitHubIssuesCache,
  closeGitHubIssue,
  refreshGitHubIssuesInBackground,
  enrichMilestonesWithIssues,
  extractIssueReferences,
  fetchGitHubIssues,
  getRepoRemoteInfo,
  hasCachedGitHubIssues,
  linkIssueToMilestone,
  normalizeSessionIssues,
  parseGitHubRemote
} from '../src/core/github-issues.mjs';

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

test('linkIssueToMilestone - Happy Path: links and unlinks issue tags in .solony/ROADMAP.md', () => {
  const tmp = createTempDir();
  try {
    const solonyDir = join(tmp, '.solony');
    mkdirSync(solonyDir, { recursive: true });

    const initialMd = [
      '# Workspace Roadmap',
      '',
      '- [ ] **[R1]** Core UI improvement',
      '  - [ ] **[R1.1]** Tab navigation',
      '- [ ] **[R2]** Storage hardening',
      ''
    ].join('\n');
    writeFileSync(join(solonyDir, 'ROADMAP.md'), initialMd, 'utf8');

    // Add issue #42 to R1.1
    linkIssueToMilestone(tmp, { milestoneId: 'R1.1', issueNumber: 42, action: 'add' });
    let parsed = linkIssueToMilestone(tmp, { milestoneId: 'R2', issueNumber: 99, action: 'add' });

    const r1 = parsed.find((p) => p.id === 'R1');
    const r11 = r1.subTasks.find((s) => s.id === 'R1.1');
    assert.ok(r11.title.includes('#42') || r11.description.includes('#42'));

    const r2 = parsed.find((p) => p.id === 'R2');
    assert.ok(r2.title.includes('#99'));

    // Remove issue #42 from R1.1
    parsed = linkIssueToMilestone(tmp, { milestoneId: 'R1.1', issueNumber: 42, action: 'remove' });
    const r1After = parsed.find((p) => p.id === 'R1');
    const r11After = r1After.subTasks.find((s) => s.id === 'R1.1');
    assert.ok(!r11After.title.includes('#42'));

    // Regression: #4 vs #42 prefix/substring collision & trailing date preservation
    writeFileSync(
      join(solonyDir, 'ROADMAP.md'),
      '# Roadmap\n\n- [ ] **[R1]** Engine [#42] *(2026-12-31 | Q4 2026)*\n',
      'utf8'
    );
    parsed = linkIssueToMilestone(tmp, { milestoneId: 'R1', issueNumber: 4, action: 'add' });
    assert.ok(parsed[0].title.includes('#42') && parsed[0].title.includes('#4'));
    assert.equal(parsed[0].targetDate, '2026-12-31');
    assert.equal(parsed[0].timeframe, 'Q4 2026');

    parsed = linkIssueToMilestone(tmp, { milestoneId: 'R1', issueNumber: 4, action: 'remove' });
    assert.ok(parsed[0].title.includes('#42'));
    assert.ok(!extractIssueReferences(parsed[0].title).includes(4));
    assert.equal(parsed[0].targetDate, '2026-12-31');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('linkIssueToMilestone - Failure Path 1: invalid arguments throw TypeError', () => {
  assert.throws(() => linkIssueToMilestone(null, { milestoneId: 'R1', issueNumber: 42 }), TypeError);
  assert.throws(() => linkIssueToMilestone('C:/test', { milestoneId: '', issueNumber: 42 }), TypeError);
  assert.throws(() => linkIssueToMilestone('C:/test', { milestoneId: 'R1', issueNumber: -1 }), TypeError);
});

test('linkIssueToMilestone - Failure Path 2: milestone not found throws Error', () => {
  const tmp = createTempDir();
  try {
    const solonyDir = join(tmp, '.solony');
    mkdirSync(solonyDir, { recursive: true });
    writeFileSync(join(solonyDir, 'ROADMAP.md'), '# Roadmap\n\n- [ ] **[R1]** Main\n', 'utf8');

    assert.throws(
      () => linkIssueToMilestone(tmp, { milestoneId: 'R999', issueNumber: 42 }),
      /Milestone with id 'R999' not found/
    );
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('enrichMilestonesWithIssues - Happy Path: correlates issues with roadmap items & computes stats', () => {
  const items = [
    {
      id: 'R1',
      title: 'Crash fix and memory bounds (#12)',
      status: 'IN_PROGRESS',
      subTasks: [
        { id: 'R1.1', title: 'Resolve memory leak GH-15', description: '' }
      ]
    },
    {
      id: 'R2',
      title: 'Documentation refresh',
      status: 'PLANNED',
      subTasks: []
    }
  ];

  const issues = [
    categorizeIssue({ number: 12, title: 'App crashes on exit', labels: ['bug'], state: 'OPEN' }),
    categorizeIssue({ number: 15, title: 'Memory limit configuration', labels: ['feature'], state: 'CLOSED' })
  ];

  const enriched = enrichMilestonesWithIssues(items, issues, { webUrl: 'https://github.com/owner/repo' });
  const r1 = enriched[0];
  assert.equal(r1.linkedIssues.length, 2);
  assert.equal(r1.issueStats.total, 2);
  assert.equal(r1.issueStats.open, 1);
  assert.equal(r1.issueStats.closed, 1);
  assert.equal(r1.issueStats.bugs, 1);
  assert.equal(r1.issueStats.features, 1);

  const r11 = r1.subTasks[0];
  assert.equal(r11.linkedIssues.length, 1);
  assert.equal(r11.linkedIssues[0].number, 15);
  assert.equal(r11.issueStats.features, 1);
});

test('enrichMilestonesWithIssues - Failure Path 1: non-array roadmapItems throws TypeError', () => {
  assert.throws(() => enrichMilestonesWithIssues(null, []), TypeError);
  assert.throws(() => enrichMilestonesWithIssues('not-array', []), TypeError);
});

test('enrichMilestonesWithIssues - Failure Path 2: non-array issues throws TypeError', () => {
  assert.throws(() => enrichMilestonesWithIssues([], null), TypeError);
  assert.throws(() => enrichMilestonesWithIssues([], {}), TypeError);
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

test('enrichMilestonesWithIssues (R13) - Happy Path & Failure Paths: flattens multi-issue activeAtomicProjects arrays on milestones and sub-tasks', () => {
  const enriched = enrichMilestonesWithIssues(
    [
      {
        id: 'R10',
        title: 'UI Polish',
        status: 'IN_PROGRESS',
        activeAtomicProjects: [
          { conversationId: 'c1', title: 'Task A', issue: '#33', issues: ['#33', '#34'] },
          { conversationId: 'c2', title: 'Task B', issue: '#35' }
        ],
        subTasks: [
          {
            id: 'R10.1',
            title: 'Popovers',
            done: true,
            activeAtomicProjects: [
              { conversationId: 'c3', title: 'Popover fix', issues: ['#36', '#37'] }
            ]
          }
        ]
      }
    ],
    [
      { number: 33, title: 'Z-index fix', state: 'OPEN', type: 'bug', url: 'https://github.com/o/r/issues/33', labels: ['bug'] },
      { number: 34, title: 'Quiet footer', state: 'CLOSED', type: 'feature', url: 'https://github.com/o/r/issues/34', labels: ['enhancement'] },
      { number: 35, title: 'Border tones', state: 'OPEN', type: 'feature', url: 'https://github.com/o/r/issues/35', labels: [] },
      { number: 36, title: 'Pulse ring', state: 'OPEN', type: 'bug', url: 'https://github.com/o/r/issues/36', labels: ['bug'] }
    ],
    { webUrl: 'https://github.com/o/r' }
  );

  assert.deepEqual(enriched[0].linkedIssues.map((i) => i.number), [33, 34, 35, 36, 37]);
  assert.deepEqual(enriched[0].subTasks[0].linkedIssues.map((i) => i.number), [36, 37]);

  assert.throws(() => enrichMilestonesWithIssues(null, []), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
  assert.throws(() => enrichMilestonesWithIssues([], null), {
    name: 'TypeError',
    message: /CRITICAL:/
  });
});

test('fetchGitHubIssues nonBlocking (R33 / #66) - Happy Path: cold cache serves .solony/issues.json immediately and hydrates gh in the background', async () => {
  clearGitHubIssuesCache();
  const root = createTempDir('solony-r33-issues-');
  try {
    mkdirSync(join(root, '.solony'), { recursive: true });
    writeFileSync(join(root, '.solony', 'issues.json'), JSON.stringify([{ number: 66, title: 'Local cached issue', state: 'OPEN' }]));
    let ghCallback = null;
    const deferredGh = (_file, _args, _opts, cb) => { ghCallback = cb; };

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
