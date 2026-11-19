import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VALID_SORT_MODES,
  DEFAULT_SORT_MODE,
  buildCustomOrderMap,
  isInactiveCompletedCard,
  sortBoardCards,
  sortSessionsStably,
  sortClustersStably
} from '../src/core/card-ordering.mjs';

test('sortSessionsStably - Happy Path: preserves stable order during live updates, respects pinned and custom ordering', () => {
  const s1 = { conversationId: 's1', createdAt: '2026-11-09T10:00:00Z', updatedAt: '2026-11-09T10:00:00Z', pinned: false };
  const s2 = { conversationId: 's2', createdAt: '2026-11-09T10:05:00Z', updatedAt: '2026-11-09T10:05:00Z', pinned: false };
  const s3 = { conversationId: 's3', createdAt: '2026-11-09T09:00:00Z', updatedAt: '2026-11-09T09:00:00Z', pinned: true };

  // Initial sort: pinned (s3) first, then s2 (newer createdAt), then s1
  const sortedInitial = sortSessionsStably([s1, s2, s3]);
  assert.deepEqual(sortedInitial.map((s) => s.conversationId), ['s3', 's2', 's1']);

  // Simulate background live update on s1: s1.updatedAt becomes latest (10:15:00Z)
  const s1Updated = { ...s1, updatedAt: '2026-11-09T10:15:00Z', progress: { percent: 80 } };
  const sortedLive = sortSessionsStably([s1Updated, s2, s3]);
  // Position MUST NOT jump! s3 is pinned, s2 was created after s1
  assert.deepEqual(sortedLive.map((s) => s.conversationId), ['s3', 's2', 's1']);

  // Custom ordering override
  const customOrderMap = buildCustomOrderMap(['s1', 's2']);
  const sortedCustom = sortSessionsStably([s1Updated, s2, s3], { customOrderMap });
  // s3 is pinned so still first, but s1 has explicit rank 0, s2 has rank 1
  assert.deepEqual(sortedCustom.map((s) => s.conversationId), ['s3', 's1', 's2']);
});

test('sortSessionsStably - Failure Path 1 & 2: invalid sessions or options throw TypeError', () => {
  assert.throws(() => sortSessionsStably(null), {
    name: 'TypeError',
    message: /CRITICAL: (?:sessions|cards) must be an Array\./
  });
  assert.throws(() => sortSessionsStably('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: (?:sessions|cards) must be an Array\./
  });
  assert.throws(() => sortSessionsStably([], 'not_an_object'), {
    name: 'TypeError',
    message: /CRITICAL: options must be an object/
  });
});

test('sortClustersStably - Happy Path: sorts clusters by custom rank, creation time, or title', () => {
  const c1 = { clusterId: 'c1', title: 'Beta Core', createdAt: '2026-11-09T10:00:00Z' };
  const c2 = { clusterId: 'c2', title: 'Alpha Feature', createdAt: '2026-11-09T10:30:00Z' };

  // Newer created first
  const sorted = sortClustersStably([c1, c2]);
  assert.deepEqual(sorted.map((c) => c.clusterId), ['c2', 'c1']);

  // Custom ordering
  const customOrder = buildCustomOrderMap(['c1', 'c2']);
  const sortedCustom = sortClustersStably([c1, c2], { customOrderMap: customOrder });
  assert.deepEqual(sortedCustom.map((c) => c.clusterId), ['c1', 'c2']);
});

test('sortClustersStably - Failure Path 1 & 2: invalid clusters or options throw TypeError', () => {
  assert.throws(() => sortClustersStably(null), {
    name: 'TypeError',
    message: /CRITICAL: (?:clusters|cards) must be an Array\./
  });
  assert.throws(() => sortClustersStably({}), {
    name: 'TypeError',
    message: /CRITICAL: (?:clusters|cards) must be an Array\./
  });
  assert.throws(() => sortClustersStably([], 12345), {
    name: 'TypeError',
    message: /CRITICAL: options must be an object/
  });
});

test('buildCustomOrderMap - Happy Path: maps IDs to continuous zero-based rank indices', () => {
  const map = buildCustomOrderMap(['card-b', 'card-a', 'card-c']);
  assert.equal(map.get('card-b'), 0);
  assert.equal(map.get('card-a'), 1);
  assert.equal(map.get('card-c'), 2);
  assert.equal(map.size, 3);
});

test('buildCustomOrderMap - Failure Path 1 & 2: non-array or invalid id element throws TypeError', () => {
  assert.throws(() => buildCustomOrderMap(null), {
    name: 'TypeError',
    message: /CRITICAL: orderedIds must be an Array\./
  });
  assert.throws(() => buildCustomOrderMap(['valid', '']), {
    name: 'TypeError',
    message: /CRITICAL: ID at index 1 must be a non-empty string\./
  });
  assert.throws(() => buildCustomOrderMap(['valid', 42]), {
    name: 'TypeError',
    message: /CRITICAL: ID at index 1 must be a non-empty string\./
  });
});

