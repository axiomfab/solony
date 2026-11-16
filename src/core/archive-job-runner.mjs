import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { cleanupSessionWorktree, getGitMetadata, mergeSessionBranch, normalizePath } from './git-resolver.mjs';
import { closeGitHubIssueAsync } from './github-issues.mjs';
import { clearSessionGitStateCache } from './portfolio-aggregator.mjs';
import { archiveSession } from './session-manager.mjs';
import { upsertRoadmapItem } from './cluster-manager.mjs';
import {
  buildArchiveWrapUpPlan,
  collectIssueNumbersForClose,
  formatArchiveWrapUpProgressMessage,
  resolveTargetMilestoneId,
  writeSessionArchiveProgress
} from './archive-pipeline.mjs';

const archiveJobs = new Map();
let jobSequence = 0;

const OPTIONAL_BOOL_KEYS = [
  'commitChanges',
  'mergeWorktree',
  'pruneWorktree',
  'pushRemote',
  'shipMilestone',
  'closeIssue'
];

const OPTIONAL_STRING_KEYS = [
  'commitMessage',
  'milestoneId',
  'issueComment'
];

const OPTIONAL_DEP_FUNCTIONS = [
  'execAsyncFn',
  'execFn',
  'mergeFn',
  'cleanupFn',
  'closeIssueFn',
  'upsertRoadmapFn',
  'archiveFn',
  'onStepProgress',
  'yieldFn',
  'scheduleFn'
];

function assertValidRoot(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  return root;
}

function assertValidDeps(deps) {
  if (!deps || typeof deps !== 'object' || Array.isArray(deps)) {
    throw new TypeError('CRITICAL: deps must be a non-null plain object.');
  }
  for (const key of OPTIONAL_DEP_FUNCTIONS) {
    if (deps[key] !== undefined && typeof deps[key] !== 'function') {
      throw new TypeError(`CRITICAL: deps.${key} must be a function when provided.`);
    }
  }
  if (deps.jobId !== undefined && (typeof deps.jobId !== 'string' || !deps.jobId.trim())) {
    throw new TypeError('CRITICAL: deps.jobId must be a non-empty string when provided.');
  }
  if (deps.startedAt !== undefined && typeof deps.startedAt !== 'string') {
    throw new TypeError('CRITICAL: deps.startedAt must be a string when provided.');
  }
}

function stripCriticalPrefix(rawMessage) {
  return String(rawMessage || 'Wrap-up failed')
    .replace(/^CRITICAL:\s*/i, '')
    .trim();
}

function defaultExecAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      { encoding: 'utf8', windowsHide: true, ...opts },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          reject(err);
        } else {
          resolve(stdout || '');
        }
      }
    );
  });
}

function resolveExecRunner(deps) {
  if (typeof deps.execAsyncFn === 'function') {
    return (cmd, args, opts) => Promise.resolve(deps.execAsyncFn(cmd, args, opts));
  }
  if (typeof deps.execFn === 'function') {
    return (cmd, args, opts) => Promise.resolve(deps.execFn(cmd, args, opts));
  }
  return defaultExecAsync;
}

function defaultYieldTurn() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function buildRequestOptions(cleanData) {
  const { conversationId: _unused, ...rest } = cleanData;
  return {
    ...rest,
    issueNumbers: [...cleanData.issueNumbers]
  };
}

function serializeJob(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    jobId: entry.jobId,
    conversationId: entry.conversationId,
    active: Boolean(entry.active),
    status: entry.status,
    currentStepId: entry.currentStepId ?? null,
    failedStepId: entry.failedStepId ?? null,
    currentStepIndex: entry.currentStepIndex,
    totalSteps: entry.totalSteps,
    completedSteps: Array.isArray(entry.completedSteps) ? [...entry.completedSteps] : [],
    currentLabel: entry.currentLabel,
    message: entry.message,
    error: entry.error ?? null,
    errorCode: entry.errorCode ?? null,
    requestOptions: entry.requestOptions
      ? {
          ...entry.requestOptions,
          issueNumbers: Array.isArray(entry.requestOptions.issueNumbers)
            ? [...entry.requestOptions.issueNumbers]
            : []
        }
      : undefined,
    startedAt: entry.startedAt,
    updatedAt: entry.updatedAt
  };
}

