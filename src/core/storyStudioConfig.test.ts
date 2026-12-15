import test, { mock } from 'node:test';
import { buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import type { NovelProject, SceneRecord, StoryInputForm, StoryIdeaItem, StoryConceptState } from './types';
import assert from 'node:assert/strict';
import {
  AUDIENCE_RATING_OPTIONS,
  CHAPTER_COUNT_OPTIONS,
  CHAPTER_WORD_COUNT_OPTIONS,
  CHARACTER_DEVELOPMENT_OPTIONS,
  CHARACTER_MODE_OPTIONS,
  CONFLICT_OPTIONS,
  CONTINUITY_RULE_OPTIONS,
  CULTURE_OPTIONS,
  ENDING_STYLE_OPTIONS,
  FACTION_OPTIONS,
  GENRE_OPTIONS,
  NARRATIVE_PERSPECTIVE_OPTIONS,
  NOVEL_LENGTH_OPTIONS,
  PLOT_STRUCTURE_OPTIONS,
  STORY_LANGUAGE_OPTIONS,
  STORY_SOURCE_OPTIONS,
  STORY_TONE_OPTIONS,
  THEME_OPTIONS,
  TIMELINE_ERA_OPTIONS,
  WORLD_HISTORY_OPTIONS,
  WORLD_RULES_OPTIONS,
  WORLD_SETTING_OPTIONS,
  WRITING_STYLE_OPTIONS,
  buildStoryBiblePreviewData,
  computeStoryPreferencesProgress,
  computeStudioConfigProgress,
  createDefaultMyOwnStoryConfig,
  createEmptyCharacterProfile,
  createEmptyLocationEntry,
  disableAiAutoConfiguration,
  extractWritingPreferences,
  normalizeMyOwnStoryConfig,
  resolveAiAutoConfiguration,
  setFieldSource,
  syncConfigToStoryInput,
} from './storyStudioConfig';
import {
  formatShotThreeBoxes,
  runCinematicProductionPipeline,
  type PipelineAiGenerators,
} from './autoPipeline';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially } from './testHelpers';
import { approveCompleteNovelTransaction, createEmptyProject } from './studioEngine';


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

test('Story Studio catalogs contain all exact required configuration options and default Writing Style', () => {
  assert.equal(STORY_SOURCE_OPTIONS.length, 5);
  assert.equal(GENRE_OPTIONS.length, 10);
  assert.equal(STORY_TONE_OPTIONS.length, 7);
  assert.equal(PLOT_STRUCTURE_OPTIONS.length, 6);
  assert.equal(CONFLICT_OPTIONS.length, 6);
  assert.equal(THEME_OPTIONS.length, 10);
  assert.equal(WORLD_SETTING_OPTIONS.length, 6);
  assert.equal(WORLD_RULES_OPTIONS.length, 6);
  assert.equal(WORLD_HISTORY_OPTIONS.length, 5);
  assert.equal(FACTION_OPTIONS.length, 6);
  assert.equal(CULTURE_OPTIONS.length, 7);
  assert.equal(CHARACTER_MODE_OPTIONS.length, 4);
  assert.equal(CHARACTER_DEVELOPMENT_OPTIONS.length, 6);
  assert.equal(WRITING_STYLE_OPTIONS.length, 6);
  assert.equal(NARRATIVE_PERSPECTIVE_OPTIONS.length, 5);
  assert.equal(NOVEL_LENGTH_OPTIONS.length, 4);
  assert.equal(TIMELINE_ERA_OPTIONS.length, 6);
  assert.equal(ENDING_STYLE_OPTIONS.length, 5);
  assert.equal(STORY_LANGUAGE_OPTIONS.length, 3);
  assert.equal(AUDIENCE_RATING_OPTIONS.length, 5);
  assert.equal(CONTINUITY_RULE_OPTIONS.length, 8);

  const def = createDefaultMyOwnStoryConfig();
  assert.equal(def.writing_structure.writing_style, 'Balanced Cinematic Novel');
  assert.equal(def.writing_structure.story_language, 'Myanmar');
  assert.equal(def.story_control.continuity_rules.length, 8);
});

