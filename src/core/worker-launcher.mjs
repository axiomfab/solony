import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readJsonSafe, writeFileAtomic } from './fs-atomic.mjs';
import {
  cleanupBrokenWorktreeDir,
  ensureGitExclude,
  ensureRoadmapWorktree,
  ensureRoadmapWorktreeAsync,
  getGitMetadata,
  getGitMetadataAsync,
  normalizePath
} from './git-resolver.mjs';
import { gitMetadataSteps, resolveExecFileFn, runGitStepsAsync } from './git-status-reader.mjs';
import { extractIssueReferences, normalizeSessionIssues } from './github-issues.mjs';
import { parseRoadmapMarkdown, resolveRoadmapFilePath } from './roadmap-markdown.mjs';
import { normalizeSessionRoadmapIds } from './session-manager.mjs';

export {
  DEFAULT_AGENTAPI_TIMEOUT_MS,
  clearCachedAgentApiProjectId,
  getCachedAgentApiProjectId,
  extractAgentApiErrorMessage,
  extractPromptExecutionModel,
  executeAgentApiNewConversation,
  executeAgentApiNewConversationAsync,
  executeAgentApiSendMessage,
  executeAgentApiSendMessageAsync,
  executeAgentApiGetConversationMetadataAsync,
  buildLaunchRequestSignature,
  createPreparedLaunchRegistry
} from './agentapi-runner.mjs';

const GIT_EXEC_OPTS = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
const VALID_EXECUTION_MODES = new Set(['standard', 'plan', 'goal', 'boost']);
const MODEL_ID_REGEX = /^[a-zA-Z0-9._/@-]+$/;
const VALID_BRANCH_STRATEGIES = new Set(['isolated_worktree', 'current_branch', 'custom_branch']);

export const DEFAULT_AGY_MODELS = [
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', badge: 'New' },
  { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)', badge: 'New' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)', badge: 'New' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini 4 Hydrogen (High)', badge: 'New' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)', badge: 'New' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)', badge: 'New' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)', badge: 'New' },
  { id: 'gemini-4-carbon-high', label: 'Gemini 4 Carbon (High)', badge: 'New' },
  { id: 'gemini-4-carbon-low', label: 'Gemini 4 Carbon (Low)', badge: 'New' },
  { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)', badge: 'New' },
  { id: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)', badge: 'New' },
  { id: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)', badge: 'New' },
  { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)', badge: 'Fast' },
  { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)', badge: 'Fast' },
  { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)', badge: 'Fast' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)', badge: 'New' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)', badge: 'New' },
  { id: 'claude-opus-5-5-max', label: 'Claude Opus 5.5 (Max)', badge: 'New' },
  { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)', badge: 'New' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)', badge: 'New' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)', badge: 'New' },
  { id: 'claude-sonnet-5-5-max', label: 'Claude Sonnet 5.5 (Max)', badge: 'New' },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)', badge: 'New' },
  { id: 'openai/gpt-oss-120b-maas', label: 'GPT-OSS 120B (Medium)', badge: 'Notice' }
];

/** Fallback active model id used when no `Model Selection` change is found in brain logs. */
export const DEFAULT_ACTIVE_MODEL_ID = 'gemini-4-hydrogen-medium';

let cachedBinaryModels = { key: '', models: [] };
let cachedActiveBrainModel = { key: '', model: null };
const MODEL_CATALOG_TTL_MS = 30_000;
const modelCatalogCache = new Map();

/**
 * Clears the 30s model catalog cache used by discoverAvailableModels.
 */
export function clearModelCatalogCache() {
  modelCatalogCache.clear();
  cachedActiveBrainModel = { key: '', model: null };
}

/**
 * Converts a human-readable Antigravity model label (e.g. `Gemini 4 Carbon (Medium)`)
 * into its canonical CLI model ID (e.g. `gemini-4-carbon-medium`).
 * @param {string} label
 * @returns {string|null}
 */
export function labelToModelId(label) {
  if (typeof label !== 'string' || !label.trim()) return null;
  const clean = label.trim();
  if (/^GPT-OSS\s+120B/i.test(clean)) return 'openai/gpt-oss-120b-maas';
  const orchMatch = clean.match(/^Orchestrator\s*\(([A-Za-z0-9._ -]+)\)$/i);
  if (orchMatch) {
    const variant = orchMatch[1].trim().toLowerCase().replace(/\s+/g, '-');
    return variant === 'carbon' ? 'gemini-pro-orchestrator' : `gemini-pro-orchestrator-${variant}`;
  }
  const m = clean.match(/^(Gemini|Claude)\s+([0-9A-Za-z. ]+?)\s*\((Low|Medium|High|XHigh|Max)\)$/i);
  if (!m) return null;
  const family = m[1].toLowerCase();
  const variant = m[2].trim().toLowerCase().replace(/\s+/g, '-');
  const tier = m[3].toLowerCase();
  const normVariant = family === 'claude' ? variant.replace(/\./g, '-') : variant;
  return `${family}-${normVariant}-${tier}`;
}

