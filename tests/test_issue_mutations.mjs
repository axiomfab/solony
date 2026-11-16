import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearGitHubIssuesCache,
  fetchGitHubIssues,
  refreshGitHubIssuesInBackground
} from '../src/core/github-issues.mjs';
import {
  ISSUE_FILTER_STATES,
  ISSUE_TYPES,
  closeWorkspaceIssue,
  listWorkspaceIssues,
  reopenWorkspaceIssue
} from '../src/core/issue-mutations.mjs';

/**
 * @returns {{ root: string, issuesFile: string, cleanup: () => void }}
 */
function makeIssueWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-iss-mut-')).replace(/\\/g, '/');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.solony'), { recursive: true });
  fs.writeFileSync(path.join(root, '.solony', 'workspace.json'), JSON.stringify({ name: 'IssueWS' }), 'utf8');
  return {
    root,
    issuesFile: path.join(root, '.solony', 'issues.json'),
    cleanup: () => {
      clearGitHubIssuesCache();
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

const SAMPLE_GH_ISSUES = [
  { number: 12, title: 'Fix crash on exit', state: 'OPEN', labels: [{ name: 'bug' }], url: 'https://github.com/o/r/issues/12' },
  { number: 56, title: 'Expand Solony MCP server', state: 'OPEN', labels: [{ name: 'enhancement' }], url: 'https://github.com/o/r/issues/56' },
  { number: 57, title: 'Legacy cleanup', state: 'CLOSED', labels: [], url: 'https://github.com/o/r/issues/57' }
];

// listWorkspaceIssues
test('listWorkspaceIssues - Happy Path: lists issues, computes counts, filters by state/type, and caches snapshot on forceRefresh', () => {
  const ws = makeIssueWorkspace();
  try {
    assert.deepEqual(ISSUE_FILTER_STATES, ['OPEN', 'CLOSED', 'ALL']);
    assert.deepEqual(ISSUE_TYPES, ['bug', 'feature', 'task']);

    const execFn = () => JSON.stringify(SAMPLE_GH_ISSUES);
    const all = listWorkspaceIssues(ws.root, { forceRefresh: true, execFn });
    assert.equal(all.issues.length, 3);
    assert.deepEqual(all.counts, { total: 3, open: 2, closed: 1, bugs: 1, features: 1, tasks: 1 });
    assert.equal(fs.existsSync(ws.issuesFile), true);

    const openFeatures = listWorkspaceIssues(ws.root, { state: 'open', type: 'feature', execFn });
    assert.deepEqual(openFeatures.issues.map((i) => i.number), [56]);
    assert.equal(openFeatures.counts.total, 3);

    const closedOnly = listWorkspaceIssues(ws.root, { state: 'CLOSED', execFn });
    assert.deepEqual(closedOnly.issues.map((i) => i.number), [57]);
  } finally {
    ws.cleanup();
  }
});

test('listWorkspaceIssues - Failure Path 1 & 2: rejects invalid filters/options and uninitialized workspace', () => {
  const ws = makeIssueWorkspace();
  try {
    assert.throws(() => listWorkspaceIssues(ws.root, /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (null))), TypeError);
    assert.throws(() => listWorkspaceIssues(ws.root, { state: /** @type {'OPEN'} */ ('MERGED') }), /CRITICAL: options\.state/);
    assert.throws(() => listWorkspaceIssues(ws.root, { type: /** @type {'bug'} */ ('epic') }), /CRITICAL: options\.type/);
    assert.throws(() => listWorkspaceIssues(ws.root, { forceRefresh: /** @type {boolean} */ (/** @type {unknown} */ ('true')) }), /CRITICAL: options\.forceRefresh/);
    assert.throws(() => listWorkspaceIssues('', {}), /CRITICAL: workspacePath must be a non-empty string/);
  } finally {
    ws.cleanup();
  }
});

// closeWorkspaceIssue
test('closeWorkspaceIssue - Happy Path: invokes gh issue close with comment and updates .solony/issues.json immediately', () => {
  const ws = makeIssueWorkspace();
  try {
    fs.writeFileSync(
      ws.issuesFile,
      JSON.stringify([
        { number: 56, title: 'Expand Solony MCP server', state: 'OPEN', type: 'feature', labels: ['enhancement'], url: 'https://github.com/o/r/issues/56' }
      ], null, 2),
      'utf8'
    );

    /** @type {Array<{ cmd: string, args: string[] }>} */
    const calls = [];
    const execFn = (cmd, args) => {
      calls.push({ cmd, args });
      if (args[0] === 'issue' && args[1] === 'list') {
        // Return stale OPEN from read-replica to verify state: CLOSED override
        return JSON.stringify([{ number: 56, title: 'Expand Solony MCP server', state: 'OPEN', labels: ['enhancement'], url: 'https://github.com/o/r/issues/56' }]);
      }
      return '';
    };

    const res = closeWorkspaceIssue(ws.root, { issueNumber: '#56', comment: 'Shipped in R25.', execFn });
    assert.equal(calls[0].cmd, 'gh');
    assert.deepEqual(calls[0].args, ['issue', 'close', '56', '--comment', 'Shipped in R25.']);
    assert.equal(res.issue.number, 56);
    assert.equal(res.issue.state, 'CLOSED');
    assert.equal(res.comment, 'Shipped in R25.');

    const saved = JSON.parse(fs.readFileSync(ws.issuesFile, 'utf8'));
    assert.equal(saved[0].state, 'CLOSED');
    assert.equal(saved[0].type, 'feature');
  } finally {
    ws.cleanup();
  }
});

test('closeWorkspaceIssue - Failure Path 1 & 2: rejects invalid issueNumber/comment and aborts without mutating issues.json on gh failure', () => {
  const ws = makeIssueWorkspace();
  try {
    fs.writeFileSync(ws.issuesFile, JSON.stringify([{ number: 56, title: 'MCP', state: 'OPEN' }]), 'utf8');
    assert.throws(() => closeWorkspaceIssue(ws.root, { issueNumber: 0 }), /CRITICAL/);
    assert.throws(() => closeWorkspaceIssue(ws.root, { issueNumber: '#56, #57' }), /CRITICAL: issueNumber must reference exactly one/);
    assert.throws(() => closeWorkspaceIssue(ws.root, { issueNumber: 56, comment: /** @type {string} */ (/** @type {unknown} */ (42)) }), /CRITICAL: params\.comment/);
    assert.throws(
      () => closeWorkspaceIssue(ws.root, {
        issueNumber: 56,
        execFn: () => { throw new Error('gh auth required'); }
      }),
      /CRITICAL: Failed to close GitHub issue #56: gh auth required/
    );
    const saved = JSON.parse(fs.readFileSync(ws.issuesFile, 'utf8'));
    assert.equal(saved[0].state, 'OPEN');
  } finally {
    ws.cleanup();
  }
});

// reopenWorkspaceIssue
test('reopenWorkspaceIssue - Happy Path: invokes gh issue reopen and flips state back to OPEN in .solony/issues.json', () => {
  const ws = makeIssueWorkspace();
  try {
    fs.writeFileSync(
      ws.issuesFile,
      JSON.stringify([{ number: 56, title: 'MCP', state: 'CLOSED', type: 'feature', labels: ['enhancement'] }]),
      'utf8'
    );

    /** @type {Array<string[]>} */
    const calls = [];
    const execFn = (_cmd, args) => {
      calls.push(args);
      return '';
    };

    const res = reopenWorkspaceIssue(ws.root, { issueNumber: 56, comment: 'Follow-up needed', execFn });
    assert.deepEqual(calls[0], ['issue', 'reopen', '56', '--comment', 'Follow-up needed']);
    assert.equal(res.issue.state, 'OPEN');
    const saved = JSON.parse(fs.readFileSync(ws.issuesFile, 'utf8'));
    assert.equal(saved[0].state, 'OPEN');
  } finally {
    ws.cleanup();
  }
});

test('reopenWorkspaceIssue - Failure Path 1 & 2: rejects invalid args and preserves CLOSED state on gh failure', () => {
  const ws = makeIssueWorkspace();
  try {
    fs.writeFileSync(ws.issuesFile, JSON.stringify([{ number: 56, title: 'MCP', state: 'CLOSED' }]), 'utf8');
    assert.throws(() => reopenWorkspaceIssue(ws.root, { issueNumber: 'not-a-num' }), /CRITICAL/);
    assert.throws(() => reopenWorkspaceIssue(ws.root, { issueNumber: 56, execFn: /** @type {Function} */ (/** @type {unknown} */ ('gh')) }), /CRITICAL: params\.execFn/);
    assert.throws(
      () => reopenWorkspaceIssue(ws.root, {
        issueNumber: 56,
        execFn: () => { throw new Error('network down'); }
      }),
      /CRITICAL: Failed to reopen GitHub issue #56: network down/
    );
    const saved = JSON.parse(fs.readFileSync(ws.issuesFile, 'utf8'));
    assert.equal(saved[0].state, 'CLOSED');
  } finally {
    ws.cleanup();
  }
});

// Cross-process cache sync: fetchGitHubIssues reflects .solony/issues.json updates immediately before 60s TTL
test('fetchGitHubIssues - Happy Path: merges external .solony/issues.json mutations immediately before CACHE_TTL_MS expires', async () => {
  const ws = makeIssueWorkspace();
  const remoteInfo = { host: 'github.com', owner: 'o', repo: 'r', webUrl: 'https://github.com/o/r' };
  const fakeGh = (_f, _a, _o, cb) => setImmediate(() => cb(null, JSON.stringify([
    { number: 56, title: 'Expand MCP', state: 'OPEN', labels: ['enhancement'], url: 'https://github.com/o/r/issues/56' }
  ])));

  try {
    await refreshGitHubIssuesInBackground(ws.root, { remoteInfo, execFileFn: fakeGh });
    const initial = fetchGitHubIssues(ws.root, { remoteInfo });
    assert.equal(initial[0].state, 'OPEN');

    // Simulate separate MCP process writing .solony/issues.json (without touching this process's issuesCache)
    fs.writeFileSync(
      ws.issuesFile,
      JSON.stringify([{ number: 56, title: 'Expand MCP', state: 'CLOSED', type: 'feature', labels: ['enhancement'] }]),
      'utf8'
    );
    const futureSec = Date.now() / 1000 + 5;
    fs.utimesSync(ws.issuesFile, futureSec, futureSec);

    const afterClose = fetchGitHubIssues(ws.root, { remoteInfo });
    assert.equal(afterClose[0].state, 'CLOSED');
    assert.equal(afterClose[0].url, 'https://github.com/o/r/issues/56');

    // Reopen externally on disk and bump mtime again
    fs.writeFileSync(
      ws.issuesFile,
      JSON.stringify([{ number: 56, title: 'Expand MCP', state: 'OPEN', type: 'feature', labels: ['enhancement'] }]),
      'utf8'
    );
    fs.utimesSync(ws.issuesFile, futureSec + 5, futureSec + 5);

    const afterReopen = fetchGitHubIssues(ws.root, { remoteInfo });
    assert.equal(afterReopen[0].state, 'OPEN');
  } finally {
    ws.cleanup();
  }
});
