import assert from 'node:assert/strict';
import test from 'node:test';
import { DirectAiClient } from '../DirectAiClient';
import { shouldCommitCustomModelOnBlur } from '../../../components/ApiManagerPanel';
import {
  getProviderModelsCatalog,
  inferCapabilitiesForDiscoveredModel,
  normalizeCustomModelIdForSave,
  resolveProviderModel,
} from '../models';
import {
  clearActiveAiSelection,
  getActiveAiSelection,
  reconcileActiveAiSelection,
  setActiveAiSelection,
} from '../activeSelectionStore';
import { AiClientError } from '../errors';
import type { PublicApiKeyMetadata } from '../../apiManager';
import type { NativeAiHttpPlugin, NativeAiHttpRequest } from '../NativeAiHttpPlugin';
import type { AiProviderId } from '../types';

const PROVIDER_CASES: Array<{
  provider: AiProviderId;
  modelId: string;
  apiBaseUrl?: string;
  expectedUrl: string;
  response: unknown;
  expectedText: string;
}> = [
  {
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    expectedUrl: 'https://api.openai.com/v1/chat/completions',
    response: { choices: [{ message: { content: 'OpenAI native response' }, finish_reason: 'stop' }] },
    expectedText: 'OpenAI native response',
  },
  {
    provider: 'OpenAI', modelId: 'free-model/chat-model', apiBaseUrl: 'https://api.freemodel.in/v1',
    expectedUrl: 'https://api.freemodel.in/v1/chat/completions',
    response: { choices: [{ message: { content: 'FreeModel native response' }, finish_reason: 'stop' }] },
    expectedText: 'FreeModel native response',
  },
  {
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    expectedUrl: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent',
    response: { candidates: [{ content: { parts: [{ text: 'Gemini native response' }] }, finishReason: 'STOP' }] },
    expectedText: 'Gemini native response',
  },
  {
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    expectedUrl: 'https://api.anthropic.com/v1/messages',
    response: { content: [{ type: 'text', text: 'Claude native response' }], stop_reason: 'end_turn' },
    expectedText: 'Claude native response',
  },
  {
    provider: 'Custom',
    modelId: 'custom-parity-model',
    apiBaseUrl: 'https://custom.example.com/v1',
    expectedUrl: 'https://custom.example.com/v1/chat/completions',
    response: { choices: [{ message: { content: 'Custom native response' }, finish_reason: 'stop' }] },
    expectedText: 'Custom native response',
  },
];

test('partial Custom model draft is not committed when blur is caused by switching keys or providers', () => {
  const userId = 'custom_model_switch_draft_user';
  const originalModelId = 'openrouter/anthropic/claude-sonnet-4';
  setActiveAiSelection(userId, {
    keyId: 'key_custom_source',
    provider: 'Custom',
    modelId: originalModelId,
    label: 'Source Key',
    maskedApiKey: '••••1111',
    apiBaseUrl: 'https://source.example.com/v1',
  });

  const keyRowTarget = {
    closest: (selector: string) =>
      selector.includes('[data-testid^="api-key-select-btn-"]') ? {} : null,
  } as unknown as EventTarget;
  const providerTabTarget = {
    closest: (selector: string) =>
      selector.includes('[data-testid^="provider-tab-"]') ? {} : null,
  } as unknown as EventTarget;

  assert.equal(shouldCommitCustomModelOnBlur(keyRowTarget), false);
  assert.equal(shouldCommitCustomModelOnBlur(providerTabTarget), false);

  // The blur handler must not persist the in-progress partial draft.
  if (shouldCommitCustomModelOnBlur(keyRowTarget)) {
    setActiveAiSelection(userId, {
      keyId: 'key_custom_source',
      provider: 'Custom',
      modelId: 'anthropic/claude-sonnet-',
      label: 'Source Key',
      maskedApiKey: '••••1111',
      apiBaseUrl: 'https://source.example.com/v1',
    });
  }
  assert.equal(getActiveAiSelection(userId)?.modelId, originalModelId);

  // A normal blur remains an explicit safe-commit path.
  assert.equal(shouldCommitCustomModelOnBlur(null), true);
  clearActiveAiSelection(userId);
});

test('first Custom key save persists the trimmed model ID supplied by the user', () => {
  const userId = 'custom_first_save_user';
  const modelId = normalizeCustomModelIdForSave('  openrouter/anthropic/claude-sonnet-4  ');
  assert.equal(modelId, 'openrouter/anthropic/claude-sonnet-4');

  const selected = setActiveAiSelection(userId, {
    keyId: 'key_custom_first_save',
    provider: 'Custom',
    modelId: modelId ?? '',
    label: 'Custom Key',
    maskedApiKey: '••••1234',
    apiBaseUrl: 'https://custom.example.com/v1',
  });
  assert.equal(selected.modelId, 'openrouter/anthropic/claude-sonnet-4');
  assert.equal(getActiveAiSelection(userId)?.modelId, 'openrouter/anthropic/claude-sonnet-4');
  clearActiveAiSelection(userId);
});

