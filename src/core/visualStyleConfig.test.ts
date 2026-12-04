import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  formatShotThreeBoxes,
  runCinematicProductionPipeline,
} from './autoPipeline';
import { runV5BlueprintAndChaptersSequentially } from './testHelpers';
import {
  autoRepairCinematicContinuity,
  decomposeProseActionToAtomicBeats,
} from './cinematicIntelligence';
import {
  analyzeAndApplyShotSequenceTransitions,
  autoCorrectAndRevalidateShotSequence,
} from './shotTransitionEngine';
import { approveCompleteNovelTransaction, createEmptyProject, normalizeProject } from './studioEngine';
import type { CinematicIntelligenceData } from './types';
import {
  ANIMATION_STYLE_OPTIONS,
  ANIMATION_TYPE_OPTIONS,
  ART_STYLE_OPTIONS,
  CONTINUITY_STORYBOARD_FRAMES,
  SHARED_ANIMATION_STYLE_LIBRARY,
  SHARED_ART_STYLE_LIBRARY,
  SHARED_STYLE_AUTO_OPTIONS,
  VISUAL_REFINEMENT_CATEGORIES,
  applyVisualStylePatchWithCompatibility,
  applyVisualStyleToShotRecord,
  buildCompactFrameStyleClause,
  buildGlobalVisualDirectionPrompt,
  createDefaultVisualStyleConfig,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  getCompatibleAnimationStyles,
  getCompatibleArtStyles,
  isSharedAnimationStyleId,
  isSharedArtStyleId,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
  validateVisualStyleConfig,
} from './visualStyleConfig';

