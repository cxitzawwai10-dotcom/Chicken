import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Lightbulb,
  Sliders,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  applyTxtUploadChoice,
  resolveTxtUploadAction,
  validateManualTxtFile,
  type PendingTxtUpload,
  type TxtUploadChoice,
} from '../../core/manualStoryTxtUpload';
import { computeStoryPreferencesProgress } from '../../core/storyStudioConfig';
import type { MyOwnStoryConfig, StoryInputForm } from '../../core/types';
import { MyOwnStoryStudio } from '../MyOwnStoryStudio';
import {
  StudioButton,
  StudioCard,
  StudioCollapsible,
  StudioFormField,
  StudioInput,
  StudioNotice,
  StudioSectionHeader,
  StudioSelect,
  StudioStatusBadge,
} from '../ui/StudioPrimitives';

interface MyOwnStoryCardProps {
  form: StoryInputForm;
  studioConfig: MyOwnStoryConfig;
  isBusy: boolean;
  stepValidationError: string | null;
  stepValidationTarget: string | null;
  onUpdateField: <K extends keyof StoryInputForm>(key: K, value: StoryInputForm[K]) => void;
  onChangeStudioConfigAndInput: (
    nextConfig: MyOwnStoryConfig,
    syncedStoryInput?: StoryInputForm
  ) => void;
  onSaveDraft: (nextInput: StoryInputForm, nextConfig: MyOwnStoryConfig) => Promise<void>;
  onStartProduction: (nextInput: StoryInputForm, nextConfig: MyOwnStoryConfig) => Promise<void>;
  onLoadSample: () => Promise<void>;
  onLoadFullSample: () => Promise<void>;
  onLoadDemo400?: () => Promise<void>;
  onClearValidationError: () => void;
}

