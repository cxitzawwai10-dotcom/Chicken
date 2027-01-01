import type { StudioByokContext } from '../../core/ai/studioAiClient';
import { ensureStudioS1S5CallBudget } from '../../core/ai/studioAiSession';
import { buildStage1IdeaPrompt, expandStage1Hook, generateStage1Hooks, generateStage1Idea, validateStage1IdeaJson, type Stage1Hook, type Stage1Idea } from '../../core/stage1IdeaEngine';
import { generateStage2Outline, type Stage2Outline, type Stage2OutlineInput, type Stage2VisualStyleId } from '../../core/stage2OutlineEngine';
import { buildStage3ChapterBeatsPrompt, mapStage2ChapterToStage3Input, validateStage3ChapterBeatsJson, type Stage3ChapterBeatsResult } from '../../core/stage3ChapterBeatsEngine';
import { buildStage4ChapterBlueprintPrompt, mapStage3ChapterToStage4Input, validateStage4ChapterBlueprintJson, type Stage4ChapterBlueprint } from '../../core/stage4ChapterBlueprintEngine';
import { buildStage5SceneInputs, generateStage5ChapterShots, validateStage5SceneCheckpoint, type Stage5ChapterShots, type Stage5SceneCheckpointContext } from '../../core/stage5ShotPromptEngine';
import { canonicalJsonStringify } from '../../core/blueprintHash';
import { formatShotThreeBoxes } from '../../core/shotPromptFormatter';
import type { NovelProject, ShotRecord, V2PipelineChapterRecord, V2PipelineRecord, V2PipelineShotRecord, V2PipelineStage5SceneCheckpointRecord } from '../../core/types';
import { nativeSaveProjectPatch } from '../../core/storage/nativeStudioService';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { createV1ByokGenerateRaw, type V2GenerateRaw } from './v1ByokGenerateRaw';

export interface V2StandaloneRunnerOptions {
  ownerUid: string; projectId: string; repo: StorageRepository; byok?: StudioByokContext;
  signal?: AbortSignal; now?: () => string;
}
export interface V2StandaloneRunnerDependencies {
  saveProjectPatch?: typeof nativeSaveProjectPatch;
  generateRaw?: (stage: 1 | 2 | 3 | 4 | 5, prompt: string) => Promise<string>;
  stage2?: (input: Stage2OutlineInput, raw: (prompt: string) => Promise<string>) => Promise<Stage2Outline>;
  stage3?: (input: ReturnType<typeof mapStage2ChapterToStage3Input>, raw: (prompt: string) => Promise<string>) => Promise<Stage3ChapterBeatsResult>;
  stage4?: (input: ReturnType<typeof mapStage3ChapterToStage4Input>, raw: (prompt: string) => Promise<string>) => Promise<Stage4ChapterBlueprint>;
  stage5?: (s2: Stage2Outline, s3: Stage3ChapterBeatsResult, s4: Stage4ChapterBlueprint, raw: (prompt: string) => Promise<string>) => Promise<Stage5ChapterShots>;
  onKeyRotation?: (event: { fromLabel: string; toLabel: string; reason: string; stage?: 1 | 2 | 3 | 4 | 5; timestamp: string }) => void;
}
export interface RunStandaloneStage1Input { idea?: Stage1Idea; targetChapters?: number; userHint?: string; }
export interface RunStandaloneStage1HooksInput { targetChapters: number; userHint?: string; }
export interface RunStandaloneStage1FromHookInput { selectedHook: Stage1Hook; targetChapters: number; }
export interface RunStandaloneStage2Input { targetChapters: number; visualStyleId: Stage2VisualStyleId; protagonist_name?: string; ending_hint?: string; }

export const normalizeOptionalHint = (value?: string): string | undefined => value?.trim() || undefined;

const now = (o: V2StandaloneRunnerOptions) => (o.now ?? (() => new Date().toISOString()))();
function abortIfNeeded(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  const error = new Error('V2 standalone generation cancelled.'); error.name = 'AbortError'; throw error;
}
function record<T>(value: T): Record<string, unknown> { return JSON.parse(JSON.stringify(value)) as Record<string, unknown>; }
async function hash(value: unknown): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('Browser-compatible Web Crypto SHA-256 is required.');
  const bytes = new TextEncoder().encode(canonicalJsonStringify(value));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
