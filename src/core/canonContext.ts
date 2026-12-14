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
  CharacterVisualState,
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
  voice_identity_lock: string;
  locations: LocationRecord[];
  important_objects: ImportantObject[];
  visual_continuity: VisualContinuityEntry[];
  previous_shot_continuity: string;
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
    narrative_perspective: mainStoryInfo.narrative_perspective || mainStoryInfo.point_of_view || '',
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
  const outline = canon.chapter_outlines.find((c) => c.chapter_id === chapterId);
  if (!outline) {
    throw new Error(
      `Chapter "${chapterId}" was not found in Approved Blueprint ${canon.provenance.blueprint_version_id}.`
    );
  }

  const chapterNum = outline.chapter_number;
  const prevApprovedChapter = project.chapters
    .filter((c) => c.chapter_number < chapterNum && c.approval_status === 'approved')
    .sort((a, b) => b.chapter_number - a.chapter_number)[0];
  const prevSummaryEntry = canon.dynamic_memory.approved_chapter_summaries
    .filter((s) => s.chapter_number < chapterNum)
    .sort((a, b) => b.chapter_number - a.chapter_number)[0];

  const charFilterNames = new Set(
    (outline.characters_involved ?? []).map((n) => n.trim().toLowerCase()).filter(Boolean)
  );
  const charMemoryMap = new Map(
    canon.dynamic_memory.character_memory.map((cm) => [cm.character_id, cm])
  );
  const dynamicCharStateMap = new Map(
    canon.dynamic_memory.character_states.map((cs) => [cs.character_id, cs])
  );

  const maxChars = options.maxCharacters ?? 8;
  const relevantCharacters = canon.character_architecture
    .filter(
      (c) =>
        charFilterNames.size === 0 ||
        charFilterNames.has(c.name.trim().toLowerCase()) ||
        charFilterNames.has(c.character_id.trim().toLowerCase())
    )
    .slice(0, maxChars)
    .map((c) => {
      const dynState = dynamicCharStateMap.get(c.character_id);
      const mem = charMemoryMap.get(c.character_id);
      return {
        character_id: c.character_id,
        name: c.name,
        role: c.role,
        appearance: c.appearance || dynState?.identity.appearance || '',
        clothing: dynState?.current_state.clothing || c.clothing || '',
        speech_pattern: c.speech_pattern || dynState?.identity.speech_pattern || '',
        visual_identity_notes: c.visual_identity_notes || '',
        status: mem?.status ?? c.status ?? 'alive',
        current_location: mem?.current_location || dynState?.current_state.location_name || '',
        emotional_state:
          mem?.emotional_state || dynState?.current_state.emotional_condition || '',
        physical_state:
          mem?.physical_state || dynState?.current_state.physical_condition || 'ပုံမှန်ကျန်းမာ',
        known_secrets_facts: (mem?.known_secrets_facts ?? dynState?.current_state.knowledge ?? []).slice(
          -6
        ),
        possessions: (mem?.possessions ?? dynState?.current_state.possessions ?? []).slice(0, 6),
      };
    });

  const locNames = new Set(
    (outline.locations_used ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean)
  );
  const maxLocs = options.maxLocations ?? 5;
  const relevantLocations = (canon.world_building.locations ?? [])
    .filter(
      (l) =>
        locNames.size === 0 ||
        locNames.has(l.name.trim().toLowerCase()) ||
        locNames.has(l.location_id.trim().toLowerCase())
    )
    .slice(0, maxLocs)
    .map((l) => ({
      location_id: l.location_id,
      name: l.name,
      atmosphere: l.atmosphere,
      visual_details: l.visual_details,
      story_significance: l.story_significance,
    }));

  return {
    provenance: canon.provenance,
    blueprint_summary: {
      title: canon.main_story_info.title || project.project.title,
      genre: canon.main_story_info.genre,
      tone: canon.main_story_info.tone,
      point_of_view: canon.main_story_info.point_of_view,
      writing_style: canon.main_story_info.writing_style,
      central_conflict: canon.plot_architecture.central_conflict,
      planned_ending: canon.ending_architecture.planned_ending,
      blueprint_version: canon.provenance.blueprint_version_number,
      blueprint_version_id: canon.provenance.blueprint_version_id,
      blueprint_content_hash: canon.provenance.blueprint_content_hash,
    },
    target_outline: outline,
    previous_chapter_summary:
      prevApprovedChapter?.chapter_summary || prevSummaryEntry?.summary || null,
    previous_chapter_ending:
      prevApprovedChapter?.chapter_ending || prevSummaryEntry?.chapter_ending || null,
    relevant_characters: relevantCharacters,
    relevant_locations: relevantLocations,
    relevant_world_rules: (canon.world_building.rules_and_constraints ?? [])
      .slice(0, 6)
      .map((r) => ({
        rule_id: r.rule_id,
        title: r.title,
        description: r.description,
      })),
    relevant_objects: structuredClone(canon.world_building.important_objects ?? []),
    active_plot_threads: canon.dynamic_memory.active_plot_threads.slice(0, 6).map((t) => ({
      thread_id: t.thread_id,
      title: t.title,
      description: t.description.slice(0, 260),
    })),
    permanent_facts: canon.dynamic_memory.permanent_facts.slice(-15).map((f) => f.fact),
    writing_preferences: canon.writing_preferences,
  };
}

