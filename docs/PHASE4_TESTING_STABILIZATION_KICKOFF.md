# Phase 4 — Testing, Stabilization & Release Preparation

**Status:** IN PROGRESS  
**Branch:** `main`  
**Kickoff baseline commit:** `d8da99ff6536709ba9d279d578a3864ef55a624f` (application code); current branch tip at kickoff: `9cfc593562e58f94c693980f8cf8c5ef02114f58` (status-only commit)  
**Baseline CI:** [Run #1403](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49076505577) — completed successfully.

## Objective

Verify and stabilize the existing Chicken application before release. This phase is test-and-fix work, not a redesign or scope expansion.

Preserve all locked product constraints:
- Generate Idea produces exactly one idea and follows the approved quality criteria.
- Keep the two active creation paths: Generate Idea and AI Novel Creation; preserve legacy saved-project compatibility.
- Preserve the approved story → outline → blueprint → production workflow and Process 02 continuity rules.
- Android Native Direct remains primary for account-free Local Mode; device-local Keystore owns local secrets.
- Server Gateway remains optional and OFF by default; it is only for a separately authenticated account session.
- Never send Browser Preview Local Mode keys to the server or use Gateway/browser fetch as a fallback.
- Do not reintroduce Firebase or mandatory account login.
- Preserve provider tabs, model selection, key management, mobile UI, persistence, streaming, cancellation, retry, and existing buttons.
- No Mock mode in production behavior. Tests may use isolated fakes/mocks and must label them as simulated, never live verification.

## Baseline evidence

### CI #1403 — PASS
- Commit: `d8da99ff6536709ba9d279d578a3864ef55a624f`
- Verify job: PASS (Type Check, full automated test suite, Web Build).
- Android build: PASS (Capacitor sync, launcher resource checks, Android Debug and signed Release APK builds, JVM unit tests).
- Both APK artifacts uploaded:
  - [Debug APK artifact](https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/actions/artifacts/16660710879/zip) — expires 2026-12-20.
  - [Signed Release APK artifact](https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/actions/artifacts/16660650972/zip) — expires 2026-12-20.
- No open pull requests were present at kickoff.
- This CI run does not prove physical-device runtime, real provider connectivity, production Gateway authentication, or live end-to-end story generation.

## Existing automated test inventory — initial audit

Existing test coverage was found for:
- Input modes and saved-project compatibility: `novelInputWorkflow.test.ts`.
- Story pipeline and mode switching: `autoPipeline.test.ts`, `novelOutlineEngine.test.ts`, `storyBlueprintDraft.test.ts`, `twoStageProcess.test.ts`.
- API Manager/provider/key lifecycle simulated integration: `step6ApiAndDirectAiE2e.test.ts`, `step6AuthLifecycleE2e.test.ts`.
- Native transport/provider bridge contracts: `nativeAdapterParity.test.ts`, `DirectAiClient.test.ts`.
- First/last frame, motion, transition, and continuity structures: `shotTransitionEngine.test.ts`, `canonContext.test.ts`, `productionWorkspace.test.ts`.
- Storage and project lifecycle: `step6StorageE2e.test.ts`, `novelWorkspace.test.ts`.
- Retry, timeout, cooldown, cancellation, and error safety are covered by the existing AI reliability tests referenced in the Phase 3 record.

**Coverage limitation:** several tests are mocked/contract tests. Their passing result is not evidence of live provider API success or real Android device operation. A repository-wide coverage gap review remains part of Phase 4.

## Work packages

### P4.1 — Automated regression baseline
- Re-run and record Type Check, complete test suite, Web Build, Android Debug/Release Build, and JVM tests on the current main application commit.
- Review existing test coverage for exactly-one-idea behavior, both active workflows, project persistence, Process 02 approval/continuity, and API routing.
- Fix only reproducible defects; add focused regression tests for each confirmed fix.

### P4.2 — Live API and provider verification
- Verify OpenAI, Gemini, Claude, and Custom provider requests using user-owned credentials when available.
- Verify response parsing, streaming, cancellation, timeout, sanitized error reporting, and model selection.
- Never commit credentials, print secrets, or claim a provider passed without a real request result.
- Record provider checks as BLOCKED when credentials or a reachable provider endpoint are unavailable.

### P4.3 — Android device verification
- Install the CI-built APK on a physical Android device.
- Verify first launch, account-free Local Mode, NativeKeyVault save/list/select, NativeAiHttp generation, persistence/restart, navigation, mobile layout, cancellation, and error display.
- Verify local API keys never enter browser storage, server requests, or logs.
- CI APK compilation alone is not physical-device verification.

### P4.4 — Workflow quality and stabilization
- Run Generate Idea and AI Novel Creation through their intended end-to-end stages.
- Confirm Generate Idea returns exactly one idea per action and meets originality, logic, motivation, setting, conflict, hook, expandable arc, cinematic potential, and continuity criteria.
- Check outline/blueprint consistency, character identity and voice, first-frame opening state, last-frame endpoint, connected motion, shot transitions, and Process 02 canon continuity.
- Record objective defects and add regression coverage; do not weaken acceptance criteria to make tests pass.

### P4.5 — Release readiness
- Verify APK package/version metadata and release signing identity.
- Verify installation/update compatibility and inspect release build output.
- Record artifact IDs, checksums, expiry, and final test evidence.
- Release sign-off requires all critical/high issues resolved and all mandatory checks either PASS or explicitly blocked with a documented external dependency. Do not label a blocked check as PASS.

## Current blockers / external evidence

- Physical Android device access is not available through GitHub CI; device runtime remains unverified.
- Real provider credentials and live provider calls have not been evidenced in the baseline CI.
- Production backend origin/deployment and separately authenticated Gateway runtime remain unverified; do not deploy or fabricate credentials as part of automated tests.
- Browser Preview Local Mode is intentionally fail-closed without NativeAiHttp; do not bypass this security boundary for browser testing.

## Phase 4 exit criteria

Phase 4 may close only when:
1. Latest main CI passes all required jobs.
2. Both creation workflows pass their regression/end-to-end acceptance checks.
3. No unresolved critical/high-severity reproducible defects remain.
4. API routing, key isolation, and error handling satisfy the Phase 3 security invariants.
5. Physical Android verification and applicable live-provider checks have recorded evidence, or the user explicitly accepts a documented scope exception.
6. Signed release APK metadata and artifacts are verified.

**Kickoff disposition:** Phase 4 has started. Baseline CI is green; physical-device, live-provider, and production Gateway checks remain unverified. No application source code was changed by this kickoff record.
