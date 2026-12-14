import { appendFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import process from 'node:process';
import { createEmptyProject } from '../src/core/studioEngine';
import {
  applyGeneratedStoryBlueprint,
  approveStoryBlueprintTransaction,
  validateBlueprintReadyForApproval,
  validateBlueprintReferenceIntegrity,
} from '../src/core/blueprintEngine';
import {
  generateStoryConceptDirect,
  generateMacroOutlineDirect,
  generateFullStoryBlueprintDirect,
  convertChapterToScenesDirect,
  generateShotsForSceneDirect,
  createStudioPoolManager,
} from '../src/core/ai/studioAiClient';
import { DirectAiClient, cleanJsonModelResponseText, parseStructuredJsonText } from '../src/core/ai/DirectAiClient';
import { resolveApprovedCanonContext } from '../src/core/canonContext';
import { formatShotThreeBoxes } from '../src/core/shotPromptFormatter';
import { extractThreePromptBoxes } from '../src/core/twoStageProcess';
import { validateShotForAutomation } from '../src/core/autoPipeline';
import type { StudioByokContext } from '../src/core/ai/studioAiSession';
import type { PublicApiKeyMetadata } from '../src/core/apiManager';
import { setCachedVaultKeysForUser } from '../src/core/ai/activeSelectionStore';

const RUNNER_OWNER_UID = 'freemodel-e2e-runner';
let seededCustomKey: PublicApiKeyMetadata | null = null;
let activeFreeModelSecret = ''; 

export function redactFreeModelSecret(value: string): string {
  return activeFreeModelSecret ? value.replaceAll(activeFreeModelSecret, '[REDACTED]') : value;
}

function redactOutputSecrets<T>(value: T): T {
  if (typeof value === 'string') return redactFreeModelSecret(value) as T;
  if (Array.isArray(value)) return value.map((item) => redactOutputSecrets(item)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactOutputSecrets(item)])) as T;
  }
  return value;
}

export function seedFreeModelCustomProvider(apiKeyInput: string, baseUrlInput: string | undefined, modelIdInput: string): PublicApiKeyMetadata {
  const apiKey = apiKeyInput.trim();
  if (!apiKey) throw new Error('FREEMODEL_API_KEY repository secret is required and must not be empty.');
  activeFreeModelSecret = apiKey;
  const baseUrl = (baseUrlInput?.trim() || 'https://freemodel.in/v1').replace(/\/+$/, '');
  if (!/^https:\/\/freemodel\.in\/v1$/i.test(baseUrl)) {
    throw new Error('FREEMODEL_BASE_URL must be the HTTPS FreeModel API base URL ending in /v1.');
  }
  const modelId = modelIdInput.trim() || 'gpt-6.2-astra';
  const timestamp = new Date().toISOString();
  const metadata: PublicApiKeyMetadata = {
    keyId: 'freemodel-e2e-ephemeral', userId: RUNNER_OWNER_UID, provider: 'Custom',
    maskedApiKey: '••••••••', label: 'FreeModel E2E', keyName: 'FreeModel E2E',
    providerLabel: `FreeModel (${modelId})`, apiBaseUrl: baseUrl, createdAt: timestamp, updatedAt: timestamp,
    lastTestedAt: null, connectionStatus: 'untested',
  };
  // Raw credentials remain ephemeral and are never stored in API Manager metadata.
  setCachedVaultKeysForUser(RUNNER_OWNER_UID, [metadata]);
  seededCustomKey = metadata;
  return metadata;
}

type Usage = { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null };
type StageRecord = {
  name: string;
  status: 'running' | 'success' | 'failed';
  latencyMs: number;
  httpStatus: number | null;
  tokenUsage: Usage;
  requests: number;
  validation: string;
  error?: string;
};
type RequestCapture = { status: number; usagePromise: Promise<Usage> };
const ZERO_USAGE: Usage = { inputTokens: null, outputTokens: null, totalTokens: null };
const stages: StageRecord[] = [];
const captures: RequestCapture[] = [];

