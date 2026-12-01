import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  FlaskConical,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  ShieldCheck,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { validateAuthForm, type AuthFormMode } from '../core/authLogic';
import { useAuth } from '../contexts/AuthContext';
import { BaganAtmosphereBackdrop } from './BaganAtmosphereBackdrop';
import {
  StudioButton,
  StudioCard,
  StudioFormField,
  StudioInput,
  StudioNotice,
} from './ui/StudioPrimitives';

interface AuthGateViewProps {
  onEnterMockMode?: () => void;
}

const REMEMBERED_EMAIL_KEY = 'cinematic_studio_remembered_email';

function readRememberedEmail(): string {
  try {
    if (typeof window === 'undefined') return '';
    return window.localStorage.getItem(REMEMBERED_EMAIL_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export const AuthGateView: React.FC<AuthGateViewProps> = ({ onEnterMockMode }) => {
  const {
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    resetPasswordWithEmail,
    isSubmitting,
    error,
    errorCode,
    notice,
    clearError,
    clearNotice,
  } = useAuth();

  const [mode, setMode] = useState<AuthFormMode>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(() => readRememberedEmail());
  const [rememberEmail, setRememberEmail] = useState(() => Boolean(readRememberedEmail()));
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<'displayName' | 'email' | 'password' | 'confirmPassword', string>>
  >({});

  const configuredProjectId =
    firebaseConfig?.projectId && firebaseConfig.projectId !== 'remixed-project-id'
      ? firebaseConfig.projectId.trim()
      : '';
  const firebaseProvidersUrl = configuredProjectId
    ? `https://console.firebase.google.com/project/${encodeURIComponent(configuredProjectId)}/authentication/providers`
    : 'https://console.firebase.google.com/';

  useEffect(() => {
    try {
      if (typeof window === 'undefined') return;
      if (!rememberEmail) {
        window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, [rememberEmail]);

  const persistRememberedEmail = (cleanEmail: string) => {
    try {
      if (typeof window === 'undefined') return;
      if (rememberEmail && cleanEmail) {
        window.localStorage.setItem(REMEMBERED_EMAIL_KEY, cleanEmail);
      } else {
        window.localStorage.removeItem(REMEMBERED_EMAIL_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  };

  const switchMode = (nextMode: AuthFormMode) => {
    setMode(nextMode);
    setFieldErrors({});
    clearError();
    clearNotice();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearError();
    clearNotice();

    const trimmedEmail = email.trim();
    const check = validateAuthForm({
      mode,
      displayName,
      email: trimmedEmail,
      password,
      confirmPassword,
    });

    if (!check.valid) {
      setFieldErrors(check.fieldErrors);
      return;
    }

    setFieldErrors({});
    if (mode === 'reset') {
      const ok = await resetPasswordWithEmail(trimmedEmail);
      if (ok) {
        persistRememberedEmail(trimmedEmail);
      }
      return;
    }

    if (mode === 'signin') {
      const ok = await signInWithEmail(trimmedEmail, password);
      if (ok) {
        persistRememberedEmail(trimmedEmail);
      }
    } else {
      const ok = await signUpWithEmail(displayName, trimmedEmail, password);
      if (ok) {
        persistRememberedEmail(trimmedEmail);
      }
    }
  };

  const handleGoogleLogin = async () => {
    setFieldErrors({});
    clearError();
    clearNotice();
    await signInWithGoogle();
  };

  const activeTabMode: 'signin' | 'signup' = mode === 'signup' ? 'signup' : 'signin';

  return (
    <div
      data-testid="auth-gate-view"
      className="relative min-h-[100dvh] bg-[#120B08] text-[#F7EFE2] flex flex-col items-center justify-center px-4 py-8 overflow-x-hidden"
    >
      {/* Bagan Twilight Atmosphere */}
      <BaganAtmosphereBackdrop />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-[radial-gradient(ellipse_at_top,rgba(196,94,44,0.18),transparent_58%)]"
      />

      <div className="relative z-10 w-full max-w-[440px] space-y-5">
        {/* Studio Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-[#16120B] border border-[#C9A24D]/45 shadow-[0_8px_24px_rgba(201,162,77,0.16)] mx-auto">
            <Film className="w-6 h-6 text-[#DFC070]" strokeWidth={1.75} />
          </div>
          <div className="space-y-1">
            <h1 className="font-serif text-2xl sm:text-[26px] font-semibold tracking-tight text-[#F6F1E7]">
              Cinematic AI Studio
            </h1>
            <p className="text-xs sm:text-sm text-[#A4A19A]">
              သင့်ဝတ္ထုများနှင့် စတူဒီယိုပရောဂျက်များကို ကိုယ်ပိုင်အကောင့်ဖြင့် လုံခြုံစွာ ထိန်းသိမ်းပါ
            </p>
          </div>
        </div>

        {/* Auth Card */}
        <StudioCard variant="accent" className="p-5 sm:p-6 space-y-4">
          {error && (
            <StudioNotice
              tone="error"
              role="alert"
              testId="auth-error-banner"
              icon={<AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
              actions={
                <div className="flex items-center gap-1.5">
                  {errorCode === 'auth/email-already-in-use' && (
                    <button
                      type="button"
                      data-testid="auth-switch-to-signin-from-error"
                      onClick={() => {
                        setShowEmailForm(true);
                        switchMode('signin');
                      }}
                      className="text-[11px] font-semibold underline text-[#FDE68A] hover:text-white px-1.5 py-0.5 rounded"
                    >
                      Sign In သို့ ပြောင်းမည်
                    </button>
                  )}
                  {errorCode === 'auth/user-not-found' && (
                    <button
                      type="button"
                      data-testid="auth-switch-to-signup-from-error"
                      onClick={() => {
                        setShowEmailForm(true);
                        switchMode('signup');
                      }}
                      className="text-[11px] font-semibold underline text-[#FDE68A] hover:text-white px-1.5 py-0.5 rounded"
                    >
                      Sign Up ဖွင့်မည်
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="သတိပေးချက် ပိတ်ရန်"
                    data-testid="auth-error-dismiss-btn"
                    onClick={clearError}
                    className="p-1 rounded-md text-[#FCA5A5]/80 hover:text-white hover:bg-white/[0.08] transition-colors"
                  >
                    <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                </div>
              }
            >
              <div className="space-y-2">
                <p>{error}</p>
                {errorCode === 'auth/operation-not-allowed' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      data-testid="auth-error-google-signin-btn"
                      disabled={isSubmitting}
                      onClick={() => void handleGoogleLogin()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#C9A24D] hover:bg-[#DFC070] text-[#130C08] px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-60"
                    >
                      Google ဖြင့် ချက်ချင်းဝင်ရောက်မည်
                    </button>
                    <a
                      href={firebaseProvidersUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-[#FDE68A] hover:text-white underline underline-offset-2"
                    >
                      <span>Firebase Console Sign-in method</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                )}
              </div>
            </StudioNotice>
          )}

          {notice && (
            <StudioNotice
              tone="success"
              role="status"
              testId="auth-success-banner"
              icon={<CheckCircle2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />}
              actions={
                <button
                  type="button"
                  aria-label="အသိပေးချက် ပိတ်ရန်"
                  onClick={clearNotice}
                  className="p-1 rounded-md text-[#86EFAC]/80 hover:text-white hover:bg-white/[0.08] transition-colors"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              }
            >
              {notice}
            </StudioNotice>
          )}

          {mode !== 'reset' && (
            <div className="space-y-2">
              {/* Primary Google Sign-In Button */}
              <StudioButton
                type="button"
                variant="primary"
                size="lg"
                data-testid="google-signin-btn"
                loading={isSubmitting}
                disabled={isSubmitting}
                onClick={() => void handleGoogleLogin()}
                className="w-full justify-center font-semibold shadow-[0_8px_24px_rgba(201,162,77,0.24)]"
                leftIcon={
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                }
              >
                Google ဖြင့် ဆက်လက်ဝင်ရောက်မည်
              </StudioButton>
              <p className="text-[11px] text-center text-[#B6B1A6]">
                Google အကောင့်ဖြင့် တစ်ချက်နှိပ်ရုံဖြင့် ချက်ချင်းစတင်အသုံးပြုနိုင်ပါသည်
              </p>
            </div>
          )}

          {mode !== 'reset' && (
            <div className="pt-1 border-t border-white/[0.08]">
              <button
                type="button"
                data-testid="toggle-email-auth-btn"
                aria-expanded={showEmailForm}
                onClick={() => setShowEmailForm((prev) => !prev)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#140D09] hover:bg-[#1E130D] border border-white/[0.08] flex items-center justify-between gap-2 text-xs text-[#C7C2B6] hover:text-[#F6F1E7] transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0 truncate">
                  <Mail className="w-3.5 h-3.5 text-[#DFC070] shrink-0" strokeWidth={1.75} />
                  <span className="truncate">အီးမေးလ် / စကားဝှက်ဖြင့် ဝင်ရောက်ရန်</span>
                </span>
                {showEmailForm ? (
                  <ChevronUp className="w-4 h-4 text-[#9A9AA4] shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-[#9A9AA4] shrink-0" />
                )}
              </button>
            </div>
          )}

          {(showEmailForm || mode === 'reset') && (
            <div className="space-y-4 pt-1">
              {mode !== 'reset' && (
                <div
                  role="tablist"
                  aria-label="အကောင့်ဝင်ရောက်မှု ပုံစံရွေးချယ်ရန်"
                  className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#120A07] border border-white/[0.08]"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTabMode === 'signin'}
                    data-testid="auth-tab-signin"
                    onClick={() => switchMode('signin')}
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      activeTabMode === 'signin'
                        ? 'bg-[#19150C] text-[#F2D37E] border border-[#C9A24D]/45 shadow-sm'
                        : 'text-[#9A9AA4] hover:text-[#F4F4F5] border border-transparent'
                    }`}
                  >
                    အကောင့်ဝင်မည်
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTabMode === 'signup'}
                    data-testid="auth-tab-signup"
                    onClick={() => switchMode('signup')}
                    className={`min-h-[38px] px-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      activeTabMode === 'signup'
                        ? 'bg-[#19150C] text-[#F2D37E] border border-[#C9A24D]/45 shadow-sm'
                        : 'text-[#9A9AA4] hover:text-[#F4F4F5] border border-transparent'
                    }`}
                  >
                    အကောင့်ဖွင့်မည်
                  </button>
                </div>
              )}

              {mode === 'reset' && (
                <div className="space-y-1 rounded-xl bg-[#140D09] border border-[#C9A24D]/25 px-3.5 py-2.5">
                  <p className="text-xs font-semibold text-[#F2D37E]">
                    စကားဝှက် ပြန်လည်သတ်မှတ်ရန် (Reset Password)
                  </p>
                  <p className="text-[11px] text-[#A4A19A] leading-relaxed">
                    အကောင့်ဖွင့်ထားသည့် အီးမေးလ်လိပ်စာကို ထည့်သွင်းပါ။ စကားဝှက်အသစ် ပြောင်းလဲရန်
                    လင့်ခ်တစ်ခု ပေးပို့ပေးပါမည်။
                  </p>
                </div>
              )}

              {/* Email / Password Form */}
              <form onSubmit={(e) => void handleSubmit(e)} noValidate className="space-y-4">
            {mode === 'signup' && (
              <StudioFormField
                htmlFor="auth-display-name"
                label="အမည် (Display Name)"
                requirement="required"
                error={fieldErrors.displayName ?? null}
                errorTestId="auth-displayname-error"
              >
                <div className="relative">
                  <User
                    aria-hidden="true"
                    className="w-4 h-4 text-[#8E8E98] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <StudioInput
                    id="auth-display-name"
                    data-testid="auth-displayname-input"
                    type="text"
                    autoComplete="name"
                    placeholder="ဥပမာ — ကိုသီဟ"
                    value={displayName}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      if (error) clearError();
                      if (fieldErrors.displayName) {
                        setFieldErrors((prev) => ({ ...prev, displayName: undefined }));
                      }
                    }}
                    className="pl-10"
                  />
                </div>
              </StudioFormField>
            )}

            <StudioFormField
              htmlFor="auth-email"
              label="အီးမေးလ်လိပ်စာ (Email)"
              requirement="required"
              error={fieldErrors.email ?? null}
              errorTestId="auth-email-error"
            >
              <div className="relative">
                <Mail
                  aria-hidden="true"
                  className="w-4 h-4 text-[#8E8E98] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  strokeWidth={1.75}
                />
                <StudioInput
                  id="auth-email"
                  data-testid="auth-email-input"
                  type="email"
                  inputMode="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) clearError();
                    if (notice) clearNotice();
                    if (fieldErrors.email) {
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }
                  }}
                  className="pl-10"
                />
              </div>
            </StudioFormField>

            {mode !== 'reset' && (
              <StudioFormField
                htmlFor="auth-password"
                label="စကားဝှက် (Password)"
                requirement="required"
                helperText={
                  mode === 'signup' ? 'အနည်းဆုံး စာလုံး ၆ လုံး ထည့်သွင်းပါ။' : undefined
                }
                error={fieldErrors.password ?? null}
                errorTestId="auth-password-error"
              >
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="w-4 h-4 text-[#8E8E98] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <StudioInput
                    id="auth-password"
                    data-testid="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    placeholder="••••••••"
                    value={password}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) clearError();
                      if (fieldErrors.password) {
                        setFieldErrors((prev) => ({ ...prev, password: undefined }));
                      }
                    }}
                    className="pl-10 pr-11"
                  />
                  <button
                    type="button"
                    data-testid="toggle-password-visibility-btn"
                    aria-label={showPassword ? 'စကားဝှက် ဖျောက်ရန်' : 'စကားဝှက် ကြည့်ရန်'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.75} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.75} />
                    )}
                  </button>
                </div>
              </StudioFormField>
            )}

            {mode === 'signup' && (
              <StudioFormField
                htmlFor="auth-confirm-password"
                label="စကားဝှက် ထပ်မံအတည်ပြုပါ (Confirm Password)"
                requirement="required"
                error={fieldErrors.confirmPassword ?? null}
                errorTestId="auth-confirm-password-error"
              >
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="w-4 h-4 text-[#8E8E98] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    strokeWidth={1.75}
                  />
                  <StudioInput
                    id="auth-confirm-password"
                    data-testid="auth-confirm-password-input"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="••••••••"
                    value={confirmPassword}
                    disabled={isSubmitting}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (error) clearError();
                      if (fieldErrors.confirmPassword) {
                        setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
                      }
                    }}
                    className="pl-10 pr-11"
                  />
                  <button
                    type="button"
                    data-testid="toggle-confirm-password-visibility-btn"
                    aria-label={
                      showConfirmPassword ? 'အတည်ပြု စကားဝှက် ဖျောက်ရန်' : 'အတည်ပြု စကားဝှက် ကြည့်ရန်'
                    }
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg text-[#A1A1AA] hover:text-[#F4F4F5] hover:bg-white/[0.06] transition-colors"
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.75} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.75} />
                    )}
                  </button>
                </div>
              </StudioFormField>
            )}

            {mode !== 'reset' && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs text-[#B6B1A6] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    data-testid="auth-remember-email-checkbox"
                    checked={rememberEmail}
                    onChange={(e) => setRememberEmail(e.target.checked)}
                    className="w-4 h-4 rounded border-white/20 bg-[#120B08] accent-[#C9A24D]"
                  />
                  <span>အီးမေးလ် မှတ်ထားမည်</span>
                </label>
                {mode === 'signin' && (
                  <button
                    type="button"
                    data-testid="auth-forgot-password-btn"
                    onClick={() => switchMode('reset')}
                    className="text-[11px] font-medium text-[#DFC070] hover:text-[#F2D37E] underline-offset-2 hover:underline transition-colors"
                  >
                    စကားဝှက် မေ့နေပါသလား?
                  </button>
                )}
              </div>
            )}

              <StudioButton
                type="submit"
                variant="secondary"
                size="lg"
                data-testid="auth-submit-btn"
                loading={isSubmitting}
                disabled={isSubmitting}
                className="w-full justify-center"
                leftIcon={
                  mode === 'signin' ? (
                    <LogIn className="w-4 h-4" strokeWidth={2} />
                  ) : mode === 'signup' ? (
                    <UserPlus className="w-4 h-4" strokeWidth={2} />
                  ) : (
                    <KeyRound className="w-4 h-4" strokeWidth={2} />
                  )
                }
              >
                {mode === 'signin'
                  ? 'အီးမေးလ်ဖြင့် ဝင်ရောက်မည်'
                  : mode === 'signup'
                  ? 'အကောင့်သစ် ဖန်တီးမည်'
                  : 'စကားဝှက် ပြန်သတ်မှတ်ရန် လင့်ခ်ပို့မည်'}
              </StudioButton>

              {mode === 'reset' && (
                <StudioButton
                  type="button"
                  variant="secondary"
                  size="md"
                  data-testid="auth-back-to-signin-btn"
                  disabled={isSubmitting}
                  onClick={() => switchMode('signin')}
                  className="w-full justify-center"
                  leftIcon={<ArrowLeft className="w-4 h-4" strokeWidth={1.75} />}
                >
                  အကောင့်ဝင်ရန် မျက်နှာပြင်သို့ ပြန်သွားမည်
                </StudioButton>
              )}
              </form>
            </div>
          )}
        </StudioCard>

        <div className="flex items-center justify-center gap-2 text-[11px] text-[#8E8E98] text-center px-2">
          <ShieldCheck className="w-3.5 h-3.5 text-[#C9A24D] shrink-0" strokeWidth={1.75} />
          <span>Firebase Authentication ဖြင့် အကောင့်တစ်ခုချင်းစီ၏ ပရောဂျက်များကို သီးသန့်ခွဲခြားထားပါသည်</span>
        </div>

        {onEnterMockMode && (
          <div className="pt-1 text-center">
            <StudioButton
              type="button"
              variant="outline"
              size="md"
              data-testid="auth-enter-mock-mode-btn"
              onClick={onEnterMockMode}
              className="w-full justify-center"
              leftIcon={<FlaskConical className="w-4 h-4 text-[#DFC070]" strokeWidth={1.75} />}
            >
              Mock / Test Mode ဖြင့် စမ်းသပ်မည် (No API Key / Offline)
            </StudioButton>
          </div>
        )}
      </div>
    </div>
  );
};
