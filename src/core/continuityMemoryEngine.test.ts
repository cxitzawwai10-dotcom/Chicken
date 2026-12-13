import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject, nowIso } from './studioEngine';
import { commitChapterToContinuityMemory, initializeContinuityMemoryFromBlueprint, validateChapterContinuityAgainstMemory } from './continuityMemoryEngine';
import {
  applyGeneratedStoryBlueprint,
  approveStoryBlueprintTransaction,
  type BlueprintPayloadInput,
} from './blueprintEngine';
import { computeBlueprintContentHash } from './blueprintHash';
import type { MemoryUpdateProposal } from './types';

function makeBlueprintPayload(): BlueprintPayloadInput {
  return {
    main_story_info: {
      title: 'မိုးစက်ပုံပြင်',
      genre: ['Mystery'],
      subgenres: [],
      theme: ['သစ္စာ', 'အမှန်တရား'],
      premise:
        'မိုးရွာသောညတွင် ပျောက်ဆုံးသွားသော ဓာတ်ပုံဟောင်းတစ်ပုံကြောင့် အတိတ်လျှို့ဝှက်ချက် ပေါ်ပေါက်လာသည်။',
      tone: 'Cinematic Mystery',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third Person Limited',
      language: 'myanmar',
      target_audience: 'General Adult',
    },
    story_structure: {
      opening_hook: 'မိုးသည်းထန်သောညတွင် တံခါးခေါက်သံ',
      inciting_incident: 'ဓာတ်ပုံဟောင်း တွေ့ရှိခြင်း',
      first_turning_point: 'ဘူတာဟောင်း သဲလွန်စ',
      rising_action: 'သဲလွန်စများ လိုက်လံစုံစမ်းခြင်း',
      midpoint_shift: 'ဦးသိန်း၏ လျှို့ဝှက်ချက်',
      complications_escalation: 'သက်သေများ ပျောက်ဆုံးခြင်း',
      dark_night_all_is_lost: 'မေသူ တစ်ယောက်တည်း ပိတ်မိခြင်း',
      climax: 'မီးရထားဘူတာဟောင်းတွင် တွေ့ဆုံခြင်း',
      falling_action: 'အဖြစ်မှန် ရှင်းလင်းခြင်း',
      resolution: 'မိသားစုပြန်လည်နားလည်မှု ရရှိခြင်း',
      ending_impact: 'ငြိမ်းချမ်းသော မျှော်လင့်ချက်',
    },
    character_architecture: [
      {
        character_id: 'CHAR_001',
        name: 'မေသူ',
        role: 'protagonist',
        age: '26',
        appearance: 'ဆံပင်ရှည်၊ မိုးကာအင်္ကျီအပြာ',
        clothing: 'မိုးကာအင်္ကျီအပြာနှင့် လွယ်အိတ်',
        speech_pattern: 'တည်ငြိမ်ပြတ်သားသော စကားပြောဟန်',
        background: 'သတင်းထောက်ဟောင်း',
        personality: 'စူးစမ်းတတ်ပြီး စိတ်ဓာတ်ခိုင်မာသူ',
        motivation_goal: 'အစ်ကိုဖြစ်သူ၏ အဖြစ်မှန်ကို ရှာဖွေရန်',
        internal_conflict: 'မိသားစုဂုဏ်သိက္ခာနှင့် အမှန်တရားကြား ဒွိဟ',
        character_arc: 'သံသယမှ ယုံကြည်မှုဆီသို့',
        relationships: [
          {
            target_character_id: 'CHAR_002',
            target_name: 'ဦးသိန်း',
            dynamic: 'သံသယနှင့် တင်းမာမှု',
          },
        ],
        visual_identity_notes: 'Always wears silver hairpin',
      },
      {
        character_id: 'CHAR_002',
        name: 'ဦးသိန်း',
        role: 'supporting',
        age: '58',
        appearance: 'ဆံပင်ဖြူစ၊ မျက်နှာတည်ငြိမ်',
        clothing: 'အဖြူရောင် လက်ရှည်အင်္ကျီ',
        speech_pattern: 'တိတ်ဆိတ်ပြီး စကားချင့်ချိန်ပြောသူ',
        background: 'ဘူတာဟောင်း၏ ယခင်ဝန်ထမ်း',
        personality: 'သတိကြီးပြီး လျှို့ဝှက်ချက်ထိန်းသိမ်းသူ',
        motivation_goal: 'မိသားစုကို ကာကွယ်ရန်',
        internal_conflict: 'အမှန်တရားကို ဖော်ပြရမည့်အချိန်',
        character_arc: 'သံသယမှ ပူးပေါင်းမှုဆီသို့',
        relationships: [],
        visual_identity_notes: 'Older railway worker',
      },
    ],
    world_building: {
      setting_and_era: '၁၉၉၈ ခုနှစ် ရန်ကုန်မြို့',
      atmosphere_and_culture: 'မိုးရာသီ ရန်ကုန်မြို့ဟောင်း',
      rules_and_constraints: [
        {
          rule_id: 'RULE_001',
          title: 'Realistic Historical Grounding',
          description: 'ခေတ်ကာလနှင့် မကိုက်ညီသော နည်းပညာများ မပါဝင်ရ။',
          scope: 'world',
        },
      ],
      locations: [
        {
          location_id: 'LOC_001',
          name: 'ဘူတာကြီးဟောင်း',
          atmosphere: 'လျှို့ဝှက်ဆန်းကြယ်ပြီး အေးစက်သော',
          visual_details: 'Old brick arches with amber streetlamps',
          story_significance: 'အဓိက သဲလွန်စ နေရာ',
        },
      ],
      important_objects: [
        {
          object_id: 'OBJ_001',
          name: 'ဓာတ်ပုံဟောင်း',
          description: '၁၉၈၈ ခုနှစ်က ရိုက်ကူးထားသော ဓာတ်ပုံ',
          current_owner_id: 'CHAR_001',
          current_location_id: 'LOC_001',
          narrative_role: 'အဓိက သဲလွန်စ',
        },
      ],
    },
    plot_architecture: {
      central_conflict: 'မေသူသည် မိသားစုဂုဏ်သိက္ခာနှင့် အမှန်တရားကြား ရွေးချယ်ရသည်။',
      main_plot: 'ပျောက်ဆုံးနေသော ဓာတ်ပုံ၏ အဖြစ်မှန်ကို ရှာဖွေခြင်း',
      subplots: [
        {
          subplot_id: 'THREAD_001',
          title: 'ပျောက်ဆုံးနေသော ဓာတ်ပုံ',
          description: 'ဓာတ်ပုံထဲက တတိယလူ မည်သူနည်း',
          resolution_target: 'အခန်း ၃ တွင် ပေါ်လွင်မည်',
        },
      ],
      major_twists: ['ဦးသိန်းသည် သက်သေကို ကာကွယ်နေခြင်းဖြစ်သည်'],
      foreshadowing_seeds: ['ဓာတ်ပုံနောက်ကျောမှ နေ့စွဲ'],
      mystery_payoffs: ['တတိယလူ၏ အမည်'],
    },
    ending_architecture: {
      ending_type: 'Resolution',
      planned_ending: 'အမှန်တရားကို ဖော်ထုတ်ပြီး ပြန်လည်သင့်မြတ်ခြင်း',
      climax_payoff: 'မီးရထားဘူတာဟောင်းတွင် အဖြစ်မှန် ပေါ်ပေါက်ခြင်း',
      final_character_states: [
        {
          character_id: 'CHAR_001',
          character_name: 'မေသူ',
          final_state: 'အမှန်တရားကို လက်ခံ၍ ငြိမ်းချမ်းသွားသည်',
        },
      ],
      final_emotional_resonance: 'ကြည်နူးဖွယ်ရာ ငြိမ်းချမ်းမှု',
    },
    chapter_outlines: [
      {
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'မိုးညသဲလွန်စ',
        objective: 'မေသူ ဓာတ်ပုံဟောင်းကို တွေ့ရှိခြင်း',
        key_turning_point: 'ဓာတ်ပုံနောက်ကျောမှ နေ့စွဲ',
        estimated_parts_count: 2,
        planned_parts: [],
        status: 'not_started',
        approval_status: 'not_required',
        chapter_summary: 'မိုးရွာသောညတွင် စာအိတ်တစ်အိတ် ရောက်လာသည်။',
        location: 'ဘူတာကြီးဟောင်း',
        characters_involved: ['မေသူ'],
        ending_hook_or_transition: 'ဘူတာဟောင်းသို့ ထွက်ခွာရန် ဆုံးဖြတ်လိုက်သည်။',
        estimated_word_length: 1500,
      },
    ],
  };
}

