import { createCompleteSampleStudioProject } from './studioSampleProject';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AiClientError } from './ai/errors';
import { createEmptyMemoryUpdateProposal } from './chapterGenerationEngine';
import { clearMockTestData, loadMockLogsState } from './mockModeStore';
import {
  clearProductionLogsState,
  loadProductionLogsState,
} from './productionResultsStore';
import {
  createWebStreamLogSession,
  recordChapterValidationTestingLogs,
  recordPartValidationTestingLogs,
  recordProcess02ValidationTestingLogs,
  runTrackedWebAiStep,
  sanitizeStreamPreview,
} from './productionWebLogger';
import { createCompleteSampleStudioProject, createEmptyProject } from './studioEngine';
import type { ChapterChunkState } from './types';

function makeChunkState(
  chunk_index: number,
  total_chunks: number,
  status: ChapterChunkState['status']
): ChapterChunkState {
  return {
    chunk_index,
    total_chunks,
    title: `Chunk ${chunk_index}`,
    narrative_focus: 'Opening beat',
    status,
    prose_text: status === 'completed' ? '...' : '',
    summary: '',
    ending_state: '',
    estimated_tokens: 400,
    output_tokens: status === 'completed' ? 350 : null,
    error_message: null,
    updated_at: new Date().toISOString(),
  };
}

test('sanitizeStreamPreview extracts clean Burmese prose from JSON novel_text wrapper and truncates long text', () => {
  const jsonPartial =
    '{\n  "title": "Chapter 1",\n  "novel_text": "မုန်တိုင်းထန်နေသော ညဉ့်နက်သန်းခေါင်ယံတွင်\\nလှေငယ်လေးတစ်စင်း\\n"';
  assert.equal(
    sanitizeStreamPreview(jsonPartial),
    'မုန်တိုင်းထန်နေသော ညဉ့်နက်သန်းခေါင်ယံတွင် လှေငယ်လေးတစ်စင်း'
  );

  const rawLong = 'A'.repeat(250);
  const clipped = sanitizeStreamPreview(rawLong, 50);
  assert.equal(clipped.length, 50);
  assert.ok(clipped.startsWith('…'));
});

test('runTrackedWebAiStep records RUNNING -> PASS/FAIL/CANCELLED into production store only', async () => {
  clearProductionLogsState();
  clearMockTestData();

  const byok = {
    keyId: 'key_01',
    keyName: 'Key 1',
    providerId: 'Gemini' as const,
    modelId: 'gemini-2.5-flash',
  };

  const result = await runTrackedWebAiStep(
    {
      operation: 'Generate Story Outline (AI)',
      stage: 'OUTLINE_GENERATION',
      processScope: 'process_01',
      byok,
      trackStream: true,
      summarizeSuccess: (val: string) => ({
        summary: `Generated ${val}`,
        tokens: 420,
      }),
    },
    async () => '4 chapters'
  );

  assert.equal(result, '4 chapters');
  let prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].status, 'PASS');
  assert.equal(prod.apiProcessResults[0].keyName, 'Key 1');
  assert.equal(prod.apiProcessResults[0].tokens, 420);
  assert.equal(prod.apiProcessResults[0].summary, 'Generated 4 chapters');

  assert.equal(prod.streamingResults.length, 1);
  assert.equal(prod.streamingResults[0].status, 'COMPLETED');
  assert.equal(prod.streamingResults[0].progressPercent, 100);
  assert.equal(loadMockLogsState().apiProcessResults.length, 0);

  await assert.rejects(
    runTrackedWebAiStep(
      {
        operation: 'Build Blueprint',
        stage: 'BLUEPRINT_GENERATION',
        processScope: 'process_01',
        byok,
        trackStream: true,
      },
      async () => {
        throw new Error('Provider returned 503');
      }
    ),
    /Provider returned 503/
  );

  prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults[0].status, 'FAIL');
  assert.match(prod.apiProcessResults[0].summary, /503/);
  assert.equal(prod.streamingResults[0].status, 'FAILED');

  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    runTrackedWebAiStep(
      {
        operation: 'Cancel Test',
        stage: 'IDEA_GEN',
        processScope: 'process_01',
        byok,
        signal: controller.signal,
        trackStream: true,
      },
      async () => {
        throw new AiClientError({
          code: 'REQUEST_ABORTED',
          statusCode: 499,
          message: 'Cancelled',
          provider: 'Gemini',
        });
      }
    )
  );

  prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults[0].status, 'CANCELLED');
  assert.equal(prod.streamingResults[0].status, 'CANCELLED');
});

