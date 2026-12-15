import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyProject } from './studioEngine';
import { applyNovelOutlineDraftToProject, buildInitialNovelOutlineDraft } from './novelOutlineEngine';
import { deriveNovelDashboardSummary } from './novelDashboardViewModel';
import {
  applyGeneratedStoryBlueprint,
  buildBlueprintFromProjectFields,
} from './blueprintEngine';
import {
  applyStoryBlueprintDraftToProject,
  buildStoryBlueprintDraft,
  createEmptyBlueprintCharacterDraft,
  createEmptyBlueprintLocationDraft,
  createEmptyBlueprintObjectDraft,
  createEmptyBlueprintRuleDraft,
  resolveStoryBlueprintGateState,
  validateStoryBlueprintDraft,
} from './storyBlueprintDraft';

function seedProjectWithOutline() {
  const project = createEmptyProject('PROJECT_BP_01', 'မိုးသက်လေနှင်');
  project.story_input.raw_idea = 'ရန်ကုန်မြို့ဟောင်းက စာကြည့်တိုက်ဟောင်းထဲမှာ ပျောက်ဆုံးနေတဲ့ မှတ်တမ်းစာအုပ်တစ်အုပ်ကို ရှာဖွေတဲ့ လျှို့ဝှက်ဇာတ်လမ်း။';
  project.story_input.central_conflict = 'မိသားစုဂုဏ်သိက္ခာနှင့် အမှန်တရားကြား ရွေးချယ်ရခြင်း';
  project.story_input.planned_ending = 'အမှန်တရားပေါ်ပေါက်ပြီး မိသားစုပြန်လည်သင့်မြတ်ခြင်း';

  const outlineDraft = buildInitialNovelOutlineDraft(project);
  outlineDraft.title = 'မိုးသက်လေနှင်';
  outlineDraft.premise = project.story_input.raw_idea;
  outlineDraft.central_conflict = project.story_input.central_conflict;
  outlineDraft.planned_ending = project.story_input.planned_ending;

  const outlined = applyNovelOutlineDraftToProject(project, outlineDraft, {
    approve: false,
    sourceTag: 'USER INPUT',
  });
  const blueprint = buildBlueprintFromProjectFields(outlined);
  (blueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.';
  outlined.story_blueprint = blueprint;
  return outlined;
}

test('buildStoryBlueprintDraft populates Story Bible, Characters, Locations, Rules, Objects cleanly', () => {
  const outlined = seedProjectWithOutline();
  const draft = buildStoryBlueprintDraft(outlined);

  assert.equal(draft.title, 'မိုးသက်လေနှင်');
  assert.ok(draft.premise.includes('စာကြည့်တိုက်'));
  assert.ok(draft.central_conflict.includes('အမှန်တရား'));
  assert.ok(draft.planned_ending.includes('ပြန်လည်သင့်မြတ်'));
  assert.ok(draft.characters.length >= 1);
});

test('validateStoryBlueprintDraft flags missing required fields and zero chapters', () => {
  const outlined = seedProjectWithOutline();
  const draft = buildStoryBlueprintDraft(outlined);
  draft.title = '';
  draft.characters = [];

  const invalid = validateStoryBlueprintDraft(draft, 0);
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.length >= 3);
});

test('applyStoryBlueprintDraftToProject rejects dangling character relationships before saving a draft', () => {
  const outlined = seedProjectWithOutline();
  const sourceCharacter = outlined.characters[0];
  sourceCharacter.current_state.relationships = [
    {
      target_character_id: 'CHAR_MISSING',
      target_character_name: 'Missing Character',
      relation_type: 'friend',
      dynamic_notes: 'Unresolved reference',
    },
  ];
  const draft = buildStoryBlueprintDraft(outlined);
  assert.throws(
    () => applyStoryBlueprintDraftToProject(outlined, draft, { approve: false }),
    /references missing character/
  );
  assert.equal(outlined.story_blueprint?.status, 'under_review');
});

