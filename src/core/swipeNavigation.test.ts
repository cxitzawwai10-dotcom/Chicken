import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeSwipeRubberBandOffset,
  evaluateSwipeGesture,
  resolveNavigationSlideDirection,
  resolveSwipeTargetSection,
  SWIPE_WORKFLOW_SEQUENCE,
} from './swipeNavigation';
import {
  installViewportZoomLock,
  isZoomKeyShortcut,
  type ZoomLockTarget,
} from './viewportZoomLock';

test('swipeNavigation resolves sequential workflow pages cleanly and respects boundaries', () => {
  assert.deepEqual(SWIPE_WORKFLOW_SEQUENCE, [
    'new_story',
    'story_outline',
    'story_blueprint',
    'novel_dashboard',
    'novel',
    'cinematic_dashboard',
    'export',
  ]);

  assert.equal(resolveSwipeTargetSection('new_story', 'prev'), null);
  assert.equal(resolveSwipeTargetSection('new_story', 'next'), 'story_outline');
  assert.equal(resolveSwipeTargetSection('story_outline', 'prev'), 'new_story');
  assert.equal(resolveSwipeTargetSection('story_outline', 'next'), 'story_blueprint');
  assert.equal(resolveSwipeTargetSection('story_blueprint', 'next'), 'novel_dashboard');
  assert.equal(resolveSwipeTargetSection('novel_dashboard', 'next'), 'novel');
  assert.equal(resolveSwipeTargetSection('novel', 'next'), 'cinematic_dashboard');
  assert.equal(resolveSwipeTargetSection('cinematic_dashboard', 'next'), 'export');
  assert.equal(resolveSwipeTargetSection('export', 'next'), null);
  assert.equal(resolveSwipeTargetSection('export', 'prev'), 'cinematic_dashboard');

  assert.equal(resolveSwipeTargetSection('settings', 'prev'), 'new_story');
  assert.equal(resolveSwipeTargetSection('api_manager', 'prev'), 'new_story');
  assert.equal(resolveSwipeTargetSection('settings', 'next'), null);

  assert.equal(resolveNavigationSlideDirection('new_story', 'story_outline'), 'forward');
  assert.equal(resolveNavigationSlideDirection('novel', 'story_blueprint'), 'backward');
  assert.equal(resolveNavigationSlideDirection('new_story', 'settings'), 'fade');
});

test('evaluateSwipeGesture enforces horizontal dominance, distance, and flick velocity', () => {
  // Slow swipe meeting distance threshold
  assert.equal(
    evaluateSwipeGesture({ deltaX: -82, deltaY: 12, elapsedMs: 320 }),
    'next'
  );
  assert.equal(
    evaluateSwipeGesture({ deltaX: 82, deltaY: -10, elapsedMs: 320 }),
    'prev'
  );

  // Fast horizontal flick meeting velocity threshold
  assert.equal(
    evaluateSwipeGesture({ deltaX: -40, deltaY: 6, elapsedMs: 65 }),
    'next'
  );

  // Diagonal/vertical scroll gesture must not trigger page switch
  assert.equal(
    evaluateSwipeGesture({ deltaX: -65, deltaY: 70, elapsedMs: 180 }),
    null
  );

  // Tiny accidental jitter must not trigger page switch
  assert.equal(
    evaluateSwipeGesture({ deltaX: -20, deltaY: 2, elapsedMs: 120 }),
    null
  );

  // Rubber-band feedback is damped at boundaries
  assert.equal(computeSwipeRubberBandOffset(-120, true), -50);
  assert.equal(computeSwipeRubberBandOffset(-200, false), -28);
});

test('viewportZoomLock blocks multi-touch pinch, ctrl+wheel, gesturestart, and zoom shortcuts', () => {
  assert.equal(isZoomKeyShortcut({ ctrlKey: true, metaKey: false, key: '+' }), true);
  assert.equal(isZoomKeyShortcut({ ctrlKey: false, metaKey: true, key: '-' }), true);
  assert.equal(isZoomKeyShortcut({ ctrlKey: true, metaKey: false, key: '0' }), true);
  assert.equal(isZoomKeyShortcut({ ctrlKey: false, metaKey: false, key: '+' }), false);

  const listeners = new Map<string, Set<EventListener>>();
  const makeTarget = (): ZoomLockTarget => ({
    addEventListener(type, fn) {
      const set = listeners.get(type) ?? new Set();
      set.add(fn as EventListener);
      listeners.set(type, set);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn as EventListener);
    },
  });

  const doc = makeTarget();
  const win = makeTarget();
  const teardown = installViewportZoomLock(doc, win);

  const emit = (type: string, extra: Record<string, unknown>) => {
    let prevented = false;
    const ev = {
      type,
      preventDefault() {
        prevented = true;
      },
      ...extra,
    } as unknown as Event;
    for (const fn of listeners.get(type) ?? []) {
      fn(ev);
    }
    return prevented;
  };

  // Multi-touch pinch prevented
  assert.equal(emit('touchstart', { touches: [{}, {}] }), true);
  assert.equal(emit('touchmove', { touches: [{}, {}] }), true);
  // Single touch allowed
  assert.equal(emit('touchstart', { touches: [{}] }), false);
  // Safari/WebKit gesture events prevented
  assert.equal(emit('gesturestart', {}), true);
  // Ctrl+wheel prevented, plain scroll allowed
  assert.equal(emit('wheel', { ctrlKey: true, metaKey: false }), true);
  assert.equal(emit('wheel', { ctrlKey: false, metaKey: false }), false);
  // Ctrl+'+' prevented
  assert.equal(emit('keydown', { ctrlKey: true, metaKey: false, key: '+' }), true);

  teardown();
  assert.equal(listeners.get('touchstart')?.size ?? 0, 0);
});

test('APK and Web viewport configuration lock zoom across HTML and Android WebView', () => {
  const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.match(indexHtml, /user-scalable=no/);
  assert.match(indexHtml, /maximum-scale=1\.0/);
  assert.match(indexHtml, /minimum-scale=1\.0/);

  const mainActivity = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'android/app/src/main/java/com/cinematicaistudio/novelengine/MainActivity.kt'
    ),
    'utf8'
  );
  assert.match(mainActivity, /setSupportZoom\(false\)/);
  assert.match(mainActivity, /builtInZoomControls\s*=\s*false/);
  assert.match(mainActivity, /displayZoomControls\s*=\s*false/);
});
