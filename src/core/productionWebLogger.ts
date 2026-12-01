import { resolveLoggedKeyName } from './apiKeyNaming';
import {
  workflowLiveStore,
  type WorkflowLiveSnapshot,
} from './ai/apiKeyPoolManager';
import { AiClientError } from './ai/errors';
import type { StudioByokContext } from './ai/studioAiClient';
import type { SingleChapterStreamProgress } from './autoPipeline';
import {
  recordMockTestingResult,
  type ApiProcessResultRecord,
  type StudioExecutionMode,
  type StudioLogPageScope,
} from './mockModeStore';
import {
  recordProductionApiProcessResult,
  recordProductionTestingResult,
  upsertProductionStreamingResult,
} from './productionResultsStore';
import { evaluateProcess02TestingDiagnostics } from './projectTestingDiagnostics';
import { nowIso } from './studioEngine';
import type { NovelProject, WorkflowNotificationEvent } from './types';

export interface ServerApiAttemptPayload {
  id: string;
  attemptId: number;
  keyId: string | null;
  keyName: string | null;
  provider: string;
  modelId: string | null;
  status: ApiProcessResultRecord['status'];
  stage: string;
  durationMs: number;
  tokens?: number | null;
  summary: string;
  details?: string;
}

export interface ServerAiChunkPayload {
  delta?: string;
  preview?: string;
  accumulatedLength?: number;
}

type ByokMeta = Pick<StudioByokContext, 'keyId' | 'keyName' | 'providerId' | 'modelId'>;

let webLogSeq = 0;
function nextWebLogSeq(): string {
  webLogSeq += 1;
  return `${Date.now().toString(36)}_${webLogSeq.toString(36)}`;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof AiClientError && err.code === 'REQUEST_ABORTED') return true;
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (err && typeof err === 'object' && 'code' in err) {
    return (err as { code?: unknown }).code === 'REQUEST_ABORTED';
  }
  return false;
}

