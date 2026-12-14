import {
  AiClientError,
  classifyHttpProviderError,
  classifyUnknownProviderError,
  createAbortedRequestError,
  createMissingApiKeyError,
} from '../errors';
import {
  getNativeBridgeActiveOwnerState,
  NativeAiHttp,
  type NativeAiHttpPlugin,
  type NativeAiHttpResponse,
  type NativeAiStreamEvent,
  type NativePluginListenerHandle,
} from '../NativeAiHttpPlugin';
import type { AiProviderId } from '../types';

const SECRET_HEADER_NAMES = new Set([
  'authorization',
  'proxy-authorization',
  'x-api-key',
  'x-goog-api-key',
  'api-key',
  'x-auth-token',
  'x-secret-key',
]);

function stripSecretHeaders(headers: Record<string, string>): Record<string, string> {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers || {})) {
    if (!key) continue;
    if (SECRET_HEADER_NAMES.has(key.trim().toLowerCase())) continue;
    safe[key] = value;
  }
  return safe;
}

const MAX_NATIVE_REQUEST_BODY_BYTES = 16 * 1024 * 1024;
const MAX_NATIVE_HEADER_COUNT = 32;
const MAX_NATIVE_HEADER_NAME_LENGTH = 128;
const MAX_NATIVE_HEADER_VALUE_BYTES = 8 * 1024;
const MAX_NATIVE_HEADER_TOTAL_BYTES = 32 * 1024;
const HEADER_NAME_PATTERN = /^[!#$%&'*+.^_\x60|~0-9A-Za-z-]+$/;
const HEADER_VALUE_CONTROL_PATTERN = /[\u0000-\u0008\u000A-\u001F\u007F]/;

function invalidNativeBridgeRequest(provider: AiProviderId, message: string): never {
  throw new AiClientError({ code: 'INVALID_REQUEST', statusCode: 400, provider, message });
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function validateNativeBridgeRequestShape(params: NativeBridgeRequestParams): void {
  if (params.method !== 'GET' && params.method !== 'POST') {
    invalidNativeBridgeRequest(params.provider, 'Native AI transport supports only GET and POST.');
  }

  const headers = params.headers;
  if (!headers || typeof headers !== 'object' || Array.isArray(headers)) {
    invalidNativeBridgeRequest(params.provider, 'Native AI request headers must be a string map.');
  }

  const headerEntries = Object.entries(headers);
  if (headerEntries.length > MAX_NATIVE_HEADER_COUNT) {
    invalidNativeBridgeRequest(params.provider, 'Native AI request contains too many headers.');
  }

  let totalHeaderBytes = 0;
  for (const [name, value] of headerEntries) {
    if (!name || name.length > MAX_NATIVE_HEADER_NAME_LENGTH || !HEADER_NAME_PATTERN.test(name)) {
      invalidNativeBridgeRequest(params.provider, 'Native AI request contains an invalid header name.');
    }
    if (typeof value !== 'string' || HEADER_VALUE_CONTROL_PATTERN.test(value)) {
      invalidNativeBridgeRequest(params.provider, 'Native AI request contains an invalid header value.');
    }
    const valueBytes = utf8ByteLength(value);
    if (valueBytes > MAX_NATIVE_HEADER_VALUE_BYTES) {
      invalidNativeBridgeRequest(params.provider, 'Native AI request header value exceeds the allowed size.');
    }
    totalHeaderBytes += utf8ByteLength(name) + valueBytes;
    if (totalHeaderBytes > MAX_NATIVE_HEADER_TOTAL_BYTES) {
      invalidNativeBridgeRequest(params.provider, 'Native AI request headers exceed the allowed total size.');
    }
  }

  if (params.bodyJson !== undefined && typeof params.bodyJson !== 'string') {
    invalidNativeBridgeRequest(params.provider, 'Native AI request body must be a JSON string.');
  }
  if (params.bodyJson !== undefined) {
    if (utf8ByteLength(params.bodyJson) > MAX_NATIVE_REQUEST_BODY_BYTES) {
      invalidNativeBridgeRequest(params.provider, 'Native AI request body exceeds the 16 MiB limit.');
    }
    if (params.method === 'GET' && params.bodyJson.length > 0) {
      invalidNativeBridgeRequest(params.provider, 'GET requests must not include a request body.');
    }
    if (params.method === 'POST') {
      try {
        const parsed: unknown = JSON.parse(params.bodyJson);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          invalidNativeBridgeRequest(params.provider, 'POST request body must be a JSON object.');
        }
      } catch (error) {
        if (error instanceof AiClientError) throw error;
        invalidNativeBridgeRequest(params.provider, 'POST request body must be valid JSON.');
      }
    }
  }

  const validateTimeout = (name: string, value: number | undefined, min: number, max: number) => {
    if (value === undefined) return;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      invalidNativeBridgeRequest(
        params.provider,
        name + ' must be an integer between ' + min + ' and ' + max + ' milliseconds.'
      );
    }
  };
  validateTimeout('responseStartTimeoutMs', params.responseStartTimeoutMs, 1_000, 120_000);
  validateTimeout('overallTimeoutMs', params.overallTimeoutMs, 5_000, 300_000);
  validateTimeout('timeoutMs', params.timeoutMs, 1_000, 300_000);

  if (params.requestId.length > 128 || params.keyId.length > 256 || (params.ownerUid?.length ?? 0) > 256) {
    invalidNativeBridgeRequest(params.provider, 'Native AI request identity fields exceed the allowed length.');
  }
}

