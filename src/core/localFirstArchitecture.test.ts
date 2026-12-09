import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const repositoryRoot = process.cwd();
const productionSourceRoots = ['src', 'server', 'android/app/src'];

function collectProductionSourceFiles(directory: string): string[] {
  if (!existsSync(directory)) return [];

  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (['node_modules', 'dist', 'build', '.gradle'].includes(entry.name)) return [];
      return collectProductionSourceFiles(fullPath);
    }
    if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|kt|java)$/i.test(entry.name)) return [];
    if (/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(entry.name)) return [];
    return [fullPath];
  });
}

function readProductionSources(): Array<{ path: string; source: string }> {
  return productionSourceRoots.flatMap((root) =>
    collectProductionSourceFiles(join(repositoryRoot, root)).map((path) => ({
      path,
      source: readFileSync(path, 'utf8'),
    }))
  );
}

test('Firebase SDK packages are absent from application dependencies', () => {
  const packageJson = JSON.parse(
    readFileSync(join(repositoryRoot, 'package.json'), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const dependencies = {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
  };
  const firebasePackages = Object.keys(dependencies).filter(
    (name) => name === 'firebase' || name === 'firebase-admin' || name.startsWith('@firebase/')
  );

  assert.deepEqual(
    firebasePackages,
    [],
    `Firebase SDK dependencies must not be reintroduced: ${firebasePackages.join(', ')}`
  );
});

test('production sources do not import Firebase SDKs or use Firebase Auth APIs', () => {
  const firebaseImport =
    /(?:\bfrom\s*|\bimport\s*\(|\brequire\s*\()\s*['"](?:firebase(?:\/[^'"]*)?|@firebase\/[^'"]*)['"]/;
  const firebaseAuthApi =
    /\b(?:onAuthStateChanged|signInWithPopup|signInWithRedirect|signInWithEmailAndPassword|createUserWithEmailAndPassword|sendPasswordResetEmail|GoogleAuthProvider)\b/;
  const violations = readProductionSources().flatMap(({ path, source }) => {
    const matches = [
      ...(firebaseImport.test(source) ? ['Firebase SDK import'] : []),
      ...(firebaseAuthApi.test(source) ? ['Firebase Auth API'] : []),
    ];
    return matches.map((match) => `${path}: ${match}`);
  });

  assert.deepEqual(violations, [], violations.join('\n'));
});

test('production sources do not expose legacy mock-AI mode flags or fake response entry points', () => {
  const forbiddenMockAiMarkers =
    /\b(?:DEMO_MOCK_NO_API|VITE_MOCK_MODE|MOCK_AI_MODE)\b|(?:\bmock_engine\b|\bdemo_mode\b)\s*:\s*true\b|\b(?:createMockAiResponse|fakeAiResponse|mockAiResponse|MockAiProvider)\b/i;
  const violations = readProductionSources()
    .filter(({ source }) => forbiddenMockAiMarkers.test(source))
    .map(({ path }) => path);

  assert.deepEqual(
    violations,
    [],
    `Legacy mock-AI markers must remain absent from production sources:\n${violations.join('\n')}`
  );
});
