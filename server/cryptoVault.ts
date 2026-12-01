import crypto from 'node:crypto';

export const VAULT_ENCRYPTION_ALGORITHM = 'aes-256-gcm' as const;
export const VAULT_IV_BYTES = 12;
export const VAULT_AUTH_TAG_BYTES = 16;
export const VAULT_KEY_BYTES = 32;
export const MIN_MASTER_KEY_SECRET_LENGTH = 16;

const HKDF_SALT = Buffer.from('cinematic-ai-studio-byok-vault-v1', 'utf8');
const HKDF_INFO = Buffer.from('aes-256-gcm-key-encryption', 'utf8');

export class VaultCryptoError extends Error {
  readonly code:
    | 'VAULT_MASTER_KEY_MISSING'
    | 'VAULT_MASTER_KEY_INVALID'
    | 'VAULT_INVALID_PLAINTEXT'
    | 'VAULT_INVALID_PAYLOAD'
    | 'VAULT_DECRYPTION_FAILED';

  constructor(
    code: VaultCryptoError['code'],
    message: string
  ) {
    super(message);
    this.name = 'VaultCryptoError';
    this.code = code;
  }
}

export interface EncryptedSecretPayload {
  encryptedApiKey: string;
  iv: string;
  authTag: string;
  algorithm: typeof VAULT_ENCRYPTION_ALGORITHM;
}

export interface VaultCryptoOptions {
  aad?: string;
  masterKeyOverride?: string;
}

/**
 * Resolves the 256-bit master encryption key strictly from process.env.BYOK_MASTER_KEY
 * (or an explicit unit-test override). Never falls back to any hardcoded key.
 */
export function resolveMasterKeyBuffer(masterKeyOverride?: string): Buffer {
  const raw = masterKeyOverride !== undefined ? masterKeyOverride : process.env.BYOK_MASTER_KEY;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new VaultCryptoError(
      'VAULT_MASTER_KEY_MISSING',
      'BYOK_MASTER_KEY is not configured in server secrets.'
    );
  }

  const trimmed = raw.trim();

  // Option 1: Exact 64-character hex string -> 32 raw bytes
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    const hexBuf = Buffer.from(trimmed, 'hex');
    if (hexBuf.length === VAULT_KEY_BYTES) {
      return hexBuf;
    }
  }

  // Option 2: Valid base64 encoding of 32 raw bytes (standard 44-char base64 with/without padding)
  if (/^[A-Za-z0-9+/]{42,44}={0,2}$/.test(trimmed)) {
    const b64Buf = Buffer.from(trimmed, 'base64');
    if (b64Buf.length === VAULT_KEY_BYTES) {
      return b64Buf;
    }
  }

  // Option 3: High-entropy secret passphrase (>= 16 chars) -> derive 32-byte key via HKDF-SHA256
  if (Buffer.byteLength(trimmed, 'utf8') < MIN_MASTER_KEY_SECRET_LENGTH) {
    throw new VaultCryptoError(
      'VAULT_MASTER_KEY_INVALID',
      'BYOK_MASTER_KEY must be a 64-char hex key, 32-byte base64 key, or a secret of at least 16 characters.'
    );
  }

  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(trimmed, 'utf8'),
    HKDF_SALT,
    HKDF_INFO,
    VAULT_KEY_BYTES
  );
  return Buffer.from(derived);
}

export function isMasterKeyConfigured(masterKeyOverride?: string): boolean {
  try {
    resolveMasterKeyBuffer(masterKeyOverride);
    return true;
  } catch {
    return false;
  }
}

/**
 * Encrypts a raw API key using AES-256-GCM with a unique random 12-byte IV.
 * Returns base64-encoded ciphertext, IV, and GCM authentication tag.
 */
