import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStage5SceneInputs } from './stage5ShotPromptEngine';
import type { Stage2Outline } from './stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from './stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint } from './stage4ChapterBlueprintEngine';

const stage2: Stage2Outline = {
  ending_direction: 'The signal is restored.',
  world_rule: ['The signal is visible only at night.'],
  characters: [
    { id: 'CHR_01', name: 'Aye', role: 'Keeper', visual_lock: 'Blue coat', voice_tone: 'Low' },
    { id: 'CHR_02', name: 'Bo', role: 'Neighbor', visual_lock: 'Brown scarf', voice_tone: 'Soft' },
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
