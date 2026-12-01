import type {
  ExecutionProfile,
  HardwareTargetProfile,
  HardwareThermalState,
  LocalResourceControls,
  LocalResourceControlsValidation,
  ResourceHealthSnapshot,
  TelemetrySample,
  TelemetrySampler,
  ThrottleControlMode,
  ThrottleLevel,
} from './types';

/**
 * Primary Hardware Target Specification:
 * - SoC: Snapdragon 8 Elite Gen 5
 * - RAM: 12GB Total System RAM (conservatively budgeted per-process app heap)
 * - OS: Android 16
 * - Storage: 264GB Internal Storage
 */
export const DEFAULT_HARDWARE_TARGET_PROFILE: HardwareTargetProfile = Object.freeze({
  socModel: 'Snapdragon 8 Elite Gen 5',
  osTarget: 'Android 16',
  totalSystemRamMb: 12288,
  totalInternalStorageGb: 264,
  softHeapBudgetMb: 768,
  hardHeapBudgetMb: 1152,
  maxCacheMemoryMb: 128,
  maxStorageReserveMb: 2048,
  defaultConcurrencyLimit: 2,
});

export const DEFAULT_LOCAL_RESOURCE_CONTROLS: LocalResourceControls = Object.freeze({
  workerConcurrency: 2,
  throttleMode: 'auto',
  softHeapBudgetMb: 768,
  hardHeapBudgetMb: 1152,
  cacheLimitMb: 128,
  allowBackgroundTasks: true,
  backgroundConcurrencyCap: 1,
  pauseBackgroundOnLowBattery: true,
});

const VALID_THROTTLE_MODES: readonly ThrottleControlMode[] = [
  'auto',
  'normal',
  'moderate',
  'constrained',
  'critical',
];

