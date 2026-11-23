import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../src/mcp/tool-schemas.mjs';
import { executeToolCall, handleMessage, startStdioServer, PROTOCOL_VERSION } from '../src/mcp/solony-mcp-server.mjs';
import { clearGitHubIssuesCache } from '../src/core/github-issues.mjs';

const CONV_ID = 'conv-mcp-srv-0001';
const SERVER_PATH = fileURLToPath(new URL('../src/mcp/solony-mcp-server.mjs', import.meta.url));

const SESSION_TOOL_NAMES = new Set([
  'solony_get_session',
  'solony_attach_issue',
  'solony_detach_issue',
  'solony_update_session',
  'solony_set_progress'
]);

/**
 * @returns {{ root: string, annotationsDir: string, sessionFile: string, roadmapFile: string, issuesFile: string, ctx: { annotationsDir: string, nowMs: number }, cleanup: () => void }}
 */
function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-mcp-')).replace(/\\/g, '/');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.solony', 'sessions'), { recursive: true });
  const annotationsDir = path.join(root, 'annotations').replace(/\\/g, '/');
  fs.mkdirSync(annotationsDir, { recursive: true });
  fs.writeFileSync(
    path.join(root, '.solony', 'workspace.json'),
    JSON.stringify({ schemaVersion: '0.2.0', workspaceId: 'mcp-ws', name: 'MCP WS', enabled: true, roadmap: [] }, null, 2)
  );
  const roadmapFile = path.join(root, '.solony', 'ROADMAP.md');
  fs.writeFileSync(
    roadmapFile,
    [
      '# MCP WS — Workspace Roadmap',
      '',
      '- [x] **[R1]** Initial Setup [#1]',
      '- [ ] **[R2]** MCP Expansion [#56]',
      '  - [ ] **[R2.1]** Roadmap Tools [#56]',
      ''
    ].join('\n'),
    'utf8'
  );
  const issuesFile = path.join(root, '.solony', 'issues.json');
  fs.writeFileSync(
    issuesFile,
    JSON.stringify([
      { number: 1, title: 'Setup', state: 'CLOSED', labels: [] },
      { number: 56, title: 'Expand Solony MCP server', state: 'OPEN', labels: ['enhancement'] }
    ], null, 2),
    'utf8'
  );
  const sessionFile = path.join(root, '.solony', 'sessions', `${CONV_ID}.json`);
  fs.writeFileSync(sessionFile, JSON.stringify({
    schemaVersion: '0.2.0',
    conversationId: CONV_ID,
    workspaceRoot: root,
    tier: 'ATOMIC',
    title: 'MCP server work',
    roadmapItemId: 'R20',
    issue: null,
    issues: [],
    status: 'IN_PROGRESS',
    git: { branch: 'feat/r20', uncommittedFiles: 0 }
  }));
  return {
    root,
    annotationsDir,
    sessionFile,
    roadmapFile,
    issuesFile,
    ctx: { annotationsDir, nowMs: 1_700_000_000_000 },
    cleanup: () => {
      clearGitHubIssuesCache();
      fs.rmSync(root, { recursive: true, force: true });
    }
  };
}

/** @param {string} file */
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('TOOLS - exposes the 19 Solony tools without destructive Git tools', () => {
  const names = TOOLS.map((t) => t.name).sort();
  assert.deepEqual(names, [
    'solony_add_roadmap_item',
    'solony_attach_issue',
    'solony_close_issue',
    'solony_create_issue',
    'solony_detach_issue',
    'solony_get_available_models',
    'solony_get_roadmap',
    'solony_get_session',
    'solony_get_workspace_config',
    'solony_link_roadmap_issue',
    'solony_list_issues',
    'solony_reopen_issue',
    'solony_set_progress',
    'solony_set_roadmap_model',
    'solony_set_roadmap_status',
    'solony_set_roadmap_wave',
    'solony_update_issue',
    'solony_update_session',
    'solony_update_workspace_config'
  ]);
  for (const tool of TOOLS) {
    if (tool.name === 'solony_get_available_models') {
      assert.deepEqual(tool.inputSchema.required, []);
    } else {
      assert.ok(tool.inputSchema.required.includes('workspacePath'));
    }
    if (SESSION_TOOL_NAMES.has(tool.name)) {
      assert.ok(tool.inputSchema.required.includes('conversationId'));
    } else {
      assert.equal(tool.inputSchema.required.includes('conversationId'), false);
    }
    assert.doesNotMatch(tool.name, /(merge|push|prune|commit)/);
  }
});

