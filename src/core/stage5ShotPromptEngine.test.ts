import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStage5SceneInputs, buildStage5ShotPrompt, generateStage5ChapterShots, validateStage5SceneJson } from './stage5ShotPromptEngine';
import { mapV2Stage5ShotToThreeBoxes } from '../features/storyPipelineV2/stage5ThreeBoxAdapter';
import type { Stage5ShotPromptInput } from './stage5ShotPromptEngine';
import type { Stage2Outline } from './stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from './stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint, Stage4DialogueLine } from './stage4ChapterBlueprintEngine';

const stage2: Stage2Outline = {
  ending_direction: 'The signal is restored.',
  world_rule: ['The signal is visible only at night.'],
  characters: [
    { id: 'CHR_01', name: 'Aye', role: 'Keeper', visual_lock: 'Blue coat', voice_tone: 'Low', gender: 'female' },
    { id: 'CHR_02', name: 'Bo', role: 'Neighbor', visual_lock: 'Brown scarf', voice_tone: 'Soft', gender: 'male' },
    { id: 'CHR_03', name: 'Cee', role: 'Mechanic', visual_lock: 'Grey vest', voice_tone: 'Clear' },
    { id: 'CHR_04', name: 'Dee', role: 'Visitor', visual_lock: 'Green jacket', voice_tone: 'Bright' },
  ],
  locations: [{ id: 'LOC_02', name: 'Lighthouse', visual_lock: 'White stone tower' }],
  chapters: [],
  visual_style: 'Grounded cinematic realism',
  warnings: [],
};

const stage3: Stage3ChapterBeatsResult = {
  chapterNumber: 1,
  beats: [
    { beatId: 'CH1_B02', locationId: 'LOC_02', characterIds: ['CHR_01'], visualAction: 'Aye reaches the stairs.', soundCue: 'Footsteps echo.', dialogueOrConflict: 'Aye calls out.' },
    { beatId: 'CH1_B03', locationId: 'LOC_02', characterIds: ['CHR_01', 'CHR_02', 'CHR_03'], visualAction: 'Bo and Cee join Aye.', soundCue: 'The door closes.', dialogueOrConflict: 'They prepare the signal.' },
  ],
};

function makeStage4(characterIds: string[], sourceBeatIds = ['CH1_B02', 'CH1_B03']): Stage4ChapterBlueprint {
  return {
    chapterNumber: 1,
    state_in: 'The lighthouse stairs are quiet.',
    scenes: [{
      id: 'S02',
      locationId: 'LOC_02',
      characterIds,
      action: 'The group climbs toward the signal room.',
      dialogue: [],
      props: ['Lantern'],
      sourceBeatIds,
    }],
    state_out: 'The group reaches the signal room.',
  };
}

function warningsFor(characterIds: string[], sourceBeatIds?: string[]): string[] {
  return buildStage5SceneInputs(stage2, stage3, makeStage4(characterIds, sourceBeatIds)).warnings;
}

test('merged CH1_B02 + CH1_B03 character union matches the S02 cast with no warning', () => {
  assert.deepEqual(warningsFor(['CHR_01', 'CHR_02', 'CHR_03']), []);
});

test('character union comparison ignores order and duplicate IDs', () => {
  assert.deepEqual(warningsFor(['CHR_03', 'CHR_01', 'CHR_02', 'CHR_02', 'CHR_01']), []);
});

test('merged beat union mismatch emits one scene-level warning with missing, extra, and beat IDs', () => {
  const warnings = warningsFor(['CHR_01', 'CHR_02', 'CHR_04']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /S02/);
  assert.match(warnings[0], /CH1_B02, CH1_B03/);
  assert.match(warnings[0], /Missing from scene cast: \[CHR_03\]/);
  assert.match(warnings[0], /extra in scene cast: \[CHR_04\]/);
});

test('single-beat scene mismatch emits one scene-level warning', () => {
  const warnings = warningsFor(['CHR_01', 'CHR_02'], ['CH1_B02']);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /S02/);
  assert.match(warnings[0], /CH1_B02/);
  assert.match(warnings[0], /extra in scene cast: \[CHR_02\]/);
});

