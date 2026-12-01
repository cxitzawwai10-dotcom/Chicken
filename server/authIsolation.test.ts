import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'path';
import type { Request, Response } from 'express';
import { createRequireAuth, extractBearerToken } from './authMiddleware';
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

test('extractBearerToken parses Authorization Bearer headers strictly', () => {
  assert.equal(extractBearerToken(undefined), null);
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken('Bearer valid.jwt.token'), 'valid.jwt.token');
});

test('createRequireAuth rejects missing/invalid tokens with 401 and ignores spoofed headers/body UID', async () => {
  const middleware = createRequireAuth(async (token) => {
    if (token === 'token_alice') {
      return {
        uid: 'uid_alice',
        email: 'alice@example.com',
        name: 'Alice',
      } as never;
    }
    throw new Error('Invalid token');
  });

  const makeRes = () => {
    const out: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
    const res = {
      status(code: number) {
        out.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        out.body = payload;
        return this;
      },
    } as unknown as Response;
    return { out, res };
  };

  // Missing token -> 401
  {
    const req = { headers: {}, body: { uid: 'uid_spoofed' } } as unknown as Request;
    const { out, res } = makeRes();
    let calledNext = false;
    await middleware(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(out.statusCode, 401);
  }

  // Invalid token -> 401
  {
    const req = {
      headers: { authorization: 'Bearer bad_token' },
      body: { uid: 'uid_alice' },
    } as unknown as Request;
    const { out, res } = makeRes();
    let calledNext = false;
    await middleware(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(out.statusCode, 401);
  }

  // Valid token -> sets req.authUser from verified token, ignoring body uid
  {
    const req = {
      headers: { authorization: 'Bearer token_alice', 'x-user-id': 'uid_attacker' },
      body: { uid: 'uid_attacker' },
    } as unknown as Request;
    const { out, res } = makeRes();
    let calledNext = false;
    await middleware(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, true);
    assert.equal(out.statusCode, 200);
    assert.equal(req.authUser?.uid, 'uid_alice');
    assert.equal(req.authUser?.email, 'alice@example.com');
  }

  // Transient JWKS/network error -> 503 AUTH_VERIFICATION_UNAVAILABLE (does not force client sign-out)
  {
    const transientMiddleware = createRequireAuth(async () => {
      const err = new Error('Error while making request: ETIMEDOUT') as Error & { code: string };
      err.code = 'auth/internal-error';
      throw err;
    });
    const req = { headers: { authorization: 'Bearer valid_shape_token' } } as unknown as Request;
    const { out, res } = makeRes();
    let calledNext = false;
    await transientMiddleware(req, res, () => {
      calledNext = true;
    });
    assert.equal(calledNext, false);
    assert.equal(out.statusCode, 503);
    assert.equal((out.body as { code?: string }).code, 'AUTH_VERIFICATION_UNAVAILABLE');
  }
});

test('storage isolates projects per UID and migrates legacy projects non-destructively with backup', () => {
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
    const u1Initial = listProjectsForUser('uid_user_1');
    assert.equal(u1Initial.projects.length, 1);
    assert.equal(u1Initial.projects[0].owner_uid, 'uid_user_1');
    assert.equal(u1Initial.legacy_migration.unclaimedCount, 2);
    assert.equal(u1Initial.legacy_migration.availableToClaim, true);

    // Legacy projects remain untouched and inaccessible directly until claimed
    assert.equal(getProjectAccessForUser('PROJECT_015', 'uid_user_1').status, 'forbidden');

    // User 2 logs in -> gets own starter project and CANNOT access User 1's project
    const u2Initial = listProjectsForUser('uid_user_2');
    assert.equal(u2Initial.projects.length, 1);
    assert.equal(u2Initial.projects[0].owner_uid, 'uid_user_2');
    assert.notEqual(
      u1Initial.projects[0].project.project_id,
      u2Initial.projects[0].project.project_id
    );
    assert.equal(
      getProjectAccessForUser(u1Initial.projects[0].project.project_id, 'uid_user_2').status,
      'forbidden'
    );
    assert.throws(() => {
      setActiveProjectForUser(u1Initial.projects[0].project.project_id, 'uid_user_2');
    }, /FORBIDDEN/);
    assert.throws(() => {
      saveProjectForUser(u1Initial.projects[0], 'uid_user_2');
    }, /Forbidden/);
    assert.throws(() => {
      deleteProjectForUser(u1Initial.projects[0].project.project_id, 'uid_user_2');
    }, /FORBIDDEN/);

    // User 1 claims legacy projects -> backup created, legacy projects preserved & assigned to uid_user_1
    const claimResult = claimLegacyProjectsForOwner('uid_user_1');
    assert.equal(claimResult.claimedCount, 2);
    assert.equal(claimResult.backup.label, 'pre_legacy_auth_claim');
    assert.equal(claimResult.active_project_id, 'PROJECT_015');
    assert.equal(claimResult.projects.length, 3);
    assert.equal(getProjectAccessForUser('PROJECT_015', 'uid_user_1').status, 'ok');
    assert.equal(getProjectAccessForUser('PROJECT_015', 'uid_user_2').status, 'forbidden');

    // User 2 sees migration is no longer available and cannot double-claim
    const u2Status = getLegacyMigrationStatus('uid_user_2');
    assert.equal(u2Status.availableToClaim, false);
    assert.equal(u2Status.claimedByUid, 'uid_user_1');
    assert.throws(() => claimLegacyProjectsForOwner('uid_user_2'), /CONFLICT/);

    // User 1 creates a new project -> only visible to User 1
    const createdForU1 = createNewProjectForUser('uid_user_1', 'User 1 Second Story');
    assert.equal(createdForU1.owner_uid, 'uid_user_1');
    assert.equal(listProjectsForUser('uid_user_1').projects.length, 4);
    assert.equal(listProjectsForUser('uid_user_2').projects.length, 1);

    // Total DB contains 4 (User 1) + 1 (User 2) = 5 projects with zero data loss
    assert.equal(listProjects().projects.length, 5);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
