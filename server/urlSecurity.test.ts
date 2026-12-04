import test from 'node:test';
import assert from 'node:assert/strict';
import { isDisallowedHostname, isDisallowedIpAddress, resolveSafeCustomProviderTarget, validateCustomProviderBaseUrl } from './urlSecurity';
import { createPinnedHttpsFetch } from './pinnedHttpsFetch';

test('custom provider URL validation requires a public HTTPS origin without credentials, query, or fragment', () => {
  assert.deepEqual(validateCustomProviderBaseUrl('https://api.example.com/v1/'), {
    ok: true,
    value: 'https://api.example.com/v1',
  });

  for (const value of [
    'http://api.example.com/v1',
    'file:///etc/passwd',
    'https://user:pass@api.example.com/v1',
    'https://api.example.com/v1?token=secret',
    'https://api.example.com/v1#fragment',
    'https://localhost/v1',
    'https://db.internal/v1',
    'https://127.0.0.1/v1',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]/v1',
  ]) {
    const result = validateCustomProviderBaseUrl(value);
    assert.equal(result.ok, false, `Expected rejection for ${value}`);
  }

  assert.equal(validateCustomProviderBaseUrl(null).ok, true);
  assert.equal(validateCustomProviderBaseUrl(123).ok, false);
});

test('private, reserved, transition, and documentation IP ranges are rejected', () => {
  const blocked = [
    '0.0.0.0',
    '10.1.2.3',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '192.0.0.1',
    '192.0.2.1',
    '192.88.99.1',
    '192.168.1.1',
    '198.18.0.1',
    '198.51.100.1',
    '203.0.113.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:127.0.0.1',
    'fc00::1',
    'fe80::1',
    'ff02::1',
    '2001:2::1',
    '2001:db8::1',
    '2002:0808:0808::1',
    '3fff::1',
    '64:ff9b::1',
  ];

  for (const address of blocked) {
    assert.equal(isDisallowedIpAddress(address), true, `Expected blocked IP: ${address}`);
  }

  for (const address of ['8.8.8.8', '1.1.1.1', '2001:4860:4860::8888']) {
    assert.equal(isDisallowedIpAddress(address), false, `Expected public IP: ${address}`);
  }

  for (const host of ['localhost', 'service.local', 'db.internal', 'metadata', 'singlelabel']) {
    assert.equal(isDisallowedHostname(host), true, `Expected blocked hostname: ${host}`);
  }
  assert.equal(isDisallowedHostname('api.example.com'), false);
});

test('DNS resolution rejects every unsafe answer and never accepts a mixed public/private set', async () => {
  const safe = await resolveSafeCustomProviderTarget('https://api.example.com/v1', async (hostname) => {
    assert.equal(hostname, 'api.example.com');
    return [
      { address: '8.8.8.8', family: 4 },
      { address: '1.1.1.1', family: 4 },
    ];
  });
  assert.deepEqual(safe.addresses, [
    { address: '8.8.8.8', family: 4 },
    { address: '1.1.1.1', family: 4 },
  ]);

  await assert.rejects(
    resolveSafeCustomProviderTarget('https://api.example.com/v1', async () => [
      { address: '8.8.8.8', family: 4 },
      { address: '127.0.0.1', family: 4 },
    ]),
    /restricted network address/
  );

  await assert.rejects(
    resolveSafeCustomProviderTarget('https://api.example.com/v1', async () => []),
    /did not resolve/
  );

  await assert.rejects(
    resolveSafeCustomProviderTarget('https://api.example.com/v1', async () => {
      throw new Error('DNS failure');
    }),
    /Unable to resolve/
  );

  await assert.rejects(
    resolveSafeCustomProviderTarget('https://api.example.com/v1', async () => [
      { address: '8.8.8.8', family: 6 },
    ]),
    /restricted network address/
  );
});

test('literal public IP targets are validated without a second DNS lookup', async () => {
  let lookupCount = 0;
  const target = await resolveSafeCustomProviderTarget('https://8.8.8.8/v1', async () => {
    lookupCount += 1;
    return [];
  });
  assert.equal(lookupCount, 0);
  assert.deepEqual(target.addresses, [{ address: '8.8.8.8', family: 4 }]);
});

test('pinned HTTPS fetch rejects empty/unsafe address sets and refuses origin changes', async () => {
  assert.throws(() => createPinnedHttpsFetch('api.example.com', []), /valid pinned address set/);
  assert.throws(
    () => createPinnedHttpsFetch('api.example.com', [{ address: '127.0.0.1', family: 4 }]),
    /valid pinned address set/
  );

  const pinnedFetch = createPinnedHttpsFetch('api.example.com', [
    { address: '8.8.8.8', family: 4 },
  ]);
  await assert.rejects(
    pinnedFetch('https://other.example.com/v1/models'),
    /cannot change its HTTPS origin/
  );
  await assert.rejects(
    pinnedFetch('http://api.example.com/v1/models'),
    /cannot change its HTTPS origin/
  );
});
