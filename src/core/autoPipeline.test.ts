import assert from 'node:assert/strict';
import test from 'node:test';
import { AiClientError } from './ai/errors';
import { runNovelCreationPipeline } from './autoPipeline';
import { createEmptyProject } from './studioEngine';

test('Process 01 fails closed when no real API generator is configured', async () => {
  const project = createEmptyProject('NO_MOCK_FALLBACK', 'No Mock Fallback');
  const result = runNovelCreationPipeline(project);

  await assert.rejects(
    result,
    (error: unknown) =>
      error instanceof AiClientError && error.code === 'MISSING_API_KEY'
  );

  assert.equal(project.novel_ideas.length, 0);
  assert.equal(project.chapters.length, 0);
  assert.equal(project.story_blueprint, null);
});