export const MyOwnStoryCard: React.FC<MyOwnStoryCardProps> = ({
  form,
  studioConfig,
  isBusy,
  stepValidationError,
  stepValidationTarget,
  onUpdateField,
  onChangeStudioConfigAndInput,
  onSaveDraft,
  onStartProduction,
  onLoadSample,
  onLoadFullSample,
  onLoadDemo400,
  onClearValidationError,
}) => {
  const [additionalOpen, setAdditionalOpen] = useState(false);
  const [samplesOpen, setSamplesOpen] = useState(false);
  const [txtError, setTxtError] = useState<string | null>(null);
  const [txtSuccess, setTxtSuccess] = useState<string | null>(null);
  const [pendingUpload, setPendingUpload] = useState<PendingTxtUpload | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasDescription = form.raw_idea.trim().length > 0;
  const hasValidationError =
    Boolean(stepValidationError) && stepValidationTarget === 'raw_idea';

  const studioProgress = useMemo(
    () => computeStoryPreferencesProgress(studioConfig, form),
    [studioConfig, form]
  );

  const handleTxtFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setTxtError(null);
    setTxtSuccess(null);
    onClearValidationError();

    try {
      const rawText = await file.text();
      const validation = validateManualTxtFile({
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        rawText,
      });

      if (!validation.valid || !validation.content) {
        setPendingUpload(null);
        setTxtError(validation.error || 'Could not read story text from the selected .txt file.');
        return;
      }

      const action = resolveTxtUploadAction(form.raw_idea);
      if (action === 'insert_directly') {
        onUpdateField('raw_idea', validation.content);
        setPendingUpload(null);
        setTxtSuccess(
          `Loaded "${file.name}" (${(validation.charCount ?? validation.content.length).toLocaleString()} characters).`
        );
      } else {
        setPendingUpload({
          filename: file.name,
          content: validation.content,
          charCount: validation.charCount ?? validation.content.length,
        });
      }
    } catch {
      setPendingUpload(null);
      setTxtError(`Unable to read "${file.name}". Please ensure it is a readable UTF-8 .txt file.`);
    }
  };

  const handleResolvePendingUpload = (choice: TxtUploadChoice) => {
    if (!pendingUpload) return;
    if (choice === 'cancel') {
      setPendingUpload(null);
      return;
    }
    const merged = applyTxtUploadChoice(form.raw_idea, pendingUpload.content, choice);
    onUpdateField('raw_idea', merged);
    setTxtSuccess(
      choice === 'append'
        ? `Appended "${pendingUpload.filename}" to your existing story description.`
        : `Replaced description with "${pendingUpload.filename}".`
    );
    setPendingUpload(null);
  };

  return (
    <div data-testid="wizard-step-2-manual-story">
      <StudioCard
        variant="surface"
        as="section"
        data-testid="manual-story-unified-card"
        className="p-4 sm:p-5 space-y-4"
      >
        {/* 1. Card Heading */}
        <StudioSectionHeader
          title="My Own Story"
          subtitle="Enter your Burmese or English story below or load a .txt file. Keep things simple here—optional advanced controls stay tucked below."
          badge={
            hasDescription ? (
              <StudioStatusBadge tone="success" label="Ready" />
            ) : undefined
          }
          className="pb-2.5"
        />

        {/* 2. Main Story Description (Required) + TXT File Upload Inside Description Area */}
        <StudioFormField
          htmlFor="raw-idea"
          label="Main Story Description (ပင်မဇာတ်လမ်းစိတ်ကူး)"
          prominent
          requirement="required"
          error={hasValidationError ? stepValidationError : null}
          errorTestId="manual-raw-idea-validation"
        >
          <div
            data-testid="manual-description-area"
            className={`rounded-xl bg-[#130C08] border transition-colors overflow-hidden focus-within:border-[#C9A24D] focus-within:ring-1 focus-within:ring-[#C9A24D]/35 ${
              hasValidationError ? 'border-[#EF4444]' : 'border-white/[0.12]'
            }`}
          >
            {/* Description Toolbar: Helper text, char count, Upload .txt, Sample Starters */}
            <div className="px-3.5 py-2 border-b border-white/[0.06] bg-[#19100B] flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#A1A1AA]">
                <span>Write directly or import a plain-text .txt file</span>
                <span className="text-white/25" aria-hidden="true">
                  ·
                </span>
                <span className="tabular-nums text-[#8E8E98]" data-testid="manual-raw-idea-char-count">
                  {form.raw_idea.length.toLocaleString()} chars
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  id="manual-txt-upload-input"
                  data-testid="manual-txt-upload-input"
                  type="file"
                  accept=".txt,text/plain"
                  aria-label="Upload .txt story file"
                  disabled={isBusy}
                  onChange={(e) => void handleTxtFileChange(e)}
                  className="sr-only"
                />
                <StudioButton
                  variant="outline"
                  size="sm"
                  data-testid="manual-txt-upload-btn"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  leftIcon={<Upload className="w-3.5 h-3.5" strokeWidth={1.75} />}
                >
                  Upload .txt
                </StudioButton>

                <StudioButton
                  variant="ghost"
                  size="sm"
                  data-testid="story-input-demo-starters-toggle"
                  aria-expanded={samplesOpen}
                  disabled={isBusy}
                  onClick={() => setSamplesOpen((prev) => !prev)}
                  leftIcon={<Sparkles className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
                >
                  Sample Starters
                </StudioButton>
              </div>
            </div>

            {/* Optional Sample Starters Drawer (kept inside the same card) */}
            {samplesOpen && (
              <div
                data-testid="story-input-demo-starters"
                className="px-3.5 py-3 border-b border-white/[0.06] bg-[#1C120D] space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] text-[#A1A1AA] leading-relaxed">
                    <strong className="text-[#E6C775] font-medium">Optional Samples:</strong>{' '}
                    Populate pre-written Burmese story examples for quick testing.
                  </p>
                  <button
                    type="button"
                    aria-label="Close sample starters"
                    onClick={() => setSamplesOpen(false)}
                    className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-md text-[#8E8E98] hover:text-[#F4F4F5] hover:bg-white/[0.05] transition-colors shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {onLoadDemo400 && (
                    <StudioButton
                      variant="outline"
                      size="sm"
                      data-testid="load-demo-400-btn"
                      onClick={() => void onLoadDemo400()}
                      disabled={isBusy}
                      leftIcon={<Sparkles className="w-3.5 h-3.5" strokeWidth={1.75} />}
                    >
                      Load 400-Char Demo
                    </StudioButton>
                  )}
                  <StudioButton
                    variant="secondary"
                    size="sm"
                    data-testid="load-full-sample-btn"
                    onClick={() => void onLoadFullSample()}
                    disabled={isBusy}
                    leftIcon={<Lightbulb className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
                  >
                    Load Full Sample Demo
                  </StudioButton>
                  <StudioButton
                    variant="secondary"
                    size="sm"
                    data-testid="load-burmese-sample-btn"
                    onClick={() => void onLoadSample()}
                    disabled={isBusy}
                    leftIcon={<FileText className="w-3.5 h-3.5 text-[#C9A24D]" strokeWidth={1.75} />}
                  >
                    Load Burmese Sample Text
                  </StudioButton>
                </div>
              </div>
            )}

            {/* Inline Append vs Replace Prompt when description already contains text */}
            {pendingUpload && (
              <div
                role="region"
                aria-label="Choose how to insert uploaded text"
                data-testid="txt-upload-choice-banner"
                className="px-3.5 py-3 border-b border-[#C9A24D]/35 bg-[#16130B] space-y-2.5"
              >
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#FDE68A]">
                    Your description already has text. How should "{pendingUpload.filename}" (
                    {pendingUpload.charCount.toLocaleString()} chars) be inserted?
                  </p>
                  <p className="text-[11px] text-[#D4D4D8] line-clamp-2 bg-[#130C08]/80 rounded-lg px-2.5 py-1.5 border border-white/[0.08]">
                    {pendingUpload.content}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <StudioButton
                    variant="primary"
                    size="sm"
                    data-testid="txt-upload-append-btn"
                    onClick={() => handleResolvePendingUpload('append')}
                  >
                    Append to Existing
                  </StudioButton>
                  <StudioButton
                    variant="outline"
                    size="sm"
                    data-testid="txt-upload-replace-btn"
                    onClick={() => handleResolvePendingUpload('replace')}
                  >
                    Replace Existing
                  </StudioButton>
                  <StudioButton
                    variant="tertiary"
                    size="sm"
                    data-testid="txt-upload-cancel-btn"
                    onClick={() => handleResolvePendingUpload('cancel')}
                  >
                    Cancel
                  </StudioButton>
                </div>
              </div>
            )}

            {/* Inline Upload Error / Confirmation */}
            {txtError && (
              <div className="px-3.5 pt-2.5">
                <StudioNotice
                  tone="error"
                  role="alert"
                  testId="manual-txt-upload-error"
                  icon={<AlertCircle className="w-4 h-4 shrink-0" />}
                  actions={
                    <button
                      type="button"
                      aria-label="Dismiss upload error"
                      onClick={() => setTxtError(null)}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded text-[#FCA5A5] hover:bg-white/[0.06]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  }
                >
                  {txtError}
                </StudioNotice>
              </div>
            )}

            {txtSuccess && (
              <div className="px-3.5 pt-2.5">
                <StudioNotice
                  tone="success"
                  role="status"
                  testId="manual-txt-upload-success"
                  icon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
                  actions={
                    <button
                      type="button"
                      aria-label="Dismiss upload confirmation"
                      onClick={() => setTxtSuccess(null)}
                      className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded text-[#86EFAC] hover:bg-white/[0.06]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  }
                >
                  {txtSuccess}
                </StudioNotice>
              </div>
            )}

            <textarea
              id="raw-idea"
              data-testid="manual-raw-idea-input"
              rows={6}
              disabled={isBusy}
              value={form.raw_idea}
              onChange={(e) => {
                setTxtError(null);
                onUpdateField('raw_idea', e.target.value);
              }}
              placeholder="သင်ဖန်တီးလိုသော မြန်မာဝတ္ထုဇာတ်လမ်းအကျဉ်း၊ ဇာတ်ကောင်နှင့် ပဋိပက္ခကို ဤနေရာတွင် ရေးသားပါ..."
              className="w-full bg-transparent px-3.5 py-3 text-xs sm:text-sm text-[#F4F4F5] placeholder:text-[#71717A] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed leading-relaxed resize-y"
            />
          </div>
        </StudioFormField>

        {/* 3. Essential Supporting Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <StudioFormField
            htmlFor="story-title"
            label="Story Title"
            requirement="optional"
          >
            <StudioInput
              id="story-title"
              data-testid="manual-story-title-input"
              inputSize="sm"
              type="text"
              disabled={isBusy}
              value={form.title}
              onChange={(e) => onUpdateField('title', e.target.value)}
              placeholder="Optional story title"
            />
          </StudioFormField>

          <StudioFormField
            htmlFor="story-genre"
            label="Genre"
            requirement="optional"
          >
            <StudioInput
              id="story-genre"
              data-testid="manual-story-genre-input"
              inputSize="sm"
              type="text"
              disabled={isBusy}
              value={form.genre}
              onChange={(e) => onUpdateField('genre', e.target.value)}
              placeholder="e.g. Mystery Drama, Historical Thriller"
            />
          </StudioFormField>

          <StudioFormField
            htmlFor="story-setting"
            label="Setting & Era"
            requirement="optional"
          >
            <StudioInput
              id="story-setting"
              data-testid="manual-story-setting-input"
              inputSize="sm"
              type="text"
              disabled={isBusy}
              value={form.setting_and_era}
              onChange={(e) => onUpdateField('setting_and_era', e.target.value)}
              placeholder="e.g. 1998 Yangon, Monsoon Season"
            />
          </StudioFormField>

          <StudioFormField
            htmlFor="story-chapters"
            label="Chapter Count (2–12)"
            requirement="optional"
          >
            <StudioInput
              id="story-chapters"
              data-testid="manual-story-chapters-input"
              inputSize="sm"
              type="number"
              min={2}
              max={200}
              disabled={isBusy}
              value={form.target_chapters}
              onChange={(e) =>
                onUpdateField(
                  'target_chapters',
                  Math.max(2, Math.min(200, Number(e.target.value) || 3))
                )
              }
              className="tabular-nums"
            />
          </StudioFormField>

          <StudioFormField
            htmlFor="story-language"
            label="Output Language"
            requirement="optional"
            className="sm:col-span-2"
          >
            <StudioSelect
              id="story-language"
              data-testid="manual-story-language-select"
              selectSize="sm"
              disabled={isBusy}
              value={form.language || 'myanmar'}
              onChange={(e) =>
                onUpdateField('language', e.target.value as StoryInputForm['language'])
              }
            >
              <option value="myanmar">Myanmar (Burmese Primary)</option>
              <option value="myanmar_english">Myanmar + English Bilingual</option>
              <option value="english">English</option>
            </StudioSelect>
          </StudioFormField>
        </div>

        {/* 4. Additional Settings — Collapsible Inside Same Card (Collapsed by Default) */}
        <StudioCollapsible
          testId="manual-additional-settings"
          toggleTestId="manual-additional-settings-toggle"
          variant="well"
          open={additionalOpen}
          onOpenChange={setAdditionalOpen}
          icon={<Sliders className="w-4 h-4" strokeWidth={1.75} />}
          title="Additional Settings"
          summaryText={`Optional · 3 preference sections (${studioProgress.completedCount}/${studioProgress.totalSections} configured)`}
          bodyClassName="px-3.5 sm:px-4 pb-4 pt-3 border-t border-white/[0.06]"
        >
          <MyOwnStoryStudio
            storyInput={form}
            config={studioConfig}
            isBusy={isBusy}
            wizardMode
            defaultCollapsedAll
            embedded
            onChangeConfig={onChangeStudioConfigAndInput}
            onSaveDraft={onSaveDraft}
            onStartProduction={onStartProduction}
          />
        </StudioCollapsible>
      </StudioCard>
    </div>
  );
};
