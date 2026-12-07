import type {
  ActiveAnimationReferenceBinding,
  AnimationCategoryCandidateScore,
  AnimationReferenceLibraryState,
  AnimationReferenceStyleProfile,
  AnimationTypeClassificationStatus,
  AnimationTypeReferenceSlot,
  ImageAnalysisResult,
  UnassignedReferenceImage,
  UploadedReferenceImageRecord,
  VisualStyleConfig,
} from './types';
import {
  buildBuiltinAnimationReferenceBinding,
  canonicalizeAnimationTypeId,
  normalizeVisualStyleConfig,
} from './visualStyleConfig';

export const ALLOWED_REFERENCE_MIME_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
] as const;

export const MAX_REFERENCE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB per image
export const MAX_REFERENCE_BATCH_COUNT = 30;
export const MIN_CONFIDENCE_THRESHOLD = 55;
export const STRONG_CONFIDENCE_THRESHOLD = 70;
export const AMBIGUITY_MARGIN_THRESHOLD = 8;

export interface AnimationTypeRubric {
  slotNumber: number;
  id: string;
  label: string;
  visualCriteria: string;
}

export const ANIMATION_TYPE_RUBRICS: AnimationTypeRubric[] = [
  {
    slotNumber: 1,
    id: 'Traditional 2D Animation',
    label: 'Traditional 2D Animation',
    visualCriteria:
      'Hand-drawn ink/pencil lines, traditional animation cel overlay aesthetics, painted watercolor/gouache/acrylic background plates, organic line weight variation.',
  },
  {
    slotNumber: 2,
    id: 'Digital 2D Animation',
    label: 'Digital 2D Animation',
    visualCriteria:
      'Clean vector or digital raster 2D characters, puppet/mesh rig joints, clean uniform strokes, digital tween/rigging setup (e.g. mesh weights, bones, clean layered fills).',
  },
  {
    slotNumber: 3,
    id: '2D Frame-by-Frame Cycle',
    label: '2D Frame-by-Frame Cycle',
    visualCriteria:
      'Sequential 2D locomotion pose sheet showing crisp inked outlines, athletic stride breakdowns, and clean directional cel shading.',
  },
  {
    slotNumber: 4,
    id: '3D Animation',
    label: '3D Animation',
    visualCriteria:
      'Full volumetric 3D CGI rendering with physically-based materials, subsurface scattering, smooth 3D geometry, global illumination, realistic depth of field.',
  },
  {
    slotNumber: 5,
    id: 'Stylized 3D',
    label: 'Stylized 3D',
    visualCriteria:
      '3D volumetric forms with intentionally exaggerated/sculpted proportions, stylized graphic shaders, painterly or toy-like tactile 3D surface aesthetics.',
  },
  {
    slotNumber: 6,
    id: 'Anime',
    label: 'Anime',
    visualCriteria:
      'Japanese 2D anime aesthetics: expressive anime eyes, stylized hair tufts, clean cel-shaded linework, genga/keyframe pencil-and-cel style, dynamic 2D framing.',
  },
  {
    slotNumber: 7,
    id: 'Realistic Anime',
    label: 'Realistic Anime',
    visualCriteria:
      'High-detail anatomical anime proportions, intricate architectural/urban lighting, cinematic bloom, luminous reflections, rich seinen-film shading fidelity.',
  },
  {
    slotNumber: 8,
    id: 'Cartoon',
    label: 'Cartoon',
    visualCriteria:
      'Classic Western cartoon aesthetic: rubber-hose or bold graphic silhouettes, exaggerated playful anatomy, thick clean outlines, high-readability flat/classic fills.',
  },
  {
    slotNumber: 9,
    id: 'Chibi',
    label: 'Chibi',
    visualCriteria:
      'Super-deformed miniature proportions (oversized head ~1:2 or 1:3 body ratio, compact limbs, extra-large cute eyes, playful miniature charm).',
  },
  {
    slotNumber: 10,
    id: 'Claymation',
    label: 'Claymation',
    visualCriteria:
      'Physical sculpted plasticine/clay models with visible clay malleability, subtle surface tool marks/fingerprints, miniature handmade props and studio lighting.',
  },
  {
    slotNumber: 11,
    id: 'Puppet Stop Motion',
    label: 'Puppet Stop Motion',
    visualCriteria:
      'Physical handcrafted articulated puppets (knitted yarn, felt, fabric garments, stitched joints, wood/wire armature) photographed on tactile miniature sets.',
  },
  {
    slotNumber: 12,
    id: 'Cut-out Animation',
    label: 'Cut-out Animation',
    visualCriteria:
      'Flat articulated character parts or paper/cardboard cutout sheets arranged into modular joints/parts with flat layered planes or subtle paper-edge drop shadows.',
  },
  {
    slotNumber: 13,
    id: 'Rotoscope',
    label: 'Rotoscope',
    visualCriteria:
      'Photographic live-action humans/scenes directly traced frame-by-frame into realistic stylized outlines or flat-shaded traced silhouettes preserving real-world anatomy.',
  },
  {
    slotNumber: 14,
    id: 'Motion Comic',
    label: 'Motion Comic',
    visualCriteria:
      'Sequential comic-book panels, speech/narrative boxes, heavy ink crosshatching, halftone dots, dramatic graphic-novel gutter framing staged for depth.',
  },
  {
    slotNumber: 15,
    id: '2.5D Animation',
    label: '2.5D Animation',
    visualCriteria:
      'Flat 2D illustrated layers or sprites positioned across distinct z-depth planes / isometric or multi-plane camera perspective creating layered parallax depth.',
  },
  {
    slotNumber: 16,
    id: 'Hybrid 2D/3D',
    label: 'Hybrid 2D/3D',
    visualCriteria:
      'Explicit fusion of flat 2D hand-drawn/cel character art or sketches seamlessly interacting with 3D volumetric objects, shaders, or 3D spatial camera environments.',
  },
  {
    slotNumber: 17,
    id: 'Motion Graphics',
    label: 'Motion Graphics',
    visualCriteria:
      'Abstract geometric shapes, kinetic bold typography, crisp vector masks, clean flat/graphic color blocks designed around graphic design composition.',
  },
  {
    slotNumber: 18,
    id: 'Realistic CGI',
    label: 'Realistic CGI',
    visualCriteria:
      'Photorealistic live-action/VFX film look: lifelike skin pores, natural hair strands, authentic 35mm depth-of-field bokeh, cinematic real-world lighting.',
  },
  {
    slotNumber: 19,
    id: 'Chinese Donghua',
    label: 'Chinese Donghua',
    visualCriteria:
      'Chinese Donghua (2D or 3D Xianxia/Wuxia/Gufeng aesthetic): flowing hanfu silk robes, silver filigree hairpins, misty mountain peaks, luminous qi particles, refined Eastern facial features.',
  },
  {
    slotNumber: 20,
    id: 'Pop Vector 2D',
    label: 'Pop Vector 2D',
    visualCriteria:
      'Vibrant surreal 2D pop-art vector illustration with thick dark ink outlines, neon gradients, and playful retro cartoon iconography.',
  },
  {
    slotNumber: 21,
    id: 'Custom Description',
    label: 'Custom Description',
    visualCriteria:
      'Distinctive visual style that does NOT adequately match any of the other 20 predefined animation categories; requires an explicit AI-generated custom style label.',
  },
];

