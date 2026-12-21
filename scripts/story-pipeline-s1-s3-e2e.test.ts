import { describe, expect, test } from 'bun:test';
import { createCappedProviderAdapter, MAX_API_CALLS, retries } from './story-pipeline-s1-s3-e2e.ts';

describe('global Stage 1 to Stage 3 provider-call cap', () => {
  test('blocks provider call #6 before invoking the provider adapter', async () => {
    let sends = 0;
    const provider = createCappedProviderAdapter(async (prompt: string) => {
      sends += 1;
      return prompt;
    });
    for (let index = 1; index <= MAX_API_CALLS; index += 1) {
      expect(await provider('call-' + index)).toBe('call-' + index);
    }
    await expect(provider('call-6')).rejects.toThrow(
      'Global API-call cap reached (5); refusing provider call #6.',
    );
    expect(sends).toBe(5);
    expect(MAX_API_CALLS).toBe(5);
    expect(retries).toBe(0);
  });
});