/**
 * Resolves a human-readable display label for an Antigravity model ID (e.g.
 * `gemini-4-carbon-medium` -> `Gemini 4 Carbon (Medium)`). Looks up `availableModels`
 * first, then `DEFAULT_AGY_MODELS`, then formats unknown IDs cleanly.
 * @param {string|null|undefined} modelId
 * @param {Array<{ id: string, label: string }>} [availableModels=DEFAULT_AGY_MODELS]
 * @returns {string}
 */
export function formatModelDisplayLabel(modelId, availableModels = DEFAULT_AGY_MODELS) {
  if (modelId === null || modelId === undefined) return '';
  if (typeof modelId !== 'string') {
    throw new TypeError('CRITICAL: modelId must be a string, null, or undefined.');
  }
  if (!Array.isArray(availableModels)) {
    throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
  }
  const clean = modelId.trim();
  if (!clean || clean.toLowerCase() === 'default') return '';

  const lower = clean.toLowerCase();
  for (const list of [availableModels, DEFAULT_AGY_MODELS]) {
    for (const item of list) {
      if (item && typeof item.id === 'string' && item.id.trim().toLowerCase() === lower) {
        if (typeof item.label === 'string' && item.label.trim()) {
          return item.label.trim();
        }
      }
    }
  }

  if (lower === 'gemini-pro-orchestrator') return 'Orchestrator (Carbon)';
  const orchMatch = clean.match(/^gemini-pro-orchestrator-([a-z0-9._-]+)$/i);
  if (orchMatch) {
    const variant = orchMatch[1]
      .split(/[-_]+/)
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
    return `Orchestrator (${variant})`;
  }

  const tierMap = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
  const claudeMatch = clean.match(/^claude-([a-z]+)-(\d+)-(\d+)-(low|medium|high|xhigh|max)$/i);
  if (claudeMatch) {
    const family = claudeMatch[1].charAt(0).toUpperCase() + claudeMatch[1].slice(1).toLowerCase();
    const tier = tierMap[claudeMatch[4].toLowerCase()] || claudeMatch[4];
    return `Claude ${family} ${claudeMatch[2]}.${claudeMatch[3]} (${tier})`;
  }

  const geminiMatch = clean.match(/^gemini-([0-9.]+)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/i);
  if (geminiMatch) {
    const variant = geminiMatch[2]
      .split('-')
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
    const tier = tierMap[geminiMatch[3].toLowerCase()] || geminiMatch[3];
    return `Gemini ${geminiMatch[1]} ${variant} (${tier})`;
  }

  return clean;
}

function detectActiveModelFromBrain(brainDir) {
  if (!brainDir || !existsSync(brainDir)) return null;
  try {
    const entries = readdirSync(brainDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const logPath = join(brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
        if (!existsSync(logPath)) return null;
        const st = statSync(logPath);
        return { logPath, mtimeMs: st.mtimeMs, size: st.size };
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 5);

    const cacheKey = entries.map((e) => `${e.logPath}:${e.mtimeMs}:${e.size}`).join('|');
    if (cacheKey && cachedActiveBrainModel.key === cacheKey) {
      return cachedActiveBrainModel.model;
    }

    for (const entry of entries) {
      const content = readFileSync(entry.logPath, 'utf8');
      const matches = [...content.matchAll(/changed setting `Model Selection` from [^\n]+? to ((?:Gemini|Claude|GPT-OSS|Orchestrator)[^)\n]+\))/g)];
      if (matches.length > 0) {
        const latestLabel = matches[matches.length - 1][1].trim();
        const mappedId = labelToModelId(latestLabel);
        if (mappedId) {
          const model = { id: mappedId, label: latestLabel };
          cachedActiveBrainModel = { key: cacheKey, model };
          return model;
        }
      }
    }
    cachedActiveBrainModel = { key: cacheKey, model: null };
  } catch {
    return null;
  }
  return null;
}

/**
 * Dynamically discovers available Antigravity models from the installed binary and active brain logs.
 * @param {{ binaryPath?: string|null, brainDir?: string|null }} [options={}]
 * @returns {{ models: Array<{ id: string, label: string, badge?: string }>, activeModelId: string }}
 */
