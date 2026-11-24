import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACTIVE_MODEL_ID,
  DEFAULT_AGY_MODELS,
  LOADING_PHASES,
  buildProvisionalGitState,
  buildSessionGitKey,
  clearSessionGitStateCache,
  createLoadingProgressTracker,
  getHydrationBreakdown,
  getHydrationStatus,
  getModelCatalogForState,
  getProgramPortfolioStateAsync,
  getWorkspaceBoardState,
  initProgram,
  initWorkspace,
  invalidateSessionGitStateCache,
  primeSessionGitStateCache,
  resetHydrationState,
  resolveSessionGitForRead,
  scheduleHydrationTask,
  setHydrationConcurrency,
  waitForHydrationIdle
} from '../src/core/solony-core.mjs';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const deferred = () => {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
};

const SESSION = Object.freeze({
  conversationId: 'conv-hydrate-1',
  isLinkedWorktree: true,
  worktreePath: 'C:/does-not-matter/wt',
  git: { branch: 'feat/x', uncommittedFiles: 2, dirtyFiles: [{ status: 'M', path: 'a.js' }], lastCommit: 'abc1234 init', aheadCount: 3 }
});
const LIVE_GIT = Object.freeze({ branch: 'feat/x', uncommittedFiles: 0, dirtyFiles: [], lastCommit: 'def5678 live', aheadCount: 4, isMerged: false });

test('scheduleHydrationTask - Happy Path: dedupes by key and bounds concurrency', async () => {
  resetHydrationState();
  setHydrationConcurrency(2);
  let active = 0;
  let peak = 0;
  const gate = deferred();
  const makeTask = (value) => async () => {
    active += 1;
    peak = Math.max(peak, active);
    await gate.promise;
    active -= 1;
    return value;
  };
  const p1 = scheduleHydrationTask('k1', makeTask(1));
  const p1Again = scheduleHydrationTask('k1', makeTask(99));
  const p2 = scheduleHydrationTask('k2', makeTask(2));
  const p3 = scheduleHydrationTask('k3', makeTask(3));
  assert.equal(p1, p1Again, 'same key while queued/running returns the same promise');
  await new Promise((r) => setImmediate(r));
  assert.equal(getHydrationStatus().running, 2);
  assert.equal(getHydrationStatus().queued, 1);
  gate.resolve();
  assert.deepEqual(await Promise.all([p1, p2, p3]), [1, 2, 3]);
  await waitForHydrationIdle();
  assert.equal(peak, 2);
  assert.deepEqual(getHydrationStatus().failures, []);
  resetHydrationState();
});

test('scheduleHydrationTask - Failure Path 1: invalid key, taskFn, or concurrency throws TypeError', () => {
  assert.throws(() => scheduleHydrationTask('', () => 1), { name: 'TypeError', message: /CRITICAL: hydration task key/ });
  assert.throws(() => scheduleHydrationTask('k', 'nope'), { name: 'TypeError', message: /CRITICAL: hydration taskFn/ });
  assert.throws(() => setHydrationConcurrency(0), { name: 'TypeError', message: /CRITICAL: hydration concurrency/ });
  assert.throws(() => setHydrationConcurrency(1.5), { name: 'TypeError' });
});

test('scheduleHydrationTask - Failure Path 2: failing task rejects, is recorded in status, and does not block the queue', async () => {
  resetHydrationState();
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    const failing = scheduleHydrationTask('boom', () => { throw new Error('git exploded'); });
    await assert.rejects(failing, /git exploded/);
    const failures = getHydrationStatus().failures;
    assert.equal(failures.length, 1);
    assert.equal(failures[0].key, 'boom');
    assert.match(failures[0].message, /git exploded/);
    assert.equal(await scheduleHydrationTask('after', () => 'ok'), 'ok');
  } finally {
    console.warn = originalWarn;
    resetHydrationState();
  }
});

