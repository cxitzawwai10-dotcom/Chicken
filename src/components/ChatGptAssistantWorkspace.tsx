import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Film,
  Info,
  MessageCircle,
  Upload,
  Zap,
} from 'lucide-react';
import {
  CHATGPT_ANIMATION_TYPE_OPTIONS,
  CHATGPT_PROMPT_VERSION,
  CHATGPT_WEB_URL,
  SAME_CONVERSATION_GUIDANCE,
  buildChatGptPart1Prompt,
  buildChatGptPart2Prompt,
  copyTextToClipboard,
  getChatGptAnimationTypeOption,
  launchExternalChatGpt,
  type ChatGptAnimationTypeId,
  type ChatGptLaunchResult,
} from '../core/chatgptAssistantPrompts';
import {
  getDocumentParserForFile,
  validateImportFileMeta,
  validateImportTextContent,
} from '../core/chatgptImportParser';
import type { ChatGptImportRecord, NovelProject } from '../core/types';
import { getStudioButtonClasses } from '../core/uiTokens';
import { buildBuiltinAnimationReferenceBinding } from '../core/visualStyleConfig';
import { ChatGptImportReview } from './ChatGptImportReview';
import {
  StudioButton,
  StudioCard,
  StudioCollapsible,
  StudioLoadingState,
  StudioNotice,
  StudioSectionHeader,
  StudioStatusBadge,
} from './ui/StudioPrimitives';

interface ChatGptAssistantWorkspaceProps {
  project: NovelProject;
  isBusy: boolean;
  onSelectAnimationType: (animationType: ChatGptAnimationTypeId) => Promise<void> | void;
  onConfirmImport: (confirmedDraft: ChatGptImportRecord) => Promise<void>;
  onStartProcess01: () => Promise<void>;
  onPendingReviewChange?: (hasPendingDraft: boolean) => void;
  wizardMode?: boolean;
}

