import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ModelDiscoveryResult, PublicApiKeyMetadata } from '../apiManager';
import type { AiProviderId } from '../ai/types';

/**
 * Typed Capacitor plugin contract for Stage 3 Android Keystore AES-GCM API Key Vault.
 *
 * SECURITY INVARIANT:
 * - `rawSecret` may cross JS -> Native ONLY ONCE during `saveKey` or explicit key rotation
 *   inside `updateKey`, where native Kotlin immediately seals it with Android Keystore AES-GCM.
 * - `setActiveOwner` requires a Firebase ID token verified natively against Identity Toolkit before unlocking an owner UID.
 * - `rawSecret` is NEVER returned to JavaScript, NEVER written to SQLite plaintext, logs, or backups.
 * - `testConnectionAndDiscoverModels` and `NativeAiHttpPlugin.executeRequest` accept `keyId`
 *   (+ `ownerUid`) ONLY and resolve secrets inside Kotlin.
 */
export interface NativeKeyVaultPlugin {
  setActiveOwner(options: {
    ownerUid: string | null;
    idToken?: string;
    firebaseApiKey?: string;
  }): Promise<{ ownerUid: string | null }>;

  listKeys(options: { ownerUid: string }): Promise<{ keys: PublicApiKeyMetadata[] }>;

  saveKey(options: {
    ownerUid: string;
    provider: AiProviderId;
    rawSecret: string;
    label?: string;
    apiBaseUrl?: string | null;
    providerLabel?: string | null;
  }): Promise<{ key: PublicApiKeyMetadata }>;

  updateKey(options: {
    ownerUid: string;
    keyId: string;
    label?: string;
    rawSecret?: string;
    apiBaseUrl?: string | null;
    providerLabel?: string | null;
  }): Promise<{ key: PublicApiKeyMetadata }>;

  deleteKey(options: { ownerUid: string; keyId: string }): Promise<{ deleted: boolean }>;

  testConnectionAndDiscoverModels(options: {
    ownerUid: string;
    keyId: string;
    refresh?: boolean;
  }): Promise<{ result: ModelDiscoveryResult; key: PublicApiKeyMetadata }>;
}

export const NativeKeyVault = registerPlugin<NativeKeyVaultPlugin>('NativeKeyVault');

export function isNativeKeyVaultAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === 'function' &&
      Capacitor.isPluginAvailable('NativeKeyVault')
    );
  } catch {
    return false;
  }
}
