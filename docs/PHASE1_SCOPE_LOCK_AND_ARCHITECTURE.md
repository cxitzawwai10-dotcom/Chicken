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

## Phase 1 exit status

Architecture ownership, creation/production mode separation, idea-generation mismatch, and transport/security constraints have been traced. No application source files were modified. Tests were not run because this was a source audit. The next implementation work belongs to the later workflow/API phases, not an unscoped patch during this audit.
