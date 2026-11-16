import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { TOOLS } from './tool-schemas.mjs';
import {
  attachSessionIssues,
  detachSessionIssues,
  getSessionRecord,
  setSessionProgress,
  updateSessionFields
} from '../core/session-mutations.mjs';

/**
 * Solony MCP service: dependency-free stdio JSON-RPC 2.0 server (newline-delimited) that exposes
 * validated session, issue, and progress mutations so agents never edit `.solony/` files directly.
 */

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = Object.freeze({ name: 'solony-mcp', version: '0.2.0' });

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

/**
 * @typedef {Object} ToolContext
 * @property {string|null} [annotationsDir] - Override for the `.pbtxt` annotations dir (tests).
 * @property {number} [nowMs] - Clock override for progress timestamps (tests).
 */

/**
 * Picks the session-facing projection returned to agents.
 * @param {Record<string, unknown>} session
 * @returns {Record<string, unknown>}
 */
function summarizeSession(session) {
  const keys = ['conversationId', 'tier', 'title', 'annotationTitle', 'roadmapItemId', 'clusterId', 'issue', 'issues', 'issuesExplicit', 'status', 'progress', 'worktreePath', 'git', 'updatedAt'];
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const k of keys) {
    if (session[k] !== undefined) out[k] = session[k];
  }
  return out;
}

/**
 * Strips a known MCP client prefix (`mcp_solony_`, `solony_` server alias) down to the canonical tool name.
 * @param {string} name
 * @returns {string}
 */
function normalizeToolName(name) {
  const stripped = name.trim().replace(/^mcp_/, '').replace(/^solony_(solony_)/, '$1');
  return TOOL_NAMES.has(stripped) ? stripped : name.trim();
}

/**
 * Validates and executes a Solony MCP tool call.
 * @param {string} name - Tool name (e.g. `solony_attach_issue`).
 * @param {Record<string, unknown>} args - Tool arguments.
 * @param {ToolContext} [context={}] - Test overrides.
 * @returns {Record<string, unknown>} JSON-serializable result.
 */
export function executeToolCall(name, args, context = {}) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new TypeError('CRITICAL: Tool name must be a non-empty string.');
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new TypeError('CRITICAL: Tool arguments must be a plain object.');
  }
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    throw new TypeError('CRITICAL: context must be a plain object.');
  }
  const tool = normalizeToolName(name);
  const schema = TOOLS.find((t) => t.name === tool);
  if (!schema) {
    throw new Error(`CRITICAL: Unknown tool '${name}'.`);
  }
  const allowedKeys = new Set(Object.keys(schema.inputSchema.properties));
  const unknownKeys = Object.keys(args).filter((k) => !allowedKeys.has(k));
  if (unknownKeys.length > 0) {
    throw new TypeError(`CRITICAL: Unsupported argument(s) for ${tool}: ${unknownKeys.join(', ')}.`);
  }
  const missing = schema.inputSchema.required.filter((k) => args[k] === undefined);
  if (missing.length > 0) {
    throw new TypeError(`CRITICAL: Missing required argument(s) for ${tool}: ${missing.join(', ')}.`);
  }

  const { workspacePath, conversationId } = args;
  const mutationOptions = context.annotationsDir !== undefined ? { annotationsDir: context.annotationsDir } : {};

  switch (tool) {
    case 'solony_get_session': {
      const record = getSessionRecord(workspacePath, conversationId);
      return { canonicalRoot: record.canonicalRoot, sessionFile: record.sessionFile, session: summarizeSession(record.session) };
    }
    case 'solony_attach_issue':
      return { session: summarizeSession(attachSessionIssues(workspacePath, conversationId, args.issues, mutationOptions)) };
    case 'solony_detach_issue':
      return { session: summarizeSession(detachSessionIssues(workspacePath, conversationId, args.issues, mutationOptions)) };
    case 'solony_update_session': {
      const patch = {};
      for (const k of ['title', 'roadmapItemId', 'tier']) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      return { session: summarizeSession(updateSessionFields(workspacePath, conversationId, patch, mutationOptions)) };
    }
    case 'solony_set_progress': {
      const options = context.nowMs !== undefined ? { nowMs: context.nowMs } : {};
      const session = setSessionProgress(workspacePath, conversationId, { percent: args.percent, status: args.status, reason: args.reason }, options);
      return { session: summarizeSession(session) };
    }
    default:
      throw new Error(`CRITICAL: Tool '${tool}' has no handler.`);
  }
}

/**
 * Handles a single JSON-RPC 2.0 message and returns the response (or null for notifications).
 * @param {unknown} msg - Parsed JSON-RPC message.
 * @param {ToolContext} [context={}]
 * @returns {Record<string, unknown>|null}
 */
export function handleMessage(msg, context = {}) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request: payload must be a JSON object.' } };
  }
  const { id, method, params } = /** @type {{ id?: unknown, method?: unknown, params?: Record<string, unknown> }} */ (msg);
  const isNotification = id === undefined;

  if (typeof method !== 'string') {
    return isNotification ? null : { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request: method must be a string.' } };
  }
  if (method.startsWith('notifications/')) return null;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO }
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const name = params && typeof params === 'object' ? params.name : undefined;
    const args = params && typeof params === 'object' && params.arguments !== undefined ? params.arguments : {};
    try {
      const result = executeToolCall(/** @type {string} */ (name), /** @type {Record<string, unknown>} */ (args), context);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] } };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: message }], isError: true } };
    }
  }
  return isNotification ? null : { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

/**
 * Starts the newline-delimited stdio transport.
 * @param {NodeJS.ReadableStream} input
 * @param {NodeJS.WritableStream} output
 * @returns {readline.Interface}
 */
export function startStdioServer(input, output) {
  if (!input || typeof input.on !== 'function') {
    throw new TypeError('CRITICAL: input must be a readable stream.');
  }
  if (!output || typeof output.write !== 'function') {
    throw new TypeError('CRITICAL: output must be a writable stream.');
  }
  const rl = readline.createInterface({ input, terminal: false });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let response;
    try {
      response = handleMessage(JSON.parse(trimmed));
    } catch (err) {
      response = { jsonrpc: '2.0', id: null, error: { code: -32700, message: `Parse error: ${err instanceof Error ? err.message : String(err)}` } };
    }
    if (response) output.write(`${JSON.stringify(response)}\n`);
  });
  return rl;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer(process.stdin, process.stdout);
}
