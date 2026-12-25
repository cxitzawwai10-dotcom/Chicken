import type { Stage1Idea } from './stage1IdeaEngine';
import { detectExplicitCharacterGender, normalizeExplicitCharacterGender } from './v2CharacterConsistency';

export type Stage2VisualStyleId =
  | 'realistic_film'
  | 'dark_2d_anime'
  | 'stylized_3d';

export const STAGE2_VISUAL_STYLE_PRESETS: Record<Stage2VisualStyleId, string> = {
  realistic_film:
    'Realistic cinematic live-action film, natural overcast lighting, subtle 35mm film grain, grounded earthy tones, authentic skin and fabric textures.',
  dark_2d_anime:
    'Dark moody 2D anime illustration, crisp hand-drawn line art, heavy dramatic shadows, muted slate-blue palette with warm lantern amber glow.',
  stylized_3d:
    'Stylized 3D animated film, smooth sculpted characters, soft volumetric lighting, rich depth of field, warm balanced color palette, clean textures.',
};

export interface Stage2OutlineInput {
  idea: Stage1Idea;
  protagonist_name?: string;
  target_chapters: number;
  visual_style_id: Stage2VisualStyleId;
  ending_hint?: string;
}

export interface Stage2CharacterDraft {
  name: string;
  role: string;
  visual_lock: string;
  voice_tone: string;
  /** Explicit only; never infer gender from a character's name. */
  gender?: 'female' | 'male' | 'nonbinary';
}

export interface Stage2LocationDraft {
  name: string;
  visual_lock: string;
}

export interface Stage2ChapterDraft {
  ch: number;
  title: string;
  summary: string;
  turn: string;
  chars: string[];
  loc: string;
}

/** The exact JSON shape expected from the Stage 2 model. No IDs or visual_style. */
export interface Stage2OutlineDraft {
  ending_direction: string;
  world_rule: string[];
  characters: Stage2CharacterDraft[];
  locations?: Stage2LocationDraft[];
  chapters: Stage2ChapterDraft[];
  normalizationWarnings?: Stage2OutlineWarning[];
}

export interface Stage2Character extends Stage2CharacterDraft {
  id: string;
}

export interface Stage2Location extends Stage2LocationDraft {
  id: string;
}

export interface Stage2OutlineWarning {
  code: 'TOO_MANY_WORLD_RULES' | 'UNKNOWN_CHARACTER' | 'UNKNOWN_LOCATION' | 'DUPLICATE_CHARACTER' | 'DUPLICATE_LOCATION' | 'DUPLICATE_WORLD_RULE' | 'DUPLICATE_CHAPTER_CHARACTER';
  message: string;
  chapter?: number;
  value?: string;
}

/** Final code-enriched outline returned to the caller. */
export interface Stage2Outline extends Omit<Stage2OutlineDraft, 'characters' | 'locations'> {
  visual_style: string;
  characters: Stage2Character[];
  locations: Stage2Location[];
  warnings: Stage2OutlineWarning[];
}

export type Stage2ProviderErrorBucket =
  | '429_rate_limit'
  | 'daily_quota'
  | 'safety_block'
  | 'network_error';

export class Stage2OutlineInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Stage2OutlineInputError';
  }
}

export class Stage2OutlineJsonParseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'Stage2OutlineJsonParseError';
  }
}

export class Stage2OutlineValidationError extends Error {
  readonly retryEligible: boolean;

  constructor(message: string, retryEligible = true) {
    super(message);
    this.name = 'Stage2OutlineValidationError';
    this.retryEligible = retryEligible;
  }
}

export class Stage2OutlineProviderError extends Error {
  readonly bucket: Stage2ProviderErrorBucket;

  constructor(message: string, bucket: Stage2ProviderErrorBucket, cause?: unknown) {
    super(message, { cause });
    this.name = 'Stage2OutlineProviderError';
    this.bucket = bucket;
  }
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

function extractJsonObject(text: string): unknown {
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace < firstBrace) {
    throw new SyntaxError('No JSON object found in response.');
  }
  return JSON.parse(text.slice(firstBrace, lastBrace + 1));
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function requiredString(record: Record<string, unknown>, key: string, path: string): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw new Stage2OutlineValidationError(`${path}.${key} must be a string.`);
  }
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    throw new Stage2OutlineValidationError(`${path}.${key} must be non-empty.`);
  }
  return trimmed;
}

