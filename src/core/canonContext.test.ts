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
  buildApprovedEnvironmentIdentityLock,
  tryResolveApprovedCanonContext,
} from './canonContext';
import {
  applyStoryBlueprintDraftToProject,
  buildStoryBlueprintDraft,
} from './storyBlueprintDraft';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from './novelOutlineEngine';
import { resolveCanonicalTimeOfDay } from './blueprintEngine';
import { createEmptyProject } from './studioEngine';
import type { SceneRecord, ShotRecord } from './types';
import { formatShotThreeBoxes } from './shotPromptFormatter';
import { computeBlueprintContentHash } from './blueprintHash';
import { validateShotForAutomation } from './autoPipeline';
import { validateChapterContinuityAgainstMemory } from './continuityMemoryEngine';
import { buildBurmeseCharacterEnglishCoreInstruction } from './ai/studioAiClient';

test('Generation prompt contract keeps Burmese character names separate from English-core story and visual fields', () => {
  const instruction = buildBurmeseCharacterEnglishCoreInstruction();
  assert.match(instruction, /stable character_id/);
  assert.match(instruction, /canonical English identity name/);
  assert.match(instruction, /localized_name_my/);
  assert.match(instruction, /natural, culturally plausible Burmese display name/);
  assert.match(instruction, /plot beats.*canonical English/);
  assert.match(instruction, /first_frame_prompt, last_frame_prompt, motion_prompt.*clean cinematic English/);
  assert.match(instruction, /spoken dialogue in natural Burmese/);
});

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
    writing_style: 'Cinematic film noir visual style',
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
  (outlined.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style = "Cinematic film noir visual style, dramatic low-key lantern lighting, 35mm anamorphic camera aesthetic, and a muted amber-charcoal palette.";
  const bpDraft = buildStoryBlueprintDraft(outlined);
  bpDraft.writing_style = 'Cinematic film noir visual style';
  bpDraft.setting_and_era = 'Yangon, 1998; three rainy nights';
  for (const location of bpDraft.locations) {
    location.atmosphere = [location.atmosphere, 'Rainy night atmosphere with lantern light.'].filter(Boolean).join(' ');
    location.visual_details = [location.visual_details, 'Lantern-lit architectural details; cinematic film noir visual style.'].filter(Boolean).join(' ');
  }
  const ensureApprovedEnvironment = (
    name: string,
    description: string,
    atmosphere: string,
    visual_details: string,
    location_id: string
  ) => {
    const existing = bpDraft.locations.find((location) => location.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (existing) {
      existing.description = description;
      existing.atmosphere = atmosphere;
      existing.visual_details = visual_details;
    } else {
      bpDraft.locations.push({ location_id, name, description, atmosphere, visual_details });
    }
  };
  ensureApprovedEnvironment(
    'Yangon',
    '1998 Yangon streets and adjoining old-city buildings.',
    'Rainy night atmosphere with lantern light.',
    'Old Yangon streets, brick building facades, timber doors, lantern-lit walkways; cinematic film noir visual style.',
    'LOC_YANGON_APPROVED'
  );
  ensureApprovedEnvironment(
    '၁၉၉၈ ရန်ကုန်၊ ဖလင်ပြုပြင်ခန်း',
    'A small film repair room in 1998 Yangon.',
    'Rainy night atmosphere with a single amber lantern.',
    'Wooden worktable, shelves, rain-streaked window, single lantern-lit interior; cinematic film noir visual style.',
    'LOC_YANGON_FILM_REPAIR_ROOM'
  );
  bpDraft.characters[0].appearance = 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ';
  bpDraft.characters[0].clothing = 'မီးခိုးရောင် မိုးကာအင်္ကျီ';
  bpDraft.characters[0].visual_identity_notes = 'Film noir shadow lighting';
  const pendingApproval = applyStoryBlueprintDraftToProject(outlined, bpDraft, { approve: false });
  (pendingApproval.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style = "Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.";
  return finalizeApprovedOutlineForPage02(
    approveStoryBlueprintTransaction(pendingApproval, 'Approve explicit visual-style canon fixture')
  );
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
  const blueprint = approved.story_blueprint!;
  const approvedVersion = blueprint.versions.find((version) => version.version_id === blueprint.approved_version_id)!;
  approvedVersion.character_architecture[0].localized_name_my = 'ကိုဘော်သာ';
  approvedVersion.chapter_outlines[0].characters_involved = ['ကိုဘော်သာ'];
  approvedVersion.content_hash = computeBlueprintContentHash(approvedVersion);
  blueprint.approved_content_hash = approvedVersion.content_hash;
  const writerCtx = resolveChapterWriterContext(approved, 'CH_001');
  assert.equal(writerCtx.provenance.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  const approvedCharacter = resolveApprovedCanonContext(approved).character_architecture[0];
  assert.equal(approvedCharacter.character_id, writerCtx.relevant_characters[0].character_id);
  assert.equal(approvedCharacter.character_name, approvedCharacter.name);
  assert.equal(approvedCharacter.localized_name_my, 'ကိုဘော်သာ');
  assert.equal(writerCtx.relevant_characters[0].character_name, approvedCharacter.name);
  assert.equal(writerCtx.relevant_characters[0].localized_name_my, 'ကိုဘော်သာ');
  assert.equal(writerCtx.relevant_characters[0].appearance, 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ');
  assert.equal(writerCtx.relevant_characters[0].clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');
  assert.equal(writerCtx.relevant_characters[0].visual_identity_notes, 'Film noir shadow lighting');
  assert.deepEqual(
    writerCtx.writing_preferences.genres,
    resolveApprovedCanonContext(approved).main_story_info.genre
  );

  // Approve chapter 1 so screenplay/shot contexts can resolve
  approved.chapters[0].approval_status = 'approved';
  approved.chapters[0].chapter_lifecycle_status = 'APPROVED';

  const sceneCtx = resolveScreenplaySceneContext(approved, 'CH_001');
  assert.equal(sceneCtx.provenance?.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  assert.equal(sceneCtx.characters[0].clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');
  assert.equal(sceneCtx.characters[0].character_id, approvedCharacter.character_id);
  assert.equal(sceneCtx.characters[0].character_name, approvedCharacter.name);
  assert.equal(sceneCtx.characters[0].localized_name_my, 'ကိုဘော်သာ');

  const baseScene: SceneRecord = {
    scene_id: 'SCN_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: 'CH_001_PART_001',
    scene_title: 'Opening Rain Street',
    location: 'Yangon',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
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

  const localizedLabelScene = stampSceneCanonicalCharacterIds(approved, { ...baseScene, scene_id: 'SCN_LOCALIZED_LABEL', characters: ['ကိုဘော်သာ'] });
  assert.deepEqual(localizedLabelScene.character_ids, [approvedCharacter.character_id]);
  const shotCtx = resolveShotProductionContext(approved, stampedScene);
  assert.equal(shotCtx.provenance?.blueprint_version_id, approved.story_blueprint?.approved_version_id);
  assert.equal(shotCtx.characters[0].appearance, 'မျက်မှန်ဝိုင်း၊ ညိုသောမျက်နှာ');
  assert.equal(shotCtx.characters[0].character_id, approvedCharacter.character_id);
  assert.equal(shotCtx.characters[0].character_name, approvedCharacter.name);
  assert.equal(shotCtx.characters[0].localized_name_my, 'ကိုဘော်သာ');
  assert.match(shotCtx.character_identity_lock, /localized_name_my=ကိုဘော်သာ/);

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
  let project = createApprovedBlueprintProject();
  const environmentDraft = buildStoryBlueprintDraft(project);
  environmentDraft.writing_style = 'Cinematic film noir visual style';
  environmentDraft.setting_and_era = 'Yangon, 1998; three rainy nights';
  environmentDraft.locations[0].atmosphere = 'Rainy night atmosphere with lantern light.';
  environmentDraft.locations[0].visual_details = 'Old railway station building, timber platform, brick walls, arched windows, lantern-lit interior.';
  project = applyStoryBlueprintDraftToProject(project, environmentDraft, { approve: true });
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
      change_id: 'PROP_CHANGE_001',
      prop_id: 'PROP_CANISTER',
      shot_id: 'SHOT_CH1_02_02',
      beat_id: null,
      from_state: 'placed',
      to_state: 'held',
      from_location: 'Archive table',
      to_location: 'Character left hand',
      from_owner_character_id: null,
      to_owner_character_id: canonical.character_id,
      action_reason: 'The character picks up the canister.',
    }],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [],
    unresolved_ambiguities_count: 0,
    last_validated_at: null,
  };

  // Deliberately shuffled: an unapproved later draft must not supersede approved canon.
  project.shots = [truePrevious, futureShot, chapterOneShotOne, unapprovedLaterShot];

  const context = resolveShotProductionContext(project, targetScene);
  assert.match(context.previous_shot_continuity, /SHOT_CH1_02_02/);
  assert.match(context.previous_shot_continuity, /The character ends with the canister held in the left hand/);
  assert.match(context.previous_shot_continuity, /NEXT START-FRAME REQUIREMENT/);
  assert.doesNotMatch(context.previous_shot_continuity, /SHOT_CH2_02_01/);
  assert.equal(context.continuity_context.previous_approved_shot?.shot_id, 'SHOT_CH1_02_02');
  assert.equal(context.continuity_context.next_approved_shot?.shot_id, 'SHOT_CH2_02_01');
  assert.equal(context.continuity_context.timeline_events[0]?.event_id, 'EVENT_CH1_CONFIRMED');
  assert.equal(context.continuity_context.timeline_memory[0]?.timeline_id, 'TIMELINE_CH1');
  assert.equal(context.continuity_context.scene.location, 'Yangon');
  assert.equal(context.continuity_context.scene.day_or_night, 'NIGHT');
  assert.equal(context.continuity_context.props[0]?.prop_id, 'PROP_CANISTER');
  assert.equal(context.continuity_context.props[0]?.state, 'held');
  assert.ok(context.visual_style_direction.trim().length > 0);
  assert.equal(context.continuity_context.prop_changes[0]?.shot_id, 'SHOT_CH1_02_02');
  assert.equal(
    context.continuity_context.previous_approved_shot?.shot_id === unapprovedLaterShot.shot_id,
    false
  );

  const approvedEnvironment = resolveApprovedCanonContext(project).world_building.locations[0];
  assert.ok(approvedEnvironment);
  earlierScene.location = approvedEnvironment.name;
  const refinementContext = resolveShotProductionContext(
    project,
    earlierScene,
    truePrevious.shot_id
  );
  assert.notEqual(
    refinementContext.continuity_context.previous_approved_shot?.shot_id,
    truePrevious.shot_id
  );
  assert.notEqual(
    refinementContext.continuity_context.next_approved_shot?.shot_id,
    truePrevious.shot_id
  );
  assert.equal(
    refinementContext.continuity_context.next_approved_shot?.shot_id,
    futureShot.shot_id
  );
});

test('multiple approved scene characters keep stable identity locks across all three prompt boxes', () => {
  const baseProject = createApprovedBlueprintProject();
  const voiceDraft = buildStoryBlueprintDraft(baseProject);
  voiceDraft.characters.forEach((character, index) => {
    character.voice_profile = testVoiceProfile(index === 0 ? 'low-mid' : 'high-mid', index === 0 ? 'Yangon Burmese' : 'Mandalay Burmese');
  });
  const project = applyStoryBlueprintDraftToProject(baseProject, voiceDraft, { approve: true });
  const canonicalCharacters = resolveApprovedCanonContext(project).character_architecture.slice(0, 2);
  assert.equal(canonicalCharacters.length, 2, 'Fixture must contain at least two approved characters');
  const canonicalIds = canonicalCharacters.map((character) => character.character_id);
  const scene: SceneRecord = {
    scene_id: 'SCN_IDENTITY_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Multi Character Identity Lock Test',
    location: 'Yangon',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: canonicalCharacters.map((character) => character.name),
    action: 'Both characters examine the lantern together.',
    dialogue: canonicalCharacters.map((character, index) => ({
      character: character.name,
      line: index === 0 ? 'မင်္ဂလာပါ။' : 'အမှန်တရားကို ရှာကြမယ်။',
    })),
    emotional_tone: 'Tense',
    scene_description: 'Two established characters stand on a rainy street under amber light.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const stampedScene = stampSceneCanonicalCharacterIds(project, scene);
  assert.deepEqual(stampedScene.character_ids, canonicalIds);
  assert.deepEqual(stampedScene.dialogue.map((line) => line.character_id), canonicalIds);

  const context = resolveShotProductionContext(project, stampedScene);
  assert.deepEqual(new Set(context.character_ids), new Set(canonicalIds));
  assert.deepEqual(new Set(context.dialogue_character_ids), new Set(canonicalIds));
  for (const characterId of canonicalIds) {
    assert.ok(context.character_identity_lock.includes(characterId));
  }
  assert.match(context.character_identity_lock, /IMMUTABLE APPEARANCE/);

  const shot = {
    first_frame_prompt: 'First frame',
    motion_prompt: 'Motion',
    last_frame_prompt: 'Last frame',
  } as ShotRecord;
  const locked = stampShotCharacterIdentityLock(shot, context);
  assert.deepEqual(new Set(locked.character_ids), new Set(canonicalIds));
  assert.deepEqual(new Set(locked.dialogue_character_ids), new Set(canonicalIds));
  assert.equal(locked.character_identity_lock, context.character_identity_lock);
  for (const prompt of [locked.first_frame_prompt, locked.motion_prompt, locked.last_frame_prompt]) {
    assert.ok(prompt.includes('[CANONICAL CHARACTER IDENTITY LOCK'));
    for (const characterId of canonicalIds) assert.ok(prompt.includes(characterId));
  }

  const unknown = { ...scene, characters: ['Unknown Character'], dialogue: [] };
  assert.throws(() => stampSceneCanonicalCharacterIds(project, unknown), /Unknown character/);
});
test('approved visual identity lock keeps age, appearance, and wardrobe bound to each stable Character ID', () => {
  const project = createApprovedBlueprintProject();
  const draft = buildStoryBlueprintDraft(project);
  assert.ok(draft.characters.length >= 2, 'Fixture must contain two approved characters');
  draft.characters[0].age = '32';
  draft.characters[0].appearance = 'Round face, short black hair, lean build';
  draft.characters[0].clothing = 'Grey raincoat';
  draft.characters[1].age = '27';
  draft.characters[1].appearance = 'Oval face, long brown hair, broad shoulders';
  draft.characters[1].clothing = 'Blue jacket';
  const approved = applyStoryBlueprintDraftToProject(project, draft, { approve: true });
  const canonCharacters = resolveApprovedCanonContext(approved).character_architecture.slice(0, 2);
  const ids = canonCharacters.map((character) => character.character_id);

  // Mutable legacy profile values must not override the immutable approved visual canon.
  approved.characters.find((character) => character.character_id === ids[0])!.identity.appearance =
    'UNAPPROVED PURPLE HAIR AND GOLD ARMOR';
  approved.characters.find((character) => character.character_id === ids[0])!.current_state.clothing =
    'UNAPPROVED GOLD ARMOR';

  const scene: SceneRecord = {
    scene_id: 'SCN_VISUAL_LOCK_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Two Character Identity Lock',
    location: 'Yangon',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: canonCharacters.map((character) => character.name),
    character_ids: ids,
    action: 'Both characters stand beneath the lantern.',
    dialogue: [],
    emotional_tone: 'Tense',
    scene_description: 'Two characters in the rain.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const context = resolveShotProductionContext(approved, scene);
  const lock = context.character_identity_lock;
  assert.match(lock, /APPROVED AGE: 32/);
  assert.match(lock, /APPROVED AGE: 27/);
  assert.ok(lock.indexOf(ids[0]) < lock.indexOf('Round face, short black hair, lean build'));
  assert.ok(lock.indexOf(ids[1]) < lock.indexOf('Oval face, long brown hair, broad shoulders'));
  assert.ok(lock.includes('Grey raincoat'));
  assert.ok(lock.includes('Blue jacket'));
  assert.doesNotMatch(lock, /UNAPPROVED PURPLE HAIR|UNAPPROVED GOLD ARMOR/);

  const staleLock = '[CANONICAL CHARACTER IDENTITY LOCK — STALE]\n- WRONG CHARACTER: red hair and gold armor';
  const lockedShot = stampShotCharacterIdentityLock({
    shot_id: 'SHOT_VISUAL_LOCK_001',
    character_ids: ids,
    first_frame_prompt: `First frame.\n\n${staleLock}`,
    motion_prompt: 'Motion.',
    last_frame_prompt: 'Last frame.',
  } as unknown as ShotRecord, context);
  assert.match(lockedShot.first_frame_prompt, /APPROVED AGE: 32/);
  assert.doesNotMatch(lockedShot.first_frame_prompt, /STALE|WRONG CHARACTER|gold armor/);
  assert.throws(
    () => stampShotCharacterIdentityLock({
      shot_id: 'SHOT_ATTRIBUTE_BLEED',
      character_ids: [ids[0], 'CHARACTER_NOT_IN_SCENE'],
      first_frame_prompt: 'First frame.',
      motion_prompt: 'Motion.',
      last_frame_prompt: 'Last frame.',
    } as ShotRecord, context),
    /do not match the canonical Scene cast/
  );
});

test('missing approved visual attributes remain unspecified instead of borrowing legacy identity guesses', () => {
  const project = createApprovedBlueprintProject();
  // The source project must genuinely lack this legacy value before the Blueprint is approved.
  // Clearing only the draft would trigger the editor's intentional legacy-value preservation.
  project.characters[0].identity.appearance = '';
  const draft = buildStoryBlueprintDraft(project);
  draft.characters[0].appearance = '';
  const approved = applyStoryBlueprintDraftToProject(project, draft, { approve: true });
  const canonical = resolveApprovedCanonContext(approved).character_architecture[0];
  assert.ok(canonical);
  const legacy = approved.characters.find((character) => character.character_id === canonical.character_id);
  assert.ok(legacy);
  legacy.identity.appearance = 'INVENTED LONG SILVER HAIR AND SCAR';
  const scene: SceneRecord = {
    scene_id: 'SCN_MISSING_VISUAL_CANON',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Missing Visual Canon',
    location: 'Yangon',
    interior_or_exterior: 'INT',
    day_or_night: 'NIGHT',
    characters: [canonical.name],
    character_ids: [canonical.character_id],
    action: 'The character waits.',
    dialogue: [],
    emotional_tone: 'Neutral',
    scene_description: 'A quiet room.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  const context = resolveShotProductionContext(approved, scene);
  assert.match(context.character_identity_lock, /IMMUTABLE APPEARANCE.*Not specified in approved canon; do not invent or alter/);
  assert.doesNotMatch(context.character_identity_lock, /INVENTED LONG SILVER HAIR AND SCAR/);
});

test('canonical character ID plus name references resolve only when both identify the same approved character', () => {
  const project = createApprovedBlueprintProject();
  const canonical = resolveApprovedCanonContext(project).character_architecture[0];
  assert.ok(canonical);

  const makeScene = (characterLabel: string, dialogueLabel = characterLabel): SceneRecord => ({
    scene_id: 'SCN_COMBINED_CANON_REFERENCE',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Combined Canon Reference',
    location: 'Yangon',
    interior_or_exterior: 'INT',
    day_or_night: 'DAY',
    characters: [characterLabel],
    character_ids: [],
    action: 'The character speaks.',
    dialogue: [{ character: dialogueLabel, line: 'မင်္ဂလာပါ။' }],
    emotional_tone: 'Neutral',
    scene_description: 'A quiet room.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  });

  for (const reference of [
    canonical.character_id + ' ' + canonical.name,
    canonical.character_id + ': ' + canonical.name,
    canonical.character_id + ' (' + canonical.name + ')',
  ]) {
    const stamped = stampSceneCanonicalCharacterIds(project, makeScene(reference));
    assert.deepEqual(stamped.character_ids, [canonical.character_id]);
    assert.deepEqual(stamped.dialogue.map((line) => line.character_id), [canonical.character_id]);
    assert.equal(stamped.dialogue[0]?.character, canonical.name);
  }

  assert.throws(
    () => stampSceneCanonicalCharacterIds(project, makeScene(canonical.character_id + ' Wrong Name')),
    /ID\/name mismatch|does not match/
  );
  assert.throws(
    () => stampSceneCanonicalCharacterIds(project, makeScene('CHAR_UNKNOWN Ma Thiri Aung')),
    /Unknown canonical character_id/
  );
  assert.throws(
    () => stampSceneCanonicalCharacterIds(
      project,
      makeScene(canonical.character_id, canonical.character_id + ' Wrong Name')
    ),
    /ID\/name mismatch|does not match/
  );
});

test('canonical character resolution rejects ambiguous names instead of selecting a positional fallback', () => {
  const project = createEmptyProject('PROJECT_AMBIGUOUS', 'Ambiguous');
  const makeCharacter = (character_id: string) => ({
    character_id,
    character_name: 'Same Name',
    identity: {
      age: null,
      role: 'supporting',
      appearance: 'Distinct appearance',
      personality: 'Calm',
      backstory: '',
      speech_pattern: 'Measured',
      arc_goal: '',
    },
    current_state: {
      location_id: null,
      location_name: '',
      physical_condition: 'Healthy',
      emotional_condition: 'Calm',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: 'Plain shirt',
    },
    state_history: [],
  });
  project.characters = [makeCharacter('CHAR_A'), makeCharacter('CHAR_B')];

  const scene: SceneRecord = {
    scene_id: 'SCN_AMBIGUOUS',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Ambiguous Cast',
    location: 'Room',
    interior_or_exterior: 'INT',
    day_or_night: 'DAY',
    characters: ['Same Name'],
    action: 'Standing',
    dialogue: [],
    emotional_tone: 'Neutral',
    scene_description: 'A room.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
  assert.throws(() => stampSceneCanonicalCharacterIds(project, scene), /Ambiguous character/);
});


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


test('approved Blueprint deterministic pipeline contract produces a canon-locked Three-Box golden sample', () => {
  // This contract deliberately exercises the real Blueprint/canon/context/formatter
  // engines. It does not invoke an external provider or install a production fallback.
  const project = createApprovedBlueprintProject();
  const approvedCanon = resolveApprovedCanonContext(project);
  const blueprintVersionId = approvedCanon.provenance.blueprint_version_id;
  const chapterId = approvedCanon.chapter_outlines[0]?.chapter_id;
  assert.ok(chapterId, 'Approved Blueprint must contain a Chapter outline');

  const chapterContext = resolveChapterWriterContext(project, chapterId);
  assert.equal(chapterContext.provenance.blueprint_version_id, blueprintVersionId);
  assert.equal(chapterContext.blueprint_summary.title, 'ရန်ကုန်မိုးည');
  assert.equal(chapterContext.relevant_characters[0]?.character_id, approvedCanon.character_architecture[0]?.character_id);
  assert.equal(chapterContext.relevant_characters[0]?.clothing, 'မီးခိုးရောင် မိုးကာအင်္ကျီ');

  // The canonical fixture's first Chapter is explicitly advanced to the approved
  // state before screenplay/shot contexts are resolved, matching the real gate.
  const chapter = project.chapters.find((entry) => entry.chapter_id === chapterId);
  assert.ok(chapter, 'Approved Blueprint Chapter must exist in the project');
  chapter.approval_status = 'approved';
  chapter.chapter_lifecycle_status = 'APPROVED';

  const sceneContext = resolveScreenplaySceneContext(project, chapterId);
  const canonicalCharacter = approvedCanon.character_architecture[0];
  assert.ok(canonicalCharacter, 'Approved Blueprint must define a canonical character');
  const scene: SceneRecord = {
    scene_id: 'SCN_GOLDEN_001',
    scene_number: 1,
    source_chapter_id: chapterId,
    source_part_id: null,
    scene_title: 'မိုးညထဲက ဖလင်အလင်း',
    location: '၁၉၉၈ ရန်ကုန်၊ ဖလင်ပြုပြင်ခန်း',
    interior_or_exterior: 'INT',
    day_or_night: 'NIGHT',
    characters: [canonicalCharacter.name],
    action: 'ကိုသက်နိုင်သည် ဖလင်ဘူးကို ဘယ်လက်ဖြင့် ကိုင်ထားပြီး မီးအိမ်အောက်သို့ ဖြည်းညင်းစွာ ရွှေ့သည်။',
    dialogue: [],
    emotional_tone: 'သတိထားစူးစမ်းမှု',
    scene_description: 'မိုးစက်များ ပြတင်းပေါက်ပေါ်တွင် စီးကျနေပြီး ဖလင်ပြုပြင်ခန်းတွင် မီးအိမ်အလင်းတစ်ခုသာ လင်းနေသည်။',
    approval_status: 'approved',
    created_at: '2026-12-14T00:00:00.000Z',
    updated_at: '2026-12-14T00:00:00.000Z',
  };
  const stampedScene = stampSceneCanonicalCharacterIds(project, scene);
  const sceneWithCanon = stampSceneCanonProvenance(stampedScene, sceneContext.provenance);
  assert.equal(sceneWithCanon.source_chapter_id, chapterId);
  assert.equal(sceneWithCanon.source_blueprint_version_id, blueprintVersionId);
  assert.deepEqual(sceneWithCanon.character_ids, [canonicalCharacter.character_id]);

  const shotContext = resolveShotProductionContext(project, sceneWithCanon);
  assert.equal(shotContext.provenance?.blueprint_version_id, blueprintVersionId);
  const shot: ShotRecord = {
    shot_id: 'SHOT_GOLDEN_001',
    scene_id: sceneWithCanon.scene_id,
    shot_number: 1,
    shot_duration: '6s',
    shot_type: 'Medium Close-Up',
    camera_angle: 'Eye Level',
    camera_movement: 'Slow Push-In',
    lens: '35mm',
    composition: 'Film canister foreground, character centered behind it',
    character_position: 'Center frame, shoulders angled toward the amber lantern',
    character_action: 'Keeps the same film canister in the left hand and slowly tilts it toward the lantern',
    facial_expression: 'Focused, restrained concern',
    environment: '1998 Yangon film repair room, rain-streaked window, old wooden worktable',
    lighting: 'Single warm amber lantern from screen-left, deep film-noir shadows',
    color_palette: 'Deep navy, muted brown, and amber',
    first_frame_prompt: 'Opening state: the canonical character wears the approved grey raincoat and stands beside the wooden worktable; the same dented film canister rests in the left hand; amber lantern at screen-left; rain-streaked window behind; medium close-up, eye-level.',
    last_frame_prompt: 'Ending state of this same shot: the canonical character remains in the same grey raincoat and position beside the same worktable; the same film canister is still in the left hand, now tilted toward the amber lantern; camera remains a medium close-up at eye-level.',
    motion_prompt: 'Over 6 seconds, the character steadies the canister in the left hand, slowly raises it toward the lantern, and tilts it to inspect the film edge; the right hand remains clear of the canister.',
    dialogue: '',
    voice_direction: 'No spoken dialogue; restrained breathing only',
    sound_effects: 'Soft metal film-canister movement',
    ambient_sound: 'Steady rain against the window',
    background_music: 'Low restrained cello sustained beneath the rain',
    negative_prompt: 'No smartphone, no modern digital equipment, no extra hands, no duplicate film canister, no wardrobe change, no daylight.',
    continuity_notes: 'The same character, grey raincoat, left-hand canister ownership, worktable, lantern position, and rainy-night lighting persist from first to last frame.',
    transition_continuity: {
      incoming_transition: 'Fade In from black at the opening of this shot',
      outgoing_transition: 'Hold the final frame before the next shot',
      transition_type: 'Fade In',
      transition_timing: 'Fade in during the first 12 frames; hold the final image through the cut',
      visual_continuity: 'Preserve the same character identity, grey raincoat, left-hand film-canister ownership, worktable, lantern position, and rainy-night lighting throughout the shot',
      audio_continuity: 'Rain ambience and restrained cello continue without a level jump across the shot boundary',
      previous_shot_id: null,
      next_shot_id: null,
      validated: true,
    },
    character_ids: [canonicalCharacter.character_id],
    updated_at: '2026-12-14T00:00:00.000Z',
  };
  const canonLockedShot = stampShotCanonProvenance(
    stampShotCharacterIdentityLock(shot, shotContext),
    shotContext.provenance
  );
  assert.equal(canonLockedShot.source_blueprint_version_id, blueprintVersionId);
  assert.deepEqual(canonLockedShot.character_ids, [canonicalCharacter.character_id]);
  assert.equal(validateShotForAutomation(canonLockedShot).valid, true);

  const boxes = formatShotThreeBoxes(canonLockedShot, sceneWithCanon);
  assert.equal(boxes.box1FirstFrame, canonLockedShot.first_frame_prompt);
  assert.equal(boxes.box2LastFrame, canonLockedShot.last_frame_prompt);
  assert.match(boxes.box1FirstFrame, /grey raincoat/);
  assert.match(boxes.box2LastFrame, /same film canister is still in the left hand/);
  assert.match(boxes.box3CompleteMotionAndCinematic, /Motion Prompt/);
  assert.match(boxes.box3CompleteMotionAndCinematic, /Shot Transition & Continuity/);
  assert.match(boxes.box3CompleteMotionAndCinematic, /No smartphone/);
  assert.match(boxes.box3CompleteMotionAndCinematic, /Steady rain against the window/);
  assert.ok(boxes.box1FirstFrame.length > 0 && boxes.box2LastFrame.length > 0 && boxes.box3CompleteMotionAndCinematic.length > 0);

  // Story timeline metadata is read from the immutable approved Blueprint.
  assert.match(approvedCanon.writing_preferences.timeline_era, /(1998|၁၉၉၈)/);
  assert.deepEqual(approvedCanon.chapter_outlines.map((outline) => outline.chapter_number), [1, 2]);
  assert.equal(sceneWithCanon.source_blueprint_version_id, blueprintVersionId);
  assert.deepEqual(canonLockedShot.character_ids, [canonicalCharacter.character_id]);
  assert.match(canonLockedShot.first_frame_prompt, /grey raincoat/);
  assert.match(canonLockedShot.last_frame_prompt, /same grey raincoat/);
  assert.match(canonLockedShot.continuity_notes, /left-hand canister ownership/);

  // A Scene cannot introduce a character that has no identity in the approved canon.
  const unsupportedCharacterScene: SceneRecord = {
    ...scene,
    scene_id: 'SCN_GOLDEN_UNSUPPORTED_CHARACTER',
    characters: ['Unapproved Character'],
    dialogue: [],
  };
  assert.throws(
    () => stampSceneCanonicalCharacterIds(project, unsupportedCharacterScene),
    /Unknown character/
  );


  // Structured proposals cannot add locations or events absent from the immutable approved Blueprint.
  const unsupportedCanonProposal = {
    new_facts: [],
    character_changes: [],
    timeline_events: [{
      event_id: 'EVENT_UNSUPPORTED_INVASION',
      event_description: 'A dragon invasion destroys the moon palace and conquers the northern kingdom.',
      story_time: 'Night 3',
      location_id: null,
      involved_characters: [],
      chapter_id: chapterId,
      part_id: null,
      event_status: 'proposed' as const,
    }],
    plot_thread_changes: [],
    location_changes: [{
      location_id: null,
      name: 'Moon Base Alpha',
      visual_details: 'A futuristic lunar command station',
      atmosphere: 'Artificial gravity and orbital alarms',
    }],
    object_changes: [],
  };
  const unsupportedCanon = validateChapterContinuityAgainstMemory(
    project,
    chapterId,
    'ကိုသက်နိုင်သည် မိုးညတွင် ဖလင်ဘူးကို ကိုင်ထားပြီး အမှန်တရားကို ရှာဖွေခဲ့သည်။ '.repeat(8),
    unsupportedCanonProposal
  );
  assert.equal(unsupportedCanon.continuityReport.status, 'blocked_critical');
  assert.equal(unsupportedCanon.qualityCheckPassed, false);
  assert.ok(
    unsupportedCanon.continuityReport.issues.some(
      (issue) => issue.category === 'Story Canon / Unsupported Location' && issue.severity === 'CRITICAL'
    ),
    'A location absent from approved Blueprint canon must be rejected'
  );
  assert.ok(
    unsupportedCanon.continuityReport.issues.some(
      (issue) => issue.issue_id === `CONT_CANON_EVENT_${chapterId}_EVENT_UNSUPPORTED_INVASION` &&
        issue.category === 'Story Canon / Unsupported Story Event' && issue.severity === 'CRITICAL'
    ),
    'A story event without approved Blueprint plot or chapter-outline support must be rejected'
  );

  // The real continuity engine blocks an anachronistic fact against the approved 1998 setting.
  const eraContradiction = validateChapterContinuityAgainstMemory(
    project,
    chapterId,
    'ကိုသက်နိုင်သည် smartphone ကို အသုံးပြုပြီး မိုးညအတွင်း သတင်းကို စစ်ဆေးခဲ့သည်။ '.repeat(8)
  );
  assert.equal(eraContradiction.continuityReport.status, 'blocked_critical');
  assert.equal(eraContradiction.qualityCheckPassed, false);
  assert.ok(
    eraContradiction.continuityReport.issues.some(
      (issue) => issue.issue_id === `CONT_ERA_${chapterId}` && issue.severity === 'CRITICAL'
    ),
    'Unsupported modern technology must be rejected against the approved historical canon'
  );
});

function testVoiceProfile(pitch: string, accent: string) {
  return {
    pitch, timbre: 'warm, slightly husky', resonance: 'chest-focused',
    speaking_pace: 'measured, 118 wpm', accent_and_dialect: accent,
    articulation: 'precise consonants', emotional_baseline: 'restrained and observant',
    vocal_signature: 'soft descending phrase endings',
    consistency_constraints: ['Keep pitch stable', 'Do not imitate other characters'],
  };
}

function createVoiceApprovedProject(options: { missingFirstVoice?: boolean } = {}) {
  const project = createApprovedBlueprintProject();
  const draft = buildStoryBlueprintDraft(project);
  draft.characters.forEach((character, index) => {
    if (options.missingFirstVoice && index === 0) {
      delete character.voice_profile;
      return;
    }
    character.voice_profile = testVoiceProfile(index === 0 ? 'low-mid' : 'high-mid', index === 0 ? 'Yangon Burmese' : 'Mandalay Burmese');
  });
  const approved = applyStoryBlueprintDraftToProject(project, draft, { approve: true });
  if (options.missingFirstVoice) {
    const missingCharacterId = resolveApprovedCanonContext(approved).character_architecture[0]?.character_id;
    const legacy = approved.characters.find((entry) => entry.character_id === missingCharacterId);
    if (legacy) legacy.identity.voice_profile = testVoiceProfile('medium', 'Mutable legacy-only accent');
  }
  return approved;
}

function createVoiceScene(project: ReturnType<typeof createVoiceApprovedProject>, sceneId = 'SCN_VOICE_001', sceneNumber = 1, speakerIndexes = [0]): SceneRecord {
  const characters = resolveApprovedCanonContext(project).character_architecture;
  const speakers = speakerIndexes.map((index) => characters[index]).filter(Boolean);
  return {
    scene_id: sceneId, scene_number: sceneNumber, source_chapter_id: 'CH_001',
    source_part_id: null, scene_title: 'Voice Identity Test', location: 'Yangon',
    interior_or_exterior: 'INT', day_or_night: 'NIGHT',
    characters: speakers.map((character) => character.name),
    character_ids: speakers.map((character) => character.character_id),
    action: 'The characters speak.',
    dialogue: speakers.map((character) => ({ character: character.name, character_id: character.character_id, line: 'The truth remains.' })),
    emotional_tone: 'Restrained', scene_description: 'A quiet room.',
    approval_status: 'approved', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}

test('Approved Blueprint voice profiles are locked by stable Character ID in every production prompt', () => {
  const project = createVoiceApprovedProject();
  const context = resolveShotProductionContext(project, createVoiceScene(project));
  assert.match(context.voice_identity_lock, /character_id=.*pitch=low-mid/);
  assert.match(context.voice_identity_lock, /accent_and_dialect=Yangon Burmese/);
  const shot = stampShotCharacterIdentityLock({
    shot_id: 'SHOT_VOICE_LOCK_001', character_ids: [...context.character_ids],
    dialogue_character_ids: [...context.dialogue_character_ids],
    first_frame_prompt: 'First frame.', motion_prompt: 'Motion.', last_frame_prompt: 'Last frame.',
    voice_direction: 'Restrained delivery.',
  } as ShotRecord, context);
  for (const value of [shot.voice_direction, shot.first_frame_prompt, shot.motion_prompt, shot.last_frame_prompt]) {
    assert.match(value, /APPROVED VOICE IDENTITY LOCK/);
    assert.match(value, /character_id=.*pitch=low-mid/);
  }
});

test('Missing approved Blueprint voice profile blocks dialogue production instead of using mutable legacy voice', () => {
  const project = createVoiceApprovedProject({ missingFirstVoice: true });
  const scene = createVoiceScene(project);
  const canonical = resolveApprovedCanonContext(project).character_architecture[0];
  const legacy = project.characters.find((character) => character.character_id === canonical.character_id);
  assert.ok(legacy?.identity.voice_profile, 'mutable legacy voice exists for this regression');
  assert.throws(() => resolveShotProductionContext(project, scene), /Missing approved Blueprint voice profile/);
});

test('Shot-to-shot voice drift against the previous approved Shot blocks production stamping', () => {
  const project = createVoiceApprovedProject();
  const previousScene = createVoiceScene(project, 'SCN_VOICE_PREVIOUS', 1);
  const targetScene = createVoiceScene(project, 'SCN_VOICE_TARGET', 2);
  const character = resolveApprovedCanonContext(project).character_architecture[0];
  const wrongPreviousVoice = '[APPROVED VOICE IDENTITY LOCK]\n- character_id=' + character.character_id +
    '; name=' + character.name + ' | pitch=high | timbre=changed | resonance=nasal | speaking_pace=fast | accent_and_dialect=Other | articulation=slurred | emotional_baseline=angry | vocal_signature=sharp\n[/APPROVED VOICE IDENTITY LOCK]';
  project.scenes.push(previousScene);
  project.shots.push({
    shot_id: 'SHOT_VOICE_PREVIOUS', scene_id: previousScene.scene_id, shot_number: 1,
    approval_status: 'approved', character_ids: [...(previousScene.character_ids ?? [])],
    dialogue_character_ids: [...(previousScene.character_ids ?? [])], voice_direction: wrongPreviousVoice,
  } as unknown as ShotRecord);
  const context = resolveShotProductionContext(project, targetScene);
  assert.throws(() => stampShotCharacterIdentityLock({
    shot_id: 'SHOT_VOICE_TARGET', character_ids: [...context.character_ids],
    dialogue_character_ids: [...context.dialogue_character_ids],
    first_frame_prompt: 'First.', motion_prompt: 'Motion.', last_frame_prompt: 'Last.', voice_direction: 'Dialogue.',
  } as ShotRecord, context), /voice identity drift detected/);
});

test('Multi-character dialogue speaker IDs cannot be reassigned to another character voice', () => {
  const project = createVoiceApprovedProject();
  const scene = createVoiceScene(project, 'SCN_VOICE_MULTI', 1, [0, 1]);
  const context = resolveShotProductionContext(project, scene);
  assert.equal(context.dialogue_character_ids.length, 2);
  assert.throws(() => stampShotCharacterIdentityLock({
    shot_id: 'SHOT_VOICE_MULTI', character_ids: [...context.character_ids],
    dialogue_character_ids: [context.dialogue_character_ids[1]],
    first_frame_prompt: 'First.', motion_prompt: 'Motion.', last_frame_prompt: 'Last.', voice_direction: 'Dialogue.',
  } as ShotRecord, context), /multi-character voice mismatch/);
});


function createEnvironmentLockedProject(weatherCue = 'rainy') {
  const project = createVoiceApprovedProject();
  project.story_input.raw_idea = 'A missing archive record in 1998 Yangon';
  project.story_input.setting_and_era = 'Yangon, 1998';
  if (project.writing_preferences) {
    project.writing_preferences.chronology_notes = '';
    project.writing_preferences.special_instructions = '';
  }
  project.story_bible.timeline_chronology = '';
  project.story_bible.custom_instructions = '';
  if (project.story_blueprint) {
    project.story_blueprint.main_story_info.story_setting = 'Yangon, 1998';
    project.story_blueprint.main_story_info.chronology_notes = '';
    project.story_blueprint.main_story_info.special_instructions = '';
    project.story_blueprint.world_building.atmosphere_and_culture = 'Night environment';
  }
  const draft = buildStoryBlueprintDraft(project);
  draft.writing_style = 'Cinematic film noir visual style';
  draft.setting_and_era = 'Yangon, 1998';
  draft.social_context = 'Night environment';
  draft.locations[0].atmosphere = `Night scene; lantern light; ${weatherCue}`;
  draft.locations[0].visual_details = 'Old railway station building, long timber platform, brick walls, arched windows, lantern-lit interior.';
  return applyStoryBlueprintDraftToProject(project, draft, { approve: true });
}

function createEnvironmentScene(project: ReturnType<typeof createEnvironmentLockedProject>, sceneId = 'SCN_ENV_001', sceneNumber = 1): SceneRecord {
  const canon = resolveApprovedCanonContext(project);
  const location = canon.world_building.locations[0];
  return {
    scene_id: sceneId, scene_number: sceneNumber, source_chapter_id: 'CH_001',
    source_part_id: null, scene_title: 'Environment Lock Test', location: location.name,
    interior_or_exterior: 'INT', day_or_night: 'NIGHT',
    characters: [canon.character_architecture[0].name],
    character_ids: [canon.character_architecture[0].character_id],
    action: 'The character examines the old photograph.',
    dialogue: [{ character: canon.character_architecture[0].name, character_id: canon.character_architecture[0].character_id, line: 'The truth remains.' }],
    emotional_tone: 'Restrained', scene_description: 'Rain falls outside the old railway station.',
    approval_status: 'approved', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
}

test('Approved Environment Identity Lock preserves approved location, layout, night, rain, lighting, and visual style', () => {
  const project = createEnvironmentLockedProject();
  const scene = createEnvironmentScene(project);
  const lock = buildApprovedEnvironmentIdentityLock(project, scene);
  assert.match(lock, /location_id=/);
  assert.match(lock, /building_and_layout=Old railway station building/);
  assert.match(lock, /day_or_night=NIGHT/);
  assert.match(lock, /approved_weather=rain/);
  assert.match(lock, /lighting_baseline=NIGHT, lantern/);
  assert.match(lock, /art_visual_style=Cinematic film noir visual style/);
  const context = resolveShotProductionContext(project, scene);
  assert.ok(context.environment_identity_lock);
  assert.match(context.environment_identity_lock, /APPROVED ENVIRONMENT IDENTITY LOCK/);
  const shot = stampShotCharacterIdentityLock({
    shot_id: 'SHOT_ENV_001', scene_id: scene.scene_id,
    character_ids: [...context.character_ids], dialogue_character_ids: [],
    environment: 'Old railway station, rainy night, lantern light.',
    lighting: 'Lantern light, low-key shadows.', color_palette: 'Muted monochrome film noir.',
    first_frame_prompt: 'A rainy night at the old railway station.',
    motion_prompt: 'The character walks slowly through the rainy station.',
    last_frame_prompt: 'The character stops beneath the lantern.', voice_direction: 'No dialogue.',
  } as unknown as ShotRecord, context);
  assert.match(shot.environment, /APPROVED ENVIRONMENT IDENTITY LOCK/);
  assert.match(shot.first_frame_prompt, /APPROVED ENVIRONMENT IDENTITY LOCK/);
  assert.match(shot.last_frame_prompt, /APPROVED ENVIRONMENT IDENTITY LOCK/);
});

test('Environment lock consumes scene-level canonical time and weather tags from the matching approved chapter scene', () => {
  const project = createEnvironmentLockedProject();
  project.story_blueprint!.chapter_outlines[0].important_scenes = [
    'A morning scene at the station [DAY] [WEATHER: CLEAR]',
    'A night scene at the station [NIGHT] [WEATHER: RAIN]',
  ];
  const draft = buildStoryBlueprintDraft(project);
  const approved = applyStoryBlueprintDraftToProject(project, draft, { approve: true });
  const scene = createEnvironmentScene(approved, 'SCN_ENV_DAY', 1);
  scene.day_or_night = 'DAY';
  const dayLock = buildApprovedEnvironmentIdentityLock(approved, scene);
  assert.match(dayLock, /day_or_night=DAY/);
  assert.match(dayLock, /approved_weather=clear/);
  scene.scene_id = 'SCN_ENV_NIGHT';
  scene.scene_number = 2;
  scene.day_or_night = 'NIGHT';
  const nightLock = buildApprovedEnvironmentIdentityLock(approved, scene);
  assert.match(nightLock, /day_or_night=NIGHT/);
  assert.match(nightLock, /approved_weather=rain/);
});

test('Shared canonical time parser resolves Burmese and English intervals consistently', () => {
  const cases: Array<[string, 'DAY' | 'NIGHT']> = [
    ['ညနေစောင်း', 'DAY'], ['မွန်းတည့်', 'DAY'], ['မွန်းလွဲ', 'DAY'],
    ['DAWN', 'DAY'], ['နေဝင်ရီတရော', 'NIGHT'], ['သန်းခေါင်ယံ', 'NIGHT'], ['DUSK', 'NIGHT'],
    ['05:00', 'DAY'], ['18:29', 'DAY'], ['18:30', 'NIGHT'], ['23:15', 'NIGHT'],
  ];
  for (const [cue, expected] of cases) assert.deepEqual(resolveCanonicalTimeOfDay(cue), [expected], cue);
});

test('Environment visual style uses dedicated art_visual_style instead of prose writing_style', () => {
  const project = createEnvironmentLockedProject();
  const mainInfo = project.story_blueprint!.main_story_info as unknown as Record<string, unknown>;
  mainInfo.art_visual_style = 'Photorealistic cinematic rendering';
  project.story_bible.writing_style = 'Literary Burmese prose';
  const draft = buildStoryBlueprintDraft(project);
  draft.writing_style = 'Literary Burmese prose';
  const approved = applyStoryBlueprintDraftToProject(project, draft, { approve: true });
  const lock = buildApprovedEnvironmentIdentityLock(approved, createEnvironmentScene(approved));
  assert.match(lock, /art_visual_style=Photorealistic cinematic rendering/);
  assert.doesNotMatch(lock, /art_visual_style=Literary Burmese prose/);
});

test('Approved Environment Identity Lock recognizes canonical weather tags and Burmese weather vocabulary', () => {
  const cases: Array<[string, string]> = [
    ['[WEATHER: CLEAR]', 'clear'],
    ['[WEATHER: OVERCAST]', 'overcast'],
    ['[WEATHER: RAIN]', 'rain'],
    ['[WEATHER: STORM]', 'storm'],
    ['[WEATHER: FOG]', 'fog'],
    ['[WEATHER: SNOW]', 'snow'],
    ['[WEATHER: WINDY]', 'wind'],
    ['မိုးမှုန်', 'rain'],
    ['မိုးရွာ', 'rain'],
    ['မိုးဖွဲ', 'rain'],
    ['မိုးသည်း', 'rain'],
    ['မိုးအုံ့', 'overcast'],
    ['မိုးခြိမ်း', 'storm'],
    ['မိုးကြိုး', 'storm'],
    ['ကြည်လင်သောကောင်းကင်', 'clear'],
    ['လျှပ်စီး', 'storm'],
    ['မြူ', 'fog'],
    ['မြူခိုး', 'fog'],
    ['မြူမှုန်', 'fog'],
    ['နှင်း', 'snow'],
    ['နှင်းမှုန်', 'snow'],
    ['ဆီးနှင်း', 'snow'],
    ['နေသာ', 'clear'],
    ['နေပူ', 'clear'],
    ['ပူပြင်း', 'clear'],
    ['တိမ်ထူ', 'overcast'],
    ['တိမ်ဖုံး', 'overcast'],
    ['တိမ်ကင်းစင်', 'clear'],
    ['လေပြင်း', 'wind'],
    ['လေအေး', 'wind'],
    ['မုန်တိုင်း', 'storm'],
    ['ခြောက်သွေ့', 'clear'],
    ['စိုစွတ်', 'rain'],
  ];
  for (const [cue, expected] of cases) {
    const project = createEnvironmentLockedProject(cue);
    const lock = buildApprovedEnvironmentIdentityLock(project, createEnvironmentScene(project));
    assert.ok(lock.includes(`approved_weather=${expected}`), `Expected ${cue} to map to ${expected}: ${lock}`);
  }
});

test('Approved Environment Identity Lock still rejects genuinely missing weather', () => {
  const project = createEnvironmentLockedProject('clear of debris');
  assert.throws(
    () => buildApprovedEnvironmentIdentityLock(project, createEnvironmentScene(project)),
    /Missing approved Blueprint weather for Scene SCN_ENV_001/
  );
});

test('Missing Approved Blueprint environment blocks Shot production rather than accepting an invented location', () => {
  const project = createEnvironmentLockedProject();
  const scene = createEnvironmentScene(project);
  scene.location = 'Unapproved fantasy palace';
  assert.throws(() => buildApprovedEnvironmentIdentityLock(project, scene), /not an approved Location ID\/name/);
  assert.throws(() => resolveShotProductionContext(project, scene), /not an approved Location ID\/name/);
});

test('Environment Identity Lock blocks weather, lighting, and visual-style drift within a Scene', () => {
  const project = createEnvironmentLockedProject();
  const scene = createEnvironmentScene(project);
  const context = resolveShotProductionContext(project, scene);
  const makeShot = (overrides: Partial<ShotRecord> = {}) => ({
    shot_id: 'SHOT_ENV_DRIFT', scene_id: scene.scene_id,
    character_ids: [...context.character_ids], dialogue_character_ids: [],
    environment: 'Old railway station, rainy night.', lighting: 'Lantern light, low-key shadows.',
    color_palette: 'Muted monochrome film noir.', first_frame_prompt: 'A rainy night at the station.',
    motion_prompt: 'The character moves through the station.', last_frame_prompt: 'The character stops beneath a lantern.',
    voice_direction: 'No dialogue.', ...overrides,
  } as unknown as ShotRecord);
  assert.throws(() => stampShotCharacterIdentityLock(makeShot({ environment: 'Old railway station in bright sunny daylight.' }), context), /weather outside|day\/night state/);
  assert.throws(() => stampShotCharacterIdentityLock(makeShot({ lighting: 'Bright fluorescent lighting.' }), context), /unapproved lighting source/);
  assert.throws(() => stampShotCharacterIdentityLock(makeShot({ color_palette: 'Anime cel-shaded saturated palette.' }), context), /unapproved art\/visual style/);
});

test('P5.2 combined Character, Voice, State, and Environment acceptance requires approved canon anchors', () => {
  const project = createEnvironmentLockedProject();
  const scene = createEnvironmentScene(project);
  const context = resolveShotProductionContext(project, scene);
  const shot = stampShotCharacterIdentityLock({
    shot_id: 'SHOT_P52_ACCEPT', scene_id: scene.scene_id,
    character_ids: [...context.character_ids], dialogue_character_ids: [],
    environment: 'Old railway station, rainy night, lantern light.', lighting: 'Lantern light.',
    color_palette: 'Film noir monochrome.', first_frame_prompt: 'The character stands in the approved rainy station.',
    motion_prompt: 'The character walks from the platform to the doorway.',
    last_frame_prompt: 'The character reaches the doorway without changing identity.',
    voice_direction: 'No dialogue.', shot_type: 'Medium Shot', camera_angle: 'Eye Level',
    camera_movement: 'Static', lens: '35mm', sound_effects: 'Rain', ambient_sound: 'Rain ambience',
    background_music: 'Low cello', negative_prompt: 'No modern objects',
    transition_continuity: {
      incoming_transition: 'Cut', outgoing_transition: 'Cut', transition_type: 'Hard Cut' as const,
      transition_timing: 'At action completion', visual_continuity: 'Preserve character and environment positions',
      audio_continuity: 'Rain ambience continues', previous_shot_id: 'SHOT_P52_PREVIOUS',
      next_shot_id: null, validated: true,
    },
  } as unknown as ShotRecord, context);
  assert.ok(shot.character_identity_lock);
  assert.match(shot.character_identity_lock, /CANONICAL CHARACTER IDENTITY LOCK/);
  assert.match(shot.environment, /APPROVED ENVIRONMENT IDENTITY LOCK/);
  assert.ok(context.provenance?.blueprint_content_hash);
  assert.match(context.voice_identity_lock, /APPROVED VOICE IDENTITY LOCK/);
  assert.match(shot.voice_direction, /APPROVED VOICE IDENTITY LOCK/);
  assert.match(shot.first_frame_prompt, /APPROVED ENVIRONMENT IDENTITY LOCK/);

  const previousScene = { ...scene, scene_id: 'SCN_P52_PREVIOUS', scene_number: 1 };
  project.scenes.push(previousScene, scene);
  project.shots.push({
    shot_id: 'SHOT_P52_PREVIOUS', scene_id: previousScene.scene_id, shot_number: 1,
    approval_status: 'approved', character_ids: [...context.character_ids],
  } as unknown as ShotRecord);
  const characterId = context.character_ids[0];
  assert.ok(characterId);
  const characterState = (stateId: string, physical: string, clothing: string, expression: string) => ({
    state_id: stateId, character_id: characterId, character_name: 'Approved Character',
    environment_id: 'ENV_P52', position: 'platform', body_orientation: 'facing doorway',
    pose: 'standing', clothing, appearance: 'approved appearance', facial_expression: expression,
    held_prop_ids: [], physical_condition: physical, present_in_environment: true,
  });
  project.cinematic_intelligence = {
    ...(project.cinematic_intelligence ?? {}),
    frame_states: [
      {
        frame_state_id: 'FRAME_P52_PREVIOUS_END', shot_id: 'SHOT_P52_PREVIOUS',
        scene_id: previousScene.scene_id, frame_role: 'end', environment_id: 'ENV_P52',
        lighting_conditions: 'Lantern light', camera_framing: 'medium',
        character_states: [characterState('STATE_P52_PREV', 'wounded arm', 'rain-soaked coat', 'afraid')],
        prop_states: [], door_states: {}, must_remain_present_objects: [],
      },
      {
        frame_state_id: 'FRAME_P52_TARGET_START', shot_id: shot.shot_id,
        scene_id: scene.scene_id, frame_role: 'start', environment_id: 'ENV_P52',
        lighting_conditions: 'Lantern light', camera_framing: 'medium',
        character_states: [characterState('STATE_P52_TARGET', 'healthy', 'dry coat', 'calm')],
        prop_states: [], door_states: {}, must_remain_present_objects: [],
      },
    ],
  } as NonNullable<typeof project.cinematic_intelligence>;
  const stateGate = validateShotForAutomation({ ...shot, shot_number: 2 } as ShotRecord, project);
  assert.equal(stateGate.valid, false);
  assert.ok(stateGate.reasons.some((reason) => /Character state continuity/.test(reason)));
});


test('explicit Production visual-style overrides supersede Blueprint art style while Auto remains strict', () => {
  const project = createApprovedBlueprintProject();
  const canonical = resolveApprovedCanonContext(project).character_architecture[0];
  const scene: SceneRecord = {
    scene_id: 'SCN_STYLE_OVERRIDE', scene_number: 1, source_chapter_id: 'CH_001',
    source_part_id: null, scene_title: 'Style override', location: 'Yangon',
    interior_or_exterior: 'EXT', day_or_night: 'NIGHT',
    characters: [canonical.name], character_ids: [canonical.character_id],
    action: 'The character walks through the old street.', dialogue: [],
    emotional_tone: 'Tense', scene_description: 'An old Yangon street at night.',
    approval_status: 'approved', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
  };
  const shot: ShotRecord = {
    shot_id: 'SHOT_STYLE_OVERRIDE', scene_id: scene.scene_id, shot_number: 1,
    shot_duration: '5s', shot_type: 'Wide Shot', camera_angle: 'Eye Level',
    camera_movement: 'Slow Push', lens: '35mm', composition: 'Centered',
    character_position: 'Center frame', character_action: 'Walks forward',
    facial_expression: 'Focused', environment: 'Yangon alley at night',
    lighting: 'Lantern light', color_palette: 'Deep navy and amber',
    first_frame_prompt: 'Anime style, a wide cinematic opening frame under lantern light at night.',
    last_frame_prompt: 'Anime style, the character reaches the old doorway under lantern light at night.',
    motion_prompt: 'Anime style motion, the character walks forward with measured steps at night.',
    dialogue: '', voice_direction: 'Silent scene; no spoken dialogue.',
    sound_effects: 'Soft footsteps', ambient_sound: 'Quiet city ambience',
    background_music: 'Low strings', negative_prompt: 'No modern objects',
    continuity_notes: '', character_ids: [canonical.character_id], updated_at: '2026-01-01T00:00:00Z',
  };
  project.visualStyleConfig = {
    ...project.visualStyleConfig!, animationType: 'Auto', animationStyle: 'Auto', artStyle: 'Anime',
  };
  const overrideContext = resolveShotProductionContext(project, scene);
  assert.match(overrideContext.environment_identity_lock ?? '', /style_authority=USER_OVERRIDE/);
  assert.doesNotThrow(() => stampShotCharacterIdentityLock(shot, overrideContext));

  const autoProject = structuredClone(project);
  autoProject.visualStyleConfig = {
    ...autoProject.visualStyleConfig!, animationType: 'Auto', animationStyle: 'Auto', artStyle: 'Auto',
  };
  const autoContext = resolveShotProductionContext(autoProject, scene);
  assert.match(autoContext.environment_identity_lock ?? '', /style_authority=APPROVED_BLUEPRINT/);
  assert.throws(() => stampShotCharacterIdentityLock(shot, autoContext), /unapproved art\/visual style/);
});