/**
 * Resolves Screenplay & Scene Breakdown context.
 * When `project.story_blueprint` exists, strictly enforces and sources canon from
 * `resolveApprovedCanonContext(project)` (so unapproved draft edits never leak into Process 02).
 * Only standalone imported manuscripts without a Story Blueprint fall back to project characters/world.
 */
export function resolveScreenplaySceneContext(
  project: NovelProject,
  chapterId: string
): ScreenplaySceneContext {
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) {
    throw new Error(`Chapter ${chapterId} not found.`);
  }
  if (chapter.approval_status !== 'approved' && chapter.chapter_lifecycle_status !== 'APPROVED') {
    throw new Error('Only explicitly approved chapters can be converted to screenplay scenes.');
  }

  const approvedParts = chapter.parts
    .filter((p) => p.approval_status === 'approved' || p.novel_text.trim().length > 0)
    .sort((a, b) => a.part_number - b.part_number);

  const canon = project.story_blueprint ? resolveApprovedCanonContext(project) : null;
  const previousApprovedChapter = project.story_memory.approved_chapter_summaries
    .filter((summary) => summary.chapter_number < chapter.chapter_number)
    .sort((a, b) => b.chapter_number - a.chapter_number)[0] ?? null;
  const directVideoContext =
    project.production_mode === 'direct_video'
      ? (() => {
          if (!canon) {
            throw new Error('Direct Video Scene Breakdown requires an explicitly approved Story Blueprint.');
          }
          const chapterOutline = canon.chapter_outlines.find(
            (item) => item.chapter_id === chapterId
          );
          if (!chapterOutline) {
            throw new Error(
              `Chapter "${chapterId}" was not found in the approved Story Blueprint.`
            );
          }
          return {
            source_mode: 'direct_video' as const,
            provenance: canon.provenance,
            chapter_outline: structuredClone(chapterOutline),
            previous_approved_chapter: previousApprovedChapter
              ? {
                  chapter_number: previousApprovedChapter.chapter_number,
                  title: previousApprovedChapter.title,
                  summary: previousApprovedChapter.summary,
                  chapter_ending: previousApprovedChapter.chapter_ending,
                }
              : null,
            main_story_info: structuredClone(canon.main_story_info),
            story_structure: structuredClone(canon.story_structure),
            characters: structuredClone(canon.character_architecture),
            world_building: structuredClone(canon.world_building),
            plot_architecture: structuredClone(canon.plot_architecture),
            ending_architecture: structuredClone(canon.ending_architecture),
          };
        })()
      : undefined;
  const characters = canon
    ? canon.character_architecture.map((c) => {
        return {
          character_id: c.character_id,
          name: c.name,
          // Approved Blueprint appearance is authoritative. Mutable legacy character data
          // must never fill a missing canonical visual attribute.
          appearance: c.appearance || '',
          clothing: c.clothing || '',
          visual_identity_notes: c.visual_identity_notes || '',
        };
      })
    : project.characters.map((c) => ({
        character_id: c.character_id,
        name: c.character_name,
        appearance: c.identity.appearance || '',
        clothing: c.current_state.clothing || '',
        visual_identity_notes: [c.identity.appearance, c.current_state.clothing]
          .filter(Boolean)
          .join(' · '),
      }));

  return {
    provenance: canon?.provenance ?? null,
    direct_video_context: directVideoContext,
    chapter_id: chapter.chapter_id,
    chapter_number: chapter.chapter_number,
    chapter_title: chapter.title,
    approved_parts: approvedParts,
    characters,
    character_ids: characters.map((character) => character.character_id),
    dialogue_character_ids: [],
    character_identity_lock: buildCanonicalCharacterIdentityLock(
      getCanonicalSceneCharacters(project, canon)
    ),
    locations: canon
      ? structuredClone(canon.world_building.locations ?? [])
      : structuredClone(project.world.locations ?? []),
    important_objects: canon
      ? structuredClone(canon.world_building.important_objects ?? [])
      : structuredClone(project.world.important_objects ?? []),
    world_rules: canon
      ? structuredClone(canon.world_building.rules_and_constraints ?? [])
      : structuredClone(project.world.rules ?? []),
    visual_continuity: structuredClone(project.story_memory.visual_continuity ?? []),
    visual_style_direction: buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
  };
}

/**
 * Resolves Shot Production & Prompt context strictly from Verified Approved Canon + Visual Continuity.
 */
function normalizeCharacterIdentityKey(value: string): string {
  return value.trim().toLocaleLowerCase();
}

type BlueprintCharacterArchitectureEntryWithVoiceProfile = BlueprintCharacterArchitectureEntry & {
  voice_profile?: CharacterRecord['identity']['voice_profile'];
};

interface CanonicalSceneCharacter {
  character_id: string;
  name: string;
  age: string;
  appearance: string;
  clothing: string;
  speech_pattern: string;
  voice_profile?: CharacterRecord['identity']['voice_profile'];
  visual_identity_notes: string;
}

