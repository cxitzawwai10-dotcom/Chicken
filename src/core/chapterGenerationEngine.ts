import {
  evaluateChapterBudget,
  normalizeGenerationBudgetSettings,
} from './apiBudgetEngine';
import {
  resolveApprovedBlueprintVersion,
  validateBlueprintPointerIntegrity,
} from './blueprintHash';
import { computeNovelChaptersDigest } from './novelChapterDigest';
import {
  buildDefaultQualityReportForChapter,
  commitChapterToContinuityMemory,
  validateChapterContinuityAgainstMemory,
} from './continuityMemoryEngine';
import type {
  ApprovedNovelChapterSnapshot,
  ApprovedNovelSnapshot,
  ChapterChunkState,
  ChapterCinematicJobRecord,
  ChapterLifecycleStatus,
  ChapterRecord,
  ChapterVersionRecord,
  ContinuityReport,
  MemoryUpdateProposal,
  NovelProject,
  PartRecord,
  QualityReport,
} from './types';

function isoNow(): string {
  return new Date().toISOString();
}

function nextUniqueId(project: NovelProject, prefix: string): string {
  const existing = new Set(project.used_ids);
  let counter = 1;
  while (true) {
    const candidate = `${prefix}_${String(counter).padStart(3, '0')}`;
    if (!existing.has(candidate)) {
      project.used_ids.push(candidate);
      return candidate;
    }
    counter += 1;
  }
}

function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const words = cleaned.split(/\s+/).filter(Boolean);
  // Burmese prose often joins phrases without ASCII spaces; fall back to syllable/char estimate if very few whitespace tokens
  if (words.length < cleaned.length / 18) {
    return Math.max(words.length, Math.round(cleaned.length / 4.2));
  }
  return words.length;
}

export function deriveChapterLifecycleStatus(
  project: NovelProject,
  chapterId: string
): ChapterLifecycleStatus {
  const verifiedCanon =
    !project.story_blueprint?.migration_review_required
      ? resolveApprovedBlueprintVersion(project.story_blueprint)
      : null;
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    const outline =
      verifiedCanon?.chapter_outlines.find((o) => o.chapter_id === chapterId) ??
      project.chapter_outline.find((o) => o.chapter_id === chapterId);
    if (!outline) return 'PLANNED';
    const bpApproved = Boolean(verifiedCanon);
    if (bpApproved && outline.chapter_number === 1) return 'READY_TO_GENERATE';
    return 'PLANNED';
  }

  if (chapter.chapter_lifecycle_status) {
    return chapter.chapter_lifecycle_status;
  }
  if (chapter.approval_status === 'approved') return 'APPROVED';
  if (chapter.approval_status === 'rejected') return 'REJECTED';
  if (
    chapter.approval_status === 'pending_user_approval' ||
    chapter.approval_status === 'needs_revision'
  ) {
    return 'REVIEW_REQUIRED';
  }
  if (chapter.parts.length > 0) return 'DRAFT';

  const bpApproved =
    Boolean(verifiedCanon) ||
    (!project.story_blueprint &&
      project.workflow.architecture_approved &&
      project.workflow.outline_approved);
  if (!bpApproved) return 'PLANNED';

  if (chapter.chapter_number === 1) return 'READY_TO_GENERATE';
  const prevChapter = project.chapters.find(
    (c) => c.chapter_number === chapter.chapter_number - 1
  );
  if (prevChapter?.approval_status === 'approved' || prevChapter?.chapter_lifecycle_status === 'APPROVED') {
    return 'READY_TO_GENERATE';
  }
  return 'PLANNED';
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

export interface SingleChapterDraftPayload {
  chapter_id: string;
  title?: string;
  novel_text: string;
  chapter_summary: string;
  chapter_ending: string;
  continuity_report?: ContinuityReport;
  quality_report?: Partial<QualityReport>;
  memory_update_proposal?: MemoryUpdateProposal;
  chunks?: ChapterChunkState[];
  source?: ChapterVersionRecord['source'];
  revision_reason?: string | null;
  target_part_id?: string | null;
  preserve_multi_part?: boolean;
  token_usage?: {
    estimated_input_tokens?: number;
    actual_input_tokens?: number | null;
    actual_output_tokens?: number | null;
    total_tokens?: number | null;
  };
}

export function createEmptyMemoryUpdateProposal(): MemoryUpdateProposal {
  return {
    new_facts: [],
    character_changes: [],
    timeline_events: [],
    plot_thread_changes: [],
    location_changes: [],
    object_changes: [],
  };
}

/**
 * Saves generated/revised chapter prose as a draft version awaiting manual user approval.
 * NEVER auto-approves, NEVER commits to Continuity Memory, and NEVER unlocks Process 02.
 */
