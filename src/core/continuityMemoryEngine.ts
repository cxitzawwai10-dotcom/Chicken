import { resolveApprovedBlueprintVersion } from './blueprintHash';
import type {
  CharacterMemoryStateEntry,
  ContinuityIssue,
  ContinuityMemorySnapshot,
  ContinuityReport,
  LocationMemoryEntry,
  MemoryUpdateProposal,
  NovelProject,
  ObjectMemoryEntry,
  QualityReport,
  TimelineMemoryEntry,
} from './types';

function isoNow(): string {
  return new Date().toISOString();
}


function findCharacterByIdOrUniqueName<T>(
  entries: T[],
  characterId: string | null | undefined,
  characterName: string | null | undefined,
  getId: (entry: T) => string,
  getName: (entry: T) => string
): T | undefined {
  if (characterId) return entries.find((entry) => getId(entry) === characterId);
  const normalizedName = characterName?.trim() ?? '';
  if (!normalizedName) return undefined;
  const matches = entries.filter((entry) => getName(entry).trim() === normalizedName);
  return matches.length === 1 ? matches[0] : undefined;
}

function nextUniqueId(project: NovelProject, prefix: string): string {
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

export function initializeContinuityMemoryFromBlueprint(project: NovelProject): NovelProject {
  const next = structuredClone(project);
  const verifiedCanon = resolveApprovedBlueprintVersion(next.story_blueprint);
  // Draft Blueprint content is never a source for canonical Continuity Memory.
  if (!verifiedCanon) return next;
  const bpSource = verifiedCanon;

  const existingCharMem = next.story_memory.character_memory ?? [];
  const findExistingCharMem = (charId: string, name: string) =>
    findCharacterByIdOrUniqueName(existingCharMem, charId, name, (m) => m.character_id, (m) => m.name);

  const rawCharEntries: CharacterMemoryStateEntry[] = (
    bpSource?.character_architecture?.length
      ? bpSource.character_architecture.map((ca) => {
          const prevMem = findExistingCharMem(ca.character_id, ca.name);
          const baseChar = findCharacterByIdOrUniqueName(
            next.characters,
            ca.character_id,
            ca.name,
            (character) => character.character_id,
            (character) => character.character_name
          );
          if (prevMem) {
            // Additive merge: preserve runtime deltas (location, physical, emotional, secrets, possessions, status)
            const mergedRels = [...prevMem.relationships_state];
            for (const r of ca.relationships) {
              const hasRel = mergedRels.some(
                (er) =>
                  er.target_character_id === r.target_character_id ||
                  er.target_character_name === r.target_name
              );
              if (!hasRel) {
                mergedRels.push({
                  target_character_id: r.target_character_id,
                  target_character_name: r.target_name,
                  relation_type: r.dynamic,
                  dynamic_notes: r.dynamic,
                });
              }
            }
            return {
              ...prevMem,
              character_id: ca.character_id,
              name: ca.name,
              relationships_state: mergedRels,
            };
          }
          return {
            character_id: ca.character_id,
            name: ca.name,
            status: 'alive' as const,
            current_location:
              baseChar?.current_state.location_name ||
              bpSource.world_building.setting_and_era ||
              'Unspecified',
            emotional_state: baseChar?.current_state.emotional_condition || 'Initial baseline',
            physical_state: baseChar?.current_state.physical_condition || 'Healthy',
            known_secrets_facts: [...(baseChar?.current_state.knowledge ?? [])],
            possessions: [...(baseChar?.current_state.possessions ?? [])],
            relationships_state: ca.relationships.map((r) => ({
              target_character_id: r.target_character_id,
              target_character_name: r.target_name,
              relation_type: r.dynamic,
              dynamic_notes: r.dynamic,
            })),
            last_updated_chapter_id: null,
            last_updated_chapter_number: null,
          };
        })
      : next.characters.map((c) => {
          const prevMem = findExistingCharMem(c.character_id, c.character_name);
          if (prevMem) {
            return {
              ...prevMem,
              character_id: c.character_id,
              name: c.character_name,
            };
          }
          return {
            character_id: c.character_id,
            name: c.character_name,
            status: 'alive' as const,
            current_location: c.current_state.location_name || 'Unspecified',
            emotional_state: c.current_state.emotional_condition || 'Initial baseline',
            physical_state: c.current_state.physical_condition || 'Healthy',
            known_secrets_facts: [...c.current_state.knowledge],
            possessions: [...c.current_state.possessions],
            relationships_state: structuredClone(c.current_state.relationships),
            last_updated_chapter_id: null,
            last_updated_chapter_number: null,
          };
        })
  );

  // Preserve any additional runtime characters added during approved chapters that aren't in Blueprint
  const seenCharIds = new Set(rawCharEntries.map((c) => c.character_id));
  const charEntries: CharacterMemoryStateEntry[] = [
    ...rawCharEntries,
    ...existingCharMem.filter((m) => !seenCharIds.has(m.character_id)),
  ];

  const existingLocMem = next.story_memory.location_memory ?? [];
  const locationsSource = bpSource?.world_building.locations ?? next.world.locations;
  const mappedLocs: LocationMemoryEntry[] = locationsSource.map((loc) => {
    const prevLoc = existingLocMem.find(
      (l) => l.location_id === loc.location_id || (loc.name.trim() && l.name.trim() === loc.name.trim())
    );
    if (prevLoc) {
      return {
        ...prevLoc,
        location_id: loc.location_id,
        name: loc.name,
        current_condition:
          prevLoc.last_visited_chapter_id !== null
            ? prevLoc.current_condition
            : loc.atmosphere || loc.visual_details || prevLoc.current_condition,
      };
    }
    return {
      location_id: loc.location_id,
      name: loc.name,
      current_condition: loc.atmosphere || loc.visual_details || 'Initial state',
      discovered_clues: [],
      last_visited_chapter_id: null,
    };
  });
  const seenLocIds = new Set(mappedLocs.map((l) => l.location_id));
  const locationEntries: LocationMemoryEntry[] = [
    ...mappedLocs,
    ...existingLocMem.filter((l) => !seenLocIds.has(l.location_id)),
  ];

  const existingObjMem = next.story_memory.object_memory ?? [];
  const objectsSource = bpSource?.world_building.important_objects ?? next.world.important_objects;
  const mappedObjs: ObjectMemoryEntry[] = objectsSource.map((obj) => {
    const prevObj = existingObjMem.find(
      (o) => o.object_id === obj.object_id || (obj.name.trim() && o.name.trim() === obj.name.trim())
    );
    if (prevObj) {
      return {
        ...prevObj,
        object_id: obj.object_id,
        name: obj.name,
        current_owner:
          prevObj.last_updated_chapter_id !== null ? prevObj.current_owner : obj.current_owner_id,
        current_location:
          prevObj.last_updated_chapter_id !== null
            ? prevObj.current_location
            : obj.current_location_id,
      };
    }
    return {
      object_id: obj.object_id,
      name: obj.name,
      current_owner: obj.current_owner_id,
      current_location: obj.current_location_id,
      status: 'intact' as const,
      last_updated_chapter_id: null,
    };
  });
  const seenObjIds = new Set(mappedObjs.map((o) => o.object_id));
  const objectEntries: ObjectMemoryEntry[] = [
    ...mappedObjs,
    ...existingObjMem.filter((o) => !seenObjIds.has(o.object_id)),
  ];

  next.story_memory = {
    ...next.story_memory,
    character_memory: charEntries,
    timeline_memory: next.story_memory.timeline_memory ?? [],
    location_memory: locationEntries,
    object_memory: objectEntries,
    continuity_snapshots: next.story_memory.continuity_snapshots ?? [],
  };

  return next;
}


function normalizeCanonEvidence(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/[\\p{P}\\p{S}]+/gu, ' ').replace(/\\s+/g, ' ').trim();
}