test('Visual Style catalogs expose exact 9/9/26 category counts, unique IDs, and every reference asset exists on disk', () => {
  assert.equal(ANIMATION_TYPE_OPTIONS.length, 9);
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);
  assert.equal(ART_STYLE_OPTIONS.length, 29);
  assert.equal(ANIMATION_STYLE_OPTIONS.length, 11);
  assert.equal(VISUAL_REFINEMENT_CATEGORIES.length, 5);
  assert.equal(CONTINUITY_STORYBOARD_FRAMES.length, 3);

  const expectedAnimTypes = [
    '2D Animation',
    '3D Animation',
    '2.5D Animation',
    'Stop Motion',
    'Hybrid Animation',
    'Hand-Drawn',
    'Frame-by-Frame',
    'Rotoscoping',
    'Silhouette Animation',
  ];
  assert.deepEqual(ANIMATION_TYPE_OPTIONS.map((o) => o.id), expectedAnimTypes);

  const expectedAnimStyles = [
    '2D Animation',
    '3D Animation',
    '2.5D Animation',
    'Hybrid Animation',
    'Hand-Drawn',
    'Realistic 3D',
    'Soft / Stylized 3D',
    'Rotoscope',
    'Comic Motion',
  ];
  assert.deepEqual(SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.id), expectedAnimStyles);

  const expectedArtStyles = [
    'Anime',
    '3D Animation',
    '2.5D Style',
    'Hand-Drawn',
    'Oil Painting',
    'Acrylic Painting',
    'Cartoon',
    'Sketch',
    'Cyberpunk',
    'Steampunk',
    'Fantasy',
    'Sci-Fi',
    'Surrealism',
    'Impressionism',
    'Ink Wash',
    'Noir',
    'Photorealistic',
    'Colored Pencil',
    'Realistic CGI',
    'Realistic Anime',
    'Chinese Donghua',
    'Ligne Claire',
    'Lantern Rain Anime Painting',
    'Concept Character Sketch',
    'Bold Cartoon Caricature',
    'Photorealistic Sci-Fi Film',
  ];
  assert.deepEqual(SHARED_ART_STYLE_LIBRARY.map((o) => o.id), expectedArtStyles);
  assert.equal(new Set(expectedArtStyles).size, 26);

  const expectedRefCats = ['lighting', 'colorPalette', 'texture', 'lineArt', 'rendering'];
  assert.deepEqual(
    VISUAL_REFINEMENT_CATEGORIES.map((c) => c.key),
    expectedRefCats
  );

  for (const cat of VISUAL_REFINEMENT_CATEGORIES) {
    assert.equal(cat.options[0].id, 'Auto');
    assert.equal(cat.options[cat.options.length - 1].id, 'Custom');
  }

  for (const opt of ANIMATION_TYPE_OPTIONS) {
    assert.ok(
      opt.previewImage.startsWith('/visual-reference-library/animation-types/'),
      `Expected /visual-reference-library/animation-types/ image for ${opt.id}, got ${opt.previewImage}`
    );
    assert.ok(opt.description.trim().length > 15);
    assert.ok(opt.styleProfile, `Expected analyzed styleProfile for ${opt.id}`);
  }

  const allPreviewPaths = [
    ...ANIMATION_TYPE_OPTIONS.map((o) => o.previewImage),
    ...SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.previewImage),
    ...SHARED_ART_STYLE_LIBRARY.map((o) => o.previewImage),
    ...ART_STYLE_OPTIONS.map((o) => o.previewImage),
    ...ANIMATION_STYLE_OPTIONS.map((o) => o.previewImage),
    ...VISUAL_REFINEMENT_CATEGORIES.flatMap((c) => c.options.map((o) => o.previewImage)),
    ...CONTINUITY_STORYBOARD_FRAMES.map((f) => f.previewImage),
  ];

  // 9 + 9 + 26 + 29 + 11 + (9+10+8+7+8 = 42) + 3 = 129 distinct preview plates
  assert.equal(allPreviewPaths.length, 129);
  assert.equal(new Set(allPreviewPaths).size, 129);

  for (const rel of allPreviewPaths) {
    const absPath = path.resolve(process.cwd(), 'public', rel.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing preview image: ${absPath}`);
  }
});

test('Legacy projects normalize backward-compatibly and custom/Auto visual refinements resolve cleanly', () => {
  const legacyRaw = {
    project: {
      project_id: 'LEGACY_001',
      title: 'Legacy Project',
    },
  } as unknown as Partial<import('./types').NovelProject>;
  const hydrated = normalizeProject(legacyRaw);
  const defaults = createDefaultVisualStyleConfig();
  assert.equal(defaults.animationType, 'Auto');
  assert.equal(defaults.artStyle, 'Auto');
  assert.equal(defaults.animationStyle, 'Auto');
  assert.equal(defaults.visualRefinementEnabled, true);
  assert.equal(defaults.continuitySettings.enabled, true);
  assert.equal(hydrated.visualStyleConfig?.animationType, defaults.animationType);
  assert.equal(hydrated.visualStyleConfig?.artStyle, defaults.artStyle);
  assert.equal(hydrated.visualStyleConfig?.animationStyle, defaults.animationStyle);
  assert.equal(hydrated.visualStyleConfig?.visualRefinement.lighting, 'Auto');
  assert.equal(hydrated.visualStyleConfig?.continuitySettings.enabled, true);

  const autoEff = resolveEffectiveVisualStyle(defaults);
  assert.equal(autoEff.refinementSummaryList.length, 0);
  assert.equal(autoEff.referenceImageUrl, null);
  assert.equal(defaults.activeAnimationReference, null);
  const anim3dNormalized = normalizeVisualStyleConfig({ animationType: '3D Animation' });
  assert.equal(
    anim3dNormalized.activeAnimationReference?.imageUrl,
    '/visual-reference-library/animation-types/3d-animation.png'
  );
  const cgiNormalized = normalizeVisualStyleConfig({ animationType: 'Realistic CGI' });
  assert.equal(
    cgiNormalized.activeAnimationReference?.imageUrl,
    '/assets/aistudio/1795360449718_e3c0450f.jpg'
  );

  // Custom validation rejects empty custom input and accepts populated custom input
  const invalidCustom = normalizeVisualStyleConfig({
    animationType: 'Custom Description',
    customStyleValues: { animationType: '' },
  });
  const badCheck = validateVisualStyleConfig(invalidCustom);
  assert.equal(badCheck.valid, false);
  assert.ok(badCheck.issues.length >= 1);

  // Legacy alias Custom Animation Type and chinese Dhounghua normalize cleanly
  assert.equal(
    normalizeVisualStyleConfig({ animationType: 'Custom Animation Type' }).animationType,
    'Custom Description'
  );
  assert.equal(
    normalizeVisualStyleConfig({ animationType: 'chinese Dhounghua' }).animationType,
    'Chinese Donghua'
  );

  const validCustom = normalizeVisualStyleConfig({
    animationType: 'Custom Description',
    artStyle: 'Watercolor',
    animationStyle: 'Dynamic Anime Motion',
    visualRefinement: {
      lighting: 'Custom',
      colorPalette: 'Warm',
      texture: 'Auto',
      lineArt: 'Thin Lines',
      rendering: 'Auto',
    },
    customStyleValues: {
      animationType: 'Ink-on-glass stop motion',
      lighting: 'Bioluminescent lantern twilight',
    },
  });
  assert.equal(validateVisualStyleConfig(validCustom).valid, true);
  const customEff = resolveEffectiveVisualStyle(validCustom);
  assert.equal(customEff.animationTypeLabel, 'Ink-on-glass stop motion');
  assert.equal(customEff.lightingPrompt, 'Bioluminescent lantern twilight');
  assert.equal(customEff.texturePrompt, null);
  assert.ok(
    buildGlobalVisualDirectionPrompt(validCustom).includes('Ink-on-glass stop motion')
  );
});

test('Action & Motion Continuity decomposes door opening steps and auto-repairs missing intermediate beats & shot boundary inheritance', () => {
  const { beats } = decomposeProseActionToAtomicBeats(
    'Reaches for the door handle, grasps the handle, turns the handle, pushes the door open, and walks through the doorway.',
    {
      actionId: 'ACT_DOOR_TEST',
      characterId: 'CHAR_001',
      characterName: 'ကိုသက်နိုင်',
      environmentId: 'ENV_001',
      initialPose: 'standing',
      initialPosition: 'at_doorway',
    }
  );
  assert.ok(beats.length >= 5);
  assert.ok(beats.some((b) => /reach/i.test(b.action_description)));
  assert.ok(beats.some((b) => /grasp/i.test(b.action_description)));
  assert.ok(beats.some((b) => /turn/i.test(b.action_description)));
  assert.ok(beats.some((b) => /open|push/i.test(b.action_description)));
  assert.ok(beats.some((b) => /walk.*through/i.test(b.action_description)));

  // Now simulate a broken action jumping directly from seated -> open door without standing/walking/handle,
  // plus mismatched consecutive shot frame state!
  const brokenData: CinematicIntelligenceData = {
    schema_version: '1.0',
    generated_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    environments: [
      {
        environment_id: 'ENV_001',
        location_id: 'LOC_001',
        scene_id: 'SCENE_001',
        name: 'Study Room',
        room_layout: 'INT. Study Room',
        furniture: ['Wooden desk', 'Main door'],
        background_objects: ['Bookshelf'],
        lighting_conditions: 'Warm tungsten',
        environmental_details: 'Quiet room',
        must_remain_present_objects: ['Wooden desk'],
        door_states: { main_door: 'closed' },
      },
    ],
    initial_character_states: [
      {
        state_id: 'CSTATE_1',
        character_id: 'CHAR_001',
        character_name: 'ကိုသက်နိုင်',
        environment_id: 'ENV_001',
        position: 'seated_at_desk',
        body_orientation: 'facing_desk',
        pose: 'seated',
        clothing: 'Dark raincoat',
        appearance: 'Glasses',
        facial_expression: 'Alert',
        held_prop_ids: [],
        physical_condition: 'Healthy',
        present_in_environment: true,
      },
    ],
    props: [],
    prop_changes: [],
    action_sequences: [
      {
        action_id: 'ACT_BROKEN',
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        source_prose: 'Opens the door',
        summary: 'Opens the door and walks through',
        beat_ids: ['B_OPEN', 'B_THROUGH'],
      },
    ],
    action_beats: [
      {
        beat_id: 'B_OPEN',
        action_id: 'ACT_BROKEN',
        order_index: 1,
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        character_id: 'CHAR_001',
        action_description: 'Pushes the door open',
        starting_state: 'pos=at_doorway',
        ending_state: 'door[main_door]=open',
        required_previous_action_id: null,
        duration_guidance: '1.0s',
        environment_id: 'ENV_001',
        prop_ids: [],
        door_state_change: { door_id: 'main_door', to_state: 'open' },
      },
      {
        beat_id: 'B_THROUGH',
        action_id: 'ACT_BROKEN',
        order_index: 2,
        scene_id: 'SCENE_001',
        shot_id: 'SHOT_001',
        character_id: 'CHAR_001',
        action_description: 'Walks through the doorway',
        starting_state: 'pos=at_doorway',
        ending_state: 'pos=corridor',
        required_previous_action_id: 'B_OPEN',
        duration_guidance: '1.5s',
        environment_id: 'ENV_001',
        prop_ids: [],
        requires_open_door_id: 'main_door',
      },
    ],
    frame_states: [
      {
        frame_state_id: 'F1_END',
        shot_id: 'SHOT_001',
        scene_id: 'SCENE_001',
        frame_role: 'end',
        environment_id: 'ENV_001',
        lighting_conditions: 'Warm tungsten',
        camera_framing: 'MS',
        character_states: [
          {
            state_id: 'C1_END',
            character_id: 'CHAR_001',
            character_name: 'ကိုသက်နိုင်',
            environment_id: 'ENV_001',
            position: 'at_doorway',
            body_orientation: 'facing_door',
            pose: 'standing',
            clothing: 'Dark raincoat',
            appearance: 'Glasses',
            facial_expression: 'Alert',
            held_prop_ids: [],
            physical_condition: 'Healthy',
            present_in_environment: true,
          },
        ],
        prop_states: [],
        door_states: { main_door: 'open' },
        must_remain_present_objects: ['Wooden desk'],
        inherited_from_frame_state_id: null,
        justified_transition_note: null,
      },
      {
        frame_state_id: 'F2_START',
        shot_id: 'SHOT_002',
        scene_id: 'SCENE_001',
        frame_role: 'start',
        environment_id: 'ENV_001',
        lighting_conditions: 'Warm tungsten',
        camera_framing: 'MS',
        character_states: [
          {
            state_id: 'C2_START',
            character_id: 'CHAR_001',
            character_name: 'ကိုသက်နိုင်',
            environment_id: 'ENV_001',
            position: 'seated_at_desk', // mismatch!
            body_orientation: 'facing_desk',
            pose: 'seated', // mismatch!
            clothing: 'Dark raincoat',
            appearance: 'Glasses',
            facial_expression: 'Alert',
            held_prop_ids: [],
            physical_condition: 'Healthy',
            present_in_environment: true,
          },
        ],
        prop_states: [],
        door_states: { main_door: 'closed' }, // mismatch!
        must_remain_present_objects: ['Wooden desk'],
        inherited_from_frame_state_id: 'F1_END',
        justified_transition_note: null,
      },
    ],
    continuity_findings: [],
    unresolved_ambiguities_count: 0,
    last_validated_at: '2026-01-01T00:00:00Z',
  };

  const repaired = autoRepairCinematicContinuity(brokenData);
  assert.ok(repaired.repairsApplied.length >= 5);
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Stands up from seat'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Walks toward door'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Reaches for door handle'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Grasps door handle'));
  assert.ok(repaired.data.action_beats.some((b) => b.action_description === 'Turns door handle'));

  // Verify Shot 2 Start Frame inherited Shot 1 End Frame position, pose, and open door state
  const repairedF2Start = repaired.data.frame_states.find((f) => f.frame_state_id === 'F2_START')!;
  assert.equal(repairedF2Start.character_states[0].position, 'at_doorway');
  assert.equal(repairedF2Start.character_states[0].pose, 'standing');
  assert.equal(repairedF2Start.door_states.main_door, 'open');
  assert.equal(
    repaired.data.continuity_findings.filter((f) => f.severity === 'CRITICAL' && !f.resolved).length,
    0
  );
});

test('44-image Visual Reference Library separates 9 Animation Types, 9 Animation Styles, and 26 Art Styles with verified local files and metadata', () => {
  assert.equal(ANIMATION_TYPE_OPTIONS.length, 9);
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.animationStyle.id, 'Auto');
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.artStyle.id, 'Auto');
  assert.equal(SHARED_STYLE_AUTO_OPTIONS.animationType.id, 'Auto');

  const typePaths = ANIMATION_TYPE_OPTIONS.map((o) => o.previewImage);
  const animPaths = SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.previewImage);
  const artPaths = SHARED_ART_STYLE_LIBRARY.map((o) => o.previewImage);

  assert.equal(new Set(typePaths).size, 9);
  assert.equal(new Set(animPaths).size, 9);
  assert.equal(new Set(artPaths).size, 26);
  assert.equal(new Set([...typePaths, ...animPaths, ...artPaths]).size, 44);
  assert.equal(new Set(ANIMATION_TYPE_OPTIONS.map((o) => o.id)).size, 9);
  assert.equal(new Set(SHARED_ANIMATION_STYLE_LIBRARY.map((o) => o.id)).size, 9);
  assert.equal(new Set(SHARED_ART_STYLE_LIBRARY.map((o) => o.id)).size, 26);

  for (const item of SHARED_ANIMATION_STYLE_LIBRARY) {
    assert.ok(item.previewImage.startsWith('/visual-reference-library/animation-styles/'));
    assert.ok(isSharedAnimationStyleId(item.id));
    const absPath = path.resolve(process.cwd(), 'public', item.previewImage.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing animation style image: ${absPath}`);
  }

  for (const item of SHARED_ART_STYLE_LIBRARY) {
    assert.ok(item.previewImage.startsWith('/visual-reference-library/art-styles/'));
    assert.ok(isSharedArtStyleId(item.id));
    const absPath = path.resolve(process.cwd(), 'public', item.previewImage.replace(/^\//, ''));
    assert.equal(fs.existsSync(absPath), true, `Missing art style image: ${absPath}`);
  }

  const manifestPath = path.resolve(
    process.cwd(),
    'public',
    'visual-reference-library',
    'metadata',
    'reference-library.json'
  );
  assert.equal(fs.existsSync(manifestPath), true, 'Missing reference-library.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.total_options_processed, 44);
  assert.equal(manifest.reference_images_collected, 44);
  assert.equal(manifest.locally_stored_images, 44);
  assert.equal(manifest.external_only_references, 0);
  assert.equal(manifest.duplicate_images_detected, 0);
  assert.equal(manifest.entries.length, 44);
  assert.equal(
    new Set(manifest.entries.map((e: { sha256: string }) => e.sha256)).size,
    44
  );
  for (const entry of manifest.entries) {
    assert.ok(entry.license && entry.license.trim().length > 0);
    assert.ok(entry.creator_or_artist && entry.creator_or_artist.trim().length > 0);
    assert.ok(entry.original_image_url && entry.original_image_url.startsWith('http'));
    const absImg = path.resolve(process.cwd(), 'public', entry.image_file.replace(/^\//, ''));
    assert.equal(fs.existsSync(absImg), true, `Missing manifest asset ${absImg}`);
  }
});

test('Visual Settings Compatibility System validates every Animation Type, Animation Style, and Art Style without dead ends', () => {
  const allTypes = ['Auto', ...ANIMATION_TYPE_OPTIONS.map((o) => o.id), 'Custom Description'];
  assert.equal(SHARED_ANIMATION_STYLE_LIBRARY.length, 9);
  assert.equal(SHARED_ART_STYLE_LIBRARY.length, 26);

  for (const animType of allTypes) {
    const compatAnimStyles = getCompatibleAnimationStyles(animType);
    assert.ok(
      compatAnimStyles.length >= 2,
      `Animation Type "${animType}" must support at least 2 Animation Styles (got ${compatAnimStyles.length})`
    );

    // Auto / Custom / Hybrid Animation allow all options
    if (animType === 'Auto' || animType === 'Custom Description' || animType === 'Hybrid Animation') {
      assert.equal(compatAnimStyles.length, SHARED_ANIMATION_STYLE_LIBRARY.length);
      assert.equal(
        getCompatibleArtStyles(animType, 'Auto').length,
        SHARED_ART_STYLE_LIBRARY.length
      );
    }

    // Every compatible (Animation Type, Animation Style) pair must have >= 2 compatible Art Styles
    for (const animStyle of compatAnimStyles) {
      const compatArtStyles = getCompatibleArtStyles(animType, animStyle.id);
      assert.ok(
        compatArtStyles.length >= 2,
        `Pair (${animType}, ${animStyle.id}) must support at least 2 Art Styles (got ${compatArtStyles.length})`
      );
    }
  }
});

test('Visual Settings Compatibility System allows legitimate cross-approach combinations and blocks incompatible ones', () => {
  // Hybrid Animation bridges 2D, 3D, rotoscope, and painterly workflows
  assert.equal(
    getAnimationStyleCompatibility('Hybrid Animation', '2D Animation').compatible,
    true
  );
  assert.equal(
    getAnimationStyleCompatibility('Hybrid Animation', 'Realistic 3D').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('Hybrid Animation', '2.5D Animation', 'Chinese Donghua')
      .compatible,
    true
  );

  // Hand-Drawn disables 3D CGI and photorealistic live-action film
  assert.equal(
    getAnimationStyleCompatibility('Hand-Drawn', 'Realistic 3D').compatible,
    false
  );
  assert.equal(
    getArtStyleCompatibility('Hand-Drawn', '2D Animation', 'Photorealistic Sci-Fi Film')
      .compatible,
    false
  );

  // 3D Animation disables 2D Hand-Drawn / Rotoscope while allowing 3D / Photorealistic
  assert.equal(
    getAnimationStyleCompatibility('3D Animation', 'Rotoscope').compatible,
    false
  );
  assert.equal(
    getAnimationStyleCompatibility('3D Animation', 'Realistic 3D').compatible,
    true
  );
  assert.equal(
    getArtStyleCompatibility('3D Animation', 'Realistic 3D', 'Photorealistic').compatible,
    true
  );

  // Art Style depends on BOTH Animation Type AND Animation Style
  assert.equal(
    getArtStyleCompatibility('3D Animation', 'Realistic 3D', 'Sketch').compatible,
    false
  );
  assert.equal(
    getArtStyleCompatibility('Frame-by-Frame', 'Hand-Drawn', 'Sketch').compatible,
    true
  );
});

test('Changing Animation Type or Animation Style automatically clears incompatible selections and never keeps invalid combinations', () => {
  // Start with 2D Animation + 2D Animation + Lantern Rain Anime Painting
  const step1 = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '2D Animation',
  });
  const step2 = applyVisualStylePatchWithCompatibility(step1.config, {
    animationStyle: '2D Animation',
  });
  const step3 = applyVisualStylePatchWithCompatibility(step2.config, {
    artStyle: 'Lantern Rain Anime Painting',
  });
  assert.equal(step3.config.animationType, '2D Animation');
  assert.equal(step3.config.animationStyle, '2D Animation');
  assert.equal(step3.config.artStyle, 'Lantern Rain Anime Painting');
  assert.equal(validateVisualStyleConfig(step3.config).valid, true);

  // Switch Animation Type to Stop Motion -> both Animation Style & Art Style become incompatible and clear to Auto
  const switchedToStopMo = applyVisualStylePatchWithCompatibility(step3.config, {
    animationType: 'Stop Motion',
  });
  assert.equal(switchedToStopMo.config.animationType, 'Stop Motion');
  assert.equal(switchedToStopMo.config.animationStyle, 'Auto');
  assert.equal(switchedToStopMo.config.artStyle, 'Auto');
  assert.deepEqual(switchedToStopMo.resetFields, ['animationStyle', 'artStyle']);
  assert.equal(validateVisualStyleConfig(switchedToStopMo.config).valid, true);

  // Select 3D Animation + Soft / Stylized 3D + Cartoon
  const anim3d = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '3D Animation',
  });
  const soft3d = applyVisualStylePatchWithCompatibility(anim3d.config, {
    animationStyle: 'Soft / Stylized 3D',
  });
  const cartoonArt = applyVisualStylePatchWithCompatibility(soft3d.config, {
    artStyle: 'Cartoon',
  });
  assert.equal(cartoonArt.config.artStyle, 'Cartoon');

  // Switch Animation Style to Realistic 3D (compatible with 3D Animation, incompatible with Cartoon)
  // -> Animation Style updates, Art Style automatically clears to Auto!
  const switchedAnimStyle = applyVisualStylePatchWithCompatibility(cartoonArt.config, {
    animationStyle: 'Realistic 3D',
  });
  assert.equal(switchedAnimStyle.config.animationType, '3D Animation');
  assert.equal(switchedAnimStyle.config.animationStyle, 'Realistic 3D');
  assert.equal(switchedAnimStyle.config.artStyle, 'Auto');
  assert.deepEqual(switchedAnimStyle.resetFields, ['artStyle']);

  // Direct attempt to patch an incompatible Art Style under 2D Animation is rejected/blocked
  const twoDBase = applyVisualStylePatchWithCompatibility(createDefaultVisualStyleConfig(), {
    animationType: '2D Animation',
  }).config;
  const blockedArt = applyVisualStylePatchWithCompatibility(twoDBase, {
    artStyle: 'Photorealistic Sci-Fi Film',
  });
  assert.equal(blockedArt.config.artStyle, 'Auto');
});

