import { normalizePath } from './git-resolver.mjs';
import { resolveSessionGitState, resolveSessionGitStateAsync } from './git-status-reader.mjs';
import {
  DEFAULT_ACTIVE_MODEL_ID,
  DEFAULT_AGY_MODELS,
  MODEL_CATALOG_TTL_MS,
  discoverAvailableModelsAsync
} from './worker-launcher.mjs';

/**
 * Background hydration for the sidecar `/api/state` endpoint (R33 / #66).
 *
 * Cold `/api/state` used to block on per-session `git` probes, `gh issue list`, and model
 * discovery. This module lets the board render immediately from cached/stored data
 * (stale-while-revalidate) while live values are refreshed by a bounded, deduplicated
 * background task queue and surfaced on the next poll.
 */

/** @typedef {'sync' | 'background'} HydrationMode */

const DEFAULT_CONCURRENCY = 4;
const SESSION_GIT_CACHE_TTL_ACTIVE_MS = 3500;
const SESSION_GIT_CACHE_TTL_IDLE_MS = 30_000;
const MODEL_CATALOG_SNAPSHOT_TTL_MS = MODEL_CATALOG_TTL_MS;
const MAX_RECORDED_FAILURES = 50;
const MAX_INVALIDATION_LOG = 128;

let concurrency = DEFAULT_CONCURRENCY;
let running = 0;
/** @type {Array<{ key: string, taskFn: () => any, resolve: (v: any) => void, reject: (e: Error) => void }>} */
const queue = [];
/** @type {Map<string, Promise<any>>} */
const inflight = new Map();
/** @type {Map<string, { message: string, at: number }>} */
const failures = new Map();

// Session git: gitKey -> { ts, value, conversationId, workspaceRoot, worktreePath, targetDir }.
// `gitCacheGeneration` + `invalidationLog` invalidate in-flight probes for cleared/scoped targets
// so a slow pre-mutation probe cannot overwrite fresher post-mutation state.
const sessionGitStateCache = new Map();
let gitCacheGeneration = 0;
let invalidationSeq = 0;
/** @type {Array<{ seq: number, conversationId: string, worktreePathLower: string, workspaceRootLower: string }>} */
const invalidationLog = [];

/** @type {{ at: number, value: { models: Array<object>, activeModelId: string } } | null} */
let modelCatalogSnapshot = null;

function recordFailure(key, err) {
  const message = err && err.message ? err.message : String(err);
  failures.delete(key);
  failures.set(key, { message, at: Date.now() });
  while (failures.size > MAX_RECORDED_FAILURES) {
    failures.delete(failures.keys().next().value);
  }
  console.warn(`[solony] background hydration task '${key}' failed: ${message}`);
}

function pumpQueue() {
  while (running < concurrency && queue.length > 0) {
    const job = queue.shift();
    running += 1;
    Promise.resolve()
      .then(() => job.taskFn())
      .then((value) => {
        failures.delete(job.key);
        job.resolve(value);
      }, (err) => {
        recordFailure(job.key, err);
        job.reject(err instanceof Error ? err : new Error(String(err)));
      })
      .finally(() => {
        running -= 1;
        inflight.delete(job.key);
        pumpQueue();
      });
  }
}

/**
 * Schedules a background task. Tasks are deduplicated by `key` (a second call while the first is
 * queued or running returns the same promise) and run with bounded concurrency so cold starts
 * never fan out into dozens of simultaneous `git` processes. Failures are recorded (see
 * {@link getHydrationStatus}) and logged; the returned promise still rejects for awaiting callers.
 * @param {string} key
 * @param {() => any} taskFn Sync or async function.
 * @returns {Promise<any>}
 */
export function scheduleHydrationTask(key, taskFn) {
  if (typeof key !== 'string' || !key.trim()) {
    throw new TypeError('CRITICAL: hydration task key must be a non-empty string.');
  }
  if (typeof taskFn !== 'function') {
    throw new TypeError('CRITICAL: hydration taskFn must be a function.');
  }
  const existing = inflight.get(key);
  if (existing) return existing;
  const promise = new Promise((resolve, reject) => {
    queue.push({ key, taskFn, resolve, reject });
  });
  // Fire-and-forget callers must not crash the sidecar with an unhandled rejection; the failure
  // is already recorded by pumpQueue().
  promise.catch(() => {});
  inflight.set(key, promise);
  pumpQueue();
  return promise;
}

