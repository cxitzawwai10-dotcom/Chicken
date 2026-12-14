import {
  approveStoryBlueprintTransaction,
  buildBlueprintFromProjectFields,
  syncBlueprintToProjectCore,
  validateBlueprintReferenceIntegrity,
} from './blueprintEngine';
import {
  computeBlueprintContentHash,
  resolveApprovedBlueprintVersion,
} from './blueprintHash';
import { finalizeApprovedOutlineForPage02 } from './novelOutlineEngine';
import type {
  BlueprintCharacterArchitectureEntry,
  BlueprintVersionRecord,
  CharacterRecord,
  ChapterOutlineItem,
  ImportantObject,
  LocationRecord,
  NovelProject,
  StoryBlueprintRecord,
  WorldRule,
} from './types';

type BlueprintCharacterArchitectureEntryWithVoiceProfile = BlueprintCharacterArchitectureEntry & {
  voice_profile?: CharacterRecord['identity']['voice_profile'];
};

export interface StoryBlueprintCharacterDraft {
  character_id: string;
  voice_profile?: CharacterRecord['identity']['voice_profile'];
  name: string;
  role: string;
  age: string;
  appearance: string;
  clothing: string;
  personality: string;
  motivation_goal: string;
  backstory: string;
  visual_identity_notes: string;
}

export interface StoryBlueprintLocationDraft {
  location_id: string;
  name: string;
  description: string;
  atmosphere: string;
  visual_details: string;
}

export interface StoryBlueprintRuleDraft {
  rule_id: string;
  title: string;
  description: string;
}

export interface StoryBlueprintObjectDraft {
  object_id: string;
  name: string;
  description: string;
  significance: string;
}

export interface StoryBlueprintDraft {
  title: string;
  genre_text: string;
  tone: string;
  point_of_view: string;
  writing_style: string;
  premise: string;
  central_conflict: string;
  opening_hook: string;
  inciting_incident: string;
  midpoint_shift: string;
  climax: string;
  planned_ending: string;
  ending_type: string;
  major_twists_text: string;
  setting_and_era: string;
  social_context: string;
  geography: string;
  characters: StoryBlueprintCharacterDraft[];
  locations: StoryBlueprintLocationDraft[];
  world_rules: StoryBlueprintRuleDraft[];
  important_objects: StoryBlueprintObjectDraft[];
}

export interface StoryBlueprintValidationResult {
  valid: boolean;
  errors: string[];
}

export interface StoryBlueprintGateState {
  isUnlocked: boolean;
  isLockedBeforeAiGenerate: boolean;
  hasAiGenerated: boolean;
  isApproved: boolean;
  isMigrationReview: boolean;
}

export function hasAiGeneratedStoryBlueprint(project: NovelProject): boolean {
  return Boolean(
    project.revision_history?.some(
      (entry) =>
        entry.target_type === 'story_blueprint' &&
        entry.action === 'BLUEPRINT_GENERATED'
    )
  );
}

export function resolveStoryBlueprintGateState(
  project: NovelProject
): StoryBlueprintGateState {
  const bp = project.story_blueprint;
  const hasAiGenerated = hasAiGeneratedStoryBlueprint(project);
  const isApproved =
    Boolean(resolveApprovedBlueprintVersion(bp)) ||
    bp?.status === 'approved' ||
    Boolean(project.workflow.architecture_approved && project.workflow.outline_approved);
  const isMigrationReview = Boolean(bp?.migration_review_required);
  const isUnlocked = hasAiGenerated || isApproved || isMigrationReview;

  return {
    isUnlocked,
    isLockedBeforeAiGenerate: !isUnlocked,
    hasAiGenerated,
    isApproved,
    isMigrationReview,
  };
}

function isoNow(): string {
  return new Date().toISOString();
}

