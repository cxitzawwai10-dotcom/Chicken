import test from 'node:test';
import assert from 'node:assert/strict';
import {
  approveStoryBlueprintTransaction,
  applyGeneratedStoryBlueprint,
  buildBlueprintFromProjectFields,
  detectStaleArtifactsAgainstCanon,
  rejectStoryBlueprintTransaction,
  restoreBlueprintVersionTransaction,
  saveCompleteStoryBlueprintDraft,
  syncBlueprintToProjectCore,
  updateBlueprintSectionTransaction,
  validateBlueprintReferenceIntegrity,
  normalizeBlueprintSceneTimeCanon,
  resolveCanonicalTimeOfDay,
  validateBlueprintReadyForApproval,
  generateBlueprintDraftWithCanonRepair,
} from './blueprintEngine';
import { computeBlueprintContentHash, resolveApprovedBlueprintVersion } from './blueprintHash';
import { buildApprovedEnvironmentIdentityLock } from './canonContext';
import { validateApprovedNovelSnapshotForProcess02Sync } from './twoStageProcess';
import { BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES, BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES, BLUEPRINT_SCENE_TIME_CANON_SCHEMA, BLUEPRINT_CHAPTER_OUTLINES_SECTION_TIME_SCHEMA, PROCESS02_SCENE_TIME_CANON_SCHEMA } from './ai/studioAiClient';
import { initializeContinuityMemoryFromBlueprint } from './continuityMemoryEngine';
import {
  applyCompleteNovelEditsTransaction,
  buildNovelExport,
  canGeneratePart,
  createBlankScene,
  createBlankShot,
  createEmptyProject,
  normalizeProject,
} from './studioEngine';
import { resolveCharacterDisplayName } from './types';
import type { NovelProject, SceneRecord } from './types';
import {
  STORY_IDEAS_SCHEMA,
  STORY_CONCEPT_SCHEMA,
  MACRO_OUTLINE_SCHEMA,
  SINGLE_CHAPTER_OUTLINE_SCHEMA,
  FULL_STORY_BLUEPRINT_SCHEMA,
} from './ai/schemas';

function seedReadyBlueprintProject(): NovelProject {
  const project = createEmptyProject('PROJECT_BP_TEST', 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
  project.project.genre = ['Mystery', 'Noir'];
  project.story_input = {
    ...project.story_input,
    title: 'မိုးနှောင်းရွာသော ရန်ကုန်ည',
    raw_idea: '၁၉၉၈ ရန်ကုန်တွင် ၁၉၇၂ ဖလင်လိပ် R-72 ကို ရှာဖွေခြင်း',
    genre: 'Mystery, Noir',
    setting_and_era: '၁၉၉၈ ရန်ကုန်',
    theme: 'အမှန်တရား',
    central_conflict: 'ဖလင်လိပ်ကို ဖျက်ဆီးလိုသူများနှင့် ထိန်းသိမ်းသူများ၏ ပဋိပက္ခ',
    planned_ending: 'ရုံဟောင်းတွင် ဖလင်လိပ်ကို ပြသနိုင်ခြင်း',
    target_chapters: 3,
  };
  project.story_bible = {
    ...project.story_bible,
    premise: project.story_input.raw_idea,
    theme: ['အမှန်တရား'],
    tone: 'Noir Atmospheric',
    point_of_view: 'Third-person limited',
    writing_style: 'မြန်မာစာပေဟန်',
    central_conflict: project.story_input.central_conflict,
    beginning_arc: 'ဖလင်ဘူးတွေ့ရှိခြင်း',
    development_arc: 'သဲလွန်စရှာခြင်း',
    climax_arc: 'ရုံဟောင်းထိပ်တိုက်တွေ့မှု',
    planned_ending: project.story_input.planned_ending,
    major_revelations: ['R-72 သည် ၁၉၇၂ ခုနှစ် သက်သေဖြစ်သည်'],
  };
  project.characters = [
    {
      character_id: 'CHAR_001',
      character_name: 'ကိုသက်နိုင်',
      identity: {
        age: '34',
        role: 'Protagonist',
        appearance: 'မျက်မှန်ဘောင်မဲတပ်သူ',
        personality: 'တည်ငြိမ်စူးစမ်းတတ်သူ',
        backstory: 'ဖလင်ပြုပြင်သူ',
        speech_pattern: 'တိုတိုတုတ်တုတ်',
        arc_goal: 'အမှန်တရားဖော်ထုတ်ရန်',
      },
      current_state: {
        location_id: 'LOC_001',
        location_name: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
        physical_condition: 'ကျန်းမာ',
        emotional_condition: 'သိလိုစိတ်ပြင်းပြ',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: 'မိုးကာအင်္ကျီအညို',
      },
      state_history: [],
    },
    {
      character_id: 'CHAR_002',
      character_name: 'မေသူဇာ',
      identity: {
        age: '27',
        role: 'Deuteragonist',
        appearance: 'ဆံပင်ဂုတ်ဝဲ',
        personality: 'ထက်မြက်သူ',
        backstory: 'သတင်းစာတိုက်သုတေသီ',
        speech_pattern: 'တိကျပြတ်သားသူ',
        arc_goal: 'အဘိုး၏ မှတ်တမ်းရှာဖွေရန်',
      },
      current_state: {
        location_id: 'LOC_002',
        location_name: 'ဗိုလ်တထောင် သတင်းစာတိုက်',
        physical_condition: 'ကျန်းမာ',
        emotional_condition: 'သတိဝီရိယရှိ',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: 'နံ့သာရောင် ပိတ်အင်္ကျီ',
      },
      state_history: [],
    },
  ];
  project.world = {
    status: 'draft',
    era_and_geography: '၁၉၉၈ ရန်ကုန်',
    social_context: 'မိုးရာသီ ညနေခင်း',
    rules: [
      {
        rule_id: 'RULE_001',
        title: 'Analog Era',
        description: 'စမတ်ဖုန်း မရှိသေးပါ',
        scope: 'technology',
      },
    ],
    locations: [
      {
        location_id: 'LOC_001',
        name: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
        atmosphere: 'စာရွက်ဟောင်းနံ့',
        visual_details: 'သစ်သားစင်ဟောင်းများ',
        story_significance: 'ဖလင်တွေ့ရာနေရာ',
      },
      {
        location_id: 'LOC_002',
        name: 'ဗိုလ်တထောင် သတင်းစာတိုက်',
        atmosphere: 'မင်နံ့နှင့် မိုးသံ',
        visual_details: 'သတင်းစာဖိုင်တွဲစင်များ',
        story_significance: 'မေသူဇာ အလုပ်ခန်း',
      },
    ],
    important_objects: [
      {
        object_id: 'OBJ_001',
        name: 'Reel R-72',
        description: '၁၉၇၂ ဖလင်လိပ်',
        current_owner_id: 'CHAR_001',
        current_location_id: 'LOC_001',
        narrative_role: 'အဓိကသက်သေ',
      },
    ],
  };
  project.chapter_outline = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'ဖလင်ဘူးဟောင်း',
      objective: 'ကိုသက်နိုင် ဖလင်ဘူးကို တွေ့ရှိခြင်း',
      key_turning_point: 'R-72 ပေါ်က ပုံရိပ်တွေ့ခြင်း',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'စာအုပ်ဆိုင်',
          narrative_objective: 'R-72 ဝယ်ယူခြင်း',
          expected_characters: ['ကိုသက်နိုင်'],
          location_id: 'LOC_001',
        },
      ],
      characters_involved: ['ကိုသက်နိုင်'],
      location: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
      locations_used: ['ပန်းဆိုးတန်း စာအုပ်ဆိုင်'],
      status: 'not_started',
      approval_status: 'not_required',
    },
    {
      chapter_id: 'CH_002',
      chapter_number: 2,
      title: 'သတင်းစာတိုက်မှတ်တမ်း',
      objective: 'မေသူဇာ မှတ်တမ်းဖိုင်များ စစ်ဆေးခြင်း',
      key_turning_point: 'မေသူဇာ သဲလွန်စရခြင်း',
      estimated_parts_count: 1,
      planned_parts: [
        {
          part_number: 1,
          title: 'သုတေသနခန်း',
          narrative_objective: 'မှတ်တမ်းဟောင်းရှာခြင်း',
          expected_characters: ['မေသူဇာ'],
          location_id: 'LOC_002',
        },
      ],
      characters_involved: ['မေသူဇာ'],
      location: 'ဗိုလ်တထောင် သတင်းစာတိုက်',
      locations_used: ['ဗိုလ်တထောင် သတင်းစာတိုက်'],
      status: 'not_started',
      approval_status: 'not_required',
    },
  ];
  project.story_blueprint = buildBlueprintFromProjectFields(project);
  (project.story_blueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Live-action photorealistic film-noir cinema, 35mm anamorphic camera aesthetic, warm tungsten lantern lighting, and a muted amber-charcoal palette.';
  return project;
}

