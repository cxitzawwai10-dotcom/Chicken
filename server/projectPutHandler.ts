import type { NovelProject, VisualStyleConfig } from '../src/core/types';
import { normalizeProject, nowIso } from '../src/core/studioEngine';
import { validateBlueprintReadyForApproval, validateBlueprintReferenceIntegrity } from '../src/core/blueprintEngine';
import { validateBlueprintPointerIntegrity } from '../src/core/blueprintHash';
import { validateBlueprintSchema } from '../src/core/blueprintSchemaValidation';
import { syncVisualStyleWithReferenceLibrary } from '../src/core/animationReferenceClassifier';
import { readAnimationReferenceLibraryForUser } from './referenceStorage';
import { saveProjectForUser } from './storage';


function sanitizeLocalProjectPatch<T extends Record<string, unknown>>(patch: T): Omit<T, 'owner_uid' | 'migrated_at'> {
  if (!patch || typeof patch !== 'object') return {} as Omit<T, 'owner_uid' | 'migrated_at'>;
  const clone = { ...patch };
  delete (clone as Record<string, unknown>).owner_uid;
  delete (clone as Record<string, unknown>).migrated_at;
  return clone;
}

export interface ProjectPutResult {
  statusCode: number;
  body: Record<string, unknown> | NovelProject;
}

export function executePutProjectUpdate(params: {
  uid: string;
  existing: NovelProject;
  rawBody: Record<string, unknown>;
  expectedUpdatedAtHeader?: string | null;
}): ProjectPutResult {
  const { uid, existing, rawBody, expectedUpdatedAtHeader } = params;
  const expectedUpdatedAt =
    (typeof expectedUpdatedAtHeader === 'string' && expectedUpdatedAtHeader.trim()
      ? expectedUpdatedAtHeader.trim()
      : typeof rawBody.expected_updated_at === 'string' && rawBody.expected_updated_at.trim()
      ? rawBody.expected_updated_at.trim()
      : null) ?? null;

  if (
    expectedUpdatedAt &&
    existing.project.updated_at &&
    expectedUpdatedAt !== existing.project.updated_at
  ) {
    return {
      statusCode: 409,
      body: {
        error: 'Project was modified concurrently. Reload before saving.',
        code: 'VERSION_CONFLICT',
      },
    };
  }

  const patch = sanitizeLocalProjectPatch(rawBody) as Partial<NovelProject>;
  const incomingBp = patch.story_blueprint;
  const blueprintChanged =
    Boolean(incomingBp) &&
    JSON.stringify(incomingBp) !== JSON.stringify(existing.story_blueprint ?? null);
  if (blueprintChanged && incomingBp) {
    const schemaCheck = validateBlueprintSchema(incomingBp);
    if (!schemaCheck.valid) {
      return { statusCode: 400, body: { error: schemaCheck.issues[0]?.message || 'Story Blueprint schema is invalid.', code: 'BLUEPRINT_SCHEMA_INVALID', details: schemaCheck.issues } };
    }
    const referenceCheck = validateBlueprintReferenceIntegrity(incomingBp);
    if (!referenceCheck.valid) {
      return {
        statusCode: 400,
        body: {
          error: referenceCheck.errors[0] || 'Story Blueprint contains invalid Canon references.',
          code: 'INVALID_BLUEPRINT_REFERENCES',
          details: referenceCheck.errors,
        },
      };
    }
  }
  if (
    incomingBp?.status === 'approved' &&
    !incomingBp.migration_review_required &&
    incomingBp.approved_version_id !== undefined
  ) {
    const preCheck = validateBlueprintPointerIntegrity(incomingBp);
    if (!preCheck.ok || !preCheck.hasApprovedCanon) {
      return {
        statusCode: 400,
        body: {
          error:
            preCheck.reason ||
            'Approved Story Blueprint failed canon pointer integrity validation.',
          code: 'INVALID_BLUEPRINT_CANON',
        },
      };
    }
  }
  const refLib = readAnimationReferenceLibraryForUser(uid);
  const mergedStyle: VisualStyleConfig | undefined = patch.visualStyleConfig
    ? syncVisualStyleWithReferenceLibrary(patch.visualStyleConfig, refLib)
    : existing.visualStyleConfig
    ? syncVisualStyleWithReferenceLibrary(existing.visualStyleConfig, refLib)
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
    owner_uid: existing.owner_uid,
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

  if (
    updated.story_blueprint?.status === 'approved' &&
    !updated.story_blueprint.migration_review_required
  ) {
    const completeness = validateBlueprintReadyForApproval(updated);
    if (!completeness.valid) {
      return {
        statusCode: 400,
        body: {
          error: completeness.reason || 'Story Blueprint is incomplete and cannot be approved.',
          code: 'INVALID_BLUEPRINT_CANON',
        },
      };
    }
    const pointerCheck = validateBlueprintPointerIntegrity(updated.story_blueprint);
    if (!pointerCheck.ok || !pointerCheck.hasApprovedCanon) {
      return {
        statusCode: 400,
        body: {
          error:
            pointerCheck.reason ||
            'Approved Story Blueprint failed canon pointer integrity validation.',
          code: 'INVALID_BLUEPRINT_CANON',
        },
      };
    }
  }

  saveProjectForUser(updated, uid);
  return {
    statusCode: 200,
    body: updated,
  };
}