function getCanonicalSceneCharacters(
  project: NovelProject,
  canon: ApprovedCanonContext | null
): CanonicalSceneCharacter[] {
  if (canon) {
    const dynamicById = new Map(
      canon.dynamic_memory.character_states.map((entry) => [entry.character_id, entry])
    );
    return canon.character_architecture.map((entry) => {
      const dynamic = dynamicById.get(entry.character_id);
      const legacy = project.characters.find((character) => character.character_id === entry.character_id);
      return {
        character_id: entry.character_id,
        name: entry.name,
        age: entry.age || '',
        // Never substitute mutable legacy identity data for an omitted approved attribute.
        appearance: entry.appearance || '',
        // Dynamic wardrobe changes are not visual identity canon; the approved
        // Blueprint wardrobe is the stable baseline for every Scene and Shot.
        clothing: entry.clothing || '',
        speech_pattern:
          entry.speech_pattern || dynamic?.identity.speech_pattern || legacy?.identity.speech_pattern || '',
        // Approved voice is immutable production canon; never hydrate it from mutable memory or legacy data.
        voice_profile: (entry as BlueprintCharacterArchitectureEntryWithVoiceProfile).voice_profile
          ? structuredClone((entry as BlueprintCharacterArchitectureEntryWithVoiceProfile).voice_profile)
          : undefined,
        visual_identity_notes: entry.visual_identity_notes || '',
      };
    });
  }
  return project.characters.map((entry) => ({
    character_id: entry.character_id,
    name: entry.character_name,
    age: entry.identity.age || '',
    appearance: entry.identity.appearance || '',
    clothing: entry.current_state.clothing || '',
    speech_pattern: entry.identity.speech_pattern || '',
    voice_profile: entry.identity.voice_profile,
    visual_identity_notes: entry.identity.appearance || '',
  }));
}

function resolveCanonicalCharacterId(
  label: string,
  candidates: CanonicalSceneCharacter[],
  context: string
): string {
  const key = normalizeCharacterIdentityKey(label);
  if (!key) throw new Error(`Character identity is missing in ${context}.`);
  const matches = candidates.filter(
    (entry) =>
      normalizeCharacterIdentityKey(entry.character_id) === key ||
      normalizeCharacterIdentityKey(entry.name) === key
  );
  const ids = [...new Set(matches.map((entry) => entry.character_id))];
  if (ids.length !== 1) {
    throw new Error(
      ids.length === 0
        ? `Unknown character "${label}" in ${context}; match an approved canonical character ID/name.`
        : `Ambiguous character "${label}" in ${context}; use its canonical character_id.`
    );
  }
  return ids[0];
}

function resolveSceneCharacterIdentity(
  scene: SceneRecord,
  candidates: CanonicalSceneCharacter[]
): { character_ids: string[]; dialogue_character_ids: string[]; characters: CanonicalSceneCharacter[] } {
  const candidateById = new Map(candidates.map((entry) => [entry.character_id, entry]));
  const sceneIds = scene.character_ids?.length
    ? [...scene.character_ids]
    : [
        ...new Set([
          ...scene.characters.map((name) =>
            resolveCanonicalCharacterId(name, candidates, `scene ${scene.scene_id}`)
          ),
          ...(scene.dialogue ?? []).map((line) =>
            resolveCanonicalCharacterId(line.character, candidates, `dialogue in scene ${scene.scene_id}`)
          ),
        ]),
      ];
  if (new Set(sceneIds).size !== sceneIds.length) {
    throw new Error(`Scene ${scene.scene_id} contains duplicate canonical character IDs.`);
  }
  for (const id of sceneIds) {
    if (!candidateById.has(id)) {
      throw new Error(`Scene ${scene.scene_id} references unknown canonical character_id "${id}".`);
    }
  }
  for (const name of scene.characters) {
    const resolvedId = resolveCanonicalCharacterId(name, candidates, `scene ${scene.scene_id}`);
    if (!sceneIds.includes(resolvedId)) {
      throw new Error(
        `Scene ${scene.scene_id} character "${name}" does not match its canonical character_ids.`
      );
    }
  }

  const dialogueIds = (scene.dialogue ?? []).map((line) => {
    const resolvedLabelId = resolveCanonicalCharacterId(
      line.character,
      candidates,
      `dialogue in scene ${scene.scene_id}`
    );
    const id = line.character_id || resolvedLabelId;
    if (line.character_id && line.character_id !== resolvedLabelId) {
      throw new Error(
        `Dialogue speaker "${line.character}" conflicts with canonical character_id "${line.character_id}" in scene ${scene.scene_id}.`
      );
    }
    if (!candidateById.has(id)) {
      throw new Error(`Scene ${scene.scene_id} dialogue references unknown character_id "${id}".`);
    }
    if (!sceneIds.includes(id)) {
      throw new Error(
        `Dialogue speaker "${line.character}" is missing from scene ${scene.scene_id} canonical character_ids.`
      );
    }
    return id;
  });
  return {
    character_ids: sceneIds,
    dialogue_character_ids: [...new Set(dialogueIds)],
    characters: sceneIds.map((id) => candidateById.get(id)!),
  };
}

/** Resolve scene cast and dialogue speakers by exact canonical ID/name only; never guess by substring or list position. */
export function stampSceneCanonicalCharacterIds(
  project: NovelProject,
  scene: SceneRecord
): SceneRecord {
  const canon = project.story_blueprint ? resolveApprovedCanonContext(project) : null;
  const candidates = getCanonicalSceneCharacters(project, canon);
  const resolved = resolveSceneCharacterIdentity(scene, candidates);
  const characterById = new Map(candidates.map((entry) => [entry.character_id, entry]));
  return {
    ...scene,
    character_ids: resolved.character_ids,
    dialogue: (scene.dialogue ?? []).map((line) => ({
      ...line,
      character_id: line.character_id || resolveCanonicalCharacterId(
        line.character,
        candidates,
        `dialogue in scene ${scene.scene_id}`
      ),
      character: characterById.get(
        line.character_id || resolveCanonicalCharacterId(
          line.character,
          candidates,
          `dialogue in scene ${scene.scene_id}`
        )
      )?.name || line.character,
    })),
  };
}

