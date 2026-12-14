import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deleteVaultKey,
  discoverVaultKeyModels,
  listVaultKeys,
  saveVaultKey,
  syncNativeVaultActiveOwner,
  updateVaultKey,
  type KeyVaultClientRuntime,
} from './keyVaultClient';
import {
  getNativeBridgeActiveOwnerState,
  resetNativeBridgeActiveOwnerStateForTests,
} from './NativeAiHttpPlugin';
import type { NativeKeyVaultPlugin } from './NativeKeyVaultPlugin';
import { setServerGatewayEnabled } from './activeSelectionStore';
import { activateLocalSession, clearNativeLocalSession, setActiveBrowserLocalSessionOwnerUid } from '../localSession';
import type { NativeDeviceIdentityPlugin } from '../NativeDeviceIdentityPlugin';

function makeMockPlugin(overrides: Partial<NativeKeyVaultPlugin> = {}): NativeKeyVaultPlugin {
  return {
    async setActiveOwner({ ownerUid }) {
      return { ownerUid };
    },
    async listKeys() {
      return { keys: [] };
    },
    async saveKey(opts) {
      return {
        key: {
          keyId: 'KEY_NATIVE_1',
          userId: opts.ownerUid,
          provider: opts.provider,
          maskedApiKey: 'sk-••••9999',
          label: opts.label || `${opts.provider} Key`,
          providerLabel: opts.providerLabel ?? null,
          apiBaseUrl: opts.apiBaseUrl ?? null,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
          lastTestedAt: null,
          connectionStatus: 'untested',
        },
      };
    },
    async updateKey(opts) {
      return {
        key: {
          keyId: opts.keyId,
          userId: opts.ownerUid,
          provider: 'OpenAI',
          maskedApiKey: 'sk-••••8888',
          label: opts.label || 'Updated Key',
          providerLabel: opts.providerLabel ?? null,
          apiBaseUrl: opts.apiBaseUrl ?? null,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:05:00.000Z',
          lastTestedAt: null,
          connectionStatus: 'untested',
        },
      };
    },
    async deleteKey() {
      return { deleted: true };
    },
    async testConnectionAndDiscoverModels(opts) {
      return {
        result: {
          provider: 'OpenAI',
          keyId: opts.keyId,
          source: 'live',
          connectionStatus: 'connected',
          models: [{ provider: 'OpenAI', modelId: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', isDefault: true }],
          discoveredAt: '2026-11-27T00:00:00.000Z',
        },
        key: {
          keyId: opts.keyId,
          userId: opts.ownerUid,
          provider: 'OpenAI',
          maskedApiKey: 'sk-••••9999',
          label: 'Primary OpenAI',
          providerLabel: null,
          apiBaseUrl: null,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
          lastTestedAt: '2026-11-27T00:00:00.000Z',
          connectionStatus: 'connected',
        },
      };
    },
    ...overrides,
  };
}

test('syncNativeVaultActiveOwner synchronizes only explicitly injected local test bridges and fails closed on mismatch', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const ownerRequests: Array<Record<string, unknown>> = [];
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async setActiveOwner(options) {
        ownerRequests.push({ ...options });
        return { ownerUid: options.ownerUid };
      },
    }),
  };

  await syncNativeVaultActiveOwner('uid_alpha', runtime);
  assert.deepEqual(ownerRequests[0], { ownerUid: 'uid_alpha' });
  assert.deepEqual(getNativeBridgeActiveOwnerState(), {
    initialized: true,
    ownerUid: 'uid_alpha',
  });

  await assert.rejects(listVaultKeys('uid_beta', runtime), /owner identity mismatch/i);

  const lyingPlugin = makeMockPlugin({
    async setActiveOwner() {
      return { ownerUid: 'uid_other' };
    },
  });
  await assert.rejects(
    syncNativeVaultActiveOwner('uid_beta', {
      nativeAvailable: () => true,
      nativePlugin: lyingPlugin,
    }),
    /mismatched/i
  );
  assert.deepEqual(getNativeBridgeActiveOwnerState(), {
    initialized: true,
    ownerUid: null,
  });

  await syncNativeVaultActiveOwner(null, runtime);
  assert.deepEqual(getNativeBridgeActiveOwnerState(), {
    initialized: true,
    ownerUid: null,
  });
  await assert.rejects(listVaultKeys('uid_alpha', runtime), /active user session is required/i);
  resetNativeBridgeActiveOwnerStateForTests();
});

