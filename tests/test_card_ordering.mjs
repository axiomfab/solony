import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomOrderMap,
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
    message: /CRITICAL: sessions must be an Array\./
  });
  assert.throws(() => sortSessionsStably('invalid'), {
    name: 'TypeError',
    message: /CRITICAL: sessions must be an Array\./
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
    message: /CRITICAL: clusters must be an Array\./
  });
  assert.throws(() => sortClustersStably({}), {
    name: 'TypeError',
    message: /CRITICAL: clusters must be an Array\./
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
