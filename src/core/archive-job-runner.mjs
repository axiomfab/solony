import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe } from './fs-atomic.mjs';
import { dispatchMergeConflictResolutionAsync } from './agentapi-runner.mjs';
import { cleanupSessionWorktreeAsync, mergeSessionBranchAsync, normalizePath } from './git-resolver.mjs';
import { closeGitHubIssueAsync } from './github-issues.mjs';
import { invalidateSessionGitStateCache } from './portfolio-aggregator.mjs';
import { MERGE_CONFLICT_RESOLVING_MESSAGE, archiveSession } from './session-manager.mjs';
import { upsertRoadmapItem } from './roadmap-updater.mjs';
import {
  DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS,
  buildArchiveWrapUpPlan,
  collectIssueNumbersForClose,
  createSubprocessTimeoutError,
  formatArchiveWrapUpProgressMessage,
  isSubprocessTimeoutError,
  refreshSessionGitAfterCommitAsync,
  resolveArchiveCommitTarget,
  resolveArchiveShipMilestoneTarget,
  resolveArchiveSubprocessTimeoutMs,
  resolveTargetMilestoneId,
  sanitizeArchiveWrapUpOptions,
  writeSessionArchiveProgress
} from './archive-pipeline.mjs';

export { sanitizeArchiveWrapUpOptions };

export const DEFAULT_ARCHIVE_JOB_STALE_MS = 120_000;
export const ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE =
  'Wrap-up interrupted (sidecar restarted or timed out) — click Retry or Archive';

const archiveJobs = new Map();
let jobSequence = 0;

const OPTIONAL_DEP_FUNCTIONS = [
  'execAsyncFn',
  'execFn',
  'mergeFn',
  'cleanupFn',
  'closeIssueFn',
  'upsertRoadmapFn',
  'archiveFn',
  'sendMessageAsyncFn',
  'agentApiExecFileFn',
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
  if (deps.subprocessTimeoutMs !== undefined) {
    resolveArchiveSubprocessTimeoutMs(deps.subprocessTimeoutMs);
  }
  if (deps.ownerPid !== undefined && (typeof deps.ownerPid !== 'number' || !Number.isInteger(deps.ownerPid) || deps.ownerPid <= 0)) {
    throw new TypeError('CRITICAL: deps.ownerPid must be a positive integer when provided.');
  }
  if (deps.autoResolveConflict !== undefined && typeof deps.autoResolveConflict !== 'boolean') {
    throw new TypeError('CRITICAL: deps.autoResolveConflict must be a boolean when provided.');
  }
}

function stripCriticalPrefix(rawMessage) {
  return String(rawMessage || 'Wrap-up failed')
    .replace(/^CRITICAL:\s*/i, '')
    .trim();
}

/**
 * Executes an async archive subprocess (`git` / `gh`) with a bounded timeout and
 * non-interactive Git environment variables so hung remotes never freeze the sidecar.
 * @param {string} cmd
 * @param {string[]} args
 * @param {object} [options={}]
 * @returns {Promise<string>}
 */
