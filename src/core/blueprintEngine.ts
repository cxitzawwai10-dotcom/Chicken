import {
  canonicalJsonStringify,
  computeBlueprintContentHash,
  resolveApprovedBlueprintVersion,
  validateBlueprintPointerIntegrity,
} from './blueprintHash';
import { validateBlueprintReferenceIntegrity } from './blueprintReferenceIntegrity';
import { assertBlueprintSchema } from './blueprintSchemaValidation';
import { initializeContinuityMemoryFromBlueprint } from './continuityMemoryEngine';
import { createDefaultProcessExecutionState } from './notificationStages';
import type {
  BlueprintCharacterArchitectureEntry,
  BlueprintEndingArchitecture,
  BlueprintMainStoryInfo,
  BlueprintPlotArchitecture,
  BlueprintSectionKey,
  BlueprintStoryStructure,
  BlueprintVersionRecord,
  BlueprintWorldBuilding,
  ChapterOutlineItem,
  ChapterRecord,
  CharacterRecord,
  NovelProject,
  SceneRecord,
  ShotRecord,
  StoryBlueprintRecord,
} from './types';

function isoNow(): string {
  return new Date().toISOString();
}

function nextUniqueId(project: NovelProject, prefix: string): string {
  const existing = new Set(project.used_ids);
  if (prefix === 'BVER' && project.story_blueprint?.versions) {
    for (const v of project.story_blueprint.versions) {
      if (v.version_id) existing.add(v.version_id);
    }
  }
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

export interface BlueprintPayloadInput {
  main_story_info: BlueprintMainStoryInfo & {
    art_visual_style?: string;
    visual_style?: string;
    art_style?: string;
    animation_style?: string;
  };
  story_structure: BlueprintStoryStructure;
  character_architecture: BlueprintCharacterArchitectureEntry[];
  world_building: BlueprintWorldBuilding;
  plot_architecture: BlueprintPlotArchitecture;
  ending_architecture: BlueprintEndingArchitecture;
  chapter_outlines: ChapterOutlineItem[];
  source_tag?: StoryBlueprintRecord['source_tag'];
}

export { validateBlueprintReferenceIntegrity } from './blueprintReferenceIntegrity';
export type { BlueprintReferenceValidationResult } from './blueprintReferenceIntegrity';

export interface StaleDetectionResult {
  affectedChapterIds: string[];
  affectedSceneIds: string[];
  affectedShotIds: string[];
  chapterReasons: Record<string, string>;
  sceneReasons: Record<string, string>;
  shotReasons: Record<string, string>;
}

function stampVersionHash(
  version: Omit<BlueprintVersionRecord, 'content_hash'> & { content_hash?: string }
): BlueprintVersionRecord {
  return {
    ...version,
    content_hash: computeBlueprintContentHash({
      main_story_info: version.main_story_info,
      story_structure: version.story_structure,
      character_architecture: version.character_architecture,
      world_building: version.world_building,
      plot_architecture: version.plot_architecture,
      ending_architecture: version.ending_architecture,
      chapter_outlines: version.chapter_outlines,
    }),
  };
}

export function buildBlueprintFromProjectFields(
  project: NovelProject,
  overrides?: Partial<BlueprintPayloadInput>
): StoryBlueprintRecord {
  const existing = project.story_blueprint;
  const ts = isoNow();
  const cfg = project.my_own_story_config;

  const title =
    overrides?.main_story_info?.title ||
    project.project.title ||
    project.story_input.title ||
    'Untitled Story';

  const mainInfo: BlueprintMainStoryInfo = overrides?.main_story_info ?? {
    ...(existing?.main_story_info as (BlueprintMainStoryInfo & Record<string, unknown>) | undefined),
    title,
    genre:
      project.project.genre.length > 0
        ? project.project.genre
        : cfg?.foundation.genres.length
        ? cfg.foundation.genres
        : ['Literary Drama'],
    subgenres: cfg?.foundation.genres?.slice(1) ?? [],
    theme:
      project.story_bible.theme.length > 0
        ? project.story_bible.theme
        : project.story_input.theme
        ? project.story_input.theme
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        : ['အမှန်တရားနှင့် ဘဝ'],
    premise: project.story_bible.premise || project.story_input.raw_idea || '',
    story_setting:
      project.world.era_and_geography ||
      project.story_input.setting_and_era ||
      project.story_bible.world_setting ||
      '',
    tone:
      project.story_bible.tone ||
      cfg?.foundation.story_tone ||
      project.story_input.tone_and_pov ||
      'Cinematic Literary',
    writing_style:
      project.story_bible.writing_style ||
      cfg?.writing_structure.writing_style ||
      'မြန်မာဝတ္ထုစာပေဟန်',
    point_of_view:
      project.story_bible.point_of_view ||
      cfg?.writing_structure.narrative_perspective ||
      'Third-person limited',
    tense: 'Past literary tense (Burmese narrative)',
    language: project.story_input.language || 'myanmar',
    target_audience:
      cfg?.story_control.custom_content_boundaries?.trim() ||
      cfg?.story_control.audience_rating?.trim() ||
      project.story_input.target_audience ||
      'General Literary & Cinema',
    plot_structure: project.story_bible.plot_structure || cfg?.foundation.plot_structure || '',
    narrative_perspective:
      cfg?.writing_structure.narrative_perspective || project.story_bible.point_of_view || '',
    chronology_notes:
      project.story_bible.timeline_chronology || cfg?.writing_structure.chronology_notes || '',
    ending_style_preference:
      project.story_bible.ending_style || cfg?.writing_structure.ending_style || '',
    continuity_rules:
      project.story_bible.continuity_rules && project.story_bible.continuity_rules.length > 0
        ? [...project.story_bible.continuity_rules]
        : cfg?.story_control.continuity_rules
        ? [...cfg.story_control.continuity_rules]
        : [],
    special_instructions:
      project.story_bible.custom_instructions || cfg?.story_control.custom_instructions || '',
  };

  const storyStructure: BlueprintStoryStructure = overrides?.story_structure ?? {
    opening_hook: project.story_bible.beginning_arc || 'ဇာတ်လမ်းအဖွင့် မိတ်ဆက်မြင်ကွင်း',
    inciting_incident: project.story_bible.beginning_arc || 'ပဋိပက္ခ စတင်ဖြစ်ပွားခြင်း',
    first_turning_point:
      project.chapter_outline[0]?.key_turning_point || 'အဓိကဇာတ်ကောင် ခရီးစတင်ခြင်း',
    rising_action: project.story_bible.development_arc || 'စိန်ခေါ်မှုများ တိုးမြင့်လာခြင်း',
    midpoint_shift:
      project.story_bible.major_revelations[0] || 'ဇာတ်လမ်းအလယ်ပိုင်း အလှည့်အပြောင်း',
    complications_escalation:
      project.story_bible.development_arc || 'အခက်အခဲနှင့် သံသယများ ပြင်းထန်လာခြင်း',
    crisis:
      project.story_bible.climax_arc || 'အကျပ်အတည်းဆုံး ဆုံးဖြတ်ချက်ချရမည့် အခိုက်အတန့်',
    dark_night_all_is_lost:
      project.story_bible.climax_arc || 'အကျပ်အတည်းဆုံး အခြေအနေသို့ ရောက်ရှိခြင်း',
    climax: project.story_bible.climax_arc || 'အဆုံးအဖြတ် ထိပ်တိုက်ရင်ဆိုင်မှု',
    falling_action: 'နောက်ဆက်တွဲ အကျိုးဆက်များ ဖြေရှင်းခြင်း',
    resolution: project.story_bible.planned_ending || project.story_input.planned_ending || '',
    ending_impact: 'စာဖတ်သူရင်ထဲ ကျန်ရစ်မည့် စိတ်ခံစားမှု',
  };

  const localizedNameByCharacterId = new Map(
    project.characters
      .filter((character) => character.localized_name_my?.trim())
      .map((character) => [character.character_id, character.localized_name_my!.trim()])
  );
  for (const outline of project.chapter_outline) {
    for (const identity of outline.character_identities ?? []) {
      const localizedName = identity.localized_name_my?.trim();
      if (localizedName && localizedNameByCharacterId.has(identity.character_id)) {
        localizedNameByCharacterId.set(identity.character_id, localizedName);
      }
    }
  }
  const charArch: BlueprintCharacterArchitectureEntry[] = overrides?.character_architecture
    ? overrides.character_architecture.map((character) => ({
        ...character,
        localized_name_my:
          character.localized_name_my?.trim() ||
          localizedNameByCharacterId.get(character.character_id),
      }))
    : project.characters.map((c) => ({
      character_id: c.character_id,
      name: c.character_name,
      localized_name_my: localizedNameByCharacterId.get(c.character_id),
      role: c.identity.role,
      age: c.identity.age ?? null,
      appearance: c.identity.appearance || '',
      clothing: c.current_state.clothing || '',
      speech_pattern: c.identity.speech_pattern || 'Natural Burmese literary voice',
      background: c.identity.backstory || '',
      personality: c.identity.personality,
      motivation_goal: c.identity.arc_goal,
      strengths: c.identity.personality || 'Perceptive',
      weaknesses: c.identity.backstory || 'Emotional vulnerability',
      internal_conflict: c.identity.backstory,
      character_arc: c.identity.arc_goal,
      status: 'active',
      relationships: c.current_state.relationships.map((r) => ({
        target_character_id: r.target_character_id,
        target_name: r.target_character_name,
        dynamic: r.relation_type || r.dynamic_notes,
      })),
      visual_identity_notes: [c.identity.appearance, c.current_state.clothing]
        .filter(Boolean)
        .join(' · '),
    }));

  const worldBuilding: BlueprintWorldBuilding = overrides?.world_building ?? {
    setting_and_era:
      project.world.era_and_geography || project.story_input.setting_and_era || '',
    historical_period: project.world.era_and_geography || project.story_input.setting_and_era || '',
    geography: project.world.locations.map((l) => l.name).filter(Boolean).join(', ') || '',
    cultures: project.world.social_context || '',
    political_structures:
      project.story_bible.factions_and_organizations?.join(', ') || '',
    technology_or_magic_rules: project.world.rules
      .map((r) => `${r.title}: ${r.description}`)
      .join(' | '),
    limitations_and_consequences: project.world.rules
      .map((r) => r.description)
      .slice(0, 2)
      .join(' | '),
    locations: structuredClone(project.world.locations),
    rules_and_constraints: structuredClone(project.world.rules),
    atmosphere_and_culture: project.world.social_context || '',
    important_objects: structuredClone(project.world.important_objects),
  };

  const plotArch: BlueprintPlotArchitecture = overrides?.plot_architecture ?? {
    central_conflict:
      project.story_bible.central_conflict || project.story_input.central_conflict || '',
    main_plot: project.story_bible.premise || project.story_input.raw_idea || '',
    subplots: project.story_memory.active_plot_threads.map((t) => ({
      subplot_id: t.thread_id,
      title: t.title,
      description: t.description,
      resolution_target: t.planned_resolution,
    })),
    major_twists: [...project.story_bible.major_revelations],
    foreshadowing_seeds: project.story_bible.major_revelations.map(
      (r) => `Foreshadow: ${r}`
    ),
    mystery_payoffs: [...project.story_bible.major_revelations],
    unresolved_questions: project.story_memory.active_plot_threads.map((t) => t.title),
    planned_resolutions: project.story_memory.active_plot_threads
      .map((t) => t.planned_resolution)
      .filter(Boolean),
  };

  const endingArch: BlueprintEndingArchitecture = overrides?.ending_architecture ?? {
    ending_type:
      project.story_bible.ending_style ||
      cfg?.writing_structure.ending_style ||
      'Meaningful Resolution',
    planned_ending:
      project.story_bible.planned_ending || project.story_input.planned_ending || '',
    climax_payoff: project.story_bible.climax_arc || '',
    final_character_states: charArch.map((c) => ({
      character_id: c.character_id,
      character_name: c.name,
      final_state: c.character_arc || 'Resolved character arc',
    })),
    final_emotional_resonance: mainInfo.tone,
    final_scene_direction:
      project.story_bible.planned_ending || project.story_input.planned_ending || '',
  };

  const targetWordLength =
    project.generation_budget_settings?.target_chapter_length_words ??
    cfg?.writing_structure.chapter_word_count ??
    1500;

  const baseOutlines = overrides?.chapter_outlines ?? project.chapter_outline;
  const enrichedOutlines: ChapterOutlineItem[] = baseOutlines.map((ch, idx) => {
    const derivedLocs =
      ch.locations_used && ch.locations_used.length > 0
        ? ch.locations_used
        : Array.from(
            new Set(
              ch.planned_parts
                .map((p) => {
                  const loc = worldBuilding.locations.find(
                    (l) => l.location_id === p.location_id
                  );
                  return loc?.name || p.location_id || '';
                })
                .filter(Boolean)
            )
          );
    const derivedEvents =
      ch.key_events && ch.key_events.length > 0
        ? ch.key_events
        : ch.planned_parts.map((p) => p.narrative_objective || p.title).filter(Boolean);
    return {
      ...ch,
      chapter_summary: ch.chapter_summary || ch.objective,
      purpose_in_story: ch.purpose_in_story || ch.objective,
      key_events: derivedEvents,
      important_scenes:
        ch.important_scenes && ch.important_scenes.length > 0
          ? ch.important_scenes
          : ch.planned_parts.map((p) => p.title).filter(Boolean),
      characters_involved:
        ch.characters_involved && ch.characters_involved.length > 0
          ? ch.characters_involved
          : Array.from(
              new Set(ch.planned_parts.flatMap((p) => p.expected_characters).filter(Boolean))
            ),
      location: ch.location || derivedLocs[0] || worldBuilding.setting_and_era,
      locations_used: derivedLocs,
      conflict: ch.conflict || ch.key_turning_point || plotArch.central_conflict,
      emotional_arc: ch.emotional_arc || mainInfo.tone,
      new_information_revealed: ch.new_information_revealed ?? [],
      foreshadowing: ch.foreshadowing ?? [],
      continuity_dependencies:
        ch.continuity_dependencies && ch.continuity_dependencies.length > 0
          ? ch.continuity_dependencies
          : idx > 0
          ? [`Follows Chapter ${baseOutlines[idx - 1].chapter_number} ending`]
          : ['Story Blueprint baseline'],
      ending_hook_or_transition:
        ch.ending_hook_or_transition ||
        ch.key_turning_point ||
        'နောက်အခန်းသို့ ဆက်လက်ကူးပြောင်းခြင်း',
      expected_connection_to_next:
        ch.expected_connection_to_next ||
        (idx + 1 < baseOutlines.length
          ? `Leads into Chapter ${baseOutlines[idx + 1].chapter_number}: ${baseOutlines[idx + 1].title}`
          : 'Leads into planned final resolution'),
      estimated_word_length: ch.estimated_word_length || targetWordLength,
      estimated_chunks:
        ch.estimated_chunks || Math.max(1, Math.ceil(targetWordLength / 1800)),
      blueprint_version: existing?.current_version_number ?? 1,
    };
  });

  const currentVersion = existing?.current_version_number ?? 1;
  const initialVersion = stampVersionHash({
    version_id: `BVER_${String(currentVersion).padStart(3, '0')}`,
    version_number: currentVersion,
    created_at: ts,
    action: 'generated',
    reason: null,
    status: existing?.status ?? 'under_review',
    main_story_info: structuredClone(mainInfo),
    story_structure: structuredClone(storyStructure),
    character_architecture: structuredClone(charArch),
    world_building: structuredClone(worldBuilding),
    plot_architecture: structuredClone(plotArch),
    ending_architecture: structuredClone(endingArch),
    chapter_outlines: structuredClone(enrichedOutlines),
  });

  const existingVersions =
    existing?.versions && existing.versions.length > 0
      ? existing.versions.map((v) =>
          v.content_hash ? v : stampVersionHash(v)
        )
      : [initialVersion];

  return {
    blueprint_schema_version: 1,
    blueprint_id: existing?.blueprint_id || `BP_${project.project.project_id}`,
    current_version_number: currentVersion,
    approved_version_number: existing?.approved_version_number ?? null,
    approved_version_id: existing?.approved_version_id ?? null,
    approved_content_hash: existing?.approved_content_hash ?? null,
    migration_review_required: existing?.migration_review_required ?? false,
    status: existing?.status && existing.status !== 'not_started' ? existing.status : 'under_review',
    approved_at: existing?.approved_at ?? null,
    rejection_reason: existing?.rejection_reason ?? null,
    updated_at: ts,
    source_tag: overrides?.source_tag ?? existing?.source_tag ?? 'AI GENERATED',
    main_story_info: mainInfo,
    story_structure: storyStructure,
    character_architecture: charArch,
    world_building: worldBuilding,
    plot_architecture: plotArch,
    ending_architecture: endingArch,
    chapter_outlines: enrichedOutlines,
    versions: existingVersions,
    affected_approved_chapter_ids: existing?.affected_approved_chapter_ids ?? [],
  };
}

/**
 * Synchronizes StoryBlueprintRecord fields back onto StoryBible, CharacterRecord[], WorldBible,
 * and ChapterOutlineItem[] so legacy & downstream consumers stay consistent.
 *
 * CRITICAL CANON ISOLATION:
 * If a verified approved canon version already exists (BVER_001) while top-level `blueprint`
 * holds an unapproved working draft (BVER_002 under_review / needs_revision), core canon
 * mirrors stay pinned to `BVER_001` until `BVER_002` is explicitly approved.
 *
 * CRITICAL LEGACY PRESERVATION:
 * Existing written/approved chapters whose IDs do NOT match `chapter_outlines` are NEVER dropped!
 */
export function syncBlueprintToProjectCore(
  project: NovelProject,
  blueprint: StoryBlueprintRecord
): NovelProject {
  blueprint = { ...blueprint, blueprint_schema_version: 1 };
  assertBlueprintSchema(blueprint, 'Blueprint transaction result', { requireComplete: true });
  const next = structuredClone(project);
  next.story_blueprint = blueprint;

  const verifiedApproved = resolveApprovedBlueprintVersion(blueprint);
  const canonSource =
    verifiedApproved && blueprint.status !== 'approved' ? verifiedApproved : blueprint;
  const effectiveCanonApproved = Boolean(verifiedApproved) || blueprint.status === 'approved';

  next.project.title = canonSource.main_story_info.title || next.project.title;
  next.project.genre =
    canonSource.main_story_info.genre.length > 0
      ? canonSource.main_story_info.genre
      : next.project.genre;

  next.story_bible = {
    ...next.story_bible,
    status: effectiveCanonApproved ? 'approved' : 'draft',
    premise: canonSource.main_story_info.premise,
    theme: canonSource.main_story_info.theme,
    tone: canonSource.main_story_info.tone,
    point_of_view: canonSource.main_story_info.point_of_view,
    writing_style: canonSource.main_story_info.writing_style,
    plot_structure:
      canonSource.main_story_info.plot_structure ?? next.story_bible.plot_structure,
    ending_style:
      canonSource.main_story_info.ending_style_preference ??
      canonSource.ending_architecture.ending_type ??
      next.story_bible.ending_style,
    continuity_rules:
      canonSource.main_story_info.continuity_rules ?? next.story_bible.continuity_rules,
    custom_instructions:
      canonSource.main_story_info.special_instructions ?? next.story_bible.custom_instructions,
    timeline_chronology:
      canonSource.main_story_info.chronology_notes ?? next.story_bible.timeline_chronology,
    central_conflict: canonSource.plot_architecture.central_conflict,
    beginning_arc: [
      canonSource.story_structure.opening_hook,
      canonSource.story_structure.inciting_incident,
    ]
      .filter(Boolean)
      .join(' · '),
    development_arc: [
      canonSource.story_structure.rising_action,
      canonSource.story_structure.midpoint_shift,
    ]
      .filter(Boolean)
      .join(' · '),
    climax_arc: canonSource.story_structure.climax,
    planned_ending: canonSource.ending_architecture.planned_ending,
    major_revelations: [...canonSource.plot_architecture.major_twists],
    approved_at: effectiveCanonApproved ? blueprint.approved_at : null,
  };

  // Sync characters additively (preserving existing state_history & separated appearance/clothing)
  const existingCharsMap = new Map(next.characters.map((c) => [c.character_id, c]));
  const syncedCharacters: CharacterRecord[] = canonSource.character_architecture.map((ca) => {
    const prev = existingCharsMap.get(ca.character_id);
    const resolvedAppearance =
      ca.appearance?.trim() || prev?.identity.appearance || ca.visual_identity_notes || '';
    const resolvedClothing =
      ca.clothing?.trim() || prev?.current_state.clothing || ca.visual_identity_notes || '';
    return {
      character_id: ca.character_id,
      character_name: ca.name,
      localized_name_my: ca.localized_name_my?.trim() || prev?.localized_name_my,
      identity: {
        age: ca.age ?? prev?.identity.age ?? 'unknown',
        role: ca.role,
        appearance: resolvedAppearance,
        personality: ca.personality,
        backstory: ca.background || ca.internal_conflict || prev?.identity.backstory || '',
        speech_pattern:
          ca.speech_pattern || prev?.identity.speech_pattern || 'Natural Burmese literary voice',
        arc_goal: ca.character_arc || ca.motivation_goal,
      },
      current_state: prev?.current_state
        ? {
            ...prev.current_state,
            clothing: prev.current_state.clothing || resolvedClothing,
          }
        : {
            location_id: canonSource.world_building.locations[0]?.location_id ?? null,
            location_name:
              canonSource.world_building.locations[0]?.name ??
              canonSource.world_building.setting_and_era,
            physical_condition: 'Healthy',
            emotional_condition: 'Baseline',
            knowledge: [],
            relationships: ca.relationships.map((r) => ({
              target_character_id: r.target_character_id,
              target_character_name: r.target_name,
              relation_type: r.dynamic,
              dynamic_notes: r.dynamic,
            })),
            possessions: [],
            clothing: resolvedClothing,
          },
      state_history: prev?.state_history ?? [],
    };
  });
  if (syncedCharacters.length > 0) {
    next.characters = syncedCharacters;
  }

  next.world = {
    ...next.world,
    status: effectiveCanonApproved ? 'approved' : 'draft',
    era_and_geography: canonSource.world_building.setting_and_era,
    social_context: canonSource.world_building.atmosphere_and_culture,
    locations: structuredClone(canonSource.world_building.locations),
    rules: structuredClone(canonSource.world_building.rules_and_constraints),
    important_objects: structuredClone(canonSource.world_building.important_objects),
  };

  next.chapter_outline = canonSource.chapter_outlines.map((co) => ({
    ...co,
    approval_status: effectiveCanonApproved ? 'approved' : co.approval_status,
  }));

  // Ensure chapters array contains entries matching outline WITHOUT overwriting written prose
  // AND WITHOUT dropping orphan/legacy written or approved chapters!
  const existingChapterMap = new Map(next.chapters.map((c) => [c.chapter_id, c]));
  const outlineIds = new Set(canonSource.chapter_outlines.map((o) => o.chapter_id));

  const mappedOutlineChapters: ChapterRecord[] = canonSource.chapter_outlines
    .slice()
    .sort((a, b) => a.chapter_number - b.chapter_number)
    .map((outline) => {
      const prev = existingChapterMap.get(outline.chapter_id);
      if (prev) {
        return {
          ...prev,
          title: outline.title || prev.title,
          objective: outline.objective || prev.objective,
        };
      }
      const isCh1Unlocked = effectiveCanonApproved && outline.chapter_number === 1;
      const newCh: ChapterRecord = {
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
        chapter_lifecycle_status: isCh1Unlocked ? 'READY_TO_GENERATE' : 'PLANNED',
        explicitly_approved_by_user: false,
        current_version_number: 0,
        approved_version_number: null,
        source_blueprint_version: verifiedApproved?.version_number ?? blueprint.approved_version_number,
        source_blueprint_version_id: verifiedApproved?.version_id ?? blueprint.approved_version_id ?? null,
        source_blueprint_hash: verifiedApproved?.content_hash ?? blueprint.approved_content_hash ?? null,
        stale_against_blueprint: false,
        stale_reason: null,
        versions: [],
        chunks: [],
      };
      return newCh;
    });

  // Preserve any existing chapters not present in chapter_outlines if they hold user content/history
  const orphanWrittenChapters = next.chapters.filter(
    (ch) =>
      !outlineIds.has(ch.chapter_id) &&
      (ch.parts.length > 0 ||
        ch.approval_status === 'approved' ||
        ch.chapter_lifecycle_status === 'APPROVED' ||
        (ch.versions?.length ?? 0) > 0 ||
        ch.chapter_summary.trim().length > 0)
  );

  next.chapters = [...mappedOutlineChapters, ...orphanWrittenChapters].sort(
    (a, b) => a.chapter_number - b.chapter_number
  );

  return next;
}

/**
 * Normalize each Blueprint scene's explicit time-of-day canon before approval.
 * Localized descriptions remain intact; conflicting cues normalize to their final
 * chronological state, while missing essential time evidence remains blocked.
 */
/**
 * Resolve explicit localized and clock-time cues to canonical DAY/NIGHT intervals.
 * DAY spans 05:00 through 18:29; all other clock times are NIGHT.
 */
/**
 * Canonicalize only visual-direction fields. Prose writing_style is deliberately
 * excluded so narrative prose can never satisfy the visual-art-direction gate.
 */
function normalizeBlueprintVisualDirection<T extends {
  main_story_info: BlueprintMainStoryInfo & {
    art_visual_style?: string; visual_style?: string; art_style?: string; animation_style?: string;
  };
}>(blueprint: T): T {
  const next = structuredClone(blueprint);
  const info = next.main_story_info;
  const rawSource = [info.art_visual_style, info.visual_style, info.art_style, info.animation_style]
    .find((value) => typeof value === 'string' && value.trim().length > 0)?.trim();
  if (!rawSource) return next;
  const source = rawSource.split(/;\s*(?:Lighting direction|Camera\/film aesthetic|Color palette):/i)[0].trim();
  const lighting = /(?:light(?:ing)?|illumination|illuminance|sunlit|sunlight|moonlight|golden[- ]hour|backlit|backlight|rim[- ]light|soft[- ]light|diffuse|tungsten|lantern|candle|neon|glow|အလင်း|မီးအိမ်|နေရောင်|လရောင်)/i;
  const camera = /(?:camera|lens|35mm|50mm|85mm|anamorphic|cinema(?:tic)?|film(?:ic)?|depth of field|dof|framing|wide[- ]angle|close[- ]up|overhead|handheld|tracking shot|ကင်မရာ|မှန်ဘီလူး|ရိုက်ကွင်း)/i;
  const palette = /(?:\\bcolou?r\\b|chromatic|hue|tonal|palette|amber|charcoal|indigo|ochre|monochrome|saturated|muted|pastel|earthy|warm tones|cool tones|အရောင်|ရောင်စဉ်)/i;
  const clause = (pattern: RegExp, label: string) => {
    if (!pattern.test(source)) return null;
    const matched = source.match(new RegExp(`[^,;.!?\\n]*(?:${pattern.source})[^,;.!?\\n]*`, 'i'))?.[0]?.trim();
    return `${label}: ${matched || source}`;
  };
  info.art_visual_style = [source, clause(lighting, 'Lighting direction'), clause(camera, 'Camera/film aesthetic'), clause(palette, 'Color palette')]
    .filter((value): value is string => Boolean(value)).join('; ');
  delete info.visual_style;
  delete info.art_style;
  delete info.animation_style;
  return next;
}

export function resolveCanonicalTimeOfDay(value: string): Array<'DAY' | 'NIGHT'> {
  const narrativeCues: Array<{ index: number; state: 'DAY' | 'NIGHT' }> = [];
  const canonicalTags: Array<{ index: number; state: 'DAY' | 'NIGHT' }> = [];
  for (const match of value.matchAll(/\[(?:CANONICAL TIME:\s*)?(DAY|NIGHT)\]/gi)) {
    canonicalTags.push({ index: match.index ?? 0, state: match[1].toUpperCase() as 'DAY' | 'NIGHT' });
  }
  const clockPattern = /\b(?:([01]?\d|2[0-3]):([0-5]\d)\s*(AM|PM)?|([01]?\d|2[0-3])\s*(AM|PM))\b/gi;
  const narrativeText = value.replace(
    /\[(?:CANONICAL TIME:\s*)?(?:DAY|NIGHT)\]/gi,
    (tag) => ' '.repeat(tag.length)
  );
  for (const match of narrativeText.matchAll(clockPattern)) {
    let hour = Number(match[1] ?? match[4]);
    const minute = Number(match[2] ?? 0);
    const meridiem = (match[3] ?? match[5] ?? '').toUpperCase();
    if (meridiem) {
      if (hour < 1 || hour > 12) continue;
      hour = hour % 12 + (meridiem === 'PM' ? 12 : 0);
    }
    const totalMinutes = hour * 60 + minute;
    narrativeCues.push({ index: match.index ?? 0, state: totalMinutes >= 300 && totalMinutes < 1110 ? 'DAY' : 'NIGHT' });
  }
  const dayCuePattern = /\b(?:day|daytime|daylight|morning|noon|afternoon|late\s+afternoon|sunrise|dawn|sunlight|sunlit)\b|မနက်(?:ပိုင်း|စောစော)?|နံနက်(?:ပိုင်း|စောစော)?|နေ့ခင်း|နေ့လယ်|နေ့အချိန်|နေ့ပိုင်း|မွန်းတည့်|မွန်းလွဲ|အရုဏ်(?:တက်)?|ညနေ(?:ခင်း|စောင်း)?/gi;
  const nightCuePattern = /\b(?:night|nighttime|evening|midnight|dusk|twilight|late\s+night|sunset|moonlight)\b|နေဝင်ရီတရော|ဆည်းဆာ|မှောင်ရီပျိုး|ညဉ့်နက်|ညဉ့်နက်|ညဉ့်|ညဉ့်|ညဘက်|ညပိုင်း|ညအချိန်|ညနက်|ညဦး|သန်းခေါင်ယံ|သန်းခေါင်|လရောင်|ည(?=$|[\s၊,.!?])/gi;
  for (const match of narrativeText.matchAll(dayCuePattern)) narrativeCues.push({ index: match.index ?? 0, state: 'DAY' });
  for (const match of narrativeText.matchAll(nightCuePattern)) narrativeCues.push({ index: match.index ?? 0, state: 'NIGHT' });
  if (narrativeCues.length > 0) {
    narrativeCues.sort((a, b) => a.index - b.index);
    return [narrativeCues[narrativeCues.length - 1].state];
  }
  if (canonicalTags.length > 0) {
    canonicalTags.sort((a, b) => a.index - b.index);
    return [canonicalTags[canonicalTags.length - 1].state];
  }
  return [];
}

export function normalizeBlueprintSceneTimeCanon<T extends {
  chapter_outlines: ChapterOutlineItem[];
  world_building: BlueprintWorldBuilding;
}>(blueprint: T): T {
  const next = structuredClone(blueprint);
  const atmosphere = next.world_building.atmosphere_and_culture;
  const enforceSceneTimeCanon =
    /Approved Blueprint scene time canon:|Blueprint scene time canon required: true/.test(atmosphere);
  const enforceSceneWeatherCanon =
    /Approved Blueprint scene weather canon:|Blueprint scene weather canon required: true/.test(atmosphere);
  if (!enforceSceneTimeCanon && !enforceSceneWeatherCanon) return next;

  const timeStates: string[] = [];
  const weatherStates: string[] = [];
  next.chapter_outlines = next.chapter_outlines.map((chapter) => {
    if (!Array.isArray(chapter.important_scenes) || chapter.important_scenes.length === 0) {
      throw new Error(`Blueprint Chapter ${chapter.chapter_id} is missing important_scenes; every generated chapter requires explicit scene canon before approval.`);
    }
    const importantScenes = chapter.important_scenes.map((scene, index) => {
      let text = String(scene ?? '').trim();
      let timeState: 'DAY' | 'NIGHT' | undefined;
      let weatherState: string | undefined;

      if (enforceSceneTimeCanon) {
        const invalidMeridiemClock = [...text.matchAll(/(?<![:\d])\b(\d{1,2})(?::[0-5]\d)?\s*(AM|PM)\b/gi)]
          .some((match) => Number(match[1]) < 1 || Number(match[1]) > 12);
        if (invalidMeridiemClock) {
          throw new Error(`Blueprint Chapter ${chapter.chapter_id} Scene ${index + 1} contains an invalid clock time; repair it before approval.`);
        }
        const unique = resolveCanonicalTimeOfDay(text);
        text = text.replace(/\s*\[(?:CANONICAL TIME:\s*)?(?:DAY|NIGHT)\]/gi, '').trim();
        if (unique.length !== 1) {
          const reason = unique.length > 1 ? 'conflicting DAY/NIGHT cues' : 'missing an explicit time-of-day cue';
          throw new Error(`Blueprint Chapter ${chapter.chapter_id} Scene ${index + 1} has ${reason}; add one unambiguous time state before approval.`);
        }
        timeState = unique[0];
        timeStates.push(timeState);
      }

      if (enforceSceneWeatherCanon) {
        const weatherTags = [...text.matchAll(/\[WEATHER:\s*([A-Z][A-Z_-]*)\]/gi)]
          .map((match) => match[1].toUpperCase());
        const validWeatherStates = new Set(['CLEAR', 'OVERCAST', 'RAIN', 'STORM', 'FOG', 'SNOW', 'WINDY', 'UNKNOWN']);
        const explicitWeather = weatherTags.filter((state) => validWeatherStates.has(state));
        text = text.replace(/\s*\[WEATHER:\s*[A-Z][A-Z_-]*\]/gi, '').trim();
        const cues: Array<[string, RegExp]> = [
          ['STORM', /မိုးသက်လေပြင်း|မိုးခြိမ်း|မိုးကြိုး|လျှပ်စီး|မုန်တိုင်း|\b(?:thunderstorm|thunder|lightning|storm|squall)\b/i],
          ['RAIN', /မိုးမှုန်|မိုးရွာ|မိုးဖွဲ|မိုးစို|မိုးသည်း|စိုစွတ်|\b(?:rain|rainy|raining|drizzle|drizzly|shower|showers|wet weather)\b/i],
          ['OVERCAST', /မိုးအုံ့|တိမ်ထူ|တိမ်ဖုံး|\b(?:overcast|cloudy|cloud-covered|heavy clouds)\b/i],
          ['FOG', /မြူခိုး|မြူမှုန်|မြူ|\b(?:fog|foggy|mist|misty|haze|hazy)\b/i],
          ['SNOW', /ဆီးနှင်း|နှင်းမှုန်|နှင်းကျ|နှင်း|\b(?:snow|snowy|snowfall)\b/i],
          ['WINDY', /လေပြင်း|လေတိုက်|လေအေး|\b(?:wind|windy|strong wind|cold wind|breezy)\b/i],
          ['CLEAR', /တိမ်ကင်းစင်|နေသာ|နေပူ|ပူပြင်း|ခြောက်သွေ့|\b(?:clear sky|clear weather|sunny|sunshine|hot|dry weather)\b/i],
        ];
        const detected = cues.flatMap(([state, pattern]) =>
          [...text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))]
            .map((match) => ({ state, index: match.index ?? 0 }))
        ).sort((a, b) => a.index - b.index);
        weatherState = detected.length > 0
          ? detected[detected.length - 1].state
          : explicitWeather.length > 0
            ? explicitWeather[explicitWeather.length - 1]
            : 'UNKNOWN';
        weatherStates.push(weatherState);
      }

      const suffixes = [
        ...(timeState ? [`[${timeState}]`] : []),
        ...(weatherState ? [`[WEATHER: ${weatherState}]`] : []),
      ];
      return [text, ...suffixes].filter(Boolean).join(' ').trim();
    });
    return { ...chapter, important_scenes: importantScenes };
  });

  let normalizedAtmosphere = atmosphere
    .replace(/(?:^|\n)Approved Blueprint scene time canon:.*$/m, '')
    .replace(/(?:^|\n)Approved Blueprint scene weather canon:.*$/m, '')
    .trim();
  if (enforceSceneTimeCanon && timeStates.length) {
    const perChapter = next.chapter_outlines.map((chapter) =>
      `${chapter.chapter_id}: ${(chapter.important_scenes ?? []).map((scene) => /\[(DAY|NIGHT)\]/.exec(String(scene))?.[1] ?? '').join(', ')}`
    );
    normalizedAtmosphere += `\nApproved Blueprint scene time canon: ${perChapter.join('; ')}`;
  }
  if (enforceSceneWeatherCanon && weatherStates.length) {
    const perChapter = next.chapter_outlines.map((chapter) =>
      `${chapter.chapter_id}: ${(chapter.important_scenes ?? []).map((scene) => /\[WEATHER:\s*(CLEAR|OVERCAST|RAIN|STORM|FOG|SNOW|WINDY|UNKNOWN)\]/.exec(String(scene))?.[1] ?? '').join(', ')}`
    );
    normalizedAtmosphere += `\nApproved Blueprint scene weather canon: ${perChapter.join('; ')}`;
  }
  next.world_building.atmosphere_and_culture = normalizedAtmosphere.trim();
  return next;
}

