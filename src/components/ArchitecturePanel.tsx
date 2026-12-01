import React, { useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Compass,
  Eye,
  GitBranch,
  ListOrdered,
  Loader2,
  MapPin,
  Save,
  Users,
} from 'lucide-react';
import type { NovelProject } from '../core/types';
import type { StudioSection } from './DashboardPanel';
import { NovelWorkspaceChrome } from './NovelWorkspaceChrome';
import { StudioCollapsible } from './ui/StudioPrimitives';

interface ArchitecturePanelProps {
  project: NovelProject;
  isBusy: boolean;
  onUpdateProject: (patch: Partial<NovelProject>) => Promise<void | boolean>;
  onApproveArchitecture: (scope: 'story_bible' | 'chapter_outline' | 'all') => Promise<void>;
  onRejectArchitecture: (scope: 'story_bible' | 'chapter_outline', reason: string) => Promise<void>;
  onRebuildArchitecture: (notes: string) => Promise<void>;
  onGoToWriting: () => void;
  onGoToNewStory: () => void;
  onNavigateSection?: (section: StudioSection) => void;
  onDirtyChange?: (dirty: boolean) => void;
}

type ArchTab =
  | 'story_bible'
  | 'characters'
  | 'world'
  | 'threads'
  | 'timeline'
  | 'outline';

