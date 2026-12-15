import test, { mock } from 'node:test';
import { buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import type { NovelProject, SceneRecord, StoryInputForm, StoryIdeaItem, StoryConceptState } from './types';
import assert from 'node:assert/strict';
import {
  analyzeAndApplyShotSequenceTransitions,
  applyShotSequenceTransitionsToTargets,
  autoCorrectAndRevalidateShotSequence,
  formatShotTransitionSectionText,
  validateShotSequenceContinuity,
} from './shotTransitionEngine';
import {
  formatShotThreeBoxes,
  runCinematicProductionPipeline,
  type PipelineAiGenerators,
} from './autoPipeline';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially } from './testHelpers';
import {
  approveCompleteNovelTransaction,
  createEmptyProject,
} from './studioEngine';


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
        main_story_info: {
          ...blueprint.main_story_info,
          art_visual_style: 'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.',
        }, story_structure: blueprint.story_structure,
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

test('sequence validation treats each Chapter as its own opening and closing boundary', () => {
  const sample = createProductionSampleStudioProject('PROJECT_CHAPTER_BOUNDARIES');
  const chapterOneScenes = sample.scenes.slice(0, 1).map((scene) => ({ ...scene, source_chapter_id: 'CH_001' }));
  const chapterTwoScenes = sample.scenes.slice(1).map((scene) => ({ ...scene, source_chapter_id: 'CH_002' }));
  const chapterOneIds = new Set(chapterOneScenes.map((scene) => scene.scene_id));
  const chapterTwoIds = new Set(chapterTwoScenes.map((scene) => scene.scene_id));
  const chapterOneShots = analyzeAndApplyShotSequenceTransitions(
    sample, sample.shots.filter((shot) => chapterOneIds.has(shot.scene_id)), chapterOneScenes
  );
  const chapterTwoShots = analyzeAndApplyShotSequenceTransitions(
    sample, sample.shots.filter((shot) => chapterTwoIds.has(shot.scene_id)), chapterTwoScenes
  );
  const combinedScenes = [...chapterOneScenes, ...chapterTwoScenes].map((scene, index) => ({
    ...scene, scene_number: index + 1,
  }));
  const result = validateShotSequenceContinuity(sample, [...chapterOneShots, ...chapterTwoShots], combinedScenes);

  assert.equal(result.valid, true, result.issues.map((issue) => issue.message).join('\\n'));
  assert.equal(chapterOneShots.at(-1)?.transition_continuity?.next_shot_id, null);
  assert.equal(chapterTwoShots[0]?.transition_continuity?.previous_shot_id, null);
});

test('sequence transition engine assigns contextual opening, middle, and ending transitions without phantom references', () => {
  const sample = createProductionSampleStudioProject('PROJECT_SEQ_1');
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
  assert.ok([
    'Hard Cut', 'Match Cut', 'Match on Action', 'Cross Dissolve', 'Whip Pan',
    'J-Cut', 'L-Cut', 'Fade In', 'Fade Out', 'Audio Bridge',
  ].includes(shots[1].transition_continuity?.transition_type ?? ''));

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

test('sequence validator detects midnight lighting metadata inside a DAY scene even when frame prompt omits it', () => {
  const sample = createProductionSampleStudioProject('PROJECT_DAY_LIGHTING_METADATA');
  const dayScene = sample.scenes.find((scene) => scene.scene_id === 'SCENE_001');
  assert.ok(dayScene);
  dayScene.day_or_night = 'DAY';

  const corrupted = structuredClone(sample.shots);
  corrupted[0] = {
    ...corrupted[0],
    lighting: 'midnight darkroom with pitch black safelight',
    first_frame_prompt: '1998 Yangon archive, archivist examines an old film canister under a practical lamp',
  };

  const result = validateShotSequenceContinuity(sample, corrupted, sample.scenes);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) =>
    issue.shot_id === 'SHOT_001' &&
    issue.category === 'lighting_time' &&
    issue.message.includes('DAY scene')
  ));
});

