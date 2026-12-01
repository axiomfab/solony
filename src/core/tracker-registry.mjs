/**
 * Dependency-free `IssueTrackerProvider` registry (#196).
 *
 * Kept import-free so low-level modules (e.g. `initializers.mjs` validating `issueTracker`) can
 * consult registered providers without creating an import cycle. Built-in providers are registered
 * by `issue-tracker.mjs`; import that module (or `solony-core.mjs`) to get a populated registry.
 */

export const ISSUE_TRACKER_CAPABILITY_KEYS = Object.freeze([
  'milestones',
  'subIssues',
  'nativePriority',
  'branchName'
]);

export const REQUIRED_TRACKER_METHODS = Object.freeze([
  'parseKey',
  'formatKey',
  'extractKeys',
  'getIssues',
  'refreshInBackground',
  'searchAndPaginate',
  'getStatus',
  'createIssue',
  'updateIssue',
  'closeIssue',
  'reopenIssue'
]);

const TRACKER_ID_RE = /^[a-z][a-z0-9_-]*$/;

/** @type {Map<string, object>} */
const trackerRegistry = new Map();

export function normalizeTrackerId(id, paramName = 'id') {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError(`CRITICAL: ${paramName} must be a non-empty string.`);
  }
  const normalized = id.trim().toLowerCase();
  if (!TRACKER_ID_RE.test(normalized)) {
    throw new TypeError(`CRITICAL: ${paramName} '${id}' must be a lowercase alphanumeric slug (e.g. "github", "linear", "buganizer").`);
  }
  return normalized;
}

/**
 * Validates that a candidate provider object strictly implements the `IssueTrackerProvider` contract.
 * Throws `TypeError` with `CRITICAL:` prefix on any violation.
 *
 * @param {object} provider
 * @returns {true}
 */
export function validateIssueTrackerProvider(provider) {
  if (!provider || typeof provider !== 'object' || Array.isArray(provider)) {
    throw new TypeError('CRITICAL: provider must be a non-null plain object.');
  }
  normalizeTrackerId(provider.id, 'provider.id');
  if (typeof provider.displayName !== 'string' || !provider.displayName.trim()) {
    throw new TypeError('CRITICAL: provider.displayName must be a non-empty string.');
  }
  if (!provider.capabilities || typeof provider.capabilities !== 'object' || Array.isArray(provider.capabilities)) {
    throw new TypeError('CRITICAL: provider.capabilities must be a non-null plain object.');
  }
  for (const capKey of ISSUE_TRACKER_CAPABILITY_KEYS) {
    if (typeof provider.capabilities[capKey] !== 'boolean') {
      throw new TypeError(`CRITICAL: provider.capabilities.${capKey} must be a boolean.`);
    }
  }
  for (const method of REQUIRED_TRACKER_METHODS) {
    if (typeof provider[method] !== 'function') {
      throw new TypeError(`CRITICAL: provider.${method} must be a function.`);
    }
  }
  if (provider.clearCache !== undefined && typeof provider.clearCache !== 'function') {
    throw new TypeError('CRITICAL: provider.clearCache must be a function when provided.');
  }
  return true;
}

/**
 * Registers an `IssueTrackerProvider` under `id` in the global tracker registry.
 *
 * @param {string} id
 * @param {object} provider
 * @returns {object}
 */
export function registerIssueTracker(id, provider) {
  const normalizedId = normalizeTrackerId(id, 'id');
  validateIssueTrackerProvider(provider);
  const providerId = provider.id.trim().toLowerCase();
  if (providerId !== normalizedId) {
    throw new TypeError(`CRITICAL: provider.id ('${providerId}') must match registration id ('${normalizedId}').`);
  }
  trackerRegistry.set(normalizedId, provider);
  return provider;
}

/**
 * Unregisters an `IssueTrackerProvider` by `id`. Primarily useful for test cleanup of custom providers.
 *
 * @param {string} id
 * @returns {boolean}
 */
export function unregisterIssueTracker(id) {
  const normalizedId = normalizeTrackerId(id, 'id');
  return trackerRegistry.delete(normalizedId);
}

/**
 * Returns whether an `IssueTrackerProvider` with `id` is currently registered.
 *
 * @param {string} id
 * @returns {boolean}
 */
export function hasIssueTracker(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('CRITICAL: id must be a non-empty string.');
  }
  return trackerRegistry.has(id.trim().toLowerCase());
}

/**
 * Retrieves a registered `IssueTrackerProvider` by `id`.
 * Throws `Error` with `CRITICAL:` prefix when `id` is unknown.
 *
 * @param {string} id
 * @returns {object}
 */
export function getIssueTracker(id) {
  if (typeof id !== 'string' || !id.trim()) {
    throw new TypeError('CRITICAL: id must be a non-empty string.');
  }
  const normalized = id.trim().toLowerCase();
  const provider = trackerRegistry.get(normalized);
  if (!provider) {
    const available = Array.from(trackerRegistry.keys()).sort().join(', ');
    throw new Error(`CRITICAL: Issue tracker provider '${id}' is not registered. Available: ${available || '(none)'}.`);
  }
  return provider;
}

/**
 * Finds the registered `IssueTrackerProvider` whose `parseKey` recognizes `rawKey`, trying
 * `preferred` first (e.g. the workspace's active tracker) and then every registered provider.
 * Returns `null` when no provider recognizes the key.
 *
 * @param {string|number} rawKey
 * @param {object|null} [preferred=null]
 * @returns {{ tracker: object, parsed: { provider: string, key: string, number: number, prefix: string|null } }|null}
 */
export function findTrackerForKey(rawKey, preferred = null) {
  if (typeof rawKey !== 'string' && typeof rawKey !== 'number') {
    throw new TypeError('CRITICAL: rawKey must be a string or number.');
  }
  if (preferred !== null && preferred !== undefined && (typeof preferred !== 'object' || typeof preferred.parseKey !== 'function')) {
    throw new TypeError('CRITICAL: preferred must be an IssueTrackerProvider or null.');
  }
  const candidates = preferred ? [preferred, ...Array.from(trackerRegistry.values()).filter((p) => p !== preferred)] : Array.from(trackerRegistry.values());
  for (const tracker of candidates) {
    const parsed = tracker.parseKey(rawKey);
    if (parsed) return { tracker, parsed };
  }
  return null;
}

/**
 * Lists metadata descriptors for all registered issue tracker providers.
 *
 * @returns {Array<{ id: string, displayName: string, capabilities: object, keyPlaceholder: string }>}
 */
export function listIssueTrackers() {
  return Array.from(trackerRegistry.values()).map((provider) => ({
    id: provider.id,
    displayName: provider.displayName,
    capabilities: { ...provider.capabilities },
    keyPlaceholder: typeof provider.keyPlaceholder === 'string' && provider.keyPlaceholder.trim()
      ? provider.keyPlaceholder.trim()
      : 'Search issue key or title…'
  }));
}
