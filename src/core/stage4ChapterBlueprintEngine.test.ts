import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mapStage3ChapterToStage4Input,
  buildStage4ChapterBlueprintPrompt,
  validateStage4ChapterBlueprintJson,
  type Stage4ChapterBlueprintInput,
} from './stage4ChapterBlueprintEngine';

const characters = [
  { id: 'CHR_01', name: 'Aye', role: 'Keeper', visual_lock: 'Blue coat', voice_tone: 'Low', gender: 'female' as const },
  { id: 'CHR_02', name: 'Bo', role: 'Neighbor', visual_lock: 'Brown scarf', voice_tone: 'Soft', gender: 'male' as const },
  { id: 'CHR_03', name: 'Unused', role: 'Visitor', visual_lock: 'Grey shirt', voice_tone: 'Bright' },
];
const locations = [
  { id: 'LOC_01', name: 'Old Harbor', visual_lock: 'Stone quay' },
  { id: 'LOC_02', name: 'Lighthouse', visual_lock: 'White tower' },
  { id: 'LOC_03', name: 'Unused Place', visual_lock: 'Empty field' },
];
const beats = [
  { beatId: 'CH1_B01', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02'], visualAction: 'Aye opens the harbor gate.', soundCue: 'Gate creaks.', dialogueOrConflict: 'Bo asks for help.' },
  { beatId: 'CH1_B02', locationId: 'LOC_02', characterIds: ['CHR_01'], visualAction: 'Aye climbs the lighthouse stairs.', soundCue: 'Footsteps echo.', dialogueOrConflict: 'Aye calls out.' },
];
const stage2 = { world_rule: ['The signal is visible only at night.'], characters, locations };

function makeInput(): Stage4ChapterBlueprintInput {
  return mapStage3ChapterToStage4Input({ chapterNumber: 1, beats }, stage2, 'must be discarded for chapter one');
}
function makeOutput(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    chapterNumber: 1,
    state_in: 'Aye stands at the harbor gate before the signal.',
    scenes: [
      { id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02', 'CHR_01'], action: 'Aye pulls the iron gate open while Bo watches.', dialogue: [{ speakerId: 'CHR_02', line: 'The signal is back.', tone: 'quietly wary' }], props: ['Iron gate', 'iron  GATE', 'Lantern'], sourceBeatIds: ['CH1_B01'] },
      { id: 'S02', locationId: 'LOC_02', characterIds: ['CHR_01'], action: 'Aye climbs the narrow lighthouse stairs.', dialogue: [], props: ['Lantern'], sourceBeatIds: ['CH1_B02'] },
    ],
    state_out: 'Aye reaches the lighthouse landing with the lantern in hand.',
    ...overrides,
  });
}

test('mapper filters S2 characters and locations to IDs referenced by this chapter beats', () => {
  const mapped = makeInput();
  assert.deepEqual(mapped.characters.map((item) => item.id), ['CHR_01', 'CHR_02']);
  assert.deepEqual(mapped.locations.map((item) => item.id), ['LOC_01', 'LOC_02']);
  assert.deepEqual(mapped.world_rule, stage2.world_rule);
  assert.equal(mapped.beats.length, 2);
});

test('Chapter 1 always sets prevStateOut to null', () => {
  assert.equal(makeInput().prevStateOut, null);
});

test('mapper rejects S3 references absent from S2 instead of silently dropping them', () => {
  assert.throws(() => mapStage3ChapterToStage4Input({ chapterNumber: 1, beats: [{ ...beats[0], locationId: 'LOC_99' }] }, stage2, null), /missing from Stage 2/);
});

test('valid Chapter Blueprint passes and normalizes characterIds and props', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput(), makeInput());
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.data.scenes[0].characterIds, ['CHR_01', 'CHR_02']);
    assert.deepEqual(result.data.scenes[0].props, ['Iron gate', 'Lantern']);
    assert.equal(result.data.scenes.length, 2);
  }
});