function tokenizeCanonEvidence(value: string): string[] {
  return normalizeCanonEvidence(value)
    .split(' ')
    .filter((token) => token.length > 1 && !/^(the|and|for|with|from|that|this|into|was|were|has|had|their|there|then|when|where|while|after|before|during|about|over|under|သူ|သည်|ကို|မှာ|နှင့်|ပြီး|သော|၏)$/.test(token));
}

/** Conservative structured-event grounding: require multiple meaningful canon terms, not a generic keyword. */
function isStoryEventSupportedByApprovedCanon(
  eventDescription: string,
  approvedBlueprint: NonNullable<ReturnType<typeof resolveApprovedBlueprintVersion>>
): boolean {
  const eventTokens = [...new Set(tokenizeCanonEvidence(eventDescription))];
  if (eventTokens.length < 2) return false;
  const outlineEvidence = approvedBlueprint.chapter_outlines.flatMap((outline) => [
    outline.title,
    outline.objective,
    outline.key_turning_point,
    outline.chapter_summary ?? '',
    outline.purpose_in_story ?? '',
    ...(outline.key_events ?? []),
    ...(outline.important_scenes ?? []),
    ...(outline.new_information_revealed ?? []),
    ...(outline.foreshadowing ?? []),
    outline.ending_hook_or_transition ?? '',
    outline.location ?? '',
    ...(outline.locations_used ?? []),
    outline.conflict ?? '',
    ...(outline.characters_involved ?? []),
  ]);
  const canonEvidence = [
    approvedBlueprint.main_story_info.title,
        approvedBlueprint.main_story_info.premise,
    approvedBlueprint.plot_architecture.central_conflict,
    approvedBlueprint.plot_architecture.main_plot,
    approvedBlueprint.story_structure.opening_hook,
    approvedBlueprint.story_structure.inciting_incident,
    approvedBlueprint.story_structure.first_turning_point,
    approvedBlueprint.story_structure.rising_action,
    approvedBlueprint.story_structure.midpoint_shift,
    approvedBlueprint.story_structure.complications_escalation,
    approvedBlueprint.story_structure.crisis ?? '',
    approvedBlueprint.story_structure.dark_night_all_is_lost,
    approvedBlueprint.story_structure.climax,
    approvedBlueprint.story_structure.resolution,
    ...approvedBlueprint.plot_architecture.major_twists,
    ...approvedBlueprint.plot_architecture.foreshadowing_seeds,
    ...approvedBlueprint.plot_architecture.mystery_payoffs,
    approvedBlueprint.ending_architecture.planned_ending,
    ...outlineEvidence,
  ].join(' ');
  const canonTokens = new Set(tokenizeCanonEvidence(canonEvidence));
  const overlap = eventTokens.filter((token) => canonTokens.has(token)).length;
  return overlap >= 2 && overlap / eventTokens.length >= 0.35;
}

