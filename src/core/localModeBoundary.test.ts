import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), 'utf8');
}

const localSessionSource = readSource('src/core/localSession.ts');
const localIdentitySource = readSource('src/core/localDeviceIdentity.ts');
const nativeStudioStorageSource = readSource('src/core/storage/nativeStudioService.ts');
const nativeKeyVaultSource = readSource('src/core/ai/keyVaultClient.ts');

test('Local Mode session is a device-local boundary, not a Firebase user session', () => {
  assert.match(localSessionSource, /kind:\s*'local'/);
  assert.match(localSessionSource, /identityType:\s*'device-local'/);
  assert.match(localSessionSource, /authenticated:\s*false/);
  assert.match(localSessionSource, /gatewayAuthorized:\s*false/);
  assert.doesNotMatch(localSessionSource, /from\s+['"]firebase/);
});

test('Local device identity persists through local storage without remote identity services', () => {
  assert.match(localIdentitySource, /chicken\.local-device-identity\.v1/);
  assert.match(localIdentitySource, /window\.localStorage/);
  assert.match(localIdentitySource, /cryptoProvider\.randomUUID/);
  assert.doesNotMatch(localIdentitySource, /from\s+['"]firebase/);
});

test('Studio projects and API-key vault use native local storage boundaries', () => {
  assert.match(nativeStudioStorageSource, /NativeStorage/);
  assert.match(nativeStudioStorageSource, /NativeStoragePlugin/);
  assert.match(nativeKeyVaultSource, /NativeKeyVault/);
  assert.match(nativeKeyVaultSource, /getActiveLocalSession/);
  for (const source of [nativeStudioStorageSource, nativeKeyVaultSource]) {
    assert.doesNotMatch(source, /from\s+['"]firebase/);
  }
});
