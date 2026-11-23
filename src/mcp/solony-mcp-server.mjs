import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { TOOLS } from './tool-schemas.mjs';
import { getWorkspaceConfig, updateWorkspaceConfig } from '../core/initializers.mjs';
import {
  attachSessionIssues,
  detachSessionIssues,
  getSessionRecord,
  setSessionProgress,
  updateSessionFields
} from '../core/session-mutations.mjs';
import {
  addRoadmapItem,
  getWorkspaceRoadmap,
  linkRoadmapIssues,
  setRoadmapItemModel,
  setRoadmapItemStatus,
  setRoadmapItemWave
} from '../core/roadmap-mutations.mjs';
import { getAvailableModelsCatalog } from '../core/model-catalog.mjs';
import {
  closeWorkspaceIssue,
  createWorkspaceIssue,
  listWorkspaceIssues,
  reopenWorkspaceIssue,
  updateWorkspaceIssue
} from '../core/issue-mutations.mjs';

/**
 * Solony MCP service: dependency-free stdio JSON-RPC 2.0 server (newline-delimited) that exposes
 * validated session, roadmap, and GitHub issue mutations so agents never edit `.solony/` files directly.
 */

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = Object.freeze({ name: 'solony-mcp', version: '0.2.0' });

const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

/**
 * @typedef {Object} ToolContext
 * @property {string|null} [annotationsDir] - Override for the `.pbtxt` annotations dir (tests).
 * @property {number} [nowMs] - Clock override for progress timestamps (tests).
 * @property {Function} [execFn] - Override for `child_process.execFileSync` in GitHub issue tools (tests).
 */

/**
 * Picks the workspace-config projection returned to agents (omits the roadmap array, which is read via solony_get_roadmap).
 * @param {Record<string, unknown>} workspace
 * @returns {Record<string, unknown>}
 */
function summarizeWorkspaceConfig(workspace) {
  return {
    workspaceId: workspace.workspaceId,
    name: workspace.name,
    description: workspace.description ?? '',
    enabled: workspace.enabled !== false,
    linear: workspace.linear ?? null
  };
}

/**
 * Picks the session-facing projection returned to agents.
 * @param {Record<string, unknown>} session
 * @returns {Record<string, unknown>}
 */