export function validateChapterContinuityAgainstMemory(
  project: NovelProject,
  chapterId: string,
  proseText: string,
  proposal?: MemoryUpdateProposal | null,
  existingIssues: ContinuityIssue[] = []
): {
  continuityReport: ContinuityReport;
  qualityCheckPassed: boolean;
  warnings: string[];
} {
  const issues: ContinuityIssue[] = existingIssues.map((i) => ({ ...i }));
  const warnings: string[] = [];
  const trimmed = proseText.trim();
  const timestamp = isoNow();

  const approvedBlueprint = resolveApprovedBlueprintVersion(project.story_blueprint);
  const outline =
    approvedBlueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    (!project.story_blueprint
      ? project.chapter_outline.find((c) => c.chapter_id === chapterId)
      : undefined);
  const targetChapterNumber =
    outline?.chapter_number ??
    project.chapters.find((chapter) => chapter.chapter_id === chapterId)?.chapter_number ??
    1;
  const approvedChapterNumbers = new Map(
    project.chapters
      .filter((chapter) => {
        if (chapter.approval_status !== 'approved') return false;
        if (!approvedBlueprint) return !project.story_blueprint;
        return (
          chapter.chapter_lifecycle_status === 'APPROVED' &&
          chapter.explicitly_approved_by_user === true &&
          Boolean(chapter.approved_version_id) &&
          chapter.source_blueprint_version === approvedBlueprint.version_number &&
          chapter.source_blueprint_version_id === approvedBlueprint.version_id &&
          chapter.source_blueprint_hash === approvedBlueprint.content_hash
        );
      })
      .map((chapter) => [chapter.chapter_id, chapter.chapter_number] as const)
  );
  const approvedChapterNumberSet = new Set(approvedChapterNumbers.values());

  const isChatGptImport =
    project.story_creation_mode === 'chatgpt_assistant' ||
    project.chatgpt_import?.confirmation_status === 'confirmed';

  if (trimmed.length < 60) {
    issues.push({
      issue_id: `CONT_LEN_${chapterId}`,
      severity: 'CRITICAL',
      category: 'Prose Completeness',
      description: `Chapter prose is too short (${trimmed.length} chars) and resembles a placeholder/truncated output instead of a complete Burmese chapter.`,
      suggested_fix: 'Regenerate or expand the chapter into full literary Burmese prose.',
      resolved: false,
    });
  } else if (trimmed.length < 180 && !isChatGptImport) {
    issues.push({
      issue_id: `CONT_LEN_SHORT_${chapterId}`,
      severity: 'MAJOR',
      category: 'Prose Completeness',
      description: `Chapter prose is concise (${trimmed.length} chars); consider expanding literary detail before final release.`,
      suggested_fix: 'Use AI Revise or Edit to enrich scene details if desired.',
      resolved: false,
    });
  }

  // Only use approved state that existed before the target chapter. Future and unapproved
  // chapter updates must never create false continuity conflicts in an earlier chapter.
  const allCharacterMemory = project.story_memory.character_memory ?? [];
  const charMemory = allCharacterMemory.filter((memory) => {
    if (!approvedBlueprint) return !project.story_blueprint; // Only legacy projects without a Blueprint may use legacy memory.
    const hasUpdateReference =
      Boolean(memory.last_updated_chapter_id) || memory.last_updated_chapter_number !== null;
    if (!hasUpdateReference) return true;
    const updatedChapterNumber = memory.last_updated_chapter_id
      ? approvedChapterNumbers.get(memory.last_updated_chapter_id)
      : memory.last_updated_chapter_number;
    return (
      updatedChapterNumber !== undefined &&
      updatedChapterNumber !== null &&
      approvedChapterNumberSet.has(updatedChapterNumber) &&
      updatedChapterNumber < targetChapterNumber
    );
  });

  // Check deceased characters not acting alive unless explicitly flashback/memory
  const isFlashback = /အတိတ်|ပြန်ပြောင်း|အမှတ်ရ|flashback|memory/i.test(trimmed);
  for (const cm of charMemory) {
    if (cm.status === 'deceased' && cm.name.trim()) {
      const escapedName = cm.name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const speechPattern = new RegExp(`${escapedName}[^\\n]{0,40}(ပြော|မေး|ရယ်|လျှောက်|ကြည့်|ကိုင်)`);
      if (speechPattern.test(trimmed) && !isFlashback) {
        issues.push({
          issue_id: `CONT_DEAD_${cm.character_id}_${chapterId}`,
          severity: 'CRITICAL',
          category: 'Character State / Mortality',
          description: `Deceased character "${cm.name}" appears performing live physical action or dialogue outside a flashback.`,
          suggested_fix: `Remove live actions for "${cm.name}" or clearly frame the passage as a memory/flashback.`,
          resolved: false,
        });
      }
    }
  }

  // Check era / world-rule anachronisms (e.g., pre-2000 setting mentioning smartphone/wifi/instagram)
  const canonicalWorld = approvedBlueprint?.world_building;
  const legacyWorld = project.story_blueprint ? null : project.world;
  const rulesText = (canonicalWorld?.rules_and_constraints ?? legacyWorld?.rules ?? [])
    .map((r) => `${r.title} ${r.description}`)
    .join(' ')
    .toLowerCase();
  const eraText = `${canonicalWorld?.setting_and_era ?? legacyWorld?.era_and_geography ?? ''}`.toLowerCase();
  const forbidsModernTechnology =
    /modern technology|ခေတ်မီနည်းပညာ|ခေတ်ကာလနှင့် မကိုက်ညီသော နည်းပညာ/i.test(rulesText);
  const forbidsSmartphones =
    eraText.includes('199') ||
    eraText.includes('၁၉၉') ||
    eraText.includes('198') ||
    eraText.includes('၁၉၈') ||
    rulesText.includes('စမတ်ဖုန်း') ||
    rulesText.includes('smartphone') ||
    forbidsModernTechnology;

  if (forbidsSmartphones && /(စမတ်ဖုန်း|smartphone|wifi|instagram|tiktok)/i.test(trimmed)) {
    issues.push({
      issue_id: `CONT_ERA_${chapterId}`,
      severity: 'CRITICAL',
      category: 'World Rules / Era',
      description: 'Prose mentions modern digital technology (smartphone/social media) violating the established historical world rule.',
      suggested_fix: 'Replace modern digital references with period-accurate technology (landline, film, telegraph, letter).',
      resolved: false,
    });
  }


  // Structured chapter proposals must stay grounded in the immutable approved Blueprint.
  // Never use mutable draft fields or runtime memory to expand the canonical location set.
  if (proposal && approvedBlueprint) {
    const canonicalLocations = approvedBlueprint.world_building.locations ?? [];
    const locationById = new Map(canonicalLocations.map((location) => [location.location_id, location]));
    const canonicalLocationNames = new Set(
      canonicalLocations.map((location) => normalizeCanonEvidence(location.name))
    );
    const isApprovedLocation = (locationId: string | null | undefined, locationName?: string | null) => {
      if (locationId) return locationById.has(locationId);
      const normalizedName = normalizeCanonEvidence(locationName ?? '');
      return Boolean(normalizedName && canonicalLocationNames.has(normalizedName));
    };

    for (const location of proposal.location_changes) {
      if (!isApprovedLocation(location.location_id, location.name)) {
        issues.push({
          issue_id: `CONT_CANON_LOCATION_${chapterId}_${location.location_id || normalizeCanonEvidence(location.name).replace(/\\s+/g, '_') || 'UNKNOWN'}`,
          severity: 'CRITICAL',
          category: 'Story Canon / Unsupported Location',
          description: `Proposed location "${location.name || location.location_id || 'Unknown'}" is not present in the approved Blueprint canon.`,
          suggested_fix: 'Use an existing approved Blueprint location, or revise and explicitly approve the Blueprint before introducing a new canonical location.',
          resolved: false,
        });
      }
    }

    for (const character of proposal.character_changes) {
      if ((character.location_id || character.location_name) &&
          !isApprovedLocation(character.location_id, character.location_name)) {
        issues.push({
          issue_id: `CONT_CANON_CHARACTER_LOCATION_${chapterId}_${character.character_id}`,
          severity: 'CRITICAL',
          category: 'Story Canon / Unsupported Location',
          description: `Character "${character.character_name}" is assigned to a location absent from the approved Blueprint canon.`,
          suggested_fix: 'Assign the character to an approved Blueprint location; do not create a new location through a chapter state proposal.',
          resolved: false,
        });
      }
    }

    for (const event of proposal.timeline_events) {
      if (event.location_id && !locationById.has(event.location_id)) {
        issues.push({
          issue_id: `CONT_CANON_EVENT_LOCATION_${chapterId}_${event.event_id}`,
          severity: 'CRITICAL',
          category: 'Story Canon / Unsupported Location',
          description: `Timeline event "${event.event_description}" references a location ID absent from the approved Blueprint canon.`,
          suggested_fix: 'Reference an approved Blueprint location ID or revise and approve the Blueprint before adding the location.',
          resolved: false,
        });
      }
      if (!isStoryEventSupportedByApprovedCanon(event.event_description, approvedBlueprint)) {
        issues.push({
          issue_id: `CONT_CANON_EVENT_${chapterId}_${event.event_id}`,
          severity: 'CRITICAL',
          category: 'Story Canon / Unsupported Story Event',
          description: `Timeline event "${event.event_description}" has no sufficient textual support in the approved Blueprint plot architecture or chapter outlines.`,
          suggested_fix: 'Remove the unsupported event or align it with an event, turning point, or plot element explicitly recorded in the approved Blueprint.',
          resolved: false,
        });
      }
    }
  }

  // Check proposal object ownership / character presence plausibility
  if (proposal) {
    for (const cc of proposal.character_changes) {
      const knownDead = findCharacterByIdOrUniqueName(
        charMemory,
        cc.character_id,
        cc.character_name,
        (memory) => memory.character_id,
        (memory) => memory.name
      );
      if (knownDead && cc.physical_condition && !/deceased|dead|သေဆုံး/i.test(cc.physical_condition)) {
        warnings.push(
          `Character "${knownDead.name}" is marked deceased in Continuity Memory; verify proposed state update.`
        );
      }
    }
  }

  if (outline && outline.key_turning_point && trimmed.length >= 180) {
    const firstToken = outline.key_turning_point.trim().slice(0, 6);
    if (firstToken && !trimmed.includes(firstToken)) {
      warnings.push(
        `Verify that Chapter ${outline.chapter_number}'s planned turning point ("${outline.key_turning_point}") is sufficiently realized.`
      );
    }
  }

  const hasCritical = issues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
  const hasAny = issues.some((i) => !i.resolved);

  return {
    continuityReport: {
      status: hasCritical ? 'blocked_critical' : hasAny ? 'needs_revision' : 'passed',
      checked_at: timestamp,
      issues,
    },
    qualityCheckPassed: !hasCritical && trimmed.length >= (isChatGptImport ? 60 : 120),
    warnings,
  };
}

