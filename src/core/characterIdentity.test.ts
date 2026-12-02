import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCharacterIdentityLock,
  normalizeSceneCharacterReferences,
  resolveCharacterIdByExactName,
  resolveShotDialogueSpeakerIds,
  validateShotCharacterIds,
  validateShotDialogueSpeakerIds,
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

test('identity lock includes canonical character ID and complete stable voice profile', () => {
  const speaker = character('CHAR_010', 'Ma Thida');
  speaker.identity.voice_profile = {
    pitch: 'medium-low',
    timbre: 'warm and slightly husky',
    resonance: 'chest-forward',
    speaking_pace: 'measured, 110 words per minute',
    accent_and_dialect: 'standard Yangon Burmese',
    articulation: 'clear consonants, soft sentence endings',
    emotional_baseline: 'composed and observant',
    vocal_signature: 'gentle breath texture with a slight downward cadence',
    consistency_constraints: ['never switch to a high-pitched voice', 'retain the same Yangon accent'],
  };

  const lock = buildCharacterIdentityLock([speaker], ['CHAR_010']);
  assert.match(lock, /CHAR_010/);
  assert.match(lock, /VOICE LOCK/);
  assert.match(lock, /medium-low/);
  assert.match(lock, /standard Yangon Burmese/);
  assert.match(lock, /never switch to a high-pitched voice/);
});

test('identity lock retains a deterministic speech-pattern fallback for legacy characters', () => {
  const lock = buildCharacterIdentityLock([character('CHAR_011', 'Ko Htun')], ['CHAR_011']);
  assert.match(lock, /CHAR_011/);
  assert.match(lock, /voice remains consistent with speech pattern: short, calm sentences/);
});


test('dialogue shot must include the canonical ID of its scene speaker', () => {
  const scene = {
    characters: ['Ko Htun', 'May Thiri'],
    character_ids: ['CHAR_001', 'CHAR_002'],
    dialogue: [
      { character: 'Ko Htun', character_id: 'CHAR_001', line: 'ဒီည မိုးရွာမယ်။' },
      { character: 'May Thiri', character_id: 'CHAR_002', line: 'တံခါးကို ပိတ်လိုက်ပါ။' },
    ],
  };
  assert.deepEqual(validateShotDialogueSpeakerIds('ဒီည မိုးရွာမယ်။', scene, ['CHAR_001']), []);
  assert.equal(
    validateShotDialogueSpeakerIds('ဒီည မိုးရွာမယ်။', scene, ['CHAR_002'])[0]?.code,
    'UNKNOWN_DIALOGUE_SPEAKER'
  );
  assert.equal(
    validateShotDialogueSpeakerIds('မသိသော စကား', scene, ['CHAR_001'])[0]?.code,
    'UNKNOWN_DIALOGUE_SPEAKER'
  );
});


test('dialogue speakers must belong to the scene cast and extra scene IDs are rejected', () => {
  const chars = [character('CHAR_001', 'Ko Htun'), character('CHAR_002', 'Ma Thida')];
  const extraId = normalizeSceneCharacterReferences({
    characters: ['Ko Htun'], character_ids: ['CHAR_001', 'CHAR_002'], dialogue: [],
  } as unknown as SceneRecord, chars);
  assert.equal(extraId.issues.some((issue) => issue.message.includes('extra character ID')), true);

  const unassignedSpeaker = normalizeSceneCharacterReferences({
    characters: ['Ko Htun'], character_ids: ['CHAR_001'],
    dialogue: [{ character: 'Ma Thida', character_id: 'CHAR_002', line: 'မင်္ဂလာပါ' }],
  } as unknown as SceneRecord, chars);
  assert.equal(unassignedSpeaker.dialogue[0].character_id, null);
  assert.equal(unassignedSpeaker.issues.some((issue) => issue.code === 'UNKNOWN_DIALOGUE_SPEAKER'), true);
});

