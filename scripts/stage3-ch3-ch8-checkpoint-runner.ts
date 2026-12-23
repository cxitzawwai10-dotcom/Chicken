import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage2ChapterForStage3,
  type Stage2OutlineForStage3,
  type Stage3ChapterBeat,
  type Stage3StoryContext,
} from '../src/core/stage3ChapterBeatsEngine.ts';

export const MAX_TOKENS_PER_CHAPTER = 16_384;
export const CHAPTERS_TO_RUN = [3, 4, 5, 6, 7, 8] as const;
export type ChapterStatus = 'done' | 'pending' | 'failed';

export interface ChapterCheckpoint {
  status: ChapterStatus;
  beats: Stage3ChapterBeat[];
  ending_state: string | null;
  finishReason: string | null;
  usage: Record<string, unknown> | null;
  latencyMs: number | null;
  diagnostics: string[];
}

export interface Stage3Checkpoint {
  version: 1;
  seedRunId: number;
  sourceArtifact: string;
  storyContext: Stage3StoryContext;
  outline: Stage2OutlineForStage3;
  chapters: Record<string, ChapterCheckpoint>;
  updatedAt: string;
}

interface SeedArtifact {
  validated: {
    stage1Idea: { title: string; genre_tone: string };
    stage2Outline: {
      world_rule: string[];
      characters: Array<{ id: string; name: string; role: string }>;
      locations: Array<{ id: string; name: string }>;
      chapters: Stage2ChapterForStage3[];
    };
    stage3Chapter1: { beats: Stage3ChapterBeat[] };
    stage3Chapter2: { beats: Stage3ChapterBeat[] };
  };
  calls: Array<{ stage: string; finishReason?: string | null; usage?: Record<string, unknown>; latencyMs?: number }>;
}

export interface ChapterProviderResult {
  content: string;
  finishReason: string | null;
  usage: Record<string, unknown> | null;
  latencyMs: number;
}

export interface RunOptions {
  seed: SeedArtifact;
  seedRunId: number;
  sourceArtifact: string;
  checkpointPath: string;
  resumeFromChapter: number;
  maxChaptersThisRun: number;
  callChapter: (prompt: string, chapterNumber: number) => Promise<ChapterProviderResult>;
}

function assertSeed(seed: SeedArtifact): void {
  const validated = seed?.validated;
  if (!validated?.stage1Idea || !validated?.stage2Outline || !Array.isArray(validated.stage2Outline.chapters)) {
    throw new Error('Seed artifact is missing validated Stage 1B or Stage 2 content.');
  }
  if (validated.stage3Chapter1?.beats?.length !== 11 || validated.stage3Chapter2?.beats?.length !== 12) {
    throw new Error('Seed artifact must preserve exactly 11 Chapter 1 beats and 12 Chapter 2 beats.');
  }
  for (const chapterNumber of CHAPTERS_TO_RUN) {
    if (!validated.stage2Outline.chapters.some((chapter) => chapter.ch === chapterNumber)) {
      throw new Error('Seed artifact is missing Stage 2 Chapter ' + chapterNumber + '.');
    }
  }
}

function emptyChapter(): ChapterCheckpoint {
  return { status: 'pending', beats: [], ending_state: null, finishReason: null, usage: null, latencyMs: null, diagnostics: [] };
}

export function createSeedCheckpoint(seed: SeedArtifact, seedRunId: number, sourceArtifact: string): Stage3Checkpoint {
  assertSeed(seed);
  const calls = seed.calls ?? [];
  const seedChapter = (number: 1 | 2, beats: Stage3ChapterBeat[]): ChapterCheckpoint => {
    const call = calls.find((item) => item.stage === 'stage3_chapter_' + number);
    const lastBeat = beats[beats.length - 1];
    return {
      status: 'done',
      beats: structuredClone(beats),
      ending_state: lastBeat ? JSON.stringify(lastBeat) : null,
      finishReason: call?.finishReason ?? null,
      usage: call?.usage ?? null,
      latencyMs: call?.latencyMs ?? null,
      diagnostics: [],
    };
  };
  const outline = seed.validated.stage2Outline;
  return {
    version: 1,
    seedRunId,
    sourceArtifact,
    storyContext: {
      title: seed.validated.stage1Idea.title,
      genre_tone: seed.validated.stage1Idea.genre_tone,
      visualStyleId: 'dark_2d_anime',
    },
    outline: {
      world_rule: [...outline.world_rule],
      characters: outline.characters.map(({ id, name, role }) => ({ id, name, role })),
      locations: outline.locations.map(({ id, name }) => ({ id, name })),
    },
    chapters: {
      '1': seedChapter(1, seed.validated.stage3Chapter1.beats),
      '2': seedChapter(2, seed.validated.stage3Chapter2.beats),
      ...Object.fromEntries(CHAPTERS_TO_RUN.map((number) => [String(number), emptyChapter()])),
    },
    updatedAt: new Date().toISOString(),
  };
}

