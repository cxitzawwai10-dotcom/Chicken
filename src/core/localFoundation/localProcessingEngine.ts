import { CacheManager } from './cacheManager';
import { CheckpointRecoveryEngine } from './checkpointEngine';
import { CLOUD_AI_PHASE_STATUS, InactiveCloudAIGateway, type CloudAIGateway } from './cloudInterfaces';
import { RuleBasedContinuityChecker } from './continuityChecker';
import { InMemoryProjectRepository, ProjectDataManager } from './projectDataManager';
import { PromptAssemblyEngine } from './promptAssemblyEngine';
import { ResourceMonitor } from './resourceMonitor';
import { TaskScheduler } from './taskScheduler';
import type {
  AssembledProjectPromptsPackage,
  AutomatedPipelineOptions,
  AutomatedPipelineResult,
  CacheStats,
  ContinuityAuditReport,
  LocalEngineStatusReport,
  LocalProjectRepository,
  LocalResourceControls,
  LocalResourceControlsValidation,
  NovelProject,
  ProcessKind,
  PromptTemplate,
  PromptTemplateKind,
  RollbackPoint,
  TelemetrySampler,
} from './types';
import { WorkflowEngine } from './workflowEngine';

export interface LocalProcessingEngineConfig {
  repository?: LocalProjectRepository;
  telemetrySampler?: TelemetrySampler;
  resourceMonitor?: ResourceMonitor;
  cacheManager?: CacheManager;
  taskScheduler?: TaskScheduler;
  dataManager?: ProjectDataManager;
  promptEngine?: PromptAssemblyEngine;
  continuityChecker?: RuleBasedContinuityChecker;
  checkpointEngine?: CheckpointRecoveryEngine;
  workflowEngine?: WorkflowEngine;
  cloudGateway?: CloudAIGateway;
}

export type LocalEngineStatusListener = (status: LocalEngineStatusReport) => void;

/**
 * Central Local Processing Layer facade coordinating all 9 local modules.
 * Strictly isolated from Presentation/UI components and keeps Cloud AI integrations inactive.
 */
export class LocalProcessingEngine {
  readonly resourceMonitor: ResourceMonitor;
  readonly cacheManager: CacheManager;
  readonly taskScheduler: TaskScheduler;
  readonly dataManager: ProjectDataManager;
  readonly promptEngine: PromptAssemblyEngine;
  readonly continuityChecker: RuleBasedContinuityChecker;
  readonly checkpointEngine: CheckpointRecoveryEngine;
  readonly workflowEngine: WorkflowEngine;
  readonly cloudGateway: CloudAIGateway;

  private readonly statusListeners = new Set<LocalEngineStatusListener>();

  constructor(config: LocalProcessingEngineConfig = {}) {
    this.resourceMonitor =
      config.resourceMonitor ?? new ResourceMonitor({}, config.telemetrySampler);
    this.cacheManager =
      config.cacheManager ?? new CacheManager({ resourceMonitor: this.resourceMonitor });
    this.taskScheduler =
      config.taskScheduler ?? new TaskScheduler({ resourceMonitor: this.resourceMonitor });
    this.dataManager =
      config.dataManager ??
      new ProjectDataManager(config.repository ?? new InMemoryProjectRepository());
    this.promptEngine = config.promptEngine ?? new PromptAssemblyEngine();
    this.continuityChecker = config.continuityChecker ?? new RuleBasedContinuityChecker();
    this.checkpointEngine = config.checkpointEngine ?? new CheckpointRecoveryEngine();
    this.workflowEngine =
      config.workflowEngine ??
      new WorkflowEngine({
        taskScheduler: this.taskScheduler,
        checkpointEngine: this.checkpointEngine,
        dataManager: this.dataManager,
      });
    this.cloudGateway = config.cloudGateway ?? new InactiveCloudAIGateway();
  }

  onStatusChange(listener: LocalEngineStatusListener): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  private async emitStatus(): Promise<void> {
    if (this.statusListeners.size === 0) return;
    const report = await this.getHealthStatus();
    for (const listener of this.statusListeners) {
      listener(report);
    }
  }

