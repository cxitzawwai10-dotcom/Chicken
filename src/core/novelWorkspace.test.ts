import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeNovelOverviewMetrics,
  deriveNovelWorkspaceStages,
  formatNovelSaveStatus,
  resolveNovelWorkflowStatusText,
} from './novelWorkspace.ts';
import { createEmptyProject } from './studioEngine.ts';

test('deriveNovelWorkspaceStages distinguishes active, completed, pending, and locked stages honestly', () => {
  const project = createEmptyProject('PROJECT_TEST_01', 'Draft Tale');

  const initialStages = deriveNovelWorkspaceStages(project, 'new_story');
  assert.equal(initialStages.find((s) => s.id === 'novel_dashboard')?.status, 'pending');
  assert.equal(initialStages.find((s) => s.id === 'new_story')?.status, 'active');
  assert.equal(initialStages.find((s) => s.id === 'architect')?.status, 'pending');
  assert.equal(initialStages.find((s) => s.id === 'bible')?.status, 'pending');
  assert.equal(initialStages.find((s) => s.id === 'novel')?.status, 'locked');

  project.story_input.raw_idea = 'A Burmese noir mystery in Yangon.';
  project.story_bible.premise = 'A detective uncovers a neon syndicate.';
  project.workflow.architecture_approved = true;
  project.workflow.outline_approved = true;
  project.characters.push({
    character_id: 'CHAR_001',
    character_name: 'Min Htet',
    identity: {
      age: '34',
      role: 'Protagonist',
      appearance: 'Trench coat',
      personality: 'Stoic',
      backstory: 'Ex-inspector',
      speech_pattern: 'Direct',
      arc_goal: 'Find the truth',
    },
    current_state: {
      location_id: null,
      location_name: 'Yangon',
      physical_condition: 'Healthy',
      emotional_condition: 'Focused',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: 'Coat',
    },
    state_history: [],
  });

  const unlockedStages = deriveNovelWorkspaceStages(project, 'novel');
  assert.equal(unlockedStages.find((s) => s.id === 'new_story')?.status, 'completed');
  assert.equal(unlockedStages.find((s) => s.id === 'architect')?.status, 'completed');
  assert.equal(unlockedStages.find((s) => s.id === 'bible')?.status, 'completed');
  assert.equal(unlockedStages.find((s) => s.id === 'novel')?.status, 'active');
});

test('computeNovelOverviewMetrics extracts only real project data without fabrication', () => {
  const project = createEmptyProject('PROJECT_TEST_02', 'မိုးသက်လေနှင်ရာ');
  project.project.genre = ['Noir', 'Mystery'];
  project.story_input.genre = 'Mystery, Drama';
  project.story_input.setting_and_era = 'Yangon, 1998';
  project.story_bible.premise = 'Rainy night secrets along Pansodan Street.';
  project.story_bible.tone = 'Moody & Atmospheric';
  project.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'The Rain',
      objective: 'Introduce protagonist',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Opening',
          narrative_objective: 'Set mood',
          version_id: 'VER_001',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မိုးရွာသော ညတစ်ညတွင် ရန်ကုန်မြို့လမ်းမများသည် တိတ်ဆိတ်နေသည်။',
          opening_state: '',
          ending_state: '',
          part_summary: '',
          estimated_length: '50 words',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 88,
            status: 'evaluated',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
            overall_result: 'PASS',
          },
          memory_update_proposal: {
            character_changes: [],
            new_facts: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          versions: [],
          approved_at: '2026-01-01T00:00:00.000Z',
        },
      ],
      chapter_summary: 'Summary',
      chapter_ending: 'End',
      approved_version_id: 'VER_001',
      approved_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.complete_novel_review.approval_status = 'approved';

  const metrics = computeNovelOverviewMetrics(project);
  assert.equal(metrics.title, 'မိုးသက်လေနှင်ရာ');
  assert.deepEqual(metrics.genres, ['Mystery', 'Drama', 'Noir']);
  assert.equal(metrics.settingAndEra, 'Yangon, 1998');
  assert.equal(metrics.chaptersCount, 1);
  assert.equal(metrics.approvedChaptersCount, 1);
  assert.equal(metrics.partsCount, 1);
  assert.equal(metrics.approvedPartsCount, 1);
  assert.ok(metrics.writtenCharsCount > 20);
  assert.equal(metrics.statusLabel, 'Novel Approved');
  assert.equal(metrics.statusTone, 'completed');
});

test('formatNovelSaveStatus and resolveNovelWorkflowStatusText report honest state', () => {
  const dirtyStatus = formatNovelSaveStatus(true, '2026-01-01T00:00:00.000Z');
  assert.equal(dirtyStatus.label, 'Unsaved local edits');
  assert.equal(dirtyStatus.tone, 'dirty');

  const cleanStatus = formatNovelSaveStatus(false, null);
  assert.equal(cleanStatus.label, 'Saved');
  assert.equal(cleanStatus.tone, 'saved');

  const project = createEmptyProject('PROJECT_TEST_03', 'Status Test');
  assert.equal(resolveNovelWorkflowStatusText(project).label, 'Draft');
});