test('validateBlueprintReferenceIntegrity accepts valid canon and rejects duplicate IDs and dangling references', () => {
  const valid = structuredClone(seedReadyBlueprintProject().story_blueprint!);
  assert.equal(validateBlueprintReferenceIntegrity(valid).valid, true);

  const duplicate = structuredClone(valid);
  duplicate.world_building.locations[1].location_id = duplicate.world_building.locations[0].location_id;
  assert.ok(
    validateBlueprintReferenceIntegrity(duplicate).errors.some((error) => error.includes('duplicate identifier'))
  );

  const dangling = structuredClone(valid);
  dangling.character_architecture[0].relationships = [
    { target_character_id: 'CHAR_MISSING', target_name: 'Unknown', dynamic: 'friend' },
  ];
  dangling.world_building.important_objects[0].current_owner_id = 'CHAR_MISSING';
  dangling.world_building.important_objects[0].current_location_id = 'LOC_MISSING';
  dangling.chapter_outlines[0].planned_parts[0].location_id = 'LOC_MISSING';
  dangling.ending_architecture.final_character_states[0].character_id = 'CHAR_MISSING';
  const result = validateBlueprintReferenceIntegrity(dangling);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some((error) => error.includes('relationships')));
  assert.ok(result.errors.some((error) => error.includes('owner')));
  assert.ok(result.errors.some((error) => error.includes('location')));
  assert.ok(result.errors.some((error) => error.includes('Ending architecture')));
});

test('Blueprint approval fails closed on invalid Canon references without mutating the source project', () => {
  const project = seedReadyBlueprintProject();
  project.story_blueprint!.world_building.important_objects[0].current_owner_id = 'CHAR_MISSING';
  const originalStatus = project.story_blueprint!.status;
  assert.throws(
    () => approveStoryBlueprintTransaction(project, 'Invalid reference must not commit'),
    /references missing owner/
  );
  assert.equal(project.story_blueprint!.status, originalStatus);
  assert.equal(project.story_blueprint!.approved_version_id, null);
});

test('generated and edited Blueprint transactions reject invalid references before returning a project', () => {
  const project = seedReadyBlueprintProject();
  const generatedPayload = buildBlueprintFromProjectFields(project);
  generatedPayload.character_architecture[0].relationships = [
    { target_character_id: 'CHAR_MISSING', target_name: 'Missing', dynamic: 'friend' },
  ];
  assert.throws(
    () => applyGeneratedStoryBlueprint(project, generatedPayload),
    /Generated Blueprint failed Canon reference validation/
  );

  const editedCharacters = structuredClone(project.story_blueprint!.character_architecture);
  editedCharacters[0].relationships = [
    { target_character_id: 'CHAR_MISSING', target_name: 'Missing', dynamic: 'friend' },
  ];
  assert.throws(
    () => updateBlueprintSectionTransaction(project, 'character_architecture', editedCharacters),
    /Blueprint section update failed Canon reference validation/
  );
});

test('Draft isolation preserves approved BVER_001 canon during BVER_002 edits, rejection, and restore', () => {
  const base = seedReadyBlueprintProject();
  const approved = approveStoryBlueprintTransaction(base, 'Initial Canon');
  const v1Id = approved.story_blueprint!.approved_version_id;
  const v1Hash = approved.story_blueprint!.approved_content_hash;
  assert.ok(v1Id);
  assert.ok(v1Hash);
  assert.equal(resolveApprovedBlueprintVersion(approved.story_blueprint)?.version_id, v1Id);

  // Edit draft v2 premise
  const editedMain = {
    ...approved.story_blueprint!.main_story_info,
    premise: 'UNAPPROVED DRAFT PREMISE v2',
  };
  const draft2 = updateBlueprintSectionTransaction(approved, 'main_story_info', editedMain, {
    reason: 'Testing draft isolation',
  });

  // Top-level working draft reflects v2, while active canon pointer & story_bible stay pinned to BVER_001!
  assert.equal(draft2.story_blueprint!.current_version_number, 2);
  assert.equal(draft2.story_blueprint!.main_story_info.premise, 'UNAPPROVED DRAFT PREMISE v2');
  assert.equal(draft2.story_blueprint!.approved_version_id, v1Id);
  assert.equal(draft2.story_blueprint!.approved_content_hash, v1Hash);
  assert.equal(resolveApprovedBlueprintVersion(draft2.story_blueprint)?.version_id, v1Id);
  assert.equal(draft2.story_bible.premise, base.story_bible.premise);

  // Rejecting draft v2 preserves BVER_001 canon pointer intact
  const rejected = rejectStoryBlueprintTransaction(draft2, 'Keep v1 instead');
  assert.equal(rejected.story_blueprint!.approved_version_id, v1Id);
  assert.equal(rejected.story_blueprint!.approved_content_hash, v1Hash);
  assert.equal(resolveApprovedBlueprintVersion(rejected.story_blueprint)?.version_id, v1Id);

  // Restoring BVER_001 creates BVER_003 draft without deleting BVER_001
  const restored = restoreBlueprintVersionTransaction(rejected, v1Id!);
  assert.equal(restored.story_blueprint!.current_version_number, 3);
  assert.equal(restored.story_blueprint!.approved_version_id, v1Id);
  assert.equal(restored.story_blueprint!.versions.length, 3);

  // Idempotent re-approval with identical hash does NOT create a duplicate version
  const reapprovedSame = approveStoryBlueprintTransaction(approved, 'Re-approve identical');
  assert.equal(reapprovedSame.story_blueprint!.versions.length, 1);
});

