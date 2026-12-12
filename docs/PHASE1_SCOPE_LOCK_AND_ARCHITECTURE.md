# Phase 1 — Scope Lock & Architecture Audit

Audit basis: repository source at commit `908e4737882b28070b6299a1c5f971b2ddee3585` (2026-12-13 review). This is an inspection record; no application source code or runtime behavior was changed and no tests were run during this audit.

## Locked product dimensions

- Story creation modes: `generate_ideas` and `ai_novel_creation`.
- Production modes remain separate: `novel` and `direct_video`.
- Do not merge these selectors or remove either production path.
- Generate Idea must create exactly one new idea per request.
- Preserve Local Mode account-free access, Android Native Direct as primary, and the optional Gateway architecture without bypassing authentication or local-key boundaries.

## Authoritative flow and ownership

| Concern | Current owner / source |
|---|---|
| Workflow pages, project orchestration, generation handlers, persistence handoff | `src/App.tsx` |
| Creation mode input, idea-card rendering, user-triggered generation | `src/components/StoryInputPanel.tsx` |
| Project/domain state and normalization | `src/core/studioEngine.ts`, `src/core/types.ts` |
| Native Direct / Gateway transport selection | `src/core/ai/DirectAiClient.ts` |
| Gateway preference persistence | `src/core/ai/activeSelectionStore.ts` |
| API key storage and route-specific vault selection | `src/core/ai/keyVaultClient.ts`, `src/components/ApiManagerPanel.tsx` |
| Native AI request transport | `src/core/ai/NativeAiHttpPlugin.ts` and Android native implementation |
| Direct idea generation prompt and response normalization | `src/core/ai/studioAiClient.ts` |
| Server Gateway idea generation prompt and response normalization | `server/geminiService.ts` |
| Novel / cinematic production orchestration | `src/core/autoPipeline.ts` |
| Approved canon and Process 02 validation | `src/core/canonContext.ts`, `src/core/twoStageProcess.ts` |

## Confirmed findings

### F1 — One-idea requirement is violated below the UI

- `StoryInputPanel.tsx` displays only `project.novel_ideas.slice(0, 1)`; this is only a rendering limit.
- `studioAiClient.ts` asks the model for 2 concepts and maps up to 2 results.
- `server/geminiService.ts` also asks for 2 concepts and maps up to 2 results.
- `App.tsx` persists the generated array and retains selected, favorite, or approved previous ideas.
- Result: a single visible card does not guarantee one new idea per request. Fix all prompt/schema/normalization/merge layers and test retention of prior approved/favorite ideas. Do not only change the card limit.

### F2 — Gateway is deliberately unavailable in account-free Local Mode

- `ApiManagerPanel.tsx` disables the Gateway switch while `isLocalMode` is true and explains that the saved preference is retained for a future account session.
- `DirectAiClient.ts` rejects Gateway and browser-fetch transport for a Local Session; it requires NativeAiHttp.
- The key-vault client separates device-local Keystore keys from authenticated server-vault keys.
- This is a security boundary, not a safe toggle-only bug. Do not weaken it or treat a device-local UID as server authentication. With the current no-login requirement, the optional Gateway cannot be activated in Local Mode; using it requires a separately designed, verifiable server authorization flow.

### F3 — Generate Idea has a Native-plugin hard gate in App orchestration

- `App.tsx` calls the idea generator only when `isNativeAiHttpAvailable()` is true.
- Otherwise, the handler throws “Native Direct AI transport is unavailable. Remote server AI fallback is disabled in Local-First mode.”
- Consequently, browser preview cannot generate ideas through this handler, even though the lower-level DirectAiClient has a Gateway transport implementation and tests.
- Any future browser-preview path must be explicit, safe, and consistent with Local Mode; do not silently send device-local secrets to a server.

### F4 — Transport selection and actual handler are not equivalent

- `DirectAiClient.resolveTransportMode()` supports Native Direct, optional Gateway, and direct fetch under distinct session/platform rules.
- The user-facing Generate Idea handler has an additional NativeAiHttp availability gate before calling the client.
- A client-level Gateway test proves only the lower-level transport, not end-to-end reachability from the Generate Idea UI.

### F5 — Keep the production-mode distinction and approval gates

- Creation mode and production mode are independent dimensions.
- Direct Video remains a separate production route and must preserve the approved Story Blueprint / canon validation before Process 02 scene breakdown.
- Novel creation remains available; do not replace it with Direct Video.

## Minimal implementation plan (not applied)

1. In the workflow implementation phase, enforce exactly one newly generated idea across both Native Direct and Gateway prompts, schemas, normalizers, and project merge logic.
2. Add tests for exactly one result per request and preservation of approved/favorite/selected ideas.
3. Add handler-level transport tests covering Android Local Mode, browser preview, and any authenticated Gateway session; assert that Local Mode never falls back to Gateway or JS fetch.
4. Keep Gateway disabled for account-free Local Mode unless a separately reviewed, verifiable server-authentication design is introduced.
5. Keep both creation modes, both production modes, chapter customization, approval gates, and continuity validation intact.

## Verified workflow and transport matrix

### Creation and production mode mapping

