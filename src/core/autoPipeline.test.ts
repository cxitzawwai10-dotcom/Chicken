import { createCompleteSampleStudioProject } from './studioSampleProject';
import test from 'node:test';
import assert from 'node:assert/strict';
import { NOTIFICATION_STAGES, PROCESS_01_STAGES, PROCESS_02_STAGES, cancelProcessRunInProject, formatShotBox1FirstFrame, formatShotBox2LastFrame, formatShotBox3CompleteCinematic, formatShotThreeBoxes, pauseProcessRunInProject, runCinematicProductionPipeline, runNovelCreationPipeline, runSingleChapterPipeline, validateShotForAutomation, } from './autoPipeline';
import { approveStoryBlueprintTransaction } from './blueprintEngine';
import { resolveScreenplaySceneContext } from './canonContext';
import { approveSingleChapterTransaction } from './chapterGenerationEngine';
import { runV5BlueprintAndChaptersSequentially } from './testHelpers';
import {
  applyCompleteNovelEditsTransaction, areAllChaptersApproved, approveCompleteNovelTransaction, createEmptyProject, normalizeProject, rejectCompleteNovelTransaction } from './studioEngine';
import {
  getProcessExecutionState,
  importStandaloneApprovedNovelIntoProject,
  isFinalOutputAvailable,
  validateApprovedNovelSnapshotForProcess02,
} from './twoStageProcess';
import { validateSelectedChapterForProcess02 } from './studioEngine';
import { createBagan400DemoProject, generateMockShotsForScene, generateMockStoryIdeas } from './mockAiEngine';
import { validateShotDialogueSpeakerIds } from './characterIdentity';
import { analyzeAndApplyShotSequenceTransitions, validateShotSequenceContinuity } from './shotTransitionEngine';
import { computeNovelReviewReport } from './novelReviewMetrics';
import type { WorkflowNotificationEvent } from './types';

test('NOTIFICATION_STAGES defines all 16 required stages partitioned into Process 01 (1–6) and Process 02 (7–16)', () => {
  const expectedLabels = [
    'Analyzing User Input',
    'Developing Story Concept',
    'Building Story Structure',
    'Generating Complete Novel',
    'Checking Story Continuity',
    'Creating Story Bible',
    'Converting Novel into Screenplay',
    'Breaking Down Scenes',
    'Breaking Down Shots',
    'Generating First Frame Prompts',
    'Generating Last Frame Prompts',
    'Generating Motion & Cinematic Prompts',
    'Running AI Quality Validation',
    'Automatically Approving Valid Outputs',
    'Preparing Final Production Package',
    'Final Output Ready',
  ];
  assert.equal(NOTIFICATION_STAGES.length, 16);
  assert.deepEqual(
    NOTIFICATION_STAGES.map((s) => s.label),
    expectedLabels
  );
  assert.equal(PROCESS_01_STAGES.length, 6);
  assert.equal(PROCESS_02_STAGES.length, 10);
  assert.deepEqual(
    [...PROCESS_01_STAGES, ...PROCESS_02_STAGES].map((s) => s.stage_id),
    NOTIFICATION_STAGES.map((s) => s.stage_id)
  );
});

