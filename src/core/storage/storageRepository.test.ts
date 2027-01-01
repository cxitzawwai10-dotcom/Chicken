import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyAnimationReferenceLibrary } from '../animationReferenceClassifier';
import { createEmptyProject } from '../studioEngine';
import { buildBlueprintFromProjectFields } from '../blueprintEngine';
import { BlueprintReferenceIntegrityError } from '../blueprintReferenceIntegrity';
import { BlueprintSchemaValidationError } from '../blueprintSchemaValidation';
import type { ChapterRecord, PartRecord, SceneRecord, ShotRecord } from '../types';
import {
  canonicalJsonStringify,
  computeCanonicalNovelDigest,
  computeSha256Hex,
  sealBackupEnvelope,
  verifyBackupEnvelope,
  verifySha256Hex,
} from './integrity';
import { WebIndexedDbRepository } from './WebIndexedDbRepository';
import { validateHookBankRecord } from './StorageRepository';
import type { HookBankRecord } from './StorageRepository';
import { computeLegacyNovelChaptersDigest } from '../twoStageProcess';

// ============================================================================
// MINIMAL IN-MEMORY IDBFactory HARNESS FOR DETERMINISTIC UNIT TESTS
// ============================================================================

interface FakeStoreSpec {
  keyPath: string | string[];
  indexes: Map<string, string>;
  rows: Map<string, Record<string, unknown>>;
}

interface FakeDatabaseRecord {
  version: number;
  stores: Map<string, FakeStoreSpec>;
}

function fakeStoreKey(record: Record<string, unknown>, keyPath: string | string[]): string {
  return Array.isArray(keyPath) ? JSON.stringify(keyPath.map((field) => record[field])) : String(record[keyPath]);
}

function fakeIdbKey(key: IDBValidKey): string {
  return Array.isArray(key) ? JSON.stringify(key) : String(key);
}

