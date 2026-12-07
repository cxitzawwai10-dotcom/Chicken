import type { ApiKeyConnectionStatus, ApiManagerProvider } from '../apiManager';

export type AiProviderId = ApiManagerProvider;

export interface ModelCapabilities {
  supportsSystemInstruction: boolean;
  supportsStreaming: boolean;
  supportsTemperature: boolean;
  supportsMaxTokens: boolean;
  usesMaxCompletionTokens: boolean;
  supportsJsonOutput: boolean;
  supportsStructuredSchema: boolean;
  supportsThinkingLevel: boolean;
  supportsMultimodal: boolean;
  defaultMaxTokens: number;
  maxOutputTokensLimit: number;
}

export interface ModelDefinition {
  provider: AiProviderId;
  modelId: string;
  displayName: string;
  isDefault?: boolean;
  capabilities: ModelCapabilities;
}

export interface AiContentPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface AiGenerationUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface WorkflowErrorDetails {
  httpStatus: number | null;
  code: AiClientErrorCode | string;
  provider?: AiProviderId;
  summary: string;
  possibleCause: string;
  suggestedFix: string;
  rawDetails: string;
}

export interface AiGenerationResult {
  provider: AiProviderId;
  modelId: string;
  modelDisplayName: string;
  text: string;
  finishReason: string | null;
  usage: AiGenerationUsage;
  latencyMs: number;
  keyId?: string;
  keyName?: string;
  requestId?: string;
  attemptId?: number;
}

export type AiClientErrorCode =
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

export interface ActiveAiSelection {
  userId: string;
  keyId: string;
  provider: AiProviderId;
  modelId: string;
  label: string;
  keyName?: string;
  maskedApiKey: string;
  apiBaseUrl: string | null;
  connectionStatus: ApiKeyConnectionStatus;
  updatedAt: string;
}

export interface ClientGenerationExecutionContext {
  keyId: string;
  keyName?: string | null;
  ownerUid?: string;
  provider?: AiProviderId;
  modelId?: string | null;
  apiBaseUrl?: string | null;
  requestId?: string;
  signal?: AbortSignal;
  /** Optional discovered models list for custom/newly released model validation. */
  discoveredModels?: ModelDefinition[];
  /** When true, avoids mutating persistent Vault key status during workflow rotation/401/403 skips. */
  preserveVaultStatus?: boolean;
}

export interface ClientProviderExecutionRequest {
  requestId: string;
  keyId: string;
  ownerUid?: string;
  model: ModelDefinition;
  systemInstruction?: string;
  userPrompt: string;
  contentsParts?: AiContentPart[];
  temperature?: number;
  maxTokens?: number;
  responseFormat?: 'text' | 'json';
  responseSchema?: Record<string, unknown>;
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  stream?: boolean;
  onChunk?: (textDelta: string) => void;
  onResponseStart?: () => void;
  /** Phase 1 timeout waiting for response headers or first stream chunk (default 10,000ms). */
  responseStartTimeoutMs?: number;
  /** Phase 2 overall timeout measured after response begins (default 60,000ms). */
  overallTimeoutMs?: number;
  /** Optional legacy single timeout override (used primarily in unit tests). */
  timeoutMs?: number;
  signal?: AbortSignal;
  preserveVaultStatus?: boolean;
}

export type DirectAiTransportMode = 'auto' | 'native' | 'direct_fetch' | 'web_gateway';

export interface DirectAiTransportRuntime {
  mode: DirectAiTransportMode;
  apiBaseUrl?: string | null;
  /**
   * Used ONLY for in-memory tests or explicit direct-fetch execution when provided.
   * On Android native runtime, raw secrets never cross into JS and NativeAiHttpPlugin
   * resolves the secret natively from Android Keystore using `keyId`.
   */
  ephemeralApiKey?: string;
  fetchImpl?: typeof fetch;
  referenceImageResolver?: (imageUrl: string) => Promise<{ mimeType: string; base64Data: string } | null>;
}

export interface DirectAiProviderAdapter {
  readonly provider: AiProviderId;
  generate(
    request: ClientProviderExecutionRequest,
    runtime: DirectAiTransportRuntime
  ): Promise<AiGenerationResult>;
}
