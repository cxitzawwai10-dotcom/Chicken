import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsInput,
  validateStage3ChapterBeatsJson,
  type Stage3ChapterBeatsInput,
} from './stage3ChapterBeatsEngine';

const baseInput: Stage3ChapterBeatsInput = {
  storyContext: {
    title: 'The Quiet Signal',
    genre_tone: 'Mystery drama',
    visualStyleId: 'dark_2d_anime',
  },
  chapter: {
    chapterNumber: 1,
    title: 'The First Signal',
    summary: 'A harbor keeper notices a warning signal before a storm.',
    goal: 'Identify the source of the warning.',
    conflict: 'Residents disagree about whether the signal is trustworthy.',
    ending: 'The keeper finds evidence that the signal was deliberately placed.',
  },
  allowedCharacters: ['CHR_01', 'CHR_02'],
  allowedLocations: ['LOC_01', 'LOC_02'],
  world_rule: ['The warning signal sounds only before a storm.'],
  characterRoles: { CHR_01: 'harbor keeper', CHR_02: 'resident' },
  previousChapterEnding: null,
};

function makeBeats(count = 8, chapterNumber = 1, locations = ['LOC_01']) {
  return Array.from({ length: count }, (_, index) => ({
    beatId: `CH${chapterNumber}_B${String(index + 1).padStart(2, '0')}`,
    locationId: locations[index % locations.length],
    characterIds: index % 2 ? ['CHR_02'] : ['CHR_01'],
    visualAction: `The character performs a distinct action in beat ${index + 1}.`,
    soundCue: `A clear environmental sound marks beat ${index + 1}.`,
    dialogueOrConflict: `The disagreement develops during beat ${index + 1}.`,
  }));
}

const json = (beats = makeBeats()) => JSON.stringify({ beats });

test('Stage 3 accepts valid 8, 10, and 12 beat chapters', () => {
  for (const count of [8, 10, 12]) {
    const result = validateStage3ChapterBeatsJson(json(makeBeats(count)), baseInput);
    assert.equal(result.success, true);
    if (result.success) assert.equal(result.data.beats.length, count);
  }
});

test('Stage 3 extracts JSON objects surrounded by prose', () => {
  const wrapped = `The chapter beats are below.\n${json()}\nThat is the complete beat list.`;
  const result = validateStage3ChapterBeatsJson(wrapped, baseInput);
  assert.equal(result.success, true);
});

test('Stage 3 preserves malformed JSON message and original cause for pure prose', () => {
  const result = validateStage3ChapterBeatsJson('No structured beat data was returned.', baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.diagnostics[0].code, 'MALFORMED_JSON');
    assert.equal(result.diagnostics[0].message, 'Stage 3 returned malformed JSON.');
    assert.ok(result.diagnostics[0].cause instanceof SyntaxError);
  }
});

test('Stage 3 accepts harmless extra beat keys',()=>{
 const result=validateStage3ChapterBeatsJson(json(makeBeats().map(beat=>({...beat,provider_note:'ignored'}))),baseInput);
 assert.equal(result.success,true);
});

test('Stage 3 accepts multi-location beats when every location is allowed', () => {
  const result = validateStage3ChapterBeatsJson(json(makeBeats(8, 1, ['LOC_01', 'LOC_02'])), baseInput);
  assert.equal(result.success, true);
  if (result.success) assert.deepEqual([...new Set(result.data.beats.map((beat) => beat.locationId))], ['LOC_01', 'LOC_02']);
});


test('Stage 3 normalizes mismatched beat IDs to deterministic chapter/index IDs', () => {
  const beats = makeBeats(10, 2);
  beats[0].beatId = 'B10';
  beats[9].beatId = 'CH2_B010';
  const chapterTwoInput = {
    ...baseInput,
    chapter: { ...baseInput.chapter, chapterNumber: 2 },
    previousChapterEnding: 'The keeper secured the lantern before dawn.',
  };
  const result = validateStage3ChapterBeatsJson(json(beats), chapterTwoInput);
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.data.beats[0].beatId, 'CH2_B01');
    assert.equal(result.data.beats[9].beatId, 'CH2_B10');
  }
});

test('Stage 3 deduplicates duplicate beat character IDs in first-seen order', () => {
  const beats = makeBeats();
  beats[0].characterIds = ['CHR_02', 'CHR_01', 'CHR_02', 'CHR_01'];
  const result = validateStage3ChapterBeatsJson(json(beats), baseInput);
  assert.equal(result.success, true);
  if (result.success) assert.deepEqual(result.data.beats[0].characterIds, ['CHR_02', 'CHR_01']);
});

