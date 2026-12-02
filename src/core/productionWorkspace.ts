import { buildCharacterIdentityLock, normalizeSceneCharacterReferences, resolveShotDialogueSpeakerIds, validateShotCharacterIds, validateShotDialogueSpeakerIds } from './characterIdentity';
import { formatRelativeTime } from './dashboardMetrics';
import {
  deriveProcess02State,
  extractThreePromptBoxes,
} from './twoStageProcess';
import type {
  CharacterVisualState,
  CinematicContinuityFinding,
  EnvironmentSetDressing,
  FrameVisualState,
  NotificationStageId,
  NovelProject,
  SceneRecord,
  ShotRecord,
} from './types';
import {
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
} from './visualStyleConfig';

export type ProductionWorkspaceStageId =
  | 'cinematic_dashboard'
  | 'screenplay'
  | 'scenes'
  | 'shots'
  | 'export';

export type ProductionStageStatus =
  | 'completed'
  | 'active'
  | 'pending'
  | 'locked'
  | 'failed';

export interface ProductionWorkspaceStageItem {
  id: ProductionWorkspaceStageId;
  stepNumber: string;
  label: string;
  shortLabel: string;
  status: ProductionStageStatus;
  reason?: string;
}

export interface ProductionOverviewMetrics {
  projectId: string;
  title: string;
  statusLabel: string;
  statusTone:
    | 'completed'
    | 'active'
    | 'paused'
    | 'cancelled'
    | 'failed'
    | 'locked'
    | 'saved';
  entryGateUnlocked: boolean;
  sourceLabel: string;
  sourceVersionId: string | null;
  sourceChaptersCount: number;
  sourceWordsCount: number;
  progressPercent: number;
  totalScenes: number;
  approvedScenes: number;
  pendingScenes: number;
  revisionScenes: number;
  totalShots: number;
  approvedShots: number;
  pendingShots: number;
  revisionShots: number;
  threeBoxReadyShots: number;
  totalPromptBoxes: number;
  completedP2Stages: number;
  totalP2Stages: number;
  currentP2StageLabel: string;
  unresolvedFindingsCount: number;
  criticalFindingsCount: number;
  openIssuesCount: number;
  startEndPairsCount: number;
  animationTypeLabel: string;
  artStyleLabel: string;
  animationStyleLabel: string;
  referenceImageUrl: string | null;
  environmentsCount: number;
  charactersCount: number;
  propsCount: number;
  staleScenesCount: number;
  staleShotsCount: number;
}

export type ShotQualityStatus = 'passed' | 'warning' | 'failed' | 'pending';

export interface ShotQualityAndContinuitySummary {
  shotId: string;
  qualityStatus: ShotQualityStatus;
  qualityLabel: string;
  threeBoxesComplete: boolean;
  populatedBoxesCount: number;
  startFrameState: FrameVisualState | null;
  endFrameState: FrameVisualState | null;
  hasStartEndPair: boolean;
  atomicBeatsCount: number;
  unresolvedFindings: CinematicContinuityFinding[];
  criticalFindingsCount: number;
  transitionWarnings: string[];
  identityWarnings: string[];
  transitionValidated: boolean;
}

export interface ProductionSceneGroup {
  scene: SceneRecord;
  shots: ShotRecord[];
  approvedShotsCount: number;
  pendingShotsCount: number;
  revisionShotsCount: number;
  threeBoxReadyCount: number;
  startEndPairsCount: number;
  environment: EnvironmentSetDressing | null;
  characterProfiles: CharacterVisualState[];
  unresolvedFindingsCount: number;
  criticalFindingsCount: number;
}

export interface ProductionQualityAuditBreakdown {
  passedShotsCount: number;
  warningShotsCount: number;
  failedShotsCount: number;
  pendingShotsCount: number;
  unresolvedFindingsCount: number;
  criticalFindingsCount: number;
  openIssuesCount: number;
  overallStatus: ShotQualityStatus;
  overallLabel: string;
}

