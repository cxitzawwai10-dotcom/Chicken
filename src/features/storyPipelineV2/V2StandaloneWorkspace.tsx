import { useEffect, useMemo, useRef, useState } from 'react';
import type { NovelProject, V2PipelineChapterRecord } from '../../core/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import type { Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2VisualStyleId } from '../../core/stage2OutlineEngine';
import { StudioButton, StudioCard, StudioModal, StudioStatusBadge } from '../../components/ui/StudioPrimitives';
import { V2StandaloneController, getNextChapterToRun, getV2StandaloneResumeState, type V2StandaloneControllerState } from './v2StandaloneController';
import {
  cloneV2StandaloneDraftFields, createV2StandaloneDraftDebouncer, discardV2StandaloneDraft,
  finishV2StandaloneDraftAfterRun, getV2StandaloneDraftScopeId, getV2StandaloneDraftStorage,
  getV2StandaloneDraftWatermark, readV2StandaloneDraft, sameV2StandaloneDraftFields,
  sameV2StandaloneDraftWatermark, writeV2StandaloneDraft,
  type V2StandaloneDraftFields, type V2StandaloneDraftScope, type V2StandaloneDraftStatus,
  type V2StandaloneDraftStorage, type V2StandaloneDraftWatermark,
} from './v2StandaloneDraft';
import { getChapterActionLabel } from './v2StandaloneUi';