function createFakeIndexedDbFactory(): {
  factory: IDBFactory;
  inspectRawStore: (dbName: string, storeName: string) => Array<Record<string, unknown>>;
  inspectStoreSchema: (dbName: string, storeName: string) => { keyPath: string | string[]; indexes: Record<string, string> } | null;
  seedV1Store: (
    dbName: string,
    storeSpecs: Array<{
      name: string;
      keyPath: string | string[];
      indexes?: Record<string, string>;
      rows?: Array<Record<string, unknown>>;
    }>,
    version?: number
  ) => void;
} {
  const databases = new Map<string, FakeDatabaseRecord>();

  function createStoreWrapper(
    spec: FakeStoreSpec,
    txRollbackLog: Array<() => void>,
    enqueueSuccess: (req: { result: unknown; onsuccess: ((ev: Event) => void) | null }, result: unknown) => void
  ) {
    const makeRequest = <T>(compute: () => T) => {
      const req: {
        result: T | undefined;
        error: DOMException | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        result: undefined,
        error: null,
        onsuccess: null,
        onerror: null,
      };
      const value = compute();
      enqueueSuccess(req as { result: unknown; onsuccess: ((ev: Event) => void) | null }, value);
      return req as unknown as IDBRequest<T>;
    };

    const wrapper = {
      get indexNames() {
        return {
          contains: (name: string) => spec.indexes.has(name),
        };
      },
      createIndex(name: string, keyPath: string) {
        spec.indexes.set(name, keyPath);
        return {} as IDBIndex;
      },
      get(key: IDBValidKey) {
        return makeRequest(() => {
          const hit = spec.rows.get(fakeIdbKey(key));
          return hit ? structuredClone(hit) : undefined;
        });
      },
      getAll(filterValue?: string) {
        return makeRequest(() => {
          const values = Array.from(spec.rows.values());
          if (filterValue === undefined) {
            return values.map((v) => structuredClone(v));
          }
          return values
            .filter((v) => typeof spec.keyPath === 'string' && v[spec.keyPath] === filterValue)
            .map((v) => structuredClone(v));
        });
      },
      put(value: Record<string, unknown>) {
        const cloned = structuredClone(value);
        const key = fakeStoreKey(cloned, spec.keyPath);
        const hadPrev = spec.rows.has(key);
        const prev = hadPrev ? structuredClone(spec.rows.get(key)) : undefined;
        txRollbackLog.push(() => {
          if (hadPrev && prev) {
            spec.rows.set(key, prev);
          } else {
            spec.rows.delete(key);
          }
        });
        spec.rows.set(key, cloned);
        return makeRequest(() => key);
      },
      delete(key: IDBValidKey) {
        const k = fakeIdbKey(key);
        const hadPrev = spec.rows.has(k);
        const prev = hadPrev ? structuredClone(spec.rows.get(k)) : undefined;
        txRollbackLog.push(() => {
          if (hadPrev && prev) {
            spec.rows.set(k, prev);
          }
        });
        spec.rows.delete(k);
        return makeRequest(() => undefined);
      },
      index(indexName: string) {
        const indexKey = spec.indexes.get(indexName);
        if (!indexKey) {
          throw new Error(`Missing index ${indexName}`);
        }
        return {
          getAll(queryValue?: string) {
            return makeRequest(() => {
              const all = Array.from(spec.rows.values());
              const filtered =
                queryValue === undefined
                  ? all
                  : all.filter((row) => row[indexKey] === queryValue);
              return filtered.map((r) => structuredClone(r));
            });
          },
        };
      },
    };

    return wrapper as unknown as IDBObjectStore;
  }

  function buildTx(
    dbRec: FakeDatabaseRecord,
    storeNames: string[],
    deferFinishUntilExplicit = false
  ) {
    const rollbackLog: Array<() => void> = [];
    let aborted = false;
    let completed = false;
    let pending = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleFinishCheck = () => {
      if (aborted || completed || deferFinishUntilExplicit) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        if (!aborted && !completed && pending === 0) {
          completed = true;
          tx.oncomplete?.(new Event('complete'));
        }
      }, 0);
    };

    const tx: {
      objectStore: (s: string) => IDBObjectStore;
      abort: () => void;
      oncomplete: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
      onabort: ((ev: Event) => void) | null;
      error: DOMException | null;
      flushUpgradeQueue?: (onReady: () => void) => void;
    } = {
      error: null,
      oncomplete: null,
      onerror: null,
      onabort: null,
      abort() {
        if (aborted || completed) return;
        aborted = true;
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        for (let i = rollbackLog.length - 1; i >= 0; i--) {
          rollbackLog[i]();
        }
        queueMicrotask(() => {
          tx.onabort?.(new Event('abort'));
        });
      },
      objectStore(storeName: string) {
        if (!deferFinishUntilExplicit && !storeNames.includes(storeName)) {
          throw new Error(`Store ${storeName} not in transaction scope`);
        }
        const spec = dbRec.stores.get(storeName);
        if (!spec) {
          throw new Error(`Store ${storeName} does not exist`);
        }
        return createStoreWrapper(spec, rollbackLog, (req, result) => {
          pending += 1;
          queueMicrotask(() => {
            if (aborted || completed) return;
            req.result = result;
            req.onsuccess?.(new Event('success'));
            pending -= 1;
            if (pending === 0) {
              scheduleFinishCheck();
            }
          });
        });
      },
    };

    if (deferFinishUntilExplicit) {
      tx.flushUpgradeQueue = (onReady: () => void) => {
        const waitIdle = () => {
          if (pending === 0) {
            onReady();
          } else {
            setTimeout(waitIdle, 0);
          }
        };
        setTimeout(waitIdle, 0);
      };
    } else {
      scheduleFinishCheck();
    }

    return tx;
  }

  const factory = {
    open(name: string, requestedVersion?: number) {
      const openReq: {
        result: IDBDatabase | undefined;
        transaction: IDBTransaction | null;
        error: DOMException | null;
        onupgradeneeded: ((ev: IDBVersionChangeEvent) => void) | null;
        onsuccess: ((ev: Event) => void) | null;
        onerror: ((ev: Event) => void) | null;
      } = {
        result: undefined,
        transaction: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
      };

      queueMicrotask(() => {
        let dbRec = databases.get(name);
        const isNew = !dbRec;
        if (!dbRec) {
          dbRec = { version: 0, stores: new Map() };
          databases.set(name, dbRec);
        }
        const oldVersion = dbRec.version;
        const targetVersion = requestedVersion ?? (oldVersion || 1);
        const needsUpgrade = isNew || targetVersion > oldVersion;
        const upgradeTx = needsUpgrade
          ? buildTx(dbRec, Array.from(dbRec.stores.keys()), true)
          : null;

        const db = {
          get objectStoreNames() {
            const names = Array.from(dbRec!.stores.keys());
            return {
              contains: (storeName: string) => dbRec!.stores.has(storeName),
              length: names.length,
            };
          },
          createObjectStore(storeName: string, opts: { keyPath: string | string[] }) {
            const spec: FakeStoreSpec = {
              keyPath: opts.keyPath,
              indexes: new Map(),
              rows: new Map(),
            };
            dbRec!.stores.set(storeName, spec);
            return createStoreWrapper(spec, [], () => {});
          },
          deleteObjectStore(storeName: string) {
            dbRec!.stores.delete(storeName);
          },
          transaction(storeNames: string[], _mode?: IDBTransactionMode) {
            return buildTx(dbRec!, storeNames, false) as unknown as IDBTransaction;
          },
          close() {},
          onversionchange: null,
        } as unknown as IDBDatabase;

        openReq.result = db;
        openReq.transaction = upgradeTx as unknown as IDBTransaction | null;

        if (needsUpgrade && upgradeTx) {
          dbRec.version = targetVersion;
          const ev = Object.assign(new Event('upgradeneeded'), {
            oldVersion,
            newVersion: targetVersion,
          }) as IDBVersionChangeEvent;
          openReq.onupgradeneeded?.(ev);
          upgradeTx.flushUpgradeQueue!(() => {
            openReq.transaction = null;
            openReq.onsuccess?.(new Event('success'));
          });
        } else {
          openReq.onsuccess?.(new Event('success'));
        }
      });

      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  return {
    factory,
    inspectRawStore(dbName: string, storeName: string) {
      const store = databases.get(dbName)?.stores.get(storeName);
      return store ? Array.from(store.rows.values()).map((r) => structuredClone(r)) : [];
    },
    inspectStoreSchema(dbName: string, storeName: string) {
      const store = databases.get(dbName)?.stores.get(storeName);
      return store ? {
        keyPath: Array.isArray(store.keyPath) ? [...store.keyPath] : store.keyPath,
        indexes: Object.fromEntries(store.indexes),
      } : null;
    },
    seedV1Store(dbName, storeSpecs, version = 1) {
      const stores = new Map<string, FakeStoreSpec>();
      for (const s of storeSpecs) {
        const rows = new Map<string, Record<string, unknown>>();
        for (const r of s.rows ?? []) {
          rows.set(fakeStoreKey(r, s.keyPath), structuredClone(r));
        }
        stores.set(s.name, {
          keyPath: s.keyPath,
          indexes: new Map(Object.entries(s.indexes ?? {})),
          rows,
        });
      }
      databases.set(dbName, { version, stores });
    },
  };
}

function makeSamplePart(chapterId: string, partNum: number, text: string): PartRecord {
  return {
    part_id: `${chapterId}_PART_${String(partNum).padStart(3, '0')}`,
    part_number: partNum,
    title: `အပိုင်း ${partNum}`,
    narrative_objective: 'ဇာတ်လမ်းအဖွင့်',
    version_id: `VER_00${partNum}`,
    version_number: 1,
    status: 'approved',
    approval_status: 'approved',
    novel_text: text,
    opening_state: 'မနက်ခင်း',
    ending_state: 'ညနေခင်း',
    part_summary: 'အကျဉ်းချုပ်',
    estimated_length: '500 words',
    continuity_report: { status: 'passed', checked_at: '2026-11-27T00:00:00.000Z', issues: [] },
    quality_report: {
      score: 92,
      status: 'evaluated',
      overall_result: 'GOOD',
      strengths: ['စာသားကောင်း'],
      weaknesses: [],
      required_corrections: [],
      optional_improvements: [],
    },
    memory_update_proposal: {
      new_facts: [],
      character_changes: [],
      timeline_events: [],
      plot_thread_changes: [],
      location_changes: [],
      object_changes: [],
    },
    approved_at: '2026-11-27T00:00:00.000Z',
    versions: [],
  };
}

function makeSampleProject(projectId: string, ownerUid: string, title: string) {
  const proj = createEmptyProject(projectId);
  proj.owner_uid = ownerUid;
  proj.project.title = title;

  const ch: ChapterRecord = {
    chapter_id: 'CH_001',
    chapter_number: 1,
    title: 'အခန်း ၁ — မိုးစက်များ',
    objective: 'ဇာတ်ကောင်မိတ်ဆက်',
    status: 'completed',
    approval_status: 'approved',
    parts: [makeSamplePart('CH_001', 1, 'ရန်ကုန်မြို့၏ မိုးရေထဲတွင် သူမ ရပ်နေခဲ့သည်။')],
    chapter_summary: 'မိုးရွာသောနေ့ တွေ့ဆုံမှု',
    chapter_ending: 'တံခါးဖွင့်သံ',
    approved_version_id: 'VER_001',
    approved_at: '2026-11-27T00:00:00.000Z',
  };

  const scene: SceneRecord = {
    scene_id: 'SCN_001',
    scene_number: 1,
    source_chapter_id: 'CH_001',
    source_part_id: 'CH_001_PART_001',
    scene_title: 'မိုးထဲက လမ်းဆုံ',
    location: 'ရန်ကုန်လမ်းမ',
    interior_or_exterior: 'EXT',
    day_or_night: 'DAY',
    characters: ['မေသူ'],
    action: 'မိုးရေထဲ လမ်းလျှောက်လာသည်။',
    dialogue: [],
    emotional_tone: 'melancholic',
    scene_description: 'Rainy street',
    approval_status: 'approved',
    created_at: '2026-11-27T00:00:00.000Z',
    updated_at: '2026-11-27T00:00:00.000Z',
  };

  const shot: ShotRecord = {
    shot_id: 'SHOT_001',
    scene_id: 'SCN_001',
    shot_number: 1,
    shot_duration: '4s',
    shot_type: 'Wide Shot',
    camera_angle: 'Eye Level',
    camera_movement: 'Slow Push In',
    lens: '35mm',
    composition: 'Rule of thirds',
    character_position: 'Center left',
    character_action: 'Standing in rain',
    facial_expression: 'Pensive',
    environment: 'Wet asphalt street',
    lighting: 'Overcast soft light',
    color_palette: 'Cool slate blue',
    first_frame_prompt: 'First frame prompt',
    last_frame_prompt: 'Last frame prompt',
    motion_prompt: 'Motion prompt',
    dialogue: '',
    voice_direction: '',
    sound_effects: 'Raindrops',
    ambient_sound: 'City traffic hum',
    background_music: 'Soft piano',
    negative_prompt: '',
    continuity_notes: 'Wet coat',
    updated_at: '2026-11-27T00:00:00.000Z',
  };

  proj.chapters = [ch];
  proj.scenes = [scene];
  proj.shots = [shot];
  return proj;
}

function makeCheckpointRecord(
  ownerUid: string,
  projectId: string,
  checkpointId: string,
  storyTitle: string,
  updatedAt = '2026-11-27T01:00:00.000Z'
) {
  return {
    checkpoint_id: checkpointId,
    project_id: projectId,
    owner_uid: ownerUid,
    process_kind: 'process_01' as const,
    status: 'PAUSED' as const,
    novel_snapshot_digest: 'DIG_12345678_42',
    checkpoint: {
      checkpoint_id: checkpointId,
      saved_at: updatedAt,
      paused_at: updatedAt,
      cancelled_at: null,
      progress_percent: 45,
      current_stage_id: 'generating_novel' as const,
      current_stage_number: 4,
      current_stage_label: 'Generating Novel',
      current_shot_number: null,
      current_shot_id: null,
      current_task: 'CH_001_PART_002',
      last_completed_stage_id: 'building_story_structure' as const,
      last_completed_stage_number: 3,
      last_completed_stage_label: 'Structure',
      completed_stage_ids: [
        'analyzing_user_input' as const,
        'developing_story_concept' as const,
        'building_story_structure' as const,
      ],
      completed_part_keys: ['CH_001_PART_001'],
      completed_screenplay_chapter_ids: [],
      completed_shot_scene_ids: [],
      completed_first_frame_shot_ids: [],
      completed_last_frame_shot_ids: [],
      completed_motion_shot_ids: [],
      chapters_count: 1,
      scenes_count: 1,
      shots_count: 1,
      generated_prompts_count: 1,
      story_title: storyTitle,
      prompt_snapshots: [],
    },
    updated_at: updatedAt,
  };
}

test('integrity helpers produce deterministic SHA-256 digests and preserve FNV-1a snapshot compatibility', async () => {
  const burmeseText = 'မိုးရွာနေသော ညနေခင်းတစ်ခုတွင် ဇာတ်လမ်းစတင်သည်။';
  const digestA = await computeSha256Hex(burmeseText);
  const digestB = await computeSha256Hex(burmeseText);
  assert.equal(digestA, digestB);
  assert.match(digestA, /^[a-f0-9]{64}$/);
  assert.equal(await verifySha256Hex(burmeseText, digestA), true);
  assert.equal(await verifySha256Hex(`${burmeseText}!`, digestA), false);

  assert.equal(
    canonicalJsonStringify({ b: 2, a: { d: 4, c: 3 } }),
    canonicalJsonStringify({ a: { c: 3, d: 4 }, b: 2 })
  );

  const chapterDigestInput = [
    { chapter_id: 'CH_001', title: 'အခန်း ၁', compiled_text: burmeseText },
  ];
  assert.match(computeCanonicalNovelDigest(chapterDigestInput), /^sha256:[a-f0-9]{64}$/);
  const fnv = computeLegacyNovelChaptersDigest(chapterDigestInput);
  assert.match(fnv, /^DIG_[a-f0-9]{8}_\d+$/);

  const proj = makeSampleProject('PROJECT_001', 'uid_alpha', 'မိုးစက်ပုံပြင်');
  const envelope = await sealBackupEnvelope({
    backup_id: 'BKP_001',
    owner_uid: 'uid_alpha',
    label: 'test',
    created_at: '2026-11-27T00:00:00.000Z',
    projects: [proj],
    payload: { active_project_id: 'PROJECT_001', projects: [proj] },
  });

  assert.equal((await verifyBackupEnvelope(envelope, 'uid_alpha')).valid, true);
  assert.equal((await verifyBackupEnvelope(envelope, 'uid_beta')).valid, false);

  const wrongCount = structuredClone(envelope);
  wrongCount.projects_count += 1;
  const countCheck = await verifyBackupEnvelope(wrongCount, 'uid_alpha');
  assert.equal(countCheck.valid, false);
  assert.match(countCheck.reason ?? '', /projects_count/);

  const wrongCompatDigest = structuredClone(envelope);
  wrongCompatDigest.fnv1a_compat_digest = 'DIG_00000000_0';
  const compatCheck = await verifyBackupEnvelope(wrongCompatDigest, 'uid_alpha');
  assert.equal(compatCheck.valid, false);
  assert.match(compatCheck.reason ?? '', /FNV-1a/);

  const missingOwner = structuredClone(envelope);
  missingOwner.payload.projects[0].owner_uid = '';
  const ownerCheck = await verifyBackupEnvelope(missingOwner, 'uid_alpha');
  assert.equal(ownerCheck.valid, false);
  assert.match(ownerCheck.reason ?? '', /owner_uid/);

  const invalidTimestamp = structuredClone(envelope);
  invalidTimestamp.created_at = 'not-a-date';
  const timestampCheck = await verifyBackupEnvelope(invalidTimestamp, 'uid_alpha');
  assert.equal(timestampCheck.valid, false);
  assert.match(timestampCheck.reason ?? '', /metadata/);

  const tampered = structuredClone(envelope);
  tampered.payload.projects[0].project.title = 'ပြောင်းလဲထားသော ခေါင်းစဉ်';
  const tamperedCheck = await verifyBackupEnvelope(tampered, 'uid_alpha');
  assert.equal(tamperedCheck.valid, false);
  assert.match(tamperedCheck.reason ?? '', /SHA-256/);
});

test('WebIndexedDbRepository stores normalized child records without duplicating blobs and isolates accounts', async () => {
  const dbName = 'test_norm_db';
  const { factory, inspectRawStore } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });

  const projAlice = makeSampleProject('PROJECT_A', 'uid_alice', 'Alice Novel');
  const projBob = makeSampleProject('PROJECT_B', 'uid_bob', 'Bob Novel');

  await repo.saveProjectAtomic('uid_alice', projAlice);
  await repo.saveProjectAtomic('uid_bob', projBob);

  // Confirm root projects store holds NO duplicate chapters/scenes/shots arrays
  const rawRoots = inspectRawStore(dbName, 'projects');
  assert.equal(rawRoots.length, 2);
  for (const row of rawRoots) {
    const rootPayload = row.root_payload as Record<string, unknown>;
    assert.equal('chapters' in rootPayload, false);
    assert.equal('scenes' in rootPayload, false);
    assert.equal('shots' in rootPayload, false);
  }

  // Confirm account isolation
  const aliceProjects = await repo.listProjects('uid_alice');
  assert.equal(aliceProjects.length, 1);
  assert.equal(aliceProjects[0].project.title, 'Alice Novel');
  assert.equal(aliceProjects[0].chapters[0].parts[0].novel_text, projAlice.chapters[0].parts[0].novel_text);
  assert.equal(aliceProjects[0].scenes.length, 1);
  assert.equal(aliceProjects[0].shots.length, 1);

  assert.equal(await repo.getProject('uid_bob', 'PROJECT_A'), null);
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bob', projAlice),
    /belongs to another account/
  );

  // Incremental atomic part save preserves parent & updates child cleanly
  const part2 = makeSamplePart('CH_001', 2, 'အပိုင်း ၂ — ညဉ့်နက်ချိန်');
  await repo.saveChapterPartAtomic('uid_alice', 'PROJECT_A', 'CH_001', part2);
  const updatedAlice = await repo.getProject('uid_alice', 'PROJECT_A');
  assert.equal(updatedAlice?.chapters[0].parts.length, 2);
  assert.equal(updatedAlice?.chapters[0].parts[1].part_id, 'CH_001_PART_002');

  // Workspace state & Animation Reference Library are strictly owner-scoped
  await repo.saveWorkspaceState({
    owner_uid: 'uid_alice',
    active_project_id: 'PROJECT_A',
    active_key_id: 'KEY_ALICE_1',
    active_model_id: 'gemini-2.5-pro',
    ui_preferences: { theme: 'dark' },
    updated_at: '2026-11-27T01:00:00.000Z',
  });
  assert.equal(await repo.getWorkspaceState('uid_bob'), null);
  assert.equal((await repo.getWorkspaceState('uid_alice'))?.active_key_id, 'KEY_ALICE_1');

  const aliceLib = createEmptyAnimationReferenceLibrary();
  aliceLib.model_used = 'gemini-2.5-flash';
  await repo.saveAnimationReferenceLibrary('uid_alice', aliceLib);
  assert.equal((await repo.getAnimationReferenceLibrary('uid_alice'))?.model_used, 'gemini-2.5-flash');
  assert.equal(await repo.getAnimationReferenceLibrary('uid_bob'), null);

  await repo.close();
});

