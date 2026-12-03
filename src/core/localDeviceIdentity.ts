/**
 * Stable, device-scoped identity for Local Mode.
 *
 * This identifier is a local data namespace, NOT an authentication credential.
 * Never send it to a server as proof of identity or use it to authorize Gateway
 * requests. A server-backed session must be designed separately.
 */

export interface LocalDeviceIdentity {
  ownerUid: string;
  createdAt: string;
  schemaVersion: 1;
}

interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const STORAGE_KEY = 'chicken.local-device-identity.v1';
const ID_PREFIX = 'device_';

function isValidIdentity(value: unknown): value is LocalDeviceIdentity {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<LocalDeviceIdentity>;
  return (
    candidate.schemaVersion === 1 &&
    typeof candidate.ownerUid === 'string' &&
    /^device_[0-9a-f-]{36}$/i.test(candidate.ownerUid) &&
    typeof candidate.createdAt === 'string' &&
    Number.isFinite(Date.parse(candidate.createdAt))
  );
}

function createOwnerUid(cryptoProvider: Crypto): string {
  if (typeof cryptoProvider.randomUUID === 'function') {
    return `${ID_PREFIX}${cryptoProvider.randomUUID()}`;
  }

  // randomUUID is not available in every supported WebView. getRandomValues
  // remains cryptographically secure and avoids Math.random for identifiers.
  const bytes = new Uint8Array(16);
  cryptoProvider.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0'));
  const uuid = [
    hex.slice(0, 4).join(''),
    hex.slice(4, 6).join(''),
    hex.slice(6, 8).join(''),
    hex.slice(8, 10).join(''),
    hex.slice(10, 16).join(''),
  ].join('-');
  return `${ID_PREFIX}${uuid}`;
}

/**
 * Returns the persistent device identity, creating one on first use.
 * Storage errors are surfaced so callers can avoid silently switching owners.
 */
export function getOrCreateLocalDeviceIdentity(
  storage: KeyValueStorage = window.localStorage,
  cryptoProvider: Crypto = globalThis.crypto
): LocalDeviceIdentity {
  if (!cryptoProvider?.getRandomValues) {
    throw new Error('Secure random generation is unavailable on this device.');
  }

  const existing = storage.getItem(STORAGE_KEY);
  if (existing) {
    try {
      const parsed: unknown = JSON.parse(existing);
      if (isValidIdentity(parsed)) return parsed;
    } catch {
      // Replace malformed local identity with a fresh, versioned record.
    }
  }

  const identity: LocalDeviceIdentity = {
    ownerUid: createOwnerUid(cryptoProvider),
    createdAt: new Date().toISOString(),
    schemaVersion: 1,
  };
  storage.setItem(STORAGE_KEY, JSON.stringify(identity));
  return identity;
}