export function discoverAvailableModels(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.binaryPath !== undefined && options.binaryPath !== null && typeof options.binaryPath !== 'string') {
    throw new TypeError('CRITICAL: options.binaryPath must be a string or null.');
  }
  if (options.brainDir !== undefined && options.brainDir !== null && typeof options.brainDir !== 'string') {
    throw new TypeError('CRITICAL: options.brainDir must be a string or null.');
  }

  const defaultBin = process.env.ANTIGRAVITY_AGENTAPI_EXE || (
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'bin', 'language_server.exe')
      : ''
  );
  const binPath = options.binaryPath !== undefined ? options.binaryPath : defaultBin;
  const resolvedBrainDir = options.brainDir !== undefined
    ? options.brainDir
    : join(homedir(), '.gemini', 'antigravity', 'brain');

  // Called on every /api/state poll; scanning the brain dir is only worth it every 30s.
  const catalogKey = `${binPath || ''}|${resolvedBrainDir || ''}`;
  const cachedCatalog = modelCatalogCache.get(catalogKey);
  if (cachedCatalog && Date.now() - cachedCatalog.at < MODEL_CATALOG_TTL_MS) {
    return { models: cachedCatalog.value.models.map((m) => ({ ...m })), activeModelId: cachedCatalog.value.activeModelId };
  }

  const modelMap = new Map(DEFAULT_AGY_MODELS.map((m) => [m.id, { ...m }]));

  if (binPath && existsSync(binPath)) {
    try {
      const st = statSync(binPath);
      const cacheKey = `${binPath}:${st.mtimeMs}:${st.size}`;
      if (cachedBinaryModels.key !== cacheKey) {
        const raw = readFileSync(binPath, 'latin1');
        const labelRegex = /(?:(?:Gemini\s+(?:3\.8\s+Flash|[4-9](?:\.[0-9]+)?\s+[A-Za-z]+)|Claude\s+(?:Opus|Sonnet)\s+[5-9]\.[0-9]+|GPT-OSS\s+120B)\s+\((?:Low|Medium|High|XHigh|Max)\)|Orchestrator\s+\((?:Carbon|Argon|Hydrogen)\))/g;
        const found = [];
        for (const match of raw.matchAll(labelRegex)) {
          const label = match[0].trim();
          const id = labelToModelId(label);
          if (id) found.push({ id, label });
        }
        cachedBinaryModels = { key: cacheKey, models: found };
      }
      for (const item of cachedBinaryModels.models) {
        if (!modelMap.has(item.id)) modelMap.set(item.id, item);
      }
    } catch {
      // Fallback to curated catalog if binary cannot be read
    }
  }

  const detectedActive = detectActiveModelFromBrain(resolvedBrainDir);
  if (detectedActive && !modelMap.has(detectedActive.id)) {
    modelMap.set(detectedActive.id, { id: detectedActive.id, label: detectedActive.label });
  }
  const activeModelId = (detectedActive && detectedActive.id) || DEFAULT_ACTIVE_MODEL_ID;

  const catalog = { models: [...modelMap.values()], activeModelId };
  modelCatalogCache.set(catalogKey, { at: Date.now(), value: catalog });
  return { models: catalog.models.map((m) => ({ ...m })), activeModelId };
}

