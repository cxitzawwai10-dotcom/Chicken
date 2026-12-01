import fs from 'fs';
import path from 'path';
import type { NextFunction, Request, Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface AuthenticatedUserContext {
  uid: string;
  email: string;
  name: string;
  picture: string;
  emailVerified: boolean;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUserContext;
    }
  }
}

interface FirebaseAppletConfig {
  projectId?: string;
}

function loadFirebaseProjectId(): string | null {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    const pid = parsed.projectId?.trim();
    if (!pid || pid === 'remixed-project-id') return null;
    return pid;
  } catch {
    return null;
  }
}

function getFirebaseAdminAuth() {
  const projectId = loadFirebaseProjectId();
  if (!projectId) {
    throw new Error('Firebase projectId is not configured in firebase-applet-config.json.');
  }
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

export type TokenVerifierFn = (idToken: string) => Promise<DecodedIdToken>;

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
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    /Firebase projectId is not configured/i.test(message)
  ) {
    return 'service_unavailable';
  }

  if (
    code === 'auth/internal-error' &&
    /fetch|network|timeout|timed out|econnreset|enotfound|etimedout|eai_again|socket|certificate/i.test(
      message
    )
  ) {
    return 'service_unavailable';
  }

  return 'invalid_token';
}

export function createRequireAuth(verifier?: TokenVerifierFn) {
  return async function requireAuthMiddleware(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'Authentication required. Please sign in to continue.',
        code: 'AUTH_MISSING_TOKEN',
      });
      return;
    }

    try {
      const decoded = verifier
        ? await verifier(token)
        : await getFirebaseAdminAuth().verifyIdToken(token);

      if (!decoded?.uid) {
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
          error: 'Authentication verification service is temporarily unavailable. Please try again.',
          code: 'AUTH_VERIFICATION_UNAVAILABLE',
        });
        return;
      }

      res.status(401).json({
        error: 'Session expired or invalid authentication token. Please sign in again.',
        code: 'AUTH_INVALID_TOKEN',
      });
    }
  };
}

export const requireAuth = createRequireAuth();
