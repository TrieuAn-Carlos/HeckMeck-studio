import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AUTHORIZED_MCP_EMAIL,
  SlidingWindowRateLimiter,
  WORKSPACE_ID,
  hasPersistentMasterKey,
  resolvePublicOrigin,
} from './server/mcpConfig.ts';
import { AuthError, invalidateCachedFirebaseToken } from './server/firebaseAuthRest.ts';
import {
  authenticateInteractiveOwnerBrowser,
  authenticateMcpRequest,
  handleAuthServerMetadata,
  handleDynamicClientRegistration,
  handleOAuthAuthorizeComplete,
  handleOAuthAuthorizePage,
  handleOAuthTokenExchange,
  handleProtectedResourceMetadata,
  mintPersonalAccessToken,
  type McpGrantDoc,
  type McpScope,
} from './server/mcpAuth.ts';
import {
  applyApprovedProposal,
  approveProposalByHuman,
  buildProposalPreview,
  executeSafeRollback,
  inspectAuditRollback,
  rejectProposalByHuman,
  type StoredAuditDoc,
  type StoredProposalDoc,
} from './server/mcpChangesets.ts';
import { handleStatelessMcpHttpRequest } from './server/mcpServer.ts';

const mcpLimiter = new SlidingWindowRateLimiter(60, 60_000);
const oauthLimiter = new SlidingWindowRateLimiter(30, 60_000);

function sendError(res: Response, err: unknown, fallbackStatus = 500): void {
  if (err instanceof AuthError) {
    res.status(err.statusCode).json({ error: err.message || 'Authentication failed.' });
    return;
  }
  const msg = err instanceof Error && err.message ? err.message : 'Unexpected server error.';
  console.error('[heckmeck-api-error]', fallbackStatus, msg);
  res.status(fallbackStatus).json({ error: msg });
}

