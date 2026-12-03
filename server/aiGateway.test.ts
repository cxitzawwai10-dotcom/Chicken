import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import express from 'express';
import type { VerifiedAuthToken } from './authMiddleware';
import { createAiGatewayRouter } from './aiGatewayRouter';
import { executeGatewayGeneration, type GatewayRuntimeOverrides } from './aiGateway';
import { clearDiscoveredModelsCache } from './aiModelDiscovery';
import { AiGatewayError } from './aiErrors';
import { createRequireAuth } from './authMiddleware';
import { createKeyVaultRouter } from './keyVaultRouter';
import { configureKeyVaultStorageDir, getApiKeyAccessForUser } from './keyVaultStore';
import { createGatewayPipelineGenerators } from './studioAiWorkflow';
import {
  createEmptyProject,
  approveCompleteNovelTransaction,
} from '../src/core/studioEngine';
import { approveStoryBlueprintTransaction } from '../src/core/blueprintEngine';
import { approveSingleChapterTransaction } from '../src/core/chapterGenerationEngine';
import {
  runCinematicProductionPipeline,
  runNovelCreationPipeline,
  runSingleChapterPipeline,
} from '../src/core/autoPipeline';
import type { GeminiClientFactory } from './aiProviders/geminiAdapter';

const TEST_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

function makeDecodedToken(uid: string, email: string): VerifiedAuthToken {
  return {
    uid,
    email,
    name: uid,
    picture: '',
    email_verified: true,
    aud: 'test-project',
    auth_time: 1700000000,
    exp: 1900000000,
    firebase: { identities: {}, sign_in_provider: 'password' },
    iat: 1700000000,
    iss: 'https://securetoken.google.com/test-project',
    sub: uid,
  };
}

async function setupGatewayTestHarness(overrides?: GatewayRuntimeOverrides) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cinematic-gateway-test-'));
  configureKeyVaultStorageDir(tempDir);

  const requireAuth = createRequireAuth(async (token) => {
    if (token === 'token_alice') return makeDecodedToken('uid_alice', 'alice@example.com');
    if (token === 'token_bob') return makeDecodedToken('uid_bob', 'bob@example.com');
    throw new Error('Invalid token');
  });

  const app = express();
  app.use(
    '/api/keys',
    createKeyVaultRouter({
      requireAuthMiddleware: requireAuth,
      masterKeyOverride: TEST_MASTER_KEY,
      writeRateLimitMax: 100,
      readRateLimitMax: 100,
    })
  );
  app.use(
    '/api/ai',
    createAiGatewayRouter({
      requireAuthMiddleware: requireAuth,
      runtimeOverrides: {
        masterKeyOverride: TEST_MASTER_KEY,
        ...overrides,
      },
      generateRateLimitMax: 100,
    })
  );

  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const createKey = async (
    token: string,
    payload: { provider: string; apiKey: string; label: string; apiBaseUrl?: string }
  ) => {
    const res = await fetch(`${baseUrl}/api/keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 201);
    return (await res.json()) as { key: { keyId: string; provider: string } };
  };

  return {
    baseUrl,
    tempDir,
    createKey,
    close: async () => {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

test('GET /api/ai/models and POST /api/ai/generate enforce Firebase auth', async () => {
  const ctx = await setupGatewayTestHarness();
  try {
    const unauthModels = await fetch(`${ctx.baseUrl}/api/ai/models`);
    assert.equal(unauthModels.status, 401);

    const unauthGen = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keyId: 'KEY_1', prompt: 'Hello' }),
    });
    assert.equal(unauthGen.status, 401);

    const authModels = await fetch(`${ctx.baseUrl}/api/ai/models`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(authModels.status, 200);
    const catalogJson = (await authModels.json()) as {
      providers: Record<string, Array<{ modelId: string; displayName: string }>>;
    };
    assert.ok(Array.isArray(catalogJson.providers.OpenAI));
    assert.ok(Array.isArray(catalogJson.providers.Gemini));
    assert.ok(Array.isArray(catalogJson.providers.Claude));
    assert.ok(Array.isArray(catalogJson.providers.Custom));
  } finally {
    await ctx.close();
  }
});

test('AI Gateway enforces strict key ownership, provider/model compatibility, decrypts in backend only, and never exposes secrets', async () => {
  const aliceOpenAiSecret = 'sk-alice-gateway-secret-1111';
  const aliceClaudeSecret = 'sk-ant-alice-gateway-secret-2222';
  const aliceGeminiSecret = 'AIzaSyAliceGatewaySecret3333';
  const aliceCustomSecret = 'custom-alice-secret-4444';

  const capturedLogs: string[] = [];
  const origLog = console.log;
  const origError = console.error;
  console.log = (...args: unknown[]) => capturedLogs.push(args.map(String).join(' '));
  console.error = (...args: unknown[]) => capturedLogs.push(args.map(String).join(' '));

  const mockGeminiFactory: GeminiClientFactory = (apiKey) => ({
    models: {
      async generateContent() {
        assert.equal(apiKey, aliceGeminiSecret);
        return {
          text: 'Gemini mocked gateway reply',
          candidates: [{ finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 5, totalTokenCount: 10 },
        } as never;
      },
      async generateContentStream() {
        throw new Error('Not used in this test');
      },
    },
  });

  const mockFetch: typeof fetch = async (url, init) => {
    const endpoint = String(url);
    const headers = (init?.headers as Record<string, string>) ?? {};
    if (endpoint.includes('api.openai.com')) {
      assert.equal(headers.Authorization, `Bearer ${aliceOpenAiSecret}`);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'OpenAI mocked gateway reply' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 6, completion_tokens: 4, total_tokens: 10 },
        }),
        { status: 200 }
      );
    }
    if (endpoint.includes('api.anthropic.com')) {
      assert.equal(headers['x-api-key'], aliceClaudeSecret);
      return new Response(
        JSON.stringify({
          content: [{ type: 'text', text: 'Claude mocked gateway reply' }],
          stop_reason: 'end_turn',
          usage: { input_tokens: 7, output_tokens: 5 },
        }),
        { status: 200 }
      );
    }
    if (endpoint.includes('custom-llm.example.com')) {
      assert.equal(headers.Authorization, `Bearer ${aliceCustomSecret}`);
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Custom mocked gateway reply' }, finish_reason: 'stop' }],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected outbound fetch to ${endpoint}`);
  };

  const ctx = await setupGatewayTestHarness({
    fetchImpl: mockFetch,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    geminiClientFactory: mockGeminiFactory,
  });

  try {
    const openAiCreated = await ctx.createKey('token_alice', {
      provider: 'OpenAI',
      apiKey: aliceOpenAiSecret,
      label: 'Alice OpenAI',
    });
    const geminiCreated = await ctx.createKey('token_alice', {
      provider: 'Gemini',
      apiKey: aliceGeminiSecret,
      label: 'Alice Gemini',
    });
    const claudeCreated = await ctx.createKey('token_alice', {
      provider: 'Claude',
      apiKey: aliceClaudeSecret,
      label: 'Alice Claude',
    });
    const customCreated = await ctx.createKey('token_alice', {
      provider: 'Custom',
      apiKey: aliceCustomSecret,
      label: 'Alice Custom',
      apiBaseUrl: 'https://custom-llm.example.com/v1',
    });

    // 1. Cross-user access must fail with 403 KEY_FORBIDDEN
    const bobAttempt = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_bob' },
      body: JSON.stringify({ keyId: openAiCreated.key.keyId, prompt: 'Steal key' }),
    });
    assert.equal(bobAttempt.status, 403);
    const bobErr = (await bobAttempt.json()) as { code: string };
    assert.equal(bobErr.code, 'KEY_FORBIDDEN');

    // 2. Nonexistent keyId must return 404 KEY_NOT_FOUND
    const missingRes = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ keyId: 'KEY_DOES_NOT_EXIST', prompt: 'Hi' }),
    });
    assert.equal(missingRes.status, 404);

    // 3. Cross-provider model mismatch must return 400 UNSUPPORTED_MODEL
    const mismatchRes = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({
        keyId: openAiCreated.key.keyId,
        modelId: 'gemini-4-hydrogen',
        prompt: 'Hi',
      }),
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal(((await mismatchRes.json()) as { code: string }).code, 'UNSUPPORTED_MODEL');

    // 4. All 4 providers succeed for Alice via centralized gateway
    const checks: Array<[string, string, string]> = [
      [openAiCreated.key.keyId, 'gpt-6.2-sol', 'OpenAI mocked gateway reply'],
      [geminiCreated.key.keyId, 'gemini-4-hydrogen', 'Gemini mocked gateway reply'],
      [claudeCreated.key.keyId, 'claude-sonnet-5-5', 'Claude mocked gateway reply'],
      [customCreated.key.keyId, 'llama-3.3-70b', 'Custom mocked gateway reply'],
    ];

    for (const [keyId, modelId, expectedText] of checks) {
      const res = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
        body: JSON.stringify({ keyId, modelId, prompt: 'Hello' }),
      });
      assert.equal(res.status, 200);
      const rawBody = await res.text();
      for (const secret of [
        aliceOpenAiSecret,
        aliceClaudeSecret,
        aliceGeminiSecret,
        aliceCustomSecret,
        TEST_MASTER_KEY,
      ]) {
        assert.equal(rawBody.includes(secret), false);
      }
      const json = JSON.parse(rawBody) as { text: string; keyId: string };
      assert.equal(json.text, expectedText);
      assert.equal(json.keyId, keyId);
    }

    // 5. Connection status updated to 'connected' on disk
    const access = getApiKeyAccessForUser(openAiCreated.key.keyId, 'uid_alice');
    assert.equal(access.status, 'ok');
    assert.equal(access.record.connectionStatus, 'connected');

    // 6. Verify invalid provider key marks connectionStatus 'failed' without leaking secret
    await assert.rejects(
      () =>
        executeGatewayGeneration(
          {
            userId: 'uid_alice',
            keyId: openAiCreated.key.keyId,
            userPrompt: 'Fail auth',
          },
          {
            masterKeyOverride: TEST_MASTER_KEY,
            fetchImpl: async () => new Response(`Invalid token ${aliceOpenAiSecret}`, { status: 401 }),
          }
        ),
      (err: unknown) =>
        err instanceof AiGatewayError &&
        err.code === 'INVALID_API_KEY' &&
        !err.message.includes(aliceOpenAiSecret)
    );
    const accessAfterFail = getApiKeyAccessForUser(openAiCreated.key.keyId, 'uid_alice');
    assert.equal(accessAfterFail.status, 'ok');
    assert.equal(accessAfterFail.record.connectionStatus, 'failed');

    // Ensure no secret appeared in console logs
    const joinedLogs = capturedLogs.join('\n');
    for (const secret of [
      aliceOpenAiSecret,
      aliceClaudeSecret,
      aliceGeminiSecret,
      aliceCustomSecret,
      TEST_MASTER_KEY,
    ]) {
      assert.equal(joinedLogs.includes(secret), false);
    }
  } finally {
    console.log = origLog;
    console.error = origError;
    await ctx.close();
  }
});