// executeToolCall: solony_get_session
test('executeToolCall solony_get_session - Happy Path: returns summarized session', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('solony_get_session', { workspacePath: ws.root, conversationId: CONV_ID }, ws.ctx);
    assert.equal(res.session.roadmapItemId, 'R20');
    assert.equal(res.session.workspaceRoot, undefined);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_get_session - Failure Path: missing required args', () => {
  assert.throws(() => executeToolCall('solony_get_session', { conversationId: CONV_ID }), /CRITICAL: Missing required argument\(s\) for solony_get_session: workspacePath/);
});

test('executeToolCall solony_get_session - Failure Path: unknown session', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_get_session', { workspacePath: ws.root, conversationId: 'nope' }), /CRITICAL: Session file not found/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_attach_issue
test('executeToolCall solony_attach_issue - Happy Path: attaches issue via prefixed tool name', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('mcp_solony_solony_attach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: 8 }, ws.ctx);
    assert.deepEqual(res.session.issues, ['#8']);
    assert.equal(res.session.issuesExplicit, false);
    assert.equal(res.session.annotationTitle, '[R20][#8] MCP server work');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_attach_issue - Failure Path: unsupported argument', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_attach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: 8, issue: 9 }, ws.ctx), /CRITICAL: Unsupported argument\(s\) for solony_attach_issue: issue/);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_attach_issue - Failure Path: invalid issue value', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_attach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: 0 }, ws.ctx), /CRITICAL/);
    assert.deepEqual(readJson(ws.sessionFile).issues, []);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_detach_issue
test('executeToolCall solony_detach_issue - Happy Path: detaches attached issue', () => {
  const ws = makeWorkspace();
  try {
    executeToolCall('solony_attach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: ['#8', '#9'] }, ws.ctx);
    const res = executeToolCall('solony_detach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: '#8' }, ws.ctx);
    assert.deepEqual(res.session.issues, ['#9']);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_detach_issue - Failure Path: issue not attached', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_detach_issue', { workspacePath: ws.root, conversationId: CONV_ID, issues: 5 }, ws.ctx), /not attached/);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_detach_issue - Failure Path: missing issues argument', () => {
  assert.throws(() => executeToolCall('solony_detach_issue', { workspacePath: 'x', conversationId: CONV_ID }), /Missing required argument\(s\) for solony_detach_issue: issues/);
});

// executeToolCall: solony_update_session
test('executeToolCall solony_update_session - Happy Path: updates title and unlinks roadmap', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('solony_update_session', { workspacePath: ws.root, conversationId: CONV_ID, title: 'Renamed', roadmapItemId: null }, ws.ctx);
    assert.equal(res.session.title, 'Renamed');
    assert.equal(res.session.roadmapItemId, null);
    assert.equal(res.session.annotationTitle, 'Renamed');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_update_session - Failure Path: no fields to update', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_update_session', { workspacePath: ws.root, conversationId: CONV_ID }, ws.ctx), /CRITICAL: patch must include at least one/);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_update_session - Failure Path: invalid tier', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_update_session', { workspacePath: ws.root, conversationId: CONV_ID, tier: 'CLUSTER' }, ws.ctx), /CRITICAL: tier/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_set_progress