test('visualRefinementEnabled ON/OFF toggle preserves saved refinement picks while disabling overrides when OFF', () => {
  const defaults = createDefaultVisualStyleConfig();
  assert.equal(defaults.visualRefinementEnabled, true);
  assert.equal(defaults.continuitySettings.enabled, true);

  const customized = applyVisualStylePatchWithCompatibility(defaults, {
    visualRefinement: {
      ...defaults.visualRefinement,
      lighting: 'Cinematic Lighting',
      colorPalette: 'Warm',
    },
  }).config;

  const effOn = resolveEffectiveVisualStyle(customized);
  assert.ok(effOn.lightingPrompt && effOn.lightingPrompt.length > 0);
  assert.ok(effOn.colorPalettePrompt && effOn.colorPalettePrompt.length > 0);
  assert.ok(buildCompactFrameStyleClause(customized).includes(effOn.lightingPrompt));

  const turnedOff = applyVisualStylePatchWithCompatibility(customized, {
    visualRefinementEnabled: false,
  }).config;
  assert.equal(turnedOff.visualRefinementEnabled, false);
  // Underlying choices remain preserved so toggling back ON restores them
  assert.equal(turnedOff.visualRefinement.lighting, 'Cinematic Lighting');
  assert.equal(turnedOff.visualRefinement.colorPalette, 'Warm');

  const effOff = resolveEffectiveVisualStyle(turnedOff);
  assert.equal(effOff.lightingPrompt, null);
  assert.equal(effOff.colorPalettePrompt, null);
  assert.equal(buildCompactFrameStyleClause(turnedOff).includes(effOn.lightingPrompt), false);

  const turnedBackOn = applyVisualStylePatchWithCompatibility(turnedOff, {
    visualRefinementEnabled: true,
  }).config;
  const effRestored = resolveEffectiveVisualStyle(turnedBackOn);
  assert.ok(effRestored.lightingPrompt && effRestored.lightingPrompt.length > 0);
  assert.ok(effRestored.colorPalettePrompt && effRestored.colorPalettePrompt.length > 0);

  // Continuity AI ON/OFF toggle preserves its 7 granular flags
  const continuityOff = applyVisualStylePatchWithCompatibility(turnedBackOn, {
    continuitySettings: {
      ...turnedBackOn.continuitySettings,
      enabled: false,
    },
  }).config;
  assert.equal(continuityOff.continuitySettings.enabled, false);
  assert.equal(continuityOff.continuitySettings.actionDecomposition, true);
  assert.equal(continuityOff.continuitySettings.autoRepairMissingSteps, true);

  const continuityOn = applyVisualStylePatchWithCompatibility(continuityOff, {
    continuitySettings: {
      ...continuityOff.continuitySettings,
      enabled: true,
    },
  }).config;
  assert.equal(continuityOn.continuitySettings.enabled, true);
});




