import { resolveApprovedBlueprintVersion } from './blueprintHash';
import { computeNovelChaptersDigest } from './novelChapterDigest';
import type {
  ApprovedNovelChapterSnapshot,
  ApprovedNovelSnapshot,
  ChapterLifecycleStatus,
  NovelProject,
} from './types';

function isoNow(): string {
  return new Date().toISOString();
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
