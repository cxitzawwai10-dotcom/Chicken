# Chicken Project Status

- **Last updated (UTC):** 2026-12-12T16:50:15.652Z
- **Current main commit:** [9d5691ba4552](https://github.com/cxitzawwai10-dotcom/Chicken/commit/9d5691ba4552530dc7c828ee57f9ec5e387c6d18)

## Last 5 merged PRs

| PR | Title |
|---|---|
| [#149](https://github.com/cxitzawwai10-dotcom/Chicken/pull/149) | fix(storage): add CAS guards to Blueprint and chapter actions |
| [#148](https://github.com/cxitzawwai10-dotcom/Chicken/pull/148) | fix(blueprint): harden canon hashing and chapter isolation |
| [#146](https://github.com/cxitzawwai10-dotcom/Chicken/pull/146) | fix(storage): fence native storage result delivery and freeze Process 02 approval |
| [#145](https://github.com/cxitzawwai10-dotcom/Chicken/pull/145) | fix(android): clear SQLCipher key buffer on persistence failure |
| [#144](https://github.com/cxitzawwai10-dotcom/Chicken/pull/144) | fix(android): fence native AI result delivery against logout |

## Open PRs and CI

| PR | Title | verify | android-build | CI Run |
|---|---|---|---|---|
| — | No open PRs | — | — | — |

## Latest successful main Android build

- **Run:** [#1367](https://github.com/cxitzawwai10-dotcom/Chicken/actions/runs/48996486996)
- **APK artifact:** [Download chicken-debug-apk](https://api.github.com/repos/cxitzawwai10-dotcom/Chicken/actions/artifacts/16625414934/zip) (expires 2026-12-19T16:18:54Z)

> Generated automatically via GitHub API. No Gemini API or external AI quota is used.

## Phase 1 — Scope Lock & Architecture (IN PROGRESS)

**Audit base:** `main` at the time of this review. This is a source-level architecture review, not a live-device or production sign-off.

### Confirmed architecture facts

- `src/core/novelInputWorkflow.ts` declares exactly two active creation modes: `generate_ideas` and `ai_novel_creation`. Legacy `manual_story` and `chatgpt_assistant` types/metadata remain readable.
- `src/components/StoryInputPanel.tsx` owns both creation-mode state and advanced story configuration. It imports and renders `MyOwnStoryStudio` as an advanced-settings component; this does not by itself prove a separate My Own Story mode is active.
- `src/core/autoPipeline.ts` contains separate novel-creation and cinematic-production pipeline functions, plus shot prompt formatters that include first frame, last frame, motion, dialogue/voice, camera, lighting, sound, music, transition, and negative prompt.
- `src/App.tsx` orchestrates workflow pages, storage, session lifecycle, API client calls, and pipeline execution. It dynamically imports `studioAiClient` and lazy-loads several panels.
- `src/contexts/LocalSessionContext.tsx` creates a browser-local workspace identity when the native device identity plugin is unavailable; native mode uses the device identity/local session. No account sign-in is required by this context.
- `src/core/ai/DirectAiClient.ts` supports Native Direct and optional Web Gateway transport. The API Manager sign-off document states Native Direct is default and Gateway preference defaults OFF.
- `docs/API_WORKFLOW_PHASE_E_SIGNOFF.md` explicitly withholds final sign-off: backend origin, physical Android behavior, backend deployment connectivity, and live provider requests remain unverified.
- Repository code search for Firebase initialization/auth imports returned no matches. This is a search result, not proof that every Firebase-related string or dependency has been removed.

### Scope decisions to carry forward

1. Product target remains: one story idea → approved outline → approved blueprint → continuity-safe, detailed AI-video shot prompts. Novel-generation capabilities are preserved where they support the existing workflow; do not silently replace or delete them.
2. Keep the two active AI creation modes. Treat `manual_story` and `chatgpt_assistant` as legacy compatibility paths unless later evidence shows active UI dependency.
3. Keep Android Native Direct as primary AI transport and Server Gateway as optional fallback. Do not remove Gateway or disable unrelated backend/storage services when its toggle is OFF.
4. Preserve chapter count customization, project continuity, approval gates, local storage, and existing mobile navigation.
5. Do not declare production readiness from a successful build alone.

### Open architecture questions / blockers

- Trace the full event path from StoryInputPanel controls through App handlers into outline/blueprint generation and final shot export; verify whether each user-visible control has one authoritative source of truth.
- Confirm whether `MyOwnStoryStudio` is only an advanced settings panel or exposes any unwanted legacy workflow controls in the rendered UI.
- Reconcile `production_mode` (`novel` / `direct_video`) with the actual pipeline selection and final export behavior.
- Verify that Generate Idea creates exactly one idea per request and that subsequent outline/blueprint stages use the selected idea without duplicate requests.
- Resolve the documented missing Android backend origin before claiming backend-dependent APK features work.
- Run fresh CI against the audited main commit and complete real-device checks; prior CI evidence is recorded separately and is not a substitute for current verification.

**Phase 1 exit criteria:** complete the end-to-end source trace, document authoritative state/data ownership and mode-to-pipeline mapping, identify concrete mismatches with tests, and agree a minimal change plan before code edits. Phase 1 remains IN PROGRESS.

