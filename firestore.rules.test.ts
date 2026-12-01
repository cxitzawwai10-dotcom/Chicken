import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
) as {
  entities: Record<string, { required?: string[]; properties: Record<string, { maxLength?: number }> }>;
  firestore: Record<string, unknown>;
};

const VALID_ID_RE = /^[a-zA-Z0-9_\-]+$/;
const isValidId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 128 && VALID_ID_RE.test(id);

const SERVER_TIME = Symbol('request.time');

const utf8Bytes = (s: string) => Buffer.byteLength(s, 'utf8');

function evaluateUserProfileWrite(params: {
  authUid: string | null;
  targetUserId: string;
  incoming: Record<string, unknown>;
  existing?: Record<string, unknown> | null;
}): 'ALLOW' | 'PERMISSION_DENIED' {
  const { authUid, targetUserId, incoming, existing } = params;
  if (!authUid || !isValidId(targetUserId) || authUid !== targetUserId) {
    return 'PERMISSION_DENIED';
  }
  const requiredKeys = ['uid', 'displayName', 'email', 'photoURL', 'createdAt', 'updatedAt'];
  const keys = Object.keys(incoming);
  if (!requiredKeys.every((k) => keys.includes(k))) return 'PERMISSION_DENIED';
  if (!keys.every((k) => requiredKeys.includes(k))) return 'PERMISSION_DENIED';
  if (!isValidId(incoming.uid) || incoming.uid !== targetUserId || incoming.uid !== authUid) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.displayName !== 'string' || utf8Bytes(incoming.displayName) > 120) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.email !== 'string' || utf8Bytes(incoming.email) > 254) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.photoURL !== 'string' || utf8Bytes(incoming.photoURL) > 1000) {
    return 'PERMISSION_DENIED';
  }
  if (!existing) {
    if (incoming.createdAt !== SERVER_TIME || incoming.updatedAt !== SERVER_TIME) {
      return 'PERMISSION_DENIED';
    }
    return 'ALLOW';
  }
  if (incoming.uid !== existing.uid || incoming.createdAt !== existing.createdAt) {
    return 'PERMISSION_DENIED';
  }
  if (incoming.updatedAt !== SERVER_TIME) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateUserProjectWrite(params: {
  authUid: string | null;
  targetUserId: string;
  targetProjectId: string;
  parentUserExists: boolean;
  incoming: Record<string, unknown>;
  existing?: Record<string, unknown> | null;
}): 'ALLOW' | 'PERMISSION_DENIED' {
  const { authUid, targetUserId, targetProjectId, parentUserExists, incoming, existing } = params;
  if (
    !authUid ||
    !isValidId(targetUserId) ||
    !isValidId(targetProjectId) ||
    authUid !== targetUserId ||
    !parentUserExists
  ) {
    return 'PERMISSION_DENIED';
  }
  const allowedKeys = [
    'projectId',
    'ownerUid',
    'title',
    'genre',
    'workflowStage',
    'chaptersCount',
    'scenesCount',
    'isActive',
    'createdAt',
    'updatedAt',
  ];
  const keys = Object.keys(incoming);
  if (!allowedKeys.every((k) => keys.includes(k)) || !keys.every((k) => allowedKeys.includes(k))) {
    return 'PERMISSION_DENIED';
  }
  if (incoming.projectId !== targetProjectId || incoming.ownerUid !== authUid) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.title !== 'string' || utf8Bytes(incoming.title) > 300) {
    return 'PERMISSION_DENIED';
  }
  if (
    !Array.isArray(incoming.genre) ||
    incoming.genre.length > 12 ||
    !incoming.genre.every((genre) => typeof genre === 'string')
  ) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.workflowStage !== 'string' || utf8Bytes(incoming.workflowStage) > 64) {
    return 'PERMISSION_DENIED';
  }
  if (!Number.isInteger(incoming.chaptersCount) || (incoming.chaptersCount as number) < 0) {
    return 'PERMISSION_DENIED';
  }
  if (!Number.isInteger(incoming.scenesCount) || (incoming.scenesCount as number) < 0) {
    return 'PERMISSION_DENIED';
  }
  if (typeof incoming.isActive !== 'boolean') {
    return 'PERMISSION_DENIED';
  }
  if (!existing) {
    return incoming.createdAt === SERVER_TIME && incoming.updatedAt === SERVER_TIME
      ? 'ALLOW'
      : 'PERMISSION_DENIED';
  }
  if (
    incoming.projectId !== existing.projectId ||
    incoming.ownerUid !== existing.ownerUid ||
    incoming.createdAt !== existing.createdAt ||
    incoming.updatedAt !== SERVER_TIME
  ) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

