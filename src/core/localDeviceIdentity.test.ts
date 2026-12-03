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

test('does not silently replace a malformed persisted identity', () => {
  const storage = createStorage();
  const malformed = '{broken-json';
  storage.setItem('chicken.local-device-identity.v1', malformed);

  assert.throws(
    () => getOrCreateLocalDeviceIdentity(storage, globalThis.crypto),
    /Existing local data was preserved/
  );
  assert.equal(storage.getItem('chicken.local-device-identity.v1'), malformed);
});

test('does not silently replace an unsupported identity schema', () => {
  const storage = createStorage();
  const unsupported = JSON.stringify({
    ownerUid: 'device_12345678-1234-1234-1234-123456789abc',
    createdAt: new Date().toISOString(),
    schemaVersion: 2,
  });
  storage.setItem('chicken.local-device-identity.v1', unsupported);

  assert.throws(
    () => getOrCreateLocalDeviceIdentity(storage, globalThis.crypto),
    /Existing local data was preserved/
  );
  assert.equal(storage.getItem('chicken.local-device-identity.v1'), unsupported);
});
