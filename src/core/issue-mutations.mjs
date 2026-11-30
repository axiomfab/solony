import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { ensureGitExclude } from './git-resolver.mjs';
import {
  ISSUE_BUNDLE_SLUG_RE,
  ISSUE_PRIORITY_RE,
  ISSUE_PRIORITY_VALUES,
  ISSUE_WAVE_INT_RE,
  WAVE_VALUE_REGEX,
  categorizeIssue,
  clearGitHubIssuesCache,
  fetchGitHubIssues,
  getRepoRemoteInfo,
  normalizeSessionIssues,
  sortIssuesByWave,
  summarizeIssueBundles
} from './github-issues.mjs';
import { getWorkspaceConfig } from './initializers.mjs';
import {
  buildCanonicalModelTags,
  discoverAvailableModels,
  resolveModelIdForTag
} from './model-catalog.mjs';

/**
 * Validated GitHub Issue reads and close/reopen mutations backing the Solony MCP service.
 * Every state mutation runs `gh issue <close|reopen>` and immediately updates `.solony/issues.json`
 * so the Solony UI and issue caches reflect changes without waiting for the 60s TTL.
 */

/** Allowed issue state filter values for `listWorkspaceIssues`. */
export const ISSUE_FILTER_STATES = Object.freeze(['OPEN', 'CLOSED', 'ALL']);

/** Allowed issue category filter values for `listWorkspaceIssues`. */
export const ISSUE_TYPES = Object.freeze(['bug', 'feature', 'task']);

/** Allowed issue sort modes for `listWorkspaceIssues`. */
export const ISSUE_SORT_VALUES = Object.freeze(['default', 'wave']);

/**
 * Validates that `obj` is a non-null plain object.
 * @param {unknown} obj
 * @param {string} label
 * @returns {Record<string, unknown>}
 */
function requirePlainObject(obj, label) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new TypeError(`CRITICAL: ${label} must be a non-null plain object.`);
  }
  return /** @type {Record<string, unknown>} */ (obj);
}

/**
 * Parses and validates a single positive GitHub issue number (`56`, `"#56"`, `"GH-56"`).
 * @param {unknown} raw
 * @returns {number}
 */
function parseSingleIssueNumber(raw) {
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new TypeError('CRITICAL: issueNumber must be a positive integer or "#N" string.');
  }
  const normalized = normalizeSessionIssues(raw);
  if (normalized.length !== 1) {
    throw new TypeError(`CRITICAL: issueNumber must reference exactly one positive issue number, received '${raw}'.`);
  }
  return Number.parseInt(normalized[0].slice(1), 10);
}

/**
 * Reads normalized existing issues from `<canonicalRoot>/.solony/issues.json`.
 * @param {string} canonicalRoot
 * @returns {Array<Record<string, unknown>>}
 */
function readExistingLocalIssues(canonicalRoot) {
  const localFile = join(canonicalRoot, '.solony', 'issues.json');
  if (!existsSync(localFile)) return [];
  const raw = readJsonSafe(localFile, null);
  if (!Array.isArray(raw)) return [];
  const entries = [];
  for (const item of raw) {
    try {
      entries.push(categorizeIssue(item));
    } catch { /* skip malformed entry */ }
  }
  return entries;
}

/**
 * Atomically writes `.solony/issues.json` and ensures `.git/info/exclude` ignores it.
 * @param {string} canonicalRoot
 * @param {Array<Record<string, unknown>>} issues
 * @returns {void}
 */
function persistIssuesSnapshot(canonicalRoot, issues) {
  ensureGitExclude(canonicalRoot);
  writeJsonAtomic(join(canonicalRoot, '.solony', 'issues.json'), issues);
}

/**
 * Validates and normalizes filter/sort options for workspace issue listing.
 * @param {object} [options={}]
 * @returns {{ filterState: string, filterType: string|null, filterWave: string|null, filterBundle: string|null, filterPriority: string|null, sortBy: 'default'|'wave', opts: object }}
 */
export function parseIssueListOptions(options = {}) {
  const opts = requirePlainObject(options, 'options');
  let filterState = 'ALL';
  if (opts.state !== undefined) {
    if (typeof opts.state !== 'string') {
      throw new TypeError(`CRITICAL: options.state must be one of ${ISSUE_FILTER_STATES.join(', ')}.`);
    }
    const candidate = opts.state.trim().toUpperCase();
    if (!ISSUE_FILTER_STATES.includes(candidate)) {
      throw new TypeError(`CRITICAL: options.state must be one of ${ISSUE_FILTER_STATES.join(', ')}.`);
    }
    filterState = candidate;
  }

  let filterType = null;
  if (opts.type !== undefined) {
    if (typeof opts.type !== 'string') {
      throw new TypeError(`CRITICAL: options.type must be one of ${ISSUE_TYPES.join(', ')}.`);
    }
    const candidate = opts.type.trim().toLowerCase();
    if (!ISSUE_TYPES.includes(candidate)) {
      throw new TypeError(`CRITICAL: options.type must be one of ${ISSUE_TYPES.join(', ')}.`);
    }
    filterType = candidate;
  }

  let filterWave = null;
  if (opts.wave !== undefined) {
    if (typeof opts.wave === 'number') {
      if (!Number.isInteger(opts.wave) || opts.wave <= 0) {
        throw new TypeError('CRITICAL: options.wave must be a positive integer or valid wave string when provided.');
      }
      filterWave = String(opts.wave);
    } else if (typeof opts.wave === 'string') {
      let candidate = opts.wave.trim();
      const bracketMatch = candidate.match(/^\[\s*wave:\s*([^\]]*?)\s*\]$/i);
      if (bracketMatch) candidate = bracketMatch[1].trim();
      else if (/^wave:\s*/i.test(candidate)) candidate = candidate.replace(/^wave:\s*/i, '').trim();
      if (!candidate || !WAVE_VALUE_REGEX.test(candidate)) {
        throw new TypeError(`CRITICAL: options.wave '${opts.wave}' has invalid wave syntax.`);
      }
      filterWave = candidate;
    } else {
      throw new TypeError('CRITICAL: options.wave must be a positive integer or valid wave string when provided.');
    }
  }

  let filterBundle = null;
  if (opts.bundle !== undefined) {
    filterBundle = validateIssueBundle(opts.bundle).bundle;
  }

  let filterPriority = null;
  if (opts.priority !== undefined) {
    filterPriority = validateIssuePriority(opts.priority).priority;
  }

  let sortBy = 'default';
  if (opts.sortBy !== undefined) {
    if (typeof opts.sortBy !== 'string') {
      throw new TypeError(`CRITICAL: options.sortBy must be one of ${ISSUE_SORT_VALUES.join(', ')}.`);
    }
    const candidate = opts.sortBy.trim().toLowerCase();
    if (!ISSUE_SORT_VALUES.includes(candidate)) {
      throw new TypeError(`CRITICAL: options.sortBy must be one of ${ISSUE_SORT_VALUES.join(', ')}.`);
    }
    sortBy = /** @type {'default'|'wave'} */ (candidate);
  }

  if (opts.forceRefresh !== undefined && typeof opts.forceRefresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.forceRefresh must be a boolean when provided.');
  }
  if (opts.execFn !== undefined && typeof opts.execFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFn must be a function when provided.');
  }

  return { filterState, filterType, filterWave, filterBundle, filterPriority, sortBy, opts };
}

