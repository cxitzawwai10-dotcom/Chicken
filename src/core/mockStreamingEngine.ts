import {
  allocateId,
  applyCompleteNovelEditsTransaction,
  applyPartDraft,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  approveStoryArchitecture,
  buildFlowAllShotsExport,
  buildNovelExport,
  canConvertChapterToScreenplay,
  canGeneratePart,
  createBlankScene,
  normalizeProject,
  nowIso,
  rejectChapterTransaction,
  rejectCompleteNovelTransaction,
  rejectPartTransaction,
  rejectStoryArchitecture,
  updateCinematicIntelligenceTransaction,
} from './studioEngine';
import {
  applyGeneratedStoryBlueprint,
  approveStoryBlueprintTransaction,
  rejectStoryBlueprintTransaction,
  restoreBlueprintVersionTransaction,
  updateBlueprintSectionTransaction,
  updateSingleChapterOutlineInBlueprintTransaction,
} from './blueprintEngine';
import {
  applyNovelOutlineDraftToProject,
  type NovelOutlineDraft,
} from './novelOutlineEngine';
import {
  applySingleChapterDraft,
  approveSingleChapterTransaction,
  buildCompleteNovelAssemblyReport,
  canGenerateSingleChapter,
  createEmptyMemoryUpdateProposal,
  markChapterGenerationInterruptedOrFailed,
  rejectSingleChapterTransaction,
  restoreChapterVersionTransaction,
  type CompleteNovelAssemblyReport,
  type SingleChapterDraftPayload,
} from './chapterGenerationEngine';
import { validateChapterContinuityAgainstMemory } from './continuityMemoryEngine';
import { planChapterChunks } from './chapterBudgetPlanner';
import {
  executeWithRetryPolicy,
  type FailureRecoveryDecision,
} from './apiBudgetEngine';
import { normalizeGenerationBudgetSettings } from './generationBudgetSettings';
import {
  runCinematicProductionPipeline,
  runNovelCreationPipeline,
  runSingleChapterPipeline,
  type PipelineAiGenerators,
  type ProductionControlSignal,
} from './autoPipeline';
import {
  buildMockStoryArchitecture,
  convertMockChapterToScenes,
  generateMockFullStoryBlueprint,
  generateMockNovelPartWithValidation,
  generateMockShotsForScene,
  generateMockStoryConcept,
  generateMockStoryIdeas,
  interpretMockStoryInput,
  refineMockShotPrompts,
  regenerateMockBlueprintSection,
  regenerateMockChapterOutline,
  regenerateMockSingleShot,
  revalidateMockEditedPart,
  validateMockPartContent,
} from './mockAiEngine';
import {
  buildCinematicIntelligenceFromProject,
} from './cinematicIntelligence';
import { AiClientError, createAbortedRequestError } from './ai/errors';
import { PromptAssemblyEngine } from './localFoundation/promptAssemblyEngine';
import type { AssembledProjectPromptsPackage } from './localFoundation/types';
import { analyzeAndApplyShotSequenceTransitions } from './shotTransitionEngine';
import {
  loadMockLogsState,
  recordApiProcessResult,
  upsertStreamingResult,
  type MockFaultMode,
  type MockStreamSpeed,
  type StudioLogPageScope,
} from './mockModeStore';
import { createDefaultProcessExecutionState } from './notificationStages';
import {
  createEmptyTwoStageProcessRecord,
  validateApprovedNovelSnapshotForProcess02,
} from './twoStageProcess';
import type {
  BlueprintSectionKey,
  ChapterChunkState,
  ChapterOutlineItem,
  ChatGptImportRecord,
  CinematicIntelligenceData,
  MyOwnStoryConfig,
  NovelProject,
  PartRecord,
  ProcessExecutionState,
  SceneRecord,
  ShotRecord,
  StoryBlueprintRecord,
  StoryCreationMode,
  StoryIdeaItem,
  StoryInputForm,
  VisualStyleConfig,
  WorkflowNotificationEvent,
} from './types';
import { normalizeVisualStyleConfig } from './visualStyleConfig';

const localPromptEngine = new PromptAssemblyEngine();

export function getMockStreamDelayMs(speed: MockStreamSpeed): number {
  if (speed === 'instant') return 0;
  if (speed === 'fast') return 14;
  if (speed === 'normal') return 42;
  return 90;
}

export interface MockStreamOptions {
  operation: string;
  processScope?: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  fullText: string;
  speed?: MockStreamSpeed;
  chunkSize?: number;
  signal?: AbortSignal;
  faultMode?: MockFaultMode;
  onChunk?: (chunk: string, accumulatedText: string, progressPercent: number) => void;
}

export interface MockStreamOutcome {
  streamId: string;
  fullText: string;
  chunksReceived: number;
  totalChunks: number;
  durationMs: number;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    if (signal?.aborted) {
      return Promise.reject(createAbortedRequestError());
    }
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortedRequestError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortedRequestError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runMockTextStream(
  options: MockStreamOptions
): Promise<MockStreamOutcome> {
  const startedAt = Date.now();
  const logsState = loadMockLogsState();
  const speed = options.speed ?? logsState.streamSpeed;
  const faultMode = options.faultMode ?? 'none';
  const streamId = `STRM_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  let sourceText = options.fullText;
  if (faultMode === 'empty_output') {
    sourceText = '';
  } else if (faultMode === 'truncated_output') {
    sourceText = sourceText.slice(0, 28);
  } else if (faultMode === 'malformed_json') {
    sourceText = '{"novel_text": "BROKEN_JSON_STREAM_UNTERMINATED';
  } else if (faultMode === 'continuity_conflict') {
    sourceText = `${sourceText}\n\n[CONTINUITY_CONFLICT: 1998 era character suddenly checked smartphone GPS tracker]`;
  }

  const chunkSize = Math.max(18, options.chunkSize ?? 48);
  const chunks: string[] = [];
  for (let i = 0; i < sourceText.length; i += chunkSize) {
    chunks.push(sourceText.slice(i, i + chunkSize));
  }
  if (chunks.length === 0) {
    chunks.push('');
  }

  const totalChunks = chunks.length;
  const delayMs = getMockStreamDelayMs(speed);
  let accumulated = '';

  upsertStreamingResult({
    id: streamId,
    ...(options.processScope ? { processScope: options.processScope } : {}),
    ...(options.pageScope ? { pageScope: options.pageScope } : {}),
    operation: options.operation,
    speed,
    chunksReceived: 0,
    totalChunks,
    progressPercent: 0,
    status: 'STREAMING',
    previewSnippet: 'Starting mock stream...',
  });

  try {
    for (let idx = 0; idx < chunks.length; idx++) {
      if (options.signal?.aborted) {
        throw createAbortedRequestError();
      }

      if (idx === 0 && faultMode === 'rate_limit_429') {
        const rateErr = new AiClientError({
          code: 'PROVIDER_RATE_LIMITED',
          statusCode: 429,
          retryable: true,
          retryAfterMs: speed === 'instant' ? 25 : 220,
          message: 'Simulated HTTP 429 Rate Limit Exceeded (Retry-After: 1s).',
        });
        upsertStreamingResult({
          id: streamId,
          ...(options.processScope ? { processScope: options.processScope } : {}),
          ...(options.pageScope ? { pageScope: options.pageScope } : {}),
          operation: options.operation,
          speed,
          chunksReceived: 0,
          totalChunks,
          progressPercent: 0,
          status: 'FAILED',
          previewSnippet: '(Simulated 429 Rate Limit)',
          errorMessage: rateErr.message,
        });
        throw rateErr;
      }

      if (idx === 0 && faultMode === 'quota_exhausted') {
        const quotaErr = new AiClientError({
          code: 'INSUFFICIENT_CREDITS',
          statusCode: 402,
          retryable: false,
          message: 'Simulated Provider Quota / Billing Credits Exhausted.',
        });
        upsertStreamingResult({
          id: streamId,
          ...(options.processScope ? { processScope: options.processScope } : {}),
          ...(options.pageScope ? { pageScope: options.pageScope } : {}),
          operation: options.operation,
          speed,
          chunksReceived: 0,
          totalChunks,
          progressPercent: 0,
          status: 'FAILED',
          previewSnippet: '(Simulated Quota Exhausted)',
          errorMessage: quotaErr.message,
        });
        throw quotaErr;
      }

      if (idx === 0 && faultMode === 'timeout') {
        const timeoutErr = new AiClientError({
          code: 'REQUEST_TIMEOUT',
          statusCode: 408,
          retryable: true,
          message: 'Simulated Request Timeout while awaiting provider SSE stream.',
        });
        upsertStreamingResult({
          id: streamId,
          ...(options.processScope ? { processScope: options.processScope } : {}),
          ...(options.pageScope ? { pageScope: options.pageScope } : {}),
          operation: options.operation,
          speed,
          chunksReceived: 0,
          totalChunks,
          progressPercent: 0,
          status: 'FAILED',
          previewSnippet: '(Simulated Stream Timeout)',
          errorMessage: timeoutErr.message,
        });
        throw timeoutErr;
      }

      if (faultMode === 'network_error' && idx === Math.min(1, chunks.length - 1)) {
        const netErr = new Error('Simulated Mock streaming network interruption.');
        upsertStreamingResult({
          id: streamId,
          ...(options.processScope ? { processScope: options.processScope } : {}),
          ...(options.pageScope ? { pageScope: options.pageScope } : {}),
          operation: options.operation,
          speed,
          chunksReceived: idx,
          totalChunks,
          progressPercent: Math.round((idx / totalChunks) * 100),
          status: 'FAILED',
          previewSnippet: accumulated.slice(0, 110) || '(Interrupted)',
          errorMessage: netErr.message,
        });
        throw netErr;
      }

      await sleepWithAbort(delayMs, options.signal);

      const chunk = chunks[idx];
      accumulated += chunk;
      const pct = Math.min(100, Math.round(((idx + 1) / totalChunks) * 100));
      options.onChunk?.(chunk, accumulated, pct);

      upsertStreamingResult({
        id: streamId,
        ...(options.processScope ? { processScope: options.processScope } : {}),
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        speed,
        chunksReceived: idx + 1,
        totalChunks,
        progressPercent: pct,
        status: idx + 1 === totalChunks ? 'COMPLETED' : 'STREAMING',
        previewSnippet: accumulated.replace(/\s+/g, ' ').trim().slice(0, 120) || '(Empty)',
      });
    }

    if (faultMode === 'malformed_json') {
      JSON.parse(accumulated); // Intentionally throws SyntaxError
    }

    return {
      streamId,
      fullText: accumulated,
      chunksReceived: totalChunks,
      totalChunks,
      durationMs: Math.max(1, Date.now() - startedAt),
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    if (isAbort) {
      upsertStreamingResult({
        id: streamId,
        ...(options.processScope ? { processScope: options.processScope } : {}),
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        speed,
        chunksReceived: accumulated ? Math.max(1, Math.floor(accumulated.length / chunkSize)) : 0,
        totalChunks,
        progressPercent: Math.round(
          (accumulated.length / Math.max(1, sourceText.length || 1)) * 100
        ),
        status: 'CANCELLED',
        previewSnippet: accumulated.slice(0, 100) || '(Cancelled before first chunk)',
        errorMessage: 'Stream cancelled by user.',
      });
    } else if (faultMode !== 'network_error') {
      upsertStreamingResult({
        id: streamId,
        ...(options.processScope ? { processScope: options.processScope } : {}),
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        speed,
        chunksReceived: totalChunks,
        totalChunks,
        progressPercent: 100,
        status: 'FAILED',
        previewSnippet: accumulated.slice(0, 100) || '(Failed)',
        errorMessage: err instanceof Error ? err.message : 'Mock stream error',
      });
    }
    throw err;
  }
}

export async function mockGenerateIdeasStep(
  project: NovelProject,
  hint?: string,
  batchIndex = 0,
  visualStyleConfig?: VisualStyleConfig,
  selectedIdeaId?: string | null,
  signal?: AbortSignal
): Promise<NovelProject> {
  const start = Date.now();
  const apiId = `MOCK_IDEAS_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  recordApiProcessResult({
    id: apiId,
    processScope: 'process_01',
    pageScope: 'page_01',
    operation: 'Generate Story Ideas',
    stage: 'STORY_INPUT',
    status: 'RUNNING',
    durationMs: 0,
    summary: hint?.trim()
      ? `Generating Burmese story ideas for "${hint.trim()}"...`
      : 'Generating Burmese story ideas locally...',
  });

  try {
    const working: NovelProject = visualStyleConfig
      ? {
          ...structuredClone(project),
          project_mode: 'mock',
          visualStyleConfig: normalizeVisualStyleConfig({
            ...visualStyleConfig,
            updated_at: nowIso(),
          }),
        }
      : { ...structuredClone(project), project_mode: 'mock' };

    const generated = generateMockStoryIdeas(working, hint, batchIndex);
    const streamText = generated
      .map((item, idx) => `${idx + 1}. ${item.title} — ${item.core_premise}`)
      .join(' | ');

    await runMockTextStream({
      operation: 'Generate Story Ideas',
      processScope: 'process_01',
      pageScope: 'page_01',
      fullText: streamText || 'မြန်မာဝတ္ထု စိတ်ကူးသစ်များ ထုတ်လုပ်နေသည်...',
      chunkSize: 28,
      signal,
    });

    const preserveId = selectedIdeaId ?? working.selected_idea_id ?? null;
    const preservedFavorites = working.novel_ideas.filter(
      (idea) =>
        idea.is_favorite ||
        idea.approval_status === 'approved' ||
        (preserveId !== null && idea.idea_id === preserveId)
    );
    working.novel_ideas = [
      ...generated,
      ...preservedFavorites.filter((fav) => !generated.some((g) => g.title === fav.title)),
    ];

    if (working.workflow.current_stage === 'story_input') {
      working.workflow.current_stage = 'story_idea';
    }
    working.workflow.approval_status = 'pending_user_approval';
    working.project.updated_at = nowIso();
    working.revision_history.push({
      revision_id: allocateId(working, 'REV'),
      timestamp: nowIso(),
      target_type: 'story_idea',
      target_id: working.project.project_id,
      version_id: null,
      action: 'MOCK_GENERATED_IDEAS',
      reason: hint?.trim()
        ? `[MOCK] Generated story ideas for hint: ${hint.trim()}`
        : '[MOCK] Generated story ideas locally',
    });

    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_01',
      operation: 'Generate Story Ideas',
      stage: 'STORY_INPUT',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Generated ${generated.length} Burmese story ideas locally (0 network calls).`,
    });

    return normalizeProject(working);
  } catch (err) {
    const isAbort =
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_01',
      operation: 'Generate Story Ideas',
      stage: 'STORY_INPUT',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - start,
      summary: isAbort
        ? 'Story idea generation cancelled.'
        : err instanceof Error
        ? err.message
        : 'Story idea generation failed.',
    });
    throw err;
  }
}

export async function mockIdeaActionStep(
  project: NovelProject,
  ideaId: string,
  action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT',
  payload?: { patch?: Partial<StoryIdeaItem>; reason?: string }
): Promise<NovelProject> {
  const start = Date.now();
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const idx = working.novel_ideas.findIndex((i) => i.idea_id === ideaId);
  if (idx < 0) throw new Error('Selected story idea not found.');
  const target = { ...working.novel_ideas[idx] };

  if (action === 'FAVORITE') {
    target.is_favorite = !target.is_favorite;
  } else if (action === 'EDIT' && payload?.patch) {
    Object.assign(target, payload.patch);
  } else if (action === 'APPROVE') {
    target.approval_status = 'approved';
    working.selected_idea_id = target.idea_id;
    working.story_input = {
      ...working.story_input,
      title: working.story_input.title.trim() || target.title,
      raw_idea: working.story_input.raw_idea.trim() || target.core_premise,
      genre: working.story_input.genre.trim() || target.genre,
      setting_and_era: working.story_input.setting_and_era.trim() || target.setting_and_era,
      theme: working.story_input.theme.trim() || target.main_theme,
      main_characters: working.story_input.main_characters.trim() || target.main_character_concept,
      central_conflict: working.story_input.central_conflict.trim() || target.central_conflict,
      planned_ending: working.story_input.planned_ending.trim() || target.planned_ending,
    };
    working.story_concept = generateMockStoryConcept(working, target);
    working.workflow.current_stage = 'story_concept';
    working.workflow.approval_status = 'pending_user_approval';
  } else if (action === 'REJECT') {
    target.approval_status = 'rejected';
    if (working.selected_idea_id === ideaId) working.selected_idea_id = null;
  }

  working.novel_ideas[idx] = target;
  working.project.updated_at = nowIso();

  recordApiProcessResult({
    operation: `Idea Action (${action})`,
    stage: 'STORY_IDEA',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Applied ${action} to idea ${ideaId}.`,
  });

