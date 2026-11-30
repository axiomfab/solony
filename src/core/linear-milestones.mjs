import { chmodSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readJsonSafe, writeJsonAtomic } from './fs-atomic.mjs';
import { normalizePath } from './git-resolver.mjs';
import { getRepoRemoteInfo } from './github-issues.mjs';
import { getWorkspaceConfig } from './initializers.mjs';

export const LINEAR_GRAPHQL_ENDPOINT = 'https://api.linear.app/graphql';
export const LINEAR_MILESTONES_CACHE_TTL_MS = 5 * 60 * 1000;
export const LINEAR_CATALOG_CACHE_TTL_MS = 2 * 60 * 1000;
export const LINEAR_GRAPHQL_TIMEOUT_MS = 10_000;
export const LINEAR_ISSUES_PAGE_SIZE = 100;
export const LINEAR_MAX_ISSUE_PAGES = 20;

const GITHUB_ISSUE_URL_RE = /^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/issues\/([1-9]\d*)(?:[/?#].*)?$/i;

const LINEAR_PROJECTS_QUERY = `
query SolonyLinearProjects($after: String) {
  projects(first: 100, after: $after) {
    nodes {
      id
      name
      slugId
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`;

const LINEAR_PROJECT_ISSUES_QUERY = `
query SolonyLinearProjectIssues($projectId: String!, $after: String) {
  project(id: $projectId) {
    id
    projectMilestones(first: 100) {
      nodes {
        id
        name
        sortOrder
        targetDate
      }
    }
    issues(first: 100, after: $after) {
      nodes {
        id
        identifier
        url
        projectMilestone {
          id
          name
          sortOrder
          targetDate
        }
        attachments(first: 20) {
          nodes {
            url
            sourceType
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

const LINEAR_CATALOG_QUERY = `
query SolonyLinearCatalog {
  teams(first: 100) {
    nodes {
      id
      key
      name
    }
  }
  projects(first: 100) {
    nodes {
      id
      name
      slugId
      state
      teams(first: 20) {
        nodes {
          id
          key
          name
        }
      }
    }
  }
}
`;

/** @type {Map<string, { snapshot: object, projectKey: string, fetchedAtMs: number }>} */
const milestonesMemoryCache = new Map();
/** @type {Map<string, Promise<object|null>>} */
const inflightRefreshes = new Map();
/** @type {Map<string, { catalog: object, fetchedAtMs: number }>} */
const catalogMemoryCache = new Map();

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Resolves the user-level credentials file path strictly outside any Git repository:
 * `~/.gemini/antigravity/plugin_data/solony/credentials.json` (overridable via `options.filePath`
 * or `SOLONY_CREDENTIALS_PATH` for tests).
 *
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {string}
 */
export function resolveCredentialsFilePath(options = {}) {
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
  if (typeof env.SOLONY_CREDENTIALS_PATH === 'string' && env.SOLONY_CREDENTIALS_PATH.trim()) {
    return env.SOLONY_CREDENTIALS_PATH.trim();
  }
  return join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'solony', 'credentials.json');
}

/**
 * Returns a non-reversible masked preview of an API key suitable for UI status display.
 *
 * @param {string} apiKey
 * @returns {string}
 */
export function maskApiKey(apiKey) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty string.');
  }
  const clean = apiKey.trim();
  if (clean.length <= 8) {
    return '••••';
  }
  const prefix = clean.startsWith('lin_api_') && clean.length >= 14
    ? clean.slice(0, 8)
    : clean.slice(0, 4);
  const suffix = clean.slice(-4);
  return `${prefix}••••${suffix}`;
}

/**
 * Resolves the Linear Personal API Key from user-level `credentials.json` first,
 * falling back to `process.env.LINEAR_API_KEY`.
 * Internal helper — never expose the returned `apiKey` to HTTP API responses.
 *
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {{ apiKey: string|null, source: 'config'|'env'|null }}
 */
export function getLinearApiKey(options = {}) {
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const opts = options || {};
  const filePath = resolveCredentialsFilePath(opts);
  const raw = readJsonSafe(filePath, null);
  const storedKey = isPlainObject(raw) && isPlainObject(raw.linear) && typeof raw.linear.apiKey === 'string'
    ? raw.linear.apiKey.trim()
    : '';
  if (storedKey) {
    return { apiKey: storedKey, source: 'config' };
  }
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const envKey = typeof env.LINEAR_API_KEY === 'string' ? env.LINEAR_API_KEY.trim() : '';
  if (envKey) {
    return { apiKey: envKey, source: 'env' };
  }
  return { apiKey: null, source: null };
}

/**
 * Returns safe, non-secret Linear credential status metadata for `/api/state` and Settings UI.
 * Never includes the raw API key.
 *
 * @param {{ filePath?: string, env?: Record<string, string|undefined> }} [options={}]
 * @returns {{ hasLinearApiKey: boolean, source: 'config'|'env'|null, maskedKey: string|null }}
 */
export function getLinearCredentialStatus(options = {}) {
  const opts = options || {};
  const { apiKey, source } = getLinearApiKey(opts);
  const status = {
    hasLinearApiKey: Boolean(apiKey),
    source,
    maskedKey: apiKey ? maskApiKey(apiKey) : null
  };
  if (apiKey && source === 'config') {
    const filePath = resolveCredentialsFilePath(opts);
    const raw = readJsonSafe(filePath, null);
    const v = isPlainObject(raw) && isPlainObject(raw.linear) && isPlainObject(raw.linear.verification)
      ? raw.linear.verification
      : null;
    if (v) {
      status.verification = {
        viewerName: typeof v.viewerName === 'string' && v.viewerName.trim() ? v.viewerName.trim() : null,
        organizationName: typeof v.organizationName === 'string' && v.organizationName.trim() ? v.organizationName.trim() : null,
        canRead: Boolean(v.canRead),
        canWrite: Boolean(v.canWrite),
        verifiedAt: typeof v.verifiedAt === 'string' && v.verifiedAt.trim() ? v.verifiedAt.trim() : null
      };
    }
  }
  return status;
}

function sanitizeVerificationMetadata(verification) {
  if (!isPlainObject(verification)) return null;
  return {
    viewerName: typeof verification.viewerName === 'string' && verification.viewerName.trim()
      ? verification.viewerName.trim()
      : null,
    organizationName: typeof verification.organizationName === 'string' && verification.organizationName.trim()
      ? verification.organizationName.trim()
      : null,
    canRead: Boolean(verification.canRead),
    canWrite: Boolean(verification.canWrite),
    verifiedAt: typeof verification.verifiedAt === 'string' && verification.verifiedAt.trim()
      ? verification.verifiedAt.trim()
      : new Date().toISOString()
  };
}

/**
 * Atomically saves or clears the user-level Linear Personal API Key in
 * `~/.gemini/antigravity/plugin_data/solony/credentials.json` (never inside any Git repo).
 * Pass `null` to remove the stored key.
 *
 * @param {string|null} apiKey
 * @param {{ filePath?: string, env?: Record<string, string|undefined>, verification?: object|null }} [options={}]
 * @returns {{ hasLinearApiKey: boolean, source: 'config'|'env'|null, maskedKey: string|null, verification?: object }}
 */
export function setLinearApiKey(apiKey, options = {}) {
  if (apiKey !== null && (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey))) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty single-line string or null.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const opts = options || {};
  const filePath = resolveCredentialsFilePath(opts);
  const existing = readJsonSafe(filePath, null);
  const next = isPlainObject(existing) ? { ...existing } : {};

  if (apiKey === null) {
    if (isPlainObject(next.linear)) {
      const nextLinear = { ...next.linear };
      delete nextLinear.apiKey;
      delete nextLinear.updatedAt;
      delete nextLinear.verification;
      if (Object.keys(nextLinear).length > 0) {
        next.linear = nextLinear;
      } else {
        delete next.linear;
      }
    }
  } else {
    const existingLinear = isPlainObject(next.linear) ? next.linear : {};
    const verification = sanitizeVerificationMetadata(opts.verification);
    next.linear = {
      ...existingLinear,
      apiKey: apiKey.trim(),
      updatedAt: new Date().toISOString(),
      ...(verification ? { verification } : {})
    };
    if (!verification) {
      delete next.linear.verification;
    }
  }

  writeJsonAtomic(filePath, next);
  try {
    chmodSync(filePath, 0o600);
  } catch {
    // Non-POSIX filesystems (e.g. Windows) may ignore POSIX chmod bits
  }

  clearLinearCatalogCache();

  return getLinearCredentialStatus(opts);
}

/**
 * Parses a GitHub issue attachment URL (`https://github.com/<owner>/<repo>/issues/<number>`).
 * Returns `null` when the URL is not a GitHub issue URL.
 *
 * @param {string} url
 * @returns {{ owner: string, repo: string, slug: string, issueNumber: number }|null}
 */
export function parseGitHubIssueAttachmentUrl(url) {
  if (typeof url !== 'string') {
    throw new TypeError('CRITICAL: url must be a string.');
  }
  const trimmed = url.trim();
  if (!trimmed) return null;
  const match = trimmed.match(GITHUB_ISSUE_URL_RE);
  if (!match) return null;
  const owner = match[1];
  const repo = match[2];
  const issueNumber = Number.parseInt(match[3], 10);
  if (!Number.isInteger(issueNumber) || issueNumber < 1) return null;
  return {
    owner,
    repo,
    slug: `${owner}/${repo}`.toLowerCase(),
    issueNumber
  };
}

/**
 * Comparator for Linear milestones: `sortOrder` ascending (numeric), then `targetDate` ascending
 * (nulls last), then `name` ascending.
 *
 * @param {object|null|undefined} a
 * @param {object|null|undefined} b
 * @returns {number}
 */
export function compareLinearMilestones(a, b) {
  const hasA = isPlainObject(a) && typeof a.name === 'string' && a.name.trim().length > 0;
  const hasB = isPlainObject(b) && typeof b.name === 'string' && b.name.trim().length > 0;
  if (hasA !== hasB) return hasA ? -1 : 1;
  if (!hasA && !hasB) return 0;

  const orderA = typeof a.sortOrder === 'number' && Number.isFinite(a.sortOrder) ? a.sortOrder : Number.POSITIVE_INFINITY;
  const orderB = typeof b.sortOrder === 'number' && Number.isFinite(b.sortOrder) ? b.sortOrder : Number.POSITIVE_INFINITY;
  if (orderA !== orderB) return orderA - orderB;

  const dateA = typeof a.targetDate === 'string' && a.targetDate.trim() ? a.targetDate.trim() : null;
  const dateB = typeof b.targetDate === 'string' && b.targetDate.trim() ? b.targetDate.trim() : null;
  if (dateA !== dateB) {
    if (dateA && dateB) return dateA.localeCompare(dateB);
    return dateA ? -1 : 1;
  }

  return a.name.trim().localeCompare(b.name.trim(), undefined, { sensitivity: 'base' });
}

function normalizeMilestoneNode(node) {
  if (!isPlainObject(node)) return null;
  const id = typeof node.id === 'string' && node.id.trim() ? node.id.trim() : null;
  const name = typeof node.name === 'string' && node.name.trim() ? node.name.trim() : null;
  if (!id || !name) return null;
  const sortOrder = typeof node.sortOrder === 'number' && Number.isFinite(node.sortOrder)
    ? node.sortOrder
    : 0;
  const targetDate = typeof node.targetDate === 'string' && node.targetDate.trim()
    ? node.targetDate.trim()
    : null;
  return { id, name, sortOrder, targetDate };
}

/**
 * Builds a deterministic `githubIssueNumber -> milestone` mapping from Linear project metadata
 * and issues, matching GitHub issue attachments against `repoInfo` (`owner/repo`).
 *
 * @param {{
 *   project?: { id?: string, name?: string, slugId?: string }|null,
 *   milestones?: Array<object>,
 *   issues?: Array<object>
 * }} projectData
 * @param {{ owner: string, repo: string }} repoInfo
 * @param {{ fetchedAtMs?: number }} [options={}]
 * @returns {{
 *   schemaVersion: number,
 *   repoSlug: string,
 *   project: { id: string|null, name: string|null, slugId: string|null },
 *   milestones: Array<{ id: string, name: string, sortOrder: number, targetDate: string|null }>,
 *   issueMap: Record<string, { milestoneId: string, milestoneName: string, sortOrder: number, targetDate: string|null, linearIdentifier: string|null, linearUrl: string|null }>,
 *   fetchedAt: string,
 *   fetchedAtMs: number
 * }}
 */
export function buildMilestoneIssueMap(projectData, repoInfo, options = {}) {
  if (!isPlainObject(projectData)) {
    throw new TypeError('CRITICAL: projectData must be a non-null plain object.');
  }
  if (!isPlainObject(repoInfo) || typeof repoInfo.owner !== 'string' || !repoInfo.owner.trim() || typeof repoInfo.repo !== 'string' || !repoInfo.repo.trim()) {
    throw new TypeError('CRITICAL: repoInfo must be a plain object with non-empty owner and repo strings.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }

  const targetSlug = `${repoInfo.owner.trim()}/${repoInfo.repo.trim()}`.toLowerCase();
  const milestonesById = new Map();

  const rawMilestones = Array.isArray(projectData.milestones) ? projectData.milestones : [];
  for (const m of rawMilestones) {
    const norm = normalizeMilestoneNode(m);
    if (norm) milestonesById.set(norm.id, norm);
  }

  const rawIssues = Array.isArray(projectData.issues) ? projectData.issues : [];
  const issueMap = {};

  for (const issue of rawIssues) {
    if (!isPlainObject(issue)) continue;
    const rawMilestone = isPlainObject(issue.projectMilestone)
      ? normalizeMilestoneNode(issue.projectMilestone)
      : (typeof issue.milestoneId === 'string' && milestonesById.has(issue.milestoneId)
          ? milestonesById.get(issue.milestoneId)
          : null);
    if (!rawMilestone) continue;

    if (!milestonesById.has(rawMilestone.id)) {
      milestonesById.set(rawMilestone.id, rawMilestone);
    }
    const milestone = milestonesById.get(rawMilestone.id);

    const attachmentNodes = Array.isArray(issue.attachments?.nodes)
      ? issue.attachments.nodes
      : (Array.isArray(issue.attachments) ? issue.attachments : []);

    for (const att of attachmentNodes) {
      if (!isPlainObject(att) || typeof att.url !== 'string') continue;
      const parsed = parseGitHubIssueAttachmentUrl(att.url);
      if (!parsed || parsed.slug !== targetSlug) continue;

      const key = String(parsed.issueNumber);
      issueMap[key] = {
        milestoneId: milestone.id,
        milestoneName: milestone.name,
        sortOrder: milestone.sortOrder,
        targetDate: milestone.targetDate,
        linearIdentifier: typeof issue.identifier === 'string' && issue.identifier.trim() ? issue.identifier.trim() : null,
        linearUrl: typeof issue.url === 'string' && issue.url.trim() ? issue.url.trim() : null
      };
    }
  }

  const milestones = Array.from(milestonesById.values()).sort(compareLinearMilestones);
  const fetchedAtMs = typeof options?.fetchedAtMs === 'number' && Number.isFinite(options.fetchedAtMs)
    ? options.fetchedAtMs
    : Date.now();
  const rawProj = isPlainObject(projectData.project) ? projectData.project : {};

  return {
    schemaVersion: 1,
    repoSlug: targetSlug,
    project: {
      id: typeof rawProj.id === 'string' && rawProj.id.trim() ? rawProj.id.trim() : null,
      name: typeof rawProj.name === 'string' && rawProj.name.trim() ? rawProj.name.trim() : null,
      slugId: typeof rawProj.slugId === 'string' && rawProj.slugId.trim() ? rawProj.slugId.trim() : null
    },
    milestones,
    issueMap,
    fetchedAt: new Date(fetchedAtMs).toISOString(),
    fetchedAtMs
  };
}

/**
 * Executes a single Linear GraphQL POST request using built-in `fetch`.
 *
 * @param {string} apiKey
 * @param {string} query
 * @param {object} [variables={}]
 * @param {{ fetchImpl?: Function, endpoint?: string, timeoutMs?: number }} [options={}]
 * @returns {Promise<object>}
 */
export async function executeLinearGraphQl(apiKey, query, variables = {}, options = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty string.');
  }
  if (typeof query !== 'string' || !query.trim()) {
    throw new TypeError('CRITICAL: query must be a non-empty string.');
  }
  if (!isPlainObject(variables)) {
    throw new TypeError('CRITICAL: variables must be a non-null plain object.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }

  const fetchImpl = typeof options?.fetchImpl === 'function' ? options.fetchImpl : globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('CRITICAL: fetch is not available in this Node.js runtime.');
  }

  const endpoint = typeof options?.endpoint === 'string' && options.endpoint.trim()
    ? options.endpoint.trim()
    : LINEAR_GRAPHQL_ENDPOINT;
  const timeoutMs = typeof options?.timeoutMs === 'number' && Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : LINEAR_GRAPHQL_TIMEOUT_MS;

  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: apiKey.trim()
      },
      body: JSON.stringify({ query, variables }),
      ...(controller ? { signal: controller.signal } : {})
    });

    if (!res || !res.ok) {
      const status = res?.status ?? 'unknown';
      let detail = '';
      let graphqlCode = null;
      if (res && typeof res.json === 'function') {
        try {
          const errPayload = await res.json();
          if (isPlainObject(errPayload) && Array.isArray(errPayload.errors) && errPayload.errors.length > 0) {
            const firstErr = errPayload.errors[0];
            const msg = typeof firstErr?.message === 'string' && firstErr.message.trim()
              ? firstErr.message.trim()
              : '';
            const userMsg = typeof firstErr?.extensions?.userPresentableMessage === 'string' && firstErr.extensions.userPresentableMessage.trim()
              ? firstErr.extensions.userPresentableMessage.trim()
              : '';
            if (typeof firstErr?.extensions?.code === 'string' && firstErr.extensions.code.trim()) {
              graphqlCode = firstErr.extensions.code.trim();
            }
            detail = msg && userMsg && userMsg !== msg ? `${msg}: ${userMsg}` : (msg || userMsg);
          }
        } catch {
          // Ignore non-JSON error bodies and fall back to HTTP status.
        }
      }
      const err = new Error(
        detail
          ? `Linear GraphQL request failed with HTTP ${status}: ${detail}`
          : `Linear GraphQL request failed with HTTP ${status}.`
      );
      err.httpStatus = typeof status === 'number' ? status : null;
      if (graphqlCode) err.graphqlCode = graphqlCode;
      throw err;
    }

    const payload = await res.json();
    if (!isPlainObject(payload)) {
      throw new Error('Linear GraphQL response was not a JSON object.');
    }
    if (Array.isArray(payload.errors) && payload.errors.length > 0) {
      const firstErr = payload.errors[0];
      const firstMsg = firstErr?.message || 'Unknown GraphQL error';
      const err = new Error(`Linear GraphQL error: ${firstMsg}`);
      err.httpStatus = typeof res?.status === 'number' ? res.status : 200;
      if (typeof firstErr?.extensions?.code === 'string' && firstErr.extensions.code.trim()) {
        err.graphqlCode = firstErr.extensions.code.trim();
      }
      throw err;
    }
    return isPlainObject(payload.data) ? payload.data : {};
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export const LINEAR_VERIFY_VIEWER_QUERY = `
query SolonyVerifyLinearViewer {
  viewer {
    id
    name
    email
    active
  }
  organization {
    id
    name
    urlKey
  }
}
`;

export const LINEAR_VERIFY_WRITE_PROBE_MUTATION = `
mutation SolonyVerifyLinearWriteScope {
  issueUpdate(id: "00000000-0000-0000-0000-000000000000", input: {}) {
    success
  }
}
`;

function isLinearAuthError(err) {
  if (!err) return false;
  if (err.httpStatus === 401) return true;
  const code = typeof err.graphqlCode === 'string' ? err.graphqlCode.trim().toUpperCase() : '';
  if (code === 'AUTHENTICATION_ERROR' || code === 'UNAUTHENTICATED') return true;
  const msg = String(err.message || '');
  return /\bHTTP\s*401\b/i.test(msg) || /authentication\s*error|invalid\s+authentication|unauthenticated/i.test(msg);
}

function isLinearForbiddenError(err) {
  if (!err) return false;
  if (err.httpStatus === 403) return true;
  const code = typeof err.graphqlCode === 'string' ? err.graphqlCode.trim().toUpperCase() : '';
  if (code === 'FORBIDDEN') return true;
  const msg = String(err.message || '');
  return /\bFORBIDDEN\b|insufficient\s+scope|missing\s+scope|permission|not\s+authorized|not\s+allowed/i.test(msg);
}

function isLinearWriteProbeEntityNotFound(err) {
  if (!err) return false;
  const code = typeof err.graphqlCode === 'string' ? err.graphqlCode.trim().toUpperCase() : '';
  if (code === 'INPUT_ERROR' || code === 'NOT_FOUND') return true;
  const msg = String(err.message || '');
  return /entity\s+not\s+found|not\s+found|invalid.*uuid/i.test(msg);
}

/**
 * Performs a live, non-mutating Read & Write scope verification of a Linear Personal API Key.
 *
 * 1. Read + Identity probe: `viewer` + `organization`.
 * 2. Non-mutating Write scope probe: `issueUpdate` on nil UUID (`00000000-0000-0000-0000-000000000000`),
 *    where `Entity not found` / `INPUT_ERROR` confirms Write scope without modifying any data,
 *    and `FORBIDDEN` indicates a Read-only key.
 *
 * Never returns or logs the raw `apiKey`.
 *
 * @param {string} apiKey
 * @param {{ fetchImpl?: Function, endpoint?: string, timeoutMs?: number }} [options={}]
 * @returns {Promise<{
 *   valid: boolean,
 *   canRead: boolean,
 *   canWrite: boolean,
 *   viewerName: string|null,
 *   viewerEmail: string|null,
 *   organizationName: string|null,
 *   organizationUrlKey: string|null,
 *   maskedKey: string,
 *   errorCode: string|null,
 *   error: string|null
 * }>}
 */
export async function verifyLinearApiKeyAsync(apiKey, options = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim() || /[\r\n]/.test(apiKey)) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty single-line string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }

  const cleanKey = apiKey.trim();
  const maskedKey = maskApiKey(cleanKey);
  const opts = options || {};

  let viewerData;
  try {
    viewerData = await executeLinearGraphQl(cleanKey, LINEAR_VERIFY_VIEWER_QUERY, {}, opts);
  } catch (err) {
    if (isLinearAuthError(err)) {
      return {
        valid: false,
        canRead: false,
        canWrite: false,
        viewerName: null,
        viewerEmail: null,
        organizationName: null,
        organizationUrlKey: null,
        maskedKey,
        errorCode: 'UNAUTHORIZED',
        error: 'Invalid or revoked Linear API key (HTTP 401)'
      };
    }
    return {
      valid: false,
      canRead: false,
      canWrite: false,
      viewerName: null,
      viewerEmail: null,
      organizationName: null,
      organizationUrlKey: null,
      maskedKey,
      errorCode: 'NETWORK_ERROR',
      error: String(err?.message || 'Failed to verify Linear API key').replace(/^CRITICAL:\s*/i, '')
    };
  }

  const viewer = isPlainObject(viewerData?.viewer) ? viewerData.viewer : null;
  const organization = isPlainObject(viewerData?.organization) ? viewerData.organization : null;
  if (!viewer || viewer.active === false) {
    return {
      valid: false,
      canRead: false,
      canWrite: false,
      viewerName: typeof viewer?.name === 'string' && viewer.name.trim() ? viewer.name.trim() : null,
      viewerEmail: typeof viewer?.email === 'string' && viewer.email.trim() ? viewer.email.trim() : null,
      organizationName: typeof organization?.name === 'string' && organization.name.trim() ? organization.name.trim() : null,
      organizationUrlKey: typeof organization?.urlKey === 'string' && organization.urlKey.trim() ? organization.urlKey.trim() : null,
      maskedKey,
      errorCode: 'UNAUTHORIZED',
      error: viewer && viewer.active === false
        ? 'Linear user account is inactive'
        : 'Invalid or revoked Linear API key (HTTP 401)'
    };
  }

  const viewerName = typeof viewer.name === 'string' && viewer.name.trim() ? viewer.name.trim() : null;
  const viewerEmail = typeof viewer.email === 'string' && viewer.email.trim() ? viewer.email.trim() : null;
  const organizationName = typeof organization?.name === 'string' && organization.name.trim() ? organization.name.trim() : null;
  const organizationUrlKey = typeof organization?.urlKey === 'string' && organization.urlKey.trim() ? organization.urlKey.trim() : null;

  let canWrite = false;
  try {
    await executeLinearGraphQl(cleanKey, LINEAR_VERIFY_WRITE_PROBE_MUTATION, {}, opts);
    canWrite = true;
  } catch (err) {
    if (isLinearAuthError(err)) {
      return {
        valid: false,
        canRead: false,
        canWrite: false,
        viewerName: null,
        viewerEmail: null,
        organizationName: null,
        organizationUrlKey: null,
        maskedKey,
        errorCode: 'UNAUTHORIZED',
        error: 'Invalid or revoked Linear API key (HTTP 401)'
      };
    }
    if (isLinearForbiddenError(err)) {
      canWrite = false;
    } else if (isLinearWriteProbeEntityNotFound(err)) {
      canWrite = true;
    } else {
      canWrite = false;
    }
  }

  return {
    valid: true,
    canRead: true,
    canWrite,
    viewerName,
    viewerEmail,
    organizationName,
    organizationUrlKey,
    maskedKey,
    errorCode: null,
    error: null
  };
}