test('buildProvisionalGitState - Happy Path: maps stored session git without spawning processes', () => {
  const git = buildProvisionalGitState({ ...SESSION, cleanedBranch: 'feat/old', git: { ...SESSION.git, worktreeCleaned: true } });
  assert.equal(git.branch, 'feat/x');
  assert.equal(git.uncommittedFiles, 2);
  assert.equal(git.aheadCount, 3);
  assert.equal(git.unpushedCommits, 3);
  assert.equal(git.isMerged, true);
  assert.equal(git.worktreeCleaned, true);
  assert.equal(git.cleanedBranch, 'feat/old');
  assert.equal(git.provisional, true);
  assert.deepEqual(git.conflictFiles, []);
  const bare = buildProvisionalGitState({ conversationId: 'no-git' });
  assert.equal(bare.branch, 'main');
  assert.equal(bare.lastCommit, '');
});

test('buildProvisionalGitState & buildSessionGitKey - Failure Paths 1 & 2: null or array sessions throw TypeError', () => {
  assert.throws(() => buildProvisionalGitState(null), { name: 'TypeError', message: /CRITICAL: sess must be a non-null object/ });
  assert.throws(() => buildProvisionalGitState([]), { name: 'TypeError' });
  assert.throws(() => buildSessionGitKey(undefined), { name: 'TypeError' });
});

test('resolveSessionGitForRead - Happy Path: background mode serves provisional state when cold, then hydrated state', async () => {
  resetHydrationState();
  let asyncCalls = 0;
  let syncCalls = 0;
  const opts = {
    isWorking: false,
    hydration: 'background',
    resolveSync: () => { syncCalls += 1; return LIVE_GIT; },
    resolveAsync: async () => { asyncCalls += 1; return LIVE_GIT; }
  };
  const cold = resolveSessionGitForRead(SESSION, opts);
  assert.equal(cold.cold, true);
  assert.equal(cold.git.provisional, true);
  assert.equal(cold.git.uncommittedFiles, 2);
  await waitForHydrationIdle();
  const warm = resolveSessionGitForRead(SESSION, opts);
  assert.equal(warm.cold, false);
  assert.deepEqual(warm.git, LIVE_GIT);
  assert.equal(asyncCalls, 1);
  assert.equal(syncCalls, 0, 'background mode never probes git synchronously');

  // Stale-while-revalidate: an expired entry is served immediately while refreshing.
  const stale = resolveSessionGitForRead(SESSION, { ...opts, nowMs: Date.now() + 60_000 });
  assert.equal(stale.cold, false);
  assert.deepEqual(stale.git, LIVE_GIT);
  await waitForHydrationIdle();
  assert.equal(asyncCalls, 2);

  // Sync mode probes synchronously on a miss (mutation responses need live state).
  clearSessionGitStateCache();
  const requestCache = new Map();
  const sync = resolveSessionGitForRead(SESSION, { ...opts, hydration: 'sync', requestCache });
  assert.equal(sync.cold, false);
  assert.deepEqual(sync.git, LIVE_GIT);
  assert.equal(syncCalls, 1);
  assert.equal(resolveSessionGitForRead(SESSION, { ...opts, hydration: 'sync', requestCache, nowMs: Date.now() + 60_000 }), sync);
  assert.equal(syncCalls, 1, 'per-request cache short-circuits repeated reads');
  resetHydrationState();
});

test('resolveSessionGitForRead - Failure Path 1: invalid session, options, hydration mode, or isWorking throws TypeError', () => {
  assert.throws(() => resolveSessionGitForRead(null, { isWorking: false, hydration: 'sync' }), { name: 'TypeError' });
  assert.throws(() => resolveSessionGitForRead(SESSION, null), { name: 'TypeError', message: /CRITICAL: options/ });
  assert.throws(() => resolveSessionGitForRead(SESSION, { isWorking: false, hydration: 'eager' }), { name: 'TypeError', message: /hydration must be 'sync' or 'background'/ });
  assert.throws(() => resolveSessionGitForRead(SESSION, { isWorking: 'yes', hydration: 'sync' }), { name: 'TypeError', message: /isWorking must be a boolean/ });
  assert.throws(() => resolveSessionGitForRead(SESSION, { isWorking: false, hydration: 'sync', requestCache: {} }), { name: 'TypeError', message: /requestCache must be a Map/ });
});

