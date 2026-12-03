import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';
import type { VerifiedAuthToken } from './authMiddleware';
import { createRequireAuth } from './authMiddleware';
import { decryptApiKey } from './cryptoVault';
import { createKeyVaultRouter } from './keyVaultRouter';
import {
  buildKeyEncryptionAad,
  configureKeyVaultStorageDir,
  getApiKeyAccessForUser,
} from './keyVaultStore';

const TEST_MASTER_KEY = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

function makeDecodedToken(uid: string, email: string): VerifiedAuthToken {
  return {
    uid,
    email,
    name: uid,
    picture: '',
    email_verified: true,
    aud: 'test-project',
    auth_time: 1700000000,
    exp: 1900000000,
    firebase: { identities: {}, sign_in_provider: 'password' },
    iat: 1700000000,
    iss: 'https://securetoken.google.com/test-project',
    sub: uid,
  };
}

async function startTestVaultServer(options?: {
  masterKeyOverride?: string;
  writeRateLimitMax?: number;
  readRateLimitMax?: number;
}) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-vault-test-'));
  configureKeyVaultStorageDir(tempDir);

  const requireAuth = createRequireAuth(async (token) => {
    if (token === 'token_alice') return makeDecodedToken('uid_alice', 'alice@example.com');
    if (token === 'token_bob') return makeDecodedToken('uid_bob', 'bob@example.com');
    throw new Error('Invalid token');
  });

  const app = express();
  app.use(
    '/api/keys',
    createKeyVaultRouter({
      requireAuthMiddleware: requireAuth,
      masterKeyOverride: options?.masterKeyOverride,
      writeRateLimitMax: options?.writeRateLimitMax ?? 100,
      readRateLimitMax: options?.readRateLimitMax ?? 100,
    })
  );

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    tempDir,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

test('API Key Vault endpoints enforce authentication and reject unauthenticated requests', async () => {
  const ctx = await startTestVaultServer({ masterKeyOverride: TEST_MASTER_KEY });
  try {
    const listRes = await fetch(`${ctx.baseUrl}/api/keys`);
    assert.equal(listRes.status, 401);

    const createRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'OpenAI', apiKey: 'sk-test-1234567890' }),
    });
    assert.equal(createRes.status, 401);

    const invalidTokenRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer forged_token' },
    });
    assert.equal(invalidTokenRes.status, 401);
  } finally {
    await ctx.close();
  }
});

test('API Key Vault directory and encrypted vault file use owner-only POSIX permissions', async () => {
  const ctx = await startTestVaultServer({ masterKeyOverride: TEST_MASTER_KEY });
  try {
    const response = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({
        provider: 'OpenAI',
        apiKey: 'sk-permission-test-key-1234',
        label: 'Permission Test',
      }),
    });
    assert.equal(response.status, 201);

    if (process.platform !== 'win32') {
      const directoryMode = fs.statSync(ctx.tempDir).mode & 0o777;
      const vaultMode = fs.statSync(path.join(ctx.tempDir, 'api_keys_vault.json')).mode & 0o777;
      assert.equal(directoryMode, 0o700);
      assert.equal(vaultMode, 0o600);
    }
  } finally {
    await ctx.close();
  }
});

