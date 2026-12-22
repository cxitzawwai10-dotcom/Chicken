import { mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

const MODEL = 'claude-haiku-5.5';
const MAX_API_CALLS = 1;
const RETRIES = 0;
const MAX_TOKENS = 16_384;
const REQUEST_TIMEOUT_MS = 180_000;
const OUT = 'artifacts';
const API_KEY = process.env.FREEMODEL_API_KEY ?? '';
const BASE_URL = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').replace(/\/+$/, '');

function redact(value: string): string { return API_KEY ? value.split(API_KEY).join('[REDACTED]') : value; }
async function save(path: string, value: unknown) {
  const full = `${OUT}/${path}`;
  await mkdir(full.slice(0, full.lastIndexOf('/')), { recursive: true });
  await writeFile(full, typeof value === 'string' ? redact(value) : `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function main() {
  const started = Date.now();
  let httpStatus: number | null = null, contentType: string | null = null;
  let firstChunkMs: number | null = null, lastChunkMs: number | null = null;
  let chunkCount = 0, doneSeen = false, raw = '';
  let usage: any = null, providerModel: string | null = null, providerId: string | null = null;
  let finishReason: string | null = null, promptChars = 0, estPromptTokens = 0;
  let validation: any = null, parsed: any = null, error: string | null = null;
  try {
    if (!API_KEY) throw new Error('FREEMODEL_API_KEY is not configured.');
    const s1 = JSON.parse(await readFile('artifacts/s1/s1-call-b/parsed.json', 'utf8'));
    const s2 = JSON.parse(await readFile('artifacts/s2/s2/parsed.json', 'utf8'));
    if (!s1 || typeof s1.title !== 'string' || !s1.title.trim() || typeof s1.genre_tone !== 'string' || !s1.genre_tone.trim()) throw new Error('S1 call B parsed artifact is missing title or genre_tone.');
    const chapter = s2?.chapters?.find((x: any) => x?.ch === 1) as Stage2ChapterForStage3 | undefined;
    if (!chapter || !Array.isArray(s2.characters) || !Array.isArray(s2.locations)) throw new Error('S2 parsed artifact is missing Chapter 1, characters, or locations.');
    const storyContext: Stage3StoryContext = { title: s1.title, genre_tone: s1.genre_tone, visualStyleId: 'dark_2d_anime' };
    const outline: Stage2OutlineForStage3 = { characters: s2.characters, locations: s2.locations };
    const input = {
      ...mapStage2ChapterToStage3Input(storyContext, chapter, outline, null),
      characterNames: Object.fromEntries(outline.characters.map(({ id, name }) => [id, name])),
      locationNames: Object.fromEntries(outline.locations.map(({ id, name }) => [id, name])),
    };
    const prompt = buildStage3ChapterBeatsPrompt(input);
    promptChars = prompt.length;
    estPromptTokens = Math.ceil(promptChars / 4);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: MODEL, messages: [{ role: 'user', content: prompt }], max_tokens: MAX_TOKENS, stream: true, stream_options: { include_usage: true } }),
        signal: controller.signal,
      });
      httpStatus = response.status;
      contentType = response.headers.get('content-type');
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${redact((await response.text()).slice(0, 1200))}`);
      if (!response.body) throw new Error('SSE response body is unavailable.');
      const reader = response.body.getReader(), decoder = new TextDecoder();
      let buffer = '';
      const consume = (line: string) => {
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data) return;
        const elapsed = Date.now() - started;
        chunkCount++;
        if (firstChunkMs === null) firstChunkMs = elapsed;
        lastChunkMs = elapsed;
        if (data === '[DONE]') { doneSeen = true; return; }
        try {
          const event = JSON.parse(data);
          providerId ??= event.id ?? null;
          providerModel ??= event.model ?? null;
          if (event.usage) usage = event.usage;
          const choice = event.choices?.[0], delta = choice?.delta?.content;
          if (typeof delta === 'string') raw += delta;
          else if (Array.isArray(delta)) raw += delta.map((p: any) => p?.text ?? '').join('');
          if (choice?.finish_reason) finishReason = choice.finish_reason;
        } catch { /* count non-JSON data events without logging them */ }
      };
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let index: number;
        while ((index = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, index).replace(/\r$/, '');
          buffer = buffer.slice(index + 1);
          consume(line);
        }
      }
      if (buffer.trim()) consume(buffer.trim());
    } finally { clearTimeout(timer); }
    validation = validateStage3ChapterBeatsJson(raw, input);
    if (validation.success) parsed = validation.data;
  } catch (e) {
    error = redact(String((e as Error)?.message ?? e)).slice(0, 1800);
    validation = { success: false, diagnostics: [{ code: 'E2E_ERROR', message: error }] };
  }
  const elapsedMs = Date.now() - started;
  await save('s3-ch1/http-metrics.json', { status: httpStatus, contentType, firstChunkMs, lastChunkMs, elapsedMs, chunkCount, doneSeen, promptChars, estPromptTokens });
  await save('s3-ch1/provider-envelope.json', { id: providerId, model: providerModel, finish_reason: finishReason, usage });
  await save('s3-ch1/raw-response.txt', raw);
  if (parsed) await save('s3-ch1/parsed.json', parsed);
  await save(validation.success ? 's3-ch1/validation.json' : 's3-ch1/validation-error.json', validation);
  const summary = { status: validation?.success && doneSeen && httpStatus === 200 ? 'PASS' : 'FAIL', model: MODEL, maxApiCalls: MAX_API_CALLS, retries: RETRIES, maxTokens: MAX_TOKENS, requestTimeoutMs: REQUEST_TIMEOUT_MS, chapter: 1, visualStyleId: 'dark_2d_anime', visualStyleSource: 'scripts/stage3-ch1-live-e2e.ts:20,92; src/core/stage3ChapterBeatsEngine.test.ts:20', promptChars, estPromptTokens, httpStatus, contentType, elapsedMs, chunkCount, firstChunkMs, lastChunkMs, doneSeen, validation: validation?.success ? 'PASS' : 'FAIL', diagnostics: validation?.diagnostics ?? [], beatCount: parsed?.beats?.length ?? null, usage, error };
  await save('run-summary.json', summary);
  console.log('[S3_CH1_SSE_SUMMARY]', JSON.stringify(summary));
  if (summary.status !== 'PASS') process.exitCode = 1;
}
void main();
