import type {
  ContinuityAuditReport,
  InternalWorkspaceSummary,
  LocalEngineStatusReport,
  MemoryLayerIssue,
  NovelProject,
  SixLayerMemoryAuditReport,
} from './localFoundation';

export type SettingsSectionId =
  | 'local_processing'
  | 'continuity_memory'
  | 'stage_workspaces';

export interface SettingsSectionTabMeta {
  id: SettingsSectionId;
  sectionCode: string;
  title: string;
  shortLabel: string;
}

export const SETTINGS_SECTION_TABS: readonly SettingsSectionTabMeta[] = [
  {
    id: 'local_processing',
    sectionCode: 'Section 5',
    title: 'Local Processing Foundation',
    shortLabel: 'Processing',
  },
  {
    id: 'continuity_memory',
    sectionCode: 'Section 7',
    title: 'Local Continuity & 6-Layer Story Memory Audit',
    shortLabel: 'Continuity',
  },
  {
    id: 'stage_workspaces',
    sectionCode: 'Section 8',
    title: 'Internal Stage Workspaces',
    shortLabel: 'Workspaces',
  },
] as const;

export type FourStateAuditStatus = 'normal' | 'warning' | 'failed' | 'pending';

export interface AuditStatusDisplay {
  state: FourStateAuditStatus;
  label: 'Normal' | 'Warning' | 'Failed' | 'Pending';
  detailLabel: string;
}

export interface MemoryLayerOverviewRow {
  layerNumber: 1 | 2 | 3 | 4 | 5 | 6;
  layerKey: string;
  title: string;
  shortTitle: string;
  purpose: string;
  state: FourStateAuditStatus;
  stateLabel: 'Normal' | 'Warning' | 'Failed' | 'Pending';
  recordCount: number;
  summary: string;
  highlights: string[];
  issues: MemoryLayerIssue[];
}

export interface FoundationMetricsSnapshot {
  healthState: 'Active' | 'Idle' | 'Warning' | 'Inactive';
  ramUsedMb: number | null;
  ramTotalMb: number | null;
  ramPercent: number;
  heapUsedMb: number | null;
  heapLimitMb: number | null;
  heapPercent: number;
  cacheUsedBytes: number;
  cacheMaxBytes: number;
  cachePercent: number;
}

export function deriveFoundationMetrics(
  status: LocalEngineStatusReport | null
): FoundationMetricsSnapshot {
  if (!status) {
    return {
      healthState: 'Inactive',
      ramUsedMb: null,
      ramTotalMb: null,
      ramPercent: 0,
      heapUsedMb: null,
      heapLimitMb: null,
      heapPercent: 0,
      cacheUsedBytes: 0,
      cacheMaxBytes: 0,
      cachePercent: 0,
    };
  }

  const telemetry = status.resourceHealth.telemetry;
  const target = status.resourceHealth.hardwareTarget;
  const profile = status.resourceHealth.executionProfile;
  const cache = status.cacheStats;

  const ramTotalMb = telemetry.totalSystemRamMb > 0 ? telemetry.totalSystemRamMb : null;
  const ramUsedMb =
    ramTotalMb !== null
      ? Math.max(0, telemetry.totalSystemRamMb - telemetry.freeSystemRamMb)
      : null;
  const ramPercent =
    ramUsedMb !== null && ramTotalMb
      ? Math.min(100, Math.round((ramUsedMb / ramTotalMb) * 100))
      : 0;

  const heapUsedMb = Number.isFinite(telemetry.usedHeapMb) ? telemetry.usedHeapMb : null;
  const heapLimitMb = telemetry.heapLimitMb ?? target.hardHeapBudgetMb ?? null;
  const heapPercent =
    heapUsedMb !== null && heapLimitMb && heapLimitMb > 0
      ? Math.min(100, Math.round((heapUsedMb / heapLimitMb) * 100))
      : 0;

  const cacheUsedBytes = cache.usedBytes ?? 0;
  const cacheMaxBytes = cache.maxBytes ?? 0;
  const cachePercent =
    cacheMaxBytes > 0 ? Math.min(100, Math.round((cacheUsedBytes / cacheMaxBytes) * 100)) : 0;

  let healthState: FoundationMetricsSnapshot['healthState'] = 'Idle';
  if (
    profile.throttleLevel === 'critical' ||
    profile.throttleLevel === 'constrained' ||
    profile.memoryPressureRatio >= 0.78 ||
    telemetry.thermalState !== 'nominal'
  ) {
    healthState = 'Warning';
  } else if (
    status.activeRuns.some((r) => r.status === 'RUNNING') ||
    status.schedulerStats.activeCount > 0 ||
    status.schedulerStats.queuedCount > 0
  ) {
    healthState = 'Active';
  }

  return {
    healthState,
    ramUsedMb,
    ramTotalMb,
    ramPercent,
    heapUsedMb,
    heapLimitMb,
    heapPercent,
    cacheUsedBytes,
    cacheMaxBytes,
    cachePercent,
  };
}

