import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SILENCE_DURATION_PRESETS,
  resolveSilenceUntilValue,
  isSessionAlertSilenced,
  setSessionAlertSilence,
  updateSessionInline,
  elevateSession,
  initWorkspace,
  initProgram,
  getWorkspaceBoardState,
  getProgramPortfolioState,
  sortBoardCards,
  clearBrainInspectorCache,
  writeJsonAtomic
} from '../src/core/solony-core.mjs';
import { processHookEvent } from '../hooks/solony-hook.mjs';
import '../sidecars/solony-panel/ui/chip-popovers.js';
import '../sidecars/solony-panel/ui/cards.js';

const {
  isSessionSilenced,
  formatSilenceRemaining,
  resolveSessionProgressTone,
  renderSessionChatControl,
  renderSessionCard,
  renderClusterCard,
  dismissOverflowMenus,
  sortBoardCards: sortBoardCardsUi
} = globalThis.SolonyCards;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = path.resolve(HERE, '..');

test('resolveSilenceUntilValue (R8 / #30) - Happy Path: resolves presets 1d, 1w, indefinite, off, null, and ISO timestamps', () => {
  const baseMs = Date.parse('2026-11-13T12:00:00.000Z');
  const baseIso = new Date(baseMs).toISOString();

  assert.equal(SILENCE_DURATION_PRESETS['1d'], 86_400_000);
  assert.equal(SILENCE_DURATION_PRESETS['1w'], 7 * 86_400_000);

  assert.deepEqual(resolveSilenceUntilValue('1d', baseMs), {
    silencedUntil: '2026-11-14T12:00:00.000Z',
    silencedAt: baseIso
  });
  assert.deepEqual(resolveSilenceUntilValue('1w', baseMs), {
    silencedUntil: '2026-11-20T12:00:00.000Z',
    silencedAt: baseIso
  });
  assert.deepEqual(resolveSilenceUntilValue('indefinite', baseMs), {
    silencedUntil: 'indefinite',
    silencedAt: baseIso
  });
  assert.deepEqual(resolveSilenceUntilValue('off', baseMs), {
    silencedUntil: null,
    silencedAt: null
  });
  assert.deepEqual(resolveSilenceUntilValue(null, baseMs), {
    silencedUntil: null,
    silencedAt: null
  });
  assert.deepEqual(resolveSilenceUntilValue('2026-11-15T08:30:00Z', baseMs), {
    silencedUntil: '2026-11-15T08:30:00.000Z',
    silencedAt: baseIso
  });
});

test('resolveSilenceUntilValue (R8 / #30) - Failure Paths 1 & 2: rejects invalid presets, empty strings, and bad nowMs', () => {
  assert.throws(() => resolveSilenceUntilValue(''), {
    name: 'TypeError',
    message: /CRITICAL: durationOrUntil cannot be an empty string/
  });
  assert.throws(() => resolveSilenceUntilValue('2hours'), {
    name: 'TypeError',
    message: /CRITICAL: Unsupported silence duration or timestamp/
  });
  assert.throws(() => resolveSilenceUntilValue(12345), {
    name: 'TypeError',
    message: /CRITICAL: durationOrUntil must be a string or null\./
  });
  assert.throws(() => resolveSilenceUntilValue('1d', -1), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a positive finite number\./
  });
});

test('isSessionAlertSilenced (R8 / #30) - Happy Path: checks expiry, indefinite, isWorking, and lastUserInputMs auto-reset', () => {
  const baseMs = Date.parse('2026-11-13T12:00:00.000Z');
  const activeSilence = {
    isWorking: false,
    silencedAt: '2026-11-13T12:00:00.000Z',
    silencedUntil: '2026-11-14T12:00:00.000Z'
  };

  assert.equal(isSessionAlertSilenced(activeSilence, { nowMs: baseMs + 3600_000 }), true);
  assert.equal(isSessionAlertSilenced(activeSilence, { nowMs: Date.parse('2026-11-14T12:00:00.000Z') }), false);
  assert.equal(isSessionAlertSilenced({ ...activeSilence, isWorking: true }, { nowMs: baseMs + 1000 }), false);
  assert.equal(isSessionAlertSilenced({ ...activeSilence, silencedUntil: 'indefinite' }, { nowMs: baseMs + 999999999 }), true);
  assert.equal(
    isSessionAlertSilenced(activeSilence, {
      nowMs: baseMs + 3600_000,
      lastUserInputMs: Date.parse('2026-11-13T12:05:00.000Z')
    }),
    false
  );
});

