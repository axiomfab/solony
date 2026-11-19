/**
 * @file card-ordering.mjs
 * Provides deterministic, stable ordering algorithms for Solony Board & Tray cards.
 * Supports configurable sorting modes (manual, recent, triage, progress, milestone)
 * while preserving stability against background live `updatedAt` polling updates.
 */

import { isSessionAlertSilenced } from './session-manager.mjs';

export const VALID_SORT_MODES = Object.freeze([
  'manual',
  'recent',
  'triage',
  'progress-desc',
  'progress-asc',
  'milestone'
]);

export const DEFAULT_SORT_MODE = 'manual';

/**
 * Extracts a numeric custom order for an item if configured.
 * @param {object} item
 * @param {Map<string, number> | Record<string, number> | null} customOrder
 * @param {string} idKey
 * @returns {number}
 */
function resolveOrderRank(item, customOrder, idKey) {
  const id = item[idKey] || item.conversationId || item.clusterId || item.id;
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
 * Resolves a stable creation timestamp for a session or cluster.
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
 * Resolves the most recent activity timestamp as numeric epoch milliseconds.
 * Checks lastUserInputMs, updatedAt, and createdAt.
 * @param {object} item
 * @returns {number}
 */
function resolveActivityTimestamp(item) {
  let latest = 0;
  if (typeof item.lastUserInputMs === 'number' && Number.isFinite(item.lastUserInputMs)) {
    latest = Math.max(latest, item.lastUserInputMs);
  }
  if (typeof item.updatedAt === 'string' && item.updatedAt.trim()) {
    const parsed = Date.parse(item.updatedAt.trim());
    if (Number.isFinite(parsed)) {
      latest = Math.max(latest, parsed);
    }
  }
  if (typeof item.createdAt === 'string' && item.createdAt.trim()) {
    const parsed = Date.parse(item.createdAt.trim());
    if (Number.isFinite(parsed)) {
      latest = Math.max(latest, parsed);
    }
  }
  return latest;
}

/**
 * Resolves an item's progress percentage between 0 and 100.
 * @param {object} item
 * @returns {number}
 */
function resolveProgressPercent(item) {
  if (item && item.progress && typeof item.progress.percent === 'number' && Number.isFinite(item.progress.percent)) {
    return item.progress.percent;
  }
  if (typeof item.percent === 'number' && Number.isFinite(item.percent)) {
    return item.percent;
  }
  return 0;
}

/**
 * Determines whether a card is an inactive 100% completed / shipped item.
 * Active working cards (`isWorking: true`) are never considered inactive completed.
 * @param {object} item
 * @returns {boolean}
 */
export function isInactiveCompletedCard(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new TypeError('CRITICAL: item must be a non-null plain object.');
  }
  if (Boolean(item.isWorking)) {
    return false;
  }
  const status = String(item.status || item.progress?.status || '').toUpperCase();
  const percent = resolveProgressPercent(item);
  return percent >= 100 || status === 'COMPLETED' || status === 'SHIPPED';
}

/**
 * Resolves a triage priority rank for health triage sorting.
 * Lower rank means higher priority (attention needed first):
 * 0: BLOCKED / Merge Conflict / Unresolved Error
 * 1: Unsilenced WAITING_FOR_USER
 * 2: Active Working IN_PROGRESS
 * 3: Idle / Stalled IN_PROGRESS
 * 4: Silenced WAITING_FOR_USER
 * 5: COMPLETED / SHIPPED (or inactive 100%)
 * 6: Others
 * @param {object} item
 * @returns {number}
 */
function resolveTriageRank(item) {
  const status = String(item.status || item.progress?.status || '').toUpperCase();
  const hasConflict = Boolean(item.git?.hasConflict || item.git?.conflict);
  const isWorking = Boolean(item.isWorking);
  const isWaiting = !isWorking && (Boolean(item.isWaitingForUser) || status === 'WAITING_FOR_USER');

  if (hasConflict || status === 'BLOCKED') {
    return 0;
  }
  if (isWaiting) {
    return isSessionAlertSilenced(item) ? 4 : 1;
  }
  if (isWorking) {
    return 2;
  }
  if (isInactiveCompletedCard(item)) {
    return 5;
  }
  if (status === 'IN_PROGRESS') {
    return 3;
  }
  return 6;
}

