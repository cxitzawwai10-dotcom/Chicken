import {
  computeProjectProgress,
  getContinueTargetSection,
  getProjectThumbnail,
  type DashboardTargetSection,
} from './dashboardMetrics';
import { getStageLabel } from './studioEngine';
import { getProcessExecutionState } from './twoStageProcess';
import type { NovelProject, ProcessKind } from './types';

export type ProjectLibraryCategory =
  | 'SAVED'
  | 'PAUSED'
  | 'ACTIVE'
  | 'CANCELLED'
  | 'COMPLETED';

export type ProjectLibraryFilter = 'ALL' | ProjectLibraryCategory;

export interface ProjectLibraryCounts {
  ALL: number;
  SAVED: number;
  PAUSED: number;
  ACTIVE: number;
  CANCELLED: number;
  COMPLETED: number;
}

export interface ProjectLibraryCardMeta {
  projectId: string;
  title: string;
  genreLabel: string;
  category: ProjectLibraryCategory;
  statusLabel: string;
  statusDetail: string;
  currentProcess: 'Process 01' | 'Process 02';
  currentProcessKind: ProcessKind;
  pausedProcessKind: ProcessKind | null;
  currentStageLabel: string;
  checkpointId: string | null;
  progressPercent: number;
  chaptersCount: number;
  scenesCount: number;
  shotsCount: number;
  updatedAt: string;
  thumbnail: string;
  openTargetSection: DashboardTargetSection;
  canResume: boolean;
  isRunning: boolean;
  isAwaitingApproval: boolean;
  isCompleted: boolean;
}

export const PROJECT_LIBRARY_CATEGORIES: readonly ProjectLibraryCategory[] = [
  'SAVED',
  'PAUSED',
  'ACTIVE',
  'CANCELLED',
  'COMPLETED',
] as const;

export function classifyProjectLibraryCategory(
  project: NovelProject
): ProjectLibraryCategory {
  const p1Run = getProcessExecutionState(project, 'process_01');
  const p2Run = getProcessExecutionState(project, 'process_02');
  const hasCanonicalRuns = p1Run.status !== 'IDLE' || p2Run.status !== 'IDLE';
  const primaryRun =
    p2Run.status !== 'IDLE' ? p2Run : p1Run.status !== 'IDLE' ? p1Run : null;
  const autoStatus = project.automation_run.status;

  // 1. CANCELLED (preserves intermediate results; never auto-restarts)
  const isCancelled = hasCanonicalRuns
    ? primaryRun?.status === 'CANCELLED'
    : autoStatus === 'cancelled';
  if (isCancelled) {
    return 'CANCELLED';
  }

  // 2. PAUSED (must not auto-resume on open; requires explicit confirmation)
  const isPaused = hasCanonicalRuns
    ? primaryRun?.status === 'PAUSED'
    : autoStatus === 'paused';
  if (isPaused) {
    return 'PAUSED';
  }

  // 3. COMPLETED (Process 02 finished and no pending Process 01 re-approval gate)
  const allShotsApproved =
    project.shots.length > 0 &&
    project.shots.every((s) => s.approval_status === 'approved');
  const progressPct = computeProjectProgress(project);
  const isAwaitingP1Approval = p1Run.status === 'AWAITING_USER_APPROVAL';
  const isCompleted =
    !isAwaitingP1Approval &&
    (progressPct === 100 ||
      p2Run.status === 'COMPLETED' ||
      (!hasCanonicalRuns && autoStatus === 'completed') ||
      (allShotsApproved &&
        project.complete_novel_review.approval_status === 'approved' &&
        autoStatus !== 'failed' &&
        autoStatus !== 'blocked'));
  if (isCompleted) {
    return 'COMPLETED';
  }

  // 4. ACTIVE (running, awaiting novel approval gate, or in active chapter/scene/shot production)
  const isActive =
    p1Run.status === 'RUNNING' ||
    p2Run.status === 'RUNNING' ||
    autoStatus === 'running' ||
    p1Run.status === 'AWAITING_USER_APPROVAL' ||
    p1Run.status === 'COMPLETED' ||
    p1Run.status === 'ERROR' ||
    p2Run.status === 'ERROR' ||
    autoStatus === 'failed' ||
    autoStatus === 'blocked' ||
    project.chapters.length > 0 ||
    project.scenes.length > 0 ||
    project.shots.length > 0 ||
    project.workflow.architecture_approved ||
    project.workflow.outline_approved ||
    project.complete_novel_review.approval_status === 'approved';
  if (isActive) {
    return 'ACTIVE';
  }

  // 5. SAVED (saved drafts, story input, story ideas, or fresh projects)
  return 'SAVED';
}