test('empty and default Custom model placeholders are not accepted as runnable choices', () => {
  const userId = 'custom_missing_model_user';
  assert.equal(normalizeCustomModelIdForSave(''), null);
  assert.equal(normalizeCustomModelIdForSave('default-custom-model'), null);
  assert.deepEqual(getProviderModelsCatalog().Custom, []);
  assert.throws(
    () => resolveProviderModel('Custom', ''),
    (error: unknown) => error instanceof AiClientError && error.code === 'UNSUPPORTED_MODEL'
  );
  assert.throws(
    () => resolveProviderModel('Custom', 'default-custom-model'),
    (error: unknown) => error instanceof AiClientError && error.code === 'UNSUPPORTED_MODEL'
  );

  const selected = setActiveAiSelection(userId, {
    keyId: 'key_custom_missing_model',
    provider: 'Custom',
    modelId: 'default-custom-model',
    label: 'Custom Key',
    maskedApiKey: '••••1234',
    apiBaseUrl: 'https://custom.example.com/v1',
  });
  assert.equal(selected.modelId, '');
  assert.equal(getActiveAiSelection(userId)?.modelId, '');
  clearActiveAiSelection(userId);
});

test('valid Custom model stays preserved when the same saved key is reconciled', () => {
  const userId = 'custom_model_reconcile_user';
  const modelId = 'openrouter/anthropic/claude-sonnet-4';
  const key: PublicApiKeyMetadata = {
    keyId: 'key_custom_reconcile',
    userId,
    provider: 'Custom',
    providerLabel: 'Custom Provider',
    label: 'Custom Key',
    maskedApiKey: '••••1234',
    apiBaseUrl: 'https://custom.example.com/v1',
    connectionStatus: 'untested',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    lastTestedAt: null,
  };
  const selected = setActiveAiSelection(userId, {
    keyId: key.keyId,
    provider: 'Custom',
    modelId,
    label: key.label,
    maskedApiKey: key.maskedApiKey,
    apiBaseUrl: key.apiBaseUrl,
    connectionStatus: key.connectionStatus,
  });
  assert.equal(selected.modelId, modelId);

  const reconciled = reconcileActiveAiSelection(userId, [key], key.keyId);
  assert.equal(reconciled?.modelId, modelId);
  assert.equal(getActiveAiSelection(userId)?.modelId, modelId);
  clearActiveAiSelection(userId);
});

test('Native Direct provider parity: all four adapters use the native keyId-only bridge', async () => {
  for (const scenario of PROVIDER_CASES) {
    const captured: NativeAiHttpRequest[] = [];
    const nativePlugin: NativeAiHttpPlugin = {
      async executeRequest(options) {
        captured.push(options);
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(scenario.response),
        };
      },
      async cancelRequest() {
        return { cancelled: true };
      },
    };

    const client = new DirectAiClient();
    const result = await client.generate(
      { userPrompt: 'Verify native provider adapter parity.' },
      {
        keyId: `key_${scenario.provider.toLowerCase()}`,
        ownerUid: 'device_local_owner_123',
        provider: scenario.provider,
        modelId: scenario.modelId,
        ...(scenario.apiBaseUrl ? {
          apiBaseUrl: scenario.apiBaseUrl,
          discoveredModels: [{
            provider: 'OpenAI' as const,
            modelId: scenario.modelId,
            displayName: scenario.modelId,
            capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', scenario.modelId),
          }],
        } : {}),
      },
      {
        transportMode: 'native',
        nativeAvailable: () => true,
        nativePlugin,
      }
    );

    assert.equal(result.provider, scenario.provider);
    assert.equal(result.text, scenario.expectedText);
    assert.equal(captured.length, 1, `${scenario.provider} must issue exactly one native request`);

    const request = captured[0];
    assert.equal(request.provider, scenario.provider);
    assert.equal(request.keyId, `key_${scenario.provider.toLowerCase()}`);
    assert.equal(request.ownerUid, 'device_local_owner_123');
    assert.equal(request.url, scenario.expectedUrl);
    assert.equal(request.method, 'POST');

    const headers = Object.keys(request.headers ?? {}).map((name) => name.toLowerCase());
    assert.equal(headers.includes('authorization'), false);
    assert.equal(headers.includes('x-api-key'), false);
    assert.equal(headers.includes('x-goog-api-key'), false);
    assert.equal(request.bodyJson?.includes('Verify native provider adapter parity.'), true);
  }
});
