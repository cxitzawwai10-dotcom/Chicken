import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  extractAuthErrorCode,
  mapFirebaseAuthError,
  shouldTriggerUnauthorizedSignOut,
} from '../core/authLogic';
import { handleAuthSessionTransition } from '../core/authNativeLifecycle';
import type { UserProfileRecord } from '../core/types';
import {
  activateLocalSession,
  clearNativeLocalSession,
  getActiveLocalSession,
  invalidatePendingLocalSessionActivation,
  type LocalSession,
} from '../core/localSession';
import { isNativeDeviceIdentityAvailable } from '../core/NativeDeviceIdentityPlugin';
import { subscribeUnauthorized } from '../lib/apiClient';
import { auth, googleProvider, testConnection } from '../lib/firebase';
import {
  buildFallbackUserProfile,
  isFirestoreOfflineError,
  upsertUserProfile,
} from '../lib/firestoreUserService';

interface AuthContextValue {
  user: User | null;
  localSession: LocalSession | null;
  ownerUid: string | null;
  isLocalMode: boolean;
  profile: UserProfileRecord | null;
  profileSynced: boolean;
  authLoading: boolean;
  nativeSessionReady: boolean;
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

function isFirebaseSessionCredentialFailure(err: unknown): boolean {
  const code = extractAuthErrorCode(err).toLowerCase();
  const message = err instanceof Error ? err.message : String(err ?? '');
  const invalidCredentialCodes = new Set([
    'auth/invalid-user-token',
    'auth/user-token-expired',
    'auth/user-disabled',
    'auth/invalid-api-key',
    'auth/project-not-found',
    'auth/invalid-credential',
  ]);
  return (
    invalidCredentialCodes.has(code) ||
    /firebase id token is invalid|firebase did not provide an id token|active firebase account does not match/i.test(
      message
    )
  );
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [localSession, setLocalSession] = useState<LocalSession | null>(null);
  const ownerUid = user?.uid ?? localSession?.ownerUid ?? null;
  const [profile, setProfile] = useState<UserProfileRecord | null>(null);
  const [profileSynced, setProfileSynced] = useState<boolean>(false);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [nativeSessionReady, setNativeSessionReady] = useState<boolean>(false);
  const [nativeSessionError, setNativeSessionError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const prevUidRef = useRef<string | null>(null);
  const authTransitionSeqRef = useRef<number>(0);
  const intentionalSignOutRef = useRef<boolean>(false);
  const skipLocalModeAfterSignOutRef = useRef<boolean>(false);
  const pendingSignupNameByEmailRef = useRef<Map<string, string>>(new Map());

  const clearError = useCallback(() => {
    setError(null);
    setErrorCode(null);
  }, []);

  const clearNotice = useCallback(() => {
    setNotice(null);
  }, []);

  const setMappedAuthError = useCallback((err: unknown) => {
    setError(mapFirebaseAuthError(err));
    const code = extractAuthErrorCode(err);
    setErrorCode(code || null);
  }, []);

  const synchronizeSessionForUser = useCallback(async (nextUser: User | null) => {
    const seq = ++authTransitionSeqRef.current;
    invalidatePendingLocalSessionActivation();
    setAuthLoading(true);

    if (!nextUser) {
      await handleAuthSessionTransition(null, { previousUid: prevUidRef.current }).catch(
        () => undefined
      );
      if (seq !== authTransitionSeqRef.current) return;
      if (isNativeDeviceIdentityAvailable()) {
        await clearNativeLocalSession().catch(() => undefined);
      }
      if (seq !== authTransitionSeqRef.current) return;
      prevUidRef.current = null;
      setUser(null);
      setLocalSession(null);
      setProfile(null);
      setProfileSynced(false);
      setNativeSessionReady(false);
      setNativeSessionError(null);

      // Explicitly signing out of a device-local session must not immediately
      // recreate that same session from the ensuing Firebase null-user callback.
      if (skipLocalModeAfterSignOutRef.current) {
        skipLocalModeAfterSignOutRef.current = false;
        setNativeSessionReady(true);
        setAuthLoading(false);
        return;
      }

      // Android Local Mode starts from a native Keystore-backed identity.
      // It is intentionally separate from Firebase User and cannot authenticate Gateway.
      if (isNativeDeviceIdentityAvailable()) {
        try {
          const local = await activateLocalSession();
          if (seq !== authTransitionSeqRef.current) return;
          await handleAuthSessionTransition(local.ownerUid, {
            previousUid: null,
            lifecycleRuntime: {
              isNativeEnvironment: () => true,
              syncNativeOwner: async (nextOwner) => {
                if (nextOwner === null) await clearNativeLocalSession();
                // activateLocalSession already activated this exact owner natively.
              },
            },
          });
          if (seq !== authTransitionSeqRef.current) return;
          prevUidRef.current = local.ownerUid;
          setLocalSession(local);
          setNativeSessionReady(true);
          setAuthLoading(false);
          return;
        } catch (err) {
          if (seq !== authTransitionSeqRef.current) return;
          const msg = err instanceof Error
            ? err.message
            : 'Unable to initialize the native Local Mode session.';
          setLocalSession(null);
          setNativeSessionError(msg);
          setNativeSessionReady(false);
          setAuthLoading(false);
          return;
        }
      }

      setNativeSessionReady(true);
      setAuthLoading(false);
      return;
    }

    if (isNativeDeviceIdentityAvailable()) {
      // Also invalidates a native Local Mode activation still inspecting SQLCipher.
      // If a Firebase account owner is already active, the native plugin rejects this
      // local-only clear and the normal Firebase transition below owns the switch.
      await clearNativeLocalSession().catch(() => undefined);
    }
    setLocalSession(null);
    setNativeSessionReady(false);
    setNativeSessionError(null);

    try {
      await handleAuthSessionTransition(nextUser.uid, { previousUid: prevUidRef.current });
    } catch (err) {
      if (seq !== authTransitionSeqRef.current) return;
      if (isNativeDeviceIdentityAvailable() && isFirebaseSessionCredentialFailure(err)) {
        // An expired/deleted Firebase session must not strand Android in the login gate.
        // Clear only the remote auth session; the null-user transition then enters the
        // native Local Mode path, which independently checks/adopts on-device data.
        prevUidRef.current = null;
        await firebaseSignOut(auth).catch(() => undefined);
        return;
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Failed to initialize device-local security storage for this account.';
      prevUidRef.current = null;
      setLocalSession(null);
      setUser(nextUser);
      setProfile(null);
      setProfileSynced(false);
      setNativeSessionReady(false);
      setNativeSessionError(msg);
      setAuthLoading(false);
      return;
    }

    if (seq !== authTransitionSeqRef.current) return;
    prevUidRef.current = nextUser.uid;
    setLocalSession(null);
    setUser(nextUser);
    setProfileSynced(false);
    setNativeSessionReady(true);

    const emailKey = (nextUser.email ?? '').trim().toLowerCase();
    const pendingName = emailKey ? pendingSignupNameByEmailRef.current.get(emailKey) : undefined;

    try {
      void testConnection();
      const synced = await upsertUserProfile(nextUser, pendingName);
      if (seq !== authTransitionSeqRef.current) return;
      setProfile(synced);
      setProfileSynced(true);
    } catch (err) {
      if (seq !== authTransitionSeqRef.current) return;
      if (isFirestoreOfflineError(err)) {
        console.warn('Firestore is offline; using local session profile until reconnected.');
      } else {
        console.error('Failed to synchronize Firestore user profile:', err);
      }
      setProfileSynced(false);
      setProfile(buildFallbackUserProfile(nextUser, pendingName));
    } finally {
      if (seq === authTransitionSeqRef.current) {
        setAuthLoading(false);
      }
    }
  }, []);

  const retryNativeSessionSync = useCallback(async () => {
    const active = auth.currentUser ?? user;
    await synchronizeSessionForUser(active);
  }, [synchronizeSessionForUser, user]);

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (nextUser) => {
      if (nextUser) {
        intentionalSignOutRef.current = false;
        skipLocalModeAfterSignOutRef.current = false;
      }
      void synchronizeSessionForUser(nextUser);
    });

    const unsubscribe401 = subscribeUnauthorized(() => {
      if (
        !shouldTriggerUnauthorizedSignOut({
          hasCurrentUser: Boolean(auth.currentUser),
          trackedUid: prevUidRef.current,
          intentionalSignOutInProgress: intentionalSignOutRef.current,
        })
      ) {
        return;
      }
      setNotice(null);
      setErrorCode('auth/session-expired');
      setError('သင်၏ အကောင့်သက်တမ်း ကုန်ဆုံးသွားပါသည်။ ကျေးဇူးပြု၍ ပြန်လည်ဝင်ရောက်ပါ။');
      void handleAuthSessionTransition(null, { previousUid: prevUidRef.current }).catch(
        () => undefined
      );
      void firebaseSignOut(auth);
    });

    return () => {
      unsubscribeAuth();
      unsubscribe401();
    };
  }, [synchronizeSessionForUser]);

