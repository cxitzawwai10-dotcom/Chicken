import { mkdir, writeFile } from 'node:fs/promises';
import process from 'node:process';
import type { Stage2Outline } from '../src/core/stage2OutlineEngine.ts';
import type { Stage3ChapterBeatsResult } from '../src/core/stage3ChapterBeatsEngine.ts';
import type { Stage4ChapterBlueprint } from '../src/core/stage4ChapterBlueprintEngine.ts';
import {
  buildStage5SceneInputs,
  generateStage5ChapterShots,
  validateStage5SceneJson,
} from '../src/core/stage5ShotPromptEngine.ts';

const HARD_PROVIDER_CALL_CAP = 1;
const MODEL = process.env.STORY_PIPELINE_MODEL?.trim() || 'gpt-6-luna';
const REQUEST_TIMEOUT_MS = 180_000;
const ARTIFACT_PATH = 'artifacts/stage5-dialogue-smoke.json';

const approvedStage2: Stage2Outline = {
  ending_direction: 'The conservatory roof remains unstable; the two characters move away from the cracked glass.',
  world_rule: ['The conservatory roof is ordinary glass and can crack under physical stress.'],
  characters: [
    {
      id: 'CHR_01',
      name: 'May',
      role: 'maintenance lead',
      visual_lock: 'Adult woman with short black hair, a dark green work jacket, and a small silver ear stud.',
      voice_tone: 'Mid-range pitch, clear warm timbre, natural Burmese accent.',
    },
    {
      id: 'CHR_02',
      name: 'Ko Aung',
      role: 'assistant',
      visual_lock: 'Adult man with close-cropped black hair, a charcoal work shirt, and a narrow scar over the left eyebrow.',
      voice_tone: 'Low-mid pitch, slightly rough timbre, natural Burmese accent.',
    },
  ],
  locations: [
    {
      id: 'LOC_01',
      name: 'Orchid Conservatory Roof',
      visual_lock: 'A sloped glass roof above orchid benches, with a visible hairline crack near the maintenance walkway.',
    },
  ],
  chapters: [
    {
      ch: 1,
      title: 'The Cracking Roof',
      summary: 'May and Ko Aung respond to a spreading crack above the orchid conservatory.',
      turn: 'The crack spreads and forces them to retreat.',
      chars: ['May', 'Ko Aung'],
      loc: 'Orchid Conservatory Roof',
    },
  ],
  visual_style: 'Grounded cinematic realism with restrained natural light and visible glass texture.',
  warnings: [],
};

const approvedStage3: Stage3ChapterBeatsResult = {
  chapterNumber: 1,
  beats: [
    {
      beatId: 'CH1_B01',
      locationId: 'LOC_01',
      characterIds: ['CHR_01', 'CHR_02'],
      visualAction: 'May signals Ko Aung to retreat from the hairline crack as the glass begins to flex.',
      soundCue: 'A thin glass creak rises above the conservatory ambience.',
      dialogueOrConflict: 'May gives a calm instruction; Ko Aung urgently warns that the crack is spreading.',
    },
  ],
};

