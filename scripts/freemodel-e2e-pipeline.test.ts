import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSmokeJson, stripThinkTags } from './freemodel-e2e-pipeline';

test('strips model <think> blocks without changing the final JSON payload', () => {
  const raw = '<think>internal reasoning</think> ```json\\n{"ok":true,"count":3}\\n```';
  assert.equal(stripThinkTags(raw), '```json\\n{"ok":true,"count":3}\\n```');
  assert.deepEqual(parseSmokeJson(raw), { ok: true, count: 3 });
});

test('rejects malformed structured output after think-tag removal', () => {
  assert.throws(() => parseSmokeJson('<think>hidden</think> not-json'));
});
