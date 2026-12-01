import { auth } from './firebase';
import {
  executeApiFetch,
  subscribeUnauthorized,
  type ApiFetchUserLike,
} from './apiClientCore';

export { subscribeUnauthorized };

export async function apiFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  return executeApiFetch(input, init, {
    getCurrentUser: () => auth.currentUser as ApiFetchUserLike | null,
    fetchImpl: (reqInput, reqInit) => fetch(reqInput, reqInit),
  });
}
