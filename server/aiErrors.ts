import type { ApiKeyProvider } from './keyVaultStore';

export const MAX_RATE_LIMIT_COOLDOWN_MS = 3_600_000;

export type AiGatewayErrorCode =
  | 'UNAUTHORIZED'
  | 'KEY_FORBIDDEN'
  | 'KEY_NOT_FOUND'
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'EXPIRED_OR_REVOKED_KEY'
  | 'UNSUPPORTED_MODEL'
  | 'INVALID_CUSTOM_URL'
  | 'PROVIDER_RATE_LIMITED'
  | 'INSUFFICIENT_CREDITS'
  | 'PROVIDER_UNAVAILABLE'
  | 'REQUEST_TIMEOUT'
  | 'REQUEST_ABORTED'
  | 'NETWORK_ERROR'
  | 'INVALID_REQUEST'
  | 'INVALID_PROVIDER_RESPONSE'
  | 'VAULT_NOT_CONFIGURED';

export interface GatewayErrorDetails {
  httpStatus: number | null;
  code: AiGatewayErrorCode | string;
  provider?: ApiKeyProvider;
  summary: string;
  possibleCause: string;
  suggestedFix: string;
  rawDetails: string;
}

export class AiGatewayError extends Error {
  readonly code: AiGatewayErrorCode;
  readonly statusCode: number;
  readonly httpStatus?: number;
  readonly provider?: ApiKeyProvider;
  readonly retryable: boolean;
  readonly retryAfterMs?: number;
  readonly retryResetKnown: boolean;
  readonly errorDetails?: GatewayErrorDetails;
  readonly timedOutPhase?: 'response_start' | 'overall';

  constructor(options: {
    code: AiGatewayErrorCode;
    message: string;
    statusCode: number;
    httpStatus?: number;
    provider?: ApiKeyProvider;
    retryable?: boolean;
    retryAfterMs?: number;
    retryResetKnown?: boolean;
    errorDetails?: GatewayErrorDetails;
    timedOutPhase?: 'response_start' | 'overall';
  }) {
    super(scrubSecretsFromText(options.message));
    this.name = 'AiGatewayError';
    this.code = options.code;
    this.statusCode = options.statusCode;
    this.httpStatus = options.httpStatus ?? options.statusCode;
    this.provider = options.provider;
    this.retryable = Boolean(options.retryable);
    if (
      typeof options.retryAfterMs === 'number' &&
      Number.isFinite(options.retryAfterMs) &&
      options.retryAfterMs > 0
    ) {
      this.retryAfterMs = Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.round(options.retryAfterMs));
      this.retryResetKnown = options.retryResetKnown ?? true;
    } else {
      this.retryResetKnown = Boolean(options.retryResetKnown);
    }
    this.errorDetails = options.errorDetails;
    this.timedOutPhase = options.timedOutPhase;
  }
}

function clampCooldownMs(ms: number): number | undefined {
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(MAX_RATE_LIMIT_COOLDOWN_MS, Math.max(100, Math.round(ms)));
}

export function parseDurationStringMs(raw?: string | null): number | undefined {
  if (!raw) return undefined;
  const trimmed = String(raw).trim();
  if (!trimmed) return undefined;

  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    return clampCooldownMs(Number(trimmed) * 1000);
  }

  const tokenRegex = /(\d+(?:\.\d+)?)\s*(ms|h|hr|hrs|m|min|mins|s|sec|secs)/gi;
  let totalMs = 0;
  let matched = false;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(trimmed)) !== null) {
    matched = true;
    const val = Number(match[1]);
    const unit = match[2].toLowerCase();
    if (!Number.isFinite(val)) continue;
    if (unit === 'ms') totalMs += val;
    else if (unit.startsWith('s')) totalMs += val * 1000;
    else if (unit.startsWith('m')) totalMs += val * 60_000;
    else if (unit.startsWith('h')) totalMs += val * 3_600_000;
  }
  return matched ? clampCooldownMs(totalMs) : undefined;
}

export function parseRetryAfterHeaderMs(rawHeader?: string | null): number | undefined {
  if (!rawHeader) return undefined;
  const trimmed = String(rawHeader).trim();
  if (!trimmed) return undefined;
  const numericSeconds = Number(trimmed);
  if (Number.isFinite(numericSeconds) && numericSeconds > 0) {
    return clampCooldownMs(numericSeconds * 1000);
  }
  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    const diffMs = parsedDate - Date.now();
    if (diffMs > 0) {
      return clampCooldownMs(diffMs);
    }
  }
  return parseDurationStringMs(trimmed);
}

