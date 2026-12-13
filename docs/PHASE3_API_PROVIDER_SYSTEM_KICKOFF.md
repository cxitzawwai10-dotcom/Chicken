# Phase 3 — API & Provider System Kickoff

**Status:** IN PROGRESS  
**Branch:** `main`  
**Kickoff commit:** [c35041ed743df50df65faeac63cd24b38ec6b405](https://github.com/cxitzawwai10-dotcom/Chicken/commit/c35041ed743df50df65faeac63cd24b38ec6b405)  
**Phase 2 baseline:** [CI #1398](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49074852387) — Type Check, Tests, Web Build, Android Debug/Release Build, and JVM Unit Tests passed.

## Objective

Stabilize the API and provider system while preserving these locked product/security requirements:

1. Android Native Direct is the primary/default AI transport.
2. Server Gateway remains available as an optional fallback for a separately authenticated account session.
3. Gateway preference remains OFF by default and retains the existing localStorage key `chicken_server_gateway_enabled_v1`.
4. Account-free Local Mode uses Android NativeAiHttp and the device-local Keystore only. It must never fall back to Gateway or browser JavaScript fetch.
5. Raw provider API keys must not be exposed to JavaScript during Android generation, persisted in browser storage, or written to logs.
6. Firebase and mandatory account login must not be reintroduced.
7. Preserve current provider tabs, model selection, key management, mobile UI, streaming, cancellation, retry, and project workflow behavior.

## Initial source audit — verified

| Area | Current implementation | Initial disposition |
|---|---|---|
| Provider adapters | OpenAI, Gemini, Claude, Custom OpenAI-compatible adapters under `src/core/ai/providers/` | Retain; verify parity and edge cases |
| Android transport | `DirectAiClient.ts` selects NativeAiHttp on Android by default | Retain; test route matrix |
| Native secret boundary | Native request accepts `keyId` + `ownerUid`; Kotlin resolves secret in native vault | Security invariant; do not weaken |
| Gateway routing | Opt-in preference in `activeSelectionStore.ts`; backend route in `DirectAiClient.ts` | Retain only for authenticated account sessions |
| Key vault routing | `keyVaultClient.ts` selects Android Keystore or server vault by session/route | Verify lifecycle and error handling |
| Retry / cooldown | `apiKeyPoolManager.ts` implements response-start/overall timeouts, cooldowns and safe pre-dispatch retries | Audit duplicate-send and cancellation edge cases |
| Error handling | `errors.ts` classifies provider errors, retry metadata and secret scrubbing | Audit sanitized diagnostics |
| API Manager UI | `ApiManagerPanel.tsx` retains four providers, model selector, key controls and Gateway toggle | Preserve UI and existing controls |
| Native HTTP | `NativeAiHttpPlugin.ts` plus Android Kotlin plugin | CI build is not physical-device verification |

## Confirmed constraints and known gaps

- The Phase 1 architecture record explicitly requires Gateway to remain unavailable in account-free Local Mode. A device-local identity is not server authentication.
- Gateway requests and server-vault access require a verifiable authenticated backend session. With the current no-login requirement, Gateway must not be made available to Local Mode by inventing or reusing a local UID as server identity.
- Browser preview without NativeAiHttp is a known fail-closed limitation. Do not send local keys to the server to make preview generation appear to work.
- Earlier API workflow preflight `docs/API_WORKFLOW_PHASE_E_SIGNOFF.md` remains blocked for production sign-off: deployed backend origin, backend deployment configuration, physical Android runtime, and real provider live requests were not verified. Its Firebase-related deployment assumptions must be reconciled with the current no-Firebase product direction before any Gateway deployment work.
- Phase 2 bundle-size exception (541.95 KB main entry) remains accepted technical debt and is not part of Phase 3.

## Phase 3 work packages

### P3.1 — Transport and vault correctness
- Test Android Local Mode, Android account session with Gateway OFF/ON, and browser preview.
- Verify key-vault selection matches the transport and never crosses session boundaries.
- Verify Gateway OFF never silently routes account-free local data to the server.
- Verify backend origin absence produces a clear, sanitized error.

### P3.2 — Provider adapter parity
- Verify request/response normalization for OpenAI, Gemini, Claude, and Custom.
- Verify model capability enforcement, structured JSON, streaming, usage metadata, and provider-specific headers.
- Verify custom HTTPS endpoint validation and redirect/host handling.

### P3.3 — Reliability and error handling
- Verify response-start and overall timeout behavior, cancellation, Retry-After parsing, cooldown, key rotation, and safe retry boundaries.
- Do not retry a request after dispatch unless the provider/transport proves it was not sent.
- Ensure error details and production logs never contain raw API keys or sensitive headers.

### P3.4 — Test and release evidence
- Add/adjust targeted unit and integration tests for confirmed defects.
- Run Type Check, full tests, Web Build, Android Debug/Release Build, and JVM tests.
- Record remaining external requirements separately: backend deployment, physical-device tests, and real provider calls with user-owned credentials.

## Progress record — 2026-12-13

### P3.1 — Source audit complete; runtime verification pending
- `DirectAiClient.ts` confirms Local Mode rejects Gateway and browser direct-fetch overrides, then requires NativeAiHttp.
- `keyVaultClient.ts` confirms Local Mode uses NativeKeyVault and refuses server fallback; Gateway preference remains stored for a future authenticated account session.
- `NativeAiHttpPlugin.kt` and `NativeKeyVaultPlugin.kt` enforce active native owner checks, owner-scoped key lookup, secret handling in Kotlin, TLS/SSRF controls, and session invalidation.
- `ApiManagerPanel.tsx` disables the Gateway toggle while Local Mode is active.
- `server/aiGatewayRouter.ts` and `server/keyVaultRouter.ts` require authentication middleware before protected routes. `server/authMiddleware.ts` explicitly rejects Local Mode server access.
- No confirmed source defect was found in this audit. Physical-device and authenticated-account Gateway runtime behavior remain unverified.

### P3.2 — Native Direct provider-parity test added
- Added `src/core/ai/providers/nativeAdapterParity.test.ts` to exercise OpenAI, Gemini, Claude, and Custom through the NativeAiHttp bridge.
- The test asserts provider endpoint, request owner/key identifiers, response parsing, and absence of secret authentication headers in the JavaScript bridge request.
- Commit: [e4c0477f19c5c66406205c880186d2d4c6b3d58e](https://github.com/cxitzawwai10-dotcom/Chicken/commit/e4c0477f19c5c66406205c880186d2d4c6b3d58e).

### P3.3 — Reliability audit
- Existing tests cover Retry-After parsing, 429 cooldown and auto-resume, key rotation, cancellation, and timeout behavior.
- Existing retry tests explicitly prevent automatic replay of ambiguous post-dispatch timeouts, 5xx/network failures, and malformed provider responses.
- No confirmed reliability defect found in the source/test audit.

### P3.4 — CI evidence
- CI run [49076277427](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49076277427) for commit `e4c0477f19c5c66406205c880186d2d4c6b3d58e`:
  - Verify job: PASS (Type Check, full Tests, Web Build).
  - Android build job: in progress at the time of this record; Debug/Release APK and JVM tests are not yet confirmed.
- Production sign-off remains blocked until backend deployment configuration, physical Android verification, and real provider requests are checked.

## Exit criteria

Phase 3 closes only when P3.1–P3.4 have code/test evidence, all CI checks pass, and no security invariant or existing API Manager control is regressed. Production readiness must remain unclaimed until external backend/device/live-provider checks are completed.
