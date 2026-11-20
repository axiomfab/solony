import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { readJsonSafe, writeFileAtomic } from './fs-atomic.mjs';
import { normalizePath, resolveCanonicalRootFast } from './git-resolver.mjs';
import { extractIssueReferences, linkIssueToMilestone, normalizeSessionIssues } from './github-issues.mjs';
import { buildCanonicalModelTags, discoverAvailableModels, resolveModelIdForTag } from './model-catalog.mjs';
import {
  WAVE_VALUE_REGEX,
  extractInlineModelTag,
  extractInlineWaveTag,
  parseRoadmapMarkdown,
  resolveRoadmapFilePath,
  serializeRoadmapMarkdown,
  sortRoadmapItemsByWave,
  statusToMark,
  updateRoadmapMarkdownInPlace
} from './roadmap-markdown.mjs';

/**
 * Validated, non-destructive Roadmap reads and mutations backing the Solony MCP service.
 * All mutations write atomically via `fs-atomic.mjs` / `roadmap-markdown.mjs` so surrounding
 * markdown prose, custom headings, and parent-child rollups stay intact.
 */

/** Allowed roadmap item statuses. */
export const ROADMAP_STATUS_VALUES = Object.freeze(['PLANNED', 'IN_PROGRESS', 'SHIPPED']);

/** Allowed roadmap sort modes in `getWorkspaceRoadmap`. */
export const ROADMAP_SORT_VALUES = Object.freeze(['default', 'wave']);

const ROADMAP_ID_REGEX = /^R\d+(?:\.\d+)*$/;
const TOP_LEVEL_ID_REGEX = /^R\d+$/;
const SUBTASK_OR_TOP_ID_REGEX = /^R\d+(?:\.\d+)?$/;
const TARGET_DATE_REGEX = /^\d{4}-\d{2}(?:-\d{2})?$/;

/**
 * @typedef {Object} SolonyWorkspaceContext
 * @property {string} canonicalRoot
 * @property {Record<string, unknown>|null} workspaceConfig
 * @property {string} roadmapPath
 * @property {string} roadmapDisplayPath
 */

/**
 * Validates that `options` is a plain object (never null or an Array).
 * @param {unknown} options
 * @param {string} [label='options']
 * @returns {Record<string, unknown>}
 */
function requirePlainObject(options, label = 'options') {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError(`CRITICAL: ${label} must be a non-null plain object.`);
  }
  return /** @type {Record<string, unknown>} */ (options);
}

/**
 * Resolves the canonical Solony workspace root and active roadmap file path from any path
 * inside the repository or a linked `.solony/worktrees/<slug>` checkout.
 * @param {string} workspacePath
 * @returns {SolonyWorkspaceContext}
 */
export function resolveSolonyWorkspace(workspacePath) {
  if (typeof workspacePath !== 'string' || !workspacePath.trim()) {
    throw new TypeError('CRITICAL: workspacePath must be a non-empty string.');
  }
  const trimmed = workspacePath.trim();
  if (!existsSync(trimmed)) {
    throw new Error(`CRITICAL: workspacePath does not exist: '${trimmed}'.`);
  }

  const { canonicalRoot } = resolveCanonicalRootFast(trimmed);
  const root = normalizePath(canonicalRoot);
  if (!existsSync(join(root, '.solony'))) {
    throw new Error(`CRITICAL: Solony workspace is not initialized at '${root}' (missing .solony directory).`);
  }

  const workspaceFile = join(root, '.solony', 'workspace.json');
  const rawConfig = existsSync(workspaceFile) ? readJsonSafe(workspaceFile, null) : null;
  const workspaceConfig = rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig)
    ? /** @type {Record<string, unknown>} */ (rawConfig)
    : null;
  const { path: roadmapPath, displayPath: roadmapDisplayPath } = resolveRoadmapFilePath(root, workspaceConfig || undefined);

  return { canonicalRoot: root, workspaceConfig, roadmapPath, roadmapDisplayPath };
}

/**
 * Projects parsed roadmap milestones and subtasks into a clean, JSON-serializable structure
 * with extracted `#N` issue links.
 * @param {Array<Record<string, unknown>>} parsedItems
 * @returns {Array<Record<string, unknown>>}
 */
function formatRoadmapItems(parsedItems) {
  return parsedItems.map((item) => {
    const rawSubs = Array.isArray(item.subTasks) ? item.subTasks : [];
    const subTasks = rawSubs.map((sub) => {
      const subText = `${typeof sub.title === 'string' ? sub.title : ''} ${typeof sub.description === 'string' ? sub.description : ''}`;
      const subIssueNumbers = extractIssueReferences(subText);
      const formattedSub = {
        id: sub.id,
        parentId: sub.parentId || item.id,
        title: sub.title,
        status: sub.status,
        done: Boolean(sub.done),
        wave: (typeof sub.wave === 'string' && sub.wave) ? sub.wave : null,
        recommendedModel: (typeof sub.recommendedModel === 'string' && sub.recommendedModel) ? sub.recommendedModel : null,
        issueNumbers: subIssueNumbers,
        issues: subIssueNumbers.map((n) => `#${n}`)
      };
      if (typeof sub.description === 'string' && sub.description) {
        formattedSub.description = sub.description;
      }
      return formattedSub;
    });

    const issueSet = new Set(extractIssueReferences(typeof item.title === 'string' ? item.title : ''));
    for (const st of subTasks) {
      for (const n of st.issueNumbers) issueSet.add(n);
    }
    const issueNumbers = Array.from(issueSet).sort((a, b) => a - b);

    return {
      id: item.id,
      title: item.title,
      status: item.status,
      wave: (typeof item.wave === 'string' && item.wave) ? item.wave : null,
      recommendedModel: (typeof item.recommendedModel === 'string' && item.recommendedModel) ? item.recommendedModel : null,
      targetDate: item.targetDate || null,
      timeframe: item.timeframe || null,
      issueNumbers,
      issues: issueNumbers.map((n) => `#${n}`),
      subProgress: item.subProgress || null,
      subTasks
    };
  });
}