test('Stage 3 rejects unknown location and character IDs', () => {
  const beats = makeBeats();
  beats[0].locationId = 'LOC_99';
  beats[1].characterIds = ['CHR_99'];
  const result = validateStage3ChapterBeatsJson(json(beats), baseInput);
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_LOCATION'));
    assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_CHARACTER'));
  }
});

test('Stage 3 rejects beat counts below 8 and above 12', () => {
  for (const count of [7, 13]) {
    const result = validateStage3ChapterBeatsJson(json(makeBeats(count)), baseInput);
    assert.equal(result.success, false);
    if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'BEAT_COUNT_OUT_OF_RANGE'));
  }
});

test('Stage 3 requires null continuity for Chapter 1 and a string for Chapter 2+', () => {
  assert.deepEqual(validateStage3ChapterBeatsInput(baseInput), []);
  const invalidChapterOne = { ...baseInput, previousChapterEnding: 'Unexpected prior ending.' };
  assert.ok(validateStage3ChapterBeatsInput(invalidChapterOne).some((item) => item.code === 'CONTINUITY_REQUIRED'));
  const chapterTwo = {
    ...baseInput,
    chapter: { ...baseInput.chapter, chapterNumber: 2 },
    previousChapterEnding: 'The keeper secured the lantern before dawn.',
  };
  assert.deepEqual(validateStage3ChapterBeatsInput(chapterTwo), []);
  assert.ok(validateStage3ChapterBeatsInput({ ...chapterTwo, previousChapterEnding: null }).some((item) => item.code === 'CONTINUITY_REQUIRED'));
});

test('Stage 3 prompt includes the one-chapter call contract and strict JSON requirements', () => {
  const prompt = buildStage3ChapterBeatsPrompt(baseInput);
  assert.match(prompt, /one model request for one chapter/);
  assert.match(prompt, /8 to 12 chronological beat objects/);
  assert.match(prompt, /Return JSON only/);
  assert.match(prompt, /Use subtext: characters hide, hesitate, or lie through silence and physical gestures\./);
  assert.match(prompt, /Keep physical prop handoffs exact: make clear who holds each prop at every beat\./);
  assert.ok(prompt.includes('Stage 2 world_rule (locked): ["The warning signal sounds only before a storm."]'));
  assert.ok(prompt.includes('CHR_01: CHR_01 (role: harbor keeper)'));
  assert.ok(prompt.includes('CHR_02: CHR_02 (role: resident)'));
  assert.match(prompt, /Follow each character’s exact identity and role from the supplied Stage 2 character data/);
  assert.doesNotMatch(prompt, /pronouns/i);
  assert.match(prompt, /Allow small natural dialogue and action details, but do not invent major unestablished incidents, injuries, or anomalies\/damage to key props/);
  assert.match(prompt, /In the final beat\(s\), clearly state the ending physical position and status of key characters, animals, and core props so the next chapter’s opening is unambiguous\./);
  assert.match(prompt, /Keep props and sound cues true to the story’s era and setting\./);
  assert.match(prompt, /End the final beat on a sharp unresolved hook that pulls into the next chapter\./);
  assert.match(prompt, /Keep dialogueOrConflict strictly spoken dialogue or brief silent tension/);
  assert.ok(prompt.indexOf('End the final beat') < prompt.indexOf('Return JSON only'));
});

test('Stage 3 prompt renders optional ID-to-name mappings while keeping output references ID-only', () => {
  const mappedInput: Stage3ChapterBeatsInput = {
    ...baseInput,
    characterNames: { CHR_01: 'Thandar', CHR_02: 'Hnin Wai' },
    locationNames: { LOC_01: 'Pazundaung Creek Ferry Landing' },
  };
  const prompt = buildStage3ChapterBeatsPrompt(mappedInput);
  assert.ok(prompt.includes('Allowed Characters (stable ID, canonical name, and Stage 2 role):\nCHR_01: Thandar (role: harbor keeper)\nCHR_02: Hnin Wai (role: resident)'));
  assert.ok(prompt.includes('Allowed Locations:\nLOC_01: Pazundaung Creek Ferry Landing'));
  assert.match(prompt, /characterIds/);
  assert.match(prompt, /locationId/);
  assert.doesNotMatch(prompt, /characterName|locationName/);
});

