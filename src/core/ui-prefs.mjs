import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import {
  DEFAULT_ISSUE_GROUP_BY,
  DEFAULT_ISSUE_ORDER_BY,
  VALID_ISSUE_GROUP_BY,
  VALID_ISSUE_ORDER_BY
} from './github-issues.mjs';
import { DEFAULT_SORT_MODE, VALID_SORT_MODES } from './card-ordering.mjs';

export const UI_PREFS_SCHEMA_VERSION = 1;
export const VALID_ACTIVE_TABS = new Set(['issues', 'workers']);
export const DEFAULT_ACTIVE_TAB = 'issues';
export const VALID_ISSUES_SORT_MODES = new Set(['default', 'wave']);
export const DEFAULT_ISSUES_SORT_MODE = 'default';
const VALID_WORKERS_SORT_MODES_SET = new Set(VALID_SORT_MODES);
const VALID_ISSUE_GROUP_BY_SET = new Set(VALID_ISSUE_GROUP_BY);
const VALID_ISSUE_ORDER_BY_SET = new Set(VALID_ISSUE_ORDER_BY);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeStringArray(value, { lowercase = false } = {}) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    seen.add(lowercase ? trimmed.toLowerCase() : trimmed);
  }
  const out = Array.from(seen);
  if (lowercase) out.sort();
  return out;
}

function normalizeIssuesGroupOrder(raw) {
  const defaults = {
    groupBy: DEFAULT_ISSUE_GROUP_BY,
    orderBy: DEFAULT_ISSUE_ORDER_BY
  };
  if (!isPlainObject(raw)) return defaults;
  const groupBy = typeof raw.groupBy === 'string' && VALID_ISSUE_GROUP_BY_SET.has(raw.groupBy.trim().toLowerCase())
    ? raw.groupBy.trim().toLowerCase()
    : DEFAULT_ISSUE_GROUP_BY;
  const orderBy = typeof raw.orderBy === 'string' && VALID_ISSUE_ORDER_BY_SET.has(raw.orderBy.trim().toLowerCase())
    ? raw.orderBy.trim().toLowerCase()
    : DEFAULT_ISSUE_ORDER_BY;
  return { groupBy, orderBy };
}

function normalizeIssuesSectionState(raw) {
  const defaults = { openExpanded: true, completedExpanded: false };
  if (!isPlainObject(raw)) return defaults;
  return {
    openExpanded: typeof raw.openExpanded === 'boolean' ? raw.openExpanded : true,
    completedExpanded: typeof raw.completedExpanded === 'boolean' ? raw.completedExpanded : false
  };
}

function normalizeIssuesViewState(raw) {
  const defaults = { viewId: 'all', query: '' };
  if (!isPlainObject(raw)) return defaults;
  const viewId = typeof raw.viewId === 'string' && raw.viewId.trim() ? raw.viewId.trim() : 'all';
  const query = typeof raw.query === 'string' ? raw.query.trim() : '';
  return { viewId, query };
}

function normalizeWorkspacePrefs(raw, fallbackGlobal = null) {
  const base = fallbackGlobal || {};
  const src = isPlainObject(raw) ? raw : {};
  const out = {};

  const activeTab = typeof src.activeTab === 'string' && VALID_ACTIVE_TABS.has(src.activeTab.trim())
    ? src.activeTab.trim()
    : (typeof base.activeTab === 'string' && VALID_ACTIVE_TABS.has(base.activeTab) ? base.activeTab : DEFAULT_ACTIVE_TAB);
  if (src.activeTab !== undefined || fallbackGlobal) out.activeTab = activeTab;

  const workersSortMode = typeof src.workersSortMode === 'string' && VALID_WORKERS_SORT_MODES_SET.has(src.workersSortMode.trim())
    ? src.workersSortMode.trim()
    : (typeof base.workersSortMode === 'string' && VALID_WORKERS_SORT_MODES_SET.has(base.workersSortMode) ? base.workersSortMode : DEFAULT_SORT_MODE);
  if (src.workersSortMode !== undefined || fallbackGlobal) out.workersSortMode = workersSortMode;

  const issuesSortMode = typeof src.issuesSortMode === 'string' && VALID_ISSUES_SORT_MODES.has(src.issuesSortMode.trim())
    ? src.issuesSortMode.trim()
    : (typeof base.issuesSortMode === 'string' && VALID_ISSUES_SORT_MODES.has(base.issuesSortMode) ? base.issuesSortMode : DEFAULT_ISSUES_SORT_MODE);
  if (src.issuesSortMode !== undefined || fallbackGlobal) out.issuesSortMode = issuesSortMode;

  if (src.issuesGroupOrder !== undefined) {
    out.issuesGroupOrder = normalizeIssuesGroupOrder(src.issuesGroupOrder);
  } else if (fallbackGlobal) {
    out.issuesGroupOrder = normalizeIssuesGroupOrder(base.issuesGroupOrder);
  }

  if (src.issuesSectionState !== undefined) {
    out.issuesSectionState = normalizeIssuesSectionState(src.issuesSectionState);
  } else if (fallbackGlobal) {
    out.issuesSectionState = normalizeIssuesSectionState(base.issuesSectionState);
  }

  if (src.issuesViewState !== undefined) {
    out.issuesViewState = normalizeIssuesViewState(src.issuesViewState);
  } else if (fallbackGlobal) {
    out.issuesViewState = normalizeIssuesViewState(base.issuesViewState);
  }

  if (src.collapsedIssueBundles !== undefined) {
    out.collapsedIssueBundles = normalizeStringArray(src.collapsedIssueBundles, { lowercase: true });
  } else if (fallbackGlobal) {
    out.collapsedIssueBundles = normalizeStringArray(base.collapsedIssueBundles, { lowercase: true });
  }

  return out;
}

