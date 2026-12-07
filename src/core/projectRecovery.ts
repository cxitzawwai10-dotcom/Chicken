import type { NovelProject } from './types';

export interface ProjectErrorPayloadLike {
  error?: unknown;
  code?: unknown;
  errorDetails?: unknown;
}

const PROJECT_NOT_FOUND_MESSAGE_RE =
  /^Project(?:\s+[A-Za-z0-9_-]+)?\s+not found\.?$/i;

const PROVIDER_ERROR_CODES = new Set([
  'INVALID_REQUEST',
  'UNSUPPORTED_MODEL',
  'INVALID_CUSTOM_URL',
  'PROVIDER_HTTP_ERROR',
  'MISSING_API_KEY',
  'VERSION_CONFLICT',
  'INVALID_BLUEPRINT_CANON',
]);

export function isProjectNotFoundErrorPayload(
  status: number,
  payload?: ProjectErrorPayloadLike | null
): boolean {
  if (status !== 404) return false;
  const code = typeof payload?.code === 'string' ? payload.code.trim() : '';
  if (code && PROVIDER_ERROR_CODES.has(code)) {
    return false;
  }
  if (payload?.errorDetails && typeof payload.errorDetails === 'object') {
    return false;
  }
  const message = typeof payload?.error === 'string' ? payload.error.trim() : '';
  return PROJECT_NOT_FOUND_MESSAGE_RE.test(message);
}

export function rewriteProjectApiUrl(
  url: string,
  oldProjectId: string,
  newProjectId: string
): string {
  if (!oldProjectId || !newProjectId || oldProjectId === newProjectId) {
    return url;
  }
  const encodedOld = encodeURIComponent(oldProjectId);
  const encodedNew = encodeURIComponent(newProjectId);
  return url
    .replace(
      new RegExp(`(/api/(?:projects|studio)/)${escapeRegExp(oldProjectId)}(?=/|\\?|$)`),
      `$1${newProjectId}`
    )
    .replace(
      new RegExp(`(/api/(?:projects|studio)/)${escapeRegExp(encodedOld)}(?=/|\\?|$)`),
      `$1${encodedNew}`
    );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface ProjectRecoveryFetchDeps {
  fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  rehydrateFn: (projectId: string, snapshot: NovelProject) => Promise<Response>;
  importFn: (snapshot: NovelProject) => Promise<Response>;
  refreshProjectsFn: () => Promise<void>;
  getLocalProject: (projectId: string) => NovelProject | null;
  onProjectSynced: (project: NovelProject, switchedId: boolean) => void;
}

export async function executeFetchWithProjectRecovery(
  projectId: string,
  url: string,
  init: RequestInit | undefined,
  deps: ProjectRecoveryFetchDeps
): Promise<Response> {
  const firstRes = await deps.fetchFn(url, init);
  if (firstRes.status !== 404) {
    return firstRes;
  }

  const parsed = (await firstRes
    .clone()
    .json()
    .catch(() => ({}))) as ProjectErrorPayloadLike;

  if (!isProjectNotFoundErrorPayload(firstRes.status, parsed)) {
    return firstRes;
  }

  const localSnapshot = deps.getLocalProject(projectId);
  if (localSnapshot) {
    try {
      const rehydrateRes = await deps.rehydrateFn(projectId, localSnapshot);
      if (rehydrateRes.ok) {
        const restored = (await rehydrateRes.json().catch(() => null)) as NovelProject | null;
        if (restored && restored.project?.project_id) {
          deps.onProjectSynced(restored, false);
          return await deps.fetchFn(url, init);
        }
      } else if (rehydrateRes.status === 403) {
        // Another user owns that project ID in the shared store; preserve this user's local work
        // under a fresh server-assigned project ID via import and retry cleanly.
        const importRes = await deps.importFn(localSnapshot);
        if (importRes.ok) {
          const imported = (await importRes.json().catch(() => null)) as NovelProject | null;
          if (imported && imported.project?.project_id) {
            deps.onProjectSynced(imported, true);
            const nextUrl = rewriteProjectApiUrl(
              url,
              projectId,
              imported.project.project_id
            );
            return await deps.fetchFn(nextUrl, init);
          }
        }
      }
    } catch {
      // Fall through to canonical server refresh below
    }
  }

  await deps.refreshProjectsFn().catch(() => undefined);
  return firstRes;
}
