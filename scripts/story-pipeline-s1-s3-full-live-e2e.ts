import { mkdir, writeFile } from 'node:fs/promises';
import { buildStage1HooksPrompt, buildStage1HookExpansionPrompt, generateStage1Hooks, selectStage1Hook, expandStage1Hook } from '../src/core/stage1IdeaEngine.ts';
import { buildStage2OutlinePrompt, validateStage2OutlineJson, enrichStage2Outline, type Stage2OutlineInput } from '../src/core/stage2OutlineEngine.ts';
import { buildStage3ChapterBeatsPrompt, mapStage2ChapterToStage3Input, validateStage3ChapterBeatsJson, type Stage2ChapterForStage3, type Stage2OutlineForStage3 } from '../src/core/stage3ChapterBeatsEngine.ts';

export const MAX_API_CALLS = 11;
export const RETRIES = 0;
const MODEL = process.env.STORY_PIPELINE_MODEL?.trim() || 'claude-haiku-5.5';
const MAX_TOKENS = { stage1_call_a: 8192, stage1_call_b: 8192, stage2: 16384, stage3: 16384 } as const;
const ROOT = 'artifacts/full-live-e2e';
const TARGET_CHAPTERS = 8;
const VISUAL_STYLE_ID = 'dark_2d_anime' as const;
const apiKey = process.env.FREEMODEL_API_KEY || '';
const baseUrl = process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1';

type StepName = 's1-call-a' | 's1-call-b' | 's2' | 'ch1' | 'ch2' | 'ch3' | 'ch4' | 'ch5' | 'ch6' | 'ch7' | 'ch8';
type Metric = { step: StepName; requestUrl: string; timeoutMs: number; status: string; httpStatus: number | null; elapsedMs: number; inputTokens: number | null; outputTokens: number | null; totalTokens: number | null; error?: string };
const summary: Record<string, unknown> = { status: 'RUNNING', model: MODEL, maxApiCalls: MAX_API_CALLS, retries: RETRIES, physicalApiCalls: 0, steps: {}, startedAt: new Date().toISOString() };
const metrics: Metric[] = [];
let physicalApiCalls = 0;