test('sortBoardCards - Happy Path: sorts correctly across all candidate sorting modes', () => {
  assert.equal(DEFAULT_SORT_MODE, 'manual');
  assert.deepEqual(VALID_SORT_MODES, ['manual', 'recent', 'triage', 'progress-desc', 'progress-asc', 'milestone']);

  // Mode: recent
  const sRecent1 = { conversationId: 's1', updatedAt: '2026-11-10T09:00:00Z', isWorking: false };
  const sRecent2 = { conversationId: 's2', updatedAt: '2026-11-10T12:00:00Z', isWorking: false };
  const sRecent3 = { conversationId: 's3', updatedAt: '2026-11-10T08:00:00Z', isWorking: true }; // actively working takes precedence
  const sRecentPinned = { conversationId: 's4', updatedAt: '2026-11-10T01:00:00Z', pinned: true }; // pinned always first
  const sortedRecent = sortBoardCards([sRecent1, sRecent2, sRecent3, sRecentPinned], { sortMode: 'recent' });
  assert.deepEqual(sortedRecent.map((s) => s.conversationId), ['s4', 's3', 's2', 's1']);

  // Mode: triage
  const tBlocked = { conversationId: 't1', status: 'BLOCKED' };
  const tWaiting = { conversationId: 't2', status: 'WAITING_FOR_USER' };
  const tWorking = { conversationId: 't3', status: 'IN_PROGRESS', isWorking: true };
  const tIdle = { conversationId: 't4', status: 'IN_PROGRESS', isWorking: false };
  const tCompleted = { conversationId: 't5', status: 'COMPLETED' };
  const tConflict = { conversationId: 't6', status: 'IN_PROGRESS', git: { hasConflict: true } }; // conflict treated as priority tier 0
  const sortedTriage = sortBoardCards([tCompleted, tIdle, tWorking, tWaiting, tBlocked, tConflict], { sortMode: 'triage' });
  // Conflict and Blocked come first, then Waiting, then Working, then Idle, then Completed
  assert.deepEqual(sortedTriage.map((s) => s.conversationId), ['t1', 't6', 't2', 't3', 't4', 't5']);

  // Mode: progress-desc & progress-asc
  const p0 = { conversationId: 'p0', progress: { percent: 0 } };
  const p50 = { conversationId: 'p50', progress: { percent: 50 } };
  const p100 = { conversationId: 'p100', progress: { percent: 100 } };
  const pPinned = { conversationId: 'pP', progress: { percent: 10 }, pinned: true };

  const sortedDesc = sortBoardCards([p0, p100, p50, pPinned], { sortMode: 'progress-desc' });
  assert.deepEqual(sortedDesc.map((s) => s.conversationId), ['pP', 'p100', 'p50', 'p0']);

  const sortedAsc = sortBoardCards([p100, p0, p50, pPinned], { sortMode: 'progress-asc' });
  assert.deepEqual(sortedAsc.map((s) => s.conversationId), ['pP', 'p0', 'p50', 'p100']);

  // Mode: milestone
  const m1 = { conversationId: 'm1', roadmapItemId: 'R1' };
  const m2 = { conversationId: 'm2', roadmapItemId: 'R2' };
  const m10 = { conversationId: 'm10', roadmapItemId: 'R10' };
  const m1_1 = { conversationId: 'm1.1', roadmapItemId: 'R1.1' };
  const mNone = { conversationId: 'mNone', title: 'Exploration session without milestone' };
  const mPinned = { conversationId: 'mPinned', roadmapItemId: 'R5', pinned: true };

  const sortedMilestone = sortBoardCards([m10, m2, mNone, m1, m1_1, mPinned], { sortMode: 'milestone' });
  // Pinned first, then R1, then R1.1, then R2, then R10, then items with no milestone
  assert.deepEqual(sortedMilestone.map((s) => s.conversationId), ['mPinned', 'm1', 'm1.1', 'm2', 'm10', 'mNone']);

  // Mixed list: clusters and sessions together
  const mixedCluster = { clusterId: 'c1', title: 'Cluster R1', roadmapItemId: 'R1', progress: { percent: 90 } };
  const mixedSession = { conversationId: 's1', title: 'Session R2', roadmapItemId: 'R2', progress: { percent: 40 } };
  const sortedMixed = sortBoardCards([mixedSession, mixedCluster], { sortMode: 'progress-desc' });
  assert.deepEqual(sortedMixed.map((item) => item.clusterId || item.conversationId), ['c1', 's1']);
});

