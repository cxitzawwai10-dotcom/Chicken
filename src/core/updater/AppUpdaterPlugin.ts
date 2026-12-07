import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface AppUpdaterCheckResult {
  available: boolean;
  currentBuildRun: number;
  currentCommitSha: string;
  currentVersionName: string;
  currentVersionCode: number;
  latestBuildRun: number;
  latestCommitSha: string;
  latestVersionName: string;
  latestVersionCode: number;
  sizeBytes: number;
  downloaded: boolean;
  updaterConfigured?: boolean;
}

export interface AppUpdaterDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  progress: number;
}

export interface InstalledAndroidVersion {
  versionName: string;
  versionCode: number;
}

export interface AppUpdaterPlugin {
  getInstalledVersion(): Promise<InstalledAndroidVersion>;
  checkForUpdate(options?: { force?: boolean }): Promise<AppUpdaterCheckResult>;
  downloadUpdate(): Promise<{ downloaded?: boolean; canceled?: boolean; buildRun?: number }>;
  cancelDownload(): Promise<{ canceled: boolean }>;
  installUpdate(): Promise<{ started: boolean; permissionRequired?: boolean }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: AppUpdaterDownloadProgress) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'downloadComplete' | 'downloadCanceled' | 'installPermissionChanged',
    listenerFunc: (event: { ready?: boolean; canceled?: boolean; granted?: boolean; buildRun?: number }) => void,
  ): Promise<PluginListenerHandle>;
}

export const AppUpdater = registerPlugin<AppUpdaterPlugin>('AppUpdater');

export function isAppUpdaterAvailable(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('AppUpdater');
  } catch {
    return false;
  }
}