export const ChatGptAssistantWorkspace: React.FC<ChatGptAssistantWorkspaceProps> = ({
  project,
  isBusy,
  onSelectAnimationType,
  onConfirmImport,
  onStartProcess01,
  onPendingReviewChange,
  wizardMode = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [launchResult, setLaunchResult] = useState<ChatGptLaunchResult | null>(null);

  const [part1Copied, setPart1Copied] = useState(false);
  const [part1Error, setPart1Error] = useState<string | null>(null);
  const [part1Expanded, setPart1Expanded] = useState(false);

  const [part2Copied, setPart2Copied] = useState(false);
  const [part2Error, setPart2Error] = useState<string | null>(null);
  const [part2Expanded, setPart2Expanded] = useState(false);

  const [importError, setImportError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [pendingDraft, setPendingDraft] = useState<ChatGptImportRecord | null>(null);
  const [optimisticAnimationType, setOptimisticAnimationType] =
    useState<ChatGptAnimationTypeId | null>(null);
  const [isReadingFile, setIsReadingFile] = useState(false);

  const confirmedImport =
    project.chatgpt_import?.confirmation_status === 'confirmed' ? project.chatgpt_import : null;

  const projectAnimationOption = getChatGptAnimationTypeOption(
    project.chatgpt_assistant_animation_type
  );
  const draftAnimationOption = getChatGptAnimationTypeOption(
    pendingDraft?.selected_animation_type
  );
  const optimisticOption = getChatGptAnimationTypeOption(optimisticAnimationType);
  const effectiveAnimationOption =
    draftAnimationOption ?? optimisticOption ?? projectAnimationOption ?? null;
  const effectiveAnimationTypeId: ChatGptAnimationTypeId | null =
    effectiveAnimationOption?.id ?? null;

  const [animationSectionOpen, setAnimationSectionOpen] = useState<boolean>(false);
  const [promptsSectionOpen, setPromptsSectionOpen] = useState<boolean>(false);

  React.useEffect(() => {
    const resolvedId =
      getChatGptAnimationTypeOption(project.chatgpt_assistant_animation_type)?.id ?? null;
    setOptimisticAnimationType(resolvedId);
    setAnimationSectionOpen(false);
    setPromptsSectionOpen(false);
  }, [project.project.project_id, project.chatgpt_assistant_animation_type]);

  const part1PromptText = buildChatGptPart1Prompt(effectiveAnimationTypeId);
  const part2PromptText = buildChatGptPart2Prompt(effectiveAnimationTypeId);

  const activeReference = effectiveAnimationTypeId
    ? buildBuiltinAnimationReferenceBinding(effectiveAnimationTypeId)
    : null;

  const setDraftState = (next: ChatGptImportRecord | null) => {
    setPendingDraft(next);
    onPendingReviewChange?.(Boolean(next));
  };

  const handleSelectAnimation = async (animationType: ChatGptAnimationTypeId) => {
    setOptimisticAnimationType(animationType);
    if (pendingDraft) {
      setDraftState({
        ...pendingDraft,
        selected_animation_type: animationType,
      });
    }
    await onSelectAnimationType(animationType);
    setAnimationSectionOpen(false);
  };

  const handleOpenChatGpt = () => {
    const res = launchExternalChatGpt();
    setLaunchResult(res);
  };

  const handleCopyPrompt = async (which: 'part1' | 'part2') => {
    const text = which === 'part1' ? part1PromptText : part2PromptText;
    const res = await copyTextToClipboard(text);
    if (which === 'part1') {
      if (res.ok) {
        setPart1Error(null);
        setPart1Copied(true);
        setTimeout(() => setPart1Copied(false), 2400);
      } else {
        setPart1Copied(false);
        setPart1Error(res.error || 'Prompt 1 ကို ကူးယူ၍ မရပါ။');
      }
    } else {
      if (res.ok) {
        setPart2Error(null);
        setPart2Copied(true);
        setTimeout(() => setPart2Copied(false), 2400);
      } else {
        setPart2Copied(false);
        setPart2Error(res.error || 'Prompt 2 ကို ကူးယူ၍ မရပါ။');
      }
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setImportError(null);
    setImportNotice(null);
    setIsReadingFile(true);
    try {
      const metaValidation = validateImportFileMeta({
        filename: file.name,
        fileSizeBytes: file.size,
        mimeType: file.type,
      });
      if (!metaValidation.valid) {
        setImportError(metaValidation.error || 'ဖိုင်ပုံစံ မမှန်ကန်ပါ။');
        return;
      }

      const rawText = await file.text();
      const textValidation = validateImportTextContent(rawText);
      if (!textValidation.valid) {
        setImportError(textValidation.error || '.txt ဇာတ်လမ်းစာသား မမှန်ကန်ပါ။');
        return;
      }

      const parser = getDocumentParserForFile(file.name);
      const parsed = parser.parse({
        filename: file.name,
        rawText,
        fileSizeBytes: file.size,
      });
      const mergedSelection =
        projectAnimationOption?.id ?? parsed.selected_animation_type ?? null;
      setDraftState({
        ...parsed,
        selected_animation_type: mergedSelection,
      });
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'ရွေးချယ်ထားသော .txt ဖိုင်ကို ဖတ်မရပါ။'
      );
    } finally {
      setIsReadingFile(false);
    }
  };

  const handleConfirm = async () => {
    if (!pendingDraft) return;
    if (!effectiveAnimationTypeId) {
      setImportError(
        'တင်သွင်းမှု အတည်မပြုမီ အပေါ်ရှိ Animation Type ၇ မျိုးထဲမှ ၁ မျိုးကို ရွေးချယ်ပေးပါ။'
      );
      return;
    }
    setImportError(null);
    const finalizedDraft: ChatGptImportRecord = {
      ...pendingDraft,
      selected_animation_type: effectiveAnimationTypeId,
    };
    await onConfirmImport(finalizedDraft);
    const savedName = finalizedDraft.original_filename;
    setDraftState(null);
    setImportNotice(
      `"${savedName}" ဖိုင်နှင့် "${effectiveAnimationTypeId}" ပုံစံကို အတည်ပြုသိမ်းဆည်းပြီးပါပြီ။`
    );
  };

  const handleCancelReview = () => {
    setDraftState(null);
    setImportError(null);
    setImportNotice('တင်သွင်းမှု စစ်ဆေးခြင်းကို ပယ်ဖျက်လိုက်ပါသည်။ မူလပရောဂျက်အချက်အလက်များ မပြောင်းလဲပါ။');
  };

  const sectionVariant = wizardMode ? 'surface' : 'well';
  const sectionPadding = wizardMode ? 'p-5 sm:p-6' : 'p-4';
  const tileSurfaceClass = wizardMode ? 'bg-[#120A07]' : 'bg-[#1C120D]';

  const content = (
    <>
      <div
        className={
          wizardMode
            ? 'rounded-2xl bg-[#19100B]/90 border border-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.03),0_16px_44px_rgba(0,0,0,0.48)] divide-y divide-white/[0.06] overflow-hidden'
            : 'space-y-4'
        }
      >
        {/* Step 1: Open ChatGPT */}
        <section className={`${wizardMode ? 'px-5 sm:px-6 py-4' : `${sectionPadding} rounded-xl bg-[#120A07] border border-white/[0.06]`} space-y-3`}>
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <span className="w-8 h-8 rounded-lg bg-[#241710] border border-[#C9A24D]/25 flex items-center justify-center text-[#DFC070] shrink-0 mt-0.5">
                <MessageCircle className="w-4 h-4" strokeWidth={1.75} />
              </span>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-xs sm:text-sm font-medium text-[#F6F1E7]">
                    ၁. ChatGPT ဖွင့်ရန်
                  </h3>
                  <span className="text-[10.5px] font-mono text-[#A4A19A]">
                    · Prompts v{CHATGPT_PROMPT_VERSION}
                  </span>
                </div>
                <p className="text-[11.5px] text-[#8E8B83] leading-relaxed">
                  အောက်တွင် Animation Type ရွေးချယ်ပြီး ChatGPT ၌ Part 1 နှင့် Part 2 ဖြင့် ဇာတ်လမ်းဖန်တီးကာ ရရှိလာသော <code className="text-[#ECCE82]">.txt</code> ဖိုင်ကို ပြန်တင်သွင်းပါ။
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <StudioButton
                variant="outline"
                size="sm"
                data-testid="chatgpt-open-btn"
                onClick={handleOpenChatGpt}
                leftIcon={<ExternalLink className="w-3.5 h-3.5" strokeWidth={1.75} />}
              >
                ChatGPT ဖွင့်ရန်
              </StudioButton>
              <a
                href={CHATGPT_WEB_URL}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="chatgpt-web-fallback-link"
                className="text-xs text-[#A4A19A] hover:text-[#ECCE82] underline underline-offset-4 px-2 py-1 transition-colors"
              >
                chatgpt.com
              </a>
            </div>
          </div>

          {launchResult && (
            <StudioNotice
              tone={
                launchResult.status === 'popup_blocked' || launchResult.status === 'failed'
                  ? 'warning'
                  : 'info'
              }
              role="status"
              testId="chatgpt-launch-status"
              icon={<Info className="w-4 h-4 text-[#C9A24D]" strokeWidth={1.75} />}
            >
              {launchResult.message}
            </StudioNotice>
          )}
        </section>

        {/* Step 2: Animation Type Selection — Collapsible Expand Row */}
        <StudioCollapsible
          variant={wizardMode ? 'flush' : sectionVariant}
          open={animationSectionOpen}
          onOpenChange={setAnimationSectionOpen}
          testId="chatgpt-animation-type-section"
          toggleTestId="chatgpt-animation-type-toggle"
          icon={<Film className="w-4 h-4" strokeWidth={1.75} />}
          title="၂. Animation Type ရွေးချယ်ခြင်း (၇ မျိုး)"
          summaryText={
            effectiveAnimationOption
              ? `ရွေးချယ်ထားသည်: ${effectiveAnimationOption.myanmarNumber} ${effectiveAnimationOption.id}`
              : 'မရွေးချယ်ရသေး'
          }
          subtitle="Visual/Cinematic တင်ဆက်ပုံ ၇ မျိုးထဲမှ ၁ မျိုးကို ရွေးချယ်ပါ (AI က အလိုအလျောက် မရွေးချယ်ပါ)။"
          bodyClassName="px-5 sm:px-6 pb-5 pt-3 border-t border-white/[0.06] space-y-4"
        >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span data-testid="chatgpt-selected-animation-badge">
            <StudioStatusBadge
              tone={effectiveAnimationOption ? 'active' : 'warning'}
              label={
                effectiveAnimationOption
                  ? `ရွေးချယ်ပြီး: ${effectiveAnimationOption.myanmarNumber} ${effectiveAnimationOption.id}`
                  : 'မရွေးချယ်ရသေး (AI မှ အလိုအလျောက် မရွေးပါ)'
              }
            />
          </span>
        </div>

        <div
          role="radiogroup"
          aria-label="Animation Type ရွေးချယ်ရန် (၇ မျိုး)"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5"
        >
          {CHATGPT_ANIMATION_TYPE_OPTIONS.map((opt) => {
            const isSelected = effectiveAnimationOption?.id === opt.id;
            const refBinding = buildBuiltinAnimationReferenceBinding(opt.id);
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={isSelected}
                disabled={isBusy}
                data-testid={`chatgpt-animation-type-${opt.id}`}
                onClick={() => void handleSelectAnimation(opt.id)}
                className={`group text-left rounded-xl p-2.5 border transition-colors flex flex-col gap-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                  isSelected
                    ? 'bg-[#18140C] border-[#C9A24D] ring-1 ring-[#C9A24D]/55'
                    : `${tileSurfaceClass} border-white/[0.08] hover:border-[#C9A24D]/45`
                } disabled:opacity-55`}
              >
                {refBinding?.imageUrl && (
                  <div className="relative w-full aspect-[16/10] overflow-hidden rounded-lg bg-[#100906] border border-white/[0.08]">
                    <img
                      src={refBinding.imageUrl}
                      alt={opt.displayLabel}
                      loading="lazy"
                      className="w-full h-full object-cover object-[center_22%] transition-transform duration-300 group-hover:scale-[1.03]"
                    />
                    {isSelected && (
                      <span
                        aria-label="ရွေးချယ်ပြီး"
                        className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-[#C9A24D] text-[#130C08] flex items-center justify-center shadow"
                      >
                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                      </span>
                    )}
                  </div>
                )}
                <div className="min-w-0 space-y-0.5 px-0.5">
                  <p
                    className={`text-xs font-semibold leading-snug ${
                      isSelected ? 'text-[#E6C775]' : 'text-[#F4F4F5]'
                    }`}
                  >
                    {opt.myanmarNumber} {opt.id}
                  </p>
                  <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                    {opt.myanmarDescription}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {effectiveAnimationOption ? (
          <StudioNotice
            tone="info"
            testId="chatgpt-animation-metadata-summary"
            actions={
              <span className="text-[11px] text-[#A1A1AA]">
                Part 1, Part 2, ဝတ္ထုဖန်တီးမှုနှင့် ရလဒ်ထုတ်လုပ်မှုများတွင် အသုံးပြုပါမည်။
              </span>
            }
          >
            <div>
              <span className="font-semibold text-[#E6C775]">ပရောဂျက်တွင် သိမ်းဆည်းပြီး:</span>{' '}
              <span>
                {effectiveAnimationOption.myanmarNumber} {effectiveAnimationOption.displayLabel}
              </span>
              {activeReference?.styleProfile && (
                <span className="block text-[11px] text-[#A1A1AA] mt-0.5">
                  ရုပ်ထွက်ပုံစံ: {activeReference.styleProfile.artAndRenderingStyle} ·{' '}
                  {activeReference.styleProfile.lightingAndShading}
                </span>
              )}
            </div>
          </StudioNotice>
        ) : (
          <StudioNotice tone="info" testId="chatgpt-animation-unselected-note">
            Animation Type မရွေးချယ်ရသေးပါ။ အပေါ်ရှိ ၇ မျိုးထဲမှ ၁ မျိုးကို ရွေးချယ်ပါ။
          </StudioNotice>
        )}
      </StudioCollapsible>

      {/* Step 3 & Step 4: Built-in Prompts Part 1 & Part 2 — Collapsible Expand Row */}
      <StudioCollapsible
        variant={wizardMode ? 'flush' : sectionVariant}
        open={promptsSectionOpen}
        onOpenChange={setPromptsSectionOpen}
        testId="chatgpt-prompts-section"
        toggleTestId="chatgpt-prompts-toggle"
        icon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
        title="၃ နှင့် ၄. ChatGPT Prompts (Part 1 & Part 2)"
        summaryText={`v${CHATGPT_PROMPT_VERSION}${effectiveAnimationOption ? ` · ${effectiveAnimationOption.id}` : ''}`}
        subtitle="Part 1 ကိုကူးပြီး ChatGPT တွင် ဇာတ်လမ်းဖန်တီးပါ၊ ထို့နောက် စကားဝိုင်းတစ်ခုတည်း၌ Part 2 ဖြင့် .txt ထုတ်ယူပါ။"
        bodyClassName="px-5 sm:px-6 pb-5 pt-3 border-t border-white/[0.06]"
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Part 1 */}
          <StudioCard
            variant={wizardMode ? 'well' : 'surface'}
            as="section"
            className={`${sectionPadding} space-y-3 flex flex-col justify-between`}
          >
            <div className="space-y-2.5">
              <span className="block text-[11px] font-mono font-semibold text-[#E6C775]">
                ၃ · PART 1 (v{CHATGPT_PROMPT_VERSION})
              </span>
            <h3 className="text-sm font-semibold text-[#F4F4F5]">
              ဇာတ်လမ်းဖန်တီးခြင်း Prompt (v{CHATGPT_PROMPT_VERSION})
            </h3>
            <p className="text-xs text-[#A1A1AA] leading-relaxed">
              Part 1 ကို ChatGPT စာမျက်နှာသစ်တွင် ကူးထည့်ပါ။ Animation Type ၇ မျိုး စည်းမျဉ်းများ ပါဝင်ပြီး
              {effectiveAnimationOption ? ` သင်ရွေးချယ်ထားသော (${effectiveAnimationOption.id}) ပါဝင်ပါသည်` : ''}။
            </p>
            <StudioCollapsible
              variant="well"
              open={part1Expanded}
              onOpenChange={setPart1Expanded}
              toggleTestId="chatgpt-toggle-part1-preview"
              title="Prompt 1 စာသားကြည့်ရန်"
            >
              <pre
                data-testid="chatgpt-part1-preview"
                className="pt-2 text-[11px] text-[#D4D4D8] whitespace-pre-wrap max-h-60 overflow-y-auto font-mono leading-relaxed"
              >
                {part1PromptText}
              </pre>
            </StudioCollapsible>
          </div>

          <div className="space-y-2 pt-1">
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="chatgpt-copy-part1-btn"
              onClick={() => void handleCopyPrompt('part1')}
              className="w-full"
              leftIcon={
                part1Copied ? (
                  <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#C9A24D]" />
                )
              }
            >
              {part1Copied ? (
                <span className="text-[#86EFAC]">Prompt 1 ကူးပြီးပါပြီ</span>
              ) : (
                <span>Prompt 1 ကူးမည်</span>
              )}
            </StudioButton>
            {part1Error && (
              <StudioNotice tone="error" role="alert">
                {part1Error}
              </StudioNotice>
            )}
          </div>
        </StudioCard>

        {/* Part 2 */}
        <StudioCard
          variant={wizardMode ? 'well' : 'surface'}
          as="section"
          className={`${sectionPadding} space-y-3 flex flex-col justify-between`}
        >
          <div className="space-y-2.5">
            <span className="block text-[11px] font-mono font-semibold text-[#E6C775]">
              ၄ · PART 2 (v{CHATGPT_PROMPT_VERSION})
            </span>
            <h3 className="text-sm font-semibold text-[#F4F4F5]">
              ဇာတ်လမ်းထုတ်ယူခြင်း Prompt (Export)
            </h3>
            <StudioNotice tone="gold" testId="chatgpt-same-conversation-note">
              {SAME_CONVERSATION_GUIDANCE}
              {effectiveAnimationOption && (
                <span className="block mt-1 font-semibold text-[#E6C775]">
                  ရွေးချယ်ထားသောပုံစံ: {effectiveAnimationOption.id}
                </span>
              )}
            </StudioNotice>
            <StudioCollapsible
              variant="well"
              open={part2Expanded}
              onOpenChange={setPart2Expanded}
              toggleTestId="chatgpt-toggle-part2-preview"
              title="Prompt 2 စာသားကြည့်ရန်"
            >
              <pre
                data-testid="chatgpt-part2-preview"
                className="pt-2 text-[11px] text-[#D4D4D8] whitespace-pre-wrap max-h-60 overflow-y-auto font-mono leading-relaxed"
              >
                {part2PromptText}
              </pre>
            </StudioCollapsible>
          </div>

          <div className="space-y-2 pt-1">
            <StudioButton
              variant="secondary"
              size="md"
              data-testid="chatgpt-copy-part2-btn"
              onClick={() => void handleCopyPrompt('part2')}
              className="w-full"
              leftIcon={
                part2Copied ? (
                  <Check className="w-3.5 h-3.5 text-[#4ADE80]" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-[#C9A24D]" />
                )
              }
            >
              {part2Copied ? (
                <span className="text-[#86EFAC]">Prompt 2 ကူးပြီးပါပြီ</span>
              ) : (
                <span>Prompt 2 ကူးမည်</span>
              )}
            </StudioButton>
            {part2Error && (
              <StudioNotice tone="error" role="alert">
                {part2Error}
              </StudioNotice>
            )}
          </div>
        </StudioCard>
        </div>
      </StudioCollapsible>

      {/* Step 5: Upload / Import .txt */}
      <section
        className={`${wizardMode ? 'px-5 sm:px-6 py-4 bg-[#C9A24D]/[0.02]' : `rounded-xl border border-dashed border-[#C9A24D]/40 ${sectionPadding}`} space-y-3`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#241710] border border-[#C9A24D]/25 flex items-center justify-center text-[#DFC070] shrink-0 mt-0.5">
              <Upload className="w-4 h-4" strokeWidth={1.75} />
            </span>
            <div className="space-y-0.5 min-w-0">
              <h3 className="text-xs sm:text-sm font-medium text-[#F6F1E7]">
                ၅. ထုတ်ယူထားသော ဇာတ်လမ်းဖိုင် (.txt) တင်သွင်းရန်
              </h3>
              <p className="text-[11.5px] text-[#8E8B83] leading-relaxed">
                UTF-8 <code className="text-[#ECCE82]">.txt</code> ဖိုင်များ (အများဆုံး 5 MB) တင်သွင်းနိုင်သည်။ မသိမ်းဆည်းမီ ခေါင်းစဉ်၊ အကျဉ်းနှင့် Animation Type တို့ကို စစ်ဆေးအတည်ပြုပါ။
              </p>
            </div>
          </div>
          <div className="shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,text/plain"
              data-testid="chatgpt-file-input"
              onChange={(e) => void handleFileChange(e)}
              className="sr-only"
              aria-label="ChatGPT .txt ဇာတ်လမ်းဖိုင် တင်သွင်းရန်"
            />
            <StudioButton
              variant={
                !confirmedImport && !pendingDraft
                  ? wizardMode
                    ? 'outline'
                    : 'primary'
                  : 'secondary'
              }
              size="sm"
              loading={isReadingFile}
              data-testid="chatgpt-upload-trigger-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={isBusy || isReadingFile}
              leftIcon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
            >
              {confirmedImport ? 'အခြား .txt ဖိုင် တင်သွင်းရန်' : '.txt ဇာတ်လမ်းဖိုင် တင်ရန်'}
            </StudioButton>
          </div>
        </div>

        {isReadingFile && (
          <StudioLoadingState
            label=".txt ဇာတ်လမ်းဖိုင်ကို ဖတ်ရှုစစ်ဆေးနေသည်..."
            detail="ခေါင်းစဉ်၊ အခန်းများ၊ ဇာတ်ကောင်များနှင့် နေရာများကို ခွဲခြမ်းစိတ်ဖြာနေပါသည်။"
          />
        )}

        {importError && (
          <StudioNotice
            tone="error"
            role="alert"
            testId="chatgpt-import-error"
            icon={<AlertCircle className="w-4 h-4 shrink-0" />}
          >
            {importError}
          </StudioNotice>
        )}

        {importNotice && !importError && (
          <StudioNotice
            tone="success"
            role="status"
            testId="chatgpt-import-notice"
            icon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
          >
            {importNotice}
          </StudioNotice>
        )}
      </section>
      </div>

      {/* Pending Review Workspace */}
      {pendingDraft && (
        <ChatGptImportReview
          draft={pendingDraft}
          isBusy={isBusy}
          wizardMode={wizardMode}
          selectedAnimationType={effectiveAnimationTypeId}
          onSelectAnimationType={(animId) => void handleSelectAnimation(animId)}
          isAlreadyConfirmed={
            confirmedImport?.import_id === pendingDraft.import_id &&
            confirmedImport.confirmation_status === 'confirmed'
          }
          onUpdateDraft={setDraftState}
          onConfirmImport={handleConfirm}
          onCancelReview={handleCancelReview}
        />
      )}

      {/* Confirmed Import Summary */}
      {!pendingDraft && confirmedImport && (
        <StudioCard
          variant={sectionVariant}
          data-testid="chatgpt-confirmed-summary"
          className="border-[#4ADE80]/40 p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <StudioStatusBadge tone="success" label="တင်သွင်းမှု အတည်ပြုပြီး" />
                <span className="text-xs font-mono text-[#A1A1AA]">
                  {confirmedImport.original_filename}
                </span>
                {effectiveAnimationOption && (
                  <span data-testid="chatgpt-confirmed-animation-badge">
                    <StudioStatusBadge
                      tone="active"
                      label={`${effectiveAnimationOption.myanmarNumber} ${effectiveAnimationOption.id}`}
                    />
                  </span>
                )}
              </div>
              <h3 className="font-serif text-sm sm:text-base font-semibold text-[#F4F4F5]">
                {confirmedImport.edited_metadata.title || confirmedImport.parsed_data.title}
              </h3>
              <p className="text-xs text-[#D4D4D8] line-clamp-2">
                {confirmedImport.edited_metadata.synopsis || confirmedImport.parsed_data.synopsis}
              </p>
              <div className="flex flex-wrap gap-3 pt-1 text-[11px] text-[#A1A1AA] tabular-nums">
                <span>အခန်း {confirmedImport.edited_metadata.target_chapters} ခန်း</span>
                <span>ဇာတ်ကောင် {confirmedImport.parsed_data.characters.length} ဦး</span>
                <span>နေရာ {confirmedImport.parsed_data.environments_locations.length} ခု</span>
                <span>ပစ္စည်း {confirmedImport.parsed_data.props.length} ခု</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <StudioButton
                variant="secondary"
                size="md"
                data-testid="chatgpt-review-confirmed-btn"
                onClick={() => setDraftState(confirmedImport)}
                disabled={isBusy}
                leftIcon={<FileText className="w-3.5 h-3.5 text-[#C9A24D]" />}
              >
                တင်သွင်းမှု စစ်ဆေး/ပြင်ဆင်ရန်
              </StudioButton>
              {!wizardMode && (
                <StudioButton
                  variant="primary"
                  size="lg"
                  loading={isBusy}
                  data-testid="run-automated-chatgpt-btn"
                  onClick={() => void onStartProcess01()}
                  disabled={isBusy}
                  leftIcon={<Zap className="w-4 h-4" strokeWidth={1.75} />}
                >
                  ဝတ္ထုစတင် ဖန်တီးမည်
                </StudioButton>
              )}
            </div>
          </div>
          {wizardMode && (
            <p className="text-xs text-[#86EFAC] pt-2.5 border-t border-white/[0.08]">
              တင်သွင်းမှု အတည်ပြုပြီးပါပြီ။ ဝတ္ထုဖန်တီးမှု စတင်ရန် အောက်ရှိ <strong>ဝတ္ထုအပြည့်အစုံ ဖန်တီးမည်</strong> ခလုတ်ကို နှိပ်ပါ။
            </p>
          )}
        </StudioCard>
      )}
    </>
  );

  if (wizardMode) {
    return (
      <div data-testid="chatgpt-assistant-workspace" className="space-y-4">
        {content}
      </div>
    );
  }

  return (
    <StudioCard
      variant="surface"
      data-testid="chatgpt-assistant-workspace"
      className="p-4 sm:p-5 space-y-5"
    >
      {content}
    </StudioCard>
  );
};