function assertSafeOutboundUrlForNativeBridge(
  rawUrl: string,
  provider: AiProviderId,
  customBaseUrl?: string | null
): string {
  let parsed: URL;
  try {
    if (
      typeof rawUrl !== 'string' ||
      rawUrl.length > 2048 ||
      rawUrl !== rawUrl.trim() ||
      /[\u0000-\u001F\u007F]/.test(rawUrl)
    ) {
      throw new Error('invalid');
    }
    parsed = new URL(rawUrl);
  } catch {
    throw new AiClientError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      provider,
      message: provider + ' request URL is malformed.',
    });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.hash) {
    throw new AiClientError({
      code: 'INVALID_CUSTOM_URL',
      statusCode: 400,
      provider,
      message: provider + ' native transport requires HTTPS without embedded credentials or fragments.',
    });
  }
  for (const paramName of parsed.searchParams.keys()) {
    const lower = paramName.toLowerCase();
    if (lower.includes('%') || ['key', 'api_key', 'apikey', 'token', 'access_token', 'secret'].includes(lower)) {
      throw new AiClientError({
        code: 'INVALID_REQUEST',
        statusCode: 400,
        provider,
        message: provider + ' native transport must never pass API credentials in query parameters.',
      });
    }
  }

  const port = parsed.port || '443';
  const path = parsed.pathname;
  if (provider === 'OpenAI') {
    let base: URL;
    try { base = new URL(customBaseUrl || 'https://api.openai.com/v1'); }
    catch { throw new AiClientError({ code:'INVALID_CUSTOM_URL', statusCode:400, provider, message:'OpenAI requires a valid HTTPS API Base URL.' }); }
    const basePath = base.pathname.replace(/\/+$/, '');
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash ||
      parsed.host !== base.host || (basePath && parsed.pathname !== basePath && !parsed.pathname.startsWith(basePath + '/'))) {
      throw new AiClientError({ code:'INVALID_CUSTOM_URL', statusCode:400, provider, message:'OpenAI native request must match the configured HTTPS API Base URL.' });
    }
  }
  if (provider === 'Claude' && (parsed.hostname !== 'api.anthropic.com' || port !== '443' || !path.startsWith('/v1/'))) {
    throw new AiClientError({
      code: 'INVALID_CUSTOM_URL',
      statusCode: 400,
      provider,
      message: 'Claude native requests must target the official HTTPS API endpoint.',
    });
  }
  if (provider === 'Gemini') {
    const allowedPaths = new Set([
      '/v1beta/models',
      '/v1beta/models/gemini-4-hydrogen:generateContent',
      '/v1beta/models/gemini-4-hydrogen:streamGenerateContent',
    ]);
    if (parsed.hostname !== 'generativelanguage.googleapis.com' || port !== '443' || !allowedPaths.has(path)) {
      throw new AiClientError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider,
        message: 'Gemini native requests must target the approved HTTPS model endpoints.',
      });
    }
  }
  if (provider === 'Custom') {
    let base: URL;
    try {
      if (!customBaseUrl || customBaseUrl.length > 500 || customBaseUrl !== customBaseUrl.trim()) {
        throw new Error('invalid');
      }
      base = new URL(customBaseUrl);
    } catch {
      throw new AiClientError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider,
        message: 'Custom native requests require a valid saved HTTPS API Base URL.',
      });
    }
    if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash || parsed.host !== base.host) {
      throw new AiClientError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider,
        message: 'Custom native request host must match the saved HTTPS API Base URL.',
      });
    }
    const basePath = base.pathname.replace(/\/+$/, '');
    if (basePath && parsed.pathname !== basePath && !parsed.pathname.startsWith(basePath + '/')) {
      throw new AiClientError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider,
        message: 'Custom native request path is outside the saved API Base URL.',
      });
    }
  }
  return rawUrl;
}
export interface NativeBridgeRequestParams {
  plugin?: NativeAiHttpPlugin;
  provider: AiProviderId;
  requestId: string;
  keyId: string;
  ownerUid?: string;
  expectedOwnerUid?: string;
  url: string;
  method: 'GET' | 'POST';
  headers: Record<string, string>;
  bodyJson?: string;
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  timeoutMs?: number;
  customBaseUrl?: string | null;
  signal?: AbortSignal;
  onResponseStart?: () => void;
}