function endpoint(): string {
  const url = new URL(baseUrl);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Provider URL must use HTTP(S).');
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) path = (path || '/v1') + '/chat/completions';
  url.pathname = path;
  return url.toString();
}
function redact(value: string): string {
  return (apiKey ? value.split(apiKey).join('[REDACTED]') : value)
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]');
}
async function save(step: StepName, file: string, value: unknown): Promise<void> {
  const dir = ROOT + '/' + step;
  await mkdir(dir, { recursive: true });
  const content = typeof value === 'string' ? redact(value) : JSON.stringify(value, null, 2) + '\n';
  await writeFile(dir + '/' + file, redact(content), 'utf8');
}
async function call(step: StepName, prompt: string, maxTokens: number): Promise<{ content: string; parsed: any; usage: any; elapsedMs: number; httpStatus: number }> {
  if (physicalApiCalls >= MAX_API_CALLS) throw new Error('Global MAX_API_CALLS=11 reached; refusing additional request.');
  if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
  physicalApiCalls += 1;
  const started = Date.now();
  const requestUrl = redact(endpoint());
  const timeoutMs = 120_000;
  let status: number | null = null;
  let raw = '';
  let parsed: any = null;
  let usage: any = null;
  try {
    const response = await fetch(requestUrl, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    status = response.status;
    raw = await response.text();
    await save(step, 'raw-response.txt', raw);
    if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + raw.slice(0, 1200));
    parsed = JSON.parse(raw);
    const choice = parsed?.choices?.[0];
    usage = parsed?.usage ?? {};
    const contentValue = choice?.message?.content;
    const content = typeof contentValue === 'string' ? contentValue : Array.isArray(contentValue) ? contentValue.map((part: any) => part?.text ?? '').join('') : '';
    const elapsedMs = Date.now() - started;
    const metric: Metric = { step, requestUrl, timeoutMs, status: 'PROVIDER_OK', httpStatus: status, elapsedMs, inputTokens: usage.prompt_tokens ?? usage.input_tokens ?? null, outputTokens: usage.completion_tokens ?? usage.output_tokens ?? null, totalTokens: usage.total_tokens ?? null };
    metrics.push(metric);
    await save(step, 'http-metrics.json', metric);
    await save(step, 'provider-envelope.json', { id: parsed?.id ?? null, model: parsed?.model ?? null, finishReason: choice?.finish_reason ?? null, usage });
    if (!content.trim()) throw new Error('Provider returned empty content.');
    if (choice?.finish_reason === 'length') throw new Error('Provider output truncated (finish_reason=length).');
    return { content, parsed, usage, elapsedMs, httpStatus: status };
  } catch (error) {
    const elapsedMs = Date.now() - started;
    const message = redact(String((error as Error)?.message ?? error)).slice(0, 1500);
    const metric: Metric = { step, requestUrl, timeoutMs, status: 'FAILED', httpStatus: status, elapsedMs, inputTokens: usage?.prompt_tokens ?? null, outputTokens: usage?.completion_tokens ?? null, totalTokens: usage?.total_tokens ?? null, error: message };
    metrics.push(metric);
    await save(step, 'http-metrics.json', metric);
    await save(step, 'validation-error.json', { stage: step, error: message, rawResponseCaptured: raw.length > 0 });
    throw error;
  }
}
async function run(): Promise<void> {
  try {
    const hooksInput = { target_chapters: TARGET_CHAPTERS, avoid_recent: { titles: [], names: [], motifs: [] } };
    const hooksResponse = await call('s1-call-a', buildStage1HooksPrompt(hooksInput), MAX_TOKENS.stage1_call_a);
    let hooks;
    try { hooks = await generateStage1Hooks(hooksInput, async () => hooksResponse.content); }
    catch (error) { await save('s1-call-a', 'validation-error.json', { success: false, error: redact(String((error as Error)?.message ?? error)) }); throw error; }
    await save('s1-call-a', 'parsed.json', hooks);
    await save('s1-call-a', 'validation.json', { success: true, hookCount: hooks.length });
    const selection = selectStage1Hook(hooks, { titles: [], names: [], motifs: [] });
    await save('s1-call-a', 'selection.json', selection);

    const ideaResponse = await call('s1-call-b', buildStage1HookExpansionPrompt(selection.selectedHook, TARGET_CHAPTERS), MAX_TOKENS.stage1_call_b);
    let idea;
    try { idea = await expandStage1Hook(selection.selectedHook, async () => ideaResponse.content, TARGET_CHAPTERS); }
    catch (error) { await save('s1-call-b', 'validation-error.json', { success: false, error: redact(String((error as Error)?.message ?? error)) }); throw error; }
    await save('s1-call-b', 'parsed.json', idea);
    await save('s1-call-b', 'validation.json', { success: true, protagonist_name: selection.selectedHook.protagonist_name });

    const stage2Input: Stage2OutlineInput = { idea, protagonist_name: selection.selectedHook.protagonist_name, target_chapters: TARGET_CHAPTERS, visual_style_id: VISUAL_STYLE_ID };
    const stage2Response = await call('s2', buildStage2OutlinePrompt(stage2Input), MAX_TOKENS.stage2);
    let stage2Draft;
    try { stage2Draft = validateStage2OutlineJson(stage2Response.content, TARGET_CHAPTERS, selection.selectedHook.protagonist_name); }
    catch (error) { await save('s2', 'validation-error.json', { success: false, error: redact(String((error as Error)?.message ?? error)) }); throw error; }
    const outline = enrichStage2Outline(stage2Draft, VISUAL_STYLE_ID);
    await save('s2', 'parsed.json', outline);
    await save('s2', 'validation.json', { success: true, protagonist_name: selection.selectedHook.protagonist_name, chapterCount: outline.chapters.length });

    const storyContext = { title: idea.title, genre_tone: idea.genre_tone, visualStyleId: VISUAL_STYLE_ID };
    const outlineForStage3: Stage2OutlineForStage3 = { world_rule: [...outline.world_rule], characters: outline.characters.map(({ id, name, role }) => ({ id, name, role })), locations: outline.locations.map(({ id, name }) => ({ id, name })) };
    const chapters = outline.chapters as Stage2ChapterForStage3[];
    const characterNames = Object.fromEntries(outline.characters.map(({ id, name }) => [id, name]));
    const locationNames = Object.fromEntries(outline.locations.map(({ id, name }) => [id, name]));
    let previousEnding: string | null = null;
    for (let n = 1; n <= 8; n += 1) {
      const step = ('ch' + n) as StepName;
      const chapter = chapters.find((item) => item.ch === n);
      if (!chapter) throw new Error('Validated Stage 2 output missing chapter ' + n + '.');
      const input = { ...mapStage2ChapterToStage3Input(storyContext, chapter, outlineForStage3, previousEnding), characterNames, locationNames };
      const response = await call(step, buildStage3ChapterBeatsPrompt(input), MAX_TOKENS.stage3);
      const validation = validateStage3ChapterBeatsJson(response.content, input);
      if (!validation.success) {
        await save(step, 'validation-error.json', { success: false, diagnostics: validation.diagnostics });
        throw new Error('Chapter ' + n + ' validation failed: ' + validation.diagnostics.map((d) => d.code + ': ' + d.message).join('; '));
      }
      await save(step, 'parsed.json', validation.data);
      await save(step, 'validation.json', { success: true, beatCount: validation.data.beats.length, previousChapterEndingProvided: previousEnding !== null });
      previousEnding = JSON.stringify(validation.data.beats[validation.data.beats.length - 1]);
    }
    summary.status = 'PASS';
  } catch (error) {
    summary.status = 'FAIL';
    summary.error = redact(String((error as Error)?.message ?? error)).slice(0, 1500);
  } finally {
    summary.physicalApiCalls = physicalApiCalls;
    summary.callLimitRespected = physicalApiCalls <= MAX_API_CALLS;
    summary.calls = metrics;
    summary.totalDurationMs = Date.now() - Date.parse(String(summary.startedAt));
    summary.completedAt = new Date().toISOString();
    await mkdir(ROOT, { recursive: true });
    await writeFile(ROOT + '/run-summary.json', JSON.stringify(summary, null, 2) + '\n', 'utf8');
    console.log('[FULL_LIVE_E2E_SUMMARY]', JSON.stringify(summary));
  }
  if (summary.status !== 'PASS') process.exitCode = 1;
}
if (import.meta.main) void run();