/**
 * Finds a formatted milestone or subtask by id.
 * @param {Array<Record<string, unknown>>} items
 * @param {string} targetId
 * @returns {{ item: Record<string, unknown>|null, parent: Record<string, unknown>|null }}
 */
function findFormattedItem(items, targetId) {
  for (const milestone of items) {
    if (milestone.id === targetId) {
      return { item: milestone, parent: null };
    }
    const subs = Array.isArray(milestone.subTasks) ? milestone.subTasks : [];
    const sub = subs.find((st) => st.id === targetId);
    if (sub) {
      return { item: sub, parent: milestone };
    }
  }
  return { item: null, parent: null };
}

/**
 * Resolves the display workspace name from config or canonical root folder.
 * @param {string} canonicalRoot
 * @param {Record<string, unknown>|null} workspaceConfig
 * @returns {string}
 */
function resolveWorkspaceDisplayName(canonicalRoot, workspaceConfig) {
  if (workspaceConfig && typeof workspaceConfig.name === 'string' && workspaceConfig.name.trim()) {
    return workspaceConfig.name.trim();
  }
  return basename(canonicalRoot) || 'Workspace';
}

/**
 * Reads and structures the workspace roadmap (`ROADMAP.md`), optionally filtered by status/wave or sorted by wave.
 * Never mutates disk on read.
 * @param {string} workspacePath
 * @param {{ status?: 'PLANNED'|'IN_PROGRESS'|'SHIPPED', wave?: string|number, sortBy?: 'default'|'wave' }} [options={}]
 * @returns {{ canonicalRoot: string, roadmapFile: string, counts: { total: number, planned: number, inProgress: number, shipped: number }, items: Array<Record<string, unknown>> }}
 */
export function getWorkspaceRoadmap(workspacePath, options = {}) {
  const opts = requirePlainObject(options);
  if (opts.status !== undefined) {
    if (typeof opts.status !== 'string' || !ROADMAP_STATUS_VALUES.includes(opts.status)) {
      throw new TypeError(`CRITICAL: options.status must be one of ${ROADMAP_STATUS_VALUES.join(', ')}.`);
    }
  }
  if (opts.sortBy !== undefined) {
    if (typeof opts.sortBy !== 'string' || !ROADMAP_SORT_VALUES.includes(opts.sortBy)) {
      throw new TypeError(`CRITICAL: options.sortBy must be one of ${ROADMAP_SORT_VALUES.join(', ')}.`);
    }
  }
  let filterWave = null;
  if (opts.wave !== undefined) {
    filterWave = validateWaveInput(opts.wave);
  }

  const { canonicalRoot, workspaceConfig, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);
  let parsed;
  if (existsSync(roadmapPath)) {
    parsed = parseRoadmapMarkdown(readFileSync(roadmapPath, 'utf8'));
  } else if (workspaceConfig && Array.isArray(workspaceConfig.roadmap)) {
    const fallbackMd = serializeRoadmapMarkdown(workspaceConfig.roadmap, resolveWorkspaceDisplayName(canonicalRoot, workspaceConfig));
    parsed = parseRoadmapMarkdown(fallbackMd);
  } else {
    throw new Error(`CRITICAL: Roadmap file not found at '${roadmapPath}'.`);
  }

  const allItems = formatRoadmapItems(parsed);
  const counts = {
    total: allItems.length,
    planned: allItems.filter((i) => i.status === 'PLANNED').length,
    inProgress: allItems.filter((i) => i.status === 'IN_PROGRESS').length,
    shipped: allItems.filter((i) => i.status === 'SHIPPED').length
  };
  let items = opts.status ? allItems.filter((i) => i.status === opts.status) : allItems;
  if (filterWave !== null) {
    const targetWaveLower = filterWave.toLowerCase();
    items = items.filter((i) => typeof i.wave === 'string' && i.wave.toLowerCase() === targetWaveLower);
  }
  if (opts.sortBy === 'wave') {
    items = sortRoadmapItemsByWave(items);
  }

  return { canonicalRoot, roadmapFile: roadmapDisplayPath, counts, items };
}

