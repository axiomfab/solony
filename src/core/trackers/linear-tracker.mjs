import { normalizePath } from '../git-resolver.mjs';
import { computeIssuesVersion } from '../github-issues.mjs';
import { getWorkspaceConfig } from '../initializers.mjs';
import { compareIssueKeys, parseIssueKey } from '../issue-keys.mjs';
import { requirePlainObject } from '../issue-validation.mjs';
import {
  clearLinearIssuesCache,
  closeLinearIssue,
  createLinearIssue,
  enrichPaginatedLinearIssues,
  getWorkspaceLinearIssues,
  paginateLinearIssues,
  readCachedLinearIssues,
  refreshLinearIssuesInBackground,
  reopenLinearIssue,
  searchLinearIssuesAsync,
  updateLinearIssue
} from '../linear-issues.mjs';
import {
  clearLinearCatalogCache,
  clearLinearMilestonesCache,
  fetchLinearCatalog,
  getLinearApiKey,
  getLinearCredentialStatus,
  setLinearApiKey,
  verifyLinearApiKeyAsync
} from '../linear-milestones.mjs';

export {
  clearLinearCatalogCache,
  fetchLinearCatalog,
  getLinearApiKey,
  getLinearCredentialStatus,
  setLinearApiKey,
  verifyLinearApiKeyAsync
};

export const LINEAR_TRACKER_CAPABILITIES = Object.freeze({
  milestones: true,
  subIssues: true,
  nativePriority: true,
  branchName: true
});

const GITHUB_ALIAS_PREFIXES = new Set(['GH', 'ISSUE']);
const NON_ISSUE_KEY_PREFIXES = new Set([
  'GH', 'ISSUE',
  'UTF', 'SHA', 'ISO', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'AES', 'MD',
  'CRC', 'RFC', 'ECMA', 'POSIX', 'ASCII', 'BASE', 'WIN', 'X86', 'ES'
]);

function assertValidRoot(canonicalRoot) {
  if (typeof canonicalRoot !== 'string' || !canonicalRoot.trim()) {
    throw new TypeError('CRITICAL: canonicalRoot must be a non-empty string.');
  }
  return normalizePath(canonicalRoot);
}

function resolveLinearBinding(canonicalRoot, opts = {}) {
  if (opts && typeof opts === 'object' && opts.linear !== undefined) {
    return opts.linear;
  }
  if (opts && typeof opts === 'object' && opts.workspace && typeof opts.workspace === 'object') {
    return opts.workspace.linear || null;
  }
  try {
    return getWorkspaceConfig(canonicalRoot)?.workspace?.linear || null;
  } catch {
    return null;
  }
}

function normalizeOptionalLabelArray(val) {
  if (val === undefined || val === null) return undefined;
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    return val.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return val;
}

function buildLinearApiOptions(canonicalRoot, opts = {}) {
  const options = opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
  const linear = resolveLinearBinding(canonicalRoot, options);
  return {
    linear,
    ...(Array.isArray(options.availableModels) ? { availableModels: options.availableModels } : {}),
    ...(typeof options.apiKey === 'string' && options.apiKey.trim() ? { apiKey: options.apiKey.trim() } : {}),
    ...(typeof options.linearApiKey === 'string' && options.linearApiKey.trim() ? { apiKey: options.linearApiKey.trim() } : {}),
    ...(typeof options.fetchImpl === 'function' ? { fetchImpl: options.fetchImpl } : {}),
    ...(typeof options.endpoint === 'string' && options.endpoint.trim() ? { endpoint: options.endpoint.trim() } : {}),
    ...(typeof options.linearEndpoint === 'string' && options.linearEndpoint.trim() ? { endpoint: options.linearEndpoint.trim() } : {}),
    ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {})
  };
}

function buildUnifiedLinearSnapshot(snap, extras = {}) {
  const issues = Array.isArray(snap?.issues) ? snap.issues : [];
  const milestones = Array.isArray(snap?.milestones) ? snap.milestones : [];
  const meta = snap?.meta || null;
  const version = (typeof snap?.version === 'string' && snap.version.trim())
    ? snap.version.trim()
    : computeIssuesVersion(issues, meta);
  const open = issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() !== 'CLOSED');
  const closed = issues.filter((i) => String(i?.state || 'OPEN').toUpperCase() === 'CLOSED');
  return {
    provider: 'linear',
    issues,
    milestones,
    meta,
    version,
    open,
    closed,
    items: issues,
    project: snap?.project || null,
    fetchedAt: snap?.fetchedAt || null,
    ...extras
  };
}

