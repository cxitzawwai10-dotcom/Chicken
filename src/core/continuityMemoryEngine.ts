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

function findCharacterByReference<T>(
  entries: T[],
  characterId: string | null | undefined,
  characterName: string | null | undefined,
  getId: (entry: T) => string,
  getName: (entry: T) => string
): T | undefined {
  const normalizedId = typeof characterId === 'string' ? characterId.trim() : '';
  if (normalizedId) {
    return entries.find((entry) => getId(entry) === normalizedId);
  }

  const normalizedName = typeof characterName === 'string'
    ? characterName.trim().toLowerCase()
    : '';
  if (!normalizedName) return undefined;
  const matches = entries.filter(
    (entry) => getName(entry).trim().toLowerCase() === normalizedName
  );
  return matches.length === 1 ? matches[0] : undefined;
}

function resolveApprovedCharacterId(
  approvedCharacters: readonly { character_id: string; name: string }[],
  characterId: string | null | undefined,
  characterName: string | null | undefined
): string | null {
  const normalizedId = typeof characterId === 'string' ? characterId.trim() : '';
  if (normalizedId) {
    return approvedCharacters.find((character) => character.character_id === normalizedId)
      ?.character_id ?? null;
  }
  const normalizedName = typeof characterName === 'string'
    ? characterName.trim().toLowerCase()
    : '';
  if (!normalizedName) return null;
  const matches = approvedCharacters.filter(
    (character) => character.name.trim().toLowerCase() === normalizedName
  );
  return matches.length === 1 ? matches[0].character_id : null;
}

function findCanonicalMemoryEntry<T>(
  entries: T[],
  canonicalEntries: readonly { id: string; name: string }[],
  targetId: string,
  targetName: string,
  getId: (entry: T) => string,
  getName: (entry: T) => string
): T | undefined {
  const byId = entries.find((entry) => getId(entry) === targetId);
  if (byId) return byId;

  const normalizedName = targetName.trim().toLowerCase();
  if (!normalizedName) return undefined;
  const canonicalNameMatches = canonicalEntries.filter(
    (entry) => entry.name.trim().toLowerCase() === normalizedName
  );
  if (canonicalNameMatches.length !== 1) return undefined;

  const memoryNameMatches = entries.filter(
    (entry) => getName(entry).trim().toLowerCase() === normalizedName
  );
  if (memoryNameMatches.length !== 1) return undefined;
  if (canonicalEntries.some((entry) => entry.id === getId(memoryNameMatches[0]))) {
    return undefined;
  }
  return memoryNameMatches[0];
}

