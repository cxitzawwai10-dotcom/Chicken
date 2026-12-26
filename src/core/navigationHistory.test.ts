import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBackNavigationDecision,
  buildUrlForSection,
  canNavigateBack,
  createNavigationHistoryState,
  getCurrentSection,
  getPreviousSection,
  getSectionTitle,
  isSecondarySection,
  parseSectionFromLocationSearch,
  popNavigationEntry,
  pushNavigationEntry,
} from './navigationHistory';

test('navigationHistory initializes root and secondary sections with safe previous lookup', () => {
  const root = createNavigationHistoryState('dashboard');
  assert.equal(getCurrentSection(root), 'dashboard');
  assert.equal(getPreviousSection(root), 'dashboard');
  assert.equal(canNavigateBack(root), false);
  assert.equal(isSecondarySection('dashboard'), false);

  const v2Preview = createNavigationHistoryState('v2_preview');
  assert.equal(getCurrentSection(v2Preview), 'v2_preview');
  assert.equal(getPreviousSection(v2Preview), 'dashboard');
  assert.equal(canNavigateBack(v2Preview), true);
  assert.equal(isSecondarySection('v2_preview'), true);

  const v2Studio = createNavigationHistoryState('v2_studio');
  assert.equal(getCurrentSection(v2Studio), 'v2_studio');
  assert.equal(getPreviousSection(v2Studio), 'dashboard');
  assert.equal(canNavigateBack(v2Studio), true);
  assert.equal(isSecondarySection('v2_studio'), true);

  const secondary = createNavigationHistoryState('shots');
  assert.equal(getCurrentSection(secondary), 'shots');
  assert.equal(getPreviousSection(secondary), 'dashboard');
  assert.equal(canNavigateBack(secondary), true);
  assert.equal(isSecondarySection('shots'), true);
});

test('pushNavigationEntry avoids duplicate entries, collapses A -> B -> A loops, and pops cleanly', () => {
  let state = createNavigationHistoryState('dashboard');
  state = pushNavigationEntry(state, 'novel_dashboard');
  state = pushNavigationEntry(state, 'novel_dashboard'); // adjacent duplicate skipped
  assert.deepEqual(state.stack, ['dashboard', 'novel_dashboard']);

  state = pushNavigationEntry(state, 'novel');
  assert.deepEqual(state.stack, ['dashboard', 'novel_dashboard', 'novel']);
  assert.equal(getPreviousSection(state), 'novel_dashboard');

  // Navigating back to parent collapses loop instead of building ['dashboard', 'novel_dashboard', 'novel', 'novel_dashboard']
  state = pushNavigationEntry(state, 'novel_dashboard');
  assert.deepEqual(state.stack, ['dashboard', 'novel_dashboard']);

  // Pop back to dashboard safely
  const popped = popNavigationEntry(state);
  assert.equal(popped.nextSection, 'dashboard');
  assert.deepEqual(popped.nextState.stack, ['dashboard']);

  // Popping at root falls back safely to dashboard
  const atRoot = popNavigationEntry(popped.nextState);
  assert.equal(atRoot.nextSection, 'dashboard');
  assert.deepEqual(atRoot.nextState.stack, ['dashboard']);
});

test('URL section parsing and serialization handles valid, hash, and unknown values safely', () => {
  assert.equal(parseSectionFromLocationSearch('?section=cinematic_dashboard'), 'cinematic_dashboard');
  assert.equal(parseSectionFromLocationSearch('', '#/novel'), 'novel');
  assert.equal(parseSectionFromLocationSearch('?section=api_manager'), 'api_manager');
  assert.equal(parseSectionFromLocationSearch('?section=v2_preview'), 'v2_preview');
  assert.equal(parseSectionFromLocationSearch('', '#/v2_preview'), 'v2_preview');
  assert.equal(parseSectionFromLocationSearch('?section=v2_studio'), 'v2_studio');
  assert.equal(parseSectionFromLocationSearch('', '#/v2_studio'), 'v2_studio');
  assert.equal(parseSectionFromLocationSearch('?section=nonexistent_view'), 'dashboard');
  assert.equal(buildUrlForSection('http://localhost:3000/?foo=1', 'shots'), '/?foo=1&section=shots');
  assert.equal(buildUrlForSection('http://localhost:3000/', 'api_manager'), '/?section=api_manager');
  assert.equal(buildUrlForSection('http://localhost:3000/', 'v2_preview'), '/?section=v2_preview');
  assert.equal(buildUrlForSection('http://localhost:3000/', 'v2_studio'), '/?section=v2_studio');
  assert.equal(
    buildUrlForSection('http://localhost:3000/?foo=1&section=shots', 'dashboard'),
    '/?foo=1'
  );
  assert.equal(getSectionTitle('novel'), 'Full Novel Review');
  assert.equal(getSectionTitle('api_manager'), 'API Manager');
  assert.equal(getSectionTitle('v2_preview'), 'Story Pipeline V2 Preview');
  assert.equal(getSectionTitle('v2_studio'), 'V2 Studio Entry');
});

test('buildBackNavigationDecision only prompts on genuinely dirty form edits and never blocks clean navigation', () => {
  let state = createNavigationHistoryState('dashboard');
  state = pushNavigationEntry(state, 'novel_dashboard');
  state = pushNavigationEntry(state, 'new_story');

  // Clean section navigates immediately without prompting
  const cleanBack = buildBackNavigationDecision({
    historyState: state,
    dirtySections: [],
    source: 'system_back',
  });
  assert.equal(cleanBack.outcome, 'navigate');
  assert.equal(cleanBack.nextSection, 'novel_dashboard');
  assert.equal(cleanBack.promptContext, null);

  // Dirty edits ONLY on another inactive section do NOT block current section back
  const otherSectionDirty = buildBackNavigationDecision({
    historyState: state,
    dirtySections: ['shots'],
    source: 'in_app_back',
  });
  assert.equal(otherSectionDirty.outcome, 'navigate');
  assert.equal(otherSectionDirty.nextSection, 'novel_dashboard');

  // Dirty edits on current section trigger unsaved confirmation modal context
  const dirtyBack = buildBackNavigationDecision({
    historyState: state,
    dirtySections: ['new_story'],
    source: 'browser_popstate',
  });
  assert.equal(dirtyBack.outcome, 'confirm_unsaved');
  assert.equal(dirtyBack.nextSection, 'novel_dashboard');
  assert.equal(dirtyBack.promptContext?.source, 'browser_popstate');
  assert.deepEqual(dirtyBack.promptContext?.dirtySections, ['new_story']);

  // Root dashboard back returns noop
  const rootBack = buildBackNavigationDecision({
    historyState: createNavigationHistoryState('dashboard'),
    dirtySections: ['dashboard'],
    source: 'system_back',
  });
  assert.equal(rootBack.outcome, 'noop');
  assert.equal(rootBack.nextSection, 'dashboard');
});
