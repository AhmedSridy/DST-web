export function isFirestoreOfflineError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code.toLowerCase()
      : '';
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /client is offline|could not reach cloud firestore|failed to get document from server|failed to get document because the client is offline|backend didn't respond|network-request-failed|unavailable/i.test(
    msg,
  );
}

export function isFirestorePermissionError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code.toLowerCase()
      : '';
  if (code === 'permission-denied') {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /permission[_ -]?denied|missing or insufficient permissions/i.test(msg);
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number | string;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRestValue[] };
  mapValue?: { fields?: Record<string, FirestoreRestValue> };
}

export function decodeFirestoreRestValue(value: FirestoreRestValue | undefined): unknown {
  if (!value || typeof value !== 'object') return undefined;
  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) {
    const arr = value.arrayValue?.values;
    return Array.isArray(arr) ? arr.map((item) => decodeFirestoreRestValue(item)) : [];
  }
  if ('mapValue' in value) {
    return decodeFirestoreRestFields(value.mapValue?.fields);
  }
  return undefined;
}

export function decodeFirestoreRestFields(
  fields: Record<string, FirestoreRestValue> | undefined,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [key, raw] of Object.entries(fields)) {
    out[key] = decodeFirestoreRestValue(raw);
  }
  return out;
}

export type RestDocResult =
  | { exists: true; data: Record<string, unknown> }
  | { exists: false }
  | null;

/**
 * Fallback direct HTTPS read of users/{uid} using the caller's Firebase ID token.
 * Enforces the exact same Firestore security rules as the Web SDK while bypassing
 * WebChannel streaming proxies/firewalls that stall Listen/channel connections.
 */
export async function fetchUserProfileViaFirestoreRest(params: {
  projectId: string;
  databaseId: string;
  uid: string;
  idToken: string;
  appCheckToken?: string | null;
}): Promise<RestDocResult> {
  const { projectId, databaseId, uid, idToken, appCheckToken } = params;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId,
  )}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(uid)}`;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    Accept: 'application/json',
  };
  if (appCheckToken) {
    headers['X-Firebase-AppCheck'] = appCheckToken;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (res.status === 404) {
        return { exists: false };
      }
      if (res.status === 403) {
        const err = new Error('PERMISSION_DENIED') as Error & { code?: string };
        err.code = 'permission-denied';
        throw err;
      }
      if (!res.ok) {
        return null;
      }
      const json = (await res.json()) as { fields?: Record<string, FirestoreRestValue> };
      return {
        exists: true,
        data: decodeFirestoreRestFields(json.fields),
      };
    } finally {
      clearTimeout(timer);
    }
  } catch (error) {
    if (isFirestorePermissionError(error)) {
      throw error;
    }
    return null;
  }
}