test('resolveSessionGitForRead - Failure Path 2: failed or invalidated background probes never overwrite fresher state', async () => {
  resetHydrationState();
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    // Failure → recorded and backed off with the provisional state for one TTL window.
    let calls = 0;
    const failing = { isWorking: false, hydration: 'background', resolveAsync: async () => { calls += 1; throw new Error('worktree vanished'); } };
    resolveSessionGitForRead(SESSION, failing);
    await waitForHydrationIdle();
    assert.equal(getHydrationStatus().failures.length, 1);
    const backedOff = resolveSessionGitForRead(SESSION, failing);
    assert.equal(backedOff.cold, false);
    assert.equal(backedOff.git.provisional, true);
    await waitForHydrationIdle();
    assert.equal(calls, 1, 'no re-probe within the back-off window');

    // A cache clear (e.g. after a commit) invalidates an in-flight probe started before it.
    resetHydrationState();
    const gate = deferred();
    resolveSessionGitForRead(SESSION, { isWorking: false, hydration: 'background', resolveAsync: async () => { await gate.promise; return LIVE_GIT; } });
    clearSessionGitStateCache();
    gate.resolve();
    await waitForHydrationIdle();
    const afterClear = resolveSessionGitForRead(SESSION, { isWorking: false, hydration: 'background', resolveAsync: async () => LIVE_GIT });
    assert.equal(afterClear.cold, true, 'pre-clear result was discarded');
    await waitForHydrationIdle();
  } finally {
    console.warn = originalWarn;
    resetHydrationState();
  }
});