test('Section A isolation: composite keys prevent same project_id/child/checkpoint/snapshot collisions across accounts and account switching', async () => {
  const dbName = 'test_cross_account_collision_db';
  const { factory, inspectRawStore } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });

  // Both Alice and Bob create PROJECT_001 with identical CH_001, SCN_001, SHOT_001
  const aliceProj = makeSampleProject('PROJECT_001', 'uid_alice', 'Alice Storm Novel');
  const bobProj = makeSampleProject('PROJECT_001', 'uid_bob', 'Bob Moonlight Novel');
  bobProj.chapters[0].parts[0].novel_text = 'Bob unique Burmese prose';
  bobProj.shots[0].motion_prompt = 'Bob motion prompt';

  await repo.saveProjectAtomic('uid_alice', aliceProj);
  await repo.saveProjectAtomic('uid_bob', bobProj);

  // Account switching sees only each owner's data for PROJECT_001
  const aliceLoaded = await repo.getProject('uid_alice', 'PROJECT_001');
  const bobLoaded = await repo.getProject('uid_bob', 'PROJECT_001');
  assert.equal(aliceLoaded?.project.title, 'Alice Storm Novel');
  assert.equal(bobLoaded?.project.title, 'Bob Moonlight Novel');
  assert.equal(aliceLoaded?.chapters[0].parts[0].novel_text, aliceProj.chapters[0].parts[0].novel_text);
  assert.equal(bobLoaded?.chapters[0].parts[0].novel_text, 'Bob unique Burmese prose');
  assert.equal(bobLoaded?.shots[0].motion_prompt, 'Bob motion prompt');

  // Same checkpoint_id, snapshot_id, and telemetry event_id across Alice and Bob do not collide
  await repo.saveCheckpoint(makeCheckpointRecord('uid_alice', 'PROJECT_001', 'CP_001', 'Alice Storm Novel'));
  await repo.saveCheckpoint(makeCheckpointRecord('uid_bob', 'PROJECT_001', 'CP_001', 'Bob Moonlight Novel'));

  await repo.saveRevisionSnapshot({
    snapshot_id: 'SNAP_001',
    project_id: 'PROJECT_001',
    owner_uid: 'uid_alice',
    kind: 'revision',
    fnv1a_digest: 'DIG_A',
    sha256_digest: 'a'.repeat(64),
    payload: { owner: 'alice' },
    created_at: '2026-11-27T01:00:00.000Z',
  });
  await repo.saveRevisionSnapshot({
    snapshot_id: 'SNAP_001',
    project_id: 'PROJECT_001',
    owner_uid: 'uid_bob',
    kind: 'revision',
    fnv1a_digest: 'DIG_B',
    sha256_digest: 'b'.repeat(64),
    payload: { owner: 'bob' },
    created_at: '2026-11-27T01:05:00.000Z',
  });

  await repo.appendTelemetryEvent({
    event_id: 'EVT_001',
    owner_uid: 'uid_alice',
    project_id: 'PROJECT_001',
    category: 'generation',
    payload: { owner: 'alice' },
    created_at: '2026-11-27T01:00:00.000Z',
  });
  await repo.appendTelemetryEvent({
    event_id: 'EVT_001',
    owner_uid: 'uid_bob',
    project_id: 'PROJECT_001',
    category: 'generation',
    payload: { owner: 'bob' },
    created_at: '2026-11-27T01:01:00.000Z',
  });

  const aliceCp = await repo.getLatestCheckpoint('uid_alice', 'PROJECT_001', 'process_01');
  const bobCp = await repo.getLatestCheckpoint('uid_bob', 'PROJECT_001', 'process_01');
  assert.equal(aliceCp?.checkpoint.story_title, 'Alice Storm Novel');
  assert.equal(bobCp?.checkpoint.story_title, 'Bob Moonlight Novel');

  const aliceSnaps = await repo.listRevisionSnapshots('uid_alice', 'PROJECT_001');
  const bobSnaps = await repo.listRevisionSnapshots('uid_bob', 'PROJECT_001');
  assert.equal((aliceSnaps[0].payload as { owner: string }).owner, 'alice');
  assert.equal((bobSnaps[0].payload as { owner: string }).owner, 'bob');

  const aliceStats = await repo.getStorageStats('uid_alice');
  const bobStats = await repo.getStorageStats('uid_bob');
  assert.equal(aliceStats.projects_count, 1);
  assert.equal(aliceStats.checkpoints_count, 1);
  assert.equal(bobStats.projects_count, 1);
  assert.equal(bobStats.checkpoints_count, 1);

  // saveCheckpoint, saveRevisionSnapshot, and appendTelemetryEvent reject unowned projects
  const aliceOnlyProj = makeSampleProject('PROJECT_ALICE_ONLY', 'uid_alice', 'Secret Alice Project');
  await repo.saveProjectAtomic('uid_alice', aliceOnlyProj);
  // SQL-04: a foreign owner payload cannot overwrite an existing owner's local project.
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bob', aliceOnlyProj),
    /belongs to another account/
  );

  await assert.rejects(
    () => repo.saveCheckpoint(makeCheckpointRecord('uid_bob', 'PROJECT_ALICE_ONLY', 'CP_HIJACK', 'Hijack')),
    /not owned by the active account/
  );
  await assert.rejects(
    () =>
      repo.saveRevisionSnapshot({
        snapshot_id: 'SNAP_HIJACK',
        project_id: 'PROJECT_ALICE_ONLY',
        owner_uid: 'uid_bob',
        kind: 'revision',
        fnv1a_digest: null,
        sha256_digest: 'c'.repeat(64),
        payload: {},
        created_at: '2026-11-27T02:00:00.000Z',
      }),
    /not owned by the active account/
  );
  await assert.rejects(
    () =>
      repo.appendTelemetryEvent({
        event_id: 'EVT_HIJACK',
        owner_uid: 'uid_bob',
        project_id: 'PROJECT_ALICE_ONLY',
        category: 'audit',
        payload: {},
        created_at: '2026-11-27T02:00:00.000Z',
      }),
    /not owned by the active account/
  );

  // Deleting Alice's PROJECT_001 leaves Bob's PROJECT_001 and all Bob child rows intact
  assert.equal(await repo.deleteProject('uid_alice', 'PROJECT_001'), true);
  assert.equal(await repo.getProject('uid_alice', 'PROJECT_001'), null);
  assert.equal((await repo.getProject('uid_bob', 'PROJECT_001'))?.project.title, 'Bob Moonlight Novel');
  assert.equal((await repo.listCheckpoints('uid_bob', 'PROJECT_001')).length, 1);
  assert.equal((await repo.listRevisionSnapshots('uid_bob', 'PROJECT_001')).length, 1);
  assert.equal(inspectRawStore(dbName, 'projects').filter((r) => r.owner_uid === 'uid_bob').length, 1);

  await repo.close();
});

