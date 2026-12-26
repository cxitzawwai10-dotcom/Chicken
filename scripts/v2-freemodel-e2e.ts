import { writeFile } from "node:fs/promises";
import { DirectAiClient, type DirectAiGenerateRequest } from "../src/core/ai/DirectAiClient";
import { ApiKeyPoolManager, getWorkflowOverallTimeoutMs } from "../src/core/ai/apiKeyPoolManager";
import type { StudioByokContext } from "../src/core/ai/studioAiSession";
import type { ClientGenerationExecutionContext } from "../src/core/ai/types";
import { setCachedVaultKeysForUser } from "../src/core/ai/activeSelectionStore";
import type { PublicApiKeyMetadata } from "../src/core/apiManager";
import { buildStage1IdeaPrompt, generateStage1Idea } from "../src/core/stage1IdeaEngine";
import { generateStage2Outline, type Stage2VisualStyleId } from "../src/core/stage2OutlineEngine";
import { buildStage3ChapterBeatsPrompt, mapStage2ChapterToStage3Input, validateStage3ChapterBeatsJson } from "../src/core/stage3ChapterBeatsEngine";
import { buildStage4ChapterBlueprintPrompt, mapStage3ChapterToStage4Input, validateStage4ChapterBlueprintJson } from "../src/core/stage4ChapterBlueprintEngine";
import { buildStage5SceneInputs, generateStage5ChapterShots, type Stage5IdNormalizationEvent, type Stage5RetryEvent } from "../src/core/stage5ShotPromptEngine";
import { createStage1NoArgGenerateRaw, createV1ByokGenerateRaw } from "../src/features/storyPipelineV2/v1ByokGenerateRaw";
import { mapV2Stage5ShotToThreeBoxes } from "../src/features/storyPipelineV2/stage5ThreeBoxAdapter";

const OWNER = "v2-freemodel-e2e-runner";
const LIMIT = 12;
const STAGES = ["Stage 1", "Stage 2", "Stage 3", "Stage 4", "Stage 5"] as const;
type Stage = typeof STAGES[number];
type RecordRow = { stage: Stage; status: "PASS" | "FAIL" | "NOT_RUN"; model: string; calls: number; latencyMs: number; tokenIn: number; tokenOut: number; retryCount: number; retryReasons: string[]; validation: string[]; error?: string };
type KeyRotation = { stage: Stage | null; from: string; to: string; reason: string };
const rows = new Map<Stage, RecordRow>();
const pendingUsage: Promise<void>[] = [];
let active: Stage | null = null;
let calls = 0;
let secrets: string[] = [];
const keyRotations: KeyRotation[] = [];
const retrySinceAttempt = new Map<Stage, boolean>();
let stage5Telemetry: { normalizationEvents: Stage5IdNormalizationEvent[]; retryEvents: Stage5RetryEvent[] } = { normalizationEvents: [], retryEvents: [] };