function buildVoiceIdentityLock(characters: CanonicalSceneCharacter[]): string {
  if (characters.length === 0) return '';
  const entries = characters.map((character) => {
    const profile = character.voice_profile;
    if (!profile) {
      throw new Error(
        'Missing approved Blueprint voice profile for dialogue character_id "' + character.character_id + '"; production voice identity cannot be inferred.'
      );
    }
    return [
      'character_id=' + character.character_id + '; name=' + character.name,
      'pitch=' + profile.pitch,
      'timbre=' + profile.timbre,
      'resonance=' + profile.resonance,
      'speaking_pace=' + profile.speaking_pace,
      'accent_and_dialect=' + profile.accent_and_dialect,
      'articulation=' + profile.articulation,
      'emotional_baseline=' + profile.emotional_baseline,
      'vocal_signature=' + profile.vocal_signature,
      ...profile.consistency_constraints.map((rule) => 'constraint=' + rule),
    ].join(' | ');
  });
  return '[APPROVED VOICE IDENTITY LOCK]\n' +
    entries.map((entry) => '- ' + entry).join('\n') +
    '\nEach voice belongs exclusively to its exact character_id. Preserve pitch, timbre, resonance, pace, accent, articulation, emotional baseline, and vocal signature across every Shot. Never swap, blend, imitate, or transfer voices between characters.\n[/APPROVED VOICE IDENTITY LOCK]';
}

function buildCanonicalCharacterIdentityLock(
  characters: CanonicalSceneCharacter[]
): string {
  if (characters.length === 0) return '';
  const entries = characters.map((character) => {
    const voice = character.voice_profile
      ? [
          `pitch=${character.voice_profile.pitch}`,
          `timbre=${character.voice_profile.timbre}`,
          `resonance=${character.voice_profile.resonance}`,
          `pace=${character.voice_profile.speaking_pace}`,
          `accent=${character.voice_profile.accent_and_dialect}`,
          `articulation=${character.voice_profile.articulation}`,
          `signature=${character.voice_profile.vocal_signature}`,
          ...character.voice_profile.consistency_constraints,
        ].filter(Boolean).join('; ')
      : 'Not specified in approved canon; do not infer or substitute another voice';
    return [
      `character_id=${character.character_id}; name=${character.name}`,
      `APPROVED AGE: ${character.age || 'Not specified in approved canon; do not infer'}`,
      `IMMUTABLE APPEARANCE (face, body, hair, identifying features): ${character.appearance || 'Not specified in approved canon; do not invent or alter'}`,
      `VISUAL IDENTITY NOTES: ${character.visual_identity_notes || 'No additional notes'}`,
      `VOICE IDENTITY: ${voice || 'Not specified in approved canon; preserve established voice'}`,
      `CURRENT WARDROBE STATE (mutable only with explicit scene action): ${character.clothing || 'Not specified'}`,
    ].join(' | ');
  });
  return `[CANONICAL CHARACTER IDENTITY LOCK — KEEP IDENTICAL IN START FRAME, MOTION & AUDIO, AND END FRAME]\n${entries.map((entry) => `- ${entry}`).join('\n')}\nBind every visual attribute to its exact character_id. Never transfer, blend, swap, or infer another character's face, age, body, hair, identifying features, or wardrobe. If an approved attribute is unspecified, do not invent it. Change clothing, pose, expression, and location only when the approved scene/action explicitly requires it.`;
}

