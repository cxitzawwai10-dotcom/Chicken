import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiKeyPoolManager } from '../../core/ai/apiKeyPoolManager';
import { DirectAiClient, type DirectAiGenerateRequest } from '../../core/ai/DirectAiClient';
import type { AiGenerationResult, ClientGenerationExecutionContext } from '../../core/ai/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { NovelProject, V2PipelineRecord } from '../../core/types';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import type { Stage1Hook, Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2Outline } from '../../core/stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from '../../core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint } from '../../core/stage4ChapterBlueprintEngine';
import type { Stage5ChapterShots } from '../../core/stage5ShotPromptEngine';
import { createV1ByokGenerateRaw, type V1GenerateClient } from './v1ByokGenerateRaw';
import { approveV2StandaloneStage1, approveV2StandaloneStage2, runV2StandaloneChapter, runV2StandaloneStage1, runV2StandaloneStage1FromHook, runV2StandaloneStage1Hooks, runV2StandaloneStage2, type V2StandaloneRunnerDependencies, type V2StandaloneRunnerOptions } from './v2StandaloneRunner';

const idea: Stage1Idea = { title: 'The River Bell', genre_tone: 'Mystery / restrained', setting: 'A river town', hook: 'A bell rings underwater', premise: 'A ferryman traces a vanished bell', stakes: 'The town loses its flood warning.' };
const s2: Stage2Outline = {
 ending_direction: 'The warning system is restored.', world_rule: ['The bell rings before a flood.'],
 characters: [{ id: 'CHR_01', name: 'Min Htet', role: 'protagonist', visual_lock: '...', voice_tone: 'low-mid pitch' }],
 locations: [{ id: 'LOC_01', name: 'River Pier', visual_lock: 'wooden pier' }],
 chapters: [1,2].map(ch => ({ ch, title: `Chapter ${ch}`, summary: 'A chapter summary.', turn: 'A concrete consequence.', chars: ['Min Htet'], loc: 'River Pier' })),
 visual_style: 'Realistic film', warnings: [],
};
const s3: Stage3ChapterBeatsResult = { chapterNumber: 1, beats: [{ beatId: 'CH1_B01', locationId: 'LOC_01', characterIds: ['CHR_01'], visualAction: 'He watches the water.', soundCue: 'Water laps.', dialogueOrConflict: 'He hesitates.' }] };
const s4 = (n: number, prev: string | null): Stage4ChapterBlueprint => ({ chapterNumber: n, state_in: prev ?? 'He arrives at the pier.', state_out: `Chapter ${n} ends at the pier.`, scenes: [{ id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'He listens.', dialogue: [], props: [], sourceBeatIds: [`CH${n}_B01`] }] });
const s5: Stage5ChapterShots = { chapterNumber: 1, visual_lock_block: 'locked', warnings: [], normalizationEvents: [], retryEvents: [], shots: [{ shotId: 'CH1_S01_SH01', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'He listens.', camera: 'slow push-in', dialogue: [], sound_cues: ['water'], duration_sec: 8, scene_end_state: 'He stands at the pier.' }] };

function byok(): StudioByokContext {
 const poolManager = new ApiKeyPoolManager({ provider: 'Gemini', modelId: 'gemini-4-hydrogen', initialKeys: [{
  keyId: 'test-key', userId: 'test-owner', provider: 'Gemini', providerLabel: null, label: 'Test key', maskedApiKey: '••••test', apiBaseUrl: null, connectionStatus: 'connected',
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', lastTestedAt: null,
 }], publishToGlobalStore: false });
 return { keyId: 'test-key', ownerUid: 'test-owner', providerId: 'Gemini', modelId: 'gemini-4-hydrogen', poolManager, publishToGlobalStore: false };
}
function setup() {
 let revision = 0;
 let project = {
  owner_uid: 'test-owner',
  project: { project_id: 'test-project', updated_at: 'test-version-0' },
 } as NovelProject;
 const repo = { getProject: async () => project } as unknown as StorageRepository;
 const saveProjectPatch = (async (_u: string, _id: string, patch: Partial<NovelProject>, _repo: StorageRepository, expectedUpdatedAt?: string) => {
  if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== project.project.updated_at) {
   throw new Error('Project version conflict: a newer project write already won.');
  }
  project = {
   ...project,
   ...patch,
   project: {
    ...project.project,
    ...(patch.project ?? {}),
    updated_at: `test-version-${++revision}`,
   },
  };
  return project;
 }) as V2StandaloneRunnerDependencies['saveProjectPatch'];
 const options: V2StandaloneRunnerOptions = { ownerUid: 'test-owner', projectId: 'test-project', repo, byok: byok(), now: () => '2026-12-26T00:00:00.000Z' };
 return { options, repo, save: saveProjectPatch!, project: () => project };
}
function dependencies(save: NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>, extra: Partial<V2StandaloneRunnerDependencies> = {}): V2StandaloneRunnerDependencies {
 return {
  saveProjectPatch: save, generateRaw: async () => JSON.stringify(idea), stage2: async () => s2,
  stage3: async input => ({ ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: `CH${input.chapter.chapterNumber}_B01` }] }),
  stage4: async input => s4(input.chapterNumber, input.prevStateOut),
  stage5: async (_a, b) => ({ ...s5, chapterNumber: b.chapterNumber, shots: s5.shots.map(x => ({ ...x, shotId: `CH${b.chapterNumber}_S01_SH01` })) }),
  ...extra,
 };
}
function twoSceneBlueprint(chapterNumber: number, previousState: string | null): Stage4ChapterBlueprint {
 const base = s4(chapterNumber, previousState);
 return { ...base, scenes: [
  { id: 'S01', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'First scene action.', dialogue: [], props: [], sourceBeatIds: [`CH${chapterNumber}_B01`] },
  { id: 'S02', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'Second scene action.', dialogue: [], props: [], sourceBeatIds: [`CH${chapterNumber}_B01`] },
 ] };
}
function sceneShotResponse(prompt: string): string {
 const shotId = prompt.match(/Start sequential shot IDs at (SH\\d+)/)?.[1] ?? 'SH01';
 const action = prompt.match(/Scene action: ([^\\n]+)/)?.[1] ?? 'Scene action.';
 const first = action.includes('First');
 return JSON.stringify({ shots: [{
  shotId, locationId: 'LOC_01', characterIds: ['CHR_01'], action,
  camera: 'steady wide shot', dialogue: [], sound_cues: ['River water'], duration_sec: 5,
  scene_end_state: first ? 'First scene ending.' : 'Second scene ending.',
 }] });
}
function sceneEngineDependencies(
 save: NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>,
 generate: (prompt: string) => Promise<string> | string,
 extra: Partial<V2StandaloneRunnerDependencies> = {},
): V2StandaloneRunnerDependencies {
 return dependencies(save, {
  stage4: async input => twoSceneBlueprint(input.chapterNumber, input.prevStateOut),
  stage5: undefined,
  generateRaw: async (stage, prompt) => stage === 5 ? await generate(prompt) : JSON.stringify(idea),
  ...extra,
 });
}
async function gates(x: ReturnType<typeof setup>, d: V2StandaloneRunnerDependencies) {
 await runV2StandaloneStage1(x.options, { idea, targetChapters: 2 }, d);
 await approveV2StandaloneStage1(x.options, d);
 await runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'realistic_film' }, d);
 await approveV2StandaloneStage2(x.options, d);
}


