import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

const MODEL = process.env.STAGE3_MODEL?.trim() || 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_API_CALLS = 1;
const ARTIFACT_PATH = 'artifacts/stage3-ch1-output.json';

// Fixed, offline Stage 2-shaped fixture. No Stage 1/2 provider calls are made.
const STORY_CONTEXT: Stage3StoryContext = {
  title: 'Pazundaung Before Dawn',
  genre_tone: 'Contemplative urban fantasy heist',
  visualStyleId: 'dark_2d_anime',
};

const STAGE2_CHAPTER: Stage2ChapterForStage3 = {
  ch: 1,
  title: 'The Blackout Ferry',
  summary:
    'During a citywide blackout, Thandar and Hnin Wai meet beside Pazundaung Creek and agree to reach the disused power station before dawn.',
  turn: 'A ferry horn reveals that the creek is not empty; someone is watching from the opposite bank.',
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

interface SeedArtifact {
  validated?: {
    stage1Idea?: { title?: string; genre_tone?: string };
    stage2Outline?: {
      world_rule?: string[];
      characters?: Array<{ id: string; name: string; role: string }>;
      locations?: Array<{ id: string; name: string }>;
      chapters?: Stage2ChapterForStage3[];
    };
  };
}

function createInput(
  storyContext: Stage3StoryContext,
  chapter: Stage2ChapterForStage3,
  outline: Stage2OutlineForStage3,
) {
  return {
    ...mapStage2ChapterToStage3Input(storyContext, chapter, outline, null),
    characterNames: Object.fromEntries(outline.characters.map(({ id, name }) => [id, name])),
    locationNames: Object.fromEntries(outline.locations.map(({ id, name }) => [id, name])),
  };
}

async function loadInput(): Promise<{ input: ReturnType<typeof createInput>; seedSource: string }> {
  const seedPath = process.env.STAGE3_SEED_ARTIFACT?.trim();
  if (!seedPath) {
    return {
      input: createInput(STORY_CONTEXT, STAGE2_CHAPTER, STAGE2_OUTLINE),
      seedSource: 'inline mock fixture (no seed path configured)',
    };
  }

  const seed = JSON.parse(await readFile(seedPath, 'utf8')) as SeedArtifact;
  const idea = seed.validated?.stage1Idea;
  const stage2 = seed.validated?.stage2Outline;
  if (!idea || typeof idea.title !== 'string' || !idea.title.trim()
    || typeof idea.genre_tone !== 'string' || !idea.genre_tone.trim()
    || !stage2 || !Array.isArray(stage2.chapters)
    || !Array.isArray(stage2.world_rule) || !stage2.world_rule.length
    || !Array.isArray(stage2.characters) || !Array.isArray(stage2.locations)) {
    throw new Error('Seed artifact is missing validated Stage 1 idea or Stage 2 outline data.');
  }

  const chapter = stage2.chapters.find((item) => item.ch === 1);
  if (!chapter) throw new Error('Seed artifact is missing validated Stage 2 Chapter 1.');
  if (!stage2.characters.every((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && typeof item.role === 'string' && item.role.trim())
    || !stage2.locations.every((item) => item && typeof item.id === 'string' && typeof item.name === 'string')) {
    throw new Error('Seed artifact contains an invalid Stage 2 character or location entry.');
  }

  const storyContext: Stage3StoryContext = {
    title: idea.title,
    genre_tone: idea.genre_tone,
    visualStyleId: 'dark_2d_anime',
  };
  const outline: Stage2OutlineForStage3 = {
    world_rule: stage2.world_rule,
    characters: stage2.characters,
    locations: stage2.locations,
  };
  return { input: createInput(storyContext, chapter, outline), seedSource: seedPath };
}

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
  let input = createInput(STORY_CONTEXT, STAGE2_CHAPTER, STAGE2_OUTLINE);
  let seedSource = process.env.STAGE3_SEED_ARTIFACT?.trim() || 'inline mock fixture (no seed path configured)';

  try {
    const loaded = await loadInput();
    input = loaded.input;
    seedSource = loaded.seedSource;
    console.log('[STAGE3_CH1_CONFIG]', JSON.stringify({
      model: MODEL,
      chapterNumber: 1,
      seedSource,
      requestTimeoutMs: REQUEST_TIMEOUT_MS,
      maxApiCalls: MAX_API_CALLS,
      retries: 0,
    }));

    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');

    const prompt = buildStage3ChapterBeatsPrompt(input);
    physicalApiCalls += 1;
    const response = await fetch(endpointFrom(baseUrl), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 16384,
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

    const validation = validateStage3ChapterBeatsJson(raw, input);
    const validatedBeats = validation.success ? validation.data.beats : [];
    const distinctLocationIds = validation.success
      ? [...new Set(validation.data.beats.map((beat) => beat.locationId))]
      : [];
    diagnostics = validation.success ? [] : validation.diagnostics;

    if (validation.success) {
      validation.data.beats.forEach((beat, index) => {
        console.log(`[STAGE3_CH1_BEAT_${index + 1}]`, JSON.stringify(beat, null, 2));
      });
    }

    const elapsedMs = Date.now() - started;
    const result = {
      status: validation.success && physicalApiCalls <= MAX_API_CALLS ? 'PASS' : 'FAIL',
      metadata: {
        chapterNumber: 1,
        model: MODEL,
        providerModel,
        providerId,
        seedSource,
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
        completionTokensDetails: usage?.completion_tokens_details ?? null,
        reasoningTokens: usage?.reasoning_tokens
          ?? usage?.completion_tokens_details?.reasoning_tokens
          ?? null,
        thinkingTokens: usage?.thinking_tokens
          ?? usage?.completion_tokens_details?.thinking_tokens
          ?? null,
        elapsedMs,
        finishReason,
      },
      rawContent: raw,
      rawParsedBeats: parsedBeats,
      beats: validatedBeats,
      diagnostics,
    };

    console.log('[STAGE3_CH1_RESULT]', JSON.stringify(result, null, 2));
    await saveArtifact(result);
    console.log('[STAGE3_CH1_ARTIFACT]', ARTIFACT_PATH);
    if (result.status !== 'PASS') process.exitCode = 1;
  } catch (error) {
    diagnostics = [safeMessage(error)];
    const result = {
      status: 'FAIL',
      metadata: {
        chapterNumber: 1,
        model: MODEL,
        providerModel,
        providerId,
        seedSource,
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
        completionTokensDetails: usage?.completion_tokens_details ?? null,
        reasoningTokens: usage?.reasoning_tokens
          ?? usage?.completion_tokens_details?.reasoning_tokens
          ?? null,
        thinkingTokens: usage?.thinking_tokens
          ?? usage?.completion_tokens_details?.thinking_tokens
          ?? null,
        elapsedMs: Date.now() - started,
        finishReason,
      },
      rawContent: raw,
      rawParsedBeats: parsedBeats,
      beats: [],
      diagnostics,
    };
    console.error('[STAGE3_CH1_RESULT]', JSON.stringify(result, null, 2));
    try {
      await saveArtifact(result);
      console.log('[STAGE3_CH1_ARTIFACT]', ARTIFACT_PATH);
    } catch (artifactError) {
      console.error('[STAGE3_CH1_ARTIFACT_ERROR]', safeMessage(artifactError));
    }
    process.exitCode = 1;
  }
}

void main();
