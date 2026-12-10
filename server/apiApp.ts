import { Hono, type Context } from 'hono';
import {
  AUTHORIZED_MCP_EMAIL,
  SlidingWindowRateLimiter,
  WORKSPACE_ID,
  hasPersistentMasterKey,
  resolvePublicOrigin,
  type RuntimeEnv,
} from './mcpConfig.ts';
import { AuthError, invalidateCachedFirebaseToken } from './firebaseAuthRest.ts';
import {
  BodyParseError,
  authenticateInteractiveOwnerBrowser,
  authenticateMcpRequest,
  handleAuthServerMetadata,
  handleDynamicClientRegistration,
  handleOAuthAuthorizeComplete,
  handleOAuthAuthorizePage,
  handleOAuthTokenExchange,
  handleProtectedResourceMetadata,
  mintPersonalAccessToken,
  parseBoundedJsonBody,
  type McpGrantDoc,
  type McpScope,
} from './mcpAuth.ts';
import {
  applyApprovedProposal,
  approveProposalByHuman,
  buildProposalPreview,
  executeSafeRollback,
  inspectAuditRollback,
  rejectProposalByHuman,
  type StoredAuditDoc,
  type StoredProposalDoc,
} from './mcpChangesets.ts';
import { handleStatelessMcpHttpRequest } from './mcpServer.ts';

type ApiContext = Context<{ Bindings: RuntimeEnv }>;

