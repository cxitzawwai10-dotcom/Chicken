import { DirectAiClient, parseStructuredJsonText } from './ai/DirectAiClient';
import { assertStoryInputQualityGate } from './ai/studioAiClient';
import { INTERPRET_STORY_INPUT_SCHEMA } from './ai/schemas';
import test, { mock } from 'node:test';

const TEST_GEMINI_API_KEY = 'test-gemini-key';

/** Test-only HTTP transport; production AI code remains real-provider-only. */
function createTestGeminiTransport(): typeof fetch {
  return async (_input, init) => {
    const headers = new Headers(init?.headers);
    assert.equal(headers.get('x-goog-api-key'), TEST_GEMINI_API_KEY);
    return new Response(
      JSON.stringify({
        candidates: [{
          content: { parts: [{ text: '{"transport":"stubbed","ok":true}' }] },
          finishReason: 'STOP',
        }],
        usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };
}


import assert from 'node:assert/strict';
import {
  NOTIFICATION_STAGES,
  PROCESS_01_STAGES,
  PROCESS_02_STAGES,
  cancelProcessRunInProject,
  formatShotBox1FirstFrame,
  formatShotBox2LastFrame,
  formatShotBox3CompleteCinematic,
  formatShotThreeBoxes,
  pauseProcessRunInProject,
  runCinematicProductionPipeline as runCinematicProductionPipelineWithGenerators,
  resolveStoryConceptFallback,
  runNovelCreationPipeline as runNovelCreationPipelineWithGenerators,
  runSingleChapterPipeline as runSingleChapterPipelineWithGenerators,
  validateSceneForAutomation,
  validateShotForAutomation,
  carryForwardSequenceContinuityIssues,
  carryForwardCinematicContinuityFindings,
  stripNonEnglishAtomicActionSequence,
  buildVisualContinuityDescriptor,
  ensureFramePromptCharacterContinuity,
  type AutomatedPipelineOptions,
  type PipelineAiGenerators,
} from './autoPipeline';
import { approveStoryBlueprintTransaction, buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import { approveSingleChapterTransaction } from './chapterGenerationEngine';
import {
  createProductionSampleStudioProject,
  runV5BlueprintAndChaptersSequentially as runV5BlueprintAndChaptersSequentiallyWithGenerators,
} from './testHelpers';
import {
  applyCompleteNovelEditsTransaction,
  areAllChaptersApproved,
  approveCompleteNovelTransaction,
  createEmptyProject,
  normalizeProject,
  rejectCompleteNovelTransaction,
} from './studioEngine';
import {
  getProcessExecutionState,
  importStandaloneApprovedNovelIntoProject,
  isFinalOutputAvailable,
  validateApprovedNovelSnapshotForProcess02,
} from './twoStageProcess';
import { computeNovelReviewReport } from './novelReviewMetrics';
import type { NovelProject, SceneRecord, ShotRecord, StoryConceptState, StoryIdeaItem, StoryInputForm, WorkflowNotificationEvent } from './types';

/** Test-only live-generator boundary: deterministic fixtures injected through aiGenerators. */
function createTestAiGenerators() {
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
    }, {
      idea_id: 'IDEA_TEST_002', title: 'The Second Yangon Clue',
      genre: 'Mystery', main_theme: 'Truth and memory',
      core_premise: 'A second clue reveals a hidden connection.',
      main_character_concept: 'A careful Yangon archivist',
      central_conflict: 'Following a clue without losing the evidence',
      unique_hook: 'A second reel changes the first discovery',
      short_synopsis: 'A second reel reveals another side of the mystery.',
      cinematic_appeal: 'Rain-soaked Yangon streets and amber-lit archives',
      setting_and_era: 'Yangon, 1998', planned_ending: 'The truth is revealed',
      is_favorite: false, approval_status: 'pending_user_approval', source_tag: 'USER INPUT',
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
      const centralConflict = seeded.story_input.central_conflict?.trim()
        || seeded.story_bible.central_conflict?.trim()
        || 'The archivist must expose a hidden truth without endangering the people who preserved it.';
      seeded.story_input.central_conflict = centralConflict;
      seeded.story_bible.central_conflict = centralConflict;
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
        const chapterCount = Math.max(2, Math.min(3, seeded.story_input.target_chapters || 2));
        seeded.chapter_outline = Array.from({ length: chapterCount }, (_, index) => ({
          chapter_id: 'CH_' + String(index + 1).padStart(3, '0'),
          chapter_number: index + 1,
          title: index === 0 ? 'The Old Film Reel' : 'The Hidden Clue ' + (index + 1),
          objective: 'Advance the central mystery',
          key_turning_point: 'A new clue changes the investigation',
          estimated_parts_count: 1,
          planned_parts: [{
            part_number: 1,
            title: 'The Archive ' + (index + 1),
            narrative_objective: 'Investigate the next clue',
            expected_characters: seeded.characters.map((character) => character.character_name),
            location_id: seeded.world.locations[0]?.location_id ?? null,
          }],
          status: 'not_started',
          approval_status: 'pending_user_approval',
        }));
      }
      if (seeded.chatgpt_import?.parsed_data.props.length && seeded.world.important_objects.length === 0) {
        seeded.world.important_objects = seeded.chatgpt_import.parsed_data.props.map((prop, index) => ({
          object_id: 'OBJ_IMPORTED_' + String(index + 1).padStart(3, '0'),
          name: prop.name,
          description: prop.description,
          current_owner_id: seeded.characters.find((character) => character.character_name === prop.owner)?.character_id ?? null,
          current_location_id: seeded.world.locations.find((location) => location.name === prop.location)?.location_id ?? null,
          narrative_role: prop.narrative_role,
        }));
      }
      const blueprint = buildBlueprintFromProjectFields(seeded, {
        ending_architecture: {
          ending_type: 'Meaningful Resolution',
          planned_ending: seeded.story_input.planned_ending?.trim()
            || 'The archivist reveals the preserved evidence and restores the missing history.',
          climax_payoff: seeded.story_bible.climax_arc?.trim()
            || 'The archivist confronts the source of the concealed evidence.',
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
          art_visual_style: "Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.",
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
        novel_text: `${project.story_input.raw_idea}\n${prose.repeat(12)}`,
        chapter_summary: 'The archivist discovers the first clue in the old film reel.',
        chapter_ending: 'A hidden image reveals the next step.',
      };
    }),
    convertChapterToScenes: mock.fn((project: NovelProject, chapterId: string) => {
      const partId = project.chapters.find((chapter) => chapter.chapter_id === chapterId)?.parts[0]?.part_id ?? (chapterId + '_PART_001');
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
        dialogue: scene.dialogue?.length
          ? index === 0
            ? scene.dialogue.map((line) => `${line.character}: ${line.line}`).join('\\n')
            : ''
          : shot.dialogue,
        dialogue_character_ids: scene.dialogue?.length
          ? index === 0
            ? scene.dialogue.map((line) => line.character_id).filter((id): id is string => Boolean(id))
            : []
          : shot.dialogue_character_ids,
      }))
    ),
  };
}

const testAiGenerators = createTestAiGenerators();
const withTestAiGenerators = (options: AutomatedPipelineOptions = {}): AutomatedPipelineOptions => ({
  ...options,
  aiGenerators: options.aiGenerators ?? testAiGenerators,
});

const runNovelCreationPipeline = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runNovelCreationPipelineWithGenerators(project, withTestAiGenerators(options));
const runSingleChapterPipeline = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runSingleChapterPipelineWithGenerators(project, withTestAiGenerators(options));
const runCinematicProductionPipeline = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runCinematicProductionPipelineWithGenerators(project, withTestAiGenerators(options));
const runV5BlueprintAndChaptersSequentially = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runV5BlueprintAndChaptersSequentiallyWithGenerators(project, withTestAiGenerators(options));

test('Process 02 resume revalidates the persisted approval and refuses a rejected historical snapshot', async () => {
  const p1 = await runV5BlueprintAndChaptersSequentially(createEmptyProject(
    'PROJECT_P2_RESUME_APPROVAL_GATE',
    'Resume Approval Gate'
  ), {
    topicHint: 'Resume approval enforcement regression',
    stepDelayMs: 0,
  });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved for Process 02');
  assert.equal((await validateApprovedNovelSnapshotForProcess02(approved)).valid, true);

  const rejected = rejectCompleteNovelTransaction(approved, 'Approval revoked for revision');
  const resumeCandidate = structuredClone(rejected);
  resumeCandidate.process_architecture!.process_02_run!.status = 'PAUSED';

  await assert.rejects(
    () => runCinematicProductionPipeline(resumeCandidate, {
      resumeFromCheckpoint: true,
      chapterId: 'CH_001',
      stepDelayMs: 0,
    }),
    /rejected|revision|approval/i
  );
});

test('workflow suite retains a test-only Gemini HTTP transport fixture', async () => {
  const client = new DirectAiClient();
  const response = await client.generate(
    { userPrompt: 'Return a small JSON health response.', responseFormat: 'json' },
    { keyId: 'test-gemini-key', provider: 'Gemini', modelId: 'gemini-4-hydrogen' },
    {
      transportMode: 'direct_fetch',
      ephemeralApiKey: TEST_GEMINI_API_KEY,
      fetchImpl: createTestGeminiTransport(),
    }
  );

  assert.equal(response.provider, 'Gemini');
  assert.equal(response.text, '{"transport":"stubbed","ok":true}');
});

test('NOTIFICATION_STAGES defines all 16 required stages partitioned into Process 01 (1–6) and Process 02 (7–16)', () => {
  const expectedLabels = [
    'Analyzing User Input',
    'Developing Story Concept',
    'Building Story Structure',
    'Generating Complete Novel',
    'Checking Story Continuity',
    'Creating Story Bible',
    'Converting Novel into Screenplay',
    'Breaking Down Scenes',
    'Breaking Down Shots',
    'Generating First Frame Prompts',
    'Generating Last Frame Prompts',
    'Generating Motion & Cinematic Prompts',
    'Running AI Quality Validation',
    'Automatically Approving Valid Outputs',
    'Preparing Final Production Package',
    'Final Output Ready',
  ];
  assert.equal(NOTIFICATION_STAGES.length, 16);
  assert.deepEqual(
    NOTIFICATION_STAGES.map((s) => s.label),
    expectedLabels
  );
  assert.equal(PROCESS_01_STAGES.length, 6);
  assert.equal(PROCESS_02_STAGES.length, 10);
  assert.deepEqual(
    [...PROCESS_01_STAGES, ...PROCESS_02_STAGES].map((s) => s.stage_id),
    NOTIFICATION_STAGES.map((s) => s.stage_id)
  );
});

