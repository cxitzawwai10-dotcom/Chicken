import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { createServer as createViteServer } from 'vite';
import { createDefaultMyOwnStoryConfig } from './src/core/storyStudioConfig';
import {
  allocateId,
  applyCompleteNovelEditsTransaction,
  applyPartDraft,
  approveChapterTransaction,
  approveCompleteNovelTransaction,
  approvePartTransaction,
  approveStoryArchitecture,
  buildNovelExport,
  canConvertChapterToScreenplay,
  canGeneratePart,
  createBurmeseSampleInput,
  createCompleteSampleStudioProject,
  createEmptyProject,
  normalizeProject,
  nowIso,
  rejectChapterTransaction,
  rejectCompleteNovelTransaction,
  rejectPartTransaction,
  rejectStoryArchitecture,
  updateCinematicIntelligenceTransaction,
  validateSelectedChapterForProcess02,
} from './src/core/studioEngine';
import { PROCESS_01_STAGES, PROCESS_02_STAGES } from './src/core/notificationStages';
import { createBagan400DemoProject } from './src/core/mockAiEngine';
import { requireLocalMode } from './server/authMiddleware';
import { createAppCorsMiddleware } from './server/cors';
import { createAiGatewayRouter } from './server/aiGatewayRouter';
import { createKeyVaultRouter } from './server/keyVaultRouter';
import {
  createGatewayPipelineGenerators,
  extractGatewayContextFromRequest,
  sendMissingApiKeyError,
  sendStudioAiError,
} from './server/studioAiWorkflow';
import {
  getOrCreateStandaloneServerPool,
  passActiveServerWorkflowAttempt,
} from './server/serverKeyPool';
import { executePutProjectUpdate } from './server/projectPutHandler';
import { executeRehydrateProject } from './server/projectRehydrateHandler';
import {
  claimLegacyProjectsForOwner,
  createBackupPointForUser,
  createNewProjectForUser,
  deleteProjectForUser,
  getLegacyMigrationStatus,
  getLocalStorageStatsForUser,
  getProjectAccessForUser,
  getProjectById,
  listBackupPointsForUser,
  listProjectsForUser,
  recoverInterruptedProductionRuns,
  restoreBackupPointForUser,
  saveProject,
  saveProjectForUser,
  setActiveProjectForUser,
} from './server/storage';
import {
  analyzeAnimationReferenceImagesWithGemini,
  buildStoryArchitecture,
  convertChapterToScenes,
  generateFullStoryBlueprint,
  generateMacroOutline,
  generateNovelPartWithValidation,
  generateShotsForScene,
  generateStoryConcept,
  generateStoryIdeas,
  interpretStoryInput,
  isGeminiConfigured,
  regenerateBlueprintSection,
  regenerateChapterOutline,
  refineShotPrompts,
  revalidateEditedPart,
  type GatewayExecutionContext,
} from './server/geminiService';
import {
  applyGeneratedStoryBlueprint,
  approveStoryBlueprintTransaction,
  rejectStoryBlueprintTransaction,
  restoreBlueprintVersionTransaction,
  updateBlueprintSectionTransaction,
  updateSingleChapterOutlineInBlueprintTransaction,
  validateBlueprintReadyForApproval,
} from './src/core/blueprintEngine';
import { applyNovelOutlineDraftToProject } from './src/core/novelOutlineEngine';
import {
  resolveApprovedBlueprintVersion,
  validateBlueprintPointerIntegrity,
} from './src/core/blueprintHash';
import {
  stampSceneCanonProvenance,
  stampShotCanonProvenance,
} from './src/core/canonContext';
import {
  applySingleChapterDraft,
  approveSingleChapterTransaction,
  buildCompleteNovelAssemblyReport,
  canGenerateSingleChapter,
  markChapterGenerationInterruptedOrFailed,
  planChapterChunks,
  rejectSingleChapterTransaction,
  restoreChapterVersionTransaction,
  upsertChapterCinematicJobRecord,
} from './src/core/chapterGenerationEngine';
import {
  buildSelectiveChapterContext,
  evaluateChapterBudget,
  normalizeGenerationBudgetSettings,
} from './src/core/apiBudgetEngine';
import {
  getMimeTypeForFilename,
  getReferenceFileAbsolutePath,
  listStudioAttachedReferenceFiles,
  readAnimationReferenceLibraryForUser,
  readStoredReferenceImageAsBase64,
  storeOriginalReferenceImageBuffer,
  writeAnimationReferenceLibraryForUser,
} from './server/referenceStorage';
import {
  MAX_REFERENCE_BATCH_COUNT,
  approveAnimationReferenceLibrary,
  assignImageToAnimationSlot,
  clearAnimationSlotReference,
  createEmptyAnimationReferenceLibrary,
  enforceOneToOneClassification,
  syncVisualStyleWithReferenceLibrary,
} from './src/core/animationReferenceClassifier';
import {
  LocalProcessingEngine,
  validateLocalResourceControls,
  type PromptTemplateKind,
} from './src/core/localFoundation';
import {
  cancelProcessRunInProject,
  pauseProcessRunInProject,
  runCinematicProductionPipeline,
  runNovelCreationPipeline,
  runSingleChapterPipeline,
  type ProductionControlAction,
  type ProductionControlSignal,
} from './src/core/autoPipeline';
import {
  getProcessExecutionState,
  normalizeTwoStageProcessRecord,
  validateApprovedNovelSnapshotForProcess02,
} from './src/core/twoStageProcess';
import { analyzeAndApplyShotSequenceTransitions } from './src/core/shotTransitionEngine';
import { normalizeVisualStyleConfig } from './src/core/visualStyleConfig';
import type {
  BlueprintSectionKey,
  ChapterOutlineItem,
  ChatGptImportRecord,
  CinematicIntelligenceData,
  GenerationBudgetSettings,
  MyOwnStoryConfig,
  NotificationStageId,
  NovelProject,
  ProcessKind,
  StoryBlueprintRecord,
  StoryCreationMode,
  StoryInputForm,
  UploadedReferenceImageRecord,
  VisualStyleConfig,
  WorkflowNotificationEvent,
} from './src/core/types';


// Local workspace payloads cannot overwrite storage ownership metadata.
function sanitizeLocalProjectPatch<T extends Record<string, unknown>>(patch: T): Omit<T, 'owner_uid' | 'migrated_at'> {
  if (!patch || typeof patch !== 'object') return {} as Omit<T, 'owner_uid' | 'migrated_at'>;
  const clone = { ...patch };
  delete (clone as Record<string, unknown>).owner_uid;
  delete (clone as Record<string, unknown>).migrated_at;
  return clone;
}

const PORT = 3000;

function attachResponseAbortSignal(res: express.Response): AbortSignal {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded && !controller.signal.aborted) {
      controller.abort(new Error('Client aborted request'));
    }
  });
  return controller.signal;
}

function seedDeterministicConceptFromIdea(
  project: NovelProject,
  idea: NovelProject['novel_ideas'][number]
): NovelProject['story_concept'] {
  return {
    concept_summary: `${idea.title} — ${idea.core_premise}`,
    logline: `${idea.setting_and_era} နောက်ခံတွင် ${idea.main_character_concept} သည် ${idea.central_conflict} ကို ရင်ဆိုင်ရမည့် ဇာတ်လမ်းဖြစ်သည်။`,
    target_tone: `${idea.genre} · Emotional & Cinematic`,
    visual_direction:
      idea.cinematic_appeal ||
      `Visual Style Direction for ${project.visualStyleConfig?.activeAnimationReference?.animationTypeId || 'Studio Cinema'}`,
    approval_status: 'pending_user_approval',
    rejection_reason: null,
    source_tag: 'USER INPUT',
    updated_at: nowIso(),
  };
}

function seedDeterministicProfileFromInput(input: StoryInputForm): NonNullable<NovelProject['input_profile']> {
  const ts = nowIso();
  const missing: NonNullable<NovelProject['input_profile']>['missing_information_report'] = [];
  if (!input.setting_and_era?.trim()) {
    missing.push({
      field: 'setting_and_era',
      question_my: 'ဇာတ်လမ်းဖြစ်ပွားမည့် နေရာနှင့် ခေတ်ကာလကို သတ်မှတ်ပေးပါ။',
      importance: 'required',
      status: 'missing',
      user_answer: null,
    });
  }
  if (!input.central_conflict?.trim()) {
    missing.push({
      field: 'central_conflict',
      question_my: 'အဓိက ပဋိပက္ခ (Central Conflict) ကို ထည့်သွင်းပေးပါ။',
      importance: 'required',
      status: 'missing',
      user_answer: null,
    });
  }
  return {
    extracted_title: input.title?.trim() || 'Untitled Burmese Story',
    extracted_genres: input.genre
      ? input.genre.split(/·|,/).map((g) => g.trim()).filter(Boolean)
      : [],
    extracted_setting: input.setting_and_era?.trim() || null,
    extracted_themes: input.theme?.trim() ? [input.theme.trim()] : [],
    extracted_characters: input.main_characters?.trim() ? [input.main_characters.trim()] : [],
    extracted_conflict: input.central_conflict?.trim() || null,
    extracted_ending: input.planned_ending?.trim() || null,
    user_defined_facts: input.raw_idea?.trim() ? [input.raw_idea.trim()] : [],
    ai_suggestions: [],
    contradictions_detected: [],
    missing_information_report: missing,
    initial_story_concept: input.raw_idea?.trim() || '',
    validated_at: ts,
  };
}

interface ActiveProductionController {
  projectId: string;
  processKind: ProcessKind;
  requestedAction: ProductionControlAction;
  listeners: Set<() => void>;
  finishedPromise: Promise<NovelProject>;
  signal: ProductionControlSignal;
  aiAbortController: AbortController;
}

const getControllerKey = (projectId: string, processKind: ProcessKind) =>
  `${projectId}:${processKind}`;

const getProcess02ProjectView = (project: NovelProject): NovelProject => {
  const snapStyle = project.process_architecture?.process_02_source_snapshot?.visualStyleConfig;
  return snapStyle
    ? {
        ...project,
        visualStyleConfig: normalizeVisualStyleConfig(snapStyle),
      }
    : project;
};