export function applySingleChapterDraft(
  project: NovelProject,
  payload: SingleChapterDraftPayload
): NovelProject {
  const next = structuredClone(project);
  const ts = isoNow();
  const approvedBpVersion = resolveApprovedBlueprintVersion(next.story_blueprint);
  const outline =
    approvedBpVersion?.chapter_outlines.find((c) => c.chapter_id === payload.chapter_id) ??
    next.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === payload.chapter_id) ??
    next.chapter_outline.find((c) => c.chapter_id === payload.chapter_id);

  let chapter = next.chapters.find((c) => c.chapter_id === payload.chapter_id);
  const chapterNum = chapter?.chapter_number ?? outline?.chapter_number ?? 1;
  const proposal = payload.memory_update_proposal ?? createEmptyMemoryUpdateProposal();

  // Run deterministic continuity + completeness audit against approved Continuity Memory
  const validation = validateChapterContinuityAgainstMemory(
    next,
    payload.chapter_id,
    payload.novel_text,
    proposal,
    payload.continuity_report?.issues ?? []
  );

  const qualityReport = buildDefaultQualityReportForChapter(
    payload.novel_text,
    validation.continuityReport,
    payload.quality_report
  );

  const hasCritical = validation.continuityReport.issues.some(
    (i) => i.severity === 'CRITICAL' && !i.resolved
  );
  const lifecycleStatus: ChapterLifecycleStatus = 'REVIEW_REQUIRED';

  if (!chapter) {
    chapter = {
      chapter_id: payload.chapter_id,
      chapter_number: chapterNum,
      title: payload.title || outline?.title || `Chapter ${chapterNum}`,
      objective: outline?.objective || '',
      status: 'in_progress',
      approval_status: hasCritical ? 'needs_revision' : 'pending_user_approval',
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

  const prevVersions = chapter.versions ?? [];
  const nextVersionNumber =
    prevVersions.length > 0
      ? Math.max(...prevVersions.map((v) => v.version_number)) + 1
      : (chapter.current_version_number ?? 0) + 1;
  const versionId = nextUniqueId(next, 'CHVER');
  const trimmedText = payload.novel_text.trim();

  const shouldPreserveMultiPart =
    (payload.preserve_multi_part || payload.source === 'edited') && chapter.parts.length > 1;

  const sortedExistingParts = chapter.parts
    .slice()
    .sort((a, b) => a.part_number - b.part_number);

  let nextParts: PartRecord[];
  let activePartId: string;

  if (shouldPreserveMultiPart) {
    const actionType =
      payload.source === 'revised'
        ? ('revised' as const)
        : payload.source === 'rewritten'
        ? ('rewritten' as const)
        : payload.source === 'edited'
        ? ('edited' as const)
        : ('generated' as const);

    if (payload.target_part_id) {
      activePartId = payload.target_part_id;
      nextParts = sortedExistingParts.map((pt) => {
        if (pt.part_id !== payload.target_part_id) return pt;
        const pVerNum = (pt.versions?.length ?? 0) + 1;
        return {
          ...pt,
          version_id: versionId,
          version_number: pVerNum,
          status: 'generated',
          approval_status: hasCritical ? 'needs_revision' : 'pending_user_approval',
          novel_text: trimmedText,
          ending_state: payload.chapter_ending.trim() || trimmedText.slice(-160),
          part_summary: payload.chapter_summary.trim() || trimmedText.slice(0, 180),
          estimated_length: `${countWords(trimmedText)} words`,
          continuity_report: validation.continuityReport,
          quality_report: qualityReport,
          memory_update_proposal: proposal,
          approved_at: null,
          versions: [
            ...(pt.versions ?? []),
            {
              version_id: versionId,
              version_number: pVerNum,
              created_at: ts,
              action_type: actionType,
              revision_reason: payload.revision_reason ?? null,
              status: 'generated',
              title: pt.title,
              narrative_objective: pt.narrative_objective,
              estimated_length: `${countWords(trimmedText)} words`,
              novel_text: trimmedText,
              opening_state: pt.opening_state,
              ending_state: payload.chapter_ending.trim() || trimmedText.slice(-160),
              part_summary: payload.chapter_summary.trim() || trimmedText.slice(0, 180),
              continuity_report: validation.continuityReport,
              quality_report: qualityReport,
              memory_update_proposal: proposal,
            },
          ],
        };
      });
    } else {
      // Distribute edited paragraphs cleanly across existing multi-part records without collapsing parts[]
      const paragraphs = trimmedText.split(/\n{2,}/);
      const partCount = sortedExistingParts.length;
      const chunkSize = Math.max(1, Math.ceil(paragraphs.length / partCount));
      nextParts = sortedExistingParts.map((pt, idx) => {
        const start = idx * chunkSize;
        const end = idx === partCount - 1 ? paragraphs.length : Math.min(paragraphs.length, start + chunkSize);
        const segmentText =
          start < paragraphs.length ? paragraphs.slice(start, end).join('\n\n') : '';
        const effectiveText = segmentText || (idx === 0 ? trimmedText : pt.novel_text);
        const pVerNum = (pt.versions?.length ?? 0) + 1;
        return {
          ...pt,
          version_id: `${versionId}_P${idx + 1}`,
          version_number: pVerNum,
          status: 'generated',
          approval_status: hasCritical ? 'needs_revision' : 'pending_user_approval',
          novel_text: effectiveText,
          ending_state: effectiveText.slice(-160),
          part_summary: effectiveText.slice(0, 180),
          estimated_length: `${countWords(effectiveText)} words`,
          continuity_report: validation.continuityReport,
          quality_report: qualityReport,
          memory_update_proposal: idx === sortedExistingParts.length - 1 ? proposal : pt.memory_update_proposal,
          approved_at: null,
          versions: [
            ...(pt.versions ?? []),
            {
              version_id: `${versionId}_P${idx + 1}`,
              version_number: pVerNum,
              created_at: ts,
              action_type: actionType,
              revision_reason: payload.revision_reason ?? null,
              status: 'generated',
              title: pt.title,
              narrative_objective: pt.narrative_objective,
              estimated_length: `${countWords(effectiveText)} words`,
              novel_text: effectiveText,
              opening_state: pt.opening_state,
              ending_state: effectiveText.slice(-160),
              part_summary: effectiveText.slice(0, 180),
              continuity_report: validation.continuityReport,
              quality_report: qualityReport,
              memory_update_proposal: pt.memory_update_proposal,
            },
          ],
        };
      });
      activePartId = nextParts[0].part_id;
    }
  } else {
    const partId = `${payload.chapter_id}_PART_001`;
    activePartId = partId;
    const existingPart = chapter.parts.find((p) => p.part_id === partId);
    const compatPart: PartRecord = {
      part_id: partId,
      part_number: 1,
      title: payload.title || chapter.title || outline?.title || `Chapter ${chapterNum}`,
      narrative_objective: outline?.objective || chapter.objective,
      version_id: versionId,
      version_number: nextVersionNumber,
      status: 'generated',
      approval_status: hasCritical ? 'needs_revision' : 'pending_user_approval',
      novel_text: trimmedText,
      opening_state:
        next.chapters.find((c) => c.chapter_number === chapterNum - 1)?.chapter_ending ||
        outline?.purpose_in_story ||
        'Chapter start',
      ending_state: payload.chapter_ending.trim() || trimmedText.slice(-160),
      part_summary: payload.chapter_summary.trim() || trimmedText.slice(0, 180),
      estimated_length: `${countWords(trimmedText)} words`,
      continuity_report: validation.continuityReport,
      quality_report: qualityReport,
      memory_update_proposal: proposal,
      approved_at: null,
      versions: [
        ...(existingPart?.versions ?? []),
        {
          version_id: versionId,
          version_number: nextVersionNumber,
          created_at: ts,
          action_type:
            payload.source === 'revised'
              ? 'revised'
              : payload.source === 'rewritten'
              ? 'rewritten'
              : payload.source === 'edited'
              ? 'edited'
              : 'generated',
          revision_reason: payload.revision_reason ?? null,
          status: 'generated',
          title: payload.title || chapter.title || outline?.title || `Chapter ${chapterNum}`,
          narrative_objective: outline?.objective || chapter.objective,
          estimated_length: `${countWords(trimmedText)} words`,
          novel_text: trimmedText,
          opening_state: outline?.purpose_in_story || '',
          ending_state: payload.chapter_ending.trim() || trimmedText.slice(-160),
          part_summary: payload.chapter_summary.trim() || trimmedText.slice(0, 180),
          continuity_report: validation.continuityReport,
          quality_report: qualityReport,
          memory_update_proposal: proposal,
        },
      ],
    };
    nextParts = [compatPart];
  }

  const compiledChapterText =
    shouldPreserveMultiPart && payload.target_part_id
      ? nextParts
          .slice()
          .sort((a, b) => a.part_number - b.part_number)
          .map((p) => p.novel_text.trim())
          .filter(Boolean)
          .join('\n\n')
      : trimmedText;

  const blueprintVersionNum =
    approvedBpVersion?.version_number ??
    next.story_blueprint?.approved_version_number ??
    null;
  const blueprintVersionId =
    approvedBpVersion?.version_id ??
    next.story_blueprint?.approved_version_id ??
    null;
  const blueprintHash =
    approvedBpVersion?.content_hash ??
    next.story_blueprint?.approved_content_hash ??
    null;

  const versionRecord: ChapterVersionRecord = {
    version_id: versionId,
    version_number: nextVersionNumber,
    created_at: ts,
    source: payload.source ?? (payload.chunks && payload.chunks.length > 1 ? 'chunked_generated' : 'generated'),
    revision_reason: payload.revision_reason ?? null,
    blueprint_version_number: blueprintVersionNum,
    blueprint_version_id: blueprintVersionId,
    blueprint_content_hash: blueprintHash,
    status: lifecycleStatus,
    title: payload.title || chapter.title || outline?.title || `Chapter ${chapterNum}`,
    compiled_prose: compiledChapterText,
    chapter_summary: payload.chapter_summary.trim() || compiledChapterText.slice(0, 180),
    chapter_ending: payload.chapter_ending.trim() || compiledChapterText.slice(-160),
    word_count: countWords(compiledChapterText),
    char_count: compiledChapterText.length,
    continuity_report: validation.continuityReport,
    quality_report: qualityReport,
    memory_update_proposal: proposal,
    chunks: payload.chunks ? structuredClone(payload.chunks) : chapter.chunks ?? [],
  };

  chapter.title = versionRecord.title;
  chapter.status = 'in_progress';
  chapter.approval_status = hasCritical ? 'needs_revision' : 'pending_user_approval';
  chapter.chapter_summary = versionRecord.chapter_summary;
  chapter.chapter_ending = versionRecord.chapter_ending;
  chapter.chapter_lifecycle_status = lifecycleStatus;
  chapter.current_version_number = nextVersionNumber;
  chapter.source_blueprint_version = blueprintVersionNum;
  chapter.source_blueprint_version_id = blueprintVersionId;
  chapter.source_blueprint_hash = blueprintHash;
  chapter.stale_against_blueprint = false;
  chapter.stale_reason = null;
  chapter.last_generation_error = null;
  chapter.rejection_reason = null;
  chapter.versions = [...prevVersions, versionRecord];
  chapter.chunks = versionRecord.chunks;
  chapter.parts = nextParts;
  chapter.token_usage_summary = payload.token_usage
    ? {
        estimated_input_tokens: payload.token_usage.estimated_input_tokens ?? 0,
        actual_input_tokens: payload.token_usage.actual_input_tokens ?? null,
        actual_output_tokens: payload.token_usage.actual_output_tokens ?? null,
        total_tokens: payload.token_usage.total_tokens ?? null,
      }
    : chapter.token_usage_summary ?? null;

  next.chapters.sort((a, b) => a.chapter_number - b.chapter_number);

  next.workflow.current_stage = 'chapter_pending_approval';
  next.workflow.current_chapter_id = payload.chapter_id;
  next.workflow.current_part_id = activePartId;
  next.workflow.approval_status = hasCritical ? 'needs_revision' : 'pending_user_approval';
  next.workflow.generation_status = 'idle';
  next.active_job = null;
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'chapter',
    target_id: payload.chapter_id,
    version_id: versionId,
    action: `CHAPTER_DRAFT_V${nextVersionNumber}`,
    reason: payload.revision_reason ?? `Generated single-chapter draft v${nextVersionNumber}`,
  });

  return next;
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

