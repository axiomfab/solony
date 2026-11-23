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
  ISSUE_SORT_VALUES,
  ISSUE_TYPES,
  closeWorkspaceIssue,
  createWorkspaceIssue,
  listWorkspaceIssues,
  reopenWorkspaceIssue,
  updateWorkspaceIssue,
  validateIssueBundle,
  validateIssueModelTag,
  validateIssuePriority,
  validateIssueWave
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

// #114: validateIssueWave & validateIssueBundle + wave/bundle create, update, and list
test('validateIssueWave & validateIssueBundle (#114) - Happy Path & Failure Paths', () => {
  assert.deepEqual(validateIssueWave(1), { wave: '1', waveNumber: 1, labelName: 'wave:1' });
  assert.deepEqual(validateIssueWave('wave:12'), { wave: '12', waveNumber: 12, labelName: 'wave:12' });
  assert.deepEqual(validateIssueWave('[wave:3]'), { wave: '3', waveNumber: 3, labelName: 'wave:3' });

  assert.throws(() => validateIssueWave(0), /CRITICAL: wave must be a positive integer/);
  assert.throws(() => validateIssueWave('wave:1a'), /CRITICAL: wave 'wave:1a' must be a positive integer/);
  assert.throws(() => validateIssueWave(/** @type {any} */ (true)), /CRITICAL: wave must be a positive integer/);

  assert.deepEqual(validateIssueBundle('When-UI'), { bundle: 'when-ui', labelName: 'bundle:when-ui' });
  assert.deepEqual(validateIssueBundle('bundle:cards_v2'), { bundle: 'cards_v2', labelName: 'bundle:cards_v2' });
  assert.deepEqual(validateIssueBundle('[bundle:nav.bar]'), { bundle: 'nav.bar', labelName: 'bundle:nav.bar' });

  assert.throws(() => validateIssueBundle(''), /CRITICAL: bundle must be a non-empty single-line string/);
  assert.throws(() => validateIssueBundle('invalid slug!'), /CRITICAL: bundle 'invalid slug!' has invalid slug syntax/);
});

test('createWorkspaceIssue, updateWorkspaceIssue & listWorkspaceIssues (#114) - Happy Path & Failure Paths for wave:<INTEGER> and bundle:<slug>', () => {
  const ws = makeIssueWorkspace();
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  try {
    assert.deepEqual(ISSUE_SORT_VALUES, ['default', 'wave']);
    /** @type {Array<string[]>} */
    const calls = [];
    let liveIssues = [
      { number: 121, title: 'Parser part', state: 'OPEN', labels: [{ name: 'wave:2' }, { name: 'bundle:when-ui' }, { name: 'model:hydrogen' }], url: 'https://github.com/o/r/issues/121' }
    ];
    const execFn = (_cmd, args) => {
      calls.push(args);
      if (args[0] === 'label' && args[1] === 'create') return '';
      if (args[0] === 'issue' && args[1] === 'create') {
        liveIssues.push({
          number: 122,
          title: 'UI dropdown part',
          state: 'OPEN',
          labels: [{ name: 'enhancement' }, { name: 'model:carbon' }, { name: 'wave:1' }, { name: 'bundle:when-ui' }],
          url: 'https://github.com/o/r/issues/122'
        });
        return 'https://github.com/o/r/issues/122\n';
      }
      if (args[0] === 'issue' && args[1] === 'view') {
        return JSON.stringify(liveIssues[0]);
      }
      if (args[0] === 'issue' && args[1] === 'edit') {
        liveIssues[0] = {
          number: 121,
          title: 'Parser part',
          state: 'OPEN',
          labels: [{ name: 'wave:1' }, { name: 'model:hydrogen' }],
          url: 'https://github.com/o/r/issues/121'
        };
        return '';
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify(liveIssues);
      }
      return '';
    };

    const created = createWorkspaceIssue(ws.root, {
      title: 'UI dropdown part',
      modelTag: 'carbon',
      wave: 1,
      bundle: 'When-UI',
      labels: ['enhancement', 'wave:9', 'bundle:other'],
      availableModels: models,
      execFn
    });
    assert.equal(created.waveLabel, 'wave:1');
    assert.equal(created.bundleLabel, 'bundle:when-ui');
    assert.equal(created.issue.wave, '1');
    assert.equal(created.issue.bundle, 'when-ui');

    // Verify listWorkspaceIssues sorts by wave, filters by wave/bundle, and returns bundle summary
    const listed = listWorkspaceIssues(ws.root, { state: 'OPEN', sortBy: 'wave', execFn });
    assert.deepEqual(listed.issues.map((i) => i.number), [122, 121]);
    assert.equal(listed.bundles.length, 1);
    assert.equal(listed.bundles[0].bundle, 'when-ui');
    assert.equal(listed.bundles[0].wave, '1');
    assert.equal(listed.bundles[0].recommendedModel, 'carbon');

    const wave1Only = listWorkspaceIssues(ws.root, { wave: 1, execFn });
    assert.deepEqual(wave1Only.issues.map((i) => i.number), [122]);
    const bundleOnly = listWorkspaceIssues(ws.root, { bundle: 'bundle:when-ui', execFn });
    assert.deepEqual(bundleOnly.issues.map((i) => i.number), [121, 122]);

    // Swap wave:2 -> wave:1 on #121, then clear bundle via null
    const updated = updateWorkspaceIssue(ws.root, {
      issueNumber: 121,
      wave: 1,
      bundle: null,
      availableModels: models,
      execFn
    });
    assert.equal(updated.waveLabel, 'wave:1');
    assert.deepEqual(updated.removedWaveLabels, ['wave:2']);
    assert.equal(updated.bundleLabel, null);
    assert.deepEqual(updated.removedBundleLabels, ['bundle:when-ui']);

    // Failure Paths: invalid wave/bundle/sortBy filters and wave:*/bundle:* in addLabels
    assert.throws(() => listWorkspaceIssues(ws.root, { wave: 0, execFn }), /CRITICAL: options\.wave/);
    assert.throws(() => listWorkspaceIssues(ws.root, { sortBy: /** @type {any} */ ('priority'), execFn }), /CRITICAL: options\.sortBy/);
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 121, addLabels: ['wave:3'], availableModels: models }),
      /CRITICAL: Use params\.wave instead of params\.addLabels/
    );
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 121, addLabels: ['bundle:ui'], availableModels: models }),
      /CRITICAL: Use params\.bundle instead of params\.addLabels/
    );
  } finally {
    ws.cleanup();
  }
});