test('POST /api/ai/generate supports SSE streaming over HTTP', async () => {
  const ctx = await setupGatewayTestHarness({
    geminiClientFactory: () => ({
      models: {
        async generateContent() {
          throw new Error('Unexpected non-stream call');
        },
        async generateContentStream() {
          return (async function* () {
            yield { text: 'Part 1 ', candidates: [] } as never;
            yield {
              text: 'Part 2',
              candidates: [{ finishReason: 'STOP' }],
              usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 },
            } as never;
          })();
        },
      },
    }),
  });

  try {
    const created = await ctx.createKey('token_alice', {
      provider: 'Gemini',
      apiKey: 'AIzaSyStreamTestKey00001',
      label: 'Stream Gemini',
    });

    const res = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({
        keyId: created.key.keyId,
        prompt: 'Stream hello',
        stream: true,
      }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/event-stream/);
    const body = await res.text();
    assert.match(body, /"type":"delta","text":"Part 1 "/);
    assert.match(body, /"type":"delta","text":"Part 2"/);
    assert.match(body, /"type":"done"/);
    assert.equal(body.includes('AIzaSyStreamTestKey00001'), false);
  } finally {
    await ctx.close();
  }
});

test('Web AI Gateway preserves image parts, structured response schemas, and thinking level', async () => {
  let capturedRequest: Record<string, unknown> = {};
  const responseSchema = {
    type: 'object',
    properties: { ok: { type: 'boolean' } },
    required: ['ok'],
  };
  const ctx = await setupGatewayTestHarness({
    adapters: {
      Gemini: {
        provider: 'Gemini',
        async generate(_apiKey, request) {
          capturedRequest = request as unknown as Record<string, unknown>;
          return {
            provider: 'Gemini',
            modelId: request.model.modelId,
            modelDisplayName: request.model.displayName,
            text: '{"ok":true}',
            finishReason: 'STOP',
            usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
            latencyMs: 1,
          };
        },
      },
    },
  });

  try {
    const created = await ctx.createKey('token_alice', {
      provider: 'Gemini',
      apiKey: 'AIzaSyMultimodalGatewayTest0001',
      label: 'Multimodal Gemini',
    });

    const response = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({
        keyId: created.key.keyId,
        providerId: 'Gemini',
        modelId: 'gemini-4-hydrogen',
        prompt: '',
        contentsParts: [{ inlineData: { mimeType: 'image/png', data: 'AQID' } }],
        responseFormat: 'json',
        responseSchema,
        thinkingLevel: 'HIGH',
      }),
    });

    assert.equal(response.status, 200);
    assert.equal(((await response.json()) as { text: string }).text, '{"ok":true}');
    assert.ok(Object.keys(capturedRequest).length > 0);
    assert.deepEqual(capturedRequest.contentsParts, [
      { inlineData: { mimeType: 'image/png', data: 'AQID' } },
    ]);
    assert.deepEqual(capturedRequest.responseSchema, responseSchema);
    assert.equal(capturedRequest.thinkingLevel, 'HIGH');
  } finally {
    await ctx.close();
  }
});