/**
 * Validates and normalizes archive & wrap-up request options into a strict payload.
 * @param {object} data
 * @returns {{
 *   conversationId: string,
 *   commitChanges: boolean,
 *   commitMessage: string,
 *   mergeWorktree: boolean,
 *   pruneWorktree: boolean,
 *   pushRemote: boolean,
 *   milestoneId: string|null,
 *   shipMilestone: boolean,
 *   closeIssue: boolean,
 *   issueNumbers: number[],
 *   issueComment: string
 * }}
 */
export function sanitizeArchiveWrapUpOptions(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof data.conversationId !== 'string' || !data.conversationId.trim()) {
    throw new TypeError('CRITICAL: data must be a non-null plain object with a non-empty conversationId.');
  }
  for (const key of OPTIONAL_BOOL_KEYS) {
    if (data[key] !== undefined && typeof data[key] !== 'boolean') {
      throw new TypeError(`CRITICAL: data.${key} must be a boolean when provided.`);
    }
  }
  for (const key of OPTIONAL_STRING_KEYS) {
    if (data[key] !== undefined && data[key] !== null && typeof data[key] !== 'string') {
      throw new TypeError(`CRITICAL: data.${key} must be a string or null when provided.`);
    }
  }
  if (data.issueNumbers !== undefined && data.issueNumbers !== null && !Array.isArray(data.issueNumbers)) {
    throw new TypeError('CRITICAL: data.issueNumbers must be an Array when provided.');
  }

  const issueNumbers = [];
  const seenNums = new Set();
  if (Array.isArray(data.issueNumbers)) {
    for (const raw of data.issueNumbers) {
      const parsed = typeof raw === 'string' ? parseInt(raw.replace(/\D/g, ''), 10) : Number(raw);
      if (Number.isInteger(parsed) && parsed > 0 && !seenNums.has(parsed)) {
        seenNums.add(parsed);
        issueNumbers.push(parsed);
      }
    }
  }

  return {
    conversationId: data.conversationId.trim(),
    commitChanges: Boolean(data.commitChanges),
    commitMessage: typeof data.commitMessage === 'string' ? data.commitMessage.trim() : '',
    mergeWorktree: Boolean(data.mergeWorktree),
    pruneWorktree: Boolean(data.pruneWorktree),
    pushRemote: Boolean(data.pushRemote),
    milestoneId: typeof data.milestoneId === 'string' && data.milestoneId.trim() ? data.milestoneId.trim() : null,
    shipMilestone: Boolean(data.shipMilestone),
    closeIssue: Boolean(data.closeIssue),
    issueNumbers: issueNumbers.sort((a, b) => a - b),
    issueComment: typeof data.issueComment === 'string' ? data.issueComment.trim() : ''
  };
}

async function runCommitStepAsync(root, convId, cleanData, execRunner) {
  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const rawTargetDir = (latestSession && latestSession.isLinkedWorktree && typeof latestSession.worktreePath === 'string' && latestSession.worktreePath.trim())
    ? latestSession.worktreePath.trim()
    : root;
  const targetDir = normalizePath(rawTargetDir);
  if (!existsSync(targetDir)) {
    throw new Error(`CRITICAL: Cannot commit changes because target directory does not exist: '${targetDir}'.`);
  }
  const rawMsg = cleanData.commitMessage
    ? cleanData.commitMessage
    : `feat: wrap up ${latestSession?.title || convId.slice(0, 8)}`;
  try {
    await execRunner('git', ['-C', targetDir, 'add', '-A'], { encoding: 'utf8' });
    await execRunner('git', ['-C', targetDir, 'commit', '-m', rawMsg], { encoding: 'utf8' });
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
  }
  if (existsSync(sessionFile)) {
    try {
      const fresh = readJsonSafe(sessionFile, null);
      if (fresh && typeof fresh === 'object') {
        const refreshedGit = getGitMetadata(targetDir);
        writeJsonAtomic(sessionFile, {
          ...fresh,
          git: refreshedGit,
          updatedAt: new Date().toISOString()
        });
      }
    } catch {
      // ignore optional metadata refresh if mocked in tests
    }
  }
  clearSessionGitStateCache();
}

async function runPushStepAsync(root, execRunner) {
  try {
    await execRunner('git', ['-C', root, 'push', 'origin', 'main'], { encoding: 'utf8' });
  } catch (err) {
    const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
    const pushErr = new Error(`CRITICAL: Failed to push 'main' to 'origin': ${detail}`);
    pushErr.code = 'GIT_ERROR';
    throw pushErr;
  }
  clearSessionGitStateCache();
}

