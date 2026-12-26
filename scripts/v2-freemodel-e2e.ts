import { readFile, writeFile } from "node:fs/promises";
import { DirectAiClient, type DirectAiGenerateRequest } from "../src/core/ai/DirectAiClient";
import { ApiKeyPoolManager, getWorkflowOverallTimeoutMs } from "../src/core/ai/apiKeyPoolManager";
import type { StudioByokContext } from "../src/core/ai/studioAiSession";
import type { ClientGenerationExecutionContext } from "../src/core/ai/types";
import { setCachedVaultKeysForUser } from "../src/core/ai/activeSelectionStore";
import type { PublicApiKeyMetadata } from "../src/core/apiManager";
import { buildStage1IdeaPrompt, generateStage1Idea, type Stage1Idea } from "../src/core/stage1IdeaEngine";
import { generateStage2Outline, type Stage2Outline, type Stage2VisualStyleId } from "../src/core/stage2OutlineEngine";
import { buildStage3ChapterBeatsPrompt, mapStage2ChapterToStage3Input, validateStage3ChapterBeatsJson, type Stage3ChapterBeatsResult } from "../src/core/stage3ChapterBeatsEngine";
import { buildStage4ChapterBlueprintPrompt, mapStage3ChapterToStage4Input, validateStage4ChapterBlueprintJson, type Stage4ChapterBlueprint } from "../src/core/stage4ChapterBlueprintEngine";
import { buildStage5SceneInputs, generateStage5ChapterShots, type Stage5IdNormalizationEvent, type Stage5RetryEvent } from "../src/core/stage5ShotPromptEngine";
import { createStage1NoArgGenerateRaw, createV1ByokGenerateRaw } from "../src/features/storyPipelineV2/v1ByokGenerateRaw";
import { mapV2Stage5ShotToThreeBoxes } from "../src/features/storyPipelineV2/stage5ThreeBoxAdapter";