  return normalizeProject(working);
}

export async function mockConceptActionStep(
  project: NovelProject,
  action: 'GENERATE' | 'REGENERATE' | 'EDIT' | 'APPROVE' | 'REJECT',
  payload?: {
    concept_summary?: string;
    logline?: string;
    target_tone?: string;
    visual_direction?: string;
    reason?: string;
    visual_style_config?: VisualStyleConfig;
  }
): Promise<NovelProject> {
  const start = Date.now();
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const ts = nowIso();

  if (payload?.visual_style_config) {
    working.visualStyleConfig = normalizeVisualStyleConfig({
      ...payload.visual_style_config,
      updated_at: ts,
    });
  }

  if (action === 'GENERATE' || action === 'REGENERATE') {
    const selectedIdea = working.novel_ideas.find(
      (i) => i.idea_id === working.selected_idea_id
    );
    working.story_concept = generateMockStoryConcept(working, selectedIdea);
    working.workflow.current_stage = 'story_concept';
    working.workflow.approval_status = 'pending_user_approval';
  } else if (action === 'EDIT') {
    working.story_concept = {
      ...working.story_concept,
      concept_summary: payload?.concept_summary ?? working.story_concept.concept_summary,
      logline: payload?.logline ?? working.story_concept.logline,
      target_tone: payload?.target_tone ?? working.story_concept.target_tone,
      visual_direction: payload?.visual_direction ?? working.story_concept.visual_direction,
      approval_status: 'pending_user_approval',
      updated_at: ts,
    };
  } else if (action === 'APPROVE') {
    working.story_concept = {
      ...working.story_concept,
      approval_status: 'approved',
      rejection_reason: null,
      updated_at: ts,
    };
    working.workflow.approval_status = 'approved';
  } else if (action === 'REJECT') {
    working.story_concept = {
      ...working.story_concept,
      approval_status: 'rejected',
      rejection_reason: payload?.reason || 'User requested concept revision',
      updated_at: ts,
    };
    working.workflow.approval_status = 'rejected';
  }

  working.project.updated_at = ts;
  recordApiProcessResult({
    operation: `Story Concept (${action})`,
    stage: 'STORY_CONCEPT',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Mock Story Concept ${action.toLowerCase()} completed.`,
  });

  return normalizeProject(working);
}

export async function mockInterpretInputStep(
  project: NovelProject,
  story_input: StoryInputForm,
  visualStyleConfig?: VisualStyleConfig
): Promise<NovelProject> {
  const start = Date.now();
  if (!story_input?.raw_idea?.trim()) {
    recordApiProcessResult({
      operation: 'Interpret Story Input',
      stage: 'INPUT_VALIDATION',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: 'Blocked: Story premise / raw_idea is required.',
    });
    throw new Error('ဇာတ်လမ်းအကြံဉာဏ် (Story Idea) ကို ဦးစွာ ထည့်သွင်းပါ။');
  }

  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const ts = nowIso();
  if (visualStyleConfig) {
    working.visualStyleConfig = normalizeVisualStyleConfig({
      ...visualStyleConfig,
      updated_at: ts,
    });
  }
  working.story_input = story_input;
  const profile = interpretMockStoryInput(story_input);
  if (story_input.title.trim()) {
    working.project.title = story_input.title.trim();
  } else if (profile.extracted_title !== 'unknown') {
    working.project.title = profile.extracted_title;
  }
  if (story_input.genre.trim()) {
    working.project.genre = story_input.genre
      .split(',')
      .map((g) => g.trim())
      .filter(Boolean);
  }
  working.input_profile = profile;
  if (!working.story_concept.concept_summary.trim()) {
    working.story_concept = generateMockStoryConcept(working, null);
  }
  working.workflow.current_stage = 'story_concept';
  working.workflow.generation_status = 'idle';
  working.active_job = null;
  working.project.updated_at = ts;

  recordApiProcessResult({
    operation: 'Interpret Story Input',
    stage: 'INPUT_VALIDATION',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Validated story input "${working.project.title}" with ${profile.missing_information_report.length} missing prompt hints.`,
  });

  return normalizeProject(working);
}

