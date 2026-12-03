import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateLocalSession,
  clearNativeLocalSession,
  getActiveLocalSession,
  resetLocalSessionForTests,
  type LocalSessionRuntime,
} from './localSession';
import type { NativeDeviceIdentityPlugin } from './NativeDeviceIdentityPlugin';

function makePlugin(overrides: Partial<NativeDeviceIdentityPlugin> = {}): NativeDeviceIdentityPlugin {
  return {
    async activateLocalSession() {
      return {
        ownerUid: 'device_12345678-1234-1234-1234-123456789abc',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
    async clearLocalSession() {
      return { ownerUid: null };
    },
    ...overrides,
  };
}

test('activates a native-only LocalSession without granting Gateway authentication', async () => {
  resetLocalSessionForTests();
  const runtime: LocalSessionRuntime = {
    isNativeAvailable: () => true,
    plugin: makePlugin(),
    now: () => new Date('2026-12-03T00:00:00.000Z'),
  };

  const session = await activateLocalSession(runtime);
  assert.equal(session.kind, 'local');
  assert.equal(session.ownerUid, 'device_12345678-1234-1234-1234-123456789abc');
  assert.equal(session.authenticated, false);
  assert.equal(session.gatewayAuthorized, false);
  assert.equal(session.startedAt, '2026-12-03T00:00:00.000Z');
  assert.deepEqual(getActiveLocalSession(), session);
});

test('refuses browser-only LocalSession activation', async () => {
  resetLocalSessionForTests();
  await assert.rejects(
    activateLocalSession({ isNativeAvailable: () => false, plugin: makePlugin() }),
    /requires the native Android Device Identity plugin/
  );
  assert.equal(getActiveLocalSession(), null);
});

test('rejects malformed native identity and leaves LocalSession locked', async () => {
  resetLocalSessionForTests();
  const plugin = makePlugin({
    async activateLocalSession() {
      return {
        ownerUid: 'uid-from-javascript',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
  });

  await assert.rejects(
    activateLocalSession({ isNativeAvailable: () => true, plugin }),
    /response was invalid/
  );
  assert.equal(getActiveLocalSession(), null);
});

test('clears in-memory and native LocalSession state', async () => {
  resetLocalSessionForTests();
  let nativeClearCalled = false;
  const plugin = makePlugin({
    async clearLocalSession() {
      nativeClearCalled = true;
      return { ownerUid: null };
    },
  });
  await activateLocalSession({ isNativeAvailable: () => true, plugin });
  await clearNativeLocalSession({ isNativeAvailable: () => true, plugin });
  assert.equal(nativeClearCalled, true);
  assert.equal(getActiveLocalSession(), null);
});

test('native clear failure does not restore the in-memory session', async () => {
  resetLocalSessionForTests();
  const plugin = makePlugin({
    async clearLocalSession() {
      throw new Error('native lock failed');
    },
  });
  await activateLocalSession({ isNativeAvailable: () => true, plugin });
  await assert.rejects(
    clearNativeLocalSession({ isNativeAvailable: () => true, plugin }),
    /native lock failed/
  );
  assert.equal(getActiveLocalSession(), null);
});