function makeApprovedStage1Pipeline(): V2PipelineRecord {
 return {
  schema_version: 1,
  mode: 'standalone',
  status: 'completed',
  stage1: { ...idea, title: 'Previously approved idea' },
  stage1ApprovedHash: 'previous-approved-hash',
  chapters: [],
  warnings: [],
  keyRotations: [],
  checkpoint: { stage: 1, chapter_number: null, completed_stages: [1], updated_at: 'saved-at' },
  updated_at: 'saved-at',
 } as unknown as V2PipelineRecord;
}
function fiveStage1Hooks(): Stage1Hook[] {
 return Array.from({ length: 5 }, (_, index) => ({
  id: `H${index + 1}`,
  title: `Distinct story ${index + 1}`,
  genre: `Genre ${index + 1}`,
  location: `Place ${index + 1}`,
  protagonist_name: `Person ${index + 1}`,
  hook: `Person ${index + 1} faces a distinct concrete obstacle.`,
 }));
}

test('Call A returns five validated hooks without persisting the existing idea or Gate 1 hash', async () => {
 const x = setup();
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: makeApprovedStage1Pipeline() }, x.repo);
 const before = structuredClone(x.project());
 const hooks = fiveStage1Hooks();
 let capturedPrompt = '';
 const result = await runV2StandaloneStage1Hooks(
  x.options,
  { targetChapters: 5, userHint: 'A quiet mystery' },
  dependencies(x.save, {
   generateRaw: async (stage, prompt) => {
    assert.equal(stage, 1);
    capturedPrompt = prompt;
    return JSON.stringify(hooks);
   },
  }),
 );
 assert.equal(result.length, 5);
 assert.deepEqual(result.map((hook) => hook.id), ['H1', 'H2', 'H3', 'H4', 'H5']);
 assert.deepEqual(result.map((hook) => hook.protagonist_name), hooks.map((hook) => hook.protagonist_name));
 assert.match(capturedPrompt, /Target story length: 5 chapters\./);
 assert.deepEqual(x.project(), before, 'Call A must not write the project or its approval hash');
 assert.equal(x.project().v2Pipeline?.stage1?.title, 'Previously approved idea');
 assert.equal(x.project().v2Pipeline?.stage1ApprovedHash, 'previous-approved-hash');
});

test('Call A provider errors and malformed JSON propagate without mutating the idea', async () => {
 const hooks = fiveStage1Hooks();
 const cases: Array<{ label: string; run: (x: ReturnType<typeof setup>) => Promise<unknown>; error: RegExp }> = [
  {
   label: 'provider error',
   run: (x) => runV2StandaloneStage1Hooks(x.options, { targetChapters: 5 }, dependencies(x.save, {
    generateRaw: async () => { throw new Error('provider transport failed'); },
   })),
   error: /provider transport failed/,
  },
  {
   label: 'malformed JSON',
   run: (x) => runV2StandaloneStage1Hooks(x.options, { targetChapters: 5 }, dependencies(x.save, {
    generateRaw: async () => '{ malformed json',
   })),
   error: /broken JSON/,
  },
  {
   label: 'invalid hook count',
   run: (x) => runV2StandaloneStage1Hooks(x.options, { targetChapters: 5 }, dependencies(x.save, {
    generateRaw: async () => JSON.stringify(hooks.slice(0, 4)),
   })),
   error: /exactly five hook objects/,
  },
 ];
 for (const item of cases) {
  const x = setup();
  await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: makeApprovedStage1Pipeline() }, x.repo);
  const before = structuredClone(x.project());
  await assert.rejects(item.run(x), item.error);
  assert.deepEqual(x.project(), before, `Call A ${item.label} must not mutate the project`);
  assert.equal(x.project().v2Pipeline?.stage1?.title, 'Previously approved idea');
  assert.equal(x.project().v2Pipeline?.stage1ApprovedHash, 'previous-approved-hash');
 }
});

test('Call A abort propagates as AbortError without mutating the idea', async () => {
 const x = setup();
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: makeApprovedStage1Pipeline() }, x.repo);
 const before = structuredClone(x.project());
 const aborter = new AbortController();
 const abortOptions = { ...x.options, signal: aborter.signal };
 const abortDeps = dependencies(x.save, {
  generateRaw: async () => {
   aborter.abort();
   return JSON.stringify(fiveStage1Hooks());
  },
 });
 await assert.rejects(
  runV2StandaloneStage1Hooks(abortOptions, { targetChapters: 5 }, abortDeps),
  { name: 'AbortError' },
 );
 assert.deepEqual(x.project(), before, 'aborted Call A must not mutate the project');
 assert.equal(x.project().v2Pipeline?.stage1?.title, 'Previously approved idea');
 assert.equal(x.project().v2Pipeline?.stage1ApprovedHash, 'previous-approved-hash');
});