test('AI Novel Creation accepts empty preferences and reaches Blueprint approval through its own pipeline mode', async () => {
  const project = createEmptyProject('PROJECT_AI_NOVEL_EMPTY_INPUT', 'Untitled Story');
  const result = await runNovelCreationPipeline(project, {
    inputMode: 'ai_novel_creation',
    stepDelayMs: 0,
  });

  assert.equal(result.completed, false);
  assert.equal(result.awaitingUserApproval, true);
  assert.equal(result.awaitingBlueprintApproval, true);
  assert.equal(result.project.novel_ideas.length, 2, 'AI Novel Creation retains its idea-choice candidates');
  assert.equal(result.project.selected_idea_id, result.project.novel_ideas[0]?.idea_id);
  assert.ok(result.project.story_input.raw_idea.trim().length > 0);
  assert.equal(result.project.story_blueprint?.status, 'under_review');
  assert.ok(result.project.chapters.every((chapter) => chapter.parts.length === 0));
  assert.equal(getProcessExecutionState(result.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.equal(getProcessExecutionState(result.project, 'process_02').status, 'IDLE');
});

test('AI Novel Creation deterministic engine contract runs Blueprint approval through Chapter and Process 02 Scene/Shot generation', async () => {
  const aiGenerators = createTestAiGenerators();
  const ideaAndBlueprint = await runNovelCreationPipeline(
    createEmptyProject('PROJECT_AI_NOVEL_FULL_CONTRACT', 'AI Novel Contract'),
    {
      inputMode: 'ai_novel_creation',
      topicHint: 'A 1998 Yangon archive mystery grounded in its approved Blueprint',
      stepDelayMs: 0,
      aiGenerators,
    }
  );

  assert.equal(ideaAndBlueprint.completed, false);
  assert.equal(ideaAndBlueprint.awaitingBlueprintApproval, true);
  assert.equal(ideaAndBlueprint.project.story_blueprint?.status, 'under_review');
  assert.ok(ideaAndBlueprint.project.novel_ideas.length > 0);
  assert.equal(ideaAndBlueprint.project.selected_idea_id, ideaAndBlueprint.project.novel_ideas[0]?.idea_id);
  assert.ok(ideaAndBlueprint.project.chapters.every((chapter) => chapter.parts.length === 0));

  const blueprintApproved = approveStoryBlueprintTransaction(
    ideaAndBlueprint.project,
    'Approve deterministic AI Novel Creation Blueprint contract fixture'
  );
  assert.equal(blueprintApproved.story_blueprint?.status, 'approved');
  const chapterId = blueprintApproved.story_blueprint?.chapter_outlines[0]?.chapter_id;
  assert.ok(chapterId, 'Approved Blueprint must provide the first Chapter ID');

  const chapterDraft = await runSingleChapterPipeline(blueprintApproved, {
    chapterId,
    stepDelayMs: 0,
    aiGenerators,
  });
  assert.equal(chapterDraft.completed, true);
  assert.equal(chapterDraft.awaitingUserApproval, true);
  const generatedChapter = chapterDraft.project.chapters.find((chapter) => chapter.chapter_id === chapterId);
  assert.ok(generatedChapter);
  assert.equal(generatedChapter.approval_status, 'pending_user_approval');
  assert.ok(generatedChapter.parts.length > 0);
  assert.ok(generatedChapter.parts.every((part) => part.novel_text.trim().length >= 120));

  const chapterApproved = approveSingleChapterTransaction(
    chapterDraft.project,
    chapterId,
    'Approve deterministic AI Novel Creation Chapter fixture'
  );
  assert.equal(
    chapterApproved.chapters.find((chapter) => chapter.chapter_id === chapterId)?.approval_status,
    'approved'
  );
  assert.equal((await validateApprovedNovelSnapshotForProcess02(chapterApproved)).valid, true);

  const process02 = await runCinematicProductionPipeline(chapterApproved, {
    chapterId,
    stepDelayMs: 0,
    aiGenerators,
  });
  assert.equal(process02.completed, true);
  const process02State = getProcessExecutionState(process02.project, 'process_02');
  assert.equal(process02State.status, 'COMPLETED');
  assert.equal(process02State.selected_chapter_id, chapterId);
  assert.ok(process02.project.scenes.length >= 1);
  assert.ok(process02.project.shots.length >= 2);

  const sceneIds = new Set(process02.project.scenes.map((scene) => scene.scene_id));
  for (const scene of process02.project.scenes) {
    assert.equal(scene.source_chapter_id, chapterId);
    assert.ok(scene.source_blueprint_version_id, 'Scene must retain approved Blueprint provenance');
  }
  for (const shot of process02.project.shots) {
    assert.ok(sceneIds.has(shot.scene_id), 'Every generated Shot must belong to a generated Scene');
    assert.equal(shot.approval_status, 'approved');
    assert.ok(shot.source_blueprint_version_id, 'Shot must retain approved Blueprint provenance');
    assert.equal(validateShotForAutomation(shot).valid, true);
  }
  assert.equal(isFinalOutputAvailable(process02.project, chapterId), true);
});

test('Process 02 rejects scene output linked to another Chapter without deleting existing Chapter scenes or shots', async () => {
  const aiGenerators = createTestAiGenerators();
  const originalConvert = aiGenerators.convertChapterToScenes;
  aiGenerators.convertChapterToScenes = mock.fn((project, chapterId) =>
    originalConvert(project, chapterId).map((scene) => ({
      ...scene,
      source_chapter_id: 'CH_WRONG',
    }))
  );

  const p1 = await runV5BlueprintAndChaptersSequentially(
    createEmptyProject('PROJECT_WRONG_SCENE_CHAPTER', 'Wrong Chapter Reference'),
    {
      topicHint: 'A short mystery about a sealed archive',
      stepDelayMs: 0,
      aiGenerators,
    }
  );
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved for chapter traceability test');
  const fixture = createProductionSampleStudioProject('PRESERVED_SCENE_FIXTURE');
  const existingScene = {
    ...fixture.scenes[0],
    scene_id: 'SCENE_EXISTING_CH_001',
    source_chapter_id: 'CH_001',
  };
  const existingShot = {
    ...fixture.shots[0],
    shot_id: 'SHOT_EXISTING_CH_001',
    scene_id: existingScene.scene_id,
  };
  approved.scenes = [existingScene];
  approved.shots = [existingShot];

  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators,
  });

  assert.equal(result.completed, false);
  assert.match(
    getProcessExecutionState(result.project, 'process_02').error_message || '',
    /instead of selected Chapter "CH_001"/
  );
  assert.deepEqual(result.project.scenes.map((scene) => scene.scene_id), [existingScene.scene_id]);
  assert.deepEqual(result.project.shots.map((shot) => shot.shot_id), [existingShot.shot_id]);
});

test('Process 02 preserves existing Chapter scenes and shots when scene conversion returns no scenes', async () => {
  const aiGenerators = createTestAiGenerators();
  aiGenerators.convertChapterToScenes = mock.fn(() => []);

  const p1 = await runV5BlueprintAndChaptersSequentially(
    createEmptyProject('PROJECT_EMPTY_SCENE_OUTPUT', 'Empty Scene Output'),
    {
      topicHint: 'A short mystery about a sealed archive',
      stepDelayMs: 0,
      aiGenerators,
    }
  );
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved for empty scene output test');
  const fixture = createProductionSampleStudioProject('PRESERVED_EMPTY_OUTPUT_FIXTURE');
  const existingScene = {
    ...fixture.scenes[0],
    scene_id: 'SCENE_PRESERVED_EMPTY_OUTPUT',
    source_chapter_id: 'CH_001',
  };
  const existingShot = {
    ...fixture.shots[0],
    shot_id: 'SHOT_PRESERVED_EMPTY_OUTPUT',
    scene_id: existingScene.scene_id,
  };
  approved.scenes = [existingScene];
  approved.shots = [existingShot];

  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators,
  });

  assert.equal(result.completed, false);
  assert.match(getProcessExecutionState(result.project, 'process_02').error_message || '', /returned no valid scenes/);
  assert.deepEqual(result.project.scenes.map((scene) => scene.scene_id), [existingScene.scene_id]);
  assert.deepEqual(result.project.shots.map((shot) => shot.shot_id), [existingShot.shot_id]);
});

test('V5 Process 01 stops at Full Story Blueprint AWAITING_USER_APPROVAL with 0 prose, enforces single-chapter gate, and unlocks Process 02 immediately per approved chapter', async () => {
  const empty = createEmptyProject('PROJECT_TWO_STAGE_1', 'Untitled Story');
  const p1Events: WorkflowNotificationEvent[] = [];
  const p2Events: WorkflowNotificationEvent[] = [];

  // 1. Run Process 01 -> MUST stop after Stage 3 Blueprint with 0 chapter prose!
  const bpRes = await runNovelCreationPipeline(empty, {
    topicHint: '၁၉၉၅ မန္တလေးမြို့ ရှေးဟောင်းရုပ်သေးရုံ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    onProgress: (ev) => {
      p1Events.push(ev);
    },
  });

  assert.equal(bpRes.completed, false);
  assert.equal(bpRes.awaitingUserApproval, true);
  assert.equal(bpRes.awaitingBlueprintApproval, true);
  assert.ok(
    bpRes.project.chapters.every(
      (c) => c.parts.length === 0 && c.chapter_lifecycle_status === 'PLANNED'
    ),
    'Blueprint stage must NOT generate chapter prose in bulk'
  );
  assert.equal(bpRes.project.story_blueprint?.status, 'under_review');
  assert.ok((bpRes.project.story_blueprint?.chapter_outlines.length ?? 0) >= 2);
  assert.equal(getProcessExecutionState(bpRes.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.equal(getProcessExecutionState(bpRes.project, 'process_02').status, 'IDLE');
  assert.equal(bpRes.project.scenes.length, 0);
  assert.equal(bpRes.project.shots.length, 0);
  assert.equal(isFinalOutputAvailable(bpRes.project), false);
  assert.deepEqual(
    p1Events.filter((e) => e.status === 'completed').map((e) => e.label),
    PROCESS_01_STAGES.slice(0, 3).map((s) => s.label)
  );

  // 2. Single-chapter generation MUST refuse until Blueprint is explicitly approved
  await assert.rejects(
    () =>
      runSingleChapterPipeline(bpRes.project, {
        chapterId: 'CH_001',
        }),
    /Blueprint/i
  );

  // 3. Explicit Blueprint approval unlocks Chapter 1 ONLY (Chapter 2 stays locked until Ch 1 approved)
  const bpApproved = approveStoryBlueprintTransaction(bpRes.project, 'Blueprint approved');
  assert.equal(bpApproved.story_blueprint?.status, 'approved');
  await assert.rejects(
    () =>
      runSingleChapterPipeline(bpApproved, {
        chapterId: 'CH_002',
        }),
    /Chapter 1 must be approved/i
  );

  // 4. Generate strictly Chapter 1 ONLY -> stops in REVIEW_REQUIRED (NOT auto-approved!)
  const ch1DraftRes = await runSingleChapterPipeline(bpApproved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    });
  assert.equal(ch1DraftRes.completed, true);
  assert.equal(ch1DraftRes.awaitingUserApproval, true);
  assert.equal(
    ch1DraftRes.project.chapters.find((c) => c.chapter_id === 'CH_001')?.approval_status,
    'pending_user_approval'
  );
  assert.equal(
    ch1DraftRes.project.chapters.find((c) => c.chapter_id === 'CH_001')?.chapter_lifecycle_status,
    'REVIEW_REQUIRED'
  );
  assert.ok(
    ch1DraftRes.project.chapters
      .filter((c) => c.chapter_id !== 'CH_001')
      .every((c) => c.parts.length === 0),
    'Other chapters must remain unwritten when generating CH_001'
  );
  assert.equal(ch1DraftRes.project.story_memory.memory_version, 0, 'Memory must NOT commit before chapter approval');

  // Process 02 MUST refuse before Chapter 1 is approved
  assert.equal((await validateApprovedNovelSnapshotForProcess02(ch1DraftRes.project)).valid, false);
  await assert.rejects(
    () => runCinematicProductionPipeline(ch1DraftRes.project, { chapterId: 'CH_001', stepDelayMs: 0 }),
    /approved chapter/i
  );

  // Chapter approval must reject stale/mismatched Blueprint provenance before mutating the draft.
  const wrongBlueprintId = structuredClone(ch1DraftRes.project);
  const wrongIdChapter = wrongBlueprintId.chapters.find((entry) => entry.chapter_id === 'CH_001')!;
  wrongIdChapter.versions![wrongIdChapter.versions!.length - 1].blueprint_version_id = 'BVER_STALE';
  assert.throws(() => approveSingleChapterTransaction(wrongBlueprintId, 'CH_001'), /stale or mismatched Blueprint version/i);

  const wrongBlueprintNumber = structuredClone(ch1DraftRes.project);
  const wrongNumberChapter = wrongBlueprintNumber.chapters.find((entry) => entry.chapter_id === 'CH_001')!;
  const latestWrongNumber = wrongNumberChapter.versions![wrongNumberChapter.versions!.length - 1];
  latestWrongNumber.blueprint_version_number = (latestWrongNumber.blueprint_version_number ?? 0) + 1;
  assert.throws(() => approveSingleChapterTransaction(wrongBlueprintNumber, 'CH_001'), /stale or mismatched Blueprint version/i);

  const wrongBlueprintHash = structuredClone(ch1DraftRes.project);
  const wrongHashChapter = wrongBlueprintHash.chapters.find((entry) => entry.chapter_id === 'CH_001')!;
  wrongHashChapter.versions![wrongHashChapter.versions!.length - 1].blueprint_content_hash = 'bph_' + '0'.repeat(64);
  assert.throws(() => approveSingleChapterTransaction(wrongBlueprintHash, 'CH_001'), /stale or mismatched Blueprint version/i);

  // 5. Explicit Chapter 1 Approval commits Continuity Memory AND immediately unlocks Process 02 for CH_001 WITHOUT Complete Novel Approval!
  const ch1Approved = approveSingleChapterTransaction(
    ch1DraftRes.project,
    'CH_001',
    'Reviewed Chapter 1 Burmese prose & approved.'
  );
  assert.equal(ch1Approved.chapters[0].approval_status, 'approved');
  assert.equal(ch1Approved.chapters[0].chapter_lifecycle_status, 'APPROVED');
  assert.ok(ch1Approved.story_memory.memory_version >= 1);
  assert.equal(ch1Approved.complete_novel_review.approval_status !== 'approved', true);
  assert.equal((await validateApprovedNovelSnapshotForProcess02(ch1Approved)).valid, true);

  // 6. Explicit trigger of Process 02 works IMMEDIATELY for approved CH_001 and tracks ChapterCinematicJobRecord
  const p2Res = await runCinematicProductionPipeline(ch1Approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onProgress: (ev) => {
      p2Events.push(ev);
    },
  });

  assert.equal(p2Res.completed, true);
  const p1Run = getProcessExecutionState(p2Res.project, 'process_01');
  const p2Run = getProcessExecutionState(p2Res.project, 'process_02');
  assert.ok(p2Run.run_id);
  assert.notEqual(p1Run.run_id, p2Run.run_id);
  assert.equal(p2Run.status, 'COMPLETED');
  assert.equal(p2Run.selected_chapter_id, 'CH_001');
  assert.equal(p2Res.project.workflow.screenplay_approval_status, 'approved');
  assert.ok(p2Res.project.scenes.length >= 1);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  assert.ok(p2Res.project.shots.length >= 2);
  assert.ok(
    p2Res.project.chapter_cinematic_jobs?.some(
      (j) => j.source_chapter_id === 'CH_001' && j.status === 'completed'
    )
  );
  for (const sc of p2Res.project.scenes) {
    assert.equal(sc.approval_status, 'approved');
  }
  for (const sh of p2Res.project.shots) {
    assert.equal(sh.approval_status, 'approved');
    assert.equal(validateShotForAutomation(sh).valid, true);
  }
  assert.deepEqual(
    p2Events.filter((e) => e.status === 'completed').map((e) => e.label),
    PROCESS_02_STAGES.map((s) => s.label)
  );
  assert.equal(isFinalOutputAvailable(p2Res.project, 'CH_001'), true);

  // 7. Complete remaining chapters sequentially and finalize Complete Novel Approval without wiping Process 02 outputs
  let cur = p2Res.project;
  const remainingOutlines = (cur.story_blueprint?.chapter_outlines ?? [])
    .filter((o) => o.chapter_id !== 'CH_001')
    .sort((a, b) => a.chapter_number - b.chapter_number);
  for (const out of remainingOutlines) {
    const chRes = await runSingleChapterPipeline(cur, {
      chapterId: out.chapter_id,
      stepDelayMs: 0,
      });
    cur = approveSingleChapterTransaction(chRes.project, out.chapter_id);
  }
  assert.equal(areAllChaptersApproved(cur), true);
  const finalNovel = approveCompleteNovelTransaction(cur, 'All chapters assembled & approved.');
  assert.equal(finalNovel.complete_novel_review.approval_status, 'approved');
  assert.equal(getProcessExecutionState(finalNovel, 'process_01').status, 'COMPLETED');
  assert.ok(finalNovel.shots.length >= 2, 'Existing Process 02 outputs must remain intact after Final Novel Approval');
});

