import assert from 'node:assert/strict';
import test from 'node:test';
import type { OfflineQueueItem } from '../types/domain.ts';
import { filterOfflineQueueForActor, getUserCacheKey } from './offlineDb.ts';

test('getUserCacheKey produces isolated per-UID keys', () => {
  const adminKey = getUserCacheKey('uid-admin-1');
  const viewerKey = getUserCacheKey('uid-viewer-2');
  assert.notEqual(adminKey, viewerKey);
  assert.ok(adminKey.endsWith(':uid-admin-1'));
  assert.ok(viewerKey.endsWith(':uid-viewer-2'));
});

test('filterOfflineQueueForActor keeps only items owned by the active actorUid and ignores mismatched or legacy items', () => {
  const queue: OfflineQueueItem[] = [
    {
      id: 'oq-1',
      actorUid: 'uid-admin-1',
      operationType: 'save_disbursements',
      payload: { reportId: 'r1' },
      createdAt: '2026-10-10T08:00:00Z',
      retryCount: 0,
    },
    {
      id: 'oq-2',
      actorUid: 'uid-staff-2',
      operationType: 'create_tractor',
      payload: { manifestNumber: 'M-1' },
      createdAt: '2026-10-10T08:05:00Z',
      retryCount: 0,
    },
    {
      id: 'oq-legacy',
      operationType: 'approve_tractor',
      payload: { tractorId: 'tr-1' },
      createdAt: '2026-10-10T08:10:00Z',
      retryCount: 0,
    },
  ];

  const forStaff = filterOfflineQueueForActor(queue, 'uid-staff-2');
  assert.equal(forStaff.length, 1);
  assert.equal(forStaff[0].id, 'oq-2');

  const forAdmin = filterOfflineQueueForActor(queue, 'uid-admin-1');
  assert.equal(forAdmin.length, 1);
  assert.equal(forAdmin[0].id, 'oq-1');

  assert.deepEqual(filterOfflineQueueForActor(queue, 'uid-other-3'), []);
  assert.deepEqual(filterOfflineQueueForActor(queue, ''), []);
});