test('Stage 2 to Stage 3 normalizes names and rejects missing or duplicate normalized names',()=>{
 const story={title:'The Quiet Signal',genre_tone:'Mystery drama',visualStyleId:'dark_2d_anime'};
 const chapter={ch:2,title:'A Shared Watch',summary:'Residents organize a night watch.',turn:'They agree to share the signal.',chars:[' aye   MYINT '],loc:' OLD  HARBOR '};
 const outline={world_rule:['The signal is heard only before storms.'],characters:[{id:'CHR_01',name:'Aye Myint',role:'harbor keeper'}],locations:[{id:'LOC_01',name:'Old Harbor'}]};
 const mapped=mapStage2ChapterToStage3Input(story,chapter,outline,'Prior ending.');
 assert.deepEqual(mapped.allowedCharacters,['CHR_01']);assert.deepEqual(mapped.allowedLocations,['LOC_01']);
 assert.throws(()=>mapStage2ChapterToStage3Input(story,{...chapter,chars:['Unknown']},outline,'Prior ending.'),/missing stable Stage 2 IDs/);
 assert.throws(()=>mapStage2ChapterToStage3Input(story,chapter,{...outline,characters:[...outline.characters,{id:'CHR_02',name:' AYE MYINT ',role:'duplicate'}]},'Prior ending.'),/duplicate normalized character names/);
});

test('Stage 2 chapter and stable IDs map into Stage 3 input without inventing references', () => {
  const input = mapStage2ChapterToStage3Input(
    { title: 'The Quiet Signal', genre_tone: 'Mystery drama', visualStyleId: 'dark_2d_anime' },
    {
      ch: 2,
      title: 'A Shared Watch',
      summary: 'The residents organize a night watch.',
      turn: 'They agree to share the signal.',
      chars: ['Aye', 'Bo'],
      loc: 'Old Harbor',
    },
    {
      world_rule: ['The signal is heard only before storms.'],
      characters: [{ id: 'CHR_01', name: 'Aye', role: 'keeper' }, { id: 'CHR_02', name: 'Bo', role: 'ferryman' }],
      locations: [{ id: 'LOC_01', name: 'Old Harbor' }],
    },
    'The keeper secured the lantern before dawn.',
  );
  assert.deepEqual(input.allowedCharacters, ['CHR_01', 'CHR_02']);
  assert.deepEqual(input.world_rule, ['The signal is heard only before storms.']);
  assert.deepEqual(input.characterRoles, { CHR_01: 'keeper', CHR_02: 'ferryman' });
  assert.deepEqual(input.allowedLocations, ['LOC_01']);
  assert.equal(input.chapter.chapterNumber, 2);
  assert.equal(input.chapter.turn, 'They agree to share the signal.');
  assert.equal(input.chapter.goal, undefined);
  assert.equal(input.chapter.conflict, undefined);
  assert.equal(input.chapter.ending, undefined);
  assert.equal(input.previousChapterEnding, 'The keeper secured the lantern before dawn.');
});

test('Stage 3 rejects empty required beat fields and malformed JSON', () => {
  const beats = makeBeats();
  beats[0].soundCue = ' ';
  const empty = validateStage3ChapterBeatsJson(json(beats), baseInput);
  assert.equal(empty.success, false);
  if (!empty.success) assert.ok(empty.diagnostics.some((item) => item.code === 'EMPTY_FIELD'));
  const malformed = validateStage3ChapterBeatsJson('{broken', baseInput);
  assert.equal(malformed.success, false);
  if (!malformed.success) assert.equal(malformed.diagnostics[0].code, 'MALFORMED_JSON');
});


test('Stage 3 accepts omitted optional goal, conflict, and ending fields', () => {
  const { goal, conflict, ending, ...chapter } = baseInput.chapter;
  const input = { ...baseInput, chapter };
  assert.deepEqual(validateStage3ChapterBeatsInput(input), []);
  const result = validateStage3ChapterBeatsJson(json(makeBeats()), input);
  assert.equal(result.success, true);
});

test('Stage 3 rejects blank optional goal, conflict, or ending when supplied', () => {
  for (const field of ['goal', 'conflict', 'ending'] as const) {
    const input = { ...baseInput, chapter: { ...baseInput.chapter, [field]: '  ' } };
    assert.ok(validateStage3ChapterBeatsInput(input).some((item) => item.field === field));
  }
});