/**
 * Sets the maximum number of concurrently running hydration tasks.
 * @param {number} value Positive integer.
 * @returns {void}
 */
export function setHydrationConcurrency(value) {
  if (!Number.isInteger(value) || value < 1) {
    throw new TypeError('CRITICAL: hydration concurrency must be a positive integer.');
  }
  concurrency = value;
  pumpQueue();
}

/**
 * Returns queue diagnostics for the background hydrator.
 * @returns {{ queued: number, running: number, concurrency: number, failures: Array<{ key: string, message: string, at: number }> }}
 */
export function getHydrationStatus() {
  return {
    queued: queue.length,
    running,
    concurrency,
    failures: [...failures.entries()].map(([key, f]) => ({ key, ...f }))
  };
}

/**
 * Returns a lightweight breakdown of which background hydration categories are currently in flight.
 * @returns {{ active: boolean, git: boolean, models: boolean, queued: number, running: number, inflightCount: number }}
 */
export function getHydrationBreakdown() {
  let git = false;
  let models = false;
  for (const key of inflight.keys()) {
    if (key.startsWith('git:')) git = true;
    else if (key.startsWith('models:')) models = true;
  }
  return {
    active: inflight.size > 0,
    git,
    models,
    queued: queue.length,
    running,
    inflightCount: inflight.size
  };
}

export const LOADING_PHASES = Object.freeze([
  'idle',
  'connecting',
  'detecting',
  'sessions',
  'workspaces',
  'git',
  'issues',
  'models',
  'ready'
]);

const VALID_LOADING_PHASES = new Set(LOADING_PHASES);

/**
 * Creates a lightweight, per-workspace startup/loading stage tracker so `/api/loading-status`
 * can report live stage progression without blocking on I/O.
 * @returns {{ begin: Function, update: Function, complete: Function, getStatus: Function, reset: Function }}
 */
