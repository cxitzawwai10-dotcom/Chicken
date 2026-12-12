import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = process.cwd();

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function extractTsInterfaceMethodNames(tsSource: string, interfaceName: string): string[] {
  const startIdx = tsSource.indexOf(`export interface ${interfaceName}`);
  assert.ok(startIdx >= 0, `Could not find interface ${interfaceName}`);
  const openBrace = tsSource.indexOf('{', startIdx);
  let depth = 0;
  let endIdx = -1;
  for (let i = openBrace; i < tsSource.length; i++) {
    if (tsSource[i] === '{') depth++;
    else if (tsSource[i] === '}') {
      depth--;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }
  assert.ok(endIdx > openBrace, `Could not parse body of ${interfaceName}`);
  const body = tsSource.slice(openBrace + 1, endIdx);
  const methods: string[] = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*\(/);
    if (m) methods.push(m[1]);
  }
  return methods;
}

function extractKotlinPluginMethods(ktSource: string): string[] {
  const matches = ktSource.matchAll(/@PluginMethod(?:\([^)]*\))?\s+fun\s+([a-zA-Z0-9_]+)\s*\(/g);
  return Array.from(matches, (m) => m[1]);
}

test('Stage 3 Step 3: all TypeScript Capacitor plugin methods have matching Kotlin @PluginMethod implementations', () => {
  const checks = [
    {
      tsPath: 'src/core/storage/NativeStoragePlugin.ts',
      interfaceName: 'NativeStoragePlugin',
      ktPath: 'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeStoragePlugin.kt',
      pluginName: 'NativeStorage',
    },
    {
      tsPath: 'src/core/ai/NativeKeyVaultPlugin.ts',
      interfaceName: 'NativeKeyVaultPlugin',
      ktPath: 'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeKeyVaultPlugin.kt',
      pluginName: 'NativeKeyVault',
    },
    {
      tsPath: 'src/core/ai/NativeAiHttpPlugin.ts',
      interfaceName: 'NativeAiHttpPlugin',
      ktPath: 'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeAiHttpPlugin.kt',
      pluginName: 'NativeAiHttp',
    },
    {
      tsPath: 'src/core/NativeDeviceIdentityPlugin.ts',
      interfaceName: 'NativeDeviceIdentityPlugin',
      ktPath: 'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeDeviceIdentityPlugin.kt',
      pluginName: 'NativeDeviceIdentity',
    },
  ];

  for (const check of checks) {
    const tsSource = readRepoFile(check.tsPath);
    const ktSource = readRepoFile(check.ktPath);

    assert.ok(
      ktSource.includes(`@CapacitorPlugin(name = "${check.pluginName}")`),
      `${check.ktPath} must declare @CapacitorPlugin(name = "${check.pluginName}")`
    );

    const tsMethods = extractTsInterfaceMethodNames(tsSource, check.interfaceName);
    const ktMethods = extractKotlinPluginMethods(ktSource);

    assert.ok(tsMethods.length > 0, `No methods extracted from ${check.interfaceName}`);
    for (const method of tsMethods) {
      assert.ok(
        ktMethods.includes(method),
        `${check.ktPath} is missing @PluginMethod fun ${method}(call: PluginCall) required by ${check.tsPath}`
      );
    }
  }
});

