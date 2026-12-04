import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import {
  formatShotThreeBoxes,
  runCinematicProductionPipeline,
  type PipelineAiGenerators,
} from './autoPipeline';
import { buildBlueprintFromProjectFields } from './blueprintEngine';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially } from './testHelpers';
import {
  autoRepairCinematicContinuity,
  decomposeProseActionToAtomicBeats,
} from './cinematicIntelligence';
import {
  analyzeAndApplyShotSequenceTransitions,
  autoCorrectAndRevalidateShotSequence,
} from './shotTransitionEngine';
import { approveCompleteNovelTransaction, createEmptyProject, normalizeProject } from './studioEngine';
import type { CinematicIntelligenceData, NovelProject, SceneRecord } from './types';
import {
  ANIMATION_STYLE_OPTIONS,
  ANIMATION_TYPE_OPTIONS,
  ART_STYLE_OPTIONS,
  CONTINUITY_STORYBOARD_FRAMES,
  SHARED_ANIMATION_STYLE_LIBRARY,
  SHARED_ART_STYLE_LIBRARY,
  SHARED_STYLE_AUTO_OPTIONS,
  VISUAL_REFINEMENT_CATEGORIES,
  applyVisualStylePatchWithCompatibility,
  buildCompactFrameStyleClause,
  buildGlobalVisualDirectionPrompt,
  createDefaultVisualStyleConfig,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  getCompatibleAnimationStyles,
  getCompatibleArtStyles,
  isSharedAnimationStyleId,
  isSharedArtStyleId,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
  validateVisualStyleConfig,
} from './visualStyleConfig';


/** Test-only AI boundary for visual-style integration; production has no mock fallback. */
function ensureSampleChapterRecord(project: NovelProject): NovelProject {
  if (project.chapters.some((chapter) => chapter.chapter_id === 'CH_001')) return project;
  const sampleChapter = createProductionSampleStudioProject('VISUAL_STYLE_CHAPTER_FIXTURE').chapters[0];
  return {
    ...project,
    chapters: [...project.chapters, structuredClone(sampleChapter)],
  };
}