function preserveBlueprintSceneTimeCanonRequirement(
  source: BlueprintWorldBuilding,
  target: BlueprintWorldBuilding
): BlueprintWorldBuilding {
  const requiresSceneTimeCanon =
    /Approved Blueprint scene time canon:|Blueprint scene time canon required: true/.test(
      source.atmosphere_and_culture
    );
  const requiresSceneWeatherCanon =
    /Approved Blueprint scene weather canon:|Blueprint scene weather canon required: true/.test(
      source.atmosphere_and_culture
    );
  if (!requiresSceneTimeCanon && !requiresSceneWeatherCanon) return structuredClone(target);

  const atmosphere = target.atmosphere_and_culture
    .replace(/(?:^|\n)Approved Blueprint scene time canon:.*$/m, '')
    .replace(/(?:^|\n)Blueprint scene time canon required: true$/m, '')
    .replace(/(?:^|\n)Approved Blueprint scene weather canon:.*$/m, '')
    .replace(/(?:^|\n)Blueprint scene weather canon required: true$/m, '')
    .trim();
  return {
    ...structuredClone(target),
    atmosphere_and_culture: [
      atmosphere,
      ...(requiresSceneTimeCanon ? ['Blueprint scene time canon required: true'] : []),
      ...(requiresSceneWeatherCanon ? ['Blueprint scene weather canon required: true'] : []),
    ].filter(Boolean).join('\n'),
  };
}

