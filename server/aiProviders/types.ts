import type { ModelDefinition } from '../aiModels';
import type { ApiKeyProvider } from '../keyVaultStore';
import type { DnsLookupFn } from '../urlSecurity';

export interface AiContentPart {
  text?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
}

export interface AiGenerationRequest {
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
  responseStartTimeoutMs?: number;
  overallTimeoutMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface AiGenerationUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface AiGenerationResult {
  provider: ApiKeyProvider;
  modelId: string;
  modelDisplayName: string;
  text: string;
  finishReason: string | null;
  usage: AiGenerationUsage;
  latencyMs: number;
}

export interface ProviderAdapterRuntimeOptions {
  apiBaseUrl?: string | null;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookupFn;
  geminiClientFactory?: unknown;
}

export interface AiProviderAdapter {
  readonly provider: ApiKeyProvider;
  generate(
    apiKey: string,
    request: AiGenerationRequest,
    runtimeOptions?: ProviderAdapterRuntimeOptions
  ): Promise<AiGenerationResult>;
}
