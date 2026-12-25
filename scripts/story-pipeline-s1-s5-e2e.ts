import { mkdir, writeFile } from 'node:fs/promises';
import process from 'node:process';
import {
  expandStage1Hook,
  generateStage1Hooks,
  selectStage1Hook,
} from '../src/core/stage1IdeaEngine.ts';
import {
  buildStage2OutlinePrompt,
  enrichStage2Outline,
  validateStage2OutlineJson,
  type Stage2OutlineInput,
} from '../src/core/stage2OutlineEngine.ts';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';
import {
  buildStage4ChapterBlueprintPrompt,
  mapStage3ChapterToStage4Input,
  validateStage4ChapterBlueprintJson,
} from '../src/core/stage4ChapterBlueprintEngine.ts';
import {
  buildStage5SceneInputs,
  generateStage5ChapterShots,
} from '../src/core/stage5ShotPromptEngine.ts';

export const HARD_PROVIDER_CALL_CAP = 20;
export const TARGET_CHAPTERS = 1;
const CHAPTER_NUMBER = 1;
const MODEL = process.env.STORY_PIPELINE_MODEL?.trim() || 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 180_000;
const ARTIFACT_PATH = 'artifacts/story-pipeline-s1-s5-e2e-summary.json';
const OUTPUT_ARTIFACT_PATH = 'artifacts/story-pipeline-s1-s5-outputs.json';
const VISUAL_STYLE_ID = 'dark_2d_anime' as const;

type ProviderStage =
  | 'stage1_call_a'
  | 'stage1_call_b'
  | 'stage2'
  | 'stage3_ch1'
  | 'stage4_ch1'
  | 'stage5';

type StageName = 'stage1' | 'stage2' | 'stage3' | 'stage4' | 'stage5';
type StageStatus = 'PENDING' | 'PASS' | 'FAIL';

type DiagnosticCharType = '{' | '[' | 'backtick' | 'quote' | 'whitespace' | 'other' | 'empty';

interface Stage1CallADiagnostics {
  httpStatus: number | null;
  finishReason: string | null;
  rawTextLength: number | null;
  startsWithCharType: DiagnosticCharType;
  endsWithCharType: DiagnosticCharType;
  parseErrorMessage: string | null;
  parseErrorPosition: number | null;
}

interface SafeSummary {
  stage1CallA: Stage1CallADiagnostics;
  status: 'PASS' | 'FAIL';
  chapterNumber: 1;
  hardCap: number;
  totalProviderCalls: number;
  stage4RetryCount: 0 | 1;
  providerCallsByStage: Record<ProviderStage, number>;
  stages: Record<StageName, { status: StageStatus; error?: string }>;
  sceneCount: number;
  shotCount: number;
  warnings: string[];
  elapsedMs: number;
  startedAt: string;
  completedAt: string;
  originProbe: {
    attempted: boolean;
    reachable: boolean;
    httpStatus: number | null;
    error: string | null;
    targetOrigin: string | null;
  };
}

const providerCallsByStage: Record<ProviderStage, number> = {
  stage1_call_a: 0,
  stage1_call_b: 0,
  stage2: 0,
  stage3_ch1: 0,
  stage4_ch1: 0,
  stage5: 0,
};
const stages: SafeSummary['stages'] = {
  stage1: { status: 'PENDING' },
  stage2: { status: 'PENDING' },
  stage3: { status: 'PENDING' },
  stage4: { status: 'PENDING' },
  stage5: { status: 'PENDING' },
};
const warnings: string[] = [];
const stage1CallA: Stage1CallADiagnostics = {
  httpStatus: null,
  finishReason: null,
  rawTextLength: null,
  startsWithCharType: 'empty',
  endsWithCharType: 'empty',
  parseErrorMessage: null,
  parseErrorPosition: null,
};

function classifyDiagnosticChar(char: string | undefined): DiagnosticCharType {
  if (char === undefined) return 'empty';
  if (char === '{' || char === '[' || char === '`') return char === '`' ? 'backtick' : char;
  if (char === '"' || char === "'") return 'quote';
  if (/\s/.test(char)) return 'whitespace';
  return 'other';
}

function safeJsonParseErrorMessage(message: string): string {
  if (/unexpected end of JSON input/i.test(message)) return 'Unexpected end of JSON input';
  if (/unexpected token/i.test(message)) return 'Unexpected token in JSON';
  if (/expected property name/i.test(message)) return 'Expected JSON property name';
  if (/expected/i.test(message)) return 'Expected JSON token or delimiter';
  return 'JSON.parse failed';
}
let totalProviderCalls = 0;
let stage4RetryCount: 0 | 1 = 0;
let capExceeded = false;

