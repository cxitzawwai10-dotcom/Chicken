import test from 'node:test';
import assert from 'node:assert/strict';
import { FREEMODEL_E2E_STAGE_TIMEOUT_MS, parseSmokeJson, redactFreeModelSecret, seedFreeModelCustomProvider, stripThinkTags } from './freemodel-e2e-pipeline';
import { getCachedVaultKeysForUser } from '../src/core/ai/activeSelectionStore';

const RUNNER_OWNER_UID = 'freemodel-e2e-runner';

test('FreeModel E2E stage timeout leaves headroom above the 150s Custom completion timeout', () => {
  assert.equal(FREEMODEL_E2E_STAGE_TIMEOUT_MS, 180_000);
  assert.ok(FREEMODEL_E2E_STAGE_TIMEOUT_MS > 150_000);
});

test('strips model <think> blocks without changing the final JSON payload', () => {
  const raw = '<think>internal reasoning</think> ```json\n{"ok":true,"count":3}\n```';
  assert.equal(stripThinkTags(raw), '```json\n{"ok":true,"count":3}\n```');
  assert.deepEqual(parseSmokeJson(raw), { ok: true, count: 3 });
});

test('rejects malformed structured output after think-tag removal', () => {
  assert.throws(() => parseSmokeJson('<think>hidden</think> not-json'));
});


test('seeds the Custom provider key store from FreeModel inputs without retaining the raw key', () => {
  const key = 'fm_test_secret_value';
  const seeded = seedFreeModelCustomProvider(key, undefined, 'gpt-6.2-astra');
  const stored = getCachedVaultKeysForUser(RUNNER_OWNER_UID, 'Custom');
  assert.equal(stored.length, 1);
  assert.equal(stored[0].keyId, seeded.keyId);
  assert.equal(stored[0].provider, 'Custom');
  assert.equal(stored[0].apiBaseUrl, 'https://freemodel.in/v1');
  assert.equal(stored[0].providerLabel, 'FreeModel (gpt-6.2-astra)');
  assert.equal(stored[0].maskedApiKey, '••••••••');
  assert.equal(JSON.stringify(stored).includes(key), false);
  assert.equal(JSON.stringify(seeded).includes(key), false);
});

test('rejects a missing FreeModel API key before provider initialization', () => {
  assert.throws(() => seedFreeModelCustomProvider('  ', undefined, 'gpt-6.2-astra'), /FREEMODEL_API_KEY.*required/);
});


test('redacts the ephemeral FreeModel secret from report-bound strings', () => {
  seedFreeModelCustomProvider('fm_test_secret_value', undefined, 'gpt-6.2-astra');
  assert.equal(redactFreeModelSecret('provider echoed fm_test_secret_value'), 'provider echoed [REDACTED]');
});