function matchesLinearTeam(projectNode, teamFilter) {
  if (!teamFilter) return true;
  const needle = teamFilter.trim().toLowerCase();
  const teams = Array.isArray(projectNode?.teams?.nodes) ? projectNode.teams.nodes : [];
  return teams.some((t) => (
    isPlainObject(t) && (
      (typeof t.key === 'string' && t.key.trim().toLowerCase() === needle) ||
      (typeof t.name === 'string' && t.name.trim().toLowerCase() === needle) ||
      (typeof t.id === 'string' && t.id.trim().toLowerCase() === needle)
    )
  ));
}

function matchesLinearProject(projectNode, projectFilter) {
  if (!isPlainObject(projectNode) || !projectFilter) return false;
  const needle = projectFilter.trim().toLowerCase();
  const id = typeof projectNode.id === 'string' ? projectNode.id.trim().toLowerCase() : '';
  const slugId = typeof projectNode.slugId === 'string' ? projectNode.slugId.trim().toLowerCase() : '';
  const name = typeof projectNode.name === 'string' ? projectNode.name.trim().toLowerCase() : '';
  return id === needle || slugId === needle || name === needle;
}

/**
 * Fetches Linear project milestones and paginated issues for the bound Linear project
 * and builds a `githubIssueNumber -> milestone` mapping for `repoInfo`.
 *
 * @param {string} apiKey
 * @param {{ project: string, team?: string|null }} linearConfig
 * @param {{ owner: string, repo: string }} repoInfo
 * @param {{ fetchImpl?: Function, endpoint?: string, timeoutMs?: number, maxPages?: number }} [options={}]
 * @returns {Promise<object|null>}
 */
