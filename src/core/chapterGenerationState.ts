import { validateBlueprintPointerIntegrity } from './blueprintHash';
import type { ChapterChunkState, NovelProject } from './types';

function isoNow(): string {
  return new Date().toISOString();
}

export function canGenerateSingleChapter(
  project: NovelProject,
  chapterId: string,
  mode: 'generate' | 'revise' | 'rewrite' | 'regenerate' = 'generate'
): { allowed: boolean; reason?: string } {
  if (project.production_mode === 'direct_video') {
    return {
      allowed: false,
      reason: 'Direct Video Mode does not generate novel prose. Continue from the approved Blueprint to Process 02 Cinematic Production.',
    };
  }
  const bp = project.story_blueprint;
  if (!bp) {
    return {
      allowed: false,
      reason: 'Story Blueprint must be generated and explicitly approved before generating any chapter prose.',
    };
  }
  if (bp.migration_review_required) {
    return {
      allowed: false,
      reason:
        'Migrated Story Blueprint requires user review and explicit approval before generating chapters.',
    };
  }
  const integrity = validateBlueprintPointerIntegrity(bp);
  if (!integrity.ok || !integrity.hasApprovedCanon || !integrity.resolvedVersion) {
    return {
      allowed: false,
      reason:
        integrity.reason ||
        `Story Blueprint is currently "${bp.status}". Approve the Story Blueprint before writing chapters.`,
    };
  }

  const outline = integrity.resolvedVersion.chapter_outlines.find(
    (o) => o.chapter_id === chapterId
  );
  if (!outline) {
    return {
      allowed: false,
      reason: `Chapter "${chapterId}" was not found in the approved Story Blueprint.`,
    };
  }

  if (
    project.active_job &&
    project.active_job.status === 'running' &&
    project.active_job.chapter_id !== chapterId
  ) {
    return {
      allowed: false,
      reason: `Another chapter (${project.active_job.chapter_id}) is currently generating. Wait for it to finish or pause/cancel first.`,
    };
  }

  if (mode === 'generate' && outline.chapter_number > 1) {
    const prevChapter = project.chapters.find(
      (c) => c.chapter_number === outline.chapter_number - 1
    );
    const prevApproved =
      prevChapter &&
      (prevChapter.approval_status === 'approved' ||
        prevChapter.chapter_lifecycle_status === 'APPROVED');
    if (!prevApproved) {
      return {
        allowed: false,
        reason: `Chapter ${outline.chapter_number - 1} must be approved and committed to Continuity Memory before generating Chapter ${outline.chapter_number}.`,
      };
    }
  }

  return { allowed: true };
}

export function markChapterGenerationInterruptedOrFailed(
  project: NovelProject,
  chapterId: string,
  status: 'PAUSED' | 'CANCELLED' | 'FAILED',
  message: string,
  partialChunks?: ChapterChunkState[]
): NovelProject {
  const next = structuredClone(project);
  const ts = isoNow();
  const outline =
    next.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    next.chapter_outline.find((c) => c.chapter_id === chapterId);

  let chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    chapter = {
      chapter_id: chapterId,
      chapter_number: outline?.chapter_number ?? 1,
      title: outline?.title ?? `Chapter ${chapterId}`,
      objective: outline?.objective ?? '',
      status: 'in_progress',
      approval_status: 'not_required',
      parts: [],
      chapter_summary: '',
      chapter_ending: '',
      approved_version_id: null,
      approved_at: null,
      versions: [],
      chunks: [],
    };
    next.chapters.push(chapter);
  }

  // Never erase existing approved prose/parts if re-generation failed
  chapter.chapter_lifecycle_status = status;
  chapter.last_generation_error = message;
  if (partialChunks && partialChunks.length > 0) {
    chapter.chunks = structuredClone(partialChunks);
  }

  if (next.active_job && next.active_job.chapter_id === chapterId) {
    next.active_job = {
      ...next.active_job,
      status: status === 'PAUSED' ? 'paused' : status === 'CANCELLED' ? 'cancelled' : 'failed',
      error_message: message,
      updated_at: ts,
    };
  }
  next.workflow.generation_status = status === 'FAILED' ? 'failed' : status === 'PAUSED' ? 'interrupted' : 'idle';
  next.project.updated_at = ts;
  return next;
}
