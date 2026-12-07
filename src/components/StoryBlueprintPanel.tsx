import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  CheckCircle2,
  Compass,
  Globe2,
  ListTree,
  Lock,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { resolveApprovedBlueprintVersion } from '../core/blueprintHash';
import {
  buildStoryBlueprintDraft,
  createEmptyBlueprintCharacterDraft,
  createEmptyBlueprintLocationDraft,
  createEmptyBlueprintObjectDraft,
  createEmptyBlueprintRuleDraft,
  resolveStoryBlueprintGateState,
  validateStoryBlueprintDraft,
  type StoryBlueprintCharacterDraft,
  type StoryBlueprintDraft,
  type StoryBlueprintLocationDraft,
  type StoryBlueprintObjectDraft,
  type StoryBlueprintRuleDraft,
} from '../core/storyBlueprintDraft';
import type { NovelProject } from '../core/types';
import {
  StudioButton,
  StudioCard,
  StudioInput,
  StudioNotice,
  StudioTextarea,
} from './ui/StudioPrimitives';

type BlueprintTabId = 'bible' | 'characters' | 'world' | 'chapters';

interface StoryBlueprintPanelProps {
  project: NovelProject;
  isBusy: boolean;
  isGeneratingBlueprint?: boolean;
  onSaveBlueprintDraft: (draft: StoryBlueprintDraft) => Promise<boolean | void>;
  onAiGenerateBlueprint: (currentDraft: StoryBlueprintDraft) => Promise<void>;
  onApproveAndStart02: (draft: StoryBlueprintDraft) => Promise<boolean | void>;
  onRejectBlueprint?: (reason?: string) => Promise<void>;
  onBackToOutline?: (draft: StoryBlueprintDraft) => Promise<boolean | void>;
  onDirtyChange?: (dirty: boolean) => void;
}