test('getModelCatalogForState - Happy Path: curated defaults on cold start, discovered catalog after background hydration', async () => {
  resetHydrationState();
  let discoverCalls = 0;
  const discovered = { models: [{ id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' }], activeModelId: 'claude-opus-5-5-medium' };
  const discoverFn = () => { discoverCalls += 1; return discovered; };
  const cold = getModelCatalogForState({ discoverFn });
  assert.equal(cold.hydrating, true);
  assert.equal(cold.activeModelId, DEFAULT_ACTIVE_MODEL_ID);
  assert.equal(cold.models.length, DEFAULT_AGY_MODELS.length);
  assert.equal(discoverCalls, 0, 'discovery is deferred off the request path');
  await waitForHydrationIdle();
  const warm = getModelCatalogForState({ discoverFn });
  assert.equal(warm.hydrating, false);
  assert.equal(warm.activeModelId, 'claude-opus-5-5-medium');
  assert.deepEqual(warm.models, discovered.models);
  assert.notEqual(warm.models[0], discovered.models[0], 'returns defensive copies');
  await waitForHydrationIdle();
  assert.equal(discoverCalls, 1, 'fresh snapshot is not re-discovered');
  resetHydrationState();
});

test('getModelCatalogForState - Failure Paths 1 & 2: invalid options throw; invalid discovery result is recorded and keeps defaults', async () => {
  assert.throws(() => getModelCatalogForState(null), { name: 'TypeError' });
  assert.throws(() => getModelCatalogForState({ discoverFn: 42 }), { name: 'TypeError', message: /discoverFn must be a function/ });
  assert.throws(() => getModelCatalogForState({ nowMs: Number.NaN }), { name: 'TypeError', message: /nowMs/ });
  resetHydrationState();
  const originalWarn = console.warn;
  console.warn = () => {};
  try {
    getModelCatalogForState({ discoverFn: () => ({ models: 'bad' }) });
    await waitForHydrationIdle();
    assert.match(getHydrationStatus().failures[0].message, /invalid catalog/);
    assert.equal(getModelCatalogForState({ discoverFn: () => ({ models: 'bad' }) }).hydrating, true);
    await waitForHydrationIdle();
  } finally {
    console.warn = originalWarn;
    resetHydrationState();
  }
});

test('invalidateSessionGitStateCache - Happy Path: scopes invalidation to target worktree, session, or workspace without evicting unrelated caches or probes', async () => {
  resetHydrationState();
  const sessA1 = {
    conversationId: 'conv-a1',
    workspaceRoot: 'C:/repos/wsA',
    isLinkedWorktree: true,
    worktreePath: 'C:/repos/wsA/.solony/worktrees/wt1',
    git: { branch: 'feat/wt1', lastCommit: 'aaa1111 wt1' }
  };
  const sessA2 = {
    conversationId: 'conv-a2',
    workspaceRoot: 'C:/repos/wsA',
    isLinkedWorktree: true,
    worktreePath: 'C:/repos/wsA/.solony/worktrees/wt2',
    git: { branch: 'feat/wt2', lastCommit: 'aaa2222 wt2' }
  };
  const sessAMain = {
    conversationId: 'conv-a-main',
    workspaceRoot: 'C:/repos/wsA',
    isLinkedWorktree: false,
    git: { branch: 'main', lastCommit: 'aaa0000 main' }
  };
  const sessB1 = {
    conversationId: 'conv-b1',
    workspaceRoot: 'C:/repos/wsB',
    isLinkedWorktree: true,
    worktreePath: 'C:/repos/wsB/.solony/worktrees/wtB',
    git: { branch: 'feat/wtb', lastCommit: 'bbb1111 wtb' }
  };

  const gitFor = (branch) => ({ ...LIVE_GIT, branch });
  resolveSessionGitForRead(sessA1, { isWorking: false, hydration: 'sync', resolveSync: () => gitFor('feat/wt1') });
  resolveSessionGitForRead(sessA2, { isWorking: false, hydration: 'sync', resolveSync: () => gitFor('feat/wt2') });
  resolveSessionGitForRead(sessAMain, { isWorking: false, hydration: 'sync', resolveSync: () => gitFor('main') });
  resolveSessionGitForRead(sessB1, { isWorking: false, hydration: 'sync', resolveSync: () => gitFor('feat/wtb') });

  // 1. Worktree-scoped invalidation evicts only sessA1 (case-insensitive path matching).
  const wtRes = invalidateSessionGitStateCache({ worktreePath: 'c:/repos/wsA/.solony/worktrees/wt1' });
  assert.equal(wtRes.invalidatedCount, 1);
  assert.equal(resolveSessionGitForRead(sessA1, { isWorking: false, hydration: 'background', resolveAsync: async () => gitFor('feat/wt1') }).cold, true);
  assert.equal(resolveSessionGitForRead(sessA2, { isWorking: false, hydration: 'sync', resolveSync: () => { throw new Error('unexpected sync'); } }).cold, false);
  assert.equal(resolveSessionGitForRead(sessB1, { isWorking: false, hydration: 'sync', resolveSync: () => { throw new Error('unexpected sync'); } }).cold, false);
  await waitForHydrationIdle();

  // 2. Workspace-scoped invalidation evicts all wsA sessions (root + worktrees) while keeping wsB warm.
  const wsRes = invalidateSessionGitStateCache({ workspaceRoot: 'C:/repos/wsA' });
  assert.equal(wsRes.invalidatedCount, 3);
  assert.equal(resolveSessionGitForRead(sessB1, { isWorking: false, hydration: 'sync', resolveSync: () => { throw new Error('unexpected sync'); } }).cold, false);

  // 3. In-flight background probes for the invalidated session are discarded while unrelated workspaces populate cache.
  resetHydrationState();
  const gateA = deferred();
  const gateB = deferred();
  resolveSessionGitForRead(sessA1, { isWorking: false, hydration: 'background', resolveAsync: async () => { await gateA.promise; return gitFor('feat/wt1'); } });
  resolveSessionGitForRead(sessB1, { isWorking: false, hydration: 'background', resolveAsync: async () => { await gateB.promise; return gitFor('feat/wtb'); } });
  invalidateSessionGitStateCache({ conversationId: 'conv-a1' });
  gateA.resolve();
  gateB.resolve();
  await waitForHydrationIdle();

  assert.equal(resolveSessionGitForRead(sessA1, { isWorking: false, hydration: 'background', resolveAsync: async () => gitFor('feat/wt1') }).cold, true);
  assert.equal(resolveSessionGitForRead(sessB1, { isWorking: false, hydration: 'background', resolveAsync: async () => gitFor('feat/wtb') }).cold, false);
  await waitForHydrationIdle();
  resetHydrationState();
});

test('invalidateSessionGitStateCache - Failure Paths 1 & 2: invalid scope objects or empty/blank selectors throw TypeError', () => {
  assert.throws(() => invalidateSessionGitStateCache(null), { name: 'TypeError', message: /CRITICAL: scope must be a non-null plain object/ });
  assert.throws(() => invalidateSessionGitStateCache([]), { name: 'TypeError', message: /CRITICAL: scope must be a non-null plain object/ });
  assert.throws(() => invalidateSessionGitStateCache({}), { name: 'TypeError', message: /CRITICAL: scope must specify at least one/ });
  assert.throws(() => invalidateSessionGitStateCache({ conversationId: '   ' }), { name: 'TypeError', message: /CRITICAL: scope\.conversationId must be a non-empty string/ });
  assert.throws(() => invalidateSessionGitStateCache({ worktreePath: 42 }), { name: 'TypeError', message: /CRITICAL: scope\.worktreePath must be a non-empty string/ });
  assert.throws(() => invalidateSessionGitStateCache({ workspaceRoot: '' }), { name: 'TypeError', message: /CRITICAL: scope\.workspaceRoot must be a non-empty string/ });
});

test('primeSessionGitStateCache - Happy Path: primes authoritative live git state and avoids redundant sync/async probes', () => {
  resetHydrationState();
  const primed = primeSessionGitStateCache(SESSION, { ...LIVE_GIT, provisional: true }, { workspaceRoot: 'C:/does-not-matter' });
  assert.equal('provisional' in primed.git, false);
  assert.deepEqual(primed.git, LIVE_GIT);

  const syncRead = resolveSessionGitForRead(SESSION, {
    isWorking: false,
    hydration: 'sync',
    resolveSync: () => { throw new Error('must not call resolveSync after priming'); }
  });
  assert.equal(syncRead.cold, false);
  assert.deepEqual(syncRead.git, LIVE_GIT);

  const bgRead = resolveSessionGitForRead(SESSION, {
    isWorking: false,
    hydration: 'background',
    resolveAsync: async () => { throw new Error('must not call resolveAsync after priming'); }
  });
  assert.equal(bgRead.cold, false);
  assert.deepEqual(bgRead.git, LIVE_GIT);
  resetHydrationState();
});

test('primeSessionGitStateCache - Failure Paths 1 & 2: invalid sess, gitState, or options throw TypeError', () => {
  assert.throws(() => primeSessionGitStateCache(null, LIVE_GIT), { name: 'TypeError', message: /CRITICAL: sess must be a non-null plain object/ });
  assert.throws(() => primeSessionGitStateCache([], LIVE_GIT), { name: 'TypeError', message: /CRITICAL: sess must be a non-null plain object/ });
  assert.throws(() => primeSessionGitStateCache(SESSION, null), { name: 'TypeError', message: /CRITICAL: gitState must be a non-null plain object/ });
  assert.throws(() => primeSessionGitStateCache(SESSION, []), { name: 'TypeError', message: /CRITICAL: gitState must be a non-null plain object/ });
  assert.throws(() => primeSessionGitStateCache(SESSION, LIVE_GIT, null), { name: 'TypeError', message: /CRITICAL: options must be a plain object/ });
  assert.throws(() => primeSessionGitStateCache(SESSION, LIVE_GIT, { nowMs: Number.NaN }), { name: 'TypeError', message: /CRITICAL: options\.nowMs must be a finite number/ });
  assert.throws(() => primeSessionGitStateCache(SESSION, LIVE_GIT, { workspaceRoot: 123 }), { name: 'TypeError', message: /CRITICAL: options\.workspaceRoot must be a string/ });
});

test('createLoadingProgressTracker & getHydrationBreakdown (#137) - Happy Path: tracks live stages, elapsed time, and in-flight hydration categories', async () => {
  resetHydrationState();
  assert.ok(LOADING_PHASES.includes('detecting'));
  assert.ok(LOADING_PHASES.includes('workspaces'));
  assert.ok(LOADING_PHASES.includes('ready'));

  const tracker = createLoadingProgressTracker();
  const idle = tracker.getStatus('C:/repo/demo', 1000);
  assert.equal(idle.phase, 'idle');
  assert.equal(idle.hydrating.active, false);

  tracker.begin('C:/repo/demo', { phase: 'detecting', step: 1, totalSteps: 5, label: 'Detecting workspace mode…', nowMs: 1000 });
  tracker.update('C:/repo/demo', { phase: 'sessions', step: 2, label: 'Scanning active sessions…', detail: 'Solony', nowMs: 2500 });

  const gateGit = deferred();
  const gateModels = deferred();
  scheduleHydrationTask('git:test-breakdown', () => gateGit.promise);
  scheduleHydrationTask('models:catalog', () => gateModels.promise);

  const mid = tracker.getStatus('C:/repo/demo', 4200);
  assert.equal(mid.phase, 'sessions');
  assert.equal(mid.step, 2);
  assert.equal(mid.totalSteps, 5);
  assert.equal(mid.label, 'Scanning active sessions…');
  assert.equal(mid.detail, 'Solony');
  assert.equal(mid.elapsedMs, 3200);
  assert.equal(mid.hydrating.active, true);
  assert.equal(mid.hydrating.git, true);
  assert.equal(mid.hydrating.models, true);

  const breakdown = getHydrationBreakdown();
  assert.equal(breakdown.active, true);
  assert.equal(breakdown.git, true);
  assert.equal(breakdown.models, true);

  tracker.complete('C:/repo/demo', { label: 'Workspace ready', nowMs: 5000 });
  const done = tracker.getStatus('C:/repo/demo', 9000);
  assert.equal(done.phase, 'ready');
  assert.equal(done.step, 5);
  assert.equal(done.elapsedMs, 4000);

  gateGit.resolve('ok');
  gateModels.resolve('ok');
  await waitForHydrationIdle();
  assert.equal(getHydrationBreakdown().active, false);

  tracker.reset();
  assert.equal(tracker.getStatus(undefined, 10000).phase, 'idle');
});

test('createLoadingProgressTracker (#137) - Failure Paths 1 & 2: invalid workspaceKey, phase, step, or patch throws TypeError', () => {
  const tracker = createLoadingProgressTracker();
  assert.throws(() => tracker.begin('', {}), { name: 'TypeError', message: /CRITICAL: workspaceKey/ });
  assert.throws(() => tracker.begin('C:/repo', { phase: 'bogus' }), { name: 'TypeError', message: /CRITICAL: phase/ });
  assert.throws(() => tracker.update('C:/repo', null), { name: 'TypeError', message: /CRITICAL: patch/ });
  assert.throws(() => tracker.update('C:/repo', { step: -1 }), { name: 'TypeError', message: /CRITICAL: step/ });
  assert.throws(() => tracker.complete('C:/repo', { nowMs: Number.NaN }), { name: 'TypeError', message: /CRITICAL: nowMs/ });
  assert.throws(() => tracker.getStatus('   '), { name: 'TypeError', message: /CRITICAL: workspaceKey/ });
});

test('getWorkspaceBoardState & getProgramPortfolioStateAsync (#137) - Happy Path & Failure Paths: emits stage progress and hydrationDetails', async () => {
  const tempBase = mkdtempSync(join(tmpdir(), 'solony-137-'));
  try {
    const wsDir = join(tempBase, 'ws-a');
    const progDir = join(tempBase, 'prog-hq');
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(progDir, { recursive: true });
    initWorkspace(wsDir, { workspaceId: 'ws-a', name: 'Alpha Repo', description: '' });
    initProgram(progDir, { programId: 'prog-hq', name: 'HQ Program', objective: '' });

    const wsStages = [];
    const board = getWorkspaceBoardState(wsDir, {
      hydration: 'background',
      onProgress: (stage) => wsStages.push(stage.phase)
    });
    assert.deepEqual(wsStages, ['sessions', 'issues']);
    assert.equal(typeof board.hydrationDetails, 'object');
    assert.equal(typeof board.hydrationDetails.git, 'boolean');
    assert.equal(typeof board.hydrationDetails.issues, 'boolean');

    const progState = await getProgramPortfolioStateAsync(progDir, { hydration: 'background', onProgress: () => {} });
    assert.equal(progState.mode, 'PROGRAM');
    assert.equal(typeof progState.hydrationDetails, 'object');

    // Failure paths
    assert.throws(() => getWorkspaceBoardState(wsDir, { onProgress: 'not-a-fn' }), {
      name: 'TypeError',
      message: /CRITICAL: options\.onProgress/
    });
    await assert.rejects(() => getProgramPortfolioStateAsync('', {}), {
      name: 'TypeError',
      message: /CRITICAL: programRoot/
    });
    await assert.rejects(() => getProgramPortfolioStateAsync(progDir, { onProgress: 42 }), {
      name: 'TypeError',
      message: /CRITICAL: options\.onProgress/
    });
  } finally {
    try {
      rmSync(tempBase, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Ignore transient Windows directory lock from background gh probe
    }
  }
});
