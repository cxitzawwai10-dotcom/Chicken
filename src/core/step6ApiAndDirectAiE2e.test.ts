import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearActiveAiSelection,
  getActiveAiSelection,
  reconcileActiveAiSelection,
  setActiveAiSelection,
  setActiveModelForCurrentSelection,
} from './ai/activeSelectionStore';
import { DirectAiClient } from './ai/DirectAiClient';
import { AiClientError } from './ai/errors';
import {
  deleteVaultKey,
  discoverVaultKeyModels,
  listVaultKeys,
  saveVaultKey,
  updateVaultKey,
  type KeyVaultClientRuntime,
} from './ai/keyVaultClient';
import { resetNativeBridgeActiveOwnerStateForTests } from './ai/NativeAiHttpPlugin';
import type { AiProviderId } from './ai/types';
import type { PublicApiKeyMetadata } from './apiManager';
import { handleAuthSessionTransition, registerAuthTransitionAbortHook, resetAuthNativeLifecycleForTests } from './authNativeLifecycle';

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function makeAbortAwareNeverResolvingFetch(): typeof fetch {
  return (_input, init) =>
    new Promise((_resolve, reject) => {
      const signal = init?.signal;
      const failWithAbort = () => {
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        reject(err);
      };
      if (signal?.aborted) {
        failWithAbort();
        return;
      }
      signal?.addEventListener('abort', failWithAbort, { once: true });
    });
}

const ALL_PROVIDER_MATRIX: Array<{
  provider: AiProviderId;
  modelId: string;
  apiBaseUrl?: string;
  secret: string;
}> = [
  { provider: 'OpenAI', modelId: 'gpt-6.2-sol', secret: 'sk-proj-openai-step6-secret-1111' },
  { provider: 'Gemini', modelId: 'gemini-4-hydrogen', secret: 'AIzaSyStep6GeminiSecretKey9999999' },
  { provider: 'Claude', modelId: 'claude-sonnet-5-5', secret: 'sk-ant-api03-step6-claude-2222' },
  {
    provider: 'Custom',
    modelId: 'qwen-3-72b-instruct',
    apiBaseUrl: 'https://openrouter.ai/api/v1',
    secret: 'sk-or-custom-step6-secret-3333',
  },
];

