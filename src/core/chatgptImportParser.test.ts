import { DirectAiClient } from './ai/DirectAiClient';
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
  CHATGPT_ANDROID_INTENT_URL,
  CHATGPT_ANIMATION_TYPE_OPTIONS,
  CHATGPT_CONFIGURATION_VERSION,
  CHATGPT_EXPORT_END_MARKER,
  CHATGPT_EXPORT_SECTION_NAMES,
  CHATGPT_EXPORT_START_MARKER,
  CHATGPT_PART_1_PROMPT,
  CHATGPT_PART_2_PROMPT,
  CHATGPT_PROMPT_VERSION,
  CHATGPT_WEB_URL,
  SAME_CONVERSATION_GUIDANCE,
  buildChatGptLaunchPlan,
  buildChatGptPart1Prompt,
  buildChatGptPart2Prompt,
} from './chatgptAssistantPrompts';
import {
  MAX_IMPORT_FILE_BYTES,
  applyConfirmedChatGptImportToProject,
  detectLanguageFromText,
  getDocumentParserForFile,
  parseChatGptTxtExport,
  updateDraftImportMetadata,
  validateImportFileMeta,
  validateImportTextContent,
} from './chatgptImportParser';
import { runCinematicProductionPipeline as runCinematicProductionPipelineWithGenerators, type AutomatedPipelineOptions, type PipelineAiGenerators } from './autoPipeline';
import { createProductionSampleStudioProject, runV5BlueprintAndChaptersSequentially as runV5BlueprintAndChaptersSequentiallyWithGenerators } from './testHelpers';
import {
  approveCompleteNovelTransaction,
  buildFlowAllShotsExport,
  buildNovelExport,
  createEmptyProject,
  normalizeProject,
} from './studioEngine';
import { getProcessExecutionState } from './twoStageProcess';
import { buildBlueprintFromProjectFields, type BlueprintPayloadInput } from './blueprintEngine';
import type { NovelProject, SceneRecord, StoryConceptState, StoryIdeaItem, StoryInputForm } from './types';
import {
  buildBuiltinAnimationReferenceBinding,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';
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
      const blueprint = buildBlueprintFromProjectFields(seeded);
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
      }))
    ),
  };
}

const testAiGenerators = createTestAiGenerators();
const withTestAiGenerators = (options: AutomatedPipelineOptions = {}): AutomatedPipelineOptions => ({
  ...options,
  aiGenerators: options.aiGenerators ?? testAiGenerators,
});

const runCinematicProductionPipeline = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runCinematicProductionPipelineWithGenerators(project, withTestAiGenerators(options));
const runV5BlueprintAndChaptersSequentially = (project: NovelProject, options: AutomatedPipelineOptions = {}) =>
  runV5BlueprintAndChaptersSequentiallyWithGenerators(project, withTestAiGenerators(options));

