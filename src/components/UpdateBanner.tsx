import React from 'react';
import { CheckCircle2, Download, RefreshCw, X } from 'lucide-react';
import type { AppUpdaterCheckResult } from '../core/updater/AppUpdaterPlugin';

interface UpdateBannerProps {
  update: AppUpdaterCheckResult;
  progress: number | null;
  error: string | null;
  isDownloading: boolean;
  isReadyToInstall: boolean;
  isInstalling: boolean;
  onDownload: () => void;
  onCancel: () => void;
  onInstall: () => void;
  onLater: () => void;
}

export function UpdateBanner({
  update, progress, error, isDownloading, isReadyToInstall, isInstalling,
  onDownload, onCancel, onInstall, onLater,
}: UpdateBannerProps) {
  return (
    <section role="status" aria-live="polite" data-testid="app-update-banner"
      className="rounded-xl border border-emerald-400/30 bg-[#102019]/95 px-4 py-3 text-sm text-emerald-50 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">Update အသစ် ရှိပါသည်</p>
          <p className="mt-1 text-xs text-emerald-100/70">
            {update.currentVersionName} → {update.latestVersionName} · Build #{update.latestBuildRun}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {isReadyToInstall ? (
            <button type="button" onClick={onInstall} disabled={isInstalling}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#07130D] disabled:opacity-60">
              <CheckCircle2 className="h-4 w-4" /> Install Now
            </button>
          ) : isDownloading ? (
            <button type="button" onClick={onCancel}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-300/30 px-3 py-2 text-xs font-semibold text-rose-100">
              <X className="h-4 w-4" /> Cancel
            </button>
          ) : (
            <button type="button" onClick={onDownload}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-emerald-400 px-3 py-2 text-xs font-semibold text-[#07130D]">
              <Download className="h-4 w-4" /> Download
            </button>
          )}
          <button type="button" onClick={onLater} aria-label="Later" title="Later"
            className="inline-flex min-h-10 items-center gap-1 rounded-lg px-2 text-xs text-emerald-100/70 hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /> Later</button>
        </div>
      </div>
      {(isDownloading || isInstalling) && (
        <div className="mt-3 space-y-1">
          <div className="h-1.5 overflow-hidden rounded-full bg-black/30">
            <div className="h-full rounded-full bg-emerald-300 transition-all" style={{ width: `${progress ?? 0}%` }} />
          </div>
          <p className="text-right text-[11px] text-emerald-100/70">
            {isInstalling ? 'Install စတင်နေသည်…' : progress === null ? 'Downloading…' : `Downloading ${progress}%`}
          </p>
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-xs text-rose-300">{error}</p>}
    </section>
  );
}
