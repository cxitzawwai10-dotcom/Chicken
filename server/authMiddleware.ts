import type { NextFunction, Request, Response } from 'express';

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

/**
 * Device-local identity is not a remotely verifiable credential.
 * Keep server-side account, storage, key-vault, and AI-gateway APIs fail-closed
 * rather than accepting a caller-supplied UID as authentication.
 */
export function createRequireLocalMode() {
  return function requireLocalModeMiddleware(
    _req: Request,
    res: Response,
    _next: NextFunction
  ): void {
    res.status(503).json({
      error: 'Remote server APIs are disabled in Local Mode. Use the local workspace and Native Direct transport.',
      code: 'LOCAL_MODE_ONLY',
    });
  };
}

export const requireLocalMode = createRequireLocalMode();
