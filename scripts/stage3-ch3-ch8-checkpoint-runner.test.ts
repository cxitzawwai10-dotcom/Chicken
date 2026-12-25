import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  createSeedCheckpoint,
  MAX_TOKENS_PER_CHAPTER,
  runStage3Checkpoint,
  type ChapterProviderResult,
} from './stage3-ch3-ch8-checkpoint-runner.ts';

function makeSeed() {
  const chapters = Array.from({ length: 8 }, (_, index) => ({
    ch: index + 1,
    title: 'Chapter ' + (index + 1),
    summary: 'Summary ' + (index + 1),
    turn: 'Turn ' + (index + 1),
    chars: ['Khin Maung'],
    loc: index === 2 || index === 6 ? 'The Iron-and-Glass Conservatory' : 'Drafting Room',
  }));
  return {
    validated: {
      stage1Idea: { title: 'The Glasshouse Map', genre_tone: 'Noir mystery' },
      stage2Outline: {
        world_rule: ['The conservatory roof state changes only through described work or weather.'],
        characters: [{ id: 'CHR_01', name: 'Khin Maung', role: 'surveyor' }],
        locations: [
          { id: 'LOC_02', name: 'Drafting Room' },
          { id: 'LOC_03', name: 'The Iron-and-Glass Conservatory' },
        ],
        chapters,
      },
      stage3Chapter1: { beats: Array.from({ length: 11 }, (_, i) => beat(1, i + 1)) },
      stage3Chapter2: { beats: Array.from({ length: 12 }, (_, i) => beat(2, i + 1)) },
    },
    calls: [
      { stage: 'stage3_chapter_1', finishReason: 'stop', usage: { total_tokens: 10 }, latencyMs: 11 },
      { stage: 'stage3_chapter_2', finishReason: 'stop', usage: { total_tokens: 20 }, latencyMs: 22 },
    ],
  };
}

function beat(chapter: number, index: number, locationId = chapter === 3 || chapter === 7 ? 'LOC_03' : 'LOC_02') {
  return {
    beatId: 'CH' + chapter + '_B' + String(index).padStart(2, '0'),
    locationId,
    characterIds: ['CHR_01'],
    visualAction: 'Action ' + index,
    soundCue: 'Sound ' + index,
    dialogueOrConflict: 'Conflict ' + index,
  };
}

function response(chapter: number, finishReason = 'stop', locationId?: string): ChapterProviderResult {
  return {
    content: JSON.stringify({ beats: Array.from({ length: 8 }, (_, i) => beat(chapter, i + 1, locationId)) }),
    finishReason,
    usage: { prompt_tokens: 100, completion_tokens: 200, total_tokens: 300 },
    latencyMs: 123,
  };
}

test('seed checkpoint preserves the original 11 and 12 beats and initializes chapters 3-8', async () => {
  const seed = makeSeed();
  const checkpoint = createSeedCheckpoint(seed, 50856443036, 'seed.json');
  assert.equal(checkpoint.chapters['1'].beats.length, 11);
  assert.equal(checkpoint.chapters['2'].beats.length, 12);
  assert.equal(checkpoint.chapters['1'].status, 'done');
  assert.equal(checkpoint.chapters['2'].status, 'done');
  for (let chapter = 3; chapter <= 8; chapter += 1) {
    assert.equal(checkpoint.chapters[String(chapter)].status, 'pending');
  }
  assert.equal(MAX_TOKENS_PER_CHAPTER, 16_384);

  const workflow = await readFile(new URL('../.github/workflows/stage3-ch3-ch8-checkpoint.yml', import.meta.url), 'utf8');
  assert.match(workflow, /path: artifacts\/seed/);
  assert.match(workflow, /path: artifacts\/prior-checkpoint/);
  assert.match(workflow, /STAGE3_SEED_ARTIFACT: artifacts\/seed\/story-s1-s3-output\.json/);
  assert.match(workflow, /STAGE3_CHECKPOINT_PATH: artifacts\/checkpoint\/stage3-ch3-ch8-checkpoint\.json/);
  assert.match(workflow, /prior checkpoint artifact contains no JSON file/);
  assert.match(workflow, /cp "\$\{checkpoint_files\[0\]\}" "\$STAGE3_CHECKPOINT_PATH"/);
});