test('unknown sourceBeatId continues to throw instead of being silently ignored', () => {
  assert.throws(
    () => warningsFor(['CHR_01'], ['CH1_B99']),
    /references unknown Stage 3 beatId CH1_B99/,
  );
});


function makeShotInput(dialogue: Stage4DialogueLine[] = []): Stage5ShotPromptInput {
  const scene = buildStage5SceneInputs(
    stage2,
    stage3,
    makeStage4(['CHR_01', 'CHR_02', 'CHR_03']),
  ).scenes[0];
  return {
    scene: { ...scene, dialogue },
    previousSceneEndState: 'The group is at the signal room door.',
    firstShotNumber: 1,
  };
}

function makeShotOutput(
  dialogue: unknown[],
  action = 'Aye turns toward the doorway.',
  characterIds = ['CHR_01'],
): string {
  return JSON.stringify({
    shots: [{
      shotId: 'SH01',
      locationId: 'LOC_02',
      characterIds,
      action,
      camera: 'Medium shot, steady.',
      dialogue,
      sound_cues: [],
      duration_sec: 4,
      scene_end_state: 'Aye faces the doorway.',
    }],
  });
}

test('Stage 5 extracts JSON objects surrounded by prose', () => {
  const wrapped = `Generated shots follow.\n${makeShotOutput([])}\nEnd of response.`;
  const result = validateStage5SceneJson(wrapped, makeShotInput());
  assert.equal(result.success, true);
});

test('Stage 5 strips a JSON code fence inside surrounding prose', () => {
  const fenced = `Result:\n\`\`\`json\n${makeShotOutput([])}\n\`\`\`\nComplete.`;
  const result = validateStage5SceneJson(fenced, makeShotInput());
  assert.equal(result.success, true);
});

test('Stage 5 preserves malformed JSON message and original cause for pure prose', () => {
  const result = validateStage5SceneJson('No shot JSON was generated.', makeShotInput());
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, 'INVALID_JSON');
    assert.equal(result.message, 'Stage 5 returned malformed JSON.');
    assert.ok(result.cause instanceof SyntaxError);
  }
});

test('Stage 5 accepts and preserves optional spoken acting cues', () => {
  const input = makeShotInput([{ speakerId: 'CHR_01', line: 'Wait.', tone: 'urgent' }]);
  const result = validateStage5SceneJson(makeShotOutput([{
    speakerId: 'CHR_01',
    line: 'Wait.',
    tone: 'urgent',
    vocal_delivery: 'low, urgent whisper',
    gesture_expression: 'raises one hand to stop them',
  }]), input);
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.shots[0].dialogue[0], {
    speakerId: 'CHR_01',
    line: 'Wait.',
    tone: 'urgent',
    vocal_delivery: 'low, urgent whisper',
    gesture_expression: 'raises one hand to stop them',
  });
});

test('Stage 5 accepts spoken dialogue when optional acting cues are missing', () => {
  const input = makeShotInput([{ speakerId: 'CHR_01', line: 'Wait.', tone: 'urgent' }]);
  const result = validateStage5SceneJson(makeShotOutput([{
    speakerId: 'CHR_01',
    line: 'Wait.',
    tone: 'urgent',
  }]), input);
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.shots[0].dialogue[0], {
    speakerId: 'CHR_01',
    line: 'Wait.',
    tone: 'urgent',
  });
  assert.equal('vocal_delivery' in result.shots[0].dialogue[0], false);
  assert.equal('gesture_expression' in result.shots[0].dialogue[0], false);
});

test('silent shots retain an unchanged empty dialogue array', () => {
  const result = validateStage5SceneJson(makeShotOutput([]), makeShotInput());
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.shots[0].dialogue, []);
});