export async function fetchLinearProjectMilestonesAsync(apiKey, linearConfig, repoInfo, options = {}) {
  if (typeof apiKey !== 'string' || !apiKey.trim()) {
    throw new TypeError('CRITICAL: apiKey must be a non-empty string.');
  }
  if (!isPlainObject(linearConfig) || typeof linearConfig.project !== 'string' || !linearConfig.project.trim()) {
    throw new TypeError('CRITICAL: linearConfig must be a plain object with a non-empty project string.');
  }
  if (!isPlainObject(repoInfo) || typeof repoInfo.owner !== 'string' || !repoInfo.owner.trim() || typeof repoInfo.repo !== 'string' || !repoInfo.repo.trim()) {
    throw new TypeError('CRITICAL: repoInfo must be a plain object with non-empty owner and repo strings.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }

  const projectNeedle = linearConfig.project.trim();
  const teamNeedle = typeof linearConfig.team === 'string' && linearConfig.team.trim()
    ? linearConfig.team.trim()
    : null;
  const maxPages = typeof options?.maxPages === 'number' && Number.isInteger(options.maxPages) && options.maxPages > 0
    ? options.maxPages
    : LINEAR_MAX_ISSUE_PAGES;

  // Step 1: Resolve project by id, slugId, or case-insensitive name (optionally scoped by team)
  let matchedProject = null;
  let fallbackProject = null;
  let projectCursor = null;
  for (let page = 0; page < 10; page += 1) {
    const data = await executeLinearGraphQl(apiKey, LINEAR_PROJECTS_QUERY, { after: projectCursor }, options);
    const nodes = Array.isArray(data?.projects?.nodes) ? data.projects.nodes : [];
    for (const proj of nodes) {
      if (!matchesLinearProject(proj, projectNeedle)) continue;
      if (matchesLinearTeam(proj, teamNeedle)) {
        matchedProject = proj;
        break;
      }
      if (!fallbackProject) fallbackProject = proj;
    }
    if (matchedProject) break;
    const pageInfo = data?.projects?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) break;
    projectCursor = pageInfo.endCursor;
  }

  const targetProject = matchedProject || fallbackProject;
  if (!targetProject || typeof targetProject.id !== 'string' || !targetProject.id.trim()) {
    return null;
  }

  // Step 2: Paginate project issues with milestones & GitHub attachments
  const allIssues = [];
  let rawMilestones = null;
  let issueCursor = null;
  for (let page = 0; page < maxPages; page += 1) {
    const data = await executeLinearGraphQl(
      apiKey,
      LINEAR_PROJECT_ISSUES_QUERY,
      { projectId: targetProject.id, after: issueCursor },
      options
    );
    if (rawMilestones === null && Array.isArray(data?.project?.projectMilestones?.nodes)) {
      rawMilestones = data.project.projectMilestones.nodes;
    }
    const issueConn = data?.project?.issues;
    const nodes = Array.isArray(issueConn?.nodes) ? issueConn.nodes : [];
    allIssues.push(...nodes);
    const pageInfo = issueConn?.pageInfo;
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) break;
    issueCursor = pageInfo.endCursor;
  }

  return buildMilestoneIssueMap(
    {
      project: {
        id: targetProject.id,
        name: targetProject.name || null,
        slugId: targetProject.slugId || null
      },
      milestones: rawMilestones || [],
      issues: allIssues
    },
    repoInfo
  );
}