function validateNativeBridgeContext(params: NativeBridgeRequestParams): {
  plugin: NativeAiHttpPlugin;
  cleanRequestId: string;
  cleanKeyId: string;
  cleanOwnerUid: string;
  safeUrl: string;
  safeHeaders: Record<string, string>;
} {
  const plugin = params.plugin ?? NativeAiHttp;
  const cleanRequestId = typeof params.requestId === 'string' ? params.requestId.trim() : '';
  const cleanKeyId = typeof params.keyId === 'string' ? params.keyId.trim() : '';
  const cleanOwnerUid = typeof params.ownerUid === 'string' ? params.ownerUid.trim() : '';

  if (!cleanKeyId) {
    throw createMissingApiKeyError(params.provider);
  }
  if (!cleanRequestId) {
    throw new AiClientError({
      code: 'INVALID_REQUEST',
      statusCode: 400,
      provider: params.provider,
      message: 'A stable requestId is required for native AI transport.',
    });
  }
  if (!cleanOwnerUid) {
    throw new AiClientError({
      code: 'UNAUTHORIZED',
      statusCode: 401,
      provider: params.provider,
      message: 'Authenticated owner identity (ownerUid) is required for native AI transport.',
    });
  }

  const expectedUid =
    typeof params.expectedOwnerUid === 'string' ? params.expectedOwnerUid.trim() : '';
  if (expectedUid && expectedUid !== cleanOwnerUid) {
    throw new AiClientError({
      code: 'KEY_FORBIDDEN',
      statusCode: 403,
      provider: params.provider,
      message: 'Owner identity mismatch for native AI transport.',
    });
  }

  const activeState = getNativeBridgeActiveOwnerState();
  if (activeState.initialized) {
    if (!activeState.ownerUid) {
      throw new AiClientError({
        code: 'UNAUTHORIZED',
        statusCode: 401,
        provider: params.provider,
        message: 'Native session is signed out; native AI transport is locked.',
      });
    }
    if (activeState.ownerUid !== cleanOwnerUid) {
      throw new AiClientError({
        code: 'KEY_FORBIDDEN',
        statusCode: 403,
        provider: params.provider,
        message: 'Active session owner does not match request ownerUid.',
      });
    }
  }

  validateNativeBridgeRequestShape(params);
  const safeUrl = assertSafeOutboundUrlForNativeBridge(params.url, params.provider, params.customBaseUrl);
  const safeHeaders = stripSecretHeaders(params.headers);

  if (params.signal?.aborted) {
    throw createAbortedRequestError(params.provider);
  }

  return { plugin, cleanRequestId, cleanKeyId, cleanOwnerUid, safeUrl, safeHeaders };
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  name: string
): string | null {
  if (!headers) return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return null;
}

