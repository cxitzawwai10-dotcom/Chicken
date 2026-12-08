import assert from 'node:assert/strict';
import test from 'node:test';
import { canApproveShot, createBlankScene, createBlankShot, createEmptyProject, normalizeProject } from './studioEngine';

test('new workflow projects start as production local workspaces', () => {
  const project = createEmptyProject('LOCAL_001', 'Local Workspace');
  assert.equal('demo_mode' in project, false);
  assert.equal(project.project_mode, 'production');
  assert.equal(project.story_concept.source_tag, 'USER INPUT');
});

test('legacy persisted project settings remain production-only', () => {
  const legacyProject = {
    ...createEmptyProject('LOCAL_002', 'Restored Workspace'),
    project_mode: 'production' as const,
    demo_mode: true,
  } as Parameters<typeof normalizeProject>[0];
  const project = normalizeProject(legacyProject);
  assert.equal(project.project_mode, 'production');
  assert.equal('demo_mode' in project, false);
});

test('shot approval fails closed for stale canon, stale parent scenes, and unresolved critical continuity findings', () => {
  const project = createEmptyProject('SHOT_GATE_001', 'Shot Gate');
  const scene = createBlankScene(project, 'CH_001');
  scene.scene_id = 'SCENE_GATE_001';
  const shot = createBlankShot(project, scene.scene_id);
  shot.shot_id = 'SHOT_GATE_001';
  project.scenes = [scene];
  project.shots = [shot];

  assert.equal(canApproveShot(project, shot.shot_id).allowed, true);

  project.shots[0].stale_against_blueprint = true;
  project.shots[0].stale_reason = 'Approved canon changed.';
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /Approved canon changed/);

  project.shots[0].stale_against_blueprint = false;
  project.shots[0].stale_reason = null;
  project.scenes[0].stale_against_blueprint = true;
  project.scenes[0].stale_reason = 'Parent scene requires revalidation.';
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /Parent scene requires revalidation/);

  project.scenes[0].stale_against_blueprint = false;
  project.scenes[0].stale_reason = null;
  project.cinematic_intelligence = {
    schema_version: '1.0',
    generated_at: '2026-12-09T00:00:00.000Z',
    updated_at: '2026-12-09T00:00:00.000Z',
    environments: [],
    initial_character_states: [],
    props: [],
    prop_changes: [],
    action_sequences: [],
    action_beats: [],
    frame_states: [],
    continuity_findings: [{
      finding_id: 'FIND_GATE_001',
      rule_code: 'CHARACTER_TELEPORTATION',
      severity: 'CRITICAL',
      category: 'Position',
      message: 'Unjustified character position jump.',
      affected_scene_id: scene.scene_id,
      affected_shot_id: shot.shot_id,
      affected_character_id: null,
      affected_prop_id: null,
      requires_user_review: true,
      resolved: false,
      suggested_fix: 'Restore the previous end-frame position.',
    }],
    unresolved_ambiguities_count: 1,
    last_validated_at: '2026-12-09T00:00:00.000Z',
  };
  assert.equal(canApproveShot(project, shot.shot_id).allowed, false);
  assert.match(canApproveShot(project, shot.shot_id).reason || '', /unresolved critical continuity issue/);

  project.cinematic_intelligence.continuity_findings[0].resolved = true;
  assert.equal(canApproveShot(project, shot.shot_id).allowed, true);
});