/**
 * Applies validated issue filters, wave sorting, and bundle summaries to a normalized issue array.
 * @param {string} canonicalRoot
 * @param {Array<Record<string, unknown>>} allIssues
 * @param {{ filterState: string, filterType: string|null, filterWave: string|null, filterBundle: string|null, filterPriority: string|null, sortBy: 'default'|'wave' }} parsed
 */
export function filterAndSummarizeWorkspaceIssues(canonicalRoot, allIssues, parsed) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!Array.isArray(allIssues)) {
    throw new TypeError('CRITICAL: allIssues must be an Array.');
  }
  const { filterState, filterType, filterWave, filterBundle, filterPriority, sortBy } = parsed;
  const counts = {
    total: allIssues.length,
    open: allIssues.filter((i) => i.state === 'OPEN').length,
    closed: allIssues.filter((i) => i.state === 'CLOSED').length,
    bugs: allIssues.filter((i) => i.type === 'bug').length,
    features: allIssues.filter((i) => i.type === 'feature').length,
    tasks: allIssues.filter((i) => i.type === 'task').length
  };

  let filtered = filterState === 'ALL'
    ? allIssues
    : allIssues.filter((i) => i.state === filterState);
  if (filterType) {
    filtered = filtered.filter((i) => i.type === filterType);
  }
  if (filterWave) {
    filtered = filtered.filter((i) => String(i.wave || '') === filterWave);
  }
  if (filterBundle) {
    filtered = filtered.filter((i) => i.bundle === filterBundle);
  }
  if (filterPriority) {
    filtered = filtered.filter((i) => i.priority === filterPriority);
  }
  if (sortBy === 'wave') {
    filtered = sortIssuesByWave(filtered);
  }

  const bundles = summarizeIssueBundles(filtered);
  return { canonicalRoot, counts, bundles, issues: filtered };
}

/**
 * Lists GitHub issues for the workspace via Solony's GitHub integration, optionally filtering
 * by state (`OPEN` | `CLOSED` | `ALL`), type (`bug` | `feature` | `task`), `wave`, or `bundle`,
 * and optionally sorting naturally by execution wave (`sortBy: "wave"`).
 * @param {string} workspacePath
 * @param {{ state?: 'OPEN'|'CLOSED'|'ALL', type?: 'bug'|'feature'|'task', wave?: number|string, bundle?: string, sortBy?: 'default'|'wave', forceRefresh?: boolean, execFn?: Function }} [options={}]
 * @returns {{ canonicalRoot: string, counts: { total: number, open: number, closed: number, bugs: number, features: number, tasks: number }, bundles: Array<Record<string, unknown>>, issues: Array<Record<string, unknown>> }}
 */
export function listWorkspaceIssues(workspacePath, options = {}) {
  const parsed = parseIssueListOptions(options);
  const { opts } = parsed;

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const fetchOpts = {
    forceRefresh: Boolean(opts.forceRefresh),
    ...(opts.execFn ? { execFn: /** @type {Function} */ (opts.execFn) } : {})
  };
  const allIssues = fetchGitHubIssues(canonicalRoot, fetchOpts);
  if (opts.forceRefresh === true) {
    persistIssuesSnapshot(canonicalRoot, allIssues);
  }

  return filterAndSummarizeWorkspaceIssues(canonicalRoot, allIssues, parsed);
}

const ISSUE_MODEL_LABEL_COLOR = '5319e7';
const ISSUE_WAVE_LABEL_COLOR = '0e8a16';
const ISSUE_BUNDLE_LABEL_COLOR = 'fbca04';
const ISSUE_PRIORITY_LABEL_RE = /^(?:priority:\s*)?(P[0-4])$/i;
const ISSUE_PRIORITY_LABEL_META = Object.freeze({
  P0: Object.freeze({ color: 'b60205', description: 'Priority 0 — Critical / Blocker (security, data loss, outage)' }),
  P1: Object.freeze({ color: 'd93f0b', description: 'Priority 1 — High (breaking core UX or major regression)' }),
  P2: Object.freeze({ color: 'fbca04', description: 'Priority 2 — Medium (default priority)' }),
  P3: Object.freeze({ color: '1d76db', description: 'Priority 3 — Low (minor polish / nice-to-have)' }),
  P4: Object.freeze({ color: 'cfd3d7', description: 'Priority 4 — Backlog / Deferred' })
});
const ISSUE_MODEL_TAG_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;

/**
 * Extracts a concise single-line error message from a failed `gh` CLI invocation.
 * @param {unknown} err
 * @returns {string}
 */
function extractGhErrorDetail(err) {
  const rawDetail = (err && typeof err === 'object' && ('stderr' in err || 'stdout' in err || 'message' in err))
    ? (/** @type {{ stderr?: unknown, stdout?: unknown, message?: unknown }} */ (err).stderr
      || /** @type {{ stdout?: unknown }} */ (err).stdout
      || /** @type {{ message?: unknown }} */ (err).message)
    : err;
  return String(rawDetail || 'gh command failed').trim().split(/\r?\n/)[0];
}