test('Stage 5 rejects malformed optional acting cue values without defaults', () => {
  for (const field of ['vocal_delivery', 'gesture_expression'] as const) {
    for (const value of [null, 42, '', '   ']) {
      const result = validateStage5SceneJson(makeShotOutput([{
        speakerId: 'CHR_01',
        line: 'Wait.',
        tone: 'urgent',
        [field]: value,
      }]), makeShotInput([{ speakerId: 'CHR_01', line: 'Wait.', tone: 'urgent' }]));
      assert.equal(result.success, false, `${field}=${String(value)} should fail`);
      if (!result.success) assert.equal(result.error, 'INVALID_SHAPE');
    }
  }
});

test('exact Burmese dialogue matching remains character-for-character', () => {
  const approved = 'မသွားပါနဲ့။';
  const input = makeShotInput([{ speakerId: 'CHR_01', line: approved, tone: 'စိုးရိမ်' }]);
  const exact = validateStage5SceneJson(makeShotOutput([{
    speakerId: 'CHR_01', line: approved, tone: 'စိုးရိမ်',
  }]), input);
  assert.equal(exact.success, true);

  const altered = validateStage5SceneJson(makeShotOutput([{
    speakerId: 'CHR_01', line: 'မသွားပါနဲ့', tone: 'စိုးရိမ်',
  }]), input);
  assert.equal(altered.success, false);
  if (!altered.success) assert.equal(altered.error, 'DROPPED_DIALOGUE');
});

test('Stage 5 tone mismatch remains a warning, not a validation failure', () => {
  const input = makeShotInput([{ speakerId: 'CHR_01', line: 'Wait.', tone: 'worried' }]);
  const result = validateStage5SceneJson(makeShotOutput([{
    speakerId: 'CHR_01', line: 'Wait.', tone: 'calm',
  }]), input);
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.equal(result.warnings.some((warning) => warning.includes('Dialogue tone mismatch')), true);
});

test('Stage 5 prompt includes optional acting-cue and compact tension camera rules', () => {
  const prompt = buildStage5ShotPrompt(makeShotInput());
  assert.match(prompt, /vocal_delivery and gesture_expression/);
  assert.match(prompt, /CHARACTER GENDER LOCK: Preserve every character’s locked gender and pronouns accurately in every scene; never transfer one character’s pronouns or gender cues to another\./);
  assert.match(prompt, /Every on-screen locked character MUST have their exact characterId in characterIds/);
  assert.match(prompt, /calm\/setup = steady or slow push-in/);
  assert.match(prompt, /tension\/dialogue = slight low angle with subtle handheld breathing/);
  assert.match(prompt, /action\/collapse = wider tracking motion/);
  assert.match(prompt, /Avoid repeating the same framing or move back-to-back unless continuity requires it/);
});

test('Stage 5 blocks explicit gendered action that contradicts the locked character sheet', () => {
  const result = validateStage5SceneJson(makeShotOutput([]).replace('Aye turns toward the doorway.', 'Aye raises his hand.'), makeShotInput());
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'CHARACTER_GENDER_MISMATCH');
});


test('Stage 5 accepts valid female and male pronouns in a mixed-gender shot', () => {
  const output = makeShotOutput(
    [],
    'Aye raises her hand while Bo raises his hand.',
    ['CHR_01', 'CHR_02'],
  );
  const result = validateStage5SceneJson(output, makeShotInput());
  assert.equal(result.success, true);
});

test('Stage 5 strictly rejects a wrong gender cue in a single-gender shot', () => {
  const input = makeShotInput();
  input.scene.characterLocks = [{ id: 'CHR_01', name: 'Aye', gender: 'female' }];
  const output = makeShotOutput([], 'Aye raises his hand.');
  const result = validateStage5SceneJson(output, input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'CHARACTER_GENDER_MISMATCH');
});

test('Stage 5 rejects a gender contradiction directly bound to a named character in a mixed-gender shot', () => {
  const output = makeShotOutput(
    [],
    'Aye is a man standing beside Bo.',
    ['CHR_01', 'CHR_02'],
  );
  const result = validateStage5SceneJson(output, makeShotInput());
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'CHARACTER_GENDER_MISMATCH');
});

test('Stage 5 auto-syncs the exact ID for an on-screen locked character named in action', () => {
  const result = validateStage5SceneJson(
    makeShotOutput([]).replace('Aye turns toward the doorway.', 'Aye watches Bo cross the doorway.'),
    makeShotInput(),
  );
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.shots[0].characterIds, ['CHR_01', 'CHR_02']);
});

