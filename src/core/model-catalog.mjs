import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Antigravity model discovery, 30s catalog cache, canonical `[model:<tag>]` mapping,
 * and tag-to-model-ID resolution (`resolveModelIdForTag`).
 */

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

const MODEL_CATALOG_TTL_MS = 30_000;
const MODEL_TAG_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
const EFFORT_TIERS = ['medium', 'high', 'xhigh', 'max', 'low'];
const EFFORT_SUFFIX_RE = /^([a-z0-9-]+)-(low|medium|high|xhigh|max)$/;

let cachedBinaryModels = { key: '', models: [] };
let cachedActiveBrainModel = { key: '', model: null };
const modelCatalogCache = new Map();

/**
 * Clears the 30s model catalog cache used by {@link discoverAvailableModels}.
 * @returns {void}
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

function parseVersionTuple(rawVersion) {
  return String(rawVersion || '')
    .split(/[.-]/)
    .filter(Boolean)
    .map((part) => Number.parseInt(part, 10) || 0);
}

function compareVersionTuples(a, b) {
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const va = a[i] || 0;
    const vb = b[i] || 0;
    if (va !== vb) return va - vb;
  }
  return 0;
}

function parseStructuredModelEntry(model) {
  if (!model || typeof model !== 'object' || typeof model.id !== 'string' || !model.id.trim()) {
    return null;
  }
  const id = model.id.trim();
  const lower = id.toLowerCase();

  if (lower === 'gemini-pro-orchestrator') {
    return { id, lower, kind: 'orchestrator', variant: 'carbon', family: 'orchestrator', version: [1], effort: null };
  }
  const orchMatch = lower.match(/^gemini-pro-orchestrator-([a-z0-9-]+)$/);
  if (orchMatch) {
    return { id, lower, kind: 'orchestrator', variant: orchMatch[1], family: `orchestrator-${orchMatch[1]}`, version: [1], effort: null };
  }
  if (lower.startsWith('openai/gpt-oss')) {
    return { id, lower, kind: 'gpt-oss', family: 'gpt-oss', version: [1], effort: 'medium' };
  }
  const geminiMatch = lower.match(/^gemini-(\d+(?:\.\d+)*)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/);
  if (geminiMatch) {
    return {
      id,
      lower,
      kind: 'tiered',
      vendor: 'gemini',
      family: geminiMatch[2],
      version: parseVersionTuple(geminiMatch[1]),
      effort: geminiMatch[3]
    };
  }
  const claudeMatch = lower.match(/^claude-([a-z0-9]+)-(\d+(?:-\d+)*)-(low|medium|high|xhigh|max)$/);
  if (claudeMatch) {
    return {
      id,
      lower,
      kind: 'tiered',
      vendor: 'claude',
      family: claudeMatch[1],
      version: parseVersionTuple(claudeMatch[2]),
      effort: claudeMatch[3]
    };
  }
  return { id, lower, kind: 'other', family: null, version: [0], effort: null };
}

function normalizeRawModelTag(tag) {
  if (typeof tag !== 'string' || !tag.trim()) {
    throw new TypeError('CRITICAL: tag must be a non-empty string.');
  }
  let clean = tag.trim();
  const bracketMatch = clean.match(/^\[\s*model:\s*([^\]]+?)\s*\]$/i);
  if (bracketMatch) {
    clean = bracketMatch[1].trim();
  }
  const lower = clean.toLowerCase();
  if (!MODEL_TAG_SYNTAX_RE.test(lower)) {
    throw new Error(`CRITICAL: Invalid model tag '${tag}'. Expected alphanumeric model id or canonical tag.`);
  }
  return lower;
}

/**
 * Resolves a roadmap `[model:<tag>]` shorthand alias (e.g. `'hydrogen'`, `'carbon'`, `'argon'`,
 * `'flash'`, `'hydrogen-high'`, `'opus-max'`, `'orchestrator'`) or exact model ID
 * (`'gemini-4-carbon-medium'`) to a canonical model ID in `availableModels`.
 * Family-only aliases default to `Medium` on the latest discovered family version.
 *
 * @param {string} tag
 * @param {Array<{ id: string, label?: string }>} [availableModels=DEFAULT_AGY_MODELS]
 * @returns {string|null} Matching model ID or `null` when no model matches `tag`.
 */