function validChapterCount(n: number): void { if (!Number.isInteger(n) || n < 1 || n > 12) throw new Error('targetChapters must be an integer from 1 through 12.'); }
function validStyle(s: string): asserts s is Stage2VisualStyleId {
  if (!['realistic_film', 'dark_2d_anime', 'stylized_3d'].includes(s)) throw new Error('Unsupported Stage 2 visualStyleId.');
}
async function projectOf(o: V2StandaloneRunnerOptions): Promise<NovelProject> {
  const p = await o.repo.getProject(o.ownerUid, o.projectId); if (!p) throw new Error('V2 standalone project not found.'); return p;
}
function pipelineOf(p: NovelProject): V2PipelineRecord | null { return p.v2Pipeline?.mode === 'standalone' ? p.v2Pipeline : null; }
function restoreProjectCallBudget(byok: StudioByokContext, pipeline: V2PipelineRecord): { used: number } {
  const budget = ensureStudioS1S5CallBudget(byok);
  const persistedUsed = pipeline.callBudget?.used;
  if (typeof persistedUsed === 'number') {
    if (!Number.isSafeInteger(persistedUsed) || persistedUsed < 0) {
      budget.used = persistedUsed;
    } else if (Number.isSafeInteger(budget.used) && budget.used >= 0) {
      budget.used = Math.max(budget.used, persistedUsed);
    }
  }
  return budget;
}
function freshPipeline(o: V2StandaloneRunnerOptions): V2PipelineRecord {
  const timestamp = now(o);
  return { schema_version: 1, mode: 'standalone', status: 'running', chapters: [], warnings: [], keyRotations: [],
    checkpoint: { stage: 1, chapter_number: null, completed_stages: [], updated_at: timestamp }, updated_at: timestamp };
}
function sanitizedLabel(value: unknown): string {
  return String(value ?? 'unknown').replace(/[^a-zA-Z0-9 _.-]/g, '').slice(0, 48) || 'unknown';
}
function makeRaw(o: V2StandaloneRunnerOptions, d: V2StandaloneRunnerDependencies): V2GenerateRaw {
  return createV1ByokGenerateRaw(o.byok!, { onPoolEvent: (event) => {
    if (event.type !== 'key_rotated') return;
    const rotation = { fromLabel: sanitizedLabel(event.fromKeyName), toLabel: sanitizedLabel(event.toKeyName),
      reason: sanitizedLabel(event.reason), ...(o.byok?.s1S5Stage ? { stage: o.byok.s1S5Stage } : {}), timestamp: now(o) };
    d.onKeyRotation?.(rotation);
  } });
}
function rawFor(o: V2StandaloneRunnerOptions, d: V2StandaloneRunnerDependencies, stage: 1 | 2 | 3 | 4 | 5, pooled: V2GenerateRaw) {
  if (o.byok) o.byok.s1S5Stage = stage;
  return d.generateRaw ? (prompt: string) => d.generateRaw!(stage, prompt) : pooled;
}
async function persist(o: V2StandaloneRunnerOptions, p: V2PipelineRecord, stage: 1 | 2 | 3 | 4 | 5,
  ch: number | null, completed: Array<1 | 2 | 3 | 4 | 5>, save: typeof nativeSaveProjectPatch,
  expectedUpdatedAt?: string): Promise<NovelProject> {
  abortIfNeeded(o.signal);
  p.checkpoint = { stage, chapter_number: ch, completed_stages: [...completed], updated_at: now(o) };
  p.updated_at = now(o);
  const budget = o.byok ? ensureStudioS1S5CallBudget(o.byok) : { used: p.callBudget?.used ?? 0 };
  p.callBudget = { used: budget.used };
  return save(o.ownerUid, o.projectId, { v2Pipeline: structuredClone(p) }, o.repo, expectedUpdatedAt);
}
const s1Hash = (idea: Stage1Idea) => hash({ schema: 'v2-s1-idea-v1', idea });
const s2Hash = (s2: Stage2Outline) => hash({ schema: 'v2-s2-canon-v1', stage2: s2 });

export async function runV2StandaloneStage1(o: V2StandaloneRunnerOptions, input: RunStandaloneStage1Input,
  d: V2StandaloneRunnerDependencies = {}): Promise<NovelProject> {
  const project = await projectOf(o), p = pipelineOf(project) ?? freshPipeline(o);
  const targetChapters = input.targetChapters ?? 1; validChapterCount(targetChapters);
  if (input.idea) {
    const idea = validateStage1IdeaJson(JSON.stringify(input.idea));
    p.mode = 'standalone'; p.status = 'running'; p.stage1 = idea; p.stage1ApprovedHash = undefined;
    p.stage2 = undefined; p.stage2ApprovedHash = undefined; p.standalone_provenance = undefined;
    p.visualStyleId = undefined; p.targetChapters = undefined; p.chapters = []; p.warnings = [];
    return persist(o, p, 1, null, [1], d.saveProjectPatch ?? nativeSaveProjectPatch);
  }
  if (!o.byok) throw new Error('Active BYOK API configuration is required for AI Stage 1 generation.');
  const b = o.byok, previous = { signal: b.signal, policy: b.s1S5Policy, stage: b.s1S5Stage, budget: b.s1S5CallBudget };
  let raw: V2GenerateRaw | null = null;
  try {
    b.signal = o.signal; b.s1S5Policy = true; b.s1S5Stage = 1; b.s1S5CallBudget = restoreProjectCallBudget(b, p);
    raw = makeRaw(o, d);
    const idea = await generateStage1Idea(() => rawFor(o, d, 1, raw!)(buildStage1IdeaPrompt({ target_chapters: targetChapters, user_hint: input.userHint })));
    abortIfNeeded(o.signal);
    p.mode = 'standalone'; p.status = 'running'; p.stage1 = idea; p.stage1ApprovedHash = undefined;
    p.stage2 = undefined; p.stage2ApprovedHash = undefined; p.standalone_provenance = undefined;
    p.visualStyleId = undefined; p.targetChapters = undefined; p.chapters = []; p.warnings = [];
    return await persist(o, p, 1, null, [1], d.saveProjectPatch ?? nativeSaveProjectPatch);
  } finally {
    raw?.dispose?.(); b.signal = previous.signal; b.s1S5Policy = previous.policy; b.s1S5Stage = previous.stage; b.s1S5CallBudget = previous.budget;
  }
}