function cleanRawTitle(rawTitle, roadmapItemId = null, roadmapItemIds = []) {
  let clean = rawTitle
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing Roadmap Milestones?\s*(?:\[[^\]]+\]\s*)+/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing Roadmap Milestone\s*(\[[^\]]+\])?\s*/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing\s*/i, '')
    .replace(/^Atomic Project:?\s*/i, '')
    .trim();

  const rmCandidates = [];
  if (Array.isArray(roadmapItemIds)) {
    for (const id of roadmapItemIds) {
      if (typeof id === 'string' && id.trim()) rmCandidates.push(id.trim());
    }
  }
  if (roadmapItemId && typeof roadmapItemId === 'string' && roadmapItemId.trim()) {
    rmCandidates.push(roadmapItemId.trim());
  }
  if (rmCandidates.length > 0) {
    const escapedAlts = rmCandidates.map((id) => id.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('|');
    clean = clean.replace(new RegExp(`^(?:\\[?(?:${escapedAlts})\\]?:?\\s*)+`, 'i'), '').trim();
  }
  // Strip leading numeric issue bracket prefixes (preserving non-issue tags like [webgpu])
  clean = clean.replace(/^(?:\[(?:#|GH-|issue-)?\d+\]\s*)+/i, '').trim();
  clean = clean.replace(/(?:\s*\[(?:#|GH-|issue-)?\d+\])+\s*$/i, '').trim();
  return clean.replace(/^\s*(?:\[\s*\]\s*)+/, '').trim() || rawTitle.trim();
}

/**
 * Resolves all GitHub issue references linked to a roadmap milestone or sub-task
 * in `.solony/ROADMAP.md` as deduplicated ascending `#N` strings.
 *
 * @param {string} canonicalRoot - Canonical repository root directory.
 * @param {string|null|undefined} milestoneId - Roadmap milestone or sub-task ID (e.g. `R10`, `R10.1`).
 * @returns {string[]} Array of canonical `#N` issue identifiers.
 */
export function resolveMilestoneLinkedIssues(canonicalRoot, milestoneId) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (milestoneId === undefined || milestoneId === null) {
    return [];
  }
  if (typeof milestoneId !== 'string') {
    throw new TypeError('CRITICAL: milestoneId must be a string or null when provided.');
  }
  const cleanId = milestoneId.trim();
  if (!cleanId) {
    return [];
  }

  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }

  const wsFile = join(root, '.solony', 'workspace.json');
  const wsConfig = existsSync(wsFile) ? readJsonSafe(wsFile, null) : null;
  const { path: roadmapMdPath } = resolveRoadmapFilePath(root, wsConfig);
  if (!existsSync(roadmapMdPath)) {
    return [];
  }

  const raw = readFileSync(roadmapMdPath, 'utf8').replace(/\0/g, '');
  const parsed = parseRoadmapMarkdown(raw);
  for (const item of parsed) {
    if (item.id === cleanId) {
      const refs = extractIssueReferences(item.title || '');
      if (refs.length > 0) return refs.map((n) => `#${n}`);
      const subNums = new Set();
      for (const st of item.subTasks || []) {
        for (const n of extractIssueReferences(`${st.title || ''} ${st.description || ''}`)) {
          subNums.add(n);
        }
      }
      if (subNums.size > 0) {
        return Array.from(subNums).sort((a, b) => a - b).map((n) => `#${n}`);
      }
      return [];
    }
    for (const st of item.subTasks || []) {
      if (st.id === cleanId) {
        const subRefs = extractIssueReferences(`${st.title || ''} ${st.description || ''}`);
        if (subRefs.length > 0) return subRefs.map((n) => `#${n}`);
        const parentRefs = extractIssueReferences(item.title || '');
        return parentRefs.map((n) => `#${n}`);
      }
    }
  }
  return [];
}

/**
 * Resolves the primary (lowest-numbered) GitHub issue linked to a roadmap milestone.
 *
 * @param {string} canonicalRoot - Canonical repository root directory.
 * @param {string|null|undefined} milestoneId - Roadmap milestone or sub-task ID.
 * @returns {string|null} Canonical `#N` issue string or `null`.
 */
export function resolveMilestoneLinkedIssue(canonicalRoot, milestoneId) {
  const issues = resolveMilestoneLinkedIssues(canonicalRoot, milestoneId);
  return issues.length > 0 ? issues[0] : null;
}

/**
 * Formats a standardized AGY sidebar title such as `[R10][#33][#34] Title`.
 *
 * @param {{ title: string, roadmapItemId?: string|null, roadmapItemIds?: string[]|string|null, issue?: string|null, issues?: string[]|string|null, clusterTitle?: string|null, maxLen?: number }} params
 * @returns {string}
 */
export function formatWorkerSessionTitle(params) {
  if (!params || typeof params !== 'object') {
    throw new TypeError('CRITICAL: params must be a non-null object.');
  }
  if (typeof params.title !== 'string' || !params.title.trim()) {
    throw new TypeError('CRITICAL: params.title must be a non-empty string.');
  }
  if (params.roadmapItemId !== undefined && params.roadmapItemId !== null && typeof params.roadmapItemId !== 'string') {
    throw new TypeError('CRITICAL: params.roadmapItemId must be a string or null.');
  }
  if (params.issue !== undefined && params.issue !== null && typeof params.issue !== 'string') {
    throw new TypeError('CRITICAL: params.issue must be a string or null.');
  }
  if (params.clusterTitle !== undefined && params.clusterTitle !== null && typeof params.clusterTitle !== 'string') {
    throw new TypeError('CRITICAL: params.clusterTitle must be a string or null.');
  }

  const maxLen = typeof params.maxLen === 'number' && params.maxLen > 10 ? params.maxLen : 80;
  const rmFromArray = params.roadmapItemIds !== undefined ? normalizeSessionRoadmapIds(params.roadmapItemIds) : [];
  const rmFromScalar = params.roadmapItemId && params.roadmapItemId.trim() ? [params.roadmapItemId.trim()] : [];
  const rmIds = rmFromArray.length > 0
    ? normalizeSessionRoadmapIds([...rmFromArray, ...rmFromScalar])
    : rmFromScalar;
  const rmId = rmIds.length > 0 ? rmIds[0] : null;
  const issuesFromArray = params.issues !== undefined ? normalizeSessionIssues(params.issues) : [];
  const issuesFromScalar = params.issue ? normalizeSessionIssues(params.issue) : [];
  const resolvedIssues = normalizeSessionIssues([...issuesFromArray, ...issuesFromScalar]);
  const cluster = params.clusterTitle ? params.clusterTitle.trim() : null;

  const baseTitle = cleanRawTitle(params.title, rmId, rmIds);
  const tagParts = [];
  for (const id of rmIds) {
    tagParts.push(`[${id}]`);
  }
  for (const iss of resolvedIssues) {
    tagParts.push(`[${iss}]`);
  }
  if (resolvedIssues.length === 0 && rmIds.length === 0 && cluster) {
    tagParts.push(`[${cluster}]`);
  }

  const prefix = tagParts.length > 0 ? `${tagParts.join('')} ` : '';
  const availableLen = maxLen - prefix.length;
  const truncatedTitle = (availableLen > 3 && baseTitle.length > availableLen)
    ? `${baseTitle.slice(0, availableLen - 1).trim()}…`
    : baseTitle;

  return `${prefix}${truncatedTitle}`.trim();
}

export function syncAnnotationTitle(conversationId, formattedTitle, explicitAnnotationsDir = null) {
  if (typeof conversationId !== 'string' || !conversationId.trim()) {
    throw new TypeError('CRITICAL: conversationId must be a non-empty string.');
  }
  if (typeof formattedTitle !== 'string' || !formattedTitle.trim()) {
    throw new TypeError('CRITICAL: formattedTitle must be a non-empty string.');
  }
  if (explicitAnnotationsDir !== null && typeof explicitAnnotationsDir !== 'string') {
    throw new TypeError('CRITICAL: explicitAnnotationsDir must be a string or null.');
  }

  const convId = conversationId.trim();
  const cleanTitle = formattedTitle.trim().replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const resolvedAnnotDir = (explicitAnnotationsDir && explicitAnnotationsDir.trim())
    ? normalizePath(explicitAnnotationsDir)
    : normalizePath(join(homedir(), '.gemini', 'antigravity', 'annotations'));

  mkdirSync(resolvedAnnotDir, { recursive: true });
  const pbtxtPath = join(resolvedAnnotDir, `${convId}.pbtxt`);

  if (!existsSync(pbtxtPath)) {
    const initialContent = `title:"${cleanTitle}" last_user_view_time:{seconds:${Math.floor(Date.now() / 1000)} nanos:0}\n`;
    writeFileAtomic(pbtxtPath, initialContent);
    return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: true };
  }

  const existingContent = readFileSync(pbtxtPath, 'utf8').replace(/\0/g, '');
  const updatedContent = /title:\s*"((?:[^"\\]|\\.)*)"/.test(existingContent)
    ? existingContent.replace(/title:\s*"((?:[^"\\]|\\.)*)"/, `title:"${cleanTitle}"`)
    : `title:"${cleanTitle}" ${existingContent.trim()}\n`;

  // Skip identical rewrites: they trigger IDE file watchers on every hook call.
  if (updatedContent === existingContent) {
    return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: false };
  }
  writeFileAtomic(pbtxtPath, updatedContent);
  return { annotationTitle: formattedTitle.trim(), pbtxtPath, changed: true };
}

