import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Film,
  Layers,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Wand2,
} from 'lucide-react';
import type {
  ActionMotionContinuitySettings,
  VisualRefinementConfig,
  VisualStyleConfig,
} from '../core/types';
import {
  ANIMATION_TYPE_ALL_OPTIONS,
  ANIMATION_TYPE_OPTIONS,
  CONTINUITY_STORYBOARD_FRAMES,
  CUSTOM_ANIMATION_TYPE_OPTION,
  SHARED_ANIMATION_STYLE_LIBRARY,
  SHARED_ART_STYLE_LIBRARY,
  SHARED_STYLE_AUTO_OPTIONS,
  VISUAL_REFINEMENT_CATEGORIES,
  applyVisualStylePatchWithCompatibility,
  createDefaultVisualStyleConfig,
  getAnimationStyleCompatibility,
  getArtStyleCompatibility,
  getVisualStyleAttributionNote,
  isCurrentAnimationTypeId,
  isSharedAnimationStyleId,
  isSharedArtStyleId,
  normalizeVisualStyleConfig,
  resolveEffectiveVisualStyle,
  validateVisualStyleConfig,
} from '../core/visualStyleConfig';
import {
  StudioButton,
  StudioCard,
  StudioConfirmDialog,
  StudioFormField,
  StudioInput,
  StudioNotice,
  StudioSelectionChip,
  StudioStatusBadge,
  StudioTextarea,
  StudioToggle,
} from './ui/StudioPrimitives';

interface VisualStyleConfigurationProps {
  value?: Partial<VisualStyleConfig> | null;
  onChange: (next: VisualStyleConfig) => void;
  projectId?: string;
  isBusy?: boolean;
  embedded?: boolean;
}

type SectionKey =
  | 'animationType'
  | 'animationStyle'
  | 'artStyle'
  | 'visualRefinement'
  | 'continuity';

interface StyleThumbProps {
  src: string;
  alt: string;
  fallbackTitle: string;
  aspectClass?: string;
  containerClassName?: string;
  onAssetError?: (missingSrc: string) => void;
  onAssetRecovered?: (recoveredSrc: string) => void;
}

const BURMESE_DIGITS = ['၀', '၁', '၂', '၃', '၄', '၅', '၆', '၇', '၈', '၉'] as const;

function toBurmeseDigits(value: number): string {
  return String(value).replace(/\d/g, (digit) => BURMESE_DIGITS[Number(digit)] ?? digit);
}

