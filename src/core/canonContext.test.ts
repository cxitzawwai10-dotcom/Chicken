import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveApprovedCanonContext,
  resolveChapterWriterContext,
  resolveScreenplaySceneContext,
  resolveShotProductionContext,
  stampSceneCanonProvenance,
  stampSceneCanonicalCharacterIds,
  stampShotCanonProvenance,
  stampShotCharacterIdentityLock,
  tryResolveApprovedCanonContext,
} from './canonContext';
import {
  applyStoryBlueprintDraftToProject,
  buildStoryBlueprintDraft,
} from './storyBlueprintDraft';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from './novelOutlineEngine';
import { createEmptyProject } from './studioEngine';
import type { SceneRecord, ShotRecord } from './types';

function createApprovedBlueprintProject() {
  const project = createEmptyProject('PROJECT_CANON_01', 'ရန်ကုန်မိုးည');
  project.story_input.title = 'ရန်ကုန်မိုးည';
  project.story_input.genre = 'Mystery, Drama';
  project.story_input.raw_idea = '၁၉၉၈ ရန်ကုန်မြို့တွင် ပျောက်ဆုံးနေသော ဖလင်လိပ်ကို ရှာဖွေခြင်း';
  project.story_input.central_conflict = 'သမိုင်းအမှန်တရားကို ကာကွယ်ခြင်း';
  project.story_input.planned_ending = 'ဖလင်လိပ်၏ အမှန်တရား ပေါ်ပေါက်ခြင်း';
  project.story_input.main_characters = 'ကိုသက်နိုင်, မေသူဇာ';
  project.story_input.setting_and_era = '၁၉၉၈ ရန်ကုန်';
  project.story_input.target_chapters = 2;
  project.writing_preferences = {
    story_source: 'Basic Idea',
    genres: ['Mystery', 'Drama'],
    story_tone: 'Dark & Mysterious',
    plot_structure: 'Mystery-Based',
    conflicts: ['Truth vs Secrecy'],
    themes: ['Justice'],
    writing_style: 'Balanced Cinematic Novel',
    narrative_perspective: 'Third Person Limited',
    novel_length: 'Short Novel',
    timeline_era: '1998 Yangon',
    chronology_notes: 'Three rainy nights',
    ending_style: 'Unexpected Twist',
    audience_rating: 'Teen',
    custom_content_boundaries: '',
    continuity_rules: [],
    special_instructions: 'Maintain rain & lantern motifs',
  };

  const outlineDraft = buildInitialNovelOutlineDraft(project);
  const outlined = applyNovelOutlineDraftToProject(project, outlineDraft, { approve: false });
  const bpDraft = buildStoryBlueprintDraft(outlined);
  bpDraft.characters[0].appearance = 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ';
  bpDraft.characters[0].clothing = 'မီးခိုးရောင် မိုးကာအင်္ကျီ';
  bpDraft.characters[0].visual_identity_notes = 'Film noir shadow lighting';
  return applyStoryBlueprintDraftToProject(outlined, bpDraft, { approve: true });
}

test('resolveApprovedCanonContext fails closed when blueprint is missing, unapproved, tampered, or migration_review_required', () => {
  const empty = createEmptyProject('PROJECT_EMPTY', 'Empty');
  assert.throws(() => resolveApprovedCanonContext(empty), /not been created/);
  assert.equal(tryResolveApprovedCanonContext(empty), null);

  const approved = createApprovedBlueprintProject();
  const canon = resolveApprovedCanonContext(approved);
  assert.equal(canon.main_story_info.title, 'ရန်ကုန်မိုးည');
  assert.equal(canon.provenance.blueprint_version_number, 1);
  assert.ok(canon.provenance.blueprint_version_id.startsWith('BVER_'));
  assert.ok(canon.provenance.blueprint_content_hash.length > 0);

  // migration_review_required fails closed
  const migrated = structuredClone(approved);
  migrated.story_blueprint!.migration_review_required = true;
  assert.throws(() => resolveApprovedCanonContext(migrated), /requires user review/);

  // Tampered hash fails closed
  const tampered = structuredClone(approved);
  tampered.story_blueprint!.approved_content_hash = 'tampered_hash_value';
  assert.throws(() => resolveApprovedCanonContext(tampered));
});