test('Call B forwards five chapters and persists its expanded idea through the existing Stage 1 path', async () => {
 const x = setup();
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: makeApprovedStage1Pipeline() }, x.repo);
 const selectedHook: Stage1Hook = {
  id: 'H1',
  title: 'The Quiet Bell',
  genre: 'Mystery',
  location: 'Old Market',
  protagonist_name: 'Aye Thiri',
  hook: 'Aye Thiri discovers a bell that rings before crimes.',
 };
 const expandedIdea: Stage1Idea = {
  title: 'The Quiet Bell',
  genre_tone: 'Mystery / suspense',
  setting: 'Old Market, a crowded trading quarter',
  hook: 'Aye Thiri discovers a bell that rings before crimes.',
  premise: 'Aye Thiri follows the bell through five linked investigations.',
  stakes: 'The market community will lose trust if the crimes continue.',
 };
 let prompt = '';
 let stage: 1 | 2 | 3 | 4 | 5 | undefined;
 let writes = 0;
 const trackedSave: NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']> = async (uid, id, patch, repo, expectedUpdatedAt) => {
  writes += 1;
  return x.save(uid, id, patch, repo, expectedUpdatedAt);
 };
 const result = await runV2StandaloneStage1FromHook(
  x.options,
  { selectedHook, targetChapters: 5 },
  dependencies(trackedSave, {
   generateRaw: async (requestStage, requestPrompt) => {
    stage = requestStage;
    prompt = requestPrompt;
    return JSON.stringify(expandedIdea);
   },
  }),
 );
 assert.equal(stage, 1);
 assert.match(prompt, /Target chapter count: 5\./);
 assert.equal(writes, 1, 'Call B must use the existing single Stage 1 persist path');
 assert.deepEqual(result.v2Pipeline?.stage1, expandedIdea);
 assert.equal(result.v2Pipeline?.stage1ApprovedHash, undefined, 'new S1 idea intentionally invalidates the previous Gate 1 approval');
 assert.deepEqual(x.project().v2Pipeline?.stage1, expandedIdea);
 assert.equal(x.project().v2Pipeline?.stage1ApprovedHash, undefined);
});

test('legacy persisted callBudget resumes from used 5 and increments to 6', async () => {
 const x = setup();
 await gates(x, dependencies(x.save));
 const persisted = x.project().v2Pipeline!;
 persisted.callBudget = { used: 5, limit: 20, remaining: 15 };
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: persisted }, x.repo);

 assert.equal(x.project().v2Pipeline?.callBudget?.used, 5, 'legacy project snapshot should be saved before reopen');
 const byokContext = x.options.byok!;
 let dispatched = 0;
 let observedCounterAtDispatch: number | undefined;
 const makeResult = (text: string): AiGenerationResult => ({
  provider: 'Gemini', modelId: 'gemini-4-hydrogen', modelDisplayName: 'Test',
  text, finishReason: 'stop', usage: {} as AiGenerationResult['usage'], latencyMs: 1,
 });
 const client: V1GenerateClient = {
  generate: (async (request: DirectAiGenerateRequest, _context: ClientGenerationExecutionContext) => {
   dispatched += 1;
   return makeResult(sceneShotResponse(request.userPrompt));
  }) as DirectAiClient['generate'],
 };
 const d = dependencies(x.save, {
  stage4: async input => s4(input.chapterNumber, input.prevStateOut),
  stage5: undefined,
  generateRaw: async (_stage, prompt) => {
   observedCounterAtDispatch = byokContext.s1S5CallBudget?.used;
   const raw = createV1ByokGenerateRaw(byokContext, client);
   try { return await raw(prompt); } finally { raw.dispose?.(); }
  },
 });

 await runV2StandaloneChapter(x.options, 1, {}, d);
 assert.equal(dispatched, 1);
 assert.equal(observedCounterAtDispatch, 5, 'runner should restore persisted used before dispatch');
 assert.deepEqual(x.project().v2Pipeline?.callBudget, { used: 6 });
});

