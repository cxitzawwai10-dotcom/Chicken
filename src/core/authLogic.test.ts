import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessProject,
  extractAuthErrorCode,
  isFirebaseSessionCredentialFailure,
  getLegacyMigrationStatusFromDb,
  mapFirebaseAuthError,
  planLegacyMigration,
  sanitizeProjectPatchForOwner,
  shouldTriggerUnauthorizedSignOut,
  validateAuthForm,
} from './authLogic';
import { createEmptyProject } from './studioEngine';

test('validateAuthForm validates sign-in, sign-up, and password reset fields strictly', () => {
  const emptySignIn = validateAuthForm({
    mode: 'signin',
    email: '',
    password: '',
  });
  assert.equal(emptySignIn.valid, false);
  assert.ok(emptySignIn.fieldErrors.email);
  assert.ok(emptySignIn.fieldErrors.password);

  const badEmail = validateAuthForm({
    mode: 'signin',
    email: 'not-an-email',
    password: 'secret',
  });
  assert.equal(badEmail.valid, false);
  assert.ok(badEmail.fieldErrors.email);

  const mismatchSignup = validateAuthForm({
    mode: 'signup',
    displayName: 'Aung',
    email: 'aung@example.com',
    password: 'password123',
    confirmPassword: 'password999',
  });
  assert.equal(mismatchSignup.valid, false);
  assert.ok(mismatchSignup.fieldErrors.confirmPassword);

  const validSignup = validateAuthForm({
    mode: 'signup',
    displayName: 'Ko Thiha',
    email: 'thiha@example.com',
    password: 'password123',
    confirmPassword: 'password123',
  });
  assert.equal(validSignup.valid, true);
  assert.equal(validSignup.formError, null);

  const invalidReset = validateAuthForm({
    mode: 'reset',
    email: 'bad-email',
    password: '',
  });
  assert.equal(invalidReset.valid, false);
  assert.ok(invalidReset.fieldErrors.email);
  assert.equal(invalidReset.fieldErrors.password, undefined);

  const validReset = validateAuthForm({
    mode: 'reset',
    email: 'thiha@example.com',
    password: '',
  });
  assert.equal(validReset.valid, true);
  assert.equal(validReset.formError, null);
});

test('mapFirebaseAuthError, extractAuthErrorCode, and shouldTriggerUnauthorizedSignOut behave reliably', () => {
  assert.match(mapFirebaseAuthError({ code: 'auth/wrong-password' }), /မမှန်ကန်ပါ/);
  assert.match(mapFirebaseAuthError({ code: 'auth/invalid-login-credentials' }), /မမှန်ကန်ပါ/);
  assert.match(mapFirebaseAuthError({ code: 'auth/email-already-in-use' }), /ဖွင့်ထားပြီးသား/);
  assert.match(mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }), /Firebase Console/);
  assert.match(mapFirebaseAuthError({ code: 'auth/popup-closed-by-user' }), /Google Sign-In/);
  assert.match(mapFirebaseAuthError({ code: 'auth/unauthorized-domain' }), /Authorized domains/);

  assert.equal(
    extractAuthErrorCode(new Error('Firebase: Error (auth/email-already-in-use).')),
    'auth/email-already-in-use'
  );

  // Stale 401 when no user is signed in must NOT trigger forced sign-out banner
  assert.equal(
    shouldTriggerUnauthorizedSignOut({
      hasCurrentUser: false,
      trackedUid: null,
      intentionalSignOutInProgress: false,
    }),
    false
  );
  // Intentional sign-out in progress must NOT trigger session-expired banner
  assert.equal(
    shouldTriggerUnauthorizedSignOut({
      hasCurrentUser: true,
      trackedUid: 'uid_1',
      intentionalSignOutInProgress: true,
    }),
    false
  );
  // Active signed-in session hitting confirmed 401 DOES trigger recovery sign-out
  assert.equal(
    shouldTriggerUnauthorizedSignOut({
      hasCurrentUser: true,
      trackedUid: 'uid_1',
      intentionalSignOutInProgress: false,
    }),
    true
  );
});