export const StoryBlueprintPanel: React.FC<StoryBlueprintPanelProps> = ({
  project,
  isBusy,
  isGeneratingBlueprint = false,
  onSaveBlueprintDraft,
  onAiGenerateBlueprint,
  onApproveAndStart02,
  onRejectBlueprint,
  onDirtyChange,
}) => {
  const [activeTab, setActiveTab] = useState<BlueprintTabId>('bible');
  const [draft, setDraft] = useState<StoryBlueprintDraft>(() =>
    buildStoryBlueprintDraft(project)
  );
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const blueprintGate = useMemo(() => resolveStoryBlueprintGateState(project), [project]);
  const isLockedBeforeAiGenerate = blueprintGate.isLockedBeforeAiGenerate;

  const projectSyncKey = useMemo(
    () =>
      [
        project.project.project_id,
        project.project.updated_at,
        project.story_blueprint?.current_version_number ?? 0,
        project.story_blueprint?.approved_version_id ?? '',
        project.story_blueprint?.migration_review_required ? '1' : '0',
        project.story_blueprint?.status ?? 'none',
        blueprintGate.isUnlocked ? '1' : '0',
        project.characters.length,
        project.world.locations.length,
        project.chapter_outline.length,
      ].join('|'),
    [
      project.project.project_id,
      project.project.updated_at,
      project.story_blueprint?.current_version_number,
      project.story_blueprint?.approved_version_id,
      project.story_blueprint?.migration_review_required,
      project.story_blueprint?.status,
      blueprintGate.isUnlocked,
      project.characters.length,
      project.world.locations.length,
      project.chapter_outline.length,
    ]
  );

  useEffect(() => {
    setDraft(buildStoryBlueprintDraft(project));
    setValidationErrors([]);
    onDirtyChange?.(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectSyncKey]);

  const updateDraft = (updater: (prev: StoryBlueprintDraft) => StoryBlueprintDraft) => {
    setValidationErrors([]);
    setSavedNotice(null);
    setDraft((prev) => updater(prev));
    onDirtyChange?.(true);
  };

  const chapterOutlines =
    project.story_blueprint?.chapter_outlines &&
    project.story_blueprint.chapter_outlines.length > 0
      ? project.story_blueprint.chapter_outlines
      : project.chapter_outline;

  const updateCharacter = <K extends keyof StoryBlueprintCharacterDraft>(
    characterId: string,
    field: K,
    value: StoryBlueprintCharacterDraft[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      characters: prev.characters.map((c) =>
        c.character_id === characterId ? { ...c, [field]: value } : c
      ),
    }));
  };

  const updateLocation = <K extends keyof StoryBlueprintLocationDraft>(
    locationId: string,
    field: K,
    value: StoryBlueprintLocationDraft[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      locations: prev.locations.map((l) =>
        l.location_id === locationId ? { ...l, [field]: value } : l
      ),
    }));
  };

  const updateRule = <K extends keyof StoryBlueprintRuleDraft>(
    ruleId: string,
    field: K,
    value: StoryBlueprintRuleDraft[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      world_rules: prev.world_rules.map((r) =>
        r.rule_id === ruleId ? { ...r, [field]: value } : r
      ),
    }));
  };

  const updateObject = <K extends keyof StoryBlueprintObjectDraft>(
    objectId: string,
    field: K,
    value: StoryBlueprintObjectDraft[K]
  ) => {
    updateDraft((prev) => ({
      ...prev,
      important_objects: prev.important_objects.map((o) =>
        o.object_id === objectId ? { ...o, [field]: value } : o
      ),
    }));
  };

  const handleSaveDraftClick = async () => {
    if (isLockedBeforeAiGenerate) return;
    setValidationErrors([]);
    const ok = await onSaveBlueprintDraft(draft);
    if (ok !== false) {
      onDirtyChange?.(false);
      setSavedNotice('Story Blueprint မူကြမ်းကို သိမ်းဆည်းပြီးပါပြီ။');
    }
  };

  const handleApproveClick = async () => {
    if (isLockedBeforeAiGenerate) return;
    const check = validateStoryBlueprintDraft(draft, chapterOutlines.length);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors([]);
    const ok = await onApproveAndStart02(draft);
    if (ok !== false) {
      onDirtyChange?.(false);
    }
  };

  const handleRejectClick = async () => {
    if (isLockedBeforeAiGenerate || !onRejectBlueprint) return;
    setValidationErrors([]);
    setSavedNotice(null);
    onDirtyChange?.(false);
    await onRejectBlueprint('User requested Story Blueprint revision');
  };

  const bp = project.story_blueprint;
  const approvedCanon = useMemo(() => resolveApprovedBlueprintVersion(bp), [bp]);
  const migrationReviewRequired = Boolean(bp?.migration_review_required);
  const isApproved =
    bp?.status === 'approved' ||
    (project.workflow.architecture_approved && project.workflow.outline_approved);
  const statusLabel = isApproved
    ? 'အတည်ပြုပြီး'
    : bp?.status === 'rejected'
    ? 'ပြန်ပြင်ရန်'
    : 'စစ်ဆေးအတည်ပြုရန်';

  const tabs: Array<{
    id: BlueprintTabId;
    label: string;
    icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  }> = [
    { id: 'bible', label: 'Story Bible & Arc', icon: BookOpen },
    {
      id: 'characters',
      label: `ဇာတ်ကောင် (${draft.characters.length})`,
      icon: Users,
    },
    {
      id: 'world',
      label: `ကမ္ဘာ & နေရာ (${draft.locations.length})`,
      icon: Globe2,
    },
    {
      id: 'chapters',
      label: `အခန်းစဉ် (${chapterOutlines.length})`,
      icon: ListTree,
    },
  ];

  return (
    <div
      data-testid="story-blueprint-panel"
      className="relative w-full min-w-0 space-y-4 sm:space-y-5 pb-6"
    >
      {/* Compact Blueprint Control Strip & Section Tabs */}
      <div className="border-b border-white/[0.08] pb-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <p className="text-xs text-[#B5B0A3] tabular-nums flex flex-wrap items-center gap-2">
            <span className="font-mono">v{bp?.current_version_number ?? 1}</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>ဇာတ်ကောင် {draft.characters.length} ဦး</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>နေရာ {draft.locations.length} ခု</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>အခန်း {chapterOutlines.length} ခန်း</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span className={isApproved ? 'text-[#4ADE80]' : 'text-[#DFC070]'}>
              {statusLabel}
            </span>
            <span
              data-testid="blueprint-canon-badge"
              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border font-mono text-[10.5px] ${
                approvedCanon
                  ? 'bg-[#0E1914] border-[#4ADE80]/30 text-[#86EFAC]'
                  : 'bg-[#21150E] border-white/[0.1] text-[#9E998D]'
              }`}
            >
              <ShieldCheck className="w-3 h-3 shrink-0" />
              {approvedCanon
                ? `Canon: ${approvedCanon.version_id} (v${approvedCanon.version_number})`
                : 'Canon: Pending Approval'}
            </span>
          </p>

          <StudioButton
            variant={isLockedBeforeAiGenerate ? 'primary' : 'secondary'}
            size="sm"
            loading={isGeneratingBlueprint}
            disabled={isBusy}
            data-testid="blueprint-ai-generate-btn"
            onClick={() => void onAiGenerateBlueprint(draft)}
            leftIcon={
              <Sparkles
                className={`w-3.5 h-3.5 ${
                  isLockedBeforeAiGenerate ? 'text-[#130C08]' : 'text-[#DFC070]'
                }`}
                strokeWidth={1.9}
              />
            }
            className={`min-h-[40px] sm:min-h-[36px] shrink-0 ${
              isLockedBeforeAiGenerate
                ? 'ring-2 ring-[#FDE68A]/60 shadow-[0_0_20px_rgba(201,162,77,0.35)] font-semibold studio-lock-cta-bob studio-motion-safe'
                : ''
            }`}
          >
            <span>AI ဖြင့် Blueprint ထုတ်မည်</span>
            {isLockedBeforeAiGenerate && (
              <span
                data-testid="blueprint-press-first-badge"
                aria-label="အရင်နှိပ်"
                title="အရင်နှိပ်"
                className="ml-1 inline-flex items-center justify-center rounded bg-[#130C08] px-1.5 py-0.5 border border-[#EF4444]/60"
              >
                <Bell
                  className="w-3.5 h-3.5 text-[#EF4444] fill-[#EF4444]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </span>
            )}
          </StudioButton>
        </div>

        {/* Section Segmented Tabs (Horizontally scrollable on narrow phones) */}
        <div
          role="tablist"
          aria-label="Story Blueprint Sections"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isTabActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isTabActive}
                aria-disabled={isLockedBeforeAiGenerate}
                disabled={isLockedBeforeAiGenerate}
                data-testid={`blueprint-tab-${tab.id}`}
                onClick={() => {
                  if (!isLockedBeforeAiGenerate) {
                    setActiveTab(tab.id);
                  }
                }}
                className={`min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                  isLockedBeforeAiGenerate
                    ? isTabActive
                      ? 'bg-[#2C2014] border-[#C9A24D]/35 text-[#B5B0A3] opacity-65 cursor-not-allowed'
                      : 'bg-[#1D130D] border-white/[0.06] text-[#78716C] opacity-50 cursor-not-allowed'
                    : isTabActive
                    ? 'bg-[#C9A24D] border-[#C9A24D] text-[#130C08] font-semibold'
                    : 'bg-[#1D130D] border-white/[0.08] text-[#B5B0A3] hover:text-[#F6F1E7] hover:border-white/20'
                }`}
              >
                {isLockedBeforeAiGenerate ? (
                  <Lock className="w-3 h-3 shrink-0 opacity-80" strokeWidth={1.8} />
                ) : (
                  <Icon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
                )}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {isLockedBeforeAiGenerate && (
        <StudioNotice
          tone="gold"
          role="status"
          testId="blueprint-ai-required-lock-banner"
          icon={<Lock className="w-4 h-4 shrink-0 text-[#E6C775]" />}
          className="shadow-[0_0_24px_rgba(201,162,77,0.12)]"
        >
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-[#FDE68A]">
              Step 1 — “AI ဖြင့် Blueprint ထုတ်မည်” ကို အရင်နှိပ်ပေးပါ
            </p>
            <p className="text-[#E5DEC9]/90 leading-relaxed">
              Story Bible &amp; Arc နှင့် ဇာတ်ကောင်/ကမ္ဘာအချက်အလက်များကို စစ်ဆေးပြင်ဆင်ပြီး 02 သို့ အတည်ပြုဆက်သွားနိုင်ရန် အပေါ်ရှိ “AI ဖြင့် Blueprint ထုတ်မည်” ခလုတ်ကို အရင်နှိပ်ရပါမည်။
            </p>
          </div>
        </StudioNotice>
      )}

      {migrationReviewRequired && (
        <StudioNotice
          tone="gold"
          role="alert"
          testId="blueprint-migration-review-banner"
          icon={<AlertTriangle className="w-4 h-4 shrink-0 text-[#E6C775]" />}
        >
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-[#FDE68A]">
              Legacy Project Migration Review လိုအပ်နေသည်
            </p>
            <p className="text-[#E5DEC9]/90 leading-relaxed">
              ရေးသားပြီးသား အခန်းများကို ဖတ်ရှုခြင်း၊ ပြင်ဆင်ခြင်းနှင့် Export ထုတ်ခြင်းများ ဆက်လက်လုပ်ဆောင်နိုင်ပါသည်။ AI ဖြင့် အခန်းသစ် သို့မဟုတ် Shot အသစ် မထုတ်မီ အောက်ပါ Blueprint ကို စစ်ဆေး၍ “အတည်ပြုပြီး 02 စတင်မည်” ကို တစ်ကြိမ်နှိပ်ပေးပါ။
            </p>
          </div>
        </StudioNotice>
      )}

      <div className="relative min-w-0 rounded-xl">
        <fieldset
          disabled={isLockedBeforeAiGenerate}
          aria-disabled={isLockedBeforeAiGenerate}
          data-testid="blueprint-sections-fieldset"
          data-locked={isLockedBeforeAiGenerate ? 'true' : 'false'}
          className={`min-w-0 border-0 p-0 m-0 space-y-4 sm:space-y-5 transition-opacity ${
            isLockedBeforeAiGenerate ? 'opacity-45 select-none pointer-events-none' : ''
          }`}
        >
      {/* TAB 1: Story Bible & Arc */}
      {activeTab === 'bible' && (
        <StudioCard
          variant="surface"
          as="section"
          data-testid="blueprint-bible-section"
          className="!bg-[#1D130D] p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center gap-2 border-b border-white/[0.06] pb-2.5">
            <Compass className="w-4 h-4 text-[#DFC070] shrink-0" strokeWidth={1.75} />
            <h2 className="text-sm sm:text-base font-semibold text-[#F6F1E7]">
              Story Bible နှင့် အဓိကဇာတ်ကြောင်း
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="bp-title-input"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                ဝတ္ထုခေါင်းစဉ် (Title)
              </label>
              <StudioInput
                id="bp-title-input"
                data-testid="blueprint-title-input"
                value={draft.title}
                onChange={(e) => updateDraft((p) => ({ ...p, title: e.target.value }))}
                placeholder="ဥပမာ - မိုးသက်လေနှင်"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bp-genre-input"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                အမျိုးအစား (Genres)
              </label>
              <StudioInput
                id="bp-genre-input"
                value={draft.genre_text}
                onChange={(e) => updateDraft((p) => ({ ...p, genre_text: e.target.value }))}
                placeholder="Literary Drama, Mystery..."
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bp-tone-input"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                လေသံ (Tone)
              </label>
              <StudioInput
                id="bp-tone-input"
                value={draft.tone}
                onChange={(e) => updateDraft((p) => ({ ...p, tone: e.target.value }))}
                placeholder="Cinematic Literary, Emotional..."
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bp-pov-input"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                ဇာတ်ကြောင်းပြောသူ (Point of View)
              </label>
              <StudioInput
                id="bp-pov-input"
                value={draft.point_of_view}
                onChange={(e) => updateDraft((p) => ({ ...p, point_of_view: e.target.value }))}
                placeholder="Third-person limited"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="bp-premise-textarea"
              className="block text-xs font-medium text-[#D6D0C4]"
            >
              ဇာတ်လမ်းအကျဉ်း (Premise &amp; Core Plot)
            </label>
            <StudioTextarea
              id="bp-premise-textarea"
              data-testid="blueprint-premise-textarea"
              rows={3}
              value={draft.premise}
              onChange={(e) => updateDraft((p) => ({ ...p, premise: e.target.value }))}
              placeholder="ဝတ္ထုတစ်ပုဒ်လုံး၏ ပင်မအကြောင်းအရာ..."
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label
                htmlFor="bp-conflict-textarea"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                ပင်မပဋိပက္ခ (Central Conflict)
              </label>
              <StudioTextarea
                id="bp-conflict-textarea"
                data-testid="blueprint-conflict-textarea"
                rows={2}
                value={draft.central_conflict}
                onChange={(e) =>
                  updateDraft((p) => ({ ...p, central_conflict: e.target.value }))
                }
                placeholder="အဓိက ရင်ဆိုင်ရမည့် ပြဿနာ..."
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bp-ending-textarea"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                စီစဉ်ထားသော အဆုံးသတ် (Planned Ending)
              </label>
              <StudioTextarea
                id="bp-ending-textarea"
                data-testid="blueprint-ending-textarea"
                rows={2}
                value={draft.planned_ending}
                onChange={(e) => updateDraft((p) => ({ ...p, planned_ending: e.target.value }))}
                placeholder="ဇာတ်လမ်းအဆုံးသတ်ပုံ..."
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 pt-2 border-t border-white/[0.06]">
            <div className="space-y-1.5">
              <label
                htmlFor="bp-opening-hook"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                အဖွင့်ဆွဲဆောင်မှု (Opening Hook)
              </label>
              <StudioInput
                id="bp-opening-hook"
                value={draft.opening_hook}
                onChange={(e) => updateDraft((p) => ({ ...p, opening_hook: e.target.value }))}
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="bp-climax-input"
                className="block text-xs font-medium text-[#D6D0C4]"
              >
                အထွတ်အထိပ် (Climax)
              </label>
              <StudioInput
                id="bp-climax-input"
                value={draft.climax}
                onChange={(e) => updateDraft((p) => ({ ...p, climax: e.target.value }))}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="bp-twists-textarea"
              className="block text-xs font-medium text-[#D6D0C4]"
            >
              အဓိကအလှည့်အပြောင်းနှင့် လျှို့ဝှက်ချက်များ (Major Revelations — တစ်ကြောင်းလျှင် တစ်ခု)
            </label>
            <StudioTextarea
              id="bp-twists-textarea"
              rows={2}
              value={draft.major_twists_text}
              onChange={(e) => updateDraft((p) => ({ ...p, major_twists_text: e.target.value }))}
              placeholder="အဓိက ဖော်ထုတ်မည့် အလှည့်အပြောင်းများ..."
            />
          </div>
        </StudioCard>
      )}

      {/* TAB 2: Characters */}
      {activeTab === 'characters' && (
        <section
          data-testid="blueprint-characters-section"
          className="space-y-3"
          aria-label="Blueprint Characters"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-[#F6F1E7]">
                ဇာတ်ကောင်များ ({draft.characters.length})
              </h2>
              <p className="text-xs text-[#9E998D]">
                အခန်းတိုင်းတွင် ဇာတ်ကောင်စရိုက်နှင့် အသွင်အပြင် မပြောင်းလဲစေရန် ဤနေရာတွင် အတည်ပြုပါ။
              </p>
            </div>
            <StudioButton
              variant="outline"
              size="sm"
              disabled={isBusy}
              data-testid="blueprint-add-character-btn"
              onClick={() =>
                updateDraft((p) => ({
                  ...p,
                  characters: [...p.characters, createEmptyBlueprintCharacterDraft(p.characters)],
                }))
              }
              leftIcon={<Plus className="w-3.5 h-3.5" />}
              className="min-h-[40px]"
            >
              ဇာတ်ကောင်သစ်ထည့်မည်
            </StudioButton>
          </div>

          {draft.characters.length === 0 ? (
            <StudioCard variant="surface" className="!bg-[#1D130D] p-6 text-center space-y-3">
              <p className="text-xs text-[#A1A1AA]">
                ဇာတ်ကောင် မရှိသေးပါ။ AI ဖြင့် Blueprint ထုတ်နိုင်သလို ကိုယ်တိုင်လည်း ထည့်သွင်းနိုင်ပါသည်။
              </p>
              <StudioButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  updateDraft((p) => ({
                    ...p,
                    characters: [createEmptyBlueprintCharacterDraft([])],
                  }))
                }
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                ပထမဆုံး ဇာတ်ကောင် ထည့်မည်
              </StudioButton>
            </StudioCard>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {draft.characters.map((char, idx) => (
                <StudioCard
                  key={char.character_id}
                  variant="surface"
                  data-testid={`blueprint-character-card-${char.character_id}`}
                  className="!bg-[#1D130D] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
                    <span className="text-xs font-mono text-[#DFC070] tabular-nums">
                      #{String(idx + 1).padStart(2, '0')} · {char.character_id}
                    </span>
                    {draft.characters.length > 1 && (
                      <button
                        type="button"
                        aria-label={`Remove ${char.name || char.character_id}`}
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            characters: p.characters.filter(
                              (c) => c.character_id !== char.character_id
                            ),
                          }))
                        }
                        className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center rounded-lg text-[#9E998D] hover:text-[#FCA5A5] hover:bg-[#EF4444]/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2 space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">အမည်</label>
                      <StudioInput
                        data-testid={`blueprint-char-name-${char.character_id}`}
                        value={char.name}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'name', e.target.value)
                        }
                        placeholder="ဇာတ်ကောင်အမည်"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">အသက်</label>
                      <StudioInput
                        value={char.age}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'age', e.target.value)
                        }
                        placeholder="ဥပမာ - 26"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">အခန်းကဏ္ဍ (Role)</label>
                      <StudioInput
                        value={char.role}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'role', e.target.value)
                        }
                        placeholder="Protagonist / Antagonist"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">
                        ပင်ကိုယ်စရိုက် (Personality)
                      </label>
                      <StudioInput
                        value={char.personality}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'personality', e.target.value)
                        }
                        placeholder="စရိုက်လက္ခဏာ"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#B5B0A3]">
                      ရည်မှန်းချက်နှင့် ဇာတ်ကောင်တိုးတက်မှု (Motivation / Arc)
                    </label>
                    <StudioInput
                      value={char.motivation_goal}
                      onChange={(e) =>
                        updateCharacter(char.character_id, 'motivation_goal', e.target.value)
                      }
                      placeholder="ဇာတ်ကောင်လိုချင်သည့် ပန်းတိုင်"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">
                        ရုပ်ပိုင်းဆိုင်ရာ အသွင်အပြင် (Appearance)
                      </label>
                      <StudioTextarea
                        rows={2}
                        data-testid={`blueprint-char-appearance-${char.character_id}`}
                        value={char.appearance}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'appearance', e.target.value)
                        }
                        placeholder="မျက်နှာ၊ ဆံပင်ပုံစံ၊ အရပ်အမောင်း၊ အမာရွတ်..."
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-[#B5B0A3]">
                        ဝတ်စားဆင်ယင်မှု (Clothing)
                      </label>
                      <StudioTextarea
                        rows={2}
                        data-testid={`blueprint-char-clothing-${char.character_id}`}
                        value={char.clothing}
                        onChange={(e) =>
                          updateCharacter(char.character_id, 'clothing', e.target.value)
                        }
                        placeholder="မူလဝတ်စုံ၊ အရောင်၊ အဆင်တန်ဆာ..."
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] text-[#B5B0A3]">
                      Visual Continuity Notes (Process 02 ရုပ်ရှင်ပုံရိပ် မှတ်စု)
                    </label>
                    <StudioInput
                      data-testid={`blueprint-char-visual-notes-${char.character_id}`}
                      value={char.visual_identity_notes}
                      onChange={(e) =>
                        updateCharacter(char.character_id, 'visual_identity_notes', e.target.value)
                      }
                      placeholder="အချိုးအစား၊ ကင်မရာမှတ်တမ်း Visual Lock မှတ်စုများ..."
                    />
                  </div>
                </StudioCard>
              ))}
            </div>
          )}
        </section>
      )}

      {/* TAB 3: World & Locations */}
      {activeTab === 'world' && (
        <section
          data-testid="blueprint-world-section"
          className="space-y-4"
          aria-label="Blueprint World and Locations"
        >
          <StudioCard variant="surface" className="!bg-[#1D130D] p-4 sm:p-5 space-y-3.5">
            <h2 className="text-sm sm:text-base font-semibold text-[#F6F1E7]">
              ကမ္ဘာ့အခြေအနေနှင့် ခေတ်ကာလ (World Setting)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] text-[#B5B0A3]">
                  ခေတ်ကာလနှင့် ဒေသ (Setting &amp; Era)
                </label>
                <StudioInput
                  value={draft.setting_and_era}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, setting_and_era: e.target.value }))
                  }
                  placeholder="ဥပမာ - ၁၉၉၀ ခုနှစ် ရန်ကုန်မြို့ဟောင်း"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] text-[#B5B0A3]">
                  လူမှုရေးနှင့် ယဉ်ကျေးမှုနောက်ခံ (Social Context)
                </label>
                <StudioInput
                  value={draft.social_context}
                  onChange={(e) =>
                    updateDraft((p) => ({ ...p, social_context: e.target.value }))
                  }
                  placeholder="မြို့ပြလူနေမှုစနစ်၊ ဓလေ့ထုံးတမ်း..."
                />
              </div>
            </div>
          </StudioCard>

          <StudioCard variant="surface" className="!bg-[#1D130D] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#F6F1E7]">
                အဓိက နေရာများ (Locations · {draft.locations.length})
              </h3>
              <StudioButton
                variant="outline"
                size="sm"
                data-testid="blueprint-add-location-btn"
                onClick={() =>
                  updateDraft((p) => ({
                    ...p,
                    locations: [...p.locations, createEmptyBlueprintLocationDraft(p.locations)],
                  }))
                }
                leftIcon={<Plus className="w-3.5 h-3.5" />}
                className="min-h-[38px]"
              >
                နေရာသစ်ထည့်မည်
              </StudioButton>
            </div>

            {draft.locations.length === 0 ? (
              <p className="text-xs text-[#9E998D]">တည်နေရာ မထည့်သွင်းရသေးပါ။</p>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {draft.locations.map((loc) => (
                  <div
                    key={loc.location_id}
                    className="py-3 first:pt-1 last:pb-1 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono text-[#DFC070]">
                        {loc.location_id}
                      </span>
                      <button
                        type="button"
                        aria-label={`Remove ${loc.name || loc.location_id}`}
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            locations: p.locations.filter(
                              (l) => l.location_id !== loc.location_id
                            ),
                          }))
                        }
                        className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-[#9E998D] hover:text-[#FCA5A5]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <StudioInput
                        value={loc.name}
                        onChange={(e) => updateLocation(loc.location_id, 'name', e.target.value)}
                        placeholder="နေရာအမည်"
                      />
                      <StudioInput
                        value={loc.atmosphere}
                        onChange={(e) =>
                          updateLocation(loc.location_id, 'atmosphere', e.target.value)
                        }
                        placeholder="ပတ်ဝန်းကျင် ခံစားမှု (Atmosphere)"
                      />
                    </div>
                    <StudioTextarea
                      rows={2}
                      value={loc.description}
                      onChange={(e) =>
                        updateLocation(loc.location_id, 'description', e.target.value)
                      }
                      placeholder="မြင်ကွင်းအသေးစိတ် ဖော်ပြချက်"
                    />
                  </div>
                ))}
              </div>
            )}
          </StudioCard>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            <StudioCard variant="surface" className="!bg-[#1D130D] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#F6F1E7]">
                  ကမ္ဘာ့စည်းမျဉ်းများ ({draft.world_rules.length})
                </h3>
                <StudioButton
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    updateDraft((p) => ({
                      ...p,
                      world_rules: [...p.world_rules, createEmptyBlueprintRuleDraft(p.world_rules)],
                    }))
                  }
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  ထည့်မည်
                </StudioButton>
              </div>
              {draft.world_rules.length === 0 ? (
                <p className="text-xs text-[#9E998D]">သီးသန့်စည်းမျဉ်း မရှိသေးပါ။</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {draft.world_rules.map((rule) => (
                    <div key={rule.rule_id} className="py-2.5 space-y-2">
                      <div className="flex items-center gap-2">
                        <StudioInput
                          value={rule.title}
                          onChange={(e) => updateRule(rule.rule_id, 'title', e.target.value)}
                          placeholder="စည်းမျဉ်းခေါင်းစဉ်"
                        />
                        <button
                          type="button"
                          aria-label={`Remove rule ${rule.rule_id}`}
                          onClick={() =>
                            updateDraft((p) => ({
                              ...p,
                              world_rules: p.world_rules.filter((r) => r.rule_id !== rule.rule_id),
                            }))
                          }
                          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-[#9E998D] hover:text-[#FCA5A5]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <StudioInput
                        value={rule.description}
                        onChange={(e) =>
                          updateRule(rule.rule_id, 'description', e.target.value)
                        }
                        placeholder="အသေးစိတ် ရှင်းလင်းချက်"
                      />
                    </div>
                  ))}
                </div>
              )}
            </StudioCard>

            <StudioCard variant="surface" className="!bg-[#1D130D] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#F6F1E7]">
                  အရေးကြီးပစ္စည်းများ ({draft.important_objects.length})
                </h3>
                <StudioButton
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    updateDraft((p) => ({
                      ...p,
                      important_objects: [
                        ...p.important_objects,
                        createEmptyBlueprintObjectDraft(p.important_objects),
                      ],
                    }))
                  }
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  ထည့်မည်
                </StudioButton>
              </div>
              {draft.important_objects.length === 0 ? (
                <p className="text-xs text-[#9E998D]">အရေးကြီးပစ္စည်း မထည့်သွင်းရသေးပါ။</p>
              ) : (
                <div className="divide-y divide-white/[0.06]">
                  {draft.important_objects.map((obj) => (
                    <div key={obj.object_id} className="py-2.5 space-y-2">
                      <div className="flex items-center gap-2">
                        <StudioInput
                          value={obj.name}
                          onChange={(e) => updateObject(obj.object_id, 'name', e.target.value)}
                          placeholder="ပစ္စည်းအမည်"
                        />
                        <button
                          type="button"
                          aria-label={`Remove object ${obj.object_id}`}
                          onClick={() =>
                            updateDraft((p) => ({
                              ...p,
                              important_objects: p.important_objects.filter(
                                (o) => o.object_id !== obj.object_id
                              ),
                            }))
                          }
                          className="min-w-[32px] min-h-[32px] inline-flex items-center justify-center rounded-lg text-[#9E998D] hover:text-[#FCA5A5]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <StudioInput
                        value={obj.significance}
                        onChange={(e) =>
                          updateObject(obj.object_id, 'significance', e.target.value)
                        }
                        placeholder="ဇာတ်လမ်းတွင် အရေးပါပုံ"
                      />
                    </div>
                  ))}
                </div>
              )}
            </StudioCard>
          </div>
        </section>
      )}

      {/* TAB 4: Chapters Preview */}
      {activeTab === 'chapters' && (
        <section
          data-testid="blueprint-chapters-section"
          className="space-y-3"
          aria-label="Blueprint Chapter Outlines"
        >
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-[#F6F1E7]">
              1.5 Story Outline မှ အခန်းစဉ်များ ({chapterOutlines.length})
            </h2>
            <p className="text-xs text-[#9E998D]">
              အခန်းစဉ်များကို ပြင်ဆင်လိုပါက 1.5 Outline သို့ ပြန်သွား၍ ပြင်ဆင်နိုင်ပါသည်။
            </p>
          </div>

          {chapterOutlines.length === 0 ? (
            <StudioCard variant="surface" className="!bg-[#1D130D] p-6 text-center space-y-3">
              <p className="text-xs text-[#A1A1AA]">
                အခန်းစဉ် (Chapter Outline) မရှိသေးပါ။
              </p>
            </StudioCard>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {chapterOutlines.map((ch) => (
                <StudioCard
                  key={ch.chapter_id}
                  variant="surface"
                  className="!bg-[#1D130D] p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-mono text-[#DFC070] tabular-nums">
                      အခန်း {ch.chapter_number}
                    </span>
                    <span className="text-[11px] text-[#8E93A2] tabular-nums">
                      {ch.planned_parts.length} ပိုင်း
                    </span>
                  </div>
                  <h3 className="font-serif text-sm font-semibold text-[#F6F1E7]">
                    {ch.title}
                  </h3>
                  <p className="text-xs text-[#C7C2B6] leading-relaxed">
                    {ch.objective || ch.chapter_summary}
                  </p>
                  {(ch.location || ch.characters_involved?.length) && (
                    <p className="text-[11px] text-[#8E93A2] pt-1 border-t border-white/[0.06]">
                      {[
                        ch.location ? `နေရာ: ${ch.location}` : null,
                        ch.characters_involved?.length
                          ? `ဇာတ်ကောင်: ${ch.characters_involved.join(', ')}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                </StudioCard>
              ))}
            </div>
          )}
        </section>
      )}
        </fieldset>
      </div>

      {/* Validation Errors & Save Notice */}
      {validationErrors.length > 0 && (
        <StudioNotice
          tone="error"
          testId="blueprint-validation-errors"
          icon={<AlertCircle className="w-4 h-4 shrink-0" />}
        >
          <ul className="list-disc pl-4 space-y-1">
            {validationErrors.map((err, i) => (
              <li key={i}>{err}</li>
            ))}
          </ul>
        </StudioNotice>
      )}

      {savedNotice && validationErrors.length === 0 && (
        <StudioNotice
          tone="success"
          testId="blueprint-saved-notice"
          icon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
        >
          {savedNotice}
        </StudioNotice>
      )}

      {/* Bottom Transition Bar */}
      <footer
        data-testid="blueprint-footer-actions"
        className={`pt-3 border-t border-white/[0.08] grid ${
          onRejectBlueprint && !isApproved && Boolean(bp)
            ? 'grid-cols-[minmax(0,1.12fr)_minmax(0,0.88fr)_minmax(0,1.1fr)]'
            : 'grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]'
        } sm:flex sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2.5`}
      >
        <StudioButton
          variant="outline"
          size="md"
          disabled={isBusy || isLockedBeforeAiGenerate}
          data-testid="blueprint-save-draft-btn"
          onClick={() => void handleSaveDraftClick()}
          leftIcon={<Save className="w-3.5 h-3.5 shrink-0" />}
          className="min-w-0 min-h-[42px] sm:min-h-[40px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs"
        >
          <span className="truncate">မူကြမ်းသိမ်းမည်</span>
        </StudioButton>

        {onRejectBlueprint && !isApproved && Boolean(bp) && (
          <StudioButton
            variant="ghost"
            size="md"
            disabled={isBusy || isLockedBeforeAiGenerate}
            data-testid="blueprint-reject-btn"
            onClick={() => void handleRejectClick()}
            leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
            className="min-w-0 min-h-[42px] sm:min-h-[40px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs text-[#FCA5A5] hover:text-[#FECACA]"
          >
            <span className="truncate">ပြန်ပြင်မည်</span>
          </StudioButton>
        )}

        <StudioButton
          variant="primary"
          size="md"
          loading={isBusy && !isGeneratingBlueprint}
          disabled={isBusy || isLockedBeforeAiGenerate}
          data-testid="blueprint-approve-start-btn"
          onClick={() => void handleApproveClick()}
          rightIcon={<ArrowRight className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />}
          className={`min-w-0 min-h-[42px] sm:min-h-[42px] !px-2 sm:!px-4 !text-[10.5px] sm:!text-xs font-semibold sm:ml-auto ${
            !isLockedBeforeAiGenerate
              ? 'ring-2 ring-[#FDE68A]/60 shadow-[0_0_20px_rgba(201,162,77,0.35)]'
              : ''
          }`}
        >
          <span className="sm:hidden truncate">အတည်ပြု &amp; 02</span>
          <span className="hidden sm:inline">Blueprint အတည်ပြုပြီး 02 ဝတ္ထုစတင်ရေးမည်</span>
        </StudioButton>
      </footer>
    </div>
  );
};