function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function dedupeByNormalizedText<T>(items: T[], getText: (item: T) => string): { items: T[]; duplicates: string[] } {
  const seen = new Set<string>(), unique: T[] = [], duplicates: string[] = [];
  for (const item of items) {
    const key = normalizeText(getText(item));
    if (seen.has(key)) duplicates.push(getText(item));
    else { seen.add(key); unique.push(item); }
  }
  return { items: unique, duplicates };
}

function requiredObjectArray(
  value: unknown,
  path: string,
): Record<string, unknown>[] {
  if (!Array.isArray(value)) {
    throw new Stage2OutlineValidationError(`${path} must be an array.`);
  }
  return value.map((entry, index) => {
    if (!isPlainObject(entry)) {
      throw new Stage2OutlineValidationError(`${path}[${index}] must be an object.`);
    }
    return entry;
  });
}

/** Parses and validates only deterministic structure; it does not judge prose semantics. */
export function validateStage2OutlineJson(
  raw: string,
  targetChapters: number,
  protagonistName?: string,
): Stage2OutlineDraft {
  if (!Number.isInteger(targetChapters) || targetChapters < 1) {
    throw new Stage2OutlineInputError('target_chapters must be a positive integer.');
  }

  let parsed: unknown;
  const jsonText = stripCodeFence(raw);
  try {
    parsed = JSON.parse(jsonText);
  } catch (originalParseError) {
    try {
      parsed = extractJsonObject(jsonText);
    } catch {
      throw new Stage2OutlineJsonParseError('Stage 2 returned malformed JSON.', { cause: originalParseError });
    }
  }

  if (!isPlainObject(parsed)) {
    throw new Stage2OutlineValidationError('Stage 2 JSON must be a plain object.');
  }

  const ending_direction = requiredString(parsed, 'ending_direction', 'outline');

  if (!Array.isArray(parsed.world_rule)) {
    throw new Stage2OutlineValidationError('outline.world_rule must be an array.');
  }
  if (parsed.world_rule.length === 0) {
    throw new Stage2OutlineValidationError('outline.world_rule must contain at least one rule.');
  }
  const parsedWorldRules = parsed.world_rule.map((rule, index) => {
    if (typeof rule !== 'string' || !normalizeText(rule)) {
      throw new Stage2OutlineValidationError("outline.world_rule[" + index + "] must be a non-empty string.");
    }
    return rule.trim().replace(/\s+/g, ' ');
  });
  const worldRuleResult = dedupeByNormalizedText(parsedWorldRules, rule => rule);
  const world_rule = worldRuleResult.items;
  const normalizationWarnings: Stage2OutlineWarning[] = worldRuleResult.duplicates.map(value => ({
    code: 'DUPLICATE_WORLD_RULE', message: 'Duplicate world rule was removed; kept the first occurrence: "' + value + '".', value,
  }));

  const characterRecords = requiredObjectArray(parsed.characters, 'outline.characters');
  if (characterRecords.length < 1) {
    throw new Stage2OutlineValidationError(
      'outline.characters must contain at least one character.',
      false,
    );
  }
  const parsedCharacters = characterRecords.map((record, index) => {
    const name = requiredString(record, 'name', 'outline.characters[' + index + ']');
    const role = requiredString(record, 'role', 'outline.characters[' + index + ']');
    const visual_lock = requiredString(record, 'visual_lock', 'outline.characters[' + index + ']');
    const voice_tone = requiredString(record, 'voice_tone', 'outline.characters[' + index + ']');
    const suppliedGender = record.gender === undefined ? null : normalizeExplicitCharacterGender(record.gender);
    if (record.gender !== undefined && !suppliedGender) {
      throw new Stage2OutlineValidationError(`outline.characters[${index}].gender must be female, male, or nonbinary when specified.`, false);
    }
    const visualGender = detectExplicitCharacterGender(`${role}. ${visual_lock}`);
    if (suppliedGender && visualGender && suppliedGender !== visualGender) {
      throw new Stage2OutlineValidationError(
        `Character "${name}" gender "${suppliedGender}" conflicts with explicit locked-sheet cues "${visualGender}" in role/visual_lock.`,
        false,
      );
    }
    const gender = suppliedGender ?? visualGender ?? undefined;
    return { name, role, visual_lock, voice_tone, ...(gender ? { gender } : {}) };
  });
  const characterResult = dedupeByNormalizedText(parsedCharacters, character => character.name);
  const characters = characterResult.items;
  normalizationWarnings.push(...characterResult.duplicates.map(value => ({
    code: 'DUPLICATE_CHARACTER' as const, message: 'Duplicate character name was removed; kept the first occurrence: "' + value + '".', value,
  })));
  if (characters.length < 1) throw new Stage2OutlineValidationError('outline.characters must contain at least one character.', false);

  const locationRecords = requiredObjectArray(parsed.locations, 'outline.locations');
  if (locationRecords.length < 1) throw new Stage2OutlineValidationError('outline.locations must contain at least one location.', false);
  const parsedLocations: Stage2LocationDraft[] = locationRecords.map((record, index) => ({
    name: requiredString(record, 'name', 'outline.locations[' + index + ']'),
    visual_lock: requiredString(record, 'visual_lock', 'outline.locations[' + index + ']'),
  }));
  const locationResult = dedupeByNormalizedText(parsedLocations, location => location.name);
  const locations = locationResult.items;
  normalizationWarnings.push(...locationResult.duplicates.map(value => ({
    code: 'DUPLICATE_LOCATION' as const, message: 'Duplicate location name was removed; kept the first occurrence: "' + value + '".', value,
  })));
  if (locations.length < 1) throw new Stage2OutlineValidationError('outline.locations must contain at least one location.', false);

  if (protagonistName?.trim() && !characters.some(character => normalizeText(character.name) === normalizeText(protagonistName))) throw new Stage2OutlineValidationError('outline.characters must preserve Stage 1 protagonist "' + protagonistName + '".', false);

  const chapterRecords = requiredObjectArray(parsed.chapters, 'outline.chapters');
  if (chapterRecords.length !== targetChapters) {
    throw new Stage2OutlineValidationError(
      `outline.chapters must contain exactly ${targetChapters} chapters; received ${chapterRecords.length}.`,
      false,
    );
  }

  const chapters = chapterRecords.map((record, index) => {
    if (!Object.prototype.hasOwnProperty.call(record, 'ch')) {
      throw new Stage2OutlineValidationError(
        `outline.chapters[${index}].ch is missing.`,
        false,
      );
    }
    if (typeof record.ch !== 'number' || !Number.isInteger(record.ch)) {
      throw new Stage2OutlineValidationError(
        `outline.chapters[${index}].ch must be an integer.`,
      );
    }
    if (record.ch !== index + 1) {
      throw new Stage2OutlineValidationError(
        `Chapter numbering must be sequential 1..${targetChapters}; expected ${index + 1}, received ${record.ch}.`,
        false,
      );
    }

    if (!Array.isArray(record.chars)) {
      throw new Stage2OutlineValidationError(`outline.chapters[${index}].chars must be an array.`);
    }
    const parsedChars = record.chars.map((name, charIndex) => {
      if (typeof name !== 'string' || !normalizeText(name)) {
        throw new Stage2OutlineValidationError('outline.chapters[' + index + '].chars[' + charIndex + '] must be a non-empty string.');
      }
      return name.trim().replace(/\s+/g, ' ');
    });
    const chapterCharResult = dedupeByNormalizedText(parsedChars, name => name);
    const chars = chapterCharResult.items;
    normalizationWarnings.push(...chapterCharResult.duplicates.map(value => ({
      code: 'DUPLICATE_CHAPTER_CHARACTER' as const,
      message: 'Duplicate character reference was removed from chapter ' + record.ch + ': "' + value + '".',
      chapter: record.ch as number, value,
    })));

    return {
      ch: record.ch,
      title: requiredString(record, 'title', `outline.chapters[${index}]`),
      summary: requiredString(record, 'summary', `outline.chapters[${index}]`),
      turn: requiredString(record, 'turn', `outline.chapters[${index}]`),
      chars,
      loc: requiredString(record, 'loc', `outline.chapters[${index}]`),
    };
  });

  const knownLocations = new Set(locations.map(location => normalizeText(location.name)));
  for (const chapter of chapters) {
    if (!knownLocations.has(normalizeText(chapter.loc))) {
      throw new Stage2OutlineValidationError('Chapter ' + chapter.ch + ' references location "' + chapter.loc + '" absent from outline.locations.', false);
    }
  }
  return { ending_direction, world_rule, characters, locations, chapters, ...(normalizationWarnings.length ? { normalizationWarnings } : {}) };
}

