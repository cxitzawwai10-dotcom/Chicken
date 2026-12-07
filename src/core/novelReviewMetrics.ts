import { STUDIO_THUMBNAILS } from './dashboardMetrics';
import { areAllChaptersApproved, canApproveCompleteNovel } from './studioEngine';
import type { ChapterRecord, ContinuitySeverity, NovelProject, PartRecord } from './types';

export interface NovelIssueItem {
  id: string;
  chapterNumber: number;
  chapterTitle: string;
  partNumber: number | null;
  severity: ContinuitySeverity;
  category: string;
  description: string;
  suggestedFix: string;
  resolved: boolean;
}

export type DimensionRating = 'Excellent' | 'Very Good' | 'Good' | 'Needs Review' | 'Pending';

export interface AnalysisDimension {
  key:
    | 'story_consistency'
    | 'character_consistency'
    | 'plot_structure'
    | 'dialogue_quality'
    | 'production_readiness';
  label: string;
  rating: DimensionRating;
  score: number;
  detail: string;
  tone: 'emerald' | 'gold' | 'amber' | 'slate';
}

export interface ReaderPartItem {
  partId: string;
  partNumber: number;
  title: string;
  approvalStatus: PartRecord['approval_status'];
  novelText: string;
  wordCount: number;
  charCount: number;
  qualityScore: number | null;
  strengths: string[];
  weaknesses: string[];
  optionalImprovements: string[];
}

export interface ChapterReaderItem {
  chapterId: string;
  chapterNumber: number;
  title: string;
  objective: string;
  status: ChapterRecord['status'];
  approvalStatus: ChapterRecord['approval_status'];
  parts: ReaderPartItem[];
  totalWordCount: number;
  totalCharCount: number;
  thumbnail: string;
  isApproved: boolean;
}

export type NovelRatingLabel =
  | 'Excellent'
  | 'Very Good'
  | 'Good'
  | 'Needs Revision'
  | 'Incomplete';

export interface NovelReviewReport {
  projectId: string;
  projectTitle: string;
  overallScore: number;
  ratingLabel: NovelRatingLabel;
  summaryLine: string;
  totalChapters: number;
  approvedChaptersCount: number;
  totalParts: number;
  approvedPartsCount: number;
  totalCharCount: number;
  totalWordCount: number;
  criticalIssues: NovelIssueItem[];
  editorialNotes: Array<{
    id: string;
    chapterNumber: number;
    partNumber: number;
    kind: 'weakness' | 'improvement';
    text: string;
  }>;
  unresolvedIssuesCount: number;
  dimensions: AnalysisDimension[];
  chapters: ChapterReaderItem[];
  isReadyForProduction: boolean;
  isCompleteNovelApproved: boolean;
  canApprove: boolean;
  approveBlockedReason: string | null;
}

const CHAPTER_THUMBNAIL_POOL = [
  STUDIO_THUMBNAILS.literary,
  STUDIO_THUMBNAILS.screenplay,
  STUDIO_THUMBNAILS.filmstrip,
  STUDIO_THUMBNAILS.grading,
  STUDIO_THUMBNAILS.backdrop,
  STUDIO_THUMBNAILS.premiere,
];

function countWordsOrSegments(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Burmese prose mixes spaces and long syllabic runs; count space-delimited tokens cleanly
  // while falling back to sentence/segment estimation if no ASCII spaces exist.
  const spaceTokens = trimmed.split(/\s+/).filter(Boolean).length;
  if (spaceTokens > 15) return spaceTokens;
  return Math.max(spaceTokens, Math.ceil(trimmed.length / 6));
}

function scoreToDimensionRating(score: number, hasData: boolean): {
  rating: DimensionRating;
  tone: AnalysisDimension['tone'];
} {
  if (!hasData) return { rating: 'Pending', tone: 'slate' };
  if (score >= 90) return { rating: 'Excellent', tone: 'emerald' };
  if (score >= 82) return { rating: 'Very Good', tone: 'emerald' };
  if (score >= 70) return { rating: 'Good', tone: 'gold' };
  return { rating: 'Needs Review', tone: 'amber' };
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

export function computeReadingProgressPercent(
  activeChapterIndex: number,
  totalChapters: number
): number {
  if (totalChapters <= 0 || activeChapterIndex < 0) return 0;
  const clampedIdx = Math.min(activeChapterIndex, totalChapters - 1);
  return Math.round(((clampedIdx + 1) / totalChapters) * 100);
}

export function filterChaptersByQuery(
  chapters: ChapterReaderItem[],
  query: string
): ChapterReaderItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return chapters;
  return chapters.filter((ch) => {
    if (`chapter ${ch.chapterNumber}`.includes(normalized)) return true;
    if (`အခန်း ${ch.chapterNumber}`.includes(normalized)) return true;
    if (String(ch.chapterNumber) === normalized) return true;
    if (ch.title.toLowerCase().includes(normalized)) return true;
    if (ch.objective.toLowerCase().includes(normalized)) return true;
    return ch.parts.some(
      (pt) =>
        pt.title.toLowerCase().includes(normalized) ||
        pt.novelText.toLowerCase().includes(normalized)
    );
  });
}

