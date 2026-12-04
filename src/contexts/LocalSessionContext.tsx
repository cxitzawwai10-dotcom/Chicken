import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  activateLocalSession,
  getActiveLocalSession,
  type LocalSession,
} from '../core/localSession';
import { isNativeDeviceIdentityAvailable } from '../core/NativeDeviceIdentityPlugin';
import { getOrCreateLocalDeviceIdentity } from '../core/localDeviceIdentity';
import { handleAuthSessionTransition } from '../core/authNativeLifecycle';

interface LocalSessionContextValue {
  ownerUid: string | null;
  localSession: LocalSession | null;
  isLocalMode: boolean;
  sessionLoading: boolean;
  nativeSessionReady: boolean;
  browserPreview: boolean;
  nativeSessionError: string | null;
  retryNativeSessionSync: () => Promise<void>;
}

const LocalSessionContext = createContext<LocalSessionContextValue | null>(null);

export const LocalSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [ownerUid, setOwnerUid] = useState<string | null>(null);
  const [localSession, setLocalSession] = useState<LocalSession | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [nativeSessionReady, setNativeSessionReady] = useState(false);
  const [browserPreview] = useState(() => {
    if (typeof window === 'undefined' || isNativeDeviceIdentityAvailable()) return false;
    return new URLSearchParams(window.location.search).get('preview') === 'browser';
  });
  const [nativeSessionError, setNativeSessionError] = useState<string | null>(null);

  const retryNativeSessionSync = useCallback(async () => {
    setSessionLoading(true);
    setNativeSessionReady(false);
    setNativeSessionError(null);
    try {
      if (!isNativeDeviceIdentityAvailable()) {
        const identity = getOrCreateLocalDeviceIdentity();
        setOwnerUid(identity.ownerUid);
        setLocalSession(null);
        setNativeSessionReady(true);
        return;
      }

      const session = getActiveLocalSession() ?? await activateLocalSession();
      await handleAuthSessionTransition(session.ownerUid, {
        previousUid: null,
        lifecycleRuntime: {
          isNativeEnvironment: () => true,
          // NativeDeviceIdentityPlugin has already activated this exact local owner.
          syncNativeOwner: async () => undefined,
        },
      });
      setLocalSession(session);
      setOwnerUid(session.ownerUid);
      setNativeSessionReady(true);
    } catch (err) {
      setOwnerUid(null);
      setLocalSession(null);
      setNativeSessionError(
        err instanceof Error ? err.message : 'Unable to initialize the local workspace identity.'
      );
      setNativeSessionReady(false);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  useEffect(() => {
    void retryNativeSessionSync();
  }, [retryNativeSessionSync]);

  const value: LocalSessionContextValue = {
    ownerUid,
    localSession,
    isLocalMode: Boolean(localSession),
    sessionLoading,
    nativeSessionReady,
    browserPreview,
    nativeSessionError,
    retryNativeSessionSync,
  };

  return <LocalSessionContext.Provider value={value}>{children}</LocalSessionContext.Provider>;
};

export function useLocalSession(): LocalSessionContextValue {
  const context = useContext(LocalSessionContext);
  if (!context) throw new Error('useLocalSession must be used inside <LocalSessionProvider>.');
  return context;
}