test('createWebStreamLogSession tracks live stream, key rotations, retries, and idempotent completion', () => {
  clearProductionLogsState();
  clearMockTestData();

  const session = createWebStreamLogSession({
    sessionKey: 'CH_001_TEST',
    operation: 'Generate Chapter 1 (Streamed)',
    stage: 'CHAPTER_GENERATION',
    processScope: 'process_01',
    byok: {
      keyId: 'k1',
      keyName: 'Key 1',
      providerId: 'Gemini',
      modelId: 'gemini-4-hydrogen',
    },
    initialTotalChunks: 3,
  });

  // Immediately visible while connecting
  let prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].status, 'RUNNING');
  assert.equal(prod.streamingResults.length, 1);
  assert.equal(prod.streamingResults[0].status, 'STREAMING');

  // Key 1 gets 429 BLOCKED, rotates to Key 5 PASS
  session.onApiAttempt({
    id: 'ATT_1',
    attemptId: 1,
    keyId: 'k1',
    keyName: 'Key 1',
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    status: 'BLOCKED',
    stage: 'CHAPTER_GENERATION',
    durationMs: 310,
    summary: 'Key 1 hit 429 cooldown; rotating to next key.',
  });

  session.onApiAttempt({
    id: 'ATT_2',
    attemptId: 2,
    keyId: 'k5',
    keyName: 'Key 5',
    provider: 'Gemini',
    modelId: 'gemini-4-hydrogen',
    status: 'PASS',
    stage: 'CHAPTER_GENERATION',
    durationMs: 1420,
    tokens: 910,
    summary: 'Key 5 completed generation.',
  });

  session.onAiChunk({
    preview: '"novel_text": "မိုးစက်များ တဖွဲဖွဲ ကျဆင်းလာသည်။"',
    accumulatedLength: 120,
  });

  prod = loadProductionLogsState();
  assert.equal(prod.streamingResults[0].status, 'STREAMING');
  assert.match(prod.streamingResults[0].previewSnippet, /မိုးစက်များ/);
  assert.ok(prod.streamingResults[0].progressPercent >= 12);

  session.onRetryWait({
    chunkIndex: 2,
    retryAfterMs: 3000,
    message: 'Cooling down 3s before chunk 2...',
  });
  prod = loadProductionLogsState();
  const rootRunning = prod.apiProcessResults.find((r) => r.id === session.rootApiId);
  assert.equal(rootRunning?.status, 'BLOCKED');

  session.onChapterChunkProgress({
    chunkIndex: 2,
    totalChunks: 3,
    accumulatedText: 'မိုးစက်များ တဖွဲဖွဲ ကျဆင်းလာသည်။ လမ်းမထက်တွင် တိတ်ဆိတ်နေ၏။',
    chunks: [
      makeChunkState(1, 3, 'completed'),
      makeChunkState(2, 3, 'completed'),
      makeChunkState(3, 3, 'generating'),
    ],
  });

  session.complete({
    summary: 'Chapter 1 generated cleanly.',
    previewSnippet: 'နောက်ဆုံးစာပိုဒ် အနှစ်ချုပ်',
    tokens: 2400,
  });
  // Idempotent guard: second fail/complete call must be ignored
  session.fail('Should be ignored after completion');

  assert.equal(session.isFinalized(), true);
  prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  const rootFinal = prod.apiProcessResults[0];
  assert.equal(rootFinal?.id, session.rootApiId);
  assert.equal(rootFinal?.status, 'PASS');
  assert.equal(rootFinal?.keyName, 'Key 5');
  assert.deepEqual(rootFinal?.keyTrail, ['Key 1', 'Key 5']);
  assert.match(rootFinal?.summary || '', /Key 1 → Key 5/);
  assert.equal(rootFinal?.tokens, 2400);

  assert.equal(prod.streamingResults[0].status, 'COMPLETED');
  assert.equal(prod.streamingResults[0].progressPercent, 100);
  assert.equal(loadMockLogsState().streamingResults.length, 0);
});