export async function executeNativeBridgeHttpRequest(
  params: NativeBridgeRequestParams
): Promise<NativeAiHttpResponse> {
  const { plugin, cleanRequestId, cleanKeyId, cleanOwnerUid, safeUrl, safeHeaders } =
    validateNativeBridgeContext(params);

  const supportsNativeCancel = typeof plugin?.cancelRequest === 'function';
  let abortListener: (() => void) | undefined;

  try {
    const abortPromise = params.signal
      ? new Promise<never>((_resolve, reject) => {
          abortListener = () => {
            if (supportsNativeCancel) {
              void plugin.cancelRequest({ requestId: cleanRequestId }).catch(() => undefined);
              reject(createAbortedRequestError(params.provider));
            } else {
              reject(
                new AiClientError({
                  code: 'REQUEST_ABORTED',
                  statusCode: 499,
                  provider: params.provider,
                  message: `${params.provider} request aborted in JavaScript, but the native bridge does not support cancelRequest.`,
                })
              );
            }
          };
          params.signal?.addEventListener('abort', abortListener, { once: true });
        })
      : null;

    if (params.signal?.aborted) {
      if (supportsNativeCancel) {
        void plugin.cancelRequest({ requestId: cleanRequestId }).catch(() => undefined);
      }
      throw createAbortedRequestError(params.provider);
    }

    const requestPromise = plugin.executeRequest({
      requestId: cleanRequestId,
      keyId: cleanKeyId,
      ownerUid: cleanOwnerUid,
      provider: params.provider,
      url: safeUrl,
      method: params.method,
      headers: safeHeaders,
      bodyJson: params.bodyJson,
      responseStartTimeoutMs: params.responseStartTimeoutMs,
      overallTimeoutMs: params.overallTimeoutMs,
      timeoutMs: params.timeoutMs,
      customBaseUrl: params.customBaseUrl ?? null,
    });

    if (abortPromise) {
      void requestPromise.catch(() => undefined);
    }

    const response = abortPromise
      ? await Promise.race([requestPromise, abortPromise])
      : await requestPromise;

    params.onResponseStart?.();

    if (response.status < 200 || response.status >= 300) {
      throw classifyHttpProviderError({
        provider: params.provider,
        httpStatus: response.status,
        rawBodyText: response.body || '',
        headers: response.headers,
        retryAfterHeader: getHeaderCaseInsensitive(response.headers, 'retry-after'),
      });
    }

    return response;
  } catch (err) {
    if (err instanceof AiClientError) {
      throw err;
    }
    if (params.signal?.aborted) {
      throw createAbortedRequestError(params.provider);
    }
    throw classifyUnknownProviderError({
      provider: params.provider,
      error: err,
    });
  } finally {
    if (params.signal && abortListener) {
      params.signal.removeEventListener('abort', abortListener);
    }
  }
}

