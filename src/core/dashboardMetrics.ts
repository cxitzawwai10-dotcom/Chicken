import { areAllChaptersApproved, getStageLabel } from './studioEngine';
import {
  buildStudioProductionSnapshot,
  getCanonicalProductionStatus,
  type CanonicalProductionStatus,
} from './studioProductionMapper';
import type { NovelProject, WorkflowNotificationEvent } from './types';

export type DashboardTargetSection =
  | 'dashboard'
  | 'project_library'
  | 'novel_dashboard'
  | 'cinematic_dashboard'
  | 'new_story'
  | 'story_outline'
  | 'story_blueprint'
  | 'architect'
  | 'novel'
  | 'bible'
  | 'screenplay'
  | 'scenes'
  | 'shots'
  | 'export'
  | 'settings'
  | 'api_manager'
  | 'v2_preview'
  | 'v2_studio';

export type ProjectStatusKind = 'completed' | 'in_progress' | 'needs_revision' | 'draft';

export interface ProjectStatusSummary {
  kind: ProjectStatusKind;
  label: string;
  productionStatus: CanonicalProductionStatus;
  stageTitle: string;
  progressPercent: number;
}

export interface DashboardStatistics {
  totalProjects: number;
  activeProductions: number;
  completedProjectsCount: number;
  completedShots: number;
  totalShots: number;
  recentExports: number;
  approvedChaptersTotal: number;
  totalScenes: number;
}

export type FiveStageKey = 'novel' | 'script' | 'scene' | 'shot' | 'final_output';
export type FiveStageStatus = 'completed' | 'current' | 'upcoming' | 'attention';

export interface FiveStageStep {
  key: FiveStageKey;
  label: string;
  status: FiveStageStatus;
  detail: string;
}

export type TimelineContentType =
  | 'Generated Image'
  | 'Generated Scene'
  | 'Generated Shot'
  | 'AI Prompt'
  | 'Final Export'
  | 'Novel Chapter';

export interface MixedTimelineItem {
  id: string;
  contentType: TimelineContentType;
  shortLabel: string;
  title: string;
  subtitle: string;
  projectId: string;
  projectTitle: string;
  timestamp: string;
  thumbnail: string;
  targetSection: DashboardTargetSection;
  sceneId?: string;
}

export interface WorkflowActivityRow {
  id: string;
  label: string;
  detail: string;
  status: 'completed' | 'processing' | 'paused' | 'cancelled' | 'pending' | 'failed' | 'blocked';
  timestamp: string | null;
  stageNumber: number;
}

export interface DashboardWorkflowSummary {
  projectTitle: string;
  overallProgress: number;
  currentStageLabel: string;
  processingStatus: 'Processing' | 'Paused' | 'Cancelled' | 'Completed' | 'Needs Attention' | 'Idle';
  completedStagesCount: number;
  totalStagesCount: number;
  rows: WorkflowActivityRow[];
}

export const STUDIO_THUMBNAILS = {
  backdrop: '/src/assets/images/hollywood_studio_backdrop_1795109927121.jpg',
  literary: '/src/assets/images/studio_literary_desk_1795092930751.jpg',
  screenplay: '/src/assets/images/env_screenplay_camera_1795109928104.jpg',
  filmstrip: '/src/assets/images/filmstrip_frame_cinema_1795109928297.jpg',
  grading: '/src/assets/images/env_prompts_grading_1795109928167.jpg',
  premiere: '/src/assets/images/env_final_premiere_1795109928601.jpg',
} as const;

export function getProjectThumbnail(project: NovelProject): string {
  const idMatch = project.project.project_id.match(/(\d+)/);
  const numericSeed = idMatch ? Number(idMatch[1]) : 0;

  if (project.automation_run.status === 'completed' && project.shots.length > 0) {
    const pool = [
      STUDIO_THUMBNAILS.filmstrip,
      STUDIO_THUMBNAILS.premiere,
      STUDIO_THUMBNAILS.grading,
      STUDIO_THUMBNAILS.screenplay,
    ];
    return pool[numericSeed % pool.length];
  }
  if (project.scenes.length > 0) {
    return STUDIO_THUMBNAILS.screenplay;
  }
  if (project.chapters.length > 0 || project.story_bible.premise.trim()) {
    return STUDIO_THUMBNAILS.literary;
  }
  return numericSeed % 2 === 0 ? STUDIO_THUMBNAILS.backdrop : STUDIO_THUMBNAILS.filmstrip;
}