export function validateLocalResourceControls(
  input: Partial<LocalResourceControls>,
  base: LocalResourceControls = DEFAULT_LOCAL_RESOURCE_CONTROLS
): LocalResourceControlsValidation {
  const errors: string[] = [];
  const merged: LocalResourceControls = {
    workerConcurrency:
      input.workerConcurrency !== undefined
        ? Number(input.workerConcurrency)
        : base.workerConcurrency,
    throttleMode:
      input.throttleMode !== undefined ? input.throttleMode : base.throttleMode,
    softHeapBudgetMb:
      input.softHeapBudgetMb !== undefined
        ? Number(input.softHeapBudgetMb)
        : base.softHeapBudgetMb,
    hardHeapBudgetMb:
      input.hardHeapBudgetMb !== undefined
        ? Number(input.hardHeapBudgetMb)
        : base.hardHeapBudgetMb,
    cacheLimitMb:
      input.cacheLimitMb !== undefined ? Number(input.cacheLimitMb) : base.cacheLimitMb,
    allowBackgroundTasks:
      input.allowBackgroundTasks !== undefined
        ? Boolean(input.allowBackgroundTasks)
        : base.allowBackgroundTasks,
    backgroundConcurrencyCap:
      input.backgroundConcurrencyCap !== undefined
        ? Number(input.backgroundConcurrencyCap)
        : base.backgroundConcurrencyCap,
    pauseBackgroundOnLowBattery:
      input.pauseBackgroundOnLowBattery !== undefined
        ? Boolean(input.pauseBackgroundOnLowBattery)
        : base.pauseBackgroundOnLowBattery,
  };

  if (
    !Number.isInteger(merged.workerConcurrency) ||
    merged.workerConcurrency < 1 ||
    merged.workerConcurrency > 4
  ) {
    errors.push('Worker concurrency must be an integer between 1 and 4.');
  }

  if (!VALID_THROTTLE_MODES.includes(merged.throttleMode)) {
    errors.push('Throttle mode must be auto, normal, moderate, constrained, or critical.');
  }

  if (
    !Number.isFinite(merged.softHeapBudgetMb) ||
    merged.softHeapBudgetMb < 256 ||
    merged.softHeapBudgetMb > 2048
  ) {
    errors.push('Soft heap budget must be between 256 MB and 2048 MB.');
  }

  if (
    !Number.isFinite(merged.hardHeapBudgetMb) ||
    merged.hardHeapBudgetMb < 384 ||
    merged.hardHeapBudgetMb > 3072
  ) {
    errors.push('Hard heap budget must be between 384 MB and 3072 MB.');
  }

  if (
    Number.isFinite(merged.softHeapBudgetMb) &&
    Number.isFinite(merged.hardHeapBudgetMb) &&
    merged.softHeapBudgetMb > merged.hardHeapBudgetMb
  ) {
    errors.push('Soft heap budget cannot exceed hard heap budget.');
  }

  if (
    !Number.isFinite(merged.cacheLimitMb) ||
    merged.cacheLimitMb < 16 ||
    merged.cacheLimitMb > 512
  ) {
    errors.push('Cache limit must be between 16 MB and 512 MB.');
  }

  if (
    !Number.isInteger(merged.backgroundConcurrencyCap) ||
    merged.backgroundConcurrencyCap < 1 ||
    merged.backgroundConcurrencyCap > merged.workerConcurrency
  ) {
    errors.push(
      'Background concurrency limit must be between 1 and active worker concurrency.'
    );
  }

  const normalized: LocalResourceControls = {
    workerConcurrency: clampNumber(
      Math.round(Number.isFinite(merged.workerConcurrency) ? merged.workerConcurrency : base.workerConcurrency),
      1,
      4
    ),
    throttleMode: VALID_THROTTLE_MODES.includes(merged.throttleMode)
      ? merged.throttleMode
      : base.throttleMode,
    softHeapBudgetMb: clampNumber(
      Math.round(Number.isFinite(merged.softHeapBudgetMb) ? merged.softHeapBudgetMb : base.softHeapBudgetMb),
      256,
      2048
    ),
    hardHeapBudgetMb: clampNumber(
      Math.round(Number.isFinite(merged.hardHeapBudgetMb) ? merged.hardHeapBudgetMb : base.hardHeapBudgetMb),
      384,
      3072
    ),
    cacheLimitMb: clampNumber(
      Math.round(Number.isFinite(merged.cacheLimitMb) ? merged.cacheLimitMb : base.cacheLimitMb),
      16,
      512
    ),
    allowBackgroundTasks: merged.allowBackgroundTasks,
    backgroundConcurrencyCap: clampNumber(
      Math.round(
        Number.isFinite(merged.backgroundConcurrencyCap)
          ? merged.backgroundConcurrencyCap
          : base.backgroundConcurrencyCap
      ),
      1,
      4
    ),
    pauseBackgroundOnLowBattery: merged.pauseBackgroundOnLowBattery,
  };

  return {
    valid: errors.length === 0,
    errors,
    normalized,
  };
}

interface AndroidResourceBridgeLike {
  getThermalState?: () => HardwareThermalState;
  getBatteryLevel?: () => number;
  isCharging?: () => boolean;
  getAvailableMemoryMb?: () => number;
  getAvailableStorageMb?: () => number;
}

const BYTES_PER_MB = 1024 * 1024;