function buildAssetCandidateUrls(primarySrc: string): string[] {
  const candidates: string[] = [primarySrc];
  const styleLibMatch = primarySrc.match(/^\/assets\/style-library\/(?:animation|art)\/([^/?#]+)$/i);
  if (styleLibMatch?.[1]) {
    candidates.push(`/assets/aistudio/${styleLibMatch[1]}`);
  }
  candidates.push(`${primarySrc}${primarySrc.includes('?') ? '&' : '?'}retry=1`);
  return candidates;
}

const StylePreviewThumb: React.FC<StyleThumbProps> = ({
  src,
  alt,
  fallbackTitle,
  aspectClass = 'aspect-[16/10]',
  containerClassName,
  onAssetError,
  onAssetRecovered,
}) => {
  const [attemptIdx, setAttemptIdx] = useState(0);
  const [hasError, setHasError] = useState(false);

  const candidates = React.useMemo(() => buildAssetCandidateUrls(src), [src]);
  const activeSrc = candidates[Math.min(attemptIdx, candidates.length - 1)] ?? src;

  useEffect(() => {
    setAttemptIdx(0);
    setHasError(false);
  }, [src]);

  const sizeClass = containerClassName ? containerClassName : `w-full ${aspectClass}`;

  return (
    <div
      className={`relative ${sizeClass} overflow-hidden rounded-md bg-[#100906] border ${
        hasError ? 'border-[#EF4444]/65' : 'border-white/[0.08]'
      }`}
    >
      {hasError ? (
        <div
          role="img"
          aria-label={`Missing asset: ${alt} (${src})`}
          data-testid={`missing-asset-${fallbackTitle}`}
          className="w-full h-full flex flex-col items-center justify-center p-2 text-center bg-[#180E12]"
        >
          <AlertTriangle className="w-4 h-4 text-[#FCA5A5] mb-1 shrink-0" />
          <span className="text-[10.5px] font-bold text-[#FCA5A5] leading-tight">
            Missing Asset
          </span>
          <span className="text-[9px] font-mono text-[#FECACA]/85 leading-tight break-all line-clamp-2 mt-0.5">
            {src}
          </span>
        </div>
      ) : (
        <img
          src={activeSrc}
          alt={alt}
          onLoad={() => {
            onAssetRecovered?.(src);
          }}
          onError={() => {
            if (attemptIdx + 1 < candidates.length) {
              setAttemptIdx((idx) => idx + 1);
              return;
            }
            setHasError(true);
            console.error(`[VisualStyleConfiguration] Missing reference image asset: ${src}`);
            onAssetError?.(src);
          }}
          className="w-full h-full object-cover object-[center_22%] transition-transform duration-300 group-hover:scale-[1.03]"
        />
      )}
    </div>
  );
};

export const VisualStyleConfiguration: React.FC<VisualStyleConfigurationProps> = ({
  value,
  onChange,
  projectId: _projectId,
  isBusy = false,
  embedded = false,
}) => {
  const cfg = normalizeVisualStyleConfig(value);
  const eff = resolveEffectiveVisualStyle(cfg);
  const styleValidation = validateVisualStyleConfig(cfg);
  const isRefinementEnabled = cfg.visualRefinementEnabled !== false;
  const isContinuityEnabled = cfg.continuitySettings.enabled;
  const customRefinementMissing = isRefinementEnabled
    ? VISUAL_REFINEMENT_CATEGORIES.filter(
        (cat) =>
          cfg.visualRefinement[cat.key] === 'Custom' &&
          !cfg.customStyleValues[cat.key]?.trim()
      )
    : [];

  const [activeSection, setActiveSection] = useState<SectionKey | null>(null);
  const [missingAssets, setMissingAssets] = useState<string[]>([]);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [compatibilityNotice, setCompatibilityNotice] = useState<string | null>(null);

  const registerMissingAsset = (src: string) => {
    setMissingAssets((prev) => (prev.includes(src) ? prev : [...prev, src]));
  };

  const clearMissingAsset = (src: string) => {
    setMissingAssets((prev) => (prev.includes(src) ? prev.filter((item) => item !== src) : prev));
  };

  const commit = (patch: Partial<VisualStyleConfig>) => {
    const result = applyVisualStylePatchWithCompatibility(cfg, patch);
    if (result.resetFields.length > 0) {
      const resetLabels = result.resetFields
        .map((field) => (field === 'animationStyle' ? 'Animation Style' : 'Art Style'))
        .join(' & ');
      const reasons = Object.values(result.resetReasons).filter(Boolean).join(' ');
      setCompatibilityNotice(
        `${resetLabels} automatically reset to Auto for compatibility. ${reasons}`.trim()
      );
    } else if (
      patch.animationType !== undefined ||
      patch.animationStyle !== undefined ||
      patch.artStyle !== undefined
    ) {
      setCompatibilityNotice(null);
    }
    onChange(result.config);
  };

  const handleResetConfirmed = () => {
    const resetCfg = createDefaultVisualStyleConfig();
    resetCfg.updated_at = new Date().toISOString();
    setCompatibilityNotice(null);
    setActiveSection(null);
    onChange(resetCfg);
    setShowResetConfirm(false);
  };

  const toggleSection = (key: SectionKey) => {
    if (key === 'visualRefinement' && !isRefinementEnabled) return;
    if (key === 'continuity' && !isContinuityEnabled) return;
    setActiveSection((prev) => (prev === key ? null : key));
  };

  const activeSharedAnimOpt =
    SHARED_ANIMATION_STYLE_LIBRARY.find((o) => o.id === cfg.animationStyle) ?? null;
  const activeSharedArtOpt =
    SHARED_ART_STYLE_LIBRARY.find((o) => o.id === cfg.artStyle) ?? null;
  const hasLegacyAnimStyle =
    cfg.animationStyle !== 'Auto' && !isSharedAnimationStyleId(cfg.animationStyle);
  const hasLegacyArtStyle = cfg.artStyle !== 'Auto' && !isSharedArtStyleId(cfg.artStyle);
  const hasLegacyAnimType = !isCurrentAnimationTypeId(cfg.animationType);

  const activeAnimTypeOpt =
    ANIMATION_TYPE_ALL_OPTIONS.find((o) => o.id === cfg.animationType) ?? null;

  const nonAutoRefinements = VISUAL_REFINEMENT_CATEGORIES.filter(
    (cat) => cfg.visualRefinement[cat.key] && cfg.visualRefinement[cat.key] !== 'Auto'
  );

  const continuityProtectionCount = [
    cfg.continuitySettings.actionDecomposition,
    cfg.continuitySettings.characterStateTracking,
    cfg.continuitySettings.objectStateTracking,
    cfg.continuitySettings.environmentStateTracking,
    cfg.continuitySettings.shotToShotInheritance,
    cfg.continuitySettings.startEndFrameValidation,
    cfg.continuitySettings.autoRepairMissingSteps,
  ].filter(Boolean).length;

  const continuityFlags: Array<{
    key: keyof ActionMotionContinuitySettings;
    label: string;
    detail: string;
  }> = [
    {
      key: 'actionDecomposition',
      label: 'လှုပ်ရှားမှု အဆင့်ခွဲခြမ်းခြင်း',
      detail: 'ဇာတ်လမ်းစာသားကို ရုပ်ပိုင်းဆိုင်ရာ အဆင့်လိုက် လှုပ်ရှားမှုများအဖြစ် ခွဲခြမ်းပေးသည်။',
    },
    {
      key: 'characterStateTracking',
      label: 'ဇာတ်ကောင် အနေအထား ထိန်းသိမ်းခြင်း',
      detail: 'ကိုယ်နေဟန်ထား၊ လက်/ခန္ဓာကိုယ် တည်နေရာနှင့် ရွေ့လျားမှု ဦးတည်ချက်ကို စောင့်ကြည့်သည်။',
    },
    {
      key: 'objectStateTracking',
      label: 'ပစ္စည်းနှင့် တံခါး အခြေအနေ ထိန်းသိမ်းခြင်း',
      detail: 'တံခါး အဖွင့်/အပိတ်၊ ကိုင်ဆောင်ထားသော ပစ္စည်းနှင့် အခြေအနေများကို မပျက်မကွက် မှတ်သားသည်။',
    },
    {
      key: 'environmentStateTracking',
      label: 'ပတ်ဝန်းကျင်နှင့် အလင်းရောင် ဆက်စပ်မှု',
      detail: 'နေရာအခင်းအကျင်း၊ ရာသီဥတုနှင့် အလင်းရောင် ပြောင်းလဲမှုကို ချိတ်ဆက်ထိန်းသိမ်းသည်။',
    },
    {
      key: 'shotToShotInheritance',
      label: 'Shot တစ်ခုမှ နောက်တစ်ခုသို့ အခြေအနေ လွှဲပြောင်းခြင်း',
      detail: 'ယခင် Shot ၏ End Frame အခြေအနေကို နောက် Shot ၏ Start Frame သို့ တိုက်ရိုက်ချိတ်ဆက်သည်။',
    },
    {
      key: 'startEndFrameValidation',
      label: 'Start / End Frame စစ်ဆေးခြင်း',
      detail: 'နောက်ဆုံးရလဒ် မထုတ်မီ ရုပ်ပိုင်းဆိုင်ရာ လှုပ်ရှားမှုလမ်းကြောင်း မှန်ကန်မှုကို စစ်ဆေးသည်။',
    },
    {
      key: 'autoRepairMissingSteps',
      label: 'ကျော်သွားသော အဆင့်များ အလိုအလျောက် ပြင်ဆင်ခြင်း',
      detail: 'QA စစ်ဆေးစဉ် ကျန်ခဲ့သော ရုပ်ပိုင်းဆိုင်ရာ လှုပ်ရှားမှုအဆင့်များကို အလိုအလျောက် ဖြည့်စွက်သည်။',
    },
  ];

  const WrapperTag = embedded ? 'section' : StudioCard;
  const wrapperProps = embedded
    ? {
        'data-testid': 'visual-style-configuration-section',
        'aria-label': 'Visual Controls & Custom Style Mode',
        className: 'space-y-3 min-w-0',
      }
    : {
        variant: 'surface' as const,
        as: 'section' as const,
        'data-testid': 'visual-style-configuration-section',
        'aria-label': 'Visual Controls & Custom Style Mode',
        className: 'p-4 sm:p-5 space-y-3.5 min-w-0',
      };

  const hasCustomPrimaryStyle =
    cfg.animationType !== 'Auto' ||
    cfg.animationStyle !== 'Auto' ||
    cfg.artStyle !== 'Auto' ||
    nonAutoRefinements.length > 0 ||
    !isRefinementEnabled ||
    !isContinuityEnabled ||
    Boolean(cfg.customInstructions?.trim());

  return (
    <WrapperTag {...(wrapperProps as any)}>
      {/* Missing Assets / Compatibility Alerts */}
      {missingAssets.length > 0 && (
        <StudioNotice
          tone="error"
          role="alert"
          testId="missing-style-assets-alert"
          title="ရုပ်ထွက်နမူနာပုံ မတွေ့ရှိပါ"
          icon={<AlertTriangle className="w-4 h-4 text-[#FCA5A5] shrink-0" />}
        >
          <span className="text-[11px] font-mono break-all">
            {missingAssets.join(', ')}
          </span>
        </StudioNotice>
      )}

      {compatibilityNotice && (
        <StudioNotice
          tone="gold"
          role="status"
          testId="visual-style-compatibility-reset-notice"
        >
          <span className="text-[11px]">{compatibilityNotice}</span>
        </StudioNotice>
      )}

      {/* Row 1 (in place of Visual Style card): Visual Refinement & Motion Continuity AI Cards horizontally */}
      <div
        data-testid="visual-style-feature-cards"
        className="grid grid-cols-1 sm:grid-cols-2 gap-2"
      >
        {/* အလင်း၊ အရောင်နှင့် အသေးစိတ် Card with ON/OFF */}
        <div
          data-testid="visual-refinement-card-box"
          data-enabled={isRefinementEnabled ? 'true' : 'false'}
          className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 min-w-0 transition-colors ${
            activeSection === 'visualRefinement' && isRefinementEnabled
              ? 'bg-[#17140D] border-[#C9A24D]'
              : isRefinementEnabled
              ? 'bg-[#1D130D] border-[#C9A24D]/35 hover:border-[#C9A24D]/55'
              : 'bg-[#1D130D]/75 border-white/[0.08]'
          }`}
        >
          <button
            type="button"
            data-testid="visual-style-tab-visualRefinement"
            aria-expanded={activeSection === 'visualRefinement' && isRefinementEnabled}
            disabled={isBusy || !isRefinementEnabled}
            onClick={() => toggleSection('visualRefinement')}
            className="min-w-0 flex-1 flex items-center justify-between gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <div className="min-w-0 flex-1">
              <p
                className={`text-[10.5px] font-medium flex items-center gap-1 ${
                  isRefinementEnabled ? 'text-[#DFC070]' : 'text-[#8E8E98]'
                }`}
              >
                <Sliders className="w-3 h-3 shrink-0" />
                <span className="truncate">အလင်း၊ အရောင်နှင့် အသေးစိတ်</span>
              </p>
              <p className="text-[11px] font-semibold text-[#F4F4F5] truncate mt-0.5 tabular-nums">
                {!isRefinementEnabled
                  ? 'ပိတ်ထားသည်'
                  : nonAutoRefinements.length === 0
                  ? 'Default · Auto (၅/၅)'
                  : `${toBurmeseDigits(nonAutoRefinements.length)}/၅ စိတ်ကြိုက်ရွေးပြီး`}
              </p>
            </div>
            {activeSection === 'visualRefinement' && isRefinementEnabled ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#E6C775] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" />
            )}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={isRefinementEnabled}
            aria-label="အလင်း၊ အရောင်နှင့် အသေးစိတ် ON/OFF"
            data-testid="visual-refinement-toggle-btn"
            disabled={isBusy}
            onClick={() => {
              const nextEnabled = !isRefinementEnabled;
              if (!nextEnabled && activeSection === 'visualRefinement') {
                setActiveSection(null);
              }
              commit({ visualRefinementEnabled: nextEnabled });
            }}
            className={`shrink-0 min-h-[30px] min-w-[48px] px-2 py-1 rounded-md border font-mono text-[10.5px] font-bold tracking-wider inline-flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
              isRefinementEnabled
                ? 'bg-[#C9A24D] border-[#DFC070] text-[#130C08]'
                : 'bg-[#261811] border-white/[0.16] text-[#A4A19A] hover:border-white/30 hover:text-[#F6F1E7]'
            }`}
          >
            <span>{isRefinementEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>

        {/* လှုပ်ရှားမှု ဆက်စပ်ရေး AI Card with ON/OFF */}
        <div
          data-testid="continuity-card-box"
          data-enabled={isContinuityEnabled ? 'true' : 'false'}
          className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 min-w-0 transition-colors ${
            activeSection === 'continuity' && isContinuityEnabled
              ? 'bg-[#17140D] border-[#C9A24D]'
              : isContinuityEnabled
              ? 'bg-[#1D130D] border-[#C9A24D]/35 hover:border-[#C9A24D]/55'
              : 'bg-[#1D130D]/75 border-white/[0.08]'
          }`}
        >
          <button
            type="button"
            data-testid="visual-style-tab-continuity"
            aria-expanded={activeSection === 'continuity' && isContinuityEnabled}
            disabled={isBusy || !isContinuityEnabled}
            onClick={() => toggleSection('continuity')}
            className="min-w-0 flex-1 flex items-center justify-between gap-1.5 text-left focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-45 disabled:cursor-not-allowed"
          >
            <div className="min-w-0 flex-1">
              <p
                className={`text-[10.5px] font-medium flex items-center gap-1 ${
                  isContinuityEnabled ? 'text-[#DFC070]' : 'text-[#8E8E98]'
                }`}
              >
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span className="truncate">လှုပ်ရှားမှု ဆက်စပ်ရေး AI</span>
              </p>
              <p className="text-[11px] font-semibold text-[#F4F4F5] truncate mt-0.5 tabular-nums">
                {!isContinuityEnabled
                  ? 'ပိတ်ထားသည်'
                  : continuityProtectionCount === 7
                  ? 'Default · ဖွင့်ထား (၇/၇)'
                  : `ဖွင့်ထား (${toBurmeseDigits(continuityProtectionCount)}/၇)`}
              </p>
            </div>
            {activeSection === 'continuity' && isContinuityEnabled ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#E6C775] shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#A1A1AA] shrink-0" />
            )}
          </button>

          <button
            type="button"
            role="switch"
            aria-checked={isContinuityEnabled}
            aria-label="လှုပ်ရှားမှု ဆက်စပ်ရေး AI ON/OFF"
            data-testid="continuity-toggle-btn"
            disabled={isBusy}
            onClick={() => {
              const nextEnabled = !isContinuityEnabled;
              if (!nextEnabled && activeSection === 'continuity') {
                setActiveSection(null);
              }
              commit({
                continuitySettings: {
                  ...cfg.continuitySettings,
                  enabled: nextEnabled,
                },
              });
            }}
            className={`shrink-0 min-h-[30px] min-w-[48px] px-2 py-1 rounded-md border font-mono text-[10.5px] font-bold tracking-wider inline-flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
              isContinuityEnabled
                ? 'bg-[#C9A24D] border-[#DFC070] text-[#130C08]'
                : 'bg-[#261811] border-white/[0.16] text-[#A4A19A] hover:border-white/30 hover:text-[#F6F1E7]'
            }`}
          >
            <span>{isContinuityEnabled ? 'ON' : 'OFF'}</span>
          </button>
        </div>
      </div>

      {/* EXPANDED: VISUAL REFINEMENT */}
      {activeSection === 'visualRefinement' && isRefinementEnabled && (
        <div
          data-testid="gallery-visualRefinement"
          className="rounded-xl border border-white/[0.08] bg-[#150D09] p-3.5 sm:p-4 space-y-4"
        >
          <div className="border-b border-white/[0.08] pb-2.5">
            <h3 className="text-xs sm:text-sm font-semibold text-[#E6C775]">
              အလင်းအမှောင်၊ အရောင်တွဲဖက်မှု၊ Texture နှင့် Rendering (အမျိုးအစားခွဲ ၅ ခု)
            </h3>
            <p className="text-[11px] text-[#A1A1AA] mt-0.5">
              မူလအနေဖြင့် Auto (AI မှ ဇာတ်ဝင်ခန်းအလိုက် အလိုအလျောက်ချိန်ညှိ) ထားရှိပါသည်။ သီးသန့်ပုံစံတစ်ခု သတ်မှတ်လိုပါက ကတ်တစ်ခုကို ရွေးချယ်ပါ။
            </p>
          </div>

          <div className="space-y-4">
            {VISUAL_REFINEMENT_CATEGORIES.map((cat) => {
              const selectedId = cfg.visualRefinement[cat.key];
              return (
                <div
                  key={cat.key}
                  data-testid={`refinement-category-${cat.key}`}
                  className="rounded-xl bg-[#1C120D] border border-white/[0.08] p-3 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-semibold text-[#F4F4F5]">{cat.title}</h4>
                      <p className="text-[10.5px] text-[#A1A1AA]">{cat.subtitle}</p>
                    </div>
                    <StudioStatusBadge tone="active" label={selectedId} />
                  </div>

                  <div
                    className={`grid gap-1.5 ${
                      embedded
                        ? 'grid-cols-1 sm:grid-cols-2'
                        : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-5'
                    }`}
                  >
                    {cat.options.map((opt) => {
                      const isSelected = selectedId === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={isBusy}
                          aria-pressed={isSelected}
                          data-testid={`refinement-option-${cat.key}-${opt.id}`}
                          onClick={() =>
                            commit({
                              visualRefinement: {
                                ...cfg.visualRefinement,
                                [cat.key]: opt.id,
                              } as VisualRefinementConfig,
                            })
                          }
                          className={`group relative text-left rounded-lg p-1.5 border transition-colors flex items-center gap-2 min-w-0 ${
                            isSelected
                              ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/45'
                              : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/40'
                          }`}
                        >
                          <div className="relative shrink-0">
                            <StylePreviewThumb
                              src={opt.previewImage}
                              alt={`${cat.title} - ${opt.label}`}
                              fallbackTitle={opt.label}
                              containerClassName="w-10 h-7 shrink-0"
                              onAssetError={registerMissingAsset}
                              onAssetRecovered={clearMissingAsset}
                            />
                            {isSelected && (
                              <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center">
                                <Check className="w-2.5 h-2.5 stroke-[3]" />
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1 flex items-center justify-between gap-1">
                            <span className="text-[11px] font-semibold text-[#F4F4F5] truncate">
                              {opt.label}
                            </span>
                            {opt.swatchHex && (
                              <span className="flex items-center gap-0.5 shrink-0">
                                {opt.swatchHex.slice(0, 3).map((hex) => (
                                  <span
                                    key={hex}
                                    className="w-2 h-2 rounded-full border border-white/20"
                                    style={{ backgroundColor: hex }}
                                  />
                                ))}
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {selectedId === 'Custom' && (
                    <StudioFormField
                      htmlFor={`custom-refinement-${cat.key}`}
                      label={`စိတ်ကြိုက် ${cat.title.replace(/^[A-E]\.\s*/, '')}`}
                      requirement="optional"
                      helperText={
                        !cfg.customStyleValues[cat.key]?.trim()
                          ? 'စိတ်ကြိုက်တန်ဖိုး ဗလာထားပါက AI မှ အလိုအလျောက် (Auto) ချိန်ညှိပေးပါမည်။'
                          : undefined
                      }
                    >
                      <StudioInput
                        id={`custom-refinement-${cat.key}`}
                        inputSize="sm"
                        type="text"
                        data-testid={`custom-refinement-${cat.key}`}
                        disabled={isBusy}
                        value={cfg.customStyleValues[cat.key] ?? ''}
                        onChange={(e) =>
                          commit({
                            customStyleValues: {
                              ...cfg.customStyleValues,
                              [cat.key]: e.target.value,
                            },
                          })
                        }
                        placeholder={`စိတ်ကြိုက် ${cat.title.replace(/^[A-E]\.\s*/, '')} ပုံစံ ထည့်သွင်းပါ...`}
                      />
                    </StudioFormField>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* EXPANDED: ACTION & MOTION CONTINUITY */}
      {activeSection === 'continuity' && isContinuityEnabled && (
        <div
          data-testid="gallery-continuity"
          className="rounded-xl border border-white/[0.08] bg-[#150D09] p-3.5 sm:p-4 space-y-4"
        >
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-white/[0.08] pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs sm:text-sm font-semibold text-[#E6C775]">
                  လှုပ်ရှားမှုနှင့် ဇာတ်ဝင်ခန်း ဆက်စပ်ရေးစနစ်
                </h3>
                <StudioStatusBadge
                  tone="success"
                  icon={<Layers className="w-3 h-3" />}
                  label="AI ထိန်းသိမ်းမှုစနစ်"
                />
              </div>
              <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed">
                ဇာတ်လမ်းစာသားကို ဆက်စပ်မှုရှိသော ရုပ်ပိုင်းဆိုင်ရာ လှုပ်ရှားမှုများအဖြစ် ခွဲခြမ်းပြီး Shot တစ်ခု၏ End Frame နှင့် နောက် Shot ၏ Start Frame ကို အလိုအလျောက် ချိတ်ဆက်ပေးသည်။
              </p>
            </div>

            <div className="sm:w-56 shrink-0">
              <StudioToggle
                testId="continuity-master-toggle"
                checked={cfg.continuitySettings.enabled}
                disabled={isBusy}
                onChange={(enabled) => {
                  if (!enabled && activeSection === 'continuity') {
                    setActiveSection(null);
                  }
                  commit({
                    continuitySettings: {
                      ...cfg.continuitySettings,
                      enabled,
                    },
                  });
                }}
                label={cfg.continuitySettings.enabled ? 'ဆက်စပ်မှုစနစ် ဖွင့်ထား' : 'ခေတ္တရပ်ထား'}
              />
            </div>
          </div>

          <div data-testid="continuity-storyboard-strip" className="space-y-2">
            <p className="text-[11px] font-semibold text-[#E4E4E7]">
              ရုပ်ပုံအစဉ်လိုက် နမူနာ — ကိုယ်နေဟန်ထားနှင့် ပစ္စည်းဆက်စပ်မှု (အဆင့်မကျော်ဘဲ ချိတ်ဆက်ပုံ)
            </p>
            <div
              className={`grid gap-2 ${
                embedded ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3'
              }`}
            >
              {CONTINUITY_STORYBOARD_FRAMES.map((frame) => (
                <div
                  key={frame.stepNumber}
                  className="rounded-lg border border-white/[0.08] bg-[#1C120D] p-2 flex items-start gap-2.5"
                >
                  <StylePreviewThumb
                    src={frame.previewImage}
                    alt={frame.label}
                    fallbackTitle={frame.label}
                    containerClassName="w-16 h-10 shrink-0 mt-0.5"
                    onAssetError={registerMissingAsset}
                    onAssetRecovered={clearMissingAsset}
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="text-[11px] font-semibold text-[#E6C775] leading-snug">
                      {frame.label}
                    </p>
                    <p className="text-[10px] text-[#D4D4D8] leading-snug">
                      <span className="text-[#A1A1AA]">ဟန်ပန်:</span> {frame.poseState}
                    </p>
                    <p className="text-[10px] text-[#D4D4D8] leading-snug">
                      <span className="text-[#A1A1AA]">ပစ္စည်း:</span> {frame.objectState}
                    </p>
                    <p className="text-[10px] text-[#8E93A4] leading-relaxed">
                      {frame.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {continuityFlags.map((flag) => (
              <StudioToggle
                key={flag.key}
                testId={`continuity-flag-${flag.key}`}
                checked={Boolean(cfg.continuitySettings[flag.key])}
                disabled={isBusy || !cfg.continuitySettings.enabled}
                onChange={(checked) =>
                  commit({
                    continuitySettings: {
                      ...cfg.continuitySettings,
                      [flag.key]: checked,
                    },
                  })
                }
                label={flag.label}
                description={flag.detail}
              />
            ))}
          </div>
        </div>
      )}

      {/* Row 2: Animation Type, Animation Style, Art Style Cards Horizontally (Custom Mode) */}
      <div data-testid="custom-mode-style-section" className="space-y-2 min-w-0 w-full overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-0.5 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-semibold tracking-wide text-[#DFC070] uppercase shrink-0">
              Custom Mode
            </span>
            <span className="text-[11px] text-[#8E8E98] truncate">
              · စိတ်ကြိုက်ပုံစံ ရွေးချယ်မှု
            </span>
          </div>

          {hasCustomPrimaryStyle && (
            <StudioButton
              variant="secondary"
              size="sm"
              data-testid="visual-style-reset-btn"
              disabled={isBusy}
              onClick={() => setShowResetConfirm(true)}
              className="shrink-0 whitespace-nowrap !min-h-[28px] !px-2.5 !py-1 !text-[11px]"
              leftIcon={<RotateCcw className="w-3 h-3 text-[#C9A24D]" />}
            >
              Default ပြန်ထား
            </StudioButton>
          )}
        </div>

        <div
          data-testid="visual-style-primary-cards"
          className="grid grid-cols-3 gap-1.5 sm:gap-2 min-w-0 w-full"
        >
          <button
            type="button"
            disabled={isBusy}
            data-testid="visual-style-tab-animationType"
            aria-expanded={activeSection === 'animationType'}
            onClick={() => toggleSection('animationType')}
            className={`min-h-[48px] text-left rounded-xl px-2 sm:px-2.5 py-2 border transition-colors flex flex-col justify-between gap-0.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
              activeSection === 'animationType'
                ? 'bg-[#17140D] border-[#C9A24D]'
                : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45'
            }`}
          >
            <div className="flex items-center justify-between gap-1 w-full min-w-0">
              <p className="text-[9.5px] sm:text-[10.5px] font-semibold tracking-tight text-[#DFC070] flex items-center gap-1 min-w-0">
                <Film className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                <span className="truncate">Animation Type</span>
              </p>
              {activeSection === 'animationType' ? (
                <ChevronUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#E6C775] shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#A1A1AA] shrink-0" />
              )}
            </div>
            <p
              data-testid="active-animation-type-label"
              className="text-[11px] sm:text-xs font-semibold text-[#F4F4F5] truncate w-full"
            >
              {eff.animationTypeLabel}
            </p>
            <p className="text-[9px] sm:text-[10px] text-[#8E8E98] truncate tabular-nums w-full">
              Custom Mode · {toBurmeseDigits(ANIMATION_TYPE_OPTIONS.length)} မျိုး
            </p>
          </button>

          <button
            type="button"
            disabled={isBusy}
            data-testid="visual-style-tab-animationStyle"
            aria-expanded={activeSection === 'animationStyle'}
            onClick={() => toggleSection('animationStyle')}
            className={`min-h-[48px] text-left rounded-xl px-2 sm:px-2.5 py-2 border transition-colors flex flex-col justify-between gap-0.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
              activeSection === 'animationStyle'
                ? 'bg-[#17140D] border-[#C9A24D]'
                : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45'
            }`}
          >
            <div className="flex items-center justify-between gap-1 w-full min-w-0">
              <p className="text-[9.5px] sm:text-[10.5px] font-semibold tracking-tight text-[#DFC070] flex items-center gap-1 min-w-0">
                <Clapperboard className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                <span className="truncate">Animation Style</span>
              </p>
              {activeSection === 'animationStyle' ? (
                <ChevronUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#E6C775] shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#A1A1AA] shrink-0" />
              )}
            </div>
            <p
              data-testid="active-animation-style-label"
              className="text-[11px] sm:text-xs font-semibold text-[#F4F4F5] truncate w-full"
            >
              {eff.animationStyleLabel}
            </p>
            <p className="text-[9px] sm:text-[10px] text-[#8E8E98] truncate tabular-nums w-full">
              Custom Mode · {toBurmeseDigits(SHARED_ANIMATION_STYLE_LIBRARY.length)} မျိုး
            </p>
          </button>

          <button
            type="button"
            disabled={isBusy}
            data-testid="visual-style-tab-artStyle"
            aria-expanded={activeSection === 'artStyle'}
            onClick={() => toggleSection('artStyle')}
            className={`min-h-[48px] text-left rounded-xl px-2 sm:px-2.5 py-2 border transition-colors flex flex-col justify-between gap-0.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] disabled:opacity-50 ${
              activeSection === 'artStyle'
                ? 'bg-[#17140D] border-[#C9A24D]'
                : 'bg-[#1D130D] border-white/[0.08] hover:border-[#C9A24D]/45'
            }`}
          >
            <div className="flex items-center justify-between gap-1 w-full min-w-0">
              <p className="text-[9.5px] sm:text-[10.5px] font-semibold tracking-tight text-[#DFC070] flex items-center gap-1 min-w-0">
                <Wand2 className="w-2.5 h-2.5 sm:w-3 sm:h-3 shrink-0" />
                <span className="truncate">Art Style</span>
              </p>
              {activeSection === 'artStyle' ? (
                <ChevronUp className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#E6C775] shrink-0" />
              ) : (
                <ChevronDown className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-[#A1A1AA] shrink-0" />
              )}
            </div>
            <p
              data-testid="active-art-style-label"
              className="text-[11px] sm:text-xs font-semibold text-[#F4F4F5] truncate w-full"
            >
              {eff.artStyleLabel}
            </p>
            <p className="text-[9px] sm:text-[10px] text-[#8E8E98] truncate tabular-nums w-full">
              Custom Mode · {toBurmeseDigits(SHARED_ART_STYLE_LIBRARY.length)} မျိုး
            </p>
          </button>
        </div>
      </div>

      {/* EXPANDED: ANIMATION STYLE */}
        {activeSection === 'animationStyle' && (
          <div
            data-testid="gallery-animationStyle"
            className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Clapperboard className="w-3.5 h-3.5 text-[#C9A24D] shrink-0" />
                  <h3 className="text-xs sm:text-[13px] font-semibold text-[#F4F4F5]">
                    အပိုင်း ၁ · Animation Style
                  </h3>
                  <span className="text-[11px] font-mono text-[#8E8E98]">
                    ({SHARED_ANIMATION_STYLE_LIBRARY.length} မျိုး)
                  </span>
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                  Animation ရုပ်ထွက်ပုံစံ တစ်ခုရွေးချယ်ပါ သို့မဟုတ် Auto ထားပါ။
                </p>
              </div>

              <StudioSelectionChip
                active={cfg.animationStyle === 'Auto'}
                label="AUTO"
                showCheck
                disabled={isBusy}
                testId="style-option-animationStyle-Auto"
                onClick={() => commit({ animationStyle: 'Auto' })}
              />
            </div>

            {hasLegacyAnimStyle && (
              <StudioNotice
                tone="gold"
                actions={
                  <StudioButton
                    variant="outline"
                    size="sm"
                    onClick={() => commit({ animationStyle: 'Auto' })}
                  >
                    Use Auto
                  </StudioButton>
                }
              >
                Legacy preset active: <strong>{cfg.animationStyle}</strong>. Select any reference image below or Auto to update.
              </StudioNotice>
            )}

            <div
              data-testid="animation-style-options-grid"
              className="grid grid-cols-2 gap-1.5 sm:gap-2 min-w-0 w-full"
            >
              {SHARED_ANIMATION_STYLE_LIBRARY.map((opt) => {
                const selected = cfg.animationStyle === opt.id;
                const compat = getAnimationStyleCompatibility(cfg.animationType, opt.id);
                const isDisabled = isBusy || !compat.compatible;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isDisabled}
                    aria-disabled={!compat.compatible}
                    aria-pressed={selected}
                    data-compatible={compat.compatible ? 'true' : 'false'}
                    title={
                      !compat.compatible && compat.reason
                        ? `${opt.label} — ${compat.reason}`
                        : `${opt.label} — ${opt.description}${
                            getVisualStyleAttributionNote('animation-styles', opt.id)
                              ? ` (${getVisualStyleAttributionNote('animation-styles', opt.id)})`
                              : ''
                          }`
                    }
                    data-testid={`style-option-${opt.id}`}
                    onClick={() => {
                      if (!compat.compatible) return;
                      commit({ animationStyle: selected ? 'Auto' : opt.id });
                    }}
                    className={`group relative text-left rounded-lg p-1.5 sm:p-2 border transition-colors flex items-center gap-2 sm:gap-2.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                      !compat.compatible
                        ? 'bg-[#130C08] border-white/[0.04] opacity-40 grayscale cursor-not-allowed'
                        : selected
                        ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/50'
                        : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/45'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <StylePreviewThumb
                        src={opt.previewImage}
                        alt={opt.label}
                        fallbackTitle={opt.label}
                        containerClassName="w-14 h-10 sm:w-24 sm:h-14 shrink-0"
                        onAssetError={registerMissingAsset}
                        onAssetRecovered={clearMissingAsset}
                      />
                      {selected && compat.compatible && (
                        <span
                          aria-label="Selected"
                          className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shadow"
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p
                        className={`text-[11px] font-semibold leading-snug line-clamp-1 ${
                          !compat.compatible
                            ? 'text-[#71717A]'
                            : selected
                            ? 'text-[#E6C775]'
                            : 'text-[#F4F4F5]'
                        }`}
                      >
                        {opt.label}
                      </p>
                      <p className="text-[10px] text-[#8E8E98] leading-snug line-clamp-1">
                        {!compat.compatible
                          ? `Incompatible with ${eff.animationTypeLabel}`
                          : opt.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-[#A1A1AA] px-0.5">
              <span className="font-semibold text-[#E6C775]">ရွေးချယ်ထားသော Animation Style:</span>{' '}
              {activeSharedAnimOpt
                ? `${activeSharedAnimOpt.label} — ${activeSharedAnimOpt.description}`
                : hasLegacyAnimStyle
                ? cfg.animationStyle
                : SHARED_STYLE_AUTO_OPTIONS.animationStyle.description}
            </p>
          </div>
        )}

        {/* EXPANDED: ART STYLE */}
        {activeSection === 'artStyle' && (
          <div
            data-testid="gallery-artStyle"
            className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 sm:p-4 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Wand2 className="w-3.5 h-3.5 text-[#C9A24D] shrink-0" />
                  <h3 className="text-xs sm:text-[13px] font-semibold text-[#F4F4F5]">
                    အပိုင်း ၂ · Art Style
                  </h3>
                  <span className="text-[11px] font-mono text-[#8E8E98]">
                    ({SHARED_ART_STYLE_LIBRARY.length} မျိုး)
                  </span>
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                  ပန်းချီနှင့် ရုပ်ပုံဖန်တီးမှု ပုံစံ ၁ မျိုးရွေးချယ်ပါ သို့မဟုတ် Auto ထားပါ။
                </p>
              </div>

              <StudioSelectionChip
                active={cfg.artStyle === 'Auto'}
                label="AUTO"
                showCheck
                disabled={isBusy}
                testId="style-option-artStyle-Auto"
                onClick={() => commit({ artStyle: 'Auto' })}
              />
            </div>

            {hasLegacyArtStyle && (
              <StudioNotice
                tone="gold"
                actions={
                  <StudioButton
                    variant="outline"
                    size="sm"
                    onClick={() => commit({ artStyle: 'Auto' })}
                  >
                    Use Auto
                  </StudioButton>
                }
              >
                Legacy preset active: <strong>{cfg.artStyle}</strong>. Select any reference image below or Auto to update.
              </StudioNotice>
            )}

            <div
              data-testid="art-style-options-grid"
              className="grid grid-cols-2 gap-1.5 sm:gap-2 min-w-0 w-full"
            >
              {SHARED_ART_STYLE_LIBRARY.map((opt) => {
                const selected = cfg.artStyle === opt.id;
                const compat = getArtStyleCompatibility(
                  cfg.animationType,
                  cfg.animationStyle,
                  opt.id
                );
                const isDisabled = isBusy || !compat.compatible;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isDisabled}
                    aria-disabled={!compat.compatible}
                    aria-pressed={selected}
                    data-compatible={compat.compatible ? 'true' : 'false'}
                    title={
                      !compat.compatible && compat.reason
                        ? `${opt.label} — ${compat.reason}`
                        : `${opt.label} — ${opt.description}${
                            getVisualStyleAttributionNote('art-styles', opt.id)
                              ? ` (${getVisualStyleAttributionNote('art-styles', opt.id)})`
                              : ''
                          }`
                    }
                    data-testid={`style-option-${opt.id}`}
                    onClick={() => {
                      if (!compat.compatible) return;
                      commit({ artStyle: selected ? 'Auto' : opt.id });
                    }}
                    className={`group relative text-left rounded-lg p-1.5 sm:p-2 border transition-colors flex items-center gap-2 sm:gap-2.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                      !compat.compatible
                        ? 'bg-[#130C08] border-white/[0.04] opacity-40 grayscale cursor-not-allowed'
                        : selected
                        ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/50'
                        : 'bg-[#130C08] border-white/[0.08] hover:border-[#C9A24D]/45'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <StylePreviewThumb
                        src={opt.previewImage}
                        alt={opt.label}
                        fallbackTitle={opt.label}
                        containerClassName="w-14 h-10 sm:w-24 sm:h-14 shrink-0"
                        onAssetError={registerMissingAsset}
                        onAssetRecovered={clearMissingAsset}
                      />
                      {selected && compat.compatible && (
                        <span
                          aria-label="Selected"
                          className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shadow"
                        >
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p
                        className={`text-[11px] font-semibold leading-snug line-clamp-1 ${
                          !compat.compatible
                            ? 'text-[#71717A]'
                            : selected
                            ? 'text-[#E6C775]'
                            : 'text-[#F4F4F5]'
                        }`}
                      >
                        {opt.label}
                      </p>
                      <p className="text-[10px] text-[#8E8E98] leading-snug line-clamp-1">
                        {!compat.compatible && compat.reason
                          ? compat.reason
                          : opt.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-[#A1A1AA] px-0.5">
              <span className="font-semibold text-[#E6C775]">ရွေးချယ်ထားသော Art Style:</span>{' '}
              {activeSharedArtOpt
                ? `${activeSharedArtOpt.label} — ${activeSharedArtOpt.description}`
                : hasLegacyArtStyle
                ? cfg.artStyle
                : SHARED_STYLE_AUTO_OPTIONS.artStyle.description}
            </p>
          </div>
        )}

        {/* EXPANDED: ANIMATION TYPE */}
        {activeSection === 'animationType' && (
          <div
            data-testid="gallery-animationType"
            className="rounded-xl border border-white/[0.08] bg-[#130C08] p-3.5 sm:p-4 space-y-3"
          >
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-2.5">
                  <div className="min-w-0">
                    <h3 className="text-xs sm:text-sm font-semibold text-[#E6C775]">
                      Animation Type (ရုပ်ထွက်ပုံစံ {ANIMATION_TYPE_OPTIONS.length} မျိုး · Auto · ကိုယ်တိုင်ရေး)
                    </h3>
                    <p className="text-[11px] text-[#A1A1AA] mt-0.5">
                      ရုပ်ထွက်ပုံစံ ၁ မျိုးရွေးချယ်ပါ။ ဇာတ်ဝင်ခန်းနှင့် Shot များအားလုံးတွင် ဤနမူနာပုံစံအတိုင်း ထိန်းသိမ်းပေးပါမည်။
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <StudioSelectionChip
                      active={cfg.animationType === 'Auto'}
                      label="AUTO"
                      showCheck
                      disabled={isBusy}
                      testId="style-option-animationType-Auto"
                      onClick={() => commit({ animationType: 'Auto' })}
                    />

                    <StudioSelectionChip
                      active={cfg.animationType === CUSTOM_ANIMATION_TYPE_OPTION.id}
                      label={CUSTOM_ANIMATION_TYPE_OPTION.label}
                      showCheck
                      disabled={isBusy}
                      testId={`style-option-${CUSTOM_ANIMATION_TYPE_OPTION.id}`}
                      onClick={() => commit({ animationType: CUSTOM_ANIMATION_TYPE_OPTION.id })}
                    />
                  </div>
                </div>

                {hasLegacyAnimType && (
                  <StudioNotice
                    tone="gold"
                    actions={
                      <StudioButton
                        variant="outline"
                        size="sm"
                        onClick={() => commit({ animationType: 'Auto' })}
                      >
                        Use Auto
                      </StudioButton>
                    }
                  >
                    Legacy preset active: <strong>{cfg.animationType}</strong>. Select any reference image below or Auto to update.
                  </StudioNotice>
                )}

                <div
                  data-testid="animation-type-options-grid"
                  className="grid grid-cols-2 gap-1.5 sm:gap-2 max-h-[440px] overflow-y-auto overflow-x-hidden pr-1 min-w-0 w-full"
                >
                  {ANIMATION_TYPE_OPTIONS.map((opt) => {
                    const selected = cfg.animationType === opt.id;
                    const attrNote = getVisualStyleAttributionNote('animation-types', opt.id);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={isBusy}
                        aria-pressed={selected}
                        title={`${opt.label} — ${opt.description}${attrNote ? ` (${attrNote})` : ''}`}
                        data-testid={`style-option-${opt.id}`}
                        onClick={() => commit({ animationType: selected ? 'Auto' : opt.id })}
                        className={`group relative text-left rounded-lg p-1.5 sm:p-2 border transition-colors flex items-center gap-2 sm:gap-2.5 min-w-0 w-full overflow-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                          selected
                            ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/55'
                            : 'bg-[#1C120D] border-white/[0.08] hover:border-[#C9A24D]/45'
                        }`}
                      >
                        <div className="relative shrink-0">
                          <StylePreviewThumb
                            src={opt.previewImage}
                            alt={opt.label}
                            fallbackTitle={opt.label}
                            containerClassName="w-14 h-10 sm:w-24 sm:h-14 shrink-0"
                            onAssetError={registerMissingAsset}
                            onAssetRecovered={clearMissingAsset}
                          />
                          {selected && (
                            <span
                              aria-label="Selected"
                              className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shadow"
                            >
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p
                            className={`text-[11px] font-semibold leading-snug line-clamp-1 ${
                              selected ? 'text-[#E6C775]' : 'text-[#F4F4F5]'
                            }`}
                          >
                            {opt.label}
                          </p>
                          <p className="text-[10px] text-[#A1A1AA] leading-snug line-clamp-1">
                            {opt.description}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="rounded-lg bg-[#1C120D] border border-white/[0.08] px-3 py-2 text-[11px] text-[#D4D4D8] flex items-start gap-2.5">
                  {eff.referenceImageUrl && (
                    <img
                      src={eff.referenceImageUrl}
                      alt={eff.animationTypeLabel}
                      className="w-14 h-10 sm:w-20 sm:h-12 rounded object-cover border border-[#C9A24D]/40 shrink-0 mt-0.5"
                    />
                  )}
                  <div className="min-w-0 space-y-1">
                    <div>
                      <span className="font-semibold text-[#E6C775]">
                        Selected Animation Type ({eff.animationTypeLabel}):
                      </span>{' '}
                      {activeAnimTypeOpt
                        ? activeAnimTypeOpt.description
                        : SHARED_STYLE_AUTO_OPTIONS.animationType.description}
                    </div>
                    {eff.referenceStylePrompt && (
                      <div className="text-[10.5px] text-[#86EFAC] leading-relaxed">
                        Visual Style Reference Active: {eff.referenceStylePrompt}
                      </div>
                    )}
                  </div>
                </div>

                {cfg.animationType === 'Custom Description' && (
                  <div className="pt-2 border-t border-white/[0.08]">
                    <StudioFormField
                      htmlFor="custom-animation-type-input"
                      label="Custom Description"
                      requirement="required"
                      error={
                        !cfg.customStyleValues.animationType?.trim()
                          ? 'Prompt များတွင် ယေဘုယျစကားလုံးများ မဖြစ်စေရန် စိတ်ကြိုက် Animation ပုံစံအသေးစိတ် ထည့်သွင်းပါ။'
                          : null
                      }
                      errorTestId="validation-warning-animationType"
                    >
                      <StudioInput
                        id="custom-animation-type-input"
                        data-testid="custom-input-animationType"
                        type="text"
                        disabled={isBusy}
                        value={cfg.customStyleValues.animationType ?? ''}
                        onChange={(e) =>
                          commit({
                            customStyleValues: {
                              ...cfg.customStyleValues,
                              animationType: e.target.value,
                            },
                          })
                        }
                        placeholder="ဥပမာ - လက်ရေးမှင်ခြယ် Stop Motion ပုံစံ"
                        className="bg-[#1C120D]"
                      />
                    </StudioFormField>
                  </div>
                )}
          </div>
        )}

        {/* Custom Style Instructions (shown when a section is expanded or already filled) */}
        {(activeSection !== null || Boolean(cfg.customInstructions?.trim())) && (
          <div
            data-testid="custom-style-instructions-box"
            className="rounded-xl border border-white/[0.08] bg-[#1D130D] p-3"
          >
            <StudioFormField
              htmlFor="custom-style-instructions-input"
              label="ဒါရိုက်တာ ရုပ်ထွက်ညွှန်ကြားချက် (စိတ်ကြိုက်)"
              requirement="optional"
              helperText="မူရင်းဝတ္ထုစာသားကို မပြောင်းလဲဘဲ ဇာတ်ဝင်ခန်းနှင့် Shot Prompt များတွင်သာ အသုံးပြုပါမည်။"
            >
              <StudioTextarea
                id="custom-style-instructions-input"
                data-testid="custom-style-instructions-input"
                rows={2}
                disabled={isBusy}
                value={cfg.customInstructions ?? ''}
                onChange={(e) => commit({ customInstructions: e.target.value })}
                placeholder="ဥပမာ - ညနေခင်း ရွှေရောင်လမ်းမီးတိုင်များ၊ မိုးဖွဲလေးများနှင့် ဇာတ်ကောင်အသွင်အပြင် တစ်သမတ်တည်း ထိန်းသိမ်းရန်..."
              />
            </StudioFormField>
          </div>
        )}

        {(!styleValidation.valid || customRefinementMissing.length > 0) && (
          <StudioNotice
            tone="warning"
            testId="visual-style-validation-banner"
            icon={<AlertTriangle className="w-4 h-4 text-[#FBBF24] shrink-0" />}
          >
            <div className="space-y-0.5">
              {styleValidation.issues.map((iss) => (
                <p key={iss}>{iss}</p>
              ))}
              {customRefinementMissing.map((cat) => (
                <p key={cat.key}>
                  {cat.title} ကို Custom ရွေးချယ်ထားသော်လည်း စာသားမဖြည့်ရသေးပါ (အလိုအလျောက် ညှိယူပါမည်)။
                </p>
              ))}
            </div>
          </StudioNotice>
        )}

      <StudioConfirmDialog
        isOpen={showResetConfirm}
        onCancel={() => setShowResetConfirm(false)}
        onConfirm={handleResetConfirmed}
        titleId="visual-style-reset-confirm-title"
        title="Auto သို့ ပြန်ထားမည်လား?"
        description="Animation Style, Art Style, Animation Type နှင့် စိတ်ကြိုက်ရုပ်ထွက်ညွှန်ကြားချက်များ အားလုံးကို မူလ Auto ပုံစံသို့ ပြန်ပြောင်းပါမည်။"
        confirmLabel="Auto သို့ ပြန်ထားမည်"
        cancelLabel="လက်ရှိပုံစံ ထားမည်"
        confirmVariant="danger"
        confirmTestId="visual-style-reset-confirm-btn"
        cancelTestId="visual-style-reset-cancel-btn"
      />
    </WrapperTag>
  );
};
