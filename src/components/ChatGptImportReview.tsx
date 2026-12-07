import React, { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  FileText,
  Layers,
  Lock,
  MapPin,
  Package,
  Palette,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  CHATGPT_ANIMATION_TYPE_OPTIONS,
  getChatGptAnimationTypeOption,
  type ChatGptAnimationTypeId,
} from '../core/chatgptAssistantPrompts';
import { updateDraftImportMetadata } from '../core/chatgptImportParser';
import type {
  ChatGptEditableMetadata,
  ChatGptFieldSource,
  ChatGptImportRecord,
} from '../core/types';
import {
  StudioButton,
  StudioCard,
  StudioFormField,
  StudioInput,
  StudioNotice,
  StudioSourceBadge,
  StudioStatusBadge,
  StudioTextarea,
  type StudioSourceKind,
} from './ui/StudioPrimitives';

interface ChatGptImportReviewProps {
  draft: ChatGptImportRecord;
  isBusy: boolean;
  isAlreadyConfirmed?: boolean;
  wizardMode?: boolean;
  selectedAnimationType?: ChatGptAnimationTypeId | null;
  onSelectAnimationType?: (animationType: ChatGptAnimationTypeId) => void;
  onUpdateDraft: (next: ChatGptImportRecord) => void;
  onConfirmImport: () => Promise<void>;
  onCancelReview: () => void;
}

function mapChatGptSource(source?: ChatGptFieldSource): StudioSourceKind {
  switch (source) {
    case 'IMPORTED':
      return 'imported';
    case 'AUTO_DETECTED':
      return 'auto_detected';
    case 'MANUAL':
      return 'user';
    case 'AUTO':
    default:
      return 'auto';
  }
}