export function applyGeneratedStoryBlueprint(
  project: NovelProject,
  payload: BlueprintPayloadInput,
  reason = 'Generated full Story Blueprint'
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const prevBlueprint = next.story_blueprint;
  const prevCanon = resolveApprovedBlueprintVersion(prevBlueprint);
  const prevVersion = prevBlueprint?.current_version_number ?? 0;
  const newVersionNum = prevVersion + 1;

  const generatedMainInfo = payload.main_story_info as BlueprintMainStoryInfo & {
    art_visual_style?: string;
    visual_style?: string;
    art_style?: string;
    animation_style?: string;
  };
  const generatedVisualStyle = [
    generatedMainInfo.art_visual_style,
    generatedMainInfo.visual_style,
    generatedMainInfo.art_style,
    generatedMainInfo.animation_style,
  ].find((value) => typeof value === 'string' && value.trim().length > 0)?.trim();
  const normalizedPayload: BlueprintPayloadInput = {
    ...payload,
    main_story_info: {
      ...payload.main_story_info,
      ...(generatedVisualStyle ? { art_visual_style: generatedVisualStyle } : {}),
    },
  };
  let constructed = normalizeBlueprintVisualDirection(buildBlueprintFromProjectFields(next, normalizedPayload));
  constructed.current_version_number = newVersionNum;
  constructed.status = 'under_review';
  // Preserve existing verified canon pointer while new draft is under review!
  constructed.approved_version_number = prevCanon?.version_number ?? prevBlueprint?.approved_version_number ?? null;
  constructed.approved_version_id = prevCanon?.version_id ?? prevBlueprint?.approved_version_id ?? null;
  constructed.approved_content_hash = prevCanon?.content_hash ?? prevBlueprint?.approved_content_hash ?? null;
  constructed.approved_at = prevCanon ? prevBlueprint?.approved_at ?? null : null;
  constructed.rejection_reason = null;
  constructed.updated_at = ts;
  constructed.chapter_outlines = constructed.chapter_outlines.map((co) => ({
    ...co,
    blueprint_version: newVersionNum,
  }));

  const versionRecord = stampVersionHash({
    version_id: nextUniqueId(next, 'BVER'),
    version_number: newVersionNum,
    created_at: ts,
    action: 'generated',
    reason,
    status: 'under_review',
    main_story_info: structuredClone(constructed.main_story_info),
    story_structure: structuredClone(constructed.story_structure),
    character_architecture: structuredClone(constructed.character_architecture),
    world_building: structuredClone(constructed.world_building),
    plot_architecture: structuredClone(constructed.plot_architecture),
    ending_architecture: structuredClone(constructed.ending_architecture),
    chapter_outlines: structuredClone(constructed.chapter_outlines),
  });

  constructed.versions = [...(prevBlueprint?.versions ?? []), versionRecord];

  assertBlueprintSchema(constructed, 'Generated Story Blueprint');
  const referenceCheck = validateBlueprintReferenceIntegrity(constructed);
  if (!referenceCheck.valid) {
    throw new Error(`Generated Blueprint failed Canon reference validation: ${referenceCheck.errors.join(' ')}`);
  }

  next = syncBlueprintToProjectCore(next, constructed);
  next.workflow.current_stage = 'story_blueprint_review';
  next.workflow.approval_status = 'pending_user_approval';
  if (!prevCanon) {
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
  }
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: constructed.blueprint_id,
    version_id: versionRecord.version_id,
    action: 'BLUEPRINT_GENERATED',
    reason,
  });

  return next;
}