export async function execArchiveCommandAsync(cmd, args, options = {}) {
  if (typeof cmd !== 'string' || !cmd.trim()) {
    throw new TypeError('CRITICAL: cmd must be a non-empty string.');
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    throw new TypeError('CRITICAL: args must be an Array of strings.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const timeoutMs = options.timeout !== undefined
    ? resolveArchiveSubprocessTimeoutMs(options.timeout)
    : DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS;
  const cleanCmd = cmd.trim();
  const env = {
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'never',
    ...(options.env && typeof options.env === 'object' ? options.env : {})
  };

  return new Promise((resolve, reject) => {
    execFile(
      cleanCmd,
      args,
      { encoding: 'utf8', windowsHide: true, ...options, timeout: timeoutMs, env },
      (err, stdout, stderr) => {
        if (err) {
          err.stdout = stdout;
          err.stderr = stderr;
          if (!(err.code === 'ABORT_ERR' || err.name === 'AbortError') && isSubprocessTimeoutError(err)) {
            err.code = 'SUBPROCESS_TIMEOUT';
            if (typeof err.message !== 'string' || !/\btimed?\s*out\b/i.test(err.message)) {
              err.message = `CRITICAL: Subprocess '${cleanCmd}' timed out after ${timeoutMs}ms.`;
            }
          }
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
  return execArchiveCommandAsync;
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
    ...(typeof entry.ownerPid === 'number' ? { ownerPid: entry.ownerPid } : {}),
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
    ...(entry.conflictError !== undefined ? { conflictError: entry.conflictError } : {}),
    ...(entry.autoTriggeredConflictResolution !== undefined ? { autoTriggeredConflictResolution: Boolean(entry.autoTriggeredConflictResolution) } : {}),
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

function buildRefreshGitOptions(execRunner, hasCustomExec) {
  if (!hasCustomExec) return {};
  return {
    execFileFn: (cmd, args, opts, cb) => {
      Promise.resolve(execRunner(cmd, args, opts)).then(
        (stdout) => cb(null, String(stdout || ''), ''),
        (err) => cb(err, '', '')
      );
    }
  };
}

async function runCommitStepAsync(root, convId, cleanData, execRunner, { timeoutMs, signal }, hasCustomExec) {
  const { sessionFile, targetDir, commitMessage } = resolveArchiveCommitTarget(root, convId, cleanData.commitMessage || '');
  const execOpts = { encoding: 'utf8', timeout: timeoutMs, ...(signal ? { signal } : {}) };
  try {
    await execRunner('git', ['-C', targetDir, 'add', '-A'], execOpts);
    await execRunner('git', ['-C', targetDir, 'commit', '-m', commitMessage], execOpts);
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError(`committing changes in '${targetDir}'`, timeoutMs);
    }
    const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
    throw new Error(`CRITICAL: Failed to commit changes in '${targetDir}': ${detail}`);
  }
  await refreshSessionGitAfterCommitAsync(sessionFile, targetDir, buildRefreshGitOptions(execRunner, hasCustomExec));
}

async function runPushStepAsync(root, execRunner, { timeoutMs, signal }) {
  try {
    await execRunner('git', ['-C', root, 'push', 'origin', 'main'], {
      encoding: 'utf8',
      timeout: timeoutMs,
      ...(signal ? { signal } : {})
    });
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError("pushing 'main' to 'origin'", timeoutMs);
    }
    const detail = (err?.stderr || err?.stdout || err?.message || 'git push failed').toString().trim().split(/\r?\n/)[0];
    const pushErr = new Error(`CRITICAL: Failed to push 'main' to 'origin': ${detail}`);
    pushErr.code = 'GIT_ERROR';
    throw pushErr;
  }
  invalidateSessionGitStateCache({ workspaceRoot: root });
}

async function runCloseIssueStepAsync(root, cleanData, existingSession, targetMilestoneId, deps, timeoutMs) {
  const issueNums = collectIssueNumbersForClose(root, cleanData, existingSession, targetMilestoneId);
  const comment = cleanData.issueComment || '';
  for (const num of issueNums) {
    if (deps.closeIssueFn) {
      await deps.closeIssueFn(root, { issueNumber: num, comment, timeoutMs });
    } else {
      await closeGitHubIssueAsync(root, {
        issueNumber: num,
        comment,
        timeoutMs,
        ...(deps.execAsyncFn ? { execAsyncFn: deps.execAsyncFn } : {}),
        ...(deps.execFn ? { execFn: deps.execFn } : {})
      });
    }
  }
}

async function runShipMilestoneStepAsync(
  root,
  convId,
  cleanData,
  existingSession,
  targetMilestoneId,
  upsertRoadmapFn,
  execRunner,
  { timeoutMs, signal },
  hasCustomExec
) {
  const shipTarget = resolveArchiveShipMilestoneTarget(
    root,
    convId,
    { ...cleanData, milestoneId: targetMilestoneId },
    existingSession
  );
  await upsertRoadmapFn(shipTarget.targetDir, shipTarget.roadmapItem);
  if (!shipTarget.shouldAutoCommit || !existsSync(join(shipTarget.targetDir, '.git'))) {
    return;
  }

  const execOpts = { encoding: 'utf8', timeout: timeoutMs, ...(signal ? { signal } : {}) };
  const wsFile = join(shipTarget.targetDir, '.solony', 'workspace.json');
  const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, {}) : {};
  const roadmapRel = (typeof wsConfig?.roadmapFile === 'string' && wsConfig.roadmapFile.trim())
    ? wsConfig.roadmapFile.trim()
    : '.solony/ROADMAP.md';
  const dirtyTracked = [];
  try {
    for (const rel of [roadmapRel, '.solony/workspace.json']) {
      const tracked = String((await execRunner('git', ['-C', shipTarget.targetDir, 'ls-files', '--', rel], execOpts)) || '').trim();
      if (!tracked) continue;
      const dirty = String((await execRunner('git', ['-C', shipTarget.targetDir, 'status', '--porcelain', '--', rel], execOpts)) || '').trim();
      if (dirty) dirtyTracked.push(rel);
    }
  } catch (err) {
    if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
      throw createSubprocessTimeoutError(`shipping milestone ${targetMilestoneId}`, timeoutMs);
    }
    return;
  }

  if (dirtyTracked.length > 0) {
    try {
      await execRunner('git', ['-C', shipTarget.targetDir, 'add', '--', ...dirtyTracked], execOpts);
      await execRunner('git', ['-C', shipTarget.targetDir, 'commit', '-m', `chore(solony): ship milestone ${targetMilestoneId}`, '--', ...dirtyTracked], execOpts);
    } catch (err) {
      if (err && typeof err === 'object' && !Array.isArray(err) && isSubprocessTimeoutError(err)) {
        throw createSubprocessTimeoutError(`shipping milestone ${targetMilestoneId}`, timeoutMs);
      }
      const detail = (err?.stderr || err?.stdout || err?.message || 'git commit failed').toString().trim().split(/\r?\n/)[0];
      throw new Error(`CRITICAL: Failed to commit shipped milestone '${targetMilestoneId}' in '${shipTarget.targetDir}': ${detail}`);
    }
    if (shipTarget.isWorktreeTarget) {
      await refreshSessionGitAfterCommitAsync(
        shipTarget.sessionFile,
        shipTarget.targetDir,
        buildRefreshGitOptions(execRunner, hasCustomExec)
      );
    } else {
      invalidateSessionGitStateCache({ workspaceRoot: root });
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
  const timeoutMs = deps.subprocessTimeoutMs !== undefined
    ? resolveArchiveSubprocessTimeoutMs(deps.subprocessTimeoutMs)
    : DEFAULT_ARCHIVE_SUBPROCESS_TIMEOUT_MS;
  const ownerPid = deps.ownerPid !== undefined ? deps.ownerPid : process.pid;
  const execRunner = resolveExecRunner(deps);
  const mergeFn = deps.mergeFn || mergeSessionBranchAsync;
  const cleanupFn = deps.cleanupFn || cleanupSessionWorktreeAsync;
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

  const key = `${root}::${convId}`;
  let trackedEntry = archiveJobs.get(key);
  let ownsJobEntry = false;
  if (!trackedEntry || trackedEntry.jobId !== jobId) {
    trackedEntry = {
      jobId,
      ownerPid,
      active: true,
      status: 'RUNNING',
      canonicalRoot: root,
      conversationId: convId,
      aborted: false,
      abortController: new AbortController(),
      startedAt,
      updatedAt: startedAt
    };
    const existingForKey = archiveJobs.get(key);
    if (!existingForKey || existingForKey.active !== true) {
      archiveJobs.set(key, trackedEntry);
      ownsJobEntry = true;
    }
  }

  const isAborted = () => Boolean(trackedEntry && trackedEntry.aborted === true);
  const makeAbortedError = () => {
    const abortErr = new Error(`CRITICAL: ${ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE}`);
    abortErr.code = trackedEntry?.errorCode || 'ARCHIVE_WRAP_UP_ABORTED';
    abortErr.aborted = true;
    return abortErr;
  };
  const stepExecOpts = { timeoutMs, signal: trackedEntry?.abortController?.signal };

  const emitAndPersist = (progressState) => {
    const withMsg = {
      jobId,
      ownerPid,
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

  try {
    for (const stepMeta of plan) {
      if (isAborted()) throw makeAbortedError();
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
      if (isAborted()) throw makeAbortedError();

      const hasCustomExec = typeof deps.execAsyncFn === 'function' || typeof deps.execFn === 'function';
      try {
        if (stepMeta.id === 'ship_milestone') {
          await runShipMilestoneStepAsync(
            root,
            convId,
            cleanData,
            existingSession,
            targetMilestoneId,
            upsertRoadmapFn,
            execRunner,
            stepExecOpts,
            hasCustomExec
          );
        } else if (stepMeta.id === 'commit') {
          await runCommitStepAsync(root, convId, cleanData, execRunner, stepExecOpts, hasCustomExec);
        } else if (stepMeta.id === 'merge') {
          await mergeFn(root, convId);
          invalidateSessionGitStateCache({ workspaceRoot: root });
        } else if (stepMeta.id === 'prune') {
          await cleanupFn(root, convId, { deleteBranch: true });
          invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
        } else if (stepMeta.id === 'push') {
          await runPushStepAsync(root, execRunner, stepExecOpts);
        } else if (stepMeta.id === 'close_issue') {
          const latestSession = existsSync(sessionFile) ? readJsonSafe(sessionFile, existingSession) : existingSession;
          await runCloseIssueStepAsync(root, cleanData, latestSession, targetMilestoneId, deps, timeoutMs);
        } else if (stepMeta.id === 'archive') {
          if (isAborted()) throw makeAbortedError();
          const archiveRes = await archiveFn(root, convId);
          invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
          completedSteps.push(stepMeta.doneLabel);
          return archiveRes;
        }
        if (isAborted()) throw makeAbortedError();
        completedSteps.push(stepMeta.doneLabel);
      } catch (err) {
        if (isAborted() || err?.aborted === true) {
          throw err?.aborted === true ? err : makeAbortedError();
        }
        const cleanErr = stripCriticalPrefix(err?.message || String(err || 'Wrap-up step failed')) || 'Wrap-up step failed';
        const errorCode = (err && typeof err.code === 'string' && err.code.trim())
          ? err.code.trim()
          : 'ARCHIVE_WRAP_UP_FAILED';

        const shouldAttemptAutoResolve = Boolean(
          stepMeta.id === 'merge' &&
          errorCode === 'MERGE_CONFLICT' &&
          deps.autoResolveConflict !== false
        );
        if (shouldAttemptAutoResolve) {
          let autoDispatched = false;
          try {
            const baseBranch = (err && err.details && typeof err.details.baseBranch === 'string' && err.details.baseBranch.trim())
              ? err.details.baseBranch.trim()
              : 'main';
            const dispatchRes = await dispatchMergeConflictResolutionAsync(root, convId, {
              errorMessage: cleanErr,
              baseBranch,
              source: 'auto_wrapup',
              onlyIfAutoTriggerable: true,
              ...(deps.sendMessageAsyncFn ? { sendMessageAsyncFn: deps.sendMessageAsyncFn } : {}),
              ...(deps.agentApiExecFileFn ? { execFileFn: deps.agentApiExecFileFn } : {})
            });
            autoDispatched = Boolean(dispatchRes && dispatchRes.dispatched === true);
          } catch {
            // Fall back to standard FAILED wrap-up banner if agentapi cannot reach the conversation
            autoDispatched = false;
          }

          if (autoDispatched) {
            const resolvingState = emitAndPersist({
              active: false,
              status: 'RESOLVING_CONFLICT',
              currentStepId: null,
              failedStepId: stepMeta.id,
              currentStepIndex: stepMeta.index,
              totalSteps: plan.length,
              completedSteps: [...completedSteps],
              currentLabel: stepMeta.activeLabel,
              error: null,
              conflictError: cleanErr,
              autoTriggeredConflictResolution: true,
              errorCode: 'MERGE_CONFLICT',
              message: MERGE_CONFLICT_RESOLVING_MESSAGE
            });
            if (err && typeof err === 'object' && Object.isExtensible(err)) {
              err.failedStepId = stepMeta.id;
              err.autoTriggeredConflictResolution = true;
              err.archiveWrapUp = resolvingState;
            }
            throw err;
          }
        }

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
  } finally {
    if (ownsJobEntry && archiveJobs.get(key)?.jobId === jobId) {
      archiveJobs.delete(key);
    }
  }
}

function isProcessRunning(pid) {
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && err.code === 'EPERM');
  }
}

function buildRecoveredWrapUpState(baseWrapUp, errorCode, nowIso) {
  const failedBase = {
    jobId: baseWrapUp.jobId || null,
    ...(typeof baseWrapUp.ownerPid === 'number' ? { ownerPid: baseWrapUp.ownerPid } : {}),
    active: false,
    status: 'FAILED',
    currentStepId: null,
    failedStepId: baseWrapUp.currentStepId || baseWrapUp.failedStepId || null,
    currentStepIndex: baseWrapUp.currentStepIndex,
    totalSteps: baseWrapUp.totalSteps,
    completedSteps: Array.isArray(baseWrapUp.completedSteps) ? [...baseWrapUp.completedSteps] : [],
    currentLabel: baseWrapUp.currentLabel,
    error: ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE,
    errorCode,
    ...(baseWrapUp.requestOptions ? { requestOptions: baseWrapUp.requestOptions } : {}),
    startedAt: baseWrapUp.startedAt || nowIso,
    updatedAt: nowIso
  };
  return {
    ...failedBase,
    message: formatArchiveWrapUpProgressMessage(failedBase)
  };
}

/**
 * Recovers orphaned or stale `RUNNING` archive wrap-up jobs (from sidecar restarts, crashes,
 * or stalled subprocesses) by transitioning them to `FAILED` so cards remain actionable for Retry/Dismiss.
 * @param {string} canonicalRoot
 * @param {{ nowMs?: number, staleThresholdMs?: number, startupRecovery?: boolean, isPidAliveFn?: Function }} [options={}]
 * @returns {{ recoveredCount: number, recovered: Array<{ conversationId: string, reason: string, archiveWrapUp: object }> }}
 */
export function recoverOrphanedArchiveWrapUpJobs(canonicalRoot, options = {}) {
  const root = assertValidRoot(canonicalRoot);
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: options.nowMs must be a positive finite number when provided.');
  }
  const staleThresholdMs = options.staleThresholdMs !== undefined ? options.staleThresholdMs : DEFAULT_ARCHIVE_JOB_STALE_MS;
  if (typeof staleThresholdMs !== 'number' || !Number.isFinite(staleThresholdMs) || staleThresholdMs <= 0) {
    throw new TypeError('CRITICAL: options.staleThresholdMs must be a positive finite number when provided.');
  }
  if (options.startupRecovery !== undefined && typeof options.startupRecovery !== 'boolean') {
    throw new TypeError('CRITICAL: options.startupRecovery must be a boolean when provided.');
  }
  if (options.isPidAliveFn !== undefined && typeof options.isPidAliveFn !== 'function') {
    throw new TypeError('CRITICAL: options.isPidAliveFn must be a function when provided.');
  }

  const startupRecovery = Boolean(options.startupRecovery);
  const isPidAliveFn = options.isPidAliveFn || isProcessRunning;
  const nowIso = new Date(nowMs).toISOString();
  const recovered = [];
  const recoveredIds = new Set();

  for (const entry of archiveJobs.values()) {
    if (entry.canonicalRoot !== root || entry.active !== true) continue;
    const lastMs = Date.parse(entry.updatedAt || entry.startedAt || '');
    if (!Number.isFinite(lastMs) || (nowMs - lastMs) <= staleThresholdMs) continue;

    entry.aborted = true;
    entry.abortController?.abort();
    Object.assign(entry, buildRecoveredWrapUpState(entry, 'ARCHIVE_WRAP_UP_TIMEOUT', nowIso));
    const serialized = serializeJob(entry);
    const sessionFile = join(root, '.solony', 'sessions', `${entry.conversationId}.json`);
    if (existsSync(sessionFile)) {
      writeSessionArchiveProgress(root, entry.conversationId, serialized);
    }
    recovered.push({ conversationId: entry.conversationId, reason: 'STALE_TIMEOUT', archiveWrapUp: serialized });
    recoveredIds.add(entry.conversationId);
  }

  const sessionsDir = join(root, '.solony', 'sessions');
  if (existsSync(sessionsDir)) {
    for (const file of readdirSync(sessionsDir)) {
      if (!file.endsWith('.json') || file.startsWith('.') || file.endsWith('.tmp')) continue;
      const sess = readJsonSafe(join(sessionsDir, file), null);
      if (!sess || typeof sess !== 'object' || Array.isArray(sess) || sess.archived === true) continue;
      const convId = typeof sess.conversationId === 'string' ? sess.conversationId.trim() : '';
      if (!convId || recoveredIds.has(convId)) continue;

      const wrap = sess.archiveWrapUp;
      if (!wrap || typeof wrap !== 'object' || Array.isArray(wrap)) continue;
      const isRunningStatus = wrap.status === 'RUNNING';
      const isActiveFlag = wrap.active === true;
      if (!isRunningStatus && !isActiveFlag) continue;

      const liveEntry = archiveJobs.get(`${root}::${convId}`);
      if (liveEntry && liveEntry.active === true && (!wrap.jobId || liveEntry.jobId === wrap.jobId)) {
        continue;
      }

      const tsMs = Date.parse(wrap.updatedAt || wrap.startedAt || sess.updatedAt || '');
      const isStaleOnDisk = Number.isFinite(tsMs) && (nowMs - tsMs) > staleThresholdMs;
      const hasOwnerPid = typeof wrap.ownerPid === 'number' && Number.isInteger(wrap.ownerPid) && wrap.ownerPid > 0;
      const isForeignLivePid = hasOwnerPid && wrap.ownerPid !== process.pid && !startupRecovery && Boolean(isPidAliveFn(wrap.ownerPid));

      let reason = null;
      let errorCode = null;
      if (isStaleOnDisk) {
        reason = 'STALE_TIMEOUT';
        errorCode = 'ARCHIVE_WRAP_UP_TIMEOUT';
      } else if (isRunningStatus && !isForeignLivePid) {
        reason = 'ORPHANED_PROCESS';
        errorCode = 'ARCHIVE_WRAP_UP_ORPHANED';
      } else if (startupRecovery && isActiveFlag) {
        reason = 'ORPHANED_PROCESS';
        errorCode = 'ARCHIVE_WRAP_UP_ORPHANED';
      }
      if (!reason) continue;

      const nextWrapUp = buildRecoveredWrapUpState(wrap, errorCode, nowIso);
      writeSessionArchiveProgress(root, convId, nextWrapUp);
      if (liveEntry && liveEntry.active !== true) {
        Object.assign(liveEntry, nextWrapUp);
      }
      recovered.push({ conversationId: convId, reason, archiveWrapUp: nextWrapUp });
    }
  }

  if (recovered.length > 0) {
    invalidateSessionGitStateCache({ workspaceRoot: root });
  }
  return { recoveredCount: recovered.length, recovered };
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
  recoverOrphanedArchiveWrapUpJobs(root);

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
  const ownerPid = deps.ownerPid !== undefined ? deps.ownerPid : process.pid;
  const nowIso = deps.startedAt || new Date().toISOString();

  const initialBase = {
    jobId,
    ownerPid,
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
    aborted: false,
    abortController: new AbortController(),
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
          ownerPid,
          startedAt: nowIso,
          onStepProgress: (stepState) => {
            const current = archiveJobs.get(key);
            if (current && current.jobId === jobId && current.aborted !== true) {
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
        invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
        resolve({ ok: true, status: 'COMPLETED', jobId, conversationId: convId, result });
      } catch (err) {
        const current = archiveJobs.get(key);
        const isAutoResolving = Boolean(err && err.autoTriggeredConflictResolution === true);
        let resolvedError = err?.archiveWrapUp?.error || stripCriticalPrefix(err?.message || 'Wrap-up failed');
        let serializedWrapUp = null;
        if (current && current.jobId === jobId) {
          if (current.aborted === true) {
            current.active = false;
            current.status = 'FAILED';
            resolvedError = current.error || ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE;
          } else if (isAutoResolving && err.archiveWrapUp && typeof err.archiveWrapUp === 'object') {
            Object.assign(current, err.archiveWrapUp, { active: false, status: 'RESOLVING_CONFLICT', error: null });
            serializedWrapUp = serializeJob(current);
            // Remove from in-memory map so cross-process Stop hook / MCP updates on disk surface immediately.
            archiveJobs.delete(key);
          } else if (err && err.archiveWrapUp && typeof err.archiveWrapUp === 'object') {
            Object.assign(current, err.archiveWrapUp, { active: false, status: 'FAILED' });
          } else {
            current.active = false;
            current.status = 'FAILED';
            current.error = stripCriticalPrefix(err?.message || 'Wrap-up failed');
            current.errorCode = (err && typeof err.code === 'string' && err.code.trim()) ? err.code.trim() : 'ARCHIVE_WRAP_UP_FAILED';
            current.message = formatArchiveWrapUpProgressMessage(current);
            current.updatedAt = new Date().toISOString();
          }
          if (!serializedWrapUp && archiveJobs.get(key)?.jobId === jobId) {
            serializedWrapUp = serializeJob(current);
          }
        }
        invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
        resolve({
          ok: false,
          status: isAutoResolving ? 'RESOLVING_CONFLICT' : 'FAILED',
          ...(isAutoResolving ? { autoTriggeredConflictResolution: true } : {}),
          jobId,
          conversationId: convId,
          error: isAutoResolving ? null : resolvedError,
          archiveWrapUp: serializedWrapUp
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
  recoverOrphanedArchiveWrapUpJobs(root);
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
  invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
  return { dismissed: true, conversationId: convId };
}

/**
 * Clears all in-memory archive wrap-up jobs (primarily for test isolation).
 * @returns {void}
 */
export function clearArchiveWrapUpJobs() {
  archiveJobs.clear();
}