test('WebIndexedDbRepository handles checkpoints, SHA-256 backup restore with pre_restore snapshot, stale cleanup, and cascading delete', async () => {
  const dbName = 'test_backup_db';
  const { factory, inspectRawStore } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });

  const proj = makeSampleProject('PROJECT_001', 'uid_creator', 'Original Title');
  await repo.saveProjectAtomic('uid_creator', proj);
  await repo.saveCheckpoint(
    makeCheckpointRecord('uid_creator', 'PROJECT_001', 'CP_001', 'Original Title')
  );
  await repo.saveRevisionSnapshot({
    snapshot_id: 'SNAP_001',
    project_id: 'PROJECT_001',
    owner_uid: 'uid_creator',
    kind: 'approved_novel_snapshot',
    fnv1a_digest: 'DIG_ORIG',
    sha256_digest: '1'.repeat(64),
    payload: { version: 1 },
    created_at: '2026-11-27T01:00:00.000Z',
  });

  // Seed another owner's project + checkpoint to ensure restore never touches it
  const otherProj = makeSampleProject('PROJECT_002', 'uid_other', 'Other User Project');
  await repo.saveProjectAtomic('uid_other', otherProj);
  await repo.saveCheckpoint(
    makeCheckpointRecord('uid_other', 'PROJECT_002', 'CP_OTHER', 'Other User Project')
  );

  const latestCp = await repo.getLatestCheckpoint('uid_creator', 'PROJECT_001', 'process_01');
  assert.equal(latestCp?.status, 'PAUSED');
  assert.deepEqual(latestCp?.checkpoint.completed_part_keys, ['CH_001_PART_001']);

  const backup = await repo.createBackup('uid_creator', 'before_edit');
  assert.match(backup.sha256_digest, /^[a-f0-9]{64}$/);
  assert.equal(backup.projects_count, 1);

  // Create a second project + checkpoint + revision snapshot AFTER backup (absent from backup)
  const proj2 = makeSampleProject('PROJECT_002', 'uid_creator', 'Ephemeral Post-Backup Project');
  await repo.saveProjectAtomic('uid_creator', proj2);
  await repo.saveCheckpoint(
    makeCheckpointRecord('uid_creator', 'PROJECT_002', 'CP_ABSENT', 'Ephemeral Post-Backup Project')
  );
  await repo.saveRevisionSnapshot({
    snapshot_id: 'SNAP_ABSENT',
    project_id: 'PROJECT_002',
    owner_uid: 'uid_creator',
    kind: 'revision',
    fnv1a_digest: 'DIG_2',
    sha256_digest: '2'.repeat(64),
    payload: { temp: true },
    created_at: '2026-11-27T01:30:00.000Z',
  });

  // Mutate project 1 after backup
  proj.project.title = 'Modified After Backup';
  await repo.saveProjectAtomic('uid_creator', proj);
  assert.equal((await repo.getProject('uid_creator', 'PROJECT_001'))?.project.title, 'Modified After Backup');

  // Restore creates pre_restore snapshot, reverts PROJECT_001, and purges stale snapshots/checkpoints for absent PROJECT_002
  const restoreRes = await repo.restoreBackup('uid_creator', backup.backup_id);
  assert.equal(restoreRes.restored, true);
  assert.ok(restoreRes.pre_restore_backup_id);
  assert.equal((await repo.getProject('uid_creator', 'PROJECT_001'))?.project.title, 'Original Title');
  assert.equal(await repo.getProject('uid_creator', 'PROJECT_002'), null);
  assert.equal((await repo.listCheckpoints('uid_creator', 'PROJECT_002')).length, 0);
  assert.equal((await repo.listRevisionSnapshots('uid_creator', 'PROJECT_002')).length, 0);
  assert.equal((await repo.listCheckpoints('uid_creator', 'PROJECT_001')).length, 1);
  assert.equal((await repo.listRevisionSnapshots('uid_creator', 'PROJECT_001')).length, 1);

  // Other user's PROJECT_002 and checkpoint must remain untouched
  assert.equal((await repo.getProject('uid_other', 'PROJECT_002'))?.project.title, 'Other User Project');
  assert.equal((await repo.listCheckpoints('uid_other', 'PROJECT_002')).length, 1);

  const backupsAfterRestore = await repo.listBackups('uid_creator');
  assert.equal(backupsAfterRestore.length, 2);

  // A checksum-valid backup with malformed Blueprint data must fail before pre_restore or project mutation.
  const schemaBackup = await repo.createBackup('uid_creator', 'schema_invalid_restore');
  const rawSchemaBackup = inspectRawStore(dbName, 'backups').find(
    (row) => row.backup_id === schemaBackup.backup_id && row.owner_uid === 'uid_creator'
  ) as Record<string, any>;
  const schemaPayload = structuredClone(rawSchemaBackup.envelope.payload);
  const invalidBlueprint = buildBlueprintFromProjectFields(schemaPayload.projects[0]);
  (invalidBlueprint.main_story_info as unknown as Record<string, unknown>).title = 123;
  schemaPayload.projects[0].story_blueprint = invalidBlueprint;
  rawSchemaBackup.envelope = await sealBackupEnvelope({
    backup_id: schemaBackup.backup_id,
    owner_uid: 'uid_creator',
    label: rawSchemaBackup.envelope.label,
    created_at: rawSchemaBackup.envelope.created_at,
    projects: schemaPayload.projects,
    payload: schemaPayload,
  });
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(dbName, 2);
    req.onsuccess = () => {
      const tx = req.result.transaction(['backups'], 'readwrite');
      tx.objectStore('backups').put(rawSchemaBackup);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  const backupCountBeforeInvalidRestore = (await repo.listBackups('uid_creator')).length;
  await assert.rejects(
    () => repo.restoreBackup('uid_creator', schemaBackup.backup_id),
    (error: unknown) => error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID'
  );
  assert.equal((await repo.getProject('uid_creator', 'PROJECT_001'))?.project.title, 'Original Title');
  assert.equal((await repo.listBackups('uid_creator')).length, backupCountBeforeInvalidRestore);

  // Tampered backup cannot be exported or restored and leaves live project intact
  const rawBackups = inspectRawStore(dbName, 'backups');
  assert.ok(rawBackups.length >= 1);
  const targetRaw = rawBackups.find(
    (r) => r.backup_id === backup.backup_id && r.owner_uid === 'uid_creator'
  ) as {
    composite_key: string;
    backup_id: string;
    envelope: { payload: { projects: Array<{ project: { title: string } }> } };
  };
  assert.ok(targetRaw);
  // Corrupt the stored payload via a raw IDB put on the same database
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(dbName, 2);
    req.onsuccess = () => {
      const rawDb = req.result;
      const tx = rawDb.transaction(['backups'], 'readwrite');
      targetRaw.envelope.payload.projects[0].project.title = 'TAMPERED_TITLE';
      tx.objectStore('backups').put(targetRaw);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  await assert.rejects(() => repo.exportBackupPackage('uid_creator', backup.backup_id), /SHA-256/);
  await assert.rejects(() => repo.restoreBackup('uid_creator', backup.backup_id), /SHA-256/);
  assert.equal((await repo.getProject('uid_creator', 'PROJECT_001'))?.project.title, 'Original Title');

  const stats = await repo.getStorageStats('uid_creator');
  assert.equal(stats.projects_count, 1);
  assert.equal(stats.checkpoints_count, 1);

  // Delete cascades cleanly across all child stores for uid_creator without touching uid_other
  assert.equal(await repo.deleteProject('uid_creator', 'PROJECT_001'), true);
  assert.equal(
    inspectRawStore(dbName, 'chapters').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal(
    inspectRawStore(dbName, 'chapter_parts').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal(
    inspectRawStore(dbName, 'cinematic_scenes').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal(
    inspectRawStore(dbName, 'cinematic_shots').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal(
    inspectRawStore(dbName, 'process_checkpoints').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal(
    inspectRawStore(dbName, 'revision_snapshots').filter((r) => r.owner_uid === 'uid_creator').length,
    0
  );
  assert.equal((await repo.getProject('uid_other', 'PROJECT_002'))?.project.title, 'Other User Project');

  await repo.close();
});

test('WebIndexedDbRepository upgrades v1 IndexedDB schema to v2 composite keys without losing existing owner data', async () => {
  const dbName = 'test_v1_upgrade_db';
  const { factory } = createFakeIndexedDbFactory();
  const sample = makeSampleProject('PROJECT_V1', 'uid_legacy', 'Legacy V1 Story');
  const { chapters, scenes, shots, ...rootPayload } = sample;
  const { parts, ...chapterMeta } = chapters[0];

  // Seed legacy v1 database layout
  factory &&
    void 0;
  const fakeHarness = createFakeIndexedDbFactory();
  fakeHarness.seedV1Store(dbName, [
    { name: 'workspace_state', keyPath: 'owner_uid', rows: [] },
    {
      name: 'projects',
      keyPath: 'project_id',
      indexes: { by_owner: 'owner_uid' },
      rows: [
        {
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          updated_at: '2026-11-27T00:00:00.000Z',
          root_payload: rootPayload,
        },
      ],
    },
    {
      name: 'chapters',
      keyPath: 'composite_key',
      indexes: { by_project: 'project_id' },
      rows: [
        {
          composite_key: 'PROJECT_V1::CH_001',
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          chapter_id: 'CH_001',
          chapter_number: 1,
          sort_order: 0,
          chapter_meta: chapterMeta,
        },
      ],
    },
    {
      name: 'chapter_parts',
      keyPath: 'composite_key',
      indexes: { by_project: 'project_id' },
      rows: [
        {
          composite_key: 'PROJECT_V1::CH_001::CH_001_PART_001',
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          chapter_id: 'CH_001',
          part_id: 'CH_001_PART_001',
          part_number: 1,
          part: parts[0],
        },
      ],
    },
    {
      name: 'cinematic_scenes',
      keyPath: 'composite_key',
      indexes: { by_project: 'project_id' },
      rows: [
        {
          composite_key: 'PROJECT_V1::SCN_001',
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          scene_id: 'SCN_001',
          scene_number: 1,
          scene: scenes[0],
        },
      ],
    },
    {
      name: 'cinematic_shots',
      keyPath: 'composite_key',
      indexes: { by_project: 'project_id' },
      rows: [
        {
          composite_key: 'PROJECT_V1::SHOT_001',
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          scene_id: 'SCN_001',
          shot_id: 'SHOT_001',
          shot_number: 1,
          shot: shots[0],
        },
      ],
    },
    {
      name: 'revision_snapshots',
      keyPath: 'snapshot_id',
      indexes: { by_project: 'project_id' },
      rows: [
        {
          snapshot_id: 'SNAP_V1',
          project_id: 'PROJECT_V1',
          owner_uid: 'uid_legacy',
          kind: 'revision',
          fnv1a_digest: null,
          sha256_digest: '9'.repeat(64),
          payload: { ok: true },
          created_at: '2026-11-27T00:00:00.000Z',
        },
      ],
    },
    {
      name: 'process_checkpoints',
      keyPath: 'checkpoint_id',
      indexes: { by_project: 'project_id' },
      rows: [makeCheckpointRecord('uid_legacy', 'PROJECT_V1', 'CP_V1', 'Legacy V1 Story')],
    },
    { name: 'animation_references', keyPath: 'owner_uid', rows: [] },
    { name: 'backups', keyPath: 'backup_id', indexes: { by_owner: 'owner_uid' }, rows: [] },
    { name: 'telemetry_events', keyPath: 'event_id', indexes: { by_owner: 'owner_uid' }, rows: [] },
  ]);

  const repo = new WebIndexedDbRepository({ dbName, idbFactory: fakeHarness.factory });
  const loaded = await repo.getProject('uid_legacy', 'PROJECT_V1');
  assert.equal(loaded?.project.title, 'Legacy V1 Story');
  assert.equal(loaded?.chapters[0].parts[0].part_id, 'CH_001_PART_001');
  assert.equal(loaded?.scenes[0].scene_id, 'SCN_001');
  assert.equal(loaded?.shots[0].shot_id, 'SHOT_001');
  assert.equal((await repo.listCheckpoints('uid_legacy', 'PROJECT_V1')).length, 1);
  assert.equal((await repo.listRevisionSnapshots('uid_legacy', 'PROJECT_V1')).length, 1);

  // Another user can now create PROJECT_V1 post-upgrade without colliding!
  const otherV1 = makeSampleProject('PROJECT_V1', 'uid_new_user', 'New User Same ID');
  await repo.saveProjectAtomic('uid_new_user', otherV1);
  assert.equal((await repo.getProject('uid_legacy', 'PROJECT_V1'))?.project.title, 'Legacy V1 Story');
  assert.equal((await repo.getProject('uid_new_user', 'PROJECT_V1'))?.project.title, 'New User Same ID');

  await repo.close();
});

test('WebIndexedDbRepository rejects invalid Blueprint references before any project mutation', async () => {
  const dbName = 'test_blueprint_persistence_db';
  const { factory, inspectRawStore } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });

  const validProject = makeSampleProject('PROJECT_BP_VALID', 'uid_bp_web', 'Valid Blueprint');
  validProject.story_blueprint = buildBlueprintFromProjectFields(validProject);
  const saved = await repo.saveProjectAtomic('uid_bp_web', validProject);
  assert.ok(saved.story_blueprint);
  assert.equal((await repo.getProject('uid_bp_web', 'PROJECT_BP_VALID'))?.project.title, 'Valid Blueprint');

  const invalidUpdate = structuredClone(saved);
  invalidUpdate.project.title = 'Must Not Replace Existing';
  invalidUpdate.story_blueprint!.ending_architecture.final_character_states.push({
    character_id: 'CHAR_MISSING',
    character_name: 'Missing character',
    final_state: 'Invalid dangling reference',
  });
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bp_web', invalidUpdate),
    (error: unknown) => error instanceof BlueprintReferenceIntegrityError &&
      error.code === 'BLUEPRINT_REFERENCE_INTEGRITY' && error.errors.some((item) => item.includes('Ending architecture'))
  );
  const unchanged = await repo.getProject('uid_bp_web', 'PROJECT_BP_VALID');
  assert.equal(unchanged?.project.title, 'Valid Blueprint');
  assert.equal(unchanged?.story_blueprint?.ending_architecture.final_character_states.some(
    (state) => state.character_id === 'CHAR_MISSING'
  ), false);

  const invalidNew = makeSampleProject('PROJECT_BP_INVALID_NEW', 'uid_bp_web', 'Invalid New Blueprint');
  invalidNew.story_blueprint = buildBlueprintFromProjectFields(invalidNew);
  invalidNew.story_blueprint.ending_architecture.final_character_states.push({
    character_id: 'CHAR_MISSING',
    character_name: 'Missing character',
    final_state: 'Invalid dangling reference',
  });
  const beforeInvalidCreate = inspectRawStore(dbName, 'projects').length;
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bp_web', invalidNew),
    (error: unknown) => error instanceof BlueprintReferenceIntegrityError
  );
  assert.equal(await repo.getProject('uid_bp_web', 'PROJECT_BP_INVALID_NEW'), null);
  assert.equal(inspectRawStore(dbName, 'projects').length, beforeInvalidCreate);

  const invalidSchema = structuredClone(saved);
  invalidSchema.project.title = 'Schema failure must not mutate';
  (invalidSchema.story_blueprint!.main_story_info as unknown as Record<string, unknown>).title = 7;
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bp_web', invalidSchema),
    (error: unknown) => error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID'
  );
  assert.equal((await repo.getProject('uid_bp_web', 'PROJECT_BP_VALID'))?.project.title, 'Valid Blueprint');

  const invalidSchemaCreate = makeSampleProject('PROJECT_BP_SCHEMA_INVALID_NEW', 'uid_bp_web', 'Invalid Schema Create');
  invalidSchemaCreate.story_blueprint = buildBlueprintFromProjectFields(invalidSchemaCreate);
  (invalidSchemaCreate.story_blueprint.main_story_info as unknown as Record<string, unknown>).title = 123;
  const beforeSchemaCreate = inspectRawStore(dbName, 'projects').length;
  await assert.rejects(
    () => repo.saveProjectAtomic('uid_bp_web', invalidSchemaCreate),
    (error: unknown) => error instanceof BlueprintSchemaValidationError && error.code === 'BLUEPRINT_SCHEMA_INVALID'
  );
  assert.equal(await repo.getProject('uid_bp_web', 'PROJECT_BP_SCHEMA_INVALID_NEW'), null);
  assert.equal(inspectRawStore(dbName, 'projects').length, beforeSchemaCreate);

  const noBlueprint = makeSampleProject('PROJECT_NO_BP', 'uid_bp_web', 'Legacy Project Without Blueprint');
  delete noBlueprint.story_blueprint;
  await repo.saveProjectAtomic('uid_bp_web', noBlueprint);
  assert.equal((await repo.getProject('uid_bp_web', 'PROJECT_NO_BP'))?.project.title, 'Legacy Project Without Blueprint');
  assert.equal(await repo.getProject('uid_other', 'PROJECT_BP_VALID'), null);
  await repo.close();
});