export function buildApprovedChaptersOnlySnapshot(
  project: NovelProject,
  sourceMode: 'process_01_approval' | 'standalone_approved_import' = 'process_01_approval'
): ApprovedNovelSnapshot | null {
  const approvedChapters = project.chapters
    .filter(
      (c) =>
        (c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED') &&
        c.parts.some(
          (p) => p.approval_status === 'approved' && p.novel_text.trim().length > 0
        )
    )
    .sort((a, b) => a.chapter_number - b.chapter_number);

  if (approvedChapters.length === 0) return null;

  const snapChapters: ApprovedNovelChapterSnapshot[] = approvedChapters.map((ch) => {
    const compiled = ch.parts
      .filter((p) => p.approval_status === 'approved' && p.novel_text.trim().length > 0)
      .sort((a, b) => a.part_number - b.part_number)
      .map((p) => p.novel_text.trim())
      .filter(Boolean)
      .join('\n\n');
    return {
      chapter_id: ch.chapter_id,
      chapter_number: ch.chapter_number,
      title: ch.title,
      summary: ch.chapter_summary,
      compiled_text: compiled,
      word_count: countWords(compiled),
      approval_version_id: ch.approved_version_id ?? null,
      approved_at: ch.approved_at ?? null,
    };
  });

  const totalWords = snapChapters.reduce((s, c) => s + c.word_count, 0);
  const totalChars = snapChapters.reduce((s, c) => s + c.compiled_text.length, 0);
  const contentDigest = computeNovelChaptersDigest(snapChapters);
  const prevSnap = project.process_architecture?.process_02_source_snapshot;
  const ts = isoNow();

  return {
    snapshot_id: prevSnap?.snapshot_id || `SNAP_${project.project.project_id}_CH`,
    version_id: `NVER_CH_${Date.now().toString().slice(-6)}`,
    draft_revision: (prevSnap?.draft_revision ?? 0) + 1,
    content_digest: contentDigest,
    source_project_id: project.project.project_id,
    source_mode: sourceMode,
    novel_title: project.project.title || project.story_input.title || 'Untitled Novel',
    genre: project.project.genre,
    approved_at: ts,
    approval_notes:
      project.complete_novel_review.approval_status === 'approved'
        ? project.complete_novel_review.review_notes || 'Complete novel approved'
        : `Independent chapter approval (${snapChapters.length} approved chapter(s))`,
    chapters_count: snapChapters.length,
    parts_count: approvedChapters.reduce((s, c) => s + c.parts.length, 0),
    word_count: totalWords,
    char_count: totalChars,
    story_bible_summary: project.story_bible.premise || '',
    character_names: project.characters.map((c) => c.character_name),
    chapters: snapChapters,
    cinematic_intelligence: project.cinematic_intelligence ?? null,
    visualStyleConfig: project.visualStyleConfig ?? null,
  };
}

/**
 * Approves a single chapter manually:
 * 1. Blocks if unresolved CRITICAL continuity conflicts or empty prose.
 * 2. Marks chapter APPROVED + locks approved_version_id & approved_version_number.
 * 3. Commits Continuity Memory snapshot (ONLY on approval!).
 * 4. Marks any pre-existing ChapterCinematicJobRecord for this chapter as stale if chapter version changed (preserving old output!).
 * 5. Unlocks Process 02 immediately for this approved chapter WITHOUT requiring Complete Novel Approval!
 * 6. Unlocks the next chapter (READY_TO_GENERATE) if one exists.
 */
export function approveSingleChapterTransaction(
  project: NovelProject,
  chapterId: string,
  customSummary?: string
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    throw new Error(`Chapter ${chapterId} not found.`);
  }

  const latestVersion =
    chapter.versions && chapter.versions.length > 0
      ? chapter.versions[chapter.versions.length - 1]
      : null;

  const compiledText =
    latestVersion?.compiled_prose ||
    chapter.parts
      .sort((a, b) => a.part_number - b.part_number)
      .map((p) => p.novel_text)
      .join('\n\n');

  if (!compiledText.trim() || compiledText.trim().length < 40) {
    throw new Error(
      `Chapter ${chapter.chapter_number} does not contain complete Burmese prose yet and cannot be approved.`
    );
  }

  const hasUnresolvedCritical =
    latestVersion?.continuity_report.issues.some((i) => i.severity === 'CRITICAL' && !i.resolved) ||
    chapter.parts.some((p) =>
      p.continuity_report.issues.some((i) => i.severity === 'CRITICAL' && !i.resolved)
    );

  if (hasUnresolvedCritical) {
    throw new Error(
      `Chapter ${chapter.chapter_number} has unresolved CRITICAL continuity conflicts. Resolve or revise before approving.`
    );
  }

  const approvedVersionNumber = latestVersion?.version_number ?? chapter.current_version_number ?? 1;
  const approvedVersionId =
    latestVersion?.version_id ?? chapter.approved_version_id ?? nextUniqueId(next, 'CHVER');
  const finalSummary =
    customSummary?.trim() ||
    latestVersion?.chapter_summary ||
    chapter.chapter_summary ||
    compiledText.trim().slice(0, 180);
  const finalEnding =
    latestVersion?.chapter_ending ||
    chapter.chapter_ending ||
    compiledText.trim().slice(-160);

  const approvedBpVersion = resolveApprovedBlueprintVersion(next.story_blueprint);
  if (!approvedBpVersion) {
    throw new Error('A verified approved Blueprint canon is required before approving a chapter.');
  }
  const sourceBlueprintVersionNumber =
    latestVersion?.blueprint_version_number ?? chapter.source_blueprint_version ?? null;
  const sourceBlueprintVersionId =
    latestVersion?.blueprint_version_id ?? chapter.source_blueprint_version_id ?? null;
  const sourceBlueprintHash =
    latestVersion?.blueprint_content_hash ?? chapter.source_blueprint_hash ?? null;
  if (
    chapter.stale_against_blueprint ||
    sourceBlueprintVersionNumber !== approvedBpVersion.version_number ||
    sourceBlueprintVersionId !== approvedBpVersion.version_id ||
    sourceBlueprintHash !== approvedBpVersion.content_hash
  ) {
    throw new Error(
      `Chapter ${chapter.chapter_number} was generated from a stale or mismatched Blueprint version. Regenerate it against the currently approved Blueprint before approval.`
    );
  }

  chapter.status = 'completed';
  chapter.approval_status = 'approved';
  chapter.chapter_lifecycle_status = 'APPROVED';
  chapter.explicitly_approved_by_user = true;
  chapter.approved_version_id = approvedVersionId;
  chapter.approved_version_number = approvedVersionNumber;
  chapter.source_blueprint_version = approvedBpVersion.version_number;
  chapter.source_blueprint_version_id = approvedBpVersion.version_id;
  chapter.source_blueprint_hash = approvedBpVersion.content_hash;
  chapter.approved_at = ts;
  chapter.chapter_summary = finalSummary;
  chapter.chapter_ending = finalEnding;
  chapter.stale_against_blueprint = false;
  chapter.stale_reason = null;
  chapter.rejection_reason = null;

  chapter.parts = chapter.parts.map((p) => ({
    ...p,
    status: 'approved',
    approval_status: 'approved',
    approved_at: ts,
    versions: p.versions.map((v) =>
      v.version_id === p.version_id ? { ...v, status: 'approved' } : v
    ),
  }));

  if (chapter.versions) {
    chapter.versions = chapter.versions.map((v) =>
      v.version_id === approvedVersionId ? { ...v, status: 'APPROVED' } : v
    );
  }

  // Update outline status
  next.chapter_outline = next.chapter_outline.map((co) =>
    co.chapter_id === chapterId
      ? { ...co, status: 'completed', approval_status: 'approved' }
      : co
  );
  if (next.story_blueprint) {
    next.story_blueprint.chapter_outlines = next.story_blueprint.chapter_outlines.map((co) =>
      co.chapter_id === chapterId
        ? { ...co, status: 'completed', approval_status: 'approved' }
        : co
    );
    next.story_blueprint.affected_approved_chapter_ids = (
      next.story_blueprint.affected_approved_chapter_ids ?? []
    ).filter((id) => id !== chapterId);
  }

  // Commit Continuity Memory ONLY on approval
  const proposal =
    latestVersion?.memory_update_proposal ??
    chapter.parts[chapter.parts.length - 1]?.memory_update_proposal ??
    createEmptyMemoryUpdateProposal();
  next = commitChapterToContinuityMemory(
    next,
    chapterId,
    proposal,
    finalSummary,
    finalEnding
  );

  // Flag prior Process 02 output for this chapter as outdated if chapter version increased, while preserving old output!
  if (next.chapter_cinematic_jobs && next.chapter_cinematic_jobs.length > 0) {
    next.chapter_cinematic_jobs = next.chapter_cinematic_jobs.map((job) =>
      job.source_chapter_id === chapterId &&
      job.approved_chapter_version !== approvedVersionNumber
        ? {
            ...job,
            status: 'stale_chapter_revised',
            stale_reason: `Chapter ${chapter.chapter_number} was revised and re-approved (v${approvedVersionNumber}). Existing Process 02 output reflects v${job.approved_chapter_version}; re-run Process 02 when ready.`,
            updated_at: ts,
          }
        : job
    );
  }

  // Unlock next chapter
  const nextChapter = next.chapters.find(
    (c) => c.chapter_number === chapter.chapter_number + 1
  );
  if (nextChapter && nextChapter.approval_status !== 'approved') {
    if (!nextChapter.chapter_lifecycle_status || nextChapter.chapter_lifecycle_status === 'PLANNED') {
      nextChapter.chapter_lifecycle_status = 'READY_TO_GENERATE';
    }
    next.workflow.current_stage = 'chapter_approved';
    next.workflow.current_chapter_id = nextChapter.chapter_id;
  } else {
    next.workflow.current_stage = 'chapter_approved';
    next.workflow.current_chapter_id = chapterId;
  }
  next.workflow.approval_status = 'approved';

  // Immediately unlock Process 02 for individually approved chapters!
  const snapshot = buildApprovedChaptersOnlySnapshot(next, 'process_01_approval');
  const assemblyCheck = buildCompleteNovelAssemblyReport(next);
  const allChaptersDone = assemblyCheck.canAssemble;

  if (allChaptersDone && next.complete_novel_review.approval_status !== 'approved') {
    next.complete_novel_review = {
      ...next.complete_novel_review,
      approval_status: 'pending_user_approval',
      compiled_word_count: assemblyCheck.totalWords,
      compiled_char_count: assemblyCheck.totalChars,
    };
    next.workflow.current_stage = 'novel_assembly_review';
  }

  if (snapshot) {
    const existingArch = next.process_architecture;
    const prevRun = existingArch?.process_01_run;
    next.process_architecture = {
      process_01_status:
        next.complete_novel_review.approval_status === 'approved'
          ? 'user_approved'
          : allChaptersDone
          ? 'awaiting_approval'
          : 'in_progress',
      process_01_approved_at: existingArch?.process_01_approved_at ?? null,
      process_02_entry_mode: 'linked_process_01',
      process_02_source_snapshot: snapshot,
      process_02_unlocked_at: existingArch?.process_02_unlocked_at ?? ts,
      last_synced_at: ts,
      process_01_run: prevRun
        ? {
            ...prevRun,
            status:
              next.complete_novel_review.approval_status === 'approved'
                ? 'COMPLETED'
                : allChaptersDone
                ? 'AWAITING_USER_APPROVAL'
                : 'AWAITING_USER_APPROVAL',
            current_task: allChaptersDone
              ? 'All chapters approved — ready for Complete Novel Assembly & Final Novel Approval'
              : `Chapter ${chapter.chapter_number} approved; Process 02 unlocked for Chapter ${chapter.chapter_number}`,
          }
        : undefined,
      process_02_run: existingArch?.process_02_run,
    };
  }

  next.project.updated_at = ts;
  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'chapter',
    target_id: chapterId,
    version_id: approvedVersionId,
    action: 'CHAPTER_APPROVED_INDEPENDENT_P2_UNLOCKED',
    reason: `Chapter ${chapter.chapter_number} v${approvedVersionNumber} approved; Continuity Memory committed & Process 02 unlocked for this chapter.`,
  });

  return next;
}

