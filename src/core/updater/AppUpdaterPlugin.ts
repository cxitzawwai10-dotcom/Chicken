import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface AppUpdaterCheckResult {
  available: boolean;
  currentBuildRun: number;
  currentCommitSha: string;
  currentVersionName: string;
  latestBuildRun: number;
  latestCommitSha: string;
  latestVersionName: string;
  sizeBytes: number;
  downloaded: boolean;
}

export interface AppUpdaterDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  progress: number;
}

export interface AppUpdaterPlugin {
  checkForUpdate(options?: { force?: boolean }): Promise<AppUpdaterCheckResult>;
  downloadUpdate(): Promise<{ downloaded?: boolean; canceled?: boolean; buildRun?: number }>;
  cancelDownload(): Promise<{ canceled: boolean }>;
  installUpdate(): Promise<{ started: boolean; permissionRequired?: boolean }>;
  addListener(
    eventName: 'downloadProgress' | 'downloadComplete' | 'downloadCanceled' | 'installPermissionChanged',
    listenerFunc: (event: any) => void,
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