export function stripThinkTags(value: string): string {
  return value.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function parseSmokeJson<T>(value: string): T {
  return parseStructuredJsonText<T>(cleanJsonModelResponseText(stripThinkTags(value)), 'Custom');
}

function stripThinkFragment(value: string, state: { inside: boolean }): string {
  const tags = /<\/?think>/gi;
  let output = '';
  let cursor = 0;
  for (const match of value.matchAll(tags)) {
    if (!state.inside) output += value.slice(cursor, match.index);
    state.inside = match[0].toLowerCase() === '<think>';
    cursor = (match.index ?? 0) + match[0].length;
  }
  if (!state.inside) output += value.slice(cursor);
  return output;
}

function stripThinkFromEvent(line: string, state: { inside: boolean }): string {
  if (!line.startsWith('data:')) return line;
  const payload = line.slice(5).trim();
  if (!payload || payload === '[DONE]') return line;
  try {
    const event = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: unknown }; message?: { content?: unknown } }>;
    };
    for (const choice of event.choices ?? []) {
      for (const holder of [choice.delta, choice.message]) {
        if (typeof holder?.content === 'string') {
          holder.content = stripThinkFragment(holder.content, state);
        }
      }
    }
    return `data: ${JSON.stringify(event)}`;
  } catch {
    return line;
  }
}

function usageFromText(text: string): Usage {
  let usage: Usage = ZERO_USAGE;
  const candidates = text.split(/\r?\n/).flatMap((line) => {
    const raw = line.startsWith('data:') ? line.slice(5).trim() : line.trim();
    if (!raw || raw === '[DONE]') return [];
    try { return [JSON.parse(raw) as Record<string, unknown>]; } catch { return []; }
  });
  for (const item of candidates) {
    const raw = (item.usage ?? item) as Record<string, unknown>;
    const prompt = Number(raw.prompt_tokens ?? raw.input_tokens);
    const completion = Number(raw.completion_tokens ?? raw.output_tokens);
    const total = Number(raw.total_tokens);
    if (Number.isFinite(prompt) || Number.isFinite(completion) || Number.isFinite(total)) {
      usage = {
        inputTokens: Number.isFinite(prompt) ? prompt : null,
        outputTokens: Number.isFinite(completion) ? completion : null,
        totalTokens: Number.isFinite(total) ? total : null,
      };
    }
  }
  return usage;
}

function instrumentedFetch(baseFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const response = await baseFetch(input, init);
    const bodyCopy = response.clone();
    const usagePromise = bodyCopy.text().then(usageFromText).catch(() => ZERO_USAGE);
    captures.push({ status: response.status, usagePromise });
    const contentType = response.headers.get('content-type') ?? '';
    if (!response.body || !contentType.includes('text/event-stream')) return response;
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const encoder = new TextEncoder();
    const state = { inside: false };
    let buffer = '';
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const next = await reader.read();
        if (next.done) {
          buffer += decoder.decode();
          if (buffer) controller.enqueue(encoder.encode(stripThinkFromEvent(buffer, state)));
          controller.close();
          return;
        }
        buffer += decoder.decode(next.value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? '';
        for (const line of lines) controller.enqueue(encoder.encode(`${stripThinkFromEvent(line, state)}\n`));
      },
      cancel(reason) { return reader.cancel(reason); },
    });
    const headers = new Headers(response.headers);
    headers.delete('content-length');
    headers.delete('content-encoding');
    return new Response(body, { status: response.status, statusText: response.statusText, headers });
  };
}

function aggregateUsage(items: Usage[]): Usage {
  const sum = (key: keyof Usage) => {
    const values = items.map((item) => item[key]).filter((v): v is number => typeof v === 'number');
    return values.length ? values.reduce((a, b) => a + b, 0) : null;
  };
  return { inputTokens: sum('inputTokens'), outputTokens: sum('outputTokens'), totalTokens: sum('totalTokens') };
}

