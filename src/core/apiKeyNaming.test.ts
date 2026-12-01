import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assignSequentialKeyNames,
  formatSequentialKeyName,
  resolveKeyNameForUi,
  resolveLoggedKeyName,
  scrubApiKeySecretPatterns,
} from './apiKeyNaming';
import type { PublicApiKeyMetadata } from './apiManager';
import {
  clearActiveAiSelection,
  reconcileActiveAiSelection,
} from './ai/activeSelectionStore';
import { DirectAiClient } from './ai/DirectAiClient';
import { getDefaultModelForProvider } from './ai/models';
import {
  clearMockTestData,
  loadMockLogsState,
  recordApiProcessResult,
} from './mockModeStore';
import {
  clearProductionLogsState,
  loadProductionLogsState,
  recordProductionApiProcessResult,
} from './productionResultsStore';

function makeVaultMeta(
  keyId: string,
  createdAt: string,
  overrides: Partial<PublicApiKeyMetadata> = {}
): PublicApiKeyMetadata {
  return {
    keyId,
    userId: 'uid_test_user',
    provider: 'OpenAI',
    maskedApiKey: '••••9999',
    label: '',
    providerLabel: null,
    apiBaseUrl: null,
    createdAt,
    updatedAt: createdAt,
    lastTestedAt: null,
    connectionStatus: 'untested',
    ...overrides,
  };
}

test('assignSequentialKeyNames numbers newly added keys sequentially Key 1..Key N', () => {
  const keys = [
    makeVaultMeta('KEY_A', '2026-01-01T10:00:00.000Z', { label: 'OpenAI Key' }),
    makeVaultMeta('KEY_B', '2026-01-01T10:01:00.000Z', { label: 'Gemini' }),
    makeVaultMeta('KEY_C', '2026-01-01T10:02:00.000Z'),
  ];

  const numbered = assignSequentialKeyNames(keys);
  assert.deepEqual(
    numbered.map((k) => ({ keyId: k.keyId, keyName: k.keyName, label: k.label })),
    [
      { keyId: 'KEY_A', keyName: 'Key 1', label: 'Key 1' },
      { keyId: 'KEY_B', keyName: 'Key 2', label: 'Key 2' },
      { keyId: 'KEY_C', keyName: 'Key 3', label: 'Key 3' },
    ]
  );
});

test('deleting a middle key renumbers remaining keys with zero gaps and next added key continues sequence', () => {
  const initial = assignSequentialKeyNames([
    makeVaultMeta('KEY_1', '2026-01-01T10:00:00.000Z'),
    makeVaultMeta('KEY_2', '2026-01-01T10:01:00.000Z'),
    makeVaultMeta('KEY_3', '2026-01-01T10:02:00.000Z'),
    makeVaultMeta('KEY_4', '2026-01-01T10:03:00.000Z'),
  ]);
  assert.deepEqual(
    initial.map((k) => k.keyName),
    ['Key 1', 'Key 2', 'Key 3', 'Key 4']
  );

  // Delete Key 2 -> remaining KEY_1, KEY_3, KEY_4 become Key 1, Key 2, Key 3
  const afterDelete = assignSequentialKeyNames(
    initial.filter((k) => k.keyId !== 'KEY_2')
  );
  assert.deepEqual(
    afterDelete.map((k) => ({ keyId: k.keyId, keyName: k.keyName })),
    [
      { keyId: 'KEY_1', keyName: 'Key 1' },
      { keyId: 'KEY_3', keyName: 'Key 2' },
      { keyId: 'KEY_4', keyName: 'Key 3' },
    ]
  );

  // Add a 4th key -> becomes Key 4
  const afterAdd = assignSequentialKeyNames([
    ...afterDelete,
    makeVaultMeta('KEY_5', '2026-01-01T10:04:00.000Z'),
  ]);
  assert.equal(afterAdd[3].keyId, 'KEY_5');
  assert.equal(afterAdd[3].keyName, formatSequentialKeyName(3));
});

test('resolveLoggedKeyName & scrubApiKeySecretPatterns never leak API secrets and default missing names to Unknown', () => {
  assert.equal(resolveLoggedKeyName(undefined), 'Unknown');
  assert.equal(resolveLoggedKeyName(null), 'Unknown');
  assert.equal(resolveLoggedKeyName('   '), 'Unknown');
  assert.equal(resolveLoggedKeyName('sk-proj-secret-abcdef123456'), 'Unknown');
  assert.equal(resolveLoggedKeyName('AIzaSySecretGeminiApiKey1234567890'), 'Unknown');
  assert.equal(resolveLoggedKeyName('Key 2'), 'Key 2');

  assert.equal(
    resolveKeyNameForUi({ keyName: 'Key 3', label: 'Key 3' }),
    'Key 3'
  );
  assert.equal(resolveKeyNameForUi(null), 'Unknown');

  const scrubbed = scrubApiKeySecretPatterns('Bearer sk-ant-api03-verysecret123456');
  assert.equal(scrubbed.includes('verysecret123456'), false);
});

