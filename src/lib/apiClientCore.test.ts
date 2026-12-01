import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyTokenRefreshError,
  classifyUnauthorizedResponse,
  executeApiFetch,
  subscribeUnauthorized,
  type ApiFetchUserLike,
} from './apiClientCore';

function makeJsonResponse(
  status: number,
  body: unknown,
  headers?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...(headers ?? {}),
    },
  });
}

test('AUTH_INVALID_TOKEN retry replays a Request object body without reusing a consumed stream', async () => {
  const requestBody = JSON.stringify({ prompt: 'replay me', chapter: 3 });
  const seenBodies: string[] = [];
  const tokenCalls: boolean[] = [];
  const user: ApiFetchUserLike = {
    async getIdToken(forceRefresh = false) {
      tokenCalls.push(forceRefresh);
      return forceRefresh ? 'fresh-token' : 'stale-token';
    },
  };

  const originalRequest = new Request('https://example.test/api/generate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: requestBody,
  });

  const response = await executeApiFetch(originalRequest, undefined, {
    getCurrentUser: () => user,
    fetchImpl: async (input, init) => {
      const replayableRequest = new Request(input, init);
      seenBodies.push(await replayableRequest.text());
      if (seenBodies.length === 1) {
        return makeJsonResponse(401, {
          error: 'Invalid authentication token.',
          code: 'AUTH_INVALID_TOKEN',
        });
      }
      return makeJsonResponse(200, { ok: true });
    },
  });

  assert.equal(response.status, 200);
  assert.deepEqual(seenBodies, [requestBody, requestBody]);
  assert.deepEqual(tokenCalls, [false, true]);
  assert.equal(originalRequest.bodyUsed, false);
});

test('Test 3: BYOK INVALID_API_KEY (401) never refreshes Firebase token, never signs out, and preserves body', async () => {
  let tokenCalls: boolean[] = [];
  let fetchCalls = 0;
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const user: ApiFetchUserLike = {
      async getIdToken(forceRefresh = false) {
        tokenCalls.push(forceRefresh);
        return 'firebase-token-1';
      },
    };

    const res = await executeApiFetch(
      '/api/studio/PROJ_1/ideas/generate',
      { method: 'POST', body: JSON.stringify({ hint: 'test' }) },
      {
        getCurrentUser: () => user,
        fetchImpl: async (_input, init) => {
          fetchCalls += 1;
          const headers = new Headers(init?.headers);
          assert.equal(headers.get('Authorization'), 'Bearer firebase-token-1');
          return makeJsonResponse(401, {
            error: 'OpenAI rejected the API key as invalid or unauthorized.',
            code: 'INVALID_API_KEY',
            httpStatus: 401,
            provider: 'OpenAI',
          });
        },
      }
    );

    assert.equal(res.status, 401);
    assert.equal(res.bodyUsed, false);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(tokenCalls, [false]);
    assert.equal(unauthorizedCount, 0);

    const parsed = (await res.json()) as { code: string; provider: string; error: string };
    assert.equal(parsed.code, 'INVALID_API_KEY');
    assert.equal(parsed.provider, 'OpenAI');
  } finally {
    unsub();
  }
});

test('Test 4: BYOK EXPIRED_OR_REVOKED_KEY (401) never invalidates Firebase session or retries', async () => {
  const tokenCalls: boolean[] = [];
  let fetchCalls = 0;
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const user: ApiFetchUserLike = {
      async getIdToken(forceRefresh = false) {
        tokenCalls.push(forceRefresh);
        return 'firebase-token-valid';
      },
    };

    const res = await executeApiFetch(
      '/api/studio/PROJ_1/ideas/generate',
      { method: 'POST' },
      {
        getCurrentUser: () => user,
        fetchImpl: async () => {
          fetchCalls += 1;
          return makeJsonResponse(401, {
            error: 'Gemini rejected the API key because it is expired or revoked.',
            code: 'EXPIRED_OR_REVOKED_KEY',
            httpStatus: 401,
            provider: 'Gemini',
          });
        },
      }
    );

    assert.equal(res.status, 401);
    assert.equal(res.bodyUsed, false);
    assert.equal(fetchCalls, 1);
    assert.deepEqual(tokenCalls, [false]);
    assert.equal(unauthorizedCount, 0);

    const parsed = (await res.json()) as { code: string; provider: string };
    assert.equal(parsed.code, 'EXPIRED_OR_REVOKED_KEY');
    assert.equal(parsed.provider, 'Gemini');
  } finally {
    unsub();
  }
});

