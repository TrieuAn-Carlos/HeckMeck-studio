import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { WORKSPACE_ID } from './mcpConfig.ts';
import type { AuthenticatedMcpContext } from './mcpAuth.ts';
import {
  buildArchitectureSubtree,
  buildEntityContext,
  buildProjectContext,
  loadCanvasContent,
  loadCoreCollections,
  loadFullSnapshotForValidation,
  paginateList,
  validateArchitectureSnapshot,
} from './mcpValidatorAndContext.ts';
import {
  ChangesetOpSchema,
  applyApprovedProposal,
  buildProposalPreview,
  createStagedProposal,
  type StoredProposalDoc,
} from './mcpChangesets.ts';

function jsonContent(data: unknown, isError = false) {
  return {
    ...(isError ? { isError: true } : {}),
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

/**
 * Builds a per-request stateless official @modelcontextprotocol/sdk McpServer
 * bound strictly to the authenticated owner's verified context and scopes.
 *
 * Security Invariants:
 *  - Read-only tokens (`mcp:read` only) cannot invoke staged write tools (`propose_changes`, `apply_changes`).
 *  - NO `approve_changes` tool exists — AI can NEVER approve its own proposal.
 *  - NO destructive delete, membership, security rule, credential, or workspace reset tool exists.
 */
export function createHeckmeckMcpServer(ctx: AuthenticatedMcpContext): McpServer {
  const server = new McpServer({
    name: 'heckmeck-studio-mcp',
    version: '1.0.0',
  });

  // --- Phase B & C: Context, Granular Read & Deterministic Validation Tools ---

  server.tool(
    'get_project_context',
    'Get a compact or detailed architectural overview of the entire Heckmeck Studio workspace (team, Java architecture, canvases, game design specs, tasks, and notes) in one call.',
    {
      detail: z.enum(['compact', 'full']).optional().default('compact'),
    },
    async ({ detail }) => {
      const result = await buildProjectContext(ctx.fs, detail);
      return jsonContent(result);
    }
  );

  server.tool(
    'get_entity_context',
    'Get full cross-room engineering context for a Java architecture entity or canvas UML element: fields, methods, parent/children, dependencies, dependents, every UML diagram occurrence, linked game specs, tasks, and notebook pages.',
    {
      archEntityId: z.string().min(1).max(128).optional(),
      canvasId: z.string().min(1).max(128).optional(),
      elementId: z.string().min(1).max(128).optional(),
    },
    async ({ archEntityId, canvasId, elementId }) => {
      if (!archEntityId && !(canvasId && elementId)) {
        return jsonContent(
          { error: 'Provide either archEntityId OR both canvasId and elementId.' },
          true
        );
      }
      const result = await buildEntityContext(ctx.fs, { archEntityId, canvasId, elementId });
      if (!result) return jsonContent({ error: 'Entity not found.' }, true);
      return jsonContent(result);
    }
  );

  server.tool(
    'list_canvases',
    'List Heckmeck Studio diagrams with optional folder filter and pagination.',
    {
      folder: z.string().max(60).optional(),
      includeArchived: z.boolean().optional().default(false),
      limit: z.number().int().min(1).max(100).optional().default(50),
      cursor: z.string().optional(),
    },
    async ({ folder, includeArchived, limit, cursor }) => {
      const core = await loadCoreCollections(ctx.fs);
      let list = core.canvases.filter((c) => includeArchived || !c.archived);
      if (folder) {
        const f = folder.toLowerCase();
        list = list.filter((c) => c.folder.toLowerCase() === f);
      }
      const page = paginateList(
        list.map((c) => ({
          id: c.id,
          name: c.name,
          folder: c.folder,
          archived: c.archived,
          updatedBy: c.updatedBy,
          updatedAt: c.updatedAt || null,
        })),
        limit,
        cursor
      );
      return jsonContent(page);
    }
  );

  server.tool(
    'get_canvas',
    'Inspect a specific canvas including its UML elements, connectors/edges, coordinates, and revision numbers.',
    {
      canvasId: z.string().min(1).max(128),
      detail: z.enum(['compact', 'full']).optional().default('full'),
    },
    async ({ canvasId, detail }) => {
      const meta = await ctx.fs.getDoc<Record<string, unknown>>(
        `workspaces/${WORKSPACE_ID}/canvases/${canvasId}`
      );
      if (!meta) return jsonContent({ error: `Canvas "${canvasId}" not found.` }, true);
      const { elements, edges } = await loadCanvasContent(ctx.fs, canvasId);
      return jsonContent({
        canvas: {
          id: meta.id,
          name: meta.name,
          folder: meta.folder,
          archived: meta.archived,
          updatedAt: meta.updatedAt || null,
        },
        elements: elements.map((el) =>
          detail === 'compact'
            ? {
                id: el.id,
                kind: el.kind,
                title: el.title,
                archEntityId: el.archEntityId,
                x: el.x,
                y: el.y,
                rev: el.rev,
              }
            : {
                id: el.id,
                kind: el.kind,
                title: el.title,
                body: el.body,
                archEntityId: el.archEntityId,
                x: el.x,
                y: el.y,
                width: el.width,
                height: el.height,
                umlFields: el.umlFields,
                umlMethods: el.umlMethods,
                style: el.style,
                rev: el.rev,
              }
        ),
        edges: edges.map((ed) => ({
          id: ed.id,
          sourceId: ed.sourceId,
          targetId: ed.targetId,
          relationType: ed.relationType,
          routing: ed.routing,
          sourceAnchor: ed.sourceAnchor,
          targetAnchor: ed.targetAnchor,
          label: ed.label,
          sourceMultiplicity: ed.sourceMultiplicity,
          targetMultiplicity: ed.targetMultiplicity,
          rev: ed.rev,
        })),
      });
    }
  );

  server.tool(
    'list_architecture_nodes',
    'List Java Architecture entities (layers, modules, packages, classes, interfaces, enums) with filtering and pagination.',
    {
      kind: z
        .enum(['layer', 'module', 'package', 'folder', 'file', 'class', 'interface', 'enum'])
        .optional(),
      parentId: z.string().max(128).optional(),
      status: z.enum(['draft', 'designed', 'in-progress', 'implemented']).optional(),
      ownerUid: z.string().max(128).optional(),
      detail: z.enum(['compact', 'full']).optional().default('compact'),
      limit: z.number().int().min(1).max(100).optional().default(50),
      cursor: z.string().optional(),
    },
    async ({ kind, parentId, status, ownerUid, detail, limit, cursor }) => {
      const core = await loadCoreCollections(ctx.fs);
      let list = core.archNodes.filter((a) => !a.archived);
      if (kind) list = list.filter((a) => a.kind === kind);
      if (parentId !== undefined) list = list.filter((a) => a.parentId === parentId);
      if (status) list = list.filter((a) => a.status === status);
      if (ownerUid !== undefined) list = list.filter((a) => a.ownerUid === ownerUid);

      const mapped = list.map((a) =>
        detail === 'full'
          ? {
              id: a.id,
              parentId: a.parentId,
              kind: a.kind,
              name: a.name,
              purpose: a.purpose,
              responsibilities: a.responsibilities,
              fields: a.fields,
              methods: a.methods,
              dependencyIds: a.dependencyIds,
              designNotes: a.designNotes,
              ownerUid: a.ownerUid,
              status: a.status,
              rev: a.rev,
            }
          : {
              id: a.id,
              parentId: a.parentId,
              kind: a.kind,
              name: a.name,
              status: a.status,
              ownerUid: a.ownerUid,
              dependencyIds: a.dependencyIds,
              rev: a.rev,
            }
      );
      return jsonContent(paginateList(mapped, limit, cursor));
    }
  );

  server.tool(
    'get_architecture_subtree',
    'Retrieve a hierarchical tree of Java layers, packages, and classes starting from an optional root node ID.',
    {
      rootId: z.string().max(128).optional(),
      detail: z.enum(['compact', 'full']).optional().default('compact'),
    },
    async ({ rootId, detail }) => {
      const core = await loadCoreCollections(ctx.fs);
      const tree = buildArchitectureSubtree(core.archNodes, rootId, detail);
      if (!tree) return jsonContent({ error: `Architecture node "${rootId}" not found.` }, true);
      return jsonContent({ tree });
    }
  );

  server.tool(
    'list_game_design_docs',
    'List Heckmeck game design specifications with optional category/status filters and pagination.',
    {
      category: z.enum(['rules', 'flow', 'states', 'interactions', 'board', 'animation', 'ui']).optional(),
      decisionStatus: z.enum(['unverified-draft', 'in-review', 'confirmed']).optional(),
      detail: z.enum(['compact', 'full']).optional().default('compact'),
      limit: z.number().int().min(1).max(100).optional().default(50),
      cursor: z.string().optional(),
    },
    async ({ category, decisionStatus, detail, limit, cursor }) => {
      const core = await loadCoreCollections(ctx.fs);
      let list = core.gameDocs.filter((g) => !g.archived);
      if (category) list = list.filter((g) => g.category === category);
      if (decisionStatus) list = list.filter((g) => g.decisionStatus === decisionStatus);
      const mapped = list.map((g) => ({
        id: g.id,
        category: g.category,
        title: g.title,
        decisionStatus: g.decisionStatus,
        embeddedCanvasIds: g.embeddedCanvasIds,
        linkedArchIds: g.linkedArchIds,
        rev: g.rev,
        ...(detail === 'full' ? { content: g.content } : { contentPreview: g.content.slice(0, 280) }),
      }));
      return jsonContent(paginateList(mapped, limit, cursor));
    }
  );

  server.tool(
    'list_work_items',
    'List team work division tasks with optional status/owner filters and pagination.',
    {
      status: z.enum(['unassigned', 'planned', 'in-progress', 'review', 'done']).optional(),
      ownerUid: z.string().max(128).optional(),
      limit: z.number().int().min(1).max(100).optional().default(50),
      cursor: z.string().optional(),
    },
    async ({ status, ownerUid, limit, cursor }) => {
      const core = await loadCoreCollections(ctx.fs);
      let list = core.workItems.filter((w) => !w.archived);
      if (status) list = list.filter((w) => w.status === status);
      if (ownerUid !== undefined) list = list.filter((w) => w.ownerUid === ownerUid);
      const mapped = list.map((w) => ({
        id: w.id,
        title: w.title,
        description: w.description,
        ownerUid: w.ownerUid,
        status: w.status,
        dependencyItemIds: w.dependencyItemIds,
        linkedArchIds: w.linkedArchIds,
        linkedCanvasIds: w.linkedCanvasIds,
        rev: w.rev,
      }));
      return jsonContent(paginateList(mapped, limit, cursor));
    }
  );

  server.tool(
    'list_notebook_pages',
    'List Engineering Notebook pages (ADRs, algorithms, probability notes) with optional folder/kind filters and pagination.',
    {
      folder: z.string().max(60).optional(),
      kind: z.enum(['note', 'algorithm', 'calculation', 'adr']).optional(),
      detail: z.enum(['compact', 'full']).optional().default('compact'),
      limit: z.number().int().min(1).max(100).optional().default(50),
      cursor: z.string().optional(),
    },
    async ({ folder, kind, detail, limit, cursor }) => {
      const core = await loadCoreCollections(ctx.fs);
      let list = core.notebookPages.filter((n) => !n.archived);
      if (folder) list = list.filter((n) => n.folder.toLowerCase() === folder.toLowerCase());
      if (kind) list = list.filter((n) => n.kind === kind);
      const mapped = list.map((n) => ({
        id: n.id,
        folder: n.folder,
        title: n.title,
        kind: n.kind,
        embeddedCanvasIds: n.embeddedCanvasIds,
        linkedArchIds: n.linkedArchIds,
        rev: n.rev,
        ...(detail === 'full' ? { content: n.content } : { contentPreview: n.content.slice(0, 280) }),
      }));
      return jsonContent(paginateList(mapped, limit, cursor));
    }
  );

  server.tool(
    'validate_architecture',
    'Run deterministic structural checks across Java Architecture, UML diagrams, game specs, work items, and notebook links. Separates confirmed structural errors from advisory warnings (such as unlinked draft UML elements or circular dependencies). Does not compile Java code.',
    {},
    async () => {
      const snap = await loadFullSnapshotForValidation(ctx.fs, 25);
      const report = validateArchitectureSnapshot(snap);
      return jsonContent(report);
    }
  );

  // --- Phase D: Staged Multi-Entity Changeset Workflow (Scope: mcp:propose) ---
  // Note: AI can propose, preview, and apply ONLY after explicit human approval in Heckmeck Studio UI.

  server.tool(
    'propose_changes',
    'Propose a coordinated batch changeset (architecture packages/classes, auto-laid-out UML diagrams & relationships, game specs, tasks, notebook pages) using $ref:<tempKey> links. Does NOT modify live workspace data until the owner reviews the visual diff and clicks Approve in Heckmeck Studio.',
    {
      title: z.string().min(1).max(160),
      summary: z.string().max(2000).optional().default(''),
      operations: z.array(ChangesetOpSchema).min(1).max(60),
    },
    async ({ title, summary, operations }) => {
      if (!ctx.scopes.has('mcp:propose')) {
        return jsonContent(
          {
            error: 'INSUFFICIENT_SCOPE',
            message: 'This token is read-only (mcp:read). Grant mcp:propose to stage changesets.',
          },
          true
        );
      }
      try {
        const res = await createStagedProposal(ctx.fs, ctx.ownerUid, { title, summary, operations });
        return jsonContent({
          proposalId: res.proposalId,
          status: 'pending',
          changesetHash: res.changesetHash,
          nextStep:
            'Open Heckmeck Studio → Owner MCP Console → Pending Proposals to inspect the visual before/after diff and approve this changeset. AI cannot self-approve.',
          summary: {
            operations: res.preview.diffs.length,
            affectedCanvases: res.preview.visualCanvases.length,
            staleConflicts: res.preview.staleConflicts.length,
            validationErrors: res.preview.postApplyValidation.summary.confirmedErrors,
            validationWarnings: res.preview.postApplyValidation.summary.advisoryWarnings,
          },
        });
      } catch (err) {
        return jsonContent(
          { error: err instanceof Error ? err.message : 'Failed to stage proposal.' },
          true
        );
      }
    }
  );

  server.tool(
    'preview_changes',
    'Inspect the full before/after diff, affected entities, expected revisions, stale conflicts, and post-apply validation for a staged changeset proposal.',
    {
      proposalId: z.string().min(1).max(128),
    },
    async ({ proposalId }) => {
      const preview = await buildProposalPreview(ctx.fs, ctx.ownerUid, proposalId);
      if (!preview) return jsonContent({ error: `Proposal "${proposalId}" not found.` }, true);
      return jsonContent({
        proposalId: preview.proposalId,
        title: preview.title,
        summary: preview.summary,
        status: preview.status,
        changesetHash: preview.changesetHash,
        canApply: preview.canApply,
        staleConflicts: preview.staleConflicts,
        diffs: preview.diffs,
        postApplyValidation: preview.postApplyValidation,
      });
    }
  );

  server.tool(
    'list_proposals',
    'List recent staged changeset proposals and their approval/application status.',
    {
      limit: z.number().int().min(1).max(50).optional().default(20),
    },
    async ({ limit }) => {
      const docs = await ctx.fs.listDocs<StoredProposalDoc>(
        `workspaces/${WORKSPACE_ID}/mcpProposals`,
        50
      );
      const sorted = [...docs]
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
        .slice(0, limit)
        .map((p) => ({
          id: p.id,
          title: p.title,
          summary: p.summary,
          status: p.status,
          changesetHash: p.changesetHash,
          createdAt: p.createdAt || null,
          approvedAt: p.approvedAt || null,
          appliedAt: p.appliedAt || null,
        }));
      return jsonContent({ proposals: sorted });
    }
  );

  server.tool(
    'apply_changes',
    'Apply a previously staged changeset proposal ONLY AFTER the owner has explicitly approved its exact SHA-256 hash in Heckmeck Studio. Fails cleanly on missing approval or stale revisions.',
    {
      proposalId: z.string().min(1).max(128),
    },
    async ({ proposalId }) => {
      if (!ctx.scopes.has('mcp:propose')) {
        return jsonContent(
          {
            error: 'INSUFFICIENT_SCOPE',
            message: 'This token is read-only (mcp:read) and cannot apply changes.',
          },
          true
        );
      }
      try {
        const res = await applyApprovedProposal(ctx.fs, ctx.ownerUid, proposalId, 'mcp');
        return jsonContent({
          status: 'applied',
          proposalId,
          auditId: res.auditId,
          appliedCount: res.appliedCount,
          changesetHash: res.changesetHash,
        });
      } catch (err) {
        return jsonContent(
          { error: err instanceof Error ? err.message : 'Failed to apply proposal.' },
          true
        );
      }
    }
  );

  return server;
}

/**
 * Handles a stateless Streamable HTTP MCP request using the official Web Standards SDK transport.
 * Runs identically in Node.js (via Hono/Express bridge) and Cloudflare Workers.
 */
export async function handleStatelessMcpHttpRequest(
  request: Request,
  ctx: AuthenticatedMcpContext
): Promise<Response> {
  if (request.method === 'GET') {
    return new Response(
      JSON.stringify({
        jsonrpc: '2.0',
        error: {
          code: -32000,
          message: 'Method Not Allowed: stateless MCP server accepts POST and DELETE requests.',
        },
        id: null,
      }),
      {
        status: 405,
        headers: {
          'Content-Type': 'application/json',
          Allow: 'POST, DELETE',
        },
      }
    );
  }

  const server = createHeckmeckMcpServer(ctx);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: 512 * 1024,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