export function resolveModelIdForTag(tag, availableModels = DEFAULT_AGY_MODELS) {
  const normalized = normalizeRawModelTag(tag);
  if (!Array.isArray(availableModels)) {
    throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
  }
  if (normalized === 'default') {
    return 'default';
  }
  if (availableModels.length === 0) {
    return null;
  }

  const parsedEntries = availableModels.map(parseStructuredModelEntry).filter(Boolean);

  // 1. Exact model ID match
  const exact = parsedEntries.find((entry) => entry.lower === normalized);
  if (exact) {
    return exact.id;
  }

  // 2. Orchestrator & GPT-OSS aliases
  if (normalized === 'orchestrator' || normalized === 'orchestrator-carbon') {
    const orch = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === 'carbon');
    return orch ? orch.id : null;
  }
  if (normalized.startsWith('orchestrator-')) {
    const targetVariant = normalized.slice('orchestrator-'.length);
    const orchVar = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === targetVariant);
    return orchVar ? orchVar.id : null;
  }
  if (normalized === 'gpt-oss' || normalized === 'gpt-oss-120b') {
    const gpt = parsedEntries.find((e) => e.kind === 'gpt-oss');
    return gpt ? gpt.id : null;
  }

  // 3. Family + optional effort tier aliases (e.g. `hydrogen`, `hydrogen-high`, `claude-opus-max`)
  let baseFamily = normalized;
  let requestedEffort = null;
  const effortMatch = normalized.match(EFFORT_SUFFIX_RE);
  if (effortMatch) {
    baseFamily = effortMatch[1];
    requestedEffort = effortMatch[2];
  }

  let vendorFilter = null;
  if (baseFamily.startsWith('gemini-') && baseFamily.length > 7) {
    vendorFilter = 'gemini';
    baseFamily = baseFamily.slice(7);
  } else if (baseFamily.startsWith('claude-') && baseFamily.length > 7) {
    vendorFilter = 'claude';
    baseFamily = baseFamily.slice(7);
  }

  const familyCandidates = parsedEntries.filter((entry) => (
    entry.kind === 'tiered' &&
    entry.family === baseFamily &&
    (!vendorFilter || entry.vendor === vendorFilter)
  ));
  if (familyCandidates.length === 0) {
    return null;
  }

  if (requestedEffort) {
    const withEffort = familyCandidates.filter((entry) => entry.effort === requestedEffort);
    if (withEffort.length === 0) {
      return null;
    }
    withEffort.sort((a, b) => compareVersionTuples(b.version, a.version));
    return withEffort[0].id;
  }

  // Default to Medium in the latest discovered version of this family
  let latestVersion = familyCandidates[0].version;
  for (let i = 1; i < familyCandidates.length; i += 1) {
    if (compareVersionTuples(familyCandidates[i].version, latestVersion) > 0) {
      latestVersion = familyCandidates[i].version;
    }
  }
  const latestPool = familyCandidates.filter((entry) => compareVersionTuples(entry.version, latestVersion) === 0);
  for (const preferredEffort of EFFORT_TIERS) {
    const hit = latestPool.find((entry) => entry.effort === preferredEffort);
    if (hit) return hit.id;
  }
  return latestPool[0].id;
}

/**
 * Builds the canonical `[model:<tag>]` shorthand map (`tag -> modelId`) for `availableModels`.
 *
 * @param {Array<{ id: string, label?: string }>} [availableModels=DEFAULT_AGY_MODELS]
 * @returns {Record<string, string>}
 */
export function buildCanonicalModelTags(availableModels = DEFAULT_AGY_MODELS) {
  if (!Array.isArray(availableModels)) {
    throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
  }
  /** @type {Record<string, string>} */
  const tags = {};
  const parsedEntries = availableModels.map(parseStructuredModelEntry).filter(Boolean);
  const seenFamilies = new Set();

  for (const entry of parsedEntries) {
    if (entry.kind === 'orchestrator') {
      const key = entry.variant === 'carbon' ? 'orchestrator' : `orchestrator-${entry.variant}`;
      if (!tags[key]) tags[key] = entry.id;
    } else if (entry.kind === 'gpt-oss') {
      if (!tags['gpt-oss']) tags['gpt-oss'] = entry.id;
    } else if (entry.kind === 'tiered' && entry.family) {
      if (!seenFamilies.has(entry.family)) {
        seenFamilies.add(entry.family);
        const defaultResolved = resolveModelIdForTag(entry.family, availableModels);
        if (defaultResolved) {
          tags[entry.family] = defaultResolved;
        }
        for (const tier of EFFORT_TIERS) {
          const tierTag = `${entry.family}-${tier}`;
          const tierResolved = resolveModelIdForTag(tierTag, availableModels);
          if (tierResolved) {
            tags[tierTag] = tierResolved;
          }
        }
      }
    }
  }
  tags.default = 'default';
  return tags;
}

/**
 * Returns the full Antigravity model catalog with `activeModelId`, `canonicalTags`, and `models`
 * (used by the `solony_get_available_models` MCP tool). Leverages the 30s catalog cache unless
 * `options.refresh === true`.
 *
 * @param {{ refresh?: boolean, binaryPath?: string|null, brainDir?: string|null }} [options={}]
 * @returns {{ activeModelId: string, canonicalTags: Record<string, string>, models: Array<{ id: string, label: string, badge?: string }> }}
 */
export function getAvailableModelsCatalog(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.refresh !== undefined && typeof options.refresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.refresh must be a boolean when provided.');
  }
  if (options.refresh === true) {
    clearModelCatalogCache();
  }
  const { models, activeModelId } = discoverAvailableModels({
    ...(options.binaryPath !== undefined ? { binaryPath: options.binaryPath } : {}),
    ...(options.brainDir !== undefined ? { brainDir: options.brainDir } : {})
  });
  return {
    activeModelId,
    canonicalTags: buildCanonicalModelTags(models),
    models
  };
}