test('executeToolCall solony_set_progress - Happy Path: writes AGENT_MCP progress', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('solony_set_progress', { workspacePath: ws.root, conversationId: CONV_ID, percent: 40, status: 'IN_PROGRESS', reason: 'Server scaffolded' }, ws.ctx);
    assert.deepEqual(res.session.progress, { percent: 40, status: 'IN_PROGRESS', reason: 'Server scaffolded', source: 'AGENT_MCP', updatedAtMs: 1_700_000_000_000 });
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_set_progress - Failure Path: string percent', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_set_progress', { workspacePath: ws.root, conversationId: CONV_ID, percent: '40', status: 'IN_PROGRESS', reason: 'r' }, ws.ctx), RangeError);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_set_progress - Failure Path: missing reason', () => {
  assert.throws(() => executeToolCall('solony_set_progress', { workspacePath: 'x', conversationId: CONV_ID, percent: 40, status: 'IN_PROGRESS' }), /Missing required argument\(s\) for solony_set_progress: reason/);
});

// executeToolCall: generic validation
test('executeToolCall - Failure Path: unknown tool and invalid args/context container', () => {
  assert.throws(() => executeToolCall('solony_delete_everything', {}), /CRITICAL: Unknown tool/);
  assert.throws(() => executeToolCall('solony_get_session', /** @type {Record<string, unknown>} */ (/** @type {unknown} */ ([]))), /CRITICAL: Tool arguments must be a plain object/);
  assert.throws(() => executeToolCall('', {}), /CRITICAL: Tool name/);
  assert.throws(() => executeToolCall('solony_get_roadmap', { workspacePath: 'x' }, { execFn: /** @type {Function} */ (/** @type {unknown} */ ('gh')) }), /CRITICAL: context\.execFn must be a function/);
});

