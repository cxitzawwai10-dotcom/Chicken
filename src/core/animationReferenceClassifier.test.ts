import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ANIMATION_TYPE_RUBRICS,
  approveAnimationReferenceLibrary,
  assignImageToAnimationSlot,
  buildActiveReferenceBinding,
  buildReferenceStyleOnlyInstruction,
  clearAnimationSlotReference,
  createEmptyStyleProfile,
  enforceOneToOneClassification,
  syncVisualStyleWithReferenceLibrary,
  validateReferenceImageUpload,
} from './animationReferenceClassifier';
import { createEmptyProject } from './studioEngine';
import type {
  ImageAnalysisResult,
  ShotRecord,
  UploadedReferenceImageRecord,
} from './types';
import {
  ANIMATION_TYPE_OPTIONS,
  applyVisualStyleToShotRecord,
  buildGlobalVisualDirectionPrompt,
  canonicalizeAnimationTypeId,
  createDefaultVisualStyleConfig,
} from './visualStyleConfig';

function makeImg(
  idx: number,
  overrides: Partial<UploadedReferenceImageRecord> = {}
): UploadedReferenceImageRecord {
  return {
    image_id: `IMG_${String(idx).padStart(3, '0')}`,
    original_filename: `ref_${idx}.jpg`,
    stored_filename: `REFIMG_${idx}.jpg`,
    mime_type: 'image/jpeg',
    file_size_bytes: 120_000,
    sha256: `hash_${idx}`,
    image_url: `/api/animation-references/files/REFIMG_${idx}.jpg`,
    uploaded_at: '2026-11-22T09:00:00.000Z',
    source_kind: 'user_upload',
    ...overrides,
  };
}

function makeAnalysis(
  image_id: string,
  primary: string,
  confidence: number,
  extra: Partial<ImageAnalysisResult> = {}
): ImageAnalysisResult {
  return {
    image_id,
    usable: true,
    unusable_reason: null,
    primary_prediction: primary,
    confidence_score: confidence,
    candidate_rankings: [
      { animationTypeId: primary, score: confidence, reason: `Matches ${primary}` },
    ],
    visual_characteristics: [`Distinct ${primary} rendering`],
    classification_explanation: `Visual features strongly indicate ${primary}.`,
    custom_style_label: null,
    style_profile: {
      ...createEmptyStyleProfile(),
      artAndRenderingStyle: `${primary} rendering style`,
      lineArtAndOutline: 'Consistent controlled contour weight',
      colorPalette: 'Cohesive atmospheric palette',
      lightingAndShading: 'Directional key and soft rim fill',
      textureAndMaterial: 'Distinct surface finish',
      characterDesign: 'Balanced stylistic proportions',
      dimensionalityAndDepth: 'Clear spatial separation',
      animationCharacteristics: 'Static reference frame — visual cues consistent with target medium',
    },
    is_ambiguous: false,
    ambiguity_notes: null,
    ...extra,
  };
}

test('Exact 9 visual Animation Types and 21 classifier rubrics align and normalize aliases cleanly', () => {
  assert.equal(ANIMATION_TYPE_OPTIONS.length, 9);
  assert.equal(ANIMATION_TYPE_RUBRICS.length, 21);

  assert.equal(ANIMATION_TYPE_RUBRICS[0].id, 'Traditional 2D Animation');
  assert.equal(ANIMATION_TYPE_RUBRICS[18].id, 'Chinese Donghua');
  assert.equal(ANIMATION_TYPE_RUBRICS[19].id, 'Pop Vector 2D');
  assert.equal(ANIMATION_TYPE_RUBRICS[20].id, 'Custom Description');

  assert.equal(canonicalizeAnimationTypeId('Custom Animation Type'), 'Custom Description');
  assert.equal(canonicalizeAnimationTypeId('chinese Dhounghua'), 'Chinese Donghua');
  assert.equal(canonicalizeAnimationTypeId('Chinese Donghua'), 'Chinese Donghua');
});

test('validateReferenceImageUpload accepts supported image formats and rejects empty/oversized/invalid files', () => {
  assert.equal(
    validateReferenceImageUpload({ filename: 'sample.jpg', mimeType: 'image/jpeg', sizeBytes: 1024 }).usable,
    true
  );
  assert.equal(
    validateReferenceImageUpload({ filename: 'sample.webp', mimeType: '', sizeBytes: 2048 }).usable,
    true
  );
  assert.equal(
    validateReferenceImageUpload({ filename: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 2048 }).usable,
    false
  );
  assert.equal(
    validateReferenceImageUpload({ filename: 'empty.png', mimeType: 'image/png', sizeBytes: 0 }).usable,
    false
  );
  assert.equal(
    validateReferenceImageUpload({
      filename: 'huge.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 20 * 1024 * 1024,
    }).usable,
    false
  );
});