test('initializeContinuityMemoryFromBlueprint merges additively while preserving runtime chapter deltas and static canon', () => {
  let proj = createEmptyProject('PROJECT_MEM_01', 'မိုးစက်ပုံပြင်');
  proj = applyGeneratedStoryBlueprint(proj, makeBlueprintPayload(), 'Initial blueprint');
  proj = approveStoryBlueprintTransaction(proj, 'Approve v1');

  // Simulate runtime progress recorded during approved Chapter 1
  proj.story_memory.character_memory = [
    {
      character_id: 'CHAR_001',
      name: 'မေသူ',
      status: 'alive',
      current_location: 'ဆေးရုံ',
      emotional_state: 'စိုးရိမ်ထိတ်လန့်နေသည်',
      physical_state: 'လက်မောင်းတွင် ဒဏ်ရာရထားသည်',
      known_secrets_facts: ['ဘူတာဟောင်းတွင် သော့ချက်ရှိသည်'],
      possessions: ['ဓာတ်ပုံဟောင်း', 'သော့တစ်ချောင်း'],
      relationships_state: [
        {
          target_character_id: 'CHAR_002',
          target_character_name: 'ဦးသိန်း',
          relation_type: 'ယုံကြည်မှု စတင်တည်ဆောက်နေသည်',
          dynamic_notes: 'အမှန်တရား တစ်စိတ်တစ်ပိုင်း ပြောပြပြီး',
        },
      ],
      last_updated_chapter_id: 'CH_001',
      last_updated_chapter_number: 1,
    },
    {
      character_id: 'CHAR_RUNTIME_99',
      name: 'ဘူတာစောင့် ဦးဘ',
      status: 'alive',
      current_location: 'ဘူတာကြီးဟောင်း',
      emotional_state: 'တည်ငြိမ်',
      physical_state: 'ကျန်းမာ',
      known_secrets_facts: [],
      possessions: ['မီးအိမ်'],
      relationships_state: [],
      last_updated_chapter_id: 'CH_001',
      last_updated_chapter_number: 1,
    },
  ];

  proj.story_memory.location_memory = [
    {
      location_id: 'LOC_001',
      name: 'ဘူတာကြီးဟောင်း',
      current_condition: 'မိုးရေလျှံပြီး တံခါးပျက်စီးနေသည်',
      discovered_clues: ['ခြေရာဟောင်းများ'],
      last_visited_chapter_id: 'CH_001',
    },
    {
      location_id: 'LOC_RUNTIME_99',
      name: 'လျှို့ဝှက်မြေအောက်ခန်း',
      current_condition: 'တံခါးပွင့်သွားပြီ',
      discovered_clues: ['သေတ္တာဟောင်း'],
      last_visited_chapter_id: 'CH_001',
    },
  ];

  proj.story_memory.object_memory = [
    {
      object_id: 'OBJ_001',
      name: 'ဓာတ်ပုံဟောင်း',
      current_owner: 'CHAR_RUNTIME_99',
      current_location: 'LOC_RUNTIME_99',
      status: 'intact',
      last_updated_chapter_id: 'CH_001',
    },
  ];

  // Mutate unapproved working draft on top-level story_blueprint while approved BVER_001 remains canon
  proj.story_blueprint!.character_architecture[0].name = 'Draft Unapproved Rename';
  proj.story_blueprint!.character_architecture[0].relationships.push({
    target_character_id: 'CHAR_003',
    target_name: 'ကိုမင်း',
    dynamic: 'မိတ်ဆွေဟောင်း',
  });
  proj.story_blueprint!.status = 'under_review';
  proj.project.updated_at = nowIso();

  const merged = initializeContinuityMemoryFromBlueprint(proj);
  const charMem = merged.story_memory.character_memory ?? [];
  const locMem = merged.story_memory.location_memory ?? [];
  const objMem = merged.story_memory.object_memory ?? [];

  // Static approved canon (BVER_001) is read instead of unapproved draft rename
  const mayThuMem = charMem.find((c) => c.character_id === 'CHAR_001');
  assert.ok(mayThuMem);
  assert.equal(mayThuMem.name, 'မေသူ');
  assert.equal(mayThuMem.status, 'alive');
  assert.equal(mayThuMem.current_location, 'ဆေးရုံ');
  assert.equal(mayThuMem.physical_state, 'လက်မောင်းတွင် ဒဏ်ရာရထားသည်');
  assert.deepEqual(mayThuMem.possessions, ['ဓာတ်ပုံဟောင်း', 'သော့တစ်ချောင်း']);
  assert.equal(mayThuMem.relationships_state[0].relation_type, 'ယုံကြည်မှု စတင်တည်ဆောက်နေသည်');
  // Unapproved draft relationship CHAR_003 was NOT leaked into memory
  assert.equal(
    mayThuMem.relationships_state.some((r) => r.target_character_id === 'CHAR_003'),
    false
  );

  // Runtime-only character & location are preserved
  assert.ok(charMem.some((c) => c.character_id === 'CHAR_RUNTIME_99'));
  assert.ok(locMem.some((l) => l.location_id === 'LOC_RUNTIME_99'));

  // Visited location & updated object preserve runtime deltas rather than resetting to blueprint baseline
  const loc1 = locMem.find((l) => l.location_id === 'LOC_001');
  assert.equal(loc1?.current_condition, 'မိုးရေလျှံပြီး တံခါးပျက်စီးနေသည်');
  assert.deepEqual(loc1?.discovered_clues, ['ခြေရာဟောင်းများ']);

  const obj1 = objMem.find((o) => o.object_id === 'OBJ_001');
  assert.equal(obj1?.current_owner, 'CHAR_RUNTIME_99');
  assert.equal(obj1?.current_location, 'LOC_RUNTIME_99');

  // Approved canon snapshot in versions[] remains intact with valid hash
  const canonVer = merged.story_blueprint!.versions.find(
    (v) => v.version_id === merged.story_blueprint!.approved_version_id
  )!;
  assert.equal(canonVer.content_hash, computeBlueprintContentHash(canonVer));
});