/** Assigns stable, deterministic IDs after parsing; model output never supplies IDs. */
export function assignStage2StableIds(
  draft: Stage2OutlineDraft,
): Pick<Stage2Outline, 'characters' | 'locations'> {
  return {
    characters: dedupeByNormalizedText(draft.characters, character => character.name).items.map((character, index) => ({
      id: `CHR_${String(index + 1).padStart(2, '0')}`,
      ...character,
    })),
    locations: dedupeByNormalizedText(draft.locations ?? [], location => location.name).items.map((location, index) => ({
      id: `LOC_${String(index + 1).padStart(2, '0')}`,
      ...location,
    })),
  };
}

/** Builds an English-only generation instruction while passing Stage 1 fields through unchanged. */
export function buildStage2OutlinePrompt(input: Stage2OutlineInput): string {
  if (!Number.isInteger(input.target_chapters) || input.target_chapters < 1) {
    throw new Stage2OutlineInputError('target_chapters must be a positive integer.');
  }
  if (!Object.prototype.hasOwnProperty.call(STAGE2_VISUAL_STYLE_PRESETS, input.visual_style_id)) {
    throw new Stage2OutlineInputError('visual_style_id is not a supported app preset.');
  }

  const idea = input.idea;
  const ideaFields = ['title', 'genre_tone', 'setting', 'hook', 'premise', 'stakes'] as const;
  for (const field of ideaFields) {
    if (typeof idea[field] !== 'string' || !idea[field].trim()) {
      throw new Stage2OutlineInputError(`Stage 1 idea field ${field} must be a non-empty string.`);
    }
  }

  return [
    'Create a concise whole-story outline in English using the supplied Stage 1 idea as immutable story input.',
    'Do not regenerate, rename, reinterpret, or output the Stage 1 title, genre_tone, setting, hook, premise, or stakes.',
    ...(input.protagonist_name?.trim() ? [`The Stage 1 hook protagonist is "${input.protagonist_name}". Preserve this exact person as a named entry in characters; do not rename or omit them.`] : []),
    `Stage 1 idea (locked): ${JSON.stringify(idea)}`,
    `Target chapter count: exactly ${input.target_chapters}.`,
    ...(input.ending_hint?.trim()
      ? [`Optional ending hint (soft guidance, not a hard canon fact): ${input.ending_hint.trim()}`]
      : []),
    'Return one JSON object only. Required top-level schema: ending_direction (non-empty string); world_rule (array of 1-2 non-empty rule strings); characters (non-empty array of character objects, including the Stage 1 protagonist); locations (non-empty array of location objects); chapters (array containing exactly the target chapter count).',
    'Every characters[] object must include all four non-empty string fields: name (clean canonical display name; do not bake in honorifics unless they are part of the character identity), role (story function, e.g. protagonist, mentor, antagonist, or supporting character), visual_lock (persistent physical appearance and wardrobe), and voice_tone (distinctive pitch, timbre, accent, pace, and typical emotional delivery). If the supplied story explicitly establishes gender, include optional gender as female, male, or nonbinary; never infer it from a name. Format-only example (do not copy as a required name): {"name":"Aye Myint","role":"protagonist","visual_lock":"...","voice_tone":"low-mid pitch, clear timbre, measured pace, Burmese accent, restrained delivery"}.',
    'Every locations[] object must include name (stable location name) and visual_lock (static visible layout, surfaces, lighting, and key props).',
    'Each chapters[] object must include ch (sequential integer starting at 1), title (non-empty string), summary (2-3 lines), turn (one-line change), chars (array of exact characters[].name values who actively appear or act in the chapter), and loc (exact locations[].name value).',
    'For each chapter, chars must list only characters who actively appear or act in that chapter summary or turn; exclude ghosts and off-screen characters.',
    'For each characters[].visual_lock, include only persistent body, face, hair, and clothing traits: approximate age, skin tone, build/height, hair style and color, and primary outfit color(s). Include a signature item only when it is permanently worn as part of the character\'s clothing or accessories; exclude handheld tools, carried objects, and temporary props.',
    'For each locations[].visual_lock, describe only static, visible physical details such as surfaces, lighting, layout, and key props. Exclude audio or sounds, temporary motion or actions, and abstract or poetic phrases.',
    'Keep key prop ownership and location consistent across all chapters unless a transfer or copy is explicitly described.',
    'Use every locations[] entry as the loc of at least one chapter, and include every character who acts in a chapter summary inside that chapter\'s chars array.',
    'Make each chapter\'s turn an irreversible choice or concrete consequence, not just newly learned information.',
    'Do not include IDs, visual_style, Markdown fences, or explanatory text.',
  ].join('\n');
}