function getClientRateKey(c: ApiContext, fallback: string): string {
  const cfIp = c.req.header('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header('x-forwarded-for')?.split(',')[0]?.trim();
  if (xff) return xff;
  return fallback;
}

function jsonError(c: ApiContext, err: unknown, fallbackStatus = 500): Response {
  if (err instanceof AuthError || err instanceof BodyParseError) {
    return c.json(
      { error: err.message || 'Request rejected.' },
      err.statusCode as 400 | 401 | 403 | 404 | 409 | 413 | 429
    );
  }
  const msg = err instanceof Error && err.message ? err.message : 'Unexpected server error.';
  console.error('[heckmeck-api-error]', fallbackStatus, msg);
  return c.json({ error: msg }, fallbackStatus as 400 | 403 | 409 | 500);
}

async function readOptionalJsonBody(c: ApiContext): Promise<Record<string, unknown> | null> {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return null;
  return parseBoundedJsonBody<Record<string, unknown>>(c.req.raw, 512 * 1024);
}

/**
 * Single runtime-agnostic Hono application shared identically between:
 *  - Node.js / AI Studio dev & preview (`server.ts`)
 *  - Cloudflare Workers + Static Assets (`worker.ts`)
 */
export function createHonoApiApp(): Hono<{ Bindings: RuntimeEnv }> {
  const app = new Hono<{ Bindings: RuntimeEnv }>();
  const mcpLimiter = new SlidingWindowRateLimiter(60, 60_000);
  const oauthLimiter = new SlidingWindowRateLimiter(30, 60_000);

  // --- OAuth 2.1 Discovery & Dynamic Client Registration (RFC 9728, 8414, 7591) ---
  app.get('/.well-known/oauth-protected-resource', handleProtectedResourceMetadata);
  app.get('/.well-known/oauth-protected-resource/api/mcp', handleProtectedResourceMetadata);
  app.get('/.well-known/oauth-authorization-server', handleAuthServerMetadata);
  app.get('/.well-known/oauth-authorization-server/api/mcp', handleAuthServerMetadata);
  app.get('/.well-known/openid-configuration', handleAuthServerMetadata);

  app.post('/oauth/register', async (c) => {
    const rate = oauthLimiter.check(getClientRateKey(c, 'oauth-register'));
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSec));
      return c.json({ error: 'rate_limit_exceeded', retry_after: rate.retryAfterSec }, 429);
    }
    try {
      return await handleDynamicClientRegistration(c);
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  app.get('/oauth/authorize', async (c) => {
    try {
      return await handleOAuthAuthorizePage(c);
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  app.post('/oauth/authorize/complete', async (c) => {
    try {
      return await handleOAuthAuthorizeComplete(c);
    } catch (err) {
      return jsonError(c, err, 403);
    }
  });

  app.post('/oauth/token', async (c) => {
    const rate = oauthLimiter.check(getClientRateKey(c, 'oauth-token'));
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSec));
      return c.json({ error: 'rate_limit_exceeded', retry_after: rate.retryAfterSec }, 429);
    }
    try {
      return await handleOAuthTokenExchange(c);
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  // --- Streamable HTTP Remote MCP Endpoint (/api/mcp) ---
  // Strictly authenticated via OAuth 2.1 Bearer JWT or Scoped PAT — NEVER unauthenticated.
  const handleMcp = async (c: ApiContext): Promise<Response> => {
    const origin = resolvePublicOrigin(c.req.raw, c.env);
    const rate = mcpLimiter.check(getClientRateKey(c, 'mcp'));
    if (!rate.allowed) {
      c.header('Retry-After', String(rate.retryAfterSec));
      return c.json(
        {
          jsonrpc: '2.0',
          error: { code: -32029, message: 'Rate limit exceeded. Please wait before retrying.' },
          id: null,
        },
        429
      );
    }

    let ctx;
    try {
      ctx = await authenticateMcpRequest(c.req.raw, c.env);
    } catch (err) {
      const status = err instanceof AuthError ? err.statusCode : 401;
      if (status === 401) {
        c.header(
          'WWW-Authenticate',
          `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
        );
      }
      return c.json(
        {
          jsonrpc: '2.0',
          error: {
            code: status === 403 ? -32003 : -32001,
            message: err instanceof Error ? err.message : 'Authentication required.',
          },
          id: null,
        },
        status as 401 | 403 | 404
      );
    }

    try {
      return await handleStatelessMcpHttpRequest(c.req.raw, ctx);
    } catch (err) {
      return c.json(
        {
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'MCP execution failed.',
          },
          id: null,
        },
        500
      );
    }
  };

  app.post('/api/mcp', handleMcp);
  app.get('/api/mcp', handleMcp);
  app.delete('/api/mcp', handleMcp);

  // --- Owner-Only Interactive Studio Browser Admin API (/api/mcp-admin/*) ---
  // Strictly requires live interactive Firebase ID token from verified trieuan0505@gmail.com + ownerUid.
  // Explicitly rejects MCP OAuth/PAT tokens so AI can NEVER self-approve or manage credentials.

  const handleAdminStatus = async (c: ApiContext): Promise<Response> => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const base = `workspaces/${WORKSPACE_ID}`;
      const [grants, proposals, auditLogs] = await Promise.all([
        owner.fs.listDocs<McpGrantDoc>(`${base}/mcpGrants`, 50, { newestFirst: true }),
        owner.fs.listDocs<StoredProposalDoc>(`${base}/mcpProposals`, 50, { newestFirst: true }),
        owner.fs.listDocs<StoredAuditDoc>(`${base}/mcpAuditLogs`, 50, { newestFirst: true }),
      ]);

      const origin = resolvePublicOrigin(c.req.raw, c.env);
      return c.json({
        ownerUid: owner.uid,
        ownerEmail: AUTHORIZED_MCP_EMAIL,
        mcpEndpointUrl: `${origin}/api/mcp`,
        oauthDiscoveryUrl: `${origin}/.well-known/oauth-protected-resource`,
        persistentKeyConfigured: hasPersistentMasterKey(c.env),
        grants: [...grants].sort((a, b) =>
          String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
        ),
        proposals: [...proposals]
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .map((p) => ({
            id: p.id,
            title: p.title,
            summary: p.summary,
            status: p.status,
            changesetHash: p.changesetHash,
            approvedHash: p.approvedHash || null,
            errorMessage: p.errorMessage || null,
            createdAt: p.createdAt || null,
            approvedAt: p.approvedAt || null,
            appliedAt: p.appliedAt || null,
          })),
        auditLogs: [...auditLogs]
          .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
          .map((a) => ({
            id: a.id,
            source: a.source,
            changesetId: a.changesetId,
            changesetHash: a.changesetHash,
            title: a.title,
            result: a.result,
            affectedCount: a.affectedCount,
            rollbackSummary: a.rollbackSummary || null,
            createdAt: a.createdAt || null,
            rolledBackAt: a.rolledBackAt || null,
          })),
      });
    } catch (err) {
      return jsonError(c, err, 403);
    }
  };
  app.get('/api/mcp-admin/status', handleAdminStatus);
  app.post('/api/mcp-admin/status', handleAdminStatus);

  app.post('/api/mcp-admin/grants', async (c) => {
    try {
      const body = await parseBoundedJsonBody<{
        firebaseIdToken?: string;
        label?: string;
        scopes?: McpScope[];
        firebaseRefreshToken?: string;
      }>(c.req.raw, 64 * 1024);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      if (!body.firebaseRefreshToken || typeof body.firebaseRefreshToken !== 'string') {
        return c.json({ error: 'Missing owner Firebase refresh token.' }, 400);
      }
      const minted = await mintPersonalAccessToken(
        owner.fs,
        {
          ownerUid: owner.uid,
          email: owner.email,
          label: (body.label || 'CLI Personal Access Token').slice(0, 120),
          scopes: Array.isArray(body.scopes) ? body.scopes : ['mcp:read'],
          firebaseRefreshToken: body.firebaseRefreshToken,
        },
        c.env
      );
      return c.json(minted, 201);
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  app.post('/api/mcp-admin/grants/:grantId/revoke', async (c) => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const grantId = String(c.req.param('grantId') || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(grantId)) {
        return c.json({ error: 'Invalid grantId.' }, 400);
      }
      await owner.fs.commitWrites([
        {
          type: 'update',
          path: `workspaces/${WORKSPACE_ID}/mcpGrants/${grantId}`,
          data: { revoked: true },
          serverTimestampFields: ['revokedAt', 'updatedAt'],
        },
      ]);
      invalidateCachedFirebaseToken(grantId);
      return c.json({ revoked: true, grantId });
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  const handleProposalPreview = async (c: ApiContext): Promise<Response> => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const proposalId = c.req.param('proposalId') || '';
      const preview = await buildProposalPreview(owner.fs, owner.uid, proposalId);
      if (!preview) {
        return c.json({ error: 'Proposal not found.' }, 404);
      }
      return c.json(preview);
    } catch (err) {
      return jsonError(c, err, 400);
    }
  };
  app.get('/api/mcp-admin/proposals/:proposalId/preview', handleProposalPreview);
  app.post('/api/mcp-admin/proposals/:proposalId/preview', handleProposalPreview);

  app.post('/api/mcp-admin/proposals/:proposalId/approve', async (c) => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const reviewedHash =
        typeof body?.changesetHash === 'string' ? body.changesetHash : '';
      if (!reviewedHash) {
        return c.json({ error: 'changesetHash of the reviewed preview is required.' }, 400);
      }
      const result = await approveProposalByHuman(
        owner.fs,
        owner.uid,
        c.req.param('proposalId'),
        reviewedHash
      );
      return c.json(result);
    } catch (err) {
      return jsonError(c, err, 409);
    }
  });

  app.post('/api/mcp-admin/proposals/:proposalId/reject', async (c) => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const proposalId = c.req.param('proposalId');
      await rejectProposalByHuman(owner.fs, proposalId);
      return c.json({ status: 'rejected', proposalId });
    } catch (err) {
      return jsonError(c, err, 400);
    }
  });

  app.post('/api/mcp-admin/proposals/:proposalId/apply', async (c) => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const result = await applyApprovedProposal(
        owner.fs,
        owner.uid,
        c.req.param('proposalId'),
        'human'
      );
      return c.json(result);
    } catch (err) {
      return jsonError(c, err, 409);
    }
  });

  const handleRollbackCheck = async (c: ApiContext): Promise<Response> => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const auditId = c.req.param('auditId') || '';
      const inspection = await inspectAuditRollback(owner.fs, auditId);
      return c.json({
        auditId: inspection.audit.id,
        title: inspection.audit.title,
        result: inspection.audit.result,
        conflictCount: inspection.conflictCount,
        safeCount: inspection.safeCount,
        items: inspection.items,
      });
    } catch (err) {
      return jsonError(c, err, 400);
    }
  };
  app.get('/api/mcp-admin/audit/:auditId/rollback-check', handleRollbackCheck);
  app.post('/api/mcp-admin/audit/:auditId/rollback-check', handleRollbackCheck);

  app.post('/api/mcp-admin/audit/:auditId/rollback', async (c) => {
    try {
      const body = await readOptionalJsonBody(c);
      const owner = await authenticateInteractiveOwnerBrowser(c.req.raw, body);
      const allowPartial = Boolean(body?.allowPartial);
      const result = await executeSafeRollback(
        owner.fs,
        owner.uid,
        c.req.param('auditId'),
        allowPartial
      );
      return c.json(result);
    } catch (err) {
      return jsonError(c, err, 409);
    }
  });

  // Never let unmatched API, OAuth, or well-known routes fall through to SPA index.html
  const notFoundJson = (c: ApiContext) => c.json({ error: 'Not found.' }, 404);
  app.all('/api', notFoundJson);
  app.all('/api/*', notFoundJson);
  app.all('/oauth', notFoundJson);
  app.all('/oauth/*', notFoundJson);
  app.all('/.well-known', notFoundJson);
  app.all('/.well-known/*', notFoundJson);

  return app;
}
