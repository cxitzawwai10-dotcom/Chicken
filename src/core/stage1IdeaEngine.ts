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

export interface Stage1IdeaInput {
  target_chapters: number;
  user_hint?: string;
  avoid_recent?: Stage1AvoidRecent;
}

export class Stage1IdeaJsonParseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'Stage1IdeaJsonParseError';
  }
}

export class Stage1IdeaValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'Stage1IdeaValidationError';
  }
}

const PREMISE_SLICE_LENGTH = 120;
const AVOID_RECENT_LIMIT = 5;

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
    ...(!hasUserHint ? [
      "Guardrail: Use natural, varied Myanmar character names in English spelling (e.g., Aung, Thiri, Htet, Nandar, Zaw, Phyo, Su, and other everyday Myanmar names; do not repeat the examples). Avoid cliché English names (Mara, Elara, Nura, Lyra, Kael, Ruth, Marta), titles starting with 'The Last', defaulting to melancholic tone, or missing/dead family member + buried truth plots. Adapt the seed setting with subtle, varied Myanmar-inspired geography, atmosphere, or everyday details.",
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

/** Zero-token structural validator: remove an optional fence, JSON.parse, then check six strings. */
export function validateStage1IdeaJson(raw: string): Stage1Idea {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stripCodeFence(raw));
  } catch (error) {
    throw new Stage1IdeaJsonParseError('Stage 1 returned broken JSON.', { cause: error });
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
