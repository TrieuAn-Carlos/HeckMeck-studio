import { createRemoteJWKSet, jwtVerify } from 'jose';
import {
  AUTHORIZED_MCP_EMAIL,
  WORKSPACE_ID,
  getFirebaseAppletConfig,
} from './mcpConfig.ts';

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com')
);

export interface VerifiedFirebaseIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

/**
 * Cryptographically verifies a Firebase ID Token against Google's official JWKS,
 * checking project issuer, audience, expiry, email verification, and authorized owner email.
 */
export async function verifyAuthorizedOwnerIdToken(
  idToken: string
): Promise<VerifiedFirebaseIdentity> {
  if (!idToken || typeof idToken !== 'string' || idToken.length > 8192) {
    throw new AuthError(401, 'Missing or malformed Firebase ID token.');
  }
  const fb = getFirebaseAppletConfig();
  let payload: Record<string, unknown>;
  try {
    const verified = await jwtVerify(idToken, FIREBASE_JWKS, {
      issuer: `https://securetoken.google.com/${fb.projectId}`,
      audience: fb.projectId,
    });
    payload = verified.payload as Record<string, unknown>;
  } catch {
    throw new AuthError(401, 'Invalid or expired Firebase ID token.');
  }

  const uid = typeof payload.sub === 'string' ? payload.sub : '';
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const emailVerified = payload.email_verified === true;

  if (!uid || !emailVerified) {
    throw new AuthError(401, 'Verified Google account required.');
  }
  if (email !== AUTHORIZED_MCP_EMAIL) {
    throw new AuthError(403, 'MCP access is restricted to the authorized workspace owner.');
  }

  return { uid, email, emailVerified, idToken };
}

export class AuthError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'AuthError';
  }
}

// Short-lived per-grant Firebase ID token cache (never stored on disk; cleared on revoke)
interface CachedIdToken {
  idToken: string;
  uid: string;
  expiresAtMs: number;
}
const refreshedTokenCache = new Map<string, CachedIdToken>();

export function invalidateCachedFirebaseToken(grantId: string): void {
  refreshedTokenCache.delete(grantId);
}

/**
 * Exchanges a Firebase refresh_token via Google's official Secure Token API
 * to mint a fresh verified Firebase ID token for the authorized owner.
 */