export function createLoadingProgressTracker() {
  const entries = new Map();
  let latestKey = null;

  function assertWorkspaceKey(workspaceKey) {
    if (typeof workspaceKey !== 'string' || !workspaceKey.trim()) {
      throw new TypeError('CRITICAL: workspaceKey must be a non-empty string.');
    }
    return normalizePath(workspaceKey.trim()).toLowerCase();
  }

  function assertPlainObject(val, name) {
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      throw new TypeError(`CRITICAL: ${name} must be a non-null plain object.`);
    }
  }

  function validateStageFields(fields) {
    if (fields.phase !== undefined) {
      if (typeof fields.phase !== 'string' || !VALID_LOADING_PHASES.has(fields.phase)) {
        throw new TypeError(`CRITICAL: phase must be one of: ${LOADING_PHASES.join(', ')}.`);
      }
    }
    if (fields.step !== undefined && (!Number.isInteger(fields.step) || fields.step < 0)) {
      throw new TypeError('CRITICAL: step must be a non-negative integer when provided.');
    }
    if (fields.totalSteps !== undefined && (!Number.isInteger(fields.totalSteps) || fields.totalSteps < 0)) {
      throw new TypeError('CRITICAL: totalSteps must be a non-negative integer when provided.');
    }
    if (fields.label !== undefined && typeof fields.label !== 'string') {
      throw new TypeError('CRITICAL: label must be a string when provided.');
    }
    if (fields.detail !== undefined && typeof fields.detail !== 'string') {
      throw new TypeError('CRITICAL: detail must be a string when provided.');
    }
    if (fields.nowMs !== undefined && (typeof fields.nowMs !== 'number' || !Number.isFinite(fields.nowMs))) {
      throw new TypeError('CRITICAL: nowMs must be a finite number when provided.');
    }
  }

  function begin(workspaceKey, opts = {}) {
    const key = assertWorkspaceKey(workspaceKey);
    assertPlainObject(opts, 'opts');
    validateStageFields(opts);
    const nowMs = opts.nowMs !== undefined ? opts.nowMs : Date.now();
    const record = {
      phase: opts.phase || 'detecting',
      step: opts.step !== undefined ? opts.step : 1,
      totalSteps: opts.totalSteps !== undefined ? opts.totalSteps : 4,
      label: opts.label || 'Detecting workspace mode…',
      detail: opts.detail || '',
      workspaceIndex: Number.isInteger(opts.workspaceIndex) ? opts.workspaceIndex : null,
      workspaceTotal: Number.isInteger(opts.workspaceTotal) ? opts.workspaceTotal : null,
      workspaceName: typeof opts.workspaceName === 'string' ? opts.workspaceName : '',
      startedAtMs: nowMs,
      updatedAtMs: nowMs,
      completedAtMs: null
    };
    entries.set(key, record);
    latestKey = key;
    return { ...record };
  }

  function update(workspaceKey, patch) {
    const key = assertWorkspaceKey(workspaceKey);
    assertPlainObject(patch, 'patch');
    validateStageFields(patch);
    const nowMs = patch.nowMs !== undefined ? patch.nowMs : Date.now();
    const prev = entries.get(key) || {
      phase: 'detecting',
      step: 1,
      totalSteps: 4,
      label: 'Loading workspace state…',
      detail: '',
      workspaceIndex: null,
      workspaceTotal: null,
      workspaceName: '',
      startedAtMs: nowMs,
      updatedAtMs: nowMs,
      completedAtMs: null
    };
    const next = {
      ...prev,
      ...(patch.phase !== undefined ? { phase: patch.phase } : {}),
      ...(patch.step !== undefined ? { step: patch.step } : {}),
      ...(patch.totalSteps !== undefined ? { totalSteps: patch.totalSteps } : {}),
      ...(patch.label !== undefined ? { label: patch.label } : {}),
      ...(patch.detail !== undefined ? { detail: patch.detail } : {}),
      ...(patch.workspaceIndex !== undefined ? { workspaceIndex: Number.isInteger(patch.workspaceIndex) ? patch.workspaceIndex : null } : {}),
      ...(patch.workspaceTotal !== undefined ? { workspaceTotal: Number.isInteger(patch.workspaceTotal) ? patch.workspaceTotal : null } : {}),
      ...(patch.workspaceName !== undefined ? { workspaceName: typeof patch.workspaceName === 'string' ? patch.workspaceName : '' } : {}),
      updatedAtMs: nowMs
    };
    entries.set(key, next);
    latestKey = key;
    return { ...next };
  }

  function complete(workspaceKey, opts = {}) {
    const key = assertWorkspaceKey(workspaceKey);
    assertPlainObject(opts, 'opts');
    validateStageFields(opts);
    const nowMs = opts.nowMs !== undefined ? opts.nowMs : Date.now();
    const prev = entries.get(key);
    const totalSteps = opts.totalSteps !== undefined ? opts.totalSteps : (prev ? prev.totalSteps : 4);
    const next = {
      phase: 'ready',
      step: totalSteps,
      totalSteps,
      label: opts.label || 'Workspace ready',
      detail: opts.detail !== undefined ? opts.detail : (prev ? prev.detail : ''),
      workspaceIndex: null,
      workspaceTotal: prev ? prev.workspaceTotal : null,
      workspaceName: '',
      startedAtMs: prev ? prev.startedAtMs : nowMs,
      updatedAtMs: nowMs,
      completedAtMs: nowMs
    };
    entries.set(key, next);
    latestKey = key;
    return { ...next };
  }

  function getStatus(workspaceKey, nowMs = Date.now()) {
    if (workspaceKey !== undefined && workspaceKey !== null && (typeof workspaceKey !== 'string' || !workspaceKey.trim())) {
      throw new TypeError('CRITICAL: workspaceKey must be a non-empty string when provided.');
    }
    const key = workspaceKey ? normalizePath(workspaceKey.trim()).toLowerCase() : latestKey;
    const record = key ? entries.get(key) : null;
    const hydrating = getHydrationBreakdown();
    if (!record) {
      return {
        phase: 'idle',
        step: 0,
        totalSteps: 0,
        label: 'Connecting to Solony sidecar…',
        detail: '',
        workspaceIndex: null,
        workspaceTotal: null,
        workspaceName: '',
        startedAtMs: null,
        updatedAtMs: null,
        completedAtMs: null,
        elapsedMs: 0,
        hydrating
      };
    }
    const endMs = record.completedAtMs !== null ? record.completedAtMs : nowMs;
    const elapsedMs = record.startedAtMs !== null ? Math.max(0, endMs - record.startedAtMs) : 0;
    return {
      ...record,
      elapsedMs,
      hydrating
    };
  }

  function reset() {
    entries.clear();
    latestKey = null;
  }

  return { begin, update, complete, getStatus, reset };
}

