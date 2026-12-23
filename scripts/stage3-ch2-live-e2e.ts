import { mkdir, writeFile } from 'node:fs/promises';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

const MODEL = process.env.STAGE3_MODEL?.trim() || 'claude-haiku-5.5';
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_API_CALLS = 1;
const ARTIFACT_PATH = 'artifacts/stage3-ch2-output.json';

const STORY_CONTEXT: Stage3StoryContext = {
  title: 'Pazundaung Before Dawn',
  genre_tone: 'Contemplative urban fantasy heist',
  visualStyleId: 'dark_2d_anime',
};

const STAGE2_CHAPTER: Stage2ChapterForStage3 = {
  ch: 2,
  title: 'Across the Dark Water',
  summary:
    'After killing the torch, Thandar and Hnin Wai slip away from the jetty as the watcher on the far bank signals toward the power station.',
  turn: 'A patrol skiff drifts past without a headlight, forcing them to decide whether to cross now.',
  chars: ['Thandar', 'Hnin Wai'],
  loc: 'Pazundaung Creek Ferry Landing',
};

const STAGE2_OUTLINE: Stage2OutlineForStage3 = {
  world_rule: ['The blackout hides movement but does not silence the creek.'],
  characters: [
    { id: 'CHR_01', name: 'Thandar', role: 'protagonist' },
    { id: 'CHR_02', name: 'Hnin Wai', role: 'co-protagonist' },
  ],
  locations: [
    { id: 'LOC_01', name: 'Pazundaung Creek Ferry Landing' },
  ],
};

const PREVIOUS_CHAPTER_ENDING =
  "A long, low ferry horn rolls across the creek; Thandar's torch beam catches a motionless figure on the far jetty. Thandar kills the light and pulls Hnin Wai back from the edge.";

const INPUT = {
  ...mapStage2ChapterToStage3Input(
    STORY_CONTEXT,
    STAGE2_CHAPTER,
    STAGE2_OUTLINE,
    PREVIOUS_CHAPTER_ENDING,
  ),
  characterNames: Object.fromEntries(
    STAGE2_OUTLINE.characters.map(({ id, name }) => [id, name]),
  ),
  locationNames: Object.fromEntries(
    STAGE2_OUTLINE.locations.map(({ id, name }) => [id, name]),
  ),
};

const apiKey = process.env.FREEMODEL_API_KEY ?? '';
const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();

function endpointFrom(value: string): string {
  const url = new URL(value);
  let path = url.pathname;
  while (path.endsWith('/')) path = path.slice(0, -1);
  if (!path.endsWith('/chat/completions')) {
    if (!path) path = '/v1';
    path += '/chat/completions';
  }
  url.pathname = path;
  return url.toString();
}

function safeMessage(error: unknown): string {
  let message = String((error as Error)?.message ?? error ?? 'Unknown error');
  if (apiKey) message = message.split(apiKey).join('[REDACTED]');
  return message.slice(0, 800);
}

function extractContent(payload: any): string {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part: { text?: string }) => part?.text ?? '').join('');
  }
  return '';
}

