// CI check for Stage 5 tests
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Stage2Outline } from '../src/core/stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from '../src/core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint } from '../src/core/stage4ChapterBlueprintEngine';
import {
  buildStage5SceneInputs,
  buildStage5ShotPrompt,
  generateStage5ChapterShots,
  validateStage5SceneJson,
  type Stage5ShotPromptInput,
} from '../src/core/stage5ShotPromptEngine';

const stage2: Stage2Outline = {
  ending_direction: 'The signal is passed to the next keeper.',
  world_rule: ['The signal is lit only before a storm.', 'A bell is rung once per warning.'],
  visual_style: 'Grounded cinematic realism with muted harbor colors.',
  characters: [
    { id: 'CHR_01', name: 'Aye', role: 'harbor keeper', visual_lock: 'Lean adult with short black hair and a navy coat.', voice_tone: 'Low-mid pitch, clear timbre, measured Burmese accent.' },
    { id: 'CHR_02', name: 'Bo', role: 'ferryman', visual_lock: 'Broad adult with a brown scarf and weathered hands.', voice_tone: 'Warm low pitch, slightly rough timbre.' },
  ],
  locations: [
    { id: 'LOC_01', name: 'Old Harbor', visual_lock: 'Stone quay, timber gate, dark water, one lantern post.' },
    { id: 'LOC_02', name: 'Lighthouse', visual_lock: 'Narrow stone stairwell and a small landing.' },
  ],
  chapters: [],
  warnings: [],
};

const stage3: Stage3ChapterBeatsResult = {
  chapterNumber: 1,
  beats: [
    { beatId: 'CH1_B01', locationId: 'LOC_01', characterIds: ['CHR_01'], visualAction: 'Aye opens the gate.', soundCue: 'Iron gate creaks.', dialogueOrConflict: 'Bo waits.' },
    { beatId: 'CH1_B02', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02'], visualAction: 'Bo approaches.', soundCue: 'Iron gate creaks.', dialogueOrConflict: 'Aye warns Bo.' },
    { beatId: 'CH1_B03', locationId: 'LOC_02', characterIds: ['CHR_01'], visualAction: 'Aye climbs the stairs.', soundCue: 'Footsteps echo.', dialogueOrConflict: 'Aye listens.' },
  ],
};

const stage4: Stage4ChapterBlueprint = {
  chapterNumber: 1,
  state_in: 'Aye stands at the Old Harbor gate holding the lantern.',
  scenes: [
    {
      id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'],
      action: 'Aye opens the timber gate while holding the lantern.',
      dialogue: [{ speakerId: 'CHR_01', line: 'မီးကို မငြိမ်းစေနဲ့။', tone: 'quiet but urgent' }],
      props: ['Lantern', 'Timber gate'], sourceBeatIds: ['CH1_B01', 'CH1_B02'],
    },
    {
      id: 'S02', locationId: 'LOC_02', characterIds: ['CHR_01'],
      action: 'Aye climbs the lighthouse stairs.',
      dialogue: [], props: ['Lantern'], sourceBeatIds: ['CH1_B03'],
    },
  ],
  state_out: 'Aye reaches the lighthouse landing with the lantern.',
};

function joined() {
  return buildStage5SceneInputs(stage2, stage3, stage4);
}

function shotJson(
  input: Stage5ShotPromptInput,
  overrides: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    shots: [{
      shotId: 'SH01',
      locationId: input.scene.locationId,
      characterIds: [...input.scene.characterIds],
      action: input.scene.action,
      camera: 'Medium framing, eye-level; a slow push toward Aye.',
      dialogue: input.scene.dialogue.map((line) => ({ ...line })),
      sound_cues: [...input.scene.sound_cues],
      duration_sec: 6,
      scene_end_state: 'Aye holds the lantern beside the open gate.',
      ...overrides,
    }],
  });
}

function promptInput(sceneIndex = 0): Stage5ShotPromptInput {
  const scene = joined().scenes[sceneIndex];
  return { scene, previousSceneEndState: 'Opening state.', firstShotNumber: 1 };
}