export const ChatGptImportReview: React.FC<ChatGptImportReviewProps> = ({
  draft,
  isBusy,
  isAlreadyConfirmed = false,
  wizardMode = false,
  selectedAnimationType = null,
  onSelectAnimationType,
  onUpdateDraft,
  onConfirmImport,
  onCancelReview,
}) => {
  const [isEditing, setIsEditing] = useState(false);
  const [showFullStory, setShowFullStory] = useState(false);

  const meta = draft.edited_metadata;
  const parsed = draft.parsed_data;
  const vis = draft.imported_visual_style;
  const src = draft.field_sources;
  const resolvedAnimationOption =
    getChatGptAnimationTypeOption(selectedAnimationType) ??
    getChatGptAnimationTypeOption(draft.selected_animation_type);
  const isAnimationTypeMissing = !resolvedAnimationOption;

  const updateMetaField = <K extends keyof ChatGptEditableMetadata>(
    field: K,
    value: ChatGptEditableMetadata[K]
  ) => {
    onUpdateDraft(updateDraftImportMetadata(draft, { [field]: value }));
  };

  const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  };

  return (
    <StudioCard
      variant="accent"
      data-testid="chatgpt-import-review"
      className="p-4 sm:p-6 space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.08] pb-3.5">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <StudioStatusBadge
              tone={isAlreadyConfirmed ? 'success' : 'active'}
              label={
                isAlreadyConfirmed
                  ? 'အတည်ပြုပြီး ChatGPT ဇာတ်လမ်း'
                  : 'တင်သွင်းမှု စစ်ဆေးခြင်း · အတည်ပြုရန် စောင့်ဆိုင်းနေ'
              }
            />
            <span className="text-[11px] font-mono text-[#A1A1AA] tabular-nums">
              {draft.original_filename} · {formatSize(draft.file_size_bytes)} · တိကျမှု:{' '}
              {draft.parse_confidence.toUpperCase()} (
              {parsed.export_scenario === 'story_with_style'
                ? 'ဇာတ်လမ်း + ရုပ်ထွက်ပုံစံ'
                : parsed.export_scenario === 'story_only'
                ? 'ဇာတ်လမ်းသီးသန့်'
                : 'ရိုးရိုးစာသား'}
              )
            </span>
          </div>
          <h3 className="font-serif text-base sm:text-lg font-semibold text-[#F4F4F5] leading-snug tracking-tight">
            {meta.title || parsed.title}
          </h3>
          <p className="text-xs text-[#A1A1AA] leading-relaxed">
            တင်သွင်းထားသော ဇာတ်လမ်းအချက်အလက်များနှင့် ရုပ်ထွက်ပုံစံများကို စစ်ဆေးပါ။ မူရင်းစာသားကို ပြောင်းလဲခြင်းမရှိဘဲ ထိန်းသိမ်းထားပါသည်။
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <StudioButton
            variant="secondary"
            size="md"
            data-testid="chatgpt-toggle-edit-btn"
            onClick={() => setIsEditing((v) => !v)}
            disabled={isBusy}
            leftIcon={<Edit3 className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
          >
            {isEditing ? 'ပြင်ဆင်မှု ပြီးစီးပါပြီ' : 'အချက်အလက် ပြင်ဆင်ရန်'}
          </StudioButton>
        </div>
      </div>

      {/* Warnings / Parser Notices */}
      {draft.warnings.length > 0 && (
        <StudioNotice
          tone="warning"
          role="status"
          title="တင်သွင်းမှု မှတ်ချက်များ"
          icon={<AlertTriangle className="w-4 h-4 shrink-0 text-[#F59E0B]" strokeWidth={1.75} />}
        >
          <ul className="list-disc pl-4 space-y-0.5 text-[#FCD34D]">
            {draft.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </StudioNotice>
      )}

      {/* Editable Metadata Form (never mutates original_story_immutable) */}
      {isEditing && (
        <div
          data-testid="chatgpt-edit-metadata-form"
          className="bg-[#1C120D] border border-[#C9A24D]/35 rounded-xl p-4 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
            <p className="text-xs font-semibold text-[#E6C775]">
              တင်သွင်းထားသော ဇာတ်လမ်းအချက်အလက် ပြင်ဆင်ရန် (မူရင်းစာသား မပြောင်းလဲပါ)
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <StudioFormField htmlFor="cgpt-edit-title" label="ခေါင်းစဉ်">
              <StudioInput
                id="cgpt-edit-title"
                data-testid="chatgpt-edit-title-input"
                type="text"
                value={meta.title}
                onChange={(e) => updateMetaField('title', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-genre" label="အမျိုးအစား (ကော်မာခံ၍)">
              <StudioInput
                id="cgpt-edit-genre"
                data-testid="chatgpt-edit-genre-input"
                type="text"
                value={meta.genre}
                onChange={(e) => updateMetaField('genre', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-themes" label="အဓိကအကြောင်းအရာ">
              <StudioInput
                id="cgpt-edit-themes"
                type="text"
                value={meta.themes}
                onChange={(e) => updateMetaField('themes', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-setting" label="နေရာနှင့် ခေတ်ကာလ">
              <StudioInput
                id="cgpt-edit-setting"
                type="text"
                value={meta.setting_and_era}
                onChange={(e) => updateMetaField('setting_and_era', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-tone" label="ဇာတ်လမ်းလေသံ">
              <StudioInput
                id="cgpt-edit-tone"
                type="text"
                value={meta.story_tone}
                onChange={(e) => updateMetaField('story_tone', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-chapters" label="အခန်းအရေအတွက် (၂–၁၂)">
              <StudioInput
                id="cgpt-edit-chapters"
                type="number"
                min={2}
                max={12}
                value={meta.target_chapters}
                onChange={(e) =>
                  updateMetaField(
                    'target_chapters',
                    Math.max(2, Math.min(12, Number(e.target.value) || 3))
                  )
                }
                className="tabular-nums"
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-synopsis" label="အကျဉ်းချုပ်" className="md:col-span-2">
              <StudioTextarea
                id="cgpt-edit-synopsis"
                rows={3}
                value={meta.synopsis}
                onChange={(e) => updateMetaField('synopsis', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-continuity" label="ဇာတ်လမ်းဆက်စပ်မှု မှတ်စု">
              <StudioTextarea
                id="cgpt-edit-continuity"
                rows={2}
                value={meta.story_continuity_notes}
                onChange={(e) => updateMetaField('story_continuity_notes', e.target.value)}
              />
            </StudioFormField>
            <StudioFormField htmlFor="cgpt-edit-custom-style" label="ရုပ်ထွက်ပုံစံ ညွှန်ကြားချက်">
              <StudioTextarea
                id="cgpt-edit-custom-style"
                rows={2}
                value={meta.custom_style_instructions}
                onChange={(e) => updateMetaField('custom_style_instructions', e.target.value)}
              />
            </StudioFormField>
          </div>
        </div>
      )}

      {/* 1. STORY PREVIEW */}
      <div className="space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E6C775]">
          <BookOpen className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
          <span>ဇာတ်လမ်း အကြိုစစ်ဆေးခြင်း</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">ခေါင်းစဉ်</span>
              <StudioSourceBadge source={mapChatGptSource(src.title)} />
            </div>
            <p className="text-[#F4F4F5] font-semibold">{meta.title || parsed.title}</p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">ဘာသာစကား</span>
              <StudioSourceBadge source={mapChatGptSource(src.language)} />
            </div>
            <p className="text-[#F4F4F5] font-medium">{parsed.detected_language}</p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">အခန်းအရေအတွက်</span>
              <StudioSourceBadge source={mapChatGptSource(src.target_chapters)} />
            </div>
            <p className="text-[#F4F4F5] font-medium tabular-nums">
              {meta.target_chapters} ခန်း ({parsed.chapters.length} ခန်း စစ်ဆေးပြီး)
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">အမျိုးအစား</span>
              <StudioSourceBadge source={mapChatGptSource(src.genre)} />
            </div>
            <p className="text-[#F4F4F5]">{meta.genre || 'Cinematic Drama'}</p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">နေရာနှင့် ခေတ်ကာလ</span>
              <StudioSourceBadge source={mapChatGptSource(src.setting_and_era)} />
            </div>
            <p className="text-[#F4F4F5]">{meta.setting_and_era}</p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#A1A1AA]">လေသံနှင့် ရှုထောင့်</span>
              <StudioSourceBadge source={mapChatGptSource(src.story_tone)} />
            </div>
            <p className="text-[#F4F4F5]">
              {meta.story_tone} · {meta.narrative_perspective}
            </p>
          </div>
        </div>

        {/* Synopsis */}
        <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#E6C775]">အကျဉ်းချုပ်</span>
            <StudioSourceBadge source={mapChatGptSource(src.synopsis)} />
          </div>
          <p className="text-[#E4E4E7] leading-relaxed whitespace-pre-wrap">{meta.synopsis}</p>
        </div>

        {/* Immutable Original Story Prose */}
        <div className="bg-[#130C08] border border-[#C9A24D]/30 rounded-xl p-3.5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />
              <span className="font-semibold text-[#E6C775]">
                မူရင်း တင်သွင်းဇာတ်လမ်းစာသား (မပြောင်းလဲနိုင်)
              </span>
              <StudioSourceBadge source={mapChatGptSource(src.original_story)} />
            </div>
            <StudioButton
              variant="secondary"
              size="sm"
              onClick={() => setShowFullStory((v) => !v)}
              leftIcon={<Eye className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
            >
              {showFullStory ? 'ဇာတ်လမ်းခေါက်သိမ်းရန်' : 'ဇာတ်လမ်းအပြည့်အစုံ ကြည့်ရန်'}
            </StudioButton>
          </div>
          <p
            data-testid="chatgpt-immutable-story-text"
            className={`text-[#D4D4D8] leading-[1.7] whitespace-pre-wrap ${
              showFullStory ? '' : 'line-clamp-5'
            }`}
          >
            {draft.original_story_immutable}
          </p>
        </div>

        {/* Chapters, Characters, Locations, Props summary grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-[#C9A24D]" />
                အခန်းဖွဲ့စည်းပုံ ({parsed.chapters.length})
              </span>
              <StudioSourceBadge source={mapChatGptSource(src.target_chapters)} />
            </div>
            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {parsed.chapters.map((ch) => (
                <div
                  key={ch.chapter_number}
                  className="p-2.5 rounded-lg bg-[#1C120D] border border-white/[0.06]"
                >
                  <p className="font-semibold text-[#E6C775]">
                    အခန်း {ch.chapter_number}: {ch.title}
                  </p>
                  <p className="text-[#A1A1AA] mt-0.5">{ch.objective}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-[#C9A24D]" />
                ဇာတ်ကောင်အချက်အလက် ({parsed.characters.length})
              </span>
              <StudioSourceBadge source={mapChatGptSource(src.characters)} />
            </div>
            {parsed.characters.length === 0 ? (
              <p className="text-[#A1A1AA] leading-relaxed">
                ဇာတ်ကောင်စာရင်း သီးသန့်မပါရှိပါ — ဇာတ်လမ်းစာသားထဲမှ အလိုအလျောက် ထုတ်ယူပါမည်။
              </p>
            ) : (
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {parsed.characters.map((ch, idx) => (
                  <div
                    key={`${ch.name}_${idx}`}
                    className="p-2.5 rounded-lg bg-[#1C120D] border border-white/[0.06]"
                  >
                    <p className="font-semibold text-[#F4F4F5]">
                      {ch.name}{' '}
                      {ch.role && <span className="text-[#E6C775] font-normal">· {ch.role}</span>}
                    </p>
                    <p className="text-[#A1A1AA] mt-0.5">
                      {[ch.appearance, ch.clothing].filter(Boolean).join(' · ') || ch.personality}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#C9A24D]" />
                ပတ်ဝန်းကျင်နှင့် နေရာများ ({parsed.environments_locations.length})
              </span>
              <StudioSourceBadge source={mapChatGptSource(src.locations)} />
            </div>
            {parsed.environments_locations.length === 0 ? (
              <p className="text-[#A1A1AA] leading-relaxed">
                နေရာစာရင်း သီးသန့်မပါရှိပါ — &quot;{meta.setting_and_era}&quot; မှတဆင့် သတ်မှတ်ပါမည်။
              </p>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {parsed.environments_locations.map((loc, idx) => (
                  <div
                    key={`${loc.name}_${idx}`}
                    className="p-2.5 rounded-lg bg-[#1C120D] border border-white/[0.06]"
                  >
                    <p className="font-semibold text-[#F4F4F5]">
                      {loc.name}{' '}
                      {loc.region_or_era && (
                        <span className="text-[#A1A1AA] font-normal">· {loc.region_or_era}</span>
                      )}
                    </p>
                    <p className="text-[#A1A1AA] mt-0.5">
                      {[loc.visual_details, loc.atmosphere].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[#F4F4F5] flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-[#C9A24D]" />
                ပစ္စည်းများနှင့် ဆက်စပ်မှု ({parsed.props.length})
              </span>
              <StudioSourceBadge source={mapChatGptSource(src.props)} />
            </div>
            {parsed.props.length === 0 ? (
              <p className="text-[#A1A1AA] leading-relaxed">
                {meta.story_continuity_notes ||
                  'သီးသန့်ပစ္စည်းစာရင်း မပါရှိပါ။ ဇာတ်လမ်းစာသားအတိုင်း ဆက်စပ်မှု ထိန်းသိမ်းပါမည်။'}
              </p>
            ) : (
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {parsed.props.map((pr, idx) => (
                  <div
                    key={`${pr.name}_${idx}`}
                    className="p-2.5 rounded-lg bg-[#1C120D] border border-white/[0.06]"
                  >
                    <p className="font-semibold text-[#F4F4F5]">
                      {pr.name}{' '}
                      {pr.owner && (
                        <span className="text-[#A1A1AA] font-normal">· ပိုင်ရှင်: {pr.owner}</span>
                      )}
                    </p>
                    <p className="text-[#A1A1AA] mt-0.5">
                      {[pr.description, pr.narrative_role].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 2. PROJECT ANIMATION TYPE & IMPORTED VISUAL STYLE HINTS */}
      <div className="space-y-3 pt-2 border-t border-white/[0.08]">
        <div className="bg-[#130C08] border border-[#C9A24D]/30 rounded-xl p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-[#E6C775]">
                ပရောဂျက် Animation Type — CHATGPT အကူအညီ စနစ်
              </p>
              <p className="text-[11px] text-[#A1A1AA]">
                တင်သွင်းမှု အတည်မပြုမီ Animation Type ကို စစ်ဆေးပါ။ AI မှ အလိုအလျောက် ပြောင်းလဲခြင်း မပြုပါ။
              </p>
            </div>
            <span data-testid="chatgpt-review-selected-animation-type">
              <StudioStatusBadge
                tone={resolvedAnimationOption ? 'active' : 'warning'}
                label={
                  resolvedAnimationOption
                    ? `${resolvedAnimationOption.myanmarNumber} ${resolvedAnimationOption.displayLabel}`
                    : 'မရွေးချယ်ရသေး — အောက်တွင် ၁ မျိုး ရွေးပါ'
                }
              />
            </span>
          </div>

          {onSelectAnimationType && (
            <div
              role="radiogroup"
              aria-label="တင်သွင်းမှု အတည်မပြုမီ Animation Type စစ်ဆေးရန်"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2"
            >
              {CHATGPT_ANIMATION_TYPE_OPTIONS.map((opt) => {
                const isSelected = resolvedAnimationOption?.id === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={isBusy}
                    data-testid={`chatgpt-review-anim-${opt.id}`}
                    onClick={() => onSelectAnimationType(opt.id)}
                    className={`min-h-[44px] text-left px-3 py-2.5 rounded-lg border text-xs transition-colors flex items-start justify-between gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                      isSelected
                        ? 'bg-[#18140C] border-[#C9A24D] text-[#F4F4F5]'
                        : 'bg-[#1C120D] border-white/[0.08] text-[#D4D4D8] hover:border-[#C9A24D]/50'
                    }`}
                  >
                    <span className="leading-snug">
                      <span className="font-semibold text-[#E6C775]">{opt.myanmarNumber}</span>{' '}
                      <span className="font-semibold">{opt.id}</span>
                      <span className="block text-[11px] text-[#A1A1AA] mt-0.5">
                        {opt.myanmarDescription}
                      </span>
                    </span>
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-[#E6C775] shrink-0 mt-0.5" strokeWidth={2} />
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {isAnimationTypeMissing && (
            <StudioNotice
              tone="warning"
              role="alert"
              testId="chatgpt-review-animation-required-alert"
              icon={<AlertTriangle className="w-4 h-4 shrink-0 text-[#F59E0B]" strokeWidth={1.75} />}
            >
              တင်သွင်းမှု အတည်မပြုမီ Animation Type ၇ မျိုးထဲမှ ၁ မျိုးကို ရွေးချယ်ပေးပါ။
            </StudioNotice>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#E6C775]">
            <Palette className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />
            <span>.txt ဖိုင်မှ ရုပ်ထွက်ပုံစံ အရိပ်အမြွက်များ (အကြိုကြည့်ရန်)</span>
          </div>
          <span className="text-[11px] text-[#A1A1AA]">
            သင်ရွေးချယ်ထားသော Animation Type နှင့် ရုပ်ထွက်ဆက်တင်များကို ဆက်လက်ထိန်းသိမ်းထားပါမည်။
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">Animation Type</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.animationType'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.animationType}
              {vis.customStyleValues.animationType
                ? ` (${vis.customStyleValues.animationType})`
                : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">Art Style</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.artStyle'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.artStyle}
              {vis.customStyleValues.artStyle ? ` (${vis.customStyleValues.artStyle})` : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">Animation Style</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.animationStyle'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.animationStyle}
              {vis.customStyleValues.animationStyle
                ? ` (${vis.customStyleValues.animationStyle})`
                : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">အလင်းအမှောင်</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.lighting'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.visualRefinement.lighting}
              {vis.customStyleValues.lighting ? ` (${vis.customStyleValues.lighting})` : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">အရောင်အသွေး</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.colorPalette'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.visualRefinement.colorPalette}
              {vis.customStyleValues.colorPalette ? ` (${vis.customStyleValues.colorPalette})` : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">မျက်နှာပြင်အသွင်</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.texture'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.visualRefinement.texture}
              {vis.customStyleValues.texture ? ` (${vis.customStyleValues.texture})` : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">လိုင်းဆွဲပုံစံ</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.lineArt'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.visualRefinement.lineArt}
              {vis.customStyleValues.lineArt ? ` (${vis.customStyleValues.lineArt})` : ''}
            </p>
          </div>

          <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[#A1A1AA]">Rendering</span>
              <StudioSourceBadge source={mapChatGptSource(src['visualStyle.rendering'])} />
            </div>
            <p className="text-[#F4F4F5] font-medium">
              {vis.visualRefinement.rendering}
              {vis.customStyleValues.rendering ? ` (${vis.customStyleValues.rendering})` : ''}
            </p>
          </div>
        </div>

        {(parsed.character_visual_direction ||
          parsed.environment_visual_direction ||
          parsed.action_motion_continuity ||
          meta.custom_style_instructions) && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {parsed.character_visual_direction && (
              <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6C775] font-semibold">ဇာတ်ကောင် ရုပ်ထွက်ညွှန်ကြားချက်</span>
                  <StudioSourceBadge source={mapChatGptSource(src.character_visual_direction)} />
                </div>
                <p className="text-[#D4D4D8]">{parsed.character_visual_direction}</p>
              </div>
            )}
            {parsed.environment_visual_direction && (
              <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6C775] font-semibold">ပတ်ဝန်းကျင် ရုပ်ထွက်ညွှန်ကြားချက်</span>
                  <StudioSourceBadge source={mapChatGptSource(src.environment_visual_direction)} />
                </div>
                <p className="text-[#D4D4D8]">{parsed.environment_visual_direction}</p>
              </div>
            )}
            {parsed.action_motion_continuity && (
              <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6C775] font-semibold">လှုပ်ရှားမှု ဆက်စပ်ချက်</span>
                  <StudioSourceBadge source={mapChatGptSource(src.action_motion_continuity)} />
                </div>
                <p className="text-[#D4D4D8]">{parsed.action_motion_continuity}</p>
              </div>
            )}
            {meta.custom_style_instructions && (
              <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6C775] font-semibold">ရုပ်ထွက်ပုံစံ ညွှန်ကြားချက်</span>
                  <StudioSourceBadge source={mapChatGptSource(src.custom_style_instructions)} />
                </div>
                <p className="text-[#D4D4D8]">{meta.custom_style_instructions}</p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Preserved Unrecognized Extra Sections */}
      {parsed.unrecognized_sections.length > 0 && (
        <div className="bg-[#130C08] border border-white/[0.08] rounded-xl p-3.5 space-y-2 text-xs">
          <p className="font-semibold text-[#F4F4F5] flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-[#C9A24D]" />
            ထပ်ဆောင်း ထိန်းသိမ်းထားသော အပိုင်းများ ({parsed.unrecognized_sections.length})
          </p>
          {parsed.unrecognized_sections.map((extra, idx) => (
            <div key={idx} className="p-2.5 rounded-lg bg-[#1C120D] border border-white/[0.06]">
              <p className="font-mono text-[11px] text-[#E6C775]">{extra.heading}</p>
              <p className="text-[#A1A1AA] mt-0.5 whitespace-pre-wrap">{extra.content}</p>
            </div>
          ))}
        </div>
      )}

      {/* Confirmation Footer */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-3 border-t border-white/[0.08]">
        <p className="text-xs text-[#A1A1AA] flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
          <span>
            အတည်ပြုခြင်းဖြင့် ဇာတ်လမ်းနှင့် Animation Type ကို ပရောဂျက်ထဲသို့ သိမ်းဆည်းပါမည်။
          </span>
        </p>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <StudioButton
            variant="tertiary"
            size="md"
            data-testid="chatgpt-cancel-import-btn"
            onClick={onCancelReview}
            disabled={isBusy}
            leftIcon={<X className="w-3.5 h-3.5" strokeWidth={1.75} />}
          >
            မလုပ်တော့ပါ
          </StudioButton>
          <StudioButton
            variant={wizardMode ? 'outline' : 'primary'}
            size="lg"
            data-testid="chatgpt-confirm-import-btn"
            onClick={() => void onConfirmImport()}
            disabled={isBusy || isAnimationTypeMissing}
            leftIcon={
              isAlreadyConfirmed ? (
                <Check className="w-4 h-4" strokeWidth={1.75} />
              ) : (
                <CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />
              )
            }
          >
            {isAlreadyConfirmed ? 'ပြင်ဆင်မှု သိမ်းဆည်းမည်' : 'တင်သွင်းမှု အတည်ပြုမည်'}
          </StudioButton>
        </div>
      </div>
    </StudioCard>
  );
};