test('POST, GET, PATCH, DELETE /api/keys support multiple keys per user & provider, encryption on disk, and strict ownership isolation', async () => {
  const ctx = await startTestVaultServer({ masterKeyOverride: TEST_MASTER_KEY });

  const capturedLogs: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  const origWarn = console.warn;
  console.log = (...args: unknown[]) => capturedLogs.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => capturedLogs.push(args.map(String).join(' '));
  console.warn = (...args: unknown[]) => capturedLogs.push(args.map(String).join(' '));

  const aliceRawKey1 = 'sk-proj-alice-secret-openai-key-9012';
  const aliceRawKey2 = 'sk-proj-alice-second-openai-key-3456';
  const aliceCustomKey = 'custom-provider-secret-token-7788';
  const bobRawKey = 'AIzaSyBobGeminiSecretKey1234567890';

  try {
    // 1. Alice creates two OpenAI keys and one Custom provider key (spoofing userId in body must be ignored)
    const create1 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({
        userId: 'uid_bob',
        provider: 'OpenAI',
        apiKey: aliceRawKey1,
        label: 'Primary OpenAI',
      }),
    });
    assert.equal(create1.status, 201);
    assert.equal(create1.headers.get('cache-control'), 'no-store');
    const body1 = (await create1.json()) as { key: Record<string, unknown> };
    assert.equal(body1.key.userId, 'uid_alice');
    assert.equal(body1.key.provider, 'OpenAI');
    assert.equal(body1.key.maskedApiKey, '••••••••9012');
    assert.equal(body1.key.label, 'Primary OpenAI');
    assert.equal(body1.key.connectionStatus, 'untested');
    assert.equal(body1.key.lastTestedAt, null);
    assert.equal('encryptedApiKey' in body1.key, false);
    assert.equal('iv' in body1.key, false);
    assert.equal('authTag' in body1.key, false);
    assert.equal('apiKey' in body1.key, false);
    assert.equal(JSON.stringify(body1).includes(aliceRawKey1), false);

    const keyId1 = String(body1.key.keyId);

    const create2 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({
        provider: 'OpenAI',
        apiKey: aliceRawKey2,
        label: 'Backup OpenAI',
      }),
    });
    assert.equal(create2.status, 201);
    const body2 = (await create2.json()) as { key: Record<string, unknown> };
    assert.notEqual(body2.key.keyId, keyId1);
    assert.equal(body2.key.maskedApiKey, '••••••••3456');

    const createCustom = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({
        provider: 'Custom',
        apiKey: aliceCustomKey,
        label: 'OpenRouter Studio',
        providerLabel: 'OpenRouter',
        apiBaseUrl: 'https://openrouter.ai/api/v1/',
      }),
    });
    assert.equal(createCustom.status, 201);
    const customBody = (await createCustom.json()) as { key: Record<string, unknown> };
    assert.equal(customBody.key.provider, 'Custom');
    assert.equal(customBody.key.providerLabel, 'OpenRouter');
    assert.equal(customBody.key.apiBaseUrl, 'https://openrouter.ai/api/v1');
    assert.equal(customBody.key.maskedApiKey, '••••••••7788');

    // 2. Bob creates his own Gemini key
    const bobCreate = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_bob',
      },
      body: JSON.stringify({
        provider: 'Gemini',
        apiKey: bobRawKey,
        label: 'Bob Gemini',
      }),
    });
    assert.equal(bobCreate.status, 201);
    const bobBody = (await bobCreate.json()) as { key: Record<string, unknown> };
    const bobKeyId = String(bobBody.key.keyId);

    // 3. Verify vault file on disk never stores raw keys and decrypts cleanly with AES-256-GCM + AAD
    const vaultRawText = fs.readFileSync(path.join(ctx.tempDir, 'api_keys_vault.json'), 'utf8');
    assert.equal(vaultRawText.includes(aliceRawKey1), false);
    assert.equal(vaultRawText.includes(aliceRawKey2), false);
    assert.equal(vaultRawText.includes(aliceCustomKey), false);
    assert.equal(vaultRawText.includes(bobRawKey), false);

    const access = getApiKeyAccessForUser(keyId1, 'uid_alice');
    assert.equal(access.status, 'ok');
    if (access.status === 'ok') {
      const decrypted = decryptApiKey(access.record, {
        aad: buildKeyEncryptionAad('uid_alice', keyId1),
        masterKeyOverride: TEST_MASTER_KEY,
      });
      assert.equal(decrypted, aliceRawKey1);
    }

    // 4. GET /api/keys returns only each user's own safe metadata
    const aliceListRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(aliceListRes.status, 200);
    const aliceList = (await aliceListRes.json()) as { keys: Array<Record<string, unknown>> };
    assert.equal(aliceList.keys.length, 3);
    assert.ok(aliceList.keys.every((k) => k.userId === 'uid_alice'));
    assert.ok(aliceList.keys.every((k) => !('encryptedApiKey' in k) && !('iv' in k) && !('authTag' in k)));

    const bobListRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobListRes.status, 200);
    const bobList = (await bobListRes.json()) as { keys: Array<Record<string, unknown>> };
    assert.equal(bobList.keys.length, 1);
    assert.equal(bobList.keys[0].keyId, bobKeyId);

    // 5. Cross-user isolation on GET, PATCH, DELETE
    const bobReadAlice = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobReadAlice.status, 403);

    const bobPatchAlice = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_bob',
      },
      body: JSON.stringify({ label: 'Hijacked' }),
    });
    assert.equal(bobPatchAlice.status, 403);

    const bobDeleteAlice = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobDeleteAlice.status, 403);

    // 6. Owner GET and PATCH safe metadata, reject immutable/secret PATCH fields
    const aliceGetSingle = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(aliceGetSingle.status, 200);

    const alicePatchSecret = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({ encryptedApiKey: 'tamper' }),
    });
    assert.equal(alicePatchSecret.status, 400);

    const alicePatchLabel = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({ label: 'Updated Primary OpenAI' }),
    });
    assert.equal(alicePatchLabel.status, 200);
    const patchedBody = (await alicePatchLabel.json()) as { key: Record<string, unknown> };
    assert.equal(patchedBody.key.label, 'Updated Primary OpenAI');

    const rotatedSecret = 'sk-proj-alice-rotated-secret-6789';
    const rotateRes = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({ apiKey: rotatedSecret }),
    });
    assert.equal(rotateRes.status, 200);
    const rotatedBody = (await rotateRes.json()) as { key: Record<string, unknown> };
    assert.equal(rotatedBody.key.maskedApiKey, '••••••••6789');
    assert.equal(rotatedBody.key.connectionStatus, 'untested');
    assert.equal(rotatedBody.key.lastTestedAt, null);
    assert.equal('apiKey' in rotatedBody.key, false);
    assert.equal('encryptedApiKey' in rotatedBody.key, false);
    const rotatedAccess = getApiKeyAccessForUser(keyId1, 'uid_alice');
    assert.equal(rotatedAccess.status, 'ok');
    if (rotatedAccess.status === 'ok') {
      assert.equal(
        decryptApiKey(
          rotatedAccess.record,
          { aad: buildKeyEncryptionAad('uid_alice', keyId1), masterKeyOverride: TEST_MASTER_KEY }
        ),
        rotatedSecret
      );
    }
    const rotatedVaultText = fs.readFileSync(path.join(ctx.tempDir, 'api_keys_vault.json'), 'utf8');
    assert.equal(rotatedVaultText.includes(rotatedSecret), false);

    const customKeyId = String(customBody.key.keyId);
    const patchCustomGood = await fetch(`${ctx.baseUrl}/api/keys/${customKeyId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({
        label: 'Updated OpenRouter Studio',
        providerLabel: 'Together AI',
        apiBaseUrl: 'https://api.together.xyz/v1/',
      }),
    });
    assert.equal(patchCustomGood.status, 200);
    const patchCustomGoodBody = (await patchCustomGood.json()) as { key: Record<string, unknown> };
    assert.equal(patchCustomGoodBody.key.label, 'Updated OpenRouter Studio');
    assert.equal(patchCustomGoodBody.key.providerLabel, 'Together AI');
    assert.equal(patchCustomGoodBody.key.apiBaseUrl, 'https://api.together.xyz/v1');

    const patchCustomBadUrl = await fetch(`${ctx.baseUrl}/api/keys/${customKeyId}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token_alice',
      },
      body: JSON.stringify({ apiBaseUrl: 'http://insecure.example.com/v1' }),
    });
    assert.equal(patchCustomBadUrl.status, 400);

    // 7. Owner DELETE removes key and subsequent GET returns 404
    const aliceDelete = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(aliceDelete.status, 200);
    const afterDeleteGet = await fetch(`${ctx.baseUrl}/api/keys/${keyId1}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(afterDeleteGet.status, 404);

    // 8. Verify no raw API key ever appeared in console logs
    const joinedLogs = capturedLogs.join('\n');
    for (const secret of [aliceRawKey1, aliceRawKey2, aliceCustomKey, bobRawKey, rotatedSecret]) {
      assert.equal(joinedLogs.includes(secret), false);
    }
  } finally {
    console.log = origLog;
    console.error = origError;
    console.warn = origWarn;
    await ctx.close();
  }
});

test('POST /api/keys validates providers, rejects SSRF/HTTP custom URLs, enforces 16KB cap and rate limits', async () => {
  const ctx = await startTestVaultServer({
    masterKeyOverride: TEST_MASTER_KEY,
    writeRateLimitMax: 5,
  });
  try {
    // Unsupported provider
    const badProvider = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'UnknownVendor', apiKey: 'sk-12345678' }),
    });
    assert.equal(badProvider.status, 400);

    // Non-HTTPS or private SSRF custom URL
    for (const badUrl of [
      'http://api.example.com/v1',
      'https://localhost:8443/v1',
      'https://169.254.169.254/latest/meta-data',
      'https://127.0.0.1/v1',
    ]) {
      const ssrfRes = await fetch(`${ctx.baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({
          provider: 'Custom',
          apiKey: 'sk-custom-12345678',
          apiBaseUrl: badUrl,
        }),
      });
      assert.equal(ssrfRes.status, 400);
    }

    // Oversized > 16KB body rejected with 413
    const hugeRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({
        provider: 'Claude',
        apiKey: 'sk-ant-12345678',
        label: 'x'.repeat(20_000),
      }),
    });
    assert.equal(hugeRes.status, 413);

    // Rate limit enforcement (>5 write requests triggers 429)
    let got429 = false;
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${ctx.baseUrl}/api/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_bob' },
        body: JSON.stringify({ provider: 'Claude', apiKey: `sk-ant-key-${i}-9999` }),
      });
      if (r.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true);
  } finally {
    await ctx.close();
  }
});

