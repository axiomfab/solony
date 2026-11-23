import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { cleanPromptText } from './brain-inspector.mjs';
import { getGitMetadata, getGitMetadataAsync, normalizePath } from './git-resolver.mjs';
import { normalizeSessionIssues } from './github-issues.mjs';
import {
  canAutoTriggerMergeConflictResolution,
  isSessionResolvingMergeConflict,
  markSessionResolvingMergeConflict,
  normalizeSessionRoadmapIds
} from './session-manager.mjs';
import { invalidateSessionGitStateCache, primeSessionGitStateCache } from './state-hydration.mjs';
import { buildConflictResolutionPrompt, formatModelDisplayLabel, syncAnnotationTitle } from './worker-launcher.mjs';

export const DEFAULT_AGENTAPI_TIMEOUT_MS = 45_000;
const AGENTAPI_MAX_BUFFER_BYTES = 16 * 1024 * 1024;
const PROJECT_ID_MISMATCH_RE = /source project_id\s+\\?"([^"\\]+)\\?"\s+does not match target project_id/i;
const PROMPT_MODEL_PREF_RE = /\[Execution Model Preference:\s*([a-zA-Z0-9._/@-]+)\]/;
const DEFAULT_LAUNCH_REGISTRY_TTL_MS = 15 * 60_000;
const DEFAULT_LAUNCH_REGISTRY_MAX_ENTRIES = 64;

let cachedResolvedProjectId = '';

/**
 * Clears the cached `ANTIGRAVITY_PROJECT_ID` discovered from `agentapi` metadata or mismatch recovery.
 * @returns {void}
 */
export function clearCachedAgentApiProjectId() {
  cachedResolvedProjectId = '';
}

/**
 * Returns the cached `ANTIGRAVITY_PROJECT_ID` discovered by prior `agentapi` calls in this process.
 * @returns {string}
 */
export function getCachedAgentApiProjectId() {
  return cachedResolvedProjectId;
}

function findStructuredJsonError(text) {
  if (typeof text !== 'string' || !text.trim()) return '';
  const trimmed = text.trim();
  const tryParseLine = (candidate) => {
    if (!candidate.startsWith('{')) return '';
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // Not valid JSON
    }
    return '';
  };
  const direct = tryParseLine(trimmed);
  if (direct) return direct;
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const hit = tryParseLine(lines[i].trim());
    if (hit) return hit;
  }
  return '';
}

/**
 * Extracts a concise, user-facing error message from an `agentapi` CLI Error or string payload.
 * Inspects JSON `{ error }` outputs in `stdout`/`stderr` before falling back to `err.message`.
 * @param {Error|object|string} err
 * @returns {string}
 */
export function extractAgentApiErrorMessage(err) {
  if (err === null || err === undefined || (typeof err !== 'string' && typeof err !== 'object')) {
    throw new TypeError('CRITICAL: err must be a non-null Error, object, or string.');
  }
  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (!trimmed) {
      throw new TypeError('CRITICAL: err string must be non-empty.');
    }
    return findStructuredJsonError(trimmed) || trimmed;
  }

  const structured = findStructuredJsonError(err.stdout)
    || findStructuredJsonError(err.stderr)
    || (typeof err.error === 'string' && err.error.trim() ? err.error.trim() : '');
  if (structured) return structured;

  if (typeof err.message === 'string' && err.message.trim()) {
    return err.message.trim();
  }
  throw new TypeError('CRITICAL: err must contain a non-empty error message, stdout, stderr, or error field.');
}

/**
 * Extracts `[Execution Model Preference: <model>]` embedded in a prepared launch prompt so
 * `/_sidecar/new-conversation` can recover the selected model even if in-memory state was lost.
 * @param {string|null|undefined} message
 * @returns {string|null}
 */
export function extractPromptExecutionModel(message) {
  if (message !== undefined && message !== null && typeof message !== 'string') {
    throw new TypeError('CRITICAL: message must be a string or null when provided.');
  }
  if (!message) return null;
  const match = message.match(PROMPT_MODEL_PREF_RE);
  return (match && match[1] && match[1].trim()) ? match[1].trim() : null;
}

function wrapAgentApiExecError(err) {
  const structured = findStructuredJsonError(err?.stdout) || findStructuredJsonError(err?.stderr);
  if (structured) {
    const cleanErr = new Error(structured);
    cleanErr.stdout = err.stdout;
    cleanErr.stderr = err.stderr;
    if (err?.timedOut !== undefined) cleanErr.timedOut = err.timedOut;
    if (err?.exitCode !== undefined) cleanErr.exitCode = err.exitCode;
    return cleanErr;
  }
  return err instanceof Error ? err : new Error(String(err));
}

function resolveAgentApiBinaryAndEnv(projectId) {
  const env = { ...process.env };
  const initialProjectId = (projectId && projectId.trim())
    ? projectId.trim()
    : (cachedResolvedProjectId || env.ANTIGRAVITY_PROJECT_ID || '');
  if (initialProjectId) {
    env.ANTIGRAVITY_PROJECT_ID = initialProjectId;
  } else {
    delete env.ANTIGRAVITY_PROJECT_ID;
  }
  const exe = env.ANTIGRAVITY_AGENTAPI_EXE;
  const file = exe || 'agentapi';
  return { env, file, hasExePrefix: Boolean(exe) };
}