async function runCloseIssueStepAsync(root, cleanData, existingSession, targetMilestoneId, deps) {
  const issueNums = collectIssueNumbersForClose(root, cleanData, existingSession, targetMilestoneId);
  const comment = cleanData.issueComment || '';
  for (const num of issueNums) {
    if (deps.closeIssueFn) {
      await deps.closeIssueFn(root, { issueNumber: num, comment });
    } else {
      await closeGitHubIssueAsync(root, {
        issueNumber: num,
        comment,
        ...(deps.execAsyncFn ? { execAsyncFn: deps.execAsyncFn } : {}),
        ...(deps.execFn ? { execFn: deps.execFn } : {})
      });
    }
  }
}

async function runShipMilestoneStepAsync(root, cleanData, targetMilestoneId, upsertRoadmapFn, execRunner) {
  await upsertRoadmapFn(root, {
    id: targetMilestoneId,
    title: targetMilestoneId,
    status: 'SHIPPED'
  });
  if (existsSync(join(root, '.git'))) {
    try {
      const wsFile = join(root, '.solony', 'workspace.json');
      const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
      const roadmapRel = (typeof wsConfig?.roadmapFile === 'string' && wsConfig.roadmapFile.trim())
        ? wsConfig.roadmapFile.trim()
        : '.solony/ROADMAP.md';
      const dirtyTracked = [];
      for (const rel of [roadmapRel, '.solony/workspace.json']) {
        const tracked = String((await execRunner('git', ['-C', root, 'ls-files', '--', rel], { encoding: 'utf8' })) || '').trim();
        if (!tracked) continue;
        const dirty = String((await execRunner('git', ['-C', root, 'status', '--porcelain', '--', rel], { encoding: 'utf8' })) || '').trim();
        if (dirty) dirtyTracked.push(rel);
      }
      if (dirtyTracked.length > 0) {
        await execRunner('git', ['-C', root, 'add', '--', ...dirtyTracked], { encoding: 'utf8' });
        await execRunner('git', ['-C', root, 'commit', '-m', `chore(solony): ship milestone ${targetMilestoneId}`], { encoding: 'utf8' });
        clearSessionGitStateCache();
        if (cleanData.pushRemote) {
          await execRunner('git', ['-C', root, 'push', 'origin', 'main'], { encoding: 'utf8' });
        }
      }
    } catch {
      // Ignore auto-commit issues in non-standard repos or test stubs
    }
  }
}

/**
 * Executes the wrap-up & archive pipeline asynchronously with event-loop yields between steps
 * so `/api/state` remains responsive while steps run and persists live progress or error state.
 * @param {string} canonicalRoot
 * @param {object} data
 * @param {object} [deps={}]
 * @returns {Promise<object>}
 */
