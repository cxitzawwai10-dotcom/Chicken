import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Compass,
  PenTool,
  ShieldCheck,
  SlidersHorizontal,
  Wand2,
  X,
} from 'lucide-react';
import {
  AUDIENCE_RATING_OPTIONS,
  CONFLICT_OPTIONS,
  CONTINUITY_RULE_OPTIONS,
  ENDING_STYLE_OPTIONS,
  GENRE_OPTIONS,
  NARRATIVE_PERSPECTIVE_OPTIONS,
  NOVEL_LENGTH_OPTIONS,
  PLOT_STRUCTURE_OPTIONS,
  STORY_LANGUAGE_OPTIONS,
  STORY_SOURCE_OPTIONS,
  STORY_TONE_OPTIONS,
  THEME_OPTIONS,
  TIMELINE_ERA_OPTIONS,
  WRITING_STYLE_OPTIONS,
  computeStoryPreferencesProgress,
  disableAiAutoConfiguration,
  resolveAiAutoConfiguration,
  setFieldSource,
  syncConfigToStoryInput,
} from '../core/storyStudioConfig';
import type { MyOwnStoryConfig, StoryInputForm } from '../core/types';
import {
  StudioButton,
  StudioCollapsible,
  StudioFormField,
  StudioInput,
  StudioNotice,
  StudioSelectionChip,
  StudioSourceBadge,
  StudioStatusBadge,
  StudioTextarea,
  StudioToggle,
} from './ui/StudioPrimitives';

type SectionId = 'foundation' | 'writing' | 'control';

interface MyOwnStoryStudioProps {
  storyInput: StoryInputForm;
  config: MyOwnStoryConfig;
  isBusy: boolean;
  wizardMode?: boolean;
  defaultCollapsedAll?: boolean;
  embedded?: boolean;
  compactMiniCards?: boolean;
  onChangeConfig: (nextConfig: MyOwnStoryConfig, syncedStoryInput?: StoryInputForm) => void;
  onSaveDraft: (nextInput: StoryInputForm, nextConfig: MyOwnStoryConfig) => Promise<void>;
  onStartProduction: (nextInput: StoryInputForm, nextConfig: MyOwnStoryConfig) => Promise<void>;
}

const MINI_CARD_GROUPS: Array<{
  id: SectionId;
  number: string;
  mobileLabel: string;
  shortLabel: string;
  fullTitle: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'foundation',
    number: '01',
    mobileLabel: 'Story',
    shortLabel: 'အခြေခံ',
    fullTitle: '01 · ဇာတ်လမ်း အခြေခံတည်ဆောက်ပုံ',
    icon: Compass,
  },
  {
    id: 'writing',
    number: '02',
    mobileLabel: 'Style',
    shortLabel: 'ရေးသားဟန်',
    fullTitle: '02 · ရေးသားဟန်နှင့် ဖွဲ့စည်းပုံ',
    icon: PenTool,
  },
  {
    id: 'control',
    number: '03',
    mobileLabel: 'Control',
    shortLabel: 'ထိန်းချုပ်',
    fullTitle: '03 · ဖန်တီးမှု ထိန်းချုပ်ချက်များ',
    icon: ShieldCheck,
  },
];

