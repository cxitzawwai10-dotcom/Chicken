import { mkdir, writeFile } from 'node:fs/promises';
import { expandStage1Hook, generateStage1Hooks, selectStage1Hook } from '../src/core/stage1IdeaEngine.ts';
import {
  buildStage2OutlinePrompt, enrichStage2Outline, validateStage2OutlineJson,
  type Stage2OutlineInput,
} from '../src/core/stage2OutlineEngine.ts';
import {
  buildStage3ChapterBeatsPrompt, mapStage2ChapterToStage3Input, validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3, type Stage2OutlineForStage3, type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

export const MAX_API_CALLS = 5;
export const retries = 0;
const MODEL = process.env.STORY_PIPELINE_MODEL?.trim() || 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 300_000;
const TARGET_CHAPTERS = 8;

export type PipelineStage = 'stage1_call_a' | 'stage1_call_b' | 'stage2' | 'stage3_chapter_1' | 'stage3_chapter_2';
export const STAGE_MAX_TOKENS: Record<PipelineStage, number> = {
  stage1_call_a: 8192,
  stage1_call_b: 8192,
  stage2: 16384,
  stage3_chapter_1: 16384,
  stage3_chapter_2: 16384,
};
const VISUAL_STYLE_ID = 'dark_2d_anime' as const;
const ARTIFACT_PATH = 'artifacts/story-s1-s3-output.json';

export interface ProviderResponse {
  content: string;
  finishReason: string | null;
  providerId: string | null;
  providerModel: string | null;
  usage: {
    inputTokens: number | null; outputTokens: number | null; totalTokens: number | null;
    reasoningTokens: number | null; cachedTokens: number | null;
  };
  latencyMs: number;
}

export function createCappedProviderAdapter<T>(
  send: (prompt: string) => Promise<T>,
  maxApiCalls = MAX_API_CALLS,
): (prompt: string) => Promise<T> {
  let physicalApiCalls = 0;
  return async (prompt: string): Promise<T> => {
    if (physicalApiCalls >= maxApiCalls) {
      throw new Error('Global API-call cap reached (' + maxApiCalls +
        '); refusing provider call #' + (physicalApiCalls + 1) + '.');
    }
    physicalApiCalls += 1;
    return send(prompt);
  };
}

function endpointFrom(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Provider base URL protocol is invalid.');
  let path = url.pathname;
  while (path.endsWith('/') && path.length > 1) path = path.slice(0, -1);
  if (!path.endsWith('/chat/completions')) {
    if (!path) path = '/v1';
    path += '/chat/completions';
  }
  url.pathname = path;
  return url.toString();
}
function nullableNumber(...values: unknown[]): number | null {
  for (const value of values) if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}
function extractContent(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((part) =>
    part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
      ? (part as { text: string }).text : '').join('');
  return '';
}
function sanitize(value: string, apiKey: string): string {
  let result = apiKey ? value.split(apiKey).join('[REDACTED]') : value;
  return result
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]');
}
function safeError(error: unknown, apiKey: string): string {
  return sanitize(String((error as Error)?.message ?? error ?? 'Unknown error'), apiKey).slice(0, 1200);
}
export function parseProviderResponseText(responseText:string,status:number,stage:string,apiKey:string,rawProviderResponses:Record<string,string|null>,latencyMs:number):ProviderResponse {
 rawProviderResponses[stage]=sanitize(responseText,apiKey);
 if(status<200||status>=300){let detail='Provider request failed with HTTP '+status+'.';try{const errorPayload=JSON.parse(responseText);detail=String(errorPayload?.error?.message??errorPayload?.message??detail);}catch{}throw new Error(sanitize(detail,apiKey));}
 const payload=JSON.parse(responseText),choice=payload?.choices?.[0],usage=payload?.usage??{};
 const inputTokens=nullableNumber(usage.prompt_tokens,usage.input_tokens),outputTokens=nullableNumber(usage.completion_tokens,usage.output_tokens);
 const totalTokens=nullableNumber(usage.total_tokens,inputTokens!==null&&outputTokens!==null?inputTokens+outputTokens:null);
 const reasoningTokens=nullableNumber(usage.completion_tokens_details?.reasoning_tokens,usage.output_tokens_details?.reasoning_tokens,usage.reasoning_tokens);
 const cachedTokens=nullableNumber(usage.prompt_tokens_details?.cached_tokens,usage.input_tokens_details?.cached_tokens,usage.cached_tokens);
 const result:ProviderResponse={content:extractContent(choice?.message?.content),finishReason:typeof choice?.finish_reason==='string'?choice.finish_reason:null,providerId:typeof payload?.id==='string'?payload.id:null,providerModel:typeof payload?.model==='string'?payload.model:null,usage:{inputTokens,outputTokens,totalTokens,reasoningTokens,cachedTokens},latencyMs};
 if(result.finishReason==='length')throw new Error(stage+' provider output truncated (finish_reason=length).');
 if(!result.content.trim())throw new Error(stage+' provider returned empty message content.');return result;
}