test('Test 5a: Genuine Firebase AUTH_INVALID_TOKEN refreshes token once and retries request on success', async () => {
  const tokenCalls: boolean[] = [];
  const authHeadersSeen: Array<string | null> = [];
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const user: ApiFetchUserLike = {
      async getIdToken(forceRefresh = false) {
        tokenCalls.push(forceRefresh);
        return forceRefresh ? 'firebase-token-refreshed' : 'firebase-token-stale';
      },
    };

    const res = await executeApiFetch(
      '/api/studio/PROJ_1/ideas/generate',
      { method: 'POST' },
      {
        getCurrentUser: () => user,
        fetchImpl: async (_input, init) => {
          const headers = new Headers(init?.headers);
          authHeadersSeen.push(headers.get('Authorization'));
          if (authHeadersSeen.length === 1) {
            return makeJsonResponse(401, {
              error: 'Session expired or invalid authentication token. Please sign in again.',
              code: 'AUTH_INVALID_TOKEN',
            });
          }
          return makeJsonResponse(200, { ok: true });
        },
      }
    );

    assert.equal(res.status, 200);
    assert.deepEqual(tokenCalls, [false, true]);
    assert.deepEqual(authHeadersSeen, [
      'Bearer firebase-token-stale',
      'Bearer firebase-token-refreshed',
    ]);
    assert.equal(unauthorizedCount, 0);
  } finally {
    unsub();
  }
});

test('Test 5b: Confirmed invalid/revoked session error during token refresh triggers unauthorized handling', async () => {
  let fetchCalls = 0;
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    let activeUser: ApiFetchUserLike | null = {
      async getIdToken(forceRefresh = false) {
        if (forceRefresh) {
          const err = new Error('Firebase: Error (auth/user-token-expired).') as Error & {
            code: string;
          };
          err.code = 'auth/user-token-expired';
          throw err;
        }
        return 'firebase-token-stale';
      },
    };

    const res = await executeApiFetch('/api/projects', undefined, {
      getCurrentUser: () => activeUser,
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse(401, {
          error: 'Session expired or invalid authentication token. Please sign in again.',
          code: 'AUTH_INVALID_TOKEN',
        });
      },
    });

    assert.equal(res.status, 401);
    assert.equal(fetchCalls, 1);
    assert.equal(unauthorizedCount, 1);

    // Also test when retry still returns AUTH_INVALID_TOKEN after refresh succeeds
    unauthorizedCount = 0;
    fetchCalls = 0;
    activeUser = {
      async getIdToken() {
        return 'token';
      },
    };
    await executeApiFetch('/api/projects', undefined, {
      getCurrentUser: () => activeUser,
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse(401, {
          error: 'Invalid authentication token.',
          code: 'AUTH_INVALID_TOKEN',
        });
      },
    });
    assert.equal(fetchCalls, 2);
    assert.equal(unauthorizedCount, 1);
  } finally {
    unsub();
  }
});

test('Test 6: AUTH_MISSING_TOKEN with auth.currentUser === null triggers unauthorized recovery once with zero retries', async () => {
  let fetchCalls = 0;
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const res = await executeApiFetch('/api/studio/PROJ_1/ideas/generate', { method: 'POST' }, {
      getCurrentUser: () => null,
      fetchImpl: async (_input, init) => {
        fetchCalls += 1;
        const headers = new Headers(init?.headers);
        assert.equal(headers.has('Authorization'), false);
        return makeJsonResponse(401, {
          error: 'Authentication required. Please sign in to continue.',
          code: 'AUTH_MISSING_TOKEN',
        });
      },
    });

    assert.equal(res.status, 401);
    assert.equal(fetchCalls, 1);
    assert.equal(unauthorizedCount, 1);
  } finally {
    unsub();
  }
});

