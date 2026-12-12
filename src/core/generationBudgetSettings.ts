import type { GenerationBudgetSettings } from './types';

export function createDefaultGenerationBudgetSettings(): GenerationBudgetSettings {
  return {
    target_chapter_length_words: 1500,
    output_token_budget: 6144,
    context_budget_tokens: 18000,
    streaming_speed: 'fast',
    retry_policy: 'standard',
    auto_chunk_long_chapters: true,
  };
}

export const DEFAULT_GENERATION_BUDGET_SETTINGS: GenerationBudgetSettings =
  createDefaultGenerationBudgetSettings();

export function normalizeGenerationBudgetSettings(
  raw?: Partial<GenerationBudgetSettings> | null
): GenerationBudgetSettings {
  const def = createDefaultGenerationBudgetSettings();
  if (!raw) return def;
  const words = Number(raw.target_chapter_length_words);
  const outTokens = Number(raw.output_token_budget);
  const ctxTokens = Number(raw.context_budget_tokens);
  return {
    target_chapter_length_words:
      Number.isFinite(words) && words >= 300 && words <= 15000
        ? Math.round(words)
        : def.target_chapter_length_words,
    output_token_budget:
      Number.isFinite(outTokens) && outTokens >= 1024 && outTokens <= 65536
        ? Math.round(outTokens)
        : def.output_token_budget,
    context_budget_tokens:
      Number.isFinite(ctxTokens) && ctxTokens >= 2000 && ctxTokens <= 200000
        ? Math.round(ctxTokens)
        : def.context_budget_tokens,
    streaming_speed:
      raw.streaming_speed === 'instant' ||
      raw.streaming_speed === 'fast' ||
      raw.streaming_speed === 'normal' ||
      raw.streaming_speed === 'slow'
        ? raw.streaming_speed
        : def.streaming_speed,
    retry_policy:
      raw.retry_policy === 'standard' ||
      raw.retry_policy === 'conservative' ||
      raw.retry_policy === 'no_retry'
        ? raw.retry_policy
        : def.retry_policy,
    auto_chunk_long_chapters:
      typeof raw.auto_chunk_long_chapters === 'boolean'
        ? raw.auto_chunk_long_chapters
        : def.auto_chunk_long_chapters,
  };
}
