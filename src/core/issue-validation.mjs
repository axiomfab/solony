import {
  ISSUE_BUNDLE_SLUG_RE,
  ISSUE_PRIORITY_RE,
  ISSUE_PRIORITY_VALUES,
  ISSUE_WAVE_INT_RE,
  WAVE_VALUE_REGEX,
  sortIssuesByWave,
  summarizeIssueBundles
} from './github-issues.mjs';
import {
  buildCanonicalModelTags,
  discoverAvailableModels,
  resolveModelIdForTag
} from './model-catalog.mjs';

/** Allowed issue state filter values for workspace issue listing. */
export const ISSUE_FILTER_STATES = Object.freeze(['OPEN', 'CLOSED', 'ALL']);

/** Allowed issue category filter values for workspace issue listing. */
export const ISSUE_TYPES = Object.freeze(['bug', 'feature', 'task']);

/** Allowed issue sort modes for workspace issue listing. */
export const ISSUE_SORT_VALUES = Object.freeze(['default', 'wave']);

export const ISSUE_PRIORITY_LABEL_RE = /^(?:priority:\s*)?(P[0-4])$/i;
export const ISSUE_PRIORITY_LABEL_META = Object.freeze({
  P0: Object.freeze({ color: 'b60205', description: 'Priority 0 — Critical / Blocker (security, data loss, outage)' }),
  P1: Object.freeze({ color: 'd93f0b', description: 'Priority 1 — High (breaking core UX or major regression)' }),
  P2: Object.freeze({ color: 'fbca04', description: 'Priority 2 — Medium (default priority)' }),
  P3: Object.freeze({ color: '1d76db', description: 'Priority 3 — Low (minor polish / nice-to-have)' }),
  P4: Object.freeze({ color: 'cfd3d7', description: 'Priority 4 — Backlog / Deferred' })
});

const ISSUE_MODEL_TAG_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;

/**
 * Validates that `obj` is a non-null plain object.
 * @param {unknown} obj
 * @param {string} label
 * @returns {Record<string, unknown>}
 */
export function requirePlainObject(obj, label) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    throw new TypeError(`CRITICAL: ${label} must be a non-null plain object.`);
  }
  return /** @type {Record<string, unknown>} */ (obj);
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
export function normalizeLabelList(rawLabels, fieldName) {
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