  async runProcess01(
    project: NovelProject,
    options: AutomatedPipelineOptions = {}
  ): Promise<AutomatedPipelineResult> {
    await this.resourceMonitor.sampleHealth();
    this.cacheManager.invalidateProject(project.project.project_id);
    const result = await this.workflowEngine.executeProcess01(project, options);
    await this.emitStatus();
    return result;
  }

  async approveNovelAndSealSnapshot(
    project: NovelProject,
    reviewNotes = ''
  ): Promise<NovelProject> {
    this.cacheManager.invalidateProject(project.project.project_id);
    const approved = await this.workflowEngine.approveProcess01Novel(project, reviewNotes);
    await this.emitStatus();
    return approved;
  }

  async runProcess02(
    project: NovelProject,
    options: AutomatedPipelineOptions = {}
  ): Promise<AutomatedPipelineResult> {
    await this.resourceMonitor.sampleHealth();
    this.cacheManager.invalidateProject(project.project.project_id);
    const result = await this.workflowEngine.executeProcess02(project, options);
    await this.emitStatus();
    return result;
  }

  async pauseProcess(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const paused = await this.workflowEngine.pauseProcess(project, processKind, reasonTask);
    await this.emitStatus();
    return paused;
  }

  async resumeProcess(
    project: NovelProject,
    processKind: ProcessKind,
    options: AutomatedPipelineOptions = {}
  ): Promise<AutomatedPipelineResult> {
    const resumeOptions: AutomatedPipelineOptions = {
      ...options,
      resumeFromCheckpoint: true,
    };
    return processKind === 'process_01'
      ? this.runProcess01(project, resumeOptions)
      : this.runProcess02(project, resumeOptions);
  }

  async cancelProcess(
    project: NovelProject,
    processKind: ProcessKind,
    reasonTask?: string
  ): Promise<NovelProject> {
    const cancelled = await this.workflowEngine.cancelProcess(project, processKind, reasonTask);
    this.cacheManager.invalidateProject(project.project.project_id);
    await this.emitStatus();
    return cancelled;
  }

  async runContinuityAudit(
    project: NovelProject,
    options: { useCache?: boolean } = {}
  ): Promise<ContinuityAuditReport> {
    const useCache = options.useCache ?? true;
    const cacheKey = `audit:${project.project.project_id}:${project.project.updated_at}:${project.shots.length}:${project.scenes.length}`;
    if (useCache) {
      const cached = this.cacheManager.get<ContinuityAuditReport>(cacheKey);
      if (cached) return cached;
    }

    const scheduled = this.taskScheduler.enqueue<ContinuityAuditReport>({
      name: `Continuity Audit (${project.project.project_id})`,
      projectId: project.project.project_id,
      priority: 'normal',
      mode: 'parallel',
      execute: async (ctx) => {
        ctx.reportProgress(25, 'Running rule-based continuity checks');
        await ctx.yieldToMainThread();
        const report = this.continuityChecker.auditProject(project);
        ctx.reportProgress(100, 'Continuity audit complete');
        return report;
      },
    });

    const report = await scheduled.promise;
    if (useCache) {
      this.cacheManager.set(cacheKey, report, {
        namespace: 'continuity_audit',
        projectId: project.project.project_id,
      });
    }
    return report;
  }

