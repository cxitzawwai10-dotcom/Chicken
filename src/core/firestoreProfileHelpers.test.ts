import test from 'node:test';
import assert from 'node:assert/strict';
import { FirestoreOfflineError, isFirestoreOfflineError } from './firestoreProfileHelpers';

test('isFirestoreOfflineError detects offline and unavailable errors cleanly', () => {
  assert.equal(isFirestoreOfflineError(new FirestoreOfflineError()), true);
  assert.equal(
    isFirestoreOfflineError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isFirestoreOfflineError({ code: 'unavailable', message: 'Could not reach Cloud Firestore backend.' }),
    true
  );
  assert.equal(
    isFirestoreOfflineError(
      new Error(
        JSON.stringify({
          error: 'Failed to get document because the client is offline.',
          operationType: 'get',
          path: 'users/uid1',
        })
      )
    ),
    true
  );
});

test('isFirestoreOfflineError never misclassifies permission-denied or validation errors as offline', () => {
  assert.equal(
    isFirestoreOfflineError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }),
    false
  );
  assert.equal(
    isFirestoreOfflineError(new Error('Missing or insufficient permissions.')),
    false
  );
  assert.equal(isFirestoreOfflineError(new Error('Invalid argument')), false);
});