export const ArchitecturePanel: React.FC<ArchitecturePanelProps> = ({
  project,
  isBusy,
  onUpdateProject,
  onApproveArchitecture,
  onRejectArchitecture,
  onRebuildArchitecture,
  onGoToWriting,
  onGoToNewStory,
  onNavigateSection,
  onDirtyChange,
}) => {
  const [activeTab, setActiveTab] = useState<ArchTab>('story_bible');
  const [bibleDraft, setBibleDraft] = useState(project.story_bible);
  const [charactersDraft, setCharactersDraft] = useState(project.characters);
  const [outlineDraft, setOutlineDraft] = useState(project.chapter_outline);
  const [rebuildNote, setRebuildNote] = useState('');
  const [showPreviewSummary, setShowPreviewSummary] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [expandedCharIds, setExpandedCharIds] = useState<Record<string, boolean>>({});
  const [expandedOutlineChapterIds, setExpandedOutlineChapterIds] = useState<
    Record<string, boolean>
  >({});

  React.useEffect(() => {
    setBibleDraft(project.story_bible);
    setCharactersDraft(project.characters);
    setOutlineDraft(project.chapter_outline);
  }, [
    project.project.project_id,
    project.story_bible,
    project.characters,
    project.chapter_outline,
  ]);

  const isDirty = React.useMemo(
    () =>
      JSON.stringify({ bibleDraft, charactersDraft, outlineDraft }) !==
        JSON.stringify({
          bibleDraft: project.story_bible,
          charactersDraft: project.characters,
          outlineDraft: project.chapter_outline,
        }) || Boolean(rebuildNote.trim()),
    [
      bibleDraft,
      charactersDraft,
      outlineDraft,
      rebuildNote,
      project.story_bible,
      project.characters,
      project.chapter_outline,
    ]
  );

  React.useEffect(() => {
    onDirtyChange?.(isDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [isDirty, onDirtyChange]);

  const hasArchitecture = Boolean(project.story_bible.premise.trim());

  if (!hasArchitecture) {
    return (
      <div className="space-y-5 pb-14">
        <NovelWorkspaceChrome
          project={project}
          activeStage="architect"
          subtitle="Build Story Bible, World Rules, Character Arcs, Plot Threads, and Chapter Outline."
          onBack={onGoToNewStory}
          backLabel="Story Input"
          onNavigate={onNavigateSection}
        />

        <div className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-8 sm:p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[#291A12] border border-white/[0.08] flex items-center justify-center mx-auto text-[#C9A24D]">
            <Compass className="w-6 h-6" strokeWidth={1.75} />
          </div>
          <h2 className="font-serif text-lg sm:text-xl font-semibold text-[#F4F4F5]">
            Story Architecture မတည်ဆောက်ရသေးပါ
          </h2>
          <p className="text-sm text-[#A1A1AA] max-w-lg mx-auto leading-relaxed">
            Stage 1 &amp; Stage 2 (AI Story Idea Generator နှင့် Story Concept) ကို အတည်ပြုပြီးမှ Stage 3 (Story Bible နှင့် Full Novel Outline) ကို တည်ဆောက်ပါ။
          </p>
          <button
            type="button"
            onClick={onGoToNewStory}
            className="min-h-[44px] px-5 py-2.5 text-xs font-semibold bg-[#C9A24D] hover:bg-[#D8B45F] text-[#130C08] rounded-lg transition-colors"
          >
            Story Idea &amp; Concept သို့သွားမည်
          </button>
        </div>
      </div>
    );
  }

  const handleSaveEdits = async () => {
    const saved = await onUpdateProject({
      story_bible: bibleDraft,
      characters: charactersDraft,
      chapter_outline: outlineDraft,
    });
    if (saved === false) return;
    setSavedMsg('Architecture saved');
    setTimeout(() => setSavedMsg(null), 2500);
  };

  const bibleLabel = project.story_bible.premise.trim() ? 'Generated' : 'Draft';
  const outlineLabel = outlineDraft.length > 0 ? 'Generated' : 'Empty';

  return (
    <div className="space-y-5 pb-14">
      {/* SECTION 1 & SECTION 6: Novel Header + Internal Stage Workspace Nav */}
      <NovelWorkspaceChrome
        project={project}
        activeStage="architect"
        subtitle="Inspect or refine World Building, Character Arcs, Plot Threads, Story Timeline, and Chapter Outlines."
        isDirty={isDirty}
        saveFeedback={savedMsg}
        onBack={onGoToNewStory}
        backLabel="Story Input"
        onNavigate={onNavigateSection}
        rightActions={
          <>
            <button
              type="button"
              onClick={() => setShowPreviewSummary((v) => !v)}
              className="min-h-[44px] px-3.5 py-2 text-xs font-medium text-[#E4E4E7] bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] rounded-lg inline-flex items-center gap-1.5 transition-colors"
            >
              <Eye className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
              <span>{showPreviewSummary ? 'Hide Summary' : 'Preview Summary'}</span>
            </button>

            <button
              type="button"
              onClick={handleSaveEdits}
              disabled={isBusy}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-[#F4F4F5] bg-[#291A12] hover:bg-[#362319] border border-[#C9A24D]/40 rounded-lg inline-flex items-center gap-1.5 transition-colors disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
              <span>Save Edits</span>
            </button>
          </>
        }
      />

      {/* Architecture Summary & Navigation Strip */}
      <section className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs tabular-nums">
            <span>
              Story Bible:{' '}
              <strong className="text-[#4ADE80]">{bibleLabel}</strong>
            </span>
            <span className="text-white/20" aria-hidden="true">
              ·
            </span>
            <span>
              Chapter Outline:{' '}
              <strong className="text-[#4ADE80]">{outlineLabel}</strong>
            </span>
            <span className="text-white/20" aria-hidden="true">
              ·
            </span>
            <span className="text-[#A1A1AA]">
              {charactersDraft.length} Characters · {outlineDraft.length} Chapters ·{' '}
              {project.story_memory.timeline.length} Timeline Events
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onGoToWriting}
              className="min-h-[44px] px-4 py-2 text-xs font-semibold text-[#130C08] bg-[#C9A24D] hover:bg-[#D8B45E] rounded-lg inline-flex items-center gap-1.5"
            >
              <span>Open Manuscript &amp; Full Novel Review</span>
              <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
            </button>
          </div>
        </div>
        <p className="text-[11px] text-[#8E8E98] leading-snug">
          Review and manually approve the Full Story Blueprint (Story Bible, Characters, World, Locations, and Chapter Outlines) to lock canon facts before generating chapters.
        </p>

        {(project.workflow.bible_rejection_reason ||
          project.workflow.outline_rejection_reason) && (
          <div className="p-3 rounded-lg bg-[#1F1215] border border-[#EF4444]/35 text-xs text-[#FCA5A5] flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
            <span>
              {project.workflow.bible_rejection_reason ||
                project.workflow.outline_rejection_reason}
            </span>
          </div>
        )}

        {showPreviewSummary && (
          <div className="p-4 rounded-lg bg-[#130C08] border border-white/[0.08] text-xs space-y-2">
            <p className="font-mono text-[#E6C775] uppercase tracking-wider">
              Architecture Overview
            </p>
            <p className="text-[#F4F4F5] leading-relaxed text-sm">
              {bibleDraft.premise}
            </p>
            <p className="text-[#A1A1AA]">
              Characters:{' '}
              {charactersDraft.map((c) => c.character_name).join(', ') || 'None'} ·
              Chapters:{' '}
              {outlineDraft
                .map((o) => `Ch ${o.chapter_number}: ${o.title}`)
                .join(' | ') || 'None'}
            </p>
          </div>
        )}
      </section>

      {/* SECTION 3: STORY DEVELOPMENT WORKSPACE NAVIGATION */}
      <div
        role="tablist"
        aria-label="Story architecture modules"
        className="flex items-center gap-1.5 p-1.5 bg-[#19100B] border border-white/[0.08] rounded-xl overflow-x-auto no-scrollbar"
      >
        {(
          [
            { id: 'story_bible', label: 'Plot & Story Bible', icon: Compass },
            {
              id: 'characters',
              label: `Characters (${charactersDraft.length})`,
              icon: Users,
            },
            {
              id: 'world',
              label: `World Building (${project.world.locations.length})`,
              icon: MapPin,
            },
            {
              id: 'threads',
              label: `Plot Threads (${project.story_memory.active_plot_threads.length})`,
              icon: GitBranch,
            },
            {
              id: 'timeline',
              label: `Story Timeline (${project.story_memory.timeline.length})`,
              icon: Clock,
            },
            {
              id: 'outline',
              label: `Chapter Development (${outlineDraft.length})`,
              icon: ListOrdered,
            },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-testid={`arch-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[42px] px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 ${
                isActive
                  ? 'bg-[#291A12] text-[#E6C775] border border-[#C9A24D]/45'
                  : 'text-[#A1A1AA] hover:text-[#F4F4F5] border border-transparent'
              }`}
            >
              <Icon className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content: Plot & Story Bible */}
      {activeTab === 'story_bible' && (
        <section className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Premise (ဇာတ်လမ်းအခြေခံအနှစ်ချုပ်)
              </label>
              <textarea
                rows={3}
                value={bibleDraft.premise}
                onChange={(e) =>
                  setBibleDraft({ ...bibleDraft, premise: e.target.value })
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Central Conflict (ပင်မပဋိပက္ခ)
              </label>
              <textarea
                rows={2}
                value={bibleDraft.central_conflict}
                onChange={(e) =>
                  setBibleDraft({
                    ...bibleDraft,
                    central_conflict: e.target.value,
                  })
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Planned Ending (ရည်မှန်းထားသော ဇာတ်သိမ်း)
              </label>
              <textarea
                rows={2}
                value={bibleDraft.planned_ending}
                onChange={(e) =>
                  setBibleDraft({
                    ...bibleDraft,
                    planned_ending: e.target.value,
                  })
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Tone (ဇာတ်လမ်းရသ)
              </label>
              <input
                type="text"
                value={bibleDraft.tone}
                onChange={(e) =>
                  setBibleDraft({ ...bibleDraft, tone: e.target.value })
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#A1A1AA] mb-1.5">
                Point of View &amp; Writing Style
              </label>
              <input
                type="text"
                value={`${bibleDraft.point_of_view} · ${bibleDraft.writing_style}`}
                onChange={(e) =>
                  setBibleDraft({
                    ...bibleDraft,
                    point_of_view: e.target.value,
                  })
                }
                className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
              />
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.07] grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 bg-[#130C08] border border-white/[0.07] rounded-lg space-y-1.5">
              <p className="text-xs font-semibold text-[#E6C775]">
                01. Beginning Arc (အစပျိုးပိုင်း)
              </p>
              <p className="text-sm text-[#E4E4E7] leading-relaxed">
                {bibleDraft.beginning_arc}
              </p>
            </div>
            <div className="p-4 bg-[#130C08] border border-white/[0.07] rounded-lg space-y-1.5">
              <p className="text-xs font-semibold text-[#E6C775]">
                02. Development Arc (တိုးတက်ဖြစ်ပေါ်ပိုင်း)
              </p>
              <p className="text-sm text-[#E4E4E7] leading-relaxed">
                {bibleDraft.development_arc}
              </p>
            </div>
            <div className="p-4 bg-[#130C08] border border-white/[0.07] rounded-lg space-y-1.5">
              <p className="text-xs font-semibold text-[#E6C775]">
                03. Climax Arc (အထွတ်အထိပ်ပိုင်း)
              </p>
              <p className="text-sm text-[#E4E4E7] leading-relaxed">
                {bibleDraft.climax_arc}
              </p>
            </div>
          </div>

          {bibleDraft.major_revelations.length > 0 && (
            <div className="pt-4 border-t border-white/[0.07] space-y-2">
              <h3 className="text-xs font-semibold text-[#E6C775]">
                Major Revelations &amp; Turning Points (စောစီးစွာ မဖွင့်ဟရမည့် လျှို့ဝှက်ချက်များ)
              </h3>
              <ul className="space-y-1.5 text-sm text-[#E4E4E7]">
                {bibleDraft.major_revelations.map((rev, i) => (
                  <li key={i}>
                    {i + 1}. {rev}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Tab Content: Characters */}
      {activeTab === 'characters' && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {charactersDraft.map((char, idx) => {
            const isExpanded = Boolean(expandedCharIds[char.character_id]);
            return (
              <div
                key={char.character_id}
                className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 space-y-3.5"
              >
                <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] pb-3">
                  <div>
                    <span className="text-xs font-mono text-[#E6C775]">
                      {char.character_id}
                    </span>
                    <h3 className="font-serif text-base font-semibold text-[#F4F4F5]">
                      {char.character_name}
                    </h3>
                    <p className="text-xs text-[#A1A1AA] mt-0.5">
                      {char.identity.role} · အသက် {char.identity.age ?? 'unknown'}
                    </p>
                  </div>
                  <span className="text-xs text-[#8E8E98] text-right">
                    {char.current_state.location_name || 'Location Unassigned'}
                  </span>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#A1A1AA] mb-1">
                    ဇာတ်ကောင်ရည်မှန်းချက် (Arc Goal - Editable)
                  </label>
                  <input
                    type="text"
                    value={char.identity.arc_goal}
                    onChange={(e) => {
                      const updated = [...charactersDraft];
                      updated[idx] = {
                        ...updated[idx],
                        identity: {
                          ...updated[idx].identity,
                          arc_goal: e.target.value,
                        },
                      };
                      setCharactersDraft(updated);
                    }}
                    className="w-full rounded-lg border border-white/[0.1] bg-[#130C08] px-3 py-2 text-xs text-[#F4F4F5] focus:outline-none focus:border-[#C9A24D]"
                  />
                </div>

                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() =>
                    setExpandedCharIds((prev) => ({
                      ...prev,
                      [char.character_id]: !prev[char.character_id],
                    }))
                  }
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#130C08] hover:bg-[#291A12] border border-white/[0.08] flex items-center justify-between gap-2 text-xs font-medium text-[#E6C775] transition-colors"
                >
                  <span>Appearance, Speech, Backstory &amp; Clothing</span>
                  {isExpanded ? (
                    <ChevronDown className="w-4 h-4 shrink-0" />
                  ) : (
                    <ChevronRight className="w-4 h-4 shrink-0" />
                  )}
                </button>

                {isExpanded && (
                  <div className="space-y-2.5 text-sm pt-1">
                    <div>
                      <span className="text-xs font-medium text-[#A1A1AA]">
                        ပြင်ပသွင်ပြင် (Appearance):
                      </span>
                      <p className="text-[#E4E4E7] mt-0.5">
                        {char.identity.appearance}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-[#A1A1AA]">
                        စရိုက်လက္ခဏာ (Personality):
                      </span>
                      <p className="text-[#E4E4E7] mt-0.5">
                        {char.identity.personality}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-[#A1A1AA]">
                        စကားပြောဟန် (Speech Pattern):
                      </span>
                      <p className="text-[#E4E4E7] mt-0.5">
                        {char.identity.speech_pattern}
                      </p>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-[#A1A1AA]">
                        နောက်ခံသမိုင်း (Backstory):
                      </span>
                      <p className="text-[#E4E4E7] mt-0.5">
                        {char.identity.backstory}
                      </p>
                    </div>
                    <div className="pt-2 border-t border-white/[0.07] grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      <div>
                        <span className="text-[#A1A1AA]">ဝတ်စုံ:</span>{' '}
                        <span className="text-[#F4F4F5]">
                          {char.current_state.clothing}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#A1A1AA]">ပစ္စည်းများ:</span>{' '}
                        <span className="text-[#F4F4F5]">
                          {char.current_state.possessions.join(', ') || 'မရှိ'}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      {/* Tab Content: World Building */}
      {activeTab === 'world' && (
        <section className="space-y-4">
          <div className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <h3 className="text-xs font-semibold text-[#E6C775]">
                Era &amp; Geography
              </h3>
              <p className="text-sm text-[#F4F4F5] mt-1 leading-relaxed">
                {project.world.era_and_geography || 'Not specified'}
              </p>
            </div>
            <div>
              <h3 className="text-xs font-semibold text-[#E6C775]">
                Social &amp; Cultural Context
              </h3>
              <p className="text-sm text-[#F4F4F5] mt-1 leading-relaxed">
                {project.world.social_context || 'Not specified'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-4">
              <h3 className="font-serif text-base font-semibold text-[#F4F4F5]">
                World Rules (ကမ္ဘာ့စည်းမျဉ်းများ)
              </h3>
              <div className="space-y-3">
                {project.world.rules.map((rule) => (
                  <div
                    key={rule.rule_id}
                    className="pb-3 border-b border-white/[0.07] last:border-0"
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-[#F4F4F5]">
                        {rule.title}
                      </span>
                      <span className="font-mono text-[#E6C775] shrink-0">
                        {rule.rule_id} · {rule.scope}
                      </span>
                    </div>
                    <p className="text-sm text-[#A1A1AA] mt-1">
                      {rule.description}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-4">
              <h3 className="font-serif text-base font-semibold text-[#F4F4F5]">
                Location Bible (တည်နေရာများ)
              </h3>
              <div className="space-y-3">
                {project.world.locations.map((loc) => (
                  <div
                    key={loc.location_id}
                    className="pb-3 border-b border-white/[0.07] last:border-0"
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-semibold text-[#F4F4F5]">
                        {loc.name}
                      </span>
                      <span className="font-mono text-[#E6C775] shrink-0">
                        {loc.location_id}
                      </span>
                    </div>
                    <p className="text-sm text-[#E4E4E7] mt-1">
                      {loc.visual_details}
                    </p>
                    <p className="text-xs text-[#A1A1AA] mt-1">
                      လေထု: {loc.atmosphere} · အရေးပါမှု:{' '}
                      {loc.story_significance}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Tab Content: Plot Threads */}
      {activeTab === 'threads' && (
        <section className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
            <h3 className="font-serif text-base font-semibold text-[#F4F4F5]">
              Plot Thread Registry (ဇာတ်လမ်းလျှို့ဝှက်ချက်နှင့် ကြိုးမျှင်များ)
            </h3>
            <span className="text-xs text-[#A1A1AA] tabular-nums">
              {project.story_memory.active_plot_threads.length} Active ·{' '}
              {project.story_memory.resolved_plot_threads.length} Resolved
            </span>
          </div>

          {project.story_memory.active_plot_threads.length === 0 ? (
            <p className="text-sm text-[#8E8E98] py-4">
              No active plot threads recorded yet.
            </p>
          ) : (
            <div className="space-y-3">
              {project.story_memory.active_plot_threads.map((thread) => (
                <div
                  key={thread.thread_id}
                  className="p-4 bg-[#130C08] border border-white/[0.07] rounded-lg space-y-1.5"
                >
                  <div className="flex items-center justify-between text-xs gap-2">
                    <span className="font-semibold text-[#F4F4F5]">
                      {thread.title}
                    </span>
                    <span className="font-mono text-[#E6C775] shrink-0">
                      {thread.thread_id} · {thread.status}
                    </span>
                  </div>
                  <p className="text-sm text-[#E4E4E7]">{thread.description}</p>
                  <p className="text-xs text-[#A1A1AA]">
                    Planned Resolution: {thread.planned_resolution || 'TBD'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab Content: Story Timeline */}
      {activeTab === 'timeline' && (
        <section
          data-testid="arch-timeline-panel"
          className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3">
            <div>
              <h3 className="font-serif text-base font-semibold text-[#F4F4F5]">
                Story Timeline &amp; Narrative Chronology
              </h3>
              <p className="text-xs text-[#A1A1AA] mt-0.5">
                Committed canon timeline events recorded across approved chapters and story memory.
              </p>
            </div>
            <span className="text-xs font-mono text-[#E6C775] tabular-nums">
              {project.story_memory.timeline.length} Committed Events
            </span>
          </div>

          {project.story_memory.timeline.length === 0 ? (
            <div className="rounded-lg bg-[#130C08] border border-white/[0.07] p-5 text-sm text-[#A1A1AA] space-y-1.5">
              <p className="font-medium text-[#F4F4F5]">
                No committed timeline events yet.
              </p>
              <p className="text-xs text-[#8E8E98]">
                Timeline events are committed atomically to Story Memory when generated chapter parts are approved.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {project.story_memory.timeline.map((evt, idx) => (
                <div
                  key={evt.event_id}
                  className="p-4 bg-[#130C08] border border-white/[0.07] rounded-lg flex items-start gap-3.5"
                >
                  <span className="text-xs font-mono text-[#C9A24D] shrink-0 pt-0.5 tabular-nums">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-medium text-[#E6C775]">
                        {evt.story_time || 'Chronological Event'}
                      </span>
                      <span className="font-mono text-[#8E8E98]">
                        {evt.event_id}
                        {evt.chapter_id ? ` · ${evt.chapter_id}` : ''}
                        {evt.part_id ? ` / ${evt.part_id}` : ''}
                      </span>
                    </div>
                    <p className="text-sm text-[#F4F4F5] leading-relaxed">
                      {evt.event_description}
                    </p>
                    {evt.involved_characters.length > 0 && (
                      <p className="text-xs text-[#A1A1AA]">
                        Characters: {evt.involved_characters.join(', ')}
                      </p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Tab Content: Chapter Outline */}
      {activeTab === 'outline' && (
        <section className="space-y-4">
          {outlineDraft.map((ch, chIdx) => {
            const partsOpen = Boolean(expandedOutlineChapterIds[ch.chapter_id]);
            return (
              <div
                key={ch.chapter_id}
                className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-3">
                  <div className="flex-1 min-w-[200px]">
                    <span className="text-xs font-mono text-[#E6C775] tabular-nums">
                      {ch.chapter_id} · Chapter {ch.chapter_number}
                    </span>
                    <input
                      type="text"
                      value={ch.title}
                      onChange={(e) => {
                        const updated = [...outlineDraft];
                        updated[chIdx] = {
                          ...updated[chIdx],
                          title: e.target.value,
                        };
                        setOutlineDraft(updated);
                      }}
                      className="block w-full font-serif text-base font-semibold text-[#F4F4F5] bg-transparent focus:outline-none focus:underline mt-0.5"
                    />
                  </div>
                  <div className="text-xs text-[#A1A1AA] tabular-nums">
                    {ch.planned_parts.length} Planned Parts · {ch.approval_status}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                  <div>
                    <span className="text-xs font-medium text-[#A1A1AA]">
                      Chapter Objective:
                    </span>
                    <p className="text-[#E4E4E7] mt-0.5">{ch.objective}</p>
                  </div>
                  <div>
                    <span className="text-xs font-medium text-[#A1A1AA]">
                      Key Turning Point:
                    </span>
                    <p className="text-[#E4E4E7] mt-0.5">{ch.key_turning_point}</p>
                  </div>
                </div>

                <div className="pt-2 border-t border-white/[0.07] space-y-3">
                  <button
                    type="button"
                    aria-expanded={partsOpen}
                    onClick={() =>
                      setExpandedOutlineChapterIds((prev) => ({
                        ...prev,
                        [ch.chapter_id]: !prev[ch.chapter_id],
                      }))
                    }
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#130C08] hover:bg-[#291A12] border border-white/[0.08] flex items-center justify-between gap-2 text-xs font-semibold text-[#E6C775] transition-colors"
                  >
                    <span>Planned Narrative Parts ({ch.planned_parts.length})</span>
                    {partsOpen ? (
                      <ChevronDown className="w-4 h-4 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    )}
                  </button>

                  {partsOpen && (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                      {ch.planned_parts.map((part) => (
                        <div
                          key={part.part_number}
                          className="p-3.5 bg-[#130C08] border border-white/[0.07] rounded-lg space-y-1"
                        >
                          <div className="flex items-center justify-between text-xs tabular-nums">
                            <span className="font-semibold text-[#F4F4F5]">
                              Part {part.part_number}: {part.title}
                            </span>
                          </div>
                          <p className="text-xs text-[#A1A1AA] leading-relaxed">
                            {part.narrative_objective}
                          </p>
                          <p className="text-xs text-[#71717A]">
                            {part.expected_characters.join(', ')}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </section>
      )}

      {/* Rebuild Architecture Bar (Collapsible so users don't accidentally overwrite edits) */}
      <StudioCollapsible
        testId="rebuild-architecture-collapsible"
        toggleTestId="rebuild-architecture-toggle"
        title="Rebuild Story Architecture"
        summaryText="Regenerate Story Bible & Outline with new creative notes"
        variant="surface"
        defaultOpen={false}
      >
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 pt-1">
          <input
            type="text"
            value={rebuildNote}
            onChange={(e) => setRebuildNote(e.target.value)}
            placeholder="Story Architecture ကို ပြန်လည်တည်ဆောက်လိုပါက ပြင်ဆင်လိုသည့် ညွှန်ကြားချက် ရေးပါ..."
            className="flex-1 min-w-0 rounded-lg border border-white/[0.1] bg-[#130C08] px-3.5 py-2.5 text-sm text-[#F4F4F5] placeholder-[#71717A] focus:outline-none focus:border-[#C9A24D]"
          />
          <button
            type="button"
            onClick={() => onRebuildArchitecture(rebuildNote)}
            disabled={isBusy}
            className="min-h-[44px] px-4 py-2 text-xs font-medium text-[#F4F4F5] bg-[#291A12] hover:bg-[#362319] border border-white/[0.1] rounded-lg transition-colors whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Rebuild Architecture</span>
          </button>
        </div>
      </StudioCollapsible>
    </div>
  );
};