export const MyOwnStoryStudio: React.FC<MyOwnStoryStudioProps> = ({
  storyInput,
  config,
  isBusy,
  wizardMode = false,
  defaultCollapsedAll = false,
  embedded = false,
  compactMiniCards = false,
  onChangeConfig,
}) => {
  // Section 01 open by default unless defaultCollapsedAll is set; Sections 02–03 collapsed by default
  const [expandedSections, setExpandedSections] = useState<Record<SectionId, boolean>>({
    foundation: !defaultCollapsedAll,
    writing: false,
    control: false,
  });
  const [activeGroup, setActiveGroup] = useState<SectionId | null>(null);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  const progress = useMemo(
    () => computeStoryPreferencesProgress(config, storyInput),
    [config, storyInput]
  );

  const toggleSection = (id: SectionId) => {
    setExpandedSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const openAndFocusSection = (id: SectionId) => {
    setExpandedSections((prev) => ({ ...prev, [id]: true }));
    if (typeof document !== 'undefined') {
      const el = document.getElementById(`studio-section-${id}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
  };

  const commitUpdate = (updater: (draft: MyOwnStoryConfig) => MyOwnStoryConfig) => {
    const nextConfig = updater(structuredClone(config));
    nextConfig.updated_at = new Date().toISOString();
    const syncedInput = syncConfigToStoryInput(nextConfig, storyInput);
    onChangeConfig(nextConfig, syncedInput);
  };

  const toggleArrayOption = (currentArr: string[], option: string): string[] =>
    currentArr.includes(option)
      ? currentArr.filter((item) => item !== option)
      : [...currentArr, option];

  const aiAutoEnabled = Boolean(config.ai_auto_enabled);

  const handleAiAutoConfigure = () => {
    const resolved = resolveAiAutoConfiguration(config, storyInput);
    const synced = syncConfigToStoryInput(resolved, storyInput);
    onChangeConfig(resolved, synced);
    setAiMessage(
      'ကိုယ်တိုင်သတ်မှတ်ထားသော ရွေးချယ်မှုများကို မထိခိုက်စေဘဲ ကျန်ရှိနေသော ဆက်တင်များကို AI မှ အလိုအလျောက် ဖြည့်စွက်ပြီးပါပြီ။'
    );
  };

  const handleToggleAiAuto = (nextEnabled: boolean) => {
    if (nextEnabled) {
      handleAiAutoConfigure();
      return;
    }
    const seedInput: StoryInputForm = {
      ...storyInput,
      genre: config.field_sources['foundation.genres'] === 'ai' ? '' : storyInput.genre,
      theme: config.field_sources['foundation.themes'] === 'ai' ? '' : storyInput.theme,
      central_conflict:
        config.field_sources['foundation.conflicts'] === 'ai' ? '' : storyInput.central_conflict,
      planned_ending:
        config.field_sources['writing_structure.ending_style'] === 'ai'
          ? ''
          : storyInput.planned_ending,
    };
    const disabled = disableAiAutoConfiguration(config, seedInput);
    const synced = syncConfigToStoryInput(disabled, seedInput);
    onChangeConfig(disabled, synced);
    setAiMessage(null);
  };

  const sectionVariant = embedded ? 'well' : wizardMode ? 'well' : 'surface';
  const wellInputClass = embedded ? 'bg-[#1C120D]' : wizardMode ? 'bg-[#1C120D]' : '';
  const wellChipClass = embedded ? 'bg-[#1C120D]' : wizardMode ? 'bg-[#1C120D]' : '';
  const sectionBodyClass = embedded
    ? 'px-3 sm:px-4 pb-3.5 pt-3 border-t border-white/[0.06] space-y-3.5'
    : 'px-4 sm:px-5 pb-5 pt-4 border-t border-white/[0.08] space-y-5';

  const buildSectionTitle = (number: string, title: string, configured: boolean) => (
    <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
      <span className="text-xs font-semibold text-[#E6C775] tabular-nums">
        {Number(number)}.
      </span>
      <span className="truncate">{title}</span>
      {!embedded && <span className="text-[11px] font-normal text-[#8E8E98]">ရွေးချယ်ခွင့်</span>}
      {configured && (
        <StudioStatusBadge
          tone="success"
          icon={<CheckCircle2 className="w-2.5 h-2.5" strokeWidth={2} />}
          label="သတ်မှတ်ပြီး"
        />
      )}
    </span>
  );

  const renderSectionBody = (sectionId: SectionId): React.ReactNode => {
    switch (sectionId) {
      case 'foundation':
        return (
          <>
          {!embedded && (
            <>
              <StudioFormField
                label="ဇာတ်လမ်းအရင်းအမြစ်"
                requirement="optional"
                rightMeta={<StudioSourceBadge source={config.field_sources['foundation.story_source']} />}
              >
                <div className="flex flex-wrap gap-2">
                  {STORY_SOURCE_OPTIONS.map((opt) => (
                    <StudioSelectionChip
                      key={opt}
                      label={opt}
                      active={config.foundation.story_source === opt}
                      className={config.foundation.story_source === opt ? '' : wellChipClass}
                      onClick={() =>
                        commitUpdate((d) => {
                          d.foundation.story_source = opt;
                          d.field_sources = setFieldSource(d, 'foundation.story_source', 'user');
                          return d;
                        })
                      }
                    />
                  ))}
                </div>
              </StudioFormField>

              <StudioFormField
                label="အမျိုးအစား (တစ်ခုထက်ပို ရွေးနိုင်သည်)"
                requirement="optional"
                rightMeta={<StudioSourceBadge source={config.field_sources['foundation.genres']} />}
              >
                <div className="flex flex-wrap gap-2">
                  {GENRE_OPTIONS.map((genre) => {
                    const active = config.foundation.genres.includes(genre);
                    return (
                      <StudioSelectionChip
                        key={genre}
                        testId={`genre-chip-${genre}`}
                        label={genre}
                        active={active}
                        className={active ? '' : wellChipClass}
                        onClick={() =>
                          commitUpdate((d) => {
                            d.foundation.genres = toggleArrayOption(d.foundation.genres, genre);
                            d.field_sources = setFieldSource(d, 'foundation.genres', 'user');
                            return d;
                          })
                        }
                      />
                    );
                  })}
                </div>
              </StudioFormField>
            </>
          )}

          <StudioFormField
            label="ဇာတ်လမ်းလေသံ"
            requirement="optional"
            rightMeta={<StudioSourceBadge source={config.field_sources['foundation.story_tone']} />}
          >
            <div className="flex flex-wrap gap-2">
              {STORY_TONE_OPTIONS.map((tone) => {
                const active = config.foundation.story_tone === tone;
                return (
                  <StudioSelectionChip
                    key={tone}
                    label={tone}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.foundation.story_tone = tone;
                        d.field_sources = setFieldSource(d, 'foundation.story_tone', 'user');
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            label="ဇာတ်အိမ်ဖွဲ့စည်းပုံ"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['foundation.plot_structure']} />
            }
          >
            <div className="flex flex-wrap gap-2">
              {PLOT_STRUCTURE_OPTIONS.map((ps) => {
                const active = config.foundation.plot_structure === ps;
                return (
                  <StudioSelectionChip
                    key={ps}
                    label={ps}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.foundation.plot_structure = ps;
                        d.field_sources = setFieldSource(d, 'foundation.plot_structure', 'user');
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            htmlFor="studio-custom-conflict"
            label="အဓိကပဋိပက္ခနှင့် စိန်ခေါ်မှုများ"
            requirement="optional"
            rightMeta={<StudioSourceBadge source={config.field_sources['foundation.conflicts']} />}
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {CONFLICT_OPTIONS.map((conflict) => {
                  const active = config.foundation.conflicts.includes(conflict);
                  return (
                    <StudioSelectionChip
                      key={conflict}
                      label={conflict}
                      active={active}
                      className={active ? '' : wellChipClass}
                      onClick={() =>
                        commitUpdate((d) => {
                          d.foundation.conflicts = toggleArrayOption(
                            d.foundation.conflicts,
                            conflict
                          );
                          d.field_sources = setFieldSource(d, 'foundation.conflicts', 'user');
                          return d;
                        })
                      }
                    />
                  );
                })}
              </div>
              <StudioInput
                id="studio-custom-conflict"
                inputSize="sm"
                type="text"
                data-testid="custom-conflict-input"
                value={config.foundation.custom_conflict}
                onChange={(e) =>
                  commitUpdate((d) => {
                    d.foundation.custom_conflict = e.target.value;
                    d.field_sources = setFieldSource(d, 'foundation.conflicts', 'user');
                    return d;
                  })
                }
                placeholder="ကိုယ်တိုင်ရေး ပဋိပက္ခ (ရွေးချယ်ခွင့်)..."
                className={wellInputClass}
              />
            </div>
          </StudioFormField>

          {!embedded && (
            <StudioFormField
              htmlFor="studio-custom-theme"
              label="အဓိကအကြောင်းအရာနှင့် သတင်းစကား"
              requirement="optional"
              rightMeta={<StudioSourceBadge source={config.field_sources['foundation.themes']} />}
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap gap-2">
                  {THEME_OPTIONS.map((theme) => {
                    const active = config.foundation.themes.includes(theme);
                    return (
                      <StudioSelectionChip
                        key={theme}
                        label={theme}
                        active={active}
                        className={active ? '' : wellChipClass}
                        onClick={() =>
                          commitUpdate((d) => {
                            d.foundation.themes = toggleArrayOption(d.foundation.themes, theme);
                            d.field_sources = setFieldSource(d, 'foundation.themes', 'user');
                            return d;
                          })
                        }
                      />
                    );
                  })}
                </div>
                <StudioInput
                  id="studio-custom-theme"
                  inputSize="sm"
                  type="text"
                  data-testid="custom-theme-input"
                  value={config.foundation.custom_theme}
                  onChange={(e) =>
                    commitUpdate((d) => {
                      d.foundation.custom_theme = e.target.value;
                      d.field_sources = setFieldSource(d, 'foundation.themes', 'user');
                      return d;
                    })
                  }
                  placeholder="ကိုယ်တိုင်ရေး အကြောင်းအရာ (ရွေးချယ်ခွင့်)..."
                  className={wellInputClass}
                />
              </div>
            </StudioFormField>
          )}
          </>
        );
      case 'writing':
        return (
          <>
          <StudioFormField
            label="ရေးသားဟန်"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['writing_structure.writing_style']} />
            }
          >
            <div className="flex flex-wrap gap-2">
              {WRITING_STYLE_OPTIONS.map((style) => {
                const active = config.writing_structure.writing_style === style;
                return (
                  <StudioSelectionChip
                    key={style}
                    testId={`writing-style-${style}`}
                    label={style}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.writing_structure.writing_style = style;
                        d.field_sources = setFieldSource(
                          d,
                          'writing_structure.writing_style',
                          'user'
                        );
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            label="ဇာတ်လမ်းပြောပြမှု ရှုထောင့် (POV)"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge
                source={config.field_sources['writing_structure.narrative_perspective']}
              />
            }
          >
            <div className="flex flex-wrap gap-2">
              {NARRATIVE_PERSPECTIVE_OPTIONS.map((pov) => {
                const active = config.writing_structure.narrative_perspective === pov;
                return (
                  <StudioSelectionChip
                    key={pov}
                    label={pov}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.writing_structure.narrative_perspective = pov;
                        d.field_sources = setFieldSource(
                          d,
                          'writing_structure.narrative_perspective',
                          'user'
                        );
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            label="ဝတ္ထုဖွဲ့စည်းပုံနှင့် အရှည်"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['writing_structure.novel_length']} />
            }
          >
            <div className="flex flex-wrap gap-2">
              {NOVEL_LENGTH_OPTIONS.map((len) => {
                const active = config.writing_structure.novel_length === len;
                return (
                  <StudioSelectionChip
                    key={len}
                    label={len}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.writing_structure.novel_length = len;
                        d.field_sources = setFieldSource(
                          d,
                          'writing_structure.novel_length',
                          'user'
                        );
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            label="အချိန်ကာလနှင့် အစဉ်အလာ"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['writing_structure.timeline_era']} />
            }
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {TIMELINE_ERA_OPTIONS.map((era) => {
                  const active = config.writing_structure.timeline_era === era;
                  return (
                    <StudioSelectionChip
                      key={era}
                      label={era}
                      active={active}
                      className={active ? '' : wellChipClass}
                      onClick={() =>
                        commitUpdate((d) => {
                          d.writing_structure.timeline_era = era;
                          d.field_sources = setFieldSource(
                            d,
                            'writing_structure.timeline_era',
                            'user'
                          );
                          return d;
                        })
                      }
                    />
                  );
                })}
              </div>
              {config.writing_structure.timeline_era === 'Custom Timeline' && (
                <StudioInput
                  type="text"
                  value={config.writing_structure.custom_timeline}
                  onChange={(e) =>
                    commitUpdate((d) => {
                      d.writing_structure.custom_timeline = e.target.value;
                      d.field_sources = setFieldSource(d, 'writing_structure.timeline_era', 'user');
                      return d;
                    })
                  }
                  placeholder="စိတ်ကြိုက် အချိန်ကာလကို သတ်မှတ်ပါ..."
                  className={wellInputClass}
                />
              )}
              <StudioTextarea
                rows={2}
                value={config.writing_structure.chronology_notes}
                onChange={(e) =>
                  commitUpdate((d) => {
                    d.writing_structure.chronology_notes = e.target.value;
                    d.field_sources = setFieldSource(d, 'writing_structure.timeline_era', 'user');
                    return d;
                  })
                }
                placeholder="အချိန်အစဉ်အလာ၊ ဇာတ်ကောင်အသက်နှင့် အချိန်ကွာဟချက် မှတ်စုများ..."
                className={wellInputClass}
              />
            </div>
          </StudioFormField>

          <StudioFormField
            label="ဇာတ်သိမ်းပုံစံ"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['writing_structure.ending_style']} />
            }
          >
            <div className="flex flex-wrap gap-2">
              {ENDING_STYLE_OPTIONS.map((end) => {
                const active = config.writing_structure.ending_style === end;
                return (
                  <StudioSelectionChip
                    key={end}
                    label={end}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.writing_structure.ending_style = end;
                        d.field_sources = setFieldSource(
                          d,
                          'writing_structure.ending_style',
                          'user'
                        );
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>

          <StudioFormField
            label="ဘာသာစကား"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge
                source={config.field_sources['writing_structure.story_language']}
              />
            }
          >
            <div className="flex flex-wrap gap-2">
              {STORY_LANGUAGE_OPTIONS.map((lang) => {
                const active = config.writing_structure.story_language === lang;
                return (
                  <StudioSelectionChip
                    key={lang}
                    label={lang}
                    active={active}
                    className={active ? '' : wellChipClass}
                    onClick={() =>
                      commitUpdate((d) => {
                        d.writing_structure.story_language = lang;
                        d.field_sources = setFieldSource(
                          d,
                          'writing_structure.story_language',
                          'user'
                        );
                        return d;
                      })
                    }
                  />
                );
              })}
            </div>
          </StudioFormField>
          </>
        );
      case 'control':
        return (
          <>
          <StudioFormField
            label="စာဖတ်ပရိသတ်နှင့် အဆင့်သတ်မှတ်ချက်"
            requirement="optional"
            rightMeta={
              <StudioSourceBadge source={config.field_sources['story_control.audience_rating']} />
            }
          >
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                {AUDIENCE_RATING_OPTIONS.map((rating) => {
                  const active = config.story_control.audience_rating === rating;
                  return (
                    <StudioSelectionChip
                      key={rating}
                      label={rating}
                      active={active}
                      className={active ? '' : wellChipClass}
                      onClick={() =>
                        commitUpdate((d) => {
                          d.story_control.audience_rating = rating;
                          d.field_sources = setFieldSource(
                            d,
                            'story_control.audience_rating',
                            'user'
                          );
                          return d;
                        })
                      }
                    />
                  );
                })}
              </div>
              {config.story_control.audience_rating === 'Custom Content Boundaries' && (
                <StudioInput
                  type="text"
                  value={config.story_control.custom_content_boundaries}
                  onChange={(e) =>
                    commitUpdate((d) => {
                      d.story_control.custom_content_boundaries = e.target.value;
                      d.field_sources = setFieldSource(d, 'story_control.audience_rating', 'user');
                      return d;
                    })
                  }
                  placeholder="စိတ်ကြိုက် အကြောင်းအရာ ကန့်သတ်ချက်များ ထည့်သွင်းပါ..."
                  className={wellInputClass}
                />
              )}
            </div>
          </StudioFormField>

          {!embedded && (
            <StudioFormField
              label="ဇာတ်လမ်းဆက်စပ်မှု စည်းမျဉ်းများ"
              requirement="optional"
              rightMeta={
                <StudioSourceBadge source={config.field_sources['story_control.continuity_rules']} />
              }
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {CONTINUITY_RULE_OPTIONS.map((rule) => {
                  const enabled = config.story_control.continuity_rules.includes(rule);
                  return (
                    <StudioToggle
                      key={rule}
                      checked={enabled}
                      onChange={() =>
                        commitUpdate((d) => {
                          d.story_control.continuity_rules = toggleArrayOption(
                            d.story_control.continuity_rules,
                            rule
                          );
                          d.field_sources = setFieldSource(
                            d,
                            'story_control.continuity_rules',
                            'user'
                          );
                          return d;
                        })
                      }
                      label={rule}
                      className={enabled ? '' : wellChipClass}
                    />
                  );
                })}
              </div>
            </StudioFormField>
          )}

          <StudioFormField
            htmlFor="studio-custom-instructions"
            label="အထူးညွှန်ကြားချက်များ"
            requirement="optional"
            helperText="ဒါရိုက်တာ/စာရေးသူ မှတ်စုများ၊ အသားပေးလိုသော Motif များ၊ စည်းချက်နှုန်း သို့မဟုတ် မြန်မာစာပေ အရေးအသား ဦးစားပေးမှုများ။"
          >
            <StudioTextarea
              id="studio-custom-instructions"
              rows={3}
              data-testid="custom-instructions-input"
              value={config.story_control.custom_instructions}
              onChange={(e) =>
                commitUpdate((d) => {
                  d.story_control.custom_instructions = e.target.value;
                  return d;
                })
              }
              placeholder="သီးသန့် ဒါရိုက်တာ/စာရေးသူ ညွှန်ကြားချက်များ၊ ဇာတ်လမ်းအသွားအလာ သို့မဟုတ် မြန်မာစာပေ အရေးအသား လမ်းညွှန်ချက်များ..."
              className={wellInputClass}
            />
          </StudioFormField>
          </>
        );
    }
  };

  const activeMiniMeta = activeGroup
    ? MINI_CARD_GROUPS.find((g) => g.id === activeGroup) ?? null
    : null;
  const activeGroupConfigured = activeGroup
    ? Boolean(progress.sections.find((s) => s.id === activeGroup)?.configured)
    : false;

  const standardSectionsMeta: Array<{
    id: SectionId;
    number: string;
    title: string;
    subtitle: string;
    configured: boolean;
    icon: React.ReactNode;
  }> = [
    {
      id: 'foundation',
      number: '01',
      title: 'ဇာတ်လမ်း အခြေခံတည်ဆောက်ပုံ',
      subtitle: 'ဇာတ်လမ်းအရင်းအမြစ်၊ အမျိုးအစား၊ လေသံ၊ ဇာတ်အိမ်ဖွဲ့စည်းပုံ၊ ပဋိပက္ခနှင့် အကြောင်းအရာ',
      configured: progress.sections[0].configured,
      icon: <Compass className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'writing',
      number: '02',
      title: 'ရေးသားဟန်နှင့် ဖွဲ့စည်းပုံ',
      subtitle: 'ရေးသားဟန်၊ ရှုထောင့်၊ ဝတ္ထုအရှည်၊ အချိန်ကာလ၊ ဇာတ်သိမ်းနှင့် ဘာသာစကား',
      configured: progress.sections[1].configured,
      icon: <PenTool className="w-4 h-4" strokeWidth={1.75} />,
    },
    {
      id: 'control',
      number: '03',
      title: 'ဖန်တီးမှု ထိန်းချုပ်ချက်များ',
      subtitle: 'စာဖတ်ပရိသတ် အဆင့်သတ်မှတ်ချက်၊ ဇာတ်လမ်းဆက်စပ်မှု စည်းမျဉ်းနှင့် အထူးညွှန်ကြားချက်',
      configured: progress.sections[2].configured,
      icon: <ShieldCheck className="w-4 h-4" strokeWidth={1.75} />,
    },
  ];

  return (
    <div
      data-testid="my-own-story-studio"
      className={`${compactMiniCards ? 'space-y-1.5 sm:space-y-2.5 pt-0' : embedded ? 'space-y-2 pt-0' : 'space-y-4 pt-3'} min-w-0`}
    >
      {compactMiniCards ? (
        <section
          data-testid="story-optional-settings-collapsible"
          className="rounded-xl bg-[#1D130D] border border-white/[0.08] p-2 sm:p-3.5 space-y-1.5 sm:space-y-2.5 min-w-0 shadow-[0_8px_24px_rgba(0,0,0,0.26)]"
        >
          {/* Compact Toolbar Header */}
          <div className="flex items-center justify-between gap-1 min-w-0">
            <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
              <span className="text-[11.5px] sm:text-[13px] font-semibold text-[#F6F1E7] whitespace-nowrap">
                <span className="sm:hidden">ဆက်တင်</span>
                <span className="hidden sm:inline">အဆင့်မြင့် ဆက်တင်</span>
              </span>
              <span
                data-testid="studio-progress-pill"
                className="text-[10px] sm:text-[10.5px] font-mono text-[#E6C775] tabular-nums shrink-0"
              >
                {progress.completedCount}/{progress.totalSections}
              </span>
            </div>
          </div>

          {/* AI Auto Card Box with Inside ON/OFF Toggle Button */}
          <div className="grid grid-cols-1 gap-1.5 sm:gap-2 min-w-0">
            {/* AI အလိုအလျောက် Card Box */}
            <div
              data-testid="ai-auto-card-box"
              data-enabled={aiAutoEnabled ? 'true' : 'false'}
              className={`rounded-lg border px-1.5 py-1 sm:px-2.5 sm:py-1.5 flex items-center justify-between gap-1.5 min-w-0 transition-colors ${
                aiAutoEnabled
                  ? 'bg-[#17130A] border-[#C9A24D]/45'
                  : 'bg-[#150D09]/90 border-white/[0.08]'
              }`}
            >
              <button
                type="button"
                data-testid="ai-auto-configure-btn"
                onClick={handleAiAutoConfigure}
                disabled={isBusy}
                className="min-w-0 flex-1 inline-flex items-center gap-1 sm:gap-1.5 text-left text-[10.5px] sm:text-xs font-medium text-[#F6F1E7] hover:text-[#E6C775] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-50"
              >
                <Wand2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
                <span className="leading-[1.35] truncate">AI အလိုအလျောက်</span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={aiAutoEnabled}
                aria-label="AI အလိုအလျောက် ON/OFF"
                data-testid="ai-auto-toggle-btn"
                disabled={isBusy}
                onClick={() => handleToggleAiAuto(!aiAutoEnabled)}
                className={`shrink-0 min-h-[24px] sm:min-h-[26px] px-1.5 sm:px-2 py-0.5 rounded-md border font-mono text-[9.5px] sm:text-[10px] font-semibold inline-flex items-center gap-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
                  aiAutoEnabled
                    ? 'bg-[#C9A24D] border-[#DFC070] text-[#130C08]'
                    : 'bg-[#261811] border-white/[0.14] text-[#A4A19A] hover:border-white/25 hover:text-[#F6F1E7]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-1.5 h-1.5 rounded-full ${
                    aiAutoEnabled ? 'bg-[#130C08]' : 'bg-[#71717A]'
                  }`}
                />
                <span>{aiAutoEnabled ? 'ON' : 'OFF'}</span>
              </button>
            </div>
          </div>

          {/* Slim Progress Indicator */}
          <div className="w-full h-[2px] rounded-full bg-white/[0.06] overflow-hidden">
            <div
              className="h-full bg-[#C9A24D] transition-all duration-300"
              style={{ width: `${Math.max(8, progress.percent)}%` }}
            />
          </div>

          {/* 3 Compact Horizontal Mini Button Cards */}
          <div
            role="group"
            aria-label="အဆင့်မြင့် ဆက်တင် အုပ်စု (၃) ခု"
            data-testid="studio-mini-cards-grid"
            className="grid grid-cols-3 gap-1 sm:gap-1.5"
          >
            {MINI_CARD_GROUPS.map((group) => {
              const Icon = group.icon;
              const isActive = activeGroup === group.id;
              const configured = Boolean(progress.sections.find((s) => s.id === group.id)?.configured);
              return (
                <button
                  key={group.id}
                  type="button"
                  data-testid={`studio-accordion-${group.id}`}
                  data-mini-card={group.id}
                  aria-expanded={isActive}
                  aria-pressed={isActive}
                  title={group.fullTitle}
                  onClick={() => setActiveGroup((prev) => (prev === group.id ? null : group.id))}
                  className={`h-[44px] sm:h-[50px] px-1 sm:px-2 py-1 sm:py-1.5 rounded-lg border flex flex-col justify-between items-start text-left transition-all min-w-0 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] ${
                    isActive
                      ? 'bg-[#1B160B] border-[#DFC070] text-[#F6E3A6] shadow-[0_0_0_1px_rgba(223,192,112,0.28)]'
                      : configured
                      ? 'bg-[#0E1512] border-[#4ADE80]/35 text-[#E4E4E7] hover:border-[#C9A24D]/55'
                      : 'bg-[#120B08] border-white/[0.08] text-[#B5B9C6] hover:border-[#C9A24D]/45 hover:text-[#F6F1E7]'
                  }`}
                >
                  <div className="flex items-center justify-between w-full gap-0.5">
                    <Icon
                      className={`w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0 ${
                        isActive ? 'text-[#DFC070]' : configured ? 'text-[#4ADE80]' : 'text-[#A4A19A]'
                      }`}
                      strokeWidth={1.75}
                    />
                    <span className="inline-flex items-center gap-0.5 font-mono text-[9.5px] sm:text-[10px] leading-none tabular-nums">
                      <span>{group.number}</span>
                      {configured && (
                        <span
                          aria-label="သတ်မှတ်ပြီး"
                          className="w-1.5 h-1.5 rounded-full bg-[#4ADE80] shrink-0"
                        />
                      )}
                    </span>
                  </div>
                  <span className="block w-full text-[10px] sm:text-[10.5px] font-medium leading-tight truncate">
                    <span className="sm:hidden">{group.mobileLabel}</span>
                    <span className="hidden sm:inline">{group.shortLabel}</span>
                  </span>
                </button>
              );
            })}
          </div>

          {aiMessage && (
            <StudioNotice tone="info" role="status" testId="ai-auto-config-feedback" className="py-1.5 text-[11px]">
              {aiMessage}
            </StudioNotice>
          )}

          {/* Active Selected Settings Group Panel (Only Selected Group Displayed) */}
          {activeGroup && activeMiniMeta && (
            <div
              id={`studio-section-${activeGroup}`}
              data-testid={`studio-active-group-${activeGroup}`}
              className="rounded-xl border border-[#C9A24D]/35 bg-[#120B08] p-2.5 sm:p-3.5 space-y-3 min-w-0"
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-semibold text-[#F6E3A6] truncate">
                    {activeMiniMeta.fullTitle}
                  </span>
                  {activeGroupConfigured && (
                    <StudioStatusBadge
                      tone="success"
                      icon={<CheckCircle2 className="w-2.5 h-2.5" strokeWidth={2} />}
                      label="သတ်မှတ်ပြီး"
                    />
                  )}
                </div>
                <button
                  type="button"
                  data-testid="studio-close-active-group-btn"
                  aria-label="ဆက်တင်အုပ်စု ပိတ်ရန်"
                  onClick={() => setActiveGroup(null)}
                  className="min-w-[28px] min-h-[28px] px-1.5 rounded-lg inline-flex items-center justify-center gap-1 text-[11px] text-[#A4A19A] hover:text-[#F6F1E7] hover:bg-white/[0.06] transition-colors shrink-0"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span className="hidden sm:inline">ပိတ်</span>
                </button>
              </div>

              <div className="space-y-3">{renderSectionBody(activeGroup)}</div>
            </div>
          )}
        </section>
      ) : (
        <>
          {/* Studio Toolbar + Progress Indicator */}
          <div
            className={`rounded-xl ${
              embedded ? 'bg-[#160E0A] p-3 space-y-2' : 'bg-[#130C08] p-4 space-y-3.5'
            } border border-white/[0.08] min-w-0`}
          >
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs sm:text-[13px] font-semibold text-[#F4F4F5]">
                    Story Studio · ဇာတ်လမ်းဖွဲ့စည်းမှု
                  </span>
                  <span
                    data-testid="studio-progress-pill"
                    className="text-[11px] font-mono text-[#E6C775] tabular-nums"
                  >
                    {progress.completedCount}/{progress.totalSections}
                  </span>
                </div>
                {!embedded && (
                  <p className="text-[11px] text-[#A1A1AA] leading-snug">
                    အောက်ပါအပိုင်းများကို ဖွင့်၍ ပြင်ဆင်နိုင်သည် သို့မဟုတ် AI ဖြင့် အလိုအလျောက်ဖြည့်နိုင်သည်။
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <StudioButton
                  variant="secondary"
                  size={embedded ? 'sm' : 'md'}
                  data-testid="ai-auto-configure-btn"
                  onClick={handleAiAutoConfigure}
                  disabled={isBusy}
                  leftIcon={<Wand2 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
                >
                  AI အလိုအလျောက်
                </StudioButton>
              </div>
            </div>

            <div className="space-y-2">
              <div className="w-full h-1 rounded-full bg-white/[0.06] overflow-hidden">
                <div
                  className="h-full bg-[#C9A24D] transition-all duration-300"
                  style={{ width: `${Math.max(8, progress.percent)}%` }}
                />
              </div>
              {!embedded && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {progress.sections.map((sec) => (
                    <StudioSelectionChip
                      key={sec.id}
                      active={sec.configured}
                      label={`${sec.number} · ${sec.title}`}
                      onClick={() => openAndFocusSection(sec.id)}
                      className={sec.configured ? '' : 'bg-[#1C120D]'}
                    />
                  ))}
                </div>
              )}
            </div>

            {(!embedded || aiMessage) && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06] text-[10.5px]">
                {!embedded && (
                  <div className="flex flex-wrap items-center gap-2">
                    <StudioSourceBadge source="user" />
                    <span className="text-[#8E8E98]">ကိုယ်တိုင်သတ်မှတ်</span>
                    <StudioSourceBadge source="ai" />
                    <span className="text-[#8E8E98]">AI အလိုအလျောက်</span>
                  </div>
                )}
                {aiMessage && (
                  <StudioNotice tone="info" role="status" testId="ai-auto-config-feedback" className="py-1.5">
                    {aiMessage}
                  </StudioNotice>
                )}
              </div>
            )}
          </div>

          {standardSectionsMeta.map((sec) => (
            <div key={sec.id} id={`studio-section-${sec.id}`}>
              <StudioCollapsible
                variant={sectionVariant}
                open={expandedSections[sec.id]}
                onOpenChange={() => toggleSection(sec.id)}
                toggleTestId={`studio-accordion-${sec.id}`}
                icon={sec.icon}
                title={buildSectionTitle(sec.number, sec.title, sec.configured)}
                subtitle={embedded ? undefined : sec.subtitle}
                bodyClassName={sectionBodyClass}
              >
                {renderSectionBody(sec.id)}
              </StudioCollapsible>
            </div>
          ))}
        </>
      )}
    </div>
  );
};
