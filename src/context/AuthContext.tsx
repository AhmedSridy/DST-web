import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  doc,
  enableNetwork,
  getDoc,
  getDocFromCache,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  firebaseProjectId,
  firestoreDatabaseId,
  getAppCheckToken,
  googleAuthProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import type { GranularPermissions, UserProfile, UserRole } from '../types/domain.ts';
import { computeInviteId } from '../utils/arabicNormalize.ts';
import {
  detectUiLocale,
  extractFirebaseAuthCode,
  mapFirebaseAuthError,
  validateEmailPasswordInput,
  validateResetEmailInput,
} from '../utils/authErrorMessages.ts';
import {
  fetchUserProfileViaFirestoreRest,
  isFirestoreOfflineError,
  isFirestorePermissionError,
} from '../utils/firestoreOfflineResilience.ts';
import { clearUserOfflineData, loadSessionState, saveSessionState } from '../utils/offlineDb.ts';
import { getDefaultGranularPermissions } from '../utils/rbac.ts';

const BOOTSTRAP_ADMIN_EMAIL = 'ahmedsridy@gmail.com';
const UNAUTHORIZED_MSG =
  'حسابك غير مصرح له بالدخول إلى المنظومة. يرجى مراجعة مدير النظام لإضافة بريدك الإلكتروني أولًا.';

