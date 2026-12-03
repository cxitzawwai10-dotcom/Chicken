import { Capacitor } from '@capacitor/core';
import firebaseConfig from '../../../firebase-applet-config.json';
import type { apiFetch } from '../../lib/apiClient';
import {
  sanitizeModelDiscoveryResult,
  sanitizePublicApiKeyList,
  sanitizePublicApiKeyMetadata,
  validateCustomBaseUrlInputClient,
  validateKeyLabelClient,
  validateRawApiKeyInputClient,
  type ApiManagerProvider,
  type ModelDiscoveryResult,
  type ProviderModelDefinition,
  type PublicApiKeyMetadata,
} from '../apiManager';
import { assignSequentialKeyNames } from '../apiKeyNaming';
import { getCachedVaultKeysForUser, getServerGatewayEnabled, setCachedVaultKeysForUser } from './activeSelectionStore';
import { scrubSecretsFromText } from './errors';
import { getActiveLocalSession } from '../localSession';
import { getProviderModelsCatalog } from './models';
import {
  getNativeBridgeActiveOwnerState,
  setNativeBridgeActiveOwnerState,
} from './NativeAiHttpPlugin';
import {
  isNativeKeyVaultAvailable,
  NativeKeyVault,
  type NativeKeyVaultPlugin,
} from './NativeKeyVaultPlugin';

export interface KeyVaultClientRuntime {
  nativePlugin?: NativeKeyVaultPlugin;
  nativeAvailable?: () => boolean;
  isNativePlatform?: () => boolean;
  fetchImpl?: typeof apiFetch;
  getIdToken?: (ownerUid: string) => Promise<string>;
}

async function getFetchImpl(runtime?: KeyVaultClientRuntime): Promise<typeof apiFetch> {
  if (runtime?.fetchImpl) {
    return runtime.fetchImpl;
  }
  const mod = await import('../../lib/apiClient');
  return mod.apiFetch;
}

function isRunningOnNativePlatform(runtime?: KeyVaultClientRuntime): boolean {
  try {
    return (runtime?.isNativePlatform ?? (() => Capacitor.isNativePlatform()))();
  } catch {
    return false;
  }
}

function resolveUseNative(runtime?: KeyVaultClientRuntime): boolean {
  // A device-local session has no remote authentication credential. Never route its
  // key operations through the Firebase-protected Server Gateway, even if the saved
  // preference is ON; fail explicitly rather than silently changing the user's mode.
  if (getActiveLocalSession()) {
    if (getServerGatewayEnabled()) {
      throw new Error(
        'Server Gateway is unavailable in Local Mode until secure device-key authentication is configured. Turn Gateway OFF to use Native Direct.'
      );
    }
    const localNativeAvailable = (runtime?.nativeAvailable ?? isNativeKeyVaultAvailable)();
    if (!localNativeAvailable) {
      throw new Error('Native Android KeyVault is required for Local Mode. Refusing server fallback.');
    }
    return true;
  }

  // Gateway mode uses the authenticated server-side encrypted vault. Android's local
  // Keystore records are intentionally not assumed to exist in the server vault.
  if (getServerGatewayEnabled()) return false;

  const nativeAvail = (runtime?.nativeAvailable ?? isNativeKeyVaultAvailable)();
  if (nativeAvail) return true;
  if (isRunningOnNativePlatform(runtime)) {
    throw new Error(
      'Native Android KeyVault plugin (NativeKeyVault) is unavailable. Refusing web gateway fallback on Android.'
    );
  }
  return false;
}

function getNativePlugin(runtime?: KeyVaultClientRuntime): NativeKeyVaultPlugin {
  return runtime?.nativePlugin ?? NativeKeyVault;
}

async function getFirebaseIdTokenForOwner(
  ownerUid: string,
  runtime?: KeyVaultClientRuntime
): Promise<string> {
  if (runtime?.getIdToken) {
    const token = await runtime.getIdToken(ownerUid);
    if (typeof token === 'string' && token.trim()) return token.trim();
    throw new Error('A valid Firebase ID token is required to unlock the native API Key Vault.');
  }

  const { auth } = await import('../../lib/firebase');
  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== ownerUid) {
    throw new Error('The active Firebase account does not match the requested native vault owner.');
  }
  const token = await currentUser.getIdToken(true);
  if (!token.trim()) {
    throw new Error('Firebase did not provide an ID token for native vault verification.');
  }
  return token;
}