export function buildDefaultQualityReportForChapter(
  proseText: string,
  continuityReport: ContinuityReport,
  custom?: Partial<QualityReport> | null
): QualityReport {
  const trimmed = proseText.trim();
  const hasCritical = continuityReport.issues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
  const baseScore =
    typeof custom?.score === 'number'
      ? Math.max(0, Math.min(100, Math.round(custom.score)))
      : hasCritical
      ? 45
      : trimmed.length >= 600
      ? 90
      : trimmed.length >= 180
      ? 80
      : trimmed.length >= 60
      ? 75
      : 48;

  return {
    score: baseScore,
    status: 'evaluated',
    overall_result:
      custom?.overall_result ||
      (hasCritical ? 'NEEDS_REVISION (CRITICAL CONTINUITY CONFLICT)' : baseScore >= 75 ? 'GOOD' : 'NEEDS_EXPANSION'),
    strengths:
      custom?.strengths && custom.strengths.length > 0
        ? custom.strengths
        : ['မြန်မာဝတ္ထုစာပေ အရေးအသား စီးဆင်းမှု ကောင်းမွန်ခြင်း'],
    weaknesses: custom?.weaknesses ?? [],
    required_corrections:
      custom?.required_corrections && custom.required_corrections.length > 0
        ? custom.required_corrections
        : hasCritical
        ? continuityReport.issues.filter((i) => i.severity === 'CRITICAL').map((i) => i.suggested_fix)
        : [],
    optional_improvements: custom?.optional_improvements ?? [],
  };
}

