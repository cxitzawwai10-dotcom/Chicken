import assert from 'node:assert/strict';
import test from 'node:test';
import type { Stage1Hook } from '../../core/stage1IdeaEngine';
import {
  createV2StandaloneHookBankRecord,
  createV2StandaloneHookId,
  finishV2StandaloneDraftAfterRun,
  getV2StandaloneDraftKey,
  readV2StandaloneDraft,
  writeV2StandaloneDraft,
  type V2StandaloneDraftFields,
  type V2StandaloneDraftScope,
  type V2StandaloneDraftStorage,
  type V2StandaloneDraftWatermark,
} from './v2StandaloneDraft';

const scope: V2StandaloneDraftScope = { ownerUid: 'owner-1', projectId: 'project-1' };
const watermark: V2StandaloneDraftWatermark = {
  s1s2Fingerprint: 'stage1-stage2-fingerprint',
  stage1ApprovedHash: null,
  stage2ApprovedHash: null,
};
const baseFields: V2StandaloneDraftFields = {
  idea: {
    title: 'Ash Orchard',
    genre_tone: 'Mystery drama',
    setting: 'Mountain orchard',
    hook: 'Thiri discovers coded harvest marks.',
    premise: 'A causal story arc.',
    stakes: 'The community may lose its land.',
  },
  userHint: 'မိုးရာသီအကြောင်း ဇာတ်လမ်း',
  targetChapters: 1,
  visualStyleId: 'realistic_film',
  protagonistName: 'Thiri',
  endingHint: 'A hopeful resolution',
};
const validHooks: Stage1Hook[] = [
  { id: 'H1', title: 'Ash Orchard', genre: 'Mystery', location: 'Mountain orchard', protagonist_name: 'Thiri', hook: 'Thiri finds coded harvest marks.' },
  { id: 'H2', title: 'Paper Wings', genre: 'Science fiction', location: 'Orbital station', protagonist_name: 'Htet', hook: 'Htet repairs a seed vault.' },
  { id: 'H3', title: 'Borrowed Monsoon', genre: 'Romance', location: 'Highland estate', protagonist_name: 'Nandar', hook: 'Nandar negotiates a family dispute.' },
  { id: 'H4', title: 'Quiet Tribunal', genre: 'Legal thriller', location: 'Desert courthouse', protagonist_name: 'Zaw', hook: 'Zaw exposes forged testimony.' },
  { id: 'H5', title: 'Seven Clay Birds', genre: 'Fantasy', location: 'Ancient hill fortress', protagonist_name: 'Phyo', hook: 'Phyo returns a guardian relic.' },
];

function createMemoryStorage(): V2StandaloneDraftStorage {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

function seedDraft(storage: V2StandaloneDraftStorage, fields: Record<string, unknown>): void {
  storage.setItem(getV2StandaloneDraftKey(scope), JSON.stringify({
    version: 1,
    ownerUid: scope.ownerUid,
    projectId: scope.projectId,
    baseWatermark: watermark,
    fields,
    savedAt: '2026-12-31T00:00:00.000Z',
  }));
}

test('V2 standalone draft loads legacy fields without pending Option B hooks', () => {
  const storage = createMemoryStorage();
  seedDraft(storage, baseFields as unknown as Record<string, unknown>);

  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields, baseFields);
});

test('V2 standalone draft round-trips H1-H5 hooks and the selected hook ID', () => {
  const storage = createMemoryStorage();
  const fields: V2StandaloneDraftFields = {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H3',
  };

  assert.equal(writeV2StandaloneDraft(storage, scope, watermark, fields, watermark), 'saved');
  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.pendingHooks, validHooks);
  assert.equal(restored.fields?.selectedHookId, 'H3');
  assert.deepEqual(restored.fields?.idea, baseFields.idea);
});

test('V2 standalone draft drops malformed pending hooks without losing the saved idea', () => {
  const storage = createMemoryStorage();
  seedDraft(storage, {
    ...baseFields,
    pendingHooks: [{ id: 'H1', title: 'Incomplete hook' }],
    selectedHookId: 'H1',
  });

  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields, baseFields);
  assert.deepEqual(restored.fields?.idea, baseFields.idea);
  assert.equal(restored.fields?.pendingHooks, undefined);
  assert.equal(restored.fields?.selectedHookId, undefined);
});

test('V2 standalone draft retains valid pending hooks and clears an orphan selection', () => {
  const storage = createMemoryStorage();
  seedDraft(storage, {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H6',
  });

  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.idea, baseFields.idea);
  assert.deepEqual(restored.fields?.pendingHooks, validHooks);
  assert.equal(restored.fields?.selectedHookId, null);
});

test('V2 draft retains all valid hooks and durable IDs when the selected slot is stale', () => {
  const storage = createMemoryStorage();
  const ids = {
    H1: '11111111-1111-4111-8111-111111111111',
    H2: '22222222-2222-4222-8222-222222222222',
    H3: '33333333-3333-4333-8333-333333333333',
    H4: 'H4',
    H5: '33333333-3333-4333-8333-333333333333',
  };
  seedDraft(storage, {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H6',
    hookIdBySlot: ids,
  });

  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.pendingHooks, validHooks);
  assert.equal(restored.fields?.selectedHookId, null);
  assert.deepEqual(restored.fields?.hookIdBySlot, {
    H1: ids.H1,
    H2: ids.H2,
    H3: ids.H3,
  });
  const restoredIds = Object.values(restored.fields?.hookIdBySlot ?? {});
  assert.equal(new Set(restoredIds).size, restoredIds.length);
  assert.equal(restoredIds.some((id) => /^H[1-5]$/.test(id)), false);
});

