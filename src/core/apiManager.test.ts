import assert from 'node:assert/strict';
import test from 'node:test';
import {
  API_MANAGER_PROVIDERS,
  PROVIDER_PORTAL_INFO,
  formatConnectionStatusLabel,
  orderKeysForSequentialTesting,
  parseBatchApiKeysInput,
  resolveProviderGetKeyUrl,
  resolveSelectedKeyForProvider,
  runSaveAllApiKeys,
  runSequentialKeyConnectionTests,
  sanitizeModelDiscoveryResult,
  sanitizePublicApiKeyList,
  sanitizePublicApiKeyMetadata,
  summarizeDiscoveryVerification,
  validateCustomBaseUrlInputClient,
  resolveOpenAiApiBaseUrl,
  validateKeyLabelClient,
  validateRawApiKeyInputClient,
  type PublicApiKeyMetadata,
} from './apiManager';

test('API_MANAGER_PROVIDERS defines the four required tabs and Get Key portals', () => {
  assert.deepEqual([...API_MANAGER_PROVIDERS], ['OpenAI', 'Gemini', 'Claude', 'Custom']);
  assert.equal(PROVIDER_PORTAL_INFO.OpenAI.officialPortalUrl, 'https://platform.openai.com/api-keys');
  assert.equal(PROVIDER_PORTAL_INFO.Gemini.officialPortalUrl, 'https://aistudio.google.com/app/apikey');
  assert.equal(PROVIDER_PORTAL_INFO.Claude.officialPortalUrl, 'https://console.anthropic.com/settings/keys');
  assert.equal(PROVIDER_PORTAL_INFO.Custom.officialPortalUrl, null);
  assert.ok(PROVIDER_PORTAL_INFO.Custom.customPortalNotice && PROVIDER_PORTAL_INFO.Custom.customPortalNotice.length > 10);

  assert.equal(resolveProviderGetKeyUrl('OpenAI'), 'https://platform.openai.com/api-keys');
  assert.equal(resolveProviderGetKeyUrl('Gemini'), 'https://aistudio.google.com/app/apikey');
  assert.equal(resolveProviderGetKeyUrl('Claude'), 'https://console.anthropic.com/settings/keys');
  assert.equal(
    resolveProviderGetKeyUrl('Custom', { customBaseUrl: 'https://api.groq.com/openai/v1' }),
    'https://console.groq.com/keys'
  );
  assert.equal(
    resolveProviderGetKeyUrl('Custom', { customBaseUrl: 'https://my-gateway.example.com/v1' }),
    'https://my-gateway.example.com'
  );
  assert.equal(resolveProviderGetKeyUrl('Custom'), 'https://openrouter.ai/settings/keys');
});

test('OpenAI Base URL defaults to official OpenAI and normalizes compatible endpoints', () => {
  assert.equal(resolveOpenAiApiBaseUrl(''), 'https://api.openai.com/v1');
  assert.equal(resolveOpenAiApiBaseUrl(null), 'https://api.openai.com/v1');
  assert.equal(resolveOpenAiApiBaseUrl('https://api.freemodel.in/v1///'), 'https://api.freemodel.in/v1');
});

test('chat-verified fallback counts as a verified connection without claiming live model discovery', () => {
  const summary = summarizeDiscoveryVerification({ provider:'OpenAI', keyId:'KEY_FM', source:'chat_verified_fallback', connectionStatus:'connected', models:[{provider:'OpenAI',modelId:'free-model/chat-model',displayName:'Free Model'}], discoveredAt:'2026-12-14T00:00:00.000Z' });
  assert.equal(summary.verified, true);
  assert.match(summary.detail, /chat\/completions endpoint was authenticated successfully/i);
});