export async function exchangeRefreshTokenForOwnerIdToken(
  grantId: string,
  refreshToken: string,
  expectedUid: string
): Promise<VerifiedFirebaseIdentity> {
  const cached = refreshedTokenCache.get(grantId);
  if (cached && cached.uid === expectedUid && cached.expiresAtMs > Date.now() + 90_000) {
    return {
      uid: cached.uid,
      email: AUTHORIZED_MCP_EMAIL,
      emailVerified: true,
      idToken: cached.idToken,
    };
  }

  const fb = getFirebaseAppletConfig();
  const res = await fetch(
    `https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(fb.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      }),
    }
  );

  if (!res.ok) {
    refreshedTokenCache.delete(grantId);
    throw new AuthError(401, 'Delegated owner session expired or revoked. Please reconnect.');
  }

  const data = (await res.json()) as {
    id_token?: string;
    expires_in?: string;
    user_id?: string;
  };
  if (!data.id_token) {
    throw new AuthError(401, 'Failed to mint Firebase ID token.');
  }

  const identity = await verifyAuthorizedOwnerIdToken(data.id_token);
  if (identity.uid !== expectedUid) {
    throw new AuthError(403, 'Token UID mismatch against pinned workspace owner.');
  }

  const ttlSec = Math.max(300, Math.min(3300, Number(data.expires_in || 3600) - 300));
  refreshedTokenCache.set(grantId, {
    idToken: identity.idToken,
    uid: identity.uid,
    expiresAtMs: Date.now() + ttlSec * 1000,
  });

  return identity;
}

// --- Firestore REST API Value Codec ---

export type FsValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

export interface FsRawDoc {
  name: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

export function fromFsValue(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map((item) => fromFsValue(item));
  if ('mapValue' in v) {
    const out: Record<string, unknown> = {};
    const fields = v.mapValue.fields || {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = fromFsValue(fv);
    }
    return out;
  }
  return undefined;
}

export function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'string') return { stringValue: val };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = toFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      // Preserve ISO timestamps on createdAt/updatedAt when passed explicitly
      if (
        (k === 'createdAt' || k === 'updatedAt' || k === 'joinedAt' || k === 'approvedAt' || k === 'revokedAt') &&
        typeof v === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)
      ) {
        fields[k] = { timestampValue: v };
      } else {
        fields[k] = toFsValue(v);
      }
    }
  }
  return fields;
}

export function parseFsDoc<T = Record<string, unknown>>(doc: FsRawDoc): T & {
  id: string;
  _updateTime?: string;
} {
  const segments = doc.name.split('/');
  const id = segments[segments.length - 1];
  const out: Record<string, unknown> = { id, _updateTime: doc.updateTime };
  for (const [k, v] of Object.entries(doc.fields || {})) {
    out[k] = fromFsValue(v);
  }
  return out as T & { id: string; _updateTime?: string };
}

export interface AtomicCommitWrite {
  type: 'create' | 'update' | 'delete';
  /** Relative path under documents/, e.g. workspaces/heckmeck-main/architectureNodes/arch_1 */
  path: string;
  data?: Record<string, unknown>;
  /** Fields to set to Firestore REQUEST_TIME server timestamp (satisfies firestore.rules request.time checks) */
  serverTimestampFields?: string[];
  /** Optional updateTime precondition for atomic concurrency protection */
  expectedUpdateTime?: string;
}

/**
 * Cloud Firestore REST API client authenticated strictly with the verified owner's
 * Firebase ID Token — enforces 100% of firestore.rules natively with zero admin bypass.
 */
export class FirestoreRestClient {
  private readonly idToken: string;
  private readonly baseDocPrefix: string;
  private readonly baseUrl: string;

  constructor(idToken: string) {
    this.idToken = idToken;
    const fb = getFirebaseAppletConfig();
    const dbId = fb.firestoreDatabaseId || '(default)';
    this.baseDocPrefix = `projects/${fb.projectId}/databases/${dbId}/documents`;
    this.baseUrl = `https://firestore.googleapis.com/v1/${this.baseDocPrefix}`;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.idToken}`,
      'Content-Type': 'application/json',
    };
  }

  fullDocName(relPath: string): string {
    return `${this.baseDocPrefix}/${relPath.replace(/^\/+/, '')}`;
  }

  async getDoc<T = Record<string, unknown>>(
    relPath: string
  ): Promise<(T & { id: string; _updateTime?: string }) | null> {
    const url = `${this.baseUrl}/${relPath.replace(/^\/+/, '')}`;
    const res = await fetch(url, { headers: this.headers() });
    if (res.status === 404) return null;
    if (!res.ok) {
      const txt = await res.text();
      throw new FirestoreRestError(res.status, `Firestore GET ${relPath} failed: ${txt}`);
    }
    const raw = (await res.json()) as FsRawDoc;
    return parseFsDoc<T>(raw);
  }

  async listDocs<T = Record<string, unknown>>(
    collectionRelPath: string,
    maxDocs = 200,
    options: { newestFirst?: boolean; structured?: { where?: object; orderBy: object[]; startAt?: object } } = {}
  ): Promise<(T & { id: string; _updateTime?: string })[]> {
    const bounded = Math.max(1, Math.min(1000, maxDocs));
    const segments = collectionRelPath.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (segments.length === 0) return [];
    const collectionId = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join('/');
    const url = parentPath ? `${this.baseUrl}/${parentPath}:runQuery` : `${this.baseUrl}:runQuery`;
    const res = await fetch(url, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        structuredQuery: {
          from: [{ collectionId, allDescendants: false }],
          // Without this, Firestore returns the OLDEST ids first once a log exceeds maxDocs.
          ...(options.newestFirst
            ? { orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }] }
            : {}),
          ...options.structured,
          limit: bounded,
        },
      }),
    });
    if (res.status === 404) return [];
    if (!res.ok) {
      const txt = await res.text();
      throw new FirestoreRestError(res.status, `Firestore RUN_QUERY ${collectionRelPath} failed: ${txt}`);
    }
    const rows = (await res.json()) as Array<{ document?: FsRawDoc }>;
    if (!Array.isArray(rows)) return [];
    return rows
      .filter((row): row is { document: FsRawDoc } => Boolean(row && row.document))
      .map((row) => parseFsDoc<T>(row.document));
  }

  /**
   * Executes multiple creates, updates, and deletes in a SINGLE atomic Firestore commit
   * with REQUEST_TIME server timestamps and optional updateTime preconditions.
   */
  async commitWrites(writes: AtomicCommitWrite[]): Promise<void> {
    if (writes.length === 0) return;
    const fb = getFirebaseAppletConfig();
    const dbId = fb.firestoreDatabaseId || '(default)';
    const commitUrl = `https://firestore.googleapis.com/v1/projects/${fb.projectId}/databases/${dbId}/documents:commit`;

    const restWrites = writes.map((w) => {
      const name = this.fullDocName(w.path);
      if (w.type === 'delete') {
        return {
          delete: name,
          ...(w.expectedUpdateTime ? { currentDocument: { updateTime: w.expectedUpdateTime } } : {}),
        };
      }

      const cleanData = { ...(w.data || {}) };
      const tsFields = w.serverTimestampFields || [];
      for (const f of tsFields) {
        delete cleanData[f];
      }

      const writeObj: Record<string, unknown> = {
        update: {
          name,
          fields: toFsFields(cleanData),
        },
      };

      if (w.type === 'create') {
        writeObj.currentDocument = { exists: false };
      } else {
        writeObj.currentDocument = w.expectedUpdateTime
          ? { updateTime: w.expectedUpdateTime }
          : { exists: true };
        writeObj.updateMask = {
          fieldPaths: [...Object.keys(cleanData), ...tsFields],
        };
      }

      if (tsFields.length > 0) {
        writeObj.updateTransforms = tsFields.map((fieldPath) => ({
          fieldPath,
          setToServerValue: 'REQUEST_TIME',
        }));
      }

      return writeObj;
    });

    const res = await fetch(commitUrl, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ writes: restWrites }),
    });

    if (!res.ok) {
      const txt = await res.text();
      throw new FirestoreRestError(res.status, `Firestore atomic commit failed: ${txt}`);
    }
  }
}

export class FirestoreRestError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'FirestoreRestError';
  }
}

/**
 * Verifies that the authenticated owner UID matches the workspace root's ownerUid
 * in Firestore (enforcing UID-pinned ownership, never email-only matching).
 */
export async function verifyWorkspaceOwnerUid(
  fs: FirestoreRestClient,
  uid: string
): Promise<{ title: string; ownerUid: string; memberUids: string[] }> {
  const ws = await fs.getDoc<{
    title: string;
    ownerUid: string;
    memberUids: string[];
  }>(`workspaces/${WORKSPACE_ID}`);
  if (!ws) {
    throw new AuthError(404, 'Heckmeck workspace has not been initialized yet.');
  }
  if (ws.ownerUid !== uid || !Array.isArray(ws.memberUids) || !ws.memberUids.includes(uid)) {
    throw new AuthError(403, 'Authenticated UID does not match workspace ownerUid.');
  }
  return { title: ws.title, ownerUid: ws.ownerUid, memberUids: ws.memberUids };
}
