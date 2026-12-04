import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { UserProfileRecord } from '../core/types';
import {
  activateLocalSession,
  clearNativeLocalSession,
  getActiveLocalSession,
  type LocalSession,
} from '../core/localSession';
import { isNativeDeviceIdentityAvailable } from '../core/NativeDeviceIdentityPlugin';
import { getOrCreateLocalDeviceIdentity } from '../core/localDeviceIdentity';
import { handleAuthSessionTransition } from '../core/authNativeLifecycle';

export interface LocalDeviceUser {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
}

interface LocalSessionContextValue {
  user: LocalDeviceUser | null;
  localSession: LocalSession | null;
  ownerUid: string | null;
  isLocalMode: boolean;
  profile: UserProfileRecord | null;
  profileSynced: boolean;
  authLoading: boolean;
  nativeSessionReady: boolean;
  browserPreview: boolean;
  nativeSessionError: string | null;
  isSubmitting: boolean;
  error: string | null;
  errorCode: string | null;
  notice: string | null;
  clearError: () => void;
  clearNotice: () => void;
  retryNativeSessionSync: () => Promise<void>;
  signInWithGoogle: () => Promise<boolean>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  signUpWithEmail: (displayName: string, email: string, password: string) => Promise<boolean>;
  resetPasswordWithEmail: (email: string) => Promise<boolean>;
  sendVerificationEmail: () => Promise<boolean>;
  signOut: () => Promise<void>;
}

const LocalSessionContext = createContext<LocalSessionContextValue | null>(null);

function buildLocalProfile(ownerUid: string): { user: LocalDeviceUser; profile: UserProfileRecord } {
  const now = new Date().toISOString();
  const user: LocalDeviceUser = {
    uid: ownerUid,
    displayName: 'Studio Creator',
    email: '',
    photoURL: '',
  };
  return {
    user,
    profile: {
      uid: ownerUid,
      displayName: user.displayName,
      email: '',
      photoURL: '',
      createdAt: now,
      updatedAt: now,
    },
  };
}

export const LocalSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [localSession, setLocalSession] = useState<LocalSession | null>(null);
  const [user, setUser] = useState<LocalDeviceUser | null>(null);
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [nativeSessionReady, setNativeSessionReady] = useState(false);
  const [browserPreview] = useState(() => {
    if (typeof window === 'undefined' || isNativeDeviceIdentityAvailable()) return false;
    return new URLSearchParams(window.location.search).get('preview') === 'browser';
  });
  const [nativeSessionError, setNativeSessionError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const applyLocalSession = useCallback(async (session: LocalSession) => {
    await handleAuthSessionTransition(session.ownerUid, {
      previousUid: null,
      lifecycleRuntime: {
        isNativeEnvironment: () => true,
        // NativeDeviceIdentityPlugin has already activated this exact local owner.
        syncNativeOwner: async () => undefined,
      },
    });
    const localProfile = buildLocalProfile(session.ownerUid);
    setLocalSession(session);
    setUser(localProfile.user);
    setProfile(localProfile.profile);
    setNativeSessionReady(true);
    setNativeSessionError(null);
    setError(null);
    setErrorCode(null);
  }, []);

  const retryNativeSessionSync = useCallback(async () => {
    setAuthLoading(true);
    setNativeSessionReady(false);
    setNativeSessionError(null);
    try {
      const existing = getActiveLocalSession();
      if (existing) {
        await applyLocalSession(existing);
      } else {
        const session = await activateLocalSession();
        await applyLocalSession(session);
      }
    } catch (err) {
      const message = err instanceof Error
        ? err.message
        : 'Unable to initialize the secure local device identity.';
      setLocalSession(null);
      setUser(null);
      setProfile(null);
      setNativeSessionError(message);
      setNativeSessionReady(false);
    } finally {
      setAuthLoading(false);
    }
  }, [applyLocalSession]);

  useEffect(() => {
    let cancelled = false;
    const startLocalSession = async () => {
      if (!isNativeDeviceIdentityAvailable()) {
        // Web uses a stable browser-local namespace; it is not a remote auth identity.
        try {
          const identity = getOrCreateLocalDeviceIdentity();
          const localProfile = buildLocalProfile(identity.ownerUid);
          setUser(localProfile.user);
          setProfile(localProfile.profile);
          setNativeSessionReady(true);
        } catch (err) {
          setNativeSessionError(err instanceof Error ? err.message : 'Unable to initialize browser-local workspace identity.');
          setNativeSessionReady(false);
        } finally {
          setAuthLoading(false);
        }
        return;
      }
      try {
        const session = await activateLocalSession();
        if (cancelled) {
          await clearNativeLocalSession().catch(() => undefined);
          return;
        }
        await applyLocalSession(session);
      } catch (err) {
        if (cancelled) return;
        setNativeSessionError(
          err instanceof Error ? err.message : 'Unable to initialize the secure local device identity.'
        );
        setNativeSessionReady(false);
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    };
    void startLocalSession();
    return () => {
      cancelled = true;
    };
  }, [applyLocalSession]);

  const clearError = useCallback(() => {
    setError(null);
    setErrorCode(null);
  }, []);
  const clearNotice = useCallback(() => setNotice(null), []);

  // Account authentication is intentionally unavailable. Users enter through the
  // device-local session and no Firebase/Google/email credential is requested.
  const unavailableSignIn = useCallback(async () => {
    setError('ဤ App တွင် Account Login မလိုအပ်ပါ။ Device Local Mode ဖြင့် တိုက်ရိုက်အသုံးပြုပါ။');
    return false;
  }, []);

  const signOut = useCallback(async () => {
    // There is no account to sign out of. Keep the device-local workspace active.
    await retryNativeSessionSync();
  }, [retryNativeSessionSync]);

  const value: LocalSessionContextValue = {
    user,
    localSession,
    ownerUid: user?.uid ?? localSession?.ownerUid ?? null,
    isLocalMode: Boolean(localSession),
    profile,
    profileSynced: Boolean(profile),
    authLoading,
    nativeSessionReady,
    browserPreview,
    nativeSessionError,
    isSubmitting: false,
    error,
    errorCode,
    notice,
    clearError,
    clearNotice,
    retryNativeSessionSync,
    signInWithGoogle: unavailableSignIn,
    signInWithEmail: unavailableSignIn,
    signUpWithEmail: unavailableSignIn,
    resetPasswordWithEmail: unavailableSignIn,
    sendVerificationEmail: unavailableSignIn,
    signOut,
  };

  return <LocalSessionContext.Provider value={value}>{children}</LocalSessionContext.Provider>;
};

export function useLocalSession(): LocalSessionContextValue {
  const context = useContext(LocalSessionContext);
  if (!context) throw new Error('useLocalSession must be used inside <LocalSessionProvider>.');
  return context;
}
