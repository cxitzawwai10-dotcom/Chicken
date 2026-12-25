export interface Stage3StoryContext {
  title: string;
  genre_tone: string;
  visualStyleId: string;
}

export interface Stage3Chapter {
  chapterNumber: number;
  title: string;
  summary: string;
  turn?: string;
  goal?: string;
  conflict?: string;
  ending?: string;
}

export interface Stage3ChapterBeatsInput {
  storyContext: Stage3StoryContext;
  chapter: Stage3Chapter;
  allowedCharacters: string[];
  allowedLocations: string[];
  world_rule: string[];
  characterRoles: Record<string, string>;
  /** Optional stable-ID-to-display-name mappings; output references remain ID-only. */
  characterNames?: Record<string, string>;
  locationNames?: Record<string, string>;
  previousChapterEnding: string | null;
}

export interface Stage3ChapterBeat {
  beatId: string;
  locationId: string;
  characterIds: string[];
  visualAction: string;
  soundCue: string;
  dialogueOrConflict: string;
}

export interface Stage3ChapterBeatsResult {
  chapterNumber: number;
  beats: Stage3ChapterBeat[];
}

export interface Stage3Diagnostic {
  code:
    | 'INVALID_INPUT'
    | 'MALFORMED_JSON'
    | 'INVALID_SHAPE'
    | 'BEAT_COUNT_OUT_OF_RANGE'
    | 'INVALID_BEAT_ID'
    | 'UNKNOWN_LOCATION'
    | 'UNKNOWN_CHARACTER'
    | 'EMPTY_FIELD'
    | 'CONTINUITY_REQUIRED';
  message: string;
  beatIndex?: number;
  field?: string;
  cause?: unknown;
}

