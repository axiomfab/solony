/**
 * @file card-ordering.mjs
 * Provides deterministic, stable ordering algorithms for Solony Board & Tray cards.
 * Prevents card jumping and leapfrogging caused by background live `updatedAt` updates.
 */

/**
 * Extracts a numeric custom order for an item if configured.
 * @param {object} item
 * @param {Map<string, number> | Record<string, number> | null} customOrder
 * @param {string} idKey
 * @returns {number}
 */
function resolveOrderRank(item, customOrder, idKey) {
  const id = item[idKey];
  if (customOrder) {
    if (customOrder instanceof Map && id && customOrder.has(id)) {
      return customOrder.get(id);
    }
    if (typeof customOrder === 'object' && id && typeof customOrder[id] === 'number') {
      return customOrder[id];
    }
  }
  if (typeof item.position === 'number') return item.position;
  if (typeof item.order === 'number') return item.order;
  return Number.POSITIVE_INFINITY;
}

/**
 * Resolves a stable creation timestamp for a session.
 * Defaults to `createdAt`, falls back to `updatedAt`, or an empty string.
 * @param {object} item
 * @returns {string}
 */
function resolveCreationTimestamp(item) {
  if (typeof item.createdAt === 'string' && item.createdAt.trim()) {
    return item.createdAt.trim();
  }
  if (typeof item.updatedAt === 'string' && item.updatedAt.trim()) {
    return item.updatedAt.trim();
  }
  return '';
}

/**
 * Builds an index lookup map from an ordered list of entity IDs.
 * @param {string[]} orderedIds
 * @returns {Map<string, number>}
 */
export function buildCustomOrderMap(orderedIds) {
  if (!Array.isArray(orderedIds)) {
    throw new TypeError('CRITICAL: orderedIds must be an Array.');
  }
  const map = new Map();
  for (let i = 0; i < orderedIds.length; i += 1) {
    const id = orderedIds[i];
    if (typeof id !== 'string' || !id.trim()) {
      throw new TypeError(`CRITICAL: ID at index ${i} must be a non-empty string.`);
    }
    map.set(id.trim(), i);
  }
  return map;
}

/**
 * Sorts sessions stably:
 * 1. Pinned sessions always come first (`pinned: true`).
 * 2. Custom manual ordering rank (if specified).
 * 3. Stable creation timestamp descending (newest sessions first, invariant to live updates).
 * 4. Deterministic conversationId tie-breaker.
 * @param {Array<object>} sessions
 * @param {object} [options]
 * @param {Map<string, number> | Record<string, number>} [options.customOrderMap]
 * @returns {Array<object>}
 */
export function sortSessionsStably(sessions, options = {}) {
  if (!Array.isArray(sessions)) {
    throw new TypeError('CRITICAL: sessions must be an Array.');
  }
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be an object or undefined.');
  }

  const customOrder = options.customOrderMap || null;

  return [...sessions].sort((a, b) => {
    if (!a || !b) return 0;

    // 1. Pinned items always take precedence
    const aPinned = Boolean(a.pinned);
    const bPinned = Boolean(b.pinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }

    // 2. Custom manual order rank if user rearranged cards
    const aRank = resolveOrderRank(a, customOrder, 'conversationId');
    const bRank = resolveOrderRank(b, customOrder, 'conversationId');
    if (aRank !== bRank) {
      return aRank - bRank;
    }

    // 3. Stable creation timestamp descending (invariable during live agent work)
    const aCreated = resolveCreationTimestamp(a);
    const bCreated = resolveCreationTimestamp(b);
    if (aCreated !== bCreated) {
      return bCreated.localeCompare(aCreated);
    }

    // 4. Deterministic tie-breaker on conversationId
    return String(a.conversationId || '').localeCompare(String(b.conversationId || ''));
  });
}

/**
 * Sorts clusters stably:
 * 1. Custom manual order rank (if specified).
 * 2. Deterministic title or clusterId comparison.
 * @param {Array<object>} clusters
 * @param {object} [options]
 * @param {Map<string, number> | Record<string, number>} [options.customOrderMap]
 * @returns {Array<object>}
 */
export function sortClustersStably(clusters, options = {}) {
  if (!Array.isArray(clusters)) {
    throw new TypeError('CRITICAL: clusters must be an Array.');
  }
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be an object or undefined.');
  }

  const customOrder = options.customOrderMap || null;

  return [...clusters].sort((a, b) => {
    if (!a || !b) return 0;

    // 1. Custom manual order rank
    const aRank = resolveOrderRank(a, customOrder, 'clusterId');
    const bRank = resolveOrderRank(b, customOrder, 'clusterId');
    if (aRank !== bRank) {
      return aRank - bRank;
    }

    // 2. Creation time if available
    const aCreated = resolveCreationTimestamp(a);
    const bCreated = resolveCreationTimestamp(b);
    if (aCreated && bCreated && aCreated !== bCreated) {
      return bCreated.localeCompare(aCreated);
    }

    // 3. Title / clusterId alphabetical stability
    const aLabel = String(a.title || a.clusterId || '');
    const bLabel = String(b.title || b.clusterId || '');
    return aLabel.localeCompare(bLabel);
  });
}
