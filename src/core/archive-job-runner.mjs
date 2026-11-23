import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJsonSafe } from './fs-atomic.mjs';
import { dispatchMergeConflictResolutionAsync } from './agentapi-runner.mjs';
import { cleanupSessionWorktreeAsync, mergeSessionBranchAsync, normalizePath } from './git-resolver.mjs';
import { closeGitHubIssueAsync } from './github-issues.mjs';
import { invalidateSessionGitStateCache } from './portfolio-aggregator.mjs';
import { isRoadmapItemShipped, readRoadmapItemInDir } from './roadmap-markdown.mjs';
import {
  MERGE_CONFLICT_RESOLVING_MESSAGE,
  archiveSession,
  clearSessionResolvingMergeConflict,
  extractSessionSummaryFromBrain,
  isMergeConflictResolutionCompleted,
  resolveEffectiveSessionProgress
} from './session-manager.mjs';
import { upsertRoadmapItem } from './roadmap-updater.mjs';
import {
  ARCHIVE_WRAP_UP_STEP_IDS,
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
export const DEFAULT_CONFLICT_WATCH_INTERVAL_MS = 1_000;
const MAX_CONFLICT_WATCH_DURATION_MS = 60 * 60_000;
export const ORPHANED_ARCHIVE_JOB_ERROR_MESSAGE =
  'Wrap-up interrupted (sidecar restarted or timed out) — click Retry or Archive';

const VALID_RESUME_STEP_IDS = new Set(ARCHIVE_WRAP_UP_STEP_IDS);
const archiveJobs = new Map();
const conflictResolutionWatchers = new Map();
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

function cancelConflictResolutionWatcher(key) {
  const existing = conflictResolutionWatchers.get(key);
  if (existing) {
    clearInterval(existing.timer);
    conflictResolutionWatchers.delete(key);
  }
}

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
  if (deps.resumeFromStepId !== undefined && deps.resumeFromStepId !== null) {
    if (typeof deps.resumeFromStepId !== 'string' || !VALID_RESUME_STEP_IDS.has(deps.resumeFromStepId.trim())) {
      throw new TypeError(`CRITICAL: deps.resumeFromStepId must be one of: ${ARCHIVE_WRAP_UP_STEP_IDS.join(', ')}.`);
    }
  }
  if (deps.initialCompletedSteps !== undefined) {
    if (!Array.isArray(deps.initialCompletedSteps) || deps.initialCompletedSteps.some((s) => typeof s !== 'string')) {
      throw new TypeError('CRITICAL: deps.initialCompletedSteps must be an Array of strings when provided.');
    }
  }
  if (deps.watchConflictResolution !== undefined && typeof deps.watchConflictResolution !== 'boolean') {
    throw new TypeError('CRITICAL: deps.watchConflictResolution must be a boolean when provided.');
  }
  if (deps.watchIntervalMs !== undefined && (typeof deps.watchIntervalMs !== 'number' || !Number.isFinite(deps.watchIntervalMs) || deps.watchIntervalMs <= 0)) {
    throw new TypeError('CRITICAL: deps.watchIntervalMs must be a positive finite number when provided.');
  }
  if (deps.resumedDetached !== undefined && typeof deps.resumedDetached !== 'boolean') {
    throw new TypeError('CRITICAL: deps.resumedDetached must be a boolean when provided.');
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

function resolvePlanSlice(plan, resumeFromStepId, initialCompletedSteps) {
  const cleanResumeId = (typeof resumeFromStepId === 'string' && resumeFromStepId.trim())
    ? resumeFromStepId.trim()
    : '';
  const startIdx = cleanResumeId ? plan.findIndex((s) => s.id === cleanResumeId) : 0;
  const hasProvidedCompleted = Array.isArray(initialCompletedSteps);
  const cleanProvidedCompleted = hasProvidedCompleted
    ? initialCompletedSteps.filter((s) => typeof s === 'string' && s.trim()).map((s) => s.trim())
    : [];
  if (startIdx > 0) {
    return {
      startIdx,
      stepsToRun: plan.slice(startIdx),
      seededCompletedSteps: hasProvidedCompleted
        ? cleanProvidedCompleted
        : plan.slice(0, startIdx).map((s) => s.doneLabel)
    };
  }
  return {
    startIdx: 0,
    stepsToRun: plan,
    seededCompletedSteps: cleanProvidedCompleted
  };
}

function serializeJob(entry) {
  if (!entry || typeof entry !== 'object') return null;
  return {
    jobId: entry.jobId,
    ...(typeof entry.ownerPid === 'number' ? { ownerPid: entry.ownerPid } : {}),
    ...(entry.resumedDetached === true ? { resumedDetached: true } : {}),
    conversationId: entry.conversationId,
    active: Boolean(entry.active),
    status: entry.status,
    ...(entry.autoResumePending !== undefined ? { autoResumePending: Boolean(entry.autoResumePending) } : {}),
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
    const res = deps.closeIssueFn
      ? await deps.closeIssueFn(root, { issueNumber: num, comment, timeoutMs })
      : await closeGitHubIssueAsync(root, {
          issueNumber: num,
          comment,
          timeoutMs,
          ...(deps.execAsyncFn ? { execAsyncFn: deps.execAsyncFn } : {}),
          ...(deps.execFn ? { execFn: deps.execFn } : {})
        });
    if (res && typeof res === 'object' && res.ghClosed === false) {
      const detail = typeof res.error === 'string' && res.error.trim() ? `: ${res.error.trim()}` : '';
      const closeErr = new Error(`CRITICAL: Failed to close GitHub issue #${num}${detail}`);
      closeErr.code = 'GITHUB_ISSUE_CLOSE_FAILED';
      throw closeErr;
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
  if (isRoadmapItemShipped(readRoadmapItemInDir(shipTarget.targetDir, targetMilestoneId))) {
    return;
  }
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
  const { startIdx, stepsToRun, seededCompletedSteps } = resolvePlanSlice(
    plan,
    deps.resumeFromStepId,
    deps.initialCompletedSteps
  );
  const requestOptions = buildRequestOptions(cleanData);
  const jobId = typeof deps.jobId === 'string' && deps.jobId.trim()
    ? deps.jobId.trim()
    : `wrapup-${convId}-${Date.now()}-${++jobSequence}`;
  const startedAt = deps.startedAt || new Date().toISOString();
  const shouldPersistProgress = () => existsSync(sessionFile) || existsSync(join(root, '.solony', 'sessions'));
  const completedSteps = [...seededCompletedSteps];

  const key = `${root}::${convId}`;
  let trackedEntry = archiveJobs.get(key);
  let ownsJobEntry = false;
  if (!trackedEntry || trackedEntry.jobId !== jobId) {
    trackedEntry = {
      jobId,
      ownerPid,
      ...(deps.resumedDetached === true ? { resumedDetached: true } : {}),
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
      ...(deps.resumedDetached === true ? { resumedDetached: true } : {}),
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
    for (const stepMeta of stepsToRun) {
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
          if (startIdx > 0 && cleanData.shipMilestone && targetMilestoneId) {
            const resumeShipTarget = resolveArchiveShipMilestoneTarget(
              root,
              convId,
              { ...cleanData, commitChanges: false, milestoneId: targetMilestoneId },
              existingSession
            );
            const currentRm = readRoadmapItemInDir(resumeShipTarget.targetDir, targetMilestoneId);
            if (currentRm && !isRoadmapItemShipped(currentRm)) {
              await runShipMilestoneStepAsync(
                root,
                convId,
                { ...cleanData, commitChanges: false },
                existingSession,
                targetMilestoneId,
                upsertRoadmapFn,
                execRunner,
                stepExecOpts,
                hasCustomExec
              );
            }
          }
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

/**
 * Checks whether an archive job owner OS process is currently alive.
 * @param {number|null|undefined} pid
 * @returns {boolean}
 */
export function isArchiveOwnerProcessRunning(pid) {
  if (pid !== undefined && pid !== null && (typeof pid !== 'number' || !Number.isFinite(pid))) {
    throw new TypeError('CRITICAL: pid must be a finite number, null, or undefined.');
  }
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
  const isPidAliveFn = options.isPidAliveFn || isArchiveOwnerProcessRunning;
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
      const isFreshDetachedRunner = Boolean(
        wrap.resumedDetached === true &&
        hasOwnerPid &&
        wrap.ownerPid !== process.pid &&
        !isStaleOnDisk &&
        Boolean(isPidAliveFn(wrap.ownerPid))
      );
      const isForeignLivePid = isFreshDetachedRunner || Boolean(
        hasOwnerPid &&
        wrap.ownerPid !== process.pid &&
        !startupRecovery &&
        Boolean(isPidAliveFn(wrap.ownerPid))
      );

      let reason = null;
      let errorCode = null;
      if (isStaleOnDisk) {
        reason = 'STALE_TIMEOUT';
        errorCode = 'ARCHIVE_WRAP_UP_TIMEOUT';
      } else if (isRunningStatus && !isForeignLivePid) {
        reason = 'ORPHANED_PROCESS';
        errorCode = 'ARCHIVE_WRAP_UP_ORPHANED';
      } else if (startupRecovery && isActiveFlag && !isFreshDetachedRunner) {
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

function pickRetainedResumeDeps(deps) {
  const retained = {};
  for (const key of OPTIONAL_DEP_FUNCTIONS) {
    if (key === 'onStepProgress' || key === 'scheduleFn') continue;
    if (typeof deps[key] === 'function') {
      retained[key] = deps[key];
    }
  }
  if (deps.subprocessTimeoutMs !== undefined) {
    retained.subprocessTimeoutMs = deps.subprocessTimeoutMs;
  }
  if (deps.watchIntervalMs !== undefined) {
    retained.watchIntervalMs = deps.watchIntervalMs;
  }
  if (deps.resumedDetached === true) {
    retained.resumedDetached = true;
  }
  return retained;
}

/**
 * Registers an unref'd background watcher for a session paused in `RESOLVING_CONFLICT` (or
 * `CONFLICT_RESOLVED` with `autoResumePending: true`) so the archive wrap-up pipeline resumes
 * automatically as soon as the worker finishes conflict resolution, even if the UI panel is closed.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {object} [deps={}]
 * @returns {{ watching: boolean, conversationId: string }}
 */
export function watchConflictResolutionForResume(canonicalRoot, conversationId, deps = {}) {
  const root = assertValidRoot(canonicalRoot);
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  assertValidDeps(deps);

  const convId = conversationId.trim();
  const key = `${root}::${convId}`;
  cancelConflictResolutionWatcher(key);

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const intervalMs = deps.watchIntervalMs !== undefined
    ? Math.max(10, Math.floor(deps.watchIntervalMs))
    : DEFAULT_CONFLICT_WATCH_INTERVAL_MS;
  const retainedDeps = pickRetainedResumeDeps(deps);
  const startedWatchMs = Date.now();
  let tickInFlight = false;

  const timer = setInterval(() => {
    if (tickInFlight) return;
    tickInFlight = true;
    try {
      if (!existsSync(sessionFile) || (Date.now() - startedWatchMs) > MAX_CONFLICT_WATCH_DURATION_MS) {
        cancelConflictResolutionWatcher(key);
        return;
      }
      const sess = readJsonSafe(sessionFile, null);
      if (!sess || typeof sess !== 'object' || Array.isArray(sess) || sess.archived === true) {
        cancelConflictResolutionWatcher(key);
        return;
      }
      const wrap = sess.archiveWrapUp;
      const stillWaitingForResolve = Boolean(
        wrap &&
        typeof wrap === 'object' &&
        !Array.isArray(wrap) &&
        (wrap.status === 'RESOLVING_CONFLICT' || (wrap.status === 'CONFLICT_RESOLVED' && wrap.autoResumePending === true))
      );
      if (!stillWaitingForResolve) {
        cancelConflictResolutionWatcher(key);
        return;
      }
      const outcome = resumeResolvedArchiveWrapUpJobs(root, {
        ...retainedDeps,
        conversationId: convId
      });
      if (outcome.resumedCount > 0) {
        cancelConflictResolutionWatcher(key);
      }
    } catch {
      cancelConflictResolutionWatcher(key);
    } finally {
      tickInFlight = false;
    }
  }, intervalMs);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }
  conflictResolutionWatchers.set(key, { timer, canonicalRoot: root, conversationId: convId });
  return { watching: true, conversationId: convId };
}

/**
 * Scans a workspace for sessions whose conflict-resolution turn has finished with the explicit
 * completion signal (`status: 'CONFLICT_RESOLVED'`, `autoResumePending: true`) and automatically
 * resumes their saved archive wrap-up pipeline from the failed `merge` step.
 * @param {string} canonicalRoot
 * @param {object} [deps={}]
 * @returns {{ resumedCount: number, resumed: Array<{ conversationId: string, job: object, alreadyRunning: boolean, completionPromise: Promise<object> }> }}
 */
export function resumeResolvedArchiveWrapUpJobs(canonicalRoot, deps = {}) {
  const root = assertValidRoot(canonicalRoot);
  if (!deps || typeof deps !== 'object' || Array.isArray(deps)) {
    throw new TypeError('CRITICAL: deps must be a non-null plain object.');
  }
  const { conversationId: filterConvId, nowMs: explicitNowMs, ...restDeps } = deps;
  if (filterConvId !== undefined && (typeof filterConvId !== 'string' || !filterConvId.trim())) {
    throw new TypeError('CRITICAL: deps.conversationId must be a non-empty string when provided.');
  }
  const nowMs = explicitNowMs !== undefined ? explicitNowMs : Date.now();
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs) || nowMs <= 0) {
    throw new TypeError('CRITICAL: deps.nowMs must be a positive finite number when provided.');
  }
  assertValidDeps(restDeps);

  const sessionsDir = join(root, '.solony', 'sessions');
  if (!existsSync(sessionsDir)) {
    return { resumedCount: 0, resumed: [] };
  }

  const candidateFiles = filterConvId
    ? [`${filterConvId.trim()}.json`]
    : readdirSync(sessionsDir).filter((f) => f.endsWith('.json') && !f.startsWith('.') && !f.endsWith('.tmp'));

  const resumed = [];
  for (const file of candidateFiles) {
    const fullPath = join(sessionsDir, file);
    if (!existsSync(fullPath)) continue;
    const sess = readJsonSafe(fullPath, null);
    if (!sess || typeof sess !== 'object' || Array.isArray(sess) || sess.archived === true) continue;
    const convId = typeof sess.conversationId === 'string' ? sess.conversationId.trim() : '';
    if (!convId) continue;

    const key = `${root}::${convId}`;
    const activeMemJob = archiveJobs.get(key);
    if (activeMemJob && activeMemJob.active === true) continue;

    let wrap = sess.archiveWrapUp;
    if (!wrap || typeof wrap !== 'object' || Array.isArray(wrap)) continue;
    const isResolving = wrap.status === 'RESOLVING_CONFLICT';
    const isReadyToResume = wrap.status === 'CONFLICT_RESOLVED' && wrap.autoResumePending === true;
    if (!isResolving && !isReadyToResume) continue;

    const brainInfo = extractSessionSummaryFromBrain(convId, sess.artifactDirectoryPath || null, null, null);
    const sessUpdatedAtMs = sess.updatedAt ? Date.parse(sess.updatedAt) : 0;
    const wrapUpdatedAtMs = wrap.updatedAt ? Date.parse(wrap.updatedAt) : 0;
    const isPostResolveIdleFallback = Boolean(
      isReadyToResume &&
      !brainInfo.isWorking &&
      Number.isFinite(wrapUpdatedAtMs) &&
      wrapUpdatedAtMs > 0 &&
      (nowMs - wrapUpdatedAtMs >= 15_000)
    );
    const hookWorkingRecent = Boolean(
      sess.isWorking &&
      !isPostResolveIdleFallback &&
      Number.isFinite(sessUpdatedAtMs) &&
      sessUpdatedAtMs > 0 &&
      (nowMs - sessUpdatedAtMs < 180_000)
    );
    const isStillWorking = Boolean(brainInfo.isWorking || hookWorkingRecent);
    if (isStillWorking) {
      if (restDeps.watchConflictResolution !== false && !conflictResolutionWatchers.has(key)) {
        watchConflictResolutionForResume(root, convId, restDeps);
      }
      continue;
    }

    if (isResolving) {
      const { progress: resolvedProgress } = resolveEffectiveSessionProgress({
        storedProgress: sess.progress || null,
        storedStatus: sess.status || null,
        storedUpdatedAtMs: Number.isFinite(sessUpdatedAtMs) ? sessUpdatedAtMs : 0,
        brainProgress: brainInfo.derivedProgress || null,
        lastUserInputMs: brainInfo.lastUserInputMs || sess.lastUserInputMs || 0,
        isWorking: false,
        brainIsWaitingForUser: Boolean(brainInfo.isWaitingForUser)
      });
      const startedAtMs = Number(sess.mergeConflictResolution?.startedAtMs) || 0;
      const completed = isMergeConflictResolutionCompleted(resolvedProgress, { startedAtMs });
      const healed = clearSessionResolvingMergeConflict(root, convId, { completed, nowMs });
      wrap = healed?.archiveWrapUp || null;
    }

    if (
      !wrap ||
      wrap.status !== 'CONFLICT_RESOLVED' ||
      wrap.autoResumePending !== true ||
      !wrap.requestOptions ||
      typeof wrap.requestOptions !== 'object' ||
      Array.isArray(wrap.requestOptions)
    ) {
      cancelConflictResolutionWatcher(key);
      continue;
    }

    const resumeStepId = (typeof wrap.failedStepId === 'string' && VALID_RESUME_STEP_IDS.has(wrap.failedStepId.trim()))
      ? wrap.failedStepId.trim()
      : 'merge';
    const { jobId: _dropJobId, startedAt: _dropStartedAt, ...forwardedDeps } = restDeps;
    const launched = startArchiveWrapUpJob(
      root,
      {
        ...wrap.requestOptions,
        conversationId: convId
      },
      {
        ...forwardedDeps,
        resumeFromStepId: resumeStepId,
        initialCompletedSteps: Array.isArray(wrap.completedSteps) ? [...wrap.completedSteps] : [],
        autoResolveConflict: false,
        watchConflictResolution: false
      }
    );
    resumed.push({
      conversationId: convId,
      job: launched.job,
      alreadyRunning: launched.alreadyRunning,
      completionPromise: launched.completionPromise
    });
  }

  return { resumedCount: resumed.length, resumed };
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
  cancelConflictResolutionWatcher(key);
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
  const { stepsToRun, seededCompletedSteps } = resolvePlanSlice(
    plan,
    deps.resumeFromStepId,
    deps.initialCompletedSteps
  );
  const firstStep = stepsToRun[0] || plan[0];
  const requestOptions = buildRequestOptions(cleanData);
  const jobId = typeof deps.jobId === 'string' && deps.jobId.trim()
    ? deps.jobId.trim()
    : `wrapup-${convId}-${Date.now()}-${++jobSequence}`;
  const ownerPid = deps.ownerPid !== undefined ? deps.ownerPid : process.pid;
  const nowIso = deps.startedAt || new Date().toISOString();

  const initialBase = {
    jobId,
    ownerPid,
    ...(deps.resumedDetached === true ? { resumedDetached: true } : {}),
    active: true,
    status: 'RUNNING',
    currentStepId: firstStep.id,
    failedStepId: null,
    currentStepIndex: firstStep.index,
    totalSteps: plan.length,
    completedSteps: [...seededCompletedSteps],
    currentLabel: firstStep.activeLabel,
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
            if (deps.watchConflictResolution !== false) {
              watchConflictResolutionForResume(root, convId, deps);
            }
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
  cancelConflictResolutionWatcher(key);
  archiveJobs.delete(key);

  const sessionFile = join(root, '.solony', 'sessions', `${convId}.json`);
  if (existsSync(sessionFile)) {
    writeSessionArchiveProgress(root, convId, null);
  }
  invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
  return { dismissed: true, conversationId: convId };
}

/**
 * Clears all in-memory archive wrap-up jobs and background conflict watchers (primarily for test isolation).
 * @returns {void}
 */
export function clearArchiveWrapUpJobs() {
  for (const key of [...conflictResolutionWatchers.keys()]) {
    cancelConflictResolutionWatcher(key);
  }
  archiveJobs.clear();
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain && process.argv[2] === '--resume') {
  const cliRoot = process.argv[3] || '';
  const cliConvId = process.argv[4] || '';
  if (cliRoot && cliConvId) {
    try {
      const outcome = resumeResolvedArchiveWrapUpJobs(cliRoot, {
        conversationId: cliConvId,
        resumedDetached: true,
        watchConflictResolution: false
      });
      Promise.all(outcome.resumed.map((r) => r.completionPromise)).finally(() => {
        process.exit(0);
      });
    } catch {
      process.exit(1);
    }
  }
}
