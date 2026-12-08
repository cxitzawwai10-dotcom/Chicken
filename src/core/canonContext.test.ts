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


test('canonical scene character IDs are exact, fail closed, and lock identity across all three prompt boxes', () => {
  const project = createApprovedBlueprintProject();
  const canonical = resolveApprovedCanonContext(project).character_architecture[0];
  const scene: SceneRecord = {
    scene_id: 'SCN_IDENTITY_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Identity Lock Test',
    location: 'Yangon',
    interior_or_exterior: 'EXT',
    day_or_night: 'NIGHT',
    characters: [canonical.name],
    action: 'The character turns toward the lantern.',
    dialogue: [{ character: canonical.name, line: 'မင်္ဂလာပါ။' }],
    emotional_tone: 'Tense',
    scene_description: 'Rainy street under amber light.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const stampedScene = stampSceneCanonicalCharacterIds(project, scene);
  assert.deepEqual(stampedScene.character_ids, [canonical.character_id]);
  assert.equal(stampedScene.dialogue[0].character_id, canonical.character_id);

  const context = resolveShotProductionContext(project, stampedScene);
  assert.deepEqual(context.character_ids, [canonical.character_id]);
  assert.deepEqual(context.dialogue_character_ids, [canonical.character_id]);
  assert.match(context.character_identity_lock, new RegExp(canonical.character_id));
  assert.match(context.character_identity_lock, /IMMUTABLE APPEARANCE/);

  const shot = {
    first_frame_prompt: 'First frame',
    motion_prompt: 'Motion',
    last_frame_prompt: 'Last frame',
  } as ShotRecord;
  const locked = stampShotCharacterIdentityLock(shot, context);
  assert.deepEqual(locked.character_ids, [canonical.character_id]);
  assert.deepEqual(locked.dialogue_character_ids, [canonical.character_id]);
  assert.equal(locked.character_identity_lock, context.character_identity_lock);
  for (const prompt of [locked.first_frame_prompt, locked.motion_prompt, locked.last_frame_prompt]) {
    assert.ok(prompt.includes('[CANONICAL CHARACTER IDENTITY LOCK'));
    assert.ok(prompt.includes(canonical.character_id));
  }

  const unknown = { ...scene, characters: ['Unknown Character'], dialogue: [] };
  assert.throws(() => stampSceneCanonicalCharacterIds(project, unknown), /Unknown character/);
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