test('Step 6 API Manager Web Gateway E2E [Mocked Integration]: Add, save securely, masked list, test connection, select provider/model, update, delete across all 4 providers', async () => {
  clearActiveAiSelection(null);
  const store = new Map<string, { meta: PublicApiKeyMetadata; rawSecret: string }>();
  let seq = 0;

  const mockGatewayFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    if (url === '/api/keys' && method === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as {
        provider: AiProviderId;
        apiKey: string;
        label?: string;
        apiBaseUrl?: string | null;
        providerLabel?: string | null;
      };
      seq += 1;
      const keyId = `KEY_GW_${seq}`;
      const ts = '2026-11-27T12:00:00.000Z';
      const meta: PublicApiKeyMetadata = {
        keyId,
        userId: 'uid_web_1',
        provider: body.provider,
        providerLabel: body.providerLabel ?? null,
        label: body.label || `${body.provider} Key`,
        maskedApiKey: `••••${body.apiKey.slice(-4)}`,
        apiBaseUrl: body.apiBaseUrl ?? null,
        createdAt: ts,
        updatedAt: ts,
        lastTestedAt: null,
        connectionStatus: 'untested',
      };
      store.set(keyId, { meta, rawSecret: body.apiKey });
      return makeJsonResponse({ key: meta }, 201);
    }

    if (url === '/api/keys' && method === 'GET') {
      return makeJsonResponse({
        keys: Array.from(store.values()).map((entry) => entry.meta),
      });
    }

    if (url.startsWith('/api/ai/models/discover')) {
      const parsed = new URL(url, 'https://studio.local');
      const keyId = parsed.searchParams.get('keyId') || '';
      const entry = store.get(keyId);
      if (!entry) return makeJsonResponse({ error: 'Not found' }, 404);
      if (entry.rawSecret.includes('invalid')) {
        entry.meta.connectionStatus = 'failed';
        return makeJsonResponse({
          provider: entry.meta.provider,
          keyId,
          source: 'curated_fallback',
          connectionStatus: 'failed',
          fallbackReason: `Provider rejected key ${entry.rawSecret} with 401`,
          models: [{ provider: entry.meta.provider, modelId: 'fallback-1', displayName: 'Fallback 1' }],
          discoveredAt: '2026-11-27T12:01:00.000Z',
        });
      }
      entry.meta.connectionStatus = 'connected';
      return makeJsonResponse({
        provider: entry.meta.provider,
        keyId,
        source: 'live',
        connectionStatus: 'connected',
        models: [
          {
            provider: entry.meta.provider,
            modelId: ALL_PROVIDER_MATRIX.find((p) => p.provider === entry.meta.provider)!.modelId,
            displayName: `${entry.meta.provider} Primary`,
            isDefault: true,
          },
        ],
        discoveredAt: '2026-11-27T12:01:00.000Z',
      });
    }

    if (url.startsWith('/api/keys/') && method === 'PATCH') {
      const keyId = decodeURIComponent(url.split('/').pop() || '');
      const entry = store.get(keyId);
      if (!entry) return makeJsonResponse({ error: 'Not found' }, 404);
      const body = JSON.parse(String(init?.body || '{}')) as {
        label?: string;
        apiKey?: string;
        apiBaseUrl?: string | null;
      };
      if (body.label) entry.meta.label = body.label;
      if (body.apiKey) {
        entry.rawSecret = body.apiKey;
        entry.meta.maskedApiKey = `••••${body.apiKey.slice(-4)}`;
      }
      if (body.apiBaseUrl !== undefined) entry.meta.apiBaseUrl = body.apiBaseUrl;
      return makeJsonResponse({ key: entry.meta });
    }

    if (url.startsWith('/api/keys/') && method === 'DELETE') {
      const keyId = decodeURIComponent(url.split('/').pop() || '');
      return makeJsonResponse({ deleted: store.delete(keyId) });
    }

    return makeJsonResponse({ error: 'Unhandled route' }, 404);
  };

  const runtime: KeyVaultClientRuntime = {
    nativeAvailable: () => false,
    fetchImpl: mockGatewayFetch,
  };

  const createdKeys: PublicApiKeyMetadata[] = [];
  for (const cfg of ALL_PROVIDER_MATRIX) {
    let secretCleared = false;
    const saved = await saveVaultKey(
      {
        ownerUid: 'uid_web_1',
        provider: cfg.provider,
        rawSecret: cfg.secret,
        label: `${cfg.provider} Studio`,
        apiBaseUrl: cfg.apiBaseUrl ?? null,
        onSecretCleared: () => {
          secretCleared = true;
        },
      },
      runtime
    );
    assert.equal(secretCleared, true);
    assert.equal(saved.maskedApiKey.endsWith(cfg.secret.slice(-4)), true);
    assert.equal('rawSecret' in saved, false);
    assert.equal('apiKey' in saved, false);

    const disc = await discoverVaultKeyModels({ ownerUid: 'uid_web_1', keyId: saved.keyId }, runtime);
    assert.equal(disc.connectionStatus, 'connected');
    createdKeys.push(saved);
  }

  // Masked list must never expose any raw secret
  const listed = await listVaultKeys('uid_web_1', runtime);
  assert.equal(listed.length, 4);
  const serializedList = JSON.stringify(listed);
  for (const cfg of ALL_PROVIDER_MATRIX) {
    assert.equal(serializedList.includes(cfg.secret), false);
  }

  // Select provider & switch model
  const active = reconcileActiveAiSelection('uid_web_1', listed, createdKeys[2].keyId);
  assert.equal(active?.provider, 'Claude');
  setActiveModelForCurrentSelection('uid_web_1', 'claude-sonnet-5-5');
  assert.equal(getActiveAiSelection('uid_web_1')?.modelId, 'claude-sonnet-5-5');

  // Update label + rotate key
  let rotatedCleared = false;
  const updated = await updateVaultKey(
    {
      ownerUid: 'uid_web_1',
      keyId: createdKeys[0].keyId,
      label: 'OpenAI Rotated Label',
      rawSecret: 'sk-proj-rotated-new-8888',
      onSecretCleared: () => {
        rotatedCleared = true;
      },
    },
    runtime
  );
  assert.equal(rotatedCleared, true);
  assert.equal(updated.label, 'OpenAI Rotated Label');
  assert.equal(updated.maskedApiKey, '••••8888');

  // Reject unsafe HTTP custom URL & test connection invalid key secret scrubbing
  await assert.rejects(
    saveVaultKey(
      {
        ownerUid: 'uid_web_1',
        provider: 'Custom',
        rawSecret: 'sk-custom-bad-url-1234',
        apiBaseUrl: 'http://127.0.0.1:8080/v1',
      },
      runtime
    ),
    /https|private|loopback|invalid/i
  );

  const badKey = await saveVaultKey(
    { ownerUid: 'uid_web_1', provider: 'OpenAI', rawSecret: 'sk-invalid-test-7777' },
    runtime
  );
  const badDisc = await discoverVaultKeyModels({ ownerUid: 'uid_web_1', keyId: badKey.keyId }, runtime);
  assert.equal(badDisc.connectionStatus, 'failed');
  assert.equal(badDisc.fallbackReason?.includes('sk-invalid-test-7777'), false);

  // Delete all keys & verify active selection reconciles cleanly to null
  for (const k of await listVaultKeys('uid_web_1', runtime)) {
    assert.equal(await deleteVaultKey({ ownerUid: 'uid_web_1', keyId: k.keyId }, runtime), true);
  }
  reconcileActiveAiSelection('uid_web_1', await listVaultKeys('uid_web_1', runtime));
  assert.equal(getActiveAiSelection('uid_web_1'), null);
});