function validateAsyncRunnerOptions(options) {
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  if (options.timeoutMs !== undefined && (typeof options.timeoutMs !== 'number' || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
    throw new TypeError('CRITICAL: options.timeoutMs must be a positive finite number when provided.');
  }
  if (options.logger !== undefined && options.logger !== null && (typeof options.logger !== 'object' || typeof options.logger.error !== 'function')) {
    throw new TypeError('CRITICAL: options.logger must be an object with an error function when provided.');
  }
}

function execAgentApiOnceAsync(runner, file, execArgs, runEnv, timeoutMs) {
  return new Promise((resolve, reject) => {
    runner(file, execArgs, {
      encoding: 'utf-8',
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: AGENTAPI_MAX_BUFFER_BYTES,
      env: runEnv
    }, (err, stdout, stderr) => {
      const outStr = stdout !== undefined && stdout !== null ? String(stdout) : '';
      const errStr = stderr !== undefined && stderr !== null ? String(stderr) : '';
      if (err) {
        const normalized = err instanceof Error ? err : new Error(String(err));
        normalized.stdout = outStr || String(normalized.stdout || '');
        normalized.stderr = errStr || String(normalized.stderr || '');
        normalized.timedOut = Boolean(
          (normalized.killed && normalized.signal)
          || /ETIMEDOUT/i.test(String(normalized.code || normalized.message || ''))
        );
        normalized.exitCode = typeof normalized.code === 'number'
          ? normalized.code
          : (normalized.status ?? null);
        reject(normalized);
        return;
      }
      try {
        const parsed = outStr.trim() ? JSON.parse(outStr) : {};
        if (parsed && typeof parsed.error === 'string' && parsed.error) {
          const jsonErr = new Error(parsed.error);
          jsonErr.stdout = outStr;
          jsonErr.stderr = errStr;
          jsonErr.timedOut = false;
          jsonErr.exitCode = 0;
          reject(jsonErr);
          return;
        }
        resolve(parsed);
      } catch (parseErr) {
        const badJsonErr = new Error(`CRITICAL: Failed to parse agentapi JSON output: ${parseErr.message}`);
        badJsonErr.stdout = outStr;
        badJsonErr.stderr = errStr;
        badJsonErr.timedOut = false;
        badJsonErr.exitCode = 0;
        reject(badJsonErr);
      }
    });
  });
}

async function runAgentApiWithProjectRecoveryAsync({ stage, args, projectId, execFileFn, timeoutMs, logger, diagContext = {} }) {
  const runner = execFileFn || execFile;
  const resolvedTimeout = timeoutMs ?? DEFAULT_AGENTAPI_TIMEOUT_MS;
  const logSink = logger || console;
  const { env, file, hasExePrefix } = resolveAgentApiBinaryAndEnv(projectId);
  const execArgs = hasExePrefix ? ['agentapi', ...args] : args;
  const startedAtMs = Date.now();
  let attempts = 0;

  try {
    attempts += 1;
    return await execAgentApiOnceAsync(runner, file, execArgs, env, resolvedTimeout);
  } catch (err) {
    const combined = `${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`;
    const match = combined.match(PROJECT_ID_MISMATCH_RE);
    if (match && match[1]) {
      cachedResolvedProjectId = match[1].trim();
      env.ANTIGRAVITY_PROJECT_ID = cachedResolvedProjectId;
      if (logSink && typeof logSink.warn === 'function') {
        logSink.warn(`[solony:launch] Recovered ANTIGRAVITY_PROJECT_ID during ${stage}`, {
          stage,
          recoveredProjectId: cachedResolvedProjectId
        });
      }
      try {
        attempts += 1;
        return await execAgentApiOnceAsync(runner, file, execArgs, env, resolvedTimeout);
      } catch (retryErr) {
        const wrappedRetry = wrapAgentApiExecError(retryErr);
        const diagnostics = {
          stage,
          durationMs: Math.max(0, Date.now() - startedAtMs),
          attempts,
          hasProjectId: Boolean(env.ANTIGRAVITY_PROJECT_ID),
          timedOut: Boolean(retryErr?.timedOut),
          exitCode: retryErr?.exitCode ?? null,
          ...diagContext
        };
        wrappedRetry.launchDiagnostics = diagnostics;
        if (logSink && typeof logSink.error === 'function') {
          logSink.error(`[solony:launch] agentapi ${stage} failed`, { ...diagnostics, error: wrappedRetry.message });
        }
        throw wrappedRetry;
      }
    }

    const wrapped = wrapAgentApiExecError(err);
    const diagnostics = {
      stage,
      durationMs: Math.max(0, Date.now() - startedAtMs),
      attempts,
      hasProjectId: Boolean(env.ANTIGRAVITY_PROJECT_ID),
      timedOut: Boolean(err?.timedOut),
      exitCode: err?.exitCode ?? null,
      ...diagContext
    };
    wrapped.launchDiagnostics = diagnostics;
    if (logSink && typeof logSink.error === 'function') {
      logSink.error(`[solony:launch] agentapi ${stage} failed`, { ...diagnostics, error: wrapped.message });
    }
    throw wrapped;
  }
}

function extractNewConversationId(parsed) {
  return (
    parsed?.conversationId ||
    parsed?.response?.newConversation?.conversationId ||
    parsed?.response?.newConversation?.conversation_id ||
    parsed?.response?.conversationId ||
    parsed?.response?.conversation_id ||
    null
  );
}

function buildPreseededSessionRecord(newConvId, resolvedTitle, message, root, wtPath, git, prep, resolvedModel = '') {
  const nowIso = new Date().toISOString();
  const initialLastPrompt = cleanPromptText(message);
  const preseededIssues = Array.isArray(prep.launchConfig?.issues)
    ? prep.launchConfig.issues
    : (prep.launchConfig?.issue ? [prep.launchConfig.issue] : []);
  const preseededRoadmapIds = Array.isArray(prep.launchConfig?.roadmapItemIds)
    ? prep.launchConfig.roadmapItemIds
    : (prep.launchConfig?.milestoneId ? [prep.launchConfig.milestoneId] : []);
  const rawModel = (typeof resolvedModel === 'string' && resolvedModel.trim() && resolvedModel.trim().toLowerCase() !== 'default')
    ? resolvedModel.trim()
    : ((typeof prep.launchConfig?.model === 'string' && prep.launchConfig.model.trim() && prep.launchConfig.model.trim().toLowerCase() !== 'default')
        ? prep.launchConfig.model.trim()
        : '');
  const modelLabel = rawModel ? formatModelDisplayLabel(rawModel) : '';
  return {
    conversationId: newConvId,
    tier: 'ATOMIC',
    title: prep.rawTitle || resolvedTitle,
    summary: resolvedTitle || prep.rawTitle || `Session ${newConvId.slice(0, 8)}`,
    annotationTitle: resolvedTitle,
    ...(initialLastPrompt ? { lastPrompt: initialLastPrompt } : {}),
    ...(rawModel ? { model: rawModel } : {}),
    ...(modelLabel ? { modelLabel } : {}),
    roadmapItemId: prep.launchConfig?.milestoneId || (preseededRoadmapIds.length > 0 ? preseededRoadmapIds[0] : null),
    roadmapItemIds: preseededRoadmapIds,
    issue: prep.launchConfig?.issue || null,
    issues: preseededIssues,
    ...(prep.launchConfig?.bundle ? { bundle: prep.launchConfig.bundle } : {}),
    ...(prep.launchConfig?.issuesExplicit === true && preseededIssues.length === 0 ? { issuesExplicit: true } : {}),
    workspaceRoot: root,
    worktreePath: wtPath,
    isLinkedWorktree: Boolean(prep.worktree?.isLinkedWorktree),
    git,
    isWorking: true,
    lastEvent: 'Launched',
    progress: { percent: 0, source: 'DERIVED' },
    createdAt: nowIso,
    updatedAt: nowIso
  };
}

function validateNewConversationBaseOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.message !== 'string' || !options.message.trim()) {
    throw new TypeError('CRITICAL: options.message must be a non-empty string.');
  }
  if (options.model !== undefined && options.model !== null && typeof options.model !== 'string') {
    throw new TypeError('CRITICAL: options.model must be a string or null.');
  }
  if (options.title !== undefined && options.title !== null && typeof options.title !== 'string') {
    throw new TypeError('CRITICAL: options.title must be a string or null.');
  }
  if (options.projectId !== undefined && options.projectId !== null && typeof options.projectId !== 'string') {
    throw new TypeError('CRITICAL: options.projectId must be a string or null.');
  }
  if (options.annotationsDir !== undefined && options.annotationsDir !== null && typeof options.annotationsDir !== 'string') {
    throw new TypeError('CRITICAL: options.annotationsDir must be a string or null.');
  }
}