function summarizeSession(session) {
  const keys = ['conversationId', 'tier', 'title', 'annotationTitle', 'roadmapItemId', 'issue', 'issues', 'issuesExplicit', 'status', 'progress', 'worktreePath', 'git', 'updatedAt'];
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
  if (context.execFn !== undefined && typeof context.execFn !== 'function') {
    throw new TypeError('CRITICAL: context.execFn must be a function.');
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

  const workspacePath = /** @type {string} */ (args.workspacePath);
  const conversationId = /** @type {string} */ (args.conversationId);
  const mutationOptions = context.annotationsDir !== undefined ? { annotationsDir: context.annotationsDir } : {};

  switch (tool) {
    case 'solony_get_workspace_config': {
      const record = getWorkspaceConfig(workspacePath);
      return { canonicalRoot: record.canonicalRoot, workspace: summarizeWorkspaceConfig(record.workspace) };
    }
    case 'solony_update_workspace_config': {
      const patch = {};
      for (const k of ['name', 'description', 'enabled', 'linear']) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      const record = updateWorkspaceConfig(workspacePath, patch);
      return { canonicalRoot: record.canonicalRoot, workspace: summarizeWorkspaceConfig(record.workspace) };
    }
    case 'solony_get_session': {
      const record = getSessionRecord(workspacePath, conversationId);
      return { canonicalRoot: record.canonicalRoot, sessionFile: record.sessionFile, session: summarizeSession(record.session) };
    }
    case 'solony_attach_issue':
      return { session: summarizeSession(attachSessionIssues(workspacePath, conversationId, /** @type {number|string|Array<number|string>} */ (args.issues), mutationOptions)) };
    case 'solony_detach_issue':
      return { session: summarizeSession(detachSessionIssues(workspacePath, conversationId, /** @type {number|string|Array<number|string>} */ (args.issues), mutationOptions)) };
    case 'solony_update_session': {
      const patch = {};
      for (const k of ['title', 'roadmapItemId', 'tier']) {
        if (args[k] !== undefined) patch[k] = args[k];
      }
      return { session: summarizeSession(updateSessionFields(workspacePath, conversationId, patch, mutationOptions)) };
    }
    case 'solony_set_progress': {
      const options = context.nowMs !== undefined ? { nowMs: context.nowMs } : {};
      const session = setSessionProgress(
        workspacePath,
        conversationId,
        /** @type {{ percent: number, status: 'IN_PROGRESS'|'WAITING_FOR_USER'|'BLOCKED'|'COMPLETED', reason: string }} */ ({
          percent: args.percent,
          status: args.status,
          reason: args.reason
        }),
        options
      );
      return { session: summarizeSession(session) };
    }
    case 'solony_get_roadmap': {
      const rmOpts = {};
      for (const k of ['status', 'wave', 'sortBy']) {
        if (args[k] !== undefined) rmOpts[k] = args[k];
      }
      return getWorkspaceRoadmap(workspacePath, rmOpts);
    }
    case 'solony_set_roadmap_status':
      return setRoadmapItemStatus(workspacePath, {
        id: /** @type {string} */ (args.id),
        status: /** @type {'PLANNED'|'IN_PROGRESS'|'SHIPPED'} */ (args.status),
        ...(args.cascadeSubTasks !== undefined ? { cascadeSubTasks: /** @type {boolean} */ (args.cascadeSubTasks) } : {})
      });
    case 'solony_add_roadmap_item': {
      const addParams = /** @type {{ title: string, id?: string|null, parentId?: string|null, status?: 'PLANNED'|'IN_PROGRESS'|'SHIPPED', issues?: number|string|Array<number|string>|null, wave?: string|number|null, recommendedModel?: string|null, targetDate?: string|null, timeframe?: string|null }} */ ({
        title: /** @type {string} */ (args.title)
      });
      for (const k of ['id', 'parentId', 'status', 'issues', 'wave', 'recommendedModel', 'targetDate', 'timeframe']) {
        if (args[k] !== undefined) addParams[k] = args[k];
      }
      const modelOpts = Array.isArray(context.availableModels) ? { availableModels: context.availableModels } : {};
      return addRoadmapItem(workspacePath, addParams, modelOpts);
    }
    case 'solony_set_roadmap_wave':
      return setRoadmapItemWave(workspacePath, {
        id: /** @type {string} */ (args.id),
        wave: /** @type {string|number|null} */ (args.wave)
      });
    case 'solony_set_roadmap_model': {
      const modelOpts = Array.isArray(context.availableModels) ? { availableModels: context.availableModels } : {};
      return setRoadmapItemModel(
        workspacePath,
        {
          id: /** @type {string} */ (args.id),
          recommendedModel: /** @type {string|null} */ (args.recommendedModel)
        },
        modelOpts
      );
    }
    case 'solony_get_available_models': {
      if (args.workspacePath !== undefined && (typeof args.workspacePath !== 'string' || !args.workspacePath.trim())) {
        throw new TypeError('CRITICAL: workspacePath must be a non-empty string when provided.');
      }
      return getAvailableModelsCatalog({
        ...(args.refresh !== undefined ? { refresh: /** @type {boolean} */ (args.refresh) } : {}),
        ...(context.binaryPath !== undefined ? { binaryPath: context.binaryPath } : {}),
        ...(context.brainDir !== undefined ? { brainDir: context.brainDir } : {})
      });
    }
    case 'solony_link_roadmap_issue':
      return linkRoadmapIssues(workspacePath, {
        id: /** @type {string} */ (args.id),
        issues: /** @type {number|string|Array<number|string>} */ (args.issues),
        ...(args.action !== undefined ? { action: /** @type {'add'|'remove'} */ (args.action) } : {})
      });
    case 'solony_list_issues': {
      const listOpts = {};
      for (const k of ['state', 'type', 'wave', 'bundle', 'priority', 'sortBy', 'forceRefresh']) {
        if (args[k] !== undefined) listOpts[k] = args[k];
      }
      if (context.execFn) listOpts.execFn = context.execFn;
      return listWorkspaceIssues(workspacePath, listOpts);
    }
    case 'solony_create_issue': {
      const createParams = {
        title: /** @type {string} */ (args.title),
        modelTag: /** @type {string} */ (args.modelTag),
        ...(args.body !== undefined ? { body: /** @type {string|null} */ (args.body) } : {}),
        ...(args.wave !== undefined ? { wave: /** @type {number|string|null} */ (args.wave) } : {}),
        ...(args.bundle !== undefined ? { bundle: /** @type {string|null} */ (args.bundle) } : {}),
        ...(args.priority !== undefined ? { priority: /** @type {string|null} */ (args.priority) } : {}),
        ...(args.labels !== undefined ? { labels: /** @type {string|string[]|null} */ (args.labels) } : {}),
        ...(Array.isArray(context.availableModels) ? { availableModels: context.availableModels } : {}),
        ...(context.execFn ? { execFn: context.execFn } : {})
      };
      return createWorkspaceIssue(workspacePath, createParams);
    }
    case 'solony_update_issue': {
      const updateParams = {
        issueNumber: /** @type {number|string} */ (args.issueNumber),
        ...(args.title !== undefined ? { title: /** @type {string|null} */ (args.title) } : {}),
        ...(args.body !== undefined ? { body: /** @type {string|null} */ (args.body) } : {}),
        ...(args.modelTag !== undefined ? { modelTag: /** @type {string|null} */ (args.modelTag) } : {}),
        ...(args.wave !== undefined ? { wave: /** @type {number|string|null} */ (args.wave) } : {}),
        ...(args.bundle !== undefined ? { bundle: /** @type {string|null} */ (args.bundle) } : {}),
        ...(args.priority !== undefined ? { priority: /** @type {string|null} */ (args.priority) } : {}),
        ...(args.addLabels !== undefined ? { addLabels: /** @type {string|string[]|null} */ (args.addLabels) } : {}),
        ...(args.removeLabels !== undefined ? { removeLabels: /** @type {string|string[]|null} */ (args.removeLabels) } : {}),
        ...(Array.isArray(context.availableModels) ? { availableModels: context.availableModels } : {}),
        ...(context.execFn ? { execFn: context.execFn } : {})
      };
      return updateWorkspaceIssue(workspacePath, updateParams);
    }
    case 'solony_close_issue':
      return closeWorkspaceIssue(workspacePath, {
        issueNumber: /** @type {number|string} */ (args.issueNumber),
        ...(args.comment !== undefined ? { comment: /** @type {string|null} */ (args.comment) } : {}),
        ...(context.execFn ? { execFn: context.execFn } : {})
      });
    case 'solony_reopen_issue':
      return reopenWorkspaceIssue(workspacePath, {
        issueNumber: /** @type {number|string} */ (args.issueNumber),
        ...(args.comment !== undefined ? { comment: /** @type {string|null} */ (args.comment) } : {}),
        ...(context.execFn ? { execFn: context.execFn } : {})
      });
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
