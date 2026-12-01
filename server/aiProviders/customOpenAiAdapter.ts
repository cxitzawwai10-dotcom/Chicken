import { AiGatewayError } from '../aiErrors';
import { createPinnedHttpsFetch } from '../pinnedHttpsFetch';
import { resolveSafeCustomProviderTarget } from '../urlSecurity';
import { executeOpenAiCompatibleChat } from './openaiAdapter';
import type {
  AiGenerationRequest,
  AiGenerationResult,
  AiProviderAdapter,
  ProviderAdapterRuntimeOptions,
} from './types';

function resolveChatCompletionsEndpoint(baseUrl: string): string {
  const normalized = baseUrl.replace(/\/+$/, '');
  if (normalized.endsWith('/chat/completions')) {
    return normalized;
  }
  return `${normalized}/chat/completions`;
}

export const customOpenAiAdapter: AiProviderAdapter = {
  provider: 'Custom',
  async generate(
    apiKey: string,
    request: AiGenerationRequest,
    runtimeOptions?: ProviderAdapterRuntimeOptions
  ): Promise<AiGenerationResult> {
    const rawBaseUrl = runtimeOptions?.apiBaseUrl;
    if (!rawBaseUrl || typeof rawBaseUrl !== 'string' || !rawBaseUrl.trim()) {
      throw new AiGatewayError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider: 'Custom',
        message: 'Custom provider requires a valid HTTPS apiBaseUrl.',
      });
    }

    let safeTarget: Awaited<ReturnType<typeof resolveSafeCustomProviderTarget>>;
    try {
      safeTarget = await resolveSafeCustomProviderTarget(
        rawBaseUrl,
        runtimeOptions?.dnsLookup
      );
    } catch (err) {
      throw new AiGatewayError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider: 'Custom',
        message: err instanceof Error ? err.message : 'Invalid Custom provider URL.',
      });
    }

    return executeOpenAiCompatibleChat({
      provider: 'Custom',
      endpointUrl: resolveChatCompletionsEndpoint(safeTarget.url),
      apiKey,
      request,
      // Injected fetches are test-only; production pins the validated DNS result at socket connect.
      fetchImpl: runtimeOptions?.fetchImpl ?? createPinnedHttpsFetch(safeTarget.hostname, safeTarget.addresses),
    });
  },
};
