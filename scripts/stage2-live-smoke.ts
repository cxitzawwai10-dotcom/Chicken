import {
  buildStage2OutlinePrompt,
  classifyStage2ProviderError,
  generateStage2Outline,
  type Stage2OutlineInput,
} from '../src/core/stage2OutlineEngine.ts';

const MODEL = 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 300_000;
const MAX_STAGE2_ATTEMPTS = 2;

// Exact Stage 1 Run 2 output from run 50658326466.
// Source: successful Stage 1 live smoke log; this is not a newly invented fixture.
const IDEA_FIXTURE = {
  title: 'Pazundaung Before Dawn',
  genre_tone: 'Contemplative urban fantasy heist',
  setting:
    'Yangon during a citywide blackout: shuttered tea shops, flooded lanes, and ferry horns along Pazundaung Creek, beneath a sky usually hidden by electric haze.',
  hook:
    'As the lights fail, every shadow in the city points toward a disused power station—and toward the sunrise sealed inside it.',
  premise:
    'Thandar, a lift mechanic who knows the city’s service tunnels, joins ferry ticket seller Hnin Wai in a midnight heist to steal the brass vessel holding Yangon’s first light. They plan to release it above the river, where its glow can reach every ward instead of remaining rationed to the wealthy streets; but the vessel’s old keeper insists that the darkness has become shelter for spirits who have nowhere else to go.',
  stakes:
    'If Thandar and Hnin Wai fail, the vessel will crack before dawn and scorch the neighborhoods around it. If they succeed, the city will wake to shared light—but the spirits sheltered by its long darkness may be driven out with it.',
} as const;

const INPUT: Stage2OutlineInput = {
  idea: IDEA_FIXTURE,
  target_chapters: 8,
  visual_style_id: 'dark_2d_anime',
};

const primaryKey = process.env.FREEMODEL_API_KEY ?? '';
const backupKey = process.env.FREEMODEL_API_KEY_2 ?? '';
const base = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();

let physicalApiCalls = 0;
let stage2Attempts = 0;
let lastTelemetry: {
  finishReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  latencyMs: number;
  rawJson: string | null;
} = {
  finishReason: null,
  inputTokens: null,
  outputTokens: null,
  totalTokens: null,
  latencyMs: 0,
  rawJson: null,
};

function safeMessage(error: unknown): string {
  let message = String((error as Error)?.message ?? error ?? 'Unknown error');
  for (const secret of [primaryKey, backupKey]) {
    if (secret) message = message.split(secret).join('[REDACTED]');
  }
  return message
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]')
    .replace(/(authorization|x-api-key|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .slice(0, 800);
}

function endpointFrom(value: string): string {
  const url = new URL(value);
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) {
    if (!path) path = '/v1';
    path += '/chat/completions';
  }
  url.pathname = path;
  return url.toString();
}

const endpoint = endpointFrom(base);

