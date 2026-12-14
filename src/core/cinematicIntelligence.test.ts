import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import type { NovelProject, SceneRecord, StoryInputForm, StoryIdeaItem, StoryConceptState } from './types';
import {
  applyCinematicIntelligenceToScenesAndShots,
  buildCinematicIntelligenceFromProject,
  createEmptyCinematicIntelligence,
  decomposeProseActionToAtomicBeats,
  validateCinematicContinuity,
} from './cinematicIntelligence';
import {
  approveCompleteNovelTransaction,
  createEmptyProject,
  updateCinematicIntelligenceTransaction,
} from './studioEngine';
import { runCinematicProductionPipeline, type PipelineAiGenerators } from './autoPipeline';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially } from './testHelpers';
import { getProcessExecutionState } from './twoStageProcess';
import {
  createDefaultVisualStyleConfig,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';
import type { CinematicIntelligenceData, FrameVisualState, ShotRecord } from './types';

function makeTestShot(overrides: Partial<ShotRecord> = {}): ShotRecord {
  return {
    shot_id: 'SH_TEST_1',
    scene_id: 'SC_TEST_1',
    shot_number: 1,
    shot_duration: '4s',
    shot_type: 'Medium Shot',
    camera_angle: 'Eye-level',
    lens: '35mm Anamorphic',
    camera_movement: 'Slow dolly',
    composition: 'Balanced medium frame',
    lighting: 'Warm amber lamp lighting',
    color_palette: 'Black & gold',
    environment: 'Study Room',
    character_position: 'beside_table',
    character_action: 'Pauses beside the wooden desk',
    facial_expression: 'Alert',
    dialogue: '',
    voice_direction: 'Natural',
    sound_effects: 'Ambient stillness',
    ambient_sound: 'Clock ticking',
    background_music: 'Low underscore',
    negative_prompt: 'blurry, extra limbs',
    continuity_notes: 'Keep coat and desk props intact',
    first_frame_prompt: 'Medium shot in Study Room beside table',
    last_frame_prompt: 'Medium shot closing pose in Study Room',
    motion_prompt: 'Smooth continuous motion across Study Room',
    source_tag: 'USER INPUT',
    approval_status: 'approved',
    updated_at: '2026-11-20T00:00:00.000Z',
    ...overrides,
  };
}

function makeTestScene(id = 'SC_TEST_1', location = 'Study Room'): SceneRecord {
  return {
    scene_id: id,
    source_chapter_id: 'CH_001',
    source_part_id: 'P_1',
    scene_number: 1,
    scene_title: location,
    location,
    interior_or_exterior: 'INT',
    day_or_night: 'NIGHT',
    characters: ['Kyaw Min', 'Su Su'],
    scene_description: `Action inside ${location}`,
    action: `Character moves naturally inside ${location}`,
    dialogue: [],
    emotional_tone: 'Focused',
    approval_status: 'approved',
    created_at: '2026-11-20T00:00:00.000Z',
    updated_at: '2026-11-20T00:00:00.000Z',
  };
}


/** Test-only live-generator boundary: deterministic fixtures injected through aiGenerators. */
function createTestAiGenerators(): Partial<PipelineAiGenerators> {
  const template = createProductionSampleStudioProject('AI_GENERATOR_FIXTURE');
  return {
    generateStoryIdeas: mock.fn<NonNullable<PipelineAiGenerators['generateStoryIdeas']>>((_project: NovelProject, hint?: string): StoryIdeaItem[] => [{
      idea_id: 'IDEA_TEST_001', title: hint?.trim() || 'The Yangon Film Mystery',
      genre: 'Mystery', main_theme: 'Truth and memory',
      core_premise: 'An archivist discovers a hidden truth inside an old film reel.',
      main_character_concept: 'A careful Yangon archivist',
      central_conflict: 'Uncovering the truth without destroying the evidence',
      unique_hook: 'A damaged film reel contains a second story',
      short_synopsis: 'An old film reel changes an archivist’s understanding of the past.',
      cinematic_appeal: 'Rain-soaked Yangon streets and amber-lit archives',
      setting_and_era: 'Yangon, 1998', planned_ending: 'The truth is revealed',
      is_favorite: true, approval_status: 'approved', source_tag: 'USER INPUT',
      created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z',
    }]),
    interpretStoryInput: mock.fn((input: StoryInputForm) => ({
      extracted_title: input.title || 'The Yangon Film Mystery',
      extracted_genres: input.genre ? [input.genre] : ['Mystery'],
      extracted_setting: input.setting_and_era || 'Yangon, 1998',
      extracted_themes: input.theme ? [input.theme] : ['Truth and memory'],
      extracted_characters: input.main_characters ? [input.main_characters] : ['Ko Thet Naing'],
      extracted_conflict: input.central_conflict || 'Uncovering the truth',
      extracted_ending: input.planned_ending || 'The truth is revealed',
      user_defined_facts: [], ai_suggestions: [], contradictions_detected: [],
      initial_story_concept: input.raw_idea || 'An archivist discovers a hidden truth.',
      missing_information_report: [], validated_at: '2026-12-01T00:00:00.000Z',
    })),
    generateStoryConcept: mock.fn<NonNullable<PipelineAiGenerators['generateStoryConcept']>>((project: NovelProject): StoryConceptState => ({
      concept_summary: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      logline: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      target_tone: project.story_input.tone_and_pov || 'Cinematic literary mystery',
      visual_direction: 'Rain-soaked Yangon streets and warm amber practical lighting',
      approval_status: 'approved', rejection_reason: null, source_tag: 'USER INPUT',
      updated_at: '2026-12-01T00:00:00.000Z',
    })),
    generateFullStoryBlueprint: mock.fn<NonNullable<PipelineAiGenerators['generateFullStoryBlueprint']>>((project: NovelProject): BlueprintPayloadInput => {
      const seeded = structuredClone(project);
      const storyConfig = seeded.my_own_story_config;
      assert.ok(storyConfig);
      if (seeded.characters.length === 0) {
        const profiles = storyConfig.characters_config.profiles;
        seeded.characters = profiles.length > 0
          ? profiles.map((profile, index) => ({
              character_id: profile.profile_id || 'CHAR_TEST_' + (index + 1),
              character_name: profile.name || 'Test Character ' + (index + 1),
              identity: {
                age: profile.age || null, role: 'protagonist',
                appearance: profile.appearance || 'A consistent, recognizable appearance',
                personality: profile.personality || 'Observant and determined',
                backstory: profile.background || 'A local archivist',
                speech_pattern: 'Measured Burmese dialogue',
                arc_goal: profile.character_arc || profile.goals_motivations || 'Discover the truth',
              },
              current_state: {
                location_id: null, location_name: 'Yangon', physical_condition: 'Healthy',
                emotional_condition: 'Focused', knowledge: [], relationships: [],
                possessions: [], clothing: 'Period-appropriate clothing',
              },
              state_history: [],
            }))
          : [{
              character_id: 'CHAR_TEST_001', character_name: 'Ko Thet Naing',
              identity: {
                age: '34', role: 'protagonist', appearance: 'Lean build with a calm expression',
                personality: 'Observant and determined', backstory: 'A Yangon archivist',
                speech_pattern: 'Measured Burmese dialogue', arc_goal: 'Discover the truth',
              },
              current_state: {
                location_id: null, location_name: 'Yangon', physical_condition: 'Healthy',
                emotional_condition: 'Focused', knowledge: [], relationships: [],
                possessions: [], clothing: 'Period-appropriate clothing',
              },
              state_history: [],
            }];
      }
      if (seeded.world.locations.length === 0) {
        const configuredLocations = storyConfig.world_building.locations;
        seeded.world.locations = configuredLocations.length > 0
          ? configuredLocations.map((location, index) => ({
              location_id: location.location_id || 'LOC_CONFIG_' + (index + 1),
              name: location.name,
              atmosphere: location.description || 'Atmospheric story location',
              visual_details: location.description || 'Consistent cinematic location details',
              story_significance: location.description || 'A location defined by the story configuration',
            }))
          : [{
              location_id: 'LOC_TEST_001', name: 'Yangon Film Archive',
              atmosphere: 'Quiet and atmospheric', visual_details: 'Old shelves and warm amber lamps',
              story_significance: 'The central evidence is preserved here',
            }];
      }
      if (seeded.chapter_outline.length === 0) {
        seeded.chapter_outline = [{
          chapter_id: 'CH_001', chapter_number: 1, title: 'The Old Film Reel',
          objective: 'Discover the first clue', key_turning_point: 'The reel contains an unexpected image',
          estimated_parts_count: 1,
          planned_parts: [{
            part_number: 1, title: 'The Archive', narrative_objective: 'Inspect the old film reel',
            expected_characters: seeded.characters.map((character) => character.character_name),
            location_id: seeded.world.locations[0]?.location_id ?? null,
          }],
          status: 'not_started', approval_status: 'pending_user_approval',
        }];
      }
      const blueprint = buildBlueprintFromProjectFields(seeded);
      return {
        main_story_info: blueprint.main_story_info, story_structure: blueprint.story_structure,
        character_architecture: blueprint.character_architecture,
        world_building: blueprint.world_building, plot_architecture: blueprint.plot_architecture,
        ending_architecture: blueprint.ending_architecture, chapter_outlines: blueprint.chapter_outlines,
        source_tag: 'USER INPUT',
      };
    }),
    generateSingleChapterStreamed: mock.fn(async (project: NovelProject, chapterId: string) => {
      const character = project.characters[0]?.character_name || 'the archivist';
      const location = project.world.locations[0]?.name || 'Yangon';
      const prose = character + ' entered ' + location + ' and examined the old film reel. Each frame revealed another detail about the forgotten night. ';
      return {
        chapter_id: chapterId,
        title: project.chapter_outline.find((chapter) => chapter.chapter_id === chapterId)?.title,
        novel_text: prose.repeat(12),
        chapter_summary: 'The archivist discovers the first clue in the old film reel.',
        chapter_ending: 'A hidden image reveals the next step.',
      };
    }),
    convertChapterToScenes: mock.fn((project: NovelProject, chapterId: string) => {
      const partId = project.chapters.find((chapter) => chapter.chapter_id === chapterId)?.parts[0]?.part_id ?? (chapterId + '_PART_001');
      return template.scenes.map((scene) => ({
        ...scene, source_chapter_id: chapterId, source_part_id: partId,
      }));
    }),
    generateShotsForScene: mock.fn((_project: NovelProject, scene: SceneRecord) =>
      template.shots.filter((shot) => shot.scene_id === scene.scene_id)
        .map((shot) => ({ ...shot, scene_id: scene.scene_id }))
    ),
  };
}

test('Scenario 1: Seated character stands up, walks to door, opens door, and exits room sequentially without skipping beats', () => {
  const { sequence, beats } = decomposeProseActionToAtomicBeats(
    'Stands up, walks to the door, opens door, and exits room',
    {
      actionId: 'ACT_STAND_EXIT',
      characterId: 'CHAR_1',
      characterName: 'Kyaw Min',
      environmentId: 'ENV_1',
      initialPose: 'seated',
      initialPosition: 'at_chair',
      doorId: 'main_door',
    }
  );

  assert.equal(beats.length, 4);
  assert.equal(sequence.beat_ids.length, 4);
  assert.equal(beats[0].requires_starting_pose, 'seated');
  assert.equal(beats[0].character_post_state?.pose, 'standing');
  assert.equal(beats[1].required_previous_action_id, beats[0].beat_id);
  assert.equal(beats[2].door_state_change?.to_state, 'open');
  assert.equal(beats[3].requires_open_door_id, 'main_door');
  assert.equal(beats[3].character_post_state?.present_in_environment, false);

  const validData: CinematicIntelligenceData = {
    ...createEmptyCinematicIntelligence(),
    environments: [
      {
        environment_id: 'ENV_1',
        location_id: 'LOC_1',
        scene_id: 'SC_TEST_1',
        name: 'Study Room',
        room_layout: 'Chair center, door rear',
        furniture: ['Chair'],
        background_objects: ['Lamp'],
        lighting_conditions: 'Warm lamp',
        environmental_details: 'Quiet study',
        must_remain_present_objects: ['Lamp'],
        door_states: { main_door: 'closed' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CS_1',
        character_id: 'CHAR_1',
        character_name: 'Kyaw Min',
        environment_id: 'ENV_1',
        position: 'at_chair',
        body_orientation: 'facing_table',
        pose: 'seated',
        clothing: 'Dark linen coat',
        appearance: 'Sharp eyes',
        facial_expression: 'Focused',
        held_prop_ids: [],
        physical_condition: 'Steady',
        present_in_environment: true,
      },
    ],
    action_sequences: [sequence],
    action_beats: beats,
  };

  const validFindings = validateCinematicContinuity(validData);
  assert.equal(validFindings.filter((f) => f.severity === 'CRITICAL').length, 0);

  // Negative check: skipping the stand-up beat triggers SUDDEN_POSE_CHANGE
  const skippedStand = decomposeProseActionToAtomicBeats('Walks to the door', {
    actionId: 'ACT_SKIP_STAND',
    characterId: 'CHAR_1',
    characterName: 'Kyaw Min',
    environmentId: 'ENV_1',
    initialPose: 'seated',
    initialPosition: 'at_chair',
  });
  const invalidFindings = validateCinematicContinuity({
    ...validData,
    action_sequences: [skippedStand.sequence],
    action_beats: skippedStand.beats,
  });
  assert.ok(invalidFindings.some((f) => f.rule_code === 'SUDDEN_POSE_CHANGE'));
});

test('Scenario 2: Character picks up cup, drinks, and puts cup back with valid prop states (and catches drinking without pick-up)', () => {
  const { sequence, beats } = decomposeProseActionToAtomicBeats(
    'Picks up the brass cup, drinks tea, and puts it back on the table',
    {
      actionId: 'ACT_CUP',
      characterId: 'CHAR_1',
      characterName: 'Kyaw Min',
      environmentId: 'ENV_1',
      initialPose: 'standing',
      propIds: ['PROP_CUP'],
      propNameMap: { PROP_CUP: 'Brass Teacup' },
    }
  );

  assert.equal(beats.length, 3);
  assert.equal(beats[0].prop_transitions?.[0].to_state, 'held');
  assert.equal(beats[0].prop_transitions?.[0].to_owner_character_id, 'CHAR_1');
  assert.equal(beats[1].requires_held_prop_id, 'PROP_CUP');
  assert.equal(beats[2].prop_transitions?.[0].to_state, 'placed');
  assert.equal(beats[2].prop_transitions?.[0].to_owner_character_id, null);

  const validData: CinematicIntelligenceData = {
    ...createEmptyCinematicIntelligence(),
    environments: [
      {
        environment_id: 'ENV_1',
        location_id: 'LOC_1',
        scene_id: 'SC_TEST_1',
        name: 'Teahouse',
        room_layout: 'Wooden table',
        furniture: ['Table'],
        background_objects: ['Lantern'],
        lighting_conditions: 'Warm glow',
        environmental_details: 'Morning mist',
        must_remain_present_objects: ['Table'],
        door_states: { main_door: 'open' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CS_1',
        character_id: 'CHAR_1',
        character_name: 'Kyaw Min',
        environment_id: 'ENV_1',
        position: 'beside_table',
        body_orientation: 'facing_table',
        pose: 'standing',
        clothing: 'Brown jacket',
        appearance: 'Neat hair',
        facial_expression: 'Calm',
        held_prop_ids: [],
        physical_condition: 'Steady',
        present_in_environment: true,
      },
    ],
    props: [
      {
        prop_id: 'PROP_CUP',
        name: 'Brass Teacup',
        appearance: 'Engraved teacup',
        initial_location: 'surface_table',
        current_location: 'surface_table',
        environment_id: 'ENV_1',
        owner_character_id: null,
        state: 'placed',
        must_remain_present: true,
      },
    ],
    action_sequences: [sequence],
    action_beats: beats,
  };

  assert.equal(
    validateCinematicContinuity(validData).filter((f) => f.severity === 'CRITICAL').length,
    0
  );

  // Negative check: drinking without picking up triggers MISSING_ACTION_STEP
  const skippedPickup = decomposeProseActionToAtomicBeats('Drinks tea calmly', {
    actionId: 'ACT_NO_PICKUP',
    characterId: 'CHAR_1',
    characterName: 'Kyaw Min',
    environmentId: 'ENV_1',
    propIds: ['PROP_CUP'],
    propNameMap: { PROP_CUP: 'Brass Teacup' },
  });
  const invalidFindings = validateCinematicContinuity({
    ...validData,
    action_sequences: [skippedPickup.sequence],
    action_beats: skippedPickup.beats,
  });
  assert.ok(invalidFindings.some((f) => f.rule_code === 'MISSING_ACTION_STEP'));
});

test('Scenario 3: Character opens door and walks through it (catches closed door traversal)', () => {
  const { sequence, beats } = decomposeProseActionToAtomicBeats(
    'Opens the door and walks through the hallway threshold',
    {
      actionId: 'ACT_DOOR',
      characterId: 'CHAR_1',
      characterName: 'Kyaw Min',
      environmentId: 'ENV_1',
      targetEnvironmentId: 'ENV_HALL',
      targetEnvironmentName: 'Corridor',
      doorId: 'main_door',
    }
  );

  assert.equal(beats.length, 2);
  assert.equal(beats[0].door_state_change?.to_state, 'open');
  assert.equal(beats[1].requires_open_door_id, 'main_door');
  assert.equal(beats[1].character_post_state?.environment_id, 'ENV_HALL');

  const baseData: CinematicIntelligenceData = {
    ...createEmptyCinematicIntelligence(),
    environments: [
      {
        environment_id: 'ENV_1',
        location_id: null,
        scene_id: 'SC_1',
        name: 'Office',
        room_layout: 'Single exit door',
        furniture: ['Desk'],
        background_objects: [],
        lighting_conditions: 'Amber lamp',
        environmental_details: 'Locked door initially',
        must_remain_present_objects: ['Desk'],
        door_states: { main_door: 'closed' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CS_1',
        character_id: 'CHAR_1',
        character_name: 'Kyaw Min',
        environment_id: 'ENV_1',
        position: 'at_doorway',
        body_orientation: 'facing_door',
        pose: 'standing',
        clothing: 'Dark coat',
        appearance: 'Sharp',
        facial_expression: 'Alert',
        held_prop_ids: [],
        physical_condition: 'Steady',
        present_in_environment: true,
      },
    ],
    action_sequences: [sequence],
    action_beats: beats,
  };

  assert.equal(
    validateCinematicContinuity(baseData).filter((f) => f.severity === 'CRITICAL').length,
    0
  );

  // Negative check: walking through closed door without opening triggers MISSING_ACTION_STEP
  const walkClosed = decomposeProseActionToAtomicBeats('Walks through the door', {
    actionId: 'ACT_DOOR_CLOSED',
    characterId: 'CHAR_1',
    environmentId: 'ENV_1',
    doorId: 'main_door',
  });
  const badDoorFindings = validateCinematicContinuity({
    ...baseData,
    action_sequences: [walkClosed.sequence],
    action_beats: walkClosed.beats,
  });
  assert.ok(badDoorFindings.some((f) => f.rule_code === 'MISSING_ACTION_STEP'));
});

test('Scenario 4: Character changing location between shots succeeds across justified scenes and flags CHARACTER_TELEPORTATION on unjustified same-scene jumps', () => {
  const project = createEmptyProject('P_LOC', 'Location Continuity');
  const scenes = [
    makeTestScene('SC_A', 'Study Room'),
    makeTestScene('SC_B', 'Courtyard'),
  ];
  const shots = [
    makeTestShot({ shot_id: 'SH_1', scene_id: 'SC_A', shot_number: 1 }),
    makeTestShot({
      shot_id: 'SH_2',
      scene_id: 'SC_B',
      shot_number: 2,
      environment: 'Courtyard',
    }),
  ];

  const applied = applyCinematicIntelligenceToScenesAndShots(project, scenes, shots);
  assert.equal(applied.shots.length, 2);
  assert.equal(applied.shots[0].start_frame_state_id, 'FSTATE_SH_1_START');
  assert.equal(applied.shots[0].end_frame_state_id, 'FSTATE_SH_1_END');
  assert.equal(applied.shots[1].start_frame_state_id, 'FSTATE_SH_2_START');

  const sh2Start = applied.cinematicIntelligence.frame_states.find(
    (f) => f.frame_state_id === 'FSTATE_SH_2_START'
  );
  assert.ok(sh2Start?.justified_transition_note?.includes('Scene transition'));
  assert.equal(
    applied.cinematicIntelligence.continuity_findings.some(
      (f) => f.rule_code === 'CHARACTER_TELEPORTATION'
    ),
    false
  );

  // Negative check: unjustified same-scene jump between Shot 1 End and Shot 2 Start
  const corruptedIntelligence = structuredClone(applied.cinematicIntelligence);
  const f1End = corruptedIntelligence.frame_states.find((f) => f.frame_state_id === 'FSTATE_SH_1_END');
  const f2Start = corruptedIntelligence.frame_states.find((f) => f.frame_state_id === 'FSTATE_SH_2_START');
  if (f1End && f2Start) {
    f2Start.scene_id = f1End.scene_id;
    f2Start.environment_id = f1End.environment_id;
    f2Start.justified_transition_note = null;
    f2Start.character_states[0].position = 'far_balcony_teleport';
  }
  const teleportFindings = validateCinematicContinuity(corruptedIntelligence, {
    shots: applied.shots,
    scenes,
  });
  assert.ok(teleportFindings.some((f) => f.rule_code === 'CHARACTER_TELEPORTATION'));
});

test('Shot-level canonical cast isolates frame states and action ownership across scene transitions', () => {
  const project = createEmptyProject('P_CAST', 'Scene Cast Isolation');
  const initialStates = [
    {
      state_id: 'CS_A',
      character_id: 'CHAR_A',
      character_name: 'Alpha',
      environment_id: 'ENV_SC_SC_A',
      position: 'left_mark',
      body_orientation: 'facing_forward',
      pose: 'standing',
      clothing: 'Blue coat',
      appearance: 'Short dark hair',
      facial_expression: 'Neutral A',
      held_prop_ids: [],
      physical_condition: 'Steady',
      present_in_environment: true,
    },
    {
      state_id: 'CS_B',
      character_id: 'CHAR_B',
      character_name: 'Beta',
      environment_id: 'ENV_SC_SC_A',
      position: 'right_mark',
      body_orientation: 'facing_forward',
      pose: 'standing',
      clothing: 'Green coat',
      appearance: 'Long dark hair',
      facial_expression: 'Neutral B',
      held_prop_ids: [],
      physical_condition: 'Steady',
      present_in_environment: true,
    },
  ] satisfies CinematicIntelligenceData['initial_character_states'];
  const baseData: CinematicIntelligenceData = {
    ...createEmptyCinematicIntelligence(),
    initial_character_states: initialStates,
  };
  const scenes = [
    { ...makeTestScene('SC_A', 'Archive'), characters: ['Alpha', 'Beta'], character_ids: ['CHAR_A', 'CHAR_B'] },
    { ...makeTestScene('SC_B', 'Courtyard'), characters: ['Alpha', 'Beta'], character_ids: ['CHAR_A', 'CHAR_B'], scene_number: 2 },
  ];
  const shots = [
    makeTestShot({
      shot_id: 'SH_A',
      scene_id: 'SC_A',
      character_ids: ['CHAR_A'],
      character_action: 'Alpha examines the archive ledger',
      facial_expression: 'Focused A',
    }),
    makeTestShot({
      shot_id: 'SH_B',
      scene_id: 'SC_B',
      shot_number: 1,
      character_ids: ['CHAR_B'],
      character_action: 'Beta crosses the courtyard',
      facial_expression: 'Focused B',
    }),
  ];

  const applied = applyCinematicIntelligenceToScenesAndShots(project, scenes, shots, baseData);
  const frameFor = (id: string) =>
    applied.cinematicIntelligence.frame_states.find((frame) => frame.frame_state_id === id);
  const stateFor = (frameId: string, characterId: string) =>
    frameFor(frameId)?.character_states.find((character) => character.character_id === characterId);

  assert.equal(stateFor('FSTATE_SH_A_START', 'CHAR_A')?.present_in_environment, true);
  assert.equal(stateFor('FSTATE_SH_A_START', 'CHAR_B')?.present_in_environment, false);
  assert.equal(stateFor('FSTATE_SH_B_START', 'CHAR_A')?.present_in_environment, false);
  assert.equal(stateFor('FSTATE_SH_B_START', 'CHAR_B')?.present_in_environment, true);
  assert.equal(stateFor('FSTATE_SH_B_START', 'CHAR_A')?.environment_id, 'ENV_SC_SC_A');
  assert.equal(stateFor('FSTATE_SH_B_END', 'CHAR_A')?.facial_expression, 'Focused A');
  assert.equal(
    applied.cinematicIntelligence.action_beats.find((beat) => beat.shot_id === 'SH_B')?.character_id,
    'CHAR_B'
  );
  assert.ok(applied.shots.find((shot) => shot.shot_id === 'SH_B')?.first_frame_prompt.includes('Beta'));
  assert.ok(!applied.shots.find((shot) => shot.shot_id === 'SH_B')?.first_frame_prompt.includes('Alpha'));
});

test('Scenario 5: Prop transferred from one character to another succeeds with hand-off beat and flags UNEXPLAINED_PROP_OWNERSHIP_CHANGE when unexplained', () => {
  const { sequence, beats } = decomposeProseActionToAtomicBeats(
    'Hands the brass key to Su Su',
    {
      actionId: 'ACT_TRANSFER',
      characterId: 'CHAR_1',
      characterName: 'Kyaw Min',
      targetCharacterId: 'CHAR_2',
      targetCharacterName: 'Su Su',
      environmentId: 'ENV_1',
      propIds: ['PROP_KEY'],
      propNameMap: { PROP_KEY: 'Brass Key' },
    }
  );

  assert.equal(beats.length, 1);
  assert.equal(beats[0].requires_held_prop_id, 'PROP_KEY');
  assert.equal(beats[0].prop_transitions?.[0].to_owner_character_id, 'CHAR_2');

  const validTransferData: CinematicIntelligenceData = {
    ...createEmptyCinematicIntelligence(),
    environments: [
      {
        environment_id: 'ENV_1',
        location_id: 'LOC_1',
        scene_id: 'SC_1',
        name: 'Archive Room',
        room_layout: 'Center desk',
        furniture: ['Desk'],
        background_objects: [],
        lighting_conditions: 'Lamp',
        environmental_details: 'Quiet',
        must_remain_present_objects: ['Desk'],
        door_states: { main_door: 'closed' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CS_1',
        character_id: 'CHAR_1',
        character_name: 'Kyaw Min',
        environment_id: 'ENV_1',
        position: 'center_left',
        body_orientation: 'facing_partner',
        pose: 'standing',
        clothing: 'Grey shirt',
        appearance: 'Sharp',
        facial_expression: 'Serious',
        held_prop_ids: ['PROP_KEY'],
        physical_condition: 'Steady',
        present_in_environment: true,
      },
      {
        state_id: 'CS_2',
        character_id: 'CHAR_2',
        character_name: 'Su Su',
        environment_id: 'ENV_1',
        position: 'center_right',
        body_orientation: 'facing_partner',
        pose: 'standing',
        clothing: 'Gold blouse',
        appearance: 'Composed',
        facial_expression: 'Attentive',
        held_prop_ids: [],
        physical_condition: 'Steady',
        present_in_environment: true,
      },
    ],
    props: [
      {
        prop_id: 'PROP_KEY',
        name: 'Brass Key',
        appearance: 'Antique brass key',
        initial_location: 'held_by_CHAR_1',
        current_location: 'held_by_CHAR_1',
        environment_id: 'ENV_1',
        owner_character_id: 'CHAR_1',
        state: 'held',
        must_remain_present: true,
      },
    ],
    action_sequences: [sequence],
    action_beats: beats,
  };

  assert.equal(
    validateCinematicContinuity(validTransferData).filter((f) => f.severity === 'CRITICAL').length,
    0
  );

  // Negative check: prop changes owner across frames with zero transfer beat
  const badOwnerData: CinematicIntelligenceData = {
    ...validTransferData,
    action_sequences: [],
    action_beats: [],
    frame_states: [
      {
        frame_state_id: 'F_1_START',
        shot_id: 'SH_1',
        scene_id: 'SC_1',
        frame_role: 'start',
        environment_id: 'ENV_1',
        lighting_conditions: 'Lamp',
        camera_framing: 'Two-shot',
        character_states: validTransferData.initial_character_states,
        prop_states: [
          {
            prop_id: 'PROP_KEY',
            name: 'Brass Key',
            location: 'held_by_CHAR_1',
            owner_character_id: 'CHAR_1',
            state: 'held',
          },
        ],
        door_states: { main_door: 'closed' },
        must_remain_present_objects: ['Desk'],
        inherited_from_frame_state_id: null,
        justified_transition_note: null,
      },
      {
        frame_state_id: 'F_1_END',
        shot_id: 'SH_1',
        scene_id: 'SC_1',
        frame_role: 'end',
        environment_id: 'ENV_1',
        lighting_conditions: 'Lamp',
        camera_framing: 'Two-shot',
        character_states: validTransferData.initial_character_states,
        prop_states: [
          {
            prop_id: 'PROP_KEY',
            name: 'Brass Key',
            location: 'held_by_CHAR_2',
            owner_character_id: 'CHAR_2',
            state: 'held',
          },
        ],
        door_states: { main_door: 'closed' },
        must_remain_present_objects: ['Desk'],
        inherited_from_frame_state_id: 'F_1_START',
        justified_transition_note: null,
      },
    ],
  };

  const transferFindings = validateCinematicContinuity(badOwnerData);
  assert.ok(transferFindings.some((f) => f.rule_code === 'UNEXPLAINED_PROP_OWNERSHIP_CHANGE'));
});

test('Continuity validator detects clothing, environment, invalid frame handoff, unexpected prop, conflicting shot description, and unresolved ambiguity', () => {
  const base = createEmptyCinematicIntelligence();
  base.environments = [
    {
      environment_id: 'ENV_1',
      location_id: 'LOC_1',
      scene_id: 'SC_1',
      name: 'Hall',
      room_layout: 'Center desk',
      furniture: ['Desk'],
      background_objects: [],
      lighting_conditions: 'Warm',
      environmental_details: 'Even',
      must_remain_present_objects: ['Desk'],
      door_states: { main_door: 'closed' },
    },
  ];
  base.initial_character_states = [
    {
      state_id: 'CS_1',
      character_id: 'CHAR_1',
      character_name: 'Nilar',
      environment_id: 'ENV_1',
      position: 'center',
      body_orientation: 'forward',
      pose: 'standing',
      clothing: '',
      appearance: 'Sharp',
      facial_expression: 'Calm',
      held_prop_ids: [],
      physical_condition: 'Healthy',
      present_in_environment: true,
    },
  ];
  base.frame_states = [
    {
      frame_state_id: 'F_1_END',
      shot_id: 'SH_1',
      scene_id: 'SC_1',
      frame_role: 'end',
      environment_id: 'ENV_1',
      lighting_conditions: 'Warm',
      camera_framing: 'Medium',
      character_states: [
        {
          ...base.initial_character_states[0],
          clothing: 'Emerald jacket',
          pose: 'standing',
          present_in_environment: true,
        },
      ],
      prop_states: [
        {
          prop_id: 'PROP_A',
          name: 'Notebook',
          location: 'surface_table',
          owner_character_id: null,
          state: 'placed',
        },
      ],
      door_states: { main_door: 'closed' },
      must_remain_present_objects: ['Desk'],
      inherited_from_frame_state_id: null,
      justified_transition_note: null,
    },
    {
      frame_state_id: 'F_2_START',
      shot_id: 'SH_2',
      scene_id: 'SC_1',
      frame_role: 'start',
      environment_id: 'ENV_1',
      lighting_conditions: 'Warm',
      camera_framing: 'Medium',
      character_states: [
        {
          ...base.initial_character_states[0],
          clothing: 'Crimson gown',
          pose: 'seated',
          present_in_environment: false,
        },
      ],
      prop_states: [
        {
          prop_id: 'PROP_B',
          name: 'Surprise Dagger',
          location: 'surface_table',
          owner_character_id: null,
          state: 'placed',
        },
      ],
      door_states: { main_door: 'open' },
      must_remain_present_objects: [],
      inherited_from_frame_state_id: 'F_1_END',
      justified_transition_note: null,
    },
  ];

  const findings = validateCinematicContinuity(base, {
    shots: [
      makeTestShot({
        shot_id: 'SH_2',
        scene_id: 'SC_1',
        first_frame_prompt: 'Nilar waits quietly indoors beside the window',
      }),
    ],
  });

  const codes = new Set(findings.map((f) => f.rule_code));
  assert.ok(codes.has('UNRESOLVED_AMBIGUITY'));
  assert.ok(codes.has('CLOTHING_APPEARANCE_INCONSISTENCY'));
  assert.ok(codes.has('INVALID_FRAME_TRANSITION'));
  assert.ok(codes.has('ENVIRONMENT_STATE_INCONSISTENCY'));
  assert.ok(codes.has('UNEXPECTED_PROP_PRESENCE'));
  assert.ok(codes.has('CONFLICTING_SHOT_DESCRIPTION'));
});

test('Process 01 builds Cinematic Intelligence at Stage 6 before AWAITING_USER_APPROVAL, approval locks it cleanly, and manual edits create draft revision', async () => {
  const project = createEmptyProject('P_CINT_E2E', 'Yangon Mirror');
  const aiGenerators = createTestAiGenerators();
  const p1 = await runV5BlueprintAndChaptersSequentially(project, {
    topicHint: 'A clockmaker uncovers a brass chronometer in 1962 Yangon',
    stepDelayMs: 0,
    aiGenerators,
    });

  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(getProcessExecutionState(p1.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.ok(p1.project.cinematic_intelligence);
  assert.ok((p1.project.cinematic_intelligence?.environments.length ?? 0) >= 1);
  assert.ok((p1.project.cinematic_intelligence?.initial_character_states.length ?? 0) >= 1);
  assert.ok((p1.project.cinematic_intelligence?.action_beats.length ?? 0) >= 1);
  assert.ok(
    (getProcessExecutionState(p1.project, 'process_01').intermediate_results?.cinematic_beats_count ?? 0) >= 1
  );

  // Explicit approval locks snapshot with embedded Cinematic Intelligence
  const approved = approveCompleteNovelTransaction(p1.project, 'Verified story bible + cinematic intelligence');
  assert.ok(approved.process_architecture?.process_02_source_snapshot?.cinematic_intelligence);
  const lockedSnapshotId = approved.process_architecture?.process_02_source_snapshot?.snapshot_id;

  // Editing Cinematic Intelligence after approval creates new draft revision while preserving Process 02 locked snapshot
  const updatedIntel = structuredClone(
    approved.cinematic_intelligence || buildCinematicIntelligenceFromProject(approved)
  );
  updatedIntel.environments[0].lighting_conditions = 'Warm amber kerosene lamp glow';
  const revised = updateCinematicIntelligenceTransaction(
    approved,
    updatedIntel,
    'Clarified lighting mood'
  );
  assert.equal(revised.complete_novel_review.approval_status, 'pending_user_approval');
  assert.equal(revised.process_architecture?.process_02_source_snapshot?.snapshot_id, lockedSnapshotId);

  // Re-approve before Process 02 and run Process 02 cleanly
  const reapproved = approveCompleteNovelTransaction(revised, 'Updated lighting approved');
  const p2 = await runCinematicProductionPipeline(reapproved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators,
    });
  assert.equal(p2.completed, true);
  assert.ok((p2.project.cinematic_intelligence?.frame_states.length ?? 0) >= p2.project.shots.length * 2);
  for (const shot of p2.project.shots) {
    assert.ok(shot.start_frame_state_id);
    assert.ok(shot.end_frame_state_id);
    assert.ok((shot.action_sequence_ids?.length ?? 0) >= 1);
  }
});

test('Auto-repaired door-opening beats sync into Box 3 motion_prompt and continuitySettings flags control decomposition/validation', () => {
  const project = createEmptyProject('P_CINT_SYNC', 'Door Continuity Sync');
  project.characters = [
    {
      character_id: 'CHAR_SYNC_1',
      character_name: 'Ko Min',
      identity: {
        age: '34',
        role: 'protagonist',
        appearance: 'Lean build with silver watch',
        personality: 'Calm',
        backstory: 'Former archivist',
        speech_pattern: 'Measured',
        arc_goal: 'Uncovers truth',
      },
      current_state: {
        location_id: null,
        location_name: 'Study Room',
        physical_condition: 'Steady',
        emotional_condition: 'Focused',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: 'Charcoal trench coat',
      },
      state_history: [],
    },
  ];

  const scenes = [makeTestScene('SC_DOOR', 'Study Room')];
  const baseShots = [
    makeTestShot({
      shot_id: 'SH_DOOR_1',
      scene_id: 'SC_DOOR',
      shot_number: 1,
      character_action: 'Walks through the doorway into the corridor',
      motion_prompt: 'Protagonist moves through doorway',
    }),
  ];

  // Seed intelligence where character is seated and main_door is closed
  const seeded = buildCinematicIntelligenceFromProject(project);
  seeded.initial_character_states[0].pose = 'seated';
  seeded.initial_character_states[0].position = 'seated_at_desk';
  seeded.environments[0].scene_id = 'SC_DOOR';
  seeded.environments[0].door_states = { main_door: 'closed' };

  // With continuitySettings active + autoRepairMissingSteps=true, Box 3 receives repaired intermediate beats
  project.visualStyleConfig = normalizeVisualStyleConfig({
    continuitySettings: {
      enabled: true,
      actionDecomposition: true,
      autoRepairMissingSteps: true,
      characterStateTracking: true,
      objectStateTracking: true,
      environmentStateTracking: true,
      shotToShotInheritance: true,
      startEndFrameValidation: true,
    },
  });

  const repairedApplied = applyCinematicIntelligenceToScenesAndShots(
    project,
    scenes,
    baseShots,
    seeded
  );
  const syncedMotion = repairedApplied.shots[0].motion_prompt;
  assert.ok(syncedMotion.includes('Stands up from seat'), `Expected stand-up beat in motion_prompt: ${syncedMotion}`);
  assert.ok(syncedMotion.includes('Reaches for door handle'), `Expected door handle reach beat in motion_prompt: ${syncedMotion}`);
  assert.ok(syncedMotion.includes('Turns door handle'), `Expected door handle turn beat in motion_prompt: ${syncedMotion}`);
  assert.ok(syncedMotion.includes('Pushes door open'), `Expected door push open beat in motion_prompt: ${syncedMotion}`);

  // When continuitySettings.enabled is false, shots remain untouched and findings empty
  const disabledProject = createEmptyProject('P_CINT_OFF', 'Disabled Continuity');
  disabledProject.visualStyleConfig = normalizeVisualStyleConfig({
    continuitySettings: {
      ...createDefaultVisualStyleConfig().continuitySettings,
      enabled: false,
    },
  });
  const skippedApplied = applyCinematicIntelligenceToScenesAndShots(
    disabledProject,
    scenes,
    baseShots,
    seeded
  );
  assert.equal(skippedApplied.shots[0].motion_prompt, baseShots[0].motion_prompt);
  assert.ok(
    skippedApplied.cinematicIntelligence.continuity_findings.some(
      (finding) => finding.severity === 'CRITICAL' && finding.category === 'First/Last Frame State Integrity'
    ),
    'Critical missing First/Last Frame records must remain blocked when optional continuity is disabled'
  );
});



test('P5.3 blocks dangling, duplicate, and cross-shot or wrong-role frame references even when optional validation is disabled', () => {
  const data = createEmptyCinematicIntelligence();
  const character = {
    state_id: 'CS_P53',
    character_id: 'CHAR_P53',
    character_name: 'Test Character',
    environment_id: 'ENV_P53',
    position: 'left_mark',
    body_orientation: 'facing_forward',
    pose: 'standing',
    hand_body_position: 'right hand resting on table; left hand relaxed',
    clothing: 'Blue coat',
    appearance: 'Short dark hair',
    facial_expression: 'Focused',
    held_prop_ids: [],
    physical_condition: 'Steady',
    present_in_environment: true,
  };
  const frame = (id: string, shotId: string, sceneId: string, role: 'start' | 'end'): FrameVisualState => ({
    frame_state_id: id,
    shot_id: shotId,
    scene_id: sceneId,
    frame_role: role,
    environment_id: 'ENV_P53',
    lighting_conditions: 'Warm key light',
    camera_framing: 'Medium two-shot',
    character_states: [{ ...character }],
    prop_states: [],
    door_states: {},
    must_remain_present_objects: [],
  });
  data.frame_states = [
    frame('F_P53_START', 'SH_P53_A', 'SC_P53', 'start'),
    frame('F_P53_END', 'SH_P53_A', 'SC_P53', 'end'),
    frame('F_P53_DUP', 'SH_P53_B', 'SC_P53', 'start'),
    frame('F_P53_DUP', 'SH_P53_B', 'SC_P53', 'end'),
  ];
  const shots = [
    makeTestShot({ shot_id: 'SH_P53_A', scene_id: 'SC_P53', start_frame_state_id: 'F_P53_START', end_frame_state_id: 'F_DANGLING' }),
    makeTestShot({ shot_id: 'SH_P53_B', scene_id: 'SC_P53', start_frame_state_id: 'F_P53_DUP', end_frame_state_id: 'F_P53_DUP' }),
    makeTestShot({ shot_id: 'SH_P53_C', scene_id: 'SC_P53', start_frame_state_id: 'F_P53_END', end_frame_state_id: null }),
  ];
  const findings = validateCinematicContinuity(
    data,
    { shots },
    { enabled: false, startEndFrameValidation: false }
  );
  const critical = findings.filter((finding) => finding.severity === 'CRITICAL');
  assert.ok(critical.some((finding) => finding.message.includes('dangling')));
  assert.ok(critical.some((finding) => finding.message.includes('duplicated')));
  assert.ok(critical.some((finding) => finding.message.includes('must match shot_id')));
  assert.ok(critical.some((finding) => finding.message.includes('missing its end Frame State')));
  assert.ok(critical.some((finding) => finding.message.includes('reused by multiple Shot boundaries')));
});

test('P5.3 emits Critical findings for incomplete essential visual state on both frame boundaries', () => {
  const data = createEmptyCinematicIntelligence();
  const incompleteCharacter = {
    state_id: 'CS_INCOMPLETE',
    character_id: 'CHAR_INCOMPLETE',
    character_name: 'Incomplete Character',
    environment_id: 'ENV_P53',
    position: '',
    body_orientation: '',
    pose: '',
    clothing: '',
    appearance: '',
    facial_expression: '',
    held_prop_ids: [],
    physical_condition: '',
    present_in_environment: true,
  };
  const frame = (id: string, role: 'start' | 'end'): FrameVisualState => ({
    frame_state_id: id,
    shot_id: 'SH_INCOMPLETE',
    scene_id: 'SC_INCOMPLETE',
    frame_role: role,
    environment_id: '',
    lighting_conditions: '',
    camera_framing: '',
    character_states: [{ ...incompleteCharacter }],
    prop_states: [],
    door_states: {},
    must_remain_present_objects: [],
  });
  data.frame_states = [frame('F_INCOMPLETE_START', 'start'), frame('F_INCOMPLETE_END', 'end')];
  const findings = validateCinematicContinuity(data, {
    shots: [makeTestShot({
      shot_id: 'SH_INCOMPLETE',
      scene_id: 'SC_INCOMPLETE',
      start_frame_state_id: 'F_INCOMPLETE_START',
      end_frame_state_id: 'F_INCOMPLETE_END',
    })],
  }, { enabled: false, startEndFrameValidation: false });
  const integrityFindings = findings.filter((finding) => finding.category === 'First/Last Frame State Integrity');
  assert.equal(integrityFindings.length, 2);
  assert.ok(integrityFindings.every((finding) => finding.severity === 'CRITICAL'));
  assert.ok(integrityFindings.some((finding) => finding.message.includes('position')));
  assert.ok(integrityFindings.some((finding) => finding.message.includes('camera_framing')));
});
