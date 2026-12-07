import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACTIVE_NOVEL_INPUT_MODE_IDS,
  NOVEL_INPUT_MODES,
  WIZARD_STEPS,
  buildStoryDescriptionFromIdea,
  combineCreativeDirectionHint,
  deriveStepContext,
  deriveWizardApprovalSummary,
  filterNovelWritingInputs,
  getMaxReachableWizardStep,
  resolveIdeaCardState,
  validateIdeaGenerationInput,
  validateWizardStepAdvance,
} from './novelInputWorkflow';
import { createEmptyProject } from './studioEngine';
import { createDefaultVisualStyleConfig } from './visualStyleConfig';

test('NOVEL_INPUT_MODES exposes exactly two active creation methods and keeps legacy metadata readable', () => {
  assert.deepEqual(ACTIVE_NOVEL_INPUT_MODE_IDS, ['generate_ideas', 'ai_novel_creation']);
  assert.equal(NOVEL_INPUT_MODES.generate_ideas.optionLetter, 'A');
  assert.equal(NOVEL_INPUT_MODES.generate_ideas.title, 'Generate a New Story with AI');
  assert.equal(NOVEL_INPUT_MODES.ai_novel_creation.optionLetter, 'B');
  assert.equal(NOVEL_INPUT_MODES.ai_novel_creation.title, 'Create a Novel with AI');
  // Legacy modes remain in the schema so older saved projects can still be opened safely.
  assert.equal(NOVEL_INPUT_MODES.manual_story.title, 'Write / Provide My Own Story');
  assert.equal(NOVEL_INPUT_MODES.chatgpt_assistant.title, 'Import an Existing Structured Story');
  assert.equal(Object.keys(WIZARD_STEPS).length, 5);
  assert.equal(WIZARD_STEPS[3].optional, true);
});

test('Generate Idea requires genre and creative direction while AI Novel Creation accepts empty preferences', () => {
  const empty = createEmptyProject('P_MODE_INPUT', 'Untitled');
  assert.match(validateIdeaGenerationInput('generate_ideas', empty.story_input) ?? '', /Genre/);
  assert.equal(
    validateIdeaGenerationInput('generate_ideas', { ...empty.story_input, genre: 'Fantasy' }),
    'Generate Idea Mode တွင် Creative Direction ကို မဖြစ်မနေ ဖြည့်ပါ။'
  );
  assert.equal(
    validateIdeaGenerationInput('generate_ideas', {
      ...empty.story_input,
      genre: 'Fantasy',
      creative_direction: 'Dark fantasy with a mystery at its heart',
    }),
    null
  );
  assert.equal(validateIdeaGenerationInput('ai_novel_creation', empty.story_input), null);
});

test('combineCreativeDirectionHint joins optional direction, genre, and theme cleanly', () => {
  assert.equal(combineCreativeDirectionHint('   ', '', ''), '');
  assert.equal(
    combineCreativeDirectionHint('1995 Mandalay', 'Historical Mystery', 'Forgiveness'),
    '1995 Mandalay | Genre: Historical Mystery | Theme: Forgiveness'
  );
});

