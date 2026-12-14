import assert from 'node:assert/strict';
import test from 'node:test';
import {
  approvePartTransaction,
  applyPartDraft,
  canApproveShot,
  createBlankScene,
  createBlankShot,
  createEmptyProject,
  normalizeProject,
  type PartPayload,
} from './studioEngine';

test('new workflow projects start as production local workspaces', () => {
  const project = createEmptyProject('LOCAL_001', 'Local Workspace');
  assert.equal('demo_mode' in project, false);
  assert.equal(project.project_mode, 'production');
  assert.equal(project.story_concept.source_tag, 'USER INPUT');
});

test('legacy persisted project settings remain production-only', () => {
  const legacyProject = {
    ...createEmptyProject('LOCAL_002', 'Restored Workspace'),
    project_mode: 'production' as const,
    demo_mode: true,
  } as Parameters<typeof normalizeProject>[0];
  const project = normalizeProject(legacyProject);
  assert.equal(project.project_mode, 'production');
  assert.equal('demo_mode' in project, false);
});

test('shot approval fails closed for stale canon, stale parent scenes, and unresolved critical continuity findings', () => {
  const project = createEmptyProject('SHOT_GATE_001', 'Shot Gate');
  const scene = createBlankScene(project, 'CH_001');
  scene.scene_id = 'SCENE_GATE_001';
  const shot = createBlankShot(project, scene.scene_id);
  shot.shot_id = 'SHOT_GATE_001';
  project.scenes = [scene];
  project.shots = [shot];

  assert.equal(canApproveShot(project, shot.shot_id).allowed, true);

  project.shots[0].stale_against_blueprint = true;
  project.shots[0].stale_reason = 'Approved canon changed.';
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /Approved canon changed/);

  project.shots[0].stale_against_blueprint = false;
  project.shots[0].stale_reason = null;
  project.scenes[0].stale_against_blueprint = true;
  project.scenes[0].stale_reason = 'Parent scene requires revalidation.';
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /Parent scene requires revalidation/);

  project.scenes[0].stale_against_blueprint = false;
  project.scenes[0].stale_reason = null;
  project.cinematic_intelligence = {
    schema_version: '1.0',
    generated_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    environments: [],
    initial_character_states: [],
    props: [],
    prop_changes: [],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [{
      finding_id: 'FIND_GATE_001',
      rule_code: 'CHARACTER_TELEPORTATION',
      severity: 'CRITICAL',
      category: 'Position',
      message: 'Unjustified character position jump.',
      affected_scene_id: scene.scene_id,
      affected_shot_id: shot.shot_id,
      affected_character_id: null,
      affected_prop_id: null,
      requires_user_review: true,
      resolved: false,
      suggested_fix: 'Restore the previous end-frame position.',
    }],
    unresolved_ambiguities_count: 1,
    last_validated_at: '2026-12-09T00:00:00.000Z',
  };
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /unresolved critical continuity issue/);

  project.cinematic_intelligence.continuity_findings[0].resolved = true;
  assert.equal(canApproveShot(project, shot.shot_id).allowed, true);
});


