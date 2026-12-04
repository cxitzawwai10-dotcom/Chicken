import type { LegacyMigrationStatus, NovelProject } from './types';

export type AuthFormMode = 'signin' | 'signup' | 'reset';

export interface AuthFormInput {
  mode: AuthFormMode;
  displayName?: string;
  email: string;
  password: string;
  confirmPassword?: string;
}

export interface AuthFormValidationResult {
  valid: boolean;
  fieldErrors: Partial<Record<'displayName' | 'email' | 'password' | 'confirmPassword', string>>;
  formError: string | null;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateAuthForm(input: AuthFormInput): AuthFormValidationResult {
  const fieldErrors: AuthFormValidationResult['fieldErrors'] = {};
  const trimmedEmail = input.email.trim();
  const trimmedDisplayName = (input.displayName ?? '').trim();

  if (input.mode === 'signup') {
    if (!trimmedDisplayName) {
      fieldErrors.displayName = 'အမည် (Display Name) ထည့်သွင်းပါ။';
    } else if (trimmedDisplayName.length < 2) {
      fieldErrors.displayName = 'အမည်သည် အနည်းဆုံး စာလုံး ၂ လုံးရှိရပါမည်။';
    } else if (trimmedDisplayName.length > 120) {
      fieldErrors.displayName = 'အမည်သည် စာလုံး ၁၂၀ ထက် မကျော်ရပါ။';
    }
  }

  if (!trimmedEmail) {
    fieldErrors.email = 'အီးမေးလ်လိပ်စာ ထည့်သွင်းပါ။';
  } else if (!EMAIL_REGEX.test(trimmedEmail)) {
    fieldErrors.email = 'မှန်ကန်သော အီးမေးလ်လိပ်စာ ပုံစံဖြစ်ရပါမည်။';
  }

  if (input.mode !== 'reset') {
    if (!input.password) {
      fieldErrors.password = 'စကားဝှက် (Password) ထည့်သွင်းပါ။';
    } else if (input.mode === 'signup' && input.password.length < 6) {
      fieldErrors.password = 'စကားဝှက်သည် အနည်းဆုံး ၆ လုံး ရှိရပါမည်။';
    }
  }

  if (input.mode === 'signup') {
    if (!input.confirmPassword) {
      fieldErrors.confirmPassword = 'စကားဝှက်ကို ထပ်မံအတည်ပြုပါ။';
    } else if (input.password !== input.confirmPassword) {
      fieldErrors.confirmPassword = 'စကားဝှက် နှစ်ခု တူညီမှုမရှိပါ။';
    }
  }

  const keys = Object.keys(fieldErrors);
  return {
    valid: keys.length === 0,
    fieldErrors,
    formError: keys.length > 0 ? fieldErrors[keys[0] as keyof typeof fieldErrors] ?? null : null,
  };
}

export function extractAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const raw = String((error as { code?: unknown }).code ?? '').trim();
    if (raw) return raw;
  }
  const message = error instanceof Error ? error.message : String(error ?? '');
  const match = message.match(/\b(auth\/[a-z0-9-]+)\b/i);
  return match ? match[1].toLowerCase() : '';
}

/**
 * Only credentials known to be invalid should trigger an automatic switch to Local Mode.
 * Transient network, throttling, and service errors must not silently sign users out.
 */
