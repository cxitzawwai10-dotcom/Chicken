import type { StudioByokContext } from '../../core/ai/studioAiClient';
import { ensureStudioS1S5CallBudget, STUDIO_S1S5_CALL_LIMIT } from '../../core/ai/studioAiSession';
import type { WorkflowPoolEvent } from '../../core/ai/apiKeyPoolManager';
import { resolveApprovedBlueprintVersion, validateBlueprintPointerIntegrity } from '../../core/blueprintHash';
import type { Stage1Idea } from '../../core/stage1IdeaEngine';
import {
  generateStage2Outline,
  type Stage2Outline,
  type Stage2OutlineInput,
} from '../../core/stage2OutlineEngine';
import {
  buildStage3ChapterBeatsPrompt,
  mapStage2ChapterToStage3Input,
  validateStage3ChapterBeatsJson,
  type Stage3ChapterBeatsInput,
  type Stage3ChapterBeatsResult,
} from '../../core/stage3ChapterBeatsEngine';
import {
  buildStage4ChapterBlueprintPrompt,
  mapStage3ChapterToStage4Input,
  validateStage4ChapterBlueprintJson,
  type Stage4ChapterBlueprint,
  type Stage4ChapterBlueprintInput,
} from '../../core/stage4ChapterBlueprintEngine';
import {
  buildStage5SceneInputs,
  generateStage5ChapterShots,
  type Stage5ChapterShots,
} from '../../core/stage5ShotPromptEngine';
import type {
  NovelProject,
  ProductionCheckpoint,
  V2PipelineChapterRecord,
  V2PipelineRecord,
} from '../../core/types';
import {
  nativeSaveProjectPatch,
} from '../../core/storage/nativeStudioService';
import type { StorageRepository } from '../../core/storage/StorageRepository';
import { createV1ByokGenerateRaw } from './v1ByokGenerateRaw';
import { mapV2Stage5ShotToThreeBoxes } from './stage5ThreeBoxAdapter';

const STAGE_LABELS = [
  'Approved Blueprint projection',
  'Stage 2 outline',
  'Stage 3 chapter beats',
  'Stage 4 chapter blueprint',
  'Stage 5 shot prompts',
] as const;

export interface V2S1S5OrchestratorOptions {
  ownerUid: string;
  projectId: string;
  byok: StudioByokContext;
  repo: StorageRepository;
  signal?: AbortSignal;
}

export interface V2S1S5StageRunners {
  stage2(input: Stage2OutlineInput, generateRaw: (prompt: string) => Promise<string>): Promise<Stage2Outline>;
  stage3(input: Stage3ChapterBeatsInput, generateRaw: (prompt: string) => Promise<string>): Promise<Stage3ChapterBeatsResult>;
  stage4(input: Stage4ChapterBlueprintInput, generateRaw: (prompt: string) => Promise<string>): Promise<Stage4ChapterBlueprint>;
  stage5(stage2: Stage2Outline, stage3: Stage3ChapterBeatsResult, stage4: Stage4ChapterBlueprint, generateRaw: (prompt: string) => Promise<string>): Promise<Stage5ChapterShots>;
}

export interface V2S1S5OrchestratorDependencies {
  stageRunners?: V2S1S5StageRunners;
  saveProjectPatch?: typeof nativeSaveProjectPatch;
  /** Optional deterministic transport for smoke tests; production uses the BYOK adapter. */
  generateRaw?: (stage: 2 | 3 | 4 | 5, prompt: string) => Promise<string>;
  onKeyRotation?: (rotation: NonNullable<V2PipelineRecord['keyRotations']>[number]) => void;
  onCallBudget?: (budget: NonNullable<V2PipelineRecord['callBudget']>) => void;
  /** Test/integration seam for deterministic WorkflowPoolEvent delivery. */
  onWorkflowPoolEvent?: (listener: (event: WorkflowPoolEvent) => void) => void;
  now?: () => string;
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`V2 S1-S5 blocked: approved Blueprint field "${field}" is missing.`);
  }
  return value.trim();
}