/**
 * Commits an explicitly APPROVED chapter's state changes into Continuity Memory
 * and saves an immutable ContinuityMemorySnapshot.
 * MUST NEVER be called for draft, rejected, cancelled, or failed chapters.
 */
export function commitChapterToContinuityMemory(
  project: NovelProject,
  chapterId: string,
  proposal: MemoryUpdateProposal,
  chapterSummary: string,
  chapterEnding: string
): NovelProject {
  const approvalCandidate = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!approvalCandidate) {
    throw new Error(`Chapter ${chapterId} not found for Continuity Memory commit.`);
  }
  if (
    approvalCandidate.approval_status !== 'approved' ||
    approvalCandidate.chapter_lifecycle_status !== 'APPROVED' ||
    approvalCandidate.explicitly_approved_by_user !== true ||
    !approvalCandidate.approved_version_id
  ) {
    throw new Error(`Chapter ${chapterId} must be explicitly approved before Continuity Memory can be committed.`);
  }
  const approvedBlueprint = resolveApprovedBlueprintVersion(project.story_blueprint);
  if (
    !approvedBlueprint ||
    approvalCandidate.source_blueprint_version !== approvedBlueprint.version_number ||
    approvalCandidate.source_blueprint_version_id !== approvedBlueprint.version_id ||
    approvalCandidate.source_blueprint_hash !== approvedBlueprint.content_hash
  ) {
    throw new Error(`Chapter ${chapterId} does not match the currently approved Blueprint canon; Continuity Memory commit was blocked.`);
  }
  let next = initializeContinuityMemoryFromBlueprint(project);
  const timestamp = isoNow();
  const chapter = next.chapters.find((c) => c.chapter_id === chapterId)!;

  const charMem = [...(next.story_memory.character_memory ?? [])];
  const timelineMem = [...(next.story_memory.timeline_memory ?? [])];
  const locMem = [...(next.story_memory.location_memory ?? [])];
  const objMem = [...(next.story_memory.object_memory ?? [])];

  // 1. Permanent facts
  for (const factText of proposal.new_facts) {
    if (factText.trim() && !next.story_memory.permanent_facts.some((f) => f.fact === factText)) {
      next.story_memory.permanent_facts.push({
        fact_id: nextUniqueId(next, 'FACT'),
        fact: factText,
        source_stage: `${chapterId}`,
        confirmed_at: timestamp,
        provenance: 'approved_part',
      });
    }
  }

  // 2. Character state + structured character_memory
  for (const cc of proposal.character_changes) {
    const legacyChar = findCharacterByIdOrUniqueName(
      next.story_memory.character_states,
      cc.character_id,
      cc.character_name,
      (character) => character.character_id,
      (character) => character.character_name
    );
    if (legacyChar) {
      legacyChar.state_history.push({
        snapshot_id: nextUniqueId(next, 'SNAP'),
        chapter_id: chapterId,
        part_id: null,
        recorded_at: timestamp,
        reason: `Chapter ${chapter.chapter_number} approved commit`,
        state: structuredClone(legacyChar.current_state),
      });
      if (cc.location_id !== null) legacyChar.current_state.location_id = cc.location_id;
      if (cc.location_name) legacyChar.current_state.location_name = cc.location_name;
      if (cc.physical_condition) legacyChar.current_state.physical_condition = cc.physical_condition;
      if (cc.emotional_condition) legacyChar.current_state.emotional_condition = cc.emotional_condition;
      if (cc.clothing) legacyChar.current_state.clothing = cc.clothing;
      for (const k of cc.new_knowledge) {
        if (k && !legacyChar.current_state.knowledge.includes(k)) {
          legacyChar.current_state.knowledge.push(k);
        }
      }
      for (const p of cc.new_possessions) {
        if (p && !legacyChar.current_state.possessions.includes(p)) {
          legacyChar.current_state.possessions.push(p);
        }
      }
      if (cc.removed_possessions.length > 0) {
        legacyChar.current_state.possessions = legacyChar.current_state.possessions.filter(
          (p) => !cc.removed_possessions.includes(p)
        );
      }
      for (const rel of cc.relationship_updates) {
        const idx = legacyChar.current_state.relationships.findIndex(
          (r) => r.target_character_name === rel.target_character_name
        );
        if (idx >= 0) legacyChar.current_state.relationships[idx] = rel;
        else legacyChar.current_state.relationships.push(rel);
      }
    }

    const existingCharacterMemory = findCharacterByIdOrUniqueName(
      charMem,
      cc.character_id,
      cc.character_name,
      (memory) => memory.character_id,
      (memory) => memory.name
    );
    const idx = existingCharacterMemory ? charMem.indexOf(existingCharacterMemory) : -1;
    const isMarkedDeceased = Boolean(
      cc.physical_condition && /\b(deceased|dead)\b|သေဆုံး|ကွယ်လွန်/i.test(cc.physical_condition)
    );
    const isMarkedMissing = Boolean(
      cc.physical_condition && /\bmissing\b|ပျောက်ဆုံး/i.test(cc.physical_condition)
    );

    if (idx >= 0) {
      const existing = charMem[idx];
      const mergedSecrets = [...existing.known_secrets_facts];
      for (const k of cc.new_knowledge) {
        if (k && !mergedSecrets.includes(k)) mergedSecrets.push(k);
      }
      let mergedPossessions = [...existing.possessions];
      for (const p of cc.new_possessions) {
        if (p && !mergedPossessions.includes(p)) mergedPossessions.push(p);
      }
      if (cc.removed_possessions.length > 0) {
        mergedPossessions = mergedPossessions.filter((p) => !cc.removed_possessions.includes(p));
      }
      const mergedRels = [...existing.relationships_state];
      for (const rel of cc.relationship_updates) {
        const rIdx = mergedRels.findIndex(
          (r) => r.target_character_name === rel.target_character_name
        );
        if (rIdx >= 0) mergedRels[rIdx] = rel;
        else mergedRels.push(rel);
      }

      charMem[idx] = {
        ...existing,
        status: isMarkedDeceased ? 'deceased' : isMarkedMissing ? 'missing' : existing.status,
        current_location: cc.location_name || existing.current_location,
        emotional_state: cc.emotional_condition || existing.emotional_state,
        physical_state: cc.physical_condition || existing.physical_state,
        known_secrets_facts: mergedSecrets,
        possessions: mergedPossessions,
        relationships_state: mergedRels,
        last_updated_chapter_id: chapterId,
        last_updated_chapter_number: chapter.chapter_number,
      };
    } else if (cc.character_name) {
      charMem.push({
        character_id: cc.character_id || nextUniqueId(next, 'CHAR'),
        name: cc.character_name,
        status: isMarkedDeceased ? 'deceased' : isMarkedMissing ? 'missing' : 'alive',
        current_location: cc.location_name || 'Unspecified',
        emotional_state: cc.emotional_condition || 'Steady',
        physical_state: cc.physical_condition || 'Healthy',
        known_secrets_facts: [...cc.new_knowledge],
        possessions: [...cc.new_possessions],
        relationships_state: [...cc.relationship_updates],
        last_updated_chapter_id: chapterId,
        last_updated_chapter_number: chapter.chapter_number,
      });
    }

    if (cc.visual_change_note) {
      next.story_memory.visual_continuity.push({
        visual_id: nextUniqueId(next, 'VIS'),
        subject_type: 'character',
        subject_id: cc.character_id || cc.character_name,
        subject_name: cc.character_name,
        description: cc.visual_change_note,
        source_chapter_id: chapterId,
        source_part_id: null,
        updated_at: timestamp,
      });
    }
  }

  // 3. Timeline memory
  for (const evt of proposal.timeline_events) {
    const eventId = evt.event_id || nextUniqueId(next, 'EVENT');
    next.story_memory.timeline.push({
      ...evt,
      event_id: eventId,
      chapter_id: chapterId,
      part_id: null,
      event_status: 'confirmed',
    });
    timelineMem.push({
      timeline_id: eventId,
      chapter_id: chapterId,
      chapter_number: chapter.chapter_number,
      day_time_marker: evt.story_time || `Chapter ${chapter.chapter_number}`,
      elapsed_duration: 'Sequential',
      event_summary: evt.event_description,
      recorded_at: timestamp,
    });
  }

  // 4. Location memory
  for (const lc of proposal.location_changes) {
    const idx = locMem.findIndex(
      (l) => l.location_id === lc.location_id || l.name === lc.name
    );
    const clueSummary = [lc.atmosphere, lc.visual_details].filter(Boolean).join(' · ');
    if (idx >= 0) {
      locMem[idx] = {
        ...locMem[idx],
        current_condition: clueSummary || locMem[idx].current_condition,
        last_visited_chapter_id: chapterId,
      };
    } else if (lc.name) {
      locMem.push({
        location_id: lc.location_id || nextUniqueId(next, 'LOC'),
        name: lc.name,
        current_condition: clueSummary || 'Discovered',
        discovered_clues: [],
        last_visited_chapter_id: chapterId,
      });
    }
  }

  // 5. Object memory
  for (const oc of proposal.object_changes) {
    const idx = objMem.findIndex(
      (o) => o.object_id === oc.object_id || o.name === oc.name
    );
    if (idx >= 0) {
      objMem[idx] = {
        ...objMem[idx],
        current_owner: oc.new_owner_id ?? objMem[idx].current_owner,
        current_location: oc.new_location_id ?? objMem[idx].current_location,
        status: oc.new_owner_id ? 'transferred' : 'discovered',
        last_updated_chapter_id: chapterId,
      };
    } else if (oc.name) {
      objMem.push({
        object_id: oc.object_id || nextUniqueId(next, 'OBJ'),
        name: oc.name,
        current_owner: oc.new_owner_id,
        current_location: oc.new_location_id,
        status: 'discovered',
        last_updated_chapter_id: chapterId,
      });
    }
  }

  // 6. Plot threads
  for (const ptc of proposal.plot_thread_changes) {
    if (ptc.action === 'introduce') {
      next.story_memory.active_plot_threads.push({
        thread_id: ptc.thread_id || nextUniqueId(next, 'THREAD'),
        title: ptc.title,
        description: ptc.description,
        introduced_in: { chapter_id: chapterId, part_id: null },
        status: 'active',
        last_updated_at: timestamp,
        last_updated_chapter_id: chapterId,
        last_updated_part_id: null,
        planned_resolution: ptc.planned_resolution ?? '',
        resolution_reference: null,
      });
    } else if (ptc.action === 'advance') {
      const existing = next.story_memory.active_plot_threads.find(
        (t) => t.thread_id === ptc.thread_id || t.title === ptc.title
      );
      if (existing) {
        existing.description = `${existing.description} → ${ptc.description}`;
        existing.last_updated_at = timestamp;
        existing.last_updated_chapter_id = chapterId;
        existing.last_updated_part_id = null;
      }
    } else if (ptc.action === 'resolve') {
      const idx = next.story_memory.active_plot_threads.findIndex(
        (t) => t.thread_id === ptc.thread_id || t.title === ptc.title
      );
      if (idx >= 0) {
        const [resolved] = next.story_memory.active_plot_threads.splice(idx, 1);
        resolved.status = 'resolved';
        resolved.last_updated_at = timestamp;
        resolved.last_updated_chapter_id = chapterId;
        resolved.last_updated_part_id = null;
        resolved.resolution_reference = { chapter_id: chapterId, part_id: null };
        next.story_memory.resolved_plot_threads.push(resolved);
      }
    }
  }

  // 7. Approved Chapter Summary (replace if re-approved after edit)
  const filteredSummaries = next.story_memory.approved_chapter_summaries.filter(
    (s) => s.chapter_id !== chapterId
  );
  filteredSummaries.push({
    chapter_id: chapterId,
    chapter_number: chapter.chapter_number,
    title: chapter.title,
    summary: chapterSummary,
    chapter_ending: chapterEnding,
  });
  filteredSummaries.sort((a, b) => a.chapter_number - b.chapter_number);
  next.story_memory.approved_chapter_summaries = filteredSummaries;

  next.story_memory.character_memory = charMem;
  next.story_memory.timeline_memory = timelineMem;
  next.story_memory.location_memory = locMem;
  next.story_memory.object_memory = objMem;
  next.story_memory.memory_version += 1;

  const snapshot: ContinuityMemorySnapshot = {
    snapshot_id: nextUniqueId(next, 'MEMSNAP'),
    memory_version: next.story_memory.memory_version,
    committed_at: timestamp,
    source_chapter_id: chapterId,
    source_chapter_number: chapter.chapter_number,
    source_chapter_version: chapter.current_version_number ?? 1,
    character_memory: structuredClone(charMem),
    timeline_memory: structuredClone(timelineMem),
    location_memory: structuredClone(locMem),
    object_memory: structuredClone(objMem),
    unresolved_threads_count: next.story_memory.active_plot_threads.length,
    resolved_threads_count: next.story_memory.resolved_plot_threads.length,
  };
  next.story_memory.continuity_snapshots = [
    ...(next.story_memory.continuity_snapshots ?? []),
    snapshot,
  ];

  next.revision_history.push({
    revision_id: nextUniqueId(next, 'REV'),
    timestamp,
    target_type: 'continuity_memory',
    target_id: chapterId,
    version_id: snapshot.snapshot_id,
    action: 'CONTINUITY_MEMORY_COMMITTED',
    reason: `Committed Chapter ${chapter.chapter_number} memory v${next.story_memory.memory_version}`,
  });

  return next;
}