export async function mockBuildArchitectureStep(
  project: NovelProject,
  notes: string,
  visualStyleConfig?: VisualStyleConfig
): Promise<NovelProject> {
  const start = Date.now();
  if (!project.story_input.raw_idea?.trim() && !project.story_concept.concept_summary?.trim()) {
    recordApiProcessResult({
      operation: 'Build Story Architecture',
      stage: 'STORY_ARCHITECTURE',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: 'Blocked: Story Input or Concept is missing before architecture planning.',
    });
    throw new Error('Story Input or Story Concept is required before building architecture.');
  }

  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const ts = nowIso();
  if (visualStyleConfig) {
    working.visualStyleConfig = normalizeVisualStyleConfig({
      ...visualStyleConfig,
      updated_at: ts,
    });
  }

  const arch = buildMockStoryArchitecture(working, notes);
  working.project.title = arch.title;
  working.project.genre = arch.genre;
  working.story_bible = {
    ...arch.story_bible,
    status: 'draft',
    confirmed_facts: [],
    approved_at: null,
  };
  working.characters = arch.characters;
  working.world = {
    ...arch.world,
    status: 'draft',
  };
  working.chapter_outline = arch.chapter_outline;
  working.chapters = [];
  working.complete_novel_review = {
    approval_status: 'not_required',
    review_notes: '',
    approved_at: null,
    rejected_reason: null,
  };
  working.story_memory.active_plot_threads = arch.initial_plot_threads.map((t, idx) => ({
    thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
    title: t.title,
    description: t.description,
    introduced_in: { chapter_id: null, part_id: null },
    status: 'active',
    last_updated_at: ts,
    planned_resolution: t.planned_resolution,
    resolution_reference: null,
  }));
  working.workflow.current_stage = 'story_bible_review';
  working.workflow.approval_status = 'pending_user_approval';
  working.workflow.architecture_approved = false;
  working.workflow.outline_approved = false;
  working.workflow.bible_rejection_reason = null;
  working.workflow.outline_rejection_reason = null;
  working.workflow.generation_status = 'idle';
  working.active_job = null;
  working.project.updated_at = ts;

  recordApiProcessResult({
    operation: 'Build Story Architecture',
    stage: 'STORY_BIBLE_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Built Story Bible, ${arch.characters.length} characters, ${arch.world.locations.length} locations, and ${arch.chapter_outline.length} chapters (${arch.chapter_outline.reduce((s, c) => s + c.planned_parts.length, 0)} planned parts).`,
  });

  return normalizeProject(working);
}

export interface MockPartStreamRunOptions {
  speed?: MockStreamSpeed;
  signal?: AbortSignal;
  faultMode?: MockFaultMode;
  onChunk?: (chunk: string, accumulated: string, progressPercent: number) => void;
}

export async function mockGeneratePartStreamedStep(
  project: NovelProject,
  chapterId: string,
  partNumber: number,
  mode: 'generate' | 'revise' | 'rewrite',
  instruction?: string,
  options?: MockPartStreamRunOptions
): Promise<NovelProject> {
  const start = Date.now();
  if (mode === 'generate') {
    const gate = canGeneratePart(project, chapterId, partNumber);
    if (!gate.allowed) {
      recordApiProcessResult({
        operation: `Generate ${chapterId} Part ${partNumber}`,
        stage: 'PART_GENERATION',
        status: 'BLOCKED',
        durationMs: Date.now() - start,
        summary: gate.reason || 'Part generation locked.',
      });
      throw new Error(gate.reason || 'Part generation is locked.');
    }
  }

  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const existingPart = chapter?.parts.find((p) => p.part_number === partNumber);

  const payload = generateMockNovelPartWithValidation(
    project,
    chapterId,
    partNumber,
    mode,
    instruction,
    existingPart
  );

  const faultMode = options?.faultMode ?? loadMockLogsState().faultMode;

  let textToStream = payload.novel_text;
  if (faultMode === 'duplicate_prose') {
    const existingApproved = project.chapters
      .flatMap((c) => c.parts)
      .find((p) => p.novel_text.trim().length > 0);
    if (existingApproved) {
      textToStream = existingApproved.novel_text;
    }
  }

  let streamOutcome: MockStreamOutcome;
  try {
    streamOutcome = await runMockTextStream({
      operation: `${mode.toUpperCase()} ${chapterId} Part ${partNumber}`,
      processScope: 'process_01',
      fullText: textToStream,
      speed: options?.speed,
      signal: options?.signal,
      faultMode,
      onChunk: options?.onChunk,
    });
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    recordApiProcessResult({
      operation: `Stream ${chapterId} Part ${partNumber}`,
      stage: 'PART_GENERATION',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - start,
      summary: isAbort
        ? 'Streaming cancelled — partial draft NOT committed.'
        : err instanceof Error
        ? err.message
        : 'Mock streaming failed.',
    });
    throw err;
  }

  const streamedText = streamOutcome.fullText;
  const revalidated = validateMockPartContent(
    project,
    chapterId,
    partNumber,
    streamedText
  );

  const finalPayload = {
    ...payload,
    novel_text: streamedText,
    estimated_length: `${streamedText.length} chars (MOCK STREAMED)`,
    continuity_report: revalidated.continuity_report,
    quality_report: revalidated.quality_report,
  };

  const applyMode =
    mode === 'revise' ? 'revised' : mode === 'rewrite' ? 'rewritten' : 'generated';
  const updated = applyPartDraft(
    { ...project, project_mode: 'mock' },
    chapterId,
    finalPayload,
    applyMode,
    instruction ?? null
  );
  updated.active_job = null;
  updated.project_mode = 'mock';

  const hasCritical = revalidated.continuity_report.issues.some(
    (i) => i.severity === 'CRITICAL' && !i.resolved
  );

  recordApiProcessResult({
    operation: `${mode.toUpperCase()} ${chapterId} Part ${partNumber}`,
    stage: 'PART_PENDING_APPROVAL',
    status: hasCritical ? 'BLOCKED' : 'PASS',
    durationMs: Date.now() - start,
    summary: hasCritical
      ? `Draft saved with ${revalidated.continuity_report.issues.length} continuity conflict(s); approval blocked until resolved.`
      : `Streamed ${streamOutcome.chunksReceived} chunks (${streamedText.length} chars). Quality ${revalidated.quality_report.score}/100. Waiting for manual approval.`,
  });

  return normalizeProject(updated);
}

export async function mockPartActionStep(
  project: NovelProject,
  chapterId: string,
  partId: string,
  action: 'APPROVE' | 'APPROVE_AND_CONTINUE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
  payload?: { reason?: string; edited_text?: string; issue_id?: string },
  options?: MockPartStreamRunOptions
): Promise<NovelProject> {
  const start = Date.now();
  const workingBase = { ...structuredClone(project), project_mode: 'mock' as const };

  if (action === 'APPROVE' || action === 'APPROVE_AND_CONTINUE') {
    const updated = approvePartTransaction(workingBase, chapterId, partId);
    recordApiProcessResult({
      operation: `Approve Part ${partId}`,
      stage: 'PART_APPROVED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Approved ${partId}; committed memory updates (v${updated.story_memory.memory_version}).`,
    });

    if (action === 'APPROVE_AND_CONTINUE') {
      const ch = updated.chapters.find((c) => c.chapter_id === chapterId);
      const approvedCount = ch?.parts.filter((p) => p.approval_status === 'approved').length ?? 0;
      const nextPartNumber = approvedCount + 1;
      const gate = canGeneratePart(updated, chapterId, nextPartNumber);
      if (gate.allowed) {
        return mockGeneratePartStreamedStep(
          updated,
          chapterId,
          nextPartNumber,
          'generate',
          undefined,
          options
        );
      }
    }
    return normalizeProject(updated);
  }

  if (action === 'REJECT') {
    const updated = rejectPartTransaction(
      workingBase,
      chapterId,
      partId,
      payload?.reason || 'Rejected by reviewer in Mock Mode'
    );
    recordApiProcessResult({
      operation: `Reject Part ${partId}`,
      stage: 'PART_REJECTED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Rejected ${partId}; draft memory discarded cleanly.`,
    });
    return normalizeProject(updated);
  }

  if (action === 'RESOLVE_ISSUE') {
    const ch = workingBase.chapters.find((c) => c.chapter_id === chapterId);
    const pt = ch?.parts.find((p) => p.part_id === partId);
    if (!pt) throw new Error('Part not found.');
    pt.continuity_report = {
      ...pt.continuity_report,
      issues: pt.continuity_report.issues.map((iss) =>
        !payload?.issue_id || iss.issue_id === payload.issue_id
          ? { ...iss, resolved: true }
          : iss
      ),
    };
    const stillHasCritical = pt.continuity_report.issues.some(
      (i) => i.severity === 'CRITICAL' && !i.resolved
    );
    pt.continuity_report.status = stillHasCritical ? 'needs_revision' : 'passed';
    workingBase.project.updated_at = nowIso();
    recordApiProcessResult({
      operation: `Resolve Continuity Issue (${partId})`,
      stage: 'PART_VALIDATION',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Marked continuity issue resolved for ${partId}.`,
    });
    return normalizeProject(workingBase);
  }

  if (action === 'EDIT') {
    if (!payload?.edited_text?.trim()) {
      throw new Error('Edited Burmese novel text cannot be empty.');
    }
    const ch = workingBase.chapters.find((c) => c.chapter_id === chapterId);
    const pt = ch?.parts.find((p) => p.part_id === partId);
    if (!pt) throw new Error('Part not found.');
    const reval = revalidateMockEditedPart(workingBase, chapterId, pt, payload.edited_text);
    const updated = applyPartDraft(
      workingBase,
      chapterId,
      {
        part_number: pt.part_number,
        title: pt.title,
        narrative_objective: pt.narrative_objective,
        estimated_length: `${payload.edited_text.length} chars (MOCK EDITED)`,
        novel_text: payload.edited_text,
        opening_state: pt.opening_state,
        ending_state: reval.ending_state,
        part_summary: reval.part_summary,
        continuity_report: reval.continuity_report,
        quality_report: reval.quality_report,
        memory_update_proposal: pt.memory_update_proposal,
      },
      'edited',
      payload.reason || 'Manual mock author edit',
      pt.approval_status === 'approved'
    );
    recordApiProcessResult({
      operation: `Edit Part ${partId}`,
      stage: 'PART_PENDING_APPROVAL',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Saved edited version for ${partId} (${payload.edited_text.length} chars).`,
    });
    return normalizeProject(updated);
  }

  return normalizeProject(workingBase);
}

export function mockApproveArchitectureStep(
  project: NovelProject,
  scope: 'story_bible' | 'chapter_outline' | 'all'
): NovelProject {
  const start = Date.now();
  const updated = approveStoryArchitecture(
    { ...project, project_mode: 'mock' },
    scope
  );
  recordApiProcessResult({
    operation: `Approve Architecture (${scope})`,
    stage: updated.workflow.current_stage.toUpperCase(),
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Approved ${scope}; architecture_approved=${updated.workflow.architecture_approved}, outline_approved=${updated.workflow.outline_approved}.`,
  });
  return normalizeProject(updated);
}

export function mockRejectArchitectureStep(
  project: NovelProject,
  scope: 'story_bible' | 'chapter_outline',
  reason: string
): NovelProject {
  const start = Date.now();
  const updated = rejectStoryArchitecture(
    { ...project, project_mode: 'mock' },
    scope,
    reason
  );
  recordApiProcessResult({
    operation: `Reject Architecture (${scope})`,
    stage: updated.workflow.current_stage.toUpperCase(),
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Requested revision for ${scope}: ${reason || 'Revision requested'}.`,
  });
  return normalizeProject(updated);
}