export interface ImageUploadValidationResult {
  usable: boolean;
  reason: string | null;
  normalizedMimeType: string;
}

export function validateReferenceImageUpload(params: {
  filename: string;
  mimeType: string;
  sizeBytes: number;
}): ImageUploadValidationResult {
  const filename = (params.filename || '').trim();
  const mimeLower = (params.mimeType || '').toLowerCase().trim();
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';

  const extToMime: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
  };
  const resolvedMime =
    ALLOWED_REFERENCE_MIME_TYPES.includes(mimeLower as (typeof ALLOWED_REFERENCE_MIME_TYPES)[number])
      ? mimeLower === 'image/jpg'
        ? 'image/jpeg'
        : mimeLower
      : extToMime[ext] || '';

  if (!resolvedMime) {
    return {
      usable: false,
      reason: `Unsupported file format for "${filename || 'upload'}". Allowed formats: JPG, PNG, WEBP, GIF.`,
      normalizedMimeType: mimeLower || 'application/octet-stream',
    };
  }
  if (!Number.isFinite(params.sizeBytes) || params.sizeBytes <= 0) {
    return {
      usable: false,
      reason: `Image "${filename || 'upload'}" is empty (0 bytes).`,
      normalizedMimeType: resolvedMime,
    };
  }
  if (params.sizeBytes > MAX_REFERENCE_IMAGE_BYTES) {
    return {
      usable: false,
      reason: `Image "${filename || 'upload'}" exceeds 15 MB limit.`,
      normalizedMimeType: resolvedMime,
    };
  }
  return {
    usable: true,
    reason: null,
    normalizedMimeType: resolvedMime,
  };
}

export function createEmptyStyleProfile(): AnimationReferenceStyleProfile {
  return {
    artAndRenderingStyle: '',
    lineArtAndOutline: '',
    colorPalette: '',
    lightingAndShading: '',
    textureAndMaterial: '',
    characterDesign: '',
    dimensionalityAndDepth: '',
    animationCharacteristics: '',
  };
}

export function createEmptyAnimationReferenceLibrary(): AnimationReferenceLibraryState {
  const slots: AnimationTypeReferenceSlot[] = ANIMATION_TYPE_RUBRICS.map((rubric) => ({
    slot_number: rubric.slotNumber,
    animation_type_id: rubric.id,
    animation_type_label: rubric.label,
    status: 'Missing Reference',
    assigned_image: null,
    confidence_score: null,
    visual_characteristics: [],
    classification_explanation: '',
    custom_style_label: null,
    style_profile: null,
    needs_review_reason: null,
    candidate_alternatives: [],
    assignment_source: 'unassigned',
    approved: false,
    approved_at: null,
    updated_at: null,
  }));

  return {
    schema_version: '1.0',
    workflow_step: 1,
    last_run_id: null,
    last_analyzed_at: null,
    usable_image_count: 0,
    total_uploaded_count: 0,
    model_used: null,
    slots,
    unassigned_images: [],
    approved_at: null,
    updated_at: null,
  };
}