function projectVisualStyleId(project: NovelProject): Stage2OutlineInput['visual_style_id'] {
  const config = project.visualStyleConfig;
  const descriptor = [
    config?.animationType,
    config?.artStyle,
    config?.animationStyle,
    config?.customStyleValues?.artStyle,
    project.chatgpt_assistant_animation_type,
  ].filter((value): value is string => typeof value === 'string').join(' ').toLowerCase();
  if (!descriptor.trim()) {
    throw new Error('V2 S1-S5 blocked: active project has no explicit visual style configuration.');
  }
  if (/anime|2d|hand.?drawn/.test(descriptor)) return 'dark_2d_anime';
  if (/3d|three.?dimensional|stylized/.test(descriptor)) return 'stylized_3d';
  if (/film|realistic|live.?action|cinematic/.test(descriptor)) return 'realistic_film';
  throw new Error(`V2 S1-S5 blocked: visual style "${descriptor}" cannot be mapped to a supported V2 style without guessing.`);
}

/** A lossless, read-only projection of the approved canon into the existing S1 contract. */
export function buildV2Stage1FromApprovedBlueprint(version: NonNullable<ReturnType<typeof resolveApprovedBlueprintVersion>>): Stage1Idea {
  const main = version.main_story_info;
  const world = version.world_building;
  const plot = version.plot_architecture;
  const structure = version.story_structure;
  return {
    title: requiredText(main.title, 'main_story_info.title'),
    genre_tone: [
      ...(Array.isArray(main.genre) ? main.genre.filter((item) => typeof item === 'string' && item.trim()) : []),
      requiredText(main.tone, 'main_story_info.tone'),
    ].join(' / '),
    setting: requiredText(main.story_setting || world.setting_and_era, 'main_story_info.story_setting / world_building.setting_and_era'),
    hook: requiredText(structure.inciting_incident, 'story_structure.inciting_incident'),
    premise: requiredText(main.premise, 'main_story_info.premise'),
    stakes: requiredText(plot.central_conflict, 'plot_architecture.central_conflict'),
  };
}

function assertStage2CanonReferences(stage2: Stage2Outline, version: NonNullable<ReturnType<typeof resolveApprovedBlueprintVersion>>): void {
  const approvedRules = new Set(version.world_building.rules_and_constraints.map((item) => item.description.trim().toLocaleLowerCase()).filter(Boolean));
  if (!approvedRules.size) throw new Error('V2 S2 canon conflict: approved Blueprint contains no explicit world rules; refusing to invent Stage 2 rules.');
  const unsupportedRules = stage2.world_rule.filter((rule) => !approvedRules.has(rule.trim().toLocaleLowerCase()));
  if (unsupportedRules.length) throw new Error(`V2 S2 canon conflict: generated world rules are not present in the approved Blueprint: ${unsupportedRules.join('; ')}.`);
  const characterNames = new Set(version.character_architecture.map((item) => item.name.trim().toLocaleLowerCase()));
  const locationNames = new Set(version.world_building.locations.map((item) => item.name.trim().toLocaleLowerCase()));
  const unknownCharacters = stage2.characters.filter((item) => !characterNames.has(item.name.trim().toLocaleLowerCase()));
  const unknownLocations = stage2.locations.filter((item) => !locationNames.has(item.name.trim().toLocaleLowerCase()));
  if (unknownCharacters.length) {
    throw new Error(`V2 S2 canon conflict: generated character names are not present in the approved Blueprint: ${unknownCharacters.map((item) => item.name).join(', ')}.`);
  }
  if (unknownLocations.length) {
    throw new Error(`V2 S2 canon conflict: generated location names are not present in the approved Blueprint: ${unknownLocations.map((item) => item.name).join(', ')}.`);
  }
  const approvedChapters = version.chapter_outlines;
  if (stage2.chapters.length !== approvedChapters.length) {
    throw new Error('V2 S2 canon conflict: generated chapter count differs from the approved Blueprint.');
  }
  for (let index = 0; index < approvedChapters.length; index += 1) {
    const approved = approvedChapters[index];
    const generated = stage2.chapters[index];
    if (generated.ch !== approved.chapter_number || generated.title.trim() !== approved.title.trim()) {
      throw new Error(`V2 S2 canon conflict: chapter ${index + 1} number/title differs from the approved Blueprint.`);
    }
    if (!locationNames.has(generated.loc.trim().toLocaleLowerCase())) {
      throw new Error(`V2 S2 canon conflict: chapter ${generated.ch} references unapproved location "${generated.loc}".`);
    }
    const unknownChapterCharacters = generated.chars.filter((name) => !characterNames.has(name.trim().toLocaleLowerCase()));
    if (unknownChapterCharacters.length) {
      throw new Error(`V2 S2 canon conflict: chapter ${generated.ch} references unapproved characters: ${unknownChapterCharacters.join(', ')}.`);
    }
  }
}

