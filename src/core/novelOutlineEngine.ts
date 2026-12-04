import { normalizeGenerationBudgetSettings } from './generationBudgetSettings';
import {
  approveStoryBlueprintTransaction,
  buildBlueprintFromProjectFields,
  syncBlueprintToProjectCore,
} from './blueprintEngine';
import {
  computeBlueprintContentHash,
  resolveApprovedBlueprintVersion,
} from './blueprintHash';
import { createDefaultProcessExecutionState } from './notificationStages';
import { extractWritingPreferences } from './storyStudioConfig';
import type {
  ChapterOutlineItem,
  CharacterRecord,
  ChatGptImportRecord,
  LocationRecord,
  MyOwnStoryConfig,
  NovelProject,
  PlannedPartBlueprint,
  PlotThread,
  ProcessExecutionState,
  RevisionHistoryEntry,
  StoryBlueprintRecord,
  StoryCreationMode,
  StoryInputForm,
  TwoStageProcessRecord,
  VisualStyleConfig,
} from './types';
import { normalizeVisualStyleConfig } from './visualStyleConfig';

export interface NovelOutlinePlotThreadDraft {
  thread_id: string;
  title: string;
  description: string;
  planned_resolution: string;
}

export interface NovelOutlinePlannedPartDraft {
  part_number: number;
  title: string;
  narrative_objective: string;
  expected_characters: string[];
  location_id: string | null;
}

export interface NovelOutlineChapterDraft {
  chapter_id: string;
  chapter_number: number;
  title: string;
  objective: string;
  chapter_summary: string;
  characters_involved: string[];
  location: string;
  conflict: string;
  key_turning_point: string;
  ending_hook_or_transition: string;
  planned_parts: NovelOutlinePlannedPartDraft[];
}

export interface NovelOutlineDraft {
  title: string;
  premise: string;
  beginning_arc: string;
  development_arc: string;
  climax_arc: string;
  planned_ending: string;
  central_conflict: string;
  plot_threads: NovelOutlinePlotThreadDraft[];
  chapters: NovelOutlineChapterDraft[];
}

export interface NovelOutlineValidationResult {
  valid: boolean;
  errors: string[];
}

export interface NovelOutlineGateState {
  isUnlocked: boolean;
  isLockedBeforeAiGenerate: boolean;
  hasAiGenerated: boolean;
  isApproved: boolean;
  isMigrationReview: boolean;
}

export function hasAiGeneratedNovelOutline(project: NovelProject): boolean {
  return Boolean(
    project.revision_history?.some(
      (entry) =>
        (entry.target_type === 'chapter_outline' && entry.action === 'OUTLINE_GENERATED') ||
        (entry.target_type === 'story_blueprint' && entry.action === 'BLUEPRINT_GENERATED')
    )
  );
}

