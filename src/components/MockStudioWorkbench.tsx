import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Wand2,
  XCircle,
} from 'lucide-react';
import {
  loadMockLogsState,
  setMockFaultMode,
  setMockStreamSpeed,
  subscribeMockStore,
  type MockFaultMode,
  type MockStreamSpeed,
} from '../core/mockModeStore';
import {
  runAll25MockEdgeCaseScenarios,
  type MatrixRunSummary,
} from '../core/mockTestMatrix';
import { canApproveCompleteNovel, canApprovePart, canGeneratePart } from '../core/studioEngine';
import type { NovelProject, PartRecord } from '../core/types';
import { StudioButton, StudioCard, StudioSelect } from './ui/StudioPrimitives';

interface MockStudioWorkbenchProps {
  project: NovelProject;
  isBusy: boolean;
  onInterpret: (input: NovelProject['story_input']) => Promise<void>;
  onBuildArchitecture: (notes: string) => Promise<void>;
  onApproveArchitecture: (scope: 'story_bible' | 'chapter_outline' | 'all') => Promise<void>;
  onRejectArchitecture: (scope: 'story_bible' | 'chapter_outline', reason: string) => Promise<void>;
  onGeneratePartStreamed: (
    chapterId: string,
    partNumber: number,
    mode: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    streamHooks?: {
      signal?: AbortSignal;
      speed?: MockStreamSpeed;
      faultMode?: MockFaultMode;
      onChunk?: (chunk: string, accumulated: string, pct: number) => void;
    }
  ) => Promise<void>;
  onPartAction: (
    chapterId: string,
    partId: string,
    action: 'APPROVE' | 'APPROVE_AND_CONTINUE' | 'REJECT' | 'EDIT' | 'RESOLVE_ISSUE',
    payload?: { reason?: string; edited_text?: string; issue_id?: string }
  ) => Promise<void>;
  onApproveChapter: (chapterId: string, summary?: string) => Promise<void>;
  onRejectChapter: (chapterId: string, reason?: string) => Promise<void>;
  onCompleteNovelAction: (
    action: 'APPROVE' | 'REJECT' | 'EDIT_NOTES' | 'EDIT',
    payload?: { review_notes?: string; reason?: string }
  ) => Promise<boolean>;
  onGoToChapterSelection: () => void;
}