/**
 * Reads cached Linear milestones snapshot from `<canonicalRoot>/.solony/linear-milestones.json`.
 * Returns `null` when missing or malformed.
 *
 * @param {string} canonicalRoot
 * @returns {object|null}
 */
export function readCachedLinearMilestones(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  const root = normalizePath(canonicalRoot.trim());
  const cacheFile = join(root, '.solony', 'linear-milestones.json');
  if (!existsSync(cacheFile)) return null;
  const parsed = readJsonSafe(cacheFile, null);
  if (!isPlainObject(parsed) || !Array.isArray(parsed.milestones) || !isPlainObject(parsed.issueMap)) {
    return null;
  }
  const fetchedAtMs = typeof parsed.fetchedAtMs === 'number' && Number.isFinite(parsed.fetchedAtMs)
    ? parsed.fetchedAtMs
    : (typeof parsed.fetchedAt === 'string' && Number.isFinite(Date.parse(parsed.fetchedAt))
        ? Date.parse(parsed.fetchedAt)
        : 0);
  return {
    ...parsed,
    fetchedAtMs
  };
}

/**
 * Atomically writes a Linear milestones snapshot to `<canonicalRoot>/.solony/linear-milestones.json`.
 *
 * @param {string} canonicalRoot
 * @param {object} snapshot
 * @returns {string} Path written.
 */