/**
 * Executes a `gh` CLI command synchronously in `canonicalRoot`.
 * @param {Function} exec
 * @param {string} canonicalRoot
 * @param {string[]} ghArgs
 * @param {string} [stdinText]
 * @returns {string}
 */
function runGhCommand(exec, canonicalRoot, ghArgs, stdinText) {
  const opts = {
    cwd: canonicalRoot,
    encoding: 'utf8',
    timeout: 8000,
    stdio: stdinText !== undefined ? ['pipe', 'pipe', 'pipe'] : ['ignore', 'pipe', 'pipe'],
    ...(stdinText !== undefined ? { input: stdinText } : {})
  };
  return String(exec('gh', ghArgs, opts) || '');
}

/**
 * Resolves GitHub `{ owner, repo, webUrl }` remote metadata when available, or `null` when absent.
 * @param {string} canonicalRoot
 * @param {object|null|undefined} overrideRemote
 * @returns {{ owner: string, repo: string, webUrl?: string }|null}
 */
function resolveOptionalGitHubRemote(canonicalRoot, overrideRemote) {
  if (overrideRemote && typeof overrideRemote === 'object' && overrideRemote.owner && overrideRemote.repo) {
    return /** @type {{ owner: string, repo: string, webUrl?: string }} */ (overrideRemote);
  }
  try {
    const info = getRepoRemoteInfo(canonicalRoot);
    return (info && info.owner && info.repo) ? info : null;
  } catch {
    return null;
  }
}

/**
 * Parses a GitHub REST single-issue response payload into a `categorizeIssue`-compatible patch.
 * @param {string} rawOut
 * @returns {{ number?: number, title?: string, state?: 'OPEN'|'CLOSED', labels?: string[], url?: string }|null}
 */
function parseRestSingleIssueResponse(rawOut) {
  if (typeof rawOut !== 'string' || !rawOut.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(rawOut);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const labels = Array.isArray(parsed.labels)
    ? parsed.labels.map((l) => (typeof l === 'string' ? l.trim() : (l && typeof l.name === 'string' ? l.name.trim() : ''))).filter(Boolean)
    : undefined;
  const rawState = typeof parsed.state === 'string' ? parsed.state.trim().toUpperCase() : '';
  const state = (rawState === 'CLOSED' || rawState === 'OPEN') ? /** @type {'OPEN'|'CLOSED'} */ (rawState) : undefined;
  return {
    ...(Number.isInteger(parsed.number) && parsed.number > 0 ? { number: parsed.number } : {}),
    ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
    ...(state ? { state } : {}),
    ...(labels !== undefined ? { labels } : {}),
    ...(typeof parsed.html_url === 'string' && parsed.html_url.trim()
      ? { url: parsed.html_url.trim() }
      : (typeof parsed.url === 'string' && /^https?:\/\/github\.com\//.test(parsed.url.trim()) ? { url: parsed.url.trim() } : {}))
  };
}

/**
 * Validates and normalizes a `modelTag` (e.g. `"hydrogen"`, `"model:carbon"`, `"gemini-4-neon-medium"`)
 * against the discovered Antigravity model catalog.
 * @param {unknown} rawTag
 * @param {Array<{ id: string, label?: string }>} [availableModels]
 * @returns {{ tag: string, labelName: string, resolvedModelId: string }}
 */
export function validateIssueModelTag(rawTag, availableModels) {
  if (typeof rawTag !== 'string' || !rawTag.trim() || /[\r\n]/.test(rawTag)) {
    throw new TypeError('CRITICAL: modelTag must be a non-empty single-line string.');
  }
  let candidate = rawTag.trim();
  const bracketMatch = candidate.match(/^\[\s*model:\s*([^\]]*?)\s*\]$/i);
  if (bracketMatch) {
    candidate = bracketMatch[1].trim();
  } else if (/^model:\s*/i.test(candidate)) {
    candidate = candidate.replace(/^model:\s*/i, '').trim();
  }
  const cleanTag = candidate.toLowerCase();
  if (!cleanTag || !ISSUE_MODEL_TAG_RE.test(cleanTag)) {
    throw new TypeError(`CRITICAL: modelTag '${rawTag}' has invalid syntax.`);
  }
  if (cleanTag === 'default') {
    throw new TypeError('CRITICAL: modelTag must specify a concrete model tag or id, not "default".');
  }
  const models = Array.isArray(availableModels) ? availableModels : discoverAvailableModels().models;
  const resolvedModelId = resolveModelIdForTag(cleanTag, models);
  if (!resolvedModelId) {
    const canonical = buildCanonicalModelTags(models);
    const primaryTags = Object.keys(canonical).filter((k) => !k.includes('-') || k.startsWith('orchestrator') || k === 'gpt-oss');
    throw new Error(`CRITICAL: Unknown modelTag '${rawTag}'. Call solony_get_available_models or use a canonical tag (${primaryTags.join(', ')}) or valid model id.`);
  }
  return {
    tag: cleanTag,
    labelName: `model:${cleanTag}`,
    resolvedModelId
  };
}

/**
 * Validates and normalizes an execution `wave:<INTEGER>` value (`1`, `2`, `"wave:3"`, `"[wave:4]"`).
 * @param {unknown} rawWave
 * @returns {{ wave: string, waveNumber: number, labelName: string }}
 */
export function validateIssueWave(rawWave) {
  let clean = '';
  if (typeof rawWave === 'number') {
    if (!Number.isInteger(rawWave) || rawWave <= 0) {
      throw new TypeError(`CRITICAL: wave must be a positive integer (e.g. 1, 2), received ${rawWave}.`);
    }
    clean = String(rawWave);
  } else if (typeof rawWave === 'string') {
    if (!rawWave.trim() || /[\r\n]/.test(rawWave)) {
      throw new TypeError('CRITICAL: wave must be a positive integer or single-line "wave:<INTEGER>" string.');
    }
    let candidate = rawWave.trim();
    const bracketMatch = candidate.match(/^\[\s*wave:\s*([^\]]*?)\s*\]$/i);
    if (bracketMatch) candidate = bracketMatch[1].trim();
    else if (/^wave:\s*/i.test(candidate)) candidate = candidate.replace(/^wave:\s*/i, '').trim();
    if (!ISSUE_WAVE_INT_RE.test(candidate)) {
      throw new TypeError(`CRITICAL: wave '${rawWave}' must be a positive integer (wave:<INTEGER>, e.g. 1, 2).`);
    }
    clean = candidate;
  } else {
    throw new TypeError('CRITICAL: wave must be a positive integer or "wave:<INTEGER>" string.');
  }
  const waveNumber = Number.parseInt(clean, 10);
  return {
    wave: clean,
    waveNumber,
    labelName: `wave:${clean}`
  };
}

/**
 * Validates and normalizes an issue `bundle:<slug>` identifier (`"when-ui"`, `"bundle:when-ui"`, `"[bundle:when-ui]"`).
 * @param {unknown} rawBundle
 * @returns {{ bundle: string, labelName: string }}
 */
export function validateIssueBundle(rawBundle) {
  if (typeof rawBundle !== 'string' || !rawBundle.trim() || /[\r\n]/.test(rawBundle)) {
    throw new TypeError('CRITICAL: bundle must be a non-empty single-line string.');
  }
  let candidate = rawBundle.trim();
  const bracketMatch = candidate.match(/^\[\s*bundle:\s*([^\]]*?)\s*\]$/i);
  if (bracketMatch) candidate = bracketMatch[1].trim();
  else if (/^bundle:\s*/i.test(candidate)) candidate = candidate.replace(/^bundle:\s*/i, '').trim();
  const cleanBundle = candidate.toLowerCase();
  if (!cleanBundle || !ISSUE_BUNDLE_SLUG_RE.test(cleanBundle)) {
    throw new TypeError(`CRITICAL: bundle '${rawBundle}' has invalid slug syntax. Expected lowercase alphanumeric slug (e.g. 'when-ui').`);
  }
  return {
    bundle: cleanBundle,
    labelName: `bundle:${cleanBundle}`
  };
}

