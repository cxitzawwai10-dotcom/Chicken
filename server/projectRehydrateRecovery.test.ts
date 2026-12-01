import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import { createEmptyProject } from '../src/core/studioEngine';
import {
  executeFetchWithProjectRecovery,
  isProjectNotFoundErrorPayload,
  rewriteProjectApiUrl,
} from '../src/core/projectRecovery';
import { configureStoragePaths, getProjectAccessForUser, saveProjectForUser } from './storage';
import { configureReferenceStorageDir } from './referenceStorage';
import { executeRehydrateProject } from './projectRehydrateHandler';
import { executePutProjectUpdate } from './projectPutHandler';

test('isProjectNotFoundErrorPayload matches project 404s without hijacking sub-resource or provider 404s', () => {
  assert.equal(isProjectNotFoundErrorPayload(404, { error: 'Project not found.' }), true);
  assert.equal(isProjectNotFoundErrorPayload(404, { error: 'Project PROJECT_065 not found.' }), true);
  assert.equal(isProjectNotFoundErrorPayload(404, { error: 'Story idea not found.' }), false);
  assert.equal(isProjectNotFoundErrorPayload(404, { error: 'Scene not found.' }), false);
  assert.equal(
    isProjectNotFoundErrorPayload(404, { error: 'Project not found.', code: 'PROVIDER_HTTP_ERROR' }),
    false
  );
  assert.equal(isProjectNotFoundErrorPayload(403, { error: 'Project not found.' }), false);
});

test('rewriteProjectApiUrl cleanly replaces project ID in /api/projects/* and /api/studio/* URLs', () => {
  assert.equal(
    rewriteProjectApiUrl('/api/studio/PROJECT_065/ideas/generate', 'PROJECT_065', 'PROJECT_999'),
    '/api/studio/PROJECT_999/ideas/generate'
  );
  assert.equal(
    rewriteProjectApiUrl('/api/projects/PROJECT_001', 'PROJECT_001', 'PROJECT_123'),
    '/api/projects/PROJECT_123'
  );
  assert.equal(
    rewriteProjectApiUrl('/api/studio/PROJECT_001_EXTRA/export?format=json', 'PROJECT_001', 'PROJECT_999'),
    '/api/studio/PROJECT_001_EXTRA/export?format=json'
  );
});