// executeToolCall: solony_get_roadmap
test('executeToolCall solony_get_roadmap - Happy Path: returns structured roadmap via prefixed name', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('mcp_solony_solony_get_roadmap', { workspacePath: ws.root, status: 'PLANNED' }, ws.ctx);
    assert.equal(res.roadmapFile, '.solony/ROADMAP.md');
    assert.deepEqual(res.counts, { total: 2, planned: 1, inProgress: 0, shipped: 1 });
    assert.equal(/** @type {Array<Record<string, unknown>>} */ (res.items).length, 1);
    assert.equal(/** @type {Array<Record<string, unknown>>} */ (res.items)[0].id, 'R2');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_get_roadmap - Failure Path 1 & 2: missing workspacePath and invalid status filter', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_get_roadmap', {}), /CRITICAL: Missing required argument\(s\) for solony_get_roadmap: workspacePath/);
    assert.throws(() => executeToolCall('solony_get_roadmap', { workspacePath: ws.root, status: 'DONE' }, ws.ctx), /CRITICAL: options\.status/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_set_roadmap_status
test('executeToolCall solony_set_roadmap_status - Happy Path: sets subtask status and rolls up parent', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('solony_set_roadmap_status', { workspacePath: ws.root, id: 'R2.1', status: 'SHIPPED' }, ws.ctx);
    assert.equal(/** @type {Record<string, unknown>} */ (res.item).status, 'SHIPPED');
    assert.equal(/** @type {Record<string, unknown>} */ (res.parent).status, 'SHIPPED');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_set_roadmap_status - Failure Path 1 & 2: missing required args and unknown roadmap id', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_set_roadmap_status', { workspacePath: ws.root, id: 'R2' }), /Missing required argument\(s\) for solony_set_roadmap_status: status/);
    assert.throws(() => executeToolCall('solony_set_roadmap_status', { workspacePath: ws.root, id: 'R999', status: 'SHIPPED' }, ws.ctx), /CRITICAL: Roadmap item 'R999' not found/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_add_roadmap_item
test('executeToolCall solony_add_roadmap_item - Happy Path: creates new milestone with auto-id, recommendedModel, and issue link', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall('solony_add_roadmap_item', {
      workspacePath: ws.root,
      title: 'Add metrics endpoint',
      issues: 60,
      recommendedModel: 'carbon',
      targetDate: '2026-12-30'
    }, ws.ctx);
    const item = /** @type {Record<string, unknown>} */ (res.item);
    assert.equal(item.id, 'R3');
    assert.deepEqual(item.issues, ['#60']);
    assert.equal(item.recommendedModel, 'carbon');
    assert.equal(item.targetDate, '2026-12-30');
    assert.match(fs.readFileSync(ws.roadmapFile, 'utf8'), /\[#60\] \[model:carbon\] \*\(2026-12-30\)\*/);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_add_roadmap_item - Failure Path 1 & 2: duplicate id, invalid title, and unknown recommendedModel', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_add_roadmap_item', { workspacePath: ws.root, id: 'R2', title: 'Dup' }, ws.ctx), /already exists/);
    assert.throws(() => executeToolCall('solony_add_roadmap_item', { workspacePath: ws.root, title: '' }, ws.ctx), /CRITICAL: title must be a non-empty single-line string/);
    assert.throws(() => executeToolCall('solony_add_roadmap_item', { workspacePath: ws.root, title: 'Valid', recommendedModel: 'nonexistent-model' }, ws.ctx), /CRITICAL: Unknown recommendedModel/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_set_roadmap_model
test('executeToolCall solony_set_roadmap_model - Happy Path: sets, updates, and clears inline [model:<tag>] on milestone and subtask', () => {
  const ws = makeWorkspace();
  try {
    const setRes = executeToolCall('solony_set_roadmap_model', {
      workspacePath: ws.root,
      id: 'R2',
      recommendedModel: 'hydrogen-high'
    }, ws.ctx);
    assert.equal(/** @type {Record<string, unknown>} */ (setRes.item).recommendedModel, 'hydrogen-high');
    assert.equal(setRes.resolvedModelId, 'gemini-4-hydrogen-high');
    assert.match(fs.readFileSync(ws.roadmapFile, 'utf8'), /\[R2\]\*\* MCP Expansion \[#56\] \[model:hydrogen-high\]/);

    const clearRes = executeToolCall('solony_set_roadmap_model', {
      workspacePath: ws.root,
      id: 'R2',
      recommendedModel: null
    }, ws.ctx);
    assert.equal(/** @type {Record<string, unknown>} */ (clearRes.item).recommendedModel, null);
    assert.equal(clearRes.resolvedModelId, null);
    assert.doesNotMatch(fs.readFileSync(ws.roadmapFile, 'utf8'), /\[model:/);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_set_roadmap_model - Failure Path 1 & 2: missing args, unknown model tag, and unknown roadmap id', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_set_roadmap_model', { workspacePath: ws.root, id: 'R2' }, ws.ctx), /Missing required argument\(s\) for solony_set_roadmap_model: recommendedModel/);
    assert.throws(() => executeToolCall('solony_set_roadmap_model', { workspacePath: ws.root, id: 'R2', recommendedModel: 'bogus-model' }, ws.ctx), /CRITICAL: Unknown recommendedModel/);
    assert.throws(() => executeToolCall('solony_set_roadmap_model', { workspacePath: ws.root, id: 'R999', recommendedModel: 'carbon' }, ws.ctx), /CRITICAL: Roadmap item 'R999' not found/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_get_available_models
test('executeToolCall solony_get_available_models - Happy Path: returns activeModelId, canonicalTags, and models with 30s cache + refresh option', () => {
  const ws = makeWorkspace();
  const fakeBrain = path.join(ws.root, 'fake-brain');
  const convLogDir = path.join(fakeBrain, 'c1', '.system_generated', 'logs');
  fs.mkdirSync(convLogDir, { recursive: true });
  const logFile = path.join(convLogDir, 'transcript.jsonl');
  fs.writeFileSync(logFile, JSON.stringify({ content: 'changed setting `Model Selection` from Gemini 4 Hydrogen (Medium) to Gemini 4 Carbon (High)\n' }) + '\n', 'utf8');

  try {
    const first = executeToolCall('solony_get_available_models', { refresh: true }, { ...ws.ctx, binaryPath: null, brainDir: fakeBrain });
    assert.equal(first.activeModelId, 'gemini-4-carbon-high');
    const tags = /** @type {Record<string, string>} */ (first.canonicalTags);
    assert.equal(tags.hydrogen, 'gemini-4-hydrogen-medium');
    assert.equal(tags.carbon, 'gemini-4-carbon-medium');
    assert.equal(tags['carbon-high'], 'gemini-4-carbon-high');
    assert.ok(Array.isArray(first.models));

    // Mutate brain log: cached call keeps previous activeModelId, refresh=true picks up new one
    fs.writeFileSync(logFile, JSON.stringify({ content: 'changed setting `Model Selection` from Gemini 4 Carbon (High) to Gemini 4 Argon (Medium)\n' }) + '\n', 'utf8');
    const cached = executeToolCall('solony_get_available_models', {}, { ...ws.ctx, binaryPath: null, brainDir: fakeBrain });
    assert.equal(cached.activeModelId, 'gemini-4-carbon-high');

    const refreshed = executeToolCall('solony_get_available_models', { workspacePath: ws.root, refresh: true }, { ...ws.ctx, binaryPath: null, brainDir: fakeBrain });
    assert.equal(refreshed.activeModelId, 'gemini-4-argon-medium');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_get_available_models - Failure Path 1 & 2: rejects non-boolean refresh, empty workspacePath, and unknown args', () => {
  assert.throws(() => executeToolCall('solony_get_available_models', { refresh: 'yes' }), /CRITICAL: options\.refresh must be a boolean/);
  assert.throws(() => executeToolCall('solony_get_available_models', { workspacePath: '   ' }), /CRITICAL: workspacePath must be a non-empty string/);
  assert.throws(() => executeToolCall('solony_get_available_models', { extra: true }), /Unsupported argument\(s\) for solony_get_available_models: extra/);
});

// executeToolCall: solony_link_roadmap_issue
test('executeToolCall solony_link_roadmap_issue - Happy Path: links and unlinks issue tags on milestone', () => {
  const ws = makeWorkspace();
  try {
    const added = executeToolCall('solony_link_roadmap_issue', { workspacePath: ws.root, id: 'R2.1', issues: '#58' }, ws.ctx);
    assert.deepEqual(/** @type {Record<string, unknown>} */ (added.item).issues, ['#56', '#58']);
    const removed = executeToolCall('solony_link_roadmap_issue', { workspacePath: ws.root, id: 'R2.1', issues: 58, action: 'remove' }, ws.ctx);
    assert.deepEqual(/** @type {Record<string, unknown>} */ (removed.item).issues, ['#56']);
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_link_roadmap_issue - Failure Path 1 & 2: missing issues arg and unknown milestone id', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_link_roadmap_issue', { workspacePath: ws.root, id: 'R2' }), /Missing required argument\(s\) for solony_link_roadmap_issue: issues/);
    assert.throws(() => executeToolCall('solony_link_roadmap_issue', { workspacePath: ws.root, id: 'R404', issues: 56 }, ws.ctx), /not found/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_list_issues
test('executeToolCall solony_list_issues - Happy Path: lists filtered issues via execFn', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall(
      'solony_list_issues',
      { workspacePath: ws.root, state: 'OPEN', type: 'feature' },
      { ...ws.ctx, execFn: () => '' }
    );
    const issues = /** @type {Array<Record<string, unknown>>} */ (res.issues);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].number, 56);
    assert.deepEqual(res.counts, { total: 2, open: 1, closed: 1, bugs: 0, features: 1, tasks: 1 });
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_list_issues - Failure Path 1 & 2: unsupported arg and invalid state filter', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_list_issues', { workspacePath: ws.root, label: 'bug' }, ws.ctx), /Unsupported argument\(s\) for solony_list_issues: label/);
    assert.throws(() => executeToolCall('solony_list_issues', { workspacePath: ws.root, state: 'PENDING' }, ws.ctx), /CRITICAL: options\.state/);
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_create_issue & solony_update_issue
test('executeToolCall solony_create_issue - Happy Path: creates issue with model:<tag> label and updates .solony/issues.json', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall(
      'solony_create_issue',
      { workspacePath: ws.root, title: 'New feature', modelTag: 'carbon', labels: ['enhancement'] },
      {
        ...ws.ctx,
        execFn: (_cmd, args) => {
          if (args[0] === 'issue' && args[1] === 'create') return 'https://github.com/o/r/issues/99\n';
          if (args[0] === 'issue' && args[1] === 'list') {
            return JSON.stringify([{ number: 99, title: 'New feature', state: 'OPEN', labels: [{ name: 'enhancement' }, { name: 'model:carbon' }] }]);
          }
          return '';
        }
      }
    );
    assert.equal(res.modelLabel, 'model:carbon');
    assert.equal(/** @type {Record<string, unknown>} */ (res.issue).number, 99);
    assert.equal(/** @type {Record<string, unknown>} */ (res.issue).recommendedModel, 'carbon');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_create_issue - Failure Path 1 & 2: missing modelTag and unknown modelTag', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(
      () => executeToolCall('solony_create_issue', { workspacePath: ws.root, title: 'Missing tag' }, ws.ctx),
      /Missing required argument\(s\) for solony_create_issue: modelTag/
    );
    assert.throws(
      () => executeToolCall('solony_create_issue', { workspacePath: ws.root, title: 'Bad tag', modelTag: 'invalid-model' }, ws.ctx),
      /CRITICAL: Unknown modelTag/
    );
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_update_issue - Happy Path & Failure Paths: swaps model:* label and rejects invalid arguments', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall(
      'solony_update_issue',
      { workspacePath: ws.root, issueNumber: 56, modelTag: 'hydrogen' },
      {
        ...ws.ctx,
        execFn: (_cmd, args) => {
          if (args[0] === 'issue' && args[1] === 'view') {
            return JSON.stringify({ number: 56, title: 'Expand MCP', state: 'OPEN', labels: [{ name: 'model:carbon' }] });
          }
          if (args[0] === 'issue' && args[1] === 'list') {
            return JSON.stringify([{ number: 56, title: 'Expand MCP', state: 'OPEN', labels: [{ name: 'model:hydrogen' }] }]);
          }
          return '';
        }
      }
    );
    assert.equal(res.modelLabel, 'model:hydrogen');
    assert.deepEqual(res.removedModelLabels, ['model:carbon']);

    assert.throws(
      () => executeToolCall('solony_update_issue', { workspacePath: ws.root }),
      /Missing required argument\(s\) for solony_update_issue: issueNumber/
    );
    assert.throws(
      () => executeToolCall('solony_update_issue', { workspacePath: ws.root, issueNumber: 56 }, ws.ctx),
      /CRITICAL: At least one field/
    );
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_close_issue
test('executeToolCall solony_close_issue - Happy Path: closes issue and updates .solony/issues.json', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall(
      'solony_close_issue',
      { workspacePath: ws.root, issueNumber: 56, comment: 'Verified' },
      { ...ws.ctx, execFn: () => '' }
    );
    assert.equal(/** @type {Record<string, unknown>} */ (res.issue).state, 'CLOSED');
    const saved = readJson(ws.issuesFile);
    assert.equal(saved.find((/** @type {{ number: number }} */ i) => i.number === 56).state, 'CLOSED');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_close_issue - Failure Path 1 & 2: missing issueNumber and gh CLI failure', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_close_issue', { workspacePath: ws.root }), /Missing required argument\(s\) for solony_close_issue: issueNumber/);
    assert.throws(
      () => executeToolCall('solony_close_issue', { workspacePath: ws.root, issueNumber: 56 }, { ...ws.ctx, execFn: () => { throw new Error('gh failed'); } }),
      /CRITICAL: Failed to close GitHub issue #56: gh failed/
    );
  } finally {
    ws.cleanup();
  }
});

// executeToolCall: solony_reopen_issue
test('executeToolCall solony_reopen_issue - Happy Path: reopens closed issue and updates .solony/issues.json', () => {
  const ws = makeWorkspace();
  try {
    const res = executeToolCall(
      'solony_reopen_issue',
      { workspacePath: ws.root, issueNumber: '#1', comment: 'Reopened for follow-up' },
      { ...ws.ctx, execFn: () => '' }
    );
    assert.equal(/** @type {Record<string, unknown>} */ (res.issue).state, 'OPEN');
    const saved = readJson(ws.issuesFile);
    assert.equal(saved.find((/** @type {{ number: number }} */ i) => i.number === 1).state, 'OPEN');
  } finally {
    ws.cleanup();
  }
});

test('executeToolCall solony_reopen_issue - Failure Path 1 & 2: invalid issueNumber and gh CLI failure', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => executeToolCall('solony_reopen_issue', { workspacePath: ws.root, issueNumber: -2 }, ws.ctx), /CRITICAL/);
    assert.throws(
      () => executeToolCall('solony_reopen_issue', { workspacePath: ws.root, issueNumber: 1 }, { ...ws.ctx, execFn: () => { throw new Error('offline'); } }),
      /CRITICAL: Failed to reopen GitHub issue #1: offline/
    );
  } finally {
    ws.cleanup();
  }
});

// handleMessage
test('handleMessage - Happy Path: initialize, tools/list, and tools/call', () => {
  const ws = makeWorkspace();
  try {
    const init = handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.protocolVersion, PROTOCOL_VERSION);
    assert.equal(handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
    assert.equal(handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result.tools.length, TOOLS.length);
    const call = handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'solony_get_session', arguments: { workspacePath: ws.root, conversationId: CONV_ID } } });
    assert.equal(call.result.isError, undefined);
    assert.equal(JSON.parse(call.result.content[0].text).session.conversationId, CONV_ID);
  } finally {
    ws.cleanup();
  }
});

