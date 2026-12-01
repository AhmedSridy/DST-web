import React, { useState } from 'react';
import {
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  MailCheck,
  Sprout,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type { UserRole } from '../types/domain.ts';
import { ROLE_LABELS_AR } from '../utils/rbac.ts';

const GoogleMark: React.FC = () => (
  <svg aria-hidden="true" className="w-5 h-5 shrink-0" viewBox="0 0 24 24">
    <path
      fill="currentColor"
      d="M21.35 11.1H12v2.92h5.35c-.23 1.48-1.74 4.35-5.35 4.35-3.22 0-5.85-2.67-5.85-5.97S8.78 6.43 12 6.43c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.68 3.88 14.55 3 12 3 6.97 3 2.9 7.03 2.9 12s4.07 9 9.1 9c5.25 0 8.73-3.69 8.73-8.88 0-.6-.06-1.02-.18-1.02Z"
    />
  </svg>
);

export const LoginView: React.FC = () => {
  const {
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    resetPasswordWithEmail,
    clearAuthMessages,
    enterPreviewMode,
    isPreviewAllowed,
    authError,
    authNotice,
    pendingVerificationEmail,
    loading,
  } = useAuth();

  const [selectedPreviewRole, setSelectedPreviewRole] = useState<UserRole>('admin');
  const [emailMode, setEmailMode] = useState<'signin' | 'register'>('signin');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [activeAction, setActiveAction] = useState<'google' | 'email' | 'reset' | null>(null);

  const isBusy = loading || activeAction !== null;

  const handleSwitchEmailMode = (nextMode: 'signin' | 'register') => {
    clearAuthMessages();
    setEmailMode(nextMode);
    setPassword('');
    setConfirmPassword('');
  };

  const handleGoogleClick = async () => {
    if (isBusy) return;
    setActiveAction('google');
    try {
      await signInWithGoogle();
    } finally {
      setActiveAction(null);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isBusy) return;
    setActiveAction('email');
    try {
      if (emailMode === 'signin') {
        await signInWithEmail(email, password);
      } else {
        const ok = await registerWithEmail({
          displayName,
          email,
          password,
          confirmPassword,
        });
        if (ok) {
          setPassword('');
          setConfirmPassword('');
          setEmailMode('signin');
        }
      }
    } finally {
      setActiveAction(null);
    }
  };

  const handleForgotPassword = async () => {
    if (isBusy) return;
    setActiveAction('reset');
    try {
      const ok = await resetPasswordWithEmail(email);
      if (ok) {
        setPassword('');
      }
    } finally {
      setActiveAction(null);
    }
  };

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center items-center p-4 sm:p-8"
    >
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl overflow-hidden shadow-sm">
        {/* Right Panel: Brand & Institutional Identity */}
        <div className="lg:col-span-5 bg-emerald-900 text-white p-8 flex flex-col justify-between">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2.5 text-emerald-200 text-xs font-medium">
              <Sprout className="w-5 h-5 text-emerald-300" />
              <span>الإدارة المركزية للرقابة الزراعية</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold leading-snug">
              منظومة DST لإدارة ومراقبة صرف الأسمدة الزراعية
            </h1>
            <p className="text-sm text-emerald-100/90 leading-relaxed">
              منصة موحدة لمتابعة أرصدة الجمعيات التعاونية عبر 27 محافظة، استلام الجرارات والبوليصات، القراءة الذكية للكشوف، والتقارير المعتمدة حتى عند انقطاع الاتصال.
            </p>
          </div>

          <div className="mt-8 pt-6 border-t border-emerald-800 space-y-2 text-xs text-emerald-100/80">
            <p>الأصناف المدعومة: يوريا · نترات · سلفات</p>
            <p>النطاق الجغرافي: 27 محافظة · المراكز · الجمعيات</p>
          </div>
        </div>

        {/* Left Panel: Auth Actions (Google + Email/Password) */}
        <div className="lg:col-span-7 p-6 sm:p-9 flex flex-col justify-center space-y-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              تسجيل الدخول إلى المنظومة
            </h2>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              استخدم حساب Google المعتمد أو البريد الإلكتروني وكلمة المرور للوصول إلى المنظومة.
            </p>
          </div>

          {authError && (
            <div
              role="alert"
              className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-sm text-rose-800 dark:text-rose-200"
            >
              {authError}
            </div>
          )}

          {pendingVerificationEmail ? (
            <div
              role="status"
              className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 text-sm text-amber-950 dark:text-amber-100 space-y-2"
            >
              <div className="flex items-center gap-2 font-bold">
                <MailCheck className="w-5 h-5 text-amber-700 dark:text-amber-300 shrink-0" />
                <span>مطلوب تأكيد البريد الإلكتروني</span>
              </div>
              <p className="text-xs leading-relaxed">
                {authNotice ||
                  `تم إرسال رابط التأكيد إلى ${pendingVerificationEmail}. يُرجى فتح الرسالة في بريدك الإلكتروني (أو مجلد الرسائل غير المرغوب فيها) والنقر على رابط التفعيل، ثم العودة لتسجيل الدخول.`}
              </p>
              <p className="text-[11px] text-amber-800 dark:text-amber-300">
                البريد المسجّل:{' '}
                <span dir="ltr" className="font-mono font-semibold">
                  {pendingVerificationEmail}
                </span>
              </p>
            </div>
          ) : (
            authNotice && (
              <div
                role="status"
                className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200"
              >
                {authNotice}
              </div>
            )
          )}

          {/* Primary Google Sign-In */}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleGoogleClick()}
            className="w-full inline-flex items-center justify-center gap-3 rounded-xl bg-emerald-700 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-800 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {activeAction === 'google' ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <GoogleMark />
            )}
            <span>
              {activeAction === 'google'
                ? 'جارٍ تسجيل الدخول عبر Google...'
                : 'تسجيل الدخول بحساب Google'}
            </span>
          </button>

          <div className="relative py-1">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-200 dark:border-slate-700" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-white dark:bg-slate-900 px-3 text-slate-500 dark:text-slate-400">
                أو باستخدام البريد الإلكتروني وكلمة المرور
              </span>
            </div>
          </div>

          {/* Primary Email & Password Form (Sign In / Create Account) */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/30 p-4 space-y-3.5">
            <div
              role="tablist"
              aria-label="وضع الدخول بالبريد الإلكتروني"
              className="grid grid-cols-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1 text-xs font-semibold"
            >
              <button
                type="button"
                role="tab"
                aria-selected={emailMode === 'signin'}
                disabled={isBusy}
                onClick={() => handleSwitchEmailMode('signin')}
                className={`rounded-md py-1.5 transition-colors disabled:opacity-60 ${
                  emailMode === 'signin'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                تسجيل الدخول
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={emailMode === 'register'}
                disabled={isBusy}
                onClick={() => handleSwitchEmailMode('register')}
                className={`rounded-md py-1.5 transition-colors disabled:opacity-60 ${
                  emailMode === 'register'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                إنشاء حساب
              </button>
            </div>

            <form onSubmit={(e) => void handleEmailSubmit(e)} noValidate className="space-y-3">
              {emailMode === 'register' && (
                <div>
                  <label
                    htmlFor="login-name-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    الاسم الكامل
                  </label>
                  <input
                    id="login-name-input"
                    type="text"
                    autoComplete="name"
                    disabled={isBusy}
                    placeholder="مثال: م. خالد محمود"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="login-email-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  البريد الإلكتروني
                </label>
                <input
                  id="login-email-input"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  disabled={isBusy}
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                />
              </div>

              <div>
                <label
                  htmlFor="login-password-input"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  كلمة المرور
                </label>
                <div className="relative">
                  <input
                    id="login-password-input"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    autoComplete={emailMode === 'signin' ? 'current-password' : 'new-password'}
                    disabled={isBusy}
                    placeholder={emailMode === 'register' ? '8 أحرف على الأقل' : '••••••••'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 pl-10 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    className="absolute inset-y-0 left-0 px-3 flex items-center text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {emailMode === 'register' && (
                <div>
                  <label
                    htmlFor="login-confirm-password-input"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                  >
                    تأكيد كلمة المرور
                  </label>
                  <div className="relative">
                    <input
                      id="login-confirm-password-input"
                      type={showConfirmPassword ? 'text' : 'password'}
                      dir="ltr"
                      autoComplete="new-password"
                      disabled={isBusy}
                      placeholder="أعد كتابة كلمة المرور"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 pl-10 pr-3 py-2 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={
                        showConfirmPassword ? 'إخفاء تأكيد كلمة المرور' : 'إظهار تأكيد كلمة المرور'
                      }
                      className="absolute inset-y-0 left-0 px-3 flex items-center text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 disabled:opacity-50"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={isBusy}
                  className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 dark:bg-emerald-700 px-4 py-2.5 text-sm font-bold text-white hover:bg-slate-800 dark:hover:bg-emerald-600 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {activeAction === 'email' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <KeyRound className="w-4 h-4" />
                  )}
                  <span>
                    {activeAction === 'email'
                      ? emailMode === 'signin'
                        ? 'جارٍ تسجيل الدخول...'
                        : 'جارٍ إنشاء الحساب...'
                      : emailMode === 'signin'
                        ? 'تسجيل الدخول بالبريد الإلكتروني'
                        : 'إنشاء حساب وإرسال رابط التأكيد'}
                  </span>
                </button>

                {emailMode === 'signin' && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleForgotPassword()}
                    className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline px-2 py-1.5 disabled:opacity-60"
                  >
                    {activeAction === 'reset' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>نسيت كلمة المرور؟</span>
                  </button>
                )}
              </div>
            </form>

            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
              يُشترط تأكيد البريد الإلكتروني ومطابقته مع دعوة مسبقة من مدير النظام قبل فتح المنظومة.
            </p>
          </div>

          {isPreviewAllowed && (
            <>
              <div className="relative py-1">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-slate-200 dark:border-slate-700" />
                </div>
                <div className="relative flex justify-center text-xs">
                  <span className="bg-white dark:bg-slate-900 px-3 text-slate-500 dark:text-slate-400">
                    أو معاينة تفاعلية محلية (وضع التطوير فقط)
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label
                    htmlFor="preview-role-select"
                    className="text-xs font-semibold text-slate-700 dark:text-slate-300"
                  >
                    اختر الدور الوظيفي للمعاينة الميدانية:
                  </label>
                  <select
                    id="preview-role-select"
                    value={selectedPreviewRole}
                    onChange={(e) => setSelectedPreviewRole(e.target.value as UserRole)}
                    className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100 focus:border-emerald-600 focus:outline-none"
                  >
                    {(['admin', 'chief', 'supervisor', 'field_staff', 'viewer'] as UserRole[]).map(
                      (role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS_AR[role]}
                        </option>
                      ),
                    )}
                  </select>
                </div>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void enterPreviewMode(selectedPreviewRole)}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors disabled:opacity-60"
                >
                  <UserCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
                  <span>دخول بوضع المعاينة التفاعلية</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
