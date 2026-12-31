import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearActiveAiSelection,
  getActiveAiSelection,
  getCachedDiscoveredModelsForKey,
  setActiveAiSelection,
  setCachedDiscoveredModelsForKey,
} from './ai/activeSelectionStore';
import { DirectAiClient } from './ai/DirectAiClient';
import { AiClientError } from './ai/errors';
import {
  discoverVaultKeyModels,
  listVaultKeys,
  saveVaultKey,
  type KeyVaultClientRuntime,
} from './ai/keyVaultClient';
import { inferCapabilitiesForDiscoveredModel } from './ai/models';
import {
  getNativeBridgeActiveOwnerState,
  resetNativeBridgeActiveOwnerStateForTests,
  type NativeAiHttpCancelRequest,
  type NativeAiHttpPlugin,
} from './ai/NativeAiHttpPlugin';
import type { NativeKeyVaultPlugin } from './ai/NativeKeyVaultPlugin';
import {
  getAuthSessionEpoch,
  getTrackedAuthSessionUid,
  handleAuthSessionTransition,
  isAuthSessionActive,
  registerAuthTransitionAbortHook,
  resetAuthNativeLifecycleForTests,
} from './authNativeLifecycle';
import type { PublicApiKeyMetadata } from './apiManager';
import { createEmptyAnimationReferenceLibrary } from './animationReferenceClassifier';
import { NativeSqliteRepository } from './storage/NativeSqliteRepository';
import {
  nativeCreateProject,
  nativeLoadWorkspaceProjects,
  nativeSaveProjectPatch,
} from './storage/nativeStudioService';
import type { NativeStoragePlugin } from './storage/NativeStoragePlugin';
import type {
  BackupManifestRecord,
  HookBankRecord,
  OwnerScopedAnimationReferenceRecord,
  ProcessCheckpointRecord,
  RevisionSnapshotRecord,
  WorkspaceStateRecord,
} from './storage/StorageRepository';
import type { AnimationReferenceLibraryState, NovelProject } from './types';