/**
 * Updates the status of an existing roadmap milestone or subtask (`PLANNED` | `IN_PROGRESS` | `SHIPPED`)
 * with proper parent-child rollup handling. Fails fast if `id` does not exist.
 * @param {string} workspacePath
 * @param {{ id: string, status: 'PLANNED'|'IN_PROGRESS'|'SHIPPED', cascadeSubTasks?: boolean }} params
 * @returns {{ canonicalRoot: string, roadmapFile: string, item: Record<string, unknown>, parent?: Record<string, unknown>, items: Array<Record<string, unknown>> }}
 */
export function setRoadmapItemStatus(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.id !== 'string' || !ROADMAP_ID_REGEX.test(input.id.trim())) {
    throw new TypeError(`CRITICAL: id must match 'R<n>' or 'R<n>.<m>', received '${input.id}'.`);
  }
  if (typeof input.status !== 'string' || !ROADMAP_STATUS_VALUES.includes(input.status)) {
    throw new TypeError(`CRITICAL: status must be one of ${ROADMAP_STATUS_VALUES.join(', ')}.`);
  }
  if (input.cascadeSubTasks !== undefined && typeof input.cascadeSubTasks !== 'boolean') {
    throw new TypeError('CRITICAL: cascadeSubTasks must be a boolean when provided.');
  }

  const targetId = input.id.trim();
  const targetStatus = input.status;
  const { canonicalRoot, workspaceConfig, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);
  if (!existsSync(roadmapPath)) {
    throw new Error(`CRITICAL: Roadmap file not found at '${roadmapPath}'.`);
  }

  const raw = readFileSync(roadmapPath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  const lines = raw.split(/\r?\n/);

  let foundTop = null;
  let foundSub = null;
  for (const m of parsed) {
    if (m.id === targetId) {
      foundTop = m;
      break;
    }
    const sub = (m.subTasks || []).find((s) => s.id === targetId);
    if (sub) {
      foundSub = sub;
      break;
    }
  }

  if (!foundTop && !foundSub) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' not found in '${roadmapDisplayPath}'.`);
  }

  const checkboxPattern = /^\s*[-*+]\s*\[[ xXvV/-]\]/;
  if (foundTop && (typeof foundTop.lineIndex !== 'number' || !checkboxPattern.test(lines[foundTop.lineIndex] || ''))) {
    throw new Error(`CRITICAL: Roadmap milestone '${targetId}' does not have a checkbox line that can be toggled.`);
  }
  if (foundSub && (typeof foundSub.lineIndex !== 'number' || !checkboxPattern.test(lines[foundSub.lineIndex] || ''))) {
    throw new Error(`CRITICAL: Roadmap subtask '${targetId}' does not have a checkbox line that can be toggled.`);
  }

  let updatedParsed;
  if (foundTop && input.cascadeSubTasks === true && Array.isArray(foundTop.subTasks) && foundTop.subTasks.length > 0) {
    const newMark = statusToMark(targetStatus);
    const replaceMark = (line) => line.replace(/^([ \t]*[-*+]\s*\[)[ xXvV/-](\])/, `$1${newMark}$2`);
    lines[foundTop.lineIndex] = replaceMark(lines[foundTop.lineIndex]);
    for (const sub of foundTop.subTasks) {
      if (typeof sub.lineIndex === 'number' && sub.lineIndex < lines.length && checkboxPattern.test(lines[sub.lineIndex])) {
        lines[sub.lineIndex] = replaceMark(lines[sub.lineIndex]);
      }
    }
    const updatedRaw = lines.join('\n');
    writeFileAtomic(roadmapPath, updatedRaw);
    updatedParsed = parseRoadmapMarkdown(updatedRaw);
  } else {
    updatedParsed = updateRoadmapMarkdownInPlace(
      roadmapPath,
      { id: targetId, status: targetStatus },
      resolveWorkspaceDisplayName(canonicalRoot, workspaceConfig)
    );
  }

  const items = formatRoadmapItems(updatedParsed);
  const { item, parent } = findFormattedItem(items, targetId);
  if (!item) {
    throw new Error(`CRITICAL: Updated roadmap item '${targetId}' missing after save.`);
  }

  return {
    canonicalRoot,
    roadmapFile: roadmapDisplayPath,
    item,
    ...(parent ? { parent } : {}),
    items
  };
}

/**
 * Parses and validates optional `issues`, `targetDate`, and `timeframe` inputs for `addRoadmapItem`.
 * @param {Record<string, unknown>} input
 * @param {string|null} resolvedParentId
 * @returns {{ issueNumbers: number[], targetDate: string|null, timeframe: string|null }}
 */