export function getProjectLibraryOpenTarget(
  project: NovelProject
): DashboardTargetSection {
  const category = classifyProjectLibraryCategory(project);
  const p1Run = getProcessExecutionState(project, 'process_01');
  const p2Run = getProcessExecutionState(project, 'process_02');

  if (category === 'PAUSED') {
    if (p2Run.status === 'PAUSED') return 'cinematic_dashboard';
    if (p1Run.status === 'PAUSED') return 'novel_dashboard';
    return p2Run.status !== 'IDLE' ? 'cinematic_dashboard' : 'novel_dashboard';
  }

  if (category === 'CANCELLED') {
    if (p2Run.status === 'CANCELLED') return 'cinematic_dashboard';
    if (p1Run.status === 'CANCELLED') return 'novel_dashboard';
    return getContinueTargetSection(project);
  }

  if (category === 'COMPLETED') {
    return project.shots.length > 0 ? 'export' : getContinueTargetSection(project);
  }

  if (category === 'ACTIVE') {
    if (p2Run.status === 'RUNNING' || p2Run.status === 'ERROR') {
      return 'cinematic_dashboard';
    }
    if (p1Run.status === 'AWAITING_USER_APPROVAL') {
      return 'novel';
    }
    if (p1Run.status === 'RUNNING' || p1Run.status === 'ERROR') {
      return 'novel_dashboard';
    }
    if (
      p1Run.status === 'COMPLETED' &&
      p2Run.status === 'IDLE' &&
      project.scenes.length === 0
    ) {
      return 'cinematic_dashboard';
    }
    return getContinueTargetSection(project);
  }

  return getContinueTargetSection(project);
}

