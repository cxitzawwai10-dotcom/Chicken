import test from 'node:test';
import assert from 'node:assert/strict';
import type { PublicApiKeyMetadata } from '../apiManager';
import {
  ApiKeyPoolManager,
  WORKFLOW_OVERALL_TIMEOUT_MS,
  WORKFLOW_CUSTOM_OVERALL_TIMEOUT_MS,
  getWorkflowOverallTimeoutMs,
  WORKFLOW_RECOVERY_POLL_INTERVAL_MS,
  WORKFLOW_RESPONSE_START_TIMEOUT_MS,
  WORKFLOW_CUSTOM_RESPONSE_START_TIMEOUT_MS,
  getWorkflowResponseStartTimeoutMs,
  WORKFLOW_TRANSIENT_RETRY_DELAYS_MS,
  clearWorkflowHttp400Error,
  getWorkflowLiveSnapshot,
  passActiveWorkflowAttempt,
  registerWorkflowRetryAfterFixHandler,
  triggerWorkflowRetryAfterFix,
  workflowLiveStore,
  type WorkflowPoolEvent,
} from './apiKeyPoolManager';
import { AiClientError, classifyUnknownProviderError } from './errors';
import {
  clearActiveAiSelection,
  getActiveAiSelection,
} from './activeSelectionStore';
import { DirectAiClient } from './DirectAiClient';
import { createStudioPoolManager, requireStudioByokContext } from './studioAiClient';
import { createEmptyProject } from '../studioEngine';
import { buildBlueprintFromProjectFields, approveStoryBlueprintTransaction } from '../blueprintEngine';
import { runSingleChapterPipeline } from '../autoPipeline';
import type { ChapterChunkState } from '../types';

function makeKey(
  keyId: string,
  provider: PublicApiKeyMetadata['provider'] = 'OpenAI',
  createdAt = '2026-01-01T00:00:00Z',
  label?: string
): PublicApiKeyMetadata {
  return {
    keyId,
    userId: 'user_test_pool',
    provider,
    providerLabel: null,
    label: label ?? keyId,
    maskedApiKey: `••••${keyId.slice(-4)}`,
    apiBaseUrl: provider === 'Custom' ? 'https://llm.example.com/v1' : null,
    connectionStatus: 'connected',
    createdAt,
    updatedAt: createdAt,
    lastTestedAt: createdAt,
  };
}

test('ApiKeyPoolManager default workflow timing constants match specification', () => {
  assert.equal(WORKFLOW_RESPONSE_START_TIMEOUT_MS, 10_000);
  assert.equal(WORKFLOW_CUSTOM_RESPONSE_START_TIMEOUT_MS, 60_000);
  assert.equal(getWorkflowResponseStartTimeoutMs('Custom'), 60_000);
  assert.equal(getWorkflowResponseStartTimeoutMs('Gemini'), 10_000);
  assert.equal(getWorkflowResponseStartTimeoutMs('OpenAI'), 10_000);
  assert.equal(getWorkflowResponseStartTimeoutMs('Claude'), 10_000);
  assert.equal(WORKFLOW_OVERALL_TIMEOUT_MS, 60_000);
  assert.equal(WORKFLOW_CUSTOM_OVERALL_TIMEOUT_MS, 150_000);
  assert.equal(getWorkflowOverallTimeoutMs('Custom'), 150_000);
  assert.equal(getWorkflowOverallTimeoutMs('Gemini'), 60_000);
  assert.equal(getWorkflowOverallTimeoutMs('OpenAI'), 60_000);
  assert.equal(getWorkflowOverallTimeoutMs('Claude'), 60_000);
  assert.deepEqual([...WORKFLOW_TRANSIENT_RETRY_DELAYS_MS], [1000, 2000]);
  assert.equal(WORKFLOW_RECOVERY_POLL_INTERVAL_MS, 10_000);
});

test('provider-aware first-response timeout errors report the configured duration', () => {
  const custom = classifyUnknownProviderError({ provider: 'Custom', error: new Error('Response start timed out after 60000ms'), timedOut: true, timedOutPhase: 'response_start' });
  assert.equal(custom.message, 'Custom did not start responding within 60 seconds.');
  const customCompletion = classifyUnknownProviderError({ provider: 'Custom', error: new Error('Overall request timed out after 150000ms'), timedOut: true, timedOutPhase: 'overall' });
  assert.equal(customCompletion.message, 'Custom request timed out after 150 seconds before completion.');
  for (const provider of ['Gemini', 'OpenAI', 'Claude'] as const) {
    const standard = classifyUnknownProviderError({ provider, error: new Error('Response start timed out after 10000ms'), timedOut: true, timedOutPhase: 'response_start' });
    assert.equal(standard.message, `${provider} did not start responding within 10 seconds.`);
  }
});