const SCENARIO_A_BURMESE_TXT = `${CHATGPT_EXPORT_START_MARKER}
1. METADATA
Export Version: 1.0
Prompt Version: 1.0.0
Configuration Version: 1
Scenario: Story Only
Detected Language: Burmese (Myanmar)

2. STORY INFO
Title: ရွှေတိဂုံခြေရင်းက နာရီဟောင်း
Language: Burmese (Myanmar)
Setting & Era: 1988 Yangon, Rainy Monsoon Midnight
Story Tone: Atmospheric Historical Mystery
Narrative Perspective: Third-person limited
Writing Style: Literary Burmese Cinema
Ending Style: Poetic Bittersweet
Target Chapters: 3

3. ORIGINAL STORY
၁၉၈၈ ခုနှစ် မိုးသည်းသော ညသန်းခေါင်ယံတွင် ကိုမင်းထက်သည် ရန်ကုန်မြို့ဟောင်းရှိ နာရီပြင်ဆိုင်လေးထဲ၌ အဘိုးထားရစ်ခဲ့သော ကြေးနီအိတ်ဆောင်နာရီကို ဖွင့်ကြည့်မိသည်။

နာရီအဖုံးအတွင်း၌ "၁၃:၁၅ — မီးရထားဘူတာဟောင်း" ဟူသော စာတန်းလေးနှင့်အတူ မြမြင့်မိုရ်၏ ဓာတ်ပုံဟောင်းတစ်ပုံ ရှိနေခဲ့သည်။ မိုးစက်များကြားမှ သူသည် အမှန်တရားကို ရှာဖွေရန် ထွက်ခွာခဲ့သည်။

4. SYNOPSIS
ကိုမင်းထက်သည် အဘိုး၏ ကြေးနီနာရီဟောင်းမှတစ်ဆင့် ၁၉၈၈ ရန်ကုန်မီးရထားဘူတာဟောင်း၏ လျှို့ဝှက်သမိုင်းကြောင်းကို ဖော်ထုတ်သည့် ဇာတ်လမ်းဖြစ်သည်။

5. GENRE & THEMES
Genre: Mystery Drama, Historical
Themes: Memory, Loyalty, Truth
Central Conflict: Finding the hidden diary before the old railway archive is demolished
Planned Ending: Bittersweet reunion at dawn

6. CHAPTER STRUCTURE
- Chapter 1: ကြေးနီနာရီ၏ လျှို့ဝှက်ချက် | Objective: Discover the inscription inside the brass pocket watch | Key Turning Point: Hidden engraving reveals the old Yangon station clue | Summary: Ko Min Htet opens the heirloom watch during a monsoon power outage.
- Chapter 2: မိုးညဘူတာဟောင်း | Objective: Track down Myat Myint Mo's old ledger | Key Turning Point: Confrontation with the retired stationmaster | Summary: Investigation inside the abandoned platform archive.
- Chapter 3: မိုးသောက်ချိန် အမှန်တရား | Objective: Preserve the diary before demolition | Key Turning Point: Handing over the brass watch to complete the record | Summary: Dawn breaks over Yangon as the truth is restored.

7. CHARACTER BIBLE
- Name: ကိုမင်းထက် | Age: 27 | Role: Protagonist Watchmaker | Appearance: Lean frame, round spectacles, ink-stained fingers | Clothing: Navy cotton shirt and dark grey paso | Personality: Quietly persistent, observant | Backstory: Raised by his grandfather in old Yangon | Arc Goal: Uncover his grandfather's final promise | Relationships: Grandson of U Ba Tin; seeks Myat Myint Mo | Possessions: Brass pocket watch, folding magnifying loupe
- Name: မြမြင့်မိုရ် | Age: 25 | Role: Archivist Ally | Appearance: Shoulder-length dark hair, warm calm eyes | Clothing: Cream linen eingyi and emerald htamein | Personality: Courageous and methodical | Backstory: Station clerk's daughter guarding lost records | Arc Goal: Save the station's buried letters | Relationships: Childhood friend of Ko Min Htet | Possessions: Canvas satchel, iron archive key

8. ENVIRONMENT & LOCATION BIBLE
- Name: ကိုမင်းထက် နာရီပြင်ဆိုင် | Region/Era: 1988 Old Yangon | Atmosphere: Warm kerosene glow against heavy rain | Visual Details: Mahogany workbench, ticking pendulum clocks, wet timber shutters | Lighting: Warm amber oil lamp | Significance: Starting point of the mystery
- Name: ရန်ကုန်ဘူတာဟောင်း စင်္ကြံ | Region/Era: 1988 Yangon | Atmosphere: Misty, echoing steel trusses | Visual Details: Rusted iron pillars, puddles reflecting neon signage, wooden benches | Lighting: Cool moonlight and distant sodium streetlamps | Significance: Climax convergence point

9. PROPS & IMPORTANT OBJECTS
- Name: ကြေးနီအိတ်ဆောင်နာရီ | Description: Tarnished antique brass pocket watch with cracked glass | Owner: ကိုမင်းထက် | Location: Watchmaker desk | Narrative Role: Unlocks the hidden railway locker
- Name: မီးရထားမှတ်တမ်းစာအုပ် | Description: Leather-bound ledger stained with monsoon rain | Owner: မြမြင့်မိုရ် | Location: Old station archive | Narrative Role: Holds final confession

10. ANIMATION TYPE
AUTO

11. ART STYLE
AUTO

12. ANIMATION STYLE
AUTO

13. VISUAL REFINEMENT
Lighting: AUTO
Color Palette: AUTO
Texture: AUTO
Line Art: AUTO
Rendering: AUTO

14. CHARACTER VISUAL DIRECTION
AUTO

15. ENVIRONMENT VISUAL DIRECTION
AUTO

16. ACTION & MOTION CONTINUITY
AUTO

17. STORY CONTINUITY NOTES
Keep the brass pocket watch visibly cracked until Chapter 3. Never omit Ko Min Htet's round spectacles in night scenes.

18. CUSTOM STYLE INSTRUCTIONS
AUTO
${CHATGPT_EXPORT_END_MARKER}`;