export function mockApproveChapterStep(
  project: NovelProject,
  chapterId: string,
  summary?: string
): NovelProject {
  const start = Date.now();
  const updated = approveChapterTransaction(
    { ...project, project_mode: 'mock' },
    chapterId,
    summary
  );
  recordApiProcessResult({
    operation: `Approve Chapter ${chapterId}`,
    stage: 'CHAPTER_APPROVED',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Approved ${chapterId} and committed chapter summary.`,
  });
  return normalizeProject(updated);
}

export function mockRejectChapterStep(
  project: NovelProject,
  chapterId: string,
  reason?: string
): NovelProject {
  const start = Date.now();
  const updated = rejectChapterTransaction(
    { ...project, project_mode: 'mock' },
    chapterId,
    reason
  );
  recordApiProcessResult({
    operation: `Reject Chapter ${chapterId}`,
    stage: 'CHAPTER_REJECTED',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Rejected ${chapterId}: ${reason || 'Revision requested'}.`,
  });
  return normalizeProject(updated);
}

export function mockCompleteNovelActionStep(
  project: NovelProject,
  action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT',
  payload?: {
    review_notes?: string;
    reason?: string;
    chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string }>;
  }
): NovelProject {
  const start = Date.now();
  let updated: NovelProject = { ...structuredClone(project), project_mode: 'mock' };

  if (action === 'EDIT_NOTES') {
    updated.complete_novel_review = {
      ...updated.complete_novel_review,
      review_notes: payload?.review_notes ?? updated.complete_novel_review.review_notes,
    };
    updated.project.updated_at = nowIso();
  } else if (action === 'EDIT') {
    updated = applyCompleteNovelEditsTransaction(updated, {
      chapterEdits: payload?.chapter_edits ?? [],
      reviewNotes: payload?.review_notes,
    });
  } else if (action === 'APPROVE') {
    // Check missing/duplicate chapters before final assembly
    const seenNums = new Set<number>();
    for (const ch of updated.chapters) {
      if (seenNums.has(ch.chapter_number)) {
        throw new Error(`Duplicate chapter number ${ch.chapter_number} detected in novel assembly.`);
      }
      seenNums.add(ch.chapter_number);
    }
    if (!updated.cinematic_intelligence) {
      updated.cinematic_intelligence = buildCinematicIntelligenceFromProject(updated);
    }
    updated = approveCompleteNovelTransaction(updated, payload?.review_notes || 'Approved in Mock Mode');
  } else if (action === 'REJECT') {
    updated = rejectCompleteNovelTransaction(
      updated,
      payload?.reason || 'Returned for novel revision'
    );
  }

  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `Complete Novel (${action})`,
    stage: updated.workflow.current_stage.toUpperCase(),
    status: 'PASS',
    durationMs: Date.now() - start,
    summary:
      action === 'APPROVE'
        ? `Locked immutable Approved Novel Snapshot (${updated.process_architecture?.process_02_source_snapshot?.snapshot_id || 'N/A'}) and unlocked Process 02.`
        : `Complete Novel action ${action} applied.`,
  });

  return normalizeProject(updated);
}

export async function mockConvertChapterToScreenplayStep(
  project: NovelProject,
  chapterId: string
): Promise<NovelProject> {
  const start = Date.now();
  const gate = canConvertChapterToScreenplay(project, chapterId);
  if (!gate.allowed) {
    recordApiProcessResult({
      processScope: 'process_02',
      operation: `Convert ${chapterId} to Screenplay`,
      stage: 'SCREENPLAY',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: gate.reason || 'Screenplay conversion locked.',
    });
    throw new Error(gate.reason || 'Screenplay conversion is locked.');
  }

  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const newScenes = convertMockChapterToScenes(working, chapterId);
  const remaining = working.scenes.filter(
    (s) => !(s.source_chapter_id === chapterId && s.approval_status !== 'approved')
  );
  working.scenes = [...remaining, ...newScenes].map((s, idx) => ({
    ...s,
    scene_number: idx + 1,
  }));
  working.workflow.current_stage = 'ready_for_screenplay';
  working.workflow.screenplay_approval_status = 'pending_user_approval';
  working.project.updated_at = nowIso();

  recordApiProcessResult({
    processScope: 'process_02',
    operation: `Convert ${chapterId} to Screenplay`,
    stage: 'SCREENPLAY_BREAKDOWN',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Generated ${newScenes.length} cinematic scene(s) from ${chapterId}.`,
  });

  return normalizeProject(working);
}

export async function mockGenerateShotsForSceneStep(
  project: NovelProject,
  sceneId: string
): Promise<NovelProject> {
  const start = Date.now();
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const scene = working.scenes.find((s) => s.scene_id === sceneId);
  if (!scene) throw new Error('Scene not found.');
  const generatedShots = generateMockShotsForScene(working, scene, 3);
  working.shots = analyzeAndApplyShotSequenceTransitions(
    working,
    [...working.shots, ...generatedShots],
    working.scenes
  );
  working.project.updated_at = nowIso();

  recordApiProcessResult({
    processScope: 'process_02',
    operation: `Generate Shots (${sceneId})`,
    stage: 'SHOT_BREAKDOWN',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Generated ${generatedShots.length} shot(s) with Start/End/Motion prompts.`,
  });

  return normalizeProject(working);
}

export async function mockRefineShotStep(
  project: NovelProject,
  shotId: string,
  instruction: string
): Promise<NovelProject> {
  const start = Date.now();
  if (!instruction.trim()) throw new Error('Refinement instruction is required.');
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const shotIdx = working.shots.findIndex((s) => s.shot_id === shotId);
  if (shotIdx < 0) throw new Error('Shot not found.');
  const target = working.shots[shotIdx];
  const refined = refineMockShotPrompts(working, target, instruction);
  working.shots[shotIdx] = {
    ...target,
    ...refined,
    approval_status: 'pending_user_approval',
    updated_at: nowIso(),
  };
  working.shots = analyzeAndApplyShotSequenceTransitions(
    working,
    working.shots,
    working.scenes,
    { matchAdjacentFrames: true }
  );
  working.project.updated_at = nowIso();

  recordApiProcessResult({
    processScope: 'process_02',
    operation: `Refine Shot ${shotId}`,
    stage: 'SHOT_REFINEMENT',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Refined 3 prompt boxes for ${shotId}.`,
  });

  return normalizeProject(working);
}

export function mockSceneActionNonAiStep(
  project: NovelProject,
  sceneId: string,
  action: 'APPROVE' | 'REJECT' | 'REGENERATE'
): NovelProject {
  const start = Date.now();
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const idx = working.scenes.findIndex((s) => s.scene_id === sceneId);
  if (idx < 0) throw new Error('Scene not found.');
  const target = working.scenes[idx];
  const ts = nowIso();
  if (action === 'REGENERATE') {
    const regenerated = convertMockChapterToScenes(working, target.source_chapter_id);
    if (regenerated[0]) {
      working.scenes[idx] = {
        ...regenerated[0],
        scene_id: target.scene_id,
        scene_number: target.scene_number,
        approval_status: 'pending_user_approval',
        updated_at: ts,
      };
    }
  } else {
    working.scenes[idx] = {
      ...target,
      approval_status: action === 'APPROVE' ? 'approved' : 'rejected',
      updated_at: ts,
    };
  }
  working.project.updated_at = ts;
  recordApiProcessResult({
    processScope: 'process_02',
    operation: `Scene ${action} (${sceneId})`,
    stage: 'SCENE_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Scene ${sceneId} marked ${action.toLowerCase()}.`,
  });
  return normalizeProject(working);
}

export function mockShotActionNonAiStep(
  project: NovelProject,
  shotId: string,
  action: 'APPROVE' | 'REJECT' | 'REGENERATE'
): NovelProject {
  const start = Date.now();
  const working = { ...structuredClone(project), project_mode: 'mock' as const };
  const idx = working.shots.findIndex((s) => s.shot_id === shotId);
  if (idx < 0) throw new Error('Shot not found.');
  const target = working.shots[idx];
  const scene = working.scenes.find((s) => s.scene_id === target.scene_id);
  const ts = nowIso();
  if (action === 'REGENERATE' && scene) {
    working.shots[idx] = regenerateMockSingleShot(working, scene, target);
  } else {
    working.shots[idx] = {
      ...target,
      approval_status: action === 'APPROVE' ? 'approved' : 'rejected',
      updated_at: ts,
    };
  }
  working.project.updated_at = ts;
  recordApiProcessResult({
    processScope: 'process_02',
    operation: `Shot ${action} (${shotId})`,
    stage: 'SHOT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Shot ${shotId} marked ${action.toLowerCase()}.`,
  });
  return normalizeProject(working);
}