test('detectStaleArtifactsAgainstCanon performs visual-only, entity-scoped, and causal stale detection', () => {
  let proj = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Canon v1');
  const v1 = resolveApprovedBlueprintVersion(proj.story_blueprint)!;

  // Mark both CH_001 and CH_002 as approved from v1, and attach Scene/Shot provenance from v1
  proj.chapters = proj.chapters.map((ch) => ({
    ...ch,
    approval_status: 'approved',
    chapter_lifecycle_status: 'APPROVED',
    source_blueprint_version: v1.version_number,
    source_blueprint_version_id: v1.version_id,
    source_blueprint_hash: v1.content_hash,
    parts: [
      {
        part_id: `${ch.chapter_id}_PART_001`,
        part_number: 1,
        title: ch.title,
        narrative_objective: ch.objective,
        version_id: 'VER_1',
        version_number: 1,
        status: 'approved',
        approval_status: 'approved',
        novel_text: `${ch.title} prose text`,
        opening_state: 'start',
        ending_state: 'end',
        part_summary: 'summary',
        estimated_length: '500 words',
        continuity_report: { status: 'passed', checked_at: null, issues: [] },
        quality_report: {
          score: 90,
          status: 'evaluated',
          overall_result: 'GOOD',
          strengths: [],
          weaknesses: [],
          required_corrections: [],
          optional_improvements: [],
        },
        memory_update_proposal: {
          new_facts: [],
          character_changes: [],
          timeline_events: [],
          plot_thread_changes: [],
          location_changes: [],
          object_changes: [],
        },
        approved_at: v1.created_at,
        versions: [],
      },
    ],
  }));

  const sc1 = {
    ...createBlankScene(proj, 'CH_001'),
    scene_id: 'SCENE_001',
    location: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
    characters: ['ကိုသက်နိုင်'],
    source_blueprint_version: v1.version_number,
    source_blueprint_version_id: v1.version_id,
    source_blueprint_hash: v1.content_hash,
  };
  const sc2 = {
    ...createBlankScene(proj, 'CH_002'),
    scene_id: 'SCENE_002',
    location: 'ဗိုလ်တထောင် သတင်းစာတိုက်',
    characters: ['မေသူဇာ'],
    source_blueprint_version: v1.version_number,
    source_blueprint_version_id: v1.version_id,
    source_blueprint_hash: v1.content_hash,
  };
  const sh1 = {
    ...createBlankShot(proj, 'SCENE_001'),
    shot_id: 'SHOT_001',
    first_frame_prompt: 'ကိုသက်နိုင် in dark brown raincoat at bookstore',
    source_blueprint_version: v1.version_number,
    source_blueprint_version_id: v1.version_id,
    source_blueprint_hash: v1.content_hash,
  };
  const sh2 = {
    ...createBlankShot(proj, 'SCENE_002'),
    shot_id: 'SHOT_002',
    first_frame_prompt: 'မေသူဇာ inside newspaper archive',
    source_blueprint_version: v1.version_number,
    source_blueprint_version_id: v1.version_id,
    source_blueprint_hash: v1.content_hash,
  };
  proj.scenes = [sc1, sc2];
  proj.shots = [sh1, sh2];

  // 1. Visual-only clothing update on CHAR_001 -> ONLY SCENE_001 & SHOT_001 stale, ZERO approved chapters stale!
  const v2VisualDraft = structuredClone(v1);
  v2VisualDraft.character_architecture[0].clothing = 'အနက်ရောင် ကုတ်အင်္ကျီရှည်';
  v2VisualDraft.content_hash = 'bph_visual_edit_test';
  const visualStale = detectStaleArtifactsAgainstCanon(
    v1,
    v2VisualDraft,
    proj.chapters,
    proj.scenes,
    proj.shots
  );
  assert.deepEqual(visualStale.affectedChapterIds, []);
  assert.deepEqual(visualStale.affectedSceneIds, ['SCENE_001']);
  assert.deepEqual(visualStale.affectedShotIds, ['SHOT_001']);

  // 2. Core identity edit on CHAR_001 -> flags CH_001, SCENE_001, SHOT_001 (NOT CH_002 / SCENE_002 / SHOT_002)
  const v2CoreCharDraft = structuredClone(v1);
  v2CoreCharDraft.character_architecture[0].motivation_goal = 'Sell the reel quietly instead';
  v2CoreCharDraft.content_hash = 'bph_char_core_edit_test';
  const coreCharStale = detectStaleArtifactsAgainstCanon(
    v1,
    v2CoreCharDraft,
    proj.chapters,
    proj.scenes,
    proj.shots
  );
  assert.deepEqual(coreCharStale.affectedChapterIds, ['CH_001']);
  assert.deepEqual(coreCharStale.affectedSceneIds, ['SCENE_001']);
  assert.deepEqual(coreCharStale.affectedShotIds, ['SHOT_001']);

  // 3. Cosmetic estimated_word_length change on CH_002 -> ZERO stale items
  const v2Cosmetic = structuredClone(v1);
  v2Cosmetic.chapter_outlines[1].estimated_word_length = 2800;
  v2Cosmetic.content_hash = 'bph_cosmetic_wordlen';
  const cosmeticStale = detectStaleArtifactsAgainstCanon(
    v1,
    v2Cosmetic,
    proj.chapters,
    proj.scenes,
    proj.shots
  );
  assert.deepEqual(cosmeticStale.affectedChapterIds, []);
  assert.deepEqual(cosmeticStale.affectedSceneIds, []);
  assert.deepEqual(cosmeticStale.affectedShotIds, []);

  // 4. Causal turning point change in CH_001 -> flags CH_001 + downstream CH_002
  const v2Causal = structuredClone(v1);
  v2Causal.chapter_outlines[0].key_turning_point = 'R-72 burns in a fire';
  v2Causal.content_hash = 'bph_causal_ch1';
  const causalStale = detectStaleArtifactsAgainstCanon(
    v1,
    v2Causal,
    proj.chapters,
    proj.scenes,
    proj.shots
  );
  assert.deepEqual(causalStale.affectedChapterIds.sort(), ['CH_001', 'CH_002']);

  // 5. Draft save applies stale flags without deleting prose or moving canon pointer
  const draftEdit = saveCompleteStoryBlueprintDraft(proj, {
    ...proj.story_blueprint!,
    character_architecture: v2CoreCharDraft.character_architecture,
  });
  assert.equal(draftEdit.story_blueprint!.approved_version_id, v1.version_id);
  assert.equal(draftEdit.chapters[0].stale_against_blueprint, true);
  assert.equal(draftEdit.chapters[0].parts[0].novel_text, 'ဖလင်ဘူးဟောင်း prose text');
  assert.equal(draftEdit.chapters[1].stale_against_blueprint, false);
});

test('approved visual canon changes mark matching downstream scenes and shots stale end-to-end', () => {
  const project = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Canon v1');
  const canonV1 = resolveApprovedBlueprintVersion(project.story_blueprint)!;
  const scene = {
    ...createBlankScene(project, 'CH_001'),
    scene_id: 'SCENE_CANON_E2E',
    characters: ['ကိုသက်နိုင်'],
    source_blueprint_version: canonV1.version_number,
    source_blueprint_version_id: canonV1.version_id,
    source_blueprint_hash: canonV1.content_hash,
  };
  const shot = {
    ...createBlankShot(project, scene.scene_id),
    shot_id: 'SHOT_CANON_E2E',
    first_frame_prompt: 'ကိုသက်နိုင် wears the original brown raincoat.',
    source_blueprint_version: canonV1.version_number,
    source_blueprint_version_id: canonV1.version_id,
    source_blueprint_hash: canonV1.content_hash,
  };
  project.scenes = [scene];
  project.shots = [shot];

  const changedCharacters = project.story_blueprint!.character_architecture.map((character) =>
    character.character_id === 'CHAR_001'
      ? { ...character, clothing: 'အနက်ရောင် ကုတ်အင်္ကျီရှည်' }
      : character
  );
  const draft = updateBlueprintSectionTransaction(
    project,
    'character_architecture',
    changedCharacters
  );
  const approvedV2 = approveStoryBlueprintTransaction(draft, 'Approve visual canon change');

  assert.equal(approvedV2.story_blueprint?.approved_version_number, 2);
  assert.equal(approvedV2.scenes[0].stale_against_blueprint, true);
  assert.equal(approvedV2.shots[0].stale_against_blueprint, true);
  assert.match(approvedV2.shots[0].stale_reason || '', /visual appearance\/clothing updated/);
  assert.equal(approvedV2.shots[0].approval_status, shot.approval_status);
});

test('initializeContinuityMemoryFromBlueprint merges additively without erasing runtime chapter deltas', () => {
  const proj = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Canon v1');
  // Simulate runtime progress in Chapter 1
  proj.story_memory.character_memory = [
    {
      character_id: 'CHAR_001',
      name: 'ကိုသက်နိုင်',
      status: 'alive',
      current_location: 'အလင်းစားပွဲ မှောင်မိုက်ခန်း',
      emotional_state: 'ထိတ်လန့်တုန်လှုပ်နေ',
      physical_state: 'မိုးစိုနေပြီး ဒဏ်ရာအနည်းငယ်ရ',
      known_secrets_facts: ['၁၉၇၂ မီးလောင်မှုသည် မတော်တဆမဟုတ်'],
      possessions: ['Reel R-72', 'Loupe မှန်ဘီလူး'],
      relationships_state: [],
      last_updated_chapter_id: 'CH_001',
      last_updated_chapter_number: 1,
    },
  ];

  // Add a 3rd character in Blueprint v2 and approve
  const nextChars = [
    ...proj.story_blueprint!.character_architecture,
    {
      character_id: 'CHAR_003',
      name: 'ဦးဘမြင့်',
      role: 'Retired Projectionist',
      age: '68',
      appearance: 'ဆံပင်ဖြူ',
      clothing: 'ပင်နီတိုက်ပုံ',
      personality: 'နှုတ်ဆိတ်သူ',
      motivation_goal: 'အတိတ်ကို ဖုံးကွယ်ထားချင်',
      internal_conflict: 'နောင်တ',
      character_arc: 'ဝန်ခံလာခြင်း',
      relationships: [],
      visual_identity_notes: 'ပင်နီတိုက်ပုံ',
    },
  ];
  const updated = updateBlueprintSectionTransaction(proj, 'character_architecture', nextChars);
  const reapproved = approveStoryBlueprintTransaction(updated, 'Add CHAR_003');
  const merged = initializeContinuityMemoryFromBlueprint(reapproved);

  const koThet = (merged.story_memory.character_memory ?? []).find(
    (c) => c.character_id === 'CHAR_001'
  )!;
  assert.equal(koThet.current_location, 'အလင်းစားပွဲ မှောင်မိုက်ခန်း');
  assert.equal(koThet.emotional_state, 'ထိတ်လန့်တုန်လှုပ်နေ');
  assert.deepEqual(koThet.known_secrets_facts, ['၁၉၇၂ မီးလောင်မှုသည် မတော်တဆမဟုတ်']);
  assert.equal(
    (merged.story_memory.character_memory ?? []).some((c) => c.character_id === 'CHAR_003'),
    true
  );
});

