/**
 * Isolated Stage 1 six-field Idea contract.
 * This module intentionally does not import or modify the legacy 11-field contract.
 */
export const STAGE1_IDEA_FIELDS = [
  'title',
  'genre_tone',
  'setting',
  'hook',
  'premise',
  'stakes',
] as const;

export type Stage1Idea = Record<(typeof STAGE1_IDEA_FIELDS)[number], string>;
export type Stage1IdeaErrorBucket =
  | '429_rate_limit'
  | 'daily_quota'
  | 'safety_block'
  | 'network_error';

export interface Stage1AvoidRecent {
  accepted: string[];
  rejected: string[];
}

export interface Stage1Hook {
  id: string;
  title: string;
  genre: string;
  location: string;
  protagonist_name: string;
  hook: string;
}
export type Stage1HookList = Stage1Hook[] & { warnings?: string[] };

export interface Stage1CompactAvoidRecent {
  titles?: string[];
  names?: string[];
  motifs?: string[];
}

export type Stage1HookAvoidRecent =
  | string[]
  | Stage1CompactAvoidRecent
  | Stage1AvoidRecent;

export interface Stage1IdeaInput {
  target_chapters: number;
  user_hint?: string;
  avoid_recent?: Stage1AvoidRecent;
}

export interface Stage1HooksInput {
  target_chapters: number;
  user_hint?: string;
  avoid_recent?: Stage1HookAvoidRecent;
}

export interface Stage1IdeaValidationDiagnostics {
  stage: 'call_b';
  field: string;
  selectedProtagonist: string;
  selectedHookText: string;
  rawResponse: string;
  originalMessage: string;
}

export class Stage1IdeaJsonParseError extends Error {
  diagnostics?: Stage1IdeaValidationDiagnostics;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'Stage1IdeaJsonParseError';
  }
}

export class Stage1IdeaValidationError extends Error {
  diagnostics?: Stage1IdeaValidationDiagnostics;

  constructor(message: string, diagnostics?: Stage1IdeaValidationDiagnostics) {
    super(message);
    this.name = 'Stage1IdeaValidationError';
    this.diagnostics = diagnostics;
  }
}

const PREMISE_SLICE_LENGTH = 120;
const AVOID_RECENT_LIMIT = 5;
const HOOK_AVOID_RECENT_LIMIT = 10;

export const STAGE1_SEED_POOLS = {
  genres: [
    'Mystery', 'Fantasy', 'Science Fiction', 'Thriller', 'Drama', 'Romance',
    'Adventure', 'Horror', 'Historical Fiction', 'Comedy', 'Crime', 'Magical Realism',
  ],
  tones: [
    'Atmospheric', 'Hopeful', 'Tense', 'Melancholic', 'Whimsical',
    'Gritty', 'Uplifting', 'Contemplative', 'Darkly comic', 'Quietly defiant',
  ],
  settings: [
    // Modern urban
    'Crowded city apartment district',
    'Congested downtown commercial quarter',
    'Late-night market district',
    'Industrial factory zone',
    'Cargo port and docklands',
    'Busy transit and taxi hub neighborhood',
    'Downtown hotel and nightlife strip',
    // Nature and regional
    'Misty highland mountain-pass region',
    'Jade and mining border town',
    'Snow-fed valley foothills',
    'Deep forest river basin',
    'Coastal archipelago',
    'Ancient walled old town',
    // Action, thriller, and science fiction
    'Militarized border checkpoint zone',
    'Remote mountain valley outpost',
    'Blacked-out major city',
    'Abandoned industrial ruins',
    'Cut-off coastal island',
    'Surveillance-heavy future city',
    // Fictional historical-era inspired
    'Ancient river-kingdom capital',
    'Early-1900s colonial-era port city',
    'Wartime railway corridor and frontier town',
    'Mid-century post-war old quarter',
  ],
  conflicts: [
    'Heist', 'Rivalry', 'Sabotage', 'Survival race', 'Betrayal',
    'Rescue', 'Rebellion', 'Negotiation', 'Fraud exposure', 'Turf dispute',
    'Neighborhood gossip and reputation pressure',
    'Family honor and saving face',
    'Elder versus youth clash',
    'Social obligation and reluctance to refuse (ar-nar)',
    'Karmic debt and superstition',
  ],
} as const;

