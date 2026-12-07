import { formatRelativeTime } from './dashboardMetrics';
import { areAllChaptersApproved } from './studioEngine';
import type { NovelProject } from './types';

export type NovelWorkspaceStageId =
  | 'novel_dashboard'
  | 'new_story'
  | 'architect'
  | 'bible'
  | 'novel';

export type NovelStageStatus = 'completed' | 'active' | 'pending' | 'locked';

export interface NovelWorkspaceStageItem {
  id: NovelWorkspaceStageId;
  stepNumber: string;
  label: string;
  shortLabel: string;
  status: NovelStageStatus;
  reason?: string;
}

export interface NovelOverviewMetrics {
  projectId: string;
  title: string;
  statusLabel: string;
  statusTone: 'completed' | 'active' | 'paused' | 'cancelled' | 'saved';
  genres: string[];
  premise: string;
  settingAndEra: string;
  tone: string;
  pointOfView: string;
  writingStyle: string;
  centralConflict: string;
  targetChaptersCount: number;
  chaptersCount: number;
  approvedChaptersCount: number;
  partsCount: number;
  approvedPartsCount: number;
  writtenCharsCount: number;
  writtenWordsCount: number;
  charactersCount: number;
  locationsCount: number;
  propsCount: number;
  permanentFactsCount: number;
  timelineEventsCount: number;
  activeThreadsCount: number;
  resolvedThreadsCount: number;
}

function estimateWordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  const tokens = trimmed.split(/\s+/).filter(Boolean).length;
  if (tokens > 15) return tokens;
  return Math.max(tokens, Math.ceil(trimmed.length / 6));
}

export function resolveNovelWorkflowStatusText(project: NovelProject): {
  label: string;
  tone: NovelOverviewMetrics['statusTone'];
} {
  const p1Run = project.process_architecture?.process_01_run;
  const totalChaptersCount = Math.max(project.chapters.length, project.chapter_outline.length);
  const writtenChaptersCount = project.chapters.filter((c) =>
    c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
  ).length;
  const approvedChaptersCount = project.chapters.filter(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  ).length;
  const allChaptersHaveProse =
    project.chapters.length > 0 && writtenChaptersCount === project.chapters.length;
  const completeApproved =
    allChaptersHaveProse && project.complete_novel_review.approval_status === 'approved';
  const blueprintReadyForReview =
    Boolean(project.story_blueprint) &&
    project.story_blueprint?.status !== 'approved' &&
    writtenChaptersCount === 0;

  if (p1Run?.status === 'RUNNING') {
    return { label: `Generating · ${p1Run.progress_percent}%`, tone: 'active' };
  }
  if (p1Run?.status === 'PAUSED') {
    return { label: 'Paused', tone: 'paused' };
  }
  if (p1Run?.status === 'CANCELLED') {
    return { label: 'Cancelled', tone: 'cancelled' };
  }
  if (completeApproved) {
    return { label: 'Novel Approved', tone: 'completed' };
  }
  if (blueprintReadyForReview) {
    return { label: 'Blueprint Review', tone: 'paused' };
  }
  if (allChaptersHaveProse) {
    return { label: 'Awaiting Novel Approval', tone: 'paused' };
  }
  if (approvedChaptersCount > 0) {
    return {
      label: `Writing · ${approvedChaptersCount}/${totalChaptersCount} Ch Approved`,
      tone: 'active',
    };
  }
  if (project.chapters.some((c) => c.parts.length > 0)) {
    return {
      label: `Writing · ${writtenChaptersCount}/${totalChaptersCount} Ch`,
      tone: 'active',
    };
  }
  if (project.story_bible.premise.trim()) {
    return { label: 'Story Blueprint Ready', tone: 'active' };
  }
  if (project.story_input.raw_idea.trim() || project.novel_ideas.length > 0) {
    return { label: 'Story Input', tone: 'active' };
  }
  return { label: 'Draft', tone: 'saved' };
}

export function formatNovelSaveStatus(
  isDirty: boolean,
  updatedAt?: string | null
): {
  label: string;
  tone: 'dirty' | 'saved';
} {
  if (isDirty) {
    return { label: 'Unsaved local edits', tone: 'dirty' };
  }
  if (!updatedAt) {
    return { label: 'Saved', tone: 'saved' };
  }
  const rel = formatRelativeTime(updatedAt);
  if (rel && rel !== 'Just created' && rel !== 'Pending') {
    return { label: `Saved · ${rel}`, tone: 'saved' };
  }
  return { label: 'Saved', tone: 'saved' };
}