test('saveVaultKey and updateVaultKey pass rawSecret transiently, strip secrets from returned metadata, and clear input only on success', async () => {
  resetNativeBridgeActiveOwnerStateForTests();

  const capturedSavePayloads: Array<Record<string, unknown>> = [];
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async saveKey(opts) {
        capturedSavePayloads.push({ ...opts });
        return {
          key: {
            keyId: 'KEY_1',
            userId: opts.ownerUid,
            provider: opts.provider,
            maskedApiKey: 'sk-••••1234',
            label: opts.label || 'OpenAI Key',
            providerLabel: null,
            apiBaseUrl: null,
            createdAt: '2026-11-27T00:00:00.000Z',
            updatedAt: '2026-11-27T00:00:00.000Z',
            lastTestedAt: null,
            connectionStatus: 'untested',
            // Even if buggy native response echoes secret/ciphertext, client sanitizer must strip it
            rawSecret: opts.rawSecret,
            ciphertext: 'base64-cipher',
            iv: 'base64-iv',
          } as unknown as Awaited<ReturnType<NativeKeyVaultPlugin['saveKey']>>['key'],
        };
      },
    }),
  };

  let clearedOnSuccess = false;
  const saved = await saveVaultKey(
    {
      ownerUid: 'uid_alpha',
      provider: 'OpenAI',
      rawSecret: '  sk-test-secret-123456  ',
      label: 'Primary Key',
      onSecretCleared: () => {
        clearedOnSuccess = true;
      },
    },
    runtime
  );

  assert.equal(clearedOnSuccess, true);
  assert.equal(capturedSavePayloads.length, 1);
  assert.equal(capturedSavePayloads[0].rawSecret, 'sk-test-secret-123456');
  assert.equal('rawSecret' in saved, false);
  assert.equal('ciphertext' in saved, false);
  assert.equal('iv' in saved, false);
  assert.equal(saved.maskedApiKey, 'sk-••••1234');

  const compatibleSaved = await saveVaultKey({ ownerUid:'uid_alpha', provider:'OpenAI', rawSecret:'fm_valid-compatible-key-1234', apiBaseUrl:'https://api.freemodel.in/v1///' }, runtime);
  assert.equal(compatibleSaved.provider, 'OpenAI');
  assert.equal(capturedSavePayloads[1].rawSecret, 'fm_valid-compatible-key-1234');
  assert.equal(capturedSavePayloads[1].apiBaseUrl, 'https://api.freemodel.in/v1');

  // Failed save MUST NOT trigger onSecretCleared
  let clearedOnFailure = false;
  await assert.rejects(
    saveVaultKey(
      {
        ownerUid: 'uid_alpha',
        provider: 'OpenAI',
        rawSecret: 'sk-fail-secret-1234',
        onSecretCleared: () => {
          clearedOnFailure = true;
        },
      },
      {
        nativeAvailable: () => true,
        nativePlugin: makeMockPlugin({
          async saveKey() {
            throw new Error('Keystore failure');
          },
        }),
      }
    ),
    /Keystore failure/
  );
  assert.equal(clearedOnFailure, false);

  // Update with key rotation triggers onSecretCleared on success
  let clearedOnRotate = false;
  const updated = await updateVaultKey(
    {
      ownerUid: 'uid_alpha',
      keyId: 'KEY_1',
      rawSecret: 'sk-rotated-secret-5678',
      onSecretCleared: () => {
        clearedOnRotate = true;
      },
    },
    runtime
  );
  assert.equal(clearedOnRotate, true);
  assert.equal(updated.keyId, 'KEY_1');
  assert.equal('rawSecret' in updated, false);
});