function buildNewConversationCliArgs(message, resolvedModel, resolvedTitle) {
  const args = ['new-conversation'];
  if (resolvedModel && resolvedModel !== 'default') {
    args.push('--model', resolvedModel);
  }
  if (resolvedTitle) {
    args.push('--title', resolvedTitle);
  }
  if (message.trimStart().startsWith('-')) {
    args.push('--');
  }
  args.push(message);
  return args;
}

/**
 * Executes `agentapi new-conversation` synchronously with automatic project ID recovery, syncs the
 * sidebar `.pbtxt` title, and optionally pre-seeds `.solony/sessions/<id>.json`.
 * @param {{
 *   message: string,
 *   model?: string|null,
 *   title?: string|null,
 *   projectId?: string|null,
 *   annotationsDir?: string|null,
 *   preparedLaunch?: object|null,
 *   execFn?: Function
 * }} options
 * @returns {object}
 */
export function executeAgentApiNewConversation(options) {
  validateNewConversationBaseOptions(options);
  if (options.execFn !== undefined && typeof options.execFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFn must be a function when provided.');
  }

  const explicitModel = (options.model && options.model.trim()) ? options.model.trim() : '';
  const resolvedModel = (explicitModel && explicitModel !== 'default')
    ? explicitModel
    : (extractPromptExecutionModel(options.message) || 'default');
  const resolvedTitle = (options.title && options.title.trim()) ? options.title.trim() : '';
  const execRunner = options.execFn || execFileSync;

  const args = buildNewConversationCliArgs(options.message, resolvedModel, resolvedTitle);
  const { env, file, hasExePrefix } = resolveAgentApiBinaryAndEnv(options.projectId);
  const execArgs = hasExePrefix ? ['agentapi', ...args] : args;

  const runOnce = (runEnv) => {
    const out = execRunner(file, execArgs, { encoding: 'utf-8', env: runEnv });
    return (typeof out === 'string' && out.trim()) ? JSON.parse(out) : {};
  };

  let parsed;
  try {
    parsed = runOnce(env);
    if (parsed && typeof parsed.error === 'string' && parsed.error) {
      const err = new Error(parsed.error);
      err.stdout = JSON.stringify(parsed);
      throw err;
    }
  } catch (err) {
    const combined = `${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`;
    const match = combined.match(PROJECT_ID_MISMATCH_RE);
    if (match && match[1]) {
      cachedResolvedProjectId = match[1].trim();
      env.ANTIGRAVITY_PROJECT_ID = cachedResolvedProjectId;
      try {
        parsed = runOnce(env);
      } catch (retryErr) {
        throw wrapAgentApiExecError(retryErr);
      }
      if (parsed && typeof parsed.error === 'string' && parsed.error) {
        throw new Error(parsed.error);
      }
    } else {
      throw wrapAgentApiExecError(err);
    }
  }

  const newConvId = extractNewConversationId(parsed);
  if (newConvId && resolvedTitle) {
    try {
      syncAnnotationTitle(newConvId, resolvedTitle, options.annotationsDir || null);
    } catch {
      // Non-fatal annotation write error
    }
  }

  const prep = options.preparedLaunch;
  if (newConvId && prep && typeof prep === 'object' && typeof prep.canonicalRoot === 'string' && existsSync(prep.canonicalRoot)) {
    try {
      const root = normalizePath(prep.canonicalRoot);
      const sessionsDir = join(root, '.solony', 'sessions');
      mkdirSync(sessionsDir, { recursive: true });
      const sessFile = join(sessionsDir, `${newConvId}.json`);
      if (!existsSync(sessFile)) {
        const wtPath = prep.worktree?.worktreePath || root;
        const git = (prep.worktree?.git && typeof prep.worktree.git === 'object')
          ? prep.worktree.git
          : (existsSync(wtPath) ? getGitMetadata(wtPath) : { branch: prep.worktree?.branchName || 'main', uncommittedFiles: 0, lastCommit: '' });
        const record = buildPreseededSessionRecord(newConvId, resolvedTitle, options.message, root, wtPath, git, prep, resolvedModel);
        writeJsonAtomic(sessFile, record);
        primeSessionGitStateCache(record, git, { workspaceRoot: root });
      }
    } catch {
      // Non-fatal session pre-seed error
    }
  }

  return parsed;
}

