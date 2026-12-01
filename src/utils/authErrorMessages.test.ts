import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFirebaseAuthCode,
  mapFirebaseAuthError,
  validateEmailPasswordInput,
  validateResetEmailInput,
} from './authErrorMessages.ts';

test('validateEmailPasswordInput enforces name, email, 8-char password, and confirmPassword on register', () => {
  assert.equal(
    validateEmailPasswordInput({ email: '', password: 'secret', mode: 'signin' }).ok,
    false,
  );
  assert.equal(
    validateEmailPasswordInput({ email: 'not-an-email', password: 'secret', mode: 'signin' }).ok,
    false,
  );
  assert.equal(
    validateEmailPasswordInput({ email: 'user@example.com', password: '', mode: 'signin' }).ok,
    false,
  );
  // Missing name on register
  assert.equal(
    validateEmailPasswordInput({
      displayName: 'أ',
      email: 'user@example.com',
      password: 'StrongPassword123',
      confirmPassword: 'StrongPassword123',
      mode: 'register',
    }).ok,
    false,
  );
  // Short password on register
  assert.equal(
    validateEmailPasswordInput({
      displayName: 'أحمد علي',
      email: 'user@example.com',
      password: 'short',
      confirmPassword: 'short',
      mode: 'register',
    }).ok,
    false,
  );
  // Mismatched confirm password on register
  const mismatch = validateEmailPasswordInput({
    displayName: 'أحمد علي',
    email: 'user@example.com',
    password: 'StrongPassword123',
    confirmPassword: 'DifferentPassword123',
    mode: 'register',
  });
  assert.equal(mismatch.ok, false);
  if (!mismatch.ok) {
    assert.match(mismatch.error, /غير متطابقتين/);
  }

  const okSignIn = validateEmailPasswordInput({
    email: '  USER@Example.com ',
    password: 'any',
    mode: 'signin',
  });
  assert.deepEqual(okSignIn, { ok: true, email: 'user@example.com' });

  const okRegister = validateEmailPasswordInput({
    displayName: '  م. كريم طارق  ',
    email: 'Farmer@Example.com',
    password: 'StrongPassword123',
    confirmPassword: 'StrongPassword123',
    mode: 'register',
  });
  assert.deepEqual(okRegister, {
    ok: true,
    email: 'farmer@example.com',
    displayName: 'م. كريم طارق',
  });
});

test('validateResetEmailInput rejects empty/invalid email and normalizes valid email in AR and EN', () => {
  assert.equal(validateResetEmailInput('', 'ar').ok, false);
  const enErr = validateResetEmailInput('bad@', 'en');
  assert.equal(enErr.ok, false);
  if (!enErr.ok) {
    assert.match(enErr.error, /valid email|email address/i);
  }
  assert.deepEqual(validateResetEmailInput(' Ahmed@Example.com ', 'ar'), {
    ok: true,
    email: 'ahmed@example.com',
  });
});

test('mapFirebaseAuthError maps all required Firebase codes cleanly in Arabic and English without raw codes', () => {
  const requiredCodes = [
    'auth/email-already-in-use',
    'auth/account-exists-with-different-credential',
    'auth/invalid-credential',
    'auth/wrong-password',
    'auth/user-not-found',
    'auth/weak-password',
    'auth/too-many-requests',
    'auth/network-request-failed',
    'auth/operation-not-allowed',
    'auth/user-disabled',
  ];

  for (const code of requiredCodes) {
    const arMsg = mapFirebaseAuthError({ code }, 'email', 'ar');
    const enMsg = mapFirebaseAuthError({ code }, 'email', 'en');
    assert.ok(arMsg.length > 10, `AR message missing for ${code}`);
    assert.ok(enMsg.length > 10, `EN message missing for ${code}`);
    assert.equal(arMsg.includes('auth/'), false, `Raw code leaked in AR for ${code}`);
    assert.equal(enMsg.includes('auth/'), false, `Raw code leaked in EN for ${code}`);
  }

  // Unified message for invalid-credential / wrong-password / user-not-found (no enumeration)
  for (const locale of ['ar', 'en'] as const) {
    const wrongPass = mapFirebaseAuthError({ code: 'auth/wrong-password' }, 'email', locale);
    const notFound = mapFirebaseAuthError({ code: 'auth/user-not-found' }, 'email', locale);
    const invalidCred = mapFirebaseAuthError({ code: 'auth/invalid-credential' }, 'email', locale);
    assert.equal(wrongPass, notFound);
    assert.equal(wrongPass, invalidCred);
  }

  // Different credential directs user to Google
  assert.match(
    mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' }, 'email', 'ar'),
    /Google/,
  );
  assert.match(
    mapFirebaseAuthError({ code: 'auth/account-exists-with-different-credential' }, 'email', 'en'),
    /Google/,
  );

  // Extract PASSWORD_LOGIN_DISABLED -> auth/operation-not-allowed
  assert.equal(
    extractFirebaseAuthCode(new Error('PASSWORD_LOGIN_DISABLED')),
    'auth/operation-not-allowed',
  );
});