test('Existing Cinematic AI Studio Process 01 & Process 02 workflows execute cleanly via BYOK Gateway while preserving Two-Stage Approval & VisualStyleConfig', async () => {
  const ctx = await setupGatewayTestHarness();
  try {
    const keyRes = await ctx.createKey('token_alice', {
      provider: 'OpenAI',
      apiKey: 'sk-alice-workflow-test-key',
      label: 'Workflow OpenAI',
    });

    const mockWorkflowFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ role: string; content: string }>;
        stream?: boolean;
      };
      const sysMsg = body.messages.find((m) => m.role === 'system')?.content ?? '';
      const userMsg = body.messages.find((m) => m.role === 'user')?.content ?? '';

      let jsonPayload: unknown = {};
      if (sysMsg.includes('strict story continuity and semantic compliance auditor')) {
        jsonPayload = { status: 'pass', findings: [] };
      } else if (userMsg.includes('Generate exactly ONE strongest, fully developed novel concept')) {
        jsonPayload = {
          ideas: [
            {
              title: 'ပုဂံညချမ်း',
              genre: 'Mystery',
              core_premise: 'ပုဂံဘုရားပျက်အတွင်း ရှေးဟောင်းကြေးမုံရှာဖွေခြင်း',
              setting_and_era: 'ပုဂံမြို့ဟောင်း',
              main_theme: 'အမှန်တရား',
              main_character_concept: 'ကိုထွန်း (32) နှင့် မေသူဇာ (27)',
              central_conflict: 'ကြေးမုံကို ကာကွယ်ရန်',
              planned_ending: 'အောင်မြင်စွာ ဖော်ထုတ်နိုင်ခြင်း',
              visual_mood: 'Moody moonlight over Bagan temples',
            },
          ],
        };
      } else if (userMsg.includes('MODULE 01 (INPUT INTERPRETER)')) {
        jsonPayload = {
          extracted_title: 'ပုဂံညချမ်း',
          extracted_genres: ['Mystery'],
          extracted_setting: 'ပုဂံမြို့ဟောင်း',
          extracted_themes: ['အမှန်တရား'],
          extracted_characters: ['ကိုထွန်း'],
          extracted_conflict: 'ပျောက်ဆုံးနေသော ကြေးမုံရှာဖွေခြင်း',
          extracted_ending: 'အမှန်တရားပေါ်ပေါက်ခြင်း',
          user_defined_facts: ['ပုဂံညချမ်း'],
          ai_suggestions: ['ညအလင်းအမှောင်ထည့်သွင်းရန်'],
          contradictions_detected: [],
          initial_story_concept: 'ပုဂံရှေးဟောင်းညတစ်ည၏ လျှို့ဝှက်ဇာတ်လမ်း',
          missing_information_report: [],
        };
      } else if (userMsg.includes('Develop a cohesive Story Concept')) {
        jsonPayload = {
          concept_summary: 'ပုဂံမြေမှ ကြေးမုံဟောင်းတစ်ချပ်၏ လျှို့ဝှက်ချက်',
          logline: 'အသက် ၃၂ နှစ်ရှိ ကိုထွန်း (32) နှင့် အသက် ၂၇ နှစ်ရှိ မေသူဇာ (27) တို့သည် ပုဂံဘုရားပျက်အတွင်း ကြေးမုံဟောင်းကို ရှာဖွေတွေ့ရှိကြသည်။',
          target_tone: 'လျှို့ဝှက်ဆန်းကြယ်',
          visual_direction: 'Warm candlelight and moonlit sandstone arches',
        };
      } else if (userMsg.includes('MODULE 02 (STORY ARCHITECT)')) {
        jsonPayload = {
          title: 'ပုဂံညချမ်း',
          genre: ['Mystery'],
          story_bible: {
            premise: 'ပုဂံဘုရားပျက်အတွင်း ရှေးဟောင်းကြေးမုံကို ရှာဖွေခြင်း',
            theme: ['အမှန်တရား'],
            tone: 'လျှို့ဝှက်ဆန်းကြယ်',
            point_of_view: 'Third-person limited',
            writing_style: 'Literary Burmese',
            central_conflict: 'အချိန်မတိုင်မီ ကြေးမုံကို ကာကွယ်ရန်',
            beginning_arc: 'အစပိုင်း',
            development_arc: 'အလယ်ပိုင်း',
            climax_arc: 'အမြင့်ဆုံးအခန်း',
            planned_ending: 'အဆုံးသတ်',
            major_revelations: ['ကြေးမုံနောက်ကွယ်မှ စာတမ်း'],
          },
          characters: [
            {
              character_id: 'CHAR_001',
              character_name: 'ကိုထွန်း',
              age: '၃၀',
              role: 'Protagonist',
              appearance: 'သန်မာသော ကိုယ်ဟန်',
              personality: 'စူးစမ်းလိုစိတ်ရှိသူ',
              backstory: 'ရှေးဟောင်းသုတေသီ',
              speech_pattern: 'တည်ငြိမ်စွာ ပြောဆိုတတ်သည်',
              arc_goal: 'အမှန်တရားရှာတွေ့ရန်',
              initial_location_id: 'LOC_001',
              initial_location_name: 'ပုဂံဘုရားပျက်',
              initial_clothing: 'ပုဆိုးညိုနှင့် အင်္ကျီဖြူ',
              initial_possessions: ['မီးအိမ်'],
              initial_emotional_condition: 'သတိရှိ',
            },
          ],
          world: {
            era_and_geography: 'ပုဂံခေတ်ဟောင်း',
            social_context: 'ရှေးဟောင်းပညာရှင်အသိုင်းအဝိုင်း',
            rules: [
              {
                rule_id: 'RULE_001',
                title: 'ညအချိန်တိတ်ဆိတ်မှု',
                description: 'ဘုရားပရိဝုဏ်အတွင်း မီးအိမ်သာသုံးရန်',
                scope: 'Global',
              },
            ],
            locations: [
              {
                location_id: 'LOC_001',
                name: 'ပုဂံဘုရားပျက်',
                atmosphere: 'တိတ်ဆိတ်အေးချမ်း',
                visual_details: 'အုတ်နီနံရံနှင့် လရောင်',
                story_significance: 'ကြေးမုံတွေ့ရှိရာနေရာ',
              },
            ],
            important_objects: [
              {
                object_id: 'OBJ_001',
                name: 'ကြေးမုံဟောင်း',
                description: 'ရှေးဟောင်းကြေးမုံ',
                narrative_role: 'အဓိကသဲလွန်စ',
              },
            ],
          },
          chapter_outline: [
            {
              chapter_id: 'CH_001',
              chapter_number: 1,
              title: 'အခန်း (၁) — လရောင်အောက်က ဘုရားပျက်',
              objective: 'ကြေးမုံဟောင်းကို စတင်တွေ့ရှိခြင်း',
              key_turning_point: 'နံရံအတွင်းမှ ကြေးမုံထွက်ပေါ်လာခြင်း',
              planned_parts: [
                {
                  part_number: 1,
                  title: 'အပိုင်း (၁) — ညဉ့်နက်သန်းခေါင်',
                  narrative_objective: 'ကိုထွန်း ဘုရားပျက်ထဲသို့ ဝင်ရောက်ခြင်း',
                  expected_characters: ['CHAR_001'],
                  location_id: 'LOC_001',
                },
              ],
            },
          ],
          initial_plot_threads: [
            {
              thread_id: 'THREAD_001',
              title: 'ကြေးမုံလျှို့ဝှက်ချက်',
              description: 'ကြေးမုံပေါ်မှ ရှေးစာတမ်း',
              planned_resolution: 'နောက်ဆုံးအခန်းတွင် ဖော်ထုတ်ရန်',
            },
          ],
        };
      } else if (userMsg.includes('Execute MODULE 03 (NOVEL WRITER)')) {
        jsonPayload = {
          title: 'အပိုင်း (၁) — ညဉ့်နက်သန်းခေါင်',
          narrative_objective: 'ကိုထွန်း ဘုရားပျက်ထဲသို့ ဝင်ရောက်ခြင်း',
          estimated_length: '250 words',
          opening_state: 'ကိုထွန်းသည် မီးအိမ်ကို ကိုင်၍ ဘုရားပျက်အဝင်ဝသို့ ရောက်ရှိလာသည်။',
          novel_text:
            'ညဉ့်နက်သန်းခေါင်အချိန် ပုဂံမြေ၏ လေညင်းသည် အေးစက်စွာ တိုက်ခတ်နေသည်။ ကိုထွန်းသည် လက်ထဲမှ မီးအိမ်ကို မြှောက်ကာ အုတ်နီနံရံကြားမှ အရိပ်များကို စေ့စေ့စပ်စပ် ကြည့်ရှုလိုက်သည်။ ရှေးဟောင်းကြေးမုံ၏ အလင်းပြန်မှုတစ်ခုက မှောင်မိုက်နေသော အခန်းထောင့်မှ ဖြတ်ခနဲ လက်သွားလေသည်။',
          ending_state: 'ကိုထွန်းသည် အခန်းထောင့်ရှိ ကြေးမုံဟောင်းရှေ့တွင် ရပ်တန့်မိသည်။',
          part_summary: 'ကိုထွန်းသည် ဘုရားပျက်အတွင်း ကြေးမုံဟောင်းကို စတင်တွေ့ရှိသည်။',
          continuity_issues: [],
          quality_report: {
            score: 92,
            strengths: ['သဘာဝကျသော မြန်မာစာပေအရေးအသား'],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
            overall_result: 'PASS',
          },
          memory_update_proposal: {
            new_facts: ['ကိုထွန်းသည် ကြေးမုံဟောင်းကို တွေ့ရှိခဲ့သည်'],
            character_changes: [],
            timeline_events: [
              {
                event_description: 'ဘုရားပျက်အတွင်း ကြေးမုံတွေ့ရှိခြင်း',
                story_time: 'ညသန်းခေါင်',
                location_id: 'LOC_001',
                involved_characters: ['CHAR_001'],
              },
            ],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
        };
      } else if (userMsg.includes('Execute V5 FULL STORY BLUEPRINT ARCHITECT')) {
        jsonPayload = {
          main_story_info: {
            title: 'ပုဂံညချမ်း',
            genre: ['Mystery'],
            theme: ['အမှန်တရား'],
            premise: 'ပုဂံဘုရားပျက်အတွင်း ရှေးဟောင်းကြေးမုံကို ရှာဖွေခြင်း',
            tone: 'လျှို့ဝှက်ဆန်းကြယ်',
            writing_style: 'Literary Burmese',
            point_of_view: 'Third-person limited',
            language: 'Burmese',
            target_audience: 'Adult',
          },
          story_structure: {
            opening_hook: 'လရောင်အောက်က ဘုရားပျက်',
            inciting_incident: 'ကြေးမုံဟောင်း တွေ့ရှိခြင်း',
            first_turning_point: 'ရှေးစာတမ်း ဖော်ထုတ်ခြင်း',
            rising_action: 'လျှို့ဝှက်ချက် နောက်လိုက်ခြင်း',
            midpoint_shift: 'သစ္စာဖောက်မှု ပေါ်ပေါက်ခြင်း',
            complications_escalation: 'ရန်သူများ ဝိုင်းရံခြင်း',
            dark_night_all_is_lost: 'ကြေးမုံ ပျောက်ဆုံးခြင်း',
            climax: 'နောက်ဆုံး ရင်ဆိုင်တွေ့ဆုံမှု',
            falling_action: 'အမှန်တရား ပြန်လည်ရရှိခြင်း',
            resolution: 'ပုဂံမြေ ငြိမ်းချမ်းခြင်း',
            ending_impact: 'သမိုင်းမှတ်တမ်း ကျန်ရစ်ခြင်း',
          },
          character_architecture: [
            {
              character_id: 'CHAR_001',
              name: 'ကိုထွန်း',
              role: 'Protagonist',
              age: '၃၂',
              personality: 'စူးစမ်းလိုစိတ်ရှိသူ',
              motivation_goal: 'အမှန်တရားရှာတွေ့ရန်',
              internal_conflict: 'အတိတ်၏ ဝန်ထုပ်ဝန်ပိုး',
              character_arc: 'သတိရှိသူမှ ရဲရင့်သော ကာကွယ်သူသို့',
              relationships: [],
              visual_identity_notes: 'ပုဆိုးညိုနှင့် အင်္ကျီဖြူ၊ မီးအိမ်ကိုင်ထားသည်',
            },
            {
              character_id: 'CHAR_002',
              name: 'မေသူဇာ',
              role: 'Supporting Character',
              age: '၂၇',
              personality: 'ရဲရင့်ပြီး ထက်မြက်သူ',
              motivation_goal: 'ရှေးဟောင်းကြေးမုံ၏ လျှို့ဝှက်ချက်ကို ဖော်ထုတ်ရန်',
              internal_conflict: 'မိသားစုအတိတ်နှင့် ရင်ဆိုင်ရခြင်း',
              character_arc: 'သံသယရှိသူမှ ယုံကြည်စိတ်ချရသော မဟာမိတ်သို့',
              relationships: [],
              visual_identity_notes: 'ရိုးရှင်းသော မြန်မာဝတ်စုံ',
            },
          ],
          world_building: {
            setting_and_era: 'ပုဂံခေတ်ဟောင်း',
            atmosphere_and_culture: 'တိတ်ဆိတ်အေးချမ်းသော ညအလင်း',
            locations: [
              {
                location_id: 'LOC_001',
                name: 'ပုဂံဘုရားပျက်',
                atmosphere: 'တိတ်ဆိတ်အေးချမ်း',
                visual_details: 'အုတ်နီနံရံနှင့် လရောင်',
                story_significance: 'ကြေးမုံတွေ့ရှိရာနေရာ',
              },
            ],
            rules_and_constraints: [
              {
                rule_id: 'RULE_001',
                title: 'ညအချိန်တိတ်ဆိတ်မှု',
                description: 'ဘုရားပရိဝုဏ်အတွင်း မီးအိမ်သာသုံးရန်',
                scope: 'Global',
              },
            ],
            important_objects: [
              {
                object_id: 'OBJ_001',
                name: 'ကြေးမုံဟောင်း',
                description: 'ရှေးဟောင်းကြေးမုံ',
                narrative_role: 'အဓိကသဲလွန်စ',
              },
            ],
          },
          plot_architecture: {
            central_conflict: 'အချိန်မတိုင်မီ ကြေးမုံကို ကာကွယ်ရန်',
            main_plot: 'ကိုထွန်းသည် ရှေးဟောင်းကြေးမုံ၏ လျှို့ဝှက်ချက်ကို ဖော်ထုတ်ကာကွယ်သည်',
            subplots: [],
            major_twists: ['ကြေးမုံနောက်ကွယ်မှ စာတမ်း'],
            foreshadowing_seeds: ['အုတ်နီနံရံပေါ်မှ သင်္ကေတ'],
            mystery_payoffs: ['သမိုင်းမှတ်တမ်း ပြည့်စုံသွားခြင်း'],
          },
          ending_architecture: {
            ending_type: 'Resolution',
            planned_ending: 'အမှန်တရားပေါ်ပေါက်ခြင်း',
            climax_payoff: 'ကြေးမုံကို ကာကွယ်နိုင်ခြင်း',
            final_character_states: [],
            final_emotional_resonance: 'တည်ငြိမ်အေးချမ်း',
          },
          chapter_outlines: Array.from({ length: 4 }, (_, index) => ({
            chapter_id: `CH_${String(index + 1).padStart(3, '0')}`,
            chapter_number: index + 1,
            title: `အခန်း (${index + 1}) — ${['လရောင်အောက်က ဘုရားပျက်', 'ကြေးမုံနောက်ကျောမှ စာတမ်း', 'ပျောက်ဆုံးသဲလွန်စ၏ နောက်ကွယ်', 'အမှန်တရား၏ အလင်း'][index]}`,
            objective: ['ကြေးမုံဟောင်းကို စတင်တွေ့ရှိခြင်း', 'ကမ္ပည်းစာသားကို ဖော်ထုတ်ခြင်း', 'သဲလွန်စများကို ဆက်စပ်ခြင်း', 'အဓိကပဋိပက္ခကို ဖြေရှင်းခြင်း'][index],
            key_turning_point: ['နံရံအတွင်းမှ ကြေးမုံထွက်ပေါ်လာခြင်း', 'ကမ္ပည်းစာ၏ အဓိပ္ပာယ် ပေါ်လာခြင်း', 'အမှန်တရားကို ဖုံးကွယ်သူ ပေါ်ထွက်လာခြင်း', 'ကြေးမုံ၏ လျှို့ဝှက်ချက် အများရှေ့ရောက်လာခြင်း'][index],
            key_events: [['ကိုထွန်း ဘုရားပျက်ထဲသို့ ဝင်ရောက်ခြင်း'], ['စာတမ်းကို ဖတ်ရှုခြင်း'], ['သက်သေအထောက်အထားများ စုဆောင်းခြင်း'], ['သမိုင်းအမှန်ကို အများရှေ့တင်ပြခြင်း']][index],
            characters_involved: ['ကိုထွန်း'],
            locations_used: ['ပုဂံဘုရားပျက်'],
          })),
        };
      } else if (userMsg.includes('Execute SINGLE-CHAPTER NOVEL WRITER')) {
        jsonPayload = {
          title: 'အခန်း (၁) — လရောင်အောက်က ဘုရားပျက်',
          novel_text:
            'ညဉ့်နက်သန်းခေါင်အချိန် ပုဂံမြေ၏ လေညင်းသည် အေးစက်စွာ တိုက်ခတ်နေသည်။ ကိုထွန်းသည် လက်ထဲမှ မီးအိမ်ကို မြှောက်ကာ အုတ်နီနံရံကြားမှ အရိပ်များကို စေ့စေ့စပ်စပ် ကြည့်ရှုလိုက်သည်။ ရှေးဟောင်းကြေးမုံ၏ အလင်းပြန်မှုတစ်ခုက မှောင်မိုက်နေသော အခန်းထောင့်မှ ဖြတ်ခနဲ လက်သွားလေသည်။ တိတ်ဆိတ်သော ပုဂံညထဲတွင် မီးအိမ်ရောင်က အုတ်နံရံပေါ်ရှိ ရှေးဟောင်းစာတမ်းများကို တစ်လုံးချင်းစီ ထင်ရှားစွာ ထွန်းလင်းပြသနေတော့သည်။',
          chapter_summary: 'ကိုထွန်းသည် ဘုရားပျက်အတွင်း ကြေးမုံဟောင်းကို စတင်တွေ့ရှိသည်။',
          chapter_ending: 'ကိုထွန်းသည် အခန်းထောင့်ရှိ ကြေးမုံဟောင်းရှေ့တွင် ရပ်တန့်မိသည်။',
          continuity_issues: [],
          quality_report: {
            score: 92,
            strengths: ['သဘာဝကျသော မြန်မာစာပေအရေးအသား'],
            weaknesses: [],
            required_corrections: [],
            optional_improvements: [],
            overall_result: 'PASS',
          },
          memory_update_proposal: {
            new_facts: ['ကိုထွန်းသည် ကြေးမုံဟောင်းကို တွေ့ရှိခဲ့သည်'],
            character_changes: [],
            timeline_events: [
              {
                event_description: 'ဘုရားပျက်အတွင်း ကြေးမုံတွေ့ရှိခြင်း',
                story_time: 'ညသန်းခေါင်',
                location_id: 'LOC_001',
                involved_characters: ['CHAR_001'],
              },
            ],
            plot_thread_changes: [],
            location_changes: [],
            object_changes: [],
          },
        };
      } else if (userMsg.includes('Convert this APPROVED Burmese novel chapter')) {
        jsonPayload = [
          {
            scene_title: 'SCENE 1 — ဘုရားပျက်အတွင်းခန်း',
            source_part_id: 'CH_001_PART_001',
            location: 'ပုဂံဘုရားပျက်',
            interior_or_exterior: 'INT',
            day_or_night: 'NIGHT',
            characters: ['ကိုထွန်း'],
            action: 'ကိုထွန်းသည် မီးအိမ်ဖြင့် အုတ်နံရံကို စစ်ဆေးရင်း ကြေးမုံကို တွေ့ရှိသည်။',
            dialogue: [{ character: 'ကိုထွန်း', line: 'ဒါ... ရှေးဟောင်းကြေးမုံပဲ။' }],
            emotional_tone: 'Mysterious',
            scene_description: 'Moonlit ancient temple interior lit by a warm lantern.',
          },
        ];
      } else if (userMsg.includes('Break this APPROVED screenplay scene into 3 to 5 individual cinematic shots')) {
        jsonPayload = [
          {
            shot_duration: '4s',
            shot_type: 'Medium Shot',
            camera_angle: 'Eye-level',
            camera_movement: 'Slow Push-In',
            lens: '35mm anamorphic',
            composition: 'Rule of thirds with lantern glow on left',
            character_position: 'Center-left holding brass lantern',
            character_action: 'Slowly raises lantern toward sandstone alcove',
            facial_expression: 'Focused and alert',
            environment: 'Ancient Bagan brick temple corridor at night',
            lighting: 'Warm flickering lantern light against cool moonlight',
            color_palette: 'Amber gold and indigo shadows',
            first_frame_prompt: 'Ko Htun holding a brass lantern inside a Bagan brick temple at night, warm amber rim lighting, 35mm cinematic',
            last_frame_prompt: 'Camera pushed closer as bronze mirror reflection catches lantern flame in the temple alcove',
            motion_prompt: '0.0s-2.0s: Ko Htun raises the lantern slowly. 2.0s-4.0s: Camera pushes gently forward toward the shimmering mirror.',
            dialogue: 'ဒါ... ရှေးဟောင်းကြေးမုံပဲ။',
            voice_direction: 'Soft, hushed realization in Burmese',
            sound_effects: 'Soft footsteps on ancient dust',
            ambient_sound: 'Night wind blowing through temple arches',
            background_music: 'Low tense Burmese string drone',
            negative_prompt: 'modern clothes, blurry, watermark',
            continuity_notes: 'Ko Htun wears brown paso and white shirt, holding brass lantern.',
            character_ids: ['CHAR_001'],
          },
        ];
      } else {
        assert.fail(`Unexpected prompt sent to gateway workflow test: ${sysMsg.slice(0, 80)} / ${userMsg.slice(0, 120)}`);
      }

      if (body.stream) {
        const sseChunk = `data: ${JSON.stringify({
          choices: [{ delta: { content: JSON.stringify(jsonPayload) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
        })}\n\ndata: [DONE]\n\n`;
        return new Response(sseChunk, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return new Response(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(jsonPayload) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
        }),
        { status: 200 }
      );
    };

    const project = createEmptyProject('PROJ_GATEWAY_E2E', 'ပုဂံညချမ်း');
    project.owner_uid = 'uid_alice';
    project.story_input = {
      title: 'ပုဂံညချမ်း',
      genre: 'Mystery',
      raw_idea: 'ပုဂံဘုရားပျက်အတွင်း ရှေးဟောင်းကြေးမုံရှာဖွေခြင်း',
      setting_and_era: 'ပုဂံ',
      theme: 'အမှန်တရား',
      main_characters: 'ကိုထွန်း',
      central_conflict: 'ကြေးမုံကို ကာကွယ်ရန်',
      planned_ending: 'အောင်မြင်စွာ ဖော်ထုတ်နိုင်ခြင်း',
      tone_and_pov: 'Mysterious · Third-person limited',
      target_audience: 'Adult',
      language: 'Burmese',
      target_chapters: 4,
    };
    project.visualStyleConfig = {
      ...project.visualStyleConfig!,
      animationType: '2D Animation',
    };

    const aiGenerators = createGatewayPipelineGenerators({
      userId: 'uid_alice',
      keyId: keyRes.key.keyId,
      modelId: 'gpt-6.2-sol',
      runtimeOverrides: {
        masterKeyOverride: TEST_MASTER_KEY,
        fetchImpl: mockWorkflowFetch,
      },
    });

    // Process 01 Step 1: Generates Full Story Blueprint and pauses for manual Blueprint Approval
    const p1Result = await runNovelCreationPipeline(project, {
      inputMode: 'manual_story',
      stepDelayMs: 0,
      aiGenerators,
    });
    assert.equal(p1Result.blockedReason, undefined);
    assert.equal(p1Result.awaitingBlueprintApproval, true);
    assert.ok(p1Result.project.chapters.every((c) => c.parts.length === 0));

    // Approve Full Story Blueprint -> Generate Chapter 1 -> Approve Chapter 1
    const bpApproved = approveStoryBlueprintTransaction(p1Result.project, 'Blueprint approved via gateway test');
    const ch1Draft = await runSingleChapterPipeline(bpApproved, {
      chapterId: 'CH_001',
      stepDelayMs: 0,
      aiGenerators,
    });
    assert.equal(ch1Draft.blockedReason, undefined);
    assert.equal(ch1Draft.awaitingUserApproval, true);
    assert.match(ch1Draft.project.chapters[0].parts[0].novel_text, /ကိုထွန်း/);
    assert.equal(ch1Draft.project.scenes.length, 0);

    const ch1Approved = approveSingleChapterTransaction(ch1Draft.project, 'CH_001', 'Approved Ch 1');

    // Process 02: Selected Approved Chapter unlocks immediately + preserves visualStyleConfig
    const p2Result = await runCinematicProductionPipeline(ch1Approved, {
      chapterId: 'CH_001',
      stepDelayMs: 0,
      aiGenerators,
    });
    assert.equal(p2Result.completed, true, p2Result.blockedReason || 'Gateway Process 02 did not complete.');
    assert.equal(p2Result.project.visualStyleConfig?.animationType, '2D Animation');
    assert.equal(p2Result.project.scenes.length, 1);
    assert.equal(p2Result.project.shots.length, 1);
    assert.match(p2Result.project.shots[0].motion_prompt, /0\.0s-2\.0s/);

    // Generate and approve the remaining chapter before Complete Novel Approval.
    const ch2Draft = await runSingleChapterPipeline(p2Result.project, {
      chapterId: 'CH_002',
      stepDelayMs: 0,
      aiGenerators,
    });
    assert.equal(ch2Draft.blockedReason, undefined);
    assert.equal(ch2Draft.awaitingUserApproval, true);
    let allChaptersApproved = approveSingleChapterTransaction(ch2Draft.project, 'CH_002', 'Approved Ch 2');
    for (const remainingChapter of allChaptersApproved.chapters.filter((chapter) =>
      !chapter.parts.length || chapter.parts.some((part) => part.approval_status !== 'approved')
    )) {
      const remainingDraft = await runSingleChapterPipeline(allChaptersApproved, {
        chapterId: remainingChapter.chapter_id,
        stepDelayMs: 0,
        aiGenerators,
      });
      assert.equal(remainingDraft.blockedReason, undefined);
      assert.equal(remainingDraft.awaitingUserApproval, true);
      allChaptersApproved = approveSingleChapterTransaction(
        remainingDraft.project,
        remainingChapter.chapter_id,
        `Approved ${remainingChapter.chapter_id}`
      );
    }

    // Complete Novel Approval requires every planned chapter to have approved prose.
    const finalApproved = approveCompleteNovelTransaction(
      allChaptersApproved,
      'Approved complete novel via gateway test'
    );
    assert.equal(finalApproved.complete_novel_review.approval_status, 'approved');
  } finally {
    await ctx.close();
  }
});

