import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSelectiveChapterContext,
  classifyApiFailureForRecovery,
  estimateTokensForText,
  evaluateChapterBudget,
  executeWithRetryPolicy,
  normalizeGenerationBudgetSettings,
} from './apiBudgetEngine';
import { AiClientError } from './ai/errors';
import { createEmptyProject } from './studioEngine';

test('estimateTokensForText weights Burmese Unicode script more conservatively than ASCII', () => {
  const asciiTokens = estimateTokensForText('a'.repeat(100));
  const myanmarTokens = estimateTokensForText('က'.repeat(100));
  assert.ok(myanmarTokens > asciiTokens, 'Myanmar script should require more tokens per char than ASCII');
});

test('evaluateChapterBudget triggers automatic chunking when target chapter exceeds single-call budget', () => {
  const settings = normalizeGenerationBudgetSettings({
    target_chapter_length_words: 4000,
    output_token_budget: 6144,
    auto_chunk_long_chapters: true,
  });
  const evalRes = evaluateChapterBudget({
    promptText: 'Chapter outline context',
    provider: 'Gemini',
    settings,
  });
  assert.equal(evalRes.shouldSplitIntoChunks, true);
  assert.ok(evalRes.recommendedChunkCount >= 2);
  assert.ok(evalRes.warnings.length >= 1);
});

test('classifyApiFailureForRecovery respects HTTP 429 Retry-After, retry policy bounds, and non-retryable quota/abort', () => {
  const rateLimitErr = new AiClientError({
    code: 'PROVIDER_RATE_LIMITED',
    statusCode: 429,
    retryable: true,
    retryAfterMs: 4000,
    message: 'Too many requests (429)',
  });

  const stdAttempt0 = classifyApiFailureForRecovery(rateLimitErr, 0, 'standard');
  assert.equal(stdAttempt0.kind, 'rate_limited_retryable');
  assert.equal(stdAttempt0.shouldRetry, true);
  assert.ok(stdAttempt0.retryAfterMs >= 4000 && stdAttempt0.retryAfterMs <= 4500);

  const stdExhausted = classifyApiFailureForRecovery(rateLimitErr, 2, 'standard');
  assert.equal(stdExhausted.shouldRetry, false);

  const noRetry = classifyApiFailureForRecovery(rateLimitErr, 0, 'no_retry');
  assert.equal(noRetry.shouldRetry, false);

  const quotaErr = new AiClientError({
    code: 'INSUFFICIENT_CREDITS',
    statusCode: 402,
    retryable: false,
    message: 'Insufficient quota',
  });
  const quotaDecision = classifyApiFailureForRecovery(quotaErr, 0, 'standard');
  assert.equal(quotaDecision.kind, 'quota_exhausted_halt');
  assert.equal(quotaDecision.shouldRetry, false);
  assert.equal(quotaDecision.preserveLocalState, true);

  const abortErr = new AiClientError({
    code: 'REQUEST_ABORTED',
    statusCode: 499,
    retryable: false,
    message: 'Request aborted by user',
  });
  const abortDecision = classifyApiFailureForRecovery(abortErr, 0, 'standard');
  assert.equal(abortDecision.kind, 'cancelled_user');
  assert.equal(abortDecision.shouldRetry, false);
});

test('ambiguous post-send failures and malformed responses never auto-retry; explicit pre-dispatch failures may retry', async () => {
  const ambiguousErrors = [
    new AiClientError({ code: 'REQUEST_TIMEOUT', statusCode: 504, retryable: true, message: 'post-send timeout' }),
    new AiClientError({ code: 'PROVIDER_UNAVAILABLE', statusCode: 503, httpStatus: 503, retryable: true, message: 'ambiguous 503' }),
    new AiClientError({ code: 'NETWORK_ERROR', statusCode: 503, retryable: true, message: 'socket reset' }),
    new AiClientError({ code: 'INVALID_PROVIDER_RESPONSE', statusCode: 502, retryable: true, message: 'malformed output' }),
  ];

  for (const err of ambiguousErrors) {
    const decision = classifyApiFailureForRecovery(err, 0, 'standard');
    assert.equal(decision.shouldRetry, false, err.code);
  }

  const safePreDispatch = new AiClientError({
    code: 'NETWORK_ERROR',
    statusCode: 503,
    retryable: true,
    message: 'connection rejected before dispatch',
  });
  Object.assign(safePreDispatch, { requestDispatched: false });
  const safeDecision = classifyApiFailureForRecovery(safePreDispatch, 0, 'standard');
  assert.equal(safeDecision.kind, 'transient_retryable');
  assert.equal(safeDecision.shouldRetry, true);
});

test('executeWithRetryPolicy retries bounded transient errors and succeeds without exceeding retry policy', async () => {
  let calls = 0;
  let retryWaits = 0;
  const { result, retryCount } = await executeWithRetryPolicy(
    async () => {
      calls += 1;
      if (calls < 3) {
        throw new AiClientError({
          code: 'PROVIDER_RATE_LIMITED',
          statusCode: 429,
          retryable: true,
          retryAfterMs: 10,
          message: 'HTTP 429',
        });
      }
      return 'OK_PROSE';
    },
    {
      retryPolicy: 'standard',
      sleepImpl: async () => undefined,
      onRetryWait: () => {
        retryWaits += 1;
      },
    }
  );
  assert.equal(result, 'OK_PROSE');
  assert.equal(retryCount, 2);
  assert.equal(retryWaits, 2);
});

test('buildSelectiveChapterContext passes only preceding approved chapter summary and ending without full prior prose', () => {
  const proj = createEmptyProject('CTX_1', 'Selective Context');
  proj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Intro',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'P1',
          narrative_objective: 'Obj',
          version_id: 'V1',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'UNIQUE_FULL_PROSE_SHOULD_NOT_BE_DUMPED '.repeat(30),
          opening_state: 'Open',
          ending_state: 'End',
          part_summary: 'Summary 1',
          estimated_length: '500 chars',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 90,
            status: 'evaluated',
            overall_result: 'Pass',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            character_changes: [],
            new_facts: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          approved_at: '2026-11-28T00:00:00.000Z',
          versions: [],
        },
      ],
      chapter_summary: 'Compact Ch1 approved summary',
      chapter_ending: 'Compact Ch1 ending hook',
      approved_version_id: 'V1',
      approved_at: '2026-11-28T00:00:00.000Z',
    },
  ];
  proj.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Chapter 1',
      objective: 'Intro',
      key_turning_point: 'Turn 1',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'completed',
      approval_status: 'approved',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'Chapter 2',
      objective: 'Conflict',
      key_turning_point: 'Turn 2',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];

  const ctx = buildSelectiveChapterContext(proj, 'CH_002');
  assert.equal(ctx.previousChapterSummary, 'Compact Ch1 approved summary');
  assert.equal(ctx.previousChapterEnding, 'Compact Ch1 ending hook');
  assert.equal(JSON.stringify(ctx).includes('UNIQUE_FULL_PROSE_SHOULD_NOT_BE_DUMPED'), false);
});