export function classifyStage2ProviderError(error: unknown): Stage2ProviderErrorBucket {
  const candidate = error as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
  } | null;
  const message = String(candidate?.message ?? error ?? '').toLowerCase();
  if (/safety|blocked prompt|content policy|harmful content/.test(message)) return 'safety_block';
  if (/daily quota|quota exceeded|resource_exhausted|per-day limit/.test(message)) return 'daily_quota';
  if (
    candidate?.status === 429 ||
    candidate?.statusCode === 429 ||
    /rate limit|too many requests/.test(message)
  ) {
    return '429_rate_limit';
  }
  return 'network_error';
}

function collectReferenceWarnings(draft: Stage2OutlineDraft): Stage2OutlineWarning[] {
  const warnings: Stage2OutlineWarning[] = [];
  if (draft.world_rule.length > 2) {
    warnings.push({
      code: 'TOO_MANY_WORLD_RULES',
      message: `Received ${draft.world_rule.length} world rules; all rules were preserved.`,
    });
  }

  warnings.push(...(draft.normalizationWarnings ?? []));
  const knownCharacters = new Set(draft.characters.map(character => normalizeText(character.name)));
  const knownLocations = new Set((draft.locations ?? []).map(location => normalizeText(location.name)));
  for (const chapter of draft.chapters) {
    for (const name of chapter.chars) {
      if (!knownCharacters.has(normalizeText(name))) {
        warnings.push({
          code: 'UNKNOWN_CHARACTER',
          message: `Chapter ${chapter.ch} references unknown character "${name}".`,
          chapter: chapter.ch,
          value: name,
        });
      }
    }
    if (!knownLocations.has(normalizeText(chapter.loc))) {
      warnings.push({
        code: 'UNKNOWN_LOCATION',
        message: `Chapter ${chapter.ch} references unknown location "${chapter.loc}".`,
        chapter: chapter.ch,
        value: chapter.loc,
      });
    }
  }
  return warnings;
}