function validateAddItemExtras(input, resolvedParentId) {
  let issueNumbers = [];
  if (input.issues !== undefined && input.issues !== null) {
    if (typeof input.issues !== 'number' && typeof input.issues !== 'string' && !Array.isArray(input.issues)) {
      throw new TypeError('CRITICAL: issues must be a number, a string, or an array.');
    }
    const normalized = normalizeSessionIssues(input.issues);
    if (normalized.length === 0) {
      throw new Error('CRITICAL: issues must reference at least one positive issue number.');
    }
    issueNumbers = normalized.map((ref) => Number.parseInt(ref.slice(1), 10));
  }

  let targetDate = null;
  if (input.targetDate !== undefined && input.targetDate !== null) {
    if (typeof input.targetDate !== 'string' || !TARGET_DATE_REGEX.test(input.targetDate.trim())) {
      throw new TypeError(`CRITICAL: targetDate must match YYYY-MM or YYYY-MM-DD, received '${input.targetDate}'.`);
    }
    if (resolvedParentId) {
      throw new TypeError('CRITICAL: targetDate is only supported on top-level milestones, not subtasks.');
    }
    targetDate = input.targetDate.trim();
  }

  let timeframe = null;
  if (input.timeframe !== undefined && input.timeframe !== null) {
    if (typeof input.timeframe !== 'string' || !input.timeframe.trim() || /[\r\n|)]/.test(input.timeframe)) {
      throw new TypeError('CRITICAL: timeframe must be a non-empty single-line string without "|", ")", or newlines.');
    }
    if (resolvedParentId) {
      throw new TypeError('CRITICAL: timeframe is only supported on top-level milestones, not subtasks.');
    }
    timeframe = input.timeframe.trim();
  }

  return { issueNumbers, targetDate, timeframe };
}

/**
 * Validates a recommended model tag/id against canonical shorthand tags and discovered models.
 * @param {unknown} rawTag
 * @param {Array<{ id: string, label?: string }>} [availableModels]
 * @returns {{ tag: string, resolvedModelId: string }}
 */
function validateRecommendedModelInput(rawTag, availableModels) {
  if (typeof rawTag !== 'string' || !rawTag.trim() || /[\r\n]/.test(rawTag)) {
    throw new TypeError('CRITICAL: recommendedModel must be a non-empty single-line string.');
  }
  let candidate = rawTag.trim();
  const wrapperMatch = candidate.match(/^\[\s*model:\s*([^\]]*?)\s*\]$/i);
  if (wrapperMatch) {
    candidate = wrapperMatch[1].trim();
  }
  if (!candidate) {
    throw new TypeError('CRITICAL: recommendedModel must be a non-empty single-line string.');
  }
  const cleanTag = candidate.toLowerCase();
  const models = Array.isArray(availableModels) ? availableModels : discoverAvailableModels().models;
  const resolvedModelId = resolveModelIdForTag(cleanTag, models);
  if (!resolvedModelId) {
    const canonical = buildCanonicalModelTags(models);
    const primaryTags = Object.keys(canonical).filter((k) => !k.includes('-') || k.startsWith('orchestrator') || k === 'gpt-oss');
    throw new Error(`CRITICAL: Unknown recommendedModel '${rawTag}'. Call solony_get_available_models or use a canonical tag (${primaryTags.join(', ')}) or valid model id.`);
  }
  return { tag: cleanTag, resolvedModelId };
}

function stripUnquotedModelTokensFromLine(line) {
  const indentMatch = line.match(/^([ \t]*)/);
  const indent = indentMatch ? indentMatch[1] : '';
  const body = line.slice(indent.length);
  const stripped = body.replace(
    /(`[^`]*`)|(\[\s*model:[^\]]*\])/gi,
    (_full, codeSpan) => (codeSpan !== undefined ? codeSpan : '')
  );
  const normalizedBody = stripped
    .split(/(`[^`]*`)/g)
    .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
    .join('')
    .trimEnd();
  return `${indent}${normalizedBody}`;
}

/**
 * Validates a sortable wave identifier (e.g., `1`, `2`, `1a`, `2.1`, or `[wave:1a]`).
 * @param {unknown} rawWave
 * @returns {string}
 */
function validateWaveInput(rawWave) {
  if (typeof rawWave === 'number') {
    if (!Number.isFinite(rawWave) || rawWave < 0) {
      throw new TypeError('CRITICAL: wave must be a non-negative finite number or non-empty sortable identifier string.');
    }
    const numStr = String(rawWave);
    if (!WAVE_VALUE_REGEX.test(numStr)) {
      throw new Error(`CRITICAL: Invalid wave '${rawWave}'. Expected sortable identifier matching ${WAVE_VALUE_REGEX}.`);
    }
    return numStr;
  }
  if (typeof rawWave !== 'string' || !rawWave.trim() || /[\r\n]/.test(rawWave)) {
    throw new TypeError('CRITICAL: wave must be a non-empty single-line string or non-negative finite number.');
  }
  let candidate = rawWave.trim();
  const wrapperMatch = candidate.match(/^\[\s*wave:\s*([^\]]*?)\s*\]$/i);
  if (wrapperMatch) {
    candidate = wrapperMatch[1].trim();
  }
  if (!candidate || !WAVE_VALUE_REGEX.test(candidate)) {
    throw new Error(`CRITICAL: Invalid wave '${rawWave}'. Expected sortable identifier such as "1", "2", "1a", or "2.1".`);
  }
  return candidate;
}

function stripUnquotedWaveTokensFromLine(line) {
  const indentMatch = line.match(/^([ \t]*)/);
  const indent = indentMatch ? indentMatch[1] : '';
  const body = line.slice(indent.length);
  const stripped = body.replace(
    /(`[^`]*`)|(\[\s*wave:[^\]]*\])/gi,
    (_full, codeSpan) => (codeSpan !== undefined ? codeSpan : '')
  );
  const normalizedBody = stripped
    .split(/(`[^`]*`)/g)
    .map((part) => (part.startsWith('`') && part.endsWith('`') ? part : part.replace(/[ \t]{2,}/g, ' ')))
    .join('')
    .trimEnd();
  return `${indent}${normalizedBody}`;
}

