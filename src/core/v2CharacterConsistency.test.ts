import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectExplicitCharacterGender,
  findLockedGenderMismatch,
  findUnassignedCharacterNames,
} from './v2CharacterConsistency';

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

test('character name references are matched on name boundaries and cast membership', () => {
  const locked = [
    { id: 'CHR_01', name: 'Aye', gender: 'female' as const },
    { id: 'CHR_02', name: 'Bo', gender: 'male' as const },
  ];
  assert.deepEqual(findUnassignedCharacterNames('Aye watches Bo.', locked, ['CHR_01']), ['Bo']);
  assert.deepEqual(findUnassignedCharacterNames('Aye watches nobody.', locked, ['CHR_01']), []);
});