export async function runV2StandaloneStage1Hooks(
  o: V2StandaloneRunnerOptions,
  input: RunStandaloneStage1HooksInput,
  d: V2StandaloneRunnerDependencies = {},
): Promise<Stage1Hook[]> {
  validChapterCount(input.targetChapters);
  abortIfNeeded(o.signal);
  const project = await projectOf(o);
  const p = pipelineOf(project) ?? freshPipeline(o);
  if (!o.byok) throw new Error('Active BYOK API configuration is required for AI Stage 1 hook generation.');
  const b = o.byok;
  const previous = { signal: b.signal, policy: b.s1S5Policy, stage: b.s1S5Stage, budget: b.s1S5CallBudget };
  let raw: V2GenerateRaw | null = null;
  try {
    b.signal = o.signal;
    b.s1S5Policy = true;
    b.s1S5Stage = 1;
    b.s1S5CallBudget = restoreProjectCallBudget(b, p);
    raw = makeRaw(o, d);
    const hooks = await generateStage1Hooks(
      { target_chapters: input.targetChapters, user_hint: input.userHint },
      rawFor(o, d, 1, raw),
    );
    abortIfNeeded(o.signal);
    return hooks;
  } finally {
    raw?.dispose?.();
    b.signal = previous.signal;
    b.s1S5Policy = previous.policy;
    b.s1S5Stage = previous.stage;
    b.s1S5CallBudget = previous.budget ?? b.s1S5CallBudget;
  }
}

export async function runV2StandaloneStage1FromHook(
  o: V2StandaloneRunnerOptions,
  input: RunStandaloneStage1FromHookInput,
  d: V2StandaloneRunnerDependencies = {},
): Promise<NovelProject> {
  validChapterCount(input.targetChapters);
  abortIfNeeded(o.signal);
  const project = await projectOf(o);
  const p = pipelineOf(project) ?? freshPipeline(o);
  if (!o.byok) throw new Error('Active BYOK API configuration is required for AI Stage 1 hook expansion.');
  const b = o.byok;
  const previous = { signal: b.signal, policy: b.s1S5Policy, stage: b.s1S5Stage, budget: b.s1S5CallBudget };
  let raw: V2GenerateRaw | null = null;
  try {
    b.signal = o.signal;
    b.s1S5Policy = true;
    b.s1S5Stage = 1;
    b.s1S5CallBudget = restoreProjectCallBudget(b, p);
    raw = makeRaw(o, d);
    const idea = await expandStage1Hook(
      input.selectedHook,
      rawFor(o, d, 1, raw),
      input.targetChapters,
    );
    abortIfNeeded(o.signal);
    return await runV2StandaloneStage1(o, { idea, targetChapters: input.targetChapters }, d);
  } finally {
    raw?.dispose?.();
    b.signal = previous.signal;
    b.s1S5Policy = previous.policy;
    b.s1S5Stage = previous.stage;
    b.s1S5CallBudget = previous.budget ?? b.s1S5CallBudget;
  }
}

export async function approveV2StandaloneStage1(o: V2StandaloneRunnerOptions, d: V2StandaloneRunnerDependencies = {}): Promise<NovelProject> {
  const project = await projectOf(o), p = pipelineOf(project);
  if (!p?.stage1) throw new Error('Gate 1 blocked: Stage 1 idea is missing.');
  const actual = await s1Hash(p.stage1 as Stage1Idea);
  if (p.stage1ApprovedHash && p.stage1ApprovedHash !== actual) throw new Error('Gate 1 blocked: Stage 1 hash mismatch.');
  p.stage1ApprovedHash = actual; p.updated_at = now(o);
  return (d.saveProjectPatch ?? nativeSaveProjectPatch)(o.ownerUid, o.projectId, { v2Pipeline: p }, o.repo);
}

export async function runV2StandaloneStage2(o: V2StandaloneRunnerOptions, input: RunStandaloneStage2Input,
  d: V2StandaloneRunnerDependencies = {}): Promise<NovelProject> {
  const project = await projectOf(o), p = pipelineOf(project);
  if (!p?.stage1 || !p.stage1ApprovedHash) throw new Error('Stage 2 blocked: Gate 1 approval is required.');
  if (await s1Hash(p.stage1 as Stage1Idea) !== p.stage1ApprovedHash) throw new Error('Stage 2 blocked: Stage 1 approval hash mismatch.');
  validChapterCount(input.targetChapters); validStyle(input.visualStyleId);
  if (!o.byok) throw new Error('Active BYOK API configuration is required for Stage 2 generation.');
  const b = o.byok, previous = { signal: b.signal, policy: b.s1S5Policy, stage: b.s1S5Stage, budget: b.s1S5CallBudget };
  let raw: V2GenerateRaw | null = null;
  try {
    b.signal = o.signal; b.s1S5Policy = true; b.s1S5Stage = 2; b.s1S5CallBudget = restoreProjectCallBudget(b, p);
    raw = makeRaw(o, d);
    const input2: Stage2OutlineInput = { idea: p.stage1 as Stage1Idea, target_chapters: input.targetChapters, visual_style_id: input.visualStyleId, protagonist_name: normalizeOptionalHint(input.protagonist_name), ending_hint: normalizeOptionalHint(input.ending_hint) };
    const s2 = await (d.stage2 ?? generateStage2Outline)(input2, rawFor(o, d, 2, raw));
    abortIfNeeded(o.signal);
    if (s2.chapters.length !== input.targetChapters) throw new Error('Stage 2 chapter count does not match targetChapters.');
    p.stage2 = record(s2); p.stage2ApprovedHash = undefined; p.standalone_provenance = undefined;
    p.visualStyleId = input.visualStyleId; p.targetChapters = input.targetChapters; p.chapters = []; p.status = 'running';
    return await persist(o, p, 2, null, [1, 2], d.saveProjectPatch ?? nativeSaveProjectPatch);
  } finally {
    raw?.dispose?.(); b.signal = previous.signal; b.s1S5Policy = previous.policy; b.s1S5Stage = previous.stage; b.s1S5CallBudget = previous.budget;
  }
}