function clampNumber(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

async function defaultRuntimeTelemetrySampler(
  target: HardwareTargetProfile
): Promise<TelemetrySample> {
  const now = new Date().toISOString();

  // Browser / Android WebView detection
  const hasBrowserWindow = typeof window !== 'undefined' && typeof navigator !== 'undefined';
  if (hasBrowserWindow) {
    const g = globalThis as typeof globalThis & {
      AndroidResourceBridge?: AndroidResourceBridgeLike;
    };
    const bridge = g.AndroidResourceBridge;
    const perfMemory = (
      performance as Performance & {
        memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number };
      }
    ).memory;

    const usedHeapMb = perfMemory
      ? Math.round(perfMemory.usedJSHeapSize / BYTES_PER_MB)
      : 96;
    const heapLimitMb = perfMemory
      ? Math.min(
          target.hardHeapBudgetMb,
          Math.round(perfMemory.jsHeapSizeLimit / BYTES_PER_MB)
        )
      : target.hardHeapBudgetMb;

    const nav = navigator as Navigator & {
      deviceMemory?: number;
      getBattery?: () => Promise<{ level: number; charging: boolean }>;
    };
    const totalSystemRamMb = nav.deviceMemory
      ? Math.round(nav.deviceMemory * 1024)
      : target.totalSystemRamMb;
    const cpuCores = clampNumber(nav.hardwareConcurrency || 8, 2, 16);

    let batteryLevelPercent: number | null = bridge?.getBatteryLevel?.() ?? null;
    let isCharging: boolean | null = bridge?.isCharging?.() ?? null;
    if (batteryLevelPercent === null && typeof nav.getBattery === 'function') {
      try {
        const battery = await nav.getBattery();
        batteryLevelPercent = Math.round(battery.level * 100);
        isCharging = battery.charging;
      } catch {
        // Battery API unavailable or blocked by permissions policy
      }
    }

    let freeStorageMb = bridge?.getAvailableStorageMb?.() ?? target.totalInternalStorageGb * 1024 * 0.5;
    if (typeof nav.storage?.estimate === 'function') {
      try {
        const estimate = await nav.storage.estimate();
        if (typeof estimate.quota === 'number' && typeof estimate.usage === 'number') {
          freeStorageMb = Math.max(0, Math.round((estimate.quota - estimate.usage) / BYTES_PER_MB));
        }
      } catch {
        // Storage estimate unavailable
      }
    }

    const freeSystemRamMb =
      bridge?.getAvailableMemoryMb?.() ?? Math.max(512, totalSystemRamMb - usedHeapMb * 3);
    const thermalState: HardwareThermalState = bridge?.getThermalState?.() ?? 'nominal';

    return {
      runtime: bridge ? 'android-webview' : 'browser',
      usedHeapMb,
      heapLimitMb,
      freeSystemRamMb,
      totalSystemRamMb,
      cpuCores,
      freeStorageMb,
      batteryLevelPercent,
      isCharging,
      thermalState,
      sampledAt: now,
    };
  }

  // Node.js backend / test runner telemetry (dynamically loaded so browser bundles stay clean)
  let usedHeapMb = 64;
  let heapLimitMb = target.hardHeapBudgetMb;
  let freeSystemRamMb = 4096;
  let totalSystemRamMb: number = target.totalSystemRamMb;
  let cpuCores = 8;

  if (typeof process !== 'undefined' && typeof process.memoryUsage === 'function') {
    const mem = process.memoryUsage();
    usedHeapMb = Math.max(1, Math.round(mem.rss / BYTES_PER_MB));
    heapLimitMb = target.hardHeapBudgetMb;
  }

  try {
    const osModule = await import(/* @vite-ignore */ 'node:os');
    freeSystemRamMb = Math.round(osModule.freemem() / BYTES_PER_MB);
    totalSystemRamMb = Math.round(osModule.totalmem() / BYTES_PER_MB);
    cpuCores = Math.max(1, osModule.cpus().length);
  } catch {
    // Fallback when node:os is unavailable
  }

  return {
    runtime: 'node',
    usedHeapMb,
    heapLimitMb,
    freeSystemRamMb,
    totalSystemRamMb,
    cpuCores,
    freeStorageMb: target.totalInternalStorageGb * 1024 * 0.65,
    batteryLevelPercent: null,
    isCharging: null,
    thermalState: 'nominal',
    sampledAt: now,
  };
}

export class ResourceMonitor {
  private targetProfile: HardwareTargetProfile;
  private controls: LocalResourceControls;
  private readonly sampler: TelemetrySampler;
  private lastSnapshot: ResourceHealthSnapshot | null = null;

  constructor(
    targetProfile: Partial<HardwareTargetProfile> = {},
    customSampler?: TelemetrySampler,
    initialControls: Partial<LocalResourceControls> = {}
  ) {
    this.targetProfile = {
      ...DEFAULT_HARDWARE_TARGET_PROFILE,
      ...targetProfile,
    };
    this.controls = validateLocalResourceControls(initialControls, {
      ...DEFAULT_LOCAL_RESOURCE_CONTROLS,
      softHeapBudgetMb: this.targetProfile.softHeapBudgetMb,
      hardHeapBudgetMb: this.targetProfile.hardHeapBudgetMb,
      cacheLimitMb: this.targetProfile.maxCacheMemoryMb,
      workerConcurrency: clampNumber(this.targetProfile.defaultConcurrencyLimit, 1, 4),
    }).normalized;
    this.sampler =
      customSampler ?? (() => defaultRuntimeTelemetrySampler(this.targetProfile));
  }