test('unapproved Blueprint drafts cannot initialize Continuity Memory or commit chapter proposals', () => {
  let project = createEmptyProject('PROJECT_DRAFT_MEMORY', 'Draft Isolation');
  project = applyGeneratedStoryBlueprint(project, makeBlueprintPayload(), 'Unapproved draft');
  project.story_memory.character_memory = [{
    character_id: 'CHAR_RUNTIME', name: 'Runtime Character', status: 'alive',
    current_location: 'Local Archive', emotional_state: 'Calm', physical_state: 'Healthy',
    known_secrets_facts: [], possessions: [], relationships_state: [],
    last_updated_chapter_id: null, last_updated_chapter_number: null,
  }];

  const initialized = initializeContinuityMemoryFromBlueprint(project);
  assert.deepEqual(initialized.story_memory.character_memory, project.story_memory.character_memory);
  assert.equal(initialized.story_memory.character_memory?.some((entry) => entry.character_id === 'CHAR_001'), false);

  assert.throws(
    () => commitChapterToContinuityMemory(project, 'CH_001', {
      new_facts: [], character_changes: [], timeline_events: [],
      plot_thread_changes: [], location_changes: [], object_changes: [],
    }, 'Draft summary', 'Draft ending'),
    /must be explicitly approved/i
  );
});