test('Hook Bank UUID generation uses secure getRandomValues when randomUUID is unavailable', () => {
  const secureFallback = {
    getRandomValues: (bytes: Uint8Array) => {
      bytes.forEach((_value, index) => { bytes[index] = index; });
      return bytes;
    },
  } as unknown as Crypto;

  const id = createV2StandaloneHookId(secureFallback);
  assert.equal(id, '00010203-0405-4607-8809-0a0b0c0d0e0f');
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.throws(() => createV2StandaloneHookId(null), /Secure random generation is unavailable/);
});

test('Hook Bank save payload reuses one durable hook_id and canonical UTC timestamps', () => {
  const hookId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const createdAt = new Date('2026-12-31T10:00:00.123Z');
  const updatedAt = new Date('2027-01-01T00:00:00.456Z');
  const first = createV2StandaloneHookBankRecord({
    ownerUid: ' owner-1 ',
    hookId,
    hook: validHooks[0],
    sourceProjectId: 'project-1',
    now: createdAt,
  });
  const second = createV2StandaloneHookBankRecord({
    ownerUid: 'owner-1',
    hookId,
    hook: validHooks[0],
    sourceProjectId: 'project-1',
    existingRecord: first,
    now: updatedAt,
  });

  assert.equal(first.owner_uid, 'owner-1');
  assert.equal(first.hook_id, hookId);
  assert.equal(second.hook_id, first.hook_id);
  assert.equal(second.created_at, first.created_at);
  assert.equal(second.updated_at, '2027-01-01T00:00:00.456Z');
  assert.equal(second.status, 'saved');
  assert.equal(second.source_project_id, 'project-1');
  assert.deepEqual(second.used_project_ids, []);
  const archived = createV2StandaloneHookBankRecord({
    ownerUid: 'owner-1',
    hookId,
    hook: validHooks[0],
    sourceProjectId: 'project-1',
    existingRecord: { ...first, status: 'used', used_project_ids: ['project-used', 'shared'] },
    status: 'archived',
    usedProjectIds: ['shared', 'project-archived', 'project-new'],
    now: updatedAt,
  });
  assert.equal(archived.status, 'archived', 'incoming archived must promote an existing used record');
  assert.deepEqual(archived.used_project_ids, ['project-used', 'shared', 'project-archived', 'project-new']);
  assert.match(second.created_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.match(second.updated_at, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.throws(() => createV2StandaloneHookBankRecord({
    ownerUid: 'owner-1',
    hookId: 'H1',
    hook: validHooks[0],
    sourceProjectId: null,
  }), /durable UUID/);
});


test('Call B draft rebase preserves identical pending hooks instead of clearing the staging draft', () => {
  const storage = createMemoryStorage();
  const fields: V2StandaloneDraftFields = {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H2',
    hookIdBySlot: {
      H1: '11111111-1111-4111-8111-111111111111',
      H2: '22222222-2222-4222-8222-222222222222',
      H3: '33333333-3333-4333-8333-333333333333',
      H4: '44444444-4444-4444-8444-444444444444',
      H5: '55555555-5555-4555-8555-555555555555',
    },
  };
  assert.equal(writeV2StandaloneDraft(storage, scope, watermark, fields, watermark), 'saved');

  const updatedWatermark = {
    ...watermark,
    s1s2Fingerprint: 'updated-after-call-b',
  };
  assert.equal(
    finishV2StandaloneDraftAfterRun(
      storage,
      scope,
      fields,
      fields,
      watermark,
      updatedWatermark,
      true,
    ),
    'rebased',
  );

  const restored = readV2StandaloneDraft(storage, scope, updatedWatermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.pendingHooks, validHooks);
  assert.equal(restored.fields?.selectedHookId, 'H2');
  assert.deepEqual(restored.fields?.hookIdBySlot, fields.hookIdBySlot);
});


test('pending hooks never restore across owner or project draft scopes', () => {
  const storage = createMemoryStorage();
  const fields: V2StandaloneDraftFields = {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H1',
    hookIdBySlot: {
      H1: '11111111-1111-4111-8111-111111111111',
      H2: '22222222-2222-4222-8222-222222222222',
      H3: '33333333-3333-4333-8333-333333333333',
      H4: '44444444-4444-4444-8444-444444444444',
      H5: '55555555-5555-4555-8555-555555555555',
    },
  };
  assert.equal(writeV2StandaloneDraft(storage, scope, watermark, fields, watermark), 'saved');

  assert.equal(
    readV2StandaloneDraft(storage, { ...scope, projectId: 'project-B' }, watermark).status,
    'none',
  );
  assert.equal(
    readV2StandaloneDraft(storage, { ...scope, ownerUid: 'owner-2' }, watermark).status,
    'none',
  );
});


test('successful runs never auto-clear an unchanged draft containing five pending hooks', () => {
  const storage = createMemoryStorage();
  const fields: V2StandaloneDraftFields = {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H3',
    hookIdBySlot: {
      H1: '11111111-1111-4111-8111-111111111111',
      H2: '22222222-2222-4222-8222-222222222222',
      H3: '33333333-3333-4333-8333-333333333333',
      H4: '44444444-4444-4444-8444-444444444444',
      H5: '55555555-5555-4555-8555-555555555555',
    },
  };
  assert.equal(writeV2StandaloneDraft(storage, scope, watermark, fields, watermark), 'saved');
  const updatedWatermark = { ...watermark, s1s2Fingerprint: 'updated-with-hooks' };

  assert.equal(
    finishV2StandaloneDraftAfterRun(storage, scope, fields, fields, watermark, updatedWatermark),
    'rebased',
  );
  const restored = readV2StandaloneDraft(storage, scope, updatedWatermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.pendingHooks, validHooks);
  assert.equal(restored.fields?.selectedHookId, 'H3');
});