export function computeProjectProgress(project: NovelProject): number {
  const totalScenes = project.scenes.length;
  const totalShots = project.shots.length;
  const approvedParts = project.chapters.reduce(
    (sum, ch) => sum + ch.parts.filter((p) => p.approval_status === 'approved').length,
    0
  );
  const approvedChapters = project.chapters.filter(
    (c) => c.approval_status === 'approved'
  ).length;
  const allShotsApproved =
    totalShots > 0 && project.shots.every((sh) => sh.approval_status === 'approved');
  const automationFailedOrBlocked =
    project.automation_run.status === 'failed' ||
    project.automation_run.status === 'blocked' ||
    project.automation_run.status === 'paused' ||
    project.automation_run.status === 'cancelled';
  const automationCompleted = project.automation_run.status === 'completed';

  const p1Run = project.process_architecture?.process_01_run;
  const p2Run = project.process_architecture?.process_02_run;
  const hasCanonicalRuns = Boolean(
    (p1Run && p1Run.status !== 'IDLE') || (p2Run && p2Run.status !== 'IDLE')
  );
  const canonicalPrimaryRun =
    p2Run && p2Run.status !== 'IDLE' ? p2Run : p1Run && p1Run.status !== 'IDLE' ? p1Run : null;

  const isPausedOrCancelledOrRunning = hasCanonicalRuns
    ? canonicalPrimaryRun?.status === 'RUNNING' ||
      canonicalPrimaryRun?.status === 'PAUSED' ||
      canonicalPrimaryRun?.status === 'CANCELLED'
    : project.automation_run.status === 'running' ||
      project.automation_run.status === 'paused' ||
      project.automation_run.status === 'cancelled';

  if (isPausedOrCancelledOrRunning) {
    const snap = buildStudioProductionSnapshot(project.automation_run, project);
    return Math.min(99, Math.max(0, snap.progressPercent));
  }

  const hasAnySeed =
    project.novel_ideas.length > 0 ||
    Boolean(project.story_input.raw_idea.trim()) ||
    Boolean(project.story_bible.premise.trim()) ||
    project.chapters.length > 0;

  if (!hasAnySeed) {
    return 0;
  }

  let progressPct = 8;
  if (project.novel_ideas.length > 0 || project.story_input.raw_idea.trim()) progressPct = 15;
  if (project.selected_idea_id || project.input_profile) progressPct = 25;
  if (project.story_concept.approval_status === 'approved') progressPct = 35;
  if (project.workflow.architecture_approved) progressPct = 45;
  if (project.workflow.outline_approved) progressPct = 55;
  if (approvedParts > 0 || project.chapters.some((c) => c.parts.length > 0)) progressPct = 65;
  if (approvedChapters > 0) progressPct = 75;
  if (areAllChaptersApproved(project)) progressPct = 82;
  if (project.complete_novel_review.approval_status === 'approved') progressPct = 88;
  if (totalScenes > 0) progressPct = 92;
  if (totalShots > 0) progressPct = 96;
  const pendingNovelApproval = p1Run?.status === 'AWAITING_USER_APPROVAL';
  if (
    !automationFailedOrBlocked &&
    !pendingNovelApproval &&
    (automationCompleted || (allShotsApproved && areAllChaptersApproved(project) && totalShots > 0))
  ) {
    progressPct = 100;
  }
  return progressPct;
}