test('Step 6 Direct AI Provider Matrix [Mocked Integration]: OpenAI, Gemini, Claude, and Custom handle missing keys, invalid 401/403 keys, network timeouts, and cancellation cleanly with zero secret leaks', async () => {
  const client = new DirectAiClient();

  for (const cfg of ALL_PROVIDER_MATRIX) {
    // 1. Missing API key error
    await assert.rejects(
      client.generate(
        { userPrompt: 'Hello' },
        { keyId: '', provider: cfg.provider, modelId: cfg.modelId, apiBaseUrl: cfg.apiBaseUrl },
        { transportMode: 'direct_fetch', ephemeralApiKey: '' }
      ),
      (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
    );

    // 2. Invalid API key (401) scrubs secret from error message
    await assert.rejects(
      client.generate(
        { userPrompt: 'Hello' },
        { keyId: 'k_inv', provider: cfg.provider, modelId: cfg.modelId, apiBaseUrl: cfg.apiBaseUrl },
        {
          transportMode: 'direct_fetch',
          ephemeralApiKey: cfg.secret,
          fetchImpl: async () =>
            makeJsonResponse(
              { error: { message: `Invalid authentication credential: ${cfg.secret}` } },
              401
            ),
        }
      ),
      (err: unknown) =>
        err instanceof AiClientError &&
        err.code === 'INVALID_API_KEY' &&
        err.provider === cfg.provider &&
        !err.message.includes(cfg.secret)
    );

    // 3. Network timeout (500ms bounded timer) -> REQUEST_TIMEOUT (retryable)
    await assert.rejects(
      client.generate(
        { userPrompt: 'Slow prompt', timeoutMs: 500 },
        { keyId: 'k_to', provider: cfg.provider, modelId: cfg.modelId, apiBaseUrl: cfg.apiBaseUrl },
        {
          transportMode: 'direct_fetch',
          ephemeralApiKey: cfg.secret,
          fetchImpl: makeAbortAwareNeverResolvingFetch(),
        }
      ),
      (err: unknown) =>
        err instanceof AiClientError &&
        err.code === 'REQUEST_TIMEOUT' &&
        err.provider === cfg.provider &&
        err.retryable === true &&
        !err.message.includes(cfg.secret)
    );

    // 4. Request cancellation -> REQUEST_ABORTED
    const cancelCtrl = new AbortController();
    const pendingCancel = client.generate(
      { userPrompt: 'Cancel me', signal: cancelCtrl.signal, timeoutMs: 30_000 },
      { keyId: 'k_can', provider: cfg.provider, modelId: cfg.modelId, apiBaseUrl: cfg.apiBaseUrl },
      {
        transportMode: 'direct_fetch',
        ephemeralApiKey: cfg.secret,
        fetchImpl: makeAbortAwareNeverResolvingFetch(),
      }
    );
    cancelCtrl.abort();
    await assert.rejects(
      pendingCancel,
      (err: unknown) =>
        err instanceof AiClientError &&
        err.code === 'REQUEST_ABORTED' &&
        err.provider === cfg.provider &&
        !err.message.includes(cfg.secret)
    );
  }
});

test('Step 6 Direct AI Account Switch Mid-Generation [Mocked Integration]: Web direct_fetch request aborts when user switches accounts mid-flight', async () => {
  resetAuthNativeLifecycleForTests();
  resetNativeBridgeActiveOwnerStateForTests();
  clearActiveAiSelection(null);

  await handleAuthSessionTransition('uid_user_1', {
    lifecycleRuntime: {
      isNativeEnvironment: () => false,
      syncNativeOwner: async () => undefined,
      clearSelection: () => clearActiveAiSelection(null, false),
    },
  });

  setActiveAiSelection('uid_user_1', {
    keyId: 'key_user_1',
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    label: 'User 1 Gemini',
    maskedApiKey: '••••9999',
    connectionStatus: 'connected',
  });

  const controller = new AbortController();
  const unsub = registerAuthTransitionAbortHook(() => {
    controller.abort(new Error('Switched accounts'));
  });

  const client = new DirectAiClient();
  const pending = client.generate(
    { userPrompt: 'Generate Burmese novel part', signal: controller.signal },
    { keyId: 'key_user_1', provider: 'Gemini', modelId: 'gemini-4-hydrogen' },
    {
      transportMode: 'direct_fetch',
      ephemeralApiKey: 'AIzaSyMidFlightSecretKey999999999',
      fetchImpl: makeAbortAwareNeverResolvingFetch(),
    }
  );

  await handleAuthSessionTransition('uid_user_2', {
    lifecycleRuntime: {
      isNativeEnvironment: () => false,
      syncNativeOwner: async () => undefined,
      clearSelection: () => clearActiveAiSelection(null, false),
    },
  });
  unsub();

  await assert.rejects(
    pending,
    (err: unknown) => err instanceof AiClientError && err.code === 'REQUEST_ABORTED'
  );
  assert.equal(getActiveAiSelection('uid_user_1'), null);
  assert.equal(getActiveAiSelection('uid_user_2'), null);
});