/**
 * Validates and normalizes an issue priority level (`"P0"`..`"P4"`, `"p2"`, `"priority:P1"`, `"[P0]"`).
 * @param {unknown} rawPriority
 * @returns {{ priority: 'P0'|'P1'|'P2'|'P3'|'P4', labelName: 'P0'|'P1'|'P2'|'P3'|'P4' }}
 */
export function validateIssuePriority(rawPriority) {
  if (typeof rawPriority !== 'string' || !rawPriority.trim() || /[\r\n]/.test(rawPriority)) {
    throw new TypeError(`CRITICAL: priority must be one of ${ISSUE_PRIORITY_VALUES.join(', ')}.`);
  }
  let candidate = rawPriority.trim();
  const bracketMatch = candidate.match(/^\[\s*([^\]]*?)\s*\]$/);
  if (bracketMatch) candidate = bracketMatch[1].trim();
  const prefixMatch = candidate.match(/^priority:\s*(.+)$/i);
  if (prefixMatch) candidate = prefixMatch[1].trim();
  if (!ISSUE_PRIORITY_RE.test(candidate)) {
    throw new TypeError(`CRITICAL: priority '${rawPriority}' must be one of ${ISSUE_PRIORITY_VALUES.join(', ')}.`);
  }
  const cleanPriority = /** @type {'P0'|'P1'|'P2'|'P3'|'P4'} */ (candidate.toUpperCase());
  return {
    priority: cleanPriority,
    labelName: cleanPriority
  };
}

/**
 * Normalizes a label list (`string | string[] | null | undefined`) into unique trimmed label names.
 * @param {unknown} rawLabels
 * @param {string} fieldName
 * @returns {string[]}
 */
function normalizeLabelList(rawLabels, fieldName) {
  if (rawLabels === undefined || rawLabels === null) return [];
  let entries;
  if (typeof rawLabels === 'string') {
    entries = rawLabels.split(',').map((s) => s.trim()).filter(Boolean);
  } else if (Array.isArray(rawLabels)) {
    entries = rawLabels.map((item, idx) => {
      if (typeof item !== 'string' || /[\r\n]/.test(item)) {
        throw new TypeError(`CRITICAL: ${fieldName}[${idx}] must be a single-line string.`);
      }
      return item.trim();
    }).filter(Boolean);
  } else {
    throw new TypeError(`CRITICAL: ${fieldName} must be a string or an array of strings.`);
  }
  return Array.from(new Set(entries));
}

/**
 * Ensures `labelName` (e.g. `model:hydrogen`) exists in the GitHub repository, creating it if missing.
 * Ignores "already exists" responses from `gh label create`.
 * @param {string} canonicalRoot
 * @param {string} labelName
 * @param {string} resolvedModelId
 * @param {Function} exec
 * @returns {void}
 */
function ensureGitHubLabelExists(canonicalRoot, labelName, color, description, exec) {
  try {
    runGhCommand(exec, canonicalRoot, [
      'label',
      'create',
      labelName,
      '--color',
      color,
      '--description',
      description
    ]);
  } catch (err) {
    const detail = extractGhErrorDetail(err);
    if (/already exists/i.test(detail)) {
      return;
    }
    throw new Error(`CRITICAL: Failed to ensure GitHub label '${labelName}': ${detail}`);
  }
}

function ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec) {
  const tag = labelName.replace(/^model:/i, '');
  const description = `Solony execution model recommendation: ${tag} (${resolvedModelId})`;
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_MODEL_LABEL_COLOR, description, exec);
}

function ensureGitHubWaveLabel(canonicalRoot, labelName, waveValue, exec) {
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_WAVE_LABEL_COLOR, `Solony execution wave ${waveValue}`, exec);
}

function ensureGitHubBundleLabel(canonicalRoot, labelName, bundleSlug, exec) {
  ensureGitHubLabelExists(canonicalRoot, labelName, ISSUE_BUNDLE_LABEL_COLOR, `Solony issue bundle: ${bundleSlug}`, exec);
}

