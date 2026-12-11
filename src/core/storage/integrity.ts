import type { NovelProject } from '../types';
import {
  computeLegacyNovelChaptersDigest,
  computeNovelChaptersDigest,
  computeProjectCurrentNovelDigest,
} from '../twoStageProcess';

const textEncoder = new TextEncoder();

export interface CanonicalChapterDigestInput {
  chapter_id: string;
  title: string;
  compiled_text: string;
}

export interface BackupEnvelopeHeader {
  schema_version: '1.0';
  backup_id: string;
  owner_uid: string;
  label: string;
  created_at: string;
  projects_count: number;
  sha256_digest: string;
  fnv1a_compat_digest: string;
}

export interface VerifiedBackupEnvelope<T> extends BackupEnvelopeHeader {
  payload: T;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function getWebCryptoSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('Web Crypto SubtleCrypto is unavailable in this runtime.');
  }
  return subtle;
}

/**
 * Computes a lowercase SHA-256 hex digest using standard Web Crypto (Node 22 + Browser/Android WebView).
 */
export async function computeSha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? textEncoder.encode(input) : input;
  const normalized = new Uint8Array(bytes.byteLength);
  normalized.set(bytes);
  const digest = await getWebCryptoSubtle().digest('SHA-256', normalized.buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function verifySha256Hex(
  input: string | Uint8Array,
  expectedHex: string
): Promise<boolean> {
  const normalizedExpected = expectedHex.trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedExpected)) {
    return false;
  }
  const actual = await computeSha256Hex(input);
  if (actual.length !== normalizedExpected.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual.charCodeAt(i) ^ normalizedExpected.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Deterministic JSON serialization sorting object keys recursively so SHA-256
 * checksums remain stable across runtimes.
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalJsonStringify(record[key])}`)
    .join(',')}}`;
}

/**
 * Computes the current canonical SHA-256 digest used by new Process 01 -> Process 02 snapshots.
 */
export function computeCanonicalNovelDigest(
  chapters: CanonicalChapterDigestInput[]
): string {
  return computeNovelChaptersDigest(chapters);
}

export function computeProjectSnapshotDigest(project: NovelProject): string {
  return computeProjectCurrentNovelDigest(project);
}

export function computeFnv1aCompatDigestForProjects(projects: NovelProject[]): string {
  const chapters = projects.flatMap((project) =>
    [...project.chapters]
      .sort((a, b) => a.chapter_number - b.chapter_number)
      .map((ch) => ({
        chapter_id: `${project.project.project_id}:${ch.chapter_id}`,
        title: ch.title,
        compiled_text: [...ch.parts]
          .sort((a, b) => a.part_number - b.part_number)
          .map((p) => p.novel_text.trim())
          .join('\n\n'),
      }))
  );
  return computeLegacyNovelChaptersDigest(chapters);
}

function validateLocalBackupPayload(payload: unknown, ownerUid: string): {
  projects: NovelProject[];
  activeProjectId: string | null;
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Backup payload must be an object.');
  }
  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.projects)) {
    throw new Error('Backup payload is missing its projects array.');
  }
  const projects = record.projects as NovelProject[];
  const ids = new Set<string>();
  for (let index = 0; index < projects.length; index++) {
    const project = projects[index] as (NovelProject & { owner_uid?: string }) | null;
    const projectId = project?.project?.project_id?.trim();
    if (!project || typeof project !== 'object' || !projectId) {
      throw new Error(`Backup contains an invalid project at index ${index}.`);
    }
    if (project.owner_uid !== ownerUid) {
      throw new Error(`Backup project "${projectId}" is missing valid owner_uid information.`);
    }
    if (ids.has(projectId)) {
      throw new Error(`Backup contains duplicate project ID "${projectId}".`);
    }
    ids.add(projectId);
  }
  const activeProjectId = record.active_project_id;
  if (activeProjectId !== null && activeProjectId !== undefined &&
    (typeof activeProjectId !== 'string' || !ids.has(activeProjectId))) {
    throw new Error('Backup active_project_id does not reference a project in the backup.');
  }
  return { projects, activeProjectId: typeof activeProjectId === 'string' ? activeProjectId : null };
}

