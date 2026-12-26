import assert from 'node:assert/strict';
import test from 'node:test';
import { computeBlueprintContentHash } from '../../core/blueprintHash';
import type { BlueprintCanonHashPayload } from '../../core/blueprintHash';
import type { BlueprintVersionRecord, StoryBlueprintRecord } from '../../core/types';
import { getV2BlueprintGate } from './V2BlueprintReadOnlyPanel';

function makeApprovedBlueprint(): StoryBlueprintRecord {
  const payload = {
    main_story_info: {
      title: 'မိုးနှောင်းည',
      genre: ['Mystery'],
      theme: ['Truth'],
      premise: 'A verified canon premise.',
      tone: 'Noir',
      writing_style: 'Literary Burmese',
      point_of_view: 'Third-person limited',
      language: 'myanmar',
      target_audience: 'Adult',
    },
    story_structure: { opening_hook: 'Opening', climax: 'Climax', resolution: 'Resolution' },
    character_architecture: [],
    world_building: { setting_and_era: '1998 Yangon', locations: [], rules_and_constraints: [], atmosphere_and_culture: '', important_objects: [] },
    plot_architecture: { central_conflict: 'Truth vs erasure', main_plot: 'Restore the reel', subplots: [], major_twists: [], foreshadowing_seeds: [], mystery_payoffs: [] },
    ending_architecture: { ending_type: 'Resolution', planned_ending: 'The reel plays', climax_payoff: 'Truth is shown', final_character_states: [], final_emotional_resonance: 'Hope' },
    chapter_outlines: [],
  } as unknown as BlueprintCanonHashPayload;
  const hash = computeBlueprintContentHash(payload);
  const version = {
    version_id: 'BVER_001',
    version_number: 1,
    content_hash: hash,
    created_at: '2026-12-01T00:00:00.000Z',
    action: 'approved',
    reason: 'Initial approval',
    status: 'approved',
    ...structuredClone(payload),
  } as unknown as BlueprintVersionRecord;

  return {
    blueprint_schema_version: 1,
    blueprint_id: 'BP_001',
    current_version_number: 1,
    approved_version_number: 1,
    approved_version_id: version.version_id,
    approved_content_hash: hash,
    migration_review_required: false,
    status: 'approved',
    approved_at: '2026-12-01T00:00:00.000Z',
    rejection_reason: null,
    updated_at: '2026-12-01T00:00:00.000Z',
    source_tag: 'USER INPUT',
    affected_approved_chapter_ids: [],
    ...structuredClone(payload),
    versions: [version],
  } as StoryBlueprintRecord;
}

test('V2 canon gate blocks missing, unapproved, legacy, and corrupted Blueprint states; only verified approved version passes', () => {
  assert.equal(getV2BlueprintGate(null).status, 'missing');
  assert.equal(getV2BlueprintGate(undefined).approvedCanon, null);

  const notApproved = makeApprovedBlueprint();
  notApproved.status = 'draft';
  notApproved.approved_version_id = null;
  notApproved.approved_version_number = null;
  notApproved.approved_content_hash = null;
  notApproved.versions = [];
  assert.equal(getV2BlueprintGate(notApproved).status, 'not_approved');

  const corrupted = makeApprovedBlueprint();
  corrupted.approved_content_hash = 'bph_invalid';
  assert.equal(getV2BlueprintGate(corrupted).status, 'review_required');
  assert.equal(getV2BlueprintGate(corrupted).approvedCanon, null);

  const legacy = makeApprovedBlueprint();
  delete legacy.blueprint_schema_version;
  assert.equal(getV2BlueprintGate(legacy).status, 'review_required');
  assert.equal(getV2BlueprintGate(legacy).approvedCanon, null);

  const verified = getV2BlueprintGate(makeApprovedBlueprint());
  assert.equal(verified.status, 'verified');
  assert.equal(verified.approvedCanon?.version_id, 'BVER_001');
  assert.equal(verified.approvedCanon?.main_story_info.premise, 'A verified canon premise.');
});
