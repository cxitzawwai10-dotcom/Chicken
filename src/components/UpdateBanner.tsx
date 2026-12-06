import React from 'react';
import { Download, X } from 'lucide-react';
import type { AppUpdaterCheckResult } from '../core/updater/AppUpdaterPlugin';

interface UpdateBannerProps {
  update: AppUpdaterCheckResult;
  progress: number | null;
  error: string | null;
  isInstalling: boolean;
  onInstall: () => void;
  onLater: () => void;
}

export function UpdateBanner({
  update,
  progress,
  error,
  isInstalling,
  onInstall,
  onLater,
}: UpdateBannerProps) {
  return (
    <section
      role="status"
      aria-live="polite"
      data-testid="app-update-banner"
      className="rounded-xl border border-emerald-400/30 bg-[#102019]/95 px-4 py-3 text-sm text-emerald-50 shadow-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">🆕 Update အသစ် ရှိပါသည် — တစ်ချက်နှိပ် သွင်းမည်</p>
          <p className="mt-1 text-xs text-emerald-100/70">
            Build #{update.latestBuildRun} · {update.latestCommitSha.slice(0, 7)}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={onInstall}
            disabled={isInstalling}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#07130D] transition hover:bg-emerald-300 disabled:cursor-wait disabled:opacity-60"
          >
            <Download className="h-4 w-4" />
            {isInstalling ? 'ဒေါင်းလုဒ်လုပ်နေသည်…' : 'Update သွင်းမည်'}
          </button>
          <button
            type="button"
            onClick={onLater}
            aria-label="နောက်မှ Update လုပ်ရန်" title="Later"
            className="rounded-lg p-2 text-emerald-100/70 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      {isInstalling && (
        <div className="mt-3 space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-black/30">
            <div
              className="h-full rounded-full bg-emerald-300 transition-all"
              style={{ width: `${progress ?? 0}%` }}
            />
          </div>
          <p className="text-right text-[11px] text-emerald-100/70">
            {progress === null ? 'ဒေါင်းလုဒ်လုပ်နေသည်…' : `${progress}%`}
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    </section>
  );
}