function validateWorkerLaunchPlan(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null object.');
  }
  if (typeof options.title !== 'string' || !options.title.trim()) {
    throw new TypeError('CRITICAL: options.title must be a non-empty string.');
  }

  const executionMode = options.executionMode || 'standard';
  if (!VALID_EXECUTION_MODES.has(executionMode)) {
    throw new TypeError(`CRITICAL: executionMode must be one of: ${[...VALID_EXECUTION_MODES].join(', ')}.`);
  }

  const model = options.model || 'default';
  if (typeof model !== 'string' || !MODEL_ID_REGEX.test(model) || (!model.includes('-') && model !== 'default' && model !== 'pro' && model !== 'flash' && model !== 'flash_lite')) {
    throw new TypeError(`CRITICAL: model must be a valid Antigravity model ID or tier (received "${model}").`);
  }

  const branchStrategy = options.branchStrategy || 'isolated_worktree';
  if (!VALID_BRANCH_STRATEGIES.has(branchStrategy)) {
    throw new TypeError(`CRITICAL: branchStrategy must be one of: ${[...VALID_BRANCH_STRATEGIES].join(', ')}.`);
  }

  const rawIdsInput = options.roadmapItemIds !== undefined ? options.roadmapItemIds : options.milestoneIds;
  const fromArrayMilestones = rawIdsInput !== undefined ? normalizeSessionRoadmapIds(rawIdsInput) : [];
  const rawPrimaryMilestone = (options.milestoneId && typeof options.milestoneId === 'string' && options.milestoneId.trim())
    ? options.milestoneId.trim()
    : ((options.roadmapItemId && typeof options.roadmapItemId === 'string' && options.roadmapItemId.trim())
        ? options.roadmapItemId.trim()
        : null);
  const milestoneIds = fromArrayMilestones.length > 0
    ? normalizeSessionRoadmapIds([...fromArrayMilestones, ...(rawPrimaryMilestone ? [rawPrimaryMilestone] : [])])
    : (rawPrimaryMilestone ? normalizeSessionRoadmapIds([rawPrimaryMilestone]) : []);
  const milestoneId = milestoneIds.length > 0 ? milestoneIds[0] : null;

  if (options.issue !== undefined && options.issue !== null && typeof options.issue !== 'string') {
    throw new TypeError('CRITICAL: options.issue must be a string or null when provided.');
  }
  if (options.issuesExplicit !== undefined && typeof options.issuesExplicit !== 'boolean') {
    throw new TypeError('CRITICAL: options.issuesExplicit must be a boolean when provided.');
  }
  const explicitFromArray = options.issues !== undefined ? normalizeSessionIssues(options.issues) : [];
  const explicitFromScalar = (typeof options.issue === 'string' && options.issue.trim())
    ? normalizeSessionIssues(options.issue)
    : [];
  const explicitIssues = normalizeSessionIssues([...explicitFromArray, ...explicitFromScalar]);
  const milestoneIssues = milestoneIds.length > 0
    ? normalizeSessionIssues(milestoneIds.flatMap((id) => resolveMilestoneLinkedIssues(root, id)))
    : [];
  const titleIssueRefs = extractIssueReferences(options.title).map((n) => `#${n}`);
  const issuesExplicit = options.issuesExplicit === true;
  const resolvedIssues = explicitIssues.length > 0
    ? explicitIssues
    : (issuesExplicit ? [] : (milestoneIssues.length > 0 ? milestoneIssues : titleIssueRefs));
  const resolvedIssue = resolvedIssues.length > 0 ? resolvedIssues[0] : null;

  let customBranch = null;
  if (branchStrategy === 'custom_branch') {
    if (typeof options.customBranch !== 'string' || !options.customBranch.trim()) {
      throw new TypeError('CRITICAL: customBranch is required when branchStrategy is "custom_branch".');
    }
    customBranch = options.customBranch.trim();
  }

  const formattedTitle = formatWorkerSessionTitle({
    title: options.title,
    roadmapItemId: milestoneId,
    roadmapItemIds: milestoneIds,
    issue: resolvedIssue,
    issues: resolvedIssues
  });
  const cleanPromptTitle = cleanRawTitle(options.title, milestoneId, milestoneIds);
  const customInstructions = (options.customInstructions && typeof options.customInstructions === 'string' && options.customInstructions.trim())
    ? options.customInstructions.trim()
    : '';

  return {
    root,
    executionMode,
    model,
    branchStrategy,
    milestoneId,
    milestoneIds,
    issuesExplicit,
    resolvedIssue,
    resolvedIssues,
    customBranch,
    formattedTitle,
    cleanPromptTitle,
    customInstructions
  };
}

