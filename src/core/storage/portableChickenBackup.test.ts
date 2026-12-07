import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import {
  decryptPortableChickenBackup,
  encryptPortableChickenBackup,
  type PortableChickenEnvelope,
} from './integrity';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
}

const samplePayload = {
  schemaVersion: 1,
  workspaceState: { active_project_id: 'project-1', ui_preferences: { theme: 'dark' } },
  projects: [{ project: { project_id: 'project-1', title: 'Portable Story' }, chapters: [{ chapter_id: 'chapter-1', parts: [] }] }],
  checkpoints: [{ checkpoint_id: 'checkpoint-1', project_id: 'project-1' }],
  revisionSnapshots: [{ snapshot_id: 'revision-1', project_id: 'project-1' }],
  animationReferences: { items: [] },
};

test('portable .chicken backup encrypts and decrypts a complete payload', async () => {
  const envelope = await encryptPortableChickenBackup(samplePayload, 'correct-horse-battery', '2026-12-08T00:00:00.000Z');
  assert.equal(envelope.magic, 'CHICKEN_BACKUP_V1');
  assert.equal(envelope.schemaVersion, 1);
  assert.equal(Buffer.from(envelope.saltB64, 'base64').byteLength, 16);
  assert.equal(Buffer.from(envelope.ivB64, 'base64').byteLength, 12);
  assert.deepEqual(await decryptPortableChickenBackup(envelope, 'correct-horse-battery'), samplePayload);
});

test('portable .chicken backup rejects a wrong passphrase', async () => {
  const envelope = await encryptPortableChickenBackup(samplePayload, 'correct-horse-battery');
  await assert.rejects(
    () => decryptPortableChickenBackup(envelope, 'incorrect-passphrase'),
    /passphrase is incorrect|authenticated data was modified/
  );
});

test('portable .chicken backup rejects a tampered ciphertext before decrypting', async () => {
  const envelope = await encryptPortableChickenBackup(samplePayload, 'correct-horse-battery');
  const tampered: PortableChickenEnvelope = {
    ...envelope,
    ciphertextB64: (envelope.ciphertextB64[0] === 'A' ? 'B' : 'A') + envelope.ciphertextB64.slice(1),
  };
  await assert.rejects(
    () => decryptPortableChickenBackup(tampered, 'correct-horse-battery'),
    /SHA-256 integrity verification failed/
  );
});

test('portable .chicken backup rejects unsupported schema versions', async () => {
  const envelope = await encryptPortableChickenBackup(samplePayload, 'correct-horse-battery');
  const unsupported = { ...envelope, schemaVersion: 2 } as unknown as PortableChickenEnvelope;
  await assert.rejects(
    () => decryptPortableChickenBackup(unsupported, 'correct-horse-battery'),
    /Unsupported Chicken backup schema version/
  );
});

test('portable .chicken backup enforces passphrase strength', async () => {
  await assert.rejects(
    () => encryptPortableChickenBackup(samplePayload, 'short'),
    /at least 8 characters/
  );
});
