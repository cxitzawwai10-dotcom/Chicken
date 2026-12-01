export interface ApiFetchUserLike {
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface ApiFetchRuntime {
  getCurrentUser: () => ApiFetchUserLike | null;
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  onUnauthorized?: () => void;
}

export type UnauthorizedListener = () => void;

const unauthorizedListeners = new Set<UnauthorizedListener>();

export function subscribeUnauthorized(listener: UnauthorizedListener): () => void {
  unauthorizedListeners.add(listener);
  return () => {
    unauthorizedListeners.delete(listener);
  };
}

export function notifyUnauthorized(): void {
  for (const listener of unauthorizedListeners) {
    listener();
  }
}

export const FIREBASE_AUTH_ERROR_CODES = new Set([
  'AUTH_MISSING_TOKEN',
  'AUTH_INVALID_TOKEN',
  'UNAUTHORIZED',
]);

export const BYOK_PROVIDER_401_CODES = new Set([
  'INVALID_API_KEY',
  'EXPIRED_OR_REVOKED_KEY',
]);

const CONFIRMED_INVALID_SESSION_ERROR_CODES = new Set([
  'auth/user-token-expired',
  'auth/user-disabled',
  'auth/user-not-found',
  'auth/invalid-user-token',
  'auth/token-expired',
  'auth/user-mismatch',
  'auth/invalid-refresh-token',
  'auth/session-cookie-expired',
  'auth/session-cookie-revoked',
  'auth/requires-recent-login',
  'auth/invalid-credential',
]);

const TRANSIENT_NETWORK_ERROR_CODES = new Set([
  'auth/network-request-failed',
  'auth/timeout',
  'auth/too-many-requests',
  'auth/internal-error',
]);

export type UnauthorizedResponseClassification =
  | { kind: 'not_401' }
  | { kind: 'provider_401'; code: string }
  | { kind: 'auth_missing_token'; code: string }
  | { kind: 'auth_invalid_token'; code: string }
  | { kind: 'other_401'; code: string };

export async function classifyUnauthorizedResponse(
  res: Response
): Promise<UnauthorizedResponseClassification> {
  if (res.status !== 401) {
    return { kind: 'not_401' };
  }

  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as Record<string, unknown> | null;

  const code = typeof body?.code === 'string' ? body.code.trim() : '';

  if (BYOK_PROVIDER_401_CODES.has(code)) {
    return { kind: 'provider_401', code };
  }

  if (
    typeof body?.provider === 'string' ||
    (body?.errorDetails && typeof body.errorDetails === 'object')
  ) {
    return { kind: 'provider_401', code: code || 'INVALID_API_KEY' };
  }

  if (code === 'AUTH_MISSING_TOKEN') {
    return { kind: 'auth_missing_token', code };
  }

  if (code === 'AUTH_INVALID_TOKEN' || code === 'UNAUTHORIZED') {
    return { kind: 'auth_invalid_token', code };
  }

  return { kind: 'other_401', code };
}

export type TokenRefreshErrorKind =
  | 'confirmed_invalid_session'
  | 'transient_network'
  | 'unknown';

export function classifyTokenRefreshError(err: unknown): TokenRefreshErrorKind {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code ?? '').trim()
      : '';
  const message =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
      ? err
      : '';
  const upperMsg = message.toUpperCase();

  if (TRANSIENT_NETWORK_ERROR_CODES.has(code)) {
    return 'transient_network';
  }

  if (
    CONFIRMED_INVALID_SESSION_ERROR_CODES.has(code) ||
    upperMsg.includes('TOKEN_EXPIRED') ||
    upperMsg.includes('USER_DISABLED') ||
    upperMsg.includes('USER_NOT_FOUND') ||
    upperMsg.includes('INVALID_REFRESH_TOKEN') ||
    upperMsg.includes('USER_TOKEN_EXPIRED') ||
    upperMsg.includes('INVALID_USER_TOKEN')
  ) {
    return 'confirmed_invalid_session';
  }

  if (
    (err instanceof Error && err.name === 'AbortError') ||
    (err instanceof TypeError && /fetch|network/i.test(message)) ||
    /network|timeout|timed out|offline|failed to fetch|econnreset|enotfound|etimedout/i.test(
      message
    )
  ) {
    return 'transient_network';
  }

  return 'unknown';
}