test('Sequential Key 1..N circular rotation, same-provider isolation, and sticky active key on success', async () => {
  const mixedKeys: PublicApiKeyMetadata[] = [
    makeKey('oa_3', 'OpenAI', '2026-01-03T00:00:00Z', 'Third OpenAI'),
    makeKey('oa_4', 'OpenAI', '2026-01-04T00:00:00Z', 'Fourth OpenAI'),
    makeKey('gem_1', 'Gemini', '2026-01-01T00:00:00Z', 'Gemini Key'),
    makeKey('oa_1', 'OpenAI', '2026-01-01T00:00:00Z', 'First OpenAI'),
    makeKey('oa_2', 'OpenAI', '2026-01-02T00:00:00Z', 'Second OpenAI'),
    makeKey('cl_1', 'Claude', '2026-01-01T00:00:00Z', 'Claude Key'),
  ];

  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    initialKeys: mixedKeys,
    sleep: async () => undefined,
  });

  // Only same-provider OpenAI keys sorted chronologically Key 1..3
  assert.deepEqual(
    pool.getKeys().map((k) => ({ id: k.keyId, name: k.keyName })),
    [
      { id: 'oa_1', name: 'Key 1' },
      { id: 'oa_2', name: 'Key 2' },
      { id: 'oa_3', name: 'Key 3' },
      { id: 'oa_4', name: 'Key 4' },
    ]
  );

  // Success sticks to Key 1 across consecutive requests
  const usedSuccess: string[] = [];
  await pool.executeRequest(async ({ key }) => {
    usedSuccess.push(key.keyName);
    return { text: 'ok-1' };
  });
  await pool.executeRequest(async ({ key }) => {
    usedSuccess.push(key.keyName);
    return { text: 'ok-2' };
  });
  assert.deepEqual(usedSuccess, ['Key 1', 'Key 1']);

  // Circular wrap: Key 1 -> Key 2 -> Key 3 -> Key 1 using HTTP 403/429
  const rotatedSeq: string[] = [];
  let step = 0;
  const res = await pool.executeRequest(async ({ key }) => {
    rotatedSeq.push(key.keyName);
    step += 1;
    if (step <= 4) {
      throw new AiClientError({
        code: 'PROVIDER_RATE_LIMITED',
        statusCode: 429,
        httpStatus: 429,
        provider: 'OpenAI',
        retryResetKnown: true,
        retryAfterMs: step === 1 ? 10 : 5000,
        retryable: true,
        message: 'Rate limited',
      });
    }
    return { text: 'wrapped-ok' };
  });

  // By step 4, oa_1 (10ms cooldown expired? use monotonic clock check!)
  assert.equal(res.text, 'wrapped-ok');
  assert.deepEqual(rotatedSeq.slice(0, 4), ['Key 1', 'Key 2', 'Key 3', 'Key 4']);
});

test('HTTP 400 stops affected operation immediately without rotation and supports Retry After Fix', async () => {
  workflowLiveStore.resetIdle();
  clearWorkflowHttp400Error();

  let nowMs = 1_000_000;
  const attemptedKeys: string[] = [];
  let shouldFail400 = true;

  const pool = new ApiKeyPoolManager({
    provider: 'Claude',
    modelId: 'claude-sonnet-5-5',
    initialKeys: [
      makeKey('cl_1', 'Claude', '2026-01-01T00:00:00Z'),
      makeKey('cl_2', 'Claude', '2026-01-02T00:00:00Z'),
    ],
    now: () => nowMs,
    publishToGlobalStore: true,
  });

  const runOp = () =>
    pool.executeRequest(async ({ key }) => {
      attemptedKeys.push(key.keyName);
      if (shouldFail400) {
        throw new AiClientError({
          code: 'INVALID_REQUEST',
          statusCode: 400,
          httpStatus: 400,
          provider: 'Claude',
          errorDetails: {
            httpStatus: 400,
            code: 'INVALID_REQUEST',
            provider: 'Claude',
            summary: 'max_tokens exceeds model limit',
            possibleCause: 'Requested max_tokens too large.',
            suggestedFix: 'Reduce maxTokens in generation settings.',
            rawDetails: 'HTTP 400: max_tokens: 999999 > 64000',
          },
          message: 'Claude rejected the request: max_tokens exceeds model limit',
        });
      }
      return { text: 'fixed-ok' };
    });

  await assert.rejects(
    runOp,
    (err: unknown) =>
      err instanceof AiClientError &&
      err.httpStatus === 400 &&
      err.errorDetails?.suggestedFix?.includes('Reduce maxTokens') === true
  );

  // Must NOT rotate to Key 2 on HTTP 400
  assert.deepEqual(attemptedKeys, ['Key 1']);
  assert.equal(
    getWorkflowLiveSnapshot().http400Error?.summary,
    'max_tokens exceeds model limit'
  );

  // Register Retry After Fix, mutate fixed input, and verify recovery
  let retriedResult = '';
  registerWorkflowRetryAfterFixHandler(async () => {
    shouldFail400 = false;
    clearWorkflowHttp400Error();
    const out = await runOp();
    retriedResult = out.text ?? '';
  });

  assert.equal(getWorkflowLiveSnapshot().canRetryAfterFix, true);
  await triggerWorkflowRetryAfterFix();
  assert.equal(retriedResult, 'fixed-ok');
  assert.equal(getWorkflowLiveSnapshot().http400Error, null);
  registerWorkflowRetryAfterFixHandler(null);
  workflowLiveStore.resetIdle();
});