async function startServer() {
  recoverInterruptedProductionRuns();
  const activeProductionControllers = new Map<string, ActiveProductionController>();
  const activeChapterControllers = new Map<
    string,
    {
      projectId: string;
      chapterId: string;
      requestedAction: ProductionControlAction;
      listeners: Set<() => void>;
      finishedPromise: Promise<NovelProject>;
      signal: ProductionControlSignal;
      aiAbortController: AbortController;
    }
  >();
  const getChapterControllerKey = (projectId: string, chapterId: string) =>
    `${projectId}::${chapterId}`;
  const localEngine = new LocalProcessingEngine({
    repository: {
      getProject: async (projectId) => getProjectById(projectId),
      saveProject: async (project) =>
        project.owner_uid ? saveProjectForUser(project, project.owner_uid) : saveProject(project),
      listProjects: async () => [],
    },
  });
  const app = express();
  app.set('trust proxy', 1);
  // Capacitor's bundled Android origin is cross-origin to the hosted backend.
  // Allow only known app origins before auth middleware handles API preflights.
  app.use(createAppCorsMiddleware());
  app.use('/api/keys', createKeyVaultRouter({ requireAuthMiddleware: requireLocalMode }));
  app.use('/api/ai', createAiGatewayRouter({ requireAuthMiddleware: requireLocalMode }));
  app.use(express.json({ limit: '100mb' }));

  const requireOwnedProject = (
    projectId: string,
    uid: string,
    res: express.Response
  ): NovelProject | null => {
    const access = getProjectAccessForUser(projectId, uid);
    if (access.status === 'not_found') {
      res.status(404).json({ error: 'Project not found.' });
      return null;
    }
    if (access.status === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: You do not have access to this project.' });
      return null;
    }
    return access.project;
  };

  // Auth Session & Non-Destructive Legacy Project Migration Endpoints
  app.get('/api/auth/me', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      res.json({
        user: req.authUser,
        legacy_migration: getLegacyMigrationStatus(uid),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect auth session.' });
    }
  });

  app.get('/api/auth/legacy-migration', requireLocalMode, (req, res) => {
    try {
      res.json(getLegacyMigrationStatus(req.authUser!.uid));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to check legacy migration status.' });
    }
  });

  app.post('/api/auth/claim-legacy-projects', requireLocalMode, (req, res) => {
    try {
      const result = claimLegacyProjectsForOwner(req.authUser!.uid);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to migrate legacy projects.';
      if (msg.startsWith('CONFLICT:')) {
        return res.status(409).json({ error: msg.replace(/^CONFLICT:\s*/, '') });
      }
      if (msg.startsWith('NO_UNCLAIMED:')) {
        return res.status(400).json({ error: msg.replace(/^NO_UNCLAIMED:\s*/, '') });
      }
      res.status(500).json({ error: msg });
    }
  });

  // List authenticated user's projects & active ID
  app.get('/api/projects', requireLocalMode, (req, res) => {
    try {
      res.json(listProjectsForUser(req.authUser!.uid));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list projects.' });
    }
  });

  // Create a new user-owned project
  app.post('/api/projects', requireLocalMode, (req, res) => {
    try {
      const { title } = (req.body ?? {}) as { title?: string };
      const created = createNewProjectForUser(req.authUser!.uid, title);
      res.status(201).json(created);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to create project.' });
    }
  });

  // Studio health / Gemini API status
  app.get('/api/studio/status', requireLocalMode, (_req, res) => {
    const geminiConfigured = isGeminiConfigured();
    res.json({
      mode: geminiConfigured ? 'GEMINI_API_CONNECTED' : 'DEMO_MOCK_NO_API',
      gemini_configured: geminiConfigured,
      mock_engine: !geminiConfigured,
      model: geminiConfigured ? 'gemini-4-hydrogen' : 'Local Mock AI Engine (No-API)',
    });
  });

  // Reset active project cleanly to fresh empty demo project
  app.post('/api/projects/:id/reset-demo', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const existing = requireOwnedProject(req.params.id, uid, res);
      if (!existing) return;
      const resetProject = {
        ...createEmptyProject(existing.project.project_id, 'Untitled Story'),
        owner_uid: uid,
        migrated_at: existing.migrated_at ?? null,
      };
      saveProjectForUser(resetProject, uid);
      res.json(resetProject);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to reset demo project.' });
    }
  });

  // Load Burmese sample story input into a project
  app.post('/api/projects/:id/load-sample', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const sample = createBurmeseSampleInput();
      project.story_input = sample;
      project.my_own_story_config = createDefaultMyOwnStoryConfig(sample);
      project.project.title = sample.title;
      project.project.genre = sample.genre.split(',').map((g) => g.trim()).filter(Boolean);
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample.' });
    }
  });

  // Load complete sample studio project for exploring the full 12-stage pipeline
  app.post('/api/projects/:id/load-full-sample', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const existing = requireOwnedProject(req.params.id, uid, res);
      if (!existing) return;
      const fullSample = {
        ...createCompleteSampleStudioProject(existing.project.project_id),
        owner_uid: uid,
        migrated_at: existing.migrated_at ?? null,
      };
      saveProjectForUser(fullSample, uid);
      res.json(fullSample);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sample project.' });
    }
  });

  // Load 400-character complete Bagan demo story into a project
  app.post('/api/projects/:id/load-demo-400', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const existing = requireOwnedProject(req.params.id, uid, res);
      if (!existing) return;
      const demo400 = {
        ...createBagan400DemoProject(existing.project.project_id),
        owner_uid: uid,
        migrated_at: existing.migrated_at ?? null,
      };
      saveProjectForUser(demo400, uid);
      res.json(demo400);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load 400-char demo project.' });
    }
  });

  // Import project JSON scoped to authenticated owner
  app.post('/api/projects/import', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const importedRaw = sanitizeLocalProjectPatch(
        (req.body ?? {}) as Record<string, unknown>
      ) as Partial<ReturnType<typeof createCompleteSampleStudioProject>>;
      if (!importedRaw || !importedRaw.project) {
        return res.status(400).json({ error: 'Invalid project JSON structure.' });
      }
      const userDb = listProjectsForUser(uid);
      let projectId = importedRaw.project.project_id || `PROJECT_${userDb.projects.length + 1}`;
      if (getProjectById(projectId)) {
        projectId = `PROJECT_${Date.now().toString().slice(-6)}`;
      }
      const normalized = normalizeProject({
        ...importedRaw,
        owner_uid: uid,
        migrated_at: null,
        project: {
          ...importedRaw.project,
          project_id: projectId,
          updated_at: nowIso(),
        },
      });
      saveProjectForUser(normalized, uid);
      res.status(201).json(normalized);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Import failed.' });
    }
  });

  // Activate project
  app.post('/api/projects/:id/activate', requireLocalMode, (req, res) => {
    try {
      const project = setActiveProjectForUser(req.params.id, req.authUser!.uid);
      res.json(project);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Project not found.';
      if (msg.startsWith('FORBIDDEN:')) {
        return res.status(403).json({ error: msg.replace(/^FORBIDDEN:\s*/, '') });
      }
      res.status(404).json({ error: msg.replace(/^NOT_FOUND:\s*/, '') });
    }
  });

  // Rehydrate a missing client-cached project safely under authenticated owner
  app.post('/api/projects/:id/rehydrate', requireLocalMode, (req, res) => {
    try {
      const result = executeRehydrateProject({
        uid: req.authUser!.uid,
        projectId: req.params.id,
        rawBody: (req.body ?? {}) as Record<string, unknown>,
      });
      res.setHeader('X-Project-Rehydrated', result.rehydrated ? 'true' : 'false');
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to rehydrate project.' });
    }
  });

  // Delete project
  app.delete('/api/projects/:id', requireLocalMode, (req, res) => {
    try {
      const db = deleteProjectForUser(req.params.id, req.authUser!.uid);
      res.json(db);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete project.';
      if (msg.startsWith('FORBIDDEN:')) {
        return res.status(403).json({ error: msg.replace(/^FORBIDDEN:\s*/, '') });
      }
      if (msg.startsWith('NOT_FOUND:')) {
        return res.status(404).json({ error: msg.replace(/^NOT_FOUND:\s*/, '') });
      }
      res.status(500).json({ error: msg });
    }
  });

  // Save story input draft or direct edits to story_bible/characters/world/outline/scenes/shots
  app.put('/api/projects/:id', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const existing = requireOwnedProject(req.params.id, uid, res);
      if (!existing) return;
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const result = executePutProjectUpdate({
        uid,
        existing,
        rawBody,
        expectedUpdatedAtHeader:
          typeof req.headers['x-expected-updated-at'] === 'string'
            ? req.headers['x-expected-updated-at']
            : null,
      });
      res.status(result.statusCode).json(result.body);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save project.' });
    }
  });

  // STAGE 1: AI Story Idea Generator (works WITHOUT manual idea input)
  app.post('/api/studio/:id/ideas/generate', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { hint, batch_index = 0, visual_style_config, selected_idea_id } = (req.body ?? {}) as {
        hint?: string;
        batch_index?: number;
        visual_style_config?: Partial<VisualStyleConfig>;
        selected_idea_id?: string | null;
      };
      const workingProject: NovelProject = visual_style_config
        ? {
            ...project,
            visualStyleConfig: normalizeVisualStyleConfig({
              ...visual_style_config,
              updated_at: nowIso(),
            }),
          }
        : project;

      const generated = await generateStoryIdeas(workingProject, hint, batch_index, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      if (visual_style_config) {
        project.visualStyleConfig = workingProject.visualStyleConfig;
      }
      const preserveIdeaId = selected_idea_id ?? project.selected_idea_id ?? null;
      const preservedFavorites = project.novel_ideas.filter(
        (idea) =>
          idea.is_favorite ||
          idea.approval_status === 'approved' ||
          (preserveIdeaId !== null && idea.idea_id === preserveIdeaId)
      );
      const nextIdeas = [
        ...generated,
        ...preservedFavorites.filter(
          (fav) => !generated.some((g) => g.title === fav.title)
        ),
      ].slice(0, 2);

      project.novel_ideas = nextIdeas;
      if (project.workflow.current_stage === 'story_input') {
        project.workflow.current_stage = 'story_idea';
      }
      project.workflow.approval_status = 'pending_user_approval';
      project.project.updated_at = nowIso();
      project.revision_history.push({
        revision_id: allocateId(project, 'REV'),
        timestamp: nowIso(),
        target_type: 'story_idea',
        target_id: project.project.project_id,
        version_id: null,
        action: 'GENERATED_IDEAS_AI_GATEWAY',
        reason: hint?.trim() ? `Generated ideas with topic focus: ${hint.trim()}` : 'Generated initial Burmese story ideas',
      });
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Idea generation failed.');
      }
    }
  });

  // STAGE 1: Story Idea Actions (FAVORITE | EDIT | APPROVE | REJECT)
  app.post('/api/studio/:id/ideas/:ideaId/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    try {
      const { ideaId } = req.params;
      const { action, patch, reason } = (req.body ?? {}) as {
        action: 'FAVORITE' | 'EDIT' | 'APPROVE' | 'REJECT';
        patch?: Partial<typeof project.novel_ideas[number]>;
        reason?: string;
      };

      const targetIdx = project.novel_ideas.findIndex((i) => i.idea_id === ideaId);
      if (targetIdx < 0) return res.status(404).json({ error: 'Story idea not found.' });

      const ts = nowIso();

      if (action === 'FAVORITE') {
        project.novel_ideas[targetIdx] = {
          ...project.novel_ideas[targetIdx],
          is_favorite: !project.novel_ideas[targetIdx].is_favorite,
          updated_at: ts,
        };
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'EDIT') {
        project.novel_ideas[targetIdx] = {
          ...project.novel_ideas[targetIdx],
          ...(patch ?? {}),
          approval_status: 'pending_user_approval',
          updated_at: ts,
        };
        if (project.selected_idea_id === ideaId) {
          const editedIdea = project.novel_ideas[targetIdx];
          project.story_input.title = editedIdea.title;
          project.story_input.genre = editedIdea.genre;
          project.story_input.raw_idea = editedIdea.core_premise;
          project.story_input.setting_and_era = editedIdea.setting_and_era;
          project.story_input.theme = editedIdea.main_theme;
          project.story_input.main_characters = editedIdea.main_character_concept;
          project.story_input.central_conflict = editedIdea.central_conflict;
          project.story_input.planned_ending = editedIdea.planned_ending;
        }
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'REJECT') {
        project.novel_ideas[targetIdx] = {
          ...project.novel_ideas[targetIdx],
          approval_status: 'rejected',
          updated_at: ts,
        };
        if (project.selected_idea_id === ideaId) {
          project.selected_idea_id = null;
        }
        project.revision_history.push({
          revision_id: allocateId(project, 'REV'),
          timestamp: ts,
          target_type: 'story_idea',
          target_id: ideaId,
          version_id: null,
          action: 'IDEA_REJECTED',
          reason: reason || 'Rejected by user',
        });
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'APPROVE') {
        project.novel_ideas = project.novel_ideas.map((item) =>
          item.idea_id === ideaId
            ? { ...item, approval_status: 'approved', updated_at: ts }
            : item.approval_status === 'approved'
            ? { ...item, approval_status: 'generated', updated_at: ts }
            : item
        );
        const approvedIdea = project.novel_ideas[targetIdx];
        project.selected_idea_id = ideaId;
        project.project.title = approvedIdea.title;
        project.project.genre = approvedIdea.genre
          .split(/·|,/)
          .map((g) => g.trim())
          .filter(Boolean);
        project.story_input = {
          ...project.story_input,
          title: approvedIdea.title,
          genre: approvedIdea.genre,
          raw_idea: approvedIdea.core_premise,
          setting_and_era: approvedIdea.setting_and_era,
          theme: approvedIdea.main_theme,
          main_characters: approvedIdea.main_character_concept,
          central_conflict: approvedIdea.central_conflict,
          planned_ending: approvedIdea.planned_ending,
        };
        project.story_concept = seedDeterministicConceptFromIdea(project, approvedIdea);
        project.input_profile = seedDeterministicProfileFromInput(project.story_input);
        project.workflow.current_stage = 'story_concept';
        project.workflow.approval_status = 'pending_user_approval';
        project.project.updated_at = ts;
        project.revision_history.push({
          revision_id: allocateId(project, 'REV'),
          timestamp: ts,
          target_type: 'story_idea',
          target_id: ideaId,
          version_id: null,
          action: 'IDEA_APPROVED',
          reason: 'Approved story idea and seeded Story Concept for review.',
        });
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      return res.status(400).json({ error: 'Unsupported idea action.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Idea action failed.' });
    }
  });

  // STAGE 2: Story Concept Actions (GENERATE | REGENERATE | EDIT | APPROVE | REJECT)
  app.post('/api/studio/:id/concept/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    try {
      const { action, concept_summary, logline, target_tone, visual_direction, reason, visual_style_config } =
        (req.body ?? {}) as {
          action: 'GENERATE' | 'REGENERATE' | 'EDIT' | 'APPROVE' | 'REJECT';
          concept_summary?: string;
          logline?: string;
          target_tone?: string;
          visual_direction?: string;
          reason?: string;
          visual_style_config?: Partial<VisualStyleConfig>;
        };
      const ts = nowIso();

      if (action === 'GENERATE' || action === 'REGENERATE') {
        if (!context) {
          return sendMissingApiKeyError(res);
        }
        const workingProject: NovelProject = visual_style_config
          ? {
              ...project,
              visualStyleConfig: normalizeVisualStyleConfig({
                ...visual_style_config,
                updated_at: ts,
              }),
            }
          : project;
        const selectedIdea = project.novel_ideas.find(
          (i) => i.idea_id === project.selected_idea_id
        );
        const generatedConcept = await generateStoryConcept(workingProject, selectedIdea, context);
        if (reqSignal.aborted || res.writableEnded) {
          return;
        }
        if (visual_style_config) {
          project.visualStyleConfig = workingProject.visualStyleConfig;
        }
        project.story_concept = generatedConcept;
        project.workflow.current_stage = 'story_concept';
        project.workflow.approval_status = 'pending_user_approval';
        project.project.updated_at = ts;
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (visual_style_config) {
        project.visualStyleConfig = normalizeVisualStyleConfig({
          ...visual_style_config,
          updated_at: ts,
        });
      }

      if (action === 'EDIT') {
        project.story_concept = {
          ...project.story_concept,
          concept_summary: concept_summary ?? project.story_concept.concept_summary,
          logline: logline ?? project.story_concept.logline,
          target_tone: target_tone ?? project.story_concept.target_tone,
          visual_direction: visual_direction ?? project.story_concept.visual_direction,
          approval_status: 'pending_user_approval',
          updated_at: ts,
        };
        project.project.updated_at = ts;
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'REJECT') {
        project.story_concept = {
          ...project.story_concept,
          approval_status: 'needs_revision',
          rejection_reason: reason || 'User requested revision on Story Concept.',
          updated_at: ts,
        };
        project.workflow.current_stage = 'story_concept';
        project.workflow.approval_status = 'needs_revision';
        project.revision_history.push({
          revision_id: allocateId(project, 'REV'),
          timestamp: ts,
          target_type: 'story_concept',
          target_id: project.project.project_id,
          version_id: null,
          action: 'CONCEPT_REVISION_REQUESTED',
          reason: reason || 'User requested revision',
        });
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'APPROVE') {
        if (!project.story_concept.concept_summary.trim()) {
          return res.status(400).json({ error: 'Story Concept summary cannot be empty.' });
        }
        project.story_concept = {
          ...project.story_concept,
          approval_status: 'approved',
          rejection_reason: null,
          updated_at: ts,
        };
        if (!project.input_profile) {
          project.input_profile = seedDeterministicProfileFromInput(project.story_input);
        }
        project.workflow.current_stage = 'story_architecture';
        project.workflow.approval_status = 'approved';
        project.project.updated_at = ts;
        project.revision_history.push({
          revision_id: allocateId(project, 'REV'),
          timestamp: ts,
          target_type: 'story_concept',
          target_id: project.project.project_id,
          version_id: null,
          action: 'CONCEPT_APPROVED',
          reason: 'Story Concept approved by user.',
        });
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      return res.status(400).json({ error: 'Unsupported concept action.' });
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Concept action failed.');
      }
    }
  });

  // MODULE 01: Interpret Manual Story Input (BYOK Gateway Required)
  app.post('/api/studio/:id/interpret', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { story_input, visual_style_config } = req.body as {
        story_input: StoryInputForm;
        visual_style_config?: Partial<VisualStyleConfig>;
      };
      if (!story_input?.raw_idea?.trim()) {
        return res.status(400).json({ error: 'ဇာတ်လမ်းအကြံဉာဏ် (Story Idea) ကို ဦးစွာ ထည့်သွင်းပါ။' });
      }

      const nextStyleConfig = visual_style_config
        ? normalizeVisualStyleConfig({
            ...visual_style_config,
            updated_at: nowIso(),
          })
        : project.visualStyleConfig;

      const workingProject: NovelProject = {
        ...project,
        story_input,
        visualStyleConfig: nextStyleConfig,
      };

      const interpretPool = getOrCreateStandaloneServerPool({
        userId: context.userId,
        keyId: context.keyId,
        provider: context.provider,
        modelId: context.modelId,
      });
      interpretPool.beginNewGeneration();
      const scopedContext: GatewayExecutionContext = {
        ...context,
        poolManager: interpretPool,
      };

      const profile = await interpretStoryInput(story_input, scopedContext);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      const nextConcept = !project.story_concept.concept_summary.trim()
        ? await generateStoryConcept(workingProject, null, scopedContext)
        : project.story_concept;
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      project.visualStyleConfig = nextStyleConfig;
      project.story_input = story_input;
      if (story_input.title.trim()) {
        project.project.title = story_input.title.trim();
      } else if (profile.extracted_title !== 'unknown') {
        project.project.title = profile.extracted_title;
      }
      if (story_input.genre.trim()) {
        project.project.genre = story_input.genre
          .split(',')
          .map((g) => g.trim())
          .filter(Boolean);
      }
      project.input_profile = profile;
      project.story_concept = nextConcept;
      project.workflow.current_stage = 'story_concept';
      project.workflow.generation_status = 'idle';
      project.active_job = null;
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);

      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Story interpretation failed.', { project });
      }
    }
  });

  // MODULE 02: Build Complete Story Architecture (BYOK Gateway Required)
  app.post('/api/studio/:id/architect', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { notes, visual_style_config } = (req.body ?? {}) as {
        notes?: string;
        visual_style_config?: Partial<VisualStyleConfig>;
      };
      const nextStyleConfig = visual_style_config
        ? normalizeVisualStyleConfig({
            ...visual_style_config,
            updated_at: nowIso(),
          })
        : project.visualStyleConfig;

      const workingProject: NovelProject = {
        ...project,
        visualStyleConfig: nextStyleConfig,
      };

      const arch = await buildStoryArchitecture(workingProject, notes, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      const timestamp = nowIso();
      project.visualStyleConfig = nextStyleConfig;
      project.project.title = arch.title;
      project.project.genre = arch.genre;
      project.story_bible = {
        ...arch.story_bible,
        status: 'draft',
        confirmed_facts: [],
        approved_at: null,
      };
      project.characters = arch.characters;
      project.world = {
        ...arch.world,
        status: 'draft',
      };
      project.chapter_outline = arch.chapter_outline;
      project.chapters = [];
      project.complete_novel_review = {
        approval_status: 'not_required',
        review_notes: '',
        approved_at: null,
        rejected_reason: null,
      };
      project.story_memory.active_plot_threads = arch.initial_plot_threads.map((t, idx) => ({
        thread_id: t.thread_id || `THREAD_${String(idx + 1).padStart(3, '0')}`,
        title: t.title,
        description: t.description,
        introduced_in: { chapter_id: null, part_id: null },
        status: 'active',
        last_updated_at: timestamp,
        planned_resolution: t.planned_resolution,
        resolution_reference: null,
      }));
      project.workflow.current_stage = 'story_bible_review';
      project.workflow.approval_status = 'pending_user_approval';
      project.workflow.architecture_approved = false;
      project.workflow.outline_approved = false;
      project.workflow.bible_rejection_reason = null;
      project.workflow.outline_rejection_reason = null;
      project.workflow.generation_status = 'idle';
      project.active_job = null;
      project.project.updated_at = timestamp;
      saveProjectForUser(project, uid);

      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Story architecture generation failed.', { project });
      }
    }
  });

  // Approve Story Bible / Chapter Outline
  app.post('/api/studio/:id/approve-architecture', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { scope } = (req.body ?? {}) as { scope?: 'story_bible' | 'chapter_outline' | 'all' };
      const updated = approveStoryArchitecture(project, scope ?? 'all');
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Approval failed.' });
    }
  });

  // Reject / Request Revision on Story Bible or Chapter Outline
  app.post('/api/studio/:id/architecture/reject', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { scope, reason } = (req.body ?? {}) as {
        scope?: 'story_bible' | 'chapter_outline';
        reason?: string;
      };
      const updated = rejectStoryArchitecture(project, scope ?? 'story_bible', reason);
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rejection failed.' });
    }
  });

  // ============================================================================
  // STEP 1.5 MACRO OUTLINE ROUTE (LIGHTWEIGHT SPINE — PRESERVES APPROVED CANON)
  // ============================================================================

  app.post('/api/studio/:id/outline/generate', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { notes, visual_style_config } = (req.body ?? {}) as {
        notes?: string;
        visual_style_config?: Partial<VisualStyleConfig>;
      };
      const nextStyleConfig = visual_style_config
        ? normalizeVisualStyleConfig({
            ...visual_style_config,
            updated_at: nowIso(),
          })
        : project.visualStyleConfig;

      const workingProject: NovelProject = {
        ...project,
        visualStyleConfig: nextStyleConfig,
      };

      const macroDraft = await generateMacroOutline(workingProject, notes, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      const updated = applyNovelOutlineDraftToProject(workingProject, macroDraft, {
        approve: false,
        sourceTag: 'AI GENERATED',
        aiGenerated: true,
      });
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Macro Story Outline generation failed.', { project });
      }
    }
  });

  // ============================================================================
  // V5 FULL STORY BLUEPRINT ROUTES (BEFORE WRITING CHAPTER PROSE)
  // ============================================================================

  const VALID_BLUEPRINT_SECTIONS = new Set<BlueprintSectionKey>([
    'main_story_info',
    'story_structure',
    'character_architecture',
    'world_building',
    'plot_architecture',
    'ending_architecture',
    'chapter_outlines',
  ]);

  app.post('/api/studio/:id/blueprint/generate', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { notes, visual_style_config } = (req.body ?? {}) as {
        notes?: string;
        visual_style_config?: Partial<VisualStyleConfig>;
      };
      const nextStyleConfig = visual_style_config
        ? normalizeVisualStyleConfig({
            ...visual_style_config,
            updated_at: nowIso(),
          })
        : project.visualStyleConfig;

      const workingProject: NovelProject = {
        ...project,
        visualStyleConfig: nextStyleConfig,
      };

      const blueprintPayload = await generateFullStoryBlueprint(workingProject, notes, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      const updated = applyGeneratedStoryBlueprint(
        workingProject,
        blueprintPayload,
        'Generated complete V5 Full Story Blueprint via AI Gateway'
      );
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Full Story Blueprint generation failed.', { project });
      }
    }
  });

  app.put('/api/studio/:id/blueprint/sections/:sectionKey', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const sectionKey = req.params.sectionKey as BlueprintSectionKey;
      if (!VALID_BLUEPRINT_SECTIONS.has(sectionKey)) {
        return res.status(400).json({ error: `Unsupported blueprint section "${sectionKey}".` });
      }
      const { value, reason, target_chapter_id } = (req.body ?? {}) as {
        value?: StoryBlueprintRecord[BlueprintSectionKey];
        reason?: string;
        target_chapter_id?: string;
      };
      if (value === undefined) {
        return res.status(400).json({ error: 'value payload is required.' });
      }
      const updated = updateBlueprintSectionTransaction(project, sectionKey, value, {
        action: 'edited',
        reason,
        targetChapterId: target_chapter_id,
      });
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update Blueprint section.',
      });
    }
  });

  app.post('/api/studio/:id/blueprint/sections/:sectionKey/regenerate', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const sectionKey = req.params.sectionKey as BlueprintSectionKey;
    if (!VALID_BLUEPRINT_SECTIONS.has(sectionKey)) {
      return res.status(400).json({ error: `Unsupported blueprint section "${sectionKey}".` });
    }

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { instruction } = (req.body ?? {}) as { instruction?: string };
      const regeneratedValue = await regenerateBlueprintSection(
        project,
        sectionKey,
        instruction,
        context
      );
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      const updated = updateBlueprintSectionTransaction(
        project,
        sectionKey,
        regeneratedValue,
        {
          action: 'regenerated_section',
          reason: instruction?.trim() || `AI regenerated section: ${sectionKey}`,
        }
      );
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Blueprint section regeneration failed.');
      }
    }
  });

  app.put('/api/studio/:id/blueprint/outlines/:chapterId', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { patch, reason } = (req.body ?? {}) as {
        patch?: Partial<ChapterOutlineItem>;
        reason?: string;
      };
      if (!patch || typeof patch !== 'object') {
        return res.status(400).json({ error: 'patch object is required.' });
      }
      const updated = updateSingleChapterOutlineInBlueprintTransaction(
        project,
        req.params.chapterId,
        patch,
        'edited',
        reason
      );
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update chapter outline.',
      });
    }
  });

  app.post('/api/studio/:id/blueprint/outlines/:chapterId/regenerate', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    try {
      const { instruction } = (req.body ?? {}) as { instruction?: string };
      const regeneratedOutline = await regenerateChapterOutline(
        project,
        req.params.chapterId,
        instruction,
        context
      );
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      const updated = updateSingleChapterOutlineInBlueprintTransaction(
        project,
        req.params.chapterId,
        regeneratedOutline,
        'regenerated_chapter_outline',
        instruction?.trim() || `AI regenerated outline for ${req.params.chapterId}`
      );
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Chapter outline regeneration failed.');
      }
    }
  });

  app.post('/api/studio/:id/blueprint/approve', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { approval_notes } = (req.body ?? {}) as { approval_notes?: string };
      const updated = approveStoryBlueprintTransaction(project, approval_notes);
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Blueprint approval failed.',
      });
    }
  });

  app.post('/api/studio/:id/blueprint/reject', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { reason } = (req.body ?? {}) as { reason?: string };
      const updated = rejectStoryBlueprintTransaction(project, reason);
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Blueprint rejection failed.',
      });
    }
  });

  app.post('/api/studio/:id/blueprint/restore', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { version_id } = (req.body ?? {}) as { version_id?: string };
      if (!version_id?.trim()) {
        return res.status(400).json({ error: 'version_id is required.' });
      }
      const updated = restoreBlueprintVersionTransaction(project, version_id.trim());
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Blueprint restore failed.',
      });
    }
  });

  // ============================================================================
  // V5 API BUDGET & SELECTIVE CONTEXT ROUTES
  // ============================================================================

  app.put('/api/studio/:id/budget-settings', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const patch = (req.body ?? {}) as Partial<GenerationBudgetSettings>;
      const normalized = normalizeGenerationBudgetSettings({
        ...(project.generation_budget_settings ?? {}),
        ...patch,
      });
      project.generation_budget_settings = normalized;
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update budget settings.',
      });
    }
  });

  app.post('/api/studio/:id/chapters/:chapterId/budget-preview', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { provider, model_id, settings_override } = (req.body ?? {}) as {
        provider?: 'OpenAI' | 'Gemini' | 'Claude' | 'Custom';
        model_id?: string;
        settings_override?: Partial<GenerationBudgetSettings>;
      };
      const effectiveSettings = normalizeGenerationBudgetSettings({
        ...(project.generation_budget_settings ?? {}),
        ...(settings_override ?? {}),
      });
      const workingProject: NovelProject = {
        ...project,
        generation_budget_settings: effectiveSettings,
      };
      const selectiveContext = buildSelectiveChapterContext(
        workingProject,
        req.params.chapterId,
        effectiveSettings.context_budget_tokens
      );
      const outline =
        workingProject.story_blueprint?.chapter_outlines.find(
          (o) => o.chapter_id === req.params.chapterId
        ) ??
        workingProject.chapter_outline.find((o) => o.chapter_id === req.params.chapterId) ??
        null;
      const budget = evaluateChapterBudget({
        promptText: JSON.stringify(selectiveContext),
        outline,
        provider: provider ?? 'Gemini',
        modelId: model_id,
        settings: effectiveSettings,
      });
      const plannedChunks = planChapterChunks(workingProject, req.params.chapterId);
      res.json({
        selectiveContext,
        budget,
        plannedChunks,
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Budget preview failed.',
      });
    }
  });

  // ============================================================================
  // V5 SINGLE-CHAPTER STREAMING GENERATION, PAUSE/CANCEL, AND REVIEW ACTIONS
  // ============================================================================

  app.post('/api/studio/:id/chapters/:chapterId/generate-stream', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { chapterId } = req.params;
    const projectId = project.project.project_id;
    const chapterCtrlKey = getChapterControllerKey(projectId, chapterId);
    if (activeChapterControllers.has(chapterCtrlKey)) {
      return res.status(409).json({
        error: `Chapter ${chapterId} is already generating.`,
      });
    }

    const {
      mode = 'generate',
      instruction,
      retry_chunk_index,
      resume_from_checkpoint,
    } = (req.body ?? {}) as {
      mode?: 'generate' | 'revise' | 'rewrite' | 'regenerate';
      instruction?: string;
      retry_chunk_index?: number;
      resume_from_checkpoint?: boolean;
    };

    const gate = canGenerateSingleChapter(project, chapterId, mode);
    if (!gate.allowed) {
      return res.status(400).json({ error: gate.reason || 'Chapter generation locked.' });
    }

    const aiAbortController = new AbortController();
    const { context, validationError } = extractGatewayContextFromRequest(
      req,
      aiAbortController.signal
    );
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        if (!aiAbortController.signal.aborted) {
          aiAbortController.abort(new Error('Client disconnected'));
        }
      }
    });

    let resolveFinished!: (proj: NovelProject) => void;
    const finishedPromise = new Promise<NovelProject>((resolve) => {
      resolveFinished = resolve;
    });

    const controller = {
      projectId,
      chapterId,
      requestedAction: 'none' as ProductionControlAction,
      listeners: new Set<() => void>(),
      finishedPromise,
      aiAbortController,
      signal: {
        getRequestedAction: () => controller.requestedAction,
        subscribeInterrupt: (listener: () => void) => {
          controller.listeners.add(listener);
          return () => {
            controller.listeners.delete(listener);
          };
        },
      },
    };
    activeChapterControllers.set(chapterCtrlKey, controller);

    try {
      const result = await runSingleChapterPipeline(project, {
        chapterId,
        mode,
        userInstruction: instruction,
        retryChunkIndex: typeof retry_chunk_index === 'number' ? retry_chunk_index : undefined,
        resumeFromCheckpoint: Boolean(resume_from_checkpoint),
        aiGenerators: createGatewayPipelineGenerators(
          context,
          aiAbortController.signal,
          (snapshot) => {
            if (!clientClosed && !res.writableEnded) {
              res.write(`${JSON.stringify({ type: 'workflow_status', snapshot })}\n`);
            }
          },
          {
            onApiAttempt: (attempt) => {
              if (!clientClosed && !res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'api_attempt', attempt })}\n`);
              }
            },
            onAiChunk: (chunk) => {
              if (!clientClosed && !res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'ai_chunk', chunk })}\n`);
              }
            },
          }
        ),
        allowMockFallback: false,
        controlSignal: controller.signal,
        onChapterChunkProgress: (update) => {
          if (!clientClosed && !res.writableEnded) {
            res.write(
              `${JSON.stringify({ type: 'chunk_progress', chapterId, update })}\n`
            );
          }
        },
        onRetryWait: (info) => {
          if (!clientClosed && !res.writableEnded) {
            res.write(
              `${JSON.stringify({ type: 'retry_wait', chapterId, info })}\n`
            );
          }
        },
        onProgress: (event, snapshot) => {
          const savedSnap = saveProjectForUser(snapshot, uid);
          if (!clientClosed && !res.writableEnded) {
            res.write(
              `${JSON.stringify({ type: 'progress', chapterId, event, project: savedSnap })}\n`
            );
          }
        },
      });

      const savedFinal = saveProjectForUser(result.project, uid);
      resolveFinished(savedFinal);

      if (!clientClosed && !res.writableEnded) {
        if (result.paused) {
          res.write(
            `${JSON.stringify({ type: 'paused', chapterId, project: savedFinal })}\n`
          );
        } else if (result.cancelled) {
          res.write(
            `${JSON.stringify({ type: 'cancelled', chapterId, project: savedFinal })}\n`
          );
        } else if (!result.completed && result.blockedReason) {
          res.write(
            `${JSON.stringify({
              type: 'error',
              chapterId,
              error: result.blockedReason,
              project: savedFinal,
            })}\n`
          );
        } else {
          res.write(
            `${JSON.stringify({
              type: 'done',
              chapterId,
              completed: result.completed,
              awaitingUserApproval: result.awaitingUserApproval ?? true,
              project: savedFinal,
            })}\n`
          );
        }
        res.end();
      }
    } catch (err) {
      const access = getProjectAccessForUser(projectId, uid);
      const latest = access.status === 'ok' ? access.project : project;
      const errMsg = err instanceof Error ? err.message : 'Single-chapter generation failed.';
      const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const errCode = typeof errObj.code === 'string' ? errObj.code : undefined;
      const isCancelledAbort =
        controller.requestedAction === 'cancel' ||
        aiAbortController.signal.aborted ||
        errCode === 'REQUEST_ABORTED';
      const failedProj = saveProjectForUser(
        markChapterGenerationInterruptedOrFailed(
          latest,
          chapterId,
          isCancelledAbort ? 'CANCELLED' : controller.requestedAction === 'pause' ? 'PAUSED' : 'FAILED',
          errMsg
        ),
        uid
      );
      resolveFinished(failedProj);

      const retryAfterMs =
        typeof errObj.retryAfterMs === 'number' ? errObj.retryAfterMs : undefined;
      const httpStatus =
        typeof errObj.httpStatus === 'number'
          ? errObj.httpStatus
          : typeof errObj.statusCode === 'number'
          ? errObj.statusCode
          : undefined;
      const retryResetKnown =
        typeof errObj.retryResetKnown === 'boolean' ? errObj.retryResetKnown : undefined;
      const errorDetails = errObj.errorDetails ?? undefined;
      const timedOutPhase =
        typeof errObj.timedOutPhase === 'string' ? errObj.timedOutPhase : undefined;
      if (!clientClosed && !res.writableEnded) {
        if (isCancelledAbort) {
          res.write(`${JSON.stringify({ type: 'cancelled', chapterId, project: failedProj })}\n`);
        } else {
          res.write(
            `${JSON.stringify({
              type: 'error',
              chapterId,
              error: errMsg,
              ...(errCode ? { code: errCode } : {}),
              ...(typeof httpStatus === 'number' ? { httpStatus } : {}),
              ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
              ...(typeof retryResetKnown === 'boolean' ? { retryResetKnown } : {}),
              ...(errorDetails ? { errorDetails } : {}),
              ...(timedOutPhase ? { timedOutPhase } : {}),
              project: failedProj,
            })}\n`
          );
        }
        res.end();
      }
    } finally {
      activeChapterControllers.delete(chapterCtrlKey);
    }
  });

  app.post('/api/studio/:id/chapters/:chapterId/pause', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    const { chapterId } = req.params;
    const key = getChapterControllerKey(project.project.project_id, chapterId);
    const active = activeChapterControllers.get(key);
    if (active) {
      if (active.requestedAction !== 'cancel') {
        active.requestedAction = 'pause';
        for (const listener of active.listeners) {
          listener();
        }
      }
      const saved = await active.finishedPromise;
      return res.json(saved);
    }
    const ch = project.chapters.find((c) => c.chapter_id === chapterId);
    if (ch?.chapter_lifecycle_status === 'GENERATING' || project.active_job?.chapter_id === chapterId) {
      const paused = saveProjectForUser(
        markChapterGenerationInterruptedOrFailed(
          project,
          chapterId,
          'PAUSED',
          'Chapter generation paused by user.',
          ch?.chunks
        ),
        uid
      );
      return res.json(paused);
    }
    return res.json(project);
  });

  app.post('/api/studio/:id/chapters/:chapterId/cancel', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    const { chapterId } = req.params;
    const key = getChapterControllerKey(project.project.project_id, chapterId);
    const active = activeChapterControllers.get(key);
    if (active) {
      active.requestedAction = 'cancel';
      if (!active.aiAbortController.signal.aborted) {
        active.aiAbortController.abort(new Error('Chapter generation cancelled by user'));
      }
      for (const listener of active.listeners) {
        listener();
      }
      const saved = await active.finishedPromise;
      return res.json(saved);
    }
    const ch = project.chapters.find((c) => c.chapter_id === chapterId);
    if (
      ch?.chapter_lifecycle_status === 'GENERATING' ||
      ch?.chapter_lifecycle_status === 'PAUSED' ||
      project.active_job?.chapter_id === chapterId
    ) {
      const cancelled = saveProjectForUser(
        markChapterGenerationInterruptedOrFailed(
          project,
          chapterId,
          'CANCELLED',
          'Chapter generation cancelled by user.',
          ch?.chunks
        ),
        uid
      );
      return res.json(cancelled);
    }
    return res.json(project);
  });

  app.post('/api/studio/:id/chapters/:chapterId/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    const { chapterId } = req.params;
    const { action, summary, reason, edited_text, edited_title, version_id, issue_id, part_id } = (
      req.body ?? {}
    ) as {
      action: 'APPROVE' | 'REJECT' | 'EDIT' | 'RESTORE_VERSION' | 'RESOLVE_ISSUE';
      summary?: string;
      reason?: string;
      edited_text?: string;
      edited_title?: string;
      version_id?: string;
      issue_id?: string;
      part_id?: string;
    };

    try {
      if (action === 'APPROVE') {
        const updated = approveSingleChapterTransaction(project, chapterId, summary);
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      if (action === 'REJECT') {
        const updated = rejectSingleChapterTransaction(project, chapterId, reason);
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      if (action === 'RESTORE_VERSION') {
        if (!version_id?.trim()) {
          return res.status(400).json({ error: 'version_id is required to restore chapter version.' });
        }
        const updated = restoreChapterVersionTransaction(project, chapterId, version_id.trim());
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      if (action === 'RESOLVE_ISSUE') {
        const ch = project.chapters.find((c) => c.chapter_id === chapterId);
        if (!ch) return res.status(404).json({ error: 'Chapter not found.' });
        const markResolved = (issues: typeof ch.parts[number]['continuity_report']['issues']) =>
          issues.map((iss) => (iss.issue_id === issue_id ? { ...iss, resolved: true } : iss));
        ch.parts = ch.parts.map((pt) => {
          const nextIssues = markResolved(pt.continuity_report.issues);
          const stillCritical = nextIssues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
          return {
            ...pt,
            continuity_report: {
              ...pt.continuity_report,
              status: stillCritical ? 'needs_revision' : 'passed',
              issues: nextIssues,
            },
            approval_status: stillCritical ? pt.approval_status : 'pending_user_approval',
          };
        });
        if (ch.versions && ch.versions.length > 0) {
          const lastIdx = ch.versions.length - 1;
          const nextIssues = markResolved(ch.versions[lastIdx].continuity_report.issues);
          const stillCritical = nextIssues.some((i) => i.severity === 'CRITICAL' && !i.resolved);
          ch.versions[lastIdx] = {
            ...ch.versions[lastIdx],
            continuity_report: {
              ...ch.versions[lastIdx].continuity_report,
              status: stillCritical ? 'needs_revision' : 'passed',
              issues: nextIssues,
            },
          };
          ch.approval_status = stillCritical ? 'needs_revision' : 'pending_user_approval';
        }
        project.project.updated_at = nowIso();
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'EDIT') {
        if (!edited_text?.trim()) {
          return res.status(400).json({ error: 'Edited Burmese chapter prose cannot be empty.' });
        }
        const ch = project.chapters.find((c) => c.chapter_id === chapterId);
        const existingPart =
          (part_id && ch?.parts.find((p) => p.part_id === part_id)) || ch?.parts[0];

        let revalSummary = ch?.chapter_summary || edited_text.trim().slice(0, 180);
        let revalEnding = ch?.chapter_ending || edited_text.trim().slice(-160);
        let revalContinuity = existingPart?.continuity_report;
        let revalQuality = existingPart?.quality_report;

        if (context && existingPart) {
          const reval = await revalidateEditedPart(project, chapterId, existingPart, edited_text, context);
          if (reqSignal.aborted || res.writableEnded) {
            return;
          }
          revalSummary = reval.part_summary || revalSummary;
          revalEnding = reval.ending_state || revalEnding;
          revalContinuity = reval.continuity_report;
          revalQuality = reval.quality_report;
        }

        const updated = applySingleChapterDraft(project, {
          chapter_id: chapterId,
          title: edited_title?.trim() || ch?.title,
          novel_text: edited_text,
          chapter_summary: revalSummary,
          chapter_ending: revalEnding,
          continuity_report: revalContinuity,
          quality_report: revalQuality,
          memory_update_proposal: existingPart?.memory_update_proposal,
          chunks: ch?.chunks,
          source: 'edited',
          revision_reason: reason || 'Manual author edit',
          target_part_id: part_id ?? null,
          preserve_multi_part: true,
        });
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      return res.status(400).json({ error: 'Unsupported chapter action.' });
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof Error && err.name === 'AiGatewayError') {
        return sendStudioAiError(res, err, 'Chapter action failed.');
      }
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Chapter action failed.',
      });
    }
  });

  app.post('/api/studio/:id/novel/assembly-audit', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const report = buildCompleteNovelAssemblyReport(project);
      if (report.canAssemble && project.complete_novel_review.approval_status !== 'approved') {
        project.complete_novel_review = {
          ...project.complete_novel_review,
          approval_status: 'pending_user_approval',
          compiled_word_count: report.totalWords,
          compiled_char_count: report.totalChars,
        };
        project.project.updated_at = nowIso();
        saveProjectForUser(project, uid);
      }
      res.json({ report, project });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Complete novel assembly audit failed.',
      });
    }
  });

  // MODULE 03 + 06 + 07: Generate / Revise / Rewrite a Novel Part (BYOK Gateway Required)
  app.post('/api/studio/:id/chapters/:chapterId/parts', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const { chapterId } = req.params;
    const {
      part_number,
      mode = 'generate',
      instruction,
    } = (req.body ?? {}) as {
      part_number: number;
      mode?: 'generate' | 'revise' | 'rewrite';
      instruction?: string;
    };

    try {
      if (mode === 'generate') {
        const gate = canGeneratePart(project, chapterId, part_number);
        if (!gate.allowed) {
          return res.status(400).json({ error: gate.reason });
        }
      }

      const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
      const existingPart = chapter?.parts.find((p) => p.part_number === part_number);

      const payload = await generateNovelPartWithValidation(
        project,
        chapterId,
        part_number,
        mode,
        instruction,
        existingPart,
        context
      );
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      const applyMode =
        mode === 'revise' ? 'revised' : mode === 'rewrite' ? 'rewritten' : 'generated';
      const updated = applyPartDraft(
        project,
        chapterId,
        payload,
        applyMode,
        instruction ?? null
      );
      updated.active_job = null;
      saveProjectForUser(updated, uid);

      res.json(updated);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Part generation failed.', { project });
      }
    }
  });

  // Dismiss/Clear interrupted job banner safely
  app.post('/api/studio/:id/clear-job', requireLocalMode, (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    project.active_job = null;
    project.workflow.generation_status = 'idle';
    saveProjectForUser(project, uid);
    res.json(project);
  });

  // MODULE 05: Part Actions (APPROVE, APPROVE_AND_CONTINUE, REJECT, EDIT, RESOLVE_ISSUE)
  app.post('/api/studio/:id/chapters/:chapterId/parts/:partId/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    const { chapterId, partId } = req.params;
    const { action, reason, edited_text, issue_id } = (req.body ?? {}) as {
      action: 'APPROVE' | 'APPROVE_AND_CONTINUE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE';
      reason?: string;
      edited_text?: string;
      issue_id?: string;
    };

    try {
      if (action === 'RESOLVE_ISSUE') {
        const ch = project.chapters.find((c) => c.chapter_id === chapterId);
        const pt = ch?.parts.find((p) => p.part_id === partId);
        if (!pt) return res.status(404).json({ error: 'Part not found.' });
        pt.continuity_report.issues = pt.continuity_report.issues.map((iss) =>
          iss.issue_id === issue_id ? { ...iss, resolved: true } : iss
        );
        const stillCritical = pt.continuity_report.issues.some(
          (i) => i.severity === 'CRITICAL' && !i.resolved
        );
        if (!stillCritical) {
          pt.continuity_report.status = 'passed';
          pt.approval_status = 'pending_user_approval';
        }
        saveProjectForUser(project, uid);
        return res.json(project);
      }

      if (action === 'EDIT') {
        if (!context) {
          return sendMissingApiKeyError(res);
        }
        if (!edited_text?.trim()) {
          return res.status(400).json({ error: 'Edited Burmese novel text cannot be empty.' });
        }
        const ch = project.chapters.find((c) => c.chapter_id === chapterId);
        const pt = ch?.parts.find((p) => p.part_id === partId);
        if (!pt) return res.status(404).json({ error: 'Part not found.' });

        const reval = await revalidateEditedPart(project, chapterId, pt, edited_text, context);
        if (reqSignal.aborted || res.writableEnded) {
          return;
        }

        const updated = applyPartDraft(
          project,
          chapterId,
          {
            part_number: pt.part_number,
            title: pt.title,
            narrative_objective: pt.narrative_objective,
            estimated_length: `${edited_text.length} chars (AI Gateway Validated)`,
            novel_text: edited_text,
            opening_state: pt.opening_state,
            ending_state: reval.ending_state,
            part_summary: reval.part_summary,
            continuity_report: reval.continuity_report,
            quality_report: reval.quality_report,
            memory_update_proposal: pt.memory_update_proposal,
          },
          'edited',
          reason || 'Manual author edit',
          pt.approval_status === 'approved'
        );
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      if (action === 'REJECT') {
        const updated = rejectPartTransaction(project, chapterId, partId, reason);
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }

      if (action === 'APPROVE' || action === 'APPROVE_AND_CONTINUE') {
        let updated = approvePartTransaction(project, chapterId, partId);
        saveProjectForUser(updated, uid);

        if (action === 'APPROVE_AND_CONTINUE') {
          const ch = updated.chapters.find((c) => c.chapter_id === chapterId);
          const approvedCount = ch?.parts.filter((p) => p.approval_status === 'approved').length ?? 0;
          const nextPartNumber = approvedCount + 1;
          const gate = canGeneratePart(updated, chapterId, nextPartNumber);
          if (gate.allowed) {
            if (!context) {
              return sendMissingApiKeyError(res, undefined, { project: updated });
            }
            const payload = await generateNovelPartWithValidation(
              updated,
              chapterId,
              nextPartNumber,
              'generate',
              undefined,
              undefined,
              context
            );
            if (reqSignal.aborted || res.writableEnded) {
              return;
            }
            updated = applyPartDraft(updated, chapterId, payload, 'generated');
            saveProjectForUser(updated, uid);
          }
        }

        return res.json(updated);
      }

      return res.status(400).json({ error: 'Unsupported action.' });
    } catch (err) {
      if (res.writableEnded) return;
      if (err instanceof Error && err.name === 'AiGatewayError') {
        return sendStudioAiError(res, err, 'Action failed.');
      }
      res.status(400).json({ error: err instanceof Error ? err.message : 'Action failed.' });
    }
  });

  // Approve Complete Chapter
  app.post('/api/studio/:id/chapters/:chapterId/approve', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { summary } = (req.body ?? {}) as { summary?: string };
      const updated = approveChapterTransaction(project, req.params.chapterId, summary);
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chapter approval failed.' });
    }
  });

  // Reject / Request Revision on Chapter
  app.post('/api/studio/:id/chapters/:chapterId/reject', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { reason } = (req.body ?? {}) as { reason?: string };
      const updated = rejectChapterTransaction(project, req.params.chapterId, reason);
      saveProjectForUser(updated, uid);
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Chapter rejection failed.' });
    }
  });

  // STAGE 7: Complete Novel Review & Approval (Required BEFORE Process 02)
  app.post('/api/studio/:id/novel/complete-action', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { action, review_notes, reason, chapter_edits } = (req.body ?? {}) as {
        action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT';
        review_notes?: string;
        reason?: string;
        chapter_edits?: Array<{ chapter_id: string; part_id: string; novel_text: string; title?: string }>;
      };

      if (action === 'EDIT_NOTES') {
        project.complete_novel_review.review_notes = review_notes ?? '';
        project.project.updated_at = nowIso();
        saveProjectForUser(project, uid);
        return res.json(project);
      }
      if (action === 'EDIT') {
        const updated = applyCompleteNovelEditsTransaction(project, {
          chapterEdits: chapter_edits ?? [],
          reviewNotes: review_notes,
        });
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }
      if (action === 'APPROVE') {
        const updated = approveCompleteNovelTransaction(project, review_notes ?? '');
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }
      if (action === 'REJECT') {
        const updated = rejectCompleteNovelTransaction(project, reason);
        saveProjectForUser(updated, uid);
        return res.json(updated);
      }
      return res.status(400).json({ error: 'Unsupported complete-novel action.' });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Complete novel action failed.' });
    }
  });

  // Update Cinematic Intelligence Data (Environments, Character States, Props, Actions, Findings)
  app.put('/api/studio/:id/cinematic-intelligence', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const { cinematic_intelligence, reason } = (req.body ?? {}) as {
        cinematic_intelligence?: CinematicIntelligenceData;
        reason?: string;
      };
      if (!cinematic_intelligence) {
        return res.status(400).json({ error: 'cinematic_intelligence payload is required.' });
      }
      const updated = updateCinematicIntelligenceTransaction(
        project,
        cinematic_intelligence,
        reason
      );
      saveProjectForUser(updated, uid);
      return res.json(updated);
    } catch (err) {
      return res.status(400).json({
        error:
          err instanceof Error ? err.message : 'Failed to update Cinematic Intelligence data.',
      });
    }
  });

  // MODULE 08: Export Approved Novel & Story Bibles
  app.get('/api/studio/:id/export', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const project = requireOwnedProject(req.params.id, uid, res);
      if (!project) return;
      const formatParam = String(req.query.format || 'json').toLowerCase();
      const format =
        formatParam === 'txt' || formatParam === 'markdown' ? formatParam : 'json';

      const result = buildNovelExport(project, format);
      project.export_history.push({
        export_id: allocateId(project, 'EXP'),
        exported_at: nowIso(),
        format,
        approved_chapters_count: result.approvedChaptersCount,
        approved_parts_count: result.approvedPartsCount,
      });
      saveProjectForUser(project, uid);

      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed.' });
    }
  });

  // STAGE 8: Convert an explicitly APPROVED chapter into Screenplay Scenes (requires Complete Novel Approval)
  app.post('/api/studio/:id/chapters/:chapterId/screenplay', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const gate = canConvertChapterToScreenplay(project, req.params.chapterId);
    if (!gate.allowed) {
      return res.status(400).json({ error: gate.reason });
    }

    try {
      const styleView = getProcess02ProjectView(project);
      const rawScenes = await convertChapterToScenes(styleView, req.params.chapterId, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      const approvedBpVer = !project.story_blueprint?.migration_review_required
        ? resolveApprovedBlueprintVersion(project.story_blueprint)
        : null;
      const bpProvenance = approvedBpVer
        ? {
            blueprint_version_number: approvedBpVer.version_number,
            blueprint_version_id: approvedBpVer.version_id,
            blueprint_content_hash: approvedBpVer.content_hash,
            recorded_at: project.story_blueprint?.approved_at || nowIso(),
          }
        : null;
      const newScenes = rawScenes.map((s) => stampSceneCanonProvenance(s, bpProvenance));
      const remaining = project.scenes.filter(
        (s) => !(s.source_chapter_id === req.params.chapterId && s.approval_status !== 'approved')
      );
      project.scenes = [...remaining, ...newScenes].map((s, idx) => ({
        ...s,
        scene_number: idx + 1,
      }));
      const chSceneIds = project.scenes
        .filter((s) => s.source_chapter_id === req.params.chapterId)
        .map((s) => s.scene_id);
      const chSceneSet = new Set(chSceneIds);
      const chShotIds = project.shots
        .filter((sh) => chSceneSet.has(sh.scene_id))
        .map((sh) => sh.shot_id);
      const tracked = upsertChapterCinematicJobRecord(project, {
        chapterId: req.params.chapterId,
        sceneIds: chSceneIds,
        shotIds: chShotIds,
        status: 'completed',
      });
      project.chapter_cinematic_jobs = tracked.chapter_cinematic_jobs;
      project.workflow.current_stage = 'ready_for_screenplay';
      project.workflow.screenplay_approval_status = 'pending_user_approval';
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Screenplay conversion failed.');
      }
    }
  });

  // Screenplay level Approve / Reject
  app.post('/api/studio/:id/chapters/:chapterId/screenplay/action', requireLocalMode, (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { action, reason } = (req.body ?? {}) as {
      action: 'APPROVE' | 'REJECT';
      reason?: string;
    };
    const ts = nowIso();
    if (action === 'APPROVE') {
      project.scenes = project.scenes.map((sc) =>
        sc.source_chapter_id === req.params.chapterId
          ? { ...sc, approval_status: 'approved', updated_at: ts }
          : sc
      );
      project.workflow.screenplay_approval_status = 'approved';
      project.workflow.screenplay_rejection_reason = null;
    } else if (action === 'REJECT') {
      project.scenes = project.scenes.map((sc) =>
        sc.source_chapter_id === req.params.chapterId
          ? { ...sc, approval_status: 'needs_revision', updated_at: ts }
          : sc
      );
      project.workflow.screenplay_approval_status = 'needs_revision';
      project.workflow.screenplay_rejection_reason = reason || 'Screenplay revision requested';
    }
    project.project.updated_at = ts;
    saveProjectForUser(project, uid);
    res.json(project);
  });

  // Scene level Approve / Reject / Regenerate
  app.post('/api/studio/:id/scenes/:sceneId/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    const sceneIdx = project.scenes.findIndex((s) => s.scene_id === req.params.sceneId);
    if (sceneIdx < 0) return res.status(404).json({ error: 'Scene not found.' });

    const { action } = (req.body ?? {}) as { action: 'APPROVE' | 'REJECT' | 'REGENERATE' };
    const ts = nowIso();
    const target = project.scenes[sceneIdx];

    try {
      if (action === 'APPROVE') {
        project.scenes[sceneIdx] = { ...target, approval_status: 'approved', updated_at: ts };
      } else if (action === 'REJECT') {
        project.scenes[sceneIdx] = { ...target, approval_status: 'needs_revision', updated_at: ts };
      } else if (action === 'REGENERATE') {
        if (!context) {
          return sendMissingApiKeyError(res);
        }
        const styleView = getProcess02ProjectView(project);
        const regenerated = await convertChapterToScenes(styleView, target.source_chapter_id, context);
        if (reqSignal.aborted || res.writableEnded) {
          return;
        }
        const match = regenerated[0];
        if (match) {
          const approvedBpVer = !project.story_blueprint?.migration_review_required
            ? resolveApprovedBlueprintVersion(project.story_blueprint)
            : null;
          const bpProvenance = approvedBpVer
            ? {
                blueprint_version_number: approvedBpVer.version_number,
                blueprint_version_id: approvedBpVer.version_id,
                blueprint_content_hash: approvedBpVer.content_hash,
                recorded_at: project.story_blueprint?.approved_at || nowIso(),
              }
            : null;
          project.scenes[sceneIdx] = stampSceneCanonProvenance(
            {
              ...match,
              scene_id: target.scene_id,
              scene_number: target.scene_number,
              approval_status: 'pending_user_approval',
              updated_at: ts,
            },
            bpProvenance
          );
        }
      }
      project.project.updated_at = ts;
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Scene action failed.');
      }
    }
  });

  // STAGE 10: Generate Cinematic Shots + Flow AI Prompts for a Scene
  app.post('/api/studio/:id/scenes/:sceneId/shots', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const scene = project.scenes.find((s) => s.scene_id === req.params.sceneId);
    if (!scene) return res.status(404).json({ error: 'Scene not found.' });

    try {
      const styleView = getProcess02ProjectView(project);
      const rawGeneratedShots = await generateShotsForScene(styleView, scene, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      const approvedBpVer = !project.story_blueprint?.migration_review_required
        ? resolveApprovedBlueprintVersion(project.story_blueprint)
        : null;
      const bpProvenance = approvedBpVer
        ? {
            blueprint_version_number: approvedBpVer.version_number,
            blueprint_version_id: approvedBpVer.version_id,
            blueprint_content_hash: approvedBpVer.content_hash,
            recorded_at: project.story_blueprint?.approved_at || nowIso(),
          }
        : null;
      const generatedShots = rawGeneratedShots.map((sh) =>
        stampShotCanonProvenance(sh, bpProvenance)
      );
      project.shots = analyzeAndApplyShotSequenceTransitions(
        styleView,
        [...project.shots, ...generatedShots],
        project.scenes
      );
      const chSceneIds = project.scenes
        .filter((s) => s.source_chapter_id === scene.source_chapter_id)
        .map((s) => s.scene_id);
      const chSceneSet = new Set(chSceneIds);
      const chShotIds = project.shots
        .filter((sh) => chSceneSet.has(sh.scene_id))
        .map((sh) => sh.shot_id);
      const tracked = upsertChapterCinematicJobRecord(project, {
        chapterId: scene.source_chapter_id,
        sceneIds: chSceneIds,
        shotIds: chShotIds,
        status: 'completed',
      });
      project.chapter_cinematic_jobs = tracked.chapter_cinematic_jobs;
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Shot generation failed.');
      }
    }
  });

  // Shot level Approve / Reject / Regenerate
  app.post('/api/studio/:id/shots/:shotId/action', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    const shotIdx = project.shots.findIndex((s) => s.shot_id === req.params.shotId);
    if (shotIdx < 0) return res.status(404).json({ error: 'Shot not found.' });

    const { action } = (req.body ?? {}) as { action: 'APPROVE' | 'REJECT' | 'REGENERATE' };
    const ts = nowIso();
    const target = project.shots[shotIdx];

    try {
      if (action === 'APPROVE') {
        project.shots[shotIdx] = { ...target, approval_status: 'approved', updated_at: ts };
      } else if (action === 'REJECT') {
        project.shots[shotIdx] = { ...target, approval_status: 'needs_revision', updated_at: ts };
      } else if (action === 'REGENERATE') {
        if (!context) {
          return sendMissingApiKeyError(res);
        }
        const scene = project.scenes.find((s) => s.scene_id === target.scene_id);
        if (scene) {
          const styleView = getProcess02ProjectView(project);
          const refined = await refineShotPrompts(
            styleView,
            target,
            'Regenerate the first_frame_prompt, last_frame_prompt, motion_prompt, and negative_prompt for this shot with fresh cinematic staging while preserving exact scene continuity.',
            context
          );
          if (reqSignal.aborted || res.writableEnded) {
            return;
          }
          project.shots[shotIdx] = {
            ...target,
            ...refined,
            approval_status: 'pending_user_approval',
            updated_at: ts,
          };
          project.shots = analyzeAndApplyShotSequenceTransitions(
            styleView,
            project.shots,
            project.scenes,
            { matchAdjacentFrames: true }
          );
        }
      }
      project.project.updated_at = ts;
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Shot action failed.');
      }
    }
  });

  // Refine Shot Prompts via BYOK Gateway (Required)
  app.post('/api/studio/:id/shots/:shotId/refine', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const shotIdx = project.shots.findIndex((s) => s.shot_id === req.params.shotId);
    if (shotIdx < 0) return res.status(404).json({ error: 'Shot not found.' });

    const { instruction } = (req.body ?? {}) as { instruction?: string };
    if (!instruction?.trim()) {
      return res.status(400).json({ error: 'Refinement instruction is required.' });
    }

    try {
      const styleView = getProcess02ProjectView(project);
      const refined = await refineShotPrompts(styleView, project.shots[shotIdx], instruction, context);
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      project.shots[shotIdx] = {
        ...project.shots[shotIdx],
        ...refined,
        updated_at: nowIso(),
      };
      project.shots = analyzeAndApplyShotSequenceTransitions(
        styleView,
        project.shots,
        project.scenes
      );
      project.project.updated_at = nowIso();
      saveProjectForUser(project, uid);
      res.json(project);
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Prompt refinement failed.');
      }
    }
  });

  const streamProcessExecution = async (
    res: express.Response,
    project: NovelProject,
    processKind: ProcessKind,
    pipelineOptions: {
      resumeFromCheckpoint: boolean;
      topicHint?: string;
      inputMode?: StoryCreationMode;
      selectedIdeaId?: string;
      storyInput?: Partial<StoryInputForm>;
      myOwnStoryConfig?: Partial<MyOwnStoryConfig>;
      visualStyleConfig?: Partial<VisualStyleConfig>;
      chatgptImport?: ChatGptImportRecord | null;
      chapterId?: string | null;
      simulateFault?: { corruptStage?: NotificationStageId; unrecoverable?: boolean };
      gatewayContext?: GatewayExecutionContext | null;
    },
    ownerUid: string
  ) => {
    const projectId = project.project.project_id;
    const controllerKey = getControllerKey(projectId, processKind);
    const processLabel = processKind === 'process_01' ? 'Process 01 (Novel Creation)' : 'Process 02 (Cinematic Production)';

    if (!pipelineOptions.gatewayContext) {
      return sendMissingApiKeyError(res);
    }

    if (activeProductionControllers.has(controllerKey)) {
      return res.status(409).json({
        error: `${processLabel} is already running for this project.`,
      });
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const aiAbortController = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        if (!aiAbortController.signal.aborted) {
          aiAbortController.abort(new Error('Client disconnected'));
        }
      }
    });

    let resolveFinished!: (proj: NovelProject) => void;
    const finishedPromise = new Promise<NovelProject>((resolve) => {
      resolveFinished = resolve;
    });

    const controller: ActiveProductionController = {
      projectId,
      processKind,
      requestedAction: 'none',
      listeners: new Set(),
      finishedPromise,
      aiAbortController,
      signal: {
        getRequestedAction: () => controller.requestedAction,
        subscribeInterrupt: (listener: () => void) => {
          controller.listeners.add(listener);
          return () => {
            controller.listeners.delete(listener);
          };
        },
      },
    };
    activeProductionControllers.set(controllerKey, controller);

    const mergeWorkflowActivities = (
      diskEvents: WorkflowNotificationEvent[] = [],
      incomingEvents: WorkflowNotificationEvent[] = [],
      scopedKind: ProcessKind
    ): WorkflowNotificationEvent[] => {
      const p1Ids = new Set<string>(PROCESS_01_STAGES.map((s) => s.stage_id));
      const p2Ids = new Set<string>(PROCESS_02_STAGES.map((s) => s.stage_id));
      const belongsToScope = (ev: WorkflowNotificationEvent) =>
        scopedKind === 'process_01' ? p1Ids.has(ev.stage_id) : p2Ids.has(ev.stage_id);
      const preservedFromOther = diskEvents.filter((ev) => !belongsToScope(ev));
      const updatedScoped = incomingEvents.filter((ev) => belongsToScope(ev));
      return [...preservedFromOther, ...updatedScoped].sort((a, b) => a.stage_number - b.stage_number);
    };

    const saveProcessScopedUpdate = (snapshot: NovelProject): NovelProject => {
      const access = getProjectAccessForUser(projectId, ownerUid);
      const latestOnDisk = access.status === 'ok' ? access.project : null;
      if (!latestOnDisk) {
        return saveProjectForUser(snapshot, ownerUid);
      }
      const latestArch = normalizeTwoStageProcessRecord(
        latestOnDisk.process_architecture,
        latestOnDisk
      );
      const snapArch = normalizeTwoStageProcessRecord(snapshot.process_architecture, snapshot);
      const mergedWorkflowActivity = mergeWorkflowActivities(
        latestOnDisk.workflow_activity,
        snapshot.workflow_activity,
        processKind
      );
      const merged: NovelProject =
        processKind === 'process_01'
          ? {
              ...snapshot,
              owner_uid: ownerUid,
              migrated_at: latestOnDisk.migrated_at ?? snapshot.migrated_at ?? null,
              scenes: latestOnDisk.scenes,
              shots: latestOnDisk.shots,
              workflow_activity: mergedWorkflowActivity,
              workflow: {
                ...snapshot.workflow,
                screenplay_approval_status: latestOnDisk.workflow.screenplay_approval_status,
                screenplay_rejection_reason: latestOnDisk.workflow.screenplay_rejection_reason,
              },
              process_architecture: {
                ...latestArch,
                process_01_status: snapArch.process_01_status,
                process_01_approved_at: snapArch.process_01_approved_at,
                process_01_run: snapArch.process_01_run,
                last_synced_at: snapArch.last_synced_at ?? latestArch.last_synced_at,
              },
            }
          : {
              ...latestOnDisk,
              owner_uid: ownerUid,
              migrated_at: latestOnDisk.migrated_at ?? snapshot.migrated_at ?? null,
              scenes: snapshot.scenes,
              shots: snapshot.shots,
              cinematic_intelligence:
                snapshot.cinematic_intelligence ?? latestOnDisk.cinematic_intelligence,
              used_ids: Array.from(new Set([...latestOnDisk.used_ids, ...snapshot.used_ids])),
              revision_history: snapshot.revision_history,
              workflow: {
                ...latestOnDisk.workflow,
                screenplay_approval_status: snapshot.workflow.screenplay_approval_status,
                screenplay_rejection_reason: snapshot.workflow.screenplay_rejection_reason,
                generation_status: snapshot.workflow.generation_status,
              },
              automation_run: snapshot.automation_run,
              workflow_activity: mergedWorkflowActivity,
              project: {
                ...latestOnDisk.project,
                updated_at: snapshot.project.updated_at,
              },
              process_architecture: {
                ...latestArch,
                process_02_run: snapArch.process_02_run,
                last_synced_at: snapArch.last_synced_at ?? latestArch.last_synced_at,
              },
            };
      return saveProjectForUser(merged, ownerUid);
    };

    try {
      const refLib = readAnimationReferenceLibraryForUser(ownerUid);
      const hasExplicitIncomingStyle = Boolean(pipelineOptions.visualStyleConfig);
      const effectiveIncomingStyle = hasExplicitIncomingStyle
        ? syncVisualStyleWithReferenceLibrary(
            {
              ...(project.visualStyleConfig ?? normalizeVisualStyleConfig(undefined)),
              ...pipelineOptions.visualStyleConfig,
            },
            refLib
          )
        : syncVisualStyleWithReferenceLibrary(project.visualStyleConfig, refLib);

      if (processKind === 'process_01' || hasExplicitIncomingStyle) {
        project.visualStyleConfig = effectiveIncomingStyle;
      }

      const commonOptions = {
        resumeFromCheckpoint: pipelineOptions.resumeFromCheckpoint,
        topicHint: pipelineOptions.topicHint,
        inputMode: pipelineOptions.inputMode,
        selectedIdeaId: pipelineOptions.selectedIdeaId,
        storyInput: pipelineOptions.storyInput,
        myOwnStoryConfig: pipelineOptions.myOwnStoryConfig,
        visualStyleConfig:
          processKind === 'process_01' || hasExplicitIncomingStyle
            ? effectiveIncomingStyle
            : undefined,
        chatgptImport: pipelineOptions.chatgptImport,
        chapterId: pipelineOptions.chapterId,
        stepDelayMs: 80,
        aiGenerators: createGatewayPipelineGenerators(
          pipelineOptions.gatewayContext,
          aiAbortController.signal,
          (snapshot) => {
            if (!clientClosed && !res.writableEnded) {
              res.write(`${JSON.stringify({ type: 'workflow_status', snapshot })}\n`);
            }
          },
          {
            onApiAttempt: (attempt) => {
              if (!clientClosed && !res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'api_attempt', attempt })}\n`);
              }
            },
            onAiChunk: (chunk) => {
              if (!clientClosed && !res.writableEnded) {
                res.write(`${JSON.stringify({ type: 'ai_chunk', chunk })}\n`);
              }
            },
          }
        ),
        allowMockFallback: false,
        controlSignal: controller.signal,
        faultInjector: pipelineOptions.simulateFault?.corruptStage
          ? {
              corruptStage: pipelineOptions.simulateFault.corruptStage,
              unrecoverable: Boolean(pipelineOptions.simulateFault.unrecoverable),
            }
          : undefined,
        onProgress: async (event: { stage_number: number; status: NotificationStageId | string }, snapshot: NovelProject) => {
          let emittedProj = snapshot;
          if (
            event.stage_number === 1 ||
            event.stage_number === 7 ||
            event.status === 'completed' ||
            event.status === 'paused' ||
            event.status === 'cancelled' ||
            event.status === 'failed' ||
            event.status === 'blocked'
          ) {
            emittedProj = saveProcessScopedUpdate(snapshot);
          }
          if (!clientClosed && !res.writableEnded) {
            res.write(`${JSON.stringify({ type: 'progress', processKind, event, project: emittedProj })}\n`);
          }
        },
      };

      const result =
        processKind === 'process_01'
          ? await runNovelCreationPipeline(project, commonOptions)
          : await runCinematicProductionPipeline(project, commonOptions);

      const savedMerged = saveProcessScopedUpdate(result.project);
      result.project = savedMerged;
      resolveFinished(savedMerged);

      const processRun = getProcessExecutionState(result.project, processKind);
      if (!clientClosed && !res.writableEnded) {
        if (result.paused) {
          res.write(
            `${JSON.stringify({
              type: 'paused',
              processKind,
              project: result.project,
              checkpoint: result.checkpoint ?? processRun.checkpoint,
            })}\n`
          );
        } else if (result.cancelled) {
          res.write(
            `${JSON.stringify({
              type: 'cancelled',
              processKind,
              project: result.project,
              checkpoint: result.checkpoint ?? processRun.checkpoint,
            })}\n`
          );
        } else {
          res.write(
            `${JSON.stringify({
              type: 'done',
              processKind,
              completed: result.completed,
              awaitingUserApproval: result.awaitingUserApproval ?? false,
              blockedReason: result.blockedReason ?? null,
              project: result.project,
            })}\n`
          );
        }
        res.end();
      }
    } catch (err) {
      const access = getProjectAccessForUser(projectId, ownerUid);
      const latest = access.status === 'ok' ? access.project : project;
      resolveFinished(latest);
      const message = err instanceof Error ? err.message : `${processLabel} failed.`;
      const errObj = err && typeof err === 'object' ? (err as Record<string, unknown>) : {};
      const code = typeof errObj.code === 'string' ? errObj.code : undefined;
      const httpStatus =
        typeof errObj.httpStatus === 'number'
          ? errObj.httpStatus
          : typeof errObj.statusCode === 'number'
          ? errObj.statusCode
          : undefined;
      const retryAfterMs =
        typeof errObj.retryAfterMs === 'number' ? errObj.retryAfterMs : undefined;
      const retryResetKnown =
        typeof errObj.retryResetKnown === 'boolean' ? errObj.retryResetKnown : undefined;
      const errorDetails = errObj.errorDetails ?? undefined;
      const timedOutPhase =
        typeof errObj.timedOutPhase === 'string' ? errObj.timedOutPhase : undefined;
      if (!clientClosed && !res.writableEnded) {
        res.write(
          `${JSON.stringify({
            type: 'error',
            processKind,
            error: message,
            ...(code ? { code } : {}),
            ...(typeof httpStatus === 'number' ? { httpStatus } : {}),
            ...(typeof retryAfterMs === 'number' ? { retryAfterMs } : {}),
            ...(typeof retryResetKnown === 'boolean' ? { retryResetKnown } : {}),
            ...(errorDetails ? { errorDetails } : {}),
            ...(timedOutPhase ? { timedOutPhase } : {}),
          })}\n`
        );
        res.end();
      }
    } finally {
      activeProductionControllers.delete(controllerKey);
    }
  };

  const handlePauseForProcess = async (
    projectId: string,
    uid: string,
    processKind: ProcessKind,
    res: express.Response
  ) => {
    const project = requireOwnedProject(projectId, uid, res);
    if (!project) return;

    const controllerKey = getControllerKey(projectId, processKind);
    const active = activeProductionControllers.get(controllerKey);
    const label = processKind === 'process_01' ? 'Process 01' : 'Process 02';

    if (active) {
      if (active.requestedAction !== 'cancel') {
        active.requestedAction = 'pause';
        for (const listener of active.listeners) {
          listener();
        }
      }
      const saved = await active.finishedPromise;
      return res.json(saved);
    }

    const run = getProcessExecutionState(project, processKind);
    if (run.status === 'PAUSED') {
      return res.json(project);
    }
    if (run.status === 'CANCELLED') {
      return res.status(400).json({ error: `Cancelled ${label} run cannot be paused.` });
    }
    if (run.status === 'COMPLETED') {
      return res.status(400).json({ error: `Completed ${label} run cannot be paused.` });
    }
    if (run.status === 'RUNNING') {
      const pausedProj = pauseProcessRunInProject(project, processKind);
      saveProjectForUser(pausedProj, uid);
      return res.json(pausedProj);
    }
    return res.status(400).json({ error: `No active ${label} run to pause (status: ${run.status}).` });
  };

  const handleResumeForProcess = async (
    projectId: string,
    uid: string,
    processKind: ProcessKind,
    res: express.Response,
    gatewayContext?: GatewayExecutionContext | null
  ) => {
    const project = requireOwnedProject(projectId, uid, res);
    if (!project) return;

    const label = processKind === 'process_01' ? 'Process 01' : 'Process 02';
    const controllerKey = getControllerKey(projectId, processKind);
    if (activeProductionControllers.has(controllerKey)) {
      return res.status(409).json({ error: `${label} is already running for this project.` });
    }

    const run = getProcessExecutionState(project, processKind);
    if (run.status === 'COMPLETED') {
      return res.status(400).json({ error: `${label} is already completed.` });
    }
    if (run.status === 'AWAITING_USER_APPROVAL') {
      return res.status(400).json({ error: `${label} is waiting for explicit user approval in Full Novel Review.` });
    }
    if (!run.checkpoint) {
      return res.status(400).json({ error: `No saved ${label} checkpoint available to resume.` });
    }

    let resumeChapterId: string | null = null;
    if (processKind === 'process_02') {
      const validation = validateApprovedNovelSnapshotForProcess02(project);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.reason });
      }
      resumeChapterId =
        run.selected_chapter_id ?? run.checkpoint?.selected_chapter_id ?? null;
      const chapterValidation = validateSelectedChapterForProcess02(project, resumeChapterId);
      if (!chapterValidation.valid) {
        return res.status(400).json({ error: chapterValidation.reason });
      }
      resumeChapterId = chapterValidation.chapter?.chapter_id ?? resumeChapterId;
    }

    await streamProcessExecution(
      res,
      project,
      processKind,
      {
        resumeFromCheckpoint: true,
        chapterId: processKind === 'process_02' ? resumeChapterId : undefined,
        gatewayContext,
      },
      uid
    );
  };

  const handleCancelForProcess = async (
    projectId: string,
    uid: string,
    processKind: ProcessKind,
    res: express.Response
  ) => {
    const project = requireOwnedProject(projectId, uid, res);
    if (!project) return;

    const controllerKey = getControllerKey(projectId, processKind);
    const active = activeProductionControllers.get(controllerKey);
    const label = processKind === 'process_01' ? 'Process 01' : 'Process 02';

    if (active) {
      active.requestedAction = 'cancel';
      if (!active.aiAbortController.signal.aborted) {
        active.aiAbortController.abort(new Error('Process cancelled by user'));
      }
      for (const listener of active.listeners) {
        listener();
      }
      const saved = await active.finishedPromise;
      return res.json(saved);
    }

    const run = getProcessExecutionState(project, processKind);
    if (run.status === 'CANCELLED') {
      return res.json(project);
    }
    if (run.status === 'COMPLETED') {
      return res.status(400).json({ error: `Completed ${label} run cannot be cancelled.` });
    }
    if (
      run.status === 'PAUSED' ||
      run.status === 'RUNNING' ||
      run.status === 'AWAITING_USER_APPROVAL'
    ) {
      const cancelledProj = cancelProcessRunInProject(project, processKind);
      saveProjectForUser(cancelledProj, uid);
      return res.json(cancelledProj);
    }
    return res.status(400).json({ error: `No active or paused ${label} run to cancel.` });
  };

  app.post('/api/studio/workflow/pass', requireLocalMode, (req, res) => {
    const passed = passActiveServerWorkflowAttempt(req.authUser!.uid);
    res.json({ passed });
  });

  // ============================================================================
  // PROCESS 01 — INDEPENDENT NOVEL CREATION EXECUTION ROUTES
  // ============================================================================

  app.post('/api/studio/:id/process-01/start', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const {
      topic_hint,
      input_mode,
      selected_idea_id,
      story_input,
      my_own_story_config,
      visual_style_config,
      chatgpt_import,
      simulate_fault,
    } = (req.body ?? {}) as {
      topic_hint?: string;
      input_mode?: StoryCreationMode;
      selected_idea_id?: string;
      story_input?: Partial<StoryInputForm>;
      my_own_story_config?: Partial<MyOwnStoryConfig>;
      visual_style_config?: Partial<VisualStyleConfig>;
      chatgpt_import?: ChatGptImportRecord | null;
      simulate_fault?: { corruptStage?: NotificationStageId; unrecoverable?: boolean };
    };

    await streamProcessExecution(
      res,
      project,
      'process_01',
      {
        resumeFromCheckpoint: false,
        topicHint: topic_hint,
        inputMode: input_mode,
        selectedIdeaId: selected_idea_id,
        storyInput: story_input,
        myOwnStoryConfig: my_own_story_config,
        visualStyleConfig: visual_style_config,
        chatgptImport: chatgpt_import,
        simulateFault: simulate_fault,
        gatewayContext: context,
      },
      uid
    );
  });

  app.post('/api/studio/:id/process-01/pause', requireLocalMode, async (req, res) => {
    await handlePauseForProcess(req.params.id, req.authUser!.uid, 'process_01', res);
  });

  app.post('/api/studio/:id/process-01/resume', requireLocalMode, async (req, res) => {
    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }
    await handleResumeForProcess(req.params.id, req.authUser!.uid, 'process_01', res, context);
  });

  app.post('/api/studio/:id/process-01/cancel', requireLocalMode, async (req, res) => {
    await handleCancelForProcess(req.params.id, req.authUser!.uid, 'process_01', res);
  });

  // ============================================================================
  // PROCESS 02 — INDEPENDENT CINEMATIC PRODUCTION EXECUTION ROUTES
  // ============================================================================

  app.post('/api/studio/:id/process-02/start', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const validation = validateApprovedNovelSnapshotForProcess02(project);
    if (!validation.valid) {
      return res.status(400).json({ error: validation.reason });
    }

    const { chapterId, chapter_id, visual_style_config, simulate_fault } = (req.body ?? {}) as {
      chapterId?: string | null;
      chapter_id?: string | null;
      visual_style_config?: Partial<VisualStyleConfig>;
      simulate_fault?: { corruptStage?: NotificationStageId; unrecoverable?: boolean };
    };
    const requestedChapterId = chapterId ?? chapter_id ?? null;
    const chapterValidation = validateSelectedChapterForProcess02(project, requestedChapterId);
    if (!chapterValidation.valid) {
      return res.status(400).json({ error: chapterValidation.reason });
    }

    await streamProcessExecution(
      res,
      project,
      'process_02',
      {
        resumeFromCheckpoint: false,
        chapterId: chapterValidation.chapter.chapter_id,
        visualStyleConfig: visual_style_config,
        simulateFault: simulate_fault,
        gatewayContext: context,
      },
      uid
    );
  });

  app.post('/api/studio/:id/process-02/pause', requireLocalMode, async (req, res) => {
    await handlePauseForProcess(req.params.id, req.authUser!.uid, 'process_02', res);
  });

  app.post('/api/studio/:id/process-02/resume', requireLocalMode, async (req, res) => {
    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }
    await handleResumeForProcess(req.params.id, req.authUser!.uid, 'process_02', res, context);
  });

  app.post('/api/studio/:id/process-02/cancel', requireLocalMode, async (req, res) => {
    await handleCancelForProcess(req.params.id, req.authUser!.uid, 'process_02', res);
  });

  // ============================================================================
  // LEGACY AUTOMATION ROUTES (Routed strictly to Process 01 or active process)
  // ============================================================================

  app.post('/api/studio/:id/run-automated', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }

    const {
      topic_hint,
      input_mode,
      selected_idea_id,
      story_input,
      my_own_story_config,
      visual_style_config,
      chatgpt_import,
      simulate_fault,
    } = (req.body ?? {}) as {
      topic_hint?: string;
      input_mode?: StoryCreationMode;
      selected_idea_id?: string;
      story_input?: Partial<StoryInputForm>;
      my_own_story_config?: Partial<MyOwnStoryConfig>;
      visual_style_config?: Partial<VisualStyleConfig>;
      chatgpt_import?: ChatGptImportRecord | null;
      simulate_fault?: { corruptStage?: NotificationStageId; unrecoverable?: boolean };
    };

    await streamProcessExecution(
      res,
      project,
      'process_01',
      {
        resumeFromCheckpoint: false,
        topicHint: topic_hint,
        inputMode: input_mode,
        selectedIdeaId: selected_idea_id,
        storyInput: story_input,
        myOwnStoryConfig: my_own_story_config,
        visualStyleConfig: visual_style_config,
        chatgptImport: chatgpt_import,
        simulateFault: simulate_fault,
        gatewayContext: context,
      },
      uid
    );
  });

  app.post('/api/studio/:id/pause', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    const projectId = req.params.id;
    const targetKind: ProcessKind = activeProductionControllers.has(
      getControllerKey(projectId, 'process_02')
    )
      ? 'process_02'
      : 'process_01';
    const resolvedKind: ProcessKind =
      activeProductionControllers.has(getControllerKey(projectId, 'process_02')) ||
      getProcessExecutionState(project, 'process_02').status === 'RUNNING'
        ? 'process_02'
        : targetKind;
    await handlePauseForProcess(projectId, uid, resolvedKind, res);
  });

  app.post('/api/studio/:id/resume', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    const { context, validationError } = extractGatewayContextFromRequest(req);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }
    if (!context) {
      return sendMissingApiKeyError(res);
    }
    const projectId = req.params.id;
    const resolvedKind: ProcessKind =
      getProcessExecutionState(project, 'process_02').status === 'PAUSED'
        ? 'process_02'
        : 'process_01';
    await handleResumeForProcess(projectId, uid, resolvedKind, res, context);
  });

  app.post('/api/studio/:id/cancel', requireLocalMode, async (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;
    const projectId = req.params.id;
    const resolvedKind: ProcessKind =
      activeProductionControllers.has(getControllerKey(projectId, 'process_02')) ||
      ['RUNNING', 'PAUSED'].includes(
        getProcessExecutionState(project, 'process_02').status
      )
        ? 'process_02'
        : 'process_01';
    await handleCancelForProcess(projectId, uid, resolvedKind, res);
  });

  // Acknowledge error/blocked notifications on persisted project
  app.post('/api/studio/:id/notifications/acknowledge', requireLocalMode, (req, res) => {
    const uid = req.authUser!.uid;
    const project = requireOwnedProject(req.params.id, uid, res);
    if (!project) return;

    const { stage_id } = (req.body ?? {}) as { stage_id?: NotificationStageId };
    project.workflow_activity = project.workflow_activity.map((item) =>
      !stage_id || item.stage_id === stage_id ? { ...item, acknowledged: true } : item
    );
    project.automation_run.stages = project.automation_run.stages.map((st) =>
      !stage_id || st.stage_id === stage_id ? { ...st, acknowledged: true } : st
    );
    if (project.process_architecture?.process_01_run) {
      project.process_architecture.process_01_run.stages =
        project.process_architecture.process_01_run.stages.map((st) =>
          !stage_id || st.stage_id === stage_id ? { ...st, acknowledged: true } : st
        );
    }
    if (project.process_architecture?.process_02_run) {
      project.process_architecture.process_02_run.stages =
        project.process_architecture.process_02_run.stages.map((st) =>
          !stage_id || st.stage_id === stage_id ? { ...st, acknowledged: true } : st
        );
    }
    project.project.updated_at = nowIso();
    saveProjectForUser(project, uid);
    localEngine.cacheManager.invalidateProject(req.params.id);
    res.json(project);
  });

  // ============================================================================
  // LOCAL-FIRST PROCESSING FOUNDATION ENDPOINTS (NO CLOUD AI INTEGRATION)
  // ============================================================================

  app.get('/api/local-foundation/status', requireLocalMode, async (req, res) => {
    try {
      const health = await localEngine.getHealthStatus();
      const storage = getLocalStorageStatsForUser(req.authUser!.uid);
      res.json({
        ...health,
        storage,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to inspect local foundation status.',
      });
    }
  });

  app.put('/api/local-foundation/controls', requireLocalMode, async (req, res) => {
    try {
      const current = localEngine.resourceMonitor.getControls();
      const validation = validateLocalResourceControls(req.body ?? {}, current);
      if (!validation.valid) {
        return res.status(400).json({
          error: validation.errors[0] || 'Invalid resource control configuration.',
          errors: validation.errors,
        });
      }
      localEngine.updateResourceControls(validation.normalized);
      const health = await localEngine.getHealthStatus();
      const storage = getLocalStorageStatsForUser(req.authUser!.uid);
      res.json({
        ...health,
        storage,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to apply resource controls.',
      });
    }
  });

  app.post('/api/local-foundation/cache/prune', requireLocalMode, async (req, res) => {
    try {
      const { evictedCount } = localEngine.pruneCache();
      const health = await localEngine.getHealthStatus();
      const storage = getLocalStorageStatsForUser(req.authUser!.uid);
      res.json({
        removed: evictedCount,
        status: {
          ...health,
          storage,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to prune transient cache.',
      });
    }
  });

  app.post('/api/local-foundation/cache/clear', requireLocalMode, async (req, res) => {
    try {
      const { clearedCount } = localEngine.clearCache();
      const health = await localEngine.getHealthStatus();
      const storage = getLocalStorageStatsForUser(req.authUser!.uid);
      res.json({
        removed: clearedCount,
        status: {
          ...health,
          storage,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to clear transient cache.',
      });
    }
  });

  app.post('/api/local-foundation/projects/:id/continuity-audit', requireLocalMode, async (req, res) => {
    const project = requireOwnedProject(req.params.id, req.authUser!.uid, res);
    if (!project) return;
    try {
      const useCache = req.body?.use_cache !== false;
      const report = await localEngine.runContinuityAudit(project, { useCache });
      res.json(report);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to run rule-based continuity audit.',
      });
    }
  });

  app.post('/api/local-foundation/projects/:id/assemble-prompts', requireLocalMode, async (req, res) => {
    const project = requireOwnedProject(req.params.id, req.authUser!.uid, res);
    if (!project) return;
    try {
      const useCache = req.body?.use_cache !== false;
      const chapterId =
        typeof req.body?.chapterId === 'string'
          ? req.body.chapterId
          : typeof req.body?.chapter_id === 'string'
          ? req.body.chapter_id
          : null;
      const assembled = await localEngine.assembleProjectPrompts(project, {
        useCache,
        chapterId,
      });
      res.json(assembled);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to assemble project prompts locally.',
      });
    }
  });

  app.get('/api/local-foundation/templates', requireLocalMode, (_req, res) => {
    res.json({ templates: localEngine.promptEngine.listTemplates() });
  });

  app.put('/api/local-foundation/templates/:kind', requireLocalMode, (req, res) => {
    try {
      const kind = req.params.kind as PromptTemplateKind;
      const templateBody = String(req.body?.template_body ?? '');
      const updated = localEngine.updatePromptTemplate(kind, templateBody);
      res.json(updated);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Invalid prompt template update.',
      });
    }
  });

  app.post('/api/local-foundation/templates/:kind/reset', requireLocalMode, (req, res) => {
    try {
      const kind = req.params.kind as PromptTemplateKind;
      const reset = localEngine.promptEngine.resetTemplate(kind);
      localEngine.cacheManager.invalidateNamespace('prompt_preview');
      res.json(reset);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to reset prompt template.',
      });
    }
  });

  app.get('/api/local-foundation/backups', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      res.json({
        backups: listBackupPointsForUser(uid),
        storage: getLocalStorageStatsForUser(uid),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to list backup points.',
      });
    }
  });

  app.post('/api/local-foundation/backups', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const label = typeof req.body?.label === 'string' ? req.body.label : 'manual_checkpoint';
      const created = createBackupPointForUser(uid, label);
      res.status(201).json({
        backup: created,
        backups: listBackupPointsForUser(uid),
        storage: getLocalStorageStatsForUser(uid),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to create backup point.',
      });
    }
  });

  app.post('/api/local-foundation/backups/:backupId/restore', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const result = restoreBackupPointForUser(uid, req.params.backupId);
      localEngine.cacheManager.clear();
      res.json({
        ...result,
        projects_state: listProjectsForUser(uid),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to restore backup point.';
      res.status(message.startsWith('FORBIDDEN:') ? 403 : 400).json({
        error: message,
      });
    }
  });

  // ============================================================================
  // AUTOMATIC ANIMATION TYPE REFERENCE CLASSIFICATION SYSTEM API
  // ============================================================================

  app.get('/api/animation-references', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const library = readAnimationReferenceLibraryForUser(uid);
      const attachedCount = listStudioAttachedReferenceFiles().length;
      res.json({
        library,
        gemini_configured: isGeminiConfigured(),
        studio_attached_count: attachedCount,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Failed to load animation reference library.',
      });
    }
  });

  app.get('/api/animation-references/files/:filename', (req, res) => {
    const absPath = getReferenceFileAbsolutePath(req.params.filename);
    if (!absPath) {
      return res.status(404).json({ error: 'Reference image file not found.' });
    }
    res.setHeader('Content-Type', getMimeTypeForFilename(req.params.filename));
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.sendFile(absPath);
  });

  app.post('/api/animation-references/classify', requireLocalMode, async (req, res) => {
    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    try {
      if (!context) {
        return sendMissingApiKeyError(res, undefined, { gemini_configured: false });
      }

      const body = (req.body ?? {}) as {
        images?: Array<{
          filename?: string;
          mimeType?: string;
          dataBase64?: string;
        }>;
      };
      const rawImages = Array.isArray(body.images) ? body.images : [];
      if (rawImages.length === 0) {
        return res.status(400).json({ error: 'Please upload at least one image to analyze.' });
      }
      if (rawImages.length > MAX_REFERENCE_BATCH_COUNT) {
        return res.status(400).json({
          error: `Batch exceeds maximum of ${MAX_REFERENCE_BATCH_COUNT} images per analysis run.`,
        });
      }

      const storedRecords: UploadedReferenceImageRecord[] = [];
      const usableInputs: Array<{ image_id: string; mimeType: string; base64Data: string }> = [];
      const unusableMap = new Map<string, string>();

      rawImages.forEach((item, idx) => {
        const cleanBase64 = (item.dataBase64 ?? '').replace(/^data:[^;]+;base64,/, '').trim();
        const buffer = cleanBase64 ? Buffer.from(cleanBase64, 'base64') : Buffer.alloc(0);
        const stored = storeOriginalReferenceImageBuffer({
          buffer,
          originalFilename: item.filename || `reference_${idx + 1}.jpg`,
          mimeType: item.mimeType || 'image/jpeg',
          sourceKind: 'user_upload',
          indexHint: idx + 1,
        });
        storedRecords.push(stored.record);
        if (stored.usable) {
          usableInputs.push({
            image_id: stored.record.image_id,
            mimeType: stored.record.mime_type,
            base64Data: cleanBase64,
          });
        } else {
          unusableMap.set(
            stored.record.image_id,
            stored.reason || 'Image file is empty or unsupported format.'
          );
        }
      });

      if (usableInputs.length === 0) {
        return res.status(400).json({
          error: 'No usable images found in upload. Allowed formats: JPG, PNG, WEBP, GIF.',
        });
      }

      const geminiResults = await analyzeAnimationReferenceImagesWithGemini(
        usableInputs,
        context
      );
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }

      // Attach any pre-upload invalid records as unusable so they surface clearly
      for (const [badId, reason] of unusableMap.entries()) {
        geminiResults.push({
          image_id: badId,
          usable: false,
          unusable_reason: reason,
          primary_prediction: 'Unmatched',
          confidence_score: 0,
          candidate_rankings: [],
          visual_characteristics: [],
          classification_explanation: reason,
          custom_style_label: null,
          is_ambiguous: true,
          ambiguity_notes: reason,
          style_profile: {
            artAndRenderingStyle: '',
            lineArtAndOutline: '',
            colorPalette: '',
            lightingAndShading: '',
            textureAndMaterial: '',
            characterDesign: '',
            dimensionalityAndDepth: '',
            animationCharacteristics: '',
          },
        });
      }

      const runId = `CLASSIFY_${Date.now().toString(36).toUpperCase()}`;
      const classifiedLibrary = enforceOneToOneClassification({
        images: storedRecords,
        analyses: geminiResults,
        runId,
        modelUsed: context.modelId || 'byok-gateway',
      });

      const saved = writeAnimationReferenceLibraryForUser(req.authUser!.uid, classifiedLibrary);
      res.json({
        library: saved,
        gemini_configured: true,
      });
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Animation reference classification failed.');
      }
    }
  });

  app.post('/api/animation-references/import-aistudio-batch', requireLocalMode, async (req, res) => {
    const reqSignal = attachResponseAbortSignal(res);
    const { context, validationError } = extractGatewayContextFromRequest(req, reqSignal);
    if (validationError) {
      return res.status(400).json({ error: validationError, code: 'INVALID_REQUEST' });
    }

    try {
      if (!context) {
        return sendMissingApiKeyError(res, undefined, { gemini_configured: false });
      }

      const filePaths = listStudioAttachedReferenceFiles();
      if (filePaths.length === 0) {
        return res.status(404).json({
          error: 'No attached studio reference batch files found on disk.',
        });
      }

      const storedRecords: UploadedReferenceImageRecord[] = [];
      const usableInputs: Array<{ image_id: string; mimeType: string; base64Data: string }> = [];

      filePaths.forEach((absPath, idx) => {
        const buf = fs.readFileSync(absPath);
        const filename = path.basename(absPath);
        const stored = storeOriginalReferenceImageBuffer({
          buffer: buf,
          originalFilename: filename,
          mimeType: getMimeTypeForFilename(filename),
          sourceKind: 'studio_attached_batch',
          indexHint: idx + 1,
        });
        storedRecords.push(stored.record);
        if (stored.usable) {
          const b64 = readStoredReferenceImageAsBase64(stored.record);
          if (b64) {
            usableInputs.push({
              image_id: stored.record.image_id,
              mimeType: b64.mimeType,
              base64Data: b64.base64Data,
            });
          }
        }
      });

      const geminiResults = await analyzeAnimationReferenceImagesWithGemini(
        usableInputs,
        context
      );
      if (reqSignal.aborted || res.writableEnded) {
        return;
      }
      const runId = `CLASSIFY_BATCH_${Date.now().toString(36).toUpperCase()}`;
      const classifiedLibrary = enforceOneToOneClassification({
        images: storedRecords,
        analyses: geminiResults,
        runId,
        modelUsed: context.modelId || 'byok-gateway',
      });

      const saved = writeAnimationReferenceLibraryForUser(req.authUser!.uid, classifiedLibrary);
      res.json({
        library: saved,
        gemini_configured: true,
      });
    } catch (err) {
      if (!res.writableEnded) {
        sendStudioAiError(res, err, 'Failed to classify attached studio reference images.');
      }
    }
  });

  app.put('/api/animation-references/slots/:animationTypeId', requireLocalMode, (req, res) => {
    try {
      const animationTypeId = decodeURIComponent(req.params.animationTypeId);
      const body = (req.body ?? {}) as {
        imageId?: string;
        customStyleLabel?: string | null;
        markApproved?: boolean;
        uploadImage?: {
          filename?: string;
          mimeType?: string;
          dataBase64?: string;
        };
      };

      const uid = req.authUser!.uid;
      let library = readAnimationReferenceLibraryForUser(uid);

      if (body.uploadImage?.dataBase64) {
        const cleanBase64 = body.uploadImage.dataBase64
          .replace(/^data:[^;]+;base64,/, '')
          .trim();
        const buffer = Buffer.from(cleanBase64, 'base64');
        const stored = storeOriginalReferenceImageBuffer({
          buffer,
          originalFilename: body.uploadImage.filename || `${animationTypeId}.jpg`,
          mimeType: body.uploadImage.mimeType || 'image/jpeg',
          sourceKind: 'user_upload',
        });
        if (!stored.usable) {
          return res.status(400).json({ error: stored.reason || 'Invalid image upload.' });
        }
        library = {
          ...library,
          unassigned_images: [
            ...library.unassigned_images,
            {
              image: stored.record,
              analysis: {
                image_id: stored.record.image_id,
                usable: true,
                unusable_reason: null,
                primary_prediction: animationTypeId,
                confidence_score: 100,
                candidate_rankings: [],
                visual_characteristics: ['Direct user-uploaded slot reference'],
                classification_explanation: `Uploaded directly by user for ${animationTypeId}.`,
                custom_style_label: body.customStyleLabel ?? null,
                style_profile: {
                  artAndRenderingStyle: `Visual reference matching ${animationTypeId}`,
                  lineArtAndOutline: 'Preserved per uploaded reference',
                  colorPalette: 'Preserved per uploaded reference',
                  lightingAndShading: 'Preserved per uploaded reference',
                  textureAndMaterial: 'Preserved per uploaded reference',
                  characterDesign: 'Preserved per uploaded reference',
                  dimensionalityAndDepth: 'Preserved per uploaded reference',
                  animationCharacteristics: 'Static reference frame uploaded directly by user',
                },
                is_ambiguous: false,
                ambiguity_notes: null,
              },
              status: 'Needs Review',
              reason: 'Direct slot upload ready for confirmation.',
            },
          ],
        };
        library = assignImageToAnimationSlot({
          library,
          targetAnimationTypeId: animationTypeId,
          imageId: stored.record.image_id,
          customStyleLabel: body.customStyleLabel,
          markApproved: body.markApproved ?? true,
        });
      } else if (body.imageId) {
        library = assignImageToAnimationSlot({
          library,
          targetAnimationTypeId: animationTypeId,
          imageId: body.imageId,
          customStyleLabel: body.customStyleLabel,
          markApproved: body.markApproved ?? false,
        });
      } else {
        return res.status(400).json({
          error: 'Either imageId or uploadImage is required to update a reference slot.',
        });
      }

      const saved = writeAnimationReferenceLibraryForUser(uid, library);
      res.json({ library: saved });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update reference slot.',
      });
    }
  });

  app.delete('/api/animation-references/slots/:animationTypeId', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const animationTypeId = decodeURIComponent(req.params.animationTypeId);
      const moveToUnassigned = req.query.moveToUnassigned !== 'false';
      const current = readAnimationReferenceLibraryForUser(uid);
      const next = clearAnimationSlotReference({
        library: current,
        animationTypeId,
        moveToUnassigned,
      });
      const saved = writeAnimationReferenceLibraryForUser(uid, next);
      res.json({ library: saved });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to clear reference slot.',
      });
    }
  });

  app.post('/api/animation-references/approve', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const { projectId } = (req.body ?? {}) as { projectId?: string };
      let proj: NovelProject | null = null;
      if (projectId) {
        proj = requireOwnedProject(projectId, uid, res);
        if (!proj) return;
      }

      const current = readAnimationReferenceLibraryForUser(uid);
      const approved = approveAnimationReferenceLibrary(current);
      const savedLib = writeAnimationReferenceLibraryForUser(uid, approved);

      let updatedProject: NovelProject | null = null;
      if (proj) {
        const syncedStyle = syncVisualStyleWithReferenceLibrary(
          proj.visualStyleConfig,
          savedLib
        );
        updatedProject = normalizeProject({
          ...proj,
          visualStyleConfig: syncedStyle,
          project: { ...proj.project, updated_at: nowIso() },
        });
        saveProjectForUser(updatedProject, uid);
      }

      res.json({
        library: savedLib,
        project: updatedProject,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to approve reference library.',
      });
    }
  });

  app.post('/api/animation-references/reset', requireLocalMode, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const empty = createEmptyAnimationReferenceLibrary();
      const saved = writeAnimationReferenceLibraryForUser(uid, empty);
      res.json({ library: saved });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to reset reference library.',
      });
    }
  });

  // Serve public assets directly in both dev and prod so /assets/* always resolves fast & reliably
  const publicAssetsDir = path.resolve(process.cwd(), 'public', 'assets');
  if (fs.existsSync(publicAssetsDir)) {
    app.use('/assets', express.static(publicAssetsDir, { maxAge: '1h', fallthrough: true }));
  }

  // Vite middleware in development or static dist in production
  const distPath = path.resolve(process.cwd(), 'dist');
  const publicPath = path.resolve(process.cwd(), 'public');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (isProd) {
    app.use(express.static(distPath, { fallthrough: true }));
    if (fs.existsSync(publicPath)) {
      app.use(express.static(publicPath, { fallthrough: true }));
    }
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    if (fs.existsSync(publicPath)) {
      app.use(express.static(publicPath, { fallthrough: true }));
    }
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Cinematic AI Studio server (DEMO / NO-API MODE) listening on http://localhost:${PORT}`);
  });
}

startServer();