test('validateRawApiKeyInputClient validates key format and trims safely', () => {
  assert.equal(validateRawApiKeyInputClient('').valid, false);
  assert.equal(validateRawApiKeyInputClient('   ').valid, false);
  assert.equal(validateRawApiKeyInputClient('abc').valid, false);
  assert.equal(validateRawApiKeyInputClient('sk-has space-1234').valid, false);
  assert.equal(validateRawApiKeyInputClient('fm_valid-compatible-key-1234').valid, true);

  const ok = validateRawApiKeyInputClient('  sk-proj-valid-secret-9999  ');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.value, 'sk-proj-valid-secret-9999');
  }
});

test('validateCustomBaseUrlInputClient enforces HTTPS and blocks SSRF/internal targets', () => {
  assert.equal(validateCustomBaseUrlInputClient('', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('http://openrouter.ai/api/v1', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('https://localhost:8443/v1', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('https://127.0.0.1/v1', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('https://169.254.169.254/latest', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('https://user:pass@openrouter.ai/api/v1', { required: true }).valid, false);
  assert.equal(validateCustomBaseUrlInputClient('https://openrouter.ai/api/v1?foo=bar', { required: true }).valid, false);

  const ok = validateCustomBaseUrlInputClient('https://openrouter.ai/api/v1/', { required: true });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.value, 'https://openrouter.ai/api/v1');
  }
});

test('validateKeyLabelClient rejects control chars and enforces length limit', () => {
  assert.equal(validateKeyLabelClient('My Key\u0007').valid, false);
  assert.equal(validateKeyLabelClient('x'.repeat(81)).valid, false);
  const ok = validateKeyLabelClient('  Production   OpenAI  ');
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.value, 'Production OpenAI');
  }
});

test('sanitizePublicApiKeyMetadata strips secret/ciphertext fields and rejects invalid objects', () => {
  assert.equal(sanitizePublicApiKeyMetadata(null), null);
  assert.equal(sanitizePublicApiKeyMetadata([]), null);
  assert.equal(sanitizePublicApiKeyMetadata({ keyId: '  ', provider: 'OpenAI' }), null);
  assert.equal(sanitizePublicApiKeyMetadata({ keyId: 'KEY_BAD', provider: 'Unsupported' }), null);

  const clean = sanitizePublicApiKeyMetadata({
    keyId: ' KEY_1 ',
    userId: ' uid_1 ',
    provider: 'Gemini',
    maskedApiKey: 'AIza••••9876',
    label: '  Gemini Key  ',
    providerLabel: '   ',
    apiBaseUrl: null,
    createdAt: '2026-11-27T00:00:00.000Z',
    updatedAt: '2026-11-27T00:00:00.000Z',
    lastTestedAt: '',
    connectionStatus: 'connected',
    rawSecret: 'AIzaShouldNotSurvive',
    apiKey: 'AIzaShouldNotSurvive',
    ciphertext: 'cipher',
    encryptedApiKey: 'enc',
    iv: 'iv',
    authTag: 'tag',
  });

  assert.ok(clean);
  assert.equal(clean.keyId, 'KEY_1');
  assert.equal(clean.userId, 'uid_1');
  assert.equal(clean.label, 'Gemini Key');
  assert.equal(clean.providerLabel, null);
  assert.equal(clean.lastTestedAt, null);
  assert.equal(clean.connectionStatus, 'connected');
  assert.equal('rawSecret' in clean, false);
  assert.equal('apiKey' in clean, false);
  assert.equal('ciphertext' in clean, false);
  assert.equal('encryptedApiKey' in clean, false);
  assert.equal('iv' in clean, false);
  assert.equal('authTag' in clean, false);
});

test('sanitizePublicApiKeyList strips any unexpected secret fields from API payloads', () => {
  const sanitized = sanitizePublicApiKeyList([
    {
      keyId: 'KEY_1',
      userId: 'uid_1',
      provider: 'OpenAI',
      maskedApiKey: '••••••••1234',
      label: 'Primary OpenAI',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
      apiKey: 'sk-should-never-survive',
      encryptedApiKey: 'enc-should-never-survive',
      iv: 'iv',
      authTag: 'tag',
    },
    { keyId: 'KEY_BAD', provider: 'Unsupported' },
  ]);

  assert.equal(sanitized.length, 1);
  assert.equal('apiKey' in sanitized[0], false);
  assert.equal('encryptedApiKey' in sanitized[0], false);
  assert.equal('iv' in sanitized[0], false);
  assert.equal('authTag' in sanitized[0], false);
  assert.equal(sanitized[0].maskedApiKey, '••••••••1234');
});

test('sanitizeModelDiscoveryResult strips unexpected fields and preserves valid discovery metadata', () => {
  assert.equal(sanitizeModelDiscoveryResult(null), null);
  assert.equal(sanitizeModelDiscoveryResult({ keyId: 'K1', provider: 'OpenAI', source: 'unknown' }), null);

  const sanitized = sanitizeModelDiscoveryResult({
    provider: 'OpenAI',
    keyId: 'KEY_1',
    source: 'live',
    connectionStatus: 'connected',
    discoveredAt: '2026-11-27T00:00:00.000Z',
    rawSecret: 'sk-should-not-survive',
    ciphertext: 'cipher',
    models: [
      { provider: 'OpenAI', modelId: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', isDefault: true, extra: 'drop' },
      { provider: 'OpenAI', modelId: '' },
    ],
  });

  assert.ok(sanitized);
  assert.equal(sanitized.models.length, 1);
  assert.equal(sanitized.models[0].modelId, 'gpt-6.2-sol');
  assert.equal('rawSecret' in sanitized, false);
  assert.equal('ciphertext' in sanitized, false);
  assert.equal('extra' in sanitized.models[0], false);

  const sanitizedGemini = sanitizeModelDiscoveryResult({
    provider: 'Gemini',
    keyId: 'KEY_GEM_1',
    source: 'live',
    connectionStatus: 'connected',
    discoveredAt: '2026-11-27T00:00:00.000Z',
    models: [
      { provider: 'Gemini', modelId: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' },
      { provider: 'Gemini', modelId: 'gemini-4-neon', displayName: 'Gemini 4 Neon' },
    ],
  });
  assert.ok(sanitizedGemini);
  assert.equal(sanitizedGemini.models.length, 1);
  assert.equal(sanitizedGemini.models[0].modelId, 'gemini-4-hydrogen');
  assert.equal(sanitizedGemini.models[0].displayName, 'Gemini 4 Hydrogen');
});

test('resolveSelectedKeyForProvider preserves valid selection for tab or falls back to newest provider key', () => {
  const keys: PublicApiKeyMetadata[] = [
    {
      keyId: 'KEY_OAI_2',
      userId: 'u1',
      provider: 'OpenAI',
      maskedApiKey: '••••••••2222',
      label: 'OpenAI 2',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T02:00:00.000Z',
      updatedAt: '2026-11-27T02:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'connected',
    },
    {
      keyId: 'KEY_OAI_1',
      userId: 'u1',
      provider: 'OpenAI',
      maskedApiKey: '••••••••1111',
      label: 'OpenAI 1',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T01:00:00.000Z',
      updatedAt: '2026-11-27T01:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
    },
  ];

  assert.equal(resolveSelectedKeyForProvider(keys, 'OpenAI', 'KEY_OAI_1')?.keyId, 'KEY_OAI_1');
  assert.equal(resolveSelectedKeyForProvider(keys, 'OpenAI', 'OTHER')?.keyId, 'KEY_OAI_2');
  assert.equal(resolveSelectedKeyForProvider(keys, 'Gemini', 'KEY_OAI_1'), null);
});

test('summarizeDiscoveryVerification distinguishes live verification from unverified curated_fallback', () => {
  const live = summarizeDiscoveryVerification(
    {
      provider: 'OpenAI',
      keyId: 'KEY_1',
      source: 'live',
      connectionStatus: 'connected',
      models: [
        { provider: 'OpenAI', modelId: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', isDefault: true },
        { provider: 'OpenAI', modelId: 'gpt-6-luna', displayName: 'GPT-6 Luna' },
      ],
      discoveredAt: '2026-11-27T00:00:00.000Z',
    },
    'Primary OpenAI'
  );
  assert.equal(live.verified, true);
  assert.equal(live.tone, 'success');
  assert.equal(live.liveModelsCount, 2);

  const fallback = summarizeDiscoveryVerification(
    {
      provider: 'OpenAI',
      keyId: 'KEY_1',
      source: 'curated_fallback',
      connectionStatus: 'failed',
      models: [{ provider: 'OpenAI', modelId: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', isDefault: true }],
      discoveredAt: '2026-11-27T00:00:00.000Z',
      fallbackReason: 'Invalid API key rejected by provider.',
    },
    'Primary OpenAI'
  );
  assert.equal(fallback.verified, false);
  assert.equal(fallback.tone, 'error');
  assert.equal(fallback.liveModelsCount, null);
  assert.match(fallback.headline, /could not be verified/i);

  assert.deepEqual(formatConnectionStatusLabel('connected'), { label: 'Verified', tone: 'success' });
  assert.deepEqual(formatConnectionStatusLabel('failed'), { label: 'Failed', tone: 'error' });
  assert.deepEqual(formatConnectionStatusLabel('untested'), { label: 'Untested', tone: 'neutral' });
});

test('parseBatchApiKeysInput parses single or multi-key delimited strings and preserves order without duplicates', () => {
  assert.deepEqual(parseBatchApiKeysInput('   '), { valid: true, keys: [] });

  const multi = parseBatchApiKeysInput(
    'sk-proj-alpha-1111, sk-proj-beta-2222\nsk-proj-alpha-1111; sk-proj-gamma-3333'
  );
  assert.deepEqual(multi, {
    valid: true,
    keys: ['sk-proj-alpha-1111', 'sk-proj-beta-2222', 'sk-proj-gamma-3333'],
  });

  const invalid = parseBatchApiKeysInput('sk-proj-valid-1111, ab');
  assert.equal(invalid.valid, false);
});

test('runSequentialKeyConnectionTests tests keys strictly one-by-one from Key 1 to Key N and continues past failures', async () => {
  const keys: PublicApiKeyMetadata[] = [
    {
      keyId: 'K_3',
      userId: 'u1',
      provider: 'Gemini',
      maskedApiKey: 'AIza••••3333',
      label: 'Gemini Key',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T03:00:00.000Z',
      updatedAt: '2026-11-27T03:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
    },
    {
      keyId: 'K_1',
      userId: 'u1',
      provider: 'Gemini',
      maskedApiKey: 'AIza••••1111',
      label: 'Gemini Key',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T01:00:00.000Z',
      updatedAt: '2026-11-27T01:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
    },
    {
      keyId: 'K_2',
      userId: 'u1',
      provider: 'Gemini',
      maskedApiKey: 'AIza••••2222',
      label: 'Gemini Key',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T02:00:00.000Z',
      updatedAt: '2026-11-27T02:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
    },
  ];

  const ordered = orderKeysForSequentialTesting(keys);
  assert.deepEqual(
    ordered.map((k) => `${k.keyId}:${k.keyName}`),
    ['K_1:Key 1', 'K_2:Key 2', 'K_3:Key 3']
  );

  const callOrder: string[] = [];
  const startEvents: string[] = [];
  const completeEvents: string[] = [];
  let inFlight = 0;
  let maxConcurrent = 0;

  const summary = await runSequentialKeyConnectionTests({
    keys,
    onKeyStart: (k, index, total) => {
      startEvents.push(`${k.keyName}:${index + 1}/${total}`);
    },
    onKeyComplete: (item) => {
      completeEvents.push(`${item.keyName}:${item.verified ? 'PASS' : 'FAIL'}`);
    },
    discoverModels: async (k) => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      callOrder.push(`${k.keyId}:${k.keyName}`);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;

      if (k.keyId === 'K_2') {
        throw new Error('401 Unauthorized');
      }
      return {
        provider: k.provider,
        keyId: k.keyId,
        source: 'live',
        connectionStatus: 'connected',
        models: [{ provider: 'Gemini', modelId: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen', isDefault: true }],
        discoveredAt: '2026-11-30T00:00:00.000Z',
      };
    },
  });

  assert.equal(maxConcurrent, 1);
  assert.deepEqual(callOrder, ['K_1:Key 1', 'K_2:Key 2', 'K_3:Key 3']);
  assert.deepEqual(startEvents, ['Key 1:1/3', 'Key 2:2/3', 'Key 3:3/3']);
  assert.deepEqual(completeEvents, ['Key 1:PASS', 'Key 2:FAIL', 'Key 3:PASS']);
  assert.equal(summary.total, 3);
  assert.equal(summary.passed, 2);
  assert.equal(summary.failed, 1);
  assert.equal(summary.aborted, false);
});

test('runSaveAllApiKeys auto-saves all new batch keys and syncs all existing Key 1..Key N entries', async () => {
  const existingKeys: PublicApiKeyMetadata[] = [
    {
      keyId: 'K_2',
      userId: 'u1',
      provider: 'Custom',
      maskedApiKey: 'sk-••••2222',
      label: 'Custom Key',
      providerLabel: null,
      apiBaseUrl: null,
      createdAt: '2026-11-27T02:00:00.000Z',
      updatedAt: '2026-11-27T02:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'untested',
    },
    {
      keyId: 'K_1',
      userId: 'u1',
      provider: 'Custom',
      maskedApiKey: 'sk-••••1111',
      label: 'Custom Key',
      providerLabel: 'OpenRouter',
      apiBaseUrl: 'https://openrouter.ai/api/v1',
      createdAt: '2026-11-27T01:00:00.000Z',
      updatedAt: '2026-11-27T01:00:00.000Z',
      lastTestedAt: null,
      connectionStatus: 'connected',
    },
  ];

  const addedLog: string[] = [];
  const updatedLog: Array<{ keyId: string; label: string; apiBaseUrl?: string | null }> = [];

  const result = await runSaveAllApiKeys({
    existingKeys,
    newRawSecrets: ['sk-or-new-3333', 'sk-or-new-4444'],
    activeProvider: 'Custom',
    selectedKeyId: 'K_1',
    customBaseUrl: 'https://openrouter.ai/api/v1',
    customProviderLabel: 'OpenRouter',
    saveNewKey: async (rawSecret) => {
      addedLog.push(rawSecret);
      return {
        keyId: `K_NEW_${addedLog.length}`,
        userId: 'u1',
        provider: 'Custom',
        maskedApiKey: `sk-••••${rawSecret.slice(-4)}`,
        label: `Key ${2 + addedLog.length}`,
        providerLabel: 'OpenRouter',
        apiBaseUrl: 'https://openrouter.ai/api/v1',
        createdAt: '2026-11-30T00:00:00.000Z',
        updatedAt: '2026-11-30T00:00:00.000Z',
        lastTestedAt: null,
        connectionStatus: 'untested',
      };
    },
    updateExistingKey: async (key, patch) => {
      updatedLog.push({ keyId: key.keyId, label: patch.label, apiBaseUrl: patch.apiBaseUrl });
      return {
        ...key,
        label: patch.label,
        ...(patch.apiBaseUrl !== undefined ? { apiBaseUrl: patch.apiBaseUrl } : {}),
      };
    },
  });

  assert.equal(result.aborted, false);
  assert.deepEqual(addedLog, ['sk-or-new-3333', 'sk-or-new-4444']);
  assert.deepEqual(updatedLog, [
    { keyId: 'K_1', label: 'Key 1', apiBaseUrl: 'https://openrouter.ai/api/v1' },
    { keyId: 'K_2', label: 'Key 2', apiBaseUrl: 'https://openrouter.ai/api/v1' },
  ]);
  assert.equal(result.addedKeys.length, 2);
  assert.equal(result.updatedKeys.length, 2);
});

