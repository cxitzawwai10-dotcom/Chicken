import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  decryptApiKey,
  encryptApiKey,
  isMasterKeyConfigured,
  maskApiKey,
  resolveMasterKeyBuffer,
  VAULT_AUTH_TAG_BYTES,
  VAULT_IV_BYTES,
  VaultCryptoError,
} from './cryptoVault';

const TEST_HEX_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const TEST_B64_MASTER_KEY = crypto.randomBytes(32).toString('base64');
const TEST_PASSPHRASE_MASTER_KEY = 'cinematic-studio-super-secret-passphrase-2026';

test('resolveMasterKeyBuffer supports 64-char hex, 32-byte base64, and >=16-char passphrase', () => {
  const hexBuf = resolveMasterKeyBuffer(TEST_HEX_MASTER_KEY);
  assert.equal(hexBuf.length, 32);

  const b64Buf = resolveMasterKeyBuffer(TEST_B64_MASTER_KEY);
  assert.equal(b64Buf.length, 32);

  const passBuf1 = resolveMasterKeyBuffer(TEST_PASSPHRASE_MASTER_KEY);
  const passBuf2 = resolveMasterKeyBuffer(TEST_PASSPHRASE_MASTER_KEY);
  assert.equal(passBuf1.length, 32);
  assert.deepEqual(passBuf1, passBuf2);
});

test('missing or short BYOK_MASTER_KEY fails cleanly without hardcoded fallback', () => {
  const original = process.env.BYOK_MASTER_KEY;
  try {
    delete process.env.BYOK_MASTER_KEY;
    assert.equal(isMasterKeyConfigured(), false);
    assert.throws(
      () => resolveMasterKeyBuffer(),
      (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_MASTER_KEY_MISSING'
    );
    assert.throws(
      () => encryptApiKey('sk-test-1234567890'),
      (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_MASTER_KEY_MISSING'
    );

    assert.throws(
      () => resolveMasterKeyBuffer('too-short'),
      (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_MASTER_KEY_INVALID'
    );
  } finally {
    if (original === undefined) {
      delete process.env.BYOK_MASTER_KEY;
    } else {
      process.env.BYOK_MASTER_KEY = original;
    }
  }
});

test('encryptApiKey and decryptApiKey roundtrip across all master key formats with AAD binding', () => {
  const secret = 'sk-proj-abc123def456ghi789jkl012mno345pqr678';
  const aad = 'uid_alice:KEY_001';

  for (const keyFormat of [TEST_HEX_MASTER_KEY, TEST_B64_MASTER_KEY, TEST_PASSPHRASE_MASTER_KEY]) {
    const encrypted = encryptApiKey(secret, { aad, masterKeyOverride: keyFormat });
    assert.equal(encrypted.algorithm, 'aes-256-gcm');
    assert.equal(Buffer.from(encrypted.iv, 'base64').length, VAULT_IV_BYTES);
    assert.equal(Buffer.from(encrypted.authTag, 'base64').length, VAULT_AUTH_TAG_BYTES);
    assert.notEqual(encrypted.encryptedApiKey, secret);

    const decrypted = decryptApiKey(encrypted, { aad, masterKeyOverride: keyFormat });
    assert.equal(decrypted, secret);
  }
});

test('encryptApiKey generates a unique random 12-byte IV on every call', () => {
  const secret = 'AIzaSyTestKey1234567890abcdef';
  const first = encryptApiKey(secret, { aad: 'u1:k1', masterKeyOverride: TEST_HEX_MASTER_KEY });
  const second = encryptApiKey(secret, { aad: 'u1:k1', masterKeyOverride: TEST_HEX_MASTER_KEY });

  assert.notEqual(first.iv, second.iv);
  assert.notEqual(first.encryptedApiKey, second.encryptedApiKey);
  assert.notEqual(first.authTag, second.authTag);
});

test('decryptApiKey rejects tampered ciphertext, tampered IV, tampered authTag, wrong AAD, and wrong key', () => {
  const aad = 'uid_alice:KEY_001';
  const encrypted = encryptApiKey('sk-ant-api03-secret-token-xyz', {
    aad,
    masterKeyOverride: TEST_HEX_MASTER_KEY,
  });

  // Tamper ciphertext byte
  const cipherBuf = Buffer.from(encrypted.encryptedApiKey, 'base64');
  cipherBuf[0] ^= 0xff;
  assert.throws(
    () =>
      decryptApiKey(
        { ...encrypted, encryptedApiKey: cipherBuf.toString('base64') },
        { aad, masterKeyOverride: TEST_HEX_MASTER_KEY }
      ),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_DECRYPTION_FAILED'
  );

  // Tamper authTag byte
  const tagBuf = Buffer.from(encrypted.authTag, 'base64');
  tagBuf[0] ^= 0xff;
  assert.throws(
    () =>
      decryptApiKey(
        { ...encrypted, authTag: tagBuf.toString('base64') },
        { aad, masterKeyOverride: TEST_HEX_MASTER_KEY }
      ),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_DECRYPTION_FAILED'
  );

  // Tamper IV byte
  const ivBuf = Buffer.from(encrypted.iv, 'base64');
  ivBuf[0] ^= 0xff;
  assert.throws(
    () =>
      decryptApiKey(
        { ...encrypted, iv: ivBuf.toString('base64') },
        { aad, masterKeyOverride: TEST_HEX_MASTER_KEY }
      ),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_DECRYPTION_FAILED'
  );

  // Wrong AAD (cross-user or cross-key swap attempt)
  assert.throws(
    () =>
      decryptApiKey(encrypted, {
        aad: 'uid_bob:KEY_001',
        masterKeyOverride: TEST_HEX_MASTER_KEY,
      }),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_DECRYPTION_FAILED'
  );

  // Wrong master key
  assert.throws(
    () =>
      decryptApiKey(encrypted, {
        aad,
        masterKeyOverride: TEST_B64_MASTER_KEY,
      }),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_DECRYPTION_FAILED'
  );

  // Invalid IV length & malformed base64
  assert.throws(
    () =>
      decryptApiKey(
        { ...encrypted, iv: Buffer.from('short').toString('base64') },
        { aad, masterKeyOverride: TEST_HEX_MASTER_KEY }
      ),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_INVALID_PAYLOAD'
  );
  assert.throws(
    () =>
      decryptApiKey(
        { ...encrypted, authTag: 'not!valid!base64!' },
        { aad, masterKeyOverride: TEST_HEX_MASTER_KEY }
      ),
    (err: unknown) => err instanceof VaultCryptoError && err.code === 'VAULT_INVALID_PAYLOAD'
  );
});

test('maskApiKey safely masks long, medium, short, empty, and invalid values', () => {
  assert.equal(maskApiKey('sk-proj-1234567890abcdef9876'), '••••••••9876');
  assert.equal(maskApiKey('AIzaSyD987654321WXYZ'), '••••••••WXYZ');
  assert.equal(maskApiKey('12345678'), '••••78');
  assert.equal(maskApiKey('12345'), '••••45');
  assert.equal(maskApiKey('1234'), '••••');
  assert.equal(maskApiKey('ab'), '••••');
  assert.equal(maskApiKey('   '), '••••••••');
  assert.equal(maskApiKey(''), '••••••••');
  assert.equal(maskApiKey(null), '••••••••');
  assert.equal(maskApiKey(undefined), '••••••••');
  assert.equal(maskApiKey(123456), '••••••••');
});