export function getProjectStatusSummary(project: NovelProject): ProjectStatusSummary {
  const progressPercent = computeProjectProgress(project);
  const stageInfo = getStageLabel(project.workflow.current_stage);
  const p1Run = project.process_architecture?.process_01_run;
  const p2Run = project.process_architecture?.process_02_run;
  const hasCanonicalRuns = Boolean(
    (p1Run && p1Run.status !== 'IDLE') || (p2Run && p2Run.status !== 'IDLE')
  );
  const canonicalPrimaryRun =
    p2Run && p2Run.status !== 'IDLE' ? p2Run : p1Run && p1Run.status !== 'IDLE' ? p1Run : null;

  const productionStatus = getCanonicalProductionStatus(project.automation_run.status);
  const checkpointLabel =
    canonicalPrimaryRun?.checkpoint?.current_stage_label ??
    project.automation_run.production_checkpoint?.current_stage_label;

  const isCancelled = hasCanonicalRuns
    ? canonicalPrimaryRun?.status === 'CANCELLED'
    : project.automation_run.status === 'cancelled';

  if (isCancelled) {
    return {
      kind: 'needs_revision',
      label: 'CANCELLED',
      productionStatus: 'CANCELLED',
      stageTitle: checkpointLabel || stageInfo.en,
      progressPercent,
    };
  }

  if (p1Run?.status === 'AWAITING_USER_APPROVAL') {
    return {
      kind: 'needs_revision',
      label: 'AWAITING APPROVAL',
      productionStatus: 'PAUSED',
      stageTitle: 'Full Novel Review Gate',
      progressPercent,
    };
  }

  const isPaused = hasCanonicalRuns
    ? canonicalPrimaryRun?.status === 'PAUSED'
    : project.automation_run.status === 'paused';

  if (isPaused) {
    return {
      kind: 'in_progress',
      label: 'PAUSED',
      productionStatus: 'PAUSED',
      stageTitle: checkpointLabel || stageInfo.en,
      progressPercent,
    };
  }

  if (
    project.automation_run.status === 'failed' ||
    project.automation_run.status === 'blocked' ||
    canonicalPrimaryRun?.status === 'ERROR' ||
    project.workflow.approval_status === 'needs_revision' ||
    project.workflow.generation_status === 'failed' ||
    project.workflow.generation_status === 'interrupted'
  ) {
    return {
      kind: 'needs_revision',
      label: 'Needs Attention',
      productionStatus,
      stageTitle: stageInfo.en,
      progressPercent,
    };
  }

  if (progressPercent === 100) {
    return {
      kind: 'completed',
      label: 'COMPLETED',
      productionStatus: 'COMPLETED',
      stageTitle: 'Final Output Ready',
      progressPercent: 100,
    };
  }

  const hasStarted =
    project.automation_run.status === 'running' ||
    canonicalPrimaryRun?.status === 'RUNNING' ||
    project.chapters.length > 0 ||
    project.scenes.length > 0 ||
    project.shots.length > 0 ||
    project.novel_ideas.length > 0 ||
    Boolean(project.story_input.raw_idea.trim()) ||
    Boolean(project.story_bible.premise.trim());

  if (hasStarted) {
    const isRunning =
      project.automation_run.status === 'running' ||
      p1Run?.status === 'RUNNING' ||
      p2Run?.status === 'RUNNING';
    return {
      kind: 'in_progress',
      label: isRunning ? 'RUNNING' : 'In Progress',
      productionStatus,
      stageTitle: stageInfo.en,
      progressPercent,
    };
  }

  return {
    kind: 'draft',
    label: 'Draft',
    productionStatus,
    stageTitle: 'Story Setup',
    progressPercent,
  };
}

export function computeDashboardStatistics(projects: NovelProject[]): DashboardStatistics {
  let activeProductions = 0;
  let completedProjectsCount = 0;
  let completedShots = 0;
  let totalShots = 0;
  let recentExports = 0;
  let approvedChaptersTotal = 0;
  let totalScenes = 0;

  for (const p of projects) {
    const status = getProjectStatusSummary(p);
    if (
      p.automation_run.status !== 'cancelled' &&
      (status.kind === 'in_progress' || status.kind === 'needs_revision')
    ) {
      activeProductions += 1;
    } else if (status.kind === 'completed') {
      completedProjectsCount += 1;
    }

    totalShots += p.shots.length;
    const isCompletedProject = p.automation_run.status === 'completed';
    completedShots += p.shots.filter(
      (sh) => sh.approval_status === 'approved' || isCompletedProject
    ).length;

    recentExports += p.export_history.length;
    approvedChaptersTotal += p.chapters.filter(
      (ch) => ch.approval_status === 'approved'
    ).length;
    totalScenes += p.scenes.length;
  }

  return {
    totalProjects: projects.length,
    activeProductions,
    completedProjectsCount,
    completedShots,
    totalShots,
    recentExports,
    approvedChaptersTotal,
    totalScenes,
  };
}