function endpointFrom(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Provider base URL protocol must be HTTP(S).');
  }
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) {
    if (!path) path = '/v1';
    path += '/chat/completions';
  }
  url.pathname = path;
  return url.toString();
}

function redact(value: string, apiKey: string): string {
  let safe = apiKey ? value.split(apiKey).join('[REDACTED]') : value;
  return safe
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]');
}

function safeError(error: unknown, apiKey: string): string {
  const message = String((error as Error)?.message ?? error ?? 'Unknown error');
  return redact(message, apiKey).slice(0, 400);
}

async function providerRequest(stage: ProviderStage, prompt: string): Promise<string> {
  if (totalProviderCalls >= HARD_PROVIDER_CALL_CAP) {
    capExceeded = true;
    throw new Error(
      `Global provider-call cap reached (${HARD_PROVIDER_CALL_CAP}); refused ${stage} request.`,
    );
  }

  const apiKey = process.env.FREEMODEL_API_KEY?.trim() ?? '';
  if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');

  // Count immediately before the physical network request; all stages share this counter.
  totalProviderCalls += 1;
  providerCallsByStage[stage] += 1;

  const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();
  const endpoint = endpointFrom(baseUrl);
  const maxTokens = stage === 'stage1_call_a' || stage === 'stage1_call_b' ? 8192 : 16384;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (stage === 'stage1_call_a') stage1CallA.httpStatus = response.status;

  if (!response.ok) {
    // Do not include provider response bodies: they can contain echoed credentials or prompts.
    throw new Error(`Provider HTTP ${response.status} during ${stage}.`);
  }

  const payload: any = await response.json();
  const choice = payload?.choices?.[0];
  if (stage === 'stage1_call_a') {
    stage1CallA.finishReason = typeof choice?.finish_reason === 'string' ? choice.finish_reason : null;
  }
  if (choice?.finish_reason === 'length') {
    throw new Error(`Provider output was truncated during ${stage}.`);
  }
  const content = choice?.message?.content;
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('')
      : '';
  if (stage === 'stage1_call_a') {
    stage1CallA.rawTextLength = text.length;
    stage1CallA.startsWithCharType = classifyDiagnosticChar(text[0]);
    stage1CallA.endsWithCharType = classifyDiagnosticChar(text.length ? text[text.length - 1] : undefined);
  }
  if (!text.trim()) throw new Error(`Provider returned empty content during ${stage}.`);
  return text;
}

async function runStage<T>(name: StageName, action: () => Promise<T>): Promise<T> {
  try {
    const result = await action();
    stages[name] = { status: 'PASS' };
    return result;
  } catch (error) {
    if (name === 'stage1' && error instanceof Error && /Stage 1 Call A returned broken JSON\./.test(error.message)) {
      const cause = error.cause;
      if (cause instanceof Error) {
        stage1CallA.parseErrorMessage = safeJsonParseErrorMessage(cause.message);
        const position = cause.message.match(/position\s+(\d+)/i);
        stage1CallA.parseErrorPosition = position ? Number(position[1]) : null;
      }
    }
    stages[name] = { status: 'FAIL', error: safeError(error, process.env.FREEMODEL_API_KEY ?? '') };
    throw new Error(`${name} failed: ${stages[name].error}`);
  }
}

