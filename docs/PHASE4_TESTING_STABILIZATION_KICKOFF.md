# Phase 4 — Testing, Stabilization & Release Preparation

**Status:** IN PROGRESS  
**Branch:** `main`  
**Phase 3:** CLOSED — USER-ACCEPTED EXCEPTION. Outstanding runtime evidence is transferred to P4.2/P4.3.  
**Kickoff baseline commit:** `d8da99ff6536709ba9d279d578a3864ef55a624f`  
**Latest confirmed CI:** [Run #1407](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49098779524) — Verify and Android build jobs completed successfully.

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

## Confirmed completed work

### P4.1 — Automated regression fixes and CI
- Generate Idea exactly-one behavior fixed in `src/core/autoPipeline.ts`: Generate Idea retains only one candidate; AI Novel Creation retains its candidate list.
  - Fix commit: [0cf6b4d](https://github.com/cxitzawwai10-dotcom/Chicken/commit/0cf6b4d6b47c34f7e32de9c1639572cb9c1de6e4).
  - Regression test commit: [56a8fda](https://github.com/cxitzawwai10-dotcom/Chicken/commit/56a8fda75d3976edaff110baa6c4f7b49f86986a).
- Added AI Novel Creation empty-preference pipeline test in `src/core/autoPipeline.test.ts`. It verifies the AI-generated candidates, selected idea, story input, Blueprint review state, and that chapter prose is not generated before approval.
  - Commit: [5327e48](https://github.com/cxitzawwai10-dotcom/Chicken/commit/5327e48d5bc7977c1411b5c6329aca80486040cd).
- [CI #1406](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49087412769) passed Verify and Android build.
- [CI #1407](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49098779524) fully completed successfully:
  - Type Check: PASS.
  - Full Tests: PASS.
  - Web Build: PASS.
  - Android Debug/Release APK builds: PASS.
  - JVM Unit Tests: PASS.
  - Debug/Release APK artifact uploads: PASS.
- CI is automated evidence only; it does not prove live provider requests or physical Android device operation.

## P4.1 — Automated regression baseline review (CLOSED)

- [x] Reviewed coverage for both creation modes, saved-project compatibility, persistence, Process 02 approval/canon continuity, API route isolation, provider bridge contracts, and error handling.
- [x] Added tests only for confirmed gaps: Generate Idea exactly-one output and AI Novel Creation empty-preference pipeline. No additional confirmed gap justified another test in this pass.
- [x] Full CI on the latest P4.1 application commit passed: Type Check, full tests, Web Build, Android Debug/Release builds, and JVM tests.
- [x] Recorded final CI run and APK artifacts below.

### P4.1 audit findings
- `src/App.tsx` imports session/key/pool helpers from `src/core/ai/studioAiSession.ts`, while the lazy-loaded `src/core/ai/studioAiClient.ts` contains a parallel implementation used by its own standalone generation pipeline. This is duplicated maintenance logic, but the inspected call sites show distinct module responsibilities; no runtime defect was confirmed. Refactoring is deferred to avoid destabilizing the current release path.
- `DirectAiClient.generateStructuredJson()` does not replay a request after malformed JSON or an ambiguous post-dispatch failure. This is intentional safety behavior to avoid duplicate billable requests. The correction suffix is only reached on a retryable failure proven not to have been dispatched; it is not a malformed-response retry. No unsafe retry change is authorized by this audit.
- Existing targeted tests cover malformed-response and ambiguous-failure no-replay behavior. No source change was made during this audit.

### P4.1 final CI and artifacts
- CI: [#1407](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49098779524) — completed successfully on `main`, commit `5327e48d5bc7977c1411b5c6329aca80486040cd`.
- Debug APK artifact: `16669991132` — [download](https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/actions/artifacts/16669991132/zip), SHA-256 `15c442117e5674864cbde821a3b8a61d466b47b7bc2ec29ec6ef4999beee2ef9`.
- Signed release APK artifact: `16669389945` — [download](https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/actions/artifacts/16669389945/zip), SHA-256 `de4e49779426f288a04905e84b79b4c97f5c3b97c2bc19ca1447ec379bf1725b`.
- Both artifacts expire `2026-12-20`.

## Remaining work — execution checklist

### P4.4 / P4.5 preliminary source and test audit (not final sign-off)

- Generate Idea acceptance contract exists in `src/core/storyIdeaContract.ts`; tests cover one-idea selection, required quality-rule categories, and rejection of incomplete idea records. The prompt also carries the approved quality rules. These are structural/contract checks, not proof that a live model's generated story is semantically excellent.
- Process 02 snapshot/digest, approval sequencing, storage persistence, first/last-frame, motion, transition, and continuity behavior have focused automated coverage in the existing test files listed above. CI #1407 ran the full suite successfully. Physical/live end-to-end quality remains unverified.
- Android package ID and namespace are both `com.cinematicaistudio.novelengine`. Gradle derives versionCode/versionName from a monotonically increasing build timestamp supplied by CI.
- **Release-signing caveat:** `.github/workflows/ci.yml` explicitly falls back to the stable CI debug keystore when configured release-keystore credentials are absent or invalid. Therefore, a successful `assembleRelease` job alone does not prove the APK uses the intended production release signing identity. The actual APK certificate must be inspected before P4.5 sign-off.
- P4.2 live-provider/Gateway checks and P4.3 physical-device checks cannot be marked PASS from source or CI evidence. They require live provider credentials, a reachable authenticated backend session where applicable, and installation on a physical Android device.

### P4.2 — Static API/provider audit (code review complete; live verification BLOCKED)

- [x] Confirmed transport policy in `DirectAiClient.ts`: account-free Local Mode is forced to NativeAiHttp; Browser Preview Local Mode fails closed; Android does not fall back to JavaScript fetch; Gateway is available only to separately authenticated sessions when enabled.
- [x] Confirmed provider adapter coverage for OpenAI, Gemini, Claude, and Custom OpenAI-compatible requests. Native parity tests assert all four adapters use the keyId/ownerUid bridge and do not pass raw provider secrets in JavaScript headers.
- [x] Confirmed Custom provider validates a saved HTTPS base URL and delegates to the OpenAI-compatible request implementation; native bridge validates host/path against that saved base URL.
- [x] Confirmed key-pool behavior: HTTP 429 cooldown/skip handling exists; key rotation is limited to failures known to occur before dispatch; ambiguous post-dispatch failures are not replayed.
- [x] Confirmed automated tests cover DirectAi transport selection, provider response parsing, Gateway SSE/cancellation contracts, Local Mode no-server-fallback, key-vault secret sanitization, and provider bridge parity.
- [ ] Live OpenAI/Gemini/Claude/Custom requests — **BLOCKED**: no user-owned live provider credentials were made available in this task. Mock/fixture tests are not live API evidence.
- [ ] Production Gateway ON/OFF — **BLOCKED**: requires a deployed backend and separately authenticated account session. Do not route account-free Local Mode through Gateway.
- [ ] Physical NativeAiHttp/NativeKeyVault execution — **BLOCKED**: requires installing and exercising the APK on a physical Android device.
- No application source was changed in this audit; no provider key was requested, generated, or exposed.

- [ ] Execute a real request for OpenAI using a user-owned key; verify model selection, response parsing, streaming, cancellation, timeout, and sanitized errors.
- [ ] Execute the same live checks for Gemini.
- [ ] Execute the same live checks for Claude.
- [ ] Execute the same live checks for Custom OpenAI-compatible provider with a valid HTTPS endpoint.
- [ ] Verify key rotation/cooldown behavior where applicable without exposing secrets or replaying ambiguous dispatched requests.
- [ ] Test authenticated Gateway ON/OFF behavior only if a real authenticated account session and deployed backend are available.
- [ ] If credentials/backend are unavailable, mark each item BLOCKED with the exact external dependency; do not call it PASS and do not fabricate credentials.

### P4.3 — Physical Android device verification
- [ ] Install the latest CI-built APK on a physical Android device.
- [ ] Verify first launch and account-free Local Mode without Firebase or mandatory login.
- [ ] Verify NativeKeyVault save/list/select and persistence after app restart.
- [ ] Verify NativeAiHttp generation with a real provider key held in the native vault.
- [ ] Verify API keys do not appear in browser storage, server requests, app logs, or JavaScript bridge payloads.
- [ ] Verify navigation, mobile layout, cancellation, timeout/error display, and app restart/recovery.
- [ ] Record Android version/device model and test outcomes. CI APK compilation is not a substitute for this device test.

### P4.4 — End-to-end workflow quality and stabilization
- [x] Automated regression test confirms Generate Idea retains exactly one output per action; real-provider UI execution remains pending.
- [ ] Evaluate the idea against originality, logic, character motivation, world/setting, central conflict, unique hook, expandable beginning-middle-ending, cinematic potential, and continuity potential.
- [x] Automated test confirms AI Novel Creation with empty preferences reaches Blueprint review; live UI execution with optional preferences remains pending.
- [x] Automated tests verify story → outline → blueprint approval sequencing and no chapter prose before required approval.
- [ ] Verify outline/blueprint consistency, character identity and voice, first-frame opening state, last-frame endpoint, connected motion, shot transitions, and Process 02 canon continuity.
- [ ] Verify chapter continuation does not break existing story facts or approved Blueprint canon.
- [ ] Record reproducible defects and add focused regression tests; do not weaken acceptance criteria.

### P4.4 — Automated workflow/production-boundary audit (partial; live generation pending)

- [x] Confirmed the Generate Idea single-output regression is covered by the P4.1 test and shared quality contract.
- [x] Confirmed AI Novel Creation empty-preference test reaches Blueprint `under_review`, with approval sequencing assertions in `autoPipeline.test.ts`.
- [x] Confirmed Process 01 / Process 02 tests cover approval gates, rejected/stale snapshot handling, resume/persistence, chapter-scoped execution, and continuity preservation.
- [x] Confirmed first/last-frame, motion, transition, and continuity data structures have focused tests in the shot/production/continuity suites; full CI #1407 passed.
- [x] Confirmed `localFirstArchitecture.test.ts` guards against Firebase SDK dependencies/imports/Auth APIs and production mock-AI entry markers. This is automated source-guard evidence, not a live installation check.
- [ ] Real-provider end-to-end story generation and semantic quality review — **BLOCKED** until a live provider key is configured in the app.
- [ ] Physical mobile workflow verification — **BLOCKED** until the CI APK is installed on a physical Android device.
- No application source changes were required by this static/automated audit.

### P4.5 — Release readiness (PARTIAL; physical verification open)

- [x] Confirmed package ID and namespace from `android/app/build.gradle`: `com.cinematicaistudio.novelengine`.
- [x] Confirmed CI #1407 used a validated release keystore, not the debug fallback. The Android build job log explicitly reports `Signing mode: validated release keystore`; the configured certificate fingerprint emitted by CI is `139bef93b53d37f3681dcbad4c7508a38874eb66d7313fea46ab41bac97227ae`.
- [x] Confirmed the Release APK was built by `assembleRelease` and uploaded as artifact `16669389945`. The downloaded artifact ZIP SHA-256 matches GitHub's artifact digest: `de4e49779426f288a04905e84b79b4c97f5c3b97c2bc19ca1447ec379bf1725b`. Extracted APK SHA-256: `b384a9d93b509deab5162b63fd283c6435f940f6dd7c10e1390ddd3005acc361`.
- [x] Recorded CI version input: `BUILD_RUN_NUMBER=1797157989`. Based on the Gradle version rule, this build resolves to versionName `1.0.1797157989` and versionCode `1797167989` (baseline offset 10000 plus run number). Package ID/namespace are configured as `com.cinematicaistudio.novelengine`; these metadata values are confirmed from the release build configuration, not independently decoded from the binary manifest.
- [x] Independently extracted the certificate embedded in the APK v2 signing block and compared its SHA-256 fingerprint to the CI-reported validated release-keystore fingerprint. Both match: `139bef93b53d37f3681dcbad4c7508a38874eb66d7313fea46ab41bac97227ae`; certificate subject is `CN=Chicken Release,O=Chicken,C=US`. The APK's ZIP SHA-256 is recorded above. Android `apksigner` is not installed in this inspection environment, so a full `apksigner verify` signature-integrity report remains outstanding.
- [ ] Verify signed APK installation and update compatibility on a physical Android device.
- [ ] Inspect the installed release runtime for Firebase/login and production Mock behavior. Automated source guards passed in CI, but this is not a runtime installation check.
- [ ] Resolve all critical/high-severity defects, or document an explicitly accepted exception and its impact.
- [ ] Publish final release-readiness decision. Phase 4 remains open until physical/runtime evidence or explicitly accepted exceptions are recorded.

## External dependencies / known constraints

- Physical Android runtime checks require access to a physical Android device and installation of the APK.
- Live provider checks require user-owned provider credentials and reachable provider endpoints.
- Production Gateway checks require a deployed backend origin and a separately authenticated account session. Account-free Local Mode must never be routed through Gateway.
- Browser Preview Local Mode intentionally fails closed without NativeAiHttp. Do not bypass this security boundary to make browser tests appear successful.
- Phase 2 main-bundle target (500 KB) was closed with an accepted exception; latest recorded main entry was approximately 541.95 KB minified. This remains tracked technical debt, not a Phase 4 pass condition unless it is explicitly re-opened.

## Phase 4 exit criteria

Phase 4 may close only when:
1. Latest main CI passes all required jobs.
2. Both creation workflows pass their regression/end-to-end acceptance checks.
3. No unresolved critical/high-severity reproducible defects remain.
4. API routing, key isolation, and error handling satisfy the Phase 3 security invariants.
5. Physical Android verification and applicable live-provider checks have recorded evidence, or the user explicitly accepts documented scope exceptions.
6. Signed release APK metadata and artifacts are verified.

**Current disposition:** P4.1 automated regression audit is closed with CI #1407 passing. P4.2 static API/provider audit is complete; live provider and production Gateway checks are blocked on external credentials/backend. P4.3 is blocked on physical Android device access. P4.4 and P4.5 remain open. Phase 4 is not complete.
