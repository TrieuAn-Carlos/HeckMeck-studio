import { proposalEvent } from './mcpActivity.ts';
import { z } from 'zod';
import {
  WORKSPACE_ID,
  computeChangesetHash,
  makeServerId,
  timingSafeEqualStr,
} from './mcpConfig.ts';
import type { AtomicCommitWrite, FirestoreRestClient } from './firebaseAuthRest.ts';
import { computeDiagramLayout, pickSmartAnchors, type LayoutBoxInput, type PositionedBox } from './mcpLayoutEngine.ts';
import {
  MAX_SNAPSHOT_CANVASES,
  diffValidationIssues,
  loadFullSnapshotForValidation,
  validateArchitectureSnapshot,
  type ArchNodeRecord,
  type ArchitectureValidationReport,
  type CanvasEdgeRecord,
  type CanvasElementRecord,
  type CanvasMetaRecord,
  type GameDocRecord,
  type LoadedWorkspaceSnapshot,
  type NotebookPageRecord,
  type ValidationIssue,
  type WorkItemRecord,
} from './mcpValidatorAndContext.ts';

// --- Strict Zod Schemas for Staged Batch Changeset Operations ---

const RefOrId = z.string().min(1).max(140);
const OptionalRefOrId = z.string().max(140).optional();

export const ChangesetOpSchema = z.discriminatedUnion('op', [
  z.strictObject({
    op: z.literal('create_architecture_node'),
    tempKey: z.string().min(1).max(60).optional(),
    parentId: OptionalRefOrId,
    kind: z.enum(['layer', 'module', 'package', 'folder', 'file', 'class', 'interface', 'enum']),
    name: z.string().min(1).max(120),
    purpose: z.string().max(600).optional(),
    responsibilities: z.array(z.string().max(240)).max(30).optional(),
    fields: z.array(z.string().max(200)).max(50).optional(),
    methods: z.array(z.string().max(220)).max(60).optional(),
    dependencyIds: z.array(RefOrId).max(40).optional(),
    designNotes: z.string().max(5000).optional(),
    ownerUid: z.string().max(128).optional(),
    status: z.enum(['draft', 'designed', 'in-progress', 'implemented']).optional(),
    sortOrder: z.number().optional(),
  }),
  z.strictObject({
    op: z.literal('update_architecture_node'),
    id: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      parentId: OptionalRefOrId,
      kind: z.enum(['layer', 'module', 'package', 'folder', 'file', 'class', 'interface', 'enum']).optional(),
      name: z.string().min(1).max(120).optional(),
      purpose: z.string().max(600).optional(),
      responsibilities: z.array(z.string().max(240)).max(30).optional(),
      fields: z.array(z.string().max(200)).max(50).optional(),
      methods: z.array(z.string().max(220)).max(60).optional(),
      dependencyIds: z.array(RefOrId).max(40).optional(),
      designNotes: z.string().max(5000).optional(),
      ownerUid: z.string().max(128).optional(),
      status: z.enum(['draft', 'designed', 'in-progress', 'implemented']).optional(),
      sortOrder: z.number().optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_canvas'),
    tempKey: z.string().min(1).max(60).optional(),
    name: z.string().min(1).max(100),
    folder: z.string().min(1).max(60).optional(),
  }),
  z.strictObject({
    op: z.literal('update_canvas_meta'),
    canvasId: RefOrId,
    patch: z.strictObject({
      name: z.string().min(1).max(100).optional(),
      folder: z.string().min(1).max(60).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_canvas_element'),
    tempKey: z.string().min(1).max(60).optional(),
    canvasId: RefOrId,
    kind: z.enum([
      'uml-class',
      'uml-interface',
      'uml-enum',
      'sequence-lifeline',
      'state-node',
      'activity-node',
      'arch-layer',
      'flowchart',
      'sticky',
      'text',
      'math',
      'frame',
    ]),
    title: z.string().max(160),
    body: z.string().max(4000).optional(),
    archEntityId: OptionalRefOrId,
    umlFields: z.array(z.string().max(200)).max(40).optional(),
    umlMethods: z.array(z.string().max(220)).max(40).optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    width: z.number().min(20).max(4000).optional(),
    height: z.number().min(20).max(4000).optional(),
    layerHint: z.number().int().min(0).max(6).optional(),
    style: z
      .strictObject({
        fill: z.string().max(40).optional(),
        stroke: z.string().max(40).optional(),
        shapeVariant: z.string().max(40).optional(),
        collapsed: z.boolean().optional(),
      })
      .optional(),
  }),
  z.strictObject({
    op: z.literal('update_canvas_element'),
    canvasId: RefOrId,
    elementId: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      title: z.string().max(160).optional(),
      body: z.string().max(4000).optional(),
      archEntityId: OptionalRefOrId,
      umlFields: z.array(z.string().max(200)).max(40).optional(),
      umlMethods: z.array(z.string().max(220)).max(40).optional(),
      // Only updated if explicitly specified — existing manual coordinates are NEVER disturbed otherwise!
      x: z.number().optional(),
      y: z.number().optional(),
      width: z.number().min(20).max(4000).optional(),
      height: z.number().min(20).max(4000).optional(),
      style: z
        .strictObject({
          fill: z.string().max(40).optional(),
          stroke: z.string().max(40).optional(),
          shapeVariant: z.string().max(40).optional(),
          collapsed: z.boolean().optional(),
        })
        .optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_canvas_edge'),
    tempKey: z.string().min(1).max(60).optional(),
    canvasId: RefOrId,
    sourceId: RefOrId,
    targetId: RefOrId,
    relationType: z.enum([
      'association',
      'inheritance',
      'implementation',
      'composition',
      'aggregation',
      'dependency',
      'sequence-msg',
      'flow',
    ]),
    routing: z.enum(['orthogonal', 'straight', 'curved']).optional(),
    sourceAnchor: z.enum(['auto', 'top', 'right', 'bottom', 'left']).optional(),
    targetAnchor: z.enum(['auto', 'top', 'right', 'bottom', 'left']).optional(),
    label: z.string().max(120).optional(),
    sourceMultiplicity: z.string().max(20).optional(),
    targetMultiplicity: z.string().max(20).optional(),
  }),
  z.strictObject({
    op: z.literal('update_canvas_edge'),
    canvasId: RefOrId,
    edgeId: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      relationType: z
        .enum([
          'association',
          'inheritance',
          'implementation',
          'composition',
          'aggregation',
          'dependency',
          'sequence-msg',
          'flow',
        ])
        .optional(),
      routing: z.enum(['orthogonal', 'straight', 'curved']).optional(),
      label: z.string().max(120).optional(),
      sourceMultiplicity: z.string().max(20).optional(),
      targetMultiplicity: z.string().max(20).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_game_design_doc'),
    tempKey: z.string().min(1).max(60).optional(),
    category: z.enum(['rules', 'flow', 'states', 'interactions', 'board', 'animation', 'ui']),
    title: z.string().min(1).max(140),
    decisionStatus: z.enum(['unverified-draft', 'in-review', 'confirmed']).optional(),
    content: z.string().max(20000).optional(),
    embeddedCanvasIds: z.array(RefOrId).max(10).optional(),
    linkedArchIds: z.array(RefOrId).max(30).optional(),
  }),
  z.strictObject({
    op: z.literal('update_game_design_doc'),
    id: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      category: z.enum(['rules', 'flow', 'states', 'interactions', 'board', 'animation', 'ui']).optional(),
      title: z.string().min(1).max(140).optional(),
      decisionStatus: z.enum(['unverified-draft', 'in-review', 'confirmed']).optional(),
      content: z.string().max(20000).optional(),
      embeddedCanvasIds: z.array(RefOrId).max(10).optional(),
      linkedArchIds: z.array(RefOrId).max(30).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_work_item'),
    tempKey: z.string().min(1).max(60).optional(),
    title: z.string().min(1).max(140),
    description: z.string().max(4000).optional(),
    ownerUid: z.string().max(128).optional(),
    status: z.enum(['unassigned', 'planned', 'in-progress', 'review', 'done']).optional(),
    dependencyItemIds: z.array(RefOrId).max(20).optional(),
    linkedArchIds: z.array(RefOrId).max(20).optional(),
    linkedCanvasIds: z.array(RefOrId).max(10).optional(),
  }),
  z.strictObject({
    op: z.literal('update_work_item'),
    id: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      title: z.string().min(1).max(140).optional(),
      description: z.string().max(4000).optional(),
      ownerUid: z.string().max(128).optional(),
      status: z.enum(['unassigned', 'planned', 'in-progress', 'review', 'done']).optional(),
      dependencyItemIds: z.array(RefOrId).max(20).optional(),
      linkedArchIds: z.array(RefOrId).max(20).optional(),
      linkedCanvasIds: z.array(RefOrId).max(10).optional(),
    }),
  }),
  z.strictObject({
    op: z.literal('create_notebook_page'),
    tempKey: z.string().min(1).max(60).optional(),
    folder: z.string().min(1).max(60).optional(),
    title: z.string().min(1).max(140),
    kind: z.enum(['note', 'algorithm', 'calculation', 'adr']).optional(),
    content: z.string().max(25000).optional(),
    embeddedCanvasIds: z.array(RefOrId).max(10).optional(),
    linkedArchIds: z.array(RefOrId).max(30).optional(),
  }),
  z.strictObject({
    op: z.literal('update_notebook_page'),
    id: RefOrId,
    expectedRev: z.number().int().min(1).optional(),
    patch: z.strictObject({
      folder: z.string().min(1).max(60).optional(),
      title: z.string().min(1).max(140).optional(),
      kind: z.enum(['note', 'algorithm', 'calculation', 'adr']).optional(),
      content: z.string().max(25000).optional(),
      embeddedCanvasIds: z.array(RefOrId).max(10).optional(),
      linkedArchIds: z.array(RefOrId).max(30).optional(),
    }),
  }),
]);