test('resolveAiAutoConfiguration fills unset fields as ai and never overwrites user-defined selections', () => {
  const storyInput = {
    title: 'မန္တလေး မှော်နာရီစင်',
    raw_idea: 'ရှေးဟောင်း မန္တလေး နာရီစင်ကြီးအောက်ရှိ လျှို့ဝှက် မှော်တံခါးနှင့် သစ္စာဖောက်မှု ဇာတ်လမ်း',
    genre: '',
    setting_and_era: '',
    main_characters: 'ကိုမင်းခန့်, မေသဇင်',
    central_conflict: 'နာရီစင် လျှို့ဝှက်ချက်ကို ကာကွယ်ခြင်း',
    tone_and_pov: '',
    theme: '',
    target_audience: '',
    language: 'myanmar' as const,
    planned_ending: '',
    target_chapters: 3,
  };

  let cfg = createDefaultMyOwnStoryConfig(storyInput);
  // Explicitly define user choices on Genres, Writing Style, Ending Style, and a custom Location
  cfg.foundation.genres = ['Historical', 'Mystery'];
  cfg.field_sources = setFieldSource(cfg, 'foundation.genres', 'user');

  cfg.writing_structure.writing_style = 'Literary & Descriptive';
  cfg.field_sources = setFieldSource(cfg, 'writing_structure.writing_style', 'user');

  cfg.writing_structure.ending_style = 'Tragic Ending';
  cfg.field_sources = setFieldSource(cfg, 'writing_structure.ending_style', 'user');

  const userLoc = createEmptyLocationEntry(1);
  userLoc.country = 'Myanmar';
  userLoc.city_town_village = 'Mandalay';
  userLoc.name = 'Zegyo Clock Tower';
  userLoc.description = 'Rain-slicked clock tower square';
  userLoc.is_main_location = true;
  cfg.world_building.locations = [userLoc];
  cfg.field_sources = setFieldSource(cfg, 'world_building.locations', 'user');

  const resolved = resolveAiAutoConfiguration(cfg, storyInput);

  // User-defined values must remain completely untouched
  assert.deepEqual(resolved.foundation.genres, ['Historical', 'Mystery']);
  assert.equal(resolved.field_sources['foundation.genres'], 'user');
  assert.equal(resolved.writing_structure.writing_style, 'Literary & Descriptive');
  assert.equal(resolved.writing_structure.ending_style, 'Tragic Ending');
  assert.equal(resolved.field_sources['writing_structure.ending_style'], 'user');
  assert.equal(resolved.world_building.locations.length, 1);
  assert.equal(resolved.world_building.locations[0].name, 'Zegyo Clock Tower');
  assert.equal(resolved.field_sources['world_building.locations'], 'user');

  // Unset values must be populated by AI and badged as 'ai'
  assert.ok(resolved.foundation.story_tone.length > 0);
  assert.equal(resolved.field_sources['foundation.story_tone'], 'ai');
  assert.ok(resolved.foundation.plot_structure.length > 0);
  assert.equal(resolved.field_sources['foundation.plot_structure'], 'ai');
  assert.ok(resolved.world_building.world_setting.length > 0);
  assert.equal(resolved.field_sources['world_building.world_setting'], 'ai');
  assert.ok(resolved.characters_config.profiles.length >= 2);
  assert.equal(resolved.characters_config.profiles[0].name, 'ကိုမင်းခန့်');
  assert.equal(resolved.field_sources['characters_config.profiles'], 'ai');

  // When a user edits an AI-selected value, provenance flips cleanly to 'user'
  const updatedSources = setFieldSource(resolved, 'foundation.story_tone', 'user');
  assert.equal(updatedSources['foundation.story_tone'], 'user');
});