test('First Frame enforces a complete opening scene state with identity, pose, expression, environment, props, camera, lighting, and visual style', () => {
  const project = createEmptyProject('OPENING_STATE_STANDARD', 'Opening State Standard');
  const shot = {
    shot_id: 'SHOT_001',
    scene_id: 'SCENE_001',
    shot_number: 1,
    shot_duration: '5 seconds',
    shot_type: 'Medium Shot',
    camera_angle: 'Eye-level',
    camera_movement: 'Static',
    lens: '35mm',
    composition: 'Character on the right, closed door on the left',
    character_position: 'Standing one step before the closed door, right hand lowered before reaching',
    character_action: 'Reaches toward the door handle',
    facial_expression: 'Wary expression, eyes fixed on the handle',
    environment: 'Interior hallway with a closed wooden door',
    lighting: 'Warm light from frame left',
    color_palette: 'Muted amber and brown',
    first_frame_prompt: 'A character stands before a closed wooden door, before reaching for the handle.',
    last_frame_prompt: 'The character stands beyond the now-open wooden door.',
    motion_prompt: 'The character reaches for the handle and opens the door.',
    dialogue: '',
    voice_direction: '',
    sound_effects: 'Soft footsteps',
    ambient_sound: 'Quiet indoor ambience',
    background_music: 'Subtle suspense score',
    negative_prompt: 'No extra people',
    continuity_notes: 'Keep door and character continuity',
    updated_at: '2026-12-02T00:00:00Z',
  } as import('./types').ShotRecord;
  const styled = applyVisualStyleToShotRecord(shot, project);
  for (const section of [
    'COMPLETE OPENING SCENE STATE:',
    'OPENING STATE — CHARACTER IDENTITY:',
    'OPENING STATE — INITIAL POSE & POSITION:',
    'OPENING STATE — FACIAL EXPRESSION & GAZE:',
    'OPENING STATE — ENVIRONMENT & BACKGROUND:',
    'OPENING STATE — PROPS & OBJECT STATES:',
    'OPENING STATE — CAMERA & COMPOSITION:',
    'OPENING STATE — LIGHTING & COLOR:',
    'OPENING STATE — VISUAL STYLE:',
    'OPENING STATE — EXACT MOMENT:',
    'FRAME TIMING: this image is the exact first instant',
  ]) assert.ok(styled.first_frame_prompt.includes(section), `Missing opening state section: ${section}`);
  assert.ok(styled.first_frame_prompt.includes('closed door'));
  assert.ok(styled.first_frame_prompt.includes('35mm'));
});
