import test from 'node:test';
import assert from 'node:assert/strict';
import type express from 'express';
import { AiGatewayError } from './aiErrors';
import {
  createGatewayPipelineGenerators,
  extractGatewayContextFromRequest,
  parseValidatedProviderId,
  sendMissingApiKeyError,
  sendStudioAiError,
} from './studioAiWorkflow';

function makeMockRequest(params: {
  uid?: string;
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
}): express.Request {
  return {
    authUser: params.uid ? ({ uid: params.uid } as express.Request['authUser']) : undefined,
    body: params.body ?? {},
    headers: params.headers ?? {},
  } as unknown as express.Request;
}

test('parseValidatedProviderId normalizes valid providers and rejects unknown ones', () => {
  assert.deepEqual(parseValidatedProviderId(undefined), {});
  assert.deepEqual(parseValidatedProviderId(''), {});
  assert.deepEqual(parseValidatedProviderId('openai'), { provider: 'OpenAI' });
  assert.deepEqual(parseValidatedProviderId('GEMINI'), { provider: 'Gemini' });
  assert.deepEqual(parseValidatedProviderId('claude'), { provider: 'Claude' });
  assert.deepEqual(parseValidatedProviderId('Custom'), { provider: 'Custom' });

  const invalid = parseValidatedProviderId('UnknownProvider');
  assert.equal(invalid.provider, undefined);
  assert.ok(invalid.error?.includes('Unsupported providerId'));

  const nonString = parseValidatedProviderId(123);
  assert.equal(nonString.error, 'providerId must be a string.');
});

test('extractGatewayContextFromRequest validates providerId, keyId, and modelId from body or headers', () => {
  const controller = new AbortController();

  // Unauthenticated
  assert.deepEqual(
    extractGatewayContextFromRequest(makeMockRequest({ body: { keyId: 'k1', providerId: 'OpenAI' } })),
    { context: null }
  );

  // Body extraction with case normalization
  const bodyCtx = extractGatewayContextFromRequest(
    makeMockRequest({
      uid: 'u_1',
      body: { keyId: 'key_abc_1', providerId: 'claude', modelId: 'claude-sonnet-4-20250514' },
    }),
    controller.signal
  );
  assert.equal(bodyCtx.validationError, undefined);
  assert.equal(bodyCtx.context?.userId, 'u_1');
  assert.equal(bodyCtx.context?.keyId, 'key_abc_1');
  assert.equal(bodyCtx.context?.provider, 'Claude');
  assert.equal(bodyCtx.context?.modelId, 'claude-sonnet-4-20250514');
  assert.equal(bodyCtx.context?.signal, controller.signal);

  // Header fallback extraction
  const hdrCtx = extractGatewayContextFromRequest(
    makeMockRequest({
      uid: 'u_2',
      headers: {
        'x-ai-key-id': 'key_hdr_2',
        'x-ai-provider-id': 'OpenAI',
        'x-ai-model-id': 'gpt-4o-mini',
      },
    })
  );
  assert.equal(hdrCtx.validationError, undefined);
  assert.equal(hdrCtx.context?.keyId, 'key_hdr_2');
  assert.equal(hdrCtx.context?.provider, 'OpenAI');
  assert.equal(hdrCtx.context?.modelId, 'gpt-4o-mini');

  // Invalid providerId rejected even without keyId
  const badProvider = extractGatewayContextFromRequest(
    makeMockRequest({
      uid: 'u_1',
      body: { keyId: 'key_1', providerId: 'BadLLM' },
    })
  );
  assert.equal(badProvider.context, null);
  assert.ok(badProvider.validationError?.includes('Unsupported providerId'));

  // Malformed keyId rejected
  const badKeyId = extractGatewayContextFromRequest(
    makeMockRequest({
      uid: 'u_1',
      body: { keyId: 'invalid key! with spaces', providerId: 'Gemini' },
    })
  );
  assert.equal(badKeyId.context, null);
  assert.equal(badKeyId.validationError, 'Invalid keyId format.');

  // Missing keyId returns context: null without validationError (allows downstream MISSING_API_KEY)
  const missingKey = extractGatewayContextFromRequest(
    makeMockRequest({ uid: 'u_1', body: { providerId: 'Gemini' } })
  );
  assert.equal(missingKey.context, null);
  assert.equal(missingKey.validationError, undefined);
});

test('sendMissingApiKeyError emits structured 400 MISSING_API_KEY payload', () => {
  let statusCode = 0;
  let jsonBody: Record<string, unknown> = {};

  const mockRes = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      jsonBody = payload;
      return this;
    },
  } as unknown as express.Response;

  sendMissingApiKeyError(mockRes, 'Gemini', { extraFlag: true });
  assert.equal(statusCode, 400);
  assert.equal(jsonBody.code, 'MISSING_API_KEY');
  assert.equal(jsonBody.provider, 'Gemini');
  assert.equal(jsonBody.retryable, false);
  assert.equal(jsonBody.extraFlag, true);
  assert.ok(String(jsonBody.error).includes('API Manager'));
});

test('createGatewayPipelineGenerators exposes all 11 Studio V5 pipeline generators', () => {
  const controller = new AbortController();
  const generators = createGatewayPipelineGenerators(
    { userId: 'u_1', keyId: 'k_1', provider: 'OpenAI', modelId: 'gpt-4o-mini' },
    controller.signal
  );

  assert.equal(typeof generators.generateStoryIdeas, 'function');
  assert.equal(typeof generators.interpretStoryInput, 'function');
  assert.equal(typeof generators.generateStoryConcept, 'function');
  assert.equal(typeof generators.generateFullStoryBlueprint, 'function');
  assert.equal(typeof generators.regenerateBlueprintSection, 'function');
  assert.equal(typeof generators.regenerateChapterOutline, 'function');
  assert.equal(typeof generators.generateSingleChapterStreamed, 'function');
  assert.equal(typeof generators.buildStoryArchitecture, 'function');
  assert.equal(typeof generators.generateNovelPartWithValidation, 'function');
  assert.equal(typeof generators.convertChapterToScenes, 'function');
  assert.equal(typeof generators.generateShotsForScene, 'function');
});

test('sendStudioAiError sets Retry-After HTTP header and retryAfterMs payload on 429', () => {
  let statusCode = 0;
  let jsonBody: Record<string, unknown> = {};
  const headers: Record<string, string> = {};

  const mockRes = {
    setHeader(name: string, val: string) {
      headers[name] = val;
    },
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, unknown>) {
      jsonBody = payload;
      return this;
    },
  } as unknown as express.Response;

  const err = new AiGatewayError({
    code: 'PROVIDER_RATE_LIMITED',
    statusCode: 429,
    provider: 'Gemini',
    retryable: true,
    retryAfterMs: 4200,
    message: 'Too many requests',
  });

  sendStudioAiError(mockRes, err, 'Fallback');
  assert.equal(statusCode, 429);
  assert.equal(headers['Retry-After'], '5');
  assert.equal(jsonBody.code, 'PROVIDER_RATE_LIMITED');
  assert.equal(jsonBody.retryAfterMs, 4200);
  assert.equal(jsonBody.retryable, true);
});
