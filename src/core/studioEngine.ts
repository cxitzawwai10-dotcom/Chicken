import type {
  ApprovalStatus,
  ApprovedNovelChapterSnapshot,
  ApprovedNovelSnapshot,
  ChapterRecord,
  CinematicIntelligenceData,
  ConfirmedFact,
  NovelProject,
  PartRecord,
  PartVersion,
  PlotThread,
  SceneRecord,
  ShotRecord,
  StageDisplayStatus,
  StoryBible,
  StoryConceptState,
  StoryInputForm,
  TimelineEvent,
  WorldBible,
} from './types';

export interface ArchitectureBuildResult {
  title: string;
  genre: string[];
  story_bible: Omit<StoryBible, 'status' | 'confirmed_facts' | 'approved_at'>;
  characters: NovelProject['characters'];
  world: Omit<WorldBible, 'status'>;
  chapter_outline: NovelProject['chapter_outline'];
  initial_plot_threads: Array<{
    thread_id: string;
    title: string;
    description: string;
    planned_resolution: string;
  }>;
}
import {
  applyCinematicIntelligenceToScenesAndShots,
  buildCinematicIntelligenceFromProject,
  createEmptyCinematicIntelligence,
  validateCinematicContinuity,
} from './cinematicIntelligence';
import {
  createDefaultAutomationRun,
  createDefaultProcessExecutionState,
} from './notificationStages';
import {
  analyzeAndApplyShotSequenceTransitions,
  formatShotTransitionSectionText,
} from './shotTransitionEngine';
import {
  createDefaultMyOwnStoryConfig,
  normalizeMyOwnStoryConfig,
} from './storyStudioConfig';
import {
  buildApprovedNovelSnapshotFromProject,
  computeProjectCurrentNovelDigest,
  createEmptyTwoStageProcessRecord,
  normalizeTwoStageProcessRecord,
  validateApprovedNovelSnapshotForProcess02Sync,
} from './twoStageProcess';
import {
  DEFAULT_GENERATION_BUDGET_SETTINGS,
  normalizeGenerationBudgetSettings,
} from './generationBudgetSettings';
import {
  buildApprovedChaptersOnlySnapshot,
  buildCompleteNovelAssemblyReport,
  deriveChapterLifecycleStatus,
} from './chapterApprovalSnapshot';
import { commitChapterToContinuityMemory } from './continuityMemoryEngine';
import { isChatGptAnimationTypeId } from './chatgptAssistantPrompts';
import {
  buildBuiltinAnimationReferenceBinding,
  createDefaultVisualStyleConfig,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';
import {
  computeBlueprintContentHash,
  resolveApprovedBlueprintVersion,
  validateBlueprintPointerIntegrity,
} from './blueprintHash';
import {
  buildBlueprintFromProjectFields,
  validateBlueprintReadyForApproval,
} from './blueprintEngine';

export function nowIso(): string {
  return new Date().toISOString();
}

export function getDisplayApprovalStatus(
  status?: ApprovalStatus | SceneRecord['approval_status'] | null,
  hasContent = true
): StageDisplayStatus {
  if (!hasContent || !status || status === 'not_required') return 'Not Started';
  if (status === 'approved') return 'Approved';
  if (status === 'needs_revision' || status === 'rejected') return 'Revision Requested';
  if (status === 'pending_user_approval') return 'Under Review';
  if (status === 'generated' || status === 'draft') return 'Generated';
  return 'Not Started';
}

export function allocateId(project: NovelProject, prefix: string): string {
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

export function createEmptyStoryInput(): StoryInputForm {
  return {
    raw_idea: '',
    title: '',
    genre: '',
    setting_and_era: '',
    theme: '',
    main_characters: '',
    central_conflict: '',
    tone_and_pov: '',
    target_audience: 'လူငယ်နှင့် စာပေချစ်မြတ်နိုးသူများ (Young Adult & Literary Cinema)',
    language: 'myanmar',
    planned_ending: '',
    target_chapters: 4,
  };
}

export function createEmptyStoryConcept(): StoryConceptState {
  return {
    concept_summary: '',
    logline: '',
    target_tone: '',
    visual_direction: '',
    approval_status: 'not_required',
    rejection_reason: null,
    source_tag: 'USER INPUT',
    updated_at: null,
  };
}

export function createEmptyProject(projectId = 'PROJECT_001', title = 'Untitled Story'): NovelProject {
  const timestamp = nowIso();
  return {
    schema_version: '1.0',
    project: {
      project_id: projectId,
      title,
      language: 'myanmar',
      genre: [],
      created_at: timestamp,
      updated_at: timestamp,
    },
    configuration: {
      writing_mode: 'chapter_by_chapter',
      chapter_generation_mode: 'part_by_part',
      approval_mode: 'manual',
      auto_continue: false,
      default_output_language: 'myanmar',
    },
    story_creation_mode: undefined,
    production_mode: 'novel',
    chatgpt_assistant_animation_type: null,
    chatgpt_import: null,
    novel_ideas: [],
    selected_idea_id: null,
    story_concept: createEmptyStoryConcept(),
    story_input: createEmptyStoryInput(),
    my_own_story_config: createDefaultMyOwnStoryConfig(createEmptyStoryInput()),
    visualStyleConfig: createDefaultVisualStyleConfig(),
    input_profile: null,
    story_bible: {
      status: 'draft',
      premise: '',
      theme: [],
      tone: '',
      point_of_view: '',
      writing_style: '',
      central_conflict: '',
      beginning_arc: '',
      development_arc: '',
      climax_arc: '',
      planned_ending: '',
      major_revelations: [],
      confirmed_facts: [],
      approved_at: null,
    },
    characters: [],
    world: {
      status: 'draft',
      era_and_geography: '',
      social_context: '',
      rules: [],
      locations: [],
      important_objects: [],
    },
    chapter_outline: [],
    story_memory: {
      permanent_facts: [],
      character_states: [],
      timeline: [],
      active_plot_threads: [],
      resolved_plot_threads: [],
      visual_continuity: [],
      approved_part_summaries: [],
      approved_chapter_summaries: [],
      memory_version: 0,
      character_memory: [],
      timeline_memory: [],
      location_memory: [],
      object_memory: [],
      continuity_snapshots: [],
    },
    chapters: [],
    complete_novel_review: {
      approval_status: 'not_required',
      review_notes: '',
      approved_at: null,
      rejected_reason: null,
    },
    cinematic_intelligence: createEmptyCinematicIntelligence(timestamp),
    scenes: [],
    shots: [],
    workflow: {
      current_stage: 'story_idea',
      current_chapter_id: null,
      current_part_id: null,
      approval_status: 'not_required',
      generation_status: 'idle',
      architecture_approved: false,
      outline_approved: false,
      bible_rejection_reason: null,
      outline_rejection_reason: null,
      screenplay_approval_status: 'not_required',
      screenplay_rejection_reason: null,
    },
    automation_run: createDefaultAutomationRun(timestamp),
    workflow_activity: [],
    revision_history: [],
    export_history: [],
    active_job: null,
    used_ids: [],
    process_architecture: createEmptyTwoStageProcessRecord(),
    story_blueprint: null,
    generation_budget_settings: { ...DEFAULT_GENERATION_BUDGET_SETTINGS },
    chapter_cinematic_jobs: [],
    project_mode: 'production',
  };
}

export function normalizeProject(raw: Partial<NovelProject>): NovelProject {
  const persistedRaw = { ...raw };
  delete (persistedRaw as Partial<NovelProject> & { demo_mode?: boolean }).demo_mode;
  const base = createEmptyProject(
    raw.project?.project_id || 'PROJECT_001',
    raw.project?.title || 'Untitled Story'
  );
  const staleGeminiJob =
    raw.active_job &&
    typeof raw.active_job.error_message === 'string' &&
    raw.active_job.error_message.toLowerCase().includes('gemini');

  const legacyConfigChapters = raw.my_own_story_config?.writing_structure?.custom_chapter_count;
  const legacyConfigWordCount = raw.my_own_story_config?.writing_structure?.chapter_word_count;

  const normalizedStoryInput: StoryInputForm = {
    ...base.story_input,
    ...(raw.story_input ?? {}),
    target_chapters:
      raw.story_input?.target_chapters !== undefined
        ? raw.story_input.target_chapters
        : typeof legacyConfigChapters === 'number' && legacyConfigChapters > 0
        ? legacyConfigChapters
        : base.story_input.target_chapters,
  };

  const normalizedBudgetSettings = normalizeGenerationBudgetSettings(raw.generation_budget_settings);
  if (
    raw.generation_budget_settings?.target_chapter_length_words === undefined &&
    typeof legacyConfigWordCount === 'number' &&
    legacyConfigWordCount > 0
  ) {
    normalizedBudgetSettings.target_chapter_length_words = legacyConfigWordCount;
  }

  const normalized: NovelProject = {
    ...base,
    ...persistedRaw,
    project_mode: 'production',
    story_creation_mode: raw.story_creation_mode,
    production_mode: raw.production_mode === 'direct_video' ? 'direct_video' : 'novel',
    chatgpt_assistant_animation_type: isChatGptAnimationTypeId(raw.chatgpt_assistant_animation_type)
      ? raw.chatgpt_assistant_animation_type
      : null,
    chatgpt_import: raw.chatgpt_import
      ? {
          ...raw.chatgpt_import,
          imported_visual_style: normalizeVisualStyleConfig(
            raw.chatgpt_import.imported_visual_style
          ),
        }
      : null,
    active_job: staleGeminiJob ? null : (raw.active_job ?? null),
    novel_ideas: Array.isArray(raw.novel_ideas) ? raw.novel_ideas : [],
    selected_idea_id: raw.selected_idea_id ?? null,
    story_concept: {
      ...base.story_concept,
      ...(raw.story_concept ?? {}),
    },
    story_input: normalizedStoryInput,
    my_own_story_config: normalizeMyOwnStoryConfig(raw.my_own_story_config, normalizedStoryInput),
    visualStyleConfig: normalizeVisualStyleConfig(raw.visualStyleConfig),
    complete_novel_review: {
      ...base.complete_novel_review,
      ...(raw.complete_novel_review ?? {}),
    },
    workflow: {
      ...base.workflow,
      ...(raw.workflow ?? {}),
    },
    automation_run: raw.automation_run
      ? {
          ...base.automation_run,
          ...raw.automation_run,
          paused_at: raw.automation_run.paused_at ?? null,
          resumed_at: raw.automation_run.resumed_at ?? null,
          cancelled_at: raw.automation_run.cancelled_at ?? null,
          current_shot_number: raw.automation_run.current_shot_number ?? null,
          current_task: raw.automation_run.current_task ?? null,
          last_completed_stage_id: raw.automation_run.last_completed_stage_id ?? null,
          stages:
            Array.isArray(raw.automation_run.stages) && raw.automation_run.stages.length === 16
              ? raw.automation_run.stages
              : base.automation_run.stages,
          issues: Array.isArray(raw.automation_run.issues) ? raw.automation_run.issues : [],
          pause_history: Array.isArray(raw.automation_run.pause_history)
            ? raw.automation_run.pause_history
            : [],
          production_checkpoint: raw.automation_run.production_checkpoint ?? null,
        }
      : base.automation_run,
    workflow_activity: Array.isArray(raw.workflow_activity) ? raw.workflow_activity : [],
    cinematic_intelligence: raw.cinematic_intelligence
      ? {
          ...createEmptyCinematicIntelligence(),
          ...raw.cinematic_intelligence,
        }
      : base.cinematic_intelligence,
    scenes: Array.isArray(raw.scenes) ? raw.scenes : [],
    shots: Array.isArray(raw.shots) ? raw.shots : [],
    used_ids: Array.isArray(raw.used_ids) ? raw.used_ids : [],
    story_memory: {
      ...base.story_memory,
      ...(raw.story_memory ?? {}),
      character_memory: Array.isArray(raw.story_memory?.character_memory)
        ? raw.story_memory.character_memory
        : [],
      timeline_memory: Array.isArray(raw.story_memory?.timeline_memory)
        ? raw.story_memory.timeline_memory
        : [],
      location_memory: Array.isArray(raw.story_memory?.location_memory)
        ? raw.story_memory.location_memory
        : [],
      object_memory: Array.isArray(raw.story_memory?.object_memory)
        ? raw.story_memory.object_memory
        : [],
      continuity_snapshots: Array.isArray(raw.story_memory?.continuity_snapshots)
        ? raw.story_memory.continuity_snapshots
        : [],
    },
    story_blueprint: raw.story_blueprint ?? null,
    generation_budget_settings: normalizedBudgetSettings,
    chapter_cinematic_jobs: Array.isArray(raw.chapter_cinematic_jobs)
      ? raw.chapter_cinematic_jobs
      : [],
    owner_uid:
      typeof raw.owner_uid === 'string' && raw.owner_uid.trim().length > 0
        ? raw.owner_uid.trim()
        : null,
    migrated_at:
      typeof raw.migrated_at === 'string' && raw.migrated_at.trim().length > 0
        ? raw.migrated_at.trim()
        : null,
  };

  normalized.chapters = normalized.chapters.map((ch) => ({
    ...ch,
    versions: Array.isArray(ch.versions) ? ch.versions : [],
    chunks: Array.isArray(ch.chunks) ? ch.chunks : [],
    explicitly_approved_by_user:
      ch.explicitly_approved_by_user ?? ch.approval_status === 'approved',
    chapter_lifecycle_status:
      ch.chapter_lifecycle_status ?? deriveChapterLifecycleStatus(normalized, ch.chapter_id),
  }));

  if (
    normalized.story_creation_mode === 'chatgpt_assistant' &&
    normalized.chatgpt_assistant_animation_type &&
    normalized.visualStyleConfig?.animationType !== normalized.chatgpt_assistant_animation_type
  ) {
    normalized.visualStyleConfig = normalizeVisualStyleConfig({
      ...normalized.visualStyleConfig,
      animationType: normalized.chatgpt_assistant_animation_type,
      activeAnimationReference: buildBuiltinAnimationReferenceBinding(
        normalized.chatgpt_assistant_animation_type
      ),
    });
  }

  if (normalized.shots.length > 0 && normalized.shots.some((sh) => !sh.transition_continuity)) {
    normalized.shots = analyzeAndApplyShotSequenceTransitions(
      normalized,
      normalized.shots,
      normalized.scenes
    );
  }

  // Validate Blueprint Pointer Integrity & perform safe, non-destructive Legacy Migration
  if (normalized.story_blueprint) {
    const bp = structuredClone(normalized.story_blueprint);
    bp.versions = Array.isArray(bp.versions)
      ? bp.versions.map((v) =>
          v.content_hash
            ? v
            : {
                ...v,
                content_hash: computeBlueprintContentHash({
                  main_story_info: v.main_story_info,
                  story_structure: v.story_structure,
                  character_architecture: v.character_architecture,
                  world_building: v.world_building,
                  plot_architecture: v.plot_architecture,
                  ending_architecture: v.ending_architecture,
                  chapter_outlines: v.chapter_outlines,
                }),
              }
        )
      : [];

    const isLegacyPrePointerSchema =
      raw.story_blueprint?.approved_version_id === undefined &&
      raw.story_blueprint?.approved_content_hash === undefined;

    if (isLegacyPrePointerSchema) {
      if (bp.status === 'approved') {
        let matched =
          bp.versions.find(
            (v) =>
              v.status === 'approved' &&
              (bp.approved_version_number == null || v.version_number === bp.approved_version_number)
          ) ?? null;

        // A truly pre-version legacy Blueprint may have no version history. Create a
        // candidate record, but do not approve it until its hash and full readiness pass.
        if (!matched && bp.versions.length === 0) {
          const verNum = bp.approved_version_number ?? bp.current_version_number ?? 1;
          const verId = allocateId(normalized, 'BVER');
          const verHash = computeBlueprintContentHash({
            main_story_info: bp.main_story_info,
            story_structure: bp.story_structure,
            character_architecture: bp.character_architecture,
            world_building: bp.world_building,
            plot_architecture: bp.plot_architecture,
            ending_architecture: bp.ending_architecture,
            chapter_outlines: bp.chapter_outlines,
          });
          matched = {
            version_id: verId,
            version_number: verNum,
            created_at: bp.approved_at || bp.updated_at || nowIso(),
            action: 'approved',
            reason: 'Migrated legacy pre-pointer approved Story Blueprint.',
            status: 'approved',
            content_hash: verHash,
            migrated_from_legacy: true,
            main_story_info: structuredClone(bp.main_story_info),
            story_structure: structuredClone(bp.story_structure),
            character_architecture: structuredClone(bp.character_architecture),
            world_building: structuredClone(bp.world_building),
            plot_architecture: structuredClone(bp.plot_architecture),
            ending_architecture: structuredClone(bp.ending_architecture),
            chapter_outlines: structuredClone(bp.chapter_outlines),
          };
          bp.versions.push(matched);
        }

        if (matched) {
          const verifiedVersion = {
            ...matched,
            migrated_from_legacy: true,
          };
          const versionHash = computeBlueprintContentHash(verifiedVersion);
          const blueprintHash = computeBlueprintContentHash(bp);
          const versionHashValid =
            Boolean(verifiedVersion.content_hash) &&
            verifiedVersion.content_hash === versionHash &&
            verifiedVersion.content_hash === blueprintHash;

          if (versionHashValid) {
            const versionIndex = bp.versions.findIndex(
              (version) => version.version_id === verifiedVersion.version_id
            );
            if (versionIndex >= 0) bp.versions[versionIndex] = verifiedVersion;

            // Populate candidate pointers before schema/readiness validation. This
            // keeps the strict approval schema intact while allowing legacy migration.
            bp.approved_version_id = verifiedVersion.version_id;
            bp.approved_version_number = verifiedVersion.version_number;
            bp.approved_content_hash = verifiedVersion.content_hash;
            normalized.story_blueprint = bp;

            const completeness = validateBlueprintReadyForApproval(normalized);
            const integrity = validateBlueprintPointerIntegrity(bp);
            if (completeness.valid && integrity.ok && integrity.hasApprovedCanon) {
              bp.migration_review_required = false;
            } else {
              bp.status = 'under_review';
              bp.approved_version_id = null;
              bp.approved_version_number = null;
              bp.approved_content_hash = null;
              bp.migration_review_required = true;
            }
          } else {
            bp.status = 'under_review';
            bp.approved_version_id = null;
            bp.approved_version_number = null;
            bp.approved_content_hash = null;
            bp.migration_review_required = true;
          }
        } else {
          bp.status = 'under_review';
          bp.approved_version_id = null;
          bp.approved_version_number = null;
          bp.approved_content_hash = null;
          bp.migration_review_required = true;
        }
      } else {
        bp.approved_version_id = null;
        bp.approved_version_number = null;
        bp.approved_content_hash = null;
        bp.migration_review_required = Boolean(bp.migration_review_required);
      }
    } else {
      bp.approved_version_id = bp.approved_version_id ?? null;
      bp.approved_version_number = bp.approved_version_number ?? null;
      bp.approved_content_hash = bp.approved_content_hash ?? null;
    }

    const integrity = validateBlueprintPointerIntegrity(bp);
    if (integrity.corrupted) {
      bp.status = 'under_review';
      bp.approved_version_id = null;
      bp.approved_version_number = null;
      bp.approved_content_hash = null;
      bp.migration_review_required = true;
    }
    normalized.story_blueprint = bp;
  } else {
    const hasLegacyContent =
      normalized.story_bible.status === 'approved' ||
      normalized.workflow.architecture_approved ||
      normalized.chapters.some(
        (c) => c.parts.length > 0 || c.approval_status === 'approved'
      );

    if (hasLegacyContent) {
      const candidate = buildBlueprintFromProjectFields(normalized);
      const hasCompleteLegacyCore =
        normalized.story_bible.status === 'approved' &&
        (normalized.workflow.architecture_approved || normalized.world.status === 'approved') &&
        normalized.story_bible.premise.trim().length > 0 &&
        normalized.story_bible.central_conflict.trim().length > 0 &&
        normalized.story_bible.planned_ending.trim().length > 0 &&
        normalized.characters.length > 0 &&
        normalized.chapter_outline.length > 0;

      const tempProj: NovelProject = { ...normalized, story_blueprint: candidate };
      const completeness = validateBlueprintReadyForApproval(tempProj);

      if (hasCompleteLegacyCore && completeness.valid) {
        const verId = allocateId(normalized, 'BVER');
        const approvedTs = normalized.story_bible.approved_at || normalized.project.updated_at || nowIso();
        const verHash = computeBlueprintContentHash({
          main_story_info: candidate.main_story_info,
          story_structure: candidate.story_structure,
          character_architecture: candidate.character_architecture,
          world_building: candidate.world_building,
          plot_architecture: candidate.plot_architecture,
          ending_architecture: candidate.ending_architecture,
          chapter_outlines: candidate.chapter_outlines,
        });
        const migratedVer = {
          version_id: verId,
          version_number: 1,
          created_at: approvedTs,
          action: 'approved' as const,
          reason: 'Migrated complete approved legacy Story Architecture to Blueprint Canon.',
          status: 'approved' as const,
          content_hash: verHash,
          migrated_from_legacy: true,
          main_story_info: structuredClone(candidate.main_story_info),
          story_structure: structuredClone(candidate.story_structure),
          character_architecture: structuredClone(candidate.character_architecture),
          world_building: structuredClone(candidate.world_building),
          plot_architecture: structuredClone(candidate.plot_architecture),
          ending_architecture: structuredClone(candidate.ending_architecture),
          chapter_outlines: structuredClone(candidate.chapter_outlines),
        };
        candidate.status = 'approved';
        candidate.current_version_number = 1;
        candidate.approved_version_number = 1;
        candidate.approved_version_id = verId;
        candidate.approved_content_hash = verHash;
        candidate.migration_review_required = false;
        candidate.approved_at = approvedTs;
        candidate.versions = [migratedVer];
        const integrity = validateBlueprintPointerIntegrity(candidate);
        if (integrity.ok && integrity.hasApprovedCanon) {
          normalized.story_blueprint = candidate;
        } else {
          candidate.status = 'under_review';
          candidate.approved_version_id = null;
          candidate.approved_version_number = null;
          candidate.approved_content_hash = null;
          candidate.migration_review_required = true;
          normalized.story_blueprint = candidate;
        }
      } else {
        candidate.status = 'under_review';
        candidate.approved_version_id = null;
        candidate.approved_version_number = null;
        candidate.approved_content_hash = null;
        candidate.migration_review_required = true;
        normalized.story_blueprint = candidate;
      }
    }
  }

  normalized.process_architecture = normalizeTwoStageProcessRecord(
    raw.process_architecture,
    normalized
  );

  return normalized;
}

export interface GateCheckResult {
  allowed: boolean;
  reason?: string;
}

export function canApproveArchitecture(project: NovelProject): GateCheckResult {
  if (!project.story_bible.premise.trim()) {
    return { allowed: false, reason: 'Story Bible premise is empty.' };
  }
  if (project.characters.length === 0) {
    return { allowed: false, reason: 'At least one character is required in Character Bible.' };
  }
  if (project.chapter_outline.length === 0) {
    return { allowed: false, reason: 'Chapter Outline is empty.' };
  }
  return { allowed: true };
}

export function approveStoryArchitecture(
  project: NovelProject,
  scope: 'story_bible' | 'chapter_outline' | 'all'
): NovelProject {
  const check = canApproveArchitecture(project);
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Cannot approve story architecture.');
  }

  const next = structuredClone(project);
  const timestamp = nowIso();

  if (scope === 'story_bible' || scope === 'all') {
    next.story_bible.status = 'approved';
    next.story_bible.approved_at = timestamp;
    next.world.status = 'approved';
    next.workflow.architecture_approved = true;

    const existingFactTexts = new Set(next.story_memory.permanent_facts.map((f) => f.fact));
    const seedFacts: string[] = [
      `ဇာတ်လမ်းအခြေခံ: ${next.story_bible.premise}`,
      `ပင်မပဋိပက္ခ: ${next.story_bible.central_conflict}`,
      ...next.world.rules.map((r) => `ကမ္ဘာ့စည်းမျဉ်း (${r.title}): ${r.description}`),
    ].filter((f) => f.trim().length > 0);

    for (const factText of seedFacts) {
      if (!existingFactTexts.has(factText)) {
        const factEntry: ConfirmedFact = {
          fact_id: allocateId(next, 'FACT'),
          fact: factText,
          source_stage: 'STORY_BIBLE_APPROVAL',
          confirmed_at: timestamp,
          provenance: 'approved_architecture',
        };
        next.story_memory.permanent_facts.push(factEntry);
        next.story_bible.confirmed_facts.push(factEntry);
      }
    }

    next.story_memory.character_states = structuredClone(next.characters);
    for (const char of next.characters) {
      const existingVisual = next.story_memory.visual_continuity.find(
        (v) => v.subject_type === 'character' && v.subject_id === char.character_id
      );
      if (!existingVisual) {
        next.story_memory.visual_continuity.push({
          visual_id: allocateId(next, 'VIS'),
          subject_type: 'character',
          subject_id: char.character_id,
          subject_name: char.character_name,
          description: `${char.identity.appearance} | ဝတ်စားဆင်ယင်မှု: ${char.current_state.clothing}`,
          source_chapter_id: null,
          source_part_id: null,
          updated_at: timestamp,
        });
      }
    }

    for (const loc of next.world.locations) {
      const existingVisual = next.story_memory.visual_continuity.find(
        (v) => v.subject_type === 'location' && v.subject_id === loc.location_id
      );
      if (!existingVisual) {
        next.story_memory.visual_continuity.push({
          visual_id: allocateId(next, 'VIS'),
          subject_type: 'location',
          subject_id: loc.location_id,
          subject_name: loc.name,
          description: `${loc.visual_details} | လေထု: ${loc.atmosphere}`,
          source_chapter_id: null,
          source_part_id: null,
          updated_at: timestamp,
        });
      }
    }

    if (scope === 'story_bible') {
      next.workflow.current_stage = 'chapter_outline_review';
    }
  }

  if (scope === 'chapter_outline' || scope === 'all') {
    if (!next.workflow.architecture_approved) {
      throw new Error('Story Bible must be approved before approving Chapter Outline.');
    }
    next.workflow.outline_approved = true;
    next.chapter_outline = next.chapter_outline.map((item) => ({
      ...item,
      approval_status: 'approved',
    }));

    if (next.chapters.length === 0) {
      next.chapters = next.chapter_outline.map((outline) => ({
        chapter_id: outline.chapter_id,
        chapter_number: outline.chapter_number,
        title: outline.title,
        objective: outline.objective,
        status: 'not_started',
        approval_status: 'not_required',
        parts: [],
        chapter_summary: '',
        chapter_ending: '',
        approved_version_id: null,
        approved_at: null,
      }));
    }

    next.workflow.current_stage = 'ready_to_write';
    next.workflow.current_chapter_id = next.chapters[0]?.chapter_id ?? null;
    next.workflow.approval_status = 'approved';
    next.workflow.outline_rejection_reason = null;

    if (!resolveApprovedBlueprintVersion(next.story_blueprint)) {
      const built = buildBlueprintFromProjectFields(next);
      const versionNum = Math.max(1, built.current_version_number);
      const versionId = allocateId(next, 'BVER');
      const contentHash = computeBlueprintContentHash({
        main_story_info: built.main_story_info,
        story_structure: built.story_structure,
        character_architecture: built.character_architecture,
        world_building: built.world_building,
        plot_architecture: built.plot_architecture,
        ending_architecture: built.ending_architecture,
        chapter_outlines: built.chapter_outlines,
      });
      const approvedVer = {
        version_id: versionId,
        version_number: versionNum,
        created_at: timestamp,
        action: 'approved' as const,
        reason: `Approved via Story Architecture (${scope})`,
        status: 'approved' as const,
        content_hash: contentHash,
        main_story_info: structuredClone(built.main_story_info),
        story_structure: structuredClone(built.story_structure),
        character_architecture: structuredClone(built.character_architecture),
        world_building: structuredClone(built.world_building),
        plot_architecture: structuredClone(built.plot_architecture),
        ending_architecture: structuredClone(built.ending_architecture),
        chapter_outlines: structuredClone(built.chapter_outlines),
      };
      next.story_blueprint = {
        ...built,
        status: 'approved',
        current_version_number: versionNum,
        approved_version_number: versionNum,
        approved_version_id: versionId,
        approved_content_hash: contentHash,
        migration_review_required: false,
        approved_at: timestamp,
        rejection_reason: null,
        updated_at: timestamp,
        versions: [
          ...built.versions.filter((v) => v.version_number !== versionNum),
          approvedVer,
        ],
      };
      next.chapters = next.chapters.map((ch) => ({
        ...ch,
        source_blueprint_version: ch.source_blueprint_version ?? versionNum,
        source_blueprint_version_id: ch.source_blueprint_version_id ?? versionId,
        source_blueprint_hash: ch.source_blueprint_hash ?? contentHash,
      }));
    }
  }

  next.story_memory.memory_version += 1;
  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: scope === 'chapter_outline' ? 'chapter_outline' : 'story_bible',
    target_id: next.project.project_id,
    version_id: null,
    action: `APPROVED_${scope.toUpperCase()}`,
    reason: 'User approved planning deliverables.',
  });

  return next;
}

