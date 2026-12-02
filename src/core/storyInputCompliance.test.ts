import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyProject } from './studioEngine';
import { createDefaultMyOwnStoryConfig } from './storyStudioConfig';
import {
  buildAuthorConstraintProfile,
  buildStoryIdeaDirectionInstruction,
  extractContinuationChapterCount,
  validateChapterSequence,
  validateContinuationPreservation,
  validateRequiredAuthorEntities,
  buildStageHandoffInstruction,
  validateSemanticReviewResult,
} from './storyInputCompliance';

test('author constraint profile preserves explicit story input, language, chapter count, and author names', () => {
  const project = createEmptyProject('PROJECT_COMPLIANCE', 'Test Novel');
  project.my_own_story_config = createDefaultMyOwnStoryConfig(project.story_input);
  project.my_own_story_config.foundation.story_source = 'Story Outline';
  project.my_own_story_config.field_sources['foundation.story_source'] = 'user';
  project.my_own_story_config.characters_config.development_focus = ['Redemption arc'];
  project.my_own_story_config.world_building.world_rules = ['Magic has a cost'];
  project.my_own_story_config.story_control.custom_instructions = 'No deus ex machina';
  project.story_input = {
    ...project.story_input,
    title: 'ပုဂံညချမ်း',
    raw_idea: 'ကြေးမုံဟောင်း၏ လျှို့ဝှက်ချက်',
    main_characters: 'ကိုထွန်း, မေသူဇာ',
    setting_and_era: 'ပုဂံ',
    language: 'english',
    target_chapters: 7,
    creative_direction: 'Keep the mystery grounded and end with hope',
  };

  const profile = buildAuthorConstraintProfile(project);
  assert.equal(profile.outputLanguage, 'English');
  assert.equal(profile.targetChapterCount, 7);
  assert.ok(profile.hardConstraints.some((item) => item.key === 'core_idea'));
  assert.ok(profile.hardConstraints.some((item) => item.key === 'creative_direction' && item.value === 'Keep the mystery grounded and end with hope'));
  assert.ok(profile.hardConstraints.some((item) => item.key === 'story_source' && item.value === 'Story Outline'));
  const advanced = profile.strongPreferences.advancedAuthorContext as {
    characters_config: { development_focus: string[] };
    world_building: { world_rules: string[] };
    story_control: { custom_instructions: string };
    field_sources: Record<string, string>;
  };
  assert.deepEqual(advanced.characters_config.development_focus, ['Redemption arc']);
  assert.deepEqual(advanced.world_building.world_rules, ['Magic has a cost']);
  assert.equal(advanced.story_control.custom_instructions, 'No deus ex machina');
  assert.equal(advanced.field_sources['foundation.story_source'], 'user');
  assert.deepEqual(profile.userDefinedCharacterNames, ['ကိုထွန်း', 'မေသူဇာ']);
});