/**
 * Non-blocking variant of {@link executeAgentApiNewConversation} using async `execFile` so the
 * sidecar event loop stays responsive to Antigravity health checks while launching a worker.
 * @param {{
 *   message: string,
 *   model?: string|null,
 *   title?: string|null,
 *   projectId?: string|null,
 *   annotationsDir?: string|null,
 *   preparedLaunch?: object|null,
 *   execFileFn?: Function,
 *   gitExecFileFn?: Function,
 *   timeoutMs?: number,
 *   logger?: { error: Function, warn?: Function }
 * }} options
 * @returns {Promise<object>}
 */
export async function executeAgentApiNewConversationAsync(options) {
  validateNewConversationBaseOptions(options);
  validateAsyncRunnerOptions(options);
  if (options.gitExecFileFn !== undefined && typeof options.gitExecFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.gitExecFileFn must be a function when provided.');
  }

  const explicitModel = (options.model && options.model.trim()) ? options.model.trim() : '';
  const resolvedModel = (explicitModel && explicitModel !== 'default')
    ? explicitModel
    : (extractPromptExecutionModel(options.message) || 'default');
  const resolvedTitle = (options.title && options.title.trim()) ? options.title.trim() : '';
  const args = buildNewConversationCliArgs(options.message, resolvedModel, resolvedTitle);

  const parsed = await runAgentApiWithProjectRecoveryAsync({
    stage: 'new-conversation',
    args,
    projectId: options.projectId,
    execFileFn: options.execFileFn,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
    diagContext: { model: resolvedModel, title: resolvedTitle }
  });

  const newConvId = extractNewConversationId(parsed);
  if (newConvId && resolvedTitle) {
    try {
      syncAnnotationTitle(newConvId, resolvedTitle, options.annotationsDir || null);
    } catch {
      // Non-fatal annotation write error
    }
  }

  const prep = options.preparedLaunch;
  if (newConvId && prep && typeof prep === 'object' && typeof prep.canonicalRoot === 'string' && existsSync(prep.canonicalRoot)) {
    try {
      const root = normalizePath(prep.canonicalRoot);
      const sessionsDir = join(root, '.solony', 'sessions');
      mkdirSync(sessionsDir, { recursive: true });
      const sessFile = join(sessionsDir, `${newConvId}.json`);
      if (!existsSync(sessFile)) {
        const wtPath = prep.worktree?.worktreePath || root;
        const git = (prep.worktree?.git && typeof prep.worktree.git === 'object')
          ? prep.worktree.git
          : (existsSync(wtPath)
              ? await getGitMetadataAsync(wtPath, options.gitExecFileFn ? { execFileFn: options.gitExecFileFn } : {})
              : { branch: prep.worktree?.branchName || 'main', uncommittedFiles: 0, lastCommit: '' });
        const record = buildPreseededSessionRecord(newConvId, resolvedTitle, options.message, root, wtPath, git, prep, resolvedModel);
        writeJsonAtomic(sessFile, record);
        primeSessionGitStateCache(record, git, { workspaceRoot: root });
      }
    } catch {
      // Non-fatal session pre-seed error
    }
  }

  return parsed;
}

function validateSendMessageBaseOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.conversationId !== 'string' || !options.conversationId.trim()) {
    throw new TypeError('CRITICAL: options.conversationId must be a non-empty string.');
  }
  if (typeof options.message !== 'string' || !options.message.trim()) {
    throw new TypeError('CRITICAL: options.message must be a non-empty string.');
  }
  if (options.title !== undefined && options.title !== null && typeof options.title !== 'string') {
    throw new TypeError('CRITICAL: options.title must be a string or null.');
  }
  if (options.projectId !== undefined && options.projectId !== null && typeof options.projectId !== 'string') {
    throw new TypeError('CRITICAL: options.projectId must be a string or null.');
  }
  if (options.canonicalRoot !== undefined && options.canonicalRoot !== null && typeof options.canonicalRoot !== 'string') {
    throw new TypeError('CRITICAL: options.canonicalRoot must be a string or null.');
  }
}

function markSessionWorkingAfterSend(convId, canonicalRoot, lastEvent) {
  if (!canonicalRoot || !canonicalRoot.trim() || !existsSync(canonicalRoot.trim())) return;
  try {
    const root = normalizePath(canonicalRoot.trim());
    const sessFile = join(root, '.solony', 'sessions', `${convId}.json`);
    if (existsSync(sessFile)) {
      const existing = readJsonSafe(sessFile, null);
      if (existing && typeof existing === 'object') {
        writeJsonAtomic(sessFile, {
          ...existing,
          isWorking: true,
          lastEvent: (typeof lastEvent === 'string' && lastEvent.trim())
            ? lastEvent.trim()
            : 'Resolving merge conflict',
          updatedAt: new Date().toISOString()
        });
      }
    }
  } catch {
    // Non-fatal session update error
  }
}

/**
 * Sends a message to an existing Antigravity conversation via `agentapi send-message` with
 * automatic project_id recovery and optional `.solony/sessions/<id>.json` state update.
 * @param {{
 *   conversationId: string,
 *   message: string,
 *   title?: string|null,
 *   projectId?: string|null,
 *   canonicalRoot?: string|null,
 *   lastEvent?: string|null,
 *   execFn?: Function
 * }} options
 * @returns {object}
 */
export function executeAgentApiSendMessage(options) {
  validateSendMessageBaseOptions(options);
  if (options.execFn !== undefined && typeof options.execFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFn must be a function when provided.');
  }

  const convId = options.conversationId.trim();
  const resolvedTitle = (options.title && options.title.trim()) ? options.title.trim() : '';
  const execRunner = options.execFn || execFileSync;

  const args = ['send-message'];
  if (resolvedTitle) {
    args.push('--title', resolvedTitle);
  }
  if (convId.startsWith('-') || options.message.trimStart().startsWith('-')) {
    args.push('--');
  }
  args.push(convId, options.message);

  const { env, file, hasExePrefix } = resolveAgentApiBinaryAndEnv(options.projectId);
  const execArgs = hasExePrefix ? ['agentapi', ...args] : args;

  const runOnce = (runEnv) => {
    const out = execRunner(file, execArgs, { encoding: 'utf-8', env: runEnv });
    return (typeof out === 'string' && out.trim()) ? JSON.parse(out) : {};
  };

  let parsed;
  try {
    parsed = runOnce(env);
    if (parsed && typeof parsed.error === 'string' && parsed.error) {
      const err = new Error(parsed.error);
      err.stdout = JSON.stringify(parsed);
      throw err;
    }
  } catch (err) {
    const combined = `${err?.stdout || ''}\n${err?.stderr || ''}\n${err?.message || ''}`;
    const match = combined.match(PROJECT_ID_MISMATCH_RE);
    if (match && match[1]) {
      cachedResolvedProjectId = match[1].trim();
      env.ANTIGRAVITY_PROJECT_ID = cachedResolvedProjectId;
      try {
        parsed = runOnce(env);
      } catch (retryErr) {
        throw wrapAgentApiExecError(retryErr);
      }
      if (parsed && typeof parsed.error === 'string' && parsed.error) {
        throw new Error(parsed.error);
      }
    } else {
      throw wrapAgentApiExecError(err);
    }
  }

  markSessionWorkingAfterSend(convId, options.canonicalRoot, options.lastEvent);
  return parsed;
}

/**
 * Non-blocking variant of {@link executeAgentApiSendMessage} using async `execFile`.
 * @param {{
 *   conversationId: string,
 *   message: string,
 *   title?: string|null,
 *   projectId?: string|null,
 *   canonicalRoot?: string|null,
 *   lastEvent?: string|null,
 *   execFileFn?: Function,
 *   timeoutMs?: number,
 *   logger?: { error: Function, warn?: Function }
 * }} options
 * @returns {Promise<object>}
 */
export async function executeAgentApiSendMessageAsync(options) {
  validateSendMessageBaseOptions(options);
  validateAsyncRunnerOptions(options);

  const convId = options.conversationId.trim();
  const resolvedTitle = (options.title && options.title.trim()) ? options.title.trim() : '';
  const args = ['send-message'];
  if (resolvedTitle) {
    args.push('--title', resolvedTitle);
  }
  if (convId.startsWith('-') || options.message.trimStart().startsWith('-')) {
    args.push('--');
  }
  args.push(convId, options.message);

  const parsed = await runAgentApiWithProjectRecoveryAsync({
    stage: 'send-message',
    args,
    projectId: options.projectId,
    execFileFn: options.execFileFn,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
    diagContext: { conversationId: convId }
  });

  markSessionWorkingAfterSend(convId, options.canonicalRoot, options.lastEvent);
  return parsed;
}