export function stampShotCharacterIdentityLock(
  shot: ShotRecord,
  context: ShotProductionContext
): ShotRecord {
  const lock = context.character_identity_lock;
  const expectedIds = [...new Set(context.character_ids)];
  if (expectedIds.length !== context.character_ids.length) {
    throw new Error('Shot identity lock context contains duplicate canonical character IDs.');
  }
  if (shot.character_ids?.length) {
    const suppliedIds = [...new Set(shot.character_ids)];
    if (
      suppliedIds.length !== shot.character_ids.length ||
      suppliedIds.length !== expectedIds.length ||
      expectedIds.some((id) => !suppliedIds.includes(id))
    ) {
      throw new Error(
        `Shot ${shot.shot_id || '(unknown)'} character_ids do not match the canonical Scene cast; refusing character attribute bleed.`
      );
    }
  }
  const expectedDialogueIds = [...new Set(context.dialogue_character_ids)];
  if (expectedDialogueIds.length !== context.dialogue_character_ids.length) {
    throw new Error('Voice identity lock context contains duplicate dialogue speaker IDs.');
  }
  if (shot.dialogue_character_ids?.length) {
    const suppliedDialogueIds = [...new Set(shot.dialogue_character_ids)];
    if (
      suppliedDialogueIds.length !== shot.dialogue_character_ids.length ||
      suppliedDialogueIds.length !== expectedDialogueIds.length ||
      expectedDialogueIds.some((id) => !suppliedDialogueIds.includes(id))
    ) {
      throw new Error(
        'Shot ' + (shot.shot_id || '(unknown)') + ' dialogue_character_ids do not match the canonical dialogue speakers; refusing multi-character voice mismatch.'
      );
    }
  }

  const voiceLock = context.voice_identity_lock;
  const voiceMarker = '[APPROVED VOICE IDENTITY LOCK]';
  const validateExistingVoiceLock = (source: string, label: string) => {
    const startIndex = source.indexOf(voiceMarker);
    if (startIndex < 0) return;
    const endMarker = '[/APPROVED VOICE IDENTITY LOCK]';
    const endIndex = source.indexOf(endMarker, startIndex);
    if (endIndex < 0 || source.slice(startIndex, endIndex + endMarker.length) !== voiceLock) {
      throw new Error(label + ' contains voice identity drift against the immutable Approved Blueprint.');
    }
  };
  if (voiceLock) {
    validateExistingVoiceLock(shot.voice_direction || '', 'Shot ' + (shot.shot_id || '(unknown)'));
    const previous = context.continuity_context.previous_approved_shot;
    if (previous?.voice_direction?.includes(voiceMarker)) {
      const previousIds = previous.dialogue_character_ids ?? [];
      const sharedIds = expectedDialogueIds.filter((id) => previousIds.includes(id));
      for (const id of sharedIds) {
        const expectedEntry = voiceLock.split('\n').find((line) => line.includes('character_id=' + id + ';'));
        const previousEntry = previous.voice_direction.split('\n').find((line) => line.includes('character_id=' + id + ';'));
        if (expectedEntry && previousEntry !== expectedEntry) {
          throw new Error('Shot ' + (shot.shot_id || '(unknown)') + ' voice identity drift detected for character_id "' + id + '" across adjacent Shots.');
        }
      }
    }
  }

  const appendLock = (prompt: string) => {
    if (!lock) return prompt;
    const marker = '[CANONICAL CHARACTER IDENTITY LOCK';
    const existingLockIndex = prompt.indexOf(marker);
    const cleanPrompt = existingLockIndex >= 0 ? prompt.slice(0, existingLockIndex).trimEnd() : prompt.trimEnd();
    return cleanPrompt + '\n\n' + lock;
  };
  const appendVoiceLock = (source: string) => {
    if (!voiceLock) return source;
    const startIndex = source.indexOf(voiceMarker);
    const endMarker = '[/APPROVED VOICE IDENTITY LOCK]';
    const endIndex = startIndex >= 0 ? source.indexOf(endMarker, startIndex) : -1;
    const clean = startIndex >= 0 && endIndex >= 0
      ? (source.slice(0, startIndex).trimEnd() + source.slice(endIndex + endMarker.length).trimStart()).trim()
      : source.trim();
    return clean + (clean ? '\n\n' : '') + voiceLock;
  };
  return {
    ...shot,
    character_ids: [...context.character_ids],
    dialogue_character_ids: [...context.dialogue_character_ids],
    character_identity_lock: lock,
    voice_direction: appendVoiceLock(shot.voice_direction || ''),
    first_frame_prompt: appendVoiceLock(appendLock(shot.first_frame_prompt)),
    motion_prompt: appendVoiceLock(appendLock(shot.motion_prompt)),
    last_frame_prompt: appendVoiceLock(appendLock(shot.last_frame_prompt)),
  };
}

function compareSceneChronology(
  a: SceneRecord,
  b: SceneRecord,
  chapterOrder: Map<string, number>
): number {
  const chapterA = chapterOrder.get(a.source_chapter_id) ?? Number.MAX_SAFE_INTEGER;
  const chapterB = chapterOrder.get(b.source_chapter_id) ?? Number.MAX_SAFE_INTEGER;
  if (chapterA !== chapterB) return chapterA - chapterB;
  if (a.scene_number !== b.scene_number) return a.scene_number - b.scene_number;
  const createdA = a.created_at || '';
  const createdB = b.created_at || '';
  if (createdA !== createdB) return createdA.localeCompare(createdB);
  return a.scene_id.localeCompare(b.scene_id);
}

function compareShotPosition(
  a: { shot: ShotRecord; scene: SceneRecord },
  b: { shot: ShotRecord; scene: SceneRecord },
  chapterOrder: Map<string, number>
): number {
  const sceneOrder = compareSceneChronology(a.scene, b.scene, chapterOrder);
  return sceneOrder !== 0 ? sceneOrder : a.shot.shot_number - b.shot.shot_number;
}

