import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCappedProviderAdapter, MAX_API_CALLS, parseProviderResponseText, retries, STAGE_MAX_TOKENS } from './story-pipeline-s1-s3-e2e.ts';

test('stage output token budgets preserve Stage 1 and add Stage 2/3 headroom', () => {
  assert.deepEqual(STAGE_MAX_TOKENS, {
    stage1_call_a: 8192,
    stage1_call_b: 8192,
    stage2: 16384,
    stage3_chapter_1: 16384,
    stage3_chapter_2: 16384,
  });
});

test('truncation fails explicitly and retains raw provider envelope',()=>{
 const raw:Record<string,string|null>={},body=JSON.stringify({choices:[{finish_reason:'length',message:{content:'{partial'}}]});
 assert.throws(()=>parseProviderResponseText(body,200,'stage2','secret',raw,10),/stage2 provider output truncated/);assert.equal(raw.stage2,body);
});
test('HTTP error body is retained before status parsing',()=>{
 const raw:Record<string,string|null>={},body='{"error":{"message":"provider unavailable"}}';
 assert.throws(()=>parseProviderResponseText(body,503,'stage1_call_a','secret',raw,5),/provider unavailable/);assert.equal(raw.stage1_call_a,body);
});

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
