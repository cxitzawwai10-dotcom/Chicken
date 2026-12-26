import assert from 'node:assert/strict';
import test from 'node:test';
import type { Stage5Shot } from '../../core/stage5ShotPromptEngine';
import {
  mapV2Stage5ChapterToThreeBoxes,
  mapV2Stage5ShotToThreeBoxes,
} from './stage5ThreeBoxAdapter';

function makeShot(overrides: Partial<Stage5Shot> = {}): Stage5Shot {
  return {
    shotId: 'SH01',
    locationId: 'LOC01',
    characterIds: ['CHAR01'],
    action: 'Aye opens the wooden door and steps inside.',
    camera: 'Slow tracking push-in from eye level.',
    dialogue: [{ speakerId: 'CHAR01', line: 'တံခါးဖွင့်လိုက်ပြီ။', tone: 'quiet urgency' }],
    sound_cues: ['Wooden hinge creaks'],
    duration_sec: 6,
    scene_end_state: 'Aye stands inside with the door half open.',
    ...overrides,
  };
}

test('maps a valid V2 Stage 5 shot into the production Three-Box contract', () => {
  const result = mapV2Stage5ShotToThreeBoxes(makeShot());
  assert.equal(result.shotId, 'SH01');
  assert.match(result.box1FirstFrame, /Not supplied by V2 Stage 5 output/);
  assert.equal(result.box2LastFrame, 'Aye stands inside with the door half open.');
  assert.match(result.box3CompleteMotionAndCinematic, /Aye opens the wooden door/);
  assert.match(result.box3CompleteMotionAndCinematic, /Slow tracking push-in from eye level/);
  assert.match(result.box3CompleteMotionAndCinematic, /Wooden hinge creaks/);
  assert.match(result.box3CompleteMotionAndCinematic, /Duration: 6s/);
});

test('maps a supplied first_frame_state into Box 1 without rewriting it', () => {
  const firstFrame = 'Opening frame: Aye stands just outside the wooden doorway, right hand resting on the latch.';
  const result = mapV2Stage5ShotToThreeBoxes(makeShot({ first_frame_state: firstFrame }));
  assert.equal(result.box1FirstFrame, firstFrame);
});

test('uses the explicit Box 1 fallback when first_frame_state is missing or blank', () => {
  const expected = '(Not supplied by V2 Stage 5 output)';
  assert.equal(mapV2Stage5ShotToThreeBoxes(makeShot()).box1FirstFrame, expected);
  assert.equal(mapV2Stage5ShotToThreeBoxes(makeShot({ first_frame_state: '' })).box1FirstFrame, expected);
  assert.equal(mapV2Stage5ShotToThreeBoxes(makeShot({ first_frame_state: '   ' })).box1FirstFrame, expected);
});

test('preserves Stage 5 dialogue text exactly without naturalizing or rewriting it', () => {
  const firstLine = 'တံခါးဖွင့်လိုက်ပြီ။';
  const secondLine = 'Wait— အထဲမှာ တစ်ယောက်ယောက်ရှိတယ်။';
  const result = mapV2Stage5ShotToThreeBoxes(makeShot({
    dialogue: [
      { speakerId: 'CHAR01', line: firstLine, tone: 'urgent' },
      { speakerId: 'CHAR01', line: secondLine, tone: 'whispered' },
    ],
  }));
  assert.ok(result.box3CompleteMotionAndCinematic.includes(`Dialogue: ${firstLine}\n${secondLine} | Voice Direction:`));
});

test('marks absent optional fields explicitly instead of inventing generic prompt defaults', () => {
  const result = mapV2Stage5ShotToThreeBoxes(makeShot({
    dialogue: [],
    sound_cues: [],
    scene_end_state: '',
    camera: '',
  }));
  assert.match(result.box1FirstFrame, /Not supplied by V2 Stage 5 output/);
  assert.match(result.box2LastFrame, /Not supplied by V2 Stage 5 output/);
  assert.match(result.box3CompleteMotionAndCinematic, /Dialogue: \(No spoken dialogue\)/);
  assert.match(result.box3CompleteMotionAndCinematic, /Not supplied by V2 Stage 5 output/);
  assert.doesNotMatch(result.box3CompleteMotionAndCinematic, /35mm anamorphic|Minimalist dramatic underscore|Natural dramatic Burmese delivery/);
});

test('maps all shots in a chapter without changing their order', () => {
  const chapter = {
    chapterNumber: 1,
    visual_lock_block: 'Locked visual canon',
    shots: [makeShot(), makeShot({ shotId: 'SH02', action: 'Aye turns back.' })],
    warnings: [],
    normalizationEvents: [],
    retryEvents: [],
  };
  assert.deepEqual(
    mapV2Stage5ChapterToThreeBoxes(chapter).map((item) => item.shotId),
    ['SH01', 'SH02'],
  );
});
