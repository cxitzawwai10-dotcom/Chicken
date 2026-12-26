import type { PublicApiKeyMetadata } from '../apiManager';
import { assignSequentialKeyNames, sortKeysChronologically } from '../apiKeyNaming';
import { AiClientError } from './errors';
import type { AiGenerationResult, AiProviderId, WorkflowErrorDetails } from './types';
import { sharedApiKeyLeaseRegistry, type ApiKeyLease } from './keyLeaseManager';

export const WORKFLOW_RESPONSE_START_TIMEOUT_MS = 10_000;
export const WORKFLOW_CUSTOM_RESPONSE_START_TIMEOUT_MS = 60_000;
export function getWorkflowResponseStartTimeoutMs(provider: AiProviderId): number {
  return provider === 'Custom' ? WORKFLOW_CUSTOM_RESPONSE_START_TIMEOUT_MS : WORKFLOW_RESPONSE_START_TIMEOUT_MS;
}
export const WORKFLOW_OVERALL_TIMEOUT_MS = 60_000;
export const WORKFLOW_CUSTOM_OVERALL_TIMEOUT_MS = 150_000;
export function getWorkflowOverallTimeoutMs(provider: AiProviderId): number {
  return provider === 'Custom' ? WORKFLOW_CUSTOM_OVERALL_TIMEOUT_MS : WORKFLOW_OVERALL_TIMEOUT_MS;
}
export const WORKFLOW_TRANSIENT_RETRY_DELAYS_MS: readonly [number, number] = [1000, 2000];
export const WORKFLOW_RECOVERY_POLL_INTERVAL_MS = 10_000;

export interface PooledApiKey {
  keyId: string;
  userId: string;
  keyName: string;
  label: string;
  provider: AiProviderId;
  apiBaseUrl: string | null;
  maskedApiKey: string;
  createdAt?: string;
}

export interface CoolingDownKeyInfo {
  keyId: string;
  keyName: string;
  resetAtMs: number;
}

export interface WorkflowLiveSnapshot {
  isRunning: boolean;
  provider: AiProviderId | null;
  modelId: string | null;
  activeKeyId: string | null;
  activeKeyName: string | null;
  poolSize: number;
  skippedKeyNames: string[];
  coolingDownKeys: CoolingDownKeyInfo[];
  autoPausedRateLimit: boolean;
  nextRecoveryCheckAtMs: number | null;
  earliestCooldownResetAtMs: number | null;
  canPass: boolean;
  canRetryAfterFix: boolean;
  activeAttemptId: number | null;
  statusMessage: string | null;
  http400Error: WorkflowErrorDetails | null;
}

type WorkflowListener = (snapshot: WorkflowLiveSnapshot) => void;

const initialWorkflowSnapshot = (): WorkflowLiveSnapshot => ({
  isRunning: false,
  provider: null,
  modelId: null,
  activeKeyId: null,
  activeKeyName: null,
  poolSize: 0,
  skippedKeyNames: [],
  coolingDownKeys: [],
  autoPausedRateLimit: false,
  nextRecoveryCheckAtMs: null,
  earliestCooldownResetAtMs: null,
  canPass: false,
  canRetryAfterFix: false,
  activeAttemptId: null,
  statusMessage: null,
  http400Error: null,
});

class WorkflowLiveStore {
  private snapshot: WorkflowLiveSnapshot = initialWorkflowSnapshot();
  private listeners = new Set<WorkflowListener>();
  private activePassHandler: (() => boolean) | null = null;
  private activeRetryAfterFixHandler: (() => Promise<void> | void) | null = null;

  getSnapshot(): WorkflowLiveSnapshot {
    return this.snapshot;
  }

  subscribe(listener: WorkflowListener): () => void {
    this.listeners.add(listener);
    listener(this.snapshot);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.snapshot);
      } catch {
        // isolate UI subscriber errors
      }
    }
  }

  patch(partial: Partial<WorkflowLiveSnapshot>): void {
    this.snapshot = {
      ...this.snapshot,
      ...partial,
    };
    this.emit();
  }

  registerActivePassHandler(handler: (() => boolean) | null): void {
    this.activePassHandler = handler;
  }

  passActiveAttempt(): boolean {
    if (!this.activePassHandler) return false;
    return this.activePassHandler();
  }

  registerRetryAfterFixHandler(handler: (() => Promise<void> | void) | null): void {
    this.activeRetryAfterFixHandler = handler;
    const hasHandler = typeof handler === 'function';
    if (this.snapshot.canRetryAfterFix !== hasHandler) {
      this.patch({ canRetryAfterFix: hasHandler });
    }
  }

  hasRetryAfterFixHandler(): boolean {
    return typeof this.activeRetryAfterFixHandler === 'function';
  }

  async triggerRetryAfterFix(): Promise<void> {
    if (!this.activeRetryAfterFixHandler) return;
    await this.activeRetryAfterFixHandler();
  }

  clearHttp400Error(): void {
    if (this.snapshot.http400Error !== null) {
      this.patch({ http400Error: null });
    }
  }

  resetIdle(options?: { keepHttp400Error?: boolean }): void {
    this.activePassHandler = null;
    this.patch({
      isRunning: false,
      canPass: false,
      activeAttemptId: null,
      autoPausedRateLimit: false,
      nextRecoveryCheckAtMs: null,
      earliestCooldownResetAtMs: null,
      statusMessage: null,
      ...(options?.keepHttp400Error ? {} : { http400Error: null }),
    });
  }
}

