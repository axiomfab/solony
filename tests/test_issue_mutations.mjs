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
  createWorkspaceIssue,
  listWorkspaceIssues,
  reopenWorkspaceIssue,
  updateWorkspaceIssue,
  validateIssueModelTag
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

// validateIssueModelTag
test('validateIssueModelTag - Happy Path & Failure Paths: normalizes tags and rejects invalid/unknown inputs', () => {
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  const res1 = validateIssueModelTag('hydrogen', models);
  assert.equal(res1.tag, 'hydrogen');
  assert.equal(res1.labelName, 'model:hydrogen');
  assert.equal(res1.resolvedModelId, 'gemini-4-hydrogen-medium');

  const res2 = validateIssueModelTag('[model:CARBON]', models);
  assert.equal(res2.labelName, 'model:carbon');
  assert.equal(res2.resolvedModelId, 'gemini-4-carbon-medium');

  assert.throws(() => validateIssueModelTag('', models), /CRITICAL: modelTag must be a non-empty/);
  assert.throws(() => validateIssueModelTag('default', models), /CRITICAL: modelTag must specify a concrete/);
  assert.throws(() => validateIssueModelTag('nonexistent-model', models), /CRITICAL: Unknown modelTag/);
});

// createWorkspaceIssue
test('createWorkspaceIssue - Happy Path: auto-creates missing model:<tag> label, creates issue, and refreshes .solony/issues.json', () => {
  const ws = makeIssueWorkspace();
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  try {
    /** @type {Array<{ cmd: string, args: string[] }>} */
    const calls = [];
    const execFn = (cmd, args) => {
      calls.push({ cmd, args });
      if (args[0] === 'label' && args[1] === 'create') {
        return '';
      }
      if (args[0] === 'issue' && args[1] === 'create') {
        return 'https://github.com/o/r/issues/112\n';
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify([
          { number: 112, title: 'Add model tag enforcement', state: 'OPEN', labels: [{ name: 'enhancement' }, { name: 'model:carbon' }], url: 'https://github.com/o/r/issues/112' }
        ]);
      }
      return '';
    };

    const res = createWorkspaceIssue(ws.root, {
      title: 'Add model tag enforcement',
      body: 'Details here',
      modelTag: 'carbon',
      labels: ['enhancement', 'model:hydrogen'],
      availableModels: models,
      execFn
    });

    assert.equal(res.modelLabel, 'model:carbon');
    assert.equal(res.resolvedModelId, 'gemini-4-carbon-medium');
    assert.equal(res.issue.number, 112);
    assert.equal(res.issue.recommendedModel, 'carbon');
    assert.equal(calls[0].args[0], 'label');
    assert.equal(calls[0].args[2], 'model:carbon');
    // Strips conflicting model:hydrogen from extra labels
    assert.ok(!calls[1].args.includes('model:hydrogen'));
    assert.ok(calls[1].args.includes('model:carbon'));
    const saved = JSON.parse(fs.readFileSync(ws.issuesFile, 'utf8'));
    assert.equal(saved.find((/** @type {{ number: number }} */ i) => i.number === 112).recommendedModel, 'carbon');
  } finally {
    ws.cleanup();
  }
});

test('createWorkspaceIssue - Failure Path 1 & 2: rejects invalid/unknown modelTag and aborts on gh label/create failure without touching issues.json', () => {
  const ws = makeIssueWorkspace();
  const models = [{ id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' }];
  try {
    assert.throws(
      () => createWorkspaceIssue(ws.root, { title: '', modelTag: 'hydrogen', availableModels: models }),
      /CRITICAL: params\.title/
    );
    assert.throws(
      () => createWorkspaceIssue(ws.root, { title: 'Valid', modelTag: 'unknown-tier', availableModels: models }),
      /CRITICAL: Unknown modelTag/
    );
    assert.throws(
      () => createWorkspaceIssue(ws.root, {
        title: 'Valid',
        modelTag: 'hydrogen',
        availableModels: models,
        execFn: (_cmd, args) => {
          if (args[0] === 'label') throw new Error('permission denied');
          return '';
        }
      }),
      /CRITICAL: Failed to ensure GitHub label 'model:hydrogen': permission denied/
    );
    assert.equal(fs.existsSync(ws.issuesFile), false);
  } finally {
    ws.cleanup();
  }
});

// updateWorkspaceIssue
test('updateWorkspaceIssue - Happy Path: swaps old model:* label for new model:<tag> and ignores already-exists label error', () => {
  const ws = makeIssueWorkspace();
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  try {
    fs.writeFileSync(
      ws.issuesFile,
      JSON.stringify([
        { number: 56, title: 'Old title', state: 'OPEN', type: 'feature', labels: ['enhancement', 'model:hydrogen'], url: 'https://github.com/o/r/issues/56' }
      ]),
      'utf8'
    );

    /** @type {Array<{ cmd: string, args: string[] }>} */
    const calls = [];
    const execFn = (cmd, args) => {
      calls.push({ cmd, args });
      if (args[0] === 'issue' && args[1] === 'view') {
        return JSON.stringify({ number: 56, title: 'Old title', state: 'OPEN', labels: [{ name: 'enhancement' }, { name: 'model:hydrogen' }] });
      }
      if (args[0] === 'label' && args[1] === 'create') {
        throw new Error('label "model:carbon" already exists');
      }
      if (args[0] === 'issue' && args[1] === 'edit') {
        return '';
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify([
          { number: 56, title: 'Expanded scope', state: 'OPEN', labels: [{ name: 'enhancement' }, { name: 'model:carbon' }], url: 'https://github.com/o/r/issues/56' }
        ]);
      }
      return '';
    };

    const res = updateWorkspaceIssue(ws.root, {
      issueNumber: 56,
      title: 'Expanded scope',
      modelTag: 'carbon',
      availableModels: models,
      execFn
    });

    assert.equal(res.modelLabel, 'model:carbon');
    assert.deepEqual(res.removedModelLabels, ['model:hydrogen']);
    assert.equal(res.issue.title, 'Expanded scope');
    assert.equal(res.issue.recommendedModel, 'carbon');
    const editCall = calls.find((c) => c.args[0] === 'issue' && c.args[1] === 'edit');
    assert.ok(editCall);
    assert.ok(editCall.args.includes('--add-label') && editCall.args.includes('model:carbon'));
    assert.ok(editCall.args.includes('--remove-label') && editCall.args.includes('model:hydrogen'));
  } finally {
    ws.cleanup();
  }
});

test('updateWorkspaceIssue - Failure Path 1 & 2: rejects empty patch, model:* in addLabels, and gh edit failures', () => {
  const ws = makeIssueWorkspace();
  const models = [{ id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' }];
  try {
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 56, availableModels: models }),
      /CRITICAL: At least one field/
    );
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 56, addLabels: ['model:hydrogen'], availableModels: models }),
      /CRITICAL: Use params\.modelTag instead of params\.addLabels/
    );
    assert.throws(
      () => updateWorkspaceIssue(ws.root, {
        issueNumber: 56,
        title: 'New title',
        availableModels: models,
        execFn: (_cmd, args) => {
          if (args[0] === 'issue' && args[1] === 'edit') throw new Error('not found');
          return '';
        }
      }),
      /CRITICAL: Failed to update GitHub issue #56: not found/
    );
  } finally {
    ws.cleanup();
  }
});