test('isSessionAlertSilenced (R8 / #30) - Failure Paths 1 & 2: rejects invalid session, options, nowMs, or lastUserInputMs', () => {
  assert.throws(() => isSessionAlertSilenced(null), {
    name: 'TypeError',
    message: /CRITICAL: session must be a non-null plain object\./
  });
  assert.throws(() => isSessionAlertSilenced({}, 'bad'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
  assert.throws(() => isSessionAlertSilenced({}, { nowMs: 0 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.nowMs must be a positive finite number\./
  });
  assert.throws(() => isSessionAlertSilenced({}, { lastUserInputMs: -5 }), {
    name: 'TypeError',
    message: /CRITICAL: options\.lastUserInputMs must be a non-negative finite number\./
  });
});

test('setSessionAlertSilence & updateSessionInline (R8 / #30) - Happy Path & Failure Paths', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-silence-persist-'));
  try {
    initWorkspace(tmpDir, {
      workspaceId: 'silence-ws',
      name: 'Silence Test',
      description: ''
    });
    const created = elevateSession(tmpDir, 'conv-silence-1', {
      title: '[R8] Silence Worker',
      roadmapItemId: 'R8',
      status: 'WAITING_FOR_USER',
      progress: { percent: 45, status: 'WAITING_FOR_USER', source: 'AGENT_ESTIMATE' }
    });
    const originalUpdatedAt = created.updatedAt;
    const fixedNow = Date.parse('2026-11-13T14:00:00.000Z');

    const silenced = setSessionAlertSilence(tmpDir, 'conv-silence-1', '1d', { nowMs: fixedNow });
    assert.equal(silenced.silencedAt, '2026-11-13T14:00:00.000Z');
    assert.equal(silenced.silencedUntil, '2026-11-14T14:00:00.000Z');
    assert.equal(silenced.updatedAt, originalUpdatedAt);

    const unsilenced = setSessionAlertSilence(tmpDir, 'conv-silence-1', 'off', { nowMs: fixedNow });
    assert.equal(unsilenced.silencedUntil, null);
    assert.equal(unsilenced.silencedAt, null);
    assert.equal(unsilenced.updatedAt, originalUpdatedAt);

    const viaInline = updateSessionInline(tmpDir, 'conv-silence-1', { silencedUntil: 'indefinite' });
    assert.equal(viaInline.silencedUntil, 'indefinite');
    assert.equal(typeof viaInline.silencedAt, 'string');

    // Failure paths
    assert.throws(() => setSessionAlertSilence('', 'conv-silence-1', '1d'), {
      name: 'TypeError',
      message: /CRITICAL: canonicalRoot must be a non-empty string\./
    });
    assert.throws(() => setSessionAlertSilence(tmpDir, '', '1d'), {
      name: 'TypeError',
      message: /CRITICAL: conversationId must be a non-empty string\./
    });
    assert.throws(() => setSessionAlertSilence(tmpDir, 'missing-conv-id', '1d'), {
      name: 'Error',
      message: /CRITICAL: Session file not found/
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('getWorkspaceBoardState & getProgramPortfolioState (R8 / #30) - Happy Path: computes isSilenced, auto-resets on newer USER_INPUT, and filters Program HQ waitingForUserCount', () => {
  const progDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r8-prog-'));
  const wsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r8-ws-'));
  const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-r8-brain-'));
  try {
    initWorkspace(wsDir, { workspaceId: 'r8-ws', name: 'R8 WS', description: '' });
    initProgram(progDir, {
      programId: 'r8-prog',
      name: 'R8 Program',
      objective: '',
      workspaces: [{ workspaceId: 'r8-ws', path: wsDir, priority: 'P0', active: true }]
    });

    const waitSilenced = elevateSession(wsDir, 'conv-wait-silenced', {
      title: 'Silenced Waiting Worker',
      status: 'WAITING_FOR_USER',
      progress: { percent: 50, status: 'WAITING_FOR_USER', source: 'AGENT_ESTIMATE' }
    });
    const waitActive = elevateSession(wsDir, 'conv-wait-active', {
      title: 'Active Waiting Worker',
      status: 'WAITING_FOR_USER',
      progress: { percent: 50, status: 'WAITING_FOR_USER', source: 'AGENT_ESTIMATE' }
    });
    assert.ok(waitActive.conversationId);

    setSessionAlertSilence(wsDir, 'conv-wait-silenced', '1w');

    // Also attach brainDir with an older USER_INPUT first
    const logsDir = path.join(brainDir, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const transcriptPath = path.join(logsDir, 'transcript.jsonl');
    const oldPromptIso = new Date(Date.now() - 600_000).toISOString();
    fs.writeFileSync(
      transcriptPath,
      JSON.stringify({ type: 'USER_INPUT', created_at: oldPromptIso, content: 'Old prompt' }) + '\n' +
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: oldPromptIso, content: 'Should I proceed?' }) + '\n',
      'utf8'
    );
    const silencedSessPath = path.join(wsDir, '.solony', 'sessions', `${waitSilenced.conversationId}.json`);
    const silencedStored = JSON.parse(fs.readFileSync(silencedSessPath, 'utf8'));
    writeJsonAtomic(silencedSessPath, { ...silencedStored, artifactDirectoryPath: brainDir });
    clearBrainInspectorCache();

    const board1 = getWorkspaceBoardState(wsDir);
    const s1 = board1.atomicProjects.find((a) => a.conversationId === 'conv-wait-silenced');
    const s2 = board1.atomicProjects.find((a) => a.conversationId === 'conv-wait-active');
    assert.equal(s1.isWaitingForUser, true);
    assert.equal(s1.isSilenced, true);
    assert.equal(s2.isWaitingForUser, true);
    assert.equal(s2.isSilenced, false);

    const progState1 = getProgramPortfolioState(progDir);
    assert.equal(progState1.workspaces[0].waitingForUserCount, 1);
    assert.deepEqual(Object.keys(progState1.summary).sort(), [
      'activeWorkspaceCount',
      'idleWorkspaceCount',
      'totalActiveWorkers',
      'totalWorkingNow',
      'workspaceCount'
    ]);

    // Simulate user replying in chat after silence was set
    const newerPromptIso = new Date(Date.now() + 60_000).toISOString();
    fs.appendFileSync(
      transcriptPath,
      JSON.stringify({ type: 'USER_INPUT', created_at: newerPromptIso, content: 'Yes, proceed now!' }) + '\n' +
      JSON.stringify({ type: 'PLANNER_RESPONSE', created_at: newerPromptIso, content: 'Can you confirm again?' }) + '\n',
      'utf8'
    );
    clearBrainInspectorCache();

    const board2 = getWorkspaceBoardState(wsDir);
    const s1AfterReply = board2.atomicProjects.find((a) => a.conversationId === 'conv-wait-silenced');
    assert.equal(s1AfterReply.isSilenced, false);
  } finally {
    clearBrainInspectorCache();
    fs.rmSync(progDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test('processHookEvent (R8 / #30) - Happy Path: PreInvocation immediately clears silencedUntil and silencedAt even within heartbeat window', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'solony-hook-silence-'));
  try {
    execFileSync('git', ['init', '-b', 'feat/r8-silence'], { cwd: tmpDir, stdio: 'ignore' });
    initWorkspace(tmpDir, { workspaceId: 'hook-silence', name: 'Hook Silence', description: '' });
    const sessionFile = path.join(tmpDir, '.solony', 'sessions', 'conv-hook-silence.json');
    const nowIso = new Date().toISOString();
    writeJsonAtomic(sessionFile, {
      schemaVersion: '0.2.0',
      conversationId: 'conv-hook-silence',
      workspaceRoot: tmpDir,
      tier: 'ATOMIC',
      title: 'Hook Silence Test',
      status: 'WAITING_FOR_USER',
      isWorking: true,
      lastEvent: 'PreInvocation',
      silencedUntil: 'indefinite',
      silencedAt: nowIso,
      git: { branch: 'feat/r8-silence', uncommittedFiles: 0 },
      updatedAt: nowIso
    });

    processHookEvent('PreInvocation', {
      conversationId: 'conv-hook-silence',
      workspacePaths: [tmpDir]
    });

    const afterPre = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterPre.silencedUntil, null);
    assert.equal(afterPre.silencedAt, null);

    // Also verify Stop clears any residual silence fields
    writeJsonAtomic(sessionFile, { ...afterPre, silencedUntil: 'indefinite', silencedAt: nowIso });
    processHookEvent('Stop', {
      conversationId: 'conv-hook-silence',
      workspacePaths: [tmpDir]
    });
    const afterStop = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
    assert.equal(afterStop.silencedUntil, null);
    assert.equal(afterStop.silencedAt, null);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sortBoardCards triage mode (R8 / #30) - Happy Path: demotes silenced WAITING_FOR_USER cards below active and idle IN_PROGRESS in both core and UI sorters', () => {
  const futureUntil = new Date(Date.now() + 86_400_000).toISOString();
  const cards = [
    { conversationId: 'completed', status: 'COMPLETED' },
    { conversationId: 'silenced-wait', status: 'WAITING_FOR_USER', isWaitingForUser: true, silencedUntil: futureUntil },
    { conversationId: 'idle-prog', status: 'IN_PROGRESS', isWorking: false },
    { conversationId: 'work-prog', status: 'IN_PROGRESS', isWorking: true },
    { conversationId: 'active-wait', status: 'WAITING_FOR_USER', isWaitingForUser: true },
    { conversationId: 'blocked', status: 'BLOCKED' }
  ];

  const expectedOrder = ['blocked', 'active-wait', 'work-prog', 'idle-prog', 'silenced-wait', 'completed'];
  assert.deepEqual(sortBoardCards(cards, { sortMode: 'triage' }).map((c) => c.conversationId), expectedOrder);
  assert.deepEqual(sortBoardCardsUi(cards, { sortMode: 'triage' }).map((c) => c.conversationId), expectedOrder);
});

test('UI helpers (R8 / #30) - Happy Path: isSessionSilenced, formatSilenceRemaining, resolveSessionProgressTone, renderSessionChatControl, renderSessionCard, renderClusterCard, and dismissOverflowMenus', () => {
  const nowMs = Date.parse('2026-11-13T12:00:00.000Z');
  const oneDayLater = new Date(nowMs + 86_400_000).toISOString();
  const sixHoursLater = new Date(nowMs + 6 * 3_600_000).toISOString();

  assert.equal(isSessionSilenced({ isWorking: false, silencedUntil: oneDayLater }, nowMs), true);
  assert.equal(isSessionSilenced({ isWorking: true, silencedUntil: oneDayLater }, nowMs), false);
  assert.equal(isSessionSilenced({ isWorking: false, silencedUntil: oneDayLater }, Date.parse(oneDayLater)), false);

  assert.equal(formatSilenceRemaining('indefinite', nowMs), 'indefinitely');
  assert.equal(formatSilenceRemaining(sixHoursLater, nowMs), '6h left');
  assert.equal(formatSilenceRemaining(oneDayLater, nowMs), '1d left');
  assert.equal(formatSilenceRemaining(null, nowMs), '');

  const nonWaitingHtml = renderSessionChatControl({
    conversationId: 'sess-normal',
    isWorking: false,
    status: 'IN_PROGRESS',
    progress: { percent: 30, status: 'IN_PROGRESS' }
  }, { nowMs });
  assert.doesNotMatch(nonWaitingHtml, /chat-alert-split-wrap/);
  assert.match(nonWaitingHtml, /data-open-chat="sess-normal"/);

  const waitingCardHtml = renderSessionCard({
    conversationId: 'sess-wait',
    title: 'Waiting Card',
    isWorking: false,
    isWaitingForUser: true,
    status: 'WAITING_FOR_USER',
    progress: { percent: 50, status: 'WAITING_FOR_USER', reason: 'Need choice' },
    git: { branch: 'feat/r8', uncommittedFiles: 0 }
  }, false, { openOverflowMenuId: 'silence:sess-wait' });
  assert.match(waitingCardHtml, /class="card-inline-progress tone-waiting"/);
  assert.match(waitingCardHtml, /class="icon-btn is-waiting-user" data-open-chat="sess-wait"/);
  assert.match(waitingCardHtml, /data-overflow-toggle="silence:sess-wait"/);
  assert.match(waitingCardHtml, /data-silence-duration="1d"/);
  assert.match(waitingCardHtml, /data-silence-duration="1w"/);
  assert.match(waitingCardHtml, /data-silence-duration="indefinite"/);
  assert.doesNotMatch(waitingCardHtml, /data-silence-duration="off"/);

  const silencedSess = {
    conversationId: 'sess-silenced',
    title: 'Silenced Card',
    isWorking: false,
    isWaitingForUser: true,
    status: 'WAITING_FOR_USER',
    silencedUntil: new Date(Date.now() + 86_400_000).toISOString(),
    silencedAt: new Date().toISOString(),
    progress: { percent: 50, status: 'WAITING_FOR_USER', reason: 'Need choice' },
    git: { branch: 'feat/r8', uncommittedFiles: 0 }
  };
  assert.equal(resolveSessionProgressTone(silencedSess), 'waiting-silenced');

  const silencedCardHtml = renderSessionCard(silencedSess, false, { openOverflowMenuId: 'silence:sess-silenced' });
  assert.match(silencedCardHtml, /class="card-inline-progress tone-waiting-silenced"/);
  assert.match(silencedCardHtml, /data-checkpoint-status="WAITING_FOR_USER"/);
  assert.match(silencedCardHtml, /class="icon-btn is-waiting-silenced" data-open-chat="sess-silenced"/);
  assert.doesNotMatch(silencedCardHtml, /class="icon-btn is-waiting-user"/);
  assert.match(silencedCardHtml, /data-silence-duration="off"[^>]*>.*Unsilence alert/);
  assert.match(silencedCardHtml, /Silenced • 1d left/);

  // Cluster member mini-card renders split silence control too
  const clusterHtml = renderClusterCard({
    clusterId: 'cl-r8',
    title: 'Cluster R8',
    progress: { percent: 50 },
    sessions: [silencedSess]
  });
  assert.match(clusterHtml, /data-overflow-wrap="silence:sess-silenced"/);
  assert.match(clusterHtml, /data-silence-duration="off"/);

  // dismissOverflowMenus closes open silence dropdowns cleanly
  const wrapClasses = new Set(['overflow-menu-wrap', 'chat-alert-split-wrap', 'is-open']);
  const btnClasses = new Set(['icon-btn', 'overflow-btn', 'chat-alert-chevron-btn', 'active']);
  const ddClasses = new Set(['overflow-menu-dropdown', 'silence-menu-dropdown']);
  const makeClsList = (set) => ({
    remove: (c) => set.delete(c),
    add: (c) => set.add(c),
    contains: (c) => set.has(c)
  });
  const mockDoc = {
    querySelectorAll: (sel) => {
      if (sel === '.overflow-menu-wrap.is-open') return [{ classList: makeClsList(wrapClasses) }];
      if (sel === '.overflow-btn.active') return [{ classList: makeClsList(btnClasses) }];
      if (sel === '.overflow-menu-dropdown:not(.hidden)') return [{ classList: makeClsList(ddClasses) }];
      return [];
    }
  };
  assert.equal(dismissOverflowMenus(mockDoc), 1);
  assert.equal(wrapClasses.has('is-open'), false);
  assert.equal(btnClasses.has('active'), false);
  assert.equal(ddClasses.has('hidden'), true);
});

test('UI helpers (R8 / #30) - Failure Paths 1 & 2: isSessionSilenced, formatSilenceRemaining, and renderSessionChatControl validate inputs', () => {
  assert.throws(() => isSessionSilenced(null), {
    name: 'TypeError',
    message: /CRITICAL: sess must be a non-null plain object\./
  });
  assert.throws(() => isSessionSilenced({}, -10), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a positive finite number\./
  });

  assert.throws(() => formatSilenceRemaining(12345), {
    name: 'TypeError',
    message: /CRITICAL: silencedUntil must be a string, null, or undefined\./
  });
  assert.throws(() => formatSilenceRemaining('indefinite', 0), {
    name: 'TypeError',
    message: /CRITICAL: nowMs must be a positive finite number\./
  });

  assert.throws(() => renderSessionChatControl({}), {
    name: 'TypeError',
    message: /CRITICAL: sess with a non-empty conversationId string is required\./
  });
  assert.throws(() => renderSessionChatControl({ conversationId: 'c1' }, 'bad'), {
    name: 'TypeError',
    message: /CRITICAL: options must be a non-null plain object\./
  });
});

test('Sidecar wiring & styles (R8 / #30) - Happy Path: server.mjs, app.js, and styles.css contain silence endpoint, click handler, and styles', () => {
  const serverSrc = fs.readFileSync(path.join(WORKTREE_ROOT, 'sidecars', 'solony-panel', 'server.mjs'), 'utf8');
  const appSrc = fs.readFileSync(path.join(WORKTREE_ROOT, 'sidecars', 'solony-panel', 'ui', 'app.js'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(WORKTREE_ROOT, 'sidecars', 'solony-panel', 'ui', 'styles.css'), 'utf8');

  assert.match(serverSrc, /app\.api\('\/api\/silence-session'/);
  assert.match(serverSrc, /setSessionAlertSilence/);
  assert.match(appSrc, /data-silence-session/);
  assert.match(appSrc, /\/api\/silence-session/);
  assert.match(cssSrc, /\.tone-waiting-silenced/);
  assert.match(cssSrc, /\.chat-alert-split-wrap/);
  assert.match(cssSrc, /\.icon-btn\.is-waiting-silenced/);
});