test('inline novel edit & rejection preserve existing immutable Process 02 snapshot while marking Process 01 needs_revision', async () => {
  const empty = createEmptyProject('PROJECT_EDIT_IMMUTABLE', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၉၂ ပုဂံမြို့ ရှေးဟောင်းပေစာ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    });
  const approvedV1 = approveCompleteNovelTransaction(p1.project, 'Initial approval v1');
  const v1SnapshotId = approvedV1.process_architecture?.process_02_source_snapshot?.snapshot_id;
  const v1Text =
    approvedV1.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text;
  assert.ok(v1SnapshotId);

  const firstCh = approvedV1.chapters[0];
  const firstPart = firstCh.parts[0];
  const edited = applyCompleteNovelEditsTransaction(approvedV1, {
    chapterEdits: [
      {
        chapter_id: firstCh.chapter_id,
        part_id: firstPart.part_id,
        novel_text: `${firstPart.novel_text}\n\n[User edited paragraph awaiting re-approval]`,
      },
    ],
  });

  assert.equal(edited.complete_novel_review.approval_status, 'pending_user_approval');
  assert.equal(edited.process_architecture?.process_01_status, 'needs_revision');
  assert.equal(getProcessExecutionState(edited, 'process_01').status, 'AWAITING_USER_APPROVAL');
  // Immutable Process 02 snapshot MUST remain v1 until user explicitly re-approves
  assert.equal(edited.process_architecture?.process_02_source_snapshot?.snapshot_id, v1SnapshotId);
  assert.equal(
    edited.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text,
    v1Text
  );

  const rejected = rejectCompleteNovelTransaction(edited, 'Request stronger ending pacing');
  assert.equal(rejected.process_architecture?.process_01_status, 'needs_revision');
  assert.equal(rejected.process_architecture?.process_02_source_snapshot?.snapshot_id, v1SnapshotId);

  // Re-approving chapters + complete novel mints a fresh snapshot version
  const reapproved = approveCompleteNovelTransaction(rejected, 'Approved v2');
  assert.equal(reapproved.complete_novel_review.approval_status, 'approved');
  assert.notEqual(
    reapproved.process_architecture?.process_02_source_snapshot?.snapshot_id,
    v1SnapshotId
  );
  assert.ok(
    reapproved.process_architecture?.process_02_source_snapshot?.chapters[0].compiled_text.includes(
      '[User edited paragraph awaiting re-approval]'
    )
  );
});

test('two-stage pipeline validates V5 chapters and preserves Process 02 quality gates without silently approving bad data', async () => {
  const empty = createEmptyProject('PROJECT_AUTO_REPAIR', 'Untitled Story');

  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    storyInput: {
      title: 'မိုးရေစက်ထဲက အိမ်ဟောင်း',
      raw_idea:
        '၁၉၈၈ ရန်ကုန်မြို့ရှိ ရှေးဟောင်းအိမ်ကြီးတစ်လုံးတွင် နှစ်ပေါင်းသုံးဆယ်ကြာ ဖုံးကွယ်ထားသော မိသားစုသက်သေစာချုပ်ကို ရှာဖွေသည့် ဝတ္ထု။',
      genre: 'Mystery Drama',
      target_chapters: 2,
    },
    stepDelayMs: 0,
    aiGenerators: testAiGenerators,
  });

  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(areAllChaptersApproved(p1.project), true);

  const approved = approveCompleteNovelTransaction(p1.project, 'Approved in V5');
  const p2 = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001', stepDelayMs: 0, aiGenerators: testAiGenerators,
  });
  assert.equal(p2.completed, true);
  assert.equal(isFinalOutputAvailable(p2.project), true);
});

test('Process 02 refuses silent approval on unrecoverable validation failure, blocks Final Output, and preserves data', async () => {
  const empty = createEmptyProject('PROJECT_AUTO_BLOCKED', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: 'Test Unrecoverable Shot Validation Failure',
    stepDelayMs: 0,
    });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  const p2Events: WorkflowNotificationEvent[] = [];

  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onProgress: (ev) => {
      p2Events.push(ev);
    },
    faultInjector: {
      corruptStage: 'running_ai_quality_validation',
      unrecoverable: true,
    },
  });

  assert.equal(result.completed, false);
  assert.equal(getProcessExecutionState(result.project, 'process_02').status, 'ERROR');
  assert.equal(result.project.automation_run.status, 'failed');
  assert.ok(result.blockedReason?.includes('failed quality validation'));
  assert.ok(
    p2Events.some((e) => e.status === 'blocked' && e.stage_id === 'running_ai_quality_validation')
  );

  // Never reaches Final Output Ready and never silently approves the invalid shot
  assert.equal(
    p2Events.some((e) => e.stage_id === 'final_output_ready' && e.status === 'completed'),
    false
  );
  assert.equal(isFinalOutputAvailable(result.project), false);
  const firstShot = result.project.shots[0];
  assert.equal(firstShot.approval_status, 'needs_revision');
  assert.ok(result.project.chapters.length >= 2);
  assert.ok(result.project.scenes.length >= 1);
});

test('strict 3-box formatter separates Box 1, Box 2, and combines all 8 required sections inside Box 3', () => {
  const sample = createProductionSampleStudioProject('PROJECT_3BOX');
  const firstShot = sample.shots[0];
  const lastShot = sample.shots[sample.shots.length - 1];
  const firstScene = sample.scenes.find((s) => s.scene_id === firstShot.scene_id);
  const lastScene = sample.scenes.find((s) => s.scene_id === lastShot.scene_id);

  const boxes = formatShotThreeBoxes(firstShot, firstScene);
  assert.equal(boxes.box1FirstFrame, formatShotBox1FirstFrame(firstShot));
  assert.equal(boxes.box2LastFrame, formatShotBox2LastFrame(firstShot));
  assert.equal(
    boxes.box3CompleteMotionAndCinematic,
    formatShotBox3CompleteCinematic(firstShot, firstScene)
  );

  // Box 1 only first frame
  assert.ok(boxes.box1FirstFrame.includes(firstShot.first_frame_prompt.trim()));
  assert.equal(boxes.box1FirstFrame.includes('Negative Prompt'), false);
  assert.equal(boxes.box1FirstFrame.includes('SHOT TRANSITION & CONTINUITY'), false);

  // Box 2 only last frame
  assert.ok(boxes.box2LastFrame.includes(firstShot.last_frame_prompt.trim()));
  assert.equal(boxes.box2LastFrame.includes('Camera & Cinematography'), false);
  assert.equal(boxes.box2LastFrame.includes('SHOT TRANSITION & CONTINUITY'), false);

  // Box 3 contains ALL 8 required sections in one single copyable box, Section 7 before Section 8
  const b3 = boxes.box3CompleteMotionAndCinematic;
  assert.ok(b3.includes('1. Motion Prompt (Timed Actions)'));
  assert.ok(b3.includes('2. Dialogue & Voice Direction'));
  assert.ok(b3.includes('3. Camera & Cinematography'));
  assert.ok(b3.includes('4. Lighting & Environment'));
  assert.ok(b3.includes('5. Sound Effects & Ambient Sound'));
  assert.ok(b3.includes('6. Background Music'));
  assert.ok(b3.includes('7. Shot Transition & Continuity'));
  assert.ok(b3.includes('SHOT TRANSITION & CONTINUITY'));
  assert.ok(b3.includes('- Incoming Transition:'));
  assert.ok(b3.includes('- Outgoing Transition:'));
  assert.ok(b3.includes('- Transition Type:'));
  assert.ok(b3.includes('- Transition Timing:'));
  assert.ok(b3.includes('- Visual Continuity:'));
  assert.ok(b3.includes('- Audio Continuity:'));
  assert.ok(b3.includes('8. Negative Prompt'));
  assert.ok(b3.indexOf('7. Shot Transition & Continuity') < b3.indexOf('8. Negative Prompt'));

  // The production formatter supplies stable transition defaults when sample shots have no transition metadata.
  assert.equal(firstShot.transition_continuity, undefined);
  assert.match(boxes.box3CompleteMotionAndCinematic, /- Incoming Transition: Fade In/);
  assert.equal(lastShot.transition_continuity, undefined);
  const lastBoxes = formatShotThreeBoxes(lastShot, lastScene);
  assert.match(lastBoxes.box3CompleteMotionAndCinematic, /- Outgoing Transition: Hard Cut/);
});