export const TITLE_STYLES = [
  "single noun",
  "verb phrase",
  "place or time",
  "possessive name",
  "number + noun",
] as const;

function buildStage1SeedLine(): string {
  const choose = <T,>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];
  return `Creative seed (inspiration only): Genre: ${choose(STAGE1_SEED_POOLS.genres)}; Tone: ${choose(STAGE1_SEED_POOLS.tones)}; Setting: ${choose(STAGE1_SEED_POOLS.settings)}; Conflict: ${choose(STAGE1_SEED_POOLS.conflicts)}.`;
}

function premiseSlice(value: string): string {
  return value.trim().slice(0, PREMISE_SLICE_LENGTH);
}

/** Keeps the newest five accepted and rejected premises, independently, in FIFO order. */
export function normalizeStage1AvoidRecent(
  history?: Stage1AvoidRecent
): Stage1AvoidRecent {
  return {
    accepted: (history?.accepted ?? []).map(premiseSlice).filter(Boolean).slice(-AVOID_RECENT_LIMIT),
    rejected: (history?.rejected ?? []).map(premiseSlice).filter(Boolean).slice(-AVOID_RECENT_LIMIT),
  };
}

/** Appends a decision and evicts the oldest item when its bucket exceeds five entries. */
export function appendStage1AvoidRecent(
  history: Stage1AvoidRecent | undefined,
  decision: 'accepted' | 'rejected',
  premise: string
): Stage1AvoidRecent {
  const next = normalizeStage1AvoidRecent(history);
  const value = premiseSlice(premise);
  if (value) next[decision] = [...next[decision], value].slice(-AVOID_RECENT_LIMIT);
  return next;
}

export function buildStage1IdeaPrompt(input: Stage1IdeaInput): string {
  if (!Number.isInteger(input.target_chapters) || input.target_chapters < 1) {
    throw new Stage1IdeaValidationError('target_chapters must be a positive integer.');
  }
  const history = normalizeStage1AvoidRecent(input.avoid_recent);
  const hasUserHint = Boolean(input.user_hint?.trim());
  return [
    'Generate exactly ONE original story idea. Keep the story core in English.',
    `Target chapter count: ${input.target_chapters}.`,
    hasUserHint
      ? `User hint (preserve its meaning; it may be Burmese): ${input.user_hint!.trim()}`
      : buildStage1SeedLine(),
    ...(!hasUserHint ? [
      `Title style: ${TITLE_STYLES[Math.floor(Math.random() * TITLE_STYLES.length)]}.`,
    ] : []),
    'Character naming (always apply): If the user hint explicitly supplies a character name, preserve that name exactly as written, including spelling and spacing. For every character not explicitly named in the hint, choose a natural Myanmar name in English spelling, generally 2-3 syllables (for example, Min Htet, Thiri May, Zaw Lin, Aye Chan, Kyaw Zin, or Hnin Wai; do not reuse these examples); avoid bare single-syllable names unless the user supplied them. If the hint supplies no character name, choose the protagonist name yourself. Do not invent honorifics as part of the canonical name.',
    ...(!hasUserHint ? [
      "Story guardrail: Avoid cliché English names (Mara, Elara, Nura, Lyra, Kael, Ruth, Marta), titles starting with 'The Last', defaulting to melancholic tone, or missing/dead family member + buried truth plots. Adapt the setting with subtle, varied Myanmar-inspired geography, atmosphere, or everyday details.",
    ] : []),
    'Avoid repeating these accepted premises: ' + (history.accepted.join(' | ') || 'none'),
    'Do not repeat these rejected premises: ' + (history.rejected.join(' | ') || 'none'),
    'Return one JSON object only, with exactly these six non-empty string fields:',
    '{"title":"...","genre_tone":"...","setting":"...","hook":"...","premise":"...","stakes":"..."}',
    'Do not include Markdown fences, alternatives, or explanatory text.',
  ].filter(Boolean).join('\n');
}

function stripCodeFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^\`\`\`(?:json)?\s*([\s\S]*?)\s*\`\`\`$/i);
  return (fenced ? fenced[1] : trimmed).trim();
}

/** Extracts the outermost JSON array from a response that may include surrounding prose. */
function extractJsonArray(text: string): unknown {
  const firstArrayStart = text.indexOf('[');
  const lastArrayEnd = text.lastIndexOf(']');
  if (firstArrayStart === -1 || lastArrayEnd < firstArrayStart) {
    throw new SyntaxError('No JSON array found in response.');
  }
  return JSON.parse(text.slice(firstArrayStart, lastArrayEnd + 1));
}

/** Extracts the outermost JSON object from text that may include surrounding prose. */
function extractJsonObject(text: string): unknown {
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace < firstBrace) {
    throw new SyntaxError('No JSON object found in response.');
  }
  return JSON.parse(text.slice(firstBrace, lastBrace + 1));
}

/** Zero-token structural validator: remove an optional fence, JSON.parse, then check six strings. */
export function validateStage1IdeaJson(raw: string): Stage1Idea {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch (originalParseError) {
    try {
      parsed = extractJsonObject(stripCodeFence(raw));
    } catch {
      throw new Stage1IdeaJsonParseError('Stage 1 returned broken JSON.', { cause: originalParseError });
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Stage1IdeaValidationError('Stage 1 JSON must be a single object.');
  }
  const record = parsed as Record<string, unknown>;
  const missing = STAGE1_IDEA_FIELDS.filter(
    (field) => typeof record[field] !== 'string' || !(record[field] as string).trim()
  );
  if (missing.length) {
    throw new Stage1IdeaValidationError(`Stage 1 JSON has missing or empty string fields: ${missing.join(', ')}.`);
  }
  return Object.fromEntries(STAGE1_IDEA_FIELDS.map((field) => [field, (record[field] as string).trim()])) as Stage1Idea;
}


/** Normalize compact hook history while preserving FIFO order and legacy string[] input. */
export function normalizeStage1HookAvoidRecent(
  history?: Stage1HookAvoidRecent
): Required<Stage1CompactAvoidRecent> {
  const clean = (values: string[] = []) => values
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(-HOOK_AVOID_RECENT_LIMIT);
  if (Array.isArray(history)) {
    return { titles: clean(history), names: [], motifs: [] };
  }
  const record = history as Stage1CompactAvoidRecent & Partial<Stage1AvoidRecent> | undefined;
  return {
    titles: clean(record?.titles ?? record?.accepted ?? []),
    names: clean(record?.names ?? []),
    motifs: clean(record?.motifs ?? record?.rejected ?? []),
  };
}

function normalizeMatchText(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const MATCH_FILLER_WORDS = new Set(['in','the','of','at','on','and','a','an']);
function significantTokens(value: string): string[] {
  return normalizeMatchText(value).split(/\s+/).filter((token) => token && !MATCH_FILLER_WORDS.has(token));
}
function hasSignificantTokenCoverage(candidate: string, selected: string): boolean {
  const actual = new Set(significantTokens(candidate)); const expected = significantTokens(selected);
  return expected.length > 0 && expected.every((token) => actual.has(token));
}
function normalizedTitle(value: string): string {
  return value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function hookMatchesRecent(hook: Stage1Hook, avoidRecent?: Stage1HookAvoidRecent): boolean {
  const history = normalizeStage1HookAvoidRecent(avoidRecent);
  const haystacks = [hook.title, hook.location, hook.protagonist_name, hook.hook]
    .map(normalizeMatchText);
  const terms = [...history.titles, ...history.names, ...history.motifs]
    .map(normalizeMatchText)
    .filter(Boolean);
  return terms.some((term) => haystacks.some((value) => ` ${value} `.includes(` ${term} `)));
}

/** Selects the first clean hook and exposes deterministic selection diagnostics. */
export function selectStage1Hook(
  hooks: Stage1Hook[],
  avoidRecent?: Stage1HookAvoidRecent
) {
  if (!hooks.length) throw new Stage1IdeaValidationError('Stage 1 hook list is empty.');
  const cleanIndex = hooks.findIndex((hook) => !hookMatchesRecent(hook, avoidRecent));
  const fallbackUsed = cleanIndex === -1;
  const selectedIndex = fallbackUsed ? 0 : cleanIndex;
  return {
    selectedHook: hooks[selectedIndex],
    selectedIndex,
    skippedHookIds: hooks.slice(0, selectedIndex).map((hook) => hook.id),
    fallbackUsed,
    reason: fallbackUsed
      ? 'All hooks matched avoid_recent; required hooks[0] fallback selected.'
      : 'Selected first hook with no token-boundary match against recent titles, names, or motifs.',
  };
}

/** Backward-compatible hook-only selector. */
export function pickBestStage1Hook(
  hooks: Stage1Hook[],
  avoidRecent?: Stage1HookAvoidRecent
): Stage1Hook {
  return selectStage1Hook(hooks, avoidRecent).selectedHook;
}

export function buildStage1HooksPrompt(input: Stage1HooksInput): string {
  if (!Number.isInteger(input.target_chapters) || input.target_chapters < 1) {
    throw new Stage1IdeaValidationError('target_chapters must be a positive integer.');
  }
  const history = normalizeStage1HookAvoidRecent(input.avoid_recent);
  return [
    'Generate exactly FIVE distinct short story hooks for a Myanmar-inspired story development pipeline.',
    'English-only output lock: Write every hook field in English only; never output Burmese script. Burmese user_hint input is allowed and its meaning must be preserved. Transliterate any character names written in Burmese script into natural English spelling and use that spelling consistently across all hook fields.',

    `Target story length: ${input.target_chapters} chapters.`,
    ...(input.user_hint?.trim() ? [`User hint (preserve meaning, may be Burmese): ${input.user_hint.trim()}`] : []),
    'All five candidates MUST use mutually different genres, settings/locations, protagonist names, and core conflicts.',
    'Prefer varied geography and non-waterfront locations; do not default to ports, rivers, harbors, lanterns, or tea stalls.',
    "Avoid defaulting to ledger, archive, records-clerk, or water-rights plots.",
    "Choose protagonist names according to the setting: for Myanmar or unspecified settings, use natural Myanmar personal names in English spelling, generally 2-3 syllables; for clearly non-Myanmar settings, use clean personal names appropriate to that setting's region and culture. Avoid bare single-syllable names unless explicitly supplied.",
    'Keep protagonist_name as a clean personal name only; do not add honorifics or titles such as U, Daw, Ko, Ma, or Maung. Preserve explicitly supplied Latin-script names exactly. For names supplied in Burmese script, transliterate to natural English spelling while preserving the person’s identity and pronunciation; use that same English spelling consistently in every hook field. Do not infer a character\'s ethnicity from geography or attach an ethnicity-specific honorific solely from the location.',
    'Include active physical obstacles and observable actions, not just paperwork or secret files.',
    'Each hook must be 1-2 concise sentences and describe a specific protagonist, goal, obstacle, and consequence.',
    `Avoid recent titles: ${history.titles.join(' | ') || 'none'}.`,
    `Avoid recent protagonist names: ${history.names.join(' | ') || 'none'}.`,
    `Avoid recent motifs: ${history.motifs.join(' | ') || 'none'}.`,
    'Return exactly five objects with unique IDs H1, H2, H3, H4, H5 in any order.',
    '[{"id":"H1","title":"...","genre":"...","location":"...","protagonist_name":"...","hook":"..."}, ...]',
    'Include all six required fields; harmless additional metadata fields may be present.',
  ].join('\n');
}

/** Parse and locally enforce five candidates, stable IDs, and distinct protagonists. */
export function validateStage1HooksJson(raw: string): Stage1HookList {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch (directParseError) {
    try {
      parsed = extractJsonArray(stripCodeFence(raw));
    } catch {
      throw new Stage1IdeaJsonParseError('Stage 1 Call A returned broken JSON.', { cause: directParseError });
    }
  }
  if (!Array.isArray(parsed) || parsed.length !== 5) throw new Stage1IdeaValidationError('Stage 1 Call A must return exactly five hook objects.');
  const fields = ['id','title','genre','location','protagonist_name','hook'] as const;
  const hooks = parsed.map((item,index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Stage1IdeaValidationError(`Stage 1 hook at index ${index} must be an object.`);
    const record=item as Record<string,unknown>;
    for(const field of fields) if(typeof record[field]!=='string'||!(record[field] as string).trim()) throw new Stage1IdeaValidationError(`Stage 1 hook at index ${index} has an empty or invalid ${field}.`);
    return Object.fromEntries(fields.map(field=>[field,(record[field] as string).trim()])) as unknown as Stage1Hook;
  });
  const ids=hooks.map(h=>h.id);
  if(new Set(ids).size!==5||ids.some(id=>!/^H[1-5]$/.test(id))||['H1','H2','H3','H4','H5'].some(id=>!ids.includes(id))) throw new Stage1IdeaValidationError('Stage 1 hook IDs must be unique H1 through H5.');
  const names=hooks.map(h=>normalizeMatchText(h.protagonist_name));
  if(new Set(names).size!==5) throw new Stage1IdeaValidationError('Stage 1 hooks must have five distinct protagonist_name values.');
  const warnings:string[]=[];
  for(const field of ['genre','location'] as const){
    const values=hooks.map(h=>normalizeMatchText(h[field]));
    for(let i=0;i<values.length;i++)for(let j=i+1;j<values.length;j++){
      const left=new Set(values[i].split(' ').filter(Boolean)),right=new Set(values[j].split(' ').filter(Boolean));
      const overlap=[...left].filter(token=>right.has(token)).length;
      if(overlap>0&&overlap/Math.min(left.size,right.size)>=0.6)warnings.push(`Hooks ${hooks[i].id} and ${hooks[j].id} have broad ${field} overlap.`);
    }
  }
  const sorted=hooks.sort((x,y)=>Number(x.id.slice(1))-Number(y.id.slice(1))) as Stage1HookList;
  sorted.warnings=[...new Set(warnings)]; return sorted;
}

/** Call A: exactly one provider request; provider/parser errors are surfaced without retries. */
export async function generateStage1Hooks(
  input: Stage1HooksInput,
  generateRaw: (prompt: string) => Promise<string>
): Promise<Stage1Hook[]> {
  const prompt = buildStage1HooksPrompt(input);
  let raw: string;
  try {
    raw = await generateRaw(prompt);
  } catch (error) {
    throw Object.assign(new Error(String((error as Error)?.message ?? error)), {
      bucket: classifyStage1IdeaError(error),
      stage: 'call_a',
      cause: error,
    });
  }
  return validateStage1HooksJson(raw);
}

export function buildStage1HookExpansionPrompt(
  selectedHook: Stage1Hook,
  targetChapters = 1
): string {
  if (!Number.isInteger(targetChapters) || targetChapters < 1) {
    throw new Stage1IdeaValidationError('target_chapters must be a positive integer.');
  }
  return [
    'Expand the selected story hook into one complete, coherent story idea.',
    'English-only output lock: Write all six output fields in English only; never output Burmese script. Preserve the selected hook meaning and protagonist identity, using natural English transliteration for any name that originated in Burmese script.',
    'Treat the selected hook as locked canon: preserve its title, genre, location, protagonist name, and central conflict.',
    `Target chapter count: ${targetChapters}.`,
    `Selected hook: ${JSON.stringify(selectedHook)}`,
    'Return exactly one JSON object with exactly six non-empty string fields:',
    '{"title":"...","genre_tone":"...","setting":"...","hook":"...","premise":"...","stakes":"..."}',
    'The title must preserve the selected title; genre_tone must preserve its genre; setting must include its location; hook must include the protagonist name and preserve the central conflict accurately, using natural wording if needed.',
    'Premise must expand the hook into a causal story arc for the target chapter count. Stakes must state concrete consequences.',
    'Do not invent details that contradict the selected hook. No Markdown fences or explanatory text.',
  ].join('\n');
}

/** Call B: exactly one provider request followed by the existing six-field validator. */
export async function expandStage1Hook(
  selectedHook: Stage1Hook,
  generateRaw: (prompt: string) => Promise<string>,
  targetChapters = 1
): Promise<Stage1Idea> {
  const prompt = buildStage1HookExpansionPrompt(selectedHook, targetChapters);
  let raw: string;
  try {
    raw = await generateRaw(prompt);
  } catch (error) {
    throw Object.assign(new Error(String((error as Error)?.message ?? error)), {
      bucket: classifyStage1IdeaError(error),
      stage: 'call_b',
      cause: error,
    });
  }
  try {
    const idea = validateStage1IdeaJson(raw);
    if (normalizedTitle(idea.title) !== normalizedTitle(selectedHook.title)) throw new Stage1IdeaValidationError('Stage 1 Call B title must preserve the selected hook title.');
    if (!hasSignificantTokenCoverage(idea.genre_tone, selectedHook.genre)) throw new Stage1IdeaValidationError('Stage 1 Call B genre_tone must preserve the selected hook genre.');
    if (!hasSignificantTokenCoverage(idea.setting, selectedHook.location)) throw new Stage1IdeaValidationError('Stage 1 Call B setting must preserve the selected hook location.');
    if (!normalizeMatchText(idea.hook).includes(normalizeMatchText(selectedHook.protagonist_name))) {
      throw new Stage1IdeaValidationError('Stage 1 Call B hook must preserve the selected protagonist and conflict.');
    }
    return idea;
  } catch (error) {
    const originalMessage = String((error as Error)?.message ?? error);
    const fieldMatch = originalMessage.match(/(?:fields?:\\s*)([a-z_]+)/i) ??
      originalMessage.match(/Call B ([a-z_]+)/i);
    const field = fieldMatch?.[1] ?? 'response';
    const rawResponse = raw
      .replace(/Bearer\\s+[^\\s,;]+/gi, 'Bearer [REDACTED]')
      .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\\s*[:=]\\s*["']?)[^"'\\s,}]+/gi, '$1[REDACTED]')
      .replace(/\\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\\b/gi, '[REDACTED]');
    const diagnostics: Stage1IdeaValidationDiagnostics = {
      stage: 'call_b',
      field,
      selectedProtagonist: selectedHook.protagonist_name,
      selectedHookText: selectedHook.hook,
      rawResponse,
      originalMessage,
    };
    if (error instanceof Stage1IdeaValidationError || error instanceof Stage1IdeaJsonParseError) {
      error.diagnostics = diagnostics;
      throw error;
    }
    throw new Stage1IdeaValidationError(originalMessage, diagnostics);
  }
}

export function classifyStage1IdeaError(error: unknown): Stage1IdeaErrorBucket {
  const candidate = error as { status?: unknown; statusCode?: unknown; code?: unknown; message?: unknown } | null;
  const message = String(candidate?.message ?? error ?? '').toLowerCase();
  if (/safety|blocked prompt|content policy|harmful content/.test(message)) return 'safety_block';
  if (/daily quota|quota exceeded|resource_exhausted|per-day limit/.test(message)) return 'daily_quota';
  if (candidate?.status === 429 || candidate?.statusCode === 429 || /rate limit|too many requests/.test(message)) {
    return '429_rate_limit';
  }
  return 'network_error';
}

/** Retries once only when JSON syntax is broken; provider errors and schema defects are never retried. */
export async function generateStage1Idea(
  generateRaw: () => Promise<string>
): Promise<Stage1Idea> {
  let raw: string;
  try {
    raw = await generateRaw();
  } catch (error) {
    throw Object.assign(new Error(String((error as Error)?.message ?? error)), {
      bucket: classifyStage1IdeaError(error),
      cause: error,
    });
  }

  try {
    return validateStage1IdeaJson(raw);
  } catch (error) {
    if (!(error instanceof Stage1IdeaJsonParseError)) throw error;
  }

  try {
    raw = await generateRaw();
  } catch (error) {
    throw Object.assign(new Error(String((error as Error)?.message ?? error)), {
      bucket: classifyStage1IdeaError(error),
      cause: error,
    });
  }
  return validateStage1IdeaJson(raw);
}
