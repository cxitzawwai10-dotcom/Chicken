import test from 'node:test';
import assert from 'node:assert/strict';
import {
  mergeStoryIdeaHistory,
  requireQualityCheckedStoryIdea,
  requireSingleStoryIdea,
  STORY_IDEA_QUALITY_RULES,
} from './storyIdeaContract';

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

test('Generate Idea quality contract includes originality, logic, character, conflict, visual, and continuity checks', () => {
  for (const term of ['original', 'cause-and-effect', 'protagonist', 'central conflict', 'filmable visual', 'continuity']) {
    assert.match(STORY_IDEA_QUALITY_RULES, new RegExp(term, 'i'));
  }
});

test('Generate Idea rejects missing quality fields', () => {
  assert.throws(
    () => requireQualityCheckedStoryIdea([{ title: 'Incomplete', genre: 'Drama' }]),
    /incomplete story idea.*core_premise/
  );
});

test('Generate Idea accepts a complete quality-contract payload', () => {
  const idea = {
    title: 'The Copper Beacon',
    genre: 'Mystery',
    core_premise: 'A harbor inspector discovers a signal that predicts disappearances.',
    setting_and_era: 'A coastal city during a prolonged monsoon season.',
    main_theme: 'Truth and responsibility.',
    main_character_concept: 'An inspector driven to find her missing brother.',
    central_conflict: 'She must expose the signal source before the next storm.',
    planned_ending: 'She reveals the source and accepts the cost of the truth.',
    unique_hook: 'Every signal appears one day before a person vanishes.',
    short_synopsis: 'Beginning: a signal appears. Development: the inspector follows its pattern. Climax: she discovers its human source. Ending: she exposes it.',
    cinematic_appeal: 'Rain-soaked harbor lights, signal flares, and tense night searches.',
  };
  assert.equal(requireQualityCheckedStoryIdea([idea]), idea);
});

test('Idea refresh history keeps the newest idea first and preserves all previous ideas once', () => {
  const oldIdea = { idea_id: 'IDEA_OLD', title: 'Old idea' };
  const favorite = { idea_id: 'IDEA_FAV', title: 'Favorite idea' };
  const newest = { idea_id: 'IDEA_NEW', title: 'New idea' };
  assert.deepEqual(
    mergeStoryIdeaHistory([newest], [oldIdea, favorite, oldIdea]),
    [newest, oldIdea, favorite]
  );
});