test('enforceOneToOneClassification preserves strict 1-to-1 uniqueness, flags duplicates & collisions, and never forces weak fits', () => {
  const images: UploadedReferenceImageRecord[] = [
    makeImg(1), // Strong Anime (94%)
    makeImg(2), // Strong Claymation (91%)
    makeImg(3), // Colliding Anime (82%) with no strong valid 2nd option -> flagged in unassigned Needs Review
    makeImg(4, { sha256: 'hash_1' }), // Exact duplicate of img 1 -> flagged Needs Review
    makeImg(5), // Weak ambiguous candidate (max 38%) -> Unmatched (never forced into empty slot!)
    makeImg(6), // Strong Chinese Donghua via alias 'chinese Dhounghua' (89%)
  ];

  const analyses: ImageAnalysisResult[] = [
    makeAnalysis('IMG_001', 'Anime', 94),
    makeAnalysis('IMG_002', 'Claymation', 91),
    makeAnalysis('IMG_003', 'Anime', 82),
    makeAnalysis('IMG_004', 'Anime', 94),
    makeAnalysis('IMG_005', 'Pixel Animation', 38),
    makeAnalysis('IMG_006', 'chinese Dhounghua', 89),
  ];

  const result = enforceOneToOneClassification({
    images,
    analyses,
    runId: 'RUN_TEST_1',
    modelUsed: 'gemini-4-hydrogen',
  });

  const animeSlot = result.slots.find((s) => s.animation_type_id === 'Anime')!;
  const claySlot = result.slots.find((s) => s.animation_type_id === 'Claymation')!;
  const donghuaSlot = result.slots.find((s) => s.animation_type_id === 'Chinese Donghua')!;
  const popVectorSlot = result.slots.find((s) => s.animation_type_id === 'Pop Vector 2D')!;

  assert.equal(animeSlot.status, 'Successfully Classified');
  assert.equal(animeSlot.assigned_image?.image_id, 'IMG_001');
  assert.equal(claySlot.assigned_image?.image_id, 'IMG_002');
  assert.equal(donghuaSlot.assigned_image?.image_id, 'IMG_006');
  assert.equal(popVectorSlot.status, 'Missing Reference');
  assert.equal(popVectorSlot.assigned_image, null);

  // Every assigned image appears in at most 1 slot
  const assignedIds = result.slots
    .map((s) => s.assigned_image?.image_id)
    .filter((id): id is string => Boolean(id));
  assert.equal(assignedIds.length, new Set(assignedIds).size);

  // Unassigned holds IMG_003 (Needs Review), IMG_004 (Needs Review duplicate), IMG_005 (Unmatched)
  assert.equal(result.unassigned_images.length, 3);
  assert.equal(
    result.unassigned_images.find((u) => u.image.image_id === 'IMG_003')?.status,
    'Needs Review'
  );
  assert.equal(
    result.unassigned_images.find((u) => u.image.image_id === 'IMG_004')?.status,
    'Needs Review'
  );
  assert.equal(
    result.unassigned_images.find((u) => u.image.image_id === 'IMG_005')?.status,
    'Unmatched'
  );
});

test('Custom Description guardrails prevent lazy fallback when a predefined category fits, while accepting genuinely unique custom styles', () => {
  const images = [makeImg(10), makeImg(11)];
  const analyses: ImageAnalysisResult[] = [
    // Lazy Custom Description prediction even though Rotoscope scored 78% -> should use Rotoscope!
    makeAnalysis('IMG_010', 'Custom Description', 80, {
      custom_style_label: 'Traced video',
      candidate_rankings: [
        { animationTypeId: 'Custom Description', score: 80, reason: 'Custom' },
        { animationTypeId: 'Rotoscope', score: 78, reason: 'Live-action traced outlines' },
      ],
    }),
    // Genuinely unique style where all predefined categories are < 55 -> accepts Custom Description
    makeAnalysis('IMG_011', 'Custom Description', 86, {
      custom_style_label: 'Embossed Copper Relief Stop-Motion',
      candidate_rankings: [
        { animationTypeId: 'Custom Description', score: 86, reason: 'Unique relief metalwork' },
        { animationTypeId: 'Claymation', score: 34, reason: 'Weak sculptural similarity' },
      ],
    }),
  ];

  const lib = enforceOneToOneClassification({
    images,
    analyses,
    runId: 'RUN_CUSTOM_GUARD',
    modelUsed: 'gemini-4-hydrogen',
  });

  const rotoSlot = lib.slots.find((s) => s.animation_type_id === 'Rotoscope')!;
  const customSlot = lib.slots.find((s) => s.animation_type_id === 'Custom Description')!;

  assert.equal(rotoSlot.assigned_image?.image_id, 'IMG_010');
  assert.equal(customSlot.assigned_image?.image_id, 'IMG_011');
  assert.equal(customSlot.custom_style_label, 'Embossed Copper Relief Stop-Motion');
});

