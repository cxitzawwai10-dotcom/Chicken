import React, { useMemo } from 'react';
import { BookMarked, Play, Save } from 'lucide-react';
import { buildStoryBiblePreviewData } from '../../core/storyStudioConfig';
import type { MyOwnStoryConfig, StoryInputForm } from '../../core/types';
import {
  StudioButton,
  StudioModal,
  StudioSourceBadge,
} from '../ui/StudioPrimitives';

interface StoryBiblePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  studioConfig: MyOwnStoryConfig;
  storyInput: StoryInputForm;
  titleId: string;
  closeTestId?: string;
  doneTestId?: string;
  mode?: 'configure' | 'review';
  isBusy?: boolean;
  showStartProduction?: boolean;
  testId?: string;
  onSaveDraft?: () => Promise<void>;
  onStartProduction?: () => Promise<void>;
}

export const StoryBiblePreviewModal: React.FC<StoryBiblePreviewModalProps> = ({
  isOpen,
  onClose,
  studioConfig,
  storyInput,
  titleId,
  closeTestId = 'close-bible-preview-btn',
  doneTestId,
  mode = 'configure',
  isBusy = false,
  showStartProduction = false,
  testId = 'story-bible-preview-modal',
  onSaveDraft,
  onStartProduction,
}) => {
  const biblePreview = useMemo(
    () => buildStoryBiblePreviewData(studioConfig, storyInput),
    [studioConfig, storyInput]
  );

  const footer =
    mode === 'review' ? (
      <StudioButton
        variant="primary"
        size="md"
        data-testid={doneTestId ?? closeTestId}
        onClick={onClose}
      >
        စစ်ဆေးမှု ပြီးစီးပါပြီ
      </StudioButton>
    ) : (
      <div className="w-full flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <StudioButton variant="secondary" size="md" onClick={onClose}>
          ဆက်တင်ပြန်ပြင်ရန်
        </StudioButton>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {onSaveDraft && (
            <StudioButton
              variant="outline"
              size="md"
              onClick={async () => {
                await onSaveDraft();
                onClose();
              }}
              disabled={isBusy}
              leftIcon={<Save className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              မူကြမ်းသိမ်းမည်
            </StudioButton>
          )}
          {showStartProduction && onStartProduction && (
            <StudioButton
              variant="primary"
              size="md"
              onClick={async () => {
                onClose();
                await onStartProduction();
              }}
              disabled={isBusy || !storyInput.raw_idea.trim()}
              leftIcon={<Play className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              ဝတ္ထုစတင် ဖန်တီးမည်
            </StudioButton>
          )}
        </div>
      </div>
    );

  return (
    <StudioModal
      isOpen={isOpen}
      onClose={onClose}
      titleId={titleId}
      title="ဇာတ်လမ်းမဖန်တီးမီ Story Bible အကြိုကြည့်ရှုခြင်း"
      subtitle="ဝတ္ထုဖန်တီးမှုကို လမ်းညွှန်ပေးမည့် ကမ္ဘာတည်ဆောက်ပုံ၊ နေရာများ၊ ဇာတ်ကောင်များနှင့် ပဋိပက္ခများ"
      icon={<BookMarked className="w-5 h-5 text-[#C9A24D]" strokeWidth={1.75} />}
      closeLabel="Story Bible ပိတ်ရန်"
      closeTestId={closeTestId}
      testId={testId}
      maxWidthClass="max-w-3xl"
      footer={footer}
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၁. ကမ္ဘာတည်ဆောက်ပုံ</span>
            <StudioSourceBadge source={biblePreview.worldSetting.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">{biblePreview.worldSetting.value}</p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <span className="block font-semibold text-[#E6C775]">
            ၂. နေရာများ ({biblePreview.locations.length})
          </span>
          {biblePreview.locations.length === 0 ? (
            <p className="text-[#A1A1AA]">သီးသန့်နေရာများ မထည့်သွင်းရသေးပါ။</p>
          ) : (
            <ul className="space-y-1 text-[#E4E4E7]">
              {biblePreview.locations.map((loc) => (
                <li key={loc.location_id}>
                  <strong className="text-[#E6C775] font-medium">{loc.name || 'အမည်မသတ်မှတ်'}</strong>{' '}
                  <span className="text-[#A1A1AA]">
                    (
                    {[loc.city_town_village, loc.country].filter(Boolean).join(', ') ||
                      (loc.is_fictional ? 'စိတ်ကူးယဉ်နေရာ' : 'အပြင်လောကနေရာ')}
                    )
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၃. လောကစည်းမျဉ်းများ</span>
            <StudioSourceBadge source={biblePreview.worldRules.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            {biblePreview.worldRules.items.length > 0
              ? biblePreview.worldRules.items.join(' · ')
              : 'သဘာဝကျသော မူလစည်းမျဉ်းများ'}
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၄. နောက်ခံသမိုင်းကြောင်း</span>
            <StudioSourceBadge source={biblePreview.worldHistory.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            {biblePreview.worldHistory.items.length > 0
              ? biblePreview.worldHistory.items.join(' · ')
              : 'မသတ်မှတ်ရသေး'}
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၅. အဖွဲ့အစည်းများ</span>
            <StudioSourceBadge source={biblePreview.factions.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            {biblePreview.factions.items.length > 0
              ? biblePreview.factions.items.join(' · ')
              : 'မသတ်မှတ်ရသေး'}
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၆. ယဉ်ကျေးမှုနှင့် လူမှုအသိုင်းအဝိုင်း</span>
            <StudioSourceBadge source={biblePreview.cultureSociety.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            {biblePreview.cultureSociety.items.length > 0
              ? biblePreview.cultureSociety.items.join(' · ')
              : 'သဘာဝကျသော ယဉ်ကျေးမှုနောက်ခံ'}
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5 md:col-span-2">
          <span className="block font-semibold text-[#E6C775]">
            ၇. ဇာတ်ကောင်အချက်အလက်များ ({biblePreview.characterProfiles.length})
          </span>
          {biblePreview.characterProfiles.length === 0 ? (
            <p className="text-[#A1A1AA]">
              ပုံစံ: {studioConfig.characters_config.character_mode}
              {storyInput.main_characters ? ` (${storyInput.main_characters})` : ''}
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              {biblePreview.characterProfiles.map((cp) => (
                <div
                  key={cp.profile_id}
                  className="rounded-lg border border-white/[0.08] bg-[#1C120D] p-2.5 space-y-0.5"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-semibold text-[#F4F4F5]">
                      {cp.name || 'အမည်မသတ်မှတ်'} {cp.age ? `(${cp.age})` : ''}
                    </span>
                    <StudioSourceBadge source={cp.source} />
                  </div>
                  {cp.personality && (
                    <p className="text-[11px] text-[#A1A1AA]">{cp.personality}</p>
                  )}
                  {cp.character_arc && (
                    <p className="text-[11px] text-[#8E8E98]">တိုးတက်မှုလမ်းကြောင်း: {cp.character_arc}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၈. အချိန်ကာလ</span>
            <StudioSourceBadge source={biblePreview.timeline.source} />
          </div>
          <p className="text-[#E4E4E7]">{biblePreview.timeline.era}</p>
          {biblePreview.timeline.notes && (
            <p className="text-[11px] text-[#A1A1AA]">{biblePreview.timeline.notes}</p>
          )}
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">၉. အဓိကပဋိပက္ခများ</span>
            <StudioSourceBadge source={biblePreview.mainConflicts.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            {biblePreview.mainConflicts.items.length > 0
              ? biblePreview.mainConflicts.items.join(' · ')
              : 'မသတ်မှတ်ရသေး'}
          </p>
        </div>

        <div className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 space-y-1.5 md:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">
              ၁၀. အဓိကအကြောင်းအရာနှင့် ရေးသားမှုစည်းမျဉ်းများ
            </span>
            <StudioSourceBadge source={biblePreview.storyThemes.source} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed">
            အကြောင်းအရာများ:{' '}
            {biblePreview.storyThemes.items.length > 0
              ? biblePreview.storyThemes.items.join(' · ')
              : 'မသတ်မှတ်ရသေး'}
          </p>
          <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
            ဟန်: {biblePreview.writingStyle} · ရှုထောင့်: {biblePreview.narrativePerspective} · ဘာသာစကား:{' '}
            {biblePreview.language} · အဆင့်သတ်မှတ်ချက်: {biblePreview.audienceRating} · ဆက်စပ်မှုစည်းမျဉ်း:{' '}
            {biblePreview.continuityRules.length} ခု
          </p>
        </div>
      </div>
    </StudioModal>
  );
};
