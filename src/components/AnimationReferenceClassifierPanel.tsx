import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FolderOpen,
  Image as ImageIcon,
  Layers,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { useLocalSession } from '../contexts/LocalSessionContext';
import { StudioSelect } from './ui/StudioPrimitives';
import {
  getActiveAiSelection,
  subscribeActiveAiSelection,
} from '../core/ai/activeSelectionStore';
import { AiClientError } from '../core/ai/errors';
import { isNativeAiHttpAvailable } from '../core/ai/NativeAiHttpPlugin';
import {
  analyzeAnimationReferenceImagesDirect,
  attachByokPayload,
  buildByokHeaders,
  requireStudioByokContext,
} from '../core/ai/studioAiClient';
import type { ActiveAiSelection } from '../core/ai/types';
import {
  ANIMATION_TYPE_RUBRICS,
  MAX_REFERENCE_BATCH_COUNT,
  createEmptyStyleProfile,
  enforceOneToOneClassification,
  validateReferenceImageUpload,
} from '../core/animationReferenceClassifier';
import { apiFetch } from '../lib/apiClient';
import { getAuthSessionEpoch, isAuthSessionActive, registerAuthTransitionAbortHook } from '../core/authNativeLifecycle';
import {
  nativeApproveAnimationReferenceLibrary,
  nativeAssignAnimationReferenceSlot,
  nativeClearAnimationReferenceSlot,
  nativeResetAnimationReferenceLibrary,
  nativeSaveClassifiedAnimationReferences,
} from '../core/ai/nativeReferenceLibraryService';
import { getSharedStorageRepository, isDualModeNativeEnvironment } from '../core/storage';
import { isNativeStorageAvailable } from '../core/storage/NativeStoragePlugin';
import type {
  AnimationReferenceLibraryState,
  AnimationTypeClassificationStatus,
  AnimationTypeReferenceSlot,
  UploadedReferenceImageRecord,
} from '../core/types';

interface QueuedUploadItem {
  localId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  usable: boolean;
  reason: string | null;
  dataUrl: string;
}

interface AnimationReferenceClassifierPanelProps {
  library: AnimationReferenceLibraryState;
  geminiConfigured: boolean;
  studioAttachedCount: number;
  activeAnimationTypeId: string;
  projectId?: string;
  isBusy?: boolean;
  onLibraryChange: (next: AnimationReferenceLibraryState) => void;
  onSelectAnimationType: (animationTypeId: string) => void;
  onOpenApiManager?: () => void;
}

type StatusFilter = 'all' | AnimationTypeClassificationStatus;

const WORKFLOW_STEPS = [
  { step: 1, label: 'Upload' },
  { step: 2, label: 'Check' },
  { step: 3, label: 'Inspect' },
  { step: 4, label: 'Compare 20' },
  { step: 5, label: '1-to-1 Match' },
  { step: 6, label: 'Results' },
  { step: 7, label: 'Review' },
  { step: 8, label: 'Save' },
  { step: 9, label: 'Applied' },
];

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function statusColors(status: AnimationTypeClassificationStatus): {
  text: string;
  border: string;
  bg: string;
} {
  switch (status) {
    case 'Successfully Classified':
      return {
        text: 'text-[#86EFAC]',
        border: 'border-[#22C55E]/40',
        bg: 'bg-[#22C55E]/10',
      };
    case 'Needs Review':
      return {
        text: 'text-[#FDE68A]',
        border: 'border-[#F59E0B]/45',
        bg: 'bg-[#F59E0B]/10',
      };
    case 'Unmatched':
      return {
        text: 'text-[#FCA5A5]',
        border: 'border-[#EF4444]/45',
        bg: 'bg-[#EF4444]/10',
      };
    default:
      return {
        text: 'text-[#A1A1AA]',
        border: 'border-white/[0.1]',
        bg: 'bg-[#291A12]',
      };
  }
}

export const AnimationReferenceClassifierPanel: React.FC<
  AnimationReferenceClassifierPanelProps
