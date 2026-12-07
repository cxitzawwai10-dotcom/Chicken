import React, { useState } from 'react';
import {
  CheckCircle2,
  Clapperboard,
  Edit3,
  Eye,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Sparkles,
} from 'lucide-react';
import { canConvertChapterToScreenplay } from '../core/studioEngine';
import { validateApprovedNovelSnapshotForProcess02 } from '../core/twoStageProcess';
import type { NovelProject, SceneRecord } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { ProductionWorkspaceChrome } from './ProductionWorkspaceChrome';
import { StageStatusBadge } from './StageStatusBadge';

interface ScreenplayPanelProps {
  project: NovelProject;
  isBusy: boolean;
  onConvertChapterToScreenplay: (chapterId: string) => Promise<void>;
  onScreenplayAction: (
    chapterId: string,
    action: 'APPROVE' | 'REJECT',
    reason?: string
  ) => Promise<void>;
  onApproveScene: (sceneId: string) => Promise<void>;
  onSceneAction: (
    sceneId: string,
    action: 'APPROVE' | 'REJECT' | 'REGENERATE'
  ) => Promise<void>;
  onUpdateProject: (patch: Partial<NovelProject>) => Promise<void | boolean>;
  onStartProcess02?: (chapterId: string) => Promise<void>;
  onGoToScenes: () => void;
  onGoToNovel: () => void;
  onGoToSettings?: () => void;
  onBack?: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export const ScreenplayPanel: React.FC<ScreenplayPanelProps> = ({
  project,
  isBusy,
  onConvertChapterToScreenplay,
  onScreenplayAction,
  onSceneAction,
  onUpdateProject,
  onStartProcess02,
  onGoToScenes,
  onGoToNovel,
  onGoToSettings,
  onBack,
  onNavigateSection,
  onDirtyChange,
}) => {
  const snapshotCheck = validateApprovedNovelSnapshotForProcess02(project);
  const isStandaloneSnapshot =
    project.process_architecture?.process_02_entry_mode ===
      'standalone_import' && snapshotCheck.valid;

  const selectableChapters = React.useMemo(() => {
    if (isStandaloneSnapshot && snapshotCheck.valid) {
      return snapshotCheck.snapshot.chapters.map((ch) => ({
        chapter_id: ch.chapter_id,
        chapter_number: ch.chapter_number,
        title: ch.title,
        approval_status: 'approved' as const,
      }));
    }
    return project.chapters;
  }, [isStandaloneSnapshot, snapshotCheck, project.chapters]);

  const firstEligibleChapter = React.useMemo(
    () =>
      selectableChapters.find(
        (c) => canConvertChapterToScreenplay(project, c.chapter_id).allowed
      ) ?? selectableChapters[0],
    [selectableChapters, project]
  );

  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    firstEligibleChapter?.chapter_id || 'CH_001'
  );
  const [showPreview, setShowPreview] = useState(false);
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [actionDraft, setActionDraft] = useState('');
  const [dialogueDraft, setDialogueDraft] = useState('');
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  React.useEffect(() => {
    if (selectableChapters.length === 0) return;
    const currentStillExists = selectableChapters.some(
      (c) => c.chapter_id === selectedChapterId
    );
    const currentAllowed =
      currentStillExists &&
      canConvertChapterToScreenplay(project, selectedChapterId).allowed;
    if (!currentStillExists || (!currentAllowed && firstEligibleChapter)) {
      const nextId = (firstEligibleChapter ?? selectableChapters[0]).chapter_id;
      if (nextId !== selectedChapterId) {
        setSelectedChapterId(nextId);
      }
    }
  }, [selectableChapters, selectedChapterId, firstEligibleChapter, project]);

  React.useEffect(() => {
    onDirtyChange?.(editingSceneId !== null);
  }, [editingSceneId, onDirtyChange]);

  const selectedChapter = selectableChapters.find(
    (c) => c.chapter_id === selectedChapterId
  );
  const process02Unlocked = snapshotCheck.valid || isStandaloneSnapshot;

  const gate = selectedChapter
    ? canConvertChapterToScreenplay(project, selectedChapter.chapter_id)
    : { allowed: false, reason: 'No approved chapters available yet.' };

  const chapterScenes: SceneRecord[] = project.scenes.filter(
    (s) => s.source_chapter_id === selectedChapterId
  );

