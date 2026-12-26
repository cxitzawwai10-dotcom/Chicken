import { V2BlueprintReadOnlyPanel, getV2BlueprintGate } from './V2BlueprintReadOnlyPanel';
import type { StoryBlueprintRecord } from '../../core/types';
import { StudioButton, StudioCard, StudioStatusBadge } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';

export interface V2EntryPageProps {
  storyBlueprint: StoryBlueprintRecord | null | undefined;
  onNavigate: (section: 'story_blueprint') => void;
}

export function V2EntryPage({ storyBlueprint, onNavigate }: V2EntryPageProps) {
  const gate = getV2BlueprintGate(storyBlueprint);
  const isVerified = gate.status === 'verified';

  return (
    <div className="w-full min-w-0 space-y-4 break-words font-sans">
      <header className="min-w-0 space-y-2">
        <p className="text-[11px] font-semibold tracking-[0.18em]" style={{ color: STUDIO_PALETTE.accentGold }}>
          STORY PIPELINE · VERSION 2
        </p>
        <h1 className="break-words text-xl font-semibold sm:text-2xl" style={{ color: STUDIO_PALETTE.textPrimary }}>
          V2 Studio
        </h1>
        <p className="max-w-3xl break-words text-sm leading-relaxed" style={{ color: STUDIO_PALETTE.textSecondary }}>
          Approved Story Blueprint ကို အရင်းအမြစ်အဖြစ် အသုံးပြုမည့် သီးခြား S1–S5 workspace ဖြစ်သည်။
          V1 workflow နှင့် V2 Preview ကို မပြောင်းလဲဘဲ ထားရှိထားသည်။
        </p>
      </header>

      <StudioCard variant="surface" className="w-full min-w-0 space-y-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 className="break-words text-sm font-semibold" style={{ color: STUDIO_PALETTE.textPrimary }}>
            Canon readiness
          </h2>
          <StudioStatusBadge
            tone={isVerified ? 'success' : gate.status === 'review_required' ? 'error' : 'warning'}
            label={isVerified ? 'READY · VERIFIED' : 'BLOCKED'}
          />
        </div>
        <V2BlueprintReadOnlyPanel storyBlueprint={storyBlueprint} />

        <div className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:flex-wrap">
          <StudioButton
            type="button"
            variant="primary"
            size="lg"
            disabled
            className="w-full min-w-0 break-words sm:w-auto"
            aria-describedby="v2-start-status"
          >
            Start V2 S1-S5
          </StudioButton>
          {!isVerified && (
            <StudioButton
              type="button"
              variant="outline"
              size="lg"
              className="w-full min-w-0 break-words sm:w-auto"
              onClick={() => onNavigate('story_blueprint')}
            >
              Story Blueprint သို့ သွားရန်
            </StudioButton>
          )}
        </div>
        <p id="v2-start-status" className="break-words text-xs leading-relaxed" style={{ color: STUDIO_PALETTE.textMuted }}>
          {isVerified
            ? 'Execution connects in next step. ယခုအဆင့်တွင် V2 orchestration ကို မစတင်ပါ။'
            : 'Verified approved canon မရှိသေးသဖြင့် V2 S1–S5 ကို စတင်ခွင့်ပိတ်ထားသည်။'}
        </p>
      </StudioCard>
    </div>
  );
}