test('approved part commits stamp plot-thread introduction and updates with chapter and part provenance', () => {
  const project = createEmptyProject('PART_THREAD_PROVENANCE', 'Part Thread Provenance');
  project.chapters = [{
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'Chapter 1',
    objective: 'Establish the old photograph mystery.',
    status: 'in_progress',
    approval_status: 'pending_user_approval',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: null,
    approved_at: null,
  } as unknown as (typeof project.chapters)[number]];

  const makePartPayload = (
    partNumber: number,
    plotThreadChange: PartPayload['memory_update_proposal']['plot_thread_changes'][number]
  ): PartPayload => ({
    part_number: partNumber,
    title: `Part ${partNumber}`,
    narrative_objective: `Approved objective for Part ${partNumber}`,
    estimated_length: 'Short',
    novel_text: 'မိုးရွာသောညတွင် ဓာတ်ပုံဟောင်းတစ်ပုံကို တွေ့ရှိခဲ့သည်။ '.repeat(5),
    opening_state: 'The archive is quiet.',
    ending_state: `Part ${partNumber} ends with a new clue.`,
    part_summary: `Part ${partNumber} summary.`,
    continuity_report: { status: 'passed', checked_at: null, issues: [] },
    quality_report: {
      score: 90,
      status: 'evaluated',
      overall_result: 'GOOD',
      strengths: [],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: [],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [plotThreadChange],
      location_changes: [],
      object_changes: [],
    },
  });

  const partOneDraft = applyPartDraft(
    project,
    'CH_001',
    makePartPayload(1, {
      action: 'introduce',
      thread_id: 'THREAD_001',
      title: 'The old photograph',
      description: 'A third person appears behind the family.',
      planned_resolution: 'Reveal the identity of the third person.',
    }),
    'generated'
  );
  const partOneApproved = approvePartTransaction(partOneDraft, 'CH_001', 'CH_001_PART_001');
  const introduced = partOneApproved.story_memory.active_plot_threads.find(
    (thread) => thread.thread_id === 'THREAD_001'
  );
  assert.ok(introduced);
  assert.equal(introduced.last_updated_chapter_id, 'CH_001');
  assert.equal(introduced.last_updated_part_id, 'CH_001_PART_001');

  const partTwoDraft = applyPartDraft(
    partOneApproved,
    'CH_001',
    makePartPayload(2, {
      action: 'advance',
      thread_id: 'THREAD_001',
      title: 'The old photograph',
      description: 'The date is written on the back of the photograph.',
      planned_resolution: 'Reveal the identity of the third person.',
    }),
    'generated'
  );
  const partTwoApproved = approvePartTransaction(partTwoDraft, 'CH_001', 'CH_001_PART_002');
  const advanced = partTwoApproved.story_memory.active_plot_threads.find(
    (thread) => thread.thread_id === 'THREAD_001'
  );
  assert.ok(advanced);
  assert.equal(advanced.last_updated_chapter_id, 'CH_001');
  assert.equal(advanced.last_updated_part_id, 'CH_001_PART_002');
  assert.ok(advanced.description.includes('The date is written on the back'));
});
test('approved Part character memory updates resolve by stable ID when the supplied name conflicts', () => {
  const project = createEmptyProject('PART_CHARACTER_ID_LOCK', 'Part Character ID Lock');
  project.chapters = [{
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'Chapter 1',
    objective: 'Test stable character identity.',
    status: 'in_progress',
    approval_status: 'pending_user_approval',
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: null,
    approved_at: null,
  } as unknown as (typeof project.chapters)[number]];

  const makeCharacterState = (
    characterId: string,
    characterName: string
  ): (typeof project.story_memory.character_states)[number] => ({
    character_id: characterId,
    character_name: characterName,
    identity: {
      age: null,
      role: '',
      appearance: '',
      personality: '',
      backstory: '',
      speech_pattern: '',
      arc_goal: '',
    },
    current_state: {
      location_id: null,
      location_name: `${characterName} baseline location`,
      physical_condition: 'Healthy',
      emotional_condition: 'Calm',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: '',
    },
    state_history: [],
  });
  project.story_memory.character_states = [
    makeCharacterState('CHAR_001', 'မေသူ'),
    makeCharacterState('CHAR_002', 'ဦးသိန်း'),
  ];

  const payload: PartPayload = {
    part_number: 1,
    title: 'Part 1',
    narrative_objective: 'Verify the stable character target.',
    estimated_length: 'Short',
    novel_text: 'မိုးရွာသောညတွင် ဓာတ်ပုံဟောင်းတစ်ပုံကို တွေ့ရှိခဲ့သည်။ '.repeat(5),
    opening_state: 'The archive is quiet.',
    ending_state: 'The clue is found.',
    part_summary: 'The clue is found.',
    continuity_report: { status: 'passed', checked_at: null, issues: [] },
    quality_report: {
      score: 90,
      status: 'evaluated',
      overall_result: 'GOOD',
      strengths: [],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: [],
      character_changes: [{
        character_id: 'CHAR_002',
        character_name: 'မေသူ',
        location_id: null,
        location_name: 'Updated by CHAR_002',
        physical_condition: null,
        emotional_condition: 'Updated by CHAR_002',
        new_knowledge: [],
        new_possessions: [],
        removed_possessions: [],
        clothing: null,
        relationship_updates: [],
        visual_change_note: null,
      }],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
  };

  const draft = applyPartDraft(project, 'CH_001', payload, 'generated');
  const approved = approvePartTransaction(draft, 'CH_001', 'CH_001_PART_001');
  const firstCharacter = approved.story_memory.character_states.find(
    (character) => character.character_id === 'CHAR_001'
  );
  const secondCharacter = approved.story_memory.character_states.find(
    (character) => character.character_id === 'CHAR_002'
  );
  assert.ok(firstCharacter);
  assert.ok(secondCharacter);
  assert.equal(firstCharacter.current_state.location_name, 'မေသူ baseline location');
  assert.equal(firstCharacter.current_state.emotional_condition, 'Calm');
  assert.equal(secondCharacter.current_state.location_name, 'Updated by CHAR_002');
  assert.equal(secondCharacter.current_state.emotional_condition, 'Updated by CHAR_002');
});

