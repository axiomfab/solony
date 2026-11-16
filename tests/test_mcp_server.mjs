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

const CONV_ID = 'conv-mcp-srv-0001';
const SERVER_PATH = fileURLToPath(new URL('../src/mcp/solony-mcp-server.mjs', import.meta.url));

/**
 * @returns {{ root: string, annotationsDir: string, sessionFile: string, ctx: { annotationsDir: string, nowMs: number }, cleanup: () => void }}
 */
function makeWorkspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-mcp-')).replace(/\\/g, '/');
  fs.mkdirSync(path.join(root, '.git'), { recursive: true });
  fs.mkdirSync(path.join(root, '.solony', 'sessions'), { recursive: true });
  const annotationsDir = path.join(root, 'annotations').replace(/\\/g, '/');
  fs.mkdirSync(annotationsDir, { recursive: true });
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
    ctx: { annotationsDir, nowMs: 1_700_000_000_000 },
    cleanup: () => fs.rmSync(root, { recursive: true, force: true })
  };
}

/** @param {string} file */
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

test('TOOLS - exposes the five Solony tools with required target args', () => {
  assert.deepEqual(TOOLS.map((t) => t.name).sort(), [
    'solony_attach_issue', 'solony_detach_issue', 'solony_get_session', 'solony_set_progress', 'solony_update_session'
  ]);
  for (const tool of TOOLS) {
    assert.ok(tool.inputSchema.required.includes('workspacePath'));
    assert.ok(tool.inputSchema.required.includes('conversationId'));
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
test('executeToolCall - Failure Path: unknown tool and invalid args container', () => {
  assert.throws(() => executeToolCall('solony_delete_everything', {}), /CRITICAL: Unknown tool/);
  assert.throws(() => executeToolCall('solony_get_session', /** @type {any} */ ([])), /CRITICAL: Tool arguments must be a plain object/);
  assert.throws(() => executeToolCall('', {}), /CRITICAL: Tool name/);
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
