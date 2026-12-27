import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Plus,
  Save,
  Trash2,
  Wifi,
} from 'lucide-react';
import { useLocalSession } from '../contexts/LocalSessionContext';
import {
  clearCachedDiscoveredModelsForKey,
  getActiveAiSelection,
  getServerGatewayEnabled,
  getCachedDiscoveredModelsForKey,
  reconcileActiveAiSelection,
  setActiveAiSelection,
  setServerGatewayEnabled,
  setActiveModelForCurrentSelection,
  setCachedDiscoveredModelsForKey,
  subscribeActiveAiSelection,
} from '../core/ai/activeSelectionStore';
import {
  deleteVaultKey,
  discoverVaultKeyModels,
  listVaultKeys,
  loadProviderCatalogBaseline,
  saveVaultKey,
  updateVaultKey,
} from '../core/ai/keyVaultClient';
import { resetStudioProviderPools } from '../core/ai/studioAiClient';
import {
  GEMINI_ONLY_DISPLAY_NAME,
  GEMINI_ONLY_MODEL_ID,
  getDefaultModelForProvider,
  getProviderModelsCatalog,
  inferCapabilitiesForDiscoveredModel,
  normalizeCustomModelIdForSave,
} from '../core/ai/models';
import type { ActiveAiSelection, ModelDefinition } from '../core/ai/types';
import {
  getAuthSessionEpoch,
  isAuthSessionActive,
  registerAuthTransitionAbortHook,
} from '../core/authNativeLifecycle';
import { resolveKeyNameForUi } from '../core/apiKeyNaming';
import {
  API_MANAGER_PROVIDERS,
  PROVIDER_PORTAL_INFO,
  formatConnectionStatusLabel,
  orderKeysForSequentialTesting,
  parseBatchApiKeysInput,
  resolveProviderGetKeyUrl,
  resolveSelectedKeyForProvider,
  runSaveAllApiKeys,
  runSequentialKeyConnectionTests,
  validateCustomBaseUrlInputClient,
  validateKeyLabelClient,
  type ApiManagerProvider,
  type ProviderModelDefinition,
  type PublicApiKeyMetadata,
} from '../core/apiManager';
import type { StudioExecutionMode } from '../core/types';
import { recordProductionTestingResult } from '../core/productionResultsStore';
import type { NovelProject } from '../core/types';
import { getStudioButtonClasses } from '../core/uiTokens';
import { TestingResultsLogCard } from './TestingResultsLogCard';
import {
  StudioButton,
  StudioCard,
  StudioConfirmDialog,
  StudioFormField,
  StudioInput,
  StudioSelect,
} from './ui/StudioPrimitives';

interface ApiManagerPanelProps {
  project?: NovelProject | null;
  mode?: StudioExecutionMode;
}

interface ApiActionFeedback {
  tone: 'info' | 'success' | 'warning' | 'error';
  text: string;
}