export async function executeArchiveWrapUpPipelineAsync(canonicalRoot, data, deps = {}) {
  const root = assertValidRoot(canonicalRoot);
  const cleanData = sanitizeArchiveWrapUpOptions(data);
  assertValidDeps(deps);

  const convId = cleanData.conversationId;
  const execRunner = resolveExecRunner(deps);
  const mergeFn = deps.mergeFn || mergeSessionBranch;
  const cleanupFn = deps.cleanupFn || cleanupSessionWorktree;
  const upsertRoadmapFn = deps.upsertRoadmapFn || upsertRoadmapItem;
  const archiveFn = deps.archiveFn || archiveSession;
  const yieldFn = deps.yieldFn || defaultYieldTurn;
  const onStepProgress = typeof deps.onStepProgress === 'function' ? deps.onStepProgress : null;

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const targetMilestoneId = resolveTargetMilestoneId(cleanData, existingSession);
  const plan = buildArchiveWrapUpPlan(cleanData, existingSession);
  const requestOptions = buildRequestOptions(cleanData);
  const jobId = typeof deps.jobId === 'string' && deps.jobId.trim()
    ? deps.jobId.trim()
    : `wrapup-${convId}-${Date.now()}-${++jobSequence}`;
  const startedAt = deps.startedAt || new Date().toISOString();
  const shouldPersistProgress = () => existsSync(sessionFile) || existsSync(join(root, '.solony', 'sessions'));
  const completedSteps = [];

  const emitAndPersist = (progressState) => {
    const withMsg = {
      jobId,
      ...progressState,
      requestOptions,
      message: formatArchiveWrapUpProgressMessage(progressState),
      startedAt,
      updatedAt: new Date().toISOString()
    };
    if (shouldPersistProgress()) {
      writeSessionArchiveProgress(root, convId, withMsg);
    }
    if (onStepProgress) {
      onStepProgress(withMsg);
    }
    return withMsg;
  };

  for (const stepMeta of plan) {
    emitAndPersist({
      active: true,
      status: 'RUNNING',
      currentStepId: stepMeta.id,
      failedStepId: null,
      currentStepIndex: stepMeta.index,
      totalSteps: plan.length,
      completedSteps: [...completedSteps],
      currentLabel: stepMeta.activeLabel,
      error: null,
      errorCode: null
    });

    await yieldFn(stepMeta);

    try {
      if (stepMeta.id === 'commit') {
        await runCommitStepAsync(root, convId, cleanData, execRunner);
      } else if (stepMeta.id === 'merge') {
        await mergeFn(root, convId);
        clearSessionGitStateCache();
      } else if (stepMeta.id === 'prune') {
        await cleanupFn(root, convId, { deleteBranch: true });
        clearSessionGitStateCache();
      } else if (stepMeta.id === 'push') {
        await runPushStepAsync(root, execRunner);
      } else if (stepMeta.id === 'close_issue') {
        const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
        await runCloseIssueStepAsync(root, cleanData, latestSession, targetMilestoneId, deps);
      } else if (stepMeta.id === 'ship_milestone') {
        await runShipMilestoneStepAsync(root, cleanData, targetMilestoneId, upsertRoadmapFn, execRunner);
      } else if (stepMeta.id === 'archive') {
        const archiveRes = await archiveFn(root, convId);
        clearSessionGitStateCache();
        completedSteps.push(stepMeta.doneLabel);
        return archiveRes;
      }
      completedSteps.push(stepMeta.doneLabel);
    } catch (err) {
      const cleanErr = stripCriticalPrefix(err?.message || String(err || 'Wrap-up step failed')) || 'Wrap-up step failed';
      const errorCode = (err && typeof err.code === 'string' && err.code.trim())
        ? err.code.trim()
        : 'ARCHIVE_WRAP_UP_FAILED';
      const failedState = emitAndPersist({
        active: false,
        status: 'FAILED',
        currentStepId: null,
        failedStepId: stepMeta.id,
        currentStepIndex: stepMeta.index,
        totalSteps: plan.length,
        completedSteps: [...completedSteps],
        currentLabel: stepMeta.activeLabel,
        error: cleanErr,
        errorCode
      });
      if (err && typeof err === 'object' && Object.isExtensible(err)) {
        err.failedStepId = stepMeta.id;
        err.archiveWrapUp = failedState;
      }
      throw err;
    }
  }

  return { ok: true, completedSteps: [...completedSteps] };
}

/**
 * Starts (or returns an already-running) server-side asynchronous archive wrap-up job.
 * Persists initial step progress immediately so `/api/state` exposes it right away.
 * @param {string} canonicalRoot
 * @param {object} data
 * @param {object} [deps={}]
 * @returns {{ job: object, alreadyRunning: boolean, completionPromise: Promise<object> }}
 */
