import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultAutomationRun } from './notificationStages';
import {
  buildStudioProductionSnapshot,
  calculateEstimatedRemainingTime,
  STUDIO_STAGE_BLUEPRINTS,
} from './studioProductionMapper';

test('STUDIO_STAGE_BLUEPRINTS weights sum to exactly 100 and cover all 16 backend stages', () => {
  const totalWeight = STUDIO_STAGE_BLUEPRINTS.reduce((sum, st) => sum + st.weight, 0);
  assert.equal(totalWeight, 100);

  const mappedIds = STUDIO_STAGE_BLUEPRINTS.flatMap((st) =>
    st.checklistSpecs.map((c) => c.mappedStageId)
  );
  assert.equal(mappedIds.length, 16);
  assert.equal(new Set(mappedIds).size, 16);
});

test('progress never reaches 100% until final_output_ready completes honestly', () => {
  const run = createDefaultAutomationRun('2026-11-19T09:00:00.000Z');
  run.status = 'running';
  run.started_at = '2026-11-19T09:00:00.000Z';

  // Complete stages 1..15, leave stage 16 pending
  for (let i = 0; i < 15; i += 1) {
    run.stages[i] = { ...run.stages[i], status: 'completed', detail: 'Done' };
  }

  const almostDone = buildStudioProductionSnapshot(run, null, Date.parse('2026-11-19T09:00:10.000Z'));
  assert.ok(almostDone.progressPercent < 100, `Expected < 100 before stage 16, got ${almostDone.progressPercent}`);
  assert.equal(almostDone.isCompleteRevealReady, false);

  // Now complete stage 16 and mark run completed
  run.stages[15] = { ...run.stages[15], status: 'completed', detail: 'Ready' };
  run.status = 'completed';

  const done = buildStudioProductionSnapshot(run, { chapters: [], scenes: [], shots: [] });
  assert.equal(done.progressPercent, 100);
  assert.equal(done.isCompleteRevealReady, true);
  assert.equal(done.stages.every((s) => s.status === 'completed'), true);
});

test('active stage and checklist reflect actual execution states sequentially', () => {
  const run = createDefaultAutomationRun('2026-11-19T09:00:00.000Z');
  run.status = 'running';
  run.started_at = '2026-11-19T09:00:00.000Z';

  // Stage 1..6 completed (Story Development + Novel Generation complete), Stage 7 processing (Screenplay Production active)
  for (let i = 0; i < 6; i += 1) {
    run.stages[i] = { ...run.stages[i], status: 'completed' };
  }
  run.stages[6] = { ...run.stages[6], status: 'processing' };

  const snap = buildStudioProductionSnapshot(run, null, Date.parse('2026-11-19T09:00:05.000Z'));
  assert.equal(snap.activeStage.key, 'screenplay_production');
  assert.equal(snap.activeStage.status, 'active');
  assert.equal(snap.stages[0].status, 'completed');
  assert.equal(snap.stages[1].status, 'completed');
  assert.equal(snap.stages[3].status, 'pending');
  assert.equal(snap.activeStage.checklist[0].status, 'active');
});

test('failed or blocked stage stops honestly and surfaces exact failure detail', () => {
  const run = createDefaultAutomationRun('2026-11-19T09:00:00.000Z');
  run.status = 'blocked';
  run.started_at = '2026-11-19T09:00:00.000Z';
  run.stages[0] = { ...run.stages[0], status: 'completed' };
  run.stages[1] = { ...run.stages[1], status: 'completed' };
  run.stages[2] = { ...run.stages[2], status: 'completed' };
  run.stages[3] = { ...run.stages[3], status: 'completed' };
  run.stages[4] = {
    ...run.stages[4],
    status: 'blocked',
    detail: 'Continuity conflict could not be repaired.',
  };

  const snap = buildStudioProductionSnapshot(run);
  assert.equal(snap.overallStatus, 'blocked');
  assert.equal(snap.isCompleteRevealReady, false);
  assert.equal(snap.activeStage.key, 'novel_generation');
  assert.equal(snap.activeStage.status, 'blocked');
  assert.equal(snap.directorStatusLabel, 'Validation Blocked');
  assert.equal(snap.estimatedTimeText, 'Paused on issue');
  assert.equal(snap.failureMessage, 'Continuity conflict could not be repaired.');
});