export function resolveNovelOutlineGateState(
  project: NovelProject
): NovelOutlineGateState {
  const bp = project.story_blueprint;
  const hasAiGenerated = hasAiGeneratedNovelOutline(project);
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

function nextOutlineRevisionId(project: NovelProject): string {
  const existing = new Set((project.revision_history ?? []).map((r) => r.revision_id));
  let counter = (project.revision_history?.length ?? 0) + 1;
  while (existing.has(`REV_${String(counter).padStart(4, '0')}`)) {
    counter += 1;
  }
  return `REV_${String(counter).padStart(4, '0')}`;
}

function allocateChapterId(existingChapters: Array<{ chapter_id: string }>): string {
  const used = new Set(existingChapters.map((c) => c.chapter_id));
  let counter = existingChapters.length + 1;
  while (used.has(`CH_${String(counter).padStart(3, '0')}`)) {
    counter += 1;
  }
  return `CH_${String(counter).padStart(3, '0')}`;
}

function allocateThreadId(existingThreads: Array<{ thread_id: string }>): string {
  const used = new Set(existingThreads.map((t) => t.thread_id));
  let counter = existingThreads.length + 1;
  while (used.has(`THREAD_${String(counter).padStart(3, '0')}`)) {
    counter += 1;
  }
  return `THREAD_${String(counter).padStart(3, '0')}`;
}

function splitCommaOrLineList(raw: string): string[] {
  return raw
    .split(/[,\n၊]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildDefaultPlannedParts(
  chapterNumber: number,
  objective: string,
  characters: string[]
): NovelOutlinePlannedPartDraft[] {
  return [
    {
      part_number: 1,
      title: `အခန်း (${chapterNumber}) · အပိုင်း ၁`,
      narrative_objective: objective || `အခန်း (${chapterNumber}) ၏ အဖွင့်မြင်ကွင်းနှင့် အဖြစ်အပျက် စတင်ခြင်း`,
      expected_characters: characters.slice(0, 3),
      location_id: null,
    },
    {
      part_number: 2,
      title: `အခန်း (${chapterNumber}) · အပိုင်း ၂`,
      narrative_objective: `အခန်း (${chapterNumber}) ၏ ပဋိပက္ခ တိုးမြင့်ခြင်းနှင့် အဆုံးသတ်ချိတ်ဆက်မှု`,
      expected_characters: characters.slice(0, 3),
      location_id: null,
    },
  ];
}

export function createEmptyChapterOutlineDraft(
  existingChapters: NovelOutlineChapterDraft[],
  defaults?: {
    location?: string;
    characters?: string[];
  }
): NovelOutlineChapterDraft {
  const chapterNumber = existingChapters.length + 1;
  const chapterId = allocateChapterId(existingChapters);
  const chars = defaults?.characters?.filter(Boolean) ?? [];
  const defaultLoc = defaults?.location?.trim() || '';
  return {
    chapter_id: chapterId,
    chapter_number: chapterNumber,
    title: `အခန်း (${chapterNumber})`,
    objective: '',
    chapter_summary: '',
    characters_involved: chars,
    location: defaultLoc,
    conflict: '',
    key_turning_point: '',
    ending_hook_or_transition: '',
    planned_parts: buildDefaultPlannedParts(chapterNumber, '', chars),
  };
}

export function createEmptyPlotThreadDraft(
  existingThreads: NovelOutlinePlotThreadDraft[]
): NovelOutlinePlotThreadDraft {
  return {
    thread_id: allocateThreadId(existingThreads),
    title: '',
    description: '',
    planned_resolution: '',
  };
}

export function reorderChapterOutlineItems(
  chapters: NovelOutlineChapterDraft[],
  fromIndex: number,
  toIndex: number
): NovelOutlineChapterDraft[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= chapters.length ||
    toIndex >= chapters.length ||
    fromIndex === toIndex
  ) {
    return chapters;
  }
  const next = chapters.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next.map((ch, idx) => ({
    ...ch,
    chapter_number: idx + 1,
  }));
}

export function removeChapterOutlineItem(
  chapters: NovelOutlineChapterDraft[],
  chapterId: string
): NovelOutlineChapterDraft[] {
  return chapters
    .filter((ch) => ch.chapter_id !== chapterId)
    .map((ch, idx) => ({
      ...ch,
      chapter_number: idx + 1,
    }));
}

function mapChapterOutlineToDraft(
  item: ChapterOutlineItem,
  idx: number,
  fallbackLocation: string
): NovelOutlineChapterDraft {
  const chars =
    item.characters_involved && item.characters_involved.length > 0
      ? [...item.characters_involved]
      : Array.from(
          new Set(item.planned_parts.flatMap((p) => p.expected_characters).filter(Boolean))
        );
  const location = item.location?.trim() || item.locations_used?.[0]?.trim() || fallbackLocation;
  const objective = item.objective?.trim() || item.chapter_summary?.trim() || '';
  const summary = item.chapter_summary?.trim() || item.objective?.trim() || '';
  const plannedParts: NovelOutlinePlannedPartDraft[] =
    item.planned_parts && item.planned_parts.length > 0
      ? item.planned_parts.map((p, pIdx) => ({
          part_number: pIdx + 1,
          title: p.title,
          narrative_objective: p.narrative_objective,
          expected_characters: [...(p.expected_characters ?? [])],
          location_id: p.location_id ?? null,
        }))
      : buildDefaultPlannedParts(idx + 1, objective, chars);

  return {
    chapter_id: item.chapter_id || `CH_${String(idx + 1).padStart(3, '0')}`,
    chapter_number: idx + 1,
    title: item.title || `အခန်း (${idx + 1})`,
    objective,
    chapter_summary: summary,
    characters_involved: chars,
    location,
    conflict: item.conflict?.trim() || '',
    key_turning_point: item.key_turning_point?.trim() || '',
    ending_hook_or_transition: item.ending_hook_or_transition?.trim() || '',
    planned_parts: plannedParts,
  };
}

export function buildInitialNovelOutlineDraft(project: NovelProject): NovelOutlineDraft {
  const selectedIdea =
    project.novel_ideas.find((i) => i.idea_id === project.selected_idea_id) ?? null;
  const bp = project.story_blueprint;
  const preferBlueprintDraft = Boolean(bp && bp.status !== 'approved');

  const title =
    bp?.main_story_info.title?.trim() ||
    project.project.title?.trim() ||
    project.story_input.title?.trim() ||
    selectedIdea?.title?.trim() ||
    '';

  const premise = preferBlueprintDraft
    ? bp?.main_story_info.premise?.trim() ||
      project.story_bible.premise?.trim() ||
      project.story_input.raw_idea?.trim() ||
      selectedIdea?.core_premise?.trim() ||
      project.story_concept.concept_summary?.trim() ||
      ''
    : project.story_bible.premise?.trim() ||
      bp?.main_story_info.premise?.trim() ||
      project.story_input.raw_idea?.trim() ||
      selectedIdea?.core_premise?.trim() ||
      project.story_concept.concept_summary?.trim() ||
      '';

  const centralConflict = preferBlueprintDraft
    ? bp?.plot_architecture.central_conflict?.trim() ||
      project.story_bible.central_conflict?.trim() ||
      project.story_input.central_conflict?.trim() ||
      selectedIdea?.central_conflict?.trim() ||
      ''
    : project.story_bible.central_conflict?.trim() ||
      bp?.plot_architecture.central_conflict?.trim() ||
      project.story_input.central_conflict?.trim() ||
      selectedIdea?.central_conflict?.trim() ||
      '';

  const beginningArc = preferBlueprintDraft
    ? [bp?.story_structure.opening_hook, bp?.story_structure.inciting_incident]
        .filter(Boolean)
        .join(' · ') ||
      project.story_bible.beginning_arc?.trim() ||
      selectedIdea?.short_synopsis?.trim() ||
      ''
    : project.story_bible.beginning_arc?.trim() ||
      [bp?.story_structure.opening_hook, bp?.story_structure.inciting_incident]
        .filter(Boolean)
        .join(' · ') ||
      selectedIdea?.short_synopsis?.trim() ||
      '';

  const developmentArc = preferBlueprintDraft
    ? [bp?.story_structure.rising_action, bp?.story_structure.midpoint_shift]
        .filter(Boolean)
        .join(' · ') ||
      project.story_bible.development_arc?.trim() ||
      ''
    : project.story_bible.development_arc?.trim() ||
      [bp?.story_structure.rising_action, bp?.story_structure.midpoint_shift]
        .filter(Boolean)
        .join(' · ') ||
      '';

  const climaxArc = preferBlueprintDraft
    ? bp?.story_structure.climax?.trim() || project.story_bible.climax_arc?.trim() || ''
    : project.story_bible.climax_arc?.trim() || bp?.story_structure.climax?.trim() || '';

  const plannedEnding = preferBlueprintDraft
    ? bp?.ending_architecture.planned_ending?.trim() ||
      project.story_bible.planned_ending?.trim() ||
      project.story_input.planned_ending?.trim() ||
      selectedIdea?.planned_ending?.trim() ||
      ''
    : project.story_bible.planned_ending?.trim() ||
      bp?.ending_architecture.planned_ending?.trim() ||
      project.story_input.planned_ending?.trim() ||
      selectedIdea?.planned_ending?.trim() ||
      '';

  const existingThreads: NovelOutlinePlotThreadDraft[] =
    preferBlueprintDraft && bp?.plot_architecture.subplots && bp.plot_architecture.subplots.length > 0
      ? bp.plot_architecture.subplots.map((sp, idx) => ({
          thread_id: sp.subplot_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
          title: sp.title,
          description: sp.description,
          planned_resolution: sp.resolution_target,
        }))
      : project.story_memory.active_plot_threads.length > 0
      ? project.story_memory.active_plot_threads.map((t) => ({
          thread_id: t.thread_id,
          title: t.title,
          description: t.description,
          planned_resolution: t.planned_resolution,
        }))
      : bp?.plot_architecture.subplots && bp.plot_architecture.subplots.length > 0
      ? bp.plot_architecture.subplots.map((sp, idx) => ({
          thread_id: sp.subplot_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
          title: sp.title,
          description: sp.description,
          planned_resolution: sp.resolution_target,
        }))
      : centralConflict
      ? [
          {
            thread_id: 'THREAD_001',
            title: 'အဓိက ပဋိပက္ခလမ်းကြောင်း',
            description: centralConflict,
            planned_resolution: plannedEnding || 'ဇာတ်သိမ်းပိုင်းတွင် ဖြေရှင်းရန်',
          },
        ]
      : [];

  const defaultLocation =
    project.world.locations[0]?.name?.trim() ||
    project.my_own_story_config?.world_building.locations[0]?.name?.trim() ||
    project.story_input.setting_and_era?.trim() ||
    selectedIdea?.setting_and_era?.trim() ||
    '';

  const defaultCharacters: string[] =
    project.characters.length > 0
      ? project.characters.map((c) => c.character_name).filter(Boolean).slice(0, 4)
      : project.my_own_story_config?.characters_config.profiles &&
        project.my_own_story_config.characters_config.profiles.length > 0
      ? project.my_own_story_config.characters_config.profiles
          .map((p) => p.name)
          .filter(Boolean)
          .slice(0, 4)
      : splitCommaOrLineList(
          project.story_input.main_characters || selectedIdea?.main_character_concept || ''
        ).slice(0, 4);

  const sourceOutlines =
    bp?.chapter_outlines && bp.chapter_outlines.length > 0
      ? bp.chapter_outlines
      : project.chapter_outline;

  let chapters: NovelOutlineChapterDraft[];
  if (sourceOutlines.length > 0) {
    chapters = sourceOutlines
      .slice()
      .sort((a, b) => a.chapter_number - b.chapter_number)
      .map((item, idx) => mapChapterOutlineToDraft(item, idx, defaultLocation));
  } else {
    const rawCount =
      project.story_input.target_chapters ||
      project.my_own_story_config?.writing_structure.custom_chapter_count ||
      3;
    const count = Math.max(1, Math.min(200, Math.round(rawCount) || 3));
    chapters = Array.from({ length: count }, (_, idx) => {
      const chNum = idx + 1;
      const isFirst = chNum === 1;
      const isLast = chNum === count && count > 1;
      const seedObj = isFirst
        ? beginningArc || 'ဇာတ်ကောင်များနှင့် ဇာတ်အိမ်ကို မိတ်ဆက်ပြီး အဓိကဖြစ်ရပ် စတင်ခြင်း'
        : isLast
        ? climaxArc || plannedEnding || 'အဓိကပဋိပက္ခ အဆုံးအဖြတ်နှင့် ဇာတ်သိမ်းပိုင်း'
        : developmentArc || `အခန်း (${chNum}) ဇာတ်လမ်းတိုးတက်မှုနှင့် အလှည့်အပြောင်း`;
      return {
        chapter_id: `CH_${String(chNum).padStart(3, '0')}`,
        chapter_number: chNum,
        title: `အခန်း (${chNum})`,
        objective: seedObj,
        chapter_summary: seedObj,
        characters_involved: [...defaultCharacters],
        location: defaultLocation,
        conflict: isFirst ? centralConflict : '',
        key_turning_point: isLast ? climaxArc : '',
        ending_hook_or_transition: isLast
          ? plannedEnding
          : `အခန်း (${chNum + 1}) သို့ ဆက်လက်ကူးပြောင်းမည့် အချိတ်အဆက်`,
        planned_parts: buildDefaultPlannedParts(chNum, seedObj, defaultCharacters),
      };
    });
  }

  return {
    title,
    premise,
    beginning_arc: beginningArc,
    development_arc: developmentArc,
    climax_arc: climaxArc,
    planned_ending: plannedEnding,
    central_conflict: centralConflict,
    plot_threads: existingThreads,
    chapters,
  };
}

export function validateNovelOutlineDraft(
  draft: NovelOutlineDraft
): NovelOutlineValidationResult {
  const errors: string[] = [];
  if (!draft.premise.trim()) {
    errors.push('ဇာတ်လမ်းအကျဉ်း (Premise) ကို ဖြည့်သွင်းပေးပါ။');
  }
  if (!draft.planned_ending.trim()) {
    errors.push('မျှော်မှန်းထားသော ဇာတ်သိမ်း (Ending) ကို ဖြည့်သွင်းပေးပါ။');
  }
  if (!draft.chapters || draft.chapters.length < 2) {
    errors.push('ဝတ္ထုတစ်ပုဒ်အတွက် အနည်းဆုံး အခန်း (၂) ခန်း လိုအပ်ပါသည်။');
  } else if (draft.chapters.length > 200) {
    errors.push('အခန်းအရေအတွက်သည် အများဆုံး (၂၀၀) ခန်းအထိသာ ခွင့်ပြုပါသည်။');
  } else {
    draft.chapters.forEach((ch, idx) => {
      const num = idx + 1;
      if (!ch.title.trim()) {
        errors.push(`အခန်း (${num}) ၏ ခေါင်းစဉ်ကို ဖြည့်သွင်းပါ။`);
      }
      if (!ch.objective.trim() && !ch.chapter_summary.trim()) {
        errors.push(`အခန်း (${num}) ၏ ရည်ရွယ်ချက် သို့မဟုတ် အနှစ်ချုပ်ကို ဖြည့်သွင်းပါ။`);
      }
    });
  }
  return {
    valid: errors.length === 0,
    errors,
  };
}

function buildFallbackCharactersIfEmpty(
  project: NovelProject,
  draft: NovelOutlineDraft
): CharacterRecord[] {
  if (project.characters.length > 0) {
    return project.characters;
  }

  const profileNames =
    project.my_own_story_config?.characters_config.profiles
      .map((p) => p.name.trim())
      .filter(Boolean) ?? [];
  const chapterCharNames = draft.chapters.flatMap((ch) => ch.characters_involved).filter(Boolean);
  const inputCharNames = splitCommaOrLineList(project.story_input.main_characters || '');

  const uniqueNames = Array.from(
    new Set([...profileNames, ...chapterCharNames, ...inputCharNames])
  ).slice(0, 6);

  if (uniqueNames.length === 0) {
    uniqueNames.push('အဓိကဇာတ်ကောင်');
  }

  const defaultLocName =
    project.world.locations[0]?.name ||
    draft.chapters[0]?.location ||
    project.story_input.setting_and_era ||
    'Main Setting';

  return uniqueNames.map((name, idx) => {
    const profile = project.my_own_story_config?.characters_config.profiles.find(
      (p) => p.name.trim() === name
    );
    return {
      character_id: `CHAR_${String(idx + 1).padStart(3, '0')}`,
      character_name: name,
      identity: {
        age: profile?.age || null,
        role: idx === 0 ? 'Protagonist' : 'Supporting Character',
        appearance: profile?.appearance || '',
        personality: profile?.personality || 'Determined',
        backstory: profile?.background || '',
        speech_pattern: 'Natural Burmese literary voice',
        arc_goal: profile?.goals_motivations || draft.central_conflict || draft.premise,
      },
      current_state: {
        location_id: project.world.locations[0]?.location_id ?? null,
        location_name: defaultLocName,
        physical_condition: 'Healthy',
        emotional_condition: 'Focused',
        knowledge: [],
        relationships: [],
        possessions: [],
        clothing: '',
      },
      state_history: [],
    };
  });
}

function buildFallbackLocationsIfEmpty(
  project: NovelProject,
  draft: NovelOutlineDraft
): LocationRecord[] {
  if (project.world.locations.length > 0) {
    return project.world.locations;
  }
  const names = Array.from(
    new Set([
      ...draft.chapters.map((c) => c.location.trim()).filter(Boolean),
      project.story_input.setting_and_era?.trim() || '',
    ].filter(Boolean))
  ).slice(0, 8);

  if (names.length === 0) {
    return [
      {
        location_id: 'LOC_001',
        name: 'Primary Story Location',
        atmosphere: project.story_bible.tone || 'Dramatic',
        visual_details: '',
        story_significance: 'Main setting',
      },
    ];
  }

  return names.map((name, idx) => ({
    location_id: `LOC_${String(idx + 1).padStart(3, '0')}`,
    name,
    atmosphere: project.story_bible.tone || 'Dramatic',
    visual_details: '',
    story_significance: idx === 0 ? 'Primary setting' : 'Story location',
  }));
}

export function applyNovelOutlineDraftToProject(
  project: NovelProject,
  draft: NovelOutlineDraft,
  options: {
    approve?: boolean;
    sourceTag?: 'USER INPUT' | 'AI GENERATED' | 'DEMO / MOCK DATA';
    aiGenerated?: boolean;
  } = {}
): NovelProject {
  const ts = isoNow();
  let working = structuredClone(project);
  const prevCanon = resolveApprovedBlueprintVersion(working.story_blueprint);

  const resolvedTitle =
    draft.title.trim() ||
    working.project.title?.trim() ||
    working.story_input.title?.trim() ||
    'ခေါင်းစဉ်မတပ်ရသေးသော ဝတ္ထု';
  const resolvedConflict =
    draft.central_conflict.trim() ||
    working.story_bible.central_conflict?.trim() ||
    draft.premise.trim() ||
    'ဇာတ်လမ်းအဓိကပဋိပက္ခ';

  const existingOutlineMap = new Map(
    (working.story_blueprint?.chapter_outlines ?? working.chapter_outline).map((item) => [
      item.chapter_id,
      item,
    ])
  );

  const normalizedOutlines: ChapterOutlineItem[] = draft.chapters.map((ch, idx) => {
    const prev = existingOutlineMap.get(ch.chapter_id);
    const chNum = idx + 1;
    const objective = ch.objective.trim() || ch.chapter_summary.trim();
    const summary = ch.chapter_summary.trim() || objective;
    const chars = ch.characters_involved.map((s) => s.trim()).filter(Boolean);
    const loc = ch.location.trim();
    const plannedParts: PlannedPartBlueprint[] =
      ch.planned_parts.length > 0
        ? ch.planned_parts.map((p, pIdx) => ({
            part_number: pIdx + 1,
            title: p.title.trim() || `အခန်း (${chNum}) · အပိုင်း ${pIdx + 1}`,
            narrative_objective: p.narrative_objective.trim() || objective,
            expected_characters:
              p.expected_characters.length > 0 ? p.expected_characters : chars.slice(0, 3),
            location_id: p.location_id ?? null,
          }))
        : buildDefaultPlannedParts(chNum, objective, chars);

    return {
      ...(prev ?? {}),
      chapter_id: ch.chapter_id,
      chapter_number: chNum,
      title: ch.title.trim() || `အခန်း (${chNum})`,
      objective,
      chapter_summary: summary,
      characters_involved: chars,
      location: loc,
      locations_used: loc ? [loc] : prev?.locations_used ?? [],
      conflict: ch.conflict.trim() || resolvedConflict,
      key_turning_point: ch.key_turning_point.trim() || objective,
      ending_hook_or_transition: ch.ending_hook_or_transition.trim(),
      estimated_parts_count: plannedParts.length,
      planned_parts: plannedParts,
      status: prev?.status ?? 'not_started',
      approval_status: options.approve ? 'approved' : prev?.approval_status ?? 'not_required',
    };
  });

  const nextPlotThreads: PlotThread[] = draft.plot_threads
    .filter((t) => t.title.trim() || t.description.trim())
    .map((t, idx) => {
      const existing = working.story_memory.active_plot_threads.find(
        (pt) => pt.thread_id === t.thread_id
      );
      return {
        thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
        title: t.title.trim() || `ဇာတ်လမ်းလမ်းကြောင်း (${idx + 1})`,
        description: t.description.trim() || t.title.trim(),
        introduced_in: existing?.introduced_in ?? { chapter_id: null, part_id: null },
        status: 'active',
        last_updated_at: ts,
        planned_resolution: t.planned_resolution.trim(),
        resolution_reference: existing?.resolution_reference ?? null,
      };
    });

  // Preserve verified approved Canon (BVER_001) untouched when Step 1.5 saves/generates a working draft
  if (!options.approve && prevCanon && working.story_blueprint) {
    const prevBp = structuredClone(working.story_blueprint);
    const nextVersionNum = (prevBp.current_version_number || 1) + 1;
    const usedSet = new Set(working.used_ids);
    for (const v of prevBp.versions) {
      if (v.version_id) usedSet.add(v.version_id);
    }
    let counter = 1;
    while (usedSet.has(`BVER_${String(counter).padStart(3, '0')}`)) {
      counter += 1;
    }
    const nextVerId = `BVER_${String(counter).padStart(3, '0')}`;
    working.used_ids.push(nextVerId);

    const draftMainInfo = {
      ...prevBp.main_story_info,
      title: resolvedTitle,
      premise: draft.premise.trim(),
    };
    const draftStructure = {
      ...prevBp.story_structure,
      opening_hook: draft.beginning_arc.trim() || prevBp.story_structure.opening_hook,
      inciting_incident: draft.beginning_arc.trim() || prevBp.story_structure.inciting_incident,
      rising_action: draft.development_arc.trim() || prevBp.story_structure.rising_action,
      climax: draft.climax_arc.trim() || prevBp.story_structure.climax,
      resolution: draft.planned_ending.trim(),
    };
    const draftPlot = {
      ...prevBp.plot_architecture,
      central_conflict: resolvedConflict,
      main_plot: draft.premise.trim(),
      subplots: nextPlotThreads.map((t) => ({
        subplot_id: t.thread_id,
        title: t.title,
        description: t.description,
        resolution_target: t.planned_resolution,
      })),
    };
    const draftEnding = {
      ...prevBp.ending_architecture,
      planned_ending: draft.planned_ending.trim(),
      climax_payoff: draft.climax_arc.trim() || prevBp.ending_architecture.climax_payoff,
    };
    const versionedOutlines = normalizedOutlines.map((co) => ({
      ...co,
      blueprint_version: nextVersionNum,
    }));

    const versionPayload = {
      main_story_info: structuredClone(draftMainInfo),
      story_structure: structuredClone(draftStructure),
      character_architecture: structuredClone(prevBp.character_architecture),
      world_building: structuredClone(prevBp.world_building),
      plot_architecture: structuredClone(draftPlot),
      ending_architecture: structuredClone(draftEnding),
      chapter_outlines: structuredClone(versionedOutlines),
    };

    const updatedBlueprint: StoryBlueprintRecord = {
      ...prevBp,
      current_version_number: nextVersionNum,
      approved_version_id: prevCanon.version_id,
      approved_version_number: prevCanon.version_number,
      approved_content_hash: prevCanon.content_hash,
      approved_at: prevBp.approved_at,
      status: 'needs_revision',
      source_tag: options.sourceTag ?? prevBp.source_tag,
      updated_at: ts,
      main_story_info: draftMainInfo,
      story_structure: draftStructure,
      plot_architecture: draftPlot,
      ending_architecture: draftEnding,
      chapter_outlines: versionedOutlines,
      versions: [
        ...prevBp.versions,
        {
          version_id: nextVerId,
          version_number: nextVersionNum,
          created_at: ts,
          action: 'edited',
          reason: 'Updated Step 1.5 Macro Outline draft (Canon preserved)',
          status: 'needs_revision',
          content_hash: computeBlueprintContentHash(versionPayload),
          ...versionPayload,
        },
      ],
    };

    working = syncBlueprintToProjectCore(working, updatedBlueprint);
    working.story_input = {
      ...working.story_input,
      target_chapters: Math.max(1, normalizedOutlines.length),
    };
    working.workflow.current_stage = 'chapter_outline_review';
    working.workflow.approval_status = 'pending_user_approval';
    working.project.updated_at = ts;
    if (options.aiGenerated) {
      const revEntry: RevisionHistoryEntry = {
        revision_id: nextOutlineRevisionId(working),
        timestamp: ts,
        target_type: 'chapter_outline',
        target_id: updatedBlueprint.blueprint_id,
        version_id: nextVerId,
        action: 'OUTLINE_GENERATED',
        reason: 'Generated Story Outline via AI (Step 1.5)',
      };
      working.revision_history = [...(working.revision_history ?? []), revEntry];
    }
    return working;
  }

  working.project.title = resolvedTitle;
  working.project.updated_at = ts;
  working.story_input = {
    ...working.story_input,
    title: resolvedTitle,
    raw_idea: working.story_input.raw_idea.trim() || draft.premise.trim(),
    central_conflict: working.story_input.central_conflict.trim() || resolvedConflict,
    planned_ending: draft.planned_ending.trim() || working.story_input.planned_ending,
    target_chapters: Math.max(1, draft.chapters.length),
  };

  working.story_bible = {
    ...working.story_bible,
    status: options.approve ? 'approved' : 'draft',
    premise: draft.premise.trim(),
    central_conflict: resolvedConflict,
    beginning_arc: draft.beginning_arc.trim(),
    development_arc: draft.development_arc.trim(),
    climax_arc: draft.climax_arc.trim(),
    planned_ending: draft.planned_ending.trim(),
    approved_at: options.approve ? ts : working.story_bible.approved_at,
  };

  working.characters = buildFallbackCharactersIfEmpty(working, draft);
  working.world = {
    ...working.world,
    status: options.approve ? 'approved' : working.world.status,
    era_and_geography:
      working.world.era_and_geography ||
      draft.chapters[0]?.location ||
      working.story_input.setting_and_era ||
      '',
    locations: buildFallbackLocationsIfEmpty(working, draft),
  };

  working.chapter_outline = normalizedOutlines;

  working.story_memory = {
    ...working.story_memory,
    active_plot_threads: nextPlotThreads,
  };

  const baseBlueprint = buildBlueprintFromProjectFields(working, {
    chapter_outlines: normalizedOutlines,
    source_tag: options.sourceTag ?? working.story_blueprint?.source_tag ?? 'USER INPUT',
  });

  const updatedBlueprint: StoryBlueprintRecord = {
    ...baseBlueprint,
    main_story_info: {
      ...baseBlueprint.main_story_info,
      title: resolvedTitle,
      premise: draft.premise.trim(),
    },
    story_structure: {
      ...baseBlueprint.story_structure,
      opening_hook: draft.beginning_arc.trim() || baseBlueprint.story_structure.opening_hook,
      inciting_incident: draft.beginning_arc.trim() || baseBlueprint.story_structure.inciting_incident,
      rising_action: draft.development_arc.trim() || baseBlueprint.story_structure.rising_action,
      climax: draft.climax_arc.trim() || baseBlueprint.story_structure.climax,
      resolution: draft.planned_ending.trim(),
    },
    plot_architecture: {
      ...baseBlueprint.plot_architecture,
      central_conflict: resolvedConflict,
      main_plot: draft.premise.trim(),
      subplots: nextPlotThreads.map((t) => ({
        subplot_id: t.thread_id,
        title: t.title,
        description: t.description,
        resolution_target: t.planned_resolution,
      })),
    },
    ending_architecture: {
      ...baseBlueprint.ending_architecture,
      planned_ending: draft.planned_ending.trim(),
      climax_payoff: draft.climax_arc.trim() || baseBlueprint.ending_architecture.climax_payoff,
    },
    chapter_outlines: normalizedOutlines,
    updated_at: ts,
  };

  working = syncBlueprintToProjectCore(working, updatedBlueprint);

  if (options.approve) {
    working = approveStoryBlueprintTransaction(
      working,
      'User approved Novel Outline & Story Arc prior to Chapter 1 generation.'
    );
    // Preserve exact user-edited beginning/development/climax fields cleanly
    working.story_bible.beginning_arc = draft.beginning_arc.trim();
    working.story_bible.development_arc = draft.development_arc.trim();
    working.story_bible.climax_arc = draft.climax_arc.trim();
    working.story_bible.planned_ending = draft.planned_ending.trim();
    working.story_bible.central_conflict = resolvedConflict;
    return working;
  }

  working.workflow.current_stage = 'chapter_outline_review';
  working.workflow.approval_status = 'pending_user_approval';
  if (options.aiGenerated) {
    const revEntry: RevisionHistoryEntry = {
      revision_id: nextOutlineRevisionId(working),
      timestamp: ts,
      target_type: 'chapter_outline',
      target_id: updatedBlueprint.blueprint_id,
      version_id: null,
      action: 'OUTLINE_GENERATED',
      reason: 'Generated Story Outline via AI (Step 1.5)',
    };
    working.revision_history = [...(working.revision_history ?? []), revEntry];
  }
  return working;
}

export interface Page01ToOutlineOptions {
  topicHint?: string;
  inputMode?: StoryCreationMode;
  selectedIdeaId?: string;
  storyInput?: StoryInputForm;
  myOwnStoryConfig?: MyOwnStoryConfig;
  visualStyleConfig?: VisualStyleConfig;
  chatgptImport?: ChatGptImportRecord | null;
}

export function mergePage01OptionsIntoProject(
  project: NovelProject,
  options?: Page01ToOutlineOptions
): NovelProject {
  const ts = isoNow();
  const next = structuredClone(project);
  if (!options) {
    next.project.updated_at = ts;
    return next;
  }

  if (options.inputMode) {
    next.story_creation_mode = options.inputMode;
  }
  if (options.selectedIdeaId !== undefined) {
    next.selected_idea_id = options.selectedIdeaId || null;
  }
  if (options.storyInput) {
    next.story_input = {
      ...next.story_input,
      ...options.storyInput,
    };
    const nextTitle = options.storyInput.title.trim();
    if (nextTitle) {
      next.project.title = nextTitle;
    }
    const nextGenres = options.storyInput.genre
      .split(/[,\n]/)
      .map((g) => g.trim())
      .filter(Boolean);
    if (nextGenres.length > 0) {
      next.project.genre = nextGenres;
    }
  }
  if (options.myOwnStoryConfig) {
    next.my_own_story_config = structuredClone(options.myOwnStoryConfig);
    next.writing_preferences = extractWritingPreferences(
      next.my_own_story_config,
      next.story_input
    );
    const wc = next.my_own_story_config.writing_structure?.chapter_word_count;
    if (typeof wc === 'number' && Number.isFinite(wc) && wc > 0) {
      next.generation_budget_settings = normalizeGenerationBudgetSettings({
        ...(next.generation_budget_settings ?? {}),
        target_chapter_length_words: Math.max(300, Math.min(10000, Math.round(wc))),
      });
    }
  } else if (options.storyInput && next.my_own_story_config) {
    next.writing_preferences = extractWritingPreferences(
      next.my_own_story_config,
      next.story_input
    );
  }
  if (options.visualStyleConfig) {
    next.visualStyleConfig = normalizeVisualStyleConfig({
      ...options.visualStyleConfig,
      updated_at: ts,
    });
  }
  if (options.chatgptImport !== undefined) {
    next.chatgpt_import = options.chatgptImport;
  }
  next.project.updated_at = ts;
  return next;
}

export function finalizeApprovedOutlineForPage02(project: NovelProject): NovelProject {
  const ts = isoNow();
  const next = structuredClone(project);

  const existingArch: TwoStageProcessRecord = next.process_architecture ?? {
    process_01_status: 'in_progress',
    process_01_approved_at: null,
    process_02_entry_mode: 'awaiting_approved_novel',
    process_02_source_snapshot: null,
    process_02_unlocked_at: null,
    last_synced_at: null,
    process_01_run: createDefaultProcessExecutionState('process_01', ts),
    process_02_run: createDefaultProcessExecutionState('process_02', ts),
  };

  const baseRun =
    existingArch.process_01_run ?? createDefaultProcessExecutionState('process_01', ts);

  const readyStages: ProcessExecutionState['stages'] = baseRun.stages.map((st) => {
    if (st.stage_number <= 3) {
      return {
        ...st,
        status: 'completed',
        detail:
          st.stage_number === 3
            ? `Story Outline (${next.chapter_outline.length} ခန်း) အတည်ပြုပြီး — အခန်း (၁) စတင်ရေးသားရန် အသင့်`
            : 'Completed prior to Story Outline approval',
        timestamp: ts,
      };
    }
    return {
      ...st,
      status: 'pending',
      detail: 'Waiting for chapter generation',
    };
  });

  const updatedRun: ProcessExecutionState = {
    ...baseRun,
    status: 'IDLE',
    progress_percent: 40,
    current_stage_id: 'building_story_structure',
    current_stage_number: 3,
    last_completed_stage_id: 'building_story_structure',
    current_task: 'Story Outline နှင့် Blueprint အတည်ပြုပြီး — အခန်း (၁) စတင်ရေးသားရန် အသင့်',
    completed_at: null,
    error_message: null,
    stages: readyStages,
  };

  next.process_architecture = {
    ...existingArch,
    process_01_status: 'in_progress',
    process_01_approved_at: null,
    last_synced_at: ts,
    process_01_run: updatedRun,
  };
  next.workflow.current_stage = 'ready_to_write';
  next.workflow.approval_status = 'approved';
  next.workflow.architecture_approved = true;
  next.workflow.outline_approved = true;
  next.workflow.generation_status = 'idle';
  next.active_job = null;
  next.project.updated_at = ts;

  return next;
}

