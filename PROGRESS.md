## Unlimited S1-S5 calls — PR #315 OPEN + DRAFT

- Branch: `feat/unlimited-s1s5-calls`; initial implementation base `eb9d4a4e1f0b22d46fb6533cd88dbe98ea379dc7`.
- Latest main sync commit: `f4bdff8f8b03703707ed39daca62794b90c47b49`; first parent was branch HEAD `831767e261a3d02461ad14441a00c4fceffd144a`, second parent was main `03f7fe2b33fa5392dd54a7e1226cb6c353ef099e`.
- Removes the S1-S5 20-call hard rejection from structured JSON and raw BYOK paths; retains both synchronous `used += 1` increments and invalid-counter guards.
- Persists/telemeters only `{ used }`; `limit` and `remaining` are optional for backward compatibility. Regression tests cover 25+ structured/raw calls and legacy `{ used: 5, limit: 20, remaining: 15 }` reopening at 6.
- Updates standalone and Blueprint V2 call-count UI, mock UI smoke assertions, and FreeModel E2E artifact label. The separate FreeModel E2E call cap remains unchanged.
- Safety preserved: `retryTransientErrors: false`, single-attempt/failFast/failover policy, BYOK/auth/canon integrity guards, AbortSignal cancellation, and busy-run locks.
- **CI #2506 on synced HEAD:** `bun run lint` SUCCESS; `bun run test` **850/850 passed, 0 failed**; zero-token V2 orchestrator smoke PASS (`aiCalls=0`); `bun run build` PASS.
- **App + V2 UI Smoke #154:** SUCCESS — **16/16 passed** at 360x800.
- **PR Safety Guards #1043:** SUCCESS.
- **Android CI #2506:** `./gradlew --no-daemon assembleDebug assembleRelease testDebugUnitTest` — **BUILD SUCCESSFUL in 1m 58s**; debug/release APKs and JVM test task completed successfully.
- No live AI/provider generation, no AI tokens, no `workflow_dispatch`, no merge, and no edits to `feat/dark-v2-studio-ui`.
- After the branch sync, Zero-Quota Auto Status produced one status-only `PROJECT_STATUS.md` update on main (`c53cefad2374a83b9b26dfecb036760e77f874be)); no application source files were added to this PR by that bot update.
- PR #315: https://github.com/cxitzawwai10-dotcom/Chicken/pull/315 — **OPEN + DRAFT**.
- **Next:** Review PR #315; keep it OPEN + DRAFT. Do not mark ready or merge.

---

# V2-only Simple UI — PR #306

## V2 standalone reset confirmations and duplicate-run guard — PR #307 OPEN + DRAFT

- Branch: `fix/v2-safety-guards`; PR: [#307](https://github.com/cxitzawwai10-dotcom/Chicken/pull/307); implementation base: `95480150ec51ef4cf9a496f4bde68724bb11e0eb`.
- Final implementation HEAD before tracker refresh: `18d1818ae34628f0214a4b55b11b2f7f8b71cc38`.
- `V2StandaloneWorkspace.tsx`: projectId reset clears pending reset confirmation and force-regeneration confirmation; run-id ownership prevents a rejected duplicate action from clearing the active run label; modal Continue is disabled while busy or externally locked.
- `v2StandaloneController.ts`: duplicate `execute()` rejects without emitting an error into Run 1's state.
- `v2StandaloneController.test.ts`: verifies duplicate rejection leaves Run 1 error/running state unchanged, Run 1 completes and releases its mutex; source-level checks cover projectId reset, active run-id ownership, and Continue lock state.
- Shot count: `V2PipelineChapterRecord.shots` is the authoritative typed `V2PipelineShotRecord[]`; `v2StandaloneRunner.ts` maps Stage 5 `s5.shots` into `chapter.shots` while also retaining raw `stage5`. No shotCount code change was needed.
- GitHub CI #2454: **SUCCESS** — type check (`bun run lint`), **815/815** tests, zero-token in-memory V2 orchestrator smoke (**PASS, aiCalls=0**), and web build (**PASS**). Android build and JVM unit tests also **SUCCESS**.
- App + V2 UI Smoke #107: **FAIL — 10/12 passed**. The two busy-run tests at `tests/ui-smoke/v2-ui-smoke.spec.ts:226` and `:240` click Manual Save but do not accept the newly-required `Confirm S1 reset` modal; Playwright therefore waits for progress while the confirmation dialog is still open. This smoke-test flow was not changed in this four-file scope.
- Local targeted tests, `bun run lint`, and `bun run build` were **not run locally** on the follow-up; the previous local sandbox had stopped. GitHub CI provides the verified remote results above.
- PR remains **OPEN + DRAFT**; no merge, main push, live/paid AI generation, or workflow dispatch was performed.
- **Next:** Update the two busy-run Playwright tests to accept the reset confirmation, rerun App + V2 UI Smoke, and retain PR #307 OPEN + DRAFT.

---

## UI defect follow-up — implementation submitted; validation pending
- Files updated: `src/features/storyPipelineV2/V2StandaloneWorkspace.tsx`, `src/App.tsx`, `src/components/ProjectLibraryPanel.tsx`, `src/features/storyPipelineV2/v2StandaloneUi.test.ts`, and `tests/ui-smoke/v2-ui-smoke.spec.ts`.
- Simple Mode: 3 compact tabs, non-transitioning active border, Burmese Generate/Copy labels, Gate 2 lock-only chapter view, and Library cards showing chapter count without Process 01/02 metadata.
- Developer Mode: API Manager hides the fixed Studio workflow navigation; Add Key / Get Key viewport regression assertions added.
- Cancel remains rendered while busy and invokes the existing controller cancellation method; unit and Playwright regression assertions added for Developer Mode OFF.
- Smoke selectors now target the shortened `၂။ အကျဉ်း` tab label and assert all three Simple Mode tab labels stay on one line.
- Fixed the Cancel regression assertion to capture the full JSX handler without truncating at the arrow-function `>` token; the prior run exposed a test-selector defect, not a UI failure.
- Updated `openHarness()` to assert the mode-specific Generate Idea label; UI Smoke #96 identified three stale Simple Mode selectors, with 9 other tests passing.
- Aligned the `s1-empty` chapter test with Gate 2 lock-only behavior and moved Copy chapters interaction coverage to the Gate 2-approved fixture; UI Smoke #98 had 11 passing tests and one outdated expectation.
- Safety boundary preserved by scoped diff: no backend, DB, SQLCipher, KeyVault, Local Mode, storage API, V1 deletion, workflow dispatch, merge, or live E2E changes.
- Verification for the follow-up HEAD: **PENDING**. No typecheck, unit test, web build, Android build, Safety Guards, CI verify, or UI Smoke result is claimed yet.
- PR #306 remains OPEN + DRAFT. No merge performed.
- **Next:** Verify typecheck, unit tests, web build, CI verify/android-build, PR Safety Guards, and 360x800 UI Smoke on the final HEAD; keep OPEN + DRAFT.


- Branch: `feat/v2-only-simple-ui`; PR: https://github.com/cxitzawwai10-dotcom/Chicken/pull/306 — OPEN + DRAFT.
- Base synchronized for the progress tracker with latest main status content; application changes remain based on the common code base after PR #305. Main's intervening commits are status/tracker refreshes only.
- Scope: V2 Studio default launch; legacy route redirection; preserve Library / Settings / API Manager; local Developer Mode preference (default false); Burmese Simple Mode labels; collapsed S1 manual form; short blocked S2 card; preserve Copy and two-tap regeneration.
- Safety: no backend, DB, SQLCipher, storage repository, auth, Local Mode, KeyVault, NativeAiHttp, or native bridge edits. V1 files/shared modules remain on disk. No delete operations.
- Verified code HEAD: `b24774298b27fe55b80df8c0a653a3fbd019aafd`.
- CI #2436: SUCCESS — verify passed `809/809` unit tests (0 failures); `android-build` SUCCESS (`assembleDebug`, `assembleRelease`, `app:testDebugUnitTest`).
- App + V2 UI Smoke #84: SUCCESS — `9/9` passed at 360x800; Myanmar font resolved to Noto Sans Myanmar Regular. [PNG artifacts](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/52206457573/artifacts/18015225750).
- PR Safety Guards #980: SUCCESS. Sensitive-Area PR Alert #980: SUCCESS.
- Regression coverage: `src/features/storyPipelineV2/v2StandaloneUi.test.ts`, `tests/ui-smoke/v2-ui-smoke.spec.ts`, and `tests/ui-smoke/harness.html`.
- No live E2E, live AI generation, workflow_dispatch, merge, or physical Android testing.
- Next: review PR #306; retain OPEN + DRAFT. Do not merge until explicitly instructed.

---

## PR #304 — V2 UI Complete + Smoke — OPEN + DRAFT

- Base: `main` at `83273354b23f66dcf64a9ff6eee444922478c8ff` (post-PR #303).
- Branch: `feat/v2-ui-complete-smoke`; code HEAD verified: `022b9e240b105ae61b4e8fc6c960ff65a982e36d` (this follow-up commit updates only this tracker).
- `V2StandaloneWorkspace.tsx` shows the active run stage/progress while busy and safe `Key N` + `Rotation #N` telemetry; persisted reasons are allowlisted.
- Adds two unit regressions and two 360x800 mock Playwright cases for completed Chapter 1 S3/S4/S5 Three-Box, Chapter 2 readiness, force-regeneration warning, rotation badge, and busy Cancel/Legacy lock.
- API Manager smoke scrolls to the lower half and checks the key input, Saved Keys, Test Connection, and Save API controls. Delete remains unverified because the safe Browser Preview fixture intentionally has no saved key and must not bypass the Native KeyVault boundary.
- Functional files: `src/features/storyPipelineV2/V2StandaloneWorkspace.tsx`, `src/features/storyPipelineV2/v2StandaloneUi.test.ts`, `tests/ui-smoke/harness.html`, `tests/ui-smoke/v2-ui-smoke.spec.ts`; this tracker update is the fifth file.
- No Burmese font edits, `.github/workflows/ui-smoke.yml` edits, `FloatingNotificationCenter`, merge, live E2E, or live AI calls.
- Verified: CI #2403 `verify` PASS (typecheck, web build, 805/805 tests, zero-token orchestrator smoke); `android-build` PASS including JVM tests; PR Safety Guards #950 PASS; App + V2 UI Smoke #50 PASS (7/7). PNG artifact: https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/52141518145/artifacts/17989135654.
- **Next:** close the API Manager Delete-control smoke gap using a safe mocked KeyVault fixture without bypassing Browser Preview / Native KeyVault guards; keep PR #304 OPEN + DRAFT and do not merge.

## V2 orchestrator telemetry and in-memory smoke — PR #290 OPEN + DRAFT

- Base synchronized to latest `main` HEAD `c7928ecb54b63f26d7edee5690b4bd019a9ddb71`.
- Branch: `feat/v2-orchestrator-telemetry-smoke`.
- Telemetry captures real `key_rotated` events from existing and standalone `ApiKeyPoolManager` instances through explicit `onPoolEvent` subscription; per-run listeners are disposed in the orchestrator `finally` block.
- Telemetry labels accept only `Key 1..N`; reasons map to fixed allowlisted labels. No raw key values or arbitrary provider error text are persisted.
- Rotation tests cover sequential 4-key failover and event order; adapter tests cover standalone pool capture and listener cleanup across two runs with a reused pool.
- Adds `orchestrator-smoke` to the existing `workflow_dispatch` dropdown; it uses fixture transport and the in-memory repository, requires zero API token, and labels storage `in-memory repo; SQLCipher NOT verified by this run`.
- Changed files: `.github/workflows/v2-s1-s5-e2e.yml`, `scripts/v2-freemodel-e2e.ts`, `src/core/ai/apiKeyPoolManager.test.ts`, `src/core/ai/apiKeyPoolManager.ts`, `src/core/types.ts`, `src/features/storyPipelineV2/v1ByokGenerateRaw.test.ts`, `src/features/storyPipelineV2/v1ByokGenerateRaw.ts`, `src/features/storyPipelineV2/v2S1S5Orchestrator.test.ts`, `src/features/storyPipelineV2/v2S1S5Orchestrator.ts`, `PROGRESS.md`.
- No V1 screens, `nativeSaveProjectPatch` callers, or `PROJECT_STATUS.md` changes.
- PR #290 remains OPEN + DRAFT. No merge or Live E2E dispatch.
- **Next:** run the no-token `orchestrator-smoke`, then verify final-head CI and PR Safety Guards.

## Smart Auto-Merge safety gates — PR #289 OPEN + DRAFT

- Branch: `chore/smart-auto-merge-workflow`; base `main` at `f04c77f399eb2dd467f01e606561727ec11ebf59`.
- Updated the existing `.github/workflows/auto-merge.yml` in place; no duplicate workflow.
- Auto-merge requires an open, non-draft PR targeting `main`, `mergeable === true`, successful `CI` and `PR Safety Guards` runs for the exact HEAD SHA, and successful required jobs.
- Without the explicit `auto-merge` label, every changed file must match `PROGRESS.md`, `docs/**`, Markdown except `PROJECT_STATUS.md`, or `*.test.ts` / `*.spec.ts`. Sensitive paths (including `src/core/**`, `.github/workflows/**`, `src/features/storyPipelineV2/**`, SQLCipher, Blueprint, and API-key-pool paths) are blocked unless that label is present.
- Squash merge only; PR state and HEAD are rechecked immediately before merge. Privileged workflow does not checkout or execute PR code.
- Permissions: `actions: read` for verifying workflow runs/jobs, plus `contents: write` and `pull-requests: write`.
- Changed files: `.github/workflows/auto-merge.yml`, `.github/workflows/source-archive-size.yml`, `PROGRESS.md`. PR Safety Guards now actionlint/YAML-validates the updated auto-merge workflow; its updater and source-archive checks remain unchanged. CI, Android, app, persistence, and E2E workflows are unchanged.
- **PR #289:** https://github.com/cxitzawwai10-dotcom/Chicken/pull/289 — OPEN + DRAFT. No merge or live E2E dispatch.
- **Next:** Verify final-head CI and PR Safety Guards; retain draft and do not merge.

## App V2 S1-S5 key failover — PR #287 OPEN + DRAFT

- Branch: `fix/v2-app-key-failover-policy`; synchronized with latest `main` at `dd3ade08c79037ba52d29e3f70276f6140f767c2`.
- Enables App V2 S1-S5 pool key rotation and safe pre-dispatch transient retries; preserves the 180-second deadline, AbortSignal cancellation, and 20-call cap.
- Regression coverage: insufficient credits → Key 2, HTTP 429 → Key 2, and safe transient retry.
- Latest-main synchronization: retained the current `main` tracker content, including PR #286 and subsequent status updates; merged the PR #287 tracking entry without changing `PROJECT_STATUS.md`.
- **Next:** verify updated-head CI and PR Safety Guards; keep draft and do not dispatch E2E.

## S1-S4 E2E artifact payloads — PR #286 OPEN + DRAFT

- Branch: `chore/e2e-s1-s4-artifact-payloads`; base: `main` at `0164dfd01ea01e5e019cdb5bc35345aa3e3cf2cb`.
- JSON/Markdown artifacts now include the exact structured output for each executed S1-S4 stage: Idea, Outline, Beats, and Scenes/dialogue. Stage 4 Markdown also lists exact speaker IDs and dialogue lines; `NOT_RUN` stages are omitted.
- Preserves PR #284 Stage 5 `shots`, PR #285 per-stage modes, and aggregate telemetry. No production engine, workflow, or `PROJECT_STATUS.md` changes.
- PR #286: [Include S1-S4 payloads in E2E artifacts](https://github.com/cxitzawwai10-dotcom/Chicken/pull/286) — OPEN + DRAFT.
- No workflow dispatch, live E2E, or live AI generation. **Next:** verify final-head CI and Safety Guards; do not merge or dispatch E2E.

## Independent Stage 1-4 E2E modes — PR #285 MERGED

- Branch: `chore/v2-per-stage-e2e-modes`; base: `main` at `0aa62cca9537acc95bedc21c336853a59497db85`.
- Adds `stage1-only` through `stage4-only` using the existing `tests/fixtures/v2-stage5-only-s1-s4.json`; each mode runs only its target stage and records the others as `NOT_RUN` with zero calls. Per-stage hard cap: two calls.
- Preserves `full` (12-call cap), `stage5-only` (four-call cap), Stage 5 per-shot `shots` payloads, and the `v2-s1-s5-e2e-output` artifact path.
- No duplicate fixture, no `PROJECT_STATUS.md` change, no workflow dispatch, and no live AI generation.
- PR #285: [Independent Stage 1-4 E2E modes](https://github.com/cxitzawwai10-dotcom/Chicken/pull/285) — MERGED (`370f268bcb9c820ea465e10008809567caea8245`).\n- No E2E dispatch was performed as part of that merge.

## Stage 5 per-shot E2E artifact payloads — PR #284 MERGED

- PR #284: [Include per-shot Stage 5 payloads in E2E artifacts](https://github.com/cxitzawwai10-dotcom/Chicken/pull/284) — MERGED.
- Branch: `chore/e2e-stage5-shot-payloads`; base: `main` at `bde87c9fb553d62b3ee4d80c4a4632dea74b64af`.
- `scripts/v2-freemodel-e2e.ts` adds exact per-shot frame-state text, Box 1/2 mapping, shot number/ID, and shot-ID-attributable warnings to both JSON and Markdown artifacts.
- Existing aggregate telemetry and global warning fields remain intact. No production Stage 5 engine logic or `PROJECT_STATUS.md` changes.
- No live E2E dispatch or AI generation; PR #284 is merged.

## Stage 5-only E2E mode — PR #283 OPEN + DRAFT

- Branch: `chore/v2-stage5-only-e2e`; base: `main` at `c4b622536fc5f05dbc7e9e1ca6c383ea82514ae6`.
- Adds a `workflow_dispatch` mode selector (`full` default / `stage5-only`), fixture-backed Stage 1-4 schema and stable-ID validation, zero-call `NOT_RUN` rows for S1-S4, and a Stage 5-only provider-dispatch hard cap of four.
- Stage 5 output retains frame-state, MISSING/UNRESOLVED warning, ID/gender, retry/normalization, and Three-Box telemetry; the existing JSON/Markdown artifact name remains unchanged.
- Exactly four requested files are in scope. `PROJECT_STATUS.md` is untouched.
- Validation performed before PR: fixture JSON parse, eight-beat/one-scene fixture shape, workflow input wiring, branch diff scope. TypeScript/CI validation is pending; no live E2E or workflow dispatch was run.
- PR #283: [Stage 5-only E2E mode](https://github.com/cxitzawwai10-dotcom/Chicken/pull/283) — OPEN + DRAFT. **Next:** review final-head CI and Safety Guards; do not merge or dispatch live E2E.

# Chicken — Phase 5 Progress

## V2 S1-S5 E2E Stage 5 telemetry — PR #280 OPEN + DRAFT

- PR #279 — **MERGED** at `166816405b1f0796e3a62ea0007cc89fdc93f787`.
- Run #9 — **PASS**: [Run 51866534270](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/51866534270); 9/12 AI calls.
- Run #9 confirms the E2E pipeline completed, but does not establish Stage 5 normalization outcomes, explicit UNKNOWN_CHARACTER / CHARACTER_NAME_MISMATCH results, S2-vs-S5 gender comparison, retry causes by stage, or complete frame-state coverage.
- This observability follow-up adds telemetry only; existing validation and retry decisions remain unchanged. It does not certify P5.3.
- **P5.3 sign-off remains blocked** until artifact evidence demonstrates complete First Frame and Last Frame state integrity. The current Stage5Shot contract contains `first_frame_state` and `scene_end_state`; it does not define an explicit `last_frame_state` field. Telemetry reports these separately and does not mislabel scene_end_state as last_frame_state.
- PR #280 — [Stage 5 validation telemetry](https://github.com/cxitzawwai10-dotcom/Chicken/pull/280) — OPEN + DRAFT; CI run [#51867718655](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/51867718655) was created for the initial head; final-head CI is pending after this tracker sync.
- **Next:** Verify final-head PR CI and artifact schema; then use a separately authorized E2E run to verify emitted telemetry. Do not dispatch E2E as part of this code-only change.

## Latest Stage 5 character ID normalization — 2026-12-26

- PR #279 — [Normalize Stage 5 locked character ID format drift](https://github.com/cxitzawwai10-dotcom/Chicken/pull/279) — MERGED (`166816405b1f0796e3a62ea0007cc89fdc93f787`).
- Branch: `fix/v2-stage5-char-id-normalize`; base: `main` at `74d5f6edf92c57dabd109086c49946d71444967b`.
- Scope: deterministic post-parse normalization of `CHAR_002` / `CHR_002` / `char_2` to a unique locked character ID, applied to `characterIds` and dialogue `speakerId`; normalized cast IDs are deduplicated.
- Only a unique numeric-index match is normalized. Unmatched and ambiguous IDs remain unchanged; strict `UNKNOWN_CHARACTER` validation remains enabled.
- Regression tests cover `CHAR_002` → `CHR_02` with validation PASS and unmatched `CHAR_099` remaining invalid.
- Changed files: `src/core/stage5ShotPromptEngine.ts`, `src/core/stage5ShotPromptEngine.test.ts`, and this tracker.
- No additional AI retry, E2E workflow dispatch, or live AI calls were used for PR #279.
- Run #9 PASS (9/12 calls) is recorded above; Stage 5 observability gaps remain open before P5.3 sign-off.

_Last reviewed: 2026-12-26 (UTC+07:00)_

## Previous Stage 5 character ID sync — PR #278

- PR #278 — [Safely sync on-screen Stage 5 character IDs](https://github.com/cxitzawwai10-dotcom/Chicken/pull/278) — MERGED (`421c81fd49025ecf18754b438fc578dcaf65f348`).
- Scope: conservative post-parse ID sync for explicit on-screen locked-character action mentions; possessive/off-screen references are excluded; `CHARACTER_NAME_MISMATCH` remains enabled and reports name → ID pairs.
- Regression tests cover on-screen auto-sync, possessive/off-screen exclusion, and an unsynchronized dialogue-name rejection.

## Latest implementation update — 2026-12-26

- PR #277 — [Stage 5 gender validation and prompt parity with PR #275](https://github.com/cxitzawwai10-dotcom/Chicken/pull/277) — MERGED (`b39611e700a009050104f139eb5891186bb5cb18`).
- Reused `findCharacterBoundGenderMismatch()` for mixed-gender Stage 5 shots; retained strict single-gender action validation and locked dialogue-speaker validation.
- Added the PR #275 CHARACTER GENDER LOCK prompt rule and three Stage 5 regression tests (mixed-gender pronouns accepted; single-gender wrong cue rejected; named-character contradiction rejected).
- Changed files: `src/core/stage5ShotPromptEngine.ts`, `src/core/stage5ShotPromptEngine.test.ts`, and this tracker.
- No E2E workflow dispatch and no live AI calls. Final-head unit tests and typecheck remain pending CI.
- **Next:** Verify PR #277 final-head CI (unit tests and TypeScript); keep PR OPEN + DRAFT and do not merge.

_Last reviewed: 2026-12-17 (UTC+07:00)_

## Repository baseline

- Repository: [cxitzawwai10-dotcom/Chicken](https://github.com/cxitzawwai10-dotcom/Chicken)
- Base branch: `main`
- Main HEAD at review: `b68c3c78c3bbc7b8c60d3ba42c4968fee6d96733` (after PR #222 and PR #223 merge commits; latest status-only refresh commit).

## Phase tracker

| Phase | Status | Scope / evidence |
|---|---|---|
| P5.0 — Quality Requirements & Baseline Audit | **Complete (audit-only)** | Baseline audit recorded; no application source code changes are part of P5.0. |
| P5.1 — Story & Canon Accuracy | **Completed** | P5.1a provenance merged in PR #177 (`61d6d39`); P5.1b continuity-memory provenance merged in PR #178 (`9afa58d`); P5.1c approved selective canon context merged in PR #180 (`9d44702`); P5.1d Gateway and Android Native Direct API integration merged in PR #181 (`41e2b5f`); P5.1e target-boundary character-state snapshot enforcement merged in PR #182 (`5685c6f`); P5.1f1 Part approval stable Character ID enforcement merged in PR #183 (`9d2c263`); P5.1f2 Chapter continuity and Blueprint memory stable-ID enforcement merged in PR #184 (`3bcfbfc`). P5.1g timeline canon-reference validation merged in PR #185 (`6c48fb3`). P5.1h explicit world-rule enforcement merged in PR #186 (`48bd41c`; CI #1554 PASS). P5.1i scene-to-chapter traceability correction merged in PR #187 (`6b15ddd`; CI #1557 PASS). P5.1j Process 02 Scene-output Chapter linkage enforcement merged in PR #188 (`0540b3a`; CI #1560 PASS). P5.1l deterministic approved-Blueprint Three-Box contract merged in PR #192 (`a768e4b`; CI #1572 PASS); P5.1m AI Novel Creation end-to-end and approved-golden semantic assertions merged in PR #193 (`66adebe`; CI #1578 PASS); P5.1n approved-canon unsupported Location and Story Event blocking merged in PR #194 (`c63cfff`; CI #1586 PASS). |
| P5.2 — Character, Voice & Environment Lock | **Completed (100%)** | PR #195 Character Identity Lock merged (`cc28ba97dc101517c60fd9622e4c01e244a70fa8`), CI #1591 PASS. PR #196 Approved Blueprint Voice Profile persistence merged (`ed009d23746b6e8dc898021c2958bc9ae7841273`), CI #1605 PASS. PR #197 Production Voice Identity Lock merged (`6bf0e8839bee660ecf2724a3f7c816610ee83a8e`), CI #1611 PASS. PR #198 Character State Continuity Quality Gate merged (`15b331dbfbaa800ccbe4cd29416816b20f64b42e`), CI #1616 PASS. PR #199 Environment Identity Lock merged (`08d4ce515c96df2bf1ddbd917a2f3db6eedef093`), CI #1631 PASS. PR #200 wired Environment Lock into the default two-argument production context used by Server Gateway and Android Native Direct API (`d5166e8c7aaec4ca1c6290f598f9c1f89d30b194`), CI #1636 PASS: TypeScript, 479/479 tests, web build, Android debug/release APK build, and JVM tests. Both follow-up PRs changed exactly three files each. |
| P5.3 — First Frame & Last Frame Quality | **Next** | Begin after P5.2 acceptance. |
| P5.4 — Motion & Shot Continuity | Not started | Begin only after P5.3 acceptance. |
| P5.5 — Cinematic & Audio Quality | Not started | Begin only after P5.4 acceptance. |
| P5.6 — Semantic Quality Gate & AI Self-Review | Not started | Begin only after P5.5 acceptance. |
| P5.7 — Final Output Integration & Acceptance Testing | Not started | Begin only after P5.6 acceptance. |

## GitHub review snapshot

- Latest merged P5.1 implementation before this PR: [PR #193 — AI Novel Creation deterministic E2E and canon contradiction tests](https://github.com/cxitzawwai10-dotcom/Chicken/pull/193); merge commit `66adebeb308458d56b65dabd1bd6a10c390731ea`; CI #1578 PASS including Android Debug/Release and JVM tests.
- PR #177, #178, #180, #181, #182, #183, #184, #185, #186, #187, #188, #191, and #192 are merged atomic changes. PR #192 CI run #1572 passed TypeScript, full tests, web build, Android APK builds, Android JVM tests, and PR Safety Guards. PR #191 CI run #1567 passed TypeScript, full tests, web build, Android APK builds, Android JVM tests, PR Safety Guards, Sensitive-Area PR Alert, and Zero-Quota final run #1257.
- PR #179 updated this tracker after the P5.1b merge; later tracker entries supersede its older snapshot.
- Legacy stacked PRs #165–#175 remain unmerged references. Do not merge them; transplant each required atomic change onto current `main` and run fresh CI.
- PR #181 merged P5.1d production-generation integration across `server.ts`, `server/geminiService.ts`, and `src/core/ai/studioAiClient.ts`, plus its tracker update.
- PR #182 merged P5.1e target-boundary character-state enforcement across `src/core/apiBudgetEngine.ts`, `src/core/apiBudgetEngine.test.ts`, and this tracker.

- P5.2 PR 3/4: PR #198 merged (`15b331dbfbaa800ccbe4cd29416816b20f64b42e`); CI #1616 PASS. Character State Continuity is enforced in the Process 02 Quality Gate. The prior chronological Shot's end-frame physical condition, clothing condition, and emotional expression are checked against the target Shot's start frame; unexplained resets/changes and missing character start states block validation and automatic approval. Regression tests cover preserved state, unexplained injury/clothing/emotion changes, explicit transition justification, and missing state.
- P5.2 PR 4/4: PR #199 merged (`08d4ce515c96df2bf1ddbd917a2f3db6eedef093`); CI #1631 PASS (run [49290244656](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49290244656)). Approved Blueprint environment location, architecture/layout, explicit day/night, weather, lighting source, and visual style are locked into production context and Shot prompt boxes. Missing approved environment anchors and unapproved weather/day-night/lighting/style drift fail closed. Regression tests cover missing canon, drift, combined Character/Voice/State/Environment acceptance, and existing continuity behavior.

**P5.2: Completed (100%). Next: P5.3.**

## P5.2 acceptance work

1. Character Identity Lock — PR #195; stable Character IDs, approved age/appearance/wardrobe and Scene/Shot identity validation.
2. Voice Identity Lock — PRs #196 and #197; optional approved voice profiles persist in immutable Blueprint canon and production prompts cannot fall back to mutable legacy voice data.
3. Character State Continuity Lock — PR #198; previous Shot end-frame physical condition, clothing, and emotional state are checked against the next Shot start frame; unexplained changes and missing states block Process 02 validation and auto-approval.
4. Environment Identity Lock — PR #199; approved location, building/layout, day/night, weather, lighting and art/visual style are locked; missing approved anchors and unapproved drift are rejected.
5. Production wiring — PR #200; the Environment Lock is enforced by default in both Server Gateway and Android Native Direct API production context paths without requiring an optional target Shot ID.
6. Final acceptance evidence — CI #1636 passed TypeScript, 479/479 tests, web build, Android debug/release APK build, and Android JVM tests. Live AI generation and physical-device testing are not claimed.

**P5.2: Completed (100%). Next: P5.3.**

## P5.1 acceptance work

1. Keep the approved immutable Blueprint as the sole production canon source.
2. P5.1d complete: use selected-part approved context consistently in Server Gateway and Android Native Direct API generation.
3. P5.1e complete: enforce exact target-boundary character-state snapshots and prevent later-Part snapshot leakage.
4. P5.1f1 complete: enforce stable Character ID resolution during Part approval (PR #183).
5. P5.1f2 complete: enforce stable Character ID resolution during Chapter continuity audit, memory commit, and Blueprint memory initialization (PR #184).
6. P5.1g complete: validate confirmed timeline event Character/Location references against approved Blueprint IDs (PR #185; CI #1551 PASS).
7. P5.1h complete: enforce explicit approved world-rule constraints independently of era labels (PR #186; CI #1554 PASS).
8. P5.1i complete: validate every Scene's source Chapter reference, including projects with no Chapter records, while preserving explicit STANDALONE_ references (PR #187; CI #1557 PASS).
9. P5.1j complete: reject Process 02 Scene output whose source Chapter differs from the selected approved Chapter or whose converter returns an empty/non-array result; preserve existing target scenes and shots on invalid generator output (PR #188; CI #1560 PASS).
10. Workflow coverage: Generate Idea reaches Process 02; Short Novel and Long Novel approval-to-Process-02 regressions exist (PR #191). AI Novel Creation full deterministic Blueprint Approval → Chapter Generation → Process 02 Scene/Shot contract and approved-golden-sample semantic/contradiction assertions merged in PR #193 (CI #1578 PASS). PR #192 supplies the deterministic approved-Blueprint-to-Three-Box contract fixture.
11. Cross-shot identity and continuity regression coverage exists in `canonContext.test.ts` and `cinematicIntelligence.test.ts`; keep it in the acceptance evidence.
12. Complete golden-sample semantic review separately from structural tests. Do not claim live AI generation or physical Android testing without evidence.
13. P5.1n adds deterministic structured-proposal grounding: unknown Blueprint locations and unsupported timeline event descriptions become unresolved CRITICAL issues; regression assertions cover both.
14. P5.1 is accepted: PR #194 merged as `c63cfff` and CI #1586 passed TypeScript, full tests, web build, Android debug/release, and Android JVM checks.

## Latest atomic work

- P5.2 PR 4/4 — Environment Identity Lock merged in PR #199 (`08d4ce515c96df2bf1ddbd917a2f3db6eedef093`); CI #1631 PASS. Exactly three files changed: `src/core/canonContext.ts`, `src/core/canonContext.test.ts`, and `PROGRESS.md`.
- P5.2 production-wiring follow-up — PR #200 merged (`d5166e8c7aaec4ca1c6290f598f9c1f89d30b194`); CI #1636 PASS (run [49291629064](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49291629064)). The Environment Lock is now built by default in the two-argument production context called by both `server/geminiService.ts` and `src/core/ai/studioAiClient.ts`. CI passed TypeScript, 479/479 tests, web build, Android Debug/Release APK build, and JVM tests. Exactly three files changed.

**P5.2: Completed (100%). Next: P5.3.**


- P5.1l: merged PR #192 (`a768e4b`); CI run #1572 passed TypeScript, full tests, web build, Android debug/release APK builds, Android JVM tests, and PR Safety Guards. Added approved-Blueprint deterministic Three-Box contract fixture.
- P5.1m: merged PR #193 (`66adebe`); CI #1578 PASS. Added AI Novel Creation Blueprint-to-Chapter-to-Process-02 contract coverage and approved-golden-sample canon/contradiction assertions.
- P5.1n: merged PR #194 (`c63cfff`); CI #1586 PASS. Unsupported structured Blueprint Location/Story Event proposals are blocked as unresolved CRITICAL issues.
- P5.2 PR 1/4: PR #195 merged (`cc28ba97dc101517c60fd9622e4c01e244a70fa8`); CI #1591 PASS. Adds Character ID-bound age/appearance/wardrobe locks, rejects Scene-cast/Shot-ID mismatches, replaces stale identity-lock blocks, and prevents missing approved appearance from being filled by mutable legacy profile data. Regression coverage is in `src/core/canonContext.test.ts`.
- P5.2 PR 2A: PR #196 merged (`ed009d23746b6e8dc898021c2958bc9ae7841273`); CI #1605 PASS. Adds optional voice-profile capture into Blueprint character architecture during initial creation, preserves immutable Approved Blueprint voice data on reload, and prevents mutable legacy voice-profile fallback when an existing Blueprint omits voice. Regression coverage is in `src/core/storyBlueprintDraft.test.ts`.
- P5.2 PR 2B: Production Voice Identity Lock implemented in `src/core/canonContext.ts` with regression coverage in `src/core/canonContext.test.ts`. CI #1608 exposed two test-fixture defects (multi-character approved voices absent; legacy voice seeded before approval and discarded by approval persistence). Corrected both fixtures on the existing PR branch in commits `079592a` and `3a1b191`; enforcement code remains unchanged. Merged as PR #197 (`6bf0e8839bee660ecf2724a3f7c816610ee83a8e`); CI #1611 PASS.

- P5.1d: merged PR #181 (`41e2b5f`); CI run #1538 passed TypeScript, full tests, web build, Android APK builds, and Android JVM tests.
- P5.1e: merged PR #182 (`5685c6f`); CI run #1541 passed TypeScript, full tests, web build, Android APK builds, and Android JVM tests. PR Safety Guards, Sensitive-Area PR Alert, and Zero-Quota Auto Status workflows also completed successfully.
- P5.1f1: merged PR #183 (`9d2c263`); CI run #1545 passed TypeScript, full tests, web build, Android debug/release APK builds, and Android JVM tests. Part approval resolves by stable ID; unique-name fallback applies only when ID is absent.
- P5.1f2: merged PR #184 (`3bcfbfc`); CI run #1548 passed TypeScript, full tests, web build, Android debug/release APK builds, and Android JVM tests. Regression coverage covers duplicate-name initialization and conflicting ID/name Chapter commits.
- P5.1g: merged PR #185 (`6c48fb3`); CI run #1551 PASS. Confirmed timeline events validate Character and Location IDs against the approved Blueprint; unsupported references are excluded from structured context and surfaced as warnings.
- P5.1h: merged PR #186 (`48bd41c`); CI #1554 PASS for TypeScript, full tests, web build, Android debug/release APK builds, and Android JVM tests.
- P5.1i: merged PR #187 (`6b15ddd`); CI #1557 PASS. Continuity audit now reports blank and dangling Scene → Chapter references, including projects with no Chapter records, while preserving `STANDALONE_` IDs.
- P5.1j: merged PR #188 (`0540b3a`); CI #1560 PASS for TypeScript, full tests, web build, Android debug/release APK builds, and Android JVM tests. Process 02 now rejects Scene output with mismatched Chapter provenance and empty output before replacing target data; regression tests confirm existing Scene/Shot preservation.
- P5.1k: merged PR #191 (`0097840`); CI #1567 PASS for TypeScript, full tests, web build, Android debug/release APK builds, and Android JVM tests; final Zero-Quota run #1257 SUCCESS.

## Guardrails

- Preserve Local-First behavior, Android Native Direct API, optional Server Gateway, Local Mode, persistence, existing APIs, and mobile workflows.
- Do not silently rewrite approved Blueprint content or conceal missing canon with generic defaults.
- Keep PRs atomic (2–4 files where practical), preserve backward compatibility, and do not weaken retry, cancellation, API security, or no-replay safeguards.
- P5.0 remains audit-only; source-code implementation belongs to later approved phases.

## OpenAI Custom Base URL feature

- PR #203 opened from `feat/openai-custom-base-url` against `main`.
- Scope: OpenAI-compatible Base URL support for Local Mode, including Web Direct routing, Web key-vault/model discovery metadata, Android Native vault persistence and transport, custom model IDs, and authenticated chat-completions verification when a custom host does not support `/models`.
- **Status:** **Merged/completed** in PR #203 at 2026-12-14 14:00:51 UTC. Merge commit: `c2088c96cbb84804b44248d729864035929f4421`.
- **Validation:** PR #203 is confirmed merged. Its scope and regression coverage are recorded above; no live FreeModel API call or physical Android-device test is claimed.
- **Next:** No outstanding merge action for this feature; the Custom-provider response-start timeout follow-up is recorded below.


## Custom OpenAI-compatible provider response-start timeout

- Branch: `fix/custom-provider-timeout`, based on current `main` after PR #203.
- Custom first-response timeout: `60,000ms`; Gemini/OpenAI/Claude remain `10,000ms`; post-response overall timeout remains `60,000ms`.
- Web Direct and Server Gateway use provider-aware timeout selection and matching timeout messages.
- Android NativeAiHttp defaults Custom to `60,000ms`; OkHttp connect/write follow the supplied start timeout, read allows at least the overall timeout, and call timeout remains unbounded while plugin timers enforce cancellation.
- Added TypeScript and Android JVM regression assertions.
- **Status:** **Merged/completed** in PR #204 at 2026-12-14 14:24:36 UTC. Merge commit: `886b79bca8c87f1e676cd60314c73c6868caefc3`.
- **CI:** Run [#49307773551](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49307773551) completed successfully; TypeScript checks, web production build, Android Debug/Release builds, Android JVM tests, and the full test suite passed (**484/484**). No live third-party API or physical Android-device test is claimed.
- **Next:** Continue from the Phase tracker above; P5.3 — First Frame & Last Frame Quality remains the next CPQE phase.

## Manual FreeModel E2E pipeline smoke test

- Implementation PR #206 — [Manual FreeModel E2E pipeline smoke test](https://github.com/cxitzawwai10-dotcom/Chicken/pull/206), merged at 2026-12-14 14:58:37 UTC (merge commit `b536c7beccc41073dfeb9bb595a539e8a353a1ae`). It introduced the guarded manual workflow, core pipeline runner, and parser regression tests.
- Finalization follow-up PR #207 — `feat/freemodel-e2e-finalize` — adds the full generated story-input/profile/concept/macro-outline payload to the JSON artifact and synchronizes this progress record. It does not change the workflow or parser test files.
- The workflow uses the existing Chicken story-input interpreter, Story Concept, Macro Outline, full Blueprint builder/approval transaction, Process 02 screenplay scene conversion, shot prompt builder, Three-Box formatter, approved-canon checks, and shot automation quality gate. It records per-stage latency, HTTP status, token usage, output validation, strips streamed `<think>` blocks before core JSON parsing, writes a Markdown step summary, and uploads the complete JSON/Markdown artifact as `freemodel-e2e-output`.
- `FREEMODEL_API_KEY` and `FREEMODEL_BASE_URL` are required repository secrets; the API key is masked and never serialized into outputs. Optional Telegram completion/failure notifications use existing Telegram secrets. Production app source remains unchanged; no mock fallback or embedded key was added.
- **Validation:** Implementation CI run [#49314922768](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49314922768) PASS — TypeScript, **486/486 tests**, web build, Android Debug/Release APK builds and JVM tests. PR Safety Guards #358 PASS, including actionlint workflow-definition validation. Follow-up PR #207 runs the same checks on the finalized two-file diff. Live FreeModel generation remains a manual dispatch and has not been run as part of PR validation.
- **Status:** PR #206 and finalization follow-up PR #207 are both merged. The finalized manual workflow is ready for live dispatch; no live FreeModel API execution is claimed.
- **Next:** Continue CPQE Phase **P5.3 — First Frame & Last Frame Quality** after finalization PR #207 is merged.


## Custom provider overall completion timeout extension

- Branch: `fix/custom-completion-timeout`.
- Custom overall completion timeout is 150,000ms; Gemini, OpenAI, and Claude remain at 60,000ms. Custom response-start timeout remains 60,000ms.
- Web fetch AbortController supports the configured 150,000ms overall window (its existing cap is 180,000ms). Android native read timeout is at least 160,000ms and native call timeout remains unbounded while the plugin timer enforces 150,000ms cancellation.
- FreeModel E2E stage limits are 180,000ms to leave transport/completion headroom.
- Regression coverage asserts provider-specific timeout selection, accurate Custom completion-timeout messaging, Android native defaults, and E2E stage timeout.
- **Status:** PR #209 merged after CI Run #49325186838 passed TypeScript, 490/490 unit tests, Web production build, Android Debug/Release APK builds, and Android JVM tests.
- **Next:** Re-run the manual FreeModel E2E workflow and inspect its generated artifact/logs.

## FreeModel E2E Custom provider key-store seeding

- Root cause: the isolated CI runner did not initialize Chicken's in-memory Custom provider API Manager key metadata before Stage 1, causing the provider pool to report no saved Custom keys.
- Fix branch: `fix/freemodel-e2e-seed-key`; the runner validates and masks the environment key, seeds safe masked Custom-provider metadata into the in-memory vault cache, and binds that key pool plus the selected model into the Stage 1 provider context. The raw API key remains ephemeral in direct transport only and is excluded from reports/artifacts.
- `FREEMODEL_BASE_URL` defaults to `https://freemodel.in/v1` in both workflow and runner. Production application files remain untouched.
- Regression tests cover successful Custom-key seeding, default base URL, selected model metadata, masked-only storage, absence of raw secret in stored metadata, and missing-key rejection.
- **Status:** **Merged/completed** in PR #208 at 2026-12-14 15:23:15 UTC. Merge commit: `66cbd0d2fbe2d62354024dd8aab0fada922bee11`.
- **Validation:** PR #208 CI and actionlint passed; raw API key remains ephemeral and masked. Subsequent live E2E verification is tracked below.


## FreeModel E2E Generate Idea Stage 0

- Branch: `feat/freemodel-e2e-generate-idea-stage0`, based on current `main` after PR #209 merge.
- `scripts/freemodel-e2e-pipeline.ts` now starts with Chicken's production `generateStoryIdeasDirect()` engine and requires exactly one quality-checked idea before Story Input → Story Concept → Outline → Blueprint approval → Process 02 / final Three-Box prompts.
- The generated idea's premise, title, genre, setting, theme, character concept, conflict, ending, unique hook, synopsis, and cinematic appeal are handed forward into the existing pipeline. No fixed premise or invented story defaults are substituted.
- Manual workflow inputs: optional `genre` (default `Romance / Drama`) and optional `idea_prompt`; blank seed requests a fresh idea in the selected genre. Model default remains `gpt-6.2-astra`.
- Stage 0 latency, token usage, and generated idea text are included in the GitHub Step Summary, Telegram success/failure summaries, and `freemodel-e2e-output` JSON/Markdown artifacts. Existing 180,000ms stage timeout and secret masking remain intact.
- Regression tests cover fresh-idea genre prompting, optional seed topic handling, and full generated-idea handoff into Story Input. Production application source files are not modified.
- **Status:** **Merged/completed** in PR #210 at 2026-12-14 16:01:22 UTC. Merge commit: `61940cbdd437ae3698a171a2faf8673b5f3caf08`.
- **Validation:** PR #210 added Stage 0 Generate Idea, transfers the generated quality-checked idea into Story Input, and passed its required CI/actionlint checks. Live E2E remains separately validated by manual dispatch.


## Custom provider JSON mode and response extraction

- Branch: `fix/custom-json-extraction`, based on `main` at `3f9319b1c49e73cbc235e14a4e2326e8843d9f73`.
- Custom OpenAI-compatible requests explicitly send `response_format: { type: "json_object" }` whenever JSON output is requested, independent of discovered-model capability metadata. Other providers retain their existing schema/capability behavior.
- Server Gateway and Android Native Direct API extract the first balanced, valid JSON object/array from Custom JSON responses, including responses wrapped in Markdown fences or surrounding prose; streamed Custom JSON is normalized after stream completion.
- Regression coverage exercises the FreeModel-style Custom model ID, forced JSON request mode, Markdown-decorated output, and Native Direct transport. Existing provider routing, keyId-only native bridge, SSRF pinning, timeout/cancellation, and non-Custom JSON behavior are preserved.
- **Status:** **Merged/completed** in PR #211 at 2026-12-14 16:34:25 UTC. Merge commit: `3f595ba8759c99614eeabf7f2f2b9b90a52c9a30`.
- **Validation:** CI passed TypeScript, 495/495 unit tests, Web production build, Android Debug/Release APK builds, and Android JVM tests. This establishes JSON mode and balanced extraction; live Run #7 subsequently exposed prose-only malformed output, addressed by the follow-up recorded below.


## FreeModel Custom JSON repair, diagnostics, and mode selector

- Branch: `fix/custom-idea-json-and-modes`, based on `main` HEAD `0d9ba1cc796d0db6940f77868322462034f4a2f2`.
- Live Run #7 ([49337761963](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49337761963)) passed type checking, 495/495 unit tests, and 9/9 pipeline tests, but Stage 0 failed parsing Burmese prose: `Custom returned malformed JSON: Unrecognized token 'ဇ'`. The model call itself returned HTTP 200 with 3,915 output tokens.
- `DirectAiClient.generateStructuredJson()` now adds a Custom-only JSON-only system guard, concise-string requirements, and one strict repair retry for malformed/empty JSON, including when optional JSON retry settings are zero. Existing non-Custom retry and transport safeguards remain unchanged.
- Malformed JSON errors include sanitized first/last 500-character snippets; known ephemeral API keys are explicitly scrubbed. E2E stage errors carry this diagnostic into the JSON/Markdown artifact.
- Workflow mode selector exposes the four active UI combinations: `generate_ideas_novel`, `generate_ideas_direct_video`, `ai_novel_creation_novel`, and `ai_novel_creation_direct_video`. Legacy `manual_story` and `chatgpt_assistant` values are excluded because the active Story Input UI does not expose them.
- Selected mode is wired to `story_creation_mode` and `production_mode`, and recorded in the Step Summary, Telegram notifications, and JSON/Markdown artifacts.
- **Files changed:** `src/core/ai/DirectAiClient.ts`, `src/core/ai/DirectAiClient.test.ts`, `scripts/freemodel-e2e-pipeline.ts`, `scripts/freemodel-e2e-pipeline.test.ts`, `.github/workflows/freemodel-e2e-pipeline.yml`, and this tracker.
- **Status:** Implementation in progress; PR and CI/actionlint validation pending. No claim of successful live FreeModel generation or physical Android-device testing.
- **Next:** Run targeted tests, TypeScript, full suite, actionlint, Web build, Android Debug/Release builds and JVM tests; open one PR after verification.

## Direct Video Approved Blueprint authorization follow-up

- Branch: `fix/direct-video-blueprint-authorization`, based on `main`.
- Process 02 Direct Video screenplay authorization now resolves the immutable Approved Blueprint through `resolveApprovedCanonContext()` before conversion and requires the requested Chapter ID to exist in that verified Blueprint outline. It does not require explicit novel Chapter approval.
- Novel Mode retains the original `Only explicitly approved chapters can be converted to screenplay scenes.` guard and its original guard ordering.
- The FreeModel E2E runner now explicitly checks Direct Video screenplay context provenance against the Blueprint `approved_version_id` before conversion. Regression tests cover approval-independent Direct Video authorization, missing/unapproved Blueprint rejection, and Chapter ID mismatch.
- **P5.3 tracker status is unchanged:** `Next`; this authorization correction does not complete or advance First Frame & Last Frame Quality.
- **Status:** Implementation committed on the branch; CI, Android/Web build, unit test, and actionlint validation pending PR checks.
- **Next:** Complete CI verification for this atomic authorization fix; CPQE next phase remains P5.3.


## Blueprint scene day/night canon follow-up

- PR #218 — [Require canonical DAY/NIGHT state per Blueprint scene](https://github.com/cxitzawwai10-dotcom/Chicken/pull/218), branch `fix/blueprint-scene-day-night-canon`.
- Blueprint generation, chapter-outline regeneration, and section regeneration now require scene entries with explicit `[DAY]` / `[NIGHT]` tokens. Deterministic English/Burmese cue normalization runs before approval; conflicting, missing, or incomplete scene-time canon fails closed.
- Process 02 accepts only exact `DAY` / `NIGHT` values and no longer silently maps invalid values to `NIGHT`. Existing `canonContext.ts` Environment Identity Lock is unchanged and covered by an Approved Blueprint regression.
- Regression coverage added for prompt/schema rules, English/Burmese normalization, approval rejection, and Direct Video Process 02 gate + environment lock.
- **P5.3 tracker status remains unchanged: Next.** This follow-up does not claim P5.3 completion or advance the phase.
- **Status:** PR #218 was squash-merged into `main` (merge commit `a1fdb002d81747d458d6286f2867baad2f314fdb`). CI Run #49450888613 passed TypeScript, unit tests, Web production build, Android Debug/Release APK builds, and JVM tests; PR Safety Guards Run #49450888699 passed actionlint.
- **Next:** Keep P5.3 — First Frame & Last Frame Quality as the next CPQE phase after this bug-fix PR is accepted.

## Blueprint canonical weather and time normalization follow-up

- Branch: `fix/blueprint-canonical-weather`, based on the current `main` HEAD after PR #218.
- Blueprint AI generation and chapter-outline/section regeneration now require one canonical `[WEATHER: CLEAR|OVERCAST|RAIN|STORM|FOG|SNOW|WINDY]` tag per scene alongside the preserved Burmese/English narrative.
- Pre-approval normalization maps canonical tags and explicit English/Burmese weather cues, rejects missing or contradictory weather, and records canonical weather states in the Blueprint atmosphere canon. Environment Identity Lock recognizes the canonical states and expanded Burmese weather vocabulary while retaining its missing-weather fail-closed guard.
- Scene-time normalization preserves the original description and deterministically maps Burmese/English intervals plus clock times: DAY `05:00–18:29`, NIGHT `18:30–04:59`. Conflicting or absent time cues remain approval-blocking.
- Regression coverage added for canonical weather tags, Burmese weather vocabulary including `မိုးမှုန်`, genuine missing-weather rejection, Burmese/English time cues, and clock-time boundaries.
- **P5.3 tracker status remains unchanged: Next.** This follow-up does not claim P5.3 completion or advance the phase.
- **Status:** PR #219 was squash-merged into `main` at `a4808c14a49d97cbba4459ba45e10abe906f527d`. CI Run #49454910646 completed successfully: TypeScript, 519/519 unit tests, Web production build, Android Debug/Release APKs, JVM unit tests, and actionlint all passed.
- **Next:** P5.3 — First Frame & Last Frame Quality remains `Next`.


## Merged canon follow-ups after PR #218

- PR #219 — canonical weather and deterministic time normalization — **merged** at `a4808c14a49d97cbba4459ba45e10abe906f527d`.
- PR #220 — scene-level environment canon handoff — **merged** at `c93339a6958cdca1e81a912c4daf171ffa513c6c`.
- PR #221 — Burmese character-state negation semantics — **merged** at `9b44148beb7af4ddde00b50d44616b5b5e41c6f6`. CI Run [#49478910389](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49478910389) passed TypeScript, full unit tests, Web production build, Android Debug/Release APKs, and JVM tests; PR Safety Guards Run [#49478910310](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/49478910310) passed actionlint.
- **P5.3 status remains unchanged: Next.** These canon/E2E routing follow-ups do not claim First Frame & Last Frame Quality completion.

## FreeModel E2E raw Story Input routing and tracker synchronization

- PR #222 — [Route raw Story Input and fail closed on invalid E2E modes](https://github.com/cxitzawwai10-dotcom/Chicken/pull/222), branch `fix/e2e-story-input-routing-and-tracker`, based on current `main` HEAD `f8e8088f88a0e1a5a29804be0d0e9ad65c06082e`.
- Adds the distinct `story_input_direct_video` route: raw `INPUT_STORY_INPUT` initializes the project and bypasses Stage 0 `generateStoryIdeasDirect()`; the remaining modes preserve the existing Generate Idea route.
- Unknown mode strings now fail closed with an explicit supported-mode error. Story Concept and Macro Outline are blocked until the interpreter's Missing Information Report has no unresolved required fields and its contradiction report is empty.
- The manual workflow accepts `story_input`, provides a Burmese premise default, and forwards it as `INPUT_STORY_INPUT`. Regression tests cover Stage 0 bypass, raw premise preservation, empty-input rejection, unknown-mode rejection, and missing-information/contradiction blocking.
- **Files:** exactly `scripts/freemodel-e2e-pipeline.ts`, `.github/workflows/freemodel-e2e-pipeline.yml`, `scripts/freemodel-e2e-pipeline.test.ts`, and `PROGRESS.md`. No `src/core/` files changed.
- **Status:** PR #222 opened; CI and actionlint validation pending. No live FreeModel generation or physical Android-device test is claimed.
- **P5.3 tracker status remains unchanged: Next.**
- **Next:** Complete PR #222 TypeScript, full unit test, Web production build, Android Debug/Release APK, JVM test, and actionlint verification.


## FreeModel chapter-limit and E2E report completeness — Part 2 of Plan A

- PR #222 — [Route raw Story Input and fail closed on invalid E2E modes](https://github.com/cxitzawwai10-dotcom/Chicken/pull/222) — **merged** on 2026-12-15 06:33:21 UTC; merge commit `6c2e95a7536f73e9ceed0660d827b9713fb60d61`.
- PR #223 — [Honor custom style overrides and gate final video prompts](https://github.com/cxitzawwai10-dotcom/Chicken/pull/223) — **merged** on 2026-12-15 06:55:11 UTC; squash merge commit `aded62043ebd963330cc471b2de733ce742b60fa`.
- Current `main` at this PR's start: `2034cbe9d04a8eeb745fe45a0ca88d1af17c6f8b`.
- Part 2 changes: chapter-outline and full-Blueprint generation now use the requested `target_chapters` value directly and reject non-integer/out-of-range values (2–12) with operation-specific diagnostics; the E2E runner explicitly bounds smoke runs to 2 chapters; Markdown retains a three-shot quick preview and includes complete untruncated prompt boxes for every generated shot.
- Regression tests cover smoke-run bounds and full Markdown output beyond three shots.
- **PR:** [fix/chapter-limit-and-e2e-report-completeness](https://github.com/cxitzawwai10-dotcom/Chicken/pull/224) — implementation and CI validation pending.
- **P5.3 status remains unchanged: Next.** This E2E and chapter-limit work does not claim First Frame & Last Frame Quality completion.
- **Next:** Complete TypeScript, full unit tests, Web production build, Android Debug/Release APK builds, JVM tests, and actionlint for this PR.

## Carry-the-Story Plan — completion record (PRs #248–#250)

- **PR #248 — Page 01 Story Input carry-forward & generic fallback removal:** **MERGED** to `main`; merge commit `3c513a383b387d1aaa09241bafd2138c4c809bae`.
- **PR #249 — Page 1 Blueprint visual/DAY-NIGHT/weather auto-normalize:** **MERGED** to `main`; merge commit `c5fec1dca6e8e76cd5fc26a2fd34e061a90a2b2f`.
- **PR #250 — Process 02 Stage 13 soft-pass / non-blocking continuity:** **MERGED** to `main`; merge commit `56bce556476d9d8ba0b8dfb29162a0bd8bce69e3`. CI #1947 **PASS**.
- The three Carry-the-Story implementation PRs are complete. This record does not change application source, workflow files, tests, runtime architecture, or approved Blueprint content.
- **Unverified / Next:** Live E2E reproduction for Run #39 / #33 / #36 remains outstanding; no live E2E run is claimed. Physical Android-device testing also remains outstanding; CI Android Debug/Release builds and JVM tests do not establish physical-device validation.
- **Phase tracker preserved:** P5.1 — Story & Canon Accuracy remains **Completed**. P5.3 — First Frame & Last Frame Quality remains **Next**, unchanged from the existing tracker. No phase advancement is implied by the Carry-the-Story Plan.
- **Next:** Perform the separately authorized Live E2E reproduction and record its actual artifacts/results; physical Android-device validation remains separate. Do not mark either item complete without evidence.


## PR #253 — Custom provider output-token default removal

- Status: implementation submitted from branch `fix/remove-custom-default-max-tokens`; base `main` at `5ab35943114c01033df6e76a02533f911388c0d8`.
- Scope: `src/core/ai/providers/openaiAdapter.ts` omits `max_tokens` for Custom requests without a positive explicit `request.maxTokens`; explicit values remain capped by `maxOutputTokensLimit`. Added focused adapter tests for omission, explicit forwarding, and hard-limit capping.
- `src/core/ai/models.ts` default metadata remains unchanged; non-Custom provider defaults remain unchanged.
- PR #252 fail-closed `finish_reason=length` handling and JSON-only/schema guards are unchanged. No workflow, persistence, Android, auth, Gateway, or Local Mode changes. No live E2E run.
- Validation: GitHub PR CI must verify type checking and unit tests, including `src/core/ai/providers/openaiAdapter.test.ts`, `src/core/ai/DirectAiClient.test.ts`, and `scripts/freemodel-e2e-pipeline.test.ts`. FreeModel proxy behavior when `max_tokens` is omitted remains unverified until a separately authorized live E2E run.
- Phase tracker: CPQE P5.3 remains the next phase; this provider transport correction does not complete or advance a CPQE phase.

## FreeModel E2E sanitized request diagnostics and run-history summary — PR #254

- PR #254 — [Sanitized per-request diagnostics and E2E run summary](https://github.com/cxitzawwai10-dotcom/Chicken/pull/254), branch `chore/freemodel-e2e-observability`, based on current `main` SHA `80d0bb7816bebe552db78c466f41f6da7ee5fe2f`.
- Adds `request-log.jsonl` with request metadata, prompt character count only, max-token sent/omitted state, HTTP status/latency, finish reason, usage, redacted response preview, exact sanitized transport error/abort/timeout, and detectable retry markers. Full prompts, headers, credentials, and raw environment values are not written.
- Adds single-line `run-summary.json` / `e2e-summary.json`, `e2e-history.jsonl`, and `e2e-history.md` table row; the run summary row is also appended to `GITHUB_STEP_SUMMARY`. New files are uploaded only as the `freemodel-e2e-output` artifact; no runtime log/ledger is committed to `main`.
- Focused tests cover secret redaction, prompt-length-only handling, max-token omission, token/finish-reason extraction, JSONL serialization, repair-trigger classification, summary aggregation, and Markdown row formatting.
- `FREEMODEL_E2E_STAGE_TIMEOUT_MS` and `.github/workflows/gdrive-sync.yml` are unchanged. Existing Drive artifact-ledger sync can be added as a separate `workflow_run`/artifact-download + rclone follow-up reusing existing Drive secrets; no Drive secret/auth changes are needed for this PR.
- No live E2E was dispatched. Retry cause is classified when JSON/canon repair markers are present; repeated requests without such markers remain explicitly unclassified rather than guessed.
- **Validation:** CI Run #1977 verify job passed on code SHA `d313b855ff775b61601a355f3ac812de506481eb`: `bun run lint` PASS, `bun run test` **591/591 PASS**, Web production build PASS. PR Safety Guards Run #571 (actionlint) and Sensitive-Area PR Alert Run #571 PASS. Latest head `ad3e02ce42ec82505e30b2be05b3284e733c4ab2` adds the failure-path request-log flush before summary aggregation; CI Run #1978 is pending for this latest head. Android Debug/Release APK and JVM checks have not yet completed.
- **Phase tracker unchanged:** P5.3 — First Frame & Last Frame Quality remains **Next**.
- **Status:** PR #254 remains open and unmerged. No live E2E was dispatched.
- **Next:** Complete CI for latest PR head, including Android Debug/Release APK and JVM checks; CPQE next phase remains P5.3.

<!-- AUTO-STATUS:START -->
**Automatically maintained status — do not edit this block.**
- Main HEAD: 45f19364c0fce4e624ea149049009ac63226e6db
- Updated (UTC): 2026-12-31T17:19:54.332Z
- Latest commit: feat(storage): add durable owner-scoped Hook Bank storage (#318)

Last 5 commits on main:
- 45f1936 — feat(storage): add durable owner-scoped Hook Bank storage (#318)
- 47830fa — chore(status): refresh project status [skip ci]
- c570970 — chore(status): refresh project status [skip ci]
- 1d480ea — chore(progress): update auto markers [skip ci]
- 28702bd — chore(status): refresh project status [skip ci]
<!-- AUTO-STATUS:END -->

<!-- AUTO-E2E:START -->
**Automatically maintained E2E history — missing artifact fields are recorded as unknown.**

| Run # | UTC date | Model | Result | Failed Stage | Total Tokens | Raw error (truncated) | Workflow |
|---|---|---|---|---|---:|---|---|
| [#409](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53004111123) | 2026-12-31 | unknown | unknown | unknown | unknown | unknown | [Run](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53004111123) |
| [#408](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003912720) | 2026-12-31 | unknown | unknown | unknown | unknown | unknown | [Run](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003912720) |
| [#407](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003626925) | 2026-12-31 | unknown | unknown | unknown | unknown | unknown | [Run](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003626925) |
| [#406](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003516217) | 2026-12-31 | unknown | unknown | unknown | unknown | unknown | [Run](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53003516217) |
| [#405](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53001302376) | 2026-12-31 | unknown | unknown | unknown | unknown | unknown | [Run](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/53001302376) |
<!-- AUTO-E2E:END -->

## PR #268 — V1 fail-fast and S1-S5 policy

- Main synchronization: main HEAD `343d31875f13db504a06ae4220726516859b0e81`; branch merge base equals main, ahead 18 / behind 0 before this documentation sync. Main's previously integrated 52 commits were audited; no substantial overlap with the PR's AI-core files was identified. Main's latest `PROGRESS.md` content is the source for this update.
- Step A: opt-in single-attempt/fail-fast behavior, explicit-zero Custom JSON retry handling, structured truncation rejection, and dispatch-time hard deadline capped at 180 seconds.
- Step B: explicit `s1S5Policy`, Stage 1–5 token budgets, shared 20-call pre-dispatch cap, and session/standalone pool propagation.
- Custom JSON backward compatibility: `DirectAiClient.generateStructuredJson` defaults Custom repair retries to 1 when unspecified; `executeStudioStructuredJson` preserves that default when policy is off and explicitly sets zero when policy is on.
- Regression test: `Studio Custom JSON repair keeps one default retry only when S1-S5 policy is disabled`; asserts policy-off `maxJsonRetries=1` and 2 fetches, policy-on `maxJsonRetries=0` and 1 fetch.
- Protected files: no Native Android, Kotlin Keystore, keyId bridge, `nativeBridgeHelper`, or Cancel changes. No live AI calls and no E2E workflow dispatch.
- Updated-head CI: will be recorded after this PROGRESS.md synchronization triggers the normal `ci.yml` pull-request run.
- PR #268 remains OPEN + DRAFT and is not merged.
- **Next:** Verify focused regression tests and updated-head CI; keep PR OPEN + DRAFT pending acceptance.
## P5.3 deterministic Stage 5 frame-state normalization — replacement PR

- Branch: `feat/p5-3-frame-state-v2`, created from latest `main` HEAD `fa565d42a9d5ec12997129f280a34a5813e964d7`.
- Add optional `last_frame_state` while preserving the legacy `scene_end_state` field and output compatibility.
- Normalize missing `first_frame_state` deterministically from approved Stage 4 `state_in`, the immediately preceding shot end state, or the previous scene final shot end state; preserve explicit values.
- Derive missing `last_frame_state` from the same shot's `scene_end_state`; emit `MISSING/UNRESOLVED` warnings instead of inventing visual details.
- Map normalized First/Last Frame states into Three-Box 1 and 2.
- Regression coverage: within-scene multi-shot carry-over, multi-scene carry-over, missing opening state, missing immediate predecessor end state, explicit First Frame preservation, legacy output compatibility, and Three-Box mapping.
- No prompt text, provider calls, retry behavior, or AI token usage changes. No E2E dispatch.
- **Status:** Replacement implementation submitted; CI pending. P5.3 acceptance is not claimed.
- **PR:** [#282](https://github.com/cxitzawwai10-dotcom/Chicken/pull/282) — OPEN; CI validation pending.
- **Next:** Review updated-head CI and continue P5.3 semantic First/Last Frame integrity validation.


## V2 S1-S5 persistence contract — PR #288 OPEN + DRAFT

- Branch: `feat/v2-orchestrator-persistence`; synchronized with latest `main` at `af4e61f15c69b765dad7570db80f7b1c35946edb`.
- Adds additive `NovelProject.v2Pipeline` persistence and optional `ShotRecord` P5.3 frame-state fields; V2 outputs do not overwrite legacy `scenes`, `shots`, or approved Blueprint data.
- S1 is a deterministic projection of the integrity-verified approved Blueprint; S2-S5 use the PR #287 failover adapter, 180-second per-request deadline, AbortSignal, and shared 20-call cap. Generated S2 names are rebound to approved Blueprint stable IDs.
- P5.3 frame states and Three-Box outputs are persisted in the V2 namespace with per-stage repository checkpoints. Missing/invalid INT/EXT and DAY/NIGHT remain unresolved and are flagged; no legacy SceneRecord is synthesized.
- Legacy Generate Idea / Process 01 UI and `PROJECT_STATUS.md` are unchanged. **Next:** verify final-head CI and Safety Guards; keep draft, do not merge or dispatch live E2E.

PR #288: https://github.com/cxitzawwai10-dotcom/Chicken/pull/288


## PR-A — Myanmar font rendering and UI smoke harness — PR #305

- Branch: `fix/burmese-font-harness`; base: `main`; PR #305 is OPEN + DRAFT.
- Install `fonts-noto-core` before the UI smoke run and fail if `fc-match :lang=my` does not resolve to a Myanmar font.
- Remove letter spacing from `.prose-burmese` and the Burmese synopsis text.
- Preserve PR #302 MP4 concat and PR #304's seven UI smoke tests; external network requests remain blocked. The smoke spec has no `document.fonts` check and is unchanged.
- No merge, live E2E, or `workflow_dispatch` was performed.
- **Next:** Verify PR Safety Guards, CI verify, android-build, UI Smoke 7/7, and the PNG artifact on the final PR HEAD; keep OPEN + DRAFT.
