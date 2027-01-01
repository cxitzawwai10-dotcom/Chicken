import type { NovelProject } from '../../core/types';
import type { HookBankRecord } from '../../core/storage/StorageRepository';
import { validateStage1HooksJson } from '../../core/stage1IdeaEngine';
import type { Stage1Hook, Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2VisualStyleId } from '../../core/stage2OutlineEngine';

export interface V2StandaloneDraftScope {
  ownerUid: string;
  projectId: string;
}

export type V2StandaloneHookSlotId = 'H1' | 'H2' | 'H3' | 'H4' | 'H5';
export type V2StandaloneHookIdBySlot = Partial<Record<V2StandaloneHookSlotId, string>>;

export interface V2StandaloneDraftFields {
  idea: Stage1Idea;
  userHint: string;
  targetChapters: number;
  visualStyleId: Stage2VisualStyleId;
  protagonistName: string;
  endingHint: string;
  pendingHooks?: Stage1Hook[];
  selectedHookId?: string | null;
  hookIdBySlot?: V2StandaloneHookIdBySlot;
}

export interface V2StandaloneDraftWatermark {
  s1s2Fingerprint: string;
  stage1ApprovedHash: string | null;
  stage2ApprovedHash: string | null;
}

export interface V2StandaloneDraftRecord {
  version: 1;
  ownerUid: string;
  projectId: string;
  baseWatermark: V2StandaloneDraftWatermark;
  fields: V2StandaloneDraftFields;
  savedAt: string;
}

export type V2StandaloneDraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export type V2StandaloneDraftStatus = 'none' | 'saved' | 'stale' | 'corrupt' | 'unavailable';
type DraftWriteResult = 'saved' | 'stale' | 'corrupt' | 'unavailable';

class CorruptV2StandaloneDraftError extends Error {
  constructor() {
    super('V2 standalone draft JSON is corrupt.');
    this.name = 'CorruptV2StandaloneDraftError';
  }
}

function isCorruptDraftError(error: unknown): error is CorruptV2StandaloneDraftError {
  return error instanceof CorruptV2StandaloneDraftError;
}

const DRAFT_KEY_PREFIX = 'chicken_v2_standalone_draft_v1';

export function getV2StandaloneDraftKey({ ownerUid, projectId }: V2StandaloneDraftScope): string {
  return DRAFT_KEY_PREFIX + ':' + encodeURIComponent(ownerUid) + ':' + encodeURIComponent(projectId);
}

export function getV2StandaloneDraftScopeId({ ownerUid, projectId }: V2StandaloneDraftScope): string {
  return ownerUid + '\u0000' + projectId;
}

export function getV2StandaloneDraftStorage(): V2StandaloneDraftStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function stableSerialize(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(stableSerialize).join(',') + ']';
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) =>
      JSON.stringify(key) + ':' + stableSerialize(record[key]),
    ).join(',') + '}';
  }
  const serialized = JSON.stringify(value);
  return serialized === undefined ? 'null' : serialized;
}

export function getV2StandaloneDraftWatermark(project: NovelProject | null): V2StandaloneDraftWatermark {
  const pipeline = project?.v2Pipeline;
  return {
    s1s2Fingerprint: stableSerialize({
      stage1: pipeline?.stage1 ?? null,
      stage2: pipeline?.stage2 ?? null,
      targetChapters: pipeline?.targetChapters ?? null,
      visualStyleId: pipeline?.visualStyleId ?? null,
    }),
    stage1ApprovedHash: pipeline?.stage1ApprovedHash ?? null,
    stage2ApprovedHash: pipeline?.stage2ApprovedHash ?? null,
  };
}

export function sameV2StandaloneDraftWatermark(
  left: V2StandaloneDraftWatermark,
  right: V2StandaloneDraftWatermark,
): boolean {
  return left.s1s2Fingerprint === right.s1s2Fingerprint &&
    left.stage1ApprovedHash === right.stage1ApprovedHash &&
    left.stage2ApprovedHash === right.stage2ApprovedHash;
}

export function cloneV2StandaloneDraftFields(fields: V2StandaloneDraftFields): V2StandaloneDraftFields {
  return {
    idea: {
      title: fields.idea.title,
      genre_tone: fields.idea.genre_tone,
      setting: fields.idea.setting,
      hook: fields.idea.hook,
      premise: fields.idea.premise,
      stakes: fields.idea.stakes,
    },
    userHint: fields.userHint,
    targetChapters: fields.targetChapters,
    visualStyleId: fields.visualStyleId,
    protagonistName: fields.protagonistName,
    endingHint: fields.endingHint,
    ...normalizePendingHookState(fields as unknown as Record<string, unknown>),
  };
}