export function validateCheckpoint(value: unknown, seedRunId: number): Stage3Checkpoint {
  if (!value || typeof value !== 'object') throw new Error('Checkpoint must be a JSON object.');
  const checkpoint = value as Stage3Checkpoint;
  if (checkpoint.version !== 1 || checkpoint.seedRunId !== seedRunId || !checkpoint.chapters || !checkpoint.outline) {
    throw new Error('Checkpoint version, seed run, or required data does not match the selected seed artifact.');
  }
  for (let chapter = 1; chapter <= 8; chapter += 1) {
    const entry = checkpoint.chapters[String(chapter)];
    if (!entry || !['done', 'pending', 'failed'].includes(entry.status) || !Array.isArray(entry.beats)) {
      throw new Error('Checkpoint has an invalid chapter entry: ' + chapter + '.');
    }
    if (entry.status === 'done' && (!entry.beats.length || !entry.ending_state)) {
      throw new Error('Completed chapter ' + chapter + ' is missing beats or ending_state.');
    }
  }
  return checkpoint;
}

export async function saveCheckpointAtomic(path: string, checkpoint: Stage3Checkpoint): Promise<void> {
  await mkdir(path.slice(0, Math.max(path.lastIndexOf('/'), 0)) || '.', { recursive: true });
  const temporaryPath = path + '.tmp';
  await writeFile(temporaryPath, JSON.stringify({ ...checkpoint, updatedAt: new Date().toISOString() }, null, 2) + '\n', 'utf8');
  await rename(temporaryPath, path);
}

export async function runStage3Checkpoint(options: RunOptions): Promise<Stage3Checkpoint> {
  const { seed, seedRunId, sourceArtifact, checkpointPath, resumeFromChapter, maxChaptersThisRun, callChapter } = options;
  assertSeed(seed);
  if (!Number.isInteger(resumeFromChapter) || resumeFromChapter < 3 || resumeFromChapter > 8) {
    throw new Error('resumeFromChapter must be an integer from 3 through 8.');
  }
  if (!Number.isInteger(maxChaptersThisRun) || maxChaptersThisRun < 1 || maxChaptersThisRun > 6) {
    throw new Error('maxChaptersThisRun must be an integer from 1 through 6.');
  }

  let checkpoint: Stage3Checkpoint;
  try {
    checkpoint = validateCheckpoint(JSON.parse(await readFile(checkpointPath, 'utf8')), seedRunId);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    checkpoint = createSeedCheckpoint(seed, seedRunId, sourceArtifact);
    await saveCheckpointAtomic(checkpointPath, checkpoint);
  }

  if (resumeFromChapter > 3 && checkpoint.chapters[String(resumeFromChapter - 1)]?.status !== 'done') {
    throw new Error('Cannot resume Chapter ' + resumeFromChapter + ': previous chapter is not completed in the checkpoint.');
  }

  let completedThisRun = 0;
  for (let chapterNumber = resumeFromChapter; chapterNumber <= 8 && completedThisRun < maxChaptersThisRun; chapterNumber += 1) {
    const current = checkpoint.chapters[String(chapterNumber)];
    if (current.status === 'done') continue;

    const previous = checkpoint.chapters[String(chapterNumber - 1)];
    if (previous?.status !== 'done' || !previous.ending_state) {
      throw new Error('Chapter ' + chapterNumber + ' requires a completed previous chapter ending_state.');
    }
    const chapter = seed.validated.stage2Outline.chapters.find((item) => item.ch === chapterNumber);
    if (!chapter) throw new Error('Stage 2 Chapter ' + chapterNumber + ' is missing.');

    current.status = 'pending';
    current.diagnostics = [];
    const input = {
      ...mapStage2ChapterToStage3Input(checkpoint.storyContext, chapter, checkpoint.outline, previous.ending_state),
      characterNames: Object.fromEntries(checkpoint.outline.characters.map(({ id, name }) => [id, name])),
      locationNames: Object.fromEntries(checkpoint.outline.locations.map(({ id, name }) => [id, name])),
    };
    let provider: ChapterProviderResult;
    try {
      const basePrompt = buildStage3ChapterBeatsPrompt(input);
      const locationStateNote = chapterNumber === 3
        ? 'LOC_03 state note for Chapter 3: active dismantling is happening now. The crew is actively stripping the east bay overhead; loose iron sheets and crates are being moved during this chapter. Do not depict the conservatory as already half-demolished or as the Chapter 7 rain-soaked ruin.'
        : chapterNumber === 7
          ? 'LOC_03 state note for Chapter 7: the conservatory is already half-demolished. Rain falls through bare iron frames during the storm-lantern reconstruction. Do not reset the location to Chapter 3 active dismantling or an intact roof.'
          : '';
      provider = await callChapter([basePrompt, locationStateNote].filter(Boolean).join('\n\n'), chapterNumber);
      current.finishReason = provider.finishReason;
      current.usage = provider.usage;
      current.latencyMs = provider.latencyMs;

      if (provider.finishReason !== 'stop') {
        current.status = 'failed';
        current.diagnostics = ['STOPPED: finishReason must equal "stop"; received ' + String(provider.finishReason) + '.'];
        await saveCheckpointAtomic(checkpointPath, checkpoint);
        break;
      }

      const validation = validateStage3ChapterBeatsJson(provider.content, input);
      if (!validation.success) {
        current.status = 'failed';
        current.diagnostics = validation.diagnostics.map((item) => item.code + ': ' + item.message);
        await saveCheckpointAtomic(checkpointPath, checkpoint);
        break;
      }

      current.status = 'done';
      current.beats = validation.data.beats;
      current.ending_state = JSON.stringify(validation.data.beats[validation.data.beats.length - 1]);
      current.diagnostics = [];
      await saveCheckpointAtomic(checkpointPath, checkpoint);
      completedThisRun += 1;
    } catch (error) {
      current.status = 'failed';
      current.diagnostics = [String((error as Error)?.message ?? error).slice(0, 1200)];
      await saveCheckpointAtomic(checkpointPath, checkpoint);
      break;
    }
  }
  return checkpoint;
}