/** Preview mode, mock users, and ?autostart=1 are strictly disabled outside Vite DEV builds. */
export const IS_PREVIEW_MODE_ENABLED = Boolean(import.meta.env.DEV) && !import.meta.env.PROD;

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authMode: 'firebase' | 'preview' | 'unauthenticated';
  loading: boolean;
  authError: string | null;
  authNotice: string | null;
  pendingVerificationEmail: string | null;
  isPreviewAllowed: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<boolean>;
  registerWithEmail: (params: {
    displayName: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => Promise<boolean>;
  resetPasswordWithEmail: (email: string) => Promise<boolean>;
  clearAuthMessages: () => void;
  enterPreviewMode: (role?: UserRole) => Promise<void>;
  switchPreviewRole: (role: UserRole) => Promise<void>;
  syncPreviewProfile: (updatedUser: UserProfile) => Promise<void>;
  logout: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export const PREVIEW_USERS: Record<UserRole, UserProfile> = IS_PREVIEW_MODE_ENABLED
  ? {
      field_staff: {
        uid: 'demo-field-staff',
        email: 'field@dst-agri.eg',
        displayName: 'م. كريم طارق (موظف ميداني)',
        role: 'field_staff',
        governorateId: 'gov-ismailia',
        governorateIds: ['gov-ismailia'],
        permissions: getDefaultGranularPermissions('field_staff'),
        isActive: true,
      },
      supervisor: {
        uid: 'demo-supervisor',
        email: 'supervisor@dst-agri.eg',
        displayName: 'م. سحر عبد المنعم (مشرف)',
        role: 'supervisor',
        governorateId: 'gov-ismailia',
        governorateIds: ['gov-ismailia', 'gov-suez'],
        permissions: getDefaultGranularPermissions('supervisor'),
        isActive: true,
      },
      chief: {
        uid: 'demo-chief',
        email: 'chief@dst-agri.eg',
        displayName: 'د. طارق الغمراوي (رئيس القطاع)',
        role: 'chief',
        permissions: getDefaultGranularPermissions('chief'),
        isActive: true,
      },
      admin: {
        uid: 'demo-admin',
        email: 'admin@dst-agri.eg',
        displayName: 'م. علاء السريدي (مدير النظام)',
        role: 'admin',
        permissions: getDefaultGranularPermissions('admin'),
        isActive: true,
      },
      viewer: {
        uid: 'demo-viewer',
        email: 'viewer@dst-agri.eg',
        displayName: 'أ. نورهان حسام (مشاهد)',
        role: 'viewer',
        governorateId: 'gov-ismailia',
        governorateIds: ['gov-ismailia'],
        permissions: getDefaultGranularPermissions('viewer'),
        isActive: true,
      },
    }
  : ({} as Record<UserRole, UserProfile>);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authMode, setAuthMode] = useState<'firebase' | 'preview' | 'unauthenticated'>('unauthenticated');
  const [loading, setLoading] = useState(true);
  const connectionProbeStartedRef = useRef(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const pendingEmailVerificationRef = useRef(false);

  const syncFirebaseUserProfile = useCallback(async (user: User): Promise<UserProfile | null> => {
    if (!user.emailVerified) {
      await user.reload().catch(() => undefined);
    }
    const cleanEmail = (user.email || '').trim().toLowerCase();
    if (!cleanEmail || !user.emailVerified) {
      if (cleanEmail) {
        setPendingVerificationEmail(cleanEmail);
      }
      setAuthError(
        'يجب تأكيد البريد الإلكتروني على حسابك قبل الدخول إلى المنظومة. يُرجى فتح رابط التأكيد المرسل إلى بريدك الإلكتروني ثم إعادة المحاولة.',
      );
      await signOut(auth);
      return null;
    }

    const displayName = user.displayName || cleanEmail.split('@')[0] || 'مستخدم المنظومة';
    const isBootstrapAdmin = cleanEmail === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified;

    try {
      const userRef = doc(db, 'users', user.uid);
      let existingUserData: Partial<UserProfile> | null = null;
      let userDocExists = false;
      let loadedViaFallback = false;

      try {
        const snap = await getDoc(userRef);
        userDocExists = snap.exists();
        existingUserData = userDocExists ? (snap.data() as Partial<UserProfile>) : null;
      } catch (firstErr) {
        if (!isFirestoreOfflineError(firstErr)) {
          throw firstErr;
        }

        // 1) Retry once after forcing network re-enable (handles transient WebChannel hiccups)
        try {
          await enableNetwork(db).catch(() => undefined);
          await new Promise((resolve) => setTimeout(resolve, 900));
          const retrySnap = await getDoc(userRef);
          userDocExists = retrySnap.exists();
          existingUserData = userDocExists ? (retrySnap.data() as Partial<UserProfile>) : null;
        } catch (retryErr) {
          if (!isFirestoreOfflineError(retryErr)) {
            throw retryErr;
          }

          // 2) Try local persistent Firestore cache for returning offline PWA sessions
          let resolvedFromCache = false;
          try {
            const cachedSnap = await getDocFromCache(userRef);
            if (cachedSnap.exists()) {
              userDocExists = true;
              existingUserData = cachedSnap.data() as Partial<UserProfile>;
              loadedViaFallback = true;
              resolvedFromCache = true;
            }
          } catch {
            // Document not cached locally yet
          }

          // 3) Fallback to direct Firestore REST GET with caller's ID token (same security rules)
          if (!resolvedFromCache) {
            const [idToken, appCheckToken] = await Promise.all([
              user.getIdToken(),
              getAppCheckToken(),
            ]);
            const restResult = await fetchUserProfileViaFirestoreRest({
              projectId: firebaseProjectId,
              databaseId: firestoreDatabaseId,
              uid: user.uid,
              idToken,
              appCheckToken,
            });
            if (restResult === null) {
              throw retryErr;
            }
            userDocExists = restResult.exists;
            existingUserData = restResult.exists
              ? (restResult.data as Partial<UserProfile>)
              : null;
            loadedViaFallback = true;
          }
        }
      }

      if (userDocExists && existingUserData) {
        const data = existingUserData as UserProfile;
        if (data.isActive === false && !isBootstrapAdmin) {
          setAuthError('تم تعطيل هذا الحساب. يُرجى مراجعة مدير النظام.');
          await signOut(auth);
          return null;
        }
        const resolvedRole: UserRole = isBootstrapAdmin ? 'admin' : data.role;
        const resolvedPerms = data.permissions || getDefaultGranularPermissions(resolvedRole);
        if (
          !loadedViaFallback &&
          isBootstrapAdmin &&
          (data.role !== 'admin' || data.isActive !== true)
        ) {
          await updateDoc(userRef, {
            role: 'admin',
            isActive: true,
            permissions: resolvedPerms,
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        return {
          uid: user.uid,
          email: cleanEmail,
          displayName: data.displayName || displayName,
          role: resolvedRole,
          ...(data.governorateId ? { governorateId: data.governorateId } : {}),
          governorateIds: Array.isArray(data.governorateIds) ? data.governorateIds : [],
          permissions: resolvedPerms,
          ...(data.inviteId ? { inviteId: data.inviteId } : {}),
          isActive: data.isActive !== false || isBootstrapAdmin,
        };
      }

      if (isBootstrapAdmin) {
        const created: UserProfile = {
          uid: user.uid,
          email: cleanEmail,
          displayName,
          role: 'admin',
          governorateIds: [],
          permissions: getDefaultGranularPermissions('admin'),
          isActive: true,
        };
        if (!loadedViaFallback) {
          await setDoc(userRef, {
            ...created,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          // Queue write in background once Firestore SDK regains connectivity
          void setDoc(userRef, {
            ...created,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch(() => undefined);
        }
        return created;
      }

      // Strictly invite-only onboarding for non-bootstrap users (no open registration!)
      const inviteId = computeInviteId(cleanEmail);
      const inviteRef = doc(db, 'user_invites', inviteId);
      let inviteSnap;
      try {
        inviteSnap = await getDoc(inviteRef);
      } catch (inviteErr) {
        if (isFirestoreOfflineError(inviteErr)) {
          setAuthError(
            'تعذر الاتصال بخادم قاعدة البيانات السحابية حاليًا. يُرجى التحقق من اتصال الإنترنت ثم إعادة المحاولة.',
          );
        } else {
          setAuthError(UNAUTHORIZED_MSG);
        }
        await signOut(auth);
        return null;
      }

      if (!inviteSnap.exists()) {
        setAuthError(UNAUTHORIZED_MSG);
        await signOut(auth);
        return null;
      }

      const invite = inviteSnap.data() as {
        email?: string;
        displayName?: string;
        role: UserRole;
        governorateId?: string;
        governorateIds?: string[];
        permissions?: GranularPermissions;
        isActive?: boolean;
        claimedUid?: string;
      };

      if (!invite.isActive || (invite.claimedUid && invite.claimedUid !== user.uid)) {
        setAuthError(UNAUTHORIZED_MSG);
        await signOut(auth);
        return null;
      }

      const claimedProfile: UserProfile = {
        uid: user.uid,
        email: cleanEmail,
        displayName: invite.displayName || displayName,
        role: invite.role,
        ...(invite.governorateId ? { governorateId: invite.governorateId } : {}),
        governorateIds: Array.isArray(invite.governorateIds) ? invite.governorateIds : [],
        permissions: invite.permissions || getDefaultGranularPermissions(invite.role),
        inviteId,
        isActive: true,
      };

      await runTransaction(db, async (tx) => {
        tx.set(userRef, {
          ...claimedProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.update(inviteRef, {
          claimedUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      });

      return claimedProfile;
    } catch (error) {
      if (!isFirestoreOfflineError(error)) {
        try {
          handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
        } catch {
          // Handled cleanly below
        }
      }
      if (isFirestorePermissionError(error)) {
        setAuthError(UNAUTHORIZED_MSG);
      } else if (isFirestoreOfflineError(error)) {
        setAuthError(
          'تعذر الاتصال بخادم قاعدة البيانات السحابية حاليًا. يُرجى التحقق من اتصال الإنترنت أو تعطيل VPN ثم إعادة المحاولة.',
        );
      } else {
        setAuthError(
          'تعذر التحقق من صلاحية الحساب في Firestore. يرجى مراجعة مدير النظام أو التحقق من قواعد الأمان.',
        );
      }
      await signOut(auth);
      return null;
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autoStart = IS_PREVIEW_MODE_ENABLED && params.get('autostart') === '1';

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!connectionProbeStartedRef.current) {
          connectionProbeStartedRef.current = true;
          void testFirestoreConnection();
        }
        if (pendingEmailVerificationRef.current && !user.emailVerified) {
          return;
        }
        const synced = await syncFirebaseUserProfile(user);
        if (!synced) {
          setFirebaseUser(null);
          setProfile(null);
          setAuthMode('unauthenticated');
          setLoading(false);
          return;
        }
        setAuthError(null);
        setAuthNotice(null);
        setPendingVerificationEmail(null);
        setFirebaseUser(user);
        setAuthMode('firebase');
        setProfile(synced);
        setLoading(false);
        return;
      }

      setFirebaseUser(null);

      // In production builds, Firebase Auth (Google or Email/Password) is required.
      if (!IS_PREVIEW_MODE_ENABLED) {
        setProfile(null);
        setAuthMode('unauthenticated');
        setLoading(false);
        return;
      }

      if (autoStart) {
        const preview = PREVIEW_USERS.admin;
        setProfile(preview);
        setAuthMode('preview');
        await saveSessionState('previewRole', preview.role);
        await saveSessionState('previewUserProfile', preview);
        setLoading(false);
        return;
      }

      const savedProfile = await loadSessionState<UserProfile>('previewUserProfile');
      if (savedProfile && savedProfile.uid) {
        setProfile(savedProfile);
        setAuthMode('preview');
      } else {
        const savedPreviewRole = await loadSessionState<UserRole>('previewRole');
        if (savedPreviewRole && PREVIEW_USERS[savedPreviewRole]) {
          setProfile(PREVIEW_USERS[savedPreviewRole]);
          setAuthMode('preview');
        } else {
          setProfile(null);
          setAuthMode('unauthenticated');
        }
      }
      setLoading(false);
    });

    return () => unsubscribe();
  }, [syncFirebaseUserProfile]);

  const clearAuthMessages = useCallback(() => {
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
      await saveSessionState('previewRole', null);
      await saveSessionState('previewUserProfile', null);
    } catch (error: unknown) {
      const locale = detectUiLocale();
      setAuthError(mapFirebaseAuthError(error, 'google', locale));
      setLoading(false);
    }
  };

  const signInWithEmail = async (rawEmail: string, password: string): Promise<boolean> => {
    const locale = detectUiLocale();
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    const validated = validateEmailPasswordInput({
      email: rawEmail,
      password,
      mode: 'signin',
      locale,
    });
    if (!validated.ok) {
      setAuthError(validated.error);
      return false;
    }

    setLoading(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, validated.email, password);
      if (!cred.user.emailVerified) {
        await cred.user.reload().catch(() => undefined);
      }
      if (!cred.user.emailVerified) {
        await sendEmailVerification(cred.user).catch(() => undefined);
        await signOut(auth);
        setPendingVerificationEmail(validated.email);
        setAuthNotice(
          `لم يتم تأكيد بريدك الإلكتروني بعد. تم إرسال رابط تأكيد إلى ${validated.email} — يُرجى فتح الرسالة (وتفقد مجلد الرسائل غير المرغوب فيها) وتأكيد الحساب ثم إعادة تسجيل الدخول.`,
        );
        setLoading(false);
        return false;
      }
      await saveSessionState('previewRole', null);
      await saveSessionState('previewUserProfile', null);
      return true;
    } catch (error: unknown) {
      const code = extractFirebaseAuthCode(error);
      if (code === 'auth/operation-not-allowed') {
        console.error(
          `[Firebase Auth] Email/Password sign-in is disabled in Firebase Console (${code}). Enable it at: https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`,
        );
      }
      setAuthError(mapFirebaseAuthError(error, 'email', locale));
      setLoading(false);
      return false;
    }
  };

  const registerWithEmail = async (params: {
    displayName: string;
    email: string;
    password: string;
    confirmPassword: string;
  }): Promise<boolean> => {
    const locale = detectUiLocale();
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    const validated = validateEmailPasswordInput({
      displayName: params.displayName,
      email: params.email,
      password: params.password,
      confirmPassword: params.confirmPassword,
      mode: 'register',
      locale,
    });
    if (!validated.ok) {
      setAuthError(validated.error);
      return false;
    }

    setLoading(true);
    pendingEmailVerificationRef.current = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, validated.email, params.password);
      if (validated.displayName) {
        await updateProfile(cred.user, { displayName: validated.displayName }).catch(() => undefined);
      }
      await sendEmailVerification(cred.user);
      await signOut(auth);
      setPendingVerificationEmail(validated.email);
      setAuthNotice(
        `تم إنشاء الحساب بنجاح وإرسال رابط تأكيد البريد الإلكتروني إلى ${validated.email}. يُرجى فتح الرابط لتأكيد البريد ثم العودة لتسجيل الدخول.`,
      );
      setLoading(false);
      return true;
    } catch (error: unknown) {
      const code = extractFirebaseAuthCode(error);
      if (code === 'auth/operation-not-allowed') {
        console.error(
          `[Firebase Auth] Email/Password registration is disabled in Firebase Console (${code}). Enable it at: https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`,
        );
      }
      setAuthError(mapFirebaseAuthError(error, 'email', locale));
      setLoading(false);
      return false;
    } finally {
      pendingEmailVerificationRef.current = false;
    }
  };

  const resetPasswordWithEmail = async (rawEmail: string): Promise<boolean> => {
    const locale = detectUiLocale();
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    const validated = validateResetEmailInput(rawEmail, locale);
    if (!validated.ok) {
      setAuthError(validated.error);
      return false;
    }

    const genericSuccessMsg =
      locale === 'en'
        ? 'If this email is registered, you will receive a password reset link shortly.'
        : 'إذا كان هذا البريد الإلكتروني مسجلًا لدينا، فستصلك رسالة تحتوي على رابط إعادة تعيين كلمة المرور خلال لحظات.';

    setLoading(true);
    try {
      await sendPasswordResetEmail(auth, validated.email);
      setAuthNotice(genericSuccessMsg);
      setLoading(false);
      return true;
    } catch (error: unknown) {
      const code = extractFirebaseAuthCode(error);
      // Prevent account enumeration: treat user-not-found identically to success
      if (code === 'auth/user-not-found') {
        setAuthNotice(genericSuccessMsg);
        setLoading(false);
        return true;
      }
      if (code === 'auth/operation-not-allowed') {
        console.error(
          `[Firebase Auth] Email/Password reset is disabled in Firebase Console (${code}). Enable Email/Password at: https://console.firebase.google.com/project/${firebaseProjectId}/authentication/providers`,
        );
      }
      setAuthError(mapFirebaseAuthError(error, 'email', locale));
      setLoading(false);
      return false;
    }
  };

  const enterPreviewMode = async (role: UserRole = 'admin') => {
    if (!IS_PREVIEW_MODE_ENABLED) {
      setAuthError('وضع المعاينة المحلية معطّل في بيئة الإنتاج. يُرجى تسجيل الدخول بحساب معتمد.');
      return;
    }
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    const chosen = PREVIEW_USERS[role] || PREVIEW_USERS.admin;
    setProfile(chosen);
    setAuthMode('preview');
    await saveSessionState('previewRole', role);
    await saveSessionState('previewUserProfile', chosen);
  };

  const switchPreviewRole = async (role: UserRole) => {
    if (!IS_PREVIEW_MODE_ENABLED || authMode !== 'preview') return;
    const chosen = PREVIEW_USERS[role];
    if (!chosen) return;
    setProfile(chosen);
    await saveSessionState('previewRole', role);
    await saveSessionState('previewUserProfile', chosen);
  };

  const syncPreviewProfile = async (updatedUser: UserProfile) => {
    if (!IS_PREVIEW_MODE_ENABLED) return;
    if (authMode === 'preview' && profile?.uid === updatedUser.uid) {
      setProfile(updatedUser);
      await saveSessionState('previewUserProfile', updatedUser);
    }
  };

  const logout = async () => {
    setAuthError(null);
    setAuthNotice(null);
    setPendingVerificationEmail(null);
    if (authMode === 'firebase') {
      await signOut(auth);
    }
    await clearUserOfflineData();
    await saveSessionState('previewRole', null);
    await saveSessionState('previewUserProfile', null);
    setProfile(null);
    setAuthMode('unauthenticated');
  };

  const getIdToken = async (forceRefresh = false): Promise<string | null> => {
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken(forceRefresh);
  };

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authMode,
        loading,
        authError,
        authNotice,
        pendingVerificationEmail,
        isPreviewAllowed: IS_PREVIEW_MODE_ENABLED,
        signInWithGoogle,
        signInWithEmail,
        registerWithEmail,
        resetPasswordWithEmail,
        clearAuthMessages,
        enterPreviewMode,
        switchPreviewRole,
        syncPreviewProfile,
        logout,
        getIdToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