test('handleMessage - Failure Path: tool errors surface as isError results', () => {
  const res = handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'solony_get_session', arguments: {} } });
  assert.equal(res.result.isError, true);
  assert.match(res.result.content[0].text, /CRITICAL: Missing required argument/);
});

test('handleMessage - Failure Path: invalid payload and unknown method', () => {
  assert.equal(handleMessage(null).error.code, -32600);
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 5, method: 'resources/list' }).error.code, -32601);
  assert.equal(handleMessage({ jsonrpc: '2.0', id: 6, method: 7 }).error.code, -32600);
});

// startStdioServer
test('startStdioServer - Happy Path: answers newline-delimited requests', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const rl = startStdioServer(input, output);
  const lines = [];
  output.on('data', (chunk) => lines.push(...chunk.toString().split('\n').filter(Boolean)));
  input.write('{"jsonrpc":"2.0","id":1,"method":"ping"}\n');
  input.write('not-json\n');
  await new Promise((r) => setTimeout(r, 50));
  rl.close();
  assert.deepEqual(JSON.parse(lines[0]), { jsonrpc: '2.0', id: 1, result: {} });
  assert.equal(JSON.parse(lines[1]).error.code, -32700);
});

test('startStdioServer - Failure Path: rejects invalid streams', () => {
  assert.throws(() => startStdioServer(/** @type {any} */ (null), new PassThrough()), /CRITICAL: input/);
  assert.throws(() => startStdioServer(new PassThrough(), /** @type {any} */ ({})), /CRITICAL: output/);
});