test('user S1 uses zero provider calls; Gate1 -> S2 without Blueprint hint -> Gate2', async () => {
 const x = setup(); let calls = 0; let captured: unknown;
 const d = dependencies(x.save, { generateRaw: async () => { calls++; return JSON.stringify(idea); }, stage2: async input => { captured = input; return s2; } });
 await runV2StandaloneStage1(x.options, { idea, targetChapters: 2 }, d); assert.equal(calls, 0);
 await approveV2StandaloneStage1(x.options, d);
 await runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'dark_2d_anime' }, d);
 assert.equal((captured as { ending_hint?: string }).ending_hint, undefined);
 await approveV2StandaloneStage2(x.options, d);
 assert.equal(x.project().v2Pipeline?.blueprint_provenance, undefined);
 assert.match(x.project().v2Pipeline!.standalone_provenance!.canon_id, /^v2c_[0-9a-f]{32}$/);
});
test('S2 regeneration clears Gate 2 approval and all chapter/shot work-in-progress', async () => {
 const x = setup(); const d = dependencies(x.save);
 await gates(x, d);
 await runV2StandaloneChapter(x.options, 1, {}, d);
 const before = x.project().v2Pipeline!;
 assert.ok(before.stage2ApprovedHash);
 assert.ok(before.standalone_provenance);
 assert.ok(before.chapters[0]?.shots.length);
 await runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'dark_2d_anime' }, d);
 const after = x.project().v2Pipeline!;
 assert.equal(after.stage2ApprovedHash, undefined);
 assert.equal(after.standalone_provenance, undefined);
 assert.deepEqual(after.chapters, []);
});
test('AI S1 generation uses the injected transport', async () => {
 const x = setup(); let calls = 0;
 await runV2StandaloneStage1(x.options, { targetChapters: 2 }, dependencies(x.save, { generateRaw: async () => { calls++; return JSON.stringify(idea); } }));
 assert.equal(calls, 1); assert.equal(x.project().v2Pipeline?.stage1?.title, idea.title);
});
test('S2 requires Gate1; Chapter1 requires Gate2; tampered S1/S2/canon hashes fail closed', async () => {
 const x = setup(), d = dependencies(x.save);
 await runV2StandaloneStage1(x.options, { idea, targetChapters: 2 }, d);
 await assert.rejects(runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'realistic_film' }, d), /Gate 1/);
 await approveV2StandaloneStage1(x.options, d);
 await runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'realistic_film' }, d);
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /Gate 2/);
 await approveV2StandaloneStage2(x.options, d);
 let p = x.project().v2Pipeline!; p.stage1!.title = 'tampered';
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: p }, x.repo);
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /hash\/provenance mismatch/);
 await gates(x, d); p = x.project().v2Pipeline!; p.stage2!.ending_direction = 'tampered';
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: p }, x.repo);
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /hash\/provenance mismatch/);
 await gates(x, d); p = x.project().v2Pipeline!; p.standalone_provenance!.canon_id = 'fake';
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: p }, x.repo);
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /hash\/provenance mismatch/);
});
test('Chapter2 waits for completed Chapter1 and receives saved stage4.state_out', async () => {
 const x = setup(); const handoffs: Array<string | null> = [];
 const d = dependencies(x.save, { stage3: async input => {
  handoffs.push(input.previousChapterEnding);
  return { ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: `CH${input.chapter.chapterNumber}_B01` }] };
 } });
 await gates(x, d);
 await assert.rejects(runV2StandaloneChapter(x.options, 2, {}, d), /previous chapter/);
 await runV2StandaloneChapter(x.options, 1, {}, d); await runV2StandaloneChapter(x.options, 2, {}, d);
 assert.deepEqual(handoffs, [null, 'Chapter 1 ends at the pier.']);
});
test('failure after S4 retries without repeating S3/S4 calls', async () => {
 const x = setup(); let n3 = 0, n4 = 0, n5 = 0;
 const d = dependencies(x.save, { stage3: async input => { n3++; return { ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: 'CH1_B01' }] }; },
  stage4: async input => { n4++; return s4(input.chapterNumber, input.prevStateOut); },
  stage5: async () => { if (++n5 === 1) throw new Error('after S4'); return s5; } });
 await gates(x, d); await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /after S4/);
 await runV2StandaloneChapter(x.options, 1, {}, d);
 assert.equal(n3, 1); assert.equal(n4, 1); assert.equal(n5, 2);
});

test('S3 and S4 failures before Stage 5 run ID persist failed chapter status', async () => {
 const s3Case = setup();
 const s3Deps = dependencies(s3Case.save, { stage3: async () => { throw new Error('S3 interrupted'); } });
 await gates(s3Case, s3Deps);
 await assert.rejects(runV2StandaloneChapter(s3Case.options, 1, {}, s3Deps), /S3 interrupted/);
 const s3Failed = s3Case.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(s3Failed.status, 'failed');
 assert.equal(s3Failed.stage3, undefined);
 assert.equal(s3Failed.stage5RunId, undefined);
 assert.deepEqual(s3Failed.shots, []);
 assert.equal(s3Case.project().v2Pipeline!.status, 'failed');

 const s4Case = setup(); let failStage4 = true; let stage3Calls = 0;
 const s4Deps = dependencies(s4Case.save, {
  stage3: async input => {
   stage3Calls++;
   return { ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: 'CH1_B01' }] };
  },
  stage4: async input => {
   if (failStage4) throw new Error('S4 interrupted');
   return s4(input.chapterNumber, input.prevStateOut);
  },
 });
 await gates(s4Case, s4Deps);
 await assert.rejects(runV2StandaloneChapter(s4Case.options, 1, {}, s4Deps), /S4 interrupted/);
 const s4Failed = s4Case.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(s4Failed.status, 'failed');
 assert.ok(s4Failed.stage3);
 assert.equal(s4Failed.stage4, undefined);
 assert.equal(s4Failed.stage5RunId, undefined);
 failStage4 = false;
 await runV2StandaloneChapter(s4Case.options, 1, {}, s4Deps);
 assert.equal(stage3Calls, 1, 'retry should reuse the saved S3 checkpoint');
});


test('cancellation during S3/S4 stores cancelled chapter status and preserves the completed S3 checkpoint for resume', async () => {
 const s3Case = setup(); const s3Aborter = new AbortController(); s3Case.options.signal = s3Aborter.signal;
 const s3Deps = dependencies(s3Case.save, {
  stage3: async input => {
   s3Aborter.abort();
   return { ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: 'CH1_B01' }] };
  },
 });
 await gates(s3Case, s3Deps);
 await assert.rejects(runV2StandaloneChapter(s3Case.options, 1, {}, s3Deps), /cancelled/i);
 const s3Cancelled = s3Case.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(s3Cancelled.status, 'cancelled');
 assert.equal(s3Cancelled.stage3, undefined, 'S3 aborted before its result was checkpointed');
 assert.equal(s3Case.project().v2Pipeline!.status, 'cancelled');

 const s4Case = setup(); const s4Aborter = new AbortController(); s4Case.options.signal = s4Aborter.signal;
 let stage3Calls = 0; let stage4Calls = 0; let cancelStage4 = true;
 const s4Deps = dependencies(s4Case.save, {
  stage3: async input => {
   stage3Calls++;
   return { ...s3, chapterNumber: input.chapter.chapterNumber, beats: [{ ...s3.beats[0], beatId: 'CH1_B01' }] };
  },
  stage4: async input => {
   stage4Calls++;
   if (cancelStage4) {
    cancelStage4 = false;
    s4Aborter.abort();
   }
   return s4(input.chapterNumber, input.prevStateOut);
  },
 });
 await gates(s4Case, s4Deps);
 await assert.rejects(runV2StandaloneChapter(s4Case.options, 1, {}, s4Deps), /cancelled/i);
 const s4Cancelled = s4Case.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(s4Cancelled.status, 'cancelled');
 assert.ok(s4Cancelled.stage3, 'completed S3 must survive cancellation during S4');
 assert.equal(s4Cancelled.stage4, undefined);
 assert.equal(s4Case.project().v2Pipeline!.status, 'cancelled');

 s4Case.options.signal = undefined;
 await runV2StandaloneChapter(s4Case.options, 1, {}, s4Deps);
 assert.equal(stage3Calls, 1, 'resume must reuse the completed S3 checkpoint');
 assert.equal(stage4Calls, 2, 'resume must retry S4 after the cancelled attempt');
});

