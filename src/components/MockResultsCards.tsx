import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Download,
  Loader2,
  Maximize2,
  Minimize2,
  Radio,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  buildMockResultsExportPayload,
  clearMockApiProcessResults,
  getStudioExecutionMode,
  loadMockLogsState,
  subscribeMockStore,
  type ApiProcessResultRecord,
  type StreamingResultRecord,
  type StudioExecutionMode,
  type StudioLogPageScope,
} from '../core/mockModeStore';
import {
  buildProductionResultsExportPayload,
  clearProductionApiProcessResults,
  loadProductionLogsState,
  subscribeProductionResults,
} from '../core/productionResultsStore';
import {
  buildProcess02ResultsExportPayload,
  filterApiResultsByPageScope,
  filterProcess02ApiResults,
  filterProcess02StreamingResults,
  filterStreamingResultsByPageScope,
} from '../core/processResultsFilter';
import { resolveLoggedKeyName } from '../core/apiKeyNaming';
import type { NovelProject } from '../core/types';

interface MockResultsCardsProps {
  project?: NovelProject | null;
  mode?: StudioExecutionMode;
  processFilter?: 'all' | 'process_02';
  pageScope?: StudioLogPageScope;
  appearance?: 'default' | 'glass';
  showStreamingCard?: boolean;
  className?: string;
}

function getApiStatusTone(status: ApiProcessResultRecord['status']) {
  if (status === 'PASS') return 'studio-neon-log-status-pass';
  if (status === 'BLOCKED') return 'studio-neon-log-status-warn';
  if (status === 'FAIL' || status === 'CANCELLED') return 'studio-neon-log-status-fail';
  return 'studio-neon-log-status-info';
}

function getStreamStatusTone(status: StreamingResultRecord['status']) {
  if (status === 'COMPLETED') return 'studio-neon-log-status-pass';
  if (status === 'FAILED' || status === 'CANCELLED') return 'studio-neon-log-status-fail';
  return 'studio-neon-log-status-info';
}

