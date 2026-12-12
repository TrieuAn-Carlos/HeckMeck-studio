import { activityFor } from '../src/lib/activity.ts';
/**
 * Automated Verification Suite for Heckmeck Studio (Phases A–E)
 * Tests security gates, OAuth 2.1 discovery/DCR, MCP WebStandard SDK protocol, read-only enforcement,
 * architecture validation (errors vs advisory warnings), UML layout & manual-position preservation,
 * human-only SHA-256 approval binding, stale-revision protection, audit log hygiene,
 * concurrency-safe rollback, Vietnamese tutorial sandbox isolation,
 * AND dual-runtime parity + conflict guards between Node/AI Studio (`server.ts`) and Cloudflare Workers (`worker.ts`).
 *
 * Uses an in-memory FirestoreRestClient harness so tests NEVER modify live production data.
 */
import assert from 'node:assert/strict';
import type { TutorialContext } from '../src/components/tutorial/tutorialSteps';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { SignJWT } from 'jose';
import { createApiApp } from '../server';
import cloudflareWorker, { type CloudflareWorkerEnv } from '../worker';
import {
  AUTHORIZED_MCP_EMAIL,
  WORKSPACE_ID,
  encryptEnvelope,
  getSigningSecret,
} from '../server/mcpConfig';
import type { AtomicCommitWrite, FirestoreRestClient } from '../server/firebaseAuthRest';
import {
  validateArchitectureSnapshot,
  type LoadedWorkspaceSnapshot,
} from '../server/mcpValidatorAndContext';
import {
  applyApprovedProposal,
  approveProposalByHuman,
  buildProposalPreview,
  createStagedProposal,
  executeSafeRollback,
  inspectAuditRollback,
  updateTimeToken,
} from '../server/mcpChangesets';
import { handleStatelessMcpHttpRequest } from '../server/mcpServer';
import { claimAuthorizationCode, verifyClientIdAndRedirect } from '../server/mcpAuth';

// --- In-Memory FirestoreRestClient Harness (Zero Live DB Side Effects) ---
class InMemoryFirestoreHarness {
  private store = new Map<string, Record<string, unknown>>();
  private seq = 1;

  seed(relPath: string, data: Record<string, unknown>) {
    this.store.set(relPath, {
      ...structuredClone(data),
      _updateTime: `2026-12-09T10:00:${String(this.seq++).padStart(2, '0')}Z`,
    });
  }

  getRaw(relPath: string) {
    return this.store.get(relPath) || null;
  }

  async getDoc<T = Record<string, unknown>>(
    relPath: string
  ): Promise<(T & { id: string; _updateTime?: string }) | null> {
    const found = this.store.get(relPath);
    if (!found) return null;
    const parts = relPath.split('/');
    return {
      id: parts[parts.length - 1],
      ...(structuredClone(found) as T),
    };
  }

  async listDocs<T = Record<string, unknown>>(
    collectionRelPath: string
  ): Promise<(T & { id: string; _updateTime?: string })[]> {
    const prefix = `${collectionRelPath.replace(/\/+$/, '')}/`;
    const out: (T & { id: string; _updateTime?: string })[] = [];
    for (const [k, v] of this.store.entries()) {
      if (!k.startsWith(prefix)) continue;
      const rest = k.slice(prefix.length);
      if (rest.includes('/')) continue; // direct children only
      out.push({ id: rest, ...(structuredClone(v) as T) });
    }
    return out;
  }

  async commitWrites(writes: AtomicCommitWrite[]): Promise<void> {
    const nowIso = new Date().toISOString();
    const nextSnapshot = new Map(this.store);
    for (const w of writes) {
      const existing = nextSnapshot.get(w.path);
      if (w.type === 'create') {
        if (existing) throw new Error(`ALREADY_EXISTS: ${w.path}`);
        const obj: Record<string, unknown> = { ...(w.data || {}) };
        for (const f of w.serverTimestampFields || []) obj[f] = nowIso;
        obj._updateTime = `2026-12-09T10:01:${String(this.seq++).padStart(2, '0')}Z`;
        nextSnapshot.set(w.path, obj);
      } else if (w.type === 'update') {
        if (!existing) throw new Error(`NOT_FOUND: ${w.path}`);
        if (w.expectedUpdateTime && existing._updateTime !== w.expectedUpdateTime) {
          throw new Error(`PRECONDITION_FAILED: ${w.path}`);
        }
        const merged: Record<string, unknown> = { ...existing, ...(w.data || {}) };
        for (const f of w.serverTimestampFields || []) merged[f] = nowIso;
        merged._updateTime = `2026-12-09T10:01:${String(this.seq++).padStart(2, '0')}Z`;
        nextSnapshot.set(w.path, merged);
      } else if (w.type === 'delete') {
        nextSnapshot.delete(w.path);
      }
    }
    this.store = nextSnapshot;
  }
}

function seedBaselineWorkspace(harness: InMemoryFirestoreHarness, ownerUid: string) {
  const base = `workspaces/${WORKSPACE_ID}`;
  harness.seed(base, {
    title: 'Heckmeck Studio',
    ownerUid,
    memberUids: [ownerUid, 'uid_teammate_2'],
    allowedEmails: [AUTHORIZED_MCP_EMAIL],
    inviteCode: 'HECK-TEST-1234',
    seededStarter: true,
  });
  harness.seed(`${base}/members/${ownerUid}`, {
    uid: ownerUid,
    displayName: 'Trieu An',
    roleLabel: 'Workspace Lead',
    color: '#3B82F6',
  });
  harness.seed(`${base}/architectureNodes/arch_pkg_domain`, {
    parentId: '',
    kind: 'package',
    name: 'heckmeck.domain',
    purpose: 'Core domain package',
    responsibilities: [],
    fields: [],
    methods: [],
    dependencyIds: [],
    designNotes: '',
    ownerUid,
    status: 'designed',
    sortOrder: 1,
    archived: false,
    rev: 1,
    createdBy: ownerUid,
    updatedBy: ownerUid,
  });
  harness.seed(`${base}/architectureNodes/arch_cls_grill`, {
    parentId: 'arch_pkg_domain',
    kind: 'class',
    name: 'Grill',
    purpose: 'Manages worm tiles 21..36',
    responsibilities: ['Hold available tiles'],
    fields: ['- tiles: List<WormTile>'],
    methods: ['+ claimTile(total: int): WormTile'],
    dependencyIds: [],
    designNotes: '',
    ownerUid,
    status: 'designed',
    sortOrder: 2,
    archived: false,
    rev: 2,
    createdBy: ownerUid,
    updatedBy: ownerUid,
  });
  harness.seed(`${base}/canvases/cvs_main`, {
    name: 'Core Domain UML',
    folder: 'Class Design',
    archived: false,
    createdBy: ownerUid,
    updatedBy: ownerUid,
  });
  harness.seed(`${base}/canvases/cvs_main/elements/el_grill_manual`, {
    kind: 'uml-class',
    x: 140,
    y: 220,
    width: 240,
    height: 150,
    zIndex: 1,
    groupId: '',
    archEntityId: 'arch_cls_grill',
    title: 'Grill',
    body: '',
    umlFields: ['- tiles: List<WormTile>'],
    umlMethods: ['+ claimTile(total: int): WormTile'],
    pathData: '',
    imageUrl: '',
    style: { fill: '', stroke: '', shapeVariant: '', collapsed: false },
    rev: 3,
    createdBy: ownerUid,
    updatedBy: ownerUid,
  });
}