/**
 * Returns a fresh default UI preferences object.
 * @returns {object}
 */
export function createDefaultUiPrefs() {
  return {
    version: UI_PREFS_SCHEMA_VERSION,
    global: {
      activeTab: DEFAULT_ACTIVE_TAB,
      scratchExpanded: false,
      hideIdleWorkspaces: false,
      workersSortMode: DEFAULT_SORT_MODE,
      issuesSortMode: DEFAULT_ISSUES_SORT_MODE,
      issuesGroupOrder: {
        groupBy: DEFAULT_ISSUE_GROUP_BY,
        orderBy: DEFAULT_ISSUE_ORDER_BY
      },
      issuesSectionState: {
        openExpanded: true,
        completedExpanded: false
      },
      issuesViewState: {
        viewId: 'all',
        query: ''
      },
      collapsedIssueBundles: [],
      collapsedWorkspaceIds: [],
      expandedIdleWorkspaceIds: [],
      minimizedCardIds: []
    },
    workspaces: {}
  };
}

/**
 * Resolves the on-disk path for Solony UI preferences (`~/.gemini/antigravity/plugin_data/solony/ui-prefs.json`).
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {string}
 */
export function resolveUiPrefsFilePath(options = {}) {
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const opts = options || {};
  if (opts.filePath !== undefined) {
    if (typeof opts.filePath !== 'string' || !opts.filePath.trim()) {
      throw new TypeError('CRITICAL: options.filePath must be a non-empty string when provided.');
    }
    return opts.filePath.trim();
  }
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  if (typeof env.SOLONY_UI_PREFS_PATH === 'string' && env.SOLONY_UI_PREFS_PATH.trim()) {
    return env.SOLONY_UI_PREFS_PATH.trim();
  }
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'solony', 'ui-prefs.json');
}

/**
 * Normalizes a raw parsed UI preferences payload into a validated schema object.
 * @param {unknown} raw
 * @returns {object}
 */
export function normalizeUiPrefsPayload(raw) {
  const defaults = createDefaultUiPrefs();
  if (!isPlainObject(raw)) return defaults;

  const rawGlobal = isPlainObject(raw.global) ? raw.global : {};
  const globalPrefs = {
    activeTab: typeof rawGlobal.activeTab === 'string' && VALID_ACTIVE_TABS.has(rawGlobal.activeTab.trim())
      ? rawGlobal.activeTab.trim()
      : defaults.global.activeTab,
    scratchExpanded: typeof rawGlobal.scratchExpanded === 'boolean'
      ? rawGlobal.scratchExpanded
      : defaults.global.scratchExpanded,
    hideIdleWorkspaces: typeof rawGlobal.hideIdleWorkspaces === 'boolean'
      ? rawGlobal.hideIdleWorkspaces
      : defaults.global.hideIdleWorkspaces,
    workersSortMode: typeof rawGlobal.workersSortMode === 'string' && VALID_WORKERS_SORT_MODES_SET.has(rawGlobal.workersSortMode.trim())
      ? rawGlobal.workersSortMode.trim()
      : defaults.global.workersSortMode,
    issuesSortMode: typeof rawGlobal.issuesSortMode === 'string' && VALID_ISSUES_SORT_MODES.has(rawGlobal.issuesSortMode.trim())
      ? rawGlobal.issuesSortMode.trim()
      : defaults.global.issuesSortMode,
    issuesGroupOrder: normalizeIssuesGroupOrder(rawGlobal.issuesGroupOrder),
    issuesSectionState: normalizeIssuesSectionState(rawGlobal.issuesSectionState),
    issuesViewState: normalizeIssuesViewState(rawGlobal.issuesViewState),
    collapsedIssueBundles: normalizeStringArray(rawGlobal.collapsedIssueBundles, { lowercase: true }),
    collapsedWorkspaceIds: normalizeStringArray(rawGlobal.collapsedWorkspaceIds),
    expandedIdleWorkspaceIds: normalizeStringArray(rawGlobal.expandedIdleWorkspaceIds),
    minimizedCardIds: normalizeStringArray(rawGlobal.minimizedCardIds)
  };

  const workspaces = {};
  if (isPlainObject(raw.workspaces)) {
    for (const [wsId, wsRaw] of Object.entries(raw.workspaces)) {
      const cleanId = typeof wsId === 'string' ? wsId.trim() : '';
      if (!cleanId || !isPlainObject(wsRaw)) continue;
      const normalizedWs = normalizeWorkspacePrefs(wsRaw, null);
      if (Object.keys(normalizedWs).length > 0) {
        workspaces[cleanId] = normalizedWs;
      }
    }
  }

  return {
    version: UI_PREFS_SCHEMA_VERSION,
    global: globalPrefs,
    workspaces
  };
}