| Dimension | Mode | Responsibility / boundary |
|---|---|---|
| Story creation | `generate_ideas` | Requires genre and creative direction; creates a single new idea for review. |
| Story creation | `ai_novel_creation` | Preferences are optional; AI creates the idea and continues through the shared outline/blueprint workflow. |
| Production | `novel` | Process 01 creates novel content; approved novel material is the source for screenplay/scene production in Process 02. |
| Production | `direct_video` | Does not require novel prose; Process 02 scene breakdown must resolve a valid, explicitly approved Story Blueprint and its immutable version. |

These are independent dimensions. The active Page 01 creation selector exposes only `generate_ideas` and `ai_novel_creation`; legacy `manual_story` and `chatgpt_assistant` identifiers remain in the domain type and compatibility logic. Do not infer that legacy identifiers are active UI choices.

### Project state and persistence ownership

- `App.tsx` owns the active project/session orchestration, generation handlers, state handoff, revision history updates, and persistence dispatch.
- `NovelProject` in `core/types.ts`, initialized/normalized by `studioEngine.ts`, is the shared project aggregate. It carries input, ideas, selected idea, concept, outline, blueprint, chapters, scenes, shots, production mode, approvals, and story memory.
- `StoryInputPanel.tsx` owns transient Page 01 form/mode/card state; generated ideas are not authoritative until the App handler merges and persists them into `NovelProject.novel_ideas`.
- `studioEngine.ts` owns domain transactions and validation; UI components must not bypass its approval/transition rules.
- `canonContext.ts` resolves Process 02 generation context from the immutable approved Blueprint version and dynamic story memory. Unapproved working-draft edits must not be used as authoritative canon.
- `twoStageProcess.ts` owns the two-stage process record and approved-snapshot validation. `autoPipeline.ts` executes novel and cinematic production work; it is not the owner of project identity or persisted project state.
- Chapter/part approvals and story-memory updates remain separate from Blueprint approval. Direct Video requires Blueprint approval before scene breakdown; novel production retains its own complete-novel/chapter approval gates.

### Transport selection matrix (source-level)

| Runtime/session | Gateway toggle | Effective behavior | Phase 1 decision |
|---|---|---|---|
| Android account-free Local Mode | Forced OFF in API Manager | NativeAiHttp / Android-local key vault only; no Gateway or browser-fetch fallback | Preserve fail-closed behavior. |
| Android authenticated/account session | OFF | Native Direct | Default route. |
| Android authenticated/account session | ON | DirectAiClient auto-selection may choose authenticated Server Gateway | Optional route; server-vault/auth requirements remain mandatory. |
| Browser preview without NativeAiHttp | Any | Generate Idea App handler currently stops before calling DirectAiClient and reports Native Direct unavailable | Known preview limitation; do not bypass Local Mode security by sending local keys to Gateway. |
| Local session on any platform | Saved preference may remain ON for a later account session | DirectAiClient rejects Gateway/direct-fetch overrides and requires NativeAiHttp | Local-session security boundary takes precedence over saved preference. |

The Gateway preference is stored under `chicken_server_gateway_enabled_v1` and defaults OFF. The API Manager control is disabled in Local Mode and retains the saved preference without enabling Gateway for that session. The Gateway uses authenticated backend routing and the server-side key vault; Native Direct uses the Android-local vault. A local device identity is not proof of server authentication.

### Exact-one-idea acceptance contract

- Each Generate Idea request must add exactly one newly generated `StoryIdeaItem`.
- The contract applies to prompt wording, response schema/normalization, both Native Direct and Gateway implementations, and the App persistence merge.
- Existing approved, favorite, and currently selected ideas must remain preserved according to the existing merge policy; a newly generated idea must not silently overwrite those records.
- A UI slice such as `novel_ideas.slice(0, 1)` is not sufficient evidence.
- Current source violates the contract: both generation prompts request two concepts and both normalizers map up to two. Existing lower-level Gateway tests establish transport capability but do not test the UI handler or the two-result normalization case.

## Phase 1 exit status

**COMPLETE — Scope Lock & Architecture source audit.** The source trace, mode separation, state ownership, transport/security matrix, confirmed mismatches, and minimal downstream implementation plan are now recorded. This phase is an architecture/audit phase; it does not silently implement workflow behavior fixes that belong to the later workflow/API implementation phases.

- [x] Lock product scope and active creation modes.
- [x] Keep creation modes separate from production modes.
- [x] Trace project state ownership and persistence handoff.
- [x] Trace approved Blueprint/canon and Process 02 gates.
- [x] Trace Native Direct / Gateway selection and Local Mode security boundaries.
- [x] Record browser-preview limitation and one-idea mismatch.
- [x] Define acceptance criteria and minimal downstream implementation plan.
- [x] Confirm no application source code was changed as part of Phase 1.
- [ ] Implementation fixes and their tests — intentionally deferred to the relevant later phases, not a Phase 1 exit requirement.

Audit source: `main` application source at `c7935fd1abd15ef5acd6ab3db411d2f4050b055c`; current branch head at time of close: `f484915fd36189d7e3478e4efff67752638fe363` (status-only commit on top of the audited source). This is a source-level closeout; it does not claim physical Android, production backend, live provider, or browser-preview runtime verification.

