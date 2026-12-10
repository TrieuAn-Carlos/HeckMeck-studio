import crypto from 'node:crypto';
import type { Context } from 'hono';
import { SignJWT, jwtVerify } from 'jose';
import {
  AUTHORIZED_MCP_EMAIL,
  WORKSPACE_ID,
  decryptEnvelope,
  encryptEnvelope,
  getFirebaseAppletConfig,
  getSigningSecret,
  makeServerId,
  resolvePublicOrigin,
  timingSafeEqualStr,
  type RuntimeEnv,
} from './mcpConfig.ts';
import {
  AuthError,
  FirestoreRestClient,
  exchangeRefreshTokenForOwnerIdToken,
  invalidateCachedFirebaseToken,
  verifyAuthorizedOwnerIdToken,
  verifyWorkspaceOwnerUid,
} from './firebaseAuthRest.ts';

export type McpScope = 'mcp:read' | 'mcp:propose';
export const ALL_MCP_SCOPES: McpScope[] = ['mcp:read', 'mcp:propose'];

export interface McpGrantDoc {
  id: string;
  ownerUid: string;
  label: string;
  kind: 'oauth' | 'pat';
  scopes: string[];
  clientName?: string;
  revoked: boolean;
  revokedAt?: string;
  lastUsedAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuthenticatedMcpContext {
  ownerUid: string;
  email: string;
  grantId: string;
  scopes: Set<McpScope>;
  authKind: 'oauth' | 'pat';
  fs: FirestoreRestClient;
  firebaseIdToken: string;
}

export class BodyParseError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.name = 'BodyParseError';
  }
}

const textEncoder = new TextEncoder();

export async function readBoundedTextBody(req: Request, maxBytes: number): Promise<string> {
  const cl = req.headers.get('content-length');
  if (cl) {
    const parsedLen = Number(cl);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new BodyParseError(413, 'Request body exceeds allowed size limit.');
    }
  }
  const text = await req.text();
  if (textEncoder.encode(text).byteLength > maxBytes) {
    throw new BodyParseError(413, 'Request body exceeds allowed size limit.');
  }
  return text;
}

export async function parseBoundedJsonBody<T = Record<string, unknown>>(
  req: Request,
  maxBytes = 512 * 1024
): Promise<T> {
  const raw = await readBoundedTextBody(req, maxBytes);
  if (!raw.trim()) return {} as T;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BodyParseError(400, 'Expected a JSON object body.');
    }
    return parsed as T;
  } catch (err) {
    if (err instanceof BodyParseError) throw err;
    throw new BodyParseError(400, 'Malformed JSON request body.');
  }
}

export async function parseOAuthTokenBody(
  req: Request,
  maxBytes = 64 * 1024
): Promise<Record<string, string | undefined>> {
  const contentType = (req.headers.get('content-type') || '').toLowerCase();
  const raw = await readBoundedTextBody(req, maxBytes);
  if (!raw.trim()) return {};

  if (contentType.includes('application/x-www-form-urlencoded')) {
    const params = new URLSearchParams(raw);
    const out: Record<string, string | undefined> = {};
    for (const [k, v] of params.entries()) {
      if (!(k in out)) out[k] = v;
    }
    return out;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new BodyParseError(400, 'Invalid OAuth token request body.');
    }
    const out: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch (err) {
    if (err instanceof BodyParseError) throw err;
    // Fallback for form-encoded clients that omit Content-Type
    const params = new URLSearchParams(raw);
    const out: Record<string, string | undefined> = {};
    for (const [k, v] of params.entries()) {
      if (!(k in out)) out[k] = v;
    }
    return out;
  }
}

function normalizeScopes(raw: string[] | string | undefined): McpScope[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
      ? raw.split(/\s+/).filter(Boolean)
      : [];
  const valid = list.filter((s): s is McpScope => s === 'mcp:read' || s === 'mcp:propose');
  if (valid.length === 0) return ['mcp:read'];
  // mcp:propose always includes mcp:read
  if (valid.includes('mcp:propose') && !valid.includes('mcp:read')) {
    return ['mcp:read', 'mcp:propose'];
  }
  return Array.from(new Set(valid));
}

function isAllowedRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1' || parsed.hostname === '[::1]')
    ) {
      return true;
    }
    // Support IDE custom schemes (cursor://, vscode://, claude://)
    if (/^(cursor|vscode|claude|windsurf|chatgpt):$/i.test(parsed.protocol)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Stateless signed Dynamic Client Registration (RFC 7591) client_id.
 * Survives Cloudflare Worker isolate recycling & multi-instance scaling with zero disk state.
 */
export async function issueStatelessClientId(
  name: string,
  redirectUris: string[],
  env?: RuntimeEnv
): Promise<string> {
  const jwt = await new SignJWT({
    typ: 'dcr-client',
    name: name.slice(0, 80),
    redirectUris,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('180d')
    .sign(getSigningSecret(env));
  return `dcr_${jwt}`;
}

export async function verifyClientIdAndRedirect(
  clientId: string,
  redirectUri: string,
  env?: RuntimeEnv
): Promise<{ clientName: string } | null> {
  if (!clientId || !redirectUri || !isAllowedRedirectUri(redirectUri)) return null;

  // Only signed DCR client_ids are accepted: their redirect URIs are bound by our signature.
  // URL-based client_ids (CIMD) must stay rejected unless the metadata document is fetched and its
  // redirect_uris verified; otherwise anyone can impersonate a known client and receive the code.
  if (clientId.startsWith('dcr_')) {
    try {
      const { payload } = await jwtVerify(clientId.slice(4), getSigningSecret(env));
      if (payload.typ !== 'dcr-client') return null;
      const uris = Array.isArray(payload.redirectUris) ? (payload.redirectUris as string[]) : [];
      if (!uris.includes(redirectUri)) return null;
      return { clientName: String(payload.name || 'MCP Client') };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Issues a Scoped Personal Access Token (`heck_pat_<encrypted_envelope>`) or OAuth Access/Refresh pair.
 * Raw Firebase refresh tokens are AES-256-GCM encrypted inside the credential envelope and NEVER stored in Firestore.
 */
interface TokenEnvelopePayload {
  v: 1;
  kind: 'oauth' | 'pat';
  grantId: string;
  uid: string;
  email: string;
  scopes: McpScope[];
  fbRefreshToken: string;
  resource?: string;
}

export async function createFirestoreGrantRecord(
  fs: FirestoreRestClient,
  params: {
    ownerUid: string;
    label: string;
    kind: 'oauth' | 'pat';
    scopes: McpScope[];
    clientName?: string;
  }
): Promise<string> {
  const grantId = makeServerId(params.kind === 'oauth' ? 'grt_oa' : 'grt_pat');
  await fs.commitWrites([
    {
      type: 'create',
      path: `workspaces/${WORKSPACE_ID}/mcpGrants/${grantId}`,
      data: {
        ownerUid: params.ownerUid,
        label: params.label.slice(0, 120),
        kind: params.kind,
        scopes: params.scopes,
        ...(params.clientName ? { clientName: params.clientName.slice(0, 80) } : {}),
        revoked: false,
      },
      serverTimestampFields: ['createdAt', 'updatedAt'],
    },
  ]);
  return grantId;
}

export async function mintPersonalAccessToken(
  fs: FirestoreRestClient,
  params: {
    ownerUid: string;
    email: string;
    label: string;
    scopes: McpScope[];
    firebaseRefreshToken: string;
  },
  env?: RuntimeEnv
): Promise<{ grantId: string; token: string; scopes: McpScope[] }> {
  const scopes = normalizeScopes(params.scopes);
  const grantId = await createFirestoreGrantRecord(fs, {
    ownerUid: params.ownerUid,
    label: params.label || 'Personal Access Token',
    kind: 'pat',
    scopes,
  });
  const payload: TokenEnvelopePayload = {
    v: 1,
    kind: 'pat',
    grantId,
    uid: params.ownerUid,
    email: params.email,
    scopes,
    fbRefreshToken: params.firebaseRefreshToken,
  };
  const token = `heck_pat_${encryptEnvelope(JSON.stringify(payload), env)}`;
  return { grantId, token, scopes };
}

async function issueOAuthTokens(
  params: {
    grantId: string;
    uid: string;
    email: string;
    scopes: McpScope[];
    resource: string;
    fbRefreshToken: string;
  },
  env?: RuntimeEnv
): Promise<{ accessToken: string; refreshToken: string; expiresIn: number }> {
  const expiresIn = 3600;
  const encRt = encryptEnvelope(params.fbRefreshToken, env);
  const accessToken = await new SignJWT({
    typ: 'mcp-access',
    grantId: params.grantId,
    email: params.email,
    scope: params.scopes.join(' '),
    ert: encRt,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(params.uid)
    .setAudience(params.resource)
    .setIssuedAt()
    .setExpirationTime(`${expiresIn}s`)
    .sign(getSigningSecret(env));

  const refreshPayload: TokenEnvelopePayload = {
    v: 1,
    kind: 'oauth',
    grantId: params.grantId,
    uid: params.uid,
    email: params.email,
    scopes: params.scopes,
    fbRefreshToken: params.fbRefreshToken,
    resource: params.resource,
  };
  const refreshToken = `heck_rt_${encryptEnvelope(JSON.stringify(refreshPayload), env)}`;
  return { accessToken, refreshToken, expiresIn };
}

/**
 * Authenticates an incoming remote MCP request (OAuth 2.1 JWT Access Token OR Scoped PAT).
 * Enforces:
 *  1) Cryptographic token integrity & expiry
 *  2) RFC 8707 audience/resource binding (for OAuth tokens)
 *  3) Authorized owner email & pinned Firebase UID
 *  4) Fresh verified Firebase ID token via securetoken.googleapis.com
 *  5) Live Firestore grant revocation check + workspace.ownerUid check
 */
export async function authenticateMcpRequest(
  req: Request,
  env?: RuntimeEnv
): Promise<AuthenticatedMcpContext> {
  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new AuthError(401, 'Missing Bearer authentication token.');
  }
  const rawToken = authHeader.slice(7).trim();
  if (!rawToken || rawToken.length > 12_000) {
    throw new AuthError(401, 'Malformed Bearer token.');
  }

  let grantId = '';
  let expectedUid = '';
  let scopes: McpScope[] = ['mcp:read'];
  let fbRefreshToken = '';
  let authKind: 'oauth' | 'pat' = 'oauth';

  if (rawToken.startsWith('heck_pat_')) {
    authKind = 'pat';
    const plain = decryptEnvelope(rawToken.slice('heck_pat_'.length), env);
    if (!plain) {
      throw new AuthError(401, 'Invalid or unreadable personal access token.');
    }
    let parsed: TokenEnvelopePayload;
    try {
      parsed = JSON.parse(plain) as TokenEnvelopePayload;
    } catch {
      throw new AuthError(401, 'Corrupted personal access token payload.');
    }
    if (
      parsed.v !== 1 ||
      parsed.kind !== 'pat' ||
      !parsed.grantId ||
      !parsed.uid ||
      !parsed.fbRefreshToken
    ) {
      throw new AuthError(401, 'Invalid personal access token claims.');
    }
    if (parsed.email?.toLowerCase() !== AUTHORIZED_MCP_EMAIL) {
      throw new AuthError(403, 'Unauthorized account.');
    }
    grantId = parsed.grantId;
    expectedUid = parsed.uid;
    scopes = normalizeScopes(parsed.scopes);
    fbRefreshToken = parsed.fbRefreshToken;
  } else {
    authKind = 'oauth';
    const origin = resolvePublicOrigin(req, env);
    const expectedResource = `${origin}/api/mcp`;
    let payload: Record<string, unknown>;
    try {
      const verified = await jwtVerify(rawToken, getSigningSecret(env));
      payload = verified.payload as Record<string, unknown>;
    } catch {
      throw new AuthError(401, 'Invalid or expired OAuth access token.');
    }
    if (payload.typ !== 'mcp-access') {
      throw new AuthError(401, 'Unexpected token type.');
    }
    // Enforce RFC 8707 Resource Indicator audience binding
    const aud = typeof payload.aud === 'string' ? payload.aud.replace(/\/+$/, '') : '';
    const normExpected = expectedResource.replace(/\/+$/, '');
    if (!aud || (aud !== normExpected && aud !== origin)) {
      throw new AuthError(401, 'Token audience does not match this MCP resource.');
    }
    if (String(payload.email || '').toLowerCase() !== AUTHORIZED_MCP_EMAIL) {
      throw new AuthError(403, 'Unauthorized account.');
    }
    const decryptedRt =
      typeof payload.ert === 'string' ? decryptEnvelope(payload.ert, env) : null;
    if (!decryptedRt || typeof payload.sub !== 'string' || typeof payload.grantId !== 'string') {
      throw new AuthError(401, 'Incomplete OAuth token claims.');
    }
    grantId = payload.grantId;
    expectedUid = payload.sub;
    scopes = normalizeScopes(typeof payload.scope === 'string' ? payload.scope : undefined);
    fbRefreshToken = decryptedRt;
  }

  // Mint/reuse fresh Firebase ID token for the verified owner UID (independent of browser tab!)
  const identity = await exchangeRefreshTokenForOwnerIdToken(grantId, fbRefreshToken, expectedUid);
  const fs = new FirestoreRestClient(identity.idToken);

  // Verify pinned workspace.ownerUid AND live Firestore grant non-revocation
  const [ws, grantDoc] = await Promise.all([
    verifyWorkspaceOwnerUid(fs, identity.uid),
    fs.getDoc<McpGrantDoc>(`workspaces/${WORKSPACE_ID}/mcpGrants/${grantId}`),
  ]);

  if (!ws || ws.ownerUid !== identity.uid) {
    throw new AuthError(403, 'Caller UID does not match workspace owner.');
  }
  if (!grantDoc || grantDoc.ownerUid !== identity.uid || grantDoc.revoked) {
    invalidateCachedFirebaseToken(grantId);
    throw new AuthError(401, 'MCP grant has been revoked or does not exist.');
  }

  // Enforce server-stored grant scopes (never allow token to escalate beyond Firestore grant)
  const storedScopes = new Set(normalizeScopes(grantDoc.scopes));
  const effectiveScopes = new Set<McpScope>(scopes.filter((s) => storedScopes.has(s)));
  if (effectiveScopes.size === 0) effectiveScopes.add('mcp:read');

  return {
    ownerUid: identity.uid,
    email: identity.email,
    grantId,
    scopes: effectiveScopes,
    authKind,
    fs,
    firebaseIdToken: identity.idToken,
  };
}

/**
 * Authenticates interactive Owner-Only Studio Browser Admin API calls (/api/mcp-admin/*).
 * STRICTLY requires a live interactive Firebase ID token — NEVER accepts MCP OAuth/PAT tokens!
 * This guarantees an AI assistant cannot approve its own proposals or mint/revoke grants.
 */
export async function authenticateInteractiveOwnerBrowser(
  req: Request,
  parsedBody?: Record<string, unknown> | null
): Promise<{
  uid: string;
  email: string;
  idToken: string;
  fs: FirestoreRestClient;
}> {
  const bodyToken =
    parsedBody && typeof parsedBody.firebaseIdToken === 'string'
      ? parsedBody.firebaseIdToken.trim()
      : '';
  const customHeader = (req.headers.get('x-firebase-id-token') || '').trim();
  const authHeader = (req.headers.get('authorization') || '').trim();
  const token = bodyToken
    ? bodyToken
    : customHeader
      ? customHeader
      : authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : '';
  if (!token) {
    throw new AuthError(401, 'Interactive owner Firebase ID token required.');
  }
  if (token.startsWith('heck_pat_') || token.startsWith('heck_rt_')) {
    throw new AuthError(403, 'MCP tokens are forbidden on interactive owner admin endpoints.');
  }
  const identity = await verifyAuthorizedOwnerIdToken(token);
  const fs = new FirestoreRestClient(identity.idToken);
  await verifyWorkspaceOwnerUid(fs, identity.uid);
  return {
    uid: identity.uid,
    email: identity.email,
    idToken: identity.idToken,
    fs,
  };
}

// --- OAuth 2.1 Discovery & Authorization Code + PKCE Handlers (Hono / Web Standard) ---

export type ApiHonoContext = Context<{ Bindings: RuntimeEnv }>;

export function handleProtectedResourceMetadata(c: ApiHonoContext): Response {
  const origin = resolvePublicOrigin(c.req.raw, c.env);
  return c.json({
    resource: `${origin}/api/mcp`,
    authorization_servers: [origin],
    scopes_supported: ALL_MCP_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Heckmeck Studio MCP (Owner Private)',
  });
}

export function handleAuthServerMetadata(c: ApiHonoContext): Response {
  const origin = resolvePublicOrigin(c.req.raw, c.env);
  return c.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ALL_MCP_SCOPES,
  });
}

export async function handleDynamicClientRegistration(c: ApiHonoContext): Promise<Response> {
  const body = await parseBoundedJsonBody<{
    client_name?: string;
    redirect_uris?: unknown;
  }>(c.req.raw, 64 * 1024);

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === 'string' && isAllowedRedirectUri(u))
    : [];

  if (redirectUris.length === 0) {
    return c.json(
      {
        error: 'invalid_redirect_uri',
        error_description: 'At least one valid HTTPS, localhost, or IDE redirect_uri is required.',
      },
      400
    );
  }

  const clientName =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 80)
      : 'Remote MCP Client';

  const clientId = await issueStatelessClientId(clientName, redirectUris, c.env);
  return c.json(
    {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201
  );
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function handleOAuthAuthorizePage(c: ApiHonoContext): Promise<Response> {
  const clientId = String(c.req.query('client_id') || '');
  const redirectUri = String(c.req.query('redirect_uri') || '');
  const responseType = String(c.req.query('response_type') || '');
  const codeChallenge = String(c.req.query('code_challenge') || '');
  const codeChallengeMethod = String(c.req.query('code_challenge_method') || '');
  const state = String(c.req.query('state') || '');
  const scope = normalizeScopes(String(c.req.query('scope') || 'mcp:read mcp:propose')).join(' ');
  const origin = resolvePublicOrigin(c.req.raw, c.env);
  const resource = String(c.req.query('resource') || `${origin}/api/mcp`).replace(/\/+$/, '');

  if (responseType !== 'code' || !codeChallenge || codeChallengeMethod !== 'S256') {
    return c.text('OAuth 2.1 requires response_type=code and PKCE S256.', 400);
  }

  const verifiedClient = await verifyClientIdAndRedirect(clientId, redirectUri, c.env);
  if (!verifiedClient) {
    return c.text('Invalid client_id or redirect_uri.', 400);
  }

  const fb = getFirebaseAppletConfig();
  const safeParams = JSON.stringify({
    clientId,
    clientName: verifiedClient.clientName,
    redirectUri,
    codeChallenge,
    state,
    scope,
    resource,
    firebaseConfig: {
      apiKey: fb.apiKey,
      authDomain: fb.authDomain,
      projectId: fb.projectId,
      appId: fb.appId,
    },
  }).replace(/</g, '\\u003c');

  c.header('Cache-Control', 'no-store');
  return c.html(`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Authorize MCP — Heckmeck Studio</title>
  <style>
    body { margin:0; font-family: system-ui, -apple-system, sans-serif; background:#0D0F12; color:#ECEFF4; display:flex; min-height:100vh; align-items:center; justify-content:center; padding:24px; }
    .card { width:100%; max-width:440px; background:#13161B; border:1px solid #252A34; border-radius:10px; padding:24px; }
    h1 { margin:0 0 8px; font-size:18px; }
    p { margin:0 0 16px; font-size:13px; color:#98A2B3; line-height:1.5; }
    .meta { background:#0D0F12; border:1px solid #222730; border-radius:6px; padding:12px; font-size:12px; margin-bottom:16px; }
    .meta div { margin:4px 0; }
    .mono { font-family: ui-monospace, SFMono-Regular, monospace; color:#ECEFF4; }
    label { display:flex; align-items:center; gap:8px; font-size:13px; margin:8px 0; cursor:pointer; }
    button { width:100%; border:0; border-radius:6px; padding:10px 14px; font-size:13px; font-weight:600; cursor:pointer; margin-top:12px; }
    .primary { background:#2563EB; color:#fff; }
    .primary:hover { background:#1D4ED8; }
    .primary:disabled { opacity:.5; cursor:not-allowed; }
    .err { margin-top:12px; color:#F87171; font-size:12px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Authorize Remote MCP Client</h1>
    <p>Sign in with the authorized owner Google account to grant <strong class="mono">${escapeHtml(verifiedClient.clientName)}</strong> scoped access to Heckmeck Studio.</p>
    <div class="meta">
      <div>Client: <span class="mono">${escapeHtml(verifiedClient.clientName)}</span></div>
      <div>Sends access to: <span class="mono">${escapeHtml(new URL(redirectUri).host || redirectUri)}</span></div>
      <div>Resource: <span class="mono">${escapeHtml(resource)}</span></div>
      <div>Allowed Owner: <span class="mono">${escapeHtml(AUTHORIZED_MCP_EMAIL)}</span></div>
    </div>
    <label><input type="checkbox" id="sc-read" checked disabled /> Read workspace context &amp; architecture validation (<span class="mono">mcp:read</span>)</label>
    <label><input type="checkbox" id="sc-propose" ${scope.includes('mcp:propose') ? 'checked' : ''} /> Propose staged changesets requiring manual Studio approval (<span class="mono">mcp:propose</span>)</label>
    <p>Client names are self-reported. Continue only if you started this connection and recognize the address above.</p>
    <button id="auth-btn" class="primary">Sign in with Google &amp; Authorize</button>
    <div id="err" class="err"></div>
  </div>
  <script type="module">
    import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js';
    import { getAuth, GoogleAuthProvider, signInWithPopup } from 'https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js';
    const ctx = ${safeParams};
    const app = initializeApp(ctx.firebaseConfig);
    const auth = getAuth(app);
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const btn = document.getElementById('auth-btn');
    const errEl = document.getElementById('err');
    btn.addEventListener('click', async () => {
      errEl.textContent = '';
      btn.disabled = true;
      btn.textContent = 'Verifying owner identity…';
      try {
        const cred = await signInWithPopup(auth, provider);
        const idToken = await cred.user.getIdToken(true);
        const refreshToken = cred.user.refreshToken;
        const scopes = ['mcp:read'];
        if (document.getElementById('sc-propose').checked) scopes.push('mcp:propose');
        const res = await fetch('/oauth/authorize/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            firebaseIdToken: idToken,
            clientId: ctx.clientId,
            clientName: ctx.clientName,
            redirectUri: ctx.redirectUri,
            codeChallenge: ctx.codeChallenge,
            state: ctx.state,
            scope: scopes.join(' '),
            resource: ctx.resource,
            firebaseRefreshToken: refreshToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error_description || data.error || 'Authorization denied.');
        window.location.href = data.redirectTo;
      } catch (e) {
        errEl.textContent = e && e.message ? e.message : 'Authorization failed.';
        btn.disabled = false;
        btn.textContent = 'Sign in with Google & Authorize';
      }
    });
  </script>
</body>
</html>`);
}

export async function handleOAuthAuthorizeComplete(c: ApiHonoContext): Promise<Response> {
  try {
    const body = await parseBoundedJsonBody<{
      firebaseIdToken?: string;
      clientId?: string;
      clientName?: string;
      redirectUri?: string;
      codeChallenge?: string;
      state?: string;
      scope?: string;
      resource?: string;
      firebaseRefreshToken?: string;
    }>(c.req.raw, 64 * 1024);

    const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);

    if (
      !body.clientId ||
      !body.redirectUri ||
      !body.codeChallenge ||
      !body.firebaseRefreshToken
    ) {
      return c.json(
        { error: 'invalid_request', error_description: 'Missing OAuth parameters.' },
        400
      );
    }

    const verifiedClient = await verifyClientIdAndRedirect(body.clientId, body.redirectUri, c.env);
    if (!verifiedClient) {
      return c.json(
        { error: 'invalid_client', error_description: 'Unrecognized client or redirect URI.' },
        400
      );
    }

    const scopes = normalizeScopes(body.scope);
    const origin = resolvePublicOrigin(c.req.raw, c.env);
    const resource = (body.resource || `${origin}/api/mcp`).replace(/\/+$/, '');

    // Create Firestore grant record immediately under owner's verified Firebase ID token
    const grantId = await createFirestoreGrantRecord(owner.fs, {
      ownerUid: owner.uid,
      label: `${verifiedClient.clientName} (OAuth 2.1)`,
      kind: 'oauth',
      scopes,
      clientName: verifiedClient.clientName,
    });

    // Short-lived (90s) encrypted authorization code bound strictly to PKCE challenge, client, redirect, resource, and grantId
    const codePayload = {
      v: 1,
      exp: Date.now() + 90_000,
      clientId: body.clientId,
      redirectUri: body.redirectUri,
      codeChallenge: body.codeChallenge,
      resource,
      grantId,
      uid: owner.uid,
      email: owner.email,
      scopes,
      fbRefreshToken: body.firebaseRefreshToken,
    };
    const code = `heck_code_${encryptEnvelope(JSON.stringify(codePayload), c.env)}`;
    const target = new URL(body.redirectUri);
    target.searchParams.set('code', code);
    if (body.state) target.searchParams.set('state', body.state);

    c.header('Cache-Control', 'no-store');
    return c.json({ redirectTo: target.toString() });
  } catch (err) {
    const status =
      err instanceof AuthError || err instanceof BodyParseError ? err.statusCode : 403;
    return c.json(
      {
        error: 'access_denied',
        error_description: err instanceof Error ? err.message : 'Authorization denied.',
      },
      status as 400 | 401 | 403 | 413
    );
  }
}

/**
 * OAuth 2.1 codes are single-use. Each code owns one grant, so the grant's first `lastUsedAt` write,
 * guarded by an updateTime precondition, is the atomic claim. Returns an error message when refused.
 */
export async function claimAuthorizationCode(
  code: { grantId: string; uid: string; fbRefreshToken: string },
  openStore: (idToken: string) => FirestoreRestClient = (t) => new FirestoreRestClient(t),
  exchange: typeof exchangeRefreshTokenForOwnerIdToken = exchangeRefreshTokenForOwnerIdToken
): Promise<string | null> {
  try {
    const identity = await exchange(code.grantId, code.fbRefreshToken, code.uid);
    const fs = openStore(identity.idToken);
    const path = `workspaces/${WORKSPACE_ID}/mcpGrants/${code.grantId}`;
    const grant = await fs.getDoc<McpGrantDoc>(path);
    if (!grant || grant.revoked || grant.ownerUid !== identity.uid) {
      return 'Grant has been revoked or does not exist.';
    }
    if (grant.lastUsedAt) return 'Authorization code was already used.';
    await fs.commitWrites([
      {
        type: 'update',
        path,
        data: {},
        serverTimestampFields: ['lastUsedAt', 'updatedAt'],
        expectedUpdateTime: grant._updateTime,
      },
    ]);
    return null;
  } catch {
    return 'Authorization code could not be redeemed. Please reconnect.';
  }
}

export async function handleOAuthTokenExchange(c: ApiHonoContext): Promise<Response> {
  const body = await parseOAuthTokenBody(c.req.raw, 64 * 1024);
  const grantType = body.grant_type;
  const origin = resolvePublicOrigin(c.req.raw, c.env);

  if (grantType === 'authorization_code') {
    const code = body.code || '';
    const codeVerifier = body.code_verifier || '';
    const redirectUri = body.redirect_uri || '';
    const clientId = body.client_id || '';
    const reqResource = (body.resource || '').replace(/\/+$/, '');

    if (!code.startsWith('heck_code_') || !codeVerifier) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Missing code or PKCE code_verifier.' },
        400
      );
    }

    const plain = decryptEnvelope(code.slice('heck_code_'.length), c.env);
    if (!plain) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Invalid authorization code.' },
        400
      );
    }

    let parsed: {
      exp: number;
      clientId: string;
      redirectUri: string;
      codeChallenge: string;
      resource: string;
      grantId: string;
      uid: string;
      email: string;
      scopes: McpScope[];
      fbRefreshToken: string;
    };
    try {
      parsed = JSON.parse(plain);
    } catch {
      return c.json(
        { error: 'invalid_grant', error_description: 'Corrupted authorization code.' },
        400
      );
    }

    if (Date.now() > parsed.exp) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Authorization code expired.' },
        400
      );
    }
    if (parsed.clientId !== clientId || parsed.redirectUri !== redirectUri) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Client or redirect URI mismatch.' },
        400
      );
    }

    // Mandatory PKCE S256 verification
    const computedChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    if (!timingSafeEqualStr(computedChallenge, parsed.codeChallenge)) {
      return c.json(
        { error: 'invalid_grant', error_description: 'PKCE code_verifier mismatch.' },
        400
      );
    }

    const claimError = await claimAuthorizationCode(parsed);
    if (claimError) {
      return c.json({ error: 'invalid_grant', error_description: claimError }, 400);
    }

    const resource = reqResource || parsed.resource || `${origin}/api/mcp`;
    const tokens = await issueOAuthTokens(
      {
        grantId: parsed.grantId,
        uid: parsed.uid,
        email: parsed.email,
        scopes: parsed.scopes,
        resource,
        fbRefreshToken: parsed.fbRefreshToken,
      },
      c.env
    );

    c.header('Cache-Control', 'no-store');
    return c.json({
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      scope: parsed.scopes.join(' '),
    });
  }

  if (grantType === 'refresh_token') {
    const rt = body.refresh_token || '';
    if (!rt.startsWith('heck_rt_')) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Malformed refresh_token.' },
        400
      );
    }
    const plain = decryptEnvelope(rt.slice('heck_rt_'.length), c.env);
    if (!plain) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Invalid refresh_token.' },
        400
      );
    }
    let parsed: TokenEnvelopePayload;
    try {
      parsed = JSON.parse(plain) as TokenEnvelopePayload;
    } catch {
      return c.json(
        { error: 'invalid_grant', error_description: 'Corrupted refresh_token.' },
        400
      );
    }
    if (parsed.v !== 1 || parsed.kind !== 'oauth' || !parsed.grantId || !parsed.fbRefreshToken) {
      return c.json(
        { error: 'invalid_grant', error_description: 'Corrupted refresh_token.' },
        400
      );
    }

    try {
      const identity = await exchangeRefreshTokenForOwnerIdToken(
        parsed.grantId,
        parsed.fbRefreshToken,
        parsed.uid
      );
      const fs = new FirestoreRestClient(identity.idToken);
      const grantDoc = await fs.getDoc<McpGrantDoc>(
        `workspaces/${WORKSPACE_ID}/mcpGrants/${parsed.grantId}`
      );
      if (!grantDoc || grantDoc.revoked || grantDoc.ownerUid !== identity.uid) {
        invalidateCachedFirebaseToken(parsed.grantId);
        return c.json(
          { error: 'invalid_grant', error_description: 'Grant has been revoked.' },
          400
        );
      }

      const resource = (body.resource || parsed.resource || `${origin}/api/mcp`).replace(/\/+$/, '');
      const scopes = normalizeScopes(grantDoc.scopes);
      const tokens = await issueOAuthTokens(
        {
          grantId: parsed.grantId,
          uid: identity.uid,
          email: identity.email,
          scopes,
          resource,
          fbRefreshToken: parsed.fbRefreshToken,
        },
        c.env
      );

      c.header('Cache-Control', 'no-store');
      return c.json({
        access_token: tokens.accessToken,
        token_type: 'Bearer',
        expires_in: tokens.expiresIn,
        refresh_token: tokens.refreshToken,
        scope: scopes.join(' '),
      });
    } catch (err) {
      return c.json(
        {
          error: 'invalid_grant',
          error_description: err instanceof Error ? err.message : 'Unable to refresh grant.',
        },
        400
      );
    }
  }

  return c.json(
    {
      error: 'unsupported_grant_type',
      error_description: 'Supported grant types: authorization_code, refresh_token.',
    },
    400
  );
}