/**
 * Non-blocking implementation of `agentapi get-conversation-metadata` used by `/_sidecar/get-conversation-metadata`.
 * Automatically caches the discovered `projectId` so subsequent `new-conversation` calls avoid a cold double-spawn.
 * @param {{
 *   conversationId: string,
 *   projectId?: string|null,
 *   execFileFn?: Function,
 *   timeoutMs?: number,
 *   logger?: { error: Function, warn?: Function }
 * }} options
 * @returns {Promise<object>}
 */
export async function executeAgentApiGetConversationMetadataAsync(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (typeof options.conversationId !== 'string' || !options.conversationId.trim()) {
    throw new TypeError('CRITICAL: options.conversationId must be a non-empty string.');
  }
  if (options.projectId !== undefined && options.projectId !== null && typeof options.projectId !== 'string') {
    throw new TypeError('CRITICAL: options.projectId must be a string or null.');
  }
  validateAsyncRunnerOptions(options);

  const convId = options.conversationId.trim();
  const args = convId.startsWith('-')
    ? ['get-conversation-metadata', '--', convId]
    : ['get-conversation-metadata', convId];

  const parsed = await runAgentApiWithProjectRecoveryAsync({
    stage: 'get-conversation-metadata',
    args,
    projectId: options.projectId,
    execFileFn: options.execFileFn,
    timeoutMs: options.timeoutMs,
    logger: options.logger,
    diagContext: { conversationId: convId }
  });

  const metaEvent = parsed?.response?.conversationMetadata || parsed?.response?.conversation_metadata;
  const meta = metaEvent?.metadata;
  const resolvedId = meta?.projectId || meta?.project_id || parsed?.projectId || parsed?.project_id || '';
  if (typeof resolvedId === 'string' && resolvedId.trim()) {
    cachedResolvedProjectId = resolvedId.trim();
  }
  return parsed;
}

/**
 * Computes a deterministic request signature for a `/api/prepare-launch` payload so retries with
 * identical parameters reuse the already-prepared worktree and prompt in O(1) without git spawns.
 * @param {string} canonicalRoot
 * @param {object} data
 * @returns {string}
 */
export function buildLaunchRequestSignature(canonicalRoot, data) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new TypeError('CRITICAL: data must be a non-null plain object.');
  }
  if (typeof data.title !== 'string' || !data.title.trim()) {
    throw new TypeError('CRITICAL: data.title must be a non-empty string.');
  }

  const root = normalizePath(canonicalRoot);
  const rawRmIds = data.roadmapItemIds !== undefined ? data.roadmapItemIds : data.milestoneIds;
  const fromArrayRm = rawRmIds !== undefined ? normalizeSessionRoadmapIds(rawRmIds) : [];
  const primaryRm = (typeof data.milestoneId === 'string' && data.milestoneId.trim())
    ? data.milestoneId.trim()
    : ((typeof data.roadmapItemId === 'string' && data.roadmapItemId.trim()) ? data.roadmapItemId.trim() : null);
  const roadmapItemIds = fromArrayRm.length > 0
    ? normalizeSessionRoadmapIds([...fromArrayRm, ...(primaryRm ? [primaryRm] : [])])
    : (primaryRm ? normalizeSessionRoadmapIds([primaryRm]) : []);
  const milestoneId = roadmapItemIds.length > 0 ? roadmapItemIds[0] : null;
  const executionMode = (typeof data.executionMode === 'string' && data.executionMode.trim()) ? data.executionMode.trim() : 'standard';
  const model = (typeof data.model === 'string' && data.model.trim()) ? data.model.trim() : 'default';
  const branchStrategy = (typeof data.branchStrategy === 'string' && data.branchStrategy.trim()) ? data.branchStrategy.trim() : 'isolated_worktree';
  const customBranch = (branchStrategy === 'custom_branch' && typeof data.customBranch === 'string' && data.customBranch.trim())
    ? data.customBranch.trim()
    : null;
  const customInstructions = typeof data.customInstructions === 'string' ? data.customInstructions.trim() : '';
  const explicitArray = data.issues !== undefined ? normalizeSessionIssues(data.issues) : [];
  const explicitScalar = (typeof data.issue === 'string' && data.issue.trim()) ? normalizeSessionIssues(data.issue) : [];
  const issues = normalizeSessionIssues([...explicitArray, ...explicitScalar]);
  const issuesExplicit = Boolean(data.issuesExplicit);
  const bundle = (typeof data.bundle === 'string' && data.bundle.trim())
    ? data.bundle.trim().toLowerCase().replace(/^bundle:\s*/i, '').trim()
    : null;

  return JSON.stringify({
    canonicalRoot: root,
    milestoneId,
    roadmapItemIds,
    title: data.title.trim(),
    executionMode,
    model,
    branchStrategy,
    customBranch,
    customInstructions,
    issues,
    issuesExplicit,
    ...(bundle ? { bundle } : {})
  });
}

function buildLaunchFingerprint(title, prompt) {
  return `${String(title || '').trim()}\n${String(prompt || '').trim()}`;
}