test('applyStoryBlueprintDraftToProject supports draft save (under_review) and full approval ready for Page 02', () => {
  const outlined = seedProjectWithOutline();
  const draft = buildStoryBlueprintDraft(outlined);

  const extraChar = createEmptyBlueprintCharacterDraft(draft.characters);
  extraChar.name = 'ဒေါ်ခင်မေ';
  extraChar.role = 'Mentor';
  draft.characters.push(extraChar);

  const extraLoc = createEmptyBlueprintLocationDraft(draft.locations);
  extraLoc.name = 'ရန်ကုန်မြို့ဟောင်း စာကြည့်တိုက်';
  extraLoc.atmosphere = 'တိတ်ဆိတ်ငြိမ်သက်';
  draft.locations.push(extraLoc);

  const extraRule = createEmptyBlueprintRuleDraft(draft.world_rules);
  extraRule.title = 'မိသားစုစည်းကမ်း';
  extraRule.description = 'မှတ်တမ်းခန်းထဲသို့ ညဘက်မဝင်ရ';
  draft.world_rules.push(extraRule);

  const extraObj = createEmptyBlueprintObjectDraft(draft.important_objects);
  extraObj.name = 'ကြေးသော့ဟောင်း';
  extraObj.significance = 'လျှို့ဝှက်သေတ္တာဖွင့်ရန်';
  draft.important_objects.push(extraObj);

  // 1) Save Draft (must NOT mark blueprint approved yet)
  const savedDraftProject = applyStoryBlueprintDraftToProject(outlined, draft, {
    approve: false,
    sourceTag: 'USER INPUT',
  });
  assert.equal(savedDraftProject.story_blueprint?.status, 'under_review');
  assert.equal(savedDraftProject.workflow.architecture_approved, false);
  assert.equal(savedDraftProject.workflow.current_stage, 'story_blueprint_review');
  assert.ok(savedDraftProject.characters.some((c) => c.character_name === 'ဒေါ်ခင်မေ'));
  assert.ok(
    savedDraftProject.world.locations.some(
      (l) => l.name === 'ရန်ကုန်မြို့ဟောင်း စာကြည့်တိုက်'
    )
  );
  assert.ok(savedDraftProject.world.rules.some((r) => r.title === 'မိသားစုစည်းကမ်း'));
  assert.ok(savedDraftProject.world.important_objects.some((o) => o.name === 'ကြေးသော့ဟောင်း'));

  // 2) Approve Blueprint -> transitions smoothly to Page 02 Ready State
  const approvedProject = applyStoryBlueprintDraftToProject(savedDraftProject, draft, {
    approve: true,
    sourceTag: 'USER INPUT',
  });
  assert.equal(approvedProject.story_blueprint?.status, 'approved');
  assert.equal(approvedProject.workflow.architecture_approved, true);
  assert.equal(approvedProject.workflow.outline_approved, true);
  assert.equal(approvedProject.workflow.current_stage, 'ready_to_write');
  assert.ok((approvedProject.story_memory.character_memory?.length ?? 0) >= 2);

  const dashSummary = deriveNovelDashboardSummary(approvedProject);
  assert.equal(dashSummary.blueprintApproved, true);
  assert.equal(dashSummary.isBlueprintReviewReady, false);
  assert.equal(dashSummary.progressPercent, 40);
  assert.equal(dashSummary.statusLabel, 'အခန်းရေးသားရန် အသင့်');
});

test('Step 1.6 preserves separated appearance/clothing/visual_identity_notes and isolates unapproved edits from approved canon', () => {
  const outlined = seedProjectWithOutline();
  const initialDraft = buildStoryBlueprintDraft(outlined);
  initialDraft.characters[0].appearance = 'အရပ်ရှည်၊ မျက်လုံးနက်၊ ဘယ်ဘက်မျက်ခုံးအမာရွတ်';
  initialDraft.characters[0].clothing = 'မီးခိုးရောင် ရှမ်းဘောင်းဘီနှင့် လက်ရှည်အင်္ကျီ';
  initialDraft.characters[0].visual_identity_notes = '1998 film noir lantern contrast';

  const approvedProj = applyStoryBlueprintDraftToProject(outlined, initialDraft, { approve: true });
  const approvedVerId = approvedProj.story_blueprint?.approved_version_id;
  const approvedHash = approvedProj.story_blueprint?.approved_content_hash;
  assert.ok(approvedVerId);
  assert.ok(approvedHash);

  const reloadedDraft = buildStoryBlueprintDraft(approvedProj);
  assert.equal(
    reloadedDraft.characters[0].appearance,
    'အရပ်ရှည်၊ မျက်လုံးနက်၊ ဘယ်ဘက်မျက်ခုံးအမာရွတ်'
  );
  assert.equal(
    reloadedDraft.characters[0].clothing,
    'မီးခိုးရောင် ရှမ်းဘောင်းဘီနှင့် လက်ရှည်အင်္ကျီ'
  );
  assert.equal(reloadedDraft.characters[0].visual_identity_notes, '1998 film noir lantern contrast');

  // Mutate unapproved draft without approving
  reloadedDraft.characters[0].clothing = 'အနီရောင် ဂျာကင်အသစ်';
  reloadedDraft.title = 'Unapproved Working Draft';
  const afterDraft = applyStoryBlueprintDraftToProject(approvedProj, reloadedDraft, {
    approve: false,
  });

  // Approved canon pointer and canon entry remain intact
  assert.equal(afterDraft.story_blueprint?.approved_version_id, approvedVerId);
  assert.equal(afterDraft.story_blueprint?.approved_content_hash, approvedHash);
  const canonEntry = afterDraft.story_blueprint?.versions?.find(
    (v) => v.version_id === approvedVerId
  );
  assert.equal(canonEntry?.main_story_info.title, 'မိုးသက်လေနှင်');
  assert.equal(
    canonEntry?.character_architecture[0].clothing,
    'မီးခိုးရောင် ရှမ်းဘောင်းဘီနှင့် လက်ရှည်အင်္ကျီ'
  );
});