export function normalizeAnimationReferenceLibrary(
  raw?: Partial<AnimationReferenceLibraryState> | null
): AnimationReferenceLibraryState {
  const base = createEmptyAnimationReferenceLibrary();
  if (!raw || typeof raw !== 'object') return base;

  const rawSlots = Array.isArray(raw.slots) ? raw.slots : [];
  const slots: AnimationTypeReferenceSlot[] = ANIMATION_TYPE_RUBRICS.map((rubric) => {
    const match = rawSlots.find(
      (s) => canonicalizeAnimationTypeId(s.animation_type_id) === rubric.id
    );
    if (!match) {
      return {
        slot_number: rubric.slotNumber,
        animation_type_id: rubric.id,
        animation_type_label: rubric.label,
        status: 'Missing Reference',
        assigned_image: null,
        confidence_score: null,
        visual_characteristics: [],
        classification_explanation: '',
        custom_style_label: null,
        style_profile: null,
        needs_review_reason: null,
        candidate_alternatives: [],
        assignment_source: 'unassigned',
        approved: false,
        approved_at: null,
        updated_at: null,
      };
    }

    const normalizedStatus: AnimationTypeClassificationStatus =
      match.status === 'Successfully Classified' ||
      match.status === 'Needs Review' ||
      match.status === 'Unmatched' ||
      match.status === 'Missing Reference'
        ? match.status
        : match.assigned_image
        ? 'Needs Review'
        : 'Missing Reference';

    return {
      slot_number: rubric.slotNumber,
      animation_type_id: rubric.id,
      animation_type_label: rubric.label,
      status: match.assigned_image ? normalizedStatus : 'Missing Reference',
      assigned_image: match.assigned_image ?? null,
      confidence_score:
        typeof match.confidence_score === 'number'
          ? Math.max(0, Math.min(100, Math.round(match.confidence_score)))
          : null,
      visual_characteristics: Array.isArray(match.visual_characteristics)
        ? match.visual_characteristics.filter((x) => typeof x === 'string' && x.trim())
        : [],
      classification_explanation:
        typeof match.classification_explanation === 'string'
          ? match.classification_explanation
          : '',
      custom_style_label:
        typeof match.custom_style_label === 'string' && match.custom_style_label.trim()
          ? match.custom_style_label.trim()
          : null,
      style_profile: match.style_profile ?? null,
      needs_review_reason:
        typeof match.needs_review_reason === 'string' && match.needs_review_reason.trim()
          ? match.needs_review_reason.trim()
          : null,
      candidate_alternatives: Array.isArray(match.candidate_alternatives)
        ? match.candidate_alternatives.map((c) => ({
            animationTypeId: canonicalizeAnimationTypeId(c.animationTypeId) || c.animationTypeId,
            score: Math.max(0, Math.min(100, Math.round(Number(c.score) || 0))),
            reason: typeof c.reason === 'string' ? c.reason : '',
          }))
        : [],
      assignment_source:
        match.assignment_source === 'ai_auto' || match.assignment_source === 'user_corrected'
          ? match.assignment_source
          : 'unassigned',
      approved: Boolean(match.approved && match.assigned_image),
      approved_at: match.approved_at ?? null,
      updated_at: match.updated_at ?? null,
    };
  });

  const unassigned = Array.isArray(raw.unassigned_images)
    ? raw.unassigned_images.map((item) => ({
        ...item,
        status: (item.status === 'Needs Review' ? 'Needs Review' : 'Unmatched') as
          | 'Needs Review'
          | 'Unmatched',
      }))
    : [];

  return {
    schema_version: '1.0',
    workflow_step:
      typeof raw.workflow_step === 'number' && raw.workflow_step >= 1 && raw.workflow_step <= 9
        ? raw.workflow_step
        : 1,
    last_run_id: raw.last_run_id ?? null,
    last_analyzed_at: raw.last_analyzed_at ?? null,
    usable_image_count: typeof raw.usable_image_count === 'number' ? raw.usable_image_count : 0,
    total_uploaded_count:
      typeof raw.total_uploaded_count === 'number' ? raw.total_uploaded_count : 0,
    model_used: raw.model_used ?? null,
    slots,
    unassigned_images: unassigned,
    approved_at: raw.approved_at ?? null,
    updated_at: raw.updated_at ?? null,
  };
}