  const beginEditScene = (sc: SceneRecord) => {
    setEditingSceneId(sc.scene_id);
    setActionDraft(sc.action);
    setDialogueDraft(
      sc.dialogue
        .map(
          (d) =>
            `${d.character}${d.parenthetical ? ` (${d.parenthetical})` : ''}: ${
              d.line
            }`
        )
        .join('\n')
    );
  };

  const saveEditedScene = async (sceneId: string) => {
    const parsedDialogue = dialogueDraft
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const colonIdx = line.indexOf(':');
        if (colonIdx < 0) return { character: 'CHARACTER', line };
        const left = line.slice(0, colonIdx).trim();
        const text = line.slice(colonIdx + 1).trim();
        const parenMatch = left.match(/^(.*?)\s*\((.*?)\)$/);
        if (parenMatch) {
          return {
            character: parenMatch[1].trim(),
            parenthetical: parenMatch[2].trim(),
            line: text,
          };
        }
        return { character: left, line: text };
      });

    const updatedScenes = project.scenes.map((sc) =>
      sc.scene_id === sceneId
        ? {
            ...sc,
            action: actionDraft,
            dialogue: parsedDialogue,
            approval_status: 'pending_user_approval' as const,
            source_tag: 'USER INPUT' as const,
          }
        : sc
    );
    const saved = await onUpdateProject({ scenes: updatedScenes });
    if (saved === false) return;
    setEditingSceneId(null);
    setSaveFeedback('Screenplay edits saved');
    setTimeout(() => setSaveFeedback(null), 2500);
  };

  return (
    <div data-testid="screenplay-workspace" className="space-y-4 sm:space-y-5 pb-12">
      <ProductionWorkspaceChrome
        project={project}
        activeStage="screenplay"
        subtitle="Stage 7–8 adaptation: convert approved novel chapters into formatted screenplay scenes and dialogue."
        isDirty={editingSceneId !== null}
        saveFeedback={saveFeedback}
        onBack={onBack}
        backLabel="Production"
        onNavigate={onNavigateSection}
        rightActions={
          <button
            type="button"
            onClick={onGoToScenes}
            className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg whitespace-nowrap transition-colors"
          >
            Scene Studio ({project.scenes.length})
          </button>
        }
      />

      {!process02Unlocked ? (
        <section className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-6 sm:p-10 text-center space-y-4">
          <Lock className="w-9 h-9 text-[#C9A24D] mx-auto" />
          <h2 className="font-serif text-lg sm:text-xl font-semibold text-[#F4F4F5]">
            Screenplay Conversion Locked
          </h2>
          <p className="text-xs sm:text-sm text-[#A1A1AA] max-w-xl mx-auto leading-relaxed">
            {gate.reason ||
              'Approve at least one chapter in Novel Studio (or import an approved manuscript) before converting a chapter into a screenplay.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={onGoToNovel}
              className="min-h-[44px] px-5 py-2.5 text-xs font-semibold studio-gold-cta rounded-lg"
            >
              Go to Novel Studio (Approve Chapters)
            </button>
            {onGoToSettings && (
              <button
                type="button"
                onClick={onGoToSettings}
                className="min-h-[44px] px-4 py-2.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg"
              >
                Import Approved Novel (Settings)
              </button>
            )}
          </div>
        </section>
      ) : (
        <>
          {project.workflow.screenplay_rejection_reason && (
            <div className="bg-[#171014] border border-[#EF4444]/40 rounded-xl px-4 py-3 text-xs text-[#FCA5A5]">
              Screenplay Revision Requested:{' '}
              {project.workflow.screenplay_rejection_reason}
            </div>
          )}

          {/* AI Generation & Chapter Controls */}
          <section className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              {/* Mobile-scrollable chapter selector */}
              <div className="overflow-x-auto no-scrollbar -mx-1 px-1">
                <div className="flex items-center gap-2 w-max">
                  {selectableChapters.map((ch) => {
                    const isActive = ch.chapter_id === selectedChapterId;
                    const chGate = canConvertChapterToScreenplay(project, ch.chapter_id);
                    const chScenesCount = project.scenes.filter(
                      (s) => s.source_chapter_id === ch.chapter_id
                    ).length;
                    return (
                      <button
                        key={ch.chapter_id}
                        type="button"
                        onClick={() => setSelectedChapterId(ch.chapter_id)}
                        className={`min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0 ${
                          isActive
                            ? 'bg-[#291A12] text-[#F4F4F5] border-[#C9A24D] font-semibold'
                            : chGate.allowed
                            ? 'bg-[#130C08] text-[#A1A1AA] border-white/[0.08] hover:text-[#F4F4F5]'
                            : 'bg-[#130C08]/60 text-[#71717A] border-white/[0.05]'
                        }`}
                      >
                        {chGate.allowed ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80]" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-[#71717A]" />
                        )}
                        <span>
                          Ch {ch.chapter_number} ·{' '}
                          {!chGate.allowed
                            ? 'Unapproved'
                            : chScenesCount > 0
                            ? `${chScenesCount} sc`
                            : 'Ready'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {selectedChapter && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {onStartProcess02 && (
                    <button
                      type="button"
                      data-testid="screenplay-start-process-02-btn"
                      onClick={() =>
                        void onStartProcess02(selectedChapter.chapter_id)
                      }
                      disabled={isBusy || !gate.allowed}
                      className="min-h-[44px] px-4 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#E6C775] border border-[#C9A24D]/40 rounded-lg inline-flex items-center gap-2 disabled:opacity-40"
                    >
                      <Clapperboard className="w-4 h-4" />
                      <span>
                        Generate Ch {selectedChapter.chapter_number} Final Output
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onConvertChapterToScreenplay(selectedChapter.chapter_id)
                    }
                    disabled={isBusy || !gate.allowed}
                    className="min-h-[44px] px-4 py-2 text-xs font-semibold studio-gold-cta rounded-lg inline-flex items-center gap-2 disabled:opacity-40"
                  >
                    {isBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                    <span>
                      {chapterScenes.length > 0
                        ? 'Regenerate Screenplay'
                        : 'Generate Screenplay'}
                    </span>
                  </button>
                </div>
              )}
            </div>
            {selectedChapter && !gate.allowed && gate.reason && (
              <p className="text-xs text-[#F59E0B]">{gate.reason}</p>
            )}

            {selectedChapter && chapterScenes.length > 0 && (
              <div className="pt-3 border-t border-white/[0.07] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPreview((p) => !p)}
                      className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#C9A24D]" />
                      <span>
                        {showPreview ? 'Hide Script Preview' : 'Preview Full Script'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onScreenplayAction(
                          selectedChapter.chapter_id,
                          'REJECT',
                          'Author requested screenplay dialogue & pacing adjustments.'
                        )
                      }
                      disabled={isBusy}
                      className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#D4D4D8] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Flag Revision</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={onGoToScenes}
                      className="min-h-[44px] sm:min-h-[40px] px-3.5 py-2 text-xs font-semibold studio-gold-cta rounded-lg whitespace-nowrap"
                    >
                      Open Scene Studio
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#8E8E98]">
                  Edit or regenerate scene actions below if needed, or jump directly to Scene Studio &amp; Shot Design. No second approval is required.
                </p>
              </div>
            )}
          </section>

          {/* Script Preview Drawer */}
          {showPreview && chapterScenes.length > 0 && (
            <section className="bg-[#130C08] border border-[#C9A24D]/35 rounded-xl p-5 sm:p-6 space-y-5 font-mono text-xs text-[#E4E4E7]">
              <div className="flex items-center justify-between border-b border-white/[0.08] pb-2.5">
                <span className="font-semibold text-[#E6C775]">
                  FORMATTED SCRIPT · CHAPTER {selectedChapter?.chapter_number}
                </span>
                <span className="text-[11px] text-[#8E8E98]">
                  {chapterScenes.length} Scene(s)
                </span>
              </div>
              {chapterScenes.map((sc) => (
                <div
                  key={sc.scene_id}
                  className="space-y-2 pb-4 border-b border-white/[0.06] last:border-b-0"
                >
                  <p className="font-semibold text-[#F4F4F5]">
                    {sc.scene_number}. {sc.interior_or_exterior}. {sc.location} —{' '}
                    {sc.day_or_night}
                  </p>
                  <p className="font-sans text-sm text-[#D4D4D8] leading-relaxed">
                    {sc.action}
                  </p>
                  {sc.dialogue.map((d, idx) => (
                    <div key={idx} className="pl-5 space-y-0.5">
                      <p className="text-[#C9A24D] font-semibold">{d.character}</p>
                      {d.parenthetical && (
                        <p className="italic text-[#A1A1AA]">
                          ({d.parenthetical})
                        </p>
                      )}
                      <p className="font-sans text-sm text-[#F4F4F5]">{d.line}</p>
                    </div>
                  ))}
                </div>
              ))}
            </section>
          )}

          {/* Screenplay Pages */}
          {chapterScenes.length === 0 ? (
            <div className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-10 text-center space-y-2.5">
              <Clapperboard className="w-8 h-8 text-[#71717A] mx-auto" />
              <p className="text-xs sm:text-sm text-[#A1A1AA]">
                ဤအခန်းအတွက် Screenplay Scenes မပြောင်းလဲရသေးပါ။ အထက်ပါ Generate
                Screenplay ခလုတ်ကို နှိပ်ပါ။
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {chapterScenes.map((sc) => {
                const isEditing = editingSceneId === sc.scene_id;
                return (
                  <article
                    key={sc.scene_id}
                    className="bg-[#1C120D] border border-white/[0.08] rounded-xl p-4 sm:p-6 space-y-4"
                  >
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-white/[0.07] pb-3.5">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-mono text-xs sm:text-sm font-semibold text-[#E6C775]">
                            {sc.scene_id} · {sc.interior_or_exterior}.{' '}
                            {sc.location} — {sc.day_or_night}
                          </p>
                          <StageStatusBadge
                            status={sc.approval_status}
                            showDemoTag={false}
                          />
                        </div>
                        <p className="text-xs text-[#A1A1AA]">
                          {sc.scene_title} · Tone: {sc.emotional_tone}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            isEditing
                              ? setEditingSceneId(null)
                              : beginEditScene(sc)
                          }
                          className="min-h-[44px] sm:min-h-[40px] px-3 py-1.5 text-xs font-medium bg-[#291A12] hover:bg-[#362319] text-[#F4F4F5] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5"
                        >
                          <Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" />
                          <span>{isEditing ? 'Cancel Edit' : 'Edit'}</span>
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
                      </div>
                    </div>

                    {isEditing ? (
                      <div className="space-y-3 bg-[#130C08] border border-white/[0.08] rounded-xl p-4">
                        <div>
                          <label className="block text-xs text-[#A1A1AA] mb-1">
                            Scene Action
                          </label>
                          <textarea
                            rows={3}
                            value={actionDraft}
                            onChange={(e) => setActionDraft(e.target.value)}
                            className="w-full rounded-lg bg-[#1C120D] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                          />
                        </div>
                        <div>
                          <label className="block text-xs text-[#A1A1AA] mb-1">
                            Dialogue Lines (Format: Character (parenthetical): Line)
                          </label>
                          <textarea
                            rows={4}
                            value={dialogueDraft}
                            onChange={(e) => setDialogueDraft(e.target.value)}
                            className="w-full rounded-lg bg-[#1C120D] border border-white/[0.1] focus:border-[#C9A24D] px-3 py-2 text-sm text-[#F4F4F5] outline-none"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => void saveEditedScene(sc.scene_id)}
                          disabled={isBusy}
                          className="min-h-[42px] px-4 py-2 text-xs font-semibold studio-gold-cta rounded-lg inline-flex items-center gap-1.5"
                        >
                          <Save className="w-3.5 h-3.5" />
                          <span>Save Screenplay Edits</span>
                        </button>
                      </div>
                    ) : (
                      <>
                        <p className="text-sm text-[#E4E4E7] leading-relaxed font-serif">
                          {sc.action}
                        </p>

                        {sc.dialogue.length > 0 && (
                          <div className="max-w-xl mx-auto space-y-4 py-3 border-y border-white/[0.07]">
                            {sc.dialogue.map((d, idx) => (
                              <div key={idx} className="text-center space-y-1">
                                <p className="text-xs font-semibold tracking-wider text-[#E6C775]">
                                  {d.character}
                                </p>
                                {d.parenthetical && (
                                  <p className="text-xs italic text-[#A1A1AA]">
                                    ({d.parenthetical})
                                  </p>
                                )}
                                <p className="text-sm leading-relaxed text-[#F4F4F5] font-serif">
                                  {d.line}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    <p className="text-xs text-[#8E8E98]">
                      Characters: {sc.characters.join(', ') || 'None'} ·{' '}
                      {sc.scene_description}
                    </p>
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
