export interface ApiFetchRuntime {
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

// Retained as a no-op compatibility surface for older callers. Local-First
// sessions do not perform remote authentication or sign-out recovery.
export type UnauthorizedListener = () => void;

export function subscribeUnauthorized(_listener: UnauthorizedListener): () => void {
  return () => undefined;
}

export async function executeApiFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  runtime: ApiFetchRuntime
): Promise<Response> {
  // BYOK provider responses are returned untouched. No Firebase bearer token,
  // token refresh, retry, or auth-session side effect is ever added here.
  return runtime.fetchImpl(input, init);
}