// ============================================================================
// GRANULAR HASH + ENTITY-SCOPED STALE DETECTION
// ============================================================================

function chapterMentionsName(
  ch: ChapterRecord,
  outline: ChapterOutlineItem | undefined,
  needle: string
): boolean {
  const n = needle.trim().toLowerCase();
  if (!n) return false;
  if (outline) {
    if (outline.characters_involved?.some((c) => c.toLowerCase().includes(n))) return true;
    if (outline.planned_parts.some((p) => p.expected_characters.some((c) => c.toLowerCase().includes(n)))) return true;
    if (outline.location?.toLowerCase().includes(n)) return true;
    if (outline.locations_used?.some((l) => l.toLowerCase().includes(n))) return true;
    if (outline.objective.toLowerCase().includes(n)) return true;
  }
  if (ch.title.toLowerCase().includes(n) || ch.chapter_summary.toLowerCase().includes(n)) return true;
  return ch.parts.some((p) => p.novel_text.toLowerCase().includes(n));
}

function sceneMentionsEntity(sc: SceneRecord, needle: string, idNeedle?: string): boolean {
  const n = needle.trim().toLowerCase();
  const idN = idNeedle?.trim().toLowerCase() ?? '';
  if (n) {
    if (sc.location.toLowerCase().includes(n)) return true;
    if (sc.characters.some((c) => c.toLowerCase().includes(n))) return true;
    if (sc.action.toLowerCase().includes(n)) return true;
    if (sc.scene_description.toLowerCase().includes(n)) return true;
    if (sc.dialogue.some((d) => d.character.toLowerCase().includes(n) || d.line.toLowerCase().includes(n))) return true;
  }
  if (idN) {
    if (sc.location.toLowerCase().includes(idN)) return true;
    if (sc.action.toLowerCase().includes(idN)) return true;
  }
  return false;
}

function shotMentionsEntity(sh: ShotRecord, needle: string, idNeedle?: string): boolean {
  const n = needle.trim().toLowerCase();
  const idN = idNeedle?.trim().toLowerCase() ?? '';
  const hay = [
    sh.composition,
    sh.character_action,
    sh.environment,
    sh.first_frame_prompt,
    sh.last_frame_prompt,
    sh.motion_prompt,
    sh.continuity_notes,
  ]
    .join(' ')
    .toLowerCase();
  if (n && hay.includes(n)) return true;
  if (idN && hay.includes(idN)) return true;
  return false;
}