test('two-stage workflow switches cleanly between My Own Story and Generate Ideas modes on the same project', async () => {
  const proj = createEmptyProject('PROJECT_MODE_SWITCH', 'Untitled Story');

  // 1. Run My Own Story mode -> approve -> Process 02
  const manualP1 = await runV5BlueprintAndChaptersSequentially(proj, {
    inputMode: 'manual_story',
    stepDelayMs: 0,
    storyInput: {
      title: 'မန္တလေးညနေခင်း',
      raw_idea:
        '၁၉၉၂ မန္တလေးဈေးချိုနာရီစင်အောက်မှ ပျောက်ဆုံးနေသော မှတ်စုစာအုပ်ကို ရှာဖွေသည့် ဇာတ်လမ်း။',
      genre: 'Mystery',
      target_chapters: 2,
    },
  });
  assert.equal(manualP1.awaitingUserApproval, true);
  assert.equal(manualP1.project.project.title, 'မန္တလေးညနေခင်း');
  const manualP2 = await runCinematicProductionPipeline(
    approveCompleteNovelTransaction(manualP1.project, 'Manual mode approved'),
    { chapterId: 'CH_001', stepDelayMs: 0 }
  );
  assert.equal(manualP2.completed, true);
  assert.equal(manualP2.project.scenes.length, 2, 'Process 02 must preserve both generated Scenes');
  assert.equal(manualP2.project.shots.length, 4, 'Each of the two Scenes must contain two generated Shots');
  assert.deepEqual(
    manualP2.project.shots.map((shot) => shot.scene_id),
    manualP2.project.scenes.flatMap((scene) => [scene.scene_id, scene.scene_id])
  );

  // 2. Switch to Generate Ideas mode with a new topicHint -> approve -> Process 02
  const ideaP1 = await runV5BlueprintAndChaptersSequentially(manualP2.project, {
    inputMode: 'generate_ideas',
    topicHint: 'ပုဂံရှေးဟောင်းဘုရား လျှို့ဝှက်မြေပုံ',
    stepDelayMs: 0,
    });
  assert.equal(ideaP1.awaitingUserApproval, true);
  assert.equal(ideaP1.project.project.title, 'ပုဂံရှေးဟောင်းဘုရား လျှို့ဝှက်မြေပုံ');
  const ideaP2 = await runCinematicProductionPipeline(
    approveCompleteNovelTransaction(ideaP1.project, 'Idea mode approved'),
    { chapterId: 'CH_001', stepDelayMs: 0 }
  );
  assert.equal(ideaP2.completed, true);
  assert.ok(ideaP2.project.shots.every((s) => s.approval_status === 'approved'));

  // Generate Idea must retain exactly one generated candidate even when the test generator returns two.
  assert.equal(ideaP1.project.novel_ideas.length, 1);
  assert.equal(ideaP2.project.novel_ideas.length, 1);

  // Legacy projects that already contain multiple ideas must still allow an explicit selection.
  const legacyIdeasProject = structuredClone(ideaP2.project);
  const legacySecondIdea = {
    ...legacyIdeasProject.novel_ideas[0],
    idea_id: 'IDEA_LEGACY_SECOND',
    title: 'Legacy Second Idea',
  };
  legacyIdeasProject.novel_ideas.push(legacySecondIdea);
  const chosenP1 = await runV5BlueprintAndChaptersSequentially(legacyIdeasProject, {
    inputMode: 'generate_ideas',
    selectedIdeaId: legacySecondIdea.idea_id,
    topicHint: legacySecondIdea.title,
    stepDelayMs: 0,
  });
  assert.equal(chosenP1.awaitingUserApproval, true);
  assert.equal(chosenP1.project.selected_idea_id, legacySecondIdea.idea_id);
  assert.equal(chosenP1.project.project.title, legacySecondIdea.title);
});

test('Long Novel completes all 12 approved Chapters and produces exact multi-Scene/multi-Shot output for the selected final Chapter', async () => {
  const project = createEmptyProject('PROJECT_LONG_NOVEL_12_CHAPTERS', 'Twelve Chapter Mystery');
  const aiGenerators = createTestAiGenerators();
  const originalGenerateBlueprint = aiGenerators.generateFullStoryBlueprint;
  assert.ok(originalGenerateBlueprint);

  aiGenerators.generateFullStoryBlueprint = mock.fn(async (sourceProject: NovelProject) => {
    const blueprint = await originalGenerateBlueprint(sourceProject);
    const firstOutline = blueprint.chapter_outlines[0];
    assert.ok(firstOutline, 'The deterministic test Blueprint must contain a base Chapter outline');
    return {
      ...blueprint,
      chapter_outlines: Array.from({ length: 12 }, (_, index) => ({
        ...firstOutline,
        chapter_id: 'CH_' + String(index + 1).padStart(3, '0'),
        chapter_number: index + 1,
        title: 'Long Novel Chapter ' + (index + 1),
      })),
    };
  });

  const p1 = await runV5BlueprintAndChaptersSequentially(project, {
    inputMode: 'manual_story',
    storyInput: {
      ...project.story_input,
      title: 'Twelve Chapter Mystery',
      raw_idea: 'An archivist follows twelve connected clues to restore a missing historical record.',
      genre: 'Mystery',
      target_chapters: 12,
    },
    stepDelayMs: 0,
    aiGenerators,
  });

  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(p1.project.story_blueprint?.chapter_outlines.length, 12);
  assert.equal(p1.project.chapters.length, 12);
  assert.deepEqual(
    p1.project.chapters.map((chapter) => chapter.chapter_id),
    Array.from({ length: 12 }, (_, index) => 'CH_' + String(index + 1).padStart(3, '0'))
  );
  assert.ok(p1.project.chapters.every((chapter) => chapter.approval_status === 'approved'));
  assert.ok(p1.project.chapters.every((chapter) => chapter.parts.length > 0));

  const approved = approveCompleteNovelTransaction(p1.project, 'All twelve Long Novel Chapters reviewed and approved');
  assert.equal(approved.complete_novel_review.approval_status, 'approved');

  const productionTemplate = createProductionSampleStudioProject('LONG_FORM_PROCESS_02_FIXTURE');
  const templateScene = productionTemplate.scenes[0];
  const templateShot = productionTemplate.shots[0];
  assert.ok(templateScene);
  assert.ok(templateShot);
  aiGenerators.convertChapterToScenes = mock.fn((sourceProject: NovelProject, chapterId: string) => {
    const partId = sourceProject.chapters.find((chapter) => chapter.chapter_id === chapterId)?.parts[0]?.part_id;
    assert.ok(partId, 'The selected approved Chapter must have a source Part');
    return Array.from({ length: 13 }, (_, index) => ({
      ...templateScene,
      scene_id: chapterId + '_LONG_SCENE_' + String(index + 1).padStart(2, '0'),
      scene_number: index + 1,
      source_chapter_id: chapterId,
      source_part_id: partId,
    }));
  });
  aiGenerators.generateShotsForScene = mock.fn((_sourceProject: NovelProject, scene: SceneRecord) =>
    Array.from({ length: 10 }, (_, index) => ({
      ...templateShot,
      shot_id: scene.scene_id + '_SHOT_' + String(index + 1).padStart(2, '0'),
      scene_id: scene.scene_id,
      shot_number: index + 1,
      dialogue_character_ids: templateShot.dialogue_character_ids ?? [],
    }))
  );

  const p2 = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_012',
    stepDelayMs: 0,
    aiGenerators,
  });

  assert.equal(p2.completed, true);
  assert.equal(p2.project.scenes.length, 13, 'Long-form Chapter must retain all generated Scenes without a count cap');
  assert.equal(p2.project.shots.length, 130, 'Long-form Chapter must retain all 130 generated Shots without per-scene or prompt-box caps');
  assert.ok(p2.project.scenes.every((scene) => scene.source_chapter_id === 'CH_012'));
  assert.ok(p2.project.shots.every((shot) =>
    p2.project.scenes.some((scene) => scene.scene_id === shot.scene_id)
  ));
  assert.equal(isFinalOutputAvailable(p2.project, 'CH_012'), true);
});

test('Scenario 1 & 5: Process 02 Pause -> Resume -> Complete without repeating completed tasks or touching Process 01', async () => {
  const empty = createEmptyProject('PROJECT_PAUSE_RESUME_P2', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၉၀ ပုဂံမြို့ ရှေးဟောင်းကျောက်စာ လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    });
  const approved = approveCompleteNovelTransaction(p1.project, 'Ready for Process 02');
  const executedResumeRun: string[] = [];
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const pausedResult = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      if (stageId === 'breaking_down_scenes') {
        requestedAction = 'pause';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(pausedResult.paused, true);
  assert.equal(pausedResult.completed, false);
  assert.equal(pausedResult.cancelled, false);
  const p2Paused = getProcessExecutionState(pausedResult.project, 'process_02');
  assert.equal(p2Paused.status, 'PAUSED');
  assert.equal(p2Paused.selected_chapter_id, 'CH_001');
  assert.ok(p2Paused.paused_at);
  assert.ok(p2Paused.checkpoint);
  assert.ok(p2Paused.checkpoint.progress_percent > 0);
  assert.ok(p2Paused.checkpoint.progress_percent < 100);
  assert.equal(p2Paused.pause_history.length, 1);
  // Process 01 stays untouched as COMPLETED
  assert.equal(getProcessExecutionState(pausedResult.project, 'process_01').status, 'COMPLETED');

  const completedBeforePause = [...p2Paused.checkpoint.completed_stage_ids];
  assert.ok(completedBeforePause.includes('converting_novel_into_screenplay'));

  requestedAction = 'none';
  const resumedResult = await runCinematicProductionPipeline(pausedResult.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      executedResumeRun.push(stageId);
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(resumedResult.completed, true);
  assert.equal(resumedResult.paused, false);
  const p2Done = getProcessExecutionState(resumedResult.project, 'process_02');
  assert.equal(p2Done.status, 'COMPLETED');
  assert.ok(p2Done.resumed_at);
  assert.ok(p2Done.pause_history[0]?.resumed_at);
  assert.ok(resumedResult.project.scenes.length >= 1);
  assert.ok(resumedResult.project.shots.length >= 2);

  for (const doneStage of completedBeforePause) {
    assert.equal(
      executedResumeRun.includes(doneStage),
      false,
      `Stage ${doneStage} should not repeat on resume`
    );
  }
  assert.ok(executedResumeRun.includes('final_output_ready'));
});

test('Scenario 2: Pause Process 02 -> Close App (JSON reload + normalize) -> Reopen -> Resume completes cleanly', async () => {
  const empty = createEmptyProject('PROJECT_RELOAD_RESUME', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: '၁၉၈၅ ရန်ကုန်မြို့ စာအုပ်ဆိုင်ဟောင်း လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const pausedResult = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      if (stageId === 'generating_first_frame_prompts') {
        requestedAction = 'pause';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  const p2Paused = getProcessExecutionState(pausedResult.project, 'process_02');
  assert.equal(p2Paused.status, 'PAUSED');
  const savedCheckpoint = p2Paused.checkpoint!;
  assert.ok(savedCheckpoint.prompt_snapshots.length >= 0);

  // Simulate closing app & reopening from persisted JSON
  const serialized = JSON.stringify(pausedResult.project);
  const reopenedProject = normalizeProject(JSON.parse(serialized));
  const reopenedP2 = getProcessExecutionState(reopenedProject, 'process_02');

  assert.equal(reopenedP2.status, 'PAUSED');
  assert.equal(reopenedP2.checkpoint?.checkpoint_id, savedCheckpoint.checkpoint_id);
  assert.equal(reopenedP2.paused_at, p2Paused.paused_at);

  requestedAction = 'none';
  const executedOnReopenResume: string[] = [];
  const completedResult = await runCinematicProductionPipeline(reopenedProject, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      executedOnReopenResume.push(stageId);
    },
  });

  assert.equal(completedResult.completed, true);
  assert.equal(getProcessExecutionState(completedResult.project, 'process_02').status, 'COMPLETED');
  assert.equal(executedOnReopenResume.includes('converting_novel_into_screenplay'), false);
  assert.equal(executedOnReopenResume.includes('breaking_down_shots'), false);
  assert.ok(completedResult.project.shots.every((s) => s.approval_status === 'approved'));
});