test('S5 saves Scene 1, resumes at failed Scene 2, and rebuilds the same full output with contiguous shots', async () => {
 const x = setup(); let failSecond = true; const firstPrompts: string[] = []; const retryPrompts: string[] = [];
 const d = sceneEngineDependencies(x.save, async prompt => {
  if (failSecond) {
   firstPrompts.push(prompt);
   if (prompt.includes('Scene action: Second scene action.')) throw new Error('scene two failed');
  } else retryPrompts.push(prompt);
  return sceneShotResponse(prompt);
 });
 await gates(x, d);
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /scene two failed/);
 const partial = x.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(partial.status, 'failed');
 assert.deepEqual(partial.shots, []);
 assert.equal(partial.stage5, undefined);
 assert.equal(partial.completedSceneIds, undefined);
 assert.equal(partial.stage5SceneCheckpoints?.length, 1);
 assert.equal(x.project().v2Pipeline!.status, 'failed');

 failSecond = false;
 await runV2StandaloneChapter(x.options, 1, {}, d);
 assert.equal(retryPrompts.length, 1, 'only Scene 2 should call the mock provider on retry');
 assert.ok(retryPrompts[0].includes('Previous scene ending state (must be the opening continuity state): "First scene ending."'));
 assert.match(retryPrompts[0], /Start sequential shot IDs at SH02/);
 const resumed = x.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.deepEqual((resumed.stage5 as unknown as Stage5ChapterShots).shots.map(shot => shot.shotId), ['SH01', 'SH02']);
 assert.deepEqual(resumed.shots.map(shot => shot.shot_number), [1, 2]);
 assert.deepEqual(resumed.completedSceneIds, ['S01', 'S02']);
 assert.equal(x.project().v2Pipeline!.callBudget?.used ?? 0, 0);

 const full = setup();
 const fullD = sceneEngineDependencies(full.save, async prompt => sceneShotResponse(prompt));
 await gates(full, fullD);
 await runV2StandaloneChapter(full.options, 1, {}, fullD);
 const fullChapter = full.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.deepEqual(resumed.stage5, fullChapter.stage5);
 assert.deepEqual(resumed.shots, fullChapter.shots);
 assert.equal(resumed.stage5SceneCheckpoints, undefined, 'completed chapters must retain only final Stage 5 / shots');
 assert.equal(fullChapter.stage5SceneCheckpoints, undefined, 'fresh completed chapters must clear temporary checkpoints');
});

test('resume preserves multi-shot scene output, warnings, normalization and retry telemetry exactly', async () => {
 const responseFor = (prompt: string): string => {
  if (prompt.includes('Scene action: First scene action.')) return JSON.stringify({ shots: [
   { shotId: 'SH99', locationId: 'LOC_01', characterIds: ['CHAR_01'], action: 'He listens beside the bell.', camera: 'steady wide shot', dialogue: [], sound_cues: ['Water'], duration_sec: 12, scene_end_state: 'The bell is visible.' },
   { shotId: 'SH02', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'He reaches toward the bell.', camera: 'slow push-in', dialogue: [], sound_cues: ['Metal creak'], duration_sec: 5, scene_end_state: 'First scene ending.' },
  ] });
  return JSON.stringify({ shots: [{ shotId: 'SH03', locationId: 'LOC_01', characterIds: ['CHR_01'], action: 'Second scene action.', camera: 'steady medium shot', dialogue: [], sound_cues: ['River water'], duration_sec: 5, scene_end_state: 'Second scene ending.' }] });
 };
 const makeDeps = (save: NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>, shouldFailSecond: () => boolean) => {
  let firstSceneAttempts = 0;
  return sceneEngineDependencies(save, async prompt => {
   if (prompt.includes('Scene action: First scene action.')) {
    firstSceneAttempts += 1;
    if (firstSceneAttempts === 1) return '{malformed json';
   }
   if (prompt.includes('Scene action: Second scene action.') && shouldFailSecond()) throw new Error('second scene interruption');
   return responseFor(prompt);
  });
 };
 const resumedCase = setup(); let failSecond = true;
 const resumedDeps = makeDeps(resumedCase.save, () => failSecond);
 await gates(resumedCase, resumedDeps);
 await assert.rejects(runV2StandaloneChapter(resumedCase.options, 1, {}, resumedDeps), /second scene interruption/);
 const partial = resumedCase.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(partial.stage5SceneCheckpoints?.[0].shots.length, 2);
 assert.equal(partial.stage5SceneCheckpoints?.[0].warnings.length, 2);
 assert.equal(partial.stage5SceneCheckpoints?.[0].normalizationEvents.length, 1);
 assert.equal(partial.stage5SceneCheckpoints?.[0].retryEvents.length, 1);
 failSecond = false;
 await runV2StandaloneChapter(resumedCase.options, 1, {}, resumedDeps);
 const resumed = resumedCase.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 const freshCase = setup(); const freshDeps = makeDeps(freshCase.save, () => false);
 await gates(freshCase, freshDeps);
 await runV2StandaloneChapter(freshCase.options, 1, {}, freshDeps);
 const fresh = freshCase.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal((resumed.stage5 as unknown as Stage5ChapterShots).shots.length, 3);
 assert.deepEqual(resumed.stage5, fresh.stage5, 'raw stage5 including warnings and telemetry must match a fresh run');
 assert.deepEqual(resumed.shots, fresh.shots, 'persisted shots / Three-Box output must match a fresh run');
 assert.equal((resumed.stage5 as unknown as Stage5ChapterShots).warnings.length, 2);
 assert.equal((resumed.stage5 as unknown as Stage5ChapterShots).normalizationEvents.length, 1);
 assert.equal((resumed.stage5 as unknown as Stage5ChapterShots).retryEvents.length, 1);
 assert.equal(resumed.stage5SceneCheckpoints, undefined);
});

