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
  const legacyProject = {
    ...createEmptyProject('LOCAL_002', 'Restored Workspace'),
    project_mode: 'production' as const,
    demo_mode: true,
  } as Parameters<typeof normalizeProject>[0];
  const project = normalizeProject(legacyProject);
  assert.equal(project.project_mode, 'production');
  assert.equal('demo_mode' in project, false);
});
