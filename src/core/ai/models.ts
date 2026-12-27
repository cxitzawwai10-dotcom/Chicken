import { AiClientError } from './errors';
import type { AiProviderId, ModelCapabilities, ModelDefinition } from './types';

const CUSTOM_MODEL_ID_REGEX = /^[a-zA-Z0-9._:/-]{1,120}$/;

export const GEMINI_ONLY_MODEL_ID = 'gemini-4-hydrogen';
export const GEMINI_ONLY_DISPLAY_NAME = 'Gemini 4 Hydrogen';

const RETIRED_OR_DEPRECATED_MODELS = new Set<string>([
  'o4-mini',
  'gpt-4.1',
  'gpt-4.1-mini',
  'gpt-4.1-nano',
  'gpt-4.1-2025-04-14',
  'gpt-4.1-mini-2025-04-14',
  'gpt-4o',
  'gpt-4o-mini',
  'gpt-4o-2024-05-13',
  'gpt-4o-2024-08-06',
  'gpt-4o-2024-11-20',
  'gpt-4o-mini-2024-07-18',
  'gemini-pro',
  'gemini-1.0-pro',
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-2.0-flash',
  'gemini-2.0-flash-lite',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
  'claude-sonnet-4-20250514',
  'claude-opus-4-20250514',
  'claude-3-7-sonnet-20250219',
  'claude-3-5-haiku-20241022',
  'claude-3-5-sonnet-20241022',
  'claude-3-5-sonnet-20240620',
  'claude-3-opus-20240229',
  'claude-3-sonnet-20240229',
  'claude-3-haiku-20240307',
]);

export function isRetiredOrDeprecatedModelId(modelId: string): boolean {
  const normalized = modelId.trim().toLowerCase();
  if (RETIRED_OR_DEPRECATED_MODELS.has(normalized)) {
    return true;
  }
  return (
    normalized.startsWith('gemini-1.') ||
    normalized.startsWith('gemini-2.0') ||
    normalized.startsWith('gpt-4o') ||
    normalized.startsWith('gpt-4.1') ||
    normalized.startsWith('o4-mini') ||
    normalized.startsWith('claude-3-') ||
    normalized.startsWith('claude-sonnet-4-2025') ||
    normalized.startsWith('claude-opus-4-2025')
  );
}