function readHeaderCaseInsensitive(
  headers: Headers | Record<string, string | undefined | null> | undefined | null,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  if (typeof (headers as Headers).get === 'function') {
    return (headers as Headers).get(name) ?? (headers as Headers).get(target) ?? undefined;
  }
  for (const [key, value] of Object.entries(headers as Record<string, string | undefined | null>)) {
    if (key.toLowerCase() === target && typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return undefined;
}

export function extractRateLimitResetMs(params: {
  headers?: Headers | Record<string, string | undefined | null> | null;
  retryAfterHeader?: string | null;
  rawBodyText?: string;
  explicitRetryAfterMs?: number;
}): { retryAfterMs?: number; retryResetKnown: boolean } {
  if (
    typeof params.explicitRetryAfterMs === 'number' &&
    Number.isFinite(params.explicitRetryAfterMs) &&
    params.explicitRetryAfterMs > 0
  ) {
    return {
      retryAfterMs: clampCooldownMs(params.explicitRetryAfterMs),
      retryResetKnown: true,
    };
  }

  const retryAfterMsRaw = readHeaderCaseInsensitive(params.headers, 'retry-after-ms');
  if (retryAfterMsRaw) {
    const msVal = Number(retryAfterMsRaw);
    const clamped = Number.isFinite(msVal) && msVal > 0 ? clampCooldownMs(msVal) : undefined;
    if (clamped) return { retryAfterMs: clamped, retryResetKnown: true };
  }

  const retryAfterVal =
    params.retryAfterHeader ?? readHeaderCaseInsensitive(params.headers, 'retry-after');
  const fromRetryAfter = parseRetryAfterHeaderMs(retryAfterVal);
  if (fromRetryAfter) {
    return { retryAfterMs: fromRetryAfter, retryResetKnown: true };
  }

  const resetHeaderCandidates = [
    'x-ratelimit-reset-requests',
    'x-ratelimit-reset-tokens',
    'anthropic-ratelimit-requests-reset',
    'anthropic-ratelimit-tokens-reset',
    'x-ratelimit-reset',
  ];
  for (const headerName of resetHeaderCandidates) {
    const val = readHeaderCaseInsensitive(params.headers, headerName);
    if (!val) continue;
    if (val.includes('T') || val.includes('-')) {
      const ts = Date.parse(val);
      if (Number.isFinite(ts) && ts > Date.now()) {
        const clamped = clampCooldownMs(ts - Date.now());
        if (clamped) return { retryAfterMs: clamped, retryResetKnown: true };
      }
    }
    if (/^\d{10,13}$/.test(val.trim())) {
      const num = Number(val.trim());
      const targetMs = val.trim().length >= 13 ? num : num * 1000;
      if (targetMs > Date.now()) {
        const clamped = clampCooldownMs(targetMs - Date.now());
        if (clamped) return { retryAfterMs: clamped, retryResetKnown: true };
      }
    }
    const parsedDur = parseDurationStringMs(val);
    if (parsedDur) {
      return { retryAfterMs: parsedDur, retryResetKnown: true };
    }
  }

  if (params.rawBodyText) {
    const retryDelayMatch = params.rawBodyText.match(/"retryDelay"\s*:\s*"([^"]+)"/i);
    if (retryDelayMatch?.[1]) {
      const dur = parseDurationStringMs(retryDelayMatch[1]);
      if (dur) return { retryAfterMs: dur, retryResetKnown: true };
    }
    const tryAgainMatch = params.rawBodyText.match(
      /try again in\s+(\d+(?:\.\d+)?\s*(?:ms|h|hr|hrs|m|min|mins|s|sec|secs)(?:\s*\d+(?:\.\d+)?\s*(?:s|sec|secs))?)/i
    );
    if (tryAgainMatch?.[1]) {
      const dur = parseDurationStringMs(tryAgainMatch[1]);
      if (dur) return { retryAfterMs: dur, retryResetKnown: true };
    }
  }

  return { retryAfterMs: undefined, retryResetKnown: false };
}

/**
 * Removes accidental API key substrings, Bearer tokens, or x-api-key values
 * before any error message leaves an adapter or HTTP handler.
 */
export function scrubSecretsFromText(
  input: string,
  extraSecrets: Array<string | undefined | null> = []
): string {
  let out = String(input || '');
  for (const secret of extraSecrets) {
    if (typeof secret === 'string' && secret.trim().length >= 4) {
      const trimmed = secret.trim();
      out = out.split(trimmed).join('[REDACTED_KEY]');
    }
  }
  out = out
    .replace(/Bearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/(x-api-key|api_key|apiKey)\s*[:=]\s*[^\s,;}"']+/gi, '$1=[REDACTED]');
  return out;
}

export function classifyHttpProviderError(params: {
  provider: ApiKeyProvider;
  httpStatus: number;
  rawBodyText: string;
  secretsToScrub?: string[];
  headers?: Headers | Record<string, string | undefined | null> | null;
  retryAfterHeader?: string | null;
  retryAfterMs?: number;
  retryResetKnown?: boolean;
}): AiGatewayError {
  const { provider, httpStatus, rawBodyText, secretsToScrub = [] } = params;
  const scrubbed = scrubSecretsFromText(rawBodyText, secretsToScrub);
  const lower = scrubbed.toLowerCase();

  const rateLimitInfo = extractRateLimitResetMs({
    headers: params.headers,
    retryAfterHeader: params.retryAfterHeader,
    rawBodyText: scrubbed,
    explicitRetryAfterMs: params.retryAfterMs,
  });
  const parsedRetryAfterMs = rateLimitInfo.retryAfterMs;
  const retryResetKnown = params.retryResetKnown ?? rateLimitInfo.retryResetKnown;

  let extractedMessage = '';
  let errorType = '';
  let errorParam = '';
  try {
    const parsed = JSON.parse(scrubbed) as {
      error?: { message?: string; type?: string; code?: string; param?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') {
      extractedMessage = parsed.error;
    } else if (parsed.error && typeof parsed.error === 'object') {
      extractedMessage = parsed.error.message || '';
      errorType = parsed.error.type || parsed.error.code || '';
      errorParam = parsed.error.param || '';
    } else if (parsed.message) {
      extractedMessage = parsed.message;
    }
  } catch {
    // non-JSON response
  }

  const safeContext = scrubSecretsFromText(extractedMessage || scrubbed.slice(0, 240), secretsToScrub);

  if (httpStatus === 401) {
    const isRevokedOrExpired =
      lower.includes('expired') || lower.includes('revoked') || lower.includes('deactivated');
    return new AiGatewayError({
      code: isRevokedOrExpired ? 'EXPIRED_OR_REVOKED_KEY' : 'INVALID_API_KEY',
      statusCode: 401,
      httpStatus: 401,
      provider,
      message: isRevokedOrExpired
        ? `${provider} rejected the API key because it is expired or revoked.`
        : `${provider} rejected the API key as invalid or unauthorized.`,
    });
  }

  if (httpStatus === 403) {
    const isKeyInvalid =
      lower.includes('api_key_invalid') ||
      lower.includes('invalid api key') ||
      lower.includes('authentication');
    return new AiGatewayError({
      code: isKeyInvalid ? 'INVALID_API_KEY' : 'EXPIRED_OR_REVOKED_KEY',
      statusCode: 403,
      httpStatus: 403,
      provider,
      message: `${provider} denied access for this API key or account permissions (HTTP 403).`,
    });
  }

  if (httpStatus === 402 || lower.includes('insufficient_quota') || lower.includes('credit balance') || lower.includes('billing')) {
    return new AiGatewayError({
      code: 'INSUFFICIENT_CREDITS',
      statusCode: 402,
      httpStatus,
      provider,
      message: `${provider} account has insufficient credits or exceeded billing quota.`,
    });
  }

  if (httpStatus === 429 || lower.includes('rate limit') || lower.includes('resource_exhausted') || lower.includes('too many requests')) {
    return new AiGatewayError({
      code: 'PROVIDER_RATE_LIMITED',
      statusCode: 429,
      httpStatus: 429,
      provider,
      retryable: true,
      retryAfterMs: parsedRetryAfterMs,
      retryResetKnown,
      message: `${provider} rate limit exceeded${parsedRetryAfterMs ? ` (Reset in ${Math.ceil(parsedRetryAfterMs / 1000)}s)` : ''}.`,
    });
  }

  if (httpStatus === 404 || lower.includes('model_not_found') || lower.includes('does not exist')) {
    return new AiGatewayError({
      code: 'UNSUPPORTED_MODEL',
      statusCode: 400,
      httpStatus,
      provider,
      errorDetails: {
        httpStatus,
        code: 'UNSUPPORTED_MODEL',
        provider,
        summary: `${provider} returned HTTP ${httpStatus}: ${safeContext || 'Model unavailable or unsupported.'}`,
        possibleCause: `The selected model for ${provider} is invalid or unsupported.`,
        suggestedFix: 'Select a supported model in API Manager and retry.',
        rawDetails: [`Provider: ${provider}`, `HTTP Status: ${httpStatus}`, scrubbed.slice(0, 1200)].join('\n'),
      },
      message: `${provider} reported that the requested model is unavailable or unsupported.`,
    });
  }

  if (httpStatus === 408 || httpStatus === 504) {
    return new AiGatewayError({
      code: 'REQUEST_TIMEOUT',
      statusCode: 504,
      httpStatus,
      provider,
      retryable: true,
      message: `${provider} request timed out before completing.`,
    });
  }

  if (httpStatus >= 500 || httpStatus === 529) {
    return new AiGatewayError({
      code: 'PROVIDER_UNAVAILABLE',
      statusCode: httpStatus === 500 || httpStatus === 502 || httpStatus === 503 ? httpStatus : 503,
      httpStatus,
      provider,
      retryable: true,
      message: `${provider} service is temporarily unavailable (${httpStatus}).`,
    });
  }

  return new AiGatewayError({
    code: 'INVALID_REQUEST',
    statusCode: httpStatus === 400 ? 400 : httpStatus,
    httpStatus,
    provider,
    errorDetails: {
      httpStatus,
      code: 'INVALID_REQUEST',
      provider,
      summary: safeContext
        ? `${provider} returned HTTP ${httpStatus}: ${safeContext}`
        : `${provider} rejected the request with HTTP ${httpStatus}.`,
      possibleCause: 'The request payload, parameters, or model configuration did not match provider requirements.',
      suggestedFix: 'Check the active model, parameters, or input length, then click Retry After Fix.',
      rawDetails: [
        `Provider: ${provider}`,
        `HTTP Status: ${httpStatus}`,
        errorType ? `Type: ${errorType}` : null,
        errorParam ? `Param: ${errorParam}` : null,
        scrubbed.slice(0, 1500),
      ]
        .filter(Boolean)
        .join('\n'),
    },
    message: safeContext
      ? `${provider} rejected the request: ${safeContext}`
      : `${provider} rejected the request (${httpStatus}).`,
  });
}

export function classifyUnknownProviderError(params: {
  provider: ApiKeyProvider;
  error: unknown;
  timedOut?: boolean;
  timedOutPhase?: 'response_start' | 'overall' | null;
  aborted?: boolean;
  secretsToScrub?: string[];
}): AiGatewayError {
  const { provider, error, timedOut, timedOutPhase, aborted, secretsToScrub = [] } = params;
  if (error instanceof AiGatewayError) {
    if (timedOut && !aborted && error.code === 'REQUEST_ABORTED') {
      const resolvedPhase = timedOutPhase ?? error.timedOutPhase ?? undefined;
      return new AiGatewayError({
        code: 'REQUEST_TIMEOUT',
        statusCode: 504,
        httpStatus: 504,
        provider,
        retryable: true,
        timedOutPhase: resolvedPhase,
        message:
          resolvedPhase === 'response_start'
            ? `${provider} did not start responding within ${provider === 'Custom' ? 60 : 10} seconds.`
            : provider === 'Custom' ? 'Custom request timed out after 150 seconds before completion.' : `${provider} request timed out before completion.`,
      });
    }
    return error;
  }

  let structuredMessage = '';
  let structuredCode = '';
  let structuredStatus: number | undefined;
  let structuredTimedOutPhase: 'response_start' | 'overall' | undefined;
  let structuredHeaders: Headers | Record<string, string | undefined | null> | undefined;
  let structuredRetryAfterHeader: string | null | undefined;

  if (error instanceof Error) {
    structuredMessage = error.message;
    const anyErr = error as Error & Record<string, unknown>;
    if (typeof anyErr.code === 'string') structuredCode = anyErr.code;
    const s = anyErr.httpStatus ?? anyErr.statusCode ?? anyErr.status;
    if (typeof s === 'number' && Number.isFinite(s)) structuredStatus = s;
    if (anyErr.timedOutPhase === 'response_start' || anyErr.timedOutPhase === 'overall') {
      structuredTimedOutPhase = anyErr.timedOutPhase;
    }
  } else if (error && typeof error === 'object') {
    const obj = error as Record<string, unknown>;
    if (typeof obj.message === 'string') structuredMessage = obj.message;
    else if (typeof obj.error === 'string') structuredMessage = obj.error;
    if (typeof obj.code === 'string') structuredCode = obj.code;
    const s = obj.httpStatus ?? obj.statusCode ?? obj.status;
    if (typeof s === 'number' && Number.isFinite(s)) structuredStatus = s;
    if (obj.timedOutPhase === 'response_start' || obj.timedOutPhase === 'overall') {
      structuredTimedOutPhase = obj.timedOutPhase;
    }
    if (obj.headers && typeof obj.headers === 'object') {
      structuredHeaders = obj.headers as Record<string, string | undefined | null>;
    }
    if (typeof obj.retryAfter === 'string') structuredRetryAfterHeader = obj.retryAfter;
    if (!structuredMessage) {
      try {
        structuredMessage = JSON.stringify(obj);
      } catch {
        structuredMessage = String(error);
      }
    }
  } else {
    structuredMessage = String(error ?? '');
  }

  const scrubbed = scrubSecretsFromText(structuredMessage, secretsToScrub);
  const lower = scrubbed.toLowerCase();
  const effectivePhase =
    timedOutPhase ??
    structuredTimedOutPhase ??
    (lower.includes('response start') || lower.includes('10s threshold')
      ? 'response_start'
      : (lower.includes('60s overall') || lower.includes('150s overall') || lower.includes('150000ms'))
      ? 'overall'
      : undefined);

  if (aborted || (structuredCode === 'REQUEST_ABORTED' && !timedOut)) {
    return new AiGatewayError({
      code: 'REQUEST_ABORTED',
      statusCode: 499,
      httpStatus: 499,
      provider,
      message: `${provider} request was cancelled.`,
    });
  }

  if (
    timedOut ||
    structuredCode === 'REQUEST_TIMEOUT' ||
    lower.includes('timed out') ||
    lower.includes('timeout')
  ) {
    return new AiGatewayError({
      code: 'REQUEST_TIMEOUT',
      statusCode: 504,
      httpStatus: 504,
      provider,
      retryable: true,
      timedOutPhase: effectivePhase,
      message:
        effectivePhase === 'response_start'
          ? `${provider} did not start responding within ${provider === 'Custom' ? 60 : 10} seconds.`
          : provider === 'Custom' ? 'Custom request timed out after 150 seconds before completion.' : `${provider} request timed out.`,
    });
  }

  if (
    aborted ||
    structuredCode === 'REQUEST_ABORTED' ||
    (error instanceof Error && error.name === 'AbortError') ||
    lower.includes('aborted')
  ) {
    return new AiGatewayError({
      code: 'REQUEST_ABORTED',
      statusCode: 499,
      httpStatus: 499,
      provider,
      message: `${provider} request was cancelled.`,
    });
  }

  if (structuredCode === 'NETWORK_ERROR') {
    return new AiGatewayError({
      code: 'NETWORK_ERROR',
      statusCode: 502,
      provider,
      retryable: true,
      message: scrubbed || `Network error while contacting ${provider}.`,
    });
  }

  if (typeof structuredStatus === 'number' && structuredStatus >= 400) {
    return classifyHttpProviderError({
      provider,
      httpStatus: structuredStatus,
      rawBodyText: scrubbed,
      secretsToScrub,
      headers: structuredHeaders,
      retryAfterHeader: structuredRetryAfterHeader ?? null,
    });
  }

  // Check embedded HTTP status hints from SDK errors (e.g. @google/genai)
  const statusMatch = scrubbed.match(/\b(400|401|402|403|404|408|422|429|500|502|503|504|529)\b/);
  if (
    lower.includes('api_key_invalid') ||
    lower.includes('invalid api key') ||
    lower.includes('incorrect api key') ||
    lower.includes('authentication_error') ||
    lower.includes('unauthorized')
  ) {
    return classifyHttpProviderError({
      provider,
      httpStatus: 401,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }
  if (lower.includes('permission_denied') || lower.includes('revoked') || lower.includes('expired')) {
    return classifyHttpProviderError({
      provider,
      httpStatus: 403,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }
  if (lower.includes('insufficient_quota') || lower.includes('billing') || lower.includes('credit')) {
    return classifyHttpProviderError({
      provider,
      httpStatus: 402,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }
  if (lower.includes('resource_exhausted') || lower.includes('rate limit')) {
    return classifyHttpProviderError({
      provider,
      httpStatus: 429,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }
  if (lower.includes('not_found') || lower.includes('model_not_found')) {
    return classifyHttpProviderError({
      provider,
      httpStatus: 404,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }
  if (statusMatch) {
    const parsedCode = Number(statusMatch[1]);
    return classifyHttpProviderError({
      provider,
      httpStatus: parsedCode,
      rawBodyText: scrubbed,
      secretsToScrub,
    });
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('network') ||
    lower.includes('socket')
  ) {
    return new AiGatewayError({
      code: 'NETWORK_ERROR',
      statusCode: 502,
      provider,
      retryable: true,
      message: `Network error while contacting ${provider}.`,
    });
  }

  return new AiGatewayError({
    code: 'PROVIDER_UNAVAILABLE',
    statusCode: 502,
    provider,
    message: `${provider} request failed: ${scrubbed.slice(0, 200)}`,
  });
}