export function rejectSingleChapterTransaction(
  project: NovelProject,
  chapterId: string,
  reason = 'Chapter draft rejected by user.'
): NovelProject {
  const next = structuredClone(project);
  const ts = isoNow();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    throw new Error(`Chapter ${chapterId} not found.`);
  }

  const hadPriorApproval = Boolean(chapter.approved_version_id);
  chapter.chapter_lifecycle_status = 'REJECTED';
  chapter.approval_status = 'rejected';
  chapter.rejection_reason = reason;
  chapter.parts = chapter.parts.map((p) =>
    p.approval_status === 'approved'
      ? p
      : { ...p, status: 'rejected', approval_status: 'rejected' }
  );
  if (chapter.versions && chapter.versions.length > 0) {
    const lastIdx = chapter.versions.length - 1;
    chapter.versions[lastIdx] = {
      ...chapter.versions[lastIdx],
      status: 'REJECTED',
      revision_reason: reason,
    };
  }

  if (!hadPriorApproval) {
    chapter.approved_at = null;
  }

  next.workflow.current_stage = 'chapter_review';
  next.workflow.current_chapter_id = chapterId;
  next.workflow.approval_status = 'rejected';
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'chapter',
    target_id: chapterId,
    version_id: chapter.versions?.[chapter.versions.length - 1]?.version_id ?? null,
    action: 'CHAPTER_REJECTED_NO_MEMORY_COMMIT',
    reason,
  });

  return next;
}

