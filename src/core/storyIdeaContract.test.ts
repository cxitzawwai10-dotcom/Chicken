import test from 'node:test';
import assert from 'node:assert/strict';
import { requireSingleStoryIdea } from './storyIdeaContract';

test('Generate Idea keeps only the first idea when a provider returns multiple ideas', () => {
  const first = { title: 'First idea' };
  const second = { title: 'Second idea' };
  assert.equal(requireSingleStoryIdea([first, second]), first);
});

test('Generate Idea rejects an empty provider response instead of silently creating zero ideas', () => {
  assert.throws(
    () => requireSingleStoryIdea([]),
    /AI did not return a story idea/
  );
  assert.throws(
    () => requireSingleStoryIdea(undefined),
    /AI did not return a story idea/
  );
});
