import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activateLocalSession,
  clearNativeLocalSession,
  getActiveLocalSession,
  invalidatePendingLocalSessionActivation,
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


async function withMockLocalStorage(
  entries: Record<string, string>,
  run: () => Promise<void>
): Promise<void> {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const store = new Map(Object.entries(entries));
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        get length() {
          return store.size;
        },
        key(index: number) {
          return Array.from(store.keys())[index] ?? null;
        },
        getItem(key: string) {
          return store.get(key) ?? null;
        },
      },
    },
  });
  try {
    await run();
  } finally {
    if (previousWindow) {
      Object.defineProperty(globalThis, 'window', previousWindow);
    } else {
      Reflect.deleteProperty(globalThis, 'window');
    }
  }
}

test('activates a native-only LocalSession without granting Gateway authentication', async () => {
  resetLocalSessionForTests();
  const runtime: LocalSessionRuntime = {
    isNativeAvailable: () => true,
    plugin: makePlugin(),
    inspectOwnerNamespaces: async () => ({ owners: [] }),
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


test('does not publish or clear a newer session after an auth transition', async () => {
  resetLocalSessionForTests();
  let finishInventory: () => void = () => undefined;
  let nativeClearCalled = false;
  const plugin = makePlugin({
    async clearLocalSession() {
      nativeClearCalled = true;
      return { ownerUid: null };
    },
  });
  const activation = activateLocalSession({
    isNativeAvailable: () => true,
    plugin,
    inspectLegacyBrowserOwners: () => [],
    inspectOwnerNamespaces: () =>
      new Promise((resolve) => {
        finishInventory = () => resolve({ owners: [] });
      }),
  });

  await Promise.resolve();
  invalidatePendingLocalSessionActivation();
  finishInventory();

  await assert.rejects(activation, /superseded by a newer authentication transition/);
  assert.equal(nativeClearCalled, false);
  assert.equal(getActiveLocalSession(), null);
});



test('adopts one valid scoped browser owner candidate when SQLCipher is empty', async () => {
  resetLocalSessionForTests();
  let receivedCandidate: string | undefined;
  await withMockLocalStorage(
    {
      'cinematic_ai_studio_projects_v1_legacy_uid_123': JSON.stringify({
        active_project_id: 'project-1',
        projects: [{ owner_uid: 'legacy_uid_123' }],
      }),
      'cinematic_ai_studio_checkpoint_v1_legacy_uid_123': JSON.stringify({}),
    },
    async () => {
      const plugin = makePlugin({
        async activateLocalSession(options) {
          receivedCandidate = options?.legacyBrowserOwnerUid;
          return {
            ownerUid: 'legacy_uid_123',
            identityType: 'device-local',
            gatewayAuthorized: false,
          };
        },
      });
      const session = await activateLocalSession({
        isNativeAvailable: () => true,
        plugin,
        inspectOwnerNamespaces: async () => ({ owners: [] }),
      });
      assert.equal(receivedCandidate, 'legacy_uid_123');
      assert.equal(session.ownerUid, 'legacy_uid_123');
    }
  );
});

test('blocks a scoped browser cache that contains projects owned by another UID', async () => {
  resetLocalSessionForTests();
  let nativeActivationCalled = false;
  await withMockLocalStorage(
    {
      'cinematic_ai_studio_projects_v1_legacy_uid_123': JSON.stringify({
        active_project_id: 'project-1',
        projects: [{ owner_uid: 'different_uid_456' }],
      }),
    },
    async () => {
      const plugin = makePlugin({
        async activateLocalSession() {
          nativeActivationCalled = true;
          return {
            ownerUid: 'legacy_uid_123',
            identityType: 'device-local',
            gatewayAuthorized: false,
          };
        },
      });
      await assert.rejects(
        activateLocalSession({
          isNativeAvailable: () => true,
          plugin,
          inspectOwnerNamespaces: async () => ({ owners: [] }),
        }),
        /Multiple legacy browser data owners/
      );
      assert.equal(nativeActivationCalled, false);
    }
  );
});

test('passes one legacy browser owner candidate to native validation', async () => {
  resetLocalSessionForTests();
  let receivedCandidate: string | undefined;
  const plugin = makePlugin({
    async activateLocalSession(options) {
      receivedCandidate = options?.legacyBrowserOwnerUid;
      return {
        ownerUid: 'legacy_browser_uid_123',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
  });
  const session = await activateLocalSession({
    isNativeAvailable: () => true,
    plugin,
    inspectLegacyBrowserOwnerCandidates: () => ['legacy_browser_uid_123'],
    inspectLegacyBrowserOwners: () => [],
    inspectOwnerNamespaces: async () => ({ owners: [] }),
  });
  assert.equal(receivedCandidate, 'legacy_browser_uid_123');
  assert.equal(session.ownerUid, 'legacy_browser_uid_123');
});

test('refuses multiple browser owner candidates before native activation', async () => {
  resetLocalSessionForTests();
  let nativeActivationCalled = false;
  const plugin = makePlugin({
    async activateLocalSession() {
      nativeActivationCalled = true;
      return {
        ownerUid: 'device_12345678-1234-1234-1234-123456789abc',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
  });
  await assert.rejects(
    activateLocalSession({
      isNativeAvailable: () => true,
      plugin,
      inspectLegacyBrowserOwnerCandidates: () => ['legacy_a', 'legacy_b'],
    }),
    /Multiple legacy browser data owners/
  );
  assert.equal(nativeActivationCalled, false);
});

test('refuses browser-only LocalSession activation', async () => {
  resetLocalSessionForTests();
  await assert.rejects(
    activateLocalSession({ isNativeAvailable: () => false, plugin: makePlugin(), inspectOwnerNamespaces: async () => ({ owners: [] }) }),
    /requires the native Android Device Identity plugin/
  );
  assert.equal(getActiveLocalSession(), null);
});

test('rejects malformed native identity and leaves LocalSession locked', async () => {
  resetLocalSessionForTests();
  const plugin = makePlugin({
    async activateLocalSession() {
      return {
        ownerUid: 'invalid owner/uid',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
  });

  await assert.rejects(
    activateLocalSession({ isNativeAvailable: () => true, plugin, inspectOwnerNamespaces: async () => ({ owners: [] }) }),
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
  await activateLocalSession({ isNativeAvailable: () => true, plugin, inspectOwnerNamespaces: async () => ({ owners: [] }) });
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
  await activateLocalSession({ isNativeAvailable: () => true, plugin, inspectOwnerNamespaces: async () => ({ owners: [] }) });
  await assert.rejects(
    clearNativeLocalSession({ isNativeAvailable: () => true, plugin }),
    /native lock failed/
  );
  assert.equal(getActiveLocalSession(), null);
});


test('accepts a native-adopted existing owner without granting remote authentication', async () => {
  resetLocalSessionForTests();
  const plugin = makePlugin({
    async activateLocalSession() {
      return {
        ownerUid: 'legacy_firebase_uid_123',
        identityType: 'device-local',
        gatewayAuthorized: false,
      };
    },
  });
  const session = await activateLocalSession({
    isNativeAvailable: () => true,
    plugin,
    inspectOwnerNamespaces: async () => ({
      owners: [
        {
          owner_uid: 'legacy_firebase_uid_123',
          workspace_state_count: 1,
          projects_count: 1,
          chapters_count: 2,
          chapter_parts_count: 3,
          cinematic_scenes_count: 0,
          cinematic_shots_count: 0,
          revision_snapshots_count: 0,
          process_checkpoints_count: 0,
          animation_references_count: 0,
          backups_count: 1,
          telemetry_events_count: 0,
          api_keys_count: 1,
        },
      ],
    }),
    inspectLegacyBrowserOwners: () => [],
  });
  assert.equal(session.ownerUid, 'legacy_firebase_uid_123');
  assert.equal(session.authenticated, false);
  assert.equal(session.gatewayAuthorized, false);
});

test('refuses Local Mode when legacy Firebase-owned rows are present', async () => {
  resetLocalSessionForTests();
  let nativeClearCalled = false;
  const plugin = makePlugin({
    async clearLocalSession() {
      nativeClearCalled = true;
      return { ownerUid: null };
    },
  });

  await assert.rejects(
    activateLocalSession({
      isNativeAvailable: () => true,
      plugin,
      inspectOwnerNamespaces: async () => ({
        owners: [
          {
            owner_uid: 'firebase_legacy_owner',
            workspace_state_count: 1,
            projects_count: 2,
            chapters_count: 8,
            chapter_parts_count: 16,
            cinematic_scenes_count: 0,
            cinematic_shots_count: 0,
            revision_snapshots_count: 0,
            process_checkpoints_count: 1,
            animation_references_count: 0,
            backups_count: 1,
            telemetry_events_count: 0,
            api_keys_count: 2,
          },
        ],
      }),
    }),
    /Existing account-owned local data was detected/
  );
  assert.equal(nativeClearCalled, true);
  assert.equal(getActiveLocalSession(), null);
});


test('refuses Local Mode when account-scoped browser caches are present', async () => {
  resetLocalSessionForTests();
  let nativeClearCalled = false;
  const plugin = makePlugin({
    async clearLocalSession() {
      nativeClearCalled = true;
      return { ownerUid: null };
    },
  });

  await assert.rejects(
    activateLocalSession({
      isNativeAvailable: () => true,
      plugin,
      inspectOwnerNamespaces: async () => ({ owners: [] }),
      inspectLegacyBrowserOwners: () => ['legacy-firebase-owner'],
    }),
    /account-scoped browser project data was detected/
  );
  assert.equal(nativeClearCalled, true);
  assert.equal(getActiveLocalSession(), null);
});