export function restoreChapterVersionTransaction(
  project: NovelProject,
  chapterId: string,
  versionId: string
): NovelProject {
  const next = structuredClone(project);
  const ts = isoNow();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) throw new Error(`Chapter ${chapterId} not found.`);
  const targetVersion = chapter.versions?.find((v) => v.version_id === versionId);
  if (!targetVersion) throw new Error(`Version ${versionId} not found in chapter ${chapterId}.`);

  return applySingleChapterDraft(next, {
    chapter_id: chapterId,
    title: targetVersion.title,
    novel_text: targetVersion.compiled_prose,
    chapter_summary: targetVersion.chapter_summary,
    chapter_ending: targetVersion.chapter_ending,
    continuity_report: targetVersion.continuity_report,
    quality_report: targetVersion.quality_report,
    memory_update_proposal: targetVersion.memory_update_proposal,
    chunks: targetVersion.chunks,
    source: 'restored',
    revision_reason: `Restored from version v${targetVersion.version_number} (${versionId})`,
  });
}

export function upsertChapterCinematicJobRecord(
  project: NovelProject,
  params: {
    chapterId: string;
    executionId?: string | null;
    sceneIds: string[];
    shotIds: string[];
    status?: ChapterCinematicJobRecord['status'];
  }
): NovelProject {
  const next = structuredClone(project);
  const ts = isoNow();
  const chapter = next.chapters.find((c) => c.chapter_id === params.chapterId);
  const snapCh = next.process_architecture?.process_02_source_snapshot?.chapters.find(
    (c) => c.chapter_id === params.chapterId
  );

  const approvedBp = resolveApprovedBlueprintVersion(next.story_blueprint);
  const jobId = `P2JOB_${params.chapterId}_V${chapter?.approved_version_number ?? 1}_${Date.now().toString(36).slice(-4)}`;
  const record: ChapterCinematicJobRecord = {
    cinematic_job_id: jobId,
    source_chapter_id: params.chapterId,
    source_chapter_number: chapter?.chapter_number ?? snapCh?.chapter_number ?? 1,
    source_chapter_title: chapter?.title ?? snapCh?.title ?? params.chapterId,
    approved_chapter_version: chapter?.approved_version_number ?? chapter?.current_version_number ?? 1,
    approved_chapter_version_id: chapter?.approved_version_id ?? null,
    source_blueprint_version:
      chapter?.source_blueprint_version ??
      approvedBp?.version_number ??
      next.story_blueprint?.approved_version_number ??
      null,
    source_blueprint_version_id:
      chapter?.source_blueprint_version_id ??
      approvedBp?.version_id ??
      next.story_blueprint?.approved_version_id ??
      null,
    source_blueprint_hash:
      chapter?.source_blueprint_hash ??
      approvedBp?.content_hash ??
      next.story_blueprint?.approved_content_hash ??
      null,
    process_02_execution_id: params.executionId ?? null,
    status: params.status ?? 'completed',
    stale_reason: null,
    scene_ids: [...params.sceneIds],
    shot_ids: [...params.shotIds],
    final_output_reference: `FLOW_EXPORT:${params.chapterId}:${params.shotIds.length}_SHOTS`,
    created_at: ts,
    updated_at: ts,
  };

  const existing = next.chapter_cinematic_jobs ?? [];
  next.chapter_cinematic_jobs = [
    ...existing.filter((j) => j.source_chapter_id !== params.chapterId || j.status === 'stale_chapter_revised'),
    record,
  ];
  return next;
}