/**
 * Reads persisted UI preferences from disk, returning normalized defaults if missing or corrupt.
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {object}
 */
export function readUiPrefs(options = {}) {
  const filePath = resolveUiPrefsFilePath(options);
  const raw = readJsonSafe(filePath, null);
  return normalizeUiPrefsPayload(raw);
}

/**
 * Merges a validated UI preferences patch onto the persisted preferences file atomically.
 * @param {{ global?: object, workspaceId?: string|null, workspace?: object }} patch
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {object}
 */
export function updateUiPrefs(patch, options = {}) {
  if (!isPlainObject(patch)) {
    throw new TypeError('CRITICAL: patch must be a non-null plain object.');
  }
  if (patch.global !== undefined && !isPlainObject(patch.global)) {
    throw new TypeError('CRITICAL: patch.global must be a non-null plain object when provided.');
  }
  if (patch.workspace !== undefined && !isPlainObject(patch.workspace)) {
    throw new TypeError('CRITICAL: patch.workspace must be a non-null plain object when provided.');
  }
  if (patch.workspaceId !== undefined && patch.workspaceId !== null && typeof patch.workspaceId !== 'string') {
    throw new TypeError('CRITICAL: patch.workspaceId must be a string, null, or undefined.');
  }

  const trimmedWsId = typeof patch.workspaceId === 'string' ? patch.workspaceId.trim() : '';
  if (patch.workspace !== undefined && !trimmedWsId) {
    throw new TypeError('CRITICAL: patch.workspaceId must be a non-empty string when patch.workspace is provided.');
  }

  const filePath = resolveUiPrefsFilePath(options);
  const current = readUiPrefs({ filePath });

  const nextGlobal = patch.global
    ? { ...current.global, ...patch.global }
    : current.global;

  const nextWorkspaces = { ...current.workspaces };
  if (trimmedWsId && patch.workspace) {
    const existingWs = isPlainObject(nextWorkspaces[trimmedWsId]) ? nextWorkspaces[trimmedWsId] : {};
    nextWorkspaces[trimmedWsId] = { ...existingWs, ...patch.workspace };
  }

  const normalized = normalizeUiPrefsPayload({
    version: UI_PREFS_SCHEMA_VERSION,
    global: nextGlobal,
    workspaces: nextWorkspaces
  });

  writeJsonAtomic(filePath, normalized);
  return normalized;
}

/**
 * Resolves effective preferences for a specific workspace by overlaying workspace-scoped values
 * onto global defaults.
 * @param {object} prefs
 * @param {string|null} [workspaceId=null]
 * @returns {object}
 */
export function resolveEffectiveUiPrefs(prefs, workspaceId = null) {
  if (!isPlainObject(prefs)) {
    throw new TypeError('CRITICAL: prefs must be a non-null plain object.');
  }
  if (workspaceId !== null && workspaceId !== undefined && typeof workspaceId !== 'string') {
    throw new TypeError('CRITICAL: workspaceId must be a string, null, or undefined.');
  }
  const normalized = normalizeUiPrefsPayload(prefs);
  const trimmedWsId = typeof workspaceId === 'string' ? workspaceId.trim() : '';
  const wsOverrides = trimmedWsId && isPlainObject(normalized.workspaces[trimmedWsId])
    ? normalized.workspaces[trimmedWsId]
    : {};
  return {
    ...normalized.global,
    ...normalizeWorkspacePrefs(wsOverrides, normalized.global)
  };
}