export async function sealBackupEnvelope<T>(params: {
  backup_id: string;
  owner_uid: string;
  label: string;
  created_at: string;
  projects: NovelProject[];
  payload: T;
}): Promise<VerifiedBackupEnvelope<T>> {
  if (!params.backup_id?.trim() || !params.owner_uid?.trim() || !params.label?.trim() ||
    !Number.isFinite(Date.parse(params.created_at))) {
    throw new Error('Backup metadata is incomplete or invalid.');
  }
  const validated = validateLocalBackupPayload(params.payload, params.owner_uid);
  if (validated.projects.length !== params.projects.length ||
    canonicalJsonStringify(validated.projects) !== canonicalJsonStringify(params.projects)) {
    throw new Error('Backup payload projects do not match the project set being sealed.');
  }
  const canonicalPayload = canonicalJsonStringify(params.payload);
  const sha256_digest = await computeSha256Hex(canonicalPayload);
  const fnv1a_compat_digest = computeFnv1aCompatDigestForProjects(validated.projects);

  return {
    schema_version: '1.0',
    backup_id: params.backup_id,
    owner_uid: params.owner_uid,
    label: params.label,
    created_at: params.created_at,
    projects_count: validated.projects.length,
    sha256_digest,
    fnv1a_compat_digest,
    payload: params.payload,
  };
}

export async function verifyBackupEnvelope<T>(
  envelope: VerifiedBackupEnvelope<T>,
  expectedOwnerUid?: string
): Promise<{ valid: boolean; reason: string | null }> {
  try {
    if (!envelope || typeof envelope !== 'object' || envelope.schema_version !== '1.0') {
      return { valid: false, reason: 'Unsupported or missing backup envelope schema_version.' };
    }
    if (typeof envelope.backup_id !== 'string' || !envelope.backup_id.trim() ||
      typeof envelope.label !== 'string' || !envelope.label.trim() ||
      !Number.isFinite(Date.parse(envelope.created_at))) {
      return { valid: false, reason: 'Backup envelope metadata is incomplete or invalid.' };
    }
    if (typeof envelope.owner_uid !== 'string' || !envelope.owner_uid.trim()) {
      return { valid: false, reason: 'Backup envelope is missing owner_uid.' };
    }
    if (expectedOwnerUid && envelope.owner_uid !== expectedOwnerUid) {
      return { valid: false, reason: 'Backup owner_uid does not match the active user account.' };
    }
    if (!Number.isSafeInteger(envelope.projects_count) || envelope.projects_count < 0) {
      return { valid: false, reason: 'Backup projects_count metadata is invalid.' };
    }
    const validated = validateLocalBackupPayload(envelope.payload, envelope.owner_uid);
    if (validated.projects.length !== envelope.projects_count) {
      return { valid: false, reason: 'Backup projects_count does not match its payload.' };
    }
    if (!/^[a-f0-9]{64}$/i.test(envelope.sha256_digest ?? '')) {
      return { valid: false, reason: 'Backup SHA-256 digest metadata is invalid.' };
    }
    if (typeof envelope.fnv1a_compat_digest !== 'string' ||
      !/^DIG_[a-f0-9]{8}_\d+$/i.test(envelope.fnv1a_compat_digest)) {
      return { valid: false, reason: 'Backup FNV-1a compatibility digest metadata is invalid.' };
    }
    const canonicalPayload = canonicalJsonStringify(envelope.payload);
    if (!(await verifySha256Hex(canonicalPayload, envelope.sha256_digest))) {
      return { valid: false, reason: 'Backup SHA-256 integrity verification failed.' };
    }
    if (computeFnv1aCompatDigestForProjects(validated.projects) !== envelope.fnv1a_compat_digest) {
      return { valid: false, reason: 'Backup FNV-1a compatibility digest verification failed.' };
    }
    return { valid: true, reason: null };
  } catch (error) {
    return {
      valid: false,
      reason: error instanceof Error ? error.message : 'Backup validation failed.',
    };
  }
}


export const CHICKEN_BACKUP_MAGIC = 'CHICKEN_BACKUP_V1' as const;
export const CHICKEN_BACKUP_SCHEMA_VERSION = 1 as const;
export const CHICKEN_BACKUP_PBKDF2_ITERATIONS = 150_000;
export const CHICKEN_BACKUP_MIN_PASSPHRASE_LENGTH = 8;