export function deriveContinuityAuditStatus(
  report: ContinuityAuditReport | null
): AuditStatusDisplay {
  if (!report) {
    return {
      state: 'pending',
      label: 'Pending',
      detailLabel: 'Not Audited Yet',
    };
  }
  if (report.criticalCount > 0 || !report.passed) {
    return {
      state: 'failed',
      label: 'Failed',
      detailLabel: `${report.criticalCount} Critical Conflict(s)`,
    };
  }
  if (report.warningCount > 0) {
    return {
      state: 'warning',
      label: 'Warning',
      detailLabel: `${report.warningCount} Warning(s)`,
    };
  }
  return {
    state: 'normal',
    label: 'Normal',
    detailLabel: 'No Continuity Conflicts',
  };
}

export function deriveMemoryOverallStatus(
  report: SixLayerMemoryAuditReport | null
): AuditStatusDisplay {
  if (!report) {
    return {
      state: 'pending',
      label: 'Pending',
      detailLabel: 'Awaiting 6-Layer Inspection',
    };
  }
  if (report.overallStatus === 'failed') {
    return {
      state: 'failed',
      label: 'Failed',
      detailLabel: `${report.criticalCount} Conflict(s)`,
    };
  }
  if (report.overallStatus === 'warning') {
    return {
      state: 'warning',
      label: 'Warning',
      detailLabel: `${report.warningCount} Warning(s)`,
    };
  }
  return {
    state: 'normal',
    label: 'Normal',
    detailLabel: 'All 6 Layers Verified',
  };
}

function mapLayerAuditStatus(
  status: 'pass' | 'warning' | 'failed'
): { state: FourStateAuditStatus; stateLabel: 'Normal' | 'Warning' | 'Failed' } {
  if (status === 'failed') return { state: 'failed', stateLabel: 'Failed' };
  if (status === 'warning') return { state: 'warning', stateLabel: 'Warning' };
  return { state: 'normal', stateLabel: 'Normal' };
}

export function buildSixLayerMemoryOverview(
  project: NovelProject,
  report: SixLayerMemoryAuditReport | null
): MemoryLayerOverviewRow[] {
  const mem = project.story_memory;
  const totalParts = project.chapters.reduce((sum, ch) => sum + ch.parts.length, 0);
  const totalVersions = project.chapters.reduce(
    (sum, ch) => sum + ch.parts.reduce((pSum, part) => pSum + (part.versions?.length ?? 0), 0),
    0
  );

  const staticMeta: Array<{
    layerNumber: 1 | 2 | 3 | 4 | 5 | 6;
    layerKey: string;
    title: string;
    shortTitle: string;
    purpose: string;
    defaultCount: number;
    defaultSummary: string;
    defaultHighlights: string[];
  }> = [
    {
      layerNumber: 1,
      layerKey: 'project_memory',
      title: 'Layer 1 · Project Memory',
      shortTitle: 'Project Memory',
      purpose: 'Story identity, genre, tone, POV, and planned ending.',
      defaultCount: 1,
      defaultSummary: `${project.project.title || 'Untitled'} · ${
        project.project.genre.join(', ') || 'No genre'
      }`,
      defaultHighlights: [
        `Style: ${project.story_bible.writing_style || 'Unset'}`,
        `POV: ${project.story_bible.point_of_view || 'Unset'}`,
      ],
    },
    {
      layerNumber: 2,
      layerKey: 'permanent_story_memory',
      title: 'Layer 2 · Permanent Story Memory',
      shortTitle: 'Permanent Memory',
      purpose: 'Confirmed world rules, locations, objects, and canon facts.',
      defaultCount: mem.permanent_facts.length + project.world.rules.length,
      defaultSummary: `${mem.permanent_facts.length} Facts · ${project.world.rules.length} Rules · ${project.world.locations.length} Locations`,
      defaultHighlights: [
        `${project.world.important_objects.length} registered story object(s)`,
      ],
    },
    {
      layerNumber: 3,
      layerKey: 'dynamic_story_memory',
      title: 'Layer 3 · Dynamic Story Memory',
      shortTitle: 'Dynamic Memory',
      purpose: 'Current character states, locations, injuries, and relationships.',
      defaultCount: mem.character_states.length,
      defaultSummary: `${mem.character_states.length} Character States · ${project.characters.length} Characters`,
      defaultHighlights: [
        `${mem.timeline.length} timeline event(s) tracked`,
      ],
    },
    {
      layerNumber: 4,
      layerKey: 'narrative_memory',
      title: 'Layer 4 · Narrative Memory',
      shortTitle: 'Narrative Memory',
      purpose: 'Chapter outlines, active plot threads, and continuity endings.',
      defaultCount: mem.active_plot_threads.length + project.chapters.length,
      defaultSummary: `${project.chapters.length} Chapters · ${totalParts} Parts · ${mem.active_plot_threads.length} Active Threads`,
      defaultHighlights: [
        `${mem.resolved_plot_threads.length} resolved plot thread(s)`,
      ],
    },
    {
      layerNumber: 5,
      layerKey: 'visual_continuity_memory',
      title: 'Layer 5 · Visual Continuity Memory',
      shortTitle: 'Visual Continuity',
      purpose: 'Character attire, props, scene set dressing, and frame continuity.',
      defaultCount: mem.visual_continuity.length + project.scenes.length + project.shots.length,
      defaultSummary: `${mem.visual_continuity.length} Visual Refs · ${project.scenes.length} Scenes · ${project.shots.length} Shots`,
      defaultHighlights: [
        `Memory Version: v${mem.memory_version}`,
      ],
    },
    {
      layerNumber: 6,
      layerKey: 'approval_version_memory',
      title: 'Layer 6 · Approval & Version Memory',
      shortTitle: 'Approval & Versions',
      purpose: 'Part approvals, revision history, and immutable Process 02 snapshots.',
      defaultCount: totalVersions + project.revision_history.length,
      defaultSummary: `${totalVersions} Part Versions · ${project.revision_history.length} Revisions`,
      defaultHighlights: [
        `Process 02 Snapshot: ${
          project.process_architecture?.process_02_source_snapshot ? 'Sealed' : 'Not Sealed'
        }`,
      ],
    },
  ];

  return staticMeta.map((meta) => {
    const audited = report?.layers.find((l) => l.layerNumber === meta.layerNumber);
    if (!audited) {
      return {
        layerNumber: meta.layerNumber,
        layerKey: meta.layerKey,
        title: meta.title,
        shortTitle: meta.shortTitle,
        purpose: meta.purpose,
        state: 'pending',
        stateLabel: 'Pending',
        recordCount: meta.defaultCount,
        summary: meta.defaultSummary,
        highlights: meta.defaultHighlights,
        issues: [],
      };
    }

    const mapped = mapLayerAuditStatus(audited.status);
    return {
      layerNumber: meta.layerNumber,
      layerKey: audited.layerKey,
      title: audited.title,
      shortTitle: meta.shortTitle,
      purpose: meta.purpose,
      state: mapped.state,
      stateLabel: mapped.stateLabel,
      recordCount: audited.recordCount,
      summary: audited.summary,
      highlights: audited.highlights,
      issues: audited.issues,
    };
  });
}

