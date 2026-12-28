import type { Stage2Outline } from './stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from './stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint, Stage4DialogueLine } from './stage4ChapterBlueprintEngine';
import { findCharacterBoundGenderMismatch, findLockedGenderMismatch, findUnassignedCharacterNames } from './v2CharacterConsistency';

export interface Stage5ShotDialogueLine extends Stage4DialogueLine {
  vocal_delivery?: string;
  gesture_expression?: string;
}

export interface Stage5VoiceDirection {
  speakerId: string;
  voice_tone: string;
  dialogue_tone: string;
}

export interface Stage5SceneInput {
  sceneId: string;
  locationId: string;
  characterIds: string[];
  action: string;
  dialogue: Stage4DialogueLine[];
  props: string[];
  sourceBeatIds: string[];
  sound_cues: string[];
  visual_lock_block: string;
  visual_style: string;
  world_rule: string[];
  voice_directions: Stage5VoiceDirection[];
  allowedLocationIds: string[];
  allowedCharacterIds: string[];
  characterLocks?: Array<{ id: string; name: string; gender?: 'female' | 'male' | 'nonbinary' }>;
}

export interface Stage5SceneInputs {
  chapterNumber: number;
  state_in: string;
  state_out: string;
  visual_lock_block: string;
  scenes: Stage5SceneInput[];
  warnings: string[];
}

export interface Stage5ShotPromptInput {
  scene: Stage5SceneInput;
  previousSceneEndState: string;
  firstShotNumber?: number;
}

export interface Stage5Shot {
  shotId: string;
  locationId: string;
  characterIds: string[];
  action: string;
  camera: string;
  dialogue: Stage5ShotDialogueLine[];
  sound_cues: string[];
  duration_sec: number;
  scene_end_state: string;
  first_frame_state?: string;
  last_frame_state?: string;
}

export interface Stage5IdNormalizationEvent {
  sceneId: string;
  shotId: string;
  field: string;
  before: string;
  after: string;
}

export interface Stage5RetryEvent {
  sceneId: string;
  attempt: number;
  reason: string;
}

export interface Stage5SceneValidationSuccess {
  success: true;
  shots: Stage5Shot[];
  warnings: string[];
  normalizationEvents: Stage5IdNormalizationEvent[];
}

export interface Stage5SceneValidationFailure {
  success: false;
  error: 'INVALID_JSON' | 'INVALID_SHAPE' | 'EMPTY_SHOTS' | 'UNKNOWN_LOCATION' | 'UNKNOWN_CHARACTER' | 'INVALID_SPEAKER' | 'DROPPED_DIALOGUE' | 'CHARACTER_GENDER_MISMATCH' | 'CHARACTER_NAME_MISMATCH';
  message: string;
  retryable: boolean;
  warnings: string[];
  cause?: unknown;
  normalizationEvents?: Stage5IdNormalizationEvent[];
}

export type Stage5SceneValidationResult = Stage5SceneValidationSuccess | Stage5SceneValidationFailure;

export interface Stage5ChapterShots {
  chapterNumber: number;
  visual_lock_block: string;
  shots: Stage5Shot[];
  warnings: string[];
  normalizationEvents: Stage5IdNormalizationEvent[];
  retryEvents: Stage5RetryEvent[];
}

export interface Stage5SceneCheckpointContext {
  scene: Stage5SceneInput;
  sceneIndex: number;
  previousSceneEndState: string;
  firstShotNumber: number;
}

export interface Stage5SceneCheckpointSnapshot {
  sceneId: string;
  sceneIndex: number;
  shots: Stage5Shot[];
  visualLockBlock: string;
  warnings: string[];
  normalizationEvents: Stage5IdNormalizationEvent[];
  retryEvents: Stage5RetryEvent[];
  sceneEndState: string;
}

export interface Stage5SceneCheckpointOptions {
  signal?: AbortSignal;
  loadSceneCheckpoint?: (context: Stage5SceneCheckpointContext) => Promise<Stage5SceneCheckpointSnapshot | null>;
  onSceneComplete?: (
    context: Stage5SceneCheckpointContext,
    checkpoint: Stage5SceneCheckpointSnapshot,
  ) => Promise<void>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function cleanString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  return cleaned.length ? cleaned : null;
}

