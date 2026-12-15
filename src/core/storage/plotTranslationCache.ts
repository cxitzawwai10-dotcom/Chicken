import type { StorageRepository, WorkspaceStateRecord } from './StorageRepository';
import { getSharedStorageRepository } from './index';

export const PLOT_TRANSLATION_CACHE_KEY = 'plot_translation_cache';
export const DEFAULT_PLOT_TRANSLATION_CACHE_LIMIT = 200;

export interface PlotTranslationCacheScope {
  ownerId: string;
  projectId: string;
  targetId: string;
  sourceHash: string;
  packVersion: string;
}

export interface PlotTranslationCacheEntry extends PlotTranslationCacheScope {
  translatedText: string;
  createdAt: string;
  accessedAt: string;
}

interface PlotTranslationCacheState {
  version: 1;
  entries: Record<string, PlotTranslationCacheEntry>;
}

function makeKey(scope: PlotTranslationCacheScope): string {
  return JSON.stringify([
    scope.ownerId,
    scope.projectId,
    scope.targetId,
    scope.sourceHash,
    scope.packVersion,
  ]);
}

function readCacheState(preferences: Record<string, unknown>): PlotTranslationCacheState {
  const value = preferences[PLOT_TRANSLATION_CACHE_KEY];
  if (!value || typeof value !== 'object') return { version: 1, entries: {} };
  const candidate = value as Partial<PlotTranslationCacheState>;
  if (!candidate.entries || typeof candidate.entries !== 'object') {
    return { version: 1, entries: {} };
  }
  return { version: 1, entries: { ...candidate.entries } };
}

export class PlotTranslationCache {
  constructor(
    private readonly repository: StorageRepository = getSharedStorageRepository(),
    private readonly maxEntries = DEFAULT_PLOT_TRANSLATION_CACHE_LIMIT,
    private readonly now: () => string = () => new Date().toISOString(),
  ) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) {
      throw new Error('Plot translation cache maxEntries must be a positive integer.');
    }
  }

  async get(scope: PlotTranslationCacheScope): Promise<string | null> {
    const ownerId = scope.ownerId.trim();
    if (!ownerId) return null;
    const workspace = await this.repository.getWorkspaceState(ownerId);
    if (!workspace) return null;
    const cache = readCacheState(workspace.ui_preferences);
    const key = makeKey({ ...scope, ownerId });
    const entry = cache.entries[key];
    if (!entry || typeof entry.translatedText !== 'string') return null;

    cache.entries[key] = { ...entry, accessedAt: this.now() };
    await this.save(workspace, cache);
    return entry.translatedText;
  }

  async set(scope: PlotTranslationCacheScope, translatedText: string): Promise<void> {
    const ownerId = scope.ownerId.trim();
    if (!ownerId || !scope.projectId.trim() || !scope.targetId.trim() || !scope.sourceHash) {
      throw new Error('Owner, project, target and source hash are required for plot translation cache.');
    }
    const workspace = await this.repository.getWorkspaceState(ownerId);
    const base: WorkspaceStateRecord = workspace ?? {
      owner_uid: ownerId,
      active_project_id: scope.projectId,
      active_key_id: null,
      active_model_id: null,
      ui_preferences: {},
      updated_at: this.now(),
    };
    const cache = readCacheState(base.ui_preferences);
    const key = makeKey({ ...scope, ownerId });
    const timestamp = this.now();
    cache.entries[key] = {
      ...scope,
      ownerId,
      translatedText,
      createdAt: cache.entries[key]?.createdAt ?? timestamp,
      accessedAt: timestamp,
    };

    const ordered = Object.entries(cache.entries).sort(
      (left, right) => Date.parse(right[1].accessedAt) - Date.parse(left[1].accessedAt),
    );
    cache.entries = Object.fromEntries(ordered.slice(0, this.maxEntries));
    await this.save(base, cache);
  }

  private async save(
    workspace: WorkspaceStateRecord,
    cache: PlotTranslationCacheState,
  ): Promise<void> {
    await this.repository.saveWorkspaceState({
      ...workspace,
      ui_preferences: {
        ...workspace.ui_preferences,
        [PLOT_TRANSLATION_CACHE_KEY]: cache,
      },
      updated_at: this.now(),
    });
  }
}

export function createPlotTranslationCache(
  repository?: StorageRepository,
  maxEntries = DEFAULT_PLOT_TRANSLATION_CACHE_LIMIT,
): PlotTranslationCache {
  return new PlotTranslationCache(repository ?? getSharedStorageRepository(), maxEntries);
}