/**
 * Adds a new top-level milestone (`R#`) or nested subtask (`R#.#`) to `.solony/ROADMAP.md`
 * without disturbing surrounding markdown prose or existing entries.
 * @param {string} workspacePath
 * @param {{ title: string, id?: string|null, parentId?: string|null, status?: 'PLANNED'|'IN_PROGRESS'|'SHIPPED', issues?: number|string|Array<number|string>|null, wave?: string|number|null, targetDate?: string|null, timeframe?: string|null, recommendedModel?: string|null, model?: string|null }} params
 * @param {{ availableModels?: Array<{ id: string, label?: string }> }} [options={}]
 * @returns {{ canonicalRoot: string, roadmapFile: string, item: Record<string, unknown>, parent?: Record<string, unknown>, items: Array<Record<string, unknown>> }}
 */
export function addRoadmapItem(workspacePath, params, options = {}) {
  const input = requirePlainObject(params, 'params');
  const opts = requirePlainObject(options, 'options');
  if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
    throw new TypeError('CRITICAL: options.availableModels must be an Array when provided.');
  }
  if (typeof input.title !== 'string' || !input.title.trim() || /[\r\n]/.test(input.title)) {
    throw new TypeError('CRITICAL: title must be a non-empty single-line string.');
  }

  if (
    input.recommendedModel !== undefined &&
    input.recommendedModel !== null &&
    input.model !== undefined &&
    input.model !== null &&
    String(input.recommendedModel).trim().toLowerCase() !== String(input.model).trim().toLowerCase()
  ) {
    throw new TypeError('CRITICAL: Pass either recommendedModel or model, not conflicting values.');
  }
  const rawExplicitModel = input.recommendedModel !== undefined ? input.recommendedModel : input.model;
  let validatedExplicitModel = null;
  if (rawExplicitModel !== undefined && rawExplicitModel !== null) {
    validatedExplicitModel = validateRecommendedModelInput(rawExplicitModel, opts.availableModels);
  }

  let validatedExplicitWave = null;
  if (input.wave !== undefined && input.wave !== null) {
    validatedExplicitWave = validateWaveInput(input.wave);
  }

  const resolvedStatus = input.status === undefined ? 'PLANNED' : input.status;
  if (typeof resolvedStatus !== 'string' || !ROADMAP_STATUS_VALUES.includes(resolvedStatus)) {
    throw new TypeError(`CRITICAL: status must be one of ${ROADMAP_STATUS_VALUES.join(', ')}.`);
  }

  let cleanParentId = null;
  if (input.parentId !== undefined && input.parentId !== null) {
    if (typeof input.parentId !== 'string' || !TOP_LEVEL_ID_REGEX.test(input.parentId.trim())) {
      throw new TypeError(`CRITICAL: parentId must match 'R<n>', received '${input.parentId}'.`);
    }
    cleanParentId = input.parentId.trim();
  }

  let cleanId = null;
  if (input.id !== undefined && input.id !== null) {
    if (typeof input.id !== 'string' || !SUBTASK_OR_TOP_ID_REGEX.test(input.id.trim())) {
      throw new TypeError(`CRITICAL: id must match 'R<n>' or 'R<n>.<m>', received '${input.id}'.`);
    }
    cleanId = input.id.trim();
  }

  let resolvedParentId = cleanParentId;
  if (cleanId && cleanId.includes('.')) {
    const inferredParent = cleanId.split('.')[0];
    if (cleanParentId && cleanParentId !== inferredParent) {
      throw new TypeError(`CRITICAL: parentId '${cleanParentId}' does not match subtask id '${cleanId}'.`);
    }
    resolvedParentId = inferredParent;
  } else if (cleanId && cleanParentId) {
    throw new TypeError(`CRITICAL: Top-level id '${cleanId}' cannot be combined with parentId '${cleanParentId}'.`);
  }

  const { issueNumbers, targetDate, timeframe } = validateAddItemExtras(input, resolvedParentId);
  const { canonicalRoot, workspaceConfig, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);

  const hasFile = existsSync(roadmapPath);
  const raw = hasFile ? readFileSync(roadmapPath, 'utf8').replace(/\0/g, '') : '';
  const parsed = raw.trim() ? parseRoadmapMarkdown(raw) : [];

  const existingIds = new Set();
  for (const m of parsed) {
    existingIds.add(m.id);
    for (const st of m.subTasks || []) existingIds.add(st.id);
  }

  let parent = null;
  if (resolvedParentId) {
    parent = parsed.find((m) => m.id === resolvedParentId) || null;
    if (!parent) {
      throw new Error(`CRITICAL: Parent milestone '${resolvedParentId}' not found in '${roadmapDisplayPath}'.`);
    }
  }

  let resolvedId;
  if (cleanId) {
    if (existingIds.has(cleanId)) {
      throw new Error(`CRITICAL: Roadmap item '${cleanId}' already exists in '${roadmapDisplayPath}'.`);
    }
    resolvedId = cleanId;
  } else if (parent) {
    const escapedParent = resolvedParentId.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    const subRe = new RegExp(`^${escapedParent}\\.(\\d+)$`);
    let maxSub = 0;
    for (const st of parent.subTasks || []) {
      const m = String(st.id || '').match(subRe);
      if (m) maxSub = Math.max(maxSub, Number.parseInt(m[1], 10));
    }
    let nextSub = maxSub + 1;
    while (existingIds.has(`${resolvedParentId}.${nextSub}`)) nextSub += 1;
    resolvedId = `${resolvedParentId}.${nextSub}`;
  } else {
    let maxTop = 0;
    for (const m of parsed) {
      const match = String(m.id || '').match(/^R(\d+)$/i);
      if (match) maxTop = Math.max(maxTop, Number.parseInt(match[1], 10));
    }
    let nextTop = maxTop + 1;
    while (existingIds.has(`R${nextTop}`)) nextTop += 1;
    resolvedId = `R${nextTop}`;
  }

  const escapedId = resolvedId.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  const rawStrippedIdTitle = input.title
    .trim()
    .replace(new RegExp(`^(?:\\*\\*\\[${escapedId}\\]\\*\\*|\\[${escapedId}\\])\\s*`, 'i'), '')
    .trim();
  const inlineModelExtracted = extractInlineModelTag(rawStrippedIdTitle);
  const inlineWaveExtracted = extractInlineWaveTag(inlineModelExtracted.cleanText);
  const nonBacktickRemainder = inlineWaveExtracted.cleanText.replace(/`[^`]*`/g, '');
  if (/\[\s*model:/i.test(nonBacktickRemainder)) {
    throw new TypeError(`CRITICAL: Malformed inline [model:...] tag in title '${input.title}'.`);
  }
  if (/\[\s*wave:/i.test(nonBacktickRemainder)) {
    throw new TypeError(`CRITICAL: Malformed inline [wave:...] tag in title '${input.title}'.`);
  }
  const cleanTitle = inlineWaveExtracted.cleanText;
  if (!cleanTitle) {
    throw new TypeError('CRITICAL: title must contain descriptive text beyond the milestone id.');
  }

  let finalModelTag = validatedExplicitModel ? validatedExplicitModel.tag : null;
  if (!finalModelTag && inlineModelExtracted.recommendedModel) {
    finalModelTag = validateRecommendedModelInput(inlineModelExtracted.recommendedModel, opts.availableModels).tag;
  }
  const finalWave = validatedExplicitWave || (inlineWaveExtracted.wave ? validateWaveInput(inlineWaveExtracted.wave) : null);

  const titleRefs = new Set(extractIssueReferences(cleanTitle));
  const extraTags = issueNumbers.filter((n) => !titleRefs.has(n)).map((n) => `[#${n}]`).join(' ');
  const titleWithIssues = extraTags ? `${cleanTitle} ${extraTags}` : cleanTitle;
  const waveSuffix = finalWave ? ` [wave:${finalWave}]` : '';
  const modelSuffix = finalModelTag ? ` [model:${finalModelTag}]` : '';
  const mark = statusToMark(resolvedStatus);

  let updatedRaw;
  if (!parent) {
    const metaParts = [targetDate, timeframe].filter(Boolean);
    const metaSuffix = metaParts.length > 0 ? ` *(${metaParts.join(' | ')})*` : '';
    const newLine = `- [${mark}] **[${resolvedId}]** ${titleWithIssues}${waveSuffix}${modelSuffix}${metaSuffix}`;
    if (!hasFile || !raw.trim()) {
      const wsName = resolveWorkspaceDisplayName(canonicalRoot, workspaceConfig);
      const header = [
        `# ${wsName} — Workspace Roadmap`,
        '',
        '> Edit checkboxes directly (`[ ]` Planned, `[/]` In Progress, `[x]` Shipped). Indented `- [ ]` sub-items (`R1.1`, `R1.2`) automatically calculate milestone completion.',
        ''
      ].join('\n');
      updatedRaw = `${header}${newLine}\n`;
    } else {
      const prefix = raw.endsWith('\n') ? '' : '\n';
      updatedRaw = `${raw}${prefix}${newLine}\n`;
    }
  } else {
    const lines = raw.split(/\r?\n/);
    const existingSubs = Array.isArray(parent.subTasks) ? parent.subTasks : [];
    const lastSub = existingSubs.length > 0 ? existingSubs[existingSubs.length - 1] : null;
    const insertAfterIdx = lastSub && typeof lastSub.lineIndex === 'number'
      ? lastSub.lineIndex
      : parent.lineIndex;

    let indent = '  ';
    if (lastSub && typeof lastSub.lineIndex === 'number') {
      const indentMatch = (lines[lastSub.lineIndex] || '').match(/^([ \t]*)/);
      indent = indentMatch ? indentMatch[1] : '  ';
    } else if (/^#{2,6}\s/.test(lines[parent.lineIndex] || '')) {
      indent = '';
    }

    const subLine = `${indent}- [${mark}] **[${resolvedId}]** ${titleWithIssues}${waveSuffix}${modelSuffix}`;
    lines.splice(insertAfterIdx + 1, 0, subLine);

    if (typeof parent.lineIndex === 'number' && /^[-*+]\s*\[[ xXvV/-]\]/.test(lines[parent.lineIndex] || '')) {
      const combinedSubs = [...existingSubs, { status: resolvedStatus, done: resolvedStatus === 'SHIPPED' }];
      const allDone = combinedSubs.every((st) => st.done);
      const anyProgress = combinedSubs.some((st) => st.done || st.status === 'IN_PROGRESS');
      const parentMark = allDone ? 'x' : (anyProgress ? '/' : ' ');
      lines[parent.lineIndex] = lines[parent.lineIndex].replace(/^([-*+]\s*\[)[ xXvV/-](\])/, `$1${parentMark}$2`);
    }

    updatedRaw = lines.join('\n');
    if (!updatedRaw.endsWith('\n')) {
      updatedRaw += '\n';
    }
  }

  writeFileAtomic(roadmapPath, updatedRaw);
  const items = formatRoadmapItems(parseRoadmapMarkdown(updatedRaw));
  const located = findFormattedItem(items, resolvedId);
  if (!located.item) {
    throw new Error(`CRITICAL: Newly added roadmap item '${resolvedId}' could not be parsed after write.`);
  }

  return {
    canonicalRoot,
    roadmapFile: roadmapDisplayPath,
    item: located.item,
    ...(located.parent ? { parent: located.parent } : {}),
    items
  };
}