async function saveArtifact(result: Record<string, unknown>): Promise<void> {
  await mkdir('artifacts', { recursive: true });
  await writeFile(ARTIFACT_PATH, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const started = Date.now();
  let physicalApiCalls = 0;
  let raw = '';
  let usage: Record<string, any> | null = null;
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  let finishReason: string | null = null;
  let providerId: string | null = null;
  let providerModel: string | null = null;
  let rawBeatsCount: number | null = null;
  let parsedBeats: unknown[] = [];
  let diagnostics: unknown[] = [];

  console.log('[STAGE3_CH2_CONFIG]', JSON.stringify({
    model: MODEL,
    chapterNumber: 2,
    fixture: 'fixed Stage 2 Chapter 2 fixture',
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    maxApiCalls: MAX_API_CALLS,
    retries: 0,
  }));

  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');

    const prompt = buildStage3ChapterBeatsPrompt(INPUT);
    physicalApiCalls += 1;
    const response = await fetch(endpointFrom(baseUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    const responseText = await response.text();
    if (!response.ok) {
      let providerMessage = responseText;
      try {
        const body = JSON.parse(responseText);
        providerMessage = String(body?.error?.message ?? body?.message ?? responseText);
      } catch {}
      throw new Error(`Provider HTTP ${response.status}: ${providerMessage}`);
    }

    const payload = JSON.parse(responseText);
    const choice = payload?.choices?.[0];
    finishReason = choice?.finish_reason ?? null;
    providerId = payload?.id ?? null;
    providerModel = payload?.model ?? null;
    raw = extractContent(payload);
    usage = payload?.usage && typeof payload.usage === 'object' ? payload.usage : null;
    inputTokens = usage?.prompt_tokens ?? usage?.input_tokens ?? null;
    outputTokens = usage?.completion_tokens ?? usage?.output_tokens ?? null;
    totalTokens = usage?.total_tokens
      ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

    try {
      const cleanedRaw = raw.trim().replaceAll('```json', '').replaceAll('```', '').trim();
      const parsedRaw = JSON.parse(cleanedRaw);
      parsedBeats = Array.isArray(parsedRaw?.beats) ? parsedRaw.beats : [];
      rawBeatsCount = Array.isArray(parsedRaw?.beats) ? parsedRaw.beats.length : null;
    } catch {}

    const validation = validateStage3ChapterBeatsJson(raw, INPUT);
    const validatedBeats = validation.success ? validation.data.beats : [];
    const distinctLocationIds = validation.success
      ? [...new Set(validation.data.beats.map((beat) => beat.locationId))]
      : [];
    diagnostics = validation.success ? [] : validation.diagnostics;

    if (validation.success) {
      validation.data.beats.forEach((beat, index) => {
        console.log(`[STAGE3_CH2_BEAT_${index + 1}]`, JSON.stringify(beat, null, 2));
      });
    }

    const result = {
      status: validation.success && physicalApiCalls === MAX_API_CALLS ? 'PASS' : 'FAIL',
      metadata: {
        chapterNumber: 2,
        model: MODEL,
        providerModel,
        providerId,
        fixture: 'fixed Stage 2 Chapter 2 fixture',
        previousChapterEnding: PREVIOUS_CHAPTER_ENDING,
        characterNames: INPUT.characterNames,
        locationNames: INPUT.locationNames,
      },
      usage,
      telemetry: {
        physicalApiCalls,
        maxApiCalls: MAX_API_CALLS,
        retries: 0,
        rawContentLength: raw.length,
        rawWordCount: raw.trim() ? raw.trim().split(/\s+/).length : 0,
        rawBeatsCount,
        parsedBeatsCount: validation.success ? validation.data.beats.length : null,
        distinctLocationIds,
        inputTokens,
        outputTokens,
        totalTokens,
        cachedTokens: usage?.prompt_tokens_details?.cached_tokens
          ?? usage?.cached_tokens
          ?? null,
        completionTokensDetails: usage?.completion_tokens_details ?? null,
        reasoningTokens: usage?.reasoning_tokens
          ?? usage?.completion_tokens_details?.reasoning_tokens
          ?? null,
        elapsedMs: Date.now() - started,
        finishReason,
      },
      rawContent: raw,
      rawParsedBeats: parsedBeats,
      beats: validatedBeats,
      diagnostics,
    };

    console.log('[STAGE3_CH2_RESULT]', JSON.stringify(result, null, 2));
    await saveArtifact(result);
    console.log('[STAGE3_CH2_ARTIFACT]', ARTIFACT_PATH);
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) {
    diagnostics = [safeMessage(error)];
    const result = {
      status: 'FAIL',
      metadata: {
        chapterNumber: 2,
        model: MODEL,
        providerModel,
        providerId,
        fixture: 'fixed Stage 2 Chapter 2 fixture',
        previousChapterEnding: PREVIOUS_CHAPTER_ENDING,
        characterNames: INPUT.characterNames,
        locationNames: INPUT.locationNames,
      },
      usage,
      telemetry: {
        physicalApiCalls,
        maxApiCalls: MAX_API_CALLS,
        retries: 0,
        rawContentLength: raw.length,
        rawWordCount: raw.trim() ? raw.trim().split(/\s+/).length : 0,
        rawBeatsCount,
        parsedBeatsCount: null,
        distinctLocationIds: [],
        inputTokens,
        outputTokens,
        totalTokens,
        cachedTokens: usage?.prompt_tokens_details?.cached_tokens
          ?? usage?.cached_tokens
          ?? null,
        completionTokensDetails: usage?.completion_tokens_details ?? null,
        reasoningTokens: usage?.reasoning_tokens
          ?? usage?.completion_tokens_details?.reasoning_tokens
          ?? null,
        elapsedMs: Date.now() - started,
        finishReason,
      },
      rawContent: raw,
      rawParsedBeats: parsedBeats,
      beats: [],
      diagnostics,
    };
    console.error('[STAGE3_CH2_RESULT]', JSON.stringify(result, null, 2));
    try {
      await saveArtifact(result);
      console.log('[STAGE3_CH2_ARTIFACT]', ARTIFACT_PATH);
    } catch (artifactError) {
      console.error('[STAGE3_CH2_ARTIFACT_ERROR]', safeMessage(artifactError));
    }
    process.exitCode = 1;
  }
}

void main();