/** Rebind generated names to the immutable Blueprint's stable IDs before S3-S5. */
function alignStage2IdsToApprovedBlueprint(
  stage2: Stage2Outline,
  version: NonNullable<ReturnType<typeof resolveApprovedBlueprintVersion>>,
): Stage2Outline {
  const characterIds = new Map(version.character_architecture.map((item) => [
    item.name.trim().toLocaleLowerCase(),
    item.character_id,
  ]));
  const locationIds = new Map(version.world_building.locations.map((item) => [
    item.name.trim().toLocaleLowerCase(),
    item.location_id,
  ]));
  const characters = stage2.characters.map((character) => {
    const id = characterIds.get(character.name.trim().toLocaleLowerCase());
    if (!id || !/^CHR_\d{2,}$/.test(id)) {
      throw new Error(`V2 S2 canon conflict: approved character "${character.name}" has no valid stable CHR_xx ID.`);
    }
    return { ...character, id };
  });
  const locations = stage2.locations.map((location) => {
    const id = locationIds.get(location.name.trim().toLocaleLowerCase());
    if (!id || !/^LOC_\d{2,}$/.test(id)) {
      throw new Error(`V2 S2 canon conflict: approved location "${location.name}" has no valid stable LOC_xx ID.`);
    }
    return { ...location, id };
  });
  return { ...stage2, characters, locations };
}

