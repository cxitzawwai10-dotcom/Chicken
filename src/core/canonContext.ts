import { validateBlueprintPointerIntegrity } from './blueprintHash';
import type {
  BlueprintCharacterArchitectureEntry,
  BlueprintEndingArchitecture,
  BlueprintMainStoryInfo,
  BlueprintPlotArchitecture,
  BlueprintStoryStructure,
  BlueprintVersionRecord,
  BlueprintWorldBuilding,
  CanonProvenance,
  ChapterOutlineItem,
  CharacterMemoryStateEntry,
  CharacterRecord,
  AtomicActionBeat,
  EnvironmentSetDressing,
  FrameVisualState,
  PropContinuityItem,
  PropStateChange,
  TimelineEvent,
  TimelineMemoryEntry,
  ConfirmedFact,
  ImportantObject,
  LocationMemoryEntry,
  LocationRecord,
  NovelProject,
  ObjectMemoryEntry,
  PartRecord,
  PlotThread,
  SceneRecord,
  ShotRecord,
  VisualContinuityEntry,
  WorldRule,
  WritingPreferences,
} from './types';
import { buildGlobalVisualDirectionPrompt } from './visualStyleConfig';

export interface ApprovedCanonDynamicMemory {
  character_states: CharacterRecord[];
  character_memory: CharacterMemoryStateEntry[];
  timeline: TimelineEvent[];
  timeline_memory: TimelineMemoryEntry[];
  location_memory: LocationMemoryEntry[];
  object_memory: ObjectMemoryEntry[];
  active_plot_threads: PlotThread[];
  resolved_plot_threads: PlotThread[];
  visual_continuity: VisualContinuityEntry[];
  permanent_facts: ConfirmedFact[];
  approved_chapter_summaries: NovelProject['story_memory']['approved_chapter_summaries'];
  approved_part_summaries: NovelProject['story_memory']['approved_part_summaries'];
}

export interface ApprovedCanonContext {
  blueprint_id: string;
  approved_version: BlueprintVersionRecord;
  provenance: CanonProvenance;
  memory_version: number;
  approved_at: string | null;
  main_story_info: BlueprintMainStoryInfo;
  story_structure: BlueprintStoryStructure;
  character_architecture: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
  chapter_outlines: ChapterOutlineItem[];
  writing_preferences: WritingPreferences;
  dynamic_memory: ApprovedCanonDynamicMemory;
}

export interface ChapterWriterContext {
  provenance: CanonProvenance;
  blueprint_summary: {
    title: string;
    genre: string[];
    tone: string;
    point_of_view: string;
    writing_style: string;
    central_conflict: string;
    planned_ending: string;
    blueprint_version: number;
    blueprint_version_id: string;
    blueprint_content_hash: string;
  };
  target_outline: ChapterOutlineItem;
  previous_chapter_summary: string | null;
  previous_chapter_ending: string | null;
  relevant_characters: Array<{
    character_id: string;
    name: string;
    role: string;
    appearance: string;
    clothing: string;
    speech_pattern: string;
    visual_identity_notes: string;
    status: string;
    current_location: string;
    emotional_state: string;
    physical_state: string;
    known_secrets_facts: string[];
    possessions: string[];
  }>;
  relevant_locations: Array<{
    location_id: string;
    name: string;
    atmosphere: string;
    visual_details: string;
    story_significance: string;
  }>;
  relevant_world_rules: Array<{
    rule_id: string;
    title: string;
    description: string;
  }>;
  relevant_objects: ImportantObject[];
  active_plot_threads: Array<{
    thread_id: string;
    title: string;
    description: string;
  }>;
  permanent_facts: string[];
  writing_preferences: WritingPreferences;
}

export interface DirectVideoSceneBlueprintContext {
  source_mode: 'direct_video';
  provenance: CanonProvenance;
  chapter_outline: ChapterOutlineItem;
  previous_approved_chapter: {
    chapter_number: number;
    title: string;
    summary: string;
    chapter_ending: string;
  } | null;
  main_story_info: BlueprintMainStoryInfo;
  story_structure: BlueprintStoryStructure;
  characters: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
}

export interface ScreenplaySceneContext {
  provenance: CanonProvenance | null;
  direct_video_context?: DirectVideoSceneBlueprintContext;
  chapter_id: string;
  chapter_number: number;
  chapter_title: string;
  approved_parts: PartRecord[];
  characters: Array<{
    character_id: string;
    name: string;
    appearance: string;
    clothing: string;
    visual_identity_notes: string;
  }>;
  character_ids: string[];
  dialogue_character_ids: string[];
  character_identity_lock: string;
  locations: LocationRecord[];
  important_objects: ImportantObject[];
  world_rules: WorldRule[];
  visual_continuity: VisualContinuityEntry[];
  visual_style_direction: string;
}

export interface ShotProductionContext {
  provenance: CanonProvenance | null;
  scene: SceneRecord;
  characters: Array<{
    character_id: string;
    name: string;
    appearance: string;
    clothing: string;
    visual_identity_notes: string;
  }>;
  character_ids: string[];
  dialogue_character_ids: string[];
  character_identity_lock: string;
  locations: LocationRecord[];
  important_objects: ImportantObject[];
  visual_continuity: VisualContinuityEntry[];  previous_shot_continuity: string;
  visual_style_direction: string;
  continuity_context: {
    scene: Pick<SceneRecord, 'scene_id' | 'scene_number' | 'location' | 'interior_or_exterior' | 'day_or_night' | 'action' | 'scene_description'>;
    timeline_events: TimelineEvent[];
    timeline_memory: TimelineMemoryEntry[];
    character_states: CharacterRecord[];
    environments: EnvironmentSetDressing[];
    props: PropContinuityItem[];
    prop_changes: PropStateChange[];
    action_beats: AtomicActionBeat[];
    frame_states: FrameVisualState[];
    previous_approved_shot: ShotRecord | null;
    next_approved_shot: ShotRecord | null;
  };
}

