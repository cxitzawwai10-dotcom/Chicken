import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiKeyLeaseRegistry } from './keyLeaseManager';

test('API key leases are exclusive for the same owner/provider/key tuple', () => {
  const registry = new ApiKeyLeaseRegistry(() => 1_000, 1_000);
  const first = registry.tryAcquire('owner-a', 'OpenAI', 'key-1');
  assert.ok(first);
  assert.equal(registry.tryAcquire('owner-a', 'OpenAI', 'key-1'), null);
  first.release();
  const second = registry.tryAcquire('owner-a', 'OpenAI', 'key-1');
  assert.ok(second);
  second.release();
});

test('API key leases are isolated by owner and provider', () => {
  const registry = new ApiKeyLeaseRegistry(() => 1_000, 1_000);
  const ownerA = registry.tryAcquire('owner-a', 'OpenAI', 'key-1');
  assert.ok(ownerA);
  assert.ok(registry.tryAcquire('owner-b', 'OpenAI', 'key-1'));
  assert.ok(registry.tryAcquire('owner-a', 'Gemini', 'key-1'));
  ownerA.release();
});

test('expired leases are recoverable and stale releases cannot clear a newer lease', () => {
  let now = 1_000;
  const registry = new ApiKeyLeaseRegistry(() => now, 500);
  const stale = registry.tryAcquire('owner-a', 'Claude', 'key-1');
  assert.ok(stale);
  now += 501;
  const current = registry.tryAcquire('owner-a', 'Claude', 'key-1');
  assert.ok(current);
  stale.release();
  assert.equal(registry.tryAcquire('owner-a', 'Claude', 'key-1'), null);
  current.release();
});

test('lease renewal extends only the active lease and release is idempotent', () => {
  let now = 1_000;
  const registry = new ApiKeyLeaseRegistry(() => now, 500);
  const lease = registry.tryAcquire('owner-a', 'Custom', 'key-1');
  assert.ok(lease);
  now += 400;
  assert.equal(lease.renew(700), true);
  now += 600;
  assert.equal(registry.tryAcquire('owner-a', 'Custom', 'key-1'), null);
  lease.release();
  lease.release();
  assert.ok(registry.tryAcquire('owner-a', 'Custom', 'key-1'));
});

test('lease acquisition fails closed when owner, provider, or key identity is missing', () => {
  const registry = new ApiKeyLeaseRegistry();
  assert.equal(registry.tryAcquire('', 'OpenAI', 'key-1'), null);
  assert.equal(registry.tryAcquire('owner-a', '', 'key-1'), null);
  assert.equal(registry.tryAcquire('owner-a', 'OpenAI', ' '), null);
});