export function sameV2StandaloneDraftFields(
  left: V2StandaloneDraftFields,
  right: V2StandaloneDraftFields,
): boolean {
  const a = cloneV2StandaloneDraftFields(left);
  const b = cloneV2StandaloneDraftFields(right);
  return JSON.stringify(a) === JSON.stringify(b);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const DURABLE_HOOK_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Creates a durable UUID without relying on randomUUID support in older WebViews. */
export function createV2StandaloneHookId(cryptoProvider: Crypto | null | undefined = globalThis.crypto): string {
  try {
    const randomUuid = cryptoProvider?.randomUUID;
    if (typeof randomUuid === 'function') {
      const candidate = randomUuid.call(cryptoProvider);
      if (DURABLE_HOOK_UUID_V4.test(candidate)) return candidate.toLowerCase();
    }
  } catch {
    // Fall through to the secure getRandomValues implementation.
  }

  if (!cryptoProvider?.getRandomValues) {
    throw new Error('Secure random generation is unavailable on this device.');
  }

  const bytes = new Uint8Array(16);
  cryptoProvider.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
}

/** Builds the owner-scoped Hook Bank payload while retaining the first creation timestamp. */
export function createV2StandaloneHookBankRecord(input: {
  ownerUid: string;
  hookId: string;
  hook: Stage1Hook;
  sourceProjectId: string | null;
  existingRecord?: Pick<HookBankRecord, 'created_at' | 'status' | 'used_project_ids'>;
  status?: HookBankRecord['status'];
  usedProjectIds?: string[];
  now?: Date;
}): HookBankRecord {
  if (!DURABLE_HOOK_UUID_V4.test(input.hookId)) {
    throw new Error('Hook Bank hook_id must be a durable UUID and cannot be an H1-H5 slot.');
  }
  const timestamp = (input.now ?? new Date()).toISOString();
  const statusRank: Record<HookBankRecord['status'], number> = { saved: 0, used: 1, archived: 2 };
  const existingStatus = input.existingRecord?.status ?? 'saved';
  const incomingStatus = input.status ?? 'saved';
  const status = statusRank[existingStatus] > statusRank[incomingStatus] ? existingStatus : incomingStatus;
  const usedProjectIds = [...new Set([
    ...(input.existingRecord?.used_project_ids ?? []),
    ...(input.usedProjectIds ?? []),
  ])];
  return {
    owner_uid: input.ownerUid.trim(),
    hook_id: input.hookId.toLowerCase(),
    hook: {
      id: input.hook.id,
      title: input.hook.title,
      genre: input.hook.genre,
      location: input.hook.location,
      protagonist_name: input.hook.protagonist_name,
      hook: input.hook.hook,
    },
    status,
    source_project_id: input.sourceProjectId || null,
    used_project_ids: usedProjectIds,
    created_at: input.existingRecord?.created_at ?? timestamp,
    updated_at: timestamp,
  };
}

/** Retains valid pending hooks even when their optional selection is stale. */
function normalizePendingHookState(
  fields: Record<string, unknown>,
): Pick<V2StandaloneDraftFields, 'pendingHooks' | 'selectedHookId' | 'hookIdBySlot'> {
  const hasPendingHooks = Object.prototype.hasOwnProperty.call(fields, 'pendingHooks');
  const hasSelectedHookId = Object.prototype.hasOwnProperty.call(fields, 'selectedHookId');
  if (!hasPendingHooks) {
    return hasSelectedHookId && fields.selectedHookId === null ? { selectedHookId: null } : {};
  }

  let pendingHooks: Stage1Hook[];
  try {
    if (!Array.isArray(fields.pendingHooks)) return {};
    pendingHooks = validateStage1HooksJson(JSON.stringify(fields.pendingHooks));
  } catch {
    return {};
  }

  const selectedCandidate = hasSelectedHookId ? fields.selectedHookId : null;
  const selectedHookId = typeof selectedCandidate === 'string' &&
      pendingHooks.some((hook) => hook.id === selectedCandidate)
    ? selectedCandidate
    : null;

  const rawIds = isObject(fields.hookIdBySlot) ? fields.hookIdBySlot : {};
  const hookIdBySlot: V2StandaloneHookIdBySlot = {};
  const seenDurableIds = new Set<string>();
  for (const hook of pendingHooks) {
    const candidate = rawIds[hook.id];
    if (typeof candidate !== 'string' || !DURABLE_HOOK_UUID_V4.test(candidate)) continue;
    const durableId = candidate.toLowerCase();
    if (seenDurableIds.has(durableId)) continue;
    seenDurableIds.add(durableId);
    hookIdBySlot[hook.id as V2StandaloneHookSlotId] = durableId;
  }

  return {
    pendingHooks: pendingHooks.map((hook) => ({
      id: hook.id,
      title: hook.title,
      genre: hook.genre,
      location: hook.location,
      protagonist_name: hook.protagonist_name,
      hook: hook.hook,
    })),
    selectedHookId,
    ...(Object.keys(hookIdBySlot).length > 0 ? { hookIdBySlot } : {}),
  };
}

function parseDraft(
  raw: string,
  scope: V2StandaloneDraftScope,
): V2StandaloneDraftRecord | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new CorruptV2StandaloneDraftError();
  }
  if (!isObject(parsed) || parsed.version !== 1 || parsed.ownerUid !== scope.ownerUid ||
      parsed.projectId !== scope.projectId || !isObject(parsed.baseWatermark) || !isObject(parsed.fields)) return null;
  const watermark = parsed.baseWatermark;
  if (typeof watermark.s1s2Fingerprint !== 'string' ||
      !(typeof watermark.stage1ApprovedHash === 'string' || watermark.stage1ApprovedHash === null) ||
      !(typeof watermark.stage2ApprovedHash === 'string' || watermark.stage2ApprovedHash === null)) return null;
  const fields = parsed.fields;
  const idea = fields.idea;
  if (!isObject(idea) || !['title', 'genre_tone', 'setting', 'hook', 'premise', 'stakes'].every((key) => typeof idea[key] === 'string') ||
      typeof fields.userHint !== 'string' || typeof fields.targetChapters !== 'number' ||
      !Number.isInteger(fields.targetChapters) || fields.targetChapters < 1 || fields.targetChapters > 12 ||
      !['realistic_film', 'dark_2d_anime', 'stylized_3d'].includes(String(fields.visualStyleId)) ||
      typeof fields.protagonistName !== 'string' || typeof fields.endingHint !== 'string' ||
      typeof parsed.savedAt !== 'string') return null;
  return {
    version: 1,
    ownerUid: scope.ownerUid,
    projectId: scope.projectId,
    baseWatermark: {
      s1s2Fingerprint: watermark.s1s2Fingerprint,
      stage1ApprovedHash: watermark.stage1ApprovedHash,
      stage2ApprovedHash: watermark.stage2ApprovedHash,
    },
    fields: cloneV2StandaloneDraftFields({
      idea: idea as unknown as Stage1Idea,
      userHint: fields.userHint,
      targetChapters: fields.targetChapters,
      visualStyleId: fields.visualStyleId as Stage2VisualStyleId,
      protagonistName: fields.protagonistName,
      endingHint: fields.endingHint,
      ...normalizePendingHookState(fields),
    }),
    savedAt: parsed.savedAt,
  };
}

