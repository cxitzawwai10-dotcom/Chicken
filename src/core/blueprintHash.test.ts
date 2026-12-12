import test from 'node:test';
import assert from 'node:assert/strict';
import {
  type BlueprintCanonHashPayload,
  computeBlueprintContentHash,
  computeLegacyBlueprintContentHash,
  resolveApprovedBlueprintVersion,
  validateBlueprintPointerIntegrity,
} from './blueprintHash';
import type { BlueprintVersionRecord, StoryBlueprintRecord } from './types';

function makeBasePayload(): BlueprintCanonHashPayload {
  return {
    main_story_info: {
      title: 'မိုးနှောင်းည',
      genre: ['Mystery', 'Noir'],
      theme: ['Memory', 'Truth'],
      premise: 'A film archivist finds a missing 1972 reel in 1998 Yangon.',
      tone: 'Noir Atmospheric',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third-person limited',
      language: 'myanmar',
      target_audience: 'Adult Literary',
    },
    story_structure: {
      opening_hook: 'Rainy night in Pansodan bookstore',
      inciting_incident: 'Finding Reel R-72',
      first_turning_point: 'Seeing the harbor fire frame',
      rising_action: 'Tracking May Thu Zar',
      midpoint_shift: 'Discovering the director grandfather note',
      complications_escalation: 'Shadowy pursuer appears',
      dark_night_all_is_lost: 'Projector confiscated',
      climax: 'Screening at Waziya cinema',
      falling_action: 'Truth becomes public',
      resolution: 'Archives preserved',
      ending_impact: 'Bittersweet memory',
    },
    character_architecture: [
      {
        character_id: 'CHAR_001',
        name: 'Ko Thet Naing',
        role: 'Protagonist',
        age: '34',
        appearance: 'Glasses, silver hair streaks',
        clothing: 'Dark brown raincoat',
        personality: 'Quiet and determined',
        motivation_goal: 'Preserve the 1972 reel',
        internal_conflict: 'Fear of losing history',
        character_arc: 'From passive archivist to brave witness',
        relationships: [],
        visual_identity_notes: 'Brown raincoat, black glasses',
      },
    ],
    world_building: {
      setting_and_era: '1998 Yangon',
      locations: [
        {
          location_id: 'LOC_001',
          name: 'Pansodan Bookstore',
          atmosphere: 'Dusty paper and rain',
          visual_details: 'Tall wooden shelves, warm tungsten bulb',
          story_significance: 'Discovery site',
        },
      ],
      rules_and_constraints: [],
      atmosphere_and_culture: 'Late monsoon film culture',
      important_objects: [],
    },
    plot_architecture: {
      central_conflict: 'Truth vs erasure',
      main_plot: 'Restore and screen R-72',
      subplots: [],
      major_twists: ['Grandfather filmed the 1972 event'],
      foreshadowing_seeds: ['Burn marks on reel edge'],
      mystery_payoffs: ['Harbor ledger match'],
    },
    ending_architecture: {
      ending_type: 'Bittersweet Resolution',
      planned_ending: 'The reel plays before the city',
      climax_payoff: 'Public screening succeeds',
      final_character_states: [],
      final_emotional_resonance: 'Quiet hope',
    },
    chapter_outlines: [
      {
        chapter_id: 'CH_001',
        chapter_number: 1,
        title: 'The Tin Can in the Rain',
        objective: 'Find Reel R-72',
        key_turning_point: 'Light table discovery',
        estimated_parts_count: 1,
        planned_parts: [],
        status: 'not_started' as const,
        approval_status: 'not_required' as const,
        blueprint_version: 1,
      },
    ],
  };
}

function makeApprovedBlueprint(): StoryBlueprintRecord {
  const payload = makeBasePayload();
  const hash = computeBlueprintContentHash(payload);
  const version: BlueprintVersionRecord = {
    version_id: 'BVER_001',
    version_number: 1,
    created_at: '2026-11-29T00:00:00.000Z',
    action: 'approved',
    reason: 'Initial approval',
    status: 'approved',
    content_hash: hash,
    ...structuredClone(payload),
  };
  return {
    blueprint_id: 'BP_001',
    status: 'approved',
    current_version_number: 1,
    approved_version_number: 1,
    approved_version_id: 'BVER_001',
    approved_content_hash: hash,
    approved_at: '2026-11-29T00:00:00.000Z',
    rejection_reason: null,
    updated_at: '2026-11-29T00:00:00.000Z',
    source_tag: 'AI GENERATED',
    affected_approved_chapter_ids: [],
    ...structuredClone(payload),
    versions: [version],
  };
}

