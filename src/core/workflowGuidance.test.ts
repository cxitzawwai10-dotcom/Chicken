import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject } from './studioEngine';
import { computeNovelChaptersDigest, computeProjectCurrentNovelDigest, getProcessExecutionState, normalizeTwoStageProcessRecord } from './twoStageProcess';
import {
  deriveHomeQuickActionSummary,
  deriveNovelStageGuide,
  deriveProductionStageGuide,
} from './workflowGuidance';

test('deriveHomeQuickActionSummary highlights story input when project is blank', () => {
  const proj = createEmptyProject('Test Project');
  const home = deriveHomeQuickActionSummary(proj);
  assert.equal(home.hasActiveProgress, false);
  assert.equal(home.continueTarget, 'novel_dashboard');
  assert.match(home.continueButtonLabel, /Open Active Workspace/);
});

test('deriveHomeQuickActionSummary tracks Story Architect review once premise exists', () => {
  const proj = createEmptyProject('Golden Rain');
  proj.story_input.raw_idea = 'A young novelist discovers a hidden diary in Yangon.';
  proj.story_bible.premise = 'A hidden diary unravels a family secret.';
  const home = deriveHomeQuickActionSummary(proj);
  assert.equal(home.hasActiveProgress, true);
  assert.equal(home.continueTarget, 'architect');
  assert.match(home.continueButtonLabel, /Story Architect/);
});