export function isFirebaseSessionCredentialFailure(error: unknown): boolean {
  const code = extractAuthErrorCode(error).toLowerCase();
  const message = error instanceof Error ? error.message : String(error ?? '');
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

export function shouldTriggerUnauthorizedSignOut(params: {
  hasCurrentUser: boolean;
  trackedUid: string | null;
  intentionalSignOutInProgress: boolean;
  isLocalSession?: boolean;
}): boolean {
  if (params.intentionalSignOutInProgress || params.isLocalSession) return false;
  return Boolean(params.hasCurrentUser || (params.trackedUid && params.trackedUid.trim()));
}

export function mapFirebaseAuthError(error: unknown): string {
  const code = extractAuthErrorCode(error);
  const message = error instanceof Error ? error.message : String(error ?? '');

  switch (code) {
    case 'auth/invalid-email':
    case 'auth/missing-email':
      return 'မှန်ကန်သော အီးမေးလ်လိပ်စာ ထည့်သွင်းပါ။';
    case 'auth/user-disabled':
      return 'ဤအကောင့်ကို ယာယီပိတ်ထားပါသည်။';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'အီးမေးလ် သို့မဟုတ် စကားဝှက် မမှန်ကန်ပါ။';
    case 'auth/email-already-in-use':
      return 'ဤအီးမေးလ်ဖြင့် အကောင့်တစ်ခု ဖွင့်ထားပြီးသား ဖြစ်ပါသည်။ Sign In ဖြင့် ဝင်ရောက်ပါ။';
    case 'auth/weak-password':
      return 'စကားဝှက် အားနည်းနေပါသည်။ အနည်းဆုံး စာလုံး ၆ လုံး ထည့်သွင်းပါ။';
    case 'auth/too-many-requests':
      return 'ကြိုးစားမှု အကြိမ်ရေ များနေပါသည်။ ခေတ္တစောင့်ပြီးမှ ပြန်လည်ကြိုးစားပါ။';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In ဝင်းဒိုးကို ပိတ်လိုက်ပါသည်။ ထပ်မံကြိုးစားနိုင်ပါသည်။';
    case 'auth/popup-blocked':
      return 'ဘရောက်ဇာမှ Popup ကို ပိတ်ထားပါသည်။ Popup ခွင့်ပြုပါ သို့မဟုတ် အောက်ရှိ အီးမေးလ်နှင့် စကားဝှက်ဖြင့် ဝင်ရောက်ပါ။';
    case 'auth/cancelled-popup-request':
      return 'Google Sign-In တောင်းဆိုမှုကို ပယ်ဖျက်လိုက်ပါသည်။';
    case 'auth/unauthorized-domain':
      return 'ဤဝဘ်လိပ်စာ (Domain) ကို Firebase Console > Authentication > Settings > Authorized domains တွင် ခွင့်ပြုပေးရန် လိုအပ်ပါသည်။';
    case 'auth/web-storage-unsupported':
    case 'auth/operation-not-supported-in-this-environment':
      return 'ဘရောက်ဇာ Cookie / Storage ကန့်သတ်ထားသဖြင့် Popup Login အလုပ်မလုပ်ပါ။ Cookie ခွင့်ပြုပါ သို့မဟုတ် အီးမေးလ်ဖြင့် ဝင်ရောက်ပါ။';
    case 'auth/requires-recent-login':
      return 'လုံခြုံရေးအရ မကြာသေးမီက ပြန်လည်ဝင်ရောက်ထားရန် လိုအပ်ပါသည်။';
    case 'auth/operation-not-allowed':
      return 'Firebase Console တွင် Email/Password ဝင်ရောက်မှုကို မဖွင့်ရသေးပါ။ "Google ဖြင့် ဆက်လက်ဝင်ရောက်မည်" ကို နှိပ်၍ ချက်ချင်းဝင်ရောက်နိုင်ပါသည်။';
    case 'auth/network-request-failed':
      return 'အင်တာနက်ချိတ်ဆက်မှု မအောင်မြင်ပါ။ ချိတ်ဆက်မှုကို စစ်ဆေးပြီး ပြန်ကြိုးစားပါ။';
    default:
      if (message.includes('auth/operation-not-allowed')) {
        return 'Firebase Console တွင် Email/Password ဝင်ရောက်မှုကို မဖွင့်ရသေးပါ။ "Google ဖြင့် ဆက်လက်ဝင်ရောက်မည်" ကို နှိပ်၍ ချက်ချင်းဝင်ရောက်နိုင်ပါသည်။';
      }
      return message || 'အကောင့်ဝင်ရောက်မှု မအောင်မြင်ပါ။';
  }
}

export function canAccessProject(
  project: Pick<NovelProject, 'owner_uid'> | null | undefined,
  authenticatedUid: string | null | undefined
): boolean {
  if (!project || !authenticatedUid || !authenticatedUid.trim()) return false;
  if (!project.owner_uid || !project.owner_uid.trim()) return false;
  return project.owner_uid.trim() === authenticatedUid.trim();
}

export function sanitizeProjectPatchForOwner<T extends Record<string, unknown>>(
  patch: T
): Omit<T, 'owner_uid' | 'migrated_at'> {
  if (!patch || typeof patch !== 'object') {
    return {} as Omit<T, 'owner_uid' | 'migrated_at'>;
  }
  const clone = { ...patch };
  delete (clone as Record<string, unknown>).owner_uid;
  delete (clone as Record<string, unknown>).migrated_at;
  return clone;
}

export interface LegacyDatabaseSnapshot {
  projects: NovelProject[];
  legacy_owner_uid?: string | null;
  legacy_claimed_at?: string | null;
}

export function getLegacyMigrationStatusFromDb(
  db: LegacyDatabaseSnapshot,
  requestingUid: string | null | undefined
): LegacyMigrationStatus {
  const unclaimed = db.projects.filter(
    (p) => !p.owner_uid || !p.owner_uid.trim()
  );
  const claimedByUid =
    typeof db.legacy_owner_uid === 'string' && db.legacy_owner_uid.trim()
      ? db.legacy_owner_uid.trim()
      : null;

  return {
    unclaimedCount: unclaimed.length,
    unclaimedTitles: unclaimed.map((p) => p.project.title || p.project.project_id),
    claimedByUid,
    claimedAt: db.legacy_claimed_at ?? null,
    availableToClaim: Boolean(
      requestingUid && requestingUid.trim() && !claimedByUid && unclaimed.length > 0
    ),
  };
}

export function planLegacyMigration(
  db: LegacyDatabaseSnapshot,
  ownerUid: string,
  timestamp: string
): {
  claimedCount: number;
  updatedProjects: NovelProject[];
  legacy_owner_uid: string;
  legacy_claimed_at: string;
} {
  const cleanUid = ownerUid.trim();
  if (!cleanUid) {
    throw new Error('Authenticated UID is required to claim legacy projects.');
  }

  const existingClaimant =
    typeof db.legacy_owner_uid === 'string' && db.legacy_owner_uid.trim()
      ? db.legacy_owner_uid.trim()
      : null;

  if (existingClaimant && existingClaimant !== cleanUid) {
    throw new Error('Legacy projects have already been claimed by another owner account.');
  }

  let claimedCount = 0;
  const updatedProjects = db.projects.map((project) => {
    if (!project.owner_uid || !project.owner_uid.trim()) {
      claimedCount += 1;
      return {
        ...project,
        owner_uid: cleanUid,
        migrated_at: project.migrated_at ?? timestamp,
      };
    }
    return project;
  });

  return {
    claimedCount,
    updatedProjects,
    legacy_owner_uid: cleanUid,
    legacy_claimed_at: db.legacy_claimed_at ?? timestamp,
  };
}