function resolveApprovedShotNeighborsChronologically(
  project: NovelProject,
  targetScene: SceneRecord,
  targetShotId?: string
): {
  previous: { shot: ShotRecord; scene: SceneRecord } | null;
  next: { shot: ShotRecord; scene: SceneRecord } | null;
  previousShotIds: Set<string>;
} {
  const chapterOrder = new Map<string, number>(
    [...project.chapters]
      .sort((a, b) => a.chapter_number - b.chapter_number)
      .map((chapter, index): [string, number] => [chapter.chapter_id, index])
  );
  const scenesById = new Map(project.scenes.map((item) => [item.scene_id, item]));
  scenesById.set(targetScene.scene_id, targetScene);
  const targetShot = targetShotId
    ? project.shots.find((shot) => shot.shot_id === targetShotId)
    : undefined;
  const target = {
    shot: targetShot ?? ({ shot_number: Number.MAX_SAFE_INTEGER } as ShotRecord),
    scene: targetScene,
  };
  const approved = project.shots
    .filter(
      (shot) =>
        (shot.approval_status === 'approved' || !shot.approval_status) &&
        shot.shot_id !== targetShotId
    )
    .map((shot) => ({ shot, scene: scenesById.get(shot.scene_id) }))
    .filter(
      (entry): entry is { shot: ShotRecord; scene: SceneRecord } =>
        entry.scene !== undefined
    )
    .sort((a, b) => compareShotPosition(a, b, chapterOrder));
  const previousEntries = approved.filter(
    (entry) => compareShotPosition(entry, target, chapterOrder) < 0
  );
  const nextEntries = approved.filter(
    (entry) => compareShotPosition(entry, target, chapterOrder) > 0
  );
  return {
    previous: previousEntries[previousEntries.length - 1] ?? null,
    next: nextEntries[0] ?? null,
    previousShotIds: new Set(previousEntries.map((entry) => entry.shot.shot_id)),
  };
}

function buildShotContinuityContext(
  project: NovelProject,
  scene: SceneRecord,
  characterIds: string[],
  targetShotId?: string
): ShotProductionContext['continuity_context'] {
  const neighbors = resolveApprovedShotNeighborsChronologically(project, scene, targetShotId);
  const chapterNumber = project.chapters.find(
    (chapter) => chapter.chapter_id === scene.source_chapter_id
  )?.chapter_number;
  const chapterOrder = new Map(
    project.chapters.map((chapter) => [chapter.chapter_id, chapter.chapter_number])
  );
  const isFromEarlierChapter = (chapterId: string | null | undefined) => {
    if (!chapterId || chapterNumber === undefined) return true;
    const order = chapterOrder.get(chapterId);
    return order === undefined || order < chapterNumber;
  };
  const timelineEvents = (project.story_memory.timeline ?? []).filter(
    (event) => event.event_status === 'confirmed' && isFromEarlierChapter(event.chapter_id)
  );
  const timelineMemory = (project.story_memory.timeline_memory ?? []).filter(
    (event) => event.chapter_number === null || chapterNumber === undefined ||
      event.chapter_number < chapterNumber
  );
  const characterStates = (project.story_memory.character_states ?? []).filter(
    (character) => characterIds.includes(character.character_id)
  );
  const intelligence = project.cinematic_intelligence;
  const environments = (intelligence?.environments ?? []).filter(
    (environment) =>
      environment.scene_id === scene.scene_id ||
      environment.name.trim().toLowerCase() === scene.location.trim().toLowerCase()
  );
  const environmentIds = new Set(environments.map((environment) => environment.environment_id));
  const props = (intelligence?.props ?? []).filter(
    (prop) =>
      environmentIds.has(prop.environment_id) ||
      characterIds.includes(prop.owner_character_id ?? '') ||
      Boolean(prop.must_remain_present)
  );
  const propIds = new Set(props.map((prop) => prop.prop_id));
  const priorShotIds = neighbors.previousShotIds;
  const relevantShotIds = new Set([
    ...priorShotIds,
    ...(neighbors.previous ? [neighbors.previous.shot.shot_id] : []),
    ...(neighbors.next ? [neighbors.next.shot.shot_id] : []),
    ...(targetShotId ? [targetShotId] : []),
  ]);
  const propChanges = (intelligence?.prop_changes ?? []).filter(
    (change) =>
      propIds.has(change.prop_id) &&
      Boolean(change.shot_id && priorShotIds.has(change.shot_id))
  );
  const actionBeats = (intelligence?.action_beats ?? []).filter(
    (beat) =>
      beat.scene_id === scene.scene_id ||
      Boolean(beat.shot_id && relevantShotIds.has(beat.shot_id))
  );
  const frameStates = (intelligence?.frame_states ?? []).filter(
    (frame) => relevantShotIds.has(frame.shot_id)
  );
  return {
    scene: {
      scene_id: scene.scene_id,
      scene_number: scene.scene_number,
      location: scene.location,
      interior_or_exterior: scene.interior_or_exterior,
      day_or_night: scene.day_or_night,
      action: scene.action,
      scene_description: scene.scene_description,
    },
    timeline_events: timelineEvents,
    timeline_memory: timelineMemory,
    character_states: characterStates,
    environments,
    props,
    prop_changes: propChanges,
    action_beats: actionBeats,
    frame_states: frameStates,
    previous_approved_shot: neighbors.previous?.shot ?? null,
    next_approved_shot: neighbors.next?.shot ?? null,
  };
}

function normalizeCharacterStateEvidence(value: string): string {
  return value.trim().toLowerCase().replace(/\\s+/g, ' ');
}