test('unknown locationId hard-fails', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ scenes: [{ id: 'S01', locationId: 'LOC_99', characterIds: ['CHR_01'], action: 'Aye opens the gate.', dialogue: [], props: [], sourceBeatIds: ['CH1_B01', 'CH1_B02'] }] }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_LOCATION'));
});

test('unknown characterId hard-fails', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ scenes: [{ id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_99'], action: 'Aye opens the gate.', dialogue: [], props: [], sourceBeatIds: ['CH1_B01', 'CH1_B02'] }] }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_CHARACTER'));
});

test('unknown speakerId hard-fails', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ scenes: [{ id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'Aye opens the gate.', dialogue: [{ speakerId: 'CHR_99', line: 'Stop.', tone: 'urgent' }], props: [], sourceBeatIds: ['CH1_B01', 'CH1_B02'] }] }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_SPEAKER'));
});

test('physical sensory action passes and prompt explicitly forbids camera/video rules', () => {
  const sensoryAction = JSON.parse(makeOutput());
  sensoryAction.scenes[0].action = 'Aye feels the cold rope against her hand.';
  const result = validateStage4ChapterBlueprintJson(JSON.stringify(sensoryAction), makeInput());
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.data.scenes[0].action, 'Aye feels the cold rope against her hand.');

  const prompt = buildStage4ChapterBlueprintPrompt(makeInput());
  assert.match(prompt, /concise, concrete, filmable physical blocking/);
  assert.match(prompt, /Do not include camera angles, lenses, shot durations, 8-second video rules/i);
  assert.match(prompt, /dialogue\[\]\.line directly in natural, performable spoken Burmese using Burmese Unicode script/i);
  assert.match(prompt, /context-fit honorifics such as ကို, မ, ဦး, ဒေါ်, and မောင်/i);
  assert.match(prompt, /natural spoken pronouns and sentence endings/i);
  assert.match(prompt, /Avoid stiff literary wording, especially ကျွန်ုပ်, သင့်အား, and ၎င်း၏/);
  assert.match(prompt, /keep action, state_in, state_out, tone, and all visual descriptions in concise English/i);
  assert.match(prompt, /Stage 2 character voice_tone as the stable voice identity baseline/i);
  assert.match(prompt, /moment-specific emotion and delivery/i);
  assert.match(prompt, /props as an array of plain strings/i);
  assert.match(prompt, /lit\/unlit/i);
  assert.match(prompt, /held, kept, placed, or transferred/i);
  assert.match(prompt, /scene time-of-day and lighting conditions/i);
  assert.match(prompt, /Do not invent an unspecified prop state, time-of-day, or lighting source/i);
});

test('prompt requires concrete blocking, visible reactions, sound cues, and continuous ending state', () => {
  const prompt = buildStage4ChapterBlueprintPrompt(makeInput());

  assert.match(prompt, /position and facing/i);
  assert.match(prompt, /steps or repositioning/i);
  assert.match(prompt, /hand\/prop interactions/i);
  assert.match(prompt, /visible body language and facial cues/i);
  assert.match(prompt, /Translate internal feelings into observable behavior/i);
  assert.match(prompt, /soundCue naturally into the physical action/i);
  assert.match(prompt, /ending location and immediate physical\/status condition of every active character/i);
  assert.match(prompt, /prop ownership or handoff change/i);
  assert.match(prompt, /next chapter.s prevStateOut/i);
  assert.match(prompt, /Do not merely restate the Stage 3 beat verbatim/i);
  assert.match(prompt, /Do not include camera angles, lenses, shot durations, 8-second video rules/i);
});

test('speaker not listed in the scene hard-fails', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({
    scenes: [{ id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'Aye opens the gate.', dialogue: [{ speakerId: 'CHR_02', line: 'Stop.', tone: 'urgent' }], props: [], sourceBeatIds: ['CH1_B01', 'CH1_B02'] }],
  }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'SPEAKER_NOT_IN_SCENE'));
});