function assertNativeVaultOwnerAuthorized(requestedUid: string): void {
  const state = getNativeBridgeActiveOwnerState();
  if (!state.initialized) return;
  if (!state.ownerUid) {
    throw new Error('Active user session is required to access the native API Key Vault.');
  }
  if (state.ownerUid !== requestedUid) {
    throw new Error('Owner identity mismatch: cannot access API keys for a different user.');
  }
}

export async function syncNativeVaultActiveOwner(
  ownerUid: string | null,
  runtime?: KeyVaultClientRuntime
): Promise<void> {
  const cleanUid = typeof ownerUid === 'string' ? ownerUid.trim() || null : null;

  if (cleanUid === null) {
    // Logout must lock the Android Keystore even when Server Gateway is selected.
    // Clear the JS-side owner immediately, then best-effort clear the native owner.
    const nativeAvailable = (runtime?.nativeAvailable ?? isNativeKeyVaultAvailable)();
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
    if (nativeAvailable) {
      try {
        await getNativePlugin(runtime).setActiveOwner({ ownerUid: null });
      } catch {
        // Non-fatal if the native bridge is already tearing down.
      }
    }
    return;
  }

  const nativeAvailable = (runtime?.nativeAvailable ?? isNativeKeyVaultAvailable)();
  if (!nativeAvailable) {
    // A Gateway-only Android build may not include the Native KeyVault plugin. Do not
    // block Gateway sign-in; if the user later switches OFF, Native mode will fail closed.
    if (getServerGatewayEnabled()) return;
    if (isRunningOnNativePlatform(runtime)) {
      throw new Error('Native Android KeyVault plugin (NativeKeyVault) is unavailable.');
    }
    return;
  }

  // Keep the device-local vault owner synchronized even while Gateway mode is selected,
  // so switching back to Native Direct does not leave the native vault locked.
  const nativePlugin = getNativePlugin(runtime);
  try {
    const idToken = await getFirebaseIdTokenForOwner(cleanUid, runtime);
    const res = await nativePlugin.setActiveOwner({
      ownerUid: cleanUid,
      idToken,
      firebaseApiKey: firebaseConfig.apiKey,
    });
    const confirmedUid = typeof res?.ownerUid === 'string' ? res.ownerUid.trim() || null : null;
    if (confirmedUid !== cleanUid) {
      setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
      throw new Error('Native KeyVault active owner confirmation mismatched verified Firebase user.');
    }
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: cleanUid });
  } catch (err) {
    // The native plugin clears the owner before verification and uses a generation guard;
    // do not issue a second teardown here because it could cancel a newer account transition.
    setNativeBridgeActiveOwnerState({ initialized: true, ownerUid: null });
    throw err instanceof Error ? err : new Error('Failed to verify and synchronize native KeyVault owner.');
  }
}

export async function listVaultKeys(
  ownerUid: string,
  runtime?: KeyVaultClientRuntime
): Promise<PublicApiKeyMetadata[]> {
  const uid = ownerUid?.trim();
  if (!uid) return [];

  if (resolveUseNative(runtime)) {
    assertNativeVaultOwnerAuthorized(uid);
    const res = await getNativePlugin(runtime).listKeys({ ownerUid: uid });
    const clean = assignSequentialKeyNames(sanitizePublicApiKeyList(res.keys));
    setCachedVaultKeysForUser(uid, clean);
    return clean;
  }

  const doFetch = await getFetchImpl(runtime);
  const res = await doFetch('/api/keys');
  const data = (await res.json().catch(() => ({}))) as {
    keys?: unknown;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(scrubSecretsFromText(data.error || 'Failed to load saved API keys.'));
  }
  const clean = assignSequentialKeyNames(sanitizePublicApiKeyList(data.keys));
  setCachedVaultKeysForUser(uid, clean);
  return clean;
}

