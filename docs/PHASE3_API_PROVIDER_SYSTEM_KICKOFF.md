# Phase 3 — API & Provider System

**Status:** CLOSED — USER-ACCEPTED EXCEPTION  
**Branch:** `main`  
**Closeout date:** 2026-12-13  
**Closeout decision:** Closed at the user's explicit direction so Phase 4 can proceed to completion. This is an administrative closeout based on source audits, targeted automated tests, and CI evidence. It does not convert unverified runtime checks into PASS.

## Objective and locked requirements

1. Android Native Direct is the primary/default AI transport.
2. Server Gateway remains an optional fallback for a separately authenticated account session.
3. Gateway preference remains OFF by default and retains the existing localStorage key `chicken_server_gateway_enabled_v1`.
4. Account-free Local Mode uses Android NativeAiHttp and device-local Keystore only. It must never fall back to Gateway or browser JavaScript fetch.
5. Raw provider API keys must not be exposed to JavaScript during Android generation, persisted in browser storage, or written to logs.
6. Firebase and mandatory account login must not be reintroduced.
7. Preserve provider tabs, model selection, key management, mobile UI, streaming, cancellation, retry, and project workflow behavior.

## Completed work and evidence

### P3.1 — Transport and vault source audit
- `DirectAiClient.ts` routes Local Mode through NativeAiHttp and rejects Gateway/browser direct-fetch overrides.
- `keyVaultClient.ts` uses NativeKeyVault in Local Mode and refuses server fallback.
- Native plugin/Kotlin implementation enforces active native owner checks, owner-scoped key lookup, native secret handling, TLS/SSRF controls, and session invalidation.
- API Manager disables Gateway toggle while Local Mode is active.
- Server AI Gateway and key-vault routes require authenticated middleware; Local Mode server access is rejected.
- Browser Preview Local Mode fails closed; local keys are not sent to the server as a fallback.
- Browser Preview regression tests were added in [commit d8da99f](https://github.com/cxitzawwai10-dotcom/Chicken/commit/d8da99ff6536709ba9d279d578a3864ef55a624f).

### P3.2 — Provider adapter parity tests
- Added `src/core/ai/providers/nativeAdapterParity.test.ts` for OpenAI, Gemini, Claude, and Custom through NativeAiHttp.
- Tests cover provider endpoint, owner/key identifiers, response parsing, and absence of raw authentication secrets in the JavaScript bridge request.
- Commit: [e4c0477](https://github.com/cxitzawwai10-dotcom/Chicken/commit/e4c0477f19c5c66406205c880186d2d4c6b3d58e).

### P3.3 — Reliability and error handling audit
- Existing tests cover Retry-After, 429 cooldown/auto-resume, key rotation, cancellation, and timeout behavior.
- Retry safeguards prevent automatic replay of ambiguous post-dispatch timeouts, 5xx/network failures, and malformed provider responses.
- No confirmed source-level reliability defect was recorded in the Phase 3 audit.

### P3.4 — CI evidence
- [CI #1403](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49076505577) passed Type Check, full tests, Web Build, Android Debug/Release builds, and JVM tests.
- [CI #1407](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49098779524) also completed successfully: Verify and Android build jobs passed, including type check, full tests, Web Build, Debug/Release APK builds, JVM tests, and artifact uploads.

## Accepted outstanding runtime limitations — transferred to Phase 4

The following remain **NOT VERIFIED**, not PASS:
1. Physical Android device execution of NativeAiHttp and NativeKeyVault.
2. Real OpenAI, Gemini, Claude, and Custom provider requests using user-owned credentials.
3. Separately authenticated production Gateway runtime, including authentication and toggle behavior.
4. Production backend origin/deployment configuration.

No security boundary is to be weakened to make a test pass. Browser Preview Local Mode must remain fail-closed.

## Closeout disposition

**Phase 3 is CLOSED with an explicitly accepted verification exception, at the user's direction.** The closeout records the completed source/test/CI work and transfers the outstanding runtime evidence to Phase 4. It does not claim physical-device, live-provider, production Gateway, or production deployment verification. Production readiness is not implied.
