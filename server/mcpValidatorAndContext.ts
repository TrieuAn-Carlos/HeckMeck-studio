import { WORKSPACE_ID } from './mcpConfig.ts';
import type { FirestoreRestClient } from './firebaseAuthRest.ts';

export interface ArchNodeRecord {
  id: string;
  parentId: string;
  kind: string;
  name: string;
  purpose: string;
  responsibilities: string[];
  fields: string[];
  methods: string[];
  dependencyIds: string[];
  designNotes: string;
  ownerUid: string;
  status: string;
  sortOrder: number;
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface CanvasMetaRecord {
  id: string;
  name: string;
  folder: string;
  archived: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface CanvasElementRecord {
  id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  groupId: string;
  archEntityId: string;
  title: string;
  body: string;
  umlFields: string[];
  umlMethods: string[];
  pathData: string;
  imageUrl: string;
  style: {
    fill?: string;
    stroke?: string;
    shapeVariant?: string;
    collapsed?: boolean;
  };
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface CanvasEdgeRecord {
  id: string;
  sourceId: string;
  targetId: string;
  sourceAnchor: string;
  targetAnchor: string;
  relationType: string;
  routing: string;
  label: string;
  sourceMultiplicity: string;
  targetMultiplicity: string;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface GameDocRecord {
  id: string;
  category: string;
  title: string;
  decisionStatus: string;
  content: string;
  referenceImages: string[];
  embeddedCanvasIds: string[];
  linkedArchIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface WorkItemRecord {
  id: string;
  title: string;
  description: string;
  ownerUid: string;
  status: string;
  dependencyItemIds: string[];
  linkedArchIds: string[];
  linkedCanvasIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface NotebookPageRecord {
  id: string;
  folder: string;
  title: string;
  kind: string;
  content: string;
  embeddedCanvasIds: string[];
  linkedArchIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt?: string;
  updatedAt?: string;
  _updateTime?: string;
}

export interface WorkspaceMemberRecord {
  id: string;
  uid: string;
  displayName: string;
  roleLabel: string;
  color: string;
}

export interface LoadedWorkspaceSnapshot {
  workspace: { id: string; title: string; ownerUid: string; memberUids: string[] };
  members: WorkspaceMemberRecord[];
  canvases: CanvasMetaRecord[];
  canvasContents: Map<string, { elements: CanvasElementRecord[]; edges: CanvasEdgeRecord[] }>;
  archNodes: ArchNodeRecord[];
  gameDocs: GameDocRecord[];
  workItems: WorkItemRecord[];
  notebookPages: NotebookPageRecord[];
}

export interface CoreCollections {
  workspace: { id: string; title: string; ownerUid: string; memberUids: string[] };
  members: WorkspaceMemberRecord[];
  canvases: CanvasMetaRecord[];
  archNodes: ArchNodeRecord[];
  gameDocs: GameDocRecord[];
  workItems: WorkItemRecord[];
  notebookPages: NotebookPageRecord[];
}

const COLLECTIONS = {
  members: { path: 'members', max: 10 },
  canvases: { path: 'canvases', max: 500 },
  archNodes: { path: 'architectureNodes', max: 1000 },
  gameDocs: { path: 'gameDesignDocs', max: 500 },
  workItems: { path: 'workItems', max: 500 },
  notebookPages: { path: 'notebookPages', max: 500 },
} as const;
export type CollectionKey = keyof typeof COLLECTIONS;

const MAX_CANVAS_ITEMS = 1000;

/** Loads one collection. Use this for single-room reads: every document costs Firestore quota. */
export async function loadCollection<K extends CollectionKey>(
  fs: FirestoreRestClient,
  key: K
): Promise<CoreCollections[K]> {
  const { path, max } = COLLECTIONS[key];
  return (await fs.listDocs(`workspaces/${WORKSPACE_ID}/${path}`, max)) as unknown as CoreCollections[K];
}

export async function loadCoreCollections(fs: FirestoreRestClient): Promise<CoreCollections> {
  const [ws, members, canvases, archNodes, gameDocs, workItems, notebookPages] = await Promise.all([
    fs.getDoc<{ title: string; ownerUid: string; memberUids: string[] }>(`workspaces/${WORKSPACE_ID}`),
    loadCollection(fs, 'members'),
    loadCollection(fs, 'canvases'),
    loadCollection(fs, 'archNodes'),
    loadCollection(fs, 'gameDocs'),
    loadCollection(fs, 'workItems'),
    loadCollection(fs, 'notebookPages'),
  ]);

  if (!ws) {
    throw new Error('Workspace not found.');
  }

  return {
    workspace: {
      id: ws.id,
      title: ws.title,
      ownerUid: ws.ownerUid,
      memberUids: ws.memberUids || [],
    },
    members,
    canvases,
    archNodes,
    gameDocs,
    workItems,
    notebookPages,
  };
}

export async function loadCanvasContent(
  fs: FirestoreRestClient,
  canvasId: string
): Promise<{ elements: CanvasElementRecord[]; edges: CanvasEdgeRecord[] }> {
  const base = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}`;
  const [elements, edges] = await Promise.all([
    fs.listDocs<CanvasElementRecord>(`${base}/elements`, MAX_CANVAS_ITEMS),
    fs.listDocs<CanvasEdgeRecord>(`${base}/edges`, MAX_CANVAS_ITEMS),
  ]);
  return { elements, edges };
}

/**
 * Canvas contents cost two fetches each, and Cloudflare's free plan allows 50 subrequests per
 * request. Applying a changeset needs up to 15 besides canvases (auth, core, commit, audit pruning).
 * `priorityCanvasIds` are always loaded first so a changeset never misses the canvas it edits.
 */
export const MAX_SNAPSHOT_CANVASES = 16;

export async function loadFullSnapshotForValidation(
  fs: FirestoreRestClient,
  priorityCanvasIds: Iterable<string> = [],
  preloaded?: CoreCollections
): Promise<LoadedWorkspaceSnapshot> {
  const core = preloaded || (await loadCoreCollections(fs));
  const priority = new Set(priorityCanvasIds);
  const activeCanvases = core.canvases.filter((c) => !c.archived);
  const selected = [
    ...activeCanvases.filter((c) => priority.has(c.id)),
    ...activeCanvases.filter((c) => !priority.has(c.id)),
  ].slice(0, MAX_SNAPSHOT_CANVASES);
  const canvasContents = new Map<
    string,
    { elements: CanvasElementRecord[]; edges: CanvasEdgeRecord[] }
  >();

  await Promise.all(
    selected.map(async (c) => {
      const content = await loadCanvasContent(fs, c.id);
      canvasContents.set(c.id, content);
    })
  );

  return { ...core, canvasContents };
}

/** Names everything the snapshot could not cover, so "no errors" is never reported on partial data. */
export function describeSnapshotGaps(snap: LoadedWorkspaceSnapshot): string[] {
  const gaps: string[] = [];
  const skipped = snap.canvases.filter((c) => !c.archived && !snap.canvasContents.has(c.id));
  if (skipped.length > 0) {
    gaps.push(`Contents not checked for ${skipped.length} canvas(es): ${skipped.map((c) => c.id).join(', ')}`);
  }
  for (const key of Object.keys(COLLECTIONS) as CollectionKey[]) {
    if (key !== 'members' && snap[key].length >= COLLECTIONS[key].max) {
      gaps.push(`Only the first ${COLLECTIONS[key].max} ${COLLECTIONS[key].path} were read.`);
    }
  }
  for (const [id, content] of snap.canvasContents) {
    if (content.elements.length >= MAX_CANVAS_ITEMS || content.edges.length >= MAX_CANVAS_ITEMS) {
      gaps.push(`Canvas ${id} has more than ${MAX_CANVAS_ITEMS} elements or edges; the rest were not read.`);
    }
  }
  return gaps;
}

/** Pages by item count AND size, so one page can never flood the model's context. */
export function paginateList<T>(
  items: T[],
  limit = 50,
  cursor?: string,
  maxChars = 24_000
): { items: T[]; total: number; nextCursor: string | null } {
  const safeLimit = Math.max(1, Math.min(100, limit));
  const offset = cursor ? Math.max(0, Number.parseInt(cursor, 10) || 0) : 0;
  const page: T[] = [];
  let chars = 0;
  for (const item of items.slice(offset, offset + safeLimit)) {
    chars += JSON.stringify(item).length;
    if (page.length > 0 && chars > maxChars) break;
    page.push(item);
  }
  const nextOffset = offset + page.length;
  return {
    items: page,
    total: items.length,
    nextCursor: nextOffset < items.length ? String(nextOffset) : null,
  };
}

export function buildQualifiedArchPath(
  nodeId: string,
  archMap: Map<string, ArchNodeRecord>
): string {
  const parts: string[] = [];
  const visited = new Set<string>();
  let cur = archMap.get(nodeId);
  while (cur && !visited.has(cur.id)) {
    visited.add(cur.id);
    parts.unshift(cur.name);
    cur = cur.parentId ? archMap.get(cur.parentId) : undefined;
  }
  return parts.join(' / ');
}

/** Compact index of the workspace: enough to pick ids, never document bodies. */
export async function buildProjectContext(fs: FirestoreRestClient) {
  const core = await loadCoreCollections(fs);
  const active = <T extends { archived: boolean }>(list: T[]) => list.filter((x) => !x.archived);
  const arch = active(core.archNodes);
  const canvases = active(core.canvases);
  const gameDocs = active(core.gameDocs);
  const workItems = active(core.workItems);
  const notes = active(core.notebookPages);

  return {
    workspace: {
      id: core.workspace.id,
      title: core.workspace.title,
      members: core.members.map((m) => ({
        uid: m.uid,
        displayName: m.displayName,
        roleLabel: m.roleLabel,
      })),
    },
    counts: {
      canvases: canvases.length,
      architectureNodes: arch.length,
      gameDesignDocs: gameDocs.length,
      workItems: workItems.length,
      notebookPages: notes.length,
    },
    architecture: arch.map((a) => ({
      id: a.id,
      parentId: a.parentId,
      kind: a.kind,
      name: a.name,
      status: a.status,
    })),
    canvases: canvases.map((c) => ({ id: c.id, name: c.name, folder: c.folder })),
    gameDesignDocs: gameDocs.map((g) => ({
      id: g.id,
      title: g.title,
      category: g.category,
      decisionStatus: g.decisionStatus,
    })),
    workItems: workItems.map((w) => ({
      id: w.id,
      title: w.title,
      status: w.status,
      ownerUid: w.ownerUid,
    })),
    notebookPages: notes.map((n) => ({ id: n.id, title: n.title, folder: n.folder, kind: n.kind })),
  };
}

export async function buildEntityContext(
  fs: FirestoreRestClient,
  params: { archEntityId?: string; canvasId?: string; elementId?: string }
) {
  const core = await loadCoreCollections(fs);
  // Reject unknown ids before paying for every canvas's contents.
  if (params.archEntityId && !core.archNodes.some((a) => a.id === params.archEntityId)) return null;
  if (!params.archEntityId && !core.canvases.some((c) => c.id === params.canvasId && !c.archived)) return null;
  const snap = await loadFullSnapshotForValidation(fs, params.canvasId ? [params.canvasId] : [], core);
  const archMap = new Map(snap.archNodes.map((a) => [a.id, a]));

  let targetArchId = params.archEntityId || '';
  let targetCanvasElement: { canvasId: string; element: CanvasElementRecord } | null = null;

  if (!targetArchId && params.canvasId && params.elementId) {
    const content = snap.canvasContents.get(params.canvasId);
    const el = content?.elements.find((e) => e.id === params.elementId) || null;
    if (!el) return null;
    targetCanvasElement = { canvasId: params.canvasId, element: el };
    targetArchId = el.archEntityId || '';
  }

  const archNode = targetArchId ? archMap.get(targetArchId) || null : null;
  if (!archNode && !targetCanvasElement) return null;

  // Find every UML representation across canvases
  const umlOccurrences: Array<{
    canvasId: string;
    canvasName: string;
    elementId: string;
    kind: string;
    title: string;
    x: number;
    y: number;
    rev: number;
    connectedEdges: Array<{
      edgeId: string;
      relationType: string;
      direction: 'outgoing' | 'incoming';
      peerElementId: string;
      peerTitle: string;
      peerArchEntityId: string;
    }>;
  }> = [];

  for (const c of snap.canvases.filter((x) => !x.archived)) {
    const content = snap.canvasContents.get(c.id);
    if (!content) continue;
    const elMap = new Map(content.elements.map((e) => [e.id, e]));
    for (const el of content.elements) {
      const matches =
        (targetArchId && el.archEntityId === targetArchId) ||
        (targetCanvasElement &&
          targetCanvasElement.canvasId === c.id &&
          targetCanvasElement.element.id === el.id);
      if (!matches) continue;
      const connectedEdges = content.edges
        .filter((ed) => ed.sourceId === el.id || ed.targetId === el.id)
        .map((ed) => {
          const isOut = ed.sourceId === el.id;
          const peer = elMap.get(isOut ? ed.targetId : ed.sourceId);
          return {
            edgeId: ed.id,
            relationType: ed.relationType,
            direction: isOut ? ('outgoing' as const) : ('incoming' as const),
            peerElementId: peer?.id || (isOut ? ed.targetId : ed.sourceId),
            peerTitle: peer?.title || '(missing)',
            peerArchEntityId: peer?.archEntityId || '',
          };
        });

      umlOccurrences.push({
        canvasId: c.id,
        canvasName: c.name,
        elementId: el.id,
        kind: el.kind,
        title: el.title,
        x: el.x,
        y: el.y,
        rev: el.rev,
        connectedEdges,
      });
    }
  }

  const children = archNode
    ? snap.archNodes
        .filter((a) => !a.archived && a.parentId === archNode.id)
        .map((a) => ({ id: a.id, name: a.name, kind: a.kind, status: a.status, rev: a.rev }))
    : [];
  const dependencies = archNode
    ? archNode.dependencyIds.map((depId) => {
        const d = archMap.get(depId);
        return { id: depId, name: d?.name || '(missing)', kind: d?.kind || 'unknown', rev: d?.rev || 0 };
      })
    : [];
  const dependents = archNode
    ? snap.archNodes
        .filter((a) => !a.archived && a.dependencyIds.includes(archNode.id))
        .map((a) => ({ id: a.id, name: a.name, kind: a.kind, rev: a.rev }))
    : [];

  return {
    entity: archNode
      ? {
          id: archNode.id,
          path: buildQualifiedArchPath(archNode.id, archMap),
          parentId: archNode.parentId,
          kind: archNode.kind,
          name: archNode.name,
          purpose: archNode.purpose,
          responsibilities: archNode.responsibilities,
          fields: archNode.fields,
          methods: archNode.methods,
          designNotes: archNode.designNotes,
          ownerUid: archNode.ownerUid,
          status: archNode.status,
          rev: archNode.rev,
        }
      : null,
    canvasElement: targetCanvasElement
      ? {
          canvasId: targetCanvasElement.canvasId,
          id: targetCanvasElement.element.id,
          kind: targetCanvasElement.element.kind,
          title: targetCanvasElement.element.title,
          body: targetCanvasElement.element.body,
          archEntityId: targetCanvasElement.element.archEntityId,
          umlFields: targetCanvasElement.element.umlFields,
          umlMethods: targetCanvasElement.element.umlMethods,
          rev: targetCanvasElement.element.rev,
        }
      : null,
    coverageGaps: describeSnapshotGaps(snap),
    children,
    dependencies,
    dependents,
    umlOccurrences,
    linkedGameDesignDocs: targetArchId
      ? snap.gameDocs
          .filter((g) => !g.archived && g.linkedArchIds.includes(targetArchId))
          .map((g) => ({ id: g.id, title: g.title, category: g.category, decisionStatus: g.decisionStatus, rev: g.rev }))
      : [],
    linkedWorkItems: targetArchId
      ? snap.workItems
          .filter((w) => !w.archived && w.linkedArchIds.includes(targetArchId))
          .map((w) => ({ id: w.id, title: w.title, status: w.status, ownerUid: w.ownerUid, rev: w.rev }))
      : [],
    linkedNotebookPages: targetArchId
      ? snap.notebookPages
          .filter((n) => !n.archived && n.linkedArchIds.includes(targetArchId))
          .map((n) => ({ id: n.id, title: n.title, folder: n.folder, kind: n.kind, rev: n.rev }))
      : [],
  };
}

export function buildArchitectureSubtree(archNodes: ArchNodeRecord[], rootId?: string) {
  const active = archNodes.filter((a) => !a.archived);
  const byParent = new Map<string, ArchNodeRecord[]>();
  for (const n of active) {
    const p = n.parentId || '';
    const arr = byParent.get(p) || [];
    arr.push(n);
    byParent.set(p, arr);
  }
  for (const list of byParent.values()) {
    list.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  }

  const visited = new Set<string>();
  const buildNode = (n: ArchNodeRecord): Record<string, unknown> => {
    if (visited.has(n.id)) {
      return { id: n.id, name: n.name, kind: n.kind, cycleRef: true };
    }
    visited.add(n.id);
    const children = (byParent.get(n.id) || []).map((c) => buildNode(c));
    return {
      id: n.id,
      kind: n.kind,
      name: n.name,
      status: n.status,
      dependencyIds: n.dependencyIds,
      rev: n.rev,
      children,
    };
  };

  if (rootId) {
    const root = active.find((a) => a.id === rootId);
    if (!root) return null;
    return buildNode(root);
  }

  return (byParent.get('') || []).map((r) => buildNode(r));
}

// --- Deterministic Architecture Validation ---

export interface ValidationIssue {
  code: string;
  severity: 'error' | 'advisory';
  message: string;
  entityType: 'architecture' | 'canvas-element' | 'canvas-edge' | 'game-doc' | 'work-item' | 'notebook';
  entityId: string;
  canvasId?: string;
  relatedIds?: string[];
}

export interface ArchitectureValidationReport {
  disclaimer: string;
  summary: {
    confirmedErrors: number;
    advisoryWarnings: number;
    checkedArchitectureNodes: number;
    checkedCanvases: number;
  };
  confirmedErrors: ValidationIssue[];
  advisoryWarnings: ValidationIssue[];
}

const VALID_PARENT_KINDS: Record<string, string[]> = {
  layer: [''],
  module: ['', 'layer'],
  package: ['', 'layer', 'module', 'package'],
  folder: ['', 'layer', 'module', 'package', 'folder'],
  file: ['', 'layer', 'module', 'package', 'folder'],
  class: ['', 'layer', 'module', 'package', 'folder', 'file', 'class'],
  interface: ['', 'layer', 'module', 'package', 'folder', 'file', 'class'],
  enum: ['', 'layer', 'module', 'package', 'folder', 'file', 'class'],
};

/**
 * Deterministic structural validation + clearly separated advisory warnings.
 * Per user spec:
 *  - Unlinked draft UML elements and circular dependencies are classified as ADVISORY WARNINGS
 *    (not automatically treated as blocking errors).
 *  - Broken references, duplicate definitions in the same parent, invalid parent-child nesting,
 *    and broken edge endpoints are CONFIRMED ERRORS.
 */
export function validateArchitectureSnapshot(
  snap: LoadedWorkspaceSnapshot
): ArchitectureValidationReport {
  const confirmedErrors: ValidationIssue[] = [];
  const advisoryWarnings: ValidationIssue[] = [];

  const activeArch = snap.archNodes.filter((a) => !a.archived);
  const archMap = new Map(activeArch.map((a) => [a.id, a]));
  const activeCanvasMap = new Map(snap.canvases.filter((c) => !c.archived).map((c) => [c.id, c]));

  // 1. Parent-child validity & broken architecture references
  const siblingNameTracker = new Map<string, ArchNodeRecord[]>();
  for (const node of activeArch) {
    if (node.parentId) {
      if (node.parentId === node.id) {
        confirmedErrors.push({
          code: 'SELF_PARENT',
          severity: 'error',
          message: `Architecture node "${node.name}" cannot be its own parent.`,
          entityType: 'architecture',
          entityId: node.id,
        });
      } else {
        const parent = archMap.get(node.parentId);
        if (!parent) {
          confirmedErrors.push({
            code: 'BROKEN_PARENT_REF',
            severity: 'error',
            message: `Architecture node "${node.name}" references missing/archived parentId "${node.parentId}".`,
            entityType: 'architecture',
            entityId: node.id,
            relatedIds: [node.parentId],
          });
        } else {
          const allowed = VALID_PARENT_KINDS[node.kind] || [''];
          if (!allowed.includes(parent.kind)) {
            confirmedErrors.push({
              code: 'INVALID_PARENT_CHILD',
              severity: 'error',
              message: `Invalid nesting: ${node.kind} "${node.name}" cannot be placed inside ${parent.kind} "${parent.name}".`,
              entityType: 'architecture',
              entityId: node.id,
              relatedIds: [parent.id],
            });
          }
        }
      }
    }

    // Track duplicates for classes/interfaces/enums within same parent
    if (node.kind === 'class' || node.kind === 'interface' || node.kind === 'enum') {
      const key = `${node.parentId || '__root__'}::${node.name.trim().toLowerCase()}`;
      const list = siblingNameTracker.get(key) || [];
      list.push(node);
      siblingNameTracker.set(key, list);
    }

    // Broken dependencyIds
    for (const depId of node.dependencyIds || []) {
      if (!archMap.has(depId)) {
        confirmedErrors.push({
          code: 'BROKEN_DEPENDENCY_REF',
          severity: 'error',
          message: `"${node.name}" depends on missing/archived architecture node "${depId}".`,
          entityType: 'architecture',
          entityId: node.id,
          relatedIds: [depId],
        });
      }
    }

    // Advisory heuristics: overloaded or unassigned designed entities
    if (
      (node.kind === 'class' || node.kind === 'interface') &&
      (node.methods?.length || 0) > 12
    ) {
      advisoryWarnings.push({
        code: 'LARGE_CLASS_SURFACE',
        severity: 'advisory',
        message: `"${node.name}" defines ${node.methods.length} methods — consider splitting responsibilities.`,
        entityType: 'architecture',
        entityId: node.id,
      });
    }
    if (
      (node.kind === 'class' || node.kind === 'interface') &&
      node.status === 'designed' &&
      !node.ownerUid
    ) {
      advisoryWarnings.push({
        code: 'UNASSIGNED_DESIGNED_ENTITY',
        severity: 'advisory',
        message: `Designed entity "${node.name}" has no assigned teammate owner yet.`,
        entityType: 'architecture',
        entityId: node.id,
      });
    }
  }

  // 2. Duplicate definitions in same parent
  for (const dupList of siblingNameTracker.values()) {
    if (dupList.length > 1) {
      confirmedErrors.push({
        code: 'DUPLICATE_DEFINITION',
        severity: 'error',
        message: `Duplicate ${dupList[0].kind} definition "${dupList[0].name}" (${dupList.length} nodes share the same parent).`,
        entityType: 'architecture',
        entityId: dupList[0].id,
        relatedIds: dupList.map((d) => d.id),
      });
    }
  }

  // 3. Circular dependency detection (DFS) -> classified as ADVISORY WARNING per user spec
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  const stack: string[] = [];
  const reportedCycles = new Set<string>();

  const dfs = (id: string) => {
    color.set(id, 1);
    stack.push(id);
    const node = archMap.get(id);
    for (const depId of node?.dependencyIds || []) {
      if (!archMap.has(depId)) continue;
      const st = color.get(depId) || 0;
      if (st === 1) {
        const idx = stack.indexOf(depId);
        const cycleIds = stack.slice(idx);
        const sig = [...cycleIds].sort().join(',');
        if (!reportedCycles.has(sig)) {
          reportedCycles.add(sig);
          const names = cycleIds.map((cid) => archMap.get(cid)?.name || cid);
          advisoryWarnings.push({
            code: 'CIRCULAR_DEPENDENCY',
            severity: 'advisory',
            message: `Circular dependency detected: ${[...names, names[0]].join(' -> ')}. Verify whether this cycle is intentional or should be decoupled via an interface.`,
            entityType: 'architecture',
            entityId: cycleIds[0],
            relatedIds: cycleIds,
          });
        }
      } else if (st === 0) {
        dfs(depId);
      }
    }
    stack.pop();
    color.set(id, 2);
  };

  for (const node of activeArch) {
    if ((color.get(node.id) || 0) === 0) dfs(node.id);
  }

  // 4. Canvas UML elements & edges consistency
  for (const [canvasId, content] of snap.canvasContents.entries()) {
    const canvasName = activeCanvasMap.get(canvasId)?.name || canvasId;
    const elMap = new Map(content.elements.map((e) => [e.id, e]));

    for (const el of content.elements) {
      const isUmlType =
        el.kind === 'uml-class' || el.kind === 'uml-interface' || el.kind === 'uml-enum';
      if (el.archEntityId) {
        if (!archMap.has(el.archEntityId)) {
          confirmedErrors.push({
            code: 'BROKEN_UML_ARCH_LINK',
            severity: 'error',
            message: `UML element "${el.title || el.id}" on "${canvasName}" links to missing/archived architecture node "${el.archEntityId}".`,
            entityType: 'canvas-element',
            entityId: el.id,
            canvasId,
            relatedIds: [el.archEntityId],
          });
        }
      } else if (isUmlType) {
        // Advisory warning for unlinked draft UML elements (per user spec!)
        advisoryWarnings.push({
          code: 'UNLINKED_DRAFT_UML',
          severity: 'advisory',
          message: `Draft UML ${el.kind.replace('uml-', '')} "${el.title || el.id}" on "${canvasName}" is not yet linked to a Java Architecture entity.`,
          entityType: 'canvas-element',
          entityId: el.id,
          canvasId,
        });
      }
    }

    const seenEdgePairs = new Set<string>();
    for (const edge of content.edges) {
      const src = elMap.get(edge.sourceId);
      const dst = elMap.get(edge.targetId);
      if (!src || !dst) {
        confirmedErrors.push({
          code: 'BROKEN_EDGE_ENDPOINT',
          severity: 'error',
          message: `Edge "${edge.id}" on "${canvasName}" references a missing source or target element.`,
          entityType: 'canvas-edge',
          entityId: edge.id,
          canvasId,
          relatedIds: [edge.sourceId, edge.targetId],
        });
        continue;
      }

      const pairKey = `${edge.sourceId}->${edge.targetId}::${edge.relationType}`;
      if (seenEdgePairs.has(pairKey)) {
        advisoryWarnings.push({
          code: 'DUPLICATE_UML_EDGE',
          severity: 'advisory',
          message: `Duplicate ${edge.relationType} edge between "${src.title}" and "${dst.title}" on "${canvasName}".`,
          entityType: 'canvas-edge',
          entityId: edge.id,
          canvasId,
        });
      }
      seenEdgePairs.add(pairKey);

      // Check UML-to-Architecture dependency alignment (advisory)
      if (
        src.archEntityId &&
        dst.archEntityId &&
        src.archEntityId !== dst.archEntityId &&
        ['inheritance', 'implementation', 'composition', 'aggregation', 'dependency'].includes(
          edge.relationType
        )
      ) {
        const srcNode = archMap.get(src.archEntityId);
        if (srcNode && !(srcNode.dependencyIds || []).includes(dst.archEntityId)) {
          advisoryWarnings.push({
            code: 'UNMIRRORED_UML_DEPENDENCY',
            severity: 'advisory',
            message: `UML ${edge.relationType} edge "${src.title} -> ${dst.title}" on "${canvasName}" is not recorded in "${srcNode.name}".dependencyIds.`,
            entityType: 'canvas-edge',
            entityId: edge.id,
            canvasId,
            relatedIds: [src.archEntityId, dst.archEntityId],
          });
        }
      }
    }
  }

  // 5. Cross-room broken links (Game Design Docs, Work Items, Notebook Pages)
  for (const g of snap.gameDocs.filter((x) => !x.archived)) {
    for (const aId of g.linkedArchIds || []) {
      if (!archMap.has(aId)) {
        confirmedErrors.push({
          code: 'BROKEN_GAMEDOC_ARCH_REF',
          severity: 'error',
          message: `Game Design doc "${g.title}" links to missing/archived architecture node "${aId}".`,
          entityType: 'game-doc',
          entityId: g.id,
          relatedIds: [aId],
        });
      }
    }
    for (const cId of g.embeddedCanvasIds || []) {
      if (!activeCanvasMap.has(cId)) {
        confirmedErrors.push({
          code: 'BROKEN_GAMEDOC_CANVAS_REF',
          severity: 'error',
          message: `Game Design doc "${g.title}" embeds missing/archived canvas "${cId}".`,
          entityType: 'game-doc',
          entityId: g.id,
          relatedIds: [cId],
        });
      }
    }
  }

  const activeWorkMap = new Map(snap.workItems.filter((x) => !x.archived).map((x) => [x.id, x]));
  for (const w of activeWorkMap.values()) {
    for (const aId of w.linkedArchIds || []) {
      if (!archMap.has(aId)) {
        confirmedErrors.push({
          code: 'BROKEN_WORKITEM_ARCH_REF',
          severity: 'error',
          message: `Work item "${w.title}" links to missing/archived architecture node "${aId}".`,
          entityType: 'work-item',
          entityId: w.id,
          relatedIds: [aId],
        });
      }
    }
    for (const cId of w.linkedCanvasIds || []) {
      if (!activeCanvasMap.has(cId)) {
        confirmedErrors.push({
          code: 'BROKEN_WORKITEM_CANVAS_REF',
          severity: 'error',
          message: `Work item "${w.title}" links to missing/archived canvas "${cId}".`,
          entityType: 'work-item',
          entityId: w.id,
          relatedIds: [cId],
        });
      }
    }
    for (const depId of w.dependencyItemIds || []) {
      if (!activeWorkMap.has(depId)) {
        confirmedErrors.push({
          code: 'BROKEN_WORKITEM_DEP_REF',
          severity: 'error',
          message: `Work item "${w.title}" depends on missing/archived work item "${depId}".`,
          entityType: 'work-item',
          entityId: w.id,
          relatedIds: [depId],
        });
      }
    }
  }

  for (const n of snap.notebookPages.filter((x) => !x.archived)) {
    for (const aId of n.linkedArchIds || []) {
      if (!archMap.has(aId)) {
        confirmedErrors.push({
          code: 'BROKEN_NOTEBOOK_ARCH_REF',
          severity: 'error',
          message: `Notebook page "${n.title}" links to missing/archived architecture node "${aId}".`,
          entityType: 'notebook',
          entityId: n.id,
          relatedIds: [aId],
        });
      }
    }
    for (const cId of n.embeddedCanvasIds || []) {
      if (!activeCanvasMap.has(cId)) {
        confirmedErrors.push({
          code: 'BROKEN_NOTEBOOK_CANVAS_REF',
          severity: 'error',
          message: `Notebook page "${n.title}" embeds missing/archived canvas "${cId}".`,
          entityType: 'notebook',
          entityId: n.id,
          relatedIds: [cId],
        });
      }
    }
  }

  return {
    disclaimer:
      'Design-graph structural validation only: verifies Heckmeck Studio references, nesting, duplicates, and diagram links. This is NOT Java compilation or source-code verification.',
    summary: {
      confirmedErrors: confirmedErrors.length,
      advisoryWarnings: advisoryWarnings.length,
      checkedArchitectureNodes: activeArch.length,
      checkedCanvases: snap.canvasContents.size,
    },
    confirmedErrors,
    advisoryWarnings,
  };
}

/** Issues present after a change but not before it. */
export function diffValidationIssues(
  before: ArchitectureValidationReport,
  after: ArchitectureValidationReport
): ValidationIssue[] {
  const key = (i: ValidationIssue) =>
    [i.code, i.canvasId || '', i.entityId, ...(i.relatedIds || [])].join('|');
  const known = new Set([...before.confirmedErrors, ...before.advisoryWarnings].map(key));
  return [...after.confirmedErrors, ...after.advisoryWarnings].filter((i) => !known.has(key(i)));
}