function unifyLinearPagedResult(enriched, milestones) {
  if (enriched.section === 'all') {
    const allIssues = Array.isArray(enriched.issues) ? enriched.issues : [];
    return {
      ...enriched,
      provider: 'linear',
      milestones,
      meta: enriched.meta || null,
      version: enriched.version || computeIssuesVersion(allIssues, enriched.meta || null),
      issues: allIssues,
      items: allIssues
    };
  }
  const sectionItems = Array.isArray(enriched.items) ? enriched.items : [];
  return {
    ...enriched,
    provider: 'linear',
    milestones,
    meta: enriched.meta || null,
    version: enriched.version || computeIssuesVersion(sectionItems, enriched.meta || null),
    issues: sectionItems,
    items: sectionItems
  };
}

/**
 * Built-in Linear `IssueTrackerProvider` implementation.
 */
export const linearTrackerProvider = Object.freeze({
  id: 'linear',
  displayName: 'Linear',
  keyPlaceholder: 'Search AXI-12, title, or type key…',
  capabilities: LINEAR_TRACKER_CAPABILITIES,

  /**
   * Parses a Linear issue key (`AXI-12`, `axi-12`, `[AXI-12]`, Linear issue URL).
   * Returns `null` for keys belonging to other trackers (e.g. `#24`, `GH-24`).
   */
  parseKey(raw) {
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      throw new TypeError('CRITICAL: raw issue key must be a string or number.');
    }
    if (typeof raw === 'number') return null;
    const parsed = parseIssueKey(raw);
    if (!parsed || parsed.provider !== 'linear') return null;
    return parsed;
  },

  /**
   * Formats a Linear issue object or raw reference into canonical `TEAM-N` form.
   */
  formatKey(issue) {
    if (typeof issue === 'string') {
      const parsed = this.parseKey(issue);
      if (!parsed) {
        throw new TypeError(`CRITICAL: Invalid Linear issue key '${issue}'.`);
      }
      return parsed.key;
    }
    if (!issue || typeof issue !== 'object' || Array.isArray(issue)) {
      throw new TypeError('CRITICAL: issue must be a non-null plain object or Linear key string.');
    }
    for (const candidate of [issue.key, issue.identifier]) {
      if (typeof candidate === 'string' && candidate.trim()) {
        const parsed = this.parseKey(candidate);
        if (parsed) return parsed.key;
      }
    }
    throw new TypeError('CRITICAL: Linear issue object must have a valid key or identifier (e.g. "AXI-12").');
  },

  /**
   * Extracts only Linear issue references (`AXI-12`, `[axi-12]`, Linear URLs) from text.
   * Never extracts `#N` or `GH-N` GitHub references.
   */
  extractKeys(text) {
    if (typeof text !== 'string') {
      throw new TypeError('CRITICAL: text must be a string.');
    }
    if (!text.trim()) return [];
    const keys = new Set();

    const linearUrlRe = /https?:\/\/linear\.app\/[^/\s]+\/issue\/([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\b/gi;
    let match;
    while ((match = linearUrlRe.exec(text)) !== null) {
      const prefix = match[1].toUpperCase();
      const num = Number.parseInt(match[2], 10);
      if (!GITHUB_ALIAS_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
        keys.add(`${prefix}-${num}`);
      }
    }

    const bracketedLinearRe = /\[([A-Za-z][A-Za-z0-9]+)-([1-9]\d*)\]/g;
    while ((match = bracketedLinearRe.exec(text)) !== null) {
      const prefix = match[1].toUpperCase();
      const num = Number.parseInt(match[2], 10);
      if (!NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
        keys.add(`${prefix}-${num}`);
      }
    }

    const bareLinearRe = /(?:^|[^\w-])([A-Z][A-Z0-9]+)-([1-9]\d*)(?![\w-])/g;
    while ((match = bareLinearRe.exec(text)) !== null) {
      const prefix = match[1];
      const num = Number.parseInt(match[2], 10);
      if (!NON_ISSUE_KEY_PREFIXES.has(prefix) && Number.isInteger(num) && num > 0) {
        keys.add(`${prefix}-${num}`);
      }
    }

    return Array.from(keys).sort(compareIssueKeys);
  },

  /**
   * Reads cached Linear issues synchronously in the strict unified snapshot shape.
   */
  getIssues(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    if (options.cacheOnly === true) {
      let cachedSnap = null;
      try {
        cachedSnap = readCachedLinearIssues(root);
      } catch {
        cachedSnap = null;
      }
      return buildUnifiedLinearSnapshot(cachedSnap, { cold: !cachedSnap, needsAsyncRefresh: false, hasSnapshot: Boolean(cachedSnap) });
    }
    const linear = resolveLinearBinding(root, options);
    const linearOpts = buildLinearApiOptions(root, options);
    let snap = null;
    try {
      snap = getWorkspaceLinearIssues(root, linearOpts);
    } catch {
      snap = null;
    }
    const hasBinding = Boolean(linear && (linear.team || linear.project));
    const cold = !snap && hasBinding;
    const needsAsyncRefresh = Boolean(options.forceRefresh === true || cold);
    return buildUnifiedLinearSnapshot(snap, { cold, needsAsyncRefresh, hasSnapshot: Boolean(snap) });
  },

  /**
   * Refreshes Linear issues asynchronously via GraphQL and returns the unified snapshot shape.
   */
  async refreshInBackground(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const linearOpts = buildLinearApiOptions(root, opts || {});
    const snap = await refreshLinearIssuesInBackground(root, linearOpts);
    return buildUnifiedLinearSnapshot(snap, { cold: false, needsAsyncRefresh: false, hasSnapshot: Boolean(snap) });
  },

  /**
   * Searches and/or paginates Linear issues in the strict unified response shape.
   */
  async searchAndPaginate(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    const linearOpts = buildLinearApiOptions(root, options);
    const query = typeof options.query === 'string' ? options.query.trim() : '';
    const section = typeof options.section === 'string' && options.section.trim()
      ? options.section.trim().toLowerCase()
      : 'all';
    const atomicProjects = Array.isArray(options.atomicProjects) ? options.atomicProjects : [];
    const viewId = typeof options.viewId === 'string' && options.viewId.trim() ? options.viewId.trim() : null;

    if (query.length > 0) {
      const searched = await searchLinearIssuesAsync(root, {
        ...linearOpts,
        query,
        section,
        ...(options.page !== undefined ? { page: options.page } : {}),
        ...(options.openPage !== undefined ? { openPage: options.openPage } : {}),
        ...(options.closedPage !== undefined ? { closedPage: options.closedPage } : {}),
        ...(options.pageSize !== undefined ? { pageSize: Math.min(options.pageSize, 100) } : {}),
        ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
        upToPage: Boolean(options.upToPage),
        sort: options.sort === 'wave' ? 'wave' : 'default',
        ...(options.groupBy !== undefined ? { groupBy: options.groupBy } : {}),
        ...(options.orderBy !== undefined ? { orderBy: options.orderBy } : {}),
        forceRefresh: Boolean(options.forceRefresh)
      });
      const cachedSnap = getWorkspaceLinearIssues(root, linearOpts);
      const milestones = Array.isArray(cachedSnap?.milestones) ? cachedSnap.milestones : [];
      const enriched = enrichPaginatedLinearIssues(searched, atomicProjects, { viewId });
      return unifyLinearPagedResult(enriched, milestones);
    }

    let snap = null;
    if (options.forceRefresh === true) {
      snap = await refreshLinearIssuesInBackground(root, linearOpts).catch(() => null);
    }
    if (!snap) {
      snap = getWorkspaceLinearIssues(root, linearOpts);
    }
    const rawIssues = Array.isArray(snap?.issues) ? snap.issues : [];
    const milestones = Array.isArray(snap?.milestones) ? snap.milestones : [];
    const paged = paginateLinearIssues(rawIssues, {
      section,
      ...(options.page !== undefined ? { page: options.page } : {}),
      ...(options.openPage !== undefined ? { openPage: options.openPage } : {}),
      ...(options.closedPage !== undefined ? { closedPage: options.closedPage } : {}),
      ...(options.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
      ...(options.cursor !== undefined ? { cursor: options.cursor } : {}),
      upToPage: Boolean(options.upToPage),
      sort: options.sort === 'wave' ? 'wave' : 'default',
      ...(options.groupBy !== undefined ? { groupBy: options.groupBy } : {}),
      ...(options.orderBy !== undefined ? { orderBy: options.orderBy } : {}),
      meta: snap?.meta || null,
      version: snap?.version || null
    });
    const enriched = enrichPaginatedLinearIssues(paged, atomicProjects, { viewId });
    return unifyLinearPagedResult(enriched, milestones);
  },

  /**
   * Returns Linear setup/auth readiness and workspace subtitle (`Linear · AXI / mdo-paper` or `Linear · Unbound`).
   */
  getStatus(canonicalRoot, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    const linear = resolveLinearBinding(root, options);
    const creds = options.linearCredentials || getLinearCredentialStatus(options.credentialsOptions || {});
    const hasApiKey = Boolean(creds && creds.hasLinearApiKey);
    const team = typeof linear?.team === 'string' ? linear.team.trim() : '';
    const project = typeof linear?.project === 'string' ? linear.project.trim() : '';
    const target = [team, project].filter(Boolean).join(' / ');
    const hasBinding = Boolean(target);

    return {
      provider: 'linear',
      displayName: 'Linear',
      configured: hasApiKey && hasBinding,
      ready: hasApiKey && hasBinding,
      subtitle: target ? `Linear · ${target}` : 'Linear · Unbound',
      subtitleUrl: null,
      hintTitle: 'Linear Issue Tracker',
      capabilities: LINEAR_TRACKER_CAPABILITIES,
      details: {
        hasApiKey,
        team: team || null,
        project: project || null
      }
    };
  },

  clearCache(canonicalRoot) {
    if (canonicalRoot !== undefined && canonicalRoot !== null) {
      const root = assertValidRoot(canonicalRoot);
      clearLinearIssuesCache(root);
      clearLinearMilestonesCache(root);
      return;
    }
    clearLinearIssuesCache();
    clearLinearMilestonesCache();
  },

  createIssue(canonicalRoot, input, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    const params = requirePlainObject(input, 'input');
    const linearOpts = buildLinearApiOptions(root, { ...(opts || {}), ...params });
    const description = params.description !== undefined && params.description !== null
      ? params.description
      : (params.body !== undefined && params.body !== null ? params.body : undefined);
    const labels = normalizeOptionalLabelArray(params.labels);
    return createLinearIssue(
      root,
      {
        title: /** @type {string} */ (params.title),
        modelTag: /** @type {string} */ (params.modelTag),
        ...(description !== undefined ? { description: /** @type {string} */ (description) } : {}),
        ...(params.wave !== undefined && params.wave !== null ? { wave: /** @type {number|string} */ (params.wave) } : {}),
        ...(params.bundle !== undefined && params.bundle !== null ? { bundle: /** @type {string} */ (params.bundle) } : {}),
        ...(params.priority !== undefined && params.priority !== null ? { priority: /** @type {string} */ (params.priority) } : {}),
        ...(labels !== undefined ? { labels } : {})
      },
      linearOpts
    );
  },

  updateIssue(canonicalRoot, key, patch, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('CRITICAL: issueNumber must be a non-empty Linear issue key (e.g. "AXI-12") when issueTracker is "linear".');
    }
    const patchObj = requirePlainObject(patch, 'patch');
    const linearOpts = buildLinearApiOptions(root, { ...(opts || {}), ...patchObj });
    const description = patchObj.description !== undefined && patchObj.description !== null
      ? patchObj.description
      : (patchObj.body !== undefined && patchObj.body !== null ? patchObj.body : undefined);
    const addLabels = normalizeOptionalLabelArray(patchObj.addLabels);
    const removeLabels = normalizeOptionalLabelArray(patchObj.removeLabels);
    return updateLinearIssue(
      root,
      {
        issueKey: key.trim(),
        ...(patchObj.title !== undefined && patchObj.title !== null ? { title: /** @type {string} */ (patchObj.title) } : {}),
        ...(description !== undefined ? { description: /** @type {string} */ (description) } : {}),
        ...(patchObj.modelTag !== undefined ? { modelTag: /** @type {string|null} */ (patchObj.modelTag) } : {}),
        ...(patchObj.wave !== undefined ? { wave: /** @type {number|string|null} */ (patchObj.wave) } : {}),
        ...(patchObj.bundle !== undefined ? { bundle: /** @type {string|null} */ (patchObj.bundle) } : {}),
        ...(patchObj.priority !== undefined ? { priority: /** @type {string|null} */ (patchObj.priority) } : {}),
        ...(addLabels !== undefined ? { addLabels } : {}),
        ...(removeLabels !== undefined ? { removeLabels } : {})
      },
      linearOpts
    );
  },

  closeIssue(canonicalRoot, key, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('CRITICAL: issueNumber must be a non-empty Linear issue key (e.g. "AXI-12") when issueTracker is "linear".');
    }
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    const linearOpts = buildLinearApiOptions(root, options);
    const stateReason = typeof options.stateReason === 'string' && options.stateReason.trim().toUpperCase() === 'NOT_PLANNED'
      ? 'NOT_PLANNED'
      : (options.stateReason !== undefined ? 'COMPLETED' : undefined);
    return closeLinearIssue(
      root,
      {
        issueKey: key.trim(),
        ...(typeof options.comment === 'string' && options.comment.trim() ? { comment: options.comment.trim() } : {}),
        ...(stateReason !== undefined ? { stateReason } : {})
      },
      linearOpts
    );
  },

  reopenIssue(canonicalRoot, key, opts = {}) {
    const root = assertValidRoot(canonicalRoot);
    if (typeof key !== 'string' || !key.trim()) {
      throw new TypeError('CRITICAL: issueNumber must be a non-empty Linear issue key (e.g. "AXI-12") when issueTracker is "linear".');
    }
    if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) {
      throw new TypeError('CRITICAL: opts must be a plain object when provided.');
    }
    const options = opts || {};
    const linearOpts = buildLinearApiOptions(root, options);
    return reopenLinearIssue(
      root,
      {
        issueKey: key.trim(),
        ...(typeof options.comment === 'string' && options.comment.trim() ? { comment: options.comment.trim() } : {})
      },
      linearOpts
    );
  }
});
