import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import { createEmptyProject } from '../src/core/studioEngine';
import {
  applyGeneratedStoryBlueprint,
  approveStoryBlueprintTransaction,
  type BlueprintPayloadInput,
} from '../src/core/blueprintEngine';
import { executePutProjectUpdate } from './projectPutHandler';
import { configureStoragePaths, getProjectAccessForUser, saveProjectForUser } from './storage';
import { configureReferenceStorageDir } from './referenceStorage';

function makeValidBlueprintPayload(): BlueprintPayloadInput {
  const payload: BlueprintPayloadInput = {
    main_story_info: {
      title: 'မိုးစက်ပုံပြင်',
      genre: ['Mystery'],
      subgenres: [],
      theme: ['သစ္စာ'],
      premise: 'မိုးရွာသောညတွင် ဓာတ်ပုံဟောင်းတစ်ပုံကြောင့် အတိတ်လျှို့ဝှက်ချက် ပေါ်ပေါက်လာသည်။',
      tone: 'Cinematic Mystery',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third Person Limited',
      language: 'myanmar',
      target_audience: 'General Adult',
    },
    story_structure: {
      opening_hook: 'မိုးည တံခါးခေါက်သံ',
      inciting_incident: 'ဓာတ်ပုံ တွေ့ရှိခြင်း',
      first_turning_point: 'ဘူတာဟောင်း သဲလွန်စ',
      rising_action: 'စုံစမ်းခြင်း',
      midpoint_shift: 'ဦးသိန်း၏ လျှို့ဝှက်ချက်',
      complications_escalation: 'သက်သေ ပျောက်ဆုံးခြင်း',
      dark_night_all_is_lost: 'ပိတ်မိခြင်း',
      climax: 'ဘူတာဟောင်း ထိပ်တိုက်တွေ့ဆုံမှု',
      falling_action: 'ရှင်းလင်းခြင်း',
      resolution: 'ပြန်လည်သင့်မြတ်ခြင်း',
      ending_impact: 'ငြိမ်းချမ်းမှု',
    },
    character_architecture: [
      {
        character_id: 'CHAR_001',
        name: 'မေသူ',
        role: 'protagonist',
        age: '26',
        appearance: 'ဆံပင်ရှည်',
        clothing: 'မိုးကာအင်္ကျီအပြာ',
        speech_pattern: 'တည်ငြိမ်သော စကားပြောဟန်',
        background: 'သတင်းထောက်ဟောင်း',
        personality: 'စူးစမ်းတတ်သူ',
        motivation_goal: 'အမှန်တရား ရှာဖွေရန်',
        internal_conflict: 'မိသားစုဂုဏ်သိက္ခာနှင့် အမှန်တရား',
        character_arc: 'သံသယမှ ယုံကြည်မှု',
        relationships: [],
        visual_identity_notes: 'Silver hairpin',
      },
    ],
    world_building: {
      setting_and_era: '၁၉၉၈ ရန်ကုန်',
      atmosphere_and_culture: 'မိုးရာသီ ရန်ကုန်မြို့ဟောင်း',
      rules_and_constraints: [
        {
          rule_id: 'RULE_001',
          title: 'Realistic Grounding',
          description: 'ခေတ်နှင့် ကိုက်ညီရမည်။',
          scope: 'world',
        },
      ],
      locations: [
        {
          location_id: 'LOC_001',
          name: 'ဘူတာကြီးဟောင်း',
          atmosphere: 'လျှို့ဝှက်သော',
          visual_details: 'Brick arches',
          story_significance: 'အဓိက သဲလွန်စ နေရာ',
        },
      ],
      important_objects: [],
    },
    plot_architecture: {
      central_conflict: 'အမှန်တရားနှင့် မိသားစုဂုဏ်သိက္ခာကြား ပဋိပက္ခ',
      main_plot: 'ပျောက်ဆုံးနေသော ဓာတ်ပုံ၏ အဖြစ်မှန်ကို ရှာဖွေခြင်း',
      subplots: [
        {
          subplot_id: 'THREAD_001',
          title: 'ဓာတ်ပုံဟောင်း',
          description: 'တတိယလူ မည်သူနည်း',
          resolution_target: 'အခန်း ၂',
        },
      ],
      major_twists: ['ဦးသိန်း ကူညီနေခြင်း'],
      foreshadowing_seeds: ['နေ့စွဲ'],
      mystery_payoffs: ['တတိယလူ အမည်'],
    },
    ending_architecture: {
      ending_type: 'Resolution',
      planned_ending: 'အမှန်တရား ဖော်ထုတ်နိုင်ခြင်း',
      climax_payoff: 'ဘူတာဟောင်းတွင် အဖြစ်မှန် ပေါ်ပေါက်ခြင်း',
      final_character_states: [
        {
          character_id: 'CHAR_001',
          character_name: 'မေသူ',
          final_state: 'ငြိမ်းချမ်းသွားသည်',
        },
      ],
      final_emotional_resonance: 'ငြိမ်းချမ်းမှု',
    },
    chapter_outlines: [
      {
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'မိုးည',
        objective: 'သဲလွန်စ တွေ့ရှိခြင်း',
        key_turning_point: 'နေ့စွဲ',
        estimated_parts_count: 2,
        planned_parts: [],
        status: 'not_started',
        approval_status: 'not_required',
        chapter_summary: 'စာအိတ် ရောက်လာသည်။',
        location: 'ဘူတာကြီးဟောင်း',
        characters_involved: ['မေသူ'],
        ending_hook_or_transition: 'ထွက်ခွာသည်။',
        estimated_word_length: 1500,
      },
    ],
  };
  (payload.main_story_info as unknown as Record<string, unknown>).art_visual_style =
    'Cinematic 2D anime drama, warm golden-hour lighting, 35mm cinematic camera aesthetic, and a muted amber palette.';
  return payload;
}