export type Stage3ValidationResult =
  | { success: true; data: Stage3ChapterBeatsResult; diagnostics: [] }
  | { success: false; diagnostics: Stage3Diagnostic[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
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
/** Builds the one-request-per-chapter instruction; it never calls a provider. */
export function buildStage3ChapterBeatsPrompt(input: Stage3ChapterBeatsInput): string {
  const diagnostics = validateStage3ChapterBeatsInput(input);
  if (diagnostics.length) {
    throw new Error(diagnostics.map((item) => item.message).join(' '));
  }

  return [
    'Generate chapter beats for exactly one chapter. This is one model request for one chapter only.',
    'Treat the supplied story context, chapter fields, allowed IDs, and previous chapter ending as locked input. Do not add story facts.',
    `Story context: ${JSON.stringify(input.storyContext)}`,
    `Stage 2 world_rule (locked): ${JSON.stringify(input.world_rule)}`,
    `Chapter: ${JSON.stringify(input.chapter)}`,
    `Allowed Characters (stable ID, canonical name, and Stage 2 role):\n${input.allowedCharacters.map((id) => `${id}: ${input.characterNames?.[id] ?? id} (role: ${input.characterRoles[id]})`).join('\n')}`,
    `Allowed Locations:\n${input.allowedLocations.map((id) => `${id}: ${input.locationNames?.[id] ?? id}`).join('\n')}`,
    `Previous chapter ending: ${JSON.stringify(input.previousChapterEnding)}`,
    'Return one strict JSON object with exactly one key, beats. beats must contain 8 to 12 chronological beat objects.',
    'Each beat object must contain exactly: beatId, locationId, characterIds, visualAction, soundCue, dialogueOrConflict.',
    `Use sequential beat IDs CH${input.chapter.chapterNumber}_B01 through CH${input.chapter.chapterNumber}_B12 as needed; IDs must start at B01 with no gaps.`,
    'Every locationId must exactly match an allowed location ID. Every characterIds entry must exactly match an allowed character ID.',
    'Every beat must have non-empty visualAction, soundCue, and dialogueOrConflict. Use an empty characterIds array only when no allowed character is visibly present.',
    'Preserve chronology, physical continuity, prop ownership, and cause-and-effect. Do not teleport characters or move between locations without a described transition.',
    'Use subtext: characters hide, hesitate, or lie through silence and physical gestures.',
    'Keep physical prop handoffs exact: make clear who holds each prop at every beat.',
    'Follow each character’s exact identity and role from the supplied Stage 2 character data; never infer or change them. If a detail is not supplied, do not guess.',
    'Allow small natural dialogue and action details, but do not invent major unestablished incidents, injuries, or anomalies/damage to key props; every major event must be supported by S1/S2 canon.',
    'In the final beat(s), clearly state the ending physical position and status of key characters, animals, and core props so the next chapter’s opening is unambiguous.',
    'Keep props and sound cues true to the story’s era and setting.',
    'End the final beat on a sharp unresolved hook that pulls into the next chapter.',
    'Keep dialogueOrConflict strictly spoken dialogue or brief silent tension; do not use meta labels such as "Conflict:" or "Internal conflict:".',
    'Return JSON only. No Markdown fences, comments, or explanatory text.',
  ].join('\n');
}

export function validateStage3ChapterBeatsInput(
  input: Stage3ChapterBeatsInput,
): Stage3Diagnostic[] {
  const diagnostics: Stage3Diagnostic[] = [];
  if (!input || !isRecord(input)) {
    return [{ code: 'INVALID_INPUT', message: 'Stage 3 input must be an object.' }];
  }
  for (const field of ['title', 'genre_tone', 'visualStyleId'] as const) {
    if (!nonEmpty(input.storyContext?.[field])) {
      diagnostics.push({ code: 'INVALID_INPUT', field, message: `storyContext.${field} must be non-empty.` });
    }
  }
  const chapter = input.chapter;
  if (!chapter || !Number.isInteger(chapter.chapterNumber) || chapter.chapterNumber < 1) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'chapterNumber', message: 'chapter.chapterNumber must be a positive integer.' });
  }
  for (const field of ['title', 'summary'] as const) {
    if (!nonEmpty(chapter?.[field])) {
      diagnostics.push({ code: 'INVALID_INPUT', field, message: `chapter.${field} must be non-empty.` });
    }
  }
  for (const field of ['turn', 'goal', 'conflict', 'ending'] as const) {
    if (chapter?.[field] !== undefined && !nonEmpty(chapter[field])) {
      diagnostics.push({ code: 'INVALID_INPUT', field, message: `chapter.${field} must be non-empty when supplied.` });
    }
  }
  if (!Array.isArray(input.allowedCharacters) || input.allowedCharacters.some((id) => !/^CHR_\d{2,}$/.test(id))) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'allowedCharacters', message: 'allowedCharacters must contain only stable CHR_xx IDs.' });
  }
  if (!Array.isArray(input.allowedLocations) || input.allowedLocations.some((id) => !/^LOC_\d{2,}$/.test(id))) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'allowedLocations', message: 'allowedLocations must contain only stable LOC_xx IDs.' });
  }
  if (!Array.isArray(input.world_rule) || input.world_rule.length === 0 || input.world_rule.some((rule) => !nonEmpty(rule))) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'world_rule', message: 'world_rule must contain at least one non-empty Stage 2 canon rule.' });
  }
  if (!isRecord(input.characterRoles) || (Array.isArray(input.allowedCharacters) && input.allowedCharacters.some((id) => !nonEmpty(input.characterRoles[id])))) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'characterRoles', message: 'characterRoles must contain a non-empty Stage 2 role for every allowed character ID.' });
  }
  if (Array.isArray(input.allowedCharacters) && new Set(input.allowedCharacters).size !== input.allowedCharacters.length) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'allowedCharacters', message: 'allowedCharacters must not contain duplicate IDs.' });
  }
  if (Array.isArray(input.allowedLocations) && new Set(input.allowedLocations).size !== input.allowedLocations.length) {
    diagnostics.push({ code: 'INVALID_INPUT', field: 'allowedLocations', message: 'allowedLocations must not contain duplicate IDs.' });
  }
  if (chapter && Number.isInteger(chapter.chapterNumber)) {
    if (chapter.chapterNumber === 1 && input.previousChapterEnding !== null) {
      diagnostics.push({ code: 'CONTINUITY_REQUIRED', field: 'previousChapterEnding', message: 'Chapter 1 must use previousChapterEnding: null.' });
    }
    if (chapter.chapterNumber > 1 && !nonEmpty(input.previousChapterEnding)) {
      diagnostics.push({ code: 'CONTINUITY_REQUIRED', field: 'previousChapterEnding', message: 'Chapter 2+ requires a non-empty previousChapterEnding.' });
    }
  }
  return diagnostics;
}