function createStatefulMockEnvironment() {
  let nativeActiveOwner: string | null = null;
  const workspaces = new Map<string, WorkspaceStateRecord>();
  const projects = new Map<string, Map<string, NovelProject>>();
  const checkpoints = new Map<string, Map<string, ProcessCheckpointRecord>>();
  const revisions = new Map<string, Map<string, RevisionSnapshotRecord>>();
  const refLibs = new Map<string, AnimationReferenceLibraryState>();
  const hookBank = new Map<string, Map<string, HookBankRecord>>();
  const backups = new Map<string, Map<string, { manifest: BackupManifestRecord; envelopeJson: string }>>();
  const vaultKeys = new Map<string, Map<string, { meta: PublicApiKeyMetadata; secret: string }>>();
  let keyCounter = 0;

  const requireNativeOwner = (requestedUid: string) => {
    if (!nativeActiveOwner) {
      throw new Error('SECURITY: Native active session owner is signed out.');
    }
    if (nativeActiveOwner !== requestedUid.trim()) {
      throw new Error(`SECURITY: Cross-account access rejected for ${requestedUid}.`);
    }
  };

  const storagePlugin: NativeStoragePlugin = {
    async inspectOwnerNamespaces() { return { owners: [] }; },
    async getWorkspaceState({ ownerUid }) {
      requireNativeOwner(ownerUid);
      return { state: workspaces.get(ownerUid) ? structuredClone(workspaces.get(ownerUid)!) : null };
    },
    async saveWorkspaceState({ state }) {
      requireNativeOwner(state.owner_uid);
      workspaces.set(state.owner_uid, structuredClone(state));
      return { state: structuredClone(state) };
    },
    async listProjects({ ownerUid }) {
      requireNativeOwner(ownerUid);
      const map = projects.get(ownerUid) ?? new Map();
      return { projects: Array.from(map.values()).map((p) => structuredClone(p)) };
    },
    async getProject({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      const hit = projects.get(ownerUid)?.get(projectId) ?? null;
      return { project: hit ? structuredClone(hit) : null };
    },
    async saveProjectAtomic({ ownerUid, project }) {
      requireNativeOwner(ownerUid);
      if (project.owner_uid && project.owner_uid !== ownerUid) {
        throw new Error('SECURITY: Foreign project owner mismatch.');
      }
      if (!projects.has(ownerUid)) projects.set(ownerUid, new Map());
      projects.get(ownerUid)!.set(project.project.project_id, structuredClone(project));
      return { project: structuredClone(project) };
    },
    async deleteProject({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      return { deleted: Boolean(projects.get(ownerUid)?.delete(projectId)) };
    },
    async saveHookBankRecord({ ownerUid, record }) {
      requireNativeOwner(ownerUid);
      if (record.owner_uid !== ownerUid) {
        throw new Error('SECURITY: Foreign hook bank owner mismatch.');
      }
      if (!hookBank.has(ownerUid)) hookBank.set(ownerUid, new Map());
      const ownerRecords = hookBank.get(ownerUid)!;
      const existing = ownerRecords.get(record.hook_id);
      const saved = structuredClone({
        ...record,
        created_at: existing?.created_at ?? record.created_at,
      });
      ownerRecords.set(saved.hook_id, saved);
      return { record: structuredClone(saved) };
    },
    async getHookBankRecord({ ownerUid, hookId }) {
      requireNativeOwner(ownerUid);
      const record = hookBank.get(ownerUid)?.get(hookId) ?? null;
      return { record: record ? structuredClone(record) : null };
    },
    async listHookBankRecords({ ownerUid }) {
      requireNativeOwner(ownerUid);
      const records = Array.from(hookBank.get(ownerUid)?.values() ?? [])
        .map((record) => structuredClone(record))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { records };
    },
    async deleteHookBankRecord({ ownerUid, hookId }) {
      requireNativeOwner(ownerUid);
      return { deleted: Boolean(hookBank.get(ownerUid)?.delete(hookId)) };
    },
    async getProjectChapters({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      return { chapters: structuredClone(projects.get(ownerUid)?.get(projectId)?.chapters ?? []) };
    },
    async saveChapterPartAtomic({ ownerUid, projectId, chapterId, part }) {
      requireNativeOwner(ownerUid);
      const proj = projects.get(ownerUid)?.get(projectId);
      if (!proj) throw new Error('Project not found');
      const ch = proj.chapters.find((c) => c.chapter_id === chapterId);
      if (!ch) throw new Error('Chapter not found');
      const idx = ch.parts.findIndex((p) => p.part_id === part.part_id);
      if (idx >= 0) ch.parts[idx] = structuredClone(part);
      else ch.parts.push(structuredClone(part));
      return { part: structuredClone(part) };
    },
    async getProjectScenesAndShots({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      const proj = projects.get(ownerUid)?.get(projectId);
      return {
        scenes: structuredClone(proj?.scenes ?? []),
        shots: structuredClone(proj?.shots ?? []),
      };
    },
    async saveCheckpoint({ record }) {
      requireNativeOwner(record.owner_uid);
      if (!checkpoints.has(record.owner_uid)) checkpoints.set(record.owner_uid, new Map());
      checkpoints.get(record.owner_uid)!.set(record.checkpoint_id, structuredClone(record));
      return { record: structuredClone(record) };
    },
    async getLatestCheckpoint({ ownerUid, projectId, processKind }) {
      requireNativeOwner(ownerUid);
      const all = Array.from(checkpoints.get(ownerUid)?.values() ?? []).filter(
        (c) => c.project_id === projectId && c.process_kind === processKind
      );
      all.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { record: all[0] ? structuredClone(all[0]) : null };
    },
    async listCheckpoints({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      const all = Array.from(checkpoints.get(ownerUid)?.values() ?? []).filter(
        (c) => c.project_id === projectId
      );
      return { records: all.map((c) => structuredClone(c)) };
    },
    async saveRevisionSnapshot({ record }) {
      requireNativeOwner(record.owner_uid);
      if (!revisions.has(record.owner_uid)) revisions.set(record.owner_uid, new Map());
      revisions.get(record.owner_uid)!.set(record.snapshot_id, structuredClone(record));
      return { record: structuredClone(record) };
    },
    async listRevisionSnapshots({ ownerUid, projectId }) {
      requireNativeOwner(ownerUid);
      const all = Array.from(revisions.get(ownerUid)?.values() ?? []).filter(
        (r) => r.project_id === projectId
      );
      return { records: all.map((r) => structuredClone(r)) };
    },
    async getAnimationReferenceLibrary({ ownerUid }) {
      requireNativeOwner(ownerUid);
      const lib = refLibs.get(ownerUid) ?? null;
      return { library: lib ? structuredClone(lib) : null };
    },
    async saveAnimationReferenceLibrary({ ownerUid, library }) {
      requireNativeOwner(ownerUid);
      refLibs.set(ownerUid, structuredClone(library));
      const record: OwnerScopedAnimationReferenceRecord = {
        owner_uid: ownerUid,
        library: structuredClone(library),
        updated_at: '2026-11-27T12:00:00.000Z',
      };
      return { record };
    },
    async saveBackupRecord({ ownerUid, manifest, envelopeJson }) {
      requireNativeOwner(ownerUid);
      if (!backups.has(ownerUid)) backups.set(ownerUid, new Map());
      backups.get(ownerUid)!.set(manifest.backup_id, { manifest: structuredClone(manifest), envelopeJson });
      return { manifest: structuredClone(manifest) };
    },
    async listBackups({ ownerUid }) {
      requireNativeOwner(ownerUid);
      return {
        backups: Array.from(backups.get(ownerUid)?.values() ?? []).map((b) => structuredClone(b.manifest)),
      };
    },
    async getBackupRecord({ ownerUid, backupId }) {
      requireNativeOwner(ownerUid);
      const row = backups.get(ownerUid)?.get(backupId) ?? null;
      return { row: row ? { manifest: structuredClone(row.manifest), envelopeJson: row.envelopeJson } : null };
    },
    async restoreProjectsAtomic({ ownerUid, projects: nextList, activeProjectId }) {
      requireNativeOwner(ownerUid);
      const nextMap = new Map<string, NovelProject>();
      for (const p of nextList) nextMap.set(p.project.project_id, structuredClone(p));
      projects.set(ownerUid, nextMap);
      const prevWs = workspaces.get(ownerUid);
      workspaces.set(ownerUid, {
        owner_uid: ownerUid,
        active_project_id: activeProjectId,
        active_key_id: prevWs?.active_key_id ?? null,
        active_model_id: prevWs?.active_model_id ?? null,
        ui_preferences: prevWs?.ui_preferences ?? {},
        updated_at: '2026-11-27T12:00:00.000Z',
      });
      return { active_project_id: activeProjectId, projects_count: nextList.length };
    },
    async appendTelemetryEvent() {
      return;
    },
    async listTelemetryEvents() {
      return { events: [] };
    },
    async getStorageStats({ ownerUid }) {
      requireNativeOwner(ownerUid);
      return {
        stats: {
          backend: 'sqlite_cipher',
          owner_uid: ownerUid,
          projects_count: projects.get(ownerUid)?.size ?? 0,
          chapters_count: 0,
          parts_count: 0,
          scenes_count: 0,
          shots_count: 0,
          checkpoints_count: checkpoints.get(ownerUid)?.size ?? 0,
          backups_count: backups.get(ownerUid)?.size ?? 0,
          backups_bytes: 0,
          has_animation_references: refLibs.has(ownerUid),
        },
      };
    },
    async close() {
      // Simulate DB handle release on shutdown without erasing persisted state
    },
  };

  const keyVaultPlugin: NativeKeyVaultPlugin = {
    async setActiveOwner({ ownerUid }) {
      nativeActiveOwner = ownerUid ? ownerUid.trim() || null : null;
      return { ownerUid: nativeActiveOwner };
    },
    async listKeys({ ownerUid }) {
      requireNativeOwner(ownerUid);
      const list = Array.from(vaultKeys.get(ownerUid)?.values() ?? []).map((k) =>
        structuredClone(k.meta)
      );
      return { keys: list };
    },
    async saveKey(opts) {
      requireNativeOwner(opts.ownerUid);
      keyCounter += 1;
      const keyId = `KEY_N_${keyCounter}`;
      const ts = '2026-11-27T12:00:00.000Z';
      const tail = opts.rawSecret.slice(-4);
      const meta: PublicApiKeyMetadata = {
        keyId,
        userId: opts.ownerUid,
        provider: opts.provider,
        providerLabel: opts.providerLabel ?? null,
        label: opts.label || `${opts.provider} Key`,
        maskedApiKey: `••••${tail}`,
        apiBaseUrl: opts.apiBaseUrl ?? null,
        createdAt: ts,
        updatedAt: ts,
        lastTestedAt: null,
        connectionStatus: 'untested',
      };
      if (!vaultKeys.has(opts.ownerUid)) vaultKeys.set(opts.ownerUid, new Map());
      vaultKeys.get(opts.ownerUid)!.set(keyId, { meta, secret: opts.rawSecret });
      return { key: structuredClone(meta) };
    },
    async updateKey(opts) {
      requireNativeOwner(opts.ownerUid);
      const entry = vaultKeys.get(opts.ownerUid)?.get(opts.keyId);
      if (!entry) throw new Error('Key not found');
      if (opts.label) entry.meta.label = opts.label;
      if (opts.rawSecret) {
        entry.secret = opts.rawSecret;
        entry.meta.maskedApiKey = `••••${opts.rawSecret.slice(-4)}`;
      }
      if (opts.apiBaseUrl !== undefined) entry.meta.apiBaseUrl = opts.apiBaseUrl;
      return { key: structuredClone(entry.meta) };
    },
    async deleteKey({ ownerUid, keyId }) {
      requireNativeOwner(ownerUid);
      return { deleted: Boolean(vaultKeys.get(ownerUid)?.delete(keyId)) };
    },
    async testConnectionAndDiscoverModels({ ownerUid, keyId }) {
      requireNativeOwner(ownerUid);
      const entry = vaultKeys.get(ownerUid)?.get(keyId);
      if (!entry) throw new Error('Key not found');
      entry.meta.connectionStatus = 'connected';
      entry.meta.lastTestedAt = '2026-11-27T12:01:00.000Z';
      return {
        result: {
          provider: entry.meta.provider,
          keyId,
          source: 'live',
          connectionStatus: 'connected',
          models: [
            {
              provider: entry.meta.provider,
              modelId: entry.meta.provider === 'Claude' ? 'claude-sonnet-5-5' : 'gpt-6.2-sol',
              displayName: entry.meta.provider === 'Claude' ? 'Claude Sonnet 5.5' : 'GPT-6.2 Sol',
              isDefault: true,
            },
          ],
          discoveredAt: '2026-11-27T12:01:00.000Z',
        },
        key: structuredClone(entry.meta),
      };
    },
  };

  return {
    storagePlugin,
    keyVaultPlugin,
    getNativeActiveOwner: () => nativeActiveOwner,
    seedNativeOwnerDirect: (uid: string | null) => {
      nativeActiveOwner = uid;
    },
    keyVaultRuntime: {
      nativeAvailable: () => true,
      nativePlugin: keyVaultPlugin,
    } satisfies KeyVaultClientRuntime,
  };
}

test('Step 6 Auth E2E [Mocked Integration]: Device-local owner lifecycle and restart persistence', async () => {
  resetAuthNativeLifecycleForTests();
  resetNativeBridgeActiveOwnerStateForTests();
  clearActiveAiSelection(null);

  const env = createStatefulMockEnvironment();
  const storageRuntime = {
    isNativePlatform: () => true,
    isNativeStorageAvailable: () => true,
    nativePlugin: env.storagePlugin,
  };

  // 1. Device Local Session Initialization
  const signInA = await handleAuthSessionTransition('uid_alice', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  assert.equal(signInA.ownerUid, 'uid_alice');
  assert.equal(signInA.loggedOut, false);
  assert.equal(env.getNativeActiveOwner(), 'uid_alice');

  const repoA = new NativeSqliteRepository({ plugin: env.storagePlugin });
  const initialWsA = await nativeLoadWorkspaceProjects('uid_alice', repoA);
  assert.equal(initialWsA.projects.length, 1);
  const aliceNovel = await nativeCreateProject('uid_alice', repoA, 'Alice Burmese Novel');
  await nativeSaveProjectPatch(
    'uid_alice',
    aliceNovel.project.project_id,
    { story_input: { ...aliceNovel.story_input, raw_idea: 'ရန်ကုန်မြို့ဟောင်း ဇာတ်လမ်း (Alice)' } },
    repoA
  );

  // Add Device Owner A's API key & selection
  const keyA = await saveVaultKey(
    { ownerUid: 'uid_alice', provider: 'OpenAI', rawSecret: 'sk-alice-secret-1111', label: 'Alice OpenAI' },
    env.keyVaultRuntime
  );
  await discoverVaultKeyModels({ ownerUid: 'uid_alice', keyId: keyA.keyId }, env.keyVaultRuntime);
  setCachedDiscoveredModelsForKey(keyA.keyId, [
    {
      provider: 'OpenAI',
      modelId: 'gpt-6.2-sol',
      displayName: 'GPT-6.2 Sol',
      capabilities: inferCapabilitiesForDiscoveredModel('OpenAI', 'gpt-6.2-sol'),
    },
  ]);
  setActiveAiSelection('uid_alice', {
    keyId: keyA.keyId,
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    label: keyA.label,
    maskedApiKey: keyA.maskedApiKey,
    connectionStatus: 'connected',
  });

  // 2. Sign-out -> native bridge locks & selection clears
  const signOutA = await handleAuthSessionTransition(null, {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  assert.equal(signOutA.loggedOut, true);
  assert.equal(env.getNativeActiveOwner(), null);
  assert.equal(getActiveAiSelection('uid_alice'), null);
  assert.deepEqual(getNativeBridgeActiveOwnerState(), { initialized: true, ownerUid: null });
  await assert.rejects(repoA.listProjects('uid_alice'), /signed out/i);

  // 3. Device Owner B Sign-In -> sees ZERO projects and ZERO keys from Account A
  const signInB = await handleAuthSessionTransition('uid_bob', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  assert.equal(signInB.ownerUid, 'uid_bob');
  assert.equal(env.getNativeActiveOwner(), 'uid_bob');

  const bobKeys = await listVaultKeys('uid_bob', env.keyVaultRuntime);
  assert.equal(bobKeys.length, 0);
  const bobWs = await nativeLoadWorkspaceProjects('uid_bob', repoA);
  assert.equal(bobWs.projects.length, 1);
  assert.notEqual(bobWs.projects[0].project.title, 'Alice Burmese Novel');
  assert.equal(getActiveAiSelection('uid_bob'), null);

  // Save Account B distinct project & key
  await nativeCreateProject('uid_bob', repoA, 'Bob Sci-Fi Epic');
  await saveVaultKey(
    { ownerUid: 'uid_bob', provider: 'Claude', rawSecret: 'sk-ant-bob-secret-2222', label: 'Bob Claude' },
    env.keyVaultRuntime
  );

  // Cross-owner call while Bob is active must fail closed
  await assert.rejects(listVaultKeys('uid_alice', env.keyVaultRuntime), /owner identity mismatch/i);
  await assert.rejects(repoA.getProject('uid_alice', aliceNovel.project.project_id), /Cross-account/i);

  // 4. Existing User Sign-In (Switch back B -> A directly)
  const switchBackToA = await handleAuthSessionTransition('uid_alice', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  assert.equal(switchBackToA.switchedAccount, true);
  assert.equal(switchBackToA.previousUid, 'uid_bob');
  const aliceProjectsAfter = await repoA.listProjects('uid_alice');
  assert.equal(aliceProjectsAfter.some((p) => p.project.title === 'Alice Burmese Novel'), true);
  assert.equal(aliceProjectsAfter.some((p) => p.project.title === 'Bob Sci-Fi Epic'), false);
  const aliceKeysAfter = await listVaultKeys('uid_alice', env.keyVaultRuntime);
  assert.equal(aliceKeysAfter.length, 1);
  assert.equal(aliceKeysAfter[0].maskedApiKey, '••••1111');

  // 5. App Restart Simulation with Existing Authenticated Session
  await repoA.close();
  resetAuthNativeLifecycleForTests();
  resetNativeBridgeActiveOwnerStateForTests();
  env.seedNativeOwnerDirect(null);
  clearActiveAiSelection(null);

  // The existing device-local namespace is restored on cold restart
  const restartSession = await handleAuthSessionTransition('uid_alice', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  assert.equal(restartSession.ownerUid, 'uid_alice');
  const restartedRepo = new NativeSqliteRepository({ plugin: env.storagePlugin });
  const restoredWs = await nativeLoadWorkspaceProjects('uid_alice', restartedRepo);
  assert.equal(restoredWs.active_project_id, aliceNovel.project.project_id);
  const restoredProj = restoredWs.projects.find((p) => p.project.project_id === aliceNovel.project.project_id);
  assert.equal(restoredProj?.story_input.raw_idea, 'ရန်ကုန်မြို့ဟောင်း ဇာတ်လမ်း (Alice)');
  const restoredVaultKeys = await listVaultKeys('uid_alice', env.keyVaultRuntime);
  assert.equal(restoredVaultKeys.length, 1);
  assert.equal(restoredVaultKeys[0].maskedApiKey, '••••1111');
});

test('Step 6 Auth E2E [Mocked Integration]: Native owner sync failure fails closed and concurrent logout wins over slow sign-in', async () => {
  resetAuthNativeLifecycleForTests();
  resetNativeBridgeActiveOwnerStateForTests();
  clearActiveAiSelection(null);

  // 1. Native owner sync failure leaves session completely locked
  await assert.rejects(
    handleAuthSessionTransition('uid_alice', {
      lifecycleRuntime: {
        isNativeEnvironment: () => true,
        assertNativeStorageReady: () => undefined,
        syncNativeOwner: async () => {
          throw new Error('SQLCipher master key unlock failed');
        },
        clearSelection: () => clearActiveAiSelection(null, false),
      },
    }),
    /SQLCipher master key unlock failed/i
  );
  assert.equal(getTrackedAuthSessionUid(), null);
  assert.equal(getAuthSessionEpoch() > 0, true);

  // 2. Concurrent logout during slow sign-in
  resetAuthNativeLifecycleForTests();
  const observedOwners: Array<string | null> = [];
  let releaseSlowSignIn!: () => void;
  const slowSignInGate = new Promise<void>((resolve) => {
    releaseSlowSignIn = resolve;
  });

  const signInPromise = handleAuthSessionTransition('uid_alice', {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => undefined,
      syncNativeOwner: async (uid) => {
        observedOwners.push(uid);
        if (uid === 'uid_alice') {
          await slowSignInGate;
        }
      },
      clearSelection: () => clearActiveAiSelection(null, false),
    },
  });

  // Trigger concurrent logout while uid_alice native owner sync is still pending
  const logoutResult = await handleAuthSessionTransition(null, {
    lifecycleRuntime: {
      isNativeEnvironment: () => true,
      assertNativeStorageReady: () => undefined,
      syncNativeOwner: async (uid) => {
        observedOwners.push(uid);
      },
      clearSelection: () => clearActiveAiSelection(null, false),
    },
  });
  assert.equal(logoutResult.loggedOut, true);
  const staleEpochBeforeFinish = logoutResult.epoch;

  releaseSlowSignIn();
  const settledSignIn = await signInPromise;

  // Logged-out state must win; uid_alice must NEVER become active
  assert.equal(settledSignIn.ownerUid, null);
  assert.equal(settledSignIn.loggedOut, true);
  assert.equal(getTrackedAuthSessionUid(), null);
  assert.equal(isAuthSessionActive('uid_alice', staleEpochBeforeFinish), false);
  assert.equal(observedOwners[observedOwners.length - 1], null);
});

test('Step 6 Auth E2E [Mocked Integration]: Account switch mid-flight aborts active AI request across Native and Web transports without cross-account leakage', async () => {
  resetAuthNativeLifecycleForTests();
  resetNativeBridgeActiveOwnerStateForTests();
  clearActiveAiSelection(null);

  const env = createStatefulMockEnvironment();
  const storageRuntime = {
    isNativePlatform: () => true,
    isNativeStorageAvailable: () => true,
    nativePlugin: env.storagePlugin,
  };

  const sessionA = await handleAuthSessionTransition('uid_alice', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  const sessionEpochA = sessionA.epoch;

  setActiveAiSelection('uid_alice', {
    keyId: 'key_alice_1',
    provider: 'OpenAI',
    modelId: 'gpt-6.2-sol',
    label: 'Alice Key',
    maskedApiKey: 'sk-••••1111',
    connectionStatus: 'connected',
  });

  const abortCtrl = new AbortController();
  const unregisterAbort = registerAuthTransitionAbortHook(() => {
    abortCtrl.abort(new Error('Account changed during generation'));
  });

  const cancelledNativeIds: NativeAiHttpCancelRequest[] = [];
  let markNativeStarted!: () => void;
  const nativeStarted = new Promise<void>((resolve) => {
    markNativeStarted = resolve;
  });
  const slowNativeHttpPlugin: NativeAiHttpPlugin = {
    async executeRequest() {
      markNativeStarted();
      return new Promise(() => {
        // intentionally slow until aborted by auth transition
      });
    },
    async cancelRequest(opts) {
      cancelledNativeIds.push(opts);
      return { cancelled: true };
    },
  };

  const client = new DirectAiClient();
  const inFlightAiPromise = client.generate(
    {
      userPrompt: 'Write Chapter 1 Part 1',
      signal: abortCtrl.signal,
    },
    {
      keyId: 'key_alice_1',
      ownerUid: 'uid_alice',
      requestId: 'req_mid_switch_1',
      provider: 'OpenAI',
      modelId: 'gpt-6.2-sol',
    },
    {
      transportMode: 'native',
      nativeAvailable: () => true,
      nativePlugin: slowNativeHttpPlugin,
    }
  );

  // Wait for lazy-loaded provider code to dispatch the native request before switching owners.
  await nativeStarted;

  // Switch Account A -> Account B while AI generation is in progress
  const sessionB = await handleAuthSessionTransition('uid_bob', {
    storageRuntime,
    keyVaultRuntime: env.keyVaultRuntime,
  });
  unregisterAbort();

  await assert.rejects(
    inFlightAiPromise,
    (err: unknown) => err instanceof AiClientError && err.code === 'REQUEST_ABORTED'
  );

  assert.equal(cancelledNativeIds.length, 1);
  assert.equal(cancelledNativeIds[0].requestId, 'req_mid_switch_1');
  assert.equal(isAuthSessionActive('uid_alice', sessionEpochA), false);
  assert.equal(isAuthSessionActive('uid_bob', sessionB.epoch), true);
  assert.equal(getActiveAiSelection('uid_alice'), null);
  assert.equal(getActiveAiSelection('uid_bob'), null);
});