export function resolveProductionWorkflowStatusText(project: NovelProject): {
  label: string;
  tone: ProductionOverviewMetrics['statusTone'];
} {
  const p2 = deriveProcess02State(project);
  const run = p2.executionState;

  if (run.status === 'RUNNING') {
    return {
      label: `Running · ${run.progress_percent}%`,
      tone: 'active',
    };
  }
  if (run.status === 'PAUSED') {
    return {
      label: `Paused · ${run.progress_percent}%`,
      tone: 'paused',
    };
  }
  if (run.status === 'ERROR') {
    return {
      label: 'Attention Required',
      tone: 'failed',
    };
  }
  if (run.status === 'CANCELLED') {
    return {
      label: 'Cancelled',
      tone: 'cancelled',
    };
  }
  if (!p2.entryGateUnlocked) {
    return {
      label: 'Awaiting Approved Novel',
      tone: 'locked',
    };
  }
  if (p2.finalOutputReady) {
    return {
      label: 'Production Complete',
      tone: 'completed',
    };
  }
  if (p2.shotsTotal > 0) {
    return {
      label: `Shots · ${p2.shotsApproved}/${p2.shotsTotal} Approved`,
      tone: 'active',
    };
  }
  if (p2.scenesTotal > 0) {
    return {
      label: `Scenes · ${p2.scenesApproved}/${p2.scenesTotal} Approved`,
      tone: 'active',
    };
  }
  return {
    label: 'Ready for Production',
    tone: 'saved',
  };
}