function sanitizeArtifactValue(value: unknown, apiKey: string): unknown {
  if (typeof value === 'string') return redact(value, apiKey);
  if (Array.isArray(value)) return value.map(item => sanitizeArtifactValue(item, apiKey));
  if (value && typeof value === 'object') {
    const safe: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (/(?:api.?key|authorization|auth.?header|headers?|cookie|token|secret|password|credential|private.?key|session|jwt)/i.test(key)) continue;
      safe[key] = sanitizeArtifactValue(item, apiKey);
    }
    return safe;
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

async function saveSummary(summary: SafeSummary): Promise<void> {
  await mkdir('artifacts', { recursive: true });
  await writeFile(ARTIFACT_PATH, JSON.stringify(summary, null, 2) + '\n', 'utf8');
}

async function saveOutputs(outputs: unknown, apiKey: string): Promise<void> {
  await mkdir('artifacts', { recursive: true });
  const sanitized = sanitizeArtifactValue(outputs, apiKey);
  await writeFile(OUTPUT_ARTIFACT_PATH, JSON.stringify(sanitized, null, 2) + '\n', 'utf8');
}

async function main(): Promise<void> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  let sceneCount = 0;
  let shotCount = 0;
  let status: SafeSummary['status'] = 'FAIL';
  const stageOutputs: Record<string, unknown> = {};
  let originProbe: SafeSummary['originProbe'] = {
    attempted: false,
    reachable: false,
    httpStatus: null,
    error: null,
    targetOrigin: null,
  };

  try {
    const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();
    const parsedBaseUrl = new URL(baseUrl);
    if (parsedBaseUrl.protocol !== 'https:' && parsedBaseUrl.protocol !== 'http:') {
      throw new Error('Provider base URL protocol must be HTTP(S).');
    }
    const targetOrigin = parsedBaseUrl.origin;
    console.log('[STORY_PIPELINE_S1_S5_ORIGIN] ' + JSON.stringify({ targetOrigin }));
    try {
      const probeResponse = await fetch(targetOrigin, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      originProbe = {
        attempted: true,
        reachable: probeResponse.status === 200,
        httpStatus: probeResponse.status,
        error: null,
        targetOrigin,
      };
      if (probeResponse.status !== 200) {
        throw new Error(`Provider origin probe returned HTTP ${probeResponse.status}.`);
      }
    } catch (probeError) {
      const message = safeError(probeError, process.env.FREEMODEL_API_KEY ?? '');
      originProbe = {
        attempted: true,
        reachable: false,
        httpStatus: originProbe.httpStatus,
        error: message,
        targetOrigin,
      };
      throw new Error(`Provider origin probe failed: ${message}`);
    }

    const stage1 = await runStage('stage1', async () => {
      const avoidRecent = { titles: [], names: [], motifs: [] };
      const hooks = await generateStage1Hooks(
        { target_chapters: TARGET_CHAPTERS, avoid_recent: avoidRecent },
        prompt => providerRequest('stage1_call_a', prompt),
      );
      const selection = selectStage1Hook(hooks, avoidRecent);
      const idea = await expandStage1Hook(
        selection.selectedHook,
        prompt => providerRequest('stage1_call_b', prompt),
        TARGET_CHAPTERS,
      );
      const hookWarnings = (hooks as typeof hooks & { warnings?: string[] }).warnings ?? [];
      return { hooks, hookWarnings, idea, protagonistName: selection.selectedHook.protagonist_name };
    });
    stageOutputs.stage1 = { hooks: stage1.hooks, idea: stage1.idea };
    warnings.push(...stage1.hookWarnings);

    const stage2 = await runStage('stage2', async () => {
      const input: Stage2OutlineInput = {
        idea: stage1.idea,
        protagonist_name: stage1.protagonistName,
        target_chapters: TARGET_CHAPTERS,
        visual_style_id: VISUAL_STYLE_ID,
      };
      const raw = await providerRequest('stage2', buildStage2OutlinePrompt(input));
      const draft = validateStage2OutlineJson(raw, TARGET_CHAPTERS, stage1.protagonistName);
      const outline = enrichStage2Outline(draft, input.visual_style_id);
      warnings.push(...outline.warnings.map(item => item.message));
      const chapter = outline.chapters.find(item => item.ch === CHAPTER_NUMBER);
      if (!chapter) throw new Error('Stage 2 output did not contain Chapter 1.');
      return { outline, chapter };
    });
    stageOutputs.stage2 = { outline: stage2.outline, chapter1: stage2.chapter };

    const stage3 = await runStage('stage3', async () => {
      const storyContext: Stage3StoryContext = {
        title: stage1.idea.title,
        genre_tone: stage1.idea.genre_tone,
        visualStyleId: VISUAL_STYLE_ID,
      };
      const outlineForStage3: Stage2OutlineForStage3 = {
        world_rule: [...stage2.outline.world_rule],
        characters: stage2.outline.characters.map(({ id, name, role }) => ({ id, name, role })),
        locations: stage2.outline.locations.map(({ id, name }) => ({ id, name })),
      };
      const chapter = stage2.chapter as Stage2ChapterForStage3;
      const characterNames = Object.fromEntries(stage2.outline.characters.map(({ id, name }) => [id, name]));
      const locationNames = Object.fromEntries(stage2.outline.locations.map(({ id, name }) => [id, name]));
      const input = {
        ...mapStage2ChapterToStage3Input(storyContext, chapter, outlineForStage3, null),
        characterNames,
        locationNames,
      };
      const raw = await providerRequest('stage3_ch1', buildStage3ChapterBeatsPrompt(input));
      const validation = validateStage3ChapterBeatsJson(raw, input);
      if (!validation.success) {
        throw new Error(validation.diagnostics.map(item => `${item.code}: ${item.message}`).join('; '));
      }
      return { input, chapter: validation.data };
    });
    stageOutputs.stage3 = { chapter1Beats: stage3.chapter };

    const stage4 = await runStage('stage4', async () => {
      const input = mapStage3ChapterToStage4Input(
        { chapterNumber: CHAPTER_NUMBER, beats: stage3.chapter.beats },
        stage2.outline,
        null,
      );
      const prompt = buildStage4ChapterBlueprintPrompt(input);
      let raw = await providerRequest('stage4_ch1', prompt);
      let validation = validateStage4ChapterBlueprintJson(raw, input);
      if (!validation.success && stage4RetryCount === 0 && totalProviderCalls < HARD_PROVIDER_CALL_CAP) {
        stage4RetryCount = 1;
        const diagnosticFeedback = validation.diagnostics
          .map(item => {
            const code = String(item.code).replace(/[^A-Z0-9_]/g, '').slice(0, 80);
            const message = redact(String(item.message).replace(/[\\r\\n\\t]+/g, ' ').replace(/\\s+/g, ' ').trim(), process.env.FREEMODEL_API_KEY ?? '').slice(0, 240);
            return `${code}: ${message}`;
          })
          .join('\\n');
        const repairPrompt = [
          prompt,
          '',
          'REPAIR REQUIRED: Return a corrected complete Stage 4 JSON object. Preserve the supplied story and canon. Do not invent story facts or dialogue. Every dialogue speakerId must already be present in that scene characterIds and must be an allowed character ID. Do not omit or weaken any required validation constraint.',
          'Validation diagnostics:',
          diagnosticFeedback,
        ].join('\\n');
        raw = await providerRequest('stage4_ch1', repairPrompt);
        validation = validateStage4ChapterBlueprintJson(raw, input);
      }
      if (!validation.success) {
        throw new Error(validation.diagnostics.map(item => `${item.code}: ${item.message}`).join('; '));
      }
      return validation.data;
    });
    stageOutputs.stage4 = { chapter1Blueprint: stage4 };

    const stage5 = await runStage('stage5', async () => {
      const joined = buildStage5SceneInputs(stage2.outline, stage3.chapter, stage4);
      sceneCount = joined.scenes.length;
      if (sceneCount < 1) throw new Error('Stage 5 join produced no scenes.');
      const shots = await generateStage5ChapterShots(
        joined,
        prompt => providerRequest('stage5', prompt),
      );
      shotCount = shots.shots.length;
      warnings.push(...joined.warnings, ...shots.warnings);
      return shots;
    });
    stageOutputs.stage5 = { chapter1Shots: stage5.shots };

    status = 'PASS';
  } catch (error) {
    if (capExceeded) {
      warnings.push(`HARD_CAP_ABORT: refused provider request after ${HARD_PROVIDER_CALL_CAP} calls.`);
    } else {
      warnings.push(safeError(error, process.env.FREEMODEL_API_KEY ?? ''));
    }
  } finally {
    const completedAt = new Date().toISOString();
    const summary: SafeSummary = {
      status,
      stage1CallA: { ...stage1CallA },
      chapterNumber: CHAPTER_NUMBER,
      hardCap: HARD_PROVIDER_CALL_CAP,
      totalProviderCalls,
      stage4RetryCount,
      providerCallsByStage: { ...providerCallsByStage },
      stages: { ...stages },
      sceneCount,
      shotCount,
      warnings: [...new Set(warnings)],
      elapsedMs: Date.now() - started,
      startedAt,
      completedAt,
      originProbe: { ...originProbe },
    };
    try {
      await saveSummary(summary);
      await saveOutputs({ chapterNumber: CHAPTER_NUMBER, ...stageOutputs, warnings: [...new Set(warnings)] }, process.env.FREEMODEL_API_KEY ?? '');
      console.log(`[STORY_PIPELINE_S1_S5_SUMMARY] ${ARTIFACT_PATH}`);
      console.log(`[STORY_PIPELINE_S1_S5_OUTPUTS] ${OUTPUT_ARTIFACT_PATH}`);
      console.log('[STORY_PIPELINE_S1_S5_RESULT] ' + JSON.stringify(summary));
      const stepSummary = process.env.GITHUB_STEP_SUMMARY;
      if (stepSummary) {
        const { appendFile } = await import('node:fs/promises');
        await appendFile(stepSummary, [
          '## Connected Stage 1–5 Chapter 1 E2E',
          '',
          `- Result: **${summary.status}**`,
          `- Provider calls: ${summary.totalProviderCalls}/${summary.hardCap}`,
          `- Stage results: ${Object.entries(summary.stages).map(([key, value]) => `${key}=${value.status}`).join(', ')}`,
          `- Scenes / shots: ${summary.sceneCount} / ${summary.shotCount}`,
          `- Elapsed: ${summary.elapsedMs} ms`,
          '',
        ].join('\n') + '\n', 'utf8');
      }
    } catch {
      console.error('[STORY_PIPELINE_S1_S5_SUMMARY_SAVE_FAILED]');
      process.exitCode = 1;
    }
  }

  if (status !== 'PASS') process.exitCode = 1;
}

if (import.meta.main) void main();
