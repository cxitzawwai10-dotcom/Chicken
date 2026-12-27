import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const nativeRuntimeId = '\0ui-smoke-native-runtime';

const nativeRuntimeSource = String.raw`
const state = {
  ownerUid: 'ui_smoke_owner',
  projects: new Map(),
  workspace: null,
  backups: [],
  checkpoints: [],
  revisions: [],
  telemetry: [],
};
const clone = (value) => value == null ? value : structuredClone(value);
globalThis.__uiSmokeNativeAiCalls = 0;
globalThis.__uiSmokeNativeKeyVaultListCalls = 0;
globalThis.__uiSmokeUpdaterChecks = 0;

export const NativeDeviceIdentity = {
  async activateLocalSession() {
    return { ownerUid: state.ownerUid, identityType: 'device-local', gatewayAuthorized: false };
  },
  async clearLocalSession() { return { ownerUid: null }; },
};
export const isNativeDeviceIdentityAvailable = () => true;

let bridgeOwnerState = { initialized: false, ownerUid: null };
export function setNativeBridgeActiveOwnerState(value) {
  bridgeOwnerState = { initialized: Boolean(value.initialized), ownerUid: value.ownerUid ?? null,
    ...(value.sessionKind ? { sessionKind: value.sessionKind } : {}) };
}
export function getNativeBridgeActiveOwnerState() { return { ...bridgeOwnerState }; }
export function resetNativeBridgeActiveOwnerStateForTests() {
  bridgeOwnerState = { initialized: false, ownerUid: null };
}

export const NativeAiHttp = {
  async executeRequest() {
    globalThis.__uiSmokeNativeAiCalls += 1;
    throw new Error('UI smoke blocks all provider transport.');
  },
  async streamRequest() {
    globalThis.__uiSmokeNativeAiCalls += 1;
    throw new Error('UI smoke blocks all provider transport.');
  },
  async cancelRequest() { return { cancelled: false }; },
};
export const isNativeAiHttpAvailable = () => true;

export const NativeKeyVault = {
  async setActiveOwner({ ownerUid }) { return { ownerUid }; },
  async listKeys() {
    globalThis.__uiSmokeNativeKeyVaultListCalls += 1;
    return { keys: [] };
  },
  async saveKey() { throw new Error('UI smoke never creates API keys.'); },
  async updateKey() { throw new Error('UI smoke never changes API keys.'); },
  async deleteKey() { return { deleted: false }; },
  async testConnectionAndDiscoverModels() {
    throw new Error('UI smoke never tests provider credentials.');
  },
};
export const isNativeKeyVaultAvailable = () => true;

const statsFor = (ownerUid) => ({
  backend: 'sqlite_cipher',
  owner_uid: ownerUid,
  projects_count: state.projects.size,
  chapters_count: 0,
  parts_count: 0,
  scenes_count: 0,
  shots_count: 0,
  checkpoints_count: state.checkpoints.length,
  backups_count: state.backups.length,
  backups_bytes: 0,
  has_animation_references: false,
});

const storageMethods = {
  async inspectOwnerNamespaces() { return { owners: [] }; },
  async getWorkspaceState() { return { state: clone(state.workspace) }; },
  async saveWorkspaceState({ state: value }) {
    state.workspace = clone(value);
    return { state: clone(value) };
  },
  async listProjects() { return { projects: [...state.projects.values()].map(clone) }; },
  async getProject({ projectId }) { return { project: clone(state.projects.get(projectId) ?? null) }; },
  async saveProjectAtomic({ ownerUid, project }) {
    const saved = { ...clone(project), owner_uid: ownerUid };
    state.projects.set(saved.project.project_id, saved);
    return { project: clone(saved) };
  },
  async deleteProject({ projectId }) { return { deleted: state.projects.delete(projectId) }; },
  async getProjectChapters() { return { chapters: [] }; },
  async saveChapterPartAtomic({ part }) { return { part: clone(part) }; },
  async getProjectScenesAndShots() { return { scenes: [], shots: [] }; },
  async saveCheckpoint({ record }) {
    state.checkpoints.push(clone(record));
    return { record: clone(record) };
  },
  async getLatestCheckpoint() { return { record: null }; },
  async listCheckpoints() { return { records: [...state.checkpoints].map(clone) }; },
  async saveRevisionSnapshot({ record }) {
    state.revisions.push(clone(record));
    return { record: clone(record) };
  },
  async listRevisionSnapshots() { return { records: [...state.revisions].map(clone) }; },
  async getAnimationReferenceLibrary() { return { library: null }; },
  async saveAnimationReferenceLibrary({ ownerUid, library }) {
    return { record: { owner_uid: ownerUid, library: clone(library), updated_at: new Date().toISOString() } };
  },
  async saveBackupRecord({ manifest }) {
    state.backups = [clone(manifest), ...state.backups.filter((item) => item.backup_id !== manifest.backup_id)];
    return { manifest: clone(manifest) };
  },
  async listBackups() { return { backups: [...state.backups].map(clone) }; },
  async getBackupRecord() { return { row: null }; },
  async restoreProjectsAtomic({ projects, activeProjectId }) {
    state.projects = new Map(projects.map((project) => [project.project.project_id, clone(project)]));
    return { active_project_id: activeProjectId, projects_count: state.projects.size };
  },
  async appendTelemetryEvent({ event }) { state.telemetry.push(clone(event)); },
  async listTelemetryEvents() { return { events: [...state.telemetry].map(clone) }; },
  async getStorageStats({ ownerUid }) { return { stats: statsFor(ownerUid) }; },
  async close() {},
};
export const NativeStorage = new Proxy(storageMethods, {
  get(target, property) {
    if (property in target) return target[property];
    return async () => { throw new Error('Unexpected NativeStorage call in UI smoke: ' + String(property)); };
  },
});
export const isNativeStorageAvailable = () => true;

const updaterResult = {
  available: false,
  currentBuildRun: 0,
  currentCommitSha: 'ui-smoke',
  currentVersionName: 'ui-smoke',
  currentVersionCode: 0,
  latestBuildRun: 0,
  latestCommitSha: '',
  latestVersionName: '',
  latestVersionCode: 0,
  sizeBytes: 0,
  downloaded: false,
  updaterConfigured: false,
};
export const AppUpdater = {
  async getInstalledVersion() { return { versionName: 'ui-smoke', versionCode: 0 }; },
  async checkForUpdate() {
    globalThis.__uiSmokeUpdaterChecks += 1;
    return { ...updaterResult };
  },
  async downloadUpdate() { return { downloaded: false }; },
  async cancelDownload() { return { canceled: true }; },
  async installUpdate() { return { started: false }; },
  async addListener() { return { remove: async () => undefined }; },
};
export const isAppUpdaterAvailable = () => true;
`;

