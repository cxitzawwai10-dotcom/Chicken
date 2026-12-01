import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  configureStoragePaths,
  createBackupPoint,
  createBackupPointForUser,
  listBackupPointsForUser,
  listProjects,
} from './storage';
import { configureKeyVaultStorageDir, listApiKeyMetadataForUser } from './keyVaultStore';

test('corrupt project database is rejected without replacing the original file', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chicken-project-db-'));
  const filePath = path.join(tempDir, 'projects.json');
  const original = '{"projects":';
  try {
    fs.writeFileSync(filePath, original, 'utf8');
    configureStoragePaths(tempDir);

    assert.throws(() => listProjects(), /original data was left untouched/);
    assert.equal(fs.readFileSync(filePath, 'utf8'), original);
  } finally {
    configureStoragePaths(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('project database without a projects array is rejected without replacement', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chicken-project-shape-'));
  const filePath = path.join(tempDir, 'projects.json');
  const original = JSON.stringify({ active_project_id: 'PROJECT_001' });
  try {
    fs.writeFileSync(filePath, original, 'utf8');
    configureStoragePaths(tempDir);

    assert.throws(() => listProjects(), /projects array/);
    assert.equal(fs.readFileSync(filePath, 'utf8'), original);
  } finally {
    configureStoragePaths(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('corrupt API key vault is rejected without replacing encrypted records', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chicken-key-vault-'));
  const filePath = path.join(tempDir, 'api_keys_vault.json');
  const original = '{"keys":';
  try {
    fs.writeFileSync(filePath, original, 'utf8');
    configureKeyVaultStorageDir(tempDir);

    assert.throws(() => listApiKeyMetadataForUser('test-user'), /original encrypted records were left untouched/);
    assert.equal(fs.readFileSync(filePath, 'utf8'), original);
  } finally {
    configureKeyVaultStorageDir(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('API key vault without a keys array is rejected without replacement', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chicken-key-vault-shape-'));
  const filePath = path.join(tempDir, 'api_keys_vault.json');
  const original = JSON.stringify({ schema_version: '1.0' });
  try {
    fs.writeFileSync(filePath, original, 'utf8');
    configureKeyVaultStorageDir(tempDir);

    assert.throws(() => listApiKeyMetadataForUser('test-user'), /keys array/);
    assert.equal(fs.readFileSync(filePath, 'utf8'), original);
  } finally {
    configureKeyVaultStorageDir(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});


test('backup retention never deletes another user\'s backups or user backups during legacy pruning', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chicken-backup-retention-'));
  try {
    configureStoragePaths(tempDir);
    const otherUserBackup = createBackupPointForUser('user-b', 'keep-user-b');
    for (let i = 0; i < 16; i += 1) {
      createBackupPointForUser('user-a', `user-a-${i}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }

    assert.equal(listBackupPointsForUser('user-a').length, 15);
    assert.equal(
      listBackupPointsForUser('user-b').some((backup) => backup.filename === otherUserBackup.filename),
      true
    );

    const userBackup = listBackupPointsForUser('user-b')[0];
    for (let i = 0; i < 16; i += 1) {
      createBackupPoint(`legacy-${i}`);
      await new Promise((resolve) => setTimeout(resolve, 2));
    }

    assert.equal(
      listBackupPointsForUser('user-b').some((backup) => backup.filename === userBackup.filename),
      true
    );
    assert.equal(listBackupPointsForUser('user-a').length, 15);
  } finally {
    configureStoragePaths(path.resolve(process.cwd(), '.studio_data'));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
