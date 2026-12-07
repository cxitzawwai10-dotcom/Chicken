import assert from 'node:assert/strict';
import test from 'node:test';
import { createEmptyProject, normalizeProject } from './studioEngine';

test('new workflow projects start as production local workspaces', () => {
  const project = createEmptyProject('LOCAL_001', 'Local Workspace');
  assert.equal('demo_mode' in project, false);
  assert.equal(project.project_mode, 'production');
  assert.equal(project.story_concept.source_tag, 'USER INPUT');
});

test('legacy persisted project settings remain production-only', () => {
  const project = normalizeProject({
    ...createEmptyProject('LOCAL_002', 'Restored Workspace'),
    project_mode: 'production',
    demo_mode: true,
  });
  assert.equal(project.project_mode, 'production');
  assert.equal('demo_mode' in project, false);
});