  getHardwareTargetProfile(): HardwareTargetProfile {
    return this.targetProfile;
  }

  getControls(): LocalResourceControls {
    return { ...this.controls };
  }

  updateControls(patch: Partial<LocalResourceControls>): LocalResourceControlsValidation {
    const validation = validateLocalResourceControls(patch, this.controls);
    if (!validation.valid) {
      return validation;
    }
    this.controls = validation.normalized;
    this.targetProfile = {
      ...this.targetProfile,
      softHeapBudgetMb: this.controls.softHeapBudgetMb,
      hardHeapBudgetMb: this.controls.hardHeapBudgetMb,
      maxCacheMemoryMb: this.controls.cacheLimitMb,
      defaultConcurrencyLimit: this.controls.workerConcurrency,
    };
    if (this.lastSnapshot) {
      this.lastSnapshot = {
        hardwareTarget: this.targetProfile,
        telemetry: this.lastSnapshot.telemetry,
        executionProfile: this.evaluateExecutionProfile(this.lastSnapshot.telemetry),
      };
    }
    return validation;
  }

  evaluateExecutionProfile(sample: TelemetrySample): ExecutionProfile {
    const effectiveHeapCapMb = Math.min(
      this.targetProfile.hardHeapBudgetMb,
      Math.max(256, sample.heapLimitMb || this.targetProfile.hardHeapBudgetMb)
    );
    const memoryPressureRatio = clampNumber(
      sample.usedHeapMb / effectiveHeapCapMb,
      0,
      2
    );

    const reasons: string[] = [];
    let throttleLevel: ThrottleLevel = 'normal';

    if (
      memoryPressureRatio >= 0.92 ||
      sample.thermalState === 'critical' ||
      sample.freeSystemRamMb < 450 ||
      sample.freeStorageMb < 256
    ) {
      throttleLevel = 'critical';
    } else if (
      memoryPressureRatio >= 0.78 ||
      sample.thermalState === 'serious' ||
      sample.freeSystemRamMb < 900 ||
      (this.controls.pauseBackgroundOnLowBattery &&
        sample.batteryLevelPercent !== null &&
        sample.batteryLevelPercent <= 15 &&
        sample.isCharging === false)
    ) {
      throttleLevel = 'constrained';
    } else if (
      memoryPressureRatio >= 0.6 ||
      sample.thermalState === 'fair' ||
      (this.controls.pauseBackgroundOnLowBattery &&
        sample.batteryLevelPercent !== null &&
        sample.batteryLevelPercent <= 25 &&
        sample.isCharging === false)
    ) {
      throttleLevel = 'moderate';
    }

    // Apply user-configured throttle floor/override when manual mode selected
    const throttleRank: Record<ThrottleLevel, number> = {
      normal: 0,
      moderate: 1,
      constrained: 2,
      critical: 3,
    };
    if (
      this.controls.throttleMode !== 'auto' &&
      throttleRank[this.controls.throttleMode] > throttleRank[throttleLevel]
    ) {
      throttleLevel = this.controls.throttleMode;
      reasons.push(`Manual throttle policy set to "${this.controls.throttleMode}"`);
    }

    if (memoryPressureRatio >= 0.6) {
      reasons.push(
        `App heap budget usage at ${Math.round(memoryPressureRatio * 100)}% (${sample.usedHeapMb}MB / ${effectiveHeapCapMb}MB)`
      );
    }
    if (sample.thermalState !== 'nominal') {
      reasons.push(`Device thermal state is "${sample.thermalState}"`);
    }
    if (
      this.controls.pauseBackgroundOnLowBattery &&
      sample.batteryLevelPercent !== null &&
      sample.batteryLevelPercent <= 25 &&
      sample.isCharging === false
    ) {
      reasons.push(`Low battery (${sample.batteryLevelPercent}%, discharging)`);
    }
    if (sample.freeStorageMb < this.targetProfile.maxStorageReserveMb) {
      reasons.push(`Low internal storage reserve (${Math.round(sample.freeStorageMb)}MB free)`);
    }
    if (!this.controls.allowBackgroundTasks) {
      reasons.push('Background task queue paused by user limit');
    }
    if (reasons.length === 0) {
      reasons.push('Optimal hardware headroom');
    }

    const coreBound = Math.max(1, Math.min(4, Math.floor((sample.cpuCores || 4) / 2)));
    const configuredCap = Math.min(coreBound, this.controls.workerConcurrency);

    if (throttleLevel === 'critical') {
      return {
        throttleLevel,
        concurrencyLimit: 1,
        yieldIntervalMs: 12,
        recommendedCacheLimitMb: Math.max(16, Math.round(this.controls.cacheLimitMb * 0.25)),
        allowBackgroundTasks: false,
        shouldPauseNonEssential: true,
        memoryPressureRatio,
        reasons,
      };
    }

    if (throttleLevel === 'constrained') {
      return {
        throttleLevel,
        concurrencyLimit: 1,
        yieldIntervalMs: 8,
        recommendedCacheLimitMb: Math.max(32, Math.round(this.controls.cacheLimitMb * 0.5)),
        allowBackgroundTasks: false,
        shouldPauseNonEssential: false,
        memoryPressureRatio,
        reasons,
      };
    }

    if (throttleLevel === 'moderate') {
      return {
        throttleLevel,
        concurrencyLimit: Math.max(1, Math.min(configuredCap, 2)),
        yieldIntervalMs: 4,
        recommendedCacheLimitMb: Math.max(16, Math.round(this.controls.cacheLimitMb * 0.75)),
        allowBackgroundTasks: this.controls.allowBackgroundTasks,
        shouldPauseNonEssential: false,
        memoryPressureRatio,
        reasons,
      };
    }

    return {
      throttleLevel: 'normal',
      concurrencyLimit: Math.max(1, configuredCap),
      yieldIntervalMs: 0,
      recommendedCacheLimitMb: this.controls.cacheLimitMb,
      allowBackgroundTasks: this.controls.allowBackgroundTasks,
      shouldPauseNonEssential: false,
      memoryPressureRatio,
      reasons,
    };
  }