/**
 * Sets, updates, or clears (`null`) the inline `[model:<tag>]` recommendation on an existing
 * roadmap milestone (`R#`) or subtask (`R#.#`) in `.solony/ROADMAP.md`.
 * @param {string} workspacePath
 * @param {{ id: string, recommendedModel?: string|null, model?: string|null }} params
 * @param {{ availableModels?: Array<{ id: string, label?: string }> }} [options={}]
 * @returns {{ canonicalRoot: string, roadmapFile: string, item: Record<string, unknown>, parent?: Record<string, unknown>, resolvedModelId: string|null, items: Array<Record<string, unknown>> }}
 */
export function setRoadmapItemModel(workspacePath, params, options = {}) {
  const input = requirePlainObject(params, 'params');
  const opts = requirePlainObject(options, 'options');
  if (opts.availableModels !== undefined && !Array.isArray(opts.availableModels)) {
    throw new TypeError('CRITICAL: options.availableModels must be an Array when provided.');
  }
  if (typeof input.id !== 'string' || !ROADMAP_ID_REGEX.test(input.id.trim())) {
    throw new TypeError(`CRITICAL: id must match 'R<n>' or 'R<n>.<m>', received '${input.id}'.`);
  }
  if (input.recommendedModel === undefined && input.model === undefined) {
    throw new TypeError('CRITICAL: recommendedModel (string or null) is required.');
  }

  const rawModel = input.recommendedModel !== undefined ? input.recommendedModel : input.model;
  const validatedModel = rawModel === null
    ? null
    : validateRecommendedModelInput(rawModel, opts.availableModels);

  const targetId = input.id.trim();
  const { canonicalRoot, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);
  if (!existsSync(roadmapPath)) {
    throw new Error(`CRITICAL: Roadmap file not found at '${roadmapPath}'.`);
  }

  const raw = readFileSync(roadmapPath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  const lines = raw.split(/\r?\n/);

  let targetLineIndex = -1;
  for (const milestone of parsed) {
    if (milestone.id === targetId) {
      targetLineIndex = milestone.lineIndex;
      break;
    }
    const sub = (milestone.subTasks || []).find((st) => st.id === targetId);
    if (sub) {
      targetLineIndex = sub.lineIndex;
      break;
    }
  }
  if (targetLineIndex < 0 || targetLineIndex >= lines.length) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' not found in '${roadmapDisplayPath}'.`);
  }

  const strippedLine = stripUnquotedModelTokensFromLine(lines[targetLineIndex]);
  if (validatedModel === null) {
    lines[targetLineIndex] = strippedLine;
  } else {
    const metaMatch = strippedLine.match(/(\s*\*?\([^)]+\)\*?\s*)$/);
    if (metaMatch && typeof metaMatch.index === 'number') {
      const beforeMeta = strippedLine.slice(0, metaMatch.index).trimEnd();
      lines[targetLineIndex] = `${beforeMeta} [model:${validatedModel.tag}]${metaMatch[1]}`;
    } else {
      lines[targetLineIndex] = `${strippedLine} [model:${validatedModel.tag}]`;
    }
  }

  const updatedRaw = lines.join('\n');
  writeFileAtomic(roadmapPath, updatedRaw);
  const items = formatRoadmapItems(parseRoadmapMarkdown(updatedRaw));
  const { item, parent } = findFormattedItem(items, targetId);
  if (!item) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' missing after model update.`);
  }

  return {
    canonicalRoot,
    roadmapFile: roadmapDisplayPath,
    item,
    ...(parent ? { parent } : {}),
    resolvedModelId: validatedModel ? validatedModel.resolvedModelId : null,
    items
  };
}