test('estimated remaining time never uses fixed fake durations and returns neutral status when too early', () => {
  const run = createDefaultAutomationRun('2026-11-19T09:00:00.000Z');
  run.status = 'running';
  run.started_at = '2026-11-19T09:00:00.000Z';

  // Too early: 0 completed stages
  assert.equal(
    calculateEstimatedRemainingTime(run, 2, Date.parse('2026-11-19T09:00:00.100Z')),
    'Calculating pace...'
  );

  // Real progress at 50% after 4s -> ~4s remaining
  run.stages[0] = { ...run.stages[0], status: 'completed' };
  run.stages[1] = { ...run.stages[1], status: 'completed' };
  assert.equal(
    calculateEstimatedRemainingTime(run, 50, Date.parse('2026-11-19T09:00:04.000Z')),
    '~4s remaining'
  );
});

test('paused and cancelled statuses expose canonical status labels, timestamps, and checkpoints', () => {
  const run = createDefaultAutomationRun('2026-11-19T09:00:00.000Z');
  run.status = 'paused';
  run.paused_at = '2026-11-19T09:01:00.000Z';
  run.current_shot_number = 3;
  run.current_task = 'Generating First Frame for SHOT_003';
  run.stages[0] = { ...run.stages[0], status: 'completed' };
  run.stages[9] = { ...run.stages[9], status: 'paused', detail: 'Paused at Shot 3' };
  run.production_checkpoint = {
    checkpoint_id: 'CHK_001',
    saved_at: '2026-11-19T09:01:00.000Z',
    paused_at: '2026-11-19T09:01:00.000Z',
    cancelled_at: null,
    progress_percent: 68,
    current_stage_id: 'generating_first_frame_prompts',
    current_stage_number: 10,
    current_stage_label: 'Generating First Frame Prompts',
    current_shot_number: 3,
    current_shot_id: 'SHOT_003',
    current_task: 'Generating First Frame for SHOT_003',
    last_completed_stage_id: 'breaking_down_shots',
    last_completed_stage_number: 9,
    last_completed_stage_label: 'Breaking Down Shots',
    completed_stage_ids: ['analyzing_user_input', 'breaking_down_shots'],
    completed_part_keys: [],
    completed_screenplay_chapter_ids: [],
    completed_shot_scene_ids: [],
    completed_first_frame_shot_ids: ['SHOT_001', 'SHOT_002'],
    completed_last_frame_shot_ids: [],
    completed_motion_shot_ids: [],
    chapters_count: 2,
    scenes_count: 3,
    shots_count: 6,
    generated_prompts_count: 0,
    story_title: 'Test Story',
    prompt_snapshots: [],
  };

  const pausedSnap = buildStudioProductionSnapshot(run);
  assert.equal(pausedSnap.productionStatusLabel, 'PAUSED');
  assert.equal(pausedSnap.estimatedTimeText, 'Paused');
  assert.equal(pausedSnap.checkpointId, 'CHK_001');
  assert.equal(pausedSnap.currentShotNumber, 3);
  assert.equal(pausedSnap.progressPercent, 68);

  run.status = 'cancelled';
  run.cancelled_at = '2026-11-19T09:02:00.000Z';
  const cancelledSnap = buildStudioProductionSnapshot(run);
  assert.equal(cancelledSnap.productionStatusLabel, 'CANCELLED');
  assert.equal(cancelledSnap.estimatedTimeText, 'Cancelled');
  assert.equal(cancelledSnap.cancelledAt, '2026-11-19T09:02:00.000Z');
});