test('PUT /api/projects/:id handler enforces optimistic concurrency, blueprint integrity, and local .studio_data atomic persistence', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-put-test-'));
  try {
    configureStoragePaths(tempDir);
    configureReferenceStorageDir(tempDir);

    const uid = 'uid_put_tester';
    let proj = createEmptyProject('PROJECT_PUT_01', 'မိုးစက်ပုံပြင်');
    proj.owner_uid = uid;
    proj = applyGeneratedStoryBlueprint(proj, makeValidBlueprintPayload(), 'Initial');
    proj = approveStoryBlueprintTransaction(proj, 'Approved v1');
    saveProjectForUser(proj, uid);

    const savedBefore = getProjectAccessForUser('PROJECT_PUT_01', uid);
    assert.equal(savedBefore.status, 'ok');
    if (savedBefore.status !== 'ok') throw new Error('Expected owned project');

    // 1. Stale expectedUpdatedAt header triggers 409 VERSION_CONFLICT without overwriting disk
    const conflictResult = executePutProjectUpdate({
      uid,
      existing: savedBefore.project,
      rawBody: {
        story_input: {
          ...savedBefore.project.story_input,
          title: 'Stale Overwrite Attempt',
        },
      },
      expectedUpdatedAtHeader: '2020-01-01T00:00:00.000Z',
    });
    assert.equal(conflictResult.statusCode, 409);
    assert.equal((conflictResult.body as { code?: string }).code, 'VERSION_CONFLICT');
    const afterConflict = getProjectAccessForUser('PROJECT_PUT_01', uid);
    assert.equal(afterConflict.status, 'ok');
    if (afterConflict.status === 'ok') {
      assert.equal(afterConflict.project.project.title, 'မိုးစက်ပုံပြင်');
    }

    // 2. Tampered approved blueprint pointer fails with 400 INVALID_BLUEPRINT_CANON
    const tamperedBp = structuredClone(savedBefore.project.story_blueprint!);
    tamperedBp.approved_content_hash = 'tampered_bad_hash';
    const invalidCanonResult = executePutProjectUpdate({
      uid,
      existing: savedBefore.project,
      rawBody: { story_blueprint: tamperedBp },
      expectedUpdatedAtHeader: savedBefore.project.project.updated_at,
    });
    assert.equal(invalidCanonResult.statusCode, 400);
    assert.equal((invalidCanonResult.body as { code?: string }).code, 'INVALID_BLUEPRINT_CANON');

    // 3. Changed Blueprint payloads with dangling Canon references are rejected before persistence.
    const invalidReferencesBp = structuredClone(savedBefore.project.story_blueprint!);
    invalidReferencesBp.character_architecture[0].relationships = [
      {
        target_character_id: 'CHAR_MISSING',
        target_name: 'Missing Character',
        dynamic: 'friend',
      },
    ];
    const invalidReferencesResult = executePutProjectUpdate({
      uid,
      existing: savedBefore.project,
      rawBody: { story_blueprint: invalidReferencesBp },
      expectedUpdatedAtHeader: savedBefore.project.project.updated_at,
    });
    assert.equal(invalidReferencesResult.statusCode, 400);
    assert.equal(
      (invalidReferencesResult.body as { code?: string }).code,
      'INVALID_BLUEPRINT_REFERENCES'
    );

    // 4. Malformed Blueprint field types fail before the local project file is mutated.
    const malformedSchemaBp = structuredClone(savedBefore.project.story_blueprint!);
    (malformedSchemaBp.main_story_info as unknown as Record<string, unknown>).title = 123;
    const malformedSchemaResult = executePutProjectUpdate({
      uid,
      existing: savedBefore.project,
      rawBody: { story_blueprint: malformedSchemaBp },
      expectedUpdatedAtHeader: savedBefore.project.project.updated_at,
    });
    assert.equal(malformedSchemaResult.statusCode, 400);
    assert.equal((malformedSchemaResult.body as { code?: string }).code, 'BLUEPRINT_SCHEMA_INVALID');

    // 4. A delayed AI Blueprint response cannot overwrite a newer project edit.
    const newerExisting = structuredClone(savedBefore.project);
    newerExisting.project.updated_at = '2026-12-10T12:00:00.000Z';
    const staleGeneratedBlueprint = structuredClone(savedBefore.project.story_blueprint!);
    staleGeneratedBlueprint.main_story_info.premise = 'Stale AI premise';
    const staleGenerationResult = executePutProjectUpdate({
      uid,
      existing: newerExisting,
      rawBody: { story_blueprint: staleGeneratedBlueprint },
      expectedUpdatedAtHeader: savedBefore.project.project.updated_at,
    });
    assert.equal(staleGenerationResult.statusCode, 409);
    assert.equal((staleGenerationResult.body as { code?: string }).code, 'VERSION_CONFLICT');

    // 3. Valid update with matching expectedUpdatedAt persists atomically to .studio_data/projects.json
    const validResult = executePutProjectUpdate({
      uid,
      existing: savedBefore.project,
      rawBody: {
        story_input: {
          ...savedBefore.project.story_input,
          title: 'မိုးစက်ပုံပြင် (Revised)',
        },
        project: {
          ...savedBefore.project.project,
          title: 'မိုးစက်ပုံပြင် (Revised)',
        },
      },
      expectedUpdatedAtHeader: savedBefore.project.project.updated_at,
    });
    assert.equal(validResult.statusCode, 200);

    const diskProjectsRaw = JSON.parse(
      fs.readFileSync(path.join(tempDir, 'projects.json'), 'utf-8')
    ) as { projects: Array<{ project: { project_id: string; title: string } }> };
    const persisted = diskProjectsRaw.projects.find((p) => p.project.project_id === 'PROJECT_PUT_01');
    assert.equal(persisted?.project.title, 'မိုးစက်ပုံပြင် (Revised)');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
