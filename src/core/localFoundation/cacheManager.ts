import type { ResourceMonitor } from './resourceMonitor';
import type { CacheEntryMetadata, CacheNamespace, CacheStats } from './types';

interface CacheRecord<T = unknown> {
  meta: CacheEntryMetadata;
  value: T;
}

const PROTECTED_KEY_PREFIXES = [
  'novel_project:',
  'approved_snapshot:',
  'rollback:',
  'story_bible:',
  'chapter_source:',
] as const;

const BYTES_PER_MB = 1024 * 1024;
const DEFAULT_TTL_MS = 10 * 60 * 1000; // 10 minutes for transient derived cache

function estimateByteSize(value: unknown): number {
  try {
    if (typeof value === 'string') return value.length * 2;
    const serialized = JSON.stringify(value);
    return serialized ? serialized.length * 2 : 64;
  } catch {
    return 1024;
  }
}

export class ProtectedDataCacheError extends Error {
  constructor(key: string) {
    super(
      `CacheManager refused key "${key}": durable project, snapshot, or rollback data must live in ProjectDataManager, not transient cache.`
    );
    this.name = 'ProtectedDataCacheError';
  }
}

export class CacheManager {
  private readonly store = new Map<string, CacheRecord>();
  private readonly resourceMonitor?: ResourceMonitor;
  private maxBytes: number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private protectedRejections = 0;

  constructor(options: { maxBytes?: number; resourceMonitor?: ResourceMonitor } = {}) {
    this.resourceMonitor = options.resourceMonitor;
    this.maxBytes =
      options.maxBytes ??
      (this.resourceMonitor
        ? this.resourceMonitor.getCachedSnapshot().executionProfile.recommendedCacheLimitMb *
          BYTES_PER_MB
        : 64 * BYTES_PER_MB);
  }

  private resolveEffectiveBudgetBytes(): number {
    if (!this.resourceMonitor) return this.maxBytes;
    const recommendedBytes =
      this.resourceMonitor.getCachedSnapshot().executionProfile.recommendedCacheLimitMb *
      BYTES_PER_MB;
    return Math.min(this.maxBytes, recommendedBytes);
  }

  private assertTransientKey(key: string): void {
    const normalized = key.trim().toLowerCase();
    for (const prefix of PROTECTED_KEY_PREFIXES) {
      if (normalized.startsWith(prefix)) {
        this.protectedRejections += 1;
        throw new ProtectedDataCacheError(key);
      }
    }
  }

  setMaxBytes(maxBytes: number): void {
    this.maxBytes = Math.max(1024, maxBytes);
    this.pruneToBudget();
  }

  set<T>(
    key: string,
    value: T,
    options: {
      namespace?: CacheNamespace;
      projectId?: string | null;
      ttlMs?: number;
      nowMs?: number;
    } = {}
  ): void {
    this.assertTransientKey(key);
    const nowMs = options.nowMs ?? Date.now();
    const sizeBytes = estimateByteSize(value);
    const effectiveLimit = this.resolveEffectiveBudgetBytes();

    // Never store a single transient item larger than 50% of current budget
    if (sizeBytes > Math.max(2048, Math.floor(effectiveLimit * 0.5))) {
      return;
    }

    if (this.store.has(key)) {
      this.store.delete(key);
    }

    const record: CacheRecord<T> = {
      meta: {
        key,
        namespace: options.namespace ?? 'derived_metadata',
        projectId: options.projectId ?? null,
        sizeBytes,
        createdAtMs: nowMs,
        lastAccessedAtMs: nowMs,
        expiresAtMs: nowMs + (options.ttlMs ?? DEFAULT_TTL_MS),
      },
      value,
    };

    this.store.set(key, record);
    this.pruneToBudget(nowMs);
  }

  get<T>(key: string, nowMs = Date.now()): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (entry.meta.expiresAtMs <= nowMs) {
      this.store.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Refresh LRU order (delete + re-insert at tail of Map)
    this.store.delete(key);
    entry.meta.lastAccessedAtMs = nowMs;
    this.store.set(key, entry);
    this.hits += 1;
    return entry.value as T;
  }

  async getOrCompute<T>(
    key: string,
    compute: () => Promise<T> | T,
    options: {
      namespace?: CacheNamespace;
      projectId?: string | null;
      ttlMs?: number;
    } = {}
  ): Promise<{ value: T; fromCache: boolean }> {
    const cached = this.get<T>(key);
    if (cached !== undefined) {
      return { value: cached, fromCache: true };
    }
    const value = await compute();
    this.set(key, value, options);
    return { value, fromCache: false };
  }

  invalidate(key: string): boolean {
    return this.store.delete(key);
  }

  invalidateProject(projectId: string): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.meta.projectId === projectId) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  invalidateNamespace(namespace: CacheNamespace): number {
    let removed = 0;
    for (const [key, entry] of this.store.entries()) {
      if (entry.meta.namespace === namespace) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  pruneToBudget(nowMs = Date.now()): number {
    let evictedNow = 0;
    // Pass 1: Remove expired items
    for (const [key, entry] of this.store.entries()) {
      if (entry.meta.expiresAtMs <= nowMs) {
        this.store.delete(key);
        evictedNow += 1;
      }
    }

    // Pass 2: Enforce effective LRU byte budget
    const limit = this.resolveEffectiveBudgetBytes();
    let totalBytes = 0;
    for (const entry of this.store.values()) {
      totalBytes += entry.meta.sizeBytes;
    }

    if (totalBytes > limit) {
      for (const [key, entry] of this.store.entries()) {
        if (totalBytes <= limit) break;
        this.store.delete(key);
        totalBytes -= entry.meta.sizeBytes;
        evictedNow += 1;
      }
    }

    this.evictions += evictedNow;
    return evictedNow;
  }

  clear(): number {
    const count = this.store.size;
    this.store.clear();
    return count;
  }

  getStats(): CacheStats {
    let usedBytes = 0;
    for (const entry of this.store.values()) {
      usedBytes += entry.meta.sizeBytes;
    }
    return {
      entriesCount: this.store.size,
      usedBytes,
      maxBytes: this.resolveEffectiveBudgetBytes(),
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      protectedRejections: this.protectedRejections,
    };
  }
}