/**
 * Sets, updates, or clears (`null`) the inline `[wave:<N>]` execution wave tag on an existing
 * roadmap milestone (`R#`) or subtask (`R#.#`) in `.solony/ROADMAP.md`.
 * @param {string} workspacePath
 * @param {{ id: string, wave: string|number|null }} params
 * @returns {{ canonicalRoot: string, roadmapFile: string, item: Record<string, unknown>, parent?: Record<string, unknown>, items: Array<Record<string, unknown>> }}
 */
export function setRoadmapItemWave(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.id !== 'string' || !ROADMAP_ID_REGEX.test(input.id.trim())) {
    throw new TypeError(`CRITICAL: id must match 'R<n>' or 'R<n>.<m>', received '${input.id}'.`);
  }
  if (input.wave === undefined) {
    throw new TypeError('CRITICAL: wave (string, number, or null) is required.');
  }

  const validatedWave = input.wave === null ? null : validateWaveInput(input.wave);
  const targetId = input.id.trim();
  const { canonicalRoot, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);
  if (!existsSync(roadmapPath)) {
    throw new Error(`CRITICAL: Roadmap file not found at '${roadmapPath}'.`);
  }

  const raw = readFileSync(roadmapPath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  const lines = raw.split(/\r?\n/);

  let targetLineIndex = -1;
  for (const milestone of parsed) {
    if (milestone.id === targetId) {
      targetLineIndex = milestone.lineIndex;
      break;
    }
    const sub = (milestone.subTasks || []).find((st) => st.id === targetId);
    if (sub) {
      targetLineIndex = sub.lineIndex;
      break;
    }
  }
  if (targetLineIndex < 0 || targetLineIndex >= lines.length) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' not found in '${roadmapDisplayPath}'.`);
  }

  const strippedLine = stripUnquotedWaveTokensFromLine(lines[targetLineIndex]);
  if (validatedWave === null) {
    lines[targetLineIndex] = strippedLine;
  } else {
    const tailMatch = strippedLine.match(/((?:\s*\[\s*model:[^\]]*\])?(?:\s*\*?\([^)]+\)\*?)?\s*)$/i);
    if (tailMatch && tailMatch[1] && tailMatch[1].trim() && typeof tailMatch.index === 'number') {
      const beforeTail = strippedLine.slice(0, tailMatch.index).trimEnd();
      lines[targetLineIndex] = `${beforeTail} [wave:${validatedWave}]${tailMatch[1]}`;
    } else {
      lines[targetLineIndex] = `${strippedLine} [wave:${validatedWave}]`;
    }
  }

  const updatedRaw = lines.join('\n');
  writeFileAtomic(roadmapPath, updatedRaw);
  const items = formatRoadmapItems(parseRoadmapMarkdown(updatedRaw));
  const { item, parent } = findFormattedItem(items, targetId);
  if (!item) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' missing after wave update.`);
  }

  return {
    canonicalRoot,
    roadmapFile: roadmapDisplayPath,
    item,
    ...(parent ? { parent } : {}),
    items
  };
}

