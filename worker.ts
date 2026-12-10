import type { ExecutionContext } from 'hono';
import { createHonoApiApp } from './server/apiApp.ts';
import type { RuntimeEnv } from './server/mcpConfig.ts';

export interface CloudflareWorkerEnv extends RuntimeEnv {
  ASSETS?: {
    fetch(request: Request): Promise<Response>;
  };
}

const apiApp = createHonoApiApp();

export function isBackendRoutePath(pathname: string): boolean {
  return (
    pathname === '/api' ||
    pathname.startsWith('/api/') ||
    pathname === '/oauth' ||
    pathname.startsWith('/oauth/') ||
    pathname === '/.well-known' ||
    pathname.startsWith('/.well-known/')
  );
}

/**
 * Cloudflare Workers + Static Assets production entry point.
 * Serves /api/*, /oauth/*, and /.well-known/* via the exact same Hono app as server.ts,
 * and delegates all frontend assets + SPA routes to Cloudflare Workers Static Assets (env.ASSETS).
 */
export default {
  async fetch(
    request: Request,
    env: CloudflareWorkerEnv,
    ctx?: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);
    if (isBackendRoutePath(url.pathname)) {
      return apiApp.fetch(request, env, ctx);
    }
    if (env?.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }
    return new Response('Static asset binding (ASSETS) is not configured.', { status: 404 });
  },
};