test('Provider model discovery authenticates via provider endpoints, filters retired/non-chat models, enforces ownership, and falls back to curated catalog safely', async () => {
  clearDiscoveredModelsCache();
  const aliceOpenAiSecret = 'sk-alice-discover-openai-1111';
  const aliceClaudeSecret = 'sk-ant-alice-discover-claude-2222';
  const aliceGeminiSecret = 'AIzaSyAliceDiscoverGemini3333';
  const aliceCustomSecret = 'custom-alice-discover-4444';
  let includeGeminiHydrogen = true;

  const mockGeminiFactory: GeminiClientFactory = (apiKey) => ({
    models: {
      async generateContent() {
        return { text: 'ok', candidates: [{ finishReason: 'STOP' }] } as never;
      },
      async generateContentStream() {
        throw new Error('Unused');
      },
      async list() {
        assert.equal(apiKey, aliceGeminiSecret);
        return (async function* () {
          if (includeGeminiHydrogen) {
            yield {
              name: 'models/gemini-4-hydrogen',
              displayName: 'Gemini 4 Hydrogen',
              outputTokenLimit: 65536,
              supportedGenerationMethods: ['generateContent', 'countTokens'],
            };
          }
          yield {
            name: 'models/gemini-3.5-flash-lite',
            displayName: 'Gemini 3.5 Flash-Lite',
            outputTokenLimit: 65536,
            supportedGenerationMethods: ['generateContent'],
          };
          yield {
            name: 'models/gemini-1.5-flash',
            displayName: 'Gemini 1.5 Flash (Retired)',
            supportedGenerationMethods: ['generateContent'],
          };
          yield {
            name: 'models/gemini-embedding-2',
            displayName: 'Gemini Embedding 2',
            supportedGenerationMethods: ['embedContent'],
          };
        })();
      },
    },
  });

  let forceFailure = false;
  const mockFetch: typeof fetch = async (url, init) => {
    const endpoint = String(url);
    const headers = (init?.headers as Record<string, string>) ?? {};
    if (forceFailure) {
      return new Response(`Upstream failure exposing ${aliceOpenAiSecret}`, { status: 503 });
    }
    if (endpoint === 'https://api.openai.com/v1/models') {
      assert.equal(headers.Authorization, `Bearer ${aliceOpenAiSecret}`);
      return new Response(
        JSON.stringify({
          data: [
            { id: 'gpt-6.2-sol' },
            { id: 'gpt-6.2-sol-2026-11-15' },
            { id: 'o4-mini' },
            { id: 'gpt-4o' },
            { id: 'text-embedding-3-large' },
            { id: 'whisper-1' },
          ],
        }),
        { status: 200 }
      );
    }
    if (endpoint === 'https://api.openai.com/v1/chat/completions') {
      const body = JSON.parse(String(init?.body)) as { model: string };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: `Generated with ${body.model}` }, finish_reason: 'stop' }],
        }),
        { status: 200 }
      );
    }
    if (endpoint === 'https://api.anthropic.com/v1/models') {
      assert.equal(headers['x-api-key'], aliceClaudeSecret);
      assert.equal(headers['anthropic-version'], '2023-06-01');
      return new Response(
        JSON.stringify({
          data: [
            { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', max_tokens: 128000 },
            { id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2', max_tokens: 128000 },
            { id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4 (Retired)' },
          ],
        }),
        { status: 200 }
      );
    }
    if (endpoint === 'https://custom-discover.example.com/v1/models') {
      assert.equal(headers.Authorization, `Bearer ${aliceCustomSecret}`);
      return new Response(
        JSON.stringify({
          data: [{ id: 'deepseek-r1-distill', display_name: 'DeepSeek R1 Distill' }],
        }),
        { status: 200 }
      );
    }
    throw new Error(`Unexpected fetch URL: ${endpoint}`);
  };

  const ctx = await setupGatewayTestHarness({
    fetchImpl: mockFetch,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    geminiClientFactory: mockGeminiFactory,
  });

  try {
    const openAiKey = await ctx.createKey('token_alice', {
      provider: 'OpenAI',
      apiKey: aliceOpenAiSecret,
      label: 'Discover OpenAI',
    });
    const claudeKey = await ctx.createKey('token_alice', {
      provider: 'Claude',
      apiKey: aliceClaudeSecret,
      label: 'Discover Claude',
    });
    const geminiKey = await ctx.createKey('token_alice', {
      provider: 'Gemini',
      apiKey: aliceGeminiSecret,
      label: 'Discover Gemini',
    });
    const customKey = await ctx.createKey('token_alice', {
      provider: 'Custom',
      apiKey: aliceCustomSecret,
      label: 'Discover Custom',
      apiBaseUrl: 'https://custom-discover.example.com/v1',
    });

    // Unauthenticated and cross-user requests are rejected
    const unauth = await fetch(`${ctx.baseUrl}/api/ai/models/discover?keyId=${openAiKey.key.keyId}`);
    assert.equal(unauth.status, 401);

    const bobAttempt = await fetch(`${ctx.baseUrl}/api/ai/models/discover?keyId=${openAiKey.key.keyId}`, {
      headers: { Authorization: 'Bearer token_bob' },
    });
    assert.equal(bobAttempt.status, 403);

    // OpenAI live discovery filters out retired/non-chat models and keeps modelId separate from displayName
    const openAiRes = await fetch(`${ctx.baseUrl}/api/ai/models/discover?keyId=${openAiKey.key.keyId}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(openAiRes.status, 200);
    const openAiJson = (await openAiRes.json()) as {
      source: string;
      models: Array<{ modelId: string; displayName: string }>;
    };
    assert.equal(openAiJson.source, 'live');
    assert.ok(openAiJson.models.some((m) => m.modelId === 'gpt-6.2-sol-2026-11-15'));
    assert.equal(openAiJson.models.some((m) => m.modelId === 'o4-mini'), false);
    assert.equal(openAiJson.models.some((m) => m.modelId === 'gpt-4o'), false);
    assert.equal(openAiJson.models.some((m) => m.modelId === 'text-embedding-3-large'), false);

    // Cached live-discovered model can be used immediately in POST /api/ai/generate
    const genDiscovered = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({
        keyId: openAiKey.key.keyId,
        modelId: 'gpt-6.2-sol-2026-11-15',
        prompt: 'Test discovered model',
      }),
    });
    assert.equal(genDiscovered.status, 200);
    const genJson = (await genDiscovered.json()) as { text: string; modelId: string };
    assert.equal(genJson.text, 'Generated with gpt-6.2-sol-2026-11-15');
    assert.equal(genJson.modelId, 'gpt-6.2-sol-2026-11-15');

    // Claude discovery excludes retired models and preserves display_name separately
    const claudeRes = await fetch(`${ctx.baseUrl}/api/ai/models?keyId=${claudeKey.key.keyId}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(claudeRes.status, 200);
    const claudeJson = (await claudeRes.json()) as {
      discovered: { source: string; models: Array<{ modelId: string; displayName: string }> };
    };
    assert.equal(claudeJson.discovered.source, 'live');
    const fable = claudeJson.discovered.models.find((m) => m.modelId === 'claude-fable-5-2');
    assert.equal(fable?.displayName, 'Claude Fable 5.2');
    assert.equal(
      claudeJson.discovered.models.some((m) => m.modelId === 'claude-sonnet-4-20250514'),
      false
    );

    // Gemini discovery enforces gemini-4-hydrogen exclusively while excluding all other/retired/embedding models
    const geminiRes = await fetch(`${ctx.baseUrl}/api/ai/models/discover?keyId=${geminiKey.key.keyId}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(geminiRes.status, 200);
    const geminiJson = (await geminiRes.json()) as {
      source: string;
      models: Array<{ modelId: string; displayName: string }>;
    };
    assert.equal(geminiJson.source, 'live');
    assert.equal(geminiJson.models.length, 1);
    assert.equal(geminiJson.models[0].modelId, 'gemini-4-hydrogen');
    assert.equal(geminiJson.models[0].displayName, 'Gemini 4 Hydrogen');
    assert.equal(geminiJson.models.some((m) => m.modelId === 'gemini-3.5-flash-lite'), false);
    assert.equal(geminiJson.models.some((m) => m.modelId === 'gemini-1.5-flash'), false);
    assert.equal(geminiJson.models.some((m) => m.modelId === 'gemini-embedding-2'), false);

    // A different live Gemini model is not enough to verify the app's Hydrogen-only setting.
    includeGeminiHydrogen = false;
    const noHydrogenRes = await fetch(
      `${ctx.baseUrl}/api/ai/models/discover?keyId=${geminiKey.key.keyId}&refresh=1`,
      { headers: { Authorization: 'Bearer token_alice' } }
    );
    assert.equal(noHydrogenRes.status, 200);
    const noHydrogenJson = (await noHydrogenRes.json()) as {
      source: string;
      connectionStatus?: string;
    };
    assert.equal(noHydrogenJson.source, 'curated_fallback');
    assert.equal(noHydrogenJson.connectionStatus, 'failed');

    // Gateway rejects non-hydrogen Gemini model generation
    const geminiDisallowedRes = await fetch(`${ctx.baseUrl}/api/ai/generate`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer token_alice',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        provider: 'Gemini',
        keyId: geminiKey.key.keyId,
        modelId: 'gemini-3.5-flash-lite',
        prompt: 'Should fail for non-hydrogen Gemini model',
      }),
    });
    assert.equal(geminiDisallowedRes.status, 400);
    const geminiDisallowedJson = (await geminiDisallowedRes.json()) as { code?: string };
    assert.equal(geminiDisallowedJson.code, 'UNSUPPORTED_MODEL');

    // Custom discovery queries <apiBaseUrl>/models safely
    const customRes = await fetch(`${ctx.baseUrl}/api/ai/models/discover?keyId=${customKey.key.keyId}`, {
      headers: { Authorization: 'Bearer token_alice' },
    });
    assert.equal(customRes.status, 200);
    const customJson = (await customRes.json()) as {
      source: string;
      models: Array<{ modelId: string; displayName: string }>;
    };
    assert.equal(customJson.source, 'live');
    assert.equal(customJson.models[0].modelId, 'deepseek-r1-distill');
    assert.equal(customJson.models[0].displayName, 'DeepSeek R1 Distill');

    // Upstream failure falls back safely to curated catalog without leaking secrets and persists failed connectionStatus
    clearDiscoveredModelsCache();
    forceFailure = true;
    const fallbackRes = await fetch(
      `${ctx.baseUrl}/api/ai/models/discover?keyId=${openAiKey.key.keyId}&refresh=1`,
      { headers: { Authorization: 'Bearer token_alice' } }
    );
    assert.equal(fallbackRes.status, 200);
    const fallbackRaw = await fallbackRes.text();
    assert.equal(fallbackRaw.includes(aliceOpenAiSecret), false);
    const fallbackJson = JSON.parse(fallbackRaw) as {
      source: string;
      connectionStatus?: string;
      models: Array<{ modelId: string }>;
      fallbackReason?: string;
    };
    assert.equal(fallbackJson.source, 'curated_fallback');
    assert.equal(fallbackJson.connectionStatus, 'failed');
    assert.ok(fallbackJson.models.some((m) => m.modelId === 'gpt-6.2-sol'));
    assert.ok(fallbackJson.fallbackReason);

    const keyAfterDiscoveryFailure = getApiKeyAccessForUser(openAiKey.key.keyId, 'uid_alice');
    assert.equal(keyAfterDiscoveryFailure.status, 'ok');
    assert.equal(keyAfterDiscoveryFailure.record.connectionStatus, 'failed');

    // Updating a Custom key's apiBaseUrl clears its cached discovered models
    forceFailure = false;
    const patchCustomRes = await fetch(`${ctx.baseUrl}/api/keys/${customKey.key.keyId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token_alice' },
      body: JSON.stringify({ apiBaseUrl: 'https://custom-discover-v2.example.com/v1' }),
    });
    assert.equal(patchCustomRes.status, 200);
    // custom-discover-v2 is unmocked so mockFetch throws -> curated_fallback instead of stale cached live result
    const rediscoverCustomRes = await fetch(
      `${ctx.baseUrl}/api/ai/models/discover?keyId=${customKey.key.keyId}`,
      { headers: { Authorization: 'Bearer token_alice' } }
    );
    assert.equal(rediscoverCustomRes.status, 200);
    const rediscoverCustomJson = (await rediscoverCustomRes.json()) as {
      source: string;
      connectionStatus?: string;
    };
    assert.equal(rediscoverCustomJson.source, 'curated_fallback');
    assert.equal(rediscoverCustomJson.connectionStatus, 'failed');
  } finally {
    clearDiscoveredModelsCache();
    await ctx.close();
  }
});
