import type { ShotRecord } from '../../core/types';
import type { Stage5ChapterShots, Stage5Shot } from '../../core/stage5ShotPromptEngine';
import { formatV2ShotThreeBoxes } from './v2ProductionInfra';

export interface V2Stage5ThreeBoxPreview {
  shotId: string;
  box1FirstFrame: string;
  box2LastFrame: string;
  box3CompleteMotionAndCinematic: string;
}

const NOT_SUPPLIED = '(Not supplied by V2 Stage 5 output)';

/**
 * Adapts native V2 Stage 5 data to the existing production Three-Box contract.
 * Stage 5 frame states are normalized from explicit sequential canon before
 * adaptation; unresolved gaps remain explicitly marked. Stage 4 dialogue is
 * passed through verbatim; this function never naturalizes or rewrites it.
 */
export function mapV2Stage5ShotToThreeBoxes(shot: Stage5Shot): V2Stage5ThreeBoxPreview {
  const dialogue = shot.dialogue.map((line) => line.line).join('\n');
  const voiceDirection = shot.dialogue
    .map((line) => [line.tone, line.vocal_delivery, line.gesture_expression].filter(Boolean).join(' — '))
    .filter(Boolean)
    .join('\n');

  const compatibleShot: ShotRecord = {
    shot_id: shot.shotId,
    scene_id: '',
    shot_number: 0,
    shot_duration: `${shot.duration_sec}s`,
    shot_type: '',
    camera_angle: '',
    camera_movement: shot.camera,
    lens: '',
    composition: '',
    character_position: '',
    character_action: shot.action,
    facial_expression: '',
    environment: `Location ID: ${shot.locationId}`,
    lighting: '',
    color_palette: '',
    first_frame_prompt: typeof shot.first_frame_state === 'string' && shot.first_frame_state.trim()
      ? shot.first_frame_state
      : '',
    last_frame_prompt: shot.last_frame_state ?? shot.scene_end_state,
    motion_prompt: shot.action,
    dialogue,
    voice_direction: voiceDirection,
    sound_effects: shot.sound_cues.join('; '),
    ambient_sound: '',
    background_music: '',
    negative_prompt: '',
    continuity_notes: '',
    updated_at: '',
  };

  const formatted = formatV2ShotThreeBoxes(compatibleShot);
  let box3 = formatted.box3CompleteMotionAndCinematic;

  // Keep the production formatter's structure while removing its generic
  // fallback prose where V2 Stage 5 did not supply corresponding data.
  for (const fallback of [
    'Natural dramatic Burmese delivery',
    'Medium Shot',
    'Eye-level',
    'Static',
    '35mm anamorphic',
    'Balanced cinematic framing',
    'Naturalistic dramatic lighting',
    'Rich filmic contrast',
    'Subtle naturalistic room foley',
    'Natural location room tone',
    'Minimalist dramatic underscore',
    'blurry, distorted anatomy, extra fingers, modern anachronisms, watermark, text overlay',
  ]) {
    box3 = box3.replaceAll(fallback, NOT_SUPPLIED);
  }

  // The legacy formatter trims dialogue. Restore the exact Stage 5 line bytes
  // in its dialogue slot so approved Stage 4 text is never normalized here.
  const dialogueStart = box3.indexOf('Dialogue: ');
  const voiceSeparator = box3.indexOf(' | Voice Direction:', dialogueStart);
  if (dialogueStart >= 0 && voiceSeparator >= 0) {
    const exactDialogue = dialogue.length ? dialogue : '(No spoken dialogue)';
    box3 = `${box3.slice(0, dialogueStart)}Dialogue: ${exactDialogue}${box3.slice(voiceSeparator)}`;
  }

  return {
    shotId: shot.shotId,
    box1FirstFrame: formatted.box1FirstFrame || NOT_SUPPLIED,
    box2LastFrame: formatted.box2LastFrame || NOT_SUPPLIED,
    box3CompleteMotionAndCinematic: box3,
  };
}

export function mapV2Stage5ChapterToThreeBoxes(
  chapter: Stage5ChapterShots,
): V2Stage5ThreeBoxPreview[] {
  return chapter.shots.map(mapV2Stage5ShotToThreeBoxes);
}