test('non-sequential scene IDs hard-fail', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({
    scenes: [{ id: 'S02', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'Aye opens the gate.', dialogue: [], props: [], sourceBeatIds: ['CH1_B01', 'CH1_B02'] }],
  }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'INVALID_SCENE_ID'));
});

test('Chapter number mismatch and multiline state are rejected', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ chapterNumber: 2, state_in: 'line one\nline two' }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.diagnostics.some((item) => item.code === 'CHAPTER_MISMATCH'));
    assert.ok(result.diagnostics.some((item) => item.code === 'INVALID_SHAPE'));
  }
});


test('merged beats pass sourceBeatIds coverage', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ scenes: [{
    id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02'],
    action: 'Aye opens the gate while Bo watches.', dialogue: [], props: ['Iron gate'],
    sourceBeatIds: ['CH1_B01', 'CH1_B02'],
  }] }), makeInput());
  assert.equal(result.success, true);
  if (result.success) assert.deepEqual(result.data.scenes[0].sourceBeatIds, ['CH1_B01', 'CH1_B02']);
});

test('missing Stage 3 beat ID fails coverage and reports the ID', () => {
  const output = JSON.parse(makeOutput());
  output.scenes[1].sourceBeatIds = [];
  const result = validateStage4ChapterBlueprintJson(JSON.stringify(output), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.match(result.diagnostics.find((item) => item.code === 'MISSING_SOURCE_BEATS')?.message ?? '', /CH1_B02/);
});

test('unknown sourceBeatIds entry hard-fails', () => {
  const output = JSON.parse(makeOutput());
  output.scenes[0].sourceBeatIds = ['CH1_B01', 'CH1_B99'];
  const result = validateStage4ChapterBlueprintJson(JSON.stringify(output), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'UNKNOWN_SOURCE_BEAT' && /CH1_B99/.test(item.message)));
});

test('empty scenes array is rejected', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({ scenes: [] }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'EMPTY_SCENES'));
});

test('extra text around fenced and raw JSON is extracted', () => {
  const json = makeOutput();
  assert.equal(validateStage4ChapterBlueprintJson('Note before.\n```json\n' + json + '\n```\nNote after.', makeInput()).success, true);
  assert.equal(validateStage4ChapterBlueprintJson('Result: ' + json + ' End.', makeInput()).success, true);
});

test('case-insensitive dedupe uses lowercase normalization', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({
    scenes: [{
      id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_01'],
      action: 'Aye opens the gate.', dialogue: [], props: ['Lantern', 'LANTERN'],
      sourceBeatIds: ['CH1_B01', 'CH1_B02'],
    }],
  }), makeInput());
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.data.scenes[0].characterIds, ['CHR_01']);
    assert.deepEqual(result.data.scenes[0].props, ['Lantern']);
  }
});

test('Stage 4 blocks explicit gendered action that contradicts the locked character sheet', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({
    scenes: [{
      id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'],
      action: 'Aye raises his hand and opens the gate.',
      dialogue: [], props: ['Iron gate'], sourceBeatIds: ['CH1_B01', 'CH1_B02'],
    }],
  }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'CHARACTER_GENDER_MISMATCH'));
});

test('Stage 4 blocks a named locked character omitted from the scene cast', () => {
  const result = validateStage4ChapterBlueprintJson(makeOutput({
    scenes: [{
      id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'],
      action: 'Aye watches Bo beside the gate.',
      dialogue: [], props: ['Iron gate'], sourceBeatIds: ['CH1_B01', 'CH1_B02'],
    }],
  }), makeInput());
  assert.equal(result.success, false);
  if (!result.success) assert.ok(result.diagnostics.some((item) => item.code === 'CHARACTER_NAME_MISMATCH'));
});
