import { Capacitor } from '@capacitor/core';
import { clearActiveAiSelection } from './ai/activeSelectionStore';
import { syncNativeVaultActiveOwner, type KeyVaultClientRuntime } from './ai/keyVaultClient';
import { isNativeAiHttpAvailable } from './ai/NativeAiHttpPlugin';
import { isNativeKeyVaultAvailable } from './ai/NativeKeyVaultPlugin';
import {
  assertDualModeStorageReady,
  isDualModeNativeEnvironment,
  type StorageFactoryRuntime,
} from './storage';

export type AuthTransitionAbortHook = (reason: string) => void;

export interface AuthNativeLifecycleRuntime {
  isNativeEnvironment?: () => boolean;
  assertNativeStorageReady?: () => void;
  syncNativeOwner?: (ownerUid: string | null) => Promise<void>;
  clearSelection?: () => void;
}

let sessionEpoch = 0;
let trackedActiveUid: string | null = null;
const abortHooks = new Set<AuthTransitionAbortHook>();

function defaultIsNativeEnvironment(): boolean {
  try {
    return (
      isDualModeNativeEnvironment() ||
      Capacitor.isNativePlatform() ||
      isNativeKeyVaultAvailable() ||
      isNativeAiHttpAvailable()
    );
  } catch {
    return false;
  }
}

export function getAuthSessionEpoch(): number {
  return sessionEpoch;
}

export function getTrackedAuthSessionUid(): string | null {
  return trackedActiveUid;
}

export function isAuthSessionActive(expectedUid: string | null | undefined, expectedEpoch: number): boolean {
  const cleanUid = typeof expectedUid === 'string' ? expectedUid.trim() || null : null;
  if (!cleanUid) return false;
  return trackedActiveUid === cleanUid && sessionEpoch === expectedEpoch;
}

export function shouldPersistNativePipelineResult(params: {
  expectedUid: string | null | undefined;
  expectedEpoch: number;
  suppressPersistOnAbort?: boolean;
}): boolean {
  if (params.suppressPersistOnAbort) {
    return false;
  }
  return isAuthSessionActive(params.expectedUid, params.expectedEpoch);
}

export function registerAuthTransitionAbortHook(hook: AuthTransitionAbortHook): () => void {
  abortHooks.add(hook);
  return () => {
    abortHooks.delete(hook);
  };
}

export function abortAllTrackedWork(reason = 'AUTH_SESSION_CHANGED'): void {
  for (const hook of Array.from(abortHooks)) {
    try {
      hook(reason);
    } catch {
      // Never let a single hook prevent full cleanup across other active requests
    }
  }
}

export function resetAuthNativeLifecycleForTests(): void {
  sessionEpoch = 0;
  trackedActiveUid = null;
  abortHooks.clear();
}

export interface AuthSessionTransitionResult {
  ownerUid: string | null;
  previousUid: string | null;
  epoch: number;
  isNative: boolean;
  switchedAccount: boolean;
  loggedOut: boolean;
}

/**
 * Coordinates atomic authentication transitions across:
 * 1. In-flight AI request cancellation
 * 2. In-memory active BYOK selection/model-discovery teardown
 * 3. Native Keystore / SQLCipher ActiveSessionOwnerHolder synchronization (fail-closed)
 *
 * Must finish BEFORE the UI enters workspace readiness on native Android.
 */
export async function handleAuthSessionTransition(
  nextUid: string | null | undefined,
  options?: {
    previousUid?: string | null;
    storageRuntime?: StorageFactoryRuntime;
    keyVaultRuntime?: KeyVaultClientRuntime;
    lifecycleRuntime?: AuthNativeLifecycleRuntime;
  }
): Promise<AuthSessionTransitionResult> {
  const cleanNextUid = typeof nextUid === 'string' ? nextUid.trim() || null : null;
  const previousUid =
    options?.previousUid !== undefined ? options.previousUid?.trim() || null : trackedActiveUid;
  const switchedAccount = Boolean(previousUid && cleanNextUid && previousUid !== cleanNextUid);
  const loggedOut = !cleanNextUid;

  const isNative = options?.lifecycleRuntime?.isNativeEnvironment
    ? options.lifecycleRuntime.isNativeEnvironment()
    : options?.storageRuntime
    ? isDualModeNativeEnvironment(options.storageRuntime)
    : defaultIsNativeEnvironment();

  const clearSelection =
    options?.lifecycleRuntime?.clearSelection ?? (() => clearActiveAiSelection(null, false));
  const syncOwner =
    options?.lifecycleRuntime?.syncNativeOwner ??
    ((uid: string | null) => syncNativeVaultActiveOwner(uid, options?.keyVaultRuntime));
  const checkNativeStorage =
    options?.lifecycleRuntime?.assertNativeStorageReady ??
    (() => assertDualModeStorageReady(options?.storageRuntime));

  // Bump epoch immediately on logout or account switch so in-flight responses cannot commit
  if (loggedOut || switchedAccount || previousUid !== cleanNextUid) {
    sessionEpoch += 1;
  }
  const activeEpoch = sessionEpoch;

  if (loggedOut) {
    trackedActiveUid = null;
    abortAllTrackedWork('USER_SIGNED_OUT');
    clearSelection();
    await syncOwner(null);
    return {
      ownerUid: null,
      previousUid,
      epoch: activeEpoch,
      isNative,
      switchedAccount: false,
      loggedOut: true,
    };
  }

  // If switching from account A -> B, fail-closed tear down A first before activating B
  if (switchedAccount) {
    trackedActiveUid = null;
    abortAllTrackedWork('ACCOUNT_SWITCHED');
    clearSelection();
    await syncOwner(null);
    if (sessionEpoch !== activeEpoch) {
      return {
        ownerUid: trackedActiveUid,
        previousUid,
        epoch: sessionEpoch,
        isNative,
        switchedAccount,
        loggedOut: trackedActiveUid === null,
      };
    }
  }

  if (isNative) {
    try {
      checkNativeStorage();
      await syncOwner(cleanNextUid);
    } catch (err) {
      if (sessionEpoch === activeEpoch) {
        trackedActiveUid = null;
        sessionEpoch += 1;
        clearSelection();
        await syncOwner(null).catch(() => undefined);
      }
      throw err instanceof Error
        ? err
        : new Error('Native security storage initialization failed for authenticated user.');
    }
  } else {
    // Web mode keeps in-memory bridge owner helper synchronized only when needed
    await syncOwner(cleanNextUid).catch(() => undefined);
  }

  // If logout or another account transition happened while awaiting syncOwner, fail closed and restore winning owner
  if (sessionEpoch !== activeEpoch) {
    await syncOwner(trackedActiveUid).catch(() => undefined);
    return {
      ownerUid: trackedActiveUid,
      previousUid,
      epoch: sessionEpoch,
      isNative,
      switchedAccount,
      loggedOut: trackedActiveUid === null,
    };
  }

  trackedActiveUid = cleanNextUid;
  return {
    ownerUid: cleanNextUid,
    previousUid,
    epoch: sessionEpoch,
    isNative,
    switchedAccount,
    loggedOut: false,
  };
}