  async sampleHealth(): Promise<ResourceHealthSnapshot> {
    const telemetry = await this.sampler();
    const executionProfile = this.evaluateExecutionProfile(telemetry);
    const snapshot: ResourceHealthSnapshot = {
      hardwareTarget: this.targetProfile,
      telemetry,
      executionProfile,
    };
    this.lastSnapshot = snapshot;
    return snapshot;
  }

  getCachedSnapshot(): ResourceHealthSnapshot {
    if (this.lastSnapshot) return this.lastSnapshot;
    const fallbackSample: TelemetrySample = {
      runtime: typeof window !== 'undefined' ? 'browser' : 'node',
      usedHeapMb: 64,
      heapLimitMb: this.targetProfile.hardHeapBudgetMb,
      freeSystemRamMb: 4096,
      totalSystemRamMb: this.targetProfile.totalSystemRamMb,
      cpuCores: 8,
      freeStorageMb: 65536,
      batteryLevelPercent: null,
      isCharging: null,
      thermalState: 'nominal',
      sampledAt: new Date().toISOString(),
    };
    return {
      hardwareTarget: this.targetProfile,
      telemetry: fallbackSample,
      executionProfile: this.evaluateExecutionProfile(fallbackSample),
    };
  }

  async cooperativeYield(extraMs = 0): Promise<void> {
    const profile = this.lastSnapshot?.executionProfile ?? this.getCachedSnapshot().executionProfile;
    const delay = Math.max(extraMs, profile.yieldIntervalMs);
    await new Promise<void>((resolve) => setTimeout(resolve, delay));
  }
}