function createApprovedMultiChapterContinuityProject(
  options: { duplicateCharacterNames?: boolean } = {}
) {
  const project = createEmptyProject('PROJECT_CONTINUITY_CHRONOLOGY', 'Continuity Chronology');
  const payload = makeBlueprintPayload();
  if (options.duplicateCharacterNames && payload.character_architecture.length > 1) {
    const duplicateName = payload.character_architecture[0].name;
    const duplicateCharacterId = payload.character_architecture[1].character_id;
    payload.character_architecture[1].name = duplicateName;
    for (const character of payload.character_architecture) {
      for (const relationship of character.relationships) {
        if (relationship.target_character_id === duplicateCharacterId) {
          relationship.target_name = duplicateName;
        }
      }
    }
  }
  const first = payload.chapter_outlines[0];
  payload.chapter_outlines = [
    first,
    { ...first, chapter_id: 'CH_002', chapter_number: 2, title: 'အခန်း ၂', objective: 'ဒုတိယသဲလွန်စ', key_turning_point: 'သော့ရရှိခြင်း' },
    { ...first, chapter_id: 'CH_003', chapter_number: 3, title: 'အခန်း ၃', objective: 'တတိယသဲလွန်စ', key_turning_point: 'အမှန်တရား' },
    { ...first, chapter_id: 'CH_004', chapter_number: 4, title: 'အခန်း ၄', objective: 'နောက်ပိုင်းဖြစ်ရပ်', key_turning_point: 'နောက်ဆုံးဖော်ထုတ်ချက်' },
  ];
  const generated = applyGeneratedStoryBlueprint(project, payload, 'Approved chronology fixture');
  const approved = approveStoryBlueprintTransaction(generated, 'Approve chronology fixture');
  const blueprint = approved.story_blueprint!;
  const approvedChapter = (chapterId: string, chapterNumber: number) => ({
    chapter_id: chapterId,
    chapter_number: chapterNumber,
    title: `Approved Chapter ${chapterNumber}`,
    objective: 'Approved chapter fixture',
    status: 'completed' as const,
    approval_status: 'approved' as const,
    parts: [],
    chapter_summary: '',
    chapter_ending: '',
    approved_version_id: `CHVER_${chapterNumber}`,
    approved_at: '2026-01-01T00:00:00.000Z',
    chapter_lifecycle_status: 'APPROVED' as const,
    explicitly_approved_by_user: true,
    source_blueprint_version: blueprint.approved_version_number,
    source_blueprint_version_id: blueprint.approved_version_id,
    source_blueprint_hash: blueprint.approved_content_hash,
  });
  approved.chapters = [
    approvedChapter('CH_001', 1),
    approvedChapter('CH_002', 2),
    approvedChapter('CH_004', 4),
  ];
  return approved;
}

