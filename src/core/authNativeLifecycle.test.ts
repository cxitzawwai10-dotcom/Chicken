import test from 'node:test';
import assert from 'node:assert/strict';
import {
  abortAllTrackedWork,
  getAuthSessionEpoch,
  getTrackedAuthSessionUid,
  handleAuthSessionTransition,
  isAuthSessionActive,
  registerAuthTransitionAbortHook,
  resetAuthNativeLifecycleForTests,
} from './authNativeLifecycle';

test('authNativeLifecycle: sign-in activates session, logout aborts tracked work and bumps epoch', async () => {
  resetAuthNativeLifecycleForTests();
  const events: string[] = [];
  const unregister = registerAuthTransitionAbortHook((reason) => {
    events.push(`abort:${reason}`);
  });

  const signInRes = await handleAuthSessionTransition('uid_alice', {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => {
        events.push('check_storage');
      },
      syncNativeOwner: async (uid) => {
        events.push(`sync:${uid ?? 'null'}`);
      },
      clearSelection: () => {
        events.push('clear_selection');
      },
    },
  });

  assert.equal(signInRes.ownerUid, 'uid_alice');
  assert.equal(signInRes.isNative, true);
  assert.equal(signInRes.loggedOut, false);
  assert.equal(getTrackedAuthSessionUid(), 'uid_alice');
  assert.equal(isAuthSessionActive('uid_alice', signInRes.epoch), true);

  const logoutRes = await handleAuthSessionTransition(null, {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => undefined,
      syncNativeOwner: async (uid) => {
        events.push(`sync:${uid ?? 'null'}`);
      },
      clearSelection: () => {
        events.push('clear_selection');
      },
    },
  });

  assert.equal(logoutRes.loggedOut, true);
  assert.equal(logoutRes.ownerUid, null);
  assert.equal(getTrackedAuthSessionUid(), null);
  assert.equal(isAuthSessionActive('uid_alice', signInRes.epoch), false);
  assert.ok(logoutRes.epoch > signInRes.epoch);
  assert.deepEqual(events, [
    'check_storage',
    'sync:uid_alice',
    'abort:USER_SIGNED_OUT',
    'clear_selection',
    'sync:null',
  ]);

  unregister();
});

test('authNativeLifecycle: account switch tears down A before activating B and invalidates stale epochs', async () => {
  resetAuthNativeLifecycleForTests();
  const steps: string[] = [];
  const unregister = registerAuthTransitionAbortHook((reason) => {
    steps.push(`abort:${reason}`);
  });

  const first = await handleAuthSessionTransition('uid_alice', {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => steps.push('storage:alice'),
      syncNativeOwner: async (uid) => {
        steps.push(`sync:${uid ?? 'null'}`);
      },
      clearSelection: () => steps.push('clear_selection'),
    },
  });

  const second = await handleAuthSessionTransition('uid_bob', {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => steps.push('storage:bob'),
      syncNativeOwner: async (uid) => {
        steps.push(`sync:${uid ?? 'null'}`);
      },
      clearSelection: () => steps.push('clear_selection'),
    },
  });

  assert.equal(second.switchedAccount, true);
  assert.equal(second.ownerUid, 'uid_bob');
  assert.equal(isAuthSessionActive('uid_alice', first.epoch), false);
  assert.equal(isAuthSessionActive('uid_bob', first.epoch), false);
  assert.equal(isAuthSessionActive('uid_bob', second.epoch), true);

  assert.deepEqual(steps, [
    'storage:alice',
    'sync:uid_alice',
    'abort:ACCOUNT_SWITCHED',
    'clear_selection',
    'sync:null',
    'storage:bob',
    'sync:uid_bob',
  ]);

  unregister();
});

test('authNativeLifecycle: native storage failure fails closed and clears active owner', async () => {
  resetAuthNativeLifecycleForTests();
  const syncCalls: Array<string | null> = [];
  let cleared = 0;
  const startingEpoch = getAuthSessionEpoch();

  await assert.rejects(
    () =>
      handleAuthSessionTransition('uid_charlie', {
        lifecycleRuntime: {
          isNativeEnvironment: () => true,
          assertNativeStorageReady: () => {
            throw new Error('SQLCipher plugin unavailable');
          },
          syncNativeOwner: async (uid) => {
            syncCalls.push(uid);
          },
          clearSelection: () => {
            cleared += 1;
          },
        },
      }),
    /SQLCipher plugin unavailable/
  );

  assert.equal(getTrackedAuthSessionUid(), null);
  assert.ok(getAuthSessionEpoch() > startingEpoch);
  assert.equal(isAuthSessionActive('uid_charlie', startingEpoch), false);
  assert.equal(cleared, 1);
  assert.deepEqual(syncCalls, [null]);
});

test('authNativeLifecycle: abortAllTrackedWork isolates hook exceptions so all listeners run', () => {
  resetAuthNativeLifecycleForTests();
  let secondHookRan = false;
  const u1 = registerAuthTransitionAbortHook(() => {
    throw new Error('hook-1-error');
  });
  const u2 = registerAuthTransitionAbortHook(() => {
    secondHookRan = true;
  });

  abortAllTrackedWork('TEST_CANCEL');
  assert.equal(secondHookRan, true);

  u1();
  u2();
});

test('authNativeLifecycle: concurrent logout supersedes slower in-flight sign-in without resurrecting old owner', async () => {
  resetAuthNativeLifecycleForTests();
  const syncedUids: Array<string | null> = [];
  let releaseAliceSync!: () => void;
  const aliceSyncGate = new Promise<void>((resolve) => {
    releaseAliceSync = resolve;
  });

  const signInPromise = handleAuthSessionTransition('uid_alice', {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => undefined,
      syncNativeOwner: async (uid) => {
        if (uid === 'uid_alice') {
          await aliceSyncGate;
        }
        syncedUids.push(uid);
      },
      clearSelection: () => undefined,
    },
  });

  // Logout arrives before uid_alice's native owner sync finishes
  const logoutRes = await handleAuthSessionTransition(null, {
    previousUid: 'uid_alice',
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => undefined,
      syncNativeOwner: async (uid) => {
        syncedUids.push(uid);
      },
      clearSelection: () => undefined,
    },
  });

  assert.equal(logoutRes.loggedOut, true);
  assert.equal(getTrackedAuthSessionUid(), null);

  releaseAliceSync();
  const staleSignInRes = await signInPromise;

  assert.equal(getTrackedAuthSessionUid(), null);
  assert.equal(staleSignInRes.ownerUid, null);
  assert.equal(isAuthSessionActive('uid_alice', staleSignInRes.epoch), false);
  // Last synced native owner must be null, never uid_alice
  assert.equal(syncedUids[syncedUids.length - 1], null);
});
