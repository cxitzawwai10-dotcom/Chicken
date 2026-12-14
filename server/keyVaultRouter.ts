import express, { type RequestHandler } from 'express';
import {
  encryptApiKey,
  maskApiKey,
  VaultCryptoError,
} from './cryptoVault';
import {
  buildKeyEncryptionAad,
  createEncryptedApiKeyRecord,
  deleteApiKeyForUser,
  generateApiKeyId,
  getApiKeyAccessForUser,
  listApiKeyMetadataForUser,
  SUPPORTED_API_KEY_PROVIDERS,
  toPublicApiKeyMetadata,
  updateApiKeyMetadataForUser,
  type ApiKeyProvider,
} from './keyVaultStore';
import { clearDiscoveredModelsCacheForKey } from './aiModelDiscovery';
import { createRateLimiter } from './rateLimiter';
import { resetServerProviderPoolsForUser } from './serverKeyPool';
import { validateCustomProviderBaseUrl } from './urlSecurity';

const KEY_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export interface CreateKeyVaultRouterOptions {
  requireAuthMiddleware: RequestHandler;
  masterKeyOverride?: string;
  rateLimitWindowMs?: number;
  writeRateLimitMax?: number;
  readRateLimitMax?: number;
}

function normalizeProvider(raw: unknown): ApiKeyProvider | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = SUPPORTED_API_KEY_PROVIDERS.find(
    (p) => p.toLowerCase() === trimmed.toLowerCase()
  );
  return match ?? null;
}

function sanitizeLabel(raw: unknown, fallback: string): { ok: true; value: string } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: fallback };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Label must be a string.' };
  }
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (CONTROL_CHAR_REGEX.test(cleaned)) {
    return { ok: false, error: 'Label contains invalid control characters.' };
  }
  if (cleaned.length > 80) {
    return { ok: false, error: 'Label must be 80 characters or fewer.' };
  }
  return { ok: true, value: cleaned.length > 0 ? cleaned : fallback };
}

function sanitizeProviderLabel(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'providerLabel must be a string.' };
  }
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (CONTROL_CHAR_REGEX.test(cleaned)) {
    return { ok: false, error: 'providerLabel contains invalid control characters.' };
  }
  if (cleaned.length > 80) {
    return { ok: false, error: 'providerLabel must be 80 characters or fewer.' };
  }
  return { ok: true, value: cleaned.length > 0 ? cleaned : null };
}

function sanitizeApiBaseUrl(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; error: string } {
  return validateCustomProviderBaseUrl(raw);
}

function validateRawApiKeyInput(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'apiKey is required and must be a string.' };
  }
  const trimmed = raw.trim();
  if (trimmed.length < 4 || trimmed.length > 2048) {
    return { ok: false, error: 'apiKey must be between 4 and 2048 characters.' };
  }
  if (CONTROL_CHAR_REGEX.test(trimmed) || /\s/.test(trimmed)) {
    return { ok: false, error: 'apiKey must not contain whitespace or control characters.' };
  }
  return { ok: true, value: trimmed };
}