function ensureGitHubPriorityLabel(canonicalRoot, priorityLabel, exec) {
  const meta = ISSUE_PRIORITY_LABEL_META[priorityLabel] || ISSUE_PRIORITY_LABEL_META.P2;
  ensureGitHubLabelExists(canonicalRoot, priorityLabel, meta.color, meta.description, exec);
}

/**
 * Refreshes `.solony/issues.json` by merging local issues with either a REST mutation response
 * (`skipRemoteRefresh: true`, avoiding an extra GraphQL list query) or `fetchGitHubIssues(..., { forceRefresh: true })`,
 * applies `fallbackPatch` (compensating for read-replica lag), persists atomically, and clears cache.
 * @param {string} canonicalRoot
 * @param {number} issueNumber
 * @param {{ title?: string, state?: 'OPEN'|'CLOSED', labels?: string[], url?: string }} fallbackPatch
 * @param {Function} [execFn]
 * @param {{ skipRemoteRefresh?: boolean }} [options={}]
 * @returns {Record<string, unknown>}
 */
function refreshAndMergeIssueSnapshot(canonicalRoot, issueNumber, fallbackPatch, execFn, options = {}) {
  const existingLocal = readExistingLocalIssues(canonicalRoot);
  const fetched = options.skipRemoteRefresh
    ? []
    : fetchGitHubIssues(canonicalRoot, {
        forceRefresh: true,
        ...(execFn ? { execFn } : {})
      });

  const mergedMap = new Map();
  for (const item of existingLocal) mergedMap.set(item.number, item);
  for (const item of fetched) mergedMap.set(item.number, item);

  const existingEntry = mergedMap.get(issueNumber);
  if (existingEntry) {
    const nextRaw = {
      ...existingEntry,
      ...(fallbackPatch.title !== undefined ? { title: fallbackPatch.title } : {}),
      ...(fallbackPatch.state !== undefined ? { state: fallbackPatch.state } : {}),
      ...(fallbackPatch.labels !== undefined
        ? {
            labels: fallbackPatch.labels,
            recommendedModel: undefined,
            wave: undefined,
            executionMode: undefined,
            bundle: undefined,
            priority: undefined
          }
        : {}),
      ...(fallbackPatch.url ? { url: fallbackPatch.url } : {})
    };
    mergedMap.set(issueNumber, categorizeIssue(nextRaw));
  } else {
    let remoteInfo = null;
    try {
      remoteInfo = getRepoRemoteInfo(canonicalRoot);
    } catch { /* optional remote */ }
    const fallbackUrl = fallbackPatch.url || (remoteInfo ? `${remoteInfo.webUrl}/issues/${issueNumber}` : '');
    mergedMap.set(issueNumber, categorizeIssue({
      number: issueNumber,
      title: fallbackPatch.title || `#${issueNumber}`,
      state: fallbackPatch.state || 'OPEN',
      url: fallbackUrl,
      labels: fallbackPatch.labels || []
    }));
  }

  const refreshedList = Array.from(mergedMap.values()).sort((a, b) => a.number - b.number);
  persistIssuesSnapshot(canonicalRoot, refreshedList);
  clearGitHubIssuesCache();
  return /** @type {Record<string, unknown>} */ (mergedMap.get(issueNumber));
}

/**
 * Executes a REST `PATCH` (when GitHub remote is known, consuming 0 GraphQL points) or
 * `gh issue <close|reopen>` fallback and immediately updates `.solony/issues.json` and cache.
 * Fails fast without mutating `.solony/issues.json` if the `gh` CLI invocation fails.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, remoteInfo?: object|null, execFn?: Function }} params
 * @param {'CLOSED'|'OPEN'} targetState
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
function mutateWorkspaceIssueState(workspacePath, params, targetState) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleIssueNumber(input.issueNumber);

  if (input.comment !== undefined && input.comment !== null && typeof input.comment !== 'string') {
    throw new TypeError('CRITICAL: params.comment must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const subcmd = targetState === 'CLOSED' ? 'close' : 'reopen';
  const cleanComment = typeof input.comment === 'string' ? input.comment.trim() : '';
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);

  let restPatch = null;
  if (remoteInfo) {
    try {
      if (cleanComment) {
        runGhCommand(exec, canonicalRoot, [
          'api',
          '-X',
          'POST',
          `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}/comments`,
          '-f',
          `body=${cleanComment}`
        ]);
      }
      const raw = runGhCommand(exec, canonicalRoot, [
        'api',
        '-X',
        'PATCH',
        `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`,
        '-f',
        `state=${targetState === 'CLOSED' ? 'closed' : 'open'}`
      ]);
      restPatch = parseRestSingleIssueResponse(raw);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
    }
  } else {
    const ghArgs = ['issue', subcmd, String(issueNumber)];
    if (cleanComment) {
      ghArgs.push('--comment', cleanComment);
    }
    try {
      runGhCommand(exec, canonicalRoot, ghArgs);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to ${subcmd} GitHub issue #${issueNumber}: ${detail}`);
    }
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      ...(restPatch || {}),
      state: targetState
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );
  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    comment: cleanComment
  };
}

/**
 * Creates a new GitHub issue via `gh issue create`, always validating and attaching a `model:<tag>`
 * label (plus optional `wave:<INTEGER>` and `bundle:<slug>` labels, auto-creating missing labels
 * in GitHub) and refreshing `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ title: string, body?: string|null, modelTag: string, wave?: number|string|null, bundle?: string|null, labels?: string|string[]|null, availableModels?: Array<{ id: string, label?: string }>, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, modelLabel: string, resolvedModelId: string, waveLabel?: string, bundleLabel?: string }}
 */