test('sortBoardCards - Failure Path 1 & 2: invalid cards, options, or sortMode throw TypeError', () => {
  assert.throws(() => sortBoardCards(null), {
    name: 'TypeError',
    message: /CRITICAL: cards must be an Array\./
  });
  assert.throws(() => sortBoardCards('not_an_array'), {
    name: 'TypeError',
    message: /CRITICAL: cards must be an Array\./
  });
  assert.throws(() => sortBoardCards([], 'not_an_object'), {
    name: 'TypeError',
    message: /CRITICAL: options must be an object or undefined\./
  });
  assert.throws(() => sortBoardCards([], { sortMode: 'invalid_mode' }), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of: manual, recent, triage, progress-desc, progress-asc, milestone\./
  });
  assert.throws(() => sortBoardCards([], { sortMode: 123 }), {
    name: 'TypeError',
    message: /CRITICAL: sortMode must be one of: manual, recent, triage, progress-desc, progress-asc, milestone\./
  });
});

test('R38 (#73) isInactiveCompletedCard & default sorting - Happy Path: sorts inactive 100% completed sessions below active and incomplete sessions', () => {
  assert.equal(isInactiveCompletedCard({ isWorking: false, progress: { percent: 100 } }), true);
  assert.equal(isInactiveCompletedCard({ isWorking: false, status: 'COMPLETED', progress: { percent: 0 } }), true);
  assert.equal(isInactiveCompletedCard({ isWorking: false, status: 'SHIPPED' }), true);
  assert.equal(isInactiveCompletedCard({ isWorking: true, progress: { percent: 100, status: 'COMPLETED' } }), false);
  assert.equal(isInactiveCompletedCard({ isWorking: false, progress: { percent: 99, status: 'IN_PROGRESS' } }), false);

  const completedNewer = {
    conversationId: 'c-done-100',
    createdAt: '2026-11-10T12:00:00Z',
    isWorking: false,
    progress: { percent: 100 } // even without status === 'COMPLETED'
  };
  const completedStatus = {
    conversationId: 'c-done-status',
    createdAt: '2026-11-10T11:30:00Z',
    isWorking: false,
    status: 'COMPLETED',
    progress: { percent: 100 }
  };
  const activeWorking = {
    conversationId: 'a-working',
    createdAt: '2026-11-10T09:00:00Z',
    isWorking: true,
    progress: { percent: 45, status: 'IN_PROGRESS' }
  };
  const active100Working = {
    conversationId: 'a-working-100',
    createdAt: '2026-11-10T10:00:00Z',
    isWorking: true,
    progress: { percent: 100, status: 'COMPLETED' }
  };
  const idleIncomplete = {
    conversationId: 'i-50',
    createdAt: '2026-11-10T08:00:00Z',
    isWorking: false,
    progress: { percent: 50, status: 'IN_PROGRESS' }
  };
  const pinnedCompleted = {
    conversationId: 'p-done',
    createdAt: '2026-11-10T01:00:00Z',
    pinned: true,
    isWorking: false,
    progress: { percent: 100, status: 'COMPLETED' }
  };

  // Default (manual) mode: pinned first, then active/incomplete (newest createdAt first), then inactive 100% completed
  const sortedDefault = sortSessionsStably([
    completedNewer,
    idleIncomplete,
    activeWorking,
    completedStatus,
    active100Working,
    pinnedCompleted
  ]);
  assert.deepEqual(
    sortedDefault.map((s) => s.conversationId),
    ['p-done', 'a-working-100', 'a-working', 'i-50', 'c-done-100', 'c-done-status']
  );

  // Explicit customOrderMap between two cards preserves manual drag order, while unranked active card stays above ranked completed card
  const customOrderMap = buildCustomOrderMap(['c-done-100', 'c-done-status']);
  const sortedWithCustom = sortSessionsStably([completedStatus, completedNewer, activeWorking], { customOrderMap });
  assert.deepEqual(sortedWithCustom.map((s) => s.conversationId), ['a-working', 'c-done-100', 'c-done-status']);

  // Triage mode: inactive 100% with IN_PROGRESS status ranks as completed (5) behind idle <100% (3) and active (2)
  const triage100NoStatus = {
    conversationId: 't-100',
    isWorking: false,
    status: 'IN_PROGRESS',
    progress: { percent: 100 },
    updatedAt: '2026-11-10T12:00:00Z'
  };
  const sortedTriage = sortBoardCards([triage100NoStatus, idleIncomplete, activeWorking], { sortMode: 'triage' });
  assert.deepEqual(sortedTriage.map((s) => s.conversationId), ['a-working', 'i-50', 't-100']);
});

test('R38 (#73) isInactiveCompletedCard - Failure Path 1 & 2: rejects non-object inputs', () => {
  assert.throws(() => isInactiveCompletedCard(null), {
    name: 'TypeError',
    message: /CRITICAL: item must be a non-null plain object\./
  });
  assert.throws(() => isInactiveCompletedCard([]), {
    name: 'TypeError',
    message: /CRITICAL: item must be a non-null plain object\./
  });
  assert.throws(() => isInactiveCompletedCard('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: item must be a non-null plain object\./
  });
});
