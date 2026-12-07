import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  createEmptyAnimationReferenceLibrary,
  normalizeAnimationReferenceLibrary,
  validateReferenceImageUpload,
} from '../src/core/animationReferenceClassifier';
import type {
  AnimationReferenceLibraryState,
  UploadedReferenceImageRecord,
} from '../src/core/types';

let dataDir = path.resolve(process.cwd(), '.studio_data');
let refDir = path.join(dataDir, 'animation_references');
let refDbFile = path.join(dataDir, 'animation_references.json');

interface ScopedAnimationReferenceDatabase {
  schema_version: '1.0';
  by_user: Record<string, AnimationReferenceLibraryState>;
  legacy_unclaimed?: AnimationReferenceLibraryState | null;
}

export function configureReferenceStorageDir(customDir: string): void {
  dataDir = path.resolve(customDir);
  refDir = path.join(dataDir, 'animation_references');
  refDbFile = path.join(dataDir, 'animation_references.json');
}

function ensureReferenceDirs(): void {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(refDir)) {
    fs.mkdirSync(refDir, { recursive: true });
  }
}

export function getReferenceFileAbsolutePath(storedFilename: string): string | null {
  const safeName = path.basename(storedFilename);
  if (!safeName || safeName !== storedFilename || safeName.includes('..')) {
    return null;
  }
  const abs = path.join(refDir, safeName);
  if (!abs.startsWith(refDir + path.sep)) {
    return null;
  }
  return fs.existsSync(abs) ? abs : null;
}

export function getMimeTypeForFilename(filename: string): string {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    default:
      return 'application/octet-stream';
  }
}

function extensionForMime(mimeType: string, originalFilename: string): string {
  const ext = originalFilename.split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext)) {
    return ext === 'jpeg' ? 'jpg' : ext;
  }
  switch (mimeType.toLowerCase()) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    case 'image/gif':
      return 'gif';
    default:
      return 'jpg';
  }
}

/**
 * Stores an uploaded image's exact original binary bytes on disk without modification or re-encoding.
 */
export function storeOriginalReferenceImageBuffer(params: {
  buffer: Buffer;
  originalFilename: string;
  mimeType: string;
  sourceKind: 'user_upload' | 'studio_attached_batch';
  indexHint?: number;
}): {
  record: UploadedReferenceImageRecord;
  usable: boolean;
  reason: string | null;
} {
  ensureReferenceDirs();
  const validation = validateReferenceImageUpload({
    filename: params.originalFilename,
    mimeType: params.mimeType,
    sizeBytes: params.buffer.byteLength,
  });

  const sha256 = crypto.createHash('sha256').update(params.buffer).digest('hex');
  const ext = extensionForMime(validation.normalizedMimeType, params.originalFilename);
  const stamp = Date.now().toString(36);
  const rand = crypto.randomBytes(8).toString('hex');
  const imageId = `REFIMG_${stamp}_${params.indexHint ?? 0}_${rand}`.toUpperCase();
  const storedFilename = `${imageId}.${ext}`;
  const absPath = path.join(refDir, storedFilename);

  if (validation.usable) {
    fs.writeFileSync(absPath, params.buffer);
  }

  return {
    usable: validation.usable,
    reason: validation.reason,
    record: {
      image_id: imageId,
      original_filename: params.originalFilename,
      stored_filename: storedFilename,
      mime_type: validation.normalizedMimeType,
      file_size_bytes: params.buffer.byteLength,
      sha256,
      image_url: `/api/animation-references/files/${storedFilename}`,
      uploaded_at: new Date().toISOString(),
      source_kind: params.sourceKind,
    },
  };
}

export function readStoredReferenceImageAsBase64(
  record: Pick<UploadedReferenceImageRecord, 'stored_filename' | 'mime_type'>
): { mimeType: string; base64Data: string } | null {
  const abs = getReferenceFileAbsolutePath(record.stored_filename);
  if (!abs) return null;
  const buf = fs.readFileSync(abs);
  return {
    mimeType: record.mime_type || getMimeTypeForFilename(record.stored_filename),
    base64Data: buf.toString('base64'),
  };
}

function hasAnyUploadedReference(lib: AnimationReferenceLibraryState | null | undefined): boolean {
  if (!lib) return false;
  if ((lib.usable_image_count ?? 0) > 0) return true;
  if ((lib.unassigned_images?.length ?? 0) > 0) return true;
  return Boolean(lib.slots?.some((s) => Boolean(s.assigned_image)));
}