test('HTTP 401 skips key for current generation only and retries on next new generation', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    initialKeys: [
      makeKey('gem_1', 'Gemini', '2026-01-01T00:00:00Z'),
      makeKey('gem_2', 'Gemini', '2026-01-02T00:00:00Z'),
    ],
  });

  let key1Should401 = true;
  const gen1Attempts: string[] = [];

  const res1 = await pool.executeRequest(async ({ key }) => {
    gen1Attempts.push(key.keyName);
    if (key.keyId === 'gem_1' && key1Should401) {
      throw new AiClientError({
        code: 'INVALID_API_KEY',
        statusCode: 401,
        httpStatus: 401,
        provider: 'Gemini',
        message: 'API key invalid',
      });
    }
    return { text: `ok-via-${key.keyName}` };
  });
  assert.equal(res1.text, 'ok-via-Key 2');
  assert.deepEqual(gen1Attempts, ['Key 1', 'Key 2']);
  assert.equal(pool.isKeySkippedForSession('gem_1'), true);

  // Same generation follow-up request MUST keep gem_1 skipped and stay on Key 2
  const sameGenAttempt = await pool.executeRequest(async ({ key }) => ({
    text: key.keyName,
  }));
  assert.equal(sameGenAttempt.text, 'Key 2');
  assert.equal(pool.isKeySkippedForSession('gem_1'), true);

  // Starting a NEW generation clears 401 skips so gem_1 becomes eligible again (preserving Key 2 fails -> Key 1 retried)
  pool.beginNewGeneration();
  assert.equal(pool.isKeySkippedForSession('gem_1'), false);
  key1Should401 = false;

  const nextGenAttempts: string[] = [];
  const res2 = await pool.executeRequest(async ({ key }) => {
    nextGenAttempts.push(key.keyName);
    if (key.keyId === 'gem_2') {
      throw new AiClientError({
        code: 'KEY_FORBIDDEN',
        statusCode: 403,
        httpStatus: 403,
        provider: 'Gemini',
        message: 'HTTP 403',
      });
    }
    return { text: `recovered-${key.keyName}` };
  });
  assert.deepEqual(nextGenAttempts, ['Key 2', 'Key 1']);
  assert.equal(res2.text, 'recovered-Key 1');
});

test('HTTP 403 switches immediately and HTTP 429 skips rate-limited key without retrying same key immediately', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [
      makeKey('oa_1', 'OpenAI', '2026-01-01T00:00:00Z'),
      makeKey('oa_2', 'OpenAI', '2026-01-02T00:00:00Z'),
      makeKey('oa_3', 'OpenAI', '2026-01-03T00:00:00Z'),
    ],
  });

  const attempts: string[] = [];
  const res = await pool.executeRequest(async ({ key }) => {
    attempts.push(key.keyName);
    if (key.keyId === 'oa_1') {
      throw new AiClientError({
        code: 'KEY_FORBIDDEN',
        statusCode: 403,
        httpStatus: 403,
        provider: 'OpenAI',
        message: 'Forbidden scope',
      });
    }
    if (key.keyId === 'oa_2') {
      throw new AiClientError({
        code: 'PROVIDER_RATE_LIMITED',
        statusCode: 429,
        httpStatus: 429,
        provider: 'OpenAI',
        retryAfterMs: 30_000,
        retryResetKnown: true,
        retryable: true,
        message: 'Rate limited for 30s',
      });
    }
    return { text: 'ok-key3' };
  });

  assert.deepEqual(attempts, ['Key 1', 'Key 2', 'Key 3']);
  assert.equal(res.text, 'ok-key3');
  assert.equal(pool.getActiveKey()?.keyName, 'Key 3');
});