export async function saveVaultKey(
  params: {
    ownerUid: string;
    provider: ApiManagerProvider;
    rawSecret: string;
    label?: string;
    apiBaseUrl?: string | null;
    providerLabel?: string | null;
    onSecretCleared?: () => void;
  },
  runtime?: KeyVaultClientRuntime
): Promise<PublicApiKeyMetadata> {
  const uid = params.ownerUid?.trim();
  if (!uid) {
    throw new Error('Authenticated user account is required to save an API key.');
  }

  const secretCheck = validateRawApiKeyInputClient(params.rawSecret);
  if (!secretCheck.valid) {
    throw new Error(secretCheck.error);
  }

  let cleanLabel: string | undefined;
  if (params.label !== undefined) {
    const labelCheck = validateKeyLabelClient(params.label);
    if (!labelCheck.valid) {
      throw new Error(labelCheck.error);
    }
    if (labelCheck.value) {
      cleanLabel = labelCheck.value;
    }
  }

  let cleanBaseUrl: string | null = null;
  if (params.provider === 'Custom') {
    const urlCheck = validateCustomBaseUrlInputClient(params.apiBaseUrl ?? '', { required: true });
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error);
    }
    cleanBaseUrl = urlCheck.value;
  }

  if (resolveUseNative(runtime)) {
    assertNativeVaultOwnerAuthorized(uid);
    // rawSecret crosses JS-to-native bridge transiently once so Android Keystore encrypts it at rest
    let transientSecret: string | undefined = secretCheck.value;
    try {
      const res = await getNativePlugin(runtime).saveKey({
        ownerUid: uid,
        provider: params.provider,
        rawSecret: transientSecret,
        label: cleanLabel,
        apiBaseUrl: cleanBaseUrl,
        providerLabel: params.provider === 'Custom' ? (params.providerLabel ?? null) : null,
      });
      const clean = sanitizePublicApiKeyMetadata(res.key);
      if (!clean) {
        throw new Error('Native KeyVault returned invalid key metadata.');
      }
      params.onSecretCleared?.();
      const prevCached = getCachedVaultKeysForUser(uid).filter((k) => k.keyId !== clean.keyId);
      setCachedVaultKeysForUser(uid, [...prevCached, clean]);
      return clean;
    } finally {
      transientSecret = undefined;
    }
  }

  const doFetch = await getFetchImpl(runtime);
  const payload: Record<string, unknown> = {
    provider: params.provider,
    apiKey: secretCheck.value,
    ...(cleanLabel ? { label: cleanLabel } : {}),
    ...(params.provider === 'Custom'
      ? {
          apiBaseUrl: cleanBaseUrl,
          ...(params.providerLabel ? { providerLabel: params.providerLabel } : {}),
        }
      : {}),
  };

  let res: Response;
  let data: { key?: unknown; error?: string };
  try {
    res = await doFetch('/api/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    data = (await res.json().catch(() => ({}))) as {
      key?: unknown;
      error?: string;
    };
  } finally {
    delete payload.apiKey;
  }

  const clean = sanitizePublicApiKeyMetadata(data.key);
  if (!res.ok || !clean) {
    throw new Error(
      scrubSecretsFromText(data.error || 'Failed to save API key.', [secretCheck.value])
    );
  }
  params.onSecretCleared?.();
  const prevCached = getCachedVaultKeysForUser(uid).filter((k) => k.keyId !== clean.keyId);
  setCachedVaultKeysForUser(uid, [...prevCached, clean]);
  return clean;
}