test('discoverVaultKeyModels passes keyId only and scrubs any secret patterns from fallbackReason', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const capturedDiscoverOpts: Array<Record<string, unknown>> = [];

  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async testConnectionAndDiscoverModels(opts) {
        capturedDiscoverOpts.push({ ...opts });
        return {
          result: {
            provider: 'Gemini',
            keyId: opts.keyId,
            source: 'curated_fallback',
            connectionStatus: 'failed',
            models: [{ provider: 'Gemini', modelId: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen' }],
            discoveredAt: '2026-11-27T00:00:00.000Z',
            fallbackReason: 'Rejected key AIzaSySecretGoogleKey123456789012345 at endpoint',
            rawSecret: 'AIzaSySecretGoogleKey123456789012345',
          } as unknown as Awaited<ReturnType<NativeKeyVaultPlugin['testConnectionAndDiscoverModels']>>['result'],
          key: {
            keyId: opts.keyId,
            userId: opts.ownerUid,
            provider: 'Gemini',
            maskedApiKey: 'AIza••••2345',
            label: 'Gemini Key',
            providerLabel: null,
            apiBaseUrl: null,
            createdAt: '2026-11-27T00:00:00.000Z',
            updatedAt: '2026-11-27T00:00:00.000Z',
            lastTestedAt: '2026-11-27T00:00:00.000Z',
            connectionStatus: 'failed',
          },
        };
      },
    }),
  };

  const result = await discoverVaultKeyModels(
    { ownerUid: 'uid_alpha', keyId: 'KEY_GEM_1' },
    runtime
  );

  assert.equal(capturedDiscoverOpts.length, 1);
  assert.equal(capturedDiscoverOpts[0].keyId, 'KEY_GEM_1');
  assert.equal(capturedDiscoverOpts[0].ownerUid, 'uid_alpha');
  assert.equal('rawSecret' in capturedDiscoverOpts[0], false);
  assert.equal('rawSecret' in result, false);
  assert.ok(result.fallbackReason);
  assert.equal(result.fallbackReason.includes('AIzaSySecretGoogleKey'), false);

  const deleted = await deleteVaultKey({ ownerUid: 'uid_alpha', keyId: 'KEY_GEM_1' }, runtime);
  assert.equal(deleted, true);
});


test('Server Gateway mode uses the backend vault instead of the Android-local Native KeyVault', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  setServerGatewayEnabled(true);
  let nativeCalls = 0;
  const serverCalls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
  const keyMetadata = {
    keyId: 'KEY_SERVER_1',
    userId: 'uid_gateway',
    provider: 'OpenAI',
    maskedApiKey: 'sk-••••1234',
    label: 'Gateway OpenAI',
    providerLabel: null,
    apiBaseUrl: null,
    createdAt: '2026-11-30T00:00:00.000Z',
    updatedAt: '2026-11-30T00:00:00.000Z',
    lastTestedAt: null,
    connectionStatus: 'untested',
  };
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async listKeys() {
        nativeCalls += 1;
        return { keys: [] };
      },
      async saveKey() {
        nativeCalls += 1;
        throw new Error('Native vault must not be used while Gateway is ON.');
      },
    }),
    fetchImpl: (async (input, init) => {
      const url = String(input);
      const method = init?.method || 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
      serverCalls.push({ url, method, body });
      if (method === 'POST' && url === '/api/keys') {
        return new Response(JSON.stringify({ key: keyMetadata }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ keys: [keyMetadata] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof import('../../lib/apiClient').apiFetch,
  };

  try {
    const listed = await listVaultKeys('uid_gateway', runtime);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].keyId, 'KEY_SERVER_1');

    const saved = await saveVaultKey(
      {
        ownerUid: 'uid_gateway',
        provider: 'OpenAI',
        rawSecret: 'sk-gateway-server-secret-1234',
        label: 'Gateway OpenAI',
      },
      runtime
    );
    assert.equal(saved.keyId, 'KEY_SERVER_1');
    assert.equal(nativeCalls, 0);
    assert.equal(serverCalls.some((call) => call.url === '/api/keys' && call.method === 'GET'), true);
    const post = serverCalls.find((call) => call.url === '/api/keys' && call.method === 'POST');
    assert.equal(post?.body?.apiKey, 'sk-gateway-server-secret-1234');
  } finally {
    setServerGatewayEnabled(false);
    resetNativeBridgeActiveOwnerStateForTests();
  }
});