export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  // --- OAuth 2.1 Discovery & Dynamic Client Registration (RFC 9728, 8414, 7591) ---
  app.get('/.well-known/oauth-protected-resource', handleProtectedResourceMetadata);
  app.get('/.well-known/oauth-protected-resource/api/mcp', handleProtectedResourceMetadata);
  app.get('/.well-known/oauth-authorization-server', handleAuthServerMetadata);
  app.get('/.well-known/oauth-authorization-server/api/mcp', handleAuthServerMetadata);
  app.get('/.well-known/openid-configuration', handleAuthServerMetadata);

  app.post('/oauth/register', (req, res) => {
    const rate = oauthLimiter.check(req.ip || 'global');
    if (!rate.allowed) {
      res.status(429).json({ error: 'rate_limit_exceeded', retry_after: rate.retryAfterSec });
      return;
    }
    handleDynamicClientRegistration(req, res).catch((err) => sendError(res, err, 400));
  });

  app.get('/oauth/authorize', (req, res) => {
    handleOAuthAuthorizePage(req, res).catch((err) => sendError(res, err, 400));
  });

  app.post('/oauth/authorize/complete', (req, res) => {
    handleOAuthAuthorizeComplete(req, res).catch((err) => sendError(res, err, 403));
  });

  app.post('/oauth/token', (req, res) => {
    const rate = oauthLimiter.check(req.ip || 'global');
    if (!rate.allowed) {
      res.status(429).json({ error: 'rate_limit_exceeded', retry_after: rate.retryAfterSec });
      return;
    }
    handleOAuthTokenExchange(req, res).catch((err) => sendError(res, err, 400));
  });

  // --- Streamable HTTP Remote MCP Endpoint (/api/mcp) ---
  // Strictly authenticated via OAuth 2.1 Bearer JWT or Scoped PAT — NEVER unauthenticated.
  const handleMcp = async (req: Request, res: Response) => {
    const origin = resolvePublicOrigin(req);
    const rate = mcpLimiter.check(req.ip || 'mcp');
    if (!rate.allowed) {
      res.setHeader('Retry-After', String(rate.retryAfterSec));
      res.status(429).json({
        jsonrpc: '2.0',
        error: { code: -32029, message: 'Rate limit exceeded. Please wait before retrying.' },
        id: null,
      });
      return;
    }

    let ctx;
    try {
      ctx = await authenticateMcpRequest(req);
    } catch (err) {
      const status = err instanceof AuthError ? err.statusCode : 401;
      if (status === 401) {
        res.setHeader(
          'WWW-Authenticate',
          `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`
        );
      }
      res.status(status).json({
        jsonrpc: '2.0',
        error: {
          code: status === 403 ? -32003 : -32001,
          message: err instanceof Error ? err.message : 'Authentication required.',
        },
        id: null,
      });
      return;
    }

    try {
      await handleStatelessMcpHttpRequest(req, res, ctx);
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : 'MCP execution failed.',
          },
          id: null,
        });
      }
    }
  };

  app.post('/api/mcp', handleMcp);
  app.get('/api/mcp', handleMcp);
  app.delete('/api/mcp', handleMcp);

  // --- Owner-Only Interactive Studio Browser Admin API (/api/mcp-admin/*) ---
  // Strictly requires live interactive Firebase ID token from verified trieuan0505@gmail.com + ownerUid.
  // Explicitly rejects MCP OAuth/PAT tokens so AI can NEVER self-approve or manage credentials.

  const handleAdminStatus = async (req: Request, res: Response) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const base = `workspaces/${WORKSPACE_ID}`;
      const [grants, proposals, auditLogs] = await Promise.all([
        owner.fs.listDocs<McpGrantDoc>(`${base}/mcpGrants`, 50),
        owner.fs.listDocs<StoredProposalDoc>(`${base}/mcpProposals`, 50),
        owner.fs.listDocs<StoredAuditDoc>(`${base}/mcpAuditLogs`, 50),
      ]);

      const origin = resolvePublicOrigin(req);
      res.json({
        ownerUid: owner.uid,
        ownerEmail: AUTHORIZED_MCP_EMAIL,
        mcpEndpointUrl: `${origin}/api/mcp`,
        oauthDiscoveryUrl: `${origin}/.well-known/oauth-protected-resource`,
        persistentKeyConfigured: hasPersistentMasterKey(),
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
      sendError(res, err, 403);
    }
  };
  app.get('/api/mcp-admin/status', handleAdminStatus);
  app.post('/api/mcp-admin/status', handleAdminStatus);

  app.post('/api/mcp-admin/grants', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const body = (req.body || {}) as {
        label?: string;
        scopes?: McpScope[];
        firebaseRefreshToken?: string;
      };
      if (!body.firebaseRefreshToken || typeof body.firebaseRefreshToken !== 'string') {
        res.status(400).json({ error: 'Missing owner Firebase refresh token.' });
        return;
      }
      const minted = await mintPersonalAccessToken(owner.fs, {
        ownerUid: owner.uid,
        email: owner.email,
        label: (body.label || 'CLI Personal Access Token').slice(0, 120),
        scopes: Array.isArray(body.scopes) ? body.scopes : ['mcp:read'],
        firebaseRefreshToken: body.firebaseRefreshToken,
      });
      res.status(201).json(minted);
    } catch (err) {
      sendError(res, err, 400);
    }
  });

  app.post('/api/mcp-admin/grants/:grantId/revoke', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const grantId = String(req.params.grantId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(grantId)) {
        res.status(400).json({ error: 'Invalid grantId.' });
        return;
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
      res.json({ revoked: true, grantId });
    } catch (err) {
      sendError(res, err, 400);
    }
  });

  const handleProposalPreview = async (req: Request, res: Response) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const preview = await buildProposalPreview(owner.fs, owner.uid, req.params.proposalId);
      if (!preview) {
        res.status(404).json({ error: 'Proposal not found.' });
        return;
      }
      res.json(preview);
    } catch (err) {
      sendError(res, err, 400);
    }
  };
  app.get('/api/mcp-admin/proposals/:proposalId/preview', handleProposalPreview);
  app.post('/api/mcp-admin/proposals/:proposalId/preview', handleProposalPreview);

  app.post('/api/mcp-admin/proposals/:proposalId/approve', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const reviewedHash =
        typeof req.body?.changesetHash === 'string' ? req.body.changesetHash : undefined;
      const result = await approveProposalByHuman(
        owner.fs,
        owner.uid,
        req.params.proposalId,
        reviewedHash
      );
      res.json(result);
    } catch (err) {
      sendError(res, err, 409);
    }
  });

  app.post('/api/mcp-admin/proposals/:proposalId/reject', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      await rejectProposalByHuman(owner.fs, req.params.proposalId);
      res.json({ status: 'rejected', proposalId: req.params.proposalId });
    } catch (err) {
      sendError(res, err, 400);
    }
  });

  app.post('/api/mcp-admin/proposals/:proposalId/apply', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const result = await applyApprovedProposal(
        owner.fs,
        owner.uid,
        req.params.proposalId,
        'human'
      );
      res.json(result);
    } catch (err) {
      sendError(res, err, 409);
    }
  });

  const handleRollbackCheck = async (req: Request, res: Response) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const inspection = await inspectAuditRollback(owner.fs, req.params.auditId);
      res.json({
        auditId: inspection.audit.id,
        title: inspection.audit.title,
        result: inspection.audit.result,
        conflictCount: inspection.conflictCount,
        safeCount: inspection.safeCount,
        items: inspection.items,
      });
    } catch (err) {
      sendError(res, err, 400);
    }
  };
  app.get('/api/mcp-admin/audit/:auditId/rollback-check', handleRollbackCheck);
  app.post('/api/mcp-admin/audit/:auditId/rollback-check', handleRollbackCheck);

  app.post('/api/mcp-admin/audit/:auditId/rollback', async (req, res) => {
    try {
      const owner = await authenticateInteractiveOwnerBrowser(req);
      const allowPartial = Boolean(req.body?.allowPartial);
      const result = await executeSafeRollback(
        owner.fs,
        owner.uid,
        req.params.auditId,
        allowPartial
      );
      res.json(result);
    } catch (err) {
      sendError(res, err, 409);
    }
  });

  // Never let unmatched API, OAuth, or well-known routes fall through to SPA index.html
  app.use(['/api', '/oauth', '/.well-known'], (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  return app;
}

async function startServer() {
  const app = createApiApp();
  const PORT = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Heckmeck Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

// Only bind port when run directly as entry point (so automated tests can import createApiApp cleanly)
const isMainModule =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  startServer().catch((err) => {
    console.error('Failed to start Heckmeck Studio server:', err);
    process.exit(1);
  });
}