export function computeNovelReviewReport(project: NovelProject): NovelReviewReport {
  const sortedChapters = project.chapters
    .slice()
    .sort((a, b) => a.chapter_number - b.chapter_number);

  const criticalIssues: NovelIssueItem[] = [];
  const editorialNotes: NovelReviewReport['editorialNotes'] = [];
  const qualityScores: number[] = [];

  let totalParts = 0;
  let approvedPartsCount = 0;
  let totalCharCount = 0;
  let totalWordCount = 0;
  let unresolvedContinuityCount = 0;
  let criticalContinuityCount = 0;
  let majorContinuityCount = 0;

  const readerChapters: ChapterReaderItem[] = sortedChapters.map((ch, idx) => {
    const sortedParts = ch.parts
      .slice()
      .sort((a, b) => a.part_number - b.part_number);

    let chapterWordCount = 0;
    let chapterCharCount = 0;

    const readerParts: ReaderPartItem[] = sortedParts.map((part) => {
      totalParts += 1;
      if (part.approval_status === 'approved') {
        approvedPartsCount += 1;
      }

      const text = part.novel_text ?? '';
      const charLen = text.trim().length;
      const wordLen = countWordsOrSegments(text);
      chapterCharCount += charLen;
      chapterWordCount += wordLen;
      totalCharCount += charLen;
      totalWordCount += wordLen;

      if (typeof part.quality_report?.score === 'number') {
        qualityScores.push(part.quality_report.score);
      }

      for (const issue of part.continuity_report?.issues ?? []) {
        if (!issue.resolved) {
          unresolvedContinuityCount += 1;
          if (issue.severity === 'CRITICAL') criticalContinuityCount += 1;
          if (issue.severity === 'MAJOR') majorContinuityCount += 1;
        }
        criticalIssues.push({
          id: `${ch.chapter_id}_${part.part_id}_${issue.issue_id}`,
          chapterNumber: ch.chapter_number,
          chapterTitle: ch.title,
          partNumber: part.part_number,
          severity: issue.severity,
          category: issue.category || 'Continuity',
          description: issue.description,
          suggestedFix: issue.suggested_fix,
          resolved: issue.resolved,
        });
      }

      for (const [cIdx, correction] of (part.quality_report?.required_corrections ?? []).entries()) {
        if (!correction.trim()) continue;
        unresolvedContinuityCount += 1;
        majorContinuityCount += 1;
        criticalIssues.push({
          id: `${ch.chapter_id}_${part.part_id}_REQ_${cIdx}`,
          chapterNumber: ch.chapter_number,
          chapterTitle: ch.title,
          partNumber: part.part_number,
          severity: 'MAJOR',
          category: 'Editorial Correction',
          description: correction,
          suggestedFix: 'Revise part prose to address editorial correction.',
          resolved: false,
        });
      }

      for (const [wIdx, w] of (part.quality_report?.weaknesses ?? []).entries()) {
        if (!w.trim()) continue;
        editorialNotes.push({
          id: `${ch.chapter_id}_${part.part_id}_W_${wIdx}`,
          chapterNumber: ch.chapter_number,
          partNumber: part.part_number,
          kind: 'weakness',
          text: w,
        });
      }

      for (const [oIdx, imp] of (part.quality_report?.optional_improvements ?? []).entries()) {
        if (!imp.trim()) continue;
        editorialNotes.push({
          id: `${ch.chapter_id}_${part.part_id}_O_${oIdx}`,
          chapterNumber: ch.chapter_number,
          partNumber: part.part_number,
          kind: 'improvement',
          text: imp,
        });
      }

      return {
        partId: part.part_id,
        partNumber: part.part_number,
        title: part.title,
        approvalStatus: part.approval_status,
        novelText: text,
        wordCount: wordLen,
        charCount: charLen,
        qualityScore: part.quality_report?.score ?? null,
        strengths: part.quality_report?.strengths ?? [],
        weaknesses: part.quality_report?.weaknesses ?? [],
        optionalImprovements: part.quality_report?.optional_improvements ?? [],
      };
    });

    const hasChapterProse = ch.parts.some(
      (p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0
    );
    if (!hasChapterProse) {
      criticalIssues.push({
        id: `${ch.chapter_id}_MISSING_PROSE`,
        chapterNumber: ch.chapter_number,
        chapterTitle: ch.title,
        partNumber: null,
        severity: 'CRITICAL',
        category: 'Chapter Completeness',
        description: `Chapter ${ch.chapter_number} (${ch.title}) has no generated novel prose yet.`,
        suggestedFix: 'Run Complete Novel Generation or write this chapter before Complete Novel Approval.',
        resolved: false,
      });
    }

    return {
      chapterId: ch.chapter_id,
      chapterNumber: ch.chapter_number,
      title: ch.title,
      objective: ch.objective,
      status: ch.status,
      approvalStatus: ch.approval_status,
      parts: readerParts,
      totalWordCount: chapterWordCount,
      totalCharCount: chapterCharCount,
      thumbnail:
        CHAPTER_THUMBNAIL_POOL[(ch.chapter_number - 1 + idx) % CHAPTER_THUMBNAIL_POOL.length],
      isApproved:
        ch.approval_status === 'approved' || ch.chapter_lifecycle_status === 'APPROVED',
    };
  });

  const totalChapters = readerChapters.length;
  const chaptersWithProseCount = readerChapters.filter((c) => c.totalCharCount > 0).length;
  const approvedChaptersCount = readerChapters.filter((c) => c.isApproved).length;
  const allApproved = areAllChaptersApproved(project);
  const approvalGate = canApproveCompleteNovel(project);
  const completeNovelApproved =
    project.complete_novel_review.approval_status === 'approved' && approvalGate.allowed;

  const avgPartQuality =
    qualityScores.length > 0
      ? qualityScores.reduce((sum, s) => sum + s, 0) / qualityScores.length
      : 0;

  const chapterCompletionRatio =
    totalChapters > 0
      ? Math.max(approvedChaptersCount, chaptersWithProseCount) / totalChapters
      : 0;
  const bibleStrength =
    (project.story_bible.premise.trim() ? 35 : 0) +
    (project.story_bible.central_conflict.trim() ? 25 : 0) +
    (project.characters.length >= 2 ? 25 : project.characters.length > 0 ? 15 : 0) +
    (project.chapter_outline.length > 0 ? 15 : 0);

  const unresolvedNonApprovalIssues = criticalIssues.filter((i) => !i.resolved);
  const issuePenalty = Math.min(
    35,
    criticalContinuityCount * 10 + majorContinuityCount * 5
  );

  const hasWrittenProse = totalCharCount > 0 && totalChapters > 0;
  const rawScore = hasWrittenProse
    ? qualityScores.length > 0
      ? avgPartQuality * 0.72 + chapterCompletionRatio * 18 + (bibleStrength / 100) * 10 - issuePenalty
      : chapterCompletionRatio * 70 + (bibleStrength / 100) * 20 - issuePenalty
    : Math.round(bibleStrength * 0.3);

  const overallScore = clampScore(rawScore);

  let ratingLabel: NovelRatingLabel = 'Incomplete';
  if (!hasWrittenProse || totalChapters === 0) {
    ratingLabel = 'Incomplete';
  } else if (overallScore >= 90 && criticalContinuityCount === 0) {
    ratingLabel = 'Excellent';
  } else if (overallScore >= 80) {
    ratingLabel = 'Very Good';
  } else if (overallScore >= 65) {
    ratingLabel = 'Good';
  } else {
    ratingLabel = 'Needs Revision';
  }

  const summaryLine = !hasWrittenProse
    ? 'Generate novel chapters to unlock full AI continuity and quality analysis.'
    : unresolvedNonApprovalIssues.length === 0
    ? `All ${totalChapters} chapters verified with clean continuity and strong narrative flow.`
    : `${unresolvedNonApprovalIssues.length} review item${
        unresolvedNonApprovalIssues.length === 1 ? '' : 's'
      } flagged across ${totalChapters} chapters.`;

  const storyConsistencyScore = clampScore(
    (qualityScores.length > 0 ? avgPartQuality : 70) +
      (project.story_memory.permanent_facts.length > 0 ? 5 : 0) -
      criticalContinuityCount * 12 -
      majorContinuityCount * 5
  );
  const characterConsistencyScore = clampScore(
    (project.characters.length > 0 ? 78 : 40) +
      (project.story_memory.character_states.length > 0 ? 8 : 0) +
      (qualityScores.length > 0 ? Math.max(0, avgPartQuality - 80) : 0) -
      criticalContinuityCount * 8
  );
  const plotStructureScore = clampScore(
    (project.chapter_outline.length > 0 ? 75 : 40) +
      chapterCompletionRatio * 17 +
      (project.story_bible.climax_arc.trim() ? 4 : 0)
  );
  const dialogueQualityScore = clampScore(
    qualityScores.length > 0 ? avgPartQuality + (editorialNotes.some((n) => n.kind === 'weakness') ? -2 : 2) : 0
  );
  const productionReadinessScore = clampScore(
    chapterCompletionRatio * 75 +
      (project.complete_novel_review.approval_status === 'approved' ? 25 : allApproved ? 18 : 0) -
      criticalContinuityCount * 15
  );

  const storyDim = scoreToDimensionRating(storyConsistencyScore, hasWrittenProse);
  const charDim = scoreToDimensionRating(characterConsistencyScore, hasWrittenProse);
  const plotDim = scoreToDimensionRating(plotStructureScore, hasWrittenProse || project.chapter_outline.length > 0);
  const dialogueDim = scoreToDimensionRating(dialogueQualityScore, qualityScores.length > 0);
  const prodRating: DimensionRating = completeNovelApproved
    ? 'Excellent'
    : approvalGate.allowed
    ? 'Good'
    : hasWrittenProse
    ? 'Needs Review'
    : 'Pending';
  const prodTone: AnalysisDimension['tone'] = completeNovelApproved
    ? 'emerald'
    : approvalGate.allowed
    ? 'gold'
    : hasWrittenProse
    ? 'amber'
    : 'slate';

  const dimensions: AnalysisDimension[] = [
    {
      key: 'story_consistency',
      label: 'Story Consistency',
      rating: storyDim.rating,
      score: hasWrittenProse ? storyConsistencyScore : 0,
      detail: `${project.story_memory.permanent_facts.length} locked facts · ${unresolvedContinuityCount} continuity alerts`,
      tone: storyDim.tone,
    },
    {
      key: 'character_consistency',
      label: 'Character Consistency',
      rating: charDim.rating,
      score: hasWrittenProse ? characterConsistencyScore : 0,
      detail: `${project.characters.length} profiles tracked across ${totalParts} parts`,
      tone: charDim.tone,
    },
    {
      key: 'plot_structure',
      label: 'Plot Structure',
      rating: plotDim.rating,
      score: plotStructureScore,
      detail: `${approvedChaptersCount}/${totalChapters || project.chapter_outline.length} chapters structured & paced`,
      tone: plotDim.tone,
    },
    {
      key: 'dialogue_quality',
      label: 'Dialogue Quality',
      rating: dialogueDim.rating,
      score: dialogueQualityScore,
      detail:
        qualityScores.length > 0
          ? `Avg part quality ${Math.round(avgPartQuality)}/100 across ${qualityScores.length} parts`
          : 'Awaiting part quality evaluation',
      tone: dialogueDim.tone,
    },
    {
      key: 'production_readiness',
      label: 'Production Readiness',
      rating: prodRating,
      score: productionReadinessScore,
      detail: completeNovelApproved
        ? 'Approved — Select a Chapter for Final Output'
        : approvalGate.allowed
        ? 'Ready for Final Complete Novel Approval (approved chapters already eligible for Process 02)'
        : approvedChaptersCount > 0
        ? `${approvedChaptersCount} approved chapter(s) eligible for Process 02 · complete remaining chapters for final novel sign-off`
        : approvalGate.reason || 'Complete remaining chapters',
      tone: prodTone,
    },
  ];

  return {
    projectId: project.project.project_id,
    projectTitle: project.project.title,
    overallScore,
    ratingLabel,
    summaryLine,
    totalChapters,
    approvedChaptersCount,
    totalParts,
    approvedPartsCount,
    totalCharCount,
    totalWordCount,
    criticalIssues,
    editorialNotes,
    unresolvedIssuesCount: unresolvedNonApprovalIssues.length,
    dimensions,
    chapters: readerChapters,
    isReadyForProduction: approvalGate.allowed,
    isCompleteNovelApproved: completeNovelApproved,
    canApprove: approvalGate.allowed,
    approveBlockedReason: approvalGate.allowed ? null : approvalGate.reason ?? null,
  };
}