function normalizeCandidateRankings(analysis: ImageAnalysisResult): AnimationCategoryCandidateScore[] {
  const validCategorySet = new Set(ANIMATION_TYPE_RUBRICS.map((r) => r.id));
  const seen = new Set<string>();
  const normalized: AnimationCategoryCandidateScore[] = [];

  const pushCandidate = (rawId: string, score: number, reason: string) => {
    const canonical = canonicalizeAnimationTypeId(rawId);
    if (!canonical || !validCategorySet.has(canonical) || seen.has(canonical)) return;
    seen.add(canonical);
    normalized.push({
      animationTypeId: canonical,
      score: Math.max(0, Math.min(100, Math.round(score))),
      reason: reason || 'Visual style comparison',
    });
  };

  if (Array.isArray(analysis.candidate_rankings)) {
    for (const c of analysis.candidate_rankings) {
      pushCandidate(c.animationTypeId, Number(c.score) || 0, c.reason || '');
    }
  }
  if (analysis.primary_prediction && analysis.primary_prediction !== 'Unmatched') {
    pushCandidate(
      analysis.primary_prediction,
      Number(analysis.confidence_score) || 0,
      analysis.classification_explanation || ''
    );
  }

  return normalized.sort((a, b) => b.score - a.score);
}

/**
 * Enforces strict one-to-one classification across the complete uploaded image batch:
 * - Evaluates the full collection before finalizing slot assignments.
 * - Never assigns one image to multiple categories.
 * - Never assigns more than one primary reference image to any category.
 * - Never forces an unsuitable low-confidence image into an empty slot.
 * - Guards against using "Custom Description" as a fallback when a predefined category matches.
 * - Flags ambiguous, duplicate, or colliding images for review cleanly.
 */
