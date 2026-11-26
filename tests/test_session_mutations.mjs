import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MCP_PROGRESS_SOURCE,
  attachSessionIssues,
  detachSessionIssues,
  getSessionRecord,
  resolveSessionTarget,
  setSessionProgress,
  updateSessionFields
} from '../src/core/session-mutations.mjs';

const CONV_ID = 'conv-mcp-0001';

/**
 * Creates a temp workspace with a fake `.git` dir, a session file, and an annotations dir.
 * @param {Record<string, unknown>} [sessionOverrides={}]
 * @returns {{ root: string, annotationsDir: string, sessionFile: string, cleanup: () => void }}
 */
function makeWorkspace(sessionOverrides = {}) {
  const rawRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-mut-'));
  const realRoot = typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(rawRoot) : fs.realpathSync(rawRoot);
  const root = realRoot.replace(/\\/g, '/');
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
    title: 'Build MCP service',
    issue: '#50',
    issues: ['#50'],
    status: 'IN_PROGRESS',
    progress: { percent: 0, status: 'IN_PROGRESS', source: 'DERIVED' },
    git: { branch: 'feat/issue-50', uncommittedFiles: 0 },
    ...sessionOverrides
  }, null, 2));
  return { root, annotationsDir, sessionFile, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** @param {string} file */
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
/** @param {string} dir */
const readPbtxt = (dir) => fs.readFileSync(path.join(dir, `${CONV_ID}.pbtxt`), 'utf8');

// resolveSessionTarget
test('resolveSessionTarget - Happy Path: resolves canonical root from a nested path', () => {
  const ws = makeWorkspace();
  try {
    const nested = path.join(ws.root, 'src', 'deep');
    fs.mkdirSync(nested, { recursive: true });
    const target = resolveSessionTarget(nested, ` ${CONV_ID} `);
    assert.equal(target.conversationId, CONV_ID);
    assert.equal(path.resolve(target.sessionFile), path.resolve(ws.sessionFile));
  } finally {
    ws.cleanup();
  }
});

test('resolveSessionTarget - Failure Path: rejects path-traversal conversation ids', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => resolveSessionTarget(ws.root, '../evil'), /CRITICAL: conversationId contains invalid characters/);
  } finally {
    ws.cleanup();
  }
});

test('resolveSessionTarget - Failure Path: throws when the session file is missing', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => resolveSessionTarget(ws.root, 'unknown-conv'), /CRITICAL: Session file not found/);
    assert.throws(() => resolveSessionTarget('', CONV_ID), /CRITICAL: workspacePath/);
  } finally {
    ws.cleanup();
  }
});

// getSessionRecord
test('getSessionRecord - Happy Path: returns stored session', () => {
  const ws = makeWorkspace();
  try {
    const { session } = getSessionRecord(ws.root, CONV_ID);
    assert.deepEqual(session.issues, ['#50']);
  } finally {
    ws.cleanup();
  }
});

test('getSessionRecord - Failure Path: throws on corrupted session JSON', () => {
  const ws = makeWorkspace();
  try {
    fs.writeFileSync(ws.sessionFile, '\0\0\0');
    assert.throws(() => getSessionRecord(ws.root, CONV_ID), /CRITICAL: Corrupted session file/);
  } finally {
    ws.cleanup();
  }
});

test('getSessionRecord - Failure Path: rejects non-string conversationId', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => getSessionRecord(ws.root, /** @type {any} */ (42)), TypeError);
  } finally {
    ws.cleanup();
  }
});

// attachSessionIssues
test('attachSessionIssues - Happy Path: merges issues, clears issuesExplicit, syncs pbtxt title', () => {
  const ws = makeWorkspace({ issue: null, issues: [], issuesExplicit: true });
  try {
    const updated = attachSessionIssues(ws.root, CONV_ID, ['#8', 3], { annotationsDir: ws.annotationsDir });
    assert.deepEqual(updated.issues, ['#3', '#8']);
    assert.equal(updated.issue, '#3');
    assert.equal(updated.issuesExplicit, false);
    assert.equal(updated.annotationTitle, '[#3][#8] Build MCP service');
    assert.match(readPbtxt(ws.annotationsDir), /title:"\[#3\]\[#8\] Build MCP service"/);
    const again = attachSessionIssues(ws.root, CONV_ID, '#8, #50', { annotationsDir: ws.annotationsDir });
    assert.deepEqual(readJson(ws.sessionFile).issues, ['#3', '#8', '#50']);
    assert.deepEqual(again.issues, ['#3', '#8', '#50']);
  } finally {
    ws.cleanup();
  }
});

test('attachSessionIssues - Failure Path: rejects empty or invalid issue references', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => attachSessionIssues(ws.root, CONV_ID, [], { annotationsDir: ws.annotationsDir }), /CRITICAL: issues must reference at least one/);
    assert.throws(() => attachSessionIssues(ws.root, CONV_ID, -4, { annotationsDir: ws.annotationsDir }), /CRITICAL/);
    assert.throws(() => attachSessionIssues(ws.root, CONV_ID, /** @type {any} */ ({ n: 1 }), { annotationsDir: ws.annotationsDir }), TypeError);
    assert.deepEqual(readJson(ws.sessionFile).issues, ['#50']);
  } finally {
    ws.cleanup();
  }
});

test('attachSessionIssues - Failure Path: rejects invalid options', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => attachSessionIssues(ws.root, CONV_ID, 8, /** @type {any} */ ({ syncTitle: 'yes' })), /CRITICAL: options.syncTitle/);
    assert.throws(() => attachSessionIssues(ws.root, CONV_ID, 8, /** @type {any} */ (null)), /CRITICAL: options/);
  } finally {
    ws.cleanup();
  }
});

