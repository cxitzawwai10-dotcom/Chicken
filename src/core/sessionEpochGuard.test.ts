import test from 'node:test';
import assert from 'node:assert/strict';
import { SessionEpochGuard } from './sessionEpochGuard';

test('a response arriving after cancellation cannot commit', () => {
  const guard = new SessionEpochGuard();
  const requestEpoch = guard.begin();
  guard.invalidate();
  assert.equal(guard.isCurrent(requestEpoch), false);
});

test('a new generation supersedes a previous pending generation', () => {
  const guard = new SessionEpochGuard();
  const previous = guard.begin();
  const current = guard.begin();
  assert.equal(guard.isCurrent(previous), false);
  assert.equal(guard.isCurrent(current), true);
});

test('concurrent requests are latest-started-wins', () => {
  const guard = new SessionEpochGuard();
  const first = guard.begin();
  const second = guard.begin();
  const third = guard.begin();
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), false);
  assert.equal(guard.isCurrent(third), true);
});

test('retry started after an epoch change receives a fresh valid token', () => {
  const guard = new SessionEpochGuard();
  const original = guard.begin();
  guard.invalidate();
  const retry = guard.begin();
  assert.equal(guard.isCurrent(original), false);
  assert.equal(guard.isCurrent(retry), true);
});

test('timeout and cancellation invalidations both fence late completions', () => {
  const timeoutGuard = new SessionEpochGuard();
  const timedRequest = timeoutGuard.begin();
  timeoutGuard.invalidate();
  assert.equal(timeoutGuard.isCurrent(timedRequest), false);

  const cancelGuard = new SessionEpochGuard();
  const cancelledRequest = cancelGuard.begin();
  cancelGuard.invalidate();
  assert.equal(cancelGuard.isCurrent(cancelledRequest), false);
});

test('stale requests cannot write state while the current request can', () => {
  const guard = new SessionEpochGuard();
  let state = 'initial';
  const stale = guard.begin();
  const current = guard.begin();
  if (guard.isCurrent(stale)) state = 'stale';
  if (guard.isCurrent(current)) state = 'current';
  assert.equal(state, 'current');
});

test('invalid tokens are rejected', () => {
  const guard = new SessionEpochGuard();
  guard.begin();
  assert.equal(guard.isCurrent(Number.NaN), false);
  assert.equal(guard.isCurrent(-1), false);
});

test('ACT-01 same authenticated session: a newly started action invalidates the previous action token', () => {
  const guard = new SessionEpochGuard();
  const firstAction = guard.begin();
  const secondAction = guard.begin();
  assert.equal(guard.isCurrent(firstAction), false);
  assert.equal(guard.isCurrent(secondAction), true);
});