export function enforceOneToOneClassification(params: {
  images: UploadedReferenceImageRecord[];
  analyses: ImageAnalysisResult[];
  runId: string;
  modelUsed: string;
  nowIso?: string;
}): AnimationReferenceLibraryState {
  const ts = params.nowIso ?? new Date().toISOString();
  const analysisByImageId = new Map<string, ImageAnalysisResult>();
  for (const a of params.analyses) {
    analysisByImageId.set(a.image_id, a);
  }

  const slotMap = new Map<string, AnimationTypeReferenceSlot>();
  for (const rubric of ANIMATION_TYPE_RUBRICS) {
    slotMap.set(rubric.id, {
      slot_number: rubric.slotNumber,
      animation_type_id: rubric.id,
      animation_type_label: rubric.label,
      status: 'Missing Reference',
      assigned_image: null,
      confidence_score: null,
      visual_characteristics: [],
      classification_explanation: '',
      custom_style_label: null,
      style_profile: null,
      needs_review_reason: null,
      candidate_alternatives: [],
      assignment_source: 'unassigned',
      approved: false,
      approved_at: null,
      updated_at: ts,
    });
  }

  const unassigned: UnassignedReferenceImage[] = [];
  const seenSha256 = new Set<string>();

  interface ScoredCandidatePool {
    image: UploadedReferenceImageRecord;
    analysis: ImageAnalysisResult;
    rankings: AnimationCategoryCandidateScore[];
  }

  const usablePool: ScoredCandidatePool[] = [];

  for (const image of params.images) {
    const analysis = analysisByImageId.get(image.image_id);
    if (!analysis) {
      unassigned.push({
        image,
        analysis: {
          image_id: image.image_id,
          usable: false,
          unusable_reason: 'No AI analysis record returned for this image.',
          primary_prediction: 'Unmatched',
          confidence_score: 0,
          candidate_rankings: [],
          visual_characteristics: [],
          classification_explanation: 'Image was not analyzed.',
          custom_style_label: null,
          style_profile: createEmptyStyleProfile(),
          is_ambiguous: true,
          ambiguity_notes: 'Missing analysis output.',
        },
        status: 'Unmatched',
        reason: 'Missing AI analysis output.',
      });
      continue;
    }

    if (!analysis.usable) {
      unassigned.push({
        image,
        analysis,
        status: 'Unmatched',
        reason: analysis.unusable_reason || 'Image detected as unusable for visual style reference.',
      });
      continue;
    }

    if (image.sha256 && seenSha256.has(image.sha256)) {
      unassigned.push({
        image,
        analysis: {
          ...analysis,
          is_ambiguous: true,
          ambiguity_notes: 'Duplicate file detected (identical image content to an earlier upload).',
        },
        status: 'Needs Review',
        reason: 'Exact duplicate image uploaded; flagged for review to preserve 1-to-1 slots.',
      });
      continue;
    }
    if (image.sha256) seenSha256.add(image.sha256);

    const rankings = normalizeCandidateRankings(analysis).filter((cand) => {
      // Custom Description guardrail: never use Custom Description if a predefined category is competitive
      if (cand.animationTypeId === 'Custom Description') {
        const bestPredefined = normalizeCandidateRankings(analysis).find(
          (other) => other.animationTypeId !== 'Custom Description'
        );
        if (bestPredefined && bestPredefined.score >= MIN_CONFIDENCE_THRESHOLD) {
          return false;
        }
        return cand.score >= MIN_CONFIDENCE_THRESHOLD && Boolean(analysis.custom_style_label?.trim());
      }
      return cand.score >= MIN_CONFIDENCE_THRESHOLD;
    });

    usablePool.push({ image, analysis, rankings });
  }

  // Global 1-to-1 collection optimization:
  // Sort highest peak confidence first, and when there's contention check whether a runner-up
  // still has a valid strong alternate slot (score >= STRONG_CONFIDENCE_THRESHOLD) without forcing.
  const assignedImageIds = new Set<string>();
  const assignedCategoryIds = new Set<string>();

  type CandidateEdge = {
    poolIdx: number;
    categoryId: string;
    score: number;
    rankIndex: number;
    reason: string;
  };

  const allValidEdges: CandidateEdge[] = [];
  usablePool.forEach((entry, poolIdx) => {
    entry.rankings.forEach((cand, rankIndex) => {
      // Only consider secondary candidates if they are genuinely confident (>= 62)
      if (rankIndex === 0 || cand.score >= 62) {
        allValidEdges.push({
          poolIdx,
          categoryId: cand.animationTypeId,
          score: cand.score,
          rankIndex,
          reason: cand.reason,
        });
      }
    });
  });

  // Prefer higher score, and on score tie prefer rankIndex 0 (primary visual match)
  allValidEdges.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.rankIndex - b.rankIndex;
  });

  for (const edge of allValidEdges) {
    const entry = usablePool[edge.poolIdx];
    if (assignedImageIds.has(entry.image.image_id)) continue;
    if (assignedCategoryIds.has(edge.categoryId)) continue;

    // Never assign a secondary fallback if the image's #1 match was a totally different strong category
    // unless that #1 category was already claimed by an even higher-confidence representative AND this
    // secondary category is still a credible fit (>= 65).
    if (edge.rankIndex > 0 && edge.score < 65) continue;

    const topScore = entry.rankings[0]?.score ?? edge.score;
    const secondScore =
      entry.rankings.find((c) => c.animationTypeId !== edge.categoryId)?.score ?? 0;
    const margin = Math.abs(edge.score - secondScore);
    const hasCloseAmbiguity =
      entry.analysis.is_ambiguous ||
      (secondScore >= MIN_CONFIDENCE_THRESHOLD && margin < AMBIGUITY_MARGIN_THRESHOLD) ||
      edge.score < STRONG_CONFIDENCE_THRESHOLD ||
      edge.rankIndex > 0;

    const reviewReasons: string[] = [];
    if (edge.score < STRONG_CONFIDENCE_THRESHOLD) {
      reviewReasons.push(`Moderate confidence (${edge.score}%).`);
    }
    if (secondScore >= MIN_CONFIDENCE_THRESHOLD && margin < AMBIGUITY_MARGIN_THRESHOLD) {
      const runnerUp = entry.rankings.find((c) => c.animationTypeId !== edge.categoryId);
      if (runnerUp) {
        reviewReasons.push(
          `Close match with ${runnerUp.animationTypeId} (${runnerUp.score}%).`
        );
      }
    }
    if (edge.rankIndex > 0) {
      reviewReasons.push(
        `Primary match (${entry.rankings[0]?.animationTypeId}) was already claimed by a stronger reference.`
      );
    }
    if (entry.analysis.is_ambiguous && entry.analysis.ambiguity_notes) {
      reviewReasons.push(entry.analysis.ambiguity_notes);
    }

    const slotStatus: AnimationTypeClassificationStatus = hasCloseAmbiguity
      ? 'Needs Review'
      : 'Successfully Classified';

    assignedImageIds.add(entry.image.image_id);
    assignedCategoryIds.add(edge.categoryId);

    const targetSlot = slotMap.get(edge.categoryId)!;
    slotMap.set(edge.categoryId, {
      ...targetSlot,
      status: slotStatus,
      assigned_image: entry.image,
      confidence_score: edge.score,
      visual_characteristics: entry.analysis.visual_characteristics,
      classification_explanation:
        entry.analysis.classification_explanation || edge.reason,
      custom_style_label:
        edge.categoryId === 'Custom Description'
          ? entry.analysis.custom_style_label || 'Custom Visual Style'
          : null,
      style_profile: entry.analysis.style_profile,
      needs_review_reason: reviewReasons.length > 0 ? reviewReasons.join(' ') : null,
      candidate_alternatives: entry.rankings,
      assignment_source: 'ai_auto',
      approved: false,
      approved_at: null,
      updated_at: ts,
    });

    // Keep track if edge wasn't topScore only for clarity; topScore was evaluated
    void topScore;
  }

  // Remaining unassigned usable images -> flag cleanly as Needs Review (if collision/borderline) or Unmatched
  for (const entry of usablePool) {
    if (assignedImageIds.has(entry.image.image_id)) continue;

    const topCandidate = entry.rankings[0];
    if (topCandidate && topCandidate.score >= MIN_CONFIDENCE_THRESHOLD) {
      const claimedSlot = slotMap.get(topCandidate.animationTypeId);
      unassigned.push({
        image: entry.image,
        analysis: entry.analysis,
        status: 'Needs Review',
        reason: `Predicted "${topCandidate.animationTypeId}" (${topCandidate.score}%), which already holds "${claimedSlot?.assigned_image?.original_filename ?? 'another reference'}". Inspect or reassign manually.`,
      });
    } else {
      const bestRaw = normalizeCandidateRankings(entry.analysis)[0];
      unassigned.push({
        image: entry.image,
        analysis: entry.analysis,
        status: 'Unmatched',
        reason: bestRaw
          ? `Did not reach minimum category threshold (highest candidate: ${bestRaw.animationTypeId} at ${bestRaw.score}%). Flagged as Unmatched rather than forcing a bad fit.`
          : 'Visual style did not confidently match any supported category or valid custom style.',
      });
    }
  }

  return {
    schema_version: '1.0',
    workflow_step: 6,
    last_run_id: params.runId,
    last_analyzed_at: ts,
    usable_image_count: usablePool.length,
    total_uploaded_count: params.images.length,
    model_used: params.modelUsed,
    slots: ANIMATION_TYPE_RUBRICS.map((r) => slotMap.get(r.id)!),
    unassigned_images: unassigned,
    approved_at: null,
    updated_at: ts,
  };
}