function readScopedReferenceDb(): ScopedAnimationReferenceDatabase {
  ensureReferenceDirs();
  if (!fs.existsSync(refDbFile)) {
    const emptyDb: ScopedAnimationReferenceDatabase = {
      schema_version: '1.0',
      by_user: {},
      legacy_unclaimed: null,
    };
    writeScopedReferenceDb(emptyDb);
    return emptyDb;
  }
  try {
    const raw = fs.readFileSync(refDbFile, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<ScopedAnimationReferenceDatabase> &
      Partial<AnimationReferenceLibraryState>;
    if (parsed && parsed.by_user && typeof parsed.by_user === 'object' && !Array.isArray(parsed.by_user)) {
      const normalizedByUser: Record<string, AnimationReferenceLibraryState> = {};
      for (const [uid, lib] of Object.entries(parsed.by_user)) {
        const cleanUid = uid.trim();
        if (!cleanUid || !lib || typeof lib !== 'object') continue;
        normalizedByUser[cleanUid] = normalizeAnimationReferenceLibrary(lib);
      }
      return {
        schema_version: '1.0',
        by_user: normalizedByUser,
        legacy_unclaimed: parsed.legacy_unclaimed
          ? normalizeAnimationReferenceLibrary(parsed.legacy_unclaimed)
          : null,
      };
    }
    // Preserve non-empty legacy flat file in isolated legacy_unclaimed bucket without leaking to users
    const legacy = normalizeAnimationReferenceLibrary(parsed);
    return {
      schema_version: '1.0',
      by_user: {},
      legacy_unclaimed: hasAnyUploadedReference(legacy) ? legacy : null,
    };
  } catch {
    return {
      schema_version: '1.0',
      by_user: {},
      legacy_unclaimed: null,
    };
  }
}

function writeScopedReferenceDb(db: ScopedAnimationReferenceDatabase): void {
  ensureReferenceDirs();
  const tmpFile = `${refDbFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
  fs.renameSync(tmpFile, refDbFile);
  cleanupUnreferencedFiles(db);
}

export function readAnimationReferenceLibraryForUser(
  ownerUid: string
): AnimationReferenceLibraryState {
  const cleanUid = ownerUid?.trim();
  if (!cleanUid) {
    throw new Error('Authenticated user UID is required to read animation references.');
  }
  const db = readScopedReferenceDb();
  const existing = db.by_user[cleanUid];
  if (existing) {
    return normalizeAnimationReferenceLibrary(existing);
  }
  return createEmptyAnimationReferenceLibrary();
}

export function writeAnimationReferenceLibraryForUser(
  ownerUid: string,
  library: AnimationReferenceLibraryState
): AnimationReferenceLibraryState {
  const cleanUid = ownerUid?.trim();
  if (!cleanUid) {
    throw new Error('Authenticated user UID is required to write animation references.');
  }
  const db = readScopedReferenceDb();
  const normalized = normalizeAnimationReferenceLibrary(library);
  const nextDb: ScopedAnimationReferenceDatabase = {
    schema_version: '1.0',
    by_user: {
      ...db.by_user,
      [cleanUid]: normalized,
    },
    ...(db.legacy_unclaimed ? { legacy_unclaimed: db.legacy_unclaimed } : {}),
  };
  writeScopedReferenceDb(nextDb);
  return normalized;
}

function collectReferencedFilenames(
  library: AnimationReferenceLibraryState | null | undefined,
  keep: Set<string>
): void {
  if (!library) return;
  for (const slot of library.slots) {
    if (slot.assigned_image?.stored_filename) {
      keep.add(slot.assigned_image.stored_filename);
    }
  }
  for (const u of library.unassigned_images) {
    if (u.image?.stored_filename) {
      keep.add(u.image.stored_filename);
    }
  }
}

function cleanupUnreferencedFiles(db: ScopedAnimationReferenceDatabase): void {
  if (!fs.existsSync(refDir)) return;
  const keep = new Set<string>();
  for (const lib of Object.values(db.by_user)) {
    collectReferencedFilenames(lib, keep);
  }
  collectReferencedFilenames(db.legacy_unclaimed, keep);
  for (const entry of fs.readdirSync(refDir)) {
    if (!keep.has(entry)) {
      try {
        fs.unlinkSync(path.join(refDir, entry));
      } catch {
        // Ignore cleanup lock errors
      }
    }
  }
}

/**
 * Resolves the stored original reference image bytes on disk for an Animation Type URL
 * (`/assets/aistudio/<filename>` or `/api/animation-references/files/<filename>`), if available,
 * for style-only multimodal guidance.
 */
export function readStoredReferenceImageByUrl(
  imageUrl?: string | null
): { mimeType: string; base64Data: string } | null {
  if (!imageUrl) return null;

  if (imageUrl.startsWith('/assets/aistudio/')) {
    const filename = imageUrl.replace('/assets/aistudio/', '').trim();
    const safeName = path.basename(filename);
    if (!safeName || safeName !== filename || safeName.includes('..')) {
      return null;
    }
    const studioDir = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');
    const abs = path.join(studioDir, safeName);
    if (!abs.startsWith(studioDir + path.sep) || !fs.existsSync(abs)) {
      return null;
    }
    const buf = fs.readFileSync(abs);
    return {
      mimeType: getMimeTypeForFilename(safeName),
      base64Data: buf.toString('base64'),
    };
  }

  if (!imageUrl.startsWith('/api/animation-references/files/')) return null;
  const filename = imageUrl.replace('/api/animation-references/files/', '').trim();
  const abs = getReferenceFileAbsolutePath(filename);
  if (!abs) return null;
  const buf = fs.readFileSync(abs);
  return {
    mimeType: getMimeTypeForFilename(filename),
    base64Data: buf.toString('base64'),
  };
}

/**
 * Lists the user's attached studio reference images under public/assets/aistudio (1795*.jpg).
 */
export function listStudioAttachedReferenceFiles(): string[] {
  const studioDir = path.resolve(process.cwd(), 'public', 'assets', 'aistudio');
  if (!fs.existsSync(studioDir)) return [];
  return fs
    .readdirSync(studioDir)
    .filter((f) => /^1795\d+_[a-f0-9]+\.(jpg|jpeg|png|webp)$/i.test(f))
    .sort()
    .map((f) => path.join(studioDir, f));
}