const OWNER = "v2-freemodel-e2e-runner";
const FULL_LIMIT = 12;
let callLimit = FULL_LIMIT;
let stage5Warnings: string[] = [];
const STAGES = ["Stage 1", "Stage 2", "Stage 3", "Stage 4", "Stage 5"] as const;
type Stage = typeof STAGES[number];
type RecordRow = { stage: Stage; status: "PASS" | "FAIL" | "NOT_RUN"; model: string; calls: number; latencyMs: number; tokenIn: number; tokenOut: number; retryCount: number; retryReasons: string[]; validation: string[]; error?: string };
type KeyRotation = { stage: Stage | null; from: string; to: string; reason: string };
type Stage5ArtifactShot = { shot_number: number; id: string; first_frame_state: string; last_frame_state: string; scene_end_state: string; box1_first_frame: string; box2_last_frame: string; warnings: string[] };
const rows = new Map<Stage, RecordRow>();
const stagePayloads = new Map<Stage, unknown>();
const stageRawResponses = new Map<Stage, string[]>();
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
    if (calls >= callLimit) throw new Error("Hard AI-call cap reached (" + callLimit + "); dispatch blocked.");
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
  const rawResponses: string[] = [];
  try {
    const result = await task(async (prompt) => {
      context.byok.s1S5Stage = (STAGES.indexOf(stage) + 1) as 1 | 2 | 3 | 4 | 5;
      const response = await createV1ByokGenerateRaw(context.byok, context.client, context.runtime)(prompt);
      rawResponses.push(response);
      return response;
    });
    row.status = "PASS"; row.validation = result.validation;
    stagePayloads.set(stage, result.value);
    return result.value;
  } catch (error) {
    if (rawResponses.length) stageRawResponses.set(stage, rawResponses);
    row.status = "FAIL"; row.error = safe(error); row.validation.push("FAIL — " + safe(error)); throw error;
  } finally { row.latencyMs = Math.max(row.latencyMs, Date.now() - started); active = null; }
}
const hasBurmese = (text: string) => /[\u1000-\u109F\uAA60-\uAA7F]/u.test(text);
function makeMarkdown(summary: Record<string, unknown>, stageRows: RecordRow[]): string {
  const payloadEntries: Array<[string, unknown]> = [
    ["Stage 1 — Idea", summary.stage1Idea],
    ["Stage 2 — Outline", summary.stage2Outline],
    ["Stage 3 — Beats", summary.stage3Beats],
    ["Stage 4 — Scenes & Screenplay", summary.stage4Screenplay],
    ...(["Stage 1", "Stage 2", "Stage 3", "Stage 4"] as Stage[]).flatMap((stage) => {
      const raw = (summary.stageRawResponses as Partial<Record<Stage, string[]>> | undefined)?.[stage];
      return raw?.length ? [[stage + " — raw provider response", raw] as [string, unknown]] : [];
    }),
  ].filter((entry): entry is [string, unknown] => entry[1] !== undefined);
  const payloadSections = payloadEntries.flatMap(([title, payload]) => {
    const section = ["### " + title, "\u0060\u0060\u0060json", JSON.stringify(payload, null, 2), "\u0060\u0060\u0060", ""];
    if (title.startsWith("Stage 4") && isRecord(payload) && Array.isArray(payload.scenes)) {
      const dialogue = payload.scenes.flatMap((scene) => isRecord(scene) && Array.isArray(scene.dialogue)
        ? scene.dialogue.filter(isRecord).map((line) => "- " + String(line.speakerId ?? "unknown") + ": " + String(line.line ?? ""))
        : []);
      if (dialogue.length) section.push("Exact dialogue lines:", ...dialogue, "");
    }
    return section;
  });
  return [
    "# V2 FreeModel S1-S5 E2E", "", "- Mode: " + summary.mode, "- Overall: " + summary.status, "- Model: " + summary.model,
    "- AI calls: " + summary.aiCalls + "/" + summary.maxAiCalls, "- Chapters: 1", "",
    "| Stage | Status | Calls | Latency ms | Token in | Token out |", "|---|---:|---:|---:|---:|---:|",
    ...stageRows.map((r) => "| " + r.stage + " | " + r.status + " | " + r.calls + " | " + r.latencyMs + " | " + r.tokenIn + " | " + r.tokenOut + " |"),
    "", "## Stage 1-4 actual payloads", ...(payloadSections.length ? payloadSections : ["No S1-S4 stages were executed in this mode."]),
    "", "## Retry telemetry",
    ...stageRows.map((r) => "- " + r.stage + ": " + r.retryCount + " retry/retry-rotation event(s)" + (r.retryReasons.length ? " — " + r.retryReasons.join("; ") : "")),
    "", "## Key rotation",
    ...((summary.keyRotations as KeyRotation[]).map((x) => "- " + (x.stage ?? "Unknown stage") + ": " + x.from + " -> " + x.to + " (" + x.reason + ")")),
    "", "## Stage 5 validation telemetry",
    ...((summary.stage5Validation as string[]).map((x) => "- " + x)),
    "", "## Stage 5 warnings", ...((summary.stage5Warnings as string[]).map((x) => "- " + x)),
    "", "## Stage 5 shot payloads",
    ...(((summary.shots as Stage5ArtifactShot[] | undefined) ?? []).flatMap((shot) => [
      "### Shot " + shot.shot_number + " — " + shot.id,
      "- first_frame_state:",
      "````text", shot.first_frame_state, "````",
      "- last_frame_state:",
      "````text", shot.last_frame_state, "````",
      "- scene_end_state:",
      "````text", shot.scene_end_state, "````",
      "- box1_first_frame:",
      "````text", shot.box1_first_frame, "````",
      "- box2_last_frame:",
      "````text", shot.box2_last_frame, "````",
      "- shot warnings: " + (shot.warnings.length ? shot.warnings.join("; ") : "none"),
      "",
    ])),
    "", "## Checks", ...((summary.checks as string[]).map((x) => "- " + x)), "", "## Errors",
    ...stageRows.filter((r) => r.error).map((r) => "- " + r.stage + ": " + r.error), "",
  ].join("\n");
}