function createVisualStyleAiGenerators(): Partial<PipelineAiGenerators> {
  const template = createProductionSampleStudioProject('VISUAL_STYLE_AI_FIXTURE');
  const getVisualStyleDirectives = (project: NovelProject): string[] => {
    const config = project.visualStyleConfig;
    if (!config) return [];
    return [...new Set([
      config.animationType,
      config.animationStyle,
      config.artStyle,
      ...Object.values(config.visualRefinement ?? {}),
      ...Object.values(config.customStyleValues ?? {}),
      config.lighting,
      config.colorPalette,
      config.rendering,
      config.textureAndDetail,
      config.customInstructions,
    ].filter((directive): directive is string =>
      typeof directive === 'string'
      && Boolean(directive.trim())
      && !['Auto', 'Custom', 'Custom Description'].includes(directive)
    ))];
  };
  const mergeVisualStyleDirectives = (base: string | null | undefined, project: NovelProject): string =>
    [...new Set([base, ...getVisualStyleDirectives(project)]
      .filter((directive): directive is string => Boolean(directive?.trim())))]
      .join(' | ');
  return {
    generateStoryIdeas: mock.fn<NonNullable<PipelineAiGenerators['generateStoryIdeas']>>((_project, hint) => [{
      idea_id: 'VISUAL_IDEA_001', title: hint?.trim() || 'The Yangon Film Mystery',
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
    interpretStoryInput: mock.fn<NonNullable<PipelineAiGenerators['interpretStoryInput']>>((input) => ({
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
    generateStoryConcept: mock.fn<NonNullable<PipelineAiGenerators['generateStoryConcept']>>((project) => ({
      concept_summary: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      logline: project.story_input.raw_idea || 'An archivist discovers a hidden truth.',
      target_tone: project.story_input.tone_and_pov || 'Cinematic literary mystery',
      visual_direction: [
        ...getVisualStyleDirectives(project),
        'rain-soaked Yangon streets',
        'warm amber practical lighting',
      ].join(' with '),
      approval_status: 'approved', rejection_reason: null, source_tag: 'USER INPUT',
      updated_at: '2026-12-01T00:00:00.000Z',
    })),
    generateFullStoryBlueprint: mock.fn<NonNullable<PipelineAiGenerators['generateFullStoryBlueprint']>>((project: NovelProject) => {
      const seeded = structuredClone(project);
      seeded.story_bible.custom_instructions = mergeVisualStyleDirectives(
        seeded.story_bible.custom_instructions,
        seeded
      );
      const centralConflict = seeded.story_input.central_conflict?.trim()
        || seeded.story_bible.central_conflict?.trim()
        || 'The archivist must expose a hidden truth without endangering the people who preserved it.';
      seeded.story_input.central_conflict = centralConflict;
      seeded.story_bible.central_conflict = centralConflict;
      seeded.story_input.planned_ending ||= 'The archivist reveals the preserved evidence and restores the missing history.';
      seeded.story_bible.planned_ending ||= seeded.story_input.planned_ending;
      seeded.story_bible.climax_arc ||= 'The archivist confronts the source of the concealed evidence.';
      if (seeded.characters.length === 0) seeded.characters = template.characters;
      if (seeded.world.locations.length === 0) seeded.world.locations = template.world.locations;
      if (seeded.chapter_outline.length === 0) seeded.chapter_outline = template.chapter_outline;
      const blueprint = buildBlueprintFromProjectFields(seeded, {
        ending_architecture: {
          ending_type: 'Meaningful Resolution',
          planned_ending: seeded.story_input.planned_ending,
          climax_payoff: seeded.story_bible.climax_arc,
          final_character_states: seeded.characters.map((character) => ({
            character_id: character.character_id,
            character_name: character.character_name,
            final_state: character.identity.arc_goal || 'The truth is safely documented.',
          })),
          final_emotional_resonance: 'A restrained sense of truth, memory, and reconciliation.',
          final_scene_direction: 'The recovered film is archived with its full provenance.',
        },
      });
      return {
        main_story_info: {
          ...blueprint.main_story_info,
          special_instructions: mergeVisualStyleDirectives(
            blueprint.main_story_info.special_instructions,
            seeded
          ),
        },
        story_structure: blueprint.story_structure,
        character_architecture: blueprint.character_architecture,
        world_building: blueprint.world_building,
        plot_architecture: blueprint.plot_architecture,
        ending_architecture: blueprint.ending_architecture,
        chapter_outlines: blueprint.chapter_outlines,
        source_tag: 'AI GENERATED',
      };
    }),
    generateSingleChapterStreamed: mock.fn(async (project: NovelProject, chapterId: string) => {
      const character = project.characters[0]?.character_name || 'the archivist';
      const location = project.world.locations[0]?.name || 'Yangon';
      const prose = character + ' entered ' + location + ' and examined the old film reel. Each frame revealed another detail about the forgotten night. ';
      return {
        chapter_id: chapterId,
        title: project.chapter_outline.find((chapter) => chapter.chapter_id === chapterId)?.title,
        novel_text: `${project.story_input.raw_idea}\n${prose.repeat(12)}`,
        chapter_summary: 'The archivist discovers the first clue in the old film reel.',
        chapter_ending: 'A hidden image reveals the next step.',
      };
    }),
    convertChapterToScenes: mock.fn((project: NovelProject, chapterId: string) => {
      const partId = project.chapters.find((chapter) => chapter.chapter_id === chapterId)?.parts[0]?.part_id ?? chapterId + '_PART_001';
      return template.scenes.map((scene) => ({
        ...scene,
        scene_id: chapterId + '_' + scene.scene_id,
        source_chapter_id: chapterId,
        source_part_id: partId,
        location: project.world.locations[0]?.name || scene.location,
        characters: project.characters.slice(0, 2).map((character) => character.character_name),
      }));
    }),
    generateShotsForScene: mock.fn((_project: NovelProject, scene: SceneRecord) =>
      template.shots.slice(0, 2).map((shot, index) => ({
        ...shot,
        shot_id: scene.scene_id + '_SHOT_' + (index + 1),
        scene_id: scene.scene_id,
        shot_number: index + 1,
      }))
    ),
  };
}

const visualStyleAiGenerators = createVisualStyleAiGenerators();

test('Visual Style catalogs expose exact 9/9/26 category counts, unique IDs, and every reference asset exists on disk', () => {
  assert.equal(ANIMATION_TYPE_OPTIONS.length, 9);
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);
  assert.equal(ART_STYLE_OPTIONS.length, 29);
  assert.equal(ANIMATION_STYLE_OPTIONS.length, 11);
  assert.equal(VISUAL_REFINEMENT_CATEGORIES.length, 5);
  assert.equal(CONTINUITY_STORYBOARD_FRAMES.length, 3);

  const expectedAnimTypes = [
    '2D Animation',
    '3D Animation',
    '2.5D Animation',
    'Stop Motion',
    'Hybrid Animation',
    'Hand-Drawn',
    'Frame-by-Frame',
    'Rotoscoping',
    'Silhouette Animation',
  ];
  assert.deepEqual(ANIMATION_TYPE_OPTIONS.map((o) => o.id), expectedAnimTypes);

  const expectedAnimStyles = [
    '2D Animation',
    '3D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Realistic 3D',
    'Soft / Stylized 3D',
    'Rotoscope',
    'Comic Motion',
  ];
  assert.deepEqual(SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.id), expectedAnimStyles);

  const expectedArtStyles = [
    'Anime',
    '3D Animation',
    '2.5D Style',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Sketch',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Photorealistic',
    'Colored Pencil',
    'Realistic CGI',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Photorealistic Sci-Fi Film',
  ];
  assert.deepEqual(SHARED_ART_STYLE_LIBRARY.map((o) => o.id), expectedArtStyles);
  assert.equal(new Set(expectedArtStyles).size, 26);

  const expectedRefCats = ['lighting', 'colorPalette', 'texture', 'lineArt', 'rendering'];
  assert.deepEqual(
    VISUAL_REFINEMENT_CATEGORIES.map((c) => c.key),
    expectedRefCats
  );

  for (const cat of VISUAL_REFINEMENT_CATEGORIES) {
    assert.equal(cat.options[0].id, 'Auto');
    assert.equal(cat.options[cat.options.length - 1].id, 'Custom');
  }

  for (const opt of ANIMATION_TYPE_OPTIONS) {
    assert.ok(
      opt.previewImage.startsWith('/visual-reference-library/animation-types/'),
      `Expected /visual-reference-library/animation-types/ image for ${opt.id}, got ${opt.previewImage}`
    );
    assert.ok(opt.description.trim().length > 15);
    assert.ok(opt.styleProfile, `Expected analyzed styleProfile for ${opt.id}`);
  }

  const allPreviewPaths = [
    ...ANIMATION_TYPE_OPTIONS.map((o) => o.previewImage),
    ...SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.previewImage),
    ...SHARED_ART_STYLE_LIBRARY.map((o) => o.previewImage),
    ...ART_STYLE_OPTIONS.map((o) => o.previewImage),
    ...ANIMATION_STYLE_OPTIONS.map((o) => o.previewImage),
    ...VISUAL_REFINEMENT_CATEGORIES.flatMap((c) => c.options.map((o) => o.previewImage)),
    ...CONTINUITY_STORYBOARD_FRAMES.map((f) => f.previewImage),
  ];

  // 9 + 9 + 26 + 29 + 11 + (9+10+8+7+8 = 42) + 3 = 129 distinct preview plates
  assert.equal(allPreviewPaths.length, 129);
  assert.equal(new Set(allPreviewPaths).size, 129);

  for (const rel of allPreviewPaths) {
    const absPath = path.resolve(process.cwd(), 'public', rel.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing preview image: ${absPath}`);
  }
});

test('Legacy projects normalize backward-compatibly and custom/Auto visual refinements resolve cleanly', () => {
  const legacyRaw = {
    project: {
      project_id: 'LEGACY_001',
      title: 'Legacy Project',
    },
  } as unknown as Partial<import('./types').NovelProject>;
  const hydrated = normalizeProject(legacyRaw);
  const defaults = createDefaultVisualStyleConfig();
  assert.equal(defaults.animationType, 'Auto');
  assert.equal(defaults.artStyle, 'Auto');
  assert.equal(defaults.animationStyle, 'Auto');
  assert.equal(defaults.visualRefinementEnabled, true);
  assert.equal(defaults.continuitySettings.enabled, true);
  assert.equal(hydrated.visualStyleConfig?.animationType, defaults.animationType);
  assert.equal(hydrated.visualStyleConfig?.artStyle, defaults.artStyle);
  assert.equal(hydrated.visualStyleConfig?.animationStyle, defaults.animationStyle);
  assert.equal(hydrated.visualStyleConfig?.visualRefinement.lighting, 'Auto');
  assert.equal(hydrated.visualStyleConfig?.continuitySettings.enabled, true);

  const autoEff = resolveEffectiveVisualStyle(defaults);
  assert.equal(autoEff.refinementSummaryList.length, 0);
  assert.equal(autoEff.referenceImageUrl, null);
  assert.equal(defaults.activeAnimationReference, null);
  const anim3dNormalized = normalizeVisualStyleConfig({ animationType: '3D Animation' });
  assert.equal(
    anim3dNormalized.activeAnimationReference?.imageUrl,
    '/visual-reference-library/animation-types/3d-animation.png'
  );
  const cgiNormalized = normalizeVisualStyleConfig({ animationType: 'Realistic CGI' });
  assert.equal(
    cgiNormalized.activeAnimationReference?.imageUrl,
    '/assets/aistudio/1795360449718_e3c0450f.jpg'
  );

  // Custom validation rejects empty custom input and accepts populated custom input
  const invalidCustom = normalizeVisualStyleConfig({
    animationType: 'Custom Description',
    customStyleValues: { animationType: '' },
  });
  const badCheck = validateVisualStyleConfig(invalidCustom);
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.issues.length >= 1);

  // Legacy alias Custom Animation Type and chinese Dhounghua normalize cleanly
  assert.equal(
    normalizeVisualStyleConfig({ animationType: 'Custom Animation Type' }).animationType,
    'Custom Description'
  );
  assert.equal(
    normalizeVisualStyleConfig({ animationType: 'chinese Dhounghua' }).animationType,
    'Chinese Donghua'
  );

  const validCustom = normalizeVisualStyleConfig({
    animationType: 'Custom Description',
    artStyle: 'Watercolor',
    animationStyle: 'Dynamic Anime Motion',
    visualRefinement: {
      lighting: 'Custom',
      colorPalette: 'Warm',
      texture: 'Auto',
      lineArt: 'Thin Lines',
      rendering: 'Auto',
    },
    customStyleValues: {
      animationType: 'Ink-on-glass stop motion',
      lighting: 'Bioluminescent lantern twilight',
    },
  });
  assert.equal(validateVisualStyleConfig(validCustom).valid, true);
  const customEff = resolveEffectiveVisualStyle(validCustom);
  assert.equal(customEff.animationTypeLabel, 'Ink-on-glass stop motion');
  assert.equal(customEff.lightingPrompt, 'Bioluminescent lantern twilight');
  assert.equal(customEff.texturePrompt, null);
  assert.ok(
    buildGlobalVisualDirectionPrompt(validCustom).includes('Ink-on-glass stop motion')
  );
});

test('VisualStyleConfig flows through Process 01, freezes on Approved Snapshot, and shapes Process 02 3-Box Shot Prompts', async () => {
  const baseProject = createEmptyProject('PROJ_VIS_01');
  const chosenStyle = normalizeVisualStyleConfig({
    animationType: '2D Animation',
    artStyle: 'Ink Wash',
    animationStyle: 'Hand-Drawn',
    visualRefinement: {
      lighting: 'Volumetric Lighting',
      colorPalette: 'Warm',
      texture: 'Painterly Texture',
      lineArt: 'Thin Lines',
      rendering: 'Cinematic Render',
    },
  });

  // Run Process 01 with chosen visual style (V5 Blueprint + Chapter-by-Chapter)
  const p1Res = await runV5BlueprintAndChaptersSequentially(baseProject, {
    inputMode: 'generate_ideas',
    topicHint: 'ရန်ကုန်မိုးည လျှို့ဝှက်ချက်',
    visualStyleConfig: chosenStyle,
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });

  // This helper may return after the blueprint phase; the optional approval flag is not guaranteed.
  assert.equal(p1Res.project.visualStyleConfig?.animationType, '2D Animation');
  assert.equal(p1Res.project.visualStyleConfig?.artStyle, 'Ink Wash');
  assert.ok(p1Res.project.story_concept.visual_direction.includes('2D Animation'));
  assert.ok(p1Res.project.story_concept.visual_direction.includes('Ink Wash'));
  assert.ok((p1Res.project.story_bible.custom_instructions ?? '').includes('Hand-Drawn'));

  // Approve Complete Novel -> snapshot freezes chosen visualStyleConfig
  const approvedProj = approveCompleteNovelTransaction(ensureSampleChapterRecord(p1Res.project));
  const snap = approvedProj.process_architecture?.process_02_source_snapshot;
  assert.ok(snap);
  assert.equal(snap.visualStyleConfig?.animationType, '2D Animation');
  assert.equal(snap.visualStyleConfig?.artStyle, 'Ink Wash');

  // Mutate working project.visualStyleConfig AFTER approval -> snapshot must stay immutable!
  approvedProj.visualStyleConfig = normalizeVisualStyleConfig({
    animationType: 'Pixel Animation',
    artStyle: 'Pixel Art',
    animationStyle: 'Stop Motion Movement',
  });
  assert.equal(
    approvedProj.process_architecture?.process_02_source_snapshot?.visualStyleConfig?.animationType,
    chosenStyle.animationType
  );

  // Run Process 02 -> shots must use the frozen selected styles, not mutated Pixel Animation!
  const p2Res = await runCinematicProductionPipeline(approvedProj, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });
  assert.equal(p2Res.completed, true);
  assert.ok(p2Res.project.shots.length >= 2);

  for (const shot of p2Res.project.shots) {
    assert.ok(
      shot.first_frame_prompt.includes(chosenStyle.animationType),
      'Box 1 should reflect the frozen animation type'
    );
    assert.ok(
      shot.first_frame_prompt.includes(chosenStyle.artStyle),
      'Box 1 should reflect the frozen art style'
    );
    assert.ok(
      !shot.first_frame_prompt.toLowerCase().includes('pixel art'),
      'Box 1 must NOT reflect post-approval mutated style'
    );
    assert.ok(shot.last_frame_prompt.includes(chosenStyle.animationType));
    assert.ok(shot.last_frame_prompt.includes(chosenStyle.artStyle));
    assert.ok(shot.motion_prompt.includes(chosenStyle.animationStyle));

    const boxes = formatShotThreeBoxes(shot);
    const expectedStyleClause = `[Visual Style: ${chosenStyle.animationType} · ${chosenStyle.artStyle}]`;
    assert.ok(boxes.box1FirstFrame.includes(expectedStyleClause));
    assert.ok(boxes.box2LastFrame.includes(expectedStyleClause));
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes(chosenStyle.animationStyle));
    assert.ok(boxes.box3CompleteMotionAndCinematic.toLowerCase().includes('volumetric'));
  }
});

test('Action & Motion Continuity decomposes door opening steps and auto-repairs missing intermediate beats & shot boundary inheritance', () => {
  const { beats } = decomposeProseActionToAtomicBeats(
    'Reaches for the door handle, grasps the handle, turns the handle, pushes the door open, and walks through the doorway.',
    {
      actionId: 'ACT_DOOR_TEST',
      characterId: 'CHAR_001',
      characterName: 'ကိုသက်နိုင်',
      environmentId: 'ENV_001',
      initialPose: 'standing',
      initialPosition: 'at_doorway',
    }
  );
  assert.ok(beats.length >= 5);
  assert.ok(beats.some((b) => /reach/i.test(b.action_description)));
  assert.ok(beats.some((b) => /grasp/i.test(b.action_description)));
  assert.ok(beats.some((b) => /turn/i.test(b.action_description)));
  assert.ok(beats.some((b) => /open|push/i.test(b.action_description)));
  assert.ok(beats.some((b) => /walk.*through/i.test(b.action_description)));

  // Now simulate a broken action jumping directly from seated -> open door without standing/walking/handle,
  // plus mismatched consecutive shot frame state!
  const brokenData: CinematicIntelligenceData = {
    schema_version: '1.0',
    generated_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    environments: [
      {
        environment_id: 'ENV_001',
        location_id: 'LOC_001',
        scene_id: 'SCENE_001',
        name: 'Study Room',
        room_layout: 'INT. Study Room',
        furniture: ['Wooden desk', 'Main door'],
        background_objects: ['Bookshelf'],
        lighting_conditions: 'Warm tungsten',
        environmental_details: 'Quiet room',
        must_remain_present_objects: ['Wooden desk'],
        door_states: { main_door: 'closed' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CSTATE_1',
        character_id: 'CHAR_001',
        character_name: 'ကိုသက်နိုင်',
        environment_id: 'ENV_001',
        position: 'seated_at_desk',
        body_orientation: 'facing_desk',
        pose: 'seated',
        clothing: 'Dark raincoat',
        appearance: 'Glasses',
        facial_expression: 'Alert',
        held_prop_ids: [],
        physical_condition: 'Healthy',
        present_in_environment: true,
      },
    ],
    props: [],
    prop_changes: [],
    action_sequences: [
      {
        action_id: 'ACT_BROKEN',
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        source_prose: 'Opens the door',
        summary: 'Opens the door and walks through',
        beat_ids: ['B_OPEN', 'B_THROUGH'],
      },
    ],
    action_beats: [
      {
        beat_id: 'B_OPEN',
        action_id: 'ACT_BROKEN',
        order_index: 1,
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        character_id: 'CHAR_001',
        action_description: 'Pushes the door open',
        starting_state: 'pos=at_doorway',
        ending_state: 'door[main_door]=open',
        required_previous_action_id: null,
        duration_guidance: '1.0s',
        environment_id: 'ENV_001',
        prop_ids: [],
        door_state_change: { door_id: 'main_door', to_state: 'open' },
      },
      {
        beat_id: 'B_THROUGH',
        action_id: 'ACT_BROKEN',
        order_index: 2,
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        character_id: 'CHAR_001',
        action_description: 'Walks through the doorway',
        starting_state: 'pos=at_doorway',
        ending_state: 'pos=corridor',
        required_previous_action_id: 'B_OPEN',
        duration_guidance: '1.5s',
        environment_id: 'ENV_001',
        prop_ids: [],
        requires_open_door_id: 'main_door',
      },
    ],
    frame_states: [
      {
        frame_state_id: 'F1_END',
        shot_id: 'SHOT_001',
        scene_id: 'SCENE_001',
        frame_role: 'end',
        environment_id: 'ENV_001',
        lighting_conditions: 'Warm tungsten',
        camera_framing: 'MS',
        character_states: [
          {
            state_id: 'C1_END',
            character_id: 'CHAR_001',
            character_name: 'ကိုသက်နိုင်',
            environment_id: 'ENV_001',
            position: 'at_doorway',
            body_orientation: 'facing_door',
            pose: 'standing',
            clothing: 'Dark raincoat',
            appearance: 'Glasses',
            facial_expression: 'Alert',
            held_prop_ids: [],
            physical_condition: 'Healthy',
            present_in_environment: true,
          },
        ],
        prop_states: [],
        door_states: { main_door: 'open' },
        must_remain_present_objects: ['Wooden desk'],
        inherited_from_frame_state_id: null,
        justified_transition_note: null,
      },
      {
        frame_state_id: 'F2_START',
        shot_id: 'SHOT_002',
        scene_id: 'SCENE_001',
        frame_role: 'start',
        environment_id: 'ENV_001',
        lighting_conditions: 'Warm tungsten',
        camera_framing: 'MS',
        character_states: [
          {
            state_id: 'C2_START',
            character_id: 'CHAR_001',
            character_name: 'ကိုသက်နိုင်',
            environment_id: 'ENV_001',
            position: 'seated_at_desk', // mismatch!
            body_orientation: 'facing_desk',
            pose: 'seated', // mismatch!
            clothing: 'Dark raincoat',
            appearance: 'Glasses',
            facial_expression: 'Alert',
            held_prop_ids: [],
            physical_condition: 'Healthy',
            present_in_environment: true,
          },
        ],
        prop_states: [],
        door_states: { main_door: 'closed' }, // mismatch!
        must_remain_present_objects: ['Wooden desk'],
        inherited_from_frame_state_id: 'F1_END',
        justified_transition_note: null,
      },
    ],
    continuity_findings: [],
    unresolved_ambiguities_count: 0,
    last_validated_at: '2026-01-01T00:00:00Z',
  };

  const repaired = autoRepairCinematicContinuity(brokenData);
  assert.ok(repaired.repairsApplied.length >= 5);
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Stands up from seat'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Walks toward door'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Reaches for door handle'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Grasps door handle'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Turns door handle'));

  // Verify Shot 2 Start Frame inherited Shot 1 End Frame position, pose, and open door state
  const repairedF2Start = repaired.data.frame_states.find((f) => f.frame_state_id === 'F2_START')!;
  assert.equal(repairedF2Start.character_states[0].position, 'at_doorway');
  assert.equal(repairedF2Start.character_states[0].pose, 'standing');
  assert.equal(repairedF2Start.door_states.main_door, 'open');
  assert.equal(
    repaired.data.continuity_findings.filter((f) => f.severity === 'CRITICAL' && !f.resolved).length,
    0
  );
});

test('Stylized presets never receive hardcoded photorealistic or 35mm film markers from sequence transition repairs or prompt refinement', async () => {
  const baseProject = createEmptyProject('PROJ_NO_PHOTOREAL', 'Stylized Watercolor Anime');
  const stylizedConfig = normalizeVisualStyleConfig({
    animationType: '2D Animation',
    artStyle: 'Ink Wash',
    animationStyle: 'Hand-Drawn',
    visualRefinement: {
      lighting: 'Soft Lighting',
      colorPalette: 'Pastel',
      texture: 'Painterly Texture',
      lineArt: 'Sketch-like Lines',
      rendering: 'Stylized Render',
    },
  });

  const p1 = await runV5BlueprintAndChaptersSequentially(baseProject, {
    inputMode: 'generate_ideas',
    topicHint: 'မိုးရွာည ပန်းချီကား',
    visualStyleConfig: stylizedConfig,
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });
  const approved = approveCompleteNovelTransaction(ensureSampleChapterRecord(p1.project));
  const p2 = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });
  assert.equal(p2.completed, true);

  // Force a transition mismatch to exercise autoCorrectAndRevalidateShotSequence repair path
  const brokenShots = p2.project.shots.map((sh, idx) =>
    idx === 1
      ? {
          ...sh,
          first_frame_prompt: 'Opens door in corridor.',
          last_frame_prompt: 'Standing inside studio.',
          motion_prompt: 'Walks into studio.',
          lighting: '',
          transition_continuity: undefined,
        }
      : sh
  );

  const styledView = { ...p2.project, visualStyleConfig: stylizedConfig };
  const analyzed = analyzeAndApplyShotSequenceTransitions(styledView, brokenShots, p2.project.scenes, {
    matchAdjacentFrames: true,
  });
  const repairedSeq = autoCorrectAndRevalidateShotSequence(styledView, analyzed, p2.project.scenes, {
    maxPasses: 3,
  });
  assert.equal(repairedSeq.passed, true);

  for (const shot of repairedSeq.shots) {
    assert.equal(
      shot.first_frame_prompt.toLowerCase().includes('photorealistic'),
      false,
      `Box 1 must not contain photorealistic: ${shot.first_frame_prompt}`
    );
    assert.equal(
      shot.last_frame_prompt.toLowerCase().includes('photorealistic'),
      false,
      `Box 2 must not contain photorealistic: ${shot.last_frame_prompt}`
    );
    assert.equal(
      shot.first_frame_prompt.toLowerCase().includes('cinematic 35mm'),
      false,
      `Box 1 must not contain Cinematic 35mm: ${shot.first_frame_prompt}`
    );
    assert.ok(shot.first_frame_prompt.includes('2D Animation'));
    assert.ok(shot.first_frame_prompt.includes('Ink Wash'));
  }

});

test('44-image Visual Reference Library separates 9 Animation Types, 9 Animation Styles, and 26 Art Styles with verified local files and metadata', () => {
  assert.equal(ANIMATION_TYPE_OPTIONS.length, 9);
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.animationStyle.id, 'Auto');
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.artStyle.id, 'Auto');
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.animationType.id, 'Auto');

  const typePaths = ANIMATION_TYPE_OPTIONS.map((o) => o.previewImage);
  const animPaths = SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.previewImage);
  const artPaths = SHARED_ART_STYLE_LIBRARY.map((o) => o.previewImage);

  assert.equal(new Set(typePaths).size, 9);
  assert.equal(new Set(animPaths).size, 9);
  assert.equal(new Set(artPaths).size, 26);
  assert.equal(new Set([...typePaths, ...animPaths, ...artPaths]).size, 44);
  assert.equal(new Set(ANIMATION_TYPE_OPTIONS.map((o) => o.id)).size, 9);
  assert.equal(new Set(SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.id)).size, 9);
  assert.equal(new Set(SHARED_ART_STYLE_LIBRARY.map((o) => o.id)).size, 26);

  for (const item of SHARED_ANIMATION_STYLE_LIBRARY) {
    assert.ok(item.previewImage.startsWith('/visual-reference-library/animation-styles/'));
    assert.ok(isSharedAnimationStyleId(item.id));
    const absPath = path.resolve(process.cwd(), 'public', item.previewImage.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing animation style image: ${absPath}`);
  }

  for (const item of SHARED_ART_STYLE_LIBRARY) {
    assert.ok(item.previewImage.startsWith('/visual-reference-library/art-styles/'));
    assert.ok(isSharedArtStyleId(item.id));
    const absPath = path.resolve(process.cwd(), 'public', item.previewImage.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing art style image: ${absPath}`);
  }

  const manifestPath = path.resolve(
    process.cwd(),
    'public',
    'visual-reference-library',
    'metadata',
    'reference-library.json'
  );
  assert.equal(fs.existsSync(manifestPath), true, 'Missing reference-library.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.total_options_processed, 44);
  assert.equal(manifest.reference_images_collected, 44);
  assert.equal(manifest.locally_stored_images, 44);
  assert.equal(manifest.external_only_references, 0);
  assert.equal(manifest.duplicate_images_detected, 0);
  assert.equal(manifest.entries.length, 44);
  assert.equal(
    new Set(manifest.entries.map((e: { sha256: string }) => e.sha256)).size,
    44
  );
  for (const entry of manifest.entries) {
    assert.ok(entry.license && entry.license.trim().length > 0);
    assert.ok(entry.creator_or_artist && entry.creator_or_artist.trim().length > 0);
    assert.ok(entry.original_image_url && entry.original_image_url.startsWith('http'));
    const absImg = path.resolve(process.cwd(), 'public', entry.image_file.replace(/^\//, ''));
    assert.equal(fs.existsSync(absImg), true, `Missing manifest asset ${absImg}`);
  }
});

test('Shared library stylized selections suppress contradictory photorealistic CGI clause, propagate customInstructions into shots, and keep projects isolated', async () => {
  // 1) Non-photoreal selections even with legacy animationType='Realistic CGI' must NOT emit photorealistic
  const inkWash = normalizeVisualStyleConfig({
    animationType: 'Realistic CGI',
    animationStyle: 'Hand-Drawn',
    artStyle: 'Ink Wash',
    customInstructions: 'Keep diagonal monsoon ink strokes across every exterior alleyway frame',
  });
  const compactInkClause = buildCompactFrameStyleClause(inkWash);
  assert.equal(compactInkClause.toLowerCase().includes('photorealistic'), false);
  assert.ok(compactInkClause.toLowerCase().includes('ink wash'));
  assert.ok(compactInkClause.includes('diagonal monsoon ink strokes'));

  // 2) Photoreal selections emit photorealistic film markers
  const photorealCombo = normalizeVisualStyleConfig({
    animationStyle: 'Realistic 3D',
    artStyle: 'Photorealistic Sci-Fi Film',
  });
  assert.ok(buildCompactFrameStyleClause(photorealCombo).toLowerCase().includes('photorealistic'));

  // 3) Reset defaults to Auto animationType, animationStyle & artStyle cleanly
  const resetCfg = createDefaultVisualStyleConfig();
  assert.equal(resetCfg.animationType, 'Auto');
  assert.equal(resetCfg.animationStyle, 'Auto');
  assert.equal(resetCfg.artStyle, 'Auto');
  assert.equal(resetCfg.customInstructions, '');

  // 4) Per-project isolation: Project A vs Project B stay completely independent across roundtrip
  const projectA = normalizeProject({
    ...createEmptyProject('PROJ_SHARED_A', 'Project A'),
    visualStyleConfig: inkWash,
  });
  const projectB = normalizeProject({
    ...createEmptyProject('PROJ_SHARED_B', 'Project B'),
    visualStyleConfig: normalizeVisualStyleConfig({
      animationType: '2D Animation',
      animationStyle: '2D Animation',
      artStyle: 'Lantern Rain Anime Painting',
      customInstructions: 'Warm amber lantern rim reflections on wet pavement',
    }),
  });

  const roundtripA = normalizeProject(JSON.parse(JSON.stringify(projectA)));
  const roundtripB = normalizeProject(JSON.parse(JSON.stringify(projectB)));
  assert.equal(roundtripA.visualStyleConfig?.animationStyle, 'Hand-Drawn');
  assert.equal(roundtripA.visualStyleConfig?.artStyle, 'Ink Wash');
  assert.equal(roundtripB.visualStyleConfig?.animationStyle, '2D Animation');
  assert.equal(roundtripB.visualStyleConfig?.artStyle, 'Lantern Rain Anime Painting');

  // 5) Selections flow cleanly into Process 01 and Process 02 3-Box Shot Prompts
  const p1A = await runV5BlueprintAndChaptersSequentially(roundtripA, {
    inputMode: 'generate_ideas',
    topicHint: 'မိုးရွာည မင်ရေးပုံ',
    visualStyleConfig: roundtripA.visualStyleConfig,
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });
  const approvedA = approveCompleteNovelTransaction(ensureSampleChapterRecord(p1A.project));
  const p2A = await runCinematicProductionPipeline(approvedA, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: visualStyleAiGenerators,
    });
  assert.equal(p2A.completed, true);
  assert.ok(p2A.project.shots.length > 0);
  for (const shot of p2A.project.shots) {
    assert.ok(shot.first_frame_prompt.includes('Ink Wash'));
    assert.ok(shot.first_frame_prompt.includes('Hand-Drawn'));
    assert.ok(shot.first_frame_prompt.includes('diagonal monsoon ink strokes'));
    assert.equal(shot.first_frame_prompt.toLowerCase().includes('photorealistic'), false);
    assert.ok(shot.motion_prompt.includes('Hand-Drawn'));
  }
});

test('Visual Settings Compatibility System validates every Animation Type, Animation Style, and Art Style without dead ends', () => {
  const allTypes = ['Auto', ...ANIMATION_TYPE_OPTIONS.map((o) => o.id), 'Custom Description'];
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);

  for (const animType of allTypes) {
    const compatAnimStyles = getCompatibleAnimationStyles(animType);
    assert.ok(
      compatAnimStyles.length >= 2,
      `Animation Type "${animType}" must support at least 2 Animation Styles (got ${compatAnimStyles.length})`
    );

    // Auto / Custom / Hybrid Animation allow all options
    if (animType === 'Auto' || animType === 'Custom Description' || animType === 'Hybrid Animation') {
      assert.equal(compatAnimStyles.length, SHARED_ANIMATION_STYLE_LIBRARY.length);
      assert.equal(
        getCompatibleArtStyles(animType, 'Auto').length,
        SHARED_ART_STYLE_LIBRARY.length
      );
    }

    // Every compatible (Animation Type, Animation Style) pair must have >= 2 compatible Art Styles
    for (const animStyle of compatAnimStyles) {
      const compatArtStyles = getCompatibleArtStyles(animType, animStyle.id);
      assert.ok(
        compatArtStyles.length >= 2,
        `Pair (${animType}, ${animStyle.id}) must support at least 2 Art Styles (got ${compatArtStyles.length})`
      );
    }
  }
});

test('Visual Settings Compatibility System allows legitimate cross-approach combinations and blocks incompatible ones', () => {
  // Hybrid Animation bridges 2D, 3D, rotoscope, and painterly workflows
  assert.equal(
    getAnimationStyleCompatibility('Hybrid Animation', '2D Animation').compatible,
    true
  );
  assert.equal(
    getAnimationStyleCompatibility('Hybrid Animation', 'Realistic 3D').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('Hybrid Animation', '2.5D Animation', 'Chinese Donghua')
      .compatible,
    true
  );

  // Hand-Drawn disables 3D CGI and photorealistic live-action film
  assert.equal(
    getAnimationStyleCompatibility('Hand-Drawn', 'Realistic 3D').compatible,
    false
  );
  assert.equal(
    getArtStyleCompatibility('Hand-Drawn', '2D Animation', 'Photorealistic Sci-Fi Film')
      .compatible,
    false
  );

  // 3D Animation disables 2D Hand-Drawn / Rotoscope while allowing 3D / Photorealistic
  assert.equal(
    getAnimationStyleCompatibility('3D Animation', 'Rotoscope').compatible,
    false
  );
  assert.equal(
    getAnimationStyleCompatibility('3D Animation', 'Realistic 3D').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('3D Animation', 'Realistic 3D', 'Photorealistic').compatible,
    true
  );

  // Art Style depends on BOTH Animation Type AND Animation Style
  assert.equal(
    getArtStyleCompatibility('3D Animation', 'Realistic 3D', 'Sketch').compatible,
    false
  );
  assert.equal(
    getArtStyleCompatibility('Frame-by-Frame', 'Hand-Drawn', 'Sketch').compatible,
    true
  );
});

test('Changing Animation Type or Animation Style automatically clears incompatible selections and never keeps invalid combinations', () => {
  // Start with 2D Animation + 2D Animation + Lantern Rain Anime Painting
  const step1 = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '2D Animation',
  });
  const step2 = applyVisualStylePatchWithCompatibility(step1.config, {
    animationStyle: '2D Animation',
  });
  const step3 = applyVisualStylePatchWithCompatibility(step2.config, {
    artStyle: 'Lantern Rain Anime Painting',
  });
  assert.equal(step3.config.animationType, '2D Animation');
  assert.equal(step3.config.animationStyle, '2D Animation');
  assert.equal(step3.config.artStyle, 'Lantern Rain Anime Painting');
  assert.equal(validateVisualStyleConfig(step3.config).valid, true);

  // Switch Animation Type to Stop Motion -> both Animation Style & Art Style become incompatible and clear to Auto
  const switchedToStopMo = applyVisualStylePatchWithCompatibility(step3.config, {
    animationType: 'Stop Motion',
  });
  assert.equal(switchedToStopMo.config.animationType, 'Stop Motion');
  assert.equal(switchedToStopMo.config.animationStyle, 'Auto');
  assert.equal(switchedToStopMo.config.artStyle, 'Auto');
  assert.deepEqual(switchedToStopMo.resetFields, ['animationStyle', 'artStyle']);
  assert.equal(validateVisualStyleConfig(switchedToStopMo.config).valid, true);

  // Select 3D Animation + Soft / Stylized 3D + Cartoon
  const anim3d = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '3D Animation',
  });
  const soft3d = applyVisualStylePatchWithCompatibility(anim3d.config, {
    animationStyle: 'Soft / Stylized 3D',
  });
  const cartoonArt = applyVisualStylePatchWithCompatibility(soft3d.config, {
    artStyle: 'Cartoon',
  });
  assert.equal(cartoonArt.config.artStyle, 'Cartoon');

  // Switch Animation Style to Realistic 3D (compatible with 3D Animation, incompatible with Cartoon)
  // -> Animation Style updates, Art Style automatically clears to Auto!
  const switchedAnimStyle = applyVisualStylePatchWithCompatibility(cartoonArt.config, {
    animationStyle: 'Realistic 3D',
  });
  assert.equal(switchedAnimStyle.config.animationType, '3D Animation');
  assert.equal(switchedAnimStyle.config.animationStyle, 'Realistic 3D');
  assert.equal(switchedAnimStyle.config.artStyle, 'Auto');
  assert.deepEqual(switchedAnimStyle.resetFields, ['artStyle']);

  // Direct attempt to patch an incompatible Art Style under 2D Animation is rejected/blocked
  const twoDBase = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '2D Animation',
  }).config;
  const blockedArt = applyVisualStylePatchWithCompatibility(twoDBase, {
    artStyle: 'Photorealistic Sci-Fi Film',
  });
  assert.equal(blockedArt.config.artStyle, 'Auto');
});

test('visualRefinementEnabled ON/OFF toggle preserves saved refinement picks while disabling overrides when OFF', () => {
  const defaults = createDefaultVisualStyleConfig();
  assert.equal(defaults.visualRefinementEnabled, true);
  assert.equal(defaults.continuitySettings.enabled, true);

  const customized = applyVisualStylePatchWithCompatibility(defaults, {
    visualRefinement: {
      ...defaults.visualRefinement,
      lighting: 'Cinematic Lighting',
      colorPalette: 'Warm',
    },
  }).config;

  const effOn = resolveEffectiveVisualStyle(customized);
  assert.ok(effOn.lightingPrompt && effOn.lightingPrompt.length > 0);
  assert.ok(effOn.colorPalettePrompt && effOn.colorPalettePrompt.length > 0);
  assert.ok(buildCompactFrameStyleClause(customized).includes(effOn.lightingPrompt));

  const turnedOff = applyVisualStylePatchWithCompatibility(customized, {
    visualRefinementEnabled: false,
  }).config;
  assert.equal(turnedOff.visualRefinementEnabled, false);
  // Underlying choices remain preserved so toggling back ON restores them
  assert.equal(turnedOff.visualRefinement.lighting, 'Cinematic Lighting');
  assert.equal(turnedOff.visualRefinement.colorPalette, 'Warm');

  const effOff = resolveEffectiveVisualStyle(turnedOff);
  assert.equal(effOff.lightingPrompt, null);
  assert.equal(effOff.colorPalettePrompt, null);
  assert.equal(buildCompactFrameStyleClause(turnedOff).includes(effOn.lightingPrompt), false);

  const turnedBackOn = applyVisualStylePatchWithCompatibility(turnedOff, {
    visualRefinementEnabled: true,
  }).config;
  const effRestored = resolveEffectiveVisualStyle(turnedBackOn);
  assert.ok(effRestored.lightingPrompt && effRestored.lightingPrompt.length > 0);
  assert.ok(effRestored.colorPalettePrompt && effRestored.colorPalettePrompt.length > 0);

  // Continuity AI ON/OFF toggle preserves its 7 granular flags
  const continuityOff = applyVisualStylePatchWithCompatibility(turnedBackOn, {
    continuitySettings: {
      ...turnedBackOn.continuitySettings,
      enabled: false,
    },
  }).config;
  assert.equal(continuityOff.continuitySettings.enabled, false);
  assert.equal(continuityOff.continuitySettings.actionDecomposition, true);
  assert.equal(continuityOff.continuitySettings.autoRepairMissingSteps, true);

  const continuityOn = applyVisualStylePatchWithCompatibility(continuityOff, {
    continuitySettings: {
      ...continuityOff.continuitySettings,
      enabled: true,
    },
  }).config;
  assert.equal(continuityOn.continuitySettings.enabled, true);
});



