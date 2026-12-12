import { formatShotTransitionSectionText } from './shotTransitionEngine';
import type { SceneRecord, ShotRecord } from './types';

export function formatShotBox1FirstFrame(shot: ShotRecord): string {
  return (shot.first_frame_prompt || '').trim();
}

export function formatShotBox2LastFrame(shot: ShotRecord): string {
  return (shot.last_frame_prompt || '').trim();
}

export function formatShotBox3CompleteCinematic(
  shot: ShotRecord,
  scene?: SceneRecord
): string {
  const dialogueLine = shot.dialogue?.trim() || '(No spoken dialogue)';
  const voiceDir = shot.voice_direction?.trim() || 'Natural dramatic Burmese delivery';
  const cameraLine = [
    `Shot Type: ${shot.shot_type || 'Medium Shot'}`,
    `Angle: ${shot.camera_angle || 'Eye-level'}`,
    `Movement: ${shot.camera_movement || 'Static'}`,
    `Lens: ${shot.lens || '35mm anamorphic'}`,
    `Composition: ${shot.composition || 'Balanced cinematic framing'}`,
    `Duration: ${shot.shot_duration || '5s'}`,
  ].join(' | ');
  const lightingEnvLine = [
    `Lighting: ${shot.lighting || 'Naturalistic dramatic lighting'}`,
    `Color Palette: ${shot.color_palette || 'Rich filmic contrast'}`,
    `Environment: ${shot.environment || scene?.location || 'Consistent story location'}`,
  ].join(' | ');
  const sfxAmbientLine = [
    `Sound Effects: ${shot.sound_effects || 'Subtle naturalistic room foley'}`,
    `Ambient Sound: ${shot.ambient_sound || 'Natural location room tone'}`,
  ].join(' | ');

  return [
    '1. Motion Prompt (Timed Actions)',
    shot.motion_prompt?.trim() || '(No motion timing specified)',
    '',
    '2. Dialogue & Voice Direction',
    `Dialogue: ${dialogueLine} | Voice Direction: ${voiceDir}`,
    '',
    '3. Camera & Cinematography',
    cameraLine,
    '',
    '4. Lighting & Environment',
    lightingEnvLine,
    '',
    '5. Sound Effects & Ambient Sound',
    sfxAmbientLine,
    '',
    '6. Background Music',
    shot.background_music?.trim() || 'Minimalist dramatic underscore',
    '',
    '7. Shot Transition & Continuity',
    formatShotTransitionSectionText(shot.transition_continuity),
    '',
    '8. Negative Prompt',
    shot.negative_prompt?.trim() || 'blurry, distorted anatomy, extra fingers, modern anachronisms, watermark, text overlay',
  ].join('\n');
}

export interface ThreeBoxShotOutput {
  box1FirstFrame: string;
  box2LastFrame: string;
  box3CompleteMotionAndCinematic: string;
}

export function formatShotThreeBoxes(
  shot: ShotRecord,
  scene?: SceneRecord
): ThreeBoxShotOutput {
  return {
    box1FirstFrame: formatShotBox1FirstFrame(shot),
    box2LastFrame: formatShotBox2LastFrame(shot),
    box3CompleteMotionAndCinematic: formatShotBox3CompleteCinematic(shot, scene),
  };
}