/**
 * Creates a bounded, TTL-expiring keyed registry for prepared worker launches so concurrent launches
 * never clobber one another and failed launches can retry idempotently without re-spawning git.
 * @param {{ ttlMs?: number, maxEntries?: number, nowFn?: () => number }} [options={}]
 */
export function createPreparedLaunchRegistry(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const ttlMs = options.ttlMs !== undefined ? options.ttlMs : DEFAULT_LAUNCH_REGISTRY_TTL_MS;
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new TypeError('CRITICAL: options.ttlMs must be a positive finite number.');
  }
  const maxEntries = options.maxEntries !== undefined ? options.maxEntries : DEFAULT_LAUNCH_REGISTRY_MAX_ENTRIES;
  if (!Number.isInteger(maxEntries) || maxEntries < 1) {
    throw new TypeError('CRITICAL: options.maxEntries must be a positive integer.');
  }
  const nowFn = options.nowFn !== undefined ? options.nowFn : Date.now;
  if (typeof nowFn !== 'function') {
    throw new TypeError('CRITICAL: options.nowFn must be a function when provided.');
  }

  /** @type {Map<string, object>} */
  const entries = new Map();

  function pruneExpired(now) {
    for (const [id, entry] of entries.entries()) {
      if (!entry.inFlight && entry.expiresAtMs <= now) {
        entries.delete(id);
      }
    }
  }

  return {
    register(params) {
      if (!params || typeof params !== 'object' || Array.isArray(params)) {
        throw new TypeError('CRITICAL: params must be a non-null plain object.');
      }
      if (typeof params.canonicalRoot !== 'string' || !params.canonicalRoot.trim()) {
        throw new TypeError('CRITICAL: params.canonicalRoot must be a non-empty string.');
      }
      if (typeof params.rawTitle !== 'string' || !params.rawTitle.trim()) {
        throw new TypeError('CRITICAL: params.rawTitle must be a non-empty string.');
      }
      const prep = params.prep;
      if (!prep || typeof prep !== 'object' || Array.isArray(prep)) {
        throw new TypeError('CRITICAL: params.prep must be a non-null plain object.');
      }
      if (typeof prep.formattedTitle !== 'string' || !prep.formattedTitle.trim() || typeof prep.prompt !== 'string' || !prep.prompt.trim()) {
        throw new TypeError('CRITICAL: params.prep must contain non-empty formattedTitle and prompt strings.');
      }
      if (!prep.worktree || typeof prep.worktree !== 'object' || !prep.launchConfig || typeof prep.launchConfig !== 'object') {
        throw new TypeError('CRITICAL: params.prep must contain worktree and launchConfig objects.');
      }

      const now = nowFn();
      pruneExpired(now);

      if (typeof params.previousLaunchId === 'string' && params.previousLaunchId.trim()) {
        const prev = entries.get(params.previousLaunchId.trim());
        if (prev && !prev.inFlight) {
          entries.delete(prev.launchId);
        }
      }

      while (entries.size >= maxEntries) {
        const evictCandidate = [...entries.values()].find((e) => !e.inFlight) || entries.values().next().value;
        if (!evictCandidate) break;
        entries.delete(evictCandidate.launchId);
      }

      const launchId = (typeof params.launchId === 'string' && params.launchId.trim())
        ? params.launchId.trim()
        : randomUUID();
      const root = normalizePath(params.canonicalRoot);
      const requestSignature = (typeof params.requestSignature === 'string' && params.requestSignature.trim())
        ? params.requestSignature.trim()
        : '';
      const entry = {
        launchId,
        canonicalRoot: root,
        requestSignature,
        fingerprint: buildLaunchFingerprint(prep.formattedTitle, prep.prompt),
        model: prep.launchConfig.model || 'default',
        title: prep.formattedTitle,
        rawTitle: params.rawTitle.trim(),
        worktree: prep.worktree,
        launchConfig: prep.launchConfig,
        response: prep,
        createdAtMs: now,
        expiresAtMs: now + ttlMs,
        inFlight: false
      };
      entries.set(launchId, entry);
      return { ...entry };
    },

    reuseIfValid(launchId, canonicalRoot, requestSignature) {
      if (typeof launchId !== 'string' || !launchId.trim()) {
        throw new TypeError('CRITICAL: launchId must be a non-empty string.');
      }
      if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
        throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
      }
      if (typeof requestSignature !== 'string' || !requestSignature.trim()) {
        throw new TypeError('CRITICAL: requestSignature must be a non-empty string.');
      }

      const now = nowFn();
      pruneExpired(now);
      const entry = entries.get(launchId.trim());
      if (!entry || entry.inFlight) return null;

      const root = normalizePath(canonicalRoot);
      if (entry.canonicalRoot !== root || entry.requestSignature !== requestSignature.trim()) {
        return null;
      }

      if (entry.worktree?.isLinkedWorktree) {
        const wtPath = entry.worktree.worktreePath;
        if (!wtPath || !existsSync(join(wtPath, '.git'))) {
          entries.delete(entry.launchId);
          return null;
        }
      }

      entry.expiresAtMs = now + ttlMs;
      return { ...entry.response, launchId: entry.launchId, reused: true };
    },

    claim(criteria = {}) {
      if (!criteria || typeof criteria !== 'object' || Array.isArray(criteria)) {
        throw new TypeError('CRITICAL: criteria must be a non-null plain object.');
      }
      const now = nowFn();
      pruneExpired(now);

      if (typeof criteria.launchId === 'string' && criteria.launchId.trim()) {
        const byId = entries.get(criteria.launchId.trim());
        if (byId && !byId.inFlight) {
          byId.inFlight = true;
          return { ...byId };
        }
        return null;
      }

      if (typeof criteria.message === 'string' && criteria.message.trim()) {
        const trimmedMsg = criteria.message.trim();
        const trimmedTitle = typeof criteria.title === 'string' ? criteria.title.trim() : '';
        const exactFp = buildLaunchFingerprint(trimmedTitle, trimmedMsg);
        const candidates = [...entries.values()].filter((e) => !e.inFlight);
        for (let i = candidates.length - 1; i >= 0; i -= 1) {
          if (candidates[i].fingerprint === exactFp) {
            candidates[i].inFlight = true;
            return { ...candidates[i] };
          }
        }
        if (!trimmedTitle) {
          for (let i = candidates.length - 1; i >= 0; i -= 1) {
            if (candidates[i].response?.prompt?.trim() === trimmedMsg) {
              candidates[i].inFlight = true;
              return { ...candidates[i] };
            }
          }
        }
      }

      return null;
    },

    complete(launchId) {
      if (typeof launchId !== 'string' || !launchId.trim()) {
        throw new TypeError('CRITICAL: launchId must be a non-empty string.');
      }
      return entries.delete(launchId.trim());
    },

    restore(launchId) {
      if (typeof launchId !== 'string' || !launchId.trim()) {
        throw new TypeError('CRITICAL: launchId must be a non-empty string.');
      }
      const entry = entries.get(launchId.trim());
      if (!entry) return false;
      entry.inFlight = false;
      entry.expiresAtMs = nowFn() + ttlMs;
      return true;
    },

    evict(launchId) {
      if (typeof launchId !== 'string' || !launchId.trim()) {
        throw new TypeError('CRITICAL: launchId must be a non-empty string.');
      }
      return entries.delete(launchId.trim());
    },

    size() {
      pruneExpired(nowFn());
      return entries.size;
    },

    clear() {
      entries.clear();
    }
  };
}