test('Blueprint memory initialization never maps ambiguous duplicate names across stable Character IDs', () => {
  const project = createApprovedMultiChapterContinuityProject({ duplicateCharacterNames: true });
  const canonicalCharacters = project.story_blueprint!.character_architecture;
  const duplicateName = canonicalCharacters[0].name;

  const makeCharacter = (
    characterId: string,
    characterName: string,
    locationName: string
  ): (typeof project.characters)[number] => ({
    character_id: characterId,
    character_name: characterName,
    identity: {
      age: null,
      role: '',
      appearance: '',
      personality: '',
      backstory: '',
      speech_pattern: '',
      arc_goal: '',
    },
    current_state: {
      location_id: null,
      location_name: locationName,
      physical_condition: 'Healthy',
      emotional_condition: 'Calm',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: '',
    },
    state_history: [],
  });

  project.characters = [
    makeCharacter('CHAR_001', duplicateName, 'Location for CHAR_001'),
    makeCharacter('CHAR_002', duplicateName, 'Location for CHAR_002'),
  ];
  project.story_memory.character_memory = [{
    character_id: 'LEGACY_CHAR_001',
    name: duplicateName,
    status: 'alive',
    current_location: 'Ambiguous legacy location',
    emotional_state: 'Ambiguous legacy emotion',
    physical_state: 'Healthy',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [],
    last_updated_chapter_id: 'CH_001',
    last_updated_chapter_number: 1,
  }];

  const initialized = initializeContinuityMemoryFromBlueprint(project);
  const firstMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === 'CHAR_001'
  );
  const secondMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === 'CHAR_002'
  );
  assert.ok(firstMemory);
  assert.ok(secondMemory);
  assert.equal(firstMemory.current_location, 'Location for CHAR_001');
  assert.equal(secondMemory.current_location, 'Location for CHAR_002');
  assert.notEqual(firstMemory.current_location, 'Ambiguous legacy location');
  assert.notEqual(secondMemory.current_location, 'Ambiguous legacy location');
});

test('Blueprint memory initialization never migrates a name match owned by another canonical Character ID', () => {
  const project = createApprovedMultiChapterContinuityProject();
  const [firstCharacter, secondCharacter] = project.story_blueprint!.character_architecture;
  project.characters = project.characters.filter(
    (character) => character.character_id === secondCharacter.character_id
  );
  project.characters[0].character_name = firstCharacter.name;
  project.story_memory.character_memory = [{
    character_id: secondCharacter.character_id,
    name: firstCharacter.name,
    status: 'deceased',
    current_location: 'State owned by the second canonical ID',
    emotional_state: 'State owned by the second canonical ID',
    physical_state: 'deceased',
    known_secrets_facts: ['Second ID private fact'],
    possessions: [],
    relationships_state: [],
    last_updated_chapter_id: 'CH_001',
    last_updated_chapter_number: 1,
  }];

  const initialized = initializeContinuityMemoryFromBlueprint(project);
  const firstMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === firstCharacter.character_id
  );
  const secondMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === secondCharacter.character_id
  );
  assert.ok(firstMemory);
  assert.ok(secondMemory);
  assert.notEqual(firstMemory.current_location, 'State owned by the second canonical ID');
  assert.notEqual(firstMemory.emotional_state, 'State owned by the second canonical ID');
  assert.equal(secondMemory.current_location, 'State owned by the second canonical ID');
  assert.equal(secondMemory.emotional_state, 'State owned by the second canonical ID');
  assert.deepEqual(secondMemory.known_secrets_facts, ['Second ID private fact']);
});

test('Blueprint initialization migrates unique legacy relationships to the approved target Character ID', () => {
  const project = createApprovedMultiChapterContinuityProject();
  const [sourceCharacter, targetCharacter] = project.story_blueprint!.character_architecture;
  project.story_memory.character_memory = [{
    character_id: sourceCharacter.character_id,
    name: sourceCharacter.name,
    status: 'alive',
    current_location: 'Baseline location',
    emotional_state: 'Calm',
    physical_state: 'Healthy',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [{
      target_character_id: 'LEGACY_TARGET_ID',
      target_character_name: targetCharacter.name,
      relation_type: 'Runtime trust',
      dynamic_notes: 'Preserve approved legacy relationship detail',
    }],
    last_updated_chapter_id: null,
    last_updated_chapter_number: null,
  }];

  const initialized = initializeContinuityMemoryFromBlueprint(project);
  const sourceMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === sourceCharacter.character_id
  );
  assert.ok(sourceMemory);
  const migratedRelationship = sourceMemory.relationships_state.find(
    (relationship) => relationship.target_character_id === targetCharacter.character_id
  );
  assert.ok(migratedRelationship);
  assert.equal(migratedRelationship.relation_type, 'Runtime trust');
  assert.equal(migratedRelationship.dynamic_notes, 'Preserve approved legacy relationship detail');
  assert.equal(
    sourceMemory.relationships_state.some(
      (relationship) => relationship.target_character_id === 'LEGACY_TARGET_ID'
    ),
    false
  );
});