/**
 * Resolves once every queued/running hydration task has settled (including tasks scheduled
 * while waiting). Intended for tests and graceful shutdown.
 * @returns {Promise<void>}
 */
export async function waitForHydrationIdle() {
  while (inflight.size > 0) {
    await Promise.allSettled([...inflight.values()]);
  }
}

function extractSessionCacheMeta(sess, fallbackWorkspaceRoot = '') {
  const conversationId = typeof sess.conversationId === 'string' ? sess.conversationId.trim() : '';
  const rawWs = (typeof sess.workspaceRoot === 'string' && sess.workspaceRoot.trim())
    ? sess.workspaceRoot.trim()
    : (typeof fallbackWorkspaceRoot === 'string' && fallbackWorkspaceRoot.trim() ? fallbackWorkspaceRoot.trim() : '');
  const workspaceRoot = rawWs ? normalizePath(rawWs) : '';
  const worktreePath = (sess.isLinkedWorktree && typeof sess.worktreePath === 'string' && sess.worktreePath.trim())
    ? normalizePath(sess.worktreePath.trim())
    : '';
  const targetDir = worktreePath || workspaceRoot;
  return { conversationId, workspaceRoot, worktreePath, targetDir };
}

function isPathEqualOrInside(candidatePath, rootLower) {
  if (!candidatePath || !rootLower) return false;
  const candLower = candidatePath.toLowerCase();
  return candLower === rootLower || candLower.startsWith(`${rootLower}/`);
}

function matchesInvalidationRule(meta, rule) {
  if (rule.conversationId && meta.conversationId === rule.conversationId) {
    return true;
  }
  if (rule.worktreePathLower) {
    if (meta.worktreePath && meta.worktreePath.toLowerCase() === rule.worktreePathLower) {
      return true;
    }
    if (meta.targetDir && meta.targetDir.toLowerCase() === rule.worktreePathLower) {
      return true;
    }
  }
  if (rule.workspaceRootLower) {
    if (
      isPathEqualOrInside(meta.workspaceRoot, rule.workspaceRootLower) ||
      isPathEqualOrInside(meta.targetDir, rule.workspaceRootLower) ||
      isPathEqualOrInside(meta.worktreePath, rule.workspaceRootLower)
    ) {
      return true;
    }
  }
  return false;
}

function latestMatchingInvalidationSeq(meta) {
  let latest = 0;
  for (const rule of invalidationLog) {
    if (rule.seq > latest && matchesInvalidationRule(meta, rule)) {
      latest = rule.seq;
    }
  }
  return latest;
}

/**
 * Clears the in-memory session Git state cache and invalidates in-flight background probes.
 * @returns {void}
 */
export function clearSessionGitStateCache() {
  sessionGitStateCache.clear();
  gitCacheGeneration += 1;
  invalidationLog.length = 0;
}

/**
 * Invalidates cached and in-flight session Git state entries matching a specific session,
 * worktree, or workspace root while leaving unrelated sessions and workspaces warm.
 * @param {{ conversationId?: string, worktreePath?: string, workspaceRoot?: string }} scope
 * @returns {{ invalidatedCount: number }}
 */