function characterStateMarkers(value: string, kind: 'physical' | 'clothing' | 'emotion'): Set<string> {
  const text = normalizeCharacterStateEvidence(value);
  const markers = new Set<string>();
  const patterns: Record<typeof kind, Array<[string, RegExp]>> = {
    physical: [
      ['injury', /injur|wound|bleed|blood|bruise|bruis|cut |lacerat|swollen|bandage|ဒဏ်ရာ|သွေး|ဖူးရောင်|ပတ်တီး/i],
      ['fatigue', /tired|exhaust|fatigue|weary|weak|ပင်ပန်း|နွမ်းနယ်|အားနည်း/i],
    ],
    clothing: [
      ['wet', /wet|soak|damp|rain.?soaked|စိုစွတ်|ရေစို|စိုနေ/i],
      ['damaged', /torn|ripped|damaged|ragged|စုတ်ပြဲ|ပျက်စီး|စုတ်/i],
    ],
    emotion: [
      ['fear', /fear|afraid|terrifi|fright|scared|ကြောက်|ထိတ်လန့်/i],
      ['anger', /angry|anger|furious|rage|ဒေါသ|怒/i],
      ['sadness', /sad|grief|sorrow|mourn|ဝမ်းနည်း|ပူဆွေး/i],
      ['happiness', /happy|joy|delight|smil|ပျော်ရွှင်|ဝမ်းသာ/i],
      ['calm', /calm|peaceful|serene|တည်ငြိမ်|အေးဆေး/i],
      ['distress', /distress|panic|desperate|anxious|စိုးရိမ်|ထိတ်လန့်/i],
    ],
  };
  for (const [name, pattern] of patterns[kind]) if (pattern.test(text)) markers.add(name);
  return markers;
}

function hasExplicitStateTransitionReason(
  previous: CharacterVisualState,
  current: CharacterVisualState,
  previousShot: ShotRecord,
  currentShot: ShotRecord,
  project: NovelProject
): boolean {
  const frame = project.cinematic_intelligence?.frame_states.find(
    (item) => item.shot_id === currentShot.shot_id && item.frame_role === 'start'
  );
  const beats = (project.cinematic_intelligence?.action_beats ?? []).filter(
    (beat) => beat.shot_id === currentShot.shot_id && beat.character_id === current.character_id
  );
  const reason = [
    frame?.justified_transition_note ?? '',
    currentShot.continuity_notes ?? '',
    ...beats.flatMap((beat) => [beat.action_description, beat.starting_state, beat.ending_state]),
  ].join(' ').trim();
  // A reason must be explicit, not merely a generic continuity reminder.
  return reason.length >= 16 &&
    !/^(?:same as before|continue as before|maintain continuity|unchanged)[.! ]*$/i.test(reason);
}

/**
 * Blocks unexplained state resets/changes between the previous approved Shot's end frame
 * and the target Shot's start frame. Missing frame records are left to the frame-quality gate.
 */
export function validateShotCharacterStateContinuity(
  project: NovelProject,
  previousShot: ShotRecord | null,
  targetShot: ShotRecord
): void {
  if (!previousShot) return;
  const frames = project.cinematic_intelligence?.frame_states ?? [];
  const previousEnd = frames.find(
    (frame) => frame.shot_id === previousShot.shot_id && frame.frame_role === 'end'
  );
  const targetStart = frames.find(
    (frame) => frame.shot_id === targetShot.shot_id && frame.frame_role === 'start'
  );
  if (!previousEnd || !targetStart) return;

  const targetIds = new Set(targetShot.character_ids ?? []);
  for (const previousState of previousEnd.character_states) {
    if (targetIds.size && !targetIds.has(previousState.character_id)) continue;
    const currentState = targetStart.character_states.find(
      (state) => state.character_id === previousState.character_id
    );
    if (!currentState) {
      throw new Error(
        `Character state continuity blocked: ${previousState.character_id} is present in the target Shot but has no start-frame state.`
      );
    }

    const changed: string[] = [];
    const comparisons: Array<{
      label: string;
      kind: 'physical' | 'clothing' | 'emotion';
      before: string;
      after: string;
    }> = [
      { label: 'physical condition', kind: 'physical', before: previousState.physical_condition, after: currentState.physical_condition },
      { label: 'clothing condition', kind: 'clothing', before: previousState.clothing, after: currentState.clothing },
      { label: 'emotional state', kind: 'emotion', before: previousState.facial_expression, after: currentState.facial_expression },
    ];
    for (const comparison of comparisons) {
      const before = characterStateMarkers(comparison.before, comparison.kind);
      const after = characterStateMarkers(comparison.after, comparison.kind);
      const reset = [...before].some((marker) => !after.has(marker));
      const unexplainedNewState = [...after].some((marker) => !before.has(marker));
      const changedEmotion = comparison.kind === 'emotion' && before.size > 0 && after.size > 0 &&
        ![...before].some((marker) => after.has(marker));
      if (reset || unexplainedNewState || changedEmotion) changed.push(comparison.label);
    }

    if (changed.length && !hasExplicitStateTransitionReason(
      previousState, currentState, previousShot, targetShot, project
    )) {
      throw new Error(
        `Character state continuity blocked: ${previousState.character_id} has unexplained ${changed.join(', ')} change between ${previousShot.shot_id} and ${targetShot.shot_id}. Preserve the prior state or add a specific, visible action/transition reason to the target Shot.`
      );
    }
  }
}

