import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAllowedAppOrigin } from './cors';

test('CORS allows only known Capacitor origins and configured Chicken app origins', () => {
  assert.equal(resolveAllowedAppOrigin('capacitor://localhost', {}), 'capacitor://localhost');
  assert.equal(resolveAllowedAppOrigin('https://localhost', {}), 'https://localhost');
  assert.equal(
    resolveAllowedAppOrigin('https://chicken.example.com', {
      APP_URL: 'https://chicken.example.com/app',
    }),
    'https://chicken.example.com'
  );
  assert.equal(
    resolveAllowedAppOrigin('https://admin.example.com', {
      CORS_ALLOWED_ORIGINS: 'https://admin.example.com, https://preview.example.com',
    }),
    'https://admin.example.com'
  );
});

test('CORS does not reflect arbitrary or opaque origins', () => {
  assert.equal(resolveAllowedAppOrigin('https://attacker.example', {}), null);
  assert.equal(resolveAllowedAppOrigin('null', {}), null);
  assert.equal(resolveAllowedAppOrigin(undefined, {}), null);
  assert.equal(
    resolveAllowedAppOrigin('https://attacker.example', {
      APP_URL: 'https://chicken.example.com',
    }),
    null
  );
});