test('REST PATCH/POST/GET issue mutations (#121) - create, update, close, and reopen use GitHub REST API with 0 GraphQL calls when remoteInfo is known', () => {
  const ws = makeIssueWorkspace();
  const remoteInfo = { host: 'github.com', owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' }
  ];
  try {
    /** @type {Array<{ args: string[], input?: string }>} */
    const calls = [];
    const execFn = (_cmd, args, opts) => {
      calls.push({ args, input: opts?.input });
      if (args[0] === 'label' && args[1] === 'create') return '';
      if (args[0] === 'api' && args[1] === '-X' && args[2] === 'POST' && args[3] === 'repos/axiomfab/solony/issues') {
        const body = JSON.parse(opts.input);
        return JSON.stringify({
          number: 130,
          title: body.title,
          state: 'open',
          html_url: 'https://github.com/axiomfab/solony/issues/130',
          labels: body.labels.map((name) => ({ name }))
        });
      }
      if (args[0] === 'api' && args[1] === 'repos/axiomfab/solony/issues/130') {
        return JSON.stringify({
          number: 130,
          title: 'REST issue',
          state: 'open',
          labels: [{ name: 'bug' }, { name: 'model:hydrogen' }]
        });
      }
      if (args[0] === 'api' && args[1] === '-X' && args[2] === 'PATCH' && args[3] === 'repos/axiomfab/solony/issues/130') {
        if (opts?.input) {
          const patch = JSON.parse(opts.input);
          return JSON.stringify({
            number: 130,
            title: patch.title || 'REST issue',
            state: 'open',
            html_url: 'https://github.com/axiomfab/solony/issues/130',
            labels: (patch.labels || []).map((name) => ({ name }))
          });
        }
        const stateFlag = args.find((a) => a.startsWith('state='));
        const st = stateFlag ? stateFlag.split('=')[1] : 'closed';
        return JSON.stringify({
          number: 130,
          title: 'REST issue updated',
          state: st,
          html_url: 'https://github.com/axiomfab/solony/issues/130',
          labels: [{ name: 'bug' }, { name: 'model:neon' }]
        });
      }
      if (args[0] === 'api' && args[1] === '-X' && args[2] === 'POST' && args[3] === 'repos/axiomfab/solony/issues/130/comments') {
        return '{"id":1}';
      }
      throw new Error(`Unexpected gh invocation: ${args.join(' ')}`);
    };

    const created = createWorkspaceIssue(ws.root, {
      title: 'REST issue',
      body: 'Created via REST',
      modelTag: 'hydrogen',
      labels: ['bug'],
      availableModels: models,
      remoteInfo,
      execFn
    });
    assert.equal(created.issue.number, 130);
    assert.equal(created.issue.recommendedModel, 'hydrogen');

    const updated = updateWorkspaceIssue(ws.root, {
      issueNumber: 130,
      title: 'REST issue updated',
      modelTag: 'neon',
      availableModels: models,
      remoteInfo,
      execFn
    });
    assert.equal(updated.issue.title, 'REST issue updated');
    assert.equal(updated.issue.recommendedModel, 'neon');
    assert.deepEqual(updated.removedModelLabels, ['model:hydrogen']);

    const closed = closeWorkspaceIssue(ws.root, {
      issueNumber: 130,
      comment: 'Closing via REST',
      remoteInfo,
      execFn
    });
    assert.equal(closed.issue.state, 'CLOSED');

    const reopened = reopenWorkspaceIssue(ws.root, {
      issueNumber: 130,
      remoteInfo,
      execFn
    });
    assert.equal(reopened.issue.state, 'OPEN');

    // Verify 0 GraphQL calls across all 4 mutations
    assert.equal(calls.some((c) => c.args[0] === 'issue'), false, 'must not invoke GraphQL-backed gh issue subcommands');
    assert.equal(calls.some((c) => c.args[1] === 'graphql'), false, 'must not invoke gh api graphql during mutations');
  } finally {
    ws.cleanup();
  }
});