export function rejectStoryArchitecture(
  project: NovelProject,
  scope: 'story_bible' | 'chapter_outline',
  reason = 'User requested revision.'
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  if (scope === 'story_bible') {
    next.story_bible.status = 'draft';
    next.story_bible.approved_at = null;
    next.world.status = 'draft';
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
    next.workflow.bible_rejection_reason = reason;
    next.workflow.current_stage = 'story_bible_review';
    next.workflow.approval_status = 'needs_revision';
  } else {
    next.workflow.outline_approved = false;
    next.workflow.outline_rejection_reason = reason;
    next.chapter_outline = next.chapter_outline.map((item) => ({
      ...item,
      approval_status: 'needs_revision',
    }));
    next.workflow.current_stage = 'chapter_outline_review';
    next.workflow.approval_status = 'needs_revision';
  }
  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: scope,
    target_id: next.project.project_id,
    version_id: null,
    action: `REJECTED_${scope.toUpperCase()}`,
    reason,
  });
  return next;
}

export function canGeneratePart(
  project: NovelProject,
  chapterId: string,
  partNumber: number
): GateCheckResult {
  if (project.story_blueprint?.migration_review_required) {
    return {
      allowed: false,
      reason:
        'Story Blueprint requires user review and approval after migration before generating new chapters.',
    };
  }

  const approvedCanon = resolveApprovedBlueprintVersion(project.story_blueprint);
  if (!approvedCanon) {
    return {
      allowed: false,
      reason:
        'An approved Story Blueprint canon is required before generating novel chapters or parts.',
    };
  }

  if (!project.story_bible.premise.trim() || project.chapter_outline.length === 0) {
    return {
      allowed: false,
      reason: 'Story Bible premise and Chapter Outline must exist before writing.',
    };
  }

  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    return { allowed: false, reason: `Chapter ${chapterId} not found.` };
  }

  if (chapter.approval_status === 'approved') {
    return { allowed: false, reason: 'This chapter is already approved.' };
  }

  const blockingCriticalPart = chapter.parts.find(
    (p) =>
      p.approval_status !== 'rejected' &&
      p.continuity_report.issues.some((i) => i.severity === 'CRITICAL' && !i.resolved)
  );
  if (blockingCriticalPart) {
    return {
      allowed: false,
      reason: `Part ${blockingCriticalPart.part_number} has an unresolved critical continuity conflict that must be revised first.`,
    };
  }

  const completedParts = chapter.parts
    .filter((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
    .sort((a, b) => a.part_number - b.part_number);

  const expectedNextPartNumber = completedParts.length + 1;

  if (partNumber !== expectedNextPartNumber) {
    return {
      allowed: false,
      reason: `Cannot skip parts. Next expected part is Part ${expectedNextPartNumber}.`,
    };
  }

  const outline = project.chapter_outline.find((o) => o.chapter_id === chapterId);
  if (outline && partNumber > outline.planned_parts.length) {
    return {
      allowed: false,
      reason: 'All planned parts for this chapter are complete.',
    };
  }

  return { allowed: true };
}

export function areAllChaptersApproved(project: NovelProject): boolean {
  return (
    project.chapters.length > 0 &&
    project.chapters.every(
      (c) =>
        c.approval_status === 'approved' &&
        c.parts.some((p) => p.approval_status === 'approved' && p.novel_text.trim().length > 0)
    )
  );
}

export function canApproveShot(project: NovelProject, shotId: string): GateCheckResult {
  const shot = project.shots.find((candidate) => candidate.shot_id === shotId);
  if (!shot) return { allowed: false, reason: `Shot ${shotId} was not found.` };

  if (shot.stale_against_blueprint) {
    return {
      allowed: false,
      reason: shot.stale_reason || `Shot ${shotId} is stale against the approved Story Blueprint. Revalidate it before approval.`,
    };
  }

  const scene = project.scenes.find((candidate) => candidate.scene_id === shot.scene_id);
  if (scene?.stale_against_blueprint) {
    return {
      allowed: false,
      reason: scene.stale_reason || `Scene ${scene.scene_id} is stale against the approved Story Blueprint. Revalidate its shots before approval.`,
    };
  }

  const criticalFinding = project.cinematic_intelligence?.continuity_findings.find(
    (finding) =>
      finding.severity === 'CRITICAL' &&
      !finding.resolved &&
      ((!finding.affected_shot_id && !finding.affected_scene_id) ||
        finding.affected_shot_id === shotId ||
        finding.affected_scene_id === shot.scene_id)
  );
  if (criticalFinding) {
    return {
      allowed: false,
      reason: `Shot ${shotId} has an unresolved critical continuity issue: ${criticalFinding.message}`,
    };
  }

  return { allowed: true };
}

export function canApproveCompleteNovel(project: NovelProject): GateCheckResult {
  if (project.chapters.length === 0) {
    return { allowed: false, reason: 'No chapters exist yet.' };
  }
  const missingProse = project.chapters.filter(
    (c) => !c.parts.some((p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0)
  );
  if (missingProse.length > 0) {
    return {
      allowed: false,
      reason: `ဝတ္ထုတစ်ပုဒ်လုံး အတည်ပြုရန် အခန်း (${missingProse.map((c) => c.chapter_number).join(', ')}) အတွက် ဝတ္ထုစာသား ဦးစွာ ရှိရပါမည်။`,
    };
  }
  const unapprovedChapters = project.chapters.filter(
    (c) => c.approval_status !== 'approved' && c.chapter_lifecycle_status !== 'APPROVED'
  );
  if (unapprovedChapters.length > 0) {
    return {
      allowed: false,
      reason: `Complete Novel Assembly requires all chapters to be approved first. Pending chapter(s): ${unapprovedChapters.map((c) => `Ch ${c.chapter_number}`).join(', ')}.`,
    };
  }
  for (const ch of project.chapters) {
    for (const pt of ch.parts) {
      if (pt.approval_status === 'rejected') continue;
      const unresolvedCritical = pt.continuity_report.issues.find(
        (i) => i.severity === 'CRITICAL' && !i.resolved
      );
      if (unresolvedCritical) {
        return {
          allowed: false,
          reason: `Chapter ${ch.chapter_number} Part ${pt.part_number} has an unresolved critical continuity conflict: ${unresolvedCritical.description}`,
        };
      }
    }
  }
  const unresolvedCinematicCritical = project.cinematic_intelligence?.continuity_findings.find(
    (finding) => finding.severity === 'CRITICAL' && !finding.resolved
  );
  if (unresolvedCinematicCritical) {
    return {
      allowed: false,
      reason: `Cinematic continuity has an unresolved critical issue: ${unresolvedCinematicCritical.message}`,
    };
  }
  const assembly = buildCompleteNovelAssemblyReport(project);
  if (!assembly.canAssemble) {
    return {
      allowed: false,
      reason: assembly.issues[0] || 'Complete Novel Assembly audit detected incomplete or duplicate chapters.',
    };
  }
  return { allowed: true };
}

export function approveCompleteNovelTransaction(
  project: NovelProject,
  reviewNotes = ''
): NovelProject {
  const gate = canApproveCompleteNovel(project);
  if (!gate.allowed) {
    throw new Error(gate.reason ?? 'Complete novel cannot be approved yet.');
  }
  const currentDigest = computeProjectCurrentNovelDigest(project);
  if (
    project.complete_novel_review.approval_status === 'approved' &&
    project.complete_novel_review.content_digest === currentDigest
  ) {
    throw new Error(
      `This exact novel version (${project.complete_novel_review.approved_version_id || 'current'}) is already approved. Edit or revise a chapter to create a new revision before approving again.`
    );
  }

  let next = structuredClone(project);
  const timestamp = nowIso();

  // Strictly assemble already-approved chapters without overwriting prose or clearing existing Process 02 outputs
  const nextDraftRevision = Math.max(1, (next.complete_novel_review.draft_revision ?? 0) + 1);
  const versionId = allocateId(next, 'NVER');

  next.complete_novel_review = {
    approval_status: 'approved',
    review_notes:
      reviewNotes.trim() ||
      next.complete_novel_review.review_notes ||
      'ဝတ္ထုတစ်ပုဒ်လုံး စစ်ဆေးအတည်ပြုပြီး။',
    approved_at: timestamp,
    rejected_reason: null,
    approved_version_id: versionId,
    draft_revision: nextDraftRevision,
    content_digest: computeProjectCurrentNovelDigest(next),
  };
  next.workflow.current_stage = 'complete_novel_approved';
  next.workflow.approval_status = 'approved';
  next.project.updated_at = timestamp;
  if (
    !next.cinematic_intelligence ||
    (next.cinematic_intelligence.environments.length === 0 &&
      next.cinematic_intelligence.initial_character_states.length === 0)
  ) {
    next.cinematic_intelligence = buildCinematicIntelligenceFromProject(next);
  }
  const approvedSnapshot = buildApprovedNovelSnapshotFromProject(
    next,
    next.complete_novel_review.review_notes,
    timestamp,
    versionId,
    nextDraftRevision
  );
  const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  const prevP1Run = currentArch.process_01_run ?? createDefaultProcessExecutionState('process_01', timestamp);
  const fromStatus = prevP1Run.status;

  next.process_architecture = {
    ...currentArch,
    process_01_status: 'user_approved',
    process_01_approved_at: timestamp,
    process_02_entry_mode: 'linked_process_01',
    process_02_source_snapshot: approvedSnapshot,
    process_02_unlocked_at: currentArch.process_02_unlocked_at || timestamp,
    last_synced_at: timestamp,
    process_01_run: {
      ...prevP1Run,
      status: 'COMPLETED',
      progress_percent: 100,
      current_task: `Human approval signed off (${versionId}) — Immutable snapshot locked for Process 02`,
      completed_at: timestamp,
      error_message: null,
      stages: prevP1Run.stages.map((st) => ({
        ...st,
        status: 'completed',
      })),
      execution_history: [
        ...(prevP1Run.execution_history ?? []),
        {
          entry_id: allocateId(next, 'P1H'),
          timestamp,
          run_id: prevP1Run.run_id,
          action: 'USER_APPROVED_NOVEL',
          from_status: fromStatus,
          to_status: 'COMPLETED',
          stage_id: 'creating_story_bible',
          message: `Approved novel snapshot ${approvedSnapshot.snapshot_id} (${versionId}). Process 02 eligible to start manually.`,
        },
      ],
    },
  };
  if (
    next.automation_run.status === 'paused' &&
    currentArch.process_02_run?.status !== 'PAUSED'
  ) {
    next.automation_run = {
      ...next.automation_run,
      status: currentArch.process_02_run?.status === 'COMPLETED' ? 'completed' : 'idle',
      paused_at: null,
      current_task: `Human approval signed off (${versionId}) — Ready for Process 02`,
    };
  }
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'complete_novel',
    target_id: next.project.project_id,
    version_id: versionId,
    action: 'COMPLETE_NOVEL_APPROVED',
    reason: `User approved complete novel (${versionId}, snapshot ${approvedSnapshot.snapshot_id}) before Process 02.`,
  });
  return next;
}