test('idea generation always follows the selected output language and keeps author direction separate from extra hints', () => {
  const project = createEmptyProject('IDEA_DIRECTION_LANGUAGE', 'Idea Direction Language');
  project.story_input.language = 'english';
  project.story_input.creative_direction = 'A grounded mystery with a hopeful ending';

  const englishInstruction = buildStoryIdeaDirectionInstruction(project);
  assert.match(englishInstruction, /AUTHOR-SELECTED OUTPUT LANGUAGE: English/);
  assert.match(englishInstruction, /AUTHOR'S CREATIVE DIRECTION: A grounded mystery with a hopeful ending/);
  assert.match(englishInstruction, /ADDITIONAL GENERATION HINT: None/);
  assert.match(englishInstruction, /every generated story-idea field in English/);

  project.story_input.language = 'myanmar_english';
  const bilingualInstruction = buildStoryIdeaDirectionInstruction(project, 'Emphasize the sibling relationship');
  assert.match(bilingualInstruction, /AUTHOR-SELECTED OUTPUT LANGUAGE: Myanmar \\+ English/);
  assert.match(bilingualInstruction, /ADDITIONAL GENERATION HINT: Emphasize the sibling relationship/);
});

test('chapter sequence validator rejects missing, reordered, and incomplete chapter structures', () => {
  const valid = [
    { chapter_id: 'CH_001', chapter_number: 1, title: 'Opening', objective: 'Introduce the mystery', key_turning_point: 'A clue appears' },
    { chapter_id: 'CH_002', chapter_number: 2, title: 'Pressure', objective: 'Follow the clue', key_turning_point: 'The witness vanishes' },
  ];
  assert.doesNotThrow(() => validateChapterSequence(valid, 2, 'outline'));
  assert.throws(() => validateChapterSequence(valid.slice(0, 1), 2, 'outline'), /OUTLINE_COUNT/);
  assert.throws(
    () => validateChapterSequence([{ ...valid[0], chapter_id: 'CH_002' }, valid[1]], 2, 'outline'),
    /OUTLINE_STRUCTURE/
  );
  assert.throws(
    () => validateChapterSequence([{ ...valid[0], objective: '', chapter_summary: '' }, valid[1]], 2, 'outline'),
    /OUTLINE_STRUCTURE/
  );
});

test('character names with generated age annotations are normalized before compliance checks', () => {
  const project = createEmptyProject('PROJECT_AGED_ENTITIES', 'Test Novel');
  project.story_input = {
    ...project.story_input,
    main_characters: 'ကိုထွန်း (32) နှင့် မေသူဇာ (၂၇)',
  };

  const profile = buildAuthorConstraintProfile(project);
  assert.deepEqual(profile.userDefinedCharacterNames, ['ကိုထွန်း', 'မေသူဇာ']);
  assert.doesNotThrow(() =>
    validateRequiredAuthorEntities(profile, 'ကိုထွန်း နှင့် မေသူဇာတို့သည် ပုဂံသို့ ရောက်လာကြသည်။', 'blueprint')
  );
});

test('required author-defined characters and locations must appear in generated output', () => {
  const project = createEmptyProject('PROJECT_ENTITIES', 'Test Novel');
  project.story_input = {
    ...project.story_input,
    main_characters: 'ကိုထွန်း',
    setting_and_era: 'ပုဂံ',
  };
  const profile = buildAuthorConstraintProfile(project);
  assert.doesNotThrow(() =>
    validateRequiredAuthorEntities(profile, 'ကိုထွန်း သည် ပုဂံမြို့တွင် သဲလွန်စကို တွေ့ရှိသည်။', 'outline')
  );
  assert.throws(
    () => validateRequiredAuthorEntities(profile, 'အဓိကဇာတ်ကောင်သည် မြို့တစ်မြို့တွင် ရှိသည်။', 'outline'),
    /MISSING_AUTHOR_ENTITIES/
  );
});

test('continuation validator preserves all existing chapter records exactly', () => {
  const original = [
    { chapter_id: 'CH_001', title: 'Opening', objective: 'Find the key' },
    { chapter_id: 'CH_002', title: 'The Archive', objective: 'Open the archive' },
  ];
  assert.doesNotThrow(() =>
    validateContinuationPreservation(original, [...original, { chapter_id: 'CH_003', title: 'Aftermath' }])
  );
  assert.throws(
    () =>
      validateContinuationPreservation(
        original,
        [{ ...original[0], title: 'Rewritten Opening' }, original[1], { chapter_id: 'CH_003' }]
      ),
    /CONTINUATION_MUTATED/
  );
  assert.throws(
    () => validateContinuationPreservation(original, [original[0]]),
    /CONTINUATION_TRUNCATED/
  );
});

test('continuation parser extracts the protected contiguous chapter prefix', () => {
  assert.equal(
    extractContinuationChapterCount('Preserve chapters CH_001 through CH_007 exactly in their established order.'),
    7
  );
  assert.equal(extractContinuationChapterCount('ordinary outline generation'), null);
});

test('continuation rejects changes to any existing chapter field, including nested canon data', () => {
  const original = [{
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'Opening',
    metadata: { canon: { character_age: 27 }, tags: ['mystery', 'bagan'] },
  }];
  assert.throws(
    () => validateContinuationPreservation(original, [{
      ...original[0],
      metadata: { canon: { character_age: 28 }, tags: ['mystery', 'bagan'] },
    }]),
    /CONTINUATION_MUTATED/
  );
  assert.throws(
    () => validateContinuationPreservation(original, [
      original[0],
      { chapter_id: 'CH_003', chapter_number: 3, title: 'Skipped chapter' },
    ]),
    /CONTINUATION_SEQUENCE/
  );
  assert.throws(
    () => validateContinuationPreservation(original, [
      original[0],
      { chapter_id: 'CH_001', chapter_number: 2, title: 'Duplicate' },
    ]),
    /CONTINUATION_SEQUENCE|CONTINUATION_DUPLICATE/
  );
});

test('stage handoff explicitly treats approved upstream AI output as canon', () => {
  const instruction = buildStageHandoffInstruction('Approved Idea', 'Story Outline', 'the user-approved idea');
  assert.match(instruction, /authoritative canon/);
  assert.match(instruction, /Do not silently rename, omit, reverse/);
  assert.match(instruction, /unapproved AI suggestions as provisional/);
});

test('semantic reviewer output accepts pass/fail/uncertain and rejects malformed findings', () => {
  assert.equal(validateSemanticReviewResult({
    status: 'uncertain',
    findings: [{
      severity: 'major',
      description: 'The character motivation is unclear.',
      evidence: 'The outline does not explain the decision.',
      violated_constraint_ids: ['idea.character_goal'],
    }],
  }).status, 'uncertain');
  assert.throws(() => validateSemanticReviewResult({ status: 'maybe', findings: [] }), /SEMANTIC_REVIEW_INVALID/);
  assert.throws(() => validateSemanticReviewResult({
    status: 'fail',
    findings: [{ severity: 'critical', description: 'Conflict', evidence: 'Evidence' }],
  }), /SEMANTIC_REVIEW_INVALID/);
});