export function invalidateSessionGitStateCache(scope) {
  if (!scope || typeof scope !== 'object' || Array.isArray(scope)) {
    throw new TypeError('CRITICAL: scope must be a non-null plain object.');
  }
  for (const field of ['conversationId', 'worktreePath', 'workspaceRoot']) {
    if (scope[field] !== undefined && (typeof scope[field] !== 'string' || !scope[field].trim())) {
      throw new TypeError(`CRITICAL: scope.${field} must be a non-empty string when provided.`);
    }
  }
  const conversationId = scope.conversationId ? scope.conversationId.trim() : '';
  const worktreePathLower = scope.worktreePath ? normalizePath(scope.worktreePath.trim()).toLowerCase() : '';
  const workspaceRootLower = scope.workspaceRoot ? normalizePath(scope.workspaceRoot.trim()).toLowerCase() : '';

  if (!conversationId && !worktreePathLower && !workspaceRootLower) {
    throw new TypeError('CRITICAL: scope must specify at least one of conversationId, worktreePath, or workspaceRoot.');
  }

  const rule = {
    seq: ++invalidationSeq,
    conversationId,
    worktreePathLower,
    workspaceRootLower
  };

  let invalidatedCount = 0;
  for (const [key, entry] of sessionGitStateCache.entries()) {
    if (matchesInvalidationRule(entry, rule)) {
      sessionGitStateCache.delete(key);
      invalidatedCount += 1;
    }
  }

  if (invalidationLog.length >= MAX_INVALIDATION_LOG) {
    gitCacheGeneration += 1;
    invalidationLog.length = 0;
  } else {
    invalidationLog.push(rule);
  }

  return { invalidatedCount };
}

/**
 * Primes the in-memory session Git state cache with fresh post-mutation Git metadata
 * so the immediate board read returns authoritative live state with zero extra git spawns.
 * @param {object} sess
 * @param {object} gitState
 * @param {{ nowMs?: number, workspaceRoot?: string }} [options={}]
 * @returns {{ gitKey: string, git: object }}
 */
export function primeSessionGitStateCache(sess, gitState, options = {}) {
  if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
    throw new TypeError('CRITICAL: sess must be a non-null plain object.');
  }
  if (!gitState || typeof gitState !== 'object' || Array.isArray(gitState)) {
    throw new TypeError('CRITICAL: gitState must be a non-null plain object.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.workspaceRoot !== undefined && typeof options.workspaceRoot !== 'string') {
    throw new TypeError('CRITICAL: options.workspaceRoot must be a string when provided.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  const gitKey = buildSessionGitKey(sess);
  const meta = extractSessionCacheMeta(sess, options.workspaceRoot || '');
  const { provisional: _ignored, ...cleanGit } = gitState;
  sessionGitStateCache.set(gitKey, { ts: nowMs, value: cleanGit, ...meta });
  return { gitKey, git: cleanGit };
}

/**
 * Resets all hydration state (queued tasks are dropped, caches cleared, concurrency restored).
 * Running tasks finish but their results are discarded. Intended for tests.
 * @returns {void}
 */
export function resetHydrationState() {
  const dropped = queue.splice(0, queue.length);
  for (const job of dropped) {
    inflight.delete(job.key);
    job.reject(new Error(`CRITICAL: hydration task '${job.key}' was cancelled by resetHydrationState().`));
  }
  failures.clear();
  clearSessionGitStateCache();
  modelCatalogSnapshot = null;
  concurrency = DEFAULT_CONCURRENCY;
}

/**
 * Builds the cache key identifying a session's Git probe target.
 * @param {object} sess
 * @returns {string}
 */
export function buildSessionGitKey(sess) {
  if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }
  const targetDir = sess.isLinkedWorktree ? (sess.worktreePath || '') : (sess.workspaceRoot || '');
  return `${Boolean(sess.isLinkedWorktree)}|${targetDir}|${sess.git?.branch || ''}|${sess.git?.lastCommit || ''}|${Boolean(sess.git?.worktreeCleaned)}|${sess.cleanedBranch || sess.git?.cleanedBranch || ''}`;
}

/**
 * Builds a Git state from the session file's last persisted `git` snapshot (written by the
 * lifecycle hook) without spawning any process. Marked `provisional: true` so the UI can tell
 * it apart from a live probe.
 * @param {object} sess
 * @returns {{ branch: string, uncommittedFiles: number, dirtyFiles: Array<object>, lastCommit: string, aheadCount: number, unpushedCommits: number, isMerged: boolean, hasMergeConflict: boolean, conflictFiles: string[], provisional: true, worktreeCleaned?: true, cleanedBranch?: string }}
 */
export function buildProvisionalGitState(sess) {
  if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }
  const stored = sess.git && typeof sess.git === 'object' && !Array.isArray(sess.git) ? sess.git : {};
  const aheadCount = Number(stored.aheadCount) || 0;
  const cleanedBranch = typeof sess.cleanedBranch === 'string' && sess.cleanedBranch.trim()
    ? sess.cleanedBranch.trim()
    : (typeof stored.cleanedBranch === 'string' && stored.cleanedBranch.trim() ? stored.cleanedBranch.trim() : '');
  return {
    branch: typeof stored.branch === 'string' && stored.branch.trim() ? stored.branch : 'main',
    uncommittedFiles: Number(stored.uncommittedFiles) || 0,
    dirtyFiles: Array.isArray(stored.dirtyFiles) ? stored.dirtyFiles : [],
    lastCommit: typeof stored.lastCommit === 'string' ? stored.lastCommit : '',
    aheadCount,
    unpushedCommits: Number(stored.unpushedCommits ?? aheadCount) || 0,
    isMerged: Boolean(stored.isMerged || stored.worktreeCleaned),
    hasMergeConflict: Boolean(stored.hasMergeConflict),
    conflictFiles: Array.isArray(stored.conflictFiles) ? stored.conflictFiles : [],
    provisional: true,
    ...(stored.worktreeCleaned ? { worktreeCleaned: true } : {}),
    ...(cleanedBranch ? { cleanedBranch } : {})
  };
}

