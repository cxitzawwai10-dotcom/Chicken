import assert from 'node:assert/strict';
import test from 'node:test';
import type { Stage1Hook } from '../../core/stage1IdeaEngine';
import {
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

test('V2 standalone draft drops orphan selection and pending hooks without losing the saved idea', () => {
  const storage = createMemoryStorage();
  seedDraft(storage, {
    ...baseFields,
    pendingHooks: validHooks,
    selectedHookId: 'H6',
  });

  const restored = readV2StandaloneDraft(storage, scope, watermark);
  assert.equal(restored.status, 'saved');
  assert.deepEqual(restored.fields?.idea, baseFields.idea);
  assert.equal(restored.fields?.pendingHooks, undefined);
  assert.equal(restored.fields?.selectedHookId, undefined);
});