test('deriveHomeQuickActionSummary points to Final Flow Output when Process 02 is complete', () => {
  const proj = createEmptyProject('Completed Film');
  proj.workflow.architecture_approved = true;
  proj.workflow.outline_approved = true;
  proj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Opening',
      objective: 'Introduce hero',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Rain',
          narrative_objective: 'Walk home',
          version_id: 'VER_001',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မိုးရွာနေသော ညနေခင်းတစ်ခုတွင်...',
          opening_state: 'At dusk',
          ending_state: 'Enters house',
          part_summary: 'Walked home',
          estimated_length: '500 words',
          continuity_report: {
            status: 'passed',
            checked_at: '2026-01-01T00:00:00.000Z',
            issues: [],
          },
          quality_report: {
            score: 90,
            status: 'evaluated',
            overall_result: 'Strong literary prose',
            strengths: ['Atmospheric'],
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
          approved_at: '2026-01-01T00:00:00.000Z',
          versions: [],
        },
      ],
      chapter_summary: 'Ch 1',
      chapter_ending: 'Home',
      approved_version_id: 'VER_001',
      approved_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  proj.complete_novel_review.approval_status = 'approved';
  proj.complete_novel_review.approved_version_id = 'V1';
  proj.complete_novel_review.draft_revision = 1;
  proj.complete_novel_review.approved_at = '2026-01-01T00:00:00.000Z';
  proj.complete_novel_review.content_digest = computeProjectCurrentNovelDigest(proj);

  const p1Run = getProcessExecutionState(proj, 'process_01');
  p1Run.status = 'COMPLETED';
  p1Run.progress_percent = 100;
  p1Run.current_stage_id = 'creating_story_bible';
  p1Run.stages = p1Run.stages.map((s) => ({ ...s, status: 'completed' as const }));

  const p2Run = getProcessExecutionState(proj, 'process_02');
  p2Run.status = 'COMPLETED';
  p2Run.progress_percent = 100;
  p2Run.current_stage_id = 'final_output_ready';
  p2Run.stages = p2Run.stages.map((s) => ({ ...s, status: 'completed' as const }));

  proj.process_architecture = {
    process_01_status: 'user_approved',
    process_01_approved_at: '2026-01-01T00:00:00.000Z',
    process_02_entry_mode: 'linked_process_01',
    process_02_unlocked_at: '2026-01-01T00:00:00.000Z',
    last_synced_at: '2026-01-01T00:00:00.000Z',
    process_01_run: p1Run,
    process_02_run: p2Run,
    process_02_source_snapshot: {
      snapshot_id: 'SNAP_1',
      source_project_id: proj.project.project_id,
      source_mode: 'process_01_approval',
      novel_title: 'Completed Film',
      genre: ['Drama'],
      approved_at: '2026-01-01T00:00:00.000Z',
      approval_notes: 'Approved',
      version_id: 'V1',
      chapters_count: 1,
      parts_count: 1,
      word_count: 20,
      char_count: 120,
      story_bible_summary: 'Summary',
      character_names: ['Ko Lin'],
      chapters: [
        {
          chapter_id: 'CH_001',
          chapter_number: 1,
          title: 'Opening',
          summary: 'Ch 1',
          compiled_text: 'မိုးရွာနေသော ညနေခင်းတစ်ခုတွင်...',
          word_count: 20,
          approval_version_id: 'VER_001',
          approved_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      draft_revision: 1,
      content_digest: computeNovelChaptersDigest([{
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'Opening',
        summary: 'Ch 1',
        compiled_text: 'မိုးရွာနေသော ညနေခင်းတစ်ခုတွင်...',
        word_count: 20,
        approval_version_id: 'VER_001',
        approved_at: '2026-01-01T00:00:00.000Z',
      }]),
    },
  };
  proj.scenes = [
    {
      scene_id: 'SC_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: 'CH_001_PART_001',
      scene_title: 'Rainy Street',
      location: 'Yangon Street',
      interior_or_exterior: 'EXT',
      day_or_night: 'NIGHT',
      characters: ['Ko Lin'],
      emotional_tone: 'Quiet',
      action: 'Walks under umbrella',
      dialogue: [],
      scene_description: 'Rain falls softly.',
      approval_status: 'approved',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  proj.shots = [
    {
      shot_id: 'SHOT_001',
      scene_id: 'SC_001',
      shot_number: 1,
      shot_duration: '5s',
      shot_type: 'Wide Shot',
      camera_angle: 'Eye Level',
      camera_movement: 'Slow Push',
      lens: '35mm',
      composition: 'Rule of thirds',
      character_position: 'Center left',
      character_action: 'Walks in rain',
      facial_expression: 'Pensive',
      environment: 'Yangon street at night',
      lighting: 'Streetlamp amber',
      color_palette: 'Amber & slate',
      first_frame_prompt: 'First frame prompt text ready',
      last_frame_prompt: 'Last frame prompt text ready',
      motion_prompt: 'Motion prompt text ready',
      dialogue: '',
      voice_direction: '',
      sound_effects: 'Rain',
      ambient_sound: 'City traffic',
      background_music: 'Soft piano',
      negative_prompt: 'blurry',
      continuity_notes: '',
      approval_status: 'approved',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];

  const home = deriveHomeQuickActionSummary(proj);
  assert.equal(home.continueTarget, 'export');
  assert.match(home.continueButtonLabel, /Final Flow Output/);
});

test('deriveNovelStageGuide locks Manuscript Studio only when no story input or architecture exists', () => {
  const proj = createEmptyProject('New Story');
  const guide = deriveNovelStageGuide(proj, 'novel');
  assert.equal(guide.isLocked, true);
  assert.equal(guide.recommendedTarget, 'novel');
  assert.ok(guide.lockReason);
});

test('deriveNovelStageGuide directs to Story Blueprint review once premise exists prior to Blueprint approval', () => {
  const proj = createEmptyProject('Draft Novel');
  proj.story_input.raw_idea = 'Story about a painter.';
  proj.story_bible.premise = 'A painter searches for lost colors.';
  const guide = deriveNovelStageGuide(proj, 'novel_dashboard');
  assert.equal(guide.recommendedTarget, 'architect');
  assert.match(guide.recommendedActionLabel, /Story Blueprint/);
});

test('deriveProductionStageGuide unlocks Screenplay & Chapter Selection once Chapter 1 is approved even without Complete Novel Approval', () => {
  const proj = createEmptyProject('Chapter 1 Approved');
  proj.workflow.architecture_approved = true;
  proj.workflow.outline_approved = true;
  proj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Rainy Harbor',
      objective: 'Meet the archivist',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Arrival',
          narrative_objective: 'Reach harbor',
          version_id: 'V1',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မိုးရေထဲတွင် သူရပ်နေသည်။ '.repeat(8),
          opening_state: 'Harbor dusk',
          ending_state: 'Found note',
          part_summary: 'Harbor arrival',
          estimated_length: '200 chars',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 88,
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
          approved_at: '2026-01-01T00:00:00.000Z',
          versions: [],
        },
      ],
      chapter_summary: 'Harbor arrival',
      chapter_ending: 'Found note',
      approved_version_id: 'V1',
      approved_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  const chapter = proj.chapters[0];
  const part = chapter.parts[0];
  chapter.chapter_lifecycle_status = 'APPROVED';
  chapter.explicitly_approved_by_user = true;
  chapter.approved_version_number = 1;
  chapter.versions = [{
    version_id: 'V1',
    version_number: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    source: 'generated',
    revision_reason: null,
    blueprint_version_number: null,
    status: 'APPROVED',
    title: chapter.title,
    compiled_prose: part.novel_text,
    chapter_summary: chapter.chapter_summary,
    chapter_ending: chapter.chapter_ending,
    word_count: part.novel_text.trim().split(/\s+/).length,
    char_count: part.novel_text.length,
    continuity_report: part.continuity_report,
    quality_report: part.quality_report,
    memory_update_proposal: part.memory_update_proposal,
    chunks: [],
  }];
  proj.process_architecture = normalizeTwoStageProcessRecord(proj.process_architecture, proj);
  assert.equal(proj.complete_novel_review.approval_status, 'not_required');

  const screenplayGuide = deriveProductionStageGuide(proj, 'screenplay');
  assert.equal(screenplayGuide.isLocked, false);
});

test('deriveProductionStageGuide locks Screenplay/Export when novel is unapproved and has no scenes', () => {
  const proj = createEmptyProject('Locked P2');
  const screenplayGuide = deriveProductionStageGuide(proj, 'screenplay');
  assert.equal(screenplayGuide.isLocked, true);
  assert.equal(screenplayGuide.recommendedTarget, 'novel');

  const exportGuide = deriveProductionStageGuide(proj, 'export');
  assert.equal(exportGuide.isLocked, true);
  assert.equal(exportGuide.recommendedTarget, 'cinematic_dashboard');
});