const SCENARIO_B_ENGLISH_CUSTOM_TXT = `${CHATGPT_EXPORT_START_MARKER}
1. METADATA
Export Version: 1.0
Prompt Version: 1.0.0
Configuration Version: 1
Scenario: Story + Visual Style
Detected Language: English

2. STORY INFO
Title: Glass Harbor Nocturne
Language: English
Setting & Era: 1974 Monsoon Harbor, Coastal Port Town
Story Tone: Neo-Noir Poetic Thriller
Narrative Perspective: Third-person limited
Writing Style: Spare Atmospheric Noir
Ending Style: Open Ambiguous Horizon
Target Chapters: 2

3. ORIGINAL STORY
Harbor inspector Elena Vance stood beneath the copper beacon as trawlers cut across silver fog. Inside her coat pocket sat the brass compass she had recovered from Pier Nine, still pointing five degrees off true north.

Across the wet cobblestones, former radio operator Julian Reed waited beside the shuttered lighthouse, clutching a magnetic reel tape that no living archivist admitted existed.

4. SYNOPSIS
Inspector Elena Vance and radio operator Julian Reed uncover a maritime smuggling signal inside a shuttered 1974 coastal lighthouse.

5. GENRE & THEMES
Genre: Neo-Noir, Mystery
Themes: Memory, Betrayal
Central Conflict: Decoding the lost harbor signal before the morning fog clears
Planned Ending: Departure by dawn ferry with the reel preserved

6. CHAPTER STRUCTURE
- Chapter 1: Copper Beacon | Objective: Meet Julian at Pier Nine | Key Turning Point: Compass deviation matches lighthouse transmitter | Summary: Fog settles over the harbor as Elena verifies the signal.
- Chapter 2: Dawn Ferry | Objective: Escape with the magnetic reel | Key Turning Point: Lighthouse lens reignites manually | Summary: Final confrontation beneath the rotating Fresnel glass.

7. CHARACTER BIBLE
- Name: Elena Vance | Age: 34 | Role: Harbor Inspector | Appearance: Sharp jawline, dark bun, rain-slick hair | Clothing: Charcoal wool trench coat | Personality: Analytical, guarded | Backstory: Former naval cartographer | Arc Goal: Expose Pier Nine tampering | Relationships: Distrusts Julian at first | Possessions: Brass compass, leather notebook
- Name: Julian Reed | Age: 39 | Role: Former Radio Operator | Appearance: Weathered coat, silver-streaked beard | Clothing: Olive canvas jacket | Personality: Haunted, resourceful | Backstory: Dismissed after reporting phantom signals | Arc Goal: Clear his crew's name | Relationships: Reluctant ally to Elena | Possessions: Magnetic reel tape

8. ENVIRONMENT & LOCATION BIBLE
- Name: Pier Nine Lighthouse | Region/Era: 1974 Port Harbor | Atmosphere: Salty mist and rhythmic foghorn echoes | Visual Details: Cracked stone spiral stairs, copper lantern room, wet brass railings | Lighting: Rotating warm amber beacon slicing blue fog | Significance: Holds the hidden transmitter

9. PROPS & IMPORTANT OBJECTS
- Name: Deviated Brass Compass | Description: Heavy mariner compass frozen five degrees off north | Owner: Elena Vance | Location: Trench coat right pocket | Narrative Role: Detects magnetic distortion

10. ANIMATION TYPE
Watercolor Gouache Hybrid 2D

11. ART STYLE
Watercolor

12. ANIMATION STYLE
Fluid Hand-Painted Cinema

13. VISUAL REFINEMENT
Lighting: Moody Chiaroscuro
Color Palette: Desaturated Coastal Teal & Amber
Texture: Film Grain
Line Art: Fine Ink Sketch
Rendering: Soft Volumetric Haze

14. CHARACTER VISUAL DIRECTION
Keep Elena's charcoal trench coat wet from rain throughout Pier Nine scenes; brass compass stays in her right pocket until inspection.

15. ENVIRONMENT VISUAL DIRECTION
Layered coastal mist, wet reflective cobblestones, tarnished copper fixtures.

16. ACTION & MOTION CONTINUITY
Slow deliberate camera push-ins matching footsteps on wet stone; preserve lantern rotation cadence across cuts.

17. STORY CONTINUITY NOTES
1974 technology only; no modern digital screens or LEDs.

18. CUSTOM STYLE INSTRUCTIONS
Use 35mm anamorphic framing with rain streaks along amber Fresnel beam edges.

19. COMPOSER AUDIO CUES
Solo cello ostinato blended with distant harbor foghorns.
${CHATGPT_EXPORT_END_MARKER}`;