function getHostnamePreview(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function toRichModelDefinitions(
  provider: ApiManagerProvider,
  models: ProviderModelDefinition[]
): ModelDefinition[] {
  const catalog = getProviderModelsCatalog()[provider] ?? [];
  return models.map((item) => {
    const matched = catalog.find((c) => c.modelId === item.modelId);
    if (matched) {
      return {
        ...matched,
        displayName: item.displayName || matched.displayName,
        isDefault: item.isDefault ?? matched.isDefault,
      };
    }
    return {
      provider,
      modelId: item.modelId,
      displayName: item.displayName || item.modelId,
      isDefault: item.isDefault,
      capabilities:
        provider === 'Custom'
          ? getDefaultModelForProvider('Custom').capabilities
          : inferCapabilitiesForDiscoveredModel(provider, item.modelId),
    };
  });
}

export function shouldCommitCustomModelOnBlur(relatedTarget: EventTarget | null): boolean {
  if (!relatedTarget || typeof (relatedTarget as Element).closest !== 'function') return true;
  return !(relatedTarget as Element).closest(
    '[data-testid^="api-key-select-btn-"], [data-testid^="provider-tab-"]'
  );
}

export const ApiManagerPanel: React.FC<ApiManagerPanelProps> = ({
  project,
  mode,
}) => {
  const { ownerUid, isLocalMode } = useLocalSession();
  const activeUserId = ownerUid?.trim() || '';

  const [activeSelection, setActiveSelectionState] = useState<ActiveAiSelection | null>(() =>
    activeUserId ? getActiveAiSelection(activeUserId) : null
  );
  const [serverGatewayEnabled, setServerGatewayEnabledState] = useState<boolean>(() =>
    getServerGatewayEnabled()
  );
  const [activeProvider, setActiveProvider] = useState<ApiManagerProvider>(
    () => (activeUserId ? getActiveAiSelection(activeUserId)?.provider : null) || 'OpenAI'
  );
  const [keys, setKeys] = useState<PublicApiKeyMetadata[]>([]);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(
    () => (activeUserId ? getActiveAiSelection(activeUserId)?.keyId : null) || null
  );
  const [catalogByProvider, setCatalogByProvider] = useState<
    Partial<Record<ApiManagerProvider, ProviderModelDefinition[]>>
  >({});

  // Single configuration box inputs
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [customBaseUrlInput, setCustomBaseUrlInput] = useState('');
  const [customProviderLabelInput, setCustomProviderLabelInput] = useState('');
  const [customModelIdInput, setCustomModelIdInput] = useState('');

  // Loading & submission flags (prevent duplicate submissions)
  const [isLoadingKeys, setIsLoadingKeys] = useState(true);
  const [isAddingKey, setIsAddingKey] = useState(false);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [deletingKeyId, setDeletingKeyId] = useState<string | null>(null);
  const [pendingDeleteKey, setPendingDeleteKey] = useState<PublicApiKeyMetadata | null>(null);

  // Feedback & validation state (kept outside the Saved Keys box)
  const [baseUrlError, setBaseUrlError] = useState<string | null>(null);
  const [keyInputError, setKeyInputError] = useState<string | null>(null);
  const [discoveredModelsVersion, setDiscoveredModelsVersion] = useState(0);
  const [actionFeedback, setActionFeedback] = useState<ApiActionFeedback | null>(null);

  const portalInfo = PROVIDER_PORTAL_INFO[activeProvider];

  useEffect(() => {
    if (!activeUserId) {
      setActiveSelectionState(null);
      return;
    }
    setActiveSelectionState(getActiveAiSelection(activeUserId));
    return subscribeActiveAiSelection(() => {
      setActiveSelectionState(getActiveAiSelection(activeUserId));
      setDiscoveredModelsVersion((v) => v + 1);
    });
  }, [activeUserId]);

  const selectedKeyForTab = useMemo(
    () => resolveSelectedKeyForProvider(keys, activeProvider, selectedKeyId),
    [keys, activeProvider, selectedKeyId]
  );

  const availableModelsForTab = useMemo(() => {
    void discoveredModelsVersion;
    const discovered = selectedKeyForTab
      ? getCachedDiscoveredModelsForKey(selectedKeyForTab.keyId)
      : [];
    if (activeProvider === 'Gemini') {
      const hasDiscoveredHydrogen = discovered.some(
        (d) => d.modelId === GEMINI_ONLY_MODEL_ID
      );
      return {
        models: [
          {
            modelId: GEMINI_ONLY_MODEL_ID,
            displayName: GEMINI_ONLY_DISPLAY_NAME,
            source: (hasDiscoveredHydrogen ? 'discovered' : 'catalog') as 'discovered' | 'catalog',
          },
        ],
        hasVerifiedLiveModels: hasDiscoveredHydrogen,
      };
    }
    const serverCatalog = catalogByProvider[activeProvider];
    const staticCatalog = getProviderModelsCatalog()[activeProvider] ?? [];
    const baseline: Array<{ modelId: string; displayName: string; source: 'discovered' | 'catalog' }> = [];
    const seen = new Set<string>();

    for (const d of discovered) {
      if (!d.modelId || seen.has(d.modelId)) continue;
      seen.add(d.modelId);
      baseline.push({
        modelId: d.modelId,
        displayName: d.displayName || d.modelId,
        source: 'discovered',
      });
    }

    const catalogList =
      serverCatalog && serverCatalog.length > 0 ? serverCatalog : staticCatalog;
    for (const c of catalogList) {
      if (
        !c.modelId ||
        seen.has(c.modelId) ||
        (activeProvider === 'Custom' && c.modelId === 'default-custom-model')
      ) continue;
      seen.add(c.modelId);
      baseline.push({
        modelId: c.modelId,
        displayName: c.displayName || c.modelId,
        source: 'catalog',
      });
    }

    if (
      activeSelection &&
      activeSelection.provider === activeProvider &&
      activeSelection.modelId &&
      !seen.has(activeSelection.modelId)
    ) {
      seen.add(activeSelection.modelId);
      baseline.unshift({
        modelId: activeSelection.modelId,
        displayName: activeSelection.modelId,
        source: 'catalog',
      });
    }

    return {
      models: baseline,
      hasVerifiedLiveModels: discovered.length > 0,
    };
  }, [
    activeProvider,
    activeSelection,
    catalogByProvider,
    discoveredModelsVersion,
    selectedKeyForTab,
  ]);

  const selectedModelForTab = useMemo(() => {
    if (activeProvider === 'Gemini') {
      return GEMINI_ONLY_MODEL_ID;
    }
    if (
      activeSelection &&
      activeSelection.provider === activeProvider &&
      (!selectedKeyForTab || activeSelection.keyId === selectedKeyForTab.keyId)
    ) {
      return activeSelection.modelId;
    }
    return (
      availableModelsForTab.models[0]?.modelId ??
      (activeProvider === 'Custom' ? '' : getDefaultModelForProvider(activeProvider).modelId)
    );
  }, [activeProvider, activeSelection, availableModelsForTab.models, selectedKeyForTab]);

  useEffect(() => {
    if (activeProvider === 'Custom' || activeProvider === 'OpenAI') {
      setCustomModelIdInput(selectedModelForTab);
    }
  }, [activeProvider, selectedModelForTab]);

  const syncActiveStoreWithKey = useCallback(
    (key: PublicApiKeyMetadata | null, modelOverride?: string | null) => {
      if (!activeUserId || !key) return;
      const existing = getActiveAiSelection(activeUserId);
      const nextModelId =
        modelOverride !== undefined
          ? modelOverride?.trim() ?? ''
          : existing && existing.keyId === key.keyId && existing.provider === key.provider
            ? existing.modelId
            : getCachedDiscoveredModelsForKey(key.keyId)[0]?.modelId ||
              getDefaultModelForProvider(key.provider).modelId;
      setActiveAiSelection(activeUserId, {
        keyId: key.keyId,
        provider: key.provider,
        modelId: nextModelId,
        label: key.label,
        keyName: key.keyName ?? resolveKeyNameForUi(key),
        maskedApiKey: key.maskedApiKey,
        apiBaseUrl: key.apiBaseUrl,
        connectionStatus: key.connectionStatus,
      });
    },
    [activeUserId]
  );

    const syncConfigInputsFromKey = useCallback(
    (provider: ApiManagerProvider, key: PublicApiKeyMetadata | null) => {
      if (key && (provider === 'Custom' || provider === 'OpenAI')) {
        setCustomBaseUrlInput(key.apiBaseUrl || '');
        setCustomProviderLabelInput(key.providerLabel || '');
      } else {
        setCustomBaseUrlInput('');
        setCustomProviderLabelInput('');
      }
      setBaseUrlError(null);
    },
    []
  );

  const testConnAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const unregister = registerAuthTransitionAbortHook(() => {
      testConnAbortRef.current?.abort();
      testConnAbortRef.current = null;
    });
    return () => {
      unregister();
      testConnAbortRef.current?.abort();
      testConnAbortRef.current = null;
    };
  }, []);

  const loadKeys = useCallback(
    async (
      preferredKeyId?: string | null,
      targetProvider?: ApiManagerProvider,
      syncActiveSelection = true
    ) => {
      const reqUid = activeUserId;
      const reqEpoch = getAuthSessionEpoch();
      if (!reqUid) {
        setKeys([]);
        setSelectedKeyId(null);
        return [];
      }
      const cleanKeys = await listVaultKeys(reqUid);
      if (!isAuthSessionActive(reqUid, reqEpoch)) {
        return [];
      }
      setKeys(cleanKeys);

      let reconciled: ActiveAiSelection | null = null;
      if (syncActiveSelection) {
        reconciled = reconcileActiveAiSelection(
          reqUid,
          cleanKeys,
          preferredKeyId ?? undefined
        );
      }

      const providerToUse = targetProvider ?? reconciled?.provider ?? activeProvider;
      if (targetProvider) {
        setActiveProvider(providerToUse);
      } else if (
        reconciled &&
        reconciled.provider !== activeProvider &&
        cleanKeys.filter((k) => k.provider === activeProvider).length === 0
      ) {
        setActiveProvider(reconciled.provider);
      }

      const nextSelected = resolveSelectedKeyForProvider(
        cleanKeys,
        providerToUse,
        preferredKeyId !== undefined ? preferredKeyId : reconciled?.keyId ?? selectedKeyId
      );
      setSelectedKeyId(nextSelected?.keyId ?? null);
      syncConfigInputsFromKey(providerToUse, nextSelected);
      if (preferredKeyId && nextSelected) {
        syncActiveStoreWithKey(nextSelected);
      }
      return cleanKeys;
    },
    [activeProvider, activeUserId, selectedKeyId, syncActiveStoreWithKey, syncConfigInputsFromKey]
  );

  const loadModelCatalogBaseline = useCallback(async () => {
    const startEpoch = getAuthSessionEpoch();
    try {
      const providers = await loadProviderCatalogBaseline();
      if (getAuthSessionEpoch() !== startEpoch) return;
      if (providers && typeof providers === 'object') {
        setCatalogByProvider(providers);
      }
    } catch {
      // Non-blocking catalog baseline lookup
    }
  }, []);

  useEffect(() => {
    let active = true;
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    // Clear transient raw secret input & discovery UI whenever account changes
    testConnAbortRef.current?.abort();
    testConnAbortRef.current = null;
    setApiKeyInput('');
    setKeyInputError(null);
    setPendingDeleteKey(null);
    setActionFeedback(null);

    if (!reqUid) {
      setKeys([]);
      setSelectedKeyId(null);
      setIsLoadingKeys(false);
      return;
    }

    setIsLoadingKeys(true);
    const persisted = getActiveAiSelection(reqUid);
    Promise.all([
      loadKeys(persisted?.keyId ?? null, persisted?.provider),
      loadModelCatalogBaseline(),
    ])
      .catch((err) => {
        if (!active || !isAuthSessionActive(reqUid, reqEpoch)) return;
        setActionFeedback({
          tone: 'error',
          text: err instanceof Error ? err.message : 'Failed to load API keys.',
        });
      })
      .finally(() => {
        if (active && isAuthSessionActive(reqUid, reqEpoch)) {
          setIsLoadingKeys(false);
        }
      });
    return () => {
      active = false;
    };
    // Reload when the account or transport changes: Native Direct uses the device-local
    // Android Keystore vault, while Server Gateway uses the authenticated backend vault.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeUserId, serverGatewayEnabled]);

  const handleSelectProviderTab = (nextProvider: ApiManagerProvider) => {
    if (nextProvider === activeProvider) return;
    setActiveProvider(nextProvider);
    setBaseUrlError(null);
    setKeyInputError(null);
    setActionFeedback(null);
    const preferredFromActive =
      activeSelection?.provider === nextProvider ? activeSelection.keyId : null;
    const nextSelected = resolveSelectedKeyForProvider(keys, nextProvider, preferredFromActive);
    setSelectedKeyId(nextSelected?.keyId ?? null);
    syncConfigInputsFromKey(nextProvider, nextSelected);
    if (nextSelected) {
      syncActiveStoreWithKey(nextSelected);
    }
  };

  const handleSelectSavedKeyRow = (key: PublicApiKeyMetadata) => {
    setActiveProvider(key.provider);
    setSelectedKeyId(key.keyId);
    syncConfigInputsFromKey(key.provider, key);
    syncActiveStoreWithKey(key);
  };

  const handleSelectModel = (nextModelId: string) => {
    const trimmed = nextModelId.trim();
    if (!activeUserId) return;
    if (!trimmed) {
      if (activeProvider === 'Custom' && selectedKeyForTab) {
        syncActiveStoreWithKey(selectedKeyForTab, '');
      }
      return;
    }
    if (selectedKeyForTab) {
      syncActiveStoreWithKey(selectedKeyForTab, trimmed);
    } else if (activeSelection && activeSelection.provider === activeProvider) {
      setActiveModelForCurrentSelection(activeUserId, trimmed);
    }
  };

  const handleAddKey = async () => {
    if (isAddingKey || isTestingConnection || isSavingConfig) return;

    const parsedInput = parseBatchApiKeysInput(apiKeyInput);
    if (!parsedInput.valid) {
      setKeyInputError(parsedInput.error);
      document.getElementById('api-manager-key-input')?.focus();
      return;
    }

    if (parsedInput.keys.length === 0) {
      const msg = `Paste your ${activeProvider} API key(s) here, then click Add Key to auto-save.`;
      setKeyInputError(msg);
      document.getElementById('api-manager-key-input')?.focus();
      return;
    }

    let cleanBaseUrl: string | null = null;
    let cleanProviderLabel: string | null = null;
    if (activeProvider === 'Custom' || activeProvider === 'OpenAI') {
      const urlCheck = validateCustomBaseUrlInputClient(customBaseUrlInput, { required: activeProvider === 'Custom' });
      if (!urlCheck.valid) {
        setBaseUrlError(urlCheck.error);
        setActionFeedback({ tone: 'error', text: urlCheck.error });
        return;
      }
      cleanBaseUrl = urlCheck.value;
      const plCheck = validateKeyLabelClient(customProviderLabelInput);
      if (!plCheck.valid) {
        setActionFeedback({ tone: 'error', text: plCheck.error });
        return;
      }
      cleanProviderLabel = plCheck.value || null;
    }

    if (!activeUserId) {
      const msg = 'Please sign in to save an API key.';
      setKeyInputError(msg);
      setActionFeedback({ tone: 'error', text: msg });
      return;
    }

    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    setIsAddingKey(true);
    setBaseUrlError(null);
    setKeyInputError(null);
    setActionFeedback(null);

    try {
      const savedList: PublicApiKeyMetadata[] = [];
      for (const rawSecret of parsedInput.keys) {
        if (!isAuthSessionActive(reqUid, reqEpoch)) return;
        const savedKey = await saveVaultKey({
          ownerUid: reqUid,
          provider: activeProvider,
          rawSecret,
          ...(activeProvider === 'Custom' || activeProvider === 'OpenAI'
            ? { apiBaseUrl: cleanBaseUrl, ...(activeProvider === 'Custom' ? { providerLabel: cleanProviderLabel } : {}) }
            : {}),
        });
        savedList.push(savedKey);
      }
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      resetStudioProviderPools(reqUid);

      // Ensure raw key input is cleared immediately once saved
      setApiKeyInput('');
      setKeyInputError(null);
      const lastSaved = savedList[savedList.length - 1];
      const refreshedKeys = await loadKeys(lastSaved.keyId, activeProvider);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const resolvedSavedList = savedList.map(
        (savedItem) => refreshedKeys.find((k) => k.keyId === savedItem.keyId) ?? savedItem
      );
      const resolvedPrimary = resolvedSavedList[resolvedSavedList.length - 1] ?? lastSaved;
      const modelToActivate =
        activeProvider === 'Gemini'
          ? GEMINI_ONLY_MODEL_ID
          : activeProvider === 'Custom'
            ? normalizeCustomModelIdForSave(customModelIdInput) ?? ''
            : activeProvider === 'OpenAI' && customModelIdInput.trim()
              ? customModelIdInput.trim()
              : selectedModelForTab;
      syncActiveStoreWithKey(resolvedPrimary, modelToActivate);
      setActionFeedback({
        tone: 'success',
        text:
          resolvedSavedList.length === 1
            ? `Auto-saved ${resolveKeyNameForUi(resolvedPrimary)} (${resolvedPrimary.maskedApiKey}) to ${activeProvider}.`
            : `Auto-saved ${resolvedSavedList.length} keys (${resolvedSavedList.map((k) => resolveKeyNameForUi(k)).join(', ')}) to ${activeProvider}.`,
      });
    } catch (err) {
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const msg = err instanceof Error ? err.message : 'Unable to save API key.';
      setKeyInputError(msg);
      setActionFeedback({ tone: 'error', text: `Add Key failed: ${msg}` });
    } finally {
      setIsAddingKey(false);
    }
  };

  const handleTestConnection = async () => {
    if (isTestingConnection || isAddingKey || isSavingConfig) return;
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) {
      setActionFeedback({ tone: 'error', text: 'Please sign in to test API key connections.' });
      return;
    }

    const orderedKeys = orderKeysForSequentialTesting(keys);
    if (orderedKeys.length === 0) {
      const msg = `Add a ${activeProvider} API key first, then press Test Connection.`;
      setActionFeedback({ tone: 'warning', text: msg });
      return;
    }

    testConnAbortRef.current?.abort();
    const controller = new AbortController();
    testConnAbortRef.current = controller;
    setIsTestingConnection(true);
    setTestingKeyId(null);
    setActionFeedback(null);

    const recordTestLog = (
      targetKey: PublicApiKeyMetadata,
      targetKeyName: string,
      status: 'PASS' | 'FAIL' | 'WARN',
      durationMs: number,
      summaryText: string
    ) => {
      const entry = {
        testCode: 'API_CONN',
        testName: `${targetKey.provider} Connection Test (${targetKeyName})`,
        category: 'API_TEST',
        status,
        durationMs,
        summary: summaryText,
      };
      recordProductionTestingResult(entry);
    };

    try {
      const summary = await runSequentialKeyConnectionTests({
        keys: orderedKeys,
        signal: controller.signal,
        isSessionActive: () => isAuthSessionActive(reqUid, reqEpoch),
        onKeyStart: (targetKey, index, total) => {
          setTestingKeyId(targetKey.keyId);
          setActionFeedback({
            tone: 'info',
            text: `Testing ${resolveKeyNameForUi(targetKey)} (${index + 1}/${total})...`,
          });
        },
        discoverModels: async (targetKey) =>
          discoverVaultKeyModels({
            ownerUid: reqUid,
            keyId: targetKey.keyId,
            refresh: true,
            signal: controller.signal,
            modelId: targetKey.provider === 'OpenAI' ? selectedModelForTab : undefined,
          }),
        onKeyComplete: (item) => {
          const { key: targetKey, keyName, verified, durationMs, summaryText, discovery } = item;
          if (
            discovery &&
            discovery.source === 'live' &&
            discovery.connectionStatus === 'connected' &&
            Array.isArray(discovery.models) &&
            discovery.models.length > 0
          ) {
            const richModels = toRichModelDefinitions(discovery.provider, discovery.models);
            setCachedDiscoveredModelsForKey(targetKey.keyId, richModels);
            if (
              targetKey.keyId === selectedKeyForTab?.keyId ||
              targetKey.keyId === activeSelection?.keyId
            ) {
              const preferredModel =
                targetKey.provider === 'Gemini'
                  ? GEMINI_ONLY_MODEL_ID
                  : richModels.find((m) => m.modelId === selectedModelForTab)?.modelId ??
                    richModels.find((m) => m.isDefault)?.modelId ??
                    richModels[0]?.modelId;
              syncActiveStoreWithKey(targetKey, preferredModel);
            }
          }

          setKeys((prev) =>
            prev.map((k) =>
              k.keyId === targetKey.keyId
                ? {
                    ...k,
                    connectionStatus: verified ? 'connected' : 'failed',
                    lastTestedAt: discovery?.discoveredAt ?? new Date().toISOString(),
                  }
                : k
            )
          );
          recordTestLog(
            targetKey,
            keyName,
            verified ? 'PASS' : 'FAIL',
            durationMs,
            summaryText
          );
        },
      });

      if (summary.aborted || controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
        return;
      }

      await loadKeys(selectedKeyForTab?.keyId ?? null, activeProvider);
      if (controller.signal.aborted || !isAuthSessionActive(reqUid, reqEpoch)) {
        return;
      }

      if (summary.total === 1 && summary.results[0]) {
        const only = summary.results[0];
        setActionFeedback({
          tone: only.verified ? 'success' : 'error',
          text: only.verified ? only.summaryText : `Connection test failed: ${only.summaryText}`,
        });
      } else {
        setActionFeedback({
          tone:
            summary.failed === 0
              ? 'success'
              : summary.passed > 0
              ? 'warning'
              : 'error',
          text: `Tested ${summary.total} keys (Key 1 → Key ${summary.total}): ${summary.passed} verified, ${summary.failed} failed.`,
        });
      }
    } finally {
      if (testConnAbortRef.current === controller) {
        testConnAbortRef.current = null;
      }
      setTestingKeyId(null);
      setIsTestingConnection(false);
    }
  };

  const handleSaveApiConfig = async () => {
    if (isSavingConfig || isAddingKey || isTestingConnection) return;
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    if (!reqUid) {
      const msg = 'Please sign in to save API keys.';
      setKeyInputError(msg);
      setActionFeedback({ tone: 'error', text: msg });
      return;
    }

    const parsedInput = parseBatchApiKeysInput(apiKeyInput);
    if (!parsedInput.valid) {
      setKeyInputError(parsedInput.error);
      document.getElementById('api-manager-key-input')?.focus();
      return;
    }

    const existingOrderedKeys = orderKeysForSequentialTesting(keys);
    if (existingOrderedKeys.length === 0 && parsedInput.keys.length === 0) {
      const msg = `Paste your ${activeProvider} API key(s) and click Add Key or Save API to auto-save.`;
      setKeyInputError(msg);
      document.getElementById('api-manager-key-input')?.focus();
      return;
    }

    let patchBaseUrl: string | null | undefined;
    let patchProviderLabel: string | null | undefined;
    const needsCustomValidation =
      (activeProvider === 'Custom' || activeProvider === 'OpenAI') &&
      (parsedInput.keys.length > 0 || selectedKeyForTab?.provider === activeProvider || existingOrderedKeys.some((k) => k.provider === activeProvider));

    if (needsCustomValidation) {
      const urlCheck = validateCustomBaseUrlInputClient(customBaseUrlInput, { required: activeProvider === 'Custom' });
      if (!urlCheck.valid) {
        setBaseUrlError(urlCheck.error);
        setActionFeedback({ tone: 'error', text: urlCheck.error });
        return;
      }
      const plCheck = validateKeyLabelClient(customProviderLabelInput);
      if (!plCheck.valid) {
        setActionFeedback({ tone: 'error', text: plCheck.error });
        return;
      }
      patchBaseUrl = urlCheck.value;
      if (activeProvider === 'Custom') patchProviderLabel = plCheck.value || null;
    }

    setIsSavingConfig(true);
    setBaseUrlError(null);
    setKeyInputError(null);
    setActionFeedback(null);

    try {
      const saveResult = await runSaveAllApiKeys({
        existingKeys: existingOrderedKeys,
        newRawSecrets: parsedInput.keys,
        activeProvider,
        selectedKeyId: selectedKeyForTab?.keyId ?? null,
        customBaseUrl: activeProvider === 'Custom' ? patchBaseUrl ?? null : null,
        openAiBaseUrl: activeProvider === 'OpenAI' ? patchBaseUrl : undefined,
        customProviderLabel: patchProviderLabel ?? null,
        isSessionActive: () => isAuthSessionActive(reqUid, reqEpoch),
        saveNewKey: (rawSecret) =>
          saveVaultKey({
            ownerUid: reqUid,
            provider: activeProvider,
            rawSecret,
            ...(activeProvider === 'Custom' || activeProvider === 'OpenAI'
              ? { apiBaseUrl: patchBaseUrl ?? null, ...(activeProvider === 'Custom' ? { providerLabel: patchProviderLabel ?? null } : {}) }
              : {}),
          }),
        updateExistingKey: (existingKey, patch) =>
          updateVaultKey({
            ownerUid: reqUid,
            keyId: existingKey.keyId,
            label: patch.label,
            ...(patch.apiBaseUrl !== undefined
              ? {
                  apiBaseUrl: patch.apiBaseUrl,
                  providerLabel: patch.providerLabel,
                }
              : {}),
          }),
      });
      if (saveResult.aborted || !isAuthSessionActive(reqUid, reqEpoch)) return;
      setApiKeyInput('');
      resetStudioProviderPools(reqUid);

      const preferredKeyId =
        saveResult.addedKeys[saveResult.addedKeys.length - 1]?.keyId ??
        selectedKeyForTab?.keyId ??
        saveResult.updatedKeys[0]?.keyId ??
        null;
      const refreshedKeys = await loadKeys(preferredKeyId, activeProvider);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const orderedRefreshed = orderKeysForSequentialTesting(refreshedKeys);
      const primaryKey =
        (preferredKeyId ? orderedRefreshed.find((k) => k.keyId === preferredKeyId) : null) ??
        resolveSelectedKeyForProvider(orderedRefreshed, activeProvider, preferredKeyId) ??
        orderedRefreshed[0] ??
        null;
      if (primaryKey) {
        const modelToActivate = primaryKey.provider === 'Gemini' ? GEMINI_ONLY_MODEL_ID
          : primaryKey.provider === 'OpenAI' && customModelIdInput.trim() ? customModelIdInput.trim()
          : primaryKey.provider === activeProvider ? selectedModelForTab : undefined;
        syncActiveStoreWithKey(primaryKey, modelToActivate);
      }

      const totalSaved = orderedRefreshed.length;
      const savedMsg =
        saveResult.addedKeys.length > 0 && saveResult.updatedKeys.length > 0
          ? `Auto-saved all ${totalSaved} API key(s) (added ${saveResult.addedKeys.length} new, synced ${saveResult.updatedKeys.length} existing).`
          : saveResult.addedKeys.length > 0
          ? `Auto-saved all ${totalSaved} API key(s) (${orderedRefreshed.map((k) => resolveKeyNameForUi(k)).join(', ')}).`
          : `Auto-saved all ${totalSaved} API key(s) (${orderedRefreshed.map((k) => resolveKeyNameForUi(k)).join(', ')}).`;
      setActionFeedback({ tone: 'success', text: savedMsg });
    } catch (err) {
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const msg = err instanceof Error ? err.message : 'Unable to save provider configuration.';
      setActionFeedback({ tone: 'error', text: `Save API failed: ${msg}` });
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleConfirmDeleteKey = async () => {
    if (!pendingDeleteKey || deletingKeyId || !activeUserId) return;
    const reqUid = activeUserId;
    const reqEpoch = getAuthSessionEpoch();
    const target = pendingDeleteKey;
    const targetKeyName = resolveKeyNameForUi(target);
    setDeletingKeyId(target.keyId);

    try {
      await deleteVaultKey({
        ownerUid: reqUid,
        keyId: target.keyId,
      });
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      resetStudioProviderPools(reqUid);

      setPendingDeleteKey(null);
      clearCachedDiscoveredModelsForKey(target.keyId);
      const nextPreferred = selectedKeyId === target.keyId ? null : selectedKeyId;
      await loadKeys(nextPreferred, activeProvider);
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      setActionFeedback({
        tone: 'info',
        text: `Removed ${targetKeyName} (${target.maskedApiKey}) from vault.`,
      });
    } catch (err) {
      if (!isAuthSessionActive(reqUid, reqEpoch)) return;
      const msg = err instanceof Error ? err.message : 'Unable to delete API key.';
      setActionFeedback({ tone: 'error', text: `Delete failed: ${msg}` });
    } finally {
      setDeletingKeyId(null);
    }
  };

  const isAnyMutationPending =
    isAddingKey || isTestingConnection || isSavingConfig || Boolean(deletingKeyId);
  const getKeyTargetUrl = useMemo(
    () =>
      resolveProviderGetKeyUrl(activeProvider, {
        customBaseUrl: customBaseUrlInput || selectedKeyForTab?.apiBaseUrl || null,
        customProviderLabel:
          customProviderLabelInput || selectedKeyForTab?.providerLabel || null,
      }),
    [
      activeProvider,
      customBaseUrlInput,
      customProviderLabelInput,
      selectedKeyForTab?.apiBaseUrl,
      selectedKeyForTab?.providerLabel,
    ]
  );

  return (
    <section
      aria-labelledby="api-manager-heading"
      data-testid="api-manager-page"
      className="w-full max-w-[920px] mx-auto space-y-4 pb-8"
    >
      {/* Page Header */}
      <div className="min-w-0">
        <h1
          id="api-manager-heading"
          data-testid="api-manager-heading"
          className="font-serif text-xl sm:text-2xl font-semibold tracking-tight text-[#F6F1E7] leading-tight"
        >
          API Manager
        </h1>
      </div>

      {/* AI request transport: Native Direct by default, optional Server Gateway */}
      <StudioCard
        variant="surface"
        as="section"
        aria-label="AI connection mode"
        data-testid="api-manager-connection-mode"
        className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
      >
        <div className="min-w-0 space-y-1">
          <div className="text-sm font-semibold text-[#F6F1E7]">Server Gateway</div>
          <p className="text-xs leading-relaxed text-[#9A9AA4]">
            {isLocalMode
              ? 'Local Mode — Gateway is forced OFF. Native Direct uses the Android Keystore vault; your saved Gateway preference is retained for a future account session.'
              : serverGatewayEnabled
                ? 'ON — AI requests and API keys use the Chicken backend encrypted vault. Device-local keys are not copied automatically; add/select a key while Gateway is ON.'
                : 'OFF — Android uses Native Direct with the device-local Android Keystore vault. Server-vault keys remain separate.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={!isLocalMode && serverGatewayEnabled}
          aria-label="Server Gateway"
          disabled={isLocalMode}
          data-testid="server-gateway-toggle"
          onClick={() => {
            if (isLocalMode) return;
            const nextEnabled = !serverGatewayEnabled;
            setServerGatewayEnabled(nextEnabled);
            setServerGatewayEnabledState(nextEnabled);
          }}
          className={`inline-flex min-h-[42px] min-w-[112px] items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
            !isLocalMode && serverGatewayEnabled
              ? 'border-emerald-400/40 bg-emerald-500/10 text-emerald-300'
              : 'border-white/15 bg-white/[0.04] text-[#D6D3D1]'
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${!isLocalMode && serverGatewayEnabled ? 'bg-emerald-400' : 'bg-zinc-500'}`} />
          {isLocalMode ? 'OFF' : serverGatewayEnabled ? 'ON' : 'OFF'}
        </button>
      </StudioCard>

      {/* 4 Provider Tabs Horizontally in One Row */}
      <div
        role="tablist"
        aria-label="API Providers"
        data-testid="api-manager-provider-tabs"
        className="grid grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#120B08] border border-white/[0.08]"
      >
        {API_MANAGER_PROVIDERS.map((provider) => {
          const isSelected = activeProvider === provider;
          const providerKeyCount = keys.filter((k) => k.provider === provider).length;
          return (
            <button
              key={provider}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-testid={`provider-tab-${provider}`}
              onClick={() => handleSelectProviderTab(provider)}
              className={`min-h-[42px] px-1.5 sm:px-3 py-1.5 rounded-lg text-xs sm:text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap min-w-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#C9A24D] ${
                isSelected
                  ? 'bg-[#19150C] text-[#F2D37E] border border-[#C9A24D]/50 shadow-sm'
                  : 'text-[#9A9AA4] hover:text-[#F4F4F5] hover:bg-white/[0.03] border border-transparent'
              }`}
            >
              <span className="truncate">{provider}</span>
              {providerKeyCount > 0 && (
                <span
                  className={`hidden sm:inline-block font-mono text-[10px] tabular-nums ${
                    isSelected ? 'text-[#DFC070]' : 'text-[#71717A]'
                  }`}
                >
                  ({providerKeyCount})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Single Dynamic Provider Configuration Box */}
      <StudioCard
        variant="surface"
        as="section"
        aria-label={`${activeProvider} Provider Configuration`}
        data-testid="api-manager-config-box"
        className="p-4 sm:p-5 space-y-4"
      >
        {/* Provider-Specific Configuration Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <StudioFormField
            htmlFor="api-manager-model-select"
            label="Active Model"
            className="sm:col-span-2"
            helperText={
              activeProvider === 'Gemini'
                ? availableModelsForTab.hasVerifiedLiveModels
                  ? 'Verified live key — Gemini uses Gemini 4 Hydrogen (gemini-4-hydrogen) exclusively.'
                  : 'Gemini uses Gemini 4 Hydrogen (gemini-4-hydrogen) exclusively.'
                : activeProvider === 'Custom' && !selectedModelForTab
                ? 'No runnable Custom model is selected. Save the key, then run Test Connection to discover models, or enter a model ID below.'
                : availableModelsForTab.hasVerifiedLiveModels
                  ? 'Includes live verified models discovered for this key.'
                  : 'Select from curated catalog or run Test Connection for live discovery.'
            }
          >
            <StudioSelect
              id="api-manager-model-select"
              data-testid="api-manager-model-select"
              selectSize="sm"
              value={selectedModelForTab}
              disabled={isAnyMutationPending || availableModelsForTab.models.length === 0}
              onChange={(e) => handleSelectModel(e.target.value)}
              className="!min-h-[36px] !py-1 !pl-3 !text-xs"
            >
              {availableModelsForTab.models.map((modelOpt) => (
                <option key={modelOpt.modelId} value={modelOpt.modelId}>
                  {modelOpt.source === 'discovered' ? '✓ ' : ''}
                  {modelOpt.displayName} ({modelOpt.modelId})
                </option>
              ))}
            </StudioSelect>
          </StudioFormField>

          {activeProvider === 'OpenAI' && (
            <>
              <StudioFormField htmlFor="api-manager-openai-base-url-input" label="Custom Base URL" requirement="optional" requirementLabel="Optional" error={baseUrlError} errorTestId="api-manager-base-url-error" helperText="Leave empty for official OpenAI, or enter e.g. https://api.freemodel.in/v1" className="sm:col-span-2">
                <StudioInput id="api-manager-openai-base-url-input" data-testid="api-manager-openai-base-url-input" inputSize="sm" type="url" autoComplete="off" spellCheck={false} placeholder="https://api.openai.com/v1" value={customBaseUrlInput} disabled={isAnyMutationPending} onChange={(e) => { const nextVal=e.target.value; setCustomBaseUrlInput(nextVal); if(nextVal.trim()){const check=validateCustomBaseUrlInputClient(nextVal,{required:true});setBaseUrlError(check.valid?null:check.error);}else{setBaseUrlError(null);} }} />
              </StudioFormField>
              <StudioFormField htmlFor="api-manager-openai-model-input" label="Custom Model ID" requirement="optional" requirementLabel="Optional" helperText="Enter the model ID supported by your OpenAI-compatible endpoint when live model discovery is unavailable.">
                <StudioInput id="api-manager-openai-model-input" data-testid="api-manager-openai-model-input" inputSize="sm" type="text" maxLength={120} spellCheck={false} placeholder="e.g., meta-llama/llama-3.3-70b-instruct" value={customModelIdInput} disabled={isAnyMutationPending} onChange={(e)=>setCustomModelIdInput(e.target.value)} onBlur={()=>{if(customModelIdInput.trim() && customModelIdInput.trim()!==selectedModelForTab) handleSelectModel(customModelIdInput.trim());}} />
              </StudioFormField>
            </>
          )}

          {activeProvider === 'Custom' && (
            <>
              <StudioFormField
                htmlFor="api-manager-provider-label-input"
                label="Custom Provider Name"
                requirement="optional"
                requirementLabel="Optional"
                helperText="Friendly name such as OpenRouter, Fireworks, or Groq."
              >
                <StudioInput
                  id="api-manager-provider-label-input"
                  data-testid="api-manager-provider-label-input"
                  inputSize="sm"
                  type="text"
                  maxLength={80}
                  placeholder="e.g., OpenRouter"
                  value={customProviderLabelInput}
                  disabled={isAnyMutationPending}
                  onChange={(e) => setCustomProviderLabelInput(e.target.value)}
                />
              </StudioFormField>

              <StudioFormField
                htmlFor="api-manager-custom-model-input"
                label="Custom Model ID"
                requirement="optional"
                requirementLabel="Optional"
                helperText={
                  customModelIdInput.trim() === 'default-custom-model'
                    ? '`default-custom-model` is only a placeholder. Enter a real model ID or clear the field and run Test Connection to discover models.'
                    : 'Optional: leave blank to save the key first, then run Test Connection for live model discovery.'
                }
              >
                <StudioInput
                  id="api-manager-custom-model-input"
                  data-testid="api-manager-custom-model-input"
                  inputSize="sm"
                  type="text"
                  maxLength={120}
                  spellCheck={false}
                  placeholder="e.g., anthropic/claude-sonnet-4"
                  value={customModelIdInput}
                  disabled={isAnyMutationPending}
                  onChange={(e) => setCustomModelIdInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    e.preventDefault();
                    const rawModelId = customModelIdInput.trim();
                    const nextModelId = normalizeCustomModelIdForSave(customModelIdInput);
                    if (rawModelId && !nextModelId) return;
                    handleSelectModel(nextModelId ?? '');
                  }}
                  onBlur={(e) => {
                    if (!shouldCommitCustomModelOnBlur(e.relatedTarget)) return;
                    const rawModelId = customModelIdInput.trim();
                    const nextModelId = normalizeCustomModelIdForSave(customModelIdInput);
                    if (rawModelId && !nextModelId) return;
                    if ((nextModelId ?? '') !== selectedModelForTab) {
                      handleSelectModel(nextModelId ?? '');
                    }
                  }}
                />
              </StudioFormField>

              <StudioFormField
                htmlFor="api-manager-base-url-input"
                label="API Base URL"
                requirement="required"
                requirementLabel="Required"
                error={baseUrlError}
                errorTestId="api-manager-base-url-error"
                helperText="HTTPS endpoint only (e.g. https://openrouter.ai/api/v1)."
                className="sm:col-span-2"
              >
                <StudioInput
                  id="api-manager-base-url-input"
                  data-testid="api-manager-base-url-input"
                  inputSize="sm"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://openrouter.ai/api/v1"
                  value={customBaseUrlInput}
                  disabled={isAnyMutationPending}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCustomBaseUrlInput(nextVal);
                    if (nextVal.trim()) {
                      const check = validateCustomBaseUrlInputClient(nextVal, { required: true });
                      setBaseUrlError(check.valid ? null : check.error);
                    } else {
                      setBaseUrlError(null);
                    }
                  }}
                />
              </StudioFormField>
            </>
          )}
        </div>

        {/* 4 Functional Action Buttons in ONE Horizontal Row ABOVE the API Key Input */}
        <div className="space-y-2.5 pt-1">
          <div
            data-testid="api-manager-actions-row"
            className="flex flex-nowrap items-stretch gap-1.5 sm:gap-2 w-full"
          >
            <StudioButton
              variant="primary"
              size="sm"
              data-testid="api-manager-add-key-btn"
              loading={isAddingKey}
              disabled={isAnyMutationPending}
              onClick={() => void handleAddKey()}
              leftIcon={<Plus className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />}
              className="flex-1 min-w-0 px-1.5 sm:px-3 text-[10.5px] sm:text-xs"
            >
              Add Key
            </StudioButton>

            <a
              href={getKeyTargetUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="api-manager-get-key-btn"
              aria-label={`Get ${activeProvider} API key`}
              className={getStudioButtonClasses(
                'outline',
                'sm',
                'flex-1 min-w-0 px-1.5 sm:px-3 text-[10.5px] sm:text-xs'
              )}
            >
              <ExternalLink className="hidden sm:inline-block w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
              <span>Get Key</span>
            </a>

            <StudioButton
              variant="secondary"
              size="sm"
              data-testid="api-manager-test-conn-btn"
              loading={isTestingConnection}
              disabled={isAnyMutationPending}
              onClick={() => void handleTestConnection()}
              leftIcon={<Wifi className="hidden sm:inline-block w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.85} />}
              className="flex-[1.55] sm:flex-1 min-w-0 px-1.5 sm:px-3 text-[10.5px] sm:text-xs"
            >
              Test Connection
            </StudioButton>

            <StudioButton
              variant="secondary"
              size="sm"
              data-testid="api-manager-save-api-btn"
              loading={isSavingConfig}
              disabled={isAnyMutationPending}
              onClick={() => void handleSaveApiConfig()}
              leftIcon={<Save className="hidden sm:inline-block w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.85} />}
              className="flex-1 min-w-0 px-1.5 sm:px-3 text-[10.5px] sm:text-xs"
            >
              Save API
            </StudioButton>
          </div>

          {/* Single Compact Single-Line API Key Input (supports single or multi-key paste) */}
          <StudioFormField
            htmlFor="api-manager-key-input"
            label={`${activeProvider} API Key`}
            error={keyInputError}
            errorTestId="api-manager-key-error"
          >
            <StudioInput
              id="api-manager-key-input"
              data-testid="api-manager-key-input"
              inputSize="sm"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={`${activeProvider === 'OpenAI' && customBaseUrlInput.trim() ? 'Paste OpenAI-compatible API key (e.g. fm_...)' : portalInfo.keyPlaceholder} (1 key or comma/newline list)`}
              value={apiKeyInput}
              disabled={isAnyMutationPending}
              onPaste={(e) => {
                const pasted = e.clipboardData?.getData('text') ?? '';
                if (/[\r\n]/.test(pasted)) {
                  e.preventDefault();
                  const normalized = pasted
                    .split(/[\r\n]+/)
                    .map((line) => line.trim())
                    .filter(Boolean)
                    .join(', ');
                  const inputEl = e.currentTarget;
                  const start = inputEl.selectionStart ?? apiKeyInput.length;
                  const end = inputEl.selectionEnd ?? apiKeyInput.length;
                  const nextVal =
                    apiKeyInput.slice(0, start) +
                    (start > 0 && !/[\s,;]$/.test(apiKeyInput.slice(0, start)) ? ', ' : '') +
                    normalized +
                    apiKeyInput.slice(end);
                  setApiKeyInput(nextVal);
                  if (keyInputError) setKeyInputError(null);
                }
              }}
              onChange={(e) => {
                setApiKeyInput(e.target.value);
                if (keyInputError) setKeyInputError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleAddKey();
                }
              }}
            />
          </StudioFormField>
        </div>

        {/* Saved Keys Box — strictly shows saved keys only */}
        <div
          data-testid="api-manager-discovery-status"
          aria-label="Saved API keys"
          className="min-h-[168px] max-h-[338px] overflow-y-auto overscroll-contain rounded-lg bg-[#130C08] border border-white/[0.07] divide-y divide-white/[0.05] text-[11px]"
        >
          {keys.length > 0 ? (
            orderKeysForSequentialTesting(keys).map((item) => {
              const isSelected = selectedKeyForTab?.keyId === item.keyId;
              const isRowTesting = testingKeyId === item.keyId;
              const statusMeta = formatConnectionStatusLabel(item.connectionStatus);
              const displayKeyName = resolveKeyNameForUi(item);
              const customHost =
                item.provider === 'Custom'
                  ? item.providerLabel || getHostnamePreview(item.apiBaseUrl)
                  : null;

              return (
                <div
                  key={item.keyId}
                  data-testid={`api-key-row-${item.keyId}`}
                  className={`min-h-[34px] px-3 py-1.5 flex items-center justify-between gap-2 transition-colors ${
                    isRowTesting
                      ? 'bg-[#22D3EE]/10'
                      : isSelected
                      ? 'bg-[#19150C]/80'
                      : 'hover:bg-white/[0.025]'
                  }`}
                >
                  <button
                    type="button"
                    data-testid={`api-key-select-btn-${item.keyId}`}
                    onClick={() => handleSelectSavedKeyRow(item)}
                    className="flex-1 min-w-0 text-left flex items-center gap-1.5 truncate focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#22D3EE] rounded"
                  >
                    <span className="font-semibold studio-neon-log-heading shrink-0">{item.provider}</span>
                    <span aria-hidden="true" className="text-[#22D3EE]/50">·</span>
                    <span
                      data-testid={`api-key-name-${item.keyId}`}
                      className="font-medium studio-neon-log-text truncate"
                    >
                      {customHost ? `${displayKeyName} (${customHost})` : displayKeyName}
                    </span>
                    <span aria-hidden="true" className="text-[#34D399]/50">·</span>
                    <span className="font-mono studio-neon-log-text tabular-nums shrink-0">
                      {item.maskedApiKey}
                    </span>
                    <span aria-hidden="true" className="text-[#E879F9]/50">·</span>
                    {isRowTesting ? (
                      <span
                        data-testid={`api-key-testing-badge-${item.keyId}`}
                        className="font-medium shrink-0 text-[#38BDF8] animate-pulse"
                      >
                        Testing...
                      </span>
                    ) : (
                      <span
                        className={`font-medium shrink-0 ${
                          statusMeta.tone === 'success'
                            ? 'studio-neon-log-status-pass'
                            : statusMeta.tone === 'error'
                            ? 'text-[#FB7185]'
                            : 'text-[#94A3B8]'
                        }`}
                      >
                        {statusMeta.label}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid={`api-key-delete-btn-${item.keyId}`}
                    aria-label={`Delete ${displayKeyName}`}
                    disabled={isAnyMutationPending}
                    onClick={() => setPendingDeleteKey(item)}
                    className="p-0.5 text-[#22D3EE] hover:text-[#F0ABFC] disabled:opacity-40 shrink-0"
                  >
                    <Trash2 className="w-3 h-3" strokeWidth={1.85} />
                  </button>
                </div>
              );
            })
          ) : (
            <div
              data-testid="api-manager-saved-keys-empty"
              className="min-h-[36px] px-3 py-2 flex items-center justify-between gap-2 leading-snug"
            >
              <span className="font-medium studio-neon-log-heading min-w-0 break-words">
                {isLoadingKeys ? 'Loading saved keys...' : 'No saved API keys yet'}
              </span>
              <span className="text-[10px] font-mono studio-neon-log-text tabular-nums shrink-0">
                0 saved
              </span>
            </div>
          )}
        </div>

        {actionFeedback && (
          <p
            role="status"
            data-testid="api-manager-feedback"
            className={`text-[11px] leading-snug px-1 ${
              actionFeedback.tone === 'error'
                ? 'text-[#FB7185]'
                : actionFeedback.tone === 'warning'
                ? 'text-[#FBBF24]'
                : actionFeedback.tone === 'success'
                ? 'text-[#34D399]'
                : 'text-[#94A3B8]'
            }`}
          >
            {actionFeedback.text}
          </p>
        )}
      </StudioCard>

      {/* Testing Results Log (exclusively inside API Manager) */}
      <TestingResultsLogCard project={project} mode={mode} />

      {/* Safe Delete Confirmation Dialog */}
      <StudioConfirmDialog
        isOpen={Boolean(pendingDeleteKey)}
        onCancel={() => {
          if (!deletingKeyId) setPendingDeleteKey(null);
        }}
        onConfirm={handleConfirmDeleteKey}
        titleId="api-key-delete-confirm-title"
        title="Delete API Key?"
        description={
          pendingDeleteKey ? (
            <span>
              Are you sure you want to permanently delete{' '}
              <strong className="text-[#F4F4F5]">{resolveKeyNameForUi(pendingDeleteKey)}</strong> (
              <span className="font-mono text-[#E6C775]">{pendingDeleteKey.maskedApiKey}</span>) from
              your encrypted vault?
            </span>
          ) : null
        }
        confirmLabel={deletingKeyId ? 'Deleting...' : 'Delete Key'}
        cancelLabel="Cancel"
        confirmVariant="danger"
        confirmTestId="api-key-delete-confirm-btn"
        cancelTestId="api-key-delete-cancel-btn"
        isBusy={Boolean(deletingKeyId)}
      />
    </section>
  );
};
