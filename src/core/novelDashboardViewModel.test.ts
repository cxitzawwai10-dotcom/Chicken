import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject } from './studioEngine';
import { deriveNovelDashboardSummary, formatActivityText } from './novelDashboardViewModel';

test('formatActivityText normalizes Process 01 prefix and fallback messages cleanly', () => {
  assert.equal(
    formatActivityText('Process 01: Writing Chapter 2', 'RUNNING'),
    'Writing Chapter 2'
  );
  assert.equal(
    formatActivityText('Committed 12 permanent facts to memory', 'AWAITING_USER_APPROVAL'),
    'ဇာတ်လမ်းအချက်အလက်နှင့် ဇာတ်ကောင်မှတ်ဉာဏ်များ သိမ်းဆည်းပြီးစီးပါပြီ။'
  );
  assert.equal(
    formatActivityText('', 'PAUSED'),
    'ဝတ္ထုဖန်တီးမှု ခေတ္တရပ်တန့်ထားပါသည်။'
  );
});

test('deriveNovelDashboardSummary derives idle, running, paused, error, and complete states from actual project data', () => {
  const idleProj = createEmptyProject('PROJECT_TEST', 'မိုးသက်ဝေ');
  const idleSummary = deriveNovelDashboardSummary(idleProj);
  assert.equal(idleSummary.actionMode, 'idle');
  assert.equal(idleSummary.novelTitle, 'မိုးသက်ဝေ');
  assert.equal(idleSummary.totalChapters, 0);
  assert.equal(idleSummary.completedChapters, 0);
  assert.equal(idleSummary.progressPercent, 0);
  assert.equal(idleSummary.chapterRows.length, 0);

  const runningProj = createEmptyProject('PROJECT_RUN', 'မြစ်ဆုံည');
  runningProj.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'အခန်း (၁)',
      objective: 'Intro',
      key_turning_point: 'Inciting turn',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'completed',
      approval_status: 'pending_user_approval',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'အခန်း (၂)',
      objective: 'Rising',
      key_turning_point: 'Midpoint',
      estimated_parts_count: 1,
      planned_parts: [],
      status: 'in_progress',
      approval_status: 'not_required',
    },
  ];
  runningProj.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'အခန်း (၁)',
      objective: 'Intro',
      status: 'completed',
      approval_status: 'pending_user_approval',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Part 1',
          narrative_objective: '',
          version_id: 'V1',
          version_number: 1,
          status: 'generated',
          approval_status: 'pending_user_approval',
          novel_text: 'စာသားအပြည့်အစုံ',
          opening_state: '',
          ending_state: '',
          part_summary: '',
          estimated_length: '1200 words',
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
          approved_at: null,
          versions: [],
        },
      ],
      chapter_summary: '',
      chapter_ending: '',
      approved_version_id: null,
      approved_at: null,
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'အခန်း (၂)',
      objective: 'Rising',
      status: 'in_progress',
      approval_status: 'not_required',
      parts: [],
      chapter_summary: '',
      chapter_ending: '',
      approved_version_id: null,
      approved_at: null,
    },
  ];

  const p1Run = runningProj.process_architecture!.process_01_run!;
  p1Run.status = 'RUNNING';
  p1Run.progress_percent = 35;

  const runSummary = deriveNovelDashboardSummary(runningProj);
  assert.equal(runSummary.actionMode, 'running');
  assert.equal(runSummary.completedChapters, 1);
  assert.equal(runSummary.totalChapters, 2);
  assert.equal(runSummary.progressPercent, 50);
  assert.equal(runSummary.chapterRows[0].done, true);
  assert.equal(runSummary.chapterRows[1].active, true);

  p1Run.status = 'PAUSED';
  assert.equal(deriveNovelDashboardSummary(runningProj).actionMode, 'paused');

  p1Run.status = 'ERROR';
  p1Run.error_message = 'Network failure';
  const errSummary = deriveNovelDashboardSummary(runningProj);
  assert.equal(errSummary.actionMode, 'error');
  assert.equal(errSummary.shortStatusMessage, 'Network failure');

  p1Run.status = 'COMPLETED';
  const doneSummary = deriveNovelDashboardSummary(runningProj);
  assert.equal(doneSummary.actionMode, 'complete');
  assert.equal(doneSummary.progressPercent, 100);
});

test('deriveNovelDashboardSummary keeps Blueprint review stage below 100% when 0 chapters are written', () => {
  const bpProj = createEmptyProject('PROJECT_BP', 'Blueprint Review Story');
  bpProj.story_bible.premise = 'A detective searches an old library in Yangon.';
  bpProj.story_blueprint = {
    blueprint_id: 'BP_001',
    status: 'under_review',
    current_version_number: 1,
    approved_version_number: null,
    approved_version_id: null,
    approved_content_hash: null,
    approved_at: null,
    rejection_reason: null,
    updated_at: '2026-11-28T00:00:00.000Z',
    source_tag: 'AI GENERATED',
    affected_approved_chapter_ids: [],
    main_story_info: {
      title: 'Blueprint Review Story',
      genre: ['Mystery'],
      theme: ['Memory'],
      premise: 'A hidden diary alters history.',
      tone: 'Noir',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third Limited',
      language: 'Burmese',
      target_audience: 'Adult',
    },
    story_structure: {
      opening_hook: 'Hook',
      inciting_incident: 'Incident',
      first_turning_point: 'Turn 1',
      rising_action: 'Rising',
      midpoint_shift: 'Midpoint',
      complications_escalation: 'Escalation',
      dark_night_all_is_lost: 'Dark night',
      climax: 'Climax',
      falling_action: 'Falling',
      resolution: 'Resolution',
      ending_impact: 'Impact',
    },
    character_architecture: [],
    world_building: {
      setting_and_era: 'Yangon · 1998 Monsoon',
      locations: [],
      rules_and_constraints: [],
      atmosphere_and_culture: 'Atmospheric rain',
      important_objects: [],
    },
    plot_architecture: {
      central_conflict: 'Truth vs silence',
      main_plot: 'Investigation',
      subplots: [],
      major_twists: [],
      foreshadowing_seeds: [],
      mystery_payoffs: [],
    },
    ending_architecture: {
      ending_type: 'Bittersweet',
      planned_ending: 'Archive revealed',
      climax_payoff: 'Confrontation',
      final_character_states: [],
      final_emotional_resonance: 'Poignant',
    },
    chapter_outlines: [
      {
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'Chapter 1',
        objective: 'Open mystery',
        key_turning_point: 'Discovery',
        estimated_parts_count: 1,
        planned_parts: [],
        status: 'not_started',
        approval_status: 'not_required',
      },
    ],
    versions: [],
  };
  bpProj.chapter_outline = bpProj.story_blueprint!.chapter_outlines;
  bpProj.process_architecture!.process_01_status = 'awaiting_approval';
  bpProj.process_architecture!.process_01_run!.status = 'AWAITING_USER_APPROVAL';

  const summary = deriveNovelDashboardSummary(bpProj);
  assert.equal(summary.isBlueprintReviewReady, true);
  assert.equal(summary.isComplete, false);
  assert.ok(summary.progressPercent < 100);
});
