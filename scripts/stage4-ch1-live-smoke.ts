import { appendFile, writeFile } from 'node:fs/promises';
import process from 'node:process';
import {
  buildStage4ChapterBlueprintPrompt,
  mapStage3ChapterToStage4Input,
  validateStage4ChapterBlueprintJson,
} from '../src/core/stage4ChapterBlueprintEngine';
import type { Stage3ChapterBeat } from '../src/core/stage3ChapterBeatsEngine';

const model = process.env.STAGE4_MODEL?.trim() || 'gpt-6.2-astra';
const apiKey = process.env.FREEMODEL_API_KEY?.trim() || '';
const baseUrl = (process.env.FREEMODEL_BASE_URL?.trim() || 'https://freemodel.in/v1').replace(/\/+$/, '');
const outputPath = 'stage4-ch1-live-smoke-result.json';
const maxCalls = 2;

const stage2 = {
  world_rule: ['The lighthouse signal is visible only after nightfall.'],
  characters: [
    { id: 'CHR_01', name: 'Aye', role: 'Harbor keeper', visual_lock: 'Short black hair, weathered blue coat', voice_tone: 'Low and measured' },
    { id: 'CHR_02', name: 'Bo', role: 'Aye’s neighbor', visual_lock: 'Close-cropped hair, brown scarf', voice_tone: 'Soft and cautious' },
    { id: 'CHR_03', name: 'Unused', role: 'Passing visitor', visual_lock: 'Grey shirt', voice_tone: 'Bright' },
  ],
  locations: [
    { id: 'LOC_01', name: 'Old Harbor Gate', visual_lock: 'Stone quay and iron harbor gate' },
    { id: 'LOC_02', name: 'Lighthouse Stair', visual_lock: 'Narrow stone stairs inside a white lighthouse' },
  ],
};