test('Native vault owner remains synchronized while Server Gateway is enabled so Native Direct can be restored', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  setServerGatewayEnabled(true);
  let verifiedOwner: string | null = null;
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async setActiveOwner(options) {
        verifiedOwner = options.ownerUid;
        return { ownerUid: options.ownerUid };
      },
    }),
  };

  try {
    await syncNativeVaultActiveOwner('uid_gateway_switch', runtime);
    assert.equal(verifiedOwner, 'uid_gateway_switch');
  } finally {
    setServerGatewayEnabled(false);
    resetNativeBridgeActiveOwnerStateForTests();
  }
});

test('Local Mode forces Native Direct while preserving the saved Gateway preference', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  const ownerUid = 'device_12345678-1234-1234-1234-123456789abc';
  const identityPlugin: NativeDeviceIdentityPlugin = {
    async activateLocalSession() {
      return { ownerUid, identityType: 'device-local', gatewayAuthorized: false };
    },
    async clearLocalSession() {
      return { ownerUid: null };
    },
  };
  let nativeListCalls = 0;
  let gatewayCalls = 0;
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => true,
    nativePlugin: makeMockPlugin({
      async listKeys() {
        nativeListCalls += 1;
        return { keys: [] };
      },
    }),
    fetchImpl: (async () => {
      gatewayCalls += 1;
      return new Response(JSON.stringify({ keys: [] }), { status: 200 });
    }) as typeof import('../../lib/apiClient').apiFetch,
  };

  try {
    await activateLocalSession({
      isNativeAvailable: () => true,
      plugin: identityPlugin,
      inspectOwnerNamespaces: async () => ({ owners: [] }),
    });
    setServerGatewayEnabled(true);
    const keysWhileGatewayPreferenceOn = await listVaultKeys(ownerUid, runtime);
    assert.deepEqual(keysWhileGatewayPreferenceOn, []);
    assert.equal(nativeListCalls, 1);
    assert.equal(gatewayCalls, 0);

    setServerGatewayEnabled(false);
    const keys = await listVaultKeys(ownerUid, runtime);
    assert.deepEqual(keys, []);
    assert.equal(nativeListCalls, 2);
    assert.equal(gatewayCalls, 0);
  } finally {
    setServerGatewayEnabled(false);
    await clearNativeLocalSession({
      isNativeAvailable: () => true,
      plugin: identityPlugin,
      inspectOwnerNamespaces: async () => ({ owners: [] }),
      inspectLegacyBrowserOwners: () => [],
    });
    resetNativeBridgeActiveOwnerStateForTests();
  }
});



test('Browser Preview Local Mode refuses server key-vault and model-discovery requests', async () => {
  resetNativeBridgeActiveOwnerStateForTests();
  setActiveBrowserLocalSessionOwnerUid('browser_local_owner_123');
  let serverCalls = 0;
  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => false,
    isNativePlatform: () => false,
    fetchImpl: (async () => {
      serverCalls += 1;
      return new Response(JSON.stringify({ keys: [] }), { status: 200 });
    }) as typeof import('../../lib/apiClient').apiFetch,
  };

  try {
    setServerGatewayEnabled(true);
    await assert.rejects(
      saveVaultKey(
        {
          ownerUid: 'browser_local_owner_123',
          provider: 'OpenAI',
          rawSecret: 'sk-browser-local-secret-1234',
        },
        runtime
      ),
      /Browser Preview Local Mode.*Refusing server fallback/i
    );
    await assert.rejects(listVaultKeys('browser_local_owner_123', runtime), /Browser Preview Local Mode/i);
    await assert.rejects(
      discoverVaultKeyModels(
        { ownerUid: 'browser_local_owner_123', keyId: 'KEY_BROWSER_1' },
        runtime
      ),
      /Browser Preview Local Mode/i
    );
    assert.equal(serverCalls, 0, 'Browser Preview must never call server key or model endpoints');
  } finally {
    setServerGatewayEnabled(false);
    setActiveBrowserLocalSessionOwnerUid(null);
    resetNativeBridgeActiveOwnerStateForTests();
  }
});
