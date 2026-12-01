import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Loader2,
  Play,
  XCircle,
} from 'lucide-react';
import {
  buildMockTestingResultsExportPayload,
  getStudioExecutionMode,
  loadMockLogsState,
  subscribeMockStore,
  type StudioExecutionMode,
  type TestingResultRecord,
} from '../core/mockModeStore';
import {
  buildProductionTestingResultsExportPayload,
  loadProductionLogsState,
  subscribeProductionResults,
} from '../core/productionResultsStore';
import { runProjectTestingDiagnostics } from '../core/projectTestingDiagnostics';
import type { NovelProject } from '../core/types';

interface TestingResultsLogCardProps {
  project?: NovelProject | null;
  mode?: StudioExecutionMode;
  className?: string;
}

function getTestingStatusTone(status: TestingResultRecord['status']) {
  if (status === 'PASS') return 'studio-neon-log-status-pass';
  if (status === 'WARN') return 'studio-neon-log-status-warn';
  if (status === 'FAIL') return 'studio-neon-log-status-fail';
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

export const TestingResultsLogCard: React.FC<TestingResultsLogCardProps> = ({
  project,
  mode,
  className = '',
}) => {
  const [liveMode, setLiveMode] = useState<StudioExecutionMode>(
    () => mode ?? getStudioExecutionMode()
  );
  const activeMode: StudioExecutionMode = mode ?? liveMode;
  const isMock = activeMode === 'mock';

  const [mockLogs, setMockLogs] = useState(() => loadMockLogsState());
  const [prodLogs, setProdLogs] = useState(() => loadProductionLogsState());
  const [testingExportedHint, setTestingExportedHint] = useState(false);
  const [isRunningDiagnostics, setIsRunningDiagnostics] = useState(false);

  const testingScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMockLogs(loadMockLogsState());
    setLiveMode(getStudioExecutionMode());
    return subscribeMockStore(() => {
      setMockLogs(loadMockLogsState());
      setLiveMode(getStudioExecutionMode());
    });
  }, []);

  useEffect(() => {
    setProdLogs(loadProductionLogsState());
    return subscribeProductionResults(() => {
      setProdLogs(loadProductionLogsState());
    });
  }, []);

  const testingResults = isMock ? mockLogs.testingResults : prodLogs.testingResults;

  const latestTestingMarker = testingResults[0]
    ? `${testingResults.length}:${testingResults[0].id}:${testingResults[0].status}`
    : '0';

  useEffect(() => {
    if (testingScrollRef.current) {
      testingScrollRef.current.scrollTop = 0;
    }
  }, [latestTestingMarker]);

  const handleExportTestingResults = () => {
    const payload = isMock
      ? buildMockTestingResultsExportPayload(project)
      : buildProductionTestingResultsExportPayload(project);
    const prefix = isMock ? 'mock_testing_results_log' : 'testing_results_log';
    triggerJsonDownload(payload, prefix);
    setTestingExportedHint(true);
    setTimeout(() => setTestingExportedHint(false), 2000);
  };

  const handleRunTestingDiagnostics = () => {
    if (isRunningDiagnostics) return;
    setIsRunningDiagnostics(true);
    try {
      runProjectTestingDiagnostics(project, activeMode, 'all');
    } finally {
      setIsRunningDiagnostics(false);
    }
  };

  return (
    <section
      aria-label="Testing Results Log"
      data-testid="testing-results-log-card"
      className={`rounded-xl bg-[#19100B] border border-white/[0.08] overflow-hidden ${className}`}
    >
      <div className="px-3.5 py-2 border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-2 bg-[#20150E]">
        <div className="flex items-center gap-2 min-w-0">
          <ClipboardCheck className="w-3.5 h-3.5 text-[#E879F9] shrink-0" strokeWidth={1.75} />
          <h2 className="text-xs font-semibold studio-neon-log-heading tracking-tight truncate">
            Testing Results Log
          </h2>
          <span
            data-testid="testing-results-log-count"
            className="text-[10.5px] font-mono studio-neon-log-text tabular-nums"
          >
            ({testingResults.length})
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            data-testid="run-testing-diagnostics-btn"
            onClick={handleRunTestingDiagnostics}
            disabled={isRunningDiagnostics}
            className="min-h-[28px] px-2.5 py-1 rounded-lg bg-[#261811] hover:bg-[#342218] border border-[#34D399]/35 text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-60"
          >
            {isRunningDiagnostics ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#34D399]" strokeWidth={1.85} />
            ) : (
              <Play className="w-3 h-3 text-[#34D399]" strokeWidth={1.85} />
            )}
            <span className="studio-neon-log-text">Run Tests</span>
          </button>
          <button
            type="button"
            data-testid="export-testing-results-log-btn"
            onClick={handleExportTestingResults}
            className="min-h-[28px] px-2.5 py-1 rounded-lg bg-[#2C1C14] hover:bg-[#3B271C] border border-[#22D3EE]/35 text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <Download className="w-3 h-3 text-[#22D3EE]" strokeWidth={1.85} />
            <span className="studio-neon-log-text">
              {testingExportedHint ? 'Exported' : 'Export'}
            </span>
          </button>
        </div>
      </div>

      <div
        ref={testingScrollRef}
        data-testid="testing-results-log-scroll"
        className="h-[172px] overflow-y-auto studio-scroll-box divide-y divide-white/[0.06]"
      >
        {testingResults.length === 0 ? (
          <div className="h-full px-3.5 flex items-center">
            <p className="text-[11px] studio-neon-log-text leading-snug">
              {isMock
                ? 'No testing results logged yet. Click Run Tests or run the 25-scenario edge-case suite.'
                : 'No testing results logged yet. Click Run Tests to audit this project, or run Test Connection above.'}
            </p>
          </div>
        ) : (
          testingResults.map((rec) => (
            <div
              key={rec.id}
              data-testid={`testing-result-row-${rec.testCode || rec.id}`}
              className="h-[56px] px-3.5 py-2 flex flex-col justify-center gap-0.5 text-[11px] hover:bg-white/[0.02] transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {rec.status === 'PASS' ? (
                    <CheckCircle2 className="w-3 h-3 text-[#4ADE80] shrink-0" />
                  ) : rec.status === 'WARN' ? (
                    <AlertTriangle className="w-3 h-3 text-[#FDE68A] shrink-0" />
                  ) : rec.status === 'FAIL' ? (
                    <XCircle className="w-3 h-3 text-[#FCA5A5] shrink-0" />
                  ) : (
                    <Loader2 className="w-3 h-3 text-[#22D3EE] animate-spin shrink-0" />
                  )}
                  <span className="font-medium studio-neon-log-heading truncate">
                    {rec.testCode ? `${rec.testCode} · ` : ''}
                    {rec.testName}
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[10px] tabular-nums">
                  <span className="studio-neon-log-text hidden sm:inline">{rec.category}</span>
                  <span className="studio-neon-log-text">{rec.durationMs}ms</span>
                  <span className={`font-semibold ${getTestingStatusTone(rec.status)}`}>
                    {rec.status}
                  </span>
                </div>
              </div>
              <p
                title={rec.summary}
                className="text-[11px] studio-neon-log-text leading-snug line-clamp-1 break-words"
              >
                {rec.summary}
              </p>
            </div>
          ))
        )}
      </div>
    </section>
  );
};