test('createWebStreamLogSession handles pauseOrCancel and fail cleanly', () => {
  clearProductionLogsState();

  const pausedSession = createWebStreamLogSession({
    sessionKey: 'P_CANCEL',
    operation: 'Process 01 Stream',
    stage: 'STREAMING',
    processScope: 'process_01',
  });
  pausedSession.pauseOrCancel('paused', 'Paused by user request');
  pausedSession.complete({ summary: 'Ignored after pause' });

  let prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults[0].status, 'CANCELLED');
  assert.equal(prod.streamingResults[0].status, 'CANCELLED');

  clearProductionLogsState();
  const failSession = createWebStreamLogSession({
    sessionKey: 'P_FAIL',
    operation: 'Process 02 Stream',
    stage: 'STREAMING',
    processScope: 'process_02',
  });
  failSession.onStageProgress(
    {
      id: 'EVT_1',
      stage_id: 'converting_novel_into_screenplay',
      stage_number: 1,
      label: 'Screenplay Conversion',
      status: 'completed',
      detail: 'Converted 4 scenes',
      timestamp: new Date().toISOString(),
    },
    45,
    3
  );
  failSession.fail('Upstream gateway timeout');

  prod = loadProductionLogsState();
  assert.equal(prod.apiProcessResults.length, 1);
  assert.equal(prod.apiProcessResults[0].id, failSession.rootApiId);
  assert.equal(prod.apiProcessResults[0].status, 'FAIL');
  assert.equal(prod.streamingResults[0].status, 'FAILED');
  assert.equal(prod.streamingResults[0].errorMessage, 'Upstream gateway timeout');
});

test('createWebStreamLogSession keeps progressPercent monotonically non-decreasing across AI chunks and stage progress events', () => {
  clearProductionLogsState();

  const session = createWebStreamLogSession({
    sessionKey: 'MONO_PCT',
    operation: 'Generate Chapter 2 (Streamed)',
    stage: 'CHAPTER_GENERATION',
    processScope: 'process_01',
    initialTotalChunks: 4,
  });

  for (let i = 0; i < 6; i++) {
    session.onAiChunk({
      preview: `"novel_text": "အပိုင်း ${i + 1} စာသားများ ထုတ်လုပ်နေသည်..."`,
      accumulatedLength: (i + 1) * 80,
    });
  }

  let prod = loadProductionLogsState();
  const afterChunksPct = prod.streamingResults[0].progressPercent;
  assert.ok(afterChunksPct >= 36, `Expected progress >= 36%, got ${afterChunksPct}`);

  // Stage callback reporting a lower percentage must not make progress jump backwards
  session.onStageProgress(
    {
      id: 'EVT_LOWER',
      stage_id: 'generating_novel',
      stage_number: 1,
      label: 'Chapter Generation',
      status: 'processing',
      detail: 'Drafting scene beat',
      timestamp: new Date().toISOString(),
    },
    18,
    4
  );

  prod = loadProductionLogsState();
  assert.equal(prod.streamingResults[0].progressPercent, afterChunksPct);
  assert.equal(prod.streamingResults[0].status, 'STREAMING');

  // Higher stage progress updates cleanly
  session.onStageProgress(
    {
      id: 'EVT_HIGHER',
      stage_id: 'generating_novel',
      stage_number: 3,
      label: 'Chapter Generation',
      status: 'processing',
      detail: 'Finalizing prose',
      timestamp: new Date().toISOString(),
    },
    78,
    4
  );

  prod = loadProductionLogsState();
  assert.equal(prod.streamingResults[0].progressPercent, 78);
});

