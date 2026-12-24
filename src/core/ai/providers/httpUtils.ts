import type { AiContentPart } from '../types';

export const DEFAULT_RESPONSE_START_TIMEOUT_MS = 10_000;
export const DEFAULT_HARD_DEADLINE_MS = 180_000;
export const DEFAULT_OVERALL_REQUEST_TIMEOUT_MS = 60_000;

export interface TimeoutAbortControl {
  signal: AbortSignal;
  didTimeout: () => boolean;
  timedOutPhase: () => 'response_start' | 'overall' | null;
  wasExternallyAborted: () => boolean;
  markResponseStarted: () => void;
  hasResponseStarted: () => boolean;
  cleanup: () => void;
}

export interface TwoPhaseTimeoutOptions {
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  legacyTimeoutMs?: number;
  /** Absolute-duration cap started when the transport is dispatched. */
  hardDeadlineMs?: number;
  externalSignal?: AbortSignal;
  onResponseStart?: () => void;
}

export function createTwoPhaseTimeoutControl(
  options: TwoPhaseTimeoutOptions = {}
): TimeoutAbortControl {
  const controller = new AbortController();
  let timedOut = false;
  let phaseTimedOut: 'response_start' | 'overall' | null = null;
  let externallyAborted = false;
  let responseStarted = false;
  let cleanedUp = false;

  const hardDeadlineMs = options.hardDeadlineMs ?? (options.legacyTimeoutMs === 180_000 ? 180_000 : undefined);
  const boundedHardDeadlineMs = hardDeadlineMs == null ? null : Math.max(10, Math.min(180_000, Math.floor(hardDeadlineMs)));
  let hardDeadlineTimer: ReturnType<typeof setTimeout> | null = boundedHardDeadlineMs === null ? null : setTimeout(() => {
    if (cleanedUp) return;
    timedOut = true;
    phaseTimedOut = 'overall';
    controller.abort(new Error(`Hard deadline timed out after ${boundedHardDeadlineMs}ms`));
  }, boundedHardDeadlineMs);

  const startMs = Math.max(
    10,
    Math.min(
      180_000,
      Math.floor(
        options.responseStartTimeoutMs ??
          options.legacyTimeoutMs ??
          DEFAULT_RESPONSE_START_TIMEOUT_MS
      )
    )
  );
  const overallMs = Math.max(
    10,
    Math.min(
      180_000,
      Math.floor(
        options.overallTimeoutMs ??
          options.legacyTimeoutMs ??
          DEFAULT_OVERALL_REQUEST_TIMEOUT_MS
      )
    )
  );

  let activeTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    if (cleanedUp || responseStarted) return;
    timedOut = true;
    phaseTimedOut = 'response_start';
    controller.abort(new Error(`Response start timed out after ${startMs}ms`));
  }, startMs);

  const onExternalAbort = () => {
    externallyAborted = true;
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    controller.abort(options.externalSignal?.reason ?? new Error('Request aborted'));
  };

  if (options.externalSignal) {
    if (options.externalSignal.aborted) {
      onExternalAbort();
    } else {
      options.externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    timedOutPhase: () => phaseTimedOut,
    wasExternallyAborted: () => externallyAborted,
    hasResponseStarted: () => responseStarted,
    markResponseStarted: () => {
      if (responseStarted || cleanedUp || controller.signal.aborted) return;
      responseStarted = true;
      if (activeTimer) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
      options.onResponseStart?.();
      activeTimer = setTimeout(() => {
        if (cleanedUp) return;
        timedOut = true;
        phaseTimedOut = 'overall';
        controller.abort(new Error(`Overall request timed out after ${overallMs}ms`));
      }, overallMs);
    },
    cleanup: () => {
      cleanedUp = true;
      if (activeTimer) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
      if (hardDeadlineTimer) {
        clearTimeout(hardDeadlineTimer);
        hardDeadlineTimer = null;
      }
      if (options.externalSignal) {
        options.externalSignal.removeEventListener('abort', onExternalAbort);
      }
    },
  };
}

export function createTimeoutAbortControl(
  timeoutMsOrOptions?: number | TwoPhaseTimeoutOptions,
  externalSignal?: AbortSignal
): TimeoutAbortControl {
  if (typeof timeoutMsOrOptions === 'object' && timeoutMsOrOptions !== null) {
    return createTwoPhaseTimeoutControl({
      ...timeoutMsOrOptions,
      externalSignal: timeoutMsOrOptions.externalSignal ?? externalSignal,
    });
  }
  return createTwoPhaseTimeoutControl({
    legacyTimeoutMs: timeoutMsOrOptions,
    externalSignal,
  });
}

export function extractHeaderRecord(headers?: Headers | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers || typeof headers.forEach !== 'function') return out;
  headers.forEach((value, key) => {
    out[key.toLowerCase()] = value;
  });
  return out;
}

export async function readSseStream(
  body: ReadableStream<Uint8Array>,
  onEventData: (dataPayload: string, eventName?: string) => void
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent: string | undefined;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf('\n');
      while (newlineIdx !== -1) {
        const line = buffer.slice(0, newlineIdx).replace(/\r$/, '');
        buffer = buffer.slice(newlineIdx + 1);

        if (line === '') {
          currentEvent = undefined;
        } else if (line.startsWith('event:')) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          const payload = line.slice(5).trim();
          if (payload && payload !== '[DONE]') {
            onEventData(payload, currentEvent);
          }
        }
        newlineIdx = buffer.indexOf('\n');
      }
    }
    if (buffer.trim().startsWith('data:')) {
      const payload = buffer.trim().slice(5).trim();
      if (payload && payload !== '[DONE]') {
        onEventData(payload, currentEvent);
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore if already released
    }
  }
}

export function buildOpenAiChatMessages(params: {
  systemInstruction?: string;
  userPrompt: string;
  contentsParts?: AiContentPart[];
  supportsMultimodal: boolean;
}): Array<{ role: 'system' | 'user'; content: unknown }> {
  const messages: Array<{ role: 'system' | 'user'; content: unknown }> = [];
  if (params.systemInstruction && params.systemInstruction.trim()) {
    messages.push({ role: 'system', content: params.systemInstruction.trim() });
  }

  if (params.contentsParts && params.contentsParts.length > 0) {
    if (params.supportsMultimodal) {
      const contentArray = params.contentsParts
        .map((part) => {
          if (part.inlineData) {
            return {
              type: 'image_url',
              image_url: {
                url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`,
              },
            };
          }
          if (part.text !== undefined) {
            return { type: 'text', text: part.text };
          }
          return null;
        })
        .filter(Boolean);
      if (params.userPrompt.trim()) {
        contentArray.push({ type: 'text', text: params.userPrompt.trim() });
      }
      messages.push({ role: 'user', content: contentArray });
      return messages;
    }

    const textCombined = [
      ...params.contentsParts.map((p) => p.text || '').filter(Boolean),
      params.userPrompt.trim(),
    ]
      .filter(Boolean)
      .join('\n\n');
    messages.push({ role: 'user', content: textCombined });
    return messages;
  }

  messages.push({ role: 'user', content: params.userPrompt });
  return messages;
}

export function resolveCustomChatCompletionsEndpoint(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  if (normalized.endsWith('/chat/completions')) {
    return normalized;
  }
  return `${normalized}/chat/completions`;
}