/**
 * Parses and extracts roadmap milestone metadata for chronological sorting.
 * @param {object} item
 * @returns {{ hasMilestone: boolean, major: number, minor: number, raw: string }}
 */
function resolveMilestoneSortKey(item) {
  let raw = '';
  if (typeof item.roadmapItemId === 'string' && item.roadmapItemId.trim()) {
    raw = item.roadmapItemId.trim();
  } else {
    const text = String(item.title || item.annotationTitle || item.summary || '');
    const match = text.match(/\[(R\d+(?:\.\d+)?)\]/i);
    if (match) {
      raw = match[1];
    }
  }

  if (!raw) {
    return { hasMilestone: false, major: Number.POSITIVE_INFINITY, minor: Number.POSITIVE_INFINITY, raw: '' };
  }

  const numMatch = raw.match(/^R?(\d+)(?:\.(\d+))?$/i);
  if (numMatch) {
    const major = parseInt(numMatch[1], 10);
    const minor = numMatch[2] ? parseInt(numMatch[2], 10) : 0;
    return { hasMilestone: true, major, minor, raw: raw.toUpperCase() };
  }

  return { hasMilestone: true, major: Number.POSITIVE_INFINITY, minor: Number.POSITIVE_INFINITY, raw: raw.toUpperCase() };
}

/**
 * Resolves a primary identifier for tie-breaking.
 * @param {object} item
 * @returns {string}
 */