test('Stage 5 does not auto-add possessive or off-screen character mentions', () => {
  for (const action of [
    "Aye examines Bo's photograph.",
    'Aye receives a letter from Bo.',
    'Aye studies a photo of Bo.',
  ]) {
    const result = validateStage5SceneJson(makeShotOutput([], action), makeShotInput());
    assert.equal(result.success, false, action);
    if (!result.success) {
      assert.equal(result.error, 'CHARACTER_NAME_MISMATCH');
      assert.match(result.message, /Bo -> CHR_02/);
    }
  }
});

test('Stage 5 validator still rejects an un-synced character name in dialogue', () => {
  const input = makeShotInput([{ speakerId: 'CHR_01', line: 'Bo waits outside.', tone: 'calm' }]);
  const result = validateStage5SceneJson(
    makeShotOutput([{ speakerId: 'CHR_01', line: 'Bo waits outside.', tone: 'calm' }]),
    input,
  );
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, 'CHARACTER_NAME_MISMATCH');
    assert.match(result.message, /Bo -> CHR_02/);
  }
});

test('Stage 5 normalizes CHAR_002 to the unique locked CHR_02 ID without retry', () => {
  const input = makeShotInput([{ speakerId: 'CHR_02', line: 'Hello.', tone: 'calm' }]);
  const output = makeShotOutput(
    [{ speakerId: 'CHAR_002', line: 'Hello.', tone: 'calm' }],
    'Aye turns toward the doorway.',
    ['CHR_01', 'CHAR_002'],
  );
  const result = validateStage5SceneJson(output, input);
  assert.equal(result.success, true);
  if (!result.success) return;
  assert.deepEqual(result.shots[0].characterIds, ['CHR_01', 'CHR_02']);
  assert.equal(result.shots[0].dialogue[0].speakerId, 'CHR_02');
  assert.deepEqual(result.normalizationEvents.map((event) => ({
    field: event.field, before: event.before, after: event.after,
  })), [
    { field: 'characterIds[1]', before: 'CHAR_002', after: 'CHR_02' },
    { field: 'dialogue.speakerId', before: 'CHAR_002', after: 'CHR_02' },
  ]);
});

test('Stage 5 keeps unmatched CHAR_099 unchanged and rejects it as UNKNOWN_CHARACTER', () => {
  const output = makeShotOutput(
    [],
    'Aye turns toward the doorway.',
    ['CHR_01', 'CHAR_099'],
  );
  const result = validateStage5SceneJson(output, makeShotInput());
  assert.equal(result.success, false);
  if (!result.success) {
    assert.equal(result.error, 'UNKNOWN_CHARACTER');
    assert.match(result.message, /CHAR_099/);
  }
});

test('Stage 5 checks dialogue against the locked speaker gender', () => {
  const input = makeShotInput([{ speakerId: 'CHR_01', line: 'I am his father.', tone: 'calm' }]);
  const output = makeShotOutput([{ speakerId: 'CHR_01', line: 'I am his father.', tone: 'calm' }]);
  const result = validateStage5SceneJson(output, input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'CHARACTER_GENDER_MISMATCH');
});


function generatedShot(
  shotId: string,
  sceneEndState?: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    shotId,
    locationId: 'LOC_02',
    characterIds: ['CHR_01'],
    action: 'Aye turns toward the doorway.',
    camera: 'Medium shot, steady.',
    dialogue: [],
    sound_cues: [],
    duration_sec: 4,
    ...(sceneEndState === undefined ? {} : { scene_end_state: sceneEndState }),
    ...overrides,
  };
}