function findPlotThreadByReference<T extends { thread_id: string; title: string }>(
  threads: T[],
  threadId: string | null | undefined,
  title: string | null | undefined
): T | undefined {
  const normalizedId = typeof threadId === 'string' ? threadId.trim() : '';
  if (normalizedId) {
    return threads.find((thread) => thread.thread_id === normalizedId);
  }
  const normalizedTitle = typeof title === 'string' ? title.trim().toLowerCase() : '';
  if (!normalizedTitle) return undefined;
  const matches = threads.filter(
    (thread) => thread.title.trim().toLowerCase() === normalizedTitle
  );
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
  const canonicalCharacterIds = new Set(
    (bpSource.character_architecture ?? []).map((character) => character.character_id)
  );
  const findExistingCharMem = (charId: string, name: string) => {
    const byId = existingCharMem.find((memory) => memory.character_id === charId);
    if (byId) return byId;
    const normalizedName = name.trim().toLowerCase();
    if (!normalizedName) return undefined;
    const canonicalNameMatches = (bpSource.character_architecture ?? []).filter(
      (character) => character.name.trim().toLowerCase() === normalizedName
    );
    if (canonicalNameMatches.length !== 1) return undefined;
    const nameMatches = existingCharMem.filter(
      (memory) => memory.name.trim().toLowerCase() === normalizedName
    );
    if (nameMatches.length !== 1) return undefined;
    // A label match cannot reassign a memory record that already belongs to another
    // approved Character ID. Only unmapped legacy IDs may migrate by unique name.
    if (canonicalCharacterIds.has(nameMatches[0].character_id)) return undefined;
    return nameMatches[0];
  };

  const rawCharEntries: CharacterMemoryStateEntry[] = (
    bpSource?.character_architecture?.length
      ? bpSource.character_architecture.map((ca) => {
          const prevMem = findExistingCharMem(ca.character_id, ca.name);
          const baseCharById = next.characters.find(
            (character) => character.character_id === ca.character_id
          );
          const canonicalNameMatchCount = (bpSource.character_architecture ?? []).filter(
            (character) => character.name.trim().toLowerCase() === ca.name.trim().toLowerCase()
          ).length;
          const baseCharNameMatches = baseCharById || canonicalNameMatchCount !== 1
            ? []
            : next.characters.filter(
                (character) =>
                  character.character_name.trim().toLowerCase() === ca.name.trim().toLowerCase()
              );
          const uniqueNameBaseChar = baseCharNameMatches.length === 1
            ? baseCharNameMatches[0]
            : undefined;
          const baseCharNameBelongsToAnotherCanonId = Boolean(
            uniqueNameBaseChar &&
            canonicalCharacterIds.has(uniqueNameBaseChar.character_id) &&
            uniqueNameBaseChar.character_id !== ca.character_id
          );
          const baseChar = baseCharById ??
            (baseCharNameBelongsToAnotherCanonId ? undefined : uniqueNameBaseChar);
          if (prevMem) {
            // Additive merge: preserve runtime deltas (location, physical, emotional, secrets, possessions, status)
            const mergedRels = [...prevMem.relationships_state];
            for (const r of ca.relationships) {
              const exactIdMatch = mergedRels.some(
                (relationship) => relationship.target_character_id === r.target_character_id
              );
              if (exactIdMatch) continue;

              const normalizedTargetName = r.target_name.trim().toLowerCase();
              const canonicalTargetNameMatches = (bpSource.character_architecture ?? []).filter(
                (character) => character.name.trim().toLowerCase() === normalizedTargetName
              );
              const legacyNameMatches = mergedRels.filter(
                (relationship) =>
                  relationship.target_character_name.trim().toLowerCase() === normalizedTargetName
              );
              const existingTargetIdIsCanonical = legacyNameMatches.some((relationship) =>
                (bpSource.character_architecture ?? []).some(
                  (character) => character.character_id === relationship.target_character_id
                )
              );

              if (
                normalizedTargetName &&
                canonicalTargetNameMatches.length === 1 &&
                legacyNameMatches.length === 1 &&
                !existingTargetIdIsCanonical
              ) {
                // Migrate a uniquely matched legacy relationship to the immutable target ID,
                // preserving its runtime relation type and notes.
                legacyNameMatches[0].target_character_id = r.target_character_id;
                legacyNameMatches[0].target_character_name = r.target_name;
                continue;
              }

              // A matching label is not proof of identity when canonical names are ambiguous
              // or an existing relationship already points to another canonical Character.
              mergedRels.push({
                target_character_id: r.target_character_id,
                target_character_name: r.target_name,
                relation_type: r.dynamic,
                dynamic_notes: r.dynamic,
              });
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
  const canonicalLocationRefs = locationsSource.map((location) => ({
    id: location.location_id,
    name: location.name,
  }));
  const mappedLocs: LocationMemoryEntry[] = locationsSource.map((loc) => {
    const prevLoc = findCanonicalMemoryEntry(
      existingLocMem,
      canonicalLocationRefs,
      loc.location_id,
      loc.name,
      (entry) => entry.location_id,
      (entry) => entry.name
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
  const canonicalObjectRefs = objectsSource.map((object) => ({
    id: object.object_id,
    name: object.name,
  }));
  const mappedObjs: ObjectMemoryEntry[] = objectsSource.map((obj) => {
    const prevObj = findCanonicalMemoryEntry(
      existingObjMem,
      canonicalObjectRefs,
      obj.object_id,
      obj.name,
      (entry) => entry.object_id,
      (entry) => entry.name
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
      Boolean(memory.last_updated_chapter_id) ||
      (memory.last_updated_chapter_number !== null &&
        memory.last_updated_chapter_number !== undefined);
    if (!hasUpdateReference) return true;

    // Chapter numbers are descriptive metadata, not provenance. Require the source
    // Chapter ID to resolve to an explicitly approved chapter in the active Blueprint.
    if (!memory.last_updated_chapter_id) return false;
    const updatedChapterNumber = approvedChapterNumbers.get(memory.last_updated_chapter_id);
    if (updatedChapterNumber === undefined) return false;
    if (
      memory.last_updated_chapter_number !== null &&
      memory.last_updated_chapter_number !== undefined &&
      memory.last_updated_chapter_number !== updatedChapterNumber
    ) {
      return false;
    }
    return (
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
  const forbidsSmartphones =
    eraText.includes('199') ||
    eraText.includes('၁၉၉') ||
    eraText.includes('198') ||
    eraText.includes('၁၉၈') ||
    rulesText.includes('စမတ်ဖုန်း') ||
    rulesText.includes('smartphone');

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

  // Check proposal object ownership / character presence plausibility
  if (proposal) {
    for (const [changeIndex, cc] of proposal.character_changes.entries()) {
      const resolvedCharacterId = approvedBlueprint
        ? resolveApprovedCharacterId(
            approvedBlueprint.character_architecture ?? [],
            cc.character_id,
            cc.character_name
          )
        : cc.character_id || null;
      if (approvedBlueprint && !resolvedCharacterId) {
        issues.push({
          issue_id: `CONT_CHARACTER_REF_${chapterId}_${String(changeIndex + 1).padStart(3, '0')}`,
          severity: 'CRITICAL',
          category: 'Canon Reference / Character',
          description: `Character memory update references unknown or ambiguous approved Character "${cc.character_id || cc.character_name || 'unidentified'}".`,
          suggested_fix: 'Use a Character ID from the active approved Blueprint. For a legacy name-only update, use a name that matches exactly one approved character.',
          resolved: false,
        });
        continue;
      }

      const matchingMemory = findCharacterByReference(
        charMemory,
        resolvedCharacterId,
        cc.character_name,
        (entry) => entry.character_id,
        (entry) => entry.name
      );
      const knownDead = matchingMemory?.status === 'deceased' ? matchingMemory : undefined;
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
  const resolvedCharacterChanges = proposal.character_changes.map((change) => {
    const characterId = resolveApprovedCharacterId(
      approvedBlueprint.character_architecture ?? [],
      change.character_id,
      change.character_name
    );
    if (!characterId) {
      throw new Error(
        `Chapter ${chapterId} memory update references unknown or ambiguous approved Character "${change.character_id || change.character_name || 'unidentified'}"; Continuity Memory commit was blocked.`
      );
    }
    return { ...change, character_id: characterId };
  });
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
  for (const cc of resolvedCharacterChanges) {
    const legacyChar = findCharacterByReference(
      next.story_memory.character_states,
      cc.character_id,
      cc.character_name,
      (entry) => entry.character_id,
      (entry) => entry.character_name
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

    const matchingCharMemory = findCharacterByReference(
      charMem,
      cc.character_id,
      cc.character_name,
      (entry) => entry.character_id,
      (entry) => entry.name
    );
    const idx = matchingCharMemory ? charMem.indexOf(matchingCharMemory) : -1;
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
    const matchingLocation = findCharacterByReference(
      locMem,
      lc.location_id,
      lc.name,
      (entry) => entry.location_id,
      (entry) => entry.name
    );
    const idx = matchingLocation ? locMem.indexOf(matchingLocation) : -1;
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
    const matchingObject = findCharacterByReference(
      objMem,
      oc.object_id,
      oc.name,
      (entry) => entry.object_id,
      (entry) => entry.name
    );
    const idx = matchingObject ? objMem.indexOf(matchingObject) : -1;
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
      const existing = findPlotThreadByReference(
        next.story_memory.active_plot_threads,
        ptc.thread_id,
        ptc.title
      );
      if (existing) {
        existing.description = `${existing.description} → ${ptc.description}`;
        existing.last_updated_at = timestamp;
        existing.last_updated_chapter_id = chapterId;
        existing.last_updated_part_id = null;
      }
    } else if (ptc.action === 'resolve') {
      const existing = findPlotThreadByReference(
        next.story_memory.active_plot_threads,
        ptc.thread_id,
        ptc.title
      );
      const idx = existing ? next.story_memory.active_plot_threads.indexOf(existing) : -1;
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