/**
 * Manually assign or reassign an image into a target Animation Type slot while enforcing 1-to-1 uniqueness.
 */
export function assignImageToAnimationSlot(params: {
  library: AnimationReferenceLibraryState;
  targetAnimationTypeId: string;
  imageId: string;
  customStyleLabel?: string | null;
  markApproved?: boolean;
  nowIso?: string;
}): AnimationReferenceLibraryState {
  const ts = params.nowIso ?? new Date().toISOString();
  const canonicalTarget = canonicalizeAnimationTypeId(params.targetAnimationTypeId);
  const lib = normalizeAnimationReferenceLibrary(params.library);

  if (!lib.slots.some((s) => s.animation_type_id === canonicalTarget)) {
    throw new Error(`Unknown Animation Type slot: ${params.targetAnimationTypeId}`);
  }

  // Locate source image & metadata either in unassigned_images or another slot
  let sourceImage: UploadedReferenceImageRecord | null = null;
  let sourceAnalysis: ImageAnalysisResult | null = null;
  let sourceCharacteristics: string[] = [];
  let sourceExplanation = '';
  let sourceStyleProfile: AnimationReferenceStyleProfile | null = null;
  let sourceConfidence: number | null = null;
  let sourceCandidates: AnimationCategoryCandidateScore[] = [];
  let sourceCustomLabel: string | null = null;

  const unassignedIdx = lib.unassigned_images.findIndex((u) => u.image.image_id === params.imageId);
  if (unassignedIdx >= 0) {
    const found = lib.unassigned_images[unassignedIdx];
    sourceImage = found.image;
    sourceAnalysis = found.analysis;
    sourceCharacteristics = found.analysis.visual_characteristics;
    sourceExplanation = found.analysis.classification_explanation;
    sourceStyleProfile = found.analysis.style_profile;
    const matchedCand = found.analysis.candidate_rankings.find(
      (c) => canonicalizeAnimationTypeId(c.animationTypeId) === canonicalTarget
    );
    sourceConfidence = matchedCand?.score ?? found.analysis.confidence_score ?? 100;
    sourceCandidates = found.analysis.candidate_rankings;
    sourceCustomLabel = found.analysis.custom_style_label;
  } else {
    const prevSlot = lib.slots.find((s) => s.assigned_image?.image_id === params.imageId);
    if (prevSlot && prevSlot.assigned_image) {
      sourceImage = prevSlot.assigned_image;
      sourceCharacteristics = prevSlot.visual_characteristics;
      sourceExplanation = prevSlot.classification_explanation;
      sourceStyleProfile = prevSlot.style_profile;
      const matchedCand = prevSlot.candidate_alternatives.find(
        (c) => canonicalizeAnimationTypeId(c.animationTypeId) === canonicalTarget
      );
      sourceConfidence = matchedCand?.score ?? prevSlot.confidence_score;
      sourceCandidates = prevSlot.candidate_alternatives;
      sourceCustomLabel = prevSlot.custom_style_label;
    }
  }

  if (!sourceImage) {
    throw new Error(`Uploaded reference image "${params.imageId}" was not found.`);
  }

  // Remove source image from unassigned queue and any previous slot
  let nextUnassigned = lib.unassigned_images.filter((u) => u.image.image_id !== params.imageId);

  const displacedSlot = lib.slots.find(
    (s) => s.animation_type_id === canonicalTarget && s.assigned_image && s.assigned_image.image_id !== params.imageId
  );
  if (displacedSlot && displacedSlot.assigned_image) {
    nextUnassigned = [
      ...nextUnassigned,
      {
        image: displacedSlot.assigned_image,
        analysis: {
          image_id: displacedSlot.assigned_image.image_id,
          usable: true,
          unusable_reason: null,
          primary_prediction: displacedSlot.animation_type_id,
          confidence_score: displacedSlot.confidence_score ?? 0,
          candidate_rankings: displacedSlot.candidate_alternatives,
          visual_characteristics: displacedSlot.visual_characteristics,
          classification_explanation: displacedSlot.classification_explanation,
          custom_style_label: displacedSlot.custom_style_label,
          style_profile: displacedSlot.style_profile ?? createEmptyStyleProfile(),
          is_ambiguous: false,
          ambiguity_notes: null,
        },
        status: 'Needs Review',
        reason: `Replaced in "${displacedSlot.animation_type_label}" by manual user assignment.`,
      },
    ];
  }

  const nextSlots: AnimationTypeReferenceSlot[] = lib.slots.map((slot) => {
    if (slot.assigned_image?.image_id === params.imageId && slot.animation_type_id !== canonicalTarget) {
      return {
        ...slot,
        status: 'Missing Reference',
        assigned_image: null,
        confidence_score: null,
        visual_characteristics: [],
        classification_explanation: '',
        custom_style_label: null,
        style_profile: null,
        needs_review_reason: null,
        candidate_alternatives: [],
        assignment_source: 'unassigned',
        approved: false,
        approved_at: null,
        updated_at: ts,
      };
    }

    if (slot.animation_type_id === canonicalTarget) {
      const effectiveCustomLabel =
        canonicalTarget === 'Custom Description'
          ? params.customStyleLabel?.trim() ||
            sourceCustomLabel ||
            'Custom Visual Reference Style'
          : null;

      return {
        ...slot,
        status: 'Successfully Classified',
        assigned_image: sourceImage,
        confidence_score: sourceConfidence,
        visual_characteristics:
          sourceCharacteristics.length > 0
            ? sourceCharacteristics
            : ['User-assigned visual reference'],
        classification_explanation:
          sourceExplanation ||
          `Assigned to ${slot.animation_type_label} by user review.`,
        custom_style_label: effectiveCustomLabel,
        style_profile: sourceStyleProfile,
        needs_review_reason: null,
        candidate_alternatives: sourceCandidates,
        assignment_source: 'user_corrected',
        approved: Boolean(params.markApproved),
        approved_at: params.markApproved ? ts : null,
        updated_at: ts,
      };
    }
    return slot;
  });

  void sourceAnalysis;

  return {
    ...lib,
    workflow_step: Math.max(lib.workflow_step, 7),
    slots: nextSlots,
    unassigned_images: nextUnassigned,
    updated_at: ts,
  };
}

