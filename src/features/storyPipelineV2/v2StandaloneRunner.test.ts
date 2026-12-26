import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiKeyPoolManager } from '../../core/ai/apiKeyPoolManager';
import { DirectAiClient, type DirectAiGenerateRequest } from '../../core/ai/DirectAiClient';
import type { AiGenerationResult, ClientGenerationExecutionContext } from '../../core/ai/types';
import type { StudioByokContext } from '../../core/ai/studioAiClient';
import type { NovelProject, V2PipelineRecord } from '../../core/types';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import type { Stage1Idea } from '../../core/stage1IdeaEngine';
import type { Stage2Outline } from '../../core/stage2OutlineEngine';
import type { Stage3ChapterBeatsResult } from '../../core/stage3ChapterBeatsEngine';
import type { Stage4ChapterBlueprint } from '../../core/stage4ChapterBlueprintEngine';
import type { Stage5ChapterShots } from '../../core/stage5ShotPromptEngine';
import { createV1ByokGenerateRaw, type V1GenerateClient } from './v1ByokGenerateRaw';
import { approveV2StandaloneStage1, approveV2StandaloneStage2, runV2StandaloneChapter, runV2StandaloneStage1, runV2StandaloneStage2, type V2StandaloneRunnerDependencies, type V2StandaloneRunnerOptions } from './v2StandaloneRunner';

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
 let project = {} as NovelProject;
 const repo = { getProject: async () => project } as unknown as StorageRepository;
 const saveProjectPatch = (async (_u: string, _id: string, patch: Partial<NovelProject>) => { project = { ...project, ...patch }; return project; }) as V2StandaloneRunnerDependencies['saveProjectPatch'];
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
async function gates(x: ReturnType<typeof setup>, d: V2StandaloneRunnerDependencies) {
 await runV2StandaloneStage1(x.options, { idea, targetChapters: 2 }, d);
 await approveV2StandaloneStage1(x.options, d);
 await runV2StandaloneStage2(x.options, { targetChapters: 2, visualStyleId: 'realistic_film' }, d);
 await approveV2StandaloneStage2(x.options, d);
}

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
test('V1 BYOK adapter enforces shared 20-call cap before dispatch 21', async () => {
 const b = byok(); b.s1S5Policy = true; b.s1S5Stage = 2; let dispatched = 0;
 const makeResult = (text: string): AiGenerationResult => ({ provider: 'Gemini', modelId: 'gemini-4-hydrogen', modelDisplayName: 'Test', text, finishReason: 'stop', usage: {} as AiGenerationResult['usage'], latencyMs: 1 });
 const client: V1GenerateClient = { generate: (async (_r: DirectAiGenerateRequest, _c: ClientGenerationExecutionContext) => { dispatched++; return makeResult('ok'); }) as DirectAiClient['generate'] };
 const raw = createV1ByokGenerateRaw(b, client); for (let i=0;i<20;i++) await raw(`call ${i+1}`);
 await assert.rejects(raw('call 21'), /shared call cap reached \(20\/20\)/);
 assert.equal(dispatched, 20); assert.equal(b.s1S5CallBudget?.used, 20); raw.dispose?.();
});
test('legacy Blueprint provenance remains optional-compatible without changing status union', () => {
 const legacy = { schema_version: 1, status: 'completed', blueprint_provenance: { blueprint_version_number: 1, blueprint_version_id: 'bpv_1', blueprint_content_hash: 'bph_legacy', recorded_at: '2026-01-01T00:00:00Z' },
  chapters: [], warnings: [], checkpoint: { stage: 5, chapter_number: null, completed_stages: [1,2,3,4,5], updated_at: '2026-01-01T00:00:00Z' }, updated_at: '2026-01-01T00:00:00Z' } satisfies V2PipelineRecord;
 assert.equal(legacy.status, 'completed'); assert.equal(legacy.blueprint_provenance?.blueprint_version_id, 'bpv_1');
});