export function createWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
    throw new TypeError('CRITICAL: params.title must be a non-empty single-line string.');
  }
  const title = input.title.trim();
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }

  const { labelName, resolvedModelId } = validateIssueModelTag(input.modelTag, input.availableModels);
  const waveInfo = (input.wave !== undefined && input.wave !== null) ? validateIssueWave(input.wave) : null;
  const bundleInfo = (input.bundle !== undefined && input.bundle !== null) ? validateIssueBundle(input.bundle) : null;
  let priorityInfo = (input.priority !== undefined && input.priority !== null) ? validateIssuePriority(input.priority) : null;

  const extraLabels = [];
  for (const lbl of normalizeLabelList(input.labels, 'params.labels')) {
    if (/^model:/i.test(lbl)) continue;
    if (waveInfo && /^wave:/i.test(lbl)) continue;
    if (bundleInfo && /^bundle:/i.test(lbl)) continue;
    const prioMatch = lbl.match(ISSUE_PRIORITY_LABEL_RE);
    if (prioMatch) {
      if (!priorityInfo) {
        priorityInfo = validateIssuePriority(prioMatch[1]);
      }
      continue;
    }
    extraLabels.push(lbl);
  }
  const allLabels = [
    ...extraLabels,
    labelName,
    ...(waveInfo ? [waveInfo.labelName] : []),
    ...(bundleInfo ? [bundleInfo.labelName] : []),
    ...(priorityInfo ? [priorityInfo.labelName] : [])
  ];
  const body = typeof input.body === 'string' ? input.body : '';

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);

  ensureGitHubModelLabel(canonicalRoot, labelName, resolvedModelId, exec);
  if (waveInfo) {
    ensureGitHubWaveLabel(canonicalRoot, waveInfo.labelName, waveInfo.wave, exec);
  }
  if (bundleInfo) {
    ensureGitHubBundleLabel(canonicalRoot, bundleInfo.labelName, bundleInfo.bundle, exec);
  }
  if (priorityInfo) {
    ensureGitHubPriorityLabel(canonicalRoot, priorityInfo.labelName, exec);
  }

  let issueNumber;
  let createdUrl = '';
  let restCreated = null;

  if (remoteInfo) {
    const payload = JSON.stringify({ title, body, labels: allLabels });
    let stdout = '';
    try {
      stdout = runGhCommand(
        exec,
        canonicalRoot,
        ['api', '-X', 'POST', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues`, '--input', '-'],
        payload
      );
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to create GitHub issue: ${detail}`);
    }
    restCreated = parseRestSingleIssueResponse(stdout);
    if (restCreated && restCreated.number) {
      issueNumber = restCreated.number;
      createdUrl = restCreated.url || '';
    } else {
      const numMatch = stdout.match(/\/issues\/(\d+)\b/) || stdout.match(/^\s*#?(\d+)\s*$/m);
      if (!numMatch) {
        throw new Error(`CRITICAL: Unable to parse created issue number from gh output: '${stdout.trim()}'.`);
      }
      issueNumber = Number.parseInt(numMatch[1], 10);
      const urlMatch = stdout.match(/https?:\/\/\S+\/issues\/\d+/);
      createdUrl = urlMatch ? urlMatch[0] : '';
    }
  } else {
    const ghArgs = ['issue', 'create', '--title', title, '--body', body];
    for (const lbl of allLabels) {
      ghArgs.push('--label', lbl);
    }

    let stdout = '';
    try {
      stdout = runGhCommand(exec, canonicalRoot, ghArgs);
    } catch (err) {
      const detail = extractGhErrorDetail(err);
      throw new Error(`CRITICAL: Failed to create GitHub issue: ${detail}`);
    }

    const numMatch = stdout.match(/\/issues\/(\d+)\b/) || stdout.match(/^\s*#?(\d+)\s*$/m);
    if (!numMatch) {
      throw new Error(`CRITICAL: Unable to parse created issue number from gh output: '${stdout.trim()}'.`);
    }
    issueNumber = Number.parseInt(numMatch[1], 10);
    const urlMatch = stdout.match(/https?:\/\/\S+\/issues\/\d+/);
    createdUrl = urlMatch ? urlMatch[0] : '';
  }

  const createdIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      title: (restCreated && restCreated.title) || title,
      state: 'OPEN',
      labels: (restCreated && restCreated.labels) || allLabels,
      ...(createdUrl ? { url: createdUrl } : {})
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: createdIssue,
    modelLabel: labelName,
    resolvedModelId,
    ...(waveInfo ? { waveLabel: waveInfo.labelName } : {}),
    ...(bundleInfo ? { bundleLabel: bundleInfo.labelName } : {}),
    ...(priorityInfo ? { priorityLabel: priorityInfo.labelName } : {})
  };
}

/**
 * Reads current labels for an issue via REST `GET` (when GitHub remote is known, consuming 0 GraphQL points)
 * or `gh issue view` fallback, falling back to `.solony/issues.json`.
 * @param {string} canonicalRoot
 * @param {number} issueNumber
 * @param {Function} exec
 * @param {{ owner: string, repo: string }|null} [remoteInfo=null]
 * @returns {{ title?: string, state?: 'OPEN'|'CLOSED', labels: string[] }}
 */
function readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec, remoteInfo = null) {
  try {
    const readArgs = (remoteInfo && remoteInfo.owner && remoteInfo.repo)
      ? ['api', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`]
      : ['issue', 'view', String(issueNumber), '--json', 'number,title,state,labels'];
    const raw = runGhCommand(exec, canonicalRoot, readArgs);
    if (raw.trim()) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const labels = Array.isArray(parsed.labels)
          ? parsed.labels.map((l) => (typeof l === 'string' ? l.trim() : (l && typeof l.name === 'string' ? l.name.trim() : ''))).filter(Boolean)
          : [];
        const normState = typeof parsed.state === 'string' ? parsed.state.trim().toUpperCase() : '';
        return {
          ...(typeof parsed.title === 'string' ? { title: parsed.title } : {}),
          ...(normState === 'CLOSED' || normState === 'OPEN' ? { state: /** @type {'OPEN'|'CLOSED'} */ (normState) } : {}),
          labels
        };
      }
    }
  } catch { /* fallback to local snapshot */ }
  const local = readExistingLocalIssues(canonicalRoot).find((i) => i.number === issueNumber);
  if (local) {
    return {
      ...(typeof local.title === 'string' ? { title: local.title } : {}),
      ...(local.state === 'CLOSED' || local.state === 'OPEN' ? { state: local.state } : {}),
      labels: Array.isArray(local.labels) ? local.labels.map(String) : []
    };
  }
  return { labels: [] };
}

/**
 * Updates an existing GitHub issue via `gh issue edit`, validating any new `modelTag`, `wave`, or `bundle`,
 * auto-creating missing directive labels in GitHub, and swapping/clearing old `model:*`, `wave:*`, and `bundle:*`
 * labels so at most one of each remains on the issue.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, title?: string|null, body?: string|null, modelTag?: string|null, wave?: number|string|null, bundle?: string|null, addLabels?: string|string[]|null, removeLabels?: string|string[]|null, availableModels?: Array<{ id: string, label?: string }>, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, modelLabel: string|null, removedModelLabels: string[], waveLabel: string|null, removedWaveLabels: string[], bundleLabel: string|null, removedBundleLabels: string[] }}
 */
export function updateWorkspaceIssue(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  const issueNumber = parseSingleIssueNumber(input.issueNumber);

  if (input.title !== undefined && input.title !== null) {
    if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
      throw new TypeError('CRITICAL: params.title must be a non-empty single-line string when provided.');
    }
  }
  if (input.body !== undefined && input.body !== null && typeof input.body !== 'string') {
    throw new TypeError('CRITICAL: params.body must be a string or null when provided.');
  }
  if (input.execFn !== undefined && typeof input.execFn !== 'function') {
    throw new TypeError('CRITICAL: params.execFn must be a function when provided.');
  }
  if (input.availableModels !== undefined && !Array.isArray(input.availableModels)) {
    throw new TypeError('CRITICAL: params.availableModels must be an Array when provided.');
  }

  const hasTitle = typeof input.title === 'string' && input.title.trim().length > 0;
  const hasBody = typeof input.body === 'string';
  const hasModelField = input.modelTag !== undefined;
  const hasWaveField = input.wave !== undefined;
  const hasBundleField = input.bundle !== undefined;
  const hasPriorityField = input.priority !== undefined;
  const rawExtraAddLabels = normalizeLabelList(input.addLabels, 'params.addLabels');
  const extraRemoveLabels = normalizeLabelList(input.removeLabels, 'params.removeLabels');

  if (rawExtraAddLabels.some((l) => /^model:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.modelTag instead of params.addLabels to set or change model:* labels.');
  }
  if (rawExtraAddLabels.some((l) => /^wave:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.wave instead of params.addLabels to set or change wave:* labels.');
  }
  if (rawExtraAddLabels.some((l) => /^bundle:/i.test(l))) {
    throw new TypeError('CRITICAL: Use params.bundle instead of params.addLabels to set or change bundle:* labels.');
  }
  if (hasPriorityField && rawExtraAddLabels.some((l) => ISSUE_PRIORITY_LABEL_RE.test(l))) {
    throw new TypeError('CRITICAL: Use params.priority instead of params.addLabels to set or change P0-P4 priority labels.');
  }

  let inferredPriorityInfo = null;
  const extraAddLabels = [];
  for (const lbl of rawExtraAddLabels) {
    const prioMatch = lbl.match(ISSUE_PRIORITY_LABEL_RE);
    if (prioMatch) {
      inferredPriorityInfo = validateIssuePriority(prioMatch[1]);
      continue;
    }
    extraAddLabels.push(lbl);
  }

  if (!hasTitle && !hasBody && !hasModelField && !hasWaveField && !hasBundleField && !hasPriorityField && !inferredPriorityInfo && extraAddLabels.length === 0 && extraRemoveLabels.length === 0) {
    throw new TypeError('CRITICAL: At least one field (title, body, modelTag, wave, bundle, priority, addLabels, removeLabels) must be provided.');
  }

  const targetModelInfo = (hasModelField && input.modelTag !== null)
    ? validateIssueModelTag(input.modelTag, input.availableModels)
    : null;
  const targetWaveInfo = (hasWaveField && input.wave !== null) ? validateIssueWave(input.wave) : null;
  const targetBundleInfo = (hasBundleField && input.bundle !== null) ? validateIssueBundle(input.bundle) : null;
  const managePriority = hasPriorityField || Boolean(inferredPriorityInfo);
  const targetPriorityInfo = hasPriorityField
    ? (input.priority !== null ? validateIssuePriority(input.priority) : null)
    : inferredPriorityInfo;

  const { canonicalRoot } = getWorkspaceConfig(workspacePath);
  const exec = /** @type {Function} */ (input.execFn || execFileSync);
  const remoteInfo = resolveOptionalGitHubRemote(canonicalRoot, input.remoteInfo);
  const currentSnapshot = readCurrentIssueSnapshot(canonicalRoot, issueNumber, exec, remoteInfo);

  /** @type {string[]} */
  const removedModelLabels = [];
  /** @type {string[]} */
  const removedWaveLabels = [];
  /** @type {string[]} */
  const removedBundleLabels = [];
  /** @type {string[]} */
  const removedPriorityLabels = [];
  const addSet = new Set(extraAddLabels);
  const removeSet = new Set(extraRemoveLabels);

  if (hasModelField) {
    if (targetModelInfo) {
      ensureGitHubModelLabel(canonicalRoot, targetModelInfo.labelName, targetModelInfo.resolvedModelId, exec);
    }
    for (const existingLabel of currentSnapshot.labels) {
      if (/^model:/i.test(existingLabel) && (!targetModelInfo || existingLabel.toLowerCase() !== targetModelInfo.labelName.toLowerCase())) {
        removedModelLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetModelInfo) {
      const alreadyHasTarget = currentSnapshot.labels.some(
        (l) => l.toLowerCase() === targetModelInfo.labelName.toLowerCase()
      );
      if (!alreadyHasTarget) {
        addSet.add(targetModelInfo.labelName);
      }
    }
  }

  if (hasWaveField) {
    if (targetWaveInfo) {
      ensureGitHubWaveLabel(canonicalRoot, targetWaveInfo.labelName, targetWaveInfo.wave, exec);
    }
    for (const existingLabel of currentSnapshot.labels) {
      if (/^wave:/i.test(existingLabel) && (!targetWaveInfo || existingLabel.toLowerCase() !== targetWaveInfo.labelName.toLowerCase())) {
        removedWaveLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetWaveInfo) {
      const alreadyHasWave = currentSnapshot.labels.some(
        (l) => l.toLowerCase() === targetWaveInfo.labelName.toLowerCase()
      );
      if (!alreadyHasWave) {
        addSet.add(targetWaveInfo.labelName);
      }
    }
  }

  if (hasBundleField) {
    if (targetBundleInfo) {
      ensureGitHubBundleLabel(canonicalRoot, targetBundleInfo.labelName, targetBundleInfo.bundle, exec);
    }
    for (const existingLabel of currentSnapshot.labels) {
      if (/^bundle:/i.test(existingLabel) && (!targetBundleInfo || existingLabel.toLowerCase() !== targetBundleInfo.labelName.toLowerCase())) {
        removedBundleLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetBundleInfo) {
      const alreadyHasBundle = currentSnapshot.labels.some(
        (l) => l.toLowerCase() === targetBundleInfo.labelName.toLowerCase()
      );
      if (!alreadyHasBundle) {
        addSet.add(targetBundleInfo.labelName);
      }
    }
  }

  if (managePriority) {
    if (targetPriorityInfo) {
      ensureGitHubPriorityLabel(canonicalRoot, targetPriorityInfo.labelName, exec);
    }
    for (const existingLabel of currentSnapshot.labels) {
      if (ISSUE_PRIORITY_LABEL_RE.test(existingLabel) && (!targetPriorityInfo || existingLabel.toLowerCase() !== targetPriorityInfo.labelName.toLowerCase())) {
        removedPriorityLabels.push(existingLabel);
        removeSet.add(existingLabel);
      }
    }
    if (targetPriorityInfo) {
      const alreadyHasPriority = currentSnapshot.labels.some(
        (l) => l.toLowerCase() === targetPriorityInfo.labelName.toLowerCase()
      );
      if (!alreadyHasPriority) {
        addSet.add(targetPriorityInfo.labelName);
      }
    }
  }

  const removeLower = new Set(Array.from(removeSet).map((l) => l.toLowerCase()));
  const nextLabels = currentSnapshot.labels.filter((l) => !removeLower.has(l.toLowerCase()));
  for (const lbl of addSet) {
    if (!nextLabels.some((existing) => existing.toLowerCase() === lbl.toLowerCase())) {
      nextLabels.push(lbl);
    }
  }

  let restUpdated = null;
  if (remoteInfo) {
    const patchBody = {};
    if (hasTitle) patchBody.title = /** @type {string} */ (input.title).trim();
    if (hasBody) patchBody.body = /** @type {string} */ (input.body);
    if (addSet.size > 0 || removeSet.size > 0) patchBody.labels = nextLabels;
    if (Object.keys(patchBody).length > 0) {
      try {
        const raw = runGhCommand(
          exec,
          canonicalRoot,
          ['api', '-X', 'PATCH', `repos/${remoteInfo.owner}/${remoteInfo.repo}/issues/${issueNumber}`, '--input', '-'],
          JSON.stringify(patchBody)
        );
        restUpdated = parseRestSingleIssueResponse(raw);
      } catch (err) {
        const detail = extractGhErrorDetail(err);
        throw new Error(`CRITICAL: Failed to update GitHub issue #${issueNumber}: ${detail}`);
      }
    }
  } else {
    const ghArgs = ['issue', 'edit', String(issueNumber)];
    if (hasTitle) ghArgs.push('--title', /** @type {string} */ (input.title).trim());
    if (hasBody) ghArgs.push('--body', /** @type {string} */ (input.body));
    for (const lbl of addSet) ghArgs.push('--add-label', lbl);
    for (const lbl of removeSet) ghArgs.push('--remove-label', lbl);

    if (ghArgs.length > 3) {
      try {
        runGhCommand(exec, canonicalRoot, ghArgs);
      } catch (err) {
        const detail = extractGhErrorDetail(err);
        throw new Error(`CRITICAL: Failed to update GitHub issue #${issueNumber}: ${detail}`);
      }
    }
  }

  const updatedIssue = refreshAndMergeIssueSnapshot(
    canonicalRoot,
    issueNumber,
    {
      ...(restUpdated || {}),
      ...(hasTitle ? { title: /** @type {string} */ (input.title).trim() } : {}),
      labels: nextLabels
    },
    /** @type {Function|undefined} */ (input.execFn),
    { skipRemoteRefresh: Boolean(remoteInfo) }
  );

  return {
    canonicalRoot,
    issuesFile: '.solony/issues.json',
    issue: updatedIssue,
    modelLabel: targetModelInfo
      ? targetModelInfo.labelName
      : (typeof updatedIssue.recommendedModel === 'string' && updatedIssue.recommendedModel ? `model:${updatedIssue.recommendedModel}` : null),
    removedModelLabels,
    waveLabel: targetWaveInfo
      ? targetWaveInfo.labelName
      : (typeof updatedIssue.wave === 'string' && updatedIssue.wave ? `wave:${updatedIssue.wave}` : null),
    removedWaveLabels,
    bundleLabel: targetBundleInfo
      ? targetBundleInfo.labelName
      : (typeof updatedIssue.bundle === 'string' && updatedIssue.bundle ? `bundle:${updatedIssue.bundle}` : null),
    removedBundleLabels,
    priorityLabel: targetPriorityInfo
      ? targetPriorityInfo.labelName
      : (typeof updatedIssue.priority === 'string' && updatedIssue.priority ? updatedIssue.priority : null),
    removedPriorityLabels
  };
}

/**
 * Closes a GitHub issue via `gh issue close <number>` (with optional `--comment`) and
 * immediately refreshes `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
export function closeWorkspaceIssue(workspacePath, params) {
  return mutateWorkspaceIssueState(workspacePath, params, 'CLOSED');
}

/**
 * Reopens a closed GitHub issue via `gh issue reopen <number>` (with optional `--comment`) and
 * immediately refreshes `.solony/issues.json`.
 * @param {string} workspacePath
 * @param {{ issueNumber: number|string, comment?: string|null, execFn?: Function }} params
 * @returns {{ canonicalRoot: string, issuesFile: string, issue: Record<string, unknown>, comment: string }}
 */
export function reopenWorkspaceIssue(workspacePath, params) {
  return mutateWorkspaceIssueState(workspacePath, params, 'OPEN');
}
