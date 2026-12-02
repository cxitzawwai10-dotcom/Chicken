import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildProductionSceneGroups,
  buildShotQualityAndContinuitySummary,
  computeProductionOverviewMetrics,
  computeProductionQualityBreakdown,
  deriveProductionWorkspaceStages,
  formatProductionSaveStatus,
  mapPipelineStageToSection,
  resolveProductionWorkflowStatusText,
} from './productionWorkspace.ts';
import { createEmptyProject } from './studioEngine.ts';
import { buildCharacterIdentityLock } from './characterIdentity.ts';
import type { ShotRecord } from './types.ts';
import { syncProcess01ApprovalSnapshotToProcess02 } from './twoStageProcess.ts';

test('deriveProductionWorkspaceStages marks locked stages honestly when Process 02 gate is closed', () => {
  const project = createEmptyProject('PROD_TEST_01', 'Locked Production');
  const stages = deriveProductionWorkspaceStages(project, 'cinematic_dashboard');

  assert.equal(stages.find((s) => s.id === 'cinematic_dashboard')?.status, 'active');
  assert.equal(stages.find((s) => s.id === 'screenplay')?.status, 'locked');
  assert.equal(stages.find((s) => s.id === 'scenes')?.status, 'locked');
  assert.equal(stages.find((s) => s.id === 'shots')?.status, 'locked');
  assert.equal(stages.find((s) => s.id === 'export')?.status, 'locked');
});

