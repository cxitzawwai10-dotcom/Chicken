import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Native Android Local Mode identity bridge.
 *
 * The native layer persists the owner namespace in Android Keystore-backed storage. It
 * generates a device UID for an empty database or adopts one existing on-device owner
 * unchanged. The returned identifier is local-only and MUST NOT be used as Gateway/server
 * authentication.
 */
export interface NativeDeviceIdentityPlugin {
  activateLocalSession(options?: { legacyBrowserOwnerUid?: string }): Promise<{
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