test('WebIndexedDbRepository.saveProjectAtomic enforces expectedUpdatedAt optimistic concurrency and rejects tampered canon pointers atomically', async () => {
  const dbName = 'test_concurrency_db';
  const { factory } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });

  const base = makeSampleProject('PROJECT_CONC', 'uid_conc', 'မူလခေါင်းစဉ်');
  const savedV1 = await repo.saveProjectAtomic('uid_conc', base);
  const v1Timestamp = savedV1.project.updated_at!;

  // Stale expectedUpdatedAt rejects without overwriting saved state or chapters
  const staleCandidate = structuredClone(savedV1);
  staleCandidate.project.title = 'Stale Tab Write';
  await assert.rejects(
    () =>
      repo.saveProjectAtomic('uid_conc', staleCandidate, {
        expectedUpdatedAt: '2020-01-01T00:00:00.000Z',
      }),
    /modified concurrently/
  );
  const afterStale = await repo.getProject('uid_conc', 'PROJECT_CONC');
  assert.equal(afterStale?.project.title, 'မူလခေါင်းစဉ်');
  assert.equal(afterStale?.chapters.length, 1);

  // Supplying an expected version for a missing owner-scoped project fails closed.
  const missingCandidate = makeSampleProject(
    'PROJECT_MISSING_EXPECTED_VERSION',
    'uid_conc',
    'Must not be created by a stale update'
  );
  await assert.rejects(
    () =>
      repo.saveProjectAtomic('uid_conc', missingCandidate, {
        expectedUpdatedAt: v1Timestamp,
      }),
    /modified concurrently/
  );
  assert.equal(await repo.getProject('uid_conc', 'PROJECT_MISSING_EXPECTED_VERSION'), null);

  // Two writers sharing one baseline: after the first commits, the stale
  // second writer must be rejected and must not replace the winning project.
  const firstWriter = structuredClone(savedV1);
  firstWriter.project.title = 'Concurrent winner';
  const secondWriter = structuredClone(savedV1);
  secondWriter.project.title = 'Concurrent stale writer';
  const concurrentWinner = await repo.saveProjectAtomic('uid_conc', firstWriter, {
    expectedUpdatedAt: v1Timestamp,
  });
  await assert.rejects(
    () =>
      repo.saveProjectAtomic('uid_conc', secondWriter, {
        expectedUpdatedAt: v1Timestamp,
      }),
    /modified concurrently/
  );
  assert.equal(
    (await repo.getProject('uid_conc', 'PROJECT_CONC'))?.project.title,
    'Concurrent winner'
  );
  assert.notEqual(concurrentWinner.project.updated_at, v1Timestamp);

  // Tampered approved canon pointer rejects before modifying DB
  const tamperedCandidate = structuredClone(concurrentWinner);
  tamperedCandidate.project.title = 'Tampered Write';
  tamperedCandidate.story_blueprint = {
    ...tamperedCandidate.story_blueprint!,
    status: 'approved',
    migration_review_required: false,
    approved_version_id: 'BVER_MISSING',
    approved_version_number: 1,
    approved_content_hash: 'bad_hash',
  };
  await assert.rejects(
    () =>
      repo.saveProjectAtomic('uid_conc', tamperedCandidate, {
        expectedUpdatedAt: concurrentWinner.project.updated_at!,
      }),
    /integrity|missing/i
  );
  const afterTamper = await repo.getProject('uid_conc', 'PROJECT_CONC');
  assert.equal(afterTamper?.project.title, 'Concurrent winner');

  // Matching expectedUpdatedAt succeeds cleanly and advances the version token.
  const validNext = structuredClone(concurrentWinner);
  validNext.project.title = 'နောက်ဆုံးအတည်ပြုခေါင်းစဉ်';
  const savedV2 = await repo.saveProjectAtomic('uid_conc', validNext, {
    expectedUpdatedAt: concurrentWinner.project.updated_at!,
  });
  assert.equal(savedV2.project.title, 'နောက်ဆုံးအတည်ပြုခေါင်းစဉ်');
  assert.notEqual(savedV2.project.updated_at, concurrentWinner.project.updated_at);
  assert.equal((await repo.getProject('uid_conc', 'PROJECT_CONC'))?.project.title, 'နောက်ဆုံးအတည်ပြုခေါင်းစဉ်');

  await repo.close();
});