test('Stage 3 Step 3: MainActivity registers all four native plugins without duplicates and security invariants hold', () => {
  const mainActivity = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/MainActivity.kt'
  );
  for (const pluginClass of ['NativeStoragePlugin', 'NativeKeyVaultPlugin', 'NativeAiHttpPlugin', 'NativeDeviceIdentityPlugin']) {
    const occurrences = mainActivity.split(`registerPlugin(${pluginClass}::class.java)`).length - 1;
    assert.equal(occurrences, 1, `MainActivity.kt must register ${pluginClass} exactly once`);
  }

  const ownerHolder = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/security/ActiveSessionOwnerHolder.kt'
  );
  // ActiveSessionOwnerHolder must fail closed when activeOwnerUid is null
  assert.ok(
    !ownerHolder.includes('if (active != null && active != cleanRequested)'),
    'ActiveSessionOwnerHolder must fail closed when activeOwnerUid is null'
  );
  assert.ok(
    ownerHolder.includes('val active = activeOwnerUid.get()\n      ?: throw SecurityException'),
    'ActiveSessionOwnerHolder must throw SecurityException when activeOwnerUid is null'
  );

  const keyVaultKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeKeyVaultPlugin.kt'
  );
  const aiHttpKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeAiHttpPlugin.kt'
  );
  const storageKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeStoragePlugin.kt'
  );

  // Never log raw exceptions via call.reject(..., ex) that could leak secrets into logcat
  for (const [label, src] of [
    ['NativeKeyVaultPlugin.kt', keyVaultKt],
    ['NativeAiHttpPlugin.kt', aiHttpKt],
    ['NativeStoragePlugin.kt', storageKt],
  ] as const) {
    assert.ok(!src.includes('android.util.Log'), `${label} must not log raw payloads via android.util.Log`);
    assert.ok(src.includes('handleOnDestroy()'), `${label} must clean up resources in handleOnDestroy()`);
  }

  // Native KeyVault owner binding must rely only on the native device-local identity.
  assert.ok(keyVaultKt.includes('ActiveSessionOwnerHolder.isActiveLocalSession()'));
  assert.ok(keyVaultKt.includes('ActiveSessionOwnerHolder.requireAuthorizedOwner(requestedOwner)'));
  assert.ok(keyVaultKt.includes('native device-local identity'));
  assert.ok(!keyVaultKt.includes('verifyFirebaseIdToken'));
  assert.ok(!keyVaultKt.includes('identitytoolkit.googleapis.com'));
  assert.ok(!keyVaultKt.includes('firebaseApiKey'));

  // NativeAiHttpPlugin must enforce SsrfGuard, redirect checks, provider key matching, and byte wiping
  assert.ok(aiHttpKt.includes('SsrfGuard.validateProviderRequestUrl'));
  assert.ok(aiHttpKt.includes('SsrfGuard.ensureNoRedirectStatus'));
  assert.ok(aiHttpKt.includes('row.provider != provider'));
  assert.ok(aiHttpKt.includes('Arrays.fill(it, 0.toByte())'));

  // NativeStoragePlugin must never fall back to unencrypted SQLite
  assert.ok(!storageKt.includes('SQLiteOpenHelper'));
  assert.ok(storageKt.includes('StudioSqlCipherOpenHelper.getInstance'));
});

test('Local Mode owner adoption remains native-only and never rewrites legacy owner data', () => {
  const identityKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeDeviceIdentityPlugin.kt'
  );
  const keyManagerKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/security/KeystoreMasterKeyManager.kt'
  );
  const ownerHolderKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/security/ActiveSessionOwnerHolder.kt'
  );
  assert.ok(identityKt.includes('StudioSqlCipherOpenHelper.getInstance'));
  assert.ok(identityKt.includes('existingOwners.singleOrNull()'));
  assert.ok(identityKt.includes('databaseOwner != browserOwnerCandidate'));
  assert.ok(identityKt.includes('ActiveSessionOwnerHolder.setActiveLocalOwnerIfSessionUnchanged'));
  assert.ok(identityKt.includes('ActiveSessionOwnerHolder.invalidatePendingSessionTransitions'));
  assert.ok(identityKt.includes('ActiveSessionOwnerHolder.getActiveOwner() != null'));
  assert.ok(identityKt.includes('!ActiveSessionOwnerHolder.isActiveLocalSession()'));
  assert.ok(!identityKt.includes('call.getString("ownerUid")'));
  assert.ok(keyManagerKt.includes('existingOwnerUid: String? = null'));
  assert.ok(keyManagerKt.includes('expectedExistingOwner != null && value != expectedExistingOwner'));
  assert.ok(keyManagerKt.includes('sealed local device identity does not match the existing data owner'));
  assert.ok(keyManagerKt.includes('PREF_LOCAL_DEVICE_ID_SEALED'));
  assert.ok(ownerHolderKt.includes('fun isActiveLocalSession()'));
});

