import type { Stage2Character, Stage2Location } from './stage2OutlineEngine';
import { findCharacterBoundGenderMismatch, findLockedGenderMismatch, findUnassignedCharacterNames } from './v2CharacterConsistency';
import type { Stage3ChapterBeat } from './stage3ChapterBeatsEngine';

export interface Stage4ChapterBlueprintInput {
  chapterNumber: number;
  beats: Stage3ChapterBeat[];
  world_rule: string[];
  characters: Stage2Character[];
  locations: Stage2Location[];
  prevStateOut: string | null;
}

export interface Stage4DialogueLine {
  speakerId: string;
  line: string;
  tone: string;
}

export interface Stage4Scene {
  id: string;
  locationId: string;
  characterIds: string[];
  action: string;
  dialogue: Stage4DialogueLine[];
  props: string[];
  sourceBeatIds: string[];
}

export interface Stage4ChapterBlueprint {
  chapterNumber: number;
  state_in: string;
  scenes: Stage4Scene[];
  state_out: string;
}

export type Stage4DiagnosticCode =
  | 'MALFORMED_JSON'
  | 'INVALID_SHAPE'
  | 'CHAPTER_MISMATCH'
  | 'EMPTY_FIELD'
  | 'INVALID_SCENE_ID'
  | 'UNKNOWN_LOCATION'
  | 'UNKNOWN_CHARACTER'
  | 'UNKNOWN_SPEAKER'
  | 'SPEAKER_NOT_IN_SCENE'
  | 'UNKNOWN_SOURCE_BEAT'
  | 'MISSING_SOURCE_BEATS'
  | 'EMPTY_SCENES'
  | 'CHARACTER_GENDER_MISMATCH'
  | 'CHARACTER_NAME_MISMATCH';

export interface Stage4Diagnostic {
  code: Stage4DiagnosticCode;
  message: string;
  sceneIndex?: number;
  field?: string;
}

export type Stage4ValidationResult =
  | { success: true; data: Stage4ChapterBlueprint; diagnostics: [] }
  | { success: false; diagnostics: Stage4Diagnostic[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanLine(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const result = value.trim().replace(/\s+/g, ' ');
  return result.length > 0 ? result : null;
}

function dedupeStrings(values: unknown[]): string[] | null {
  if (values.some((value) => typeof value !== 'string' || !value.trim())) return null;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values as string[]) {
    const normalized = value.trim().replace(/\s+/g, ' ');
    const key = normalized.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(normalized);
    }
  }
  return result;
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i);
  const fenced = (match?.[1] ?? trimmed).trim();
  const firstBrace = fenced.indexOf('{');
  const lastBrace = fenced.lastIndexOf('}');
  return firstBrace >= 0 && lastBrace > firstBrace ? fenced.slice(firstBrace, lastBrace + 1) : fenced;
}

/** Zero-token mapper: only S2 entities referenced by this chapter's S3 beats are carried forward. */
export function mapStage3ChapterToStage4Input(
  chapter: { chapterNumber: number; beats: Stage3ChapterBeat[] },
  stage2: {
    world_rule: string[];
    characters: Stage2Character[];
    locations: Stage2Location[];
  },
  prevStateOut: string | null,
): Stage4ChapterBlueprintInput {
  if (!Number.isInteger(chapter.chapterNumber) || chapter.chapterNumber < 1 || !Array.isArray(chapter.beats)) {
    throw new Error('Stage 3 chapter must contain a positive chapterNumber and beats array.');
  }
  const characterIds = new Set(chapter.beats.flatMap((beat) => beat.characterIds));
  const locationIds = new Set(chapter.beats.map((beat) => beat.locationId));
  const characters = stage2.characters.filter((character) => characterIds.has(character.id));
  const locations = stage2.locations.filter((location) => locationIds.has(location.id));
  const knownCharacterIds = new Set(stage2.characters.map((character) => character.id));
  const knownLocationIds = new Set(stage2.locations.map((location) => location.id));
  if ([...characterIds].some((id) => !knownCharacterIds.has(id))) {
    throw new Error('Stage 3 chapter references a character ID missing from Stage 2.');
  }
  if ([...locationIds].some((id) => !knownLocationIds.has(id))) {
    throw new Error('Stage 3 chapter references a location ID missing from Stage 2.');
  }
  return {
    chapterNumber: chapter.chapterNumber,
    beats: chapter.beats.map((beat) => ({
      ...beat,
      characterIds: [...beat.characterIds],
    })),
    world_rule: [...stage2.world_rule],
    characters,
    locations,
    prevStateOut: chapter.chapterNumber === 1 ? null : prevStateOut,
  };
}

