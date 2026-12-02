import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  Film,
  GitCompare,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  buildProductionSceneGroups,
  buildShotQualityAndContinuitySummary,
  type ShotQualityStatus,
} from '../core/productionWorkspace';
import { createBlankShot, nowIso } from '../core/studioEngine';
import type { FrameVisualState, NovelProject, ShotRecord } from '../core/types';
import {
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
} from '../core/visualStyleConfig';
import { apiFetch } from '../lib/apiClient';
import type { StudioSection } from './DashboardPanel';
import { ProductionWorkspaceChrome } from './ProductionWorkspaceChrome';
import { ShotThreeBoxCard } from './ShotThreeBoxCard';
import { StageStatusBadge } from './StageStatusBadge';

interface ShotWorkspacePanelProps {
  project: NovelProject;
  initialSceneId?: string | null;
  isBusy: boolean;
  onUpdateProject: (patch: Partial<NovelProject>) => Promise<void | boolean>;
  onGenerateShotsForScene: (sceneId: string) => Promise<void>;
  onShotAction: (
    shotId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => Promise<void>;
  onRefineShot: (shotId: string, instruction: string) => Promise<void>;
  onGoToExport: () => void;
  onGoToScenes: () => void;
  onGoToCinematicDashboard?: () => void;
  onBack?: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

function getQualityBadgeClasses(status: ShotQualityStatus): {
  box: string;
  text: string;
  shortLabel: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  if (status === 'passed') {
    return {
      box: 'bg-[#0F1812] border-[#4ADE80]/30',
      text: 'text-[#4ADE80]',
      shortLabel: 'Passed',
      Icon: ShieldCheck,
    };
  }
  if (status === 'failed') {
    return {
      box: 'bg-[#1A1014] border-[#EF4444]/40',
      text: 'text-[#FCA5A5]',
      shortLabel: 'Failed',
      Icon: ShieldAlert,
    };
  }
  if (status === 'warning') {
    return {
      box: 'bg-[#17130B] border-[#F59E0B]/40',
      text: 'text-[#FDE68A]',
      shortLabel: 'Warning',
      Icon: AlertTriangle,
    };
  }
  return {
    box: 'bg-[#19100B] border-white/[0.1]',
    text: 'text-[#A1A1AA]',
    shortLabel: 'Pending',
    Icon: Sparkles,
  };
}

const FrameStateCard: React.FC<{
  role: 'Start Frame' | 'End Frame';
  accentClass: string;
  borderClass: string;
  frameState: FrameVisualState | null;
  fallbackId: string;
  promptSnippet: string;
}> = ({
  role,
  accentClass,
  borderClass,
  frameState,
  fallbackId,
  promptSnippet,
}) => {
  return (
    <div className={`bg-[#130C08] border ${borderClass} rounded-xl p-3.5 space-y-2`}>
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
        <span className={`text-[11px] font-mono font-semibold ${accentClass}`}>
          {role.toUpperCase()} · {frameState?.frame_state_id || fallbackId}
        </span>
        {frameState && (
          <span className="text-[11px] text-[#8E8E98] truncate">
            {frameState.camera_framing}
          </span>
        )}
      </div>

      {frameState ? (
        <div className="space-y-2 text-xs">
          <p className="text-[#A1A1AA]">
            <strong className="text-[#E4E4E7]">Lighting:</strong>{' '}
            {frameState.lighting_conditions}
          </p>
          {frameState.character_states.length > 0 && (
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[#8E8E98]">
                Character States:
              </p>
              {frameState.character_states.map((cs) => (
                <p
                  key={cs.state_id}
                  className="text-[11px] text-[#D4D4D8] leading-relaxed"
                >
                  <span className="text-[#E6C775] font-medium">
                    {cs.character_name}
                  </span>
                  : {cs.pose} · {cs.facial_expression} ·{' '}
                  <span className="text-[#A1A1AA]">{cs.clothing}</span>
                </p>
              ))}
            </div>
          )}
          {frameState.prop_states.length > 0 && (
            <p className="text-[11px] text-[#A1A1AA]">
              <strong className="text-[#E4E4E7]">Props:</strong>{' '}
              {frameState.prop_states
                .map((p) => `${p.name} (${p.state} · ${p.location})`)
                .join(', ')}
            </p>
          )}
          {frameState.justified_transition_note && (
            <p className="text-[11px] text-[#8E8E98] italic">
              Transition: {frameState.justified_transition_note}
            </p>
          )}
        </div>
      ) : (
        <div className="space-y-1">
          <p className="text-[11px] text-[#8E8E98]">
            Derived from Shot Prompt:
          </p>
          <p className="text-xs text-[#D4D4D8] line-clamp-3 leading-relaxed">
            {promptSnippet || '(Pending frame prompt)'}
          </p>
        </div>
      )}
    </div>
  );
};

export const ShotWorkspacePanel: React.FC<ShotWorkspacePanelProps> = ({
  project,
  initialSceneId,
  isBusy,
  onUpdateProject,
  onGenerateShotsForScene,
  onShotAction,
  onRefineShot,
  onGoToExport,
  onGoToScenes,
  onGoToCinematicDashboard,
  onBack,
  onNavigateSection,
  onDirtyChange,
}) => {
  const [selectedSceneId, setSelectedSceneId] = useState<string>(
    initialSceneId || project.scenes[0]?.scene_id || ''
  );
  const [shotsDraft, setShotsDraft] = useState<ShotRecord[]>(project.shots);
  const [refineByShot, setRefineByShot] = useState<Record<string, string>>({});
  const [previewShotId, setPreviewShotId] = useState<string | null>(null);
  const [frameCompareShotId, setFrameCompareShotId] = useState<string | null>(
    null
  );
  const [expandedTechByShot, setExpandedTechByShot] = useState<
    Record<string, boolean>
  >({});
  const [expandedRefineByShot, setExpandedRefineByShot] = useState<
    Record<string, boolean>
  >({});
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [refImgError, setRefImgError] = useState(false);
  const [auditPending, setAuditPending] = useState(false);
  const [auditMessage, setAuditMessage] = useState<string | null>(null);
  const [auditError, setAuditError] = useState(false);

  React.useEffect(() => {
    setShotsDraft(project.shots);
  }, [project.project.project_id, project.shots]);

  React.useEffect(() => {
    if (
      initialSceneId &&
      project.scenes.some((s) => s.scene_id === initialSceneId)
    ) {
      setSelectedSceneId(initialSceneId);
    } else if (
      project.scenes.length > 0 &&
      !project.scenes.some((s) => s.scene_id === selectedSceneId)
    ) {
      setSelectedSceneId(project.scenes[0].scene_id);
    }
  }, [initialSceneId, project.scenes, selectedSceneId]);

  const visualStyle = useMemo(() => {
    const snapCfg =
      project.process_architecture?.process_02_source_snapshot
        ?.visualStyleConfig ?? project.visualStyleConfig;
    return resolveEffectiveVisualStyle(normalizeVisualStyleConfig(snapCfg));
  }, [project.process_architecture, project.visualStyleConfig]);

  React.useEffect(() => {
    setRefImgError(false);
  }, [visualStyle.referenceImageUrl]);

  const sceneGroups = useMemo(
    () => buildProductionSceneGroups(project),
    [project]
  );
  const activeGroup =
    sceneGroups.find((g) => g.scene.scene_id === selectedSceneId) ?? null;
  const activeScene =
    project.scenes.find((s) => s.scene_id === selectedSceneId) ?? null;
  const activeEnvironment = activeGroup?.environment ?? null;
  const sceneShots = shotsDraft
    .filter((sh) => sh.scene_id === selectedSceneId)
    .sort((a, b) => a.shot_number - b.shot_number);

  const updateShotField = <K extends keyof ShotRecord>(
    shotId: string,
    field: K,
    value: ShotRecord[K]
  ) => {
    setShotsDraft((prev) =>
      prev.map((sh) =>
        sh.shot_id === shotId
          ? { ...sh, [field]: value, updated_at: nowIso() }
          : sh
      )
    );
  };

  const handleAddShot = () => {
    if (!activeScene) return;
    const temp = structuredClone(project);
    temp.shots = shotsDraft;
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...shotsDraft.map((s) => s.shot_id)])
    );
    const created = createBlankShot(temp, activeScene.scene_id);
    setShotsDraft((prev) => [...prev, created]);
  };