export function rejectCompleteNovelTransaction(
  project: NovelProject,
  reason = 'Revision requested on complete novel before screenplay.'
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  next.complete_novel_review = {
    ...next.complete_novel_review,
    approval_status: 'needs_revision',
    approved_at: null,
    rejected_reason: reason,
    draft_revision: (next.complete_novel_review.draft_revision ?? 1) + 1,
  };
  next.workflow.current_stage = 'novel_completed';
  next.workflow.approval_status = 'needs_revision';
  const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
  const prevP1Run = currentArch.process_01_run ?? createDefaultProcessExecutionState('process_01', timestamp);
  next.process_architecture = {
    ...currentArch,
    process_01_status: 'needs_revision',
    process_01_approved_at: null,
    // Keep Process 02 source snapshot intact & immutable for process independence
    process_01_run: {
      ...prevP1Run,
      status: 'AWAITING_USER_APPROVAL',
      completed_at: null,
      current_task: `Revision requested: ${reason}`,
      execution_history: [
        ...(prevP1Run.execution_history ?? []),
        {
          entry_id: allocateId(next, 'P1H'),
          timestamp,
          run_id: prevP1Run.run_id,
          action: 'USER_REQUESTED_REVISION',
          from_status: prevP1Run.status,
          to_status: 'AWAITING_USER_APPROVAL',
          stage_id: 'creating_story_bible',
          message: `User requested novel revision: ${reason}`,
        },
      ],
    },
  };
  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'complete_novel',
    target_id: next.project.project_id,
    version_id: null,
    action: 'COMPLETE_NOVEL_REVISION_REQUESTED',
    reason,
  });
  return next;
}