test('computeBlueprintContentHash is deterministic, key-order-independent, and ignores runtime chapter execution status', () => {
  const p1 = makeBasePayload();
  const p2 = makeBasePayload();

  // Reorder keys in main_story_info and mutate runtime chapter status / approval_status / blueprint_version
  p2.main_story_info = {
    target_audience: p1.main_story_info.target_audience,
    language: p1.main_story_info.language,
    point_of_view: p1.main_story_info.point_of_view,
    writing_style: p1.main_story_info.writing_style,
    tone: p1.main_story_info.tone,
    premise: p1.main_story_info.premise,
    theme: [...p1.main_story_info.theme],
    genre: [...p1.main_story_info.genre],
    title: p1.main_story_info.title,
  };
  p2.chapter_outlines[0].status = 'completed';
  p2.chapter_outlines[0].approval_status = 'approved';
  p2.chapter_outlines[0].blueprint_version = 99;

  const h1 = computeBlueprintContentHash(p1);
  const h2 = computeBlueprintContentHash(p2);
  assert.ok(h1.startsWith('bph_'));
  assert.equal(h1.length, 68, 'new hashes must contain the full 64-character SHA-256 digest');
  assert.equal(h1, h2);

  // Changing a semantic field MUST produce a different hash
  const p3 = makeBasePayload();
  p3.main_story_info.premise = 'Different premise entirely';
  assert.notEqual(computeBlueprintContentHash(p3), h1);
});

test('legacy 24-character persisted hashes remain verifiable without rewriting records', () => {
  const legacyBlueprint = makeApprovedBlueprint();
  const legacyHash = computeLegacyBlueprintContentHash(legacyBlueprint.versions[0]);
  legacyBlueprint.versions[0].content_hash = legacyHash;
  legacyBlueprint.approved_content_hash = legacyHash;

  const result = validateBlueprintPointerIntegrity(legacyBlueprint);
  assert.equal(result.ok, true);
  assert.equal(resolveApprovedBlueprintVersion(legacyBlueprint)?.content_hash, legacyHash);
  assert.equal(legacyBlueprint.versions[0].content_hash, legacyHash, 'verification must not migrate persisted data in place');
});

test('validateBlueprintPointerIntegrity enforces all 5 pointer invariants and fails closed', () => {
  const validBp = makeApprovedBlueprint();
  const okCheck = validateBlueprintPointerIntegrity(validBp);
  assert.equal(okCheck.ok, true);
  assert.equal(okCheck.hasApprovedCanon, true);
  assert.equal(okCheck.corrupted, false);
  assert.equal(resolveApprovedBlueprintVersion(validBp)?.version_id, 'BVER_001');

  // Unapproved valid draft (no canon yet)
  const draftBp = makeApprovedBlueprint();
  draftBp.status = 'under_review';
  draftBp.approved_version_id = null;
  draftBp.approved_version_number = null;
  draftBp.approved_content_hash = null;
  const draftCheck = validateBlueprintPointerIntegrity(draftBp);
  assert.equal(draftCheck.ok, true);
  assert.equal(draftCheck.hasApprovedCanon, false);
  assert.equal(draftCheck.corrupted, false);
  assert.equal(resolveApprovedBlueprintVersion(draftBp), null);

  // Invariant 1: Missing version ID target
  const missingTarget = makeApprovedBlueprint();
  missingTarget.approved_version_id = 'BVER_999';
  assert.equal(validateBlueprintPointerIntegrity(missingTarget).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(missingTarget), null);

  // Invariant 2: version_number mismatch
  const numMismatch = makeApprovedBlueprint();
  numMismatch.approved_version_number = 2;
  assert.equal(validateBlueprintPointerIntegrity(numMismatch).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(numMismatch), null);

  // Invariant 3: Tampered version payload failing content_hash check
  const tamperedPayload = makeApprovedBlueprint();
  tamperedPayload.versions[0].main_story_info.premise = 'Silently mutated premise';
  assert.equal(validateBlueprintPointerIntegrity(tamperedPayload).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(tamperedPayload), null);

  // Invariant 3b: Pointer hash mismatch
  const hashMismatch = makeApprovedBlueprint();
  hashMismatch.approved_content_hash = 'bph_000000000000000000000000';
  assert.equal(validateBlueprintPointerIntegrity(hashMismatch).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(hashMismatch), null);

  // Invariant 4: Target version status is not 'approved'
  const wrongVersionStatus = makeApprovedBlueprint();
  wrongVersionStatus.versions[0].status = 'rejected';
  assert.equal(validateBlueprintPointerIntegrity(wrongVersionStatus).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(wrongVersionStatus), null);

  // Invariant 5: approved_version_id is null while status === 'approved'
  const nullPointerApproved = makeApprovedBlueprint();
  nullPointerApproved.approved_version_id = null;
  assert.equal(validateBlueprintPointerIntegrity(nullPointerApproved).corrupted, true);
  assert.equal(resolveApprovedBlueprintVersion(nullPointerApproved), null);
});