function assembleWorkerLaunchResult(plan, worktreeInfo) {
  const modePrefix = plan.executionMode === 'plan'
    ? '/plan '
    : (plan.executionMode === 'goal' ? '/goal ' : (plan.executionMode === 'boost' ? '/boost ' : ''));
  const corePrompt = plan.milestoneIds.length > 1
    ? `Start an Atomic Project addressing Roadmap Milestones [${plan.milestoneIds.join('] [')}] ${plan.cleanPromptTitle}.`
    : (plan.milestoneId
        ? `Start an Atomic Project addressing Roadmap Milestone [${plan.milestoneId}] ${plan.cleanPromptTitle}.`
        : `Start an Atomic Project addressing ${plan.cleanPromptTitle}.`);

  const promptSections = [`${modePrefix}${corePrompt}`];
  if (plan.model !== 'default') promptSections.push(`[Execution Model Preference: ${plan.model}]`);
  if (worktreeInfo.isLinkedWorktree) {
    promptSections.push(`[Worktree Isolation: ${worktreeInfo.worktreePath} on branch ${worktreeInfo.branchName} — commit your changes to ${worktreeInfo.branchName}; leave merging into main to the user via the Solony UI]`);
  }
  promptSections.push('[Solony Progress Reporting: Mandatory — call solony_set_progress when starting work (IN_PROGRESS), at major checkpoints, and upon completion (100, COMPLETED) before concluding.]');
  if (plan.customInstructions) {
    promptSections.push(`\nAdditional Instructions:\n${plan.customInstructions}`);
  }

  return {
    formattedTitle: plan.formattedTitle,
    prompt: promptSections.join('\n'),
    worktree: worktreeInfo,
    launchConfig: {
      milestoneId: plan.milestoneId,
      roadmapItemIds: plan.milestoneIds,
      ...(plan.issuesExplicit ? { issuesExplicit: true } : {}),
      issue: plan.resolvedIssue,
      issues: plan.resolvedIssues,
      executionMode: plan.executionMode,
      model: plan.model,
      branchStrategy: plan.branchStrategy,
      customBranch: plan.customBranch
    }
  };
}

