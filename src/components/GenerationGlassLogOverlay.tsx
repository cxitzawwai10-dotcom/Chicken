import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Sparkles, XCircle } from 'lucide-react';
import type { StudioExecutionMode, StudioLogPageScope } from '../core/types';
import type { NovelProject } from '../core/types';
import {
  filterApiResultsByPageScope,
  filterStreamingResultsByPageScope,
} from '../core/processResultsFilter';
import {
  loadProductionLogsState,
  subscribeProductionResults,
} from '../core/productionResultsStore';
import { WorkflowLiveControlBar } from './WorkflowLiveControlBar';

export interface GenerationGlassLogOverlayProps {
  isOpen: boolean;
  pageScope: Extract<StudioLogPageScope, 'page_01' | 'page_1_5' | 'page_1_6'>;
  project?: NovelProject | null;
  mode?: StudioExecutionMode;
  onCancel?: () => void;
  onOpenApiManager?: () => void;
}

function getOverlayHeaderMeta(
  pageScope: GenerationGlassLogOverlayProps['pageScope']
): { title: string; subtitle: string } {
  if (pageScope === 'page_01') {
    return {
      title: 'Page 01 · AI စိတ်ကူးထုတ်လုပ်မှု',
      subtitle: 'API Process နှင့် Streaming ရလဒ်များကို တိုက်ရိုက်ကြည့်ရှုနေပါသည်',
    };
  }
  if (pageScope === 'page_1_5') {
    return {
      title: 'Page 1.5 · Outline ထုတ်လုပ်မှု',
      subtitle: 'Story Outline AI လုပ်ဆောင်ချက်နှင့် Streaming တိုးတက်မှု',
    };
  }
  return {
    title: 'Page 1.6 · Blueprint ထုတ်လုပ်မှု',
    subtitle: 'Full Story Blueprint AI လုပ်ဆောင်ချက်နှင့် Streaming တိုးတက်မှု',
  };
}

export const GenerationGlassLogOverlay: React.FC<GenerationGlassLogOverlayProps> = ({
  isOpen,
  pageScope,
  onCancel,
  onOpenApiManager,
}) => {
  const [logs, setLogs] = useState(() => loadProductionLogsState());

  useEffect(() => {
    setLogs(loadProductionLogsState());
    return subscribeProductionResults(() => setLogs(loadProductionLogsState()));
  }, []);

  const apiResults = useMemo(
    () => filterApiResultsByPageScope(logs.apiProcessResults, pageScope),
    [logs.apiProcessResults, pageScope]
  );
  const streamingResults = useMemo(
    () => filterStreamingResultsByPageScope(logs.streamingResults, pageScope),
    [logs.streamingResults, pageScope]
  );

  if (!isOpen) return null;

  const meta = getOverlayHeaderMeta(pageScope);
  const overlayNode = (
    <div
      data-testid="generation-glass-log-overlay"
      data-page-scope={pageScope}
      role="dialog"
      aria-modal="true"
      aria-label={meta.title}
      className="fixed inset-0 z-50 flex items-end justify-center px-3 pt-10 pb-16 sm:px-6 sm:pb-8 bg-[#120B08]/16 backdrop-blur-[2.5px]"
    >
      <div className="w-full max-w-2xl max-h-[78vh] overflow-y-auto studio-scroll-box space-y-2 p-1">
        <div className="rounded-xl bg-[#160F0B]/45 backdrop-blur-md border border-white/20 px-3.5 py-2 flex items-center justify-between gap-3 shadow-[0_14px_38px_rgba(0,0,0,0.38)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-[#C9A24D]/15 border border-[#C9A24D]/35 flex items-center justify-center shrink-0">
              <Loader2 className="w-3.5 h-3.5 text-[#ECCE82] animate-spin" strokeWidth={2} />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-[#ECCE82] shrink-0" />
                <p className="text-xs font-semibold text-[#F6F1E7] truncate">{meta.title}</p>
              </div>
              <p className="text-[11px] text-white/75 truncate">{meta.subtitle}</p>
            </div>
          </div>
          {onCancel && (
            <button
              type="button"
              data-testid="glass-overlay-cancel-btn"
              onClick={onCancel}
              className="min-h-[30px] px-2.5 py-1 rounded-lg bg-[#2B1517]/70 hover:bg-[#3D1D20]/85 border border-[#EF4444]/40 text-[11px] font-medium text-[#FCA5A5] inline-flex items-center gap-1 shrink-0 transition-colors"
            >
              <XCircle className="w-3.5 h-3.5 shrink-0" />
              <span>ရပ်တန့်မည်</span>
            </button>
          )}
        </div>

        <WorkflowLiveControlBar
          isBusy={true}
          onCancelActive={onCancel}
          onOpenApiManager={onOpenApiManager}
        />

        <section className="rounded-xl bg-[#160F0B]/55 border border-white/10 overflow-hidden">
          <div className="px-3 py-2 border-b border-white/10 text-xs font-semibold text-[#F6F1E7]">
            Live API & Streaming Results
          </div>
          {apiResults.length === 0 && streamingResults.length === 0 ? (
            <p className="px-3 py-4 text-[11px] text-white/65">
              No live AI results recorded for this page yet.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.07]">
              {apiResults.map((result) => (
                <div key={result.id} className="px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#F6F1E7] truncate">{result.operation}</span>
                    <span className="shrink-0 text-white/70">{result.status}</span>
                  </div>
                  <p className="text-[11px] text-white/65 break-words">{result.summary}</p>
                </div>
              ))}
              {streamingResults.map((result) => (
                <div key={result.id} className="px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#F6F1E7] truncate">{result.operation}</span>
                    <span className="shrink-0 text-white/70">{result.progressPercent}% · {result.status}</span>
                  </div>
                  {result.previewSnippet && (
                    <p className="text-[11px] text-white/65 break-words">{result.previewSnippet}</p>
                  )}
                  {result.errorMessage && (
                    <p className="text-[11px] text-[#FCA5A5] break-words">{result.errorMessage}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(overlayNode, document.body);
  }
  return overlayNode;
};
