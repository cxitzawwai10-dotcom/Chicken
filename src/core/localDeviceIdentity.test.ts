import assert from 'node:assert/strict';
import test from 'node:test';
import { getOrCreateLocalDeviceIdentity } from './localDeviceIdentity';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  };
}

test('creates a device-scoped owner identity and persists it', () => {
  const storage = createStorage();
  const first = getOrCreateLocalDeviceIdentity(storage, globalThis.crypto);
  const second = getOrCreateLocalDeviceIdentity(storage, globalThis.crypto);

  assert.match(first.ownerUid, /^device_[0-9a-f-]{36}$/i);
  assert.equal(first.ownerUid, second.ownerUid);
  assert.equal(first.createdAt, second.createdAt);
  assert.equal(first.schemaVersion, 1);
});

test('replaces malformed persisted identity', () => {
  const storage = createStorage();
  storage.setItem('chicken.local-device-identity.v1', '{broken-json');

  const identity = getOrCreateLocalDeviceIdentity(storage, globalThis.crypto);

  assert.match(identity.ownerUid, /^device_[0-9a-f-]{36}$/i);
  assert.equal(identity.schemaVersion, 1);
});
