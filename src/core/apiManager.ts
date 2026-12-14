import { GEMINI_ONLY_DISPLAY_NAME, GEMINI_ONLY_MODEL_ID } from './ai/models';
import { assignSequentialKeyNames, resolveKeyNameForUi } from './apiKeyNaming';
import { scrubApiKeySecretPatterns } from './apiKeyNaming';

export const API_MANAGER_PROVIDERS = ['OpenAI', 'Gemini', 'Claude', 'Custom'] as const;
export const DEFAULT_OPENAI_API_BASE_URL = 'https://api.openai.com/v1';

export function resolveOpenAiApiBaseUrl(rawUrl?: string | null): string {
  const check = validateCustomBaseUrlInputClient(rawUrl ?? '', { required: false });
  if (!check.valid) throw new Error(check.error);
  return check.value ?? DEFAULT_OPENAI_API_BASE_URL;
}
export type ApiManagerProvider = (typeof API_MANAGER_PROVIDERS)[number];
export type ApiKeyConnectionStatus = 'untested' | 'connected' | 'failed';

export interface PublicApiKeyMetadata {
  keyId: string;
  userId: string;
  provider: ApiManagerProvider;
  maskedApiKey: string;
  label: string;
  keyName?: string;
  providerLabel: string | null;
  apiBaseUrl: string | null;
  createdAt: string;
  updatedAt: string;
  lastTestedAt: string | null;
  connectionStatus: ApiKeyConnectionStatus;
}

export interface ProviderModelDefinition {
  provider: ApiManagerProvider;
  modelId: string;
  displayName: string;
  isDefault?: boolean;
}

export interface ModelDiscoveryResult {
  provider: ApiManagerProvider;
  keyId: string;
  source: 'live' | 'curated_fallback' | 'chat_verified_fallback';
  connectionStatus?: 'connected' | 'failed';
  models: ProviderModelDefinition[];
  discoveredAt: string;
  fallbackReason?: string;
}

export interface ProviderPortalInfo {
  provider: ApiManagerProvider;
  displayName: string;
  officialPortalUrl: string | null;
  portalDomain: string | null;
  customPortalNotice: string | null;
  configSummary: string;
  keyPlaceholder: string;
}

export const PROVIDER_PORTAL_INFO: Record<ApiManagerProvider, ProviderPortalInfo> = {
  OpenAI: {
    provider: 'OpenAI',
    displayName: 'OpenAI',
    officialPortalUrl: 'https://platform.openai.com/api-keys',
    portalDomain: 'platform.openai.com',
    customPortalNotice: null,
    configSummary:
      'Uses the official OpenAI API endpoint. Keys are encrypted on the server with AES-256-GCM and tested via authenticated model discovery.',
    keyPlaceholder: 'Paste OpenAI API key (sk-...)',
  },
  Gemini: {
    provider: 'Gemini',
    displayName: 'Google Gemini',
    officialPortalUrl: 'https://aistudio.google.com/app/apikey',
    portalDomain: 'aistudio.google.com',
    customPortalNotice: null,
    configSummary:
      'Uses Google Gemini API. Keys are encrypted on the server and never stored in browser storage or exposed after saving.',
    keyPlaceholder: 'Paste Gemini API key (AIza...)',
  },
  Claude: {
    provider: 'Claude',
    displayName: 'Anthropic Claude',
    officialPortalUrl: 'https://console.anthropic.com/settings/keys',
    portalDomain: 'console.anthropic.com',
    customPortalNotice: null,
    configSummary:
      'Uses Anthropic Messages & Model Discovery APIs. Keys are encrypted at rest on the backend.',
    keyPlaceholder: 'Paste Claude API key (sk-ant-...)',
  },
  Custom: {
    provider: 'Custom',
    displayName: 'Custom OpenAI-Compatible Provider',
    officialPortalUrl: null,
    portalDomain: null,
    customPortalNotice:
      'Custom providers do not share one official key portal. Generate an API key from your selected OpenAI-compatible provider portal and enter its HTTPS API Base URL below.',
    configSummary:
      'Connect an OpenAI-compatible HTTPS API endpoint (such as OpenRouter, Fireworks, or Together). Private/local network addresses are blocked.',
    keyPlaceholder: 'Paste Custom provider API key',
  },
};

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