test('ChatGPT import suite retains a test-only Gemini HTTP transport fixture', async () => {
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

test('Versioned ChatGPT Assistant v1.0.1 Burmese Part 1 & Part 2 prompts include exact 7 Animation Types without AI auto-selection', () => {
  assert.equal(CHATGPT_PROMPT_VERSION, '1.0.1');
  assert.equal(CHATGPT_CONFIGURATION_VERSION, 1);
  assert.equal(CHATGPT_EXPORT_SECTION_NAMES.length, 18);
  assert.equal(CHATGPT_ANIMATION_TYPE_OPTIONS.length, 7);

  assert.ok(CHATGPT_PART_1_PROMPT.includes('CINEMATIC AI STUDIO — PART 1: ဇာတ်လမ်းဖန်တီးခြင်း Prompt (v1.0.1)'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('CHATGPT ASSISTANT MODE သီးသန့်'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၁။ 2D Animation — နှစ်ဖက်မြင် ကာတွန်းလှုပ်ရှားမှု'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၂။ 3D Animation — သုံးဖက်မြင် ကာတွန်းလှုပ်ရှားမှု'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၃။ Anime — ဂျပန်အန်နီမေးပုံစံ'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၄။ Realistic Anime — လက်တွေ့ဆန်သော Anime ပုံစံ'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၅။ Cartoon — ကာတွန်းပုံစံ'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၆။ Realistic CGI — လက်တွေ့ဆန်သော ကွန်ပျူတာဖန်တီးရုပ်ပုံပုံစံ'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('၇။ Chinese Donghua — တရုတ်အန်နီမေးပုံစံ'));
  assert.ok(CHATGPT_PART_1_PROMPT.includes('AI က ကိုယ်တိုင် အလိုအလျောက် ရွေးချယ်ခြင်း သို့မဟုတ် ကျွန်ုပ်ရွေးထားသည့် Type ကို အစားထိုးခြင်း မပြုရပါ'));

  const selectedPart1 = buildChatGptPart1Prompt('2D Animation');
  assert.ok(selectedPart1.includes('Selected Animation Type: 2D Animation — နှစ်ဖက်မြင် ကာတွန်းလှုပ်ရှားမှု'));

  const selectedPart2 = buildChatGptPart2Prompt('2D Animation');
  assert.ok(selectedPart2.includes('LOCKED ANIMATION TYPE RULE (USER CHOICE)'));
  assert.ok(selectedPart2.includes('10. ANIMATION TYPE\n2D Animation'));

  assert.ok(CHATGPT_PART_2_PROMPT.includes(CHATGPT_EXPORT_START_MARKER));
  assert.ok(CHATGPT_PART_2_PROMPT.includes(CHATGPT_EXPORT_END_MARKER));
  for (const sec of CHATGPT_EXPORT_SECTION_NAMES) {
    assert.ok(CHATGPT_PART_2_PROMPT.includes(sec), `Missing section ${sec} in Part 2 prompt`);
  }
  assert.equal(
    SAME_CONVERSATION_GUIDANCE,
    'Use Part 1 and Part 2 in the same ChatGPT conversation to preserve your story context.'
  );
  assert.equal(CHATGPT_WEB_URL, 'https://chatgpt.com/');
  assert.ok(CHATGPT_ANDROID_INTENT_URL.includes('com.openai.chatgpt'));
});

test('buildChatGptLaunchPlan selects Android intent/bridge on Android and web fallback elsewhere', () => {
  const bridgePlan = buildChatGptLaunchPlan({
    userAgent: 'Mozilla/5.0 (Linux; Android 14)',
    hasAndroidBridge: true,
  });
  assert.equal(bridgePlan.platform, 'android_webview_bridge');
  assert.equal(bridgePlan.canVerifyNativeAppLaunch, true);
  assert.equal(bridgePlan.fallbackUrl, 'https://chatgpt.com/');

  const androidWebPlan = buildChatGptLaunchPlan({
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
    hasAndroidBridge: false,
  });
  assert.equal(androidWebPlan.platform, 'android_browser');
  assert.equal(androidWebPlan.primaryUrl, CHATGPT_ANDROID_INTENT_URL);
  assert.equal(androidWebPlan.fallbackUrl, CHATGPT_WEB_URL);
  assert.equal(androidWebPlan.canVerifyNativeAppLaunch, false);

  const desktopPlan = buildChatGptLaunchPlan({
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0.0.0',
    hasAndroidBridge: false,
  });
  assert.equal(desktopPlan.platform, 'desktop_or_other_browser');
  assert.equal(desktopPlan.primaryUrl, CHATGPT_WEB_URL);
});

test('Scenario A Burmese structured .txt parses story, characters, locations, props cleanly with AUTO visual styles', () => {
  const parser = getDocumentParserForFile('golden_watch.txt');
  const record = parser.parse({
    filename: 'golden_watch.txt',
    rawText: SCENARIO_A_BURMESE_TXT,
  });

  assert.equal(record.source_type, 'chatgpt_txt');
  assert.equal(record.parse_confidence, 'high');
  assert.equal(record.has_export_markers, true);
  assert.equal(record.confirmation_status, 'pending_review');
  assert.equal(record.parsed_data.export_scenario, 'story_only');
  assert.equal(record.parsed_data.detected_language, 'Burmese (Myanmar)');
  assert.equal(record.parsed_data.title, 'ရွှေတိဂုံခြေရင်းက နာရီဟောင်း');
  assert.ok(record.original_story_immutable.includes('၁၉၈၈ ခုနှစ် မိုးသည်းသော ညသန်းခေါင်ယံ'));
  assert.equal(record.parsed_data.chapters.length, 3);
  assert.equal(record.parsed_data.characters.length, 2);
  assert.equal(record.parsed_data.characters[0].name, 'ကိုမင်းထက်');
  assert.equal(record.parsed_data.environments_locations.length, 2);
  assert.equal(record.parsed_data.props.length, 2);

  // AUTO visual style mappings (field_sources marked AUTO, refinements set to Auto, medium defaults to studio Auto default)
  assert.equal(record.imported_visual_style.visualRefinement.lighting, 'Auto');
  assert.equal(record.imported_visual_style.visualRefinement.colorPalette, 'Auto');
  assert.equal(record.imported_visual_style.animationType, 'Auto');
  assert.equal(record.field_sources['visualStyle.animationType'], 'AUTO');
  assert.equal(record.field_sources['visualStyle.artStyle'], 'AUTO');
  assert.equal(record.field_sources['visualStyle.animationStyle'], 'AUTO');
  assert.equal(record.field_sources['visualStyle.lighting'], 'AUTO');
  assert.equal(record.field_sources.title, 'IMPORTED');
  assert.equal(record.field_sources.original_story, 'IMPORTED');
});

test('Scenario B English structured .txt maps known & custom visual styles and preserves extra unrecognized sections', () => {
  const record = parseChatGptTxtExport({
    filename: 'glass_harbor.txt',
    rawText: SCENARIO_B_ENGLISH_CUSTOM_TXT,
  });

  assert.equal(record.parse_confidence, 'high');
  assert.equal(record.parsed_data.export_scenario, 'story_with_style');
  assert.equal(record.parsed_data.detected_language, 'English');
  assert.equal(record.parsed_data.title, 'Glass Harbor Nocturne');

  // Art Style matches known option "Watercolor"; Custom Animation Type & Style are preserved in customStyleValues!
  assert.equal(record.imported_visual_style.artStyle, 'Watercolor');
  assert.equal(record.imported_visual_style.animationType, 'Custom Description');
  assert.equal(
    record.imported_visual_style.customStyleValues.animationType,
    'Watercolor Gouache Hybrid 2D'
  );
  assert.equal(record.imported_visual_style.animationStyle, 'Custom Animation Style');
  assert.equal(
    record.imported_visual_style.customStyleValues.animationStyle,
    'Fluid Hand-Painted Cinema'
  );
  assert.equal(record.imported_visual_style.visualRefinement.texture, 'Film Grain');
  assert.equal(record.imported_visual_style.visualRefinement.lighting, 'Custom');
  assert.equal(record.imported_visual_style.customStyleValues.lighting, 'Moody Chiaroscuro');
  assert.equal(record.field_sources['visualStyle.artStyle'], 'IMPORTED');
  assert.equal(record.field_sources['visualStyle.animationType'], 'IMPORTED');
  assert.equal(record.field_sources.custom_style_instructions, 'IMPORTED');

  // Unrecognized extra section safely preserved
  assert.equal(record.parsed_data.unrecognized_sections.length, 1);
  assert.match(record.parsed_data.unrecognized_sections[0].heading, /COMPOSER AUDIO CUES/i);
  assert.match(record.parsed_data.unrecognized_sections[0].content, /cello ostinato/i);
});

test('Mixed Burmese & English detection and unstructured plain-text .txt fallback work safely', () => {
  const mixedText = `ရန်ကုန်မိုးည
In 1995 Yangon, Detective Kyaw Zin walked across Sule Pagoda Road while rain poured over every copper tea kettle along the colonnade. He held the sealed envelope tightly inside his jacket pocket and listened for footsteps along the wet alleyways near the harbor piers.

ကိုကျော်ဇင်သည် စာအိတ်ကို ဖွင့်ကြည့်လိုက်သည်။
`;
  assert.equal(detectLanguageFromText(mixedText), 'Mixed Burmese & English');

  const record = parseChatGptTxtExport({
    filename: 'plain_story.txt',
    rawText: mixedText,
  });

  assert.equal(record.source_type, 'unstructured_txt');
  assert.equal(record.parse_confidence, 'low');
  assert.equal(record.has_export_markers, false);
  assert.equal(record.parsed_data.export_scenario, 'unstructured');
  assert.equal(record.original_text, mixedText);
  assert.ok(record.original_story_immutable.includes('ကိုကျော်ဇင်သည် စာအိတ်ကို ဖွင့်ကြည့်လိုက်သည်။'));
  assert.equal(record.field_sources.title, 'AUTO_DETECTED');
  assert.equal(record.field_sources.original_story, 'IMPORTED');
  assert.equal(record.field_sources['visualStyle.animationType'], 'AUTO');
  assert.ok(record.warnings.length > 0);
});

test('Import validation rejects non-.txt, empty files, oversized files, and binary payloads', () => {
  assert.equal(validateImportFileMeta({ filename: 'story.pdf', fileSizeBytes: 500 }).valid, false);
  assert.equal(validateImportFileMeta({ filename: 'empty.txt', fileSizeBytes: 0 }).valid, false);
  assert.equal(
    validateImportFileMeta({ filename: 'huge.txt', fileSizeBytes: MAX_IMPORT_FILE_BYTES + 1 }).valid,
    false
  );
  assert.equal(validateImportTextContent('').valid, false);
  assert.equal(validateImportTextContent('   \n\t  ').valid, false);
  assert.equal(validateImportTextContent('too short').valid, false);
  assert.equal(
    validateImportTextContent('Valid header\u0000\u0001\u0002 binary bytes inside text file').valid,
    false
  );
  assert.throws(() => getDocumentParserForFile('story.docx'), /Unsupported file format/);
});

test('Edit keeps original imported text immutable, Confirm persists without starting Process 01, and projects stay isolated', () => {
  const baseProject = createEmptyProject('PROJ_CHATGPT_1', 'Untitled');
  const otherProject = createEmptyProject('PROJ_OTHER_2', 'Second Project');

  const draft = parseChatGptTxtExport({
    filename: 'scenario_b.txt',
    rawText: SCENARIO_B_ENGLISH_CUSTOM_TXT,
  });

  const edited = updateDraftImportMetadata(draft, {
    title: 'Glass Harbor Nocturne — Director Cut',
    genre: 'Neo-Noir, Maritime Mystery',
  });

  assert.equal(edited.edited_metadata.title, 'Glass Harbor Nocturne — Director Cut');
  assert.equal(edited.field_sources.title, 'MANUAL');
  assert.equal(edited.field_sources.genre, 'MANUAL');
  // Immutable source text MUST NEVER change on edit
  assert.equal(edited.original_text, SCENARIO_B_ENGLISH_CUSTOM_TXT);
  assert.equal(edited.original_story_immutable, draft.original_story_immutable);

  const confirmedProject = applyConfirmedChatGptImportToProject(
    baseProject,
    edited,
    edited.imported_visual_style
  );

  assert.equal(confirmedProject.story_creation_mode, 'chatgpt_assistant');
  assert.equal(confirmedProject.chatgpt_import?.confirmation_status, 'confirmed');
  assert.equal(confirmedProject.project.title, 'Glass Harbor Nocturne — Director Cut');
  assert.equal(confirmedProject.visualStyleConfig?.artStyle, 'Watercolor');
  assert.equal(
    confirmedProject.visualStyleConfig?.customStyleValues.animationType,
    'Watercolor Gouache Hybrid 2D'
  );
  // Confirm MUST NOT auto-start Process 01 or generate chapters/scenes prematurely
  assert.equal(getProcessExecutionState(confirmedProject, 'process_01').status, 'IDLE');
  assert.equal(confirmedProject.chapters.length, 0);
  assert.equal(confirmedProject.scenes.length, 0);

  // Serialization / hydration roundtrip preserves import and leaves unrelated projects clean
  const rehydrated = normalizeProject(JSON.parse(JSON.stringify(confirmedProject)));
  assert.equal(rehydrated.story_creation_mode, 'chatgpt_assistant');
  assert.equal(
    rehydrated.chatgpt_import?.original_story_immutable,
    draft.original_story_immutable
  );
  assert.equal(otherProject.chatgpt_import, null);
  assert.equal(otherProject.story_creation_mode, undefined);
});

test('Confirmed ChatGPT import drives Process 01 cleanly to AWAITING_USER_APPROVAL, preserves Characters/Locations/Props, and unlocks Process 02 after Human Approval', async () => {
  const baseProject = createEmptyProject('PROJ_CHATGPT_FLOW', 'Untitled');
  const draft = parseChatGptTxtExport({
    filename: 'burmese_mystery.txt',
    rawText: SCENARIO_A_BURMESE_TXT,
  });
  const confirmedProject = applyConfirmedChatGptImportToProject(
    baseProject,
    draft,
    draft.imported_visual_style
  );

  // Run Process 01 in ChatGPT Assistant Mode (Blueprint -> Approve -> Chapters 1..N)
  const p1Res = await runV5BlueprintAndChaptersSequentially(confirmedProject, {
    inputMode: 'chatgpt_assistant',
    chatgptImport: confirmedProject.chatgpt_import,
    visualStyleConfig: confirmedProject.visualStyleConfig,
    stepDelayMs: 0,
    });

  assert.equal(p1Res.completed, false);
  assert.equal(p1Res.awaitingUserApproval, true);
  assert.equal(getProcessExecutionState(p1Res.project, 'process_01').status, 'AWAITING_USER_APPROVAL');
  assert.equal(getProcessExecutionState(p1Res.project, 'process_02').status, 'IDLE');
  assert.equal(p1Res.project.complete_novel_review.approval_status, 'pending_user_approval');
  assert.equal(p1Res.project.chapters.length, 3);

  // Imported original story prose, characters, locations, and props flowed into Process 01!
  const allNovelText = p1Res.project.chapters
    .flatMap((c) => c.parts.map((p) => p.novel_text))
    .join('\n');
  assert.ok(allNovelText.includes('၁၉၈၈ ခုနှစ် မိုးသည်းသော ညသန်းခေါင်ယံ'));
  assert.ok(
    p1Res.project.characters.some((ch) => ch.character_name === 'ကိုမင်းထက်'),
    'Expected imported character ကိုမင်းထက် in Story Bible characters'
  );
  assert.ok(
    p1Res.project.world.locations.some((loc) => loc.name.includes('နာရီပြင်ဆိုင်')),
    'Expected imported location in World Bible'
  );
  assert.ok(
    p1Res.project.world.important_objects.some((pr) => pr.name.includes('ကြေးနီ')),
    'Expected imported prop in World important_objects'
  );

  // Explicit Human Approval unlocks Process 02
  const approved = approveCompleteNovelTransaction(
    p1Res.project,
    'Approved ChatGPT imported Burmese novel for Cinematic Production.'
  );
  assert.equal(getProcessExecutionState(approved, 'process_01').status, 'COMPLETED');
  assert.ok(approved.process_architecture?.process_02_source_snapshot);

  const p2Res = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    });
  assert.equal(p2Res.completed, true);
  assert.equal(getProcessExecutionState(p2Res.project, 'process_02').status, 'COMPLETED');
  assert.ok(p2Res.project.scenes.length > 0);
  assert.ok(p2Res.project.shots.length > 0);
});

test('Confirming ChatGPT story_with_style import preserves active Configure Style selection and original_story_immutable', () => {
  const userConfiguredStyle = normalizeVisualStyleConfig({
    animationStyle: 'Dynamic Anime Cel',
    artStyle: 'Lantern Rain Anime Painting',
    customInstructions: 'Keep warm lantern rain atmosphere in every scene',
  });
  const baseProject = normalizeProject({
    ...createEmptyProject('PROJ_PRESERVE_STYLE', 'My Style Project'),
    visualStyleConfig: userConfiguredStyle,
  });

  const importedDraft = parseChatGptTxtExport({
    filename: 'story_with_style.txt',
    rawText: SCENARIO_B_ENGLISH_CUSTOM_TXT,
  });
  assert.equal(importedDraft.parsed_data.export_scenario, 'story_with_style');
  assert.equal(importedDraft.imported_visual_style.artStyle, 'Watercolor');

  // StoryInputPanel passes user's preserved active Configure Style rather than imported_visual_style
  const confirmed = applyConfirmedChatGptImportToProject(
    baseProject,
    importedDraft,
    baseProject.visualStyleConfig
  );

  assert.equal(confirmed.visualStyleConfig?.animationStyle, 'Dynamic Anime Cel');
  assert.equal(confirmed.visualStyleConfig?.artStyle, 'Lantern Rain Anime Painting');
  assert.equal(
    confirmed.visualStyleConfig?.customInstructions,
    'Keep warm lantern rain atmosphere in every scene'
  );
  assert.equal(
    confirmed.chatgpt_import?.original_story_immutable,
    importedDraft.original_story_immutable
  );
  assert.ok(
    confirmed.story_input.raw_idea.includes('Harbor inspector Elena Vance stood beneath the copper beacon')
  );
});

test('All 7 ChatGPT Assistant Animation Types bind existing reference assets and never get overwritten by AUTO imports across Process 01, Process 02 & Exports', async () => {
  for (const opt of CHATGPT_ANIMATION_TYPE_OPTIONS) {
    const binding = buildBuiltinAnimationReferenceBinding(opt.id);
    assert.ok(binding?.imageUrl, `Expected existing visual reference asset for ${opt.id}`);
    assert.equal(binding?.animationTypeId, opt.id);
  }

  // Case 1: User selects "2D Animation" in Studio metadata, then imports an AUTO .txt
  const emptyProj = createEmptyProject('PROJ_2D_LOCK', 'Untitled');
  assert.equal(emptyProj.chatgpt_assistant_animation_type, null, 'New project must NOT auto-select an Animation Type');

  emptyProj.chatgpt_assistant_animation_type = '2D Animation';
  const style2D = normalizeVisualStyleConfig({
    animationType: '2D Animation',
    activeAnimationReference: buildBuiltinAnimationReferenceBinding('2D Animation'),
  });
  emptyProj.visualStyleConfig = style2D;

  // User switches before confirming to "Chinese Donghua", then back to "2D Animation"
  emptyProj.chatgpt_assistant_animation_type = 'Chinese Donghua';
  emptyProj.chatgpt_assistant_animation_type = '2D Animation';

  const autoTxtDraft = parseChatGptTxtExport({
    filename: 'story_auto_anim.txt',
    rawText: SCENARIO_A_BURMESE_TXT,
  });
  assert.equal(autoTxtDraft.selected_animation_type, null, 'AUTO .txt must not invent a ChatGPT Animation Type');

  const confirmed2D = applyConfirmedChatGptImportToProject(emptyProj, autoTxtDraft, style2D);
  assert.equal(confirmed2D.chatgpt_assistant_animation_type, '2D Animation');
  assert.equal(confirmed2D.chatgpt_import?.selected_animation_type, '2D Animation');
  assert.equal(confirmed2D.visualStyleConfig?.animationType, '2D Animation');
  assert.equal(confirmed2D.visualStyleConfig?.activeAnimationReference?.animationTypeId, '2D Animation');

  // Run Process 01 -> Approve -> Process 02 -> Check Shot Prompts + Exports preserve "2D Animation"
  const p1Res = await runV5BlueprintAndChaptersSequentially(confirmed2D, {
    inputMode: 'chatgpt_assistant',
    chatgptImport: confirmed2D.chatgpt_import,
    visualStyleConfig: confirmed2D.visualStyleConfig,
    stepDelayMs: 0,
    });
  assert.equal(p1Res.project.chatgpt_assistant_animation_type, '2D Animation');
  assert.equal(p1Res.project.visualStyleConfig?.animationType, '2D Animation');

  const approved = approveCompleteNovelTransaction(
    p1Res.project,
    'Approved Burmese novel with locked 2D Animation medium.'
  );
  assert.equal(approved.chatgpt_assistant_animation_type, '2D Animation');
  assert.equal(approved.process_architecture?.process_02_source_snapshot?.visualStyleConfig?.animationType, '2D Animation');

  const p2Res = await runCinematicProductionPipeline(approved, {
    chapterId: 'CH_001',
    stepDelayMs: 0,
    });
  assert.equal(p2Res.project.chatgpt_assistant_animation_type, '2D Animation');
  assert.equal(p2Res.project.visualStyleConfig?.animationType, '2D Animation');
  assert.ok(p2Res.project.shots.length > 0);
  const firstShot = p2Res.project.shots[0];
  assert.ok(
    firstShot.first_frame_prompt.includes('2D Animation') ||
      firstShot.first_frame_prompt.toLowerCase().includes('2d'),
    `Expected First Frame prompt to carry 2D Animation visual medium, got: ${firstShot.first_frame_prompt}`
  );
  assert.ok(
    firstShot.last_frame_prompt.includes('2D Animation') ||
      firstShot.last_frame_prompt.toLowerCase().includes('2d'),
    'Expected Last Frame prompt to carry 2D Animation visual medium'
  );
  assert.ok(
    firstShot.motion_prompt.toLowerCase().includes('2d'),
    'Expected Motion prompt to carry 2D Animation visual medium'
  );

  const flowExport = buildFlowAllShotsExport(p2Res.project, 'json');
  const flowJson = JSON.parse(flowExport.content);
  assert.equal(flowJson.animation_type, '2D Animation');
  assert.equal(flowJson.visual_style.animationType, '2D Animation');

  const novelExport = buildNovelExport(p2Res.project, 'json');
  const novelJson = JSON.parse(novelExport.content);
  assert.equal(novelJson.animation_type, '2D Animation');
  assert.equal(novelJson.visual_style.animationType, '2D Animation');
});