test('computeStudioConfigProgress and buildStoryBiblePreviewData cover all 5 sections and 10 Story Bible dimensions', () => {
  const cfg = createDefaultMyOwnStoryConfig();
  const initialProgress = computeStudioConfigProgress(cfg);
  assert.equal(initialProgress.totalSections, 5);
  assert.equal(initialProgress.sections.length, 5);
  // Non-blocking: progress never throws or locks
  assert.ok(initialProgress.completedCount >= 0 && initialProgress.completedCount <= 5);

  const profile = createEmptyCharacterProfile(1);
  profile.name = 'ဒေါ်မြတ်နိုး';
  profile.age = '34';
  profile.appearance = 'Traditional silk longyi, silver hairpin';
  profile.personality = 'Resolute archivist';
  profile.character_arc = 'Learns to forgive past family secrets';

  const loc = createEmptyLocationEntry(1);
  loc.country = 'Myanmar';
  loc.city_town_village = 'Bagan';
  loc.name = 'Old Manuscript Monastery';
  loc.is_fictional = false;

  cfg.foundation.story_source = 'Story Outline';
  cfg.foundation.genres = ['Historical', 'Drama'];
  cfg.foundation.conflicts = ['Good vs Evil'];
  cfg.foundation.themes = ['Hope', 'Family'];
  cfg.world_building.world_setting = 'Real World';
  cfg.world_building.locations = [loc];
  cfg.world_building.world_rules = ['Social & Political Rules'];
  cfg.world_building.world_history = ['Kingdoms & Civilizations'];
  cfg.world_building.factions = ['Guilds / Clans'];
  cfg.world_building.culture_society = ['Traditions & Customs'];
  cfg.characters_config.character_mode = 'Custom Character Profiles';
  cfg.characters_config.profiles = [profile];
  cfg.writing_structure.timeline_era = 'Alternate Timeline';
  cfg.writing_structure.chronology_notes = 'Spanning monsoon 1988 to dry season 1995';

  const progress = computeStudioConfigProgress(cfg);
  assert.equal(progress.completedCount, 5);
  assert.equal(progress.percent, 100);

  const preview = buildStoryBiblePreviewData(cfg);
  assert.equal(preview.worldSetting.value, 'Real World');
  assert.equal(preview.locations[0].name, 'Old Manuscript Monastery');
  assert.deepEqual(preview.worldRules.items, ['Social & Political Rules']);
  assert.deepEqual(preview.worldHistory.items, ['Kingdoms & Civilizations']);
  assert.deepEqual(preview.factions.items, ['Guilds / Clans']);
  assert.deepEqual(preview.cultureSociety.items, ['Traditions & Customs']);
  assert.equal(preview.characterProfiles[0].name, 'ဒေါ်မြတ်နိုး');
  assert.equal(preview.timeline.era, 'Alternate Timeline');
  assert.match(preview.timeline.notes, /1988/);
  assert.deepEqual(preview.mainConflicts.items, ['Good vs Evil']);
  assert.deepEqual(preview.storyThemes.items, ['Hope', 'Family']);

  const syncedInput = syncConfigToStoryInput(cfg, {
    title: 'ပုဂံ မှတ်တမ်း',
    raw_idea: 'Sample Burmese idea',
    genre: '',
    setting_and_era: '',
    main_characters: '',
    central_conflict: '',
    tone_and_pov: '',
    theme: '',
    target_audience: '',
    language: 'myanmar',
    planned_ending: '',
    target_chapters: 3,
  });
  assert.match(syncedInput.genre, /Historical/);
  assert.match(syncedInput.main_characters, /ဒေါ်မြတ်နိုး/);
  assert.match(syncedInput.setting_and_era, /Old Manuscript Monastery/);
});