export function applyCompleteNovelEditsTransaction(
  project: NovelProject,
  params: {
    chapterEdits: Array<{ chapter_id: string; part_id: string; novel_text: string; title?: string }>;
    reviewNotes?: string;
  }
): NovelProject {
  if (!params.chapterEdits || params.chapterEdits.length === 0) {
    throw new Error('At least one edited novel section is required.');
  }
  const next = structuredClone(project);
  const timestamp = nowIso();
  let modifiedCount = 0;

  for (const edit of params.chapterEdits) {
    const ch = next.chapters.find((c) => c.chapter_id === edit.chapter_id);
    if (!ch) continue;
    const pt = ch.parts.find((p) => p.part_id === edit.part_id);
    if (!pt) continue;
    const nextText = edit.novel_text.trim();
    if (!nextText) {
      throw new Error(`Part ${pt.part_number} in Chapter ${ch.chapter_number} cannot be empty.`);
    }
    const textChanged = nextText !== pt.novel_text.trim() || (edit.title && edit.title.trim() !== pt.title);
    if (!textChanged) continue;

    const verId = allocateId(next, 'VER');
    const nextVerNum = pt.versions.length + 1;
    pt.versions.push({
      version_id: verId,
      version_number: nextVerNum,
      created_at: timestamp,
      action_type: 'edited',
      revision_reason: 'Direct draft edit inside Full Novel Review',
      status: 'approved',
      title: edit.title?.trim() || pt.title,
      narrative_objective: pt.narrative_objective,
      estimated_length: `${nextText.length} chars`,
      novel_text: nextText,
      opening_state: pt.opening_state,
      ending_state: pt.ending_state,
      part_summary: pt.part_summary,
      continuity_report: pt.continuity_report,
      quality_report: pt.quality_report,
      memory_update_proposal: pt.memory_update_proposal,
    });
    if (edit.title?.trim()) pt.title = edit.title.trim();
    pt.novel_text = nextText;
    pt.version_id = verId;
    pt.version_number = nextVerNum;
    pt.estimated_length = `${nextText.length} chars`;
    pt.status = 'approved';
    pt.approval_status = 'approved';
    ch.approval_status = 'approved';
    ch.status = 'completed';
    modifiedCount += 1;
  }

  if (modifiedCount === 0 && params.reviewNotes === undefined) {
    return next;
  }

  const nextDraftRevision = (next.complete_novel_review.draft_revision ?? 1) + (modifiedCount > 0 ? 1 : 0);
  const wasApproved = next.complete_novel_review.approval_status === 'approved';

  next.complete_novel_review = {
    ...next.complete_novel_review,
    approval_status: modifiedCount > 0 ? 'pending_user_approval' : next.complete_novel_review.approval_status,
    review_notes: params.reviewNotes ?? next.complete_novel_review.review_notes,
    approved_at: modifiedCount > 0 ? null : next.complete_novel_review.approved_at,
    rejected_reason: null,
    draft_revision: nextDraftRevision,
  };

  if (modifiedCount > 0) {
    next.workflow.current_stage = 'novel_completed';
    next.workflow.approval_status = 'pending_user_approval';
    const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
    const prevP1Run = currentArch.process_01_run ?? createDefaultProcessExecutionState('process_01', timestamp);
    next.process_architecture = {
      ...currentArch,
      process_01_status: wasApproved ? 'needs_revision' : 'awaiting_approval',
      process_01_approved_at: null,
      // Keep process_02_source_snapshot strictly untouched & immutable!
      process_01_run: {
        ...prevP1Run,
        status: 'AWAITING_USER_APPROVAL',
        completed_at: null,
        current_task: `Draft edited (${modifiedCount} section(s)) — Awaiting new human approval before updating Process 02 snapshot`,
        execution_history: [
          ...(prevP1Run.execution_history ?? []),
          {
            entry_id: allocateId(next, 'P1H'),
            timestamp,
            run_id: prevP1Run.run_id,
            action: 'DRAFT_EDITED_IN_REVIEW',
            from_status: prevP1Run.status,
            to_status: 'AWAITING_USER_APPROVAL',
            stage_id: 'creating_story_bible',
            message: `Edited ${modifiedCount} draft section(s) in review (rev ${nextDraftRevision}). Prior approved snapshot stays immutable until re-approved.`,
          },
        ],
      },
    };
  }

  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'complete_novel',
    target_id: next.project.project_id,
    version_id: null,
    action: 'COMPLETE_NOVEL_DRAFT_EDITED',
    reason: `Edited ${modifiedCount} novel section(s) in Full Novel Review.`,
  });
  return next;
}