function makeHookBankFixture(
  ownerUid: string,
  hookId: string,
  createdAt = '2026-12-30T10:00:00.000Z',
  sourceProjectId: string | null = null,
): HookBankRecord {
  return {
    owner_uid: ownerUid,
    hook_id: hookId,
    hook: {
      id: 'H1',
      title: 'The Rain Archive',
      genre: 'Mystery',
      location: 'Mandalay',
      protagonist_name: 'Mya',
      hook: 'Mya must cross the flooded market before the evidence disappears.',
    },
    status: 'saved',
    source_project_id: sourceProjectId,
    used_project_ids: [],
    target_chapters: 8,
    user_hint: 'Keep the central conflict physical and visible.',
    created_at: createdAt,
    updated_at: createdAt,
  };
}

test('Hook Bank v3 upgrade preserves existing v2 project and animation-reference rows', async () => {
  const dbName = 'test_hook_bank_v2_upgrade';
  const { factory, inspectRawStore, inspectStoreSchema, seedV1Store } = createFakeIndexedDbFactory();
  const projectRow = {
    composite_key: 'uid_upgrade::PROJECT_KEEP',
    project_id: 'PROJECT_KEEP',
    owner_uid: 'uid_upgrade',
    updated_at: '2026-12-30T10:00:00.000Z',
    root_payload: { project: { project_id: 'PROJECT_KEEP', title: 'Keep me' } },
  };
  const referenceRow = {
    owner_uid: 'uid_upgrade',
    library: { total_uploaded_count: 2 },
    updated_at: '2026-12-30T10:00:00.000Z',
  };
  seedV1Store(dbName, [
    {
      name: 'projects',
      keyPath: 'composite_key',
      indexes: { by_owner: 'owner_uid', by_project: 'project_id' },
      rows: [projectRow],
    },
    { name: 'animation_references', keyPath: 'owner_uid', rows: [referenceRow] },
  ], 2);

  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });
  assert.deepEqual(await repo.listHookBankRecords('uid_upgrade'), []);
  assert.deepEqual(inspectRawStore(dbName, 'projects'), [projectRow]);
  assert.deepEqual(inspectRawStore(dbName, 'animation_references'), [referenceRow]);
  assert.deepEqual(inspectStoreSchema(dbName, 'hook_bank'), {
    keyPath: ['owner_uid', 'hook_id'],
    indexes: { by_owner: 'owner_uid' },
  });
  await repo.close();
});