/**
 * Dispatches merge-conflict resolution instructions to an existing worker conversation,
 * enforces single-shot loop protection when `onlyIfAutoTriggerable` is true, and records
 * `resolvingMergeConflict: true` on `.solony/sessions/<conversationId>.json`.
 * @param {string} canonicalRoot
 * @param {string} conversationId
 * @param {{
 *   errorMessage?: string,
 *   baseBranch?: string,
 *   source?: 'manual' | 'auto_wrapup' | 'auto_merge',
 *   onlyIfAutoTriggerable?: boolean,
 *   sendMessageAsyncFn?: Function,
 *   execFileFn?: Function,
 *   nowMs?: number
 * }} [options={}]
 * @returns {Promise<{ dispatched: boolean, reason?: string, prompt?: string, session: object }>}
 */
export async function dispatchMergeConflictResolutionAsync(canonicalRoot, conversationId, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  if (options.sendMessageAsyncFn !== undefined && typeof options.sendMessageAsyncFn !== 'function') {
    throw new TypeError('CRITICAL: options.sendMessageAsyncFn must be a function when provided.');
  }
  if (options.execFileFn !== undefined && typeof options.execFileFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFileFn must be a function when provided.');
  }
  if (options.onlyIfAutoTriggerable !== undefined && typeof options.onlyIfAutoTriggerable !== 'boolean') {
    throw new TypeError('CRITICAL: options.onlyIfAutoTriggerable must be a boolean when provided.');
  }

  const root = normalizePath(canonicalRoot.trim());
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  const convId = conversationId.trim();
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  const source = options.source || 'manual';
  const errorMessage = (typeof options.errorMessage === 'string' && options.errorMessage.trim())
    ? options.errorMessage.trim()
    : `Merge conflict with ${baseBranch} branch.`;

  const sessFile = join(root, '.solony', 'sessions', `${convId}.json`);
  const sessionData = existsSync(sessFile)
    ? (readJsonSafe(sessFile, null) || { conversationId: convId })
    : { conversationId: convId };

  if (isSessionResolvingMergeConflict(sessionData)) {
    return { dispatched: false, reason: 'ALREADY_RESOLVING', session: sessionData };
  }
  if (options.onlyIfAutoTriggerable === true && !canAutoTriggerMergeConflictResolution(sessionData, { baseBranch })) {
    return { dispatched: false, reason: 'AUTO_TRIGGER_GUARD', session: sessionData };
  }

  const prompt = buildConflictResolutionPrompt(sessionData, errorMessage, {
    baseBranch,
    canonicalRoot: root
  });
  const sendFn = options.sendMessageAsyncFn || executeAgentApiSendMessageAsync;
  await sendFn({
    conversationId: convId,
    message: prompt,
    canonicalRoot: root,
    lastEvent: source === 'manual' ? 'Merge Conflict Resolution Requested' : 'Auto Merge Conflict Resolution Requested',
    ...(options.execFileFn ? { execFileFn: options.execFileFn } : {})
  });

  const updatedSession = markSessionResolvingMergeConflict(root, convId, {
    source,
    baseBranch,
    errorMessage,
    ...(options.nowMs !== undefined ? { nowMs: options.nowMs } : {})
  });
  invalidateSessionGitStateCache({ conversationId: convId, workspaceRoot: root });
  return { dispatched: true, prompt, session: updatedSession };
}
