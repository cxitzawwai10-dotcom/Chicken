import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import {
  getAuthSessionEpoch,
  handleAuthSessionTransition,
  resetAuthNativeLifecycleForTests,
  shouldPersistNativePipelineResult,
} from './authNativeLifecycle';
import { discoverVaultKeyModels } from './ai/keyVaultClient';
import { createEmptyProject } from './studioEngine';
import {
  configureStoragePaths,
  createBackupPoint,
  createBackupPointForUser,
  createNewProjectForUser,
  getLocalStorageStatsForUser,
  listBackupPointsForUser,
  listProjectsForUser,
  restoreBackupPointForUser,
  saveProjectForUser,
} from '../../server/storage';
import {
  configureReferenceStorageDir,
  getReferenceFileAbsolutePath,
  readAnimationReferenceLibraryForUser,
  storeOriginalReferenceImageBuffer,
  writeAnimationReferenceLibraryForUser,
} from '../../server/referenceStorage';
import {
  assignImageToAnimationSlot,
  createEmptyAnimationReferenceLibrary,
} from './animationReferenceClassifier';

test('shouldPersistNativePipelineResult blocks persistence on non-persisting aborts (delete/switch/reset/restore) while allowing explicit cancel checkpoint', async () => {
  resetAuthNativeLifecycleForTests();
  try {
    const authState = await handleAuthSessionTransition('uid_writer_a', {
      lifecycleRuntime: {
        isNativeEnvironment: () => false,
        syncNativeOwner: async () => undefined,
        clearSelection: () => undefined,
      },
    });

    // Explicit user cancel during active session may persist CANCELLED checkpoint
    assert.equal(
      shouldPersistNativePipelineResult({
        expectedUid: authState.ownerUid,
        expectedEpoch: authState.epoch,
        suppressPersistOnAbort: false,
      }),
      true
    );

    // Abort triggered by project delete, switch, reset, import, or backup restore MUST NOT persist
    assert.equal(
      shouldPersistNativePipelineResult({
        expectedUid: authState.ownerUid,
        expectedEpoch: authState.epoch,
        suppressPersistOnAbort: true,
      }),
      false
    );

    // Session transition (logout or account switch) invalidates previous uid/epoch
    await handleAuthSessionTransition('uid_writer_b', {
      lifecycleRuntime: {
        isNativeEnvironment: () => false,
        syncNativeOwner: async () => undefined,
        clearSelection: () => undefined,
      },
    });
    assert.equal(
      shouldPersistNativePipelineResult({
        expectedUid: 'uid_writer_a',
        expectedEpoch: authState.epoch,
        suppressPersistOnAbort: false,
      }),
      false
    );
    assert.notEqual(getAuthSessionEpoch(), authState.epoch);
  } finally {
    resetAuthNativeLifecycleForTests();
  }
});