test('HTTP 429 with known Retry-After auto-pauses when all keys unavailable, polls every 10s, and auto-resumes preferring Key 1', async () => {
  let nowMs = 5_000_000;
  const sleepCalls: number[] = [];
  const events: WorkflowPoolEvent[] = [];

  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [
      makeKey('oa_1', 'OpenAI', '2026-01-01T00:00:00Z'),
      makeKey('oa_2', 'OpenAI', '2026-01-02T00:00:00Z'),
    ],
    now: () => nowMs,
    sleep: async (ms) => {
      sleepCalls.push(ms);
      nowMs += ms;
    },
    recoveryPollIntervalMs: 10_000,
    onEvent: (evt) => events.push(evt),
  });

  const attempts: Array<{ keyName: string; atMs: number }> = [];
  const res = await pool.executeRequest(async ({ key }) => {
    attempts.push({ keyName: key.keyName, atMs: nowMs });
    // First cycle: both keys return 429 with 18s Retry-After -> requires two 10s recovery checks
    if (nowMs < 5_020_000) {
      throw new AiClientError({
        code: 'PROVIDER_RATE_LIMITED',
        statusCode: 429,
        httpStatus: 429,
        provider: 'OpenAI',
        retryAfterMs: 18_000,
        retryResetKnown: true,
        retryable: true,
        message: 'Retry after 18s',
      });
    }
    return { text: `resumed-${key.keyName}` };
  });

  assert.deepEqual(sleepCalls, [10_000, 10_000]);
  assert.equal(attempts[0].keyName, 'Key 1');
  assert.equal(attempts[1].keyName, 'Key 2');
  // Auto-resume prefers Key 1 when both cooldowns expire together
  assert.equal(attempts[2].keyName, 'Key 1');
  assert.equal(res.text, 'resumed-Key 1');
  assert.ok(events.some((e) => e.type === 'auto_paused'));
  assert.ok(events.some((e) => e.type === 'auto_resumed' && e.keyName === 'Key 1'));
});

test('HTTP 429 with unknown quota reset skips key for current generation and retries on next new generation', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'Custom',
    initialKeys: [
      makeKey('cust_1', 'Custom', '2026-01-01T00:00:00Z'),
      makeKey('cust_2', 'Custom', '2026-01-02T00:00:00Z'),
    ],
  });

  let cust1RateLimited = true;
  const gen1Seq: string[] = [];
  const res1 = await pool.executeRequest(async ({ key }) => {
    gen1Seq.push(key.keyName);
    if (key.keyId === 'cust_1' && cust1RateLimited) {
      throw new AiClientError({
        code: 'PROVIDER_RATE_LIMITED',
        statusCode: 429,
        httpStatus: 429,
        provider: 'Custom',
        retryResetKnown: false,
        retryable: true,
        message: 'Quota exceeded (no reset header)',
      });
    }
    return { text: `ok-${key.keyName}` };
  });

  assert.deepEqual(gen1Seq, ['Key 1', 'Key 2']);
  assert.equal(res1.text, 'ok-Key 2');
  assert.equal(pool.isKeySkippedForSession('cust_1'), true);

  // Same generation does not auto-pause or retry unknown-reset cust_1
  await assert.rejects(
    pool.executeRequest(async ({ key }) => {
      if (key.keyId === 'cust_2') {
        throw new AiClientError({
          code: 'PROVIDER_RATE_LIMITED',
          statusCode: 429,
          httpStatus: 429,
          provider: 'Custom',
          retryResetKnown: false,
          retryable: true,
          message: 'Rate limited',
        });
      }
      return { text: 'ok' };
    }),
    (err: unknown) => err instanceof AiClientError && err.code === 'EXPIRED_OR_REVOKED_KEY'
  );

  // Next new generation clears unknown-reset skips and allows retrying Key 1
  pool.beginNewGeneration();
  assert.equal(pool.isKeySkippedForSession('cust_1'), false);
  cust1RateLimited = false;
  const res2 = await pool.executeRequest(async ({ key }) => ({ text: key.keyName }));
  assert.equal(res2.text, 'Key 1');
});