/**
 * Resolves the Git state to show for a session on a board read.
 *
 * - Fresh TTL cache entry → returned as-is.
 * - `hydration: 'sync'` → probes git synchronously on a miss (mutation responses need live state).
 * - `hydration: 'background'` → returns the stale cache entry (or a provisional state from the
 *   session file when cold) immediately and refreshes it asynchronously.
 *
 * @param {object} sess Session record (from `.solony/sessions/<id>.json`).
 * @param {{ isWorking: boolean, hydration: HydrationMode, requestCache?: Map<string, { git: object, cold: boolean }>, nowMs?: number, resolveSync?: (sess: object) => object, resolveAsync?: (sess: object) => Promise<object> }} options
 * @returns {{ git: object, cold: boolean }} `cold` is true when only provisional (never-probed) data is available.
 */
export function resolveSessionGitForRead(sess, options) {
  if (!sess || typeof sess !== 'object' || Array.isArray(sess)) {
    throw new TypeError('CRITICAL: sess must be a non-null object.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.hydration !== 'sync' && options.hydration !== 'background') {
    throw new TypeError("CRITICAL: options.hydration must be 'sync' or 'background'.");
  }
  if (typeof options.isWorking !== 'boolean') {
    throw new TypeError('CRITICAL: options.isWorking must be a boolean.');
  }
  if (options.requestCache !== undefined && !(options.requestCache instanceof Map)) {
    throw new TypeError('CRITICAL: options.requestCache must be a Map when provided.');
  }
  if (options.workspaceRoot !== undefined && typeof options.workspaceRoot !== 'string') {
    throw new TypeError('CRITICAL: options.workspaceRoot must be a string when provided.');
  }
  const resolveSync = options.resolveSync || resolveSessionGitState;
  const resolveAsync = options.resolveAsync || resolveSessionGitStateAsync;
  if (typeof resolveSync !== 'function' || typeof resolveAsync !== 'function') {
    throw new TypeError('CRITICAL: options.resolveSync/resolveAsync must be functions when provided.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  const gitKey = buildSessionGitKey(sess);
  const meta = extractSessionCacheMeta(sess, options.workspaceRoot || '');
  const requestCache = options.requestCache;
  if (requestCache && requestCache.has(gitKey)) {
    return requestCache.get(gitKey);
  }

  const ttlEntry = sessionGitStateCache.get(gitKey);
  const ttlMs = options.isWorking ? SESSION_GIT_CACHE_TTL_ACTIVE_MS : SESSION_GIT_CACHE_TTL_IDLE_MS;
  let result;
  if (ttlEntry && (nowMs - ttlEntry.ts < ttlMs)) {
    result = { git: ttlEntry.value, cold: false };
  } else if (options.hydration === 'sync') {
    const value = resolveSync(sess);
    sessionGitStateCache.set(gitKey, { ts: nowMs, value, ...meta });
    result = { git: value, cold: false };
  } else {
    const generation = gitCacheGeneration;
    const startSeq = invalidationSeq;
    const matchedSeq = latestMatchingInvalidationSeq(meta);
    const snapshot = { ...sess };
    const isStillValid = () =>
      generation === gitCacheGeneration &&
      !invalidationLog.some((r) => r.seq > startSeq && matchesInvalidationRule(meta, r));

    scheduleHydrationTask(`git:${generation}:${matchedSeq}:${gitKey}`, async () => {
      try {
        const value = await resolveAsync(snapshot);
        if (isStillValid()) {
          sessionGitStateCache.set(gitKey, { ts: Date.now(), value, ...meta });
        }
        return value;
      } catch (err) {
        // Back off: remember the provisional state for one TTL window instead of re-probing every poll.
        if (isStillValid() && !sessionGitStateCache.has(gitKey)) {
          sessionGitStateCache.set(gitKey, { ts: Date.now(), value: buildProvisionalGitState(snapshot), ...meta });
        }
        throw err;
      }
    });
    result = ttlEntry
      ? { git: ttlEntry.value, cold: false }
      : { git: buildProvisionalGitState(sess), cold: true };
  }
  if (requestCache) requestCache.set(gitKey, result);
  return result;
}

function copyCatalog(catalog) {
  return { models: catalog.models.map((m) => ({ ...m })), activeModelId: catalog.activeModelId };
}

/**
 * Updates the in-memory model catalog snapshot served by {@link getModelCatalogForState}
 * (e.g. after `/api/models` or startup discovery completes).
 * @param {{ models: Array<object>, activeModelId: string, source?: string }} catalog
 * @param {number} [nowMs=Date.now()]
 * @returns {{ models: Array<object>, activeModelId: string, source?: string }}
 */
export function setModelCatalogSnapshot(catalog, nowMs = Date.now()) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog) || !Array.isArray(catalog.models) || typeof catalog.activeModelId !== 'string') {
    throw new TypeError('CRITICAL: catalog must be an object with models Array and activeModelId string.');
  }
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: nowMs must be a finite number when provided.');
  }
  const copied = copyCatalog(catalog);
  modelCatalogSnapshot = { at: nowMs, value: copied };
  return copyCatalog(copied);
}

