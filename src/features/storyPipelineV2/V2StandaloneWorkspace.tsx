import { useEffect, useMemo, useRef, useState } from 'react';
import type { NovelProject, V2PipelineChapterRecord } from '../../core/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { HookBankRecord, StorageRepository } from '../../core/storage/StorageRepository';
import { validateStage1HooksJson } from '../../core/stage1IdeaEngine';
import type { Stage1Hook, Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2VisualStyleId } from '../../core/stage2OutlineEngine';
import { StudioButton, StudioCard, StudioModal, StudioStatusBadge } from '../../components/ui/StudioPrimitives';
import { V2StandaloneController, getNextChapterToRun, getV2StandaloneResumeState, type V2StandaloneControllerState } from './v2StandaloneController';
import {
  cloneV2StandaloneDraftFields, createV2StandaloneDraftDebouncer, createV2StandaloneHookBankRecord,
  createV2StandaloneHookId, discardV2StandaloneDraft, finishV2StandaloneDraftAfterRun,
  getV2StandaloneDraftScopeId, getV2StandaloneDraftStorage,
  getV2StandaloneDraftWatermark, readV2StandaloneDraft, sameV2StandaloneDraftFields,
  sameV2StandaloneDraftWatermark, writeV2StandaloneDraft,
  type V2StandaloneDraftFields, type V2StandaloneDraftScope, type V2StandaloneDraftStatus,
  type V2StandaloneDraftStorage, type V2StandaloneDraftWatermark, type V2StandaloneHookIdBySlot,
} from './v2StandaloneDraft';
import { getChapterActionLabel } from './v2StandaloneUi';

type IdeaField = keyof Stage1Idea;
const fields: Array<{ key: IdeaField; label: string }> = [
  { key: 'title', label: 'Title' }, { key: 'genre_tone', label: 'Genre / Tone' },
  { key: 'setting', label: 'Setting' }, { key: 'hook', label: 'Hook' },
  { key: 'premise', label: 'Premise' }, { key: 'stakes', label: 'Stakes' },
];
const emptyIdea = (): Stage1Idea => ({ title: '', genre_tone: '', setting: '', hook: '', premise: '', stakes: '' });
function createUniqueHookId(usedIds: Set<string>): string {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = createV2StandaloneHookId();
    if (usedIds.has(candidate)) continue;
    usedIds.add(candidate);
    return candidate;
  }
  throw new Error('Secure random generation did not produce a unique Hook Bank ID.');
}
export function tryAcquireV2HookSave(inFlight: Set<string>, scopeId: string, hookId: string): string | null {
  const key = `${scopeId}:${hookId}`;
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  return key;
}
export function releaseV2HookSave(inFlight: Set<string>, key: string): void {
  inFlight.delete(key);
}
const safeRotationReason = (reason: string): string => {
  const value = reason.toLowerCase();
  if (value.includes('credit')) return 'insufficient_credit';
  if (value.includes('429') || value.includes('rate')) return 'rate_limited';
  if (value.includes('timeout')) return 'timeout';
  if (value.includes('network')) return 'network_error';
  return 'provider_fallback';
};
export const safeDisplayValue = (value: unknown): string => {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'object') return String(value);
  if (Array.isArray(value) && value.every((item) => item === null || item === undefined || typeof item !== 'object')) {
    return value.map((item) => item === null || item === undefined ? '' : String(item)).join(', ');
  }
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return '';
  }
};
const styles: Array<{ id: Stage2VisualStyleId; label: string }> = [
  { id: 'realistic_film', label: 'Realistic Film' },
  { id: 'dark_2d_anime', label: 'Dark 2D Anime' },
  { id: 'stylized_3d', label: 'Stylized 3D' },
];