> = ({
  library,
  geminiConfigured,
  studioAttachedCount,
  activeAnimationTypeId,
  projectId,
  isBusy = false,
  onLibraryChange,
  onSelectAnimationType,
  onOpenApiManager,
}) => {
  const { ownerUid } = useLocalSession();
  const activeUserId = ownerUid?.trim() || '';
  const [activeByokSelection, setActiveByokSelection] = useState<ActiveAiSelection | null>(() =>
    activeUserId ? getActiveAiSelection(activeUserId) : null
  );
  const analyzeAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<QueuedUploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [isSavingAction, setIsSavingAction] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isMissingKeyError, setIsMissingKeyError] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [expandedProfiles, setExpandedProfiles] = useState<Record<string, boolean>>({});
  const [manualAssignTargets, setManualAssignTargets] = useState<Record<string, string>>({});
  const [customLabelsDraft, setCustomLabelsDraft] = useState<Record<string, string>>({});

  const useNativePersistence = isDualModeNativeEnvironment() || isNativeStorageAvailable();

  useEffect(() => {
    setActiveByokSelection(activeUserId ? getActiveAiSelection(activeUserId) : null);
    return subscribeActiveAiSelection(() => {
      setActiveByokSelection(activeUserId ? getActiveAiSelection(activeUserId) : null);
    });
  }, [activeUserId]);

  useEffect(() => {
    const unregisterAbort = registerAuthTransitionAbortHook(() => {
      if (analyzeAbortRef.current) {
        analyzeAbortRef.current.abort();
        analyzeAbortRef.current = null;
      }
      setIsAnalyzing(false);
    });
    return () => {
      unregisterAbort();
      analyzeAbortRef.current?.abort();
      analyzeAbortRef.current = null;
    };
  }, [activeUserId]);

  const summary = useMemo(() => {
    const classified = library.slots.filter((s) => s.status === 'Successfully Classified').length;
    const needsReview =
      library.slots.filter((s) => s.status === 'Needs Review').length +
      library.unassigned_images.filter((u) => u.status === 'Needs Review').length;
    const unmatched = library.unassigned_images.filter((u) => u.status === 'Unmatched').length;
    const missing = library.slots.filter((s) => s.status === 'Missing Reference').length;
    const approvedCount = library.slots.filter((s) => s.approved).length;
    return { classified, needsReview, unmatched, missing, approvedCount };
  }, [library]);

  const filteredSlots = useMemo(() => {
    if (statusFilter === 'all') return library.slots;
    return library.slots.filter((s) => s.status === statusFilter);
  }, [library.slots, statusFilter]);

  const usableQueued = queuedFiles.filter((q) => q.usable);

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMessage(null);
    setStatusNotice(null);

    const incoming = Array.from(fileList).slice(0, MAX_REFERENCE_BATCH_COUNT);
    const items: QueuedUploadItem[] = [];

    for (let i = 0; i < incoming.length; i++) {
      const f = incoming[i];
      const check = validateReferenceImageUpload({
        filename: f.name,
        mimeType: f.type,
        sizeBytes: f.size,
      });
      let dataUrl = '';
      if (check.usable) {
        try {
          dataUrl = await fileToDataUrl(f);
        } catch (err) {
          items.push({
            localId: `${f.name}_${f.size}_${i}`,
            filename: f.name,
            mimeType: check.normalizedMimeType,
            sizeBytes: f.size,
            usable: false,
            reason: err instanceof Error ? err.message : 'Unable to read image file.',
            dataUrl: '',
          });
          continue;
        }
      }
      items.push({
        localId: `${f.name}_${f.size}_${i}_${Date.now()}`,
        filename: f.name,
        mimeType: check.normalizedMimeType,
        sizeBytes: f.size,
        usable: check.usable,
        reason: check.reason,
        dataUrl,
      });
    }

    setQueuedFiles(items);
  };

  const handleCancelAnalysis = () => {
    if (!analyzeAbortRef.current) return;
    analyzeAbortRef.current.abort();
    analyzeAbortRef.current = null;
    setIsAnalyzing(false);
    setIsMissingKeyError(false);
    setStatusNotice('Reference analysis cancelled. Previous library state preserved.');
  };

  const runAnalyzeUploadBatch = async () => {
    if (usableQueued.length === 0) {
      setErrorMessage('Please select at least one valid reference image (JPG, PNG, WEBP, GIF).');
      return;
    }

    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    let byok;
    try {
      byok = requireStudioByokContext(activeUserId, controller.signal);
    } catch (err) {
      analyzeAbortRef.current = null;
      setIsMissingKeyError(true);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No active API key selected. Open API Manager to add and select an API key.'
      );
      return;
    }

    const reqEpoch = getAuthSessionEpoch();
    const reqUid = activeUserId;
    setIsAnalyzing(true);
    setErrorMessage(null);
    setIsMissingKeyError(false);
    setStatusNotice(null);
    try {
      if (isNativeAiHttpAvailable()) {
        const directInputs = usableQueued.map((q, idx) => ({
          image_id: `REF_${idx + 1}`,
          mimeType: q.mimeType,
          base64Data: q.dataUrl.replace(/^data:[^;]+;base64,/, '').trim(),
        }));
        const analyses = await analyzeAnimationReferenceImagesDirect(directInputs, byok);
        if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;

        let classifiedLibrary: AnimationReferenceLibraryState;
        if (useNativePersistence && reqUid) {
          classifiedLibrary = await nativeSaveClassifiedAnimationReferences(
            reqUid,
            {
              usableQueued,
              unusableQueued: queuedFiles.filter((item) => !item.usable),
              analyses,
              modelUsed: byok.modelId,
              runId: `CLASSIFY_${Date.now().toString(36).toUpperCase()}`,
            },
            getSharedStorageRepository()
          );
          if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
        } else {
          const storedRecords: UploadedReferenceImageRecord[] = usableQueued.map((q, idx) => ({
            image_id: `REF_${idx + 1}`,
            original_filename: q.filename,
            stored_filename: q.filename,
            mime_type: q.mimeType,
            file_size_bytes: q.sizeBytes,
            sha256: `native-${idx + 1}-${q.sizeBytes}`,
            image_url: q.dataUrl,
            source_kind: 'user_upload',
            uploaded_at: new Date().toISOString(),
          }));

          for (const q of queuedFiles.filter((item) => !item.usable)) {
            const badId = `REF_BAD_${storedRecords.length + 1}`;
            storedRecords.push({
              image_id: badId,
              original_filename: q.filename,
              stored_filename: q.filename,
              mime_type: q.mimeType,
              file_size_bytes: q.sizeBytes,
              sha256: `native-bad-${storedRecords.length + 1}`,
              image_url: '',
              source_kind: 'user_upload',
              uploaded_at: new Date().toISOString(),
            });
            analyses.push({
              image_id: badId,
              usable: false,
              unusable_reason: q.reason || 'Unusable image file.',
              primary_prediction: 'Unmatched',
              confidence_score: 0,
              candidate_rankings: [],
              visual_characteristics: [],
              classification_explanation: q.reason || 'Unusable image file.',
              custom_style_label: null,
              is_ambiguous: true,
              ambiguity_notes: q.reason || null,
              style_profile: createEmptyStyleProfile(),
            });
          }

          classifiedLibrary = enforceOneToOneClassification({
            images: storedRecords,
            analyses,
            runId: `CLASSIFY_${Date.now().toString(36).toUpperCase()}`,
            modelUsed: byok.modelId,
          });
        }
        if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(classifiedLibrary);
        setQueuedFiles([]);
        setStatusNotice(
          `Analyzed ${classifiedLibrary.usable_image_count} usable images via ${byok.providerId} (${byok.modelId}). Review slots below and approve when ready.`
        );
        return;
      }

      const res = await apiFetch('/api/animation-references/classify', {
        method: 'POST',
        headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
        signal: controller.signal,
        body: JSON.stringify(
          attachByokPayload(
            {
              images: queuedFiles.map((q) => ({
                filename: q.filename,
                mimeType: q.mimeType,
                dataBase64: q.dataUrl,
              })),
            },
            byok
          )
        ),
      });
      const data = await res.json();
      if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        if (data?.code === 'MISSING_API_KEY') setIsMissingKeyError(true);
        throw new Error(data.error || 'Reference classification failed.');
      }
      onLibraryChange(data.library);
      setQueuedFiles([]);
      setStatusNotice(
        `Analyzed ${data.library.usable_image_count} usable images via ${byok.providerId} (${byok.modelId}). Review slots below and approve when ready.`
      );
    } catch (err) {
      const isAborted =
        controller.signal.aborted ||
        (err instanceof AiClientError && err.code === 'REQUEST_ABORTED') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAborted) {
        setStatusNotice('Reference analysis cancelled. Previous library state preserved.');
        return;
      }
      if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') {
        setIsMissingKeyError(true);
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to analyze reference images.'
      );
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
      }
      setIsAnalyzing(false);
    }
  };

  const runAnalyzeAttachedStudioBatch = async () => {
    analyzeAbortRef.current?.abort();
    const controller = new AbortController();
    analyzeAbortRef.current = controller;

    let byok;
    try {
      byok = requireStudioByokContext(activeUserId, controller.signal);
    } catch (err) {
      analyzeAbortRef.current = null;
      setIsMissingKeyError(true);
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'No active API key selected. Open API Manager to add and select an API key.'
      );
      return;
    }

    if (isNativeAiHttpAvailable()) {
      analyzeAbortRef.current = null;
      setErrorMessage(
        'Studio server-attached reference batch requires web server disk access. Upload reference images directly from your device above.'
      );
      return;
    }

    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsAnalyzing(true);
    setErrorMessage(null);
    setIsMissingKeyError(false);
    setStatusNotice(null);
    try {
      const res = await apiFetch('/api/animation-references/import-aistudio-batch', {
        method: 'POST',
        headers: buildByokHeaders(byok, { 'Content-Type': 'application/json' }),
        signal: controller.signal,
        body: JSON.stringify(attachByokPayload({}, byok)),
      });
      const data = await res.json();
      if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        if (data?.code === 'MISSING_API_KEY') setIsMissingKeyError(true);
        throw new Error(data.error || 'Failed to classify attached studio images.');
      }
      onLibraryChange(data.library);
      setStatusNotice(
        `Analyzed ${data.library.usable_image_count} attached studio reference images via ${byok.providerId} (${byok.modelId}).`
      );
    } catch (err) {
      const isAborted =
        controller.signal.aborted ||
        (err instanceof AiClientError && err.code === 'REQUEST_ABORTED') ||
        (err instanceof Error && err.name === 'AbortError');
      if (isAborted) {
        setStatusNotice('Studio reference batch analysis cancelled. Previous library state preserved.');
        return;
      }
      if (err instanceof AiClientError && err.code === 'MISSING_API_KEY') {
        setIsMissingKeyError(true);
      }
      setErrorMessage(
        err instanceof Error ? err.message : 'Failed to classify attached studio images.'
      );
    } finally {
      if (analyzeAbortRef.current === controller) {
        analyzeAbortRef.current = null;
      }
      setIsAnalyzing(false);
    }
  };

  const handleAssignImageToSlot = async (
    imageId: string,
    targetAnimationTypeId: string,
    customLabel?: string
  ) => {
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsSavingAction(true);
    setErrorMessage(null);
    try {
      if (useNativePersistence && reqUid) {
        const nextLib = await nativeAssignAnimationReferenceSlot(
          reqUid,
          targetAnimationTypeId,
          {
            imageId,
            customStyleLabel: customLabel ?? null,
            markApproved: false,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(nextLib);
        setStatusNotice(`Updated "${targetAnimationTypeId}" reference mapping.`);
        return;
      }
      const res = await apiFetch(
        `/api/animation-references/slots/${encodeURIComponent(targetAnimationTypeId)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageId,
            customStyleLabel: customLabel ?? null,
          }),
        }
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to assign image to slot.');
      onLibraryChange(data.library);
      setStatusNotice(`Updated "${targetAnimationTypeId}" reference mapping.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update slot.');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleSingleSlotUpload = async (
    slot: AnimationTypeReferenceSlot,
    file: File
  ) => {
    const check = validateReferenceImageUpload({
      filename: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
    });
    if (!check.usable) {
      setErrorMessage(check.reason || 'Unsupported image file.');
      return;
    }
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsSavingAction(true);
    setErrorMessage(null);
    try {
      const dataUrl = await fileToDataUrl(file);
      if (useNativePersistence && reqUid) {
        const nextLib = await nativeAssignAnimationReferenceSlot(
          reqUid,
          slot.animation_type_id,
          {
            upload: {
              originalFilename: file.name,
              mimeType: check.normalizedMimeType,
              sizeBytes: file.size,
              base64Data: dataUrl.replace(/^data:[^;]+;base64,/, '').trim(),
            },
            customStyleLabel: customLabelsDraft[slot.animation_type_id] ?? slot.custom_style_label,
            markApproved: true,
          },
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(nextLib);
        setStatusNotice(`Saved reference image for "${slot.animation_type_label}".`);
        return;
      }
      const res = await apiFetch(
        `/api/animation-references/slots/${encodeURIComponent(slot.animation_type_id)}`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            uploadImage: {
              filename: file.name,
              mimeType: check.normalizedMimeType,
              dataBase64: dataUrl,
            },
            customStyleLabel: customLabelsDraft[slot.animation_type_id] ?? slot.custom_style_label,
            markApproved: true,
          }),
        }
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to upload slot reference.');
      onLibraryChange(data.library);
      setStatusNotice(`Saved reference image for "${slot.animation_type_label}".`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to upload slot image.');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleClearSlot = async (animationTypeId: string) => {
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsSavingAction(true);
    setErrorMessage(null);
    try {
      if (useNativePersistence && reqUid) {
        const nextLib = await nativeClearAnimationReferenceSlot(
          reqUid,
          animationTypeId,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(nextLib);
        return;
      }
      const res = await apiFetch(
        `/api/animation-references/slots/${encodeURIComponent(animationTypeId)}?moveToUnassigned=true`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to unassign slot.');
      onLibraryChange(data.library);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to clear slot.');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleApproveLibrary = async () => {
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsSavingAction(true);
    setErrorMessage(null);
    try {
      if (useNativePersistence && reqUid) {
        const { library: approvedLib } = await nativeApproveAnimationReferenceLibrary(
          reqUid,
          projectId,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(approvedLib);
        setStatusNotice(
          'Approved and saved reference mappings & style profiles. Selected Animation Types now bind their reference automatically during generation.'
        );
        return;
      }
      const res = await apiFetch('/api/animation-references/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId }),
      });
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to approve reference library.');
      onLibraryChange(data.library);
      setStatusNotice(
        'Approved and saved reference mappings & style profiles. Selected Animation Types now bind their reference automatically during generation.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleResetLibrary = async () => {
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsSavingAction(true);
    setErrorMessage(null);
    setStatusNotice(null);
    try {
      if (useNativePersistence && reqUid) {
        const emptyLib = await nativeResetAnimationReferenceLibrary(
          reqUid,
          getSharedStorageRepository()
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        onLibraryChange(emptyLib);
        setQueuedFiles([]);
        setStatusNotice('Cleared saved reference library.');
        return;
      }
      const res = await apiFetch('/api/animation-references/reset', { method: 'POST' });
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) throw new Error(data.error || 'Failed to reset reference library.');
      onLibraryChange(data.library);
      setQueuedFiles([]);
      setStatusNotice('Cleared saved reference library.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Reset failed.');
    } finally {
      setIsSavingAction(false);
    }
  };

  const disabled = isBusy || isAnalyzing || isSavingAction;

  return (
    <div
      data-testid="animation-reference-classifier-panel"
      className="space-y-4 pt-2"
    >
      {/* 9-Step Workflow Progress Bar */}
      <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <p className="text-xs font-semibold text-[#F4F4F5]">
            Reference Classification Workflow
          </p>
          <p className="text-[11px] font-mono tabular-nums text-[#A1A1AA]">
            Step {library.workflow_step}/9
            {library.model_used ? ` · ${library.model_used}` : ''}
          </p>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-1.5">
          {WORKFLOW_STEPS.map((s) => {
            const done = library.workflow_step > s.step || (library.workflow_step === 9 && s.step === 9);
            const active = library.workflow_step === s.step;
            return (
              <div
                key={s.step}
                className={`px-2 py-1.5 rounded-lg border text-[10.5px] leading-tight flex items-center gap-1.5 ${
                  done
                    ? 'bg-[#22C55E]/10 border-[#22C55E]/35 text-[#86EFAC]'
                    : active
                    ? 'bg-[#C9A24D]/15 border-[#C9A24D]/60 text-[#E6C775]'
                    : 'bg-[#1C120D] border-white/[0.08] text-[#71717A]'
                }`}
              >
                <span className="font-mono tabular-nums font-bold shrink-0">
                  {s.step}.
                </span>
                <span className="truncate">{s.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Upload Dropzone & Action Controls */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          if (!disabled) {
            void handleFilesSelected(e.dataTransfer.files);
          }
        }}
        className={`rounded-xl border border-dashed p-4 transition-colors ${
          isDragging
            ? 'border-[#C9A24D] bg-[#18140B]'
            : 'border-[#C9A24D]/35 bg-[#130C08]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp,image/gif"
          data-testid="reference-batch-file-input"
          className="hidden"
          onChange={(e) => {
            void handleFilesSelected(e.target.files);
            e.target.value = '';
          }}
        />

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h4 className="text-xs sm:text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
              <Upload className="w-4 h-4 text-[#C9A24D] shrink-0" />
              <span>Upload Up to 20 Reference Images (Unlabeled Batch Supported)</span>
            </h4>
            <p className="text-[11px] text-[#A1A1AA] max-w-2xl leading-relaxed">
              Multimodal AI inspects visual style, outlines, materials, depth, lighting, and proportions across all 20 categories and assigns a strict 1-to-1 match without manual labeling.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={disabled}
              data-testid="select-reference-images-btn"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-4 py-2 rounded-lg border border-white/[0.12] bg-[#291A12] hover:bg-[#362319] text-xs font-semibold text-[#F4F4F5] flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#C9A24D]" />
              <span>Choose Images</span>
            </button>

            {studioAttachedCount > 0 && (
              <button
                type="button"
                disabled={disabled}
                data-testid="classify-attached-batch-btn"
                onClick={() => void runAnalyzeAttachedStudioBatch()}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#C9A24D]/45 bg-[#18140B] hover:bg-[#241E10] text-xs font-semibold text-[#E6C775] flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                {isAnalyzing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Analyze {studioAttachedCount} Studio Attachments</span>
              </button>
            )}

            <button
              type="button"
              disabled={disabled || usableQueued.length === 0}
              data-testid="run-reference-classification-btn"
              onClick={() => void runAnalyzeUploadBatch()}
              className="min-h-[40px] px-4 py-2 rounded-lg studio-gold-cta text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              {isAnalyzing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isAnalyzing
                  ? 'Analyzing Images...'
                  : `Analyze & Classify (${usableQueued.length})`}
              </span>
            </button>

            {isAnalyzing && (
              <button
                type="button"
                data-testid="cancel-reference-classification-btn"
                onClick={handleCancelAnalysis}
                className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#EF4444]/45 bg-[#EF4444]/10 hover:bg-[#EF4444]/20 text-xs font-semibold text-[#FECACA] whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
            )}
          </div>
        </div>

        {/* Queued Files Inspection Before Submission */}
        {queuedFiles.length > 0 && (
          <div
            data-testid="queued-reference-files-summary"
            className="mt-3 pt-3 border-t border-white/10 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold text-[#E4E4E7] tabular-nums">
                Queued: {queuedFiles.length} file(s) · Usable: {usableQueued.length}
                {queuedFiles.length - usableQueued.length > 0
                  ? ` · Rejected: ${queuedFiles.length - usableQueued.length}`
                  : ''}
              </span>
              <button
                type="button"
                onClick={() => setQueuedFiles([])}
                className="text-[#A1A1AA] hover:text-[#F4F4F5] underline"
              >
                Clear queue
              </button>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-8 gap-1.5 max-h-40 overflow-y-auto pr-1">
              {queuedFiles.map((q) => (
                <div
                  key={q.localId}
                  className={`rounded-lg border p-1 text-[10px] ${
                    q.usable
                      ? 'border-white/10 bg-[#130C08]'
                      : 'border-[#EF4444]/45 bg-[#1B0D10]'
                  }`}
                >
                  {q.usable && q.dataUrl ? (
                    <img
                      src={q.dataUrl}
                      alt={q.filename}
                      referrerPolicy="no-referrer"
                      className="w-full h-11 object-cover rounded mb-1"
                    />
                  ) : (
                    <div className="w-full h-11 rounded bg-[#140A0D] flex items-center justify-center text-[#FCA5A5] mb-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                    </div>
                  )}
                  <p className="truncate font-medium text-[#E4E4E7]">{q.filename}</p>
                  {!q.usable && (
                    <p className="text-[9.5px] text-[#FCA5A5] truncate mt-0.5">{q.reason}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* BYOK Key Connection / Honest Error Banner */}
      {!activeByokSelection?.keyId && !geminiConfigured && !errorMessage && (
        <div
          role="status"
          data-testid="gemini-config-notice"
          className="rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-3.5 py-2.5 text-xs text-[#FDE68A] flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">
                Active BYOK API Key Required for Automatic Image Classification
              </p>
              <p className="text-[11px] text-[#FDE68A]/90">
                Add and select an API key in API Manager to run automatic multimodal visual classification. You can still upload or assign slots manually below.
              </p>
            </div>
          </div>
          {onOpenApiManager && (
            <button
              type="button"
              onClick={onOpenApiManager}
              className="px-3 py-1.5 rounded-lg bg-[#C9A24D] text-[#130C08] text-[11px] font-semibold shrink-0 hover:bg-[#D8B45E]"
            >
              API Manager
            </button>
          )}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          data-testid="reference-classifier-error"
          className="rounded-xl border border-[#EF4444]/55 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FECACA] flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#FCA5A5] shrink-0 mt-0.5" />
            <p className="leading-relaxed">{errorMessage}</p>
          </div>
          {isMissingKeyError && onOpenApiManager && (
            <button
              type="button"
              onClick={onOpenApiManager}
              className="px-3 py-1.5 rounded-lg bg-[#C9A24D] text-[#130C08] text-[11px] font-semibold shrink-0 hover:bg-[#D8B45E]"
            >
              Open API Manager
            </button>
          )}
        </div>
      )}

      {statusNotice && (
        <div
          role="status"
          data-testid="reference-classifier-notice"
          className="rounded-xl border border-[#22C55E]/40 bg-[#22C55E]/10 px-3.5 py-2.5 text-xs text-[#BBF7D0] flex items-start gap-2.5"
        >
          <Check className="w-4 h-4 text-[#4ADE80] shrink-0 mt-0.5" />
          <p className="leading-relaxed">{statusNotice}</p>
        </div>
      )}

      {/* Results Header, Tabular Metrics & Segmented Status Filters */}
      <div className="flex flex-col gap-2.5 border-y border-white/10 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#D4D4D8] tabular-nums">
            <span>
              Classified: <strong className="text-[#86EFAC]">{summary.classified}</strong>/20
            </span>
            <span aria-hidden="true" className="text-[#52525B]">·</span>
            <span>
              Needs Review: <strong className="text-[#FDE68A]">{summary.needsReview}</strong>
            </span>
            <span aria-hidden="true" className="text-[#52525B]">·</span>
            <span>
              Unmatched: <strong className="text-[#FCA5A5]">{summary.unmatched}</strong>
            </span>
            <span aria-hidden="true" className="text-[#52525B]">·</span>
            <span>
              Missing: <strong className="text-[#A1A1AA]">{summary.missing}</strong>
            </span>
            <span aria-hidden="true" className="text-[#52525B]">·</span>
            <span>
              Approved: <strong className="text-[#E6C775]">{summary.approvedCount}</strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={disabled}
              data-testid="approve-reference-library-btn"
              onClick={() => void handleApproveLibrary()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Approve &amp; Save All</span>
            </button>

            <button
              type="button"
              disabled={disabled}
              data-testid="reset-reference-library-btn"
              onClick={() => void handleResetLibrary()}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-white/[0.1] bg-[#291A12] hover:bg-[#362319] text-xs font-medium text-[#D4D4D8] flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#130C08] border border-white/[0.08] w-fit max-w-full">
          {(
            [
              { id: 'all', label: 'All (20)' },
              { id: 'Successfully Classified', label: 'Classified' },
              { id: 'Needs Review', label: 'Needs Review' },
              { id: 'Missing Reference', label: 'Missing' },
            ] as Array<{ id: StatusFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`min-h-[32px] px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap shrink-0 transition-colors ${
                statusFilter === tab.id
                  ? 'bg-[#C9A24D] text-[#130C08] font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Unassigned / Needs Review Images Queue */}
      {library.unassigned_images.length > 0 && (
        <div
          data-testid="unassigned-reference-queue"
          className="rounded-xl border border-[#F59E0B]/40 bg-[#120E08] p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h5 className="text-xs font-bold text-[#FDE68A]">
                Unassigned &amp; Flagged Images ({library.unassigned_images.length})
              </h5>
              <p className="text-[11px] text-[#D4D4D8] mt-0.5">
                These images were held out of 1-to-1 slots due to collision, duplication, ambiguity, or insufficient category confidence. Inspect and assign manually if needed.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {library.unassigned_images.map((item) => {
              const targetId =
                manualAssignTargets[item.image.image_id] ||
                item.analysis.candidate_rankings[0]?.animationTypeId ||
                ANIMATION_TYPE_RUBRICS[0].id;

              return (
                <div
                  key={item.image.image_id}
                  className="rounded-lg border border-white/[0.08] bg-[#130C08] p-3 flex flex-col sm:flex-row gap-3"
                >
                  <img
                    src={item.image.image_url}
                    alt={item.image.original_filename}
                    referrerPolicy="no-referrer"
                    className="w-20 h-14 object-cover rounded-lg border border-white/[0.08] shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#F4F4F5] truncate">
                        {item.image.original_filename}
                      </p>
                      <span className="text-[10.5px] font-semibold text-[#FDE68A]">
                        {item.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#A1A1AA] leading-snug">{item.reason}</p>
                    {item.analysis.candidate_rankings.length > 0 && (
                      <p className="text-[10.5px] text-[#D4D4D8] tabular-nums">
                        Top guesses:{' '}
                        {item.analysis.candidate_rankings
                          .slice(0, 3)
                          .map((c) => `${c.animationTypeId} (${c.score}%)`)
                          .join(' · ')}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <div className="flex-1 min-w-[160px]">
                        <StudioSelect
                          aria-label={`Assign ${item.image.original_filename} to animation type`}
                          selectSize="sm"
                          value={targetId}
                          onChange={(e) =>
                            setManualAssignTargets((prev) => ({
                              ...prev,
                              [item.image.image_id]: e.target.value,
                            }))
                          }
                          className="!min-h-[36px] !py-1 !pl-2.5 !text-[11px] !bg-[#1C120D]"
                        >
                          {ANIMATION_TYPE_RUBRICS.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.slotNumber}. {r.label}
                            </option>
                          ))}
                        </StudioSelect>
                      </div>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          void handleAssignImageToSlot(
                            item.image.image_id,
                            targetId,
                            item.analysis.custom_style_label ?? undefined
                          )
                        }
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#C9A24D] text-[#130C08] text-[11px] font-semibold whitespace-nowrap shrink-0 hover:bg-[#D8B45E]"
                      >
                        Assign Slot
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 20-Category Classification Results Grid */}
      <div
        data-testid="classification-slots-list"
        className="grid grid-cols-1 lg:grid-cols-2 gap-3"
      >
        {filteredSlots.map((slot) => {
          const colors = statusColors(slot.status);
          const isExpanded = Boolean(expandedProfiles[slot.animation_type_id]);
          const isSelectedForProject = activeAnimationTypeId === slot.animation_type_id;

          return (
            <div
              key={slot.animation_type_id}
              data-testid={`classification-slot-${slot.animation_type_id}`}
              className={`rounded-xl border p-3 space-y-2.5 transition-colors ${
                isSelectedForProject
                  ? 'border-[#C9A24D] bg-[#16130B]'
                  : 'border-white/[0.08] bg-[#1C120D]'
              }`}
            >
              {/* Slot Header Row */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono tabular-nums text-[#71717A]">
                      {String(slot.slot_number).padStart(2, '0')}
                    </span>
                    <h5 className="text-xs sm:text-[13px] font-semibold text-[#F4F4F5] truncate">
                      {slot.animation_type_label}
                    </h5>
                    {slot.custom_style_label && (
                      <span className="text-[11px] text-[#E6C775]">
                        · {slot.custom_style_label}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px] mt-0.5 tabular-nums">
                    <span className={`font-semibold ${colors.text}`}>
                      {slot.status}
                    </span>
                    <span aria-hidden="true" className="text-[#52525B]">·</span>
                    <span className="text-[#D4D4D8]">
                      Confidence:{' '}
                      {slot.confidence_score !== null ? `${slot.confidence_score}%` : '—'}
                    </span>
                    {slot.approved && (
                      <>
                        <span aria-hidden="true" className="text-[#52525B]">·</span>
                        <span className="text-[#86EFAC] font-medium">Approved</span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSelectAnimationType(slot.animation_type_id)}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isSelectedForProject
                      ? 'bg-[#C9A24D] text-[#130C08] border-[#C9A24D]'
                      : 'bg-[#291A12] text-[#E4E4E7] border-white/[0.1] hover:border-[#C9A24D]/45'
                  }`}
                >
                  {isSelectedForProject ? 'Active Medium' : 'Use Medium'}
                </button>
              </div>

              {/* Thumbnail + Visual Details */}
              <div className="flex items-start gap-2.5">
                <div className="w-20 h-14 rounded-lg overflow-hidden border border-white/[0.08] bg-[#130C08] shrink-0 flex items-center justify-center">
                  {slot.assigned_image ? (
                    <img
                      src={slot.assigned_image.image_url}
                      alt={`${slot.animation_type_label} reference`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="text-center px-1.5 py-1 text-[#71717A] space-y-0.5">
                      <ImageIcon className="w-3.5 h-3.5 mx-auto opacity-60" />
                      <p className="text-[9px] leading-tight">Missing</p>
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  {slot.classification_explanation ? (
                    <p className="text-[11px] text-[#D4D4D8] leading-relaxed">
                      {slot.classification_explanation}
                    </p>
                  ) : (
                    <p className="text-[11px] text-[#71717A] leading-relaxed">
                      No reference image assigned yet. Upload an image batch above or pick a single file for this category.
                    </p>
                  )}

                  {slot.visual_characteristics.length > 0 && (
                    <p className="text-[10.5px] text-[#A1A1AA] leading-snug">
                      Traits: {slot.visual_characteristics.join(' · ')}
                    </p>
                  )}

                  {slot.needs_review_reason && (
                    <p className="text-[10.5px] text-[#FDE68A] leading-snug">
                      Review note: {slot.needs_review_reason}
                    </p>
                  )}
                </div>
              </div>

              {/* Expandable Reusable Style Profile */}
              {slot.style_profile && (
                <div className="border-t border-white/[0.08] pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedProfiles((prev) => ({
                        ...prev,
                        [slot.animation_type_id]: !prev[slot.animation_type_id],
                      }))
                    }
                    className="w-full min-h-[34px] flex items-center justify-between text-[11px] font-semibold text-[#E6C775] hover:text-[#FDE68A]"
                  >
                    <span className="flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      <span>Reusable Visual Style Profile</span>
                    </span>
                    {isExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </button>

                  {isExpanded && (
                    <dl className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-1.5 text-[10.5px] bg-[#130C08] border border-white/[0.08] rounded-lg p-2.5">
                      <div>
                        <dt className="text-[#71717A] font-medium">Art &amp; Rendering</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.artAndRenderingStyle || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Line Art &amp; Outlines</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.lineArtAndOutline || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Color Palette</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.colorPalette || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Lighting &amp; Shading</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.lightingAndShading || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Texture &amp; Material</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.textureAndMaterial || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Character Design</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.characterDesign || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Dimensionality &amp; Depth</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.dimensionalityAndDepth || '—'}</dd>
                      </div>
                      <div>
                        <dt className="text-[#71717A] font-medium">Visual Motion Cues</dt>
                        <dd className="text-[#E4E4E7]">{slot.style_profile.animationCharacteristics || '—'}</dd>
                      </div>
                    </dl>
                  )}
                </div>
              )}

              {/* Slot Action Footer: Single Upload / Custom Label / Unassign */}
              <div className="border-t border-white/[0.08] pt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="cursor-pointer min-h-[34px] px-2.5 py-1 rounded-lg border border-white/[0.1] bg-[#291A12] hover:bg-[#362319] text-[10.5px] font-medium text-[#E4E4E7] flex items-center gap-1.5">
                    <Eye className="w-3 h-3 text-[#C9A24D]" />
                    <span>{slot.assigned_image ? 'Replace Image' : 'Upload Reference'}</span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/gif"
                      className="hidden"
                      disabled={disabled}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleSingleSlotUpload(slot, file);
                        e.target.value = '';
                      }}
                    />
                  </label>

                  {slot.animation_type_id === 'Custom Description' && (
                    <input
                      type="text"
                      placeholder="Custom style label..."
                      value={
                        customLabelsDraft[slot.animation_type_id] ??
                        slot.custom_style_label ??
                        ''
                      }
                      onChange={(e) =>
                        setCustomLabelsDraft((prev) => ({
                          ...prev,
                          [slot.animation_type_id]: e.target.value,
                        }))
                      }
                      className="min-h-[34px] rounded-lg border border-white/[0.1] bg-[#130C08] px-2.5 py-1 text-[10.5px] text-[#F4F4F5] w-40 outline-none focus:border-[#C9A24D]"
                    />
                  )}
                </div>

                {slot.assigned_image && (
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => void handleClearSlot(slot.animation_type_id)}
                    className="min-h-[34px] px-2.5 py-1 rounded-lg text-[10.5px] text-[#A1A1AA] hover:text-[#FCA5A5] flex items-center gap-1"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Unassign</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
