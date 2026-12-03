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
import { isNativeStorageAvailable, NativeStorage, type NativeOwnerNamespaceInventory } from './storage/NativeStoragePlugin';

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
  inspectOwnerNamespaces?: () => Promise<{ owners: NativeOwnerNamespaceInventory[] }>;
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
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
    await plugin.clearLocalSession().catch(() => undefined);
    throw new Error(
      'Native Local Mode identity response was invalid. Local session remains locked.'
    );
  }

  // Never silently switch owner namespaces when legacy Firebase-owned records exist.
  // Inventory is read-only and reports counts only; actual migration requires a separate
  // backup + transaction + API-key re-sealing flow.
  try {
    const inspect = runtime.inspectOwnerNamespaces ??
      (isNativeStorageAvailable()
        ? () => NativeStorage.inspectOwnerNamespaces()
        : null);
    if (inspect) {
      const inventory = await inspect();
      const legacyOwners = inventory.owners.filter((entry) => {
        if (entry.owner_uid === result.ownerUid) return false;
        return Object.entries(entry).some(
          ([key, value]) => key.endsWith('_count') && typeof value === 'number' && value > 0
        );
      });
      if (legacyOwners.length > 0) {
        throw new Error(
          'Existing account-owned local data was detected. Local Mode remains locked until a verified, non-destructive owner migration is completed.'
        );
      }
    } else if (!runtime.inspectOwnerNamespaces) {
      throw new Error(
        'Encrypted storage inventory is unavailable. Local Mode remains locked to protect existing data.'
      );
    }
  } catch (err) {
    await plugin.clearLocalSession().catch(() => undefined);
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
    activeLocalSession = null;
    throw err instanceof Error ? err : new Error('Unable to verify existing local data owners.');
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