export function writeCachedLinearMilestones(canonicalRoot, snapshot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (!isPlainObject(snapshot) || !Array.isArray(snapshot.milestones) || !isPlainObject(snapshot.issueMap)) {
    throw new TypeError('CRITICAL: snapshot must be a plain object with milestones Array and issueMap object.');
  }
  const root = normalizePath(canonicalRoot.trim());
  const cacheFile = join(root, '.solony', 'linear-milestones.json');
  writeJsonAtomic(cacheFile, snapshot);
  return normalizePath(cacheFile);
}

/**
 * Checks whether a cached Linear milestones snapshot is still within `ttlMs`.
 *
 * @param {object|null} snapshot
 * @param {number} [ttlMs=LINEAR_MILESTONES_CACHE_TTL_MS]
 * @param {number} [nowMs=Date.now()]
 * @returns {boolean}
 */
export function isLinearMilestonesCacheFresh(snapshot, ttlMs = LINEAR_MILESTONES_CACHE_TTL_MS, nowMs = Date.now()) {
  if (typeof ttlMs !== 'number' || !Number.isFinite(ttlMs) || ttlMs < 0) {
    throw new TypeError('CRITICAL: ttlMs must be a non-negative finite number.');
  }
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) {
    throw new TypeError('CRITICAL: nowMs must be a finite number.');
  }
  if (!isPlainObject(snapshot)) return false;
  const ts = typeof snapshot.fetchedAtMs === 'number' && Number.isFinite(snapshot.fetchedAtMs)
    ? snapshot.fetchedAtMs
    : (typeof snapshot.fetchedAt === 'string' ? Date.parse(snapshot.fetchedAt) : NaN);
  if (!Number.isFinite(ts) || ts <= 0) return false;
  return (nowMs - ts) < ttlMs;
}

