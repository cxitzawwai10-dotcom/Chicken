import type { RequestHandler } from 'express';

type CorsEnvironment = Record<string, string | undefined>;

const BUILT_IN_APP_ORIGINS = [
  'capacitor://localhost',
  'http://localhost',
  'https://localhost',
] as const;

function normalizeConfiguredOrigin(value: string): string | null {
  try {
    const parsed = new URL(value.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Returns the exact allowlisted origin, never reflects an arbitrary caller origin. */
export function resolveAllowedAppOrigin(
  origin: string | undefined,
  env: CorsEnvironment = process.env
): string | null {
  if (!origin) return null;
  if ((BUILT_IN_APP_ORIGINS as readonly string[]).includes(origin)) return origin;

  const configured = new Set<string>();
  const appUrl = env.APP_URL?.trim();
  if (appUrl) {
    const normalized = normalizeConfiguredOrigin(appUrl);
    if (normalized) configured.add(normalized);
  }

  for (const raw of (env.CORS_ALLOWED_ORIGINS || '').split(',')) {
    const normalized = normalizeConfiguredOrigin(raw);
    if (normalized) configured.add(normalized);
  }

  try {
    const parsedOrigin = new URL(origin);
    if (parsedOrigin.origin === 'null') return null;
    return configured.has(parsedOrigin.origin) ? parsedOrigin.origin : null;
  } catch {
    return null;
  }
}

export function createAppCorsMiddleware(env: CorsEnvironment = process.env): RequestHandler {
  return (req, res, next) => {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const allowedOrigin = resolveAllowedAppOrigin(origin, env);

    if (allowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS'
      );
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Authorization, Content-Type, X-Requested-With, X-AI-Key-Id, X-AI-Provider-Id, X-AI-Model-Id'
      );
      res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      if (!allowedOrigin) {
        res.status(403).end();
        return;
      }
      res.status(204).end();
      return;
    }

    next();
  };
}
