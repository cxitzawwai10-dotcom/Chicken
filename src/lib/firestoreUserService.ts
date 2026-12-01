import type { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type { UserProfileRecord } from '../core/types';
import {
  FirestoreOfflineError,
  isFirestoreOfflineError,
} from '../core/firestoreProfileHelpers';
import { auth, db } from './firebase';

export { FirestoreOfflineError, isFirestoreOfflineError };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFallbackUserProfile(
  user: Pick<User, 'uid' | 'displayName' | 'email' | 'photoURL'>,
  overrideDisplayName?: string
): UserProfileRecord {
  const now = new Date().toISOString();
  return {
    uid: user.uid,
    displayName: truncateUtf8Bytes(
      overrideDisplayName?.trim() ||
        user.displayName?.trim() ||
        user.email?.split('@')[0] ||
        'Studio Creator',
      120
    ),
    email: truncateUtf8Bytes((user.email ?? '').trim(), 254),
    photoURL: truncateUtf8Bytes((user.photoURL ?? '').trim(), 1000),
    createdAt: now,
    updatedAt: now,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const utf8Encoder = new TextEncoder();

/**
 * Firestore Security Rules `.size()` measures UTF-8 byte length, not JS UTF-16 code units.
 * Burmese characters are 3 UTF-8 bytes each, so JS `.slice()` alone can exceed rule bounds.
 */
export function truncateUtf8Bytes(value: string, maxBytes: number): string {
  if (maxBytes <= 0 || !value) return '';
  if (utf8Encoder.encode(value).length <= maxBytes) return value;
  let result = '';
  let byteCount = 0;
  for (const char of value) {
    const charBytes = utf8Encoder.encode(char).length;
    if (byteCount + charBytes > maxBytes) break;
    result += char;
    byteCount += charBytes;
  }
  return result;
}

function formatFirestoreTimestamp(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return new Date().toISOString();
}

const profileQueueByUid = new Map<string, Promise<UserProfileRecord>>();

export async function upsertUserProfile(
  user: User,
  overrideDisplayName?: string
): Promise<UserProfileRecord> {
  const previous = profileQueueByUid.get(user.uid) ?? Promise.resolve(undefined as unknown as UserProfileRecord);
  const nextRun = previous
    .catch(() => undefined)
    .then(() => runUpsertUserProfile(user, overrideDisplayName));

  profileQueueByUid.set(user.uid, nextRun);
  try {
    return await nextRun;
  } finally {
    if (profileQueueByUid.get(user.uid) === nextRun) {
      profileQueueByUid.delete(user.uid);
    }
  }
}

async function runUpsertUserProfile(
  user: User,
  overrideDisplayName?: string
): Promise<UserProfileRecord> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new FirestoreOfflineError();
  }

  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const resolvedDisplayName = truncateUtf8Bytes(
    overrideDisplayName?.trim() ||
      user.displayName?.trim() ||
      user.email?.split('@')[0] ||
      'Studio Creator',
    120
  );
  const resolvedEmail = truncateUtf8Bytes((user.email ?? '').trim(), 254);
  const resolvedPhotoURL = truncateUtf8Bytes((user.photoURL ?? '').trim(), 1000);

  if (typeof user.getIdToken === 'function') {
    await user.getIdToken().catch(() => undefined);
  }

  let existingSnap;
  try {
    existingSnap = await getDocFromServer(ref);
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      throw new FirestoreOfflineError(
        error instanceof Error ? error.message : 'Failed to get document because the client is offline.'
      );
    }
    handleFirestoreError(error, OperationType.GET, path);
  }

  if (!existingSnap.exists()) {
    try {
      await setDoc(ref, {
        uid: user.uid,
        displayName: resolvedDisplayName,
        email: resolvedEmail,
        photoURL: resolvedPhotoURL,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        throw new FirestoreOfflineError(
          error instanceof Error ? error.message : 'Failed to write document because the client is offline.'
        );
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  } else {
    try {
      await updateDoc(ref, {
        displayName: resolvedDisplayName,
        email: resolvedEmail,
        photoURL: resolvedPhotoURL,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isFirestoreOfflineError(error)) {
        throw new FirestoreOfflineError(
          error instanceof Error ? error.message : 'Failed to update document because the client is offline.'
        );
      }
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  try {
    let freshSnap;
    try {
      freshSnap = await getDocFromServer(ref);
    } catch (serverReadErr) {
      if (isFirestoreOfflineError(serverReadErr)) {
        freshSnap = await getDoc(ref);
      } else {
        throw serverReadErr;
      }
    }
    const data = freshSnap.data();
    return {
      uid: user.uid,
      displayName: String(data?.displayName ?? resolvedDisplayName),
      email: String(data?.email ?? resolvedEmail),
      photoURL: String(data?.photoURL ?? resolvedPhotoURL),
      createdAt: formatFirestoreTimestamp(data?.createdAt),
      updatedAt: formatFirestoreTimestamp(data?.updatedAt),
    };
  } catch (error) {
    if (isFirestoreOfflineError(error)) {
      return buildFallbackUserProfile(user, overrideDisplayName);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}