test('shot character IDs cannot be duplicated', () => {
  const chars = [character('CHAR_001', 'Ko Htun')];
  const issues = validateShotCharacterIds(['CHAR_001', 'CHAR_001'], ['CHAR_001'], chars);
  assert.equal(issues.some((issue) => issue.message.includes('repeats canonical character ID')), true);
});


test('empty voice-profile form falls back to speech pattern instead of emitting blank voice fields', () => {
  const speaker = character('CHAR_012', 'Ma Thida');
  speaker.identity.voice_profile = {
    pitch: '', timbre: '', resonance: '', speaking_pace: '', accent_and_dialect: '',
    articulation: '', emotional_baseline: '', vocal_signature: '', consistency_constraints: [],
  };
  const lock = buildCharacterIdentityLock([speaker], ['CHAR_012']);
  assert.match(lock, /age 30/);
  assert.match(lock, /role lead/);
  assert.match(lock, /voice remains consistent with speech pattern: short, calm sentences/);
  assert.doesNotMatch(lock, /pitch ; timbre ;/);
});


test('dialogue speaker resolution uses exact lines and does not confuse substring overlaps', () => {
  const chars = [character('CHAR_001', 'Ko Htun'), character('CHAR_002', 'Ma Thida')];
  const scene = {
    characters: ['Ko Htun', 'Ma Thida'],
    character_ids: ['CHAR_001', 'CHAR_002'],
    dialogue: [
      { character: 'Ko Htun', character_id: 'CHAR_001', line: 'မင်းပြန်လာပြီ။' },
      { character: 'Ma Thida', character_id: 'CHAR_002', line: 'မင်းပြန်လာပြီ။ မင်းဘယ်သွားခဲ့တာလဲ။' },
    ],
  } as unknown as SceneRecord;
  assert.deepEqual(resolveShotDialogueSpeakerIds('မင်းပြန်လာပြီ။', scene), ['CHAR_001']);
  assert.deepEqual(resolveShotDialogueSpeakerIds('မင်းပြန်လာပြီ။ မင်းဘယ်သွားခဲ့တာလဲ။', scene), ['CHAR_002']);
  assert.deepEqual(
    validateShotDialogueSpeakerIds('မင်းပြန်လာပြီ။ မင်းဘယ်သွားခဲ့တာလဲ။', scene, ['CHAR_002']),
    []
  );
  assert.equal(
    validateShotDialogueSpeakerIds('မင်းပြန်လာပြီ။ (unverified extra words)', scene, ['CHAR_001']).length,
    1
  );
  assert.ok(chars.length === 2);
});


test('dialogue speaker IDs preserve spoken line order and reject partial or ambiguous matches', () => {
  const scene = {
    characters: ['Ko Htun', 'Ma Thida'],
    character_ids: ['CHAR_001', 'CHAR_002'],
    dialogue: [
      { character: 'Ko Htun', character_id: 'CHAR_001', line: 'ပထမစကား။' },
      { character: 'Ma Thida', character_id: 'CHAR_002', line: 'ဒုတိယစကား။' },
      { character: 'Ko Htun', character_id: 'CHAR_001', line: 'တတိယစကား။' },
    ],
  } as unknown as SceneRecord;
  assert.deepEqual(
    resolveShotDialogueSpeakerIds('ဒုတိယစကား။\\nပထမစကား။\\nတတိယစကား။', scene),
    ['CHAR_002', 'CHAR_001', 'CHAR_001']
  );
  assert.equal(
    validateShotDialogueSpeakerIds('ပထမစကား။\\nမရှိသောစကား။', scene, ['CHAR_001']).length,
    1
  );

  const ambiguousScene = {
    ...scene,
    dialogue: [
      ...scene.dialogue,
      { character: 'Ma Thida', character_id: 'CHAR_002', line: 'ပထမစကား။' },
    ],
  } as unknown as SceneRecord;
  assert.equal(resolveShotDialogueSpeakerIds('ပထမစကား။', ambiguousScene).length, 0);
  assert.equal(
    validateShotDialogueSpeakerIds('ပထမစကား။', ambiguousScene, ['CHAR_001', 'CHAR_002']).length,
    1
  );
});
