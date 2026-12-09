export interface ApiKeyLease {
  /** Extend this lease only while the caller still owns the current lease token. */
  renew(ttlMs?: number): boolean;
  /** Release is safe to call repeatedly and cannot release a newer owner's lease. */
  release(): void;
}

interface LeaseRecord {
  token: symbol;
  expiresAt: number;
}

function normalizeTtl(ttlMs: number, fallback: number): number {
  return Number.isFinite(ttlMs) && ttlMs > 0 ? Math.max(100, Math.floor(ttlMs)) : fallback;
}

/**
 * Process-local, owner-scoped lease coordination shared by every pool manager
 * in this runtime. A lease token fences stale releases after expiration/reacquire.
 */
export class ApiKeyLeaseRegistry {
  private readonly leases = new Map<string, LeaseRecord>();

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly defaultTtlMs = 90_000
  ) {}

  tryAcquire(
    ownerUid: string,
    provider: string,
    keyId: string,
    ttlMs = this.defaultTtlMs
  ): ApiKeyLease | null {
    const owner = typeof ownerUid === 'string' ? ownerUid.trim() : '';
    const providerId = typeof provider === 'string' ? provider.trim() : '';
    const id = typeof keyId === 'string' ? keyId.trim() : '';
    if (!owner || !providerId || !id) return null;

    const leaseKey = JSON.stringify([owner, providerId, id]);
    const nowMs = this.now();
    const current = this.leases.get(leaseKey);
    if (current && current.expiresAt > nowMs) return null;

    const token = Symbol('api-key-lease');
    const ttl = normalizeTtl(ttlMs, this.defaultTtlMs);
    this.leases.set(leaseKey, { token, expiresAt: nowMs + ttl });
    let released = false;

    return {
      renew: (nextTtlMs = ttl) => {
        if (released) return false;
        const active = this.leases.get(leaseKey);
        const renewNow = this.now();
        if (!active || active.token !== token || active.expiresAt <= renewNow) {
          if (active?.token === token) this.leases.delete(leaseKey);
          released = true;
          return false;
        }
        active.expiresAt = renewNow + normalizeTtl(nextTtlMs, ttl);
        return true;
      },
      release: () => {
        if (released) return;
        released = true;
        if (this.leases.get(leaseKey)?.token === token) {
          this.leases.delete(leaseKey);
        }
      },
    };
  }
}

export const sharedApiKeyLeaseRegistry = new ApiKeyLeaseRegistry();