export function sanitizeStreamPreview(raw: string, maxLen = 190): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  // Extract readable prose when model streams JSON wrapper fields like "novel_text": "..."
  const proseMarkerMatch = text.match(/"novel_text"\s*:\s*"([\s\S]*)$/);
  if (proseMarkerMatch && proseMarkerMatch[1]) {
    text = proseMarkerMatch[1]
      .replace(/\\n/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/"\s*,\s*"[a-z_]+":[\s\S]*$/i, '')
      .replace(/"\s*\}?\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  } else {
    // Extract latest readable cinematic field when Process 2 streams Scene/Shot JSON
    const p2FieldMatches = [
      ...text.matchAll(
        /"(?:first_frame_prompt|last_frame_prompt|motion_prompt|scene_title|action|scene_description|line)"\s*:\s*"([^"]*)/g
      ),
    ];
    const latestField = p2FieldMatches.length > 0 ? p2FieldMatches[p2FieldMatches.length - 1]?.[1] : '';
    if (latestField && latestField.trim()) {
      text = latestField
        .replace(/\\n/g, ' ')
        .replace(/\\"/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
    }
  }

  if (text.length <= maxLen) return text;
  return `…${text.slice(-(maxLen - 1)).trimStart()}`;
}

function resolveCurrentKeyMeta(
  fallback?: ByokMeta | null,
  liveOverride?: {
    keyId?: string | null;
    keyName?: string | null;
    provider?: string | null;
    modelId?: string | null;
  } | null
): {
  keyId: string | null;
  keyName: string | null;
  provider: string | null;
  modelId: string | null;
} {
  const snap = workflowLiveStore.getSnapshot();
  const keyId =
    liveOverride?.keyId?.trim() ||
    snap.activeKeyId?.trim() ||
    fallback?.keyId?.trim() ||
    null;
  const rawKeyName =
    liveOverride?.keyName?.trim() ||
    snap.activeKeyName?.trim() ||
    fallback?.keyName?.trim() ||
    null;
  const provider =
    liveOverride?.provider?.trim() ||
    snap.provider?.trim() ||
    fallback?.providerId?.trim() ||
    null;
  const modelId =
    liveOverride?.modelId?.trim() ||
    snap.modelId?.trim() ||
    fallback?.modelId?.trim() ||
    null;

  return {
    keyId,
    keyName: rawKeyName ? resolveLoggedKeyName(rawKeyName) : null,
    provider,
    modelId,
  };
}

export interface TrackedWebAiStepOptions<T> {
  operation: string;
  stage: string;
  processScope: 'process_01' | 'process_02' | 'shared';
  pageScope?: StudioLogPageScope;
  byok?: ByokMeta | null;
  signal?: AbortSignal;
  trackStream?: boolean;
  initialSummary?: string;
  summarizeSuccess?: (result: T) => { summary: string; tokens?: number | null };
}

export async function runTrackedWebAiStep<T>(
  options: TrackedWebAiStepOptions<T>,
  fn: () => Promise<T>
): Promise<T> {
  const seq = nextWebLogSeq();
  const apiId = `PROD_WEB_API_${seq}`;
  const streamId = `PROD_WEB_STREAM_${seq}`;
  const startedAt = Date.now();
  const initialKey = resolveCurrentKeyMeta(options.byok);

  recordProductionApiProcessResult({
    id: apiId,
    processScope: options.processScope,
    ...(options.pageScope ? { pageScope: options.pageScope } : {}),
    keyId: initialKey.keyId,
    keyName: initialKey.keyName,
    provider: initialKey.provider,
    modelId: initialKey.modelId,
    operation: options.operation,
    stage: options.stage,
    status: 'RUNNING',
    durationMs: 0,
    summary:
      options.initialSummary ||
      `Running ${options.operation}${initialKey.provider ? ` via ${initialKey.provider}` : ''}${initialKey.keyName ? ` (${initialKey.keyName})` : ''}...`,
  });

  if (options.trackStream) {
    upsertProductionStreamingResult({
      id: streamId,
      processScope: options.processScope,
      ...(options.pageScope ? { pageScope: options.pageScope } : {}),
      operation: options.operation,
      chunksReceived: 0,
      totalChunks: 1,
      progressPercent: 10,
      status: 'STREAMING',
      previewSnippet: `Sending request to ${initialKey.provider || 'AI Gateway'} (${initialKey.keyName || 'Active Key'})...`,
    });
  }

  let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  if (options.trackStream && typeof setInterval === 'function') {
    let tickCount = 0;
    heartbeatTimer = setInterval(() => {
      if (options.signal?.aborted) return;
      tickCount += 1;
      const elapsedSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      const nextPct = Math.min(88, 12 + tickCount * 7);
      const currentKey = resolveCurrentKeyMeta(options.byok);
      upsertProductionStreamingResult({
        id: streamId,
        processScope: options.processScope,
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        chunksReceived: Math.min(tickCount, 12),
        totalChunks: 12,
        progressPercent: nextPct,
        status: 'STREAMING',
        previewSnippet: `Waiting for ${currentKey.provider || 'AI Gateway'} response (${elapsedSec}s)...`,
      });
    }, 900);
  }

  try {
    const result = await fn();
    const durationMs = Math.max(1, Date.now() - startedAt);
    const finalKey = resolveCurrentKeyMeta(options.byok);
    const successMeta = options.summarizeSuccess?.(result);
    const summaryText =
      successMeta?.summary || `${options.operation} completed cleanly in ${durationMs}ms.`;

    recordProductionApiProcessResult({
      id: apiId,
      processScope: options.processScope,
      ...(options.pageScope ? { pageScope: options.pageScope } : {}),
      keyId: finalKey.keyId,
      keyName: finalKey.keyName,
      provider: finalKey.provider,
      modelId: finalKey.modelId,
      ...(successMeta?.tokens !== undefined ? { tokens: successMeta.tokens } : {}),
      operation: options.operation,
      stage: options.stage,
      status: 'PASS',
      durationMs,
      summary: summaryText,
    });

    if (options.trackStream) {
      upsertProductionStreamingResult({
        id: streamId,
        processScope: options.processScope,
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        chunksReceived: 1,
        totalChunks: 1,
        progressPercent: 100,
        status: 'COMPLETED',
        previewSnippet: summaryText.slice(0, 190),
      });
    }

    return result;
  } catch (err) {
    const durationMs = Math.max(1, Date.now() - startedAt);
    const finalKey = resolveCurrentKeyMeta(options.byok);
    const aborted = isAbortLikeError(err, options.signal);
    const errMsg = err instanceof Error ? err.message : String(err || 'Request failed');

    recordProductionApiProcessResult({
      id: apiId,
      processScope: options.processScope,
      ...(options.pageScope ? { pageScope: options.pageScope } : {}),
      keyId: finalKey.keyId,
      keyName: finalKey.keyName,
      provider: finalKey.provider,
      modelId: finalKey.modelId,
      operation: options.operation,
      stage: options.stage,
      status: aborted ? 'CANCELLED' : 'FAIL',
      durationMs,
      summary: aborted
        ? `${options.operation} cancelled by user.`
        : errMsg.slice(0, 240),
    });

    if (options.trackStream) {
      upsertProductionStreamingResult({
        id: streamId,
        processScope: options.processScope,
        ...(options.pageScope ? { pageScope: options.pageScope } : {}),
        operation: options.operation,
        chunksReceived: 0,
        totalChunks: 1,
        progressPercent: 0,
        status: aborted ? 'CANCELLED' : 'FAILED',
        previewSnippet: aborted ? 'Request cancelled.' : errMsg.slice(0, 160),
        errorMessage: aborted ? undefined : errMsg.slice(0, 180),
      });
    }

    throw err;
  } finally {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }
}

export interface WebStreamLogSessionOptions {
  sessionKey: string;
  operation: string;
  stage: string;
  processScope: 'process_01' | 'process_02';
  byok?: ByokMeta | null;
  initialTotalChunks?: number;
}

export interface WebStreamLogSession {
  readonly rootApiId: string;
  readonly streamId: string;
  readonly startedAt: number;
  isFinalized: () => boolean;
  onWorkflowStatus: (snapshot: Partial<WorkflowLiveSnapshot>) => void;
  onApiAttempt: (attempt: ServerApiAttemptPayload) => void;
  onAiChunk: (chunk: ServerAiChunkPayload) => void;
  onChapterChunkProgress: (update: SingleChapterStreamProgress) => void;
  onRetryWait: (info: {
    chunkIndex?: number;
    retryAfterMs?: number;
    message?: string;
    attempt?: number;
  }) => void;
  onStageProgress: (
    event: WorkflowNotificationEvent,
    progressPercent: number,
    totalStages: number
  ) => void;
  complete: (params: {
    summary: string;
    previewSnippet?: string;
    blockedReason?: string | null;
    progressPercent?: number;
    tokens?: number | null;
  }) => void;
  pauseOrCancel: (kind: 'paused' | 'cancelled', reason?: string) => void;
  fail: (errorMessage: string, options?: { isCancelled?: boolean }) => void;
}

export function createWebStreamLogSession(
  options: WebStreamLogSessionOptions
): WebStreamLogSession {
  const startedAt = Date.now();
  const rootApiId = `PROD_WEB_${options.sessionKey}`;
  const streamId = `PROD_STREAM_${options.sessionKey}`;

  let currentKey = resolveCurrentKeyMeta(options.byok);
  let lastSuccessfulKey: typeof currentKey | null = null;
  let lastTotalChunks = Math.max(1, options.initialTotalChunks ?? 1);
  let lastChunksReceived = 0;
  let lastProgressPercent = 5;
  let lastPreview = `Connecting to ${currentKey.provider || 'AI Gateway'}${currentKey.modelId ? ` · ${currentKey.modelId}` : ''}${currentKey.keyName ? ` (${currentKey.keyName})` : ''}...`;
  let aiChunkPackets = 0;
  let finalized = false;
  let lastStatusSignature = '';
  const keyTrail: string[] = [];
  const rotationNotes: string[] = [];

  const pushKeyTrail = (rawName?: string | null) => {
    if (!rawName || !rawName.trim()) return;
    const normalized = resolveLoggedKeyName(rawName);
    if (!normalized) return;
    if (keyTrail[keyTrail.length - 1] !== normalized) {
      keyTrail.push(normalized);
    }
  };

  const pushRotationNote = (note?: string | null) => {
    const clean = note?.trim();
    if (!clean) return;
    if (!rotationNotes.includes(clean)) {
      rotationNotes.push(clean);
      if (rotationNotes.length > 5) rotationNotes.shift();
    }
  };

  pushKeyTrail(currentKey.keyName);

  recordProductionApiProcessResult({
    id: rootApiId,
    processScope: options.processScope,
    keyId: currentKey.keyId,
    keyName: currentKey.keyName,
    ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
    provider: currentKey.provider,
    modelId: currentKey.modelId,
    operation: options.operation,
    stage: options.stage,
    status: 'RUNNING',
    durationMs: 0,
    summary: lastPreview,
  });

  upsertProductionStreamingResult({
    id: streamId,
    processScope: options.processScope,
    operation: options.operation,
    chunksReceived: 0,
    totalChunks: lastTotalChunks,
    progressPercent: lastProgressPercent,
    status: 'STREAMING',
    previewSnippet: lastPreview,
  });

  const syncStreamRow = (
    status: 'STREAMING' | 'COMPLETED' | 'CANCELLED' | 'FAILED',
    errorMessage?: string
  ) => {
    upsertProductionStreamingResult({
      id: streamId,
      processScope: options.processScope,
      operation: options.operation,
      chunksReceived: lastChunksReceived,
      totalChunks: lastTotalChunks,
      progressPercent: lastProgressPercent,
      status,
      previewSnippet: lastPreview,
      ...(errorMessage ? { errorMessage } : {}),
    });
  };

  return {
    rootApiId,
    streamId,
    startedAt,
    isFinalized: () => finalized,

    onWorkflowStatus: (snapshot) => {
      if (finalized) return;
      currentKey = resolveCurrentKeyMeta(options.byok, {
        keyId: snapshot.activeKeyId ?? currentKey.keyId,
        keyName: snapshot.activeKeyName ?? currentKey.keyName,
        provider: snapshot.provider ?? currentKey.provider,
        modelId: snapshot.modelId ?? currentKey.modelId,
      });
      pushKeyTrail(currentKey.keyName);

      const statusMsg =
        snapshot.statusMessage?.trim() ||
        `${currentKey.provider || 'AI'}${currentKey.keyName ? ` · ${currentKey.keyName}` : ''}`;
      const sig = `${currentKey.keyId || ''}:${currentKey.keyName || ''}:${statusMsg}`;
      if (sig === lastStatusSignature) return;
      lastStatusSignature = sig;

      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: currentKey.keyId,
        keyName: currentKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: currentKey.provider,
        modelId: currentKey.modelId,
        operation: options.operation,
        stage: options.stage,
        status: snapshot.autoPausedRateLimit ? 'BLOCKED' : 'RUNNING',
        durationMs: Math.max(0, Date.now() - startedAt),
        summary: statusMsg,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });

      if (aiChunkPackets === 0) {
        lastPreview = statusMsg;
        syncStreamRow('STREAMING');
      }
    },

    onApiAttempt: (attempt) => {
      const normalizedKeyName = attempt.keyName
        ? resolveLoggedKeyName(attempt.keyName)
        : currentKey.keyName;
      if (attempt.keyId || normalizedKeyName) {
        currentKey = {
          keyId: attempt.keyId ?? currentKey.keyId,
          keyName: normalizedKeyName,
          provider: attempt.provider || currentKey.provider,
          modelId: attempt.modelId ?? currentKey.modelId,
        };
      }
      pushKeyTrail(normalizedKeyName);

      if (attempt.status === 'PASS') {
        lastSuccessfulKey = { ...currentKey };
      } else if (
        attempt.status === 'BLOCKED' ||
        attempt.status === 'FAIL' ||
        attempt.status === 'CANCELLED'
      ) {
        pushRotationNote(attempt.summary);
      }

      if (finalized) return;

      const effectiveKey = attempt.status === 'PASS' ? (lastSuccessfulKey ?? currentKey) : currentKey;
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: effectiveKey.keyId,
        keyName: effectiveKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: effectiveKey.provider,
        modelId: effectiveKey.modelId,
        ...(attempt.tokens !== undefined ? { tokens: attempt.tokens } : {}),
        operation: options.operation,
        stage: attempt.stage || options.stage,
        status: attempt.status === 'BLOCKED' ? 'BLOCKED' : 'RUNNING',
        durationMs: Math.max(attempt.durationMs, Date.now() - startedAt),
        summary: attempt.summary,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },

    onAiChunk: (chunk) => {
      if (finalized) return;
      aiChunkPackets += 1;
      const snippet = sanitizeStreamPreview(chunk.preview || chunk.delta || '');
      if (snippet) {
        lastPreview = snippet;
      }
      if (lastChunksReceived === 0) {
        lastChunksReceived = 1;
      }
      if (lastTotalChunks <= 1) {
        lastTotalChunks = Math.max(1, lastChunksReceived + 1);
      }
      if (lastProgressPercent < 92) {
        lastProgressPercent = Math.min(92, Math.max(lastProgressPercent, 12 + aiChunkPackets * 4));
      }
      syncStreamRow('STREAMING');
    },

    onChapterChunkProgress: (update) => {
      if (finalized) return;
      lastTotalChunks = Math.max(1, update.totalChunks || lastTotalChunks);
      const completedCount = (update.chunks || []).filter(
        (c) => c.status === 'completed'
      ).length;
      const activeIndex = Math.max(completedCount, update.chunkIndex || 1);
      lastChunksReceived = Math.min(lastTotalChunks, Math.max(completedCount, activeIndex));

      const cleanText = sanitizeStreamPreview(
        update.accumulatedText || update.textDelta || ''
      );
      if (cleanText) {
        aiChunkPackets += 1;
        lastPreview = cleanText;
      } else {
        lastPreview = `Writing chunk ${update.chunkIndex}/${lastTotalChunks}...`;
      }

      const chunkPct = Math.round((completedCount / lastTotalChunks) * 85);
      const streamingBump = Math.min(10, aiChunkPackets);
      lastProgressPercent = Math.max(
        lastProgressPercent,
        Math.min(95, 8 + chunkPct + streamingBump)
      );
      syncStreamRow('STREAMING');
    },

    onRetryWait: (info) => {
      if (finalized) return;
      const waitSec =
        typeof info.retryAfterMs === 'number'
          ? ` (${Math.max(1, Math.round(info.retryAfterMs / 1000))}s)`
          : '';
      const msg = info.message?.trim() || `Retrying chunk ${info.chunkIndex ?? 1}${waitSec}...`;
      pushRotationNote(msg);
      lastPreview = msg;
      syncStreamRow('STREAMING');
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: currentKey.keyId,
        keyName: currentKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: currentKey.provider,
        modelId: currentKey.modelId,
        operation: options.operation,
        stage: 'RETRY_WAIT',
        status: 'BLOCKED',
        durationMs: Math.max(0, Date.now() - startedAt),
        summary: msg.slice(0, 240),
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },

    onStageProgress: (event, progressPercent, totalStages) => {
      if (finalized) return;
      const resolvedTotal = Math.max(1, totalStages || lastTotalChunks);
      const rawStageNum = event.stage_number || 1;
      const normalizedStageNum =
        options.processScope === 'process_02' && rawStageNum >= 7
          ? rawStageNum - 6
          : rawStageNum;
      lastTotalChunks = resolvedTotal;
      lastChunksReceived = Math.min(
        resolvedTotal,
        Math.max(lastChunksReceived, Math.max(1, normalizedStageNum))
      );
      lastProgressPercent = Math.max(
        lastProgressPercent,
        Math.min(99, Math.max(0, progressPercent ?? 0))
      );
      if (
        aiChunkPackets === 0 ||
        event.status === 'failed' ||
        event.status === 'blocked'
      ) {
        lastPreview = `${event.label}: ${event.detail}`;
      }
      syncStreamRow(event.status === 'failed' ? 'FAILED' : 'STREAMING');

      const effectiveKey = lastSuccessfulKey ?? currentKey;
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: effectiveKey.keyId,
        keyName: effectiveKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: effectiveKey.provider,
        modelId: effectiveKey.modelId,
        operation: options.operation,
        stage: String(event.stage_id || options.stage).toUpperCase(),
        status: event.status === 'blocked' ? 'BLOCKED' : 'RUNNING',
        durationMs: Math.max(1, Date.now() - startedAt),
        summary: `${event.label}: ${event.detail}`,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },

    complete: (params) => {
      if (finalized) return;
      finalized = true;
      const durationMs = Math.max(1, Date.now() - startedAt);
      const effectiveKey = lastSuccessfulKey ?? currentKey;
      pushKeyTrail(effectiveKey.keyName);
      lastChunksReceived = Math.max(1, lastChunksReceived);
      lastTotalChunks = Math.max(lastChunksReceived, lastTotalChunks);
      lastProgressPercent = params.blockedReason ? 95 : (params.progressPercent ?? 100);
      if (params.previewSnippet?.trim()) {
        lastPreview = sanitizeStreamPreview(params.previewSnippet, 190);
      } else if (params.blockedReason) {
        lastPreview = params.blockedReason;
      }

      const rotationHint =
        keyTrail.length > 1
          ? ` (rotated ${keyTrail[0]} → ${keyTrail[keyTrail.length - 1]})`
          : '';
      const baseSummary = params.blockedReason || params.summary;
      const finalSummary =
        rotationHint && !baseSummary.includes('→') && !baseSummary.includes('rotated')
          ? `${baseSummary}${rotationHint}`
          : baseSummary;

      syncStreamRow('COMPLETED');
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: effectiveKey.keyId,
        keyName: effectiveKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: effectiveKey.provider,
        modelId: effectiveKey.modelId,
        ...(params.tokens !== undefined ? { tokens: params.tokens } : {}),
        operation: options.operation,
        stage: options.stage,
        status: params.blockedReason ? 'BLOCKED' : 'PASS',
        durationMs,
        summary: finalSummary,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },

    pauseOrCancel: (kind, reason) => {
      if (finalized) return;
      finalized = true;
      const durationMs = Math.max(1, Date.now() - startedAt);
      const defaultMsg =
        kind === 'paused' ? 'Generation paused by user.' : 'Generation cancelled by user.';
      lastPreview = reason || defaultMsg;
      if (kind === 'cancelled') {
        lastProgressPercent = Math.min(99, lastProgressPercent);
      }
      syncStreamRow('CANCELLED');
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: currentKey.keyId,
        keyName: currentKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: currentKey.provider,
        modelId: currentKey.modelId,
        operation: options.operation,
        stage: options.stage,
        status: 'CANCELLED',
        durationMs,
        summary: reason || defaultMsg,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },

    fail: (errorMessage, failOpts) => {
      if (finalized) return;
      finalized = true;
      const durationMs = Math.max(1, Date.now() - startedAt);
      const isCancelled = Boolean(failOpts?.isCancelled);
      const cleanErr = (errorMessage || 'Generation failed.').slice(0, 240);
      lastPreview = cleanErr;
      lastProgressPercent = isCancelled ? Math.min(99, lastProgressPercent) : 0;

      syncStreamRow(isCancelled ? 'CANCELLED' : 'FAILED', isCancelled ? undefined : cleanErr);
      recordProductionApiProcessResult({
        id: rootApiId,
        processScope: options.processScope,
        keyId: currentKey.keyId,
        keyName: currentKey.keyName,
        ...(keyTrail.length > 0 ? { keyTrail: [...keyTrail] } : {}),
        provider: currentKey.provider,
        modelId: currentKey.modelId,
        operation: options.operation,
        stage: options.stage,
        status: isCancelled ? 'CANCELLED' : 'FAIL',
        durationMs,
        summary: cleanErr,
        ...(rotationNotes.length > 0 ? { details: rotationNotes.join(' · ') } : {}),
      });
    },
  };
}