test('Automated pipeline applies user-defined MyOwnStoryConfig into Story Bible, World, Characters, and 3-box Flow AI shots', async () => {
  const empty = createEmptyProject('PROJECT_STUDIO_CFG', 'ပုဂံ လျှို့ဝှက်ပေစာ');
  const rawInput = {
    title: 'ပုဂံ လျှို့ဝှက်ပေစာ',
    raw_idea:
      'ပုဂံရှေးဟောင်းကျောင်းတိုက်အတွင်း ပျောက်ဆုံးနေသော ရွှေပေစာကို ရှာဖွေရင်း သမိုင်းဝင် သစ္စာတရားနှင့် ရင်ဆိုင်ရသော ဇာတ်လမ်း။',
    genre: 'Historical, Mystery',
    setting_and_era: 'Bagan Ancient Kingdom',
    main_characters: 'ကိုစိုးထက်, မနွယ်နီ',
    central_conflict: 'ပေစာကို ဖျက်ဆီးလိုသူများနှင့် ထိန်းသိမ်းလိုသူများကြား ပဋိပက္ခ',
    tone_and_pov: 'Dark & Mysterious',
    theme: 'Sacrifice, Justice',
    target_audience: 'Mature',
    language: 'myanmar' as const,
    planned_ending: 'Unexpected Twist',
    target_chapters: 2,
  };

  const loc = createEmptyLocationEntry(1);
  loc.country = 'Myanmar';
  loc.city_town_village = 'Bagan';
  loc.name = 'Ananda Underground Vault';
  loc.is_main_location = true;
  loc.description = 'Candlelit sandstone vault beneath brick arches';

  const charA = createEmptyCharacterProfile(1);
  charA.name = 'ကိုစိုးထက်';
  charA.age = '31';
  charA.appearance = 'Dust-worn cotton shirt, keen dark eyes';
  charA.personality = 'Observant epigrapher';
  charA.character_arc = 'Overcomes fear of betrayal';
  charA.fears_secrets = 'Guards the broken seal fragment';

  const customConfig = normalizeMyOwnStoryConfig(
    {
      foundation: {
        story_source: 'Story Outline',
        genres: ['Historical', 'Mystery'],
        story_tone: 'Dark & Mysterious',
        plot_structure: 'Mystery-Based',
        conflicts: ['Power & Politics'],
        custom_conflict: 'Protect the palm-leaf chronicle before dawn',
        themes: ['Justice', 'Sacrifice'],
        custom_theme: 'Preserving cultural memory',
      },
      world_building: {
        world_setting: 'Alternate World',
        custom_world_setting: '',
        locations: [loc],
        world_rules: ['Social & Political Rules'],
        custom_world_rule: 'Royal decree forbids entry after midnight',
        world_history: ['Kingdoms & Civilizations'],
        custom_world_history: '12th-century dynasty scroll schism',
        factions: ['Secret Organizations'],
        custom_faction: 'Order of the Brick Seal',
        culture_society: ['Traditions & Customs', 'Language & Dialects'],
        custom_culture_note: 'Monastic Pali & Classical Burmese script',
      },
      characters_config: {
        character_mode: 'Custom Character Profiles',
        profiles: [charA],
        development_focus: ['Character Arc', 'Character Secrets'],
        relationship_notes: 'Ko Soe Htet trusts Ma Nwe Ni reluctantly',
      },
      writing_structure: {
        writing_style: 'Cinematic & Visual',
        narrative_perspective: 'Third Person Limited',
        novel_length: 'Short Novel',
        custom_chapter_count: 2,
        custom_chapter_length: '2 parts per chapter',
        timeline_era: 'Ancient Era',
        custom_timeline: '',
        chronology_notes: 'Three consecutive nights before royal festival',
        ending_style: 'Unexpected Twist',
        story_language: 'Myanmar',
      },
      story_control: {
        audience_rating: 'Mature',
        custom_content_boundaries: '',
        continuity_rules: [...CONTINUITY_RULE_OPTIONS],
        custom_instructions: 'Emphasize rainstorm ambiance and lantern shadows.',
      },
      field_sources: {
        'foundation.genres': 'user',
        'world_building.locations': 'user',
        'characters_config.profiles': 'user',
        'writing_structure.writing_style': 'user',
      },
    },
    rawInput
  );

  const aiGenerators = createTestAiGenerators();
  const p1 = await runV5BlueprintAndChaptersSequentially(empty, {
    inputMode: 'manual_story',
    storyInput: rawInput,
    myOwnStoryConfig: customConfig,
    stepDelayMs: 0,
    aiGenerators,
    });
  assert.equal(p1.awaitingUserApproval, true);
  const approved = approveCompleteNovelTransaction(p1.project, 'Approved custom studio config');
  const result = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    aiGenerators,
    });

  assert.equal(result.completed, true);
  assert.equal(result.project.story_bible.plot_structure, 'Mystery-Based');
  assert.equal(result.project.story_bible.ending_style, 'Unexpected Twist');
  assert.equal(result.project.story_bible.writing_style, 'Cinematic & Visual');
  assert.ok(result.project.characters.some((c) => c.character_name === 'ကိုစိုးထက်'));
  assert.ok(result.project.world.locations.some((l) => l.name === 'Ananda Underground Vault'));
  assert.ok(result.project.shots.length >= 2);

  // Verify strict 3 copyable Flow AI prompt boxes are preserved on shots
  for (const shot of result.project.shots) {
    const boxes = formatShotThreeBoxes(shot);
    assert.ok(boxes.box1FirstFrame.length > 20);
    assert.ok(boxes.box2LastFrame.length > 20);
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes('1. Motion Prompt (Timed Actions)'));
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes('6. Background Music'));
    assert.ok(boxes.box3CompleteMotionAndCinematic.includes('8. Negative Prompt'));
  }
});