async function request(prompt: string): Promise<string> {
  if (!primaryKey) throw new Error('FREEMODEL_API_KEY is not configured.');

  const started = Date.now();
  let response: Response;
  let responseText = '';

  async function send(key: string): Promise<{ response: Response; text: string }> {
    physicalApiCalls += 1;
    const result = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const text = await result.text();
    if (!result.ok) {
      let message = text;
      try {
        const parsed = JSON.parse(text);
        message = String(parsed?.error?.message ?? parsed?.message ?? text);
      } catch {}
      throw Object.assign(new Error(message), {
        status: result.status,
        statusCode: result.status,
      });
    }
    return { response: result, text };
  }

  try {
    try {
      ({ response, text: responseText } = await send(primaryKey));
    } catch (error) {
      const bucket = classifyStage2ProviderError(error);
      const status = (error as { status?: number; statusCode?: number })?.status
        ?? (error as { statusCode?: number })?.statusCode;
      const authError =
        /unauthorized|authentication|invalid api.?key|api.?key.*(invalid|expired)|auth(?:entication)? failed/i
          .test(String((error as Error)?.message ?? ''));
      const eligible =
        status === 401 ||
        status === 429 ||
        authError ||
        bucket === '429_rate_limit' ||
        bucket === 'daily_quota';
      if (!eligible || !backupKey) throw error;
      ({ response, text: responseText } = await send(backupKey));
    }

    const payload = JSON.parse(responseText);
    const choice = payload?.choices?.[0];
    const raw = choice?.message?.content;
    const rawJson = typeof raw === 'string'
      ? raw
      : Array.isArray(raw)
        ? raw.map((part: { text?: string }) => part?.text ?? '').join('')
        : '';
    const usage = payload?.usage ?? {};
    const inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? null;
    const outputTokens = usage.completion_tokens ?? usage.output_tokens ?? null;
    const totalTokens = usage.total_tokens
      ?? (inputTokens !== null && outputTokens !== null ? inputTokens + outputTokens : null);

    lastTelemetry = {
      finishReason: choice?.finish_reason ?? null,
      inputTokens,
      outputTokens,
      totalTokens,
      latencyMs: Date.now() - started,
      rawJson,
    };

    console.log('[STAGE2_LIVE_ATTEMPT]', JSON.stringify({
      model: MODEL,
      attempt: stage2Attempts,
      finishReason: lastTelemetry.finishReason,
      latencyMs: lastTelemetry.latencyMs,
      inputTokens,
      outputTokens,
      totalTokens,
      responseCharacters: rawJson.length,
      possibleTruncation: lastTelemetry.finishReason === 'length',
    }));
    return rawJson;
  } catch (error) {
    lastTelemetry = { ...lastTelemetry, latencyMs: Date.now() - started };
    throw Object.assign(new Error(safeMessage(error)), {
      status: (error as { status?: number })?.status,
      statusCode: (error as { statusCode?: number })?.statusCode,
    });
  }
}

async function main(): Promise<void> {
  console.log('[STAGE2_LIVE_CONFIG]', JSON.stringify({
    model: MODEL,
    fixture: 'Stage 1 Run 2 / run 50658326466',
    ideaTitle: IDEA_FIXTURE.title,
    targetChapters: INPUT.target_chapters,
    visualStyleId: INPUT.visual_style_id,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    maxStage2Attempts: MAX_STAGE2_ATTEMPTS,
    multipleIdeas: false,
  }));

  try {
    const outline = await generateStage2Outline(INPUT, async (prompt) => {
      stage2Attempts += 1;
      if (stage2Attempts > MAX_STAGE2_ATTEMPTS) {
        throw new Error('Stage 2 retry limit exceeded; refusing another API attempt.');
      }
      return request(prompt);
    });

    const warnings = outline.warnings;
    const truncated = lastTelemetry.finishReason === 'length';
    console.log('[STAGE2_LIVE_RESULT]', JSON.stringify({
      model: MODEL,
      finishReason: lastTelemetry.finishReason,
      latencyMs: lastTelemetry.latencyMs,
      inputTokens: lastTelemetry.inputTokens,
      outputTokens: lastTelemetry.outputTokens,
      totalTokens: lastTelemetry.totalTokens,
      attempts: stage2Attempts,
      physicalApiCalls: physicalApiCalls,
      validationStatus: 'PASS',
      warnings,
      possibleTruncation: truncated,
      rawJson: lastTelemetry.rawJson,
      parsedOutline: outline,
    }, null, 2));

    if (truncated) {
      console.error('Stage 2 response finishReason indicates possible output truncation.');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('[STAGE2_LIVE_RESULT]', JSON.stringify({
      model: MODEL,
      finishReason: lastTelemetry.finishReason,
      latencyMs: lastTelemetry.latencyMs,
      inputTokens: lastTelemetry.inputTokens,
      outputTokens: lastTelemetry.outputTokens,
      totalTokens: lastTelemetry.totalTokens,
      attempts: stage2Attempts,
      physicalApiCalls,
      validationStatus: 'FAIL',
      warnings: [],
      possibleTruncation: lastTelemetry.finishReason === 'length',
      rawJson: lastTelemetry.rawJson,
      error: safeMessage(error),
      errorBucket: classifyStage2ProviderError(error),
    }, null, 2));
    process.exitCode = 1;
  }
}

void main();