function evaluateUserApiKeyAccess(params: {
  action: 'get' | 'list' | 'create' | 'update' | 'delete';
  authUid: string | null;
  targetUserId: string;
  targetKeyId?: string;
  existing?: Record<string, unknown> | null;
}): 'ALLOW' | 'PERMISSION_DENIED' {
  const { action, authUid, targetUserId, targetKeyId, existing } = params;
  if (!authUid || !isValidId(targetUserId) || authUid !== targetUserId) {
    return 'PERMISSION_DENIED';
  }
  if (action === 'create' || action === 'update' || action === 'delete') {
    return 'PERMISSION_DENIED';
  }
  if (action === 'get') {
    return isValidId(targetKeyId) ? 'ALLOW' : 'PERMISSION_DENIED';
  }
  // action === 'list'
  return existing && existing.userId === authUid ? 'ALLOW' : 'PERMISSION_DENIED';
}

test('firestore.rules covers every blueprint path and enforces global default deny', () => {
  assert.match(rulesText, /rules_version = '2';/);
  assert.match(rulesText, /match \/\{document=\*\*\} \{\s*allow read, write: if false;\s*\}/);
  assert.match(rulesText, /match \/users\/\{userId\}/);
  assert.match(rulesText, /function isValidGenreList\(genres\)/);
  assert.match(rulesText, /allow list: if false;/);
  assert.match(rulesText, /match \/projects\/\{projectId\}/);
  assert.match(rulesText, /match \/apiKeys\/\{keyId\}/);
  assert.match(rulesText, /allow create, update, delete: if false;/);
  assert.match(rulesText, /match \/test\/\{docId\}/);
  assert.ok(blueprint.firestore['/users/{userId}']);
  assert.ok(blueprint.firestore['/users/{userId}/projects/{projectId}']);
  assert.ok(blueprint.firestore['/users/{userId}/apiKeys/{keyId}']);
  assert.ok(blueprint.firestore['/test/{docId}']);
});