test('Hook Bank isolates owners, keeps repeated H1 source slots, preserves created_at, and deletes only the requested key', async () => {
  const dbName = 'test_hook_bank_owner_isolation';
  const { factory } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });
  const first = makeHookBankFixture('uid_alice', 'hook_batch_001', '2026-12-29T10:00:00.000Z');
  const second = makeHookBankFixture('uid_alice', 'hook_batch_002', '2026-12-30T10:00:00.000Z');
  const bob = { ...makeHookBankFixture('uid_bob', 'hook_batch_001'), hook: { ...first.hook, title: 'Bob private hook' } };

  await repo.saveHookBankRecord('uid_alice', first);
  await repo.saveHookBankRecord('uid_alice', second);
  await repo.saveHookBankRecord('uid_bob', bob);

  const aliceList = await repo.listHookBankRecords('uid_alice');
  assert.deepEqual(aliceList.map((record) => record.hook_id), ['hook_batch_002', 'hook_batch_001']);
  assert.equal(aliceList[0].hook.id, 'H1');
  assert.equal(aliceList[1].hook.id, 'H1');
  assert.equal((await repo.getHookBankRecord('uid_alice', 'hook_batch_001'))?.hook.title, 'The Rain Archive');
  assert.equal((await repo.getHookBankRecord('uid_bob', 'hook_batch_001'))?.hook.title, 'Bob private hook');

  const update = {
    ...first,
    status: 'used' as const,
    created_at: '2026-12-31T10:00:00.000Z',
    updated_at: '2026-12-31T11:00:00.000Z',
    used_project_ids: ['PROJECT_NEW'],
  };
  const saved = await repo.saveHookBankRecord('uid_alice', update);
  assert.equal(saved.created_at, first.created_at);
  assert.equal(saved.status, 'used');
  assert.deepEqual(saved.used_project_ids, ['PROJECT_NEW']);

  const staleSave = await repo.saveHookBankRecord('uid_alice', {
    ...first,
    status: 'saved',
    used_project_ids: [],
    updated_at: '2026-12-31T12:00:00.000Z',
  });
  assert.equal(staleSave.status, 'used');
  assert.deepEqual(staleSave.used_project_ids, ['PROJECT_NEW']);

  const archived = await repo.saveHookBankRecord('uid_alice', {
    ...first,
    status: 'archived',
    used_project_ids: ['PROJECT_ARCHIVE'],
    updated_at: '2026-12-31T13:00:00.000Z',
  });
  assert.equal(archived.status, 'archived');
  assert.deepEqual(archived.used_project_ids, ['PROJECT_NEW', 'PROJECT_ARCHIVE']);

  const staleUsed = await repo.saveHookBankRecord('uid_alice', {
    ...first,
    status: 'used',
    used_project_ids: [],
    updated_at: '2026-12-31T14:00:00.000Z',
  });
  assert.equal(staleUsed.status, 'archived');
  assert.deepEqual(staleUsed.used_project_ids, ['PROJECT_NEW', 'PROJECT_ARCHIVE']);

  await assert.rejects(
    () => repo.saveHookBankRecord('uid_alice', bob),
    /owner_uid does not match/,
  );
  await assert.rejects(
    () => repo.saveHookBankRecord('uid_alice', makeHookBankFixture('uid_alice', 'H1')),
    /durable ID/,
  );

  await repo.deleteHookBankRecord('uid_alice', 'hook_batch_001');
  assert.equal(await repo.getHookBankRecord('uid_alice', 'hook_batch_001'), null);
  assert.ok(await repo.getHookBankRecord('uid_alice', 'hook_batch_002'));
  assert.equal((await repo.getHookBankRecord('uid_bob', 'hook_batch_001'))?.hook.title, 'Bob private hook');
  await repo.close();
});