const beats: Stage3ChapterBeat[] = [
  { beatId: 'CH1_B01', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02'], visualAction: 'Aye unlocks the iron harbor gate while Bo waits beside the stone quay.', soundCue: 'The iron lock clicks and the gate creaks.', dialogueOrConflict: 'Bo asks whether the lighthouse signal has returned.' },
  { beatId: 'CH1_B02', locationId: 'LOC_01', characterIds: ['CHR_01', 'CHR_02'], visualAction: 'Aye points toward the dark lighthouse and Bo takes the lantern from the gate post.', soundCue: 'Wind moves across the quay; the lantern handle rattles.', dialogueOrConflict: 'Aye tells Bo to keep the lantern steady.' },
  { beatId: 'CH1_B03', locationId: 'LOC_02', characterIds: ['CHR_01', 'CHR_02'], visualAction: 'Aye and Bo climb the lighthouse stairs together, with Bo carrying the lantern.', soundCue: 'Their footsteps echo on the stone steps.', dialogueOrConflict: 'Bo asks if they are too late.' },
  { beatId: 'CH1_B04', locationId: 'LOC_02', characterIds: ['CHR_01'], visualAction: 'Aye reaches the landing and looks toward the unlit signal mechanism.', soundCue: 'The wind whistles through the upper lighthouse window.', dialogueOrConflict: 'Aye says they still have time to light the signal.' },
];

type Usage = { prompt_tokens: number | null; completion_tokens: number | null; total_tokens: number | null };
type RawUsage = Record<string, unknown>;
type Artifact = {
  status: 'success' | 'failed';
  chapterNumber: 1;
  model: string;
  requestCount: number;
  maxCalls: number;
  input: unknown;
  modelOutput: string | null;
  validatedOutput: unknown | null;
  validationErrors: Array<{ code: string; message: string }>;
  tokenUsage: Usage | null;
  rawUsage: RawUsage | null;
  httpStatus: number | null;
  error: string | null;
};

function safeText(value: string): string {
  return apiKey ? value.split(apiKey).join('[REDACTED]') : value;
}

function errorText(error: unknown): string {
  return safeText(error instanceof Error ? error.message : String(error)).slice(0, 1200);
}

function numeric(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

async function writeSummary(artifact: Artifact): Promise<void> {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  const lines = [
    '## Stage 4 Chapter 1 Live Smoke Test',
    '',
    `- Result: **${artifact.status.toUpperCase()}**`,
    `- Model: \`${artifact.model}\``,
    `- Provider calls: ${artifact.requestCount}/${artifact.maxCalls}`,
    `- Chapter: ${artifact.chapterNumber}`,
    `- Validation errors: ${artifact.validationErrors.length}`,
    `- HTTP status: ${artifact.httpStatus ?? 'not received'}`,
    `- Token usage: ${artifact.tokenUsage ? `input ${artifact.tokenUsage.prompt_tokens ?? 'n/a'}, output ${artifact.tokenUsage.completion_tokens ?? 'n/a'}, total ${artifact.tokenUsage.total_tokens ?? 'n/a'}` : 'not returned'}`,
    `- Reasoning tokens: ${artifact.rawUsage?.reasoning_tokens ?? 'not returned'}`,
    `- Cached tokens: ${artifact.rawUsage?.cached_tokens ?? 'not returned'}`,
    artifact.error ? `- Error: ${artifact.error}` : '',
    ...artifact.validationErrors.map((item) => `- ${item.code}: ${item.message}`),
    '',
  ];
  await appendFile(summaryPath, lines.filter(Boolean).join('\n') + '\n', 'utf8');
}

async function saveArtifact(artifact: Artifact): Promise<void> {
  await writeFile(outputPath, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
  await writeSummary(artifact);
}

async function main(): Promise<void> {
  const input = mapStage3ChapterToStage4Input({ chapterNumber: 1, beats }, stage2, null);
  const prompt = buildStage4ChapterBlueprintPrompt(input);
  const artifact: Artifact = {
    status: 'failed',
    chapterNumber: 1,
    model,
    requestCount: 0,
    maxCalls,
    input,
    modelOutput: null,
    validatedOutput: null,
    validationErrors: [],
    tokenUsage: null,
    rawUsage: null,
    httpStatus: null,
    error: null,
  };

  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY repository secret is required.');

    let rawOutput: string | null = null;
    let lastError = '';
    for (let attempt = 1; attempt <= maxCalls; attempt += 1) {
      artifact.requestCount += 1;
      try {
        const response = await fetch(baseUrl + '/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: 'Bearer ' + apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: 'system', content: 'Return strict JSON only. Follow the supplied Stage 4 Chapter Blueprint contract exactly.' },
              { role: 'user', content: prompt },
            ],
            temperature: 0.2,
            max_tokens: 2200,
          }),
          signal: AbortSignal.timeout(90_000),
        });

        artifact.httpStatus = response.status;
        const responseText = await response.text();
        if (response.status === 429 || response.status === 401 || response.status === 403) {
          throw new Error(`TERMINAL_PROVIDER_STATUS: HTTP ${response.status}; aborting without retry.`);
        }
        if (!response.ok) {
          lastError = `Provider HTTP ${response.status}: ${safeText(responseText).slice(0, 700)}`;
          if (response.status >= 500 && attempt < maxCalls) continue;
          throw new Error(lastError);
        }

        const envelope = JSON.parse(responseText) as {
          choices?: Array<{ message?: { content?: unknown } }>;
          usage?: Record<string, unknown> | null;
        };
        const content = envelope.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) {
          throw new Error('Provider returned no textual Stage 4 content.');
        }
        rawOutput = content;
        artifact.rawUsage = envelope.usage ?? null;
        if (envelope.usage) {
          artifact.tokenUsage = {
            prompt_tokens: numeric(envelope.usage.prompt_tokens),
            completion_tokens: numeric(envelope.usage.completion_tokens),
            total_tokens: numeric(envelope.usage.total_tokens),
          };
        }
        break;
      } catch (error) {
        const message = errorText(error);
        if (message.includes('TERMINAL_PROVIDER_STATUS')) throw new Error(message);
        const retryableNetwork = error instanceof TypeError ||
          (error instanceof Error && /timeout|timed out|network|fetch failed|abort/i.test(error.name + ' ' + error.message));
        if (attempt < maxCalls && retryableNetwork) {
          lastError = message;
          continue;
        }
        throw new Error(lastError || message);
      }
    }

    if (rawOutput === null) throw new Error(lastError || 'Provider request ended without a response.');
    artifact.modelOutput = safeText(rawOutput);
    const validation = validateStage4ChapterBlueprintJson(rawOutput, input);
    if (!validation.success) {
      artifact.validationErrors = validation.diagnostics.map((item) => ({ code: item.code, message: safeText(item.message) }));
      throw new Error('Stage 4 output failed validation.');
    }
    artifact.validatedOutput = validation.data;
    artifact.status = 'success';
  } catch (error) {
    artifact.error = errorText(error);
  } finally {
    await saveArtifact(artifact);
  }

  if (artifact.status !== 'success') {
    process.stderr.write('Stage 4 Chapter 1 smoke test failed. See step summary and uploaded JSON artifact.\n');
    process.exitCode = 1;
  } else {
    process.stdout.write(`Stage 4 Chapter 1 smoke test passed; provider calls: ${artifact.requestCount}/${maxCalls}.\n`);
  }
}

await main();