/** Validates the model JSON locally and returns typed data plus actionable diagnostics. */
export function validateStage3ChapterBeatsJson(
  raw: string,
  input: Stage3ChapterBeatsInput,
): Stage3ValidationResult {
  const inputDiagnostics = validateStage3ChapterBeatsInput(input);
  if (inputDiagnostics.length) return { success: false, diagnostics: inputDiagnostics };

  let parsed: unknown;
  const jsonText = stripCodeFence(raw);
  try {
    parsed = JSON.parse(jsonText);
  } catch (originalParseError) {
    try {
      parsed = extractJsonObject(jsonText);
    } catch {
      return {
        success: false,
        diagnostics: [{
          code: 'MALFORMED_JSON',
          message: 'Stage 3 returned malformed JSON.',
          cause: originalParseError,
        }],
      };
    }
  }
  if (!isRecord(parsed) || Object.keys(parsed).length !== 1 || !Array.isArray(parsed.beats)) {
    return { success: false, diagnostics: [{ code: 'INVALID_SHAPE', message: 'Stage 3 JSON must contain only a beats array.' }] };
  }

  const beats = parsed.beats;
  const diagnostics: Stage3Diagnostic[] = [];
  if (beats.length < 8 || beats.length > 12) {
    diagnostics.push({
      code: 'BEAT_COUNT_OUT_OF_RANGE',
      message: `Chapter ${input.chapter.chapterNumber} requires 8–12 beats; received ${beats.length}.`,
    });
  }

  const allowedCharacters = new Set(input.allowedCharacters);
  const allowedLocations = new Set(input.allowedLocations);
  const requiredKeys = ['beatId', 'characterIds', 'dialogueOrConflict', 'locationId', 'soundCue', 'visualAction'];
  const validBeats: Stage3ChapterBeat[] = [];

  beats.forEach((value, index) => {
    if (!isRecord(value) || requiredKeys.some(key => !Object.prototype.hasOwnProperty.call(value,key))) {
      diagnostics.push({ code: 'INVALID_SHAPE', beatIndex: index, message: `Beat ${index + 1} must contain the six required fields.` });
      return;
    }
    const expectedId = `CH${input.chapter.chapterNumber}_B${String(index + 1).padStart(2, '0')}`;
    if (!nonEmpty(value.locationId) || !allowedLocations.has(value.locationId)) {
      diagnostics.push({ code: 'UNKNOWN_LOCATION', beatIndex: index, field: 'locationId', message: `Beat ${index + 1} uses an unknown or invalid locationId.` });
    }
    if (!Array.isArray(value.characterIds)) {
      diagnostics.push({ code: 'INVALID_SHAPE', beatIndex: index, field: 'characterIds', message: `Beat ${index + 1} characterIds must be an array.` });
    } else {
      value.characterIds.forEach((id) => {
        if (!nonEmpty(id) || !allowedCharacters.has(id)) {
          diagnostics.push({ code: 'UNKNOWN_CHARACTER', beatIndex: index, field: 'characterIds', message: `Beat ${index + 1} references an unknown character ID.` });
        }
      });
    }
    for (const field of ['visualAction', 'soundCue', 'dialogueOrConflict'] as const) {
      if (!nonEmpty(value[field])) {
        diagnostics.push({ code: 'EMPTY_FIELD', beatIndex: index, field, message: `Beat ${index + 1} ${field} must be non-empty.` });
      }
    }
    if (
      nonEmpty(value.locationId) &&
      Array.isArray(value.characterIds) &&
      value.characterIds.every(nonEmpty) &&
      nonEmpty(value.visualAction) &&
      nonEmpty(value.soundCue) &&
      nonEmpty(value.dialogueOrConflict)
    ) {
      validBeats.push({
        beatId: expectedId,
        locationId: value.locationId,
        characterIds: [...new Set(value.characterIds as string[])],
        visualAction: value.visualAction.trim(),
        soundCue: value.soundCue.trim(),
        dialogueOrConflict: value.dialogueOrConflict.trim(),
      });
    }
  });

  if (diagnostics.length) return { success: false, diagnostics };
  return {
    success: true,
    data: { chapterNumber: input.chapter.chapterNumber, beats: validBeats },
    diagnostics: [],
  };
}

