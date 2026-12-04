import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProjectLibraryCardMeta,
  classifyProjectLibraryCategory,
  computeHomeProjectsOverview,
  computeProjectLibraryCounts,
  filterAndSortProjectLibrary,
  getProjectLibraryOpenTarget,
  hasValidTimestamp,
  selectRecentProjectsForHome,
} from './projectLibrary';
import {
  approveCompleteNovelTransaction,
  createEmptyProject,
} from './studioEngine';
import { createProductionSampleStudioProject } from './testHelpers';
import { createDefaultProcessExecutionState } from './notificationStages';

test('classifyProjectLibraryCategory accurately partitions all 5 project statuses', () => {
  // 1. SAVED (fresh / saved story input without pipeline execution)
  const saved = createEmptyProject('PROJECT_SAVED', 'Saved Draft Story');
  saved.story_input.raw_idea = 'A young monk finds a lost palm-leaf manuscript in Bagan.';
  assert.equal(classifyProjectLibraryCategory(saved), 'SAVED');

  // 2. PAUSED (Process 01 paused with checkpoint)
  const paused = createEmptyProject('PROJECT_PAUSED', 'Paused P1 Novel');
  paused.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    run_id: 'RUN_P1_PAUSE',
    status: 'PAUSED',
    paused_at: '2026-11-22T01:00:00.000Z',
    checkpoint: {
      checkpoint_id: 'CP_P1_003',
      saved_at: '2026-11-22T01:00:00.000Z',
      paused_at: '2026-11-22T01:00:00.000Z',
      cancelled_at: null,
      progress_percent: 55,
      current_stage_id: 'generating_novel',
      current_stage_number: 4,
      current_stage_label: 'Generating Complete Novel',
      current_shot_number: null,
      current_shot_id: null,
      current_task: 'Paused at Chapter 1 Part 2',
      last_completed_stage_id: 'building_story_structure',
      last_completed_stage_number: 3,
      last_completed_stage_label: 'Building Story Structure',
      completed_stage_ids: ['analyzing_user_input', 'developing_story_concept', 'building_story_structure'],
      completed_part_keys: ['CH_001:1'],
      completed_screenplay_chapter_ids: [],
      completed_shot_scene_ids: [],
      completed_first_frame_shot_ids: [],
      completed_last_frame_shot_ids: [],
      completed_motion_shot_ids: [],
      chapters_count: 1,
      scenes_count: 0,
      shots_count: 0,
      generated_prompts_count: 0,
      story_title: 'Paused P1 Novel',
      prompt_snapshots: [],
    },
  };
  assert.equal(classifyProjectLibraryCategory(paused), 'PAUSED');

  // 3. ACTIVE (Awaiting user approval or running)
  const active = createEmptyProject('PROJECT_ACTIVE', 'Active Awaiting Gate');
  active.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    run_id: 'RUN_P1_WAIT',
    status: 'AWAITING_USER_APPROVAL',
  };
  assert.equal(classifyProjectLibraryCategory(active), 'ACTIVE');

  // 4. CANCELLED (Process 02 cancelled while preserving P1/intermediate results)
  const cancelled = createProductionSampleStudioProject('PROJECT_CANCELLED');
  cancelled.process_architecture!.process_02_run = {
    ...createDefaultProcessExecutionState('process_02'),
    run_id: 'RUN_P2_CANCEL',
    status: 'CANCELLED',
    cancelled_at: '2026-11-22T01:10:00.000Z',
  };
  cancelled.automation_run.status = 'cancelled';
  assert.equal(classifyProjectLibraryCategory(cancelled), 'CANCELLED');

  // 5. COMPLETED (full Process 02 completed)
  const completed = createProductionSampleStudioProject('PROJECT_COMPLETED');
  assert.equal(classifyProjectLibraryCategory(completed), 'COMPLETED');

  // Dynamic counts check: sum of 5 categories MUST equal ALL
  const counts = computeProjectLibraryCounts([saved, paused, active, cancelled, completed]);
  assert.deepEqual(counts, {
    ALL: 5,
    SAVED: 1,
    PAUSED: 1,
    ACTIVE: 1,
    CANCELLED: 1,
    COMPLETED: 1,
  });
});