export async function buildAuthorizedInit(
  init: RequestInit | undefined,
  forceRefresh: boolean,
  getCurrentUser: () => ApiFetchUserLike | null
): Promise<RequestInit> {
  const headers = new Headers(init?.headers);
  const currentUser = getCurrentUser();
  if (currentUser) {
    const token = await currentUser.getIdToken(forceRefresh);
    headers.set('Authorization', `Bearer ${token}`);
  }
  return {
    ...init,
    headers,
  };
}

function cloneRequestInput(input: RequestInfo | URL): RequestInfo | URL {
  // A Request body is a one-shot stream. Clone the original for each attempt so
  // an auth-token retry can replay POST/PUT/PATCH bodies without reusing a
  // consumed Request instance.
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return input.clone();
  }
  return input;
}

export async function executeApiFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  runtime: ApiFetchRuntime
): Promise<Response> {
  const { getCurrentUser, fetchImpl, onUnauthorized = notifyUnauthorized } = runtime;

  let firstInit: RequestInit;
  try {
    firstInit = await buildAuthorizedInit(init, false, getCurrentUser);
  } catch (err) {
    const errKind = classifyTokenRefreshError(err);
    const currentUser = getCurrentUser();
    if (
      errKind === 'confirmed_invalid_session' ||
      (!currentUser && errKind !== 'transient_network')
    ) {
      onUnauthorized();
    }
    throw err;
  }

  let res = await fetchImpl(cloneRequestInput(input), firstInit);
  const firstClass = await classifyUnauthorizedResponse(res);

  if (firstClass.kind === 'not_401') {
    return res;
  }

  // Provider 401 errors (INVALID_API_KEY, EXPIRED_OR_REVOKED_KEY) and non-Firebase 401s:
  // never refresh Firebase token, never retry, and never trigger Firebase sign-out.
  if (firstClass.kind === 'provider_401' || firstClass.kind === 'other_401') {
    return res;
  }

  if (firstClass.kind === 'auth_missing_token') {
    const currentUser = getCurrentUser();
    if (!currentUser) {
      onUnauthorized();
      return res;
    }

    try {
      const retryInit = await buildAuthorizedInit(init, true, getCurrentUser);
      res = await fetchImpl(cloneRequestInput(input), retryInit);
    } catch (err) {
      const errKind = classifyTokenRefreshError(err);
      if (
        errKind === 'confirmed_invalid_session' ||
        (!getCurrentUser() && errKind !== 'transient_network')
      ) {
        onUnauthorized();
      }
      return res;
    }

    const retryClass = await classifyUnauthorizedResponse(res);
    if (
      retryClass.kind === 'auth_missing_token' ||
      retryClass.kind === 'auth_invalid_token'
    ) {
      onUnauthorized();
    }
    return res;
  }

  // AUTH_INVALID_TOKEN
  const userForRefresh = getCurrentUser();
  if (!userForRefresh) {
    onUnauthorized();
    return res;
  }

  let retryInit: RequestInit;
  try {
    retryInit = await buildAuthorizedInit(init, true, getCurrentUser);
  } catch (err) {
    const errKind = classifyTokenRefreshError(err);
    if (
      errKind === 'confirmed_invalid_session' ||
      (!getCurrentUser() && errKind !== 'transient_network')
    ) {
      onUnauthorized();
    }
    return res;
  }

  res = await fetchImpl(cloneRequestInput(input), retryInit);
  const retryClass = await classifyUnauthorizedResponse(res);
  if (
    retryClass.kind === 'auth_missing_token' ||
    retryClass.kind === 'auth_invalid_token' ||
    (res.status === 401 && !getCurrentUser() && retryClass.kind !== 'provider_401')
  ) {
    onUnauthorized();
  }

  return res;
}