export function updateCinematicIntelligenceTransaction(
  project: NovelProject,
  updatedData: CinematicIntelligenceData,
  reason = 'Edited Cinematic Intelligence structured production data in Full Novel Review'
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  const validatedFindings = validateCinematicContinuity(updatedData, {
    shots: next.shots,
    scenes: next.scenes,
  });
  next.cinematic_intelligence = {
    ...updatedData,
    updated_at: timestamp,
    continuity_findings: validatedFindings,
    unresolved_ambiguities_count: validatedFindings.filter(
      (f) => f.requires_user_review && !f.resolved
    ).length,
    last_validated_at: timestamp,
  };

  const wasApproved = next.complete_novel_review.approval_status === 'approved';
  const nextDraftRevision = (next.complete_novel_review.draft_revision ?? 1) + (wasApproved ? 1 : 0);
  if (wasApproved) {
    next.complete_novel_review = {
      ...next.complete_novel_review,
      approval_status: 'pending_user_approval',
      approved_at: null,
      draft_revision: nextDraftRevision,
    };
    const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
    const prevP1Run =
      currentArch.process_01_run ?? createDefaultProcessExecutionState('process_01', timestamp);
    next.process_architecture = {
      ...currentArch,
      process_01_status: 'needs_revision',
      process_01_approved_at: null,
      // Locked process_02_source_snapshot remains immutable until explicit re-approval
      process_01_run: {
        ...prevP1Run,
        status: 'AWAITING_USER_APPROVAL',
        completed_at: null,
        current_task:
          'Cinematic Intelligence edited — Awaiting explicit human re-approval before locking new snapshot',
      },
    };
  }

  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'complete_novel',
    target_id: next.project.project_id,
    version_id: null,
    action: 'CINEMATIC_INTELLIGENCE_UPDATED',
    reason,
  });
  return next;
}

export function validateSelectedChapterForProcess02(
  project: NovelProject,
  chapterId?: string | null
):
  | {
      valid: true;
      snapshot: ApprovedNovelSnapshot;
      chapter: ApprovedNovelChapterSnapshot;
    }
  | { valid: false; reason: string } {
  const snapGate = validateApprovedNovelSnapshotForProcess02Sync(project);
  if (!snapGate.valid) {
    return { valid: false, reason: snapGate.reason };
  }

  const normalizedId = typeof chapterId === 'string' ? chapterId.trim() : '';
  if (!normalizedId) {
    return {
      valid: false,
      reason:
        'Select one approved chapter before starting Final Output generation (chapterId is required).',
    };
  }

  const chapter = snapGate.snapshot.chapters.find((c) => c.chapter_id === normalizedId);
  if (!chapter) {
    return {
      valid: false,
      reason: `Selected chapter "${normalizedId}" is not approved yet or was not found in approved chapters.`,
    };
  }

  if (!chapter.compiled_text.trim()) {
    return {
      valid: false,
      reason: `Selected chapter "${normalizedId}" contains no prose text.`,
    };
  }

  return { valid: true, snapshot: snapGate.snapshot, chapter };
}

export function canConvertChapterToScreenplay(
  project: NovelProject,
  chapterId: string
): GateCheckResult {
  const arch = normalizeTwoStageProcessRecord(project.process_architecture, project);
  const standaloneSnap =
    arch.process_02_entry_mode === 'standalone_import' || arch.process_02_entry_mode === 'direct_blueprint'
      ? arch.process_02_source_snapshot
      : null;
  if (project.production_mode === 'direct_video') {
    const directGate = validateApprovedNovelSnapshotForProcess02Sync(project);
    if (directGate.valid && directGate.snapshot.chapters.some((chapter) => chapter.chapter_id === chapterId)) {
      return { allowed: true };
    }
    return { allowed: false, reason: directGate.valid ? 'Selected Blueprint chapter was not found.' : directGate.reason };
  }
  if (standaloneSnap && standaloneSnap.chapters.some((c) => c.chapter_id === chapterId)) {
    const snapCh = standaloneSnap.chapters.find((c) => c.chapter_id === chapterId);
    if (snapCh && snapCh.compiled_text.trim().length > 0) {
      return { allowed: true };
    }
  }

  const normalizedId = typeof chapterId === 'string' ? chapterId.trim() : '';
  if (!normalizedId) {
    return {
      allowed: false,
      reason: 'Select an approved chapter before starting Process 02 Screenplay Conversion.',
    };
  }

  const targetChapter = project.chapters.find((c) => c.chapter_id === normalizedId);
  if (!targetChapter) {
    return {
      allowed: false,
      reason: `Chapter "${normalizedId}" was not found.`,
    };
  }

  const isChapterApproved =
    targetChapter.approval_status === 'approved' ||
    targetChapter.chapter_lifecycle_status === 'APPROVED';

  if (!isChapterApproved) {
    return {
      allowed: false,
      reason: `Chapter ${targetChapter.chapter_number} (${targetChapter.title}) must be approved before starting Process 02 for this chapter.`,
    };
  }

  const hasProse = targetChapter.parts.some(
    (p) => p.approval_status !== 'rejected' && p.novel_text.trim().length > 0
  );
  if (!hasProse) {
    return {
      allowed: false,
      reason: `Chapter ${targetChapter.chapter_number} contains no approved prose text.`,
    };
  }

  return { allowed: true };
}

export function getPreviousApprovedEnding(project: NovelProject, chapterId: string): string {
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) return '';
  const approvedParts = chapter.parts
    .filter((p) => p.approval_status === 'approved')
    .sort((a, b) => a.part_number - b.part_number);

  if (approvedParts.length > 0) {
    return approvedParts[approvedParts.length - 1].ending_state;
  }

  if (chapter.chapter_number > 1) {
    const prevChapter = project.chapters.find(
      (c) => c.chapter_number === chapter.chapter_number - 1
    );
    if (prevChapter?.chapter_ending) {
      return prevChapter.chapter_ending;
    }
  }

  return '';
}

export interface PartPayload {
  part_number: number;
  title: string;
  narrative_objective: string;
  estimated_length: string;
  novel_text: string;
  opening_state: string;
  ending_state: string;
  part_summary: string;
  continuity_report: PartRecord['continuity_report'];
  quality_report: PartRecord['quality_report'];
  memory_update_proposal: PartRecord['memory_update_proposal'];
}

export function applyPartDraft(
  project: NovelProject,
  chapterId: string,
  payload: PartPayload,
  mode: 'generated' | 'revised' | 'rewritten' | 'edited',
  revisionReason: string | null = null,
  allowUnlockApproved = false
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    throw new Error(`Chapter ${chapterId} not found.`);
  }

  let existingPart = chapter.parts.find((p) => p.part_number === payload.part_number);
  const versionId = allocateId(next, 'VER');
  const hasCritical = payload.continuity_report.issues.some(
    (issue) => issue.severity === 'CRITICAL' && !issue.resolved
  );

  const nextApprovalStatus = hasCritical ? 'needs_revision' : 'pending_user_approval';
  const normalizedContinuity = {
    ...payload.continuity_report,
    status: hasCritical
      ? ('blocked_critical' as const)
      : payload.continuity_report.issues.length > 0
      ? ('needs_revision' as const)
      : ('passed' as const),
    checked_at: timestamp,
  };

  if (!existingPart) {
    const partId = `${chapterId}_PART_${String(payload.part_number).padStart(3, '0')}`;
    const newVersion: PartVersion = {
      version_id: versionId,
      version_number: 1,
      created_at: timestamp,
      action_type: mode,
      revision_reason: revisionReason,
      status: 'generated',
      title: payload.title,
      narrative_objective: payload.narrative_objective,
      estimated_length: payload.estimated_length,
      novel_text: payload.novel_text,
      opening_state: payload.opening_state,
      ending_state: payload.ending_state,
      part_summary: payload.part_summary,
      continuity_report: normalizedContinuity,
      quality_report: payload.quality_report,
      memory_update_proposal: payload.memory_update_proposal,
    };

    existingPart = {
      part_id: partId,
      part_number: payload.part_number,
      title: payload.title,
      narrative_objective: payload.narrative_objective,
      version_id: versionId,
      version_number: 1,
      status: 'generated',
      approval_status: nextApprovalStatus,
      novel_text: payload.novel_text,
      opening_state: payload.opening_state,
      ending_state: payload.ending_state,
      part_summary: payload.part_summary,
      estimated_length: payload.estimated_length,
      continuity_report: normalizedContinuity,
      quality_report: payload.quality_report,
      memory_update_proposal: payload.memory_update_proposal,
      approved_at: null,
      versions: [newVersion],
    };
    chapter.parts.push(existingPart);
  } else {
    if (existingPart.approval_status === 'approved' && !allowUnlockApproved) {
      throw new Error('Cannot overwrite an already approved part without explicit unlock.');
    }

    if (existingPart.approval_status === 'approved' && allowUnlockApproved) {
      chapter.approval_status = 'pending_user_approval';
      chapter.approved_version_id = null;
      chapter.approved_at = null;
    }

    existingPart.versions = existingPart.versions.map((v) =>
      v.version_id === existingPart!.version_id && v.status === 'generated'
        ? { ...v, status: 'superseded' }
        : v
    );

    const nextVersionNumber = existingPart.versions.length + 1;
    const newVersion: PartVersion = {
      version_id: versionId,
      version_number: nextVersionNumber,
      created_at: timestamp,
      action_type: mode,
      revision_reason: revisionReason,
      status: 'generated',
      title: payload.title,
      narrative_objective: payload.narrative_objective,
      estimated_length: payload.estimated_length,
      novel_text: payload.novel_text,
      opening_state: payload.opening_state,
      ending_state: payload.ending_state,
      part_summary: payload.part_summary,
      continuity_report: normalizedContinuity,
      quality_report: payload.quality_report,
      memory_update_proposal: payload.memory_update_proposal,
    };

    existingPart.versions.push(newVersion);
    existingPart.version_id = versionId;
    existingPart.version_number = nextVersionNumber;
    existingPart.status = 'generated';
    existingPart.approval_status = nextApprovalStatus;
    existingPart.title = payload.title;
    existingPart.narrative_objective = payload.narrative_objective;
    existingPart.estimated_length = payload.estimated_length;
    existingPart.novel_text = payload.novel_text;
    existingPart.opening_state = payload.opening_state;
    existingPart.ending_state = payload.ending_state;
    existingPart.part_summary = payload.part_summary;
    existingPart.continuity_report = normalizedContinuity;
    existingPart.quality_report = payload.quality_report;
    existingPart.memory_update_proposal = payload.memory_update_proposal;
    existingPart.approved_at = null;
  }

  chapter.status = 'in_progress';
  const outlineItem = next.chapter_outline.find((o) => o.chapter_id === chapterId);
  if (outlineItem) {
    outlineItem.status = 'in_progress';
  }

  if (next.complete_novel_review.approval_status === 'approved') {
    next.complete_novel_review = {
      ...next.complete_novel_review,
      approval_status: 'needs_revision',
      approved_at: null,
      draft_revision: (next.complete_novel_review.draft_revision ?? 1) + 1,
    };
    const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
    const prevP1Run = currentArch.process_01_run ?? createDefaultProcessExecutionState('process_01', timestamp);
    next.process_architecture = {
      ...currentArch,
      process_01_status: 'needs_revision',
      process_01_approved_at: null,
      // Preserve immutable Process 02 source snapshot until explicit new approval transaction!
      process_01_run: {
        ...prevP1Run,
        status: 'AWAITING_USER_APPROVAL',
        completed_at: null,
        current_task: 'Draft updated after approval — requires re-approval for new snapshot version',
      },
    };
  }

  next.workflow.current_stage = 'part_pending_approval';
  next.workflow.current_chapter_id = chapterId;
  next.workflow.current_part_id = existingPart.part_id;
  next.workflow.approval_status = nextApprovalStatus;
  next.workflow.generation_status = 'idle';
  next.project.updated_at = timestamp;

  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'part',
    target_id: existingPart.part_id,
    version_id: versionId,
    action: mode.toUpperCase(),
    reason: revisionReason ?? `Created version ${existingPart.version_number}`,
  });

  return next;
}