test('computeProductionOverviewMetrics computes accurate counts without fabrication', () => {
  const project = createEmptyProject('PROD_TEST_02', 'Yangon Nocturne');
  project.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Rain',
      objective: 'Open',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Opening',
          narrative_objective: 'Mood',
          version_id: 'VER_001',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မိုးရွာသော ညတစ်ညတွင် မင်းထက်သည် လမ်းမပေါ်သို့ ထွက်လာခဲ့သည်။',
          opening_state: '',
          ending_state: '',
          part_summary: 'Summary',
          estimated_length: '50 words',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 90,
            status: 'evaluated',
            overall_result: 'PASS',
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
      chapter_summary: 'Summary',
      chapter_ending: 'End',
      approved_version_id: 'VER_001',
      approved_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.complete_novel_review.approval_status = 'approved';
  const synced = syncProcess01ApprovalSnapshotToProcess02(project);
  synced.scenes = [
    {
      scene_id: 'SC_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: 'CH_001_PART_001',
      scene_title: 'Rainy Street',
      location: 'Pansodan Street',
      interior_or_exterior: 'EXT',
      day_or_night: 'NIGHT',
      characters: ['Min Htet'],
      action: 'Min Htet steps under a neon awning.',
      dialogue: [],
      emotional_tone: 'Tense',
      scene_description: 'Rainy street',
      approval_status: 'approved',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  synced.shots = [
    {
      shot_id: 'SH_001',
      scene_id: 'SC_001',
      shot_number: 1,
      shot_duration: '6s',
      shot_type: 'Wide Shot',
      camera_angle: 'Eye Level',
      camera_movement: 'Slow Push In',
      lens: '35mm',
      composition: 'Rule of thirds',
      character_position: 'Center',
      character_action: 'Steps forward',
      facial_expression: 'Alert',
      environment: 'Pansodan Street',
      lighting: 'Neon rain',
      color_palette: 'Amber & Slate',
      first_frame_prompt: 'Opening rainy frame',
      last_frame_prompt: 'Closing rainy frame',
      motion_prompt: 'Camera pushes slowly',
      dialogue: '',
      voice_direction: '',
      sound_effects: 'Raindrops',
      ambient_sound: 'Distant traffic',
      background_music: 'Low noir cello',
      negative_prompt: 'blur',
      continuity_notes: 'Wet trench coat',
      start_frame_state_id: 'FS_SH_001_START',
      end_frame_state_id: 'FS_SH_001_END',
      approval_status: 'approved',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];

  const metrics = computeProductionOverviewMetrics(synced);
  assert.equal(metrics.entryGateUnlocked, true);
  assert.equal(metrics.totalScenes, 1);
  assert.equal(metrics.approvedScenes, 1);
  assert.equal(metrics.totalShots, 1);
  assert.equal(metrics.approvedShots, 1);
  assert.equal(metrics.threeBoxReadyShots, 1);
  assert.equal(metrics.totalPromptBoxes, 3);
  assert.equal(metrics.startEndPairsCount, 1);

  const shotSummary = buildShotQualityAndContinuitySummary(synced.shots[0], synced);
  assert.equal(shotSummary.qualityStatus, 'passed');
  assert.equal(shotSummary.threeBoxesComplete, true);
  assert.equal(shotSummary.hasStartEndPair, true);
});

test('buildShotQualityAndContinuitySummary surfaces critical findings and incomplete boxes accurately', () => {
  const project = createEmptyProject('PROD_TEST_03', 'Audit Test');
  project.scenes = [
    {
      scene_id: 'SC_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: null,
      scene_title: 'Office',
      location: 'Office',
      interior_or_exterior: 'INT',
      day_or_night: 'NIGHT',
      characters: ['Su'],
      action: 'Checks desk',
      dialogue: [],
      emotional_tone: 'Quiet',
      scene_description: 'Office',
      approval_status: 'approved',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.shots = [
    {
      shot_id: 'SH_001',
      scene_id: 'SC_001',
      shot_number: 1,
      shot_duration: '5s',
      shot_type: 'Medium Shot',
      camera_angle: 'Eye Level',
      camera_movement: 'Static',
      lens: '50mm',
      composition: 'Centered',
      character_position: 'Desk',
      character_action: 'Looks down',
      facial_expression: 'Concerned',
      environment: 'Office',
      lighting: 'Desk lamp',
      color_palette: 'Warm tungsten',
      first_frame_prompt: 'Opening desk frame',
      last_frame_prompt: '',
      motion_prompt: 'Slow pan',
      dialogue: '',
      voice_direction: '',
      sound_effects: '',
      ambient_sound: '',
      background_music: '',
      negative_prompt: '',
      continuity_notes: '',
      approval_status: 'pending_user_approval',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.cinematic_intelligence = {
    schema_version: '1.0',
    generated_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    environments: [],
    initial_character_states: [],
    props: [],
    prop_changes: [],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [
      {
        finding_id: 'FIND_001',
        rule_code: 'CHARACTER_TELEPORTATION',
        severity: 'CRITICAL',
        category: 'Position',
        message: 'Character moved without door beat.',
        affected_scene_id: 'SC_001',
        affected_shot_id: 'SH_001',
        affected_character_id: null,
        affected_prop_id: null,
        requires_user_review: true,
        resolved: false,
        suggested_fix: 'Add doorway transition beat.',
      },
    ],
    unresolved_ambiguities_count: 1,
    last_validated_at: '2026-01-01T00:00:00.000Z',
  };

  const summary = buildShotQualityAndContinuitySummary(project.shots[0], project);
  assert.equal(summary.qualityStatus, 'failed');
  assert.equal(summary.criticalFindingsCount, 1);
  assert.equal(summary.threeBoxesComplete, false);
  assert.equal(summary.populatedBoxesCount, 2);

  assert.equal(resolveProductionWorkflowStatusText(project).tone, 'locked');
  assert.equal(formatProductionSaveStatus(true).label, 'Unsaved local edits');
});

test('buildProductionSceneGroups and computeProductionQualityBreakdown return accurate grouped stats and audit breakdown', () => {
  const project = createEmptyProject('PROD_TEST_04', 'Grouped Studio');
  project.scenes = [
    {
      scene_id: 'SC_001',
      scene_number: 1,
      source_chapter_id: 'CH_001',
      source_part_id: null,
      scene_title: 'Teashop',
      location: 'Sule Teashop',
      interior_or_exterior: 'INT',
      day_or_night: 'DAWN',
      characters: ['Kyaw Zin'],
      action: 'Sits by the window.',
      dialogue: [],
      emotional_tone: 'Reflective',
      scene_description: 'Morning mist',
      approval_status: 'approved',
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];
  project.shots = [
    {
      shot_id: 'SH_001',
      scene_id: 'SC_001',
      shot_number: 1,
      shot_duration: '5s',
      shot_type: 'Wide',
      camera_angle: 'Eye Level',
      camera_movement: 'Static',
      lens: '35mm',
      composition: 'Rule of thirds',
      character_position: 'Left table',
      character_action: 'Holds cup',
      facial_expression: 'Calm',
      environment: 'Sule Teashop',
      lighting: 'Soft dawn',
      color_palette: 'Amber mist',
      first_frame_prompt: 'Opening cup frame',
      last_frame_prompt: 'Closing window frame',
      motion_prompt: 'Gentle steam drifts',
      dialogue: '',
      voice_direction: '',
      sound_effects: 'Clink',
      ambient_sound: 'Morning street',
      background_music: 'Soft piano',
      negative_prompt: 'blur',
      continuity_notes: 'Blue jacket',
      start_frame_state_id: 'FS_SH_001_START',
      end_frame_state_id: 'FS_SH_001_END',
      approval_status: 'approved',
      updated_at: '2026-01-01T00:00:00.000Z',
    },
  ];

  const groups = buildProductionSceneGroups(project);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].shots.length, 1);
  assert.equal(groups[0].approvedShotsCount, 1);
  assert.equal(groups[0].threeBoxReadyCount, 1);
  assert.equal(groups[0].startEndPairsCount, 1);

  const breakdown = computeProductionQualityBreakdown(project);
  assert.equal(breakdown.passedShotsCount, 1);
  assert.equal(breakdown.failedShotsCount, 0);
  assert.equal(breakdown.overallStatus, 'passed');

  assert.equal(mapPipelineStageToSection('converting_novel_into_screenplay'), 'screenplay');
  assert.equal(mapPipelineStageToSection('breaking_down_scenes'), 'scenes');
  assert.equal(mapPipelineStageToSection('generating_first_frame_prompts'), 'shots');
  assert.equal(mapPipelineStageToSection('final_output_ready'), 'export');
});



test('shot quality audit blocks canonical identity/voice gaps and wrong character assignments', () => {
  const project = createEmptyProject('PROD_IDENTITY_AUDIT', 'Identity Audit');
  project.characters = [{
    character_id: 'CHAR_001', character_name: 'Su',
    identity: { age: '28', role: 'lead', appearance: 'short black hair', personality: 'quiet', backstory: '', speech_pattern: 'soft measured voice', arc_goal: 'find truth' },
    current_state: { location_id: null, location_name: 'Office', physical_condition: 'healthy', emotional_condition: 'calm', knowledge: [], relationships: [], possessions: [], clothing: 'blue coat' },
    state_history: [],
  }];
  project.scenes = [{
    scene_id: 'SC_ID', scene_number: 1, source_chapter_id: 'CH_001', source_part_id: null,
    scene_title: 'Office', location: 'Office', interior_or_exterior: 'INT', day_or_night: 'NIGHT',
    characters: ['Su'], character_ids: ['CHAR_001'], action: 'Waits', dialogue: [], emotional_tone: 'Tense',
    scene_description: 'A quiet office', approval_status: 'approved', created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
  }];
  const shot: ShotRecord = {
    shot_id: 'SH_ID', scene_id: 'SC_ID', character_ids: ['CHAR_001'], shot_number: 1, shot_duration: '5s',
    shot_type: 'Medium Shot', camera_angle: 'Eye Level', camera_movement: 'Static', lens: '50mm', composition: 'Centered',
    character_position: 'Center', character_action: 'Waits', facial_expression: 'Concerned', environment: 'Office', lighting: 'Soft lamp',
    color_palette: 'Warm', first_frame_prompt: 'A detailed opening frame showing Su in the office.',
    last_frame_prompt: 'A detailed closing frame showing Su turning toward the door.',
    motion_prompt: '0s-2s: Su waits. 2s-5s: Su turns toward the door.', dialogue: '', voice_direction: 'Soft measured voice',
    sound_effects: 'Clock tick', ambient_sound: 'Quiet room tone', background_music: 'Low strings', negative_prompt: 'No face changes',
    continuity_notes: 'Maintain blue coat', approval_status: 'approved' as const, updated_at: '2026-01-01T00:00:00.000Z',
  };
  project.shots = [shot];
  const missingLock = buildShotQualityAndContinuitySummary(shot, project);
  assert.equal(missingLock.qualityStatus, 'warning');
  assert.ok(missingLock.identityWarnings.some((warning) => warning.includes('identity/voice lock')));

  shot.character_identity_lock = buildCharacterIdentityLock(project.characters, ['CHAR_001']);
  project.scenes[0].dialogue = [{ character: 'Su', character_id: 'CHAR_001', line: 'ငါအဆင်သင့်ပဲ။' }];
  shot.dialogue = 'ငါအဆင်သင့်ပဲ။';
  const missingSpeakerId = buildShotQualityAndContinuitySummary(shot, project);
  assert.ok(missingSpeakerId.identityWarnings.some((warning) => warning.includes('Dialogue speaker IDs')));
  shot.dialogue_character_ids = ['CHAR_001'];
  const validSpeakerId = buildShotQualityAndContinuitySummary(shot, project);
  assert.equal(validSpeakerId.identityWarnings.length, 0);

  shot.character_ids = ['CHAR_999'];
  shot.character_identity_lock = '[CHAR_999] Unknown';
  const wrongId = buildShotQualityAndContinuitySummary(shot, project);
  assert.equal(wrongId.qualityStatus, 'warning');
  assert.ok(wrongId.identityWarnings.some((warning) => warning.includes('unknown character ID')));
});