export interface V2StandaloneWorkspaceProps {
  developerMode?: boolean;
  project: NovelProject | null;
  ownerUid: string;
  byok: StudioByokContext | null;
  repo: StorageRepository;
  onProjectUpdated: (project: NovelProject) => void;
  getActiveProjectId: () => string | null;
  isRunLocked?: boolean;
  onRunningChange?: (running: boolean) => boolean | void;
}
export function V2StandaloneWorkspace({ developerMode = false, project, ownerUid, byok, repo, onProjectUpdated, getActiveProjectId, isRunLocked = false, onRunningChange }: V2StandaloneWorkspaceProps) {
  const projectId = project?.project.project_id ?? '';
  const [controllerState, setControllerState] = useState<V2StandaloneControllerState>({ running: false, error: null, keyRotations: [], callBudget: project?.v2Pipeline?.callBudget ?? null });
  const projectRef = useRef(project);
  projectRef.current = project;
  const [idea, setIdea] = useState<Stage1Idea>(() => ({ ...emptyIdea(), ...(project?.v2Pipeline?.stage1 ?? {}) }));
  const [userHint, setUserHint] = useState('');
  const [targetChapters, setTargetChapters] = useState(project?.v2Pipeline?.targetChapters ?? 2);
  const [visualStyleId, setVisualStyleId] = useState<Stage2VisualStyleId>(project?.v2Pipeline?.visualStyleId ?? 'realistic_film');
  const [protagonistName, setProtagonistName] = useState('');
  const [endingHint, setEndingHint] = useState('');
  const [pendingHooks, setPendingHooks] = useState<Stage1Hook[]>([]);
  const [selectedHookId, setSelectedHookId] = useState<string | null>(null);
  const [hookIdBySlot, setHookIdBySlot] = useState<V2StandaloneHookIdBySlot>({});
  const [hookRailCollapsed, setHookRailCollapsed] = useState(false);
  const [hookBankRecords, setHookBankRecords] = useState<Record<string, HookBankRecord>>({});
  const [savingHookSlots, setSavingHookSlots] = useState<string[]>([]);
  const [hookSaveErrors, setHookSaveErrors] = useState<Record<string, string>>({});
  const [hookRailError, setHookRailError] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<V2StandaloneDraftStatus>('none');
  const [draftReadyScope, setDraftReadyScope] = useState('');
  const draftScope: V2StandaloneDraftScope = { ownerUid, projectId };
  const draftScopeId = getV2StandaloneDraftScopeId(draftScope);
  const mountedRef = useRef(true);
  const latestOwnerUidRef = useRef(ownerUid);
  latestOwnerUidRef.current = ownerUid;
  const latestProjectIdRef = useRef(projectId);
  latestProjectIdRef.current = projectId;
  const latestDraftScopeIdRef = useRef(draftScopeId);
  latestDraftScopeIdRef.current = draftScopeId;
  const inFlightHookSavesRef = useRef(new Set<string>());
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  const draftScopeRef = useRef(draftScope);
  draftScopeRef.current = draftScope;
  const projectWatermark = getV2StandaloneDraftWatermark(project);
  const projectWatermarkRef = useRef<V2StandaloneDraftWatermark>(projectWatermark);
  projectWatermarkRef.current = projectWatermark;
  const draftStorageRef = useRef<V2StandaloneDraftStorage | null>(null);
  const draftWriterRef = useRef<ReturnType<typeof createV2StandaloneDraftDebouncer> | null>(null);
  const draftBaseWatermarkRef = useRef<V2StandaloneDraftWatermark>(projectWatermark);
  const currentDraftFields: V2StandaloneDraftFields = {
    idea: { ...idea }, userHint, targetChapters, visualStyleId, protagonistName, endingHint,
    pendingHooks, selectedHookId, hookIdBySlot,
  };
  const draftFieldsRef = useRef<V2StandaloneDraftFields>(currentDraftFields);
  draftFieldsRef.current = currentDraftFields;
  const draftBaselineFieldsRef = useRef<V2StandaloneDraftFields>(currentDraftFields);
  const [copyFeedback, setCopyFeedback] = useState<'Copied' | 'Copy failed' | null>(null);
  const [activeRunLabel, setActiveRunLabel] = useState<string | null>(null);
  const runSequenceRef = useRef(0);
  const activeRunIdRef = useRef<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [forceConfirmChapter, setForceConfirmChapter] = useState<number | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<{
    runLabel: string;
    title: string;
    description: string;
    items: string[];
    action: () => Promise<unknown>;
  } | null>(null);
  const [activeTab, setActiveTab] = useState<'s1' | 's2' | 'chapters'>('s1');
  const [menuOpen, setMenuOpen] = useState(false);
  const [chapterSubTab, setChapterSubTab] = useState<'s3' | 's4' | 's5'>('s3');
  const [selectedChapterNumber, setSelectedChapterNumber] = useState<number | null>(null);
  const changeTab = (nextTab: typeof activeTab) => {
    setCopyFeedback(null);
    setMenuOpen(false);
    setActiveTab(nextTab);
  };
  const byokRef = useRef(byok);
  byokRef.current = byok;
  useEffect(() => {
    let active = true;
    setHookBankRecords({});
    if (!ownerUid) return () => { active = false; };
    void repo.listHookBankRecords(ownerUid).then((records) => {
      if (!active) return;
      const owned = records.filter((record) => record.owner_uid === ownerUid);
      setHookBankRecords(Object.fromEntries(owned.map((record) => [record.hook_id, record])));
    }).catch(() => {
      if (active) setHookBankRecords({});
    });
    return () => { active = false; };
  }, [ownerUid, repo]);
  const onProjectUpdatedRef = useRef(onProjectUpdated);
  const getActiveProjectIdRef = useRef(getActiveProjectId);
  onProjectUpdatedRef.current = onProjectUpdated;
  getActiveProjectIdRef.current = getActiveProjectId;
  const controller = useMemo(() => {
    if (!ownerUid || !projectId) return null;
    return new V2StandaloneController({
      ownerUid, projectId, repo, byok: byok ?? undefined, getByok: () => byokRef.current,
      getActiveProjectId: () => getActiveProjectIdRef.current(),
      onProjectUpdated: (updated) => onProjectUpdatedRef.current(updated),
      onState: setControllerState,
      onRunningChange,
    });
  }, [ownerUid, projectId, repo]);
  useEffect(() => () => { controller?.cancel(); if (copyTimerRef.current) clearTimeout(copyTimerRef.current); }, [controller]);
  useEffect(() => {
    const current = projectRef.current;
    const savedFields: V2StandaloneDraftFields = {
      idea: { ...emptyIdea(), ...(current?.v2Pipeline?.stage1 ?? {}) },
      userHint: '',
      targetChapters: current?.v2Pipeline?.targetChapters ?? 2,
      visualStyleId: current?.v2Pipeline?.visualStyleId ?? 'realistic_film',
      protagonistName: '',
      endingHint: '',
    };
    const watermark = getV2StandaloneDraftWatermark(current);
    const scope = { ownerUid, projectId };
    const scopeId = getV2StandaloneDraftScopeId(scope);
    const storage = getV2StandaloneDraftStorage();
    draftStorageRef.current = storage;
    draftBaseWatermarkRef.current = watermark;
    projectWatermarkRef.current = watermark;
    const restored = ownerUid && projectId
      ? readV2StandaloneDraft(storage, scope, watermark)
      : { status: 'none' as const };
    let initialFields = cloneV2StandaloneDraftFields(
      restored.status === 'saved' && restored.fields ? restored.fields : savedFields,
    );
    setHookRailError(null);
    if (ownerUid && projectId && initialFields.pendingHooks?.length) {
      const ids: V2StandaloneHookIdBySlot = { ...initialFields.hookIdBySlot };
      try {
        const usedIds = new Set(Object.values(ids).filter((id): id is string => typeof id === 'string'));
        for (const hook of initialFields.pendingHooks) {
          if (!ids[hook.id as keyof V2StandaloneHookIdBySlot]) {
            ids[hook.id as keyof V2StandaloneHookIdBySlot] = createUniqueHookId(usedIds);
          }
        }
        initialFields = cloneV2StandaloneDraftFields({ ...initialFields, hookIdBySlot: ids });
      } catch {
        setHookRailError('Secure random generation is unavailable; hooks remain available but cannot be saved yet.');
      }
    }
    setIdea(initialFields.idea);
    setTargetChapters(initialFields.targetChapters);
    setVisualStyleId(initialFields.visualStyleId);
    setUserHint(initialFields.userHint);
    setProtagonistName(initialFields.protagonistName);
    setEndingHint(initialFields.endingHint);
    setPendingHooks(initialFields.pendingHooks ?? []);
    setSelectedHookId(initialFields.selectedHookId ?? null);
    setHookIdBySlot(initialFields.hookIdBySlot ?? {});
    setSavingHookSlots([]);
    setHookSaveErrors({});
    setHookRailCollapsed(
      (initialFields.pendingHooks?.length ?? 0) === 5 &&
      Boolean(initialFields.idea.title.trim()) &&
      !current?.v2Pipeline?.stage1ApprovedHash,
    );
    draftFieldsRef.current = initialFields;
    draftBaselineFieldsRef.current = initialFields;
    setDraftStatus(restored.status);
    if (initialFields.pendingHooks?.length && ownerUid && projectId &&
        (restored.status === 'saved' || restored.status === 'none')) {
      const flushResult = writeV2StandaloneDraft(storage, scope, watermark, initialFields, watermark);
      if (flushResult === 'saved') {
        draftBaselineFieldsRef.current = cloneV2StandaloneDraftFields(initialFields);
        setDraftStatus('saved');
      } else if (flushResult !== 'stale') {
        setDraftStatus(flushResult);
      }
    }
    setDraftReadyScope(scopeId);
    setForceConfirmChapter(null);
    setPendingConfirmation(null);
    activeRunIdRef.current = null;
    setActiveRunLabel(null);
    setControllerState({
      running: false,
      error: null,
      keyRotations: (current?.v2Pipeline?.keyRotations ?? []).map((item) => ({
        fromLabel: /^Key [0-9]+$/.test(item.fromLabel) ? item.fromLabel : 'Key slot',
        toLabel: /^Key [0-9]+$/.test(item.toLabel) ? item.toLabel : 'Key slot',
        reason: safeRotationReason(item.reason),
        ...(item.stage ? { stage: item.stage } : {}),
        timestamp: item.timestamp,
      })),
      callBudget: current?.v2Pipeline?.callBudget ?? null,
    });
    if (!ownerUid || !projectId) {
      draftWriterRef.current = null;
      return;
    }
    const writer = createV2StandaloneDraftDebouncer({
      storage, scope,
      getActiveScope: () => draftScopeRef.current,
      getCurrentWatermark: () => projectWatermarkRef.current,
      onResult: (status, savedFields) => {
        if (status === 'saved') draftBaselineFieldsRef.current = cloneV2StandaloneDraftFields(savedFields);
        setDraftStatus(status);
      },
    });
    draftWriterRef.current = writer;
    return () => {
      writer.dispose();
      if (draftWriterRef.current === writer) draftWriterRef.current = null;
    };
  }, [ownerUid, projectId]);

  const watermarkSignature = JSON.stringify(projectWatermark);
  useEffect(() => {
    if (!draftReadyScope || draftReadyScope !== draftScopeId) return;
    if (sameV2StandaloneDraftWatermark(draftBaseWatermarkRef.current, projectWatermarkRef.current)) return;
    draftWriterRef.current?.cancel();
    const hasUnsavedEdits = !sameV2StandaloneDraftFields(draftFieldsRef.current, draftBaselineFieldsRef.current);
    if (draftStatus === 'saved' || hasUnsavedEdits) setDraftStatus('stale');
    else draftBaseWatermarkRef.current = projectWatermarkRef.current;
  }, [draftReadyScope, draftScopeId, draftStatus, ownerUid, projectId, watermarkSignature]);

  useEffect(() => {
    if (!ownerUid || !projectId || draftReadyScope !== draftScopeId ||
        draftStatus === 'stale' || draftStatus === 'corrupt' || draftStatus === 'unavailable') return;
    if (sameV2StandaloneDraftFields(draftFieldsRef.current, draftBaselineFieldsRef.current)) return;
    draftWriterRef.current?.schedule(draftFieldsRef.current, draftBaseWatermarkRef.current);
  }, [draftReadyScope, draftScopeId, draftStatus, ownerUid, projectId, idea, userHint, targetChapters, visualStyleId, protagonistName, endingHint, pendingHooks, selectedHookId, hookIdBySlot]);
  const pipeline = project?.v2Pipeline?.mode === 'standalone' ? project.v2Pipeline : null;
  const gate1 = !!pipeline?.stage1ApprovedHash;
  const gate2 = !!pipeline?.stage2ApprovedHash && !!pipeline?.standalone_provenance;
  const nextChapter = getNextChapterToRun(project);
  const busy = controllerState.running;
  const run = async (label: string, action: () => Promise<unknown>) => {
    const runId = ++runSequenceRef.current;
    const ownsActiveRun = activeRunIdRef.current === null;
    if (ownsActiveRun) {
      activeRunIdRef.current = runId;
      setActiveRunLabel(label);
    }
    try { await action(); } catch { /* controller exposes the sanitized error */ }
    finally {
      if (activeRunIdRef.current === runId) {
        activeRunIdRef.current = null;
        setActiveRunLabel(null);
      }
    }
  };
  const syncFlushDraftFields = (fieldsToSave: V2StandaloneDraftFields) => {
    draftWriterRef.current?.cancel();
    const snapshot = cloneV2StandaloneDraftFields(fieldsToSave);
    draftFieldsRef.current = snapshot;
    if (!ownerUid || !projectId) return 'stale' as const;
    const result = writeV2StandaloneDraft(
      draftStorageRef.current,
      draftScopeRef.current,
      draftBaseWatermarkRef.current,
      snapshot,
      projectWatermarkRef.current,
    );
    if (result === 'saved') draftBaselineFieldsRef.current = cloneV2StandaloneDraftFields(snapshot);
    setDraftStatus(result === 'stale' ? 'stale' : result);
    return result;
  };
  const finishDraftForSuccessfulRun = (
    submittedFields: V2StandaloneDraftFields,
    submittedWatermark: V2StandaloneDraftWatermark,
    updated: NovelProject,
    eligible: boolean,
    preserveDraftOnNoChange = false,
  ) => {
    if (!eligible) return;
    draftWriterRef.current?.cancel();
    const currentFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const nextWatermark = getV2StandaloneDraftWatermark(updated);
    const result = finishV2StandaloneDraftAfterRun(
      draftStorageRef.current, draftScopeRef.current, submittedFields, currentFields, submittedWatermark, nextWatermark,
      preserveDraftOnNoChange,
    );
    draftBaseWatermarkRef.current = nextWatermark;
    projectWatermarkRef.current = nextWatermark;
    draftBaselineFieldsRef.current = currentFields;
    setDraftStatus(result === 'cleared' ? 'none' : result === 'rebased' ? 'saved' : result === 'preserved' ? 'stale' : result === 'corrupt' ? 'corrupt' : 'unavailable');
  };
  const runStage1WithDraft = async (input: { idea?: Stage1Idea; targetChapters?: number; userHint?: string }) => {
    if (!controller || !project || draftReadyScope !== draftScopeId) return null;
    const submittedFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const submittedWatermark = { ...draftBaseWatermarkRef.current };
    const eligible = draftStatus !== 'stale' && sameV2StandaloneDraftWatermark(submittedWatermark, projectWatermarkRef.current);
    draftWriterRef.current?.cancel();
    const saveResult = writeV2StandaloneDraft(draftStorageRef.current, draftScopeRef.current, submittedWatermark, submittedFields, projectWatermarkRef.current);
    setDraftStatus(saveResult === 'stale' ? 'stale' : saveResult);
    const updated = await controller.runStage1(input);
    if (updated) finishDraftForSuccessfulRun(submittedFields, submittedWatermark, updated, eligible && saveResult !== 'stale');
    return updated;
  };
  const runStage2WithDraft = async (input: { targetChapters: number; visualStyleId: Stage2VisualStyleId; protagonist_name?: string; ending_hint?: string }) => {
    if (!controller || !project || draftReadyScope !== draftScopeId) return null;
    const submittedFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const submittedWatermark = { ...draftBaseWatermarkRef.current };
    const eligible = draftStatus !== 'stale' && sameV2StandaloneDraftWatermark(submittedWatermark, projectWatermarkRef.current);
    draftWriterRef.current?.cancel();
    const saveResult = writeV2StandaloneDraft(draftStorageRef.current, draftScopeRef.current, submittedWatermark, submittedFields, projectWatermarkRef.current);
    setDraftStatus(saveResult === 'stale' ? 'stale' : saveResult);
    const updated = await controller.runStage2(input);
    if (updated) finishDraftForSuccessfulRun(submittedFields, submittedWatermark, updated, eligible && saveResult !== 'stale');
    return updated;
  };
  const discardLocalDraft = () => {
    draftWriterRef.current?.cancel();
    const discarded = discardV2StandaloneDraft(draftStorageRef.current, draftScopeRef.current);
    const current = projectRef.current;
    const fields = cloneV2StandaloneDraftFields({
      idea: { ...emptyIdea(), ...(current?.v2Pipeline?.stage1 ?? {}) },
      userHint: '', targetChapters: current?.v2Pipeline?.targetChapters ?? 2,
      visualStyleId: current?.v2Pipeline?.visualStyleId ?? 'realistic_film',
      protagonistName: '', endingHint: '',
    });
    setIdea(fields.idea);
    setUserHint(fields.userHint);
    setTargetChapters(fields.targetChapters);
    setVisualStyleId(fields.visualStyleId);
    setProtagonistName(fields.protagonistName);
    setEndingHint(fields.endingHint);
    draftFieldsRef.current = fields;
    draftBaselineFieldsRef.current = fields;
    const watermark = getV2StandaloneDraftWatermark(current);
    draftBaseWatermarkRef.current = watermark;
    projectWatermarkRef.current = watermark;
    setDraftStatus(discarded ? 'none' : 'unavailable');
  };

  const requestConfirmation = (runLabel: string, title: string, description: string, items: string[], action: () => Promise<unknown>) => {
    if (items.length === 0) {
      void run(runLabel, action);
      return;
    }
    setPendingConfirmation({ runLabel, title, description, items, action });
  };
  const hooksBelongToActiveScope = draftReadyScope === draftScopeId;
  const visiblePendingHooks = hooksBelongToActiveScope ? pendingHooks : [];
  const selectedPendingHook = visiblePendingHooks.find((hook) => hook.id === selectedHookId) ?? null;
  const getOwnedHookBankRecord = (hook: Stage1Hook): HookBankRecord | undefined => {
    const durableId = hookIdBySlot[hook.id as keyof V2StandaloneHookIdBySlot];
    const record = durableId ? hookBankRecords[durableId] : undefined;
    return record?.owner_uid === ownerUid ? record : undefined;
  };
  const isHookBankRecordProtected = (hook: Stage1Hook): boolean => {
    const record = getOwnedHookBankRecord(hook);
    return !!record && ['saved', 'used', 'archived'].includes(record.status);
  };
  const unsavedPendingHookItems = visiblePendingHooks
    .filter((hook) => !isHookBankRecordProtected(hook))
    .map((hook) => hook.id + ': ' + hook.title);
  const hasUnsavedPendingHooks = unsavedPendingHookItems.length > 0;

  const generateFiveHooks = async () => {
    if (!controller || !project || !byok || !hooksBelongToActiveScope) return null;
    setHookRailError(null);
    try {
      // Allocate all durable IDs before dispatch so a missing secure RNG never burns a Call A.
      const usedIds = new Set<string>();
      const nextUniqueId = () => createUniqueHookId(usedIds);
      const freshIds: V2StandaloneHookIdBySlot = {
        H1: nextUniqueId(),
        H2: nextUniqueId(),
        H3: nextUniqueId(),
        H4: nextUniqueId(),
        H5: nextUniqueId(),
      };
      const generated = await controller.runStage1Hooks({ targetChapters, userHint });
      if (generated === null) {
        setHookRailError(null);
        return null;
      }
      const hooks = validateStage1HooksJson(JSON.stringify(generated));
      const ids = Object.fromEntries(hooks.map((hook) => [
        hook.id,
        freshIds[hook.id as keyof V2StandaloneHookIdBySlot],
      ])) as V2StandaloneHookIdBySlot;
      const nextFields = cloneV2StandaloneDraftFields({
        ...draftFieldsRef.current,
        pendingHooks: hooks,
        selectedHookId: hooks[0]?.id ?? null,
        hookIdBySlot: ids,
      });
      setPendingHooks(hooks);
      setSelectedHookId(nextFields.selectedHookId ?? null);
      setHookIdBySlot(nextFields.hookIdBySlot ?? {});
      setHookSaveErrors({});
      setHookRailCollapsed(false);
      const flushResult = syncFlushDraftFields(nextFields);
      if (flushResult !== 'saved') {
        setHookRailError('Five hooks were generated, but the staging draft could not be saved on this device.');
      }
      return hooks;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        setHookRailError(null);
        return null;
      }
      setHookRailError(
        error instanceof Error && error.message.includes('Secure random')
          ? error.message
          : 'Call A failed or returned invalid JSON. Existing hooks were kept.',
      );
      throw error;
    }
  };

  const saveHookToBank = async (hook: Stage1Hook) => {
    if (!ownerUid || !project || !hooksBelongToActiveScope) return;
    if (isHookBankRecordProtected(hook)) return;
    const saveOwnerUid = ownerUid;
    const saveProjectId = projectId;
    const saveScopeId = draftScopeId;
    const lockKey = tryAcquireV2HookSave(inFlightHookSavesRef.current, saveScopeId, hook.id);
    if (!lockKey) return;
    const isCurrentSaveScope = () =>
      mountedRef.current &&
      latestOwnerUidRef.current === saveOwnerUid &&
      latestProjectIdRef.current === saveProjectId &&
      latestDraftScopeIdRef.current === saveScopeId;
    setSavingHookSlots((current) => current.includes(hook.id) ? current : [...current, hook.id]);
    setHookSaveErrors((current) => {
      const next = { ...current };
      delete next[hook.id];
      return next;
    });
    try {
      let durableId = hookIdBySlot[hook.id as keyof V2StandaloneHookIdBySlot];
      if (!durableId) {
        durableId = createUniqueHookId(new Set(
          Object.values(hookIdBySlot).filter((id): id is string => typeof id === 'string'),
        ));
        const nextIds = { ...hookIdBySlot, [hook.id]: durableId } as V2StandaloneHookIdBySlot;
        setHookIdBySlot(nextIds);
        const nextFields = cloneV2StandaloneDraftFields({
          ...draftFieldsRef.current,
          pendingHooks,
          selectedHookId,
          hookIdBySlot: nextIds,
        });
        syncFlushDraftFields(nextFields);
      }
      const existingRecord = hookBankRecords[durableId] ??
        await repo.getHookBankRecord(saveOwnerUid, durableId);
      if (!isCurrentSaveScope()) return;
      const record = createV2StandaloneHookBankRecord({
        ownerUid: saveOwnerUid,
        hookId: durableId,
        hook,
        sourceProjectId: saveProjectId || null,
        existingRecord: existingRecord ?? undefined,
      });
      const saved = await repo.saveHookBankRecord(saveOwnerUid, record);
      if (!isCurrentSaveScope()) return;
      if (saved.owner_uid !== saveOwnerUid || saved.hook_id !== durableId) {
        throw new Error('Hook Bank returned an unexpected record.');
      }
      setHookBankRecords((current) => ({ ...current, [saved.hook_id]: saved }));
    } catch {
      if (!isCurrentSaveScope()) return;
      setHookSaveErrors((current) => ({
        ...current,
        [hook.id]: 'Save failed. This hook remains unsaved; retry to save it.',
      }));
    } finally {
      releaseV2HookSave(inFlightHookSavesRef.current, lockKey);
      if (isCurrentSaveScope()) {
        setSavingHookSlots((current) => current.filter((slot) => slot !== hook.id));
      }
    }
  };

  const clearPendingHooksNow = async () => {
    if (!hooksBelongToActiveScope) return;
    const clearedFields = cloneV2StandaloneDraftFields({
      ...draftFieldsRef.current,
      pendingHooks: [],
      selectedHookId: null,
      hookIdBySlot: {},
    });
    setPendingHooks([]);
    setSelectedHookId(null);
    setHookIdBySlot({});
    setHookSaveErrors({});
    setHookRailError(null);
    setHookRailCollapsed(false);
    syncFlushDraftFields(clearedFields);
  };

  const requestClearPendingHooks = () => {
    if (pendingHooks.length === 0) return;
    if (hasUnsavedPendingHooks) {
      requestConfirmation(
        'Clearing S1 hooks',
        'Confirm clear hooks',
        'Unsaved hooks will be lost; saved hooks stay safe.',
        ['Only the five pending staging hooks will be cleared. Saved Hook Bank records will not be deleted.'],
        clearPendingHooksNow,
      );
      return;
    }
    void clearPendingHooksNow();
  };

  const useSelectedHook = async () => {
    if (!controller || !project || !byok || !hooksBelongToActiveScope || !selectedPendingHook) return null;
    const submittedFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const submittedWatermark = { ...draftBaseWatermarkRef.current };
    const eligible = draftStatus !== 'stale' &&
      sameV2StandaloneDraftWatermark(submittedWatermark, projectWatermarkRef.current);
    const flushResult = syncFlushDraftFields(submittedFields);
    const updated = await controller.runStage1FromHook({
      selectedHook: selectedPendingHook,
      targetChapters,
    });
    if (updated) {
      const nextIdea = { ...emptyIdea(), ...(updated.v2Pipeline?.stage1 ?? {}) };
      setIdea(nextIdea);
      const currentFields = cloneV2StandaloneDraftFields({
        ...draftFieldsRef.current,
        idea: nextIdea,
        pendingHooks,
        selectedHookId,
        hookIdBySlot,
      });
      draftFieldsRef.current = currentFields;
      setHookRailCollapsed(true);
      finishDraftForSuccessfulRun(
        submittedFields,
        submittedWatermark,
        updated,
        eligible && flushResult !== 'stale',
        true,
      );
    }
    return updated;
  };

  const approveGate1AndClearStaging = async () => {
    if (!controller || !project || !hooksBelongToActiveScope) return null;
    const submittedFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const submittedWatermark = { ...draftBaseWatermarkRef.current };
    const eligible = draftStatus !== 'stale' &&
      sameV2StandaloneDraftWatermark(submittedWatermark, projectWatermarkRef.current);
    const flushResult = syncFlushDraftFields(submittedFields);
    const updated = await controller.approveStage1();
    if (updated) {
      const clearedFields = cloneV2StandaloneDraftFields({
        ...draftFieldsRef.current,
        pendingHooks: [],
        selectedHookId: null,
        hookIdBySlot: {},
      });
      setPendingHooks([]);
      setSelectedHookId(null);
      setHookIdBySlot({});
      setHookSaveErrors({});
      setHookRailError(null);
      setHookRailCollapsed(false);
      draftFieldsRef.current = clearedFields;
      finishDraftForSuccessfulRun(
        submittedFields,
        submittedWatermark,
        updated,
        eligible && flushResult !== 'stale',
        true,
      );
    }
    return updated;
  };

  const requestApproveGate1 = () => {
    if (!controller || !project || !hooksBelongToActiveScope) return;
    if (unsavedPendingHookItems.length > 0) {
      requestConfirmation(
        'Approving Gate 1',
        developerMode ? 'Confirm Gate 1 approval' : 'Gate 1 အတည်ပြုရန်',
        developerMode
          ? 'Gate 1 approval will clear the unsaved staging hooks below. Saved Hook Bank records remain unchanged.'
          : 'Gate 1 အတည်ပြုပါက အောက်ပါမသိမ်းရသေးသော staging hook များကို ရှင်းမည်။ သိမ်းပြီး Hook Bank record များ မပြောင်းလဲပါ။',
        unsavedPendingHookItems,
        approveGate1AndClearStaging,
      );
      return;
    }
    void run('Approving Gate 1', approveGate1AndClearStaging);
  };

  const copy = async (value: unknown) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(text);
      setCopyFeedback('Copied');
    } catch {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.pointerEvents = 'none';
        document.body.appendChild(textarea);
        try {
          textarea.focus();
          textarea.select();
          const copied = document.execCommand('copy');
          if (!copied) throw new Error('Copy command failed');
        } finally {
          if (textarea.parentNode) textarea.parentNode.removeChild(textarea);
        }
        setCopyFeedback('Copied');
      } catch {
        setCopyFeedback('Copy failed');
      }
    }
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => setCopyFeedback(null), 1800);
  };
  const chapters = [...(pipeline?.chapters ?? [])].sort((a, b) => a.chapter_number - b.chapter_number);
  const shotCount = chapters.reduce((total, chapter) => total + (chapter.shots?.length ?? 0), 0);
  const chaptersForCopy = chapters.map((chapter) => {
    const copyChapter = { ...chapter };
    delete copyChapter.stage5SceneCheckpoints;
    return copyChapter;
  });
  const chapterCountLabel = (count: number) => count === 1 ? 'အခန်း ၁ ခန်း' : 'အခန်း ' + count + ' ခန်း';
  const s1ResetItems = [
    ...(pipeline?.stage1ApprovedHash ? ['Gate 1'] : []),
    ...(pipeline?.stage2 || pipeline?.stage2ApprovedHash || pipeline?.standalone_provenance ? ['S2'] : []),
    ...(chapters.length > 0 ? [chapterCountLabel(chapters.length)] : []),
  ];
  const s2ResetItems = [
    developerMode
      ? 'Gate 2 approval hash and standalone provenance will be cleared.'
      : 'Gate 2 အတည်ပြု hash နှင့် standalone provenance ကို ရှင်းလင်းမည်။',
    developerMode
      ? 'All chapter and shot work-in-progress data and checkpoints will be wiped.'
      : 'ရှိပြီးသား chapter / shot WIP data နှင့် checkpoint များအားလုံးကို ဖျက်မည်။',
    ...(chapters.length > 0 ? [chapterCountLabel(chapters.length)] : []),
    ...(shotCount > 0 ? ['ရိုက်ချက် ' + shotCount + ' ခု'] : []),
  ];
  const outline = pipeline?.stage2 as {
    visual_style?: string;
    ending_direction?: string;
    world_rule?: string[];
    characters?: Array<{ id: string; name: string; role?: string; visual_lock?: string; voice_tone?: string; gender?: string }>;
    locations?: Array<{ id: string; name: string; visual_lock?: string }>;
    chapters?: Array<{ ch: number; title: string; summary: string; turn?: string; chars?: string[]; loc?: string }>;
    warnings?: Array<{ code?: string; message?: string; chapter?: number; value?: string }>;
    normalizationWarnings?: Array<{ code?: string; message?: string; chapter?: number; value?: string }>;
  } | undefined;
  const selectedChapter = chapters.find((item) => item.chapter_number === selectedChapterNumber) ?? chapters[0] ?? null;
  const stage3Data = selectedChapter?.stage3 as { beats?: Array<Record<string, unknown>> } | undefined;
  const stage4Data = selectedChapter?.stage4 as { state_in?: string; scenes?: Array<Record<string, unknown>>; state_out?: string } | undefined;
  const stage5Data = selectedChapter?.stage5 as { shots?: Array<Record<string, unknown>>; warnings?: string[] } | undefined;
  const stage5Shots = Array.isArray(stage5Data?.shots) ? stage5Data.shots : [];
  const stage2Warnings = [...(outline?.warnings ?? []), ...(outline?.normalizationWarnings ?? [])];
  const locationLabel = (id: string | undefined) => id ? (outline?.locations?.find((item) => item.id === id)?.name ?? id) : '—';
  const characterLabel = (id: string) => outline?.characters?.find((item) => item.id === id)?.name ?? id;
  const toggleLegacyBlueprint = () => {
    const legacyToggle = document.querySelector<HTMLButtonElement>('[data-testid="v2-legacy-controls"] button');
    if (legacyToggle && !legacyToggle.disabled) legacyToggle.click();
    setMenuOpen(false);
  };

  return (
    <>
      <style>{`
[data-testid="v2-legacy-controls"]:has(~ [data-testid="v2-standalone-workspace"]) { display: none !important; }
[data-testid="workflow-live-controls-container"] {
  position: fixed !important;
  top: calc(env(safe-area-inset-top, 0px) + 9.5rem);
  left: max(0.5rem, calc((100vw - 64rem) / 2));
  right: max(0.5rem, calc((100vw - 64rem) / 2));
  z-index: 60;
  max-height: 32vh;
  overflow-y: auto;
}
`}</style>
      <div className="relative mx-auto flex w-full min-w-0 max-w-5xl flex-col gap-3 overflow-x-hidden bg-[#0B1020] px-2 py-3 text-[#F1F5F9] leading-[1.68] sm:px-4" data-testid="v2-standalone-workspace">
        <header className="sticky top-0 z-20 -mx-2 flex min-w-0 flex-col gap-2 border-b border-[#334155] bg-[#0B1020]/95 px-3 py-2 backdrop-blur sm:-mx-4 sm:px-4">
          <div className="flex min-h-[44px] items-center justify-between gap-3">
            <div className="min-w-0">
              <h1 className="truncate text-lg font-semibold text-[#F1F5F9]">စတူဒီယို <span className="ml-1 text-xs font-medium text-[#94A3B8]">V2</span></h1>
              {developerMode && <p className="truncate text-[10px] text-[#94A3B8]">Dark Studio · Gate 1 / Gate 2</p>}
            </div>
            <button type="button" aria-label="More Studio actions" aria-expanded={menuOpen} aria-controls="v2-more-menu" data-testid="v2-more-menu-toggle" onClick={() => setMenuOpen((value) => !value)} className="min-h-[44px] min-w-[44px] rounded-xl border border-[#475569] bg-[#131B2E] px-3 text-xl font-semibold text-[#F1F5F9] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F59E0B]">...</button>
          </div>
          <nav aria-label="S1 to S5 progress" data-testid="v2-progress-strip" className="grid grid-cols-5 gap-1">
            {([
              { id: 's1', label: 'S1', done: gate1, action: () => changeTab('s1') },
              { id: 's2', label: 'S2', done: gate2, action: () => changeTab('s2') },
              { id: 's3', label: 'S3', done: gate2 && (stage3Data?.beats?.length ?? 0) > 0, action: () => { setChapterSubTab('s3'); changeTab('chapters'); } },
              { id: 's4', label: 'S4', done: gate2 && (stage4Data?.scenes?.length ?? 0) > 0, action: () => { setChapterSubTab('s4'); changeTab('chapters'); } },
              { id: 's5', label: 'S5', done: gate2 && (selectedChapter?.shots?.length ?? 0) > 0, action: () => { setChapterSubTab('s5'); changeTab('chapters'); } },
            ]).map((step) => (
              <button key={step.id} type="button" onClick={step.action} aria-label={step.label + (step.done ? ' completed' : ' pending')} className={'min-h-[40px] rounded-lg border px-1 text-xs font-semibold ' + (step.done ? 'border-[#10B981]/60 bg-[#10B981]/10 text-[#10B981]' : 'border-[#334155] bg-[#131B2E] text-[#94A3B8]')}>
                {step.label}<span className="ml-1" aria-hidden="true">{step.done ? '✓' : '·'}</span>
              </button>
            ))}
          </nav>
        </header>
          {controllerState.keyRotations.length > 0 && (
            <div className="mt-2 flex flex-col gap-1" data-testid="v2-key-rotation-list">
              {controllerState.keyRotations.map((item, index) => {
                const safeFrom = /^Key [1-9][0-9]*$/.test(item.fromLabel) ? item.fromLabel : null;
                const safeTo = /^Key [1-9][0-9]*$/.test(item.toLabel) ? item.toLabel : null;
                const safeKeyLabel = safeTo ?? safeFrom;
                return (
                  <p key={index} className="relative z-0 flex flex-wrap items-center gap-1.5 break-words text-xs text-[#94A3B8]" data-testid="v2-key-rotation-row">
                    {safeKeyLabel ? <><span>{safeFrom && safeTo && safeFrom !== safeTo ? safeFrom + ' → ' + safeTo : safeKeyLabel}</span><span className="rounded bg-[#F59E0B]/15 px-2 py-0.5 text-[#F59E0B]">Rotation #{index + 1}</span></> : <span>{'Rotation #' + (index + 1)}</span>}
                    <span>· {safeRotationReason(item.reason)} · S{item.stage ?? '?'}</span>
                  </p>
                );
              })}
            </div>
          )}
          {menuOpen && (
            <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/65 p-3 sm:items-center" data-testid="v2-more-menu-backdrop" onClick={() => setMenuOpen(false)}>
              <section id="v2-more-menu" role="dialog" aria-modal="true" aria-label="အခြားလုပ်ဆောင်ချက်များ" data-testid="v2-more-menu" onClick={(event) => event.stopPropagation()} className="flex max-h-[85vh] w-full max-w-lg min-w-0 flex-col gap-3 overflow-y-auto rounded-xl border border-[#475569] bg-[#131B2E] p-3 shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-[#F1F5F9]">အခြားလုပ်ဆောင်ချက်များ</h2>
                <button type="button" aria-label="Close more menu" onClick={() => setMenuOpen(false)} className="min-h-[44px] min-w-[44px] rounded-lg border border-[#475569] text-lg text-[#F1F5F9]">×</button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="min-h-[44px] rounded-lg border border-[#475569] bg-[#1E293B] px-2 text-xs text-[#F1F5F9]" onClick={() => copy(pipeline?.stage1 ?? idea)}>{developerMode ? 'Copy S1' : 'စိတ်ကူး ကူးမယ်'}</button>
                <button type="button" className="min-h-[44px] rounded-lg border border-[#475569] bg-[#1E293B] px-2 text-xs text-[#F1F5F9]" onClick={() => copy(outline ?? {})}>{developerMode ? 'Copy S2' : 'အကျဉ်း ကူးမယ်'}</button>
                <button type="button" className="min-h-[44px] rounded-lg border border-[#475569] bg-[#1E293B] px-2 text-xs text-[#F1F5F9]" disabled={chapters.length === 0} onClick={() => copy(chaptersForCopy)}>{developerMode ? 'Copy chapters' : 'အခန်းများ ကူးမယ်'}</button>
                {developerMode && <button type="button" className="min-h-[44px] rounded-lg border border-[#475569] bg-[#1E293B] px-2 text-xs text-[#F1F5F9]" disabled={!selectedChapter} onClick={() => copy({ beats: selectedChapter?.stage3, scenes: selectedChapter?.stage4, shots: selectedChapter?.stage5 })}>Copy S3–S5</button>}
              </div>
              <div className="grid grid-cols-1 gap-2 rounded-lg bg-[#1E293B] p-3 text-xs text-[#94A3B8]">
                <p><strong className="text-[#F1F5F9]">Checkpoint:</strong> S{pipeline?.checkpoint?.stage ?? '—'} · Chapter {pipeline?.checkpoint?.chapter_number ?? '—'}</p>
                <p data-testid="standalone-call-budget"><strong className="text-[#F1F5F9]">AI calls:</strong> {(controllerState.callBudget ?? pipeline?.callBudget)?.used ?? 0} (unlimited)</p>
                {developerMode && <p><strong className="text-[#F1F5F9]">Completed stages:</strong> {(pipeline?.checkpoint?.completed_stages ?? []).join(', ') || '—'}</p>}
              </div>
              {developerMode && <button type="button" data-testid="v2-legacy-blueprint-menu" aria-label="Legacy Blueprint" onClick={toggleLegacyBlueprint} disabled={busy || isRunLocked} className="min-h-[44px] rounded-lg border border-[#6366F1]/50 bg-[#6366F1]/10 px-3 text-sm text-[#F1F5F9] disabled:opacity-40 disabled:cursor-not-allowed">Legacy Blueprint</button>}
              <button type="button" data-testid="v2-reload-checkpoint" disabled={!controller || busy || isRunLocked} onClick={() => { setMenuOpen(false); if (controller) void controller.reload(); }} className="min-h-[44px] rounded-lg bg-[#F59E0B] px-3 text-sm font-semibold text-[#0B1020] disabled:opacity-40 disabled:cursor-not-allowed">Reload checkpoint</button>

              </section>
            </div>
          )}

        {busy && (
          <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3 py-2" data-testid="v2-persistent-run-controls">
            <p role="status" aria-live="polite" data-testid="v2-active-progress" className="min-w-0 text-xs font-semibold text-[#F59E0B]">
              {developerMode ? (activeRunLabel ?? 'V2 run in progress') + ' · In progress' : 'လုပ်ဆောင်နေသည်'}
            </p>
            <button type="button" data-testid="v2-active-cancel" onClick={() => controller?.cancel()} className="min-h-[44px] rounded-lg border border-[#EF4444] bg-[#EF4444]/10 px-4 text-sm font-semibold text-[#F1F5F9]">Cancel</button>
          </div>
        )}
        {copyFeedback && <p data-testid="v2-copy-feedback" role="status" aria-live="polite" className="min-w-0 max-w-full break-words rounded-lg border border-[#10B981]/30 bg-[#10B981]/10 px-3 py-2 text-xs text-[#10B981]">{copyFeedback}</p>}

        <nav role="tablist" aria-label="ဇာတ်လမ်းအဆင့်များ" data-testid="v2-stage-tabs" className="grid grid-cols-3 gap-1">
          {([
            { id: 's1', label: 'S1 စိတ်ကူး' },
            { id: 's2', label: 'S2 အကျဉ်း' },
            { id: 'chapters', label: 'အခန်းများ' },
          ] as const).map(({ id, label }) => (
            <button key={id} type="button" role="tab" aria-selected={activeTab === id} aria-controls={'v2-tab-panel-' + id} data-testid={'v2-tab-' + id} onClick={() => changeTab(id)} className={'min-h-[44px] min-w-0 whitespace-nowrap rounded-xl border px-1 py-2 text-xs font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F59E0B] ' + (activeTab === id ? 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#F59E0B]' : 'border-[#334155] bg-[#131B2E] text-[#94A3B8]')}>
              {label}
            </button>
          ))}
        </nav>
        {controllerState.error && <div role="alert" aria-live="assertive" data-testid="v2-controller-error" className="rounded-xl border border-[#EF4444]/50 bg-[#EF4444]/10 p-3 text-sm text-[#FCA5A5]">{controllerState.error}</div>}

        {activeTab === 's1' && (
          <section id="v2-tab-panel-s1" role="tabpanel" data-testid="v2-tab-panel-s1" className="min-w-0 space-y-3">
            <div className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-[#F1F5F9]">S1 · စိတ်ကူး</h2>
                <span className={'rounded-full px-3 py-1 text-[10px] font-semibold ' + (gate1 ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]')}>{gate1 ? 'GATE 1 APPROVED' : 'DRAFT · GATE 1 PENDING'}</span>
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {fields.map(({ key, label }) => (
                  <label key={key} htmlFor={'v2-s1-' + key} className="min-w-0 space-y-1.5 text-xs text-[#94A3B8]">
                    <span className="flex flex-wrap items-center justify-between gap-2"><span>{({ title: 'ခေါင်းစဉ်', genre_tone: 'အမျိုးအစား / ခံစားမှု', setting: 'နေရာနှင့်ခေတ်', hook: 'ထူးခြားချက်', premise: 'အဓိကအကြောင်းအရာ', stakes: 'အရေးပါမှု' } as Record<string, string>)[key]} <span className="text-[#64748B]">· {key}</span></span></span>
                    <textarea id={'v2-s1-' + key} aria-label={label} value={idea[key]} disabled={busy || isRunLocked} onChange={(event) => setIdea((prev) => ({ ...prev, [key]: event.target.value }))} rows={key === 'premise' || key === 'stakes' ? 3 : 2} className="w-full min-w-0 rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm leading-[1.68] text-[#F1F5F9] outline-none focus:border-[#F59E0B] disabled:opacity-60" />
                  </label>
                ))}
              </div>
              {fields.some(({ key }) => !idea[key].trim()) && <p className="mt-2 text-xs text-[#F59E0B]">{developerMode ? 'Fill all 6 fields to save.' : 'လိုအပ်သော အချက်အလက် ၆ ခု ဖြည့်ပါ။'}</p>}
              <label className="mt-3 block space-y-1.5 text-xs text-[#94A3B8]"><span>အကြံပြုချက် · Optional AI hint</span>
                <textarea aria-label="Optional AI S1 hint" value={userHint} disabled={busy || isRunLocked} onChange={(event) => setUserHint(event.target.value)} rows={2} className="w-full rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm text-[#F1F5F9]" />
              </label>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button type="button" className="min-h-[44px] flex-1 rounded-xl bg-[#F59E0B] px-3 py-2 text-sm font-semibold text-[#0B1020] disabled:opacity-50" disabled={busy || isRunLocked || !byok || !controller || !project || draftReadyScope !== draftScopeId} onClick={() => controller && requestConfirmation('Running S1 · Generate Idea', 'Confirm S1 reset', 'S1 ကို ပြန်ဖန်တီးပါက အောက်ပါအချက်များ reset ဖြစ်ပါမည်။', s1ResetItems, () => runStage1WithDraft({ targetChapters, userHint }))}>AI နဲ့ စိတ်ကူးဖန်တီးမယ်</button>
                <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2 text-sm text-[#F1F5F9] disabled:opacity-50" disabled={busy || isRunLocked || !controller || !project || draftReadyScope !== draftScopeId || fields.some(({ key }) => !idea[key].trim())} onClick={() => controller && requestConfirmation('Running S1 · Manual save', 'Confirm S1 reset', 'S1 ကို ကိုယ်တိုင်သိမ်းပါက အောက်ပါအချက်များ reset ဖြစ်ပါမည်။', s1ResetItems, () => runStage1WithDraft({ idea, targetChapters }))}>{developerMode ? 'Save Manual Idea · 0 AI Calls' : 'ကိုယ်တိုင်သိမ်းမယ်'}</button>
              </div>
            </div>

            {hooksBelongToActiveScope && <section data-testid="v2-s1-hook-rail" className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Option B · Five story hooks</h3>
                  <p className="text-xs text-[#94A3B8]">Generate five candidates, then save only the hooks you choose.</p>
                </div>
                {visiblePendingHooks.length > 0 && <button type="button" data-testid="v2-s1-clear-hooks" disabled={busy || isRunLocked || !project} onClick={requestClearPendingHooks} className="min-h-[36px] rounded-lg border border-[#475569] px-3 text-xs text-[#F1F5F9] disabled:opacity-40">Clear hooks</button>}
              </div>
              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <button type="button" data-testid="v2-s1-generate-hooks" disabled={busy || isRunLocked || !controller || !project || !byok || !hooksBelongToActiveScope} onClick={() => {
                  if (hasUnsavedPendingHooks) {
                    requestConfirmation(
                      'Running S1 · Generate 5 hooks',
                      'Confirm hook regeneration',
                      'Unsaved hooks will be lost; saved hooks stay safe.',
                      ['Only the current unsaved staging hooks will be replaced. Saved Hook Bank records will not be changed.'],
                      generateFiveHooks,
                    );
                  } else {
                    void run('Running S1 · Generate 5 hooks', generateFiveHooks);
                  }
                }} className="min-h-[44px] flex-1 rounded-xl bg-[#F59E0B] px-3 text-sm font-semibold text-[#0B1020] disabled:opacity-50">Generate 5 hooks</button>
                <button type="button" data-testid="v2-s1-use-selected-hook" disabled={busy || isRunLocked || !controller || !project || !byok || !hooksBelongToActiveScope || !selectedPendingHook} onClick={() => void run('Running S1 · Use selected hook', useSelectedHook)} className="min-h-[44px] flex-1 rounded-xl border border-[#6366F1] bg-[#6366F1]/10 px-3 text-sm font-semibold text-[#F1F5F9] disabled:opacity-50">Use selected hook</button>
              </div>
              {hookRailError && <p role="alert" data-testid="v2-s1-hook-rail-error" className="mt-2 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 p-2 text-xs text-[#FCA5A5]">{hookRailError}</p>}
              {visiblePendingHooks.length === 5 && hookRailCollapsed ? (
                <button type="button" data-testid="v2-s1-hooks-collapsed" onClick={() => setHookRailCollapsed(false)} className="mt-3 min-h-[44px] w-full rounded-xl border border-[#475569] bg-[#1E293B] px-3 text-left text-sm font-semibold text-[#F1F5F9]">Saved hooks (5) - open</button>
              ) : visiblePendingHooks.length > 0 ? (
                <div className="mt-3 flex snap-x snap-mandatory gap-2 overflow-x-auto pb-2" data-testid="v2-s1-hook-cards" aria-label="Swipeable S1 hook cards">
                  {visiblePendingHooks.map((hook) => {
                    const durableId = hookIdBySlot[hook.id as keyof V2StandaloneHookIdBySlot];
                    const savedRecord = durableId ? hookBankRecords[durableId] : undefined;
                    const storedStatus = savedRecord?.owner_uid === ownerUid ? savedRecord.status : null;
                    const saveLocked = storedStatus !== null;
                    const saving = savingHookSlots.includes(hook.id);
                    const saveLabel = storedStatus === 'used' ? '✓ Used' : storedStatus === 'archived' ? 'Archived' : saveLocked ? '★ Saved' : '☆ Save';
                    return (
                      <article key={hook.id} data-testid={'v2-s1-hook-card-' + hook.id} className={'w-[min(82vw,19rem)] min-w-[min(82vw,19rem)] snap-start rounded-xl border p-3 ' + (selectedHookId === hook.id ? 'border-[#F59E0B] bg-[#1E293B]' : 'border-[#475569] bg-[#0B1020]')}>
                        <button type="button" aria-pressed={selectedHookId === hook.id} onClick={() => setSelectedHookId(hook.id)} disabled={busy || isRunLocked} className="min-h-[44px] w-full text-left disabled:opacity-60">
                          <span className="block text-xs font-semibold text-[#F59E0B]">{hook.id}</span>
                          <span className="mt-1 block break-words text-sm font-semibold text-[#F1F5F9]">{hook.title}</span>
                          <span className="mt-1 block break-words text-xs text-[#94A3B8]">{hook.genre} · {hook.location}</span>
                          <span className="mt-2 block break-words text-xs text-[#CBD5E1]">{hook.protagonist_name}</span>
                          <span className="mt-1 block whitespace-normal break-words text-xs text-[#94A3B8]">{hook.hook}</span>
                        </button>
                        <button type="button" data-testid={'v2-s1-save-hook-' + hook.id} disabled={busy || isRunLocked || !ownerUid || !project || !hooksBelongToActiveScope || saving || saveLocked} onClick={() => void saveHookToBank(hook)} className="mt-3 min-h-[40px] w-full rounded-lg border border-[#475569] px-3 text-xs font-semibold text-[#F1F5F9] disabled:opacity-50">{saving ? 'Saving…' : saveLabel}</button>
                        {hookSaveErrors[hook.id] && <p role="alert" className="mt-2 text-xs text-[#FCA5A5]">{hookSaveErrors[hook.id]}</p>}
                      </article>
                    );
                  })}
                </div>
              ) : null}
            </section>}

            {draftReadyScope === draftScopeId && (draftStatus === 'saved' || draftStatus === 'stale' || draftStatus === 'corrupt' || draftStatus === 'unavailable') && (
              <div className="flex min-h-[52px] flex-wrap items-center justify-between gap-2 rounded-xl border border-[#475569] bg-[#1E293B] px-3 py-2" data-testid={draftStatus === 'corrupt' ? 'v2-local-draft-corrupt' : 'v2-local-draft-status'}>
                <span role="status" className="min-w-0 text-xs text-[#94A3B8]">{draftStatus === 'stale' ? (developerMode ? 'Local draft is older than the saved project; it was not restored.' : 'Project အသစ်သိမ်းထားသောကြောင့် local draft အဟောင်းကို မတင်ထားပါ။') : draftStatus === 'corrupt' ? (developerMode ? 'Local draft JSON is corrupt and cannot be restored.' : 'Local draft ဖိုင်ပျက်နေသဖြင့် ပြန်မတင်နိုင်ပါ။') : draftStatus === 'unavailable' ? (developerMode ? 'Local draft storage is unavailable on this device.' : 'ဤစက်တွင် local draft သိမ်းဆည်း၍မရပါ။') : (developerMode ? 'Local draft saved on this device.' : 'မသိမ်းရသေးသော ပြင်ဆင်ချက်များကို စက်တွင်း သိမ်းထားသည်။')}</span>
                <button type="button" data-testid="v2-local-draft-discard" disabled={busy || isRunLocked} onClick={discardLocalDraft} className="min-h-[44px] rounded-lg border border-[#475569] px-3 text-xs text-[#F1F5F9] disabled:opacity-40">{draftStatus === 'corrupt' ? (developerMode ? 'Clear' : 'ရှင်းမယ်') : (developerMode ? 'Discard' : 'မသိမ်းတော့ပါ')}</button>
              </div>
            )}

            {gate1 ? (
              <div data-testid="v2-gate1-approved-footer" className="flex flex-col gap-2 rounded-2xl border border-[#10B981]/40 bg-[#10B981]/10 p-3 sm:flex-row sm:items-center">
                <p role="status" className="flex-1 text-sm font-semibold text-[#10B981]">Gate 1 အတည်ပြုပြီးပါပြီ</p>
                <button type="button" className="min-h-[44px] rounded-xl bg-[#10B981] px-4 text-sm font-semibold text-[#0B1020]" onClick={() => changeTab('s2')}>S2 ဆက်မယ်</button>
                <button type="button" className="min-h-[44px] rounded-xl border border-[#F59E0B]/60 px-4 text-sm text-[#F59E0B]" disabled={busy || isRunLocked || !controller || !project || draftReadyScope !== draftScopeId || fields.some(({ key }) => !idea[key].trim())} onClick={() => controller && requestConfirmation('Running S1 · Reset', 'Confirm S1 reset', 'S1 ကို ပြန်သိမ်းပါက Gate 1၊ S2 နှင့် အခန်းများ reset ဖြစ်ပါမည်။', s1ResetItems, () => runStage1WithDraft({ idea, targetChapters }))}>{developerMode ? 'Reset' : 'ပြန်စမယ်'}</button>
              </div>
            ) : (
              <div className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#F59E0B]">Gate 1 · အတည်ပြုရန်</p>
                  <button type="button" className="min-h-[44px] rounded-xl bg-[#6366F1] px-4 text-sm font-semibold text-white" disabled={!pipeline?.stage1 || busy || isRunLocked || !controller || !project || draftReadyScope !== draftScopeId} onClick={requestApproveGate1}>Gate 1 အတည်ပြုမယ်</button>
                </div>
              </div>
            )}
          </section>
        )}

        {activeTab === 's2' && (
          <section id="v2-tab-panel-s2" role="tabpanel" data-testid="v2-tab-panel-s2" className="min-w-0 space-y-3">
            {!gate1 ? (
              <div role="note" data-testid="v2-lock-notice-s2" className="rounded-2xl border border-[#F59E0B]/40 bg-[#131B2E] p-4 text-sm text-[#F1F5F9]">
                <p>Gate 1 အရင် အတည်ပြုပါ</p>
                {developerMode && <label className="mt-3 block text-xs text-[#94A3B8]">Target chapters (1–12)<input aria-label="Target chapters (1–12)" type="number" min={1} max={12} value={targetChapters} disabled readOnly className="mt-1 w-full rounded-lg border border-[#475569] bg-[#0B1020] px-3 py-2" /></label>}
                <button type="button" className="mt-3 min-h-[44px] rounded-xl border border-[#475569] px-4 text-sm" onClick={() => changeTab('s1')}>S1 ကို ပြန်သွားမယ်</button>
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold text-[#F1F5F9]">S2 · အကျဉ်းနှင့် Canon</h2>
                    <span className={'rounded-full px-3 py-1 text-[10px] font-semibold ' + (gate2 ? 'bg-[#10B981]/15 text-[#10B981]' : 'bg-[#F59E0B]/15 text-[#F59E0B]')}>{gate2 ? 'GATE 2 APPROVED' : 'GATE 2 · PENDING'}</span>
                  </div>
                  {pipeline?.stage2 && !gate2 && <p role="status" data-testid="v2-gate2-draft-pending" className="mb-3 rounded-lg border-2 border-[#F59E0B]/70 bg-[#F59E0B]/10 p-3 text-sm font-semibold leading-[1.7] text-[#FDE68A]">S2 မူကြမ်းရှိပြီးပါပြီ။ Gate 2 အတည်ပြုပြီးမှ အခန်းများကို ဆက်လုပ်နိုင်ပါမည်။</p>}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-xs text-[#94A3B8]">အခန်းအရေအတွက် · Target chapters (1–12)
                      <input aria-label="Target chapters (1–12)" type="number" min={1} max={12} value={targetChapters} disabled={busy || isRunLocked} onChange={(event) => setTargetChapters(Math.max(1, Math.min(12, Number(event.target.value) || 1)))} className="min-h-[44px] w-full rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm text-[#F1F5F9]" />
                    </label>
                    <label className="space-y-1 text-xs text-[#94A3B8]">ပုံရိပ်ပုံစံ · Visual style
                      <select aria-label="Visual style" value={visualStyleId} disabled={busy || isRunLocked} onChange={(event) => setVisualStyleId(event.target.value as Stage2VisualStyleId)} className="min-h-[44px] w-full rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm text-[#F1F5F9]">
                        {styles.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1 text-xs text-[#94A3B8]">ဇာတ်လိုက်အမည် · Optional protagonist name
                      <input aria-label="Optional protagonist name" value={protagonistName} disabled={busy || isRunLocked} onChange={(event) => setProtagonistName(event.target.value)} className="min-h-[44px] w-full rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm text-[#F1F5F9]" />
                    </label>
                    <label className="space-y-1 text-xs text-[#94A3B8]">ဇာတ်သိမ်းအကြံပြုချက် · Optional ending hint
                      <input aria-label="Optional ending hint" value={endingHint} disabled={busy || isRunLocked} onChange={(event) => setEndingHint(event.target.value)} className="min-h-[44px] w-full rounded-xl border border-[#475569] bg-[#0B1020] px-3 py-2 text-sm text-[#F1F5F9]" />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    {!gate2 && <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-[#6366F1] bg-[#6366F1]/10 px-3 text-sm text-[#F1F5F9] disabled:opacity-50" disabled={!pipeline?.stage2 || busy || isRunLocked} onClick={() => controller && void run('Approving Gate 2', () => controller.approveStage2())}>Gate 2 အတည်ပြုမယ်</button>}
                    <button type="button" className="min-h-[44px] flex-1 rounded-xl bg-[#F59E0B] px-3 text-sm font-semibold text-[#0B1020] disabled:opacity-50" disabled={busy || isRunLocked || !byok || !controller || !project || draftReadyScope !== draftScopeId} onClick={() => controller && requestConfirmation('Running S2 · Generate / Regen', 'Confirm S2 regeneration', 'S2 ကို Generate / Regen လုပ်ပါက အောက်ပါအခန်းနှင့် shot များ reset ဖြစ်ပါမည်။', s2ResetItems, () => runStage2WithDraft({ targetChapters, visualStyleId, protagonist_name: protagonistName || undefined, ending_hint: endingHint || undefined }))}>{developerMode ? 'Generate / Regen S2' : 'ဇာတ်လမ်းအကျဉ်း ဖန်တီးမယ်'}</button>
                  </div>
                </div>

                {outline && (
                  <div className="space-y-3">
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">Visual style / ပုံရိပ်ပုံစံ</h3>
                      <p className="whitespace-pre-wrap break-words text-sm text-[#94A3B8]">{outline.visual_style || styles.find((item) => item.id === visualStyleId)?.label || '—'}</p>
                    </section>
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">ဇာတ်သိမ်း · Ending direction</h3>
                      <p className="whitespace-pre-wrap break-words text-sm text-[#94A3B8]">{outline.ending_direction || '—'}</p>
                    </section>
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">ကမ္ဘာ့စည်းမျဉ်းများ · World rules</h3>
                      {(outline.world_rule ?? []).length > 0 ? <ul className="list-disc space-y-1 pl-5 text-sm text-[#94A3B8]">{outline.world_rule?.map((rule, index) => <li key={index}>{rule}</li>)}</ul> : <p className="text-sm text-[#64748B]">မရှိသေးပါ</p>}
                    </section>
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">ဇာတ်ကောင်များ · Characters ({outline.characters?.length ?? 0})</h3>
                      <div className="space-y-2">
                        {(outline.characters ?? []).map((character) => <article key={character.id} className="rounded-xl bg-[#1E293B] p-3">
                          <h4 className="font-semibold text-[#F1F5F9]">{character.name} <span className="ml-1 text-[10px] text-[#64748B]">{character.id}</span></h4>
                          {character.role && <p className="text-xs text-[#94A3B8]">{character.role}</p>}
                          {character.visual_lock && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#94A3B8]">Visual lock: {character.visual_lock}</p>}
                          {character.voice_tone && <p className="text-xs text-[#94A3B8]">Voice: {character.voice_tone}</p>}
                          {character.gender && <p className="text-xs text-[#94A3B8]">Gender: {character.gender}</p>}
                        </article>)}
                        {(outline.characters ?? []).length === 0 && <p className="text-sm text-[#64748B]">ဇာတ်ကောင်မရှိသေးပါ</p>}
                      </div>
                    </section>
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">နေရာများ · Locations ({outline.locations?.length ?? 0})</h3>
                      <div className="space-y-2">
                        {(outline.locations ?? []).map((location) => <article key={location.id} className="rounded-xl bg-[#1E293B] p-3">
                          <h4 className="font-semibold text-[#F1F5F9]">{location.name} <span className="ml-1 text-[10px] text-[#64748B]">{location.id}</span></h4>
                          {location.visual_lock && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#94A3B8]">{location.visual_lock}</p>}
                        </article>)}
                        {(outline.locations ?? []).length === 0 && <p className="text-sm text-[#64748B]">နေရာမရှိသေးပါ</p>}
                      </div>
                    </section>
                    <section className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F1F5F9]">အခန်းအစီအစဉ် · Chapters ({outline.chapters?.length ?? 0})</h3>
                      <div className="space-y-2">
                        {(outline.chapters ?? []).map((chapter) => <article key={chapter.ch} className="rounded-xl bg-[#1E293B] p-3">
                          <h4 className="font-semibold text-[#F1F5F9]">အခန်း {chapter.ch} · {chapter.title}</h4>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-[#94A3B8]">{chapter.summary || '—'}</p>
                          {chapter.turn && <p className="mt-1 text-xs text-[#94A3B8]">Turn: {chapter.turn}</p>}
                          {(chapter.chars ?? []).length > 0 && <p className="text-xs text-[#94A3B8]">Characters: {chapter.chars?.join(', ')}</p>}
                          {chapter.loc && <p className="text-xs text-[#94A3B8]">Location: {chapter.loc}</p>}
                        </article>)}
                      </div>
                    </section>
                    {stage2Warnings.length > 0 && <section role="status" className="rounded-2xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 p-3">
                      <h3 className="mb-2 text-sm font-semibold text-[#F59E0B]">Warnings / normalizationWarnings</h3>
                      <ul className="list-disc space-y-1 pl-5 text-xs text-[#FDE68A]">{stage2Warnings.map((warning, index) => <li key={index}>{warning.code ? warning.code + ': ' : ''}{warning.message ?? warning.value ?? 'Validation warning'}{warning.chapter ? ' · Chapter ' + warning.chapter : ''}</li>)}</ul>
                    </section>}
                  </div>
                )}
                {gate2 ? (
                  <div data-testid="v2-gate2-approved-footer" className="flex flex-col gap-2 rounded-2xl border border-[#10B981]/40 bg-[#10B981]/10 p-3 sm:flex-row sm:items-center">
                    <p role="status" className="flex-1 text-sm font-semibold text-[#10B981]">Gate 2 အတည်ပြုပြီးပါပြီ</p>
                    <button type="button" className="min-h-[44px] rounded-xl bg-[#10B981] px-4 text-sm font-semibold text-[#0B1020]" onClick={() => changeTab('chapters')}>အခန်းများ ဆက်မယ်</button>
                    <button type="button" className="min-h-[44px] rounded-xl border border-[#F59E0B]/60 px-4 text-sm text-[#F59E0B]" disabled={busy || isRunLocked || !byok} onClick={() => controller && requestConfirmation('Running S2 · Reset', 'Confirm S2 regeneration', 'S2 ကို ပြန်ဖန်တီးပါက အောက်ပါအခန်းနှင့် shot များ reset ဖြစ်ပါမည်။', s2ResetItems, () => runStage2WithDraft({ targetChapters, visualStyleId, protagonist_name: protagonistName || undefined, ending_hint: endingHint || undefined }))}>{developerMode ? 'Reset' : 'ပြန်စမယ်'}</button>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                    <p className="text-xs font-semibold text-[#F59E0B]">Gate 2 · အတည်ပြုရန်</p>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {activeTab === 'chapters' && (
          <section id="v2-tab-panel-chapters" role="tabpanel" data-testid="v2-tab-panel-chapters" className="min-w-0 space-y-3">
            {!gate2 ? (
              <div role="note" data-testid="v2-lock-notice-chapters" className="rounded-2xl border border-[#F59E0B]/40 bg-[#131B2E] p-4 text-sm text-[#F1F5F9]">
                <p className="mb-2 font-semibold">{developerMode ? (gate1 ? 'GATE 2 REQUIRED' : 'GATE 1 REQUIRED') : 'အဆင့် ၂ အရင် အတည်ပြုပါ'}</p>
                <button type="button" className="min-h-[44px] rounded-xl border border-[#475569] px-4 text-sm" onClick={() => changeTab(gate1 ? 's2' : 's1')}>{gate1 ? 'S2 ကို ပြန်သွားမယ်' : 'S1 ကို ပြန်သွားမယ်'}</button>
              </div>
            ) : (
              <>
                <div className="rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-semibold text-[#F1F5F9]">အခန်းများ · Chapters</h2>
                    <span className="rounded-full bg-[#10B981]/15 px-3 py-1 text-[10px] font-semibold text-[#10B981]">{developerMode ? 'GATE 2 UNLOCKED' : 'Gate 2 အတည်ပြုပြီး'}</span>
                  </div>
                  <div role="tablist" aria-label="Chapter selection" data-testid="v2-chapter-pills" className="mt-3 flex min-w-0 gap-2 overflow-x-auto pb-2">
                    {chapters.map((chapter) => (
                      <button key={chapter.chapter_number} type="button" role="tab" aria-label={'Chapter ' + chapter.chapter_number} aria-selected={(selectedChapter?.chapter_number ?? null) === chapter.chapter_number} onClick={() => setSelectedChapterNumber(chapter.chapter_number)} className={'min-h-[44px] shrink-0 rounded-xl border px-4 text-xs ' + ((selectedChapter?.chapter_number ?? null) === chapter.chapter_number ? 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#F59E0B]' : 'border-[#475569] bg-[#1E293B] text-[#94A3B8]')}>
                        အခန်း {chapter.chapter_number}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const resumeState = getV2StandaloneResumeState(project);
                    return resumeState.canResume && (
                      <div data-testid="v2-resume-banner" className="mt-2 flex flex-col gap-2 rounded-xl border border-[#6366F1]/50 bg-[#6366F1]/10 p-3 leading-[1.7] sm:flex-row sm:items-center">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-[#F1F5F9]">Resume · မပြီးသေးသောအခန်းများ</p>
                          <p className="text-xs text-[#94A3B8]">{resumeState.chapterNumbers.length} chapters · S3–S5</p>
                        </div>
                        <button type="button" data-testid="v2-resume-pending-chapters" className="min-h-[44px] rounded-xl bg-[#6366F1] px-4 text-sm font-semibold text-white disabled:opacity-50" disabled={!gate2 || busy || isRunLocked || !byok} onClick={() => controller && void run('Resuming ' + resumeState.chapterNumbers.length + ' chapters · S3–S5', () => controller.resumeChapters())}>{developerMode ? `Resume ${resumeState.chapterNumbers.length} chapters` : `အခန်း ${resumeState.chapterNumbers.length} ခန်း ပြန်ဆက်မယ်`}</button>
                      </div>
                    );
                  })()}
                  <p data-testid="v2-resume-token-note" className="mt-2 text-xs leading-[1.7] text-[#F59E0B]">{developerMode ? 'Retry / Resume reuses valid S3, S4 and S5 scene checkpoints; it is not Force Regen. Incomplete stages may still use AI tokens.' : 'ပြီးပြီးသားအခန်းများကို ကျော်ပြီး မပြီးသေးသောအဆင့်မှ ပြန်ဆက်မည်။ မှန်ကန်သော S3၊ S4 နှင့် S5 checkpoint များကို ပြန်သုံးမည်။ Force Regen မဟုတ်ပါ။ မပြီးသေးသောအဆင့်များတွင် AI token သုံးနိုင်သည်။'}</p>
                  <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                    <button type="button" className="min-h-[44px] flex-1 rounded-xl bg-[#F59E0B] px-3 text-sm font-semibold text-[#0B1020] disabled:opacity-50" disabled={!gate2 || busy || isRunLocked || nextChapter === null || !byok} onClick={() => controller && nextChapter !== null && void run('Running Chapter ' + nextChapter + ' · S3–S5', () => controller.runChapter(nextChapter))}>{developerMode ? getChapterActionLabel(gate2, nextChapter) : 'အခန်းဖန်တီးမယ်'}</button>
                    <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-[#475569] bg-[#1E293B] px-3 text-sm text-[#F1F5F9] disabled:opacity-50" disabled={!gate2 || !byok || busy || isRunLocked || nextChapter === null || !chapters.some((item) => item.chapter_number === nextChapter && item.status !== 'completed')} onClick={() => controller && nextChapter !== null && void run('Retrying Chapter ' + nextChapter + ' · S3–S5', () => controller.runChapter(nextChapter))}>{developerMode ? 'Retry current chapter' : 'ထပ်ကြိုးစားမယ်'}</button>
                  </div>
                </div>

                {selectedChapter ? (
                  <article className="min-w-0 space-y-3 rounded-2xl border border-[#334155] bg-[#131B2E] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-semibold text-[#F1F5F9]">{developerMode ? 'Chapter ' + selectedChapter.chapter_number : 'အခန်း ' + selectedChapter.chapter_number}</h3>
                      {developerMode && <span className="rounded-full bg-[#10B981]/15 px-3 py-1 text-[10px] text-[#10B981]">{(selectedChapter.status ?? 'pending').toUpperCase()}</span>}
                    </div>
                    {selectedChapter.stale && <p role="alert" className="rounded-lg bg-[#EF4444]/10 p-2 text-xs text-[#FCA5A5]">{developerMode ? 'This chapter is stale. Regenerating an earlier chapter may invalidate this and every later chapter.' : 'ဤအခန်းကို ပြန်လည်ဖန်တီးရန် လိုအပ်သည်။'}</p>}
                    <div className="mt-3 grid min-w-0 grid-cols-3 gap-1" role="tablist" aria-label="Chapter stages" data-testid="v2-chapter-stage-tabs">
                      {([
                        { id: 's3', label: 'S3 ဇာတ်ကွက်' },
                        { id: 's4', label: 'S4 စကားပြော' },
                        { id: 's5', label: 'S5 Prompt' },
                      ] as const).map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={chapterSubTab === tab.id} onClick={() => setChapterSubTab(tab.id)} className={'min-h-[44px] min-w-0 whitespace-nowrap rounded-lg border px-1 text-[10px] leading-tight ' + (chapterSubTab === tab.id ? 'border-[#F59E0B] bg-[#F59E0B]/10 text-[#F59E0B]' : 'border-[#475569] bg-[#1E293B] text-[#94A3B8]')}>{tab.label}</button>)}
                    </div>

                    {chapterSubTab === 's3' && (
                      <section data-testid="v2-chapter-s3" className="space-y-2">
                        <h4 className="text-sm font-semibold text-[#F1F5F9]">S3 · ဇာတ်ကွက် Beats</h4>
                        {(stage3Data?.beats ?? []).length > 0 ? (stage3Data?.beats ?? []).map((beat, index) => {
                          const beatId = safeDisplayValue(beat.beatId ?? beat.id) || 'Beat ' + (index + 1);
                          const characterIds = Array.isArray(beat.characterIds) ? beat.characterIds.filter((id): id is string => typeof id === 'string') : [];
                          return <article key={beatId} className="min-w-0 rounded-xl border border-[#334155] bg-[#1E293B] p-3">
                            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h5 className="font-semibold text-[#F1F5F9]">{beatId}</h5><span className="text-[10px] text-[#94A3B8]">{beat.locationId ? locationLabel(safeDisplayValue(beat.locationId)) : '—'}</span></div>
                            <p className="whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{safeDisplayValue(beat.visualAction ?? beat.summary ?? 'ဇာတ်ကွက်အကြောင်းအရာ မရှိသေးပါ')}</p>
                            {characterIds.length > 0 && <p className="mt-2 text-xs text-[#94A3B8]">Characters: {characterIds.map(characterLabel).join(', ')}</p>}
                            {typeof beat.soundCue === 'string' && beat.soundCue.trim().length > 0 && <p className="mt-1 text-xs text-[#94A3B8]">Sound: {beat.soundCue}</p>}
                            {typeof beat.dialogueOrConflict === 'string' && beat.dialogueOrConflict.trim().length > 0 && <p className="mt-1 whitespace-pre-wrap break-words text-xs text-[#94A3B8]">{beat.dialogueOrConflict}</p>}
                          </article>;
                        }) : <p className="rounded-xl bg-[#1E293B] p-3 text-sm text-[#94A3B8]">Beat data မရှိသေးပါ။</p>}
                        <details className="rounded-xl border border-[#475569] bg-[#1E293B] p-3" data-testid={'v2-json-s3-ch' + selectedChapter.chapter_number}>
                          <summary className="min-h-[44px] cursor-pointer py-2 text-xs font-semibold text-[#94A3B8]">S3 JSON · အချက်အလက်ကြည့်ရန်</summary>
                          <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words text-[11px] text-[#94A3B8]">{JSON.stringify(selectedChapter.stage3 ?? {}, null, 2)}</pre>
                        </details>
                      </section>
                    )}

                    {chapterSubTab === 's4' && (
                      <section data-testid="v2-chapter-s4" className="space-y-2">
                        <h4 className="text-sm font-semibold text-[#F1F5F9]">S4 · Scene နှင့် Dialogue</h4>
                        <div className="rounded-xl bg-[#1E293B] p-3">
                          <p className="text-[10px] font-semibold text-[#94A3B8]">STATE IN</p>
                          <p className="whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{safeDisplayValue(stage4Data?.state_in) || 'အစအခြေအနေ မသတ်မှတ်ရသေးပါ'}</p>
                        </div>
                        {(stage4Data?.scenes ?? []).length > 0 ? (stage4Data?.scenes ?? []).map((scene, index) => {
                          const sceneId = safeDisplayValue(scene.id) || 'Scene ' + (index + 1);
                          const title = safeDisplayValue(scene.title ?? sceneId) || sceneId;
                          const actionText = safeDisplayValue(scene.action);
                          const dialogue = Array.isArray(scene.dialogue) && scene.dialogue.every((item) => item !== null && typeof item === 'object' && !Array.isArray(item))
                            ? scene.dialogue as Array<Record<string, unknown>>
                            : [];
                          const dialogueText = dialogue.length > 0 ? '' : safeDisplayValue(scene.dialogue);
                          const characterIds = Array.isArray(scene.characterIds) ? scene.characterIds.filter((id): id is string => typeof id === 'string') : [];
                          return <article key={sceneId} className="min-w-0 rounded-xl border border-[#334155] bg-[#1E293B] p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="font-semibold text-[#F1F5F9]">{title}</h5><span className="text-[10px] text-[#94A3B8]">{scene.locationId ? locationLabel(safeDisplayValue(scene.locationId)) : ''}</span></div>
                            {actionText && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{actionText}</p>}
                            {dialogueText && <p className="mt-2 whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{dialogueText}</p>}
                            {characterIds.length > 0 && <p className="mt-1 text-xs text-[#94A3B8]">Characters: {characterIds.map(characterLabel).join(', ')}</p>}
                            {safeDisplayValue(scene.props) && <p className="mt-1 text-xs text-[#94A3B8]">Props: {safeDisplayValue(scene.props)}</p>}
                            {safeDisplayValue(scene.sourceBeatIds) && <p className="mt-1 text-xs text-[#94A3B8]">Source beats: {safeDisplayValue(scene.sourceBeatIds)}</p>}
                            {dialogue.map((line, lineIndex) => <div key={lineIndex} className="mt-2 rounded-lg border-l-2 border-[#6366F1] bg-[#0B1020] p-2">
                              <p className="text-[10px] font-semibold text-[#6366F1]">{characterLabel(safeDisplayValue(line.speakerId ?? line.speaker_id ?? 'Speaker'))}</p>
                              <p className="whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{safeDisplayValue(line.line ?? line.text ?? 'Dialogue မရှိပါ')}</p>
                              {safeDisplayValue(line.tone) && <p className="text-[10px] text-[#94A3B8]">{safeDisplayValue(line.tone)}</p>}
                            </div>)}
                          </article>;
                        }) : <p className="rounded-xl bg-[#1E293B] p-3 text-sm text-[#94A3B8]">Scene data မရှိသေးပါ။</p>}
                        <div className="rounded-xl bg-[#1E293B] p-3">
                          <p className="text-[10px] font-semibold text-[#94A3B8]">STATE OUT</p>
                          <p className="whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{safeDisplayValue(stage4Data?.state_out) || 'နောက်အခန်းသို့ ဆက်ရန် အခြေအနေ မရှိသေးပါ'}</p>
                        </div>
                        <details className="rounded-xl border border-[#475569] bg-[#1E293B] p-3" data-testid={'v2-json-s4-ch' + selectedChapter.chapter_number}>
                          <summary className="min-h-[44px] cursor-pointer py-2 text-xs font-semibold text-[#94A3B8]">S4 JSON · အချက်အလက်ကြည့်ရန်</summary>
                          <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words text-[11px] text-[#94A3B8]">{JSON.stringify(selectedChapter.stage4 ?? {}, null, 2)}</pre>
                        </details>
                      </section>
                    )}

                    {chapterSubTab === 's5' && (
                      <section data-testid="v2-chapter-s5" className="space-y-3">
                        <h4 className="text-sm font-semibold text-[#F1F5F9]">S5 · Cinematic Prompt / Three-Box</h4>
                        {(selectedChapter.shots ?? []).map((shot, index) => {
                          const rawShot = stage5Shots[index] ?? shot.stage5_output ?? {};
                          const boxes = shot.three_boxes;
                          const boxEntries = [
                            { key: 'box1FirstFrame', label: developerMode ? 'Box 1' : 'Box 1 · ပထမဘောင်' },
                            { key: 'box2LastFrame', label: developerMode ? 'Box 2' : 'Box 2 · နောက်ဆုံးဘောင်' },
                            { key: 'box3CompleteMotionAndCinematic', label: developerMode ? 'Box 3' : 'Box 3 · လှုပ်ရှားမှုနှင့်ရုပ်ရှင်ပုံစံ' },
                          ] as const;
                          return <article key={shot.shot_id} className="min-w-0 space-y-3 rounded-xl border border-[#334155] bg-[#1E293B] p-3" data-testid={'v2-shot-card-' + (index + 1)}>
                            <div className="flex flex-wrap items-center justify-between gap-2"><h5 className="font-semibold text-[#F1F5F9]">Shot {index + 1}</h5><span className="text-[10px] text-[#94A3B8]">{shot.shot_id}</span></div>
                            {boxEntries.map((entry, boxIndex) => {
                              const value = safeDisplayValue(boxes?.[entry.key] ?? '');
                              return <div key={entry.key} className="space-y-2 rounded-lg border border-[#475569] bg-[#0B1020] p-3">
                                <p className="text-xs font-semibold text-[#F59E0B]">{entry.label}</p>
                                <p className="whitespace-pre-wrap break-words text-sm text-[#F1F5F9]">{value || '—'}</p>
                                <button type="button" aria-label={developerMode ? 'Copy Box ' + (boxIndex + 1) : 'အကွက် ' + ['၁', '၂', '၃'][boxIndex] + ' ကူးမယ်'} onClick={() => copy(boxes?.[entry.key] ?? '')} className="min-h-[44px] w-full rounded-lg border border-[#F59E0B]/50 bg-[#F59E0B]/10 px-3 text-sm font-semibold text-[#F59E0B]">{developerMode ? 'Copy Box ' + (boxIndex + 1) : 'အကွက် ' + ['၁', '၂', '၃'][boxIndex] + ' ကူးမယ်'}</button>
                              </div>;
                            })}
                            <details className="rounded-lg border border-[#475569] p-3">
                              <summary className="min-h-[44px] cursor-pointer py-2 text-xs font-semibold text-[#94A3B8]">Shot metadata / Preview</summary>
                              <dl className="grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
                                <div><dt className="text-[#94A3B8]">shotId</dt><dd className="break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.shotId ?? shot.shot_id) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">camera</dt><dd className="break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.camera) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">duration_sec</dt><dd className="text-[#F1F5F9]">{safeDisplayValue(rawShot.duration_sec) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">locationId</dt><dd className="break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.locationId) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">characterIds</dt><dd className="break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.characterIds) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">first_frame_state</dt><dd className="whitespace-pre-wrap break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.first_frame_state ?? shot.first_frame_state) || '—'}</dd></div>
                                <div><dt className="text-[#94A3B8]">last_frame_state</dt><dd className="whitespace-pre-wrap break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.last_frame_state ?? shot.last_frame_state) || '—'}</dd></div>
                                <div className="sm:col-span-2"><dt className="text-[#94A3B8]">action</dt><dd className="whitespace-pre-wrap break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.action) || '—'}</dd></div>
                                <div className="sm:col-span-2"><dt className="text-[#94A3B8]">dialogue</dt><dd className="whitespace-pre-wrap break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.dialogue) || '—'}</dd></div>
                                <div className="sm:col-span-2"><dt className="text-[#94A3B8]">sound_cues</dt><dd className="break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.sound_cues) || '—'}</dd></div>
                                <div className="sm:col-span-2"><dt className="text-[#94A3B8]">scene_end_state</dt><dd className="whitespace-pre-wrap break-words text-[#F1F5F9]">{safeDisplayValue(rawShot.scene_end_state ?? shot.scene_end_state) || '—'}</dd></div>
                              </dl>
                              <pre className="mt-2 max-w-full overflow-x-auto whitespace-pre-wrap break-words text-[10px] text-[#94A3B8]">{JSON.stringify(rawShot, null, 2)}</pre>
                            </details>
                          </article>;
                        })}
                        {(selectedChapter.shots ?? []).length === 0 && <p className="rounded-xl bg-[#1E293B] p-3 text-sm text-[#94A3B8]">Shot data မရှိသေးပါ။</p>}
                        {stage5Data?.warnings && stage5Data.warnings.length > 0 && <ul className="list-disc pl-5 text-xs text-[#F59E0B]">{stage5Data.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
                      </section>
                    )}

                    <div className="flex flex-col gap-2 border-t border-[#334155] pt-3 sm:flex-row">
                      <button type="button" className="min-h-[44px] flex-1 rounded-xl border border-[#EF4444]/50 px-3 text-sm text-[#FCA5A5] disabled:opacity-40" disabled={busy || isRunLocked || !gate2 || !byok} onClick={() => {
                        const hasLater = chapters.some((item) => item.chapter_number > selectedChapter.chapter_number);
                        if (hasLater && forceConfirmChapter !== selectedChapter.chapter_number) { setForceConfirmChapter(selectedChapter.chapter_number); return; }
                        setForceConfirmChapter(null);
                        controller && void run('Regenerating Chapter ' + selectedChapter.chapter_number + ' · S3–S5', () => controller.runChapter(selectedChapter.chapter_number, true));
                      }}>{forceConfirmChapter === selectedChapter.chapter_number ? ('အတည်ပြု၍ ပြန်ထုတ်မယ်') : (developerMode ? 'Force Regen Ch ' + selectedChapter.chapter_number : 'အခန်းကို ပြန်ထုတ်မယ်')}</button>
                    </div>
                    {forceConfirmChapter === selectedChapter.chapter_number && chapters.some((item) => item.chapter_number > selectedChapter.chapter_number) && <p role="alert" className="rounded-lg bg-[#EF4444]/10 p-2 text-xs leading-[1.7] text-[#FCA5A5]">{'ဤအခန်းကို အတင်းပြန်ထုတ်ပါက နောက်ပိုင်းအခန်းများအားလုံး ပျက်ပြယ်မည်။ ဆက်ရန် “အတည်ပြု၍ ပြန်ထုတ်မယ်” ကို နှိပ်ပါ။'}</p>}
                  </article>
                ) : <p className="rounded-xl bg-[#1E293B] p-3 text-sm text-[#94A3B8]">အခန်းမရှိသေးပါ။</p>}
              </>
            )}
          </section>
        )}

        <StudioModal
          isOpen={pendingConfirmation !== null}
          onClose={() => setPendingConfirmation(null)}
          titleId="v2-reset-confirmation-title"
          title={pendingConfirmation?.title ?? 'Confirm reset'}
          testId="v2-reset-confirmation-modal"
          footer={(
            <>
              <StudioButton variant="ghost" onClick={() => setPendingConfirmation(null)}>Cancel</StudioButton>
              <StudioButton variant="danger" disabled={busy || isRunLocked} onClick={() => {
                const confirmation = pendingConfirmation;
                if (!confirmation) return;
                setPendingConfirmation(null);
                void run(confirmation.runLabel, confirmation.action);
              }}>Continue</StudioButton>
            </>
          )}
        >
          <div className="space-y-3 text-sm text-[#F1F5F9]">
            <p>{pendingConfirmation?.description}</p>
            <ul className="list-disc space-y-1 pl-5">
              {pendingConfirmation?.items.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
        </StudioModal>
      </div>
    </>
  );}