test('resolveStoryBlueprintGateState strictly locks fresh outline projects until AI blueprint generation, while keeping Canon and migration projects unlocked', () => {
  const outlined = seedProjectWithOutline();
  const lockedState = resolveStoryBlueprintGateState(outlined);
  assert.equal(lockedState.isLockedBeforeAiGenerate, true);
  assert.equal(lockedState.isUnlocked, false);
  assert.equal(lockedState.hasAiGenerated, false);

  const generatedProj = applyGeneratedStoryBlueprint(
    outlined,
    buildBlueprintFromProjectFields(outlined, { source_tag: 'AI GENERATED' })
  );
  const unlockedByAi = resolveStoryBlueprintGateState(generatedProj);
  assert.equal(unlockedByAi.isLockedBeforeAiGenerate, false);
  assert.equal(unlockedByAi.isUnlocked, true);
  assert.equal(unlockedByAi.hasAiGenerated, true);

  const migrationProj = seedProjectWithOutline();
  if (migrationProj.story_blueprint) {
    migrationProj.story_blueprint.migration_review_required = true;
  }
  const unlockedByMigration = resolveStoryBlueprintGateState(migrationProj);
  assert.equal(unlockedByMigration.isUnlocked, true);
  assert.equal(unlockedByMigration.isMigrationReview, true);

  const approvedProj = applyStoryBlueprintDraftToProject(
    outlined,
    buildStoryBlueprintDraft(outlined),
    { approve: true }
  );
  const unlockedByCanon = resolveStoryBlueprintGateState(approvedProj);
  assert.equal(unlockedByCanon.isUnlocked, true);
  assert.equal(unlockedByCanon.isApproved, true);
});

test('Approved Blueprint stores and reloads the exact CharacterRecord voice profile without legacy drift', () => {
  const outlined = seedProjectWithOutline();
  const voiceProfile = {
    pitch: 'low-mid',
    timbre: 'warm, slightly husky',
    resonance: 'chest-focused',
    speaking_pace: 'measured, 118 wpm',
    accent_and_dialect: 'Yangon Burmese',
    articulation: 'precise consonants',
    emotional_baseline: 'restrained and observant',
    vocal_signature: 'soft descending phrase endings',
    consistency_constraints: ['Keep pitch stable', 'Do not imitate other characters'],
  } satisfies NonNullable<typeof outlined.characters[0]['identity']['voice_profile']>;
  outlined.characters[0].identity.voice_profile = structuredClone(voiceProfile);

  const draft = buildStoryBlueprintDraft(outlined);
  assert.deepEqual(draft.characters[0].voice_profile, voiceProfile);

  const approved = applyStoryBlueprintDraftToProject(outlined, draft, { approve: true });
  const approvedVersionId = approved.story_blueprint?.approved_version_id;
  assert.ok(approvedVersionId);
  const approvedVersion = approved.story_blueprint?.versions?.find(
    (version) => version.version_id === approvedVersionId
  );
  const approvedCharacter = approvedVersion?.character_architecture[0] as
    | { voice_profile?: typeof voiceProfile }
    | undefined;
  assert.deepEqual(approvedCharacter?.voice_profile, voiceProfile);

  // A later mutable profile edit must not rewrite or replace approved voice canon.
  approved.characters[0].identity.voice_profile = {
    ...voiceProfile,
    pitch: 'high',
    accent_and_dialect: 'Unapproved alternate accent',
  };
  const mutableBlueprintEntry = approved.story_blueprint?.character_architecture[0] as
    | { voice_profile?: typeof voiceProfile }
    | undefined;
  if (mutableBlueprintEntry) {
    mutableBlueprintEntry.voice_profile = {
      ...voiceProfile,
      pitch: 'unapproved mirror mutation',
    };
  }
  const reloadedDraft = buildStoryBlueprintDraft(approved);
  assert.deepEqual(reloadedDraft.characters[0].voice_profile, voiceProfile);
});

test('Blueprint reload does not infer an omitted approved voice profile from mutable legacy data', () => {
  const outlined = seedProjectWithOutline();
  const draft = buildStoryBlueprintDraft(outlined);
  const targetCharacter = outlined.characters.find(
    (character) => character.character_id === draft.characters[0].character_id
  );
  assert.ok(targetCharacter, 'the Blueprint character must resolve to its stable Character ID');
  targetCharacter.identity.voice_profile = {
    pitch: 'medium',
    timbre: 'clear',
    resonance: 'balanced',
    speaking_pace: 'steady',
    accent_and_dialect: 'Yangon Burmese',
    articulation: 'crisp',
    emotional_baseline: 'calm',
    vocal_signature: 'even cadence',
    consistency_constraints: [],
  };

  delete draft.characters[0].voice_profile;
  const approved = applyStoryBlueprintDraftToProject(outlined, draft, { approve: true });
  const approvedCharacter = approved.characters.find(
    (character) => character.character_id === draft.characters[0].character_id
  );
  assert.ok(targetCharacter.identity.voice_profile, 'the mutable legacy profile must exist for this regression');
  assert.equal(approvedCharacter?.identity.voice_profile, undefined);
  assert.equal(buildStoryBlueprintDraft(approved).characters[0].voice_profile, undefined);
});

