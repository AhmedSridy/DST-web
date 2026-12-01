import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeFirestoreRestFields,
  isFirestoreOfflineError,
  isFirestorePermissionError,
} from './firestoreOfflineResilience.ts';

test('isFirestoreOfflineError detects unavailable codes and offline messages', () => {
  assert.equal(
    isFirestoreOfflineError(new Error('Failed to get document because the client is offline.')),
    true,
  );
  assert.equal(
    isFirestoreOfflineError({ code: 'unavailable', message: 'The operation could not be completed' }),
    true,
  );
  assert.equal(
    isFirestoreOfflineError(new Error('Could not reach Cloud Firestore backend.')),
    true,
  );
  assert.equal(
    isFirestoreOfflineError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }),
    false,
  );
});

test('isFirestorePermissionError detects permission-denied codes and messages', () => {
  assert.equal(
    isFirestorePermissionError({ code: 'permission-denied', message: 'denied' }),
    true,
  );
  assert.equal(
    isFirestorePermissionError(new Error('Missing or insufficient permissions.')),
    true,
  );
  assert.equal(
    isFirestorePermissionError(new Error('Failed to get document because the client is offline.')),
    false,
  );
});

test('decodeFirestoreRestFields decodes nested maps, arrays, booleans, and numbers', () => {
  const decoded = decodeFirestoreRestFields({
    uid: { stringValue: 'uid-123' },
    email: { stringValue: 'ahmedsridy@gmail.com' },
    role: { stringValue: 'admin' },
    isActive: { booleanValue: true },
    governorateIds: {
      arrayValue: {
        values: [{ stringValue: 'gov-ismailia' }, { stringValue: 'gov-suez' }],
      },
    },
    permissions: {
      mapValue: {
        fields: {
          canEdit: { booleanValue: true },
          canApprove: { booleanValue: false },
        },
      },
    },
  });

  assert.deepEqual(decoded, {
    uid: 'uid-123',
    email: 'ahmedsridy@gmail.com',
    role: 'admin',
    isActive: true,
    governorateIds: ['gov-ismailia', 'gov-suez'],
    permissions: {
      canEdit: true,
      canApprove: false,
    },
  });
});