  const handleDeleteShot = (shotId: string) => {
    setShotsDraft((prev) => prev.filter((s) => s.shot_id !== shotId));
  };

  const isDirty = JSON.stringify(shotsDraft) !== JSON.stringify(project.shots);

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const handleSaveShots = async () => {
    const saved = await onUpdateProject({ shots: shotsDraft });
    if (saved === false) return;
    setSavedMsg('Shots saved');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const handleGenerateShotsSafe = async (sceneId: string) => {
    if (isDirty) {
      const saved = await onUpdateProject({ shots: shotsDraft });
      if (saved === false) return;
    }
    await onGenerateShotsForScene(sceneId);
  };

  const handleRefineShotSafe = async (shotId: string, instruction: string) => {
    if (isDirty) {
      const saved = await onUpdateProject({ shots: shotsDraft });
      if (saved === false) return;
    }
    await onRefineShot(shotId, instruction);
  };

  const handleShotActionSafe = async (
    shotId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => {
    if (isDirty) {
      const saved = await onUpdateProject({ shots: shotsDraft });
      if (saved === false) return;
    }
    await onShotAction(shotId, action);
  };

  const handleRunQualityAudit = async () => {
    setAuditPending(true);
    setAuditMessage(null);
    setAuditError(false);
    try {
      const { isDualModeNativeEnvironment } = await import('../core/storage');
      const { isNativeStorageAvailable } = await import('../core/storage/NativeStoragePlugin');
      const { getStudioExecutionMode } = await import('../core/mockModeStore');
      if (
        project.project_mode === 'mock' ||
        getStudioExecutionMode() === 'mock' ||
        isDualModeNativeEnvironment() ||
        isNativeStorageAvailable()
      ) {
        const {
          buildCinematicIntelligenceFromProject,
          validateCinematicContinuity,
        } = await import('../core/cinematicIntelligence');
        const baseData = project.cinematic_intelligence
          ? structuredClone(project.cinematic_intelligence)
          : buildCinematicIntelligenceFromProject(project);
        const activeShots = shotsDraft.length > 0 ? shotsDraft : project.shots;
        const findings = validateCinematicContinuity(
          baseData,
          {
            scenes: project.scenes,
            shots: activeShots,
          },
          normalizeVisualStyleConfig(project.visualStyleConfig).continuitySettings
        );
        const unresolved = findings.filter((f) => f.requires_user_review && !f.resolved).length;
        const ts = nowIso();
        const nextIntelligence = {
          ...baseData,
          continuity_findings: findings,
          unresolved_ambiguities_count: unresolved,
          last_validated_at: ts,
          updated_at: ts,
        };
        await onUpdateProject({
          cinematic_intelligence: nextIntelligence,
        });
        setAuditMessage(
          unresolved > 0
            ? `Continuity audit found ${unresolved} unresolved issue(s). Inspect highlighted shots below.`
            : 'Quality audit passed — Start/End frames and shot transitions are consistent.'
        );
        return;
      }

      const res = await apiFetch(
        `/api/local-foundation/projects/${encodeURIComponent(
          project.project.project_id
        )}/continuity-audit`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
        }
      );
      if (!res.ok) throw new Error(`Audit error (${res.status})`);
      const data = await res.json();
      if (data.project?.cinematic_intelligence) {
        await onUpdateProject({
          cinematic_intelligence: data.project.cinematic_intelligence,
        });
      }
      const unresolved = data.report?.unresolved ?? 0;
      setAuditMessage(
        unresolved > 0
          ? `Continuity audit found ${unresolved} unresolved issue(s). Inspect highlighted shots below.`
          : 'Quality audit passed — Start/End frames and shot transitions are consistent.'
      );
    } catch (err) {
      setAuditError(true);
      setAuditMessage(
        err instanceof Error ? err.message : 'Unable to run quality audit.'
      );
    } finally {
      setAuditPending(false);
    }
  };

  const jumpToShotCard = (shotId: string) => {
    const el = document.querySelector(
      `[data-testid="shot-editor-card-${shotId}"]`
    );
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div data-testid="shot-workspace-panel" className="space-y-4 sm:space-y-5 pb-20">
      <ProductionWorkspaceChrome
        project={project}
        activeStage="shots"
        subtitle={`Shot & AI Studio · ${shotsDraft.length} total shot(s) across ${project.scenes.length} scene(s), 3 prompt boxes per shot.`}
        isDirty={isDirty}
        saveFeedback={savedMsg}
        onBack={onBack || onGoToCinematicDashboard}
        backLabel="Production"
        onNavigate={onNavigateSection}
        rightActions={
          <>
            <button
              type="button"
              onClick={() => void handleRunQualityAudit()}
              disabled={auditPending || isBusy || shotsDraft.length === 0}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-40"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#C9A24D]" />
              <span>{auditPending ? 'Auditing...' : 'Quality Audit'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveShots()}
              disabled={isBusy}
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold studio-gold-cta rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save Shots</span>
            </button>
            <button
              type="button"
              onClick={onGoToExport}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <span>Final Output</span>
              <ArrowRight className="w-3.5 h-3.5 text-[#C9A24D]" />
            </button>
          </>
        }
      />

      {auditMessage && (
        <div
          className={`rounded-xl px-4 py-3 text-xs flex items-center justify-between gap-2 border ${
            auditError
              ? 'bg-[#171014] border-[#EF4444]/40 text-[#FCA5A5]'
              : 'bg-[#1C120D] border-[#C9A24D]/35 text-[#E4E4E7]'
          }`}
        >
          <span>{auditMessage}</span>
          <button
            type="button"
            onClick={() => setAuditMessage(null)}
            className="min-h-[36px] px-2 text-[#8E8E98] hover:text-[#F4F4F5] underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {project.scenes.length === 0 ? (
        <div className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-4">
          <Sparkles className="w-9 h-9 text-[#C9A24D] mx-auto" />
          <h2 className="font-serif text-lg font-semibold text-[#F4F4F5]">
            Shot များ ခွဲခြမ်းရန် Scene မရှိသေးပါ
          </h2>
          <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-md mx-auto leading-relaxed">
            Screenplay သို့မဟုတ် Scene Studio တွင် Scene များကို ဦးစွာဖန်တီးပြီးမှ Shot-by-Shot Design စတင်နိုင်ပါမည်။
          </p>
          <button
            type="button"
            onClick={onGoToScenes}
            className="min-h-[44px] px-5 py-2.5 text-xs font-semibold studio-gold-cta rounded-lg"
          >
            Open Scene Studio
          </button>
        </div>
      ) : (
        <>
          {/* SECTION 4 & 5: SCENE SELECTOR, ENVIRONMENT/CHARACTER REFERENCES & AI SHOT GENERATION */}
          <section className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              {/* Mobile-scrollable Scene Strip */}
              <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
                <div className="flex items-center gap-2 w-max">
                  {project.scenes.map((sc) => {
                    const isSelected = sc.scene_id === selectedSceneId;
                    const count = shotsDraft.filter(
                      (sh) => sh.scene_id === sc.scene_id
                    ).length;
                    return (
                      <button
                        key={sc.scene_id}
                        type="button"
                        onClick={() => setSelectedSceneId(sc.scene_id)}
                        className={`min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-[#291A12] text-[#F4F4F5] border-[#C9A24D] font-semibold'
                            : 'bg-[#130C08] text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5]'
                        }`}
                      >
                        {sc.approval_status === 'approved' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80]" />
                        ) : (
                          <Film className="w-3.5 h-3.5 text-[#C9A24D]" />
                        )}
                        <span>
                          {sc.scene_id} ({count})
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeScene && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleAddShot}
                    className="min-h-[44px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4 text-[#C9A24D]" />
                    <span>Add Shot</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleGenerateShotsSafe(activeScene.scene_id)}
                    disabled={isBusy}
                    className="min-h-[44px] px-4 py-2 text-xs font-semibold studio-gold-cta rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    <span>Generate Shots</span>
                  </button>
                </div>
              )}
            </div>

            {activeScene && (
              <div className="rounded-xl bg-[#130C08] border border-white/[0.08] p-4 flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#E6C775]">
                      {activeScene.interior_or_exterior}. {activeScene.location} —{' '}
                      {activeScene.day_or_night}
                    </span>
                    <span className="hidden sm:inline text-white/20" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[#A1A1AA] inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-[#C9A24D]" />
                      <span>
                        {activeScene.characters.join(', ') || 'No characters tagged'}
                      </span>
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-[#F4F4F5]">
                    {activeScene.scene_title}
                  </p>
                  <p className="text-xs text-[#A1A1AA] leading-relaxed">
                    {activeScene.action || activeScene.scene_description}
                  </p>

                  {activeEnvironment && (
                    <div className="pt-1 text-[11px] text-[#8E8E98] space-y-0.5">
                      <p>
                        <strong className="text-[#D4D4D8] font-medium">
                          Environment Reference:
                        </strong>{' '}
                        {activeEnvironment.lighting_conditions}
                        {activeEnvironment.weather_conditions
                          ? ` · Weather: ${activeEnvironment.weather_conditions}`
                          : ''}
                      </p>
                      {activeEnvironment.room_layout && (
                        <p className="line-clamp-1">{activeEnvironment.room_layout}</p>
                      )}
                    </div>
                  )}

                  {activeGroup && activeGroup.characterProfiles.length > 0 && (
                    <div className="pt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[#A1A1AA]">
                      {activeGroup.characterProfiles.slice(0, 3).map((cp) => (
                        <span key={cp.state_id}>
                          <strong className="text-[#E6C775] font-medium">
                            {cp.character_name}:
                          </strong>{' '}
                          {cp.clothing}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Visual Style Reference Card */}
                <div className="md:w-64 shrink-0 rounded-lg bg-[#1C120D] border border-white/[0.08] p-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#C9A24D]">
                    <Palette className="w-3.5 h-3.5" />
                    <span>VISUAL STYLE LOCK</span>
                  </div>
                  {visualStyle.referenceImageUrl && !refImgError ? (
                    <div className="rounded-md overflow-hidden border border-white/[0.07] aspect-[16/9] bg-[#100906]">
                      <img
                        src={visualStyle.referenceImageUrl}
                        alt={`${visualStyle.animationTypeLabel} style reference`}
                        referrerPolicy="no-referrer"
                        onError={() => setRefImgError(true)}
                        className="w-full h-full object-cover"
                      />
                    </div>
                  ) : (
                    <div className="rounded-md border border-white/[0.07] bg-[#100906] aspect-[16/9] flex flex-col items-center justify-center p-2 text-center">
                      <Film className="w-5 h-5 text-[#C9A24D] mb-1" />
                      <span className="text-[11px] text-[#8E8E98]">
                        {visualStyle.animationTypeLabel}
                      </span>
                    </div>
                  )}
                  <p className="text-xs font-medium text-[#F4F4F5] truncate">
                    {visualStyle.animationTypeLabel} · {visualStyle.artStyleLabel}
                  </p>
                  <p className="text-[11px] text-[#8E8E98] truncate">
                    Motion: {visualStyle.animationStyleLabel}
                  </p>
                </div>
              </div>
            )}

            {/* Scene Storyboard Continuity Strip */}
            {sceneShots.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between text-[11px] font-mono text-[#8E8E98]">
                  <span className="text-[#C9A24D] font-semibold">
                    SCENE STORYBOARD SEQUENCE ({sceneShots.length} SHOTS)
                  </span>
                  <span>Tap shot to jump</span>
                </div>
                <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
                  <div className="flex items-stretch gap-2 w-max">
                    {sceneShots.map((sh) => {
                      const q = buildShotQualityAndContinuitySummary(sh, project);
                      const qb = getQualityBadgeClasses(q.qualityStatus);
                      return (
                        <button
                          key={sh.shot_id}
                          type="button"
                          onClick={() => jumpToShotCard(sh.shot_id)}
                          className="min-w-[168px] max-w-[200px] min-h-[68px] rounded-lg bg-[#130C08] hover:bg-[#291A12] border border-white/[0.08] hover:border-[#C9A24D]/45 p-2.5 text-left transition-colors space-y-1 shrink-0"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="font-semibold text-[#E6C775]">
                              {sh.shot_id}
                            </span>
                            <span className={qb.text}>{qb.shortLabel}</span>
                          </div>
                          <p className="text-[11px] text-[#D4D4D8] truncate">
                            {sh.shot_type} · {sh.shot_duration}
                          </p>
                          <p className="text-[10px] font-mono text-[#8E8E98] truncate">
                            S: {sh.first_frame_prompt ? 'Ready' : 'Empty'} → E:{' '}
                            {sh.last_frame_prompt ? 'Ready' : 'Empty'}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* SHOT LIST */}
          {sceneShots.length === 0 ? (
            <div className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-8 sm:p-10 text-center space-y-3">
              <p className="text-xs sm:text-sm text-[#A1A1AA]">
                ဤ Scene အတွက် Shot များ မရှိသေးပါ။ Add Shot ဖြင့်
                ကိုယ်တိုင်ထည့်သွင်းပါ သို့မဟုတ် Generate Shots ကို နှိပ်ပါ။
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {sceneShots.map((shot) => {
                const isPreviewOpen = previewShotId === shot.shot_id;
                const isFrameCompareOpen = frameCompareShotId === shot.shot_id;
                const techExpanded = Boolean(expandedTechByShot[shot.shot_id]);
                const refineExpanded = Boolean(expandedRefineByShot[shot.shot_id]);
                const quality = buildShotQualityAndContinuitySummary(
                  shot,
                  project
                );
                const qStyle = getQualityBadgeClasses(quality.qualityStatus);
                const QIcon = qStyle.Icon;

                return (
                  <article
                    key={shot.shot_id}
                    data-testid={`shot-editor-card-${shot.shot_id}`}
                    data-prompt-box-count={3}
                    className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4"
                  >
                    {/* Shot Header & Grouped Actions */}
                    <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 border-b border-white/[0.07] pb-3.5">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono text-sm font-semibold text-[#E6C775]">
                          {shot.shot_id}
                        </span>
                        <StageStatusBadge
                          status={shot.approval_status || 'pending_user_approval'}
                          showDemoTag={false}
                        />
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] font-medium ${qStyle.box} ${qStyle.text}`}
                        >
                          <QIcon className="w-3 h-3" />
                          <span>{quality.qualityLabel}</span>
                        </span>
                        <span className="text-xs text-[#8E8E98] tabular-nums">
                          Shot #{shot.shot_number} · {shot.shot_duration} · 3 Prompt Boxes
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 shrink-0">
                        {/* Inspection Group */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setFrameCompareShotId(
                                isFrameCompareOpen ? null : shot.shot_id
                              )
                            }
                            className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <GitCompare className="w-3.5 h-3.5 text-[#C9A24D]" />
                            <span>
                              {isFrameCompareOpen
                                ? 'Hide Frame States'
                                : 'Start / End Frames'}
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setPreviewShotId(isPreviewOpen ? null : shot.shot_id)
                            }
                            className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#C9A24D]" />
                            <span>
                              {isPreviewOpen
                                ? 'Hide 3-Box Preview'
                                : 'Preview 3 Boxes'}
                            </span>
                          </button>
                        </div>

                        {/* Review & Approval Group */}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void handleShotActionSafe(shot.shot_id, 'REGENERATE')
                            }
                            disabled={isBusy}
                            className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Regenerate</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void handleShotActionSafe(shot.shot_id, 'REJECT')
                            }
                            disabled={isBusy}
                            className="min-h-[44px] sm:min-h-[38px] px-3 py-1.5 text-xs font-medium bg-[#1B1114] hover:bg-[#26161A] text-[#FCA5A5] border border-[#EF4444]/35 rounded-lg inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              void handleShotActionSafe(shot.shot_id, 'APPROVE')
                            }
                            disabled={isBusy || shot.approval_status === 'approved'}
                            className={`min-h-[44px] sm:min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-55 ${
                              shot.approval_status === 'approved'
                                ? 'bg-[#0F1812] text-[#4ADE80] border border-[#4ADE80]/30'
                                : 'studio-gold-cta'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {shot.approval_status === 'approved'
                                ? 'Approved'
                                : 'Approve Shot'}
                            </span>
                          </button>

                          <button
                            type="button"
                            aria-label={`Delete ${shot.shot_id}`}
                            onClick={() => handleDeleteShot(shot.shot_id)}
                            className="min-w-[44px] min-h-[44px] sm:min-w-[38px] sm:min-h-[38px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-[#1B1114]"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    </div>

                    {isPreviewOpen && (
                      <ShotThreeBoxCard
                        shot={shot}
                        scene={activeScene ?? undefined}
                        compact={false}
                        testIdPrefix="workspace-preview-shot"
                      />
                    )}

                    {/* Start Frame / End Frame & Atomic Continuity Strip */}
                    <div
                      data-testid={`shot-cinematic-intel-${shot.shot_id}`}
                      className="px-3.5 py-2.5 rounded-lg bg-[#130C08] border border-white/[0.08] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-[#D4D4D8]">
                        <span className="text-[#E6C775] font-semibold">
                          Start Frame:{' '}
                          {shot.start_frame_state_id || `FS_${shot.shot_id}_START`}
                        </span>
                        <span className="text-[#71717A]">→</span>
                        <span className="text-[#93C5FD] font-semibold">
                          End Frame:{' '}
                          {shot.end_frame_state_id || `FS_${shot.shot_id}_END`}
                        </span>
                        <span className="text-[#71717A]">·</span>
                        <span>{quality.atomicBeatsCount} Atomic Beat(s)</span>
                        {shot.transition_continuity && (
                          <>
                            <span className="text-[#71717A]">·</span>
                            <span className="text-[#A1A1AA]">
                              {shot.transition_continuity.transition_type}
                            </span>
                          </>
                        )}
                      </div>
                      <span className={`font-semibold ${qStyle.text}`}>
                        {quality.unresolvedFindings.length +
                          quality.transitionWarnings.length +
                          quality.identityWarnings.length >
                        0
                          ? `${
                              quality.unresolvedFindings.length +
                              quality.transitionWarnings.length +
                              quality.identityWarnings.length
                            } Quality Check(s)`
                          : 'Frame Continuity Validated'}
                      </span>
                    </div>

                    {/* Side-by-side Start Frame & End Frame State Inspector + Continuity Findings */}
                    {(isFrameCompareOpen ||
                      quality.unresolvedFindings.length > 0 ||
                      quality.transitionWarnings.length > 0 ||
                      quality.identityWarnings.length > 0) && (
                      <div className="space-y-3">
                        {isFrameCompareOpen && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <FrameStateCard
                              role="Start Frame"
                              accentClass="text-[#E6C775]"
                              borderClass="border-[#C9A24D]/25"
                              frameState={quality.startFrameState}
                              fallbackId={
                                shot.start_frame_state_id ||
                                `FS_${shot.shot_id}_START`
                              }
                              promptSnippet={shot.first_frame_prompt}
                            />
                            <FrameStateCard
                              role="End Frame"
                              accentClass="text-[#93C5FD]"
                              borderClass="border-[#60A5FA]/25"
                              frameState={quality.endFrameState}
                              fallbackId={
                                shot.end_frame_state_id ||
                                `FS_${shot.shot_id}_END`
                              }
                              promptSnippet={shot.last_frame_prompt}
                            />
                          </div>
                        )}

                        {(quality.unresolvedFindings.length > 0 ||
                          quality.transitionWarnings.length > 0 ||
                          quality.identityWarnings.length > 0) && (
                          <div className="rounded-xl bg-[#16120D] border border-[#F59E0B]/35 p-3.5 space-y-2">
                            <p className="text-xs font-semibold text-[#FDE68A]">
                              Quality Control Findings for {shot.shot_id}
                            </p>
                            <ul className="space-y-1.5 text-xs text-[#E4E4E7]">
                              {quality.unresolvedFindings.map((f) => (
                                <li
                                  key={f.finding_id}
                                  className="flex flex-col gap-0.5"
                                >
                                  <span>
                                    <strong className="font-mono text-[#FCA5A5]">
                                      [{f.severity}]
                                    </strong>{' '}
                                    {f.message}
                                  </span>
                                  {f.suggested_fix && (
                                    <span className="text-[11px] text-[#A1A1AA]">
                                      Suggested fix: {f.suggested_fix}
                                    </span>
                                  )}
                                </li>
                              ))}
                              {quality.transitionWarnings.map((w, wi) => (
                                <li key={wi} className="text-[#FDE68A]">
                                  · {w}
                                </li>
                              ))}
                              {quality.identityWarnings.map((warning, wi) => (
                                <li key={`identity-${wi}`} className="text-[#FCA5A5]">
                                  · Character / Voice Identity: {warning}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                    {/* STRICT 3 PROMPT BOXES PER SHOT (Start Frame / End Frame / Motion) */}
                    <div className="space-y-2.5">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-[#C9A24D] font-semibold">
                            3 PROMPT BOXES (START FRAME · END FRAME · MOTION &amp; CINEMATIC)
                          </span>
                          <span className="text-[#8E8E98]">
                            Fields D–L compile into Box 3
                          </span>
                        </div>
                        <p className="text-[11px] text-[#A1A1AA]">
                          Google Flow AI tip: Paste Box 1 as First Frame, Box 2 as Last Frame, and Box 3 as Motion &amp; Audio prompt.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 text-sm">
                        <div
                          data-testid={`editor-box-1-${shot.shot_id}`}
                          className="bg-[#130C08] border border-[#C9A24D]/25 rounded-xl p-3 space-y-2"
                        >
                          <label className="block text-xs font-semibold text-[#E6C775]">
                            BOX 1 — Start Frame (First Frame)
                          </label>
                          <textarea
                            rows={4}
                            value={shot.first_frame_prompt}
                            onChange={(e) =>
                              updateShotField(
                                shot.shot_id,
                                'first_frame_prompt',
                                e.target.value
                              )
                            }
                            className="w-full rounded-lg bg-[#1C120D] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-xs font-mono text-[#F4F4F5] leading-relaxed outline-none"
                          />
                        </div>

                        <div
                          data-testid={`editor-box-2-${shot.shot_id}`}
                          className="bg-[#130C08] border border-[#60A5FA]/25 rounded-xl p-3 space-y-2"
                        >
                          <label className="block text-xs font-semibold text-[#93C5FD]">
                            BOX 2 — End Frame (Last Frame)
                          </label>
                          <textarea
                            rows={4}
                            value={shot.last_frame_prompt}
                            onChange={(e) =>
                              updateShotField(
                                shot.shot_id,
                                'last_frame_prompt',
                                e.target.value
                              )
                            }
                            className="w-full rounded-lg bg-[#1C120D] border border-white/[0.1] focus:border-[#93C5FD] px-3 py-2 text-xs font-mono text-[#F4F4F5] leading-relaxed outline-none"
                          />
                        </div>

                        <div
                          data-testid={`editor-box-3-${shot.shot_id}`}
                          className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-2"
                        >
                          <label className="block text-xs font-semibold text-[#C9A24D]">
                            BOX 3 — Motion &amp; Cinematic Prompt
                          </label>
                          <textarea
                            rows={4}
                            value={shot.motion_prompt}
                            onChange={(e) =>
                              updateShotField(
                                shot.shot_id,
                                'motion_prompt',
                                e.target.value
                              )
                            }
                            className="w-full rounded-lg bg-[#1C120D] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-xs font-mono text-[#F4F4F5] leading-relaxed outline-none"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Technical Parameters Accordion (Collapsed by default for clean mobile & desktop scanning) */}
                    <div className="pt-1 border-t border-white/[0.07]">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedTechByShot((prev) => ({
                            ...prev,
                            [shot.shot_id]: !prev[shot.shot_id],
                          }))
                        }
                        className="w-full min-h-[44px] sm:min-h-[38px] flex items-center justify-between text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F5]"
                      >
                        <span className="text-left">
                          Cinematic Details (Dialogue, Camera, Lighting, Audio &amp; Timing)
                          {!techExpanded && (
                            <span className="ml-2 font-mono text-[11px] text-[#71717A]">
                              · {shot.shot_type} · {shot.lens} · {shot.camera_movement}
                            </span>
                          )}
                        </span>
                        {techExpanded ? (
                          <ChevronUp className="w-4 h-4 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 shrink-0" />
                        )}
                      </button>

                      {techExpanded && (
                        <div className="mt-3 space-y-3">
                          {/* D, E */}
                          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                D. Dialogue
                              </label>
                              <input
                                type="text"
                                value={shot.dialogue}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'dialogue',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                D. Voice Direction
                              </label>
                              <input
                                type="text"
                                value={shot.voice_direction}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'voice_direction',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                E. Background / Location
                              </label>
                              <input
                                type="text"
                                value={shot.environment}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'environment',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                          </div>

                          {/* F, G */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                F. Camera / Shot Type
                              </label>
                              <input
                                type="text"
                                value={shot.shot_type}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'shot_type',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                F. Camera Angle
                              </label>
                              <input
                                type="text"
                                value={shot.camera_angle}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'camera_angle',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                F. Lens
                              </label>
                              <input
                                type="text"
                                value={shot.lens}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'lens',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                G. Camera Movement
                              </label>
                              <input
                                type="text"
                                value={shot.camera_movement}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'camera_movement',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                          </div>

                          {/* Composition, Lighting, Palette */}
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                F. Composition
                              </label>
                              <textarea
                                rows={2}
                                value={shot.composition}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'composition',
                                    e.target.value
                                  )
                                }
                                className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                H. Lighting
                              </label>
                              <textarea
                                rows={2}
                                value={shot.lighting}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'lighting',
                                    e.target.value
                                  )
                                }
                                className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                H. Color Palette
                              </label>
                              <textarea
                                rows={2}
                                value={shot.color_palette}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'color_palette',
                                    e.target.value
                                  )
                                }
                                className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                          </div>

                          {/* I, J, K, L */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                I. SFX (Sound Effects)
                              </label>
                              <input
                                type="text"
                                value={shot.sound_effects}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'sound_effects',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                J. Ambient Sound
                              </label>
                              <input
                                type="text"
                                value={shot.ambient_sound}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'ambient_sound',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                K. Background Music (BGM)
                              </label>
                              <input
                                type="text"
                                value={shot.background_music}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'background_music',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#C9A24D] mb-1">
                                L. Negative Prompt
                              </label>
                              <input
                                type="text"
                                value={shot.negative_prompt}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'negative_prompt',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-xs font-mono text-[#F4F4F5] outline-none"
                              />
                            </div>
                          </div>

                          {/* Shot Duration & Performance */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-sm">
                            <div>
                              <label className="block text-xs text-[#A1A1AA] mb-1">
                                Shot Duration
                              </label>
                              <input
                                type="text"
                                value={shot.shot_duration}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'shot_duration',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#A1A1AA] mb-1">
                                Character Position
                              </label>
                              <input
                                type="text"
                                value={shot.character_position}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'character_position',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#A1A1AA] mb-1">
                                Character Action
                              </label>
                              <input
                                type="text"
                                value={shot.character_action}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'character_action',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <div>
                              <label className="block text-xs text-[#A1A1AA] mb-1">
                                Facial Expression
                              </label>
                              <input
                                type="text"
                                value={shot.facial_expression}
                                onChange={(e) =>
                                  updateShotField(
                                    shot.shot_id,
                                    'facial_expression',
                                    e.target.value
                                  )
                                }
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* SECTION 5: COLLAPSIBLE AI PROMPT REFINEMENT & CONTINUITY NOTES */}
                    <div className="pt-1 border-t border-white/[0.07]">
                      <button
                        type="button"
                        aria-expanded={refineExpanded}
                        data-testid={`shot-refine-toggle-${shot.shot_id}`}
                        onClick={() =>
                          setExpandedRefineByShot((prev) => ({
                            ...prev,
                            [shot.shot_id]: !prev[shot.shot_id],
                          }))
                        }
                        className="w-full min-h-[44px] sm:min-h-[38px] flex items-center justify-between text-xs font-medium text-[#A1A1AA] hover:text-[#F4F4F5]"
                      >
                        <span className="text-left inline-flex items-center gap-1.5">
                          <Wand2 className="w-3.5 h-3.5 text-[#C9A24D]" />
                          <span>Continuity Notes &amp; AI Prompt Refinement</span>
                        </span>
                        {refineExpanded ? (
                          <ChevronUp className="w-4 h-4 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 shrink-0" />
                        )}
                      </button>

                      {refineExpanded && (
                        <div className="mt-2.5 grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                          <div className="lg:col-span-5">
                            <label className="block text-xs text-[#A1A1AA] mb-1">
                              Visual Continuity Notes
                            </label>
                            <input
                              type="text"
                              value={shot.continuity_notes}
                              onChange={(e) =>
                                updateShotField(
                                  shot.shot_id,
                                  'continuity_notes',
                                  e.target.value
                                )
                              }
                              className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-xs text-[#F4F4F5] outline-none"
                            />
                          </div>

                          <div className="lg:col-span-7 flex flex-col sm:flex-row sm:items-end gap-2">
                            <div className="flex-1 w-full">
                              <label className="block text-xs text-[#A1A1AA] mb-1">
                                AI Prompt Refinement Instruction
                              </label>
                              <input
                                type="text"
                                value={refineByShot[shot.shot_id] ?? ''}
                                onChange={(e) =>
                                  setRefineByShot((prev) => ({
                                    ...prev,
                                    [shot.shot_id]: e.target.value,
                                  }))
                                }
                                placeholder="e.g. Colder monsoon slate blue contrast with deeper shadows..."
                                className="w-full min-h-[44px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-xs text-[#F4F4F5] outline-none"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void handleRefineShotSafe(
                                  shot.shot_id,
                                  refineByShot[shot.shot_id] ?? ''
                                )
                              }
                              disabled={
                                isBusy || !(refineByShot[shot.shot_id] ?? '').trim()
                              }
                              className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/35 rounded-lg whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Wand2 className="w-3.5 h-3.5" />
                              )}
                              <span>Refine Prompts</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
};