function buildPreviousShotEndStateHandoff(
  previous: { shot: ShotRecord; scene: SceneRecord } | null,
  project: NovelProject
): string {
  if (!previous) return 'Scene opening — no chronologically earlier shot exists.';
  const { shot, scene } = previous;
  const chapterNumber =
    project.chapters.find((chapter) => chapter.chapter_id === scene.source_chapter_id)
      ?.chapter_number ?? 'unknown';
  const endFrame = project.cinematic_intelligence?.frame_states.find(
    (frame) => frame.shot_id === shot.shot_id && frame.frame_role === 'end'
  );
  const characterStateHandoff = (endFrame?.character_states ?? []).map((state) =>
    `CHARACTER STATE [${state.character_id}]: physical=${state.physical_condition || 'unspecified'}; clothing=${state.clothing || 'unspecified'}; emotional_expression=${state.facial_expression || 'unspecified'}`
  );
  const endState = [
    ...characterStateHandoff,
    shot.last_frame_prompt ? `LAST FRAME: ${shot.last_frame_prompt}` : '',
    shot.character_action ? `FINAL ACTION: ${shot.character_action}` : '',
    shot.character_position ? `FINAL SCREEN POSITION: ${shot.character_position}` : '',
    shot.environment ? `ENVIRONMENT: ${shot.environment}` : '',
    shot.lighting ? `LIGHTING: ${shot.lighting}` : '',
    shot.continuity_notes ? `CONTINUITY NOTES: ${shot.continuity_notes}` : '',
    shot.end_frame_state_id ? `END FRAME STATE ID: ${shot.end_frame_state_id}` : '',
    shot.character_ids?.length ? `CANONICAL CHARACTER IDS: ${shot.character_ids.join(', ')}` : '',
  ].filter(Boolean);
  return [
    `[CHRONOLOGICAL PREVIOUS-SHOT END-STATE — Chapter ${chapterNumber}, Scene ${scene.scene_number}, Shot ${shot.shot_number} / ${shot.shot_id}]`,
    ...endState,
    'NEXT START-FRAME REQUIREMENT: Begin from the exact physical, character, prop, environment, and lighting state established by this Last Frame. Do not reset or contradict it unless the approved scene action explicitly explains the change.',
  ].join('\\n');
}

export function resolveShotProductionContext(
  project: NovelProject,
  scene: SceneRecord,
  targetShotId?: string
): ShotProductionContext {
  const canon = project.story_blueprint ? resolveApprovedCanonContext(project) : null;
  const canonicalCharacters = getCanonicalSceneCharacters(project, canon);
  const resolved = resolveSceneCharacterIdentity(scene, canonicalCharacters);
  const previousShot = resolveApprovedShotNeighborsChronologically(project, scene, targetShotId).previous;
  const targetShot = targetShotId
    ? project.shots.find((shot) => shot.shot_id === targetShotId && shot.scene_id === scene.scene_id)
    : undefined;
  if (targetShot) validateShotCharacterStateContinuity(project, previousShot?.shot ?? null, targetShot);
  const characters = resolved.characters.map((character) => ({
    character_id: character.character_id,
    name: character.name,
    appearance: character.appearance,
    clothing: character.clothing,
    visual_identity_notes: character.visual_identity_notes,
  }));

  return {
    provenance: canon?.provenance ?? null,
    scene: {
      ...scene,
      character_ids: resolved.character_ids,
      dialogue: (scene.dialogue ?? []).map((line) => ({
        ...line,
        character_id: line.character_id || resolveCanonicalCharacterId(
          line.character,
          canonicalCharacters,
          `dialogue in scene ${scene.scene_id}`
        ),
      })),
    },
    characters,
    character_ids: resolved.character_ids,
    dialogue_character_ids: resolved.dialogue_character_ids,
    character_identity_lock: buildCanonicalCharacterIdentityLock(resolved.characters),
    voice_identity_lock: canon
      ? buildVoiceIdentityLock(resolved.characters.filter((character) => resolved.dialogue_character_ids.includes(character.character_id)))
      : '',
    locations: canon
      ? structuredClone(canon.world_building.locations ?? [])
      : structuredClone(project.world.locations ?? []),
    important_objects: canon
      ? structuredClone(canon.world_building.important_objects ?? [])
      : structuredClone(project.world.important_objects ?? []),
    visual_continuity: structuredClone(project.story_memory.visual_continuity ?? []).slice(-10),
    previous_shot_continuity: buildPreviousShotEndStateHandoff(previousShot, project),
    visual_style_direction: buildGlobalVisualDirectionPrompt(project.visualStyleConfig),
    continuity_context: buildShotContinuityContext(
      project,
      scene,
      resolved.character_ids,
      targetShotId
    ),
  };
}

export function stampSceneCanonProvenance(
  scene: SceneRecord,
  provenance: CanonProvenance | null
): SceneRecord {
  if (!provenance) return scene;
  return {
    ...scene,
    source_blueprint_version:
      scene.source_blueprint_version ?? provenance.blueprint_version_number,
    source_blueprint_version_id:
      scene.source_blueprint_version_id ?? provenance.blueprint_version_id,
    source_blueprint_hash: scene.source_blueprint_hash ?? provenance.blueprint_content_hash,
    stale_against_blueprint: scene.stale_against_blueprint ?? false,
    stale_reason: scene.stale_reason ?? null,
  };
}

export function stampShotCanonProvenance(
  shot: ShotRecord,
  provenance: CanonProvenance | null
): ShotRecord {
  if (!provenance) return shot;
  return {
    ...shot,
    source_blueprint_version:
      shot.source_blueprint_version ?? provenance.blueprint_version_number,
    source_blueprint_version_id:
      shot.source_blueprint_version_id ?? provenance.blueprint_version_id,
    source_blueprint_hash: shot.source_blueprint_hash ?? provenance.blueprint_content_hash,
    stale_against_blueprint: shot.stale_against_blueprint ?? false,
    stale_reason: shot.stale_reason ?? null,
  };
}