test('one provider call generates one chapter and checkpoint saves validated ending state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    const seed = makeSeed();
    const prompts: Array<{ prompt: string; chapter: number }> = [];
    const checkpoint = await runStage3Checkpoint({
      seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 1,
      callChapter: async (prompt, chapter) => {
        prompts.push({ prompt, chapter });
        return response(chapter);
      },
    });
    assert.equal(prompts.length, 1);
    assert.equal(prompts[0].chapter, 3);
    assert.match(prompts[0].prompt, /active dismantling is happening now/);
    assert.equal(checkpoint.chapters['3'].status, 'done');
    assert.equal(checkpoint.chapters['3'].beats.length, 8);
    assert.ok(checkpoint.chapters['3'].ending_state);
    const persisted = JSON.parse(await readFile(checkpointPath, 'utf8'));
    assert.equal(persisted.chapters['3'].status, 'done');
    assert.equal(persisted.chapters['2'].beats.length, 12);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('non-stop finishReason stops immediately and leaves prior completed chapters intact', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    let calls = 0;
    const checkpoint = await runStage3Checkpoint({
      seed: makeSeed(), seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 3,
      callChapter: async (_prompt, chapter) => { calls += 1; return response(chapter, 'length'); },
    });
    assert.equal(calls, 1);
    assert.equal(checkpoint.chapters['3'].status, 'failed');
    assert.match(checkpoint.chapters['3'].diagnostics[0], /finishReason/);
    assert.equal(checkpoint.chapters['1'].beats.length, 11);
    assert.equal(checkpoint.chapters['2'].beats.length, 12);
    assert.equal(checkpoint.chapters['4'].status, 'pending');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('unknown location IDs fail validation without replacing seeded checkpoint content', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    let calls = 0;
    const checkpoint = await runStage3Checkpoint({
      seed: makeSeed(), seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 2,
      callChapter: async (_prompt, chapter) => { calls += 1; return response(chapter, 'stop', 'LOC_99'); },
    });
    assert.equal(calls, 1);
    assert.equal(checkpoint.chapters['3'].status, 'failed');
    assert.match(checkpoint.chapters['3'].diagnostics.join(' '), /UNKNOWN_LOCATION/);
    assert.equal(checkpoint.chapters['3'].beats.length, 0);
    assert.equal(checkpoint.chapters['2'].beats.length, 12);
    assert.equal(checkpoint.chapters['4'].status, 'pending');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('resume requires the previous chapter ending and skips completed chapters', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    const seed = makeSeed();
    let calls = 0;
    await runStage3Checkpoint({
      seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 1,
      callChapter: async (_prompt, chapter) => { calls += 1; return response(chapter); },
    });
    const resumed = await runStage3Checkpoint({
      seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 1,
      callChapter: async (_prompt, chapter) => { calls += 1; return response(chapter); },
    });
    assert.equal(calls, 2);
    assert.equal(resumed.chapters['3'].status, 'done');
    assert.equal(resumed.chapters['4'].status, 'done');
    await assert.rejects(
      runStage3Checkpoint({
        seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath: join(directory, 'fresh.json'),
        resumeFromChapter: 5, maxChaptersThisRun: 1,
        callChapter: async () => response(5),
      }),
      /previous chapter is not completed/,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('unknown character IDs stop the run and preserve the seed chapters', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    const checkpoint = await runStage3Checkpoint({
      seed: makeSeed(), seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 1,
      callChapter: async (_prompt, chapter) => {
        const result = response(chapter);
        const parsed = JSON.parse(result.content);
        parsed.beats[0].characterIds = ['CHR_99'];
        return { ...result, content: JSON.stringify(parsed) };
      },
    });
    assert.equal(checkpoint.chapters['3'].status, 'failed');
    assert.match(checkpoint.chapters['3'].diagnostics.join(' '), /UNKNOWN_CHARACTER/);
    assert.equal(checkpoint.chapters['1'].beats.length, 11);
    assert.equal(checkpoint.chapters['2'].beats.length, 12);
    assert.equal(checkpoint.chapters['3'].beats.length, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('Chapter 7 prompt distinguishes the half-demolished rain state at LOC_03', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'stage3-checkpoint-'));
  const checkpointPath = join(directory, 'checkpoint.json');
  try {
    const seed = makeSeed();
    const prompts: string[] = [];
    await runStage3Checkpoint({
      seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 3, maxChaptersThisRun: 4,
      callChapter: async (prompt, chapter) => { prompts.push(prompt); return response(chapter); },
    });
    await runStage3Checkpoint({
      seed, seedRunId: 50856443036, sourceArtifact: 'seed.json', checkpointPath,
      resumeFromChapter: 7, maxChaptersThisRun: 1,
      callChapter: async (prompt, chapter) => { prompts.push(prompt); return response(chapter); },
    });
    assert.equal(prompts.length, 5);
    assert.match(prompts[4], /already half-demolished/);
    assert.match(prompts[4], /Rain falls through bare iron frames/);
    assert.doesNotMatch(prompts[4], /active dismantling is happening now/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