const LDH_HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isPrivateOrDisallowedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a === 198 && b === 51 && c === 100) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true;
  return false;
}

function isDisallowedHostnameClient(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.endsWith('.arpa') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata' ||
    lower === 'instance-data'
  ) {
    return true;
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(lower)) {
    const rawParts = lower.split('.');
    // Reject leading-zero octal-ambiguous IPv4 segments such as 0177.0.0.1
    if (rawParts.some((seg) => seg.length > 1 && seg.startsWith('0'))) {
      return true;
    }
    return isPrivateOrDisallowedIpv4(lower);
  }
  if (lower.includes(':')) {
    if (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('::ffff:') ||
      lower.startsWith('::0:') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('ff') ||
      lower.startsWith('2001:db8:') ||
      lower.startsWith('2001:0:') ||
      lower.startsWith('2002:') ||
      lower.startsWith('64:ff9b:')
    ) {
      return true;
    }
    return false;
  }
  if (/^(?:\d+|0x[0-9a-f]+)$/.test(lower) || !lower.includes('.')) {
    return true;
  }
  const labels = lower.split('.');
  if (labels.some((lbl) => !lbl || lbl.startsWith('0x') || !LDH_HOST_LABEL.test(lbl))) {
    return true;
  }
  if (labels.every((lbl) => /^\d+$/.test(lbl) || lbl.startsWith('0x'))) {
    return true;
  }
  return false;
}

export function validateRawApiKeyInputClient(
  rawKey: string
): { valid: true; value: string } | { valid: false; error: string } {
  if (typeof rawKey !== 'string') {
    return { valid: false, error: 'Please paste an API key first.' };
  }
  const trimmed = rawKey.trim();
  if (!trimmed) {
    return { valid: false, error: 'API Key cannot be empty. Paste an API key before clicking Add Key.' };
  }
  if (trimmed.length < 4 || trimmed.length > 2048) {
    return { valid: false, error: 'API Key must be between 4 and 2048 characters.' };
  }
  if (CONTROL_CHAR_REGEX.test(trimmed) || /\s/.test(trimmed)) {
    return { valid: false, error: 'API Key must not contain spaces, line breaks, or control characters.' };
  }
  return { valid: true, value: trimmed };
}