test('solony-mcp-server.mjs - Happy Path: runs as a stdio process and lists tools', async () => {
  const child = spawn(process.execPath, [SERVER_PATH], { stdio: ['pipe', 'pipe', 'pipe'] });
  const out = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('timeout')); }, 5000);
    child.stdout.on('data', (d) => {
      buf += d.toString();
      if (buf.includes('\n')) { clearTimeout(timer); child.kill(); resolve(buf.split('\n')[0]); }
    });
    child.stdin.write('{"jsonrpc":"2.0","id":9,"method":"tools/list"}\n');
  });
  assert.equal(JSON.parse(out).result.tools.length, TOOLS.length);
});

test('executeToolCall solony_create_issue, solony_update_issue & solony_list_issues (#114) - Happy Path & Failure Paths for wave and bundle', () => {
  const ws = makeWorkspace();
  const models = [
    { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' }
  ];
  try {
    let remoteIssues = [];
    const execFn = (_cmd, args) => {
      if (args[0] === 'label' && args[1] === 'create') return '';
      if (args[0] === 'issue' && args[1] === 'create') {
        remoteIssues = [
          { number: 201, title: 'Bundled wave issue', state: 'OPEN', labels: [{ name: 'model:carbon' }, { name: 'wave:1' }, { name: 'bundle:when-ui' }] }
        ];
        return 'https://github.com/o/r/issues/201\n';
      }
      if (args[0] === 'issue' && args[1] === 'view') {
        return JSON.stringify(remoteIssues[0]);
      }
      if (args[0] === 'issue' && args[1] === 'edit') {
        remoteIssues = [
          { number: 201, title: 'Bundled wave issue', state: 'OPEN', labels: [{ name: 'model:carbon' }, { name: 'wave:2' }] }
        ];
        return '';
      }
      if (args[0] === 'issue' && args[1] === 'list') {
        return JSON.stringify(remoteIssues);
      }
      return '';
    };

    const created = executeToolCall(
      'solony_create_issue',
      { workspacePath: ws.root, title: 'Bundled wave issue', modelTag: 'carbon', wave: 1, bundle: 'when-ui' },
      { ...ws.ctx, availableModels: models, execFn }
    );
    assert.equal(created.waveLabel, 'wave:1');
    assert.equal(created.bundleLabel, 'bundle:when-ui');

    const listed = executeToolCall(
      'solony_list_issues',
      { workspacePath: ws.root, state: 'OPEN', wave: 1, bundle: 'when-ui', sortBy: 'wave' },
      { ...ws.ctx, execFn }
    );
    assert.equal(/** @type {Array<Record<string, unknown>>} */ (listed.issues).length, 1);
    assert.equal(/** @type {Array<Record<string, unknown>>} */ (listed.bundles)[0].bundle, 'when-ui');

    const updated = executeToolCall(
      'solony_update_issue',
      { workspacePath: ws.root, issueNumber: 201, wave: 2, bundle: null },
      { ...ws.ctx, availableModels: models, execFn }
    );
    assert.equal(updated.waveLabel, 'wave:2');
    assert.deepEqual(updated.removedWaveLabels, ['wave:1']);
    assert.deepEqual(updated.removedBundleLabels, ['bundle:when-ui']);

    assert.throws(
      () => executeToolCall('solony_create_issue', { workspacePath: ws.root, title: 'Bad wave', modelTag: 'carbon', wave: -1 }, { ...ws.ctx, availableModels: models, execFn }),
      /CRITICAL: wave must be a positive integer/
    );
    assert.throws(
      () => executeToolCall('solony_update_issue', { workspacePath: ws.root, issueNumber: 201, bundle: 'bad slug!' }, { ...ws.ctx, availableModels: models, execFn }),
      /CRITICAL: bundle 'bad slug!' has invalid slug syntax/
    );
  } finally {
    ws.cleanup();
  }
});

test('solony_get_workspace_config & solony_update_workspace_config (#113) - Happy Path & Failure Paths', () => {
  const ws = makeWorkspace();
  try {
    const initial = executeToolCall('solony_get_workspace_config', { workspacePath: ws.root });
    assert.equal(initial.workspace.workspaceId, 'mcp-ws');
    assert.equal(initial.workspace.linear, null);

    const bound = executeToolCall('solony_update_workspace_config', {
      workspacePath: ws.root,
      linear: { team: 'ENG', project: 'Solony', githubSync: true }
    });
    assert.deepEqual(bound.workspace.linear, { team: 'ENG', project: 'Solony', githubSync: true });
    assert.deepEqual(readJson(path.join(ws.root, '.solony', 'workspace.json')).linear, {
      team: 'ENG',
      project: 'Solony',
      githubSync: true
    });

    const cleared = executeToolCall('solony_update_workspace_config', {
      workspacePath: ws.root,
      linear: null
    });
    assert.equal(cleared.workspace.linear, null);

    // Failure paths
    assert.throws(
      () => executeToolCall('solony_update_workspace_config', { workspacePath: ws.root }),
      /CRITICAL: patch must specify at least one field/
    );
    assert.throws(
      () => executeToolCall('solony_update_workspace_config', { workspacePath: ws.root, linear: { team: '', project: '' } }),
      /CRITICAL: linear must specify a non-empty team or project/
    );
  } finally {
    ws.cleanup();
  }
});