// detachSessionIssues
test('detachSessionIssues - Happy Path: removes issues and marks explicit-empty when last is removed', () => {
  const ws = makeWorkspace({ issue: '#8', issues: ['#8', '#50'] });
  try {
    const first = detachSessionIssues(ws.root, CONV_ID, 8, { annotationsDir: ws.annotationsDir });
    assert.deepEqual(first.issues, ['#50']);
    assert.equal(first.issue, '#50');
    const last = detachSessionIssues(ws.root, CONV_ID, '#50', { annotationsDir: ws.annotationsDir });
    assert.deepEqual(last.issues, []);
    assert.equal(last.issue, null);
    assert.equal(last.issuesExplicit, true);
    assert.equal(last.annotationTitle, 'Build MCP service');
  } finally {
    ws.cleanup();
  }
});

test('detachSessionIssues - Failure Path: throws when the issue is not attached', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => detachSessionIssues(ws.root, CONV_ID, 99, { annotationsDir: ws.annotationsDir }), /CRITICAL: Issue\(s\) #99 are not attached/);
    assert.deepEqual(readJson(ws.sessionFile).issues, ['#50']);
  } finally {
    ws.cleanup();
  }
});

test('detachSessionIssues - Failure Path: rejects missing issues argument', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => detachSessionIssues(ws.root, CONV_ID, /** @type {any} */ (undefined)), /CRITICAL: issues is required/);
  } finally {
    ws.cleanup();
  }
});

// updateSessionFields
test('updateSessionFields - Happy Path: updates title and syncs pbtxt', () => {
  const ws = makeWorkspace();
  try {
    const updated = updateSessionFields(ws.root, CONV_ID, { title: 'Ship MCP tools' }, { annotationsDir: ws.annotationsDir });
    assert.equal(updated.title, 'Ship MCP tools');
    assert.match(readPbtxt(ws.annotationsDir), /title:"\[#50\] Ship MCP tools"/);
  } finally {
    ws.cleanup();
  }
});

test('updateSessionFields - Happy Path: demotes and re-promotes tier', () => {
  const ws = makeWorkspace();
  try {
    assert.equal(updateSessionFields(ws.root, CONV_ID, { tier: 'SCRATCH_LOCKED' }).tier, 'SCRATCH_LOCKED');
    const promoted = updateSessionFields(ws.root, CONV_ID, { tier: 'ATOMIC' });
    assert.equal(promoted.tier, 'ATOMIC');
    assert.equal(promoted.elevationReason, 'agent_mcp');
  } finally {
    ws.cleanup();
  }
});

test('updateSessionFields - Failure Path: rejects empty patch and unknown fields including legacy roadmapItemId', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => updateSessionFields(ws.root, CONV_ID, {}), /CRITICAL: patch must include at least one/);
    assert.throws(() => updateSessionFields(ws.root, CONV_ID, /** @type {any} */ ({ progress: 5 })), /CRITICAL: Unsupported session field/);
    assert.throws(() => updateSessionFields(ws.root, CONV_ID, /** @type {any} */ ({ roadmapItemId: 'R1' })), /CRITICAL: Unsupported session field/);
  } finally {
    ws.cleanup();
  }
});

test('updateSessionFields - Failure Path: rejects invalid tier and title', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => updateSessionFields(ws.root, CONV_ID, /** @type {any} */ ({ tier: 'ARCHIVED' })), /CRITICAL: tier/);
    assert.throws(() => updateSessionFields(ws.root, CONV_ID, { title: '   ' }), /CRITICAL: title/);
    assert.equal(readJson(ws.sessionFile).title, 'Build MCP service');
  } finally {
    ws.cleanup();
  }
});

// setSessionProgress
test('setSessionProgress - Happy Path: stores AGENT_MCP checkpoint and status', () => {
  const ws = makeWorkspace();
  try {
    const updated = setSessionProgress(ws.root, CONV_ID, { percent: 60, status: 'BLOCKED', reason: ' Waiting on API key ' }, { nowMs: 1_700_000_000_000 });
    assert.deepEqual(updated.progress, { percent: 60, status: 'BLOCKED', reason: 'Waiting on API key', source: MCP_PROGRESS_SOURCE, updatedAtMs: 1_700_000_000_000 });
    assert.equal(updated.status, 'BLOCKED');
    assert.equal(readJson(ws.sessionFile).progress.source, 'AGENT_MCP');
  } finally {
    ws.cleanup();
  }
});

test('setSessionProgress - Failure Path: rejects out-of-range percent and invalid status', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => setSessionProgress(ws.root, CONV_ID, { percent: 101, status: 'IN_PROGRESS', reason: 'x' }), RangeError);
    assert.throws(() => setSessionProgress(ws.root, CONV_ID, { percent: 12.5, status: 'IN_PROGRESS', reason: 'x' }), RangeError);
    assert.throws(() => setSessionProgress(ws.root, CONV_ID, /** @type {any} */ ({ percent: 10, status: 'DONE', reason: 'x' })), /CRITICAL: status/);
    assert.equal(readJson(ws.sessionFile).progress.source, 'DERIVED');
  } finally {
    ws.cleanup();
  }
});

test('setSessionProgress - Failure Path: rejects empty reason and COMPLETED below 100', () => {
  const ws = makeWorkspace();
  try {
    assert.throws(() => setSessionProgress(ws.root, CONV_ID, { percent: 10, status: 'IN_PROGRESS', reason: '' }), /CRITICAL: reason/);
    assert.throws(() => setSessionProgress(ws.root, CONV_ID, { percent: 90, status: 'COMPLETED', reason: 'done' }), /CRITICAL: status COMPLETED requires percent 100/);
  } finally {
    ws.cleanup();
  }
});
