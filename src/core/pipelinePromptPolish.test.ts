import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStage2OutlinePrompt } from './stage2OutlineEngine';
import { buildStage4ChapterBlueprintPrompt } from './stage4ChapterBlueprintEngine';
import { buildStage5ShotPrompt } from './stage5ShotPromptEngine';
import type { Stage1Idea } from './stage1IdeaEngine';

const idea: Stage1Idea = {
  title: 'The Roofline',
  genre_tone: 'Speculative thriller',
  setting: 'An orchid conservatory in Pyin Oo Lwin',
  hook: 'A failing heat system cracks the roof.',
  premise: 'May must reach the external shutoff.',
  stakes: 'The roof and orchid collection are at risk.',
};

test('Stage 2 visual_lock prompt excludes handheld props from persistent character identity', () => {
  const prompt = buildStage2OutlinePrompt({
    idea,
    protagonist_name: 'May',
    target_chapters: 1,
    visual_style_id: 'realistic_film',
  });

  assert.match(prompt, /only persistent body, face, hair, and clothing traits/);
  assert.match(prompt, /signature item only when it is permanently worn/);
  assert.match(prompt, /exclude handheld tools, carried objects, and temporary props/);
});

test('Stage 4 prompt merges continuous same-location beats and preserves prop continuity', () => {
  const prompt = buildStage4ChapterBlueprintPrompt({
    chapterNumber: 1,
    beats: [{
      beatId: 'CH1_B01',
      locationId: 'LOC_01',
      characterIds: ['CHR_01'],
      visualAction: 'May crosses the conservatory roof.',
      soundCue: 'Wet steps tap against glass.',
      dialogueOrConflict: 'May keeps moving toward the shutoff.',
    }],
    world_rule: ['The external shutoff stops the heat system.'],
    characters: [{
      id: 'CHR_01',
      name: 'May',
      role: 'protagonist',
      visual_lock: 'Lean adult with dark hair and a green jacket.',
      voice_tone: 'Measured mid-pitch voice.',
    }],
    locations: [{
      id: 'LOC_01',
      name: 'Orchid Conservatory',
      visual_lock: 'Glass roof and orchid benches.',
    }],
    prevStateOut: null,
  });

  assert.match(prompt, /Merge consecutive Stage 3 beats that share the same locationId and form one continuous action or goal into a single scene/);
  assert.match(prompt, /Do not force a one-beat-to-one-scene mapping/);
  assert.match(prompt, /Never silently drop it/);
  assert.match(prompt, /put down, stowed, or handed off/);
});

test('Stage 5 prompt prevents filler shots and requires concise shot-specific sound and prop continuity', () => {
  const prompt = buildStage5ShotPrompt({
    scene: {
      sceneId: 'S01',
      locationId: 'LOC_01',
      characterIds: ['CHR_01'],
      action: 'May crosses the slick glass roof toward the shutoff while holding a red-handled tool.',
      dialogue: [],
      props: ['Red-handled tool'],
      sourceBeatIds: ['CH1_B01'],
      sound_cues: ['Wet steps tap against glass.'],
      visual_lock_block: 'May: green jacket; conservatory: glass roof.',
      visual_style: 'Grounded cinematic realism.',
      world_rule: ['The external shutoff stops the heat system.'],
      voice_directions: [],
      allowedLocationIds: ['LOC_01'],
      allowedCharacterIds: ['CHR_01'],
    },
    previousSceneEndState: 'May is on the roof holding the red-handled tool.',
    firstShotNumber: 1,
  });

  assert.match(prompt, /Do not split one repetitive continuous action/);
  assert.match(prompt, /Create a new shot only when a new obstacle, decision, or meaningful visual\/physical state change/);
  assert.match(prompt, /write 1-2 concise, shot-specific SFX or ambient cues/);
  assert.match(prompt, /not as text to copy verbatim/);
  assert.match(prompt, /sound_cues: \[\] only when the shot is genuinely silent/);
  assert.match(prompt, /Do not silently drop a prop/);
  assert.match(prompt, /put down, stowed, or handed off/);
});