export function buildProjectLibraryCardMeta(
  project: NovelProject
): ProjectLibraryCardMeta {
  const category = classifyProjectLibraryCategory(project);
  const p1Run = getProcessExecutionState(project, 'process_01');
  const p2Run = getProcessExecutionState(project, 'process_02');
  const hasP2Activity =
    p2Run.status !== 'IDLE' ||
    project.scenes.length > 0 ||
    project.shots.length > 0 ||
    Boolean(project.process_architecture?.process_02_source_snapshot);

  const currentProcessKind: ProcessKind =
    p2Run.status === 'RUNNING' ||
    p2Run.status === 'PAUSED' ||
    p2Run.status === 'CANCELLED' ||
    p2Run.status === 'COMPLETED' ||
    p2Run.status === 'ERROR' ||
    hasP2Activity
      ? 'process_02'
      : 'process_01';

  const currentProcess: 'Process 01' | 'Process 02' =
    currentProcessKind === 'process_02' ? 'Process 02' : 'Process 01';

  const pausedProcessKind: ProcessKind | null =
    category === 'PAUSED'
      ? p2Run.status === 'PAUSED'
        ? 'process_02'
        : p1Run.status === 'PAUSED'
        ? 'process_01'
        : currentProcessKind
      : category === 'CANCELLED'
      ? p2Run.status === 'CANCELLED' && p2Run.checkpoint
        ? 'process_02'
        : p1Run.status === 'CANCELLED' && p1Run.checkpoint
        ? 'process_01'
        : null
      : null;

  const activeRun = currentProcessKind === 'process_02' ? p2Run : p1Run;
  const workflowStageLabel = getStageLabel(project.workflow.current_stage).en;
  const checkpointLabel =
    activeRun.checkpoint?.current_stage_label ??
    project.automation_run.production_checkpoint?.current_stage_label ??
    null;

  const checkpointId =
    activeRun.checkpoint?.checkpoint_id ??
    project.automation_run.production_checkpoint?.checkpoint_id ??
    null;

  let currentStageLabel = checkpointLabel || workflowStageLabel;
  if (category === 'COMPLETED') {
    currentStageLabel = 'Final Output Ready';
  } else if (
    p1Run.status === 'AWAITING_USER_APPROVAL' &&
    p2Run.status === 'IDLE'
  ) {
    currentStageLabel = 'Full Novel Review Gate';
  } else if (
    p1Run.status === 'COMPLETED' &&
    p2Run.status === 'IDLE' &&
    project.scenes.length === 0
  ) {
    currentStageLabel = 'Snapshot Locked · Ready for Process 02';
  } else if (category === 'SAVED') {
    currentStageLabel = project.story_input.raw_idea.trim()
      ? 'Story Input Saved'
      : 'Draft Saved';
  }

  let statusLabel: string = category;
  let statusDetail = currentStageLabel;
  if (category === 'PAUSED') {
    statusLabel = 'PAUSED';
    statusDetail = checkpointId
      ? `Checkpoint ${checkpointId}`
      : 'Paused · Resume requires confirmation';
  } else if (category === 'ACTIVE') {
    if (p1Run.status === 'RUNNING' || p2Run.status === 'RUNNING') {
      statusLabel = 'RUNNING';
      statusDetail = activeRun.current_task || currentStageLabel;
    } else if (p1Run.status === 'AWAITING_USER_APPROVAL') {
      statusLabel = 'AWAITING APPROVAL';
      statusDetail = 'Human Novel Approval Required';
    } else if (
      p1Run.status === 'ERROR' ||
      p2Run.status === 'ERROR' ||
      project.automation_run.status === 'failed' ||
      project.automation_run.status === 'blocked'
    ) {
      statusLabel = 'NEEDS ATTENTION';
      statusDetail = activeRun.error_message || currentStageLabel;
    } else {
      statusLabel = 'ACTIVE';
    }
  } else if (category === 'CANCELLED') {
    statusLabel = 'CANCELLED';
    statusDetail = checkpointId
      ? `Cancelled · Checkpoint ${checkpointId} saved`
      : 'Intermediate results preserved';
  } else if (category === 'COMPLETED') {
    statusLabel = 'COMPLETED';
    statusDetail = `${project.shots.length} Shots · ${project.chapters.length} Chapters`;
  } else {
    statusLabel = 'SAVED';
    statusDetail = project.story_input.raw_idea.trim()
      ? 'Ready to continue'
      : 'New saved workspace';
  }

  const progressPercent = computeProjectProgress(project);
  const genreLabel =
    project.project.genre.length > 0
      ? project.project.genre.slice(0, 2).join(' · ')
      : project.story_input.genre.trim() || 'Burmese Cinema';

  return {
    projectId: project.project.project_id,
    title: project.project.title || 'Untitled Story',
    genreLabel,
    category,
    statusLabel,
    statusDetail,
    currentProcess,
    currentProcessKind,
    pausedProcessKind,
    currentStageLabel,
    checkpointId,
    progressPercent,
    chaptersCount: project.chapters.length,
    scenesCount: project.scenes.length,
    shotsCount: project.shots.length,
    updatedAt: project.project.updated_at,
    thumbnail: getProjectThumbnail(project),
    openTargetSection: getProjectLibraryOpenTarget(project),
    canResume: category === 'PAUSED' || (category === 'CANCELLED' && Boolean(checkpointId)),
    isRunning: p1Run.status === 'RUNNING' || p2Run.status === 'RUNNING',
    isAwaitingApproval:
      p1Run.status === 'AWAITING_USER_APPROVAL' && p2Run.status === 'IDLE',
    isCompleted: category === 'COMPLETED',
  };
}

export type ProjectLibrarySortOption =
  | 'updated_desc'
  | 'updated_asc'
  | 'title_asc'
  | 'progress_desc';

export function computeProjectLibraryCounts(
  projects: NovelProject[]
): ProjectLibraryCounts {
  const uniqueProjects = deduplicateProjectsNewestFirst(projects);
  const counts: ProjectLibraryCounts = {
    ALL: uniqueProjects.length,
    SAVED: 0,
    PAUSED: 0,
    ACTIVE: 0,
    CANCELLED: 0,
    COMPLETED: 0,
  };

  for (const project of uniqueProjects) {
    const category = classifyProjectLibraryCategory(project);
    counts[category] += 1;
  }

  return counts;
}