test('HTTP 5xx and network failures never retry or rotate without proof the request was not dispatched', async () => {
  const ambiguousFailures = [
    { code: 'PROVIDER_UNAVAILABLE' as const, status: 500, message: 'ambiguous HTTP 500' },
    { code: 'PROVIDER_UNAVAILABLE' as const, status: 502, message: 'ambiguous HTTP 502' },
    { code: 'PROVIDER_UNAVAILABLE' as const, status: 503, message: 'ambiguous HTTP 503' },
    { code: 'NETWORK_ERROR' as const, status: 503, message: 'socket reset after dispatch' },
  ];

  for (const failure of ambiguousFailures) {
    const recordedDelays: number[] = [];
    const attemptedKeys: string[] = [];
    const pool = new ApiKeyPoolManager({
      provider: 'OpenAI',
      initialKeys: [
        makeKey('oa_1', 'OpenAI', '2026-01-01T00:00:00Z'),
        makeKey('oa_2', 'OpenAI', '2026-01-02T00:00:00Z'),
      ],
      sleep: async (ms) => { recordedDelays.push(ms); },
    });

    await assert.rejects(
      pool.executeRequest(async ({ key }) => {
        attemptedKeys.push(key.keyName);
        throw new AiClientError({
          code: failure.code,
          statusCode: failure.status,
          httpStatus: failure.status,
          provider: 'OpenAI',
          retryable: true,
          message: failure.message,
        });
      }),
      (err: unknown) => err instanceof AiClientError && err.statusCode === failure.status
    );

    assert.deepEqual(attemptedKeys, ['Key 1'], failure.message);
    assert.deepEqual(recordedDelays, [], failure.message);
  }
});

test('ApiKeyPoolManager retries an explicitly proven pre-dispatch failure within the bounded retry budget', async () => {
  const delays: number[] = [];
  let calls = 0;
  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [makeKey('oa_preflight', 'OpenAI')],
    sleep: async (ms) => { delays.push(ms); },
  });

  const result = await pool.executeRequest(async () => {
    calls += 1;
    if (calls === 1) {
      const err = new AiClientError({
        code: 'NETWORK_ERROR',
        statusCode: 503,
        provider: 'OpenAI',
        retryable: true,
        message: 'Connection rejected before request dispatch',
      });
      Object.assign(err, { requestDispatched: false });
      throw err;
    }
    return { text: 'safe-retry-success' };
  });

  assert.equal(calls, 2);
  assert.deepEqual(delays, [1000]);
  assert.equal(result.text, 'safe-retry-success');
});

test('Pass aborts active attempt, skips active key circularly, and rejects late chunks/results from passed attempt', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'Gemini',
    initialKeys: [
      makeKey('gem_1', 'Gemini', '2026-01-01T00:00:00Z'),
      makeKey('gem_2', 'Gemini', '2026-01-02T00:00:00Z'),
    ],
  });

  const receivedChunks: string[] = [];
  let key1SignalAborted = false;
  let lateChunkAccepted = false;

  const res = await pool.executeRequest(
    async ({ key, signal, onChunkSafe }) => {
      if (key.keyId === 'gem_1') {
        onChunkSafe('stale-chunk-before-pass ');
        assert.equal(pool.passActiveAttempt(), true);
        key1SignalAborted = signal.aborted;
        // Late chunk emitted after Pass MUST be ignored by onChunkSafe
        onChunkSafe('LATE_STALE_CHUNK_MUST_DROP');
        lateChunkAccepted = receivedChunks.includes('LATE_STALE_CHUNK_MUST_DROP');
        // Simulate attempt ignoring AbortSignal and returning a late resolved value anyway
        return { text: 'LATE_RESULT_FROM_PASSED_ATTEMPT' };
      }
      onChunkSafe('fresh-chunk-key2');
      return { text: 'fresh-result-key2' };
    },
    {
      onChunk: (delta) => receivedChunks.push(delta),
    }
  );

  assert.equal(key1SignalAborted, true);
  assert.equal(lateChunkAccepted, false);
  assert.equal(receivedChunks.includes('LATE_STALE_CHUNK_MUST_DROP'), false);
  assert.equal(receivedChunks.includes('fresh-chunk-key2'), true);
  assert.equal(res.text, 'fresh-result-key2');
  assert.equal(res.keyName, 'Key 2');
  assert.equal(pool.isKeySkippedForSession('gem_1'), true);
});

test('Response-start timeout is terminal and never dispatches a second key request', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [
      makeKey('oa_1', 'OpenAI', '2026-01-01T00:00:00Z'),
      makeKey('oa_2', 'OpenAI', '2026-01-02T00:00:00Z'),
    ],
    responseStartTimeoutMs: 25,
    overallTimeoutMs: 100,
  });

  const attemptedKeys: string[] = [];
  await assert.rejects(
    pool.executeRequest(async ({ key }) => {
      attemptedKeys.push(key.keyName);
      throw new AiClientError({
        code: 'REQUEST_TIMEOUT',
        statusCode: 504,
        httpStatus: 504,
        provider: 'OpenAI',
        retryable: true,
        timedOutPhase: 'response_start',
        message: 'Request was dispatched but no response started',
      });
    }),
    (err: unknown) => err instanceof AiClientError && err.code === 'REQUEST_TIMEOUT'
  );
  assert.deepEqual(attemptedKeys, ['Key 1']);

  // Verify attempt-level signal abort fence prevents accepting late result even without thrown error
  const passPool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [makeKey('oa_only', 'OpenAI')],
    publishToGlobalStore: true,
  });
  const abortController = new AbortController();
  const promise = passPool.executeRequest(
    async ({ signal }) => {
      // Trigger cancel and still try to return late response
      abortController.abort();
      assert.equal(signal.aborted, true);
      return { text: 'LATE_CANCELLED_RESULT' };
    },
    { signal: abortController.signal }
  );
  await assert.rejects(
    promise,
    (err: unknown) => err instanceof AiClientError && err.code === 'REQUEST_ABORTED'
  );
});

