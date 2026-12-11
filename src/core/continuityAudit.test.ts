import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyProject } from './studioEngine';
import { createEmptyCinematicIntelligence } from './cinematicIntelligence';
import { runLocalContinuityAudit } from './continuityAudit';

test('continuity audit runs locally without network access or backend calls', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (() => {
    throw new Error('Network access is forbidden in this test');
  }) as typeof fetch;

  try {
    const project = createEmptyProject('OFFLINE_AUDIT_TEST', 'Offline audit');
    const result = runLocalContinuityAudit(project, project.shots);

    assert.equal(Array.isArray(result.data.continuity_findings), true);
    assert.equal(result.unresolved, 0);
    assert.equal(result.data.unresolved_ambiguities_count, 0);
    assert.ok(result.data.last_validated_at);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('local audit does not mutate the source project or its existing intelligence', () => {
  const project = createEmptyProject('OFFLINE_AUDIT_EXISTING', 'Existing intelligence');
  project.cinematic_intelligence = createEmptyCinematicIntelligence();
  const before = JSON.stringify(project);
  const result = runLocalContinuityAudit(project);

  assert.equal(JSON.stringify(project), before);
  assert.ok(result.data.updated_at);
  assert.ok(Array.isArray(result.data.continuity_findings));
});
