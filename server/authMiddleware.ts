import type { NextFunction, Request, Response } from 'express';

export interface AuthenticatedUserContext {
  uid: string;
  email: string;
  name: string;
  picture: string;
  emailVerified: boolean;
}

export interface VerifiedAuthToken {
  uid: string;
  email?: string;
  name?: string;
  picture?: string;
  email_verified?: boolean;
  [claim: string]: unknown;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUserContext;
    }
  }
}

export type TokenVerifierFn = (token: string) => Promise<VerifiedAuthToken>;

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function classifyVerifyTokenError(err: unknown): 'invalid_token' | 'service_unavailable' {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').trim()
      : '';
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (
    ['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED'].includes(code) ||
    /fetch|network|timeout|timed out|socket|certificate|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(message)
  ) {
    return 'service_unavailable';
  }
  return 'invalid_token';
}

/**
 * Gateway authentication is deliberately disabled in the no-account release.
 * A future device-key challenge verifier can be injected without trusting a
 * client-supplied device UID. The default middleware never accepts anonymous
 * requests or treats a local device namespace as server authentication.
 */
export function createRequireAuth(verifier?: TokenVerifierFn) {
  return async function requireAuthMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    if (!verifier) {
      res.status(503).json({
        error: 'Server Gateway authentication is not enabled for device-local access.',
        code: 'GATEWAY_AUTH_DISABLED',
      });
      return;
    }

    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'A verified device session is required for Server Gateway access.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    try {
      const decoded = await verifier(token);
      if (!decoded?.uid || typeof decoded.uid !== 'string') {
        res.status(401).json({
          error: 'Invalid authentication token.',
          code: 'AUTH_INVALID_TOKEN',
        });
        return;
      }
      req.authUser = {
        uid: decoded.uid,
        email: typeof decoded.email === 'string' ? decoded.email : '',
        name: typeof decoded.name === 'string' ? decoded.name : '',
        picture: typeof decoded.picture === 'string' ? decoded.picture : '',
        emailVerified: Boolean(decoded.email_verified),
      };
      next();
    } catch (err) {
      if (classifyVerifyTokenError(err) === 'service_unavailable') {
        res.status(503).json({
          error: 'Device session verification service is temporarily unavailable.',
          code: 'AUTH_VERIFICATION_UNAVAILABLE',
        });
        return;
      }
      res.status(401).json({
        error: 'Session expired or invalid authentication token.',
        code: 'AUTH_INVALID_TOKEN',
      });
    }
  };
}

export const requireAuth = createRequireAuth();