test('Scenario 3: Cancel is scoped per process, preserves completed data, and rejects resume on cancelled runs', async () => {
  const empty = createEmptyProject('PROJECT_CANCEL_SCOPED', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    topicHint: 'မန္တလေး ညဈေးတန်း လျှို့ဝှက်ဇာတ်လမ်း',
    stepDelayMs: 0,
    });
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved');
  let requestedAction: 'none' | 'pause' | 'cancel' = 'none';

  const cancelledP2 = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      if (stageId === 'breaking_down_shots') {
        requestedAction = 'cancel';
      }
    },
    controlSignal: {
      getRequestedAction: () => requestedAction,
    },
  });

  assert.equal(cancelledP2.cancelled, true);
  assert.equal(cancelledP2.completed, false);
  assert.equal(getProcessExecutionState(cancelledP2.project, 'process_02').status, 'CANCELLED');
  // Process 01 remains COMPLETED and unaffected by Process 02 cancel
  assert.equal(getProcessExecutionState(cancelledP2.project, 'process_01').status, 'COMPLETED');
  assert.ok(getProcessExecutionState(cancelledP2.project, 'process_02').cancelled_at);
  assert.ok(cancelledP2.project.chapters.length >= 2);
  assert.ok(cancelledP2.project.scenes.length >= 1);
  assert.equal(isFinalOutputAvailable(cancelledP2.project), false);

  await assert.rejects(
    () =>
      runCinematicProductionPipeline(cancelledP2.project, {
        resumeFromCheckpoint: true,
        stepDelayMs: 0,
      }),
    /Cancelled/
  );

  // Also test cancelling a paused Process 01 run via cancelProcessRunInProject cannot be resumed
  const fresh = createEmptyProject('PROJECT_CANCEL_P1', 'Untitled Story');
  let p1Action: 'none' | 'pause' | 'cancel' = 'none';
  const pausedP1 = await runNovelCreationPipeline(fresh, {
    topicHint: 'တောင်ကြီး ညနေခင်း',
    stepDelayMs: 0,
    onStageExecute: (stageId) => {
      if (stageId === 'building_story_structure') p1Action = 'pause';
    },
    controlSignal: { getRequestedAction: () => p1Action },
  });
  assert.equal(getProcessExecutionState(pausedP1.project, 'process_01').status, 'PAUSED');
  const stoppedP1 = cancelProcessRunInProject(pausedP1.project, 'process_01');
  assert.equal(getProcessExecutionState(stoppedP1, 'process_01').status, 'CANCELLED');
  await assert.rejects(
    () => runNovelCreationPipeline(stoppedP1, { resumeFromCheckpoint: true, stepDelayMs: 0 }),
    /Cancelled/
  );
});

test('Scenario 4: Multiple pauses across Process 01 Blueprint and Process 02 preserve scoped pause histories and complete without duplication', async () => {
  const empty = createEmptyProject('PROJECT_MULTI_PAUSE', 'Untitled Story');
  let action: 'none' | 'pause' | 'cancel' = 'none';
  const executedStageHeaders: string[] = [];

  // Pause Process 01 Blueprint at Stage 2
  const p1Pause = await runNovelCreationPipeline(empty, {
    topicHint: 'တောင်ကြီး မီးပုံးပျံပွဲတော် လျှို့ဝှက်ချက်',
    stepDelayMs: 0,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
      if (stageId === 'developing_story_concept') {
        action = 'pause';
      }
    },
    controlSignal: { getRequestedAction: () => action },
  });
  assert.equal(getProcessExecutionState(p1Pause.project, 'process_01').status, 'PAUSED');
  assert.equal(getProcessExecutionState(p1Pause.project, 'process_01').pause_history.length, 1);

  await new Promise((r) => setTimeout(r, 10));

  // Resume Process 01 Blueprint -> AWAITING_USER_APPROVAL (Blueprint review)
  action = 'none';
  const p1Bp = await runNovelCreationPipeline(p1Pause.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
    },
  });
  assert.equal(p1Bp.awaitingBlueprintApproval, true);
  assert.equal(getProcessExecutionState(p1Bp.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.ok(
    getProcessExecutionState(p1Bp.project, 'process_01').pause_history[0]?.resumed_at
  );

  // Approve Blueprint & write all chapters sequentially -> Final Novel Approval
  let curProj = approveStoryBlueprintTransaction(p1Bp.project, 'Approved blueprint');
  for (const out of curProj.story_blueprint?.chapter_outlines ?? []) {
    const chRes = await runSingleChapterPipeline(curProj, {
      chapterId: out.chapter_id,
      stepDelayMs: 0,
      });
    curProj = approveSingleChapterTransaction(chRes.project, out.chapter_id);
  }
  const approved = approveCompleteNovelTransaction(curProj, 'Approved after P1 pause');

  // Start Process 02 -> Pause at Stage 10
  action = 'none';
  const p2Pause = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
      if (stageId === 'generating_first_frame_prompts') {
        action = 'pause';
      }
    },
    controlSignal: { getRequestedAction: () => action },
  });
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').status, 'PAUSED');
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').selected_chapter_id, 'CH_001');
  assert.equal(getProcessExecutionState(p2Pause.project, 'process_02').pause_history.length, 1);

  // Resume Process 02 -> COMPLETED
  action = 'none';
  const finalRes = await runCinematicProductionPipeline(p2Pause.project, {
    resumeFromCheckpoint: true,
    stepDelayMs: 0,
    onStageExecute: (stageId, detailKey) => {
      if (!detailKey) executedStageHeaders.push(stageId);
    },
  });

  assert.equal(finalRes.completed, true);
  assert.equal(getProcessExecutionState(finalRes.project, 'process_02').status, 'COMPLETED');
  assert.equal(executedStageHeaders.filter((s) => s === 'analyzing_user_input').length, 1);
  assert.equal(executedStageHeaders.filter((s) => s === 'building_story_structure').length, 1);
  assert.equal(
    executedStageHeaders.filter((s) => s === 'converting_novel_into_screenplay').length,
    1
  );

  // Verify direct pauseProcessRunInProject throws when IDLE and pauses RUNNING Process 02 without touching Process 01
  assert.throws(() => pauseProcessRunInProject(approved, 'process_02'), /IDLE/);
  const runningP2Seed = structuredClone(approved);
  runningP2Seed.process_architecture!.process_02_run = {
    ...getProcessExecutionState(approved, 'process_02'),
    status: 'RUNNING',
    run_id: 'P2_MANUAL_TEST',
  };
  const standalonePause = pauseProcessRunInProject(runningP2Seed, 'process_02', {
    currentStageId: 'breaking_down_scenes',
    currentTask: 'Paused manually',
  });
  assert.equal(getProcessExecutionState(standalonePause, 'process_02').status, 'PAUSED');
  assert.equal(getProcessExecutionState(standalonePause, 'process_01').status, 'COMPLETED');
});

test('Standalone approved novel import runs Process 02 independently while leaving Process 01 IDLE', async () => {
  const empty = createEmptyProject('PROJECT_STANDALONE_P2', 'Draft');
  const withStandalone = importStandaloneApprovedNovelIntoProject(empty, {
    novelTitle: 'The Mandalay Telegraph',
    genreText: 'Mystery, Thriller',
    manuscriptText:
      'In the monsoon dusk of 1991, telegraph operator Ko Thura receives an unsigned cipher from Bagan.\n\nAt midnight beneath the iron bridge, Ma Hnin brings the torn brass key that unlocks the archive.',
    approvalNotes: 'External approved novel imported for direct Process 02 run',
  });

  assert.equal(getProcessExecutionState(withStandalone, 'process_01').status, 'IDLE');
  assert.equal((await validateApprovedNovelSnapshotForProcess02(withStandalone)).valid, true);

  const p2Res = await runCinematicProductionPipeline(withStandalone, {
    chapterId: 'STANDALONE_CH_001',
    stepDelayMs: 0,
    });
  assert.equal(p2Res.completed, true);
  assert.equal(getProcessExecutionState(p2Res.project, 'process_01').status, 'IDLE');
  assert.equal(getProcessExecutionState(p2Res.project, 'process_02').status, 'COMPLETED');
  assert.equal(getProcessExecutionState(p2Res.project, 'process_02').selected_chapter_id, 'STANDALONE_CH_001');
  assert.equal(p2Res.project.chapters.length, 0);
  assert.ok(p2Res.project.scenes.length >= 1);
  assert.ok(p2Res.project.scenes.every((sc) => sc.source_chapter_id === 'STANDALONE_CH_001'));
  assert.ok(p2Res.project.shots.length >= 2);
  assert.equal(isFinalOutputAvailable(p2Res.project), true);
});

test('Unified single-chapter Process 02 rejects missing/invalid chapterId, processes only selected chapter, and preserves other chapters', async () => {
  const empty = createEmptyProject('PROJECT_CH_ISOLATION', 'Untitled Story');
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    storyInput: {
      title: 'မန္တလေး မိုးရိပ်',
      raw_idea: '၁၉၉၀ မန္တလေးမြို့တွင် အတိတ်က ဓာတ်ပုံဟောင်းတစ်ပုံကြောင့် မိသားစုလျှို့ဝှက်ချက် ပေါ်ထွက်လာသည့် ဇာတ်လမ်း။',
      genre: 'Mystery, Drama',
      target_chapters: 2,
    },
    stepDelayMs: 0,
    aiGenerators: testAiGenerators,
  });
  assert.equal(p1.awaitingUserApproval, true);
  assert.equal(p1.project.chapters.length, 2);

  const approved = approveCompleteNovelTransaction(p1.project, 'Single novel approval');
  const ch2OriginalText = approved.chapters[1].parts.map((p) => p.novel_text).join('\n');

  // 1. Missing or invalid chapterId MUST fail
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { stepDelayMs: 0 }),
    /chapterId is required/i
  );
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { chapterId: '   ', stepDelayMs: 0 }),
    /chapterId is required/i
  );
  await assert.rejects(
    () => runCinematicProductionPipeline(approved, { chapterId: 'CH_999', stepDelayMs: 0 }),
    /not found/i
  );

  // 2. Run Process 02 ONLY for CH_001
  const ch1Result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: testAiGenerators,
  });
  assert.equal(ch1Result.completed, true);
  assert.equal(getProcessExecutionState(ch1Result.project, 'process_02').selected_chapter_id, 'CH_001');
  assert.ok(ch1Result.project.scenes.length >= 1);
  assert.ok(ch1Result.project.scenes.every((sc) => sc.source_chapter_id === 'CH_001'));
  const ch1SceneIds = new Set(ch1Result.project.scenes.map((sc) => sc.scene_id));
  assert.ok(ch1Result.project.shots.every((sh) => ch1SceneIds.has(sh.scene_id)));
  assert.equal(isFinalOutputAvailable(ch1Result.project, 'CH_001'), true);
  assert.equal(isFinalOutputAvailable(ch1Result.project, 'CH_002'), false);

  // 3. Now run Process 02 ONLY for CH_002 -> preserves CH_001 scenes/shots & updates CH_002 cleanly
  const ch1ShotsSnapshot = JSON.stringify(ch1Result.project.shots);
  const ch2Result = await runCinematicProductionPipeline(ch1Result.project, {
    chapterId: 'CH_002',
    stepDelayMs: 0,
    aiGenerators: testAiGenerators,
  });
  assert.equal(ch2Result.completed, true);
  assert.equal(getProcessExecutionState(ch2Result.project, 'process_02').selected_chapter_id, 'CH_002');
  const postCh1Scenes = ch2Result.project.scenes.filter((sc) => sc.source_chapter_id === 'CH_001');
  const postCh2Scenes = ch2Result.project.scenes.filter((sc) => sc.source_chapter_id === 'CH_002');
  assert.ok(postCh1Scenes.length >= 1, 'CH_001 scenes should remain preserved');
  assert.ok(postCh2Scenes.length >= 1, 'CH_002 scenes should now be generated');

  // CH_001 shots remain completely untouched
  const postCh1SceneIdSet = new Set(postCh1Scenes.map((sc) => sc.scene_id));
  const postCh1Shots = ch2Result.project.shots.filter((sh) => postCh1SceneIdSet.has(sh.scene_id));
  assert.equal(JSON.stringify(postCh1Shots), ch1ShotsSnapshot);

  // Chapter 2 novel prose remains completely untouched
  assert.equal(
    ch2Result.project.chapters[1].parts.map((p) => p.novel_text).join('\n'),
    ch2OriginalText
  );

  // Regenerating Chapter 1 after Chapter 2 must retain canonical chapter chronology.
  const postCh2SceneIds = new Set(postCh2Scenes.map((scene) => scene.scene_id));
  const postCh2Shots = ch2Result.project.shots.filter((shot) => postCh2SceneIds.has(shot.scene_id));
  const ch2ShotsSnapshot = JSON.stringify(postCh2Shots);
  const regeneratedCh1 = await runCinematicProductionPipeline(ch2Result.project, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators: testAiGenerators,
  });
  const orderedChapterIds = regeneratedCh1.project.scenes.map((scene) => scene.source_chapter_id);
  const chapterRanks = regeneratedCh1.project.chapters.map((chapter) => chapter.chapter_id);
  assert.deepEqual(
    orderedChapterIds,
    [...orderedChapterIds].sort((left, right) => chapterRanks.indexOf(left) - chapterRanks.indexOf(right)),
    'scene chronology remains ordered by Chapter after earlier Chapter regeneration'
  );
  const regeneratedCh2SceneIds = new Set(
    regeneratedCh1.project.scenes.filter((scene) => scene.source_chapter_id === 'CH_002').map((scene) => scene.scene_id)
  );
  assert.equal(
    JSON.stringify(regeneratedCh1.project.shots.filter((shot) => regeneratedCh2SceneIds.has(shot.scene_id))),
    ch2ShotsSnapshot,
    'later Chapter shots remain unchanged when an earlier Chapter is regenerated'
  );
});