export function validateCustomBaseUrlInputClient(
  rawUrl: string,
  options?: { required?: boolean }
): { valid: true; value: string | null } | { valid: false; error: string } {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed) {
    if (options?.required) {
      return { valid: false, error: 'API Base URL is required for Custom providers (e.g. https://openrouter.ai/api/v1).' };
    }
    return { valid: true, value: null };
  }
  if (trimmed.length > 500 || CONTROL_CHAR_REGEX.test(trimmed)) {
    return { valid: false, error: 'API Base URL is invalid or exceeds 500 characters.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: 'Enter a valid HTTPS URL (e.g. https://openrouter.ai/api/v1).' };
  }

  if (parsed.protocol !== 'https:') {
    return { valid: false, error: 'API Base URL must start with https://.' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: 'API Base URL must not contain embedded username or password credentials.' };
  }
  if (parsed.search || parsed.hash) {
    return { valid: false, error: 'API Base URL must not include query parameters or hash fragments.' };
  }
  if (!parsed.hostname || isDisallowedHostnameClient(parsed.hostname)) {
    return { valid: false, error: 'Localhost, internal, and private network API Base URLs are not allowed.' };
  }

  return { valid: true, value: parsed.toString().replace(/\/+$/, '') };
}

export function validateKeyLabelClient(
  rawLabel: string
): { valid: true; value: string } | { valid: false; error: string } {
  const cleaned = typeof rawLabel === 'string' ? rawLabel.trim().replace(/\s+/g, ' ') : '';
  if (CONTROL_CHAR_REGEX.test(cleaned)) {
    return { valid: false, error: 'Key label contains invalid control characters.' };
  }
  if (cleaned.length > 80) {
    return { valid: false, error: 'Key label must be 80 characters or fewer.' };
  }
  return { valid: true, value: cleaned };
}

export function isSupportedApiManagerProvider(value: unknown): value is ApiManagerProvider {
  return (
    typeof value === 'string' &&
    (API_MANAGER_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Strips any unexpected/secret fields so client state only ever stores a single safe public key metadata object.
 */
export function sanitizePublicApiKeyMetadata(raw: unknown): PublicApiKeyMetadata | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const keyId = typeof rec.keyId === 'string' ? rec.keyId.trim() : '';
  if (!keyId || !isSupportedApiManagerProvider(rec.provider)) {
    return null;
  }
  const status: ApiKeyConnectionStatus =
    rec.connectionStatus === 'connected' || rec.connectionStatus === 'failed'
      ? rec.connectionStatus
      : 'untested';

  const rawKeyName =
    typeof rec.keyName === 'string' && rec.keyName.trim()
      ? scrubApiKeySecretPatterns(rec.keyName.trim())
      : '';

  return {
    keyId,
    userId: typeof rec.userId === 'string' ? rec.userId.trim() : '',
    provider: rec.provider,
    maskedApiKey:
      typeof rec.maskedApiKey === 'string' && rec.maskedApiKey.trim()
        ? rec.maskedApiKey
        : '••••••••',
    label:
      typeof rec.label === 'string' && rec.label.trim()
        ? rec.label.trim()
        : `${rec.provider} Key`,
    ...(rawKeyName && !rawKeyName.includes('[REDACTED') ? { keyName: rawKeyName } : {}),
    providerLabel:
      typeof rec.providerLabel === 'string' && rec.providerLabel.trim()
        ? rec.providerLabel.trim()
        : null,
    apiBaseUrl:
      typeof rec.apiBaseUrl === 'string' && rec.apiBaseUrl.trim()
        ? rec.apiBaseUrl.trim()
        : null,
    createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
    updatedAt: typeof rec.updatedAt === 'string' ? rec.updatedAt : '',
    lastTestedAt:
      typeof rec.lastTestedAt === 'string' && rec.lastTestedAt.trim()
        ? rec.lastTestedAt
        : null,
    connectionStatus: status,
  };
}

/**
 * Strips any unexpected/secret fields so client state only ever stores safe public key metadata.
 */
export function sanitizePublicApiKeyList(raw: unknown): PublicApiKeyMetadata[] {
  if (!Array.isArray(raw)) return [];
  const safeList: PublicApiKeyMetadata[] = [];
  for (const item of raw) {
    const sanitized = sanitizePublicApiKeyMetadata(item);
    if (sanitized) {
      safeList.push(sanitized);
    }
  }
  return safeList;
}

/**
 * Strips any unexpected fields from model discovery responses so secrets/ciphertext cannot cross into client state.
 */
export function sanitizeModelDiscoveryResult(raw: unknown): ModelDiscoveryResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const keyId = typeof rec.keyId === 'string' ? rec.keyId.trim() : '';
  if (!keyId || !isSupportedApiManagerProvider(rec.provider)) return null;
  const rootProvider: ApiManagerProvider = rec.provider;
  if (rec.source !== 'live' && rec.source !== 'curated_fallback' && rec.source !== 'chat_verified_fallback') return null;

  const models: ProviderModelDefinition[] = Array.isArray(rec.models)
    ? rec.models
        .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object' && !Array.isArray(m)))
        .map((m) => {
          const modelId = typeof m.modelId === 'string' ? m.modelId.trim() : '';
          if (!modelId) return null;
          const provider: ApiManagerProvider = isSupportedApiManagerProvider(m.provider)
            ? m.provider
            : rootProvider;
          const def: ProviderModelDefinition = {
            provider,
            modelId,
            displayName:
              typeof m.displayName === 'string' && m.displayName.trim()
                ? m.displayName.trim()
                : modelId,
            ...(m.isDefault === true ? { isDefault: true } : {}),
          };
          return def;
        })
        .filter((m): m is ProviderModelDefinition => m !== null)
    : [];

  const normalizedModels: ProviderModelDefinition[] =
    rootProvider === 'Gemini' && models.length > 0
      ? [
          {
            provider: 'Gemini',
            modelId: GEMINI_ONLY_MODEL_ID,
            displayName: GEMINI_ONLY_DISPLAY_NAME,
            isDefault: true,
          },
        ]
      : models;

  const connectionStatus =
    rec.connectionStatus === 'connected' || rec.connectionStatus === 'failed'
      ? rec.connectionStatus
      : undefined;

  return {
    provider: rootProvider,
    keyId,
    source: rec.source,
    ...(connectionStatus ? { connectionStatus } : {}),
    models: normalizedModels,
    discoveredAt:
      typeof rec.discoveredAt === 'string' && rec.discoveredAt.trim()
        ? rec.discoveredAt
        : new Date().toISOString(),
    ...(typeof rec.fallbackReason === 'string' && rec.fallbackReason.trim()
      ? { fallbackReason: rec.fallbackReason.trim() }
      : {}),
  };
}

export function resolveSelectedKeyForProvider(
  keys: readonly PublicApiKeyMetadata[],
  provider: ApiManagerProvider,
  currentSelectedKeyId: string | null
): PublicApiKeyMetadata | null {
  const providerKeys = keys.filter((k) => k.provider === provider);
  if (providerKeys.length === 0) return null;
  if (currentSelectedKeyId) {
    const existing = providerKeys.find((k) => k.keyId === currentSelectedKeyId);
    if (existing) return existing;
  }
  return providerKeys[0];
}

export interface DiscoveryVerificationSummary {
  verified: boolean;
  tone: 'success' | 'error';
  headline: string;
  detail: string;
  liveModelsCount: number | null;
}

export function summarizeDiscoveryVerification(
  result: ModelDiscoveryResult,
  keyLabel?: string
): DiscoveryVerificationSummary {
  const targetLabel = keyLabel?.trim() || `${result.provider} key`;
  if (result.source === 'live' || (result.source === 'chat_verified_fallback' && result.connectionStatus === 'connected')) {
    const count = Array.isArray(result.models) ? result.models.length : 0;
    return {
      verified: true,
      tone: 'success',
      headline: `Connection verified for ${targetLabel} (${result.provider}).`,
      detail: result.source === 'live'
        ? `Authenticated live provider discovery succeeded and verified ${count} active model(s).`
        : `The configured /chat/completions endpoint was authenticated successfully; /models discovery is unsupported. ${count} compatible fallback model option(s) are available.`,
      liveModelsCount: result.source === 'live' ? count : null,
    };
  }

  return {
    verified: false,
    tone: 'error',
    headline: `Live model availability could not be verified for ${targetLabel} (${result.provider}).`,
    detail:
      result.fallbackReason?.trim() ||
      'Provider connection test failed; fallback catalog entries are not confirmed as accessible with this key.',
    liveModelsCount: null,
  };
}

export function formatConnectionStatusLabel(status: ApiKeyConnectionStatus): {
  label: string;
  tone: 'success' | 'error' | 'neutral';
} {
  if (status === 'connected') {
    return { label: 'Verified', tone: 'success' };
  }
  if (status === 'failed') {
    return { label: 'Failed', tone: 'error' };
  }
  return { label: 'Untested', tone: 'neutral' };
}

const KNOWN_CUSTOM_PROVIDER_KEY_PORTALS: Array<{
  match: RegExp;
  url: string;
}> = [
  { match: /openrouter/i, url: 'https://openrouter.ai/settings/keys' },
  { match: /groq/i, url: 'https://console.groq.com/keys' },
  { match: /fireworks/i, url: 'https://fireworks.ai/account/api-keys' },
  { match: /together/i, url: 'https://api.together.ai/settings/api-keys' },
  { match: /mistral/i, url: 'https://console.mistral.ai/api-keys' },
  { match: /deepseek/i, url: 'https://platform.deepseek.com/api_keys' },
  { match: /perplexity/i, url: 'https://www.perplexity.ai/settings/api' },
  { match: /\bx\.ai\b|grok/i, url: 'https://console.x.ai/' },
];

export function resolveProviderGetKeyUrl(
  provider: ApiManagerProvider,
  options?: {
    customBaseUrl?: string | null;
    customProviderLabel?: string | null;
  }
): string {
  const official = PROVIDER_PORTAL_INFO[provider].officialPortalUrl;
  if (official) {
    return official;
  }

  const baseUrlRaw = options?.customBaseUrl?.trim() || '';
  const labelRaw = options?.customProviderLabel?.trim() || '';

  for (const candidate of KNOWN_CUSTOM_PROVIDER_KEY_PORTALS) {
    if (
      (baseUrlRaw && candidate.match.test(baseUrlRaw)) ||
      (labelRaw && candidate.match.test(labelRaw))
    ) {
      return candidate.url;
    }
  }

  if (baseUrlRaw) {
    const check = validateCustomBaseUrlInputClient(baseUrlRaw, { required: false });
    if (check.valid && check.value) {
      try {
        return new URL(check.value).origin;
      } catch {
        // Fallback below
      }
    }
  }

  return 'https://openrouter.ai/settings/keys';
}

export function parseBatchApiKeysInput(
  rawInput: string
): { valid: true; keys: string[] } | { valid: false; error: string } {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!trimmed) {
    return { valid: true, keys: [] };
  }
  const rawTokens = trimmed
    .split(/[\r\n,;\s]+/)
    .map((token) => token.trim())
    .filter(Boolean);

  const uniqueKeys: string[] = [];
  const seen = new Set<string>();
  for (const token of rawTokens) {
    const check = validateRawApiKeyInputClient(token);
    if (!check.valid) {
      return { valid: false, error: check.error };
    }
    if (!seen.has(check.value)) {
      seen.add(check.value);
      uniqueKeys.push(check.value);
    }
  }

  return { valid: true, keys: uniqueKeys };
}

export function orderKeysForSequentialTesting<T extends PublicApiKeyMetadata>(
  keys: readonly T[]
): Array<T & { keyName: string }> {
  return assignSequentialKeyNames(keys);
}

export interface SequentialKeyTestItemResult {
  key: PublicApiKeyMetadata & { keyName: string };
  keyName: string;
  verified: boolean;
  durationMs: number;
  summaryText: string;
  discovery: ModelDiscoveryResult | null;
}

export interface SequentialKeyTestSummary {
  total: number;
  passed: number;
  failed: number;
  aborted: boolean;
  results: SequentialKeyTestItemResult[];
}

export async function runSequentialKeyConnectionTests(params: {
  keys: readonly PublicApiKeyMetadata[];
  signal?: AbortSignal;
  isSessionActive?: () => boolean;
  discoverModels: (key: PublicApiKeyMetadata & { keyName: string }) => Promise<ModelDiscoveryResult>;
  onKeyStart?: (key: PublicApiKeyMetadata & { keyName: string }, index: number, total: number) => void;
  onKeyComplete?: (item: SequentialKeyTestItemResult, index: number, total: number) => void;
}): Promise<SequentialKeyTestSummary> {
  const ordered = orderKeysForSequentialTesting(params.keys);
  const results: SequentialKeyTestItemResult[] = [];
  let passed = 0;
  let failed = 0;
  let aborted = false;

  for (let idx = 0; idx < ordered.length; idx += 1) {
    if (params.signal?.aborted || (params.isSessionActive && !params.isSessionActive())) {
      aborted = true;
      break;
    }

    const targetKey = ordered[idx];
    const targetKeyName = resolveKeyNameForUi(targetKey);
    params.onKeyStart?.(targetKey, idx, ordered.length);
    const startedAt = Date.now();

    try {
      const discovery = await params.discoverModels(targetKey);
      if (params.signal?.aborted || (params.isSessionActive && !params.isSessionActive())) {
        aborted = true;
        break;
      }

      const summary = summarizeDiscoveryVerification(discovery, targetKeyName);
      const itemResult: SequentialKeyTestItemResult = {
        key: targetKey,
        keyName: targetKeyName,
        verified: summary.verified,
        durationMs: Math.max(1, Date.now() - startedAt),
        summaryText: `${summary.headline} ${summary.detail}`.trim(),
        discovery,
      };
      if (summary.verified) {
        passed += 1;
      } else {
        failed += 1;
      }
      results.push(itemResult);
      params.onKeyComplete?.(itemResult, idx, ordered.length);
    } catch (err) {
      if (
        params.signal?.aborted ||
        (params.isSessionActive && !params.isSessionActive()) ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        aborted = true;
        break;
      }
      const msg = err instanceof Error ? err.message : 'Connection test failed.';
      const itemResult: SequentialKeyTestItemResult = {
        key: targetKey,
        keyName: targetKeyName,
        verified: false,
        durationMs: Math.max(1, Date.now() - startedAt),
        summaryText: msg,
        discovery: null,
      };
      failed += 1;
      results.push(itemResult);
      params.onKeyComplete?.(itemResult, idx, ordered.length);
    }
  }

  return {
    total: ordered.length,
    passed,
    failed,
    aborted,
    results,
  };
}

export interface SaveAllApiKeysResult {
  addedKeys: PublicApiKeyMetadata[];
  updatedKeys: PublicApiKeyMetadata[];
  aborted: boolean;
}

export async function runSaveAllApiKeys(params: {
  existingKeys: readonly PublicApiKeyMetadata[];
  newRawSecrets: readonly string[];
  activeProvider: ApiManagerProvider;
  selectedKeyId: string | null;
  customBaseUrl?: string | null;
  openAiBaseUrl?: string | null;
  customProviderLabel?: string | null;
  isSessionActive?: () => boolean;
  saveNewKey: (rawSecret: string) => Promise<PublicApiKeyMetadata>;
  updateExistingKey: (
    key: PublicApiKeyMetadata & { keyName: string },
    patch: {
      label: string;
      apiBaseUrl?: string | null;
      providerLabel?: string | null;
    }
  ) => Promise<PublicApiKeyMetadata>;
}): Promise<SaveAllApiKeysResult> {
  const orderedExisting = orderKeysForSequentialTesting(params.existingKeys);
  const addedKeys: PublicApiKeyMetadata[] = [];
  const updatedKeys: PublicApiKeyMetadata[] = [];

  for (const rawSecret of params.newRawSecrets) {
    if (params.isSessionActive && !params.isSessionActive()) {
      return { addedKeys, updatedKeys, aborted: true };
    }
    const created = await params.saveNewKey(rawSecret);
    addedKeys.push(created);
  }

  for (const existingKey of orderedExisting) {
    if (params.isSessionActive && !params.isSessionActive()) {
      return { addedKeys, updatedKeys, aborted: true };
    }
    const targetKeyName = resolveKeyNameForUi(existingKey);
    const effectiveLabel = existingKey.keyName || existingKey.label || targetKeyName;
    const shouldApplyCustomPatch =
      existingKey.provider === 'Custom' &&
      params.activeProvider === 'Custom' &&
      Boolean(params.customBaseUrl) &&
      (existingKey.keyId === params.selectedKeyId || !existingKey.apiBaseUrl);
    const shouldApplyOpenAiPatch =
      existingKey.provider === 'OpenAI' && params.activeProvider === 'OpenAI' &&
      params.openAiBaseUrl !== undefined &&
      (existingKey.keyId === params.selectedKeyId || !existingKey.apiBaseUrl);

    const updated = await params.updateExistingKey(existingKey, {
      label: effectiveLabel,
      ...(shouldApplyCustomPatch
        ? { apiBaseUrl: params.customBaseUrl ?? undefined, providerLabel: params.customProviderLabel ?? null }
        : shouldApplyOpenAiPatch ? { apiBaseUrl: params.openAiBaseUrl } : {}),
    });
    updatedKeys.push(updated);
  }

  return {
    addedKeys,
    updatedKeys,
    aborted: false,
  };
}