export default defineConfig({
  root: projectRoot,
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'ui-smoke-native-runtime-virtual-module',
      enforce: 'pre',
      resolveId: {
        order: 'pre',
        handler(source) {
        const cleanSource = source.split('?')[0].split('#')[0];
        const importName = cleanSource.split('/').pop() ?? cleanSource;
        const moduleName = ['.ts', '.tsx', '.js', '.mjs'].reduce(
          (name, extension) => name.endsWith(extension) ? name.slice(0, -extension.length) : name,
          importName,
        );
        if ([
          'NativeDeviceIdentityPlugin',
          'NativeStoragePlugin',
          'NativeAiHttpPlugin',
          'NativeKeyVaultPlugin',
          'AppUpdaterPlugin',
        ].includes(moduleName)) {
          return nativeRuntimeId;
        }
        return null;
        },
      },
      load(id) {
        if (id === nativeRuntimeId) return nativeRuntimeSource;
        return null;
      },
    },
  ],
  resolve: {
    alias: [
      { find: /NativeDeviceIdentityPlugin/, replacement: nativeRuntimeId },
      { find: /NativeStoragePlugin/, replacement: nativeRuntimeId },
      { find: /NativeAiHttpPlugin/, replacement: nativeRuntimeId },
      { find: /NativeKeyVaultPlugin/, replacement: nativeRuntimeId },
      { find: /AppUpdaterPlugin/, replacement: nativeRuntimeId },
      { find: '@', replacement: projectRoot },
    ],
    dedupe: ['react', 'react-dom'],
  },
  define: {
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(''),
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'motion/react'],
  },
  server: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    hmr: false,
  },
});