test('Manual reassignment, approval, and style-only prompt integration preserve story/character identity and continuity', () => {
  const images = [makeImg(1), makeImg(2)];
  const analyses = [
    makeAnalysis('IMG_001', 'Anime', 92),
    makeAnalysis('IMG_002', 'Anime', 85),
  ];

  let lib = enforceOneToOneClassification({
    images,
    analyses,
    runId: 'RUN_REASSIGN',
    modelUsed: 'gemini-4-hydrogen',
  });

  // Reassign IMG_002 from unassigned into Realistic Anime manually
  lib = assignImageToAnimationSlot({
    library: lib,
    targetAnimationTypeId: 'Realistic Anime',
    imageId: 'IMG_002',
  });
  assert.equal(
    lib.slots.find((s) => s.animation_type_id === 'Realistic Anime')?.assigned_image?.image_id,
    'IMG_002'
  );
  assert.equal(lib.unassigned_images.length, 0);

  // Clear Anime slot back to unassigned
  lib = clearAnimationSlotReference({
    library: lib,
    animationTypeId: 'Anime',
    moveToUnassigned: true,
  });
  assert.equal(
    lib.slots.find((s) => s.animation_type_id === 'Anime')?.status,
    'Missing Reference'
  );
  assert.equal(lib.unassigned_images.length, 1);

  // Approve library
  lib = approveAnimationReferenceLibrary(lib);
  assert.equal(lib.workflow_step, 9);
  assert.equal(
    lib.slots.find((s) => s.animation_type_id === 'Realistic Anime')?.approved,
    true
  );

  // Sync VisualStyleConfig for a project selecting Realistic Anime
  const syncedStyle = syncVisualStyleWithReferenceLibrary(
    {
      ...createDefaultVisualStyleConfig(),
      animationType: 'Realistic Anime',
    },
    lib
  );

  const binding = buildActiveReferenceBinding('Realistic Anime', lib);
  assert.ok(binding);
  assert.equal(binding.imageUrl, '/api/animation-references/files/REFIMG_2.jpg');

  const stylePrompt = buildGlobalVisualDirectionPrompt(syncedStyle);
  assert.match(stylePrompt, /Realistic Anime/);
  assert.match(stylePrompt, /Reference Style Profile/);

  const instruction = buildReferenceStyleOnlyInstruction(syncedStyle.activeAnimationReference);
  assert.match(instruction, /STYLE-ONLY CONTINUITY BOUNDARY/);
  assert.match(instruction, /Do NOT change story events, character identity/);

  // Apply to a shot: visual prompt includes style guidance while dialogue and shot scene continuity stay untouched
  const sampleProj = createEmptyProject('PROJ_REF_TEST', 'Production Reference Fixture');
  sampleProj.visualStyleConfig = syncedStyle;
  const origShot: ShotRecord = {
    shot_id: 'SHOT_REF_001', scene_id: 'SCENE_REF_001', shot_number: 1,
    shot_duration: '5 seconds', shot_type: 'Medium', camera_angle: 'Eye level',
    camera_movement: 'Static', lens: '35mm', composition: 'Centered',
    character_position: 'Center frame', character_action: 'Standing', facial_expression: 'Neutral',
    environment: 'Interior', lighting: 'Soft', color_palette: 'Warm',
    first_frame_prompt: 'Opening frame', last_frame_prompt: 'Closing frame', motion_prompt: 'Subtle movement',
    dialogue: '', voice_direction: '', sound_effects: '', ambient_sound: '', background_music: '',
    negative_prompt: '', continuity_notes: '', updated_at: '2026-12-04T00:00:00.000Z',
  };
  const styledShot = applyVisualStyleToShotRecord(origShot, sampleProj);
  assert.equal(styledShot.dialogue, origShot.dialogue);
  assert.equal(styledShot.continuity_notes, origShot.continuity_notes);
  assert.match(styledShot.first_frame_prompt, /Realistic Anime/);
});