/**
 * Links or unlinks one or more GitHub `[#N]` issue tags on an existing roadmap milestone or subtask.
 * @param {string} workspacePath
 * @param {{ id: string, issues: number|string|Array<number|string>, action?: 'add'|'remove' }} params
 * @returns {{ canonicalRoot: string, roadmapFile: string, item: Record<string, unknown>, parent?: Record<string, unknown>, items: Array<Record<string, unknown>> }}
 */
export function linkRoadmapIssues(workspacePath, params) {
  const input = requirePlainObject(params, 'params');
  if (typeof input.id !== 'string' || !ROADMAP_ID_REGEX.test(input.id.trim())) {
    throw new TypeError(`CRITICAL: id must match 'R<n>' or 'R<n>.<m>', received '${input.id}'.`);
  }
  if (input.issues === null || input.issues === undefined) {
    throw new TypeError('CRITICAL: issues is required (number, "#N" string, or array of them).');
  }
  if (typeof input.issues !== 'number' && typeof input.issues !== 'string' && !Array.isArray(input.issues)) {
    throw new TypeError('CRITICAL: issues must be a number, a string, or an array.');
  }
  const normalizedIssues = normalizeSessionIssues(input.issues);
  if (normalizedIssues.length === 0) {
    throw new Error('CRITICAL: issues must reference at least one positive issue number.');
  }

  const action = input.action === undefined ? 'add' : input.action;
  if (action !== 'add' && action !== 'remove') {
    throw new TypeError(`CRITICAL: action must be 'add' or 'remove', received '${action}'.`);
  }

  const targetId = input.id.trim();
  const { canonicalRoot, roadmapPath, roadmapDisplayPath } = resolveSolonyWorkspace(workspacePath);
  if (!existsSync(roadmapPath)) {
    throw new Error(`CRITICAL: Roadmap file not found at '${roadmapPath}'.`);
  }

  let updatedParsed = null;
  for (const ref of normalizedIssues) {
    const issueNumber = Number.parseInt(ref.slice(1), 10);
    updatedParsed = linkIssueToMilestone(canonicalRoot, { milestoneId: targetId, issueNumber, action });
  }

  const items = formatRoadmapItems(updatedParsed || []);
  const { item, parent } = findFormattedItem(items, targetId);
  if (!item) {
    throw new Error(`CRITICAL: Roadmap item '${targetId}' missing after issue link update.`);
  }

  return {
    canonicalRoot,
    roadmapFile: roadmapDisplayPath,
    item,
    ...(parent ? { parent } : {}),
    items
  };
}
