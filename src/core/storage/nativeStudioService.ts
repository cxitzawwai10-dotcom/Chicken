import { syncVisualStyleWithReferenceLibrary } from '../animationReferenceClassifier';
import {
  cancelProcessRunInProject,
  pauseProcessRunInProject,
} from '../autoPipeline';
import {
  buildApprovedNovelSnapshotFromProject,
  getProcessExecutionState,
  normalizeTwoStageProcessRecord,
} from '../twoStageProcess';
import {
  CLOUD_AI_PHASE_STATUS,
  DEFAULT_HARDWARE_TARGET_PROFILE,
  DEFAULT_LOCAL_RESOURCE_CONTROLS,
  PromptAssemblyEngine,
  RuleBasedContinuityChecker,
  validateLocalResourceControls,
  type AssembledProjectPromptsPackage,
  type ContinuityAuditReport,
  type LocalEngineStatusReport,
  type LocalResourceControls,
  type LocalStorageStatsInfo,
} from '../localFoundation';
import { createBagan400DemoProject } from '../mockAiEngine';
import { createDefaultMyOwnStoryConfig } from '../storyStudioConfig';
import { normalizeVisualStyleConfig } from '../visualStyleConfig';
import {
  allocateId,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  approveStoryArchitecture,
  buildNovelExport,
  createEmptyProject,
  normalizeProject,
  nowIso,
  rejectChapterTransaction,
  rejectCompleteNovelTransaction,
  rejectPartTransaction,
  rejectStoryArchitecture,
  updateCinematicIntelligenceTransaction,
  applyCompleteNovelEditsTransaction,
} from '../studioEngine';
import {
  approveStoryBlueprintTransaction,
  rejectStoryBlueprintTransaction,
  restoreBlueprintVersionTransaction,
  updateBlueprintSectionTransaction,
  updateSingleChapterOutlineInBlueprintTransaction,
} from '../blueprintEngine';
import {
  applySingleChapterDraft,
  approveSingleChapterTransaction,
  buildCompleteNovelAssemblyReport,
  rejectSingleChapterTransaction,
  restoreChapterVersionTransaction,
  upsertChapterCinematicJobRecord,
  type CompleteNovelAssemblyReport,
} from '../chapterGenerationEngine';
import { normalizeGenerationBudgetSettings } from '../generationBudgetSettings';
import type {
  BlueprintSectionKey,
  ChapterOutlineItem,
  CinematicIntelligenceData,
  GenerationBudgetSettings,
  NovelProject,
  ProcessKind,
  StoryBlueprintRecord,
  StoryIdeaItem,
  StoryInputForm,
  VisualStyleConfig,
} from '../types';
import type {
  BackupManifestRecord,
  StorageRepository,
  StorageStatsSummary,
} from './StorageRepository';
import { isNativeStorageAvailable } from './NativeStoragePlugin';

const STUDIO_PREF_LOCAL_CONTROLS_KEY = 'local_resource_controls_v1';

const sharedPromptEngine = new PromptAssemblyEngine();
const sharedContinuityChecker = new RuleBasedContinuityChecker();

function requireUid(ownerUid: string): string {
  const clean = ownerUid?.trim();
  if (!clean) {
    throw new Error('Authenticated user UID is required.');
  }
  return clean;
}

export function seedConceptFromIdeaLocal(
  project: NovelProject,
  idea: StoryIdeaItem
): NovelProject['story_concept'] {
  return {
    concept_summary: `${idea.title} — ${idea.core_premise}`,
    logline: `${idea.setting_and_era} နောက်ခံတွင် ${idea.main_character_concept} သည် ${idea.central_conflict} ကို ရင်ဆိုင်ရမည့် ဇာတ်လမ်းဖြစ်သည်။`,
    target_tone: `${idea.genre} · Emotional & Cinematic`,
    visual_direction:
      idea.cinematic_appeal ||
      `Visual Style Direction for ${project.visualStyleConfig?.activeAnimationReference?.animationTypeId || 'Studio Cinema'}`,
    approval_status: 'pending_user_approval',
    rejection_reason: null,
    source_tag: 'USER INPUT',
    updated_at: nowIso(),
  };
}

export function seedProfileFromInputLocal(
  input: StoryInputForm
): NonNullable<NovelProject['input_profile']> {
  const ts = nowIso();
  const missing: NonNullable<NovelProject['input_profile']>['missing_information_report'] = [];
  if (!input.setting_and_era?.trim()) {
    missing.push({
      field: 'setting_and_era',
      question_my: 'ဇာတ်လမ်းဖြစ်ပွားမည့် နေရာနှင့် ခေတ်ကာလကို သတ်မှတ်ပေးပါ။',
      importance: 'required',
      status: 'missing',
      user_answer: null,
    });
  }
  if (!input.central_conflict?.trim()) {
    missing.push({
      field: 'central_conflict',
      question_my: 'အဓိက ပဋိပက္ခ (Central Conflict) ကို ထည့်သွင်းပေးပါ။',
      importance: 'required',
      status: 'missing',
      user_answer: null,
    });
  }
  return {
    extracted_title: input.title?.trim() || 'Untitled Burmese Story',
    extracted_genres: input.genre
      ? input.genre.split(/·|,/).map((g) => g.trim()).filter(Boolean)
      : [],
    extracted_setting: input.setting_and_era?.trim() || null,
    extracted_themes: input.theme?.trim() ? [input.theme.trim()] : [],
    extracted_characters: input.main_characters?.trim() ? [input.main_characters.trim()] : [],
    extracted_conflict: input.central_conflict?.trim() || null,
    extracted_ending: input.planned_ending?.trim() || null,
    user_defined_facts: input.raw_idea?.trim() ? [input.raw_idea.trim()] : [],
    ai_suggestions: [],
    contradictions_detected: [],
    missing_information_report: missing,
    initial_story_concept: input.raw_idea?.trim() || '',
    validated_at: ts,
  };
}

