import type { StoryBlueprintRecord } from './types';

export interface BlueprintReferenceValidationResult {
  valid: boolean;
  errors: string[];
}

const CANONICAL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function collectCanonicalIds<T>(
  label: string,
  entries: T[],
  getId: (entry: T) => unknown,
  errors: string[]
): Set<string> {
  const ids = new Set<string>();
  for (const entry of entries) {
    const rawId = getId(entry);
    if (
      typeof rawId !== 'string' ||
      rawId.trim() !== rawId ||
      !CANONICAL_ID_PATTERN.test(rawId)
    ) {
      errors.push(`${label} contains an invalid identifier "${String(rawId ?? '')}".`);
      continue;
    }
    if (ids.has(rawId)) {
      errors.push(`${label} contains duplicate identifier "${rawId}".`);
      continue;
    }
    ids.add(rawId);
  }
  return ids;
}

/**
 * Validates hard Blueprint/Canon references only. Narrative wording and free-text
 * chapter location/character labels remain creative content, not schema errors.
 */
export function validateBlueprintReferenceIntegrity(
  blueprint: StoryBlueprintRecord | null | undefined
): BlueprintReferenceValidationResult {
  const errors: string[] = [];
  if (!blueprint || typeof blueprint !== 'object') {
    return { valid: false, errors: ['Story Blueprint is missing or malformed.'] };
  }

  if (
    typeof blueprint.blueprint_id !== 'string' ||
    !CANONICAL_ID_PATTERN.test(blueprint.blueprint_id)
  ) {
    errors.push('Blueprint has an invalid blueprint_id.');
  }

  const versions = Array.isArray(blueprint.versions) ? blueprint.versions : [];
  collectCanonicalIds('Blueprint versions', versions, (v) => v?.version_id, errors);
  const versionNumbers = new Set<number>();
  for (const version of versions) {
    if (!Number.isInteger(version?.version_number) || version.version_number < 1) {
      errors.push(`Blueprint version "${String(version?.version_id ?? '')}" has an invalid version_number.`);
    } else if (versionNumbers.has(version.version_number)) {
      errors.push(`Blueprint contains duplicate version_number ${version.version_number}.`);
    } else {
      versionNumbers.add(version.version_number);
    }
  }

  const characters = Array.isArray(blueprint.character_architecture)
    ? blueprint.character_architecture
    : [];
  const locations = Array.isArray(blueprint.world_building?.locations)
    ? blueprint.world_building.locations
    : [];
  const rules = Array.isArray(blueprint.world_building?.rules_and_constraints)
    ? blueprint.world_building.rules_and_constraints
    : [];
  const objects = Array.isArray(blueprint.world_building?.important_objects)
    ? blueprint.world_building.important_objects
    : [];
  const chapters = Array.isArray(blueprint.chapter_outlines)
    ? blueprint.chapter_outlines
    : [];

  const characterIds = collectCanonicalIds('Blueprint characters', characters, (c) => c?.character_id, errors);
  const locationIds = collectCanonicalIds('Blueprint locations', locations, (l) => l?.location_id, errors);
  collectCanonicalIds('Blueprint world rules', rules, (r) => r?.rule_id, errors);
  collectCanonicalIds('Blueprint important objects', objects, (o) => o?.object_id, errors);
  collectCanonicalIds('Blueprint chapters', chapters, (ch) => ch?.chapter_id, errors);

  for (const character of characters) {
    for (const relationship of Array.isArray(character?.relationships) ? character.relationships : []) {
      const targetId = relationship?.target_character_id;
      if (typeof targetId !== 'string' || !characterIds.has(targetId)) {
        errors.push(
          `Character "${String(character?.character_id ?? '')}" references missing character "${String(targetId ?? '')}" in relationships.`
        );
      }
    }
  }

  for (const object of objects) {
    if (object?.current_owner_id !== null && object?.current_owner_id !== undefined) {
      if (typeof object.current_owner_id !== 'string' || !characterIds.has(object.current_owner_id)) {
        errors.push(
          `Important object "${String(object?.object_id ?? '')}" references missing owner "${String(object?.current_owner_id ?? '')}".`
        );
      }
    }
    if (object?.current_location_id !== null && object?.current_location_id !== undefined) {
      if (typeof object.current_location_id !== 'string' || !locationIds.has(object.current_location_id)) {
        errors.push(
          `Important object "${String(object?.object_id ?? '')}" references missing location "${String(object?.current_location_id ?? '')}".`
        );
      }
    }
  }

  const chapterNumbers = new Set<number>();
  for (const chapter of chapters) {
    if (!Number.isInteger(chapter?.chapter_number) || chapter.chapter_number < 1) {
      errors.push(`Chapter "${String(chapter?.chapter_id ?? '')}" has an invalid chapter_number.`);
    } else if (chapterNumbers.has(chapter.chapter_number)) {
      errors.push(`Blueprint contains duplicate chapter_number ${chapter.chapter_number}.`);
    } else {
      chapterNumbers.add(chapter.chapter_number);
    }
    const parts = Array.isArray(chapter?.planned_parts) ? chapter.planned_parts : [];
    const partNumbers = new Set<number>();
    for (const part of parts) {
      if (!Number.isInteger(part?.part_number) || part.part_number < 1) {
        errors.push(`Chapter "${String(chapter?.chapter_id ?? '')}" has an invalid planned part number.`);
      } else if (partNumbers.has(part.part_number)) {
        errors.push(`Chapter "${String(chapter?.chapter_id ?? '')}" contains duplicate planned part number ${part.part_number}.`);
      } else {
        partNumbers.add(part.part_number);
      }
      if (part?.location_id !== null && part?.location_id !== undefined) {
        if (typeof part.location_id !== 'string' || !locationIds.has(part.location_id)) {
          errors.push(
            `Chapter "${String(chapter?.chapter_id ?? '')}" planned part ${String(part?.part_number ?? '')} references missing location "${String(part?.location_id ?? '')}".`
          );
        }
      }
    }
  }

  for (const finalState of Array.isArray(blueprint.ending_architecture?.final_character_states)
    ? blueprint.ending_architecture.final_character_states
    : []) {
    if (typeof finalState?.character_id !== 'string' || !characterIds.has(finalState.character_id)) {
      errors.push(
        `Ending architecture references missing character "${String(finalState?.character_id ?? '')}".`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

export class BlueprintReferenceIntegrityError extends Error {
  readonly code = 'BLUEPRINT_REFERENCE_INTEGRITY' as const;
  readonly errors: string[];

  constructor(errors: string[], context = 'Project persistence') {
    super(
      `${context} rejected because Blueprint references are invalid:\n${errors
        .map((error) => `- ${error}`)
        .join('\n')}`
    );
    this.name = 'BlueprintReferenceIntegrityError';
    this.errors = [...errors];
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Fail closed before any repository write when a project contains Blueprint data. */
export function assertBlueprintReferenceIntegrity(
  blueprint: StoryBlueprintRecord | null | undefined,
  context = 'Project persistence'
): void {
  if (blueprint === null || blueprint === undefined) return;
  const result = validateBlueprintReferenceIntegrity(blueprint);
  if (!result.valid) {
    throw new BlueprintReferenceIntegrityError(result.errors, context);
  }
}