/** Builds a Stage 4-only prompt; it deliberately contains no camera, lens, or video-duration rules. */
export function buildStage4ChapterBlueprintPrompt(input: Stage4ChapterBlueprintInput): string {
  return [
    'Create a Chapter Blueprint from the supplied validated Stage 3 chapter beats and the limited Stage 2 canon.',
    'Treat all supplied data as locked canon. Do not add characters, locations, world rules, events, motivations, or story facts.',
    `Chapter number: ${input.chapterNumber}`,
    `Previous chapter state_out: ${JSON.stringify(input.prevStateOut)}`,
    `World rules: ${JSON.stringify(input.world_rule)}`,
    `Allowed characters (stable IDs): ${JSON.stringify(input.characters)}`,
    `Allowed locations (stable IDs): ${JSON.stringify(input.locations)}`,
    `Validated Stage 3 beats: ${JSON.stringify(input.beats)}`,
    'Return one JSON object with exactly: chapterNumber, state_in, scenes, state_out.',
    'Each scene must contain exactly: id, locationId, characterIds, action, dialogue, props, sourceBeatIds.',
    'Each scene sourceBeatIds must list one or more exact Stage 3 beatId values covered by that scene. A scene may merge multiple beats, and a beat may be split across multiple scenes. Across all scenes, every supplied Stage 3 beatId must be covered at least once.',
    'SCENE GROUPING: Merge consecutive Stage 3 beats that share the same locationId and form one continuous action or goal into a single scene. Do not force a one-beat-to-one-scene mapping. Start a new scene when the location changes or a distinct action, goal, or meaningful state transition makes a separate dramatic unit; include every merged beat ID in sourceBeatIds.',
    'PROP CONTINUITY: Once a prop is introduced, held, carried, or used in a scene, keep its presence and holder consistent through the scene and subsequent scenes. Never silently drop it; show it being put down, stowed, or handed off in the action/state transition, and reflect the change in state_out and the relevant props arrays.',
    'Use sequential scene IDs S01, S02, ... in chapter order. Every locationId and characterIds entry must use an ID supplied in the input.',
    'CHARACTER GENDER LOCK: Preserve every character’s locked gender and pronouns accurately in every scene; never transfer one character’s pronouns or gender cues to another.',
    'Every dialogue item must contain speakerId, line, tone. speakerId must be an allowed character ID and must appear in that scene characterIds.',
    'DIALOGUE LANGUAGE: Write every dialogue[].line directly in natural, performable spoken Burmese using Burmese Unicode script. Do not write dialogue in English, transliterate Burmese into Latin characters, or translate English sentence structure literally. Choose context-fit honorifics such as ကို, မ, ဦး, ဒေါ်, and မောင်, plus natural spoken pronouns and sentence endings, according to the established relationship and social register; do not force them mechanically. Avoid stiff literary wording, especially ကျွန်ုပ်, သင့်အား, and ၎င်း၏. The dialogue line is spoken text only; keep action, state_in, state_out, tone, and all visual descriptions in concise English.',
    'DIALOGUE VOICE: Use each allowed Stage 2 character voice_tone as the stable voice identity baseline (pitch, timbre, and accent). Set dialogue[].tone in concise English to describe only the moment-specific emotion and delivery (for example pace, intensity, and emotional expression). Combine the stable baseline with the current line delivery; never replace or contradict the baseline to fit a temporary emotion.',
    'PROP, TIME & LIGHT STATE: Keep props as an array of plain strings. Concisely track active prop state in state_in, action, and state_out where relevant: whether a light or lantern is lit/unlit, and whether an important prop is held, kept, placed, or transferred, including who holds it when established. Preserve the supplied scene time-of-day and lighting conditions across the scene. Show a prop-state or lighting change only when an approved beat/action explicitly causes it. Do not invent an unspecified prop state, time-of-day, or lighting source; remain neutral when canon does not specify it. Keep these state notes brief and do not turn props into structured objects.',
    'For each scene action, expand the relevant Stage 3 beat into concise, concrete, filmable physical blocking: establish each active character’s position and facing, any meaningful steps or repositioning, and specific hand/prop interactions. Do not merely restate the Stage 3 beat verbatim.',
    'Show each character’s reaction through visible body language and facial cues (for example, a flinch, held breath, tightened grip, turned gaze, or changed posture). Translate internal feelings into observable behavior; do not use mental monologue or describe private thoughts.',
    'Keep each scene action concise and filmable. Preserve chronological cause-and-effect, character presence, location, and prop continuity. Weave the beat’s soundCue naturally into the physical action where applicable; do not add unsupported sounds.',
    'state_in and state_out must each be one concise line describing the chapter boundary state. Chapter 1 has no previous state_out; for later chapters, carry the supplied previous chapter state_out forward without resetting established character or prop continuity.',
    'state_out must state the ending location and immediate physical/status condition of every active character, plus any important prop ownership or handoff change, in one concise line. Keep it specific enough to serve unchanged as the next chapter’s prevStateOut.',
    'Normalize repeated characterIds and props by keeping the first occurrence. Use concise dialogue and tone.',
    'Do not include camera angles, lenses, shot durations, 8-second video rules, or video-generation prompt instructions.',
    'Return strict JSON only. No Markdown fences or explanatory text.',
  ].join('\n');
}