export const MockStudioWorkbench: React.FC<MockStudioWorkbenchProps> = ({
  project,
  isBusy,
  onInterpret,
  onBuildArchitecture,
  onApproveArchitecture,
  onRejectArchitecture,
  onGeneratePartStreamed,
  onPartAction,
  onApproveChapter,
  onCompleteNovelAction,
  onGoToChapterSelection,
}) => {
  const [logsState, setLogsState] = useState(() => loadMockLogsState());
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    project.chapter_outline[0]?.chapter_id || 'CH_001'
  );
  const [reviseNote, setReviseNote] = useState('');
  const [isStreamingPart, setIsStreamingPart] = useState(false);
  const [streamedPreview, setStreamedPreview] = useState('');
  const [streamPercent, setStreamPercent] = useState(0);
  const [streamError, setStreamError] = useState<string | null>(null);
  const [lastFailedParams, setLastFailedParams] = useState<{
    chapterId: string;
    partNumber: number;
    mode: 'generate' | 'revise' | 'rewrite';
    instruction?: string;
  } | null>(null);
  const [matrixSummary, setMatrixSummary] = useState<MatrixRunSummary | null>(null);
  const [isRunningMatrix, setIsRunningMatrix] = useState(false);

  const streamAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return subscribeMockStore(() => {
      setLogsState(loadMockLogsState());
    });
  }, []);

  useEffect(() => {
    if (
      project.chapter_outline.length > 0 &&
      !project.chapter_outline.some((c) => c.chapter_id === selectedChapterId)
    ) {
      setSelectedChapterId(project.chapter_outline[0].chapter_id);
    }
  }, [project.chapter_outline, selectedChapterId]);

  const activeOutline = useMemo(
    () =>
      project.chapter_outline.find((c) => c.chapter_id === selectedChapterId) ??
      project.chapter_outline[0] ??
      null,
    [project.chapter_outline, selectedChapterId]
  );

  const activeChapter = useMemo(
    () =>
      project.chapters.find((c) => c.chapter_id === activeOutline?.chapter_id) ?? null,
    [project.chapters, activeOutline]
  );

  const nextPartNumber = useMemo(() => {
    if (!activeOutline) return 1;
    const parts = activeChapter?.parts ?? [];
    for (const planned of activeOutline.planned_parts) {
      const existing = parts.find((p) => p.part_number === planned.part_number);
      if (!existing || existing.approval_status !== 'approved') {
        return planned.part_number;
      }
    }
    return activeOutline.planned_parts.length;
  }, [activeOutline, activeChapter]);

  const currentPart: PartRecord | null = useMemo(() => {
    if (!activeChapter) return null;
    return (
      activeChapter.parts.find((p) => p.part_number === nextPartNumber) ??
      activeChapter.parts[activeChapter.parts.length - 1] ??
      null
    );
  }, [activeChapter, nextPartNumber]);

  const architectureReady =
    project.workflow.architecture_approved && project.workflow.outline_approved;

  const canGenNext = activeOutline
    ? canGeneratePart(project, activeOutline.chapter_id, nextPartNumber)
    : { allowed: false, reason: 'Build and approve Story Architecture first.' };

  const allPlannedPartsApproved = Boolean(
    activeOutline &&
      activeChapter &&
      activeOutline.planned_parts.every((planned) =>
        activeChapter.parts.some(
          (p) => p.part_number === planned.part_number && p.approval_status === 'approved'
        )
      )
  );

  const completeNovelGate = canApproveCompleteNovel(project);

  const triggerPartStream = async (
    chapterId: string,
    partNumber: number,
    mode: 'generate' | 'revise' | 'rewrite',
    instruction?: string,
    overrideFault?: MockFaultMode
  ) => {
    if (streamAbortRef.current && !streamAbortRef.current.signal.aborted) {
      streamAbortRef.current.abort();
    }
    const controller = new AbortController();
    streamAbortRef.current = controller;
    setIsStreamingPart(true);
    setStreamError(null);
    setStreamedPreview('');
    setStreamPercent(0);

    try {
      await onGeneratePartStreamed(chapterId, partNumber, mode, instruction, {
        signal: controller.signal,
        speed: logsState.streamSpeed,
        faultMode: overrideFault ?? logsState.faultMode,
        onChunk: (_chunk, accumulated, pct) => {
          setStreamedPreview(accumulated);
          setStreamPercent(pct);
        },
      });
      setLastFailedParams(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Mock streaming interrupted.';
      setStreamError(msg);
      setLastFailedParams({ chapterId, partNumber, mode, instruction });
    } finally {
      setIsStreamingPart(false);
      if (streamAbortRef.current === controller) {
        streamAbortRef.current = null;
      }
    }
  };

  const handleCancelStream = () => {
    if (streamAbortRef.current && !streamAbortRef.current.signal.aborted) {
      streamAbortRef.current.abort();
    }
  };

  const handleRun25Matrix = async () => {
    setIsRunningMatrix(true);
    try {
      const summary = await runAll25MockEdgeCaseScenarios();
      setMatrixSummary(summary);
    } finally {
      setIsRunningMatrix(false);
    }
  };

  return (
    <div
      data-testid="mock-studio-workbench"
      className="space-y-4"
    >
      {/* Mock Mode Header + Speed / Fault / 25-Scenario Controls */}
      <StudioCard
        variant="accent"
        className="!bg-[#20150E] p-4 space-y-3 border border-[#C9A24D]/40"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <FlaskConical className="w-4 h-4 text-[#DFC070] shrink-0" strokeWidth={1.85} />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#F6F1E7]">
                MOCK / TEST WORKBENCH — Interactive Part-by-Part & Streaming Engine
              </p>
              <p className="text-[11px] text-[#A4A8B4]">
                Zero API keys · Zero real AI/network calls · Manual approval enforced on every part & chapter
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#C7C2B6]">
              <span>Speed:</span>
              <StudioSelect
                aria-label="Mock Streaming Speed"
                data-testid="mock-stream-speed-select"
                selectSize="sm"
                value={logsState.streamSpeed}
                onChange={(e) => setMockStreamSpeed(e.target.value as MockStreamSpeed)}
                className="!min-h-[30px] !py-0.5 !pl-2 !pr-7 !text-[11px] !bg-[#120B08]"
              >
                <option value="instant">Instant</option>
                <option value="fast">Fast</option>
                <option value="normal">Normal</option>
                <option value="slow">Slow</option>
              </StudioSelect>
            </div>

            <div className="inline-flex items-center gap-1.5 text-[11px] text-[#C7C2B6]">
              <span>Fault:</span>
              <StudioSelect
                aria-label="Mock Fault Injection Mode"
                data-testid="mock-fault-mode-select"
                selectSize="sm"
                value={logsState.faultMode}
                onChange={(e) => setMockFaultMode(e.target.value as MockFaultMode)}
                className="!min-h-[30px] !py-0.5 !pl-2 !pr-7 !text-[11px] !bg-[#120B08]"
              >
                <option value="none">None (Normal)</option>
                <option value="network_error">Simulated Network Error</option>
                <option value="empty_output">Empty Output</option>
                <option value="truncated_output">Truncated Output</option>
                <option value="malformed_json">Malformed JSON</option>
                <option value="continuity_conflict">Continuity Conflict</option>
                <option value="duplicate_prose">Duplicate Prose</option>
              </StudioSelect>
            </div>

            <StudioButton
              variant="primary"
              size="sm"
              data-testid="run-25-matrix-btn"
              disabled={isRunningMatrix || isBusy}
              onClick={() => void handleRun25Matrix()}
              leftIcon={
                isRunningMatrix ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="w-3.5 h-3.5" />
                )
              }
            >
              {isRunningMatrix ? 'Running 25 Tests...' : 'Run 25 Edge-Case Tests'}
            </StudioButton>
          </div>
        </div>

        {matrixSummary && (
          <div
            data-testid="mock-matrix-summary-banner"
            className={`rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 border ${
              matrixSummary.failed === 0
                ? 'bg-[#0E1E14] border-[#4ADE80]/35 text-[#BBF7D0]'
                : 'bg-[#1D1014] border-[#EF4444]/40 text-[#FECACA]'
            }`}
          >
            <span className="font-semibold">
              25-Scenario Matrix: {matrixSummary.passed}/{matrixSummary.total} Passed · {matrixSummary.failed} Failed
            </span>
            <span className="text-[11px] font-mono">
              Recorded in API Process Results below
            </span>
          </div>
        )}

        {/* Step Controls: Architecture -> Chapter/Part Streaming -> Manual Approvals */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
          {/* Step A: Story Input & Architecture */}
          <div className="rounded-lg bg-[#120B08] border border-white/[0.08] p-3 space-y-2">
            <p className="font-semibold text-[#ECCE82] flex items-center justify-between">
              <span>1. Architecture & Bible</span>
              <span className="text-[10.5px] font-mono text-[#8E93A2]">
                {architectureReady
                  ? 'APPROVED'
                  : project.chapter_outline.length > 0
                  ? 'NEEDS APPROVAL'
                  : 'NOT BUILT'}
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              <StudioButton
                variant="secondary"
                size="sm"
                data-testid="mock-interpret-btn"
                disabled={isBusy}
                onClick={() => void onInterpret(project.story_input)}
              >
                Interpret Input
              </StudioButton>
              <StudioButton
                variant="secondary"
                size="sm"
                data-testid="mock-build-arch-btn"
                disabled={isBusy}
                onClick={() => void onBuildArchitecture('')}
              >
                Build Architecture
              </StudioButton>
              {project.chapter_outline.length > 0 && !architectureReady && (
                <>
                  <StudioButton
                    variant="primary"
                    size="sm"
                    data-testid="mock-approve-arch-btn"
                    disabled={isBusy}
                    onClick={() => void onApproveArchitecture('all')}
                    leftIcon={<Check className="w-3 h-3" />}
                  >
                    Approve Arch
                  </StudioButton>
                  <StudioButton
                    variant="ghost"
                    size="sm"
                    disabled={isBusy}
                    onClick={() => void onRejectArchitecture('story_bible', 'Mock review revision')}
                  >
                    Reject
                  </StudioButton>
                </>
              )}
            </div>
            {project.chapter_outline.length > 0 && (
              <p className="text-[11px] text-[#A4A8B4]">
                {project.characters.length} chars · {project.world.locations.length} locs ·{' '}
                {project.chapter_outline.length} ch (
                {project.chapter_outline.reduce((s, c) => s + c.planned_parts.length, 0)} parts)
              </p>
            )}
          </div>

          {/* Step B: Part-by-Part Streaming Control */}
          <div className="rounded-lg bg-[#120B08] border border-white/[0.08] p-3 space-y-2">
            <div className="font-semibold text-[#ECCE82] flex items-center justify-between gap-2">
              <span>2. Part-by-Part Streaming</span>
              {activeOutline && (
                <StudioSelect
                  aria-label="Select Mock Chapter"
                  data-testid="mock-chapter-select"
                  selectSize="sm"
                  value={activeOutline.chapter_id}
                  onChange={(e) => setSelectedChapterId(e.target.value)}
                  className="!min-h-[28px] !py-0.5 !pl-2 !pr-7 !text-[11px] !bg-[#261811]"
                >
                  {project.chapter_outline.map((ch) => (
                    <option key={ch.chapter_id} value={ch.chapter_id}>
                      Ch {ch.chapter_number}: {ch.title.slice(0, 22)}
                    </option>
                  ))}
                </StudioSelect>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <StudioButton
                variant="primary"
                size="sm"
                data-testid="mock-generate-part-btn"
                disabled={!activeOutline || !canGenNext.allowed || isBusy || isStreamingPart}
                onClick={() =>
                  activeOutline &&
                  void triggerPartStream(activeOutline.chapter_id, nextPartNumber, 'generate')
                }
                leftIcon={<Play className="w-3 h-3" />}
              >
                {activeOutline
                  ? `Stream Ch.${activeOutline.chapter_number} Pt.${nextPartNumber}`
                  : 'Locked'}
              </StudioButton>

              {isStreamingPart && (
                <StudioButton
                  variant="danger"
                  size="sm"
                  data-testid="mock-cancel-stream-btn"
                  onClick={handleCancelStream}
                  leftIcon={<Square className="w-3 h-3" />}
                >
                  Cancel
                </StudioButton>
              )}

              {lastFailedParams && !isStreamingPart && (
                <StudioButton
                  variant="secondary"
                  size="sm"
                  data-testid="mock-retry-stream-btn"
                  onClick={() => {
                    setMockFaultMode('none');
                    void triggerPartStream(
                      lastFailedParams.chapterId,
                      lastFailedParams.partNumber,
                      lastFailedParams.mode,
                      lastFailedParams.instruction,
                      'none'
                    );
                  }}
                  leftIcon={<RefreshCw className="w-3 h-3" />}
                >
                  Retry (Clean)
                </StudioButton>
              )}
            </div>
            {!canGenNext.allowed && activeOutline && (
              <p className="text-[11px] text-[#FDE68A]">{canGenNext.reason}</p>
            )}
          </div>

          {/* Step C: Chapter & Complete Novel Gate */}
          <div className="rounded-lg bg-[#120B08] border border-white/[0.08] p-3 space-y-2">
            <p className="font-semibold text-[#ECCE82] flex items-center justify-between">
              <span>3. Chapter & Novel Gate</span>
              <span className="text-[10.5px] font-mono text-[#8E93A2]">
                {project.complete_novel_review.approval_status.toUpperCase()}
              </span>
            </p>
            <div className="flex flex-wrap gap-1.5">
              {activeChapter &&
                activeChapter.approval_status !== 'approved' &&
                allPlannedPartsApproved && (
                  <StudioButton
                    variant="primary"
                    size="sm"
                    data-testid="mock-approve-chapter-btn"
                    disabled={isBusy}
                    onClick={() => void onApproveChapter(activeChapter.chapter_id)}
                    leftIcon={<CheckCircle2 className="w-3 h-3" />}
                  >
                    Approve Ch.{activeChapter.chapter_number}
                  </StudioButton>
                )}

              {project.complete_novel_review.approval_status !== 'approved' && (
                <StudioButton
                  variant={
                    project.chapters.some((c) => c.approval_status === 'approved')
                      ? 'secondary'
                      : 'primary'
                  }
                  size="sm"
                  data-testid="mock-approve-novel-btn"
                  disabled={!completeNovelGate.allowed || isBusy}
                  onClick={() =>
                    void onCompleteNovelAction('APPROVE', {
                      review_notes: 'Manually approved after Mock part-by-part review',
                    })
                  }
                  leftIcon={<BookOpen className="w-3 h-3" />}
                >
                  Approve Complete Novel
                </StudioButton>
              )}

              {(project.complete_novel_review.approval_status === 'approved' ||
                project.chapters.some((c) => c.approval_status === 'approved')) && (
                <StudioButton
                  variant="primary"
                  size="sm"
                  data-testid="mock-goto-process02-btn"
                  onClick={onGoToChapterSelection}
                  leftIcon={<Sparkles className="w-3 h-3" />}
                >
                  Process 02 (Scenes & 3-Box)
                </StudioButton>
              )}
            </div>
            {!completeNovelGate.allowed && (
              <p className="text-[11px] text-[#8E93A2]">
                {project.chapters.some((c) => c.approval_status === 'approved')
                  ? 'Approved chapter(s) unlocked for Process 02. Approve all remaining chapters to enable Final Complete Novel Approval.'
                  : completeNovelGate.reason}
              </p>
            )}
          </div>
        </div>

        {/* Live Stream Preview Box */}
        {(isStreamingPart || streamedPreview || streamError) && (
          <div
            data-testid="mock-live-stream-box"
            className="rounded-lg bg-[#100906] border border-[#C9A24D]/35 p-3 space-y-2"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#ECCE82]">
                {isStreamingPart
                  ? 'Streaming Mock Burmese Novel Prose...'
                  : streamError
                  ? 'Stream Interrupted / Failed'
                  : 'Last Streamed Output'}
              </span>
              <span className="font-mono text-[#DFC070] tabular-nums">{streamPercent}%</span>
            </div>
            <progress
              value={streamPercent}
              max={100}
              className="w-full h-1.5 accent-[#DFC070] rounded-full overflow-hidden"
            />
            {streamError && (
              <p className="text-xs text-[#FCA5A5]">{streamError}</p>
            )}
            {streamedPreview && (
              <p className="text-xs text-[#E4DFD4] whitespace-pre-wrap leading-relaxed max-h-[140px] overflow-y-auto studio-scroll-box">
                {streamedPreview}
              </p>
            )}
          </div>
        )}

        {/* Active Unapproved/Latest Part Review & Manual Actions */}
        {currentPart && activeChapter && (
          <div
            data-testid="mock-active-part-review"
            className="rounded-lg bg-[#120B08] border border-white/[0.08] p-3.5 space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2">
              <div>
                <p className="text-xs font-semibold text-[#F6F1E7]">
                  Ch.{activeChapter.chapter_number} · Part {currentPart.part_number}: {currentPart.title}
                </p>
                <p className="text-[11px] text-[#8E93A2]">
                  {currentPart.version_id} (v{currentPart.versions.length}) · Status:{' '}
                  <span className="text-[#ECCE82] font-mono">
                    {currentPart.approval_status.toUpperCase()}
                  </span>{' '}
                  · Quality: {currentPart.quality_report.score ?? 'N/A'}/100 · Continuity:{' '}
                  {currentPart.continuity_report.status.toUpperCase()}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {currentPart.approval_status !== 'approved' && (
                  <>
                    <StudioButton
                      variant="primary"
                      size="sm"
                      data-testid="mock-part-approve-btn"
                      disabled={!canApprovePart(currentPart).allowed || isBusy}
                      onClick={() =>
                        void onPartAction(
                          activeChapter.chapter_id,
                          currentPart.part_id,
                          'APPROVE'
                        )
                      }
                      leftIcon={<Check className="w-3 h-3" />}
                    >
                      Approve
                    </StudioButton>
                    <StudioButton
                      variant="secondary"
                      size="sm"
                      data-testid="mock-part-approve-continue-btn"
                      disabled={!canApprovePart(currentPart).allowed || isBusy}
                      onClick={() =>
                        void onPartAction(
                          activeChapter.chapter_id,
                          currentPart.part_id,
                          'APPROVE_AND_CONTINUE'
                        )
                      }
                    >
                      Approve & Continue
                    </StudioButton>
                    <StudioButton
                      variant="secondary"
                      size="sm"
                      data-testid="mock-part-revise-btn"
                      disabled={isBusy || isStreamingPart}
                      onClick={() =>
                        void triggerPartStream(
                          activeChapter.chapter_id,
                          currentPart.part_number,
                          'revise',
                          reviseNote.trim() || 'Strengthen dialogue and atmospheric detail'
                        )
                      }
                      leftIcon={<Wand2 className="w-3 h-3" />}
                    >
                      Revise
                    </StudioButton>
                    <StudioButton
                      variant="secondary"
                      size="sm"
                      data-testid="mock-part-rewrite-btn"
                      disabled={isBusy || isStreamingPart}
                      onClick={() =>
                        void triggerPartStream(
                          activeChapter.chapter_id,
                          currentPart.part_number,
                          'rewrite'
                        )
                      }
                      leftIcon={<RotateCcw className="w-3 h-3" />}
                    >
                      Rewrite
                    </StudioButton>
                    <StudioButton
                      variant="danger"
                      size="sm"
                      data-testid="mock-part-reject-btn"
                      disabled={isBusy}
                      onClick={() =>
                        void onPartAction(
                          activeChapter.chapter_id,
                          currentPart.part_id,
                          'REJECT',
                          { reason: 'Rejected in manual Mock review' }
                        )
                      }
                      leftIcon={<XCircle className="w-3 h-3" />}
                    >
                      Reject
                    </StudioButton>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="text"
                aria-label="Revision instruction"
                placeholder="Optional revise note (e.g., Add rain atmosphere & dialogue tension)..."
                value={reviseNote}
                onChange={(e) => setReviseNote(e.target.value)}
                className="flex-1 min-w-[200px] min-h-[32px] rounded-lg bg-[#19100B] border border-white/[0.1] px-2.5 text-xs text-[#F6F1E7] placeholder:text-[#6E7382]"
              />
            </div>

            {currentPart.continuity_report.issues.length > 0 && (
              <div className="rounded-lg bg-[#1A1014] border border-[#EF4444]/35 p-2.5 space-y-1.5 text-xs">
                <p className="font-semibold text-[#FCA5A5] flex items-center gap-1.5">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Continuity Issues ({currentPart.continuity_report.issues.length})</span>
                </p>
                {currentPart.continuity_report.issues.map((iss) => (
                  <div
                    key={iss.issue_id}
                    className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#FECACA]"
                  >
                    <span>
                      [{iss.severity}] {iss.description} {iss.resolved ? '(Resolved)' : ''}
                    </span>
                    {!iss.resolved && (
                      <StudioButton
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          void onPartAction(
                            activeChapter.chapter_id,
                            currentPart.part_id,
                            'RESOLVE_ISSUE',
                            { issue_id: iss.issue_id }
                          )
                        }
                      >
                        Mark Resolved
                      </StudioButton>
                    )}
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg bg-[#100906] border border-white/[0.06] p-3 text-xs text-[#EDE8DF] whitespace-pre-wrap leading-relaxed max-h-[190px] overflow-y-auto studio-scroll-box">
              {currentPart.novel_text || '(Empty part text)'}
            </div>

            {currentPart.memory_update_proposal.new_facts.length > 0 && (
              <p className="text-[11px] text-[#A4A8B4] flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-[#DFC070] shrink-0 mt-0.5" />
                <span>
                  Proposed Memory ({currentPart.approval_status === 'approved' ? 'COMMITTED' : 'PENDING APPROVAL'}):{' '}
                  {currentPart.memory_update_proposal.new_facts.join(' · ')}
                </span>
              </p>
            )}
          </div>
        )}
      </StudioCard>
    </div>
  );
};