test('strict scene digests invalidate the reusable prefix when S1, S2/canon, style, S3 or S4 changes', async () => {
 for (const changed of ['s1', 's2-canon', 'visualStyleId', 'stage3', 'stage4'] as const) {
  const x = setup(); let failSecond = true; const prompts: string[] = [];
  const d = sceneEngineDependencies(x.save, async prompt => {
   prompts.push(prompt);
   if (failSecond && prompt.includes('Scene action: Second scene action.')) throw new Error('stop after first scene');
   return sceneShotResponse(prompt);
  });
  await gates(x, d);
  await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /stop after first scene/);
  const pipeline = x.project().v2Pipeline!;
  const chapter = pipeline.chapters.find(ch => ch.chapter_number === 1)!;

  if (changed === 's1') {
   pipeline.stage1!.title = 'The River Bell — revised';
   pipeline.stage1ApprovedHash = undefined;
   await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: pipeline }, x.repo);
   await approveV2StandaloneStage1(x.options, { saveProjectPatch: x.save });
   await approveV2StandaloneStage2(x.options, { saveProjectPatch: x.save });
  } else if (changed === 's2-canon') {
   (pipeline.stage2 as Record<string, unknown>).visual_style = 'Updated visual style';
    pipeline.stage2ApprovedHash = undefined;
   await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: pipeline }, x.repo);
   await approveV2StandaloneStage2(x.options, { saveProjectPatch: x.save });
  } else if (changed === 'visualStyleId') {
   pipeline.visualStyleId = 'dark_2d_anime';
   await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: pipeline }, x.repo);
  } else if (changed === 'stage3') {
   (chapter.stage3 as unknown as Stage3ChapterBeatsResult).beats[0].visualAction = 'A changed Stage 3 action.';
   await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: pipeline }, x.repo);
  } else {
   (chapter.stage4 as unknown as Stage4ChapterBlueprint).scenes[0].action = 'A changed Stage 4 action.';
   await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: pipeline }, x.repo);
  }

  const beforeResumeCount = prompts.length;
  failSecond = false;
  await runV2StandaloneChapter(x.options, 1, {}, d);
  assert.equal(prompts.length - beforeResumeCount, 2, `${changed} must invalidate from Scene 1`);
  assert.match(prompts[beforeResumeCount], /Start sequential shot IDs at SH01/);
 }
});

test('corrupt or missing partial checkpoints safely regenerate from Scene 1; legacy completed chapters do not auto-rerun', async () => {
 const corrupt = setup(); let failSecond = true; const corruptPrompts: string[] = [];
 const corruptD = sceneEngineDependencies(corrupt.save, async prompt => {
  corruptPrompts.push(prompt);
  if (failSecond && prompt.includes('Scene action: Second scene action.')) throw new Error('middle scene failure');
  return sceneShotResponse(prompt);
 });
 await gates(corrupt, corruptD);
 await assert.rejects(runV2StandaloneChapter(corrupt.options, 1, {}, corruptD), /middle scene failure/);
 const corruptedPipeline = corrupt.project().v2Pipeline!;
 const corruptedChapter = corruptedPipeline.chapters.find(ch => ch.chapter_number === 1)!;
 (corruptedChapter.stage5SceneCheckpoints![0].shots[0] as Record<string, unknown>).action = 'Tampered checkpoint output';
 await corrupt.save(corrupt.options.ownerUid, corrupt.options.projectId, { v2Pipeline: corruptedPipeline }, corrupt.repo);
 const start = corruptPrompts.length;
 failSecond = false;
 await runV2StandaloneChapter(corrupt.options, 1, {}, corruptD);
 assert.equal(corruptPrompts.length - start, 2, 'corrupt output digest must invalidate Scene 1 and its suffix');

 const legacyPartial = setup(); let legacyFail = true; const legacyPrompts: string[] = [];
 const legacyD = sceneEngineDependencies(legacyPartial.save, async prompt => {
  legacyPrompts.push(prompt);
  if (legacyFail && prompt.includes('Scene action: Second scene action.')) throw new Error('legacy partial failure');
  return sceneShotResponse(prompt);
 });
 await gates(legacyPartial, legacyD);
 await assert.rejects(runV2StandaloneChapter(legacyPartial.options, 1, {}, legacyD), /legacy partial failure/);
 const legacyPipeline = legacyPartial.project().v2Pipeline!;
 delete legacyPipeline.chapters.find(ch => ch.chapter_number === 1)!.stage5SceneCheckpoints;
 await legacyPartial.save(legacyPartial.options.ownerUid, legacyPartial.options.projectId, { v2Pipeline: legacyPipeline }, legacyPartial.repo);
 const legacyStart = legacyPrompts.length;
 legacyFail = false;
 await runV2StandaloneChapter(legacyPartial.options, 1, {}, legacyD);
 assert.equal(legacyPrompts.length - legacyStart, 2, 'missing checkpoints on an incomplete legacy chapter must regenerate from Scene 1');

 const completedLegacy = setup(); let completedCalls = 0;
 const completedD = sceneEngineDependencies(completedLegacy.save, async prompt => { completedCalls++; return sceneShotResponse(prompt); });
 await gates(completedLegacy, completedD);
 await runV2StandaloneChapter(completedLegacy.options, 1, {}, completedD);
 const completedPipeline = completedLegacy.project().v2Pipeline!;
 delete completedPipeline.chapters.find(ch => ch.chapter_number === 1)!.stage5SceneCheckpoints;
 await completedLegacy.save(completedLegacy.options.ownerUid, completedLegacy.options.projectId, { v2Pipeline: completedPipeline }, completedLegacy.repo);
 const beforeLegacyRead = completedCalls;
 await runV2StandaloneChapter(completedLegacy.options, 1, {}, completedD);
 assert.equal(completedCalls, beforeLegacyRead, 'legacy completed chapter must remain completed without paid rerun');
});

