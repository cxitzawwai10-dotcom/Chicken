import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

const MODEL = 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 60_000;
const MAX_API_CALLS = 1;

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
  characters: [
    { id: 'CHR_01', name: 'Thandar' },
    { id: 'CHR_02', name: 'Hnin Wai' },
  ],
  locations: [
    { id: 'LOC_01', name: 'Pazundaung Creek Ferry Landing' },
  ],
};

const INPUT = mapStage2ChapterToStage3Input(
  STORY_CONTEXT,
  STAGE2_CHAPTER,
  STAGE2_OUTLINE,
  null,
);

const apiKey = process.env.FREEMODEL_API_KEY ?? '';
const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();

function endpointFrom(value: string): string {
  const url = new URL(value);
  let path = url.pathname.replace(/\\/+$/, '');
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
  return message
    .replace(/Bearer\\s+[^\\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\\b/gi, '[REDACTED]')
    .slice(0, 800);
}

function extractContent(payload: any): string {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part: { text?: string }) => part?.text ?? '').join('');
  }
  return '';
}

async function main(): Promise<void> {
  const started = Date.now();
  let physicalApiCalls = 0;
  let raw = '';
  let inputTokens: number | null = null;
  let outputTokens: number | null = null;
  let totalTokens: number | null = null;
  let finishReason: string | null = null;

  console.log('[STAGE3_CH1_CONFIG]', JSON.stringify({
    model: MODEL,
    chapterNumber: 1,
    fixture: 'fixed Stage 2 chapter fixture',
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
    raw = extractContent(payload);
    const usage = payload?.usage ?? {};
    inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? null;
    outputTokens = usage.completion_tokens ?? usage.output_tokens ?? null;
    totalTokens = usage.total_tokens
      ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

    let rawBeatsCount: number | null = null;
    try {
      const parsedRaw = JSON.parse(raw.trim().replace(/^\`\`\`(?:json)?\\s*/i, '').replace(/\\s*\`\`\`$/, ''));
      rawBeatsCount = Array.isArray(parsedRaw?.beats) ? parsedRaw.beats.length : null;
    } catch {}

    const validation = validateStage3ChapterBeatsJson(raw, INPUT);
    const parsedBeatsCount = validation.success ? validation.data.beats.length : null;
    const distinctLocationIds = validation.success
      ? [...new Set(validation.data.beats.map((beat) => beat.locationId))]
      : [];

    const result = {
      status: validation.success ? 'PASS' : 'FAIL',
      chapterNumber: 1,
      physicalApiCalls,
      rawBeatsCount,
      parsedBeatsCount,
      distinctLocationIds,
      sampleBeats: validation.success
        ? validation.data.beats.slice(0, 3).map(({ visualAction, soundCue, dialogueOrConflict }) => ({
            visualAction,
            soundCue,
            dialogueOrConflict,
          }))
        : [],
      inputTokens,
      outputTokens,
      totalTokens,
      elapsedMs: Date.now() - started,
      finishReason,
      diagnostics: validation.success ? [] : validation.diagnostics,
    };

    console.log('[STAGE3_CH1_RESULT]', JSON.stringify(result, null, 2));
    if (!validation.success || physicalApiCalls > MAX_API_CALLS) process.exitCode = 1;
  } catch (error) {
    console.error('[STAGE3_CH1_RESULT]', JSON.stringify({
      status: 'FAIL',
      chapterNumber: 1,
      physicalApiCalls,
      rawBeatsCount: null,
      parsedBeatsCount: null,
      distinctLocationIds: [],
      sampleBeats: [],
      inputTokens,
      outputTokens,
      totalTokens,
      elapsedMs: Date.now() - started,
      finishReason,
      diagnostics: [safeMessage(error)],
    }, null, 2));
    process.exitCode = 1;
  }
}

void main();