function buildWritingPreferencesFromApprovedBlueprint(
  mainStoryInfo: BlueprintMainStoryInfo,
  plotArchitecture: BlueprintPlotArchitecture,
  config?: NovelProject['my_own_story_config']
): WritingPreferences {
  return {
    story_source: config?.foundation.story_source ?? '',
    genres: [...(mainStoryInfo.genre ?? [])],
    story_tone: mainStoryInfo.tone ?? '',
    plot_structure: mainStoryInfo.plot_structure ?? '',
    conflicts: plotArchitecture.central_conflict ? [plotArchitecture.central_conflict] : [],
    themes: [...(mainStoryInfo.theme ?? [])],
    writing_style: mainStoryInfo.writing_style ?? '',
    narrative_perspective:
      mainStoryInfo.narrative_perspective || mainStoryInfo.point_of_view || '',
    novel_length: config?.writing_structure.novel_length ?? '',
    timeline_era: mainStoryInfo.story_setting ?? '',
    chronology_notes: mainStoryInfo.chronology_notes ?? '',
    ending_style: mainStoryInfo.ending_style_preference ?? '',
    audience_rating: config?.story_control.audience_rating ?? '',
    custom_content_boundaries: config?.story_control.custom_content_boundaries ?? '',
    continuity_rules: [...(mainStoryInfo.continuity_rules ?? [])],
    special_instructions: mainStoryInfo.special_instructions ?? '',
  };
}

/**
 * Resolves the single authoritative Approved Canon Context strictly from the immutable
 * `versions[]` entry referenced by `approved_version_id` + verified `approved_content_hash`.
 *
 * FAIL-CLOSED:
 * - Throws if Story Blueprint is absent.
 * - Throws if `migration_review_required === true`.
 * - Throws if 5-field pointer integrity validation fails or no approved version exists.
 * - NEVER reads unapproved working draft edits on `project.story_blueprint`.
 */
export function resolveApprovedCanonContext(project: NovelProject): ApprovedCanonContext {
  const bp = project.story_blueprint;
  if (!bp) {
    throw new Error(
      'Story Blueprint has not been created yet. Complete and approve Step 1.6 Story Blueprint first.'
    );
  }
  if (bp.migration_review_required) {
    throw new Error(
      'Migrated Story Blueprint requires user review and explicit approval before AI generation.'
    );
  }

  const integrity = validateBlueprintPointerIntegrity(bp);
  if (!integrity.ok || !integrity.hasApprovedCanon || !integrity.resolvedVersion) {
    throw new Error(
      integrity.reason ||
        'Story Blueprint must be explicitly approved before accessing Approved Canon Context.'
    );
  }

  const canon = integrity.resolvedVersion;
  const recordedAt = bp.approved_at || canon.created_at || new Date().toISOString();

  return {
    blueprint_id: bp.blueprint_id,
    approved_version: structuredClone(canon),
    provenance: {
      blueprint_version_number: canon.version_number,
      blueprint_version_id: canon.version_id,
      blueprint_content_hash: canon.content_hash,
      recorded_at: recordedAt,
    },
    memory_version: project.story_memory.memory_version ?? 0,
    approved_at: bp.approved_at ?? null,
    main_story_info: structuredClone(canon.main_story_info),
    story_structure: structuredClone(canon.story_structure),
    character_architecture: structuredClone(canon.character_architecture ?? []),
    world_building: structuredClone(canon.world_building),
    plot_architecture: structuredClone(canon.plot_architecture),
    ending_architecture: structuredClone(canon.ending_architecture),
    chapter_outlines: structuredClone(canon.chapter_outlines ?? []),
    writing_preferences: buildWritingPreferencesFromApprovedBlueprint(
      canon.main_story_info,
      canon.plot_architecture,
      project.my_own_story_config
    ),
    dynamic_memory: {
      character_states: structuredClone(project.story_memory.character_states ?? []),
      character_memory: structuredClone(project.story_memory.character_memory ?? []),
      timeline: structuredClone(project.story_memory.timeline ?? []),
      timeline_memory: structuredClone(project.story_memory.timeline_memory ?? []),
      location_memory: structuredClone(project.story_memory.location_memory ?? []),
      object_memory: structuredClone(project.story_memory.object_memory ?? []),
      active_plot_threads: structuredClone(project.story_memory.active_plot_threads ?? []),
      resolved_plot_threads: structuredClone(project.story_memory.resolved_plot_threads ?? []),
      visual_continuity: structuredClone(project.story_memory.visual_continuity ?? []),
      permanent_facts: structuredClone(project.story_memory.permanent_facts ?? []),
      approved_chapter_summaries: structuredClone(
        project.story_memory.approved_chapter_summaries ?? []
      ),
      approved_part_summaries: structuredClone(project.story_memory.approved_part_summaries ?? []),
    },
  };
}

/**
 * Non-throwing check for read-only UI/preview helpers.
 */
export function tryResolveApprovedCanonContext(
  project: NovelProject
): ApprovedCanonContext | null {
  try {
    return resolveApprovedCanonContext(project);
  } catch {
    return null;
  }
}

/**
 * Builds the Chapter Writer Context strictly from Verified Approved Canon + Dynamic Story Memory.
 */
export function resolveChapterWriterContext(
  project: NovelProject,
  chapterId: string,
  options: { maxCharacters?: number; maxLocations?: number } = {}
): ChapterWriterContext {
  const canon = resolveApprovedCanonContext(project);