function preview(value: string, limit = 900): string {
  const clean = value.trim();
  return clean.length > limit ? `${clean.slice(0, limit)}…` : clean;
}

export const FREEMODEL_E2E_STAGE_TIMEOUT_MS = 180_000;

async function runStage<T>(
  name: string,
  timeoutMs: number,
  task: (signal: AbortSignal) => Promise<{ value: T; validation: string }>
): Promise<T> {
  const start = Date.now();
  const firstCapture = captures.length;
  const record: StageRecord = {
    name, status: 'running', latencyMs: 0, httpStatus: null,
    tokenUsage: ZERO_USAGE, requests: 0, validation: 'Pending',
  };
  stages.push(record);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`${name} exceeded ${timeoutMs}ms`)), timeoutMs);
  try {
    const result = await task(controller.signal);
    record.status = 'success';
    record.validation = result.validation;
    return result.value;
  } catch (error) {
    record.status = 'failed';
    record.error = redactFreeModelSecret(error instanceof Error ? error.message : String(error));
    record.validation = 'FAIL';
    throw error;
  } finally {
    clearTimeout(timer);
    const stageCaptures = captures.slice(firstCapture);
    record.latencyMs = Date.now() - start;
    record.requests = stageCaptures.length;
    record.httpStatus = stageCaptures.length
      ? stageCaptures.every((item) => item.status >= 200 && item.status < 300)
        ? stageCaptures[stageCaptures.length - 1].status
        : stageCaptures.find((item) => item.status < 200 || item.status >= 300)?.status ?? null
      : null;
    record.tokenUsage = aggregateUsage(await Promise.all(stageCaptures.map((item) => item.usagePromise)));
  }
}

function createAiRuntime(apiKey: string, baseUrl: string, modelId: string, signal: AbortSignal) {
  const runtimeFetch = instrumentedFetch(fetch);
  const runtime = {
    transportMode: 'direct_fetch' as const,
    ephemeralApiKey: apiKey,
    apiBaseUrl: baseUrl,
    fetchImpl: runtimeFetch,
  };
  const byok: StudioByokContext = {
    keyId: seededCustomKey?.keyId ?? 'freemodel-e2e-ephemeral',
    keyName: 'FreeModel E2E',
    ownerUid: RUNNER_OWNER_UID,
    providerId: 'Custom',
    modelId,
    apiBaseUrl: baseUrl,
    poolKeys: seededCustomKey ? [seededCustomKey] : [],
    signal,
    publishToGlobalStore: false,
  };
  byok.poolManager = createStudioPoolManager(byok, runtime);
  return { client: new DirectAiClient(runtime), runtime, byok };
}

function buildMarkdownReport(input: {
  model: string;
  premise: string;
  projectTitle?: string;
  finalPrompts?: Array<{ shotId: string; sceneTitle: string; boxes: { box1FirstFrame: string; box2LastFrame: string; box3CompleteMotionAndCinematic: string } }>;
  error?: string;
}): string {
  const rows = stages.map((stage) =>
    `| ${stage.name} | ${stage.status.toUpperCase()} | ${stage.latencyMs} ms | ${stage.httpStatus ?? 'N/A'} | ${stage.tokenUsage.inputTokens ?? 'N/A'} / ${stage.tokenUsage.outputTokens ?? 'N/A'} / ${stage.tokenUsage.totalTokens ?? 'N/A'} | ${stage.validation.replaceAll('|', '\\|')} |`
  ).join('\n');
  const promptPreview = (input.finalPrompts ?? []).slice(0, 3).map((item) =>
    `### ${item.sceneTitle} · ${item.shotId}\n\n**Box 1 — First Frame**\n\n${preview(item.boxes.box1FirstFrame)}\n\n**Box 2 — Last Frame**\n\n${preview(item.boxes.box2LastFrame)}\n\n**Box 3 — Motion / Cinematic**\n\n${preview(item.boxes.box3CompleteMotionAndCinematic)}`
  ).join('\n\n');
  return [
    '# FreeModel E2E Pipeline Smoke Test',
    '',
    `- Model: \`${input.model}\``,
    `- Premise: ${input.premise}`,
    `- Story: ${input.projectTitle ?? 'Not generated'}`,
    `- Result: **${input.error ? 'FAILED' : 'COMPLETED'}**`,
    '',
    '| Stage | Status | Latency | HTTP | Tokens (in / out / total) | Validation |',
    '|---|---:|---:|---:|---:|---|',
    rows || '| No stages executed | N/A | N/A | N/A | N/A | N/A |',
    '',
    '## Final Production Prompt Preview',
    '',
    promptPreview || 'No final prompts were generated.',
    input.error ? `\n## Failure\n\n${input.error}` : '',
  ].join('\n');
}