export function canApprovePart(part: PartRecord): GateCheckResult {
  if (!part.novel_text.trim()) {
    return { allowed: false, reason: 'Novel text is empty.' };
  }
  const unresolvedCritical = part.continuity_report.issues.filter(
    (i) => i.severity === 'CRITICAL' && !i.resolved
  );
  if (unresolvedCritical.length > 0) {
    return {
      allowed: false,
      reason: `Critical continuity conflict must be resolved before approval: ${unresolvedCritical[0].description}`,
    };
  }
  return { allowed: true };
}

export function approvePartTransaction(
  project: NovelProject,
  chapterId: string,
  partId: string
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) throw new Error(`Chapter ${chapterId} not found.`);

  const part = chapter.parts.find((p) => p.part_id === partId);
  if (!part) throw new Error(`Part ${partId} not found.`);

  const check = canApprovePart(part);
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Part cannot be approved.');
  }

  part.status = 'approved';
  part.approval_status = 'approved';
  part.approved_at = timestamp;
  part.versions = part.versions.map((v) =>
    v.version_id === part.version_id ? { ...v, status: 'approved' } : v
  );

  const proposal = part.memory_update_proposal;

  for (const factText of proposal.new_facts) {
    if (factText.trim() && !next.story_memory.permanent_facts.some((f) => f.fact === factText)) {
      const fact: ConfirmedFact = {
        fact_id: allocateId(next, 'FACT'),
        fact: factText,
        source_stage: `${chapterId}:${partId}`,
        confirmed_at: timestamp,
        provenance: 'approved_part',
      };
      next.story_memory.permanent_facts.push(fact);
    }
  }

  for (const charChange of proposal.character_changes) {
    const normalizedCharacterName =
      typeof charChange.character_name === 'string' ? charChange.character_name.trim() : '';
    const targetChar = charChange.character_id
      ? next.story_memory.character_states.find(
          (c) => c.character_id === charChange.character_id
        )
      : normalizedCharacterName
      ? (() => {
          const nameMatches = next.story_memory.character_states.filter(
            (c) => c.character_name.trim() === normalizedCharacterName
          );
          return nameMatches.length === 1 ? nameMatches[0] : undefined;
        })()
      : undefined;

    if (targetChar) {
      targetChar.state_history.push({
        snapshot_id: allocateId(next, 'SNAP'),
        chapter_id: chapterId,
        part_id: partId,
        recorded_at: timestamp,
        reason: `Before ${partId} approval commit`,
        state: structuredClone(targetChar.current_state),
      });

      if (charChange.location_id !== null) targetChar.current_state.location_id = charChange.location_id;
      if (charChange.location_name) targetChar.current_state.location_name = charChange.location_name;
      if (charChange.physical_condition) targetChar.current_state.physical_condition = charChange.physical_condition;
      if (charChange.emotional_condition) targetChar.current_state.emotional_condition = charChange.emotional_condition;
      if (charChange.clothing) targetChar.current_state.clothing = charChange.clothing;
      for (const knowledge of charChange.new_knowledge) {
        if (knowledge && !targetChar.current_state.knowledge.includes(knowledge)) {
          targetChar.current_state.knowledge.push(knowledge);
        }
      }
      for (const pos of charChange.new_possessions) {
        if (pos && !targetChar.current_state.possessions.includes(pos)) {
          targetChar.current_state.possessions.push(pos);
        }
      }
      if (charChange.removed_possessions.length > 0) {
        targetChar.current_state.possessions = targetChar.current_state.possessions.filter(
          (p) => !charChange.removed_possessions.includes(p)
        );
      }
      for (const rel of charChange.relationship_updates) {
        const idx = targetChar.current_state.relationships.findIndex(
          (r) => r.target_character_name === rel.target_character_name
        );
        if (idx >= 0) targetChar.current_state.relationships[idx] = rel;
        else targetChar.current_state.relationships.push(rel);
      }

      if (charChange.visual_change_note) {
        next.story_memory.visual_continuity.push({
          visual_id: allocateId(next, 'VIS'),
          subject_type: 'character',
          subject_id: targetChar.character_id,
          subject_name: targetChar.character_name,
          description: charChange.visual_change_note,
          source_chapter_id: chapterId,
          source_part_id: partId,
          updated_at: timestamp,
        });
      }
    }
  }

  for (const evt of proposal.timeline_events) {
    const timelineEntry: TimelineEvent = {
      ...evt,
      event_id: evt.event_id || allocateId(next, 'EVENT'),
      chapter_id: chapterId,
      part_id: partId,
      event_status: 'confirmed',
    };
    next.story_memory.timeline.push(timelineEntry);
  }

  for (const threadChange of proposal.plot_thread_changes) {
    if (threadChange.action === 'introduce') {
      const thread: PlotThread = {
        thread_id: threadChange.thread_id || allocateId(next, 'THREAD'),
        title: threadChange.title,
        description: threadChange.description,
        introduced_in: { chapter_id: chapterId, part_id: partId },
        status: 'active',
        last_updated_at: timestamp,
        last_updated_chapter_id: chapterId,
        last_updated_part_id: partId,
        planned_resolution: threadChange.planned_resolution ?? '',
        resolution_reference: null,
      };
      next.story_memory.active_plot_threads.push(thread);
    } else if (threadChange.action === 'advance') {
      const existing = next.story_memory.active_plot_threads.find(
        (t) => t.thread_id === threadChange.thread_id || t.title === threadChange.title
      );
      if (existing) {
        existing.description = `${existing.description} → ${threadChange.description}`;
        existing.last_updated_at = timestamp;
        existing.last_updated_chapter_id = chapterId;
        existing.last_updated_part_id = partId;
      }
    } else if (threadChange.action === 'resolve') {
      const idx = next.story_memory.active_plot_threads.findIndex(
        (t) => t.thread_id === threadChange.thread_id || t.title === threadChange.title
      );
      if (idx >= 0) {
        const [resolved] = next.story_memory.active_plot_threads.splice(idx, 1);
        resolved.status = 'resolved';
        resolved.last_updated_at = timestamp;
        resolved.last_updated_chapter_id = chapterId;
        resolved.last_updated_part_id = partId;
        resolved.resolution_reference = { chapter_id: chapterId, part_id: partId };
        next.story_memory.resolved_plot_threads.push(resolved);
      }
    }
  }

  for (const locChange of proposal.location_changes) {
    const existingLoc = next.world.locations.find(
      (l) => l.location_id === locChange.location_id || l.name === locChange.name
    );
    if (existingLoc) {
      if (locChange.visual_details) existingLoc.visual_details = locChange.visual_details;
      if (locChange.atmosphere) existingLoc.atmosphere = locChange.atmosphere;
    } else if (locChange.name) {
      next.world.locations.push({
        location_id: locChange.location_id || allocateId(next, 'LOC'),
        name: locChange.name,
        atmosphere: locChange.atmosphere,
        visual_details: locChange.visual_details,
        story_significance: `Introduced in ${chapterId} ${partId}`,
      });
    }
    next.story_memory.visual_continuity.push({
      visual_id: allocateId(next, 'VIS'),
      subject_type: 'location',
      subject_id: locChange.location_id || locChange.name,
      subject_name: locChange.name,
      description: `${locChange.visual_details} | ${locChange.atmosphere}`,
      source_chapter_id: chapterId,
      source_part_id: partId,
      updated_at: timestamp,
    });
  }

  for (const objChange of proposal.object_changes) {
    const existingObj = next.world.important_objects.find(
      (o) => o.object_id === objChange.object_id || o.name === objChange.name
    );
    if (existingObj) {
      if (objChange.new_owner_id !== null) existingObj.current_owner_id = objChange.new_owner_id;
      if (objChange.new_location_id !== null) existingObj.current_location_id = objChange.new_location_id;
    } else if (objChange.name) {
      next.world.important_objects.push({
        object_id: objChange.object_id || allocateId(next, 'OBJ'),
        name: objChange.name,
        description: objChange.note,
        current_owner_id: objChange.new_owner_id,
        current_location_id: objChange.new_location_id,
        narrative_role: objChange.note,
      });
    }
  }

  next.story_memory.approved_part_summaries.push({
    chapter_id: chapterId,
    part_id: partId,
    part_number: part.part_number,
    title: part.title,
    summary: part.part_summary,
    ending_state: part.ending_state,
  });

  next.story_memory.memory_version += 1;

  const outline = next.chapter_outline.find((o) => o.chapter_id === chapterId);
  const approvedCount = chapter.parts.filter((p) => p.approval_status === 'approved').length;
  const totalPlanned = outline?.planned_parts.length ?? approvedCount;

  if (approvedCount >= totalPlanned) {
    chapter.status = 'completed';
    chapter.approval_status = 'pending_user_approval';
    next.workflow.current_stage = 'chapter_pending_approval';
    next.workflow.approval_status = 'pending_user_approval';
  } else {
    next.workflow.current_stage = 'part_approved';
    next.workflow.approval_status = 'approved';
  }

  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'part',
    target_id: partId,
    version_id: part.version_id,
    action: 'APPROVED_AND_COMMITTED',
    reason: `Memory version ${next.story_memory.memory_version}`,
  });

  return next;
}

export function rejectPartTransaction(
  project: NovelProject,
  chapterId: string,
  partId: string,
  reason = 'User rejected draft.'
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) throw new Error(`Chapter ${chapterId} not found.`);

  const part = chapter.parts.find((p) => p.part_id === partId);
  if (!part) throw new Error(`Part ${partId} not found.`);
  if (part.approval_status === 'approved') {
    throw new Error('Cannot reject an already approved part.');
  }

  part.status = 'rejected';
  part.approval_status = 'rejected';
  part.versions = part.versions.map((v) =>
    v.version_id === part.version_id ? { ...v, status: 'rejected', revision_reason: reason } : v
  );

  const approvedParts = chapter.parts.filter((p) => p.approval_status === 'approved');
  next.workflow.current_stage = approvedParts.length > 0 ? 'part_approved' : 'ready_to_write';
  next.workflow.current_part_id =
    approvedParts.length > 0 ? approvedParts[approvedParts.length - 1].part_id : null;
  next.workflow.approval_status = 'rejected';
  next.project.updated_at = timestamp;

  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'part',
    target_id: partId,
    version_id: part.version_id,
    action: 'REJECTED_NO_MEMORY_COMMIT',
    reason,
  });

  return next;
}

