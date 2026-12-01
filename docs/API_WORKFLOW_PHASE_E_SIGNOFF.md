# API Workflow — Phase E Final Sign-off Preflight

**Audit date:** 2026-12-02  
**Repository:** `cxitzawwai10-dotcom/Chicken`  
**Audited base:** `d93578b25f116b380e6d1921a954d0feca3f4d80`  
**Status:** BLOCKED — preflight recorded; final sign-off not granted.

## 1. Verified repository and CI state

- PR #4 (API Manager Server Gateway ON/OFF toggle) is merged.
- PR #7 (Android Gateway authentication and vault routing) is merged.
- Main CI run [46702284881](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/46702284881) completed successfully.
- Verification job: type check and web build succeeded; automated tests report **377 passed, 0 failed**.
- Android job: Debug APK assembly and JVM unit tests completed with **BUILD SUCCESSFUL**; APK artifact was uploaded.
- Phase E preflight documentation PR #8 is merged. Its Verify and Android Build jobs both passed.

## 2. Architecture sign-off checks

| Requirement | Evidence/status |
|---|---|
| Android Native Direct is the default route | Implemented; Gateway preference defaults OFF |
| Server Gateway remains optional | Implemented; API Manager toggle controls AI generation transport |
| Gateway uses authenticated backend API path | Implemented in merged PR #7 |
| Gateway mode uses backend encrypted key vault | Implemented in merged PR #7 |
| Native Direct uses Android-local vault | Implemented |
| Gateway OFF does not intentionally disable auth/account/project backend services | Toggle scope is AI generation transport only; code-level behavior covered by tests |
| Real Android device behavior | NOT VERIFIED |
| Real provider live requests for all configured providers | NOT VERIFIED |
| End-to-end production backend connectivity from APK | BLOCKED / NOT VERIFIED |
| Durable production project/backup storage | NOT VERIFIED; current implementation writes under `.studio_data/` |

## 3. Release blockers

### B1 — Backend origin missing from CI build

The logs for run `46702284881` show both `VITE_API_BASE_URL` and `APP_URL` empty in the verify and Android build jobs. The repository workflow reads these from Actions variables/secrets, but no value was present in this run.

The Android app bundles its frontend under a local Capacitor origin. Without a configured deployed Chicken backend HTTPS origin, backend-backed account/project APIs and optional Server Gateway requests cannot reach the hosted backend. The application now fails clearly for native `/api/*` requests when this origin is absent; a successful APK build does not prove backend connectivity.

**Required external configuration:** set repository Actions variable `VITE_API_BASE_URL` to the actual deployed Chicken backend HTTPS origin (or set `APP_URL` as documented), then rebuild and inspect the build log to confirm the value is present. Do not substitute a guessed URL.

### B2 — Backend deployment and Gateway prerequisites

Before enabling Gateway in a real environment, verify the deployed backend is reachable and configured with `BYOK_MASTER_KEY`, Firebase Admin Application Default Credentials for the correct Firebase project, and the intended CORS allowlist. These deployment values cannot be inferred from source code.

### B3 — Durable project and backup storage

The current `server/storage.ts` implementation stores project database and backup files under `.studio_data/` relative to the server working directory. No external database or object-storage adapter is configured in the audited path.

Production hosting must mount durable persistent storage at `.studio_data/` and preserve it across restarts/redeployments, or the app must first be migrated to a durable database/object store. Verify project create/update/read and backup/restore after a backend restart. Ephemeral container storage is not acceptable for production project data.

### B4 — Physical Android device verification

Install the APK built with the correct backend origin and verify login/logout/account switching, local key vault, Native Direct generation, Gateway toggle ON/OFF, backend key vault, streaming, cancel/timeout/retry, and project persistence on an actual device.

### B5 — Live provider verification

Using user-owned valid provider credentials, execute real requests for OpenAI, Gemini, Claude, and Custom Provider in Native Direct and Gateway modes where supported. Record provider/model, transport, result, latency, usage, and sanitized error details. Never store raw API keys in the report or logs.

## 4. Final sign-off checklist

- [x] PR #4 merged.
- [x] PR #7 merged.
- [x] Main CI run #46702284881 passed.
- [x] 377 automated tests passed, 0 failed.
- [x] Android Debug APK and JVM unit-test build passed.
- [x] PR #8 Phase E preflight documentation merged and both CI jobs passed.
- [x] Native Direct default / optional Gateway architecture retained in code.
- [ ] Configure actual backend HTTPS origin in CI.
- [ ] Deploy backend with Firebase Admin credentials, `BYOK_MASTER_KEY`, and correct CORS configuration.
- [ ] Provide durable `.studio_data/` storage or migrate to durable database/object storage.
- [ ] Rebuild APK with configured backend origin and verify it is embedded.
- [ ] Verify backend auth, CORS, Gateway key encryption, and project/backup persistence across restart.
- [ ] Install and test on a physical Android device.
- [ ] Complete real provider live tests.
- [ ] Review production logs and usage/error handling.
- [ ] Issue final Phase E sign-off.

## 5. Decision

**Phase E preflight is started, but final sign-off is withheld.** CI and code-level checks are green, while production connectivity, durable storage, physical-device behavior, and live provider behavior remain unproven. See [API backend deployment runbook](API_BACKEND_DEPLOYMENT_RUNBOOK.md). Do not label the API workflow production-ready until all unchecked release blockers are verified.
