import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Clock,
  Compass,
  Cpu,
  Database,
  HardDrive,
  History,
  Layers,
  Lock,
  Pencil,
  RefreshCw,
  Download,
  Smartphone,
  X,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  Video,
  XCircle,
} from 'lucide-react';
import {
  auditSixLayerStoryMemory,
  buildInternalStageWorkspaces,
  DEFAULT_LOCAL_RESOURCE_CONTROLS,
  validateLocalResourceControls,
  type ContinuityAuditReport,
  type ContinuityNavigationSection,
  type InternalWorkspaceId,
  type LocalEngineStatusReport,
  type LocalResourceControls,
  type SixLayerMemoryAuditReport,
  type ThrottleControlMode,
} from '../core/localFoundation';
import {
  buildSixLayerMemoryOverview,
  canInlineEditWorkspace,
  deriveContinuityAuditStatus,
  deriveFoundationMetrics,
  deriveMemoryOverallStatus,
  SETTINGS_SECTION_TABS,
  type FourStateAuditStatus,
  type SettingsSectionId,
} from '../core/settingsWorkspace';
import { useLocalSession } from '../contexts/LocalSessionContext';
import { getAuthSessionEpoch, isAuthSessionActive } from '../core/authNativeLifecycle';
import { getSharedStorageRepository, isDualModeNativeEnvironment } from '../core/storage';
import { NativeSqliteRepository } from '../core/storage/NativeSqliteRepository';
import { decryptPortableChickenBackup, encryptPortableChickenBackup } from '../core/storage/integrity';
import type { PortableChickenBackupPayload } from '../core/storage/StorageRepository';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { Capacitor } from '@capacitor/core';
import { isNativeStorageAvailable } from '../core/storage/NativeStoragePlugin';
import {
  nativeCreateBackup,
  nativeGetLocalFoundationStatus,
  nativeListBackups,
  nativeRestoreBackup,
  nativeRunContinuityAudit,
  nativeSaveLocalControls,
} from '../core/storage/nativeStudioService';
import type { NovelProject } from '../core/types';
import type { AppUpdaterCheckResult, InstalledAndroidVersion } from '../core/updater/AppUpdaterPlugin';

import type { StudioSection } from './DashboardPanel';
import { StudioCollapsible, StudioSelect } from './ui/StudioPrimitives';

type ApiFetch = typeof import('../lib/apiClient').apiFetch;
const apiFetch: ApiFetch = (...args) =>
  import('../lib/apiClient').then(({ apiFetch: fetchApi }) => fetchApi(...args));

export interface BackupCheckpointItem {
  backup_id: string;
  filename: string;
  label: string;
  created_at: string;
  size_bytes: number;
  projects_count: number;
}

interface ClientRuntimeProbe {
  jsHeapUsedMb: number | null;
  jsHeapLimitMb: number | null;
  storageFreeMb: number | null;
  storageQuotaMb: number | null;
  deviceMemoryGb: number | null;
  hardwareConcurrency: number | null;
}