export function formatProductionSaveStatus(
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

export function deriveProductionWorkspaceStages(
  project: NovelProject,
  activeSection: ProductionWorkspaceStageId
): ProductionWorkspaceStageItem[] {
  const p2 = deriveProcess02State(project);
  const run = p2.executionState;
  const hasFailedIssue =
    run.status === 'ERROR' || run.issues.some((iss) => !iss.repaired);

  const screenplayDone =
    p2.screenplayStatus === 'approved' ||
    (p2.scenesTotal > 0 && p2.scenesApproved === p2.scenesTotal);
  const scenesDone = p2.scenesTotal > 0 && p2.scenesApproved === p2.scenesTotal;
  const shotsDone =
    p2.shotsTotal > 0 &&
    p2.shotsApproved === p2.shotsTotal &&
    p2.shotsWithCompleteThreeBoxes === p2.shotsTotal;

  const statusFor = (
    id: ProductionWorkspaceStageId,
    isDone: boolean,
    isLocked = false,
    isFailed = false
  ): ProductionStageStatus => {
    if (activeSection === id) return 'active';
    if (isLocked) return 'locked';
    if (isFailed) return 'failed';
    if (isDone) return 'completed';
    return 'pending';
  };

  return [
    {
      id: 'cinematic_dashboard',
      stepNumber: '01',
      label: 'Production Overview',
      shortLabel: 'Overview',
      status: statusFor(
        'cinematic_dashboard',
        p2.finalOutputReady,
        false,
        hasFailedIssue && !p2.finalOutputReady
      ),
    },
    {
      id: 'screenplay',
      stepNumber: '02',
      label: 'Screenplay',
      shortLabel: 'Screenplay',
      status: statusFor(
        'screenplay',
        screenplayDone,
        !p2.entryGateUnlocked && p2.scenesTotal === 0
      ),
      reason:
        !p2.entryGateUnlocked && p2.scenesTotal === 0
          ? 'Approve novel or import standalone manuscript first'
          : undefined,
    },
    {
      id: 'scenes',
      stepNumber: '03',
      label: 'Scene Studio',
      shortLabel: 'Scenes',
      status: statusFor('scenes', scenesDone, p2.scenesTotal === 0 && !p2.entryGateUnlocked),
      reason:
        p2.scenesTotal === 0 && !p2.entryGateUnlocked
          ? 'Generate or create scenes after unlocking Process 02'
          : undefined,
    },
    {
      id: 'shots',
      stepNumber: '04',
      label: 'Shot & AI Studio',
      shortLabel: 'Shot Studio',
      status: statusFor(
        'shots',
        shotsDone,
        p2.scenesTotal === 0 && p2.shotsTotal === 0,
        (project.cinematic_intelligence?.continuity_findings ?? []).some(
          (f) => !f.resolved && f.severity === 'CRITICAL'
        )
      ),
      reason:
        p2.scenesTotal === 0 && p2.shotsTotal === 0
          ? 'Create or generate scenes first'
          : undefined,
    },
    {
      id: 'export',
      stepNumber: '05',
      label: 'Final Output',
      shortLabel: 'Output',
      status: statusFor('export', p2.finalOutputReady, !p2.finalOutputReady),
      reason: !p2.finalOutputReady
        ? 'Unlocks after Stage 16 Final Output Ready'
        : undefined,
    },
  ];
}

export function computeProductionOverviewMetrics(
  project: NovelProject
): ProductionOverviewMetrics {
  const p2 = deriveProcess02State(project);
  const run = p2.executionState;
  const { label: statusLabel, tone: statusTone } =
    resolveProductionWorkflowStatusText(project);

  const selectedChapterId = p2.selectedChapterId;
  const scopedScenes = selectedChapterId
    ? project.scenes.filter((s) => s.source_chapter_id === selectedChapterId)
    : project.scenes;
  const scopedSceneIds = new Set(scopedScenes.map((s) => s.scene_id));
  const scopedShots = selectedChapterId
    ? project.shots.filter((sh) => scopedSceneIds.has(sh.scene_id))
    : project.shots;

  const pendingScenes = scopedScenes.filter(
    (s) =>
      s.approval_status === 'pending_user_approval' ||
      s.approval_status === 'draft' ||
      s.approval_status === 'generated'
  ).length;
  const revisionScenes = scopedScenes.filter(
    (s) =>
      s.approval_status === 'needs_revision' ||
      s.approval_status === 'rejected'
  ).length;

  const approvedShots = scopedShots.filter(
    (sh) => sh.approval_status === 'approved'
  ).length;
  const revisionShots = scopedShots.filter(
    (sh) =>
      sh.approval_status === 'needs_revision' ||
      sh.approval_status === 'rejected'
  ).length;
  const pendingShots = Math.max(
    0,
    scopedShots.length - approvedShots - revisionShots
  );

  const completedP2Stages = run.stages.filter(
    (st) => st.status === 'completed'
  ).length;
  const currentStage =
    run.stages.find((st) => st.status === 'processing' || st.status === 'paused' || st.status === 'failed') ||
    [...run.stages].reverse().find((st) => st.status === 'completed') ||
    run.stages[0];

  const ci = project.cinematic_intelligence;
  const unresolvedFindings = (ci?.continuity_findings ?? []).filter(
    (f) => !f.resolved
  );
  const criticalFindings = unresolvedFindings.filter(
    (f) => f.severity === 'CRITICAL'
  );
  const openIssues = run.issues.filter((iss) => !iss.repaired);

  const frameStates = ci?.frame_states ?? [];
  const startShotIds = new Set(
    frameStates.filter((fs) => fs.frame_role === 'start').map((fs) => fs.shot_id)
  );
  const endShotIds = new Set(
    frameStates.filter((fs) => fs.frame_role === 'end').map((fs) => fs.shot_id)
  );
  let startEndPairsCount = 0;
  for (const sh of scopedShots) {
    if (
      (startShotIds.has(sh.shot_id) && endShotIds.has(sh.shot_id)) ||
      (Boolean(sh.start_frame_state_id) && Boolean(sh.end_frame_state_id))
    ) {
      startEndPairsCount += 1;
    }
  }

  const normalizedVisual = normalizeVisualStyleConfig(
    p2.approvedNovelSnapshot?.visualStyleConfig ?? project.visualStyleConfig
  );
  const resolvedVisual = resolveEffectiveVisualStyle(normalizedVisual);

  const snap = p2.approvedNovelSnapshot;

  return {
    projectId: project.project.project_id,
    title: snap?.novel_title || project.project.title || 'Untitled Production',
    statusLabel,
    statusTone,
    entryGateUnlocked: p2.entryGateUnlocked,
    sourceLabel: snap
      ? snap.source_mode === 'standalone_approved_import'
        ? 'Standalone Approved Novel'
        : 'Process 01 Approved Snapshot'
      : 'Awaiting Approved Novel',
    sourceVersionId: snap?.version_id ?? null,
    sourceChaptersCount: snap?.chapters_count ?? 0,
    sourceWordsCount: snap?.word_count ?? 0,
    progressPercent: p2.progressPercent,
    totalScenes: scopedScenes.length,
    approvedScenes: p2.scenesApproved,
    pendingScenes,
    revisionScenes,
    totalShots: scopedShots.length,
    approvedShots,
    pendingShots,
    revisionShots,
    threeBoxReadyShots: p2.shotsWithCompleteThreeBoxes,
    totalPromptBoxes: p2.totalPromptBoxesCount,
    completedP2Stages,
    totalP2Stages: run.total_stages,
    currentP2StageLabel: currentStage ? `Stage ${currentStage.stage_number} · ${currentStage.label}` : 'Stage 7 · Screenplay Conversion',
    unresolvedFindingsCount: unresolvedFindings.length,
    criticalFindingsCount: criticalFindings.length,
    openIssuesCount: openIssues.length,
    startEndPairsCount,
    animationTypeLabel: resolvedVisual.animationTypeLabel,
    artStyleLabel: resolvedVisual.artStyleLabel,
    animationStyleLabel: resolvedVisual.animationStyleLabel,
    referenceImageUrl: resolvedVisual.referenceImageUrl,
    environmentsCount: ci?.environments.length ?? project.world.locations.length,
    charactersCount: ci?.initial_character_states.length ?? project.characters.length,
    propsCount: ci?.props.length ?? project.world.important_objects.length,
    staleScenesCount: scopedScenes.filter((s) => Boolean(s.stale_against_blueprint)).length,
    staleShotsCount: scopedShots.filter((sh) => Boolean(sh.stale_against_blueprint)).length,
  };
}

export function buildShotQualityAndContinuitySummary(
  shot: ShotRecord,
  project: NovelProject
): ShotQualityAndContinuitySummary {
  const scene = project.scenes.find((s) => s.scene_id === shot.scene_id);
  const boxes = extractThreePromptBoxes(shot, scene);
  const populatedBoxesCount = boxes.filter((b) => b.isPopulated).length;
  const threeBoxesComplete = populatedBoxesCount === 3;

  const ci = project.cinematic_intelligence;
  const frameStates = ci?.frame_states ?? [];

  const startFrameState =
    frameStates.find(
      (fs) =>
        (shot.start_frame_state_id &&
          fs.frame_state_id === shot.start_frame_state_id) ||
        (fs.shot_id === shot.shot_id && fs.frame_role === 'start')
    ) ?? null;

  const endFrameState =
    frameStates.find(
      (fs) =>
        (shot.end_frame_state_id &&
          fs.frame_state_id === shot.end_frame_state_id) ||
        (fs.shot_id === shot.shot_id && fs.frame_role === 'end')
    ) ?? null;

  const atomicBeatsCount =
    (ci?.action_beats ?? []).filter((b) => b.shot_id === shot.shot_id).length ||
    (shot.action_sequence_ids?.length ?? 0);

  const unresolvedFindings = (ci?.continuity_findings ?? []).filter(
    (f) => f.affected_shot_id === shot.shot_id && !f.resolved
  );
  const criticalFindingsCount = unresolvedFindings.filter(
    (f) => f.severity === 'CRITICAL'
  ).length;
  const transitionWarnings = shot.transition_continuity?.continuity_warnings ?? [];
  const transitionValidated = shot.transition_continuity?.validated ?? true;
  const identityWarnings: string[] = [];
  // Enforce canonical identity on newly generated shots while remaining compatible with legacy projects.
  if (scene?.character_ids?.length || shot.character_ids?.length) {
    if (!scene) {
      identityWarnings.push('Parent scene is missing; canonical character assignment cannot be verified.');
    } else {
      const normalizedScene = normalizeSceneCharacterReferences({
        characters: scene.characters,
        character_ids: scene.character_ids,
        dialogue: scene.dialogue,
      }, project.characters);
      identityWarnings.push(...normalizedScene.issues.map((issue) => issue.message));
      identityWarnings.push(...validateShotCharacterIds(
        shot.character_ids,
        normalizedScene.character_ids,
        project.characters
      ).map((issue) => issue.message));
      identityWarnings.push(...validateShotDialogueSpeakerIds(
        shot.dialogue,
        { ...scene, character_ids: normalizedScene.character_ids, dialogue: normalizedScene.dialogue },
        shot.character_ids
      ).map((issue) => issue.message));
      const canonicalScene = {
        ...scene,
        character_ids: normalizedScene.character_ids,
        dialogue: normalizedScene.dialogue,
      };
      const expectedDialogueSpeakerIds = resolveShotDialogueSpeakerIds(shot.dialogue, canonicalScene);
      const recordedDialogueSpeakerIds = shot.dialogue_character_ids ?? [];
      if (
        expectedDialogueSpeakerIds.length !== recordedDialogueSpeakerIds.length ||
        expectedDialogueSpeakerIds.some((id, index) => id !== recordedDialogueSpeakerIds[index])
      ) {
        identityWarnings.push('Dialogue speaker IDs are missing or do not match the canonical scene dialogue. Regenerate or correct speaker attribution before approval.');
      }
      if ((shot.character_ids?.length ?? 0) > 0 && !shot.character_identity_lock?.trim()) {
        identityWarnings.push('Canonical character identity/voice lock is missing from this shot.');
      }
      if ((shot.character_ids?.length ?? 0) > 0 && shot.character_identity_lock?.trim()) {
        const expectedLock = buildCharacterIdentityLock(project.characters, shot.character_ids ?? []);
        if (shot.character_identity_lock.trim() !== expectedLock.trim()) {
          identityWarnings.push('Character identity/voice lock does not exactly match the current canonical character records. Regenerate the shot lock before approval.');
        }
      }
    }
  }

  let qualityStatus: ShotQualityStatus = 'pending';
  let qualityLabel = 'Pending Review';

  if (
    criticalFindingsCount > 0 ||
    shot.approval_status === 'rejected' ||
    shot.approval_status === 'needs_revision'
  ) {
    qualityStatus = 'failed';
    qualityLabel =
      criticalFindingsCount > 0
        ? `${criticalFindingsCount} Critical Conflict`
        : 'Needs Revision';
  } else if (
    unresolvedFindings.length > 0 ||
    transitionWarnings.length > 0 ||
    identityWarnings.length > 0 ||
    !transitionValidated ||
    !threeBoxesComplete
  ) {
    qualityStatus = 'warning';
    qualityLabel = !threeBoxesComplete
      ? `${populatedBoxesCount}/3 Boxes Populated`
      : `${unresolvedFindings.length + transitionWarnings.length + identityWarnings.length} Warning(s)`;
  } else if (shot.approval_status === 'approved') {
    qualityStatus = 'passed';
    qualityLabel = 'Passed & Approved';
  } else {
    qualityStatus = 'pending';
    qualityLabel = 'Ready for Review';
  }

  return {
    shotId: shot.shot_id,
    qualityStatus,
    qualityLabel,
    threeBoxesComplete,
    populatedBoxesCount,
    startFrameState,
    endFrameState,
    hasStartEndPair:
      Boolean(startFrameState && endFrameState) ||
      Boolean(shot.start_frame_state_id && shot.end_frame_state_id),
    atomicBeatsCount,
    unresolvedFindings,
    criticalFindingsCount,
    transitionWarnings,
    identityWarnings,
    transitionValidated,
  };
}

export function mapPipelineStageToSection(
  stageId: NotificationStageId
): ProductionWorkspaceStageId {
  if (stageId === 'converting_novel_into_screenplay') return 'screenplay';
  if (stageId === 'breaking_down_scenes') return 'scenes';
  if (stageId === 'final_output_ready') return 'export';
  return 'shots';
}

export function buildProductionSceneGroups(
  project: NovelProject
): ProductionSceneGroup[] {
  const ci = project.cinematic_intelligence;
  const environments = ci?.environments ?? [];
  const charStates = ci?.initial_character_states ?? [];
  const findings = (ci?.continuity_findings ?? []).filter((f) => !f.resolved);
  const frameStates = ci?.frame_states ?? [];

  return project.scenes.map((scene) => {
    const shots = project.shots
      .filter((sh) => sh.scene_id === scene.scene_id)
      .sort((a, b) => a.shot_number - b.shot_number);

    let approvedShotsCount = 0;
    let revisionShotsCount = 0;
    let threeBoxReadyCount = 0;
    let startEndPairsCount = 0;

    for (const shot of shots) {
      if (shot.approval_status === 'approved') {
        approvedShotsCount += 1;
      } else if (
        shot.approval_status === 'needs_revision' ||
        shot.approval_status === 'rejected'
      ) {
        revisionShotsCount += 1;
      }
      const boxes = extractThreePromptBoxes(shot, scene);
      if (boxes.every((b) => b.isPopulated)) {
        threeBoxReadyCount += 1;
      }
      const hasStart =
        Boolean(shot.start_frame_state_id) ||
        frameStates.some(
          (fs) => fs.shot_id === shot.shot_id && fs.frame_role === 'start'
        );
      const hasEnd =
        Boolean(shot.end_frame_state_id) ||
        frameStates.some(
          (fs) => fs.shot_id === shot.shot_id && fs.frame_role === 'end'
        );
      if (hasStart && hasEnd) {
        startEndPairsCount += 1;
      }
    }

    const pendingShotsCount = Math.max(
      0,
      shots.length - approvedShotsCount - revisionShotsCount
    );

    const environment =
      environments.find((e) => e.scene_id === scene.scene_id) ?? null;

    const resolvedSceneCharacters = normalizeSceneCharacterReferences({
      characters: scene.characters,
      character_ids: scene.character_ids,
      dialogue: scene.dialogue,
    }, project.characters);
    const sceneCharIds = new Set(resolvedSceneCharacters.character_ids);
    const matchedProfiles = charStates.filter((cs) => sceneCharIds.has(cs.character_id));

    const shotIds = new Set(shots.map((sh) => sh.shot_id));
    const sceneFindings = findings.filter(
      (f) =>
        f.affected_scene_id === scene.scene_id ||
        (f.affected_shot_id && shotIds.has(f.affected_shot_id))
    );

    return {
      scene,
      shots,
      approvedShotsCount,
      pendingShotsCount,
      revisionShotsCount,
      threeBoxReadyCount,
      startEndPairsCount,
      environment,
      characterProfiles: matchedProfiles,
      unresolvedFindingsCount: sceneFindings.length,
      criticalFindingsCount: sceneFindings.filter(
        (f) => f.severity === 'CRITICAL'
      ).length,
    };
  });
}

export function computeProductionQualityBreakdown(
  project: NovelProject
): ProductionQualityAuditBreakdown {
  const p2 = deriveProcess02State(project);
  const ci = project.cinematic_intelligence;
  const unresolvedFindings = (ci?.continuity_findings ?? []).filter(
    (f) => !f.resolved
  );
  const criticalFindingsCount = unresolvedFindings.filter(
    (f) => f.severity === 'CRITICAL'
  ).length;
  const openIssuesCount = p2.executionState.issues.filter(
    (iss) => !iss.repaired
  ).length;

  let passedShotsCount = 0;
  let warningShotsCount = 0;
  let failedShotsCount = 0;
  let pendingShotsCount = 0;

  for (const shot of project.shots) {
    const summary = buildShotQualityAndContinuitySummary(shot, project);
    if (summary.qualityStatus === 'passed') passedShotsCount += 1;
    else if (summary.qualityStatus === 'warning') warningShotsCount += 1;
    else if (summary.qualityStatus === 'failed') failedShotsCount += 1;
    else pendingShotsCount += 1;
  }

  let overallStatus: ShotQualityStatus = 'pending';
  let overallLabel = 'Pending Generation';

  if (
    criticalFindingsCount > 0 ||
    openIssuesCount > 0 ||
    failedShotsCount > 0 ||
    p2.executionState.status === 'ERROR'
  ) {
    overallStatus = 'failed';
    overallLabel =
      criticalFindingsCount > 0
        ? `${criticalFindingsCount} Critical Issue(s)`
        : failedShotsCount > 0
        ? `${failedShotsCount} Shot(s) Failed`
        : `${openIssuesCount} Pipeline Issue(s)`;
  } else if (warningShotsCount > 0 || unresolvedFindings.length > 0) {
    overallStatus = 'warning';
    overallLabel = `${
      warningShotsCount + unresolvedFindings.length
    } Warning(s)`;
  } else if (project.shots.length > 0 && pendingShotsCount === 0) {
    overallStatus = 'passed';
    overallLabel = 'All Shots Passed';
  } else if (project.shots.length > 0) {
    overallStatus = 'pending';
    overallLabel = `${pendingShotsCount} Pending Review`;
  }

  return {
    passedShotsCount,
    warningShotsCount,
    failedShotsCount,
    pendingShotsCount,
    unresolvedFindingsCount: unresolvedFindings.length,
    criticalFindingsCount,
    openIssuesCount,
    overallStatus,
    overallLabel,
  };
}