function resolveItemId(item) {
  return String(item.conversationId || item.clusterId || item.id || '');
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
 * Sorts any list of board cards (sessions, clusters, or mixed) stably according to configurable modes:
 * - 'manual': Pinned first, custom rank, creation timestamp descending, ID tie-breaker.
 * - 'recent': Pinned first, live working items, latest activity timestamp descending, tie-breaker.
 * - 'triage': Pinned first, health triage rank (blocked -> waiting -> active in-progress -> idle in-progress -> completed), latest activity, tie-breaker.
 * - 'progress-desc': Pinned first, completion percent descending (100% -> 0%), latest activity, tie-breaker.
 * - 'progress-asc': Pinned first, completion percent ascending (0% -> 100%), latest activity, tie-breaker.
 * - 'milestone': Pinned first, roadmap milestone chronological (R1, R2, R10...), creation timestamp, tie-breaker.
 *
 * @param {Array<object>} cards
 * @param {object} [options={}]
 * @param {string} [options.sortMode='manual']
 * @param {Map<string, number> | Record<string, number>} [options.customOrderMap]
 * @returns {Array<object>}
 */
export function sortBoardCards(cards, options = {}) {
  if (!Array.isArray(cards)) {
    throw new TypeError('CRITICAL: cards must be an Array.');
  }
  if (options !== null && typeof options !== 'object') {
    throw new TypeError('CRITICAL: options must be an object or undefined.');
  }

  const sortMode = options.sortMode !== undefined && options.sortMode !== null ? options.sortMode : DEFAULT_SORT_MODE;
  if (typeof sortMode !== 'string' || !VALID_SORT_MODES.includes(sortMode)) {
    throw new TypeError(`CRITICAL: sortMode must be one of: ${VALID_SORT_MODES.join(', ')}.`);
  }

  const customOrder = options.customOrderMap || null;

  return [...cards].sort((a, b) => {
    if (!a && !b) return 0;
    if (!a) return 1;
    if (!b) return -1;

    // 1. Pinned items always take precedence across all sorting modes
    const aPinned = Boolean(a.pinned);
    const bPinned = Boolean(b.pinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }

    if (sortMode === 'recent') {
      const aWorking = Boolean(a.isWorking);
      const bWorking = Boolean(b.isWorking);
      if (aWorking !== bWorking) {
        return aWorking ? -1 : 1;
      }
      const aTime = resolveActivityTimestamp(a);
      const bTime = resolveActivityTimestamp(b);
      if (aTime !== bTime) {
        return bTime - aTime;
      }
    } else if (sortMode === 'triage') {
      const aRank = resolveTriageRank(a);
      const bRank = resolveTriageRank(b);
      if (aRank !== bRank) {
        return aRank - bRank;
      }
      const aTime = resolveActivityTimestamp(a);
      const bTime = resolveActivityTimestamp(b);
      if (aTime !== bTime) {
        return bTime - aTime;
      }
    } else if (sortMode === 'progress-desc') {
      const aPct = resolveProgressPercent(a);
      const bPct = resolveProgressPercent(b);
      if (aPct !== bPct) {
        return bPct - aPct;
      }
      const aTime = resolveActivityTimestamp(a);
      const bTime = resolveActivityTimestamp(b);
      if (aTime !== bTime) {
        return bTime - aTime;
      }
    } else if (sortMode === 'progress-asc') {
      const aPct = resolveProgressPercent(a);
      const bPct = resolveProgressPercent(b);
      if (aPct !== bPct) {
        return aPct - bPct;
      }
      const aTime = resolveActivityTimestamp(a);
      const bTime = resolveActivityTimestamp(b);
      if (aTime !== bTime) {
        return bTime - aTime;
      }
    } else if (sortMode === 'milestone') {
      const aMs = resolveMilestoneSortKey(a);
      const bMs = resolveMilestoneSortKey(b);
      if (aMs.hasMilestone !== bMs.hasMilestone) {
        return aMs.hasMilestone ? -1 : 1;
      }
      if (aMs.hasMilestone && bMs.hasMilestone) {
        if (aMs.major !== bMs.major) {
          return aMs.major - bMs.major;
        }
        if (aMs.minor !== bMs.minor) {
          return aMs.minor - bMs.minor;
        }
        if (aMs.raw !== bMs.raw) {
          return aMs.raw.localeCompare(bMs.raw, undefined, { numeric: true, sensitivity: 'base' });
        }
      }
      const aCreated = resolveCreationTimestamp(a);
      const bCreated = resolveCreationTimestamp(b);
      if (aCreated !== bCreated) {
        return bCreated.localeCompare(aCreated);
      }
    } else {
      // Manual / Custom
      const aRank = resolveOrderRank(a, customOrder, a.clusterId ? 'clusterId' : 'conversationId');
      const bRank = resolveOrderRank(b, customOrder, b.clusterId ? 'clusterId' : 'conversationId');
      if (Number.isFinite(aRank) && Number.isFinite(bRank) && aRank !== bRank) {
        return aRank - bRank;
      }

      // Inactive 100% completed / shipped cards sort below active & incomplete cards by default
      const aCompleted = isInactiveCompletedCard(a);
      const bCompleted = isInactiveCompletedCard(b);
      if (aCompleted !== bCompleted) {
        return aCompleted ? 1 : -1;
      }

      if (aRank !== bRank) {
        return aRank - bRank;
      }

      const aCreated = resolveCreationTimestamp(a);
      const bCreated = resolveCreationTimestamp(b);
      if (aCreated !== bCreated) {
        return bCreated.localeCompare(aCreated);
      }

      // Title stability fallback when items have titles
      const aTitle = String(a.title || '');
      const bTitle = String(b.title || '');
      if (aTitle && bTitle && aTitle !== bTitle) {
        return aTitle.localeCompare(bTitle);
      }
    }

    // Deterministic tie-breaker
    const aId = resolveItemId(a);
    const bId = resolveItemId(b);
    return aId.localeCompare(bId);
  });
}

/**
 * Sorts sessions stably (delegates to sortBoardCards).
 * @param {Array<object>} sessions
 * @param {object} [options]
 * @param {string} [options.sortMode='manual']
 * @param {Map<string, number> | Record<string, number>} [options.customOrderMap]
 * @returns {Array<object>}
 */
export function sortSessionsStably(sessions, options = {}) {
  if (!Array.isArray(sessions)) {
    throw new TypeError('CRITICAL: sessions must be an Array.');
  }
  return sortBoardCards(sessions, options);
}

/**
 * Sorts clusters stably (delegates to sortBoardCards).
 * @param {Array<object>} clusters
 * @param {object} [options]
 * @param {string} [options.sortMode='manual']
 * @param {Map<string, number> | Record<string, number>} [options.customOrderMap]
 * @returns {Array<object>}
 */
export function sortClustersStably(clusters, options = {}) {
  if (!Array.isArray(clusters)) {
    throw new TypeError('CRITICAL: clusters must be an Array.');
  }
  return sortBoardCards(clusters, options);
}