export function deriveNovelWorkspaceStages(
  project: NovelProject,
  activeSection: NovelWorkspaceStageId
): NovelWorkspaceStageItem[] {
  const hasWrittenParts = project.chapters.some((c) => c.parts.length > 0);
  const hasStoryInput = Boolean(
    project.story_input.raw_idea.trim() ||
      project.story_concept.concept_summary.trim() ||
      project.novel_ideas.length > 0 ||
      project.story_bible.premise.trim()
  );
  const hasArchitecture = Boolean(project.story_bible.premise.trim());
  const hasBibleEntities = Boolean(
    project.characters.length > 0 ||
      project.world.locations.length > 0 ||
      project.world.important_objects.length > 0 ||
      project.story_memory.permanent_facts.length > 0
  );
  const completeNovelApproved =
    project.chapters.length > 0 &&
    project.complete_novel_review.approval_status === 'approved';
  const manuscriptAccessible = hasArchitecture || hasWrittenParts || hasStoryInput;

  const statusFor = (
    id: NovelWorkspaceStageId,
    isDone: boolean,
    isLocked = false
  ): NovelStageStatus => {
    if (activeSection === id) return 'active';
    if (isLocked) return 'locked';
    if (isDone) return 'completed';
    return 'pending';
  };

  return [
    {
      id: 'novel_dashboard',
      stepNumber: '01',
      label: 'Novel Overview',
      shortLabel: 'Overview',
      status: statusFor('novel_dashboard', hasStoryInput || hasWrittenParts),
    },
    {
      id: 'new_story',
      stepNumber: '02',
      label: 'Story Input & AI',
      shortLabel: 'Story Input',
      status: statusFor('new_story', hasStoryInput),
    },
    {
      id: 'architect',
      stepNumber: '03',
      label: 'Story Architect',
      shortLabel: 'Architect',
      status: statusFor('architect', hasArchitecture),
      reason: !hasArchitecture ? 'Run Complete Novel Generation or build Story Architecture' : undefined,
    },
    {
      id: 'bible',
      stepNumber: '04',
      label: 'Story Bible & Memory',
      shortLabel: 'Story Bible',
      status: statusFor('bible', hasBibleEntities),
    },
    {
      id: 'novel',
      stepNumber: '05',
      label: 'Complete Novel & Approval',
      shortLabel: 'Novel Review',
      status: statusFor('novel', completeNovelApproved, !manuscriptAccessible),
      reason: !manuscriptAccessible
        ? 'Provide your story idea in Story Input first'
        : undefined,
    },
  ];
}

export function computeNovelOverviewMetrics(
  project: NovelProject
): NovelOverviewMetrics {
  const { label: statusLabel, tone: statusTone } =
    resolveNovelWorkflowStatusText(project);

  const inputGenres = (project.story_input.genre ?? '')
    .split(/[,/·]/)
    .map((g) => g.trim())
    .filter(Boolean);

  const genres = Array.from(
    new Set(
      [...inputGenres, ...(project.project.genre ?? [])]
        .map((g) => g.trim())
        .filter(Boolean)
    )
  );

  let partsCount = 0;
  let approvedPartsCount = 0;
  let writtenCharsCount = 0;
  let writtenWordsCount = 0;

  for (const ch of project.chapters) {
    for (const part of ch.parts) {
      partsCount += 1;
      if (part.approval_status === 'approved') approvedPartsCount += 1;
      const text = part.novel_text?.trim() ?? '';
      writtenCharsCount += text.length;
      writtenWordsCount += estimateWordCount(text);
    }
  }

  return {
    projectId: project.project.project_id,
    title: project.project.title || 'Untitled Novel',
    statusLabel,
    statusTone,
    genres,
    premise:
      project.story_bible.premise.trim() ||
      project.story_input.raw_idea.trim() ||
      '',
    settingAndEra: project.story_input.setting_and_era?.trim() || '',
    tone:
      project.story_bible.tone.trim() || project.story_input.tone_and_pov?.trim() || '',
    pointOfView: project.story_bible.point_of_view.trim() || '',
    writingStyle: project.story_bible.writing_style.trim() || '',
    centralConflict: project.story_bible.central_conflict.trim() || '',
    targetChaptersCount:
      project.story_input.target_chapters ||
      project.chapter_outline.length ||
      project.chapters.length,
    chaptersCount: project.chapters.length,
    approvedChaptersCount: project.chapters.filter(
      (c) => c.approval_status === 'approved'
    ).length,
    partsCount,
    approvedPartsCount,
    writtenCharsCount,
    writtenWordsCount,
    charactersCount: project.characters.length,
    locationsCount: project.world.locations.length,
    propsCount: project.world.important_objects.length,
    permanentFactsCount: project.story_memory.permanent_facts.length,
    timelineEventsCount: project.story_memory.timeline.length,
    activeThreadsCount: project.story_memory.active_plot_threads.length,
    resolvedThreadsCount: project.story_memory.resolved_plot_threads.length,
  };
}
