import {
  approveAnimationReferenceLibrary,
  assignImageToAnimationSlot,
  clearAnimationSlotReference,
  createEmptyAnimationReferenceLibrary,
  createEmptyStyleProfile,
  enforceOneToOneClassification,
  normalizeAnimationReferenceLibrary,
  syncVisualStyleWithReferenceLibrary,
  validateReferenceImageUpload,
} from '../animationReferenceClassifier';
import { nowIso } from '../studioEngine';
import type {
  AnimationReferenceLibraryState,
  ImageAnalysisResult,
  NovelProject,
  UploadedReferenceImageRecord,
} from '../types';
import type { StorageRepository } from '../storage/StorageRepository';

function requireUid(ownerUid: string): string {
  const clean = ownerUid?.trim();
  if (!clean) {
    throw new Error('Authenticated user UID is required for reference library operations.');
  }
  return clean;
}

export interface NativeClassifiedQueuedFile {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
  usable: boolean;
  reason: string | null;
}

async function computeDataSha256Hex(text: string): Promise<string> {
  if (typeof globalThis.crypto?.subtle !== 'undefined') {
    const buf = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv1a_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

export async function nativeLoadAnimationReferenceLibrary(
  ownerUid: string,
  repo: StorageRepository
): Promise<AnimationReferenceLibraryState> {
  const uid = requireUid(ownerUid);
  const existing = await repo.getAnimationReferenceLibrary(uid);
  if (existing) {
    return normalizeAnimationReferenceLibrary(existing);
  }
  const empty = createEmptyAnimationReferenceLibrary();
  await repo.saveAnimationReferenceLibrary(uid, empty);
  return empty;
}

export async function nativeSaveClassifiedAnimationReferences(
  ownerUid: string,
  params: {
    usableQueued: NativeClassifiedQueuedFile[];
    unusableQueued?: NativeClassifiedQueuedFile[];
    analyses: ImageAnalysisResult[];
    modelUsed: string;
    runId?: string;
  },
  repo: StorageRepository
): Promise<AnimationReferenceLibraryState> {
  const uid = requireUid(ownerUid);
  await nativeLoadAnimationReferenceLibrary(uid, repo);

  const storedRecords: UploadedReferenceImageRecord[] = [];
  const mergedAnalyses: ImageAnalysisResult[] = [...params.analyses];

  for (let i = 0; i < params.usableQueued.length; i += 1) {
    const q = params.usableQueued[i];
    const cleanBase64 = q.dataUrl.replace(/^data:[^;]+;base64,/, '').trim();
    const sha = await computeDataSha256Hex(`${q.filename}:${q.sizeBytes}:${cleanBase64.slice(0, 1024)}`);
    const ext = q.filename.split('.').pop()?.toLowerCase() || 'jpg';
    const imageId = `REF_${i + 1}`;
    storedRecords.push({
      image_id: imageId,
      original_filename: q.filename,
      stored_filename: `${imageId}.${ext}`,
      mime_type: q.mimeType,
      file_size_bytes: q.sizeBytes,
      sha256: sha,
      image_url: q.dataUrl,
      uploaded_at: nowIso(),
      source_kind: 'user_upload',
    });
  }

  for (const q of params.unusableQueued ?? []) {
    const badId = `REF_BAD_${storedRecords.length + 1}`;
    const reason = q.reason || 'Unusable image file.';
    const ext = q.filename.split('.').pop()?.toLowerCase() || 'jpg';
    storedRecords.push({
      image_id: badId,
      original_filename: q.filename,
      stored_filename: `${badId}.${ext}`,
      mime_type: q.mimeType,
      file_size_bytes: q.sizeBytes,
      sha256: `native-bad-${storedRecords.length + 1}`,
      image_url: '',
      uploaded_at: nowIso(),
      source_kind: 'user_upload',
    });
    mergedAnalyses.push({
      image_id: badId,
      usable: false,
      unusable_reason: reason,
      primary_prediction: 'Unmatched',
      confidence_score: 0,
      candidate_rankings: [],
      visual_characteristics: [],
      classification_explanation: reason,
      custom_style_label: null,
      is_ambiguous: true,
      ambiguity_notes: reason,
      style_profile: createEmptyStyleProfile(),
    });
  }

  const nextLib = enforceOneToOneClassification({
    images: storedRecords,
    analyses: mergedAnalyses,
    runId: params.runId || `CLASSIFY_${Date.now().toString(36).toUpperCase()}`,
    modelUsed: params.modelUsed || 'byok-direct',
  });

  await repo.saveAnimationReferenceLibrary(uid, nextLib);
  return nextLib;
}

export async function nativeAssignAnimationReferenceSlot(
  ownerUid: string,
  slotId: string,
  options: {
    imageId?: string;
    customStyleLabel?: string | null;
    markApproved?: boolean;
    upload?: {
      originalFilename: string;
      mimeType: string;
      sizeBytes: number;
      base64Data: string;
    };
  },
  repo: StorageRepository
): Promise<AnimationReferenceLibraryState> {
  const uid = requireUid(ownerUid);
  let lib = await nativeLoadAnimationReferenceLibrary(uid, repo);
  let targetImageId = options.imageId;

  if (!targetImageId && options.upload) {
    const validation = validateReferenceImageUpload({
      filename: options.upload.originalFilename,
      mimeType: options.upload.mimeType,
      sizeBytes: options.upload.sizeBytes,
    });
    if (!validation.usable) {
      throw new Error(validation.reason || 'Uploaded reference image is invalid.');
    }
    const sha = await computeDataSha256Hex(
      `${options.upload.originalFilename}:${options.upload.sizeBytes}:${options.upload.base64Data.slice(0, 1024)}`
    );
    const imageId = `REFIMG_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`.toUpperCase();
    const ext = options.upload.originalFilename.split('.').pop()?.toLowerCase() || 'jpg';
    const dataUrl = `data:${validation.normalizedMimeType || options.upload.mimeType};base64,${options.upload.base64Data}`;

    const uploadedRecord: UploadedReferenceImageRecord = {
      image_id: imageId,
      original_filename: options.upload.originalFilename,
      stored_filename: `${imageId}.${ext}`,
      mime_type: validation.normalizedMimeType || options.upload.mimeType,
      file_size_bytes: options.upload.sizeBytes,
      sha256: sha,
      image_url: dataUrl,
      uploaded_at: nowIso(),
      source_kind: 'user_upload',
    };

    lib = {
      ...lib,
      unassigned_images: [
        ...lib.unassigned_images,
        {
          image: uploadedRecord,
          analysis: {
            image_id: imageId,
            usable: true,
            unusable_reason: null,
            primary_prediction: slotId,
            confidence_score: 100,
            candidate_rankings: [],
            visual_characteristics: ['Direct user-uploaded slot reference'],
            classification_explanation: `Uploaded directly by user for ${slotId}.`,
            custom_style_label: options.customStyleLabel ?? null,
            style_profile: {
              artAndRenderingStyle: `Visual reference matching ${slotId}`,
              lineArtAndOutline: 'Preserved per uploaded reference',
              colorPalette: 'Preserved per uploaded reference',
              lightingAndShading: 'Preserved per uploaded reference',
              textureAndMaterial: 'Preserved per uploaded reference',
              characterDesign: 'Preserved per uploaded reference',
              dimensionalityAndDepth: 'Preserved per uploaded reference',
              animationCharacteristics: 'Static reference frame uploaded directly by user',
            },
            is_ambiguous: false,
            ambiguity_notes: null,
          },
          status: 'Needs Review',
          reason: 'Direct slot upload ready for confirmation.',
        },
      ],
    };
    targetImageId = imageId;
  }

  if (!targetImageId) {
    throw new Error('imageId or upload payload is required to assign a reference slot.');
  }

  const assigned = assignImageToAnimationSlot({
    library: lib,
    imageId: targetImageId,
    targetAnimationTypeId: slotId,
    customStyleLabel: options.customStyleLabel,
    markApproved: options.markApproved ?? Boolean(options.upload),
  });
  await repo.saveAnimationReferenceLibrary(uid, assigned);
  return assigned;
}

export async function nativeClearAnimationReferenceSlot(
  ownerUid: string,
  slotId: string,
  repo: StorageRepository,
  moveToUnassigned = true
): Promise<AnimationReferenceLibraryState> {
  const uid = requireUid(ownerUid);
  const lib = await nativeLoadAnimationReferenceLibrary(uid, repo);
  const cleared = clearAnimationSlotReference({
    library: lib,
    animationTypeId: slotId,
    moveToUnassigned,
  });
  await repo.saveAnimationReferenceLibrary(uid, cleared);
  return cleared;
}

export async function nativeApproveAnimationReferenceLibrary(
  ownerUid: string,
  projectId: string | null | undefined,
  repo: StorageRepository
): Promise<{ library: AnimationReferenceLibraryState; updatedProject: NovelProject | null }> {
  const uid = requireUid(ownerUid);
  const lib = await nativeLoadAnimationReferenceLibrary(uid, repo);
  const approved = approveAnimationReferenceLibrary(lib);
  await repo.saveAnimationReferenceLibrary(uid, approved);

  let updatedProject: NovelProject | null = null;
  if (projectId?.trim()) {
    const project = await repo.getProject(uid, projectId.trim());
    if (project) {
      const nextStyle = syncVisualStyleWithReferenceLibrary(project.visualStyleConfig, approved);
      updatedProject = await repo.saveProjectAtomic(uid, {
        ...project,
        visualStyleConfig: nextStyle,
        ...(project.process_architecture?.process_02_source_snapshot
          ? {
              process_architecture: {
                ...project.process_architecture,
                process_02_source_snapshot: {
                  ...project.process_architecture.process_02_source_snapshot,
                  visualStyleConfig: nextStyle,
                },
              },
            }
          : {}),
      });
    }
  }
  return { library: approved, updatedProject };
}

export async function nativeResetAnimationReferenceLibrary(
  ownerUid: string,
  repo: StorageRepository
): Promise<AnimationReferenceLibraryState> {
  const uid = requireUid(ownerUid);
  const empty = createEmptyAnimationReferenceLibrary();
  await repo.saveAnimationReferenceLibrary(uid, empty);
  return empty;
}