export function mockAssembleFlowPackageLocal(
  project: NovelProject,
  chapterId?: string | null
): AssembledProjectPromptsPackage {
  const start = Date.now();
  const assembled = localPromptEngine.assembleProjectPrompts(project, chapterId);
  recordApiProcessResult({
    processScope: 'process_02',
    operation: 'Assemble Flow AI JSON Package',
    stage: 'FLOW_EXPORT',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Assembled ${assembled.shotCount} shot(s) (${assembled.shotCount * 3} prompt boxes) locally.`,
  });
  return assembled;
}

export async function mockGenerateMacroOutlineStep(
  project: NovelProject,
  notes = '',
  visualStyleConfig?: VisualStyleConfig,
  signal?: AbortSignal
): Promise<NovelProject> {
  const start = Date.now();
  const apiId = `MOCK_OUTLINE_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  if (!project.story_input.raw_idea?.trim() && !project.story_concept.concept_summary?.trim()) {
    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operation: 'Generate Macro Story Outline (Step 1.5)',
      stage: 'STORY_OUTLINE',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: 'Blocked: Story Input or Story Concept is required before generating Story Outline.',
    });
    throw new Error('Story Input or Story Concept is required before generating Story Outline.');
  }

  recordApiProcessResult({
    id: apiId,
    processScope: 'process_01',
    pageScope: 'page_1_5',
    operation: 'Generate Macro Story Outline (Step 1.5)',
    stage: 'STORY_OUTLINE',
    status: 'RUNNING',
    durationMs: 0,
    summary: 'Generating Macro Story Outline & chapter progression locally...',
  });

  try {
    let working: NovelProject = { ...structuredClone(project), project_mode: 'mock' };
    const ts = nowIso();
    if (visualStyleConfig) {
      working.visualStyleConfig = normalizeVisualStyleConfig({
        ...visualStyleConfig,
        updated_at: ts,
      });
    }

    const arch = buildMockStoryArchitecture(working, notes);
    const macroDraft: NovelOutlineDraft = {
      title: arch.title,
      premise: arch.story_bible.premise,
      beginning_arc: arch.story_bible.beginning_arc,
      development_arc: arch.story_bible.development_arc,
      climax_arc: arch.story_bible.climax_arc,
      planned_ending: arch.story_bible.planned_ending,
      central_conflict: arch.story_bible.central_conflict,
      plot_threads: arch.initial_plot_threads.map((t) => ({
        thread_id: t.thread_id,
        title: t.title,
        description: t.description,
        planned_resolution: t.planned_resolution,
      })),
      chapters: arch.chapter_outline.map((ch, idx) => ({
        chapter_id: ch.chapter_id,
        chapter_number: ch.chapter_number ?? idx + 1,
        title: ch.title,
        objective: ch.objective,
        chapter_summary: ch.chapter_summary || ch.objective,
        characters_involved: ch.characters_involved ?? arch.characters.map((c) => c.character_name),
        location: ch.location || arch.world.locations[0]?.name || '',
        conflict: ch.conflict || arch.story_bible.central_conflict,
        key_turning_point: ch.key_turning_point || ch.objective,
        ending_hook_or_transition: ch.ending_hook_or_transition || '',
        planned_parts: ch.planned_parts.map((p, pIdx) => ({
          part_number: p.part_number ?? pIdx + 1,
          title: p.title,
          narrative_objective: p.narrative_objective,
          expected_characters: p.expected_characters,
          location_id: p.location_id ?? null,
        })),
      })),
    };

    const outlinePreview = `${macroDraft.title} — ${macroDraft.chapters
      .map((ch) => `အခန်း (${ch.chapter_number}) ${ch.title}`)
      .join(' · ')}`;

    await runMockTextStream({
      operation: 'Generate Macro Story Outline (Step 1.5)',
      processScope: 'process_01',
      pageScope: 'page_1_5',
      fullText: outlinePreview,
      chunkSize: 32,
      signal,
    });

    working = applyNovelOutlineDraftToProject(working, macroDraft, {
      approve: false,
      sourceTag: 'DEMO / MOCK DATA',
      aiGenerated: true,
    });
    working.project_mode = 'mock';

    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operation: 'Generate Macro Story Outline (Step 1.5)',
      stage: 'STORY_OUTLINE',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Generated ${macroDraft.chapters.length}-chapter Macro Story Outline spine (existing approved canon preserved).`,
    });

    return normalizeProject(working);
  } catch (err) {
    const isAbort =
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_5',
      operation: 'Generate Macro Story Outline (Step 1.5)',
      stage: 'STORY_OUTLINE',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - start,
      summary: isAbort
        ? 'Story Outline generation cancelled.'
        : err instanceof Error
        ? err.message
        : 'Story Outline generation failed.',
    });
    throw err;
  }
}

export async function mockGenerateBlueprintStep(
  project: NovelProject,
  notes = '',
  visualStyleConfig?: VisualStyleConfig,
  signal?: AbortSignal
): Promise<NovelProject> {
  const start = Date.now();
  const apiId = `MOCK_BLUEPRINT_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  if (!project.story_input.raw_idea?.trim() && !project.story_concept.concept_summary?.trim()) {
    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operation: 'Generate Full Story Blueprint (Step 1.6)',
      stage: 'STORY_BLUEPRINT',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: 'Blocked: Story Input or Story Concept is required before generating Full Story Blueprint.',
    });
    throw new Error('Story Input or Story Concept is required before generating Full Story Blueprint.');
  }

  recordApiProcessResult({
    id: apiId,
    processScope: 'process_01',
    pageScope: 'page_1_6',
    operation: 'Generate Full Story Blueprint (Step 1.6)',
    stage: 'STORY_BLUEPRINT',
    status: 'RUNNING',
    durationMs: 0,
    summary: 'Building Story Bible, Characters, World Canon & Chapter Blueprints locally...',
  });

  try {
    let working: NovelProject = { ...structuredClone(project), project_mode: 'mock' };
    const ts = nowIso();
    if (visualStyleConfig) {
      working.visualStyleConfig = normalizeVisualStyleConfig({
        ...visualStyleConfig,
        updated_at: ts,
      });
    }

    const bpPayload = generateMockFullStoryBlueprint(working, notes);
    const bpPreview = `${bpPayload.main_story_info.title} · ဇာတ်ကောင် (${bpPayload.character_architecture.length}) · တည်နေရာ (${bpPayload.world_building.locations.length}) · အခန်း (${bpPayload.chapter_outlines.length})`;

    await runMockTextStream({
      operation: 'Generate Full Story Blueprint (Step 1.6)',
      processScope: 'process_01',
      pageScope: 'page_1_6',
      fullText: bpPreview,
      chunkSize: 32,
      signal,
    });

    working = applyGeneratedStoryBlueprint(
      working,
      bpPayload,
      '[MOCK] Generated complete Full Story Blueprint & all chapter outlines'
    );
    working.project_mode = 'mock';
    working.workflow.current_stage = 'story_blueprint_review';
    working.workflow.approval_status = 'pending_user_approval';
    working.workflow.architecture_approved = false;
    working.workflow.outline_approved = false;

    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operation: 'Generate Full Story Blueprint (Step 1.6)',
      stage: 'STORY_BLUEPRINT_REVIEW',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Built Full Story Blueprint v${working.story_blueprint?.current_version_number ?? 1} with ${working.story_blueprint?.chapter_outlines.length ?? 0} chapter outlines (0 chapter prose).`,
    });

    return normalizeProject(working);
  } catch (err) {
    const isAbort =
      signal?.aborted ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    recordApiProcessResult({
      id: apiId,
      processScope: 'process_01',
      pageScope: 'page_1_6',
      operation: 'Generate Full Story Blueprint (Step 1.6)',
      stage: 'STORY_BLUEPRINT',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - start,
      summary: isAbort
        ? 'Full Story Blueprint generation cancelled.'
        : err instanceof Error
        ? err.message
        : 'Full Story Blueprint generation failed.',
    });
    throw err;
  }
}

export function mockUpdateBlueprintSectionStep<K extends BlueprintSectionKey>(
  project: NovelProject,
  sectionKey: K,
  value: StoryBlueprintRecord[K],
  reason?: string
): NovelProject {
  const start = Date.now();
  const updated = updateBlueprintSectionTransaction(
    { ...project, project_mode: 'mock' },
    sectionKey,
    value,
    {
      action: 'edited',
      reason: reason || `Edited Blueprint section ${sectionKey}`,
    }
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `Update Blueprint Section (${sectionKey})`,
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Saved user edit to Blueprint section "${sectionKey}" (v${updated.story_blueprint?.current_version_number ?? 1}).`,
  });
  return normalizeProject(updated);
}

export async function mockRegenerateBlueprintSectionStep<K extends BlueprintSectionKey>(
  project: NovelProject,
  sectionKey: K,
  instruction = ''
): Promise<NovelProject> {
  const start = Date.now();
  const regeneratedSection = regenerateMockBlueprintSection(project, sectionKey, instruction);
  const updated = updateBlueprintSectionTransaction(
    { ...project, project_mode: 'mock' },
    sectionKey,
    regeneratedSection,
    {
      action: 'regenerated_section',
      reason: instruction.trim()
        ? `AI regenerated ${sectionKey}: ${instruction.trim()}`
        : `AI regenerated ${sectionKey}`,
    }
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `AI Regenerate Blueprint Section (${sectionKey})`,
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Regenerated Blueprint section "${sectionKey}" independently while preserving other sections.`,
  });
  return normalizeProject(updated);
}

export function mockUpdateChapterOutlineStep(
  project: NovelProject,
  chapterId: string,
  patch: Partial<ChapterOutlineItem>,
  reason?: string
): NovelProject {
  const start = Date.now();
  const updated = updateSingleChapterOutlineInBlueprintTransaction(
    { ...project, project_mode: 'mock' },
    chapterId,
    patch,
    'edited',
    reason || `Edited chapter outline ${chapterId}`
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `Update Chapter Outline (${chapterId})`,
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Updated outline ${chapterId} inside Full Story Blueprint.`,
  });
  return normalizeProject(updated);
}

export async function mockRegenerateChapterOutlineStep(
  project: NovelProject,
  chapterId: string,
  instruction = ''
): Promise<NovelProject> {
  const start = Date.now();
  const regenItem = regenerateMockChapterOutline(project, chapterId, instruction);
  const updated = updateSingleChapterOutlineInBlueprintTransaction(
    { ...project, project_mode: 'mock' },
    chapterId,
    regenItem,
    'regenerated_chapter_outline',
    instruction.trim()
      ? `AI regenerated outline ${chapterId}: ${instruction.trim()}`
      : `AI regenerated outline ${chapterId}`
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `AI Regenerate Chapter Outline (${chapterId})`,
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Regenerated outline for ${chapterId} independently.`,
  });
  return normalizeProject(updated);
}

export function mockApproveBlueprintStep(
  project: NovelProject,
  notes?: string
): NovelProject {
  const start = Date.now();
  const updated = approveStoryBlueprintTransaction(
    { ...project, project_mode: 'mock' },
    notes
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: 'Approve Full Story Blueprint',
    stage: 'READY_TO_WRITE',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Approved Story Blueprint v${updated.story_blueprint?.approved_version_number ?? 1}; Chapter 1 unlocked for single-chapter generation.`,
  });
  return normalizeProject(updated);
}

export function mockRejectBlueprintStep(
  project: NovelProject,
  reason = 'Revision requested for Story Blueprint'
): NovelProject {
  const start = Date.now();
  const updated = rejectStoryBlueprintTransaction(
    { ...project, project_mode: 'mock' },
    reason
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: 'Reject Full Story Blueprint',
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Requested Blueprint revision: ${reason}`,
  });
  return normalizeProject(updated);
}

export function mockRestoreBlueprintVersionStep(
  project: NovelProject,
  versionId: string
): NovelProject {
  const start = Date.now();
  const updated = restoreBlueprintVersionTransaction(
    { ...project, project_mode: 'mock' },
    versionId
  );
  updated.project_mode = 'mock';
  recordApiProcessResult({
    operation: `Restore Blueprint Version (${versionId})`,
    stage: 'STORY_BLUEPRINT_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Restored Story Blueprint snapshot ${versionId} as current draft.`,
  });
  return normalizeProject(updated);
}