function toRecord(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function sanitizeTelemetryLabel(value: string): string {
  const match = /^key\s+(\d+)$/i.exec(value.trim());
  return (match ? 'Key ' + String(Number(match[1])).slice(0, 12) : 'Key').slice(0, 240);
}

function sanitizeTelemetryReason(value: string): string {
  const normalized = value.toLowerCase();
  if (/\b429\b|rate[ -]?limit/.test(normalized)) return 'HTTP 429 rate limit';
  if (/\b401\b|unauthori[sz]ed|invalid api key/.test(normalized)) return 'HTTP 401 unauthorized';
  if (/insufficient credits?/.test(normalized)) return 'Insufficient credits';
  if (/timeout|timed out|network|connection/.test(normalized)) return 'timeout/network';
  return 'Key rotation';
}

function makeCheckpoint(
  project: NovelProject,
  runId: string,
  stage: 1 | 2 | 3 | 4 | 5,
  chapterNumber: number | null,
  completedStages: Array<1 | 2 | 3 | 4 | 5>,
  savedAt: string,
): ProductionCheckpoint {
  return {
    checkpoint_id: `${project.project.project_id}_v2_${runId}`,
    saved_at: savedAt,
    paused_at: null,
    cancelled_at: null,
    progress_percent: (() => {
      const totalChapters = Math.max(1, project.story_blueprint?.chapter_outlines?.length ?? 1);
      const totalUnits = 2 + totalChapters * 3;
      const completedUnits = stage <= 2 ? stage : 2 + (Math.max(1, chapterNumber ?? totalChapters) - 1) * 3 + (stage - 2);
      return Math.min(100, Math.round((completedUnits / totalUnits) * 100));
    })(),
    current_stage_id: null,
    current_stage_number: stage,
    current_stage_label: STAGE_LABELS[stage - 1],
    current_shot_number: null,
    current_shot_id: null,
    current_task: chapterNumber === null
      ? `V2 S${stage}: ${STAGE_LABELS[stage - 1]}`
      : `V2 S${stage}: chapter ${chapterNumber}`,
    last_completed_stage_id: null,
    last_completed_stage_number: completedStages.length,
    last_completed_stage_label: completedStages.length ? STAGE_LABELS[completedStages.length - 1] : null,
    completed_stage_ids: [],
    completed_part_keys: [],
    completed_screenplay_chapter_ids: [],
    completed_shot_scene_ids: [],
    completed_first_frame_shot_ids: [],
    completed_last_frame_shot_ids: [],
    completed_motion_shot_ids: [],
    chapters_count: project.story_blueprint?.chapter_outlines?.length ?? 0,
    scenes_count: 0,
    shots_count: 0,
    generated_prompts_count: 0,
    story_title: project.project.title,
    prompt_snapshots: [],
  };
}

function mapStage5Shots(
  chapterNumber: number,
  chapter: Stage5ChapterShots,
  firstShotNumber: number,
): V2PipelineChapterRecord['shots'] {
  return chapter.shots.map((shot, index) => {
    const boxes = mapV2Stage5ShotToThreeBoxes(shot);
    return {
      shot_id: shot.shotId,
      chapter_number: chapterNumber,
      shot_number: firstShotNumber + index,
      ...(typeof shot.first_frame_state === 'string' && shot.first_frame_state.trim()
        ? { first_frame_state: shot.first_frame_state } : {}),
      ...(typeof shot.last_frame_state === 'string' && shot.last_frame_state.trim()
        ? { last_frame_state: shot.last_frame_state } : {}),
      ...(typeof shot.scene_end_state === 'string' && shot.scene_end_state.trim()
        ? { scene_end_state: shot.scene_end_state } : {}),
      three_boxes: boxes,
      stage5_output: toRecord(shot),
    };
  });
}

function defaultStageRunners(): V2S1S5StageRunners {
  return {
    stage2: (input, raw) => generateStage2Outline(input, raw),
    stage3: (input, raw) => {
      const prompt = buildStage3ChapterBeatsPrompt(input);
      return raw(prompt).then((response) => {
        const validated = validateStage3ChapterBeatsJson(response, input);
        if (!validated.success) throw new Error(validated.diagnostics.map((item) => item.message).join(' '));
        return validated.data;
      });
    },
    stage4: (input, raw) => raw(buildStage4ChapterBlueprintPrompt(input)).then((response) => {
      const validated = validateStage4ChapterBlueprintJson(response, input);
      if (!validated.success) throw new Error(validated.diagnostics.map((item) => item.message).join(' '));
      return validated.data;
    }),
    stage5: (stage2, stage3, stage4, raw) =>
      generateStage5ChapterShots(buildStage5SceneInputs(stage2, stage3, stage4), raw),
  };
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) {
    const error = new Error('V2 S1-S5 orchestration cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

/**
 * Runs the production V2 pipeline against the active persisted project.
 * V2 results are written only to NovelProject.v2Pipeline; legacy scenes/shots and
 * the approved Blueprint are never patched or normalized by this service.
 */
export async function runV2S1S5Orchestration(
  options: V2S1S5OrchestratorOptions,
  dependencies: V2S1S5OrchestratorDependencies = {},
): Promise<NovelProject> {
  const { ownerUid, projectId, byok, repo } = options;
  const savePatch = dependencies.saveProjectPatch ?? nativeSaveProjectPatch;
  const now = dependencies.now ?? (() => new Date().toISOString());
  const project = await repo.getProject(ownerUid, projectId);
  if (!project) throw new Error('V2 S1-S5 blocked: active project was not found for this owner.');
  const workspace = await repo.getWorkspaceState(ownerUid);
  if (workspace?.active_project_id !== projectId) {
    throw new Error('V2 S1-S5 blocked: requested project is not the active workspace project.');
  }
  const blueprintRecord = project.story_blueprint;
  const pointerIntegrity = validateBlueprintPointerIntegrity(blueprintRecord);
  if (blueprintRecord?.blueprint_schema_version !== 1 || blueprintRecord.migration_review_required === true || pointerIntegrity.corrupted) {
    throw new Error('V2 S1-S5 blocked: Blueprint schema/migration review or pointer integrity gate failed.');
  }
  const approvedVersion = resolveApprovedBlueprintVersion(blueprintRecord);
  if (!approvedVersion || approvedVersion.status !== 'approved') {
    throw new Error('V2 S1-S5 blocked: no integrity-verified approved Blueprint version exists.');
  }
  const canonSnapshot = structuredClone(approvedVersion);
  const canonBefore = JSON.stringify(canonSnapshot);
  const targetChapters = canonSnapshot.chapter_outlines.length;
  if (!Number.isInteger(targetChapters) || targetChapters < 1 || targetChapters > 12) {
    throw new Error(`V2 S1-S5 blocked: approved Blueprint chapter count ${targetChapters} is outside the supported 1–12 range.`);
  }
  for (const [index, chapter] of canonSnapshot.chapter_outlines.entries()) {
    if (chapter.chapter_number !== index + 1 || !chapter.title.trim() || !chapter.objective.trim() || !chapter.key_turning_point.trim()) {
      throw new Error(`V2 S1-S5 blocked: approved Blueprint chapter ${index + 1} is missing ordered title/objective/key-turning-point data.`);
    }
  }
  if (!canonSnapshot.world_building.locations.length || !canonSnapshot.character_architecture.length) {
    throw new Error('V2 S1-S5 blocked: approved Blueprint must contain explicit characters and locations.');
  }
  const visualStyleId = projectVisualStyleId(project);
  const stage1 = buildV2Stage1FromApprovedBlueprint(canonSnapshot);
  const stage2Input: Stage2OutlineInput = {
    idea: stage1,
    target_chapters: targetChapters,
    visual_style_id: visualStyleId,
    ...(canonSnapshot.character_architecture.find((item) => /protagonist/i.test(item.role))?.name
      ? { protagonist_name: canonSnapshot.character_architecture.find((item) => /protagonist/i.test(item.role))!.name }
      : {}),
    ending_hint: JSON.stringify({
      approved_blueprint_id: blueprintRecord!.blueprint_id,
      approved_version_id: canonSnapshot.version_id,
      main_story_info: canonSnapshot.main_story_info,
      story_structure: canonSnapshot.story_structure,
      character_architecture: canonSnapshot.character_architecture,
      world_building: canonSnapshot.world_building,
      plot_architecture: canonSnapshot.plot_architecture,
      ending_architecture: canonSnapshot.ending_architecture,
      chapter_outlines: canonSnapshot.chapter_outlines,
    }),
  };
  const controller = new AbortController();
  const upstreamSignal = options.signal ?? byok.signal;
  const abortUpstream = () => controller.abort();
  if (upstreamSignal?.aborted) controller.abort();
  else upstreamSignal?.addEventListener('abort', abortUpstream, { once: true });
  const previousByokSignal = byok.signal;
  const previousPolicy = byok.s1S5Policy;
  const previousStage = byok.s1S5Stage;
  const previousBudget = byok.s1S5CallBudget;
  const runId = `V2_${projectId}_${Date.now()}`;
  const provenance = {
    blueprint_version_number: canonSnapshot.version_number,
    blueprint_version_id: canonSnapshot.version_id,
    blueprint_content_hash: canonSnapshot.content_hash,
    recorded_at: now(),
  };
  const callBudgetState = ensureStudioS1S5CallBudget(byok);
  const pipeline: V2PipelineRecord = {
    schema_version: 1,
    status: 'running',
    blueprint_provenance: provenance,
    stage1,
    chapters: [],
    warnings: [],
    keyRotations: [],
    callBudget: { used: callBudgetState.used, limit: STUDIO_S1S5_CALL_LIMIT, remaining: Math.max(0, STUDIO_S1S5_CALL_LIMIT - callBudgetState.used) },
    checkpoint: { stage: 1, chapter_number: null, completed_stages: [], updated_at: now() },
    updated_at: now(),
  };
  const runners = dependencies.stageRunners ?? defaultStageRunners();
  let savedProject = project;
  const capturePoolEvent = (event: WorkflowPoolEvent) => {
    if (event.type !== 'key_rotated') return;
    const rotation = {
      fromLabel: sanitizeTelemetryLabel(event.fromKeyName),
      toLabel: sanitizeTelemetryLabel(event.toKeyName),
      reason: sanitizeTelemetryReason(event.reason),
      ...(byok.s1S5Stage ? { stage: byok.s1S5Stage } : {}),
      timestamp: now(),
    };
    pipeline.keyRotations = [...(pipeline.keyRotations ?? []), rotation];
    dependencies.onKeyRotation?.(rotation);
  };
  dependencies.onWorkflowPoolEvent?.(capturePoolEvent);
  const persist = async (
    stage: 1 | 2 | 3 | 4 | 5,
    chapterNumber: number | null,
    completedStages: Array<1 | 2 | 3 | 4 | 5>,
    status: V2PipelineRecord['status'] = 'running',
  ) => {
    pipeline.status = status;
    pipeline.checkpoint = { stage, chapter_number: chapterNumber, completed_stages: [...completedStages], updated_at: now() };
    pipeline.updated_at = now();
    const budget = ensureStudioS1S5CallBudget(byok);
    pipeline.callBudget = {
      used: budget.used,
      limit: STUDIO_S1S5_CALL_LIMIT,
      remaining: Math.max(0, STUDIO_S1S5_CALL_LIMIT - budget.used),
    };
    dependencies.onCallBudget?.(pipeline.callBudget);
    savedProject = await savePatch(ownerUid, projectId, { v2Pipeline: structuredClone(pipeline) }, repo);
    const checkpoint = makeCheckpoint(savedProject, runId, stage, chapterNumber, completedStages, now());
    if (status === 'cancelled') checkpoint.cancelled_at = now();
    await repo.saveCheckpoint({
      checkpoint_id: checkpoint.checkpoint_id,
      project_id: projectId,
      owner_uid: ownerUid,
      process_kind: 'process_02',
      status: status === 'completed' ? 'COMPLETED' : status === 'cancelled' ? 'CANCELLED' : status === 'failed' ? 'ERROR' : 'RUNNING',
      novel_snapshot_digest: provenance.blueprint_content_hash,
      checkpoint,
      updated_at: checkpoint.saved_at,
    });
  };
  const pooledGenerateRawRef: { current: ReturnType<typeof createV1ByokGenerateRaw> | null } = { current: null };
  const rawForStage = (stage: 2 | 3 | 4 | 5) => {
    byok.s1S5Stage = stage;
    if (dependencies.generateRaw) {
      return (prompt: string) => dependencies.generateRaw!(stage, prompt);
    }
    if (dependencies.stageRunners) return async (_prompt: string): Promise<string> => {
      throw new Error('Injected V2 stage runner must not dispatch a provider request.');
    };
    if (!pooledGenerateRawRef.current) {
      pooledGenerateRawRef.current = createV1ByokGenerateRaw(byok, { onPoolEvent: capturePoolEvent });
    }
    return pooledGenerateRawRef.current;
  };

  try {
    byok.signal = controller.signal;
    byok.s1S5Policy = true;
    byok.s1S5CallBudget = previousBudget ?? { used: 0 };
    ensureStudioS1S5CallBudget(byok);
    await persist(1, null, []);
    throwIfAborted(controller.signal);

    const stage2Raw = rawForStage(2);
    const approvedCanonInstruction = [
      'APPROVED BLUEPRINT CANON LOCK (READ ONLY):',
      'The following approved version is the sole source of story canon. Do not create, rename, omit, or alter approved characters, locations, chapter titles, world rules, events, or ending facts.',
      stage2Input.ending_hint!,
    ].join('\n');
    const generatedStage2 = await runners.stage2(stage2Input, (prompt) => stage2Raw(`${prompt}\n\n${approvedCanonInstruction}`));
    throwIfAborted(controller.signal);
    assertStage2CanonReferences(generatedStage2, canonSnapshot);
    const stage2 = alignStage2IdsToApprovedBlueprint(generatedStage2, canonSnapshot);
    pipeline.stage2 = toRecord(stage2);
    pipeline.warnings.push(...stage2.warnings.map((warning) => warning.message));
    await persist(2, null, [1]);

    let previousChapterEnding: string | null = null;
    let nextShotNumber = 1;
    for (const chapter of stage2.chapters) {
      throwIfAborted(controller.signal);
      const completedStages: Array<1 | 2 | 3 | 4 | 5> = [1, 2];
      const saveChapterStage = (patch: Partial<V2PipelineChapterRecord>) => {
        const existing = pipeline.chapters.find((item) => item.chapter_number === chapter.ch);
        const updated: V2PipelineChapterRecord = {
          chapter_number: chapter.ch,
          shots: [],
          ...(existing ?? {}),
          ...patch,
        };
        pipeline.chapters = [...pipeline.chapters.filter((item) => item.chapter_number !== chapter.ch), updated];
      };
      const stage3Input = mapStage2ChapterToStage3Input(
        { title: stage1.title, genre_tone: stage1.genre_tone, visualStyleId },
        chapter,
        stage2,
        previousChapterEnding,
      );
      const stage3 = await runners.stage3(stage3Input, rawForStage(3));
      throwIfAborted(controller.signal);
      saveChapterStage({ stage3: toRecord(stage3) });
      completedStages.push(3);
      await persist(3, chapter.ch, completedStages);
      const stage4Input = mapStage3ChapterToStage4Input(
        { chapterNumber: stage3.chapterNumber, beats: stage3.beats },
        stage2,
        previousChapterEnding,
      );
      const stage4 = await runners.stage4(stage4Input, rawForStage(4));
      throwIfAborted(controller.signal);
      saveChapterStage({ stage4: toRecord(stage4) });
      completedStages.push(4);
      await persist(4, chapter.ch, completedStages);
      const stage5 = await runners.stage5(stage2, stage3, stage4, rawForStage(5));
      throwIfAborted(controller.signal);
      const shots = mapStage5Shots(chapter.ch, stage5, nextShotNumber);
      nextShotNumber += shots.length;
      const missingSceneSlugline = stage4.scenes.some((scene) => {
        const record = scene as unknown as Record<string, unknown>;
        return !['INT', 'EXT', 'INT/EXT'].includes(String(record.interior_or_exterior ?? '')) ||
          !['DAY', 'NIGHT', 'DUSK', 'DAWN'].includes(String(record.day_or_night ?? ''));
      });
      if (missingSceneSlugline) pipeline.warnings.push(`Chapter ${chapter.ch}: Stage 4 does not provide valid INT/EXT or DAY/NIGHT; these required legacy scene fields remain unresolved and no legacy SceneRecord was created.`);
      saveChapterStage({ stage5: toRecord(stage5), shots });
      pipeline.warnings.push(...stage5.warnings);
      previousChapterEnding = stage4.state_out;
      completedStages.push(5);
      await persist(5, chapter.ch, completedStages);
    }
    if (JSON.stringify(canonSnapshot) !== canonBefore) {
      throw new Error('V2 S1-S5 integrity error: approved Blueprint snapshot was mutated during orchestration.');
    }
    pipeline.status = 'completed';
    await persist(5, null, [1, 2, 3, 4, 5], 'completed');
    return savedProject;
  } catch (error) {
    const cancelled = controller.signal.aborted || (error as Error)?.name === 'AbortError';
    try {
      await persist(pipeline.checkpoint.stage, pipeline.checkpoint.chapter_number, pipeline.checkpoint.completed_stages, cancelled ? 'cancelled' : 'failed');
    } catch {
      // Preserve the original generation/cancellation error if persistence also fails.
    }
    throw error;
  } finally {
    pooledGenerateRawRef.current?.dispose?.();
    upstreamSignal?.removeEventListener('abort', abortUpstream);
    byok.signal = previousByokSignal;
    byok.s1S5Policy = previousPolicy;
    byok.s1S5Stage = previousStage;
    byok.s1S5CallBudget = previousBudget;
  }
}