test('Blueprint initialization does not merge duplicate relationship names across different Character IDs', () => {
  const project = createApprovedMultiChapterContinuityProject({ duplicateCharacterNames: true });
  const [sourceCharacter, targetCharacter] = project.story_blueprint!.character_architecture;
  const duplicateName = sourceCharacter.name;
  project.story_memory.character_memory = [{
    character_id: sourceCharacter.character_id,
    name: sourceCharacter.name,
    status: 'alive',
    current_location: 'Baseline location',
    emotional_state: 'Calm',
    physical_state: 'Healthy',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [{
      target_character_id: 'CHAR_OTHER',
      target_character_name: duplicateName,
      relation_type: 'Existing distinct relationship',
      dynamic_notes: 'Do not redirect this relationship by duplicate name',
    }],
    last_updated_chapter_id: null,
    last_updated_chapter_number: null,
  }];

  const initialized = initializeContinuityMemoryFromBlueprint(project);
  const sourceMemory = initialized.story_memory.character_memory?.find(
    (entry) => entry.character_id === sourceCharacter.character_id
  );
  assert.ok(sourceMemory);
  assert.ok(
    sourceMemory.relationships_state.some(
      (relationship) =>
        relationship.target_character_id === 'CHAR_OTHER' &&
        relationship.relation_type === 'Existing distinct relationship'
    )
  );
  assert.ok(
    sourceMemory.relationships_state.some(
      (relationship) =>
        relationship.target_character_id === targetCharacter.character_id
    ),
    'The approved target relationship must be added by stable ID even when its name is duplicated.'
  );
});