export async function nativeLoadWorkspaceProjects(
  ownerUid: string,
  repo: StorageRepository
): Promise<{ active_project_id: string; projects: NovelProject[] }> {
  const uid = requireUid(ownerUid);
  const [projects, ws] = await Promise.all([
    repo.listProjects(uid),
    repo.getWorkspaceState(uid),
  ]);

  if (projects.length === 0) {
    const initial = normalizeProject({
      ...createEmptyProject('PROJECT_001', 'Untitled Story'),
      owner_uid: uid,
    });
    const saved = await repo.saveProjectAtomic(uid, initial);
    await repo.saveWorkspaceState({
      owner_uid: uid,
      active_project_id: saved.project.project_id,
      active_key_id: ws?.active_key_id ?? null,
      active_model_id: ws?.active_model_id ?? null,
      ui_preferences: ws?.ui_preferences ?? {},
      updated_at: nowIso(),
    });
    return {
      active_project_id: saved.project.project_id,
      projects: [saved],
    };
  }

  const resolvedActiveId =
    ws?.active_project_id &&
    projects.some((p) => p.project.project_id === ws.active_project_id)
      ? ws.active_project_id
      : projects[0].project.project_id;

  if (ws?.active_project_id !== resolvedActiveId) {
    await repo.saveWorkspaceState({
      owner_uid: uid,
      active_project_id: resolvedActiveId,
      active_key_id: ws?.active_key_id ?? null,
      active_model_id: ws?.active_model_id ?? null,
      ui_preferences: ws?.ui_preferences ?? {},
      updated_at: nowIso(),
    });
  }

  return {
    active_project_id: resolvedActiveId,
    projects,
  };
}

export async function nativeCreateProject(
  ownerUid: string,
  repo: StorageRepository,
  title?: string
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.listProjects(uid);
  const existingIds = new Set(existing.map((p) => p.project.project_id));
  let idx = existing.length + 1;
  let nextId = `PROJECT_${String(idx).padStart(3, '0')}`;
  while (existingIds.has(nextId)) {
    idx += 1;
    nextId = `PROJECT_${String(idx).padStart(3, '0')}`;
  }
  const cleanTitle = title?.trim() || 'Untitled Story';
  const created = normalizeProject({
    ...createEmptyProject(nextId, cleanTitle),
    owner_uid: uid,
  });
  const saved = await repo.saveProjectAtomic(uid, created);
  const ws = await repo.getWorkspaceState(uid);
  await repo.saveWorkspaceState({
    owner_uid: uid,
    active_project_id: saved.project.project_id,
    active_key_id: ws?.active_key_id ?? null,
    active_model_id: ws?.active_model_id ?? null,
    ui_preferences: ws?.ui_preferences ?? {},
    updated_at: nowIso(),
  });
  return saved;
}

export async function nativeActivateProject(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const target = await repo.getProject(uid, projectId);
  if (!target) {
    throw new Error('Project not found for active account.');
  }
  const ws = await repo.getWorkspaceState(uid);
  await repo.saveWorkspaceState({
    owner_uid: uid,
    active_project_id: target.project.project_id,
    active_key_id: ws?.active_key_id ?? null,
    active_model_id: ws?.active_model_id ?? null,
    ui_preferences: ws?.ui_preferences ?? {},
    updated_at: nowIso(),
  });
  return target;
}

export async function nativeDeleteProject(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository
): Promise<{ active_project_id: string; projects: NovelProject[] }> {
  const uid = requireUid(ownerUid);
  const target = await repo.getProject(uid, projectId);
  if (!target) {
    throw new Error('Project not found for active account.');
  }
  await repo.deleteProject(uid, projectId);
  return nativeLoadWorkspaceProjects(uid, repo);
}

export async function nativeImportProject(
  ownerUid: string,
  rawProject: Partial<NovelProject>,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  if (!rawProject || !rawProject.project) {
    throw new Error('Invalid project JSON structure.');
  }
  const existing = await repo.listProjects(uid);
  const existingIds = new Set(existing.map((p) => p.project.project_id));
  let projectId = rawProject.project.project_id?.trim() || `PROJECT_${existing.length + 1}`;
  if (existingIds.has(projectId)) {
    projectId = `PROJECT_${Date.now().toString().slice(-6)}`;
  }

  const normalized = normalizeProject({
    ...structuredClone(rawProject),
    owner_uid: uid,
    migrated_at: null,
    project: {
      ...rawProject.project,
      project_id: projectId,
      updated_at: nowIso(),
    },
  });
  const saved = await repo.saveProjectAtomic(uid, normalized);
  const ws = await repo.getWorkspaceState(uid);
  await repo.saveWorkspaceState({
    owner_uid: uid,
    active_project_id: saved.project.project_id,
    active_key_id: ws?.active_key_id ?? null,
    active_model_id: ws?.active_model_id ?? null,
    ui_preferences: ws?.ui_preferences ?? {},
    updated_at: nowIso(),
  });
  return saved;
}

export async function nativeResetDemoProject(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) {
    throw new Error('Project not found for active account.');
  }
  const reset = normalizeProject({
    ...createEmptyProject(existing.project.project_id, 'Untitled Story'),
    owner_uid: uid,
    migrated_at: existing.migrated_at ?? null,
  });
  return repo.saveProjectAtomic(uid, reset);
}