export function createKeyVaultRouter(options: CreateKeyVaultRouterOptions): express.Router {
  const router = express.Router();
  const windowMs = options.rateLimitWindowMs ?? 60_000;

  const preAuthLimiter = createRateLimiter({
    windowMs,
    maxRequests: (options.readRateLimitMax ?? 60) * 2,
    keyGenerator: (req) => `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`,
  });

  const userReadLimiter = createRateLimiter({
    windowMs,
    maxRequests: options.readRateLimitMax ?? 60,
    keyGenerator: (req) => `read:${req.authUser?.uid || req.ip || 'unknown'}`,
  });

  const userWriteLimiter = createRateLimiter({
    windowMs,
    maxRequests: options.writeRateLimitMax ?? 30,
    keyGenerator: (req) => `write:${req.authUser?.uid || req.ip || 'unknown'}`,
  });

  // Prevent caching of sensitive vault metadata responses and enforce strict 16KB JSON payload cap
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });
  router.use(preAuthLimiter);
  // Authenticate before parsing request bodies so anonymous clients cannot consume JSON parser resources.
  router.use(options.requireAuthMiddleware);
  router.use(
    express.json({
      limit: '16kb',
      strict: true,
    })
  );

  // Convert body-parser PayloadTooLarge / SyntaxError cleanly without leaking request payload
  router.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    const status = (err as { status?: number; type?: string } | null)?.status;
    const type = (err as { type?: string } | null)?.type;
    if (status === 413 || type === 'entity.too.large') {
      res.status(413).json({ error: 'Request payload exceeds 16KB limit.' });
      return;
    }
    if (status === 400 || type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Malformed JSON request body.' });
      return;
    }
    next(err);
  });


  // POST /api/keys — Validate, encrypt with AES-256-GCM, persist, and return safe masked metadata
  router.post('/', userWriteLimiter, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
        res.status(400).json({ error: 'Request body must be a JSON object.' });
        return;
      }

      const body = req.body as Record<string, unknown>;
      const provider = normalizeProvider(body.provider);
      if (!provider) {
        res.status(400).json({
          error: `Invalid provider. Supported providers: ${SUPPORTED_API_KEY_PROVIDERS.join(', ')}.`,
        });
        return;
      }

      const keyCheck = validateRawApiKeyInput(body.apiKey);
      if (!keyCheck.ok) {
        res.status(400).json({ error: keyCheck.error });
        return;
      }

      const providerLabelCheck = sanitizeProviderLabel(body.providerLabel);
      if (!providerLabelCheck.ok) {
        res.status(400).json({ error: providerLabelCheck.error });
        return;
      }

      const baseUrlCheck = sanitizeApiBaseUrl(body.apiBaseUrl);
      if (!baseUrlCheck.ok) {
        res.status(400).json({ error: baseUrlCheck.error });
        return;
      }

      if (provider !== 'Custom' && provider !== 'OpenAI' && (providerLabelCheck.value || baseUrlCheck.value)) {
        res.status(400).json({
          error: 'providerLabel is only supported for Custom keys; apiBaseUrl is supported for OpenAI-compatible and Custom keys.',
        });
        return;
      }

      const existingKeys = listApiKeyMetadataForUser(uid);
      const defaultLabel = `Key ${existingKeys.length + 1}`;
      const labelCheck = sanitizeLabel(body.label, defaultLabel);
      if (!labelCheck.ok) {
        res.status(400).json({ error: labelCheck.error });
        return;
      }

      const keyId = generateApiKeyId();
      const now = new Date().toISOString();
      const aad = buildKeyEncryptionAad(uid, keyId);
      const encrypted = encryptApiKey(keyCheck.value, {
        aad,
        masterKeyOverride: options.masterKeyOverride,
      });

      const metadata = createEncryptedApiKeyRecord({
        keyId,
        userId: uid,
        provider,
        encryptedApiKey: encrypted.encryptedApiKey,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        maskedApiKey: maskApiKey(keyCheck.value),
        label: labelCheck.value,
        providerLabel: provider === 'Custom' ? providerLabelCheck.value : null,
        apiBaseUrl: provider === 'Custom' || provider === 'OpenAI' ? baseUrlCheck.value : null,
        createdAt: now,
        updatedAt: now,
        lastTestedAt: null,
        connectionStatus: 'untested',
      });

      resetServerProviderPoolsForUser(uid);
      res.status(201).json({ key: metadata });
    } catch (err) {
      if (err instanceof VaultCryptoError) {
        if (err.code === 'VAULT_MASTER_KEY_MISSING' || err.code === 'VAULT_MASTER_KEY_INVALID') {
          res.status(503).json({
            error: 'API Key Vault encryption is not configured on the server.',
            code: err.code,
          });
          return;
        }
        res.status(400).json({ error: 'Invalid API key payload.', code: err.code });
        return;
      }
      res.status(500).json({ error: 'Failed to store API key securely.' });
    }
  });

  // GET /api/keys — List authenticated user's safe key metadata
  router.get('/', userReadLimiter, (req, res) => {
    try {
      const uid = req.authUser!.uid;
      const keys = listApiKeyMetadataForUser(uid);
      res.json({ keys });
    } catch {
      res.status(500).json({ error: 'Failed to load API keys.' });
    }
  });

  // GET /api/keys/:keyId — Fetch single owned key's safe metadata
  router.get('/:keyId', userReadLimiter, (req, res) => {
    const keyId = String(req.params.keyId || '').trim();
    if (!KEY_ID_REGEX.test(keyId)) {
      res.status(400).json({ error: 'Invalid keyId format.' });
      return;
    }

    const access = getApiKeyAccessForUser(keyId, req.authUser!.uid);
    if (access.status === 'not_found') {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    if (access.status === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: You do not own this API key.' });
      return;
    }

    res.json({ key: toPublicApiKeyMetadata(access.record) });
  });

  // PATCH /api/keys/:keyId — Update safe metadata and optionally rotate the encrypted API key
  router.patch('/:keyId', userWriteLimiter, (req, res) => {
    const keyId = String(req.params.keyId || '').trim();
    if (!KEY_ID_REGEX.test(keyId)) {
      res.status(400).json({ error: 'Invalid keyId format.' });
      return;
    }

    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      res.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const access = getApiKeyAccessForUser(keyId, req.authUser!.uid);
    if (access.status === 'not_found') {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    if (access.status === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: You do not own this API key.' });
      return;
    }

    // Explicitly allow only approved metadata changes and encrypted key rotation
    const forbiddenFields = [
      'keyId',
      'userId',
      'provider',
      'encryptedApiKey',
      'iv',
      'authTag',
      'maskedApiKey',
      'createdAt',
      'lastTestedAt',
      'connectionStatus',
    ];
    if (forbiddenFields.some((f) => f in body)) {
      res.status(400).json({
        error: 'Only label, Custom provider metadata, and apiKey rotation are supported.',
      });
      return;
    }

    const patch: {
      label?: string;
      providerLabel?: string | null;
      apiBaseUrl?: string | null;
      secret?: {
        encryptedApiKey: string;
        iv: string;
        authTag: string;
        maskedApiKey: string;
      };
    } = {};

    if ('label' in body) {
      const labelCheck = sanitizeLabel(body.label, access.record.label);
      if (!labelCheck.ok) {
        res.status(400).json({ error: labelCheck.error });
        return;
      }
      if (typeof body.label === 'string' && body.label.trim().length === 0) {
        res.status(400).json({ error: 'Label cannot be empty.' });
        return;
      }
      patch.label = labelCheck.value;
    }

    if ('apiKey' in body) {
      const keyCheck = validateRawApiKeyInput(body.apiKey);
      if (!keyCheck.ok) {
        res.status(400).json({ error: keyCheck.error });
        return;
      }
      try {
        const encrypted = encryptApiKey(keyCheck.value, {
          aad: buildKeyEncryptionAad(req.authUser!.uid, keyId),
          masterKeyOverride: options.masterKeyOverride,
        });
        patch.secret = {
          encryptedApiKey: encrypted.encryptedApiKey,
          iv: encrypted.iv,
          authTag: encrypted.authTag,
          maskedApiKey: maskApiKey(keyCheck.value),
        };
      } catch (err) {
        if (err instanceof VaultCryptoError) {
          if (err.code === 'VAULT_MASTER_KEY_MISSING' || err.code === 'VAULT_MASTER_KEY_INVALID') {
            res.status(503).json({
              error: 'API Key Vault encryption is not configured on the server.',
              code: err.code,
            });
            return;
          }
          res.status(400).json({ error: 'Invalid API key payload.', code: err.code });
          return;
        }
        res.status(500).json({ error: 'Failed to rotate API key securely.' });
        return;
      }
    }


    if ('providerLabel' in body) {
      if (access.record.provider !== 'Custom') {
        res.status(400).json({ error: 'providerLabel can only be updated for Custom provider keys.' });
        return;
      }
      const plCheck = sanitizeProviderLabel(body.providerLabel);
      if (!plCheck.ok) {
        res.status(400).json({ error: plCheck.error });
        return;
      }
      patch.providerLabel = plCheck.value;
    }

    if ('apiBaseUrl' in body) {
      if (access.record.provider !== 'Custom' && access.record.provider !== 'OpenAI') {
        res.status(400).json({ error: 'apiBaseUrl can only be updated for OpenAI or Custom provider keys.' });
        return;
      }
      const urlCheck = sanitizeApiBaseUrl(body.apiBaseUrl);
      if (!urlCheck.ok) {
        res.status(400).json({ error: urlCheck.error });
        return;
      }
      patch.apiBaseUrl = urlCheck.value;
    }

    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'No valid updatable metadata fields provided.' });
      return;
    }

    const updated = updateApiKeyMetadataForUser(keyId, req.authUser!.uid, patch);
    if (updated.status === 'not_found') {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    if (updated.status === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: You do not own this API key.' });
      return;
    }

    clearDiscoveredModelsCacheForKey(req.authUser!.uid, keyId);
    resetServerProviderPoolsForUser(req.authUser!.uid);
    res.json({ key: updated.metadata });
  });

  // DELETE /api/keys/:keyId — Delete only authenticated owner's key
  router.delete('/:keyId', userWriteLimiter, (req, res) => {
    const keyId = String(req.params.keyId || '').trim();
    if (!KEY_ID_REGEX.test(keyId)) {
      res.status(400).json({ error: 'Invalid keyId format.' });
      return;
    }

    const deleted = deleteApiKeyForUser(keyId, req.authUser!.uid);
    if (deleted.status === 'not_found') {
      res.status(404).json({ error: 'API key not found.' });
      return;
    }
    if (deleted.status === 'forbidden') {
      res.status(403).json({ error: 'Forbidden: You do not own this API key.' });
      return;
    }

    clearDiscoveredModelsCacheForKey(req.authUser!.uid, keyId);
    resetServerProviderPoolsForUser(req.authUser!.uid);
    res.json({ deleted: true, keyId: deleted.keyId, keys: deleted.keys });
  });

  return router;
}