async function saveArtifact(artifact: Record<string, unknown>): Promise<void> {
  await mkdir('artifacts', { recursive: true });
  await writeFile(ARTIFACT_PATH, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
}

async function main(): Promise<void> {
  const apiKey = process.env.FREEMODEL_API_KEY ?? '';
  const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();
  let endpoint = '';
  const startedAt = Date.now();
  let physicalApiCalls = 0;
  const rawProviderResponses: Record<string,string|null> = {};
  const rawOutputs: Record<string, string | null> = {
    stage1CallA: null, stage1CallB: null, stage2: null, stage3Chapter1: null, stage3Chapter2: null,
  };
  const validated: Record<string, unknown> = {
    stage1Hooks: null, selectedHook: null, stage1Idea: null, stage2Outline: null,
    stage3Chapter1: null, stage3Chapter2: null,
  };
  const stageMetrics: Record<string, unknown> = {};
  const diagnostics: Array<{ stage: string; message: string }> = [];
  const calls: Array<Record<string, unknown>> = [];

  const send = async (request: { prompt: string; stage: PipelineStage }): Promise<ProviderResponse> => {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
    const callStartedAt = Date.now();
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: STAGE_MAX_TOKENS[request.stage], messages: [{ role: 'user', content: request.prompt }] }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const responseText=await response.text();
    const latencyMs=Date.now()-callStartedAt;
    const result=parseProviderResponseText(responseText,response.status,request.stage,apiKey,rawProviderResponses,latencyMs);
    calls.push({
      stage: request.stage, callNumber: physicalApiCalls, latencyMs,
      finishReason: result.finishReason, providerId: result.providerId,
      providerModel: result.providerModel, usage: result.usage,
    });
    return result;
  };

  // Every stage uses this one capped adapter; the limit is checked before send().
  const cappedSend = createCappedProviderAdapter(async (encoded: string) => {
    const request = JSON.parse(encoded) as { prompt: string; stage: PipelineStage };
    physicalApiCalls += 1;
    return send(request);
  });
  const provider = (stage: PipelineStage) => (prompt: string) =>
    cappedSend(JSON.stringify({ prompt, stage }));

  const artifact: Record<string, unknown> = {
    status: 'RUNNING', model: MODEL, targetChapters: TARGET_CHAPTERS,
    visualStyleId: VISUAL_STYLE_ID, maxApiCalls: MAX_API_CALLS, retries,
    physicalApiCalls: 0, rawOutputs, rawProviderResponses, validated, stageMetrics, calls, diagnostics,
    startedAt: new Date(startedAt).toISOString(),
  };

  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
    endpoint = endpointFrom(baseUrl);
    const avoidRecent = { titles: [], names: [], motifs: [] };
    const hooks = await generateStage1Hooks({
      target_chapters: TARGET_CHAPTERS, avoid_recent: avoidRecent,
    }, async (prompt) => {
      const response = await provider('stage1_call_a')(prompt);
      rawOutputs.stage1CallA = sanitize(response.content, apiKey);
      stageMetrics.stage1CallA = { ...response.usage, latencyMs: response.latencyMs, finishReason: response.finishReason };
      return response.content;
    });
    validated.stage1Hooks = hooks;
    const selection = selectStage1Hook(hooks, avoidRecent);
    validated.selectedHook = selection;
    const idea = await expandStage1Hook(selection.selectedHook, async (prompt) => {
      const response = await provider('stage1_call_b')(prompt);
      rawOutputs.stage1CallB = sanitize(response.content, apiKey);
      stageMetrics.stage1CallB = { ...response.usage, latencyMs: response.latencyMs, finishReason: response.finishReason };
      return response.content;
    }, TARGET_CHAPTERS);
    validated.stage1Idea = idea;

    const stage2Input: Stage2OutlineInput = {
      idea, protagonist_name: selection.selectedHook.protagonist_name,
      target_chapters: TARGET_CHAPTERS, visual_style_id: VISUAL_STYLE_ID,
    };
    const stage2Prompt = buildStage2OutlinePrompt(stage2Input) +
      '\n\nThe locations array is required. Include a stable location entry for every distinct chapter loc value so Stage 3 can map each chapter to its generated LOC_ID.';
    const stage2Response = await provider('stage2')(stage2Prompt);
    rawOutputs.stage2 = sanitize(stage2Response.content, apiKey);
    stageMetrics.stage2 = { ...stage2Response.usage, latencyMs: stage2Response.latencyMs, finishReason: stage2Response.finishReason };
    const stage2Draft = validateStage2OutlineJson(stage2Response.content, TARGET_CHAPTERS, selection.selectedHook.protagonist_name);
    const outline = enrichStage2Outline(stage2Draft, stage2Input.visual_style_id);
    validated.stage2Outline = outline;

    const stage3StoryContext: Stage3StoryContext = {
      title: idea.title, genre_tone: idea.genre_tone, visualStyleId: VISUAL_STYLE_ID,
    };
    const stage2ForStage3: Stage2OutlineForStage3 = {
      world_rule: [...outline.world_rule],
      characters: outline.characters.map(({ id, name, role }) => ({ id, name, role })),
      locations: outline.locations.map(({ id, name }) => ({ id, name })),
    };
    const chapters = outline.chapters as Stage2ChapterForStage3[];
    const chapter1 = chapters.find((chapter) => chapter.ch === 1);
    const chapter2 = chapters.find((chapter) => chapter.ch === 2);
    if (!chapter1 || !chapter2) throw new Error('Stage 2 output must contain Chapters 1 and 2.');
    const characterNames = Object.fromEntries(outline.characters.map(({ id, name }) => [id, name]));
    const locationNames = Object.fromEntries(outline.locations.map(({ id, name }) => [id, name]));

    const stage3Input1 = {
      ...mapStage2ChapterToStage3Input(stage3StoryContext, chapter1, stage2ForStage3, null),
      characterNames, locationNames,
    };
    const stage3Response1 = await provider('stage3_chapter_1')(buildStage3ChapterBeatsPrompt(stage3Input1));
    rawOutputs.stage3Chapter1 = sanitize(stage3Response1.content, apiKey);
    stageMetrics.stage3Chapter1 = { ...stage3Response1.usage, latencyMs: stage3Response1.latencyMs, finishReason: stage3Response1.finishReason };
    const stage3Validation1 = validateStage3ChapterBeatsJson(stage3Response1.content, stage3Input1);
    if (!stage3Validation1.success) {
      diagnostics.push(...stage3Validation1.diagnostics.map((item) => ({
        stage: 'stage3_chapter_1', message: item.code + ': ' + item.message,
      })));
      throw new Error('Stage 3 Chapter 1 validation failed.');
    }
    validated.stage3Chapter1 = stage3Validation1.data;
    const lastBeat = stage3Validation1.data.beats[stage3Validation1.data.beats.length - 1];
    if (!lastBeat) throw new Error('Stage 3 Chapter 1 returned no final beat.');
    const previousChapterEnding = JSON.stringify(lastBeat);

    const stage3Input2 = {
      ...mapStage2ChapterToStage3Input(stage3StoryContext, chapter2, stage2ForStage3, previousChapterEnding),
      characterNames, locationNames,
    };
    const stage3Response2 = await provider('stage3_chapter_2')(buildStage3ChapterBeatsPrompt(stage3Input2));
    rawOutputs.stage3Chapter2 = sanitize(stage3Response2.content, apiKey);
    stageMetrics.stage3Chapter2 = { ...stage3Response2.usage, latencyMs: stage3Response2.latencyMs, finishReason: stage3Response2.finishReason };
    const stage3Validation2 = validateStage3ChapterBeatsJson(stage3Response2.content, stage3Input2);
    if (!stage3Validation2.success) {
      diagnostics.push(...stage3Validation2.diagnostics.map((item) => ({
        stage: 'stage3_chapter_2', message: item.code + ': ' + item.message,
      })));
      throw new Error('Stage 3 Chapter 2 validation failed.');
    }
    validated.stage3Chapter2 = stage3Validation2.data;
    artifact.status = 'PASS';
  } catch (error) {
    diagnostics.push({ stage: 'pipeline', message: safeError(error, apiKey) });
    artifact.status = 'FAIL';
  } finally {
    artifact.physicalApiCalls = physicalApiCalls;
    artifact.totalLatencyMs = Date.now() - startedAt;
    artifact.completedAt = new Date().toISOString();
    artifact.rawOutputs = rawOutputs;
    artifact.rawProviderResponses = rawProviderResponses;
    artifact.validated = validated;
    artifact.stageMetrics = stageMetrics;
    artifact.calls = calls;
    artifact.diagnostics = diagnostics;
    try {
      await saveArtifact(artifact);
      console.log('[STORY_S1_S3_ARTIFACT] ' + ARTIFACT_PATH);
    } catch (error) {
      console.error('[STORY_S1_S3_ARTIFACT_SAVE_FAILED] ' + safeError(error, apiKey));
      process.exitCode = 1;
    }
  }
  console.log('[STORY_S1_S3_RESULT]', JSON.stringify(artifact, null, 2));
  if (artifact.status !== 'PASS') process.exitCode = 1;
}
if (import.meta.main) void main();