function* ensureCustomBranchWorktreeSteps(root, customBranch) {
  ensureGitExclude(root);
  const slug = customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
  const wtPath = normalizePath(join(root, '.solony', 'worktrees', slug));
  if (existsSync(join(wtPath, '.git'))) {
    const git = yield* gitMetadataSteps(wtPath);
    return { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true, git };
  }
  try {
    cleanupBrokenWorktreeDir(wtPath);
    mkdirSync(dirname(wtPath), { recursive: true });
    try {
      yield { args: ['-C', root, 'worktree', 'prune'], timeoutMs: 20_000 };
    } catch {
      // Non-fatal stale worktree prune error
    }
    yield { args: ['-C', root, 'worktree', 'add', '-B', customBranch, wtPath], pipeStderr: true, timeoutMs: 60_000 };
    const git = yield* gitMetadataSteps(wtPath);
    return { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true, git };
  } catch {
    cleanupBrokenWorktreeDir(wtPath);
    const git = yield* gitMetadataSteps(root);
    return { worktreePath: root, branchName: customBranch, isLinkedWorktree: false, git };
  }
}

/**
 * Validates worker launch options, provisions or reuses the target worktree synchronously, and
 * formats the standardized sidebar title and initial worker prompt.
 * @param {string} canonicalRoot
 * @param {object} options
 * @returns {{ formattedTitle: string, prompt: string, worktree: object, launchConfig: object }}
 */
export function prepareWorkerLaunch(canonicalRoot, options) {
  const plan = validateWorkerLaunchPlan(canonicalRoot, options);
  let worktreeInfo;

  if (plan.branchStrategy === 'isolated_worktree') {
    const wt = ensureRoadmapWorktree(plan.root, plan.milestoneId || 'worker', plan.cleanPromptTitle);
    worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, git: wt.git };
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    ensureGitExclude(plan.root);
    const slug = plan.customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'custom';
    const wtPath = normalizePath(join(plan.root, '.solony', 'worktrees', slug));
    if (existsSync(join(wtPath, '.git'))) {
      worktreeInfo = { worktreePath: wtPath, branchName: plan.customBranch, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
    } else {
      try {
        cleanupBrokenWorktreeDir(wtPath);
        mkdirSync(dirname(wtPath), { recursive: true });
        try {
          execFileSync('git', ['-C', plan.root, 'worktree', 'prune'], GIT_EXEC_OPTS);
        } catch {
          // Non-fatal stale worktree prune error
        }
        execFileSync('git', ['-C', plan.root, 'worktree', 'add', '-B', plan.customBranch, wtPath], GIT_EXEC_OPTS);
        worktreeInfo = { worktreePath: wtPath, branchName: plan.customBranch, isLinkedWorktree: true, git: getGitMetadata(wtPath) };
      } catch {
        cleanupBrokenWorktreeDir(wtPath);
        worktreeInfo = { worktreePath: plan.root, branchName: plan.customBranch, isLinkedWorktree: false, git: getGitMetadata(plan.root) };
      }
    }
  } else {
    const meta = getGitMetadata(plan.root);
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, git: meta };
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo);
}

/**
 * Non-blocking variant of {@link prepareWorkerLaunch} using async `execFile` git steps so
 * `/api/prepare-launch` never stalls the sidecar event loop.
 * @param {string} canonicalRoot
 * @param {object} options
 * @returns {Promise<{ formattedTitle: string, prompt: string, worktree: object, launchConfig: object }>}
 */
export async function prepareWorkerLaunchAsync(canonicalRoot, options) {
  const plan = validateWorkerLaunchPlan(canonicalRoot, options);
  const runner = resolveExecFileFn(options);
  let worktreeInfo;

  if (plan.branchStrategy === 'isolated_worktree') {
    const wt = await ensureRoadmapWorktreeAsync(plan.root, plan.milestoneId || 'worker', plan.cleanPromptTitle, { execFileFn: runner });
    worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree, git: wt.git };
  } else if (plan.branchStrategy === 'custom_branch' && plan.customBranch) {
    worktreeInfo = await runGitStepsAsync(ensureCustomBranchWorktreeSteps(plan.root, plan.customBranch), runner);
  } else {
    const meta = await getGitMetadataAsync(plan.root, { execFileFn: runner });
    worktreeInfo = { worktreePath: plan.root, branchName: meta.branch, isLinkedWorktree: false, git: meta };
  }

  return assembleWorkerLaunchResult(plan, worktreeInfo);
}


