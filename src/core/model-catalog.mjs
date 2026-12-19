import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Antigravity model discovery (live Language Server RPC primary, binary scan and curated
 * static fallback), 8-minute TTL catalog cache, canonical `[model:<tag>]` mapping,
 * and tag-to-model-ID resolution (`resolveModelIdForTag`).
 */

/** Cache TTL for discovered Antigravity model catalogs (8 minutes, within 5-10 min cadence). */
export const MODEL_CATALOG_TTL_MS = 8 * 60 * 1000;

const LS_MODEL_CONFIG_RPC_PATH = '/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData';
const DEFAULT_LS_REQUEST_TIMEOUT_MS = 2500;

/** Current Antigravity catalog used only as a last-resort fallback when live LS and binary scan are unavailable. */
export const DEFAULT_AGY_MODELS = [
  { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)', badge: 'New' },
  { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)', badge: 'New' },
  { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)', badge: 'New' },
  { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)', badge: 'New' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
  { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
  { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
  { id: 'gemini-helium-high', label: 'Gemini Helium (High)', badge: 'New' },
  { id: 'gemini-helium-xhigh', label: 'Gemini Helium (XHigh)', badge: 'New' },
  { id: 'gemini-helium-medium', label: 'Gemini Helium (Medium)', badge: 'New' },
  { id: 'gemini-helium-low', label: 'Gemini Helium (Low)', badge: 'New' },
  { id: 'gemini-4-hydrogen-high', label: 'Gemini Hydrogen (High)' },
  { id: 'gemini-4-hydrogen-xhigh', label: 'Gemini Hydrogen (XHigh)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini Hydrogen (Medium)' },
  { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
  { id: 'gemini-pro-orchestrator-neon', label: 'Orchestrator (Neon)', badge: 'New' },
  { id: 'gemini-pro-orchestrator', label: 'Orchestrator (Carbon)', badge: 'New' },
  { id: 'claude-opus-5-5-low', label: 'Claude Opus 5.5 (Low)' },
  { id: 'claude-opus-5-5-medium', label: 'Claude Opus 5.5 (Medium)' },
  { id: 'claude-opus-5-5-high', label: 'Claude Opus 5.5 (High)' },
  { id: 'claude-sonnet-5-5-low', label: 'Claude Sonnet 5.5 (Low)' },
  { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 (Medium)' },
  { id: 'claude-sonnet-5-5-high', label: 'Claude Sonnet 5.5 (High)' }
];

/**
 * Retired/legacy Antigravity models retained solely for resolving and displaying existing
 * issue tags (e.g. `model:argon`, `model:flash`, `model:gpt-oss`) without showing them
 * as new-selection choices in the picker.
 */
export const LEGACY_AGY_MODELS = [
  { id: 'gemini-pro-orchestrator-argon', label: 'Orchestrator (Argon)' },
  { id: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
  { id: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
  { id: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
  { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
  { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
  { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
  { id: 'claude-opus-5-5-max', label: 'Claude Opus 5.5 (Max)' },
  { id: 'claude-sonnet-5-5-max', label: 'Claude Sonnet 5.5 (Max)' },
  { id: 'openai/gpt-oss-120b-maas', label: 'GPT-OSS 120B (Medium)' }
];

/** Fallback active model id used when no `Model Selection` change is found in brain logs. */
export const DEFAULT_ACTIVE_MODEL_ID = 'gemini-4-hydrogen-medium';

const MODEL_TAG_SYNTAX_RE = /^[a-z0-9](?:[a-z0-9._/@-]*[a-z0-9])?$/;
const EFFORT_TIERS = ['medium', 'high', 'xhigh', 'max', 'low'];
const EFFORT_SUFFIX_RE = /^([a-z0-9-]+)-(low|medium|high|xhigh|max)$/;
const BINARY_MODEL_LABEL_RE = /(?:(?:Gemini\s+(?:[3-9](?:\.[0-9]+)?\s+[A-Za-z]+|Neon|Carbon|Helium|Hydrogen|Argon|Flash|Pro)|Claude\s+(?:Opus|Sonnet)\s+\d+(?:\.\d+)?|GPT-OSS\s+120B)\s+\((?:Low|Medium|High|XHigh|Max)\)|Orchestrator\s+\((?:Neon|Carbon|Hydrogen|Argon|Helium|Claude\s+(?:Opus|Sonnet)\s+\d+(?:\.\d+)?)\))/g;

let cachedBinaryModels = { key: '', models: [] };
let cachedActiveBrainModel = { key: '', model: null };
/** @type {{ at: number, value: { models: Array<{ id: string, label: string, badge?: string }>, activeModelId: string, source: string } } | null} */
let cachedLiveCatalog = null;
const modelCatalogCache = new Map();

/**
 * Clears all in-memory model catalog caches used by {@link discoverAvailableModels}
 * and {@link discoverAvailableModelsAsync}.
 * @returns {void}
 */
export function clearModelCatalogCache() {
  modelCatalogCache.clear();
  cachedLiveCatalog = null;
  cachedActiveBrainModel = { key: '', model: null };
}

/**
 * Converts a human-readable Antigravity model label (e.g. `Gemini 4 Carbon (Medium)`,
 * `Gemini Helium (High)`, `Orchestrator (Neon)`) into its canonical CLI model ID.
 * @param {string} label
 * @returns {string|null}
 */
export function labelToModelId(label) {
  if (typeof label !== 'string' || !label.trim()) return null;
  const clean = label.trim();
  if (/^GPT-OSS\s+120B/i.test(clean)) return 'openai/gpt-oss-120b-maas';
  const orchMatch = clean.match(/^Orchestrator\s*\(([A-Za-z0-9._ -]+)\)$/i);
  if (orchMatch) {
    const variant = orchMatch[1].trim().toLowerCase().replace(/\./g, '-').replace(/\s+/g, '-');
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
 * `gemini-4-carbon-medium` -> `Gemini Carbon (Medium)`, `gemini-helium-high` -> `Gemini Helium (High)`).
 * Looks up `availableModels` first, then `DEFAULT_AGY_MODELS`, then `LEGACY_AGY_MODELS`,
 * then formats unknown IDs cleanly.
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
  for (const list of [availableModels, DEFAULT_AGY_MODELS, LEGACY_AGY_MODELS]) {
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

  const geminiVersionedMatch = clean.match(/^gemini-([0-9.]+)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/i);
  if (geminiVersionedMatch) {
    const variant = geminiVersionedMatch[2]
      .split('-')
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
    const tier = tierMap[geminiVersionedMatch[3].toLowerCase()] || geminiVersionedMatch[3];
    return `Gemini ${geminiVersionedMatch[1]} ${variant} (${tier})`;
  }

  const geminiUnversionedMatch = clean.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/i);
  if (geminiUnversionedMatch) {
    const variant = geminiUnversionedMatch[1]
      .split('-')
      .filter(Boolean)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
    const tier = tierMap[geminiUnversionedMatch[2].toLowerCase()] || geminiUnversionedMatch[2];
    return `Gemini ${variant} (${tier})`;
  }

  return clean;
}

/**
 * Parses model labels from raw `language_server.exe` binary text, supporting both versioned
 * and unversioned Gemini names, Claude models, and Orchestrator variants.
 * @param {string} rawContent
 * @returns {Array<{ id: string, label: string }>}
 */
export function parseBinaryModelLabels(rawContent) {
  if (typeof rawContent !== 'string') {
    throw new TypeError('CRITICAL: rawContent must be a string.');
  }
  const seen = new Set();
  const found = [];
  for (const match of rawContent.matchAll(BINARY_MODEL_LABEL_RE)) {
    const label = match[0].trim();
    const id = labelToModelId(label);
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ id, label });
  }
  return found;
}

/**
 * Parses the JSON response from Antigravity Language Server's
 * `/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData` RPC.
 * @param {Record<string, unknown>} payload
 * @returns {{ models: Array<{ id: string, label: string, badge?: string }>, defaultModelId: string|null }}
 */
export function parseLanguageServerModelConfig(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new TypeError('CRITICAL: Language Server model config payload must be a plain object.');
  }
  if (!Array.isArray(payload.clientModelConfigs)) {
    throw new TypeError('CRITICAL: Language Server payload.clientModelConfigs must be an Array.');
  }

  const placeholderToId = new Map();
  const seenIds = new Set();
  /** @type {Array<{ id: string, label: string, badge?: string }>} */
  const rawModels = [];

  for (const entry of payload.clientModelConfigs) {
    if (!entry || typeof entry !== 'object' || entry.disabled === true) continue;
    const label = typeof entry.label === 'string' ? entry.label.trim() : '';
    const explicitId = typeof entry.modelId === 'string' ? entry.modelId.trim() : '';
    const id = explicitId || (label ? labelToModelId(label) : null);
    if (!id) continue;

    const placeholder = entry.modelOrAlias && typeof entry.modelOrAlias.model === 'string'
      ? entry.modelOrAlias.model.trim()
      : '';
    if (placeholder && !placeholderToId.has(placeholder)) {
      placeholderToId.set(placeholder, id);
    }

    const lowerId = id.toLowerCase();
    if (seenIds.has(lowerId)) continue;
    seenIds.add(lowerId);

    const modelObj = { id, label: label || formatModelDisplayLabel(id, []) || id };
    if (typeof entry.tagTitle === 'string' && entry.tagTitle.trim()) {
      modelObj.badge = entry.tagTitle.trim();
    }
    rawModels.push(modelObj);
  }

  // Respect Antigravity's `clientModelSorts` order when provided
  let models = rawModels;
  if (Array.isArray(payload.clientModelSorts) && payload.clientModelSorts.length > 0) {
    const sortGroups = Array.isArray(payload.clientModelSorts[0]?.groups)
      ? payload.clientModelSorts[0].groups
      : [];
    const labelRank = new Map();
    let rank = 0;
    for (const group of sortGroups) {
      if (!group || !Array.isArray(group.modelLabels)) continue;
      for (const lbl of group.modelLabels) {
        if (typeof lbl === 'string' && lbl.trim() && !labelRank.has(lbl.trim().toLowerCase())) {
          labelRank.set(lbl.trim().toLowerCase(), rank++);
        }
      }
    }
    if (labelRank.size > 0) {
      models = [...rawModels].sort((a, b) => {
        const ra = labelRank.has(a.label.toLowerCase()) ? labelRank.get(a.label.toLowerCase()) : Number.MAX_SAFE_INTEGER;
        const rb = labelRank.has(b.label.toLowerCase()) ? labelRank.get(b.label.toLowerCase()) : Number.MAX_SAFE_INTEGER;
        return ra - rb;
      });
    }
  }

  const defaultPlaceholder = payload.defaultOverrideModelConfig?.modelOrAlias?.model;
  const defaultModelId = (typeof defaultPlaceholder === 'string' && placeholderToId.get(defaultPlaceholder.trim())) || null;

  return { models, defaultModelId };
}

function parseLsHostPort(rawAddress) {
  const clean = rawAddress.trim();
  const hasExplicitScheme = /^https?:\/\//i.test(clean);
  const url = new URL(hasExplicitScheme ? clean : `http://${clean}`);
  const hostname = url.hostname;
  const port = url.port ? Number(url.port) : (url.protocol === 'https:' ? 443 : 80);
  if (!hostname || !Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`CRITICAL: Invalid Antigravity LS address '${rawAddress}'.`);
  }
  const schemes = hasExplicitScheme
    ? [url.protocol.replace(/:$/, '').toLowerCase()]
    : ['http', 'https'];
  return { hostname, port, schemes };
}

function postJsonRequest(scheme, hostname, port, path, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const mod = scheme === 'https' ? https : http;
    const req = mod.request(
      {
        hostname,
        port,
        path,
        method: 'POST',
        timeout: timeoutMs,
        ...(scheme === 'https' ? { rejectUnauthorized: false } : {}),
        headers
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => resolve({ statusCode: res.statusCode || 0, body: data }));
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

/**
 * Queries the running Antigravity Language Server for live model configuration.
 * Returns `null` gracefully when LS env vars are absent or the RPC is unreachable.
 *
 * @param {{ lsAddress?: string|null, csrfToken?: string|null, timeoutMs?: number, requestFn?: Function }} [options={}]
 * @returns {Promise<{ models: Array<{ id: string, label: string, badge?: string }>, defaultModelId: string|null, source: 'language_server' }|null>}
 */
export async function fetchLiveLanguageServerModelsAsync(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.lsAddress !== undefined && options.lsAddress !== null && typeof options.lsAddress !== 'string') {
    throw new TypeError('CRITICAL: options.lsAddress must be a string or null.');
  }
  if (options.csrfToken !== undefined && options.csrfToken !== null && typeof options.csrfToken !== 'string') {
    throw new TypeError('CRITICAL: options.csrfToken must be a string or null.');
  }
  if (options.timeoutMs !== undefined && (typeof options.timeoutMs !== 'number' || !Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)) {
    throw new TypeError('CRITICAL: options.timeoutMs must be a positive finite number.');
  }
  if (options.requestFn !== undefined && typeof options.requestFn !== 'function') {
    throw new TypeError('CRITICAL: options.requestFn must be a function when provided.');
  }

  const rawAddress = options.lsAddress !== undefined
    ? options.lsAddress
    : (process.env.ANTIGRAVITY_LS_ADDRESS || null);
  const csrfToken = options.csrfToken !== undefined
    ? options.csrfToken
    : (process.env.ANTIGRAVITY_CSRF_TOKEN || null);

  if (!rawAddress || !rawAddress.trim()) {
    return null;
  }

  let parsedAddr;
  try {
    parsedAddr = parseLsHostPort(rawAddress);
  } catch {
    return null;
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_LS_REQUEST_TIMEOUT_MS;
  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    ...(csrfToken && csrfToken.trim() ? { 'X-Codeium-Csrf-Token': csrfToken.trim() } : {})
  };
  const body = '{}';
  const requester = options.requestFn || postJsonRequest;

  for (const scheme of parsedAddr.schemes) {
    try {
      const resp = await requester(scheme, parsedAddr.hostname, parsedAddr.port, LS_MODEL_CONFIG_RPC_PATH, headers, body, timeoutMs);
      if (!resp || resp.statusCode < 200 || resp.statusCode >= 300 || typeof resp.body !== 'string') {
        continue;
      }
      const json = JSON.parse(resp.body);
      const parsed = parseLanguageServerModelConfig(json);
      if (parsed.models.length > 0) {
        return {
          models: parsed.models,
          defaultModelId: parsed.defaultModelId,
          source: 'language_server'
        };
      }
    } catch {
      // Try next scheme or fall back to binary/static catalog
    }
  }
  return null;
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

function scanBinaryModels(binPath) {
  if (!binPath || !existsSync(binPath)) return [];
  try {
    const st = statSync(binPath);
    const cacheKey = `${binPath}:${st.mtimeMs}:${st.size}`;
    if (cachedBinaryModels.key !== cacheKey) {
      const raw = readFileSync(binPath, 'latin1');
      cachedBinaryModels = { key: cacheKey, models: parseBinaryModelLabels(raw) };
    }
    return cachedBinaryModels.models.map((m) => ({ ...m }));
  } catch {
    return [];
  }
}

function resolveDefaultBinaryAndBrain(options) {
  const defaultBin = process.env.ANTIGRAVITY_AGENTAPI_EXE || (
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'resources', 'bin', 'language_server.exe')
      : ''
  );
  const binPath = options.binaryPath !== undefined ? options.binaryPath : defaultBin;
  const resolvedBrainDir = options.brainDir !== undefined
    ? options.brainDir
    : join(homedir(), '.gemini', 'antigravity', 'brain');
  return { binPath, resolvedBrainDir };
}

function finalizeDiscoveredCatalog(baseModels, source, resolvedBrainDir, defaultModelId = null, allowAppendActive = true) {
  const modelMap = new Map(baseModels.map((m) => [m.id, { ...m }]));
  const detectedActive = detectActiveModelFromBrain(resolvedBrainDir);

  let activeModelId = defaultModelId || DEFAULT_ACTIVE_MODEL_ID;
  if (detectedActive) {
    // Map unversioned brain label IDs (e.g. `gemini-neon-high`) onto live catalog IDs (`gemini-4-neon-high`)
    let matchedId = null;
    if (modelMap.has(detectedActive.id)) {
      matchedId = detectedActive.id;
    } else {
      try {
        const resolved = resolveModelIdForTag(detectedActive.id, [...modelMap.values()], { includeLegacy: false });
        if (resolved && modelMap.has(resolved)) {
          matchedId = resolved;
        }
      } catch {
        matchedId = null;
      }
    }
    if (matchedId) {
      activeModelId = matchedId;
    } else {
      activeModelId = detectedActive.id;
      if (allowAppendActive && !modelMap.has(detectedActive.id)) {
        modelMap.set(detectedActive.id, { id: detectedActive.id, label: detectedActive.label });
      }
    }
  } else if (defaultModelId && modelMap.has(defaultModelId)) {
    activeModelId = defaultModelId;
  } else if (!modelMap.has(activeModelId) && baseModels.length > 0) {
    activeModelId = baseModels[0].id;
  }

  return { models: [...modelMap.values()], activeModelId, source };
}

/**
 * Dynamically discovers available Antigravity models synchronously from cached live LS data,
 * the installed binary, and active brain logs (falling back to `DEFAULT_AGY_MODELS`).
 *
 * @param {{ binaryPath?: string|null, brainDir?: string|null, forceRefresh?: boolean, refresh?: boolean, nowMs?: number }} [options={}]
 * @returns {{ models: Array<{ id: string, label: string, badge?: string }>, activeModelId: string, source?: string }}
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
  if (options.forceRefresh !== undefined && typeof options.forceRefresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.forceRefresh must be a boolean when provided.');
  }
  if (options.refresh !== undefined && typeof options.refresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.refresh must be a boolean when provided.');
  }
  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  const forceRefresh = Boolean(options.forceRefresh || options.refresh);
  const hasCustomOverrides = options.binaryPath !== undefined || options.brainDir !== undefined;

  if (!forceRefresh && !hasCustomOverrides && cachedLiveCatalog && nowMs - cachedLiveCatalog.at < MODEL_CATALOG_TTL_MS) {
    return {
      models: cachedLiveCatalog.value.models.map((m) => ({ ...m })),
      activeModelId: cachedLiveCatalog.value.activeModelId,
      source: cachedLiveCatalog.value.source
    };
  }

  const { binPath, resolvedBrainDir } = resolveDefaultBinaryAndBrain(options);
  const catalogKey = `sync|${binPath || ''}|${resolvedBrainDir || ''}`;
  if (!forceRefresh) {
    const cachedCatalog = modelCatalogCache.get(catalogKey);
    if (cachedCatalog && nowMs - cachedCatalog.at < MODEL_CATALOG_TTL_MS) {
      return {
        models: cachedCatalog.value.models.map((m) => ({ ...m })),
        activeModelId: cachedCatalog.value.activeModelId,
        source: cachedCatalog.value.source
      };
    }
  }

  const binaryModels = scanBinaryModels(binPath);
  const baseModels = binaryModels.length > 0 ? binaryModels : DEFAULT_AGY_MODELS;
  const source = binaryModels.length > 0 ? 'binary' : 'static';
  const catalog = finalizeDiscoveredCatalog(baseModels, source, resolvedBrainDir, null, true);

  modelCatalogCache.set(catalogKey, { at: nowMs, value: catalog });
  return {
    models: catalog.models.map((m) => ({ ...m })),
    activeModelId: catalog.activeModelId,
    source: catalog.source
  };
}

/**
 * Dynamically discovers available Antigravity models asynchronously:
 * 1. Primary: Live Antigravity Language Server (`GetCascadeModelConfigData`) — replaces stale models.
 * 2. Fallback: Installed `language_server.exe` binary scan — replaces stale defaults.
 * 3. Last resort: `DEFAULT_AGY_MODELS`.
 *
 * Results are cached in memory for {@link MODEL_CATALOG_TTL_MS} (8 minutes) unless `forceRefresh`/`refresh` is true.
 *
 * @param {{
 *   forceRefresh?: boolean,
 *   refresh?: boolean,
 *   lsAddress?: string|null,
 *   csrfToken?: string|null,
 *   timeoutMs?: number,
 *   requestFn?: Function,
 *   binaryPath?: string|null,
 *   brainDir?: string|null,
 *   nowMs?: number
 * }} [options={}]
 * @returns {Promise<{ models: Array<{ id: string, label: string, badge?: string }>, activeModelId: string, source: string }>}
 */
export async function discoverAvailableModelsAsync(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.forceRefresh !== undefined && typeof options.forceRefresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.forceRefresh must be a boolean when provided.');
  }
  if (options.refresh !== undefined && typeof options.refresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.refresh must be a boolean when provided.');
  }
  if (options.binaryPath !== undefined && options.binaryPath !== null && typeof options.binaryPath !== 'string') {
    throw new TypeError('CRITICAL: options.binaryPath must be a string or null.');
  }
  if (options.brainDir !== undefined && options.brainDir !== null && typeof options.brainDir !== 'string') {
    throw new TypeError('CRITICAL: options.brainDir must be a string or null.');
  }
  if (options.nowMs !== undefined && (typeof options.nowMs !== 'number' || !Number.isFinite(options.nowMs))) {
    throw new TypeError('CRITICAL: options.nowMs must be a finite number when provided.');
  }

  const nowMs = options.nowMs !== undefined ? options.nowMs : Date.now();
  const forceRefresh = Boolean(options.forceRefresh || options.refresh);
  const { binPath, resolvedBrainDir } = resolveDefaultBinaryAndBrain(options);
  const effectiveLsAddr = options.lsAddress !== undefined
    ? (options.lsAddress || '')
    : (process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const catalogKey = `async|${effectiveLsAddr}|${binPath || ''}|${resolvedBrainDir || ''}`;

  if (!forceRefresh) {
    const cached = modelCatalogCache.get(catalogKey);
    if (cached && nowMs - cached.at < MODEL_CATALOG_TTL_MS) {
      return {
        models: cached.value.models.map((m) => ({ ...m })),
        activeModelId: cached.value.activeModelId,
        source: cached.value.source
      };
    }
  } else {
    cachedActiveBrainModel = { key: '', model: null };
  }

  let catalog = null;
  if (options.lsAddress !== null) {
    const live = await fetchLiveLanguageServerModelsAsync({
      ...(options.lsAddress !== undefined ? { lsAddress: options.lsAddress } : {}),
      ...(options.csrfToken !== undefined ? { csrfToken: options.csrfToken } : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      ...(options.requestFn !== undefined ? { requestFn: options.requestFn } : {})
    });
    if (live && live.models.length > 0) {
      // Do not append retired brain models into the live LS picker catalog
      catalog = finalizeDiscoveredCatalog(live.models, 'language_server', resolvedBrainDir, live.defaultModelId, false);
    }
  }

  if (!catalog) {
    const binaryModels = scanBinaryModels(binPath);
    const baseModels = binaryModels.length > 0 ? binaryModels : DEFAULT_AGY_MODELS;
    const source = binaryModels.length > 0 ? 'binary' : 'static';
    catalog = finalizeDiscoveredCatalog(baseModels, source, resolvedBrainDir, null, true);
  }

  modelCatalogCache.set(catalogKey, { at: nowMs, value: catalog });
  const hasCustomOverrides = options.binaryPath !== undefined || options.brainDir !== undefined || options.lsAddress !== undefined || options.requestFn !== undefined;
  if (!hasCustomOverrides && catalog.source === 'language_server') {
    cachedLiveCatalog = { at: nowMs, value: catalog };
  }

  return {
    models: catalog.models.map((m) => ({ ...m })),
    activeModelId: catalog.activeModelId,
    source: catalog.source
  };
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
  const geminiVersionedMatch = lower.match(/^gemini-(\d+(?:\.\d+)*)-([a-z0-9-]+)-(low|medium|high|xhigh|max)$/);
  if (geminiVersionedMatch) {
    return {
      id,
      lower,
      kind: 'tiered',
      vendor: 'gemini',
      family: geminiVersionedMatch[2],
      version: parseVersionTuple(geminiVersionedMatch[1]),
      effort: geminiVersionedMatch[3]
    };
  }
  const geminiUnversionedMatch = lower.match(/^gemini-([a-z][a-z0-9-]*)-(low|medium|high|xhigh|max)$/);
  if (geminiUnversionedMatch) {
    return {
      id,
      lower,
      kind: 'tiered',
      vendor: 'gemini',
      family: geminiUnversionedMatch[1],
      version: [0],
      effort: geminiUnversionedMatch[2]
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

function resolveTagAgainstEntries(normalized, parsedEntries) {
  if (parsedEntries.length === 0) return null;

  // 1. Exact model ID match (including underscore -> hyphen normalized label tags such as `model:gemini_neon_medium`)
  const dashNormalized = normalized.replace(/_/g, '-');
  const exact = parsedEntries.find((entry) => entry.lower === normalized)
    || (dashNormalized !== normalized ? parsedEntries.find((entry) => entry.lower === dashNormalized) : null);
  if (exact) {
    return exact.id;
  }

  // 2. Orchestrator & GPT-OSS aliases
  if (dashNormalized === 'orchestrator' || dashNormalized === 'orchestrator-carbon') {
    const orch = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === 'carbon');
    return orch ? orch.id : null;
  }
  if (dashNormalized.startsWith('orchestrator-')) {
    const targetVariant = dashNormalized.slice('orchestrator-'.length);
    const orchVar = parsedEntries.find((e) => e.kind === 'orchestrator' && e.variant === targetVariant);
    return orchVar ? orchVar.id : null;
  }
  if (dashNormalized === 'gpt-oss' || dashNormalized === 'gpt-oss-120b') {
    const gpt = parsedEntries.find((e) => e.kind === 'gpt-oss');
    return gpt ? gpt.id : null;
  }

  // 3. Family + optional effort tier aliases (e.g. `hydrogen`, `helium-high`, `claude-opus-high`, `gemini_neon_medium`)
  let baseFamily = dashNormalized;
  let requestedEffort = null;
  const effortMatch = dashNormalized.match(EFFORT_SUFFIX_RE);
  if (effortMatch) {
    baseFamily = effortMatch[1];
    requestedEffort = effortMatch[2];
  }

  let vendorFilter = null;
  const geminiVersionedMatch = baseFamily.match(/^gemini-(\d+(?:[.-]\d+)*)-([a-z0-9-]+)$/);
  const claudeVersionedMatch = baseFamily.match(/^claude-([a-z0-9]+)-(\d+(?:[.-]\d+)*)$/);
  let requestedVersion = null;
  if (geminiVersionedMatch) {
    vendorFilter = 'gemini';
    requestedVersion = parseVersionTuple(geminiVersionedMatch[1]);
    baseFamily = geminiVersionedMatch[2];
  } else if (claudeVersionedMatch) {
    vendorFilter = 'claude';
    requestedVersion = parseVersionTuple(claudeVersionedMatch[2]);
    baseFamily = claudeVersionedMatch[1];
  } else if (baseFamily.startsWith('gemini-') && baseFamily.length > 7) {
    vendorFilter = 'gemini';
    baseFamily = baseFamily.slice(7);
  } else if (baseFamily.startsWith('claude-') && baseFamily.length > 7) {
    vendorFilter = 'claude';
    baseFamily = baseFamily.slice(7);
  }

  const familyCandidates = parsedEntries.filter((entry) => (
    entry.kind === 'tiered' &&
    entry.family === baseFamily &&
    (!vendorFilter || entry.vendor === vendorFilter) &&
    (!requestedVersion || compareVersionTuples(entry.version, requestedVersion) === 0)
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
 * Resolves a `model:<tag>` shorthand alias (e.g. `'neon'`, `'helium-high'`, `'carbon'`,
 * `'hydrogen-xhigh'`, `'opus-high'`, `'orchestrator-neon'`) or exact model ID
 * (`'gemini-4-carbon-medium'`, `'gemini-helium-medium'`) to a canonical model ID in `availableModels`.
 * Falls back to `LEGACY_AGY_MODELS` when `opts.includeLegacy !== false` so existing issues
 * with retired tags (`model:argon`, `model:flash`, `model:gpt-oss`) still resolve cleanly.
 *
 * @param {string} tag
 * @param {Array<{ id: string, label?: string }>} [availableModels=DEFAULT_AGY_MODELS]
 * @param {{ includeLegacy?: boolean }} [opts={}]
 * @returns {string|null} Matching model ID or `null` when no model matches `tag`.
 */
export function resolveModelIdForTag(tag, availableModels = DEFAULT_AGY_MODELS, opts = {}) {
  const normalized = normalizeRawModelTag(tag);
  if (!Array.isArray(availableModels)) {
    throw new TypeError('CRITICAL: availableModels must be an Array when provided.');
  }
  if (opts !== null && typeof opts !== 'object') {
    throw new TypeError('CRITICAL: opts must be a plain object when provided.');
  }
  if (normalized === 'default') {
    return 'default';
  }
  if (availableModels.length === 0) {
    return null;
  }

  const parsedEntries = availableModels.map(parseStructuredModelEntry).filter(Boolean);
  const direct = resolveTagAgainstEntries(normalized, parsedEntries);
  if (direct) {
    return direct;
  }

  if (opts?.includeLegacy !== false) {
    const legacyEntries = LEGACY_AGY_MODELS.map(parseStructuredModelEntry).filter(Boolean);
    return resolveTagAgainstEntries(normalized, legacyEntries);
  }
  return null;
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
        const defaultResolved = resolveModelIdForTag(entry.family, availableModels, { includeLegacy: false });
        if (defaultResolved) {
          tags[entry.family] = defaultResolved;
        }
        for (const tier of EFFORT_TIERS) {
          const tierTag = `${entry.family}-${tier}`;
          const tierResolved = resolveModelIdForTag(tierTag, availableModels, { includeLegacy: false });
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
 * (synchronous). Leverages the 8-minute catalog cache unless `options.refresh === true`.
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

/**
 * Asynchronous version of {@link getAvailableModelsCatalog} that queries the live Antigravity
 * Language Server first before falling back to binary/static discovery.
 *
 * @param {{
 *   refresh?: boolean,
 *   forceRefresh?: boolean,
 *   lsAddress?: string|null,
 *   csrfToken?: string|null,
 *   requestFn?: Function,
 *   binaryPath?: string|null,
 *   brainDir?: string|null
 * }} [options={}]
 * @returns {Promise<{ activeModelId: string, canonicalTags: Record<string, string>, models: Array<{ id: string, label: string, badge?: string }>, source: string }>}
 */
export async function getAvailableModelsCatalogAsync(options = {}) {
  if (options === null || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('CRITICAL: options must be a plain object when provided.');
  }
  if (options.refresh !== undefined && typeof options.refresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.refresh must be a boolean when provided.');
  }
  if (options.forceRefresh !== undefined && typeof options.forceRefresh !== 'boolean') {
    throw new TypeError('CRITICAL: options.forceRefresh must be a boolean when provided.');
  }
  const forceRefresh = Boolean(options.refresh || options.forceRefresh);
  if (forceRefresh) {
    clearModelCatalogCache();
  }
  const { models, activeModelId, source } = await discoverAvailableModelsAsync({
    forceRefresh,
    ...(options.lsAddress !== undefined ? { lsAddress: options.lsAddress } : {}),
    ...(options.csrfToken !== undefined ? { csrfToken: options.csrfToken } : {}),
    ...(options.requestFn !== undefined ? { requestFn: options.requestFn } : {}),
    ...(options.binaryPath !== undefined ? { binaryPath: options.binaryPath } : {}),
    ...(options.brainDir !== undefined ? { brainDir: options.brainDir } : {})
  });
  return {
    activeModelId,
    canonicalTags: buildCanonicalModelTags(models),
    models,
    source
  };
}
