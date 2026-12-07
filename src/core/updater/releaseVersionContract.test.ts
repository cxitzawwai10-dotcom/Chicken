import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

test('Android version code uses the reserved baseline offset and one canonical run number', () => {
  const gradle = read('android/app/build.gradle');
  assert.match(gradle, /def baselineOffset = 10000/);
  assert.match(gradle, /System\.getenv\("CANONICAL_RUN_NUMBER"\).*System\.getenv\("BUILD_RUN_NUMBER"\).*System\.getenv\("GITHUB_RUN_NUMBER"\)/);
  assert.match(gradle, /versionCode baselineOffset \+ runNum/);
  assert.match(gradle, /runNum > 0 \? "1\.0\.\$\{runNum\}" : "1\.0\.0"/);
  const cases = [[0, 10000, '1.0.0'], [1, 10001, '1.0.1'], [42, 10042, '1.0.42'], [99999, 109999, '1.0.99999']] as const;
  for (const [runNum, expectedCode, expectedName] of cases) {
    assert.equal(10000 + runNum, expectedCode);
    assert.equal(runNum > 0 ? `1.0.${runNum}` : '1.0.0', expectedName);
  }
});

test('App reads the installed native version and settings render it ahead of remote checks', () => {
  const app = read('src/App.tsx');
  const settings = read('src/components/ProjectSettingsPanel.tsx');
  assert.match(app, /AppUpdater\.getInstalledVersion\(\)/);
  assert.match(app, /setInstalledAndroidVersion\(version\)/);
  assert.match(settings, /data-testid="app-update-version-card"/);
  assert.match(settings, /installedAndroidVersion\.versionName/);
  assert.match(settings, /installedAndroidVersion\.versionCode/);
  assert.match(settings, /appUpdate\.currentVersionCode/);
  assert.match(settings, /Install Now/);
  assert.match(settings, /Download/);
});

test('signed updater workflow pins the canonical version and validates the final APK manifest', () => {
  const workflow = read('.github/workflows/release-updater.yml');
  assert.match(workflow, /push:\s*\n\s*branches: \[main\]/);
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /publish-signed-updater:/);
  assert.match(workflow, /notify-failure:/);
  assert.match(workflow, /CANONICAL_RUN_NUMBER: \$\{\{ github\.run_number \}\}/);
  assert.match(workflow, /BUILD_RUN_NUMBER: \$\{\{ env\.CANONICAL_RUN_NUMBER \}\}/);
  assert.match(workflow, /10000 \+ CANONICAL_RUN_NUMBER/);
  assert.match(workflow, /aapt2 dump badging/);
  assert.match(workflow, /sed -n/);
  assert.match(workflow, /latest\.json versionCode does not match/);
  assert.match(workflow, /latest\.json versionName does not match/);
  assert.match(workflow, /latest\.json SHA-256 does not match/);
  assert.match(workflow, /UPDATER_ED25519_PRIVATE_KEY \|\| secrets\.ED25519_PRIVATE_KEY/);
  assert.match(workflow, /EXPECTED_UPDATER_PUBLIC_KEY/);
});