function buildLinearBindingKey(linearConfig) {
  if (!isPlainObject(linearConfig) || typeof linearConfig.project !== 'string' || !linearConfig.project.trim()) {
    return '';
  }
  const team = typeof linearConfig.team === 'string' ? linearConfig.team.trim().toLowerCase() : '';
  const project = linearConfig.project.trim().toLowerCase();
  return `${team}::${project}`;
}

/**
 * Clears in-memory Linear milestones cache for a single workspace or all workspaces.
 *
 * @param {string|null} [canonicalRoot=null]
 */
export function clearLinearMilestonesCache(canonicalRoot = null) {
  if (canonicalRoot === null || canonicalRoot === undefined) {
    milestonesMemoryCache.clear();
    return;
  }
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string, null, or undefined.');
  }
  milestonesMemoryCache.delete(normalizePath(canonicalRoot.trim()));
}

/**
 * Clears in-memory Linear teams/projects catalog cache.
 */
export function clearLinearCatalogCache() {
  catalogMemoryCache.clear();
}

/**
 * Fetches Linear teams and projects for Workspace Settings dropdowns, with short TTL caching.
 *
 * @param {{
 *   apiKey?: string,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number,
 *   forceRefresh?: boolean,
 *   useCache?: boolean,
 *   ttlMs?: number,
 *   nowMs?: number
 * }} [options={}]
 * @returns {Promise<{ teams: Array<{ id: string, key: string, name: string }>, projects: Array<{ id: string, name: string, slugId: string|null, state: string|null, teams: Array<{ id: string, key: string, name: string }> }>, fetchedAt: string }>}
 */
