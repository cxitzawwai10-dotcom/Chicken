import { evaluateChapterBudget } from './apiBudgetEngine';
import { normalizeGenerationBudgetSettings } from './generationBudgetSettings';
import type { ChapterChunkState, NovelProject } from './types';

function isoNow(): string {
  return new Date().toISOString();
}

export function planChapterChunks(
  project: NovelProject,
  chapterId: string,
  chunkCountOverride?: number
): ChapterChunkState[] {
  const outline =
    project.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    project.chapter_outline.find((c) => c.chapter_id === chapterId);

  const settings = normalizeGenerationBudgetSettings(project.generation_budget_settings);
  const budget = evaluateChapterBudget({
    promptText: JSON.stringify(outline ?? {}),
    outline,
    settings,
  });

  const totalChunks =
    typeof chunkCountOverride === 'number' && chunkCountOverride >= 1
      ? Math.min(6, Math.max(1, Math.round(chunkCountOverride)))
      : budget.shouldSplitIntoChunks
      ? budget.recommendedChunkCount
      : 1;

  const ts = isoNow();
  const plannedParts = outline?.planned_parts ?? [];
  const keyEvents = outline?.key_events ?? [];

  return Array.from({ length: totalChunks }, (_, idx) => {
    const partMatch = plannedParts[idx];
    const eventMatch = keyEvents[idx];
    return {
      chunk_index: idx + 1,
      total_chunks: totalChunks,
      title:
        partMatch?.title ||
        (totalChunks === 1
          ? outline?.title || `Chapter ${outline?.chapter_number ?? 1}`
          : `${outline?.title || 'Chapter'} · Chunk ${idx + 1}/${totalChunks}`),
      narrative_focus:
        partMatch?.narrative_objective ||
        eventMatch ||
        outline?.objective ||
        'Continue chapter progression sequentially.',
      status: 'pending' as const,
      prose_text: '',
      summary: '',
      ending_state: '',
      estimated_tokens: Math.ceil(budget.estimatedOutputTokens / totalChunks),
      output_tokens: null,
      error_message: null,
      updated_at: ts,
    };
  });
}