const PROVIDER_MODEL_CATALOG: Record<Exclude<AiProviderId, 'Custom'>, ModelDefinition[]> = {
  OpenAI: [
    {
      provider: 'OpenAI',
      modelId: 'gpt-6.2-sol',
      displayName: 'GPT-6.2 Sol',
      isDefault: true,
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: true,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'OpenAI',
      modelId: 'gpt-6.2-astra',
      displayName: 'GPT-6.2 Astra',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: true,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'OpenAI',
      modelId: 'gpt-6.1-terra',
      displayName: 'GPT-6.1 Terra',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: true,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'OpenAI',
      modelId: 'gpt-6-luna',
      displayName: 'GPT-6 Luna',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: true,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 4096,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'OpenAI',
      modelId: 'gpt-5.4',
      displayName: 'GPT-5.4',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: true,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
  ],
  Gemini: [
    {
      provider: 'Gemini',
      modelId: GEMINI_ONLY_MODEL_ID,
      displayName: GEMINI_ONLY_DISPLAY_NAME,
      isDefault: true,
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: true,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 65536,
      },
    },
  ],
  Claude: [
    {
      provider: 'Claude',
      modelId: 'claude-sonnet-5-5',
      displayName: 'Claude Sonnet 5.5',
      isDefault: true,
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'Claude',
      modelId: 'claude-opus-5-5',
      displayName: 'Claude Opus 5.5',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'Claude',
      modelId: 'claude-haiku-5-5',
      displayName: 'Claude Haiku 5.5',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'Claude',
      modelId: 'claude-fable-5-2',
      displayName: 'Claude Fable 5.2',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: false,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'Claude',
      modelId: 'claude-sonnet-4-6',
      displayName: 'Claude Sonnet 4.6',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
    {
      provider: 'Claude',
      modelId: 'claude-opus-4-6',
      displayName: 'Claude Opus 4.6',
      capabilities: {
        supportsSystemInstruction: true,
        supportsStreaming: true,
        supportsTemperature: true,
        supportsMaxTokens: true,
        usesMaxCompletionTokens: false,
        supportsJsonOutput: true,
        supportsStructuredSchema: true,
        supportsThinkingLevel: false,
        supportsMultimodal: true,
        defaultMaxTokens: 8192,
        maxOutputTokensLimit: 128000,
      },
    },
  ],
};

const DEFAULT_CUSTOM_MODEL: ModelDefinition = {
  provider: 'Custom',
  modelId: 'default-custom-model',
  displayName: 'Custom OpenAI-Compatible Model',
  isDefault: true,
  capabilities: {
    supportsSystemInstruction: true,
    supportsStreaming: true,
    supportsTemperature: true,
    supportsMaxTokens: true,
    usesMaxCompletionTokens: false,
    supportsJsonOutput: true,
    supportsStructuredSchema: false,
    supportsThinkingLevel: false,
    supportsMultimodal: false,
    defaultMaxTokens: 4096,
    maxOutputTokensLimit: 32768,
  },
};

export function normalizeCustomModelIdForSave(value: string | null | undefined): string | null {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed === DEFAULT_CUSTOM_MODEL.modelId || !CUSTOM_MODEL_ID_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function getProviderModelsCatalog(): Record<AiProviderId, ModelDefinition[]> {
  return {
    OpenAI: [...PROVIDER_MODEL_CATALOG.OpenAI],
    Gemini: [...PROVIDER_MODEL_CATALOG.Gemini],
    Claude: [...PROVIDER_MODEL_CATALOG.Claude],
    Custom: [],
  };
}

export function getDefaultModelForProvider(provider: AiProviderId): ModelDefinition {
  if (provider === 'Custom') {
    return DEFAULT_CUSTOM_MODEL;
  }
  const list = PROVIDER_MODEL_CATALOG[provider];
  return list.find((m) => m.isDefault) ?? list[0];
}

export function inferCapabilitiesForDiscoveredModel(
  provider: Exclude<AiProviderId, 'Custom'>,
  modelId: string,
  hints?: { maxOutputTokensLimit?: number | null; supportsTemperature?: boolean }
): ModelCapabilities {
  const curated = PROVIDER_MODEL_CATALOG[provider].find((m) => m.modelId === modelId);
  if (curated) {
    return {
      ...curated.capabilities,
      ...(typeof hints?.maxOutputTokensLimit === 'number' && hints.maxOutputTokensLimit > 0
        ? { maxOutputTokensLimit: hints.maxOutputTokensLimit }
        : {}),
    };
  }

  const lower = modelId.toLowerCase();
  if (provider === 'OpenAI') {
    const isReasoningLine =
      lower.startsWith('gpt-6') ||
      lower.startsWith('gpt-5') ||
      lower.startsWith('o3') ||
      lower.startsWith('o4');
    return {
      supportsSystemInstruction: true,
      supportsStreaming: true,
      supportsTemperature: hints?.supportsTemperature ?? !isReasoningLine,
      supportsMaxTokens: true,
      usesMaxCompletionTokens: isReasoningLine,
      supportsJsonOutput: true,
      supportsStructuredSchema: true,
      supportsThinkingLevel: false,
      supportsMultimodal: true,
      defaultMaxTokens: isReasoningLine ? 8192 : 4096,
      maxOutputTokensLimit:
        typeof hints?.maxOutputTokensLimit === 'number' && hints.maxOutputTokensLimit > 0
          ? hints.maxOutputTokensLimit
          : 128000,
    };
  }

  if (provider === 'Gemini') {
    const isGemini4 = lower.startsWith('gemini-4');
    const isGemini3Or4 = isGemini4 || lower.startsWith('gemini-3');
    return {
      supportsSystemInstruction: true,
      supportsStreaming: true,
      supportsTemperature: hints?.supportsTemperature ?? !isGemini4,
      supportsMaxTokens: true,
      usesMaxCompletionTokens: false,
      supportsJsonOutput: true,
      supportsStructuredSchema: true,
      supportsThinkingLevel: isGemini3Or4,
      supportsMultimodal: true,
      defaultMaxTokens: 8192,
      maxOutputTokensLimit:
        typeof hints?.maxOutputTokensLimit === 'number' && hints.maxOutputTokensLimit > 0
          ? hints.maxOutputTokensLimit
          : 65536,
    };
  }

  const rejectsSampling =
    lower.includes('-5-') || lower.includes('-5.') || lower.includes('fable-5');
  return {
    supportsSystemInstruction: true,
    supportsStreaming: true,
    supportsTemperature: hints?.supportsTemperature ?? !rejectsSampling,
    supportsMaxTokens: true,
    usesMaxCompletionTokens: false,
    supportsJsonOutput: true,
    supportsStructuredSchema: true,
    supportsThinkingLevel: false,
    supportsMultimodal: true,
    defaultMaxTokens: 8192,
    maxOutputTokensLimit:
      typeof hints?.maxOutputTokensLimit === 'number' && hints.maxOutputTokensLimit > 0
        ? hints.maxOutputTokensLimit
        : 128000,
  };
}

export function resolveProviderModel(
  provider: AiProviderId,
  requestedModelId?: string | null,
  discoveredModels?: ModelDefinition[]
): ModelDefinition {
  const trimmed = typeof requestedModelId === 'string' ? requestedModelId.trim() : '';

  if (provider === 'Custom') {
    if (!trimmed || trimmed === DEFAULT_CUSTOM_MODEL.modelId) {
      throw new AiClientError({
        code: 'UNSUPPORTED_MODEL',
        statusCode: 400,
        provider,
        message: 'Custom provider modelId is required. Enter a model ID or run Test Connection to discover available models.',
      });
    }
    if (!CUSTOM_MODEL_ID_REGEX.test(trimmed)) {
      throw new AiClientError({
        code: 'UNSUPPORTED_MODEL',
        statusCode: 400,
        provider,
        message: 'Custom provider modelId contains invalid characters or exceeds 120 characters.',
      });
    }
    const discoveredCustom = discoveredModels?.find(
      (m) => m.provider === 'Custom' && m.modelId === trimmed
    );
    if (discoveredCustom) {
      return discoveredCustom;
    }
    return {
      ...DEFAULT_CUSTOM_MODEL,
      modelId: trimmed,
      displayName: `Custom (${trimmed})`,
    };
  }

  if (!trimmed) {
    return getDefaultModelForProvider(provider);
  }

  if (isRetiredOrDeprecatedModelId(trimmed)) {
    throw new AiClientError({
      code: 'UNSUPPORTED_MODEL',
      statusCode: 400,
      provider,
      message: `Model "${trimmed}" is deprecated or retired and is no longer supported.`,
    });
  }

  const catalog = PROVIDER_MODEL_CATALOG[provider];
  const exact = catalog.find((m) => m.modelId === trimmed);
  if (exact) {
    return exact;
  }

  if (provider === 'Gemini') {
    const crossProviderEntry = Object.entries(PROVIDER_MODEL_CATALOG).find(([otherProvider, models]) =>
      otherProvider !== provider && models.some((m) => m.modelId === trimmed)
    );
    if (crossProviderEntry) {
      throw new AiClientError({
        code: 'UNSUPPORTED_MODEL',
        statusCode: 400,
        provider,
        message: `Model "${trimmed}" belongs to ${crossProviderEntry[0]}, not ${provider}.`,
      });
    }
    throw new AiClientError({
      code: 'UNSUPPORTED_MODEL',
      statusCode: 400,
      provider,
      message: `Gemini provider only supports model "${GEMINI_ONLY_MODEL_ID}". Received "${trimmed}".`,
    });
  }

  const discoveredMatch = discoveredModels?.find(
    (m) => m.provider === provider && m.modelId === trimmed
  );
  if (discoveredMatch) {
    return discoveredMatch;
  }

  const crossProviderEntry = Object.entries(PROVIDER_MODEL_CATALOG).find(([otherProvider, models]) =>
    otherProvider !== provider && models.some((m) => m.modelId === trimmed)
  );
  if (crossProviderEntry) {
    throw new AiClientError({
      code: 'UNSUPPORTED_MODEL',
      statusCode: 400,
      provider,
      message: `Model "${trimmed}" belongs to ${crossProviderEntry[0]}, not ${provider}.`,
    });
  }

  throw new AiClientError({
    code: 'UNSUPPORTED_MODEL',
    statusCode: 400,
    provider,
    message: `Model "${trimmed}" is not supported for provider ${provider}.`,
  });
}

const GOOGLE_SCHEMA_TYPE_MAP: Record<string, string> = {
  STRING: 'string',
  NUMBER: 'number',
  INTEGER: 'integer',
  BOOLEAN: 'boolean',
  ARRAY: 'array',
  OBJECT: 'object',
  NULL: 'null',
};

export function toStandardJsonSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const convertNode = (node: unknown): unknown => {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) return node.map(convertNode);

    const record = node as Record<string, unknown>;
    const out: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(record)) {
      if (key === 'propertyOrdering') continue;
      if (key === 'type' && typeof value === 'string') {
        const mapped = GOOGLE_SCHEMA_TYPE_MAP[value.toUpperCase()];
        out.type = mapped ?? value.toLowerCase();
      } else if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
        const mappedProps: Record<string, unknown> = {};
        for (const [propName, propVal] of Object.entries(value as Record<string, unknown>)) {
          mappedProps[propName] = convertNode(propVal);
        }
        out.properties = mappedProps;
      } else if (key === 'items') {
        out.items = convertNode(value);
      } else {
        out[key] = convertNode(value);
      }
    }

    if (out.type === 'object' && out.additionalProperties === undefined) {
      out.additionalProperties = false;
    }

    return out;
  };

  return convertNode(schema) as Record<string, unknown>;
}

export function isStrictOpenAiSchemaCompatible(schema: Record<string, unknown>): boolean {
  const checkNode = (node: unknown): boolean => {
    if (!node || typeof node !== 'object') return true;
    if (Array.isArray(node)) return node.every(checkNode);
    const record = node as Record<string, unknown>;
    if (record.type === 'object') {
      const props = record.properties as Record<string, unknown> | undefined;
      const req = Array.isArray(record.required) ? (record.required as string[]) : [];
      if (props) {
        const propKeys = Object.keys(props);
        if (propKeys.some((k) => !req.includes(k))) {
          return false;
        }
        if (!Object.values(props).every(checkNode)) {
          return false;
        }
      }
    }
    if (record.items && !checkNode(record.items)) {
      return false;
    }
    return true;
  };

  return checkNode(schema);
}
