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
import { getNativeBridgeActiveOwnerState, setNativeBridgeActiveOwnerState } from './ai/NativeAiHttpPlugin';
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
  inspectLegacyBrowserOwners?: (ownerUid: string) => string[];
  inspectLegacyBrowserOwnerCandidates?: () => string[];
}

let activeLocalSession: LocalSession | null = null;
let activeBrowserLocalSessionOwnerUid: string | null = null;
let localSessionActivationEpoch = 0;

export function setActiveBrowserLocalSessionOwnerUid(ownerUid: string | null): void {
  activeBrowserLocalSessionOwnerUid =
    typeof ownerUid === 'string' ? ownerUid.trim() || null : null;
}

export function getActiveBrowserLocalSessionOwnerUid(): string | null {
  return activeBrowserLocalSessionOwnerUid;
}

export function invalidatePendingLocalSessionActivation(): void {
  localSessionActivationEpoch += 1;
}

function findLegacyBrowserOwnerCandidates(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const prefixes = [
      'cinematic_ai_studio_projects_v1_',
      'cinematic_ai_studio_checkpoint_v1_',
      'cinematic_ai_studio_migration_recovery_v1_',
    ];
    const owners = new Set<string>();
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (!key) continue;
      for (const prefix of prefixes) {
        if (!key.startsWith(prefix)) continue;
        const ownerUid = key.slice(prefix.length).trim();
        if (ownerUid) {
          const raw = window.localStorage.getItem(key);
          if (!raw) {
            throw new Error(
              'Legacy browser storage contains an empty owner cache. Local Mode remains locked to protect existing data.'
            );
          }
          let cached: unknown;
          try {
            cached = JSON.parse(raw);
          } catch {
            throw new Error(
              'Legacy browser storage contains damaged owner data. Local Mode remains locked to protect existing data.'
            );
          }
          if (prefix === 'cinematic_ai_studio_projects_v1_') {
            const projects = (cached as { projects?: unknown } | null)?.projects;
            if (!Array.isArray(projects)) {
              throw new Error(
                'Legacy project cache has an unsupported format. Local Mode remains locked to protect existing data.'
              );
            }
            for (const project of projects) {
              if (!project || typeof project !== 'object' || Array.isArray(project)) continue;
              const declaredOwner = (project as { owner_uid?: unknown }).owner_uid;
              if (declaredOwner !== undefined && declaredOwner !== null) {
                if (typeof declaredOwner !== 'string' || !declaredOwner.trim()) {
                  throw new Error(
                    'Legacy project cache contains an ambiguous owner. Local Mode remains locked to protect existing data.'
                  );
                }
                if (declaredOwner.trim() !== ownerUid) owners.add(declaredOwner.trim());
              }
            }
          } else if (prefix === 'cinematic_ai_studio_checkpoint_v1_') {
            if (!cached || typeof cached !== 'object' || Array.isArray(cached)) {
              throw new Error(
                'Legacy checkpoint cache has an unsupported format. Local Mode remains locked to protect existing data.'
              );
            }
          } else {
            const backup = cached as { owner_uid?: unknown; projects?: unknown } | null;
            if (
              !backup ||
              backup.owner_uid !== ownerUid ||
              !Array.isArray(backup.projects)
            ) {
              throw new Error(
                'Legacy migration recovery backup is invalid. Local Mode remains locked to protect existing data.'
              );
            }
            for (const project of backup.projects) {
              if (!project || typeof project !== 'object' || Array.isArray(project)) continue;
              const declaredOwner = (project as { owner_uid?: unknown }).owner_uid;
              if (declaredOwner !== undefined && declaredOwner !== null) {
                if (typeof declaredOwner !== 'string' || !declaredOwner.trim()) {
                  throw new Error(
                    'Legacy migration recovery backup contains an ambiguous owner. Local Mode remains locked to protect existing data.'
                  );
                }
                if (declaredOwner.trim() !== ownerUid) owners.add(declaredOwner.trim());
              }
            }
          }
          owners.add(ownerUid);
        }
      }
    }

    const unscopedProjects = window.localStorage.getItem('cinematic_ai_studio_projects_v1');
    if (unscopedProjects) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(unscopedProjects);
      } catch {
        throw new Error(
          'Unscoped legacy project storage is damaged. Local Mode remains locked to protect existing data.'
        );
      }
      const projects = (parsed as { projects?: unknown } | null)?.projects;
      if (Array.isArray(projects)) {
        for (const project of projects) {
          const declaredOwner =
            project && typeof project === 'object' && !Array.isArray(project)
              ? (project as { owner_uid?: unknown }).owner_uid
              : null;
          if (typeof declaredOwner !== 'string' || !declaredOwner.trim()) {
            throw new Error(
              'Unscoped legacy project data has no verifiable owner. Local Mode remains locked to protect existing data.'
            );
          }
          owners.add(declaredOwner.trim());
        }
      } else if (parsed && typeof parsed === 'object') {
        throw new Error(
          'Unscoped legacy project storage has an unsupported format. Local Mode remains locked to protect existing data.'
        );
      }
    }

    const candidates = Array.from(owners);
    if (candidates.some((ownerUid) => !/^[A-Za-z0-9_.:-]{1,128}$/.test(ownerUid))) {
      throw new Error(
        'Legacy browser storage contains an unsupported owner identifier. Local Mode remains locked to protect existing data.'
      );
    }
    return candidates;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Local Mode remains locked')) throw err;
    // Storage access failures are not proof that no legacy data exists.
    throw new Error(
      'Unable to inspect legacy browser storage. Local Mode remains locked to protect existing data.'
    );
  }
}