function makeDraftRecord(
  scope: V2StandaloneDraftScope,
  baseWatermark: V2StandaloneDraftWatermark,
  fields: V2StandaloneDraftFields,
): V2StandaloneDraftRecord {
  return {
    version: 1,
    ownerUid: scope.ownerUid,
    projectId: scope.projectId,
    baseWatermark: { ...baseWatermark },
    fields: cloneV2StandaloneDraftFields(fields),
    savedAt: new Date().toISOString(),
  };
}

export function readV2StandaloneDraft(
  storage: V2StandaloneDraftStorage | null,
  scope: V2StandaloneDraftScope,
  currentWatermark: V2StandaloneDraftWatermark,
): { status: V2StandaloneDraftStatus; fields?: V2StandaloneDraftFields } {
  if (!scope.ownerUid || !scope.projectId) return { status: 'none' };
  if (!storage) return { status: 'unavailable' };
  try {
    const raw = storage.getItem(getV2StandaloneDraftKey(scope));
    if (raw === null) return { status: 'none' };
    const record = parseDraft(raw, scope);
    if (!record || !sameV2StandaloneDraftWatermark(record.baseWatermark, currentWatermark)) {
      return { status: 'stale' };
    }
    return { status: 'saved', fields: record.fields };
  } catch (error) {
    return { status: isCorruptDraftError(error) ? 'corrupt' : 'unavailable' };
  }
}

