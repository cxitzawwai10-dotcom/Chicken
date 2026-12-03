# Cinematic AI Studio — Account-Free Local Security Specification

## 1. Access model

- The application does not use Firebase Authentication, Google Sign-In, email/password accounts, Firebase App, or Firestore.
- Android opens directly into Studio after the native Keystore-backed Device Identity plugin initializes a device-local session.
- The local session is not a remote authentication credential. A device owner UID is a storage namespace only and must never be accepted as proof of identity by a server.
- Browser preview may open the mock workspace directly. It must not fabricate an Android Keystore identity or enable remote API access.

## 2. Local data ownership

- Android SQLCipher projects, checkpoints, revisions, migration backups, and API-key metadata are scoped to the active native device owner.
- API-key plaintext is accepted only transiently by the native KeyVault save/rotation methods and sealed with Android Keystore AES-GCM before storage.
- Raw API keys, ciphertext, IVs, and secrets must not be returned to JavaScript, written to logs, or included in backups.
- Existing owner namespaces and key-encryption AAD must not be rewritten during Local Mode activation.
- If multiple owners, damaged legacy data, a Keystore mismatch, or an unverifiable migration is detected, fail closed and preserve all source data. Never silently create a new owner over existing data.

## 3. Native authorization boundary

- Native Device Identity is the only component permitted to activate a local owner.
- Native KeyVault and NativeAiHttp must require the active owner from `ActiveSessionOwnerHolder` and reject caller-supplied owner mismatches.
- Session epochs must invalidate in-flight work after owner teardown or transition.
- JavaScript-provided owner IDs alone are never sufficient to unlock native storage or API keys.

## 4. AI request routing

- Android Local Mode uses Native Direct HTTPS through the native bridge. API keys are resolved natively by key ID.
- Local Mode must not fall back to browser fetch or Server Gateway when required native plugins are unavailable.
- Provider 401 responses must not clear the local device identity or erase local projects/API keys.
- API-key failures are surfaced as provider errors, not account-login failures.

## 5. Server Gateway

- Server Gateway is disabled in the account-free release.
- The default server authentication middleware fails closed until a secure device-key challenge/registration and signature-verification flow is implemented.
- Do not trust a device UID, arbitrary bearer string, client-supplied owner UID, or unsigned request as server authentication.
- Server-side encrypted API-key storage and AI Gateway routes must remain inaccessible without a verified server credential.

## 6. Verification requirements

- CI must pass TypeScript checks, automated tests, web build, Android debug/release compilation, and JVM unit tests.
- Physical Android validation must verify direct Studio entry, restart persistence, owner isolation, API-key save/list/test/delete, Native Direct generation, and fail-closed behavior for ambiguous legacy data.
- Never clear app storage, uninstall, reset SQLCipher, or delete browser cache during migration tests without a verified backup.