export interface MockSingleChapterStreamOptions {
  speed?: MockStreamSpeed;
  signal?: AbortSignal;
  controlSignal?: ProductionControlSignal;
  faultMode?: MockFaultMode;
  failOnChunkIndex?: number;
  retryChunkIndex?: number;
  resumeFromCheckpoint?: boolean;
  userInstruction?: string;
  onChunkProgress?: (update: {
    chunkIndex: number;
    totalChunks: number;
    textDelta: string;
    accumulatedText: string;
    chunks: ChapterChunkState[];
  }) => Promise<void> | void;
  onRetryWait?: (decision: FailureRecoveryDecision, attempt: number) => void;
}

export async function mockGenerateSingleChapterStreamedStep(
  project: NovelProject,
  chapterId: string,
  mode: 'generate' | 'revise' | 'rewrite' | 'regenerate' = 'generate',
  options: MockSingleChapterStreamOptions = {}
): Promise<NovelProject> {
  const start = Date.now();
  const gate = canGenerateSingleChapter(project, chapterId, mode);
  if (!gate.allowed) {
    recordApiProcessResult({
      operation: `Generate Single Chapter (${chapterId})`,
      stage: 'CHAPTER_GENERATION',
      status: 'BLOCKED',
      durationMs: Date.now() - start,
      summary: gate.reason || 'Single-chapter generation is locked.',
    });
    throw new Error(gate.reason || 'Single-chapter generation is locked.');
  }

  const workingBase: NovelProject = { ...structuredClone(project), project_mode: 'mock' };
  const existingChapter = workingBase.chapters.find((c) => c.chapter_id === chapterId);
  const outline =
    workingBase.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
    workingBase.chapter_outline.find((c) => c.chapter_id === chapterId);

  const chunks: ChapterChunkState[] =
    (options.resumeFromCheckpoint || typeof options.retryChunkIndex === 'number') &&
    existingChapter?.chunks &&
    existingChapter.chunks.length > 0
      ? structuredClone(existingChapter.chunks)
      : planChapterChunks(workingBase, chapterId);

  const speed = options.speed ?? loadMockLogsState().streamSpeed;
  const activeFault = options.faultMode ?? loadMockLogsState().faultMode;
  const settings = normalizeGenerationBudgetSettings(workingBase.generation_budget_settings);

  let accumulatedText = '';
  let lastSummary = '';
  let lastEnding = '';
  const allIssues: PartRecord['continuity_report']['issues'] = [];
  let lastQuality: PartRecord['quality_report'] | undefined;
  const mergedProposal = createEmptyMemoryUpdateProposal();

  try {
    for (let idx = 0; idx < chunks.length; idx += 1) {
      const chunk = chunks[idx];
      if (options.signal?.aborted || options.controlSignal?.getRequestedAction() === 'cancel') {
        throw createAbortedRequestError();
      }
      if (options.controlSignal?.getRequestedAction() === 'pause') {
        throw new AiClientError({
          code: 'REQUEST_ABORTED',
          statusCode: 499,
          message: 'Paused by user',
        });
      }

      const shouldSkipCompleted =
        chunk.status === 'completed' &&
        chunk.prose_text.trim().length > 0 &&
        (typeof options.retryChunkIndex !== 'number' || chunk.chunk_index !== options.retryChunkIndex);

      if (shouldSkipCompleted) {
        accumulatedText = [accumulatedText, chunk.prose_text.trim()].filter(Boolean).join('\n\n');
        lastSummary = [lastSummary, chunk.summary].filter(Boolean).join(' ');
        lastEnding = chunk.ending_state || lastEnding;
        await options.onChunkProgress?.({
          chunkIndex: chunk.chunk_index,
          totalChunks: chunks.length,
          textDelta: '',
          accumulatedText,
          chunks: structuredClone(chunks),
        });
        continue;
      }

      chunk.status = 'generating';
      chunk.error_message = null;
      chunk.updated_at = nowIso();

      const mappedPartNum = Math.min(
        Math.max(1, outline?.planned_parts.length ?? 1),
        chunk.chunk_index
      );
      const basePartPayload = generateMockNovelPartWithValidation(
        workingBase,
        chapterId,
        mappedPartNum,
        mode === 'revise' || mode === 'rewrite' ? mode : 'generate',
        options.userInstruction,
        existingChapter?.parts[0]
      );

      let textForChunk = basePartPayload.novel_text;
      if (activeFault === 'duplicate_prose') {
        const existingApproved = workingBase.chapters
          .flatMap((c) => c.parts)
          .find((p) => p.novel_text.trim().length > 0);
        if (existingApproved) {
          textForChunk = existingApproved.novel_text;
        }
      }

      const faultForThisChunk: MockFaultMode =
        typeof options.failOnChunkIndex === 'number' && options.failOnChunkIndex !== chunk.chunk_index
          ? 'none'
          : activeFault;

      let streamOutcome: MockStreamOutcome;
      try {
        const retryResult = await executeWithRetryPolicy(
          async (attempt) => {
            const effectiveFault: MockFaultMode =
              faultForThisChunk === 'rate_limit_429' && attempt > 0 && typeof options.failOnChunkIndex !== 'number'
                ? 'rate_limit_429'
                : faultForThisChunk;
            return runMockTextStream({
              operation: `${mode.toUpperCase()} ${chapterId} Chunk ${chunk.chunk_index}/${chunks.length}`,
              processScope: 'process_01',
              fullText: textForChunk,
              speed,
              signal: options.signal,
              faultMode: effectiveFault,
              onChunk: (_delta, acc) => {
                void options.onChunkProgress?.({
                  chunkIndex: chunk.chunk_index,
                  totalChunks: chunks.length,
                  textDelta: _delta,
                  accumulatedText: [accumulatedText, acc].filter(Boolean).join('\n\n'),
                  chunks: structuredClone(chunks),
                });
              },
            });
          },
          {
            retryPolicy: settings.retry_policy,
            signal: options.signal,
            onRetryWait: options.onRetryWait,
            sleepImpl: (ms, sig) =>
              sleepWithAbort(speed === 'instant' ? Math.min(ms, 20) : Math.min(ms, 300), sig),
          }
        );
        streamOutcome = retryResult.result;
      } catch (chunkErr) {
        chunk.status = 'failed';
        chunk.error_message =
          chunkErr instanceof Error ? chunkErr.message : 'Chunk streaming failed.';
        chunk.updated_at = nowIso();
        throw chunkErr;
      }

      chunk.prose_text = streamOutcome.fullText.trim();
      chunk.summary = basePartPayload.part_summary;
      chunk.ending_state = basePartPayload.ending_state;
      chunk.status = 'completed';
      chunk.error_message = null;
      chunk.updated_at = nowIso();

      accumulatedText = [accumulatedText, chunk.prose_text].filter(Boolean).join('\n\n');
      lastSummary = [lastSummary, basePartPayload.part_summary].filter(Boolean).join(' ');
      lastEnding = basePartPayload.ending_state;
      lastQuality = basePartPayload.quality_report;
      mergedProposal.new_facts.push(...basePartPayload.memory_update_proposal.new_facts);
      mergedProposal.character_changes.push(
        ...basePartPayload.memory_update_proposal.character_changes
      );
      mergedProposal.timeline_events.push(
        ...basePartPayload.memory_update_proposal.timeline_events
      );
      mergedProposal.plot_thread_changes.push(
        ...basePartPayload.memory_update_proposal.plot_thread_changes
      );
      mergedProposal.location_changes.push(...basePartPayload.memory_update_proposal.location_changes);
      mergedProposal.object_changes.push(...basePartPayload.memory_update_proposal.object_changes);

      await options.onChunkProgress?.({
        chunkIndex: chunk.chunk_index,
        totalChunks: chunks.length,
        textDelta: chunk.prose_text,
        accumulatedText,
        chunks: structuredClone(chunks),
      });
    }

    const partCheck = validateMockPartContent(workingBase, chapterId, 1, accumulatedText, {
      expectedChapterNumber: outline?.chapter_number ?? existingChapter?.chapter_number ?? 1,
    });
    allIssues.push(...partCheck.continuity_report.issues);

    const draftPayload: SingleChapterDraftPayload = {
      chapter_id: chapterId,
      title: outline?.title || existingChapter?.title || `Chapter ${outline?.chapter_number ?? 1}`,
      novel_text: accumulatedText,
      chapter_summary: lastSummary.trim(),
      chapter_ending: lastEnding.trim(),
      continuity_report: {
        status: allIssues.some((i) => i.severity === 'CRITICAL') ? 'blocked_critical' : 'passed',
        checked_at: nowIso(),
        issues: allIssues,
      },
      quality_report: partCheck.quality_report ?? lastQuality,
      memory_update_proposal: mergedProposal,
      chunks,
      source:
        mode === 'revise'
          ? 'revised'
          : mode === 'rewrite' || mode === 'regenerate'
          ? 'rewritten'
          : chunks.length > 1
          ? 'chunked_generated'
          : 'generated',
      revision_reason: options.userInstruction ?? null,
    };

    const updated = applySingleChapterDraft(workingBase, draftPayload);
    updated.project_mode = 'mock';
    updated.cinematic_intelligence = buildCinematicIntelligenceFromProject(updated);

    const contMemCheck = validateChapterContinuityAgainstMemory(
      updated,
      chapterId,
      accumulatedText,
      mergedProposal,
      allIssues
    );
    const hasCritical = contMemCheck.continuityReport.issues.some(
      (i) => i.severity === 'CRITICAL' && !i.resolved
    );

    recordApiProcessResult({
      operation: `${mode.toUpperCase()} Chapter ${chapterId} (${chunks.length} chunk${chunks.length > 1 ? 's' : ''})`,
      stage: 'CHAPTER_REVIEW_REQUIRED',
      status: hasCritical ? 'BLOCKED' : 'PASS',
      durationMs: Date.now() - start,
      summary: hasCritical
        ? `Saved ${chapterId} draft with unresolved continuity conflicts; manual revision required before approval.`
        : `Generated ${chapterId} (${accumulatedText.length} chars) cleanly — waiting for explicit user approval.`,
    });

    return normalizeProject(updated);
  } catch (err) {
    const requested = options.controlSignal?.getRequestedAction() ?? 'none';
    const isAbort =
      requested === 'pause' ||
      requested === 'cancel' ||
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    const message = err instanceof Error ? err.message : 'Single-chapter mock stream failed.';
    const updatedOnErr = markChapterGenerationInterruptedOrFailed(
      workingBase,
      chapterId,
      requested === 'pause' ? 'PAUSED' : isAbort ? 'CANCELLED' : 'FAILED',
      message,
      chunks
    );
    updatedOnErr.project_mode = 'mock';

    recordApiProcessResult({
      operation: `Stream Chapter ${chapterId}`,
      stage: 'CHAPTER_GENERATION',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - start,
      summary: message,
    });
    throw Object.assign(err instanceof Error ? err : new Error(message), {
      partialProject: normalizeProject(updatedOnErr),
    });
  }
}