test('Cancel stops queued requests immediately while preserving prior completed results; Resume retries only unfinished chunk', async () => {
  clearActiveAiSelection(null);

  // Create approved blueprint + 2-chunk chapter
  let project = createEmptyProject('PROJ_RESUME_01', 'Resume Checkpoint Story');
  project.story_input.raw_idea = 'မိုးည ရန်ကုန် စုံထောက်ဝတ္ထု';
  const bp = buildBlueprintFromProjectFields(project);
  (bp.main_story_info as unknown as Record<string, unknown>).art_visual_style = "Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.";
  bp.main_story_info.title = 'Resume Checkpoint Story';
  bp.main_story_info.premise = 'A detective uncovers a hidden brass key during a monsoon night.';
  bp.plot_architecture.central_conflict = 'Past secrets collide with a modern disappearance.';
  bp.ending_architecture.planned_ending = 'The hidden letter reveals the true heir.';
  bp.character_architecture = [
    {
      character_id: 'CHAR_001',
      name: 'Ko Thet Naing',
      role: 'protagonist',
      age: '34',
      personality: 'Observant, patient',
      appearance: 'Trench coat',
      background: 'Former investigator',
      motivation_goal: 'Uncover the truth',
      internal_conflict: 'Doubts his past loyalties',
      character_arc: 'Learns to trust allies',
      relationships: [],
      visual_identity_notes: 'Always wears a dark raincoat',
    },
  ];
  bp.chapter_outlines = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'မိုးရေထဲက ခြေရာ',
      objective: 'Introduce hero and secret letter across two chunks',
      key_turning_point: 'Discovery',
      estimated_parts_count: 2,
      planned_parts: [
        { part_number: 1, title: 'Chunk 1', narrative_objective: 'Opening', expected_characters: [], location_id: null },
        { part_number: 2, title: 'Chunk 2', narrative_objective: 'Reveal', expected_characters: [], location_id: null },
      ],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];
  project.story_blueprint = bp;
  project.chapter_outline = structuredClone(bp.chapter_outlines);
  project = approveStoryBlueprintTransaction(project);

  const initialChunks: ChapterChunkState[] = [
    {
      chunk_index: 1,
      total_chunks: 2,
      title: 'Chunk 1',
      narrative_focus: 'Opening rain',
      estimated_tokens: 300,
      output_tokens: 180,
      status: 'completed',
      prose_text: 'မိုးသက်လေပြင်းထဲတွင် ကိုသက်နိုင်သည် ခြံဝင်းဟောင်းထဲသို့ တိတ်တဆိတ် ဝင်ရောက်လာခဲ့သည်။ '.repeat(3),
      summary: 'Enters old compound',
      ending_state: 'Stands by wooden door',
      error_message: null,
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      chunk_index: 2,
      total_chunks: 2,
      title: 'Chunk 2',
      narrative_focus: 'Finds brass key',
      estimated_tokens: 300,
      output_tokens: 0,
      status: 'pending',
      prose_text: '',
      summary: '',
      ending_state: '',
      error_message: null,
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];
  project.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'မိုးရေထဲက ခြေရာ',
      objective: 'Introduce hero and secret letter across two chunks',
      status: 'in_progress',
      approval_status: 'not_required',
      chapter_lifecycle_status: 'GENERATING',
      chunks: initialChunks,
      parts: [],
      chapter_summary: '',
      chapter_ending: '',
      approved_version_id: null,
      approved_at: null,
    },
  ];

  // 1. Cancel during unfinished chunk 2 preserves Chunk 1 & marks CANCELLED without approving draft
  const cancelController = new AbortController();
  const cancelledResult = await runSingleChapterPipeline(project, {
    chapterId: 'CH_001',
    resumeFromCheckpoint: true,
    aiGenerators: {
      generateSingleChapterStreamed: async (_proj, _chId, _mode, opts) => {
        // Verify completed chunk 1 is NOT re-run
        assert.equal(opts?.existingChunks?.[0].status, 'completed');
        assert.equal(opts?.existingChunks?.[1].status, 'pending');
        cancelController.abort();
        throw new AiClientError({
          code: 'REQUEST_ABORTED',
          statusCode: 499,
          provider: 'OpenAI',
          message: 'User cancelled',
        });
      },
    },
  });

  assert.equal(cancelledResult.cancelled, true);
  assert.equal(cancelledResult.completed, false);
  const cancelledCh = cancelledResult.project.chapters.find((c) => c.chapter_id === 'CH_001')!;
  assert.equal(cancelledCh.chapter_lifecycle_status, 'CANCELLED');
  assert.equal(cancelledCh.approval_status, 'not_required');
  assert.equal(cancelledCh.parts.length, 0);
  assert.equal(cancelledCh.chunks?.[0].status, 'completed');
  assert.ok((cancelledCh.chunks?.[0].prose_text.length ?? 0) > 100);

  // 2. Resume after cancellation runs ONLY unfinished chunk 2 and completes draft as unapproved pending review
  const executedChunkIndices: number[] = [];
  const resumedResult = await runSingleChapterPipeline(cancelledResult.project, {
    chapterId: 'CH_001',
    resumeFromCheckpoint: true,
    aiGenerators: {
      generateSingleChapterStreamed: async (_proj, chapterId, _mode, opts) => {
        const chunks = structuredClone(opts?.existingChunks ?? []);
        for (const ck of chunks) {
          if (ck.status === 'completed' && ck.prose_text.trim().length > 0) {
            continue;
          }
          executedChunkIndices.push(ck.chunk_index);
          ck.status = 'completed';
          ck.output_tokens = 190;
          ck.prose_text = 'သစ်သားတံခါးကို တွန်းဖွင့်လိုက်ရာ ကြေးသော့ဟောင်းတစ်ချောင်းကို တွေ့ရှိလိုက်သည်။ '.repeat(3);
          ck.summary = 'Discovers brass key';
          ck.ending_state = 'Holds the brass key under lantern light';
        }
        return {
          chapter_id: chapterId,
          title: 'မိုးရေထဲက ခြေရာ',
          novel_text: chunks.map((c) => c.prose_text).join('\n\n'),
          chapter_summary: chunks.map((c) => c.summary).join(' '),
          chapter_ending: chunks[chunks.length - 1].ending_state,
          continuity_report: { status: 'passed', checked_at: '2026-01-01T00:00:00Z', issues: [] },
          quality_report: {
            score: 88,
            status: 'evaluated',
            overall_result: 'PASS',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            new_facts: [],
            character_changes: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          chunks,
          source: 'chunked_generated',
        };
      },
    },
  });

  assert.equal(resumedResult.completed, true);
  assert.deepEqual(executedChunkIndices, [2]);
  const draftCh = resumedResult.project.chapters.find((c) => c.chapter_id === 'CH_001')!;
  // Completed stream draft remains UNAPPROVED pending manual review
  assert.equal(draftCh.approval_status, 'pending_user_approval');
  assert.equal(draftCh.chapter_lifecycle_status, 'REVIEW_REQUIRED');
  assert.equal(draftCh.parts[0].approval_status, 'pending_user_approval');
});