export function startArchiveWrapUpJob(canonicalRoot, data, deps = {}) {
  const root = assertValidRoot(canonicalRoot);
  const cleanData = sanitizeArchiveWrapUpOptions(data);
  assertValidDeps(deps);

  const convId = cleanData.conversationId;
  const key = `${root}::${convId}`;
  const existingJob = archiveJobs.get(key);
  if (existingJob && existingJob.active === true) {
    return {
      job: serializeJob(existingJob),
      alreadyRunning: true,
      completionPromise: existingJob.promise
    };
  }

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const existingSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, null) : null;
  const plan = buildArchiveWrapUpPlan(cleanData, existingSession);
  const requestOptions = buildRequestOptions(cleanData);
  const jobId = typeof deps.jobId === 'string' && deps.jobId.trim()
    ? deps.jobId.trim()
    : `wrapup-${convId}-${Date.now()}-${++jobSequence}`;
  const nowIso = deps.startedAt || new Date().toISOString();

  const initialBase = {
    jobId,
    active: true,
    status: 'RUNNING',
    currentStepId: plan[0].id,
    failedStepId: null,
    currentStepIndex: 1,
    totalSteps: plan.length,
    completedSteps: [],
    currentLabel: plan[0].activeLabel,
    error: null,
    errorCode: null,
    requestOptions,
    startedAt: nowIso,
    updatedAt: nowIso
  };
  const initialState = {
    ...initialBase,
    message: formatArchiveWrapUpProgressMessage(initialBase)
  };

  if (existsSync(sessionFile) || existsSync(join(root, '.solony', 'sessions'))) {
    writeSessionArchiveProgress(root, convId, initialState);
  }

  const entry = {
    ...initialState,
    canonicalRoot: root,
    conversationId: convId,
    promise: null
  };
  archiveJobs.set(key, entry);

  const scheduleFn = typeof deps.scheduleFn === 'function' ? deps.scheduleFn : (fn) => setTimeout(fn, 0);
  const completionPromise = new Promise((resolve) => {
    scheduleFn(async () => {
      try {
        const result = await executeArchiveWrapUpPipelineAsync(root, cleanData, {
          ...deps,
          jobId,
          startedAt: nowIso,
          onStepProgress: (stepState) => {
            const current = archiveJobs.get(key);
            if (current && current.jobId === jobId) {
              Object.assign(current, stepState);
            }
            if (typeof deps.onStepProgress === 'function') {
              deps.onStepProgress(stepState);
            }
          }
        });
        const current = archiveJobs.get(key);
        if (current && current.jobId === jobId) {
          archiveJobs.delete(key);
        }
        clearSessionGitStateCache();
        resolve({ ok: true, status: 'COMPLETED', jobId, conversationId: convId, result });
      } catch (err) {
        const current = archiveJobs.get(key);
        if (current && current.jobId === jobId) {
          if (err && err.archiveWrapUp && typeof err.archiveWrapUp === 'object') {
            Object.assign(current, err.archiveWrapUp, { active: false, status: 'FAILED' });
          } else {
            current.active = false;
            current.status = 'FAILED';
            current.error = stripCriticalPrefix(err?.message || 'Wrap-up failed');
            current.errorCode = (err && typeof err.code === 'string' && err.code.trim()) ? err.code.trim() : 'ARCHIVE_WRAP_UP_FAILED';
            current.message = formatArchiveWrapUpProgressMessage(current);
            current.updatedAt = new Date().toISOString();
          }
        }
        clearSessionGitStateCache();
        resolve({
          ok: false,
          status: 'FAILED',
          jobId,
          conversationId: convId,
          error: err?.archiveWrapUp?.error || stripCriticalPrefix(err?.message || 'Wrap-up failed'),
          archiveWrapUp: current ? serializeJob(current) : null
        });
      }
    });
  });

  entry.promise = completionPromise;
  return {
    job: serializeJob(entry),
    alreadyRunning: false,
    completionPromise
  };
}

/**
 * Returns the current in-memory archive wrap-up job snapshot for a session, or null if none.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @returns {object|null}
 */
export function getArchiveWrapUpJob(canonicalRoot, conversationId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  const key = `${normalizePath(canonicalRoot)}::${conversationId.trim()}`;
  return serializeJob(archiveJobs.get(key));
}

/**
 * Returns a map of conversationId -> serialized archive wrap-up job for a workspace.
 * @param {string} canonicalRoot
 * @returns {Record<string, object>}
 */
export function getWorkspaceArchiveWrapUpJobs(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  const result = {};
  for (const entry of archiveJobs.values()) {
    if (entry.canonicalRoot === root) {
      result[entry.conversationId] = serializeJob(entry);
    }
  }
  return result;
}

/**
 * Dismisses a failed/inactive archive wrap-up job from memory and clears persisted session error state.
 * Throws if the job is currently actively running.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @returns {{ dismissed: boolean, conversationId: string }}
 */
export function dismissArchiveWrapUpJob(canonicalRoot, conversationId) {
  const root = assertValidRoot(canonicalRoot);
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  const convId = conversationId.trim();
  const key = `${root}::${convId}`;
  const existing = archiveJobs.get(key);
  if (existing && existing.active === true) {
    throw new Error(`CRITICAL: Cannot dismiss archive wrap-up job for '${convId}' while it is actively running.`);
  }
  archiveJobs.delete(key);

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (existsSync(sessionFile)) {
    writeSessionArchiveProgress(root, convId, null);
  }
  clearSessionGitStateCache();
  return { dismissed: true, conversationId: convId };
}

/**
 * Clears all in-memory archive wrap-up jobs (primarily for test isolation).
 * @returns {void}
 */
export function clearArchiveWrapUpJobs() {
  archiveJobs.clear();
}