test('executeRehydrateProject restores missing project safely, preserves cross-user 403 isolation, and supports PUT optimistic concurrency retry', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-rehydrate-test-'));
  try {
    configureStoragePaths(tempDir);
    configureReferenceStorageDir(tempDir);

    const uidA = 'uid_owner_a';
    const uidB = 'uid_owner_b';

    const localProj = createEmptyProject('PROJECT_065', 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
    localProj.story_input.raw_idea = 'ပန်းဆိုးတန်း စာအုပ်အဟောင်းဆိုင်မှ ဖလင်ဘူးဟောင်း...';
    localProj.owner_uid = 'spoofed_attacker_uid';

    // 1. Missing project is rehydrated strictly under authenticated uidA and preserves updated_at
    const rehydrateA = executeRehydrateProject({
      uid: uidA,
      projectId: 'PROJECT_065',
      rawBody: localProj as unknown as Record<string, unknown>,
    });
    assert.equal(rehydrateA.statusCode, 201);
    assert.equal(rehydrateA.rehydrated, true);
    const accessA = getProjectAccessForUser('PROJECT_065', uidA);
    assert.equal(accessA.status, 'ok');
    if (accessA.status === 'ok') {
      assert.equal(accessA.project.owner_uid, uidA);
      assert.equal(accessA.project.project.title, 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
      assert.equal(accessA.project.project.updated_at, localProj.project.updated_at);
    }

    // 2. Subsequent PUT with expectedUpdatedAt matching local snapshot succeeds cleanly
    if (accessA.status !== 'ok') throw new Error('Expected ok');
    const putRetry = executePutProjectUpdate({
      uid: uidA,
      existing: accessA.project,
      rawBody: {
        story_input: {
          ...accessA.project.story_input,
          central_conflict: 'ဖလင်လိပ် R-72 အတွက် အားပြိုင်မှု',
        },
      },
      expectedUpdatedAtHeader: localProj.project.updated_at,
    });
    assert.equal(putRetry.statusCode, 200);

    // 3. Another user trying to rehydrate an ID owned by uidA is strictly rejected with 403 Forbidden
    const rehydrateB = executeRehydrateProject({
      uid: uidB,
      projectId: 'PROJECT_065',
      rawBody: createEmptyProject('PROJECT_065', 'Hijack Attempt') as unknown as Record<string, unknown>,
    });
    assert.equal(rehydrateB.statusCode, 403);

    // Original uidA title was never overwritten
    const checkStillA = getProjectAccessForUser('PROJECT_065', uidA);
    assert.equal(checkStillA.status, 'ok');
    if (checkStillA.status === 'ok') {
      assert.equal(checkStillA.project.project.title, 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
    }

    // 4. Calling rehydrate again for already-existing owned project does NOT overwrite newer server edits
    saveProjectForUser(
      { ...checkStillA.project, project: { ...checkStillA.project.project, title: 'Newer Server Edit' } },
      uidA
    );
    const nonOverwriting = executeRehydrateProject({
      uid: uidA,
      projectId: 'PROJECT_065',
      rawBody: createEmptyProject('PROJECT_065', 'Stale Client Copy') as unknown as Record<string, unknown>,
    });
    assert.equal(nonOverwriting.statusCode, 200);
    assert.equal(nonOverwriting.rehydrated, false);
    assert.equal((nonOverwriting.body as { project: { title: string } }).project.title, 'Newer Server Edit');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('executeFetchWithProjectRecovery rehydrates on 404 Project not found and falls back to import on 403 ID collision', async () => {
  const localProj = createEmptyProject('PROJECT_065', 'မိုးနှောင်းရွာသော ရန်ကုန်ည');

  // Case A: Missing on server -> rehydrate succeeds -> original request retried -> 200
  {
    let attempts = 0;
    let syncedCount = 0;
    const res = await executeFetchWithProjectRecovery(
      'PROJECT_065',
      '/api/studio/PROJECT_065/ideas/generate',
      { method: 'POST' },
      {
        fetchFn: async () => {
          attempts += 1;
          if (attempts === 1) {
            return new Response(JSON.stringify({ error: 'Project not found.' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        },
        rehydrateFn: async (_id, snap) =>
          new Response(JSON.stringify(snap), { status: 201 }),
        importFn: async () => {
          throw new Error('Should not import when rehydrate succeeds');
        },
        refreshProjectsFn: async () => {},
        getLocalProject: () => localProj,
        onProjectSynced: () => {
          syncedCount += 1;
        },
      }
    );
    assert.equal(res.status, 200);
    assert.equal(attempts, 2);
    assert.equal(syncedCount, 1);
  }

  // Case B: Rehydrate hits 403 ID collision -> imports under fresh ID -> retries rewritten URL
  {
    const calledUrls: string[] = [];
    let switchedToNewId = false;
    const importedProj = createEmptyProject('PROJECT_901', 'မိုးနှောင်းရွာသော ရန်ကုန်ည');
    const res = await executeFetchWithProjectRecovery(
      'PROJECT_065',
      '/api/studio/PROJECT_065/process-01/start',
      { method: 'POST' },
      {
        fetchFn: async (url) => {
          calledUrls.push(url);
          if (calledUrls.length === 1) {
            return new Response(JSON.stringify({ error: 'Project not found.' }), {
              status: 404,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(JSON.stringify({ started: true }), { status: 200 });
        },
        rehydrateFn: async () => new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403 }),
        importFn: async () => new Response(JSON.stringify(importedProj), { status: 201 }),
        refreshProjectsFn: async () => {},
        getLocalProject: () => localProj,
        onProjectSynced: (_proj, switched) => {
          switchedToNewId = switched;
        },
      }
    );
    assert.equal(res.status, 200);
    assert.equal(switchedToNewId, true);
    assert.deepEqual(calledUrls, [
      '/api/studio/PROJECT_065/process-01/start',
      '/api/studio/PROJECT_901/process-01/start',
    ]);
  }
});