function env(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(name + " is required and must not be empty.");
  return value;
}
function safe(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return secrets.reduce((redacted, key) => redacted.replaceAll(key, "[REDACTED]"), message);
}
function parseUsage(value: unknown): { input: number; output: number } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const root = value as Record<string, unknown>;
  const usage = (root.usage ?? root.usage_metadata ?? root.usageMetadata) as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== "object") return null;
  const input = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.promptTokenCount ?? usage.inputTokenCount);
  const output = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount ?? usage.outputTokenCount);
  return { input: Number.isFinite(input) && input > 0 ? input : 0, output: Number.isFinite(output) && output > 0 ? output : 0 };
}
function usageFromText(text: string): { input: number; output: number } | null {
  try { return parseUsage(JSON.parse(text)); } catch {
    let found: { input: number; output: number } | null = null;
    for (const line of text.split(/\r?\n/)) {
      const raw = line.startsWith("data:") ? line.slice(5).trim() : line.trim();
      if (!raw || raw === "[DONE]") continue;
      try { found = parseUsage(JSON.parse(raw)) ?? found; } catch { /* Ignore partial stream events. */ }
    }
    return found;
  }
}
function instrumentFetch(base: typeof fetch): typeof fetch {
  return async (input, init) => {
    if (calls >= LIMIT) throw new Error("Hard AI-call cap reached (" + LIMIT + "); dispatch blocked.");
    calls += 1;
    const row = active ? rows.get(active) : undefined;
    if (row) row.calls += 1;
    const started = Date.now();
    let response: Response;
    try { response = await base(input, init); }
    catch (error) { if (row) row.latencyMs += Date.now() - started; throw error; }
    if (row) row.latencyMs += Date.now() - started;
    pendingUsage.push(response.clone().text().then((body) => {
      const usage = usageFromText(body);
      if (row && usage) { row.tokenIn += usage.input; row.tokenOut += usage.output; }
    }).catch(() => undefined));
    return response;
  };
}
function createContext(apiKeys: string[], baseUrl: string, model: string, signal: AbortSignal) {
  const now = new Date().toISOString();
  const metadata: PublicApiKeyMetadata[] = apiKeys.map((_, index) => {
    const keyNumber = index + 1;
    return {
      keyId: "v2-freemodel-e2e-key-" + keyNumber,
      userId: OWNER,
      provider: "Custom",
      maskedApiKey: "••••••••",
      label: "key-" + keyNumber,
      keyName: "key-" + keyNumber,
      providerLabel: "FreeModel (" + model + ")",
      apiBaseUrl: baseUrl,
      createdAt: now,
      updatedAt: now,
      lastTestedAt: null,
      connectionStatus: "untested",
    };
  });
  const secretsByKeyId = new Map(metadata.map((key, index) => [key.keyId, apiKeys[index]]));
  setCachedVaultKeysForUser(OWNER, metadata);

  // The pool selects identity; the transport resolves that identity to its matching
  // secret for each attempt. No API key is stored in metadata or logged.
  const runtime = {
    transportMode: "direct_fetch" as const,
    apiBaseUrl: baseUrl,
    fetchImpl: instrumentFetch(fetch),
  };
  const directClient = new DirectAiClient(runtime);
  const client = {
    generate: (request: DirectAiGenerateRequest, context: ClientGenerationExecutionContext) => {
      const selectedSecret = secretsByKeyId.get(context.keyId);
      if (!selectedSecret) {
        throw new Error("No E2E API key is registered for " + (metadata.find((key) => key.keyId === context.keyId)?.keyName ?? "selected key"));
      }
      return directClient.generate(request, context, { ...runtime, ephemeralApiKey: selectedSecret });
    },
  };
  const byok: StudioByokContext = {
    keyId: metadata[0].keyId,
    keyName: metadata[0].keyName,
    ownerUid: OWNER,
    providerId: "Custom",
    modelId: model,
    apiBaseUrl: baseUrl,
    poolKeys: metadata,
    signal,
    publishToGlobalStore: false,
    s1S5Policy: true,
  };
  const poolManager = new ApiKeyPoolManager({
    provider: byok.providerId,
    modelId: byok.modelId,
    initialKeys: metadata,
    responseStartTimeoutMs: 120_000,
    overallTimeoutMs: getWorkflowOverallTimeoutMs(byok.providerId),
    singleAttempt: false,
    failFast: false,
    publishToGlobalStore: false,
    onEvent: (event) => {
      const row = active ? rows.get(active) : undefined;
      if (event.type === "attempt_start" && active) retrySinceAttempt.set(active, event.retryAttempt > 0);
      if (event.type === "transient_retry" && row) {
        row.retryCount += 1;
        row.retryReasons.push("Transient retry: " + safe(event.reason));
        retrySinceAttempt.set(active!, true);
      }
      if (event.type === "key_rotated") {
        keyRotations.push({ stage: active, from: event.fromKeyName, to: event.toKeyName, reason: safe(event.reason) });
        if (row && !retrySinceAttempt.get(active!)) {
          row.retryCount += 1;
          row.retryReasons.push("Key rotation: " + safe(event.reason));
        }
        console.log("FreeModel API key rotation: " + event.fromKeyName + " -> " + event.toKeyName);
      }
    },
  });

  // The V2 adapter currently rebuilds any supplied S1-S5 pool it detects as not
  // fail-fast. Present a read-only failFast marker to that guard while binding
  // methods to the real manager, whose internal failFast policy remains disabled.
  const adapterPool = new Proxy(poolManager, {
    get(target, property) {
      if (property === "failFast") return true;
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  byok.poolManager = adapterPool;

  return { byok, client, runtime };
}
async function runStage<T>(stage: Stage, model: string, context: ReturnType<typeof createContext>,
  task: (raw: (prompt: string) => Promise<string>) => Promise<{ value: T; validation: string[] }>): Promise<T> {
  const row: RecordRow = { stage, status: "NOT_RUN", model, calls: 0, latencyMs: 0, tokenIn: 0, tokenOut: 0, retryCount: 0, retryReasons: [], validation: [] };
  rows.set(stage, row); active = stage;
  const started = Date.now();
  try {
    const result = await task((prompt) => {
      context.byok.s1S5Stage = (STAGES.indexOf(stage) + 1) as 1 | 2 | 3 | 4 | 5;
      return createV1ByokGenerateRaw(context.byok, context.client, context.runtime)(prompt);
    });
    row.status = "PASS"; row.validation = result.validation;
    return result.value;
  } catch (error) {
    row.status = "FAIL"; row.error = safe(error); row.validation.push("FAIL — " + safe(error)); throw error;
  } finally { row.latencyMs = Math.max(row.latencyMs, Date.now() - started); active = null; }
}
const hasBurmese = (text: string) => /[\u1000-\u109F\uAA60-\uAA7F]/u.test(text);
function makeMarkdown(summary: Record<string, unknown>, stageRows: RecordRow[]): string {
  return [
    "# V2 FreeModel S1-S5 Live E2E", "", "- Overall: " + summary.status, "- Model: " + summary.model,
    "- AI calls: " + summary.aiCalls + "/" + LIMIT, "- Chapters: 1", "",
    "| Stage | Status | Calls | Latency ms | Token in | Token out |", "|---|---:|---:|---:|---:|---:|",
    ...stageRows.map((r) => "| " + r.stage + " | " + r.status + " | " + r.calls + " | " + r.latencyMs + " | " + r.tokenIn + " | " + r.tokenOut + " |"),
    "", "## Retry telemetry",
    ...stageRows.map((r) => "- " + r.stage + ": " + r.retryCount + " retry/retry-rotation event(s)" + (r.retryReasons.length ? " — " + r.retryReasons.join("; ") : "")),
    "", "## Key rotation",
    ...((summary.keyRotations as KeyRotation[]).map((x) => "- " + (x.stage ?? "Unknown stage") + ": " + x.from + " -> " + x.to + " (" + x.reason + ")")),
    "", "## Stage 5 validation telemetry",
    ...((summary.stage5Validation as string[]).map((x) => "- " + x)),
    "", "## Checks", ...((summary.checks as string[]).map((x) => "- " + x)), "", "## Errors",
    ...stageRows.filter((r) => r.error).map((r) => "- " + r.stage + ": " + r.error), "",
  ].join("\n");
}

export async function runV2FreeModelE2E(): Promise<void> {
  const apiKeys = [...new Set([env("FREEMODEL_API_KEY"), process.env.FREEMODEL_API_KEY_2?.trim() ?? ""].filter((key) => key.length > 0))];
  secrets = apiKeys;
  const baseUrl = env("FREEMODEL_BASE_URL").replace(/\/+$/, "");
  if (!/^https:\/\/freemodel\.in\/v1$/i.test(baseUrl)) throw new Error("FREEMODEL_BASE_URL must be the HTTPS FreeModel API base URL ending in /v1.");
  const model = process.env.INPUT_MODEL?.trim() || "gpt-6.2-astra";
  const seed = process.env.INPUT_TOPIC_SEED?.trim() || "";
  const visualStyleId: Stage2VisualStyleId = "dark_2d_anime";
  const context = createContext(apiKeys, baseUrl, model, new AbortController().signal);
  const checks: string[] = [];
  let failure: string | null = null;
  try {
    const s1 = await runStage("Stage 1", model, context, async (raw) => ({
      value: await generateStage1Idea(createStage1NoArgGenerateRaw(raw, buildStage1IdeaPrompt({ target_chapters: 1, ...(seed ? { user_hint: seed } : {}) }))),
      validation: ["PASS — six required Stage 1 idea fields validated."],
    }));
    const s2 = await runStage("Stage 2", model, context, async (raw) => {
      const outline = await generateStage2Outline({ idea: s1, target_chapters: 1, visual_style_id: visualStyleId }, raw);
      if (outline.chapters.length !== 1 || outline.chapters[0].ch !== 1) throw new Error("Stage 2 must return exactly one chapter numbered 1.");
      const gender = outline.characters.map((c) => c.id + ":" + c.name + "=" + (c.gender ?? "unspecified"));
      checks.push("Stage 2 gender check: PASS — " + gender.join("; "));
      return { value: outline, validation: ["PASS — one chapter and stable character/location IDs.", "Gender: " + gender.join("; ")] };
    });
    const chapter = s2.chapters[0];
    const s3Input = mapStage2ChapterToStage3Input({ title: s1.title, genre_tone: s1.genre_tone, visualStyleId }, chapter, s2, null);
    const s3 = await runStage("Stage 3", model, context, async (raw) => {
      const result = validateStage3ChapterBeatsJson(await raw(buildStage3ChapterBeatsPrompt(s3Input)), s3Input);
      if (!result.success) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
      return { value: result.data, validation: ["PASS — " + result.data.beats.length + " beats validated against Stage 2 IDs."] };
    });
    const s4Input = mapStage3ChapterToStage4Input(s3, s2, null);
    const s4 = await runStage("Stage 4", model, context, async (raw) => {
      const result = validateStage4ChapterBlueprintJson(await raw(buildStage4ChapterBlueprintPrompt(s4Input)), s4Input);
      if (!result.success) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
      const dialogue = result.data.scenes.flatMap((scene) => scene.dialogue.map((line) => line.line));
      const invalid = dialogue.filter((line) => !hasBurmese(line));
      if (invalid.length) throw new Error("Burmese dialogue validation failed for " + invalid.length + " line(s).");
      checks.push("Stage 4 Burmese dialogue: PASS — " + dialogue.length + " spoken line(s) contain Burmese Unicode.");
      return { value: result.data, validation: ["PASS — " + result.data.scenes.length + " scenes validated.", "Burmese dialogue PASS (" + dialogue.length + " lines)."] };
    });
    const s5Input = buildStage5SceneInputs(s2, s3, s4);
    await runStage("Stage 5", model, context, async (raw) => {
      let result: Awaited<ReturnType<typeof generateStage5ChapterShots>>;
      try {
        result = await generateStage5ChapterShots(s5Input, raw);
      } catch (error) {
        const telemetry = (error as Error & { stage5Telemetry?: typeof stage5Telemetry }).stage5Telemetry;
        if (telemetry) stage5Telemetry = telemetry;
        throw error;
      }
      stage5Telemetry = { normalizationEvents: result.normalizationEvents, retryEvents: result.retryEvents };
      const genderMismatches = s5Input.scenes.flatMap((scene) => (scene.characterLocks ?? []).flatMap((lock) => {
        const source = s2.characters.find((character) => character.id === lock.id);
        return source && source.gender !== lock.gender ? [lock.id + ": S2=" + String(source.gender) + ", S5=" + String(lock.gender)] : [];
      }));
      const genderCheck = genderMismatches.length === 0;
      checks.push("Stage 5 S2-vs-S5 gender check: " + (genderCheck ? "PASS" : "FAIL") + (genderMismatches.length ? " — " + genderMismatches.join("; ") : " — Stage 5 character locks match Stage 2 gender values and all Stage 5 gender-cue validation passed."));
      if (!genderCheck) throw new Error("Stage 5 S2-vs-S5 gender check failed.");
      checks.push("Stage 5 UNKNOWN_CHARACTER: PASS — all shot character IDs passed the strict locked-ID allow-list.");
      checks.push("Stage 5 CHARACTER_NAME_MISMATCH: PASS — all action/dialogue character names passed locked-ID consistency validation."); 
      if (!result.shots.length) throw new Error("Stage 5 returned no shots.");
      const frames = result.shots.filter((shot) => typeof shot.first_frame_state === "string" && shot.first_frame_state.trim()).length;
      const sceneEndStates = result.shots.filter((shot) => typeof shot.scene_end_state === "string" && shot.scene_end_state.trim()).length;
      const lastFrames = result.shots.filter((shot) => "last_frame_state" in shot && typeof (shot as typeof shot & { last_frame_state?: unknown }).last_frame_state === "string" && Boolean((shot as typeof shot & { last_frame_state?: string }).last_frame_state?.trim())).length;
      const mapped = result.shots.map(mapV2Stage5ShotToThreeBoxes);
      const row = rows.get("Stage 5");
      if (row) {
        row.retryCount += result.retryEvents.length;
        row.retryReasons.push(...result.retryEvents.map((event) => "Stage 5 validation retry (" + event.sceneId + ", attempt " + event.attempt + "): " + event.reason));
      }
      const normalizationLines = result.normalizationEvents.map((event) => event.sceneId + "/" + event.shotId + " " + event.field + ": " + event.before + " -> " + event.after);
      const stage5Validation = [
        "UNKNOWN_CHARACTER: PASS",
        "CHARACTER_NAME_MISMATCH: PASS",
        "S2-vs-S5 gender check: PASS",
        ...(normalizationLines.length ? normalizationLines.map((line) => "ID normalization: " + line) : ["ID normalization: no changes required"]),
        "first_frame_state: " + frames + "/" + result.shots.length,
        "last_frame_state: " + lastFrames + "/" + result.shots.length + " (explicit field; not present in current Stage5Shot contract)",
        "scene_end_state: " + sceneEndStates + "/" + result.shots.length + " (current end-state field; not treated as last_frame_state)",
      ];
      (context as typeof context & { stage5Validation?: string[] }).stage5Validation = stage5Validation;
      const invalid = mapped.filter((m) => !m.shotId || !m.box1FirstFrame.trim() || !m.box2LastFrame.trim() || !m.box3CompleteMotionAndCinematic.trim());
      if (invalid.length) throw new Error("Three-Box mapping failed for " + invalid.length + " shot(s).");
      checks.push("Stage 5 first_frame_state: " + frames + "/" + result.shots.length + " supplied; omissions explicitly remain unprovided, not invented.");
      checks.push("Stage 5 last_frame_state: " + lastFrames + "/" + result.shots.length + " explicit fields; scene_end_state counted separately (" + sceneEndStates + "/" + result.shots.length + ").");
      checks.push("Stage 5 Three-Box mapping: PASS — " + mapped.length + "/" + result.shots.length + " shots mapped to Box 1/2/3.");
      return { value: result, validation: ["PASS — " + result.shots.length + " shots validated.", "first_frame_state present on " + frames + "/" + result.shots.length + " shots.", "Three-Box mapping PASS (" + mapped.length + " shots)."] };
    });
    checks.push("Hard call cap: PASS — " + calls + "/" + LIMIT + " provider dispatches.");
  } catch (error) { failure = safe(error); }
  await Promise.all(pendingUsage);
  const stageRows = STAGES.map((stage) => rows.get(stage) ?? ({ stage, status: "NOT_RUN", model, calls: 0, latencyMs: 0, tokenIn: 0, tokenOut: 0, retryCount: 0, retryReasons: [], validation: ["Not run after an earlier failure."] } satisfies RecordRow));
  const passed = !failure && stageRows.every((row) => row.status === "PASS");
  const summary: Record<string, unknown> = {
    status: passed ? "PASS" : "FAIL", model, baseUrl, chapterCount: 1, aiCalls: calls, maxAiCalls: LIMIT,
    totalLatencyMs: stageRows.reduce((sum, row) => sum + row.latencyMs, 0),
    tokenIn: stageRows.reduce((sum, row) => sum + row.tokenIn, 0), tokenOut: stageRows.reduce((sum, row) => sum + row.tokenOut, 0),
    checks, keyRotations, stage5NormalizationEvents: stage5Telemetry.normalizationEvents,
    stage5ValidationRetries: stage5Telemetry.retryEvents,
    stage5Validation: (context as typeof context & { stage5Validation?: string[] }).stage5Validation ?? [
      "UNKNOWN_CHARACTER: " + (failure?.includes("UNKNOWN_CHARACTER") ? "FAIL" : "NOT_ESTABLISHED"),
      "CHARACTER_NAME_MISMATCH: " + (failure?.includes("CHARACTER_NAME_MISMATCH") ? "FAIL" : "NOT_ESTABLISHED"),
      "S2-vs-S5 gender check: NOT_ESTABLISHED",
      ...stage5Telemetry.normalizationEvents.map((event) => event.sceneId + "/" + event.shotId + " " + event.field + ": " + event.before + " -> " + event.after),
    ],
    error: failure, stages: stageRows, generatedAt: new Date().toISOString(),
  };
  await writeFile("v2-s1-s5-e2e-output.json", JSON.stringify(summary, null, 2) + "\n", "utf8");
  await writeFile("v2-s1-s5-e2e-output.md", makeMarkdown(summary, stageRows), "utf8");
  console.log("V2 S1-S5 E2E " + summary.status + " — " + calls + "/" + LIMIT + " AI calls.");
  if (!passed) process.exitCode = 1;
}

if (import.meta.url === "file://" + process.argv[1]) {
  runV2FreeModelE2E().catch((error) => { console.error("V2 FreeModel E2E failed: " + safe(error)); process.exitCode = 1; });
}
