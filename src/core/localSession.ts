/**
 * Explicit Local Mode session boundary.
 *
 * A LocalSession is deliberately NOT a Firebase User and carries no remote
 * authentication claims. It can authorize only native, device-scoped storage.
 * Gateway/API requests must continue to use a separately verified server session.
 */
import {
  isNativeDeviceIdentityAvailable,
  NativeDeviceIdentity,
  type NativeDeviceIdentityPlugin,
} from './NativeDeviceIdentityPlugin';
import { setNativeBridgeActiveOwnerState } from './ai/NativeAiHttpPlugin';

export interface LocalSession {
  kind: 'local';
  ownerUid: string;
  identityType: 'device-local';
  authenticated: false;
  gatewayAuthorized: false;
  startedAt: string;
}

export interface LocalSessionRuntime {
  isNativeAvailable?: () => boolean;
  plugin?: NativeDeviceIdentityPlugin;
  now?: () => Date;
}

let activeLocalSession: LocalSession | null = null;

function isValidDeviceOwner(value: unknown): value is string {
  return typeof value === 'string' && /^device_[0-9a-f-]{36}$/i.test(value.trim());
}

/**
 * Starts a Local Mode session only through the native Android identity provider.
 * Browser/localStorage identities are intentionally not accepted as native
 * storage credentials. No Firebase state is fabricated or modified here.
 */
export async function activateLocalSession(
  runtime: LocalSessionRuntime = {}
): Promise<LocalSession> {
  const isAvailable = runtime.isNativeAvailable ?? isNativeDeviceIdentityAvailable;
  if (!isAvailable()) {
    throw new Error(
      'Local Mode requires the native Android Device Identity plugin. No Firebase session was changed.'
    );
  }

  const plugin = runtime.plugin ?? NativeDeviceIdentity;
  const result = await plugin.activateLocalSession();
  if (
    result?.identityType !== 'device-local' ||
    result?.gatewayAuthorized !== false ||
    !isValidDeviceOwner(result?.ownerUid)
  ) {
    activeLocalSession = null;
    throw new Error(
      'Native Local Mode identity response was invalid. Local session remains locked.'
    );
  }

  activeLocalSession = {
    kind: 'local',
    ownerUid: result.ownerUid.trim(),
    identityType: 'device-local',
    authenticated: false,
    gatewayAuthorized: false,
    startedAt: (runtime.now ?? (() => new Date()))().toISOString(),
  };
  setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: activeLocalSession.ownerUid });
  return { ...activeLocalSession };
}

/**
 * Clears the in-memory LocalSession. Native owner teardown is handled separately
 * by clearNativeLocalSession so callers can await the Android lock operation.
 */
export function getActiveLocalSession(): LocalSession | null {
  return activeLocalSession ? { ...activeLocalSession } : null;
}

export async function clearNativeLocalSession(
  runtime: LocalSessionRuntime = {}
): Promise<void> {
  activeLocalSession = null;
  setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
  const isAvailable = runtime.isNativeAvailable ?? isNativeDeviceIdentityAvailable;
  if (!isAvailable()) return;
  const plugin = runtime.plugin ?? NativeDeviceIdentity;
  await plugin.clearLocalSession();
}

export function resetLocalSessionForTests(): void {
  activeLocalSession = null;
}
