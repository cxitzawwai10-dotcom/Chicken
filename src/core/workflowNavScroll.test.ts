import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeCenteredTabScrollLeft,
  computeScrollEdgeState,
  computeStepScrollLeft,
} from './workflowNavScroll';

test('computeScrollEdgeState returns false on both sides when content fits without overflow', () => {
  assert.deepEqual(
    computeScrollEdgeState({ scrollLeft: 0, scrollWidth: 390, clientWidth: 390 }),
    { canScrollLeft: false, canScrollRight: false }
  );
  assert.deepEqual(
    computeScrollEdgeState({ scrollLeft: 0, scrollWidth: 392, clientWidth: 390 }),
    { canScrollLeft: false, canScrollRight: false }
  );
});

test('computeScrollEdgeState tracks start, middle, and end positions for 7-tab overflow', () => {
  // 7 tabs * 80px + gaps ~= 584px inside 390px mobile viewport
  assert.deepEqual(
    computeScrollEdgeState({ scrollLeft: 0, scrollWidth: 584, clientWidth: 390 }),
    { canScrollLeft: false, canScrollRight: true }
  );
  assert.deepEqual(
    computeScrollEdgeState({ scrollLeft: 95, scrollWidth: 584, clientWidth: 390 }),
    { canScrollLeft: true, canScrollRight: true }
  );
  assert.deepEqual(
    computeScrollEdgeState({ scrollLeft: 192, scrollWidth: 584, clientWidth: 390 }),
    { canScrollLeft: true, canScrollRight: false }
  );
});

test('computeCenteredTabScrollLeft centers active tabs and clamps cleanly within bounds', () => {
  // First tab stays anchored at 0
  assert.equal(
    computeCenteredTabScrollLeft({
      tabOffsetLeft: 8,
      tabOffsetWidth: 80,
      containerClientWidth: 390,
      containerScrollWidth: 584,
    }),
    0
  );

  // Middle tab (index 4, 03 စစ်ဆေး) centers nicely
  assert.equal(
    computeCenteredTabScrollLeft({
      tabOffsetLeft: 344,
      tabOffsetWidth: 80,
      containerClientWidth: 390,
      containerScrollWidth: 584,
    }),
    189
  );

  // Last tab (05 ရလဒ်) clamps to maxScroll = 194
  assert.equal(
    computeCenteredTabScrollLeft({
      tabOffsetLeft: 496,
      tabOffsetWidth: 80,
      containerClientWidth: 390,
      containerScrollWidth: 584,
    }),
    194
  );
});

test('computeStepScrollLeft steps horizontally without overshooting start or end', () => {
  const rightFromStart = computeStepScrollLeft({
    direction: 'right',
    currentScrollLeft: 0,
    containerClientWidth: 390,
    containerScrollWidth: 584,
  });
  assert.equal(rightFromStart, 194);

  const leftFromEnd = computeStepScrollLeft({
    direction: 'left',
    currentScrollLeft: 194,
    containerClientWidth: 390,
    containerScrollWidth: 584,
  });
  assert.equal(leftFromEnd, 0);
});
