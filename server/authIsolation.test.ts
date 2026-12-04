import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { createRequireLocalMode } from './authMiddleware';
import {
  claimLegacyProjectsForOwner,
  configureStoragePaths,
  createNewProjectForUser,
  deleteProjectForUser,
  getLegacyMigrationStatus,
  getProjectAccessForUser,
  listProjects,
  listProjectsForUser,
  saveProjectForUser,
  setActiveProjectForUser,
} from './storage';
import { createEmptyProject } from '../src/core/studioEngine';

test('Local Mode rejects remote server API requests without trusting caller-supplied identity', () => {
  const middleware = createRequireLocalMode();
  const req = {
    headers: { authorization: 'Bearer arbitrary-token', 'x-user-id': 'local_owner_spoofed' },
    body: { uid: 'local_owner_spoofed' },
  } as unknown as Request;
  const out: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res = {
    status(code: number) { out.statusCode = code; return this; },
    json(payload: unknown) { out.body = payload; return this; },
  } as unknown as Response;
  let calledNext = false;
  middleware(req, res, () => { calledNext = true; });
  assert.equal(calledNext, false);
  assert.equal(out.statusCode, 503);
  assert.deepEqual(out.body, {
    error: 'Remote server APIs are disabled in Local Mode. Use the local workspace and Native Direct transport.',
    code: 'LOCAL_MODE_ONLY',
  });
});

test('local session owner IDs isolate workspace projects and migrate legacy projects non-destructively', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-auth-test-'));
  try {
    configureStoragePaths(tempDir);

    // Seed 2 legacy unclaimed projects simulating existing .studio_data/projects.json
    const legacyA = createEmptyProject('PROJECT_002', 'Legacy Novel A');
    const legacyB = createEmptyProject('PROJECT_015', 'Legacy Novel B');
    fs.writeFileSync(
      path.join(tempDir, 'projects.json'),
      JSON.stringify({ active_project_id: 'PROJECT_015', projects: [legacyA, legacyB] }, null, 2),
      'utf-8'
    );

    // User 1 logs in -> gets 1 isolated starter project without touching legacy projects
    const u1Initial = listProjectsForUser('local_owner_1');
    assert.equal(u1Initial.projects.length, 1);
    assert.equal(u1Initial.projects[0].owner_uid, 'local_owner_1');
    assert.equal(u1Initial.legacy_migration.unclaimedCount, 2);
    assert.equal(u1Initial.legacy_migration.availableToClaim, true);

    // Legacy projects remain untouched and inaccessible directly until claimed
    assert.equal(getProjectAccessForUser('PROJECT_015', 'local_owner_1').status, 'forbidden');

    // User 2 logs in -> gets own starter project and CANNOT access User 1's project
    const u2Initial = listProjectsForUser('local_owner_2');
    assert.equal(u2Initial.projects.length, 1);
    assert.equal(u2Initial.projects[0].owner_uid, 'local_owner_2');
    assert.notEqual(
      u1Initial.projects[0].project.project_id,
      u2Initial.projects[0].project.project_id
    );
    assert.equal(
      getProjectAccessForUser(u1Initial.projects[0].project.project_id, 'local_owner_2').status,
      'forbidden'
    );
    assert.throws(() => {
      setActiveProjectForUser(u1Initial.projects[0].project.project_id, 'local_owner_2');
    }, /FORBIDDEN/);
    assert.throws(() => {
      saveProjectForUser(u1Initial.projects[0], 'local_owner_2');
    }, /Forbidden/);
    assert.throws(() => {
      deleteProjectForUser(u1Initial.projects[0].project.project_id, 'local_owner_2');
    }, /FORBIDDEN/);

    // User 1 claims legacy projects -> backup created, legacy projects preserved & assigned to local_owner_1
    const claimResult = claimLegacyProjectsForOwner('local_owner_1');
    assert.equal(claimResult.claimedCount, 2);
    assert.equal(claimResult.backup.label, 'pre_legacy_auth_claim');
    assert.equal(claimResult.active_project_id, 'PROJECT_015');
    assert.equal(claimResult.projects.length, 3);
    assert.equal(getProjectAccessForUser('PROJECT_015', 'local_owner_1').status, 'ok');
    assert.equal(getProjectAccessForUser('PROJECT_015', 'local_owner_2').status, 'forbidden');

    // User 2 sees migration is no longer available and cannot double-claim
    const u2Status = getLegacyMigrationStatus('local_owner_2');
    assert.equal(u2Status.availableToClaim, false);
    assert.equal(u2Status.claimedByUid, 'local_owner_1');
    assert.throws(() => claimLegacyProjectsForOwner('local_owner_2'), /CONFLICT/);

    // User 1 creates a new project -> only visible to User 1
    const createdForU1 = createNewProjectForUser('local_owner_1', 'User 1 Second Story');
    assert.equal(createdForU1.owner_uid, 'local_owner_1');
    assert.equal(listProjectsForUser('local_owner_1').projects.length, 4);
    assert.equal(listProjectsForUser('local_owner_2').projects.length, 1);

    // Total DB contains 4 (User 1) + 1 (User 2) = 5 projects with zero data loss
    assert.equal(listProjects().projects.length, 5);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
