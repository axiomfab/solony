import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { readJsonSafe, writeFileAtomic, writeJsonAtomic } from './fs-atomic.mjs';
import { cleanPromptText } from './brain-inspector.mjs';
import { ensureGitExclude, ensureRoadmapWorktree, getGitMetadata, normalizePath } from './git-resolver.mjs';
import { extractIssueReferences, normalizeSessionIssues } from './github-issues.mjs';
import { parseRoadmapMarkdown, resolveRoadmapFilePath } from './roadmap-markdown.mjs';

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
let cachedResolvedProjectId = '';
const MODEL_CATALOG_TTL_MS = 30_000;
const modelCatalogCache = new Map();

/**
 * Clears the 30s model catalog cache used by discoverAvailableModels.
 */
export function clearModelCatalogCache() {
  modelCatalogCache.clear();
  cachedActiveBrainModel = { key: '', model: null };
}

function labelToModelId(label) {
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

function cleanRawTitle(rawTitle, roadmapItemId = null) {
  let clean = rawTitle
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing Roadmap Milestone\s*(\[[^\]]+\])?\s*/i, '')
    .replace(/^(?:\/(?:plan|goal|boost)\s+)?Start an Atomic Project addressing\s*/i, '')
    .replace(/^Atomic Project:?\s*/i, '')
    .trim();

  if (roadmapItemId) {
    const escapedRm = roadmapItemId.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
    clean = clean.replace(new RegExp(`^\\[?${escapedRm}\\]?:?\\s*`, 'i'), '').trim();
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
 * @param {{ title: string, roadmapItemId?: string|null, issue?: string|null, issues?: string[]|string|null, clusterTitle?: string|null, maxLen?: number }} params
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
  const rmId = params.roadmapItemId ? params.roadmapItemId.trim() : null;
  const issuesFromArray = params.issues !== undefined ? normalizeSessionIssues(params.issues) : [];
  const issuesFromScalar = params.issue ? normalizeSessionIssues(params.issue) : [];
  const resolvedIssues = normalizeSessionIssues([...issuesFromArray, ...issuesFromScalar]);
  const cluster = params.clusterTitle ? params.clusterTitle.trim() : null;

  const baseTitle = cleanRawTitle(params.title, rmId);
  const tagParts = [];
  if (rmId) tagParts.push(`[${rmId}]`);
  for (const iss of resolvedIssues) {
    tagParts.push(`[${iss}]`);
  }
  if (resolvedIssues.length === 0 && !rmId && cluster) {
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

export function prepareWorkerLaunch(canonicalRoot, options) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot);
  if (!existsSync(root)) {
    throw new Error(`CRITICAL: canonicalRoot does not exist: '${root}'.`);
  }
  if (!options || typeof options !== 'object') {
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

  const milestoneId = (options.milestoneId && typeof options.milestoneId === 'string' && options.milestoneId.trim())
    ? options.milestoneId.trim()
    : null;

  if (options.issue !== undefined && options.issue !== null && typeof options.issue !== 'string') {
    throw new TypeError('CRITICAL: options.issue must be a string or null when provided.');
  }
  const explicitFromArray = options.issues !== undefined ? normalizeSessionIssues(options.issues) : [];
  const explicitFromScalar = (typeof options.issue === 'string' && options.issue.trim())
    ? normalizeSessionIssues(options.issue)
    : [];
  const explicitIssues = normalizeSessionIssues([...explicitFromArray, ...explicitFromScalar]);
  const milestoneIssues = milestoneId ? resolveMilestoneLinkedIssues(root, milestoneId) : [];
  const titleIssueRefs = extractIssueReferences(options.title).map((n) => `#${n}`);
  const resolvedIssues = explicitIssues.length > 0
    ? explicitIssues
    : (milestoneIssues.length > 0 ? milestoneIssues : titleIssueRefs);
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
    issue: resolvedIssue,
    issues: resolvedIssues
  });
  const cleanPromptTitle = cleanRawTitle(options.title, milestoneId);
  let worktreeInfo = { worktreePath: root, branchName: 'main', isLinkedWorktree: false };

  if (branchStrategy === 'isolated_worktree') {
    const wt = ensureRoadmapWorktree(root, milestoneId || 'worker', cleanPromptTitle);
    worktreeInfo = { worktreePath: wt.worktreePath, branchName: wt.branchName, isLinkedWorktree: wt.isLinkedWorktree };
  } else if (branchStrategy === 'custom_branch' && customBranch) {
    ensureGitExclude(root);
    const slug = customBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);
    const wtPath = normalizePath(join(root, '.solony', 'worktrees', slug));
    if (existsSync(join(wtPath, '.git'))) {
      worktreeInfo = { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true };
    } else {
      try {
        mkdirSync(dirname(wtPath), { recursive: true });
        try {
          execFileSync('git', ['-C', root, 'worktree', 'prune'], GIT_EXEC_OPTS);
        } catch {
          // Non-fatal stale worktree prune error
        }
        execFileSync('git', ['-C', root, 'worktree', 'add', '-B', customBranch, wtPath], GIT_EXEC_OPTS);
        worktreeInfo = { worktreePath: wtPath, branchName: customBranch, isLinkedWorktree: true };
      } catch {
        worktreeInfo = { worktreePath: root, branchName: customBranch, isLinkedWorktree: false };
      }
    }
  } else {
    const meta = getGitMetadata(root);
    worktreeInfo = { worktreePath: root, branchName: meta.branch, isLinkedWorktree: false };
  }

  const modePrefix = executionMode === 'plan'
    ? '/plan '
    : (executionMode === 'goal' ? '/goal ' : (executionMode === 'boost' ? '/boost ' : ''));
  const corePrompt = milestoneId
    ? `Start an Atomic Project addressing Roadmap Milestone [${milestoneId}] ${cleanPromptTitle}.`
    : `Start an Atomic Project addressing ${cleanPromptTitle}.`;

  const promptSections = [`${modePrefix}${corePrompt}`];
  if (model !== 'default') promptSections.push(`[Execution Model Preference: ${model}]`);
  if (worktreeInfo.isLinkedWorktree) {
    promptSections.push(`[Worktree Isolation: ${worktreeInfo.worktreePath} on branch ${worktreeInfo.branchName} — commit your changes to ${worktreeInfo.branchName}; leave merging into main to the user via the Solony UI]`);
  }
  promptSections.push('[Solony Progress Reporting: Mandatory — call solony_set_progress when starting work (IN_PROGRESS), at major checkpoints, and upon completion (100, COMPLETED) before concluding.]');
  if (options.customInstructions && typeof options.customInstructions === 'string' && options.customInstructions.trim()) {
    promptSections.push(`\nAdditional Instructions:\n${options.customInstructions.trim()}`);
  }

  return {
    formattedTitle,
    prompt: promptSections.join('\n'),
    worktree: worktreeInfo,
    launchConfig: { milestoneId, issue: resolvedIssue, issues: resolvedIssues, executionMode, model, branchStrategy, customBranch }
  };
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