test('API Results Log stores immutable keyId + keyName snapshot and does not retroactively mutate history after deletion/renumbering', async () => {
  clearProductionLogsState();
  clearMockTestData();
  clearActiveAiSelection('uid_snap_test', true);

  try {
    const keysBeforeDelete = assignSequentialKeyNames([
      makeVaultMeta('KEY_INTERNAL_1', '2026-01-01T10:00:00.000Z', { provider: 'OpenAI' }),
      makeVaultMeta('KEY_INTERNAL_2', '2026-01-01T10:01:00.000Z', { provider: 'OpenAI' }),
      makeVaultMeta('KEY_INTERNAL_3', '2026-01-01T10:02:00.000Z', { provider: 'OpenAI' }),
    ]);

    // User selects Key 3 (internal ID KEY_INTERNAL_3)
    const selBefore = reconcileActiveAiSelection(
      'uid_snap_test',
      keysBeforeDelete,
      'KEY_INTERNAL_3'
    );
    assert.equal(selBefore?.keyName, 'Key 3');

    const client = new DirectAiClient({
      transportMode: 'direct_fetch',
      ephemeralApiKey: 'sk-proj-never-log-this-secret-9999',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            id: 'chatcmpl_1',
            choices: [{ message: { content: 'မင်္ဂလာပါ' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 12, completion_tokens: 18, total_tokens: 30 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as typeof fetch,
    });

    const activeModelId = getDefaultModelForProvider('OpenAI').modelId;

    const firstResult = await client.generate(
      {
        userPrompt: 'Write opening line',
        operationLabel: 'Novel Generation',
      },
      {
        ownerUid: 'uid_snap_test',
        keyId: 'KEY_INTERNAL_3',
        provider: 'OpenAI',
        modelId: activeModelId,
        keyName: selBefore?.keyName,
      }
    );

    assert.equal(firstResult.keyName, 'Key 3');

    // Now user deletes Key 2 -> KEY_INTERNAL_3 is renumbered to "Key 2"
    const keysAfterDelete = assignSequentialKeyNames(
      keysBeforeDelete.filter((k) => k.keyId !== 'KEY_INTERNAL_2')
    );
    const selAfter = reconcileActiveAiSelection(
      'uid_snap_test',
      keysAfterDelete,
      'KEY_INTERNAL_3'
    );
    assert.equal(selAfter?.keyId, 'KEY_INTERNAL_3');
    assert.equal(selAfter?.keyName, 'Key 2');

    // Run another request using the same internal key (now Key 2)
    const secondResult = await client.generate(
      {
        userPrompt: 'Write second line',
        operationLabel: 'Novel Continuation',
      },
      {
        ownerUid: 'uid_snap_test',
        keyId: 'KEY_INTERNAL_3',
        provider: 'OpenAI',
        modelId: activeModelId,
      }
    );
    assert.equal(secondResult.keyName, 'Key 2');

    // Historical log check: newest first -> index 0 is Key 2, index 1 (older) MUST remain Key 3!
    const logs = loadProductionLogsState().apiProcessResults;
    assert.equal(logs.length, 2);
    assert.equal(logs[0].keyId, 'KEY_INTERNAL_3');
    assert.equal(logs[0].keyName, 'Key 2');
    assert.equal(logs[1].keyId, 'KEY_INTERNAL_3');
    assert.equal(logs[1].keyName, 'Key 3');

    // Legacy record without keyName resolves to "Unknown" safely
    const legacyRecord = recordProductionApiProcessResult({
      scenarioCode: 'LEGACY',
      operation: 'Legacy Call',
      stage: 'NOVEL_GENERATION',
      status: 'PASS',
      durationMs: 120,
      summary: 'Completed',
    });
    assert.equal(legacyRecord.keyName, 'Unknown');

    // Mock store also snapshots keyId + keyName cleanly and defaults missing to Unknown
    const mockWithKey = recordApiProcessResult({
      scenarioCode: 'MOCK_1',
      keyId: 'KEY_INTERNAL_1',
      keyName: 'Key 1',
      operation: 'Mock Novel Generation',
      stage: 'NOVEL_GENERATION',
      status: 'PASS',
      durationMs: 50,
      summary: 'Mock run',
    });
    const mockWithoutKey = recordApiProcessResult({
      scenarioCode: 'MOCK_2',
      operation: 'Mock Legacy',
      stage: 'NOVEL_GENERATION',
      status: 'PASS',
      durationMs: 50,
      summary: 'Mock run without key',
    });
    assert.equal(mockWithKey.keyId, 'KEY_INTERNAL_1');
    assert.equal(mockWithKey.keyName, 'Key 1');
    assert.equal(mockWithoutKey.keyName, 'Unknown');
    assert.equal(loadMockLogsState().apiProcessResults.length, 2);
  } finally {
    clearProductionLogsState();
    clearMockTestData();
    clearActiveAiSelection('uid_snap_test', true);
  }
});