test('missing BYOK_MASTER_KEY returns 503 on POST /api/keys while GET /api/keys returns empty list safely', async () => {
  const original = process.env.BYOK_MASTER_KEY;
  delete process.env.BYOK_MASTER_KEY;
  const ctx = await startTestVaultServer();
  try {
    const listRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { keys: unknown[] };
    assert.deepEqual(listBody.keys, []);

    const createRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'OpenAI', apiKey: 'sk-test-1234567890' }),
    });
    assert.equal(createRes.status, 503);
    const errBody = (await createRes.json()) as { code?: string };
    assert.equal(errBody.code, 'VAULT_MASTER_KEY_MISSING');
  } finally {
    if (original === undefined) {
      delete process.env.BYOK_MASTER_KEY;
    } else {
      process.env.BYOK_MASTER_KEY = original;
    }
    await ctx.close();
  }
});

test('POST /api/keys auto-numbers Key 1..N and DELETE /api/keys/:keyId renumbers remaining keys without gaps', async () => {
  const ctx = await startTestVaultServer({ masterKeyOverride: TEST_MASTER_KEY });
  try {
    const raw1 = 'sk-proj-seq-one-1111';
    const raw2 = 'sk-proj-seq-two-2222';
    const raw3 = 'sk-proj-seq-three-3333';
    const raw4 = 'sk-proj-seq-four-4444';

    const r1 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'OpenAI', apiKey: raw1 }),
    });
    assert.equal(r1.status, 201);
    const k1 = ((await r1.json()) as { key: Record<string, unknown> }).key;
    assert.equal(k1.keyName, 'Key 1');
    assert.equal(k1.label, 'Key 1');

    const r2 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'Gemini', apiKey: raw2 }),
    });
    assert.equal(r2.status, 201);
    const k2 = ((await r2.json()) as { key: Record<string, unknown> }).key;
    assert.equal(k2.keyName, 'Key 2');
    assert.equal(k2.label, 'Key 2');

    const r3 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'Claude', apiKey: raw3 }),
    });
    assert.equal(r3.status, 201);
    const k3 = ((await r3.json()) as { key: Record<string, unknown> }).key;
    assert.equal(k3.keyName, 'Key 3');
    assert.equal(k3.label, 'Key 3');

    // Delete Key 2 -> Key 3 must renumber to Key 2 with same internal keyId
    const delRes = await fetch(`${ctx.baseUrl}/api/keys/${String(k2.keyId)}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(delRes.status, 200);
    const delBody = (await delRes.json()) as {
      deleted: boolean;
      keyId: string;
      keys: Array<Record<string, unknown>>;
    };
    assert.equal(delBody.deleted, true);
    assert.deepEqual(
      delBody.keys.map((k) => ({ keyId: k.keyId, keyName: k.keyName, label: k.label })),
      [
        { keyId: k1.keyId, keyName: 'Key 1', label: 'Key 1' },
        { keyId: k3.keyId, keyName: 'Key 2', label: 'Key 2' },
      ]
    );

    // GET /api/keys confirms sequential gap-free list
    const listRes = await fetch(`${ctx.baseUrl}/api/keys`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(listRes.status, 200);
    const listBody = (await listRes.json()) as { keys: Array<Record<string, unknown>> };
    assert.deepEqual(
      listBody.keys.map((k) => ({ keyId: k.keyId, keyName: k.keyName })),
      [
        { keyId: k1.keyId, keyName: 'Key 1' },
        { keyId: k3.keyId, keyName: 'Key 2' },
      ]
    );

    // Adding another key becomes Key 3
    const r4 = await fetch(`${ctx.baseUrl}/api/keys`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ provider: 'OpenAI', apiKey: raw4 }),
    });
    assert.equal(r4.status, 201);
    const k4 = ((await r4.json()) as { key: Record<string, unknown> }).key;
    assert.equal(k4.keyName, 'Key 3');
    assert.equal(k4.label, 'Key 3');
  } finally {
    await ctx.close();
  }
});