function wrapAgentApiExecError(err) {
  const structured = findStructuredJsonError(err?.stdout) || findStructuredJsonError(err?.stderr);
  if (structured) {
    const cleanErr = new Error(structured);
    cleanErr.stdout = err.stdout;
    cleanErr.stderr = err.stderr;
    return cleanErr;
  }
  return err;
}

/**
 * Executes `agentapi new-conversation` with automatic project ID recovery (when the sidecar
 * lacks ANTIGRAVITY_PROJECT_ID or receives a PermissionDenied project_id mismatch), syncs the
 * sidebar `.pbtxt` title, and optionally pre-seeds the `.solony/sessions/<id>.json` record.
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
  if (options.execFn !== undefined && typeof options.execFn !== 'function') {
    throw new TypeError('CRITICAL: options.execFn must be a function when provided.');
  }

  const resolvedModel = (options.model && options.model.trim()) ? options.model.trim() : 'default';
  const resolvedTitle = (options.title && options.title.trim()) ? options.title.trim() : '';
  const execRunner = options.execFn || execFileSync;

  const args = ['new-conversation'];
  if (resolvedModel && resolvedModel !== 'default') {
    args.push('--model', resolvedModel);
  }
  if (resolvedTitle) {
    args.push('--title', resolvedTitle);
  }
  if (options.message.trimStart().startsWith('-')) {
    args.push('--');
  }
  args.push(options.message);

  const env = { ...process.env };
  const initialProjectId = (options.projectId && options.projectId.trim())
    ? options.projectId.trim()
    : (env.ANTIGRAVITY_PROJECT_ID || cachedResolvedProjectId || '');
  if (initialProjectId) {
    env.ANTIGRAVITY_PROJECT_ID = initialProjectId;
  }

  const exe = env.ANTIGRAVITY_AGENTAPI_EXE;
  const file = exe || 'agentapi';
  const execArgs = exe ? ['agentapi', ...args] : args;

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
    const match = combined.match(/source project_id\s+\\?"([^"\\]+)\\?"\s+does not match target project_id/i);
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

  const newConvId =
    parsed?.conversationId ||
    parsed?.response?.newConversation?.conversationId ||
    parsed?.response?.newConversation?.conversation_id ||
    parsed?.response?.conversationId ||
    parsed?.response?.conversation_id ||
    null;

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
        const git = existsSync(wtPath) ? getGitMetadata(wtPath) : { branch: prep.worktree?.branchName || 'main', uncommittedFiles: 0, lastCommit: '' };
        const nowIso = new Date().toISOString();
        const initialLastPrompt = cleanPromptText(options.message);
        const record = {
          conversationId: newConvId,
          tier: 'ATOMIC',
          title: prep.rawTitle || resolvedTitle,
          summary: resolvedTitle || prep.rawTitle || `Session ${newConvId.slice(0, 8)}`,
          annotationTitle: resolvedTitle,
          ...(initialLastPrompt ? { lastPrompt: initialLastPrompt } : {}),
          roadmapItemId: prep.launchConfig?.milestoneId || null,
          clusterId: null,
          issue: prep.launchConfig?.issue || null,
          issues: Array.isArray(prep.launchConfig?.issues)
            ? prep.launchConfig.issues
            : (prep.launchConfig?.issue ? [prep.launchConfig.issue] : []),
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
        writeJsonAtomic(sessFile, record);
      }
    } catch {
      // Non-fatal session pre-seed error
    }
  }

  return parsed;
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

  const env = { ...process.env };
  const initialProjectId = (options.projectId && options.projectId.trim())
    ? options.projectId.trim()
    : (env.ANTIGRAVITY_PROJECT_ID || cachedResolvedProjectId || '');
  if (initialProjectId) {
    env.ANTIGRAVITY_PROJECT_ID = initialProjectId;
  }

  const exe = env.ANTIGRAVITY_AGENTAPI_EXE;
  const file = exe || 'agentapi';
  const execArgs = exe ? ['agentapi', ...args] : args;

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
    const match = combined.match(/source project_id\s+\\?"([^"\\]+)\\?"\s+does not match target project_id/i);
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

  if (options.canonicalRoot && options.canonicalRoot.trim() && existsSync(options.canonicalRoot.trim())) {
    try {
      const root = normalizePath(options.canonicalRoot.trim());
      const sessFile = join(root, '.solony', 'sessions', `${convId}.json`);
      if (existsSync(sessFile)) {
        const existing = readJsonSafe(sessFile, null);
        if (existing && typeof existing === 'object') {
          writeJsonAtomic(sessFile, {
            ...existing,
            isWorking: true,
            lastEvent: (typeof options.lastEvent === 'string' && options.lastEvent.trim())
              ? options.lastEvent.trim()
              : 'Resolving merge conflict',
            updatedAt: new Date().toISOString()
          });
        }
      }
    } catch {
      // Non-fatal session update error
    }
  }

  return parsed;
}