test('approved Process 01 project with stale legacy paused flag classifies as ACTIVE ready for Process 02, not PAUSED', () => {
  const sample = createProductionSampleStudioProject('PROJECT_P1_DONE');
  // Simulate legacy PROJECT_025 state where P1 was approved and P2 hasn't started yet
  sample.scenes = [];
  sample.shots = [];
  sample.complete_novel_review.approval_status = 'pending_user_approval';
  sample.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    status: 'AWAITING_USER_APPROVAL',
  };
  sample.process_architecture!.process_02_run = createDefaultProcessExecutionState('process_02');
  sample.automation_run.status = 'paused';

  const approved = approveCompleteNovelTransaction(sample, 'Ready for P2');
  assert.equal(approved.process_architecture?.process_01_run?.status, 'COMPLETED');
  assert.equal(classifyProjectLibraryCategory(approved), 'ACTIVE');

  const meta = buildProjectLibraryCardMeta(approved);
  assert.equal(meta.canResume, false);
  assert.equal(meta.currentProcess, 'Process 02');
  assert.equal(meta.openTargetSection, 'cinematic_dashboard');
});

test('opening a PAUSED project targets inspection dashboard without auto-resume and exposes explicit resume metadata', () => {
  const pausedP2 = createProductionSampleStudioProject('PROJECT_PAUSED_P2');
  pausedP2.process_architecture!.process_02_run = {
    ...createDefaultProcessExecutionState('process_02'),
    run_id: 'RUN_P2_PAUSED',
    status: 'PAUSED',
    paused_at: '2026-11-22T01:05:00.000Z',
    checkpoint: {
      checkpoint_id: 'CP_P2_SHOT_04',
      saved_at: '2026-11-22T01:05:00.000Z',
      paused_at: '2026-11-22T01:05:00.000Z',
      cancelled_at: null,
      progress_percent: 60,
      current_stage_id: 'generating_first_frame_prompts',
      current_stage_number: 10,
      current_stage_label: 'Generating First Frame Prompts',
      current_shot_number: 2,
      current_shot_id: 'SH_002',
      current_task: 'Paused at Shot 2 First Frame',
      last_completed_stage_id: 'breaking_down_scenes',
      last_completed_stage_number: 8,
      last_completed_stage_label: 'Breaking Down Scenes',
      completed_stage_ids: ['converting_novel_into_screenplay', 'breaking_down_scenes'],
      completed_part_keys: [],
      completed_screenplay_chapter_ids: ['CH_001'],
      completed_shot_scene_ids: ['SC_001'],
      completed_first_frame_shot_ids: ['SH_001'],
      completed_last_frame_shot_ids: [],
      completed_motion_shot_ids: [],
      chapters_count: 2,
      scenes_count: 2,
      shots_count: 4,
      generated_prompts_count: 1,
      story_title: 'Paused P2 Film',
      prompt_snapshots: [],
    },
  };

  assert.equal(getProjectLibraryOpenTarget(pausedP2), 'cinematic_dashboard');
  const meta = buildProjectLibraryCardMeta(pausedP2);
  assert.equal(meta.category, 'PAUSED');
  assert.equal(meta.canResume, true);
  assert.equal(meta.pausedProcessKind, 'process_02');
  assert.equal(meta.checkpointId, 'CP_P2_SHOT_04');
  assert.equal(meta.currentProcess, 'Process 02');
});

test('filterAndSortProjectLibrary filters by category and search query sorted newest first', () => {
  const older = createEmptyProject('PROJECT_OLD', 'Old Bagan Mystery');
  older.project.updated_at = '2026-11-18T10:00:00.000Z';

  const newer = createEmptyProject('PROJECT_NEW', 'Yangon Monsoon Rain');
  newer.project.updated_at = '2026-11-22T10:00:00.000Z';

  const done = createProductionSampleStudioProject('PROJECT_DONE');
  done.project.title = 'Mandalay Puppet Theater';
  done.project.updated_at = '2026-11-21T10:00:00.000Z';

  const allSorted = filterAndSortProjectLibrary([older, newer, done], {
    filter: 'ALL',
    query: '',
  });
  assert.deepEqual(
    allSorted.map((c) => c.projectId),
    ['PROJECT_NEW', 'PROJECT_DONE', 'PROJECT_OLD']
  );

  const onlySaved = filterAndSortProjectLibrary([older, newer, done], {
    filter: 'SAVED',
    query: 'bagan',
  });
  assert.equal(onlySaved.length, 1);
  assert.equal(onlySaved[0].projectId, 'PROJECT_OLD');

  const onlyCompleted = filterAndSortProjectLibrary([older, newer, done], {
    filter: 'COMPLETED',
    query: '',
  });
  assert.equal(onlyCompleted.length, 1);
  assert.equal(onlyCompleted[0].openTargetSection, 'export');
});