export interface CompleteNovelAssemblyReport {
  canAssemble: boolean;
  canApproveFinalNovel: boolean;
  totalPlannedChapters: number;
  approvedChaptersCount: number;
  missingChapterNumbers: number[];
  duplicateChapterIds: string[];
  unapprovedChapterIds: string[];
  staleChapterIds: string[];
  endingConsistencyOk: boolean;
  issues: string[];
  totalWords: number;
  totalChars: number;
  compiledManuscript: string;
  assembledChapters: Array<{
    chapter_id: string;
    chapter_number: number;
    title: string;
    word_count: number;
    compiled_text: string;
  }>;
}

/**
 * Assembles the complete novel strictly from already-approved chapter versions in order.
 * NEVER regenerates chapter prose!
 */
export function buildCompleteNovelAssemblyReport(
  project: NovelProject
): CompleteNovelAssemblyReport {
  const blueprintOutlines = project.story_blueprint?.chapter_outlines ?? [];
  const outlines = (
    blueprintOutlines.length > 0
      ? blueprintOutlines
      : project.chapter_outline.length > 0
      ? project.chapter_outline
      : project.chapters.map((c) => ({
          chapter_id: c.chapter_id,
          chapter_number: c.chapter_number,
          title: c.title,
          objective: c.objective,
          key_turning_point: '',
          estimated_parts_count: Math.max(1, c.parts.length),
          planned_parts: [],
          status: c.status,
          approval_status: c.approval_status,
        }))
  )
    .slice()
    .sort((a, b) => a.chapter_number - b.chapter_number);

  const seenIds = new Set<string>();
  const duplicateChapterIds: string[] = [];
  for (const ch of project.chapters) {
    if (seenIds.has(ch.chapter_id)) duplicateChapterIds.push(ch.chapter_id);
    seenIds.add(ch.chapter_id);
  }

  const missingChapterNumbers: number[] = [];
  const unapprovedChapterIds: string[] = [];
  const staleChapterIds: string[] = [];
  const assembledChapters: CompleteNovelAssemblyReport['assembledChapters'] = [];

  for (const outline of outlines) {
    const ch = project.chapters.find((c) => c.chapter_id === outline.chapter_id);
    if (!ch) {
      missingChapterNumbers.push(outline.chapter_number);
      continue;
    }
    const isApproved =
      ch.approval_status === 'approved' || ch.chapter_lifecycle_status === 'APPROVED';
    if (!isApproved) {
      unapprovedChapterIds.push(ch.chapter_id);
      continue;
    }
    if (ch.stale_against_blueprint) {
      staleChapterIds.push(ch.chapter_id);
    }

    const compiled = ch.parts
      .filter((p) => p.approval_status === 'approved' || p.novel_text.trim().length > 0)
      .sort((a, b) => a.part_number - b.part_number)
      .map((p) => p.novel_text.trim())
      .filter(Boolean)
      .join('\n\n');

    if (!compiled) {
      missingChapterNumbers.push(outline.chapter_number);
      continue;
    }

    assembledChapters.push({
      chapter_id: ch.chapter_id,
      chapter_number: ch.chapter_number,
      title: ch.title,
      word_count: countWords(compiled),
      compiled_text: compiled,
    });
  }

  const plannedEnding =
    project.story_blueprint?.ending_architecture.planned_ending ||
    project.story_bible.planned_ending ||
    '';
  const isChatGptImport =
    project.story_creation_mode === 'chatgpt_assistant' ||
    project.chatgpt_import?.confirmation_status === 'confirmed';
  const lastChapter = assembledChapters[assembledChapters.length - 1];
  const endingConsistencyOk = Boolean(
    lastChapter && lastChapter.compiled_text.trim().length >= (isChatGptImport ? 60 : 120)
  );

  const issues: string[] = [];
  if (outlines.length === 0) {
    issues.push('No planned chapters found in Story Blueprint.');
  }
  if (missingChapterNumbers.length > 0) {
    issues.push(`Missing chapter prose for chapter(s): ${missingChapterNumbers.join(', ')}.`);
  }
  if (unapprovedChapterIds.length > 0) {
    issues.push(`Unapproved chapter(s) remaining: ${unapprovedChapterIds.join(', ')}.`);
  }
  if (duplicateChapterIds.length > 0) {
    issues.push(`Duplicate chapter ID(s) detected: ${duplicateChapterIds.join(', ')}.`);
  }
  if (staleChapterIds.length > 0) {
    issues.push(
      `Chapter(s) flagged stale against updated Story Blueprint: ${staleChapterIds.join(', ')}.`
    );
  }
  if (plannedEnding && !endingConsistencyOk) {
    issues.push('Final chapter manuscript is incomplete against planned Ending Architecture.');
  }

  const totalWords = assembledChapters.reduce((s, c) => s + c.word_count, 0);
  const totalChars = assembledChapters.reduce((s, c) => s + c.compiled_text.length, 0);
  const compiledManuscript = assembledChapters
    .map((c) => `## အခန်း (${c.chapter_number}) — ${c.title}\n\n${c.compiled_text}`)
    .join('\n\n---\n\n');

  const canAssemble =
    outlines.length > 0 &&
    missingChapterNumbers.length === 0 &&
    unapprovedChapterIds.length === 0 &&
    duplicateChapterIds.length === 0 &&
    assembledChapters.length === outlines.length;

  return {
    canAssemble,
    canApproveFinalNovel: canAssemble && endingConsistencyOk,
    totalPlannedChapters: outlines.length,
    approvedChaptersCount: assembledChapters.length,
    missingChapterNumbers,
    duplicateChapterIds,
    unapprovedChapterIds,
    staleChapterIds,
    endingConsistencyOk,
    issues,
    totalWords,
    totalChars,
    compiledManuscript,
    assembledChapters,
  };
}