async function writeReport(report: string, output: unknown): Promise<void> {
  const safeReport = redactFreeModelSecret(report);
  const safeOutput = redactOutputSecrets(output);
  await writeFile('freemodel-e2e-output.md', safeReport, 'utf8');
  await writeFile('freemodel-e2e-output.json', JSON.stringify(safeOutput, null, 2), 'utf8');
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${safeReport}\n`, 'utf8');
}

async function sendTelegram(message: string): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) return;
  const payload: Record<string, unknown> = { chat_id: chatId, text: message, disable_web_page_preview: true };
  if (process.env.TELEGRAM_TOPIC_ID) payload.message_thread_id = Number(process.env.TELEGRAM_TOPIC_ID);
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error(`Telegram notification failed with HTTP ${response.status}`);
}

export async function runSmokeTest(): Promise<void> {
  const apiKey = process.env.FREEMODEL_API_KEY?.trim() ?? '';
  activeFreeModelSecret = apiKey;
  const baseUrl = (process.env.FREEMODEL_BASE_URL?.trim() || 'https://freemodel.in/v1').replace(/\/+$/, '');
  const model = process.env.INPUT_MODEL?.trim() || 'gpt-6.2-astra';
  const premise = process.env.INPUT_PREMISE?.trim() ||
    'မိုးရေစက်များကြားမှ စာမျက်နှာ — ရန်ကုန်မြို့ ရှေးဟောင်းစာအုပ်ဆိုင်လေးတွင် စာအုပ်ချုပ်သမား ခင်မေသက်နှင့် အသံဖန်တီးရှင် မင်းခန့်တို့ ဆုံတွေ့ခြင်း';
  if (apiKey) console.log(`::add-mask::${apiKey}`);
  const finalPrompts: Array<{ shotId: string; sceneTitle: string; boxes: ReturnType<typeof formatShotThreeBoxes> }> = [];
  let projectTitle: string | undefined;
  let macroOutline: Awaited<ReturnType<typeof generateMacroOutlineDirect>> | undefined;
  let project: ReturnType<typeof createEmptyProject> | undefined;
  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY repository secret is required and must not be empty.');
    if (!process.env.FREEMODEL_BASE_URL?.trim()) throw new Error('FREEMODEL_BASE_URL repository secret is required.');
    if (!/^https:\/\/freemodel\.in\/v1$/i.test(baseUrl)) {
      throw new Error('FREEMODEL_BASE_URL must be the HTTPS FreeModel API base URL ending in /v1.');
    }
    seedFreeModelCustomProvider(apiKey, baseUrl, model);
    const stage1 = await runStage('Story Input → Story Concept → Outline', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      project = createEmptyProject('FREEMODEL_E2E', 'FreeModel E2E Story');
      project.production_mode = 'direct_video';
      project.story_input = {
        ...project.story_input,
        raw_idea: premise,
        title: 'မိုးရေစက်များကြားမှ စာမျက်နှာ',
        genre: 'Romance, Literary Drama',
        setting_and_era: 'ခေတ်ပြိုင် ရန်ကုန်မြို့၊ မိုးရာသီ၊ ရှေးဟောင်းစာအုပ်ဆိုင်',
        theme: 'အမှတ်တရ၊ စာပေ၊ ချစ်ခြင်းနှင့် ပြန်လည်စတင်ခြင်း',
        main_characters: 'ခင်မေသက် — စာအုပ်ချုပ်သမား၊ မင်းခန့် — အသံဖန်တီးရှင်',
        central_conflict: 'ပျောက်ဆုံးနေသော စာမျက်နှာတစ်ရွက်က လူနှစ်ဦး၏ အတိတ်ကို ဆက်စပ်ပေးနေခြင်း',
        tone_and_pov: 'နူးညံ့သော မြန်မာ Romance / Literary Drama၊ third-person limited',
        planned_ending: 'အတိတ်ကို နားလည်လက်ခံပြီး အတူတကွ အနာဂတ်သစ်တစ်ခု စတင်ခြင်း',
        target_chapters: 2,
      };
      project.project.title = project.story_input.title;
      project.project.genre = ['Romance', 'Literary Drama'];
      project.input_profile = await (await import('../src/core/ai/studioAiClient')).interpretStoryInputDirect(
        project.story_input, byok, client, runtime
      );
      project.story_concept = await generateStoryConceptDirect(project, null, byok, client, runtime);
      const outline = await generateMacroOutlineDirect(project, 'Keep the story intimate, filmable, and canon-consistent.', byok, client, runtime);
      macroOutline = outline;
      project.story_bible = {
        ...project.story_bible,
        premise: outline.premise,
        beginning_arc: outline.beginning_arc,
        development_arc: outline.development_arc,
        climax_arc: outline.climax_arc,
        planned_ending: outline.planned_ending,
        central_conflict: outline.central_conflict,
        status: 'draft',
      };
      projectTitle = outline.title || project.project.title;
      return { value: outline, validation: `PASS — ${outline.chapters.length} outline chapters; premise and story arcs populated` };
    });
    const stage2 = await runStage('Approved Blueprint + Canon Integrity', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      if (!project) throw new Error('Stage 1 project state missing.');
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      const payload = await generateFullStoryBlueprintDirect(project, `Preserve the user premise and generated outline; do not add unsupported story facts.\nAPPROVED MACRO OUTLINE CONTEXT:\n${JSON.stringify(macroOutline, null, 2)}`, byok, client, runtime);
      project = applyGeneratedStoryBlueprint(project, payload, 'FreeModel E2E smoke test generated Blueprint');
      const ready = validateBlueprintReadyForApproval(project);
      if (!ready.valid) throw new Error(ready.reason || 'Blueprint readiness validation failed.');
      const references = validateBlueprintReferenceIntegrity(project.story_blueprint!);
      if (!references.valid) throw new Error(references.errors.join('; '));
      project = approveStoryBlueprintTransaction(project, 'Explicitly approved by isolated manual GitHub Actions E2E smoke-test harness.');
      const canon = resolveApprovedCanonContext(project);
      if (!canon.blueprint_id || !canon.approved_version.version_id) throw new Error('Approved immutable Blueprint canon could not be resolved.');
      projectTitle = canon.main_story_info.title;
      return { value: { blueprintId: canon.blueprint_id, versionId: canon.approved_version.version_id, chapterCount: canon.chapter_outlines.length }, validation: 'PASS — Blueprint schema, stable references, immutable approval pointer and canon context' };
    });
    const stage3 = await runStage('Final Production Prompts (Process 02 / 3-Box)', FREEMODEL_E2E_STAGE_TIMEOUT_MS, async (signal) => {
      if (!project?.story_blueprint || project.story_blueprint.status !== 'approved') throw new Error('An approved Blueprint is required before production prompts.');
      const { client, runtime, byok } = createAiRuntime(apiKey, baseUrl, model, signal);
      const firstChapterId = project.story_blueprint.chapter_outlines[0]?.chapter_id;
      if (!firstChapterId) throw new Error('Approved Blueprint has no chapter outline.');
      const scenes = await convertChapterToScenesDirect(project, firstChapterId, byok, client, runtime);
      if (!Array.isArray(scenes) || scenes.length === 0) throw new Error('Screenplay conversion returned no scenes.');
      project.scenes.push(...scenes);
      for (const scene of scenes) {
        const shots = await generateShotsForSceneDirect(project, scene, byok, client, runtime);
        if (!Array.isArray(shots) || shots.length === 0) throw new Error(`Shot generation returned no shots for ${scene.scene_id}`);
        project.shots.push(...shots);
        for (const shot of shots) {
          const quality = validateShotForAutomation(shot, project);
          if (!quality.valid) throw new Error(`Shot ${shot.shot_id} failed production validation: ${quality.reasons.join('; ')}`);
          const boxes = extractThreePromptBoxes(shot, scene);
          if (boxes.length !== 3 || boxes.some((box) => !box.isPopulated)) throw new Error(`Shot ${shot.shot_id} has incomplete three-box output.`);
          const formatted = formatShotThreeBoxes(shot, scene);
          finalPrompts.push({ shotId: shot.shot_id, sceneTitle: scene.scene_title, boxes: formatted });
        }
      }
      if (finalPrompts.length === 0) throw new Error('No final 3-box prompts were generated.');
      return { value: { sceneCount: scenes.length, shotCount: finalPrompts.length }, validation: `PASS — ${scenes.length} screenplay scenes; ${finalPrompts.length} shots with all 3 prompt boxes and shot quality validation` };
    });
    const output = {
      result: 'success', provider: 'Custom / FreeModel', baseUrl, model, premise,
      stages, projectTitle, storyInput: project?.story_input, storyConcept: project?.story_concept,
      inputProfile: project?.input_profile, macroOutline, blueprint: project?.story_blueprint,
      scenes: project?.scenes, shots: project?.shots, finalPrompts,
    };
    const report = buildMarkdownReport({ model, premise, projectTitle, finalPrompts });
    await writeReport(report, output);
    try { await sendTelegram(`Chicken FreeModel E2E အောင်မြင်ပါသည်။\nModel: ${model}\nStory/Outline: ${stage1.chapters.length} chapters\nBlueprint: ${stage2.versionId}\nProduction: ${stage3.shotCount} shots\nအဆင့်ချိန်: ${stages.map((s) => `${s.name} ${s.latencyMs}ms`).join(' | ')}`); } catch (telegramError) { console.error('Optional Telegram notification failed:', telegramError instanceof Error ? telegramError.message : String(telegramError)); }
  } catch (error) {
    const message = redactFreeModelSecret(error instanceof Error ? error.message : String(error));
    const output = { result: 'failed', provider: 'Custom / FreeModel', baseUrl, model, premise, stages, projectTitle, storyInput: project?.story_input, storyConcept: project?.story_concept, inputProfile: project?.input_profile, macroOutline, blueprint: project?.story_blueprint, scenes: project?.scenes, shots: project?.shots, finalPrompts, error: message };
    const report = buildMarkdownReport({ model, premise, projectTitle, finalPrompts, error: message });
    await writeReport(report, output);
    try {
      await sendTelegram(`Chicken FreeModel E2E မအောင်မြင်ပါ။\nModel: ${model}\nError: ${preview(message, 500)}\nအဆင့်ချိန်: ${stages.map((s) => `${s.name} ${s.status} ${s.latencyMs}ms`).join(' | ')}`);
    } catch (telegramError) {
      console.error('Optional Telegram notification failed:', telegramError instanceof Error ? telegramError.message : String(telegramError));
    }
    throw new Error(message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSmokeTest().catch((error) => {
    console.error('FreeModel E2E pipeline failed:', redactFreeModelSecret(error instanceof Error ? error.message : String(error)));
    process.exitCode = 1;
  });
}