type IdeaField = keyof Stage1Idea;
const fields: Array<{ key: IdeaField; label: string }> = [
  { key: 'title', label: 'Title' }, { key: 'genre_tone', label: 'Genre / Tone' },
  { key: 'setting', label: 'Setting' }, { key: 'hook', label: 'Hook' },
  { key: 'premise', label: 'Premise' }, { key: 'stakes', label: 'Stakes' },
];
const emptyIdea = (): Stage1Idea => ({ title: '', genre_tone: '', setting: '', hook: '', premise: '', stakes: '' });
const safeRotationReason = (reason: string): string => {
  const value = reason.toLowerCase();
  if (value.includes('credit')) return 'insufficient_credit';
  if (value.includes('429') || value.includes('rate')) return 'rate_limited';
  if (value.includes('timeout')) return 'timeout';
  if (value.includes('network')) return 'network_error';
  return 'provider_fallback';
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
  const [draftStatus, setDraftStatus] = useState<V2StandaloneDraftStatus>('none');
  const [draftReadyScope, setDraftReadyScope] = useState('');
  const draftScope: V2StandaloneDraftScope = { ownerUid, projectId };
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
  const [activeTab, setActiveTab] = useState<'s1' | 's2' | 'chapters' | 'info'>('s1');
  useEffect(() => { if (!developerMode && activeTab === 'info') setActiveTab('s1'); }, [developerMode, activeTab]);
  const changeTab = (nextTab: typeof activeTab) => {
    setCopyFeedback(null);
    setActiveTab(nextTab);
  };
  const byokRef = useRef(byok);
  byokRef.current = byok;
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
    const initialFields = cloneV2StandaloneDraftFields(
      restored.status === 'saved' && restored.fields ? restored.fields : savedFields,
    );
    setIdea(initialFields.idea);
    setTargetChapters(initialFields.targetChapters);
    setVisualStyleId(initialFields.visualStyleId);
    setUserHint(initialFields.userHint);
    setProtagonistName(initialFields.protagonistName);
    setEndingHint(initialFields.endingHint);
    draftFieldsRef.current = initialFields;
    draftBaselineFieldsRef.current = initialFields;
    setDraftStatus(restored.status);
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

  const draftScopeId = getV2StandaloneDraftScopeId(draftScope);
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
  }, [draftReadyScope, draftScopeId, draftStatus, ownerUid, projectId, idea, userHint, targetChapters, visualStyleId, protagonistName, endingHint]);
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
  const finishDraftForSuccessfulRun = (submittedFields: V2StandaloneDraftFields, submittedWatermark: V2StandaloneDraftWatermark, updated: NovelProject, eligible: boolean) => {
    if (!eligible) return;
    draftWriterRef.current?.cancel();
    const currentFields = cloneV2StandaloneDraftFields(draftFieldsRef.current);
    const nextWatermark = getV2StandaloneDraftWatermark(updated);
    const result = finishV2StandaloneDraftAfterRun(
      draftStorageRef.current, draftScopeRef.current, submittedFields, currentFields, submittedWatermark, nextWatermark,
    );
    draftBaseWatermarkRef.current = nextWatermark;
    projectWatermarkRef.current = nextWatermark;
    draftBaselineFieldsRef.current = currentFields;
    setDraftStatus(result === 'cleared' ? 'none' : result === 'rebased' ? 'saved' : result === 'preserved' ? 'stale' : result === 'corrupt' ? 'corrupt' : 'unavailable');
  };
  const runStage1WithDraft = async (input: { idea?: Stage1Idea; targetChapters?: number; userHint?: string }) => {
    if (!controller) return null;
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
    if (!controller) return null;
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
  const s1ResetItems = [
    ...(pipeline?.stage1ApprovedHash ? ['Gate 1'] : []),
    ...(pipeline?.stage2 || pipeline?.stage2ApprovedHash || pipeline?.standalone_provenance ? ['S2'] : []),
    ...(chapters.length > 0 ? [`${chapters.length} chapters`] : []),
  ];
  const s2ResetItems = [
    ...(chapters.length > 0 ? [`${chapters.length} chapters`] : []),
    ...(shotCount > 0 ? [`${shotCount} shots`] : []),
  ];
  const outline = pipeline?.stage2 as { ending_direction?: string; characters?: Array<{ id: string; name: string; role?: string }>; locations?: Array<{ id: string; name: string }>; world_rule?: string[]; chapters?: Array<{ ch: number; title: string; summary: string }> } | undefined;

  return (
    <div className="mx-auto w-full min-w-0 max-w-5xl space-y-3 overflow-x-hidden px-2 py-3 sm:px-4" data-testid="v2-standalone-workspace">
      <header className="space-y-1 min-w-0">
        {developerMode && <p className="text-[11px] tracking-widest text-amber-300">VERSION 2 · STANDALONE</p>}
        <h1 className="text-xl font-semibold text-white break-words">{developerMode ? 'V2 Studio' : 'စတူဒီယို'}</h1>
        {developerMode && <p className="text-xs text-slate-400">S1 → Gate 1 → S2 → Gate 2 → Chapter-by-chapter S3–S5</p>}
      </header>

      <nav role="tablist" aria-label={developerMode ? "V2 stage tabs" : "ဇာတ်လမ်းအဆင့်များ"} data-testid="v2-stage-tabs" className={`grid ${developerMode ? "grid-cols-4" : "grid-cols-3"} gap-1`}>
        {([
          { id: 's1', label: developerMode ? 'S1' : '၁။ စိတ်ကူး' },
          { id: 's2', label: developerMode ? 'S2' : '၂။ အကျဉ်း' },
          { id: 'chapters', label: developerMode ? 'Chapters' : '၃။ အခန်းများ' },
          ...(developerMode ? [{ id: 'info' as const, label: 'Info' }] : []),
        ] as const).map(({ id, label }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            aria-controls={`v2-tab-panel-${id}`}
            data-testid={`v2-tab-${id}`}
            onClick={() => changeTab(id)}
            className={`min-w-0 whitespace-nowrap rounded-lg border px-1 py-2 text-[11px] font-semibold transition-none focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300/70 focus-visible:ring-offset-2 focus-visible:ring-offset-[#130C08] ${activeTab === id ? 'border-amber-300 bg-amber-300/10 text-amber-200' : 'border-white/15 bg-slate-950/60 text-slate-300 hover:border-amber-300/50'}`}
          >
            {label}
          </button>
        ))}
      </nav>

      {busy && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300/25 bg-amber-300/5 px-3 py-2" data-testid="v2-persistent-run-controls">
          <p role="status" aria-live="polite" data-testid="v2-active-progress" className="min-w-0 text-xs font-medium text-amber-100">
            {developerMode ? (activeRunLabel ?? 'V2 run in progress') + ' · In progress' : 'လုပ်ဆောင်နေသည်'}
          </p>
          <StudioButton variant="danger" size="sm" data-testid="v2-active-cancel" onClick={() => controller?.cancel()}>Cancel</StudioButton>
        </div>
      )}
      {copyFeedback && <p data-testid="v2-copy-feedback" role="status" aria-live="polite" className="min-w-0 max-w-full break-words text-xs text-emerald-300">{copyFeedback}</p>}
      {draftReadyScope === draftScopeId && (draftStatus === 'saved' || draftStatus === 'stale') && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400" data-testid="v2-local-draft-status">
          <span role="status">{draftStatus === 'stale'
            ? (developerMode ? 'Local draft is older than the saved project; it was not restored.' : 'Project အသစ်သိမ်းထားသောကြောင့် local draft အဟောင်းကို မတင်ထားပါ။')
            : (developerMode ? 'Local draft saved on this device.' : 'စက်ထဲတွင် draft သိမ်းထားသည်။')}</span>
          <StudioButton size="sm" variant="ghost" data-testid="v2-local-draft-discard" disabled={busy || isRunLocked} onClick={discardLocalDraft}>{developerMode ? 'Discard' : 'မသိမ်းတော့ပါ'}</StudioButton>
        </div>
      )}
      {draftReadyScope === draftScopeId && draftStatus === 'corrupt' && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-300" data-testid="v2-local-draft-corrupt">
          <span role="status">{developerMode ? 'Local draft JSON is corrupt and cannot be restored.' : 'Local draft ဖိုင်ပျက်နေသဖြင့် ပြန်မတင်နိုင်ပါ။'}</span>
          <StudioButton size="sm" variant="ghost" data-testid="v2-local-draft-discard" disabled={busy || isRunLocked} onClick={discardLocalDraft}>{developerMode ? 'Clear' : 'ရှင်းမယ်'}</StudioButton>
        </div>
      )}
      {draftReadyScope === draftScopeId && draftStatus === 'unavailable' && (
        <p role="status" className="text-xs text-slate-500" data-testid="v2-local-draft-unavailable">
          {developerMode ? 'Local draft storage is unavailable on this device.' : 'ဤစက်တွင် local draft သိမ်းဆည်း၍မရပါ။'}
        </p>
      )}


      {activeTab === 's1' && (
        <div id="v2-tab-panel-s1" role="tabpanel" data-testid="v2-tab-panel-s1" className="min-w-0">
          <StudioCard as="section" className="min-w-0 space-y-3 p-3" variant="surface">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-white">{developerMode ? 'S1 · Story Idea' : '၁။ စိတ်ကူး'}</h2>
              {developerMode && <StudioStatusBadge tone={gate1 ? 'success' : 'warning'} label={gate1 ? 'GATE 1 APPROVED' : 'DRAFT · GATE 1 PENDING'} />}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <StudioButton variant="outline" className="w-full sm:w-auto" disabled={busy || isRunLocked || !byok} onClick={() => controller && requestConfirmation('Running S1 · Generate Idea', 'Confirm S1 reset', 'S1 ကို ပြန်ဖန်တီးပါက အောက်ပါအချက်များ reset ဖြစ်ပါမည်။', s1ResetItems, () => runStage1WithDraft({ targetChapters, userHint }))}>{developerMode ? 'Generate Idea with AI' : 'AI နဲ့ စိတ်ကူးဖန်တီးမယ်'}</StudioButton>
              <StudioButton variant="outline" className="w-full sm:w-auto" disabled={busy || isRunLocked || !pipeline?.stage1} onClick={() => controller && void run('Approving Gate 1', () => controller.approveStage1())}>{developerMode ? 'Gate 1 · Approve' : 'အတည်ပြုမယ်'}</StudioButton>
              <StudioButton size="sm" variant="ghost" onClick={() => copy(pipeline?.stage1 ?? idea)}>{developerMode ? 'Copy S1' : 'စိတ်ကူး ကူးမယ်'}</StudioButton>
            </div>
            <label className="block space-y-1 text-xs text-slate-300">{developerMode ? 'Optional AI S1 hint' : 'အကြံပြုချက် (မဖြည့်လည်းရ)'}
              <textarea value={userHint} disabled={busy || isRunLocked} onChange={(event) => setUserHint(event.target.value)} rows={2} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white" />
            </label>
            <details open={developerMode} className="rounded-lg border border-white/10 p-3">
              <summary className="cursor-pointer text-sm font-medium text-amber-200">{developerMode ? 'Manual six-field idea form' : 'ကိုယ်တိုင်ဖြည့်မယ်'}</summary>
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {fields.map(({ key, label }) => (
                  <label key={key} className="min-w-0 space-y-1 text-xs text-slate-300">
                    <span>{label}</span>
                    <textarea value={idea[key]} disabled={busy || isRunLocked} onChange={(event) => setIdea((prev) => ({ ...prev, [key]: event.target.value }))} rows={key === 'premise' || key === 'stakes' ? 3 : 2} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white outline-none focus:border-amber-300" />
                  </label>
                ))}
              </div>
              {fields.some(({ key }) => !idea[key].trim()) && <p className="text-xs text-amber-300">{developerMode ? 'Fill all 6 fields to save.' : 'လိုအပ်သော အချက်အလက်များ ဖြည့်ပါ။'}</p>}
              <StudioButton className="mt-2 w-full sm:w-auto" disabled={busy || isRunLocked || fields.some(({ key }) => !idea[key].trim())} onClick={() => controller && requestConfirmation('Running S1 · Manual save', 'Confirm S1 reset', 'S1 ကို ကိုယ်တိုင်သိမ်းပါက အောက်ပါအချက်များ reset ဖြစ်ပါမည်။', s1ResetItems, () => runStage1WithDraft({ idea, targetChapters }))}>{developerMode ? 'Save Manual Idea · 0 AI Calls' : 'ကိုယ်တိုင်သိမ်းမယ်'}</StudioButton>
            </details>
          </StudioCard>
        </div>
      )}

      {activeTab === 's2' && (
        <div id="v2-tab-panel-s2" role="tabpanel" data-testid="v2-tab-panel-s2" className="min-w-0 space-y-2">
          {!gate1 ? (
            <div role="note" data-testid="v2-lock-notice-s2" className="rounded-lg border border-amber-300/30 bg-amber-300/5 p-3 text-sm text-amber-100">
              {developerMode ? 'S2 is read-only until Gate 1 is approved. Saved outline data remains visible.' : 'အဆင့် ၁ အရင်အတည်ပြုပါ'}
              {developerMode && <div className="mt-2 flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-300">Target chapters (1–12)
                  <input type="number" min={1} max={12} value={targetChapters} disabled readOnly className="ml-2 w-16 rounded border border-white/15 bg-slate-950 px-2 py-1" />
                </label>
                <StudioButton size="sm" variant="outline" onClick={() => changeTab('s1')}>Go to S1</StudioButton>
              </div>}
            </div>
          ) : (
            <StudioCard as="section" className="min-w-0 space-y-3 p-3" variant="surface">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-white">{developerMode ? 'S2 · Outline & Canon' : '၂။ ဇာတ်လမ်းအကျဉ်း'}</h2>
                {developerMode && <StudioStatusBadge tone={gate2 ? 'success' : 'warning'} label={gate2 ? 'GATE 2 APPROVED' : 'READY TO GENERATE'} />}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="space-y-1 text-xs text-slate-300">Target chapters (1–12)
                  <input type="number" min={1} max={12} value={targetChapters} disabled={busy || isRunLocked} onChange={(event) => setTargetChapters(Math.max(1, Math.min(12, Number(event.target.value) || 1)))} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white" />
                </label>
                <label className="space-y-1 text-xs text-slate-300">Visual style
                  <select value={visualStyleId} disabled={busy || isRunLocked} onChange={(event) => setVisualStyleId(event.target.value as Stage2VisualStyleId)} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white">
                    {styles.map((style) => <option key={style.id} value={style.id}>{style.label}</option>)}
                  </select>
                  {chapters.length > 0 && visualStyleId !== (pipeline?.visualStyleId ?? 'realistic_film') && (
                    <p role="note" data-testid="v2-visual-style-regeneration-note" className="text-xs text-amber-300">Regen လုပ်မှ style ပြောင်းပြီး အခန်းဟောင်းများ ပျက်ပါမည်</p>
                  )}
                </label>
                <label className="space-y-1 text-xs text-slate-300">Optional protagonist name
                  <input value={protagonistName} disabled={busy || isRunLocked} onChange={(event) => setProtagonistName(event.target.value)} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white" />
                </label>
                <label className="space-y-1 text-xs text-slate-300">Optional ending hint
                  <input value={endingHint} disabled={busy || isRunLocked} onChange={(event) => setEndingHint(event.target.value)} className="w-full min-w-0 rounded-lg border border-[#E8C88A]/[0.14] bg-[#130C08] px-3 py-2 text-sm text-white" />
                </label>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
                <StudioButton className="w-full sm:w-auto" disabled={busy || isRunLocked || !byok} onClick={() => controller && requestConfirmation('Running S2 · Generate / Regen', 'Confirm S2 regeneration', 'S2 ကို Generate / Regen လုပ်ပါက အောက်ပါအခန်းနှင့် shot များ reset ဖြစ်ပါမည်။', s2ResetItems, () => runStage2WithDraft({ targetChapters, visualStyleId, protagonist_name: protagonistName || undefined, ending_hint: endingHint || undefined }))}>{developerMode ? 'Generate / Regen S2' : 'ဇာတ်လမ်းအကျဉ်း ဖန်တီးမယ်'}</StudioButton>
                <StudioButton variant="outline" className="w-full sm:w-auto" disabled={!pipeline?.stage2 || busy || isRunLocked} onClick={() => controller && void run('Approving Gate 2', () => controller.approveStage2())}>{developerMode ? 'Gate 2 · Approve' : 'အတည်ပြုမယ်'}</StudioButton>
                <StudioButton size="sm" variant="ghost" onClick={() => copy(outline ?? {})}>{developerMode ? 'Copy S2' : 'အကျဉ်း ကူးမယ်'}</StudioButton>
              </div>
              {outline && <div className="min-w-0 space-y-2 rounded-lg border border-white/10 p-3 text-xs text-slate-300">
                <p><strong className="text-white">Ending:</strong> {outline.ending_direction || '—'}</p>
                <p><strong className="text-white">Characters:</strong> {(outline.characters ?? []).map((item) => item.id + ' · ' + item.name).join(', ') || '—'}</p>
                <p><strong className="text-white">Locations:</strong> {(outline.locations ?? []).map((item) => item.id + ' · ' + item.name).join(', ') || '—'}</p>
                <p><strong className="text-white">World rules:</strong> {(outline.world_rule ?? []).join(' · ') || '—'}</p>
                <p><strong className="text-white">Chapters:</strong> {(outline.chapters ?? []).map((item) => 'Ch ' + item.ch + ': ' + item.title).join(' · ') || '—'}</p>
              </div>}
            </StudioCard>
          )}
        </div>
      )}
      {activeTab === 'chapters' && (
        <div id="v2-tab-panel-chapters" role="tabpanel" data-testid="v2-tab-panel-chapters" className="min-w-0 space-y-2">
          {!gate2 && <div role="note" data-testid="v2-lock-notice-chapters" className="flex flex-col gap-2 rounded-lg border border-amber-300/30 bg-amber-300/5 p-3 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between">
            <p>{developerMode ? 'Chapters are read-only until Gate 2 is approved. Saved checkpoints and generated chapters remain visible.' : 'အဆင့် ၂ အရင် အတည်ပြုပါ'}</p>
            <StudioButton size="sm" variant="outline" onClick={() => changeTab(gate1 ? 's2' : 's1')}>{developerMode ? 'Go to ' + (gate1 ? 'S2' : 'S1') : 'ပြန်သွားမယ်'}</StudioButton>
          </div>}
          {(gate2 || developerMode) && <StudioCard as="section" className="min-w-0 space-y-3 p-3" variant="surface">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold text-white">{developerMode ? 'Chapters · S3 → S4 → S5' : '၃။ အခန်းများ'}</h2>
          {developerMode && <StudioStatusBadge tone={gate2 ? 'success' : 'error'} label={gate2 ? 'GATE 2 UNLOCKED' : !gate1 ? 'GATE 1 REQUIRED' : 'GATE 2 REQUIRED'} />}
          <StudioButton size="sm" variant="ghost" onClick={() => copy(chapters)}>{developerMode ? 'Copy chapters' : 'အခန်းအားလုံး ကူးမယ်'}</StudioButton>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {(() => {
            const resumeState = getV2StandaloneResumeState(project);
            return resumeState.canResume && (
              <StudioButton size="sm" variant="outline" data-testid="v2-resume-pending-chapters"
                disabled={!gate2 || busy || isRunLocked || !byok}
                onClick={() => controller && void run(
                  `Resuming ${resumeState.chapterNumbers.length} chapters · S3–S5`,
                  () => controller.resumeChapters(),
                )}>
                {developerMode ? `Resume ${resumeState.chapterNumbers.length} chapters` : `မပြီးသေးသော အခန်း ${resumeState.chapterNumbers.length} ခန်းကို ပြန်ဆက်မယ်`}
              </StudioButton>
                <p data-testid="v2-resume-token-note" className="w-full text-xs text-amber-200">
                  ပြီးပြီးသားအခန်းကျော်ပြီး မပြီးသေး/ပျက်အခန်းတွင် S5 ကို အသစ်ပြန်ထုတ်မည် (AI token ထပ်ကုန်နိုင်သည်)
                </p>
            );
          })()}
          <StudioButton className="w-full sm:w-auto" disabled={!gate2 || busy || isRunLocked || nextChapter === null || !byok} onClick={() => controller && nextChapter !== null && void run(`Running Chapter ${nextChapter} · S3–S5`, () => controller.runChapter(nextChapter))}>{developerMode ? getChapterActionLabel(gate2, nextChapter) : 'အခန်းဖန်တီးမယ်'}</StudioButton>
          <StudioButton variant="outline" className="w-full sm:w-auto" disabled={!gate2 || !byok || busy || isRunLocked || nextChapter === null || !chapters.some((item) => item.chapter_number === nextChapter && item.status !== 'completed')} onClick={() => controller && nextChapter !== null && void run(`Retrying Chapter ${nextChapter} · S3–S5`, () => controller.runChapter(nextChapter))}>{developerMode ? 'Retry current chapter' : 'ထပ်ကြိုးစားမယ်'}</StudioButton>
        </div>
        <p data-testid="v2-resume-token-note" className="w-full text-xs text-amber-200">
          ပြီးပြီးသားအခန်းကျော်ပြီး မပြီးသေး/ပျက်အခန်းတွင် S5 ကို အသစ်ပြန်ထုတ်မည် (AI token ထပ်ကုန်နိုင်သည်)
        </p>
        {chapters.map((chapter: V2PipelineChapterRecord) => {
          const stage3 = chapter.stage3 as { beats?: unknown[] } | undefined;
          const stage4 = chapter.stage4 as { scenes?: Array<{ id?: string; title?: string; dialogue?: unknown[] }> } | undefined;
          const stage5 = chapter.stage5 as { shots?: Array<Record<string, unknown>> } | undefined;
          return <article key={chapter.chapter_number} className="min-w-0 space-y-2 rounded-lg border border-white/10 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-white">{developerMode ? 'Chapter ' + chapter.chapter_number : 'အခန်း ' + chapter.chapter_number}</h3>
              {developerMode && <StudioStatusBadge tone={chapter.stale ? 'warning' : chapter.status === 'completed' ? 'success' : 'warning'} label={chapter.stale ? 'STALE' : (chapter.status ?? 'pending').toUpperCase()} />}
            </div>
            {chapter.stale && <p role="alert" className="text-xs text-amber-300">{developerMode ? 'This chapter is stale. Regenerating an earlier chapter may invalidate this and every later chapter.' : 'ဤအခန်းကို ပြန်လည်ဖန်တီးရန် လိုအပ်သည်။'}</p>}
            {developerMode && <p className="text-xs text-slate-400">S3 beats: {stage3?.beats?.length ?? 0} · S4 scenes: {stage4?.scenes?.length ?? 0} · S5 shots: {stage5?.shots?.length ?? chapter.shots.length}</p>}
            {developerMode && <details className="min-w-0 text-xs text-slate-300"><summary className="cursor-pointer">View S3 beats and S4 scenes / dialogue</summary><pre className="mt-2 max-w-full overflow-x-auto whitespace-pre-wrap break-words">{JSON.stringify({ beats: chapter.stage3, scenes: chapter.stage4 }, null, 2)}</pre></details>}
            <div className="flex flex-wrap gap-2">
              <StudioButton size="sm" variant="outline" disabled={busy || isRunLocked || !gate2 || !byok} onClick={() => {
                const hasLater = chapters.some((item) => item.chapter_number > chapter.chapter_number);
                if (hasLater && forceConfirmChapter !== chapter.chapter_number) { setForceConfirmChapter(chapter.chapter_number); return; }
                setForceConfirmChapter(null);
                controller && void run(`Regenerating Chapter ${chapter.chapter_number} · S3–S5`, () => controller.runChapter(chapter.chapter_number, true));
              }}>{forceConfirmChapter === chapter.chapter_number ? (developerMode ? 'Confirm Force Regen' : 'ပြန်ထုတ်မယ်') : (developerMode ? 'Force Regen Ch ' + chapter.chapter_number : 'ပြန်ထုတ်မယ်')}</StudioButton>
              {forceConfirmChapter === chapter.chapter_number && chapters.some((item) => item.chapter_number > chapter.chapter_number) && <p role="alert" className="w-full text-xs text-amber-300">{developerMode ? 'This will mark all later chapters stale. Tap Confirm Force Regen to continue.' : 'နောက်ပိုင်းအခန်းများကိုလည်း ပြန်လည်ဖန်တီးရန် လိုအပ်နိုင်သည်။ ထပ်နှိပ်ပါ။'}</p>}
              {developerMode && <StudioButton size="sm" variant="outline" onClick={() => copy({ beats: chapter.stage3, scenes: chapter.stage4, shots: chapter.stage5 })}>Copy S3–S5</StudioButton>}
            </div>
            {(chapter.shots ?? []).map((shot, index) => {
              const boxes = shot.three_boxes as unknown as Record<string, unknown> | undefined;
              return <div key={String(shot.shot_id ?? index)} className="min-w-0 space-y-1 rounded border border-white/10 p-2 text-xs text-slate-300">
                <p className="font-semibold text-white">{developerMode ? 'Shot ' + (index + 1) : 'ရိုက်ချက် ' + (index + 1)}</p>
                {(['box1FirstFrame', 'box2LastFrame', 'box3CompleteMotionAndCinematic'] as const).map((key, boxIndex) => <div key={key} className="min-w-0">
                  <p className="font-medium text-amber-200">{developerMode ? 'Box ' + (boxIndex + 1) : 'အကွက် ' + (boxIndex + 1)}</p>
                  <p className="break-words whitespace-pre-wrap">{String(boxes?.[key] ?? '—')}</p>
                  <StudioButton size="sm" variant="ghost" onClick={() => copy(boxes?.[key] ?? '')}>{developerMode ? 'Copy Box ' + (boxIndex + 1) : 'အကွက် ' + ['၁', '၂', '၃'][boxIndex] + ' ကူးမယ်'}</StudioButton>
                </div>)}
              </div>;
            })}
          </article>;
        })}
          </StudioCard>}
        </div>
      )}

      {developerMode && activeTab === 'info' && (
        <div id="v2-tab-panel-info" role="tabpanel" data-testid="v2-tab-panel-info" className="min-w-0 space-y-3">
          <StudioCard variant="surface" className="min-w-0 space-y-3 p-3">
            <h2 className="font-semibold text-white">Info & tools</h2>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <StudioButton size="sm" variant="outline" className="w-full sm:w-auto" onClick={() => copy(pipeline?.stage1 ?? idea)}>{developerMode ? 'Copy S1' : 'စိတ်ကူး ကူးမယ်'}</StudioButton>
              <StudioButton size="sm" variant="outline" className="w-full sm:w-auto" disabled={!outline} onClick={() => copy(outline)}>{developerMode ? 'Copy S2' : 'အကျဉ်း ကူးမယ်'}</StudioButton>
              <StudioButton size="sm" variant="outline" className="w-full sm:w-auto" disabled={chapters.length === 0} onClick={() => copy(chapters)}>Copy chapters</StudioButton>
              <StudioButton size="sm" variant="outline" className="w-full sm:w-auto" disabled={busy || isRunLocked} onClick={() => controller && void controller.reload()}>Reload checkpoint</StudioButton>
            </div>
          </StudioCard>
          <StudioCard variant="well" className="min-w-0 space-y-2 p-3">
        <h2 className="font-semibold text-white">Run telemetry</h2>
        <p className="break-words text-xs text-slate-300" data-testid="standalone-call-budget">{(controllerState.callBudget ?? pipeline?.callBudget) ? `${(controllerState.callBudget ?? pipeline?.callBudget)?.used}/${(controllerState.callBudget ?? pipeline?.callBudget)?.limit} used · ${(controllerState.callBudget ?? pipeline?.callBudget)?.remaining} remaining` : 'No call budget recorded.'}</p>
        {controllerState.keyRotations.map((item, index) => {
          const safeFrom = /^Key [1-9][0-9]*$/.test(item.fromLabel) ? item.fromLabel : null;
          const safeTo = /^Key [1-9][0-9]*$/.test(item.toLabel) ? item.toLabel : null;
          const safeKeyLabel = safeTo ?? safeFrom;
          return (
            <p key={index} className="flex flex-wrap items-center gap-1.5 break-words text-xs text-slate-300" data-testid="v2-key-rotation-row">
              {safeKeyLabel ? <><span>{safeFrom && safeTo && safeFrom !== safeTo ? `${safeFrom} → ${safeTo}` : safeKeyLabel}</span><StudioStatusBadge tone="warning" label={`Rotation #${index + 1}`} /></> : <span>{`Rotation #${index + 1}`}</span>}
              <span>· {safeRotationReason(item.reason)} · S{item.stage ?? '?'}</span>
            </p>
          );
        })}
        {controllerState.error && <p role="alert" className="break-words text-sm text-red-300">{controllerState.error}</p>}
          </StudioCard>
        </div>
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
        <div className="space-y-3 text-sm text-slate-200">
          <p>{pendingConfirmation?.description}</p>
          <ul className="list-disc space-y-1 pl-5">
            {pendingConfirmation?.items.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </div>
      </StudioModal>
    </div>
  );
}
