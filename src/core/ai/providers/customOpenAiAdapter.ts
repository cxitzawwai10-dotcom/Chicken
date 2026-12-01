import { validateCustomBaseUrlInputClient } from '../../apiManager';
import { AiClientError } from '../errors';
import type {
  AiGenerationResult,
  ClientProviderExecutionRequest,
  DirectAiProviderAdapter,
} from '../types';
import { resolveCustomChatCompletionsEndpoint } from './httpUtils';
import { executeOpenAiCompatibleChat, type OpenAiDirectRuntime } from './openaiAdapter';

export const customOpenAiClientAdapter: DirectAiProviderAdapter = {
  provider: 'Custom',
  async generate(
    request: ClientProviderExecutionRequest,
    runtime: OpenAiDirectRuntime
  ): Promise<AiGenerationResult> {
    const rawBaseUrl = runtime.apiBaseUrl;
    const urlCheck = validateCustomBaseUrlInputClient(rawBaseUrl || '', { required: true });
    if (!urlCheck.valid || !urlCheck.value) {
      throw new AiClientError({
        code: 'INVALID_CUSTOM_URL',
        statusCode: 400,
        provider: 'Custom',
        message: !urlCheck.valid ? urlCheck.error : 'Custom provider requires a valid HTTPS apiBaseUrl.',
      });
    }

    return executeOpenAiCompatibleChat({
      provider: 'Custom',
      endpointUrl: resolveCustomChatCompletionsEndpoint(urlCheck.value),
      request,
      runtime: {
        ...runtime,
        apiBaseUrl: urlCheck.value,
      },
    });
  },
};