/**
 * Returns the model catalog for `/api/state` without blocking: the last discovered catalog
 * (refreshed on cold start, or on demand via `/api/models`) or, on cold start, the curated
 * `DEFAULT_AGY_MODELS` list with `hydrating: true` while discovery runs in the background.
 * When `options.allowStaleOnPoll === true`, an existing snapshot is returned directly without
 * triggering re-discovery on the 3-second polling tick.
 * @param {{ discoverFn?: () => ({ models: Array<object>, activeModelId: string } | Promise<{ models: Array<object>, activeModelId: string }>), nowMs?: number, allowStaleOnPoll?: boolean }} [options={}]
 * @returns {{ models: Array<object>, activeModelId: string, hydrating: boolean }}
 */
export function getModelCatalogForState(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.discoverFn !== undefined && typeof options.discoverFn !== 'function') {
    throw new TypeError('CRITICAL: options.discoverFn must be a function when provided.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }
  const discoverFn = options.discoverFn || (() => discoverAvailableModelsAsync());
  const allowStaleOnPoll = options.allowStaleOnPoll === true;

  const snapshot = modelCatalogSnapshot;
  const shouldRefresh = !snapshot || (!allowStaleOnPoll && nowMs - snapshot.at >= MODEL_CATALOG_SNAPSHOT_TTL_MS);
  if (shouldRefresh) {
    scheduleHydrationTask('models:catalog', async () => {
      // Let the pending HTTP response flush before discovery runs.
      await new Promise((resolve) => setImmediate(resolve));
      const value = await discoverFn();
      if (!value || !Array.isArray(value.models) || typeof value.activeModelId !== 'string') {
        throw new TypeError('CRITICAL: model discovery returned an invalid catalog.');
      }
      modelCatalogSnapshot = { at: Date.now(), value: copyCatalog(value) };
      return value;
    });
  }
  if (snapshot) {
    return { ...copyCatalog(snapshot.value), hydrating: false };
  }
  return {
    models: DEFAULT_AGY_MODELS.map((m) => ({ ...m })),
    activeModelId: DEFAULT_ACTIVE_MODEL_ID,
    hydrating: true
  };
}