export function enrichStage2Outline(
  draft: Stage2OutlineDraft,
  visualStyleId: Stage2VisualStyleId,
): Stage2Outline {
  const ids = assignStage2StableIds(draft);
  return {
    ending_direction: draft.ending_direction,
    world_rule: [...draft.world_rule],
    characters: ids.characters,
    locations: ids.locations,
    chapters: draft.chapters.map((chapter) => ({ ...chapter, chars: [...chapter.chars] })),
    visual_style: STAGE2_VISUAL_STYLE_PRESETS[visualStyleId],
    warnings: collectReferenceWarnings(draft),
  };
}

/** One retry only for malformed JSON or retry-eligible schema/required-field defects. */
export async function generateStage2Outline(
  input: Stage2OutlineInput,
  generateRaw: (prompt: string) => Promise<string>,
): Promise<Stage2Outline> {
  const prompt = buildStage2OutlinePrompt(input);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let raw: string;
    try {
      raw = await generateRaw(prompt);
    } catch (error) {
      throw new Stage2OutlineProviderError(
        String((error as Error)?.message ?? error),
        classifyStage2ProviderError(error),
        error,
      );
    }

    try {
      const draft = validateStage2OutlineJson(raw, input.target_chapters, input.protagonist_name);
      return enrichStage2Outline(draft, input.visual_style_id);
    } catch (error) {
      const retryEligible =
        error instanceof Stage2OutlineJsonParseError ||
        (error instanceof Stage2OutlineValidationError && error.retryEligible);
      if (!retryEligible || attempt === 1) throw error;
    }
  }

  throw new Error('Stage 2 generation exhausted its retry budget.');
}