/**
 * Builds an actionable prompt instructing a worker session to merge the base branch into its
 * feature branch, resolve all merge conflicts, run the test suite, and commit the merge resolution.
 * @param {object} sessionData Session metadata record
 * @param {string} errorMessage Merge error/conflict message
 * @param {{ baseBranch?: string }} [options={}]
 * @returns {string}
 */
export function buildConflictResolutionPrompt(sessionData, errorMessage, options = {}) {
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a non-null plain object.');
  }
  if (typeof errorMessage !== 'string' || !errorMessage.trim()) {
    throw new TypeError('CRITICAL: errorMessage must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  const branchName = (typeof sessionData.git?.branch === 'string' && sessionData.git.branch.trim())
    ? sessionData.git.branch.trim()
    : 'feature branch';
  const worktreePath = (typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : (typeof sessionData.workspaceRoot === 'string' && sessionData.workspaceRoot.trim() ? sessionData.workspaceRoot.trim() : '');

  let cleanError = errorMessage.trim();
  if (cleanError.startsWith('{') && cleanError.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleanError);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        cleanError = parsed.error.trim();
      }
    } catch {
      // Keep original string if not valid JSON
    }
  }

  const locationClause = worktreePath
    ? `in your checkout at '${worktreePath}' on branch '${branchName}'`
    : `on branch '${branchName}'`;

  return [
    `Merging branch '${branchName}' into '${baseBranch}' failed in the Solony UI with a merge conflict:`,
    cleanError,
    '',
    `Please resolve this merge conflict ${locationClause}:`,
    `1. Run \`git merge ${baseBranch}\` in ${worktreePath ? `'${worktreePath}'` : 'your branch checkout'} to bring the latest '${baseBranch}' commits into '${branchName}'.`,
    `2. Inspect and resolve all merge conflicts so both the upstream '${baseBranch}' changes and your '${branchName}' changes are preserved cleanly.`,
    `3. Run \`npm test\` to verify all unit tests pass after the merge resolution.`,
    `4. Stage and commit the merge resolution on '${branchName}'. Do NOT merge into '${baseBranch}' directly — leave final merging to the user via the Solony UI.`
  ].join('\n');
}

/**
 * Builds an actionable prompt instructing a worker session to review, test, and commit
 * uncommitted changes in its own worktree before merging.
 * @param {object} sessionData Session metadata record
 * @param {string} errorMessage Error message explaining the dirty worktree state
 * @param {{ baseBranch?: string }} [options={}]
 * @returns {string}
 */
export function buildDirtyWorktreeCommitPrompt(sessionData, errorMessage, options = {}) {
  if (!sessionData || typeof sessionData !== 'object' || Array.isArray(sessionData)) {
    throw new TypeError('CRITICAL: sessionData must be a non-null plain object.');
  }
  if (typeof errorMessage !== 'string' || !errorMessage.trim()) {
    throw new TypeError('CRITICAL: errorMessage must be a non-empty string.');
  }
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a non-null plain object.');
  }
  const baseBranch = (typeof options.baseBranch === 'string' && options.baseBranch.trim())
    ? options.baseBranch.trim()
    : 'main';
  const branchName = (typeof sessionData.git?.branch === 'string' && sessionData.git.branch.trim())
    ? sessionData.git.branch.trim()
    : 'feature branch';
  const worktreePath = (typeof sessionData.worktreePath === 'string' && sessionData.worktreePath.trim())
    ? sessionData.worktreePath.trim()
    : (typeof sessionData.workspaceRoot === 'string' && sessionData.workspaceRoot.trim() ? sessionData.workspaceRoot.trim() : '');

  let cleanError = errorMessage.trim();
  if (cleanError.startsWith('{') && cleanError.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleanError);
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        cleanError = parsed.error.trim();
      }
    } catch {
      // Keep original string if not valid JSON
    }
  }

  const locationClause = worktreePath
    ? `in your checkout at '${worktreePath}' on branch '${branchName}'`
    : `on branch '${branchName}'`;

  return [
    `Merging branch '${branchName}' into '${baseBranch}' could not proceed because your worker worktree has uncommitted changes:`,
    cleanError,
    '',
    `Please commit your worktree changes ${locationClause}:`,
    `1. Inspect uncommitted files with \`git status\` in ${worktreePath ? `'${worktreePath}'` : 'your branch checkout'}.`,
    `2. Run \`npm test\` to verify all tests pass.`,
    `3. Stage and commit your completed changes onto '${branchName}'. Do NOT merge into '${baseBranch}' directly — leave merging to the user via the Solony UI.`
  ].join('\n');
}