async function runTests() {
  const results: string[] = [];
  const pass = (name: string) => {
    results.push(`PASS: ${name}`);
    console.log(`PASS: ${name}`);
  };

  // Set deterministic test master key to verify cross-instance / cold-start persistence
  const testMasterKey = 'test-master-key-for-automated-verification-32bytes';
  process.env.MCP_MASTER_KEY = testMasterKey;
  delete process.env.APP_URL;

  // --- TEST 1: HTTP Security & OAuth 2.1 Discovery / DCR (Node Express -> Hono Adapter) ---
  const app = createApiApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const wrongEmailPat = `heck_pat_${encryptEnvelope(
    JSON.stringify({
      v: 1,
      kind: 'pat',
      grantId: 'grt_1',
      uid: 'uid_teammate_2',
      email: 'teammate2@gmail.com',
      scopes: ['mcp:read'],
      fbRefreshToken: 'fake',
    })
  )}`;

  try {
    // 1a. Unauthenticated /api/mcp must return 401 with RFC 9728 WWW-Authenticate challenge
    const unauthRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1 }),
    });
    assert.equal(unauthRes.status, 401);
    const wwwAuth = unauthRes.headers.get('www-authenticate') || '';
    assert(wwwAuth.includes('/.well-known/oauth-protected-resource'), 'Expected RFC 9728 WWW-Authenticate header');
    pass('Unauthenticated /api/mcp returns 401 + RFC 9728 challenge');

    // 1b. OAuth 2.1 Discovery metadata
    const prmRes = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    assert.equal(prmRes.status, 200);
    const prm = (await prmRes.json()) as { resource: string; authorization_servers: string[] };
    assert(prm.resource.endsWith('/api/mcp'));
    const asmRes = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    assert.equal(asmRes.status, 200);
    const asm = (await asmRes.json()) as { code_challenge_methods_supported: string[]; registration_endpoint: string };
    assert(asm.code_challenge_methods_supported.includes('S256'));
    pass('OAuth 2.1 metadata discovery (RFC 9728 + RFC 8414) valid');

    // 1c. Stateless DCR client registration survives fresh server instance (simulated cold start)
    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Codex Test Client',
        redirect_uris: ['http://127.0.0.1:8765/callback'],
      }),
    });
    assert.equal(dcrRes.status, 201);
    const dcr = (await dcrRes.json()) as { client_id: string };
    assert(dcr.client_id.startsWith('dcr_'));
    const authzPageRes = await fetch(
      `${baseUrl}/oauth/authorize?response_type=code&client_id=${encodeURIComponent(dcr.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:8765/callback')}&code_challenge=abc1234567890&code_challenge_method=S256`
    );
    assert.equal(authzPageRes.status, 200);
    assert.equal(authzPageRes.headers.get('cache-control'), 'no-store');
    pass('Stateless RFC 7591 DCR client registration & PKCE S256 authorization page verified');

    // 1d. Form-urlencoded OAuth token endpoint cleanly rejects invalid grant with 400 JSON (never 500)
    const formTokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: 'heck_code_invalid',
        code_verifier: 'verifier123',
      }).toString(),
    });
    assert.equal(formTokenRes.status, 400);
    const formTokenJson = (await formTokenRes.json()) as { error?: string };
    assert.equal(formTokenJson.error, 'invalid_grant');

    // 1e. Tampered PAT, wrong-account PAT, wrong-audience JWT, and MCP PAT on admin route all rejected
    const badPatRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer heck_pat_invalid.tampered.token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 2 }),
    });
    assert.equal(badPatRes.status, 401);

    const wrongEmailRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${wrongEmailPat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 3 }),
    });
    assert.equal(wrongEmailRes.status, 403);

    const wrongAudJwt = await new SignJWT({
      typ: 'mcp-access',
      grantId: 'grt_1',
      email: AUTHORIZED_MCP_EMAIL,
      scope: 'mcp:read',
      ert: encryptEnvelope('fake_rt'),
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('uid_owner')
      .setAudience('https://some-other-server.example/mcp')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(getSigningSecret());
    const wrongAudRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${wrongAudJwt}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 4 }),
    });
    assert.equal(wrongAudRes.status, 401);

    // 1f. AI PAT presented to owner-only approval or status routes (via header OR JSON body) MUST be rejected (403)
    const selfApproveAttempt = await fetch(`${baseUrl}/api/mcp-admin/proposals/prop_1/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${wrongEmailPat}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ changesetHash: 'abc' }),
    });
    assert.equal(selfApproveAttempt.status, 403);

    const bodyPatAdminStatus = await fetch(`${baseUrl}/api/mcp-admin/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firebaseIdToken: wrongEmailPat }),
    });
    assert.equal(bodyPatAdminStatus.status, 403);
    const bodyPatJson = (await bodyPatAdminStatus.json()) as { error?: string };
    assert(typeof bodyPatJson.error === 'string' && bodyPatJson.error.length > 0);
    pass('Invalid/tampered tokens (401), non-owner email (403), wrong RFC 8707 audience (401), form-urlencoded OAuth rejection (400), and AI self-approval/status via PAT (403) rejected');

    // --- TEST 2: Dual-Runtime Parity (Node Express Adapter vs. Cloudflare Worker `worker.ts`) ---
    const workerOrigin = 'https://heckmeck-studio.example.workers.dev';
    const workerEnv: CloudflareWorkerEnv = {
      MCP_MASTER_KEY: testMasterKey,
      APP_URL: workerOrigin,
      ASSETS: {
        fetch: async (req: Request) =>
          new Response(`<html>SPA:${new URL(req.url).pathname}</html>`, {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
      },
    };

    const wf = (relPath: string, init?: RequestInit) =>
      cloudflareWorker.fetch(new Request(`${workerOrigin}${relPath}`, init), workerEnv);

    // 2a. Discovery parity & Cloudflare Worker env.APP_URL propagation
    const wPrmRes = await wf('/.well-known/oauth-protected-resource');
    assert.equal(wPrmRes.status, 200);
    const wPrm = (await wPrmRes.json()) as { resource: string; authorization_servers: string[] };
    assert.equal(wPrm.resource, `${workerOrigin}/api/mcp`);
    assert.deepEqual(wPrm.authorization_servers, [workerOrigin]);

    const wAsmRes = await wf('/.well-known/oauth-authorization-server');
    assert.equal(wAsmRes.status, 200);
    const wAsm = (await wAsmRes.json()) as { issuer: string; token_endpoint: string };
    assert.equal(wAsm.issuer, workerOrigin);
    assert.equal(wAsm.token_endpoint, `${workerOrigin}/oauth/token`);

    // 2b. Unauthenticated /api/mcp on Cloudflare Worker returns exact 401 + RFC 9728 header
    const wUnauth = await wf('/api/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'initialize', id: 1 }),
    });
    assert.equal(wUnauth.status, 401);
    assert.equal(
      wUnauth.headers.get('www-authenticate'),
      `Bearer resource_metadata="${workerOrigin}/.well-known/oauth-protected-resource"`
    );

    // 2c. DCR + Authorize + PAT rejection parity on Cloudflare Worker
    const wDcrRes = await wf('/oauth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_name: 'Claude Code CLI',
        redirect_uris: ['http://127.0.0.1:54321/callback'],
      }),
    });
    assert.equal(wDcrRes.status, 201);
    const wDcr = (await wDcrRes.json()) as { client_id: string };
    assert(wDcr.client_id.startsWith('dcr_'));

    const wAuthzRes = await wf(
      `/oauth/authorize?response_type=code&client_id=${encodeURIComponent(wDcr.client_id)}&redirect_uri=${encodeURIComponent('http://127.0.0.1:54321/callback')}&code_challenge=xyz1234567890&code_challenge_method=S256`
    );
    assert.equal(wAuthzRes.status, 200);
    assert.equal(wAuthzRes.headers.get('cache-control'), 'no-store');

    const wAdminPat = await wf('/api/mcp-admin/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firebaseIdToken: wrongEmailPat }),
    });
    assert.equal(wAdminPat.status, 403);

    // 2d. Unmatched backend paths NEVER fall through to SPA HTML on either Node or Cloudflare Worker
    const [node404, worker404, workerWellKnown404] = await Promise.all([
      fetch(`${baseUrl}/api/non-existent-route`),
      wf('/api/non-existent-route'),
      wf('/.well-known/does-not-exist'),
    ]);
    assert.equal(node404.status, 404);
    assert.equal(worker404.status, 404);
    assert.equal(workerWellKnown404.status, 404);
    assert.deepEqual(await node404.json(), { error: 'Not found.' });
    assert.deepEqual(await worker404.json(), { error: 'Not found.' });

    // 2e. Frontend SPA path delegates cleanly to env.ASSETS on Cloudflare Worker
    const wSpaRes = await wf('/rooms/architecture');
    assert.equal(wSpaRes.status, 200);
    assert((await wSpaRes.text()).includes('SPA:/rooms/architecture'));

    pass('Dual-runtime parity verified: Node/AI Studio adapter and Cloudflare Worker return identical OAuth, MCP auth, 404 JSON, and SPA routing');
  } finally {
    server.close();
  }

  // --- TEST 3: Official MCP SDK WebStandard Streamable HTTP Protocol + Read-Only Enforcement ---
  const ownerUid = 'uid_owner_trieuan';
  const harness = new InMemoryFirestoreHarness();
  seedBaselineWorkspace(harness, ownerUid);
  const fsClient = harness as unknown as FirestoreRestClient;

  const roCtx = {
    ownerUid,
    email: AUTHORIZED_MCP_EMAIL,
    grantId: 'grt_ro',
    scopes: new Set<'mcp:read' | 'mcp:propose'>(['mcp:read']),
    authKind: 'pat' as const,
    fs: fsClient,
    firebaseIdToken: 'mock_token',
  };

  const rpc = async (method: string, params: Record<string, unknown>, id: number) => {
    const req = new Request('https://heckmeck-studio.example.workers.dev/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const res = await handleStatelessMcpHttpRequest(req, roCtx);
    assert.equal(res.status, 200);
    const text = await res.text();
    if (text.trim().startsWith('event:') || text.includes('data:')) {
      const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
      return JSON.parse((dataLine || 'data:{}').slice(5).trim());
    }
    return JSON.parse(text);
  };

  const init = await rpc(
    'initialize',
    {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'verify-suite', version: '1.0.0' },
    },
    1
  );
  assert(init.result?.serverInfo?.name === 'heckmeck-studio-mcp');

  const toolsResp = await rpc('tools/list', {}, 2);
  const toolNames: string[] = (toolsResp.result?.tools || []).map((t: { name: string }) => t.name);
  assert(toolNames.includes('get_project_context'));
  assert(toolNames.includes('get_entity_context'));
  assert(toolNames.includes('validate_architecture'));
  assert(toolNames.includes('propose_changes'));
  assert(!toolNames.some((n) => n.includes('approve') || n.includes('delete') || n.includes('reset')));

  const ctxResp = await rpc('tools/call', { name: 'get_project_context', arguments: {} }, 3);
  const ctxJson = JSON.parse(ctxResp.result.content[0].text);
  assert.equal(ctxJson.counts.architectureNodes, 2);

  // Read-only token MUST NOT be allowed to propose changes
  const roWriteResp = await rpc(
    'tools/call',
    {
      name: 'propose_changes',
      arguments: {
        title: 'Should fail',
        operations: [{ op: 'create_canvas', name: 'Nope' }],
      },
    },
    4
  );
  assert.equal(roWriteResp.result.isError, true);
  assert(roWriteResp.result.content[0].text.includes('INSUFFICIENT_SCOPE'));

  // Malformed tool input MUST be rejected
  const badInputResp = await rpc(
    'tools/call',
    {
      name: 'get_entity_context',
      arguments: {},
    },
    5
  );
  assert.equal(badInputResp.result.isError, true);

  // Stateless GET /api/mcp returns clean 405 JSON instead of hanging Worker SSE stream
  const getMcpRes = await handleStatelessMcpHttpRequest(
    new Request('https://heckmeck-studio.example.workers.dev/api/mcp', { method: 'GET' }),
    roCtx
  );
  assert.equal(getMcpRes.status, 405);
  assert.equal(getMcpRes.headers.get('allow'), 'POST, DELETE');
  pass('Official MCP SDK WebStandard Streamable HTTP handshake, tool list, read-only enforcement, malformed input rejection, and stateless GET 405 passed');

  // --- TEST 3b: Context budget, strict input, and reference checks ---
  const isolated = new InMemoryFirestoreHarness();
  seedBaselineWorkspace(isolated, ownerUid);
  const longText = 'Rule text. '.repeat(1800);
  for (let i = 0; i < 40; i++) {
    isolated.seed(`workspaces/${WORKSPACE_ID}/notebookPages/nb_${i}`, {
      folder: 'ADR', title: `Note ${i}`, kind: 'adr', content: longText,
      embeddedCanvasIds: [], linkedArchIds: [], archived: false, rev: 1,
    });
  }
  const rwCtx = {
    ...roCtx,
    scopes: new Set<'mcp:read' | 'mcp:propose'>(['mcp:read', 'mcp:propose']),
    fs: isolated as unknown as FirestoreRestClient,
  };
  const callTool = async (name: string, args: Record<string, unknown>) => {
    const res = await handleStatelessMcpHttpRequest(
      new Request('https://heckmeck-studio.example.workers.dev/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
      }),
      rwCtx
    );
    const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
    return { isError: result.isError === true, text: result.content[0].text };
  };

  const log = 'workspaces/' + WORKSPACE_ID + '/activity';
  assert(toolNames.includes('list_activity'));
  assert.equal(JSON.parse((await callTool('list_activity', {})).text).count, 0);
  isolated.seed(log + '/a', {
    ...activityFor('architectureNodes/arch_cls_grill', { name: 'Grill', rev: 3 }, { methods: ['private code'] }, 'u1', 'Minh', 'update'),
    at: '2026-12-11T14:23:00Z',
  });
  const context = JSON.parse((await callTool('get_entity_context', { archEntityId: 'arch_cls_grill' })).text);
  assert.match(context.recentActivity[0], /Grill r4 methods/);
  isolated.seed(log + '/b', {
    ...activityFor('workItems/w1', { title: 'Review UML', status: 'review', rev: 6 }, { status: 'done' }, 'u1', 'Minh', 'update'),
    at: '2026-12-11T13:15:00Z',
  });
  const digest = await callTool('list_activity', { person: 'Minh' });
  const details = await callTool('list_activity', { person: 'u1', mode: 'detail' });
  assert.match(digest.text, /1 task → done/);
  assert.match(details.text, /status=review→done/);
  assert(!details.text.includes('private code'));
  assert.equal(JSON.parse((await callTool('list_activity', { action: 'edit', mode: 'day' })).text).count, 1);
  assert.equal(JSON.parse((await callTool('list_activity', { person: 'other' })).text).count, 0);
  assert((await callTool('list_activity', { cursor: 'invalid' })).isError);
  assert((await callTool('list_activity', { limti: 50 })).isError);
  assert((await callTool('list_activity', { limit: 51 })).isError);
  console.log('Activity fixtures', digest.text, details.text);
  const notesList = await callTool('list_notebook_pages', { limit: 100 });
  assert(!notesList.isError && notesList.text.length < 30_000, 'Lists must stay within the context budget');
  let readBack = '';
  let offset: number | null = 0;
  while (offset !== null) {
    const part = JSON.parse((await callTool('get_document', { type: 'notebook', id: 'nb_1', offset })).text);
    readBack += part.content;
    offset = part.nextOffset;
  }
  assert.equal(readBack, longText, 'Paged get_document must reassemble the exact document');
  assert((await callTool('get_document', { type: 'notebook', id: '../members/x' })).isError);
  assert((await callTool('get_project_context', { detial: 'full' })).isError, 'Unknown arguments must be rejected');

  const proposalsBefore = JSON.parse((await callTool('list_proposals', {})).text).proposals.length;
  const badRefs = await callTool('propose_changes', {
    title: 'Broken refs',
    operations: [
      { op: 'create_canvas_element', tempKey: 'dup', canvasId: 'cvs_main', kind: 'sticky', title: 'A' },
      { op: 'create_canvas_element', tempKey: 'dup', canvasId: 'cvs_missing', kind: 'sticky', title: 'B' },
      { op: 'create_work_item', title: 'T', linkedArchIds: ['$ref:typo'], ownerUid: 'uid_stranger' },
      { op: 'update_architecture_node', id: 'arch_cls_grill', patch: { name: 'G1' } },
      { op: 'update_architecture_node', id: 'arch_cls_grill', patch: { name: 'G2' } },
    ],
  });
  assert(badRefs.isError);
  for (const expected of ['duplicate tempKey', 'cvs_missing', '$ref:typo', 'uid_stranger', 'already updated by op[3]']) {
    assert(badRefs.text.includes(expected), `Expected "${expected}" in: ${badRefs.text}`);
  }
  assert.equal(
    JSON.parse((await callTool('list_proposals', {})).text).proposals.length,
    proposalsBefore,
    'An invalid changeset must not be stored'
  );
  const clearing = await callTool('propose_changes', {
    title: 'Clear methods',
    operations: [{ op: 'update_architecture_node', id: 'arch_cls_grill', patch: { methods: [] } }],
  });
  const clearingPreview = JSON.parse(
    (await callTool('preview_changes', { proposalId: JSON.parse(clearing.text).proposalId })).text
  );
  assert.deepEqual(clearingPreview.diffs.items[0].after, { methods: [] }, 'Preview must show cleared fields');
  pass('MCP context budget, paged document reads, strict input, and reference checks before staging passed');

  // --- TEST 3c: OAuth client impersonation and authorization code replay ---
  assert.equal(
    await verifyClientIdAndRedirect('https://claude.ai/oauth/client', 'https://attacker.example/cb'),
    null,
    'Unverified URL client_ids must be rejected'
  );
  isolated.seed(`workspaces/${WORKSPACE_ID}/mcpGrants/grt_once`, { ownerUid, revoked: false, scopes: ['mcp:read'] });
  const claim = () =>
    claimAuthorizationCode(
      { grantId: 'grt_once', uid: ownerUid, fbRefreshToken: 'mock' },
      () => isolated as unknown as FirestoreRestClient,
      async () => ({ uid: ownerUid, email: AUTHORIZED_MCP_EMAIL, emailVerified: true, idToken: 'mock' })
    );
  const claims = await Promise.all([claim(), claim()]);
  assert.equal(claims.filter((c) => c === null).length, 1, 'Concurrent redemptions must yield exactly one success');
  assert.notEqual(await claim(), null, 'A used authorization code must be rejected');
  pass('OAuth rejects unverified URL client_ids and replayed authorization codes');

  // --- TEST 4: Deterministic Architecture Validation (Errors vs Advisory Warnings) ---
  const valSnap: LoadedWorkspaceSnapshot = {
    workspace: { id: WORKSPACE_ID, title: 'Heckmeck Studio', ownerUid, memberUids: [ownerUid] },
    members: [],
    canvases: [{ id: 'c1', name: 'Draft', folder: 'Class Design', archived: false, createdBy: ownerUid, updatedBy: ownerUid }],
    canvasContents: new Map([
      [
        'c1',
        {
          elements: [
            {
              id: 'e_draft',
              kind: 'uml-class',
              x: 0,
              y: 0,
              width: 200,
              height: 120,
              zIndex: 1,
              groupId: '',
              archEntityId: '',
              title: 'DraftHelper',
              body: '',
              umlFields: [],
              umlMethods: [],
              pathData: '',
              imageUrl: '',
              style: {},
              rev: 1,
              createdBy: ownerUid,
              updatedBy: ownerUid,
            },
          ],
          edges: [],
        },
      ],
    ]),
    archNodes: [
      {
        id: 'a1',
        parentId: '',
        kind: 'class',
        name: 'A',
        purpose: '',
        responsibilities: [],
        fields: [],
        methods: [],
        dependencyIds: ['a2'],
        designNotes: '',
        ownerUid,
        status: 'draft',
        sortOrder: 1,
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      },
      {
        id: 'a2',
        parentId: '',
        kind: 'class',
        name: 'B',
        purpose: '',
        responsibilities: [],
        fields: [],
        methods: [],
        dependencyIds: ['a1', 'missing_ref'],
        designNotes: '',
        ownerUid,
        status: 'draft',
        sortOrder: 2,
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      },
    ],
    gameDocs: [],
    workItems: [],
    notebookPages: [],
  };
  const valReport = validateArchitectureSnapshot(valSnap);
  assert(valReport.confirmedErrors.some((e) => e.code === 'BROKEN_DEPENDENCY_REF'));
  assert(!valReport.confirmedErrors.some((e) => e.code === 'UNLINKED_DRAFT_UML'));
  assert(!valReport.confirmedErrors.some((e) => e.code === 'CIRCULAR_DEPENDENCY'));
  assert(valReport.advisoryWarnings.some((w) => w.code === 'UNLINKED_DRAFT_UML'));
  assert(valReport.advisoryWarnings.some((w) => w.code === 'CIRCULAR_DEPENDENCY'));
  assert(valReport.disclaimer.includes('NOT Java compilation'));
  pass('Architecture validator distinguishes confirmed errors from advisory warnings (unlinked drafts & cycles)');

  // --- TEST 5: Batch Changeset, Auto-Layout, Manual Position Preservation, Human Approval, Stale Revision & Safe Rollback ---
  const batchProp = await createStagedProposal(fsClient, ownerUid, {
    title: 'Add DicePool & link to existing Core Domain UML',
    summary: 'Creates DicePool class, links UML box on existing diagram without moving Grill, updates Grill, adds work item & note.',
    operations: [
      {
        op: 'create_architecture_node',
        tempKey: 'dice_arch',
        parentId: 'arch_pkg_domain',
        kind: 'class',
        name: 'DicePool',
        purpose: 'Manages 8 Heckmeck dice and locked faces',
        fields: ['- activeDice: List<DieFace>', '- lockedFaces: Set<DieFace>'],
        methods: ['+ rollRemaining(): List<DieFace>', '+ currentSum(): int'],
        status: 'designed',
      },
      {
        op: 'update_architecture_node',
        id: 'arch_cls_grill',
        expectedRev: 2,
        patch: {
          dependencyIds: ['$ref:dice_arch'],
        },
      },
      {
        op: 'create_canvas_element',
        tempKey: 'dice_box',
        canvasId: 'cvs_main',
        kind: 'uml-class',
        title: 'DicePool',
        archEntityId: '$ref:dice_arch',
        umlFields: ['- activeDice: List<DieFace>'],
        umlMethods: ['+ rollRemaining(): List<DieFace>'],
      },
      {
        op: 'create_canvas_edge',
        canvasId: 'cvs_main',
        sourceId: 'el_grill_manual',
        targetId: '$ref:dice_box',
        relationType: 'association',
        label: 'validates total',
      },
      {
        op: 'create_work_item',
        title: 'Implement DicePool rolling logic',
        linkedArchIds: ['$ref:dice_arch'],
      },
      {
        op: 'create_notebook_page',
        title: 'DicePool Probability Notes',
        kind: 'calculation',
        content: 'Expected value of one Heckmeck die is $20/6$.',
        linkedArchIds: ['$ref:dice_arch'],
      },
    ],
  });

  const mainVisual = batchProp.preview.visualCanvases.find((v) => v.canvasId === 'cvs_main');
  assert(mainVisual, 'Expected visual canvas diff for cvs_main');
  const grillAfter = mainVisual.afterElements.find((e) => e.id === 'el_grill_manual');
  const diceAfter = mainVisual.afterElements.find((e) => e.title === 'DicePool');
  assert(grillAfter && grillAfter.x === 140 && grillAfter.y === 220, 'Existing manual coordinates MUST NOT be rearranged');
  assert(diceAfter && diceAfter.x >= 140 + 240, 'New UML box must be auto-placed in open whitespace without overlapping existing element');
  assert.equal(mainVisual.afterEdges.length, 1);

  await assert.rejects(
    () => applyApprovedProposal(fsClient, ownerUid, batchProp.proposalId, 'mcp'),
    /APPROVAL_REQUIRED/
  );

  await approveProposalByHuman(fsClient, ownerUid, batchProp.proposalId, batchProp.changesetHash);
  const staleProbe = `workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`;
  const staleProbeRaw = harness.getRaw(staleProbe)!;
  harness.seed(staleProbe, { ...staleProbeRaw, rev: 99 });
  assert.equal(
    (await buildProposalPreview(fsClient, ownerUid, batchProp.proposalId))?.staleConflicts.length,
    1,
    'Real conflicts must still be reported before applying'
  );
  harness.seed(staleProbe, staleProbeRaw);

  const grillRaw = harness.getRaw(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`)!;
  harness.seed(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`, {
    ...grillRaw,
    rev: 3,
    purpose: 'Teammate edited Grill concurrently',
  });
  await assert.rejects(
    () => applyApprovedProposal(fsClient, ownerUid, batchProp.proposalId, 'mcp'),
    /STALE_REVISION/
  );
  pass('Batch changeset preserved manual coordinates, blocked unapproved apply, and rejected stale revision on concurrent teammate edit');

  const prop2 = await createStagedProposal(fsClient, ownerUid, {
    title: 'Fresh DicePool batch after rev 3',
    operations: [
      {
        op: 'create_architecture_node',
        tempKey: 'dice2',
        parentId: 'arch_pkg_domain',
        kind: 'class',
        name: 'DicePool',
        status: 'designed',
      },
      {
        op: 'update_architecture_node',
        id: 'arch_cls_grill',
        expectedRev: 3,
        patch: { dependencyIds: ['$ref:dice2'] },
      },
    ],
  });
  await approveProposalByHuman(fsClient, ownerUid, prop2.proposalId, prop2.changesetHash);
  const applied = await applyApprovedProposal(fsClient, ownerUid, prop2.proposalId, 'mcp');
  assert.equal(applied.appliedCount, 2);
  const appliedEvents = await harness.listDocs(log);
  assert.equal(appliedEvents.length, 2);
  assert(appliedEvents.every(e => e.proposalId === prop2.proposalId && e.action === 'apply' && !('before' in e)));

  const appliedPreview = await buildProposalPreview(fsClient, ownerUid, prop2.proposalId);
  assert(appliedPreview && appliedPreview.status === 'applied' && !appliedPreview.canApply);
  assert.deepEqual(appliedPreview.staleConflicts, [], 'Applied proposals must not report their own edits as conflicts');
  assert(!appliedPreview.postApplyValidation.confirmedErrors.some((e) => e.code === 'DUPLICATE_DEFINITION'));
  assert.deepEqual(appliedPreview.diffs[1].before, { dependencyIds: [] }, 'Before must be the value prior to applying');

  const auditDoc = await harness.getDoc<Record<string, unknown>>(
    `workspaces/${WORKSPACE_ID}/mcpAuditLogs/${applied.auditId}`
  );
  assert(auditDoc);
  const auditJsonStr = JSON.stringify(auditDoc);
  assert(!auditJsonStr.includes('heck_pat_') && !auditJsonStr.includes('refresh_token'));

  const grillPost = harness.getRaw(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`)!;
  assert.equal(grillPost.rev, 4);
  harness.seed(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`, {
    ...grillPost,
    rev: 5,
    purpose: 'Teammate newer edit that rollback must preserve!',
  });

  const rbCheck = await inspectAuditRollback(fsClient, applied.auditId);
  assert.equal(rbCheck.conflictCount, 1);
  assert.equal(rbCheck.safeCount, 1);
  await assert.rejects(
    () => executeSafeRollback(fsClient, ownerUid, applied.auditId, false),
    /CONCURRENT_EDIT_CONFLICT/
  );

  const rbRes = await executeSafeRollback(fsClient, ownerUid, applied.auditId, true);
  assert.equal(rbRes.result, 'partial_rollback');
  assert.equal((await harness.listDocs(log)).filter(e => e.action === 'rollback').length, 1);
  assert.equal(rbRes.rolledBackCount, 1);
  const grillAfterRollback = harness.getRaw(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`)!;
  assert.equal(grillAfterRollback.rev, 5);
  assert.equal(grillAfterRollback.purpose, 'Teammate newer edit that rollback must preserve!');
  pass('Atomic apply, secret-free audit log, and concurrency-safe rollback preserving teammate edits passed');

  // Canvas metadata has no rev: its updateTime is the version token. An approved rename must not
  // overwrite a teammate's rename made after approval.
  assert.equal(
    updateTimeToken('2026-12-09T10:00:05.123456789Z'),
    Date.parse('2026-12-09T10:00:00Z') * 1000 + 5_123_456,
    'updateTime token must keep microsecond precision'
  );
  assert.equal(updateTimeToken('2026-12-09T10:00:05Z'), Date.parse('2026-12-09T10:00:05Z') * 1000);
  const cvsPath = `workspaces/${WORKSPACE_ID}/canvases/cvs_main`;
  const renameProp = await createStagedProposal(fsClient, ownerUid, {
    title: 'Rename main canvas',
    operations: [{ op: 'update_canvas_meta', canvasId: 'cvs_main', patch: { name: 'Domain Model' } }],
  });
  await approveProposalByHuman(fsClient, ownerUid, renameProp.proposalId, renameProp.changesetHash);
  const { _updateTime: _cvsTime, ...cvsData } = harness.getRaw(cvsPath)! as Record<string, unknown>;
  void _cvsTime;
  harness.seed(cvsPath, { ...cvsData, name: 'Teammate Rename' });
  await assert.rejects(
    () => applyApprovedProposal(fsClient, ownerUid, renameProp.proposalId, 'mcp'),
    /STALE_REVISION/
  );
  assert.equal(harness.getRaw(cvsPath)!.name, 'Teammate Rename', 'Teammate rename must survive');
  const renameProp2 = await createStagedProposal(fsClient, ownerUid, {
    title: 'Rename main canvas again',
    operations: [{ op: 'update_canvas_meta', canvasId: 'cvs_main', patch: { name: 'Domain Model' } }],
  });
  await approveProposalByHuman(fsClient, ownerUid, renameProp2.proposalId, renameProp2.changesetHash);
  await applyApprovedProposal(fsClient, ownerUid, renameProp2.proposalId, 'mcp');
  assert.equal(harness.getRaw(cvsPath)!.name, 'Domain Model', 'Uncontested canvas rename must apply');
  pass('Canvas metadata proposals detect teammate edits made after approval (updateTime token)');

  // --- TEST 6: Cloudflare Workers Compatibility & AI Studio Non-Conflict Guard ---
  const workerBundleFiles = [
    'worker.ts',
    'server/apiApp.ts',
    'server/mcpConfig.ts',
    'server/mcpAuth.ts',
    'server/mcpServer.ts',
    'server/firebaseAuthRest.ts',
    'server/mcpChangesets.ts',
    'server/mcpValidatorAndContext.ts',
    'server/mcpLayoutEngine.ts',
  ];
  const forbiddenInWorker = [
    /from\s+['"]node:fs['"]/,
    /from\s+['"]node:http['"]/,
    /from\s+['"]node:https['"]/,
    /from\s+['"]node:net['"]/,
    /from\s+['"]express['"]/,
    /from\s+['"]dotenv/,
    /from\s+['"]vite['"]/,
    /from\s+['"]firebase-admin/,
  ];
  for (const relFile of workerBundleFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relFile), 'utf8');
    for (const pattern of forbiddenInWorker) {
      assert(
        !pattern.test(src),
        `${relFile} contains forbidden Node-only import (${pattern}) that breaks Cloudflare Workers`
      );
    }
  }

  const wranglerSrc = fs.readFileSync(path.resolve(process.cwd(), 'wrangler.jsonc'), 'utf8');
  assert(wranglerSrc.includes('"main": "worker.ts"'), 'wrangler.jsonc must point main to worker.ts');
  assert(wranglerSrc.includes('nodejs_compat'), 'wrangler.jsonc must enable nodejs_compat');
  assert(wranglerSrc.includes('single-page-application'), 'wrangler.jsonc must configure SPA asset handling');
  assert(wranglerSrc.includes('/api/*') && wranglerSrc.includes('/.well-known/*'), 'wrangler.jsonc must run worker first for API/OAuth/MCP routes');

  const pkgJson = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'package.json'), 'utf8')) as {
    scripts: Record<string, string>;
  };
  assert(pkgJson.scripts.dev.includes('server.ts'), 'AI Studio dev script must remain wired to server.ts');
  assert(pkgJson.scripts.start.includes('server.ts'), 'Node start script must remain wired to server.ts');
  assert(pkgJson.scripts.build.includes('vite build'), 'Build script must produce dist/ via vite build');
  pass('Cloudflare Worker runtime compatibility & AI Studio non-conflict guard passed (zero Node-only leaks)');

  // --- TEST 7: In-App Vietnamese Tutorial Practice Mode Isolation Audit ---
  const tutorialFiles = [
    'src/components/tutorial/tutorialSteps.ts',
    'src/components/tutorial/tutorialMeta.ts',
    'src/components/tutorial/useTutorialTarget.ts',
    'src/components/tutorial/TutorialTransitionCard.tsx',
    'src/components/tutorial/GameTutorialOverlay.tsx',
    'src/lib/tutorialSandboxStore.ts',
    'src/lib/practiceProject.ts',
  ];
  for (const relFile of tutorialFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relFile), 'utf8');
    assert(
      !/from ['"].*firebase|from ['"].*workspaceService/i.test(src),
      `${relFile} MUST NOT import Firebase or workspaceService`
    );
    assert(!/\bMCP\b|\bAI\b/i.test(src), `${relFile} MUST NOT mention AI or MCP`);
  }
  const stepsModule = await import('../src/components/tutorial/tutorialSteps');
  const store = await import('../src/lib/tutorialSandboxStore');
  const { TUTORIAL_STEPS } = stepsModule;
  assert.equal(stepsModule.countUnfinishedSkipped(new Set(['canvas-create', 'canvas-connect', 'to-architecture']), new Set(['canvas-connect'])), 1);
  assert.equal(new Set(TUTORIAL_STEPS.map((step) => step.id)).size, TUTORIAL_STEPS.length);
  assert.equal(TUTORIAL_STEPS.filter((step) => step.kind === 'action' || step.kind === 'look').length, 12);
  assert.deepEqual(new Set(TUTORIAL_STEPS.filter((step) => step.kind === 'action' || step.kind === 'look').map((step) => step.chapter)), new Set(['canvas', 'architecture', 'game-design', 'work', 'notebook', 'tips']));
  const roomTransitions = ['to-architecture', 'to-game-design', 'to-work', 'to-notebook'];
  assert.equal(TUTORIAL_STEPS.filter((step) => step.kind === 'transition').length, 4);
  assert.deepEqual(TUTORIAL_STEPS.filter((step) => step.kind === 'transition').map((step) => step.id), roomTransitions);
  for (let i = 1; i < TUTORIAL_STEPS.length; i++) {
    const before = TUTORIAL_STEPS[i - 1];
    const after = TUTORIAL_STEPS[i];
    if (before.room !== after.room && before.id !== 'arch-sync') {
      assert(after.kind === 'transition' || before.kind === 'transition', `Room change at ${after.id} needs a transition`);
    }
  }
  const hookSources = [
    'src/App.tsx',
    ...fs.readdirSync('src/components', { recursive: true }).filter((name) => typeof name === 'string' && /\.tsx?$/.test(name) && !name.startsWith('tutorial/')).map((name) => `src/components/${name}`),
  ].map((file) => fs.readFileSync(file, 'utf8')).join('\n');
  const stepSource = fs.readFileSync('src/components/tutorial/tutorialSteps.ts', 'utf8');
  for (const [, hook] of stepSource.matchAll(/target\('([^']+)'\)/g)) {
    assert(hookSources.includes(`"${hook}"`) || hookSources.includes(`'${hook}'`), `Missing tour hook ${hook}`);
  }
  assert(hookSources.includes('data-tour-element={el.id}'));
  const fakeProbe = { has: () => false, attr: (_selector: string, name: string) => name === 'textContent' ? 'Board' : null };
  for (const step of TUTORIAL_STEPS) {
    if (step.kind !== 'action') continue;
    store.startTutorialSandbox('test_user', 'Bạn');
    store.prepareTutorialStep(step.id);
    const baseline = { ...store.getTutorialSandboxState()! };
    const context: TutorialContext = {
      sandbox: store.getTutorialSandboxState()!, baseline, activeRoom: step.room,
      activeCanvasId: store.TUTORIAL_CANVAS_ID, commandOpen: false, paletteWasOpened: false,
      completed: new Set(), probe: fakeProbe,
    };
    assert.equal(step.isDone?.(context), false, `${step.id} must start unfinished`);
    const uid = context.sandbox.uid;
    switch (step.id) {
      case 'canvas-create': {
        const sample = context.sandbox.elementsByCanvas[store.TUTORIAL_CANVAS_ID][0];
        store.tutorialSandboxApi.createCanvasElement(uid, store.TUTORIAL_CANVAS_ID, { ...sample, id: 'tut_el_test_new', archEntityId: '' });
        break;
      }
      case 'canvas-connect':
        store.tutorialSandboxApi.createCanvasEdge(uid, store.TUTORIAL_CANVAS_ID, {
          id: 'tut_edge_test', sourceId: 'tut_el_diceroller', targetId: 'tut_el_new_class',
          sourceAnchor: 'right', targetAnchor: 'left', relationType: 'association', routing: 'orthogonal',
          label: '', sourceMultiplicity: '', targetMultiplicity: '', rev: 1,
        });
        break;
      case 'canvas-link':
        store.tutorialSandboxApi.updateCanvasElement(uid, store.TUTORIAL_CANVAS_ID, 'tut_el_new_class', { archEntityId: store.TUTORIAL_ARCH_TURN_ID });
        break;
      case 'arch-edit': {
        const id = store.resolveArchFocus(context.sandbox);
        store.tutorialSandboxApi.updateArchitectureNode(uid, id, { methods: ['+ resetTurn(): void'] });
        break;
      }
      case 'arch-sync': context.activeRoom = 'canvas'; break;
      case 'gdd-status': store.tutorialSandboxApi.updateGameDesignDoc(uid, 'tut_gdd_rules', { decisionStatus: 'confirmed' }); break;
      case 'work-status': store.tutorialSandboxApi.updateWorkItem(uid, store.TUTORIAL_WORK_MINE_ID, { status: 'in-progress' }); break;
      case 'work-views': context.probe = { ...fakeProbe, attr: (_selector: string, name: string) => name === 'textContent' ? 'Dependencies' : null }; break;
      case 'note-create':
        store.tutorialSandboxApi.createNotebookPage(uid, { folder: 'Design Discussions', title: 'Test', kind: 'note', content: '', embeddedCanvasIds: [], linkedArchIds: [] });
        break;
      case 'note-write': store.tutorialSandboxApi.updateNotebookPage(uid, 'tut_note_1', { content: 'Test content' }); break;
      case 'palette': context.paletteWasOpened = true; break;
    }
    context.sandbox = store.getTutorialSandboxState()!;
    assert.equal(step.isDone?.(context), true, `${step.id} must complete after its action`);
    store.stopTutorialSandbox();
  }
  for (const [stepId, field, id] of [
    ['canvas-create', 'canvases', store.TUTORIAL_CANVAS_ID],
    ['arch-edit', 'archNodes', store.TUTORIAL_ARCH_DICE_ID],
    ['gdd-status', 'gameDocs', 'tut_gdd_rules'],
    ['work-status', 'workItems', store.TUTORIAL_WORK_MINE_ID],
    ['note-write', 'notebookPages', 'tut_note_1'],
  ] as const) {
    store.startTutorialSandbox('test_user', 'Bạn');
    const state = store.getTutorialSandboxState()!;
    const list = state[field] as { id: string; archived: boolean }[];
    list.find((item) => item.id === id)!.archived = true;
    store.prepareTutorialStep(stepId);
    assert.equal((store.getTutorialSandboxState()![field] as { id: string; archived: boolean }[]).find((item) => item.id === id)?.archived, false);
    store.stopTutorialSandbox();
  }
  store.startTutorialSandbox('test_user', 'Bạn');
  store.tutorialSandboxApi.deleteCanvasElementsAndEdges(store.TUTORIAL_CANVAS_ID, ['tut_el_diceroller'], []);
  store.prepareTutorialStep('canvas-connect');
  assert((store.getTutorialSandboxState()!.elementsByCanvas[store.TUTORIAL_CANVAS_ID] || []).some((element) => element.id === 'tut_el_diceroller'));
  assert((store.getTutorialSandboxState()!.elementsByCanvas[store.TUTORIAL_CANVAS_ID] || []).filter((element) => element.kind.startsWith('uml-')).length >= 2);
  store.stopTutorialSandbox();
  const serviceSource = fs.readFileSync('src/lib/workspaceService.ts', 'utf8');
  for (const fn of ['updateCanvasMeta', 'deleteCanvasPermanent', 'createCanvasElement', 'updateCanvasElement', 'batchUpdateCanvasElements', 'deleteCanvasElementsAndEdges', 'createCanvasEdge', 'updateCanvasEdge', 'deleteCanvasEdge', 'updateArchitectureNode', 'deleteArchitectureNode', 'updateGameDesignDoc', 'deleteGameDesignDoc', 'updateWorkItem', 'deleteWorkItem', 'updateNotebookPage', 'deleteNotebookPage']) {
    const start = serviceSource.indexOf(`export async function ${fn}(`);
    assert(start >= 0, `Missing ${fn}`);
    const end = serviceSource.indexOf('export async function ', start + 1);
    assert(serviceSource.slice(start, end < 0 ? undefined : end).includes('isPracticeId('), `${fn} needs an id guard`);
  }
  assert(store.isPracticeId('tut_test'));
  assert(!store.isPracticeId('cvs_test'));
  pass('Tutorial steps, hooks, sandbox preparation, storage isolation, and delayed-write guards verified');

  console.log(`\nALL ${results.length} AUTOMATED VERIFICATION CHECKS PASSED.`);
}

runTests().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
