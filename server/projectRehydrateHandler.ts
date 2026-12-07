import { validateBlueprintPointerIntegrity } from '../src/core/blueprintHash';
import { syncVisualStyleWithReferenceLibrary } from '../src/core/animationReferenceClassifier';
import { createEmptyProject, normalizeProject, nowIso } from '../src/core/studioEngine';
import type { NovelProject, VisualStyleConfig } from '../src/core/types';
import { readAnimationReferenceLibraryForUser } from './referenceStorage';
import { getProjectAccessForUser, saveProjectForUser } from './storage';


function sanitizeLocalProjectPatch<T extends Record<string, unknown>>(patch: T): Omit<T, 'owner_uid' | 'migrated_at'> {
  if (!patch || typeof patch !== 'object') return {} as Omit<T, 'owner_uid' | 'migrated_at'>;
  const clone = { ...patch };
  delete (clone as Record<string, unknown>).owner_uid;
  delete (clone as Record<string, unknown>).migrated_at;
  return clone;
}

export interface ProjectRehydrateResult {
  statusCode: number;
  rehydrated: boolean;
  body: Record<string, unknown> | NovelProject;
}

const VALID_PROJECT_ID_RE = /^[A-Za-z0-9_-]{2,80}$/;

export function executeRehydrateProject(params: {
  uid: string;
  projectId: string;
  rawBody: Record<string, unknown>;
}): ProjectRehydrateResult {
  const { uid, projectId, rawBody } = params;
  const cleanId = (projectId || '').trim();
  if (!VALID_PROJECT_ID_RE.test(cleanId)) {
    return {
      statusCode: 400,
      rehydrated: false,
      body: {
        error: 'Invalid project ID.',
        code: 'INVALID_PROJECT_ID',
      },
    };
  }

  const access = getProjectAccessForUser(cleanId, uid);
  if (access.status === 'forbidden') {
    return {
      statusCode: 403,
      rehydrated: false,
      body: {
        error: 'Forbidden: You do not have access to this project.',
        code: 'FORBIDDEN',
      },
    };
  }

  if (access.status === 'ok') {
    // Already exists and is owned by the authenticated user; do not blindly overwrite server state.
    return {
      statusCode: 200,
      rehydrated: false,
      body: access.project,
    };
  }

  const sanitized = sanitizeLocalProjectPatch(rawBody) as Partial<NovelProject>;
  const incomingBp = sanitized.story_blueprint;
  if (
    incomingBp?.status === 'approved' &&
    !incomingBp.migration_review_required &&
    incomingBp.approved_version_id !== undefined
  ) {
    const bpCheck = validateBlueprintPointerIntegrity(incomingBp);
    if (!bpCheck.ok || !bpCheck.hasApprovedCanon) {
      return {
        statusCode: 400,
        rehydrated: false,
        body: {
          error:
            bpCheck.reason ||
            'Approved Story Blueprint failed canon pointer integrity validation.',
          code: 'INVALID_BLUEPRINT_CANON',
        },
      };
    }
  }

  const baseTitle =
    typeof sanitized.project?.title === 'string' && sanitized.project.title.trim()
      ? sanitized.project.title.trim()
      : 'ဝတ္ထုသစ် (Untitled Story)';
  const baseEmpty = createEmptyProject(cleanId, baseTitle);

  const refLib = readAnimationReferenceLibraryForUser(uid);
  const syncedStyle: VisualStyleConfig | undefined = sanitized.visualStyleConfig
    ? syncVisualStyleWithReferenceLibrary(sanitized.visualStyleConfig, refLib)
    : undefined;

  const preservedUpdatedAt =
    typeof sanitized.project?.updated_at === 'string' && sanitized.project.updated_at.trim()
      ? sanitized.project.updated_at.trim()
      : nowIso();

  const rehydrated = normalizeProject({
    ...baseEmpty,
    ...sanitized,
    owner_uid: uid,
    migrated_at: null,
    ...(syncedStyle ? { visualStyleConfig: syncedStyle } : {}),
    project: {
      ...baseEmpty.project,
      ...(sanitized.project ?? {}),
      project_id: cleanId,
      updated_at: preservedUpdatedAt,
    },
  });

  const saved = saveProjectForUser(rehydrated, uid);
  return {
    statusCode: 201,
    rehydrated: true,
    body: saved,
  };
}
