import {
  approveStoryBlueprintTransaction,
} from './blueprintEngine';
import {
  approveSingleChapterTransaction,
} from './chapterGenerationEngine';
import {
  runNovelCreationPipeline,
  runSingleChapterPipeline,
  type AutomatedPipelineOptions,
  type AutomatedPipelineResult,
} from './autoPipeline';
import type { NovelProject } from './types';

/**
 * Test-only helper that drives the full V5 Process 01 lifecycle explicitly step by step:
 * 1. Generate Full Story Blueprint & All Chapter Outlines (stops with 0 prose).
 * 2. Explicitly approve the Story Blueprint.
 * 3. Generate & explicitly approve each chapter ONE at a time in order.
 */
export async function runV5BlueprintAndChaptersSequentially(
  initialProject: NovelProject,
  options: AutomatedPipelineOptions = {}
): Promise<AutomatedPipelineResult> {
  const bpRes = await runNovelCreationPipeline(initialProject, options);
  if (!bpRes.awaitingBlueprintApproval && !bpRes.awaitingUserApproval) {
    return bpRes;
  }

  let current = approveStoryBlueprintTransaction(bpRes.project);
  const outlines = (
    current.story_blueprint?.chapter_outlines ?? current.chapter_outline
  )
    .slice()
    .sort((a, b) => a.chapter_number - b.chapter_number);

  for (const outline of outlines) {
    const chRes = await runSingleChapterPipeline(current, {
      ...options,
      chapterId: outline.chapter_id,
      mode: 'generate',
    });
    current = chRes.project;
    if (!chRes.completed) {
      return {
        ...chRes,
        project: current,
      };
    }
    current = approveSingleChapterTransaction(current, outline.chapter_id);
  }

  return {
    project: current,
    completed: false,
    awaitingUserApproval: true,
    paused: false,
    cancelled: false,
    checkpoint: current.process_architecture?.process_01_run?.checkpoint ?? null,
  };
}