export const workflowLiveStore = new WorkflowLiveStore();

export function getWorkflowLiveSnapshot(): WorkflowLiveSnapshot {
  return workflowLiveStore.getSnapshot();
}

export function subscribeWorkflowLiveState(listener: WorkflowListener): () => void {
  return workflowLiveStore.subscribe(listener);
}

export function passActiveWorkflowAttempt(): boolean {
  return workflowLiveStore.passActiveAttempt();
}

export function clearWorkflowHttp400Error(): void {
  workflowLiveStore.clearHttp400Error();
}

export function registerWorkflowRetryAfterFixHandler(
  handler: (() => Promise<void> | void) | null
): void {
  workflowLiveStore.registerRetryAfterFixHandler(handler);
}

export async function triggerWorkflowRetryAfterFix(): Promise<void> {
  await workflowLiveStore.triggerRetryAfterFix();
}

export function normalizeProviderPoolKeys(
  provider: AiProviderId,
  keys: readonly PublicApiKeyMetadata[]
): PooledApiKey[] {
  const sameProvider = sortKeysChronologically(
    keys.filter(
      (k) =>
        k &&
        k.provider === provider &&
        typeof k.keyId === 'string' &&
        k.keyId.trim() &&
        typeof k.userId === 'string' &&
        k.userId.trim() &&
        k.connectionStatus !== 'failed'
    )
  );
  const named = assignSequentialKeyNames(sameProvider);
  return named.map((k, idx) => ({
    keyId: k.keyId,
    userId: k.userId.trim(),
    keyName: k.keyName || `Key ${idx + 1}`,
    label: k.label || k.keyName || `Key ${idx + 1}`,
    provider: k.provider,
    apiBaseUrl: k.apiBaseUrl ?? null,
    maskedApiKey: k.maskedApiKey || '',
    createdAt: k.createdAt,
  }));
}

export interface ApiKeyPoolAttemptParams {
  attemptId: number;
  key: PooledApiKey;
  signal: AbortSignal;
  responseStartTimeoutMs: number;
  overallTimeoutMs: number;
  onChunkSafe: (delta: string) => void;
  onResponseStart: () => void;
}

export interface ApiKeyPoolManagerOptions {
  provider: AiProviderId;
  modelId?: string | null;
  initialKeys: readonly PublicApiKeyMetadata[];
  refreshKeys?: () => Promise<PublicApiKeyMetadata[]>;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  recoveryPollIntervalMs?: number;
  transientRetryDelaysMs?: readonly [number, number];
  /** Opt out of key rotation, pre-dispatch retries, and rate-limit polling. */
  singleAttempt?: boolean;
  /** Alias for the opt-in single-attempt failure policy. */
  failFast?: boolean;
  publishToGlobalStore?: boolean;
  onEvent?: (event: WorkflowPoolEvent) => void;
}