function normalizeDialogueText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function uniqueStrings(values: string[]): string[] {
  const seen = new Set<string>();
  return values.filter((value) => {
    const key = value.trim().toLocaleLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildVisualLockBlock(
  characters: Stage2Outline['characters'],
  location: Stage2Outline['locations'][number],
  props: string[],
): string {
  const matchedCharacters = characters.map((character) =>
    `- Character ${character.id} — ${character.name} (${character.role}): ${character.visual_lock}`,
  );
  return [
    'REFERENCE VISUAL LOCK',
    `Location ${location.id} — ${location.name}: ${location.visual_lock}`,
    'Characters:',
    ...(matchedCharacters.length ? matchedCharacters : ['- No visible characters.']),
    `Props: ${props.length ? props.join('; ') : 'None specified.'}`,
  ].join('\n');
}

/** Zero-token Stage 2/3/4 join. No provider or model call is made. */
export function buildStage5SceneInputs(
  stage2: Stage2Outline,
  stage3: Stage3ChapterBeatsResult,
  stage4: Stage4ChapterBlueprint,
): Stage5SceneInputs {
  if (stage3.chapterNumber !== stage4.chapterNumber) {
    throw new Error('Stage 3 and Stage 4 chapterNumber values must match.');
  }

  const characterById = new Map(stage2.characters.map((character) => [character.id, character]));
  const locationById = new Map(stage2.locations.map((location) => [location.id, location]));
  const beatById = new Map(stage3.beats.map((beat) => [beat.beatId, beat]));
  const allCharacterIds = stage2.characters.map((character) => character.id);
  const allLocationIds = stage2.locations.map((location) => location.id);
  const warnings: string[] = [];

  const scenes = stage4.scenes.map((scene) => {
    const location = locationById.get(scene.locationId);
    if (!location) throw new Error(`Stage 4 scene ${scene.id} references unknown Stage 2 locationId ${scene.locationId}.`);
    const characters = scene.characterIds.map((id) => {
      const character = characterById.get(id);
      if (!character) throw new Error(`Stage 4 scene ${scene.id} references unknown Stage 2 characterId ${id}.`);
      return character;
    });
    const referencedBeats = scene.sourceBeatIds.map((id) => {
      const beat = beatById.get(id);
      if (!beat) throw new Error(`Stage 4 scene ${scene.id} references unknown Stage 3 beatId ${id}.`);
      return beat;
    });

    for (const beat of referencedBeats) {
      if (beat.locationId !== scene.locationId) {
        warnings.push(`${scene.id}: source beat ${beat.beatId} locationId ${beat.locationId} differs from scene locationId ${scene.locationId}.`);
      }
    }

    const mergedBeatCharacterIds = new Set(referencedBeats.flatMap((beat) => beat.characterIds));
    const sceneCharacterIds = new Set(scene.characterIds);
    const missingCharacterIds = [...mergedBeatCharacterIds].filter((id) => !sceneCharacterIds.has(id));
    const extraCharacterIds = [...sceneCharacterIds].filter((id) => !mergedBeatCharacterIds.has(id));
    if (missingCharacterIds.length || extraCharacterIds.length) {
      const mergedBeatIds = referencedBeats.map((beat) => beat.beatId);
      warnings.push(
        `${scene.id}: merged source beats [${mergedBeatIds.join(', ')}] characterIds union differs from the Stage 4 scene cast. Missing from scene cast: [${missingCharacterIds.join(', ')}]; extra in scene cast: [${extraCharacterIds.join(', ')}].`,
      );
    }

    const sound_cues = uniqueStrings(referencedBeats.map((beat) => beat.soundCue).filter((cue) => typeof cue === 'string' && cue.trim()));
    const voice_directions = scene.dialogue.map((line) => {
      const character = characterById.get(line.speakerId);
      if (!character) throw new Error(`${scene.id}: dialogue speakerId ${line.speakerId} is not a Stage 2 character.`);
      return {
        speakerId: line.speakerId,
        voice_tone: character.voice_tone,
        dialogue_tone: line.tone,
      };
    });

    return {
      sceneId: scene.id,
      locationId: scene.locationId,
      characterIds: [...scene.characterIds],
      action: scene.action,
      dialogue: scene.dialogue.map((line) => ({ ...line })),
      props: [...scene.props],
      sourceBeatIds: [...scene.sourceBeatIds],
      sound_cues,
      visual_lock_block: buildVisualLockBlock(characters, location, scene.props),
      visual_style: stage2.visual_style,
      world_rule: [...stage2.world_rule],
      voice_directions,
      allowedLocationIds: allLocationIds,
      allowedCharacterIds: allCharacterIds,
      characterLocks: characters.map(({ id, name, gender }) => ({ id, name, ...(gender ? { gender } : {}) })),
    } satisfies Stage5SceneInput;
  });

  const visual_lock_block = uniqueStrings(scenes.map((scene) => scene.visual_lock_block)).join('\n\n');
  return {
    chapterNumber: stage4.chapterNumber,
    state_in: stage4.state_in,
    state_out: stage4.state_out,
    visual_lock_block,
    scenes,
    warnings,
  };
}

/** Builds a lean, JSON-only prompt for the next sequential scene call. */
export function buildStage5ShotPrompt(input: Stage5ShotPromptInput): string {
  const { scene } = input;
  const firstShotNumber = input.firstShotNumber ?? 1;
  return [
    'Create cinematic video shots for exactly this one approved Stage 4 scene.',
    'Use only the supplied canon. Do not add characters, props, dialogue, events, or world facts.',
    'CHARACTER GENDER LOCK: Preserve every character’s locked gender and pronouns accurately in every scene; never transfer one character’s pronouns or gender cues to another.',
    scene.visual_lock_block,
    `Visual style: ${scene.visual_style}`,
    `Locked world rules: ${JSON.stringify(scene.world_rule)}`,
    `Previous scene ending state (must be the opening continuity state): ${JSON.stringify(input.previousSceneEndState)}`,
    `Scene action: ${scene.action}`,
    `Scene props: ${JSON.stringify(scene.props)}`,
    `Stage 3 sound cues (keep separate from action): ${JSON.stringify(scene.sound_cues)}`,
    `Dialogue (copy every line character-for-character, including Burmese Unicode): ${JSON.stringify(scene.dialogue)}`,
    `Stable voice identity plus moment delivery: ${JSON.stringify(scene.voice_directions)}`,
    'Return one JSON object only with exactly one top-level key: shots.',
    'Each shot must contain: shotId, locationId, characterIds, action, camera, dialogue, sound_cues, duration_sec, scene_end_state. Optional first_frame_state may describe only the concise, concrete visual state at the exact opening of that shot (visible subjects, pose/position, props, and environment); never include or repeat dialogue, do not infer or invent missing visual facts, and omit the field when the opening frame is not supplied by canon.',
    "Each dialogue item must contain speakerId, line, and tone. All three fields are mandatory. speakerId must be an allowed character ID in the shot's characterIds. line must be a string and tone must be a non-empty string. Optional vocal_delivery and gesture_expression fields may be included only for spoken dialogue entries; keep each cue concise and omit either field when unspecified. Never fabricate dialogue or acting facts. Use dialogue: [] for silent shots, with no acting-cue fields.",
    `Start sequential shot IDs at SH${String(firstShotNumber).padStart(2, '0')} and increment by one without gaps.`,
    'CAMERA: Match movement to tension: calm/setup = steady or slow push-in; tension/dialogue = slight low angle with subtle handheld breathing; action/collapse = wider tracking motion. Avoid repeating the same framing or move back-to-back unless continuity requires it. Do not add lens millimeter specifications or technical clutter.',
    'Keep action visual and physical. Keep sound_cues separate; never bury sound cues inside action.',
    'SHOT GRANULARITY: Do not split one repetitive continuous action (for example, walking across a roof) into multiple near-identical shots. Create a new shot only when a new obstacle, decision, or meaningful visual/physical state change gives the viewer new information; otherwise cover the continuous action in one coherent shot.',
    'SOUND CUES: For each shot, write 1-2 concise, shot-specific SFX or ambient cues that match that shot\'s visible action and environment. Use Stage 3 soundCue text as context, not as text to copy verbatim; do not repeat long beat-level descriptions. Use sound_cues: [] only when the shot is genuinely silent.',
    'PROP CONTINUITY: Do not silently drop a prop that a character is holding or carrying from one shot to the next. Keep the prop and its holder consistent until the shot action visibly shows it being put down, stowed, or handed off; describe that transition in action and scene_end_state.',
    'Preserve the supplied dialogue lines exactly. Do not translate, paraphrase, normalize, or rewrite Burmese dialogue.',
    'Use a natural duration from 4 to 8 seconds per shot. Never exceed 8 seconds and never pad a brief action merely to reach a longer duration.',
    'Every shot must preserve the scene location and use only allowed character IDs. A dialogue speaker must appear in that shot characterIds. Every on-screen locked character MUST have their exact characterId in characterIds; off-screen and possessive references are not on-screen cast.',
    'scene_end_state must describe the concrete physical state at the end of the shot and provide continuity for the next scene call.',
    'Return valid JSON only. No Markdown fences or explanatory text.',
  ].join('\n');
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`$/i);
  return (match?.[1] ?? trimmed).trim();
}

function extractJsonObject(text: string): unknown {
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace < firstBrace) {
    throw new SyntaxError('No JSON object found in response.');
  }
  return JSON.parse(text.slice(firstBrace, lastBrace + 1));
}

function failure(
  error: Stage5SceneValidationFailure['error'],
  message: string,
  retryable = false,
  warnings: string[] = [],
  cause?: unknown,
): Stage5SceneValidationFailure {
  return { success: false, error, message, retryable, warnings, ...(cause === undefined ? {} : { cause }) };
}

function hasOnScreenCharacterMention(action: string, name: string): boolean {
  const normalizedAction = action.toLocaleLowerCase();
  const normalizedName = name.trim().toLocaleLowerCase();
  if (!normalizedName) return false;
  const isNameCharacter = (value: string): boolean => /[\p{L}\p{N}]/u.test(value);
  let offset = 0;
  while (offset < normalizedAction.length) {
    const index = normalizedAction.indexOf(normalizedName, offset);
    if (index < 0) return false;
    const beforeCharacter = Array.from(normalizedAction.slice(0, index)).at(-1) ?? '';
    const afterCharacter = Array.from(normalizedAction.slice(index + normalizedName.length))[0] ?? '';
    if (!isNameCharacter(beforeCharacter) && !isNameCharacter(afterCharacter)) {
      const before = normalizedAction.slice(Math.max(0, index - 64), index).trimEnd();
      const after = normalizedAction.slice(index + normalizedName.length).trimStart();
      if (after.startsWith("'s") || after.startsWith('’s') || after.startsWith('၏')) {
        offset = index + normalizedName.length;
        continue;
      }
      const sourcePhrases = ['from', 'photo of', 'picture of', 'image of', 'portrait of', 'photograph of', 'snapshot of', 'recording of'];
      if (sourcePhrases.some((phrase) => before.endsWith(phrase))) {
        offset = index + normalizedName.length;
        continue;
      }
      const offScreenPhrases = ['off-screen', 'off screen', 'is off-screen', 'is off screen', 'was off-screen', 'was off screen'];
      if (offScreenPhrases.some((phrase) => after.startsWith(phrase))) {
        offset = index + normalizedName.length;
        continue;
      }
      return true;
    }
    offset = index + normalizedName.length;
  }
  return false;
}

/** Normalize formatting-only ID drift when one locked character has the numeric index. */
function normalizeLockedCharacterId(value: string, characterLocks: NonNullable<Stage5SceneInput['characterLocks']>): string {
  const match = value.match(/^CH(A)?R_0*(\d+)$/i);
  if (!match) return value;
  const numericIndex = Number(match[2]);
  if (!Number.isSafeInteger(numericIndex)) return value;
  const matchingIds = [...new Set(characterLocks
    .filter((character) => {
      const lockedMatch = character.id.match(/^CH(A)?R_0*(\d+)$/i);
      return lockedMatch !== null && Number(lockedMatch[2]) === numericIndex;
    })
    .map((character) => character.id))];
  return matchingIds.length === 1 ? matchingIds[0] : value;
}

/** Normalize characterIds and dialogue speaker IDs before strict allow-list validation. */
function normalizeLockedCharacterIds(
  candidate: Record<string, unknown>,
  characterLocks: NonNullable<Stage5SceneInput['characterLocks']>,
  sceneId: string,
  shotIndex: number,
  events: Stage5IdNormalizationEvent[],
): void {
  const shotId = typeof candidate.shotId === 'string' ? candidate.shotId : `shot-${shotIndex + 1}`;
  if (Array.isArray(candidate.characterIds)) {
    const normalizedIds = candidate.characterIds.map((id, index) => {
      if (typeof id !== 'string') return id;
      const after = normalizeLockedCharacterId(id, characterLocks);
      if (after !== id) events.push({ sceneId, shotId, field: `characterIds[${index}]`, before: id, after });
      return after;
    });
    const seen = new Set<unknown>();
    candidate.characterIds = normalizedIds.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
  }
  if (Array.isArray(candidate.dialogue)) {
    for (const line of candidate.dialogue) {
      if (isRecord(line) && typeof line.speakerId === 'string') {
        const before = line.speakerId;
        const after = normalizeLockedCharacterId(before, characterLocks);
        if (after !== before) events.push({ sceneId, shotId, field: 'dialogue.speakerId', before, after });
        line.speakerId = after;
      }
    }
  }
}

/** Add only exact, scene-locked IDs for explicit on-screen action mentions. */
function syncOnScreenCharacterIds(candidate: Record<string, unknown>, characterLocks: NonNullable<Stage5SceneInput['characterLocks']>): void {
  if (typeof candidate.action !== 'string' || !Array.isArray(candidate.characterIds)) return;
  const ids = new Set(candidate.characterIds.filter((id): id is string => typeof id === 'string'));
  for (const character of characterLocks) {
    if (!ids.has(character.id) && hasOnScreenCharacterMention(candidate.action, character.name)) {
      candidate.characterIds.push(character.id);
      ids.add(character.id);
    }
  }
}

function formatMissingCharacterPairs(names: string[], characterLocks: NonNullable<Stage5SceneInput['characterLocks']>): string {
  return names.map((name) => {
    const character = characterLocks.find((item) => item.name === name);
    return character ? `${name} -> ${character.id}` : name;
  }).join(', ');
}

/** Validates and projects a provider response; non-critical duration/ID/extra-key issues are repaired. */
export function validateStage5SceneJson(
  raw: string,
  input: Stage5ShotPromptInput,
): Stage5SceneValidationResult {
  let parsed: unknown;
  const jsonText = stripCodeFence(raw);
  try {
    parsed = JSON.parse(jsonText);
  } catch (originalParseError) {
    try {
      parsed = extractJsonObject(jsonText);
    } catch {
      return failure('INVALID_JSON', 'Stage 5 returned malformed JSON.', true, [], originalParseError);
    }
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.shots)) {
    return failure('INVALID_SHAPE', 'Stage 5 output must be an object containing a shots array.', true);
  }
  if (parsed.shots.length === 0) {
    return failure('EMPTY_SHOTS', 'Stage 5 must return at least one shot.', false);
  }

  const normalizationEvents: Stage5IdNormalizationEvent[] = [];
  for (let index = 0; index < parsed.shots.length; index += 1) {
    const candidate = parsed.shots[index];
    if (isRecord(candidate)) {
      normalizeLockedCharacterIds(candidate, input.scene.characterLocks ?? [], input.scene.sceneId, index, normalizationEvents);
      syncOnScreenCharacterIds(candidate, input.scene.characterLocks ?? []);
    }
  }

  const warnings: string[] = [];
  const reject = (
    error: Stage5SceneValidationFailure['error'],
    message: string,
    retryable = false,
    cause?: unknown,
  ) => ({ ...failure(error, message, retryable, warnings, cause), normalizationEvents });
  const shots: Stage5Shot[] = [];
  const expectedDialogue = input.scene.dialogue;
  const receivedDialogue: Stage5ShotDialogueLine[] = [];
  const allowedCharacters = new Set(input.scene.allowedCharacterIds);
  const allowedLocations = new Set(input.scene.allowedLocationIds);
  const firstShotNumber = input.firstShotNumber ?? 1;

  for (let index = 0; index < parsed.shots.length; index += 1) {
    const candidate = parsed.shots[index];
    if (!isRecord(candidate) || !Array.isArray(candidate.characterIds) || !Array.isArray(candidate.dialogue)) {
      return reject('INVALID_SHAPE', `Shot ${index + 1} must contain characterIds and dialogue arrays.`, true, warnings);
    }
    const locationId = cleanString(candidate.locationId);
    if (!locationId || !allowedLocations.has(locationId)) {
      return reject('UNKNOWN_LOCATION', `Shot ${index + 1} references unknown locationId ${String(candidate.locationId)}.`, false, warnings);
    }
    const characterIds: string[] = [];
    for (const rawId of candidate.characterIds) {
      const id = cleanString(rawId);
      if (!id || !allowedCharacters.has(id)) {
        return reject('UNKNOWN_CHARACTER', `Shot ${index + 1} references unknown characterId ${String(rawId)}.`, false, warnings);
      }
      if (!characterIds.includes(id)) characterIds.push(id);
    }

    const unassignedNames = findUnassignedCharacterNames(
      typeof candidate.action === 'string' ? candidate.action : '',
      input.scene.characterLocks ?? [],
      characterIds,
    );
    if (unassignedNames.length) return reject(
      'CHARACTER_NAME_MISMATCH',
      `Shot ${index + 1} names locked character(s) absent from characterIds: ${formatMissingCharacterPairs(unassignedNames, input.scene.characterLocks ?? [])}.`,
      false,
      warnings,
    );
    const activeLocks = (input.scene.characterLocks ?? []).filter((item) => characterIds.includes(item.id));
    const activeGenders = new Set(activeLocks.map((item) => item.gender).filter(Boolean));
    for (const character of activeLocks) {
      const actionText = typeof candidate.action === 'string' ? candidate.action : '';
      const mismatch = activeGenders.size > 1
        ? findCharacterBoundGenderMismatch(actionText, character)
        : findLockedGenderMismatch(actionText, character);
      if (mismatch) return reject(
        'CHARACTER_GENDER_MISMATCH',
        `Shot ${index + 1} describes ${character.name} (${character.id}) with explicit ${mismatch} cues but the locked character sheet says ${character.gender}.`,
        false,
        warnings,
      );
    }
    const dialogue: Stage5ShotDialogueLine[] = [];
    for (const rawLine of candidate.dialogue) {
      if (!isRecord(rawLine)) return reject('INVALID_SHAPE', `Shot ${index + 1} contains a malformed dialogue item.`, true, warnings);
      const speakerId = cleanString(rawLine.speakerId);
      const line = typeof rawLine.line === 'string' ? rawLine.line : null;
      const tone = cleanString(rawLine.tone);
      if (!speakerId || !allowedCharacters.has(speakerId) || !characterIds.includes(speakerId)) {
        return reject('INVALID_SPEAKER', `Shot ${index + 1} dialogue speaker must be an allowed character in that shot.`, false, warnings);
      }
      if (line === null || !tone) return reject('INVALID_SHAPE', `Shot ${index + 1} contains incomplete dialogue fields.`, true, warnings);
      const optionalCueFields = ['vocal_delivery', 'gesture_expression'] as const;
      for (const field of optionalCueFields) {
        if (field in rawLine && (typeof rawLine[field] !== 'string' || !rawLine[field].trim())) {
          return reject('INVALID_SHAPE', `Shot ${index + 1} dialogue ${field} must be a non-empty string when provided.`, true, warnings);
        }
      }
      const speaker = (input.scene.characterLocks ?? []).find((character) => character.id === speakerId);
      if (speaker) {
        const mismatch = findLockedGenderMismatch(line, speaker);
        if (mismatch) return reject(
          'CHARACTER_GENDER_MISMATCH',
          `Shot ${index + 1} dialogue for ${speaker.name} (${speaker.id}) contains explicit ${mismatch} cues but the locked character sheet says ${speaker.gender}.`,
          false,
          warnings,
        );
      }
      const unassignedDialogueNames = findUnassignedCharacterNames(line, input.scene.characterLocks ?? [], characterIds);
      if (unassignedDialogueNames.length) return reject(
        'CHARACTER_NAME_MISMATCH',
        `Shot ${index + 1} dialogue names locked character(s) absent from characterIds: ${formatMissingCharacterPairs(unassignedDialogueNames, input.scene.characterLocks ?? [])}.`,
        false,
        warnings,
      );
      const projected: Stage5ShotDialogueLine = {
        speakerId,
        line,
        tone,
        ...(typeof rawLine.vocal_delivery === 'string' ? { vocal_delivery: rawLine.vocal_delivery } : {}),
        ...(typeof rawLine.gesture_expression === 'string' ? { gesture_expression: rawLine.gesture_expression } : {}),
      };
      dialogue.push(projected);
      receivedDialogue.push(projected);
    }

    const expectedShotId = `SH${String(firstShotNumber + index).padStart(2, '0')}`;
    if (candidate.shotId !== expectedShotId) warnings.push(`Shot ${index + 1} shotId was reassigned to ${expectedShotId}.`);
    const rawDuration = candidate.duration_sec;
    const duration = typeof rawDuration === 'number' && Number.isFinite(rawDuration) ? rawDuration : 4;
    const clampedDuration = Math.min(8, Math.max(4, duration));
    if (clampedDuration !== duration) warnings.push(`${expectedShotId} duration_sec ${String(rawDuration)} was clamped to ${clampedDuration}.`);
    if (typeof candidate.action !== 'string' || !candidate.action.trim() || typeof candidate.camera !== 'string' || !candidate.camera.trim()) {
      return reject('INVALID_SHAPE', `${expectedShotId} requires non-empty action and camera strings.`, true, warnings);
    }
    if ('first_frame_state' in candidate && typeof candidate.first_frame_state !== 'string') {
      return reject('INVALID_SHAPE', `${expectedShotId} first_frame_state must be a string when provided.`, true, warnings);
    }
    if ('last_frame_state' in candidate && typeof candidate.last_frame_state !== 'string') {
      return reject('INVALID_SHAPE', `${expectedShotId} last_frame_state must be a string when provided.`, true, warnings);
    }
    const sound_cues = Array.isArray(candidate.sound_cues)
      ? uniqueStrings(candidate.sound_cues.filter((cue): cue is string => typeof cue === 'string'))
      : [...input.scene.sound_cues];
    const scene_end_state = typeof candidate.scene_end_state === 'string' ? candidate.scene_end_state.trim() : '';
    if (!scene_end_state) warnings.push(`${expectedShotId} omitted scene_end_state; downstream continuity state will be empty.`);
    shots.push({
      shotId: expectedShotId,
      locationId,
      characterIds,
      action: candidate.action.trim(),
      camera: candidate.camera.trim(),
      dialogue,
      sound_cues,
      duration_sec: clampedDuration,
      scene_end_state,
      ...(typeof candidate.first_frame_state === 'string' ? { first_frame_state: candidate.first_frame_state } : {}),
      ...(typeof candidate.last_frame_state === 'string' ? { last_frame_state: candidate.last_frame_state } : {}),
    });
  }

  let dialogueCursor = 0;
  for (const expected of expectedDialogue) {
    const foundAt = receivedDialogue.findIndex((actual, index) =>
      index >= dialogueCursor && actual.speakerId === expected.speakerId && actual.line === expected.line,
    );
    if (foundAt < 0) {
      return reject('DROPPED_DIALOGUE', `Stage 5 dropped or altered an approved dialogue line for speaker ${expected.speakerId}.`, false, warnings);
    }
    const toneMatchAt = receivedDialogue.findIndex((actual, index) =>
      index >= dialogueCursor &&
      actual.speakerId === expected.speakerId &&
      normalizeDialogueText(actual.line) === normalizeDialogueText(expected.line),
    );
    const actual = toneMatchAt >= 0 ? receivedDialogue[toneMatchAt] : null;
    const approvedTone = cleanString(expected.tone);
    const actualTone = actual ? cleanString(actual.tone) : null;
    if (
      approvedTone &&
      actualTone &&
      normalizeDialogueText(approvedTone) !== normalizeDialogueText(actualTone)
    ) {
      warnings.push(
        `Dialogue tone mismatch for speaker ${expected.speakerId} and line "${expected.line}": approved Stage 4 tone "${approvedTone}" differs from Stage 5 tone "${actualTone}".`,
      );
    }
    dialogueCursor = foundAt + 1;
  }

  return { success: true, shots, warnings, normalizationEvents };
}


/** Reject malformed or altered saved scene outputs before they can be reused. */
export function validateStage5SceneCheckpoint(
  value: unknown,
  context: Stage5SceneCheckpointContext,
): Stage5SceneCheckpointSnapshot | null {
  if (!isRecord(value) || value.scene_id !== context.scene.sceneId || value.scene_index !== context.sceneIndex) return null;
  if (value.visual_lock_block !== context.scene.visual_lock_block) return null;
  if (typeof value.scene_end_state !== 'string' || !value.scene_end_state.trim()) return null;
  const storedShots = value.shots;
  if (!Array.isArray(storedShots) || storedShots.length === 0) return null;
  if (!Array.isArray(value.warnings) || !value.warnings.every((item) => typeof item === 'string')) return null;
  if (!Array.isArray(value.normalizationEvents) || !value.normalizationEvents.every((event) =>
    isRecord(event) && typeof event.sceneId === 'string' && typeof event.shotId === 'string' &&
    typeof event.field === 'string' && typeof event.before === 'string' && typeof event.after === 'string')) return null;
  if (!Array.isArray(value.retryEvents) || !value.retryEvents.every((event) =>
    isRecord(event) && typeof event.sceneId === 'string' && Number.isInteger(event.attempt) &&
    typeof event.reason === 'string')) return null;

  const result = validateStage5SceneJson(
    JSON.stringify({ shots: storedShots }),
    {
      scene: context.scene,
      previousSceneEndState: context.previousSceneEndState,
      firstShotNumber: context.firstShotNumber,
    },
  );
  if (!result.success || result.warnings.length !== 0 || result.shots.length !== storedShots.length) return null;
  if (result.shots.some((shot, index) => {
    const stored = storedShots[index];
    return !isRecord(stored) || stored.shotId !== shot.shotId;
  })) return null;

  const lastShot = result.shots[result.shots.length - 1];
  if (!lastShot.scene_end_state.trim() || lastShot.scene_end_state.trim() !== value.scene_end_state.trim()) return null;
  return {
    sceneId: context.scene.sceneId,
    sceneIndex: context.sceneIndex,
    shots: result.shots,
    visualLockBlock: context.scene.visual_lock_block,
    warnings: [...value.warnings] as string[],
    normalizationEvents: value.normalizationEvents as Stage5IdNormalizationEvent[],
    retryEvents: value.retryEvents as Stage5RetryEvent[],
    sceneEndState: value.scene_end_state.trim(),
  };
}

function abortStage5IfNeeded(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('Stage 5 generation cancelled.');
  error.name = 'AbortError';
  throw error;
}

/**
 * Resolve text frame boundaries from already-approved sequential state only.
 * This is deterministic normalization: it performs no provider calls and never
 * fabricates visual details. An explicitly supplied First Frame is preserved.
 */
function normalizeStage5FrameStates(
  shots: Stage5Shot[],
  openingState: string,
  sceneId: string,
  warnings: string[],
): void {
  let precedingShotEndState = openingState;

  for (const shot of shots) {
    const explicitFirstFrame = typeof shot.first_frame_state === 'string';
    if (!explicitFirstFrame) {
      const inheritedFirstFrame = cleanString(precedingShotEndState);
      if (inheritedFirstFrame) {
        shot.first_frame_state = inheritedFirstFrame;
      } else {
        warnings.push(
          `P5.3 WARNING: ${sceneId} ${shot.shotId} first_frame_state is MISSING/UNRESOLVED; no approved opening continuity state is available.`,
        );
      }
    } else if (!cleanString(shot.first_frame_state)) {
      warnings.push(
        `P5.3 WARNING: ${sceneId} ${shot.shotId} first_frame_state is MISSING/UNRESOLVED; the explicitly supplied value is blank.`,
      );
    }

    if (!cleanString(shot.last_frame_state)) {
      const sceneEndState = cleanString(shot.scene_end_state);
      if (sceneEndState) {
        shot.last_frame_state = shot.scene_end_state;
      } else {
        warnings.push(
          `P5.3 WARNING: ${sceneId} ${shot.shotId} last_frame_state is MISSING/UNRESOLVED; scene_end_state is empty.`,
        );
      }
    }

    // Carry only the specified prior shot scene_end_state. Do not substitute
    // last_frame_state or an older state when the immediate predecessor is absent.
    precedingShotEndState = cleanString(shot.scene_end_state) ? shot.scene_end_state : '';
  }
}

/** One provider call per new scene, in order; only malformed JSON/shape gets one retry. */
export async function generateStage5ChapterShots(
  joined: Stage5SceneInputs,
  generateRaw: (prompt: string) => Promise<string>,
  options: Stage5SceneCheckpointOptions = {},
): Promise<Stage5ChapterShots> {
  const shots: Stage5Shot[] = [];
  const warnings = [...joined.warnings];
  const normalizationEvents: Stage5IdNormalizationEvent[] = [];
  const retryEvents: Stage5RetryEvent[] = [];
  let previousSceneEndState = joined.state_in;

  for (let sceneIndex = 0; sceneIndex < joined.scenes.length; sceneIndex += 1) {
    abortStage5IfNeeded(options.signal);
    const scene = joined.scenes[sceneIndex];
    const context: Stage5SceneCheckpointContext = {
      scene,
      sceneIndex,
      previousSceneEndState,
      firstShotNumber: shots.length + 1,
    };
    const saved = await options.loadSceneCheckpoint?.(context);
    if (saved) {
      if (
        saved.sceneId !== scene.sceneId ||
        saved.sceneIndex !== sceneIndex ||
        saved.visualLockBlock !== scene.visual_lock_block ||
        !saved.shots.length ||
        !saved.sceneEndState.trim() ||
        saved.shots[saved.shots.length - 1].scene_end_state.trim() !== saved.sceneEndState.trim()
      ) {
        throw new Error(`Stage 5 scene checkpoint ${scene.sceneId} failed validation.`);
      }
      shots.push(...saved.shots);
      warnings.push(...saved.warnings);
      normalizationEvents.push(...saved.normalizationEvents);
      retryEvents.push(...saved.retryEvents);
      previousSceneEndState = saved.sceneEndState;
      continue;
    }

    let sceneNormalizationEvents: Stage5IdNormalizationEvent[] = [];
    const sceneRetryEvents: Stage5RetryEvent[] = [];
    const promptInput: Stage5ShotPromptInput = {
      scene,
      previousSceneEndState,
      firstShotNumber: context.firstShotNumber,
    };
    let result: Stage5SceneValidationResult | null = null;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      abortStage5IfNeeded(options.signal);
      const raw = await generateRaw(buildStage5ShotPrompt(promptInput));
      result = validateStage5SceneJson(raw, promptInput);
      if (result.success) break;
      sceneNormalizationEvents.push(...(result.normalizationEvents ?? []));
      if (!result.retryable || attempt === 1) {
        const telemetry = {
          normalizationEvents: [...normalizationEvents, ...sceneNormalizationEvents],
          retryEvents: [...retryEvents, ...sceneRetryEvents],
        };
        throw Object.assign(new Error(`Stage 5 ${result.error}: ${result.message}`), { stage5Telemetry: telemetry });
      }
      sceneRetryEvents.push({
        sceneId: scene.sceneId,
        attempt: attempt + 1,
        reason: `${result.error}: ${result.message}`,
      });
    }

    if (!result?.success) throw new Error('Stage 5 exhausted its single malformed-output retry.');
    sceneNormalizationEvents.push(...result.normalizationEvents);
    const sceneWarnings = result.warnings.map((warning) => `${scene.sceneId}: ${warning}`);
    normalizeStage5FrameStates(result.shots, previousSceneEndState, scene.sceneId, sceneWarnings);
    const sceneEndState = result.shots[result.shots.length - 1]?.scene_end_state.trim() ?? '';
    if (!sceneEndState) {
      throw new Error(`Stage 5 scene ${scene.sceneId} must return a non-empty scene_end_state.`);
    }

    const checkpoint: Stage5SceneCheckpointSnapshot = {
      sceneId: scene.sceneId,
      sceneIndex,
      shots: result.shots,
      visualLockBlock: scene.visual_lock_block,
      warnings: sceneWarnings,
      normalizationEvents: sceneNormalizationEvents,
      retryEvents: sceneRetryEvents,
      sceneEndState,
    };
    abortStage5IfNeeded(options.signal);
    await options.onSceneComplete?.(context, checkpoint);

    shots.push(...result.shots);
    warnings.push(...sceneWarnings);
    normalizationEvents.push(...sceneNormalizationEvents);
    retryEvents.push(...sceneRetryEvents);
    previousSceneEndState = sceneEndState;
  }

  return {
    chapterNumber: joined.chapterNumber,
    visual_lock_block: joined.visual_lock_block,
    shots,
    warnings,
    normalizationEvents,
    retryEvents,
  };
}