export interface Stage2ChapterForStage3 {
  ch: number;
  title: string;
  summary: string;
  turn: string;
  chars: string[];
  loc: string;
}

export interface Stage2OutlineForStage3 {
  world_rule: string[];
  characters: Array<{ id: string; name: string; role: string }>;
  locations: Array<{ id: string; name: string }>;
}

/**
 * Maps the actual Stage 2 chapter shape and stable outline IDs.
 * Stage 2's turn is preserved as summary context; optional Stage 3 goal/conflict/ending
 * remain absent because Stage 2 does not provide those fields.
 */
export function mapStage2ChapterToStage3Input(
  storyContext: Stage3StoryContext,
  chapter: Stage2ChapterForStage3,
  outline: Stage2OutlineForStage3,
  previousChapterEnding: string | null,
): Stage3ChapterBeatsInput {
  const key=(name:string)=>name.trim().replace(/\s+/g,' ').toLocaleLowerCase();
  const makeMap=(items:Array<{id:string;name:string}>,kind:string)=>{const map=new Map<string,string>();for(const item of items){const normalized=key(item.name);if(!normalized||map.has(normalized))throw new Error(`Stage 2 outline contains duplicate normalized ${kind} names: "${item.name}".`);map.set(normalized,item.id);}return map;};
  if (!Array.isArray(outline.world_rule) || outline.world_rule.length === 0 || outline.world_rule.some((rule) => !nonEmpty(rule))) throw new Error('Stage 2 outline must provide non-empty world_rule canon.');
  if (outline.characters.some((character) => !nonEmpty(character.role))) throw new Error('Stage 2 outline must provide a non-empty role for every character.');
  const characterByName=makeMap(outline.characters,'character'),locationByName=makeMap(outline.locations,'location');
  const allowedCharacters=chapter.chars.map(name=>characterByName.get(key(name))),locationId=locationByName.get(key(chapter.loc));
  if(allowedCharacters.some(id=>!id)||!locationId){const missing=chapter.chars.filter(name=>!characterByName.has(key(name)));throw new Error(`Stage 2 chapter references missing stable Stage 2 IDs: ${[...missing,...(!locationId?[chapter.loc]:[])].join(', ')}.`);}
  return {
    storyContext: { ...storyContext },
    chapter: {
      chapterNumber: chapter.ch,
      title: chapter.title,
      summary: chapter.summary,
      turn: chapter.turn,
    },
    allowedCharacters: allowedCharacters as string[],
    allowedLocations: [locationId],
    world_rule: [...outline.world_rule],
    characterRoles: Object.fromEntries((allowedCharacters as string[]).map((id) => [id, outline.characters.find((character) => character.id === id)!.role])),
    previousChapterEnding,
  };
}