export function clearAnimationSlotReference(params: {
  library: AnimationReferenceLibraryState;
  animationTypeId: string;
  moveToUnassigned?: boolean;
  nowIso?: string;
}): AnimationReferenceLibraryState {
  const ts = params.nowIso ?? new Date().toISOString();
  const canonicalTarget = canonicalizeAnimationTypeId(params.animationTypeId);
  const lib = normalizeAnimationReferenceLibrary(params.library);
  const targetSlot = lib.slots.find((s) => s.animation_type_id === canonicalTarget);
  if (!targetSlot) return lib;

  let nextUnassigned = [...lib.unassigned_images];
  if (params.moveToUnassigned && targetSlot.assigned_image) {
    nextUnassigned.push({
      image: targetSlot.assigned_image,
      analysis: {
        image_id: targetSlot.assigned_image.image_id,
        usable: true,
        unusable_reason: null,
        primary_prediction: targetSlot.animation_type_id,
        confidence_score: targetSlot.confidence_score ?? 0,
        candidate_rankings: targetSlot.candidate_alternatives,
        visual_characteristics: targetSlot.visual_characteristics,
        classification_explanation: targetSlot.classification_explanation,
        custom_style_label: targetSlot.custom_style_label,
        style_profile: targetSlot.style_profile ?? createEmptyStyleProfile(),
        is_ambiguous: false,
        ambiguity_notes: null,
      },
      status: 'Unmatched',
      reason: `Unassigned from "${targetSlot.animation_type_label}" by user.`,
    });
  }

  return {
    ...lib,
    slots: lib.slots.map((s) =>
      s.animation_type_id === canonicalTarget
        ? {
            ...s,
            status: 'Missing Reference',
            assigned_image: null,
            confidence_score: null,
            visual_characteristics: [],
            classification_explanation: '',
            custom_style_label: null,
            style_profile: null,
            needs_review_reason: null,
            candidate_alternatives: [],
            assignment_source: 'unassigned',
            approved: false,
            approved_at: null,
            updated_at: ts,
          }
        : s
    ),
    unassigned_images: nextUnassigned,
    updated_at: ts,
  };
}

