import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearMockTestData,
  createMockProjectInStore,
  getStudioExecutionMode,
  loadMockLogsState,
  loadMockWorkspaceState,
  setStudioExecutionMode,
  buildMockResultsExportPayload,
} from './mockModeStore';
import {
  buildFlowAllShotsExport,
  mockApproveArchitectureStep,
  mockApproveBlueprintStep,
  mockApproveChapterStep,
  mockAssembleFlowPackageLocal,
  mockBuildArchitectureStep,
  mockCompleteNovelActionStep,
  mockConvertChapterToScreenplayStep,
  mockGenerateBlueprintStep,
  mockGenerateIdeasStep,
  mockGeneratePartStreamedStep,
  mockGenerateShotsForSceneStep,
  mockGenerateSingleChapterStreamedStep,
  mockInterpretInputStep,
  mockPartActionStep,
  mockRefineShotStep,
  mockSingleChapterActionStep,
  runMockPipelineExecution,
} from './mockStreamingEngine';
import { runAll25MockEdgeCaseScenarios, runV5MockEdgeCaseScenarios } from './mockTestMatrix';
import { canGeneratePart, createEmptyProject } from './studioEngine';

test('Mock Mode executes complete E2E workflow with zero external network calls', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    fetchCalls += 1;
    throw new Error(`Unexpected external fetch in Mock Mode: ${String(args[0])}`);
  }) as typeof fetch;

  try {
    setStudioExecutionMode('mock');
    clearMockTestData();
    assert.equal(getStudioExecutionMode(), 'mock');

    const { created } = createMockProjectInStore('[MOCK] E2E ကြေးမုံလျှို့ဝှက်ချက်');
    assert.equal(created.project_mode, 'mock');

    // Step 1: Ideas & Input Interpretation
    let proj = await mockGenerateIdeasStep(created, 'မိုးနှောင်းရန်ကုန် စုံထောက်ဝတ္ထု');
    assert.ok(proj.novel_ideas.length >= 1);

    proj = await mockInterpretInputStep(proj, {
      ...proj.story_input,
      target_chapters: 2,
    });
    assert.ok(proj.story_concept.concept_summary.length > 10);

    // Step 2: Architecture
    proj = await mockBuildArchitectureStep(proj, 'Make Chapter 1 & Chapter 2 multi-part suspense');
    assert.ok(proj.story_bible.premise.length > 10);
    assert.ok(proj.characters.length >= 2);
    assert.ok(proj.world.locations.length >= 1);
    assert.ok(proj.chapter_outline.length >= 2);
    assert.equal(proj.workflow.architecture_approved, false);

    proj = mockApproveArchitectureStep(proj, 'all');
    assert.equal(proj.workflow.architecture_approved, true);
    assert.equal(proj.workflow.outline_approved, true);

    // Step 3: Multi-chapter, multi-part streamed generation + manual approval
    const chunkCounts: number[] = [];
    proj = await mockGeneratePartStreamedStep(proj, 'CH_001', 1, 'generate', undefined, {
      speed: 'instant',
      onChunk: (_chunk, _acc, pct) => {
        chunkCounts.push(pct);
      },
    });
    assert.ok(chunkCounts.length >= 2, 'Should stream multiple chunks');
    assert.equal(chunkCounts[chunkCounts.length - 1], 100);

    const ch1Part1 = proj.chapters[0]?.parts[0];
    assert.ok(ch1Part1);
    assert.equal(ch1Part1.approval_status, 'pending_user_approval', 'Must never auto-approve');

    // Locked check: Part 2 cannot generate while Part 1 is pending approval
    const lockedBeforeApprove = canGeneratePart(proj, 'CH_001', 2);
    assert.equal(lockedBeforeApprove.allowed, false);

    // Revise Part 1 (preserves version history)
    proj = await mockGeneratePartStreamedStep(
      proj,
      'CH_001',
      1,
      'revise',
      'Add stronger rainy Yangon sensory detail',
      { speed: 'instant' }
    );
    const ch1Part1Revised = proj.chapters[0]?.parts[0];
    assert.ok(ch1Part1Revised && ch1Part1Revised.version_number >= 2);
    assert.equal(ch1Part1Revised.approval_status, 'pending_user_approval');

    // Approve & Continue -> automatically streams CH_001 Part 2
    proj = await mockPartActionStep(
      proj,
      'CH_001',
      ch1Part1Revised.part_id,
      'APPROVE_AND_CONTINUE',
      undefined,
      { speed: 'instant' }
    );
    const ch1 = proj.chapters.find((c) => c.chapter_id === 'CH_001');
    assert.ok(ch1 && ch1.parts.length >= 2);
    assert.equal(ch1.parts[0].approval_status, 'approved');
    assert.equal(ch1.parts[1].approval_status, 'pending_user_approval');
    assert.notEqual(
      ch1.parts[0].novel_text.trim(),
      ch1.parts[1].novel_text.trim(),
      'Part 1 and Part 2 must produce distinct prose'
    );

    // Approve CH_001 Part 2 + Approve Chapter 1
    proj = await mockPartActionStep(proj, 'CH_001', ch1.parts[1].part_id, 'APPROVE');
    proj = mockApproveChapterStep(proj, 'CH_001');
    assert.equal(
      proj.chapters.find((c) => c.chapter_id === 'CH_001')?.approval_status,
      'approved'
    );

    // Chapter 2 Part 1 & Part 2
    proj = await mockGeneratePartStreamedStep(proj, 'CH_002', 1, 'generate', undefined, {
      speed: 'instant',
    });
    const ch2Part1 = proj.chapters.find((c) => c.chapter_id === 'CH_002')?.parts[0];
    assert.ok(ch2Part1);
    assert.notEqual(
      ch2Part1.novel_text.trim(),
      ch1.parts[0].novel_text.trim(),
      'Chapter 2 Part 1 must differ from Chapter 1 Part 1'
    );
    proj = await mockPartActionStep(proj, 'CH_002', ch2Part1.part_id, 'APPROVE_AND_CONTINUE', undefined, {
      speed: 'instant',
    });
    const ch2 = proj.chapters.find((c) => c.chapter_id === 'CH_002');
    assert.ok(ch2 && ch2.parts.length >= 2);
    assert.notEqual(ch2.parts[0].novel_text.trim(), ch2.parts[1].novel_text.trim());
    proj = await mockPartActionStep(proj, 'CH_002', ch2.parts[1].part_id, 'APPROVE');
    proj = mockApproveChapterStep(proj, 'CH_002');

    // Step 4: Complete Novel Review -> Manual Approval
    proj = mockCompleteNovelActionStep(proj, 'APPROVE', {
      review_notes: 'Verified multi-chapter Burmese novel in Mock Mode',
    });
    assert.equal(proj.complete_novel_review.approval_status, 'approved');
    assert.ok(proj.process_architecture?.process_02_source_snapshot);

    // Step 5: Process 02 -> Screenplay -> Shots -> Refine -> 3-Box & JSON Export
    proj = await mockConvertChapterToScreenplayStep(proj, 'CH_001');
    assert.ok(proj.scenes.length >= 1);
    const firstScene = proj.scenes[0];

    proj = await mockGenerateShotsForSceneStep(proj, firstScene.scene_id);
    assert.ok(proj.shots.length >= 1);
    const firstShot = proj.shots[0];

    // Verify 3-Box prompt integrity (Box 1 Start, Box 2 End, Box 3 Motion)
    assert.ok(firstShot.first_frame_prompt.trim().length > 15);
    assert.ok(firstShot.last_frame_prompt.trim().length > 15);
    assert.ok(firstShot.motion_prompt.trim().length > 15);
    assert.notEqual(
      firstShot.last_frame_prompt.trim(),
      firstShot.motion_prompt.trim(),
      'Box 2 (End Frame) and Box 3 (Motion) must remain distinct'
    );

    proj = await mockRefineShotStep(proj, firstShot.shot_id, 'Emphasize warm rain reflections on cobblestones');
    const refinedShot = proj.shots.find((s) => s.shot_id === firstShot.shot_id);
    assert.ok(refinedShot?.motion_prompt.length);

    const flowPkg = mockAssembleFlowPackageLocal(proj, 'CH_001');
    assert.ok(flowPkg.shotCount >= 1);
    const rawJsonExport = buildFlowAllShotsExport(proj, 'json', 'CH_001').content;
    const parsedExport = JSON.parse(rawJsonExport) as {
      shots?: Array<{
        first_frame_prompt?: string;
        last_frame_prompt?: string;
        motion_prompt?: string;
      }>;
    };
    assert.ok(Array.isArray(parsedExport.shots) && parsedExport.shots.length >= 1);
    assert.ok(parsedExport.shots[0].first_frame_prompt);
    assert.ok(parsedExport.shots[0].last_frame_prompt);
    assert.ok(parsedExport.shots[0].motion_prompt);

    assert.equal(fetchCalls, 0, 'Mock Mode E2E must make ZERO fetch calls');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Mock Process 01 Blueprint, Single-Chapter Generation & Independent Process 02 run locally with manual approval gates', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('Unexpected fetch during mock pipeline execution');
  }) as typeof fetch;

  try {
    setStudioExecutionMode('mock');
    clearMockTestData();
    const { created } = createMockProjectInStore('[MOCK] Pipeline E2E');

    const p1Res = await runMockPipelineExecution(created, 'process_01', {
      speed: 'instant',
      storyInput: created.story_input,
    });
    assert.equal(p1Res.blockedReason, null);
    assert.equal(p1Res.awaitingBlueprintApproval, true);
    assert.ok(p1Res.project.story_blueprint);
    assert.ok(p1Res.project.chapter_outline.length >= 2);
    assert.ok(
      p1Res.project.chapters.every((c) => c.parts.length === 0),
      'Zero prose must exist before Blueprint approval'
    );

    const bpApproved = mockApproveBlueprintStep(p1Res.project, 'Manual V5 Blueprint approval');
    const ch1Res = await runMockPipelineExecution(bpApproved, 'single_chapter', {
      speed: 'instant',
      chapterId: 'CH_001',
    });
    assert.equal(ch1Res.blockedReason, null);
    assert.equal(ch1Res.awaitingUserApproval, true);
    assert.equal(ch1Res.project.complete_novel_review.approval_status, 'not_required');

    const ch1Approved = mockSingleChapterActionStep(ch1Res.project, 'CH_001', 'APPROVE');

    // Independent Process 02 runs immediately on Chapter 1 without requiring Final Novel Approval
    const p2Res = await runMockPipelineExecution(ch1Approved, 'process_02', {
      speed: 'instant',
      chapterId: 'CH_001',
    });
    assert.equal(p2Res.blockedReason, null);
    const ch1ScenesBeforeCh2 = p2Res.project.scenes.filter((s) => s.source_chapter_id === 'CH_001');
    const ch1SceneIds = new Set(ch1ScenesBeforeCh2.map((s) => s.scene_id));
    const ch1ShotsBeforeCh2 = p2Res.project.shots.filter((sh) => ch1SceneIds.has(sh.scene_id));
    assert.ok(ch1ScenesBeforeCh2.length >= 1);
    assert.ok(ch1ShotsBeforeCh2.length >= 1);

    // Chapter 1 JSON Export works independently prior to Chapter 2 or Complete Novel Approval
    const ch1JsonExport = buildFlowAllShotsExport(p2Res.project, 'json', 'CH_001').content;
    const ch1Parsed = JSON.parse(ch1JsonExport) as { shots?: Array<{ first_frame_prompt?: string; last_frame_prompt?: string; motion_prompt?: string }> };
    assert.ok(Array.isArray(ch1Parsed.shots) && ch1Parsed.shots.length >= 1);
    assert.ok(ch1Parsed.shots[0].first_frame_prompt && ch1Parsed.shots[0].last_frame_prompt && ch1Parsed.shots[0].motion_prompt);

    // Generate & Approve Chapter 2 -> Process 02 Chapter 2 -> verify Chapter 1 prose/scenes/shots untouched!
    const ch2Res = await runMockPipelineExecution(p2Res.project, 'single_chapter', {
      speed: 'instant',
      chapterId: 'CH_002',
    });
    assert.equal(ch2Res.blockedReason, null);
    assert.equal(ch2Res.awaitingUserApproval, true);
    const ch2Approved = mockSingleChapterActionStep(ch2Res.project, 'CH_002', 'APPROVE');
    const memVersionAfterCh2 = ch2Approved.story_memory.memory_version;

    const p2Ch2Res = await runMockPipelineExecution(ch2Approved, 'process_02', {
      speed: 'instant',
      chapterId: 'CH_002',
    });
    assert.equal(p2Ch2Res.blockedReason, null);
    const ch1ScenesAfterCh2 = p2Ch2Res.project.scenes.filter((s) => s.source_chapter_id === 'CH_001');
    const ch1ShotsAfterCh2 = p2Ch2Res.project.shots.filter((sh) => ch1SceneIds.has(sh.scene_id));
    assert.equal(ch1ScenesAfterCh2.length, ch1ScenesBeforeCh2.length, 'Chapter 1 scenes must stay untouched');
    assert.equal(ch1ShotsAfterCh2.length, ch1ShotsBeforeCh2.length, 'Chapter 1 shots must stay untouched');
    assert.equal(
      p2Ch2Res.project.chapters.find((c) => c.chapter_id === 'CH_001')?.parts[0]?.novel_text,
      ch1Approved.chapters.find((c) => c.chapter_id === 'CH_001')?.parts[0]?.novel_text,
      'Chapter 1 prose must stay unchanged after Chapter 2 Process 02'
    );
    assert.ok(p2Ch2Res.project.scenes.some((s) => s.source_chapter_id === 'CH_002'), 'Chapter 2 scenes created');

    // Cancellation during single-chapter draft must NOT auto-approve or commit memory
    const abortController = new AbortController();
    abortController.abort();
    let cancelledPartial: typeof p2Ch2Res.project | null = null;
    try {
      await mockGenerateSingleChapterStreamedStep(p2Ch2Res.project, 'CH_002', 'revise', {
        speed: 'instant',
        signal: abortController.signal,
        userInstruction: 'Cancelled revision',
      });
    } catch (err) {
      cancelledPartial = (err as { partialProject?: typeof p2Ch2Res.project }).partialProject ?? null;
    }
    assert.ok(cancelledPartial, 'Cancelled generation must preserve partial/interrupted state');
    assert.equal(
      cancelledPartial.story_memory.memory_version,
      memVersionAfterCh2,
      'Cancelled revision must NOT commit Continuity Memory'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('25-Scenario Mock Edge-Case Matrix passes 25/25 and populates structured result cards', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('Unexpected fetch during 25-scenario mock matrix');
  }) as typeof fetch;

  try {
    setStudioExecutionMode('mock');
    const summary = await runAll25MockEdgeCaseScenarios();
    assert.equal(summary.total, 25);
    assert.equal(
      summary.failed,
      0,
      `Failed scenarios: ${summary.results
        .filter((r) => !r.passed)
        .map((r) => `${r.code}: ${r.detail}`)
        .join('; ')}`
    );
    assert.equal(summary.passed, 25);

    const logs = loadMockLogsState();
    assert.ok(logs.apiProcessResults.length >= 24);
    assert.ok(logs.streamingResults.length >= 1);

    const exportPayload = buildMockResultsExportPayload();
    assert.equal(exportPayload.studio_mode, 'mock');
    assert.ok(exportPayload.api_process_results_count >= 24);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('V5 Mock Edge-Case Scenarios pass 5/5 offline (Blueprint Lock, Chunk Retry, 429/Quota, Independent P2, Stale Assembly)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('Unexpected fetch during V5 mock matrix');
  }) as typeof fetch;

  try {
    setStudioExecutionMode('mock');
    const summary = await runV5MockEdgeCaseScenarios();
    assert.equal(summary.total, 5);
    assert.equal(
      summary.failed,
      0,
      `Failed V5 scenarios: ${summary.results
        .filter((r) => !r.passed)
        .map((r) => `${r.code}: ${r.detail}`)
        .join('; ')}`
    );
    assert.equal(summary.passed, 5);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Production vs Mock data isolation and Clear Mock Data isolation', () => {
  const prodProj = createEmptyProject('PROD_001', 'Production Story');
  assert.equal(prodProj.project_mode, 'production');

  setStudioExecutionMode('mock');
  createMockProjectInStore('[MOCK] Temporary Test Project');
  const cleared = clearMockTestData();
  assert.equal(cleared.projects.length, 1);
  assert.equal(cleared.projects[0].project.project_id, 'MOCK_PROJ_001');
  assert.equal(loadMockWorkspaceState().projects[0].project_mode, 'mock');

  setStudioExecutionMode('production');
  assert.equal(getStudioExecutionMode(), 'production');
  assert.equal(prodProj.project_mode, 'production');
});