export type WorkflowPoolEvent =
  | { type: 'attempt_start'; attemptId: number; keyId: string; keyName: string; retryAttempt: number }
  | { type: 'key_rotated'; fromKeyName: string; toKeyName: string; reason: string }
  | { type: 'key_skipped_session'; keyId: string; keyName: string; reason: string; httpStatus?: number }
  | { type: 'key_cooling_down'; keyId: string; keyName: string; resetAtMs: number; retryAfterMs: number }
  | { type: 'transient_retry'; keyId: string; keyName: string; retryNumber: number; delayMs: number; reason: string }
  | { type: 'passed'; attemptId: number; skippedKeyId: string; skippedKeyName: string }
  | { type: 'auto_paused'; nextCheckAtMs: number; earliestResetAtMs: number | null; coolingDownKeys: CoolingDownKeyInfo[] }
  | { type: 'auto_resumed'; keyId: string; keyName: string }
  | { type: 'http_400_error'; details: WorkflowErrorDetails }
  | { type: 'cancelled' };

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AiClientError({ code: 'REQUEST_ABORTED', statusCode: 499, message: 'Cancelled' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AiClientError({ code: 'REQUEST_ABORTED', statusCode: 499, message: 'Cancelled' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isHttp400ConfigurationError(err: AiClientError): boolean {
  const status = err.httpStatus ?? err.statusCode;
  if (status === 400 || status === 404 || status === 422) return true;
  if (
    err.code === 'INVALID_REQUEST' ||
    err.code === 'UNSUPPORTED_MODEL' ||
    err.code === 'INVALID_CUSTOM_URL' ||
    err.code === 'MISSING_API_KEY'
  ) {
    return status !== 401 && status !== 403 && status !== 429 && status < 500;
  }
  return false;
}

function isHttp403Error(err: AiClientError): boolean {
  return err.httpStatus === 403 || err.statusCode === 403 || err.code === 'KEY_FORBIDDEN';
}

function isHttp401Error(err: AiClientError): boolean {
  return (
    err.httpStatus === 401 ||
    err.statusCode === 401 ||
    err.code === 'INVALID_API_KEY' ||
    err.code === 'EXPIRED_OR_REVOKED_KEY' ||
    err.code === 'UNAUTHORIZED'
  );
}

function isHttp429Error(err: AiClientError): boolean {
  return err.httpStatus === 429 || err.statusCode === 429 || err.code === 'PROVIDER_RATE_LIMITED';
}

function isDefinitelyNotSentError(err: AiClientError): boolean {
  const metadata = err as AiClientError & {
    requestDispatched?: unknown;
    safeToRetryBeforeSend?: unknown;
  };
  return (
    metadata.requestDispatched === false ||
    (metadata.requestDispatched !== true && metadata.safeToRetryBeforeSend === true)
  );
}

function isTransientRetryableError(err: AiClientError): boolean {
  // Network errors and HTTP 5xx can occur after provider acceptance. Retry only
  // when the transport explicitly proves that this request was not dispatched.
  return err.retryable && isDefinitelyNotSentError(err);
}

export class ApiKeyPoolManager {
  readonly provider: AiProviderId;
  private modelId: string | null;
  private pool: PooledApiKey[];
  private activeCursor = 0;
  private readonly sessionSkippedKeyIds = new Set<string>();
  private readonly coolingDownUntilByKeyId = new Map<string, number>();
  private readonly passedAttemptIds = new Set<number>();
  private attemptCounter = 0;
  private queueTail: Promise<void> = Promise.resolve();

  private activeAttemptId: number | null = null;
  private activeAttemptController: AbortController | null = null;
  private activeKey: PooledApiKey | null = null;
  private passedActiveAttemptFlag = false;

  private readonly refreshKeys?: () => Promise<PublicApiKeyMetadata[]>;
  private readonly now: () => number;
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;
  private readonly responseStartTimeoutMs: number;
  private readonly overallTimeoutMs: number;
  private readonly recoveryPollIntervalMs: number;
  private readonly transientRetryDelaysMs: readonly [number, number];
  private readonly failFast: boolean;
  private readonly publishToGlobalStore: boolean;
  private readonly onEvent?: (event: WorkflowPoolEvent) => void;
  private readonly eventListeners = new Set<(event: WorkflowPoolEvent) => void>();

  constructor(options: ApiKeyPoolManagerOptions) {
    this.provider = options.provider;
    this.modelId = options.modelId ?? null;
    this.pool = normalizeProviderPoolKeys(options.provider, options.initialKeys);
    this.refreshKeys = options.refreshKeys;
    this.now = options.now ?? (() => Date.now());
    this.sleepFn = options.sleep ?? defaultSleep;
    this.responseStartTimeoutMs =
      options.responseStartTimeoutMs ?? getWorkflowResponseStartTimeoutMs(options.provider);
    this.overallTimeoutMs = options.overallTimeoutMs ?? getWorkflowOverallTimeoutMs(options.provider);
    this.recoveryPollIntervalMs =
      options.recoveryPollIntervalMs ?? WORKFLOW_RECOVERY_POLL_INTERVAL_MS;
    this.transientRetryDelaysMs =
      options.transientRetryDelaysMs ?? WORKFLOW_TRANSIENT_RETRY_DELAYS_MS;
    this.failFast = options.singleAttempt === true || options.failFast === true;
    this.publishToGlobalStore = options.publishToGlobalStore ?? false;
    this.onEvent = options.onEvent;
  }

  subscribeEvents(listener: (event: WorkflowPoolEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => { this.eventListeners.delete(listener); };
  }

  private emitEvent(event: WorkflowPoolEvent): void {
    this.onEvent?.(event);
    for (const listener of this.eventListeners) listener(event);
  }

  getKeys(): PooledApiKey[] {
    return [...this.pool];
  }

  getActiveKey(): PooledApiKey | null {
    return this.pool[this.activeCursor] ?? this.pool[0] ?? null;
  }

  isKeySkippedForSession(keyId: string): boolean {
    return this.sessionSkippedKeyIds.has(keyId);
  }

  getCooldownUntil(keyId: string): number | null {
    return this.coolingDownUntilByKeyId.get(keyId) ?? null;
  }

  setModelId(modelId: string | null): void {
    this.modelId = modelId;
  }

  /**
   * Starts a new generation boundary: clears current-generation key skips
   * (HTTP 401, HTTP 403, unknown-reset HTTP 429, Pass skips) so they are
   * eligible to be retried on the next generation, while preserving known
   * Retry-After cooldowns and the current sticky key cursor.
   */
  beginNewGeneration(): void {
    if (this.sessionSkippedKeyIds.size === 0) return;
    this.sessionSkippedKeyIds.clear();
    this.publishState({ skippedKeyNames: [] });
  }

  updateKeys(keys: readonly PublicApiKeyMetadata[]): void {
    const prevKeyId = this.pool[this.activeCursor]?.keyId ?? null;
    this.pool = normalizeProviderPoolKeys(this.provider, keys);
    const currentIds = new Set(this.pool.map((key) => key.keyId));
    for (const keyId of this.sessionSkippedKeyIds) {
      if (!currentIds.has(keyId)) this.sessionSkippedKeyIds.delete(keyId);
    }
    for (const keyId of this.coolingDownUntilByKeyId.keys()) {
      if (!currentIds.has(keyId)) this.coolingDownUntilByKeyId.delete(keyId);
    }
    if (this.pool.length === 0) {
      this.activeCursor = 0;
      return;
    }
    if (prevKeyId) {
      const preservedIdx = this.pool.findIndex((k) => k.keyId === prevKeyId);
      if (preservedIdx >= 0) {
        this.activeCursor = preservedIdx;
        return;
      }
    }
    if (this.activeCursor >= this.pool.length) {
      this.activeCursor = 0;
    }
  }

  private expireElapsedCooldowns(nowMs: number): void {
    for (const [keyId, resetAt] of this.coolingDownUntilByKeyId.entries()) {
      if (nowMs >= resetAt) {
        this.coolingDownUntilByKeyId.delete(keyId);
      }
    }
  }

  private isKeyEligible(key: PooledApiKey, nowMs: number): boolean {
    if (this.sessionSkippedKeyIds.has(key.keyId)) return false;
    const cooldownUntil = this.coolingDownUntilByKeyId.get(key.keyId);
    if (typeof cooldownUntil === 'number' && nowMs < cooldownUntil) return false;
    return true;
  }

  /**
   * Returns indices starting at startIdx wrapping circularly around the pool.
   */
  private findNextEligibleIndex(startIdx: number, nowMs: number): number | null {
    if (this.pool.length === 0) return null;
    this.expireElapsedCooldowns(nowMs);
    for (let offset = 0; offset < this.pool.length; offset += 1) {
      const idx = (startIdx + offset) % this.pool.length;
      if (this.isKeyEligible(this.pool[idx], nowMs)) {
        return idx;
      }
    }
    return null;
  }

  private getCoolingDownInfos(nowMs: number): CoolingDownKeyInfo[] {
    const list: CoolingDownKeyInfo[] = [];
    for (const key of this.pool) {
      if (this.sessionSkippedKeyIds.has(key.keyId)) continue;
      const resetAt = this.coolingDownUntilByKeyId.get(key.keyId);
      if (typeof resetAt === 'number' && nowMs < resetAt) {
        list.push({
          keyId: key.keyId,
          keyName: key.keyName,
          resetAtMs: resetAt,
        });
      }
    }
    return list;
  }

  private publishState(partial: Partial<WorkflowLiveSnapshot> = {}): void {
    if (!this.publishToGlobalStore) return;
    const nowMs = this.now();
    this.expireElapsedCooldowns(nowMs);
    const active = this.activeKey ?? this.getActiveKey();
    const skippedNames = this.pool
      .filter((k) => this.sessionSkippedKeyIds.has(k.keyId))
      .map((k) => k.keyName);
    const cooling = this.getCoolingDownInfos(nowMs);
    workflowLiveStore.patch({
      provider: this.provider,
      modelId: this.modelId,
      activeKeyId: active?.keyId ?? null,
      activeKeyName: active?.keyName ?? null,
      poolSize: this.pool.length,
      skippedKeyNames: skippedNames,
      coolingDownKeys: cooling,
      ...partial,
    });
  }

  /**
   * Immediately aborts active attempt, skips active key for current session,
   * rotates to next eligible key, and discards late/partial responses from aborted attempt.
   */
  passActiveAttempt(): boolean {
    if (
      this.activeAttemptId === null ||
      !this.activeAttemptController ||
      !this.activeKey
    ) {
      return false;
    }
    const skippedId = this.activeAttemptId;
    const skippedKey = this.activeKey;
    this.passedAttemptIds.add(skippedId);
    this.passedActiveAttemptFlag = true;
    this.sessionSkippedKeyIds.add(skippedKey.keyId);
    this.emitEvent({
      type: 'passed',
      attemptId: skippedId,
      skippedKeyId: skippedKey.keyId,
      skippedKeyName: skippedKey.keyName,
    });
    this.emitEvent({
      type: 'key_skipped_session',
      keyId: skippedKey.keyId,
      keyName: skippedKey.keyName,
      reason: 'User clicked Pass',
    });
    this.activeAttemptController.abort(new Error('USER_PASS_KEY'));
    return true;
  }

  /**
   * Serializes execution so only one request executes at a time within this workflow pool.
   */
  executeRequest<T extends { text?: string }>(
    executeAttempt: (params: ApiKeyPoolAttemptParams) => Promise<T>,
    options: {
      signal?: AbortSignal;
      onChunk?: (delta: string) => void;
      statusMessage?: string;
    } = {}
  ): Promise<T & { keyId: string; keyName: string; attemptId: number }> {
    const run = async (): Promise<T & { keyId: string; keyName: string; attemptId: number }> => {
      return this.executeSerialized(executeAttempt, options);
    };
    const chained = this.queueTail.then(run, run);
    this.queueTail = chained.then(
      () => undefined,
      () => undefined
    );
    return chained;
  }

  private async refreshPoolIfAvailable(): Promise<void> {
    if (!this.refreshKeys) return;
    try {
      const latest = await this.refreshKeys();
      if (Array.isArray(latest)) {
        this.updateKeys(latest);
      }
    } catch {
      // keep existing pool snapshot on transient listing failure
    }
  }

  private async executeSerialized<T extends { text?: string }>(
    executeAttempt: (params: ApiKeyPoolAttemptParams) => Promise<T>,
    options: {
      signal?: AbortSignal;
      onChunk?: (delta: string) => void;
      statusMessage?: string;
    }
  ): Promise<T & { keyId: string; keyName: string; attemptId: number }> {
    if (options.signal?.aborted) {
      throw new AiClientError({
        code: 'REQUEST_ABORTED',
        statusCode: 499,
        provider: this.provider,
        message: 'Generation cancelled before request start.',
      });
    }

    await this.refreshPoolIfAvailable();

    if (this.pool.length === 0) {
      throw new AiClientError({
        code: 'MISSING_API_KEY',
        statusCode: 400,
        httpStatus: 400,
        provider: this.provider,
        message: `No saved API keys found for ${this.provider}. Add an API key in API Manager first.`,
      });
    }

    if (this.publishToGlobalStore) {
      workflowLiveStore.registerActivePassHandler(() => this.passActiveAttempt());
      workflowLiveStore.patch({
        isRunning: true,
        http400Error: null,
        autoPausedRateLimit: false,
        statusMessage: options.statusMessage ?? `${this.provider} request active`,
      });
    }

    const keysFailedTransientInCycle = new Set<string>();
    const leasedKeyIds = new Set<string>();

    try {
      while (true) {
        if (options.signal?.aborted) {
          this.emitEvent({ type: 'cancelled' });
          throw new AiClientError({
            code: 'REQUEST_ABORTED',
            statusCode: 499,
            provider: this.provider,
            message: `${this.provider} request was cancelled.`,
          });
        }

        const nowMs = this.now();
        const findCandidateIdx = (startAt: number): number | null => {
          if (this.pool.length === 0) return null;
          this.expireElapsedCooldowns(nowMs);
          for (let offset = 0; offset < this.pool.length; offset += 1) {
            const idx = (startAt + offset) % this.pool.length;
            const k = this.pool[idx];
            if (
              this.isKeyEligible(k, nowMs) &&
              !keysFailedTransientInCycle.has(k.keyId) &&
              !leasedKeyIds.has(k.keyId)
            ) {
              return idx;
            }
          }
          return null;
        };

        let nextIdx = findCandidateIdx(this.activeCursor);
        let activeLease: ApiKeyLease | null = null;
        while (nextIdx !== null) {
          const candidate = this.pool[nextIdx];
          activeLease = sharedApiKeyLeaseRegistry.tryAcquire(
            candidate.userId,
            candidate.provider,
            candidate.keyId
          );
          if (activeLease) break;
          leasedKeyIds.add(candidate.keyId);
          nextIdx = findCandidateIdx((nextIdx + 1) % this.pool.length);
        }

        if (nextIdx === null && leasedKeyIds.size > 0) {
          // Every currently eligible key is leased by another pool in this runtime.
          // Wait briefly, then re-evaluate rather than selecting a conflicting key.
          await this.sleepFn(100, options.signal);
          leasedKeyIds.clear();
          continue;
        }

        if (nextIdx === null) {
          const cooling = this.getCoolingDownInfos(nowMs);
          if (cooling.length === 0) {
            throw new AiClientError({
              code: 'EXPIRED_OR_REVOKED_KEY',
              statusCode: 401,
              provider: this.provider,
              message: `All saved API keys for ${this.provider} were skipped or unavailable for this session. Completed results remain preserved.`,
            });
          }

          // Enter Auto-Pause and check pool every 10s (without overriding known cooldowns)
          while (true) {
            if (options.signal?.aborted) {
              this.emitEvent({ type: 'cancelled' });
              throw new AiClientError({
                code: 'REQUEST_ABORTED',
                statusCode: 499,
                provider: this.provider,
                message: `${this.provider} workflow cancelled while waiting for quota recovery.`,
              });
            }

            const checkNow = this.now();
            await this.refreshPoolIfAvailable();
            // On auto-resume, prefer Key 1 (index 0) first if eligible, else next eligible key
            const key1Check = this.findNextEligibleIndex(0, checkNow);
            if (key1Check !== null) {
              keysFailedTransientInCycle.clear();
              nextIdx = key1Check;
              const resumedKey = this.pool[key1Check];
              this.emitEvent({
                type: 'auto_resumed',
                keyId: resumedKey.keyId,
                keyName: resumedKey.keyName,
              });
              this.publishState({
                autoPausedRateLimit: false,
                nextRecoveryCheckAtMs: null,
                earliestCooldownResetAtMs: null,
                statusMessage: `Resumed using ${resumedKey.keyName}`,
              });
              break;
            }

            const coolingInfos = this.getCoolingDownInfos(checkNow);
            if (coolingInfos.length === 0) {
              throw new AiClientError({
                code: 'PROVIDER_RATE_LIMITED',
                statusCode: 429,
                provider: this.provider,
                message: `All ${this.provider} keys became unavailable during recovery.`,
              });
            }

            const earliestReset = Math.min(...coolingInfos.map((c) => c.resetAtMs));
            const nextCheckAt = checkNow + this.recoveryPollIntervalMs;
            this.emitEvent({
              type: 'auto_paused',
              nextCheckAtMs: nextCheckAt,
              earliestResetAtMs: earliestReset,
              coolingDownKeys: coolingInfos,
            });
            this.publishState({
              autoPausedRateLimit: true,
              canPass: false,
              nextRecoveryCheckAtMs: nextCheckAt,
              earliestCooldownResetAtMs: earliestReset,
              statusMessage: `All ${this.provider} keys cooling down. Auto-checking pool every ${Math.round(this.recoveryPollIntervalMs / 1000)}s...`,
            });

            await this.sleepFn(this.recoveryPollIntervalMs, options.signal);
          }
        }

        // The rate-limit recovery path selects a key separately; acquire its lease
        // synchronously before dispatch so another pool cannot claim it in between.
        if (nextIdx !== null && !activeLease) {
          const resumedCandidate = this.pool[nextIdx];
          activeLease = sharedApiKeyLeaseRegistry.tryAcquire(
            resumedCandidate.userId,
            resumedCandidate.provider,
            resumedCandidate.keyId
          );
          if (!activeLease) {
            leasedKeyIds.add(resumedCandidate.keyId);
            continue;
          }
        }

        this.activeCursor = nextIdx;
        const currentKey = this.pool[nextIdx];
        this.activeKey = currentKey;

        // Bounded retries are reserved for failures explicitly proven to occur before dispatch.
        let transientRetryCount = 0;
        let rotateReason: string | null = null;

        try {
          while (true) {
            if (activeLease && !activeLease.renew()) {
              leasedKeyIds.add(currentKey.keyId);
              rotateReason = 'API key lease expired before request dispatch';
              break;
            }
            if (options.signal?.aborted) {
            this.emitEvent({ type: 'cancelled' });
            throw new AiClientError({
              code: 'REQUEST_ABORTED',
              statusCode: 499,
              provider: this.provider,
              message: `${this.provider} request was cancelled.`,
            });
          }

          const attemptId = ++this.attemptCounter;
          const attemptController = new AbortController();
          this.activeAttemptId = attemptId;
          this.activeAttemptController = attemptController;
          this.passedActiveAttemptFlag = false;

          const onOuterAbort = () => {
            attemptController.abort(options.signal?.reason ?? new Error('CANCELLED'));
          };
          options.signal?.addEventListener('abort', onOuterAbort, { once: true });

          this.emitEvent({
            type: 'attempt_start',
            attemptId,
            keyId: currentKey.keyId,
            keyName: currentKey.keyName,
            retryAttempt: transientRetryCount,
          });
          this.publishState({
            activeKeyId: currentKey.keyId,
            activeKeyName: currentKey.keyName,
            canPass: true,
            activeAttemptId: attemptId,
            autoPausedRateLimit: false,
            statusMessage:
              transientRetryCount > 0
                ? `${this.provider} · ${currentKey.keyName} (Retry ${transientRetryCount}/2)`
                : `${this.provider} · ${currentKey.keyName}`,
          });

          try {
            const rawResult = await executeAttempt({
              attemptId,
              key: currentKey,
              signal: attemptController.signal,
              responseStartTimeoutMs: this.responseStartTimeoutMs,
              overallTimeoutMs: this.overallTimeoutMs,
              onChunkSafe: (delta: string) => {
                if (
                  this.passedAttemptIds.has(attemptId) ||
                  attemptController.signal.aborted ||
                  options.signal?.aborted
                ) {
                  return;
                }
                options.onChunk?.(delta);
              },
              onResponseStart: () => {
                // Keep live status active once streaming/headers begin
              },
            });

            // Fence against late completion from a Passed or aborted attempt
            if (
              this.passedAttemptIds.has(attemptId) ||
              this.passedActiveAttemptFlag ||
              options.signal?.aborted ||
              attemptController.signal.aborted
            ) {
              if (options.signal?.aborted) {
                throw new AiClientError({
                  code: 'REQUEST_ABORTED',
                  statusCode: 499,
                  provider: this.provider,
                  message: `${this.provider} request was cancelled.`,
                });
              }
              if (attemptController.signal.aborted && !this.passedAttemptIds.has(attemptId)) {
                throw new AiClientError({
                  code: 'REQUEST_TIMEOUT',
                  statusCode: 504,
                  provider: this.provider,
                  retryable: true,
                  message: `${this.provider} attempt aborted before completion.`,
                });
              }
              rotateReason = 'User passed active key';
              break;
            }

            // Success -> stick with currentKey (`activeCursor` remains `nextIdx`)
            keysFailedTransientInCycle.clear();
            return {
              ...rawResult,
              keyId: currentKey.keyId,
              keyName: currentKey.keyName,
              attemptId,
            };
          } catch (rawErr) {
            if (options.signal?.aborted) {
              this.emitEvent({ type: 'cancelled' });
              throw new AiClientError({
                code: 'REQUEST_ABORTED',
                statusCode: 499,
                provider: this.provider,
                message: `${this.provider} request was cancelled.`,
              });
            }

            // Check if this attempt was aborted due to user Pass
            if (this.passedActiveAttemptFlag || this.passedAttemptIds.has(attemptId)) {
              rotateReason = 'User passed active key';
              break;
            }

            const err =
              rawErr instanceof AiClientError
                ? rawErr
                : new AiClientError({
                    code: 'PROVIDER_UNAVAILABLE',
                    statusCode: 502,
                    provider: this.provider,
                    message: rawErr instanceof Error ? rawErr.message : String(rawErr),
                  });

            // Opt-in policy: one attempt only; never rotate or retry auth/quota/pre-send failures.
            if (this.failFast && (isHttp401Error(err) || isHttp403Error(err) || isHttp429Error(err) || isTransientRetryableError(err))) {
              throw err;
            }

            // 1. HTTP 400: Stop affected request immediately, NO key rotation, surface Error Details + Retry After Fix
            if (isHttp400ConfigurationError(err)) {
              const details: WorkflowErrorDetails = err.errorDetails ?? {
                httpStatus: err.httpStatus ?? 400,
                code: err.code,
                provider: this.provider,
                summary: err.message,
                possibleCause: 'Invalid request payload, parameters, or provider configuration.',
                suggestedFix: 'Fix the invalid parameter or model setting, then click Retry After Fix.',
                rawDetails: err.message,
              };
              const enrichedErr = new AiClientError({
                code: err.code,
                statusCode: 400,
                httpStatus: err.httpStatus ?? 400,
                provider: this.provider,
                errorDetails: details,
                message: err.message,
              });
              this.emitEvent({ type: 'http_400_error', details });
              this.publishState({
                http400Error: details,
                canPass: false,
                statusMessage: `HTTP 400 Error (${currentKey.keyName})`,
              });
              throw enrichedErr;
            }

            // 2. HTTP 401: Skip key for current generation session only; switch immediately
            if (isHttp401Error(err)) {
              this.sessionSkippedKeyIds.add(currentKey.keyId);
              this.emitEvent({
                type: 'key_skipped_session',
                keyId: currentKey.keyId,
                keyName: currentKey.keyName,
                reason: 'HTTP 401 unauthorized (skipped for session)',
                httpStatus: 401,
              });
              rotateReason = 'HTTP 401 unauthorized';
              break;
            }

            // 3. HTTP 403 (ALL 403 responses): Skip key for current session; switch immediately
            if (isHttp403Error(err)) {
              this.sessionSkippedKeyIds.add(currentKey.keyId);
              this.emitEvent({
                type: 'key_skipped_session',
                keyId: currentKey.keyId,
                keyName: currentKey.keyName,
                reason: 'HTTP 403 forbidden (skipped for session)',
                httpStatus: 403,
              });
              rotateReason = 'HTTP 403 forbidden';
              break;
            }

            // 4. HTTP 429: NEVER retry same key immediately. Respect known reset or skip for session if unknown.
            if (isHttp429Error(err)) {
              if (err.retryResetKnown && typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0) {
                const resetAtMs = this.now() + err.retryAfterMs;
                this.coolingDownUntilByKeyId.set(currentKey.keyId, resetAtMs);
                this.emitEvent({
                  type: 'key_cooling_down',
                  keyId: currentKey.keyId,
                  keyName: currentKey.keyName,
                  resetAtMs,
                  retryAfterMs: err.retryAfterMs,
                });
              } else {
                this.sessionSkippedKeyIds.add(currentKey.keyId);
                this.emitEvent({
                  type: 'key_skipped_session',
                  keyId: currentKey.keyId,
                  keyName: currentKey.keyName,
                  reason: 'HTTP 429 rate-limited (reset time unknown; skipped for session)',
                  httpStatus: 429,
                });
              }
              rotateReason = 'HTTP 429 rate limit';
              break;
            }

            // 5. Retry only when the transport explicitly confirms the request was not dispatched.
            if (isTransientRetryableError(err) && transientRetryCount < 2) {
              const delayMs =
                this.transientRetryDelaysMs[transientRetryCount] ??
                this.transientRetryDelaysMs[this.transientRetryDelaysMs.length - 1];
              transientRetryCount += 1;
              this.emitEvent({
                type: 'transient_retry',
                keyId: currentKey.keyId,
                keyName: currentKey.keyName,
                retryNumber: transientRetryCount,
                delayMs,
                reason: err.message,
              });
              this.publishState({
                canPass: false,
                statusMessage: currentKey.keyName + ' pre-send error — retrying (' + transientRetryCount + '/2) in ' + Math.round(delayMs / 1000) + 's...',
              });
              await this.sleepFn(delayMs, options.signal);
              continue;
            }

            // 6. Rotate only after a retryable pre-send failure. Post-send timeouts and
            // ambiguous 5xx/network failures must propagate without another request.
            if (isTransientRetryableError(err)) {
              keysFailedTransientInCycle.add(currentKey.keyId);
              rotateReason = 'Exhausted safe pre-send retries';

              // Check if every remaining non-skipped, non-cooling key already failed in this cycle
              const remainingOtherEligible = this.pool.some(
                (k) =>
                  k.keyId !== currentKey.keyId &&
                  this.isKeyEligible(k, this.now()) &&
                  !keysFailedTransientInCycle.has(k.keyId)
              );
              const anyCoolingDown = this.getCoolingDownInfos(this.now()).length > 0;
              if (!remainingOtherEligible && !anyCoolingDown) {
                throw err;
              }
              break;
            }

            // Unknown/other non-rotatable error (e.g. insufficient credits) -> propagate cleanly
            if (err.code === 'INSUFFICIENT_CREDITS') {
              this.sessionSkippedKeyIds.add(currentKey.keyId);
              this.emitEvent({
                type: 'key_skipped_session',
                keyId: currentKey.keyId,
                keyName: currentKey.keyName,
                reason: 'Insufficient credits (skipped for session)',
                httpStatus: 402,
              });
              const anyOther = this.pool.some(
                (k) => k.keyId !== currentKey.keyId && this.isKeyEligible(k, this.now())
              );
              if (anyOther || this.getCoolingDownInfos(this.now()).length > 0) {
                rotateReason = 'Insufficient credits';
                break;
              }
            }

            throw err;
          } finally {
            options.signal?.removeEventListener('abort', onOuterAbort);
            if (this.activeAttemptId === attemptId) {
              this.activeAttemptId = null;
              this.activeAttemptController = null;
              this.activeKey = null;
              this.passedActiveAttemptFlag = false;
            }
          }
          }
        } finally {
          activeLease?.release();
        }

        // Advance cursor circularly (Key 1 -> Key 2 -> ... -> Key N -> Key 1)
        const prevIdx = this.activeCursor;
        const nextCursor = (this.activeCursor + 1) % this.pool.length;
        const rotatedIdx = this.findNextEligibleIndex(nextCursor, this.now());
        if (rotatedIdx !== null) {
          this.activeCursor = rotatedIdx;
          const fromKey = this.pool[prevIdx];
          const toKey = this.pool[rotatedIdx];
          if (fromKey && toKey && fromKey.keyId !== toKey.keyId) {
            this.emitEvent({
              type: 'key_rotated',
              fromKeyName: fromKey.keyName,
              toKeyName: toKey.keyName,
              reason: rotateReason || 'Key rotation',
            });
          }
        } else {
          this.activeCursor = nextCursor;
        }
      }
    } finally {
      if (this.publishToGlobalStore) {
        const keep400 = workflowLiveStore.getSnapshot().http400Error !== null;
        workflowLiveStore.resetIdle({ keepHttp400Error: keep400 });
      }
    }
  }
}

// Helper to type-narrow unused import warnings away while ensuring AiGenerationResult compatibility
export type WorkflowExecutionResult = AiGenerationResult;