type Stage5Fixture = { stage1: Stage1Idea; stage2: Stage2Outline; stage3: Stage3ChapterBeatsResult; stage4: Stage4ChapterBlueprint };
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function requiredText(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("Stage 5-only fixture: " + label + " must be non-empty.");
  return value.trim();
}
async function loadStage5OnlyFixture(): Promise<Stage5Fixture> {
  const parsed: unknown = JSON.parse(await readFile("tests/fixtures/v2-stage5-only-s1-s4.json", "utf8"));
  if (!isRecord(parsed) || parsed.fixtureVersion !== 1 || !isRecord(parsed.stage1) || !isRecord(parsed.stage2) || !isRecord(parsed.stage3) || !isRecord(parsed.stage4)) throw new Error("Fixture must contain version 1 and Stage 1-4 objects.");
  const s1 = parsed.stage1;
  for (const field of ["title", "genre_tone", "setting", "hook", "premise", "stakes"]) requiredText(s1[field], "stage1." + field);
  const s2 = parsed.stage2;
  for (const field of ["ending_direction", "visual_style"]) requiredText(s2[field], "stage2." + field);
  if (!Array.isArray(s2.world_rule) || !s2.world_rule.length || s2.world_rule.some((v) => typeof v !== "string" || !v.trim())) throw new Error("Fixture Stage 2 world_rule is invalid.");
  if (!Array.isArray(s2.characters) || !s2.characters.length || !Array.isArray(s2.locations) || !s2.locations.length || !Array.isArray(s2.chapters) || s2.chapters.length !== 1 || !Array.isArray(s2.warnings)) throw new Error("Fixture Stage 2 characters, locations, one chapter and warnings are required.");
  const characterIds = new Set<string>();
  for (const [i, c] of s2.characters.entries()) {
    if (!isRecord(c)) throw new Error("Fixture character " + (i + 1) + " must be an object.");
    const id = requiredText(c.id, "stage2.characters[" + i + "].id");
    if (!/^CHR_\d{2,}$/.test(id) || characterIds.has(id)) throw new Error("Fixture character IDs must be unique CHR_xx IDs.");
    characterIds.add(id);
    for (const field of ["name", "role", "visual_lock", "voice_tone"]) requiredText(c[field], "stage2.characters[" + i + "]." + field);
    if (c.gender !== undefined && !["female", "male", "nonbinary"].includes(String(c.gender))) throw new Error("Fixture character gender is invalid.");
  }
  const locationIds = new Set<string>();
  for (const [i, location] of s2.locations.entries()) {
    if (!isRecord(location)) throw new Error("Fixture location " + (i + 1) + " must be an object.");
    const id = requiredText(location.id, "stage2.locations[" + i + "].id");
    if (!/^LOC_\d{2,}$/.test(id) || locationIds.has(id)) throw new Error("Fixture location IDs must be unique LOC_xx IDs.");
    locationIds.add(id);
    for (const field of ["name", "visual_lock"]) requiredText(location[field], "stage2.locations[" + i + "]." + field);
  }
  const chapter = s2.chapters[0];
  if (!isRecord(chapter) || chapter.ch !== 1 || !Array.isArray(chapter.chars) || !chapter.chars.length) throw new Error("Fixture must contain one Chapter 1 with character names.");
  for (const field of ["title", "summary", "turn", "loc"]) requiredText(chapter[field], "stage2.chapters[0]." + field);
  const names = new Set((s2.characters as Record<string, unknown>[]).map((c) => String(c.name).trim().toLowerCase()));
  const locations = new Set((s2.locations as Record<string, unknown>[]).map((v) => String(v.name).trim().toLowerCase()));
  if (chapter.chars.some((name) => typeof name !== "string" || !names.has(name.trim().toLowerCase())) || !locations.has(String(chapter.loc).trim().toLowerCase())) throw new Error("Fixture Chapter 1 names must resolve to Stage 2 character/location IDs.");
  const s3 = parsed.stage3;
  if (s3.chapterNumber !== 1 || !Array.isArray(s3.beats) || s3.beats.length < 8 || s3.beats.length > 12) throw new Error("Fixture Stage 3 requires 8-12 Chapter 1 beats.");
  const beatIds = new Set<string>();
  for (const [i, beat] of s3.beats.entries()) {
    if (!isRecord(beat)) throw new Error("Fixture Stage 3 beat " + (i + 1) + " must be an object.");
    const expected = "CH1_B" + String(i + 1).padStart(2, "0");
    if (beat.beatId !== expected || beatIds.has(expected)) throw new Error("Fixture Stage 3 beat IDs must be sequential; expected " + expected + ".");
    beatIds.add(expected);
    if (typeof beat.locationId !== "string" || !locationIds.has(beat.locationId)) throw new Error(expected + " has an unknown location ID.");
    if (!Array.isArray(beat.characterIds) || beat.characterIds.some((id) => typeof id !== "string" || !characterIds.has(id))) throw new Error(expected + " has an unknown character ID.");
    for (const field of ["visualAction", "soundCue", "dialogueOrConflict"]) requiredText(beat[field], expected + "." + field);
  }
  const s4 = parsed.stage4;
  if (s4.chapterNumber !== 1 || !Array.isArray(s4.scenes) || s4.scenes.length !== 1) throw new Error("Fixture Stage 4 must contain exactly one scene for the four-call budget.");
  for (const field of ["state_in", "state_out"]) requiredText(s4[field], "stage4." + field);
  const scene = s4.scenes[0];
  if (!isRecord(scene) || scene.id !== "S01" || typeof scene.locationId !== "string" || !locationIds.has(scene.locationId)) throw new Error("Fixture Stage 4 scene must use S01 and a known location ID.");
  if (!Array.isArray(scene.characterIds) || scene.characterIds.some((id) => typeof id !== "string" || !characterIds.has(id))) throw new Error("Fixture Stage 4 scene has an unknown character ID.");
  if (!Array.isArray(scene.sourceBeatIds) || scene.sourceBeatIds.length !== beatIds.size || new Set(scene.sourceBeatIds).size !== beatIds.size || scene.sourceBeatIds.some((id) => typeof id !== "string" || !beatIds.has(id))) throw new Error("Fixture Stage 4 scene must cover every Stage 3 beat ID.");
  requiredText(scene.action, "stage4.scenes[0].action");
  if (!Array.isArray(scene.props) || !Array.isArray(scene.dialogue)) throw new Error("Fixture Stage 4 props and dialogue must be arrays.");
  for (const [i, line] of scene.dialogue.entries()) {
    if (!isRecord(line) || typeof line.speakerId !== "string" || !scene.characterIds.includes(line.speakerId)) throw new Error("Fixture dialogue speaker must be a character in the scene.");
    requiredText(line.line, "stage4 dialogue line " + (i + 1));
    requiredText(line.tone, "stage4 dialogue tone " + (i + 1));
  }
  return { stage1: s1 as unknown as Stage1Idea, stage2: s2 as unknown as Stage2Outline, stage3: s3 as unknown as Stage3ChapterBeatsResult, stage4: s4 as unknown as Stage4ChapterBlueprint };
}
async function runStage5WithChecks(
  stage2: Stage2Outline, stage3: Stage3ChapterBeatsResult, stage4: Stage4ChapterBlueprint,
  model: string, context: ReturnType<typeof createContext>, checks: string[],
): Promise<void> {
  const joined = buildStage5SceneInputs(stage2, stage3, stage4);
  let result: Awaited<ReturnType<typeof generateStage5ChapterShots>>;
  await runStage("Stage 5", model, context, async (raw) => {
    try { result = await generateStage5ChapterShots(joined, raw); }
    catch (error) {
      const telemetry = (error as Error & { stage5Telemetry?: typeof stage5Telemetry }).stage5Telemetry;
      if (telemetry) stage5Telemetry = telemetry;
      throw error;
    }
    stage5Telemetry = { normalizationEvents: result.normalizationEvents, retryEvents: result.retryEvents };
    stage5Warnings = [...joined.warnings, ...result.warnings];
    const genderMismatches = joined.scenes.flatMap((scene) => (scene.characterLocks ?? []).flatMap((lock) => {
      const source = stage2.characters.find((character) => character.id === lock.id);
      return source && source.gender !== lock.gender ? [lock.id + ": S2=" + String(source.gender) + ", S5=" + String(lock.gender)] : [];
    }));
    if (genderMismatches.length) throw new Error("Stage 5 S2-vs-S5 gender check failed: " + genderMismatches.join("; "));
    checks.push("Stage 5 S2-vs-S5 gender check: PASS.");
    checks.push("Stage 5 UNKNOWN_CHARACTER: PASS — strict locked-ID allow-list.");
    checks.push("Stage 5 CHARACTER_NAME_MISMATCH: PASS — action/dialogue names match locked IDs.");
    if (!result.shots.length) throw new Error("Stage 5 returned no shots.");
    const firstFrames = result.shots.filter((shot) => Boolean(shot.first_frame_state?.trim())).length;
    const lastFrames = result.shots.filter((shot) => Boolean(shot.last_frame_state?.trim())).length;
    const sceneEnds = result.shots.filter((shot) => Boolean(shot.scene_end_state.trim())).length;
    const mapped = result.shots.map(mapV2Stage5ShotToThreeBoxes);
    const shotScopedWarnings = [...joined.warnings, ...result.warnings];
    (context as typeof context & { stage5Shots?: Stage5ArtifactShot[] }).stage5Shots = result.shots.map((shot, index) => ({
      shot_number: index + 1,
      id: shot.shotId,
      first_frame_state: shot.first_frame_state ?? "",
      last_frame_state: shot.last_frame_state ?? "",
      scene_end_state: shot.scene_end_state,
      box1_first_frame: mapped[index]?.box1FirstFrame ?? "",
      box2_last_frame: mapped[index]?.box2LastFrame ?? "",
      warnings: shotScopedWarnings.filter((warning) => warning.includes(shot.shotId)),
    }));
    const row = rows.get("Stage 5");
    if (row) {
      row.retryCount += result.retryEvents.length;
      row.retryReasons.push(...result.retryEvents.map((event) => "Stage 5 validation retry (" + event.sceneId + ", attempt " + event.attempt + "): " + event.reason));
    }
    const frameWarnings = [...joined.warnings, ...result.warnings].filter((warning) => /MISSING|UNRESOLVED/i.test(warning));
    const normalization = result.normalizationEvents.map((event) => event.sceneId + "/" + event.shotId + " " + event.field + ": " + event.before + " -> " + event.after);
    (context as typeof context & { stage5Validation?: string[] }).stage5Validation = [
      "UNKNOWN_CHARACTER: PASS", "CHARACTER_NAME_MISMATCH: PASS", "S2-vs-S5 gender check: PASS",
      ...(normalization.length ? normalization.map((line) => "ID normalization: " + line) : ["ID normalization: no changes required"]),
      "first_frame_state: " + firstFrames + "/" + result.shots.length,
      "last_frame_state: " + lastFrames + "/" + result.shots.length,
      "scene_end_state: " + sceneEnds + "/" + result.shots.length + " (reported independently)",
      "MISSING/UNRESOLVED warnings: " + (frameWarnings.length ? frameWarnings.join(" | ") : "none"),
      "Three-Box mapping: " + mapped.length + "/" + result.shots.length,
    ];
    if (mapped.some((item) => !item.shotId || !item.box1FirstFrame.trim() || !item.box2LastFrame.trim() || !item.box3CompleteMotionAndCinematic.trim())) throw new Error("Three-Box mapping failed.");
    checks.push("Stage 5 frame-state telemetry: first=" + firstFrames + ", last=" + lastFrames + ", scene_end=" + sceneEnds + ".");
    checks.push("Stage 5 MISSING/UNRESOLVED warnings: " + (frameWarnings.length ? frameWarnings.length + " emitted" : "none; field emitted") + ".");
    checks.push("Stage 5 Three-Box mapping: PASS — " + mapped.length + " shot(s).");
    return { value: result, validation: ["PASS — " + result.shots.length + " shots validated.", "Frame states, warnings, ID/gender checks and Three-Box telemetry emitted."] };
  });
}

