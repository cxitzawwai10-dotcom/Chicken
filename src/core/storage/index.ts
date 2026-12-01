export * from './StorageRepository';
export * from './integrity';
export * from './WebIndexedDbRepository';
export * from './NativeStoragePlugin';
export * from './NativeSqliteRepository';
export * from './storageMigration';

import { Capacitor } from '@capacitor/core';
import { isNativeStorageAvailable } from './NativeStoragePlugin';
import { NativeSqliteRepository } from './NativeSqliteRepository';
import type { StorageRepository } from './StorageRepository';
import { WebIndexedDbRepository } from './WebIndexedDbRepository';
import type { NativeStoragePlugin } from './NativeStoragePlugin';

export interface StorageFactoryRuntime {
  isNativePlatform?: () => boolean;
  isNativeStorageAvailable?: () => boolean;
  nativePlugin?: NativeStoragePlugin;
}

let sharedRepository: StorageRepository | null = null;
let sharedRepositoryBackend: 'sqlite_cipher' | 'indexeddb' | null = null;

export function isDualModeNativeEnvironment(runtime?: StorageFactoryRuntime): boolean {
  try {
    if (runtime?.isNativePlatform) {
      return Boolean(runtime.isNativePlatform());
    }
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function assertDualModeStorageReady(runtime?: StorageFactoryRuntime): boolean {
  const isNativeEnv = isDualModeNativeEnvironment(runtime);
  const nativePluginReady = runtime?.isNativeStorageAvailable
    ? runtime.isNativeStorageAvailable()
    : isNativeStorageAvailable();

  if (isNativeEnv && !nativePluginReady) {
    throw new Error(
      'Native SQLCipher storage is required on Android, but the NativeStorage plugin is unavailable. Silent fallback to unencrypted WebView storage is blocked.'
    );
  }
  return isNativeEnv || nativePluginReady;
}

export function createStorageRepository(runtime?: StorageFactoryRuntime): StorageRepository {
  const useNative = assertDualModeStorageReady(runtime);
  if (useNative) {
    return new NativeSqliteRepository(
      runtime?.nativePlugin ? { plugin: runtime.nativePlugin } : undefined
    );
  }
  return new WebIndexedDbRepository();
}

export function getSharedStorageRepository(runtime?: StorageFactoryRuntime): StorageRepository {
  const expectedBackend = assertDualModeStorageReady(runtime) ? 'sqlite_cipher' : 'indexeddb';
  if (!sharedRepository || sharedRepositoryBackend !== expectedBackend) {
    sharedRepository = createStorageRepository(runtime);
    sharedRepositoryBackend = sharedRepository.backend;
  }
  return sharedRepository;
}

export function resetSharedStorageRepositoryForTests(): void {
  sharedRepository = null;
  sharedRepositoryBackend = null;
}
