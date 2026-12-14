import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGenerateIdeaHint, buildStoryInputFromIdea, FREEMODEL_E2E_STAGE_TIMEOUT_MS, parseSmokeJson, redactFreeModelSecret, seedFreeModelCustomProvider, stripThinkTags } from './freemodel-e2e-pipeline';
import type { StoryIdeaItem } from '../src/core/types';
import { getCachedVaultKeysForUser } from '../src/core/ai/activeSelectionStore';

const RUNNER_OWNER_UID = 'freemodel-e2e-runner';

const SAMPLE_IDEA: StoryIdeaItem = {
  idea_id: 'IDEA_TEST_001',
  title: 'The Last Monsoon Letter',
  genre: 'Romance / Drama',
  main_theme: 'Memory and reconciliation',
  core_premise: 'Two former friends reconnect through an undelivered letter.',
  main_character_concept: 'A book conservator and a sound archivist with unresolved goals.',
  central_conflict: 'The letter reveals a truth that could divide their families.',
  unique_hook: 'The letter is hidden inside a restored recording sleeve.',
  short_synopsis: 'They discover the letter, investigate its origin, and choose reconciliation.',
  cinematic_appeal: 'Rain-soaked archive rooms and intimate analog sound recordings.',
  setting_and_era: 'Contemporary Yangon during monsoon season.',
  planned_ending: 'They reconcile and preserve the family archive together.',
  is_favorite: false,
  approval_status: 'generated',
  source_tag: 'USER INPUT',
  created_at: '2026-12-14T00:00:00.000Z',
  updated_at: '2026-12-14T00:00:00.000Z',
};

test('FreeModel E2E stage timeout leaves headroom above the 150s Custom completion timeout', () => {
  assert.equal(FREEMODEL_E2E_STAGE_TIMEOUT_MS, 180_000);
  assert.ok(FREEMODEL_E2E_STAGE_TIMEOUT_MS > 150_000);
});

test('Generate Idea hint uses the selected genre and requests a fresh idea when no seed is supplied', () => {
  const hint = buildGenerateIdeaHint('Romance / Drama', '');
  assert.match(hint, /Romance \/ Drama/);
  assert.match(hint, /fresh, original story idea/i);
  assert.doesNotMatch(hint, /Seed topic:/);
});

test('Generate Idea hint preserves an optional seed topic and selected genre', () => {
  const hint = buildGenerateIdeaHint('Mystery', 'A missing film reel in Mandalay');
  assert.match(hint, /Selected genre: Mystery/);
  assert.match(hint, /Seed topic: A missing film reel in Mandalay/);
});

test('generated idea fields are transferred into the next Story Input stage', () => {
  const input = buildStoryInputFromIdea(SAMPLE_IDEA);
  assert.equal(input.raw_idea, SAMPLE_IDEA.core_premise);
  assert.equal(input.title, SAMPLE_IDEA.title);
  assert.equal(input.genre, SAMPLE_IDEA.genre);
  assert.equal(input.setting_and_era, SAMPLE_IDEA.setting_and_era);
  assert.equal(input.theme, SAMPLE_IDEA.main_theme);
  assert.equal(input.main_characters, SAMPLE_IDEA.main_character_concept);
  assert.equal(input.central_conflict, SAMPLE_IDEA.central_conflict);
  assert.equal(input.planned_ending, SAMPLE_IDEA.planned_ending);
  assert.match(input.creative_direction ?? '', /hidden inside a restored recording sleeve/);
  assert.match(input.creative_direction ?? '', /analog sound recordings/);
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