export interface PortableChickenEnvelope {
  magic: typeof CHICKEN_BACKUP_MAGIC;
  schemaVersion: typeof CHICKEN_BACKUP_SCHEMA_VERSION;
  createdAt: string;
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
  sha256: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new Error('Portable backup contains invalid base64 data.');
  }
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function toPortableArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function portableBackupAad(envelope: Pick<PortableChickenEnvelope, 'magic' | 'schemaVersion' | 'createdAt' | 'saltB64'>): Uint8Array {
  return textEncoder.encode(canonicalJsonStringify({
    magic: envelope.magic,
    schemaVersion: envelope.schemaVersion,
    createdAt: envelope.createdAt,
    saltB64: envelope.saltB64,
  }));
}

async function derivePortableBackupKey(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const subtle = getWebCryptoSubtle();
  const material = await subtle.importKey(
    'raw',
    textEncoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: toPortableArrayBuffer(salt), iterations: CHICKEN_BACKUP_PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function requirePortablePassphrase(passphrase: string): void {
  if (typeof passphrase !== 'string' || passphrase.trim().length < CHICKEN_BACKUP_MIN_PASSPHRASE_LENGTH) {
    throw new Error(`Backup passphrase must contain at least ${CHICKEN_BACKUP_MIN_PASSPHRASE_LENGTH} characters.`);
  }
}

export async function encryptPortableChickenBackup<T>(
  payload: T,
  passphrase: string,
  createdAt = new Date().toISOString()
): Promise<PortableChickenEnvelope> {
  requirePortablePassphrase(passphrase);
  const cryptoApi = globalThis.crypto;
  const subtle = getWebCryptoSubtle();
  const salt = cryptoApi.getRandomValues(new Uint8Array(16));
  const iv = cryptoApi.getRandomValues(new Uint8Array(12));
  const metadata: Pick<PortableChickenEnvelope, 'magic' | 'schemaVersion' | 'createdAt' | 'saltB64'> = {
    magic: CHICKEN_BACKUP_MAGIC,
    schemaVersion: CHICKEN_BACKUP_SCHEMA_VERSION,
    createdAt,
    saltB64: bytesToBase64(salt),
  };
  const key = await derivePortableBackupKey(passphrase, salt);
  const plaintext = textEncoder.encode(canonicalJsonStringify(payload));
  const ciphertext = new Uint8Array(await subtle.encrypt(
    { name: 'AES-GCM', iv: toPortableArrayBuffer(iv), additionalData: toPortableArrayBuffer(portableBackupAad(metadata)), tagLength: 128 },
    key,
    toPortableArrayBuffer(plaintext)
  ));
  return {
    ...metadata,
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(ciphertext),
    sha256: await computeSha256Hex(ciphertext),
  };
}

export async function decryptPortableChickenBackup<T = unknown>(
  envelope: PortableChickenEnvelope,
  passphrase: string
): Promise<T> {
  requirePortablePassphrase(passphrase);
  if (!envelope || envelope.magic !== CHICKEN_BACKUP_MAGIC) {
    throw new Error('This file is not a supported Chicken portable backup.');
  }
  if (envelope.schemaVersion !== CHICKEN_BACKUP_SCHEMA_VERSION) {
    throw new Error('Unsupported Chicken backup schema version.');
  }
  if (!Number.isFinite(Date.parse(envelope.createdAt))) {
    throw new Error('Portable backup creation timestamp is invalid.');
  }
  const salt = base64ToBytes(envelope.saltB64);
  const iv = base64ToBytes(envelope.ivB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  if (salt.byteLength !== 16 || iv.byteLength !== 12 || ciphertext.byteLength < 16) {
    throw new Error('Portable backup cryptographic metadata is invalid.');
  }
  if (!/^[a-f0-9]{64}$/i.test(envelope.sha256) || !(await verifySha256Hex(ciphertext, envelope.sha256))) {
    throw new Error('Portable backup SHA-256 integrity verification failed.');
  }
  const key = await derivePortableBackupKey(passphrase, salt);
  let plaintext: ArrayBuffer;
  try {
    plaintext = await getWebCryptoSubtle().decrypt(
      { name: 'AES-GCM', iv: toPortableArrayBuffer(iv), additionalData: toPortableArrayBuffer(portableBackupAad(envelope)), tagLength: 128 },
      key,
      toPortableArrayBuffer(ciphertext)
    );
  } catch {
    throw new Error('Backup passphrase is incorrect or the authenticated data was modified.');
  }
  try {
    return JSON.parse(new TextDecoder().decode(plaintext)) as T;
  } catch {
    throw new Error('Decrypted Chicken backup payload is not valid JSON.');
  }
}