test('resolveApprovedCanonContext ignores unapproved working draft edits on story_blueprint', () => {
  const approved = createApprovedBlueprintProject();
  const workingDraft = buildStoryBlueprintDraft(approved);
  workingDraft.title = 'UNAPPROVED DRAFT TITLE';
  workingDraft.characters[0].clothing = 'UNAPPROVED RED COAT';
  const withDraft = applyStoryBlueprintDraftToProject(approved, workingDraft, { approve: false });

  // Top-level draft fields reflect unapproved draft, while approved canon remains protected
  assert.equal(withDraft.story_blueprint?.main_story_info.title, 'UNAPPROVED DRAFT TITLE');
  const canon = resolveApprovedCanonContext(withDraft);
  assert.equal(canon.main_story_info.title, 'ရန်ကုန်မိုးည');
  assert.equal(canon.character_architecture[0].clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');
});

test('Direct Video screenplay context carries only the nearest earlier approved chapter summary and ending', () => {
  const project = createApprovedBlueprintProject();
  project.production_mode = 'direct_video';
  project.chapters[0].chapter_number = 2;
  project.chapters[0].approval_status = 'approved';
  project.chapters[0].chapter_lifecycle_status = 'APPROVED';
  project.story_memory.approved_chapter_summaries = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Previous Chapter',
      summary: 'The film reel is discovered beneath the old theatre.',
      chapter_ending: 'The protagonist hears footsteps behind the locked door.',
    },
    {
      chapter_id: 'CH_000',
      chapter_number: 0,
      title: 'Older Chapter',
      summary: 'An older event.',
      chapter_ending: 'An older ending.',
    },
    {
      chapter_id: 'CH_003',
      chapter_number: 3,
      title: 'Future Chapter',
      summary: 'Future event must not leak backward.',
      chapter_ending: 'Future ending.',
    },
  ];

  const context = resolveScreenplaySceneContext(project, 'CH_001');
  assert.deepEqual(context.direct_video_context?.previous_approved_chapter, {
    chapter_number: 1,
    title: 'Previous Chapter',
    summary: 'The film reel is discovered beneath the old theatre.',
    chapter_ending: 'The protagonist hears footsteps behind the locked door.',
  });
});

test('Direct Video screenplay context omits previous chapter context when no earlier approved summary exists', () => {
  const project = createApprovedBlueprintProject();
  project.production_mode = 'direct_video';
  project.chapters[0].chapter_number = 1;
  project.chapters[0].approval_status = 'approved';
  project.chapters[0].chapter_lifecycle_status = 'APPROVED';
  project.story_memory.approved_chapter_summaries = [
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'Future Chapter',
      summary: 'Future event.',
      chapter_ending: 'Future ending.',
    },
  ];

  const context = resolveScreenplaySceneContext(project, 'CH_001');
  assert.equal(context.direct_video_context?.previous_approved_chapter, null);
});