export async function executeNativeBridgeStreamingRequest(
  params: NativeBridgeRequestParams & {
    onSsePayload: (dataPayload: string, eventName?: string) => void;
    nonStreamingUrl?: string;
    nonStreamingBodyJson?: string;
  }
): Promise<{ streamed: boolean; response: NativeAiHttpResponse }> {
  const ctx = validateNativeBridgeContext(params);
  const { plugin, cleanRequestId, cleanKeyId, cleanOwnerUid, safeUrl, safeHeaders } = ctx;

  if (typeof plugin.streamRequest !== 'function' || typeof plugin.addListener !== 'function') {
    const response = await executeNativeBridgeHttpRequest({
      ...params,
      url: params.nonStreamingUrl ?? params.url,
      bodyJson: params.nonStreamingBodyJson ?? params.bodyJson,
    });
    return { streamed: false, response };
  }

  const supportsNativeCancel = typeof plugin.cancelRequest === 'function';
  let abortListener: (() => void) | undefined;
  let listenerHandle: NativePluginListenerHandle | null = null;
  let sseBuffer = '';
  let currentEvent: string | undefined;
  let streamError: AiClientError | null = null;

  const flushSseLines = (textChunk: string, finalFlush = false) => {
    sseBuffer += textChunk;
    let newlineIdx = sseBuffer.indexOf('\n');
    while (newlineIdx !== -1) {
      const line = sseBuffer.slice(0, newlineIdx).replace(/\r$/, '');
      sseBuffer = sseBuffer.slice(newlineIdx + 1);
      if (line === '') {
        currentEvent = undefined;
      } else if (line.startsWith('event:')) {
        currentEvent = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        const payload = line.slice(5).trim();
        if (payload && payload !== '[DONE]') {
          params.onSsePayload(payload, currentEvent);
        }
      }
      newlineIdx = sseBuffer.indexOf('\n');
    }
    if (finalFlush && sseBuffer.trim().startsWith('data:')) {
      const payload = sseBuffer.trim().slice(5).trim();
      if (payload && payload !== '[DONE]') {
        params.onSsePayload(payload, currentEvent);
      }
      sseBuffer = '';
    }
  };

  try {
    listenerHandle = await plugin.addListener('streamEvent', (event: NativeAiStreamEvent) => {
      if (!event || event.requestId !== cleanRequestId) return;
      if (params.signal?.aborted) return;

      if (event.type === 'headers') {
        params.onResponseStart?.();
      } else if (event.type === 'chunk') {
        params.onResponseStart?.();
        if (typeof event.data === 'string' && event.data.length > 0) {
          flushSseLines(event.data, false);
        }
      } else if (event.type === 'error') {
        const status = typeof event.status === 'number' && event.status > 0 ? event.status : 502;
        streamError =
          event.code === 'REQUEST_TIMEOUT'
            ? new AiClientError({
                code: 'REQUEST_TIMEOUT',
                statusCode: 504,
                httpStatus: 504,
                provider: params.provider,
                retryable: true,
                timedOutPhase: event.timedOutPhase ?? (status === 504 ? 'response_start' : undefined),
                message: event.message || `${params.provider} request timed out.`,
              })
            : classifyHttpProviderError({
                provider: params.provider,
                httpStatus: status,
                rawBodyText: event.data || event.message || '',
                headers: event.headers,
                retryAfterHeader: getHeaderCaseInsensitive(event.headers, 'retry-after'),
              });
      }
    });

    const abortPromise = params.signal
      ? new Promise<never>((_resolve, reject) => {
          abortListener = () => {
            if (supportsNativeCancel) {
              void plugin.cancelRequest({ requestId: cleanRequestId }).catch(() => undefined);
            }
            reject(createAbortedRequestError(params.provider));
          };
          params.signal?.addEventListener('abort', abortListener, { once: true });
        })
      : null;

    if (params.signal?.aborted) {
      if (supportsNativeCancel) {
        void plugin.cancelRequest({ requestId: cleanRequestId }).catch(() => undefined);
      }
      throw createAbortedRequestError(params.provider);
    }

    const streamPromise = plugin.streamRequest({
      requestId: cleanRequestId,
      keyId: cleanKeyId,
      ownerUid: cleanOwnerUid,
      provider: params.provider,
      url: safeUrl,
      method: params.method,
      headers: safeHeaders,
      bodyJson: params.bodyJson,
      responseStartTimeoutMs: params.responseStartTimeoutMs,
      overallTimeoutMs: params.overallTimeoutMs,
      timeoutMs: params.timeoutMs,
      customBaseUrl: params.customBaseUrl ?? null,
    });

    if (abortPromise) {
      void streamPromise.catch(() => undefined);
    }

    const response = abortPromise
      ? await Promise.race([streamPromise, abortPromise])
      : await streamPromise;

    flushSseLines('', true);

    if (streamError) {
      throw streamError;
    }

    if (response.status < 200 || response.status >= 300) {
      throw classifyHttpProviderError({
        provider: params.provider,
        httpStatus: response.status,
        rawBodyText: response.body || '',
        headers: response.headers,
        retryAfterHeader: getHeaderCaseInsensitive(response.headers, 'retry-after'),
      });
    }

    return { streamed: true, response };
  } catch (err) {
    if (err instanceof AiClientError) {
      throw err;
    }
    if (params.signal?.aborted) {
      throw createAbortedRequestError(params.provider);
    }
    throw classifyUnknownProviderError({
      provider: params.provider,
      error: err,
    });
  } finally {
    if (params.signal && abortListener) {
      params.signal.removeEventListener('abort', abortListener);
    }
    if (listenerHandle) {
      await listenerHandle.remove().catch(() => undefined);
    }
  }
}