export async function updateVaultKey(
  params: {
    ownerUid: string;
    keyId: string;
    label?: string;
    rawSecret?: string;
    apiBaseUrl?: string | null;
    providerLabel?: string | null;
    onSecretCleared?: () => void;
  },
  runtime?: KeyVaultClientRuntime
): Promise<PublicApiKeyMetadata> {
  const uid = params.ownerUid?.trim();
  if (!uid) {
    throw new Error('Authenticated user account is required to update an API key.');
  }
  const keyId = params.keyId?.trim();
  if (!keyId) {
    throw new Error('API keyId is required to update an API key.');
  }

  let validatedSecret: string | undefined;
  if (params.rawSecret !== undefined && params.rawSecret !== '') {
    const secretCheck = validateRawApiKeyInputClient(params.rawSecret);
    if (!secretCheck.valid) {
      throw new Error(secretCheck.error);
    }
    validatedSecret = secretCheck.value;
  }

  let validatedLabel: string | undefined;
  if (params.label !== undefined) {
    const labelCheck = validateKeyLabelClient(params.label);
    if (!labelCheck.valid) {
      throw new Error(labelCheck.error);
    }
    validatedLabel = labelCheck.value;
  }

  let validatedBaseUrl: string | null | undefined = params.apiBaseUrl;
  if (params.apiBaseUrl !== undefined && params.apiBaseUrl !== null && params.apiBaseUrl !== '') {
    const urlCheck = validateCustomBaseUrlInputClient(params.apiBaseUrl, { required: false });
    if (!urlCheck.valid) {
      throw new Error(urlCheck.error);
    }
    validatedBaseUrl = urlCheck.value;
  }

  if (resolveUseNative(runtime)) {
    assertNativeVaultOwnerAuthorized(uid);
    let transientSecret: string | undefined = validatedSecret;
    try {
      const res = await getNativePlugin(runtime).updateKey({
        ownerUid: uid,
        keyId,
        label: validatedLabel,
        ...(transientSecret ? { rawSecret: transientSecret } : {}),
        ...(validatedBaseUrl !== undefined ? { apiBaseUrl: validatedBaseUrl } : {}),
        ...(params.providerLabel !== undefined ? { providerLabel: params.providerLabel } : {}),
      });
      const clean = sanitizePublicApiKeyMetadata(res.key);
      if (!clean) {
        throw new Error('Native KeyVault returned invalid updated key metadata.');
      }
      if (validatedSecret) {
        params.onSecretCleared?.();
      }
      const nextCached = getCachedVaultKeysForUser(uid).map((k) =>
        k.keyId === clean.keyId ? clean : k
      );
      if (nextCached.length > 0) setCachedVaultKeysForUser(uid, nextCached);
      return clean;
    } finally {
      transientSecret = undefined;
    }
  }

  const doFetch = await getFetchImpl(runtime);
  const patchPayload: Record<string, unknown> = {};
  if (validatedLabel !== undefined) patchPayload.label = validatedLabel;
  if (validatedSecret) patchPayload.apiKey = validatedSecret;
  if (validatedBaseUrl !== undefined) patchPayload.apiBaseUrl = validatedBaseUrl;
  if (params.providerLabel !== undefined) patchPayload.providerLabel = params.providerLabel;

  let res: Response;
  let data: { key?: unknown; error?: string };
  try {
    res = await doFetch(`/api/keys/${encodeURIComponent(keyId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patchPayload),
    });
    data = (await res.json().catch(() => ({}))) as {
      key?: unknown;
      error?: string;
    };
  } finally {
    delete patchPayload.apiKey;
  }

  const clean = sanitizePublicApiKeyMetadata(data.key);
  if (!res.ok || !clean) {
    throw new Error(
      scrubSecretsFromText(data.error || 'Failed to save API configuration.', [validatedSecret])
    );
  }
  if (validatedSecret) {
    params.onSecretCleared?.();
  }
  const nextCached = getCachedVaultKeysForUser(uid).map((k) =>
    k.keyId === clean.keyId ? clean : k
  );
  if (nextCached.length > 0) setCachedVaultKeysForUser(uid, nextCached);
  return clean;
}

export async function deleteVaultKey(
  params: { ownerUid: string; keyId: string },
  runtime?: KeyVaultClientRuntime
): Promise<boolean> {
  const uid = params.ownerUid?.trim();
  if (!uid) {
    throw new Error('Authenticated user account is required to delete an API key.');
  }
  const keyId = params.keyId?.trim();
  if (!keyId) {
    throw new Error('API keyId is required to delete an API key.');
  }

  if (resolveUseNative(runtime)) {
    assertNativeVaultOwnerAuthorized(uid);
    const res = await getNativePlugin(runtime).deleteKey({
      ownerUid: uid,
      keyId,
    });
    if (!res.deleted) {
      throw new Error('Failed to delete API key from native vault.');
    }
    setCachedVaultKeysForUser(
      uid,
      getCachedVaultKeysForUser(uid).filter((k) => k.keyId !== keyId)
    );
    return true;
  }

  const doFetch = await getFetchImpl(runtime);
  const res = await doFetch(`/api/keys/${encodeURIComponent(keyId)}`, {
    method: 'DELETE',
  });
  const data = (await res.json().catch(() => ({}))) as {
    deleted?: boolean;
    error?: string;
  };
  if (!res.ok || !data.deleted) {
    throw new Error(scrubSecretsFromText(data.error || 'Failed to delete API key.'));
  }
  setCachedVaultKeysForUser(
    uid,
    getCachedVaultKeysForUser(uid).filter((k) => k.keyId !== keyId)
  );
  return true;
}

export async function discoverVaultKeyModels(
  params: { ownerUid: string; keyId: string; refresh?: boolean; signal?: AbortSignal },
  runtime?: KeyVaultClientRuntime
): Promise<ModelDiscoveryResult> {
  const uid = params.ownerUid?.trim();
  if (!uid) {
    throw new Error('Authenticated user account is required to test API connection.');
  }
  const keyId = params.keyId?.trim();
  if (!keyId) {
    throw new Error('API keyId is required to test API connection.');
  }
  if (params.signal?.aborted) {
    const err = new Error('Connection test aborted.');
    err.name = 'AbortError';
    throw err;
  }

  if (resolveUseNative(runtime)) {
    assertNativeVaultOwnerAuthorized(uid);
    const res = await getNativePlugin(runtime).testConnectionAndDiscoverModels({
      ownerUid: uid,
      keyId,
      refresh: params.refresh ?? true,
    });
    if (params.signal?.aborted) {
      const err = new Error('Connection test aborted.');
      err.name = 'AbortError';
      throw err;
    }
    const clean = sanitizeModelDiscoveryResult(res.result);
    if (!clean) {
      throw new Error('Native KeyVault returned invalid model discovery metadata.');
    }
    return {
      ...clean,
      ...(clean.fallbackReason
        ? { fallbackReason: scrubSecretsFromText(clean.fallbackReason) }
        : {}),
    };
  }

  const doFetch = await getFetchImpl(runtime);
  const refreshQuery = params.refresh === false ? '0' : '1';
  const res = await doFetch(
    `/api/ai/models/discover?keyId=${encodeURIComponent(keyId)}&refresh=${refreshQuery}`,
    params.signal ? { signal: params.signal } : undefined
  );
  const data = (await res.json().catch(() => ({}))) as Partial<ModelDiscoveryResult> & {
    error?: string;
  };
  const clean = sanitizeModelDiscoveryResult(data);
  if (!res.ok || !clean) {
    throw new Error(scrubSecretsFromText(data.error || 'Connection test failed.'));
  }
  return {
    ...clean,
    ...(clean.fallbackReason
      ? { fallbackReason: scrubSecretsFromText(clean.fallbackReason) }
      : {}),
  };
}

export async function loadProviderCatalogBaseline(
  runtime?: KeyVaultClientRuntime
): Promise<Partial<Record<ApiManagerProvider, ProviderModelDefinition[]>>> {
  if (resolveUseNative(runtime)) {
    const localCatalog = getProviderModelsCatalog();
    return {
      OpenAI: localCatalog.OpenAI.map((m) => ({
        provider: 'OpenAI',
        modelId: m.modelId,
        displayName: m.displayName,
        isDefault: m.isDefault,
      })),
      Gemini: localCatalog.Gemini.map((m) => ({
        provider: 'Gemini',
        modelId: m.modelId,
        displayName: m.displayName,
        isDefault: m.isDefault,
      })),
      Claude: localCatalog.Claude.map((m) => ({
        provider: 'Claude',
        modelId: m.modelId,
        displayName: m.displayName,
        isDefault: m.isDefault,
      })),
      Custom: localCatalog.Custom.map((m) => ({
        provider: 'Custom',
        modelId: m.modelId,
        displayName: m.displayName,
        isDefault: m.isDefault,
      })),
    };
  }

  const doFetch = await getFetchImpl(runtime);
  const res = await doFetch('/api/ai/models');
  if (!res.ok) return {};
  const data = (await res.json().catch(() => ({}))) as {
    providers?: Partial<Record<ApiManagerProvider, ProviderModelDefinition[]>>;
  };
  if (!data.providers || typeof data.providers !== 'object') {
    return {};
  }
  const providers = { ...data.providers };
  if (Array.isArray(providers.Gemini)) {
    const geminiDefault = getProviderModelsCatalog().Gemini[0];
    providers.Gemini = [
      {
        provider: 'Gemini',
        modelId: geminiDefault.modelId,
        displayName: geminiDefault.displayName,
        isDefault: true,
      },
    ];
  }
  return providers;
}
