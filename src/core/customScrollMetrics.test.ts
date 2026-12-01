import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCustomScrollMetrics,
  computeScrollTopFromThumbDelta,
  computeScrollTopFromTrackRatio,
} from './customScrollMetrics';

test('computeCustomScrollMetrics reports non-scrollable state when content fits within container', () => {
  const metrics = computeCustomScrollMetrics({
    scrollTop: 0,
    scrollHeight: 156,
    clientHeight: 164,
  });

  assert.equal(metrics.canScroll, false);
  assert.equal(metrics.maxScrollTop, 0);
  assert.equal(metrics.thumbHeightPercent, 100);
  assert.equal(metrics.thumbTopPercent, 0);
  assert.equal(metrics.atTop, true);
  assert.equal(metrics.atBottom, true);
});

test('computeCustomScrollMetrics tracks top, middle, and bottom scroll positions accurately', () => {
  const top = computeCustomScrollMetrics({
    scrollTop: 0,
    scrollHeight: 480,
    clientHeight: 160,
  });
  assert.equal(top.canScroll, true);
  assert.equal(top.maxScrollTop, 320);
  assert.ok(top.thumbHeightPercent >= 18 && top.thumbHeightPercent < 100);
  assert.equal(top.thumbTopPercent, 0);
  assert.equal(top.atTop, true);
  assert.equal(top.atBottom, false);

  const mid = computeCustomScrollMetrics({
    scrollTop: 160,
    scrollHeight: 480,
    clientHeight: 160,
  });
  assert.equal(mid.atTop, false);
  assert.equal(mid.atBottom, false);
  assert.ok(Math.abs(mid.thumbTopPercent - (100 - mid.thumbHeightPercent) / 2) < 0.01);

  const bottom = computeCustomScrollMetrics({
    scrollTop: 320,
    scrollHeight: 480,
    clientHeight: 160,
  });
  assert.equal(bottom.atTop, false);
  assert.equal(bottom.atBottom, true);
  assert.ok(Math.abs(bottom.thumbTopPercent + bottom.thumbHeightPercent - 100) < 0.01);
});

test('computeCustomScrollMetrics enforces minimum grabbable thumb height on very long lists', () => {
  const longList = computeCustomScrollMetrics({
    scrollTop: 0,
    scrollHeight: 4000,
    clientHeight: 160,
  });
  assert.equal(longList.canScroll, true);
  assert.equal(longList.thumbHeightPercent, 18);
});

test('computeScrollTopFromTrackRatio and computeScrollTopFromThumbDelta clamp cleanly to bounds', () => {
  const topClick = computeScrollTopFromTrackRatio({
    pointerRatio: 0,
    thumbHeightPercent: 25,
    maxScrollTop: 400,
  });
  assert.equal(topClick, 0);

  const bottomClick = computeScrollTopFromTrackRatio({
    pointerRatio: 1,
    thumbHeightPercent: 25,
    maxScrollTop: 400,
  });
  assert.equal(bottomClick, 400);

  const dragged = computeScrollTopFromThumbDelta({
    startScrollTop: 100,
    deltaY: 60,
    trackHeightPx: 160,
    thumbHeightPercent: 25,
    maxScrollTop: 360,
  });
  // movablePx = 160 - 40 = 120; 60 / 120 * 360 = 180 => 100 + 180 = 280
  assert.equal(dragged, 280);

  const clampedOver = computeScrollTopFromThumbDelta({
    startScrollTop: 300,
    deltaY: 200,
    trackHeightPx: 160,
    thumbHeightPercent: 25,
    maxScrollTop: 360,
  });
  assert.equal(clampedOver, 360);
});