test('validateIssuePriority (#118) - Happy Path & Failure Paths 1 & 2', () => {
  assert.deepEqual(validateIssuePriority('P0'), { priority: 'P0', labelName: 'P0' });
  assert.deepEqual(validateIssuePriority('p2'), { priority: 'P2', labelName: 'P2' });
  assert.deepEqual(validateIssuePriority('priority:P3'), { priority: 'P3', labelName: 'P3' });
  assert.deepEqual(validateIssuePriority('[P4]'), { priority: 'P4', labelName: 'P4' });

  // Failure Path 1: non-string / empty
  assert.throws(() => validateIssuePriority(/** @type {any} */ (2)), {
    name: 'TypeError',
    message: /CRITICAL: priority must be one of P0, P1, P2, P3, P4\./
  });
  // Failure Path 2: out-of-range value
  assert.throws(() => validateIssuePriority('P5'), {
    name: 'TypeError',
    message: /CRITICAL: priority 'P5' must be one of P0, P1, P2, P3, P4\./
  });
});

test('createWorkspaceIssue, updateWorkspaceIssue & listWorkspaceIssues priority P0-P4 (#118) - Happy Path & Failure Paths', () => {
  const ws = makeIssueWorkspace();
  try {
    const models = [{ id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' }];
    const remoteInfo = { owner: 'axiomfab', repo: 'solony', webUrl: 'https://github.com/axiomfab/solony' };
    const createdLabels = [];
    let currentLabels = [];

    const execFn = (_cmd, args, opts) => {
      if (args[0] === 'label' && args[1] === 'create') {
        createdLabels.push(args[2]);
        return '';
      }
      if (args[0] === 'api' && args[1] === '-X' && args[2] === 'POST' && args[3] === 'repos/axiomfab/solony/issues') {
        const body = JSON.parse(opts.input);
        currentLabels = body.labels;
        return JSON.stringify({
          number: 140,
          title: body.title,
          state: 'open',
          html_url: 'https://github.com/axiomfab/solony/issues/140',
          labels: currentLabels.map((name) => ({ name }))
        });
      }
      if (args[0] === 'api' && args[1] === 'repos/axiomfab/solony/issues/140') {
        return JSON.stringify({
          number: 140,
          title: 'Priority test issue',
          state: 'open',
          labels: currentLabels.map((name) => ({ name }))
        });
      }
      if (args[0] === 'api' && args[1] === '-X' && args[2] === 'PATCH' && args[3] === 'repos/axiomfab/solony/issues/140') {
        const body = JSON.parse(opts.input);
        if (Array.isArray(body.labels)) currentLabels = body.labels;
        return JSON.stringify({
          number: 140,
          title: 'Priority test issue',
          state: 'open',
          html_url: 'https://github.com/axiomfab/solony/issues/140',
          labels: currentLabels.map((name) => ({ name }))
        });
      }
      throw new Error(`Unexpected gh invocation: ${args.join(' ')}`);
    };

    // Create with priority: 'P2' auto-creates P2 label and sets issue.priority = 'P2'
    const created = createWorkspaceIssue(ws.root, {
      title: 'Priority test issue',
      modelTag: 'neon',
      priority: 'P2',
      labels: ['enhancement'],
      availableModels: models,
      remoteInfo,
      execFn
    });
    assert.equal(created.priorityLabel, 'P2');
    assert.equal(created.issue.priority, 'P2');
    assert.deepEqual(created.issue.displayLabels, ['enhancement']);
    assert.ok(createdLabels.includes('P2'));

    // Update swaps P2 -> P1 atomically and auto-creates P1
    const swapped = updateWorkspaceIssue(ws.root, {
      issueNumber: 140,
      priority: 'P1',
      availableModels: models,
      remoteInfo,
      execFn
    });
    assert.equal(swapped.priorityLabel, 'P1');
    assert.deepEqual(swapped.removedPriorityLabels, ['P2']);
    assert.equal(swapped.issue.priority, 'P1');
    assert.ok(createdLabels.includes('P1'));

    // List filters by priority
    const listedP1 = listWorkspaceIssues(ws.root, { priority: 'P1', execFn: () => '' });
    assert.equal(listedP1.issues.length, 1);
    assert.equal(listedP1.issues[0].number, 140);
    const listedP0 = listWorkspaceIssues(ws.root, { priority: 'P0', execFn: () => '' });
    assert.equal(listedP0.issues.length, 0);

    // Clear priority with priority: null
    const cleared = updateWorkspaceIssue(ws.root, {
      issueNumber: 140,
      priority: null,
      availableModels: models,
      remoteInfo,
      execFn
    });
    assert.equal(cleared.priorityLabel, null);
    assert.deepEqual(cleared.removedPriorityLabels, ['P1']);
    assert.equal(cleared.issue.priority, null);

    // Failure Path: conflicting priority + addLabels priority throws TypeError
    assert.throws(() => updateWorkspaceIssue(ws.root, {
      issueNumber: 140,
      priority: 'P0',
      addLabels: ['P3'],
      remoteInfo,
      execFn
    }), {
      name: 'TypeError',
      message: /CRITICAL: Use params\.priority instead of params\.addLabels/
    });
  } finally {
    ws.cleanup();
  }
});

test('updateWorkspaceIssue (#127) - Happy Path & Failure Paths: clears model:* label when modelTag is null', () => {
  const ws = makeIssueWorkspace();
  fs.writeFileSync(ws.issuesFile, JSON.stringify([
    { number: 127, title: 'Clear model label', state: 'OPEN', labels: ['bug', 'model:neon', 'P2'] }
  ]), 'utf8');
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  try {
    const calls = [];
    const execFn = (cmd, args) => {
      calls.push([cmd, ...args]);
      if (args[0] === 'issue' && args[1] === 'view') {
        return JSON.stringify({
          number: 127,
          title: 'Clear model label',
          state: 'OPEN',
          labels: [{ name: 'bug' }, { name: 'model:neon' }, { name: 'P2' }]
        });
      }
      if (args[0] === 'issue' && args[1] === 'edit') return '';
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify([
          { number: 127, title: 'Clear model label', state: 'OPEN', labels: [{ name: 'bug' }, { name: 'P2' }] }
        ]);
      }
      throw new Error(`Unexpected gh invocation: ${args.join(' ')}`);
    };

    const cleared = updateWorkspaceIssue(ws.root, {
      issueNumber: 127,
      modelTag: null,
      availableModels: models,
      execFn
    });
    assert.equal(cleared.modelLabel, null);
    assert.deepEqual(cleared.removedModelLabels, ['model:neon']);
    assert.equal(cleared.issue.recommendedModel, null);
    assert.ok(
      calls.some((c) => c[1] === 'issue' && c[2] === 'edit' && c.includes('--remove-label') && c.includes('model:neon')),
      'Expected gh issue edit --remove-label model:neon'
    );

    // Failure Path 1 & 2: invalid issueNumber and unknown modelTag throw
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 0, modelTag: null, execFn }),
      /CRITICAL: Issue number must be a positive integer/
    );
    assert.throws(
      () => updateWorkspaceIssue(ws.root, { issueNumber: 127, modelTag: 'unknown-model-xyz', availableModels: models, execFn }),
      /CRITICAL: Unknown modelTag/
    );
  } finally {
    ws.cleanup();
  }
});