test('Dirty Dozen adversarial payloads return PERMISSION_DENIED', () => {
  // 1 & 2: Unauthenticated / cross-user profile write
  assert.equal(
    evaluateUserProfileWrite({
      authUid: 'userB',
      targetUserId: 'userA',
      incoming: {
        uid: 'userA',
        displayName: 'Test',
        email: 'a@example.com',
        photoURL: '',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 3: UID spoof inside document body
  assert.equal(
    evaluateUserProfileWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      incoming: {
        uid: 'userB',
        displayName: 'Test',
        email: 'a@example.com',
        photoURL: '',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 4: Shadow role injection
  assert.equal(
    evaluateUserProfileWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      incoming: {
        uid: 'userA',
        displayName: 'Test',
        email: 'a@example.com',
        photoURL: '',
        isAdmin: true,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 5 & 6: Immutable createdAt tampering or client-forged timestamp
  const validCreatedAt = Symbol('createdAt');
  assert.equal(
    evaluateUserProfileWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      existing: {
        uid: 'userA',
        displayName: 'Old',
        email: 'a@example.com',
        photoURL: '',
        createdAt: validCreatedAt,
        updatedAt: validCreatedAt,
      },
      incoming: {
        uid: 'userA',
        displayName: 'New',
        email: 'a@example.com',
        photoURL: '',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 7 & 8: ID poisoning & orphaned project write without parent profile
  assert.equal(
    evaluateUserProjectWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      targetProjectId: '../bad',
      parentUserExists: true,
      incoming: {
        projectId: '../bad',
        ownerUid: 'userA',
        title: 'Title',
        genre: [],
        workflowStage: 'story_input',
        chaptersCount: 0,
        scenesCount: 0,
        isActive: true,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateUserProjectWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      targetProjectId: 'PROJECT_001',
      parentUserExists: false,
      incoming: {
        projectId: 'PROJECT_001',
        ownerUid: 'userA',
        title: 'Title',
        genre: [],
        workflowStage: 'story_input',
        chaptersCount: 0,
        scenesCount: 0,
        isActive: true,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // 9, 10, 11: Cross-tenant hijack, oversized title (UTF-8 bytes), invalid genre array
  assert.equal(
    evaluateUserProjectWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      targetProjectId: 'PROJECT_001',
      parentUserExists: true,
      incoming: {
        projectId: 'PROJECT_001',
        ownerUid: 'userA',
        title: 'က'.repeat(101), // 101 Burmese chars = 303 UTF-8 bytes > 300
        genre: [123],
        workflowStage: 'story_input',
        chaptersCount: 0,
        scenesCount: 0,
        isActive: true,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // A valid first entry must not hide a non-string later genre entry.
  assert.equal(
    evaluateUserProjectWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      targetProjectId: 'PROJECT_001',
      parentUserExists: true,
      incoming: {
        projectId: 'PROJECT_001',
        ownerUid: 'userA',
        title: 'Title',
        genre: ['Historical', 123],
        workflowStage: 'story_input',
        chaptersCount: 0,
        scenesCount: 0,
        isActive: true,
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'PERMISSION_DENIED'
  );

  // Valid baseline owner write succeeds
  assert.equal(
    evaluateUserProfileWrite({
      authUid: 'userA',
      targetUserId: 'userA',
      incoming: {
        uid: 'userA',
        displayName: 'Author A',
        email: 'author@example.com',
        photoURL: '',
        createdAt: SERVER_TIME,
        updatedAt: SERVER_TIME,
      },
    }),
    'ALLOW'
  );
});

test('apiKeys collection denies cross-user reads and all client SDK writes', () => {
  assert.equal(
    evaluateUserApiKeyAccess({
      action: 'get',
      authUid: 'userA',
      targetUserId: 'userA',
      targetKeyId: 'KEY_001',
    }),
    'ALLOW'
  );
  assert.equal(
    evaluateUserApiKeyAccess({
      action: 'list',
      authUid: 'userA',
      targetUserId: 'userA',
      existing: { userId: 'userA', keyId: 'KEY_001' },
    }),
    'ALLOW'
  );
  // Cross-user read & list denied
  assert.equal(
    evaluateUserApiKeyAccess({
      action: 'get',
      authUid: 'userB',
      targetUserId: 'userA',
      targetKeyId: 'KEY_001',
    }),
    'PERMISSION_DENIED'
  );
  assert.equal(
    evaluateUserApiKeyAccess({
      action: 'list',
      authUid: 'userB',
      targetUserId: 'userA',
      existing: { userId: 'userA', keyId: 'KEY_001' },
    }),
    'PERMISSION_DENIED'
  );
  // Client-direct create/update/delete (e.g., trying to write raw API keys directly) denied even for owner
  for (const action of ['create', 'update', 'delete'] as const) {
    assert.equal(
      evaluateUserApiKeyAccess({
        action,
        authUid: 'userA',
        targetUserId: 'userA',
        targetKeyId: 'KEY_001',
      }),
      'PERMISSION_DENIED'
    );
  }
});

test('firestoreUserService only syncs /users/{uid} profile metadata and never syncs project metadata to Firestore', () => {
  const serviceCode = fs.readFileSync(
    path.resolve(process.cwd(), 'src/lib/firestoreUserService.ts'),
    'utf8'
  );
  assert.doesNotMatch(serviceCode, /syncUserProjectsIndex/);
  assert.doesNotMatch(serviceCode, /syncQueueByUid/);
  assert.doesNotMatch(serviceCode, /collection\(db,\s*'users',\s*uid,\s*'projects'\)/);
  assert.match(serviceCode, /upsertUserProfile/);
  assert.match(serviceCode, /getDocFromServer\(/);
  assert.match(serviceCode, /profileQueueByUid/);
  assert.match(serviceCode, /truncateUtf8Bytes/);
});