test('Deleting a project does not delete Hook Bank records that reference it', async () => {
  const dbName = 'test_hook_bank_survives_project_delete';
  const { factory } = createFakeIndexedDbFactory();
  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });
  const project = makeSampleProject('PROJECT_HOOK_SOURCE', 'uid_hook_owner', 'Source project');
  await repo.saveProjectAtomic('uid_hook_owner', project);
  const record = makeHookBankFixture('uid_hook_owner', 'hook_from_source', '2026-12-30T10:00:00.000Z', 'PROJECT_HOOK_SOURCE');
  await repo.saveHookBankRecord('uid_hook_owner', record);

  assert.equal(await repo.deleteProject('uid_hook_owner', 'PROJECT_HOOK_SOURCE'), true);
  assert.equal(await repo.getProject('uid_hook_owner', 'PROJECT_HOOK_SOURCE'), null);
  assert.equal((await repo.getHookBankRecord('uid_hook_owner', 'hook_from_source'))?.source_project_id, 'PROJECT_HOOK_SOURCE');
  await repo.close();
});


test('Hook Bank v3 upgrade ensures by_owner index on an already-present hook_bank store', async () => {
  const dbName = 'test_hook_bank_existing_store_index';
  const { factory, inspectRawStore, inspectStoreSchema, seedV1Store } = createFakeIndexedDbFactory();
  const existingRecord = makeHookBankFixture('uid_existing', 'hook_preexisting');
  seedV1Store(dbName, [{
    name: 'hook_bank',
    keyPath: ['owner_uid', 'hook_id'],
    rows: [{ ...existingRecord }],
  }], 2);

  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });
  await repo.listHookBankRecords('uid_existing');
  assert.deepEqual(inspectStoreSchema(dbName, 'hook_bank'), {
    keyPath: ['owner_uid', 'hook_id'],
    indexes: { by_owner: 'owner_uid' },
  });
  assert.equal((await repo.getHookBankRecord('uid_existing', 'hook_preexisting'))?.hook_id, 'hook_preexisting');
  assert.deepEqual(inspectRawStore(dbName, 'hook_bank'), [existingRecord]);
  await repo.close();
});

test('Hook Bank validator rejects owner mismatch, incomplete hooks, non-ISO timestamps, and invalid chapter counts', () => {
  const valid = makeHookBankFixture('uid_validate', 'hook_valid');
  assert.throws(() => validateHookBankRecord('uid_other', valid), /owner_uid does not match/);

  const missingHookField = structuredClone(valid);
  missingHookField.hook.title = '';
  assert.throws(() => validateHookBankRecord('uid_validate', missingHookField), /hook.title/);

  const invalidTimestamp = structuredClone(valid);
  invalidTimestamp.created_at = '2026-12-30T10:00';
  assert.throws(() => validateHookBankRecord('uid_validate', invalidTimestamp), /canonical UTC/);

  const invalidChapters = structuredClone(valid);
  invalidChapters.target_chapters = 0;
  assert.throws(() => validateHookBankRecord('uid_validate', invalidChapters), /target_chapters/);
});

test('Hook Bank rejects case-insensitive transient H1-H5 IDs and non-canonical UTC timestamps', () => {
  const valid = makeHookBankFixture('uid_canonical', 'hook_canonical');

  for (const hookId of ['h1', ' h5 ']) {
    assert.throws(
      () => validateHookBankRecord('uid_canonical', { ...valid, hook_id: hookId }),
      /durable ID/,
    );
  }

  for (const createdAt of [
    '2026-12-30T10:00:00Z',
    '2026-12-30T11:00:00.000+01:00',
    '2026-02-30T10:00:00.000Z',
  ]) {
    assert.throws(
      () => validateHookBankRecord('uid_canonical', { ...valid, created_at: createdAt }),
      /canonical UTC timestamp/,
    );
  }

  assert.throws(
    () => validateHookBankRecord('uid_canonical', {
      ...valid,
      updated_at: '2026-12-30T10:00:00Z',
    }),
    /canonical UTC timestamp/,
  );
  assert.equal(
    validateHookBankRecord('uid_canonical', valid).created_at,
    '2026-12-30T10:00:00.000Z',
  );
});

test('Hook Bank listing sorts parsed UTC instants newest-first and hook_id ascending on ties', async () => {
  const dbName = 'test_hook_bank_utc_epoch_sort';
  const { factory, seedV1Store } = createFakeIndexedDbFactory();
  const sameInstantLaterId = makeHookBankFixture(
    'uid_sort',
    'hook_z',
    '2026-12-30T10:00:00.000Z',
  );
  const sameInstantEarlierId = makeHookBankFixture(
    'uid_sort',
    'hook_a',
    '2026-12-30T11:00:00.000+01:00',
  );
  const halfSecondNewer = makeHookBankFixture(
    'uid_sort',
    'hook_newer',
    '2026-12-30T10:00:00.500Z',
  );

  seedV1Store(dbName, [{
    name: 'hook_bank',
    keyPath: ['owner_uid', 'hook_id'],
    indexes: { by_owner: 'owner_uid' },
    rows: [
      { ...sameInstantLaterId },
      { ...sameInstantEarlierId },
      { ...halfSecondNewer },
    ],
  }], 3);

  const repo = new WebIndexedDbRepository({ dbName, idbFactory: factory });
  const records = await repo.listHookBankRecords('uid_sort');
  assert.deepEqual(
    records.map((record) => record.hook_id),
    ['hook_newer', 'hook_a', 'hook_z'],
  );
  await repo.close();
});
