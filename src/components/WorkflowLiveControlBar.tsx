import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Clock,
  KeyRound,
  PauseCircle,
  RefreshCw,
  SkipForward,
  X,
  XCircle,
} from 'lucide-react';
import {
  clearWorkflowHttp400Error,
  getWorkflowLiveSnapshot,
  passActiveWorkflowAttempt,
  subscribeWorkflowLiveState,
  triggerWorkflowRetryAfterFix,
  type WorkflowLiveSnapshot,
} from '../core/ai/apiKeyPoolManager';
import { StudioButton } from './ui/StudioPrimitives';

interface WorkflowLiveControlBarProps {
  isBusy?: boolean;
  onCancelActive?: () => void;
  onOpenApiManager?: () => void;
  onAfterRetryOrDismiss?: () => void;
}

function formatSecondsRemaining(targetMs: number | null, nowMs: number): string | null {
  if (typeof targetMs !== 'number' || !Number.isFinite(targetMs)) return null;
  const diffSec = Math.max(0, Math.ceil((targetMs - nowMs) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

export const WorkflowLiveControlBar: React.FC<WorkflowLiveControlBarProps> = ({
  isBusy = false,
  onCancelActive,
  onOpenApiManager,
  onAfterRetryOrDismiss,
}) => {
  const [snapshot, setSnapshot] = useState<WorkflowLiveSnapshot>(() => getWorkflowLiveSnapshot());
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [isRetrying, setIsRetrying] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    return subscribeWorkflowLiveState((next) => {
      setSnapshot(next);
    });
  }, []);

  useEffect(() => {
    if (!snapshot.http400Error) {
      setDetailsExpanded(false);
    }
  }, [snapshot.http400Error]);

  useEffect(() => {
    if (!snapshot.autoPausedRateLimit && snapshot.coolingDownKeys.length === 0) {
      return;
    }
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, [snapshot.autoPausedRateLimit, snapshot.coolingDownKeys.length]);

  const showLiveBar = snapshot.isRunning || snapshot.autoPausedRateLimit;
  const http400 = snapshot.http400Error;

  if (!showLiveBar && !http400) {
    return null;
  }

  const nextCheckLabel = formatSecondsRemaining(snapshot.nextRecoveryCheckAtMs, nowMs);
  const earliestResetLabel = formatSecondsRemaining(snapshot.earliestCooldownResetAtMs, nowMs);

  const handleRetryAfterFix = async () => {
    if (isRetrying || isBusy) return;
    setIsRetrying(true);
    try {
      clearWorkflowHttp400Error();
      onAfterRetryOrDismiss?.();
      await triggerWorkflowRetryAfterFix();
    } finally {
      setIsRetrying(false);
    }
  };

  return (
    <div className="space-y-2.5" data-testid="workflow-live-controls-container">
      {showLiveBar && (
        <div
          data-testid="workflow-live-control-bar"
          className={`rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
            snapshot.autoPausedRateLimit
              ? 'bg-[#17130A] border-[#F59E0B]/45 text-[#FDE68A]'
              : 'bg-[#1B110C] border-[#C9A24D]/35 text-[#EDE8DF]'
          }`}
        >
          <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
            {snapshot.autoPausedRateLimit ? (
              <PauseCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
            ) : (
              <span
                className="w-2.5 h-2.5 rounded-full bg-[#4ADE80] animate-pulse shrink-0 mt-1 sm:mt-0"
                aria-hidden="true"
              />
            )}

            <div className="min-w-0 space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                {snapshot.provider && (
                  <span className="font-mono font-semibold text-[#ECCE82]">
                    {snapshot.provider}
                  </span>
                )}
                {snapshot.modelId && (
                  <span className="font-mono text-[#A4A1AA] truncate max-w-[220px]">
                    {snapshot.modelId}
                  </span>
                )}
                {snapshot.activeKeyName && (
                  <span
                    data-testid="workflow-active-key-label"
                    className="inline-flex items-center gap-1 font-mono font-medium text-[#F6F1E7] bg-white/[0.06] border border-white/[0.09] rounded-md px-2 py-0.5"
                  >
                    <KeyRound className="w-3 h-3 text-[#DFC070]" />
                    <span>{snapshot.activeKeyName}</span>
                    {snapshot.poolSize > 1 && (
                      <span className="text-[#9CA3AF]">/{snapshot.poolSize}</span>
                    )}
                  </span>
                )}
                {snapshot.skippedKeyNames.length > 0 && (
                  <span
                    data-testid="workflow-skipped-keys-label"
                    className="text-[11px] text-[#FCA5A5] font-mono"
                  >
                    Skipped: {snapshot.skippedKeyNames.join(', ')}
                  </span>
                )}
                {snapshot.coolingDownKeys.length > 0 && (
                  <span
                    data-testid="workflow-cooling-keys-label"
                    className="inline-flex items-center gap-1 text-[11px] text-[#FCD34D] font-mono"
                  >
                    <Clock className="w-3 h-3" />
                    <span>
                      Cooldown:{' '}
                      {snapshot.coolingDownKeys
                        .map((k) => {
                          const rem = formatSecondsRemaining(k.resetAtMs, nowMs);
                          return rem ? `${k.keyName} (${rem})` : k.keyName;
                        })
                        .join(', ')}
                    </span>
                  </span>
                )}
              </div>

              {(snapshot.statusMessage || snapshot.autoPausedRateLimit) && (
                <p
                  data-testid="workflow-live-status-message"
                  className="text-[11.5px] leading-relaxed text-[#D4D0C8]"
                >
                  {snapshot.statusMessage ||
                    'All provider keys are temporarily paused due to rate limits. Completed results are preserved.'}
                  {snapshot.autoPausedRateLimit && nextCheckLabel && (
                    <span className="ml-1.5 font-mono text-[#FBBF24]">
                      · Next check in {nextCheckLabel}
                    </span>
                  )}
                  {snapshot.autoPausedRateLimit && earliestResetLabel && (
                    <span className="ml-1.5 font-mono text-[#FDE68A]">
                      · Earliest reset in {earliestResetLabel}
                    </span>
                  )}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <StudioButton
              variant="secondary"
              size="sm"
              data-testid="workflow-pass-btn"
              disabled={!snapshot.canPass}
              onClick={() => {
                passActiveWorkflowAttempt();
              }}
              leftIcon={<SkipForward className="w-3.5 h-3.5 text-[#ECCE82]" />}
              title="Abort this attempt, skip the active key for this session, and switch to the next eligible key"
            >
              Pass Key
            </StudioButton>

            {onCancelActive && (
              <StudioButton
                variant="danger"
                size="sm"
                data-testid="workflow-cancel-btn"
                onClick={onCancelActive}
                leftIcon={<XCircle className="w-3.5 h-3.5" />}
              >
                Cancel
              </StudioButton>
            )}
          </div>
        </div>
      )}

      {http400 && (
        <div
          role="alert"
          data-testid="workflow-http400-panel"
          className="rounded-xl border border-[#EF4444]/45 bg-[#190F13] px-4 py-3.5 space-y-2.5 text-xs text-[#FECACA]"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex w-full min-w-0 items-start gap-2.5 sm:flex-1">
              <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" strokeWidth={1.75} />
              <div className="space-y-1 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-semibold px-2 py-0.5 rounded bg-[#EF4444]/20 text-[#FCA5A5] border border-[#EF4444]/35">
                    {http400.httpStatus ? `HTTP ${http400.httpStatus}` : http400.code || 'HTTP 400'}
                  </span>
                  {http400.provider && (
                    <span className="font-mono text-[11px] text-[#ECCE82]">
                      {http400.provider}
                    </span>
                  )}
                  <span className="text-[11px] text-[#E4A8A8]">
                    Request stopped without key rotation · Completed progress preserved
                  </span>
                </div>
                <p className="text-sm font-medium text-[#FEE2E2]" data-testid="workflow-400-summary">
                  {http400.summary}
                </p>
                <p className="text-[12px] text-[#F5C6C6]" data-testid="workflow-400-cause">
                  <strong className="text-[#FEE2E2]">Possible cause:</strong> {http400.possibleCause}
                </p>
                <p className="text-[12px] text-[#FDE68A]" data-testid="workflow-400-fix">
                  <strong className="text-[#FEF3C7]">Suggested fix:</strong> {http400.suggestedFix}
                </p>
              </div>
            </div>

            <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:shrink-0">
              {snapshot.canRetryAfterFix && (
                <StudioButton
                  variant="primary"
                  size="sm"
                  data-testid="workflow-retry-after-fix-btn"
                  loading={isRetrying}
                  disabled={isBusy || isRetrying}
                  onClick={() => void handleRetryAfterFix()}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  Retry After Fix
                </StudioButton>
              )}

              {onOpenApiManager && (
                <StudioButton
                  variant="secondary"
                  size="sm"
                  data-testid="workflow-400-api-manager-btn"
                  onClick={() => {
                    onOpenApiManager();
                  }}
                  leftIcon={<KeyRound className="w-3.5 h-3.5 text-[#DFC070]" />}
                >
                  API Manager
                </StudioButton>
              )}

              <StudioButton
                variant="ghost"
                size="sm"
                data-testid="workflow-view-error-details-btn"
                aria-expanded={detailsExpanded}
                onClick={() => setDetailsExpanded((v) => !v)}
                rightIcon={
                  detailsExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )
                }
              >
                View Error Details
              </StudioButton>

              <button
                type="button"
                aria-label="Dismiss error panel"
                data-testid="workflow-dismiss-400-btn"
                onClick={() => {
                  clearWorkflowHttp400Error();
                  onAfterRetryOrDismiss?.();
                }}
                className="min-h-[30px] min-w-[30px] rounded-lg inline-flex items-center justify-center text-[#FCA5A5] hover:text-white hover:bg-white/[0.08] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {detailsExpanded && (
            <pre
              data-testid="workflow-error-raw-details"
              className="mt-2 max-h-48 overflow-auto rounded-lg bg-[#130C08] border border-[#EF4444]/25 p-3 font-mono text-[11px] leading-relaxed text-[#E4DFD4] whitespace-pre-wrap break-words"
            >
              {http400.rawDetails || http400.summary}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