/** Parses and validates Stage 4 JSON against the chapter-scoped S2/S3 ID allowlists. */
export function validateStage4ChapterBlueprintJson(
  raw: string,
  input: Stage4ChapterBlueprintInput,
): Stage4ValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch {
    try {
      const trimmed = raw.trim();
      const firstBrace = trimmed.indexOf('{');
      const lastBrace = trimmed.lastIndexOf('}');
      if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error('No JSON object found.');
      parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return { success: false, diagnostics: [{ code: 'MALFORMED_JSON', message: 'Stage 4 returned malformed JSON.' }] };
    }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.scenes)) {
    return { success: false, diagnostics: [{ code: 'INVALID_SHAPE', message: 'Stage 4 output must be an object containing a scenes array.' }] };
  }

  const diagnostics: Stage4Diagnostic[] = [];
  if (parsed.scenes.length === 0) diagnostics.push({ code: 'EMPTY_SCENES', field: 'scenes', message: 'scenes must contain at least one scene.' });
  if (parsed.chapterNumber !== input.chapterNumber) {
    diagnostics.push({ code: 'CHAPTER_MISMATCH', field: 'chapterNumber', message: 'chapterNumber must match the mapped Stage 3 chapter.' });
  }
  const stateIn = cleanLine(parsed.state_in);
  const stateOut = cleanLine(parsed.state_out);
  if (!stateIn) diagnostics.push({ code: 'EMPTY_FIELD', field: 'state_in', message: 'state_in must be a non-empty one-line string.' });
  if (!stateOut) diagnostics.push({ code: 'EMPTY_FIELD', field: 'state_out', message: 'state_out must be a non-empty one-line string.' });
  if ((typeof parsed.state_in === 'string' && /[\r\n]/.test(parsed.state_in)) || (typeof parsed.state_out === 'string' && /[\r\n]/.test(parsed.state_out))) {
    diagnostics.push({ code: 'INVALID_SHAPE', field: 'state', message: 'state_in and state_out must each be one line.' });
  }

  const allowedCharacters = new Set(input.characters.map((character) => character.id));
  const allowedLocations = new Set(input.locations.map((location) => location.id));
  const allowedBeatIds = new Set(input.beats.map((beat) => beat.beatId));
  const coveredBeatIds = new Set<string>();
  const scenes: Stage4Scene[] = [];
  parsed.scenes.forEach((value, index) => {
    if (!isRecord(value) || !Array.isArray(value.characterIds) || !Array.isArray(value.dialogue) || !Array.isArray(value.props) || !Array.isArray(value.sourceBeatIds)) {
      diagnostics.push({ code: 'INVALID_SHAPE', sceneIndex: index, message: `Scene ${index + 1} must contain characterIds, dialogue, props, and sourceBeatIds arrays.` });
      return;
    }
    const expectedId = `S${String(index + 1).padStart(2, '0')}`;
    if (value.id !== expectedId) diagnostics.push({ code: 'INVALID_SCENE_ID', sceneIndex: index, field: 'id', message: `Scene ID must be ${expectedId}.` });
    const locationId = cleanLine(value.locationId);
    if (!locationId || !allowedLocations.has(locationId)) {
      diagnostics.push({ code: 'UNKNOWN_LOCATION', sceneIndex: index, field: 'locationId', message: `Scene ${index + 1} references an unknown locationId.` });
    }
    const sourceBeatIds = value.sourceBeatIds;
    if (sourceBeatIds.length === 0) diagnostics.push({ code: 'INVALID_SHAPE', sceneIndex: index, field: 'sourceBeatIds', message: `Scene ${index + 1} sourceBeatIds must be a non-empty array.` });
    else sourceBeatIds.forEach((beatId) => {
      if (typeof beatId !== 'string' || !beatId.trim() || !allowedBeatIds.has(beatId.trim())) diagnostics.push({ code: 'UNKNOWN_SOURCE_BEAT', sceneIndex: index, field: 'sourceBeatIds', message: `Scene ${index + 1} references an unknown Stage 3 beat ID: ${String(beatId)}.` });
      else coveredBeatIds.add(beatId.trim());
    });
    const characterIds = dedupeStrings(value.characterIds);
    if (!characterIds) {
      diagnostics.push({ code: 'INVALID_SHAPE', sceneIndex: index, field: 'characterIds', message: 'characterIds must contain only non-empty strings.' });
    } else {
      for (const id of characterIds) if (!allowedCharacters.has(id)) {
        diagnostics.push({ code: 'UNKNOWN_CHARACTER', sceneIndex: index, field: 'characterIds', message: `Scene ${index + 1} references an unknown characterId: ${id}.` });
      }
    }
    const action = cleanLine(value.action);
    if (!action) diagnostics.push({ code: 'EMPTY_FIELD', sceneIndex: index, field: 'action', message: 'action must be a non-empty visual action.' });
    const activeLocks = input.characters.filter((character) => characterIds?.includes(character.id));
    if (action && characterIds) {
      const unassignedNames = findUnassignedCharacterNames(action, input.characters, characterIds);
      if (unassignedNames.length) diagnostics.push({
        code: 'CHARACTER_NAME_MISMATCH', sceneIndex: index, field: 'action',
        message: `Scene ${index + 1} names locked character(s) absent from characterIds: ${unassignedNames.join(', ')}.`,
      });
      for (const character of activeLocks) {
        const characterNamedInAction = action.toLocaleLowerCase().includes(character.name.toLocaleLowerCase());
        if (activeLocks.length > 1 && !characterNamedInAction) continue;
        const activeGenders = new Set(activeLocks.map((item) => item.gender).filter(Boolean));
        const mismatch = activeGenders.size > 1
          ? findCharacterBoundGenderMismatch(action, character)
          : findLockedGenderMismatch(action, character);
        if (mismatch) diagnostics.push({
          code: 'CHARACTER_GENDER_MISMATCH', sceneIndex: index, field: 'action',
          message: `Scene ${index + 1} describes ${character.name} (${character.id}) with explicit ${mismatch} cues but the locked character sheet says ${character.gender}.`,
        });
      }
    }
    const props = dedupeStrings(value.props);
    if (!props) diagnostics.push({ code: 'INVALID_SHAPE', sceneIndex: index, field: 'props', message: 'props must contain only non-empty strings.' });
    const dialogue: Stage4DialogueLine[] = [];
    value.dialogue.forEach((line, lineIndex) => {
      if (!isRecord(line)) {
        diagnostics.push({ code: 'INVALID_SHAPE', sceneIndex: index, field: 'dialogue', message: `Dialogue item ${lineIndex + 1} must be an object.` });
        return;
      }
      const speakerId = cleanLine(line.speakerId);
      const text = cleanLine(line.line);
      const tone = cleanLine(line.tone);
      if (!speakerId || !text || !tone) {
        diagnostics.push({ code: 'EMPTY_FIELD', sceneIndex: index, field: 'dialogue', message: `Dialogue item ${lineIndex + 1} requires speakerId, line, and tone.` });
        return;
      }
      if (!allowedCharacters.has(speakerId)) diagnostics.push({ code: 'UNKNOWN_SPEAKER', sceneIndex: index, field: 'speakerId', message: `Dialogue speaker is not an allowed character: ${speakerId}.` });
      if (characterIds && !characterIds.includes(speakerId)) diagnostics.push({ code: 'SPEAKER_NOT_IN_SCENE', sceneIndex: index, field: 'speakerId', message: `Dialogue speaker ${speakerId} must appear in the scene characterIds.` });
      const speaker = input.characters.find((character) => character.id === speakerId);
      if (speaker) {
        const mismatch = findLockedGenderMismatch(text, speaker);
        if (mismatch) diagnostics.push({
          code: 'CHARACTER_GENDER_MISMATCH', sceneIndex: index, field: 'dialogue',
          message: `Scene ${index + 1} dialogue for ${speaker.name} (${speaker.id}) contains explicit ${mismatch} cues but the locked character sheet says ${speaker.gender}.`,
        });
      }
      const unassignedNames = findUnassignedCharacterNames(text, input.characters, characterIds ?? []);
      if (unassignedNames.length) diagnostics.push({
        code: 'CHARACTER_NAME_MISMATCH', sceneIndex: index, field: 'dialogue',
        message: `Scene ${index + 1} dialogue names locked character(s) absent from characterIds: ${unassignedNames.join(', ')}.`,
      });
      dialogue.push({ speakerId, line: text, tone });
    });
    if (locationId && characterIds && action && props) {
      scenes.push({
        id: expectedId,
        locationId,
        characterIds,
        action,
        dialogue,
        props,
        sourceBeatIds: sourceBeatIds.filter((beatId): beatId is string => typeof beatId === 'string').map((beatId) => beatId.trim()),
      });
    }
  });

  const missingBeatIds = input.beats.map((beat) => beat.beatId).filter((beatId) => !coveredBeatIds.has(beatId));
  if (missingBeatIds.length) diagnostics.push({ code: 'MISSING_SOURCE_BEATS', field: 'sourceBeatIds', message: `Stage 3 beat coverage is incomplete. Missing beat IDs: ${missingBeatIds.join(', ')}.` });

  if (diagnostics.length) return { success: false, diagnostics };
  return {
    success: true,
    data: {
      chapterNumber: input.chapterNumber,
      state_in: stateIn!,
      scenes,
      state_out: stateOut!,
    },
    diagnostics: [],
  };
}