export function filterAndSortProjectLibrary(
  projects: NovelProject[],
  options: {
    filter: ProjectLibraryFilter;
    query: string;
    sort?: ProjectLibrarySortOption;
  }
): ProjectLibraryCardMeta[] {
  const q = options.query.trim().toLowerCase();
  const sortMode: ProjectLibrarySortOption = options.sort ?? 'updated_desc';
  const uniqueProjects = deduplicateProjectsNewestFirst(projects);

  const paired = uniqueProjects.map((raw) => ({
    raw,
    card: buildProjectLibraryCardMeta(raw),
    updatedMs: Date.parse(raw.project.updated_at || raw.project.created_at || '') || 0,
  }));

  paired.sort((a, b) => {
    if (sortMode === 'updated_asc') {
      return a.updatedMs - b.updatedMs;
    }
    if (sortMode === 'title_asc') {
      return a.card.title.localeCompare(b.card.title);
    }
    if (sortMode === 'progress_desc') {
      const diff = b.card.progressPercent - a.card.progressPercent;
      return diff !== 0 ? diff : b.updatedMs - a.updatedMs;
    }
    return b.updatedMs - a.updatedMs;
  });

  return paired
    .filter(({ raw, card }) => {
      if (options.filter !== 'ALL' && card.category !== options.filter) {
        return false;
      }
      if (!q) return true;
      return (
        card.title.toLowerCase().includes(q) ||
        card.projectId.toLowerCase().includes(q) ||
        card.genreLabel.toLowerCase().includes(q) ||
        card.currentStageLabel.toLowerCase().includes(q) ||
        card.currentProcess.toLowerCase().includes(q) ||
        card.statusLabel.toLowerCase().includes(q) ||
        raw.story_input.raw_idea.toLowerCase().includes(q) ||
        raw.story_bible.premise.toLowerCase().includes(q)
      );
    })
    .map(({ card }) => card);
}

export interface HomeProjectsOverview {
  totalProjects: number;
  activeProjects: number;
  completedProjects: number;
  pausedProjects: number;
}

function deduplicateProjectsNewestFirst(projects: NovelProject[]): NovelProject[] {
  const deduped = new Map<string, NovelProject>();
  for (const project of projects) {
    const id = project.project.project_id;
    if (!id) continue;
    const existing = deduped.get(id);
    if (!existing) {
      deduped.set(id, project);
      continue;
    }
    const existingMs = Date.parse(existing.project.updated_at || existing.project.created_at || '') || 0;
    const candidateMs = Date.parse(project.project.updated_at || project.project.created_at || '') || 0;
    if (candidateMs >= existingMs) {
      deduped.set(id, project);
    }
  }
  return Array.from(deduped.values());
}

export function computeHomeProjectsOverview(
  projects: NovelProject[]
): HomeProjectsOverview {
  const uniqueProjects = deduplicateProjectsNewestFirst(projects);
  const counts = computeProjectLibraryCounts(uniqueProjects);
  return {
    totalProjects: counts.ALL,
    activeProjects: counts.ACTIVE,
    completedProjects: counts.COMPLETED,
    pausedProjects: counts.PAUSED,
  };
}

export function hasValidTimestamp(isoTimestamp: string | null | undefined): boolean {
  if (!isoTimestamp || typeof isoTimestamp !== 'string') return false;
  const parsed = Date.parse(isoTimestamp);
  return Number.isFinite(parsed);
}

export function selectRecentProjectsForHome(
  projects: NovelProject[],
  limit = 6
): ProjectLibraryCardMeta[] {
  const sorted = deduplicateProjectsNewestFirst(projects).sort((a, b) => {
    const aMs = Date.parse(a.project.updated_at || a.project.created_at || '') || 0;
    const bMs = Date.parse(b.project.updated_at || b.project.created_at || '') || 0;
    return bMs - aMs;
  });

  return sorted.slice(0, Math.max(0, limit)).map((p) => buildProjectLibraryCardMeta(p));
}

