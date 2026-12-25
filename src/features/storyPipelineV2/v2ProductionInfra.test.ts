import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyV2ApprovedCanonShotLocks,
  buildV2BurmesePromptInstructions,
  formatV2ShotThreeBoxes,
  naturalizeV2DialogueLine,
} from './v2ProductionInfra';
import type { NovelProject, ShotRecord } from '../../core/types';

const shot: ShotRecord = {
  shot_id: 'SH01', scene_id: 'SC01', shot_number: 1, shot_duration: '5 seconds',
  shot_type: 'Medium shot', camera_angle: 'Eye level', camera_movement: 'Slow push-in',
  lens: '', composition: 'Centered', character_position: 'At the doorway',
  character_action: 'Aye opens the door', facial_expression: 'Alert',
  environment: 'Old harbor room', lighting: 'Lantern light', color_palette: 'Warm amber',
  first_frame_prompt: 'Aye stands at the closed door.', last_frame_prompt: 'Aye holds the open door.',
  motion_prompt: 'Aye reaches for the handle and opens the door.', dialogue: '',
  voice_direction: '', sound_effects: '', ambient_sound: '', background_music: '',
  negative_prompt: '', continuity_notes: '', updated_at: '2026-12-25T00:00:00.000Z',
};

test('V2 prompt instructions reuse the production Burmese language and English-core helpers', async () => {
  const instructions = await buildV2BurmesePromptInstructions();
  assert.match(instructions.characterEnglishCore, /stable character_id/);
  assert.match(instructions.spokenDialogue, /NATURAL BURMESE/);
});

test('V2 dialogue naturalizer preserves non-Burmese text', async () => {
  assert.equal(await naturalizeV2DialogueLine('Wait at the harbor.'), 'Wait at the harbor.');
});

test('V2 three-box formatter delegates to the production formatter', () => {
  const result = formatV2ShotThreeBoxes(shot);
  assert.equal(typeof result.box1FirstFrame, 'string');
  assert.equal(typeof result.box2LastFrame, 'string');
  assert.equal(typeof result.box3CompleteMotionAndCinematic, 'string');
  assert.match(result.box1FirstFrame, /Aye stands at the closed door/);
  assert.match(result.box2LastFrame, /Aye holds the open door/);
});

test('V2 approved canon adapter fails closed when no approved Blueprint exists', () => {
  assert.throws(
    () => applyV2ApprovedCanonShotLocks({} as NovelProject, {} as never, shot),
    /Story Blueprint has not been created yet/,
  );
});