test('cancelled run cannot overwrite a newer run ID when its async checkpoint save is delayed', async () => {
 const x = setup(); const aborter = new AbortController(); x.options.signal = aborter.signal;
 let signalSaveStarted!: () => void; let releaseSave!: () => void;
 const saveStarted = new Promise<void>(resolve => { signalSaveStarted = resolve; });
 const delayed = new Promise<void>(resolve => { releaseSave = resolve; });
 let delayedOnce = false;
 const delayedSave = (async (uid: string, id: string, patch: Partial<NovelProject>, repo: StorageRepository, expectedUpdatedAt?: string) => {
  const chapter = patch.v2Pipeline?.chapters.find(ch => ch.chapter_number === 1);
  if (!delayedOnce && chapter?.status === 'running' && chapter.stage5SceneCheckpoints?.length === 1) {
   delayedOnce = true; signalSaveStarted(); await delayed;
  }
  return x.save(uid, id, patch, repo, expectedUpdatedAt);
 }) as NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>;
 const d = sceneEngineDependencies(delayedSave, async prompt => sceneShotResponse(prompt));
 await gates(x, dependencies(x.save));
 const oldRun = runV2StandaloneChapter(x.options, 1, {}, d);
 await saveStarted;
 aborter.abort();
 const newerPipeline = structuredClone(x.project().v2Pipeline!);
 const newerChapter = newerPipeline.chapters.find(ch => ch.chapter_number === 1)!;
 newerChapter.stage5RunId = 'newer-run-owner';
 newerChapter.status = 'running';
 await x.save(x.options.ownerUid, x.options.projectId, { v2Pipeline: newerPipeline }, x.repo);
 releaseSave();
 await assert.rejects(oldRun, /Project version conflict/);
 const savedChapter = x.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(savedChapter.stage5RunId, 'newer-run-owner');
 assert.equal(savedChapter.status, 'running');
 assert.equal(savedChapter.stage5SceneCheckpoints?.length ?? 0, 0, 'the delayed old checkpoint must not be committed');
});

test('Cancel during the final async save restores resumable checkpoints instead of leaving a completed chapter', async () => {
 const x = setup(); const aborter = new AbortController(); x.options.signal = aborter.signal;
 let signalSaveStarted!: () => void; let releaseSave!: () => void;
 const saveStarted = new Promise<void>(resolve => { signalSaveStarted = resolve; });
 const delayed = new Promise<void>(resolve => { releaseSave = resolve; });
 let delayedOnce = false;
 const delayedSave = (async (uid: string, id: string, patch: Partial<NovelProject>, repo: StorageRepository, expectedUpdatedAt?: string) => {
  const chapter = patch.v2Pipeline?.chapters.find(ch => ch.chapter_number === 1);
  if (!delayedOnce && chapter?.status === 'completed') {
   delayedOnce = true; signalSaveStarted(); await delayed;
  }
  return x.save(uid, id, patch, repo, expectedUpdatedAt);
 }) as NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>;
 const d = sceneEngineDependencies(delayedSave, async prompt => sceneShotResponse(prompt));
 await gates(x, dependencies(x.save));
 const run = runV2StandaloneChapter(x.options, 1, {}, d);
 await saveStarted;
 aborter.abort();
 releaseSave();
 await assert.rejects(run, /cancelled/i);
 const pipeline = x.project().v2Pipeline!;
 const chapter = pipeline.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(pipeline.status, 'cancelled');
 assert.equal(chapter.status, 'cancelled');
 assert.equal(chapter.shots.length, 0);
 assert.equal(chapter.stage5, undefined);
 assert.equal(chapter.completedSceneIds, undefined);
 assert.equal(chapter.stage5SceneCheckpoints?.length, 2, 'cancellation must restore both completed scene checkpoints for resume');
});