export function detectStaleArtifactsAgainstCanon(
  prevVersion: BlueprintVersionRecord | null,
  nextVersion: BlueprintVersionRecord,
  chapters: ChapterRecord[],
  scenes: SceneRecord[] = [],
  shots: ShotRecord[] = []
): StaleDetectionResult {
  const chapterReasons: Record<string, string> = {};
  const sceneReasons: Record<string, string> = {};
  const shotReasons: Record<string, string> = {};

  if (!prevVersion) {
    return {
      affectedChapterIds: [],
      affectedSceneIds: [],
      affectedShotIds: [],
      chapterReasons,
      sceneReasons,
      shotReasons,
    };
  }

  const nextHash =
    nextVersion.content_hash ||
    computeBlueprintContentHash({
      main_story_info: nextVersion.main_story_info,
      story_structure: nextVersion.story_structure,
      character_architecture: nextVersion.character_architecture,
      world_building: nextVersion.world_building,
      plot_architecture: nextVersion.plot_architecture,
      ending_architecture: nextVersion.ending_architecture,
      chapter_outlines: nextVersion.chapter_outlines,
    });

  if (prevVersion.content_hash && prevVersion.content_hash === nextHash) {
    return {
      affectedChapterIds: [],
      affectedSceneIds: [],
      affectedShotIds: [],
      chapterReasons,
      sceneReasons,
      shotReasons,
    };
  }

  const approvedChapters = chapters.filter(
    (c) =>
      (c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED') &&
      c.source_blueprint_hash !== nextHash
  );
  const candidateScenes = scenes.filter((s) => s.source_blueprint_hash !== nextHash);
  const candidateShots = shots.filter((sh) => sh.source_blueprint_hash !== nextHash);

  const flagChapter = (chId: string, reason: string) => {
    chapterReasons[chId] = chapterReasons[chId]
      ? `${chapterReasons[chId]}; ${reason}`
      : reason;
  };
  const flagScene = (scId: string, reason: string) => {
    sceneReasons[scId] = sceneReasons[scId]
      ? `${sceneReasons[scId]}; ${reason}`
      : reason;
  };
  const flagShot = (shId: string, reason: string) => {
    shotReasons[shId] = shotReasons[shId]
      ? `${shotReasons[shId]}; ${reason}`
      : reason;
  };
  const flagScenesForChapters = (chIds: Set<string>, reason: string) => {
    for (const sc of candidateScenes) {
      if (chIds.has(sc.source_chapter_id)) {
        flagScene(sc.scene_id, reason);
        for (const sh of candidateShots) {
          if (sh.scene_id === sc.scene_id) {
            flagShot(sh.shot_id, reason);
          }
        }
      }
    }
  };

  // 1. Main Story Info (ignore non-breaking title, subgenres, language, target_audience)
  const semanticMain = (m: BlueprintMainStoryInfo) => ({
    genre: m.genre,
    premise: m.premise,
    story_setting: m.story_setting ?? '',
    tone: m.tone,
    writing_style: m.writing_style,
    point_of_view: m.point_of_view,
    tense: m.tense ?? '',
    plot_structure: m.plot_structure ?? '',
    narrative_perspective: m.narrative_perspective ?? '',
    chronology_notes: m.chronology_notes ?? '',
    ending_style_preference: m.ending_style_preference ?? '',
    continuity_rules: m.continuity_rules ?? [],
    special_instructions: m.special_instructions ?? '',
  });
  if (
    canonicalJsonStringify(semanticMain(prevVersion.main_story_info)) !==
    canonicalJsonStringify(semanticMain(nextVersion.main_story_info))
  ) {
    const reason = 'Main story premise/tone/style/rules changed';
    approvedChapters.forEach((c) => flagChapter(c.chapter_id, reason));
    candidateScenes.forEach((sc) => flagScene(sc.scene_id, reason));
    candidateShots.forEach((sh) => flagShot(sh.shot_id, reason));
  }

  // 2. Character Architecture (Visual-only vs Core identity)
  const prevChars = new Map(prevVersion.character_architecture.map((c) => [c.character_id, c]));
  const nextChars = new Map(nextVersion.character_architecture.map((c) => [c.character_id, c]));
  const stripVisual = (c: BlueprintCharacterArchitectureEntry) => ({
    character_id: c.character_id,
    name: c.name,
    role: c.role,
    age: c.age ?? null,
    speech_pattern: c.speech_pattern ?? '',
    background: c.background ?? '',
    personality: c.personality,
    motivation_goal: c.motivation_goal,
    strengths: c.strengths ?? '',
    weaknesses: c.weaknesses ?? '',
    internal_conflict: c.internal_conflict,
    character_arc: c.character_arc,
    status: c.status ?? '',
    relationships: c.relationships,
  });
  const visualOnly = (c: BlueprintCharacterArchitectureEntry) => ({
    appearance: c.appearance ?? '',
    clothing: c.clothing ?? '',
    visual_identity_notes: c.visual_identity_notes ?? '',
  });

  for (const [charId, prevChar] of prevChars.entries()) {
    const nextChar = nextChars.get(charId);
    const coreChanged =
      !nextChar ||
      canonicalJsonStringify(stripVisual(prevChar)) !==
        canonicalJsonStringify(stripVisual(nextChar));
    const visChanged =
      Boolean(nextChar) &&
      canonicalJsonStringify(visualOnly(prevChar)) !==
        canonicalJsonStringify(visualOnly(nextChar!));

    if (!coreChanged && !visChanged) continue;
    const names = Array.from(new Set([prevChar.name, nextChar?.name ?? ''].filter(Boolean)));
    const matchingChapters = approvedChapters.filter((ch) => {
      const out =
        nextVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id) ??
        prevVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id);
      return names.some((nm) => chapterMentionsName(ch, out, nm));
    });
    const matchingScenes = candidateScenes.filter((sc) =>
      names.some((nm) => sceneMentionsEntity(sc, nm, charId))
    );
    const matchingSceneIds = new Set(matchingScenes.map((s) => s.scene_id));
    const matchingShots = candidateShots.filter(
      (sh) =>
        matchingSceneIds.has(sh.scene_id) ||
        names.some((nm) => shotMentionsEntity(sh, nm, charId))
    );

    if (coreChanged) {
      const reason = !nextChar
        ? `Character "${prevChar.name}" removed from Blueprint`
        : `Character "${nextChar.name}" identity/arc/relationships updated`;
      matchingChapters.forEach((ch) => flagChapter(ch.chapter_id, reason));
      matchingScenes.forEach((sc) => flagScene(sc.scene_id, reason));
      matchingShots.forEach((sh) => flagShot(sh.shot_id, reason));
    } else if (visChanged) {
      // Visual-only change ONLY flags scenes & shots, NOT approved novel prose chapters!
      const reason = `Character "${nextChar!.name}" visual appearance/clothing updated`;
      matchingScenes.forEach((sc) => flagScene(sc.scene_id, reason));
      matchingShots.forEach((sh) => flagShot(sh.shot_id, reason));
    }
  }

  // 3. World Building (Global rules vs per-Location & per-Object)
  const globalWorld = (w: BlueprintWorldBuilding) => ({
    setting_and_era: w.setting_and_era,
    historical_period: w.historical_period ?? '',
    technology_or_magic_rules: w.technology_or_magic_rules ?? '',
    limitations_and_consequences: w.limitations_and_consequences ?? '',
    rules_and_constraints: w.rules_and_constraints,
  });
  if (
    canonicalJsonStringify(globalWorld(prevVersion.world_building)) !==
    canonicalJsonStringify(globalWorld(nextVersion.world_building))
  ) {
    const reason = 'World rules or era setting changed';
    approvedChapters.forEach((c) => flagChapter(c.chapter_id, reason));
    candidateScenes.forEach((sc) => flagScene(sc.scene_id, reason));
    candidateShots.forEach((sh) => flagShot(sh.shot_id, reason));
  }

  const prevLocs = new Map(prevVersion.world_building.locations.map((l) => [l.location_id, l]));
  const nextLocs = new Map(nextVersion.world_building.locations.map((l) => [l.location_id, l]));
  for (const [locId, prevLoc] of prevLocs.entries()) {
    const nextLoc = nextLocs.get(locId);
    if (
      nextLoc &&
      canonicalJsonStringify(prevLoc) === canonicalJsonStringify(nextLoc)
    ) {
      continue;
    }
    const reason = !nextLoc
      ? `Location "${prevLoc.name}" removed`
      : `Location "${nextLoc.name}" details updated`;
    const names = Array.from(new Set([prevLoc.name, nextLoc?.name ?? ''].filter(Boolean)));
    const matchingChIds = new Set<string>();
    for (const ch of approvedChapters) {
      const out =
        nextVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id) ??
        prevVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id);
      const usesLocId = out?.planned_parts.some((p) => p.location_id === locId);
      if (usesLocId || names.some((nm) => chapterMentionsName(ch, out, nm))) {
        flagChapter(ch.chapter_id, reason);
        matchingChIds.add(ch.chapter_id);
      }
    }
    for (const sc of candidateScenes) {
      if (
        matchingChIds.has(sc.source_chapter_id) ||
        names.some((nm) => sceneMentionsEntity(sc, nm, locId))
      ) {
        flagScene(sc.scene_id, reason);
        for (const sh of candidateShots) {
          if (sh.scene_id === sc.scene_id) flagShot(sh.shot_id, reason);
        }
      }
    }
  }

  const prevObjs = new Map(
    prevVersion.world_building.important_objects.map((o) => [o.object_id, o])
  );
  const nextObjs = new Map(
    nextVersion.world_building.important_objects.map((o) => [o.object_id, o])
  );
  for (const [objId, prevObj] of prevObjs.entries()) {
    const nextObj = nextObjs.get(objId);
    if (
      nextObj &&
      canonicalJsonStringify(prevObj) === canonicalJsonStringify(nextObj)
    ) {
      continue;
    }
    const reason = !nextObj
      ? `Important object "${prevObj.name}" removed`
      : `Important object "${nextObj.name}" updated`;
    const names = Array.from(new Set([prevObj.name, nextObj?.name ?? ''].filter(Boolean)));
    for (const ch of approvedChapters) {
      const out =
        nextVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id) ??
        prevVersion.chapter_outlines.find((o) => o.chapter_id === ch.chapter_id);
      if (names.some((nm) => chapterMentionsName(ch, out, nm))) {
        flagChapter(ch.chapter_id, reason);
      }
    }
    for (const sc of candidateScenes) {
      if (names.some((nm) => sceneMentionsEntity(sc, nm, objId))) {
        flagScene(sc.scene_id, reason);
      }
    }
    for (const sh of candidateShots) {
      if (names.some((nm) => shotMentionsEntity(sh, nm, objId))) {
        flagShot(sh.shot_id, reason);
      }
    }
  }

  // 4. Chapter Outlines[N] (ignore estimated_word_length, estimated_chunks, status, approval_status, blueprint_version)
  const semanticOutline = (co: ChapterOutlineItem) => ({
    chapter_id: co.chapter_id,
    chapter_number: co.chapter_number,
    title: co.title,
    objective: co.objective,
    key_turning_point: co.key_turning_point,
    estimated_parts_count: co.estimated_parts_count,
    planned_parts: co.planned_parts,
    chapter_summary: co.chapter_summary ?? '',
    purpose_in_story: co.purpose_in_story ?? '',
    key_events: co.key_events ?? [],
    important_scenes: co.important_scenes ?? [],
    characters_involved: co.characters_involved ?? [],
    location: co.location ?? '',
    locations_used: co.locations_used ?? [],
    conflict: co.conflict ?? '',
    emotional_arc: co.emotional_arc ?? '',
    new_information_revealed: co.new_information_revealed ?? [],
    foreshadowing: co.foreshadowing ?? [],
    continuity_dependencies: co.continuity_dependencies ?? [],
    ending_hook_or_transition: co.ending_hook_or_transition ?? '',
    expected_connection_to_next: co.expected_connection_to_next ?? '',
  });

  const prevOutMap = new Map(prevVersion.chapter_outlines.map((o) => [o.chapter_id, o]));
  const nextOutMap = new Map(nextVersion.chapter_outlines.map((o) => [o.chapter_id, o]));
  for (const [chId, prevOut] of prevOutMap.entries()) {
    const nextOut = nextOutMap.get(chId);
    if (
      nextOut &&
      canonicalJsonStringify(semanticOutline(prevOut)) ===
        canonicalJsonStringify(semanticOutline(nextOut))
    ) {
      continue;
    }

    const reason = !nextOut
      ? `Chapter ${prevOut.chapter_number} outline removed`
      : `Chapter ${nextOut.chapter_number} outline changed`;

    const affectedSet = new Set<string>();
    const targetCh = approvedChapters.find((c) => c.chapter_id === chId);
    if (targetCh) {
      flagChapter(chId, reason);
      affectedSet.add(chId);
    }

    // Propagate downstream ONLY if causal transition/turning-point/reveal changed
    const causalChanged =
      !nextOut ||
      prevOut.ending_hook_or_transition !== nextOut.ending_hook_or_transition ||
      prevOut.key_turning_point !== nextOut.key_turning_point ||
      canonicalJsonStringify(prevOut.new_information_revealed ?? []) !==
        canonicalJsonStringify(nextOut.new_information_revealed ?? []);

    if (causalChanged) {
      const chNum = nextOut?.chapter_number ?? prevOut.chapter_number;
      for (const ch of approvedChapters) {
        if (ch.chapter_number > chNum) {
          flagChapter(
            ch.chapter_id,
            `Upstream Chapter ${chNum} causal hook/reveal changed`
          );
          affectedSet.add(ch.chapter_id);
        }
      }
    }
    if (affectedSet.size > 0) {
      flagScenesForChapters(affectedSet, reason);
    }
  }

  // 5. Story Structure (Act-scoped), Plot Architecture, and Ending Architecture
  const totalChapters = Math.max(
    1,
    nextVersion.chapter_outlines.length,
    ...approvedChapters.map((c) => c.chapter_number)
  );
  const act1End = Math.ceil(totalChapters / 3);
  const act3Start = Math.max(1, totalChapters - Math.ceil(totalChapters / 3) + 1);

  const act1Changed =
    prevVersion.story_structure.opening_hook !== nextVersion.story_structure.opening_hook ||
    prevVersion.story_structure.inciting_incident !==
      nextVersion.story_structure.inciting_incident ||
    prevVersion.story_structure.first_turning_point !==
      nextVersion.story_structure.first_turning_point;
  if (act1Changed) {
    const chIds = new Set<string>();
    for (const ch of approvedChapters) {
      if (ch.chapter_number <= act1End) {
        flagChapter(ch.chapter_id, 'Act 1 Story Structure changed');
        chIds.add(ch.chapter_id);
      }
    }
    flagScenesForChapters(chIds, 'Act 1 Story Structure changed');
  }

  const act2Changed =
    prevVersion.story_structure.rising_action !== nextVersion.story_structure.rising_action ||
    prevVersion.story_structure.midpoint_shift !== nextVersion.story_structure.midpoint_shift ||
    prevVersion.story_structure.complications_escalation !==
      nextVersion.story_structure.complications_escalation ||
    prevVersion.story_structure.crisis !== nextVersion.story_structure.crisis ||
    prevVersion.story_structure.dark_night_all_is_lost !==
      nextVersion.story_structure.dark_night_all_is_lost;
  if (act2Changed) {
    const chIds = new Set<string>();
    for (const ch of approvedChapters) {
      if (ch.chapter_number > act1End) {
        flagChapter(ch.chapter_id, 'Midpoint/Escalation Story Structure changed');
        chIds.add(ch.chapter_id);
      }
    }
    flagScenesForChapters(chIds, 'Midpoint/Escalation Story Structure changed');
  }

  const act3Changed =
    prevVersion.story_structure.climax !== nextVersion.story_structure.climax ||
    prevVersion.story_structure.falling_action !== nextVersion.story_structure.falling_action ||
    prevVersion.story_structure.resolution !== nextVersion.story_structure.resolution ||
    prevVersion.story_structure.ending_impact !== nextVersion.story_structure.ending_impact ||
    canonicalJsonStringify(prevVersion.ending_architecture) !==
      canonicalJsonStringify(nextVersion.ending_architecture);
  if (act3Changed) {
    const chIds = new Set<string>();
    for (const ch of approvedChapters) {
      if (ch.chapter_number >= act3Start) {
        flagChapter(ch.chapter_id, 'Climax/Ending Architecture changed');
        chIds.add(ch.chapter_id);
      }
    }
    flagScenesForChapters(chIds, 'Climax/Ending Architecture changed');
  }

  if (
    canonicalJsonStringify(prevVersion.plot_architecture) !==
    canonicalJsonStringify(nextVersion.plot_architecture)
  ) {
    const reason = 'Plot Architecture / Twists / Central Conflict changed';
    approvedChapters.forEach((c) => flagChapter(c.chapter_id, reason));
    candidateScenes.forEach((sc) => flagScene(sc.scene_id, reason));
    candidateShots.forEach((sh) => flagShot(sh.shot_id, reason));
  }

  return {
    affectedChapterIds: Object.keys(chapterReasons),
    affectedSceneIds: Object.keys(sceneReasons),
    affectedShotIds: Object.keys(shotReasons),
    chapterReasons,
    sceneReasons,
    shotReasons,
  };
}