function findLegacyBrowserStorageOwners(currentOwnerUid: string): string[] {
  return findLegacyBrowserOwnerCandidates().filter((ownerUid) => ownerUid !== currentOwnerUid);
}

function isValidLocalOwner(value: unknown): value is string {
  // Native may return a new device UID or adopt the single existing on-device owner
  // so projects and API-key AAD remain readable without any remote authentication.
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value.trim());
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

  const activationEpoch = localSessionActivationEpoch;
  const plugin = runtime.plugin ?? NativeDeviceIdentity;
  const browserOwnerCandidates = (
    runtime.inspectLegacyBrowserOwnerCandidates ?? findLegacyBrowserOwnerCandidates
  )();
  if (browserOwnerCandidates.length > 1) {
    throw new Error(
      'Multiple legacy browser data owners were detected. Local Mode remains locked until the owners are safely reconciled.'
    );
  }
  // The native plugin may adopt this candidate only when SQLCipher has no owner rows.
  // If SQLCipher already contains one owner, its native inventory remains authoritative.
  const result = await plugin.activateLocalSession(
    browserOwnerCandidates[0]
      ? { legacyBrowserOwnerUid: browserOwnerCandidates[0] }
      : undefined
  );
  if (
    result?.identityType !== 'device-local' ||
    result?.gatewayAuthorized !== false ||
    !isValidLocalOwner(result?.ownerUid)
  ) {
    if (activationEpoch === localSessionActivationEpoch) {
      activeLocalSession = null;
      const returnedOwner = typeof result?.ownerUid === 'string' ? result.ownerUid.trim() : null;
      if (
        returnedOwner &&
        getNativeBridgeActiveOwnerState().ownerUid === returnedOwner &&
        getNativeBridgeActiveOwnerState().sessionKind === 'local'
      ) {
        setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
      }
      await plugin.clearLocalSession().catch(() => undefined);
    }
    throw new Error(
      'Native Local Mode identity response was invalid. Local session remains locked.'
    );
  }

  // Native activation adopts a single existing on-device owner when possible. If any
  // additional owner namespaces remain, fail closed; no rows or API-key AAD are rewritten.
  try {
    const legacyBrowserOwners = (runtime.inspectLegacyBrowserOwners ?? findLegacyBrowserStorageOwners)(result.ownerUid);
    if (legacyBrowserOwners.length > 0) {
      throw new Error(
        'Existing account-scoped browser project data was detected. Local Mode remains locked until a verified, non-destructive owner migration is completed.'
      );
    }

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
    if (activationEpoch !== localSessionActivationEpoch) {
      throw err instanceof Error ? err : new Error('Local Mode activation was superseded.');
    }
    await plugin.clearLocalSession().catch(() => undefined);
    if (
      getNativeBridgeActiveOwnerState().ownerUid === result.ownerUid &&
      getNativeBridgeActiveOwnerState().sessionKind === 'local'
    ) {
      setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
    }
    activeLocalSession = null;
    throw err instanceof Error ? err : new Error('Unable to verify existing local data owners.');
  }

  if (activationEpoch !== localSessionActivationEpoch) {
    // The newer auth transition owns native teardown/activation. Do not clear its owner.
    throw new Error('Local Mode activation was superseded by a newer authentication transition.');
  }

  activeLocalSession = {
    kind: 'local',
    ownerUid: result.ownerUid.trim(),
    identityType: 'device-local',
    authenticated: false,
    gatewayAuthorized: false,
    startedAt: (runtime.now ?? (() => new Date()))().toISOString(),
  };
  setNativeBridgeActiveOwnerState({
    initialized: true,
    ownerUid: activeLocalSession.ownerUid,
    sessionKind: 'local',
  });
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
  invalidatePendingLocalSessionActivation();
  const ownerUidToClear = activeLocalSession?.ownerUid ?? null;
  activeLocalSession = null;
  activeBrowserLocalSessionOwnerUid = null;
  if (
    ownerUidToClear &&
    getNativeBridgeActiveOwnerState().ownerUid === ownerUidToClear &&
    getNativeBridgeActiveOwnerState().sessionKind === 'local'
  ) {
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
  }
  const isAvailable = runtime.isNativeAvailable ?? isNativeDeviceIdentityAvailable;
  if (!isAvailable()) return;
  const plugin = runtime.plugin ?? NativeDeviceIdentity;
  await plugin.clearLocalSession();
}

export function resetLocalSessionForTests(): void {
  activeLocalSession = null;
  activeBrowserLocalSessionOwnerUid = null;
  localSessionActivationEpoch = 0;
  setNativeBridgeActiveOwnerState({ initialized: false, ownerUid: null });
}