  async assembleProjectPrompts(
    project: NovelProject,
    options: { useCache?: boolean; chapterId?: string | null } = {}
  ): Promise<AssembledProjectPromptsPackage> {
    const useCache = options.useCache ?? true;
    const targetChapterId =
      options.chapterId?.trim() ||
      project.process_architecture?.process_02_run?.selected_chapter_id?.trim() ||
      'all';
    const templateSig = this.promptEngine
      .listTemplates()
      .map((t) => `${t.kind}:${t.version}`)
      .join('|');
    const cacheKey = `prompts:${project.project.project_id}:${targetChapterId}:${project.project.updated_at}:${templateSig}`;
    if (useCache) {
      const cached = this.cacheManager.get<AssembledProjectPromptsPackage>(cacheKey);
      if (cached) return cached;
    }

    const scheduled = this.taskScheduler.enqueue<AssembledProjectPromptsPackage>({
      name: `Prompt Assembly (${project.project.project_id})`,
      projectId: project.project.project_id,
      priority: 'normal',
      mode: 'parallel',
      execute: async (ctx) => {
        ctx.reportProgress(30, 'Compiling local 3-box shot prompts');
        await ctx.yieldToMainThread();
        const assembled = this.promptEngine.assembleProjectPrompts(project, options.chapterId);
        ctx.reportProgress(100, 'Prompt assembly complete');
        return assembled;
      },
    });

    const pkg = await scheduled.promise;
    if (useCache) {
      this.cacheManager.set(cacheKey, pkg, {
        namespace: 'prompt_preview',
        projectId: project.project.project_id,
      });
    }
    return pkg;
  }

  updatePromptTemplate(kind: PromptTemplateKind, templateBody: string): PromptTemplate {
    const updated = this.promptEngine.updateTemplate(kind, templateBody);
    this.cacheManager.invalidateNamespace('prompt_preview');
    return updated;
  }

  createRollbackPoint(project: NovelProject, label = 'manual'): RollbackPoint {
    return this.dataManager.createRollbackPoint(project, label);
  }

  async restoreRollbackPoint(projectId: string, rollbackId: string): Promise<NovelProject> {
    this.cacheManager.invalidateProject(projectId);
    const restored = await this.dataManager.restoreRollbackPoint(projectId, rollbackId);
    await this.emitStatus();
    return restored;
  }

  updateResourceControls(patch: Partial<LocalResourceControls>): LocalResourceControlsValidation {
    const result = this.resourceMonitor.updateControls(patch);
    if (!result.valid) {
      return result;
    }
    const ctrl = result.normalized;
    this.cacheManager.setMaxBytes(ctrl.cacheLimitMb * 1024 * 1024);
    this.taskScheduler.setConcurrencyCap(ctrl.workerConcurrency);
    this.taskScheduler.setBackgroundLimits({
      allowBackgroundTasks: ctrl.allowBackgroundTasks,
      backgroundConcurrencyCap: ctrl.backgroundConcurrencyCap,
    });
    void this.emitStatus();
    return result;
  }

  pruneCache(): { evictedCount: number; cacheStats: CacheStats } {
    const evictedCount = this.cacheManager.pruneToBudget();
    void this.emitStatus();
    return {
      evictedCount,
      cacheStats: this.cacheManager.getStats(),
    };
  }

  clearCache(): { clearedCount: number; cacheStats: CacheStats } {
    const clearedCount = this.cacheManager.clear();
    void this.emitStatus();
    return {
      clearedCount,
      cacheStats: this.cacheManager.getStats(),
    };
  }

  async getHealthStatus(): Promise<LocalEngineStatusReport> {
    const resourceHealth = await this.resourceMonitor.sampleHealth();
    this.cacheManager.pruneToBudget();
    const projects = await this.dataManager.listProjects();
    const activeRuns: LocalEngineStatusReport['activeRuns'] = [];
    for (const p of projects) {
      const p1 = p.process_architecture?.process_01_run;
      const p2 = p.process_architecture?.process_02_run;
      if (p1 && p1.status !== 'IDLE') {
        activeRuns.push({
          projectId: p.project.project_id,
          processKind: 'process_01',
          runId: p1.run_id,
          status: p1.status,
        });
      }
      if (p2 && p2.status !== 'IDLE') {
        activeRuns.push({
          projectId: p.project.project_id,
          processKind: 'process_02',
          runId: p2.run_id,
          status: p2.status,
        });
      }
    }

    return {
      mode: 'LOCAL_FIRST_ONLY',
      cloudAiStatus: CLOUD_AI_PHASE_STATUS,
      resourceHealth,
      resourceControls: this.resourceMonitor.getControls(),
      cacheStats: this.cacheManager.getStats(),
      schedulerStats: this.taskScheduler.getStats(),
      recentTasks: this.taskScheduler.getRecentTasks(15),
      activeRuns,
    };
  }
}
