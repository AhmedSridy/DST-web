export type AuthProviderKind = 'google' | 'email';
export type AuthUiLocale = 'ar' | 'en';

const SIMPLE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function detectUiLocale(): AuthUiLocale {
  if (typeof document !== 'undefined') {
    const lang = (document.documentElement.lang || '').trim().toLowerCase();
    if (lang.startsWith('en')) return 'en';
  }
  return 'ar';
}

export function validateEmailPasswordInput(params: {
  email: string;
  password: string;
  mode: 'signin' | 'register';
  displayName?: string;
  confirmPassword?: string;
  locale?: AuthUiLocale;
}): { ok: true; email: string; displayName?: string } | { ok: false; error: string } {
  const locale = params.locale ?? 'ar';
  const isEn = locale === 'en';

  if (params.mode === 'register') {
    const cleanName = (params.displayName || '').trim();
    if (cleanName.length < 2 || cleanName.length > 120) {
      return {
        ok: false,
        error: isEn
          ? 'Please enter your full name (at least 2 characters).'
          : 'يُرجى إدخال الاسم الكامل (حرفان على الأقل).',
      };
    }
  }

  const email = params.email.trim().toLowerCase();
  if (!email || !SIMPLE_EMAIL_RE.test(email) || email.length > 160) {
    return {
      ok: false,
      error: isEn
        ? 'Please enter a valid email address.'
        : 'يُرجى إدخال عنوان بريد إلكتروني صحيح.',
    };
  }

  if (!params.password) {
    return {
      ok: false,
      error: isEn ? 'Please enter your password.' : 'يُرجى إدخال كلمة المرور.',
    };
  }

  if (params.mode === 'register') {
    if (params.password.length < 8) {
      return {
        ok: false,
        error: isEn
          ? 'Password must be at least 8 characters long.'
          : 'يجب ألا تقل كلمة المرور عن 8 أحرف على الأقل.',
      };
    }
    if (params.confirmPassword !== undefined && params.password !== params.confirmPassword) {
      return {
        ok: false,
        error: isEn
          ? 'Password and confirmation password do not match.'
          : 'كلمة المرور وتأكيد كلمة المرور غير متطابقتين.',
      };
    }
    return {
      ok: true,
      email,
      displayName: (params.displayName || '').trim(),
    };
  }

  return { ok: true, email };
}

export function validateResetEmailInput(
  rawEmail: string,
  locale: AuthUiLocale = 'ar',
): { ok: true; email: string } | { ok: false; error: string } {
  const isEn = locale === 'en';
  const email = rawEmail.trim().toLowerCase();
  if (!email || !SIMPLE_EMAIL_RE.test(email) || email.length > 160) {
    return {
      ok: false,
      error: isEn
        ? 'Please enter your email address first to receive a password reset link.'
        : 'يُرجى كتابة بريدك الإلكتروني أولًا لإرسال رابط إعادة تعيين كلمة المرور.',
    };
  }
  return { ok: true, email };
}

export function extractFirebaseAuthCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code.toLowerCase();
  }
  const msg = error instanceof Error ? error.message : String(error || '');
  if (/password_login_disabled|operation_not_allowed/i.test(msg)) {
    return 'auth/operation-not-allowed';
  }
  const match = msg.match(/auth\/[a-z0-9-]+/i);
  return match ? match[0].toLowerCase() : '';
}

/**
 * Maps Firebase Auth error codes to clean, localized (Arabic / English) messages
 * without exposing raw Firebase codes or leaking account existence on sign-in.
 */
export function mapFirebaseAuthError(
  error: unknown,
  provider: AuthProviderKind,
  locale: AuthUiLocale = 'ar',
): string {
  const code = extractFirebaseAuthCode(error);
  const isEn = locale === 'en';

  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return isEn
        ? 'The sign-in popup was closed before completing authentication.'
        : 'تم إغلاق نافذة تسجيل الدخول قبل إتمام العملية.';

    case 'auth/popup-blocked':
      return isEn
        ? 'The browser blocked the sign-in popup. Please allow popups for this site and try again.'
        : 'قام المتصفح بحظر النافذة المنبثقة لتسجيل الدخول. يُرجى السماح بالنوافذ المنبثقة لهذا الموقع ثم المحاولة مجددًا.';

    case 'auth/email-already-in-use':
      return isEn
        ? 'This email is already registered. Please sign in or use "Forgot password?".'
        : 'هذا البريد الإلكتروني مسجل بالفعل. استخدم «تسجيل الدخول» أو «نسيت كلمة المرور؟» للوصول لحسابك.';

    case 'auth/account-exists-with-different-credential':
      return isEn
        ? 'This email is already linked to another sign-in method (such as Google). Please sign in using Google.'
        : 'هذا البريد الإلكتروني مرتبط بالفعل بطريقة دخول أخرى (مثل Google). يُرجى تسجيل الدخول عبر Google.';

    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return isEn
        ? 'Invalid email or password.'
        : 'البريد الإلكتروني أو كلمة المرور غير صحيحة.';

    case 'auth/invalid-email':
      return isEn
        ? 'Please enter a valid email address.'
        : 'صيغة البريد الإلكتروني غير صالحة.';

    case 'auth/weak-password':
      return isEn
        ? 'Password is too weak. Please choose a stronger password of at least 8 characters.'
        : 'كلمة المرور ضعيفة. يُرجى اختيار كلمة مرور أقوى لا تقل عن 8 أحرف.';

    case 'auth/user-disabled':
      return isEn
        ? 'This account has been disabled. Please contact the system administrator.'
        : 'تم تعطيل هذا الحساب. يُرجى مراجعة مدير النظام.';

    case 'auth/too-many-requests':
      return isEn
        ? 'Too many attempts in a short time. Please wait a moment and try again.'
        : 'تم تسجيل محاولات كثيرة خلال وقت قصير. يُرجى الانتظار قليلًا ثم إعادة المحاولة.';

    case 'auth/network-request-failed':
      return isEn
        ? 'Unable to reach the authentication service. Please check your internet connection and try again.'
        : 'تعذر الاتصال بخدمة المصادقة. تحقق من اتصال الإنترنت وحاول مجددًا.';

    case 'auth/operation-not-allowed':
      return provider === 'email'
        ? isEn
          ? 'Email/Password sign-in is not enabled yet. Please ask the administrator to enable it or sign in with Google.'
          : 'تسجيل الدخول بالبريد الإلكتروني وكلمة المرور غير مفعّل حاليًا. يُرجى التواصل مع مدير النظام لتفعيله أو استخدام الدخول عبر Google.'
        : isEn
          ? 'This sign-in method is not enabled yet. Please contact the system administrator.'
          : 'طريقة تسجيل الدخول هذه غير مفعّلة حاليًا. يُرجى مراجعة مدير النظام.';

    case 'auth/unauthorized-domain':
      return isEn
        ? 'This domain is not authorized for authentication. Please contact the administrator.'
        : 'نطاق الموقع الحالي غير مضاف ضمن النطاقات المصرح بها في إعدادات المصادقة.';

    default:
      return provider === 'google'
        ? isEn
          ? 'Unable to sign in with Google. Please try again.'
          : 'تعذر إتمام تسجيل الدخول بحساب Google. يُرجى المحاولة مجددًا.'
        : isEn
          ? 'Unable to complete sign-in. Please try again.'
          : 'تعذر إتمام تسجيل الدخول بالبريد الإلكتروني. يُرجى المحاولة مجددًا.';
  }
}

export function mapFirebaseAuthErrorAr(error: unknown, provider: AuthProviderKind): string {
  return mapFirebaseAuthError(error, provider, 'ar');
}
