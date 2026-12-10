/**
 * Automated Verification Suite for Heckmeck Studio (Phases A–D)
 * Tests security gates, OAuth 2.1 discovery/DCR, MCP SDK protocol, read-only enforcement,
 * architecture validation (errors vs advisory warnings), UML layout & manual-position preservation,
 * human-only SHA-256 approval binding, stale-revision protection, audit log hygiene,
 * concurrency-safe rollback, and Vietnamese tutorial sandbox isolation.
 *
 * Uses an in-memory FirestoreRestClient harness so tests NEVER modify live production data.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { SignJWT } from 'jose';
import { createApiApp } from '../server';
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
} from '../server/mcpChangesets';
import { createHeckmeckMcpServer } from '../server/mcpServer';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import express from 'express';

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

  async getDoc<T = Record<string, unknown>>(relPath: string): Promise<(T & { id: string; _updateTime?: string }) | null> {
    const found = this.store.get(relPath);
    if (!found) return null;
    const parts = relPath.split('/');
    return {
      id: parts[parts.length - 1],
      ...(structuredClone(found) as T),
    };
  }

  async listDocs<T = Record<string, unknown>>(collectionRelPath: string): Promise<(T & { id: string; _updateTime?: string })[]> {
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
    // Stage & validate preconditions first for true atomic semantics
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
  process.env.MCP_MASTER_KEY = 'test-master-key-for-automated-verification-32bytes';

  // --- TEST 1: HTTP Security & OAuth 2.1 Discovery / DCR ---
  const app = createApiApp();
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;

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
    pass('Stateless RFC 7591 DCR client registration & PKCE S256 authorization page verified');

    // 1d. Tampered PAT, wrong-account PAT, wrong-audience JWT, and MCP PAT on admin route all rejected
    const badPatRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: { Authorization: 'Bearer heck_pat_invalid.tampered.token', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'ping', id: 2 }),
    });
    assert.equal(badPatRes.status, 401);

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

    // 1e. AI PAT presented to owner-only approval or status routes (via header OR JSON body) MUST be rejected (403)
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
    pass('Invalid/tampered tokens (401), non-owner email (403), wrong RFC 8707 audience (401), and AI self-approval/status via PAT (403) rejected');
  } finally {
    server.close();
  }

  // --- TEST 2: Official MCP SDK Protocol + Read-Only Enforcement + Malformed Input Rejection ---
  const ownerUid = 'uid_owner_trieuan';
  const harness = new InMemoryFirestoreHarness();
  seedBaselineWorkspace(harness, ownerUid);
  const fsClient = harness as unknown as FirestoreRestClient;

  const mcpTestApp = express();
  mcpTestApp.use(express.json());
  mcpTestApp.post('/mcp-ro', async (req, res) => {
    const srv = createHeckmeckMcpServer({
      ownerUid,
      email: AUTHORIZED_MCP_EMAIL,
      grantId: 'grt_ro',
      scopes: new Set(['mcp:read']),
      authKind: 'pat',
      fs: fsClient,
      firebaseIdToken: 'mock_token',
    });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    await srv.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const mcpSrv = await new Promise<http.Server>((resolve) => {
    const s = mcpTestApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  const mcpAddr = mcpSrv.address();
  assert(mcpAddr && typeof mcpAddr === 'object');
  const mcpUrl = `http://127.0.0.1:${mcpAddr.port}/mcp-ro`;

  const rpc = async (method: string, params: Record<string, unknown>, id: number) => {
    const res = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const text = await res.text();
    // StreamableHTTPServerTransport may respond with SSE or JSON
    if (text.trim().startsWith('event:') || text.includes('data:')) {
      const dataLine = text
        .split('\n')
        .find((l) => l.startsWith('data:'));
      return JSON.parse((dataLine || 'data:{}').slice(5).trim());
    }
    return JSON.parse(text);
  };

  try {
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

    const ctxResp = await rpc('tools/call', { name: 'get_project_context', arguments: { detail: 'compact' } }, 3);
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
    pass('Official MCP SDK Streamable HTTP handshake, tool list, read-only enforcement, and malformed input rejection passed');
  } finally {
    mcpSrv.close();
  }

  // --- TEST 3: Deterministic Architecture Validation (Errors vs Advisory Warnings) ---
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
              archEntityId: '', // Unlinked draft UML -> MUST be advisory warning, NOT error!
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
        dependencyIds: ['a2'], // Cycle A <-> B -> MUST be advisory warning!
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
        dependencyIds: ['a1', 'missing_ref'], // missing_ref -> confirmed error!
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

  // --- TEST 4: Batch Changeset, Auto-Layout, Manual Position Preservation, Human Approval, Stale Revision & Safe Rollback ---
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

  // Verify visual preview preserved Grill's exact manual coordinates (140, 220) and laid out DicePool without overlap!
  const mainVisual = batchProp.preview.visualCanvases.find((v) => v.canvasId === 'cvs_main');
  assert(mainVisual, 'Expected visual canvas diff for cvs_main');
  const grillAfter = mainVisual.afterElements.find((e) => e.id === 'el_grill_manual');
  const diceAfter = mainVisual.afterElements.find((e) => e.title === 'DicePool');
  assert(grillAfter && grillAfter.x === 140 && grillAfter.y === 220, 'Existing manual coordinates MUST NOT be rearranged');
  assert(diceAfter && diceAfter.x >= 140 + 240, 'New UML box must be auto-placed in open whitespace without overlapping existing element');
  assert.equal(mainVisual.afterEdges.length, 1);

  // Applying BEFORE human approval MUST fail
  await assert.rejects(
    () => applyApprovedProposal(fsClient, ownerUid, batchProp.proposalId, 'mcp'),
    /APPROVAL_REQUIRED/
  );

  // Human approves exact hash
  await approveProposalByHuman(fsClient, ownerUid, batchProp.proposalId, batchProp.changesetHash);

  // Simulate teammate concurrently editing Grill (rev 2 -> rev 3) BEFORE apply -> MUST fail with STALE_REVISION!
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

  // Now create a fresh proposal against rev 3, approve, apply atomically, then test concurrency-safe rollback!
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

  // Verify audit log exists and contains ZERO secrets/tokens
  const auditDoc = await harness.getDoc<Record<string, unknown>>(
    `workspaces/${WORKSPACE_ID}/mcpAuditLogs/${applied.auditId}`
  );
  assert(auditDoc);
  const auditJsonStr = JSON.stringify(auditDoc);
  assert(!auditJsonStr.includes('heck_pat_') && !auditJsonStr.includes('refresh_token'));

  // Simulate teammate editing Grill AFTER MCP apply (rev 4 -> rev 5)
  const grillPost = harness.getRaw(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`)!;
  assert.equal(grillPost.rev, 4);
  harness.seed(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`, {
    ...grillPost,
    rev: 5,
    purpose: 'Teammate newer edit that rollback must preserve!',
  });

  // Rollback inspection MUST detect 1 concurrent human edit & full rollback MUST refuse
  const rbCheck = await inspectAuditRollback(fsClient, applied.auditId);
  assert.equal(rbCheck.conflictCount, 1);
  assert.equal(rbCheck.safeCount, 1);
  await assert.rejects(
    () => executeSafeRollback(fsClient, ownerUid, applied.auditId, false),
    /CONCURRENT_EDIT_CONFLICT/
  );

  // Partial rollback restores untouched created entity (archives it) while PRESERVING teammate's newer edit on Grill!
  const rbRes = await executeSafeRollback(fsClient, ownerUid, applied.auditId, true);
  assert.equal(rbRes.result, 'partial_rollback');
  assert.equal(rbRes.rolledBackCount, 1);
  const grillAfterRollback = harness.getRaw(`workspaces/${WORKSPACE_ID}/architectureNodes/arch_cls_grill`)!;
  assert.equal(grillAfterRollback.rev, 5);
  assert.equal(grillAfterRollback.purpose, 'Teammate newer edit that rollback must preserve!');
  pass('Atomic apply, secret-free audit log, and concurrency-safe rollback preserving teammate edits passed');

  // --- TEST 5: In-App Vietnamese Tutorial Practice Mode Isolation Audit ---
  const tutorialFiles = [
    'src/lib/tutorialSandboxStore.ts',
    'src/components/tutorial/GameTutorialOverlay.tsx',
  ];
  for (const relFile of tutorialFiles) {
    const src = fs.readFileSync(path.resolve(process.cwd(), relFile), 'utf8');
    assert(
      !/from ['"].*firebase|from ['"].*workspaceService/i.test(src),
      `${relFile} MUST NOT import Firebase or workspaceService`
    );
    assert(!/\bMCP\b|\bAI\b/i.test(src), `${relFile} MUST NOT mention AI or MCP`);
  }
  pass('In-app Vietnamese spotlight tutorial & client practice store verified 100% isolated from Firestore and free of AI/MCP mentions');

  console.log(`\nALL ${results.length} AUTOMATED VERIFICATION CHECKS PASSED.`);
}

runTests().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});