function triggerJsonDownload(payload: unknown, filenamePrefix: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function formatApiDurationAndTokens(durationMs: number, tokens?: number | null): string {
  const safeMs = Math.max(0, Math.round(durationMs));
  const timeLabel = safeMs >= 1000 ? `${(safeMs / 1000).toFixed(1)}s` : `${safeMs}ms`;
  if (typeof tokens === 'number' && tokens > 0) {
    return `${timeLabel} · ${tokens.toLocaleString()} tok`;
  }
  return timeLabel;
}

function formatCompactOperationLabel(operation: string): string {
  return operation.replace(/\s*\(Streamed\)\s*$/i, '').trim() || operation;
}

function isApiIssueOrRotationRecord(rec: ApiProcessResultRecord): boolean {
  if (rec.status === 'FAIL' || rec.status === 'BLOCKED' || rec.status === 'CANCELLED') {
    return true;
  }
  return Array.isArray(rec.keyTrail) && rec.keyTrail.length > 1;
}

function getPageScopeBadgeLabel(pageScope?: StudioLogPageScope): string | null {
  if (!pageScope) return null;
  if (pageScope === 'page_01') return 'Page 01';
  if (pageScope === 'page_1_5') return 'Page 1.5';
  if (pageScope === 'page_1_6') return 'Page 1.6';
  if (pageScope === 'page_02') return 'Page 02';
  if (pageScope === 'page_05') return 'Page 05';
  return pageScope.toUpperCase();
}

export const MockResultsCards: React.FC<MockResultsCardsProps> = ({
  project,
  mode,
  processFilter = 'all',
  pageScope,
  appearance = 'default',
  showStreamingCard = true,
  className = '',
}) => {
  const activeMode: StudioExecutionMode = mode ?? getStudioExecutionMode();
  const isMock = activeMode === 'mock';
  const isProcess02Only = processFilter === 'process_02';
  const isGlass = appearance === 'glass';
  const pageScopeBadge = getPageScopeBadgeLabel(pageScope);

  const [mockLogs, setMockLogs] = useState(() => loadMockLogsState());
  const [prodLogs, setProdLogs] = useState(() => loadProductionLogsState());
  const [exportedHint, setExportedHint] = useState(false);
  const [apiFilterMode, setApiFilterMode] = useState<'all' | 'issues'>('all');
  const [isApiExpanded, setIsApiExpanded] = useState(false);

  const apiScrollRef = useRef<HTMLDivElement | null>(null);
  const streamScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMockLogs(loadMockLogsState());
    return subscribeMockStore(() => {
      setMockLogs(loadMockLogsState());
    });
  }, []);

  useEffect(() => {
    setProdLogs(loadProductionLogsState());
    return subscribeProductionResults(() => {
      setProdLogs(loadProductionLogsState());
    });
  }, []);

  const unfilteredApiProcessResults = isMock
    ? mockLogs.apiProcessResults
    : prodLogs.apiProcessResults;
  const unfilteredStreamingResults = isMock
    ? mockLogs.streamingResults
    : prodLogs.streamingResults;
  const unfilteredTestingResults = isMock
    ? mockLogs.testingResults
    : prodLogs.testingResults;

  const rawApiProcessResults = useMemo(() => {
    let scoped = isProcess02Only
      ? filterProcess02ApiResults(unfilteredApiProcessResults)
      : unfilteredApiProcessResults;
    if (pageScope) {
      scoped = filterApiResultsByPageScope(scoped, pageScope);
    }
    return scoped;
  }, [isProcess02Only, pageScope, unfilteredApiProcessResults]);

  const rawStreamingResults = useMemo(() => {
    let scoped = isProcess02Only
      ? filterProcess02StreamingResults(unfilteredStreamingResults)
      : unfilteredStreamingResults;
    if (pageScope) {
      scoped = filterStreamingResultsByPageScope(scoped, pageScope);
    }
    return scoped;
  }, [isProcess02Only, pageScope, unfilteredStreamingResults]);

  // Render API Process Results newest-first so active & latest entries are visible immediately at top
  const apiProcessResults = useMemo(() => {
    if (apiFilterMode === 'issues') {
      return rawApiProcessResults.filter(isApiIssueOrRotationRecord);
    }
    return rawApiProcessResults;
  }, [apiFilterMode, rawApiProcessResults]);

  const streamingResults = rawStreamingResults;

  const latestApiMarker = rawApiProcessResults[0]
    ? `${rawApiProcessResults.length}:${rawApiProcessResults[0].id}:${rawApiProcessResults[0].status}`
    : '0';
  const latestStreamMarker = rawStreamingResults[0]
    ? `${rawStreamingResults.length}:${rawStreamingResults[0].id}:${rawStreamingResults[0].chunksReceived}:${rawStreamingResults[0].progressPercent}:${rawStreamingResults[0].status}`
    : '0';

  useEffect(() => {
    if (apiScrollRef.current) {
      apiScrollRef.current.scrollTop = 0;
    }
  }, [latestApiMarker]);

  useEffect(() => {
    if (streamScrollRef.current) {
      streamScrollRef.current.scrollTop = 0;
    }
  }, [latestStreamMarker]);

  const handleClearApiResults = () => {
    if (isMock) {
      clearMockApiProcessResults();
    } else {
      clearProductionApiProcessResults();
    }
  };

  const handleExportResults = () => {
    const payload = isProcess02Only
      ? buildProcess02ResultsExportPayload(
          activeMode,
          unfilteredApiProcessResults,
          unfilteredTestingResults,
          project
        )
      : isMock
      ? buildMockResultsExportPayload(project)
      : buildProductionResultsExportPayload(project);
    const prefix = isProcess02Only
      ? isMock
        ? 'mock_process02_results'
        : 'process02_results'
      : isMock
      ? 'mock_studio_results'
      : 'production_studio_results';
    triggerJsonDownload(payload, prefix);
    setExportedHint(true);
    setTimeout(() => setExportedHint(false), 2000);
  };

  return (
    <div
      data-testid="mock-results-stacked-cards"
      data-results-mode={activeMode}
      data-process-filter={processFilter}
      data-page-scope={pageScope ?? 'all'}
      data-appearance={appearance}
      className={`space-y-3 ${className}`}
    >
      {/* Top Card: API Process Results */}
      <section
        aria-label="API Process Results"
        data-testid="api-process-results-card"
        className={
          isGlass
            ? 'rounded-xl bg-[#160F0B]/45 backdrop-blur-md border border-white/20 shadow-[0_14px_38px_rgba(0,0,0,0.38)] overflow-hidden'
            : 'rounded-xl bg-[#19100B] border border-white/[0.08] overflow-hidden'
        }
      >
        <div
          className={`px-3.5 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${
            isGlass
              ? 'border-white/15 bg-[#22160F]/45'
              : 'border-white/[0.07] bg-[#20150E]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" strokeWidth={1.75} />
            <h3 className="text-xs font-semibold studio-neon-log-heading tracking-tight truncate">
              API Process Results
            </h3>
            {isProcess02Only && (
              <span className="text-[10px] font-mono studio-neon-log-text uppercase tracking-wide shrink-0">
                Process 2
              </span>
            )}
            {!isProcess02Only && pageScopeBadge && (
              <span
                data-testid="api-results-page-scope-badge"
                className="text-[10px] font-mono text-[#ECCE82] uppercase tracking-wide shrink-0"
              >
                {pageScopeBadge}
              </span>
            )}
            <span
              data-testid="api-process-results-count"
              className="text-[10.5px] font-mono text-white/80 tabular-nums"
            >
              ({apiProcessResults.length})
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <div
              role="group"
              aria-label="Filter API results"
              className="inline-flex items-center rounded-lg bg-[#140D09] border border-white/[0.08] p-0.5"
            >
              <button
                type="button"
                data-testid="api-results-filter-all"
                aria-pressed={apiFilterMode === 'all'}
                onClick={() => setApiFilterMode('all')}
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors ${
                  apiFilterMode === 'all'
                    ? 'bg-[#342218] text-white'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                All
              </button>
              <button
                type="button"
                data-testid="api-results-filter-issues"
                aria-pressed={apiFilterMode === 'issues'}
                onClick={() => setApiFilterMode('issues')}
                className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium transition-colors ${
                  apiFilterMode === 'issues'
                    ? 'bg-[#342218] text-[#FDE68A]'
                    : 'text-[#9CA3AF] hover:text-white'
                }`}
              >
                Issues
              </button>
            </div>
            <button
              type="button"
              data-testid="clear-api-process-results-btn"
              onClick={handleClearApiResults}
              disabled={rawApiProcessResults.length === 0}
              className="min-h-[26px] px-2 py-0.5 rounded-lg bg-[#261811] hover:bg-[#342218] border border-white/[0.09] text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors disabled:opacity-40"
              title="Clear API Process Results"
            >
              <Trash2 className="w-3 h-3 text-[#9CA3AF]" strokeWidth={1.75} />
              <span className="studio-neon-log-text">Clear</span>
            </button>
            <button
              type="button"
              data-testid="expand-api-process-results-btn"
              onClick={() => setIsApiExpanded((prev) => !prev)}
              aria-expanded={isApiExpanded}
              className="min-h-[26px] px-2 py-0.5 rounded-lg bg-[#261811] hover:bg-[#342218] border border-white/[0.09] text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors"
              title={isApiExpanded ? 'Collapse log height' : 'Expand log height'}
            >
              {isApiExpanded ? (
                <Minimize2 className="w-3 h-3 text-[#9CA3AF]" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="w-3 h-3 text-[#9CA3AF]" strokeWidth={1.75} />
              )}
              <span className="studio-neon-log-text">{isApiExpanded ? 'Compact' : 'Expand'}</span>
            </button>
            <button
              type="button"
              data-testid="export-api-process-results-btn"
              onClick={handleExportResults}
              className="min-h-[26px] px-2.5 py-0.5 rounded-lg bg-[#2C1C14] hover:bg-[#3B271C] border border-[#22D3EE]/35 text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors"
            >
              <Download className="w-3 h-3 text-[#22D3EE]" strokeWidth={1.85} />
              <span className="studio-neon-log-text">{exportedHint ? 'Exported' : 'Export'}</span>
            </button>
          </div>
        </div>

        {apiProcessResults.length > 0 && (
          <div
            data-testid="api-process-results-columns"
            className={`px-3.5 py-1.5 border-b flex items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-wider ${
              isGlass
                ? 'border-white/10 bg-[#1B120C]/45'
                : 'border-white/[0.06] bg-[#1D130D]'
            }`}
          >
            <span className="min-w-0 flex-1 truncate studio-neon-log-heading">Operation</span>
            <div className="flex items-center gap-2 sm:gap-3 shrink-0 font-mono">
              <span
                data-testid="api-result-key-name-header"
                className="hidden sm:inline w-[104px] text-left truncate studio-neon-log-heading"
              >
                Key
              </span>
              <span className="hidden sm:inline w-[96px] text-right studio-neon-log-heading">
                Time / Tokens
              </span>
              <span className="w-[54px] text-right studio-neon-log-heading">Status</span>
            </div>
          </div>
        )}

        <div
          ref={apiScrollRef}
          data-testid="api-process-results-scroll"
          className={`${
            isApiExpanded ? 'h-[360px]' : isGlass ? 'h-[132px]' : 'h-[192px]'
          } overflow-y-auto studio-scroll-box divide-y divide-white/[0.06] transition-[height] duration-150`}
        >
          {apiProcessResults.length === 0 ? (
            <div className="h-full px-3.5 flex items-center">
              <p className="text-[11px] text-white/85 leading-snug">
                {apiFilterMode === 'issues' && rawApiProcessResults.length > 0
                  ? 'No errors or key rotations recorded. Switch to All to inspect completed API calls.'
                  : isProcess02Only
                  ? isMock
                    ? 'No Process 2 mock API records yet. Run or resume Flow AI Prompt generation to inspect Process 2 logs.'
                    : 'No Process 2 API process records yet. Run Flow AI Prompt generation in Process 2 to view logs.'
                  : pageScopeBadge
                  ? `No ${pageScopeBadge} API records yet. Trigger generation on this page to view live logs.`
                  : isMock
                  ? 'No mock API process records yet. Run any step or the 25-scenario edge-case suite.'
                  : 'No API process records yet. Start Novel Creation or run any AI step in Production Mode.'}
              </p>
            </div>
          ) : (
            apiProcessResults.map((rec) => {
              const displayKeyName = resolveLoggedKeyName(rec.keyName);
              const hasRotationTrail =
                Array.isArray(rec.keyTrail) && rec.keyTrail.length > 1;
              const keyLabel = hasRotationTrail
                ? `${rec.keyTrail![0]} → ${rec.keyTrail![rec.keyTrail!.length - 1]}`
                : displayKeyName;
              const keyTooltip = hasRotationTrail
                ? `Key trail: ${rec.keyTrail!.join(' → ')}`
                : `Key Name: ${displayKeyName}`;
              const cleanOp = formatCompactOperationLabel(rec.operation);
              const timeTokenLabel = formatApiDurationAndTokens(rec.durationMs, rec.tokens);

              return (
                <div
                  key={rec.id}
                  data-testid={`api-result-row-${rec.scenarioCode || rec.id}`}
                  className="min-h-[60px] px-3.5 py-2 flex flex-col justify-center gap-1 text-[11px] hover:bg-white/[0.02] transition-colors"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {rec.status === 'PASS' ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
                      ) : rec.status === 'BLOCKED' ? (
                        <ShieldAlert className="w-3.5 h-3.5 text-[#FDE68A] shrink-0" />
                      ) : rec.status === 'FAIL' || rec.status === 'CANCELLED' ? (
                        <XCircle className="w-3.5 h-3.5 text-[#FCA5A5] shrink-0" />
                      ) : (
                        <Loader2 className="w-3.5 h-3.5 text-[#22D3EE] animate-spin shrink-0" />
                      )}
                      <span
                        title={rec.operation}
                        className="font-medium text-white truncate"
                      >
                        {cleanOp}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 sm:gap-3 shrink-0 font-mono text-[10px] tabular-nums">
                      <span
                        data-testid="api-result-key-name"
                        title={keyTooltip}
                        className={`hidden sm:inline-flex items-center max-w-[104px] px-1.5 py-0.5 rounded border truncate font-medium ${
                          hasRotationTrail
                            ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FDE68A]'
                            : 'bg-white/[0.04] border-white/[0.08] text-white/90'
                        }`}
                      >
                        {keyLabel}
                      </span>
                      <span className="hidden sm:inline w-[96px] text-right text-white/80 truncate">
                        {timeTokenLabel}
                      </span>
                      <span className={`w-[54px] text-right font-semibold ${getApiStatusTone(rec.status)}`}>
                        {rec.status}
                      </span>
                    </div>
                  </div>
                  <div className="flex sm:hidden items-center gap-2 pl-5 font-mono text-[10px] tabular-nums">
                    <span
                      title={keyTooltip}
                      className={`inline-flex items-center px-1.5 py-0.5 rounded border font-medium whitespace-nowrap ${
                        hasRotationTrail
                          ? 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#FDE68A]'
                          : 'bg-white/[0.04] border-white/[0.08] text-white/90'
                      }`}
                    >
                      {keyLabel}
                    </span>
                    <span className="text-white/80 whitespace-nowrap">
                      {timeTokenLabel}
                    </span>
                  </div>
                  <p
                    data-testid="api-result-text"
                    title={rec.details ? `${rec.summary}\n${rec.details}` : rec.summary}
                    className="text-[11px] text-white leading-snug line-clamp-1 break-words pl-5"
                  >
                    {rec.summary}
                  </p>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Middle Card: Streaming Results */}
      {showStreamingCard && (() => {
        const activeStream = streamingResults.find((r) => r.status === 'STREAMING') ?? null;
        const activePct = activeStream
          ? Math.max(0, Math.min(100, Math.round(activeStream.progressPercent ?? 0)))
          : null;
        return (
          <section
            aria-label="Streaming Results"
            data-testid="streaming-results-card"
            className={
              isGlass
                ? 'rounded-xl bg-[#160F0B]/45 backdrop-blur-md border border-white/20 shadow-[0_14px_38px_rgba(0,0,0,0.38)] overflow-hidden'
                : 'rounded-xl bg-[#19100B] border border-white/[0.08] overflow-hidden'
            }
          >
            <div
              className={`px-3.5 py-2 border-b flex flex-wrap items-center justify-between gap-2 ${
                isGlass
                  ? 'border-white/15 bg-[#22160F]/45'
                  : 'border-white/[0.07] bg-[#20150E]'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Radio className="w-3.5 h-3.5 text-[#34D399] shrink-0" strokeWidth={1.75} />
                <h3 className="text-xs font-semibold studio-neon-log-heading tracking-tight whitespace-nowrap">
                  Streaming Results
                </h3>
                {isProcess02Only && (
                  <span className="text-[10px] font-mono studio-neon-log-text uppercase tracking-wide shrink-0">
                    Process 2
                  </span>
                )}
                {!isProcess02Only && pageScopeBadge && (
                  <span
                    data-testid="streaming-results-page-scope-badge"
                    className="text-[10px] font-mono text-[#ECCE82] uppercase tracking-wide shrink-0"
                  >
                    {pageScopeBadge}
                  </span>
                )}
                <span className="text-[10.5px] font-mono text-white/80 tabular-nums">
                  ({streamingResults.length})
                </span>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {activePct !== null && (
                  <span
                    data-testid="streaming-header-live-progress"
                    className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold text-white tabular-nums"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-pulse" />
                    <span>{activePct}%</span>
                  </span>
                )}
                <span className="text-[10.5px] font-mono text-white/75 uppercase">
                  {isMock ? `Speed: ${mockLogs.streamSpeed}` : 'LIVE API'}
                </span>
              </div>
            </div>

            <div
              ref={streamScrollRef}
              data-testid="streaming-results-scroll"
              className={`${
                isGlass ? 'h-[132px]' : 'h-[198px]'
              } overflow-y-auto studio-scroll-box divide-y divide-white/[0.06]`}
            >
              {streamingResults.length === 0 ? (
                <div className="h-full px-3.5 flex items-center">
                  <p className="text-[11px] text-white/85 leading-snug">
                    {isProcess02Only
                      ? isMock
                        ? 'No Process 2 streaming sessions yet. Run Process 2 to inspect live screenplay & shot prompt chunks.'
                        : 'No Process 2 streaming sessions yet. Live Process 2 screenplay & shot generation streams will appear here.'
                      : pageScopeBadge
                      ? `No ${pageScopeBadge} streaming sessions yet. Live AI stream progress for this page will appear here.`
                      : isMock
                      ? 'No mock streaming sessions yet. Generate a novel part or run a pipeline stream to inspect chunks.'
                      : 'No streaming sessions yet. Live AI generation and pipeline streams will appear here.'}
                  </p>
                </div>
              ) : (
                streamingResults.map((rec) => {
                  const pct = Math.max(0, Math.min(100, Math.round(rec.progressPercent ?? 0)));
                  const isLive = rec.status === 'STREAMING';
                  return (
                    <div
                      key={rec.id}
                      data-testid={`streaming-result-row-${rec.id}`}
                      className="min-h-[66px] px-3.5 py-2 flex flex-col justify-center gap-1 text-[11px] hover:bg-white/[0.02] transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {isLive && (
                            <span
                              aria-hidden="true"
                              className="w-1.5 h-1.5 rounded-full bg-[#38BDF8] animate-pulse shrink-0"
                            />
                          )}
                          <span className="font-medium text-white truncate">
                            {rec.operation}
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
                          <span className="text-white/75">
                            {rec.chunksReceived}/{rec.totalChunks} chunks
                          </span>
                          <span
                            data-testid="streaming-result-progress"
                            className="text-white font-semibold"
                          >
                            {pct}%
                          </span>
                          <span className={`font-semibold ${getStreamStatusTone(rec.status)}`}>
                            {rec.status}
                          </span>
                        </div>
                      </div>
                      <div
                        role="progressbar"
                        aria-label={`${rec.operation} progress`}
                        aria-valuenow={pct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        className="h-1 w-full rounded-full bg-white/[0.1] overflow-hidden"
                      >
                        <div
                          className={`h-full rounded-full transition-[width] duration-200 ease-out ${
                            rec.status === 'COMPLETED'
                              ? 'bg-[#4ADE80]'
                              : rec.status === 'FAILED' || rec.status === 'CANCELLED'
                              ? 'bg-[#FB7185]'
                              : 'bg-[#38BDF8] studio-progress-shimmer'
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <p
                        data-testid="streaming-result-text"
                        title={
                          rec.errorMessage
                            ? `${rec.errorMessage} — ${rec.previewSnippet}`
                            : rec.previewSnippet
                        }
                        className="text-[11px] text-white leading-snug line-clamp-1 break-words"
                      >
                        {rec.errorMessage ? `${rec.errorMessage} — ` : ''}
                        {rec.previewSnippet}
                      </p>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        );
      })()}
    </div>
  );
};