export function recordChapterValidationTestingLogs(
  project: NovelProject,
  chapterId: string,
  mode: StudioExecutionMode,
  durationMs: number
): void {
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  if (!chapter) return;

  const latestVer = chapter.versions?.[chapter.versions.length - 1];
  const latestPart = chapter.parts?.[chapter.parts.length - 1];
  const continuity = latestVer?.continuity_report ?? latestPart?.continuity_report;
  const quality = latestVer?.quality_report ?? latestPart?.quality_report;
  const recorder = mode === 'mock' ? recordMockTestingResult : recordProductionTestingResult;
  const stamp = Date.now().toString(36);

  if (continuity) {
    const unresolvedCritical = continuity.issues.filter(
      (i) => i.severity === 'CRITICAL' && !i.resolved
    );
    const status =
      continuity.status === 'blocked_critical' || unresolvedCritical.length > 0
        ? 'FAIL'
        : continuity.status === 'needs_revision'
        ? 'WARN'
        : 'PASS';
    recorder({
      id: `${mode.toUpperCase()}_AUTO_CONT_${chapterId}_${stamp}`,
      timestamp: nowIso(),
      testCode: `CONT_CH${chapter.chapter_number}`,
      processScope: 'process_01',
      testName: `Continuity Validation — Ch ${chapter.chapter_number}`,
      category: 'CONTINUITY',
      status,
      durationMs: Math.max(1, durationMs),
      summary:
        unresolvedCritical.length > 0
          ? `${unresolvedCritical.length} unresolved CRITICAL conflict(s) in Chapter ${chapter.chapter_number}.`
          : `Chapter ${chapter.chapter_number} passed continuity validation (${continuity.issues.length} notice(s)).`,
    });
  }

  if (quality && typeof quality.score === 'number') {
    recorder({
      id: `${mode.toUpperCase()}_AUTO_QUAL_${chapterId}_${stamp}`,
      timestamp: nowIso(),
      testCode: `QUAL_CH${chapter.chapter_number}`,
      processScope: 'process_01',
      testName: `Literary Quality Audit — Ch ${chapter.chapter_number}`,
      category: 'QUALITY',
      status: quality.score >= 70 ? 'PASS' : 'WARN',
      durationMs: Math.max(1, durationMs),
      summary: `Chapter ${chapter.chapter_number} quality score: ${quality.score}/100${quality.overall_result ? ` — ${quality.overall_result}` : ''}`,
    });
  }
}