export function selectFeaturedAndOtherProjects(
  projects: NovelProject[],
  activeProjectId: string
): {
  featured: NovelProject | null;
  others: NovelProject[];
} {
  if (projects.length === 0) {
    return { featured: null, others: [] };
  }

  const sortedByUpdated = [...projects].sort(
    (a, b) =>
      new Date(b.project.updated_at).getTime() - new Date(a.project.updated_at).getTime()
  );

  const active = projects.find((p) => p.project.project_id === activeProjectId) ?? null;
  const activeHasContent =
    active !== null &&
    (active.chapters.length > 0 ||
      active.scenes.length > 0 ||
      active.shots.length > 0 ||
      active.novel_ideas.length > 0 ||
      Boolean(active.story_input.raw_idea.trim()));

  const richestProject =
    sortedByUpdated.find(
      (p) => p.shots.length > 0 || p.scenes.length > 0 || p.chapters.length > 0
    ) ?? sortedByUpdated[0];

  const featured = activeHasContent ? active! : active ?? richestProject;
  const others = sortedByUpdated.filter(
    (p) => p.project.project_id !== featured.project.project_id
  );

  return { featured, others };
}

export function computeFiveStagePipeline(project: NovelProject): FiveStageStep[] {
  const novelDone =
    areAllChaptersApproved(project) &&
    (project.complete_novel_review.approval_status === 'approved' ||
      project.scenes.length > 0 ||
      project.automation_run.status === 'completed');

  const novelStarted =
    project.chapters.length > 0 ||
    project.story_bible.premise.trim().length > 0 ||
    project.novel_ideas.length > 0 ||
    project.story_input.raw_idea.trim().length > 0;

  const scriptDone =
    project.scenes.length > 0 &&
    (project.workflow.screenplay_approval_status === 'approved' ||
      project.scenes.every((s) => s.approval_status === 'approved') ||
      project.shots.length > 0);

  const scriptStarted =
    project.complete_novel_review.approval_status === 'approved' ||
    project.scenes.length > 0 ||
    project.workflow.current_stage === 'ready_for_screenplay';

  const sceneDone =
    project.scenes.length > 0 &&
    (project.scenes.every((s) => s.approval_status === 'approved') || project.shots.length > 0);

  const sceneStarted = project.scenes.length > 0;

  const shotDone =
    project.shots.length > 0 &&
    (project.shots.every((sh) => sh.approval_status === 'approved') ||
      project.automation_run.status === 'completed');

  const shotStarted = project.shots.length > 0;

  const hasError =
    project.automation_run.status === 'failed' || project.automation_run.status === 'blocked';

  const finalDone =
    !hasError &&
    shotDone &&
    (project.automation_run.status === 'completed' ||
      project.export_history.length > 0 ||
      (areAllChaptersApproved(project) && project.shots.every((sh) => sh.approval_status === 'approved')));

  const rawStates: Array<{
    key: FiveStageKey;
    label: string;
    done: boolean;
    started: boolean;
    detail: string;
  }> = [
    {
      key: 'novel',
      label: 'Novel',
      done: novelDone,
      started: novelStarted,
      detail: `${project.chapters.length} Ch`,
    },
    {
      key: 'script',
      label: 'Script',
      done: scriptDone,
      started: scriptStarted,
      detail: project.scenes.length > 0 ? 'Adapted' : 'Pending',
    },
    {
      key: 'scene',
      label: 'Scene',
      done: sceneDone,
      started: sceneStarted,
      detail: `${project.scenes.length} Sc`,
    },
    {
      key: 'shot',
      label: 'Shot',
      done: shotDone,
      started: shotStarted,
      detail: `${project.shots.length} Sh`,
    },
    {
      key: 'final_output',
      label: 'Final Output',
      done: finalDone,
      started: shotDone,
      detail: project.export_history.length > 0 ? `${project.export_history.length} Exp` : 'Flow AI',
    },
  ];

  let foundCurrent = false;
  return rawStates.map((item) => {
    if (item.done) {
      return {
        key: item.key,
        label: item.label,
        status: 'completed',
        detail: item.detail,
      };
    }
    if (!foundCurrent) {
      foundCurrent = true;
      return {
        key: item.key,
        label: item.label,
        status: hasError ? 'attention' : 'current',
        detail: item.detail,
      };
    }
    return {
      key: item.key,
      label: item.label,
      status: 'upcoming',
      detail: item.detail,
    };
  });
}