export async function fetchLinearCatalog(options = {}) {
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const opts = options || {};

  let apiKey = null;
  if (opts.apiKey !== undefined) {
    if (typeof opts.apiKey !== 'string' || !opts.apiKey.trim()) {
      throw new TypeError('CRITICAL: options.apiKey must be a non-empty string when provided.');
    }
    apiKey = opts.apiKey.trim();
  } else {
    const resolved = getLinearApiKey(opts.credentialsOptions || {});
    apiKey = resolved.apiKey;
  }

  if (!apiKey) {
    throw new Error('CRITICAL: Linear API key is not configured.');
  }

  const endpoint = typeof opts.endpoint === 'string' && opts.endpoint.trim()
    ? opts.endpoint.trim()
    : LINEAR_GRAPHQL_ENDPOINT;
  const ttlMs = typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0
    ? opts.ttlMs
    : LINEAR_CATALOG_CACHE_TTL_MS;
  const nowMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs)
    ? opts.nowMs
    : Date.now();
  const useCache = opts.useCache !== false && opts.forceRefresh !== true;
  const cacheKey = `${endpoint}::${apiKey}`;

  if (useCache && catalogMemoryCache.has(cacheKey)) {
    const cached = catalogMemoryCache.get(cacheKey);
    if (cached && (nowMs - cached.fetchedAtMs) <= ttlMs) {
      return cached.catalog;
    }
  }

  const data = await executeLinearGraphQl(apiKey, LINEAR_CATALOG_QUERY, {}, {
    fetchImpl: opts.fetchImpl,
    endpoint,
    timeoutMs: opts.timeoutMs
  });

  const rawTeams = Array.isArray(data?.teams?.nodes) ? data.teams.nodes : [];
  const teams = rawTeams
    .filter((t) => isPlainObject(t) && typeof t.key === 'string' && t.key.trim() && typeof t.name === 'string' && t.name.trim())
    .map((t) => ({
      id: typeof t.id === 'string' ? t.id.trim() : t.key.trim(),
      key: t.key.trim(),
      name: t.name.trim()
    }))
    .sort((a, b) => a.key.localeCompare(b.key) || a.name.localeCompare(b.name));

  const rawProjects = Array.isArray(data?.projects?.nodes) ? data.projects.nodes : [];
  const projects = rawProjects
    .filter((p) => isPlainObject(p) && typeof p.name === 'string' && p.name.trim())
    .map((p) => {
      const pTeamsRaw = Array.isArray(p?.teams?.nodes) ? p.teams.nodes : [];
      const pTeams = pTeamsRaw
        .filter((t) => isPlainObject(t) && typeof t.key === 'string' && t.key.trim())
        .map((t) => ({
          id: typeof t.id === 'string' ? t.id.trim() : t.key.trim(),
          key: t.key.trim(),
          name: typeof t.name === 'string' && t.name.trim() ? t.name.trim() : t.key.trim()
        }));
      return {
        id: typeof p.id === 'string' ? p.id.trim() : p.name.trim(),
        name: p.name.trim(),
        slugId: typeof p.slugId === 'string' && p.slugId.trim() ? p.slugId.trim() : null,
        state: typeof p.state === 'string' && p.state.trim() ? p.state.trim() : null,
        teams: pTeams
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const catalog = {
    teams,
    projects,
    fetchedAt: new Date(nowMs).toISOString()
  };

  if (opts.useCache !== false) {
    catalogMemoryCache.set(cacheKey, { catalog, fetchedAtMs: nowMs });
  }

  return catalog;
}

/**
 * Refreshes Linear project milestones for a workspace in the background, deduplicating concurrent
 * requests and writing the result to `.solony/linear-milestones.json`.
 * Gracefully returns `null` (or existing cache) without throwing when Linear is not configured or unreachable.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   linear?: object|null,
 *   remoteInfo?: object|null,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function,
 *   endpoint?: string,
 *   timeoutMs?: number
 * }} [options={}]
 * @returns {Promise<object|null>}
 */
export function refreshLinearMilestonesInBackground(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const root = normalizePath(canonicalRoot.trim());
  if (inflightRefreshes.has(root)) {
    return inflightRefreshes.get(root);
  }

  const task = (async () => {
    try {
      let linearConfig = options?.linear;
      if (linearConfig === undefined) {
        try {
          linearConfig = getWorkspaceConfig(root).workspace?.linear || null;
        } catch {
          linearConfig = null;
        }
      }
      const projectKey = buildLinearBindingKey(linearConfig);
      if (!projectKey) {
        milestonesMemoryCache.delete(root);
        return null;
      }

      const { apiKey } = getLinearApiKey(options?.credentialsOptions || {});
      if (!apiKey) {
        return readCachedLinearMilestones(root);
      }

      let remoteInfo = options?.remoteInfo;
      if (!remoteInfo) {
        try {
          remoteInfo = getRepoRemoteInfo(root);
        } catch {
          remoteInfo = null;
        }
      }
      if (!remoteInfo || !remoteInfo.owner || !remoteInfo.repo) {
        return readCachedLinearMilestones(root);
      }

      const snapshot = await fetchLinearProjectMilestonesAsync(apiKey, linearConfig, remoteInfo, options);
      if (!snapshot) {
        return readCachedLinearMilestones(root);
      }

      const persisted = {
        ...snapshot,
        bindingKey: projectKey
      };
      writeCachedLinearMilestones(root, persisted);
      milestonesMemoryCache.set(root, {
        snapshot: persisted,
        projectKey,
        fetchedAtMs: persisted.fetchedAtMs
      });
      return persisted;
    } catch (err) {
      console.warn(`[solony:linear] milestone sync skipped for '${root}': ${err?.message || err}`);
      return readCachedLinearMilestones(root);
    } finally {
      inflightRefreshes.delete(root);
    }
  })();

  inflightRefreshes.set(root, task);
  return task;
}

/**
 * Returns the cached Linear milestones snapshot for a workspace immediately (never blocking),
 * triggering an asynchronous background refresh when the workspace has a Linear project binding
 * + API key and the cache is missing, stale, or bound to a different project.
 *
 * @param {string} canonicalRoot
 * @param {{
 *   linear?: object|null,
 *   remoteInfo?: object|null,
 *   nonBlocking?: boolean,
 *   ttlMs?: number,
 *   nowMs?: number,
 *   credentialsOptions?: object,
 *   fetchImpl?: Function
 * }} [options={}]
 * @returns {object|null}
 */
export function getWorkspaceLinearMilestones(canonicalRoot, options = {}) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const root = normalizePath(canonicalRoot.trim());
  const ttlMs = typeof options?.ttlMs === 'number' && Number.isFinite(options.ttlMs) && options.ttlMs >= 0
    ? options.ttlMs
    : LINEAR_MILESTONES_CACHE_TTL_MS;
  const nowMs = typeof options?.nowMs === 'number' && Number.isFinite(options.nowMs)
    ? options.nowMs
    : Date.now();

  let linearConfig = options?.linear;
  if (linearConfig === undefined) {
    try {
      linearConfig = getWorkspaceConfig(root).workspace?.linear || null;
    } catch {
      linearConfig = null;
    }
  }
  const projectKey = buildLinearBindingKey(linearConfig);

  let cached = milestonesMemoryCache.get(root)?.snapshot || null;
  if (!cached) {
    cached = readCachedLinearMilestones(root);
    if (cached) {
      milestonesMemoryCache.set(root, {
        snapshot: cached,
        projectKey: cached.bindingKey || projectKey,
        fetchedAtMs: cached.fetchedAtMs || 0
      });
    }
  }

  const bindingMatches = !projectKey || !cached?.bindingKey || cached.bindingKey === projectKey;
  const effectiveCached = bindingMatches ? cached : null;

  if (projectKey) {
    const isFresh = Boolean(effectiveCached && isLinearMilestonesCacheFresh(effectiveCached, ttlMs, nowMs));
    if (!isFresh) {
      const { apiKey } = getLinearApiKey(options?.credentialsOptions || {});
      if (apiKey) {
        // Trigger non-blocking background refresh
        refreshLinearMilestonesInBackground(root, {
          linear: linearConfig,
          remoteInfo: options?.remoteInfo,
          credentialsOptions: options?.credentialsOptions,
          fetchImpl: options?.fetchImpl
        }).catch(() => {});
      }
    }
  }

  return effectiveCached;
}

/**
 * Enriches an array of GitHub issue objects (and any nested `subIssues`) with Linear `milestone`
 * metadata (`{ id, name, sortOrder, targetDate, source: 'linear', linearIdentifier, linearUrl }`) from `milestoneSnapshot`.
 * When `options.stripGitHubMilestones` is `true`, any native GitHub milestones (`source === 'github'`) on
 * issues not mapped in `milestoneSnapshot` are removed so Linear-only mode never leaks GitHub milestones.
 *
 * @param {Array<object>} issues
 * @param {object|null|undefined} milestoneSnapshot
 * @param {{ stripGitHubMilestones?: boolean }} [options={}]
 * @returns {Array<object>}
 */
export function enrichIssuesWithMilestones(issues, milestoneSnapshot, options = {}) {
  if (!Array.isArray(issues)) {
    throw new TypeError('CRITICAL: issues must be an Array.');
  }
  if (milestoneSnapshot !== null && milestoneSnapshot !== undefined && !isPlainObject(milestoneSnapshot)) {
    throw new TypeError('CRITICAL: milestoneSnapshot must be a plain object, null, or undefined.');
  }
  if (options !== undefined && options !== null && !isPlainObject(options)) {
    throw new TypeError('CRITICAL: options must be a plain object, null, or undefined.');
  }
  const stripGitHubMilestones = Boolean(options?.stripGitHubMilestones);
  const issueMap = isPlainObject(milestoneSnapshot?.issueMap) ? milestoneSnapshot.issueMap : null;
  if ((!issueMap || Object.keys(issueMap).length === 0) && !stripGitHubMilestones) {
    return issues;
  }

  const enrichOne = (issue) => {
    if (!isPlainObject(issue)) return issue;
    const mapped = (issueMap && Number.isInteger(issue.number) && issue.number > 0)
      ? issueMap[String(issue.number)]
      : null;
    const nextSubIssues = Array.isArray(issue.subIssues) && issue.subIssues.length > 0
      ? issue.subIssues.map(enrichOne)
      : issue.subIssues;

    const existingIsGitHub = Boolean(
      issue.milestone &&
      typeof issue.milestone === 'object' &&
      !Array.isArray(issue.milestone) &&
      issue.milestone.source === 'github'
    );
    const shouldStripExisting = !mapped && stripGitHubMilestones && existingIsGitHub;

    if (!mapped && !shouldStripExisting && nextSubIssues === issue.subIssues) {
      return issue;
    }

    const milestone = mapped
      ? {
          id: mapped.milestoneId,
          name: mapped.milestoneName,
          sortOrder: typeof mapped.sortOrder === 'number' && Number.isFinite(mapped.sortOrder) ? mapped.sortOrder : 0,
          targetDate: mapped.targetDate || null,
          source: 'linear',
          ...(mapped.linearIdentifier ? { linearIdentifier: mapped.linearIdentifier } : {}),
          ...(mapped.linearUrl ? { linearUrl: mapped.linearUrl } : {})
        }
      : (shouldStripExisting ? null : (issue.milestone || null));

    const next = {
      ...issue,
      ...(nextSubIssues !== issue.subIssues ? { subIssues: nextSubIssues } : {})
    };
    if (milestone) {
      next.milestone = milestone;
    } else if (shouldStripExisting) {
      delete next.milestone;
    }
    return next;
  };

  return issues.map(enrichOne);
}
