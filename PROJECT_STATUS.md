# Chicken Project Status

- **Last updated (UTC):** 2026-12-12T17:08:05.084Z
- **Current main commit:** [eeef5294454a](https://github.com/cxitzawwai10-dotcom/Chicken/commit/eeef5294454a7f130a76bf62180bf00dd14dcec1)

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

### Phase 1 — Additional confirmed findings (2026-12-13)

#### F1 — Generate Idea UI hides extra ideas; it does not prevent their creation

- `src/components/StoryInputPanel.tsx` limits the rendered cards with `project.novel_ideas.slice(0, 1)`.
- The same component tracks a batch index and sends it to `onGenerateIdeas`; regeneration increments the batch index.
- `src/core/ai/studioAiClient.ts` asks the Native Direct model for **2** ideas and maps up to 2 results with `.slice(0, 2)`.
- `server/geminiService.ts` asks the Gateway model for **2** ideas and maps up to 2 results with `.slice(0, 2)`.
- `src/App.tsx` persists the generated array into `nextProject.novel_ideas`; it preserves favorites/approved/selected ideas alongside new results.
- Therefore, the UI showing one card is only a presentation limit. The underlying project can store more than one newly generated idea per request. This is a confirmed mismatch against the locked requirement “one idea per generation”.
- The corrective scope is clear but not yet applied: align both generation prompts, response schema/normalization, and project merge behavior to one new idea per request; add tests asserting exactly one newly created idea and preserving existing approved/favorite records. Do not merely change the UI slice.

#### F2 — Creation mode and production mode are separate dimensions

- Active creation modes are `generate_ideas` and `ai_novel_creation`; the UI also has a separate `production_mode` selector for `novel` and `direct_video`.
- Direct Video is a production path that skips novel prose and requires an explicitly approved Story Blueprint for Process 02 scene breakdown (enforced in `src/core/canonContext.ts` and `src/core/twoStageProcess.ts`).
- The direct-video and novel modes must remain separate from the two AI creation modes; do not collapse them into one selector or remove novel mode.

#### F3 — Native Direct request path and Gateway fallback require a focused trace

- `src/App.tsx` currently calls `generateStoryIdeasDirect` when the Native AI HTTP plugin is available; otherwise it throws that Native Direct is unavailable and remote server AI fallback is disabled in Local-First mode.
- `DirectAiClient.test.ts` includes a test invoking idea generation with `transportMode: 'web_gateway'`, proving a Gateway transport test path exists at the client layer. It does not by itself prove the user-facing Generate Idea handler honors the API Manager toggle in every runtime.
- This remains an explicit Phase 1 trace item: establish the actual runtime transport selection and ensure the optional Gateway toggle is reachable without weakening Local-First guarantees.

**Phase 1 status:** IN PROGRESS. No application source files changed. The one-idea mismatch is a confirmed scope defect and should be the first minimal implementation task after the remaining event/pipeline trace and test impact review.