test('syncBlueprintToProjectCore preserves orphan written/approved chapters not in chapter_outlines', () => {
  const proj = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Canon v1');
  proj.chapters.push({
    chapter_id: 'CH_LEGACY_EXTRA',
    chapter_number: 99,
    title: 'Legacy Epilogue',
    objective: 'Preserved user prose',
    status: 'completed',
    approval_status: 'approved',
    parts: [
      {
        part_id: 'CH_LEGACY_EXTRA_PART_001',
        part_number: 1,
        title: 'Part 1',
        narrative_objective: 'Preserved',
        version_id: 'VER_LEG_1',
        version_number: 1,
        status: 'approved',
        approval_status: 'approved',
        novel_text: 'Preserved legacy chapter text',
        opening_state: '',
        ending_state: '',
        part_summary: '',
        estimated_length: '200 words',
        continuity_report: { status: 'passed', checked_at: null, issues: [] },
        quality_report: {
          score: 85,
          status: 'evaluated',
          overall_result: 'GOOD',
          strengths: [],
          weaknesses: [],
          required_corrections: [],
          optional_improvements: [],
        },
        memory_update_proposal: {
          new_facts: [],
          character_changes: [],
          timeline_events: [],
          plot_thread_changes: [],
          location_changes: [],
          object_changes: [],
        },
        approved_at: '2026-11-28T00:00:00.000Z',
        versions: [],
      },
    ],
    chapter_summary: 'Preserved',
    chapter_ending: '',
    approved_version_id: 'CHVER_LEG_1',
    approved_at: '2026-11-28T00:00:00.000Z',
  });

  const synced = syncBlueprintToProjectCore(proj, proj.story_blueprint!);
  assert.equal(synced.chapters.some((c) => c.chapter_id === 'CH_LEGACY_EXTRA'), true);
});