test('continuity audit uses only prior explicitly approved character state for the target chapter', () => {
  const project = createApprovedMultiChapterContinuityProject();
  project.story_memory.character_memory = [
    {
      character_id: 'CHAR_001',
      name: 'မေသူ',
      status: 'deceased',
      current_location: 'ဘူတာကြီးဟောင်း',
      emotional_state: 'unknown',
      physical_state: 'deceased',
      known_secrets_facts: [],
      possessions: [],
      relationships_state: [],
      last_updated_chapter_id: 'CH_004',
      last_updated_chapter_number: 4,
    },
    {
      character_id: 'CHAR_002',
      name: 'ဦးသိန်း',
      status: 'deceased',
      current_location: 'ဘူတာကြီးဟောင်း',
      emotional_state: 'unknown',
      physical_state: 'deceased',
      known_secrets_facts: [],
      possessions: [],
      relationships_state: [],
      last_updated_chapter_id: 'CH_002',
      last_updated_chapter_number: 2,
    },
  ];

  const prose = 'မေသူသည် မိုးရွာသောညတွင် စာအုပ်ကို ကိုင်ထားသည်။ ဦးသိန်း ပြောသည်။ '.repeat(5);
  const result = validateChapterContinuityAgainstMemory(project, 'CH_003', prose);

  assert.equal(result.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_001_CH_003'), false);
  assert.equal(result.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_002_CH_003'), true);
  assert.equal(result.continuityReport.status, 'blocked_critical');
});

test('continuity audit rejects number-only and mismatched Chapter provenance for approved Blueprint memory', () => {
  const project = createApprovedMultiChapterContinuityProject();
  const makeMemory = (
    characterId: string,
    name: string,
    chapterId: string | null,
    chapterNumber: number | null
  ) => ({
    character_id: characterId,
    name,
    status: 'deceased' as const,
    current_location: 'ဘူတာကြီးဟောင်း',
    emotional_state: 'unknown',
    physical_state: 'deceased',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [],
    last_updated_chapter_id: chapterId,
    last_updated_chapter_number: chapterNumber,
  });
  const prose = 'မေသူ ပြောသည်။ ဦးသိန်း ပြောသည်။ '.repeat(5);

  project.story_memory.character_memory = [
    makeMemory('CHAR_001', 'မေသူ', null, 2),
    makeMemory('CHAR_002', 'ဦးသိန်း', 'CH_002', 1),
  ];
  const unverifiedResult = validateChapterContinuityAgainstMemory(project, 'CH_003', prose);
  assert.equal(
    unverifiedResult.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_001_CH_003'),
    false,
    'A chapter number without a source Chapter ID is not verified provenance.'
  );
  assert.equal(
    unverifiedResult.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_002_CH_003'),
    false,
    'A source Chapter ID and Chapter Number mismatch must be excluded.'
  );

  project.story_memory.character_memory = [
    makeMemory('CHAR_002', 'ဦးသိန်း', 'CH_002', 2),
  ];
  const verifiedResult = validateChapterContinuityAgainstMemory(project, 'CH_003', prose);
  assert.equal(
    verifiedResult.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_002_CH_003'),
    true,
    'A prior explicitly approved chapter with matching provenance remains eligible.'
  );
});

test('continuity audit reads era and world rules from approved Blueprint, not mutable unapproved draft fields', () => {
  const project = createApprovedMultiChapterContinuityProject();
  project.story_blueprint!.world_building.setting_and_era = '2026 modern Yangon';
  project.story_blueprint!.world_building.rules_and_constraints = [];

  const prose = 'မေသူသည် smartphone ကို အသုံးပြုပြီး သတင်းကို စစ်ဆေးခဲ့သည်။ '.repeat(5);
  const result = validateChapterContinuityAgainstMemory(project, 'CH_003', prose);

  assert.equal(result.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_ERA_CH_003'), true);
  assert.equal(result.continuityReport.status, 'blocked_critical');
});


test('continuity audit ignores unapproved Blueprint drafts and their unapproved character memory', () => {
  let project = createEmptyProject('PROJECT_UNAPPROVED_AUDIT', 'Unapproved Audit');
  project = applyGeneratedStoryBlueprint(project, makeBlueprintPayload(), 'Unapproved only');
  project.story_blueprint!.world_building.setting_and_era = '1998 Yangon';
  project.story_memory.character_memory = [{
    character_id: 'CHAR_001',
    name: 'မေသူ',
    status: 'deceased',
    current_location: 'ဘူတာကြီးဟောင်း',
    emotional_state: 'unknown',
    physical_state: 'deceased',
    known_secrets_facts: [],
    possessions: [],
    relationships_state: [],
    last_updated_chapter_id: null,
    last_updated_chapter_number: null,
  }];

  const prose = 'မေသူသည် smartphone ကို အသုံးပြုပြီး သတင်းကို စစ်ဆေးခဲ့သည်။ '.repeat(5);
  const result = validateChapterContinuityAgainstMemory(project, 'CH_001', prose);

  assert.equal(result.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_ERA_CH_001'), false);
  assert.equal(result.continuityReport.issues.some((issue) => issue.issue_id === 'CONT_DEAD_CHAR_001_CH_001'), false);
});

test('chapter continuity audit and commit resolve character changes by stable ID when names conflict', () => {
  const project = createApprovedMultiChapterContinuityProject();
  const blueprintCharacters = project.story_blueprint!.character_architecture;
  const firstCanon = blueprintCharacters.find((character) => character.character_id === 'CHAR_001')!;
  const secondCanon = blueprintCharacters.find((character) => character.character_id === 'CHAR_002')!;
  project.story_memory.character_states = [firstCanon, secondCanon].map((character) => ({
    character_id: character.character_id,
    character_name: character.name,
    identity: {
      age: character.age ?? null,
      role: character.role,
      appearance: character.appearance ?? '',
      personality: character.personality,
      backstory: character.background ?? '',
      speech_pattern: character.speech_pattern ?? '',
      arc_goal: character.character_arc,
    },
    current_state: {
      location_id: null,
      location_name: `${character.name} baseline location`,
      physical_condition: 'Healthy',
      emotional_condition: 'Calm',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: character.clothing ?? '',
    },
    state_history: [],
  }));
  project.story_memory.character_memory = [
    {
      character_id: 'CHAR_001',
      name: firstCanon.name,
      status: 'deceased',
      current_location: 'First character baseline location',
      emotional_state: 'Grieving',
      physical_state: 'deceased',
      known_secrets_facts: [],
      possessions: [],
      relationships_state: [],
      last_updated_chapter_id: 'CH_001',
      last_updated_chapter_number: 1,
    },
    {
      character_id: 'CHAR_002',
      name: secondCanon.name,
      status: 'alive',
      current_location: 'Second character baseline location',
      emotional_state: 'Calm',
      physical_state: 'Healthy',
      known_secrets_facts: [],
      possessions: [],
      relationships_state: [],
      last_updated_chapter_id: 'CH_001',
      last_updated_chapter_number: 1,
    },
  ];

  const proposal: MemoryUpdateProposal = {
    new_facts: [],
    character_changes: [{
      character_id: 'CHAR_002',
      character_name: firstCanon.name,
      location_id: null,
      location_name: 'Updated by CHAR_002',
      physical_condition: 'Healthy',
      emotional_condition: 'Steady',
      new_knowledge: [],
      new_possessions: [],
      removed_possessions: [],
      clothing: null,
      relationship_updates: [],
      visual_change_note: null,
    }],
    timeline_events: [],
    plot_thread_changes: [],
    location_changes: [],
    object_changes: [],
  };

  const audit = validateChapterContinuityAgainstMemory(
    project,
    'CH_003',
    'မေသူသည် စာအုပ်ကို ဖတ်နေသည်။ '.repeat(5),
    proposal
  );
  assert.equal(
    audit.warnings.some((warning) => warning.includes('marked deceased in Continuity Memory')),
    false,
    'The proposal targets CHAR_002; CHAR_001 being deceased must not cause a false warning.'
  );

  const committed = commitChapterToContinuityMemory(
    project,
    'CH_002',
    proposal,
    'Chapter 2 summary',
    'Chapter 2 ending'
  );
  const firstState = committed.story_memory.character_states.find(
    (character) => character.character_id === 'CHAR_001'
  );
  const secondState = committed.story_memory.character_states.find(
    (character) => character.character_id === 'CHAR_002'
  );
  const firstMemory = committed.story_memory.character_memory?.find(
    (character) => character.character_id === 'CHAR_001'
  );
  const secondMemory = committed.story_memory.character_memory?.find(
    (character) => character.character_id === 'CHAR_002'
  );
  assert.ok(firstState);
  assert.ok(secondState);
  assert.ok(firstMemory);
  assert.ok(secondMemory);
  assert.equal(firstState.current_state.location_name, 'First character baseline location');
  assert.equal(firstState.current_state.emotional_condition, 'Calm');
  assert.equal(secondState.current_state.location_name, 'Updated by CHAR_002');
  assert.equal(secondState.current_state.emotional_condition, 'Steady');
  assert.equal(firstMemory.status, 'deceased');
  assert.equal(firstMemory.current_location, 'First character baseline location');
  assert.equal(secondMemory.current_location, 'Updated by CHAR_002');
  assert.equal(secondMemory.emotional_state, 'Steady');
});

test('approved Blueprint rejects unknown Character IDs and resolves unique legacy name-only memory updates', () => {
  const project = createApprovedMultiChapterContinuityProject();
  const unknownIdProposal: MemoryUpdateProposal = {
    new_facts: [],
    character_changes: [{
      character_id: 'CHAR_NOT_IN_BLUEPRINT',
      character_name: 'မေသူ',
      location_id: null,
      location_name: 'Must not be committed',
      physical_condition: null,
      emotional_condition: 'Unknown character',
      new_knowledge: [],
      new_possessions: [],
      removed_possessions: [],
      clothing: null,
      relationship_updates: [],
      visual_change_note: null,
    }],
    timeline_events: [],
    plot_thread_changes: [],
    location_changes: [],
    object_changes: [],
  };

  const audit = validateChapterContinuityAgainstMemory(
    project,
    'CH_003',
    'မေသူသည် စာအုပ်ကို ဖွင့်ကြည့်လိုက်သည်။ '.repeat(5),
    unknownIdProposal
  );
  assert.equal(audit.continuityReport.status, 'blocked_critical');
  assert.ok(
    audit.continuityReport.issues.some(
      (issue) =>
        issue.severity === 'CRITICAL' &&
        issue.category === 'Canon Reference / Character' &&
        issue.description.includes('CHAR_NOT_IN_BLUEPRINT')
    )
  );
  assert.throws(
    () => commitChapterToContinuityMemory(
      project,
      'CH_002',
      unknownIdProposal,
      'Blocked summary',
      'Blocked ending'
    ),
    /unknown or ambiguous approved Character/i
  );

  const legacyNameOnlyProposal: MemoryUpdateProposal = {
    ...unknownIdProposal,
    character_changes: [{
      ...unknownIdProposal.character_changes[0],
      character_id: '',
      character_name: 'မေသူ',
      location_name: 'Resolved by unique approved name',
      emotional_condition: 'Resolved legacy update',
    }],
  };
  const committed = commitChapterToContinuityMemory(
    project,
    'CH_002',
    legacyNameOnlyProposal,
    'Legacy update summary',
    'Legacy update ending'
  );
  const canonicalMemory = committed.story_memory.character_memory?.find(
    (entry) => entry.character_id === 'CHAR_001'
  );
  assert.ok(canonicalMemory);
  assert.equal(canonicalMemory.current_location, 'Resolved by unique approved name');
  assert.equal(canonicalMemory.emotional_state, 'Resolved legacy update');
  assert.equal(
    committed.story_memory.character_memory?.some(
      (entry) => entry.character_id === 'CHAR_NOT_IN_BLUEPRINT'
    ),
    false
  );
});

test('approved continuity commit stamps the chapter that advances a plot thread', () => {
  const project = createApprovedMultiChapterContinuityProject();
  project.story_memory.active_plot_threads = [{
    thread_id: 'THREAD_001',
    title: 'Old photograph',
    description: 'A third person appears in the photograph.',
    introduced_in: { chapter_id: 'CH_001', part_id: null },
    status: 'active',
    last_updated_at: '2026-01-01T00:00:00.000Z',
    last_updated_chapter_id: 'CH_001',
    planned_resolution: 'Reveal the identity.',
    resolution_reference: null,
  }];

  const committed = commitChapterToContinuityMemory(
    project,
    'CH_002',
    {
      new_facts: [],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [{
        action: 'advance',
        thread_id: 'THREAD_001',
        title: 'Old photograph',
        description: 'The photograph back reveals a date.',
        planned_resolution: 'Reveal the identity.',
      }],
      location_changes: [],
      object_changes: [],
    },
    'Chapter 2 approved summary',
    'Chapter 2 approved ending'
  );

  const updatedThread = committed.story_memory.active_plot_threads.find(
    (thread) => thread.thread_id === 'THREAD_001'
  );
  assert.ok(updatedThread);
  assert.equal(updatedThread.last_updated_chapter_id, 'CH_002');
  assert.ok(updatedThread.description.includes('The photograph back reveals a date.'));
});