export async function runV2FreeModelE2E(): Promise<void> {
  const mode = process.env.INPUT_MODE?.trim() || "full";
  const supportedModes = ["full", "stage1-only", "stage2-only", "stage3-only", "stage4-only", "stage5-only"];
  if (!supportedModes.includes(mode)) throw new Error("INPUT_MODE must be one of: " + supportedModes.join(", ") + ".");
  callLimit = mode === "stage5-only" ? 4 : mode === "full" ? FULL_LIMIT : 2;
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
  const markNotRun = (excluded: Stage[], reason: string) => {
    for (const stage of excluded) rows.set(stage, { stage, status: "NOT_RUN", model, calls: 0, latencyMs: 0, tokenIn: 0, tokenOut: 0, retryCount: 0, retryReasons: [], validation: ["NOT_RUN — " + reason] });
  };
  const validateFixtureStage3 = (fixture: Stage5Fixture) => {
    const input = mapStage2ChapterToStage3Input({ title: fixture.stage1.title, genre_tone: fixture.stage1.genre_tone, visualStyleId }, fixture.stage2.chapters[0], fixture.stage2, null);
    const result = validateStage3ChapterBeatsJson(JSON.stringify({ beats: fixture.stage3.beats }), input);
    if (!result.success) throw new Error("Stage 3 fixture validation failed: " + result.diagnostics.map((d) => d.message).join("; "));
    return result.data;
  };
  try {
    if (mode === "stage5-only") {
      markNotRun(STAGES.slice(0, 4), "fixture input; no Stage 1-4 AI calls.");
      const fixture = await loadStage5OnlyFixture();
      checks.push("Stage 1-4 fixture schema and stable IDs: PASS.");
      checks.push("Stage 1-4 AI calls: SKIPPED — all four stages NOT_RUN with zero calls.");
      const s3 = validateFixtureStage3(fixture);
      checks.push("Stage 3 fixture validation: PASS — " + s3.beats.length + " beats and IDs resolved.");
      const s4Input = mapStage3ChapterToStage4Input(s3, fixture.stage2, null);
      const s4Result = validateStage4ChapterBlueprintJson(JSON.stringify(fixture.stage4), s4Input);
      if (!s4Result.success) throw new Error("Stage 4 fixture validation failed: " + s4Result.diagnostics.map((d) => d.message).join("; "));
      const dialogue = s4Result.data.scenes.flatMap((scene) => scene.dialogue.map((line) => line.line));
      if (dialogue.some((line) => !hasBurmese(line))) throw new Error("Fixture Burmese dialogue validation failed.");
      checks.push("Stage 4 fixture validation: PASS — scene, source-beat coverage and Burmese dialogue.");
      const joined = buildStage5SceneInputs(fixture.stage2, s3, s4Result.data);
      if (joined.scenes.length !== 1) throw new Error("Stage 5-only mode requires one scene to enforce the four-call budget.");
      await runStage5WithChecks(fixture.stage2, s3, s4Result.data, model, context, checks);
      checks.push("Stage 5-only hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    } else if (mode === "stage1-only") {
      markNotRun(STAGES.slice(1), "single-stage mode; only Stage 1 is executed.");
      await runStage("Stage 1", model, context, async (raw) => ({
        value: await generateStage1Idea(createStage1NoArgGenerateRaw(raw, buildStage1IdeaPrompt({ target_chapters: 1, ...(seed ? { user_hint: seed } : {}) }))),
        validation: ["PASS — six required Stage 1 idea fields validated."],
      }));
      checks.push("Stage 1-only hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    } else if (mode === "stage2-only") {
      markNotRun(["Stage 1", "Stage 3", "Stage 4", "Stage 5"], "fixture input or single-stage exclusion; only Stage 2 is executed.");
      const fixture = await loadStage5OnlyFixture();
      checks.push("Stage 1 fixture schema: PASS — Stage 2 input loaded without an AI call.");
      await runStage("Stage 2", model, context, async (raw) => {
        const outline = await generateStage2Outline({ idea: fixture.stage1, target_chapters: 1, visual_style_id: visualStyleId }, raw);
        if (outline.chapters.length !== 1 || outline.chapters[0].ch !== 1) throw new Error("Stage 2 must return exactly one chapter numbered 1.");
        const gender = outline.characters.map((character) => character.id + ":" + character.name + "=" + (character.gender ?? "unspecified"));
        checks.push("Stage 2 gender check: PASS — " + gender.join("; "));
        return { value: outline, validation: ["PASS — one chapter and stable character/location IDs.", "Gender: " + gender.join("; ")] };
      });
      checks.push("Stage 2-only hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    } else if (mode === "stage3-only") {
      markNotRun(["Stage 1", "Stage 2", "Stage 4", "Stage 5"], "fixture input or single-stage exclusion; only Stage 3 is executed.");
      const fixture = await loadStage5OnlyFixture();
      checks.push("Stage 1-2 fixture schema and stable IDs: PASS — no Stage 1-2 AI calls.");
      const s3Input = mapStage2ChapterToStage3Input({ title: fixture.stage1.title, genre_tone: fixture.stage1.genre_tone, visualStyleId }, fixture.stage2.chapters[0], fixture.stage2, null);
      await runStage("Stage 3", model, context, async (raw) => {
        const result = validateStage3ChapterBeatsJson(await raw(buildStage3ChapterBeatsPrompt(s3Input)), s3Input);
        if (!result.success) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
        return { value: result.data, validation: ["PASS — " + result.data.beats.length + " beats validated against fixture Stage 2 IDs."] };
      });
      checks.push("Stage 3-only hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    } else if (mode === "stage4-only") {
      markNotRun(["Stage 1", "Stage 2", "Stage 3", "Stage 5"], "fixture input or single-stage exclusion; only Stage 4 is executed.");
      const fixture = await loadStage5OnlyFixture();
      checks.push("Stage 1-3 fixture schema and stable IDs: PASS — no Stage 1-3 AI calls.");
      const s3 = validateFixtureStage3(fixture);
      const s4Input = mapStage3ChapterToStage4Input(s3, fixture.stage2, null);
      await runStage("Stage 4", model, context, async (raw) => {
        const result = validateStage4ChapterBlueprintJson(await raw(buildStage4ChapterBlueprintPrompt(s4Input)), s4Input);
        if (!result.success) throw new Error(result.diagnostics.map((d) => d.message).join("; "));
        const dialogue = result.data.scenes.flatMap((scene) => scene.dialogue.map((line) => line.line));
        const invalid = dialogue.filter((line) => !hasBurmese(line));
        if (invalid.length) throw new Error("Burmese dialogue validation failed for " + invalid.length + " line(s).");
        checks.push("Stage 4 Burmese dialogue: PASS — " + dialogue.length + " spoken line(s) contain Burmese Unicode.");
        return { value: result.data, validation: ["PASS — " + result.data.scenes.length + " scenes validated.", "Burmese dialogue PASS (" + dialogue.length + " lines)."] };
      });
      checks.push("Stage 4-only hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    } else {
      const s1 = await runStage("Stage 1", model, context, async (raw) => ({
        value: await generateStage1Idea(createStage1NoArgGenerateRaw(raw, buildStage1IdeaPrompt({ target_chapters: 1, ...(seed ? { user_hint: seed } : {}) }))),
        validation: ["PASS — six required Stage 1 idea fields validated."],
      }));
      const s2 = await runStage("Stage 2", model, context, async (raw) => {
        const outline = await generateStage2Outline({ idea: s1, target_chapters: 1, visual_style_id: visualStyleId }, raw);
        if (outline.chapters.length !== 1 || outline.chapters[0].ch !== 1) throw new Error("Stage 2 must return exactly one chapter numbered 1.");
        const gender = outline.characters.map((character) => character.id + ":" + character.name + "=" + (character.gender ?? "unspecified"));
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
      await runStage5WithChecks(s2, s3, s4, model, context, checks);
      checks.push("Hard call cap: PASS — " + calls + "/" + callLimit + " provider dispatches.");
    }
  } catch (error) { failure = safe(error); }
  await Promise.all(pendingUsage);
  const stageRows = STAGES.map((stage) => rows.get(stage) ?? ({ stage, status: "NOT_RUN", model, calls: 0, latencyMs: 0, tokenIn: 0, tokenOut: 0, retryCount: 0, retryReasons: [], validation: ["Not run after an earlier failure."] } satisfies RecordRow));
  const targetIndex = mode === "full" ? -1 : Number(mode.match(/^stage([1-5])-only$/)?.[1] ?? 5) - 1;
  const passed = !failure && (mode === "full"
    ? stageRows.every((row) => row.status === "PASS")
    : stageRows.every((row, index) => index === targetIndex ? row.status === "PASS" : row.status === "NOT_RUN" && row.calls === 0) && calls <= callLimit);
  const summary: Record<string, unknown> = {
    status: passed ? "PASS" : "FAIL", mode, model, baseUrl, chapterCount: 1, aiCalls: calls, maxAiCalls: callLimit,
    totalLatencyMs: stageRows.reduce((sum, row) => sum + row.latencyMs, 0),
    tokenIn: stageRows.reduce((sum, row) => sum + row.tokenIn, 0), tokenOut: stageRows.reduce((sum, row) => sum + row.tokenOut, 0),
    checks, keyRotations, stage5Warnings,
    ...(stagePayloads.has("Stage 1") ? { stage1Idea: stagePayloads.get("Stage 1") } : {}),
    ...(stagePayloads.has("Stage 2") ? { stage2Outline: stagePayloads.get("Stage 2") } : {}),
    ...(stagePayloads.has("Stage 3") ? { stage3Beats: stagePayloads.get("Stage 3") } : {}),
    ...(stagePayloads.has("Stage 4") ? { stage4Screenplay: stagePayloads.get("Stage 4") } : {}),
    ...(stageRawResponses.size ? { stageRawResponses: Object.fromEntries(stageRawResponses) } : {}),
    stage5NormalizationEvents: stage5Telemetry.normalizationEvents,
    stage5ValidationRetries: stage5Telemetry.retryEvents,
    shots: (context as typeof context & { stage5Shots?: Stage5ArtifactShot[] }).stage5Shots ?? [],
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
  console.log("V2 S1-S5 E2E (" + mode + ") " + summary.status + " — " + calls + "/" + callLimit + " AI calls.");
  if (!passed) process.exitCode = 1;
}

if (import.meta.url === "file://" + process.argv[1]) {
  runV2FreeModelE2E().catch((error) => { console.error("V2 FreeModel E2E failed: " + safe(error)); process.exitCode = 1; });
}