test('Method A (generate_ideas) requires an idea selection but does NOT require Story Concept approval before Step 03', () => {
  const project = createEmptyProject('P1', 'Untitled');
  const form = project.story_input;

  const blankGate = validateWizardStepAdvance({
    step: 2,
    mode: 'generate_ideas',
    project,
    form,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(blankGate.canAdvance, false);
  assert.equal(blankGate.fieldTarget, 'ideas');

  project.novel_ideas.push({
    idea_id: 'IDEA_01',
    title: 'Test Idea',
    genre: 'Mystery',
    main_theme: 'Truth',
    core_premise: 'Premise',
    setting_and_era: 'Yangon',
    main_character_concept: 'Detective',
    central_conflict: 'Secret',
    planned_ending: 'Resolved',
    unique_hook: 'Hook',
    short_synopsis: 'Synopsis',
    cinematic_appeal: 'High',
    is_favorite: false,
    approval_status: 'generated',
    source_tag: 'USER INPUT',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const needsConceptGate = validateWizardStepAdvance({
    step: 2,
    mode: 'generate_ideas',
    project,
    form,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(needsConceptGate.canAdvance, false);
  assert.equal(needsConceptGate.fieldTarget, 'ideas');

  project.story_concept.concept_summary = 'A compelling concept summary';
  project.story_concept.approval_status = 'pending_user_approval';
  const unapprovedConceptGate = validateWizardStepAdvance({
    step: 2,
    mode: 'generate_ideas',
    project,
    form,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(unapprovedConceptGate.canAdvance, true);
});

test('AI Novel Creation needs an AI-generated idea before proceeding but no user-entered preferences', () => {
  const project = createEmptyProject('P_AI_NOVEL', 'Untitled');
  const gate = validateWizardStepAdvance({
    step: 2,
    mode: 'ai_novel_creation',
    project,
    form: project.story_input,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(gate.canAdvance, false);
  assert.equal(gate.fieldTarget, 'ideas');
  project.story_concept.concept_summary = 'AI-generated story concept';
  const ready = validateWizardStepAdvance({
    step: 2,
    mode: 'ai_novel_creation',
    project,
    form: project.story_input,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(ready.canAdvance, true);
});

test('Method B (manual_story) validates required main story description and allows optional Step 03', () => {
  const project = createEmptyProject('P2', 'Untitled');

  const emptyManual = validateWizardStepAdvance({
    step: 2,
    mode: 'manual_story',
    project,
    form: project.story_input,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(emptyManual.canAdvance, false);
  assert.equal(emptyManual.fieldTarget, 'raw_idea');

  const filledForm = { ...project.story_input, raw_idea: 'ရန်ကုန်မြို့ မိုးညတစ်ည' };
  const readyManual = validateWizardStepAdvance({
    step: 2,
    mode: 'manual_story',
    project,
    form: filledForm,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(readyManual.canAdvance, true);

  // Step 03 is strictly optional
  const step3Gate = validateWizardStepAdvance({
    step: 3,
    mode: 'manual_story',
    project,
    form: filledForm,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(step3Gate.canAdvance, true);
});

test('Method C (chatgpt_assistant) requires confirmed import and blocks pending review', () => {
  const project = createEmptyProject('P3', 'Untitled');

  const noImportGate = validateWizardStepAdvance({
    step: 2,
    mode: 'chatgpt_assistant',
    project,
    form: project.story_input,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(noImportGate.canAdvance, false);

  project.chatgpt_import = {
    import_id: 'IMP_1',
    source_type: 'chatgpt_txt',
    parse_confidence: 'high',
    original_filename: 'story.txt',
    file_size_bytes: 500,
    original_text: 'Story text',
    original_story_immutable: 'Story text',
    has_export_markers: true,
    recognized_sections: ['Title', 'Synopsis'],
    missing_sections: [],
    parsed_data: {
      export_scenario: 'story_only',
      detected_language: 'Myanmar',
      title: 'Test',
      genre: ['Drama'],
      themes: ['Hope'],
      story_tone: 'Warm',
      narrative_perspective: 'Third Person Limited',
      writing_style: 'Balanced Cinematic Novel',
      ending_style: 'Resolved',
      setting_and_era: 'Bagan',
      central_conflict: 'Conflict',
      planned_ending: 'Ending',
      target_chapters: 3,
      synopsis: 'Synopsis',
      original_story: 'Story text',
      chapters: [],
      characters: [],
      environments_locations: [],
      props: [],
      character_visual_direction: '',
      environment_visual_direction: '',
      action_motion_continuity: '',
      story_continuity_notes: '',
      custom_style_instructions: '',
      unrecognized_sections: [],
    },
    edited_metadata: {
      title: 'Test',
      genre: 'Drama',
      themes: 'Hope',
      setting_and_era: 'Bagan',
      story_tone: 'Warm',
      narrative_perspective: 'Third Person Limited',
      central_conflict: 'Conflict',
      planned_ending: 'Ending',
      target_chapters: 3,
      synopsis: 'Synopsis',
      story_continuity_notes: '',
      custom_style_instructions: '',
    },
    imported_visual_style: createDefaultVisualStyleConfig(),
    selected_animation_type: '2D Animation',
    field_sources: {},
    confirmation_status: 'confirmed',
    confirmed_at: '2026-01-01T00:00:00Z',
    imported_at: '2026-01-01T00:00:00Z',
    prompt_version: '1.0',
    configuration_version: 1,
    warnings: [],
  };

  const pendingGate = validateWizardStepAdvance({
    step: 2,
    mode: 'chatgpt_assistant',
    project,
    form: project.story_input,
    hasPendingChatGptReview: true,
    reviewConfirmed: false,
  });
  assert.equal(pendingGate.canAdvance, false);

  const confirmedGate = validateWizardStepAdvance({
    step: 2,
    mode: 'chatgpt_assistant',
    project,
    form: project.story_input,
    hasPendingChatGptReview: false,
    reviewConfirmed: false,
  });
  assert.equal(confirmedGate.canAdvance, true);
});

test('Step 04 confirmation gates Step 05 and confirms single-approval Process 01 flow without Story Concept/Bible gates', () => {
  const project = createEmptyProject('P4', 'Test');
  project.story_concept.concept_summary = 'Concept';

  const summaryBeforeBible = deriveWizardApprovalSummary(project);
  assert.equal(summaryBeforeBible.storyConceptApproved, true);
  assert.equal(summaryBeforeBible.storyBibleApproved, false);
  assert.equal(summaryBeforeBible.canBuildArchitectureManually, true);
  assert.equal(summaryBeforeBible.novelWritingUnlocked, true);

  assert.equal(
    getMaxReachableWizardStep({
      mode: 'generate_ideas',
      project,
      form: project.story_input,
      hasPendingChatGptReview: false,
      reviewConfirmed: false,
    }),
    4
  );
  assert.equal(
    getMaxReachableWizardStep({
      mode: 'generate_ideas',
      project,
      form: project.story_input,
      hasPendingChatGptReview: false,
      reviewConfirmed: true,
    }),
    5
  );

  const step2Meta = deriveStepContext({
    step: 2,
    mode: 'manual_story',
    project,
  });
  assert.equal(step2Meta.title, 'Write Your Own Story');
});

test('buildStoryDescriptionFromIdea combines synopsis, premise, and relevant story details cleanly', () => {
  const desc = buildStoryDescriptionFromIdea({
    idea_id: 'IDEA_TEST_1',
    title: 'မိုးနှောင်းရွာသော ရန်ကုန်ည',
    genre: 'Literary Mystery',
    main_theme: 'Truth',
    core_premise: '၁၉၉၈ ရန်ကုန်မြို့တွင် ဖလင်လိပ်ဟောင်း R-72 ကို ရှာဖွေတွေ့ရှိသည်။',
    main_character_concept: 'ကိုသက်နိုင် နှင့် မေသူဇာ',
    central_conflict: 'သမိုင်းသက်သေကို ကာကွယ်ခြင်း',
    unique_hook: 'ကုဒ်နံပါတ်ပါ ဖလင်ကွက်များ',
    short_synopsis: 'စာအုပ်အဟောင်းဆိုင်မှ ဖလင်ဘူးဟောင်းတစ်ခု စတင်တွေ့ရှိပုံ။',
    cinematic_appeal: '35mm Noir',
    setting_and_era: '၁၉၉၈ ရန်ကုန်မြို့',
    planned_ending: 'အမှန်တရား ပေါ်ပေါက်ခြင်း',
    is_favorite: false,
    approval_status: 'generated',
    source_tag: 'USER INPUT',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });
  assert.ok(desc.includes('စာအုပ်အဟောင်းဆိုင်မှ ဖလင်ဘူးဟောင်းတစ်ခု'));
  assert.ok(desc.includes('၁၉၉၈ ရန်ကုန်မြို့တွင် ဖလင်လိပ်ဟောင်း'));
  assert.ok(desc.includes('နေရာနှင့် ခေတ်ကာလ: ၁၉၉၈ ရန်ကုန်မြို့'));
  assert.ok(desc.includes('အဓိကဇာတ်ကောင်: ကိုသက်နိုင် နှင့် မေသူဇာ'));
  assert.ok(desc.includes('အဓိကပဋိပက္ခ: သမိုင်းသက်သေကို ကာကွယ်ခြင်း'));
});

test('filterNovelWritingInputs isolates and normalizes only novel-writing inputs while stripping unused noise', async () => {
  const { createDefaultMyOwnStoryConfig } = await import('./storyStudioConfig');
  const rawCfg = createDefaultMyOwnStoryConfig();
  rawCfg.foundation.story_source = 'Story Outline';
  rawCfg.characters_config.development_focus = ['Character Arc'];
  rawCfg.characters_config.profiles = [
    {
      profile_id: 'CHAR_1',
      name: '  ကိုမင်းခန့်  ',
      age: '30',
      appearance: '',
      personality: 'Calm',
      background: '',
      skills_abilities: '',
      strengths_weaknesses: '',
      goals_motivations: '',
      fears_secrets: '',
      relationships: '',
      character_arc: '',
      personal_goals: '',
      inner_fears: '',
      character_growth: '',
      rivalries: '',
      character_secrets: '',
      source: 'user',
    },
    {
      profile_id: 'CHAR_EMPTY',
      name: '   ',
      age: '',
      appearance: '',
      personality: '',
      background: '',
      skills_abilities: '',
      strengths_weaknesses: '',
      goals_motivations: '',
      fears_secrets: '',
      relationships: '',
      character_arc: '',
      personal_goals: '',
      inner_fears: '',
      character_growth: '',
      rivalries: '',
      character_secrets: '',
      source: 'user',
    },
  ];
  rawCfg.writing_structure.custom_chapter_count = 200;
  rawCfg.writing_structure.chapter_word_count = 2000;

  const filtered = filterNovelWritingInputs(
    {
      title: '  မန္တလေးည  ',
      genre: '  Mystery, Drama  ',
      theme: '  Justice  ',
      raw_idea: '  လျှို့ဝှက်နာရီစင် ဇာတ်လမ်း  ',
      creative_direction: 'Dark mystery with a hopeful ending',
      language: 'myanmar',
      target_chapters: 5,
    },
    rawCfg
  );

  assert.equal(filtered.hasCoreIdeaOrSelection, true);
  assert.equal(filtered.storyInput.title, 'မန္တလေးည');
  assert.equal(filtered.storyInput.genre, 'Mystery, Drama');
  assert.equal(filtered.storyInput.theme, 'Justice');
  assert.equal(filtered.storyInput.creative_direction, 'Dark mystery with a hopeful ending');
  // Canonical story_input.target_chapters takes precedence over legacy custom_chapter_count
  assert.equal(filtered.storyInput.target_chapters, 5);
  assert.equal(filtered.targetChapterLengthWords, 2000);
  assert.deepEqual(filtered.writingPreferences?.genres, ['Mystery', 'Drama']);
  assert.equal(filtered.myOwnStoryConfig?.foundation.story_source, 'Story Outline');
  assert.deepEqual(filtered.myOwnStoryConfig?.foundation.genres, ['Mystery', 'Drama']);
  assert.deepEqual(filtered.myOwnStoryConfig?.foundation.themes, ['Justice']);
  assert.deepEqual(filtered.myOwnStoryConfig?.characters_config.development_focus, ['Character Arc']);
  assert.equal(filtered.myOwnStoryConfig?.characters_config.profiles.length, 1);
  assert.equal(filtered.myOwnStoryConfig?.characters_config.character_mode, 'Custom Character Profiles');

  // Legacy fallback: when target_chapters is undefined, custom_chapter_count is preserved up to 200.
  const legacyFallback = filterNovelWritingInputs(
    {
      title: 'Fallback',
      raw_idea: 'Sample premise',
      language: 'myanmar',
    },
    rawCfg
  );
  assert.equal(legacyFallback.storyInput.target_chapters, 200);

  const explicitMax = filterNovelWritingInputs(
    { title: 'Max chapters', raw_idea: 'A long-form story', target_chapters: 200 },
    rawCfg
  );
  assert.equal(explicitMax.storyInput.target_chapters, 200);
});

test('resolveIdeaCardState keeps single unified card in generate vs results states cleanly', () => {
  assert.equal(
    resolveIdeaCardState({ ideaCount: 0, requestedState: 'generate', ideaGenState: 'idle' }),
    'generate'
  );
  assert.equal(
    resolveIdeaCardState({ ideaCount: 0, requestedState: 'results', ideaGenState: 'idle' }),
    'generate'
  );
  assert.equal(
    resolveIdeaCardState({ ideaCount: 2, requestedState: 'generate', ideaGenState: 'generating' }),
    'generate'
  );
  assert.equal(
    resolveIdeaCardState({ ideaCount: 2, requestedState: 'results', ideaGenState: 'idle' }),
    'results'
  );
  assert.equal(
    resolveIdeaCardState({ ideaCount: 2, requestedState: 'generate', ideaGenState: 'regenerating' }),
    'results'
  );
  assert.equal(
    resolveIdeaCardState({ ideaCount: 2, requestedState: 'generate', ideaGenState: 'idle' }),
    'generate'
  );
});
