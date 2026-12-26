import { V2BlueprintReadOnlyPanel, getV2BlueprintGate } from './V2BlueprintReadOnlyPanel';
import type { StoryBlueprintRecord, V2PipelineRecord } from '../../core/types';
import type { ProcessCheckpointRecord } from '../../core/storage/StorageRepository';
import { StudioButton, StudioCard, StudioStatusBadge } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';

export interface V2EntryPageProps {
  storyBlueprint: StoryBlueprintRecord | null | undefined;
  onNavigate: (section: 'story_blueprint') => void;
  onStart: () => void;
  onCancel: () => void;
  isRunning: boolean;
  runStatus: 'idle' | 'running' | 'completed' | 'cancelled' | 'failed';
  error: string | null;
  keyRotations: NonNullable<V2PipelineRecord['keyRotations']>;
  callBudget: V2PipelineRecord['callBudget'] | null;
  latestCheckpoint: ProcessCheckpointRecord | null;
}

export function V2EntryPage({ storyBlueprint, onNavigate, onStart, onCancel, isRunning, runStatus, error, keyRotations, callBudget, latestCheckpoint }: V2EntryPageProps) {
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
            disabled={!isVerified || isRunning}
            onClick={onStart}
            className="w-full min-w-0 break-words min-h-[44px] sm:w-auto"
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
        {isRunning && <StudioButton type="button" variant="outline" size="lg" onClick={onCancel} className="w-full min-h-[44px] sm:w-auto">Cancel V2 S1-S5</StudioButton>}
        <p id="v2-start-status" role="status" className="break-words text-xs leading-relaxed" style={{ color: STUDIO_PALETTE.textMuted }}>
          {isVerified
            ? 'Verified approved canon ရှိပြီး V2 S1–S5 ကို စတင်နိုင်သည်။'
            : 'Verified approved canon မရှိသေးသဖြင့် V2 S1–S5 ကို စတင်ခွင့်ပိတ်ထားသည်။'}
        </p>
        {runStatus !== 'idle' && <p className="break-words text-xs" style={{ color: STUDIO_PALETTE.textSecondary }}>Run status: {runStatus}</p>}
        {error && <p role="alert" className="break-words text-sm" style={{ color: STUDIO_PALETTE.textSecondary }}>{error}</p>}
        <section className="min-w-0 space-y-2" aria-label="V2 run telemetry">
          <h3 className="text-xs font-semibold" style={{ color: STUDIO_PALETTE.textPrimary }}>API call budget</h3>
          <p className="break-words text-xs" data-testid="v2-call-budget" style={{ color: STUDIO_PALETTE.textSecondary }}>{callBudget ? `${callBudget.used}/${callBudget.limit} used · ${callBudget.remaining} remaining` : 'No persisted run budget yet.'}</p>
          {keyRotations.length > 0 && <ul className="min-w-0 space-y-1 text-xs" aria-label="Key rotations">{keyRotations.map((rotation, index) => {
            const safeLabel = (value: string) => /^Key \d+$/.test(value) ? value : 'Key slot';
            return <li key={`${rotation.timestamp}-${index}`} className="break-words">{safeLabel(rotation.fromLabel)} → {safeLabel(rotation.toLabel)} · {rotation.reason}</li>;
          })}</ul>}
          {latestCheckpoint && <p className="break-words text-xs" style={{ color: STUDIO_PALETTE.textMuted }}>Latest checkpoint: Stage {latestCheckpoint.checkpoint.current_stage_number} · {latestCheckpoint.checkpoint.current_task}</p>}
        </section>
      </StudioCard>
    </div>
  );
}
