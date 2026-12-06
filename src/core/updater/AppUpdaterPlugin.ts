import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export interface AppUpdaterCheckResult {
  available: boolean;
  currentBuildRun: number;
  currentCommitSha: string;
  latestBuildRun: number;
  latestCommitSha: string;
  currentVersionName: string;
  latestVersionName: string;
}

export interface AppUpdaterDownloadProgress {
  receivedBytes: number;
  totalBytes: number;
  progress: number;
}

export interface AppUpdaterPlugin {
  checkForUpdate(options?: { force?: boolean }): Promise<AppUpdaterCheckResult>;
  installUpdate(): Promise<void>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: AppUpdaterDownloadProgress) => void,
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