export function approveAnimationReferenceLibrary(
  library: AnimationReferenceLibraryState,
  nowIso?: string
): AnimationReferenceLibraryState {
  const ts = nowIso ?? new Date().toISOString();
  const lib = normalizeAnimationReferenceLibrary(library);
  return {
    ...lib,
    workflow_step: 9,
    approved_at: ts,
    updated_at: ts,
    slots: lib.slots.map((slot) =>
      slot.assigned_image
        ? {
            ...slot,
            status:
              slot.status === 'Needs Review'
                ? 'Successfully Classified'
                : slot.status,
            needs_review_reason: null,
            approved: true,
            approved_at: slot.approved_at || ts,
            updated_at: ts,
          }
        : slot
    ),
  };
}

/**
 * Retrieves the saved reference binding for a selected Animation Type so production generation
 * receives its original reference image URL and reusable style profile automatically.
 */
export function buildActiveReferenceBinding(
  animationTypeId: string,
  library?: AnimationReferenceLibraryState | null
): ActiveAnimationReferenceBinding | null {
  const canonical = canonicalizeAnimationTypeId(animationTypeId);
  if (!canonical || canonical === 'Auto') return null;

  if (library) {
    const slot =
      library.slots.find((s) => s.animation_type_id === canonical) ??
      (canonical === '2D Animation'
        ? library.slots.find(
            (s) =>
              (s.animation_type_id === 'Digital 2D Animation' ||
                s.animation_type_id === 'Traditional 2D Animation') &&
              Boolean(s.assigned_image)
          )
        : undefined);
    if (slot && slot.assigned_image) {
      return {
        animationTypeId: canonical,
        imageUrl: slot.assigned_image.image_url,
        originalFilename: slot.assigned_image.original_filename,
        customStyleLabel: slot.custom_style_label,
        visualCharacteristics: slot.visual_characteristics,
        styleProfile: slot.style_profile,
        approvedAt: slot.approved_at,
      };
    }
  }

  return buildBuiltinAnimationReferenceBinding(canonical);
}

/**
 * Syncs a VisualStyleConfig with the latest stored reference library so switching Animation Types
 * or restoring a project automatically binds the corresponding reference image & style profile.
 */
export function syncVisualStyleWithReferenceLibrary(
  rawStyle: Partial<VisualStyleConfig> | null | undefined,
  library?: AnimationReferenceLibraryState | null
): VisualStyleConfig {
  const normalized = normalizeVisualStyleConfig(rawStyle);
  const binding = buildActiveReferenceBinding(normalized.animationType, library);
  const nextCustomValues = { ...normalized.customStyleValues };
  if (
    normalized.animationType === 'Custom Description' &&
    binding?.customStyleLabel &&
    !nextCustomValues.animationType?.trim()
  ) {
    nextCustomValues.animationType = binding.customStyleLabel;
  }
  return normalizeVisualStyleConfig({
    ...normalized,
    customStyleValues: nextCustomValues,
    activeAnimationReference: binding,
  });
}

/**
 * Builds strict style-only guidance for AI production prompts, guaranteeing the reference image
 * informs visual aesthetics only and never alters story content, character identity, clothing,
 * proportions, environment identity, or narrative continuity.
 */
export function buildReferenceStyleOnlyInstruction(
  binding?: ActiveAnimationReferenceBinding | null
): string {
  if (!binding) return '';
  const profile = binding.styleProfile;
  const lines = [
    `ACTIVE ANIMATION TYPE STYLE REFERENCE (${binding.animationTypeId}${
      binding.customStyleLabel ? ` · ${binding.customStyleLabel}` : ''
    }):`,
    binding.originalFilename
      ? `- Source Reference Image: ${binding.originalFilename} (${binding.imageUrl || 'stored'})`
      : null,
    profile?.artAndRenderingStyle
      ? `- Art & Rendering Style: ${profile.artAndRenderingStyle}`
      : null,
    profile?.lineArtAndOutline
      ? `- Line Art & Outline Characteristics: ${profile.lineArtAndOutline}`
      : null,
    profile?.colorPalette ? `- Color Palette: ${profile.colorPalette}` : null,
    profile?.lightingAndShading
      ? `- Lighting & Shading: ${profile.lightingAndShading}`
      : null,
    profile?.textureAndMaterial
      ? `- Texture & Material Appearance: ${profile.textureAndMaterial}`
      : null,
    profile?.characterDesign
      ? `- Stylistic Character Rendering Notes: ${profile.characterDesign}`
      : null,
    profile?.dimensionalityAndDepth
      ? `- Dimensionality & Depth: ${profile.dimensionalityAndDepth}`
      : null,
    profile?.animationCharacteristics
      ? `- Visual Motion / Staging Cues: ${profile.animationCharacteristics}`
      : null,
    '- STYLE-ONLY CONTINUITY BOUNDARY: Use this reference strictly for visual rendering style, line quality, color harmony, lighting, and surface texture. Do NOT change story events, character identity, character facial identity, clothing/accessories, narrative proportions, environment identity, or scene composition.',
  ].filter((x): x is string => Boolean(x));

  return lines.join('\n');
}
