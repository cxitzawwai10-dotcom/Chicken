import type { NovelProject } from '../types';
import {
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
 * Preserves existing FNV-1a snapshot compatibility (`DIG_<hex>_<len>`) used by Process 01 -> Process 02.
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
  return computeNovelChaptersDigest(chapters);
}

export async function sealBackupEnvelope<T>(params: {
  backup_id: string;
  owner_uid: string;
  label: string;
  created_at: string;
  projects: NovelProject[];
  payload: T;
}): Promise<VerifiedBackupEnvelope<T>> {
  const canonicalPayload = canonicalJsonStringify(params.payload);
  const sha256_digest = await computeSha256Hex(canonicalPayload);
  const fnv1a_compat_digest = computeFnv1aCompatDigestForProjects(params.projects);

  return {
    schema_version: '1.0',
    backup_id: params.backup_id,
    owner_uid: params.owner_uid,
    label: params.label,
    created_at: params.created_at,
    projects_count: params.projects.length,
    sha256_digest,
    fnv1a_compat_digest,
    payload: params.payload,
  };
}

export async function verifyBackupEnvelope<T>(
  envelope: VerifiedBackupEnvelope<T>,
  expectedOwnerUid?: string
): Promise<{ valid: boolean; reason: string | null }> {
  if (!envelope || envelope.schema_version !== '1.0') {
    return { valid: false, reason: 'Unsupported or missing backup envelope schema_version.' };
  }
  if (!envelope.owner_uid?.trim()) {
    return { valid: false, reason: 'Backup envelope is missing owner_uid.' };
  }
  if (expectedOwnerUid && envelope.owner_uid !== expectedOwnerUid) {
    return { valid: false, reason: 'Backup owner_uid does not match the active user account.' };
  }
  const canonicalPayload = canonicalJsonStringify(envelope.payload);
  const shaOk = await verifySha256Hex(canonicalPayload, envelope.sha256_digest);
  if (!shaOk) {
    return { valid: false, reason: 'Backup SHA-256 integrity verification failed.' };
  }
  return { valid: true, reason: null };
}