export async function nativeLoadSampleProject(
  ownerUid: string,
  projectId: string,
  mode: 'input' | 'full' | 'demo_400',
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) {
    throw new Error('Project not found for active account.');
  }
  if (mode === 'input') {
    const { createBurmeseSampleInput } = await import('../studioSampleProject');
    const sample = createBurmeseSampleInput();
    const updated = normalizeProject({
      ...existing,
      owner_uid: uid,
      story_input: sample,
      my_own_story_config: createDefaultMyOwnStoryConfig(sample),
      project: {
        ...existing.project,
        title: sample.title,
        genre: sample.genre
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean),
        updated_at: nowIso(),
      },
    });
    return repo.saveProjectAtomic(uid, updated);
  }
  if (mode === 'full') {
    const { createCompleteSampleStudioProject } = await import('../studioSampleProject');
    const fullSample = normalizeProject({
      ...createCompleteSampleStudioProject(existing.project.project_id),
      owner_uid: uid,
      migrated_at: existing.migrated_at ?? null,
    });
    return repo.saveProjectAtomic(uid, fullSample);
  }
  const demo400 = normalizeProject({
    ...createBagan400DemoProject(existing.project.project_id),
    owner_uid: uid,
    migrated_at: existing.migrated_at ?? null,
  });
  return repo.saveProjectAtomic(uid, demo400);
}

