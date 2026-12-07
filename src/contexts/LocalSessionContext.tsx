import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { UserProfileRecord } from '../core/types';
import {
  activateLocalSession,
  clearNativeLocalSession,
  getActiveLocalSession,
  type LocalSession,
} from '../core/localSession';
import { isNativeDeviceIdentityAvailable } from '../core/NativeDeviceIdentityPlugin';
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
function getOrCreateBrowserOwnerUid(): string {
  const key = 'chicken_local_workspace_id_v1';
  const existing = window.localStorage.getItem(key);
  if (existing?.trim()) return existing.trim();
  const generated = `browser_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
  window.localStorage.setItem(key, generated);
  return generated;
}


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
  const [browserPreview] = useState(() =>
    typeof window !== 'undefined' && !isNativeDeviceIdentityAvailable()
  );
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


  const applyBrowserLocalSession = useCallback(async (ownerUid: string) => {
    await handleAuthSessionTransition(ownerUid, {
      previousUid: null,
      lifecycleRuntime: { isNativeEnvironment: () => false },
    });
    const localProfile = buildLocalProfile(ownerUid);
    setLocalSession(null);
    setUser(localProfile.user);
    setProfile(localProfile.profile);
    setNativeSessionReady(true);
    setNativeSessionError(null);
    setError(null);
    setErrorCode(null);
  }, []);

  const retryNativeSessionSync = useCallback(async () => {
    if (browserPreview) {
      setAuthLoading(true);
      try { await applyBrowserLocalSession(getOrCreateBrowserOwnerUid()); }
      finally { setAuthLoading(false); }
      return;
    }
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
  }, [applyLocalSession, applyBrowserLocalSession, browserPreview]);

  useEffect(() => {
    let cancelled = false;
    const startLocalSession = async () => {
      if (!isNativeDeviceIdentityAvailable()) {
        await applyBrowserLocalSession(getOrCreateBrowserOwnerUid());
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
  }, [applyLocalSession, applyBrowserLocalSession]);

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
    isLocalMode: Boolean(localSession) || browserPreview,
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