export async function approveV2StandaloneStage2(o: V2StandaloneRunnerOptions, d: V2StandaloneRunnerDependencies = {}): Promise<NovelProject> {
  const project = await projectOf(o), p = pipelineOf(project);
  if (!p?.stage1 || !p.stage2 || !p.stage1ApprovedHash) throw new Error('Gate 2 blocked: approved Stage 1 and Stage 2 are required.');
  if (await s1Hash(p.stage1 as Stage1Idea) !== p.stage1ApprovedHash) throw new Error('Gate 2 blocked: Stage 1 hash mismatch.');
  const actual = await s2Hash(p.stage2 as unknown as Stage2Outline);
  if (p.stage2ApprovedHash && p.stage2ApprovedHash !== actual) throw new Error('Gate 2 blocked: Stage 2 hash mismatch.');
  p.stage2ApprovedHash = actual;
  p.standalone_provenance = { canon_id: `v2c_${actual.slice(0, 32)}`, canon_content_hash: `v2h_${actual}`,
    stage1_approved_hash: p.stage1ApprovedHash, stage2_approved_hash: actual, recorded_at: now(o) };
  p.updated_at = now(o);
  return (d.saveProjectPatch ?? nativeSaveProjectPatch)(o.ownerUid, o.projectId, { v2Pipeline: p }, o.repo);
}

function previousDigest(s2Hash: string, state: string | null): Promise<string> {
  return hash({ schema: 'v2-chapter-input-v1', stage2ApprovedHash: s2Hash, previousChapterEnding: state });
}
function shotsToRecords(ch: number, s5: Stage5ChapterShots, provenance: { canon_id: string; canon_content_hash: string }): V2PipelineShotRecord[] {
  return s5.shots.map((shot, index) => {
    const compatible: ShotRecord = {
      shot_id: shot.shotId, scene_id: '', shot_number: index + 1, shot_duration: `${shot.duration_sec}s`,
      shot_type: '', camera_angle: '', camera_movement: shot.camera, lens: '', composition: '',
      character_position: '', character_action: shot.action, facial_expression: '', environment: `Location ID: ${shot.locationId}`,
      lighting: '', color_palette: '', first_frame_prompt: shot.first_frame_state ?? '',
      last_frame_prompt: shot.last_frame_state ?? shot.scene_end_state ?? '', motion_prompt: shot.action,
      dialogue: shot.dialogue.map((line) => line.line).join('\n'), voice_direction: shot.dialogue.map((line) => line.tone).join('\n'),
      sound_effects: shot.sound_cues.join('; '), ambient_sound: '', background_music: '', negative_prompt: '',
      continuity_notes: '', updated_at: '', first_frame_state: shot.first_frame_state,
      last_frame_state: shot.last_frame_state, scene_end_state: shot.scene_end_state,
    };
    return { shot_id: shot.shotId, chapter_number: ch, shot_number: index + 1,
      ...(shot.first_frame_state ? { first_frame_state: shot.first_frame_state } : {}),
      ...(shot.last_frame_state ? { last_frame_state: shot.last_frame_state } : {}),
      ...(shot.scene_end_state ? { scene_end_state: shot.scene_end_state } : {}),
      standalone_provenance: { ...provenance },
      three_boxes: { ...formatShotThreeBoxes(compatible), standalone_provenance: { ...provenance } }, stage5_output: record(shot) };
  });
}