test('discoverVaultKeyModels honors AbortSignal before and during native discovery and forwards signal on Web fetch', async () => {
  // 1. Pre-aborted signal fails immediately with AbortError
  const preAborted = new AbortController();
  preAborted.abort();
  let nativeCalled = false;
  await assert.rejects(
    () =>
      discoverVaultKeyModels(
        {
          ownerUid: 'uid_alice',
          keyId: 'KEY_01',
          signal: preAborted.signal,
        },
        {
          nativeAvailable: () => true,
          nativePlugin: {
            setActiveOwner: async () => ({ ownerUid: 'uid_alice' }),
            listKeys: async () => ({ keys: [] }),
            saveKey: async () => {
              throw new Error('unused');
            },
            updateKey: async () => {
              throw new Error('unused');
            },
            deleteKey: async () => ({ deleted: true }),
            testConnectionAndDiscoverModels: async () => {
              nativeCalled = true;
              throw new Error('should not execute');
            },
          },
        }
      ),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );
  assert.equal(nativeCalled, false);

  // 2. Signal aborted while native bridge call is in flight rejects with AbortError
  const inFlightController = new AbortController();
  await assert.rejects(
    () =>
      discoverVaultKeyModels(
        {
          ownerUid: 'uid_alice',
          keyId: 'KEY_01',
          signal: inFlightController.signal,
        },
        {
          nativeAvailable: () => true,
          nativePlugin: {
            setActiveOwner: async () => ({ ownerUid: 'uid_alice' }),
            listKeys: async () => ({ keys: [] }),
            saveKey: async () => {
              throw new Error('unused');
            },
            updateKey: async () => {
              throw new Error('unused');
            },
            deleteKey: async () => ({ deleted: true }),
            testConnectionAndDiscoverModels: async () => {
              inFlightController.abort();
              return {
                result: {
                  provider: 'OpenAI',
                  keyId: 'KEY_01',
                  connectionStatus: 'connected',
                  source: 'live',
                  models: [],
                  discoveredAt: new Date().toISOString(),
                },
                key: {
                  keyId: 'KEY_01',
                  userId: 'uid_alice',
                  provider: 'OpenAI',
                  label: 'OpenAI Key',
                  maskedApiKey: 'sk-...1234',
                  apiBaseUrl: null,
                  providerLabel: null,
                  createdAt: new Date().toISOString(),
                  updatedAt: new Date().toISOString(),
                  lastTestedAt: new Date().toISOString(),
                  connectionStatus: 'connected',
                },
              };
            },
          },
        }
      ),
    (err: unknown) => err instanceof Error && err.name === 'AbortError'
  );

  // 3. Web fetch receives AbortSignal cleanly
  const webController = new AbortController();
  let capturedSignal: AbortSignal | undefined;
  const discovery = await discoverVaultKeyModels(
    {
      ownerUid: 'uid_alice',
      keyId: 'KEY_02',
      refresh: false,
      signal: webController.signal,
    },
    {
      nativeAvailable: () => false,
      fetchImpl: (async (_url, init) => {
        capturedSignal = init?.signal ?? undefined;
        return new Response(
          JSON.stringify({
            provider: 'Gemini',
            keyId: 'KEY_02',
            connectionStatus: 'connected',
            source: 'curated_fallback',
            models: [{ modelId: 'gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', isDefault: true }],
            discoveredAt: new Date().toISOString(),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof import('../lib/apiClient').apiFetch,
    }
  );
  assert.equal(capturedSignal, webController.signal);
  assert.equal(discovery.provider, 'Gemini');
});

test('Web server backup/restore endpoints are strictly owner-scoped and preserve other users and legacy records', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-step7-backup-'));
  try {
    configureStoragePaths(tempDir);

    // Seed an unclaimed legacy project
    const legacyProj = createEmptyProject('PROJECT_LEGACY_001', 'Legacy Project');
    fs.writeFileSync(
      path.join(tempDir, 'projects.json'),
      JSON.stringify({ active_project_id: 'PROJECT_LEGACY_001', projects: [legacyProj] }, null, 2),
      'utf-8'
    );

    const aliceStarter = listProjectsForUser('uid_alice').projects[0];
    aliceStarter.project.title = 'Alice Original Novel';
    saveProjectForUser(aliceStarter, 'uid_alice');

    const bobStarter = listProjectsForUser('uid_bob').projects[0];
    bobStarter.project.title = 'Bob Protected Novel';
    saveProjectForUser(bobStarter, 'uid_bob');

    // Create owner-scoped backup for Alice & unscoped legacy global backup
    const aliceBackup = createBackupPointForUser('uid_alice', 'alice_checkpoint');
    const unscopedBackup = createBackupPoint('legacy_global');
    assert.equal(aliceBackup.owner_uid, 'uid_alice');
    assert.equal(aliceBackup.projects_count, 1);

    // Backup visibility & storage stats isolation
    const aliceBackups = listBackupPointsForUser('uid_alice');
    const bobBackups = listBackupPointsForUser('uid_bob');
    assert.equal(aliceBackups.length, 1);
    assert.equal(aliceBackups[0].backup_id, aliceBackup.backup_id);
    assert.equal(bobBackups.length, 0);
    assert.equal(getLocalStorageStatsForUser('uid_alice').projects_count, 1);
    assert.equal(getLocalStorageStatsForUser('uid_bob').projects_count, 1);

    // Cross-user and unscoped restore MUST be forbidden
    assert.throws(
      () => restoreBackupPointForUser('uid_bob', aliceBackup.backup_id),
      /FORBIDDEN/
    );
    assert.throws(
      () => restoreBackupPointForUser('uid_alice', unscopedBackup.backup_id),
      /FORBIDDEN/
    );

    // Mutate Alice and Bob data after Alice's checkpoint
    const aliceSecond = createNewProjectForUser('uid_alice', 'Alice Post-Backup Project');
    assert.equal(listProjectsForUser('uid_alice').projects.length, 2);
    assert.ok(aliceSecond.project.project_id);

    bobStarter.project.title = 'Bob Updated Novel Must Survive';
    saveProjectForUser(bobStarter, 'uid_bob');

    // Restore Alice's checkpoint -> restores Alice's 1 project, creates pre_restore backup for Alice, preserves Bob & Legacy
    const restored = restoreBackupPointForUser('uid_alice', aliceBackup.backup_id);
    assert.equal(restored.restored, true);
    assert.equal(restored.projects_count, 1);

    const aliceAfter = listProjectsForUser('uid_alice');
    assert.equal(aliceAfter.projects.length, 1);
    assert.equal(aliceAfter.projects[0].project.title, 'Alice Original Novel');
    assert.equal(
      listBackupPointsForUser('uid_alice').some((b) => b.label === 'pre_restore'),
      true
    );

    const bobAfter = listProjectsForUser('uid_bob');
    assert.equal(bobAfter.projects.length, 1);
    assert.equal(bobAfter.projects[0].project.title, 'Bob Updated Novel Must Survive');

    const rawDb = JSON.parse(fs.readFileSync(path.join(tempDir, 'projects.json'), 'utf-8')) as {
      projects: Array<{ project: { project_id: string }; owner_uid?: string | null }>;
    };
    assert.equal(
      rawDb.projects.some((p) => p.project.project_id === 'PROJECT_LEGACY_001' && !p.owner_uid),
      true
    );
  } finally {
    configureStoragePaths(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Web animation reference library is strictly owner-scoped and preserves other users uploaded files on reset', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-step7-refs-'));
  try {
    configureReferenceStorageDir(tempDir);

    // Seed an unclaimed legacy flat library with an image file to ensure it is not leaked to new users
    const legacyImg = storeOriginalReferenceImageBuffer({
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
      originalFilename: 'legacy.jpg',
      mimeType: 'image/jpeg',
      sourceKind: 'user_upload',
      indexHint: 1,
    });
    const legacyLib = createEmptyAnimationReferenceLibrary();
    legacyLib.unassigned_images.push({
      image: legacyImg.record,
      analysis: {
        image_id: legacyImg.record.image_id,
        usable: true,
        unusable_reason: null,
        primary_prediction: 'Traditional 2D Animation',
        confidence_score: 90,
        candidate_rankings: [],
        visual_characteristics: [],
        classification_explanation: 'Legacy',
        custom_style_label: null,
        style_profile: {
          artAndRenderingStyle: '2D',
          lineArtAndOutline: 'Ink',
          colorPalette: 'Warm',
          lightingAndShading: 'Cel',
          textureAndMaterial: 'Paper',
          characterDesign: 'Classic',
          dimensionalityAndDepth: 'Flat',
          animationCharacteristics: '24fps',
        },
        is_ambiguous: false,
        ambiguity_notes: null,
      },
      status: 'Needs Review',
      reason: 'Legacy test',
    });
    legacyLib.usable_image_count = 1;
    legacyLib.total_uploaded_count = 1;
    fs.writeFileSync(path.join(tempDir, 'animation_references.json'), JSON.stringify(legacyLib, null, 2), 'utf-8');

    // Empty UID is rejected
    assert.throws(() => readAnimationReferenceLibraryForUser(''), /Authenticated user UID/);

    // Alice starts with clean isolated library (does NOT see legacy uploads)
    const aliceInitial = readAnimationReferenceLibraryForUser('uid_alice');
    assert.equal(aliceInitial.usable_image_count, 0);
    assert.equal(aliceInitial.unassigned_images.length, 0);

    // Alice stores and assigns her own image
    const aliceImg = storeOriginalReferenceImageBuffer({
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      originalFilename: 'alice_ref.png',
      mimeType: 'image/png',
      sourceKind: 'user_upload',
      indexHint: 1,
    });
    assert.equal(aliceImg.usable, true);
    aliceInitial.unassigned_images.push({
      image: aliceImg.record,
      analysis: {
        image_id: aliceImg.record.image_id,
        usable: true,
        unusable_reason: null,
        primary_prediction: '3D Animation',
        confidence_score: 96,
        candidate_rankings: [],
        visual_characteristics: ['3D CGI'],
        classification_explanation: 'Alice 3D ref',
        custom_style_label: null,
        style_profile: {
          artAndRenderingStyle: '3D',
          lineArtAndOutline: 'None',
          colorPalette: 'Cinematic',
          lightingAndShading: 'PBR',
          textureAndMaterial: 'Soft',
          characterDesign: 'Stylized',
          dimensionalityAndDepth: 'Volumetric',
          animationCharacteristics: 'Smooth',
        },
        is_ambiguous: false,
        ambiguity_notes: null,
      },
      status: 'Needs Review',
      reason: 'Uploaded',
    });
    const aliceAssigned = assignImageToAnimationSlot({
      library: aliceInitial,
      imageId: aliceImg.record.image_id,
      targetAnimationTypeId: '3D Animation',
      markApproved: true,
    });
    writeAnimationReferenceLibraryForUser('uid_alice', aliceAssigned);

    // Bob sees an empty isolated library, not Alice's uploaded reference
    const bobInitial = readAnimationReferenceLibraryForUser('uid_bob');
    const bob3dSlot = bobInitial.slots.find((s) => s.animation_type_id === '3D Animation');
    assert.equal(bob3dSlot?.assigned_image ?? null, null);

    // Bob resets his library -> Alice's library and uploaded PNG on disk MUST remain intact
    writeAnimationReferenceLibraryForUser('uid_bob', createEmptyAnimationReferenceLibrary());

    const aliceAfterBobReset = readAnimationReferenceLibraryForUser('uid_alice');
    const alice3dSlot = aliceAfterBobReset.slots.find((s) => s.animation_type_id === '3D Animation');
    assert.equal(alice3dSlot?.assigned_image?.stored_filename, aliceImg.record.stored_filename);
    assert.ok(getReferenceFileAbsolutePath(aliceImg.record.stored_filename));
    assert.ok(getReferenceFileAbsolutePath(legacyImg.record.stored_filename));
  } finally {
    configureReferenceStorageDir(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('ProjectSettingsPanel triggers onBeforeRestoreBackup synchronously before backup restore mutation', () => {
  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ProjectSettingsPanel.tsx'),
    'utf8'
  );
  const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  const handlerMatch = settingsSrc.match(
    /const handleConfirmRestoreBackup[\s\S]*?onRestoreBackupDatabase\(/
  );
  assert.ok(handlerMatch, 'handleConfirmRestoreBackup must exist');
  const block = handlerMatch[0];
  const beforeIdx = block.indexOf('onBeforeRestoreBackup?.()');
  const nativeRestoreIdx = block.indexOf('nativeRestoreBackup(');
  assert.ok(beforeIdx >= 0 && nativeRestoreIdx > beforeIdx);
  assert.match(appSrc, /onBeforeRestoreBackup=\{abortAllInFlightAi\}/);
});