test('validation testing log helpers record CONT_*, QUAL_*, and P2_T02..P2_T04 automatically', () => {
  clearProductionLogsState();
  clearMockTestData();

  const sample = createCompleteSampleStudioProject();
  const ch = sample.chapters[0];
  ch.versions = [
    {
      version_id: 'VER_TEST_1',
      version_number: 1,
      created_at: new Date().toISOString(),
      source: 'generated',
      revision_reason: null,
      blueprint_version_number: 1,
      status: 'APPROVED',
      title: ch.title,
      compiled_prose: ch.parts[0].novel_text,
      chapter_summary: ch.chapter_summary,
      chapter_ending: ch.chapter_ending,
      word_count: 150,
      char_count: 600,
      continuity_report: {
        status: 'passed',
        checked_at: new Date().toISOString(),
        issues: [],
      },
      quality_report: {
        status: 'evaluated',
        score: 88,
        strengths: ['Strong pacing'],
        weaknesses: [],
        required_corrections: [],
        optional_improvements: [],
        overall_result: 'GOOD',
      },
      memory_update_proposal: createEmptyMemoryUpdateProposal(),
      chunks: [],
    },
  ];

  recordChapterValidationTestingLogs(sample, ch.chapter_id, 'production', 50);
  recordPartValidationTestingLogs(sample, ch.chapter_id, 1, 'production', 30);
  recordProcess02ValidationTestingLogs(sample, 'production', 40);

  const prodTests = loadProductionLogsState().testingResults;
  const codes = new Set(prodTests.map((t) => t.testCode));

  assert.ok(codes.has(`CONT_CH${ch.chapter_number}`));
  assert.ok(codes.has(`QUAL_CH${ch.chapter_number}`));
  assert.ok(codes.has(`CONT_CH${ch.chapter_number}_P1`));
  assert.ok(codes.has(`QUAL_CH${ch.chapter_number}_P1`));
  assert.ok(codes.has('P2_T02'));
  assert.ok(codes.has('P2_T03'));
  assert.ok(codes.has('P2_T04'));
  assert.equal(loadMockLogsState().testingResults.length, 0);

  const empty = createEmptyProject('EMPTY', 'Empty');
  recordChapterValidationTestingLogs(empty, 'NO_SUCH_CH', 'mock', 10);
  assert.equal(loadMockLogsState().testingResults.length, 0);
});

test('sanitizeStreamPreview extracts readable Process 2 JSON fields and Process 2 stage chunks normalize cleanly', () => {
  const p2JsonPartial =
    '[{"scene_title": "မိုးစက်ကြားက ပထမသဲလွန်စ", "first_frame_prompt": "Wide establishing shot of misty Yangon street at dusk, warm tungsten streetlamps';
  assert.equal(
    sanitizeStreamPreview(p2JsonPartial),
    'Wide establishing shot of misty Yangon street at dusk, warm tungsten streetlamps'
  );

  clearProductionLogsState();
  const p2Session = createWebStreamLogSession({
    sessionKey: 'P2_NORM_TEST',
    operation: 'Process 02 · Cinematic Pipeline Stream',
    stage: 'PROCESS_02',
    processScope: 'process_02',
    initialTotalChunks: 10,
  });

  p2Session.onAiChunk({
    preview: '[{"first_frame_prompt": "Golden sunset over Bagan stupas, 35mm lens"',
    accumulatedLength: 90,
  });
  p2Session.onStageProgress(
    {
      id: 'EVT_P2_16',
      stage_id: 'final_output_ready',
      stage_number: 16,
      label: 'Final Output Ready',
      status: 'processing',
      detail: 'Packaging final shot cards',
      timestamp: new Date().toISOString(),
    },
    95,
    10
  );

  const prod = loadProductionLogsState();
  assert.equal(prod.streamingResults[0].chunksReceived, 10);
  assert.equal(prod.streamingResults[0].totalChunks, 10);
  assert.equal(
    prod.streamingResults[0].previewSnippet,
    'Golden sunset over Bagan stupas, 35mm lens'
  );
  assert.equal(prod.streamingResults[0].progressPercent, 95);
});