  useEffect(() => {
    if (!user || profileSynced || authLoading || !nativeSessionReady) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const retrySync = async () => {
      if (cancelled || !auth.currentUser || auth.currentUser.uid !== user.uid) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const synced = await upsertUserProfile(auth.currentUser);
        if (!cancelled) {
          setProfile(synced);
          setProfileSynced(true);
        }
      } catch {
        attempt += 1;
        if (!cancelled && attempt < 4) {
          retryTimer = setTimeout(() => void retrySync(), 4000 * attempt);
        }
      }
    };

    const onOnline = () => {
      void retrySync();
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
    }
    retryTimer = setTimeout(() => void retrySync(), 3500);

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
    };
  }, [user, profileSynced, authLoading, nativeSessionReady]);

  const syncProfileAfterAuth = useCallback(
    async (signedInUser: User, overrideDisplayName?: string) => {
      try {
        const synced = await upsertUserProfile(signedInUser, overrideDisplayName);
        setProfile(synced);
        setProfileSynced(true);
      } catch (syncErr) {
        if (!isFirestoreOfflineError(syncErr)) {
          console.warn('Profile sync deferred after authentication:', syncErr);
        }
        setProfile(buildFallbackUserProfile(signedInUser, overrideDisplayName));
        setProfileSynced(false);
      }
    },
    []
  );

  const signInWithGoogle = useCallback(async (): Promise<boolean> => {
    setIsSubmitting(true);
    clearError();
    setNotice(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      await syncProfileAfterAuth(cred.user);
      return true;
    } catch (err) {
      setMappedAuthError(err);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [clearError, setMappedAuthError, syncProfileAfterAuth]);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<boolean> => {
      setIsSubmitting(true);
      clearError();
      setNotice(null);
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        await syncProfileAfterAuth(cred.user);
        return true;
      } catch (err) {
        setMappedAuthError(err);
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [clearError, setMappedAuthError, syncProfileAfterAuth]
  );

  const signUpWithEmail = useCallback(
    async (displayName: string, email: string, password: string): Promise<boolean> => {
      setIsSubmitting(true);
      clearError();
      setNotice(null);
      const cleanName = displayName.trim();
      const cleanEmail = email.trim();
      const emailKey = cleanEmail.toLowerCase();
      if (cleanName && emailKey) {
        pendingSignupNameByEmailRef.current.set(emailKey, cleanName);
      }
      try {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        if (cleanName) {
          await updateProfile(cred.user, { displayName: cleanName });
          await cred.user.reload().catch(() => undefined);
          if (auth.currentUser?.uid === cred.user.uid) {
            setUser(auth.currentUser);
          }
        }
        await syncProfileAfterAuth(auth.currentUser ?? cred.user, cleanName);
        return true;
      } catch (err) {
        setMappedAuthError(err);
        return false;
      } finally {
        if (emailKey) {
          pendingSignupNameByEmailRef.current.delete(emailKey);
        }
        setIsSubmitting(false);
      }
    },
    [clearError, setMappedAuthError, syncProfileAfterAuth]
  );

  const resetPasswordWithEmail = useCallback(
    async (email: string): Promise<boolean> => {
      setIsSubmitting(true);
      clearError();
      setNotice(null);
      const cleanEmail = email.trim();
      try {
        await sendPasswordResetEmail(auth, cleanEmail);
        setNotice(
          `စကားဝှက် ပြန်လည်သတ်မှတ်ရန် လင့်ခ်ကို ${cleanEmail} သို့ ပေးပို့ပြီးပါပြီ။ Inbox နှင့် Spam ဖိုင်တွဲကို စစ်ဆေးပါ။`
        );
        return true;
      } catch (err) {
        setMappedAuthError(err);
        return false;
      } finally {
        setIsSubmitting(false);
      }
    },
    [clearError, setMappedAuthError]
  );

  const sendVerificationEmail = useCallback(async (): Promise<boolean> => {
    const active = auth.currentUser;
    if (!active) {
      setError('အီးမေးလ် အတည်ပြုလင့်ခ် ပို့ရန် အကောင့်ဝင်ထားရန် လိုအပ်ပါသည်။');
      return false;
    }
    setIsSubmitting(true);
    clearError();
    setNotice(null);
    try {
      await sendEmailVerification(active);
      setNotice(
        `အီးမေးလ် အတည်ပြုလင့်ခ်ကို ${active.email || 'သင့်အီးမေးလ်'} သို့ ပေးပို့ပြီးပါပြီ။`
      );
      return true;
    } catch (err) {
      setMappedAuthError(err);
      return false;
    } finally {
      setIsSubmitting(false);
    }
  }, [clearError, setMappedAuthError]);

  const signOut = useCallback(async (): Promise<void> => {
    intentionalSignOutRef.current = true;
    clearError();
    setNotice(null);
    const wasLocalMode = Boolean(getActiveLocalSession());
    const shouldExitLocalMode = wasLocalMode || !auth.currentUser;
    skipLocalModeAfterSignOutRef.current = shouldExitLocalMode;
    try {
      if (wasLocalMode) {
        await clearNativeLocalSession().catch(() => undefined);
        await handleAuthSessionTransition(null, {
          previousUid: prevUidRef.current,
          lifecycleRuntime: {
            isNativeEnvironment: () => true,
            syncNativeOwner: async () => undefined,
          },
        }).catch(() => undefined);
      } else {
        await handleAuthSessionTransition(null, { previousUid: prevUidRef.current }).catch(
          () => undefined
        );
      }
      prevUidRef.current = null;
      setUser(null);
      setLocalSession(null);
      setProfile(null);
      setProfileSynced(false);
      setNativeSessionError(null);
      setNativeSessionReady(shouldExitLocalMode);
      setAuthLoading(!shouldExitLocalMode);
      await firebaseSignOut(auth);
    } catch (err) {
      setMappedAuthError(err);
    } finally {
      intentionalSignOutRef.current = false;
    }
  }, [clearError, setMappedAuthError]);

  return (
    <AuthContext.Provider
      value={{
        user,
        localSession,
        ownerUid,
        isLocalMode: Boolean(localSession),
        profile,
        profileSynced,
        authLoading,
        nativeSessionReady,
        nativeSessionError,
        isSubmitting,
        error,
        errorCode,
        notice,
        clearError,
        clearNotice,
        retryNativeSessionSync,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resetPasswordWithEmail,
        sendVerificationEmail,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>.');
  }
  return ctx;
}
