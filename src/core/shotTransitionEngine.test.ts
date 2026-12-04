import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeAndApplyShotSequenceTransitions,
  autoCorrectAndRevalidateShotSequence,
  formatShotTransitionSectionText,
  validateShotSequenceContinuity,
} from './shotTransitionEngine';
import { runV5BlueprintAndChaptersSequentially } from './testHelpers';
import { runV5BlueprintAndChaptersSequentially } from './testHelpers';
import { createCompleteSampleStudioProject, createEmptyProject } from './studioEngine';

test('sequence transition engine assigns contextual opening, middle, and ending transitions without phantom references', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_SEQ_1');
  const shots = analyzeAndApplyShotSequenceTransitions(sample, sample.shots, sample.scenes, {
    matchAdjacentFrames: true,
  });

  assert.equal(shots.length, 3);
  // First shot: opening Fade In, null previous_shot_id
  assert.equal(shots[0].transition_continuity?.previous_shot_id, null);
  assert.equal(shots[0].transition_continuity?.next_shot_id, 'SHOT_002');
  assert.equal(shots[0].transition_continuity?.transition_type, 'Fade In');
  assert.equal(/from SHOT_/i.test(shots[0].transition_continuity?.incoming_transition || ''), false);

  // Middle shot: Match on Action between SHOT_001 & SHOT_002 inside SCENE_001, J-Cut/Cross Dissolve into SCENE_002
  assert.equal(shots[1].transition_continuity?.previous_shot_id, 'SHOT_001');
  assert.equal(shots[1].transition_continuity?.next_shot_id, 'SHOT_003');
  assert.ok(
    shots[1].transition_continuity?.transition_type === 'Cross Dissolve' ||
      shots[1].transition_continuity?.transition_type === 'J-Cut' ||
      shots[1].transition_continuity?.transition_type === 'Match on Action'
  );

  // Final shot: Fade Out closing beat, null next_shot_id
  assert.equal(shots[2].transition_continuity?.previous_shot_id, 'SHOT_002');
  assert.equal(shots[2].transition_continuity?.next_shot_id, null);
  assert.equal(shots[2].transition_continuity?.transition_type, 'Fade Out');
  assert.equal(/into SHOT_/i.test(shots[2].transition_continuity?.outgoing_transition || ''), false);

  const section7 = formatShotTransitionSectionText(shots[1].transition_continuity);
  assert.ok(section7.includes('SHOT TRANSITION & CONTINUITY'));
  assert.ok(section7.includes('- Incoming Transition:'));
  assert.ok(section7.includes('- Outgoing Transition:'));
  assert.ok(section7.includes('- Transition Type:'));
  assert.ok(section7.includes('- Transition Timing:'));
  assert.ok(section7.includes('- Visual Continuity:'));
  assert.ok(section7.includes('- Audio Continuity:'));

  const validation = validateShotSequenceContinuity(sample, shots, sample.scenes);
  assert.equal(validation.valid, true);
  assert.equal(validation.issues.length, 0);
});

test('sequence validator detects pairwise lighting, wardrobe, era, and boundary continuity errors and auto-repair fixes neighbors cleanly', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_SEQ_REPAIR');
  const corrupted = structuredClone(sample.shots);

  // Inject multiple realistic sequence continuity defects into SHOT_002 & SHOT_003
  corrupted[1] = {
    ...corrupted[1],
    lighting: 'Bright midday harsh noon sunlight',
    first_frame_prompt:
      'Person in neon pink hoodie holding a modern smartphone under broad daylight exterior noon sun.',
  };
  corrupted[2] = {
    ...corrupted[2],
    transition_continuity: {
      ...corrupted[2].transition_continuity!,
      outgoing_transition: 'Hard Cut into SHOT_999 (non-existent phantom shot)',
      next_shot_id: 'SHOT_999',
    },
  };

  const before = validateShotSequenceContinuity(sample, corrupted, sample.scenes);
  assert.equal(before.valid, false);
  assert.ok(before.issues.some((i) => i.category === 'lighting_time'));
  assert.ok(before.issues.some((i) => i.category === 'era_contradiction'));
  assert.ok(before.issues.some((i) => i.category === 'identity_wardrobe'));
  assert.ok(before.issues.some((i) => i.category === 'boundary_link'));

  const repaired = autoCorrectAndRevalidateShotSequence(sample, corrupted, sample.scenes, {
    maxPasses: 3,
  });

  assert.equal(repaired.passed, true);
  assert.ok(repaired.repairs.length >= 1);
  assert.equal(repaired.remainingIssues.length, 0);

  // Verify repaired shot no longer contains broken era/wardrobe/lighting terms and re-validates cleanly
  assert.equal(repaired.shots[1].first_frame_prompt.toLowerCase().includes('smartphone'), false);
  assert.equal(repaired.shots[1].first_frame_prompt.toLowerCase().includes('neon pink'), false);
  assert.equal(repaired.shots[2].transition_continuity?.next_shot_id, null);

  const after = validateShotSequenceContinuity(sample, repaired.shots, sample.scenes);
  assert.equal(after.valid, true);
});

test('unrecoverable continuity failure refuses silent approval and preserves existing data', () => {
  const sample = createCompleteSampleStudioProject('PROJECT_SEQ_UNREC');
  const broken = structuredClone(sample.shots);
  broken[1] = {
    ...broken[1],
    first_frame_prompt: 'Bright midday neon pink hoodie smartphone anomaly',
  };

  const result = autoCorrectAndRevalidateShotSequence(sample, broken, sample.scenes, {
    maxPasses: 3,
    unrecoverableShotIds: new Set(['SHOT_002']),
  });

  assert.equal(result.passed, false);
  assert.ok(result.remainingIssues.length > 0);
  const flagged = result.shots.find((s) => s.shot_id === 'SHOT_002');
  assert.equal(flagged?.transition_continuity?.validated, false);
  assert.ok((flagged?.transition_continuity?.continuity_warnings?.length || 0) > 0);
});

test('automated Process 01 and Process 02 pipelines fail closed without a real API generator', async () => {
  const project = createEmptyProject('PROJECT_AUTO_TRANSITIONS', 'Untitled Story');
  await assert.rejects(
    runV5BlueprintAndChaptersSequentially(project, {
      topicHint: '၁၉၉၈ ရန်ကုန်မြို့ ဖလင်လိပ်ဟောင်း လျှို့ဝှက်ချက်',
      stepDelayMs: 0,
    }),
    (error: unknown) =>
      Boolean(error && typeof error === 'object' && 'code' in error &&
        (error as { code?: unknown }).code === 'MISSING_API_KEY')
  );
  assert.equal(project.novel_ideas.length, 0);
  assert.equal(project.chapters.length, 0);
  assert.equal(project.scenes.length, 0);
  assert.equal(project.shots.length, 0);
});

