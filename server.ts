import 'dotenv/config';
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHonoApiApp } from './server/apiApp.ts';

const MAX_ADAPTER_BODY_BYTES = 520 * 1024;

function readRawRequestBody(req: ExpressRequest, maxBytes: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      total += buf.length;
      if (total > maxBytes) {
        req.pause();
        fail(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(new Uint8Array(Buffer.concat(chunks)));
    });
    req.on('error', (err) => fail(err));
  });
}

function buildWebHeaders(req: ExpressRequest): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  if (!headers.has('x-forwarded-for') && !headers.has('cf-connecting-ip') && req.ip) {
    headers.set('x-forwarded-for', req.ip);
  }
  return headers;
}

/**
 * Node.js / AI Studio Express wrapper that forwards all API, OAuth, and well-known
 * requests directly into the shared runtime-agnostic Hono app (`server/apiApp.ts`).
 * Guarantees 100% behavioral parity between AI Studio Node dev and Cloudflare Workers.
 */
export function createApiApp(): express.Express {
  const app = express();
  app.set('trust proxy', 1);

  const honoApp = createHonoApiApp();

  app.use(['/api', '/oauth', '/.well-known'], async (req: ExpressRequest, res: ExpressResponse) => {
    try {
      const protocol = req.protocol || 'http';
      const host = req.get('host') || 'localhost:3000';
      const url = new URL(req.originalUrl, `${protocol}://${host}`).toString();
      const method = req.method.toUpperCase();
      const headers = buildWebHeaders(req);

      let body: Uint8Array | undefined;
      if (method !== 'GET' && method !== 'HEAD') {
        try {
          const raw = await readRawRequestBody(req, MAX_ADAPTER_BODY_BYTES);
          if (raw.byteLength > 0) body = raw;
        } catch (err) {
          if (err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE') {
            res.status(413).json({ error: 'Request body exceeds allowed size limit.' });
            return;
          }
          throw err;
        }
      }

      const webRequest = new Request(url, {
        method,
        headers,
        ...(body ? { body: Buffer.from(body) } : {}),
      });

      const webResponse = await honoApp.fetch(webRequest, {
        MCP_MASTER_KEY: process.env.MCP_MASTER_KEY,
        APP_URL: process.env.APP_URL,
      });

      res.status(webResponse.status);
      const getSetCookie = (webResponse.headers as Headers & { getSetCookie?: () => string[] })
        .getSetCookie;
      const setCookies = typeof getSetCookie === 'function' ? getSetCookie.call(webResponse.headers) : [];
      webResponse.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        res.setHeader(key, value);
      });
      if (setCookies.length > 0) {
        res.setHeader('set-cookie', setCookies);
      }

      if (method === 'HEAD') {
        res.end();
        return;
      }

      const buf = Buffer.from(await webResponse.arrayBuffer());
      res.end(buf);
    } catch (err) {
      if (!res.headersSent) {
        const msg = err instanceof Error && err.message ? err.message : 'Unexpected server error.';
        console.error('[heckmeck-node-adapter-error]', msg);
        res.status(500).json({ error: msg });
      }
    }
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