export function writeV2StandaloneDraft(
  storage: V2StandaloneDraftStorage | null,
  scope: V2StandaloneDraftScope,
  baseWatermark: V2StandaloneDraftWatermark,
  fields: V2StandaloneDraftFields,
  currentWatermark: V2StandaloneDraftWatermark,
): DraftWriteResult {
  if (!scope.ownerUid || !scope.projectId) return 'stale';
  if (!storage) return 'unavailable';
  if (!sameV2StandaloneDraftWatermark(baseWatermark, currentWatermark)) return 'stale';
  try {
    const key = getV2StandaloneDraftKey(scope);
    const existingRaw = storage.getItem(key);
    if (existingRaw !== null) {
      const existing = parseDraft(existingRaw, scope);
      if (!existing || !sameV2StandaloneDraftWatermark(existing.baseWatermark, baseWatermark)) return 'stale';
    }
    storage.setItem(key, JSON.stringify(makeDraftRecord(scope, baseWatermark, fields)));
    return 'saved';
  } catch (error) {
    return isCorruptDraftError(error) ? 'corrupt' : 'unavailable';
  }
}

export function discardV2StandaloneDraft(
  storage: V2StandaloneDraftStorage | null,
  scope: V2StandaloneDraftScope,
): boolean {
  if (!storage || !scope.ownerUid || !scope.projectId) return false;
  try {
    storage.removeItem(getV2StandaloneDraftKey(scope));
    return true;
  } catch {
    return false;
  }
}

export function finishV2StandaloneDraftAfterRun(
  storage: V2StandaloneDraftStorage | null,
  scope: V2StandaloneDraftScope,
  submittedFields: V2StandaloneDraftFields,
  currentFields: V2StandaloneDraftFields,
  submittedWatermark: V2StandaloneDraftWatermark,
  updatedWatermark: V2StandaloneDraftWatermark,
  preserveDraftOnNoChange = false,
): 'cleared' | 'rebased' | 'preserved' | 'corrupt' | 'unavailable' {
  if (!scope.ownerUid || !scope.projectId) return 'preserved';
  if (!storage) return 'unavailable';
  try {
    const key = getV2StandaloneDraftKey(scope);
    const latestRaw = storage.getItem(key);
    if (latestRaw === null) return 'cleared';
    const latest = parseDraft(latestRaw, scope);
    if (!latest || !sameV2StandaloneDraftWatermark(latest.baseWatermark, submittedWatermark) ||
        !sameV2StandaloneDraftFields(latest.fields, submittedFields)) {
      return 'preserved';
    }
    const hasPendingHooks = currentFields.pendingHooks?.length === 5;
    if (sameV2StandaloneDraftFields(submittedFields, currentFields) &&
        !preserveDraftOnNoChange && !hasPendingHooks) {
      storage.removeItem(key);
      return 'cleared';
    }
    storage.setItem(key, JSON.stringify(makeDraftRecord(scope, updatedWatermark, currentFields)));
    return 'rebased';
  } catch (error) {
    return isCorruptDraftError(error) ? 'corrupt' : 'unavailable';
  }
}

export interface V2StandaloneDraftDebouncerOptions {
  storage: V2StandaloneDraftStorage | null;
  scope: V2StandaloneDraftScope;
  getActiveScope: () => V2StandaloneDraftScope;
  getCurrentWatermark: () => V2StandaloneDraftWatermark;
  delayMs?: number;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onResult?: (status: DraftWriteResult, fields: V2StandaloneDraftFields) => void;
}

export function createV2StandaloneDraftDebouncer(options: V2StandaloneDraftDebouncerOptions) {
  const setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let timer: unknown | null = null;
  let generation = 0;
  let disposed = false;

  const cancel = () => {
    generation += 1;
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  return {
    schedule(fields: V2StandaloneDraftFields, baseWatermark: V2StandaloneDraftWatermark): void {
      if (disposed || !options.scope.ownerUid || !options.scope.projectId) return;
      cancel();
      const token = generation;
      const snapshot = cloneV2StandaloneDraftFields(fields);
      timer = setTimer(() => {
        timer = null;
        if (disposed || token !== generation) return;
        const currentScope = options.getActiveScope();
        if (currentScope.ownerUid !== options.scope.ownerUid || currentScope.projectId !== options.scope.projectId ||
            !sameV2StandaloneDraftWatermark(baseWatermark, options.getCurrentWatermark())) {
          options.onResult?.('stale', snapshot);
          return;
        }
        options.onResult?.(
          writeV2StandaloneDraft(options.storage, options.scope, baseWatermark, snapshot, options.getCurrentWatermark()),
          snapshot,
        );
      }, options.delayMs ?? 500);
    },
    cancel,
    dispose(): void {
      disposed = true;
      cancel();
    },
  };
}