const approvedStage4: Stage4ChapterBlueprint = {
  chapterNumber: 1,
  state_in: 'May and Ko Aung stand on the conservatory maintenance walkway beside the hairline roof crack.',
  scenes: [
    {
      id: 'S01',
      locationId: 'LOC_01',
      characterIds: ['CHR_01', 'CHR_02'],
      action: 'May raises one open hand to guide Ko Aung backward while both keep their footing on the maintenance walkway; the hairline crack visibly lengthens above them.',
      dialogue: [
        {
          speakerId: 'CHR_01',
          line: 'အေးအေးဆေးဆေး နောက်ဆုတ်ပါ။',
          tone: 'calm',
        },
        {
          speakerId: 'CHR_02',
          line: 'အခုချက်ချင်း နောက်ဆုတ်ပါ၊ မှန်ကွဲတော့မယ်။',
          tone: 'urgent',
        },
      ],
      props: [],
      sourceBeatIds: ['CH1_B01'],
    },
  ],
  state_out: 'May and Ko Aung have begun retreating along the same maintenance walkway as the roof crack spreads.',
};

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
  return (apiKey ? value.split(apiKey).join('[REDACTED]') : value)
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/(["']?(?:api[_-]?key|authorization|access[_-]?token)["']?\s*[:=]\s*["']?)[^"'\s,}]+/gi, '$1[REDACTED]')
    .replace(/\b(?:sk|fm|key|api)[-_][A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]');
}

async function main(): Promise<void> {
  const apiKey = process.env.FREEMODEL_API_KEY?.trim() ?? '';
  let physicalRequestCount = 0;
  let providerCallbackInvocations = 0;
  let rawResponse: string | null = null;
  let parsedShots: unknown[] = [];
  let validatorResult: unknown = null;
  let toneMatchCheck: Record<string, unknown> = {
    success: false,
    reason: 'Not evaluated before provider response.',
    expected: approvedStage4.scenes[0].dialogue,
    actual: [],
  };
  let generatedChapter: unknown = null;
  let failure: string | null = null;
  let status: 'PASS' | 'FAIL' = 'FAIL';

  const baseUrlSecretSet = process.env.FREEMODEL_BASE_URL_SECRET_SET === 'true';
  let targetOrigin: string | null = null;
  let originProbe: {
    attempted: boolean;
    reachable: boolean;
    httpStatus: number | null;
    error: string | null;
  } = {
    attempted: false,
    reachable: false,
    httpStatus: null,
    error: null,
  };

  const joined = buildStage5SceneInputs(approvedStage2, approvedStage3, approvedStage4);
  if (joined.scenes.length !== 1) throw new Error('Smoke fixture must join to exactly one Stage 4 scene.');
  const promptInput = {
    scene: joined.scenes[0],
    previousSceneEndState: joined.state_in,
    firstShotNumber: 1,
  };

  const cappedProvider = async (prompt: string): Promise<string> => {
    providerCallbackInvocations += 1;
    if (physicalRequestCount >= HARD_PROVIDER_CALL_CAP) {
      throw new Error('HARD_CAP_REFUSED: second provider callback blocked before network access.');
    }
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');

    // Increment immediately before the sole physical network request.
    physicalRequestCount += 1;
    const response = await fetch(endpointFrom(
      (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim(),
    ), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 8192,
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) throw new Error(`Provider HTTP ${response.status}; response body intentionally omitted.`);
    const payload: any = await response.json();
    if (payload?.choices?.[0]?.finish_reason === 'length') {
      throw new Error('Provider output was truncated.');
    }
    const content = payload?.choices?.[0]?.message?.content;
    const text = typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part: any) => typeof part?.text === 'string' ? part.text : '').join('')
        : '';
    if (!text.trim()) throw new Error('Provider returned empty content.');
    rawResponse = redact(text, apiKey);
    return rawResponse;
  };

  try {
    const baseUrl = (process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1').trim();
    const parsedBaseUrl = new URL(baseUrl);
    if (parsedBaseUrl.protocol !== 'https:' && parsedBaseUrl.protocol !== 'http:') {
      throw new Error('Provider base URL protocol must be HTTP(S).');
    }
    targetOrigin = parsedBaseUrl.origin;
    console.log('[STAGE5_DIALOGUE_SMOKE_ORIGIN] ' + JSON.stringify({
      freemodelBaseUrlSecretSet: baseUrlSecretSet,
      targetOrigin,
    }));

    try {
      const probeResponse = await fetch(targetOrigin, {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      });
      originProbe = {
        attempted: true,
        reachable: true,
        httpStatus: probeResponse.status,
        error: null,
      };
    } catch (probeError) {
      const probeMessage = redact(String((probeError as Error)?.message ?? probeError), apiKey).slice(0, 500);
      originProbe = {
        attempted: true,
        reachable: false,
        httpStatus: null,
        error: probeMessage,
      };
      throw new Error(`Provider origin probe failed: ${probeMessage}`);
    }

    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
    generatedChapter = await generateStage5ChapterShots(joined, cappedProvider);
    const validation = validateStage5SceneJson(rawResponse ?? '', promptInput);
    validatorResult = validation;
    parsedShots = validation.success ? validation.shots : [];

    const expected = approvedStage4.scenes[0].dialogue;
    const actual = validation.success
      ? validation.shots.flatMap(shot => shot.dialogue)
      : [];
    const perLine = expected.map(expectedLine => {
      const actualLine = actual.find(line =>
        line.speakerId === expectedLine.speakerId && line.line === expectedLine.line,
      );
      return {
        speakerId: expectedLine.speakerId,
        line: expectedLine.line,
        expectedTone: expectedLine.tone,
        actualTone: actualLine?.tone ?? null,
        exactMatch: actualLine?.tone === expectedLine.tone,
      };
    });
    toneMatchCheck = {
      success: perLine.length === 2 && perLine.every(line => line.exactMatch),
      comparison: 'Exact string equality: generated dialogue tone === approved Stage 4 dialogue tone.',
      perLine,
    };
    if (!validation.success) throw new Error(`Stage 5 validator failed: ${validation.error} — ${validation.message}`);
    if (!(toneMatchCheck.success as boolean)) throw new Error('Generated dialogue tones do not exactly match approved Stage 4 tones.');
    status = 'PASS';
  } catch (error) {
    failure = redact(String((error as Error)?.message ?? error), apiKey).slice(0, 500);
    if (rawResponse) {
      const validation = validateStage5SceneJson(rawResponse, promptInput);
      validatorResult = validation;
      parsedShots = validation.success ? validation.shots : [];
      const expected = approvedStage4.scenes[0].dialogue;
      const actual = validation.success ? validation.shots.flatMap(shot => shot.dialogue) : [];
      const perLine = expected.map(expectedLine => {
        const actualLine = actual.find(line =>
          line.speakerId === expectedLine.speakerId && line.line === expectedLine.line,
        );
        return {
          speakerId: expectedLine.speakerId,
          line: expectedLine.line,
          expectedTone: expectedLine.tone,
          actualTone: actualLine?.tone ?? null,
          exactMatch: actualLine?.tone === expectedLine.tone,
        };
      });
      toneMatchCheck = {
        success: perLine.length === 2 && perLine.every(line => line.exactMatch),
        comparison: 'Exact string equality: generated dialogue tone === approved Stage 4 dialogue tone.',
        perLine,
      };
    }
  } finally {
    await mkdir('artifacts', { recursive: true });
    const artifact = {
      status,
      model: MODEL,
      hardProviderCallCap: HARD_PROVIDER_CALL_CAP,
      physicalRequestCount,
      providerCallbackInvocations,
      hardCapEnforced: physicalRequestCount <= HARD_PROVIDER_CALL_CAP,
      freemodelBaseUrlSecretSet: baseUrlSecretSet,
      targetOrigin,
      originProbe,
      approvedStage4Scene: approvedStage4.scenes[0],
      rawResponse,
      parsedShots,
      validatorResult,
      toneMatchCheck,
      generatedChapter,
      failure,
      completedAt: new Date().toISOString(),
    };
    await writeFile(ARTIFACT_PATH, JSON.stringify(artifact, null, 2) + '\n', 'utf8');
    console.log(`[STAGE5_DIALOGUE_SMOKE_ARTIFACT] ${ARTIFACT_PATH}`);
    console.log('[STAGE5_DIALOGUE_SMOKE_RESULT] ' + JSON.stringify({
      status,
      physicalRequestCount,
      providerCallbackInvocations,
      hardProviderCallCap: HARD_PROVIDER_CALL_CAP,
      toneMatch: toneMatchCheck.success,
      failure,
    }));
  }

  if (status !== 'PASS') process.exitCode = 1;
}

if (import.meta.main) void main();