function splitListText(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function nextDraftId(existingIds: string[], prefix: string): string {
  const used = new Set(existingIds);
  let counter = existingIds.length + 1;
  while (used.has(`${prefix}_${String(counter).padStart(3, '0')}`)) {
    counter += 1;
  }
  return `${prefix}_${String(counter).padStart(3, '0')}`;
}

export function createEmptyBlueprintCharacterDraft(
  existing: StoryBlueprintCharacterDraft[]
): StoryBlueprintCharacterDraft {
  const idx = existing.length + 1;
  return {
    character_id: nextDraftId(
      existing.map((c) => c.character_id),
      'CHAR'
    ),
    name: `ဇာတ်ကောင် (${idx})`,
    role: idx === 1 ? 'Protagonist' : 'Supporting Character',
    age: '',
    appearance: '',
    clothing: '',
    personality: '',
    motivation_goal: '',
    backstory: '',
    visual_identity_notes: '',
  };
}

export function createEmptyBlueprintLocationDraft(
  existing: StoryBlueprintLocationDraft[]
): StoryBlueprintLocationDraft {
  const idx = existing.length + 1;
  return {
    location_id: nextDraftId(
      existing.map((l) => l.location_id),
      'LOC'
    ),
    name: `နေရာ (${idx})`,
    description: '',
    atmosphere: '',
    visual_details: '',
  };
}

export function createEmptyBlueprintRuleDraft(
  existing: StoryBlueprintRuleDraft[]
): StoryBlueprintRuleDraft {
  const idx = existing.length + 1;
  return {
    rule_id: nextDraftId(
      existing.map((r) => r.rule_id),
      'RULE'
    ),
    title: `ကမ္ဘာ့စည်းမျဉ်း (${idx})`,
    description: '',
  };
}

export function createEmptyBlueprintObjectDraft(
  existing: StoryBlueprintObjectDraft[]
): StoryBlueprintObjectDraft {
  const idx = existing.length + 1;
  return {
    object_id: nextDraftId(
      existing.map((o) => o.object_id),
      'OBJ'
    ),
    name: `အရေးကြီးပစ္စည်း (${idx})`,
    description: '',
    significance: '',
  };
}

export function buildStoryBlueprintDraft(project: NovelProject): StoryBlueprintDraft {
  const bp = project.story_blueprint ?? buildBlueprintFromProjectFields(project);
  const approvedCanon = resolveApprovedBlueprintVersion(bp);
  const genreList =
    bp.main_story_info.genre.length > 0 ? bp.main_story_info.genre : project.project.genre;

  const characters: StoryBlueprintCharacterDraft[] =
    bp.character_architecture.length > 0
      ? bp.character_architecture.map((c) => {
          const core = project.characters.find((pc) => pc.character_id === c.character_id);
          return {
            character_id: c.character_id,
            name: c.name || core?.character_name || '',
            role: c.role || core?.identity.role || 'Supporting Character',
            age:
              c.age !== null && c.age !== undefined
                ? String(c.age)
                : core?.identity.age !== null && core?.identity.age !== undefined
                ? String(core.identity.age)
                : '',
            appearance: c.appearance || core?.identity.appearance || '',
            clothing: c.clothing || core?.current_state.clothing || '',
            personality: c.personality || core?.identity.personality || '',
            motivation_goal: c.motivation_goal || c.character_arc || core?.identity.arc_goal || '',
            backstory: c.background || core?.identity.backstory || '',
            visual_identity_notes: c.visual_identity_notes || '',
            // Read immutable approved voice data when available; never trust mutable Blueprint mirrors.
            voice_profile: approvedCanon
              ? (approvedCanon.character_architecture.find((entry) => entry.character_id === c.character_id) as
                  | BlueprintCharacterArchitectureEntryWithVoiceProfile
                  | undefined)?.voice_profile
              : (c as BlueprintCharacterArchitectureEntryWithVoiceProfile).voice_profile ??
                project.characters.find((character) => character.character_id === c.character_id)?.identity
                  .voice_profile,
          };
        })
      : project.characters.map((c) => ({
          character_id: c.character_id,
          name: c.character_name,
          role: c.identity.role,
          age: c.identity.age !== null && c.identity.age !== undefined ? String(c.identity.age) : '',
          appearance: c.identity.appearance || '',
          clothing: c.current_state.clothing || '',
          personality: c.identity.personality,
          motivation_goal: c.identity.arc_goal,
          backstory: c.identity.backstory,
          visual_identity_notes: '',
          // Initial Blueprint creation may capture the current CharacterRecord profile.
          voice_profile: c.identity.voice_profile ? structuredClone(c.identity.voice_profile) : undefined,
        }));

  const rawLocations =
    bp.world_building.locations.length > 0 ? bp.world_building.locations : project.world.locations;
  const locations: StoryBlueprintLocationDraft[] = rawLocations.map((l) => ({
    location_id: l.location_id,
    name: l.name ?? '',
    description: l.story_significance ?? l.visual_details ?? '',
    atmosphere: l.atmosphere ?? '',
    visual_details: l.visual_details ?? '',
  }));

  const rawRules =
    bp.world_building.rules_and_constraints.length > 0
      ? bp.world_building.rules_and_constraints
      : project.world.rules;
  const world_rules: StoryBlueprintRuleDraft[] = rawRules.map((r) => ({
    rule_id: r.rule_id,
    title: r.title ?? '',
    description: r.description ?? '',
  }));

  const rawObjects =
    bp.world_building.important_objects.length > 0
      ? bp.world_building.important_objects
      : project.world.important_objects;
  const important_objects: StoryBlueprintObjectDraft[] = rawObjects.map((o) => ({
    object_id: o.object_id,
    name: o.name ?? '',
    description: o.description ?? '',
    significance: o.narrative_role ?? '',
  }));

  const twists =
    bp.plot_architecture.major_twists.length > 0
      ? bp.plot_architecture.major_twists
      : project.story_bible.major_revelations;

  return {
    title:
      bp.main_story_info.title ||
      project.project.title ||
      project.story_input.title ||
      '',
    genre_text: genreList.join(', '),
    tone: bp.main_story_info.tone || project.story_bible.tone || '',
    point_of_view: bp.main_story_info.point_of_view || project.story_bible.point_of_view || '',
    writing_style: bp.main_story_info.writing_style || project.story_bible.writing_style || '',
    premise: bp.main_story_info.premise || project.story_bible.premise || '',
    central_conflict:
      bp.plot_architecture.central_conflict || project.story_bible.central_conflict || '',
    opening_hook: bp.story_structure.opening_hook || project.story_bible.beginning_arc || '',
    inciting_incident: bp.story_structure.inciting_incident || '',
    midpoint_shift: bp.story_structure.midpoint_shift || '',
    climax: bp.story_structure.climax || project.story_bible.climax_arc || '',
    planned_ending:
      bp.ending_architecture.planned_ending || project.story_bible.planned_ending || '',
    ending_type: bp.ending_architecture.ending_type || '',
    major_twists_text: twists.join('\n'),
    setting_and_era:
      bp.world_building.setting_and_era ||
      project.world.era_and_geography ||
      project.story_input.setting_and_era ||
      '',
    social_context:
      bp.world_building.atmosphere_and_culture ||
      bp.world_building.cultures ||
      project.world.social_context ||
      '',
    geography: bp.world_building.geography || '',
    characters,
    locations,
    world_rules,
    important_objects,
  };
}

export function validateStoryBlueprintDraft(
  draft: StoryBlueprintDraft,
  chapterOutlinesCount: number
): StoryBlueprintValidationResult {
  const errors: string[] = [];
  if (!draft.title.trim()) {
    errors.push('ဝတ္ထုခေါင်းစဉ် (Title) ထည့်သွင်းရန် လိုအပ်ပါသည်။');
  }
  if (!draft.premise.trim()) {
    errors.push('ဇာတ်လမ်းအကျဉ်း (Premise) ထည့်သွင်းရန် လိုအပ်ပါသည်။');
  }
  if (!draft.central_conflict.trim()) {
    errors.push('ပင်မပဋိပက္ခ (Central Conflict) ထည့်သွင်းရန် လိုအပ်ပါသည်။');
  }
  if (!draft.planned_ending.trim()) {
    errors.push('စီစဉ်ထားသော အဆုံးသတ် (Planned Ending) ထည့်သွင်းရန် လိုအပ်ပါသည်။');
  }
  const namedCharacters = draft.characters.filter((c) => c.name.trim().length > 0);
  if (namedCharacters.length === 0) {
    errors.push('အနည်းဆုံး ဇာတ်ကောင် (၁) ဦး ထည့်သွင်းရန် လိုအပ်ပါသည်။');
  }
  if (chapterOutlinesCount === 0) {
    errors.push('1.5 Story Outline တွင် အနည်းဆုံး အခန်း (၁) ခန်း ရှိရန် လိုအပ်ပါသည်။');
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}

export function applyStoryBlueprintDraftToProject(
  project: NovelProject,
  draft: StoryBlueprintDraft,
  options: {
    approve: boolean;
    sourceTag?: StoryBlueprintRecord['source_tag'];
    approvalNotes?: string;
  }
): NovelProject {
  const ts = isoNow();
  let working = structuredClone(project);
  const prevBlueprint = working.story_blueprint;
  const prevCanon = resolveApprovedBlueprintVersion(prevBlueprint);

  const resolvedTitle =
    draft.title.trim() || working.project.title || working.story_input.title || 'Untitled Story';
  const genres = splitListText(draft.genre_text);
  const twists = draft.major_twists_text
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  working.project.title = resolvedTitle;
  if (genres.length > 0) {
    working.project.genre = genres;
  }
  working.project.updated_at = ts;

  working.story_bible = {
    ...working.story_bible,
    premise: draft.premise.trim(),
    central_conflict: draft.central_conflict.trim(),
    planned_ending: draft.planned_ending.trim(),
    tone: draft.tone.trim() || working.story_bible.tone,
    point_of_view: draft.point_of_view.trim() || working.story_bible.point_of_view,
    writing_style: draft.writing_style.trim() || working.story_bible.writing_style,
    world_setting: draft.setting_and_era.trim() || working.story_bible.world_setting,
    beginning_arc: draft.opening_hook.trim() || working.story_bible.beginning_arc,
    climax_arc: draft.climax.trim() || working.story_bible.climax_arc,
    major_revelations: twists.length > 0 ? twists : working.story_bible.major_revelations,
  };

  const nextLocations: LocationRecord[] = draft.locations
    .filter((l) => (l.name ?? '').trim().length > 0)
    .map((l, idx) => {
      const prev = working.world.locations.find((pl) => pl.location_id === l.location_id);
      const nameTrim = (l.name ?? '').trim();
      const descTrim = (l.description ?? '').trim();
      const atmoTrim = (l.atmosphere ?? '').trim();
      const visTrim = (l.visual_details ?? '').trim();
      return {
        location_id: l.location_id || `LOC_${String(idx + 1).padStart(3, '0')}`,
        name: nameTrim,
        atmosphere: atmoTrim || prev?.atmosphere || working.story_bible.tone || '',
        visual_details: visTrim || prev?.visual_details || descTrim || nameTrim,
        story_significance: descTrim || prev?.story_significance || nameTrim,
      };
    });

  const nextRules: WorldRule[] = draft.world_rules
    .filter((r) => (r.title ?? '').trim().length > 0 || (r.description ?? '').trim().length > 0)
    .map((r, idx) => {
      const prev = working.world.rules.find((pr) => pr.rule_id === r.rule_id);
      return {
        rule_id: r.rule_id || `RULE_${String(idx + 1).padStart(3, '0')}`,
        title: (r.title ?? '').trim() || `ကမ္ဘာ့စည်းမျဉ်း (${idx + 1})`,
        description: (r.description ?? '').trim() || (r.title ?? '').trim(),
        scope: prev?.scope || 'World Continuity',
      };
    });

  const nextObjects: ImportantObject[] = draft.important_objects
    .filter((o) => (o.name ?? '').trim().length > 0)
    .map((o, idx) => {
      const prev = working.world.important_objects.find((po) => po.object_id === o.object_id);
      const nameTrim = (o.name ?? '').trim();
      return {
        object_id: o.object_id || `OBJ_${String(idx + 1).padStart(3, '0')}`,
        name: nameTrim,
        description: (o.description ?? '').trim() || prev?.description || nameTrim,
        narrative_role: (o.significance ?? '').trim() || prev?.narrative_role || '',
        current_owner_id: prev?.current_owner_id ?? null,
        current_location_id: prev?.current_location_id ?? nextLocations[0]?.location_id ?? null,
      };
    });

  working.world = {
    ...working.world,
    era_and_geography: draft.setting_and_era.trim() || working.world.era_and_geography,
    social_context: draft.social_context.trim() || working.world.social_context,
    locations: nextLocations,
    rules: nextRules,
    important_objects: nextObjects,
  };

  const defaultLoc = nextLocations[0];
  const validChars = draft.characters.filter((c) => (c.name ?? '').trim().length > 0);
  working.characters = validChars.map((c, idx) => {
    const prev = working.characters.find((pc) => pc.character_id === c.character_id);
    const ageVal = (c.age ?? '').trim() || prev?.identity.age || null;
    return {
      character_id: c.character_id || `CHAR_${String(idx + 1).padStart(3, '0')}`,
      character_name: c.name.trim(),
      identity: {
        age: ageVal,
        role: c.role.trim() || prev?.identity.role || (idx === 0 ? 'Protagonist' : 'Supporting'),
        appearance: c.appearance.trim() || prev?.identity.appearance || '',
        personality: c.personality.trim() || prev?.identity.personality || '',
        backstory: c.backstory.trim() || prev?.identity.backstory || '',
        speech_pattern: prev?.identity.speech_pattern || 'Natural Burmese literary dialogue',
        voice_profile: c.voice_profile ? structuredClone(c.voice_profile) : prev?.identity.voice_profile,
        arc_goal: c.motivation_goal.trim() || prev?.identity.arc_goal || '',
      },
      current_state: {
        location_id: prev?.current_state.location_id ?? defaultLoc?.location_id ?? null,
        location_name: prev?.current_state.location_name ?? defaultLoc?.name ?? '',
        physical_condition: prev?.current_state.physical_condition || 'Healthy',
        emotional_condition: prev?.current_state.emotional_condition || 'Focused',
        knowledge: prev?.current_state.knowledge ?? [],
        relationships: prev?.current_state.relationships ?? [],
        possessions: prev?.current_state.possessions ?? [],
        clothing: c.clothing.trim() || prev?.current_state.clothing || '',
      },
      state_history: prev?.state_history ?? [],
    };
  });

  const charArch: BlueprintCharacterArchitectureEntryWithVoiceProfile[] = working.characters.map((c) => {
    const draftChar = validChars.find((dc) => dc.character_id === c.character_id);
    const existingEntry = prevBlueprint?.character_architecture.find(
      (ec) => ec.character_id === c.character_id
    );
    return {
      character_id: c.character_id,
      name: c.character_name,
      role: c.identity.role,
      age: c.identity.age ?? null,
      appearance: c.identity.appearance,
      clothing: c.current_state.clothing,
      speech_pattern: existingEntry?.speech_pattern || c.identity.speech_pattern,
      // Never fall back to mutable CharacterRecord data when an approved architecture omits voice.
      voice_profile: draftChar?.voice_profile ? structuredClone(draftChar.voice_profile) : undefined,
      background: c.identity.backstory,
      personality: c.identity.personality,
      motivation_goal: draftChar?.motivation_goal.trim() || c.identity.arc_goal,
      strengths: existingEntry?.strengths || c.identity.personality || 'Perceptive',
      weaknesses: existingEntry?.weaknesses || c.identity.backstory || 'Emotional vulnerability',
      internal_conflict: existingEntry?.internal_conflict || c.identity.backstory,
      character_arc: draftChar?.motivation_goal.trim() || c.identity.arc_goal,
      status: existingEntry?.status ?? 'active',
      relationships: c.current_state.relationships.map((r) => ({
        target_character_id: r.target_character_id,
        target_name: r.target_character_name,
        dynamic: r.relation_type || r.dynamic_notes,
      })),
      visual_identity_notes:
        draftChar?.visual_identity_notes.trim() ||
        existingEntry?.visual_identity_notes ||
        [c.identity.appearance, c.current_state.clothing].filter(Boolean).join(' · '),
    };
  });

  const baseBlueprint = buildBlueprintFromProjectFields(working, {
    source_tag: options.sourceTag ?? prevBlueprint?.source_tag ?? 'USER INPUT',
  });

  const chapterOutlines: ChapterOutlineItem[] =
    prevBlueprint?.chapter_outlines && prevBlueprint.chapter_outlines.length > 0
      ? prevBlueprint.chapter_outlines
      : working.chapter_outline.length > 0
      ? working.chapter_outline
      : baseBlueprint.chapter_outlines;

  const mainStoryInfo = {
    ...baseBlueprint.main_story_info,
    title: resolvedTitle,
    genre: working.project.genre,
    tone: working.story_bible.tone,
    point_of_view: working.story_bible.point_of_view,
    writing_style: working.story_bible.writing_style,
    premise: working.story_bible.premise,
    story_setting: working.world.era_and_geography,
  };
  const storyStructure = {
    ...baseBlueprint.story_structure,
    opening_hook: draft.opening_hook.trim() || baseBlueprint.story_structure.opening_hook,
    inciting_incident:
      draft.inciting_incident.trim() || baseBlueprint.story_structure.inciting_incident,
    midpoint_shift: draft.midpoint_shift.trim() || baseBlueprint.story_structure.midpoint_shift,
    climax: draft.climax.trim() || baseBlueprint.story_structure.climax,
    resolution: draft.planned_ending.trim(),
  };
  const worldBuilding = {
    ...baseBlueprint.world_building,
    setting_and_era: working.world.era_and_geography,
    historical_period: working.world.era_and_geography,
    geography:
      draft.geography.trim() ||
      nextLocations.map((l) => l.name).filter(Boolean).join(', ') ||
      baseBlueprint.world_building.geography,
    cultures: working.world.social_context,
    atmosphere_and_culture: working.world.social_context,
    locations: structuredClone(nextLocations),
    rules_and_constraints: structuredClone(nextRules),
    important_objects: structuredClone(nextObjects),
  };
  const plotArchitecture = {
    ...baseBlueprint.plot_architecture,
    central_conflict: working.story_bible.central_conflict,
    main_plot: working.story_bible.premise,
    major_twists: twists,
  };
  const endingArchitecture = {
    ...baseBlueprint.ending_architecture,
    ending_type: draft.ending_type.trim() || baseBlueprint.ending_architecture.ending_type,
    planned_ending: draft.planned_ending.trim(),
    climax_payoff: draft.climax.trim() || baseBlueprint.ending_architecture.climax_payoff,
  };

  const nextVersionNumber = (prevBlueprint?.current_version_number ?? 0) + 1;
  const draftStatus: StoryBlueprintRecord['status'] = prevCanon ? 'needs_revision' : 'under_review';
  const versionPayload = {
    main_story_info: structuredClone(mainStoryInfo),
    story_structure: structuredClone(storyStructure),
    character_architecture: structuredClone(charArch),
    world_building: structuredClone(worldBuilding),
    plot_architecture: structuredClone(plotArchitecture),
    ending_architecture: structuredClone(endingArchitecture),
    chapter_outlines: structuredClone(chapterOutlines),
  };

  const existingVersions = prevBlueprint?.versions ? [...prevBlueprint.versions] : [];
  let nextVersions = existingVersions;
  let resolvedCurrentVersionNumber = prevBlueprint?.current_version_number ?? 1;

  if (!options.approve) {
    const usedIds = new Set(working.used_ids ?? []);
    let seq = existingVersions.length + 1;
    let nextVerId = `BVER_${String(seq).padStart(3, '0')}`;
    while (usedIds.has(nextVerId) || existingVersions.some((v) => v.version_id === nextVerId)) {
      seq += 1;
      nextVerId = `BVER_${String(seq).padStart(3, '0')}`;
    }
    working.used_ids = [...(working.used_ids ?? []), nextVerId];
    resolvedCurrentVersionNumber = nextVersionNumber;
    const draftVersionRecord: BlueprintVersionRecord = {
      version_id: nextVerId,
      version_number: nextVersionNumber,
      created_at: ts,
      action: 'edited',
      reason: 'Updated Story Blueprint draft in Step 1.6',
      status: draftStatus,
      content_hash: computeBlueprintContentHash(versionPayload),
      ...versionPayload,
    };
    nextVersions = [...existingVersions, draftVersionRecord];
  }

  const updatedBlueprint: StoryBlueprintRecord = {
    ...baseBlueprint,
    current_version_number: resolvedCurrentVersionNumber,
    approved_version_id: prevCanon?.version_id ?? prevBlueprint?.approved_version_id ?? null,
    approved_version_number:
      prevCanon?.version_number ?? prevBlueprint?.approved_version_number ?? null,
    approved_content_hash: prevCanon?.content_hash ?? prevBlueprint?.approved_content_hash ?? null,
    approved_at: prevCanon ? prevBlueprint?.approved_at ?? null : null,
    migration_review_required: prevBlueprint?.migration_review_required ?? false,
    status: draftStatus,
    main_story_info: mainStoryInfo,
    story_structure: storyStructure,
    character_architecture: charArch,
    world_building: worldBuilding,
    plot_architecture: plotArchitecture,
    ending_architecture: endingArchitecture,
    chapter_outlines: chapterOutlines,
    versions: nextVersions,
    updated_at: ts,
  };

  const referenceCheck = validateBlueprintReferenceIntegrity(updatedBlueprint);
  if (!referenceCheck.valid) {
    throw new Error(`Story Blueprint contains invalid Canon references: ${referenceCheck.errors.join(' ')}`);
  }

  if (options.approve) {
    working.story_blueprint = updatedBlueprint;
    working = approveStoryBlueprintTransaction(
      working,
      options.approvalNotes ?? 'User reviewed and approved Story Blueprint in Step 1.6.'
    );
    working = finalizeApprovedOutlineForPage02(working);
    return working;
  }

  if (prevCanon) {
    const newVersionIds = nextVersions.slice(existingVersions.length).map((v) => v.version_id);
    working = structuredClone(project);
    working.used_ids = [...(working.used_ids ?? []), ...newVersionIds];
  }
  working = syncBlueprintToProjectCore(working, updatedBlueprint);
  if (!prevCanon) {
    working.workflow.architecture_approved = false;
    working.workflow.outline_approved = false;
  }
  working.workflow.current_stage = 'story_blueprint_review';
  working.workflow.approval_status = 'pending_user_approval';
  return working;
}
