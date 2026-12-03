import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Native Android Local Mode identity bridge.
 *
 * The native layer generates and persists the owner namespace in Android Keystore-backed
 * storage. The returned identifier is local-only and MUST NOT be used as Gateway/server
 * authentication. Existing Firebase owner data is not migrated by this bridge.
 */
export interface NativeDeviceIdentityPlugin {
  activateLocalSession(): Promise<{
    ownerUid: string;
    identityType: 'device-local';
    gatewayAuthorized: false;
  }>;
  clearLocalSession(): Promise<{ ownerUid: string | null }>;
}

export const NativeDeviceIdentity = registerPlugin<NativeDeviceIdentityPlugin>(
  'NativeDeviceIdentity'
);

export function isNativeDeviceIdentityAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      Capacitor.isPluginAvailable('NativeDeviceIdentity')
    );
  } catch {
    return false;
  }
}
