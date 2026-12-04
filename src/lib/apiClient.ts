import { Capacitor } from '@capacitor/core';
import {
  executeApiFetch,
  subscribeUnauthorized,
} from './apiClientCore';

export { subscribeUnauthorized };

// Android APKs bundle the web app under a local Capacitor origin. Configure the
// hosted Chicken backend with VITE_API_BASE_URL (or APP_URL at build time) so
// authenticated account/project and optional Gateway calls reach the real server.
const configuredApiBaseUrl = (() => {
  const raw = (import.meta.env?.VITE_API_BASE_URL || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const isSecure = parsed.protocol === 'https:';
    const isLocalDev =
      parsed.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(parsed.hostname);
    if ((!isSecure && !isLocalDev) || parsed.username || parsed.password) return '';
    return parsed.origin;
  } catch {
    return '';
  }
})();

function resolveApiInput(input: RequestInfo | URL): RequestInfo | URL {
  const requestUrl =
    typeof input === 'string'
      ? input
      : input instanceof URL
        ? input.pathname
        : typeof Request !== 'undefined' && input instanceof Request
          ? new URL(input.url).pathname
          : '';
  if (!configuredApiBaseUrl) {
    if (Capacitor.isNativePlatform() && requestUrl.startsWith('/api/')) {
      throw new Error(
        'Chicken backend URL is not configured for this APK. Build with VITE_API_BASE_URL set to the deployed Chicken backend HTTPS origin.'
      );
    }
    return input;
  }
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
  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('preview') === 'browser'
  ) {
    throw new Error('Browser Preview is read-only. Use the Android APK for AI generation and Native Local Mode.');
  }
  return executeApiFetch(input, init, {
    getCurrentUser: () => null,
    fetchImpl: (reqInput, reqInit) => fetch(resolveApiInput(reqInput), reqInit),
  });
}