export function mockSingleChapterActionStep(
  project: NovelProject,
  chapterId: string,
  action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESTORE_VERSION' | 'RESOLVE_ISSUE',
  payload?: {
    summary?: string;
    reason?: string;
    edited_text?: string;
    version_id?: string;
    issue_id?: string;
  }
): NovelProject {
  const start = Date.now();
  const workingBase: NovelProject = { ...structuredClone(project), project_mode: 'mock' };

  if (action === 'APPROVE') {
    const updated = approveSingleChapterTransaction(workingBase, chapterId, payload?.summary);
    updated.project_mode = 'mock';
    recordApiProcessResult({
      operation: `Approve Chapter ${chapterId}`,
      stage: 'CHAPTER_APPROVED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Approved ${chapterId}, committed Continuity Memory v${updated.story_memory.memory_version}, and unlocked Process 02 for ${chapterId}.`,
    });
    return normalizeProject(updated);
  }

  if (action === 'REJECT') {
    const updated = rejectSingleChapterTransaction(
      workingBase,
      chapterId,
      payload?.reason || 'Rejected in Mock Mode'
    );
    updated.project_mode = 'mock';
    recordApiProcessResult({
      operation: `Reject Chapter ${chapterId}`,
      stage: 'CHAPTER_REJECTED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Rejected ${chapterId}; unapproved Continuity Memory changes discarded.`,
    });
    return normalizeProject(updated);
  }

  if (action === 'RESTORE_VERSION') {
    if (!payload?.version_id) throw new Error('version_id is required to restore chapter version.');
    const updated = restoreChapterVersionTransaction(workingBase, chapterId, payload.version_id);
    updated.project_mode = 'mock';
    recordApiProcessResult({
      operation: `Restore Chapter Version (${chapterId})`,
      stage: 'CHAPTER_REVIEW_REQUIRED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Restored version ${payload.version_id} as draft for ${chapterId}.`,
    });
    return normalizeProject(updated);
  }

  if (action === 'RESOLVE_ISSUE') {
    const ch = workingBase.chapters.find((c) => c.chapter_id === chapterId);
    if (!ch) throw new Error(`Chapter ${chapterId} not found.`);
    ch.parts = ch.parts.map((pt) => {
      const nextIssues = pt.continuity_report.issues.map((iss) =>
        !payload?.issue_id || iss.issue_id === payload.issue_id
          ? { ...iss, resolved: true }
          : iss
      );
      const stillCrit = nextIssues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
      return {
        ...pt,
        approval_status: stillCrit ? 'needs_revision' : 'pending_user_approval',
        continuity_report: {
          ...pt.continuity_report,
          status: stillCrit ? 'needs_revision' : 'passed',
          issues: nextIssues,
        },
      };
    });
    if (ch.versions && ch.versions.length > 0) {
      const last = ch.versions[ch.versions.length - 1];
      last.continuity_report.issues = last.continuity_report.issues.map((iss) =>
        !payload?.issue_id || iss.issue_id === payload.issue_id
          ? { ...iss, resolved: true }
          : iss
      );
      const stillCrit = last.continuity_report.issues.some(
        (i) => i.severity === 'CRITICAL' && !i.resolved
      );
      last.continuity_report.status = stillCrit ? 'needs_revision' : 'passed';
    }
    ch.approval_status = 'pending_user_approval';
    workingBase.project.updated_at = nowIso();
    recordApiProcessResult({
      operation: `Resolve Continuity Issue (${chapterId})`,
      stage: 'CHAPTER_VALIDATION',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Resolved continuity issue(s) for ${chapterId}.`,
    });
    return normalizeProject(workingBase);
  }

  if (action === 'EDIT') {
    if (!payload?.edited_text?.trim()) {
      throw new Error('Edited chapter Burmese prose cannot be empty.');
    }
    const ch = workingBase.chapters.find((c) => c.chapter_id === chapterId);
    if (!ch) throw new Error(`Chapter ${chapterId} not found.`);
    const reval = validateMockPartContent(workingBase, chapterId, 1, payload.edited_text);
    const updated = applySingleChapterDraft(workingBase, {
      chapter_id: chapterId,
      title: ch.title,
      novel_text: payload.edited_text,
      chapter_summary: ch.chapter_summary || payload.edited_text.slice(0, 160),
      chapter_ending: payload.edited_text.slice(-160),
      continuity_report: reval.continuity_report,
      quality_report: reval.quality_report,
      memory_update_proposal:
        ch.versions?.[ch.versions.length - 1]?.memory_update_proposal ??
        createEmptyMemoryUpdateProposal(),
      chunks: ch.chunks,
      source: 'edited',
      revision_reason: payload.reason || 'Manual mock author edit',
    });
    updated.project_mode = 'mock';
    recordApiProcessResult({
      operation: `Edit Chapter ${chapterId}`,
      stage: 'CHAPTER_REVIEW_REQUIRED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Saved manual edit for ${chapterId} (${payload.edited_text.length} chars) — awaiting re-approval.`,
    });
    return normalizeProject(updated);
  }

  return normalizeProject(workingBase);
}

export function mockCompleteNovelAssemblyStep(
  project: NovelProject,
  action: 'AUDIT' | 'APPROVE' | 'REJECT',
  notesOrReason?: string
): { project: NovelProject; report: CompleteNovelAssemblyReport } {
  const start = Date.now();
  const working: NovelProject = { ...structuredClone(project), project_mode: 'mock' };
  const report = buildCompleteNovelAssemblyReport(working);

  if (action === 'AUDIT') {
    recordApiProcessResult({
      operation: 'Audit Complete Novel Assembly',
      stage: 'COMPLETE_NOVEL_ASSEMBLY',
      status: report.canAssemble ? 'PASS' : 'BLOCKED',
      durationMs: Date.now() - start,
      summary: report.canAssemble
        ? `Assembled ${report.approvedChaptersCount}/${report.totalPlannedChapters} approved chapters (${report.totalWords} words) without regenerating prose.`
        : `Assembly blocked: ${report.issues.join(' ')}`,
    });
    return { project: normalizeProject(working), report };
  }

  if (action === 'APPROVE') {
    if (!report.canAssemble) {
      throw new Error(report.issues.join(' ') || 'Complete novel assembly is incomplete.');
    }
    const approved = approveCompleteNovelTransaction(
      working,
      notesOrReason || 'Final novel approved in Mock Mode'
    );
    approved.project_mode = 'mock';
    recordApiProcessResult({
      operation: 'Final Novel Approval',
      stage: 'FINAL_NOVEL_APPROVED',
      status: 'PASS',
      durationMs: Date.now() - start,
      summary: `Locked Final Approved Novel Snapshot (${report.approvedChaptersCount} chapters, ${report.totalWords} words) and preserved existing Process 02 outputs.`,
    });
    return { project: normalizeProject(approved), report: buildCompleteNovelAssemblyReport(approved) };
  }

  const rejected = rejectCompleteNovelTransaction(
    working,
    notesOrReason || 'Returned for complete novel review revisions'
  );
  rejected.project_mode = 'mock';
  recordApiProcessResult({
    operation: 'Reject Complete Novel Review',
    stage: 'COMPLETE_NOVEL_REVIEW',
    status: 'PASS',
    durationMs: Date.now() - start,
    summary: `Returned Complete Novel for revision: ${notesOrReason || 'User requested changes'}`,
  });
  return { project: normalizeProject(rejected), report: buildCompleteNovelAssemblyReport(rejected) };
}