test('normalizeProject legacy migration blocks incomplete story_bible.status=approved while preserving Read/Edit/Export', () => {
  const incompleteLegacy = createEmptyProject('PROJECT_LEGACY_INC', 'Legacy Novel');
  incompleteLegacy.story_bible.status = 'approved';
  incompleteLegacy.story_bible.premise = 'Incomplete legacy premise';
  incompleteLegacy.story_bible.planned_ending = ''; // Missing planned_ending & characters & outline!
  incompleteLegacy.workflow.architecture_approved = true;
  incompleteLegacy.chapters = [
    {
      chapter_id: 'CH_001',
      chapter_number: 1,
      title: 'Legacy Chapter 1',
      objective: 'Old objective',
      status: 'completed',
      approval_status: 'approved',
      parts: [
        {
          part_id: 'CH_001_PART_001',
          part_number: 1,
          title: 'Part 1',
          narrative_objective: 'Legacy part',
          version_id: 'VER_001',
          version_number: 1,
          status: 'approved',
          approval_status: 'approved',
          novel_text: 'မူလ ရေးသားပြီးသား ဝတ္ထုစာသား ဖြစ်ပါသည်။',
          opening_state: '',
          ending_state: 'Legacy ending',
          part_summary: 'Legacy summary',
          estimated_length: '100 words',
          continuity_report: { status: 'passed', checked_at: null, issues: [] },
          quality_report: {
            score: 80,
            status: 'evaluated',
            overall_result: 'GOOD',
            strengths: [],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
          },
          memory_update_proposal: {
            new_facts: [],
            character_changes: [],
            timeline_events: [],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
          approved_at: '2026-10-01T00:00:00.000Z',
          versions: [],
        },
      ],
      chapter_summary: 'Legacy summary',
      chapter_ending: 'Legacy ending',
      approved_version_id: 'CHVER_001',
      approved_at: '2026-10-01T00:00:00.000Z',
    },
  ];

  const migrated = normalizeProject(incompleteLegacy);
  // Must NOT auto-approve incomplete legacy project
  assert.equal(migrated.story_blueprint?.approved_version_id, null);
  assert.equal(Boolean(migrated.story_blueprint?.migration_review_required), true);
  assert.equal(resolveApprovedBlueprintVersion(migrated.story_blueprint), null);
  assert.equal(canGeneratePart(migrated, 'CH_002', 1).allowed, false);

  // Read, Manual Edit, and Export MUST remain 100% functional
  assert.equal(migrated.chapters[0].parts[0].novel_text, 'မူလ ရေးသားပြီးသား ဝတ္ထုစာသား ဖြစ်ပါသည်။');
  const exported = buildNovelExport(migrated, 'txt');
  assert.equal(exported.approvedPartsCount, 1);
  assert.ok(exported.content.includes('မူလ ရေးသားပြီးသား ဝတ္ထုစာသား'));

  const edited = applyCompleteNovelEditsTransaction(migrated, {
    chapterEdits: [
      {
        chapter_id: 'CH_001',
        part_id: 'CH_001_PART_001',
        novel_text: 'မူလ စာသားကို လက်ဖြင့် ပြင်ဆင်ထားသော စာသား။',
      },
    ],
  });
  assert.equal(
    edited.chapters[0].parts[0].novel_text,
    'မူလ စာသားကို လက်ဖြင့် ပြင်ဆင်ထားသော စာသား။'
  );
});

test('normalizeProject cleanly migrates complete legacy project and fails closed on corrupted pointers', () => {
  const completeLegacy = seedReadyBlueprintProject();
  completeLegacy.story_bible.status = 'approved';
  completeLegacy.world.status = 'approved';
  completeLegacy.workflow.architecture_approved = true;

  // Recreate the pre-pointer legacy Blueprint shape with explicit visual style.
  // This fixture represents a complete legacy project, not a missing-style negative case.
  const legacyBlueprint = buildBlueprintFromProjectFields(completeLegacy);
  legacyBlueprint.status = 'approved';
  (legacyBlueprint as unknown as Record<string, unknown>).approved_version_id = undefined;
  (legacyBlueprint as unknown as Record<string, unknown>).approved_content_hash = undefined;
  (legacyBlueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.';
  const legacyVersion = legacyBlueprint.versions[0];
  assert.ok(legacyVersion, 'Legacy fixture must contain its original Blueprint version.');
  legacyVersion.status = 'approved';
  legacyVersion.action = 'approved';
  legacyVersion.migrated_from_legacy = true;
  (legacyVersion.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.';
  // Re-stamp the legacy version after adding its explicit visual style so its stored hash
  // matches the complete payload and pointer-integrity validation can accept the migration.
  legacyVersion.content_hash = computeBlueprintContentHash({
    main_story_info: legacyVersion.main_story_info,
    story_structure: legacyVersion.story_structure,
    character_architecture: legacyVersion.character_architecture,
    world_building: legacyVersion.world_building,
    plot_architecture: legacyVersion.plot_architecture,
    ending_architecture: legacyVersion.ending_architecture,
    chapter_outlines: legacyVersion.chapter_outlines,
  });
  completeLegacy.story_blueprint = legacyBlueprint;
  assert.equal(
    legacyVersion.content_hash,
    computeBlueprintContentHash(legacyVersion),
    'Legacy version hash must match its explicit visual-style payload.'
  );

  const migrated = normalizeProject(completeLegacy);
  assert.equal(migrated.story_blueprint?.status, 'approved');
  assert.equal(Boolean(migrated.story_blueprint?.migration_review_required), false);
  assert.ok(migrated.story_blueprint?.approved_version_id);
  assert.equal(migrated.story_blueprint?.versions[0]?.migrated_from_legacy, true);
  assert.ok(resolveApprovedBlueprintVersion(migrated.story_blueprint));

  // Corrupted pointer validation is exercised against a separately approved, style-complete Blueprint.
  const corrupted = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Approved fixture for pointer integrity');
  corrupted.story_blueprint!.approved_content_hash = 'bph_tampered_hash';
  const recovered = normalizeProject(corrupted);
  assert.equal(recovered.story_blueprint?.approved_version_id, null);
  assert.equal(recovered.story_blueprint?.migration_review_required, true);
  assert.equal(resolveApprovedBlueprintVersion(recovered.story_blueprint), null);

  // Missing explicit visual style remains a hard approval blocker even when the
  // legacy version hash is internally consistent.
  const missingStyle = structuredClone(completeLegacy);
  const missingStyleBlueprint = missingStyle.story_blueprint!;
  delete (missingStyleBlueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style;
  const missingStyleVersion = missingStyleBlueprint.versions[0];
  delete (missingStyleVersion.main_story_info as unknown as Record<string, unknown>).art_visual_style;
  missingStyleVersion.content_hash = computeBlueprintContentHash(missingStyleVersion);
  const rejectedMissingStyle = normalizeProject(missingStyle);
  assert.equal(rejectedMissingStyle.story_blueprint?.status, 'under_review');
  assert.equal(rejectedMissingStyle.story_blueprint?.approved_version_id, null);
  assert.equal(rejectedMissingStyle.story_blueprint?.approved_content_hash, null);
  assert.equal(rejectedMissingStyle.story_blueprint?.migration_review_required, true);
  assert.equal(resolveApprovedBlueprintVersion(rejectedMissingStyle.story_blueprint), null);
});


test('Blueprint scene-time prompt and schemas require one explicit canonical DAY or NIGHT token', () => {
  assert.match(BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES, /important_scenes entry MUST contain exactly one explicit canonical time token/);
  assert.match(BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES, /မနက်/);
  assert.match(BLUEPRINT_SCENE_TIME_CANON_PROMPT_RULES, /ညဉ့်/);

  const outlineArray = (BLUEPRINT_SCENE_TIME_CANON_SCHEMA.properties as Record<string, unknown>).chapter_outlines as Record<string, unknown>;
  const outlineItem = outlineArray.items as Record<string, unknown>;
  const outlineProperties = outlineItem.properties as Record<string, unknown>;
  const required = outlineItem.required as string[];
  assert.ok(required.includes('important_scenes'));
  assert.equal((outlineProperties.important_scenes as Record<string, unknown>).minItems, 1);
  const sectionValue = (BLUEPRINT_CHAPTER_OUTLINES_SECTION_TIME_SCHEMA.properties as Record<string, unknown>).section_value as Record<string, unknown>;
  const sectionItem = sectionValue.items as Record<string, unknown>;
  assert.ok((sectionItem.required as string[]).includes('important_scenes'));

  const processItems = PROCESS02_SCENE_TIME_CANON_SCHEMA.items as Record<string, unknown>;
  const processProperties = processItems.properties as Record<string, unknown>;
  assert.deepEqual((processProperties.day_or_night as Record<string, unknown>).enum, ['DAY', 'NIGHT']);
});

test('Blueprint scene-time normalization maps English and Burmese cues and rejects missing or conflicting cues', () => {
  const project = seedReadyBlueprintProject();
  const blueprint = structuredClone(project.story_blueprint!);
  blueprint.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  blueprint.chapter_outlines[0].important_scenes = [
    'Early morning at the old bookshop',
    'မနက်ပိုင်းတွင် စာအုပ်ဆိုင်သို့ ဝင်လာခြင်း',
    'ညဉ့်နက်တွင် ရုံဟောင်း၌ တွေ့ဆုံခြင်း',
  ];
  blueprint.chapter_outlines[1].important_scenes = ['ညဘက် သတင်းစာတိုက်တွင် မှတ်တမ်းရှာခြင်း', 'ည အချိန်တွင် အပြင်သို့ ထွက်ခြင်း'];

  const normalized = normalizeBlueprintSceneTimeCanon(blueprint);
  assert.deepEqual(normalized.chapter_outlines[0].important_scenes, [
    'Early morning at the old bookshop [DAY]',
    'မနက်ပိုင်းတွင် စာအုပ်ဆိုင်သို့ ဝင်လာခြင်း [DAY]',
    'ညဉ့်နက်တွင် ရုံဟောင်း၌ တွေ့ဆုံခြင်း [NIGHT]',
  ]);
  assert.deepEqual(normalized.chapter_outlines[1].important_scenes, [
    'ညဘက် သတင်းစာတိုက်တွင် မှတ်တမ်းရှာခြင်း [NIGHT]',
    'ည အချိန်တွင် အပြင်သို့ ထွက်ခြင်း [NIGHT]',
  ]);
  assert.match(normalized.world_building.atmosphere_and_culture, /CH_001: DAY, DAY, NIGHT/);
  assert.match(normalized.world_building.atmosphere_and_culture, /CH_002: NIGHT/);

  const conflicting = structuredClone(blueprint);
  conflicting.chapter_outlines[0].important_scenes = ['Sunrise meeting that continues until midnight'];
  const normalizedConflict = normalizeBlueprintSceneTimeCanon(conflicting);
  assert.match(String(normalizedConflict.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[NIGHT\]$/);

  const lightingConflict = structuredClone(blueprint);
  lightingConflict.chapter_outlines[0].important_scenes = ['Sunlight in the room while moonlight fills the window'];
  const normalizedLightingConflict = normalizeBlueprintSceneTimeCanon(lightingConflict);
  assert.match(String(normalizedLightingConflict.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[NIGHT\]$/);

  const missing = structuredClone(blueprint);
  missing.chapter_outlines[0].important_scenes = ['A quiet room with an old desk'];
  assert.throws(() => normalizeBlueprintSceneTimeCanon(missing), /missing an explicit time-of-day cue/);
});

test('Blueprint weather and expanded time canon normalize Burmese and clock-time cues and fail closed when missing', () => {
  const project = seedReadyBlueprintProject();
  const blueprint = structuredClone(project.story_blueprint!);
  blueprint.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true\nBlueprint scene weather canon required: true';
  blueprint.chapter_outlines[0].important_scenes = [
    'အရုဏ်တက် 06:00 AM တွင် ဆိုင်ဖွင့်ခြင်း မိုးမှုန်ကျနေသည်',
    'မွန်းတည့် 12:00 တွင် အပြင်ထွက်ခြင်း နေသာသည်',
    'မွန်းလွဲ 15:45 တွင် လမ်းလျှောက်ခြင်း တိမ်ထူနေသည်',
    'ညနေစောင်း 18:29 တွင် စောင့်ဆိုင်းခြင်း မြူမှုန်ရှိသည်',
    'နေဝင်ရီတရောတွင် အိမ်ပြန်ခြင်း မိုးအုံ့နေသည်',
    'သန်းခေါင်ယံ 21:30 တွင် စာဖတ်ခြင်း လေပြင်းတိုက်သည်',
    '04:59 တွင် အိပ်ရာထခြင်း နှင်းမှုန်ကျသည်',
    '18:30 တွင် အပြင်ထွက်ခြင်း မုန်တိုင်းဖြစ်သည်',
  ];
  blueprint.chapter_outlines[1].important_scenes = [
    'Early morning 06:00 at the station, light drizzle',
    'Late afternoon 18:29, clear sky',
    '05:00 dawn at the old bridge, clear weather',
    '21:30 at the archive [WEATHER: FOG]',
  ];

  const normalized = normalizeBlueprintSceneTimeCanon(blueprint);
  const scenes = normalized.chapter_outlines.flatMap((chapter) => chapter.important_scenes);
  assert.deepEqual(scenes.map((scene) => /\[(DAY|NIGHT)\]/.exec(String(scene))?.[1]), [
    'DAY', 'DAY', 'DAY', 'DAY', 'NIGHT', 'NIGHT', 'NIGHT', 'NIGHT', 'DAY', 'DAY', 'DAY', 'NIGHT',
  ]);
  assert.deepEqual(scenes.map((scene) => /\[WEATHER:\s*(CLEAR|OVERCAST|RAIN|STORM|FOG|SNOW|WINDY)\]/.exec(String(scene))?.[1]), [
    'RAIN', 'CLEAR', 'OVERCAST', 'FOG', 'OVERCAST', 'WINDY', 'SNOW', 'STORM', 'RAIN', 'CLEAR', 'CLEAR', 'FOG',
  ]);
  assert.match(String(scenes[0]), /အရုဏ်တက် 06:00 AM/);
  assert.match(String(scenes[4]), /နေဝင်ရီတရော/);
  assert.match(String(scenes[5]), /သန်းခေါင်ယံ 21:30/);
  assert.match(normalized.world_building.atmosphere_and_culture, /Approved Blueprint scene weather canon:/);

  const missingWeather = structuredClone(blueprint);
  missingWeather.chapter_outlines[0]!.important_scenes![0] = 'အရုဏ်တက် 06:00 AM တွင် ဆိုင်ဖွင့်ခြင်း';
  const normalizedMissingWeather = normalizeBlueprintSceneTimeCanon(missingWeather);
  assert.match(String(normalizedMissingWeather.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[WEATHER: UNKNOWN\]$/);

  const conflictingWeather = structuredClone(blueprint);
  conflictingWeather.chapter_outlines[0]!.important_scenes![0] = 'မနက်ပိုင်းတွင် မိုးမှုန်ကျနေပြီး နေပူနေသည်';
  const normalizedConflictingWeather = normalizeBlueprintSceneTimeCanon(conflictingWeather);
  assert.match(String(normalizedConflictingWeather.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[WEATHER: CLEAR\]$/);

  const invalidWeatherTag = structuredClone(blueprint);
  invalidWeatherTag.chapter_outlines[0]!.important_scenes![0] = '06:00 AM at the station [WEATHER: HAIL]';
  const normalizedUnsupportedWeather = normalizeBlueprintSceneTimeCanon(invalidWeatherTag);
  assert.match(String(normalizedUnsupportedWeather.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[WEATHER: UNKNOWN\]$/);

  assert.match(BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES, /\[WEATHER: CLEAR\]/);
  assert.match(BLUEPRINT_SCENE_WEATHER_CANON_PROMPT_RULES, /မိုးမှုန်/);
  const sceneSchema = (BLUEPRINT_SCENE_TIME_CANON_SCHEMA.properties as Record<string, unknown>).chapter_outlines as Record<string, unknown>;
  assert.match(JSON.stringify(sceneSchema), /WEATHER/);
});

test('generated Blueprint with unresolved scene time remains an unapproved repairable draft', () => {
  const project = seedReadyBlueprintProject();
  const payload = buildBlueprintFromProjectFields(project);
  payload.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  payload.chapter_outlines[0].important_scenes = ['A quiet room with an old desk'];
  payload.chapter_outlines[1].important_scenes = ['Night at the newspaper archive'];

  const draft = applyGeneratedStoryBlueprint(project, payload);
  assert.equal(draft.story_blueprint!.status, 'under_review');
  assert.equal(draft.story_blueprint!.approved_version_id, null);
  assert.throws(() => approveStoryBlueprintTransaction(draft), /missing an explicit time-of-day cue/);
  assert.equal(draft.story_blueprint!.approved_version_id, null);
});

test('Blueprint approval blocks missing or conflicting scene time canon before approval', () => {
  const missing = seedReadyBlueprintProject();
  missing.story_blueprint!.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  missing.story_blueprint!.chapter_outlines[0].important_scenes = ['A quiet room'];
  assert.throws(() => approveStoryBlueprintTransaction(missing), /missing an explicit time-of-day cue/);
  assert.equal(missing.story_blueprint!.approved_version_id, null);

  const conflicting = seedReadyBlueprintProject();
  conflicting.story_blueprint!.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  conflicting.story_blueprint!.chapter_outlines[0].important_scenes = ['Sunrise in the evening after midnight'];
  const normalizedConflict = approveStoryBlueprintTransaction(conflicting);
  assert.match(String(normalizedConflict.story_blueprint!.chapter_outlines[0].important_scenes[0]), /\[NIGHT\]$/);
  assert.equal(conflicting.story_blueprint!.approved_version_id, null);
});

test('Smart scene-time resolver allows intentional transitions and selects the resulting canonical state', () => {
  assert.deepEqual(resolveCanonicalTimeOfDay('A day-to-night transition from sunrise to midnight'), ['NIGHT']);
  assert.deepEqual(resolveCanonicalTimeOfDay('A night-to-day transition from midnight to sunrise'), ['DAY']);
  assert.deepEqual(resolveCanonicalTimeOfDay('A time-lapse from morning through sunset'), ['NIGHT']);
  assert.deepEqual(resolveCanonicalTimeOfDay('A flashback to midnight recalled in the morning'), ['DAY']);
  assert.deepEqual(resolveCanonicalTimeOfDay('A memory of a sunrise meeting that continued until midnight'), ['NIGHT']);
  assert.deepEqual(resolveCanonicalTimeOfDay('An eclipse begins in daylight and ends under moonlight'), ['NIGHT']);
});

test('Smart scene-time normalization accepts transitions and normalizes static contradictions', () => {
  const intentional = buildBlueprintFromProjectFields(seedReadyBlueprintProject());
  intentional.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  for (const chapter of intentional.chapter_outlines) chapter.important_scenes = ['Morning at the old bookshop'];
  intentional.chapter_outlines[0].important_scenes = ['A day-to-night time-lapse from sunrise to midnight'];
  const normalized = normalizeBlueprintSceneTimeCanon(intentional);
  assert.match(String(normalized.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[NIGHT\]$/);

  const unexplained = buildBlueprintFromProjectFields(seedReadyBlueprintProject());
  unexplained.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  for (const chapter of unexplained.chapter_outlines) chapter.important_scenes = ['Morning at the old bookshop'];
  unexplained.chapter_outlines[0].important_scenes = ['A static room at sunrise under midnight moonlight'];
  const normalizedUnexplained = normalizeBlueprintSceneTimeCanon(unexplained);
  assert.match(String(normalizedUnexplained.chapter_outlines[0]?.important_scenes?.[0] ?? ''), /\[NIGHT\]$/);
});

test('Blueprint approval normalizes DAY/NIGHT cue mismatches and ignores non-time substrings', () => {
  const conflicting = seedReadyBlueprintProject();
  conflicting.story_blueprint!.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  conflicting.story_blueprint!.chapter_outlines[0].important_scenes = ['Sunrise meeting that continues until midnight'];
  const rejected = validateBlueprintReadyForApproval(conflicting);
  assert.equal(rejected.valid, true, rejected.reason);

  const nonTimeWords = seedReadyBlueprintProject();
  nonTimeWords.story_blueprint!.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  for (const chapter of nonTimeWords.story_blueprint!.chapter_outlines) {
    chapter.important_scenes = ['Morning everyday routine with an overnight parcel, a daydream, and a nightmare at the bookshop'];
  }
  const accepted = validateBlueprintReadyForApproval(nonTimeWords);
  assert.equal(accepted.valid, true, accepted.reason);
});

test('Blueprint canon repair retries once for missing scene time and remains fail-closed', async () => {
  const project = seedReadyBlueprintProject();
  const conflictingPayload = buildBlueprintFromProjectFields(project);
  conflictingPayload.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  conflictingPayload.chapter_outlines = conflictingPayload.chapter_outlines.map((chapter, index) => ({
    ...chapter,
    important_scenes: [index === 0
      ? 'A quiet room without a time cue'
      : 'Morning at the old bookshop'],
  }));
  const repairedPayload = structuredClone(conflictingPayload);
  repairedPayload.chapter_outlines[0].important_scenes = ['Morning at the old bookshop'];

  let successfulAttempts = 0;
  let repairFeedback = '';
  const repairedProject = await generateBlueprintDraftWithCanonRepair(
    project,
    async (feedback) => {
      successfulAttempts += 1;
      repairFeedback = feedback ?? '';
      return successfulAttempts === 1 ? conflictingPayload : repairedPayload;
    }
  );
  assert.equal(successfulAttempts, 2);
  assert.equal(
    repairFeedback,
    'Blueprint Chapter CH_001 Scene 1 has missing an explicit time-of-day cue; add one unambiguous time state before approval.'
  );
  assert.equal(validateBlueprintReadyForApproval(repairedProject!).valid, true);

  let failedAttempts = 0;
  await assert.rejects(
    () => generateBlueprintDraftWithCanonRepair(project, async () => {
      failedAttempts += 1;
      return conflictingPayload;
    }),
    /Blueprint Chapter CH_001 Scene 1 has missing an explicit time-of-day cue; add one unambiguous time state before approval/
  );
  assert.equal(failedAttempts, 2);
});

test('Blueprint approval rejects prose-only style and accepts explicit visual art direction', () => {
  const missing = seedReadyBlueprintProject();
  const missingInfo = missing.story_blueprint!.main_story_info as unknown as Record<string, unknown>;
  delete missingInfo.art_visual_style;
  missingInfo.writing_style = 'Literary Burmese prose with restrained emotional narration';
  const rejected = validateBlueprintReadyForApproval(missing);
  assert.equal(rejected.valid, false);
  assert.match(rejected.reason ?? '', /explicit art_visual_style/i);

  const incomplete = seedReadyBlueprintProject();
  (incomplete.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style = '2D animation';
  const incompleteResult = validateBlueprintReadyForApproval(incomplete);
  assert.equal(incompleteResult.valid, false);
  assert.match(incompleteResult.reason ?? '', /lighting, camera\/film aesthetic, and color palette/i);

  const explicit = seedReadyBlueprintProject();
  explicit.story_blueprint!.chapter_outlines[0].important_scenes = [
    'Morning at the old bookshop [DAY] [WEATHER: CLEAR]',
  ];
  explicit.story_blueprint!.world_building.locations[0].atmosphere =
    'Morning interior with warm lantern lighting.';
  const accepted = validateBlueprintReadyForApproval(explicit);
  assert.equal(accepted.valid, true);
  const approved = approveStoryBlueprintTransaction(explicit, 'Approve explicit visual art direction');
  const scene = {
    scene_id: 'SCENE_VISUAL_STYLE_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Opening bookshop',
    location: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
    interior_or_exterior: 'INT',
    day_or_night: 'DAY',
    characters: ['ကိုသက်နိုင်'],
    character_ids: ['CHAR_001'],
    action: 'The protagonist inspects the film reel.',
    dialogue: [],
    emotional_tone: 'Curious',
    scene_description: 'A quiet morning in the old bookshop.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as SceneRecord;
  const lock = buildApprovedEnvironmentIdentityLock(approved, scene);
  assert.match(lock, /art_visual_style=Live-action photorealistic film-noir cinema/);
  assert.match(lock, /style_markers=photorealistic, film-noir/);
});

test('generated Blueprint style updates never mutate an existing approved version', () => {
  const approved = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Immutable visual canon');
  const approvedBlueprint = approved.story_blueprint!;
  const approvedVersion = structuredClone(approvedBlueprint.versions[0]);
  const approvedHash = approvedBlueprint.approved_content_hash;
  const payload = buildBlueprintFromProjectFields(approved);
  (payload.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    '2D watercolor animation, hand-painted paper texture, soft diffuse window light, and a muted indigo-ochre palette.';

  const draft = applyGeneratedStoryBlueprint(approved, payload, 'Regenerate visual style draft');
  assert.deepEqual(approved.story_blueprint!.versions[0], approvedVersion);
  assert.deepEqual(draft.story_blueprint!.versions[0], approvedVersion);
  assert.equal(draft.story_blueprint!.approved_content_hash, approvedHash);
  assert.equal(draft.story_blueprint!.approved_version_id, approvedBlueprint.approved_version_id);
  assert.equal(
    (draft.story_blueprint!.main_story_info as unknown as Record<string, unknown>).art_visual_style,
    '2D watercolor animation, hand-painted paper texture, soft diffuse window light, and a muted indigo-ochre palette.'
  );
});

test('Process 02 accepts normalized Approved Blueprint DAY/NIGHT canon without weakening Environment Identity Lock', () => {
  const project = seedReadyBlueprintProject();
  project.production_mode = 'direct_video';
  const blueprint = project.story_blueprint!;
  blueprint.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true';
  blueprint.main_story_info.writing_style = 'မြန်မာစာပေဟန်';
  (blueprint.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Live-action photorealistic film-noir cinema, 35mm anamorphic lens character, warm lantern lighting, and a muted amber-charcoal palette.';
  blueprint.world_building.locations[0].atmosphere = 'Rainy morning atmosphere with warm lantern light.';
  blueprint.world_building.locations[0].visual_details = 'Old bookshop with timber shelves, brick walls, and tall arched windows.';
  blueprint.chapter_outlines[0].important_scenes = ['Morning at the old bookshop as the film canister is discovered'];
  blueprint.chapter_outlines[1].important_scenes = ['ညဘက် သတင်းစာတိုက်တွင် မှတ်တမ်းရှာခြင်း'];

  const approved = approveStoryBlueprintTransaction(project, 'Approve normalized scene time canon');
  const process02 = validateApprovedNovelSnapshotForProcess02Sync(approved);
  assert.equal(process02.valid, true);

  const scene = {
    scene_id: 'SCENE_CANON_DAY_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: null,
    scene_title: 'Morning at the old bookshop',
    location: 'ပန်းဆိုးတန်း စာအုပ်ဆိုင်',
    interior_or_exterior: 'INT',
    day_or_night: 'DAY',
    characters: ['ကိုသက်နိုင်'],
    character_ids: ['CHAR_001'],
    action: 'The character discovers the film canister.',
    dialogue: [],
    emotional_tone: 'Curious',
    scene_description: 'Morning light enters the bookshop.',
    approval_status: 'draft',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  } as SceneRecord;
  const lock = buildApprovedEnvironmentIdentityLock(approved, scene);
  assert.match(lock, /day_or_night=DAY/);
  assert.match(lock, /APPROVED ENVIRONMENT IDENTITY LOCK/);
  assert.match(approved.story_blueprint!.chapter_outlines[0].important_scenes![0], /\[DAY\]$/);
});


test('Burmese character display names propagate from outline identities by stable character_id only', () => {
  const project = seedReadyBlueprintProject();
  const canonicalNames = project.characters.map((character) => character.character_name);
  project.characters[0].localized_name_my = 'ကိုသက်နိုင်';
  project.characters[1].localized_name_my = 'ကိုသက်နိုင်သစ်';
  project.chapter_outline[0].character_identities = [
    {
      character_id: 'CHAR_001',
      character_name: 'Thet Naing',
      localized_name_my: 'ဇာတ်ကောင်အမည်တူ',
    },
    {
      character_id: 'CHAR_002',
      character_name: 'May Thu Zar',
      localized_name_my: 'ဇာတ်ကောင်အမည်တူ',
    },
  ];

  const blueprint = buildBlueprintFromProjectFields(project);
  const first = blueprint.character_architecture.find((character) => character.character_id === 'CHAR_001');
  const second = blueprint.character_architecture.find((character) => character.character_id === 'CHAR_002');

  assert.equal(first?.localized_name_my, 'ဇာတ်ကောင်အမည်တူ');
  assert.equal(second?.localized_name_my, 'ဇာတ်ကောင်အမည်တူ');
  assert.notEqual(first?.character_id, second?.character_id);
  assert.deepEqual(
    blueprint.character_architecture.map((character) => character.name),
    canonicalNames
  );
  assert.deepEqual(
    project.characters.map((character) => character.character_name),
    canonicalNames
  );
});

test('legacy character records resolve display names from canonical character_name', () => {
  assert.equal(resolveCharacterDisplayName({ character_name: 'Canonical English Name' }), 'Canonical English Name');
  assert.equal(
    resolveCharacterDisplayName({ character_name: 'Canonical English Name', localized_name_my: '  မြန်မာအမည်  ' }),
    'မြန်မာအမည်'
  );
  assert.equal(resolveCharacterDisplayName({ character_name: '  ' }), '');
});

test('localized character names do not rewrite approved Blueprint versions or hashes', () => {
  const approved = approveStoryBlueprintTransaction(seedReadyBlueprintProject(), 'Approved identity baseline');
  const approvedHash = approved.story_blueprint!.approved_content_hash;
  const approvedVersion = structuredClone(approved.story_blueprint!.versions[0]);
  const localizedDraftSource = structuredClone(approved);
  localizedDraftSource.characters[0].localized_name_my = 'မြန်မာပြသအမည်';

  const rebuilt = buildBlueprintFromProjectFields(localizedDraftSource);
  assert.equal(rebuilt.approved_content_hash, approvedHash);
  assert.deepEqual(rebuilt.versions[0], approvedVersion);
  assert.equal(
    rebuilt.character_architecture.find((character) => character.character_id === 'CHAR_001')?.localized_name_my,
    'မြန်မာပြသအမည်'
  );
  assert.equal(localizedDraftSource.characters[0].character_name, approved.characters[0].character_name);
});

test('character identity generation schemas keep Burmese display names optional and ID-linked', () => {
  for (const schema of [
    STORY_IDEAS_SCHEMA,
    STORY_CONCEPT_SCHEMA,
    MACRO_OUTLINE_SCHEMA,
    SINGLE_CHAPTER_OUTLINE_SCHEMA,
    FULL_STORY_BLUEPRINT_SCHEMA,
  ]) {
    assert.match(JSON.stringify(schema), /localized_name_my/);
    assert.match(JSON.stringify(schema), /character_id/);
  }
  const blueprintSchema = JSON.stringify(FULL_STORY_BLUEPRINT_SCHEMA);
  const mainInfoSchema = (FULL_STORY_BLUEPRINT_SCHEMA.properties as Record<string, unknown>).main_story_info as Record<string, unknown>;
  assert.ok((mainInfoSchema.required as string[]).includes('art_visual_style'));
  assert.match(blueprintSchema, /art_visual_style/);
  assert.match(blueprintSchema, /"name"/);
  assert.match(blueprintSchema, /localized_name_my/);
});

test('Blueprint visual aliases and lighting/camera/palette synonyms normalize without using writing_style', () => {
  const project = seedReadyBlueprintProject();
  const payload = buildBlueprintFromProjectFields(project);
  const mainInfo = payload.main_story_info as unknown as Record<string, unknown>;
  delete mainInfo.art_visual_style;
  mainInfo.visual_style = 'Anime-inspired hand-painted cel art with golden-hour illumination, wide-angle framing, and earthy ochre-indigo hues';

  const generated = applyGeneratedStoryBlueprint(project, payload);
  const style = generated.story_blueprint!.main_story_info.art_visual_style;
  assert.match(style, /Anime-inspired/);
  assert.match(style, /Lighting direction:/);
  assert.match(style, /Camera\/film aesthetic:/);
  assert.match(style, /Color palette:/);
  assert.equal(validateBlueprintReadyForApproval(generated).valid, true);
});

test('Blueprint scene canon normalizes stale DAY/NIGHT and English/Burmese weather tags chronologically', () => {
  const blueprint = structuredClone(seedReadyBlueprintProject().story_blueprint!);
  blueprint.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true\nBlueprint scene weather canon required: true';
  blueprint.chapter_outlines[0].important_scenes = [
    'Sunrise at the station, then midnight at the archive [DAY] [WEATHER: CLEAR], followed by rain',
    'ညဉ့်နက်တွင် စာဖတ်ပြီး မနက်ပိုင်းတွင် ဆိုင်ဖွင့်သည် [NIGHT] [WEATHER: FOG]၊ နောက်ဆုံး မိုးမှုန်ကျသည်',
  ];
  blueprint.chapter_outlines[1].important_scenes = [
    '06:00 AM at the bridge, drizzle begins [NIGHT] [WEATHER: CLEAR]',
  ];
  const normalized = normalizeBlueprintSceneTimeCanon(blueprint);
  assert.deepEqual(normalized.chapter_outlines[0].important_scenes, [
    'Sunrise at the station, then midnight at the archive, followed by rain [NIGHT] [WEATHER: RAIN]',
    'ညဉ့်နက်တွင် စာဖတ်ပြီး မနက်ပိုင်းတွင် ဆိုင်ဖွင့်သည်၊ နောက်ဆုံး မိုးမှုန်ကျသည် [DAY] [WEATHER: RAIN]',
  ]);
  assert.deepEqual(normalized.chapter_outlines[1].important_scenes, [
    '06:00 AM at the bridge, drizzle begins [DAY] [WEATHER: RAIN]',
  ]);
  assert.deepEqual(normalized.chapter_outlines.map((chapter) => chapter.chapter_id), blueprint.chapter_outlines.map((chapter) => chapter.chapter_id));
});

test('Blueprint draft auto-normalization preserves approved hash, Character IDs, and Chapter ordering', async () => {
  const source = seedReadyBlueprintProject();
  const approved = approveStoryBlueprintTransaction(source);
  const approvedVersion = resolveApprovedBlueprintVersion(approved.story_blueprint);
  assert.ok(approvedVersion);
  const approvedHash = approvedVersion.content_hash;
  const approvedVersionSnapshot = structuredClone(approvedVersion);
  const characterIds = approved.story_blueprint!.character_architecture.map((character) => character.character_id);
  const chapterIds = approved.story_blueprint!.chapter_outlines.map((chapter) => chapter.chapter_id);
  const payload = buildBlueprintFromProjectFields(approved);
  payload.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true\nBlueprint scene weather canon required: true';
  payload.chapter_outlines = payload.chapter_outlines.map((chapter, index) => ({
    ...chapter,
    important_scenes: [index === 0
      ? 'Sunrise then midnight at the station [DAY] [WEATHER: CLEAR]'
      : 'မနက်ပိုင်းတွင် မှတ်တမ်းရှာပြီး မိုးမှုန်ကျသည် [NIGHT] [WEATHER: FOG]'],
  }));
  const draft = await generateBlueprintDraftWithCanonRepair(approved, async () => payload);
  assert.ok(draft?.story_blueprint);
  assert.equal(draft.story_blueprint.status, 'under_review');
  assert.equal(draft.story_blueprint.approved_content_hash, approvedHash);
  assert.equal(resolveApprovedBlueprintVersion(draft.story_blueprint)?.content_hash, approvedHash);
  assert.deepEqual(draft.story_blueprint.versions.find((version) => version.version_id === approvedVersion.version_id), approvedVersionSnapshot);
  assert.deepEqual(draft.story_blueprint.character_architecture.map((character) => character.character_id), characterIds);
  assert.deepEqual(draft.story_blueprint.chapter_outlines.map((chapter) => chapter.chapter_id), chapterIds);
  assert.deepEqual(draft.story_blueprint.chapter_outlines.map((chapter) => chapter.chapter_number), [1, 2]);
  assert.match(draft.story_blueprint.chapter_outlines[0].important_scenes[0], /\[NIGHT\] \[WEATHER: UNKNOWN\]$/);
  assert.match(draft.story_blueprint.chapter_outlines[1].important_scenes[0], /\[DAY\] \[WEATHER: RAIN\]$/);
});

test('Blueprint visual aliases and lighting/camera/palette synonyms normalize without using writing_style', () => {
  const project = seedReadyBlueprintProject();
  const payload = buildBlueprintFromProjectFields(project);
  const mainInfo = payload.main_story_info as unknown as Record<string, unknown>;
  delete mainInfo.art_visual_style;
  mainInfo.visual_style = 'Anime-inspired hand-painted cel art with golden-hour illumination, wide-angle framing, and earthy ochre-indigo hues';
  const generated = applyGeneratedStoryBlueprint(project, payload);
  const style = generated.story_blueprint!.main_story_info.art_visual_style;
  assert.match(style, /Anime-inspired/);
  assert.match(style, /Lighting direction:/);
  assert.match(style, /Camera\/film aesthetic:/);
  assert.match(style, /Color palette:/);
  assert.equal(validateBlueprintReadyForApproval(generated).valid, true);
});

test('Blueprint scene canon normalizes stale DAY/NIGHT and English/Burmese weather tags chronologically', () => {
  const blueprint = structuredClone(seedReadyBlueprintProject().story_blueprint!);
  blueprint.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true\nBlueprint scene weather canon required: true';
  blueprint.chapter_outlines[0].important_scenes = [
    'Sunrise at the station, then midnight at the archive [DAY] [WEATHER: CLEAR], followed by rain',
    'ညဉ့်နက်တွင် စာဖတ်ပြီး မနက်ပိုင်းတွင် ဆိုင်ဖွင့်သည် [NIGHT] [WEATHER: FOG]၊ နောက်ဆုံး မိုးမှုန်ကျသည်',
  ];
  blueprint.chapter_outlines[1].important_scenes = ['06:00 AM at the bridge, drizzle begins [NIGHT] [WEATHER: CLEAR]'];
  const normalized = normalizeBlueprintSceneTimeCanon(blueprint);
  assert.deepEqual(normalized.chapter_outlines[0].important_scenes, [
    'Sunrise at the station, then midnight at the archive, followed by rain [NIGHT] [WEATHER: RAIN]',
    'ညဉ့်နက်တွင် စာဖတ်ပြီး မနက်ပိုင်းတွင် ဆိုင်ဖွင့်သည်၊ နောက်ဆုံး မိုးမှုန်ကျသည် [DAY] [WEATHER: RAIN]',
  ]);
  assert.deepEqual(normalized.chapter_outlines[1].important_scenes, [
    '06:00 AM at the bridge, drizzle begins [DAY] [WEATHER: RAIN]',
  ]);
  assert.deepEqual(normalized.chapter_outlines.map((chapter) => chapter.chapter_id), blueprint.chapter_outlines.map((chapter) => chapter.chapter_id));
});

test('Blueprint draft auto-normalization preserves approved hash, Character IDs, and Chapter ordering', async () => {
  const source = seedReadyBlueprintProject();
  const approved = approveStoryBlueprintTransaction(source);
  const approvedVersion = resolveApprovedBlueprintVersion(approved.story_blueprint);
  assert.ok(approvedVersion);
  const approvedHash = approvedVersion.content_hash;
  const approvedVersionSnapshot = structuredClone(approvedVersion);
  const characterIds = approved.story_blueprint!.character_architecture.map((character) => character.character_id);
  const chapterIds = approved.story_blueprint!.chapter_outlines.map((chapter) => chapter.chapter_id);
  const payload = buildBlueprintFromProjectFields(approved);
  payload.world_building.atmosphere_and_culture += '\nBlueprint scene time canon required: true\nBlueprint scene weather canon required: true';
  payload.chapter_outlines = payload.chapter_outlines.map((chapter, index) => ({
    ...chapter,
    important_scenes: [index === 0
      ? 'Sunrise then midnight at the station [DAY] [WEATHER: CLEAR]'
      : 'မနက်ပိုင်းတွင် မှတ်တမ်းရှာပြီး မိုးမှုန်ကျသည် [NIGHT] [WEATHER: FOG]'],
  }));
  const draft = await generateBlueprintDraftWithCanonRepair(approved, async () => payload);
  assert.ok(draft?.story_blueprint);
  assert.equal(draft.story_blueprint.status, 'under_review');
  assert.equal(draft.story_blueprint.approved_content_hash, approvedHash);
  assert.equal(resolveApprovedBlueprintVersion(draft.story_blueprint)?.content_hash, approvedHash);
  assert.deepEqual(draft.story_blueprint.versions.find((version) => version.version_id === approvedVersion.version_id), approvedVersionSnapshot);
  assert.deepEqual(draft.story_blueprint.character_architecture.map((character) => character.character_id), characterIds);
  assert.deepEqual(draft.story_blueprint.chapter_outlines.map((chapter) => chapter.chapter_id), chapterIds);
  assert.deepEqual(draft.story_blueprint.chapter_outlines.map((chapter) => chapter.chapter_number), [1, 2]);
  assert.match(draft.story_blueprint.chapter_outlines[0].important_scenes[0], /\[NIGHT\] \[WEATHER: UNKNOWN\]$/);
  assert.match(draft.story_blueprint.chapter_outlines[1].important_scenes[0], /\[DAY\] \[WEATHER: RAIN\]$/);
});