export function detectAffectedApprovedChapters(
  project: NovelProject,
  sectionKey: BlueprintSectionKey,
  targetChapterId?: string
): string[] {
  const approvedChapters = project.chapters.filter(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  );
  if (approvedChapters.length === 0) return [];

  if (sectionKey === 'chapter_outlines' && targetChapterId) {
    const targetNum =
      project.chapter_outline.find((o) => o.chapter_id === targetChapterId)?.chapter_number ?? 1;
    return approvedChapters
      .filter((c) => c.chapter_id === targetChapterId || c.chapter_number >= targetNum)
      .map((c) => c.chapter_id);
  }

  return approvedChapters.map((c) => c.chapter_id);
}

export function updateBlueprintSectionTransaction<K extends BlueprintSectionKey>(
  project: NovelProject,
  sectionKey: K,
  value: StoryBlueprintRecord[K],
  options: {
    action?: BlueprintVersionRecord['action'];
    reason?: string;
    targetChapterId?: string;
  } = {}
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const baseBlueprint =
    next.story_blueprint ?? buildBlueprintFromProjectFields(next);
  const prevCanon = resolveApprovedBlueprintVersion(baseBlueprint);
  const hadApproved = Boolean(prevCanon) || baseBlueprint.status === 'approved';
  const nextVersionNum = baseBlueprint.current_version_number + 1;

  const nextStatus: StoryBlueprintRecord['status'] = hadApproved
    ? 'needs_revision'
    : 'under_review';

  const updatedBlueprint: StoryBlueprintRecord = {
    ...structuredClone(baseBlueprint),
    blueprint_schema_version: 1,
    [sectionKey]: structuredClone(value),
    current_version_number: nextVersionNum,
    approved_version_id: prevCanon?.version_id ?? baseBlueprint.approved_version_id ?? null,
    approved_version_number:
      prevCanon?.version_number ?? baseBlueprint.approved_version_number ?? null,
    approved_content_hash:
      prevCanon?.content_hash ?? baseBlueprint.approved_content_hash ?? null,
    status: nextStatus,
    updated_at: ts,
    rejection_reason: null,
  };

  if (sectionKey === 'chapter_outlines') {
    updatedBlueprint.chapter_outlines = updatedBlueprint.chapter_outlines.map((co) => ({
      ...co,
      blueprint_version: nextVersionNum,
    }));
  }

  const versionRecord = stampVersionHash({
    version_id: nextUniqueId(next, 'BVER'),
    version_number: nextVersionNum,
    created_at: ts,
    action: options.action ?? 'edited',
    reason: options.reason ?? `Updated Blueprint section: ${sectionKey}`,
    status: updatedBlueprint.status,
    main_story_info: structuredClone(updatedBlueprint.main_story_info),
    story_structure: structuredClone(updatedBlueprint.story_structure),
    character_architecture: structuredClone(updatedBlueprint.character_architecture),
    world_building: structuredClone(updatedBlueprint.world_building),
    plot_architecture: structuredClone(updatedBlueprint.plot_architecture),
    ending_architecture: structuredClone(updatedBlueprint.ending_architecture),
    chapter_outlines: structuredClone(updatedBlueprint.chapter_outlines),
  });

  const stale = detectStaleArtifactsAgainstCanon(
    prevCanon,
    versionRecord,
    next.chapters,
    next.scenes,
    next.shots
  );

  updatedBlueprint.affected_approved_chapter_ids = Array.from(
    new Set([
      ...(updatedBlueprint.affected_approved_chapter_ids ?? []),
      ...stale.affectedChapterIds,
    ])
  );
  updatedBlueprint.versions = [...updatedBlueprint.versions, versionRecord];

  assertBlueprintSchema(updatedBlueprint, 'Edited Story Blueprint', { requireComplete: true });
  const referenceCheck = validateBlueprintReferenceIntegrity(updatedBlueprint);
  if (!referenceCheck.valid) {
    throw new Error(`Blueprint section update failed Canon reference validation: ${referenceCheck.errors.join(' ')}`);
  }

  next = syncBlueprintToProjectCore(next, updatedBlueprint);

  // Flag potentially affected approved chapters/scenes/shots WITHOUT deleting prose or moving canon pointer!
  if (stale.affectedChapterIds.length > 0) {
    next.chapters = next.chapters.map((ch) =>
      stale.chapterReasons[ch.chapter_id]
        ? {
            ...ch,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.chapterReasons[ch.chapter_id]}. Existing approved prose preserved for your review.`,
          }
        : ch
    );
  }
  if (stale.affectedSceneIds.length > 0) {
    next.scenes = next.scenes.map((sc) =>
      stale.sceneReasons[sc.scene_id]
        ? {
            ...sc,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.sceneReasons[sc.scene_id]}`,
          }
        : sc
    );
  }
  if (stale.affectedShotIds.length > 0) {
    next.shots = next.shots.map((sh) =>
      stale.shotReasons[sh.shot_id]
        ? {
            ...sh,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.shotReasons[sh.shot_id]}`,
          }
        : sh
    );
  }

  next.workflow.current_stage = 'story_blueprint_review';
  next.workflow.approval_status = 'pending_user_approval';
  if (hadApproved && !prevCanon) {
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
  }
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: updatedBlueprint.blueprint_id,
    version_id: versionRecord.version_id,
    action:
      options.action === 'regenerated_section'
        ? 'BLUEPRINT_SECTION_REGENERATED'
        : options.action === 'regenerated_chapter_outline'
        ? 'BLUEPRINT_OUTLINE_REGENERATED'
        : 'BLUEPRINT_EDITED',
    reason: options.reason ?? `Edited ${sectionKey} -> v${nextVersionNum}`,
  });

  return next;
}

export function updateSingleChapterOutlineInBlueprintTransaction(
  project: NovelProject,
  chapterId: string,
  patch: Partial<ChapterOutlineItem>,
  action: 'edited' | 'regenerated_chapter_outline' = 'edited',
  reason?: string
): NovelProject {
  const baseBlueprint =
    project.story_blueprint ?? buildBlueprintFromProjectFields(project);
  const updatedOutlines = baseBlueprint.chapter_outlines.map((ch) =>
    ch.chapter_id === chapterId ? { ...ch, ...patch } : ch
  );
  return updateBlueprintSectionTransaction(project, 'chapter_outlines', updatedOutlines, {
    action,
    targetChapterId: chapterId,
    reason: reason ?? `Updated outline for ${chapterId}`,
  });
}

export function validateBlueprintReadyForApproval(
  project: NovelProject
): { valid: boolean; reason?: string } {
  const bp = project.story_blueprint;
  if (!bp) {
    return { valid: false, reason: 'Story Blueprint has not been generated yet.' };
  }
  const normalizedBlueprint = normalizeBlueprintVisualDirection(bp);
  try {
    assertBlueprintSchema(normalizedBlueprint, 'Story Blueprint approval', { requireComplete: true });
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : 'Story Blueprint schema is invalid.' };
  }
  if (!bp.main_story_info.title.trim()) {
    return { valid: false, reason: 'Blueprint Story Title is required.' };
  }
  if (!bp.main_story_info.premise.trim()) {
    return { valid: false, reason: 'Blueprint Premise is required.' };
  }
  if (!bp.plot_architecture.central_conflict.trim()) {
    return { valid: false, reason: 'Blueprint Central Conflict is required.' };
  }
  if (!bp.ending_architecture.planned_ending.trim()) {
    return { valid: false, reason: 'Blueprint Ending Architecture is required.' };
  }
  const mainInfo = normalizedBlueprint.main_story_info as BlueprintMainStoryInfo & {
    art_visual_style?: string;
    visual_style?: string;
    animation_style?: string;
  };
  const visualStyle = [mainInfo.art_visual_style, mainInfo.visual_style, mainInfo.animation_style]
    .find((value) => typeof value === 'string' && value.trim().length > 0)?.trim();
  if (!visualStyle) {
    return {
      valid: false,
      reason: 'Blueprint requires an explicit art_visual_style (or visual_style/animation_style) separate from prose writing_style.',
    };
  }
  if (!/(anime|manga|cartoon|toon|watercolou?r|photoreal(?:istic)?|hyperreal(?:istic)?|film\s*noir|\b2d\b|two[- ]dimensional|\b3d\b|three[- ]dimensional|cgi|stop[- ]motion|hand[- ]drawn|hand[- ]painted|cel(?:[- ]shaded)?|live[- ]action|animation|illustration|graphic novel)/i.test(visualStyle)) {
    return {
      valid: false,
      reason: 'Blueprint art/visual style must identify a concrete medium or recognizable visual treatment (for example live-action photorealistic, film noir, 2D, 3D CGI, anime, watercolor, or stop-motion).',
    };
  }
  const visualStyleCompleteness = [
    { label: 'lighting direction', pattern: /light(?:ing)?|illumination|illuminance|sunlit|sunlight|moonlight|golden[- ]hour|backlit|backlight|rim[- ]light|soft[- ]light|diffuse|tungsten|lantern|candle|neon|glow|အလင်း|မီးအိမ်|နေရောင်|လရောင်/i },
    { label: 'camera/film aesthetic', pattern: /camera|lens|35mm|50mm|85mm|anamorphic|film|cinema|depth of field|dof|framing|wide[- ]angle|close[- ]up|overhead|handheld|tracking shot|ကင်မရာ|မှန်ဘီလူး|ရိုက်ကွင်း/i },
    { label: 'color palette', pattern: /\\bcolou?r\\b|chromatic|hue|tonal|palette|amber|charcoal|indigo|ochre|monochrome|saturated|muted|pastel|earthy|warm tones|cool tones|အရောင်|ရောင်စဉ်/i },
  ];
  const missingVisualElements = visualStyleCompleteness
    .filter(({ pattern }) => !pattern.test(visualStyle))
    .map(({ label }) => label);
  if (missingVisualElements.length > 0) {
    return {
      valid: false,
      reason: `Blueprint art_visual_style must specify lighting, camera/film aesthetic, and color palette; missing: ${missingVisualElements.join(', ')}.`,
    };
  }
  if (bp.character_architecture.length === 0) {
    return { valid: false, reason: 'Blueprint requires at least one character.' };
  }
  if (bp.chapter_outlines.length === 0) {
    return { valid: false, reason: 'Blueprint requires at least one chapter outline.' };
  }
  try {
    normalizeBlueprintSceneTimeCanon(normalizedBlueprint);
  } catch (error) {
    return { valid: false, reason: error instanceof Error ? error.message : 'Blueprint scene time canon is invalid.' };
  }
  const references = validateBlueprintReferenceIntegrity(bp);
  if (!references.valid) {
    return { valid: false, reason: references.errors[0] || 'Blueprint contains invalid Canon references.' };
  }
  return { valid: true };
}

/**
 * Generate a complete Blueprint draft and permit exactly one canon-validation repair.
 * The retry always starts from the same project snapshot, so a rejected draft is never
 * persisted as an intermediate Blueprint version. The generator's existing request
 * budget/cancellation guards remain authoritative for both attempts.
 */
export async function generateBlueprintDraftWithCanonRepair(
  project: NovelProject,
  generate: (repairFeedback?: string) => Promise<BlueprintPayloadInput> | BlueprintPayloadInput,
  reason = 'Generated complete Full Story Blueprint & all chapter outlines for manual user review',
  beforeRepair?: (feedback: string) => Promise<boolean> | boolean
): Promise<NovelProject | null> {
  let repairFeedback: string | undefined;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let payload: BlueprintPayloadInput;
    try {
      payload = await generate(repairFeedback);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const isSceneTimeCanonFailure =
        /has (?:conflicting DAY\/NIGHT cues|missing an explicit time-of-day cue)/i.test(message);
      if (attempt === 0 && isSceneTimeCanonFailure) {
        repairFeedback = message;
        if (beforeRepair && !(await beforeRepair(message))) return null;
        continue;
      }
      throw error;
    }

    const candidate = applyGeneratedStoryBlueprint(project, payload, reason);
    const sourceAtmosphere = [
      payload.world_building?.atmosphere_and_culture ?? '',
      project.story_blueprint?.world_building.atmosphere_and_culture ?? '',
      candidate.story_blueprint?.world_building.atmosphere_and_culture ?? '',
    ].join('\n');
    const requiresSceneTimeCanon =
      /Approved Blueprint scene time canon:|Blueprint scene time canon required: true/.test(sourceAtmosphere);
    const requiresSceneWeatherCanon =
      /Approved Blueprint scene weather canon:|Blueprint scene weather canon required: true/.test(sourceAtmosphere);
    const sceneCanonRequired = requiresSceneTimeCanon || requiresSceneWeatherCanon;
    // Carry the source requirements onto this new under-review draft only. The prior
    // approved version/hash remains immutable even when payload reconstruction omits flags.
    if (sceneCanonRequired && candidate.story_blueprint) {
      const draftAtmosphere = candidate.story_blueprint.world_building.atmosphere_and_culture;
      candidate.story_blueprint.world_building.atmosphere_and_culture = [
        draftAtmosphere,
        ...(requiresSceneTimeCanon && !/Blueprint scene time canon required: true/.test(draftAtmosphere)
          ? ['Blueprint scene time canon required: true'] : []),
        ...(requiresSceneWeatherCanon && !/Blueprint scene weather canon required: true/.test(draftAtmosphere)
          ? ['Blueprint scene weather canon required: true'] : []),
      ].filter(Boolean).join('\n');
      try {
        let normalized = normalizeBlueprintSceneTimeCanon(
          normalizeBlueprintVisualDirection(candidate.story_blueprint)
        );
        const draftVersion = normalized.versions.find(
          (version) => version.version_number === normalized.current_version_number
        );
        if (draftVersion) {
          normalized.versions = normalized.versions.map((version) =>
            version.version_id === draftVersion.version_id
              ? stampVersionHash({
                  ...draftVersion,
                  main_story_info: structuredClone(normalized.main_story_info),
                  story_structure: structuredClone(normalized.story_structure),
                  character_architecture: structuredClone(normalized.character_architecture),
                  world_building: structuredClone(normalized.world_building),
                  plot_architecture: structuredClone(normalized.plot_architecture),
                  ending_architecture: structuredClone(normalized.ending_architecture),
                  chapter_outlines: structuredClone(normalized.chapter_outlines),
                })
              : version
          );
        }
        candidate.story_blueprint = normalized;
      } catch {
        // Validation below reports the exact actionable failure and controls the retry.
      }
    }
    if (!sceneCanonRequired) return candidate;

    const validation = validateBlueprintReadyForApproval(candidate);
    if (validation.valid) return candidate;

    const feedback = validation.reason || 'Story Blueprint canon validation failed.';
    if (attempt === 1) throw new Error(feedback);
    repairFeedback = feedback;
    if (beforeRepair && !(await beforeRepair(feedback))) return null;
  }

  throw new Error('Story Blueprint canon repair exceeded its one-retry limit.');
}

export function approveStoryBlueprintTransaction(
  project: NovelProject,
  approvalNotes = 'User approved complete Story Blueprint.'
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  let baseBp =
    next.story_blueprint ?? buildBlueprintFromProjectFields(next);
  baseBp = normalizeBlueprintSceneTimeCanon(normalizeBlueprintVisualDirection(baseBp));

  next.story_blueprint = baseBp;
  const check = validateBlueprintReadyForApproval(next);
  if (!check.valid) {
    throw new Error(check.reason || 'Story Blueprint validation failed.');
  }

  const prevCanon = resolveApprovedBlueprintVersion(baseBp);

  // Ensure current draft version exists in versions[] and has a fresh deterministic hash
  const existingVersions = Array.isArray(baseBp.versions) ? [...baseBp.versions] : [];
  let targetVersionNum = baseBp.current_version_number || 1;
  let targetIdx = existingVersions.findIndex((v) => v.version_number === targetVersionNum);

  const currentPayloadHash = computeBlueprintContentHash({
    main_story_info: baseBp.main_story_info,
    story_structure: baseBp.story_structure,
    character_architecture: baseBp.character_architecture,
    world_building: baseBp.world_building,
    plot_architecture: baseBp.plot_architecture,
    ending_architecture: baseBp.ending_architecture,
    chapter_outlines: baseBp.chapter_outlines,
  });

  // Deduplication: if identical content hash is already the active approved canon & not flagged for migration review, preserve cleanly
  if (
    prevCanon &&
    prevCanon.content_hash === currentPayloadHash &&
    baseBp.approved_version_id === prevCanon.version_id &&
    baseBp.status === 'approved' &&
    !baseBp.migration_review_required
  ) {
    return next;
  }

  let approvedVersionRecord: BlueprintVersionRecord;
  if (targetIdx >= 0) {
    const stamped = stampVersionHash({
      ...existingVersions[targetIdx],
      main_story_info: structuredClone(baseBp.main_story_info),
      story_structure: structuredClone(baseBp.story_structure),
      character_architecture: structuredClone(baseBp.character_architecture),
      world_building: structuredClone(baseBp.world_building),
      plot_architecture: structuredClone(baseBp.plot_architecture),
      ending_architecture: structuredClone(baseBp.ending_architecture),
      chapter_outlines: structuredClone(baseBp.chapter_outlines),
      status: 'approved',
      action: 'approved',
      reason: approvalNotes,
    });
    existingVersions[targetIdx] = stamped;
    approvedVersionRecord = stamped;
  } else {
    approvedVersionRecord = stampVersionHash({
      version_id: nextUniqueId(next, 'BVER'),
      version_number: targetVersionNum,
      created_at: ts,
      action: 'approved',
      reason: approvalNotes,
      status: 'approved',
      main_story_info: structuredClone(baseBp.main_story_info),
      story_structure: structuredClone(baseBp.story_structure),
      character_architecture: structuredClone(baseBp.character_architecture),
      world_building: structuredClone(baseBp.world_building),
      plot_architecture: structuredClone(baseBp.plot_architecture),
      ending_architecture: structuredClone(baseBp.ending_architecture),
      chapter_outlines: structuredClone(baseBp.chapter_outlines),
    });
    existingVersions.push(approvedVersionRecord);
  }

  const stale = detectStaleArtifactsAgainstCanon(
    prevCanon,
    approvedVersionRecord,
    next.chapters,
    next.scenes,
    next.shots
  );

  const approvedBlueprint: StoryBlueprintRecord = {
    ...baseBp,
    status: 'approved',
    current_version_number: approvedVersionRecord.version_number,
    approved_version_number: approvedVersionRecord.version_number,
    approved_version_id: approvedVersionRecord.version_id,
    approved_content_hash: approvedVersionRecord.content_hash,
    migration_review_required: false,
    approved_at: ts,
    rejection_reason: null,
    updated_at: ts,
    versions: existingVersions,
    affected_approved_chapter_ids: stale.affectedChapterIds,
  };

  const pointerCheck = validateBlueprintPointerIntegrity(approvedBlueprint);
  if (!pointerCheck.ok || !pointerCheck.hasApprovedCanon) {
    throw new Error(pointerCheck.reason || 'Blueprint pointer integrity check failed.');
  }

  next = syncBlueprintToProjectCore(next, approvedBlueprint);
  next = initializeContinuityMemoryFromBlueprint(next);

  // Unlock Chapter 01 + apply granular stale flags strictly based on prevCanon -> approvedVersionRecord diff
  next.chapters = next.chapters.map((ch) => {
    if (ch.approval_status === 'approved' || ch.chapter_lifecycle_status === 'APPROVED') {
      const reason = stale.chapterReasons[ch.chapter_id];
      const matchesNewHash = ch.source_blueprint_hash === approvedVersionRecord.content_hash;
      return {
        ...ch,
        chapter_lifecycle_status: 'APPROVED',
        stale_against_blueprint: Boolean(reason) && !matchesNewHash,
        stale_reason:
          reason && !matchesNewHash
            ? `Blueprint v${approvedVersionRecord.version_number}: ${reason}`
            : null,
      };
    }
    if (
      ch.chapter_number === 1 &&
      (!ch.chapter_lifecycle_status || ch.chapter_lifecycle_status === 'PLANNED')
    ) {
      return {
        ...ch,
        chapter_lifecycle_status: 'READY_TO_GENERATE',
        source_blueprint_version: approvedVersionRecord.version_number,
        source_blueprint_version_id: approvedVersionRecord.version_id,
        source_blueprint_hash: approvedVersionRecord.content_hash,
      };
    }
    return {
      ...ch,
      chapter_lifecycle_status: ch.chapter_lifecycle_status || 'PLANNED',
      source_blueprint_version: ch.source_blueprint_version ?? approvedVersionRecord.version_number,
      source_blueprint_version_id:
        ch.source_blueprint_version_id ?? approvedVersionRecord.version_id,
      source_blueprint_hash: ch.source_blueprint_hash ?? approvedVersionRecord.content_hash,
    };
  });

  if (next.scenes.length > 0) {
    next.scenes = next.scenes.map((sc) => {
      const reason = stale.sceneReasons[sc.scene_id];
      const matchesNewHash = sc.source_blueprint_hash === approvedVersionRecord.content_hash;
      return {
        ...sc,
        stale_against_blueprint: Boolean(reason) && !matchesNewHash,
        stale_reason:
          reason && !matchesNewHash
            ? `Blueprint v${approvedVersionRecord.version_number}: ${reason}`
            : null,
      };
    });
  }
  if (next.shots.length > 0) {
    next.shots = next.shots.map((sh) => {
      const reason = stale.shotReasons[sh.shot_id];
      const matchesNewHash = sh.source_blueprint_hash === approvedVersionRecord.content_hash;
      return {
        ...sh,
        stale_against_blueprint: Boolean(reason) && !matchesNewHash,
        stale_reason:
          reason && !matchesNewHash
            ? `Blueprint v${approvedVersionRecord.version_number}: ${reason}`
            : null,
      };
    });
  }

  next.story_bible.status = 'approved';
  next.story_bible.approved_at = ts;
  next.world.status = 'approved';
  next.workflow.architecture_approved = true;
  next.workflow.outline_approved = true;
  next.workflow.approval_status = 'approved';
  next.workflow.current_stage = 'ready_to_write';
  next.workflow.current_chapter_id =
    next.chapters.find((c) => c.approval_status !== 'approved')?.chapter_id ??
    next.chapters[0]?.chapter_id ??
    null;
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: approvedBlueprint.blueprint_id,
    version_id: approvedVersionRecord.version_id,
    action: 'BLUEPRINT_APPROVED',
    reason: approvalNotes,
  });

  return next;
}

export function rejectStoryBlueprintTransaction(
  project: NovelProject,
  reason = 'Blueprint requires revision before chapter generation.'
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const baseBp =
    next.story_blueprint ?? buildBlueprintFromProjectFields(next);
  const prevCanon = resolveApprovedBlueprintVersion(baseBp);

  const rejectedBp: StoryBlueprintRecord = {
    ...baseBp,
    status: 'rejected',
    // Preserve prior approved canon pointer if one exists (rejecting draft v2 never erases approved canon v1)
    approved_version_id: prevCanon?.version_id ?? null,
    approved_version_number: prevCanon?.version_number ?? null,
    approved_content_hash: prevCanon?.content_hash ?? null,
    approved_at: prevCanon ? baseBp.approved_at : null,
    rejection_reason: reason,
    updated_at: ts,
    versions: baseBp.versions.map((v) =>
      v.version_number === baseBp.current_version_number && v.version_id !== prevCanon?.version_id
        ? { ...v, status: 'rejected' as const, action: 'rejected' as const, reason }
        : v
    ),
  };

  next = syncBlueprintToProjectCore(next, rejectedBp);
  if (!prevCanon) {
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
  }
  next.workflow.approval_status = 'rejected';
  next.workflow.current_stage = 'story_blueprint_review';
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: rejectedBp.blueprint_id,
    version_id:
      rejectedBp.versions.find((v) => v.version_number === rejectedBp.current_version_number)
        ?.version_id ?? `BVER_${String(rejectedBp.current_version_number).padStart(3, '0')}`,
    action: 'BLUEPRINT_REJECTED',
    reason,
  });

  return next;
}

export function restoreBlueprintVersionTransaction(
  project: NovelProject,
  versionId: string
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const baseBp = next.story_blueprint;
  if (!baseBp) {
    throw new Error('Story Blueprint does not exist yet.');
  }
  const targetVer = baseBp.versions.find((v) => v.version_id === versionId);
  if (!targetVer) {
    throw new Error(`Blueprint version "${versionId}" not found.`);
  }

  const prevCanon = resolveApprovedBlueprintVersion(baseBp);
  const nextVersionNum =
    Math.max(baseBp.current_version_number, ...baseBp.versions.map((v) => v.version_number)) + 1;
  const restoredVersionId = nextUniqueId(next, 'BVER');
  const restoredWorldBuilding = preserveBlueprintSceneTimeCanonRequirement(baseBp.world_building, targetVer.world_building);

  const restoredRecord = stampVersionHash({
    version_id: restoredVersionId,
    version_number: nextVersionNum,
    created_at: ts,
    action: 'edited',
    reason: `Restored from Blueprint v${targetVer.version_number} (${versionId})`,
    status: 'under_review',
    main_story_info: structuredClone(targetVer.main_story_info),
    story_structure: structuredClone(targetVer.story_structure),
    character_architecture: structuredClone(targetVer.character_architecture),
    world_building: structuredClone(restoredWorldBuilding),
    plot_architecture: structuredClone(targetVer.plot_architecture),
    ending_architecture: structuredClone(targetVer.ending_architecture),
    chapter_outlines: structuredClone(targetVer.chapter_outlines),
  });

  const updatedBlueprint: StoryBlueprintRecord = {
    ...baseBp,
    current_version_number: nextVersionNum,
    approved_version_id: prevCanon?.version_id ?? baseBp.approved_version_id ?? null,
    approved_version_number: prevCanon?.version_number ?? baseBp.approved_version_number ?? null,
    approved_content_hash: prevCanon?.content_hash ?? baseBp.approved_content_hash ?? null,
    status: 'under_review',
    rejection_reason: null,
    updated_at: ts,
    main_story_info: structuredClone(targetVer.main_story_info),
    story_structure: structuredClone(targetVer.story_structure),
    character_architecture: structuredClone(targetVer.character_architecture),
    world_building: structuredClone(restoredWorldBuilding),
    plot_architecture: structuredClone(targetVer.plot_architecture),
    ending_architecture: structuredClone(targetVer.ending_architecture),
    chapter_outlines: structuredClone(targetVer.chapter_outlines),
    versions: [...baseBp.versions, restoredRecord],
  };

  next = syncBlueprintToProjectCore(next, updatedBlueprint);
  next.workflow.current_stage = 'story_blueprint_review';
  next.workflow.approval_status = 'pending_user_approval';
  if (!prevCanon) {
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
  }
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: updatedBlueprint.blueprint_id,
    version_id: restoredVersionId,
    action: 'BLUEPRINT_VERSION_RESTORED',
    reason: `Restored Blueprint v${targetVer.version_number} as v${nextVersionNum}`,
  });

  return next;
}

export function buildEditableBlueprintState(project: NovelProject): StoryBlueprintRecord {
  return structuredClone(project.story_blueprint ?? buildBlueprintFromProjectFields(project));
}

export function saveCompleteStoryBlueprintDraft(
  project: NovelProject,
  draft: StoryBlueprintRecord,
  options: {
    reason?: string;
    sourceTag?: StoryBlueprintRecord['source_tag'];
  } = {}
): NovelProject {
  let next = structuredClone(project);
  const ts = isoNow();
  const baseBlueprint = next.story_blueprint ?? buildBlueprintFromProjectFields(next);
  const prevCanon = resolveApprovedBlueprintVersion(baseBlueprint);
  const hadApproved = Boolean(prevCanon) || baseBlueprint.status === 'approved';
  const nextVersionNum = Math.max(
    baseBlueprint.current_version_number + 1,
    draft.current_version_number + 1,
    1
  );

  const draftWorldBuilding = preserveBlueprintSceneTimeCanonRequirement(baseBlueprint.world_building, draft.world_building);
  const normalizedOutlines = draft.chapter_outlines.map((co, idx) => ({
    ...co,
    chapter_number: idx + 1,
    blueprint_version: nextVersionNum,
  }));

  const nextStatus: StoryBlueprintRecord['status'] = hadApproved
    ? 'needs_revision'
    : 'under_review';
  const versionId = nextUniqueId(next, 'BVER');

  const newVersionRecord = stampVersionHash({
    version_id: versionId,
    version_number: nextVersionNum,
    created_at: ts,
    action: 'edited',
    reason: options.reason ?? 'Saved edits in Story Blueprint workspace',
    status: nextStatus,
    main_story_info: structuredClone(draft.main_story_info),
    story_structure: structuredClone(draft.story_structure),
    character_architecture: structuredClone(draft.character_architecture),
    world_building: structuredClone(draftWorldBuilding),
    plot_architecture: structuredClone(draft.plot_architecture),
    ending_architecture: structuredClone(draft.ending_architecture),
    chapter_outlines: structuredClone(normalizedOutlines),
  });

  const stale = detectStaleArtifactsAgainstCanon(
    prevCanon,
    newVersionRecord,
    next.chapters,
    next.scenes,
    next.shots
  );

  const nextBlueprint: StoryBlueprintRecord = {
    ...structuredClone(draft),
    world_building: structuredClone(draftWorldBuilding),
    blueprint_id:
      baseBlueprint.blueprint_id || draft.blueprint_id || `BP_${next.project.project_id}`,
    current_version_number: nextVersionNum,
    approved_version_number: prevCanon?.version_number ?? baseBlueprint.approved_version_number ?? null,
    approved_version_id: prevCanon?.version_id ?? baseBlueprint.approved_version_id ?? null,
    approved_content_hash: prevCanon?.content_hash ?? baseBlueprint.approved_content_hash ?? null,
    migration_review_required: baseBlueprint.migration_review_required ?? false,
    status: nextStatus,
    approved_at: prevCanon ? baseBlueprint.approved_at : null,
    rejection_reason: null,
    updated_at: ts,
    source_tag:
      options.sourceTag ?? draft.source_tag ?? baseBlueprint.source_tag ?? 'USER INPUT',
    chapter_outlines: normalizedOutlines,
    affected_approved_chapter_ids: Array.from(
      new Set([...(baseBlueprint.affected_approved_chapter_ids ?? []), ...stale.affectedChapterIds])
    ),
    versions: [...(baseBlueprint.versions ?? []), newVersionRecord],
  };

  const referenceCheck = validateBlueprintReferenceIntegrity(nextBlueprint);
  if (!referenceCheck.valid) {
    throw new Error(`Blueprint draft save failed Canon reference validation: ${referenceCheck.errors.join(' ')}`);
  }

  next = syncBlueprintToProjectCore(next, nextBlueprint);

  if (stale.affectedChapterIds.length > 0) {
    next.chapters = next.chapters.map((ch) =>
      stale.chapterReasons[ch.chapter_id]
        ? {
            ...ch,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.chapterReasons[ch.chapter_id]}. Existing approved prose preserved for your review.`,
          }
        : ch
    );
  }
  if (stale.affectedSceneIds.length > 0) {
    next.scenes = next.scenes.map((sc) =>
      stale.sceneReasons[sc.scene_id]
        ? {
            ...sc,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.sceneReasons[sc.scene_id]}`,
          }
        : sc
    );
  }
  if (stale.affectedShotIds.length > 0) {
    next.shots = next.shots.map((sh) =>
      stale.shotReasons[sh.shot_id]
        ? {
            ...sh,
            stale_against_blueprint: true,
            stale_reason: `Blueprint Draft v${nextVersionNum}: ${stale.shotReasons[sh.shot_id]}`,
          }
        : sh
    );
  }

  next.workflow.current_stage = 'story_blueprint_review';
  next.workflow.approval_status = 'pending_user_approval';
  if (hadApproved && !prevCanon) {
    next.workflow.architecture_approved = false;
    next.workflow.outline_approved = false;
  }
  next.project.updated_at = ts;

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp: ts,
    target_type: 'story_blueprint',
    target_id: nextBlueprint.blueprint_id,
    version_id: versionId,
    action: 'BLUEPRINT_EDITED',
    reason: options.reason ?? `Updated full Story Blueprint -> v${nextVersionNum}`,
  });

  return next;
}

export function approveCompleteStoryBlueprintForPage02(
  project: NovelProject,
  draft?: StoryBlueprintRecord,
  approvalNotes = 'User approved complete Story Blueprint from Blueprint workspace.'
): NovelProject {
  const working = draft
    ? saveCompleteStoryBlueprintDraft(project, draft, {
        reason: 'Finalized Story Blueprint edits prior to approval',
      })
    : structuredClone(project);

  if (!working.story_blueprint) {
    working.story_blueprint = buildBlueprintFromProjectFields(working);
  }

  const approved = approveStoryBlueprintTransaction(working, approvalNotes);
  const ts = approved.project.updated_at || isoNow();

  const existingArch = approved.process_architecture;
  const existingRun =
    existingArch?.process_01_run ?? createDefaultProcessExecutionState('process_01', ts);

  const completedStageIds = new Set([
    'analyzing_user_input',
    'developing_story_concept',
    'building_story_structure',
  ]);
  const updatedStages = existingRun.stages.map((s) =>
    completedStageIds.has(s.stage_id)
      ? { ...s, status: 'completed' as const }
      : s.status === 'completed'
      ? s
      : { ...s, status: 'pending' as const }
  );

  const hasApprovedChapters = approved.chapters.some(
    (c) => c.approval_status === 'approved' || c.chapter_lifecycle_status === 'APPROVED'
  );

  approved.process_architecture = {
    process_01_status:
      existingArch?.process_01_status === 'user_approved' ? 'user_approved' : 'in_progress',
    process_01_approved_at: existingArch?.process_01_approved_at ?? null,
    process_02_entry_mode: existingArch?.process_02_entry_mode ?? 'awaiting_approved_novel',
    process_02_source_snapshot: existingArch?.process_02_source_snapshot ?? null,
    process_02_unlocked_at: existingArch?.process_02_unlocked_at ?? null,
    last_synced_at: ts,
    process_01_run: {
      ...existingRun,
      status: existingRun.status === 'COMPLETED' ? 'COMPLETED' : 'IDLE',
      current_stage_id: 'building_story_structure',
      current_stage_number: 3,
      current_task: 'Story Blueprint အတည်ပြုပြီး — အခန်းရေးသားရန် အသင့်',
      last_completed_stage_id: 'building_story_structure',
      progress_percent: Math.max(existingRun.progress_percent ?? 0, 40),
      error_message: null,
      stages: updatedStages,
    },
    ...(existingArch?.process_02_run ? { process_02_run: existingArch.process_02_run } : {}),
  };

  if (!hasApprovedChapters) {
    approved.workflow.current_stage = 'ready_to_write';
  }
  approved.workflow.outline_approved = true;
  approved.workflow.architecture_approved = true;

  return approved;
}