export function createMockStreamingPipelineGenerators(options?: {
  speed?: MockStreamSpeed;
  signal?: AbortSignal;
  faultMode?: MockFaultMode;
  onStreamChunk?: (operation: string, chunk: string, accumulated: string, pct: number) => void;
}): Partial<PipelineAiGenerators> {
  const speed = options?.speed ?? loadMockLogsState().streamSpeed;
  const faultMode = options?.faultMode ?? loadMockLogsState().faultMode;
  return {
    generateStoryIdeas: (proj, hint, batch) => generateMockStoryIdeas(proj, hint, batch),
    interpretStoryInput: (input) => interpretMockStoryInput(input),
    generateStoryConcept: (proj, idea) => generateMockStoryConcept(proj, idea),
    buildStoryArchitecture: (proj, notes) => buildMockStoryArchitecture(proj, notes),
    generateFullStoryBlueprint: (proj, notes) => generateMockFullStoryBlueprint(proj, notes),
    regenerateBlueprintSection: (proj, sectionKey, instruction) =>
      regenerateMockBlueprintSection(proj, sectionKey, instruction),
    regenerateChapterOutline: (proj, chapterId, instruction) =>
      regenerateMockChapterOutline(proj, chapterId, instruction),
    generateSingleChapterStreamed: async (proj, chapterId, mode, streamOpts) => {
      const chunks =
        streamOpts?.existingChunks && streamOpts.existingChunks.length > 0
          ? structuredClone(streamOpts.existingChunks)
          : planChapterChunks(proj, chapterId);
      const outline =
        proj.story_blueprint?.chapter_outlines.find((c) => c.chapter_id === chapterId) ??
        proj.chapter_outline.find((c) => c.chapter_id === chapterId);
      let accumulatedText = '';
      let lastSummary = '';
      let lastEnding = '';
      const mergedProposal = createEmptyMemoryUpdateProposal();
      const allIssues: PartRecord['continuity_report']['issues'] = [];
      let lastQuality: PartRecord['quality_report'] | undefined;

      for (let i = 0; i < chunks.length; i += 1) {
        const ch = chunks[i];
        if (
          ch.status === 'completed' &&
          ch.prose_text.trim().length > 0 &&
          (typeof streamOpts?.retryChunkIndex !== 'number' || ch.chunk_index !== streamOpts.retryChunkIndex)
        ) {
          accumulatedText = [accumulatedText, ch.prose_text.trim()].filter(Boolean).join('\n\n');
          lastSummary = [lastSummary, ch.summary].filter(Boolean).join(' ');
          lastEnding = ch.ending_state || lastEnding;
          continue;
        }

        const mappedPartNum = Math.min(Math.max(1, outline?.planned_parts.length ?? 1), ch.chunk_index);
        const payload = generateMockNovelPartWithValidation(
          proj,
          chapterId,
          mappedPartNum,
          mode === 'revise' || mode === 'rewrite' ? mode : 'generate',
          streamOpts?.userInstruction,
          proj.chapters.find((c) => c.chapter_id === chapterId)?.parts[0]
        );

        const opLabel = `Process 01 Stream · ${chapterId} Chunk ${ch.chunk_index}/${chunks.length}`;
        const streamRes = await runMockTextStream({
          operation: opLabel,
          processScope: 'process_01',
          fullText: payload.novel_text,
          speed,
          signal: options?.signal,
          faultMode,
          onChunk: (delta, acc, pct) => {
            options?.onStreamChunk?.(opLabel, delta, acc, pct);
            void streamOpts?.onChunkProgress?.({
              chunkIndex: ch.chunk_index,
              totalChunks: chunks.length,
              textDelta: delta,
              accumulatedText: [accumulatedText, acc].filter(Boolean).join('\n\n'),
              chunks: structuredClone(chunks),
            });
          },
        });

        ch.prose_text = streamRes.fullText.trim();
        ch.summary = payload.part_summary;
        ch.ending_state = payload.ending_state;
        ch.status = 'completed';
        ch.error_message = null;
        ch.updated_at = nowIso();

        accumulatedText = [accumulatedText, ch.prose_text].filter(Boolean).join('\n\n');
        lastSummary = [lastSummary, payload.part_summary].filter(Boolean).join(' ');
        lastEnding = payload.ending_state;
        lastQuality = payload.quality_report;
        mergedProposal.new_facts.push(...payload.memory_update_proposal.new_facts);
        mergedProposal.character_changes.push(...payload.memory_update_proposal.character_changes);
        mergedProposal.timeline_events.push(...payload.memory_update_proposal.timeline_events);
        mergedProposal.plot_thread_changes.push(...payload.memory_update_proposal.plot_thread_changes);
        mergedProposal.location_changes.push(...payload.memory_update_proposal.location_changes);
        mergedProposal.object_changes.push(...payload.memory_update_proposal.object_changes);
      }

      const partCheck = validateMockPartContent(proj, chapterId, 1, accumulatedText, {
        expectedChapterNumber: outline?.chapter_number ?? 1,
      });
      allIssues.push(...partCheck.continuity_report.issues);

      return {
        chapter_id: chapterId,
        title: outline?.title || `Chapter ${outline?.chapter_number ?? 1}`,
        novel_text: accumulatedText,
        chapter_summary: lastSummary.trim(),
        chapter_ending: lastEnding.trim(),
        continuity_report: partCheck.continuity_report,
        quality_report: partCheck.quality_report ?? lastQuality,
        memory_update_proposal: mergedProposal,
        chunks,
        source:
          mode === 'revise'
            ? 'revised'
            : mode === 'rewrite' || mode === 'regenerate'
            ? 'rewritten'
            : chunks.length > 1
            ? 'chunked_generated'
            : 'generated',
        revision_reason: streamOpts?.userInstruction ?? null,
      };
    },
    generateNovelPartWithValidation: async (
      proj,
      chapterId,
      partNumber,
      mode,
      instruction,
      existingPart
    ) => {
      const payload = generateMockNovelPartWithValidation(
        proj,
        chapterId,
        partNumber,
        mode,
        instruction,
        existingPart
      );
      const opLabel = `Process 01 Stream · ${chapterId} Part ${partNumber}`;
      const streamRes = await runMockTextStream({
        operation: opLabel,
        processScope: 'process_01',
        fullText: payload.novel_text,
        speed,
        signal: options?.signal,
        faultMode,
        onChunk: (chunk, acc, pct) => {
          options?.onStreamChunk?.(opLabel, chunk, acc, pct);
        },
      });
      const validation = validateMockPartContent(
        proj,
        chapterId,
        partNumber,
        streamRes.fullText
      );
      return {
        ...payload,
        novel_text: streamRes.fullText,
        continuity_report: validation.continuity_report,
        quality_report: validation.quality_report,
      };
    },
    convertChapterToScenes: async (proj, chapterId) => {
      const scenes = convertMockChapterToScenes(proj, chapterId);
      const opLabel = `Process 02 Stream · Screenplay ${chapterId}`;
      await runMockTextStream({
        operation: opLabel,
        processScope: 'process_02',
        fullText: scenes
          .map((s) => `${s.scene_id}: ${s.scene_title} — ${s.action}`)
          .join('\n\n'),
        speed,
        signal: options?.signal,
        onChunk: (chunk, acc, pct) => {
          options?.onStreamChunk?.(opLabel, chunk, acc, pct);
        },
      });
      return scenes;
    },
    generateShotsForScene: async (proj, scene) => {
      const shots = generateMockShotsForScene(proj, scene, 3);
      const opLabel = `Process 02 Stream · Shots ${scene.scene_id}`;
      await runMockTextStream({
        operation: opLabel,
        processScope: 'process_02',
        fullText: shots
          .map(
            (sh) =>
              `${sh.shot_id} | Box1=${sh.first_frame_prompt.slice(0, 60)} | Box2=${sh.last_frame_prompt.slice(0, 60)} | Box3=${sh.motion_prompt.slice(0, 60)}`
          )
          .join('\n'),
        speed,
        signal: options?.signal,
        onChunk: (chunk, acc, pct) => {
          options?.onStreamChunk?.(opLabel, chunk, acc, pct);
        },
      });
      return shots;
    },
  };
}

export async function runMockPipelineExecution(
  targetProject: NovelProject,
  processKind: 'process_01' | 'process_02' | 'single_chapter',
  options: {
    resumeFromCheckpoint?: boolean;
    topicHint?: string;
    inputMode?: StoryCreationMode;
    selectedIdeaId?: string;
    storyInput?: StoryInputForm;
    myOwnStoryConfig?: MyOwnStoryConfig;
    visualStyleConfig?: VisualStyleConfig;
    chatgptImport?: ChatGptImportRecord | null;
    chapterId?: string;
    mode?: 'generate' | 'revise' | 'rewrite' | 'regenerate';
    userInstruction?: string;
    retryChunkIndex?: number;
    speed?: MockStreamSpeed;
    faultMode?: MockFaultMode;
    signal?: AbortSignal;
    controlSignal?: ProductionControlSignal;
    onProgress?: (event: WorkflowNotificationEvent, snapshot: NovelProject) => Promise<void> | void;
    onStreamChunk?: (operation: string, chunk: string, accumulated: string, pct: number) => void;
    onChapterChunkProgress?: (update: {
      chunkIndex: number;
      totalChunks: number;
      textDelta?: string;
      accumulatedText: string;
      chunks: ChapterChunkState[];
    }) => Promise<void> | void;
  }
) {
  const startedAt = Date.now();
  const generators = createMockStreamingPipelineGenerators({
    speed: options.speed,
    signal: options.signal,
    faultMode: options.faultMode,
    onStreamChunk: options.onStreamChunk,
  });

  const pipelineScope: 'process_01' | 'process_02' =
    processKind === 'process_02' ? 'process_02' : 'process_01';
  const pipelineStamp = startedAt.toString(36);

  const common = {
    resumeFromCheckpoint: Boolean(options.resumeFromCheckpoint),
    topicHint: options.topicHint,
    inputMode: options.inputMode,
    selectedIdeaId: options.selectedIdeaId,
    storyInput: options.storyInput,
    myOwnStoryConfig: options.myOwnStoryConfig,
    visualStyleConfig: options.visualStyleConfig,
    chatgptImport: options.chatgptImport,
    chapterId: options.chapterId,
    mode: options.mode,
    userInstruction: options.userInstruction,
    retryChunkIndex: options.retryChunkIndex,
    stepDelayMs: options.speed === 'instant' ? 0 : 12,
    aiGenerators: generators,
    allowMockFallback: true,
    controlSignal: options.controlSignal,
    onProgress: async (event: WorkflowNotificationEvent, snapshot: NovelProject) => {
      if (
        event.status === 'completed' ||
        event.status === 'failed' ||
        event.status === 'blocked'
      ) {
        recordApiProcessResult({
          id: `MOCK_STAGE_${pipelineStamp}_${event.stage_id}_${event.status}`,
          processScope: pipelineScope,
          operation: event.label || `Mock ${pipelineScope}`,
          stage: String(event.stage_id || processKind).toUpperCase(),
          status:
            event.status === 'completed'
              ? 'PASS'
              : event.status === 'blocked'
              ? 'BLOCKED'
              : 'FAIL',
          durationMs: Date.now() - startedAt,
          summary: event.detail || event.label,
        });
      }
      await options.onProgress?.(event, snapshot);
    },
    onChapterChunkProgress: options.onChapterChunkProgress,
  };

  try {
    const res =
      processKind === 'process_01'
        ? await runNovelCreationPipeline(
            { ...targetProject, project_mode: 'mock' },
            common
          )
        : processKind === 'single_chapter'
        ? await runSingleChapterPipeline(
            { ...targetProject, project_mode: 'mock' },
            common
          )
        : await runCinematicProductionPipeline(
            { ...targetProject, project_mode: 'mock' },
            common
          );

    res.project.project_mode = 'mock';
    recordApiProcessResult({
      processScope: pipelineScope,
      operation:
        processKind === 'process_01'
          ? 'Mock Process 01 (Full Story Blueprint)'
          : processKind === 'single_chapter'
          ? `Mock Single Chapter (${options.chapterId || 'CH'})`
          : `Mock Process 02 (${options.chapterId || 'Chapter'} Cinematic Pipeline)`,
      stage: res.project.workflow.current_stage.toUpperCase(),
      status: res.blockedReason ? 'BLOCKED' : 'PASS',
      durationMs: Date.now() - startedAt,
      summary: res.blockedReason
        ? res.blockedReason
        : processKind === 'process_01'
        ? `Built Full Story Blueprint with ${res.project.chapter_outline.length} chapter outline(s) (0 prose) — awaiting manual Blueprint approval.`
        : processKind === 'single_chapter'
        ? `Generated Chapter ${options.chapterId || ''} draft locally — awaiting manual chapter review & approval.`
        : `Generated ${res.project.scenes.length} scene(s) and ${res.project.shots.length} shot(s) (${res.project.shots.length * 3} prompt boxes).`,
    });
    return {
      ...res,
      blockedReason: res.blockedReason ?? null,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === 'AbortError') ||
      (err && typeof err === 'object' && (err as { code?: string }).code === 'REQUEST_ABORTED');
    recordApiProcessResult({
      processScope: pipelineScope,
      operation:
        processKind === 'process_01'
          ? 'Mock Process 01'
          : processKind === 'single_chapter'
          ? `Mock Single Chapter (${options.chapterId || 'CH'})`
          : 'Mock Process 02',
      stage: 'PIPELINE',
      status: isAbort ? 'CANCELLED' : 'FAIL',
      durationMs: Date.now() - startedAt,
      summary: isAbort
        ? 'Mock pipeline cancelled cleanly.'
        : err instanceof Error
        ? err.message
        : 'Mock pipeline error.',
    });
    throw err;
  }
}

export {
  buildFlowAllShotsExport,
  buildNovelExport,
  createBlankScene,
  validateApprovedNovelSnapshotForProcess02,
};