function createStage5RunId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `s5-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function assertContiguousStage5ShotIds(shots: Stage5ChapterShots['shots']): void {
  const seen = new Set<number>();
  shots.forEach((shot, index) => {
    const match = shot.shotId.match(/SH(\d+)$/);
    const shotNumber = match ? Number(match[1]) : NaN;
    if (!Number.isInteger(shotNumber) || shotNumber !== index + 1 || seen.has(shotNumber)) {
      throw new Error(`Stage 5 shot numbering must be contiguous; expected SH${String(index + 1).padStart(2, '0')}.`);
    }
    seen.add(shotNumber);
  });
}

export async function runV2StandaloneChapter(o: V2StandaloneRunnerOptions, chapterNumber: number,
  runOptions: { forceRegen?: boolean } = {}, d: V2StandaloneRunnerDependencies = {}): Promise<NovelProject> {
  const project = await projectOf(o), p = pipelineOf(project);
  if (!p?.stage1 || !p.stage2 || !p.stage1ApprovedHash || !p.stage2ApprovedHash || !p.standalone_provenance) {
    throw new Error('Chapter generation blocked: Gate 2 approval is required.');
  }
  const s1 = await s1Hash(p.stage1 as Stage1Idea), s2h = await s2Hash(p.stage2 as unknown as Stage2Outline);
  const provenance = p.standalone_provenance;
  if (s1 !== p.stage1ApprovedHash || s2h !== p.stage2ApprovedHash ||
      provenance.stage1_approved_hash !== s1 || provenance.stage2_approved_hash !== s2h ||
      provenance.canon_content_hash !== `v2h_${s2h}` || provenance.canon_id !== `v2c_${s2h.slice(0, 32)}`) {
    throw new Error('Chapter generation blocked: approved standalone canon hash/provenance mismatch.');
  }
  const s2 = p.stage2 as unknown as Stage2Outline;
  const outlineChapter = s2.chapters.find((c) => c.ch === chapterNumber);
  if (!outlineChapter || chapterNumber < 1 || chapterNumber > (p.targetChapters ?? 0)) throw new Error('Chapter number is outside the approved outline.');
  const prior = chapterNumber > 1 ? p.chapters.find((c) => c.chapter_number === chapterNumber - 1) : undefined;
  if (chapterNumber > 1 && (!prior || prior.status !== 'completed' || prior.stale || !prior.stage4 ||
      typeof prior.stage4.state_out !== 'string' || !prior.stage4.state_out.trim())) {
    throw new Error(`Chapter ${chapterNumber} blocked: previous chapter must be completed and non-stale.`);
  }
  const previousState = prior ? String(prior.stage4!.state_out) : null;
  // Keep the legacy chapter-level digest unchanged. Scene-level inputs are checked independently below.
  const digest = await previousDigest(s2h, previousState);
  const existing = p.chapters.find((c) => c.chapter_number === chapterNumber);
  const reuse = !runOptions.forceRegen && !!existing && !existing.stale && existing.prevChapterDigest === digest;
  if (existing?.status === 'completed' && reuse) {
    const validShots = existing.shots.every((shot) =>
      shot.standalone_provenance?.canon_id === provenance.canon_id &&
      shot.standalone_provenance?.canon_content_hash === provenance.canon_content_hash &&
      shot.three_boxes.standalone_provenance?.canon_id === provenance.canon_id &&
      shot.three_boxes.standalone_provenance?.canon_content_hash === provenance.canon_content_hash);
    if (!validShots) throw new Error('Saved standalone shot/Three-Box provenance does not match the approved V2 canon.');
    // Legacy completed chapter records without scene checkpoints remain completed and are not auto-regenerated.
    return project;
  }

  if (!o.byok) throw new Error('Active BYOK API configuration is required for chapter generation.');
  const b = o.byok, previous = { signal: b.signal, policy: b.s1S5Policy, stage: b.s1S5Stage, budget: b.s1S5CallBudget };
  let raw: V2GenerateRaw | null = null;
  const save = d.saveProjectPatch ?? nativeSaveProjectPatch;
  let expectedUpdatedAt = project.project.updated_at;
  let stage5RunId: string | null = null;
  let stage5OwnershipLost = false;
  let stage3Digest = '';
  let stage4Digest = '';
  let stage5CompletionUpdatedAt: string | null = null;
  let sceneCheckpoints: V2PipelineStage5SceneCheckpointRecord[] = [];
  let chapterRecord: V2PipelineChapterRecord | null = null;

  const requireOwnedStage5Chapter = async (): Promise<{ project: NovelProject; pipeline: V2PipelineRecord; chapter: V2PipelineChapterRecord }> => {
    abortIfNeeded(o.signal);
    const latest = await projectOf(o);
    const latestPipeline = pipelineOf(latest);
    const latestChapter = latestPipeline?.chapters.find((chapter) => chapter.chapter_number === chapterNumber);
    const latestProvenance = latestPipeline?.standalone_provenance;
    const validOwner = !!latestPipeline && !!latestChapter && latestPipeline.status === 'running' &&
      latestPipeline.stage1ApprovedHash === p.stage1ApprovedHash &&
      latestPipeline.stage2ApprovedHash === p.stage2ApprovedHash &&
      latestPipeline.visualStyleId === p.visualStyleId &&
      latestProvenance?.canon_id === provenance.canon_id &&
      latestProvenance?.canon_content_hash === provenance.canon_content_hash &&
      latestChapter.status === 'running' &&
      latestChapter.stage5RunId === stage5RunId &&
      !!latestChapter.stage3 && !!latestChapter.stage4;
    if (!validOwner || !latestPipeline || !latestChapter) {
      stage5OwnershipLost = true;
      throw new Error('Stage 5 run ownership changed; refusing to overwrite the current chapter.');
    }
    const [currentS3Digest, currentS4Digest] = await Promise.all([
      hash(latestChapter.stage3),
      hash(latestChapter.stage4),
    ]);
    if (currentS3Digest !== stage3Digest || currentS4Digest !== stage4Digest) {
      stage5OwnershipLost = true;
      throw new Error('Stage 5 inputs changed during the run; refusing to overwrite the current chapter.');
    }
    return { project: latest, pipeline: latestPipeline, chapter: latestChapter };
  };

  try {
    b.signal = o.signal; b.s1S5Policy = true; b.s1S5Stage = 3; b.s1S5CallBudget = restoreProjectCallBudget(b, p);
    p.status = 'running';
    raw = makeRaw(o, d);
    if (runOptions.forceRegen) {
      p.chapters = p.chapters.map((c) => {
        if (c.chapter_number > chapterNumber) return { ...c, stale: true, status: 'pending' };
        if (c.chapter_number !== chapterNumber) return c;
        const cleared = { ...c, status: 'running' as const, shots: [], stage5SceneCheckpoints: [] };
        delete cleared.stage5;
        delete cleared.completedSceneIds;
        delete cleared.stage5RunId;
        return cleared;
      });
      expectedUpdatedAt = (await persist(o, p, 3, chapterNumber, [1, 2], save, expectedUpdatedAt)).project.updated_at;
    }
    const story = { title: (p.stage1 as Stage1Idea).title, genre_tone: (p.stage1 as Stage1Idea).genre_tone, visualStyleId: p.visualStyleId! };
    const s3input = mapStage2ChapterToStage3Input(story, outlineChapter, s2, previousState);
    let s3 = reuse && existing?.stage3 ? existing.stage3 as unknown as Stage3ChapterBeatsResult : null;
    if (!s3) {
      b.s1S5Stage = 3;
      if (d.stage3) s3 = await d.stage3(s3input, rawFor(o, d, 3, raw));
      else {
        const response = await rawFor(o, d, 3, raw)(buildStage3ChapterBeatsPrompt(s3input));
        const result = validateStage3ChapterBeatsJson(response, s3input);
        if (!result.success) throw new Error(result.diagnostics.map((x) => x.message).join(' '));
        s3 = result.data;
      }
    }
    abortIfNeeded(o.signal);
    const canReuseSceneCheckpoints = !d.stage5 && reuse && !!existing?.stage3 && !!existing?.stage4 &&
      Array.isArray(existing.stage5SceneCheckpoints);
    sceneCheckpoints = canReuseSceneCheckpoints
      ? structuredClone(existing!.stage5SceneCheckpoints!)
      : [];
    chapterRecord = {
      chapter_number: chapterNumber,
      status: 'running',
      stale: false,
      prevChapterDigest: digest,
      stage3: record(s3),
      shots: [],
      stage5SceneCheckpoints: sceneCheckpoints,
    };
    p.chapters = [...p.chapters.filter((c) => c.chapter_number !== chapterNumber), chapterRecord];
    expectedUpdatedAt = (await persist(o, p, 3, chapterNumber, [1, 2, 3], save, expectedUpdatedAt)).project.updated_at;

    let s4 = reuse && existing?.stage4 ? existing.stage4 as unknown as Stage4ChapterBlueprint : null;
    if (!s4) {
      const s4input = mapStage3ChapterToStage4Input({ chapterNumber: s3.chapterNumber, beats: s3.beats }, s2, previousState);
      if (d.stage4) s4 = await d.stage4(s4input, rawFor(o, d, 4, raw));
      else {
        const response = await rawFor(o, d, 4, raw)(buildStage4ChapterBlueprintPrompt(s4input));
        const result = validateStage4ChapterBlueprintJson(response, s4input);
        if (!result.success) throw new Error(result.diagnostics.map((x) => x.message).join(' '));
        s4 = result.data;
      }
    }
    abortIfNeeded(o.signal);
    chapterRecord = {
      chapter_number: chapterNumber,
      status: 'running',
      stale: false,
      prevChapterDigest: digest,
      stage3: record(s3),
      stage4: record(s4),
      shots: [],
      stage5SceneCheckpoints: sceneCheckpoints,
    };
    p.chapters = [...p.chapters.filter((c) => c.chapter_number !== chapterNumber), chapterRecord];
    expectedUpdatedAt = (await persist(o, p, 4, chapterNumber, [1, 2, 3, 4], save, expectedUpdatedAt)).project.updated_at;

    const joined = buildStage5SceneInputs(s2, s3, s4);
    b.s1S5Stage = 5;
    const stage3ForDigest = await hash(s3);
    const stage4ForDigest = await hash(s4);
    const latestBeforeStage5 = await projectOf(o);
    const latestPipelineBeforeStage5 = pipelineOf(latestBeforeStage5);
    const latestChapterBeforeStage5 = latestPipelineBeforeStage5?.chapters.find((chapter) => chapter.chapter_number === chapterNumber);
    if (!latestPipelineBeforeStage5 || !latestChapterBeforeStage5 ||
        latestPipelineBeforeStage5.status !== 'running' ||
        latestPipelineBeforeStage5.stage1ApprovedHash !== p.stage1ApprovedHash ||
        latestPipelineBeforeStage5.stage2ApprovedHash !== p.stage2ApprovedHash ||
        latestPipelineBeforeStage5.visualStyleId !== p.visualStyleId ||
        await hash(latestChapterBeforeStage5.stage3) !== stage3ForDigest ||
        await hash(latestChapterBeforeStage5.stage4) !== stage4ForDigest ||
        latestChapterBeforeStage5.stage5RunId) {
      stage5OwnershipLost = true;
      throw new Error('Stage 5 inputs or ownership changed before the run could be established.');
    }
    stage5RunId = createStage5RunId();
    const stage5StartPipeline = structuredClone(latestPipelineBeforeStage5);
    const stage5StartChapter = stage5StartPipeline.chapters.find((chapter) => chapter.chapter_number === chapterNumber)!;
    stage5StartChapter.status = 'running';
    stage5StartChapter.stale = false;
    stage5StartChapter.shots = [];
    stage5StartChapter.stage5SceneCheckpoints = structuredClone(sceneCheckpoints);
    stage5StartChapter.stage5RunId = stage5RunId;
    stage5StartPipeline.status = 'running';
    await persist(o, stage5StartPipeline, 4, chapterNumber, [1, 2, 3, 4], save, latestBeforeStage5.project.updated_at);
    Object.assign(p, stage5StartPipeline);
    chapterRecord = stage5StartChapter;
    sceneCheckpoints = structuredClone(stage5StartChapter.stage5SceneCheckpoints ?? []);

    const persistSceneCheckpoints = async (next: V2PipelineStage5SceneCheckpointRecord[]) => {
      abortIfNeeded(o.signal);
      const owned = await requireOwnedStage5Chapter();
      const nextPipeline = structuredClone(owned.pipeline);
      const nextChapter = nextPipeline.chapters.find((chapter) => chapter.chapter_number === chapterNumber)!;
      nextChapter.status = 'running';
      nextChapter.shots = [];
      delete nextChapter.stage5;
      delete nextChapter.completedSceneIds;
      nextChapter.stage5SceneCheckpoints = structuredClone(next);
      nextPipeline.status = 'running';
      await persist(o, nextPipeline, 5, chapterNumber, [1, 2, 3, 4], save, owned.project.project.updated_at);
      Object.assign(p, nextPipeline);
      chapterRecord = nextChapter;
      sceneCheckpoints = structuredClone(next);
    };

    stage3Digest = stage3ForDigest;
    stage4Digest = stage4ForDigest;
    const sceneInputDigest = (context: Stage5SceneCheckpointContext) => hash({
      schema: 'v2-stage5-scene-input-v1',
      stage1ApprovedHash: p.stage1ApprovedHash,
      stage2ApprovedHash: p.stage2ApprovedHash,
      canon_id: provenance.canon_id,
      canon_content_hash: provenance.canon_content_hash,
      visualStyleId: p.visualStyleId,
      stage3Hash: stage3ForDigest,
      stage4Hash: stage4ForDigest,
      chapterNumber,
      sceneId: context.scene.sceneId,
      sceneIndex: context.sceneIndex,
      sceneInput: context.scene,
      previousSceneEndState: context.previousSceneEndState,
      firstShotNumber: context.firstShotNumber,
      visual_lock_block: joined.visual_lock_block,
    });

    const stage5Options = d.stage5 ? undefined : {
      signal: o.signal,
      loadSceneCheckpoint: async (context: Stage5SceneCheckpointContext) => {
        await requireOwnedStage5Chapter();
        const saved = sceneCheckpoints[context.sceneIndex] as V2PipelineStage5SceneCheckpointRecord | undefined;
        if (!saved || typeof saved !== 'object') {
          if (sceneCheckpoints.length > context.sceneIndex) {
            await persistSceneCheckpoints(sceneCheckpoints.slice(0, context.sceneIndex));
          }
          return null;
        }
        const expectedDigest = await sceneInputDigest(context);
        const { input_digest: _inputDigest, output_digest: _outputDigest, ...outputPayload } = saved;
        const actualOutputDigest = await hash(outputPayload);
        const snapshot = validateStage5SceneCheckpoint(saved, context);
        if (
          !/^[a-f0-9]{64}$/.test(saved.input_digest ?? '') ||
          saved.input_digest !== expectedDigest ||
          !/^[a-f0-9]{64}$/.test(saved.output_digest ?? '') ||
          saved.output_digest !== actualOutputDigest ||
          !snapshot
        ) {
          await persistSceneCheckpoints(sceneCheckpoints.slice(0, context.sceneIndex));
          return null;
        }
        return snapshot;
      },
      onSceneComplete: async (context: Stage5SceneCheckpointContext, snapshot: import('../../core/stage5ShotPromptEngine').Stage5SceneCheckpointSnapshot) => {
        abortIfNeeded(o.signal);
        const base: Omit<V2PipelineStage5SceneCheckpointRecord, 'input_digest' | 'output_digest'> = {
          scene_id: snapshot.sceneId,
          scene_index: snapshot.sceneIndex,
          shots: structuredClone(snapshot.shots) as unknown as Array<Record<string, unknown>>,
          visual_lock_block: snapshot.visualLockBlock,
          warnings: [...snapshot.warnings],
          normalizationEvents: structuredClone(snapshot.normalizationEvents),
          retryEvents: structuredClone(snapshot.retryEvents),
          scene_end_state: snapshot.sceneEndState,
        };
        const inputDigest = await sceneInputDigest(context);
        const outputDigest = await hash(base);
        const checkpoint: V2PipelineStage5SceneCheckpointRecord = {
          ...base,
          input_digest: inputDigest,
          output_digest: outputDigest,
        };
        await persistSceneCheckpoints([
          ...sceneCheckpoints.slice(0, context.sceneIndex),
          checkpoint,
        ]);
      },
    };

    const s5 = d.stage5
      ? await d.stage5(s2, s3, s4, rawFor(o, d, 5, raw))
      : await generateStage5ChapterShots(joined, rawFor(o, d, 5, raw), stage5Options);
    abortIfNeeded(o.signal);
    await requireOwnedStage5Chapter();
    assertContiguousStage5ShotIds(s5.shots);
    if (!d.stage5 && sceneCheckpoints.length !== joined.scenes.length) {
      throw new Error('Stage 5 scene checkpoints are incomplete; refusing to complete the chapter.');
    }

    const owned = await requireOwnedStage5Chapter();
    const completedPipeline = structuredClone(owned.pipeline);
    const completedChapter = completedPipeline.chapters.find((chapter) => chapter.chapter_number === chapterNumber)!;
    completedChapter.status = 'completed';
    completedChapter.stale = false;
    completedChapter.prevChapterDigest = digest;
    completedChapter.stage3 = record(s3);
    completedChapter.stage4 = record(s4);
    completedChapter.stage5 = record(s5);
    completedChapter.shots = shotsToRecords(chapterNumber, s5, {
      canon_id: provenance.canon_id,
      canon_content_hash: provenance.canon_content_hash,
    });
    completedChapter.completedSceneIds = s4.scenes.map((scene) => scene.id);
    delete completedChapter.stage5SceneCheckpoints;
    delete completedChapter.stage5RunId;
    const allDone = Array.from({ length: completedPipeline.targetChapters ?? 0 }, (_, i) =>
      completedPipeline.chapters.find((c) => c.chapter_number === i + 1))
      .every((c) => c?.status === 'completed' && !c.stale);
    completedPipeline.status = allDone ? 'completed' : 'running';
    const completedSave = await persist(o, completedPipeline, 5, chapterNumber, [1, 2, 3, 4, 5], save, owned.project.project.updated_at);
    stage5CompletionUpdatedAt = completedSave.project.updated_at;
    abortIfNeeded(o.signal);
    Object.assign(p, completedPipeline);
    const completedProject = await projectOf(o);
    abortIfNeeded(o.signal);
    return completedProject;
  } catch (error) {
    const cancelled = o.signal?.aborted || (error as Error)?.name === 'AbortError';
    if (stage5RunId) {
      if (!stage5OwnershipLost) {
        try {
          const latest = await projectOf(o);
          const latestPipeline = pipelineOf(latest);
          const latestChapter = latestPipeline?.chapters.find((chapter) => chapter.chapter_number === chapterNumber);
          const stillOwnsRun = latestChapter?.stage5RunId === stage5RunId;
          const completionNeedsCancellationRollback = cancelled &&
            stage5CompletionUpdatedAt !== null &&
            latest.project.updated_at === stage5CompletionUpdatedAt &&
            latestChapter?.status === 'completed';
          if (latestPipeline && latestChapter && (stillOwnsRun || completionNeedsCancellationRollback)) {
            const failedPipeline = structuredClone(latestPipeline);
            const failedChapter = failedPipeline.chapters.find((chapter) => chapter.chapter_number === chapterNumber)!;
            failedChapter.status = cancelled ? 'cancelled' : 'failed';
            failedChapter.shots = [];
            delete failedChapter.stage5;
            delete failedChapter.completedSceneIds;
            delete failedChapter.stage5RunId;
            if (completionNeedsCancellationRollback) {
              failedChapter.stage5SceneCheckpoints = structuredClone(sceneCheckpoints);
            }
            failedPipeline.status = cancelled ? 'cancelled' : 'failed';
            failedPipeline.updated_at = now(o);
            const budget = ensureStudioS1S5CallBudget(b);
            failedPipeline.callBudget = { used: budget.used };
            await save(o.ownerUid, o.projectId, { v2Pipeline: failedPipeline }, o.repo, latest.project.updated_at);
            Object.assign(p, failedPipeline);
          }
        } catch { /* retain the original generation or storage failure */ }
      }
    } else {
      p.status = cancelled ? 'cancelled' : 'failed';
      p.updated_at = now(o);
      try {
        const latest = await projectOf(o);
        const latestPipeline = pipelineOf(latest);
        const stillOwnsProjectVersion = latest.project.updated_at === expectedUpdatedAt &&
          latestPipeline?.stage1ApprovedHash === p.stage1ApprovedHash &&
          latestPipeline?.stage2ApprovedHash === p.stage2ApprovedHash;
        if (latestPipeline && stillOwnsProjectVersion) {
          const failedPipeline = structuredClone(latestPipeline);
          const latestChapter = failedPipeline.chapters.find((chapter) => chapter.chapter_number === chapterNumber);
          const chapterStatus: NonNullable<V2PipelineChapterRecord['status']> = cancelled ? 'cancelled' : 'failed';
          const failedChapter = {
            ...(latestChapter ?? {}),
            ...(chapterRecord ?? {}),
            chapter_number: chapterNumber,
            status: chapterStatus,
            stale: false,
            prevChapterDigest: digest,
            shots: [],
          };
          if (!chapterRecord?.stage3) delete failedChapter.stage3;
          if (!chapterRecord?.stage4) delete failedChapter.stage4;
          if (!chapterRecord?.stage5SceneCheckpoints) delete failedChapter.stage5SceneCheckpoints;
          delete failedChapter.stage5;
          delete failedChapter.completedSceneIds;
          delete failedChapter.stage5RunId;
          failedPipeline.chapters = [
            ...failedPipeline.chapters.filter((chapter) => chapter.chapter_number !== chapterNumber),
            failedChapter,
          ].sort((left, right) => left.chapter_number - right.chapter_number);
          failedPipeline.status = cancelled ? 'cancelled' : 'failed';
          failedPipeline.updated_at = now(o);
          const budget = ensureStudioS1S5CallBudget(b);
          failedPipeline.callBudget = { used: budget.used };
          await save(o.ownerUid, o.projectId, { v2Pipeline: failedPipeline }, o.repo, latest.project.updated_at);
          Object.assign(p, failedPipeline);
        }
      } catch { /* retain the original generation or storage failure */ }
    }
    throw error;
  } finally {
    raw?.dispose?.();
    b.signal = previous.signal;
    b.s1S5Policy = previous.policy;
    b.s1S5Stage = previous.stage;
    b.s1S5CallBudget = previous.budget;
  }
}