test('canAccessProject enforces strict UID isolation and rejects unclaimed legacy docs', () => {
  const owned = { ...createEmptyProject('PROJECT_001', 'Mine'), owner_uid: 'uid_alpha' };
  const unclaimed = createEmptyProject('PROJECT_002', 'Legacy');

  assert.equal(canAccessProject(owned, 'uid_alpha'), true);
  assert.equal(canAccessProject(owned, 'uid_beta'), false);
  assert.equal(canAccessProject(unclaimed, 'uid_alpha'), false);
  assert.equal(canAccessProject(owned, null), false);
});

test('sanitizeProjectPatchForOwner strips owner_uid and migrated_at spoofing attempts', () => {
  const sanitized = sanitizeProjectPatchForOwner({
    owner_uid: 'attacker_uid',
    migrated_at: '2020-01-01T00:00:00.000Z',
    demo_mode: false,
  }) as Record<string, unknown>;

  assert.equal('owner_uid' in sanitized, false);
  assert.equal('migrated_at' in sanitized, false);
  assert.equal(sanitized.demo_mode, false);
});

test('planLegacyMigration associates unclaimed projects without overwriting owned ones and blocks second claimant', () => {
  const legacy1 = createEmptyProject('PROJECT_001', 'Legacy One');
  const legacy2 = createEmptyProject('PROJECT_002', 'Legacy Two');
  const otherOwned = { ...createEmptyProject('PROJECT_003', 'Other User'), owner_uid: 'uid_other' };

  const statusBefore = getLegacyMigrationStatusFromDb(
    { projects: [legacy1, legacy2, otherOwned], legacy_owner_uid: null, legacy_claimed_at: null },
    'uid_owner'
  );
  assert.equal(statusBefore.unclaimedCount, 2);
  assert.equal(statusBefore.availableToClaim, true);

  const plan = planLegacyMigration(
    { projects: [legacy1, legacy2, otherOwned], legacy_owner_uid: null, legacy_claimed_at: null },
    'uid_owner',
    '2026-11-27T05:00:00.000Z'
  );
  assert.equal(plan.claimedCount, 2);
  assert.equal(plan.updatedProjects[0].owner_uid, 'uid_owner');
  assert.equal(plan.updatedProjects[1].owner_uid, 'uid_owner');
  assert.equal(plan.updatedProjects[2].owner_uid, 'uid_other');

  assert.throws(() => {
    planLegacyMigration(
      {
        projects: plan.updatedProjects,
        legacy_owner_uid: plan.legacy_owner_uid,
        legacy_claimed_at: plan.legacy_claimed_at,
      },
      'uid_intruder',
      '2026-11-27T05:01:00.000Z'
    );
  }, /already been claimed/);
});


test('401 responses do not sign out a device-local session', () => {
  assert.equal(
    shouldTriggerUnauthorizedSignOut({
      hasCurrentUser: false,
      trackedUid: 'device_local_owner',
      intentionalSignOutInProgress: false,
      isLocalSession: true,
    }),
    false
  );
  assert.equal(
    shouldTriggerUnauthorizedSignOut({
      hasCurrentUser: true,
      trackedUid: 'firebase_account',
      intentionalSignOutInProgress: false,
      isLocalSession: false,
    }),
    true
  );
});

test('Local Mode fallback is limited to invalid Firebase credentials', () => {
  assert.equal(isFirebaseSessionCredentialFailure({ code: 'auth/user-token-expired' }), true);
  assert.equal(isFirebaseSessionCredentialFailure(new Error('Firebase ID token is invalid')), true);
  assert.equal(isFirebaseSessionCredentialFailure({ code: 'auth/network-request-failed' }), false);
  assert.equal(isFirebaseSessionCredentialFailure({ code: 'auth/too-many-requests' }), false);
  assert.equal(isFirebaseSessionCredentialFailure(new Error('temporary server unavailable')), false);
});