test('project with completed Process 02 but pending Process 01 re-approval stays ACTIVE consistent with Dashboard', () => {
  const reedit = createProductionSampleStudioProject('PROJECT_REEDIT');
  reedit.complete_novel_review.approval_status = 'pending_user_approval';
  reedit.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    status: 'AWAITING_USER_APPROVAL',
  };
  reedit.process_architecture!.process_02_run = {
    ...createDefaultProcessExecutionState('process_02'),
    status: 'COMPLETED',
  };
  assert.equal(classifyProjectLibraryCategory(reedit), 'ACTIVE');
});

test('computeHomeProjectsOverview and selectRecentProjectsForHome return deduplicated real data', () => {
  const emptyOverview = computeHomeProjectsOverview([]);
  assert.deepEqual(emptyOverview, {
    totalProjects: 0,
    activeProjects: 0,
    completedProjects: 0,
    pausedProjects: 0,
  });

  const p1Old = createEmptyProject('PROJECT_001', 'Older Copy');
  p1Old.project.updated_at = '2026-11-18T10:00:00.000Z';

  const p1New = createEmptyProject('PROJECT_001', 'Newer Copy');
  p1New.project.updated_at = '2026-11-22T12:00:00.000Z';
  p1New.chapters.push({
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'Chapter 1',
    objective: 'Intro',
    status: 'in_progress',
    approval_status: 'pending_user_approval',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: null,
    approved_at: null,
  });

  const completed = createProductionSampleStudioProject('PROJECT_002');
  completed.project.updated_at = '2026-11-23T08:00:00.000Z';

  const paused = createEmptyProject('PROJECT_003', 'Paused Story');
  paused.project.updated_at = '2026-11-21T08:00:00.000Z';
  paused.process_architecture!.process_01_run = {
    ...createDefaultProcessExecutionState('process_01'),
    status: 'PAUSED',
    paused_at: '2026-11-21T08:00:00.000Z',
  };

  const overview = computeHomeProjectsOverview([p1Old, p1New, completed, paused]);
  assert.deepEqual(overview, {
    totalProjects: 3,
    activeProjects: 1,
    completedProjects: 1,
    pausedProjects: 1,
  });

  const recent = selectRecentProjectsForHome([p1Old, p1New, completed, paused], 2);
  assert.equal(recent.length, 2);
  assert.deepEqual(
    recent.map((r) => r.projectId),
    ['PROJECT_002', 'PROJECT_001']
  );
  assert.equal(recent[1].title, 'Newer Copy');

  assert.equal(hasValidTimestamp('2026-11-23T08:00:00.000Z'), true);
  assert.equal(hasValidTimestamp(''), false);
  assert.equal(hasValidTimestamp(null), false);
  assert.equal(hasValidTimestamp('not-a-date'), false);
});

test('filterAndSortProjectLibrary supports all sort options and deduplicates duplicate project records', () => {
  const alphaOld = createEmptyProject('PROJECT_A', 'Alpha Draft');
  alphaOld.project.updated_at = '2026-11-18T10:00:00.000Z';

  const zetaMid = createProductionSampleStudioProject('PROJECT_Z');
  zetaMid.project.title = 'Zeta Complete Film';
  zetaMid.project.updated_at = '2026-11-20T10:00:00.000Z';

  const betaNewDupOld = createEmptyProject('PROJECT_B', 'Beta Older');
  betaNewDupOld.project.updated_at = '2026-11-19T10:00:00.000Z';

  const betaNewDupNew = createEmptyProject('PROJECT_B', 'Beta Newer');
  betaNewDupNew.project.updated_at = '2026-11-23T10:00:00.000Z';

  const list = [alphaOld, zetaMid, betaNewDupOld, betaNewDupNew];
  const counts = computeProjectLibraryCounts(list);
  assert.equal(counts.ALL, 3);

  const byOldest = filterAndSortProjectLibrary(list, {
    filter: 'ALL',
    query: '',
    sort: 'updated_asc',
  });
  assert.deepEqual(
    byOldest.map((c) => c.projectId),
    ['PROJECT_A', 'PROJECT_Z', 'PROJECT_B']
  );

  const byTitle = filterAndSortProjectLibrary(list, {
    filter: 'ALL',
    query: '',
    sort: 'title_asc',
  });
  assert.deepEqual(
    byTitle.map((c) => c.title),
    ['Alpha Draft', 'Beta Newer', 'Zeta Complete Film']
  );

  const byProgress = filterAndSortProjectLibrary(list, {
    filter: 'ALL',
    query: '',
    sort: 'progress_desc',
  });
  assert.equal(byProgress[0].projectId, 'PROJECT_Z');
});
