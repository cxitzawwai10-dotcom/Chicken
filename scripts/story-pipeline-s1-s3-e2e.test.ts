import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCappedProviderAdapter, MAX_API_CALLS, retries } from './story-pipeline-s1-s3-e2e.ts';

test('global API-call cap blocks provider call #6 before send', async () => {
  let sends = 0;
  const provider = createCappedProviderAdapter(async (prompt: string) => {
    sends += 1;
    return prompt;
  });

  for (let index = 1; index <= MAX_API_CALLS; index += 1) {
    assert.equal(await provider('call-' + index), 'call-' + index);
  }

  await assert.rejects(
    provider('call-6'),
    /Global API-call cap reached \(5\); refusing provider call #6\./,
  );
  assert.equal(sends, 5);
  assert.equal(MAX_API_CALLS, 5);
  assert.equal(retries, 0);
});