test('Direct Video Mode creates a Blueprint-only Process 02 source without novel prose', async () => {
  const empty = createEmptyProject('PROJECT_DIRECT_VIDEO', 'Direct Video Story');
  empty.production_mode = 'direct_video';
  const blueprintRun = await runNovelCreationPipeline(empty, {
    topicHint: 'မိုးရာသီ မန္တလေးမြို့က မိသားစုလျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(blueprintRun.awaitingBlueprintApproval, true);
  const approved = approveStoryBlueprintTransaction(blueprintRun.project, 'Approve Blueprint for Direct Video');
  const direct = structuredClone(approved);
  direct.production_mode = 'direct_video';
  direct.chapters = [];
  direct.complete_novel_review.approval_status = 'not_required';
  if (direct.process_architecture) direct.process_architecture.process_02_source_snapshot = null;

  const snapshotGate = validateApprovedNovelSnapshotForProcess02(direct);
  assert.equal(snapshotGate.valid, true);
  if (!snapshotGate.valid) return;
  assert.equal(snapshotGate.snapshot.source_mode, 'direct_blueprint');
  assert.equal(snapshotGate.snapshot.parts_count, 0);
  assert.equal(snapshotGate.snapshot.word_count, 0);
  assert.ok(snapshotGate.snapshot.chapters.length > 0);

  const chapterId = snapshotGate.snapshot.chapters[snapshotGate.snapshot.chapters.length - 1].chapter_id;
  await assert.rejects(
    () => runSingleChapterPipeline(direct, { chapterId, allowMockFallback: true }),
    /Direct Video Mode does not generate novel prose/i
  );
  const chapterGate = validateSelectedChapterForProcess02(direct, chapterId);
  assert.equal(chapterGate.valid, true);
  if (!chapterGate.valid) return;

  const context = resolveScreenplaySceneContext(direct, chapterId);
  assert.equal(context.chapter_id, chapterId);
  assert.equal(context.approved_parts.length, 0);
  assert.ok(context.characters.every((character) => Boolean(character.character_id)));

  // End-to-end Direct Video Mode must run from Blueprint with no chapter prose.
  const directOutput = await runCinematicProductionPipeline(direct, {
    chapterId,
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(directOutput.completed, true);
  assert.equal(directOutput.project.chapters.length, 0, 'Direct Video Mode must not create novel chapters or prose.');
  assert.ok(directOutput.project.scenes.some((scene) => scene.source_chapter_id === chapterId));
  assert.ok(directOutput.project.shots.length > 0, 'Blueprint-only input must reach video prompt generation.');
  const directJob = directOutput.project.chapter_cinematic_jobs?.find((job) => job.source_chapter_id === chapterId);
  assert.ok(directJob);
  assert.equal(directJob.source_chapter_number, chapterGate.chapter.chapter_number);
  assert.equal(directJob.source_chapter_title, chapterGate.chapter.title);
});

test('V5 Process 01 stops at Full Story Blueprint AWAITING_USER_APPROVAL with 0 prose, enforces single-chapter gate, and unlocks Process 02 immediately per approved chapter', async () => {
  const empty = createEmptyProject('PROJECT_TWO_STAGE_1', 'Untitled Story');
  const p1Events: WorkflowNotificationEvent[] = [];
  const p2Events: WorkflowNotificationEvent[] = [];

  // 1. Run Process 01 -> MUST stop after Stage 3 Blueprint with 0 chapter prose!
  const bpRes = await runNovelCreationPipeline(empty, {
    topicHint: '၁၉၉၅ မန္တလေးမြို့ ရှေးဟောင်းရုပ်သေးရုံ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
    onProgress: (ev) => {
      p1Events.push(ev);
    },
  });

  assert.equal(bpRes.completed, false);
  assert.equal(bpRes.awaitingUserApproval, true);
  assert.equal(bpRes.awaitingBlueprintApproval, true);
  assert.ok(
    bpRes.project.chapters.every(
      (c) => c.parts.length === 0 && c.chapter_lifecycle_status === 'PLANNED'
    ),
    'Blueprint stage must NOT generate chapter prose in bulk'
  );
  assert.equal(bpRes.project.story_blueprint?.status, 'under_review');
  assert.ok((bpRes.project.story_blueprint?.chapter_outlines.length ?? 0) >= 2);
  assert.equal(getProcessExecutionState(bpRes.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.equal(getProcessExecutionState(bpRes.project, 'process_02').status, 'IDLE');
  assert.equal(bpRes.project.scenes.length, 0);
  assert.equal(bpRes.project.shots.length, 0);
  assert.equal(isFinalOutputAvailable(bpRes.project), false);
  assert.deepEqual(
    p1Events.filter((e) => e.status === 'completed').map((e) => e.label),
    PROCESS_01_STAGES.slice(0, 3).map((s) => s.label)
  );

  // 2. Single-chapter generation MUST refuse until Blueprint is explicitly approved
  await assert.rejects(
    () =>
      runSingleChapterPipeline(bpRes.project, {
        chapterId: 'CH_001',
        allowMockFallback: true,
      }),
    /Blueprint/i
  );

  // 3. Explicit Blueprint approval unlocks Chapter 1 ONLY (Chapter 2 stays locked until Ch 1 approved)
  const bpApproved = approveStoryBlueprintTransaction(bpRes.project, 'Blueprint approved');
  assert.equal(bpApproved.story_blueprint?.status, 'approved');
  await assert.rejects(
    () =>
      runSingleChapterPipeline(bpApproved, {
        chapterId: 'CH_002',
        allowMockFallback: true,
      }),
    /Chapter 1 must be approved/i
  );

  // 4. Generate strictly Chapter 1 ONLY -> stops in REVIEW_REQUIRED (NOT auto-approved!)
  const ch1DraftRes = await runSingleChapterPipeline(bpApproved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(ch1DraftRes.completed, true);
  assert.equal(ch1DraftRes.awaitingUserApproval, true);
  assert.equal(
    ch1DraftRes.project.chapters.find((c) => c.chapter_id === 'CH_001')?.approval_status,
    'pending_user_approval'
  );
  assert.equal(
    ch1DraftRes.project.chapters.find((c) => c.chapter_id === 'CH_001')?.chapter_lifecycle_status,
    'REVIEW_REQUIRED'
  );
  assert.ok(
    ch1DraftRes.project.chapters
      .filter((c) => c.chapter_id !== 'CH_001')
      .every((c) => c.parts.length === 0),
    'Other chapters must remain unwritten when generating CH_001'
  );
  assert.equal(ch1DraftRes.project.story_memory.memory_version, 0, 'Memory must NOT commit before chapter approval');

  // Process 02 MUST refuse before Chapter 1 is approved
  assert.equal(validateApprovedNovelSnapshotForProcess02(ch1DraftRes.project).valid, false);
  await assert.rejects(
    () => runCinematicProductionPipeline(ch1DraftRes.project, { chapterId: 'CH_001', stepDelayMs: 0 }),
    /approved chapter/i
  );

  // 5. Explicit Chapter 1 Approval commits Continuity Memory AND immediately unlocks Process 02 for CH_001 WITHOUT Complete Novel Approval!
  const ch1Approved = approveSingleChapterTransaction(
    ch1DraftRes.project,
    'CH_001',
    'Reviewed Chapter 1 Burmese prose & approved.'
  );
  assert.equal(ch1Approved.chapters[0].approval_status, 'approved');
  assert.equal(ch1Approved.chapters[0].chapter_lifecycle_status, 'APPROVED');
  assert.ok(ch1Approved.story_memory.memory_version >= 1);
  assert.equal(ch1Approved.complete_novel_review.approval_status !== 'approved', true);
  assert.equal(validateApprovedNovelSnapshotForProcess02(ch1Approved).valid, true);

  // 6. Explicit trigger of Process 02 works IMMEDIATELY for approved CH_001 and tracks ChapterCinematicJobRecord
  const p2Res = await runCinematicProductionPipeline(ch1Approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onProgress: (ev) => {
      p2Events.push(ev);
    },
  });

  assert.equal(p2Res.completed, true);
  const p1Run = getProcessExecutionState(p2Res.project, 'process_01');
  const p2Run = getProcessExecutionState(p2Res.project, 'process_02');
  assert.ok(p2Run.run_id);
  assert.notEqual(p1Run.run_id, p2Run.run_id);
  assert.equal(p2Run.status, 'COMPLETED');
  assert.equal(p2Run.selected_chapter_id, 'CH_001');
  assert.equal(p2Res.project.workflow.screenplay_approval_status, 'approved');
  assert.ok(p2Res.project.scenes.length >= 1);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  assert.ok(p2Res.project.shots.length >= 2);
  assert.ok(
    p2Res.project.chapter_cinematic_jobs?.some(
      (j) => j.source_chapter_id === 'CH_001' && j.status === 'completed'
    )
  );
  for (const sc of p2Res.project.scenes) {
    assert.equal(sc.approval_status, 'approved');
  }
  for (const sh of p2Res.project.shots) {
    assert.equal(sh.approval_status, 'approved');
    assert.ok(sh.first_frame_prompt.includes('exact first instant'));
    assert.ok(sh.last_frame_prompt.includes('exact final instant'));
    assert.ok(sh.motion_prompt.includes('FRAME-TO-MOTION CONTINUITY:'));
    for (const section of [
      'MOTION EXECUTION BREAKDOWN:',
      'MOTION STARTING STATE:',
      'CHARACTER MOVEMENT:',
      'FACIAL EXPRESSION & GAZE MOVEMENT:',
      'BODY & GESTURE MOVEMENT:',
      'PROP & OBJECT MOVEMENT:',
      'ENVIRONMENT MOVEMENT:',
      'CAMERA MOVEMENT & FRAMING:',
      'TIMING & ACTION ORDER:',
      'MOTION ENDING STATE:',
    ]) assert.ok(sh.motion_prompt.includes(section), `Missing motion section: ${section}`);
    assert.equal(validateShotForAutomation(sh).valid, true);
    const missingMotionSection = { ...sh, motion_prompt: sh.motion_prompt.replace('PROP & OBJECT MOVEMENT:', 'PROP MOVEMENT OMITTED:') };
    const missingMotionValidation = validateShotForAutomation(missingMotionSection);
    assert.equal(missingMotionValidation.valid, false);
    assert.ok(missingMotionValidation.reasons.some((reason) => reason.includes('PROP & OBJECT MOVEMENT')));
  }
  const brokenFrameMotion = {
    ...p2Res.project.shots[0],
    motion_prompt: p2Res.project.shots[0].motion_prompt.replace('FRAME-TO-MOTION CONTINUITY:', 'BROKEN CONTINUITY:'),
  };
  const brokenFrameMotionValidation = validateShotForAutomation(brokenFrameMotion);
  assert.equal(brokenFrameMotionValidation.valid, false);
  assert.ok(brokenFrameMotionValidation.reasons.some((reason) => reason.includes('does not connect')));
  assert.deepEqual(
    p2Events.filter((e) => e.status === 'completed').map((e) => e.label),
    PROCESS_02_STAGES.map((s) => s.label)
  );
  assert.equal(isFinalOutputAvailable(p2Res.project, 'CH_001'), true);

  // 7. Complete remaining chapters sequentially and finalize Complete Novel Approval without wiping Process 02 outputs
  let cur = p2Res.project;
  const remainingOutlines = (cur.story_blueprint?.chapter_outlines ?? [])
    .filter((o) => o.chapter_id !== 'CH_001')
    .sort((a, b) => a.chapter_number - b.chapter_number);
  for (const out of remainingOutlines) {
    const chRes = await runSingleChapterPipeline(cur, {
      chapterId: out.chapter_id,
      stepDelayMs: 0,
      allowMockFallback: true,
    });
    cur = approveSingleChapterTransaction(chRes.project, out.chapter_id);
  }
  assert.equal(areAllChaptersApproved(cur), true);
  const finalNovel = approveCompleteNovelTransaction(cur, 'All chapters assembled & approved.');
  assert.equal(finalNovel.complete_novel_review.approval_status, 'approved');
  assert.equal(getProcessExecutionState(finalNovel, 'process_01').status, 'COMPLETED');
  assert.ok(finalNovel.shots.length >= 2, 'Existing Process 02 outputs must remain intact after Final Novel Approval');
});

test('inline novel edit & rejection preserve existing immutable Process 02 snapshot while marking Process 01 needs_revision', async () => {
  const empty = createEmptyProject('PROJECT_EDIT_IMMUTABLE', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၉၂ ပုဂံမြို့ ရှေးဟောင်းပေစာ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  const approvedV1 = approveCompleteNovelTransaction(p1.project, 'Initial approval v1');
  const v1SnapshotId = approvedV1.process_architecture?.process_02_source_snapshot?.snapshot_id;
  const v1Text =
    approvedV1.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text;
  assert.ok(v1SnapshotId);

  const firstCh = approvedV1.chapters[0];
  const firstPart = firstCh.parts[0];
  const edited = applyCompleteNovelEditsTransaction(approvedV1, {
    chapterEdits: [
      {
        chapter_id: firstCh.chapter_id,
        part_id: firstPart.part_id,
        novel_text: `${firstPart.novel_text}\n\n[User edited paragraph awaiting re-approval]`,
      },
    ],
  });

  assert.equal(edited.complete_novel_review.approval_status, 'pending_user_approval');
  assert.equal(edited.process_architecture?.process_01_status, 'needs_revision');
  assert.equal(getProcessExecutionState(edited, 'process_01').status, 'AWAITING_USER_APPROVAL');
  // Immutable Process 02 snapshot MUST remain v1 until user explicitly re-approves
  assert.equal(edited.process_architecture?.process_02_source_snapshot?.snapshot_id, v1SnapshotId);
  assert.equal(
    edited.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text,
    v1Text
  );

  const rejected = rejectCompleteNovelTransaction(edited, 'Request stronger ending pacing');
  assert.equal(rejected.process_architecture?.process_01_status, 'needs_revision');
  assert.equal(rejected.process_architecture?.process_02_source_snapshot?.snapshot_id, v1SnapshotId);

  // Re-approving chapters + complete novel mints a fresh snapshot version
  const reapproved = approveCompleteNovelTransaction(rejected, 'Approved v2');
  assert.equal(reapproved.complete_novel_review.approval_status, 'approved');
  assert.notEqual(
    reapproved.process_architecture?.process_02_source_snapshot?.snapshot_id,
    v1SnapshotId
  );
  assert.ok(
    reapproved.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text.includes(
      '[User edited paragraph awaiting re-approval]'
    )
  );
});

test('two-stage pipeline validates V5 chapters and preserves Process 02 quality gates without silently approving bad data', async () => {
  const empty = createEmptyProject('PROJECT_AUTO_REPAIR', 'Untitled Story');

  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    storyInput: {
      title: 'မိုးရေစက်ထဲက အိမ်ဟောင်း',
      raw_idea:
        '၁၉၈၈ ရန်ကုန်မြို့ရှိ ရှေးဟောင်းအိမ်ကြီးတစ်လုံးတွင် နှစ်ပေါင်းသုံးဆယ်ကြာ ဖုံးကွယ်ထားသော မိသားစုသက်သေစာချုပ်ကို ရှာဖွေသည့် ဝတ္ထု။',
      genre: 'Mystery Drama',
      target_chapters: 2,
    },
    stepDelayMs: 0,
    allowMockFallback: true,
  });

  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(areAllChaptersApproved(p1.project), true);

  const approved = approveCompleteNovelTransaction(p1.project, 'Approved in V5');
  const p2 = await runCinematicProductionPipeline(approved, { chapterId: 'CH_001', stepDelayMs: 0, allowMockFallback: true });
  assert.equal(p2.completed, true);
  assert.equal(isFinalOutputAvailable(p2.project), true);
});

test('Process 02 refuses silent approval on unrecoverable validation failure, blocks Final Output, and preserves data', async () => {
  const empty = createEmptyProject('PROJECT_AUTO_BLOCKED', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: 'Test Unrecoverable Shot Validation Failure',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  const p2Events: WorkflowNotificationEvent[] = [];

  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onProgress: (ev) => {
      p2Events.push(ev);
    },
    faultInjector: {
      corruptStage: 'running_ai_quality_validation',
      unrecoverable: true,
    },
  });

  assert.equal(result.completed, false);
  assert.equal(getProcessExecutionState(result.project, 'process_02').status, 'ERROR');
  assert.equal(result.project.automation_run.status, 'failed');
  assert.ok(result.blockedReason?.includes('failed quality validation'));
  assert.ok(
    p2Events.some((e) => e.status === 'blocked' && e.stage_id === 'running_ai_quality_validation')
  );

  // Never reaches Final Output Ready and never silently approves the invalid shot
  assert.equal(
    p2Events.some((e) => e.stage_id === 'final_output_ready' && e.status === 'completed'),
    false
  );
  assert.equal(isFinalOutputAvailable(result.project), false);
  const firstShot = result.project.shots[0];
  assert.equal(firstShot.approval_status, 'needs_revision');
  assert.ok(result.project.chapters.length >= 2);
  assert.ok(result.project.scenes.length >= 1);
});

test('strict 3-box formatter separates Box 1, Box 2, and combines all 8 required sections inside Box 3', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_3BOX');
  const firstShot = sample.shots[0];
  const lastShot = sample.shots[sample.shots.length - 1];
  const firstScene = sample.scenes.find((s) => s.scene_id === firstShot.scene_id);
  const lastScene = sample.scenes.find((s) => s.scene_id === lastShot.scene_id);

  const boxes = formatShotThreeBoxes(firstShot, firstScene);
  assert.equal(boxes.box1FirstFrame, formatShotBox1FirstFrame(firstShot));
  assert.equal(boxes.box2LastFrame, formatShotBox2LastFrame(firstShot));
  assert.equal(
    boxes.box3CompleteMotionAndCinematic,
    formatShotBox3CompleteCinematic(firstShot, firstScene)
  );

  // Box 1 only first frame
  assert.ok(boxes.box1FirstFrame.includes('1998 Yangon colonial secondhand bookstore'));
  assert.equal(boxes.box1FirstFrame.includes('Negative Prompt'), false);
  assert.equal(boxes.box1FirstFrame.includes('SHOT TRANSITION & CONTINUITY'), false);

  // Box 2 only last frame
  assert.ok(boxes.box2LastFrame.includes('now stepped three paces inside'));
  assert.equal(boxes.box2LastFrame.includes('Camera & Cinematography'), false);
  assert.equal(boxes.box2LastFrame.includes('SHOT TRANSITION & CONTINUITY'), false);

  // Box 3 contains ALL 8 required sections in one single copyable box, Section 7 before Section 8
  const b3 = boxes.box3CompleteMotionAndCinematic;
  assert.ok(b3.includes('1. Motion Prompt (Timed Actions)'));
  assert.ok(b3.includes('2. Dialogue & Voice Direction'));
  assert.ok(b3.includes('3. Camera & Cinematography'));
  assert.ok(b3.includes('4. Lighting & Environment'));
  assert.ok(b3.includes('5. Sound Effects & Ambient Sound'));
  assert.ok(b3.includes('6. Background Music'));
  assert.ok(b3.includes('7. Shot Transition & Continuity'));
  assert.ok(b3.includes('SHOT TRANSITION & CONTINUITY'));
  assert.ok(b3.includes('- Incoming Transition:'));
  assert.ok(b3.includes('- Outgoing Transition:'));
  assert.ok(b3.includes('- Transition Type:'));
  assert.ok(b3.includes('- Transition Timing:'));
  assert.ok(b3.includes('- Visual Continuity:'));
  assert.ok(b3.includes('- Audio Continuity:'));
  assert.ok(b3.includes('8. Negative Prompt'));
  assert.ok(b3.indexOf('7. Shot Transition & Continuity') < b3.indexOf('8. Negative Prompt'));

  // Boundary transitions on opening and ending shots
  assert.equal(firstShot.transition_continuity?.previous_shot_id, null);
  assert.ok(firstShot.transition_continuity?.incoming_transition.includes('Fade In'));
  assert.equal(lastShot.transition_continuity?.next_shot_id, null);
  const lastBoxes = formatShotThreeBoxes(lastShot, lastScene);
  assert.ok(lastBoxes.box3CompleteMotionAndCinematic.includes('Fade Out'));
});

test('all three video prompt boxes carry the same canonical visual and voice identity lock', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_IDENTITY_LOCK');
  const base = sample.shots[0];
  const locked = {
    ...base,
    character_ids: ['CHAR_001'],
    character_identity_lock: '[CHAR_001] Ko Htun: visual identity: oval face, short black hair; clothing: dark jacket; VOICE LOCK: low-mid pitch, warm grainy timbre, measured pace, Mandalay accent, precise articulation, restrained emotional baseline, distinct husky vocal signature.',
  };
  const box1 = formatShotBox1FirstFrame(locked);
  const box2 = formatShotBox2LastFrame(locked);
  const box3 = formatShotBox3CompleteCinematic(locked);
  for (const prompt of [box1, box2, box3]) {
    assert.ok(prompt.includes('[CHAR_001]'));
    assert.ok(prompt.includes('VOICE LOCK'));
    assert.ok(prompt.includes('Mandalay accent'));
  }

  const speakerScene = {
    scene_id: locked.scene_id,
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Speaker Lock Test',
    location: 'Interior',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'NIGHT' as const,
    characters: ['Ko Htun'],
    character_ids: ['CHAR_001'],
    action: 'Speaks calmly',
    dialogue: [{ character: 'Ko Htun', character_id: 'CHAR_001', line: 'ဒီည မိုးရွာမယ်။' }],
    emotional_tone: 'Calm',
    scene_description: 'A quiet room',
    approval_status: 'approved' as const,
    created_at: '2026-12-02T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
  };
  const speakerPrompt = formatShotBox3CompleteCinematic(
    { ...locked, dialogue: 'ဒီည မိုးရွာမယ်။', dialogue_character_ids: ['CHAR_001'] },
    speakerScene
  );
  assert.ok(speakerPrompt.includes('Dialogue Speaker: [CHAR_001] Ko Htun'));
  assert.ok(speakerPrompt.includes("use this character's locked voice only"));
});


test('mock shot generation preserves canonical IDs and routes each dialogue line to its speaker voice lock', () => {
  const project = createCompleteSampleStudioProject('PROJECT_SPEAKER_E2E');
  const scene = {
    scene_id: 'SCENE_SPEAKER_E2E',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Two-speaker identity continuity',
    location: 'Yangon archive room',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'NIGHT' as const,
    characters: ['ကိုသက်နိုင်', 'မေသူဇာ'],
    character_ids: ['CHAR_001', 'CHAR_002'],
    action: 'Two characters exchange information beside the film table.',
    dialogue: [
      { character: 'ကိုသက်နိုင်', character_id: 'CHAR_001', line: 'ဖလင်ထဲမှာ အရေးကြီးတဲ့အရာရှိတယ်။' },
      { character: 'မေသူဇာ', character_id: 'CHAR_002', line: 'ဒီမှတ်စုနဲ့ တိုက်စစ်ကြည့်ပါ။' },
    ],
    emotional_tone: 'Tense investigative exchange',
    scene_description: 'A quiet archive room at night.',
    approval_status: 'approved' as const,
    created_at: '2026-12-02T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
  };
  const shots = generateMockShotsForScene(project, scene, 3);
  assert.deepEqual(shots[0].character_ids, ['CHAR_001']);
  assert.deepEqual(shots[1].character_ids, ['CHAR_001', 'CHAR_002']);
  assert.deepEqual(shots[2].character_ids, ['CHAR_002']);
  for (const shot of shots) {
    assert.ok(shot.character_identity_lock?.includes('VOICE LOCK'));
    assert.ok(shot.character_identity_lock?.includes(shot.character_ids?.[0] ?? ''));
  }
  const secondBox = formatShotBox3CompleteCinematic(shots[1], scene);
  const thirdBox = formatShotBox3CompleteCinematic(shots[2], scene);
  assert.ok(secondBox.includes('Dialogue Speaker: [CHAR_001] ကိုသက်နိုင်'));
  assert.ok(thirdBox.includes('Dialogue Speaker: [CHAR_002] မေသူဇာ'));
  assert.equal(validateShotDialogueSpeakerIds(shots[1].dialogue, scene, shots[1].character_ids).length, 0);
  assert.equal(validateShotDialogueSpeakerIds(shots[2].dialogue, scene, shots[2].character_ids).length, 0);
});


test('mock shot generation does not invent unattributed dialogue and includes a third-cast speaker in the shot cast', () => {
  const project = createCompleteSampleStudioProject('PROJECT_SPEAKER_EDGE_CASES');
  const noDialogueScene = {
    scene_id: 'SCENE_NO_DIALOGUE',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Silent scene',
    location: 'Yangon archive room',
    interior_or_exterior: 'INT' as const,
    day_or_night: 'NIGHT' as const,
    characters: ['ကိုသက်နိုင်'],
    character_ids: ['CHAR_001'],
    action: 'Studies the evidence in silence.',
    dialogue: [],
    emotional_tone: 'Quiet tension',
    scene_description: 'A silent archive room.',
    approval_status: 'approved' as const,
    created_at: '2026-12-02T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
  };
  const silentShots = generateMockShotsForScene(project, noDialogueScene, 3);
  assert.equal(silentShots[1].dialogue, '');
  assert.deepEqual(silentShots[1].dialogue_character_ids, []);
  assert.equal(validateShotDialogueSpeakerIds(silentShots[1].dialogue, noDialogueScene, silentShots[1].character_ids).length, 0);
  // Use the actual generated shot: it carries a non-empty descriptive voice_direction,
  // but an empty dialogue must still force silence and suppress speech/lip-sync.
  const silentPrompt = formatShotBox3CompleteCinematic(silentShots[1], noDialogueScene);
  assert.ok(silentShots[1].voice_direction.trim().length > 0);
  assert.ok(silentPrompt.includes('No spoken voice; do not generate speech or lip-sync.'));
  const staleVoicePrompt = formatShotBox3CompleteCinematic(
    { ...silentShots[1], voice_direction: 'Whispered Burmese dialogue; lip-sync enabled.' },
    noDialogueScene
  );
  assert.ok(staleVoicePrompt.includes('No spoken voice; do not generate speech or lip-sync.'));
  assert.equal(staleVoicePrompt.includes('Whispered Burmese dialogue'), false);

  const thirdCharacter = project.characters[1];
  project.characters.push({
    ...thirdCharacter,
    character_id: 'CHAR_003',
    character_name: 'ဦးဘသိန်း',
    identity: { ...thirdCharacter.identity, role: 'Witness' },
    current_state: { ...thirdCharacter.current_state, relationships: [] },
  });
  const threeCharacterScene = {
    ...noDialogueScene,
    scene_id: 'SCENE_THIRD_SPEAKER',
    characters: ['ကိုသက်နိုင်', 'မေသူဇာ', 'ဦးဘသိန်း'],
    character_ids: ['CHAR_001', 'CHAR_002', 'CHAR_003'],
    dialogue: [
      { character: 'ဦးဘသိန်း', character_id: 'CHAR_003', line: 'ဒီစာရွက်ကို သေချာကြည့်ပါ။' },
      { character: 'မေသူဇာ', character_id: 'CHAR_002', line: 'ဒီအမှတ်အသားကို သိပါတယ်။' },
    ],
  };
  const shots = generateMockShotsForScene(project, threeCharacterScene, 3);
  assert.ok(shots[1].character_ids?.includes('CHAR_003'));
  assert.ok(shots[1].character_action.includes('ဦးဘသိန်း delivers the scene dialogue'));
  assert.ok(shots[1].first_frame_prompt.includes('ဦးဘသိန်း [CHAR_003]'));
  assert.ok(shots[1].last_frame_prompt.includes('ဦးဘသိန်း [CHAR_003]'));
  assert.deepEqual(shots[1].dialogue_character_ids, ['CHAR_003']);
  assert.equal(validateShotDialogueSpeakerIds(shots[1].dialogue, threeCharacterScene, shots[1].character_ids).length, 0);
  assert.deepEqual(shots[2].dialogue_character_ids, ['CHAR_002']);
  assert.equal(validateShotDialogueSpeakerIds(shots[2].dialogue, threeCharacterScene, shots[2].character_ids).length, 0);
});

test('two-stage workflow switches cleanly between My Own Story and Generate Ideas modes on the same project', async () => {
  const proj = createEmptyProject('PROJECT_MODE_SWITCH', 'Untitled Story');

  // 1. Run My Own Story mode -> approve -> Process 02
  const manualP1 = await runV5BlueprintAndChaptersSequentially(proj, {
    inputMode: 'manual_story',
    stepDelayMs: 0,
    allowMockFallback: true,
    storyInput: {
      title: 'မန္တလေးညနေခင်း',
      raw_idea:
        '၁၉၉၂ မန္တလေးဈေးချိုနာရီစင်အောက်မှ ပျောက်ဆုံးနေသော မှတ်စုစာအုပ်ကို ရှာဖွေသည့် ဇာတ်လမ်း။',
      genre: 'Mystery',
      target_chapters: 2,
    },
  });
  assert.equal(manualP1.awaitingUserApproval, true);
  assert.equal(manualP1.project.project.title, 'မန္တလေးညနေခင်း');
  const manualP2 = await runCinematicProductionPipeline(
    approveCompleteNovelTransaction(manualP1.project, 'Manual mode approved'),
    { chapterId: 'CH_001', stepDelayMs: 0, allowMockFallback: true }
  );
  assert.equal(manualP2.completed, true);

  // 2. Switch to Generate Ideas mode with a new topicHint -> approve -> Process 02
  const ideaP1 = await runV5BlueprintAndChaptersSequentially(manualP2.project, {
    inputMode: 'generate_ideas',
    topicHint: 'ပုဂံရှေးဟောင်းဘုရား လျှို့ဝှက်မြေပုံ',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(ideaP1.awaitingUserApproval, true);
  assert.equal(ideaP1.project.project.title, 'ပုဂံရှေးဟောင်းဘုရား လျှို့ဝှက်မြေပုံ');
  const ideaP2 = await runCinematicProductionPipeline(
    approveCompleteNovelTransaction(ideaP1.project, 'Idea mode approved'),
    { chapterId: 'CH_001', stepDelayMs: 0, allowMockFallback: true }
  );
  assert.equal(ideaP2.completed, true);
  assert.ok(ideaP2.project.shots.every((s) => s.approval_status === 'approved'));

  // 3. Produce directly from the single generated idea in Generate Ideas mode
  const generatedIdeas = ideaP2.project.novel_ideas;
  assert.equal(generatedIdeas.length, 1, 'Generate Ideas must create exactly one new idea');
  const secondIdea = generatedIdeas[0];
  assert.ok(secondIdea, 'Expected one generated idea');
  const chosenP1 = await runV5BlueprintAndChaptersSequentially(ideaP2.project, {
    inputMode: 'generate_ideas',
    selectedIdeaId: secondIdea.idea_id,
    topicHint: secondIdea.title,
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(chosenP1.awaitingUserApproval, true);
  assert.equal(chosenP1.project.selected_idea_id, secondIdea.idea_id);
  assert.equal(chosenP1.project.project.title, secondIdea.title);

  // 4. AI Novel Creation uses the same selected-idea handoff without requiring user-entered premise data
  const aiCreatedSeed = structuredClone(ideaP2.project);
  aiCreatedSeed.selected_idea_id = null;
  aiCreatedSeed.story_input = {
    ...aiCreatedSeed.story_input,
    title: '',
    raw_idea: '',
    genre: '',
    theme: '',
    setting_and_era: '',
    main_characters: '',
    central_conflict: '',
    planned_ending: '',
  };
  const aiNovelP1 = await runV5BlueprintAndChaptersSequentially(aiCreatedSeed, {
    inputMode: 'ai_novel_creation',
    selectedIdeaId: secondIdea.idea_id,
    topicHint: secondIdea.title,
    storyInput: aiCreatedSeed.story_input,
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(aiNovelP1.awaitingUserApproval, true);
  assert.equal(aiNovelP1.project.story_creation_mode, 'ai_novel_creation');
  assert.equal(aiNovelP1.project.selected_idea_id, secondIdea.idea_id);
  assert.equal(aiNovelP1.project.story_input.title, secondIdea.title);
  assert.equal(aiNovelP1.project.story_input.raw_idea, secondIdea.core_premise);
});

test('Scenario 1 & 5: Process 02 Pause -> Resume -> Complete without repeating completed tasks or touching Process 01', async () => {
  const empty = createEmptyProject('PROJECT_PAUSE_RESUME_P2', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၉၀ ပုဂံမြို့ ရှေးဟောင်းကျောက်စာ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  const approved = approveCompleteNovelTransaction(p1.project, 'Ready for Process 02');
  const executedResumeRun: string[] = [];
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const pausedResult = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      if (stageId === 'breaking_down_scenes') {
        requestedAction = 'pause';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(pausedResult.paused, true);
  assert.equal(pausedResult.completed, false);
  assert.equal(pausedResult.cancelled, false);
  const p2Paused = getProcessExecutionState(pausedResult.project, 'process_02');
  assert.equal(p2Paused.status, 'PAUSED');
  assert.equal(p2Paused.selected_chapter_id, 'CH_001');
  assert.ok(p2Paused.paused_at);
  assert.ok(p2Paused.checkpoint);
  assert.ok(p2Paused.checkpoint.progress_percent > 0);
  assert.ok(p2Paused.checkpoint.progress_percent < 100);
  assert.equal(p2Paused.pause_history.length, 1);
  // Process 01 stays untouched as COMPLETED
  assert.equal(getProcessExecutionState(pausedResult.project, 'process_01').status, 'COMPLETED');

  const completedBeforePause = [...p2Paused.checkpoint.completed_stage_ids];
  assert.ok(completedBeforePause.includes('converting_novel_into_screenplay'));

  requestedAction = 'none';
  const resumedResult = await runCinematicProductionPipeline(pausedResult.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      executedResumeRun.push(stageId);
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(resumedResult.completed, true);
  assert.equal(resumedResult.paused, false);
  const p2Done = getProcessExecutionState(resumedResult.project, 'process_02');
  assert.equal(p2Done.status, 'COMPLETED');
  assert.ok(p2Done.resumed_at);
  assert.ok(p2Done.pause_history[0]?.resumed_at);
  assert.ok(resumedResult.project.scenes.length >= 1);
  assert.ok(resumedResult.project.shots.length >= 2);

  for (const doneStage of completedBeforePause) {
    assert.equal(
      executedResumeRun.includes(doneStage),
      false,
      `Stage ${doneStage} should not repeat on resume`
    );
  }
  assert.ok(executedResumeRun.includes('final_output_ready'));
});

test('Scenario 2: Pause Process 02 -> Close App (JSON reload + normalize) -> Reopen -> Resume completes cleanly', async () => {
  const empty = createEmptyProject('PROJECT_RELOAD_RESUME', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၈၅ ရန်ကုန်မြို့ စာအုပ်ဆိုင်ဟောင်း လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const pausedResult = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      if (stageId === 'generating_first_frame_prompts') {
        requestedAction = 'pause';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  const p2Paused = getProcessExecutionState(pausedResult.project, 'process_02');
  assert.equal(p2Paused.status, 'PAUSED');
  const savedCheckpoint = p2Paused.checkpoint!;
  assert.ok(savedCheckpoint.prompt_snapshots.length >= 0);

  // Simulate closing app & reopening from persisted JSON
  const serialized = JSON.stringify(pausedResult.project);
  const reopenedProject = normalizeProject(JSON.parse(serialized));
  const reopenedP2 = getProcessExecutionState(reopenedProject, 'process_02');

  assert.equal(reopenedP2.status, 'PAUSED');
  assert.equal(reopenedP2.checkpoint?.checkpoint_id, savedCheckpoint.checkpoint_id);
  assert.equal(reopenedP2.paused_at, p2Paused.paused_at);

  requestedAction = 'none';
  const executedOnReopenResume: string[] = [];
  const completedResult = await runCinematicProductionPipeline(reopenedProject, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      executedOnReopenResume.push(stageId);
    },
  });

  assert.equal(completedResult.completed, true);
  assert.equal(getProcessExecutionState(completedResult.project, 'process_02').status, 'COMPLETED');
  assert.equal(executedOnReopenResume.includes('converting_novel_into_screenplay'), false);
  assert.equal(executedOnReopenResume.includes('breaking_down_shots'), false);
  assert.ok(completedResult.project.shots.every((s) => s.approval_status === 'approved'));
});

test('Scenario 3: Cancel is scoped per process, preserves completed data, and rejects resume on cancelled runs', async () => {
  const empty = createEmptyProject('PROJECT_CANCEL_SCOPED', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: 'မန္တလေး ညဈေးတန်း လျှို့ဝှက်ဇာတ်လမ်း',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const cancelledP2 = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      if (stageId === 'breaking_down_shots') {
        requestedAction = 'cancel';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(cancelledP2.cancelled, true);
  assert.equal(cancelledP2.completed, false);
  assert.equal(getProcessExecutionState(cancelledP2.project, 'process_02').status, 'CANCELLED');
  // Process 01 remains COMPLETED and unaffected by Process 02 cancel
  assert.equal(getProcessExecutionState(cancelledP2.project, 'process_01').status, 'COMPLETED');
  assert.ok(getProcessExecutionState(cancelledP2.project, 'process_02').cancelled_at);
  assert.ok(cancelledP2.project.chapters.length >= 2);
  assert.ok(cancelledP2.project.scenes.length >= 1);
  assert.equal(isFinalOutputAvailable(cancelledP2.project), false);

  await assert.rejects(
    () =>
      runCinematicProductionPipeline(cancelledP2.project, {
        resumeFromCheckpoint: true,
        stepDelayMs: 0,
      }),
    /Cancelled/
  );

  // Also test cancelling a paused Process 01 run via cancelProcessRunInProject cannot be resumed
  const fresh = createEmptyProject('PROJECT_CANCEL_P1', 'Untitled Story');
  let p1Action: 'none' | 'pause' | 'cancel' = 'none';
  const pausedP1 = await runNovelCreationPipeline(fresh, {
    topicHint: 'တောင်ကြီး ညနေခင်း',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId) => {
      if (stageId === 'building_story_structure') p1Action = 'pause';
    },
    controlSignal: { getRequestedAction: () => p1Action },
  });
  assert.equal(getProcessExecutionState(pausedP1.project, 'process_01').status, 'PAUSED');
  const stoppedP1 = cancelProcessRunInProject(pausedP1.project, 'process_01');
  assert.equal(getProcessExecutionState(stoppedP1, 'process_01').status, 'CANCELLED');
  await assert.rejects(
    () => runNovelCreationPipeline(stoppedP1, { resumeFromCheckpoint: true, stepDelayMs: 0 }),
    /Cancelled/
  );
});

test('Scenario 4: Multiple pauses across Process 01 Blueprint and Process 02 preserve scoped pause histories and complete without duplication', async () => {
  const empty = createEmptyProject('PROJECT_MULTI_PAUSE', 'Untitled Story');
  let action: 'none' | 'pause' | 'cancel' = 'none';
  const executedStageHeaders: string[] = [];

  // Pause Process 01 Blueprint at Stage 2
  const p1Pause = await runNovelCreationPipeline(empty, {
    topicHint: 'တောင်ကြီး မီးပုံးပျံပွဲတော် လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
      if (stageId === 'developing_story_concept') {
        action = 'pause';
      }
    },
    controlSignal: { getRequestedAction: () => action },
  });
  assert.equal(getProcessExecutionState(p1Pause.project, 'process_01').status, 'PAUSED');
  assert.equal(getProcessExecutionState(p1Pause.project, 'process_01').pause_history.length, 1);

  await new Promise((r) => setTimeout(r, 10));

  // Resume Process 01 Blueprint -> AWAITING_USER_APPROVAL (Blueprint review)
  action = 'none';
  const p1Bp = await runNovelCreationPipeline(p1Pause.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
    },
  });
  assert.equal(p1Bp.awaitingBlueprintApproval, true);
  assert.equal(getProcessExecutionState(p1Bp.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.ok(
    getProcessExecutionState(p1Bp.project, 'process_01').pause_history[0]?.resumed_at
  );

  // Approve Blueprint & write all chapters sequentially -> Final Novel Approval
  let curProj = approveStoryBlueprintTransaction(p1Bp.project, 'Approved blueprint');
  for (const out of curProj.story_blueprint?.chapter_outlines ?? []) {
    const chRes = await runSingleChapterPipeline(curProj, {
      chapterId: out.chapter_id,
      stepDelayMs: 0,
      allowMockFallback: true,
    });
    curProj = approveSingleChapterTransaction(chRes.project, out.chapter_id);
  }
  const approved = approveCompleteNovelTransaction(curProj, 'Approved after P1 pause');

  // Start Process 02 -> Pause at Stage 10
  action = 'none';
  const p2Pause = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
      if (stageId === 'generating_first_frame_prompts') {
        action = 'pause';
      }
    },
    controlSignal: { getRequestedAction: () => action },
  });
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').status, 'PAUSED');
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').selected_chapter_id, 'CH_001');
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').pause_history.length, 1);

  // Resume Process 02 -> COMPLETED
  action = 'none';
  const finalRes = await runCinematicProductionPipeline(p2Pause.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    allowMockFallback: true,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
    },
  });

  assert.equal(finalRes.completed, true);
  assert.equal(getProcessExecutionState(finalRes.project, 'process_02').status, 'COMPLETED');
  assert.equal(executedStageHeaders.filter((s) => s === 'analyzing_user_input').length, 1);
  assert.equal(executedStageHeaders.filter((s) => s === 'building_story_structure').length, 1);
  assert.equal(
    executedStageHeaders.filter((s) => s === 'converting_novel_into_screenplay').length,
    1
  );

  // Verify direct pauseProcessRunInProject throws when IDLE and pauses RUNNING Process 02 without touching Process 01
  assert.throws(() => pauseProcessRunInProject(approved, 'process_02'), /IDLE/);
  const runningP2Seed = structuredClone(approved);
  runningP2Seed.process_architecture!.process_02_run = {
    ...getProcessExecutionState(approved, 'process_02'),
    status: 'RUNNING',
    run_id: 'P2_MANUAL_TEST',
  };
  const standalonePause = pauseProcessRunInProject(runningP2Seed, 'process_02', {
    currentStageId: 'breaking_down_scenes',
    currentTask: 'Paused manually',
  });
  assert.equal(getProcessExecutionState(standalonePause, 'process_02').status, 'PAUSED');
  assert.equal(getProcessExecutionState(standalonePause, 'process_01').status, 'COMPLETED');
});

test('Standalone approved novel import runs Process 02 independently while leaving Process 01 IDLE', async () => {
  const empty = createEmptyProject('PROJECT_STANDALONE_P2', 'Draft');
  const withStandalone = importStandaloneApprovedNovelIntoProject(empty, {
    novelTitle: 'The Mandalay Telegraph',
    genreText: 'Mystery, Thriller',
    manuscriptText:
      'In the monsoon dusk of 1991, telegraph operator Ko Thura receives an unsigned cipher from Bagan.\n\nAt midnight beneath the iron bridge, Ma Hnin brings the torn brass key that unlocks the archive.',
    approvalNotes: 'External approved novel imported for direct Process 02 run',
  });

  assert.equal(getProcessExecutionState(withStandalone, 'process_01').status, 'IDLE');
  assert.equal(validateApprovedNovelSnapshotForProcess02(withStandalone).valid, true);

  const p2Res = await runCinematicProductionPipeline(withStandalone, {
    chapterId: 'STANDALONE_CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(p2Res.completed, true);
  assert.equal(getProcessExecutionState(p2Res.project, 'process_01').status, 'IDLE');
  assert.equal(getProcessExecutionState(p2Res.project, 'process_02').status, 'COMPLETED');
  assert.equal(getProcessExecutionState(p2Res.project, 'process_02').selected_chapter_id, 'STANDALONE_CH_001');
  assert.equal(p2Res.project.chapters.length, 0);
  assert.ok(p2Res.project.scenes.length >= 1);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'STANDALONE_CH_001'));
  assert.ok(p2Res.project.shots.length >= 2);
  assert.equal(isFinalOutputAvailable(p2Res.project), true);
});

test('Demo/Mock library 400-character complete story (ပုဂံညချမ်း၏ ကြေးမုံဟောင်း) builds and runs end-to-end with exact 400 chars', async () => {
  const empty = createEmptyProject('PROJECT_DEMO_400', 'Untitled Story');
  const ideas = generateMockStoryIdeas(empty, 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း', 0);
  const baganIdea = ideas.find((i) => i.title === 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း');
  assert.ok(baganIdea, 'Expected 400-char Bagan story idea in the Bagan demo fixture');

  empty.novel_ideas = ideas;
  empty.selected_idea_id = baganIdea.idea_id;
  empty.story_creation_mode = 'generate_ideas';

  const p1Res = await runV5BlueprintAndChaptersSequentially(empty, {
    inputMode: 'generate_ideas',
    selectedIdeaId: baganIdea.idea_id,
    stepDelayMs: 0,
    allowMockFallback: true,
  });

  assert.equal(p1Res.awaitingUserApproval, true);
  assert.equal(p1Res.project.chapters.length, 2);
  assert.equal(p1Res.project.chapters[0].parts.length, 1);
  assert.equal(p1Res.project.chapters[1].parts.length, 1);

  const ch1Len = p1Res.project.chapters[0].parts[0].novel_text.trim().length;
  const ch2Len = p1Res.project.chapters[1].parts[0].novel_text.trim().length;
  assert.equal(ch1Len, 200);
  assert.equal(ch2Len, 200);

  const report = computeNovelReviewReport(p1Res.project);
  assert.equal(report.totalCharCount, 400);

  const approved = approveCompleteNovelTransaction(
    p1Res.project,
    'Approved 400-char Bagan demo story'
  );
  assert.equal(approved.process_architecture?.process_02_source_snapshot?.char_count, 400);

  const p2Res = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(p2Res.completed, true);
  assert.ok(p2Res.project.scenes.length >= 1);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  assert.ok(p2Res.project.shots.length >= 2);
  assert.equal(isFinalOutputAvailable(p2Res.project), true);
});

test('createBagan400DemoProject builds complete 400-char demo project synchronously', () => {
  const demo = createBagan400DemoProject('PROJECT_BAGAN_400_SYNC');
  assert.equal(demo.project.title, 'ပုဂံညချမ်း၏ ကြေးမုံဟောင်း');
  assert.equal(demo.chapters.length, 2);
  assert.equal(demo.chapters[0].parts[0].novel_text.trim().length, 200);
  assert.equal(demo.chapters[1].parts[0].novel_text.trim().length, 200);
  const report = computeNovelReviewReport(demo);
  assert.equal(report.totalCharCount, 400);
  assert.equal(demo.process_architecture?.process_02_source_snapshot?.char_count, 400);
  assert.ok(demo.scenes.length >= 2);
  assert.ok(demo.shots.length >= 2);
  assert.equal(isFinalOutputAvailable(demo), true);
});

test('Unified single-chapter Process 02 rejects missing/invalid chapterId, processes only selected chapter, and preserves other chapters', async () => {
  const empty = createEmptyProject('PROJECT_CH_ISOLATION', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    storyInput: {
      title: 'မန္တလေး မိုးရိပ်',
      raw_idea: '၁၉၉၀ မန္တလေးမြို့တွင် အတိတ်က ဓာတ်ပုံဟောင်းတစ်ပုံကြောင့် မိသားစုလျှို့ဝှက်ချက် ပေါ်ထွက်လာသည့် ဇာတ်လမ်း။',
      genre: 'Mystery, Drama',
      target_chapters: 2,
    },
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(p1.project.chapters.length, 2);

  const approved = approveCompleteNovelTransaction(p1.project, 'Single novel approval');
  const ch2OriginalText = approved.chapters[1].parts.map((p) => p.novel_text).join('\n');

  // 1. Missing or invalid chapterId MUST fail
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { stepDelayMs: 0 }),
    /chapterId is required/i
  );
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { chapterId: '   ', stepDelayMs: 0 }),
    /chapterId is required/i
  );
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { chapterId: 'CH_999', stepDelayMs: 0 }),
    /not found/i
  );

  // 2. Run Process 02 ONLY for CH_001
  const ch1Result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(ch1Result.completed, true);
  assert.equal(getProcessExecutionState(ch1Result.project, 'process_02').selected_chapter_id, 'CH_001');
  assert.ok(ch1Result.project.scenes.length >= 1);
  assert.ok(ch1Result.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  const ch1SceneIds = new Set(ch1Result.project.scenes.map((sc) => sc.scene_id));
  assert.ok(ch1Result.project.shots.every((sh) => ch1SceneIds.has(sh.scene_id)));
  assert.equal(isFinalOutputAvailable(ch1Result.project, 'CH_001'), true);
  assert.equal(isFinalOutputAvailable(ch1Result.project, 'CH_002'), false);

  // 3. Now run Process 02 ONLY for CH_002 -> preserves CH_001 scenes/shots & updates CH_002 cleanly
  const ch1ShotsSnapshot = JSON.stringify(ch1Result.project.shots);
  const ch2Result = await runCinematicProductionPipeline(ch1Result.project, {
    chapterId: 'CH_002',
    stepDelayMs: 0,
    allowMockFallback: true,
  });
  assert.equal(ch2Result.completed, true);
  assert.equal(getProcessExecutionState(ch2Result.project, 'process_02').selected_chapter_id, 'CH_002');
  const postCh1Scenes = ch2Result.project.scenes.filter((sc) => sc.source_chapter_id === 'CH_001');
  const postCh2Scenes = ch2Result.project.scenes.filter((sc) => sc.source_chapter_id === 'CH_002');
  assert.ok(postCh1Scenes.length >= 1, 'CH_001 scenes should remain preserved');
  assert.ok(postCh2Scenes.length >= 1, 'CH_002 scenes should now be generated');

  // CH_001 shots remain completely untouched
  const postCh1SceneIdSet = new Set(postCh1Scenes.map((sc) => sc.scene_id));
  const postCh1Shots = ch2Result.project.shots.filter((sh) => postCh1SceneIdSet.has(sh.scene_id));
  assert.equal(JSON.stringify(postCh1Shots), ch1ShotsSnapshot);

  // Chapter 2 novel prose remains completely untouched
  assert.equal(
    ch2Result.project.chapters[1].parts.map((p) => p.novel_text).join('\n'),
    ch2OriginalText
  );
});



test('Shot automation validation rejects a First Frame missing the Complete Opening Scene State standard', () => {
  const base = {
    shot_id: 'SHOT_OPENING_STATE',
    scene_id: 'SCENE_001',
    shot_number: 1,
    shot_duration: '5 seconds',
    shot_type: 'Medium Shot',
    camera_angle: 'Eye-level',
    camera_movement: 'Static',
    lens: '35mm',
    composition: 'Centered',
    character_position: 'Standing',
    character_action: 'Turns',
    facial_expression: 'Wary',
    environment: 'Hallway',
    lighting: 'Warm',
    color_palette: 'Amber',
    first_frame_prompt: 'A character stands in a hallway before moving. FRAME TIMING: this image is the exact first instant of this shot.',
    last_frame_prompt: 'The character reaches the end of the hallway. FRAME TIMING: this image is the exact final instant of this same shot.',
    motion_prompt: 'The character walks forward. FRAME-TO-MOTION CONTINUITY: start at First Frame and finish at Last Frame.',
    dialogue: '',
    voice_direction: 'No spoken voice',
    sound_effects: 'Footsteps',
    ambient_sound: 'Room tone',
    background_music: 'Soft score',
    negative_prompt: 'No extra characters',
    continuity_notes: 'Keep continuity',
    transition_continuity: {
      incoming_transition: 'Cut',
      outgoing_transition: 'Cut',
      transition_type: 'Match Cut',
      transition_timing: 'At shot end',
      visual_continuity: 'Maintain position',
      audio_continuity: 'Continue ambience',
      previous_shot_id: null,
      next_shot_id: null,
      validated: true,
    },
    updated_at: '2026-12-02T00:00:00Z',
  } as import('./types').ShotRecord;
  const result = validateShotForAutomation(base);
  assert.equal(result.valid, false);
  assert.ok(result.reasons.some((reason) => reason.includes('Complete Opening Scene State')));
});


test('shot sequence validation rejects unvalidated transitions and unresolved transition warnings', () => {
  const project = createCompleteSampleStudioProject('PROJECT_TRANSITION_VALIDATION');
  const scene = project.scenes[0];
  const sourceShot = project.shots.find((shot) => shot.scene_id === scene.scene_id);
  assert.ok(sourceShot, 'sample project must include a shot for its first scene');

  const [sequenced] = analyzeAndApplyShotSequenceTransitions(project, [sourceShot], [scene]);
  assert.ok(sequenced.transition_continuity);
  const invalidShot = {
    ...sequenced,
    transition_continuity: {
      ...sequenced.transition_continuity!,
      validated: false,
      continuity_warnings: ['Incoming visual handoff is unresolved.'],
    },
  };

  const result = validateShotSequenceContinuity(project, [invalidShot], [scene]);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) => issue.category === 'section_7_incomplete' && issue.message.includes('explicitly marked unvalidated')));
  assert.ok(result.issues.some((issue) => issue.category === 'transition_logic' && issue.message.includes('Incoming visual handoff is unresolved')));
});
