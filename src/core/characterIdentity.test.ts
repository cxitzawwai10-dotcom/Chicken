import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeSceneCharacterReferences,
  resolveCharacterIdByExactName,
  validateShotCharacterIds,
} from './characterIdentity';
import type { CharacterRecord, SceneRecord } from './types';

function character(id: string, name: string): CharacterRecord {
  return {
    character_id: id,
    character_name: name,
    identity: {
      age: '30',
      role: 'lead',
      appearance: 'distinct face and hairstyle',
      personality: 'measured',
      backstory: '',
      speech_pattern: 'short, calm sentences',
      arc_goal: 'protect the family',
    },
    current_state: {
      location_id: null,
      location_name: 'home',
      physical_condition: 'healthy',
      emotional_condition: 'calm',
      knowledge: [],
      relationships: [],
      possessions: [],
      clothing: 'dark jacket',
    },
    state_history: [],
  };
}

test('exact normalized character names resolve to stable canonical IDs', () => {
  const result = resolveCharacterIdByExactName('  KO   HTUN ', [character('CHAR_001', 'Ko Htun')]);
  assert.equal(result.characterId, 'CHAR_001');
  assert.equal(result.issue, undefined);
});

test('substring similarity never resolves a different character', () => {
  const result = resolveCharacterIdByExactName('Htun', [character('CHAR_001', 'Ko Htun')]);
  assert.equal(result.characterId, null);
  assert.equal(result.issue?.code, 'UNKNOWN_CHARACTER');
});

test('duplicate display names are rejected as ambiguous without an explicit ID', () => {
  const result = resolveCharacterIdByExactName('Aye Aye', [
    character('CHAR_001', 'Aye Aye'),
    character('CHAR_002', 'Aye Aye'),
  ]);
  assert.equal(result.characterId, null);
  assert.equal(result.issue?.code, 'AMBIGUOUS_CHARACTER');
});

test('scene and dialogue references retain exact canonical character IDs', () => {
  const chars = [character('CHAR_001', 'Ko Htun'), character('CHAR_002', 'Ma Thida')];
  const scene = {
    characters: ['Ko Htun', 'Ma Thida'],
    character_ids: ['CHAR_001', 'CHAR_002'],
    dialogue: [{ character: 'Ma Thida', character_id: 'CHAR_002', line: 'မင်္ဂလာပါ' }],
  } as unknown as SceneRecord;
  const result = normalizeSceneCharacterReferences(scene, chars);
  assert.deepEqual(result.character_ids, ['CHAR_001', 'CHAR_002']);
  assert.equal(result.dialogue[0].character_id, 'CHAR_002');
  assert.deepEqual(result.issues, []);
});

test('mismatched name and ID are rejected rather than silently reassigned', () => {
  const scene = {
    characters: ['Ko Htun'],
    character_ids: ['CHAR_002'],
    dialogue: [],
  } as unknown as SceneRecord;
  const result = normalizeSceneCharacterReferences(scene, [
    character('CHAR_001', 'Ko Htun'),
    character('CHAR_002', 'Ma Thida'),
  ]);
  assert.equal(result.character_ids.length, 0);
  assert.equal(result.issues[0]?.code, 'NAME_ID_MISMATCH');
});

test('shot character IDs must be known and belong to the parent scene', () => {
  const chars = [character('CHAR_001', 'Ko Htun'), character('CHAR_002', 'Ma Thida')];
  assert.deepEqual(validateShotCharacterIds(['CHAR_001'], ['CHAR_001', 'CHAR_002'], chars), []);
  assert.equal(validateShotCharacterIds(['CHAR_999'], ['CHAR_001'], chars)[0]?.code, 'UNKNOWN_CHARACTER_ID');
  assert.equal(validateShotCharacterIds(['CHAR_002'], ['CHAR_001'], chars)[0]?.code, 'NAME_ID_MISMATCH');
  assert.equal(validateShotCharacterIds(undefined, ['CHAR_001'], chars)[0]?.code, 'UNKNOWN_CHARACTER_ID');
});