test('zero-token join carries canon, locks, voice, props, and source beat sound cues', () => {
  const result = joined();
  const scene = result.scenes[0];
  assert.deepEqual(scene.world_rule, stage2.world_rule);
  assert.equal(scene.visual_style, stage2.visual_style);
  assert.match(scene.visual_lock_block, /Lean adult with short black hair/);
  assert.match(scene.visual_lock_block, /Stone quay, timber gate/);
  assert.match(scene.visual_lock_block, /Lantern; Timber gate/);
  assert.deepEqual(scene.sound_cues, ['Iron gate creaks.']);
  assert.equal(scene.voice_directions[0].voice_tone, stage2.characters[0].voice_tone);
  assert.equal(scene.voice_directions[0].dialogue_tone, 'quiet but urgent');
});

test('Stage 3 location and cast mismatch emits warnings without throwing', () => {
  const mismatched: Stage3ChapterBeatsResult = {
    ...stage3,
    beats: stage3.beats.map((beat) => beat.beatId === 'CH1_B01'
      ? { ...beat, locationId: 'LOC_02', characterIds: ['CHR_02'] }
      : beat),
  };
  const result = buildStage5SceneInputs(stage2, mismatched, stage4);
  assert.ok(result.warnings.some((warning) => warning.includes('locationId LOC_02')));
  const castWarning = result.warnings.find((warning) => warning.includes('characterIds union differs'));
  assert.ok(castWarning);
  assert.match(castWarning ?? '', /merged source beats \[CH1_B01, CH1_B02\]/);
  assert.match(castWarning ?? '', /Missing from scene cast: \[CHR_02\]/);
});

test('prompt keeps sound cues separate and preserves Burmese dialogue verbatim', () => {
  const prompt = buildStage5ShotPrompt(promptInput());
  assert.match(prompt, /sound cues \(keep separate from action\)/);
  assert.match(prompt, /မီးကို မငြိမ်းစေနဲ့။/);
  assert.match(prompt, /Do not translate, paraphrase, normalize, or rewrite Burmese dialogue/);
  assert.match(prompt, /Each dialogue item must contain speakerId, line, and tone\. All three fields are mandatory\./);
  assert.match(prompt, /speakerId must be an allowed character ID in the shot's characterIds\./);
  assert.match(prompt, /line must be a string and tone must be a non-empty string\./);
  assert.match(prompt, /Optional vocal_delivery and gesture_expression fields may be included only for spoken dialogue entries; keep each cue concise and omit either field when unspecified\. Never fabricate dialogue or acting facts\. Use dialogue: \[\] for silent shots, with no acting-cue fields\./);
  assert.match(prompt, /4 to 8 seconds/);
  assert.match(prompt, /Match movement to tension: calm\/setup = steady or slow push-in; tension\/dialogue = slight low angle with subtle handheld breathing; action\/collapse = wider tracking motion/);
  assert.match(prompt, /lens millimeter/);
});

test('unknown location hard-fails', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(shotJson(input, { locationId: 'LOC_99' }), input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'UNKNOWN_LOCATION');
});

test('unknown character hard-fails', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(shotJson(input, { characterIds: ['CHR_99'], dialogue: [] }), input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'UNKNOWN_CHARACTER');
});

test('speaker outside shot characterIds hard-fails', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(shotJson(input, { characterIds: ['CHR_02'] }), input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'INVALID_SPEAKER');
});

test('dropped or changed Burmese dialogue hard-fails character-for-character', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(shotJson(input, {
    dialogue: [{ speakerId: 'CHR_01', line: 'မီး မငြိမ်းစေနဲ့။', tone: 'urgent' }],
  }), input);
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.error, 'DROPPED_DIALOGUE');
});

test('matching dialogue tone emits no warning', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(shotJson(input), input);
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.warnings.length, 0);
});

test('dialogue tone case and whitespace differences are normalized', () => {
  const input = promptInput();
  input.scene.dialogue = [{ ...input.scene.dialogue[0], tone: 'Calm ' }];
  const result = validateStage5SceneJson(shotJson(input, {
    dialogue: [{ ...input.scene.dialogue[0], tone: 'calm' }],
  }), input);
  assert.equal(result.success, true);
  if (result.success) assert.equal(result.warnings.length, 0);
});

test('dialogue tone mismatch warns but remains valid and does not retry', async () => {
  const input = promptInput();
  input.scene.dialogue = [{ ...input.scene.dialogue[0], tone: 'calm' }];
  const raw = shotJson(input, {
    dialogue: [{ ...input.scene.dialogue[0], tone: 'urgent' }],
  });
  const result = validateStage5SceneJson(raw, input);
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /Dialogue tone mismatch/);
  }

  let calls = 0;
  await generateStage5ChapterShots({ ...joined(), scenes: [input.scene] }, async () => {
    calls += 1;
    return raw;
  });
  assert.equal(calls, 1);
});