test('Stage 3 Step 5: Kotlin security, SSRF, SQLCipher, and ProGuard hardening invariants hold', () => {
  const ssrfGuardKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/security/SsrfGuard.kt'
  );
  assert.ok(ssrfGuardKt.includes('Proxy.NO_PROXY'));
  assert.ok(ssrfGuardKt.includes('SsrfSocketGuardEventListener'));
  assert.ok(ssrfGuardKt.includes('connectStart('));
  assert.ok(ssrfGuardKt.includes('SsrfSafeDns'));
  assert.ok(ssrfGuardKt.includes('followRedirects(false)'));
  assert.ok(ssrfGuardKt.includes('followSslRedirects(false)'));

  const aiHttpKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeAiHttpPlugin.kt'
  );
  assert.ok(aiHttpKt.includes('ActiveSessionOwnerHolder.registerTransitionListener'));
  assert.ok(aiHttpKt.includes('ActiveSessionOwnerHolder.requireAuthorizedSession'));
  assert.ok(aiHttpKt.includes('ActiveSessionOwnerHolder.requireSessionStillValid'));
  assert.ok(aiHttpKt.includes('callRegistry.cancelAll()'));

  const keyVaultKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeKeyVaultPlugin.kt'
  );
  assert.ok(keyVaultKt.includes('ActiveSessionOwnerHolder.registerTransitionListener'));
  assert.ok(keyVaultKt.includes('ActiveSessionOwnerHolder.requireAuthorizedSession'));
  assert.ok(keyVaultKt.includes('ActiveSessionOwnerHolder.isSessionValid(session)'));

  const storageKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/plugins/NativeStoragePlugin.kt'
  );
  assert.ok(storageKt.includes('NativeStorageAuthorizationPolicy.requireAuthorizedSessionOwner'));
  assert.ok(storageKt.includes('NativeStorageAuthorizationPolicy.requireAuthorizedSessionPayload'));
  assert.ok(storageKt.includes('fun resolveForSession('));
  assert.ok(storageKt.includes('ActiveSessionOwnerHolder.withAuthorizedSessionDispatch(session)'));
  assert.ok(storageKt.includes('resolveForSession(call, session'));

  const sqlCipherKt = readRepoFile(
    'android/app/src/main/java/com/cinematicaistudio/novelengine/storage/StudioSqlCipherOpenHelper.kt'
  );
  assert.ok(sqlCipherKt.includes('SELECT count(*) FROM sqlite_master'));
  assert.ok(sqlCipherKt.includes('chapterRowExistsForOwner'));
  assert.ok(sqlCipherKt.includes('requireNoForeignOwner'));
  // Ensure restoreProjectsAtomic validates ownership BEFORE executing any DELETE statements
  const restoreIdx = sqlCipherKt.indexOf('fun restoreProjectsAtomic(');
  assert.ok(restoreIdx >= 0);
  const restoreSlice = sqlCipherKt.slice(restoreIdx);
  const preValidateIdx = restoreSlice.indexOf('requireNoForeignOwner');
  const firstDeleteIdx = restoreSlice.indexOf('db.delete(');
  assert.ok(preValidateIdx >= 0 && firstDeleteIdx > preValidateIdx);

  const proguardRules = readRepoFile('android/app/proguard-rules.pro');
  assert.ok(proguardRules.includes('com.cinematicaistudio.novelengine.security.**'));
  assert.ok(proguardRules.includes('com.cinematicaistudio.novelengine.storage.**'));
});