export function approveChapterTransaction(
  project: NovelProject,
  chapterId: string,
  customSummary?: string
): NovelProject {
  let next = structuredClone(project);
  const timestamp = nowIso();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) throw new Error(`Chapter ${chapterId} not found.`);

  const approvedParts = chapter.parts
    .filter((p) => p.approval_status === 'approved')
    .sort((a, b) => a.part_number - b.part_number);

  if (approvedParts.length === 0) {
    throw new Error('Chapter must have at least one approved part before chapter approval.');
  }

  const outline = next.chapter_outline.find((o) => o.chapter_id === chapterId);
  const plannedCount = outline?.planned_parts.length ?? approvedParts.length;
  if (approvedParts.length < plannedCount) {
    throw new Error(
      `All ${plannedCount} planned parts must be approved before approving the chapter.`
    );
  }

  const chapterSummary =
    customSummary?.trim() || approvedParts.map((p) => p.part_summary).join(' ');
  const chapterEnding = approvedParts[approvedParts.length - 1].ending_state;
  const approvedBlueprint = resolveApprovedBlueprintVersion(next.story_blueprint);
  if (!approvedBlueprint) {
    throw new Error('A verified approved Blueprint canon is required before approving a chapter.');
  }
  const latestChapterVersion = chapter.versions?.[chapter.versions.length - 1] ?? null;
  const sourceBlueprintVersion = latestChapterVersion?.blueprint_version_number ?? chapter.source_blueprint_version ?? null;
  const sourceBlueprintVersionId = latestChapterVersion?.blueprint_version_id ?? chapter.source_blueprint_version_id ?? null;
  const sourceBlueprintHash = latestChapterVersion?.blueprint_content_hash ?? chapter.source_blueprint_hash ?? null;
  if (
    chapter.stale_against_blueprint ||
    sourceBlueprintVersion !== approvedBlueprint.version_number ||
    sourceBlueprintVersionId !== approvedBlueprint.version_id ||
    sourceBlueprintHash !== approvedBlueprint.content_hash
  ) {
    throw new Error('Chapter was generated from a stale or mismatched Blueprint version and cannot be approved.');
  }
  const approvedVersionId = allocateId(next, 'CHVER');
  const approvedVersionNumber = Math.max(1, chapter.current_version_number ?? 1);

  chapter.status = 'completed';
  chapter.approval_status = 'approved';
  chapter.chapter_lifecycle_status = 'APPROVED';
  chapter.explicitly_approved_by_user = true;
  chapter.chapter_summary = chapterSummary;
  chapter.chapter_ending = chapterEnding;
  chapter.approved_version_id = approvedVersionId;
  chapter.approved_version_number = approvedVersionNumber;
  chapter.source_blueprint_version = approvedBlueprint.version_number;
  chapter.source_blueprint_version_id = approvedBlueprint.version_id;
  chapter.source_blueprint_hash = approvedBlueprint.content_hash;
  chapter.approved_at = timestamp;
  chapter.stale_against_blueprint = false;
  chapter.stale_reason = null;

  if (outline) {
    outline.status = 'completed';
    outline.approval_status = 'approved';
  }

  const lastProposal = approvedParts[approvedParts.length - 1]?.memory_update_proposal ?? {
    new_facts: [],
    character_changes: [],
    timeline_events: [],
    plot_thread_changes: [],
    location_changes: [],
    object_changes: [],
  };
  next = commitChapterToContinuityMemory(next, chapterId, lastProposal, chapterSummary, chapterEnding);

  // Immediately unlock Process 02 for this approved chapter without requiring Complete Novel Approval
  const liveSnapshot = buildApprovedChaptersOnlySnapshot(next, 'process_01_approval');
  if (liveSnapshot) {
    const currentArch = normalizeTwoStageProcessRecord(next.process_architecture, next);
    next.process_architecture = {
      ...currentArch,
      process_01_status:
        next.complete_novel_review.approval_status === 'approved' ? 'user_approved' : 'in_progress',
      process_02_entry_mode: 'linked_process_01',
      process_02_source_snapshot: liveSnapshot,
      process_02_unlocked_at: currentArch.process_02_unlocked_at || timestamp,
      last_synced_at: timestamp,
    };
  }

  const nextChapter = next.chapters.find(
    (c) => c.chapter_number === chapter.chapter_number + 1
  );

  if (nextChapter) {
    if (!nextChapter.chapter_lifecycle_status || nextChapter.chapter_lifecycle_status === 'PLANNED') {
      nextChapter.chapter_lifecycle_status = 'READY_TO_GENERATE';
    }
    next.workflow.current_stage = 'chapter_approved';
    next.workflow.current_chapter_id = nextChapter.chapter_id;
    next.workflow.current_part_id = null;
    next.workflow.approval_status = 'approved';
  } else {
    next.workflow.current_stage = 'novel_completed';
    next.workflow.approval_status = 'pending_user_approval';
    next.complete_novel_review = {
      ...next.complete_novel_review,
      approval_status: 'pending_user_approval',
      approved_at: null,
    };
  }

  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'chapter',
    target_id: chapter.chapter_id,
    version_id: approvedVersionId,
    action: 'CHAPTER_APPROVED',
    reason: `Chapter ${chapter.chapter_number} approved and Process 02 unlocked independently.`,
  });

  return next;
}

export function rejectChapterTransaction(
  project: NovelProject,
  chapterId: string,
  reason = 'Revision requested for chapter.'
): NovelProject {
  const next = structuredClone(project);
  const timestamp = nowIso();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) throw new Error(`Chapter ${chapterId} not found.`);

  chapter.approval_status = 'needs_revision';
  chapter.chapter_lifecycle_status = 'REJECTED';
  chapter.status = 'in_progress';
  chapter.approved_at = null;
  chapter.approved_version_id = null;
  chapter.rejection_reason = reason;
  if (chapter.parts.length > 0) {
    const lastPart = chapter.parts[chapter.parts.length - 1];
    lastPart.approval_status = 'needs_revision';
    lastPart.status = 'generated';
  }
  next.complete_novel_review.approval_status = 'not_required';
  next.complete_novel_review.approved_at = null;
  const remainingSnapshot = buildApprovedChaptersOnlySnapshot(next, 'process_01_approval');
  if (next.process_architecture && next.process_architecture.process_02_entry_mode !== 'standalone_import') {
    next.process_architecture = {
      ...next.process_architecture,
      process_01_status: 'needs_revision',
      process_01_approved_at: null,
      process_02_source_snapshot: remainingSnapshot,
      process_02_entry_mode: remainingSnapshot ? 'linked_process_01' : 'awaiting_approved_novel',
      last_synced_at: timestamp,
    };
  }
  next.workflow.current_stage = 'chapter_review';
  next.workflow.current_chapter_id = chapterId;
  next.workflow.approval_status = 'needs_revision';
  next.project.updated_at = timestamp;
  next.revision_history.push({
    revision_id: allocateId(next, 'REV'),
    timestamp,
    target_type: 'chapter',
    target_id: chapterId,
    version_id: null,
    action: 'CHAPTER_REVISION_REQUESTED',
    reason,
  });
  return next;
}

export function createBlankScene(
  project: NovelProject,
  sourceChapterId: string
): SceneRecord {
  const timestamp = nowIso();
  const sceneId = allocateId(project, 'SCENE');
  const nextNumber = project.scenes.length + 1;
  return {
    scene_id: sceneId,
    scene_number: nextNumber,
    source_chapter_id: sourceChapterId,
    source_part_id: null,
    scene_title: `Scene ${nextNumber}`,
    location: project.world.locations[0]?.name || 'Yangon Location',
    interior_or_exterior: 'INT',
    day_or_night: 'NIGHT',
    characters: project.characters.slice(0, 2).map((c) => c.character_name),
    action: '',
    dialogue: [],
    emotional_tone: 'Atmospheric suspense',
    scene_description: '',
    approval_status: 'pending_user_approval',
    source_tag: 'USER INPUT',
    created_at: timestamp,
    updated_at: timestamp,
  };
}

export function createBlankShot(project: NovelProject, sceneId: string): ShotRecord {
  const timestamp = nowIso();
  const shotId = allocateId(project, 'SHOT');
  const sceneShots = project.shots.filter((s) => s.scene_id === sceneId);
  const nextNum = sceneShots.length + 1;
  return {
    shot_id: shotId,
    scene_id: sceneId,
    shot_number: nextNum,
    shot_duration: '5s',
    shot_type: 'Medium Shot (MS)',
    camera_angle: 'Eye-level',
    camera_movement: 'Slow dolly push-in',
    lens: '35mm anamorphic',
    composition: 'Rule of thirds, subject right-of-frame with shallow depth',
    character_position: 'Standing near window frame',
    character_action: '',
    facial_expression: 'Focused, subtle tension',
    environment: '',
    lighting: 'Warm tungsten practical lamp against cool monsoon night rain',
    color_palette: 'Deep charcoal, amber tungsten, wet slate blue',
    first_frame_prompt: '',
    last_frame_prompt: '',
    motion_prompt: '',
    dialogue: '',
    voice_direction: 'Low, measured Burmese delivery',
    sound_effects: 'Soft rain patter, distant film reel click',
    ambient_sound: '1998 Yangon evening street ambience',
    background_music: 'Minimal solo cello & soft analog drone',
    negative_prompt: 'modern smartphones, LED neon signs, blurry faces, distorted hands, text overlays, watermarks',
    continuity_notes: '',
    approval_status: 'pending_user_approval',
    source_tag: 'USER INPUT',
    updated_at: timestamp,
  };
}

export function formatFlowShotText(shot: ShotRecord, scene?: SceneRecord): string {
  const header = scene
    ? `[${shot.shot_id} | ${scene.scene_id} - ${scene.interior_or_exterior}. ${scene.location} - ${scene.day_or_night}] (${shot.source_tag || 'USER INPUT'})`
    : `[${shot.shot_id}] (${shot.source_tag || 'USER INPUT'})`;

  return [
    header,
    `Duration: ${shot.shot_duration} | Shot: ${shot.shot_type} | Angle: ${shot.camera_angle} | Movement: ${shot.camera_movement} | Lens: ${shot.lens}`,
    '',
    '1. FIRST FRAME IMAGE PROMPT:',
    shot.first_frame_prompt || '(Not specified)',
    '',
    '2. LAST FRAME IMAGE PROMPT:',
    shot.last_frame_prompt || '(Not specified)',
    '',
    '3. MOTION PROMPT:',
    shot.motion_prompt || '(Not specified)',
    '',
    '4. DIALOGUE:',
    shot.dialogue || '(No spoken dialogue)',
    '',
    '5. VOICE DIRECTION:',
    shot.voice_direction || '(Natural delivery)',
    '',
    '6. SOUND EFFECTS:',
    shot.sound_effects || '(None)',
    '',
    '7. AMBIENT AUDIO:',
    shot.ambient_sound || '(None)',
    '',
    '8. BACKGROUND MUSIC:',
    shot.background_music || '(None)',
    '',
    '9. NEGATIVE PROMPT:',
    shot.negative_prompt || '(None)',
    '',
    'E. BACKGROUND / LOCATION:',
    shot.environment || scene?.location || '(Not specified)',
    '',
    'F. CAMERA / LENS / COMPOSITION:',
    `${shot.shot_type} | ${shot.camera_angle} | ${shot.lens} | ${shot.composition}`,
    '',
    'G. CAMERA MOVEMENT:',
    shot.camera_movement || '(Static)',
    '',
    'H. LIGHTING AND COLOR:',
    `${shot.lighting} | Palette: ${shot.color_palette}`,
    '',
    'I. SHOT TRANSITION & CONTINUITY:',
    formatShotTransitionSectionText(shot.transition_continuity),
  ].join('\n');
}