test('resolveChapterWriterContext, resolveScreenplaySceneContext, and resolveShotProductionContext read verified canon and stamp provenance', () => {
  const approved = createApprovedBlueprintProject();
  const writerCtx = resolveChapterWriterContext(approved, 'CH_001');
  assert.equal(writerCtx.provenance.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  assert.equal(writerCtx.relevant_characters[0].appearance, 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ');
  assert.equal(writerCtx.relevant_characters[0].clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');
  assert.equal(writerCtx.relevant_characters[0].visual_identity_notes, 'Film noir shadow lighting');
  assert.deepEqual(writerCtx.writing_preferences.genres, ['Mystery', 'Drama']);

  // Approve chapter 1 so screenplay/shot contexts can resolve
  approved.chapters[0].approval_status = 'approved';
  approved.chapters[0].chapter_lifecycle_status = 'APPROVED';

  const sceneCtx = resolveScreenplaySceneContext(approved, 'CH_001');
  assert.equal(sceneCtx.provenance?.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  assert.equal(sceneCtx.characters[0].clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');

  const baseScene: SceneRecord = {
    scene_id: 'SCN_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: 'CH_001_PART_001',
    scene_title: 'Opening Rain Street',
    location: 'Yangon',
    interior_or_exterior: 'EXT',    day_or_night: 'NIGHT',
    characters: ['ကိုသက်နိုင်'],
    action: 'Walks under lantern',
    dialogue: [],
    emotional_tone: 'Tense',
    scene_description: 'Wet cobblestone street lit by amber lantern',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const stampedScene = stampSceneCanonProvenance(baseScene, sceneCtx.provenance);
  assert.equal(stampedScene.source_blueprint_version, 1);
  assert.equal(
    stampedScene.source_blueprint_version_id,
    approved.story_blueprint?.approved_version_id
  );
  assert.equal(stampedScene.stale_against_blueprint, false);

  const shotCtx = resolveShotProductionContext(approved, stampedScene);
  assert.equal(shotCtx.provenance?.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  assert.equal(shotCtx.characters[0].appearance, 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ');

  const baseShot: ShotRecord = {
    shot_id: 'SHOT_001',
    scene_id: 'SCN_001',
    shot_number: 1,
    shot_duration: '5s',
    shot_type: 'Wide Shot',
    camera_angle: 'Eye Level',
    camera_movement: 'Slow Push',
    lens: '35mm',
    composition: 'Rule of thirds',
    character_position: 'Center frame',
    character_action: 'Steps out into rain',
    facial_expression: 'Focused',
    environment: 'Yangon alley',
    lighting: 'Amber streetlight',
    color_palette: 'Deep navy and warm gold',
    first_frame_prompt: 'First frame',
    last_frame_prompt: 'Last frame',
    motion_prompt: 'Motion',
    dialogue: '',
    voice_direction: 'Whispered',
    sound_effects: 'Rain',
    ambient_sound: 'Distant thunder',
    background_music: 'Slow cello',
    negative_prompt: 'blurry, distorted',
    continuity_notes: 'Dry collar',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const stampedShot = stampShotCanonProvenance(baseShot, shotCtx.provenance);
  assert.equal(stampedShot.source_blueprint_version, 1);
  assert.equal(
    stampedShot.source_blueprint_version_id,
    approved.story_blueprint?.approved_version_id
  );
  assert.equal(stampedShot.stale_against_blueprint, false);
});


test('shot production context resolves the true Chapter → Scene → Shot predecessor and carries its end-state forward', () => {
  const project = createApprovedBlueprintProject();
  const canonical = resolveApprovedCanonContext(project).character_architecture[0];
  const makeScene = (scene_id: string, source_chapter_id: string, scene_number: number): SceneRecord => ({
    scene_id,
    scene_number,
    source_chapter_id,
    source_part_id: null,
    scene_title: scene_id,
    location: 'Yangon',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: [canonical.name],
    character_ids: [canonical.character_id],
    action: 'Continue the established action.',
    dialogue: [],
    emotional_tone: 'Tense',
    scene_description: 'Rainy Yangon street.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });
  const earlierScene = makeScene('SCN_CH1_02', 'CH_001', 2);
  const targetScene = makeScene('SCN_CH2_01', 'CH_002', 1);
  const laterScene = makeScene('SCN_CH2_02', 'CH_002', 2);
  project.scenes = [earlierScene, targetScene, laterScene];

  const makeShot = (
    shot_id: string,
    scene_id: string,
    shot_number: number,
    last_frame_prompt: string
  ): ShotRecord => ({
    shot_id,
    scene_id,
    shot_number,
    shot_duration: '5s',
    shot_type: 'Medium Shot',
    camera_angle: 'Eye Level',
    camera_movement: 'Static',
    lens: '35mm',
    composition: 'Rule of thirds',
    character_position: 'Center frame, facing the doorway',
    character_action: 'Keeps one hand on the film canister',
    facial_expression: 'Focused',
    environment: 'Rainy Yangon archive',
    lighting: 'Warm lantern light from screen-left',
    color_palette: 'Deep navy and amber',
    first_frame_prompt: 'Opening frame in the archive.',
    last_frame_prompt,
    motion_prompt: 'The character slowly turns.',
    dialogue: '',
    voice_direction: 'Quiet',
    sound_effects: 'Rain',
    ambient_sound: 'Distant thunder',
    background_music: 'Low cello',
    negative_prompt: 'No modern objects',
    continuity_notes: `Handoff note for ${shot_id}`,
    character_ids: [canonical.character_id],
    approval_status: 'approved',
    updated_at: '2026-01-01T00:00:00Z',
  });

  const chapterOneShotOne = makeShot('SHOT_CH1_02_01', earlierScene.scene_id, 1, 'Earlier scene first ending.');
  const truePrevious = makeShot('SHOT_CH1_02_02', earlierScene.scene_id, 2, 'The character ends with the canister held in the left hand.');
  const futureShot = makeShot('SHOT_CH2_02_01', laterScene.scene_id, 1, 'A later chapter/scene end frame.');
  const unapprovedLaterShot = {
    ...makeShot('SHOT_CH1_02_99', earlierScene.scene_id, 99, 'Unapproved draft must not become canon.'),
    approval_status: 'pending_user_approval' as const,
  };

  project.story_memory.timeline.push({
    event_id: 'EVENT_CH1_CONFIRMED',
    event_description: 'The film canister was taken from the archive table.',
    story_time: 'Night 1',
    location_id: null,
    involved_characters: [canonical.character_id],
    chapter_id: 'CH_001',
    part_id: null,
    event_status: 'confirmed',
  });
  project.story_memory.timeline_memory = [{
    timeline_id: 'TIMELINE_CH1',
    chapter_id: 'CH_001',
    chapter_number: 1,
    day_time_marker: 'Night 1',
    elapsed_duration: 'One evening',
    event_summary: 'The canister was recovered.',
    recorded_at: '2026-01-01T00:00:00Z',
  }];
  project.cinematic_intelligence = {
    schema_version: '1.0',
    generated_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    environments: [{
      environment_id: 'ENV_TARGET',
      location_id: null,
      scene_id: targetScene.scene_id,
      name: 'Yangon',
      room_layout: 'Archive interior',
      furniture: ['Wooden table'],
      background_objects: ['Shelves'],
      lighting_conditions: 'Warm lantern light',
      environmental_details: 'Rain outside',
      must_remain_present_objects: ['Film canister'],
      door_states: { main_door: 'closed' },
    }],
    initial_character_states: [],
    props: [{
      prop_id: 'PROP_CANISTER',
      name: 'Film canister',
      appearance: 'Dented brass canister',
      initial_location: 'Archive table',
      current_location: 'Character left hand',
      environment_id: 'ENV_TARGET',
      owner_character_id: canonical.character_id,
      state: 'held',
      must_remain_present: true,
    }],
    prop_changes: [{

test('approved canon writing preferences ignore mutable legacy project writing_preferences', () => {
  const project = createApprovedBlueprintProject();
  project.writing_preferences = {
    ...project.writing_preferences!,
    genres: ['UNAPPROVED GENRE'],
    story_tone: 'UNAPPROVED TONE',
    writing_style: 'UNAPPROVED STYLE',
    conflicts: ['UNAPPROVED CONFLICT'],
  };
  const canon = resolveApprovedCanonContext(project);
  assert.deepEqual(canon.writing_preferences.genres, canon.main_story_info.genre);
  assert.equal(canon.writing_preferences.story_tone, canon.main_story_info.tone);
  assert.equal(canon.writing_preferences.writing_style, canon.main_story_info.writing_style);
  assert.deepEqual(
    canon.writing_preferences.conflicts,
    canon.plot_architecture.central_conflict ? [canon.plot_architecture.central_conflict] : []
  );
  assert.notDeepEqual(canon.writing_preferences.genres, ['UNAPPROVED GENRE']);
});