test('forceRegen ignores checkpoints; cancellation preserves only saved prefix; superseded run cannot overwrite new owner', async () => {
 const forced = setup(); let failSecond = true; const forcePrompts: string[] = [];
 const forceD = sceneEngineDependencies(forced.save, async prompt => {
  forcePrompts.push(prompt);
  if (failSecond && prompt.includes('Scene action: Second scene action.')) throw new Error('force setup failure');
  return sceneShotResponse(prompt);
 });
 await gates(forced, forceD);
 await assert.rejects(runV2StandaloneChapter(forced.options, 1, {}, forceD), /force setup failure/);
 const beforeForce = forcePrompts.length;
 failSecond = false;
 await runV2StandaloneChapter(forced.options, 1, { forceRegen: true }, forceD);
 assert.equal(forcePrompts.length - beforeForce, 2, 'forceRegen must ignore the saved first-scene checkpoint');

 const cancelled = setup(); const aborter = new AbortController(); cancelled.options.signal = aborter.signal;
 let cancelledCalls = 0;
 const cancelSave = (async (uid: string, id: string, patch: Partial<NovelProject>, repo: StorageRepository, expectedUpdatedAt?: string) => {
  const saved = await cancelled.save(uid, id, patch, repo, expectedUpdatedAt);
  if (patch.v2Pipeline?.chapters.some(ch => ch.chapter_number === 1 && ch.stage5SceneCheckpoints?.length === 1)) aborter.abort();
  return saved;
 }) as NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>;
 const cancelD = sceneEngineDependencies(cancelSave, async prompt => { cancelledCalls++; return sceneShotResponse(prompt); });
 await gates(cancelled, dependencies(cancelled.save));
 await assert.rejects(runV2StandaloneChapter(cancelled.options, 1, {}, cancelD), /cancelled/i);
 assert.equal(cancelledCalls, 1, 'abort after Scene 1 save must prevent Scene 2 call');
 const cancelledChapter = cancelled.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(cancelled.project().v2Pipeline!.status, 'cancelled');
 assert.equal(cancelledChapter.status, 'cancelled');
 assert.equal(cancelledChapter.stage5SceneCheckpoints?.length, 1);
 assert.equal(cancelledChapter.stage5RunId, undefined, 'cancelled Stage 5 must release its run owner token');
 assert.deepEqual(cancelledChapter.shots, []);
 assert.equal(cancelledChapter.stage5, undefined);
 cancelled.options.signal = undefined;
 await runV2StandaloneChapter(cancelled.options, 1, {}, cancelD);
 assert.equal(cancelledCalls, 2, 'resume should continue from the saved first-scene checkpoint');

 const superseded = setup(); let hijacked = false; let supersededCalls = 0;
 const hijackSave = (async (uid: string, id: string, patch: Partial<NovelProject>, repo: StorageRepository, expectedUpdatedAt?: string) => {
  const saved = await superseded.save(uid, id, patch, repo, expectedUpdatedAt);
  if (!hijacked && patch.v2Pipeline?.chapters.some(ch => ch.chapter_number === 1 && ch.stage5SceneCheckpoints?.length === 1)) {
   hijacked = true;
   const newer = superseded.project().v2Pipeline!;
   newer.chapters.find(ch => ch.chapter_number === 1)!.stage5RunId = 'newer-owner';
   await superseded.save(uid, id, { v2Pipeline: newer }, repo);
  }
  return saved;
 }) as NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>;
 const supersededD = sceneEngineDependencies(hijackSave, async prompt => { supersededCalls++; return sceneShotResponse(prompt); });
 await gates(superseded, dependencies(superseded.save));
 await assert.rejects(runV2StandaloneChapter(superseded.options, 1, {}, supersededD), /ownership changed/);
 const supersededChapter = superseded.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.equal(supersededCalls, 1);
 assert.equal(supersededChapter.stage5RunId, 'newer-owner');
 assert.equal(supersededChapter.status, 'running');
 assert.deepEqual(supersededChapter.shots, []);
});

test('failed final storage write never leaves a chapter marked completed', async () => {
 const x = setup(); let failCompletionWrite = true;
 const guardedSave = (async (uid: string, id: string, patch: Partial<NovelProject>, repo: StorageRepository, expectedUpdatedAt?: string) => {
  const chapter = patch.v2Pipeline?.chapters.find(ch => ch.chapter_number === 1);
  if (failCompletionWrite && chapter?.status === 'completed') throw new Error('storage write failed');
  return x.save(uid, id, patch, repo, expectedUpdatedAt);
 }) as NonNullable<V2StandaloneRunnerDependencies['saveProjectPatch']>;
 const d = sceneEngineDependencies(guardedSave, async prompt => sceneShotResponse(prompt));
 await gates(x, dependencies(x.save));
 await assert.rejects(runV2StandaloneChapter(x.options, 1, {}, d), /storage write failed/);
 const chapter = x.project().v2Pipeline!.chapters.find(ch => ch.chapter_number === 1)!;
 assert.notEqual(chapter.status, 'completed');
 assert.deepEqual(chapter.shots, []);
 assert.equal(chapter.stage5, undefined);
 assert.equal(chapter.stage5SceneCheckpoints?.length, 2);
 failCompletionWrite = false;
});

test('forceRegen Chapter1 invalidates later chapter state; shot and Three-Box carry canon provenance', async () => {
 const x = setup(), d = dependencies(x.save); await gates(x, d);
 await runV2StandaloneChapter(x.options, 1, {}, d); await runV2StandaloneChapter(x.options, 2, {}, d);
 await runV2StandaloneChapter(x.options, 1, { forceRegen: true }, d);
 const p = x.project().v2Pipeline!;
 assert.equal(p.chapters.find(c => c.chapter_number === 2)?.stale, true);
 const shot = p.chapters.find(c => c.chapter_number === 1)!.shots[0];
 assert.equal(shot.standalone_provenance?.canon_id, p.standalone_provenance?.canon_id);
 assert.equal(shot.three_boxes.standalone_provenance?.canon_content_hash, p.standalone_provenance?.canon_content_hash);
});
test('V1 BYOK adapter continues beyond 20 calls and tracks every dispatch', async () => {
 const b = byok(); b.s1S5Policy = true; b.s1S5Stage = 2; let dispatched = 0;
 const makeResult = (text: string): AiGenerationResult => ({ provider: 'Gemini', modelId: 'gemini-4-hydrogen', modelDisplayName: 'Test', text, finishReason: 'stop', usage: {} as AiGenerationResult['usage'], latencyMs: 1 });
 const client: V1GenerateClient = { generate: (async (_r: DirectAiGenerateRequest, _c: ClientGenerationExecutionContext) => { dispatched++; return makeResult('ok'); }) as DirectAiClient['generate'] };
 const raw = createV1ByokGenerateRaw(b, client); for (let i=0;i<25;i++) await raw(`call ${i+1}`);
 assert.equal(dispatched, 25); assert.equal(b.s1S5CallBudget?.used, 25);
 await raw('call 26'); assert.equal(dispatched, 26); assert.equal(b.s1S5CallBudget?.used, 26); raw.dispose?.();
});
test('legacy Blueprint provenance remains optional-compatible without changing status union', () => {
 const legacy = { schema_version: 1, status: 'completed', blueprint_provenance: { blueprint_version_number: 1, blueprint_version_id: 'bpv_1', blueprint_content_hash: 'bph_legacy', recorded_at: '2026-01-01T00:00:00Z' },
  chapters: [], warnings: [], checkpoint: { stage: 5, chapter_number: null, completed_stages: [1,2,3,4,5], updated_at: '2026-01-01T00:00:00Z' }, updated_at: '2026-01-01T00:00:00Z' } satisfies V2PipelineRecord;
 assert.equal(legacy.status, 'completed'); assert.equal(legacy.blueprint_provenance?.blueprint_version_id, 'bpv_1');
});