export async function nativeSaveProjectPatch(
  ownerUid: string,
  projectId: string,
  patch: Partial<NovelProject>,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) {
    throw new Error('Project not found for active account.');
  }
  const refLib = await repo.getAnimationReferenceLibrary(uid);
  const mergedStyle = patch.visualStyleConfig
    ? syncVisualStyleWithReferenceLibrary(patch.visualStyleConfig, refLib ?? undefined)
    : existing.visualStyleConfig
    ? syncVisualStyleWithReferenceLibrary(existing.visualStyleConfig, refLib ?? undefined)
    : undefined;

  const updatedArch =
    patch.visualStyleConfig &&
    mergedStyle &&
    (patch.process_architecture?.process_02_source_snapshot ||
      existing.process_architecture?.process_02_source_snapshot)
      ? {
          ...(patch.process_architecture ?? existing.process_architecture)!,
          process_02_source_snapshot: {
            ...(patch.process_architecture?.process_02_source_snapshot ??
              existing.process_architecture!.process_02_source_snapshot)!,
            visualStyleConfig: mergedStyle,
          },
        }
      : undefined;

  const updated = normalizeProject({
    ...existing,
    ...patch,
    owner_uid: uid,
    migrated_at: existing.migrated_at ?? null,
    ...(mergedStyle ? { visualStyleConfig: mergedStyle } : {}),
    ...(updatedArch ? { process_architecture: updatedArch } : {}),
    project: {
      ...existing.project,
      ...(patch.project ?? {}),
      project_id: existing.project.project_id,
      updated_at: nowIso(),
    },
  });
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeApplyIdeaAction(
  ownerUid: string,
  projectId: string,
  ideaId: string,
  payload: {
    action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT';
    patch?: Partial<StoryIdeaItem>;
    reason?: string;
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const targetIdx = project.novel_ideas.findIndex((i) => i.idea_id === ideaId);
  if (targetIdx < 0) throw new Error('Story idea not found.');

  const ts = nowIso();
  const next = structuredClone(project);

  if (payload.action === 'FAVORITE') {
    next.novel_ideas[targetIdx] = {
      ...next.novel_ideas[targetIdx],
      is_favorite: !next.novel_ideas[targetIdx].is_favorite,
      updated_at: ts,
    };
    return repo.saveProjectAtomic(uid, next);
  }

  if (payload.action === 'EDIT') {
    next.novel_ideas[targetIdx] = {
      ...next.novel_ideas[targetIdx],
      ...(payload.patch ?? {}),
      approval_status: 'pending_user_approval',
      updated_at: ts,
    };
    if (next.selected_idea_id === ideaId) {
      const editedIdea = next.novel_ideas[targetIdx];
      next.story_input.title = editedIdea.title;
      next.story_input.genre = editedIdea.genre;
      next.story_input.raw_idea = editedIdea.core_premise;
      next.story_input.setting_and_era = editedIdea.setting_and_era;
      next.story_input.theme = editedIdea.main_theme;
      next.story_input.main_characters = editedIdea.main_character_concept;
      next.story_input.central_conflict = editedIdea.central_conflict;
      next.story_input.planned_ending = editedIdea.planned_ending;
    }
    return repo.saveProjectAtomic(uid, next);
  }

  if (payload.action === 'REJECT') {
    next.novel_ideas[targetIdx] = {
      ...next.novel_ideas[targetIdx],
      approval_status: 'rejected',
      updated_at: ts,
    };
    if (next.selected_idea_id === ideaId) {
      next.selected_idea_id = null;
    }
    next.revision_history.push({
      revision_id: allocateId(next, 'REV'),
      timestamp: ts,
      target_type: 'story_idea',
      target_id: ideaId,
      version_id: null,
      action: 'IDEA_REJECTED',
      reason: payload.reason || 'Rejected by user',
    });
    return repo.saveProjectAtomic(uid, next);
  }

  next.novel_ideas = next.novel_ideas.map((item) =>
    item.idea_id === ideaId
      ? { ...item, approval_status: 'approved', updated_at: ts }
      : item.approval_status === 'approved'
      ? { ...item, approval_status: 'generated', updated_at: ts }
      : item
  );
  const approvedIdea = next.novel_ideas[targetIdx];
  next.selected_idea_id = ideaId;
  next.project.title = approvedIdea.title;
  next.project.genre = approvedIdea.genre
    .split(/·|,/)
    .map((g) => g.trim())
    .filter(Boolean);
  next.story_input = {
    ...next.story_input,
    title: approvedIdea.title,
    genre: approvedIdea.genre,
    raw_idea: approvedIdea.core_premise,
    setting_and_era: approvedIdea.setting_and_era,
    theme: approvedIdea.main_theme,
    main_characters: approvedIdea.main_character_concept,
    central_conflict: approvedIdea.central_conflict,
    planned_ending: approvedIdea.planned_ending,
  };
  next.story_concept = seedConceptFromIdeaLocal(next, approvedIdea);
  next.input_profile = seedProfileFromInputLocal(next.story_input);
  next.workflow.current_stage = 'story_concept';
  next.workflow.approval_status = 'pending_user_approval';
  next.project.updated_at = ts;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_idea',
    target_id: ideaId,
    version_id: null,
    action: 'IDEA_APPROVED',
    reason: 'Approved story idea and seeded Story Concept for review.',
  });
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeApplyConceptNonAiAction(
  ownerUid: string,
  projectId: string,
  payload: {
    action: 'EDIT' | 'APPROVE' | 'REJECT';
    concept_summary?: string;
    logline?: string;
    target_tone?: string;
    visual_direction?: string;
    reason?: string;
    visual_style_config?: Partial<VisualStyleConfig>;
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const ts = nowIso();
  const next = structuredClone(project);

  if (payload.visual_style_config) {
    next.visualStyleConfig = normalizeVisualStyleConfig({
      ...payload.visual_style_config,
      updated_at: ts,
    });
  }

  if (payload.action === 'EDIT') {
    next.story_concept = {
      ...next.story_concept,
      concept_summary: payload.concept_summary ?? next.story_concept.concept_summary,
      logline: payload.logline ?? next.story_concept.logline,
      target_tone: payload.target_tone ?? next.story_concept.target_tone,
      visual_direction: payload.visual_direction ?? next.story_concept.visual_direction,
      approval_status: 'pending_user_approval',
      updated_at: ts,
    };
    next.project.updated_at = ts;
    return repo.saveProjectAtomic(uid, next);
  }

  if (payload.action === 'REJECT') {
    next.story_concept = {
      ...next.story_concept,
      approval_status: 'needs_revision',
      rejection_reason: payload.reason || 'User requested revision on Story Concept.',
      updated_at: ts,
    };
    next.workflow.current_stage = 'story_concept';
    next.workflow.approval_status = 'needs_revision';
    next.revision_history.push({
      revision_id: allocateId(next, 'REV'),
      timestamp: ts,
      target_type: 'story_concept',
      target_id: next.project.project_id,
      version_id: null,
      action: 'CONCEPT_REVISION_REQUESTED',
      reason: payload.reason || 'User requested revision',
    });
    return repo.saveProjectAtomic(uid, next);
  }

  if (!next.story_concept.concept_summary.trim()) {
    throw new Error('Story Concept summary cannot be empty.');
  }
  next.story_concept = {
    ...next.story_concept,
    approval_status: 'approved',
    rejection_reason: null,
    updated_at: ts,
  };
  if (!next.input_profile) {
    next.input_profile = seedProfileFromInputLocal(next.story_input);
  }
  next.workflow.current_stage = 'story_architecture';
  next.workflow.approval_status = 'approved';
  next.project.updated_at = ts;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_concept',
    target_id: next.project.project_id,
    version_id: null,
    action: 'CONCEPT_APPROVED',
    reason: 'Story Concept approved by user.',
  });
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeApproveArchitecture(
  ownerUid: string,
  projectId: string,
  scope: 'story_bible' | 'chapter_outline' | 'all',
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const updated = approveStoryArchitecture(project, scope);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeRejectArchitecture(
  ownerUid: string,
  projectId: string,
  scope: 'story_bible' | 'chapter_outline',
  reason: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const updated = rejectStoryArchitecture(project, scope, reason);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeApplyPartNonAiAction(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  partId: string,
  payload: {
    action: 'APPROVE' | 'REJECT' | 'RESOLVE_ISSUE';
    reason?: string;
    issue_id?: string;
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');

  if (payload.action === 'RESOLVE_ISSUE') {
    const next = structuredClone(project);
    const ch = next.chapters.find((c) => c.chapter_id === chapterId);
    const pt = ch?.parts.find((p) => p.part_id === partId);
    if (!pt) throw new Error('Part not found.');
    pt.continuity_report.issues = pt.continuity_report.issues.map((iss) =>
      iss.issue_id === payload.issue_id ? { ...iss, resolved: true } : iss
    );
    const stillCritical = pt.continuity_report.issues.some(
      (i) => i.severity === 'CRITICAL' && !i.resolved
    );
    if (!stillCritical) {
      pt.continuity_report.status = 'passed';
      pt.approval_status = 'pending_user_approval';
    }
    return repo.saveProjectAtomic(uid, next);
  }

  if (payload.action === 'REJECT') {
    const updated = rejectPartTransaction(project, chapterId, partId, payload.reason);
    return repo.saveProjectAtomic(uid, updated);
  }

  const updated = approvePartTransaction(project, chapterId, partId);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeApproveChapter(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  summary: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const updated = approveChapterTransaction(project, chapterId, summary);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeRejectChapter(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  reason: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const updated = rejectChapterTransaction(project, chapterId, reason);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeCompleteNovelAction(
  ownerUid: string,
  projectId: string,
  payload: {
    action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT';
    review_notes?: string;
    reason?: string;
    chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string; title?: string }>;
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');

  if (payload.action === 'EDIT_NOTES') {
    const next = structuredClone(project);
    next.complete_novel_review.review_notes = payload.review_notes ?? '';
    next.project.updated_at = nowIso();
    return repo.saveProjectAtomic(uid, next);
  }
  if (payload.action === 'EDIT') {
    const updated = applyCompleteNovelEditsTransaction(project, {
      chapterEdits: payload.chapter_edits ?? [],
      reviewNotes: payload.review_notes,
    });
    return repo.saveProjectAtomic(uid, updated);
  }
  if (payload.action === 'APPROVE') {
    const updated = approveCompleteNovelTransaction(project, payload.review_notes ?? '');
    if (!updated.process_architecture?.process_02_source_snapshot) {
      const snap = buildApprovedNovelSnapshotFromProject(updated);
      updated.process_architecture = {
        ...normalizeTwoStageProcessRecord(updated.process_architecture, updated),
        process_02_source_snapshot: snap,
        last_synced_at: nowIso(),
      };
    }
    return repo.saveProjectAtomic(uid, updated);
  }
  const updated = rejectCompleteNovelTransaction(project, payload.reason);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeUpdateCinematicIntelligence(
  ownerUid: string,
  projectId: string,
  cinematicIntelligence: CinematicIntelligenceData,
  reason: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const updated = updateCinematicIntelligenceTransaction(project, cinematicIntelligence, reason);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeExportNovel(
  ownerUid: string,
  projectId: string,
  format: 'json' | 'txt' | 'markdown',
  repo: StorageRepository
): Promise<{
  project: NovelProject;
  exportResult: ReturnType<typeof buildNovelExport>;
}> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const result = buildNovelExport(project, format);
  const next = structuredClone(project);
  next.export_history.push({
    export_id: allocateId(next, 'EXP'),
    exported_at: nowIso(),
    format,
    approved_chapters_count: result.approvedChaptersCount,
    approved_parts_count: result.approvedPartsCount,
  });
  const saved = await repo.saveProjectAtomic(uid, next);
  return { project: saved, exportResult: result };
}

export async function nativeApplyScreenplayAction(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  action: 'APPROVE' | 'REJECT',
  reason: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const ts = nowIso();
  const next = structuredClone(project);
  if (action === 'APPROVE') {
    next.scenes = next.scenes.map((sc) =>
      sc.source_chapter_id === chapterId
        ? { ...sc, approval_status: 'approved', updated_at: ts }
        : sc
    );
    next.workflow.screenplay_approval_status = 'approved';
    next.workflow.screenplay_rejection_reason = null;
  } else {
    next.scenes = next.scenes.map((sc) =>
      sc.source_chapter_id === chapterId
        ? { ...sc, approval_status: 'needs_revision', updated_at: ts }
        : sc
    );
    next.workflow.screenplay_approval_status = 'needs_revision';
    next.workflow.screenplay_rejection_reason = reason || 'Screenplay revision requested';
  }
  next.project.updated_at = ts;
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeApplySceneNonAiAction(
  ownerUid: string,
  projectId: string,
  sceneId: string,
  action: 'APPROVE' | 'REJECT',
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const idx = project.scenes.findIndex((s) => s.scene_id === sceneId);
  if (idx < 0) throw new Error('Scene not found.');
  const next = structuredClone(project);
  const ts = nowIso();
  next.scenes[idx] = {
    ...next.scenes[idx],
    approval_status: action === 'APPROVE' ? 'approved' : 'needs_revision',
    updated_at: ts,
  };
  next.project.updated_at = ts;
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeApplyShotNonAiAction(
  ownerUid: string,
  projectId: string,
  shotId: string,
  action: 'APPROVE' | 'REJECT',
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const idx = project.shots.findIndex((s) => s.shot_id === shotId);
  if (idx < 0) throw new Error('Shot not found.');
  const next = structuredClone(project);
  const ts = nowIso();
  next.shots[idx] = {
    ...next.shots[idx],
    approval_status: action === 'APPROVE' ? 'approved' : 'needs_revision',
    updated_at: ts,
  };
  next.project.updated_at = ts;
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeClearActiveJob(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const next = structuredClone(project);
  next.active_job = null;
  next.workflow.generation_status = 'idle';
  next.project.updated_at = nowIso();
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeAcknowledgeNotifications(
  ownerUid: string,
  projectId: string,
  stageId: string | undefined,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const project = await repo.getProject(uid, projectId);
  if (!project) throw new Error('Project not found.');
  const next = structuredClone(project);
  next.workflow_activity = next.workflow_activity.map((item) =>
    !stageId || item.stage_id === stageId ? { ...item, acknowledged: true } : item
  );
  next.automation_run.stages = next.automation_run.stages.map((st) =>
    !stageId || st.stage_id === stageId ? { ...st, acknowledged: true } : st
  );
  if (next.process_architecture?.process_01_run) {
    next.process_architecture.process_01_run.stages =
      next.process_architecture.process_01_run.stages.map((st) =>
        !stageId || st.stage_id === stageId ? { ...st, acknowledged: true } : st
      );
  }
  if (next.process_architecture?.process_02_run) {
    next.process_architecture.process_02_run.stages =
      next.process_architecture.process_02_run.stages.map((st) =>
        !stageId || st.stage_id === stageId ? { ...st, acknowledged: true } : st
      );
  }
  next.project.updated_at = nowIso();
  return repo.saveProjectAtomic(uid, next);
}

export async function persistProcessCheckpointToRepo(
  ownerUid: string,
  project: NovelProject,
  processKind: ProcessKind,
  repo: StorageRepository
): Promise<void> {
  const uid = requireUid(ownerUid);
  const run = getProcessExecutionState(project, processKind);
  if (!run.checkpoint) return;
  await repo.saveCheckpoint({
    checkpoint_id:
      run.checkpoint.checkpoint_id ||
      `${project.project.project_id}_${processKind}_${Date.now()}`,
    project_id: project.project.project_id,
    owner_uid: uid,
    process_kind: processKind,
    status: run.status,
    novel_snapshot_digest:
      project.process_architecture?.process_02_source_snapshot?.content_digest ?? null,
    checkpoint: run.checkpoint,
    updated_at: run.checkpoint.saved_at || nowIso(),
  });
}

export async function nativePauseProcess(
  ownerUid: string,
  projectSnapshot: NovelProject,
  processKind: ProcessKind,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const working = structuredClone(projectSnapshot);
  const arch = normalizeTwoStageProcessRecord(working.process_architecture, working);
  const run = getProcessExecutionState(working, processKind);
  if (run.status !== 'RUNNING') {
    run.status = 'RUNNING';
    if (processKind === 'process_01') {
      arch.process_01_run = run;
    } else {
      arch.process_02_run = run;
    }
    working.process_architecture = arch;
  }
  const paused = pauseProcessRunInProject(working, processKind, {
    currentTask: 'Paused safely at user checkpoint on device',
  });
  const saved = await repo.saveProjectAtomic(uid, paused);
  await persistProcessCheckpointToRepo(uid, saved, processKind, repo);
  return saved;
}

export async function nativeCancelProcess(
  ownerUid: string,
  projectSnapshot: NovelProject,
  processKind: ProcessKind,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const working = structuredClone(projectSnapshot);
  const arch = normalizeTwoStageProcessRecord(working.process_architecture, working);
  const run = getProcessExecutionState(working, processKind);
  if (!['RUNNING', 'PAUSED', 'AWAITING_USER_APPROVAL'].includes(run.status)) {
    run.status = 'RUNNING';
    if (processKind === 'process_01') {
      arch.process_01_run = run;
    } else {
      arch.process_02_run = run;
    }
    working.process_architecture = arch;
  }
  const cancelled = cancelProcessRunInProject(working, processKind, {
    currentTask: 'Cancelled safely on device — completed progress preserved',
  });
  const saved = await repo.saveProjectAtomic(uid, cancelled);
  await persistProcessCheckpointToRepo(uid, saved, processKind, repo);
  return saved;
}

export async function nativeGetLocalControls(
  ownerUid: string,
  repo: StorageRepository
): Promise<LocalResourceControls> {
  const uid = requireUid(ownerUid);
  const ws = await repo.getWorkspaceState(uid);
  const raw = ws?.ui_preferences?.[STUDIO_PREF_LOCAL_CONTROLS_KEY] as
    | Partial<LocalResourceControls>
    | undefined;
  if (!raw) return { ...DEFAULT_LOCAL_RESOURCE_CONTROLS };
  const validation = validateLocalResourceControls(raw, DEFAULT_LOCAL_RESOURCE_CONTROLS);
  return validation.valid ? validation.normalized : { ...DEFAULT_LOCAL_RESOURCE_CONTROLS };
}

export async function nativeSaveLocalControls(
  ownerUid: string,
  patch: Partial<LocalResourceControls>,
  repo: StorageRepository
): Promise<{ valid: boolean; errors: string[]; controls: LocalResourceControls }> {
  const uid = requireUid(ownerUid);
  const current = await nativeGetLocalControls(uid, repo);
  const validation = validateLocalResourceControls(patch, current);
  if (!validation.valid) {
    return { valid: false, errors: validation.errors, controls: current };
  }
  const ws = await repo.getWorkspaceState(uid);
  await repo.saveWorkspaceState({
    owner_uid: uid,
    active_project_id: ws?.active_project_id ?? null,
    active_key_id: ws?.active_key_id ?? null,
    active_model_id: ws?.active_model_id ?? null,
    ui_preferences: {
      ...(ws?.ui_preferences ?? {}),
      [STUDIO_PREF_LOCAL_CONTROLS_KEY]: validation.normalized,
    },
    updated_at: nowIso(),
  });
  return { valid: true, errors: [], controls: validation.normalized };
}

export async function nativeGetLocalFoundationStatus(
  ownerUid: string,
  repo: StorageRepository
): Promise<
  LocalEngineStatusReport & {
    storage: LocalStorageStatsInfo & {
      projects_bytes: number;
      backend: StorageStatsSummary['backend'];
      checkpoints_count: number;
    };
  }
> {
  const uid = requireUid(ownerUid);
  const [controls, projects, stats, backups] = await Promise.all([
    nativeGetLocalControls(uid, repo),
    repo.listProjects(uid),
    repo.getStorageStats(uid),
    repo.listBackups(uid),
  ]);

  const activeRuns: LocalEngineStatusReport['activeRuns'] = [];
  for (const p of projects) {
    const p1 = p.process_architecture?.process_01_run;
    const p2 = p.process_architecture?.process_02_run;
    if (p1 && p1.status !== 'IDLE') {
      activeRuns.push({
        projectId: p.project.project_id,
        processKind: 'process_01',
        runId: p1.run_id,
        status: p1.status,
      });
    }
    if (p2 && p2.status !== 'IDLE') {
      activeRuns.push({
        projectId: p.project.project_id,
        processKind: 'process_02',
        runId: p2.run_id,
        status: p2.status,
      });
    }
  }

  const projectsBytes = new TextEncoder().encode(JSON.stringify(projects)).length;
  const backupsBytes = backups.reduce((sum, b) => sum + (b.size_bytes || 0), 0);
  const cpuCores =
    typeof navigator !== 'undefined' && typeof navigator.hardwareConcurrency === 'number'
      ? navigator.hardwareConcurrency
      : 4;
  const sampledAt = nowIso();
  const isNative = isNativeStorageAvailable();

  return {
    mode: 'LOCAL_FIRST_ONLY',
    cloudAiStatus: CLOUD_AI_PHASE_STATUS,
    resourceHealth: {
      hardwareTarget: DEFAULT_HARDWARE_TARGET_PROFILE,
      telemetry: {
        runtime: isNative ? 'android-webview' : 'browser',
        usedHeapMb: 0,
        heapLimitMb: controls.softHeapBudgetMb,
        freeSystemRamMb: DEFAULT_HARDWARE_TARGET_PROFILE.totalSystemRamMb,
        totalSystemRamMb: DEFAULT_HARDWARE_TARGET_PROFILE.totalSystemRamMb,
        cpuCores,
        freeStorageMb: 0,
        batteryLevelPercent: null,
        isCharging: null,
        thermalState: 'nominal',
        sampledAt,
      },
      executionProfile: {
        throttleLevel: 'normal',
        concurrencyLimit: controls.workerConcurrency,
        yieldIntervalMs: 16,
        recommendedCacheLimitMb: controls.cacheLimitMb,
        allowBackgroundTasks: controls.allowBackgroundTasks,
        shouldPauseNonEssential: false,
        memoryPressureRatio: 0,
        reasons: [],
      },
    },
    resourceControls: controls,
    cacheStats: {
      entriesCount: 0,
      usedBytes: 0,
      maxBytes: controls.cacheLimitMb * 1024 * 1024,
      hits: 0,
      misses: 0,
      evictions: 0,
      protectedRejections: 0,
    },
    schedulerStats: {
      isPaused: activeRuns.some((r) => r.status === 'PAUSED'),
      activeCount: activeRuns.filter((r) => r.status === 'RUNNING').length,
      queuedCount: 0,
      completedCount: 0,
      cancelledCount: 0,
      failedCount: 0,
      concurrencyCap: controls.workerConcurrency,
    },
    recentTasks: [],
    activeRuns,
    storage: {
      data_dir: stats.backend === 'sqlite_cipher' ? 'android://sqlcipher' : 'web://indexeddb',
      db_bytes: projectsBytes + backupsBytes,
      projects_count: stats.projects_count,
      backups_count: backups.length,
      projects_bytes: projectsBytes,
      backups_bytes: backupsBytes,
      backend: stats.backend,
      checkpoints_count: stats.checkpoints_count,
    },
  };
}

export function nativeRunContinuityAudit(project: NovelProject): ContinuityAuditReport {
  return sharedContinuityChecker.auditProject(project);
}

export function nativeAssembleProjectPrompts(
  project: NovelProject,
  chapterId?: string | null
): AssembledProjectPromptsPackage {
  return sharedPromptEngine.assembleProjectPrompts(project, chapterId);
}

export async function nativeListBackups(
  ownerUid: string,
  repo: StorageRepository
): Promise<BackupManifestRecord[]> {
  const uid = requireUid(ownerUid);
  return repo.listBackups(uid);
}

export async function nativeCreateBackup(
  ownerUid: string,
  label: string,
  repo: StorageRepository
): Promise<{
  backup: BackupManifestRecord;
  backups: BackupManifestRecord[];
}> {
  const uid = requireUid(ownerUid);
  const backup = await repo.createBackup(uid, label);
  const backups = await repo.listBackups(uid);
  return { backup, backups };
}

export async function nativeRestoreBackup(
  ownerUid: string,
  backupId: string,
  repo: StorageRepository
): Promise<{
  restored_backup_id: string;
  pre_restore_backup_id: string | null;
  projects_state: { active_project_id: string; projects: NovelProject[] };
}> {
  const uid = requireUid(ownerUid);
  const res = await repo.restoreBackup(uid, backupId);
  const projectsState = await nativeLoadWorkspaceProjects(uid, repo);
  return {
    restored_backup_id: backupId,
    pre_restore_backup_id: res.pre_restore_backup_id,
    projects_state: projectsState,
  };
}

// ============================================================================
// V5 NON-AI ATOMIC PERSISTENCE HELPERS
// ============================================================================

export async function nativeUpdateBlueprintSection<K extends BlueprintSectionKey>(
  ownerUid: string,
  projectId: string,
  sectionKey: K,
  value: StoryBlueprintRecord[K],
  repo: StorageRepository,
  options?: { reason?: string; targetChapterId?: string; action?: 'edited' | 'regenerated_section' }
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = updateBlueprintSectionTransaction(existing, sectionKey, value, {
    action: options?.action ?? 'edited',
    reason: options?.reason,
    targetChapterId: options?.targetChapterId,
  });
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeUpdateBlueprintChapterOutline(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  patch: Partial<ChapterOutlineItem>,
  repo: StorageRepository,
  options?: { action?: 'edited' | 'regenerated_chapter_outline'; reason?: string }
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = updateSingleChapterOutlineInBlueprintTransaction(
    existing,
    chapterId,
    patch,
    options?.action ?? 'edited',
    options?.reason
  );
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeApproveBlueprint(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository,
  approvalNotes?: string
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = approveStoryBlueprintTransaction(existing, approvalNotes);
  return repo.saveProjectAtomic(uid, updated, {
    expectedUpdatedAt: existing.project.updated_at ?? undefined,
  });
}

export async function nativeRejectBlueprint(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository,
  reason?: string
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = rejectStoryBlueprintTransaction(existing, reason);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeRestoreBlueprintVersion(
  ownerUid: string,
  projectId: string,
  versionId: string,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = restoreBlueprintVersionTransaction(existing, versionId);
  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeSaveBudgetSettings(
  ownerUid: string,
  projectId: string,
  patch: Partial<GenerationBudgetSettings>,
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const next = normalizeProject({
    ...existing,
    generation_budget_settings: normalizeGenerationBudgetSettings({
      ...(existing.generation_budget_settings ?? {}),
      ...patch,
    }),
    project: {
      ...existing.project,
      updated_at: nowIso(),
    },
  });
  return repo.saveProjectAtomic(uid, next);
}

export async function nativeApplySingleChapterAction(
  ownerUid: string,
  projectId: string,
  chapterId: string,
  params: {
    action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESTORE_VERSION' | 'RESOLVE_ISSUE';
    summary?: string;
    reason?: string;
    editedText?: string;
    editedTitle?: string;
    versionId?: string;
    issueId?: string;
    partId?: string;
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');

  let updated: NovelProject;
  if (params.action === 'APPROVE') {
    updated = approveSingleChapterTransaction(existing, chapterId, params.summary);
  } else if (params.action === 'REJECT') {
    updated = rejectSingleChapterTransaction(existing, chapterId, params.reason);
  } else if (params.action === 'RESTORE_VERSION') {
    if (!params.versionId?.trim()) throw new Error('versionId is required.');
    updated = restoreChapterVersionTransaction(existing, chapterId, params.versionId.trim());
  } else if (params.action === 'RESOLVE_ISSUE') {
    const next = structuredClone(existing);
    const ch = next.chapters.find((c) => c.chapter_id === chapterId);
    if (!ch) throw new Error(`Chapter ${chapterId} not found.`);
    ch.parts = ch.parts.map((pt) => {
      const nextIssues = pt.continuity_report.issues.map((iss) =>
        iss.issue_id === params.issueId ? { ...iss, resolved: true } : iss
      );
      const stillCritical = nextIssues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
      return {
        ...pt,
        continuity_report: {
          ...pt.continuity_report,
          status: stillCritical ? 'needs_revision' : 'passed',
          issues: nextIssues,
        },
        approval_status: stillCritical ? pt.approval_status : 'pending_user_approval',
      };
    });
    if (ch.versions && ch.versions.length > 0) {
      const lastIdx = ch.versions.length - 1;
      const nextIssues = ch.versions[lastIdx].continuity_report.issues.map((iss) =>
        iss.issue_id === params.issueId ? { ...iss, resolved: true } : iss
      );
      const stillCritical = nextIssues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
      ch.versions[lastIdx] = {
        ...ch.versions[lastIdx],
        continuity_report: {
          ...ch.versions[lastIdx].continuity_report,
          status: stillCritical ? 'needs_revision' : 'passed',
          issues: nextIssues,
        },
      };
      ch.approval_status = stillCritical ? 'needs_revision' : 'pending_user_approval';
    }
    next.project.updated_at = nowIso();
    updated = next;
  } else if (params.action === 'EDIT') {
    if (!params.editedText?.trim()) throw new Error('Edited prose cannot be empty.');
    const ch = existing.chapters.find((c) => c.chapter_id === chapterId);
    const existingPart =
      (params.partId && ch?.parts.find((p) => p.part_id === params.partId)) || ch?.parts[0];
    updated = applySingleChapterDraft(existing, {
      chapter_id: chapterId,
      title: params.editedTitle?.trim() || ch?.title,
      novel_text: params.editedText,
      chapter_summary: ch?.chapter_summary || params.editedText.trim().slice(0, 180),
      chapter_ending: ch?.chapter_ending || params.editedText.trim().slice(-160),
      continuity_report: existingPart?.continuity_report,
      quality_report: existingPart?.quality_report,
      memory_update_proposal: existingPart?.memory_update_proposal,
      chunks: ch?.chunks,
      source: 'edited',
      revision_reason: params.reason || 'Manual author edit',
      target_part_id: params.partId ?? null,
      preserve_multi_part: true,
    });
  } else {
    throw new Error(`Unsupported chapter action: ${String(params.action)}`);
  }

  return repo.saveProjectAtomic(uid, updated);
}

export async function nativeAuditNovelAssembly(
  ownerUid: string,
  projectId: string,
  repo: StorageRepository
): Promise<{ report: CompleteNovelAssemblyReport; project: NovelProject }> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const report = buildCompleteNovelAssemblyReport(existing);
  let saved = existing;
  if (report.canAssemble && existing.complete_novel_review.approval_status !== 'approved') {
    const next = structuredClone(existing);
    next.complete_novel_review = {
      ...next.complete_novel_review,
      approval_status: 'pending_user_approval',
      compiled_word_count: report.totalWords,
      compiled_char_count: report.totalChars,
    };
    next.project.updated_at = nowIso();
    saved = await repo.saveProjectAtomic(uid, next);
  }
  return { report, project: saved };
}

export async function nativeUpsertChapterCinematicJob(
  ownerUid: string,
  projectId: string,
  params: {
    chapterId: string;
    executionId?: string | null;
    sceneIds: string[];
    shotIds: string[];
    status?: 'running' | 'completed' | 'failed' | 'stale_chapter_revised';
  },
  repo: StorageRepository
): Promise<NovelProject> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getProject(uid, projectId);
  if (!existing) throw new Error('Project not found for active account.');
  const updated = upsertChapterCinematicJobRecord(existing, params);
  return repo.saveProjectAtomic(uid, updated);
}
