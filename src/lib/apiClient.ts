import { auth } from './firebase';
import {
  executeApiFetch,
  subscribeUnauthorized,
  type ApiFetchUserLike,
} from './apiClientCore';

export { subscribeUnauthorized };

// Android APKs bundle the web app under a local Capacitor origin. Configure the
// hosted Chicken backend with VITE_API_BASE_URL (or APP_URL at build time) so
// authenticated account/project and optional Gateway calls reach the real server.
const configuredApiBaseUrl = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\\/+$/, '');

function resolveApiInput(input: RequestInfo | URL): RequestInfo | URL {
  if (!configuredApiBaseUrl) return input;
  if (typeof input === 'string' && input.startsWith('/api/')) {
    return new URL(input, configuredApiBaseUrl);
  }
  if (input instanceof URL && input.pathname.startsWith('/api/')) {
    return new URL(`${input.pathname}${input.search}${input.hash}`, configuredApiBaseUrl);
  }
  if (typeof Request !== 'undefined' && input instanceof Request) {
    const requestUrl = new URL(input.url);
    if (requestUrl.pathname.startsWith('/api/')) {
      return new Request(
        new URL(`${requestUrl.pathname}${requestUrl.search}${requestUrl.hash}`, configuredApiBaseUrl),
        input
      );
    }
  }
  return input;
}

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  return executeApiFetch(input, init, {
    getCurrentUser: () => auth.currentUser as ApiFetchUserLike | null,
    fetchImpl: (reqInput, reqInit) => fetch(resolveApiInput(reqInput), reqInit),
  });
}