export function buildFlowAllShotsExport(
  project: NovelProject,
  format: 'txt' | 'json',
  chapterId?: string | null
): { filename: string; content: string; totalShots: number } {
  const safeTitle =
    (project.project.title || 'cinematic_studio')
      .toLowerCase()
      .replace(/[^a-z0-9\u1000-\u109F]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'cinematic_studio';

  const targetChapterId =
    chapterId?.trim() ||
    project.process_architecture?.process_02_run?.selected_chapter_id?.trim() ||
    null;

  const scopedScenes = targetChapterId
    ? project.scenes.filter((s) => s.source_chapter_id === targetChapterId)
    : project.scenes;
  const scopedSceneIdSet = new Set(scopedScenes.map((s) => s.scene_id));
  const scopedShots = targetChapterId
    ? project.shots.filter((sh) => scopedSceneIdSet.has(sh.scene_id))
    : project.shots;

  const chapterMeta = targetChapterId
    ? project.process_architecture?.process_02_source_snapshot?.chapters.find(
        (c) => c.chapter_id === targetChapterId
      ) || project.chapters.find((c) => c.chapter_id === targetChapterId)
    : null;
  const chapterSuffix = targetChapterId
    ? `_${targetChapterId.toLowerCase().replace(/[^a-z0-9]+/gi, '_')}`
    : '';

  const exportedAnimationType =
    project.chatgpt_assistant_animation_type ||
    project.visualStyleConfig?.animationType ||
    null;

  if (format === 'json') {
    const payload = {
      project_id: project.project.project_id,
      title: project.project.title,
      exported_at: nowIso(),
      pipeline: targetChapterId
        ? 'FLOW_AI_SELECTED_CHAPTER_PACKAGE'
        : 'FLOW_AI_CHAPTER_PACKAGE',
      selected_chapter_id: targetChapterId,
      selected_chapter_number: chapterMeta?.chapter_number ?? null,
      selected_chapter_title: chapterMeta?.title ?? null,
      animation_type: exportedAnimationType,
      visual_style: project.visualStyleConfig ?? null,
      scenes: scopedScenes,
      shots: scopedShots,
    };
    return {
      filename: `${safeTitle}${chapterSuffix}_flow_shots.json`,
      content: JSON.stringify(payload, null, 2),
      totalShots: scopedShots.length,
    };
  }

  const lines: string[] = [
    `CINEMATIC AI STUDIO — FLOW AI PRODUCTION PACKAGE`,
    `Project: ${project.project.title} (${project.project.project_id})`,
    ...(targetChapterId
      ? [
          `Selected Chapter: ${
            chapterMeta
              ? `Chapter ${chapterMeta.chapter_number} — ${chapterMeta.title} (${targetChapterId})`
              : targetChapterId
          }`,
        ]
      : []),
    ...(exportedAnimationType ? [`Animation Type: ${exportedAnimationType}`] : []),
    `Total Scenes: ${scopedScenes.length} | Total Shots: ${scopedShots.length}`,
    '='.repeat(64),
    '',
  ];

  if (scopedShots.length === 0) {
    lines.push('(No cinematic shots created yet for the selected chapter.)');
  } else {
    for (const shot of scopedShots) {
      const scene = scopedScenes.find((s) => s.scene_id === shot.scene_id);
      lines.push(formatFlowShotText(shot, scene));
      lines.push('');
      lines.push('-'.repeat(64));
      lines.push('');
    }
  }

  return {
    filename: `${safeTitle}${chapterSuffix}_flow_shots.txt`,
    content: lines.join('\n'),
    totalShots: scopedShots.length,
  };
}

export function buildNovelExport(
  project: NovelProject,
  format: 'json' | 'txt' | 'markdown'
): {
  filename: string;
  mimeType: string;
  content: string;
  approvedPartsCount: number;
  approvedChaptersCount: number;
} {
  const approvedChapters = project.chapters
    .map((ch) => ({
      ...ch,
      parts: ch.parts
        .filter((p) => p.approval_status === 'approved')
        .sort((a, b) => a.part_number - b.part_number),
    }))
    .filter((ch) => ch.parts.length > 0);

  const approvedPartsCount = approvedChapters.reduce((sum, ch) => sum + ch.parts.length, 0);
  const approvedChaptersCount = approvedChapters.filter(
    (ch) => ch.approval_status === 'approved'
  ).length;

  const safeTitle =
    (project.project.title || 'untitled_novel')
      .toLowerCase()
      .replace(/[^a-z0-9\u1000-\u109F]+/gi, '_')
      .replace(/^_+|_+$/g, '') || 'cinematic_novel';

  const exportedAnimationType =
    project.chatgpt_assistant_animation_type ||
    project.visualStyleConfig?.animationType ||
    null;

  if (format === 'json') {
    const exportObject = {
      schema_version: project.schema_version,
      exported_at: nowIso(),
      project: project.project,
      animation_type: exportedAnimationType,
      visual_style: project.visualStyleConfig ?? null,
      story_bible: project.story_bible.status === 'approved' ? project.story_bible : null,
      character_bible: project.characters,
      world_bible: project.world.status === 'approved' ? project.world : null,
      chapter_outline: project.chapter_outline,
      story_memory: project.story_memory,
      approved_novel: approvedChapters.map((ch) => ({
        chapter_id: ch.chapter_id,
        chapter_number: ch.chapter_number,
        title: ch.title,
        chapter_approval_status: ch.approval_status,
        chapter_summary: ch.chapter_summary,
        approved_parts: ch.parts.map((p) => ({
          part_id: p.part_id,
          part_number: p.part_number,
          title: p.title,
          novel_text: p.novel_text,
          part_summary: p.part_summary,
          ending_state: p.ending_state,
          approved_at: p.approved_at,
        })),
      })),
      scenes: project.scenes,
      shots: project.shots,
    };
    return {
      filename: `${safeTitle}_approved.json`,
      mimeType: 'application/json;charset=utf-8',
      content: JSON.stringify(exportObject, null, 2),
      approvedPartsCount,
      approvedChaptersCount,
    };
  }

  if (format === 'markdown') {
    const lines: string[] = [
      `# ${project.project.title}`,
      '',
      `**Genre:** ${project.project.genre.join(', ') || 'Unspecified'}`,
      `**Language:** ${project.project.language}`,
      ...(exportedAnimationType ? [`**Animation Type:** ${exportedAnimationType}`] : []),
      '',
      '## Story Bible',
      project.story_bible.premise || '_Not approved yet_',
      '',
      '## Approved Novel Text',
      '',
    ];

    if (approvedChapters.length === 0) {
      lines.push('_No approved parts available for export yet._');
    } else {
      for (const ch of approvedChapters) {
        lines.push(`### Chapter ${ch.chapter_number}: ${ch.title}`);
        lines.push('');
        for (const p of ch.parts) {
          lines.push(`#### Part ${p.part_number}: ${p.title}`);
          lines.push('');
          lines.push(p.novel_text);
          lines.push('');
        }
      }
    }

    return {
      filename: `${safeTitle}_approved.md`,
      mimeType: 'text/markdown;charset=utf-8',
      content: lines.join('\n'),
      approvedPartsCount,
      approvedChaptersCount,
    };
  }

  const txtLines: string[] = [
    project.project.title,
    '='.repeat(Math.max(12, project.project.title.length)),
    ...(exportedAnimationType ? [`Animation Type: ${exportedAnimationType}`] : []),
    '',
  ];
  if (approvedChapters.length === 0) {
    txtLines.push('(No approved novel parts yet.)');
  } else {
    for (const ch of approvedChapters) {
      txtLines.push(`အခန်း (${ch.chapter_number}) — ${ch.title}`);
      txtLines.push('-'.repeat(40));
      for (const p of ch.parts) {
        txtLines.push(`[အပိုင်း ${p.part_number}] ${p.title}`);
        txtLines.push('');
        txtLines.push(p.novel_text);
        txtLines.push('');
      }
      txtLines.push('');
    }
  }

  return {
    filename: `${safeTitle}_approved.txt`,
    mimeType: 'text/plain;charset=utf-8',
    content: txtLines.join('\n'),
    approvedPartsCount,
    approvedChaptersCount,
  };
}

export function getStageLabel(stage: string): { en: string; my: string } {
  const map: Record<string, { en: string; my: string }> = {
    story_idea: { en: 'Story Idea Generator', my: 'AI ဇာတ်လမ်းစိတ်ကူး ဖန်တီးခြင်း' },
    story_concept: { en: 'Story Concept Review', my: 'ဇာတ်လမ်းသဘောတရား စစ်ဆေးအတည်ပြုခြင်း' },
    story_input: { en: 'Story Input', my: 'ဇာတ်လမ်းအချက်အလက် စုဆောင်းခြင်း' },
    input_validation: { en: 'Input Validation', my: 'အချက်အလက် စိစစ်ခြင်း' },
    story_architecture: { en: 'Story Architecture', my: 'ဇာတ်လမ်းဖွဲ့စည်းပုံ တည်ဆောက်ခြင်း' },
    story_bible_review: { en: 'Story Bible Review', my: 'Story Bible စစ်ဆေးအတည်ပြုခြင်း' },
    chapter_outline_review: { en: 'Chapter Outline Review', my: 'အခန်းစဉ်ဇယား အတည်ပြုခြင်း' },
    ready_to_write: { en: 'Ready to Write', my: 'ဝတ္ထုစတင်ရေးသားရန် အသင့်ဖြစ်ပြီ' },
    chapter_writing: { en: 'Chapter Writing', my: 'အခန်းရေးသားနေသည်' },
    part_generation: { en: 'Part Generation', my: 'အပိုင်းသစ် ရေးသားနေသည်' },
    part_validation: { en: 'Part Validation', my: 'အဆက်အစပ်နှင့် အရည်အသွေး စစ်ဆေးနေသည်' },
    part_pending_approval: { en: 'Part Pending Approval', my: 'အပိုင်းအတည်ပြုချက် စောင့်ဆိုင်းနေသည်' },
    part_approved: { en: 'Part Approved', my: 'အပိုင်း အတည်ပြုပြီး' },
    chapter_review: { en: 'Chapter Review', my: 'အခန်းတစ်ခုလုံး ပြန်လည်သုံးသပ်ခြင်း' },
    chapter_pending_approval: { en: 'Chapter Pending Approval', my: 'အခန်းအတည်ပြုချက် စောင့်ဆိုင်းနေသည်' },
    chapter_approved: { en: 'Chapter Approved', my: 'အခန်း အတည်ပြုပြီး' },
    novel_completed: { en: 'Complete Novel Review', my: 'ဝတ္ထုတစ်ပုဒ်လုံး စစ်ဆေးအတည်ပြုခြင်း' },
    complete_novel_approved: { en: 'Complete Novel Approved', my: 'ဝတ္ထုတစ်ပုဒ်လုံး အတည်ပြုပြီး' },
    ready_for_screenplay: { en: 'Ready for Screenplay', my: 'ဇာတ်ညွှန်းပြောင်းလဲရန် အသင့်ဖြစ်ပြီ' },
  };
  return map[stage] ?? { en: stage, my: stage };
}
