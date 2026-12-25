import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectExplicitCharacterGender,
  findCharacterBoundGenderMismatch,
  findLockedGenderMismatch,
  findUnassignedCharacterNames,
} from './v2CharacterConsistency';
import {
  validateStage4ChapterBlueprintJson,
  type Stage4ChapterBlueprintInput,
} from './stage4ChapterBlueprintEngine';

test('explicit gender cues are detected without inferring from names', () => {
  assert.equal(detectExplicitCharacterGender('Aye stands beside the harbor.'), null);
  assert.equal(detectExplicitCharacterGender('An adult woman with short hair.'), 'female');
  assert.equal(detectExplicitCharacterGender('A young man with a blue coat.'), 'male');
  assert.equal(detectExplicitCharacterGender('A non-binary adult.'), 'nonbinary');
});

test('locked gender mismatch is returned only for explicit contradictory cues', () => {
  const locked = { id: 'CHR_01', name: 'Aye', gender: 'female' as const };
  assert.equal(findLockedGenderMismatch('She opens the gate.', locked), null);
  assert.equal(findLockedGenderMismatch('He opens the gate.', locked), 'male');
  assert.equal(findLockedGenderMismatch('Aye opens the gate.', locked), null);
});

test('mixed-gender action ignores another active character bare pronouns', () => {
  const input = makeInput([
    { id: 'CHR_01', name: 'Ei Mon', role: 'Lead', visual_lock: 'Blue htamein', voice_tone: 'Clear', gender: 'female' },
    { id: 'CHR_02', name: 'Ba Sein', role: 'Companion', visual_lock: 'Brown longyi', voice_tone: 'Low', gender: 'male' },
  ]);
  const result = validateAction(
    input,
    'Ei Mon and Ba Sein stand together as he raises his hand and checks his coat.',
  );
  assert.equal(result.success, true);
  assert.equal(findCharacterBoundGenderMismatch(
    'Ei Mon and Ba Sein stand together as he raises his hand and checks his coat.',
    input.characters[0],
  ), null);
});

test('mixed-gender action fails when a contradictory gender is directly bound to the named character', () => {
  const input = makeInput([
    { id: 'CHR_01', name: 'Ei Mon', role: 'Lead', visual_lock: 'Blue htamein', voice_tone: 'Clear', gender: 'female' },
    { id: 'CHR_02', name: 'Ba Sein', role: 'Companion', visual_lock: 'Brown longyi', voice_tone: 'Low', gender: 'male' },
  ]);
  const result = validateAction(input, 'Ei Mon is a man who stands beside Ba Sein.');
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.diagnostics.some((item) => item.code === 'CHARACTER_GENDER_MISMATCH'));
  }
});

test('single-gender action still fails on a wrong pronoun', () => {
  const input = makeInput([
    { id: 'CHR_01', name: 'Ei Mon', role: 'Lead', visual_lock: 'Blue htamein', voice_tone: 'Clear', gender: 'female' },
  ]);
  const result = validateAction(input, 'Ei Mon raises his hand and opens the gate.');
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.diagnostics.some((item) => item.code === 'CHARACTER_GENDER_MISMATCH'));
  }
});

test('character name references are matched on name boundaries and cast membership', () => {
  const locked = [
    { id: 'CHR_01', name: 'Aye', gender: 'female' as const },
    { id: 'CHR_02', name: 'Bo', gender: 'male' as const },
  ];
  assert.deepEqual(findUnassignedCharacterNames('Aye watches Bo.', locked, ['CHR_01']), ['Bo']);
  assert.deepEqual(findUnassignedCharacterNames('Aye watches nobody.', locked, ['CHR_01']), []);
});

function makeInput(characters: Stage4ChapterBlueprintInput['characters']): Stage4ChapterBlueprintInput {
  return {
    chapterNumber: 1,
    beats: [{
      beatId: 'CH1_B01',
      locationId: 'LOC_01',
      characterIds: characters.map((character) => character.id),
      visualAction: 'The characters meet at the gate.',
      soundCue: 'Wind moves through the trees.',
      dialogueOrConflict: 'They exchange a greeting.',
    }],
    world_rule: [],
    characters,
    locations: [{ id: 'LOC_01', name: 'Old Harbor', visual_lock: 'Stone quay' }],
    prevStateOut: null,
  };
}

function validateAction(input: Stage4ChapterBlueprintInput, action: string) {
  return validateStage4ChapterBlueprintJson(JSON.stringify({
    chapterNumber: 1,
    state_in: 'The characters stand at the harbor gate.',
    scenes: [{
      id: 'S01',
      locationId: 'LOC_01',
      characterIds: input.characters.map((character) => character.id),
      action,
      dialogue: [],
      props: [],
      sourceBeatIds: ['CH1_B01'],
    }],
    state_out: 'The characters remain at the harbor gate.',
  }), input);
}