test('createStudioPoolManager binds keys from same provider and passActiveWorkflowAttempt works with published pool', async () => {
  const pool = createStudioPoolManager({
    keyId: 'k_oa_1',
    ownerUid: 'u1',
    providerId: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    poolKeys: [
      makeKey('k_oa_1', 'OpenAI', '2026-01-01T00:00:00Z'),
      makeKey('k_oa_2', 'OpenAI', '2026-01-02T00:00:00Z'),
      makeKey('k_gem_ignore', 'Gemini', '2026-01-01T00:00:00Z'),
    ],
    publishToGlobalStore: true,
  });

  assert.equal(pool.getKeys().length, 2);
  const res = await pool.executeRequest(async ({ key }) => {
    if (key.keyId === 'k_oa_1') {
      assert.equal(passActiveWorkflowAttempt(), true);
      return { text: 'should-discard' };
    }
    return { text: `served-by-${key.keyId}` };
  });
  assert.equal(res.text, 'served-by-k_oa_2');
  assert.equal(getActiveAiSelection('u1'), null);
  void requireStudioByokContext;
});


test('failed or ownerless key metadata is excluded from the eligible pool', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [
      { ...makeKey('oa_failed'), connectionStatus: 'failed' },
      makeKey('oa_valid'),
    ],
  });

  const result = await pool.executeRequest(async ({ key }) => ({ text: key.keyId }));
  assert.equal(result.keyId, 'oa_valid');

  const noEligibleKeys = new ApiKeyPoolManager({
    provider: 'OpenAI',
    initialKeys: [{ ...makeKey('oa_invalid'), connectionStatus: 'failed' }],
  });
  await assert.rejects(
    noEligibleKeys.executeRequest(async () => ({ text: 'must-not-run' })),
    (err: unknown) => err instanceof AiClientError && err.code === 'MISSING_API_KEY'
  );
});