export function recordPartValidationTestingLogs(
  project: NovelProject,
  chapterId: string,
  partNumber: number,
  mode: StudioExecutionMode,
  durationMs: number
): void {
  const chapter = project.chapters.find((c) => c.chapter_id === chapterId);
  const part = chapter?.parts?.find((p) => p.part_number === partNumber);
  if (!chapter || !part) return;

  const recorder = mode === 'mock' ? recordMockTestingResult : recordProductionTestingResult;
  const stamp = Date.now().toString(36);
  const unresolvedCritical = part.continuity_report.issues.filter(
    (i) => i.severity === 'CRITICAL' && !i.resolved
  );

  recorder({
    id: `${mode.toUpperCase()}_AUTO_PT_CONT_${part.part_id}_${stamp}`,
    timestamp: nowIso(),
    testCode: `CONT_CH${chapter.chapter_number}_P${part.part_number}`,
    processScope: 'process_01',
    testName: `Continuity Validation — Ch ${chapter.chapter_number} Part ${part.part_number}`,
    category: 'CONTINUITY',
    status:
      part.continuity_report.status === 'blocked_critical' || unresolvedCritical.length > 0
        ? 'FAIL'
        : part.continuity_report.status === 'needs_revision'
        ? 'WARN'
        : 'PASS',
    durationMs: Math.max(1, durationMs),
    summary:
      unresolvedCritical.length > 0
        ? `${unresolvedCritical.length} unresolved CRITICAL issue(s) in Ch ${chapter.chapter_number} Part ${part.part_number}.`
        : `Ch ${chapter.chapter_number} Part ${part.part_number} continuity passed (${part.continuity_report.issues.length} notice(s)).`,
  });

  if (typeof part.quality_report?.score === 'number') {
    recorder({
      id: `${mode.toUpperCase()}_AUTO_PT_QUAL_${part.part_id}_${stamp}`,
      timestamp: nowIso(),
      testCode: `QUAL_CH${chapter.chapter_number}_P${part.part_number}`,
      processScope: 'process_01',
      testName: `Literary Quality Audit — Ch ${chapter.chapter_number} Part ${part.part_number}`,
      category: 'QUALITY',
      status: part.quality_report.score >= 70 ? 'PASS' : 'WARN',
      durationMs: Math.max(1, durationMs),
      summary: `Ch ${chapter.chapter_number} Part ${part.part_number} quality score: ${part.quality_report.score}/100`,
    });
  }
}

export function recordProcess02ValidationTestingLogs(
  project: NovelProject,
  mode: StudioExecutionMode,
  durationMs: number
): void {
  const checks = evaluateProcess02TestingDiagnostics(project);
  const relevant = checks.filter((chk) =>
    chk.testCode === 'P2_T02' || chk.testCode === 'P2_T03' || chk.testCode === 'P2_T04'
  );
  const recorder = mode === 'mock' ? recordMockTestingResult : recordProductionTestingResult;
  const stamp = Date.now().toString(36);

  for (const chk of relevant) {
    recorder({
      id: `${mode.toUpperCase()}_AUTO_${chk.testCode}_${stamp}`,
      timestamp: nowIso(),
      testCode: chk.testCode,
      processScope: 'process_02',
      testName: chk.testName,
      category: chk.category,
      status: chk.status,
      durationMs: Math.max(1, durationMs),
      summary: chk.summary,
    });
  }
}