test('Process 01 fails closed with MISSING_API_KEY when no live generator is configured', async () => {
  const project = createEmptyProject('PROJECT_MISSING_API_KEY', 'Missing API Key');
  project.story_input.raw_idea = 'မန္တလေးမြို့ဟောင်း ဇာတ်လမ်း';

  await assert.rejects(
    runNovelCreationPipelineWithGenerators(project, { stepDelayMs: 0 }),
    (error: unknown) =>
      Boolean(error && typeof error === 'object' && 'code' in error &&
        (error as { code?: unknown }).code === 'MISSING_API_KEY')
  );
});


test('visual continuity descriptor resolves only verified scene characters', () => {
  const project = createProductionSampleStudioProject('PROJECT_CHARACTER_IDENTITY');
  const character = (id: string, name: string, appearance: string, clothing: string) => ({
    character_id: id,
    character_name: name,
    identity: { appearance },
    current_state: { clothing },
  }) as unknown as NovelProject['characters'][number];

  project.characters = [
    character('CHAR_001', 'Ann', 'short hair and round glasses', 'blue longyi'),
    character('CHAR_002', 'Annette', 'long braided hair', 'red jacket'),
    character('CHAR_003', 'Ko Min', 'scar over left eyebrow', 'brown shirt'),
  ];

  const canonicalScene: SceneRecord = {
    ...project.scenes[0],
    characters: ['Ann'],
    character_ids: ['CHAR_002'],
  };
  assert.equal(
    buildVisualContinuityDescriptor(project, canonicalScene),
    'Annette (long braided hair; wearing red jacket)',
    'canonical IDs take precedence over legacy display names and substring matches'
  );

  const legacyScene: SceneRecord = {
    ...project.scenes[0],
    characters: ['Annette'],
    character_ids: undefined,
  };
  assert.equal(
    buildVisualContinuityDescriptor(project, legacyScene),
    'Annette (long braided hair; wearing red jacket)',
    'legacy scenes use exact, unique character-name matching'
  );

  const unmatchedScene: SceneRecord = {
    ...project.scenes[0],
    characters: ['Unknown Character'],
    character_ids: ['MISSING_ID'],
  };
  const unmatchedDescriptor = buildVisualContinuityDescriptor(project, unmatchedScene);
  assert.match(unmatchedDescriptor, /No verified scene character profile/);
  assert.doesNotMatch(unmatchedDescriptor, /Annette|Ko Min|blue longyi|red jacket/);

  project.characters.push(character('CHAR_004', 'Annette', 'duplicate identity', 'green coat'));
  assert.equal(
    buildVisualContinuityDescriptor(project, legacyScene),
    'No verified scene character profile; preserve identity only from explicit scene and shot details',
    'ambiguous duplicate names are excluded instead of guessing'
  );

  assert.match(buildVisualContinuityDescriptor(project), /Ann \(/);
  assert.match(buildVisualContinuityDescriptor(project), /Ko Min \(/);
});

test('long first/last frame prompts retain verified character identity without duplication or guessing', () => {
  const descriptor = 'Annette (long braided hair; wearing red jacket)';
  const firstPrompt = 'A cinematic wide shot in the old archive at dusk, warm practical lighting and deep shadows.';
  const lastPrompt = 'The camera settles on the doorway as rain moves across the street outside.';
  const firstWithIdentity = ensureFramePromptCharacterContinuity(firstPrompt, descriptor);
  const lastWithIdentity = ensureFramePromptCharacterContinuity(lastPrompt, descriptor);

  assert.ok(firstWithIdentity.includes(descriptor));
  assert.ok(lastWithIdentity.includes(descriptor));
  assert.equal(ensureFramePromptCharacterContinuity(firstWithIdentity, descriptor), firstWithIdentity);
  assert.equal(
    ensureFramePromptCharacterContinuity(firstPrompt, 'No verified scene character profile; preserve identity only from explicit scene and shot details'),
    firstPrompt,
    'unverified profiles are never guessed or injected'
  );
});

test('Quality Gate preserves shot-to-shot injury, clothing condition, and emotional state', () => {
  const makeFixture = () => {
    const project = createEmptyProject('PROJECT_STATE_LOCK', 'Character State Continuity');
    const scene = {
      scene_id: 'SCN_STATE_LOCK', scene_number: 1, source_chapter_id: 'CH_STATE_LOCK',
      source_part_id: null, scene_title: 'Continuity test', location: 'Yangon',
      interior_or_exterior: 'EXT' as const, day_or_night: 'NIGHT' as const,
      characters: ['မေသူဇာ'], character_ids: ['CHAR_STATE_01'], action: 'Continue the same action.',
      dialogue: [], emotional_tone: 'Tense', scene_description: 'Rainy street.',
      approval_status: 'approved' as const, created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    };
    const makeShot = (shot_id: string, shot_number: number, approval_status: 'approved' | 'generated') => ({
      shot_id, scene_id: scene.scene_id, shot_number, shot_duration: '5s',
      shot_type: 'Medium Shot', camera_angle: 'Eye Level', camera_movement: 'Static',
      lens: '35mm', composition: 'Centered', character_position: 'Center frame',
      character_action: 'Holds position', facial_expression: 'Afraid',
      environment: 'Rainy street', lighting: 'Streetlight', color_palette: 'Navy and amber',
      first_frame_prompt: 'A complete cinematic first frame with the character visible.',
      last_frame_prompt: 'A complete cinematic last frame with the character visible.',
      motion_prompt: 'The character maintains position and breathes slowly.',
      dialogue: '', voice_direction: 'Quiet Burmese delivery', sound_effects: 'Rain',
      ambient_sound: 'Night traffic', background_music: 'Low strings',
      negative_prompt: 'No text or watermark', continuity_notes: '',
      character_ids: ['CHAR_STATE_01'], approval_status,
      transition_continuity: {
        incoming_transition: 'Cut', outgoing_transition: 'Cut', transition_type: 'Match Cut' as const,
        transition_timing: 'On action', visual_continuity: 'Maintain character state',
        audio_continuity: 'Rain ambience bridges the cut', previous_shot_id: 'SHOT_STATE_01',
        next_shot_id: 'SHOT_STATE_02', validated: true,
      },
      updated_at: '2026-01-01T00:00:00Z',
    });
    const previous = makeShot('SHOT_STATE_01', 1, 'approved');
    const target = makeShot('SHOT_STATE_02', 2, 'generated');
    const characterState = (overrides: Record<string, string> = {}) => ({
      state_id: 'STATE_CHAR_01', character_id: 'CHAR_STATE_01', character_name: 'မေသူဇာ',
      environment_id: 'ENV_STATE_01', position: 'Center', body_orientation: 'Facing camera',
      pose: 'Standing', clothing: 'Torn, rain-soaked grey coat',
      appearance: 'Approved visual identity', facial_expression: 'Afraid and tense',
      held_prop_ids: [], physical_condition: 'Bleeding cut on left arm; exhausted',
      present_in_environment: true, ...overrides,
    });
    const frame = (frame_state_id: string, shot_id: string, frame_role: 'start' | 'end', state: ReturnType<typeof characterState>) => ({
      frame_state_id, shot_id, scene_id: scene.scene_id, frame_role,
      environment_id: 'ENV_STATE_01', lighting_conditions: 'Night streetlight',
      camera_framing: 'Medium', character_states: [state], prop_states: [],
      door_states: {}, must_remain_present_objects: [],
    });
    project.scenes = [scene];
    project.shots = [previous, target];
    project.cinematic_intelligence = {
      schema_version: '1.0', generated_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z', environments: [], initial_character_states: [],
      props: [], prop_changes: [], action_sequences: [], action_beats: [],
      frame_states: [
        frame('FRAME_STATE_01_END', previous.shot_id, 'end', characterState()),
        frame('FRAME_STATE_02_START', target.shot_id, 'start', characterState()),
      ],
      continuity_findings: [], unresolved_ambiguities_count: 0, last_validated_at: null,
    };
    return { project, target, characterState };
  };

  const baseline = makeFixture();
  assert.equal(validateShotForAutomation(baseline.target, baseline.project).valid, true);

  const regressions: Array<Record<string, string>> = [
    { physical_condition: 'Healthy and fully recovered' },
    { clothing: 'Clean, dry, undamaged grey coat' },
    { facial_expression: 'Calm and happy' },
  ];
  for (const changedState of regressions) {
    const fixture = makeFixture();
    const targetStart = fixture.project.cinematic_intelligence!.frame_states.find(
      (frame) => frame.shot_id === fixture.target.shot_id && frame.frame_role === 'start'
    )!;
    targetStart.character_states[0] = fixture.characterState(changedState);
    const result = validateShotForAutomation(fixture.target, fixture.project);
    assert.equal(result.valid, false);
    assert.ok(result.reasons.some((reason) => reason.includes('Character state continuity')));
  }

  // Explicit Burmese negations describe the absence of a state, not a new positive marker.
  const negated = makeFixture();
  const negatedPreviousEnd = negated.project.cinematic_intelligence!.frame_states.find(
    (frame) => frame.shot_id === 'SHOT_STATE_01' && frame.frame_role === 'end'
  )!;
  negatedPreviousEnd.character_states[0] = negated.characterState({
    physical_condition: 'ကျန်းမာပြီး ဒဏ်ရာမရှိ၊ သွေးမထွက်',
    facial_expression: 'Neutral expression',
  });
  const negatedTargetStart = negated.project.cinematic_intelligence!.frame_states.find(
    (frame) => frame.shot_id === negated.target.shot_id && frame.frame_role === 'start'
  )!;
  negatedTargetStart.character_states[0] = negated.characterState({
    physical_condition: 'ဒဏ်ရာမရှိ၊ မထိခိုက်၊ မမော၊ သွေးမထွက်',
    facial_expression: 'မကြောက်၊ မပျော်၊ မငို၊ စိတ်မဆိုး',
  });
  const negatedResult = validateShotForAutomation(negated.target, negated.project);
  assert.equal(negatedResult.valid, true, negatedResult.reasons.join('; '));

  // Genuine positive Burmese states still create strict continuity mismatches.
  const positive = makeFixture();
  const positivePreviousEnd = positive.project.cinematic_intelligence!.frame_states.find(
    (frame) => frame.shot_id === 'SHOT_STATE_01' && frame.frame_role === 'end'
  )!;
  positivePreviousEnd.character_states[0] = positive.characterState({
    physical_condition: 'ကျန်းမာပြီး ဒဏ်ရာမရှိ',
    facial_expression: 'Neutral expression',
  });
  const positiveTargetStart = positive.project.cinematic_intelligence!.frame_states.find(
    (frame) => frame.shot_id === positive.target.shot_id && frame.frame_role === 'start'
  )!;
  positiveTargetStart.character_states[0] = positive.characterState({
    physical_condition: 'ဒဏ်ရာရပြီး မောပန်းနေသည်',
    facial_expression: 'ကြောက်လန့်၊ ပျော်ရွှင်၊ ငိုကြွေးပြီး စိတ်ဆိုးနေသည်',
  });
  const positiveResult = validateShotForAutomation(positive.target, positive.project);
  assert.equal(positiveResult.valid, false);
  assert.ok(positiveResult.reasons.some((reason) => reason.includes('Character state continuity')));

  const justified = makeFixture();
  const justifiedStart = justified.project.cinematic_intelligence!.frame_states.find(
    (frame) => frame.shot_id === justified.target.shot_id && frame.frame_role === 'start'
  )!;
  justifiedStart.character_states[0] = justified.characterState({
    physical_condition: 'Cut treated and bandaged; rested after recovery',
    clothing: 'Clean, dry, repaired grey coat',
    facial_expression: 'Calm and relieved',
  });
  justifiedStart.justified_transition_note =
    'After medical treatment and rest, the wound is bandaged, the coat is cleaned, and the character regains composure.';
  assert.equal(validateShotForAutomation(justified.target, justified.project).valid, true);
});

test('Quality Gate blocks a target Shot missing the continuing character start-frame state', () => {
  const project = createEmptyProject('PROJECT_STATE_MISSING', 'Missing Character State');
  const scene = {
    scene_id: 'SCN_STATE_MISSING', scene_number: 1, source_chapter_id: 'CH_STATE_MISSING',
    source_part_id: null, scene_title: 'Missing state test', location: 'Yangon',
    interior_or_exterior: 'EXT' as const, day_or_night: 'NIGHT' as const,
    characters: ['မေသူဇာ'], character_ids: ['CHAR_STATE_01'], action: 'Continue.',
    dialogue: [], emotional_tone: 'Tense', scene_description: 'Rainy street.',
    approval_status: 'approved' as const, created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const shot = (shot_id: string, shot_number: number, approval_status: 'approved' | 'generated') => ({
    shot_id, scene_id: scene.scene_id, shot_number, shot_duration: '5s',
    shot_type: 'Medium Shot', camera_angle: 'Eye Level', camera_movement: 'Static',
    lens: '35mm', composition: 'Centered', character_position: 'Center',
    character_action: 'Continue action', facial_expression: 'Afraid', environment: 'Yangon',
    lighting: 'Night', color_palette: 'Navy', first_frame_prompt: 'A complete first frame prompt.',
    last_frame_prompt: 'A complete last frame prompt.', motion_prompt: 'A complete motion prompt.',
    dialogue: '', voice_direction: 'Quiet', sound_effects: 'Rain', ambient_sound: 'Traffic',
    background_music: 'Strings', negative_prompt: 'No text', continuity_notes: '',
    character_ids: ['CHAR_STATE_01'], approval_status, transition_continuity: {
      incoming_transition: 'Cut', outgoing_transition: 'Cut', transition_type: 'Match Cut' as const,
      transition_timing: 'On action', visual_continuity: 'Maintain character state',
      audio_continuity: 'Rain ambience bridges the cut', previous_shot_id: 'SHOT_MISSING_01',
      next_shot_id: 'SHOT_MISSING_02', validated: true,
    }, updated_at: '2026-01-01T00:00:00Z',
  });
  const previous = shot('SHOT_MISSING_01', 1, 'approved');
  const target = shot('SHOT_MISSING_02', 2, 'generated');
  project.scenes = [scene];
  project.shots = [previous, target];
  const priorCharacterState = {
    state_id: 'STATE_MISSING_01', character_id: 'CHAR_STATE_01', character_name: 'မေသူဇာ',
    environment_id: 'ENV_STATE', position: 'Center', body_orientation: 'Front', pose: 'Standing',
    clothing: 'Wet, torn coat', appearance: 'Approved', facial_expression: 'Afraid',
    held_prop_ids: [], physical_condition: 'Bleeding wound', present_in_environment: true,
  };
  project.cinematic_intelligence = {
    schema_version: '1.0', generated_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z', environments: [], initial_character_states: [],
    props: [], prop_changes: [], action_sequences: [], action_beats: [],
    frame_states: [{
      frame_state_id: 'FRAME_MISSING_01_END', shot_id: previous.shot_id,
      scene_id: scene.scene_id, frame_role: 'end', environment_id: 'ENV_STATE',
      lighting_conditions: 'Night', camera_framing: 'Medium',
      character_states: [priorCharacterState], prop_states: [], door_states: {},
      must_remain_present_objects: [],
    }, {
      frame_state_id: 'FRAME_MISSING_02_START', shot_id: target.shot_id,
      scene_id: scene.scene_id, frame_role: 'start', environment_id: 'ENV_STATE',
      lighting_conditions: 'Night', camera_framing: 'Medium',
      character_states: [], prop_states: [], door_states: {}, must_remain_present_objects: [],
    }],
    continuity_findings: [], unresolved_ambiguities_count: 0, last_validated_at: null,
  };
  const result = validateShotForAutomation(target, project);
  assert.equal(result.valid, false);
  assert.ok(result.reasons.some((reason) => reason.includes('has no target start-frame state')));
});



test('Burmese atomic action metadata is retained structurally but excluded from English motion prompts', () => {
  const project = createEmptyProject('PROJ_ATOMIC_LANGUAGE', 'Atomic language gate');
  const scene: SceneRecord = {
    scene_id: 'SCENE_ATOMIC_LANGUAGE', source_chapter_id: 'CH_001', source_part_id: 'CH_001_PART_001', scene_number: 1, scene_title: 'Archive',
    location: 'Archive', interior_or_exterior: 'INT', day_or_night: 'NIGHT', characters: ['မေသူဇာ'],
    action: 'The character checks the film reel.', dialogue: [], emotional_tone: 'Focused',
    scene_description: 'An archive interior.', approval_status: 'approved', created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  project.scenes = [scene];
  project.characters = [{
    character_id: 'CHAR_ATOMIC_01', character_name: 'May Thu Zar', localized_name_my: 'မေသူဇာ',
  } as NovelProject['characters'][number]];
  const shot = {
    shot_id: 'SHOT_ATOMIC_LANGUAGE', scene_id: scene.scene_id, shot_number: 1, shot_duration: '4s',
    shot_type: 'Medium Shot', camera_angle: 'Eye-level', camera_movement: 'Slow dolly', lens: '35mm',
    composition: 'Balanced frame', character_position: 'Center frame', character_action: 'Checks the reel',
    facial_expression: 'Focused', environment: 'Archive interior', lighting: 'Warm practical light',
    color_palette: 'Amber and slate', first_frame_prompt: 'English first frame', last_frame_prompt: 'English last frame',
    motion_prompt: 'The character turns the reel. | Atomic Action Sequence: Beat 1: မေသူဇာသည် ဖလင်ဘူးကို လှည့်ကြည့်သည်။',
    dialogue: '', voice_direction: 'Calm, focused delivery', sound_effects: '', ambient_sound: '',
    background_music: '', negative_prompt: '', continuity_notes: '', character_ids: ['CHAR_ATOMIC_01'],
  } as ShotRecord;
  const cleaned = stripNonEnglishAtomicActionSequence(shot, project);
  assert.equal(cleaned.motion_prompt, 'The character turns the reel.');
  const englishSequence = { ...shot, motion_prompt: 'The character turns the reel. | Atomic Action Sequence: Beat 1: Turns the reel toward the lamp.' };
  assert.equal(stripNonEnglishAtomicActionSequence(englishSequence, project), englishSequence);
});

test('Final Three-Box quality gate preserves screenplay dialogue and enforces English visuals and Burmese speech', () => {
  const project = createEmptyProject('PROJECT_THREE_BOX_LANGUAGE_GATE', 'Dialogue quality gate');
  project.story_input.language = 'myanmar';
  const scene: SceneRecord = {
    scene_id: 'SCN_THREE_BOX_LANGUAGE', scene_number: 1,
    source_chapter_id: 'CH_THREE_BOX_LANGUAGE', source_part_id: null,
    scene_title: 'Spoken line', location: 'Yangon', interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT', characters: ['မေသူဇာ'], character_ids: ['CHAR_DIALOGUE_01'],
    action: 'The character speaks before leaving.',
    dialogue: [{ character: 'မေသူဇာ', character_id: 'CHAR_DIALOGUE_01', line: 'ငါတို့ အခုသွားရမယ်။' }],
    emotional_tone: 'Urgent', scene_description: 'A quiet Yangon street at night.',
    approval_status: 'approved', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
  const shot: ShotRecord = {
    shot_id: 'SHOT_THREE_BOX_LANGUAGE', scene_id: scene.scene_id, shot_number: 1,
    shot_duration: '5s', shot_type: 'Medium Shot', camera_angle: 'Eye Level',
    camera_movement: 'Static', lens: '35mm', composition: 'Centered',
    character_position: 'Center frame', character_action: 'Turns toward the exit',
    facial_expression: 'Urgent', environment: 'Yangon street at night',
    lighting: 'Lantern light', color_palette: 'Warm amber and deep blue',
    first_frame_prompt: 'A complete English cinematic first frame showing the character.',
    last_frame_prompt: 'A complete English cinematic last frame showing the character.',
    motion_prompt: 'The character turns and walks toward the exit in a continuous motion.',
    dialogue: 'မေသူဇာ: ငါတို့ အခုသွားရမယ်။',
    voice_direction: 'Natural Burmese delivery, urgent but controlled.',
    sound_effects: 'Footsteps', ambient_sound: 'Quiet night traffic',
    background_music: 'Low restrained strings', negative_prompt: 'No subtitles or watermark',
    continuity_notes: '', character_ids: ['CHAR_DIALOGUE_01'],
    dialogue_character_ids: ['CHAR_DIALOGUE_01'],
    transition_continuity: {
      incoming_transition: 'Cut', outgoing_transition: 'Cut', transition_type: 'Match Cut',
      transition_timing: 'On action', visual_continuity: 'Preserve the same character and street layout.',
      audio_continuity: 'Street ambience continues.', previous_shot_id: null, next_shot_id: null, validated: true,
    },
    updated_at: '2026-01-01T00:00:00Z',
  };
  project.characters = [{
    character_id: 'CHAR_DIALOGUE_01',
    character_name: 'May Thu Zar',
    localized_name_my: 'မေသူဇာ',
  } as NovelProject['characters'][number]];
  shot.first_frame_prompt = 'A complete English cinematic first frame showing May Thu Zar (မေသူဇာ).';
  project.scenes = [scene];
  project.shots = [shot];
  assert.equal(validateShotForAutomation(shot, project).valid, true);

  const droppedDialogue = structuredClone(project);
  droppedDialogue.shots[0].dialogue = '';
  droppedDialogue.shots[0].dialogue_character_ids = [];
  const droppedResult = validateShotForAutomation(droppedDialogue.shots[0], droppedDialogue);
  assert.ok(droppedResult.reasons.some((reason) => reason.includes('Scene dialogue preservation')));

  const leakedVisual = structuredClone(project);
  leakedVisual.shots[0].first_frame_prompt =
    'A complete cinematic first frame showing မိုးရွာနေသော လမ်းအခြေအနေ.';
  const leakedResult = validateShotForAutomation(leakedVisual.shots[0], leakedVisual);
  assert.ok(leakedResult.reasons.some((reason) => reason.includes('Flow AI English visual prompt')));

  const polishedDialogue = structuredClone(project);
  polishedDialogue.scenes[0].dialogue[0].line = 'ကျွန်ုပ် သင့်အား ကူညီပါမည်။';
  polishedDialogue.shots[0].dialogue = 'မေသူဇာ: ငါ နင့်ကို ကူညီပါမည်။';
  const polishedResult = validateShotForAutomation(polishedDialogue.shots[0], polishedDialogue);
  assert.equal(polishedResult.reasons.some((reason) => reason.includes('Scene dialogue preservation')), false);

  const stiffDialogue = structuredClone(project);
  stiffDialogue.shots[0].dialogue = 'မေသူဇာ: ကျွန်ုပ် သင့်အား ကူညီပါမည်။';
  const stiffResult = validateShotForAutomation(stiffDialogue.shots[0], stiffDialogue);
  assert.ok(stiffResult.reasons.some((reason) => reason.includes('stiff literary phrasing')));

  const leakedEnvironment = structuredClone(project);
  leakedEnvironment.shots[0].environment = 'မိုးရွာနေသော လမ်းပေါ်တွင် ဇာတ်ကောင်ရပ်နေသည်။';
  const leakedEnvironmentResult = validateShotForAutomation(leakedEnvironment.shots[0], leakedEnvironment);
  assert.ok(leakedEnvironmentResult.reasons.some((reason) => reason.includes('Flow AI English visual prompt')));

  const translatedDialogue = structuredClone(project);
  translatedDialogue.shots[0].dialogue = 'Ma Thu Zar: We must leave now.';
  const translatedResult = validateShotForAutomation(translatedDialogue.shots[0], translatedDialogue);
  assert.ok(translatedResult.reasons.some((reason) => reason.includes('Burmese spoken dialogue')));
  assert.ok(translatedResult.reasons.some((reason) => reason.includes('Scene dialogue preservation')));
});



test('Run #39: Story Input conflict and unresolved required facts carry forward without blocking Process 01', async () => {
  const baseGenerators = createTestAiGenerators();
  const result = await runNovelCreationPipeline(createEmptyProject(
    'PROJECT_RUN_39_CONFLICT_CARRY',
    'Disputed Archive Records'
  ), {
    inputMode: 'ai_novel_creation',
    topicHint: 'A disputed archive record remains a mystery until the ending.',
    stepDelayMs: 0,
    aiGenerators: {
      ...baseGenerators,
      interpretStoryInput: (input) => ({
        ...baseGenerators.interpretStoryInput(input),
        contradictions_detected: ['Two archive records name different legal owners.'],
        open_plot_hooks: ['The conflicting archive records remain disputed.'],
        narrative_questions: ['Which record is authentic?'],
        missing_information_report: [{
          field: 'asset_legal_ownership',
          question_my: 'ပိုင်ဆိုင်မှုအထောက်အထားကို ဇာတ်လမ်းအတွင်း မည်သို့စစ်ဆေးမည်နည်း။',
          importance: 'required',
          status: 'unknown',
          user_answer: null,
        }],
      }),
    },
  });

  assert.equal(result.blockedReason, undefined);
  assert.equal(result.awaitingBlueprintApproval, true);
  assert.deepEqual(result.project.input_profile?.contradictions_detected, [
    'Two archive records name different legal owners.',
  ]);
  assert.deepEqual(result.project.input_profile?.open_plot_hooks, [
    'The conflicting archive records remain disputed.',
  ]);
  assert.equal(result.project.input_profile?.missing_information_report[0]?.status, 'unknown');
});

test('Story Input report gate accepts unresolved facts and mystery hooks but rejects malformed report schema', () => {
  const carried = {
    contradictions_detected: ['Competing ownership claims remain unresolved.'],
    missing_information_report: [{
      field: 'asset_legal_ownership',
      question_my: 'ပိုင်ဆိုင်သူကို မည်သို့အတည်ပြုမည်နည်း။',
      importance: 'required' as const,
      status: 'missing' as const,
      user_answer: null,
    }],
  };

  assert.doesNotThrow(() => assertStoryInputQualityGate(carried));
  assert.throws(() => assertStoryInputQualityGate({
    ...carried,
    missing_information_report: [{
      ...carried.missing_information_report[0],
      status: 'pending',
    }],
  }), /malformed/i);
  assert.throws(() => assertStoryInputQualityGate({
    ...carried,
    contradictions_detected: [null],
  } as unknown as typeof carried), /malformed/i);
});

test('INTERPRET_STORY_INPUT_SCHEMA constrains importance and status to supported enums', () => {
  const properties = (INTERPRET_STORY_INPUT_SCHEMA as {
    properties: {
      missing_information_report: {
        items: { properties: Record<string, { enum?: string[] }> };
      };
    };
  }).properties.missing_information_report.items.properties;

  assert.deepEqual(properties.importance.enum, ['required', 'recommended']);
  assert.deepEqual(properties.status.enum, ['missing', 'resolved', 'unknown']);
});

test('Story concept fallback uses only raw idea, initial concept, or selected Story Idea premise', () => {
  const project = createEmptyProject('PROJECT_CONCEPT_FALLBACK', 'Concept Fallback');
  project.story_input.raw_idea = '  Author supplied premise  ';
  assert.equal(resolveStoryConceptFallback(project), 'Author supplied premise');

  project.story_input.raw_idea = '';
  project.input_profile = {
    initial_story_concept: '  Interpreter supplied concept  ',
  } as NonNullable<NovelProject['input_profile']>;
  assert.equal(resolveStoryConceptFallback(project), 'Interpreter supplied concept');

  project.input_profile = null;
  assert.equal(resolveStoryConceptFallback(project, {
    core_premise: '  Selected idea premise  ',
  } as StoryIdeaItem), 'Selected idea premise');

  assert.equal(resolveStoryConceptFallback(project), '');
});


test('Process 02 soft-passes short and varied prompts while retaining structural Scene/Shot hard stops', () => {
  const fixture = createProductionSampleStudioProject('PROJECT_STAGE13_SOFT_PASS');
  const scene = structuredClone(fixture.scenes[0]);
  assert.equal(validateSceneForAutomation(scene).valid, true);
  assert.equal(validateSceneForAutomation({ ...scene, scene_id: '' }).valid, false);
  assert.equal(validateSceneForAutomation({ ...scene, scene_title: '', location: '', action: '', scene_description: '', characters: [] }).valid, false);

  const shot: ShotRecord = {
    ...fixture.shots[0],
    shot_id: 'SHOT_STAGE13_SOFT_PASS',
    scene_id: scene.scene_id,
    first_frame_prompt: 'A',
    last_frame_prompt: 'Short final image.',
    motion_prompt: 'Moves.',
    voice_direction: 'Natural, restrained delivery.',
    transition_continuity: {
      incoming_transition: 'Cut in',
      outgoing_transition: 'Cut out',
      transition_type: 'Hard Cut',
      transition_timing: 'Immediate',
      visual_continuity: 'Preserve intended scene transition.',
      audio_continuity: 'Carry ambient sound.',
      previous_shot_id: null,
      next_shot_id: null,
      validated: true,
    },
  };
  const softPassed = validateShotForAutomation(shot);
  assert.equal(softPassed.valid, true, softPassed.reasons.join('; '));
  assert.ok(softPassed.reasons.some((reason) => reason.includes('recommended prompt length')));

  const languageProject = createEmptyProject('PROJECT_STAGE13_LANGUAGE_SOFT_PASS', 'Language heuristic');
  languageProject.story_input.language = 'myanmar';
  languageProject.scenes = [{ ...scene, dialogue: [] }];
  const languageSoftPass = validateShotForAutomation({
    ...shot,
    first_frame_prompt: 'မိုးရွာသော လမ်း',
    dialogue: 'Ma Thu Zar: We should leave now.',
  }, languageProject);
  assert.equal(languageSoftPass.valid, true, languageSoftPass.reasons.join('; '));
  assert.ok(languageSoftPass.reasons.some((reason) => reason.includes('Flow AI English visual prompt')));
  assert.ok(languageSoftPass.reasons.some((reason) => reason.includes('Burmese spoken dialogue')));

  const missingPrompt = validateShotForAutomation({ ...shot, first_frame_prompt: '' });
  assert.equal(missingPrompt.valid, false);
  assert.ok(missingPrompt.reasons.some((reason) => reason.includes('First Frame Prompt is missing')));

  const missingShotId = validateShotForAutomation({ ...shot, shot_id: '' });
  assert.equal(missingShotId.valid, false);
  assert.ok(missingShotId.reasons.some((reason) => reason.includes('structural shot ID')));
  const missingSceneReference = validateShotForAutomation({ ...shot, scene_id: '' });
  assert.equal(missingSceneReference.valid, false);
  assert.ok(missingSceneReference.reasons.some((reason) => reason.includes('structural scene ID')));
  const danglingSceneReference = validateShotForAutomation({ ...shot, scene_id: 'SCENE_UNKNOWN' }, languageProject);
  assert.equal(danglingSceneReference.valid, false);
  assert.ok(danglingSceneReference.reasons.some((reason) => reason.includes('unknown Scene ID')));

  const characterReferenceProject = createEmptyProject('PROJECT_STAGE13_CHARACTER_REF', 'Character reference');
  characterReferenceProject.scenes = [scene];
  characterReferenceProject.characters = [{ character_id: 'CHAR_KNOWN', character_name: 'Known Character' } as NovelProject['characters'][number]];
  const danglingCharacterReference = validateShotForAutomation({ ...shot, character_ids: ['CHAR_MISSING'] }, characterReferenceProject);
  assert.equal(danglingCharacterReference.valid, false);
  assert.ok(danglingCharacterReference.reasons.some((reason) => reason.includes('unknown Character ID')));

  const danglingSceneCharacterReference = validateSceneForAutomation({ ...scene, character_ids: ['CHAR_MISSING'] }, characterReferenceProject);
  assert.equal(danglingSceneCharacterReference.valid, false);
  assert.ok(danglingSceneCharacterReference.reasons.some((reason) => reason.includes('unknown Character ID')));
});

test('Stage 13 carries intended sequence transition findings forward without changing Shot identity or transition intent', () => {
  const fixture = createProductionSampleStudioProject('PROJECT_STAGE13_SEQUENCE_CARRY');
  const original = fixture.shots[0];
  const shot: ShotRecord = {
    ...original,
    shot_id: 'SHOT_SEQUENCE_CARRY',
    transition_continuity: {
      incoming_transition: 'Cross Dissolve from the previous dusk scene',
      outgoing_transition: 'Match Cut into the following archive insert',
      transition_type: 'Match Cut',
      transition_timing: '0.8s transition after the character completes the movement',
      visual_continuity: 'Carry the intended prop handoff across the scene boundary.',
      audio_continuity: 'Carry the rain ambience under the transition.',
      previous_shot_id: 'SHOT_PREVIOUS',
      next_shot_id: 'SHOT_NEXT',
      validated: true,
    },
  };
  const message = 'Bounded repair retained the intended scene transition for review.';
  const carried = carryForwardSequenceContinuityIssues([shot], [
    { shot_id: shot.shot_id, message },
  ])[0];
  assert.equal(carried.shot_id, shot.shot_id);
  assert.equal(carried.transition_continuity?.transition_type, 'Match Cut');
  assert.equal(carried.transition_continuity?.incoming_transition, shot.transition_continuity?.incoming_transition);
  assert.ok(carried.transition_continuity?.continuity_warnings?.includes(message));
});

test('Stage 13 carries cinematic continuity findings as non-blocking review items', () => {
  const critical = {
    finding_id: 'CIN_CONT_001',
    severity: 'CRITICAL' as const,
    requires_user_review: true,
    resolved: false,
    message: 'The scene transition needs a human continuity review.',
  };
  const [carried] = carryForwardCinematicContinuityFindings([critical]);
  assert.equal(carried.severity, 'MAJOR');
  assert.equal(critical.severity, 'CRITICAL', 'The source finding remains immutable.');
  assert.equal(carried.requires_user_review, true);
  assert.equal(carried.resolved, false);
  assert.equal(carried.finding_id, critical.finding_id);
});

test('Process 02 technical JSON, snapshot digest, and chapter identity stops remain fail-closed', async () => {
  assert.throws(
    () => parseStructuredJsonText('{ malformed json', 'Gemini'),
    (error: unknown) =>
      Boolean(error && typeof error === 'object' && 'code' in error &&
        (error as { code?: unknown }).code === 'INVALID_PROVIDER_RESPONSE')
  );

  const p1 = await runV5BlueprintAndChaptersSequentially(
    createEmptyProject('PROJECT_STAGE13_TECHNICAL_STOPS', 'Stage 13 Technical Stops'),
    { topicHint: 'Approved snapshot technical-stop regression', stepDelayMs: 0 }
  );
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved for technical-stop regression');
  const snapshotPath = approved.process_architecture!.process_02_source_snapshot!;
  assert.equal((await validateApprovedNovelSnapshotForProcess02(approved)).valid, true);

  const badDigest = structuredClone(approved);
  badDigest.process_architecture!.process_02_source_snapshot!.content_digest = 'CORRUPTED_DIGEST';
  const digestCheck = await validateApprovedNovelSnapshotForProcess02(badDigest);
  assert.equal(digestCheck.valid, false);
  await assert.rejects(
    () => runCinematicProductionPipeline(badDigest, { chapterId: snapshotPath.chapters[0].chapter_id, stepDelayMs: 0 }),
    /snapshot|digest|approved/i
  );

  const badChapterId = structuredClone(approved);
  badChapterId.process_architecture!.process_02_source_snapshot!.chapters[0].chapter_id = '';
  const chapterCheck = await validateApprovedNovelSnapshotForProcess02(badChapterId);
  assert.equal(chapterCheck.valid, false);
  await assert.rejects(
    () => runCinematicProductionPipeline(badChapterId, { chapterId: snapshotPath.chapters[0].chapter_id, stepDelayMs: 0 }),
    /snapshot|chapter|identity|approved/i
  );
});


test('Direct AI HTTP and timeout failures remain hard errors after Stage 13 soft-pass changes', async () => {
  const client = new DirectAiClient();
  const context = { keyId: 'test-gemini-key', provider: 'Gemini' as const, modelId: 'gemini-4-hydrogen' };
  const request = { userPrompt: 'Return a small JSON response.', responseFormat: 'json' as const };

  await assert.rejects(() => client.generate(request, context, {
    transportMode: 'direct_fetch',
    ephemeralApiKey: TEST_GEMINI_API_KEY,
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Temporary provider outage' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    }),
  }));

  await assert.rejects(() => client.generate({ ...request, timeoutMs: 1 }, context, {
    transportMode: 'direct_fetch',
    ephemeralApiKey: TEST_GEMINI_API_KEY,
    fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
        return;
      }
      signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      }, { once: true });
    }),
  }));
});