test('Chapter count, per-chapter word count default to AI, and AI Auto ON/OFF preserves user fields', () => {
  assert.ok(CHAPTER_COUNT_OPTIONS.includes(4));
  assert.ok(CHAPTER_WORD_COUNT_OPTIONS.includes(1500));

  const storyInput = {
    title: 'ရန်ကုန် မိုးည',
    raw_idea: 'မိုးရွာသောညတစ်ညတွင် တွေ့ဆုံခဲ့သော ဇာတ်လမ်း',
    genre: 'Drama',
    setting_and_era: '',
    main_characters: '',
    central_conflict: '',
    tone_and_pov: '',
    theme: '',
    target_audience: '',
    language: 'myanmar' as const,
    planned_ending: '',
    target_chapters: 4,
  };

  const def = createDefaultMyOwnStoryConfig(storyInput);
  assert.equal(def.field_sources['writing_structure.chapter_count'], 'ai');
  assert.equal(def.field_sources['writing_structure.chapter_word_count'], 'ai');
  assert.equal(def.writing_structure.chapter_word_count, null);
  assert.equal(def.ai_auto_enabled, false);
  assert.equal(def.story_bible_enabled, true);

  // User customizes chapter count and chapter word count
  def.writing_structure.custom_chapter_count = 6;
  def.writing_structure.chapter_word_count = 2000;
  def.field_sources = {
    ...def.field_sources,
    'writing_structure.chapter_count': 'user',
    'writing_structure.chapter_word_count': 'user',
  };

  // Toggle AI Auto ON
  const aiOn = resolveAiAutoConfiguration(def, storyInput);
  assert.equal(aiOn.ai_auto_enabled, true);
  assert.equal(aiOn.field_sources['foundation.story_tone'], 'ai');
  assert.equal(aiOn.writing_structure.custom_chapter_count, 6);
  assert.equal(aiOn.writing_structure.chapter_word_count, 2000);
  assert.equal(aiOn.field_sources['writing_structure.chapter_count'], 'user');
  assert.equal(aiOn.field_sources['writing_structure.chapter_word_count'], 'user');

  // Toggle AI Auto OFF -> reverts AI fields while preserving user-defined fields
  const aiOff = disableAiAutoConfiguration(aiOn, storyInput);
  assert.equal(aiOff.ai_auto_enabled, false);
  assert.equal(aiOff.foundation.story_tone, '');
  assert.equal(aiOff.field_sources['foundation.story_tone'], 'unset');
  assert.deepEqual(aiOff.foundation.genres, ['Drama']);
  assert.equal(aiOff.writing_structure.custom_chapter_count, 6);
  assert.equal(aiOff.writing_structure.chapter_word_count, 2000);
});

test('computeStoryPreferencesProgress tracks 3 preference sections and extractWritingPreferences maps canonical preferences', () => {
  const cfg = createDefaultMyOwnStoryConfig();
  cfg.foundation.genres = ['Mystery', 'Drama'];
  cfg.foundation.story_tone = 'Dark & Mysterious';
  cfg.foundation.custom_theme = 'Redemption';
  cfg.writing_structure.writing_style = 'Cinematic & Visual';
  cfg.writing_structure.ending_style = 'Unexpected Twist';
  cfg.story_control.custom_instructions = 'Focus on rainy atmosphere';

  const prefProgress = computeStoryPreferencesProgress(cfg);
  assert.equal(prefProgress.totalSections, 3);
  assert.deepEqual(
    prefProgress.sections.map((s) => s.id),
    ['foundation', 'writing', 'control']
  );
  assert.equal(prefProgress.completedCount, 3);
  assert.equal(prefProgress.percent, 100);

  const prefs = extractWritingPreferences(cfg);
  assert.deepEqual(prefs.genres, ['Mystery', 'Drama']);
  assert.equal(prefs.story_tone, 'Dark & Mysterious');
  assert.deepEqual(prefs.themes, ['Redemption']);
  assert.equal(prefs.writing_style, 'Cinematic & Visual');
  assert.equal(prefs.ending_style, 'Unexpected Twist');
  assert.equal(prefs.special_instructions, 'Focus on rainy atmosphere');
});

