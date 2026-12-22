import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildStage2OutlinePrompt, validateStage2OutlineJson, enrichStage2Outline, type Stage2OutlineInput } from '../src/core/stage2OutlineEngine.ts';

const MAX_API_CALLS = 1;
const RETRIES = 0;
const MODEL = process.env.STORY_PIPELINE_MODEL?.trim() || 'claude-haiku-5.5';
const MAX_TOKENS = 16384;
const TIMEOUT_MS = 180_000;
const ROOT = 'artifacts/stage2-seeded-live-e2e';
const SEED_FILE = process.env.STAGE2_SEED_FILE || 'artifacts/seed/s1-call-b/parsed.json';
const apiKey = process.env.FREEMODEL_API_KEY || '';
const baseUrl = process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1';
const protagonistName = 'Thang Lian';
const visualStyleId = 'dark_2d_anime' as const;

function endpoint(): string {
  const url = new URL(baseUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Provider URL must use HTTP(S).');
  let path = url.pathname.replace(/\\/+$/, '');
  if (!path.endsWith('/chat/completions')) path = (path || '/v1') + '/chat/completions';
  url.pathname = path;
  return url.toString();
}

function redact(value: string): string {
  return (apiKey ? value.split(apiKey).join('[REDACTED]') : value)
    .replace(/Bearer\\s+[^\\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\\s*[:=]\\s*["']?)[^"'\\s,}]+/gi, '$1[REDACTED]')
    .replace(/\\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\\b/gi, '[REDACTED]');
}

async function save(file: string, value: unknown): Promise<void> {
  await mkdir(ROOT + '/s2', { recursive: true });
  const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\\n';
  await writeFile(ROOT + '/' + file, redact(raw), 'utf8');
}

async function run(): Promise<void> {
  const startedAt = new Date().toISOString();
  const summary: Record<string, unknown> = {
    status: 'RUNNING', model: MODEL, maxApiCalls: MAX_API_CALLS, retries: RETRIES,
    maxTokens: MAX_TOKENS, timeoutMs: TIMEOUT_MS, physicalApiCalls: 0, startedAt,
    seedFile: SEED_FILE, protagonist_name: protagonistName,
  };
  const metric: Record<string, unknown> = {
    stage: 's2', requestUrl: redact(endpoint()), timeoutMs: TIMEOUT_MS,
    elapsedMs: 0, httpStatus: null, status: 'NOT_STARTED',
    inputTokens: null, outputTokens: null, totalTokens: null,
  };

  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
    const idea = JSON.parse(await readFile(SEED_FILE, 'utf8'));
    if (idea?.title !== 'The Last Pass' || typeof idea?.premise !== 'string') {
      throw new Error('Seed artifact is not the expected S1 Call B parsed output.');
    }
    const input: Stage2OutlineInput = {
      idea, protagonist_name: protagonistName, target_chapters: 8, visual_style_id: visualStyleId,
    };
    const prompt = buildStage2OutlinePrompt(input);
    const started = Date.now();
    summary.physicalApiCalls = 1;
    const response = await fetch(String(metric.requestUrl), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: MAX_TOKENS, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    metric.httpStatus = response.status;
    const raw = await response.text();
    metric.elapsedMs = Date.now() - started;
    await save('s2/raw-response.txt', raw);
    if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + raw.slice(0, 1200));

    const envelope = JSON.parse(raw);
    const choice = envelope?.choices?.[0];
    const usage = envelope?.usage ?? {};
    metric.status = 'PROVIDER_OK';
    metric.inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? null;
    metric.outputTokens = usage.completion_tokens ?? usage.output_tokens ?? null;
    metric.totalTokens = usage.total_tokens ?? null;
    await save('s2/http-metrics.json', metric);
    await save('s2/provider-envelope.json', {
      id: envelope?.id ?? null, model: envelope?.model ?? null,
      finishReason: choice?.finish_reason ?? null, usage,
    });
    if (choice?.finish_reason === 'length') throw new Error('Provider output truncated (finish_reason=length).');
    const contentValue = choice?.message?.content;
    const content = typeof contentValue === 'string'
      ? contentValue
      : Array.isArray(contentValue) ? contentValue.map((part: any) => part?.text ?? '').join('') : '';
    if (!content.trim()) throw new Error('Provider returned empty content.');

    const draft = validateStage2OutlineJson(content, 8, protagonistName);
    const outline = enrichStage2Outline(draft, visualStyleId);
    await save('s2/parsed.json', outline);
    await save('s2/validation.json', {
      success: true, protagonist_name: protagonistName, chapterCount: outline.chapters.length,
    });
    summary.status = 'PASS';
    summary.chapterCount = outline.chapters.length;
    summary.characterCount = outline.characters.length;
    summary.locationCount = outline.locations.length;
    summary.chapterTitles = outline.chapters.map((chapter: any) => ({ ch: chapter.ch, title: chapter.title }));
    summary.characters = outline.characters;
    summary.locations = outline.locations;
  } catch (error) {
    const message = redact(String((error as Error)?.message ?? error)).slice(0, 1500);
    summary.status = 'FAIL';
    summary.error = message;
    metric.status = 'FAILED';
    metric.error = message;
    await save('s2/validation-error.json', {
      success: false, stage: 's2', error: message,
      rawResponseCaptured: Boolean(metric.httpStatus),
    });
  } finally {
    summary.physicalApiCalls = Number(summary.physicalApiCalls || 0);
    summary.callLimitRespected = Number(summary.physicalApiCalls) <= MAX_API_CALLS;
    summary.completedAt = new Date().toISOString();
    summary.totalDurationMs = Date.parse(String(summary.completedAt)) - Date.parse(startedAt);
    await save('s2/http-metrics.json', metric);
    await save('run-summary.json', summary);
    console.log('[STAGE2_SEEDED_E2E_SUMMARY]', JSON.stringify(summary));
  }
  if (summary.status !== 'PASS') process.exitCode = 1;
}

if (import.meta.main) void run();