test('same speaker dialogue lines compare tones against their matching lines', () => {
  const input = promptInput();
  input.scene.dialogue = [
    { speakerId: 'CHR_01', line: 'First line', tone: 'calm' },
    { speakerId: 'CHR_01', line: 'Second line', tone: 'urgent' },
  ];
  const result = validateStage5SceneJson(shotJson(input, {
    dialogue: [
      { speakerId: 'CHR_01', line: 'First line', tone: 'calm' },
      { speakerId: 'CHR_01', line: 'Second line', tone: 'calm' },
    ],
  }), input);
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.warnings.length, 1);
    assert.match(result.warnings[0], /Second line/);
    assert.match(result.warnings[0], /urgent.*calm/);
  }
});

test('duration is clamped and mismatched shot IDs are reassigned with warnings', () => {
  const input = promptInput();
  const raw = JSON.stringify({ shots: [
    {
      shotId: 'SH09', locationId: 'LOC_01', characterIds: ['CHR_01'],
      action: 'Aye opens the gate.', camera: 'Wide framing from the quay.',
      dialogue: input.scene.dialogue, sound_cues: [], duration_sec: 12,
      scene_end_state: 'The gate is open.',
    },
    {
      shotId: 'SH03', locationId: 'LOC_01', characterIds: ['CHR_01'],
      action: 'Aye steps through.', camera: 'Medium side framing.',
      dialogue: [], sound_cues: [], duration_sec: 2,
      scene_end_state: 'Aye is inside.',
    },
  ] });
  const result = validateStage5SceneJson(raw, input);
  assert.equal(result.success, true);
  if (result.success) {
    assert.deepEqual(result.shots.map((shot) => shot.shotId), ['SH01', 'SH02']);
    assert.deepEqual(result.shots.map((shot) => shot.duration_sec), [8, 4]);
    assert.ok(result.warnings.some((warning) => warning.includes('reassigned')));
    assert.ok(result.warnings.some((warning) => warning.includes('clamped to 8')));
  }
});

test('extra JSON keys are ignored and projected out', () => {
  const input = promptInput();
  const result = validateStage5SceneJson(JSON.stringify({
    surprise: 'ignored',
    shots: [{ ...JSON.parse(shotJson(input)).shots[0], unrecognized: true }],
  }), input);
  assert.equal(result.success, true);
  if (result.success) assert.equal('unrecognized' in result.shots[0], false);
});

test('chapter generation passes state_in then previous scene_end_state in sequential calls', async () => {
  const prompts: string[] = [];
  let calls = 0;
  const result = await generateStage5ChapterShots(joined(), async (prompt) => {
    prompts.push(prompt);
    calls += 1;
    const input = joined().scenes[calls - 1];
    return JSON.stringify({ shots: [{
      shotId: 'SH99',
      locationId: input.locationId,
      characterIds: input.characterIds,
      action: input.action,
      camera: 'Static medium framing.',
      dialogue: input.dialogue,
      sound_cues: input.sound_cues,
      duration_sec: 5,
      scene_end_state: `SCENE_END_${calls}`,
    }] });
  });
  assert.equal(calls, 2);
  assert.ok(prompts[0].includes(stage4.state_in));
  assert.ok(prompts[1].includes('SCENE_END_1'));
  assert.deepEqual(result.shots.map((shot) => shot.shotId), ['SH01', 'SH02']);
  assert.equal(result.shots[1].scene_end_state, 'SCENE_END_2');
});

test('generation retries once for malformed JSON and does not retry valid JSON', async () => {
  const input = joined();
  let malformedCalls = 0;
  const retried = await generateStage5ChapterShots({ ...input, scenes: [input.scenes[0]] }, async (prompt) => {
    malformedCalls += 1;
    if (malformedCalls === 1) return '{bad json';
    return shotJson({ scene: input.scenes[0], previousSceneEndState: stage4.state_in, firstShotNumber: 1 });
  });
  assert.equal(malformedCalls, 2);
  assert.equal(retried.shots.length, 1);

  let validCalls = 0;
  await generateStage5ChapterShots({ ...input, scenes: [input.scenes[0]] }, async () => {
    validCalls += 1;
    return shotJson({ scene: input.scenes[0], previousSceneEndState: stage4.state_in, firstShotNumber: 1 });
  });
  assert.equal(validCalls, 1);
});
