import { Capacitor, registerPlugin } from '@capacitor/core';

/**
 * Android-owned Local Mode identity.
 *
 * The native plugin creates/loads the owner UID from Android Keystore-backed
 * storage. JavaScript must never supply an owner UID. The returned identity is
 * a local SQLCipher namespace only, not a credential for remote APIs or Gateway.
 */
export interface NativeDeviceIdentitySession {
  ownerUid: string;
  identityType: 'device-local';
  gatewayAuthorized: false;
}

export interface NativeDeviceIdentityPlugin {
  activateLocalSession(): Promise<NativeDeviceIdentitySession>;
  clearLocalSession(): Promise<{ ownerUid: string | null }>;
}

export const NativeDeviceIdentity =
  registerPlugin<NativeDeviceIdentityPlugin>('NativeDeviceIdentity');

export function isNativeDeviceIdentityAvailable(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() &&
      typeof Capacitor.isPluginAvailable === 'function' &&
      Capacitor.isPluginAvailable('NativeDeviceIdentity')
    );
  } catch {
    return false;
  }
}