test('P5.3 deterministically carries the prior shot end into the next shot opening within a scene', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  joined.state_in = 'Approved Stage 4 opening state.';
  const chapter = await generateStage5ChapterShots(joined, async () => JSON.stringify({
    shots: [
      generatedShot('SH01', 'Shot one ends with Aye beside the open door.'),
      generatedShot('SH02', 'Shot two ends with Aye inside the room.'),
    ],
  }));
  assert.equal(chapter.shots[0].first_frame_state, 'Approved Stage 4 opening state.');
  assert.equal(chapter.shots[1].first_frame_state, 'Shot one ends with Aye beside the open door.');
  assert.equal(chapter.shots[0].last_frame_state, 'Shot one ends with Aye beside the open door.');
  assert.equal(chapter.shots[1].last_frame_state, 'Shot two ends with Aye inside the room.');
});

test('P5.3 carries the previous scene final scene_end_state into the next scene first shot', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  joined.scenes = [
    { ...joined.scenes[0], sceneId: 'SCENE_A' },
    { ...joined.scenes[0], sceneId: 'SCENE_B' },
  ];
  const outputs = [
    JSON.stringify({ shots: [generatedShot('SH01', 'Scene A final physical state.')] }),
    JSON.stringify({ shots: [generatedShot('SH02', 'Scene B final physical state.')] }),
  ];
  let call = 0;
  const chapter = await generateStage5ChapterShots(joined, async () => outputs[call++]);
  assert.equal(call, 2);
  assert.equal(chapter.shots[1].first_frame_state, 'Scene A final physical state.');
});

test('P5.3 leaves the opening frame unresolved when approved Stage 4 state_in is missing', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  joined.state_in = '   ';
  const chapter = await generateStage5ChapterShots(joined, async () => JSON.stringify({
    shots: [generatedShot('SH01', 'Aye faces the doorway.')],
  }));
  assert.equal(chapter.shots[0].first_frame_state, undefined);
  assert.ok(chapter.warnings.some((warning) => warning.includes('first_frame_state is MISSING/UNRESOLVED')));
});

test('P5.3 does not carry an older state across a missing immediate scene_end_state', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  joined.state_in = 'Approved opening state.';
  const chapter = await generateStage5ChapterShots(joined, async () => JSON.stringify({
    shots: [
      generatedShot(undefined as unknown as string),
      generatedShot('SH02', 'Second shot ending state.'),
    ],
  }));
  assert.equal(chapter.shots[0].last_frame_state, undefined);
  assert.equal(chapter.shots[1].first_frame_state, undefined);
  assert.ok(chapter.warnings.some((warning) => warning.includes('last_frame_state is MISSING/UNRESOLVED')));
  assert.ok(chapter.warnings.some((warning) => warning.includes('first_frame_state is MISSING/UNRESOLVED')));
});

test('P5.3 preserves an explicitly supplied first_frame_state', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  joined.state_in = 'Approved Stage 4 opening state.';
  const explicit = 'Explicit opening frame: Aye is seated beside the lantern.';
  const chapter = await generateStage5ChapterShots(joined, async () => JSON.stringify({
    shots: [generatedShot('SH01', 'Aye stands by the doorway.', { first_frame_state: explicit })],
  }));
  assert.equal(chapter.shots[0].first_frame_state, explicit);
});

test('P5.3 remains backward compatible with provider output that has no last_frame_state', async () => {
  const joined = buildStage5SceneInputs(stage2, stage3, makeStage4(['CHR_01', 'CHR_02', 'CHR_03']));
  const chapter = await generateStage5ChapterShots(joined, async () => JSON.stringify({
    shots: [generatedShot('SH01', 'Legacy scene end state.')],
  }));
  assert.equal(chapter.shots[0].last_frame_state, 'Legacy scene end state.');
});

test('P5.3 Three-Box adapter maps normalized first and last frame states', () => {
  const result = mapV2Stage5ShotToThreeBoxes({
    shotId: 'SH01',
    locationId: 'LOC_02',
    characterIds: ['CHR_01'],
    action: 'Aye opens the door.',
    camera: 'Static medium shot.',
    dialogue: [],
    sound_cues: [],
    duration_sec: 4,
    scene_end_state: 'Legacy ending.',
    first_frame_state: 'Normalized opening.',
    last_frame_state: 'Normalized ending.',
  });
  assert.equal(result.box1FirstFrame, 'Normalized opening.');
  assert.equal(result.box2LastFrame, 'Normalized ending.');
});
