import process from 'node:process';
import { DirectAiClient } from '../src/core/ai/DirectAiClient';
import type { PublicApiKeyMetadata } from '../src/core/apiManager';
import type { StudioByokContext } from '../src/core/ai/studioAiClient';
import { createV1ByokGenerateRaw } from '../src/features/storyPipelineV2/v1ByokGenerateRaw';

const HARD_PROVIDER_CALL_CAP = 1;
const MODEL_ID = 'gpt-6-luna';
const DEFAULT_BASE_URL = 'https://freemodel.in/v1';
const SMOKE_PROMPT = 'Reply with a short confirmation that the Stage 1 V1 BYOK live smoke request succeeded.';

function safeErrorMessage(error: unknown, apiKey: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const redacted = apiKey ? message.split(apiKey).join('[REDACTED]') : message;
  return redacted
    .replace(/Bearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .slice(0, 500);
}

async function main(): Promise<void> {
  const startedAt = Date.now();
  const apiKey = process.env.FREEMODEL_API_KEY?.trim() ?? '';
  const baseUrl = process.env.FREEMODEL_BASE_URL?.trim() || DEFAULT_BASE_URL;
  let providerCallCount = 0;
  let httpStatus: number | null = null;
  let rawText = '';
  let success = false;
  let errorMessage: string | null = null;

  try {
    if (!apiKey) throw new Error('FREEMODEL_API_KEY is not configured.');

    const parsedBaseUrl = new URL(baseUrl);
    if (parsedBaseUrl.protocol !== 'https:') {
      throw new Error('FREEMODEL_BASE_URL must use HTTPS.');
    }
    const normalizedBaseUrl = parsedBaseUrl.toString().replace(/\/+$/, '');

    const guardedFetch: typeof fetch = async (input, init) => {
      if (providerCallCount >= HARD_PROVIDER_CALL_CAP) {
        throw new Error('HARD_CAP_REFUSED: provider request limit reached before network dispatch.');
      }
      providerCallCount += 1;
      const response = await fetch(input, init);
      httpStatus = response.status;
      return response;
    };

    const now = new Date().toISOString();
    const keyId = 'v1-byok-s1-smoke';
    const keyMetadata: PublicApiKeyMetadata = {
      keyId,
      userId: 'v1-byok-s1-smoke',
      provider: 'Custom',
      maskedApiKey: '••••••••',
      label: 'FreeModel one-call smoke',
      providerLabel: 'FreeModel',
      apiBaseUrl: normalizedBaseUrl,
      createdAt: now,
      updatedAt: now,
      lastTestedAt: null,
      connectionStatus: 'untested',
    };
    const byok: StudioByokContext = {
      keyId,
      ownerUid: 'v1-byok-s1-smoke',
      providerId: 'Custom',
      modelId: MODEL_ID,
      apiBaseUrl: normalizedBaseUrl,
      poolKeys: [keyMetadata],
      publishToGlobalStore: false,
      s1S5Policy: true,
      s1S5Stage: 1,
    };
    const runtime = {
      transportMode: 'direct_fetch' as const,
      ephemeralApiKey: apiKey,
      apiBaseUrl: normalizedBaseUrl,
      fetchImpl: guardedFetch,
    };

    const generateRaw = createV1ByokGenerateRaw(byok, new DirectAiClient(), runtime);
    rawText = await generateRaw(SMOKE_PROMPT);
    success = providerCallCount === 1
      && httpStatus !== null
      && httpStatus >= 200
      && httpStatus < 300
      && rawText.trim().length > 0;
    if (!success) throw new Error('V1 BYOK smoke did not return a non-empty successful HTTP response.');
  } catch (error) {
    errorMessage = safeErrorMessage(error, apiKey);
  }

  console.log(JSON.stringify({
    httpStatus,
    success,
    durationMs: Date.now() - startedAt,
    rawTextLength: rawText.length,
    ...(errorMessage ? { error: errorMessage } : {}),
  }));

  if (!success) process.exitCode = 1;
}

if (import.meta.main) void main();