export function encryptApiKey(
  plaintextApiKey: string,
  options?: VaultCryptoOptions
): EncryptedSecretPayload {
  if (typeof plaintextApiKey !== 'string') {
    throw new VaultCryptoError('VAULT_INVALID_PLAINTEXT', 'API key must be a string.');
  }
  const normalized = plaintextApiKey.trim();
  if (normalized.length === 0 || normalized.length > 2048) {
    throw new VaultCryptoError(
      'VAULT_INVALID_PLAINTEXT',
      'API key length must be between 1 and 2048 characters.'
    );
  }

  const masterKey = resolveMasterKeyBuffer(options?.masterKeyOverride);
  const iv = crypto.randomBytes(VAULT_IV_BYTES);
  const cipher = crypto.createCipheriv(VAULT_ENCRYPTION_ALGORITHM, masterKey, iv, {
    authTagLength: VAULT_AUTH_TAG_BYTES,
  });

  if (options?.aad) {
    cipher.setAAD(Buffer.from(options.aad, 'utf8'));
  }

  const encrypted = Buffer.concat([cipher.update(normalized, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    encryptedApiKey: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
    algorithm: VAULT_ENCRYPTION_ALGORITHM,
  };
}

function decodeStrictBase64(value: unknown, fieldName: string): Buffer {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new VaultCryptoError(
      'VAULT_INVALID_PAYLOAD',
      `Encrypted payload is missing valid ${fieldName}.`
    );
  }
  const trimmed = value.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) {
    throw new VaultCryptoError(
      'VAULT_INVALID_PAYLOAD',
      `Encrypted payload ${fieldName} is malformed.`
    );
  }
  const buf = Buffer.from(trimmed, 'base64');
  if (buf.length === 0) {
    throw new VaultCryptoError(
      'VAULT_INVALID_PAYLOAD',
      `Encrypted payload ${fieldName} cannot be empty.`
    );
  }
  return buf;
}

/**
 * Decrypts an AES-256-GCM encrypted API key payload.
 * Rejects invalid IV lengths, missing/invalid authTags, or tampered ciphertext/AAD.
 */
export function decryptApiKey(
  payload: { encryptedApiKey: string; iv: string; authTag: string },
  options?: VaultCryptoOptions
): string {
  if (!payload || typeof payload !== 'object') {
    throw new VaultCryptoError('VAULT_INVALID_PAYLOAD', 'Encrypted payload must be an object.');
  }

  const masterKey = resolveMasterKeyBuffer(options?.masterKeyOverride);
  const ivBuf = decodeStrictBase64(payload.iv, 'iv');
  const authTagBuf = decodeStrictBase64(payload.authTag, 'authTag');
  const ciphertextBuf = decodeStrictBase64(payload.encryptedApiKey, 'encryptedApiKey');

  if (ivBuf.length !== VAULT_IV_BYTES) {
    throw new VaultCryptoError('VAULT_INVALID_PAYLOAD', 'Invalid AES-GCM IV length.');
  }
  if (authTagBuf.length !== VAULT_AUTH_TAG_BYTES) {
    throw new VaultCryptoError('VAULT_INVALID_PAYLOAD', 'Invalid AES-GCM authentication tag length.');
  }

  try {
    const decipher = crypto.createDecipheriv(VAULT_ENCRYPTION_ALGORITHM, masterKey, ivBuf, {
      authTagLength: VAULT_AUTH_TAG_BYTES,
    });
    decipher.setAuthTag(authTagBuf);
    if (options?.aad) {
      decipher.setAAD(Buffer.from(options.aad, 'utf8'));
    }
    const decrypted = Buffer.concat([decipher.update(ciphertextBuf), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new VaultCryptoError(
      'VAULT_DECRYPTION_FAILED',
      'Failed to authenticate or decrypt stored API key payload.'
    );
  }
}

/**
 * Masks an API key so the full secret is never exposed.
 * - Normal keys (> 8 chars): reveals only the last 4 characters ("••••••••1234").
 * - Short keys (5–8 chars): reveals at most the last 2 characters ("••••12").
 * - Very short / empty / non-string values (<= 4 chars): reveals zero characters ("••••" / "••••••••").
 */
export function maskApiKey(rawKey: unknown): string {
  if (typeof rawKey !== 'string') {
    return '••••••••';
  }
  const trimmed = rawKey.trim();
  if (trimmed.length === 0) {
    return '••••••••';
  }
  if (trimmed.length <= 4) {
    return '••••';
  }
  if (trimmed.length <= 8) {
    return `••••${trimmed.slice(-2)}`;
  }
  return `••••••••${trimmed.slice(-4)}`;
}