function endpointFrom(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Provider base URL protocol is invalid.');
  let path = url.pathname.replace(/\/+$/, '');
  if (!path.endsWith('/chat/completions')) path = (path || '/v1') + '/chat/completions';
  url.pathname = path;
  return url.toString();
}

async function main(): Promise<void> {
  const seedPath = process.env.STAGE3_SEED_ARTIFACT || 'artifacts/story-s1-s3-output.json';
  const checkpointPath = process.env.STAGE3_CHECKPOINT_PATH || 'artifacts/stage3-ch3-ch8-checkpoint.json';
  const seedRunId = Number(process.env.STAGE3_SEED_RUN_ID || '50856443036');
  const resumeFromChapter = Number(process.env.STAGE3_RESUME_FROM_CHAPTER || '3');
  const maxChaptersThisRun = Number(process.env.STAGE3_MAX_CHAPTERS_THIS_RUN || '1');
  const model = process.env.STAGE3_MODEL?.trim() || 'claude-haiku-5.5';
  const apiKey = process.env.FREEMODEL_API_KEY || '';
  const baseUrl = process.env.FREEMODEL_BASE_URL || 'https://freemodel.in/v1';
  const seed = JSON.parse(await readFile(seedPath, 'utf8')) as SeedArtifact;
  let physicalApiCalls = 0;

  const checkpoint = await runStage3Checkpoint({
    seed, seedRunId, sourceArtifact: seedPath, checkpointPath, resumeFromChapter, maxChaptersThisRun,
    callChapter: async (prompt) => {
      if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');
      if (physicalApiCalls >= maxChaptersThisRun) throw new Error('Per-run API call cap reached before provider call.');
      physicalApiCalls += 1;
      const started = Date.now();
      const response = await fetch(endpointFrom(baseUrl), {
        method: 'POST',
        headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: MAX_TOKENS_PER_CHAPTER, messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(300_000),
      });
      const responseText = await response.text();
      if (!response.ok) {
        let message = responseText;
        try { const parsed = JSON.parse(responseText); message = String(parsed?.error?.message ?? parsed?.message ?? responseText); } catch {}
        if (apiKey) message = message.split(apiKey).join('[REDACTED]');
        message = message.replace(/Bearer\\s+[^\\s,;]+/gi, 'Bearer [REDACTED]');
        throw new Error('Provider HTTP ' + response.status + ': ' + message.slice(0, 1000));
      }
      const payload = JSON.parse(responseText);
      const choice = payload?.choices?.[0];
      const usage = payload?.usage && typeof payload.usage === 'object' ? payload.usage : null;
      const messageContent = choice?.message?.content;
      const content = typeof messageContent === 'string'
        ? messageContent
        : Array.isArray(messageContent)
          ? messageContent.map((part: { text?: string }) => part?.text ?? '').join('')
          : '';
      return {
        content,
        finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
        usage,
        latencyMs: Date.now() - started,
      };
    },
  });

  const done = CHAPTERS_TO_RUN.every((number) => checkpoint.chapters[String(number)].status === 'done');
  console.log('[STAGE3_CHECKPOINT_RESULT]', JSON.stringify({
    status: done ? 'PASS' : 'INCOMPLETE',
    physicalApiCalls,
    maxTokensPerChapter: MAX_TOKENS_PER_CHAPTER,
    chapters: Object.fromEntries(CHAPTERS_TO_RUN.map((number) => [number, checkpoint.chapters[String(number)]])),
  }, null, 2));
  if (!done && CHAPTERS_TO_RUN.some((number) => checkpoint.chapters[String(number)].status === 'failed')) process.exitCode = 1;
}

if (import.meta.main) void main();
