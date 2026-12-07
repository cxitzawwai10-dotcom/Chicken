import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSixLayerMemoryOverview,
  canInlineEditWorkspace,
  deriveApiKeyDialogState,
  deriveContinuityAuditStatus,
  deriveFoundationMetrics,
  deriveMemoryOverallStatus,
  SETTINGS_SECTION_TABS,
} from './settingsWorkspace';
import {
  auditSixLayerStoryMemory,
  buildInternalStageWorkspaces,
  DEFAULT_LOCAL_RESOURCE_CONTROLS,
  type ContinuityAuditReport,
  type LocalEngineStatusReport,
} from './localFoundation';
import { createEmptyProject } from './studioEngine';

describe('settingsWorkspace pure helpers', () => {
  it('exposes strictly Section 5, Section 7, and Section 8 tabs', () => {
    assert.equal(SETTINGS_SECTION_TABS.length, 3);
    assert.deepEqual(
      SETTINGS_SECTION_TABS.map((t) => t.id),
      ['local_processing', 'continuity_memory', 'stage_workspaces']
    );
    assert.deepEqual(
      SETTINGS_SECTION_TABS.map((t) => t.sectionCode),
      ['Section 5', 'Section 7', 'Section 8']
    );
  });

  it('derives Inactive foundation metrics when status is null', () => {
    const metrics = deriveFoundationMetrics(null);
    assert.equal(metrics.healthState, 'Inactive');
    assert.equal(metrics.ramUsedMb, null);
    assert.equal(metrics.ramPercent, 0);
    assert.equal(metrics.cachePercent, 0);
  });

  it('derives Warning, Active, and Idle foundation states from real telemetry', () => {
    const baseStatus: LocalEngineStatusReport = {
      mode: 'LOCAL_FIRST_ONLY',
      cloudAiStatus: 'INACTIVE_LOCAL_ONLY',
      recentTasks: [],
      resourceControls: DEFAULT_LOCAL_RESOURCE_CONTROLS,
      resourceHealth: {
        hardwareTarget: {
          socModel: 'Snapdragon 8 Elite Gen 5',
          osTarget: 'Android 16',
          totalSystemRamMb: 12288,
          totalInternalStorageGb: 264,
          softHeapBudgetMb: 768,
          hardHeapBudgetMb: 1280,
          maxCacheMemoryMb: 128,
          maxStorageReserveMb: 1024,
          defaultConcurrencyLimit: 2,
        },
        telemetry: {
          runtime: 'node',
          usedHeapMb: 256,
          heapLimitMb: 1280,
          freeSystemRamMb: 6144,
          totalSystemRamMb: 12288,
          cpuCores: 8,
          freeStorageMb: 40000,
          batteryLevelPercent: 85,
          isCharging: true,
          thermalState: 'nominal',
          sampledAt: '2026-11-23T00:00:00.000Z',
        },
        executionProfile: {
          throttleLevel: 'normal',
          concurrencyLimit: 2,
          yieldIntervalMs: 0,
          recommendedCacheLimitMb: 128,
          allowBackgroundTasks: true,
          shouldPauseNonEssential: false,
          memoryPressureRatio: 0.2,
          reasons: ['Nominal'],
        },
      },
      cacheStats: {
        entriesCount: 3,
        usedBytes: 64 * 1024 * 1024,
        maxBytes: 128 * 1024 * 1024,
        hits: 10,
        misses: 2,
        evictions: 1,
        protectedRejections: 0,
      },
      schedulerStats: {
        isPaused: false,
        activeCount: 0,
        queuedCount: 0,
        completedCount: 4,
        cancelledCount: 0,
        failedCount: 0,
        concurrencyCap: 2,
      },
      activeRuns: [],
      storage: {
        data_dir: '.studio_data',
        db_bytes: 2048,
        backups_count: 1,
        backups_bytes: 2048,
        projects_count: 1,
      },
    };

    const idleMetrics = deriveFoundationMetrics(baseStatus);
    assert.equal(idleMetrics.healthState, 'Idle');
    assert.equal(idleMetrics.ramPercent, 50);
    assert.equal(idleMetrics.heapPercent, 20);
    assert.equal(idleMetrics.cachePercent, 50);

    const activeMetrics = deriveFoundationMetrics({
      ...baseStatus,
      schedulerStats: { ...baseStatus.schedulerStats, activeCount: 1 },
    });
    assert.equal(activeMetrics.healthState, 'Active');

    const warningMetrics = deriveFoundationMetrics({
      ...baseStatus,
      resourceHealth: {
        ...baseStatus.resourceHealth,
        executionProfile: {
          ...baseStatus.resourceHealth.executionProfile,
          throttleLevel: 'constrained',
        },
      },
    });
    assert.equal(warningMetrics.healthState, 'Warning');
  });

  it('maps Continuity and 6-Layer Memory audits into Normal, Warning, Failed, and Pending states', () => {
    assert.equal(deriveContinuityAuditStatus(null).state, 'pending');
    assert.equal(deriveMemoryOverallStatus(null).state, 'pending');

    const baseAudit: ContinuityAuditReport = {
      projectId: 'PROJECT_001',
      auditedAt: '2026-11-23T00:00:00.000Z',
      passed: true,
      score: 100,
      criticalCount: 0,
      warningCount: 0,
      infoCount: 0,
      findings: [],
    };
    assert.equal(deriveContinuityAuditStatus(baseAudit).state, 'normal');
    assert.equal(
      deriveContinuityAuditStatus({ ...baseAudit, warningCount: 2 }).state,
      'warning'
    );
    assert.equal(
      deriveContinuityAuditStatus({ ...baseAudit, passed: false, criticalCount: 1 }).state,
      'failed'
    );

    const project = createEmptyProject('PROJECT_001', 'Test Novel');
    const pendingLayers = buildSixLayerMemoryOverview(project, null);
    assert.equal(pendingLayers.length, 6);
    assert.ok(pendingLayers.every((layer) => layer.state === 'pending'));

    const report = auditSixLayerStoryMemory(project);
    const auditedLayers = buildSixLayerMemoryOverview(project, report);
    assert.equal(auditedLayers.length, 6);
    assert.ok(auditedLayers.every((layer) => layer.state === 'normal'));

    const brokenProject = createEmptyProject('PROJECT_002', '');
    const brokenReport = auditSixLayerStoryMemory(brokenProject);
    assert.equal(deriveMemoryOverallStatus(brokenReport).state, 'failed');
    const brokenLayers = buildSixLayerMemoryOverview(brokenProject, brokenReport);
    assert.equal(brokenLayers[0].state, 'failed');
  });

  it('determines inline edit availability cleanly for workspaces', () => {
    const project = createEmptyProject('PROJECT_001', 'Test Novel');
    const workspaces = buildInternalStageWorkspaces(project);
    const arch = workspaces.find((w) => w.id === 'architect')!;
    const novel = workspaces.find((w) => w.id === 'novel')!;
    const shots = workspaces.find((w) => w.id === 'shots')!;

    assert.equal(canInlineEditWorkspace(arch, project), true);
    assert.equal(canInlineEditWorkspace(novel, project), false);
    assert.equal(canInlineEditWorkspace(shots, project), false);
  });

  it('derives API key status modal presentation across connected, local, loading, and error states', () => {
    const loadingState = deriveApiKeyDialogState(null, true, null);
    assert.equal(loadingState.isConnected, false);
    assert.equal(loadingState.badgeText, 'စစ်ဆေးနေသည်');

    const connected = deriveApiKeyDialogState(
      {
        mode: 'GEMINI_API_CONNECTED',
        gemini_configured: true,
        mock_engine: false,
        model: 'gemini-4-hydrogen',
      },
      false,
      null
    );
    assert.equal(connected.isConnected, true);
    assert.equal(connected.modelLabel, 'gemini-4-hydrogen');

    const localOnly = deriveApiKeyDialogState(
      {
        mode: 'LOCAL_MODE_API_KEY_REQUIRED',
        gemini_configured: false,
        mock_engine: false,
        model: 'No AI provider configured',
      },
      false,
      null
    );
    assert.equal(localOnly.isConnected, false);
    assert.match(localOnly.guidanceText, /API Manager/);
    assert.equal(localOnly.modelLabel, 'No AI provider configured');

    const errState = deriveApiKeyDialogState(null, false, 'Network timeout');
    assert.equal(errState.isConnected, false);
    assert.equal(errState.guidanceText, 'Network timeout');
  });
});