export function getContinueTargetSection(project: NovelProject): DashboardTargetSection {
  if (project.automation_run.status === 'completed' && project.shots.length > 0) {
    return 'export';
  }
  if (project.shots.length > 0) {
    return project.shots.every((s) => s.approval_status === 'approved') ? 'export' : 'shots';
  }
  if (project.scenes.length > 0) {
    const anyApprovedScene = project.scenes.some((s) => s.approval_status === 'approved');
    return anyApprovedScene ? 'shots' : 'scenes';
  }
  if (project.complete_novel_review.approval_status === 'approved') {
    return 'screenplay';
  }
  if (project.workflow.architecture_approved && project.workflow.outline_approved) {
    return 'novel';
  }
  if (project.story_bible.premise.trim().length > 0 || project.chapter_outline.length > 0) {
    return 'architect';
  }
  return 'new_story';
}

export function buildMixedRecentTimeline(projects: NovelProject[]): MixedTimelineItem[] {
  const items: MixedTimelineItem[] = [];

  for (const project of projects) {
    const pid = project.project.project_id;
    const pTitle = project.project.title;

    if (project.story_concept.concept_summary.trim()) {
      const ts = project.story_concept.updated_at || project.project.updated_at;
      items.push({
        id: `${pid}_CONCEPT`,
        contentType: 'Generated Image',
        shortLabel: 'Story Visual',
        title: `${pTitle} — Concept Keyframe`,
        subtitle: project.story_concept.target_tone || 'Cinematic concept & visual mood',
        projectId: pid,
        projectTitle: pTitle,
        timestamp: ts,
        thumbnail: STUDIO_THUMBNAILS.filmstrip,
        targetSection: 'new_story',
      });
    }

    for (const ch of project.chapters) {
      const latestPart = ch.parts[ch.parts.length - 1];
      const ts =
        ch.approved_at ||
        latestPart?.approved_at ||
        latestPart?.versions?.[latestPart.versions.length - 1]?.created_at ||
        project.project.updated_at;
      items.push({
        id: `${pid}_${ch.chapter_id}`,
        contentType: 'Novel Chapter',
        shortLabel: 'Chapters',
        title: `Ch ${ch.chapter_number}: ${ch.title}`,
        subtitle: `${ch.parts.length} part(s) · ${ch.approval_status}`,
        projectId: pid,
        projectTitle: pTitle,
        timestamp: ts,
        thumbnail: STUDIO_THUMBNAILS.literary,
        targetSection: 'novel',
      });
    }

    for (const sc of project.scenes) {
      items.push({
        id: `${pid}_${sc.scene_id}`,
        contentType: 'Generated Scene',
        shortLabel: 'Scenes',
        title: sc.scene_title || `Scene ${sc.scene_number}`,
        subtitle: `${sc.interior_or_exterior}. ${sc.location}`,
        projectId: pid,
        projectTitle: pTitle,
        timestamp: sc.updated_at || sc.created_at || project.project.updated_at,
        thumbnail: STUDIO_THUMBNAILS.screenplay,
        targetSection: 'scenes',
        sceneId: sc.scene_id,
      });
    }

    for (const sh of project.shots) {
      items.push({
        id: `${pid}_${sh.shot_id}`,
        contentType: 'Generated Shot',
        shortLabel: 'Shots',
        title: `${sh.shot_id} · ${sh.shot_type}`,
        subtitle: `${sh.camera_movement} · ${sh.shot_duration}`,
        projectId: pid,
        projectTitle: pTitle,
        timestamp: sh.updated_at || project.project.updated_at,
        thumbnail: STUDIO_THUMBNAILS.grading,
        targetSection: 'shots',
        sceneId: sh.scene_id,
      });

      if (sh.first_frame_prompt.trim() && sh.motion_prompt.trim()) {
        items.push({
          id: `${pid}_${sh.shot_id}_PROMPT`,
          contentType: 'AI Prompt',
          shortLabel: 'Prompts',
          title: `3-Box Flow Prompt · ${sh.shot_id}`,
          subtitle: sh.first_frame_prompt.slice(0, 90),
          projectId: pid,
          projectTitle: pTitle,
          timestamp: sh.updated_at || project.project.updated_at,
          thumbnail: STUDIO_THUMBNAILS.literary,
          targetSection: 'export',
          sceneId: sh.scene_id,
        });
      }
    }

    for (const exp of project.export_history) {
      items.push({
        id: `${pid}_${exp.export_id}`,
        contentType: 'Final Export',
        shortLabel: 'Exports',
        title: `Export (${exp.format.toUpperCase()})`,
        subtitle: `${exp.approved_chapters_count} chapters · ${exp.approved_parts_count} parts`,
        projectId: pid,
        projectTitle: pTitle,
        timestamp: exp.exported_at,
        thumbnail: STUDIO_THUMBNAILS.premiere,
        targetSection: 'export',
      });
    }
  }

  return items.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export function selectMixedTimelinePreview(
  items: MixedTimelineItem[],
  count = 4
): MixedTimelineItem[] {
  if (items.length <= count) return items;

  const picked: MixedTimelineItem[] = [];
  const usedIds = new Set<string>();
  const preferredOrder: TimelineContentType[] = [
    'Generated Image',
    'Generated Scene',
    'Generated Shot',
    'AI Prompt',
    'Final Export',
    'Novel Chapter',
  ];

  for (const type of preferredOrder) {
    if (picked.length >= count) break;
    const match = items.find((item) => item.contentType === type && !usedIds.has(item.id));
    if (match) {
      picked.push(match);
      usedIds.add(match.id);
    }
  }

  for (const item of items) {
    if (picked.length >= count) break;
    if (!usedIds.has(item.id)) {
      picked.push(item);
      usedIds.add(item.id);
    }
  }

  return picked.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export function buildWorkflowActivitySummary(
  project: NovelProject
): DashboardWorkflowSummary {
  const overallProgress = computeProjectProgress(project);
  const stages = project.automation_run.stages ?? [];
  const completedStagesCount = stages.filter((s) => s.status === 'completed').length;
  const totalStagesCount = project.automation_run.total_stages || stages.length || 16;

  const p1Status = project.process_architecture?.process_01_run?.status;
  const p2Status = project.process_architecture?.process_02_run?.status;

  let processingStatus: DashboardWorkflowSummary['processingStatus'] = 'Idle';
  if (
    project.automation_run.status === 'running' ||
    p1Status === 'RUNNING' ||
    p2Status === 'RUNNING'
  ) {
    processingStatus = 'Processing';
  } else if (p1Status === 'AWAITING_USER_APPROVAL') {
    processingStatus = 'Needs Attention';
  } else if (
    project.automation_run.status === 'paused' ||
    p1Status === 'PAUSED' ||
    p2Status === 'PAUSED'
  ) {
    processingStatus = 'Paused';
  } else if (
    project.automation_run.status === 'cancelled' ||
    p1Status === 'CANCELLED' ||
    p2Status === 'CANCELLED'
  ) {
    processingStatus = 'Cancelled';
  } else if (
    project.automation_run.status === 'failed' ||
    project.automation_run.status === 'blocked' ||
    p1Status === 'ERROR' ||
    p2Status === 'ERROR'
  ) {
    processingStatus = 'Needs Attention';
  } else if (project.automation_run.status === 'completed' || overallProgress === 100) {
    processingStatus = 'Completed';
  }

  const activeOrFailed = stages.find(
    (s) =>
      s.status === 'processing' ||
      s.status === 'paused' ||
      s.status === 'cancelled' ||
      s.status === 'failed' ||
      s.status === 'blocked'
  );
  const lastCompleted = [...stages].reverse().find((s) => s.status === 'completed');
  const stageInfo = getStageLabel(project.workflow.current_stage);

  const currentStageLabel =
    activeOrFailed?.label ||
    (processingStatus === 'Completed'
      ? 'Final Output Ready'
      : lastCompleted?.label || stageInfo.en);

  // Build hybrid activity rows combining recently completed, active, and upcoming stages
  const rows: WorkflowActivityRow[] = [];

  if (stages.length > 0 && (completedStagesCount > 0 || activeOrFailed)) {
    const completed = stages.filter((s) => s.status === 'completed');
    const processing = stages.filter(
      (s) =>
        s.status === 'processing' ||
        s.status === 'paused' ||
        s.status === 'cancelled' ||
        s.status === 'failed' ||
        s.status === 'blocked'
    );
    const pending = stages.filter((s) => s.status === 'pending');

    const completedSliceCount = processing.length === 0 && pending.length === 0 ? 3 : 2;
    const picked: WorkflowNotificationEvent[] = [
      ...completed.slice(-completedSliceCount),
      ...processing.slice(0, 1),
      ...pending.slice(0, 2),
    ].slice(0, 4);

    for (const st of picked) {
      rows.push({
        id: st.id || st.stage_id,
        label: st.label,
        detail: st.detail,
        status: st.status,
        timestamp: st.status === 'pending' ? null : st.timestamp || project.project.updated_at,
        stageNumber: st.stage_number,
      });
    }
  } else {
    // Fallback to real manual workflow milestones when automation hasn't run yet
    const manualRows: WorkflowActivityRow[] = [
      {
        id: 'manual_story_dev',
        label: 'Novel & Story Development',
        detail:
          project.chapters.length > 0
            ? `${project.chapters.length} chapter(s) authored`
            : 'Awaiting story input or ideas',
        status: areAllChaptersApproved(project)
          ? 'completed'
          : project.chapters.length > 0 || project.story_input.raw_idea.trim()
          ? 'processing'
          : 'pending',
        timestamp:
          project.chapters.length > 0 || project.story_input.raw_idea.trim()
            ? project.project.updated_at
            : null,
        stageNumber: 1,
      },
      {
        id: 'manual_screenplay',
        label: 'Script & Scene Setup',
        detail:
          project.scenes.length > 0
            ? `${project.scenes.length} scene(s) structured`
            : 'Awaiting novel approval',
        status:
          project.scenes.length > 0 &&
          project.scenes.every((s) => s.approval_status === 'approved')
            ? 'completed'
            : project.scenes.length > 0
            ? 'processing'
            : 'pending',
        timestamp: project.scenes[0]?.updated_at || null,
        stageNumber: 2,
      },
      {
        id: 'manual_shots',
        label: 'Shot & Prompt Generation',
        detail:
          project.shots.length > 0
            ? `${project.shots.length} Flow AI shot(s) generated`
            : 'Awaiting approved scenes',
        status:
          project.shots.length > 0 &&
          project.shots.every((sh) => sh.approval_status === 'approved')
            ? 'completed'
            : project.shots.length > 0
            ? 'processing'
            : 'pending',
        timestamp: project.shots[0]?.updated_at || null,
        stageNumber: 3,
      },
    ];
    rows.push(...manualRows);
  }

  return {
    projectTitle: project.project.title,
    overallProgress,
    currentStageLabel,
    processingStatus,
    completedStagesCount,
    totalStagesCount,
    rows,
  };
}

export function formatRelativeTime(isoTimestamp: string | null | undefined, nowMs = Date.now()): string {
  if (!isoTimestamp) return 'Pending';
  const parsed = new Date(isoTimestamp).getTime();
  if (!Number.isFinite(parsed)) return 'Recently';
  const diffSec = Math.max(0, Math.floor((nowMs - parsed) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(parsed).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatShortDate(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return 'Not updated';
  const parsed = new Date(isoTimestamp);
  if (Number.isNaN(parsed.getTime())) return 'Not updated';
  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