export type ChangesetOp = z.infer<typeof ChangesetOpSchema>;

export const ProposeChangesetInputSchema = z.object({
  title: z.string().min(1).max(160),
  summary: z.string().max(2000).default(''),
  operations: z.array(ChangesetOpSchema).min(1).max(60),
});

export interface StoredProposalDoc {
  id: string;
  ownerUid: string;
  title: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'applied' | 'stale';
  changesetHash: string;
  operationsJson: string;
  expectedRevisionsJson: string;
  approvedHash?: string;
  approvedByUid?: string;
  approvedAt?: string;
  appliedAt?: string;
  appliedAuditId?: string;
  errorMessage?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AuditEntityEntry {
  action: 'create' | 'update';
  collection: string;
  docPath: string;
  entityId: string;
  label: string;
  canvasId?: string;
  previousRev: number | null;
  newRev: number;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
}

export interface StoredAuditDoc {
  id: string;
  ownerUid: string;
  source: 'mcp' | 'human';
  changesetId: string;
  changesetHash: string;
  title: string;
  result: 'applied' | 'partial_rollback' | 'rolled_back' | 'failed';
  entriesJson: string;
  affectedCount: number;
  rolledBackAt?: string;
  rollbackSummary?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface VisualCanvasElementPreview {
  id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  umlFields: string[];
  umlMethods: string[];
  archEntityId: string;
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface VisualCanvasEdgePreview {
  id: string;
  sourceId: string;
  targetId: string;
  relationType: string;
  label: string;
  sourceAnchor: string;
  targetAnchor: string;
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface VisualCanvasDiffPreview {
  canvasId: string;
  canvasName: string;
  isNewCanvas: boolean;
  beforeElements: VisualCanvasElementPreview[];
  beforeEdges: VisualCanvasEdgePreview[];
  afterElements: VisualCanvasElementPreview[];
  afterEdges: VisualCanvasEdgePreview[];
}

export interface ArchitectureTreeDiffItem {
  id: string;
  parentId: string;
  kind: string;
  name: string;
  status: string;
  fields: string[];
  methods: string[];
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface DiffPreviewItem {
  index: number;
  op: string;
  action: 'create' | 'update';
  entityType: string;
  entityId: string;
  label: string;
  canvasId?: string;
  expectedRev: number | null;
  liveRev: number | null;
  stale: boolean;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
}

export interface ChangesetPreviewPayload {
  proposalId: string;
  title: string;
  summary: string;
  status: StoredProposalDoc['status'];
  changesetHash: string;
  approvedHash: string | null;
  canApply: boolean;
  staleConflicts: Array<{ docPath: string; expectedRev: number; liveRev: number | null; label: string }>;
  diffs: DiffPreviewItem[];
  visualCanvases: VisualCanvasDiffPreview[];
  architectureDiff: ArchitectureTreeDiffItem[];
  postApplyValidation: ArchitectureValidationReport;
  /** Subset of postApplyValidation that this changeset itself causes. */
  introducedIssues: ValidationIssue[];
}

// --- Deterministic Reference Resolution & Simulation ---

function resolveRef(val: string | undefined, refMap: Map<string, string>): string {
  if (!val) return '';
  if (val.startsWith('$ref:')) {
    const key = val.slice(5);
    return refMap.get(key) || val;
  }
  return val;
}

function resolveRefArray(arr: string[] | undefined, refMap: Map<string, string>): string[] {
  return (arr || []).map((item) => resolveRef(item, refMap)).filter(Boolean);
}

/**
 * Deterministic ID generator from proposalId + op index so preview and apply produce
 * identical IDs, identical layout coordinates, and identical canonical SHA-256 hashes!
 */
function deterministicEntityId(prefix: string, proposalId: string, idx: number): string {
  const shortSeed = proposalId.replace(/[^a-zA-Z0-9]/g, '').slice(-10);
  return `${prefix}_${shortSeed}_${idx}`;
}

interface CompiledPlan {
  writes: AtomicCommitWrite[];
  auditEntries: AuditEntityEntry[];
  diffs: DiffPreviewItem[];
  expectedRevisions: Record<string, number>;
  staleConflicts: Array<{ docPath: string; expectedRev: number; liveRev: number | null; label: string }>;
  visualCanvases: VisualCanvasDiffPreview[];
  architectureDiff: ArchitectureTreeDiffItem[];
  simulatedSnapshot: LoadedWorkspaceSnapshot;
}

function cloneSnapshot(snap: LoadedWorkspaceSnapshot): LoadedWorkspaceSnapshot {
  const canvasContents = new Map<
    string,
    { elements: CanvasElementRecord[]; edges: CanvasEdgeRecord[] }
  >();
  for (const [k, v] of snap.canvasContents.entries()) {
    canvasContents.set(k, {
      elements: v.elements.map((e) => ({ ...e, style: { ...e.style }, umlFields: [...(e.umlFields || [])], umlMethods: [...(e.umlMethods || [])] })),
      edges: v.edges.map((ed) => ({ ...ed })),
    });
  }
  return {
    workspace: { ...snap.workspace, memberUids: [...snap.workspace.memberUids] },
    members: snap.members.map((m) => ({ ...m })),
    canvases: snap.canvases.map((c) => ({ ...c })),
    canvasContents,
    archNodes: snap.archNodes.map((a) => ({
      ...a,
      responsibilities: [...(a.responsibilities || [])],
      fields: [...(a.fields || [])],
      methods: [...(a.methods || [])],
      dependencyIds: [...(a.dependencyIds || [])],
    })),
    gameDocs: snap.gameDocs.map((g) => ({
      ...g,
      referenceImages: [...(g.referenceImages || [])],
      embeddedCanvasIds: [...(g.embeddedCanvasIds || [])],
      linkedArchIds: [...(g.linkedArchIds || [])],
    })),
    workItems: snap.workItems.map((w) => ({
      ...w,
      dependencyItemIds: [...(w.dependencyItemIds || [])],
      linkedArchIds: [...(w.linkedArchIds || [])],
      linkedCanvasIds: [...(w.linkedCanvasIds || [])],
    })),
    notebookPages: snap.notebookPages.map((n) => ({
      ...n,
      embeddedCanvasIds: [...(n.embeddedCanvasIds || [])],
      linkedArchIds: [...(n.linkedArchIds || [])],
    })),
  };
}

/**
 * Compiles a batch of staged operations against a live workspace snapshot:
 *  - Resolves all `$ref:<tempKey>` cross-references
 *  - Computes clean UML auto-layout ONLY for newly created canvas elements without explicit (x,y)
 *  - Preserves existing manually positioned elements untouched
 *  - Captures expected revisions & detects stale conflicts
 *  - Produces atomic Firestore REST writes + visual before/after previews + audit entries
 */
export function compileChangesetPlan(
  proposalId: string,
  ownerUid: string,
  ops: ChangesetOp[],
  liveSnap: LoadedWorkspaceSnapshot,
  storedExpectedRevs?: Record<string, number>
): CompiledPlan {
  const sim = cloneSnapshot(liveSnap);
  const refMap = new Map<string, string>();
  const opAssignedIds = new Map<number, string>();

  // Pass 1: Assign deterministic IDs for every creation op and register tempKeys
  ops.forEach((op, idx) => {
    let prefix = '';
    if (op.op === 'create_architecture_node') prefix = 'arch';
    else if (op.op === 'create_canvas') prefix = 'cvs';
    else if (op.op === 'create_canvas_element') prefix = 'el';
    else if (op.op === 'create_canvas_edge') prefix = 'edge';
    else if (op.op === 'create_game_design_doc') prefix = 'gdd';
    else if (op.op === 'create_work_item') prefix = 'wrk';
    else if (op.op === 'create_notebook_page') prefix = 'nb';

    if (prefix) {
      const id = deterministicEntityId(prefix, proposalId, idx);
      opAssignedIds.set(idx, id);
      if ('tempKey' in op && op.tempKey) {
        refMap.set(op.tempKey, id);
      }
    }
  });

  // Pass 2: Pre-compute deterministic UML layout per affected canvas for newly created elements
  const touchedCanvasIds = new Set<string>();
  const newElementsByCanvas = new Map<string, Array<{ idx: number; id: string; op: Extract<ChangesetOp, { op: 'create_canvas_element' }> }>>();
  const edgesByCanvas = new Map<string, Array<{ sourceId: string; targetId: string; relationType: string }>>();

  ops.forEach((op, idx) => {
    if (op.op === 'create_canvas') {
      touchedCanvasIds.add(opAssignedIds.get(idx)!);
    } else if (op.op === 'update_canvas_meta') {
      touchedCanvasIds.add(resolveRef(op.canvasId, refMap));
    } else if (op.op === 'create_canvas_element') {
      const cId = resolveRef(op.canvasId, refMap);
      touchedCanvasIds.add(cId);
      const list = newElementsByCanvas.get(cId) || [];
      list.push({ idx, id: opAssignedIds.get(idx)!, op });
      newElementsByCanvas.set(cId, list);
    } else if (op.op === 'update_canvas_element') {
      touchedCanvasIds.add(resolveRef(op.canvasId, refMap));
    } else if (op.op === 'create_canvas_edge') {
      const cId = resolveRef(op.canvasId, refMap);
      touchedCanvasIds.add(cId);
      const list = edgesByCanvas.get(cId) || [];
      list.push({
        sourceId: resolveRef(op.sourceId, refMap),
        targetId: resolveRef(op.targetId, refMap),
        relationType: op.relationType,
      });
      edgesByCanvas.set(cId, list);
    } else if (op.op === 'update_canvas_edge') {
      touchedCanvasIds.add(resolveRef(op.canvasId, refMap));
    }
  });

  const layoutByCanvas = new Map<string, Map<string, PositionedBox>>();
  for (const cId of touchedCanvasIds) {
    const existing = liveSnap.canvasContents.get(cId);
    const boxes: LayoutBoxInput[] = [];
    for (const el of existing?.elements || []) {
      boxes.push({
        id: el.id,
        kind: el.kind,
        title: el.title,
        umlFields: el.umlFields,
        umlMethods: el.umlMethods,
        body: el.body,
        x: el.x,
        y: el.y,
        width: el.width,
        height: el.height,
        isExisting: true, // NEVER move manually positioned existing elements!
      });
    }
    for (const item of newElementsByCanvas.get(cId) || []) {
      boxes.push({
        id: item.id,
        kind: item.op.kind,
        title: item.op.title,
        umlFields: item.op.umlFields,
        umlMethods: item.op.umlMethods,
        body: item.op.body,
        x: item.op.x,
        y: item.op.y,
        width: item.op.width,
        height: item.op.height,
        layerHint: item.op.layerHint,
        isExisting: false,
      });
    }
    const allEdges = [
      ...(existing?.edges || []).map((e) => ({
        sourceId: e.sourceId,
        targetId: e.targetId,
        relationType: e.relationType,
      })),
      ...(edgesByCanvas.get(cId) || []),
    ];
    layoutByCanvas.set(cId, computeDiagramLayout(boxes, allEdges));
  }

  // Pass 3: Compile atomic writes, diffs, expected revisions, and simulated state
  const writes: AtomicCommitWrite[] = [];
  const auditEntries: AuditEntityEntry[] = [];
  const diffs: DiffPreviewItem[] = [];
  const expectedRevisions: Record<string, number> = {};
  const staleConflicts: Array<{ docPath: string; expectedRev: number; liveRev: number | null; label: string }> = [];
  const addedIds = new Set<string>();
  const modifiedIds = new Set<string>();

  const base = `workspaces/${WORKSPACE_ID}`;

  const checkRevision = (
    docPath: string,
    liveRev: number | null,
    explicitRev: number | undefined,
    label: string
  ): { expected: number; stale: boolean } => {
    const stored = storedExpectedRevs?.[docPath];
    const expected = stored ?? explicitRev ?? liveRev ?? 1;
    expectedRevisions[docPath] = expected;
    const stale = liveRev === null || liveRev !== expected;
    if (stale) {
      staleConflicts.push({ docPath, expectedRev: expected, liveRev, label });
    }
    return { expected, stale };
  };

  ops.forEach((op, idx) => {
    if (op.op === 'create_architecture_node') {
      const id = opAssignedIds.get(idx)!;
      const docPath = `${base}/architectureNodes/${id}`;
      const record: ArchNodeRecord = {
        id,
        parentId: resolveRef(op.parentId, refMap),
        kind: op.kind,
        name: op.name.trim(),
        purpose: op.purpose || '',
        responsibilities: op.responsibilities || [],
        fields: op.fields || [],
        methods: op.methods || [],
        dependencyIds: resolveRefArray(op.dependencyIds, refMap),
        designNotes: op.designNotes || '',
        ownerUid: op.ownerUid || '',
        status: op.status || 'draft',
        sortOrder: op.sortOrder ?? sim.archNodes.length + 1,
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      sim.archNodes.push(record);
      addedIds.add(id);
      const { id: _ignore, ...data } = record;
      writes.push({
        type: 'create',
        path: docPath,
        data,
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'architecture',
        entityId: id,
        label: `${op.kind} ${record.name}`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: {
          parentId: record.parentId,
          kind: record.kind,
          name: record.name,
          purpose: record.purpose,
          fields: record.fields,
          methods: record.methods,
          responsibilities: record.responsibilities,
          dependencyIds: record.dependencyIds,
          status: record.status,
        },
      });
      auditEntries.push({
        action: 'create',
        collection: 'architectureNodes',
        docPath,
        entityId: id,
        label: `${op.kind} ${record.name}`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_architecture_node') {
      const id = resolveRef(op.id, refMap);
      const docPath = `${base}/architectureNodes/${id}`;
      const existing = liveSnap.archNodes.find((a) => a.id === id) || null;
      const simTarget = sim.archNodes.find((a) => a.id === id) || null;
      const label = existing ? `${existing.kind} ${existing.name}` : id;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};

      for (const [k, rawVal] of Object.entries(op.patch)) {
        if (rawVal === undefined) continue;
        const val =
          k === 'parentId'
            ? resolveRef(rawVal as string, refMap)
            : k === 'dependencyIds'
            ? resolveRefArray(rawVal as string[], refMap)
            : rawVal;
        resolvedPatch[k] = val;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = val;
          simTarget.rev = newRev;
        }
      }
      modifiedIds.add(id);

      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'architecture',
        entityId: id,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'architectureNodes',
        docPath,
        entityId: id,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_canvas') {
      const id = opAssignedIds.get(idx)!;
      const docPath = `${base}/canvases/${id}`;
      const record: CanvasMetaRecord = {
        id,
        name: op.name.trim(),
        folder: op.folder?.trim() || 'System Architecture',
        archived: false,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      sim.canvases.push(record);
      sim.canvasContents.set(id, { elements: [], edges: [] });
      addedIds.add(id);
      const { id: _ignore, ...data } = record;
      writes.push({
        type: 'create',
        path: docPath,
        data,
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'canvas',
        entityId: id,
        label: `Canvas "${record.name}"`,
        canvasId: id,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: { name: record.name, folder: record.folder },
      });
      auditEntries.push({
        action: 'create',
        collection: 'canvases',
        docPath,
        entityId: id,
        label: `Canvas "${record.name}"`,
        canvasId: id,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_canvas_meta') {
      const canvasId = resolveRef(op.canvasId, refMap);
      const docPath = `${base}/canvases/${canvasId}`;
      const existing = liveSnap.canvases.find((c) => c.id === canvasId) || null;
      const simTarget = sim.canvases.find((c) => c.id === canvasId) || null;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(op.patch)) {
        if (v === undefined) continue;
        resolvedPatch[k] = v;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) (simTarget as unknown as Record<string, unknown>)[k] = v;
      }
      // Canvas metadata has no `rev`; its Firestore updateTime is the version token, recorded at
      // proposal time (part of the approved hash) and compared again at apply time.
      const liveToken = existing ? updateTimeToken(existing._updateTime) ?? 1 : null;
      const { stale: canvasStale } = checkRevision(
        docPath,
        liveToken,
        undefined,
        `Canvas "${existing?.name || canvasId}"`
      );
      modifiedIds.add(canvasId);
      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'canvas',
        entityId: canvasId,
        label: `Canvas "${existing?.name || canvasId}"`,
        canvasId,
        expectedRev: 1,
        liveRev: existing ? 1 : null,
        stale: canvasStale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'canvases',
        docPath,
        entityId: canvasId,
        label: `Canvas "${existing?.name || canvasId}"`,
        canvasId,
        previousRev: 1,
        newRev: 1,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_canvas_element') {
      const id = opAssignedIds.get(idx)!;
      const canvasId = resolveRef(op.canvasId, refMap);
      const docPath = `${base}/canvases/${canvasId}/elements/${id}`;
      const pos = layoutByCanvas.get(canvasId)?.get(id) || { x: 80, y: 80, width: 240, height: 148 };
      const archEntityId = resolveRef(op.archEntityId, refMap);
      const linkedArch = archEntityId ? sim.archNodes.find((a) => a.id === archEntityId) : undefined;
      const content = sim.canvasContents.get(canvasId) || { elements: [], edges: [] };
      if (!sim.canvasContents.has(canvasId)) sim.canvasContents.set(canvasId, content);

      const record: CanvasElementRecord = {
        id,
        kind: op.kind,
        x: pos.x,
        y: pos.y,
        width: pos.width,
        height: pos.height,
        zIndex: content.elements.length + 1,
        groupId: '',
        archEntityId,
        title: op.title || linkedArch?.name || 'Untitled',
        body: op.body || '',
        umlFields: op.umlFields || linkedArch?.fields || [],
        umlMethods: op.umlMethods || linkedArch?.methods || [],
        pathData: '',
        imageUrl: '',
        style: {
          fill: op.style?.fill ?? '',
          stroke: op.style?.stroke ?? '',
          shapeVariant: op.style?.shapeVariant ?? '',
          collapsed: Boolean(op.style?.collapsed),
        },
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      content.elements.push(record);
      addedIds.add(id);
      const { id: _ignore, ...data } = record;
      writes.push({
        type: 'create',
        path: docPath,
        data,
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'canvas-element',
        entityId: id,
        canvasId,
        label: `${op.kind} "${record.title}"`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: {
          kind: record.kind,
          title: record.title,
          archEntityId: record.archEntityId,
          x: record.x,
          y: record.y,
          width: record.width,
          height: record.height,
          umlFields: record.umlFields,
          umlMethods: record.umlMethods,
        },
      });
      auditEntries.push({
        action: 'create',
        collection: 'elements',
        docPath,
        entityId: id,
        canvasId,
        label: `${op.kind} "${record.title}"`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_canvas_element') {
      const canvasId = resolveRef(op.canvasId, refMap);
      const elementId = resolveRef(op.elementId, refMap);
      const docPath = `${base}/canvases/${canvasId}/elements/${elementId}`;
      const existing =
        liveSnap.canvasContents.get(canvasId)?.elements.find((e) => e.id === elementId) || null;
      const simTarget =
        sim.canvasContents.get(canvasId)?.elements.find((e) => e.id === elementId) || null;
      const label = existing ? `${existing.kind} "${existing.title}"` : elementId;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;

      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, rawVal] of Object.entries(op.patch)) {
        if (rawVal === undefined) continue;
        const val = k === 'archEntityId' ? resolveRef(rawVal as string, refMap) : rawVal;
        resolvedPatch[k] = val;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = val;
          simTarget.rev = newRev;
        }
      }
      modifiedIds.add(elementId);

      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'canvas-element',
        entityId: elementId,
        canvasId,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'elements',
        docPath,
        entityId: elementId,
        canvasId,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_canvas_edge') {
      const id = opAssignedIds.get(idx)!;
      const canvasId = resolveRef(op.canvasId, refMap);
      const sourceId = resolveRef(op.sourceId, refMap);
      const targetId = resolveRef(op.targetId, refMap);
      const docPath = `${base}/canvases/${canvasId}/edges/${id}`;
      const layoutMap = layoutByCanvas.get(canvasId);
      const smart = pickSmartAnchors(layoutMap?.get(sourceId), layoutMap?.get(targetId));
      const content = sim.canvasContents.get(canvasId) || { elements: [], edges: [] };
      if (!sim.canvasContents.has(canvasId)) sim.canvasContents.set(canvasId, content);

      const record: CanvasEdgeRecord = {
        id,
        sourceId,
        targetId,
        sourceAnchor: op.sourceAnchor || smart.sourceAnchor,
        targetAnchor: op.targetAnchor || smart.targetAnchor,
        relationType: op.relationType,
        routing: op.routing || 'orthogonal',
        label: op.label || '',
        sourceMultiplicity: op.sourceMultiplicity || '',
        targetMultiplicity: op.targetMultiplicity || '',
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      content.edges.push(record);
      addedIds.add(id);
      const { id: _ignore, ...data } = record;
      writes.push({
        type: 'create',
        path: docPath,
        data,
        serverTimestampFields: ['createdAt', 'updatedAt'],
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'canvas-edge',
        entityId: id,
        canvasId,
        label: `${op.relationType} (${sourceId} -> ${targetId})`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: {
          sourceId,
          targetId,
          relationType: record.relationType,
          label: record.label,
          sourceAnchor: record.sourceAnchor,
          targetAnchor: record.targetAnchor,
        },
      });
      auditEntries.push({
        action: 'create',
        collection: 'edges',
        docPath,
        entityId: id,
        canvasId,
        label: `${op.relationType} (${sourceId} -> ${targetId})`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_canvas_edge') {
      const canvasId = resolveRef(op.canvasId, refMap);
      const edgeId = resolveRef(op.edgeId, refMap);
      const docPath = `${base}/canvases/${canvasId}/edges/${edgeId}`;
      const existing =
        liveSnap.canvasContents.get(canvasId)?.edges.find((e) => e.id === edgeId) || null;
      const simTarget =
        sim.canvasContents.get(canvasId)?.edges.find((e) => e.id === edgeId) || null;
      const label = existing ? `Edge ${existing.relationType} (${edgeId})` : edgeId;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(op.patch)) {
        if (v === undefined) continue;
        resolvedPatch[k] = v;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = v;
          simTarget.rev = newRev;
        }
      }
      modifiedIds.add(edgeId);
      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'canvas-edge',
        entityId: edgeId,
        canvasId,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'edges',
        docPath,
        entityId: edgeId,
        canvasId,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_game_design_doc') {
      const id = opAssignedIds.get(idx)!;
      const docPath = `${base}/gameDesignDocs/${id}`;
      const record: GameDocRecord = {
        id,
        category: op.category,
        title: op.title.trim(),
        decisionStatus: op.decisionStatus || 'unverified-draft',
        content: op.content || '',
        referenceImages: [],
        embeddedCanvasIds: resolveRefArray(op.embeddedCanvasIds, refMap),
        linkedArchIds: resolveRefArray(op.linkedArchIds, refMap),
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      sim.gameDocs.push(record);
      const { id: _ignore, ...data } = record;
      writes.push({ type: 'create', path: docPath, data, serverTimestampFields: ['createdAt', 'updatedAt'] });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'game-doc',
        entityId: id,
        label: `Game Spec "${record.title}"`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: { category: record.category, title: record.title, decisionStatus: record.decisionStatus },
      });
      auditEntries.push({
        action: 'create',
        collection: 'gameDesignDocs',
        docPath,
        entityId: id,
        label: `Game Spec "${record.title}"`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_game_design_doc') {
      const id = resolveRef(op.id, refMap);
      const docPath = `${base}/gameDesignDocs/${id}`;
      const existing = liveSnap.gameDocs.find((g) => g.id === id) || null;
      const simTarget = sim.gameDocs.find((g) => g.id === id) || null;
      const label = existing ? `Game Spec "${existing.title}"` : id;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, rawVal] of Object.entries(op.patch)) {
        if (rawVal === undefined) continue;
        const val =
          k === 'embeddedCanvasIds' || k === 'linkedArchIds'
            ? resolveRefArray(rawVal as string[], refMap)
            : rawVal;
        resolvedPatch[k] = val;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = val;
          simTarget.rev = newRev;
        }
      }
      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'game-doc',
        entityId: id,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'gameDesignDocs',
        docPath,
        entityId: id,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_work_item') {
      const id = opAssignedIds.get(idx)!;
      const docPath = `${base}/workItems/${id}`;
      const record: WorkItemRecord = {
        id,
        title: op.title.trim(),
        description: op.description || '',
        ownerUid: op.ownerUid || '',
        status: op.status || (op.ownerUid ? 'planned' : 'unassigned'),
        dependencyItemIds: resolveRefArray(op.dependencyItemIds, refMap),
        linkedArchIds: resolveRefArray(op.linkedArchIds, refMap),
        linkedCanvasIds: resolveRefArray(op.linkedCanvasIds, refMap),
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      sim.workItems.push(record);
      const { id: _ignore, ...data } = record;
      writes.push({ type: 'create', path: docPath, data, serverTimestampFields: ['createdAt', 'updatedAt'] });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'work-item',
        entityId: id,
        label: `Task "${record.title}"`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: { title: record.title, status: record.status, ownerUid: record.ownerUid },
      });
      auditEntries.push({
        action: 'create',
        collection: 'workItems',
        docPath,
        entityId: id,
        label: `Task "${record.title}"`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_work_item') {
      const id = resolveRef(op.id, refMap);
      const docPath = `${base}/workItems/${id}`;
      const existing = liveSnap.workItems.find((w) => w.id === id) || null;
      const simTarget = sim.workItems.find((w) => w.id === id) || null;
      const label = existing ? `Task "${existing.title}"` : id;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, rawVal] of Object.entries(op.patch)) {
        if (rawVal === undefined) continue;
        const val =
          k === 'dependencyItemIds' || k === 'linkedArchIds' || k === 'linkedCanvasIds'
            ? resolveRefArray(rawVal as string[], refMap)
            : rawVal;
        resolvedPatch[k] = val;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = val;
          simTarget.rev = newRev;
        }
      }
      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'work-item',
        entityId: id,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'workItems',
        docPath,
        entityId: id,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
      return;
    }

    if (op.op === 'create_notebook_page') {
      const id = opAssignedIds.get(idx)!;
      const docPath = `${base}/notebookPages/${id}`;
      const record: NotebookPageRecord = {
        id,
        folder: op.folder?.trim() || 'Design Discussions',
        title: op.title.trim(),
        kind: op.kind || 'note',
        content: op.content || '',
        embeddedCanvasIds: resolveRefArray(op.embeddedCanvasIds, refMap),
        linkedArchIds: resolveRefArray(op.linkedArchIds, refMap),
        archived: false,
        rev: 1,
        createdBy: ownerUid,
        updatedBy: ownerUid,
      };
      sim.notebookPages.push(record);
      const { id: _ignore, ...data } = record;
      writes.push({ type: 'create', path: docPath, data, serverTimestampFields: ['createdAt', 'updatedAt'] });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'create',
        entityType: 'notebook',
        entityId: id,
        label: `Note "${record.title}"`,
        expectedRev: null,
        liveRev: null,
        stale: false,
        before: null,
        after: { folder: record.folder, title: record.title, kind: record.kind },
      });
      auditEntries.push({
        action: 'create',
        collection: 'notebookPages',
        docPath,
        entityId: id,
        label: `Note "${record.title}"`,
        previousRev: null,
        newRev: 1,
        before: null,
        after: data,
      });
      return;
    }

    if (op.op === 'update_notebook_page') {
      const id = resolveRef(op.id, refMap);
      const docPath = `${base}/notebookPages/${id}`;
      const existing = liveSnap.notebookPages.find((n) => n.id === id) || null;
      const simTarget = sim.notebookPages.find((n) => n.id === id) || null;
      const label = existing ? `Note "${existing.title}"` : id;
      const { expected, stale } = checkRevision(docPath, existing?.rev ?? null, op.expectedRev, label);
      const newRev = (existing?.rev ?? expected) + 1;
      const resolvedPatch: Record<string, unknown> = {};
      const beforeFields: Record<string, unknown> = {};
      for (const [k, rawVal] of Object.entries(op.patch)) {
        if (rawVal === undefined) continue;
        const val =
          k === 'embeddedCanvasIds' || k === 'linkedArchIds'
            ? resolveRefArray(rawVal as string[], refMap)
            : rawVal;
        resolvedPatch[k] = val;
        beforeFields[k] = existing ? (existing as unknown as Record<string, unknown>)[k] : null;
        if (simTarget) {
          (simTarget as unknown as Record<string, unknown>)[k] = val;
          simTarget.rev = newRev;
        }
      }
      writes.push({
        type: 'update',
        path: docPath,
        data: { ...resolvedPatch, rev: newRev, updatedBy: ownerUid },
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: existing?._updateTime,
      });
      diffs.push({
        index: idx,
        op: op.op,
        action: 'update',
        entityType: 'notebook',
        entityId: id,
        label,
        expectedRev: expected,
        liveRev: existing?.rev ?? null,
        stale,
        before: beforeFields,
        after: resolvedPatch,
      });
      auditEntries.push({
        action: 'update',
        collection: 'notebookPages',
        docPath,
        entityId: id,
        label,
        previousRev: existing?.rev ?? expected,
        newRev,
        before: beforeFields,
        after: resolvedPatch,
      });
    }
  });

  // Pass 4: Build Visual Before/After Canvas Previews & Architecture Tree Diff
  const visualCanvases: VisualCanvasDiffPreview[] = [];
  for (const cId of touchedCanvasIds) {
    const beforeContent = liveSnap.canvasContents.get(cId) || { elements: [], edges: [] };
    const afterContent = sim.canvasContents.get(cId) || { elements: [], edges: [] };
    const meta = sim.canvases.find((c) => c.id === cId);
    const isNewCanvas = addedIds.has(cId);

    const mapEl = (
      el: CanvasElementRecord,
      phase: 'before' | 'after'
    ): VisualCanvasElementPreview => ({
      id: el.id,
      kind: el.kind,
      x: el.x,
      y: el.y,
      width: el.width,
      height: el.height,
      title: el.title,
      umlFields: el.umlFields || [],
      umlMethods: el.umlMethods || [],
      archEntityId: el.archEntityId || '',
      changeStatus:
        phase === 'after' && addedIds.has(el.id)
          ? 'added'
          : modifiedIds.has(el.id)
          ? 'modified'
          : 'unchanged',
    });

    const mapEdge = (
      ed: CanvasEdgeRecord,
      phase: 'before' | 'after'
    ): VisualCanvasEdgePreview => ({
      id: ed.id,
      sourceId: ed.sourceId,
      targetId: ed.targetId,
      relationType: ed.relationType,
      label: ed.label || '',
      sourceAnchor: ed.sourceAnchor,
      targetAnchor: ed.targetAnchor,
      changeStatus:
        phase === 'after' && addedIds.has(ed.id)
          ? 'added'
          : modifiedIds.has(ed.id)
          ? 'modified'
          : 'unchanged',
    });

    visualCanvases.push({
      canvasId: cId,
      canvasName: meta?.name || cId,
      isNewCanvas,
      beforeElements: beforeContent.elements.map((e) => mapEl(e, 'before')),
      beforeEdges: beforeContent.edges.map((e) => mapEdge(e, 'before')),
      afterElements: afterContent.elements.map((e) => mapEl(e, 'after')),
      afterEdges: afterContent.edges.map((e) => mapEdge(e, 'after')),
    });
  }

  const architectureDiff: ArchitectureTreeDiffItem[] = sim.archNodes
    .filter((a) => !a.archived)
    .map((a) => ({
      id: a.id,
      parentId: a.parentId,
      kind: a.kind,
      name: a.name,
      status: a.status,
      fields: a.fields || [],
      methods: a.methods || [],
      changeStatus: addedIds.has(a.id)
        ? 'added'
        : modifiedIds.has(a.id)
        ? 'modified'
        : 'unchanged',
    }));

  return {
    writes,
    auditEntries,
    diffs,
    expectedRevisions,
    staleConflicts,
    visualCanvases,
    architectureDiff,
    simulatedSnapshot: sim,
  };
}

// --- Pre-Staging Validation ---

function referencedCanvasIds(ops: ChangesetOp[]): string[] {
  return ops.flatMap((op) => ('canvasId' in op ? [op.canvasId] : []));
}

/**
 * Finds references that do not resolve, or batches whose outcome would be ambiguous.
 * Messages name the operation index so the calling AI can correct itself in one step.
 */
export function findChangesetProblems(
  ops: ChangesetOp[],
  snap: LoadedWorkspaceSnapshot
): string[] {
  const existingCanvases = new Set(referencedCanvasIds(ops).filter((id) => !id.startsWith('$ref:')));
  if (existingCanvases.size > MAX_SNAPSHOT_CANVASES) {
    return [
      `changeset touches ${existingCanvases.size} existing canvases; the limit is ${MAX_SNAPSHOT_CANVASES}, so split it into smaller proposals`,
    ];
  }
  const problems: string[] = [];
  type RefKind = 'architecture' | 'canvas' | 'element' | 'edge' | 'game-doc' | 'work-item' | 'notebook';
  const createKinds: Partial<Record<ChangesetOp['op'], RefKind>> = {
    create_architecture_node: 'architecture',
    create_canvas: 'canvas',
    create_canvas_element: 'element',
    create_canvas_edge: 'edge',
    create_game_design_doc: 'game-doc',
    create_work_item: 'work-item',
    create_notebook_page: 'notebook',
  };

  const created = new Map<string, { kind: RefKind; canvasId?: string }>();
  ops.forEach((op, idx) => {
    const kind = createKinds[op.op];
    if (!kind || !('tempKey' in op) || !op.tempKey) return;
    if (created.has(op.tempKey)) problems.push(`op[${idx}]: duplicate tempKey "${op.tempKey}"`);
    created.set(op.tempKey, { kind, canvasId: 'canvasId' in op ? op.canvasId : undefined });
  });

  const activeIds = (list: Array<{ id: string; archived: boolean }>) =>
    new Set(list.filter((x) => !x.archived).map((x) => x.id));
  const live: Record<Exclude<RefKind, 'element' | 'edge'>, Set<string>> = {
    architecture: activeIds(snap.archNodes),
    canvas: activeIds(snap.canvases),
    'game-doc': activeIds(snap.gameDocs),
    'work-item': activeIds(snap.workItems),
    notebook: activeIds(snap.notebookPages),
  };
  const updated = new Map<string, number>();
  const memberUids = new Set([...snap.workspace.memberUids, ...snap.members.map((m) => m.uid)]);

  ops.forEach((op, idx) => {
    const at = `op[${idx}] ${op.op}`;
    const check = (field: string, ref: string | undefined, kind: RefKind, canvasId?: string) => {
      if (!ref) return;
      if (ref.startsWith('$ref:')) {
        const target = created.get(ref.slice(5));
        if (!target) problems.push(`${at}.${field}: no operation defines tempKey for "${ref}"`);
        else if (target.kind !== kind) {
          problems.push(`${at}.${field}: "${ref}" is a ${target.kind}, expected ${kind}`);
        } else if (canvasId !== undefined && target.canvasId !== canvasId) {
          problems.push(`${at}.${field}: "${ref}" is on a different canvas`);
        }
        return;
      }
      if (kind === 'element' || kind === 'edge') {
        const content = snap.canvasContents.get(canvasId || '');
        const list: Array<{ id: string }> = (kind === 'element' ? content?.elements : content?.edges) || [];
        if (!list.some((x) => x.id === ref)) {
          problems.push(`${at}.${field}: ${kind} "${ref}" not found on canvas "${canvasId}"`);
        }
      } else if (!live[kind].has(ref)) {
        problems.push(`${at}.${field}: ${kind} "${ref}" not found or archived`);
      }
    };
    const checkAll = (field: string, refs: string[] | undefined, kind: RefKind) =>
      (refs || []).forEach((ref) => check(field, ref, kind));

    const canvasId = 'canvasId' in op ? op.canvasId : undefined;
    check('canvasId', canvasId, 'canvas');

    const fields: Record<string, unknown> = 'patch' in op ? op.patch : op;
    const list = (key: string) => fields[key] as string[] | undefined;
    check('parentId', fields.parentId as string | undefined, 'architecture');
    check('archEntityId', fields.archEntityId as string | undefined, 'architecture');
    checkAll('dependencyIds', list('dependencyIds'), 'architecture');
    checkAll('linkedArchIds', list('linkedArchIds'), 'architecture');
    checkAll('embeddedCanvasIds', list('embeddedCanvasIds'), 'canvas');
    checkAll('linkedCanvasIds', list('linkedCanvasIds'), 'canvas');
    checkAll('dependencyItemIds', list('dependencyItemIds'), 'work-item');
    const owner = fields.ownerUid as string | undefined;
    if (owner && !memberUids.has(owner)) {
      problems.push(`${at}.ownerUid: "${owner}" is not a workspace member uid`);
    }
    if (op.op === 'create_canvas_edge') {
      check('sourceId', op.sourceId, 'element', op.canvasId);
      check('targetId', op.targetId, 'element', op.canvasId);
    }

    if ('patch' in op) {
      if (Object.values(op.patch).every((v) => v === undefined)) problems.push(`${at}: patch is empty`);
      const [field, target, kind]: [string, string, RefKind] =
        op.op === 'update_canvas_element'
          ? ['elementId', op.elementId, 'element']
          : op.op === 'update_canvas_edge'
            ? ['edgeId', op.edgeId, 'edge']
            : op.op === 'update_canvas_meta'
              ? ['canvasId', op.canvasId, 'canvas']
              : [
                  'id',
                  op.id,
                  op.op === 'update_architecture_node'
                    ? 'architecture'
                    : op.op === 'update_game_design_doc'
                      ? 'game-doc'
                      : op.op === 'update_work_item'
                        ? 'work-item'
                        : 'notebook',
                ];
      if (target.startsWith('$ref:')) {
        problems.push(`${at}.${field}: cannot update something created in the same changeset; put the values in its create operation`);
      } else if (op.op !== 'update_canvas_meta') {
        check(field, target, kind, kind === 'element' || kind === 'edge' ? canvasId : undefined);
      }
      const key = `${kind}:${canvasId || ''}:${target}`;
      if (updated.has(key)) problems.push(`${at}: "${target}" is already updated by op[${updated.get(key)}]; merge the patches`);
      else updated.set(key, idx);
    }
  });
  return problems;
}

// --- Firestore-Backed Proposal Lifecycle ---

export async function createStagedProposal(
  fs: FirestoreRestClient,
  ownerUid: string,
  rawInput: unknown
): Promise<{ proposalId: string; changesetHash: string; preview: ChangesetPreviewPayload }> {
  const parsed = ProposeChangesetInputSchema.parse(rawInput);
  const proposalId = makeServerId('prop');
  const liveSnap = await loadFullSnapshotForValidation(fs, referencedCanvasIds(parsed.operations));
  const problems = findChangesetProblems(parsed.operations, liveSnap);
  if (problems.length > 0) {
    throw new Error(
      `INVALID_CHANGESET: nothing was staged. Fix and resend: ${problems.slice(0, 20).join(' | ')}${
        problems.length > 20 ? ` | and ${problems.length - 20} more` : ''
      }`
    );
  }
  const compiled = compileChangesetPlan(proposalId, ownerUid, parsed.operations, liveSnap);
  if (compiled.staleConflicts.length > 0) {
    throw new Error(
      `STALE_REVISION: nothing was staged. Re-read these and resend: ${compiled.staleConflicts
        .map((c) => `${c.label} (expected rev ${c.expectedRev}, live rev ${c.liveRev ?? 'missing'})`)
        .join('; ')}`
    );
  }
  // firestore.rules caps both JSON blobs at 200k; the audit log is only written at apply time,
  // so check it now rather than failing after the owner has already approved.
  if (
    JSON.stringify(parsed.operations).length > 190_000 ||
    JSON.stringify(compiled.auditEntries).length > 190_000
  ) {
    throw new Error('CHANGESET_TOO_LARGE: nothing was staged. Split it into smaller proposals.');
  }

  const changesetHash = computeChangesetHash({
    proposalId,
    operations: parsed.operations,
    expectedRevisions: compiled.expectedRevisions,
  });

  await fs.commitWrites([
    {
      type: 'create',
      path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
      data: {
        ownerUid,
        title: parsed.title,
        summary: parsed.summary || '',
        status: 'pending',
        changesetHash,
        operationsJson: JSON.stringify(parsed.operations),
        expectedRevisionsJson: JSON.stringify(compiled.expectedRevisions),
      },
      serverTimestampFields: ['createdAt', 'updatedAt'],
    },
  ]);

  const postApplyValidation = validateArchitectureSnapshot(compiled.simulatedSnapshot);
  const preview: ChangesetPreviewPayload = {
    proposalId,
    title: parsed.title,
    summary: parsed.summary || '',
    status: 'pending',
    changesetHash,
    approvedHash: null,
    canApply: false,
    staleConflicts: compiled.staleConflicts,
    diffs: compiled.diffs,
    visualCanvases: compiled.visualCanvases,
    architectureDiff: compiled.architectureDiff,
    postApplyValidation,
    introducedIssues: diffValidationIssues(validateArchitectureSnapshot(liveSnap), postApplyValidation),
  };

  return { proposalId, changesetHash, preview };
}

export async function buildProposalPreview(
  fs: FirestoreRestClient,
  ownerUid: string,
  proposalId: string
): Promise<ChangesetPreviewPayload | null> {
  const proposal = await fs.getDoc<StoredProposalDoc>(
    `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`
  );
  if (!proposal) return null;

  const ops = JSON.parse(proposal.operationsJson) as ChangesetOp[];
  const expectedRevs = JSON.parse(proposal.expectedRevisionsJson || '{}') as Record<string, number>;
  const liveSnap = await loadFullSnapshotForValidation(fs, referencedCanvasIds(ops));
  const compiled = compileChangesetPlan(proposal.id, ownerUid, ops, liveSnap, expectedRevs);

  // An applied changeset is already part of live data. Simulating it again would report its own
  // revision bumps as conflicts and its own creations as duplicates, so describe what happened instead.
  if (proposal.status === 'applied') {
    const audit = proposal.appliedAuditId
      ? await fs.getDoc<StoredAuditDoc>(`workspaces/${WORKSPACE_ID}/mcpAuditLogs/${proposal.appliedAuditId}`)
      : null;
    // Audit entries are written one per operation, in operation order. Old logs may be pruned.
    const entries = audit ? (JSON.parse(audit.entriesJson) as AuditEntityEntry[]) : [];
    return {
      proposalId: proposal.id,
      title: proposal.title,
      summary: proposal.summary,
      status: proposal.status,
      changesetHash: proposal.changesetHash,
      approvedHash: proposal.approvedHash || null,
      canApply: false,
      staleConflicts: [],
      diffs: compiled.diffs.map((d, i) => ({
        ...d,
        label: entries[i]?.label ?? d.label,
        stale: false,
        before: entries[i]?.before ?? null,
      })),
      visualCanvases: [],
      architectureDiff: [],
      postApplyValidation: validateArchitectureSnapshot(liveSnap),
      introducedIssues: [],
    };
  }

  const postApplyValidation = validateArchitectureSnapshot(compiled.simulatedSnapshot);

  const hashMatches =
    Boolean(proposal.approvedHash) &&
    timingSafeEqualStr(proposal.approvedHash!, proposal.changesetHash);

  return {
    proposalId: proposal.id,
    title: proposal.title,
    summary: proposal.summary,
    status: proposal.status,
    changesetHash: proposal.changesetHash,
    approvedHash: proposal.approvedHash || null,
    canApply:
      proposal.status === 'approved' &&
      hashMatches &&
      compiled.staleConflicts.length === 0,
    staleConflicts: compiled.staleConflicts,
    diffs: compiled.diffs,
    visualCanvases: compiled.visualCanvases,
    architectureDiff: compiled.architectureDiff,
    postApplyValidation,
    introducedIssues: diffValidationIssues(validateArchitectureSnapshot(liveSnap), postApplyValidation),
  };
}

/**
 * STRICTLY HUMAN-ONLY APPROVAL (only invoked by interactive owner browser endpoint).
 * Binds approval cryptographically to the exact reviewed SHA-256 changesetHash.
 */
export async function approveProposalByHuman(
  fs: FirestoreRestClient,
  ownerUid: string,
  proposalId: string,
  reviewedHash?: string
): Promise<{ proposalId: string; status: 'approved'; approvedHash: string }> {
  const proposal = await fs.getDoc<StoredProposalDoc>(
    `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`
  );
  if (!proposal) throw new Error('Proposal not found.');
  if (proposal.status !== 'pending') {
    throw new Error(`Proposal cannot be approved from status "${proposal.status}".`);
  }
  if (reviewedHash && !timingSafeEqualStr(reviewedHash, proposal.changesetHash)) {
    throw new Error('Changeset hash mismatch — please refresh the preview before approving.');
  }

  // Re-verify live revisions so we never approve an already-stale proposal
  const preview = await buildProposalPreview(fs, ownerUid, proposalId);
  if (!preview || preview.staleConflicts.length > 0) {
    await fs.commitWrites([
      {
        type: 'update',
        path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
        data: {
          status: 'stale',
          errorMessage: 'Workspace data changed before approval; generate a new proposal.',
        },
        serverTimestampFields: ['updatedAt'],
      },
    ]);
    throw new Error('STALE_REVISION: Workspace data changed before approval. A fresh preview is required.');
  }

  await fs.commitWrites([
    {
      type: 'update',
      path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
      data: {
        status: 'approved',
        approvedHash: proposal.changesetHash,
        approvedByUid: ownerUid,
      },
      serverTimestampFields: ['approvedAt', 'updatedAt'],
    },
  ]);

  return { proposalId, status: 'approved', approvedHash: proposal.changesetHash };
}

export async function rejectProposalByHuman(
  fs: FirestoreRestClient,
  proposalId: string
): Promise<void> {
  const proposal = await fs.getDoc<StoredProposalDoc>(
    `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`
  );
  if (!proposal) throw new Error('Proposal not found.');
  if (proposal.status !== 'pending' && proposal.status !== 'approved') {
    throw new Error(`Proposal cannot be rejected from status "${proposal.status}".`);
  }
  await fs.commitWrites([
    {
      type: 'update',
      path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
      data: { status: 'rejected' },
      serverTimestampFields: ['updatedAt'],
    },
  ]);
}

/**
 * Applies an explicitly human-approved changeset atomically with live revision checks,
 * tamper-proof hash re-verification, and bounded audit logging.
 */
/**
 * Firestore `updateTime` (RFC 3339 with 0-9 fractional digits) as exact integer microseconds.
 * Firestore stores microsecond precision and current epoch microseconds are < 2^53, so the value is
 * exact. Used as the version token for documents without a `rev` field (canvas metadata).
 */
export function updateTimeToken(t: string | undefined): number | null {
  if (!t) return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(t);
  if (!m) return null;
  const minuteMs = Date.parse(`${m[1]}:00${m[4]}`);
  if (Number.isNaN(minuteMs)) return null;
  const micros = Number((m[3] || '').padEnd(6, '0').slice(0, 6) || '0');
  return minuteMs * 1000 + Number(m[2]) * 1_000_000 + micros;
}

export async function applyApprovedProposal(
  fs: FirestoreRestClient,
  ownerUid: string,
  proposalId: string,
  source: 'mcp' | 'human'
): Promise<{ auditId: string; appliedCount: number; changesetHash: string }> {
  const proposal = await fs.getDoc<StoredProposalDoc>(
    `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`
  );
  if (!proposal) throw new Error('Proposal not found.');
  if (proposal.status !== 'approved') {
    throw new Error(
      `APPROVAL_REQUIRED: Proposal "${proposalId}" has status "${proposal.status}". The owner must explicitly approve it in Heckmeck Studio before it can be applied.`
    );
  }
  if (!proposal.approvedHash || proposal.approvedByUid !== ownerUid) {
    throw new Error('APPROVAL_INVALID: Missing verified human approval metadata.');
  }

  const ops = JSON.parse(proposal.operationsJson) as ChangesetOp[];
  const expectedRevs = JSON.parse(proposal.expectedRevisionsJson || '{}') as Record<string, number>;
  const recomputedHash = computeChangesetHash({
    proposalId: proposal.id,
    operations: ops,
    expectedRevisions: expectedRevs,
  });

  if (
    !timingSafeEqualStr(recomputedHash, proposal.changesetHash) ||
    !timingSafeEqualStr(recomputedHash, proposal.approvedHash)
  ) {
    throw new Error('CHANGESET_TAMPERED: Stored changeset hash no longer matches approved hash.');
  }

  const liveSnap = await loadFullSnapshotForValidation(fs, referencedCanvasIds(ops));
  const compiled = compileChangesetPlan(proposal.id, ownerUid, ops, liveSnap, expectedRevs);

  if (compiled.staleConflicts.length > 0) {
    await fs.commitWrites([
      {
        type: 'update',
        path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
        data: {
          status: 'stale',
          errorMessage: `Stale revisions detected on ${compiled.staleConflicts.map((c) => c.label).join(', ')}`,
        },
        serverTimestampFields: ['updatedAt'],
      },
    ]);
    throw new Error(
      `STALE_REVISION: Workspace changed after preview (${compiled.staleConflicts
        .map((c) => `${c.label}: expected rev ${c.expectedRev}, live rev ${c.liveRev ?? 'missing'}`)
        .join('; ')}). Approval invalidated — create a fresh proposal.`
    );
  }

  const auditId = makeServerId('aud');
  const allWrites: AtomicCommitWrite[] = [
    ...compiled.writes,
    ...compiled.writes.map((write, i) => {
      const entry = compiled.auditEntries[i];
      if (entry.docPath !== write.path) throw Error('Mismatched audit entry');
      return proposalEvent(write, entry.before ? { label: entry.label, ...entry.before } : undefined, ownerUid, proposalId);
    }),
    {
      type: 'update',
      path: `workspaces/${WORKSPACE_ID}/mcpProposals/${proposalId}`,
      data: {
        status: 'applied',
        appliedAuditId: auditId,
      },
      serverTimestampFields: ['appliedAt', 'updatedAt'],
    },
    {
      type: 'create',
      path: `workspaces/${WORKSPACE_ID}/mcpAuditLogs/${auditId}`,
      data: {
        ownerUid,
        source,
        changesetId: proposalId,
        changesetHash: proposal.changesetHash,
        title: proposal.title,
        result: 'applied',
        entriesJson: JSON.stringify(compiled.auditEntries),
        affectedCount: compiled.auditEntries.length,
      },
      serverTimestampFields: ['createdAt', 'updatedAt'],
    },
  ];

  // Single atomic Firestore commit with updateTime preconditions!
  await fs.commitWrites(allWrites);

  // Bounded retention: keep at most 100 audit logs (best-effort, non-blocking)
  pruneOldAuditLogs(fs, 100).catch(() => {});

  return {
    auditId,
    appliedCount: compiled.auditEntries.length,
    changesetHash: proposal.changesetHash,
  };
}

async function pruneOldAuditLogs(fs: FirestoreRestClient, maxKeep: number): Promise<void> {
  const logs = await fs.listDocs<StoredAuditDoc>(`workspaces/${WORKSPACE_ID}/mcpAuditLogs`, 150);
  if (logs.length <= maxKeep) return;
  const sorted = [...logs].sort((a, b) =>
    String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );
  const toDelete = sorted.slice(maxKeep);
  await fs.commitWrites(
    toDelete.map((d) => ({
      type: 'delete' as const,
      path: `workspaces/${WORKSPACE_ID}/mcpAuditLogs/${d.id}`,
    }))
  );
}

// --- Concurrency-Safe Rollback ---

export interface RollbackCheckItem {
  docPath: string;
  entityId: string;
  label: string;
  action: 'create' | 'update';
  appliedNewRev: number;
  liveRev: number | null;
  hasConcurrentHumanEdit: boolean;
  reason?: string;
}

export async function inspectAuditRollback(
  fs: FirestoreRestClient,
  auditId: string
): Promise<{
  audit: StoredAuditDoc;
  items: RollbackCheckItem[];
  conflictCount: number;
  safeCount: number;
}> {
  const audit = await fs.getDoc<StoredAuditDoc>(`workspaces/${WORKSPACE_ID}/mcpAuditLogs/${auditId}`);
  if (!audit) throw new Error('Audit record not found.');
  const entries = JSON.parse(audit.entriesJson) as AuditEntityEntry[];

  const items: RollbackCheckItem[] = await Promise.all(
    entries.map(async (entry) => {
      const liveDoc = await fs.getDoc<Record<string, unknown>>(entry.docPath);
      const liveRev =
        liveDoc && typeof liveDoc.rev === 'number'
          ? liveDoc.rev
          : liveDoc
          ? 1
          : null;

      if (!liveDoc) {
        return {
          docPath: entry.docPath,
          entityId: entry.entityId,
          label: entry.label,
          action: entry.action,
          appliedNewRev: entry.newRev,
          liveRev: null,
          hasConcurrentHumanEdit: true,
          reason: 'Document was removed or no longer exists.',
        };
      }

      const concurrent = liveRev !== entry.newRev;
      return {
        docPath: entry.docPath,
        entityId: entry.entityId,
        label: entry.label,
        action: entry.action,
        appliedNewRev: entry.newRev,
        liveRev,
        hasConcurrentHumanEdit: concurrent,
        reason: concurrent
          ? `Modified since MCP changeset (applied rev ${entry.newRev}, current live rev ${liveRev}).`
          : undefined,
      };
    })
  );

  const conflictCount = items.filter((i) => i.hasConcurrentHumanEdit).length;
  return {
    audit,
    items,
    conflictCount,
    safeCount: items.length - conflictCount,
  };
}

/**
 * Concurrency-safe rollback: NEVER silently overwrites a teammate's newer edit.
 * If concurrent edits exist and allowPartial !== true, aborts with a clear conflict report.
 */
export async function executeSafeRollback(
  fs: FirestoreRestClient,
  ownerUid: string,
  auditId: string,
  allowPartial = false
): Promise<{
  rolledBackCount: number;
  skippedConflicts: RollbackCheckItem[];
  result: 'rolled_back' | 'partial_rollback';
}> {
  const inspection = await inspectAuditRollback(fs, auditId);
  if (inspection.audit.result === 'rolled_back') {
    throw new Error('This changeset has already been rolled back.');
  }
  if (inspection.conflictCount > 0 && !allowPartial) {
    throw new Error(
      `CONCURRENT_EDIT_CONFLICT: ${inspection.conflictCount} entity(ies) were edited after this changeset. Confirm partial rollback to restore only untouched entities.`
    );
  }

  const entries = JSON.parse(inspection.audit.entriesJson) as AuditEntityEntry[];
  const conflictPaths = new Set(
    inspection.items.filter((i) => i.hasConcurrentHumanEdit).map((i) => i.docPath)
  );
  const writes: AtomicCommitWrite[] = [];
  const events: AtomicCommitWrite[] = [];

  for (const entry of entries) {
    if (conflictPaths.has(entry.docPath)) continue;
    const liveDoc = await fs.getDoc<Record<string, unknown>>(entry.docPath);
    if (!liveDoc) continue;
    const liveRev = typeof liveDoc.rev === 'number' ? liveDoc.rev : 1;
    if (liveRev !== entry.newRev) continue; // double-check race guard

    const start = writes.length;
    if (entry.action === 'update' && entry.before) {
      const restoreData: Record<string, unknown> = {
        ...entry.before,
        updatedBy: ownerUid,
      };
      if (entry.collection !== 'canvases') {
        restoreData.rev = liveRev + 1;
      }
      writes.push({
        type: 'update',
        path: entry.docPath,
        data: restoreData,
        serverTimestampFields: ['updatedAt'],
        expectedUpdateTime: liveDoc._updateTime as string | undefined,
      });
    } else if (entry.action === 'create') {
      // Soft-archive top-level created entities; delete newly created canvas elements/edges that have no teammate edits
      if (entry.collection === 'elements' || entry.collection === 'edges') {
        writes.push({
          type: 'delete',
          path: entry.docPath,
          expectedUpdateTime: liveDoc._updateTime as string | undefined,
        });
      } else {
        const archiveData: Record<string, unknown> = {
          archived: true,
          updatedBy: ownerUid,
        };
        if (entry.collection !== 'canvases') {
          archiveData.rev = liveRev + 1;
        }
        writes.push({
          type: 'update',
          path: entry.docPath,
          data: archiveData,
          serverTimestampFields: ['updatedAt'],
          expectedUpdateTime: liveDoc._updateTime as string | undefined,
        });
      }
    }
    if (writes.length > start) events.push(proposalEvent(writes[start], liveDoc, ownerUid, inspection.audit.changesetId, true));
  }

  const result: 'rolled_back' | 'partial_rollback' =
    conflictPaths.size > 0 ? 'partial_rollback' : 'rolled_back';
  const summary =
    conflictPaths.size > 0
      ? `Rolled back ${writes.length} untouched entity(ies); preserved ${conflictPaths.size} entity(ies) with newer human edits.`
      : `Rolled back all ${writes.length} entity(ies) cleanly.`;

  writes.push({
    type: 'update',
    path: `workspaces/${WORKSPACE_ID}/mcpAuditLogs/${auditId}`,
    data: {
      result,
      rollbackSummary: summary,
    },
    serverTimestampFields: ['rolledBackAt', 'updatedAt'],
  });

  await fs.commitWrites([...writes, ...events]);

  return {
    rolledBackCount: writes.length - 1,
    skippedConflicts: inspection.items.filter((i) => i.hasConcurrentHumanEdit),
    result,
  };
}
