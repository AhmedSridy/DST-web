import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultWorkspaceViewState,
  loadWorkspaceViewState,
  saveWorkspaceViewState,
  type StorageLike,
} from './viewStatePersistence.ts';

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test('viewStatePersistence round-trips selected association page across tab switches and isolates users', () => {
  const storage = makeMemoryStorage();
  const base = createDefaultWorkspaceViewState('gov-ismailia', '2026-11-24');

  const updated = {
    ...base,
    activeTab: 'associations',
    associations: {
      govId: 'gov-suez',
      centerId: 'ctr-suz-central',
      searchQuery: 'السلام',
      showInactive: true,
      selectedAssociationId: 'assoc-suz-01',
    },
    balances: {
      asOfDate: '2026-11-22',
      govFilter: 'gov-suez',
      searchQuery: 'السلام',
      hideUnrecorded: true,
      selectedAssociationId: 'assoc-suz-01',
    },
  };

  saveWorkspaceViewState('uid-1', updated, storage);

  const restored = loadWorkspaceViewState('uid-1', 'gov-ismailia', '2026-11-24', storage);
  assert.deepEqual(restored, updated);

  // Different user gets clean defaults
  const otherUser = loadWorkspaceViewState('uid-2', 'gov-ismailia', '2026-11-24', storage);
  assert.equal(otherUser.associations.selectedAssociationId, null);
  assert.equal(otherUser.associations.govId, 'gov-ismailia');
});

test('viewStatePersistence handles corrupted storage JSON safely without throwing', () => {
  const storage = makeMemoryStorage();
  storage.setItem('dst_workspace_view_state_v1:uid-1', '{broken-json');

  const restored = loadWorkspaceViewState('uid-1', 'gov-ismailia', '2026-11-24', storage);
  assert.equal(restored.activeTab, 'dashboard');
  assert.equal(restored.associations.selectedAssociationId, null);
});