test('separate pool managers cannot concurrently dispatch with the same owner key lease', async () => {
  const sharedKey = makeKey('oa_shared');
  const firstPool = new ApiKeyPoolManager({ provider: 'OpenAI', initialKeys: [sharedKey] });
  const secondPool = new ApiKeyPoolManager({ provider: 'OpenAI', initialKeys: [sharedKey] });

  let releaseFirst!: () => void;
  let markFirstStarted!: () => void;
  const firstStarted = new Promise<void>((resolve) => { markFirstStarted = resolve; });
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let secondStarted = false;

  const firstRequest = firstPool.executeRequest(async () => {
    markFirstStarted();
    await firstGate;
    return { text: 'first-complete' };
  });
  await firstStarted;

  const secondRequest = secondPool.executeRequest(async () => {
    secondStarted = true;
    return { text: 'second-complete' };
  });

  await new Promise((resolve) => setTimeout(resolve, 25));
  assert.equal(secondStarted, false, 'second pool must wait while the first lease is active');

  releaseFirst();
  const [firstResult, secondResult] = await Promise.all([firstRequest, secondRequest]);
  assert.equal(firstResult.text, 'first-complete');
  assert.equal(secondResult.text, 'second-complete');
  assert.equal(secondStarted, true);
});

test('key removal during an active attempt does not revoke its lease and affects the next selection', async () => {
  const pool = new ApiKeyPoolManager({
    provider: 'Gemini',
    initialKeys: [makeKey('gem_active', 'Gemini'), makeKey('gem_next', 'Gemini', '2026-01-02T00:00:00Z')],
  });

  let releaseActive!: () => void;
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  const activeGate = new Promise<void>((resolve) => { releaseActive = resolve; });

  const activeRequest = pool.executeRequest(async ({ key }) => {
    markStarted();
    await activeGate;
    return { text: key.keyId };
  });
  await started;
  pool.updateKeys([makeKey('gem_next', 'Gemini', '2026-01-02T00:00:00Z')]);
  releaseActive();

  const activeResult = await activeRequest;
  assert.equal(activeResult.keyId, 'gem_active');
  const nextResult = await pool.executeRequest(async ({ key }) => ({ text: key.keyId }));
  assert.equal(nextResult.keyId, 'gem_next');
});


test('opt-in singleAttempt fails fast on 401/403/429 without rotation or recovery polling', async () => {
  for (const failure of [
    new AiClientError({ code: 'UNAUTHORIZED', statusCode: 401, httpStatus: 401, provider: 'OpenAI', message: 'unauthorized' }),
    new AiClientError({ code: 'KEY_FORBIDDEN', statusCode: 403, httpStatus: 403, provider: 'OpenAI', message: 'forbidden' }),
    new AiClientError({ code: 'PROVIDER_RATE_LIMITED', statusCode: 429, httpStatus: 429, provider: 'OpenAI', retryAfterMs: 30_000, retryResetKnown: true, retryable: true, message: 'rate limited' }),
  ]) {
    const attempts: string[] = [];
    const sleeps: number[] = [];
    const pool = new ApiKeyPoolManager({ provider: 'OpenAI', initialKeys: [makeKey('ff_1'), makeKey('ff_2', 'OpenAI', '2026-01-02T00:00:00Z')], singleAttempt: true, sleep: async (ms) => { sleeps.push(ms); } });
    await assert.rejects(pool.executeRequest(async ({ key }) => { attempts.push(key.keyId); throw failure; }));
    assert.deepEqual(attempts, ['ff_1']);
    assert.deepEqual(sleeps, []);
  }
});

test('opt-in failFast skips pre-dispatch retry while default retry policy remains available', async () => {
  const failure = Object.assign(new AiClientError({ code: 'NETWORK_ERROR', statusCode: 503, provider: 'OpenAI', retryable: true, message: 'not dispatched' }), { requestDispatched: false });
  const attempts: string[] = [];
  const sleeps: number[] = [];
  const pool = new ApiKeyPoolManager({ provider: 'OpenAI', initialKeys: [makeKey('ff_pre_1'), makeKey('ff_pre_2', 'OpenAI', '2026-01-02T00:00:00Z')], failFast: true, sleep: async (ms) => { sleeps.push(ms); } });
  await assert.rejects(pool.executeRequest(async ({ key }) => { attempts.push(key.keyId); throw failure; }));
  assert.deepEqual(attempts, ['ff_pre_1']);
  assert.deepEqual(sleeps, []);
});
