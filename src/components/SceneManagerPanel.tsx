import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  Eye,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Video,
  XCircle,
} from 'lucide-react';
import { createBlankScene } from '../core/studioEngine';
import type { NovelProject, SceneRecord } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { ProductionWorkspaceChrome } from './ProductionWorkspaceChrome';
import { StageStatusBadge } from './StageStatusBadge';
import { StudioSelect } from './ui/StudioPrimitives';

interface SceneManagerPanelProps {
  project: NovelProject;
  isBusy: boolean;
  onUpdateProject: (patch: Partial<NovelProject>) => Promise<void | boolean>;
  onSceneAction: (
    sceneId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => Promise<void>;
  onGoToShots: (sceneId: string) => void;
  onBack?: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type SceneFilter =
  | 'all'
  | 'approved'
  | 'pending_user_approval'
  | 'needs_revision'
  | 'draft';

export const SceneManagerPanel: React.FC<SceneManagerPanelProps> = ({
  project,
  isBusy,
  onUpdateProject,
  onSceneAction,
  onGoToShots,
  onBack,
  onNavigateSection,
  onDirtyChange,
}) => {
  const [scenes, setScenes] = useState<SceneRecord[]>(project.scenes);
  const [filter, setFilter] = useState<SceneFilter>('all');
  const [previewSceneId, setPreviewSceneId] = useState<string | null>(null);
  const [expandedEditByScene, setExpandedEditByScene] = useState<
    Record<string, boolean>
  >({});
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  React.useEffect(() => {
    setScenes(project.scenes);
  }, [project.project.project_id, project.scenes]);

  const isDirty = React.useMemo(
    () => JSON.stringify(scenes) !== JSON.stringify(project.scenes),
    [scenes, project.scenes]
  );

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const selectedP2ChapterId =
    project.process_architecture?.process_02_run?.selected_chapter_id ?? null;

  const handleAddScene = () => {
    const temp = structuredClone(project);
    temp.scenes = scenes;
    temp.used_ids = Array.from(
      new Set([...temp.used_ids, ...scenes.map((s) => s.scene_id)])
    );
    const sourceChapterId =
      selectedP2ChapterId ||
      project.chapters[0]?.chapter_id ||
      'CH_001';
    const created = createBlankScene(temp, sourceChapterId);
    setScenes((prev) => [...prev, created]);
    setExpandedEditByScene((prev) => ({ ...prev, [created.scene_id]: true }));
  };

  const handleSaveScenes = async () => {
    const saved = await onUpdateProject({ scenes });
    if (saved === false) return;
    setSavedMsg('Scenes saved');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const filtered = scenes.filter((s) =>
    filter === 'all' ? true : s.approval_status === filter
  );

  const filterCounts = {
    all: scenes.length,
    approved: scenes.filter((s) => s.approval_status === 'approved').length,
    pending_user_approval: scenes.filter(
      (s) => s.approval_status === 'pending_user_approval'
    ).length,
    needs_revision: scenes.filter(
      (s) =>
        s.approval_status === 'needs_revision' ||
        s.approval_status === 'rejected'
    ).length,
    draft: scenes.filter((s) => s.approval_status === 'draft').length,
  };

  return (
    <div data-testid="scene-manager-workspace" className="space-y-4 sm:space-y-5 pb-12">
      <ProductionWorkspaceChrome
        project={project}
        activeStage="scenes"
        subtitle={`Stage 8–9 Scene Breakdown · ${scenes.length} total scene(s).`}
        isDirty={isDirty}
        saveFeedback={savedMsg}
        onBack={onBack}
        backLabel="Production"
        onNavigate={onNavigateSection}
        rightActions={
          <>
            <button
              type="button"
              onClick={handleAddScene}
              className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-[#C9A24D]" />
              <span>Add Scene</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveScenes()}
              disabled={isBusy}
              className="min-h-[44px] sm:min-h-[40px] px-4 py-2 text-xs font-semibold studio-gold-cta rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save All Scenes</span>
            </button>
          </>
        }
      />

      {/* Filter Bar */}
      <div className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-1.5">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'all', label: `All (${filterCounts.all})` },
              { id: 'approved', label: `Approved (${filterCounts.approved})` },
              {
                id: 'pending_user_approval',
                label: `Under Review (${filterCounts.pending_user_approval})`,
              },
              {
                id: 'needs_revision',
                label: `Revision (${filterCounts.needs_revision})`,
              },
              { id: 'draft', label: `Draft (${filterCounts.draft})` },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
                filter === f.id
                  ? 'bg-[#291A12] text-[#E6C775] border border-[#C9A24D]/50 font-semibold'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5] border border-transparent'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-10 text-center space-y-3">
          <p className="text-xs sm:text-sm text-[#A1A1AA]">
            Scene များ မရှိသေးပါ။ Screenplay မှ Convert လုပ်ပါ (သို့မဟုတ်) Add
            Scene ကို နှိပ်ပါ။
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((sc) => {
            const idx = scenes.findIndex((item) => item.scene_id === sc.scene_id);
            const shotsCount = project.shots.filter(
              (sh) => sh.scene_id === sc.scene_id
            ).length;
            const isPreviewOpen = previewSceneId === sc.scene_id;
            const isEditOpen = Boolean(expandedEditByScene[sc.scene_id]);
            const isApproved = sc.approval_status === 'approved';
            const envSpec = (
              project.cinematic_intelligence?.environments ?? []
            ).find((e) => e.scene_id === sc.scene_id);

            return (
              <div
                key={sc.scene_id}
                data-testid={`scene-card-${sc.scene_id}`}
                className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-3.5"
              >
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-white/[0.07] pb-3.5">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-semibold text-[#E6C775]">
                        {sc.scene_id}
                      </span>
                      <StageStatusBadge
                        status={sc.approval_status}
                        showDemoTag={false}
                      />
                      <span className="text-xs text-[#8E8E98] tabular-nums">
                        Source: {sc.source_chapter_id} · {shotsCount} shot(s)
                      </span>
                    </div>
                    <p className="text-sm font-medium text-[#F4F4F5] break-words">
                      {sc.scene_title || 'Untitled Scene'}{' '}
                      <span className="text-xs font-mono text-[#A1A1AA]">
                        · {sc.interior_or_exterior}. {sc.location || 'Location TBD'} —{' '}
                        {sc.day_or_night}
                      </span>
                    </p>
                    {envSpec && (
                      <p className="text-[11px] text-[#A1A1AA] truncate">
                        Lighting: {envSpec.lighting_conditions}
                        {envSpec.weather_conditions
                          ? ` · Weather: ${envSpec.weather_conditions}`
                          : ''}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      aria-expanded={isEditOpen}
                      data-testid={`scene-edit-toggle-${sc.scene_id}`}
                      onClick={() =>
                        setExpandedEditByScene((prev) => ({
                          ...prev,
                          [sc.scene_id]: !prev[sc.scene_id],
                        }))
                      }
                      className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" />
                      <span>{isEditOpen ? 'Hide Editor' : 'Edit Details'}</span>
                      {isEditOpen ? (
                        <ChevronUp className="w-3.5 h-3.5 text-[#8E8E98]" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5 text-[#8E8E98]" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setPreviewSceneId(isPreviewOpen ? null : sc.scene_id)
                      }
                      className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#C9A24D]" />
                      <span>{isPreviewOpen ? 'Hide Preview' : 'Preview'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSceneAction(sc.scene_id, 'REGENERATE')}
                      disabled={isBusy}
                      className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Regenerate</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSceneAction(sc.scene_id, 'REJECT')}
                      disabled={isBusy}
                      className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#1B1114] hover:bg-[#26161A] text-[#FCA5A5] border border-[#EF4444]/35 rounded-lg inline-flex items-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onSceneAction(sc.scene_id, 'APPROVE')}
                      disabled={isBusy || isApproved}
                      className={`min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 disabled:opacity-55 ${
                        isApproved
                          ? 'bg-[#0F1812] text-[#4ADE80] border border-[#4ADE80]/30'
                          : 'studio-gold-cta'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isApproved ? 'Approved' : 'Approve Scene'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => onGoToShots(sc.scene_id)}
                      className="min-h-[44px] sm:min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 studio-gold-cta"
                    >
                      <Video className="w-3.5 h-3.5" />
                      <span>Shots ({shotsCount})</span>
                    </button>

                    <button
                      type="button"
                      aria-label={`Delete ${sc.scene_id}`}
                      onClick={() =>
                        setScenes(scenes.filter((s) => s.scene_id !== sc.scene_id))
                      }
                      className="min-w-[44px] min-h-[44px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-lg text-[#71717A] hover:text-[#FCA5A5] hover:bg-[#1B1114]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {!isEditOpen && (
                  <div className="rounded-lg bg-[#130C08] border border-white/[0.06] px-3.5 py-2.5 text-xs space-y-1">
                    <p className="text-[#D4D4D8] line-clamp-2 leading-relaxed">
                      {sc.action || sc.scene_description || 'No scene action written yet — click Edit Details to add staging.'}
                    </p>
                    <p className="text-[11px] text-[#8E8E98]">
                      Cast: {sc.characters.join(', ') || 'None'} · Tone: {sc.emotional_tone || 'Unspecified'}
                    </p>
                  </div>
                )}

                {isPreviewOpen && (
                  <div className="bg-[#130C08] border border-[#C9A24D]/35 rounded-xl p-4 space-y-2 text-xs">
                    <p className="font-mono font-semibold text-[#E6C775]">
                      {sc.interior_or_exterior}. {sc.location} — {sc.day_or_night}
                    </p>
                    <p className="text-sm text-[#F4F4F5] leading-relaxed font-serif">
                      {sc.action}
                    </p>
                    {sc.dialogue.length > 0 && (
                      <div className="pt-2 border-t border-white/[0.08] space-y-1">
                        {sc.dialogue.map((d, di) => {
                          const sceneCastIds = sc.character_ids ?? project.characters
                            .filter((item) => sc.characters.includes(item.character_name))
                            .map((item) => item.character_id);
                          const speaker = project.characters.find((item) => item.character_id === d.character_id) ??
                            project.characters.find((item) => item.character_name.trim().toLocaleLowerCase() === d.character.trim().toLocaleLowerCase());
                          const speakerId = d.character_id || speaker?.character_id;
                          const speakerInCast = Boolean(speakerId && sceneCastIds.includes(speakerId));
                          return (
                            <div key={di} className="space-y-0.5">
                              <p className="text-[#E4E4E7]">
                                <strong className="text-[#C9A24D]">
                                  {speakerId ? <span className="font-mono text-[10px] text-[#E6C775]">[{speakerId}] </span> : null}
                                  {d.character}:
                                </strong>{' '}
                                {d.line}
                              </p>
                              {!speakerId || !speakerInCast ? (
                                <p className="text-[10px] text-amber-300">
                                  {'Dialogue speaker is ' + (!speakerId ? 'not linked to a canonical Character ID' : 'outside this Scene Cast') + '; assign the matching character before generating video prompts.'}
                                </p>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {isEditOpen && (
                  <div className="space-y-3 pt-1">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-sm">
                  <div className="md:col-span-2">
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Scene Title
                    </label>
                    <input
                      type="text"
                      value={sc.scene_title}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = { ...sc, scene_title: e.target.value };
                        setScenes(next);
                      }}
                      className="w-full min-h-[42px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      INT / EXT
                    </label>
                    <StudioSelect
                      aria-label="INT / EXT"
                      value={sc.interior_or_exterior}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = {
                          ...sc,
                          interior_or_exterior: e.target
                            .value as SceneRecord['interior_or_exterior'],
                        };
                        setScenes(next);
                      }}
                      className="!min-h-[42px]"
                    >
                      <option value="INT">INT</option>
                      <option value="EXT">EXT</option>
                      <option value="INT/EXT">INT/EXT</option>
                    </StudioSelect>
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Day / Night
                    </label>
                    <StudioSelect
                      aria-label="Day / Night"
                      value={sc.day_or_night}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = {
                          ...sc,
                          day_or_night: e.target
                            .value as SceneRecord['day_or_night'],
                        };
                        setScenes(next);
                      }}
                      className="!min-h-[42px]"
                    >
                      <option value="DAY">DAY</option>
                      <option value="NIGHT">NIGHT</option>
                      <option value="DUSK">DUSK</option>
                      <option value="DAWN">DAWN</option>
                    </StudioSelect>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Location
                    </label>
                    <input
                      type="text"
                      value={sc.location}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = { ...sc, location: e.target.value };
                        setScenes(next);
                      }}
                      className="w-full min-h-[42px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Scene Cast · Canonical Character IDs
                    </label>
                    <div className="rounded-lg bg-[#130C08] border border-white/[0.1] p-2.5 space-y-2">
                      {project.characters.length === 0 ? (
                        <p className="text-xs text-[#A1A1AA]">
                          Story Bible ထဲမှာ Character မရှိသေးပါ။ အရင်ဆုံး Character Profile ထည့်ပါ။
                        </p>
                      ) : (
                        project.characters.map((character) => {
                          const selectedIds = sc.character_ids ??
                            project.characters
                              .filter((item) => sc.characters.includes(item.character_name))
                              .map((item) => item.character_id);
                          const checked = selectedIds.includes(character.character_id);
                          return (
                            <label
                              key={character.character_id}
                              className="flex items-center gap-2 min-h-[36px] text-xs text-[#E4E4E7] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  const nextIds = e.target.checked
                                    ? [...selectedIds, character.character_id]
                                    : selectedIds.filter((id) => id !== character.character_id);
                                  const next = [...scenes];
                                  next[idx] = {
                                    ...sc,
                                    character_ids: nextIds,
                                    characters: project.characters
                                      .filter((item) => nextIds.includes(item.character_id))
                                      .map((item) => item.character_name),
                                  };
                                  setScenes(next);
                                }}
                                className="h-4 w-4 accent-[#C9A24D]"
                              />
                              <span className="font-mono text-[#E6C775]">{character.character_id}</span>
                              <span>{character.character_name}</span>
                            </label>
                          );
                        })
                      )}
                    </div>
                    <p className="mt-1 text-[10px] text-[#8E8E98]">
                      ရွေးထားသော ID များကို Scene Cast အဖြစ် သိမ်းဆည်းပြီး Shot များသို့ ဆက်လက်ပို့ပေးမည်။
                    </p>
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Emotional Tone
                    </label>
                    <input
                      type="text"
                      value={sc.emotional_tone}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = { ...sc, emotional_tone: e.target.value };
                        setScenes(next);
                      }}
                      className="w-full min-h-[42px] rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-sm">
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Action
                    </label>
                    <textarea
                      rows={3}
                      value={sc.action}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = { ...sc, action: e.target.value };
                        setScenes(next);
                      }}
                      className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#A1A1AA] mb-1">
                      Scene Description &amp; Dialogue Summary
                    </label>
                    <textarea
                      rows={3}
                      value={sc.scene_description}
                      onChange={(e) => {
                        const next = [...scenes];
                        next[idx] = {
                          ...sc,
                          scene_description: e.target.value,
                        };
                        setScenes(next);
                      }}
                      className="w-full rounded-lg bg-[#130C08] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                    />
                  </div>
                </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