export function canInlineEditWorkspace(
  ws: InternalWorkspaceSummary,
  project: NovelProject
): boolean {
  if (ws.editPermission === 'read_only') return false;
  if (ws.id === 'architect' || ws.id === 'bible') return true;
  if ((ws.id === 'screenplay' || ws.id === 'scenes') && project.scenes.length > 0) return true;
  if (ws.id === 'shots' && project.shots.length > 0) return true;
  return false;
}

export interface StudioApiStatusPayload {
  mode: 'GEMINI_API_CONNECTED' | 'DEMO_MOCK_NO_API';
  gemini_configured: boolean;
  mock_engine: boolean;
  model: string;
}

export interface ApiKeyDialogPresentation {
  isConnected: boolean;
  badgeText: string;
  headline: string;
  modelLabel: string;
  guidanceText: string;
}

export function deriveApiKeyDialogState(
  status: StudioApiStatusPayload | null,
  loading: boolean,
  errorMsg: string | null
): ApiKeyDialogPresentation {
  if (errorMsg) {
    return {
      isConnected: false,
      badgeText: 'စစ်ဆေးမှု မအောင်မြင်ပါ',
      headline: 'ဆာဗာ API အခြေအနေကို ဖတ်ရှု၍မရပါ',
      modelLabel: 'မသိရှိရပါ',
      guidanceText: errorMsg,
    };
  }
  if (loading && !status) {
    return {
      isConnected: false,
      badgeText: 'စစ်ဆေးနေသည်',
      headline: 'ဆာဗာရှိ GEMINI_API_KEY အခြေအနေကို စစ်ဆေးနေပါသည်...',
      modelLabel: 'စစ်ဆေးနေဆဲ',
      guidanceText: 'ခေတ္တစောင့်ဆိုင်းပါ။',
    };
  }
  if (status?.gemini_configured) {
    return {
      isConnected: true,
      badgeText: 'API ချိတ်ဆက်ပြီး',
      headline: 'Gemini AI API Key ကို ဆာဗာတွင် အောင်မြင်စွာ ချိတ်ဆက်ထားပါသည်။',
      modelLabel: status.model || 'gemini-4-hydrogen',
      guidanceText:
        'AI Studio Secrets မှ GEMINI_API_KEY ကို ဆာဗာဘက်မှ လုံခြုံစွာ အသုံးပြုနေပါသည်။',
    };
  }
  return {
    isConnected: false,
    badgeText: 'စက်တွင်းအင်ဂျင်သီးသန့်',
    headline: 'Gemini API Key မသတ်မှတ်ရသေးပါ (စက်တွင်းအင်ဂျင်ဖြင့် အသုံးပြုနေသည်)',
    modelLabel: status?.model || 'Local Mock AI Engine (No-API)',
    guidanceText:
      'Gemini Cloud AI ကို အသုံးပြုလိုပါက AI Studio ၏ Settings > Secrets ထဲတွင် GEMINI_API_KEY ထည့်သွင်းပြီး ဆာဗာကို ပြန်လည်စတင်ပါ။',
  };
}