interface ProjectSettingsPanelProps {
  developerMode?: boolean;
  onDeveloperModeChange?: (enabled: boolean) => void;
  project: NovelProject;
  isBusy: boolean;
  onUpdateProject: (
    patch: Partial<NovelProject>,
    workspaceId?: InternalWorkspaceId
  ) => Promise<boolean>;
  onOpenWorkspace: (target: StudioSection) => void;
  onNavigateToFinding: (target: ContinuityNavigationSection, sceneId?: string) => void;
  onBeforeRestoreBackup?: () => void;
  onRestoreBackupDatabase: (db: {
    active_project_id: string;
    projects: NovelProject[];
  }) => void;
  onStatusNotice?: (message: string) => void;
  appUpdate: AppUpdaterCheckResult | null;
  installedAndroidVersion: InstalledAndroidVersion | null;
  updateProgress: number | null;
  updateError: string | null;
  isDownloadingUpdate: boolean;
  isUpdateReadyToInstall: boolean;
  isInstallingUpdate: boolean;
  isCheckingForUpdate: boolean;
  updateCheckStatus: string | null;
  onCheckForUpdate: () => void;
  onDownloadUpdate: () => void;
  onCancelUpdateDownload: () => void;
  onInstallUpdate: () => void;
}

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB`;
}

const SETTINGS_TAB_MYANMAR: Record<
  SettingsSectionId,
  { code: string; title: string; shortLabel: string }
> = {
  local_processing: {
    code: 'အပိုင်း ၅',
    title: 'စက်တွင်း လုပ်ဆောင်မှု အခြေခံ',
    shortLabel: 'စက်တွင်းစနစ်',
  },
  continuity_memory: {
    code: 'အပိုင်း ၇',
    title: 'ဇာတ်လမ်းဆက်စပ်မှုနှင့် မှတ်ဉာဏ် ၆ လွှာ စစ်ဆေးချက်',
    shortLabel: 'ဆက်စပ်မှုစစ်',
  },
  stage_workspaces: {
    code: 'အပိုင်း ၈',
    title: 'အတွင်းပိုင်း အဆင့်အလိုက် လုပ်ငန်းခွင်များ',
    shortLabel: 'လုပ်ငန်းခွင်',
  },
};

const HEALTH_STATE_MYANMAR: Record<'Active' | 'Idle' | 'Warning' | 'Inactive', string> = {
  Active: 'လုပ်ဆောင်နေသည်',
  Idle: 'အသင့်ရှိနေသည်',
  Warning: 'သတိပေးချက်',
  Inactive: 'မစတင်ရသေးပါ',
};

const AUDIT_LABEL_MYANMAR: Record<'Normal' | 'Warning' | 'Failed' | 'Pending', string> = {
  Normal: 'ပုံမှန်',
  Warning: 'သတိပေးချက်',
  Failed: 'မအောင်မြင်ပါ',
  Pending: 'စစ်ဆေးရန်ကျန်',
};

function formatMbOrGb(mb: number | null | undefined): string {
  if (mb === null || mb === undefined || !Number.isFinite(mb)) return 'မသိရှိရပါ';
  if (mb >= 1024) return `${(mb / 1024).toFixed(1)} GB`;
  return `${Math.round(mb)} MB`;
}

function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return 'မသိရှိရပါ';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}

function getFourStatePresentation(state: FourStateAuditStatus): {
  textClass: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
} {
  if (state === 'normal') {
    return { textClass: 'text-[#4ADE80]', icon: CheckCircle2 };
  }
  if (state === 'warning') {
    return { textClass: 'text-[#F59E0B]', icon: AlertTriangle };
  }
  if (state === 'failed') {
    return { textClass: 'text-[#FCA5A5]', icon: XCircle };
  }
  return { textClass: 'text-[#A1A1AA]', icon: Clock };
}

function getFoundationHealthClass(
  healthState: 'Active' | 'Idle' | 'Warning' | 'Inactive'
): string {
  if (healthState === 'Active') return 'text-[#4ADE80]';
  if (healthState === 'Warning') return 'text-[#F59E0B]';
  if (healthState === 'Idle') return 'text-[#E6C775]';
  return 'text-[#A1A1AA]';
}

const WORKSPACE_ICONS: Record<
  InternalWorkspaceId,
  React.ComponentType<{ className?: string; strokeWidth?: number }>
> = {
  architect: Compass,
  novel: BookOpen,
  bible: BookMarked,
  screenplay: Clapperboard,
  scenes: Layers,
  shots: Video,
};

export const ProjectSettingsPanel: React.FC<ProjectSettingsPanelProps> = ({
  developerMode = false,
  onDeveloperModeChange,
  project,
  isBusy,
  onUpdateProject,
  onOpenWorkspace,
  onNavigateToFinding,
  onBeforeRestoreBackup,
  onRestoreBackupDatabase,
  onStatusNotice,
  appUpdate,
  installedAndroidVersion,
  updateProgress,
  updateError,
  isDownloadingUpdate,
  isUpdateReadyToInstall,
  isInstallingUpdate,
  isCheckingForUpdate,
  updateCheckStatus,
  onCheckForUpdate,
  onDownloadUpdate,
  onCancelUpdateDownload,
  onInstallUpdate,
}) => {
  const { ownerUid } = useLocalSession();
  const activeUid = ownerUid?.trim() || '';
  const useNativeLocal = isDualModeNativeEnvironment() || isNativeStorageAvailable();

  const [activeSectionTab, setActiveSectionTab] =
    useState<SettingsSectionId>('local_processing');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const localProcessingRef = useRef<HTMLElement | null>(null);
  const continuityMemoryRef = useRef<HTMLElement | null>(null);
  const stageWorkspacesRef = useRef<HTMLElement | null>(null);

  // Section 5: Local Processing Foundation state
  const [foundationStatus, setFoundationStatus] = useState<LocalEngineStatusReport | null>(null);
  const [clientProbe, setClientProbe] = useState<ClientRuntimeProbe>({
    jsHeapUsedMb: null,
    jsHeapLimitMb: null,
    storageFreeMb: null,
    storageQuotaMb: null,
    deviceMemoryGb: null,
    hardwareConcurrency: null,
  });
  const [controlsDraft, setControlsDraft] = useState<LocalResourceControls>(
    DEFAULT_LOCAL_RESOURCE_CONTROLS
  );
  const [controlsDirty, setControlsDirty] = useState(false);
  const [controlsErrors, setControlsErrors] = useState<string[]>([]);
  const [controlsSaving, setControlsSaving] = useState(false);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [showAdvancedFoundation, setShowAdvancedFoundation] = useState(false);

  // Section 7: Local Continuity & 6-Layer Story Memory Audit state
  const [auditReport, setAuditReport] = useState<ContinuityAuditReport | null>(null);
  const [auditRunning, setAuditRunning] = useState(false);
  const [expandedFindings, setExpandedFindings] = useState(true);

  const [memoryAuditReport, setMemoryAuditReport] =
    useState<SixLayerMemoryAuditReport | null>(null);
  const [memoryAuditRunning, setMemoryAuditRunning] = useState(false);
  const [expandedLayers, setExpandedLayers] = useState<Record<number, boolean>>({});

  const [backups, setBackups] = useState<BackupCheckpointItem[]>([]);
  const [backupBusy, setBackupBusy] = useState(false);
  const [showBackupHistory, setShowBackupHistory] = useState(false);
  const [pendingRestoreBackup, setPendingRestoreBackup] =
    useState<BackupCheckpointItem | null>(null);
  const [portableDialog, setPortableDialog] = useState<'export' | 'import' | null>(null);
  const [portablePassphrase, setPortablePassphrase] = useState('');
  const [portablePassphraseConfirm, setPortablePassphraseConfirm] = useState('');
  const [portableImportFile, setPortableImportFile] = useState<File | null>(null);
  const [portableRestoreConfirmed, setPortableRestoreConfirmed] = useState(false);
  const portableImportInputRef = useRef<HTMLInputElement | null>(null);

  // Section 8: Internal Stage Workspaces state
  const [expandedWorkspaceId, setExpandedWorkspaceId] =
    useState<InternalWorkspaceId | null>(null);
  const [editingWorkspaceId, setEditingWorkspaceId] =
    useState<InternalWorkspaceId | null>(null);
  const [inlineDraftValue, setInlineDraftValue] = useState('');
  const [inlineTargetId, setInlineTargetId] = useState('');
  const [inlineSaving, setInlineSaving] = useState(false);

  const flashStatus = useCallback(
    (msg: string) => {
      setStatusMsg(msg);
      setErrorBanner(null);
      onStatusNotice?.(msg);
      setTimeout(() => {
        setStatusMsg((curr) => (curr === msg ? null : curr));
      }, 3200);
    },
    [onStatusNotice]
  );

  const sampleClientRuntime = useCallback(async () => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
    const perfMem = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;
    const nav = navigator as Navigator & { deviceMemory?: number };

    let storageFreeMb: number | null = null;
    let storageQuotaMb: number | null = null;
    if (typeof navigator.storage?.estimate === 'function') {
      try {
        const est = await navigator.storage.estimate();
        if (typeof est.quota === 'number' && typeof est.usage === 'number') {
          storageQuotaMb = Math.round(est.quota / (1024 * 1024));
          storageFreeMb = Math.max(0, Math.round((est.quota - est.usage) / (1024 * 1024)));
        }
      } catch {
        // Browser storage estimate unsupported
      }
    }

    setClientProbe({
      jsHeapUsedMb: perfMem ? Math.round(perfMem.usedJSHeapSize / (1024 * 1024)) : null,
      jsHeapLimitMb: perfMem ? Math.round(perfMem.jsHeapSizeLimit / (1024 * 1024)) : null,
      storageFreeMb,
      storageQuotaMb,
      deviceMemoryGb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
      hardwareConcurrency:
        typeof navigator.hardwareConcurrency === 'number'
          ? navigator.hardwareConcurrency
          : null,
    });
  }, []);

  const loadFoundationStatus = useCallback(async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    try {
      if (useNativeLocal) {
        const repo = getSharedStorageRepository();
        const data = await nativeGetLocalFoundationStatus(reqUid, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setFoundationStatus(data);
        if (!controlsDirty && data.resourceControls) {
          setControlsDraft(data.resourceControls);
        }
      } else {
        const res = await apiFetch('/api/local-foundation/status');
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        if (res.ok) {
          const data = (await res.json()) as LocalEngineStatusReport;
          if (!isAuthSessionActive(reqUid, reqEpoch)) return;
          setFoundationStatus(data);
          if (!controlsDirty && data.resourceControls) {
            setControlsDraft(data.resourceControls);
          }
        }
      }
    } catch {
      // Preserve existing status if request fails
    }
    if (!isAuthSessionActive(reqUid, reqEpoch)) return;
    await sampleClientRuntime();
  }, [activeUid, controlsDirty, project.project_mode, sampleClientRuntime, useNativeLocal]);

  const loadBackups = useCallback(async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    try {
      if (useNativeLocal) {
        const repo = getSharedStorageRepository();
        const list = await nativeListBackups(reqUid, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setBackups(
          list.map((b) => ({
            backup_id: b.backup_id,
            filename: `${b.backup_id}.json`,
            label: b.label,
            created_at: b.created_at,
            size_bytes: b.size_bytes,
            projects_count: b.projects_count,
          }))
        );
      } else {
        const res = await apiFetch('/api/local-foundation/backups');
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        if (res.ok) {
          const data = (await res.json()) as { backups?: BackupCheckpointItem[] };
          if (!isAuthSessionActive(reqUid, reqEpoch)) return;
          setBackups(Array.isArray(data.backups) ? data.backups : []);
        }
      }
    } catch {
      // Non-blocking
    }
  }, [activeUid, project.project_mode, useNativeLocal]);

  useEffect(() => {
    void loadFoundationStatus();
    void loadBackups();
  }, [loadFoundationStatus, loadBackups]);

  // Reset per-project audit outputs when switching projects so stale results never leak
  useEffect(() => {
    setAuditReport(null);
    setMemoryAuditReport(null);
    setExpandedLayers({});
    setEditingWorkspaceId(null);
    setInlineDraftValue('');
    setInlineTargetId('');
  }, [project.project.project_id]);

  const jumpToSection = (sectionId: SettingsSectionId) => {
    setActiveSectionTab(sectionId);
  };

  // Derived real metrics (no fabricated values)
  const runtimeTelemetry = foundationStatus?.resourceHealth.telemetry;
  const targetHardware = foundationStatus?.resourceHealth.hardwareTarget;
  const executionProfile = foundationStatus?.resourceHealth.executionProfile;
  const cacheStats = foundationStatus?.cacheStats;
  const storageStats = foundationStatus?.storage;

  const metrics = useMemo(
    () => deriveFoundationMetrics(foundationStatus),
    [foundationStatus]
  );

  const handleUpdateControlsField = <K extends keyof LocalResourceControls>(
    key: K,
    value: LocalResourceControls[K]
  ) => {
    const next = { ...controlsDraft, [key]: value };
    setControlsDraft(next);
    setControlsDirty(true);
    const check = validateLocalResourceControls(next);
    setControlsErrors(check.errors);
  };

  const handleApplyControls = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    const validation = validateLocalResourceControls(controlsDraft);
    if (!validation.valid) {
      setControlsErrors(validation.errors);
      setErrorBanner(validation.errors[0] || 'Resource control settings are invalid.');
      return;
    }
    setControlsSaving(true);
    setErrorBanner(null);
    try {
      if (useNativeLocal) {
        const repo = getSharedStorageRepository();
        const saved = await nativeSaveLocalControls(reqUid, validation.normalized, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        if (!saved.valid) {
          setControlsErrors(saved.errors);
          setErrorBanner(saved.errors[0] || 'Update failed.');
          return;
        }
        const status = await nativeGetLocalFoundationStatus(reqUid, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setFoundationStatus(status);
        setControlsDraft(status.resourceControls);
        setControlsDirty(false);
        setControlsErrors([]);
        flashStatus('Local processing resource controls saved.');
        return;
      }

      const res = await apiFetch('/api/local-foundation/controls', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validation.normalized),
      });
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        const errs = Array.isArray(data.errors) ? data.errors : [data.error || 'Update failed.'];
        setControlsErrors(errs);
        setErrorBanner(errs[0]);
        return;
      }
      setFoundationStatus(data as LocalEngineStatusReport);
      setControlsDraft((data as LocalEngineStatusReport).resourceControls);
      setControlsDirty(false);
      setControlsErrors([]);
      flashStatus('Local processing resource controls saved.');
    } catch {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorBanner('Failed to reach local foundation control endpoint.');
      }
    } finally {
      setControlsSaving(false);
    }
  };

  const handleResetDefaultControls = () => {
    setControlsDraft(DEFAULT_LOCAL_RESOURCE_CONTROLS);
    setControlsDirty(true);
    setControlsErrors([]);
  };

  const handleCacheAction = async (action: 'prune' | 'clear') => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    setCacheBusy(true);
    setErrorBanner(null);
    try {
      if (useNativeLocal) {
        await loadFoundationStatus();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        flashStatus(
          action === 'clear'
            ? 'Cleared transient memory state. Encrypted SQLCipher project records remain intact.'
            : 'Pruned transient memory state.'
        );
        return;
      }

      const res = await apiFetch(`/api/local-foundation/cache/${action}`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        removed?: number;
        status?: LocalEngineStatusReport;
        error?: string;
      };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        setErrorBanner(data.error || `Cache ${action} failed.`);
        return;
      }
      if (data.status) {
        setFoundationStatus(data.status);
      } else {
        await loadFoundationStatus();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      }
      flashStatus(
        action === 'clear'
          ? `Cleared ${data.removed ?? 0} transient cache entries. Durable project records remain intact.`
          : `Pruned ${data.removed ?? 0} expired transient cache entries.`
      );
    } catch {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorBanner(`Failed to ${action} transient cache.`);
      }
    } finally {
      setCacheBusy(false);
    }
  };

  // Section 7 Actions
  const handleRunContinuityAudit = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    setAuditRunning(true);
    setErrorBanner(null);
    try {
      if (useNativeLocal) {
        const report = nativeRunContinuityAudit(project);
        setAuditReport(report);
        setExpandedFindings(true);
        await loadFoundationStatus();
        return;
      }

      const res = await apiFetch(
        `/api/local-foundation/projects/${encodeURIComponent(
          project.project.project_id
        )}/continuity-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ use_cache: false }),
        }
      );
      const data = await res.json();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        setErrorBanner(data.error || 'Continuity audit failed.');
        return;
      }
      setAuditReport(data as ContinuityAuditReport);
      setExpandedFindings(true);
      await loadFoundationStatus();
    } catch {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorBanner('Continuity audit request failed.');
      }
    } finally {
      setAuditRunning(false);
    }
  };

  const handleRunMemoryAudit = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    setMemoryAuditRunning(true);
    setErrorBanner(null);
    try {
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
      if (reqUid && !isAuthSessionActive(reqUid, reqEpoch)) return;
      const report = auditSixLayerStoryMemory(project);
      setMemoryAuditReport(report);
      const autoExpand: Record<number, boolean> = {};
      for (const layer of report.layers) {
        if (layer.issues.length > 0) {
          autoExpand[layer.layerNumber] = true;
        }
      }
      setExpandedLayers(autoExpand);
    } finally {
      setMemoryAuditRunning(false);
    }
  };

  const handleCreateRollbackPoint = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    setBackupBusy(true);
    setErrorBanner(null);
    try {
      if (useNativeLocal) {
        const repo = getSharedStorageRepository();
        const created = await nativeCreateBackup(
          reqUid,
          `rollback_${project.project.project_id}`,
          repo
        );
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setBackups(
          created.backups.map((b) => ({
            backup_id: b.backup_id,
            filename: `${b.backup_id}.json`,
            label: b.label,
            created_at: b.created_at,
            size_bytes: b.size_bytes,
            projects_count: b.projects_count,
          }))
        );
        await loadFoundationStatus();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        flashStatus(`Safe rollback point created (${created.backup.backup_id}).`);
        return;
      }

      const res = await apiFetch('/api/local-foundation/backups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: `rollback_${project.project.project_id}` }),
      });
      const data = (await res.json()) as {
        backup?: BackupCheckpointItem;
        backups?: BackupCheckpointItem[];
        error?: string;
      };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        setErrorBanner(data.error || 'Failed to create safe rollback point.');
        return;
      }
      if (Array.isArray(data.backups)) {
        setBackups(data.backups);
      } else {
        await loadBackups();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      }
      await loadFoundationStatus();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      flashStatus(
        `Safe rollback point created (${data.backup?.backup_id ?? 'Verified'}).`
      );
    } catch {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorBanner('Failed to create safe rollback point.');
      }
    } finally {
      setBackupBusy(false);
    }
  };

  const handleConfirmRestoreBackup = async () => {
    if (!pendingRestoreBackup || !activeUid) return;
    onBeforeRestoreBackup?.();
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    const target = pendingRestoreBackup;
    setBackupBusy(true);
    setErrorBanner(null);
    try {
      if (useNativeLocal) {
        const repo = getSharedStorageRepository();
        const restored = await nativeRestoreBackup(reqUid, target.backup_id, repo);
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        setPendingRestoreBackup(null);
        onRestoreBackupDatabase(restored.projects_state);
        await loadBackups();
        await loadFoundationStatus();
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        flashStatus(
          `Restored checkpoint ${target.backup_id}. Pre-restore backup saved safely.`
        );
        return;
      }

      const res = await apiFetch(
        `/api/local-foundation/backups/${encodeURIComponent(target.backup_id)}/restore`,
        {
          method: 'POST',
        }
      );
      const data = (await res.json()) as {
        restored_backup_id?: string;
        pre_restore_backup?: BackupCheckpointItem;
        projects_state?: { active_project_id: string; projects: NovelProject[] };
        error?: string;
      };
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      if (!res.ok) {
        setErrorBanner(data.error || 'Rollback restore failed.');
        return;
      }
      setPendingRestoreBackup(null);
      if (data.projects_state?.projects) {
        onRestoreBackupDatabase(data.projects_state);
      }
      await loadBackups();
      await loadFoundationStatus();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      flashStatus(
        `Restored checkpoint ${target.backup_id}. Pre-restore backup saved safely.`
      );
    } catch {
      if (isAuthSessionActive(reqUid, reqEpoch)) {
        setErrorBanner('Rollback restore request failed.');
      }
    } finally {
      setBackupBusy(false);
    }
  };


  const closePortableDialog = () => {
    setPortableDialog(null);
    setPortablePassphrase('');
    setPortablePassphraseConfirm('');
    setPortableImportFile(null);
    setPortableRestoreConfirmed(false);
  };

  const handleExportPortableBackup = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) return;
    if (portablePassphrase.trim().length < 8 || portablePassphrase !== portablePassphraseConfirm) {
      setErrorBanner('Passphrase must be at least 8 characters and both entries must match.');
      return;
    }
    setBackupBusy(true);
    setErrorBanner(null);
    try {
      const repo = getSharedStorageRepository();
      if (!(repo instanceof NativeSqliteRepository)) throw new Error('Portable .chicken export requires the native SQLCipher repository.');
      const payload = await repo.exportPortableBackupPayload(reqUid);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const envelope = await encryptPortableChickenBackup(payload, portablePassphrase);
      const serialized = JSON.stringify(envelope, null, 2);
      const filename = `chicken-backup-${new Date().toISOString().slice(0, 10)}.chicken`;
      if (Capacitor.isNativePlatform()) {
        const bytes = new TextEncoder().encode(serialized);
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
        }
        const saved = await Filesystem.writeFile({
          path: filename,
          data: btoa(binary),
          directory: Directory.Cache,
          recursive: true,
        });
        await Share.share({ title: 'Chicken encrypted backup', dialogTitle: 'Export .chicken backup', url: saved.uri });
      } else {
        const blob = new Blob([serialized], { type: 'application/vnd.chicken.backup+json' });
        const objectUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
      closePortableDialog();
      flashStatus('Encrypted .chicken backup exported. Keep the passphrase separately.');
    } catch (error) {
      if (isAuthSessionActive(reqUid, reqEpoch)) setErrorBanner(error instanceof Error ? error.message : 'Portable backup export failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportPortableBackup = async () => {
    const reqUid = activeUid;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid || !portableImportFile) return;
    if (!portableRestoreConfirmed) {
      setErrorBanner('Confirm the restore warning before replacing local project data.');
      return;
    }
    setBackupBusy(true);
    setErrorBanner(null);
    try {
      const raw = JSON.parse(await portableImportFile.text());
      const payload = await decryptPortableChickenBackup<PortableChickenBackupPayload>(raw, portablePassphrase);
      if (!payload || payload.schemaVersion !== 1 || !Array.isArray(payload.projects)) {
        throw new Error('Unsupported or malformed .chicken backup payload.');
      }
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const repo = getSharedStorageRepository();
      if (!(repo instanceof NativeSqliteRepository)) throw new Error('Portable .chicken import requires the native SQLCipher repository.');
      const validatedPayload = repo.validatePortableBackupPayload(reqUid, payload);
      onBeforeRestoreBackup?.();
      await repo.createBackup(reqUid, 'pre_portable_restore');
      const restored = await repo.restorePortableBackupPayload(reqUid, validatedPayload);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const projects = await repo.listProjects(reqUid);
      onRestoreBackupDatabase({
        active_project_id: restored.active_project_id ?? projects[0]?.project.project_id ?? '',
        projects,
      });
      await loadBackups();
      await loadFoundationStatus();
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      closePortableDialog();
      flashStatus(`Encrypted .chicken backup restored (${restored.projects_count} projects). Local API keys were not imported.`);
    } catch (error) {
      if (isAuthSessionActive(reqUid, reqEpoch)) setErrorBanner(error instanceof Error ? error.message : 'Portable backup import failed.');
    } finally {
      setBackupBusy(false);
    }
  };

  // Section 8 Workspaces
  const internalWorkspaces = useMemo(
    () => buildInternalStageWorkspaces(project),
    [project]
  );

  const startInlineEdit = (wsId: InternalWorkspaceId) => {
    setEditingWorkspaceId(wsId);
    if (wsId === 'architect') {
      setInlineTargetId('story_bible.premise');
      setInlineDraftValue(project.story_bible.premise || '');
    } else if (wsId === 'bible') {
      setInlineTargetId('story_bible.tone');
      setInlineDraftValue(project.story_bible.tone || '');
    } else if (wsId === 'scenes' && project.scenes.length > 0) {
      setInlineTargetId(project.scenes[0].scene_id);
      setInlineDraftValue(project.scenes[0].scene_description || '');
    } else if (wsId === 'shots' && project.shots.length > 0) {
      setInlineTargetId(project.shots[0].shot_id);
      setInlineDraftValue(project.shots[0].continuity_notes || '');
    } else if (wsId === 'screenplay' && project.scenes.length > 0) {
      setInlineTargetId(project.scenes[0].scene_id);
      setInlineDraftValue(project.scenes[0].action || '');
    } else {
      setInlineTargetId('');
      setInlineDraftValue('');
    }
  };

  const handleSaveInlineWorkspaceEdit = async (wsId: InternalWorkspaceId) => {
    let patch: Partial<NovelProject> | null = null;
    if (wsId === 'architect') {
      patch = {
        story_bible: {
          ...project.story_bible,
          premise: inlineDraftValue,
        },
      };
    } else if (wsId === 'bible') {
      patch = {
        story_bible: {
          ...project.story_bible,
          tone: inlineDraftValue,
        },
      };
    } else if (wsId === 'scenes' && inlineTargetId) {
      patch = {
        scenes: project.scenes.map((sc) =>
          sc.scene_id === inlineTargetId
            ? { ...sc, scene_description: inlineDraftValue, updated_at: new Date().toISOString() }
            : sc
        ),
      };
    } else if (wsId === 'screenplay' && inlineTargetId) {
      patch = {
        scenes: project.scenes.map((sc) =>
          sc.scene_id === inlineTargetId
            ? { ...sc, action: inlineDraftValue, updated_at: new Date().toISOString() }
            : sc
        ),
      };
    } else if (wsId === 'shots' && inlineTargetId) {
      patch = {
        shots: project.shots.map((sh) =>
          sh.shot_id === inlineTargetId
            ? { ...sh, continuity_notes: inlineDraftValue, updated_at: new Date().toISOString() }
            : sh
        ),
      };
    }

    if (!patch) return;
    setInlineSaving(true);
    try {
      const committed = await onUpdateProject(patch, wsId);
      if (committed) {
        setEditingWorkspaceId(null);
        flashStatus(`Saved inline update for ${wsId} workspace.`);
      }
    } finally {
      setInlineSaving(false);
    }
  };

  const continuityStatus = useMemo(
    () => deriveContinuityAuditStatus(auditReport),
    [auditReport]
  );
  const memoryOverallStatus = useMemo(
    () => deriveMemoryOverallStatus(memoryAuditReport),
    [memoryAuditReport]
  );
  const sixLayerRows = useMemo(
    () => buildSixLayerMemoryOverview(project, memoryAuditReport),
    [project, memoryAuditReport]
  );

  const layerStateCounts = useMemo(() => {
    const counts = { normal: 0, warning: 0, failed: 0, pending: 0 };
    for (const row of sixLayerRows) {
      counts[row.state] += 1;
    }
    return counts;
  }, [sixLayerRows]);

  const latestBackup = backups[0] ?? null;
  const ContinuityStateIcon = getFourStatePresentation(continuityStatus.state).icon;
  const MemoryStateIcon = getFourStatePresentation(memoryOverallStatus.state).icon;

  return (
    <div
      data-testid="settings-control-center"
      className="space-y-4 sm:space-y-5 max-w-full overflow-x-hidden pb-20 sm:pb-8"
    >
      {/* Explicit Rollback Restore Confirmation Dialog */}
      {pendingRestoreBackup && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="restore-backup-modal-title"
          data-testid="restore-backup-confirm-dialog"
          onClick={(e) => {
            if (e.target === e.currentTarget && !backupBusy) {
              setPendingRestoreBackup(null);
            }
          }}
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/72"
        >
          <div className="bg-[#1C120D] border border-white/[0.1] rounded-2xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-[0_24px_70px_rgba(0,0,0,0.92)]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0 text-[#F59E0B] mt-0.5" strokeWidth={1.75} />
              <div className="min-w-0">
                <h2
                  id="restore-backup-modal-title"
                  className="font-serif text-base sm:text-lg font-semibold text-[#F4F4F5]"
                >
                  နောက်ကြောင်းပြန် ပြန်လည်ရယူမှုကို အတည်ပြုပါ
                </h2>
                <p className="text-xs text-[#A1A1AA] mt-0.5 font-mono truncate">
                  {pendingRestoreBackup.backup_id}
                </p>
              </div>
            </div>

            <div className="bg-[#130C08] border border-white/[0.08] rounded-lg p-3.5 text-xs space-y-1.5 text-[#E4E4E7]">
              <p>
                <span className="text-[#8E8E98]">သိမ်းဆည်းချိန်:</span>{' '}
                <span className="tabular-nums">{formatTimestamp(pendingRestoreBackup.created_at)}</span>
              </p>
              <p>
                <span className="text-[#8E8E98]">အမှတ်အသား:</span>{' '}
                <span className="font-mono break-all">{pendingRestoreBackup.label}</span>
              </p>
              <p>
                <span className="text-[#8E8E98]">ပါဝင်သည့် ပမာဏ:</span>{' '}
                <span className="font-semibold tabular-nums">
                  ပရောဂျက် {pendingRestoreBackup.projects_count} ခု
                </span>{' '}
                (Story Bible၊ မှတ်ဉာဏ် ၆ လွှာ၊ အခန်းများ၊ ဇာတ်ဝင်ခန်းများ၊ Shot များနှင့် Checkpoint များ အပါအဝင်)
              </p>
            </div>

            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              ဤ Safe Rollback Point ကို ပြန်လည်ရယူပါက လက်ရှိလုပ်ငန်းခွင်အခြေအနေကို ရွေးချယ်ထားသော Snapshot ဖြင့် အစားထိုးပါမည်။ မပြောင်းလဲမီ အလိုအလျောက် <span className="font-mono text-[#E6C775]">pre_restore</span>{' '}
              ဘေးကင်းရေး Checkpoint တစ်ခုကို သိမ်းဆည်းပေးထားမည် ဖြစ်ပါသည်။
            </p>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-1">
              <button
                type="button"
                data-testid="restore-dialog-cancel-btn"
                onClick={() => setPendingRestoreBackup(null)}
                disabled={backupBusy}
                className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg whitespace-nowrap"
              >
                မလုပ်တော့ပါ
              </button>
              <button
                type="button"
                data-testid="restore-dialog-confirm-btn"
                onClick={() => void handleConfirmRestoreBackup()}
                disabled={backupBusy}
                className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{backupBusy ? 'ပြန်လည်ရယူနေသည်...' : 'အတည်ပြု၍ ပြန်ယူမည်'}</span>
              </button>
            </div>
          </div>
        </div>
      )}


      {portableDialog && (
        <div role="dialog" aria-modal="true" aria-labelledby="portable-backup-dialog-title" data-testid="portable-chicken-backup-dialog" className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-black/75">
          <div className="w-full max-w-md rounded-2xl border border-white/[0.12] bg-[#1C120D] p-5 space-y-4 shadow-[0_24px_70px_rgba(0,0,0,0.92)]">
            <div className="space-y-1">
              <h2 id="portable-backup-dialog-title" className="text-base font-semibold text-[#F4F4F5]">{portableDialog === 'export' ? 'Export encrypted .chicken backup' : 'Import encrypted .chicken backup'}</h2>
              {portableDialog === 'import' && <p className="text-xs text-[#A1A1AA] break-all">{portableImportFile?.name}</p>}
            </div>
            <label className="block space-y-1.5 text-xs text-[#E4E4E7]">
              <span>Backup passphrase (minimum 8 characters)</span>
              <input type="password" autoComplete="new-password" value={portablePassphrase} onChange={(event) => setPortablePassphrase(event.target.value)} className="w-full rounded-lg bg-[#130C08] border border-white/[0.14] p-3 text-sm text-white" />
            </label>
            {portableDialog === 'export' ? (
              <label className="block space-y-1.5 text-xs text-[#E4E4E7]">
                <span>Confirm passphrase</span>
                <input type="password" autoComplete="new-password" value={portablePassphraseConfirm} onChange={(event) => setPortablePassphraseConfirm(event.target.value)} className="w-full rounded-lg bg-[#130C08] border border-white/[0.14] p-3 text-sm text-white" />
              </label>
            ) : (
              <div className="rounded-lg border border-[#F59E0B]/40 bg-[#2A1B0F] p-3 space-y-2 text-xs text-[#FDE7C2]">
                <p>Restore replaces current local projects, chapters, parts, scenes, shots, checkpoints, revisions, workspace preferences, and animation references. A pre-restore checkpoint is created first. Existing local API keys are not imported or overwritten.</p>
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={portableRestoreConfirmed} onChange={(event) => setPortableRestoreConfirmed(event.target.checked)} className="mt-0.5" />
                  <span>I understand that local project data will be replaced.</span>
                </label>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={closePortableDialog} disabled={backupBusy} className="min-h-[44px] px-4 rounded-lg border border-white/[0.12] text-xs text-[#D4D4D8]">Cancel</button>
              <button type="button" onClick={() => void (portableDialog === 'export' ? handleExportPortableBackup() : handleImportPortableBackup())} disabled={backupBusy || (portableDialog === 'import' && (!portableImportFile || !portableRestoreConfirmed))} className="min-h-[44px] px-4 rounded-lg bg-[#C9A24D] text-xs font-semibold text-[#130C08] disabled:opacity-50">{backupBusy ? 'Working...' : portableDialog === 'export' ? 'Encrypt and export' : 'Decrypt and restore'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Flat Editorial Settings Header & 3-Section Jump Bar */}
      <div className="space-y-3">
        <header className="border-b border-white/[0.08] pb-3.5">
          <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                <span
                  data-testid="foundation-health-status"
                  className={`font-mono font-semibold ${getFoundationHealthClass(
                    metrics.healthState
                  )}`}
                >
                  {HEALTH_STATE_MYANMAR[metrics.healthState]}
                </span>
                <span className="text-white/30" aria-hidden="true">·</span>
                <span className="font-mono text-[#8E8E98]">
                  {foundationStatus?.cloudAiStatus === 'INACTIVE_LOCAL_ONLY'
                    ? 'စက်တွင်းသီးသန့် အင်ဂျင်'
                    : 'အင်ဂျင်စစ်ဆေးနေသည်'}
                </span>
              </div>
              <h1 className="font-serif text-xl sm:text-[23px] font-semibold text-[#F6F1E7] leading-snug break-words">
                {project.project.title || 'ခေါင်းစဉ်မဲ့ ပရောဂျက်'}
              </h1>
            </div>

            <label className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-white/[0.12] bg-[#130C08] px-3 text-xs text-[#E4E4E7]">
              <input
                type="checkbox"
                aria-label="Developer Mode"
                data-testid="developer-mode-toggle"
                checked={developerMode}
                onChange={(event) => onDeveloperModeChange?.(event.target.checked)}
                className="h-4 w-4 accent-[#C9A24D]"
              />
              <span>Developer Mode</span>
            </label>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                aria-label="အရင်းအမြစ် အချက်အလက်များ ပြန်လည်စစ်ဆေးမည်"
                onClick={() => void loadFoundationStatus()}
                className="min-h-[38px] px-3 rounded-lg bg-[#1D130D] hover:bg-[#2E1E15] border border-white/[0.1] inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#E4E4E7] transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
                <span>အခြေအနေ ပြန်စစ်မည်</span>
              </button>
            </div>
          </div>
        </header>

        <section data-testid="app-update-version-card" className="rounded-xl border border-emerald-400/25 bg-[#102019]/70 px-4 py-3.5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Smartphone className="w-4 h-4 mt-0.5 text-emerald-300 shrink-0" />
              <div className="min-w-0">
                <h2 className="text-sm font-semibold text-emerald-50">App Update &amp; Version</h2>
                <p className="mt-1 text-xs text-emerald-100/65">
                  {installedAndroidVersion
                    ? `Version ${installedAndroidVersion.versionName} · Build #${installedAndroidVersion.versionCode}`
                    : appUpdate
                      ? `Version ${appUpdate.currentVersionName} · Build #${appUpdate.currentVersionCode}`
                      : 'Installed App Version ကို Android App တွင်သာ ဖတ်ရှုနိုင်ပါသည်။'}
                </p>
                {appUpdate?.available && <p className="mt-1 text-xs text-emerald-200/80">New version: {appUpdate.latestVersionName} · Build #{appUpdate.latestBuildRun}</p>}
              </div>
            </div>
            <button type="button" data-testid="manual-update-check-btn" onClick={onCheckForUpdate}
              disabled={isCheckingForUpdate || isDownloadingUpdate || isInstallingUpdate}
              className="min-h-[38px] px-3 rounded-lg border border-emerald-300/25 text-xs font-medium text-emerald-100 hover:bg-emerald-300/10 disabled:opacity-50 inline-flex items-center gap-1.5">
              <RefreshCw className={`w-3.5 h-3.5 ${isCheckingForUpdate ? 'animate-spin' : ''}`} />
              {isCheckingForUpdate ? 'စစ်ဆေးနေသည်…' : 'Check for Updates'}
            </button>
          </div>
          {updateCheckStatus && <p role="status" className="text-xs text-emerald-100/80">{updateCheckStatus}</p>}
          {appUpdate?.available && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-emerald-300/15 pt-3">
              <p className="text-xs text-emerald-100/75">{appUpdate.latestCommitSha.slice(0, 7)} · {(appUpdate.sizeBytes / (1024 * 1024)).toFixed(1)} MB</p>
              {isUpdateReadyToInstall ? (
                <button type="button" onClick={onInstallUpdate} disabled={isInstallingUpdate} className="min-h-10 px-3.5 rounded-lg bg-emerald-400 text-xs font-semibold text-[#07130D] disabled:opacity-50">Install Now</button>
              ) : isDownloadingUpdate ? (
                <button type="button" onClick={onCancelUpdateDownload} className="min-h-10 px-3.5 rounded-lg border border-rose-300/30 text-xs font-semibold text-rose-100 inline-flex items-center gap-1.5"><X className="w-3.5 h-3.5" /> Cancel</button>
              ) : (
                <button type="button" onClick={onDownloadUpdate} className="min-h-10 px-3.5 rounded-lg bg-emerald-400 text-xs font-semibold text-[#07130D] inline-flex items-center gap-1.5"><Download className="w-4 h-4" /> Download</button>
              )}
            </div>
          )}
          {(isDownloadingUpdate || isInstallingUpdate) && (
            <div className="space-y-1"><div className="h-1.5 overflow-hidden rounded-full bg-black/30"><div className="h-full rounded-full bg-emerald-300 transition-all" style={{ width: `${updateProgress ?? 0}%` }} /></div>
              <p className="text-right text-[11px] text-emerald-100/70">{isInstallingUpdate ? 'Install စတင်နေသည်…' : updateProgress === null ? 'Downloading…' : `Downloading ${updateProgress}%`}</p></div>
          )}
          {updateError && <p role="alert" className="text-xs text-rose-300">{updateError}</p>}
          <p className="text-[11px] text-emerald-100/50">Background check သည် ၂၄ နာရီ Cache ကို အသုံးပြုသည်။ ဤနေရာမှ Manual Check သည် Cache ကို ကျော်လွှားစစ်ဆေးသည်။</p>
        </section>

        {/* Strict 3-Section Single-Line Segmented Navigation */}
        <nav
          aria-label="ဆက်တင် အပိုင်းများ"
          data-testid="settings-section-nav"
          className="rounded-xl bg-[#19100B] border border-white/[0.08] p-1"
        >
          <div className="grid grid-cols-3 gap-1">
            {SETTINGS_SECTION_TABS.map((tab) => {
              const isActive = activeSectionTab === tab.id;
              const mmTab = SETTINGS_TAB_MYANMAR[tab.id];
              const TabIcon =
                tab.id === 'local_processing'
                  ? Cpu
                  : tab.id === 'continuity_memory'
                  ? ShieldCheck
                  : Layers;
              return (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`settings-tab-${tab.id}`}
                  aria-current={isActive ? 'location' : undefined}
                  onClick={() => jumpToSection(tab.id)}
                  className={`min-h-[48px] px-2.5 sm:px-3 py-1.5 rounded-lg border text-center transition-colors flex items-center justify-center gap-1.5 min-w-0 ${
                    isActive
                      ? 'bg-[#19150C] border-[#C9A24D]/55 text-[#F6E3A6] font-semibold'
                      : 'bg-transparent border-transparent hover:bg-white/[0.03] text-[#A1A1AA] hover:text-[#F4F4F5]'
                  }`}
                >
                  <TabIcon
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isActive ? 'text-[#E6C775]' : 'text-[#8E8B83]'
                    }`}
                    strokeWidth={1.75}
                  />
                  <span className="text-[11.5px] sm:hidden whitespace-normal leading-tight">
                    {mmTab.shortLabel}
                  </span>
                  <span className="hidden sm:inline text-xs truncate">
                    {mmTab.title}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Feedback Notices */}
      {(statusMsg || errorBanner) && (
        <div
          role={errorBanner ? 'alert' : 'status'}
          className={`rounded-xl px-4 py-3 border text-xs flex items-center justify-between gap-3 ${
            errorBanner
              ? 'bg-[#1A1012] border-[#EF4444]/40 text-[#FCA5A5]'
              : 'bg-[#21150E] border-[#C9A24D]/45 text-[#E6C775]'
          }`}
        >
          <span className="min-w-0 break-words">{errorBanner || statusMsg}</span>
          <button
            type="button"
            onClick={() => {
              setStatusMsg(null);
              setErrorBanner(null);
            }}
            className="min-h-[44px] px-2.5 text-[#A1A1AA] hover:text-[#F4F4F5] shrink-0"
          >
            ပိတ်မည်
          </button>
        </div>
      )}

      {/* =====================================================================
          SECTION 5 — LOCAL PROCESSING FOUNDATION
          ===================================================================== */}
      <section
        ref={localProcessingRef}
        data-testid="section-local-processing-foundation"
        className={
          activeSectionTab === 'local_processing'
            ? 'scroll-mt-20 rounded-xl bg-[#1D130D] border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06]'
            : 'hidden'
        }
      >
        <div className="px-4 py-3 sm:px-5 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0 space-y-0.5">
            <h2 className="font-serif text-base sm:text-[17px] font-semibold text-[#F6F1E7] tracking-tight inline-flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
              <span>စက်တွင်း လုပ်ဆောင်မှု အခြေခံ</span>
            </h2>
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              ပစ်မှတ် ဟာ့ဒ်ဝဲပရိုဖိုင်၊ လက်ရှိစက်တွင်းစနစ် အချက်အလက်၊ အမြန်နှုန်းထိန်းချုပ်မှုနှင့် ယာယီ Cache စီမံခန့်ခွဲမှု။
            </p>
          </div>
          <span className="text-[11px] font-mono text-[#8E8E98] tabular-nums">
            {runtimeTelemetry
              ? `စစ်ဆေးချိန်: ${formatTimestamp(runtimeTelemetry.sampledAt)}`
              : 'စစ်ဆေးမှု စောင့်ဆိုင်းနေသည်'}
          </span>
        </div>

        {/* Group A: Target Hardware Profile & Live Local System Status */}
        <div className="px-4 py-4 sm:px-5 space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs bg-[#160E0A] border border-white/[0.07] rounded-lg p-3.5">
            <div className="min-w-0">
              <p className="text-[11px] text-[#8E8E98]">ပစ်မှတ် OS</p>
              <p className="font-medium text-[#F4F4F5] mt-0.5 break-words">
                {targetHardware?.osTarget ?? 'Android 16'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-[#8E8E98]">ပရိုဆက်ဆာ ပရိုဖိုင်</p>
              <p className="font-medium text-[#F4F4F5] mt-0.5 break-words">
                {targetHardware?.socModel ?? 'Snapdragon 8 Elite Gen 5'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-[#8E8E98]">မှတ်ဉာဏ် ပရိုဖိုင်</p>
              <p className="font-medium text-[#F4F4F5] mt-0.5 tabular-nums">
                12GB RAM ပရိုဖိုင်
              </p>
              <p className="text-[11px] text-[#71717A] mt-0.5 tabular-nums">
                {clientProbe.deviceMemoryGb !== null
                  ? `ဘရောက်ဇာခန့်မှန်း: ${clientProbe.deviceMemoryGb} GB`
                  : `${targetHardware?.totalSystemRamMb ?? 12288} MB ပရိုဖိုင်`}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] text-[#8E8E98]">သိုလှောင်မှု နေရာလွတ်</p>
              <p className="font-medium text-[#F4F4F5] mt-0.5 tabular-nums">
                {targetHardware?.totalInternalStorageGb ?? 264}GB ပရိုဖိုင်
              </p>
              <p className="text-[11px] text-[#71717A] mt-0.5 tabular-nums">
                {clientProbe.storageFreeMb !== null
                  ? `နေရာလွတ်: ${formatMbOrGb(clientProbe.storageFreeMb)}`
                  : runtimeTelemetry
                  ? `နေရာလွတ်: ${formatMbOrGb(runtimeTelemetry.freeStorageMb)}`
                  : 'သိုလှောင်မှု စစ်ဆေးနေသည်...'}
              </p>
            </div>
          </div>

          {/* Live Resource Bars */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="bg-[#160E0A] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A1A1AA]">စနစ် RAM အသုံးပြုမှု</span>
                <span className="font-mono font-semibold text-[#F4F4F5] tabular-nums">
                  {metrics.ramUsedMb !== null && metrics.ramTotalMb
                    ? `${formatMbOrGb(metrics.ramUsedMb)} / ${formatMbOrGb(metrics.ramTotalMb)}`
                    : 'စစ်ဆေးနေသည်'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-[#C9A24D] transition-all duration-200"
                  style={{ width: `${metrics.ramPercent}%` }}
                />
              </div>
              <p className="text-[11px] text-[#8E8E98] tabular-nums">
                {runtimeTelemetry
                  ? `${metrics.ramPercent}% အသုံးပြုထား · ${formatMbOrGb(
                      runtimeTelemetry.freeSystemRamMb
                    )} လွတ်`
                  : 'အချက်အလက် မရရှိသေးပါ'}
              </p>
            </div>

            <div className="bg-[#160E0A] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A1A1AA]">Runtime Heap အသုံးပြုမှု</span>
                <span className="font-mono font-semibold text-[#F4F4F5] tabular-nums">
                  {metrics.heapUsedMb !== null && metrics.heapLimitMb
                    ? `${metrics.heapUsedMb} / ${metrics.heapLimitMb} MB`
                    : 'စစ်ဆေးနေသည်'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    metrics.heapPercent >= 78 ? 'bg-[#F59E0B]' : 'bg-[#4ADE80]'
                  }`}
                  style={{ width: `${metrics.heapPercent}%` }}
                />
              </div>
              <p className="text-[11px] text-[#8E8E98] tabular-nums">
                {clientProbe.jsHeapUsedMb !== null
                  ? `JS Heap: ${clientProbe.jsHeapUsedMb} MB`
                  : `ဝန်အား: ${Math.round((executionProfile?.memoryPressureRatio ?? 0) * 100)}%`}
              </p>
            </div>

            <div className="bg-[#160E0A] border border-white/[0.07] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#A1A1AA] whitespace-nowrap">ယာယီ Cache</span>
                <span className="font-mono font-semibold text-[#F4F4F5] tabular-nums whitespace-nowrap">
                  {cacheStats
                    ? `${formatBytesCompact(metrics.cacheUsedBytes)} / ${Math.round(
                        metrics.cacheMaxBytes / (1024 * 1024)
                      )} MB`
                    : 'စစ်ဆေးနေသည်'}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-[#E6C775] transition-all duration-200"
                  style={{ width: `${metrics.cachePercent}%` }}
                />
              </div>
              <p className="text-[11px] text-[#8E8E98] tabular-nums">
                အရေအတွက် {cacheStats?.entriesCount ?? 0} · Hits {cacheStats?.hits ?? 0} · ဖယ်ရှားမှု{' '}
                {cacheStats?.evictions ?? 0}
              </p>
            </div>
          </div>
        </div>

        {/* Group B: Local Processing Configuration & Preferences */}
        <div className="px-4 py-4 sm:px-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sliders className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#E4E4E7]">
                လုပ်ဆောင်မှုနှင့် အရင်းအမြစ် ထိန်းချုပ်ချက်များ
              </h3>
            </div>
            <span className="text-[11px] font-mono text-[#E6C775] capitalize tabular-nums">
              လက်ရှိအခြေအနေ: {executionProfile?.throttleLevel ?? 'normal'} · ပြိုင်တူလုပ်ဆောင်မှု{' '}
              {executionProfile?.concurrencyLimit ?? controlsDraft.workerConcurrency}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label
                htmlFor="worker-concurrency-select"
                className="block text-[11px] text-[#A1A1AA] mb-1.5"
              >
                ပြိုင်တူလုပ်ဆောင်မည့် Worker အရေအတွက် (၁–၄)
              </label>
              <StudioSelect
                id="worker-concurrency-select"
                selectSize="sm"
                value={controlsDraft.workerConcurrency}
                onChange={(e) =>
                  handleUpdateControlsField('workerConcurrency', Number(e.target.value))
                }
                className="!min-h-[44px] !text-xs"
              >
                <option value={1}>Worker ၁ ခု (အပူချိန်အနည်းဆုံး)</option>
                <option value={2}>Worker ၂ ခု (မျှတသော မူလပုံစံ)</option>
                <option value={3}>Worker ၃ ခု (မြန်နှုန်းမြင့်)</option>
                <option value={4}>Worker ၄ ခု (အမြင့်ဆုံး စွမ်းအား)</option>
              </StudioSelect>
            </div>

            <div>
              <label
                htmlFor="throttle-mode-select"
                className="block text-[11px] text-[#A1A1AA] mb-1.5"
              >
                အရင်းအမြစ် ထိန်းညှိမှု မူဝါဒ
              </label>
              <StudioSelect
                id="throttle-mode-select"
                selectSize="sm"
                value={controlsDraft.throttleMode}
                onChange={(e) =>
                  handleUpdateControlsField(
                    'throttleMode',
                    e.target.value as ThrottleControlMode
                  )
                }
                className="!min-h-[44px] !text-xs"
              >
                <option value="auto">Auto (အပူချိန်နှင့် Heap အလိုက် အလိုအလျောက်ချိန်ညှိ)</option>
                <option value="normal">Normal (အပြည့်အဝ လုပ်ဆောင်မည်)</option>
                <option value="moderate">Moderate (အလယ်အလတ် ချိန်ညှိ)</option>
                <option value="constrained">Constrained (Worker တစ်ခုတည်းဖြင့်)</option>
                <option value="critical">Critical (အရေးပေါ် လျှော့ချထိန်းချုပ်)</option>
              </StudioSelect>
            </div>
          </div>

          <StudioCollapsible
            title="အဆင့်မြင့် မှတ်ဉာဏ်နှင့် ပြိုင်တူလုပ်ဆောင်မှု ချိန်ညှိချက်"
            summaryText={`Heap ${controlsDraft.softHeapBudgetMb}/${controlsDraft.hardHeapBudgetMb} MB · Cache ${controlsDraft.cacheLimitMb} MB`}
            defaultOpen={false}
            toggleTestId="toggle-advanced-resource-tuning-btn"
          >
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <label
                    htmlFor="bg-concurrency-input"
                    className="block text-[11px] text-[#A1A1AA] mb-1.5"
                  >
                    နောက်ခံလုပ်ဆောင်မှု ကန့်သတ်ချက် (၁–{controlsDraft.workerConcurrency})
                  </label>
                  <input
                    id="bg-concurrency-input"
                    type="number"
                    min={1}
                    max={4}
                    value={controlsDraft.backgroundConcurrencyCap}
                    onChange={(e) =>
                      handleUpdateControlsField(
                        'backgroundConcurrencyCap',
                        Number(e.target.value)
                      )
                    }
                    className="w-full min-h-[44px] rounded-lg bg-[#1C120D] border border-white/[0.12] focus:border-[#C9A24D] focus:outline-none px-3 text-xs text-[#F4F4F5] font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="soft-heap-input"
                    className="block text-[11px] text-[#A1A1AA] mb-1.5"
                  >
                    Soft Heap ပမာဏ (MB · 256–2048)
                  </label>
                  <input
                    id="soft-heap-input"
                    type="number"
                    min={256}
                    max={2048}
                    step={64}
                    value={controlsDraft.softHeapBudgetMb}
                    onChange={(e) =>
                      handleUpdateControlsField('softHeapBudgetMb', Number(e.target.value))
                    }
                    className="w-full min-h-[44px] rounded-lg bg-[#1C120D] border border-white/[0.12] focus:border-[#C9A24D] focus:outline-none px-3 text-xs text-[#F4F4F5] font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="hard-heap-input"
                    className="block text-[11px] text-[#A1A1AA] mb-1.5"
                  >
                    Hard Heap ပမာဏ (MB · 384–3072)
                  </label>
                  <input
                    id="hard-heap-input"
                    type="number"
                    min={384}
                    max={3072}
                    step={64}
                    value={controlsDraft.hardHeapBudgetMb}
                    onChange={(e) =>
                      handleUpdateControlsField('hardHeapBudgetMb', Number(e.target.value))
                    }
                    className="w-full min-h-[44px] rounded-lg bg-[#1C120D] border border-white/[0.12] focus:border-[#C9A24D] focus:outline-none px-3 text-xs text-[#F4F4F5] font-mono tabular-nums"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cache-limit-input"
                    className="block text-[11px] text-[#A1A1AA] mb-1.5"
                  >
                    ယာယီ Cache ကန့်သတ်ချက် (MB · 16–512)
                  </label>
                  <input
                    id="cache-limit-input"
                    type="number"
                    min={16}
                    max={512}
                    step={16}
                    value={controlsDraft.cacheLimitMb}
                    onChange={(e) =>
                      handleUpdateControlsField('cacheLimitMb', Number(e.target.value))
                    }
                    className="w-full min-h-[44px] rounded-lg bg-[#1C120D] border border-white/[0.12] focus:border-[#C9A24D] focus:outline-none px-3 text-xs text-[#F4F4F5] font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-6 text-xs text-[#E4E4E7]">
                <label className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={controlsDraft.allowBackgroundTasks}
                    onChange={(e) =>
                      handleUpdateControlsField('allowBackgroundTasks', e.target.checked)
                    }
                    className="w-4 h-4 accent-[#C9A24D]"
                  />
                  <span>နောက်ခံလုပ်ဆောင်မှုများ ခွင့်ပြုမည်</span>
                </label>

                <label className="inline-flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={controlsDraft.pauseBackgroundOnLowBattery}
                    onChange={(e) =>
                      handleUpdateControlsField('pauseBackgroundOnLowBattery', e.target.checked)
                    }
                    className="w-4 h-4 accent-[#C9A24D]"
                  />
                  <span>ဘက်ထရီအားနည်းချိန် (&le;25%) တွင် နောက်ခံလုပ်ဆောင်မှု ရပ်နားမည်</span>
                </label>
              </div>
            </div>
          </StudioCollapsible>

          {controlsErrors.length > 0 && (
            <div
              data-testid="controls-validation-error"
              className="p-3 rounded-lg bg-[#1A1012] border border-[#EF4444]/40 text-xs text-[#FCA5A5] space-y-1"
            >
              {controlsErrors.map((err) => (
                <p key={err}>• {err}</p>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              data-testid="apply-resource-controls-btn"
              onClick={() => void handleApplyControls()}
              disabled={controlsSaving || controlsErrors.length > 0}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{controlsSaving ? 'သိမ်းဆည်းနေသည်...' : 'ဆက်တင်များ အသုံးချမည်'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetDefaultControls}
              className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E4E4E7] border border-white/[0.1] rounded-lg whitespace-nowrap"
            >
              မူလဘေးကင်းဆက်တင် ပြန်ထားမည်
            </button>
          </div>
        </div>

        {/* Group C: Bounded Transient Cache & Expandable Runtime Details */}
        <div className="px-4 py-4 sm:px-5 space-y-3.5 bg-[#160E0A]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-semibold text-[#F4F4F5]">
                ကန့်သတ်ထားသော ယာယီ Cache (LRU · {formatBytesCompact(metrics.cacheUsedBytes)} အသုံးပြုထား)
              </p>
              <p className="text-[11px] text-[#8E8E98] leading-relaxed">
                ယာယီစစ်ဆေးချက်နှင့် Prompt အကြိုမြင်ကွင်းများကိုသာ သိမ်းဆည်းပါသည်။ အတည်ပြုပြီးသား ဝတ္ထုအခန်းများ၊ Snapshot များနှင့် Backup များကို ဖယ်ရှားမည်မဟုတ်ပါ။
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                data-testid="prune-cache-btn"
                onClick={() => void handleCacheAction('prune')}
                disabled={cacheBusy}
                className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E4E4E7] border border-white/[0.1] rounded-lg disabled:opacity-50 whitespace-nowrap"
              >
                သက်တမ်းကုန် Cache ရှင်းမည်
              </button>
              <button
                type="button"
                data-testid="clear-cache-btn"
                onClick={() => void handleCacheAction('clear')}
                disabled={cacheBusy}
                className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#24161A] text-[#FCA5A5] border border-[#EF4444]/35 rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Cache အားလုံး ရှင်းမည်</span>
              </button>
            </div>
          </div>

          <div className="pt-1">
            <button
              type="button"
              data-testid="toggle-advanced-foundation-btn"
              onClick={() => setShowAdvancedFoundation((v) => !v)}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-lg bg-[#130C08] hover:bg-[#291A12] border border-white/[0.08] flex items-center justify-between text-xs font-medium text-[#E4E4E7]"
            >
              <span>အဆင့်မြင့် Runtime နှင့် သိုလှောင်မှု အသေးစိတ်</span>
              {showAdvancedFoundation ? (
                <ChevronUp className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              ) : (
                <ChevronDown className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
              )}
            </button>

            {showAdvancedFoundation && (
              <div className="mt-2.5 p-3.5 rounded-lg bg-[#130C08] border border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <p className="text-[11px] text-[#8E8E98]">Runtime ပတ်ဝန်းကျင်</p>
                  <p className="font-mono text-[#F4F4F5] mt-0.5 tabular-nums">
                    {runtimeTelemetry?.runtime ?? 'node'} · CPU Core {runtimeTelemetry?.cpuCores ?? 8} ခု
                    · Yield {executionProfile?.yieldIntervalMs ?? 0}ms
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#8E8E98]">စက်တွင်း ပရောဂျက် ဒေတာဘေ့စ်</p>
                  <p className="font-mono text-[#F4F4F5] mt-0.5 tabular-nums">
                    {storageStats
                      ? `ပရောဂျက် ${storageStats.projects_count} ခု (${formatBytesCompact(
                          storageStats.db_bytes
                        )})`
                      : 'သိုလှောင်မှု အချက်အလက် ဖတ်နေသည်...'}
                  </p>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-[11px] text-[#8E8E98]">Throttle မူဝါဒ သုံးသပ်ချက်</p>
                  <p className="text-[#E4E4E7] mt-0.5 leading-relaxed">
                    {(executionProfile?.reasons ?? ['စစ်ဆေးချက် စောင့်ဆိုင်းနေသည်']).join(' · ')}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 7 — LOCAL CONTINUITY & 6-LAYER STORY MEMORY AUDIT
          ===================================================================== */}
      <section
        ref={continuityMemoryRef}
        data-testid="section-continuity-memory-audit"
        className={
          activeSectionTab === 'continuity_memory'
            ? 'scroll-mt-20 rounded-xl bg-[#1D130D] border border-white/[0.08] overflow-hidden divide-y divide-white/[0.06]'
            : 'hidden'
        }
      >
        <div className="px-4 py-3 sm:px-5 space-y-0.5">
          <h2 className="font-serif text-base sm:text-[17px] font-semibold text-[#F6F1E7] tracking-tight inline-flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
            <span>စက်တွင်း ဇာတ်လမ်းဆက်စပ်မှုနှင့် မှတ်ဉာဏ် ၆ လွှာ စစ်ဆေးချက်</span>
          </h2>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">
            <span className="text-[#E6C775] font-medium">{project.project.title}</span> အတွက် ဘေးကင်းရေး နောက်ကြောင်းပြန်မှတ်တမ်းများ၊ ဇာတ်လမ်းဆက်စပ်မှု စစ်ဆေးခြင်းနှင့် မှတ်ဉာဏ် ၆ လွှာ အတည်ပြုခြင်း။
          </p>
        </div>

        {/* Group A: Safe Rollback Point & Backup Checkpoints (Prominent & Easy to Locate) */}
        <div className="px-4 py-4 sm:px-5 space-y-3.5 bg-[#160E0A]">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <h3 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                <span>ဘေးကင်းရေး နောက်ကြောင်းပြန်မှတ်တမ်း (Safe Rollback Point)</span>
              </h3>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                အကြီးစား ပြင်ဆင်မှုများကို အချိန်မရွေး နောက်ကြောင်းပြန်နိုင်ရန် ဝတ္ထု၊ ဇာတ်ဝင်ခန်း၊ Shot များနှင့် ဇာတ်လမ်းမှတ်ဉာဏ်အပြည့်အစုံကို စက်ထဲတွင် သိမ်းဆည်းပေးပါသည်။
              </p>
            </div>
            <button
              type="button"
              data-testid="create-rollback-point-btn"
              onClick={() => void handleCreateRollbackPoint()}
              disabled={backupBusy || isBusy}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <HardDrive className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{backupBusy ? 'သိမ်းဆည်းနေသည်...' : 'Rollback Point အသစ်သိမ်းမည်'}</span>
            </button>
            <div className="flex flex-wrap gap-2">
              <button type="button" data-testid="export-chicken-backup-btn" onClick={() => setPortableDialog('export')} disabled={backupBusy || !useNativeLocal} className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/40 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50">
                <Download className="w-3.5 h-3.5" /> Export .chicken
              </button>
              <button type="button" data-testid="import-chicken-backup-btn" onClick={() => portableImportInputRef.current?.click()} disabled={backupBusy || !useNativeLocal} className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/40 rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50">
                <RefreshCw className="w-3.5 h-3.5" /> Import .chicken
              </button>
              <input ref={portableImportInputRef} type="file" accept=".chicken,application/json" className="hidden" data-testid="chicken-backup-file-input" onChange={(event) => {
                const file = event.target.files?.[0] ?? null;
                if (file) { setPortableImportFile(file); setPortableDialog('import'); setPortableRestoreConfirmed(false); }
                event.currentTarget.value = '';
              }} />
            </div>
          </div>

          {latestBackup ? (
            <div className="rounded-lg bg-[#130C08] border border-white/[0.08] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-3 gap-y-1">
                  <span className="font-semibold text-[#F4F4F5]">နောက်ဆုံး Safe Rollback Point</span>
                  <span className="inline-flex items-center gap-1 font-mono text-[#4ADE80]">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />
                    <span>အတည်ပြုပြီး Snapshot</span>
                  </span>
                </div>
                <p className="font-mono text-[11px] text-[#E6C775] truncate">
                  {latestBackup.backup_id}
                </p>
                <p className="text-[11px] text-[#8E8E98] tabular-nums">
                  {formatTimestamp(latestBackup.created_at)} · ပရောဂျက် {latestBackup.projects_count}{' '}
                  ခု · {formatBytesCompact(latestBackup.size_bytes)}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  data-testid="restore-latest-rollback-btn"
                  onClick={() => setPendingRestoreBackup(latestBackup)}
                  disabled={backupBusy}
                  className="min-h-[44px] px-3.5 py-2 text-xs font-semibold bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-[#C9A24D]/45 rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
                  <span>ပြန်လည်ရယူမည်</span>
                </button>
                {backups.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setShowBackupHistory((v) => !v)}
                    className="min-h-[44px] px-3 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#A1A1AA] hover:text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <History className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{showBackupHistory ? 'မှတ်တမ်းပိတ်မည်' : `Checkpoint များ (${backups.length})`}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="rounded-lg bg-[#130C08] border border-white/[0.07] px-3.5 py-3 text-xs text-[#A1A1AA]">
              စက်တွင်း Rollback Checkpoint မသိမ်းဆည်းရသေးပါ။ အကြီးစား ပြင်ဆင်မှုများမပြုလုပ်မီ Safe Rollback Point တစ်ခု ဖန်တီးထားနိုင်ပါသည်။
            </div>
          )}

          {showBackupHistory && backups.length > 1 && (
            <ul className="rounded-lg bg-[#130C08] border border-white/[0.08] divide-y divide-white/[0.06] text-xs">
              {backups.slice(1).map((bkp) => (
                <li
                  key={bkp.backup_id}
                  className="p-3 flex items-center justify-between gap-2.5"
                >
                  <div className="min-w-0">
                    <p className="font-mono text-[#E4E4E7] truncate">{bkp.backup_id}</p>
                    <p className="text-[11px] text-[#8E8E98] tabular-nums mt-0.5">
                      {formatTimestamp(bkp.created_at)} · ပရောဂျက် {bkp.projects_count} ခု ·{' '}
                      {formatBytesCompact(bkp.size_bytes)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPendingRestoreBackup(bkp)}
                    disabled={backupBusy}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-white/[0.1] rounded-lg shrink-0 whitespace-nowrap"
                  >
                    ပြန်လည်ရယူမည်
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Group B: Local Continuity Validation */}
        <div className="px-4 py-4 sm:px-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-2.5 gap-y-1">
                <h3 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
                  <Activity className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                  <span>စက်တွင်း ဇာတ်လမ်းဆက်စပ်မှု စစ်ဆေးခြင်း</span>
                </h3>
                <span
                  data-testid="continuity-audit-status-label"
                  className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${
                    auditRunning
                      ? 'text-[#E6C775]'
                      : getFourStatePresentation(continuityStatus.state).textClass
                  }`}
                >
                  <ContinuityStateIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{auditRunning ? 'စစ်ဆေးနေသည်...' : AUDIT_LABEL_MYANMAR[continuityStatus.label]}</span>
                </span>
              </div>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                အတည်ပြုပြီးသား လက်ရာများကို မပြောင်းလဲဘဲ ဇာတ်ကောင်ဆက်စပ်မှု၊ အချိန်အစဉ်အလာ၊ ပစ္စည်းများနှင့် Shot အကူးအပြောင်းများကို စစ်ဆေးပေးပါသည်။
              </p>
            </div>

            <button
              type="button"
              data-testid="run-continuity-audit-btn"
              onClick={() => void handleRunContinuityAudit()}
              disabled={auditRunning || isBusy}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/45 rounded-lg inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />
              <span>{auditRunning ? 'စစ်ဆေးနေသည်...' : 'ဆက်စပ်မှု စစ်ဆေးမည်'}</span>
            </button>
          </div>

          {auditRunning && (
            <div className="space-y-1.5" role="status" aria-live="polite">
              <div className="h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
                <div className="h-full w-2/3 bg-[#C9A24D] transition-all duration-300" />
              </div>
              <p className="text-[11px] text-[#E6C775]">
                ဇာတ်ကောင်အခြေအနေ၊ ကမ္ဘာ့စည်းမျဉ်း၊ ဇာတ်ဝင်ခန်းနေရာများနှင့် Shot အကူးအပြောင်းများကို စစ်ဆေးနေပါသည်...
              </p>
            </div>
          )}

          {!auditReport && !auditRunning && (
            <p className="text-xs text-[#8E8E98]">
              အခြေအနေ: စစ်ဆေးရန်ကျန် — လက်ရှိပရောဂျက်တစ်ခုလုံး၏ ဆက်စပ်မှုကို စစ်ဆေးရန် အထက်ပါခလုတ်ကို နှိပ်ပါ။
            </p>
          )}

          {auditReport && (
            <div className="space-y-3 pt-1 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#160E0A] border border-white/[0.07] rounded-lg px-3.5 py-2.5">
                <div className="flex items-center gap-2 font-semibold">
                  <ContinuityStateIcon
                    className={`w-4 h-4 ${
                      getFourStatePresentation(continuityStatus.state).textClass
                    }`}
                    strokeWidth={1.75}
                  />
                  <span className="text-[#F4F4F5] tabular-nums">
                    ရမှတ် {auditReport.score}/100 · {AUDIT_LABEL_MYANMAR[continuityStatus.label]}
                  </span>
                </div>
                <span className="text-[#8E8E98] font-mono tabular-nums">
                  အရေးကြီး {auditReport.criticalCount} · သတိပေး {auditReport.warningCount} · အချက်အလက်{' '}
                  {auditReport.infoCount}
                </span>
              </div>

              {auditReport.findings.length === 0 ? (
                <p className="text-[#4ADE80]">
                  ပုံမှန် — ဇာတ်ကောင်၊ ကမ္ဘာ့စည်းမျဉ်း၊ အချိန်အစဉ်အလာ၊ ဇာတ်ဝင်ခန်းနှင့် Shot များတွင် ကွဲလွဲချက် မတွေ့ရှိပါ။
                </p>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setExpandedFindings((v) => !v)}
                    className="min-h-[44px] px-2 text-xs font-medium text-[#E6C775] hover:text-[#F4F4F5] inline-flex items-center gap-1.5"
                  >
                    <span>
                      {expandedFindings
                        ? `တွေ့ရှိချက် ${auditReport.findings.length} ခုကို ဝှက်မည်`
                        : `တွေ့ရှိချက် ${auditReport.findings.length} ခုကို ကြည့်မည်`}
                    </span>
                    {expandedFindings ? (
                      <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.75} />
                    )}
                  </button>

                  {expandedFindings && (
                    <ul className="rounded-lg bg-[#160E0A] border border-white/[0.08] divide-y divide-white/[0.06]">
                      {auditReport.findings.map((finding) => (
                        <li
                          key={finding.findingId}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <p className="font-medium text-[#F4F4F5]">
                              <span
                                className={`font-mono mr-2 ${
                                  finding.severity === 'CRITICAL'
                                    ? 'text-[#FCA5A5]'
                                    : finding.severity === 'WARNING'
                                    ? 'text-[#F59E0B]'
                                    : 'text-[#93C5FD]'
                                }`}
                              >
                                [{finding.severity}]
                              </span>
                              <span>{finding.message}</span>
                            </p>
                            <p className="text-[11px] text-[#8E8E98]">
                              ပစ်မှတ်: <span className="font-mono">{finding.targetId}</span> ·{' '}
                              {finding.suggestion}
                            </p>
                          </div>
                          {finding.navigationSection && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigateToFinding(finding.navigationSection!, finding.sceneId)
                              }
                              className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/35 rounded-lg inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                            >
                              <span>စစ်ဆေးကြည့်မည်</span>
                              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Group C: Six-Layer Story Memory Audit */}
        <div className="px-4 py-4 sm:px-5 space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center justify-between sm:justify-start gap-x-2.5 gap-y-1">
                <h3 className="text-sm font-semibold text-[#F4F4F5] flex items-center gap-2">
                  <Database className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                  <span>
                    မှတ်ဉာဏ် ၆ လွှာ စစ်ဆေးချက် (v{project.story_memory.memory_version})
                  </span>
                </h3>
                <span
                  data-testid="memory-audit-status-label"
                  className={`inline-flex items-center gap-1 text-xs font-mono font-semibold ${
                    memoryAuditRunning
                      ? 'text-[#E6C775]'
                      : getFourStatePresentation(memoryOverallStatus.state).textClass
                  }`}
                >
                  <MemoryStateIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{memoryAuditRunning ? 'စစ်ဆေးနေသည်...' : AUDIT_LABEL_MYANMAR[memoryOverallStatus.label]}</span>
                </span>
              </div>
              <p className="text-xs text-[#A1A1AA] leading-relaxed">
                အခန်းဆက်များတစ်လျှောက် အတည်ပြုပြီးသား အချက်အလက်များ မပျောက်ပျက်စေရန် မှတ်ဉာဏ် ၆ လွှာ (Project, Permanent, Dynamic, Narrative, Visual Continuity, Version History) ကို စစ်ဆေးပါသည်။
              </p>
            </div>

            <button
              type="button"
              data-testid="run-memory-audit-btn"
              onClick={() => void handleRunMemoryAudit()}
              disabled={memoryAuditRunning}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/45 rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Database className="w-4 h-4" strokeWidth={1.75} />
              <span>
                {memoryAuditReport ? 'မှတ်ဉာဏ် ၆ လွှာ ပြန်စစ်မည်' : 'မှတ်ဉာဏ် ၆ လွှာ စစ်ဆေးမည်'}
              </span>
            </button>
          </div>

          {/* 4-State Layer Summary Strip */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#8E8E98]">
            <span className="text-[#4ADE80]">ပုံမှန် {layerStateCounts.normal}</span>
            <span className="text-white/20" aria-hidden="true">
              ·
            </span>
            <span className="text-[#F59E0B]">သတိပေး {layerStateCounts.warning}</span>
            <span className="text-white/20" aria-hidden="true">
              ·
            </span>
            <span className="text-[#FCA5A5]">မအောင်မြင် {layerStateCounts.failed}</span>
            <span className="text-white/20" aria-hidden="true">
              ·
            </span>
            <span className="text-[#A1A1AA]">စစ်ဆေးရန်ကျန် {layerStateCounts.pending}</span>
          </div>

          {/* All 6 Story Memory Layers Always Clearly Organized */}
          <div className="rounded-lg bg-[#160E0A] border border-white/[0.08] divide-y divide-white/[0.06] overflow-hidden">
            {sixLayerRows.map((layer) => {
              const isOpen = Boolean(expandedLayers[layer.layerNumber]);
              const stateStyle = getFourStatePresentation(layer.state);
              const LayerStateIcon = stateStyle.icon;

              return (
                <div key={layer.layerKey}>
                  <button
                    type="button"
                    data-testid={`memory-layer-${layer.layerNumber}-toggle`}
                    onClick={() =>
                      setExpandedLayers((prev) => ({
                        ...prev,
                        [layer.layerNumber]: !prev[layer.layerNumber],
                      }))
                    }
                    className="w-full min-h-[52px] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#F4F4F5] truncate">
                        {layer.title}
                      </p>
                      <p className="text-[11px] text-[#8E8E98] truncate mt-0.5">
                        {layer.summary}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0 text-xs">
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold ${stateStyle.textClass}`}
                      >
                        <LayerStateIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>{AUDIT_LABEL_MYANMAR[layer.stateLabel]}</span>
                      </span>
                      {isOpen ? (
                        <ChevronUp className="w-4 h-4 text-[#8E8E98]" strokeWidth={1.75} />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#8E8E98]" strokeWidth={1.75} />
                      )}
                    </div>
                  </button>

                  {isOpen && (
                    <div className="px-3.5 pb-3.5 pt-2.5 bg-[#130C08] border-t border-white/[0.06] text-xs space-y-2">
                      <p className="text-[11px] text-[#A1A1AA]">{layer.purpose}</p>
                      {layer.highlights.length > 0 && (
                        <ul className="space-y-1 text-[#E4E4E7]">
                          {layer.highlights.map((h, idx) => (
                            <li key={idx} className="break-words">
                              • {h}
                            </li>
                          ))}
                        </ul>
                      )}
                      {layer.state === 'pending' ? (
                        <p className="text-[#A1A1AA]">
                          စစ်ဆေးရန်ကျန် — ကွဲလွဲချက် သို့မဟုတ် လိုအပ်ချက်များကို စစ်ဆေးရန် အထက်ပါ မှတ်ဉာဏ် ၆ လွှာ စစ်ဆေးမည် ကို နှိပ်ပါ။
                        </p>
                      ) : layer.issues.length > 0 ? (
                        <ul className="space-y-1 pt-1">
                          {layer.issues.map((iss) => (
                            <li
                              key={iss.code}
                              className={
                                iss.severity === 'CRITICAL'
                                  ? 'text-[#FCA5A5]'
                                  : iss.severity === 'WARNING'
                                  ? 'text-[#F59E0B]'
                                  : 'text-[#93C5FD]'
                              }
                            >
                              [{iss.severity}] {iss.message}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-[#4ADE80]">
                          ပုံမှန် — ဤမှတ်ဉာဏ်အလွှာတွင် ပျောက်ဆုံးနေသော သို့မဟုတ် ကွဲလွဲနေသော အချက်များ မရှိပါ။
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 8 — INTERNAL STAGE WORKSPACES
          ===================================================================== */}
      <section
        ref={stageWorkspacesRef}
        data-testid="section-internal-stage-workspaces"
        className={
          activeSectionTab === 'stage_workspaces'
            ? 'scroll-mt-20 rounded-xl bg-[#1D130D] border border-white/[0.08] overflow-hidden'
            : 'hidden'
        }
      >
        <div className="px-4 py-3 sm:px-5 border-b border-white/[0.06] space-y-0.5">
          <h2 className="font-serif text-base sm:text-[17px] font-semibold text-[#F6F1E7] tracking-tight inline-flex items-center gap-2">
            <Layers className="w-4 h-4 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
            <span>အတွင်းပိုင်း အဆင့်အလိုက် လုပ်ငန်းခွင်များ</span>
          </h2>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">
            ဖန်တီးမှုလုပ်ငန်းစဉ်များကို ပြန်လည်စတင်ရန်မလိုဘဲ အလယ်အဆင့် မှတ်တမ်းများကို ကြည့်ရှုစစ်ဆေးခြင်းနှင့် ခွင့်ပြုချက်အတွင်း ပြင်ဆင်ခြင်းများ ပြုလုပ်နိုင်သည်။
          </p>
        </div>

        <div className="divide-y divide-white/[0.06]">
          {internalWorkspaces.map((ws) => {
            const Icon = WORKSPACE_ICONS[ws.id];
            const isExpanded = expandedWorkspaceId === ws.id;
            const isEditing = editingWorkspaceId === ws.id;
            const allowInlineEdit = canInlineEditWorkspace(ws, project);

            const permissionLabel =
              ws.editPermission === 'read_only'
                ? 'ဖတ်ရှုရန်သာ'
                : ws.editPermission === 'guarded_editable'
                ? 'အတည်ပြုပြီးမှ ပြင်နိုင်'
                : 'ပြင်ဆင်နိုင်သည်';
            const permissionClass =
              ws.editPermission === 'read_only'
                ? 'text-[#A1A1AA]'
                : ws.editPermission === 'guarded_editable'
                ? 'text-[#F59E0B]'
                : 'text-[#4ADE80]';

            return (
              <div key={ws.id} data-testid={`internal-workspace-${ws.id}`}>
                <div className="px-4 py-3 sm:px-5 flex items-center justify-between gap-2.5">
                  <button
                    type="button"
                    data-testid={`expand-workspace-${ws.id}-btn`}
                    onClick={() =>
                      setExpandedWorkspaceId((curr) => (curr === ws.id ? null : ws.id))
                    }
                    className="flex-1 min-w-0 min-h-[48px] flex items-center gap-3 text-left"
                  >
                    <span className="w-9 h-9 rounded-lg bg-[#160E0A] border border-white/[0.08] flex items-center justify-center text-[#C9A24D] shrink-0">
                      <Icon className="w-4 h-4" strokeWidth={1.75} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
                        <span className="text-sm font-semibold text-[#F4F4F5]">{ws.title}</span>
                        <span className={`text-[11px] font-mono font-medium ${permissionClass}`}>
                          {permissionLabel}
                        </span>
                      </div>
                      <p className="text-xs text-[#A1A1AA] truncate">{ws.shortDescription}</p>
                      <p className="text-[11px] font-mono text-[#E6C775] mt-0.5 truncate tabular-nums">
                        {ws.recordCountLabel}
                      </p>
                    </div>
                  </button>

                  <button
                    type="button"
                    data-testid={`open-workspace-${ws.id}-btn`}
                    aria-label={`${ws.title} ကို ဖွင့်ကြည့်မည်`}
                    onClick={() => onOpenWorkspace(ws.id)}
                    className="min-w-[44px] min-h-[44px] px-3 rounded-lg bg-[#291A12] hover:bg-[#362319] border border-[#C9A24D]/35 text-xs font-semibold text-[#E6C775] inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                  >
                    <span className="hidden sm:inline">ဖွင့်ကြည့်မည်</span>
                    <ArrowRight className="w-4 h-4" strokeWidth={1.75} />
                  </button>
                </div>

                {isExpanded && (
                  <div className="px-4 pb-4 pt-3 sm:px-5 bg-[#130C08] border-t border-white/[0.06] space-y-3 text-xs">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <p className="text-[#A1A1AA] leading-relaxed">{ws.editPermissionReason}</p>
                      {allowInlineEdit && !isEditing && (
                        <button
                          type="button"
                          data-testid={`inline-edit-${ws.id}-btn`}
                          onClick={() => startInlineEdit(ws.id)}
                          className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/35 rounded-lg inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>ခွင့်ပြုထားသော အကွက်ကို အမြန်ပြင်မည်</span>
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#160E0A] border border-white/[0.07] rounded-lg p-3">
                      <div>
                        <p className="text-[11px] font-semibold text-[#8E8E98] flex items-center gap-1.5">
                          <Lock className="w-3 h-3 text-[#71717A]" strokeWidth={1.75} />
                          <span>ဖတ်ရှုရန်သာ ကာကွယ်ထားမှု</span>
                        </p>
                        <p className="text-[#E4E4E7] mt-1">{ws.readOnlyFields.join(' · ')}</p>
                      </div>
                      <div>
                        <p className="text-[11px] font-semibold text-[#C9A24D] flex items-center gap-1.5">
                          <Pencil className="w-3 h-3" strokeWidth={1.75} />
                          <span>ပြင်ဆင်နိုင်သော မှတ်တမ်းများ</span>
                        </p>
                        <p className="text-[#E4E4E7] mt-1">{ws.editableFields.join(' · ')}</p>
                      </div>
                    </div>

                    {isEditing && (
                      <div className="p-3.5 rounded-lg bg-[#160E0A] border border-[#C9A24D]/45 space-y-2.5">
                        <label
                          htmlFor={`inline-edit-input-${ws.id}`}
                          className="block text-[11px] font-semibold text-[#E6C775]"
                        >
                          ပြင်ဆင်နေသည် —{' '}
                          {ws.id === 'architect'
                            ? 'ဇာတ်လမ်းကျောရိုး အကျဉ်း (Story Bible Premise)'
                            : ws.id === 'bible'
                            ? 'ဇာတ်လမ်းလေသံ (Story Tone)'
                            : inlineTargetId}
                        </label>
                        <textarea
                          id={`inline-edit-input-${ws.id}`}
                          rows={2}
                          value={inlineDraftValue}
                          onChange={(e) => setInlineDraftValue(e.target.value)}
                          className="w-full rounded-lg bg-[#130C08] border border-white/[0.12] focus:border-[#C9A24D] focus:outline-none p-2.5 text-xs text-[#F4F4F5]"
                        />
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingWorkspaceId(null)}
                            className="min-h-[44px] px-3.5 py-2 text-xs text-[#A1A1AA] hover:text-[#F4F4F5]"
                          >
                            မလုပ်တော့ပါ
                          </button>
                          <button
                            type="button"
                            data-testid={`save-inline-edit-${ws.id}-btn`}
                            onClick={() => void handleSaveInlineWorkspaceEdit(ws.id)}
                            disabled={inlineSaving}
                            className="min-h-[44px] px-4 py-2 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45E] text-[#130C08] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Save className="w-3.5 h-3.5" strokeWidth={1.75} />
                            <span>{inlineSaving ? 'သိမ်းဆည်းနေသည်...' : 'မှတ်တမ်း သိမ်းဆည်းမည်'}</span>
                          </button>
                        </div>
                      </div>
                    )}

                    <div className="rounded-lg bg-[#160E0A] border border-white/[0.07] divide-y divide-white/[0.06]">
                      {ws.previews.length === 0 ? (
                        <p className="p-3 text-[#71717A]">
                          ဤအဆင့်တွင် ဖန်တီးထားသော မှတ်တမ်းများ မရှိသေးပါ။
                        </p>
                      ) : (
                        ws.previews.map((pv) => (
                          <div
                            key={pv.id}
                            className="p-3 flex items-start justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <p className="font-medium text-[#F4F4F5] truncate">{pv.label}</p>
                              <p className="text-[11px] text-[#8E8E98] line-clamp-2 mt-0.5">
                                {pv.detail}
                              </p>
                            </div>
                            <span className="text-[10px] font-mono text-[#71717A] shrink-0">
                              {pv.readOnly ? 'ဖတ်ရှုရန်သာ' : 'ပြင်ဆင်နိုင်'}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
