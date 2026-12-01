import express, { type RequestHandler } from 'express';
import { AiGatewayError } from './aiErrors';
import { executeGatewayGeneration, type GatewayRuntimeOverrides } from './aiGateway';
import { discoverModelsForUserKey } from './aiModelDiscovery';
import { getProviderModelsCatalog } from './aiModels';
import { SUPPORTED_API_KEY_PROVIDERS, type ApiKeyProvider } from './keyVaultStore';
import { createRateLimiter } from './rateLimiter';

const KEY_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export interface CreateAiGatewayRouterOptions {
  requireAuthMiddleware: RequestHandler;
  runtimeOverrides?: GatewayRuntimeOverrides;
  rateLimitWindowMs?: number;
  generateRateLimitMax?: number;
}

export function createAiGatewayRouter(options: CreateAiGatewayRouterOptions): express.Router {
  const router = express.Router();
  const windowMs = options.rateLimitWindowMs ?? 60_000;

  const preAuthLimiter = createRateLimiter({
    windowMs,
    maxRequests: (options.generateRateLimitMax ?? 40) * 2,
    keyGenerator: (req) => `ai-ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`,
  });

  const userGenerateLimiter = createRateLimiter({
    windowMs,
    maxRequests: options.generateRateLimitMax ?? 40,
    keyGenerator: (req) => `ai-user:${req.authUser?.uid || req.ip || 'unknown'}`,
  });

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  router.use(preAuthLimiter);
  router.use(express.json({ limit: '256kb', strict: true }));

  router.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const status = (err as { status?: number; type?: string } | null)?.status;
    const type = (err as { type?: string } | null)?.type;
    if (status === 413 || type === 'entity.too.large') {
      res.status(413).json({
        error: 'AI request payload exceeds 256KB limit.',
        code: 'INVALID_REQUEST',
      });
      return;
    }
    if (status === 400 || type === 'entity.parse.failed') {
      res.status(400).json({
        error: 'Malformed JSON request body.',
        code: 'INVALID_REQUEST',
      });
      return;
    }
    next(err);
  });

  router.use(options.requireAuthMiddleware);

  // GET /api/ai/models — Provider-aware model catalog & capabilities (plus optional live discovery via ?keyId=)
  router.get('/models', async (req, res) => {
    const rawKeyId = typeof req.query.keyId === 'string' ? req.query.keyId.trim() : '';
    const providers = getProviderModelsCatalog();
    if (!rawKeyId) {
      res.json({ providers });
      return;
    }

    if (!KEY_ID_REGEX.test(rawKeyId)) {
      res.status(400).json({
        error: 'Invalid keyId format.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    try {
      const bypassCache = req.query.refresh === '1' || req.query.refresh === 'true';
      const discovered = await discoverModelsForUserKey(
        { userId: req.authUser!.uid, keyId: rawKeyId },
        {
          masterKeyOverride: options.runtimeOverrides?.masterKeyOverride,
          fetchImpl: options.runtimeOverrides?.fetchImpl,
          dnsLookup: options.runtimeOverrides?.dnsLookup,
          geminiClientFactory: options.runtimeOverrides?.geminiClientFactory,
          bypassCache,
        }
      );
      res.json({
        providers,
        discovered,
      });
    } catch (err) {
      if (err instanceof AiGatewayError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          provider: err.provider,
          retryable: err.retryable,
        });
        return;
      }
      res.status(500).json({
        error: 'Provider model discovery failed.',
        code: 'PROVIDER_UNAVAILABLE',
      });
    }
  });

  // GET /api/ai/models/discover?keyId=... — Authenticated live provider model discovery with curated fallback
  router.get('/models/discover', async (req, res) => {
    const rawKeyId = typeof req.query.keyId === 'string' ? req.query.keyId.trim() : '';
    if (!rawKeyId) {
      res.status(400).json({
        error: 'keyId query parameter is required.',
        code: 'MISSING_API_KEY',
      });
      return;
    }
    if (!KEY_ID_REGEX.test(rawKeyId)) {
      res.status(400).json({
        error: 'Invalid keyId format.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    try {
      const bypassCache = req.query.refresh === '1' || req.query.refresh === 'true';
      const discovery = await discoverModelsForUserKey(
        { userId: req.authUser!.uid, keyId: rawKeyId },
        {
          masterKeyOverride: options.runtimeOverrides?.masterKeyOverride,
          fetchImpl: options.runtimeOverrides?.fetchImpl,
          dnsLookup: options.runtimeOverrides?.dnsLookup,
          geminiClientFactory: options.runtimeOverrides?.geminiClientFactory,
          bypassCache,
        }
      );
      res.json(discovery);
    } catch (err) {
      if (err instanceof AiGatewayError) {
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          provider: err.provider,
          retryable: err.retryable,
        });
        return;
      }
      res.status(500).json({
        error: 'Provider model discovery failed.',
        code: 'PROVIDER_UNAVAILABLE',
      });
    }
  });

  // POST /api/ai/generate — Authenticated BYOK centralized generation endpoint (JSON or SSE)
  router.post('/generate', userGenerateLimiter, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({
        error: 'Request body must be a JSON object.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const keyId = typeof body.keyId === 'string' ? body.keyId.trim() : '';
    if (!keyId) {
      res.status(400).json({
        error: 'keyId is required.',
        code: 'MISSING_API_KEY',
      });
      return;
    }
    if (!KEY_ID_REGEX.test(keyId)) {
      res.status(400).json({
        error: 'Invalid keyId format.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    if (!prompt.trim() || prompt.length > 100_000) {
      res.status(400).json({
        error: 'prompt is required and must not exceed 100,000 characters.',
        code: 'INVALID_REQUEST',
      });
      return;
    }

    let provider: ApiKeyProvider | undefined;
    const rawProvider =
      body.providerId !== undefined && body.providerId !== null && body.providerId !== ''
        ? body.providerId
        : body.provider !== undefined && body.provider !== null && body.provider !== ''
        ? body.provider
        : req.headers['x-ai-provider-id'];
    if (rawProvider !== undefined && rawProvider !== null && rawProvider !== '') {
      if (typeof rawProvider !== 'string') {
        res.status(400).json({ error: 'providerId must be a string.', code: 'INVALID_REQUEST' });
        return;
      }
      const match = SUPPORTED_API_KEY_PROVIDERS.find(
        (p) => p.toLowerCase() === rawProvider.trim().toLowerCase()
      );
      if (!match) {
        res.status(400).json({ error: 'Unsupported providerId.', code: 'INVALID_REQUEST' });
        return;
      }
      provider = match;
    }

    const modelId = typeof body.modelId === 'string' ? body.modelId.trim() : undefined;
    const systemInstruction =
      typeof body.systemInstruction === 'string' ? body.systemInstruction : undefined;
    const temperature =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? body.temperature
        : undefined;
    const maxTokens =
      typeof body.maxTokens === 'number' && Number.isInteger(body.maxTokens) && body.maxTokens > 0
        ? body.maxTokens
        : undefined;
    const responseFormat = body.responseFormat === 'json' ? 'json' : 'text';
    const wantsStream = body.stream === true;
    const timeoutMs =
      typeof body.timeoutMs === 'number' && Number.isFinite(body.timeoutMs)
        ? body.timeoutMs
        : undefined;
    const responseStartTimeoutMs =
      typeof body.responseStartTimeoutMs === 'number' && Number.isFinite(body.responseStartTimeoutMs)
        ? body.responseStartTimeoutMs
        : undefined;
    const overallTimeoutMs =
      typeof body.overallTimeoutMs === 'number' && Number.isFinite(body.overallTimeoutMs)
        ? body.overallTimeoutMs
        : undefined;
    const preserveVaultStatus = body.preserveVaultStatus === true;

    const requestAbortController = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) {
        requestAbortController.abort(new Error('Client disconnected'));
      }
    });

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      try {
        const result = await executeGatewayGeneration(
          {
            userId: req.authUser!.uid,
            keyId,
            provider,
            modelId,
            systemInstruction,
            userPrompt: prompt,
            temperature,
            maxTokens,
            responseFormat,
            stream: true,
            responseStartTimeoutMs,
            overallTimeoutMs,
            timeoutMs,
            preserveVaultStatus,
            signal: requestAbortController.signal,
            onChunk: (delta) => {
              if (!res.writableEnded) {
                res.write(`data: ${JSON.stringify({ type: 'delta', text: delta })}\n\n`);
              }
            },
          },
          options.runtimeOverrides
        );

        if (!res.writableEnded) {
          res.write(`data: ${JSON.stringify({ type: 'done', result })}\n\n`);
          res.end();
        }
      } catch (err) {
        const gwErr =
          err instanceof AiGatewayError
            ? err
            : new AiGatewayError({
                code: 'PROVIDER_UNAVAILABLE',
                statusCode: 502,
                message: 'AI generation stream failed.',
              });
        if (!res.writableEnded) {
          res.write(
            `data: ${JSON.stringify({
              type: 'error',
              code: gwErr.code,
              statusCode: gwErr.statusCode,
              httpStatus: gwErr.httpStatus ?? gwErr.statusCode,
              provider: gwErr.provider,
              retryable: gwErr.retryable,
              retryResetKnown: gwErr.retryResetKnown,
              ...(typeof gwErr.retryAfterMs === 'number' ? { retryAfterMs: gwErr.retryAfterMs } : {}),
              ...(gwErr.errorDetails ? { errorDetails: gwErr.errorDetails } : {}),
              ...(gwErr.timedOutPhase ? { timedOutPhase: gwErr.timedOutPhase } : {}),
              error: gwErr.message,
            })}\n\n`
          );
          res.end();
        }
      }
      return;
    }

    try {
      const result = await executeGatewayGeneration(
        {
          userId: req.authUser!.uid,
          keyId,
          provider,
          modelId,
          systemInstruction,
          userPrompt: prompt,
          temperature,
          maxTokens,
          responseFormat,
          responseStartTimeoutMs,
          overallTimeoutMs,
          timeoutMs,
          preserveVaultStatus,
          signal: requestAbortController.signal,
        },
        options.runtimeOverrides
      );

      res.json(result);
    } catch (err) {
      if (err instanceof AiGatewayError) {
        if (typeof err.retryAfterMs === 'number' && err.retryAfterMs > 0) {
          res.setHeader(
            'Retry-After',
            String(Math.max(1, Math.ceil(err.retryAfterMs / 1000)))
          );
        }
        res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
          statusCode: err.statusCode,
          httpStatus: err.httpStatus ?? err.statusCode,
          provider: err.provider,
          retryable: err.retryable,
          retryResetKnown: err.retryResetKnown,
          ...(typeof err.retryAfterMs === 'number' ? { retryAfterMs: err.retryAfterMs } : {}),
          ...(err.errorDetails ? { errorDetails: err.errorDetails } : {}),
          ...(err.timedOutPhase ? { timedOutPhase: err.timedOutPhase } : {}),
        });
        return;
      }
      res.status(500).json({
        error: 'AI generation request failed.',
        code: 'PROVIDER_UNAVAILABLE',
      });
    }
  });

  return router;
}