test('Test 7: Transient network failure during token refresh does NOT automatically sign user out', async () => {
  let fetchCalls = 0;
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const user: ApiFetchUserLike = {
      async getIdToken(forceRefresh = false) {
        if (forceRefresh) {
          const err = new Error('Firebase: Error (auth/network-request-failed).') as Error & {
            code: string;
          };
          err.code = 'auth/network-request-failed';
          throw err;
        }
        return 'firebase-token-1';
      },
    };

    const res = await executeApiFetch('/api/studio/PROJ_1/ideas/generate', { method: 'POST' }, {
      getCurrentUser: () => user,
      fetchImpl: async () => {
        fetchCalls += 1;
        return makeJsonResponse(401, {
          error: 'Session expired or invalid authentication token. Please sign in again.',
          code: 'AUTH_INVALID_TOKEN',
        });
      },
    });

    assert.equal(res.status, 401);
    assert.equal(fetchCalls, 1);
    assert.equal(unauthorizedCount, 0);
  } finally {
    unsub();
  }
});

test('Phase B3: Preserves HTTP 400, 403, 404, 429 (Retry-After), 500, 502, 503 untouched', async () => {
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const statuses: Array<{ status: number; code: string; headers?: Record<string, string> }> = [
      { status: 400, code: 'MISSING_API_KEY' },
      { status: 403, code: 'EXPIRED_OR_REVOKED_KEY' },
      { status: 404, code: 'PROJECT_NOT_FOUND' },
      { status: 429, code: 'RATE_LIMITED', headers: { 'Retry-After': '45' } },
      { status: 500, code: 'INTERNAL_ERROR' },
      { status: 502, code: 'BAD_GATEWAY' },
      { status: 503, code: 'SERVICE_UNAVAILABLE' },
    ];

    for (const item of statuses) {
      let fetchCalls = 0;
      const res = await executeApiFetch('/api/studio/PROJ_1/ideas/generate', { method: 'POST' }, {
        getCurrentUser: () => null,
        fetchImpl: async () => {
          fetchCalls += 1;
          return makeJsonResponse(item.status, { code: item.code, error: 'Test' }, item.headers);
        },
      });
      assert.equal(res.status, item.status);
      assert.equal(res.bodyUsed, false);
      assert.equal(fetchCalls, 1);
      if (item.status === 429) {
        assert.equal(res.headers.get('Retry-After'), '45');
      }
    }
    assert.equal(unauthorizedCount, 0);
  } finally {
    unsub();
  }
});

test('Unknown 401 without Firebase auth error code does not trigger forced sign-out', async () => {
  let unauthorizedCount = 0;
  const unsub = subscribeUnauthorized(() => {
    unauthorizedCount += 1;
  });

  try {
    const res = await executeApiFetch('/api/custom-proxy', undefined, {
      getCurrentUser: () => null,
      fetchImpl: async () => makeJsonResponse(401, { error: 'Upstream proxy unauthorized' }),
    });
    assert.equal(res.status, 401);
    assert.equal(unauthorizedCount, 0);

    const cls = await classifyUnauthorizedResponse(
      makeJsonResponse(401, { error: 'Opaque 401' })
    );
    assert.equal(cls.kind, 'other_401');
  } finally {
    unsub();
  }
});

test('classifyTokenRefreshError distinguishes confirmed session failures vs transient network errors', () => {
  assert.equal(
    classifyTokenRefreshError({ code: 'auth/user-token-expired', message: 'Expired' }),
    'confirmed_invalid_session'
  );
  assert.equal(
    classifyTokenRefreshError({ code: 'auth/user-disabled', message: 'Disabled' }),
    'confirmed_invalid_session'
  );
  assert.equal(
    classifyTokenRefreshError({ code: 'auth/invalid-refresh-token', message: 'Invalid' }),
    'confirmed_invalid_session'
  );
  assert.equal(
    classifyTokenRefreshError({ code: 'auth/network-request-failed', message: 'Network failed' }),
    'transient_network'
  );
  assert.equal(
    classifyTokenRefreshError(new TypeError('Failed to fetch')),
    'transient_network'
  );
  assert.equal(
    classifyTokenRefreshError(new Error('Unexpected non-auth error')),
    'unknown'
  );
});
