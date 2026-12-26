import type { StoryBlueprintRecord } from '../../core/types';
import { validateBlueprintPointerIntegrity, resolveApprovedBlueprintVersion } from '../../core/blueprintHash';
import type { BlueprintVersionRecord } from '../../core/types';

export type V2BlueprintGateStatus =
  | 'missing'
  | 'not_approved'
  | 'review_required'
  | 'verified';

export interface V2BlueprintGate {
  status: V2BlueprintGateStatus;
  approvedCanon: BlueprintVersionRecord | null;
  reason: string;
}

export function getV2BlueprintGate(
  storyBlueprint: StoryBlueprintRecord | null | undefined
): V2BlueprintGate {
  if (!storyBlueprint) {
    return {
      status: 'missing',
      approvedCanon: null,
      reason: 'Story Blueprint မရှိသေးပါ။',
    };
  }

  const pointerIntegrity = validateBlueprintPointerIntegrity(storyBlueprint);
  const resolvedCanon = resolveApprovedBlueprintVersion(storyBlueprint);
  const schemaVersion = storyBlueprint.blueprint_schema_version ?? 0;

  if (
    pointerIntegrity.corrupted ||
    (storyBlueprint.migration_review_required === true) ||
    schemaVersion !== 1
  ) {
    return {
      status: 'review_required',
      approvedCanon: null,
      reason:
        storyBlueprint.migration_review_required === true
          ? 'Blueprint migration review လိုအပ်နေသည်။'
          : schemaVersion === 0
            ? 'Legacy schema v0 ဖြစ်သောကြောင့် approved canon အဖြစ် မသတ်မှတ်နိုင်ပါ။'
            : pointerIntegrity.reason ?? 'Blueprint canon integrity စစ်ဆေးမှု မအောင်မြင်ပါ။',
    };
  }

  if (!pointerIntegrity.ok || !resolvedCanon) {
    return {
      status: 'not_approved',
      approvedCanon: null,
      reason: pointerIntegrity.reason ?? 'အတည်ပြုထားသော Blueprint version မရှိသေးပါ။',
    };
  }

  return {
    status: 'verified',
    approvedCanon: resolvedCanon,
    reason: 'Approved canon pointer နှင့် content hash ကို အတည်ပြုပြီးဖြစ်သည်။',
  };
}

export interface V2BlueprintReadOnlyPanelProps {
  storyBlueprint: StoryBlueprintRecord | null | undefined;
}

export function V2BlueprintReadOnlyPanel({
  storyBlueprint,
}: V2BlueprintReadOnlyPanelProps) {
  const gate = getV2BlueprintGate(storyBlueprint);
  const canon = gate.approvedCanon;
  const statusTone =
    gate.status === 'verified'
      ? 'success'
      : gate.status === 'review_required'
        ? 'error'
        : 'warning';
  const statusLabel =
    gate.status === 'verified'
      ? 'VERIFIED APPROVED CANON'
      : gate.status === 'review_required'
        ? 'REVIEW REQUIRED'
        : gate.status === 'missing'
          ? 'BLUEPRINT MISSING'
          : 'NOT APPROVED';

  return (
    <section className="w-full min-w-0 space-y-3 font-sans" aria-labelledby="v2-canon-heading">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 id="v2-canon-heading" className="break-words text-base font-semibold" style={{ color: STUDIO_PALETTE.textPrimary }}>
            Approved Story Canon
          </h2>
          <p className="break-words text-xs" style={{ color: STUDIO_PALETTE.textMuted }}>
            V2 သည် အတည်ပြုပြီးသော immutable Blueprint version ကိုသာ အသုံးပြုမည်။
          </p>
        </div>
        <StudioStatusBadge tone={statusTone} label={statusLabel} />
      </div>

      <StudioCard variant="well" className="w-full min-w-0 space-y-3">
        <p role="status" className="break-words text-sm leading-relaxed" style={{ color: STUDIO_PALETTE.textSecondary }}>
          {gate.reason}
        </p>

        {storyBlueprint && (
          <dl className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>Blueprint ID</dt>
              <dd className="break-all font-mono text-xs" style={{ color: STUDIO_PALETTE.textPrimary }}>{storyBlueprint.blueprint_id}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>Schema version</dt>
              <dd className="break-words text-xs" style={{ color: STUDIO_PALETTE.textPrimary }}>
                {storyBlueprint.blueprint_schema_version ?? 0}
                {storyBlueprint.blueprint_schema_version === undefined ? ' (legacy v0)' : ''}
              </dd>
            </div>
          </dl>
        )}

        {canon && (
          <>
            <dl className="grid min-w-0 grid-cols-1 gap-2 border-t pt-3 sm:grid-cols-2" style={{ borderColor: STUDIO_PALETTE.borderSubtle }}>
              <div className="min-w-0">
                <dt className="text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>Approved version ID</dt>
                <dd className="break-all font-mono text-xs" style={{ color: STUDIO_PALETTE.textPrimary }}>{canon.version_id}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>Version number</dt>
                <dd className="break-words text-xs" style={{ color: STUDIO_PALETTE.textPrimary }}>{canon.version_number}</dd>
              </div>
              <div className="min-w-0 sm:col-span-2">
                <dt className="text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>Verified content hash</dt>
                <dd className="break-all font-mono text-[11px]" style={{ color: STUDIO_PALETTE.textPrimary }}>{canon.content_hash}</dd>
              </div>
            </dl>

            <div className="min-w-0 space-y-2 border-t pt-3" style={{ borderColor: STUDIO_PALETTE.borderSubtle }}>
              <h3 className="break-words text-sm font-semibold" style={{ color: STUDIO_PALETTE.accentGoldText }}>
                {canon.main_story_info.title}
              </h3>
              <p className="break-words text-xs leading-relaxed" style={{ color: STUDIO_PALETTE.textSecondary }}>
                {canon.main_story_info.premise}
              </p>
              <div className="flex min-w-0 flex-wrap gap-2 text-[11px]" style={{ color: STUDIO_PALETTE.textMuted }}>
                <span className="break-words">Genre: {canon.main_story_info.genre.join(' · ')}</span>
                <span className="break-words">Theme: {canon.main_story_info.theme.join(' · ')}</span>
                <span className="break-words">Setting: {canon.main_story_info.story_setting || 'မသတ်မှတ်ထားပါ'}</span>
                <span className="break-words">Tone: {canon.main_story_info.tone}</span>
              </div>
            </div>
          </>
        )}
      </StudioCard>
    </section>
  );
}

import { StudioCard, StudioStatusBadge } from '../../components/ui/StudioPrimitives';
import { STUDIO_PALETTE } from '../../core/uiTokens';