test('sequence validator detects midnight lighting in a DAY scene Last Frame prompt', () => {
  const sample = createProductionSampleStudioProject('PROJECT_DAY_LAST_FRAME_LIGHTING');
  const dayScene = sample.scenes.find((scene) => scene.scene_id === 'SCENE_001');
  assert.ok(dayScene);
  dayScene.day_or_night = 'DAY';

  const corrupted = structuredClone(sample.shots);
  corrupted[0] = {
    ...corrupted[0],
    lighting: 'soft practical archive lamp',
    first_frame_prompt: '1998 Yangon archive, archivist examines an old film canister under a practical lamp',
    last_frame_prompt: 'Midnight darkroom with pitch black safelight and deep black shadows',
  };

  const result = validateShotSequenceContinuity(sample, corrupted, sample.scenes);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) =>
    issue.shot_id === 'SHOT_001' &&
    issue.category === 'lighting_time' &&
    issue.message.includes('DAY scene')
  ));
});

test('sequence validator detects daylight lighting in a NIGHT scene Last Frame prompt', () => {
  const sample = createProductionSampleStudioProject('PROJECT_NIGHT_LAST_FRAME_LIGHTING');
  const nightScene = sample.scenes.find((scene) => scene.scene_id === 'SCENE_001');
  assert.ok(nightScene);
  nightScene.day_or_night = 'NIGHT';

  const corrupted = structuredClone(sample.shots);
  corrupted[0] = {
    ...corrupted[0],
    lighting: 'warm tungsten practical lamp',
    first_frame_prompt: '1998 Yangon archive, archivist examines an old film canister under a practical lamp',
    last_frame_prompt: 'Bright midday harsh noon sunlight floods the archive room',
  };

  const result = validateShotSequenceContinuity(sample, corrupted, sample.scenes);
  assert.equal(result.valid, false);
  assert.ok(result.issues.some((issue) =>
    issue.shot_id === 'SHOT_001' &&
    issue.category === 'lighting_time' &&
    issue.message.includes('NIGHT scene')
  ));
});

test('sequence validator detects pairwise lighting, wardrobe, era, and boundary continuity errors and auto-repair fixes neighbors cleanly', () => {
  const sample = createProductionSampleStudioProject('PROJECT_SEQ_REPAIR');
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
  const sample = createProductionSampleStudioProject('PROJECT_SEQ_UNREC');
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

test('automated pipeline generates non-repetitive transitions and valid 8-section Box 3 across all generated shots', async () => {
  const empty = createEmptyProject('PROJECT_AUTO_TRANSITIONS', 'Untitled Story');
  const aiGenerators = createTestAiGenerators();
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၉၈ ရန်ကုန်မြို့ ဖလင်လိပ်ဟောင်း လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    aiGenerators,
    });
  assert.equal(p1.awaitingUserApproval, true);
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved for transition check');
  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators,
    });

  assert.equal(result.completed, true);
  assert.ok(result.project.shots.length >= 2);

  const check = validateShotSequenceContinuity(
    result.project,
    result.project.shots,
    result.project.scenes
  );
  assert.equal(check.valid, true);

  for (const shot of result.project.shots) {
    const scene = result.project.scenes.find((s) => s.scene_id === shot.scene_id);
    const boxes = formatShotThreeBoxes(shot, scene);
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes('7. Shot Transition & Continuity'));
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes('8. Negative Prompt'));
    assert.equal(boxes.box1FirstFrame.includes('Shot Transition & Continuity'), false);
    assert.equal(boxes.box2LastFrame.includes('Shot Transition & Continuity'), false);
  }
});

test('targeted transition recalculation preserves every unrelated and approved shot exactly', () => {
  const project = createProductionSampleStudioProject('PROJECT_TARGETED_TRANSITIONS');
  const approved = {
    ...project.shots[0],
    approval_status: 'approved' as const,
    first_frame_prompt: 'USER-APPROVED FIRST FRAME — immutable',
    last_frame_prompt: 'USER-APPROVED LAST FRAME — immutable',
  };
  const target = {
    ...project.shots[1],
    approval_status: 'pending_user_approval' as const,
  };
  const untouched = structuredClone(approved);
  const result = applyShotSequenceTransitionsToTargets(
    project,
    [approved, target, project.shots[2]],
    project.scenes,
    [target.shot_id]
  );
  assert.deepEqual(result[0], untouched);
  assert.deepEqual(result[2], project.shots[2]);
  assert.equal(result[1].shot_id, target.shot_id);
});
