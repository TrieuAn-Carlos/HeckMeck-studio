import { activityBatch, recordCreate, recordUpdate, recordDelete } from './activityStore';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  type DocumentReference,
  getDocs,
  increment,
  limit,
  orderBy,
  startAfter,
  documentId,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Query,
  type QuerySnapshot,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import { getTutorialSandboxState, isPracticeId, isTutorialSandboxActive, tutorialSandboxApi } from './tutorialSandboxStore';
import {
  MEMBER_COLORS,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasEdge,
  type CanvasElement,
  type CanvasMeta,
  type GameDesignDoc,
  type NotebookPage,
  type WorkItem,
  type Workspace,
} from '../types/studio';

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function generateInviteCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const seg = (n: number) =>
    Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `HECK-${seg(4)}-${seg(4)}`;
}

const clampStr = (val: string | undefined | null, max: number): string =>
  (val ?? '').slice(0, max);

const clampArr = (arr: string[] | undefined | null, maxItems: number, maxItemLen = 240): string[] =>
  (arr ?? []).slice(0, maxItems).map((s) => String(s).slice(0, maxItemLen));

export async function fetchWorkspace(
  currentUser?: { uid: string; email?: string | null } | null
): Promise<Workspace | null> {
  const path = `workspaces/${WORKSPACE_ID}`;
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  // Instant IndexedDB cache hit ONLY when cached workspace explicitly matches the signed-in user
  // (prevents cross-account cache leakage on shared browsers)
  if (currentUser?.uid) {
    try {
      const cached = await getDocFromCache(wsRef);
      if (cached.exists()) {
        const ws = { id: cached.id, ...(cached.data() as Omit<Workspace, 'id'>) };
        const userEmail = (currentUser.email ?? '').trim().toLowerCase();
        const isAuthorizedCached =
          ws.memberUids.includes(currentUser.uid) ||
          (Boolean(userEmail) && ws.allowedEmails.includes(userEmail));
        if (isAuthorizedCached) {
          return ws;
        }
      }
    } catch {
      // Cache miss — fall through to network fetch
    }
  }
  try {
    const snap = await getDoc(wsRef);
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<Workspace, 'id'>) };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Permission denied means workspace exists but user is not yet allowlisted/member
    if (msg.includes('permission') || msg.includes('Missing or insufficient permissions')) {
      return null;
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

/**
 * One-shot cache-first work items read for the Overview Dashboard (no permanent duplicate listener).
 */
export async function fetchWorkItemsCacheFirst(): Promise<WorkItem[]> {
  const sandbox = getTutorialSandboxState();
  if (sandbox) return sandbox.workItems;
  const q = query(collection(db, 'workspaces', WORKSPACE_ID, 'workItems'), limit(100));
  const snap = await getDocs(q);
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkItem, 'id'>) }));
}

export async function createWorkspace(user: User, title = 'Heckmeck Studio'): Promise<string> {
  const code = generateInviteCode();
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  const codeRef = doc(db, 'inviteCodes', code);
  const memberRef = doc(db, 'workspaces', WORKSPACE_ID, 'members', user.uid);
  const userEmail = (user.email ?? '').trim().toLowerCase();

  try {
    const batch = writeBatch(db);
    batch.set(wsRef, {
      title: clampStr(title.trim() || 'Heckmeck Studio', 100),
      ownerUid: user.uid,
      inviteCode: code,
      allowedEmails: userEmail ? [userEmail] : [],
      memberUids: [user.uid],
      seededStarter: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(codeRef, {
      workspaceId: WORKSPACE_ID,
      ownerUid: user.uid,
      active: true,
      createdAt: serverTimestamp(),
    });
    batch.set(memberRef, {
      uid: user.uid,
      displayName: clampStr(user.displayName || userEmail.split('@')[0] || 'Member 1', 80),
      roleLabel: 'Workspace Lead',
      color: MEMBER_COLORS[0],
      photoURL: clampStr(user.photoURL || '', 500),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return code;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `workspaces/${WORKSPACE_ID}`);
  }
}

export async function joinWorkspaceByAllowlist(user: User, existingCount: number): Promise<void> {
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  const memberRef = doc(db, 'workspaces', WORKSPACE_ID, 'members', user.uid);
  const color = MEMBER_COLORS[Math.min(existingCount, MEMBER_COLORS.length - 1)];
  try {
    const batch = writeBatch(db);
    batch.update(wsRef, {
      memberUids: arrayUnion(user.uid),
      updatedAt: serverTimestamp(),
    });
    batch.set(memberRef, {
      uid: user.uid,
      displayName: clampStr(user.displayName || (user.email ?? '').split('@')[0] || 'Teammate', 80),
      roleLabel: 'Developer',
      color,
      photoURL: clampStr(user.photoURL || '', 500),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${WORKSPACE_ID}`);
  }
}

export async function joinWorkspaceByInviteCode(user: User, rawCode: string): Promise<{ ok: boolean; reason?: string }> {
  const code = rawCode.trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,32}$/.test(code)) {
    return { ok: false, reason: 'Invalid invite code format.' };
  }
  const codePath = `inviteCodes/${code}`;
  let targetWsId = WORKSPACE_ID;
  try {
    const codeSnap = await getDoc(doc(db, 'inviteCodes', code));
    if (!codeSnap.exists() || !codeSnap.data()?.active) {
      return { ok: false, reason: 'Invite code not found or no longer active.' };
    }
    targetWsId = String(codeSnap.data().workspaceId || WORKSPACE_ID);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, codePath);
  }

  const wsRef = doc(db, 'workspaces', targetWsId);
  const memberRef = doc(db, 'workspaces', targetWsId, 'members', user.uid);
  const color = MEMBER_COLORS[Math.floor(Math.random() * MEMBER_COLORS.length)];
  try {
    const batch = writeBatch(db);
    batch.update(wsRef, {
      memberUids: arrayUnion(user.uid),
      lastClaimedCode: code,
      updatedAt: serverTimestamp(),
    });
    batch.set(memberRef, {
      uid: user.uid,
      displayName: clampStr(user.displayName || (user.email ?? '').split('@')[0] || 'Teammate', 80),
      roleLabel: 'Developer',
      color,
      photoURL: clampStr(user.photoURL || '', 500),
      joinedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('permission') || msg.includes('Missing or insufficient permissions')) {
      return {
        ok: false,
        reason: 'Could not join — the workspace may already be at its 3-member limit or the code was rotated.',
      };
    }
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${targetWsId}`);
  }
}

export async function updateWorkspaceSettings(
  updates: Partial<Pick<Workspace, 'title' | 'allowedEmails' | 'memberUids'>>,
  rotateCode?: { oldCode: string; ownerUid: string }
): Promise<string | undefined> {
  const wsRef = doc(db, 'workspaces', WORKSPACE_ID);
  try {
    const batch = writeBatch(db);
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (updates.title !== undefined) {
      payload.title = clampStr(updates.title.trim() || 'Heckmeck Studio', 100);
    }
    if (updates.allowedEmails !== undefined) {
      payload.allowedEmails = updates.allowedEmails
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
        .slice(0, 3);
    }
    if (updates.memberUids !== undefined) {
      payload.memberUids = updates.memberUids.slice(0, 3);
    }
    let nextCode: string | undefined;
    if (rotateCode) {
      nextCode = generateInviteCode();
      payload.inviteCode = nextCode;
      if (rotateCode.oldCode) {
        batch.delete(doc(db, 'inviteCodes', rotateCode.oldCode));
      }
      batch.set(doc(db, 'inviteCodes', nextCode), {
        workspaceId: WORKSPACE_ID,
        ownerUid: rotateCode.ownerUid,
        active: true,
        createdAt: serverTimestamp(),
      });
    }
    batch.update(wsRef, payload);
    await batch.commit();
    return nextCode;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `workspaces/${WORKSPACE_ID}`);
  }
}

export async function updateMemberProfile(
  uid: string,
  updates: { displayName: string; roleLabel: string; color: string; photoURL: string }
): Promise<void> {
  const path = `workspaces/${WORKSPACE_ID}/members/${uid}`;
  try {
    await updateDoc(doc(db, 'workspaces', WORKSPACE_ID, 'members', uid), {
      displayName: clampStr(updates.displayName.trim() || 'Teammate', 80),
      roleLabel: clampStr(updates.roleLabel, 60),
      color: clampStr(updates.color, 20),
      photoURL: clampStr(updates.photoURL, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

// --- Canvases & Per-Object Elements / Edges ---

export async function createCanvas(uid: string, name: string, folder: string): Promise<string> {
  if (isTutorialSandboxActive()) {
    return tutorialSandboxApi.createCanvas(uid, name, folder);
  }
  const id = makeId('cvs');
  const path = `workspaces/${WORKSPACE_ID}/canvases/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', id), {
      name: clampStr(name.trim() || 'Untitled Canvas', 100),
      folder: clampStr(folder.trim() || 'Brainstorming', 60),
      archived: false,
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCanvasMeta(
  uid: string,
  canvasId: string,
  updates: Partial<Pick<CanvasMeta, 'name' | 'folder' | 'archived'>>
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateCanvasMeta(uid, canvasId, updates);
    return;
  }

  if (isPracticeId(canvasId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (updates.name !== undefined) payload.name = clampStr(updates.name.trim() || 'Untitled Canvas', 100);
  if (updates.folder !== undefined) payload.folder = clampStr(updates.folder.trim() || 'Brainstorming', 60);
  if (updates.archived !== undefined) payload.archived = Boolean(updates.archived);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCanvasPermanent(canvasId: string): Promise<void> {
  if (isTutorialSandboxActive() || isPracticeId(canvasId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}`;
  // Deleting a parent doc does not delete its subcollections, so clear every child first,
  // in pages that fit a batch. The canvas doc goes last: if anything fails midway it still
  // exists and the delete can be retried.
  const CHUNK = 400;
  const deleteAllChildren = async (sub: 'elements' | 'edges'): Promise<number> => {
    const col = collection(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, sub);
    let deleted = 0;
    let cursor: string | null = null;
    for (;;) {
      const q: Query = cursor
        ? query(col, orderBy(documentId()), startAfter(cursor), limit(CHUNK))
        : query(col, orderBy(documentId()), limit(CHUNK));
      const snap: QuerySnapshot = await getDocs(q);
      if (snap.empty) return deleted;
      const batch = writeBatch(db);
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
      deleted += snap.size;
      if (snap.size < CHUNK) return deleted;
      cursor = snap.docs[snap.size - 1].id;
    }
  };
  try {
    // Re-check until a pass finds nothing, so children a teammate adds mid-delete are not orphaned.
    // If they keep appearing, stop and keep the canvas: the delete can simply be retried later.
    let clean = false;
    for (let pass = 0; pass < 5 && !clean; pass++) {
      const [els, eds] = await Promise.all([deleteAllChildren('elements'), deleteAllChildren('edges')]);
      clean = els + eds === 0;
    }
    if (!clean) {
      throw new Error('A teammate is still adding items to this canvas. Try deleting it again in a moment.');
    }
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

/** Optional compare-and-set for text documents (see src/lib/draftSync.ts). */
export interface CasOptions {
  /** The rev the caller's edit was based on. The write fails if the server has moved on. */
  expectedRev?: number;
}

/** Thrown when a compare-and-set update lost the race; `server` is null if the doc is gone. */
export class RevisionConflictError extends Error {
  constructor(readonly server: (Record<string, unknown> & { rev: number }) | null) {
    super(server ? 'A teammate saved this document first.' : 'This document no longer exists.');
    this.name = 'RevisionConflictError';
  }
}

function casRev(opts: CasOptions) {
  return typeof opts.expectedRev === 'number' ? opts.expectedRev + 1 : increment(1);
}

/**
 * A rejected compare-and-set shows up as permission-denied (rules: rev == existing + 1) or
 * not-found (deleted). Read the server copy to tell a lost race from a real permission error.
 */
async function throwIfRevisionConflict(
  err: unknown,
  opts: CasOptions,
  ref: DocumentReference
): Promise<void> {
  if (typeof opts.expectedRev !== 'number') return;
  const code = (err as { code?: string } | null)?.code;
  if (code !== 'permission-denied' && code !== 'not-found') return;
  let snap;
  try {
    snap = await getDocFromServer(ref);
  } catch {
    return; // cannot tell: report the original error
  }
  if (!snap.exists()) throw new RevisionConflictError(null);
  const data = snap.data() as Record<string, unknown>;
  const rev = typeof data.rev === 'number' ? data.rev : 1;
  if (rev !== opts.expectedRev) throw new RevisionConflictError({ ...data, rev });
}

/** The exact field values Firestore will hold for an edge patch (used by conflict-aware undo). */
export function sanitizeEdgePayload(updates: Partial<CanvasEdge>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (updates.sourceId !== undefined) out.sourceId = updates.sourceId;
  if (updates.targetId !== undefined) out.targetId = updates.targetId;
  if (updates.sourceAnchor !== undefined) out.sourceAnchor = updates.sourceAnchor;
  if (updates.targetAnchor !== undefined) out.targetAnchor = updates.targetAnchor;
  if (updates.relationType !== undefined) out.relationType = updates.relationType;
  if (updates.routing !== undefined) out.routing = updates.routing;
  if (updates.label !== undefined) out.label = clampStr(updates.label, 120);
  if (updates.sourceMultiplicity !== undefined) out.sourceMultiplicity = clampStr(updates.sourceMultiplicity, 20);
  if (updates.targetMultiplicity !== undefined) out.targetMultiplicity = clampStr(updates.targetMultiplicity, 20);
  return out;
}

/** The exact field values Firestore will hold for an element patch (used by conflict-aware undo). */
export function sanitizeElementPayload(el: Partial<CanvasElement>) {
  const out: Record<string, unknown> = {};
  if (el.kind !== undefined) out.kind = el.kind;
  if (el.x !== undefined) out.x = Math.round(el.x);
  if (el.y !== undefined) out.y = Math.round(el.y);
  if (el.width !== undefined) out.width = Math.max(12, Math.min(10000, Math.round(el.width)));
  if (el.height !== undefined) out.height = Math.max(12, Math.min(10000, Math.round(el.height)));
  if (el.zIndex !== undefined) out.zIndex = el.zIndex;
  if (el.groupId !== undefined) out.groupId = clampStr(el.groupId, 128);
  if (el.archEntityId !== undefined) out.archEntityId = clampStr(el.archEntityId, 128);
  if (el.title !== undefined) out.title = clampStr(el.title, 160);
  if (el.body !== undefined) out.body = clampStr(el.body, 4000);
  if (el.umlFields !== undefined) out.umlFields = clampArr(el.umlFields, 40, 200);
  if (el.umlMethods !== undefined) out.umlMethods = clampArr(el.umlMethods, 40, 220);
  if (el.pathData !== undefined) out.pathData = clampStr(el.pathData, 12000);
  if (el.imageUrl !== undefined) out.imageUrl = clampStr(el.imageUrl, 1000);
  if (el.style !== undefined) {
    out.style = {
      fill: clampStr(el.style.fill ?? '', 40),
      stroke: clampStr(el.style.stroke ?? '', 40),
      shapeVariant: clampStr(el.style.shapeVariant ?? '', 40),
      collapsed: Boolean(el.style.collapsed),
    };
  }
  return out;
}

export async function createCanvasElement(
  uid: string,
  canvasId: string,
  el: Omit<CanvasElement, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.createCanvasElement(uid, canvasId, el);
    return;
  }

  if (isPracticeId(canvasId) || isPracticeId(el.id)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/elements/${el.id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'elements', el.id), {
      kind: el.kind,
      x: Math.round(el.x),
      y: Math.round(el.y),
      width: Math.max(12, Math.min(10000, Math.round(el.width))),
      height: Math.max(12, Math.min(10000, Math.round(el.height))),
      zIndex: el.zIndex ?? 1,
      groupId: clampStr(el.groupId, 128),
      archEntityId: clampStr(el.archEntityId, 128),
      title: clampStr(el.title, 160),
      body: clampStr(el.body, 4000),
      umlFields: clampArr(el.umlFields, 40, 200),
      umlMethods: clampArr(el.umlMethods, 40, 220),
      pathData: clampStr(el.pathData, 12000),
      imageUrl: clampStr(el.imageUrl, 1000),
      style: {
        fill: clampStr(el.style?.fill ?? '', 40),
        stroke: clampStr(el.style?.stroke ?? '', 40),
        shapeVariant: clampStr(el.style?.shapeVariant ?? '', 40),
        collapsed: Boolean(el.style?.collapsed),
      },
      rev: Math.max(1, el.rev || 1),
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCanvasElement(
  uid: string,
  canvasId: string,
  elementId: string,
  updates: Partial<CanvasElement>
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateCanvasElement(uid, canvasId, elementId, updates);
    return;
  }

  if (isPracticeId(canvasId) || isPracticeId(elementId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/elements/${elementId}`;
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'elements', elementId), {
      ...sanitizeElementPayload(updates),
      rev: increment(1),
      updatedBy: uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function batchUpdateCanvasElements(
  uid: string,
  canvasId: string,
  items: { id: string; updates: Partial<CanvasElement> }[]
): Promise<void> {
  if (items.length === 0) return;
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.batchUpdateCanvasElements(uid, canvasId, items);
    return;
  }

  if (isPracticeId(canvasId) || items.some((item) => isPracticeId(item.id))) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/elements`;
  try {
    // One write per element: rules require rev to rise by exactly 1 per write.
    const merged = new Map<string, Partial<CanvasElement>>();
    for (const item of items) merged.set(item.id, { ...merged.get(item.id), ...item.updates });
    const batch = activityBatch();
    for (const [id, updates] of merged) {
      batch.update(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'elements', id), {
        ...sanitizeElementPayload(updates),
        rev: increment(1),
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCanvasElementsAndEdges(
  canvasId: string,
  elementIds: string[],
  edgeIds: string[]
): Promise<void> {
  if (elementIds.length === 0 && edgeIds.length === 0) return;
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.deleteCanvasElementsAndEdges(canvasId, elementIds, edgeIds);
    return;
  }

  if (isPracticeId(canvasId) || elementIds.some(isPracticeId) || edgeIds.some(isPracticeId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}`;
  try {
    const batch = activityBatch();
    for (const id of elementIds) {
      batch.delete(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'elements', id));
    }
    for (const id of edgeIds) {
      batch.delete(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'edges', id));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function createCanvasEdge(
  uid: string,
  canvasId: string,
  edge: Omit<CanvasEdge, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.createCanvasEdge(uid, canvasId, edge);
    return;
  }

  if (isPracticeId(canvasId) || isPracticeId(edge.id)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/edges/${edge.id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'edges', edge.id), {
      sourceId: edge.sourceId,
      targetId: edge.targetId,
      sourceAnchor: edge.sourceAnchor,
      targetAnchor: edge.targetAnchor,
      relationType: edge.relationType,
      routing: edge.routing,
      label: clampStr(edge.label, 120),
      sourceMultiplicity: clampStr(edge.sourceMultiplicity, 20),
      targetMultiplicity: clampStr(edge.targetMultiplicity, 20),
      rev: Math.max(1, edge.rev || 1),
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateCanvasEdge(
  uid: string,
  canvasId: string,
  edgeId: string,
  updates: Partial<CanvasEdge>
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateCanvasEdge(uid, canvasId, edgeId, updates);
    return;
  }

  if (isPracticeId(canvasId) || isPracticeId(edgeId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/edges/${edgeId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  Object.assign(payload, sanitizeEdgePayload(updates));
  // Caller-supplied rev is ignored: Firestore bumps it so every write advances it by exactly 1.
  payload.rev = increment(1);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'edges', edgeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteCanvasEdge(canvasId: string, edgeId: string): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.deleteCanvasEdge(canvasId, edgeId);
    return;
  }

  if (isPracticeId(canvasId) || isPracticeId(edgeId)) return;
  const path = `workspaces/${WORKSPACE_ID}/canvases/${canvasId}/edges/${edgeId}`;
  try {
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', canvasId, 'edges', edgeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Java Architecture Nodes ---

export async function createArchitectureNode(
  uid: string,
  node: Omit<ArchitectureNode, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt' | 'rev' | 'archived'>
): Promise<string> {
  if (isTutorialSandboxActive()) {
    return tutorialSandboxApi.createArchitectureNode(uid, node);
  }
  const id = makeId('arch');
  const path = `workspaces/${WORKSPACE_ID}/architectureNodes/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', id), {
      parentId: clampStr(node.parentId, 128),
      kind: node.kind,
      name: clampStr(node.name.trim() || 'UnnamedEntity', 120),
      purpose: clampStr(node.purpose, 600),
      responsibilities: clampArr(node.responsibilities, 30, 240),
      fields: clampArr(node.fields, 50, 200),
      methods: clampArr(node.methods, 60, 220),
      dependencyIds: clampArr(node.dependencyIds, 40, 128),
      designNotes: clampStr(node.designNotes, 5000),
      ownerUid: clampStr(node.ownerUid, 128),
      status: node.status,
      sortOrder: node.sortOrder,
      archived: false,
      rev: 1,
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateArchitectureNode(
  uid: string,
  nodeId: string,
  updates: Partial<ArchitectureNode>,
  opts: CasOptions = {}
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateArchitectureNode(uid, nodeId, updates);
    return;
  }

  if (isPracticeId(nodeId)) return;
  const path = `workspaces/${WORKSPACE_ID}/architectureNodes/${nodeId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (updates.parentId !== undefined) payload.parentId = clampStr(updates.parentId, 128);
  if (updates.kind !== undefined) payload.kind = updates.kind;
  if (updates.name !== undefined) payload.name = clampStr(updates.name.trim() || 'UnnamedEntity', 120);
  if (updates.purpose !== undefined) payload.purpose = clampStr(updates.purpose, 600);
  if (updates.responsibilities !== undefined) payload.responsibilities = clampArr(updates.responsibilities, 30, 240);
  if (updates.fields !== undefined) payload.fields = clampArr(updates.fields, 50, 200);
  if (updates.methods !== undefined) payload.methods = clampArr(updates.methods, 60, 220);
  if (updates.dependencyIds !== undefined) payload.dependencyIds = clampArr(updates.dependencyIds, 40, 128);
  if (updates.designNotes !== undefined) payload.designNotes = clampStr(updates.designNotes, 5000);
  if (updates.ownerUid !== undefined) payload.ownerUid = clampStr(updates.ownerUid, 128);
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.sortOrder !== undefined) payload.sortOrder = updates.sortOrder;
  if (updates.archived !== undefined) payload.archived = Boolean(updates.archived);
  // Caller-supplied rev is ignored. Plain updates bump it by 1 (rules require exactly +1);
  // compare-and-set updates write expectedRev + 1 so a teammate's newer write makes this one fail.
  payload.rev = casRev(opts);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', nodeId), payload);
  } catch (err) {
    await throwIfRevisionConflict(err, opts, doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', nodeId));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteArchitectureNode(nodeId: string): Promise<void> {
  if (isTutorialSandboxActive() || isPracticeId(nodeId)) return;
  const path = `workspaces/${WORKSPACE_ID}/architectureNodes/${nodeId}`;
  try {
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', nodeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Game Design Docs ---

export async function createGameDesignDoc(
  uid: string,
  item: Omit<GameDesignDoc, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt' | 'rev' | 'archived'>
): Promise<string> {
  if (isTutorialSandboxActive()) {
    return tutorialSandboxApi.createGameDesignDoc(uid, item);
  }
  const id = makeId('gdd');
  const path = `workspaces/${WORKSPACE_ID}/gameDesignDocs/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', id), {
      category: item.category,
      title: clampStr(item.title.trim() || 'Untitled Spec', 140),
      decisionStatus: item.decisionStatus,
      content: clampStr(item.content, 20000),
      referenceImages: clampArr(item.referenceImages, 12, 1000),
      embeddedCanvasIds: clampArr(item.embeddedCanvasIds, 10, 128),
      linkedArchIds: clampArr(item.linkedArchIds, 30, 128),
      archived: false,
      rev: 1,
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateGameDesignDoc(
  uid: string,
  docId: string,
  updates: Partial<GameDesignDoc>,
  opts: CasOptions = {}
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateGameDesignDoc(uid, docId, updates);
    return;
  }

  if (isPracticeId(docId)) return;
  const path = `workspaces/${WORKSPACE_ID}/gameDesignDocs/${docId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (updates.category !== undefined) payload.category = updates.category;
  if (updates.title !== undefined) payload.title = clampStr(updates.title.trim() || 'Untitled Spec', 140);
  if (updates.decisionStatus !== undefined) payload.decisionStatus = updates.decisionStatus;
  if (updates.content !== undefined) payload.content = clampStr(updates.content, 20000);
  if (updates.referenceImages !== undefined) payload.referenceImages = clampArr(updates.referenceImages, 12, 1000);
  if (updates.embeddedCanvasIds !== undefined) payload.embeddedCanvasIds = clampArr(updates.embeddedCanvasIds, 10, 128);
  if (updates.linkedArchIds !== undefined) payload.linkedArchIds = clampArr(updates.linkedArchIds, 30, 128);
  if (updates.archived !== undefined) payload.archived = Boolean(updates.archived);
  // Caller-supplied rev is ignored. Plain updates bump it by 1 (rules require exactly +1);
  // compare-and-set updates write expectedRev + 1 so a teammate's newer write makes this one fail.
  payload.rev = casRev(opts);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', docId), payload);
  } catch (err) {
    await throwIfRevisionConflict(err, opts, doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', docId));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteGameDesignDoc(docId: string): Promise<void> {
  if (isTutorialSandboxActive() || isPracticeId(docId)) return;
  const path = `workspaces/${WORKSPACE_ID}/gameDesignDocs/${docId}`;
  try {
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Team Work Division ---

export async function createWorkItem(
  uid: string,
  item: Omit<WorkItem, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt' | 'rev' | 'archived'>
): Promise<string> {
  if (isTutorialSandboxActive()) {
    return tutorialSandboxApi.createWorkItem(uid, item);
  }
  const id = makeId('wrk');
  const path = `workspaces/${WORKSPACE_ID}/workItems/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'workItems', id), {
      title: clampStr(item.title.trim() || 'Untitled Responsibility', 140),
      description: clampStr(item.description, 4000),
      ownerUid: clampStr(item.ownerUid, 128),
      status: item.status,
      dependencyItemIds: clampArr(item.dependencyItemIds, 20, 128),
      linkedArchIds: clampArr(item.linkedArchIds, 20, 128),
      linkedCanvasIds: clampArr(item.linkedCanvasIds, 10, 128),
      archived: false,
      rev: 1,
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateWorkItem(
  uid: string,
  itemId: string,
  updates: Partial<WorkItem>,
  opts: CasOptions = {}
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateWorkItem(uid, itemId, updates);
    return;
  }

  if (isPracticeId(itemId)) return;
  const path = `workspaces/${WORKSPACE_ID}/workItems/${itemId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (updates.title !== undefined) payload.title = clampStr(updates.title.trim() || 'Untitled Responsibility', 140);
  if (updates.description !== undefined) payload.description = clampStr(updates.description, 4000);
  if (updates.ownerUid !== undefined) payload.ownerUid = clampStr(updates.ownerUid, 128);
  if (updates.status !== undefined) payload.status = updates.status;
  if (updates.dependencyItemIds !== undefined) payload.dependencyItemIds = clampArr(updates.dependencyItemIds, 20, 128);
  if (updates.linkedArchIds !== undefined) payload.linkedArchIds = clampArr(updates.linkedArchIds, 20, 128);
  if (updates.linkedCanvasIds !== undefined) payload.linkedCanvasIds = clampArr(updates.linkedCanvasIds, 10, 128);
  if (updates.archived !== undefined) payload.archived = Boolean(updates.archived);
  // Caller-supplied rev is ignored. Plain updates bump it by 1 (rules require exactly +1);
  // compare-and-set updates write expectedRev + 1 so a teammate's newer write makes this one fail.
  payload.rev = casRev(opts);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'workItems', itemId), payload);
  } catch (err) {
    await throwIfRevisionConflict(err, opts, doc(db, 'workspaces', WORKSPACE_ID, 'workItems', itemId));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteWorkItem(itemId: string): Promise<void> {
  if (isTutorialSandboxActive() || isPracticeId(itemId)) return;
  const path = `workspaces/${WORKSPACE_ID}/workItems/${itemId}`;
  try {
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'workItems', itemId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Engineering Notebook ---

export async function createNotebookPage(
  uid: string,
  item: Omit<NotebookPage, 'id' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt' | 'rev' | 'archived'>
): Promise<string> {
  if (isTutorialSandboxActive()) {
    return tutorialSandboxApi.createNotebookPage(uid, item);
  }
  const id = makeId('nb');
  const path = `workspaces/${WORKSPACE_ID}/notebookPages/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', id), {
      folder: clampStr(item.folder.trim() || 'Design Discussions', 60),
      title: clampStr(item.title.trim() || 'Untitled Page', 140),
      kind: item.kind,
      content: clampStr(item.content, 25000),
      embeddedCanvasIds: clampArr(item.embeddedCanvasIds, 10, 128),
      linkedArchIds: clampArr(item.linkedArchIds, 30, 128),
      archived: false,
      rev: 1,
      createdBy: uid,
      updatedBy: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateNotebookPage(
  uid: string,
  pageId: string,
  updates: Partial<NotebookPage>,
  opts: CasOptions = {}
): Promise<void> {
  if (isTutorialSandboxActive()) {
    tutorialSandboxApi.updateNotebookPage(uid, pageId, updates);
    return;
  }

  if (isPracticeId(pageId)) return;
  const path = `workspaces/${WORKSPACE_ID}/notebookPages/${pageId}`;
  const payload: Record<string, unknown> = {
    updatedBy: uid,
    updatedAt: serverTimestamp(),
  };
  if (updates.folder !== undefined) payload.folder = clampStr(updates.folder.trim() || 'Design Discussions', 60);
  if (updates.title !== undefined) payload.title = clampStr(updates.title.trim() || 'Untitled Page', 140);
  if (updates.kind !== undefined) payload.kind = updates.kind;
  if (updates.content !== undefined) payload.content = clampStr(updates.content, 25000);
  if (updates.embeddedCanvasIds !== undefined) payload.embeddedCanvasIds = clampArr(updates.embeddedCanvasIds, 10, 128);
  if (updates.linkedArchIds !== undefined) payload.linkedArchIds = clampArr(updates.linkedArchIds, 30, 128);
  if (updates.archived !== undefined) payload.archived = Boolean(updates.archived);
  // Caller-supplied rev is ignored. Plain updates bump it by 1 (rules require exactly +1);
  // compare-and-set updates write expectedRev + 1 so a teammate's newer write makes this one fail.
  payload.rev = casRev(opts);
  try {
    await recordUpdate(doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', pageId), payload);
  } catch (err) {
    await throwIfRevisionConflict(err, opts, doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', pageId));
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteNotebookPage(pageId: string): Promise<void> {
  if (isTutorialSandboxActive() || isPracticeId(pageId)) return;
  const path = `workspaces/${WORKSPACE_ID}/notebookPages/${pageId}`;
  try {
    await recordDelete(doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', pageId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// --- Snapshots & Full JSON Backup / Restore ---

export async function createWorkspaceSnapshotRecord(
  uid: string,
  label: string,
  notes: string,
  counts: {
    canvases: number;
    architectureNodes: number;
    gameDesignDocs: number;
    workItems: number;
    notebookPages: number;
  }
): Promise<void> {
  const id = makeId('snap');
  const path = `workspaces/${WORKSPACE_ID}/snapshots/${id}`;
  try {
    await recordCreate(doc(db, 'workspaces', WORKSPACE_ID, 'snapshots', id), {
      label: clampStr(label.trim() || 'Manual Checkpoint', 120),
      notes: clampStr(notes, 500),
      counts,
      createdBy: uid,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function exportFullWorkspaceBackup(): Promise<Record<string, unknown>> {
  const base = `workspaces/${WORKSPACE_ID}`;
  try {
    const [canvasesSnap, archSnap, gddSnap, workSnap, nbSnap] = await Promise.all([
      getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases'), limit(100))),
      getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'architectureNodes'), limit(200))),
      getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs'), limit(100))),
      getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'workItems'), limit(100))),
      getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'notebookPages'), limit(100))),
    ]);

    const canvasesWithContent = await Promise.all(
      canvasesSnap.docs.map(async (cDoc) => {
        const [els, eds] = await Promise.all([
          getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases', cDoc.id, 'elements'), limit(250))),
          getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases', cDoc.id, 'edges'), limit(250))),
        ]);
        return {
          id: cDoc.id,
          meta: cDoc.data(),
          elements: els.docs.map((d) => ({ id: d.id, ...d.data() })),
          edges: eds.docs.map((d) => ({ id: d.id, ...d.data() })),
        };
      })
    );

    return {
      format: 'heckmeck-studio-backup-v1',
      exportedAt: new Date().toISOString(),
      workspaceId: WORKSPACE_ID,
      canvases: canvasesWithContent,
      architectureNodes: archSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      gameDesignDocs: gddSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      workItems: workSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
      notebookPages: nbSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, base);
  }
}

/**
 * Backup restore writer: creates missing docs as-is; for docs that still exist it updates them
 * in place (keeping createdBy/createdAt, advancing rev by exactly 1) as the rules require.
 */
function upsertForImport(batch: ReturnType<typeof activityBatch>, existing: Map<string, number>, revisioned: boolean) {
  return (ref: DocumentReference, data: Record<string, unknown>) => {
    const prevRev = existing.get(ref.path);
    if (prevRev === undefined) {
      batch.set(ref, data);
      existing.set(ref.path, typeof data.rev === 'number' ? data.rev : 1);
      return;
    }
    const rest: Record<string, unknown> = { ...data };
    delete rest.createdBy;
    delete rest.createdAt;
    if (revisioned) rest.rev = prevRev + 1;
    else delete rest.rev;
    batch.update(ref, rest);
    existing.set(ref.path, revisioned ? prevRev + 1 : prevRev);
  };
}

export async function importWorkspaceBackup(uid: string, backup: Record<string, unknown>): Promise<number> {
  if (isTutorialSandboxActive()) throw new Error('Backup restore unavailable in practice');
  if (backup.format !== 'heckmeck-studio-backup-v1') {
    throw new Error('Unrecognized backup format.');
  }
  let count = 0;
  const now = serverTimestamp();

  const archList = Array.isArray(backup.architectureNodes) ? backup.architectureNodes : [];
  const gddList = Array.isArray(backup.gameDesignDocs) ? backup.gameDesignDocs : [];
  const workList = Array.isArray(backup.workItems) ? backup.workItems : [];
  const nbList = Array.isArray(backup.notebookPages) ? backup.notebookPages : [];
  const canvasList = Array.isArray(backup.canvases) ? backup.canvases : [];

  try {
    // Restoring over documents that still exist must update them (rules keep createdBy/createdAt
    // immutable and require rev to advance by exactly 1), so look up what is already there.
    const existing = new Map<string, number>();
    const remember = (snap: QuerySnapshot) =>
      snap.docs.forEach((d) => existing.set(d.ref.path, typeof d.data().rev === 'number' ? d.data().rev : 1));
    const topLevel = ['architectureNodes', 'gameDesignDocs', 'workItems', 'notebookPages'] as const;
    (await Promise.all(topLevel.map((c) => getDocs(query(collection(db, 'workspaces', WORKSPACE_ID, c), limit(500)))))).forEach(remember);

    const batch = activityBatch();
    for (const raw of archList.slice(0, 80)) {
      const a = raw as Record<string, unknown>;
      const id = typeof a.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(a.id) ? a.id : makeId('arch');
      upsertForImport(batch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', id), {
        parentId: clampStr(String(a.parentId ?? ''), 128),
        kind: a.kind ?? 'class',
        name: clampStr(String(a.name ?? 'Entity'), 120),
        purpose: clampStr(String(a.purpose ?? ''), 600),
        responsibilities: clampArr(a.responsibilities as string[], 30, 240),
        fields: clampArr(a.fields as string[], 50, 200),
        methods: clampArr(a.methods as string[], 60, 220),
        dependencyIds: clampArr(a.dependencyIds as string[], 40, 128),
        designNotes: clampStr(String(a.designNotes ?? ''), 5000),
        ownerUid: clampStr(String(a.ownerUid ?? ''), 128),
        status: a.status ?? 'draft',
        sortOrder: typeof a.sortOrder === 'number' ? a.sortOrder : 0,
        archived: Boolean(a.archived),
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      count++;
    }

    for (const raw of gddList.slice(0, 40)) {
      const g = raw as Record<string, unknown>;
      const id = typeof g.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(g.id) ? g.id : makeId('gdd');
      upsertForImport(batch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', id), {
        category: g.category ?? 'rules',
        title: clampStr(String(g.title ?? 'Spec'), 140),
        decisionStatus: g.decisionStatus ?? 'unverified-draft',
        content: clampStr(String(g.content ?? ''), 20000),
        referenceImages: clampArr(g.referenceImages as string[], 12, 1000),
        embeddedCanvasIds: clampArr(g.embeddedCanvasIds as string[], 10, 128),
        linkedArchIds: clampArr(g.linkedArchIds as string[], 30, 128),
        archived: Boolean(g.archived),
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      count++;
    }

    for (const raw of workList.slice(0, 40)) {
      const w = raw as Record<string, unknown>;
      const id = typeof w.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(w.id) ? w.id : makeId('wrk');
      upsertForImport(batch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'workItems', id), {
        title: clampStr(String(w.title ?? 'Work Item'), 140),
        description: clampStr(String(w.description ?? ''), 4000),
        ownerUid: clampStr(String(w.ownerUid ?? ''), 128),
        status: w.status ?? 'planned',
        dependencyItemIds: clampArr(w.dependencyItemIds as string[], 20, 128),
        linkedArchIds: clampArr(w.linkedArchIds as string[], 20, 128),
        linkedCanvasIds: clampArr(w.linkedCanvasIds as string[], 10, 128),
        archived: Boolean(w.archived),
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      count++;
    }

    for (const raw of nbList.slice(0, 40)) {
      const n = raw as Record<string, unknown>;
      const id = typeof n.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(n.id) ? n.id : makeId('nb');
      upsertForImport(batch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', id), {
        folder: clampStr(String(n.folder ?? 'Design Discussions'), 60),
        title: clampStr(String(n.title ?? 'Page'), 140),
        kind: n.kind ?? 'note',
        content: clampStr(String(n.content ?? ''), 25000),
        embeddedCanvasIds: clampArr(n.embeddedCanvasIds as string[], 10, 128),
        linkedArchIds: clampArr(n.linkedArchIds as string[], 30, 128),
        archived: Boolean(n.archived),
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      count++;
    }

    await batch.commit();

    // Restore canvases & per-object subcollections one canvas per batch to stay well under 500 ops
    for (const rawCanvas of canvasList.slice(0, 20)) {
      const c = rawCanvas as Record<string, unknown>;
      const cId = typeof c.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(c.id) ? c.id : makeId('cvs');
      const meta = (c.meta as Record<string, unknown>) ?? {};
      const canvasRef = doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cId);
      const [metaSnap, elSnap, edSnap] = await Promise.all([
        getDoc(canvasRef),
        getDocs(query(collection(canvasRef, 'elements'), limit(500))),
        getDocs(query(collection(canvasRef, 'edges'), limit(500))),
      ]);
      if (metaSnap.exists()) existing.set(metaSnap.ref.path, 1);
      remember(elSnap);
      remember(edSnap);
      const cBatch = activityBatch();
      upsertForImport(cBatch, existing, false)(canvasRef, {
        name: clampStr(String(meta.name ?? 'Restored Canvas'), 100),
        folder: clampStr(String(meta.folder ?? 'Brainstorming'), 60),
        archived: Boolean(meta.archived),
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
      const els = Array.isArray(c.elements) ? c.elements : [];
      for (const rawEl of els.slice(0, 120)) {
        const el = rawEl as Record<string, unknown>;
        const elId = typeof el.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(el.id) ? el.id : makeId('el');
        const st = (el.style as Record<string, unknown>) ?? {};
        upsertForImport(cBatch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cId, 'elements', elId), {
          kind: el.kind ?? 'uml-class',
          x: typeof el.x === 'number' ? el.x : 100,
          y: typeof el.y === 'number' ? el.y : 100,
          width: typeof el.width === 'number' ? Math.max(20, el.width) : 220,
          height: typeof el.height === 'number' ? Math.max(20, el.height) : 140,
          zIndex: typeof el.zIndex === 'number' ? el.zIndex : 1,
          groupId: clampStr(String(el.groupId ?? ''), 128),
          archEntityId: clampStr(String(el.archEntityId ?? ''), 128),
          title: clampStr(String(el.title ?? ''), 160),
          body: clampStr(String(el.body ?? ''), 4000),
          umlFields: clampArr(el.umlFields as string[], 40, 200),
          umlMethods: clampArr(el.umlMethods as string[], 40, 220),
          pathData: clampStr(String(el.pathData ?? ''), 12000),
          imageUrl: clampStr(String(el.imageUrl ?? ''), 1000),
          style: {
            fill: clampStr(String(st.fill ?? ''), 40),
            stroke: clampStr(String(st.stroke ?? ''), 40),
            shapeVariant: clampStr(String(st.shapeVariant ?? ''), 40),
            collapsed: Boolean(st.collapsed),
          },
          rev: 1,
          createdBy: uid,
          updatedBy: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      const eds = Array.isArray(c.edges) ? c.edges : [];
      for (const rawEd of eds.slice(0, 120)) {
        const ed = rawEd as Record<string, unknown>;
        const edId = typeof ed.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(ed.id) ? ed.id : makeId('edge');
        upsertForImport(cBatch, existing, true)(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cId, 'edges', edId), {
          sourceId: String(ed.sourceId ?? ''),
          targetId: String(ed.targetId ?? ''),
          sourceAnchor: ed.sourceAnchor ?? 'auto',
          targetAnchor: ed.targetAnchor ?? 'auto',
          relationType: ed.relationType ?? 'association',
          routing: ed.routing ?? 'orthogonal',
          label: clampStr(String(ed.label ?? ''), 120),
          sourceMultiplicity: clampStr(String(ed.sourceMultiplicity ?? ''), 20),
          targetMultiplicity: clampStr(String(ed.targetMultiplicity ?? ''), 20),
          rev: 1,
          createdBy: uid,
          updatedBy: uid,
          createdAt: now,
          updatedAt: now,
        });
      }
      await cBatch.commit();
      count++;
    }
    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${WORKSPACE_ID}`);
  }
}

/**
 * Explicit user-triggered starter seed (dimension-agnostic Heckmeck draft).
 * Guarded by workspace.seededStarter so it runs at most once unless explicitly invoked.
 */
export async function seedHeckmeckDraftStarter(uid: string): Promise<string> {
  const now = serverTimestamp();

  const layerDomainId = 'arch_layer_domain';
  const layerEngineId = 'arch_layer_engine';
  const layerUiId = 'arch_layer_presentation';
  const pkgModelId = 'arch_pkg_model';
  const clsGameStateId = 'arch_cls_gamestate';
  const clsTurnEngineId = 'arch_cls_turnengine';
  const clsDicePoolId = 'arch_cls_dicepool';
  const clsGrillId = 'arch_cls_grill';
  const ifaceRuleValidatorId = 'arch_iface_rulevalidator';
  const enumDieFaceId = 'arch_enum_dieface';

  const cvsDomainId = 'cvs_core_domain_uml';
  const cvsFlowId = 'cvs_turn_flow';

  try {
    // Batch 1: Architecture hierarchy + Game Design drafts + Work Items + Notebook + Workspace flag
    const b1 = activityBatch();

    const archDocs: Array<{ id: string; data: Record<string, unknown> }> = [
      {
        id: layerDomainId,
        data: {
          parentId: '',
          kind: 'layer',
          name: 'Domain Layer',
          purpose: 'Core Heckmeck entities, value objects, and immutable rule invariants independent of any UI framework.',
          responsibilities: ['Represent tiles, dice faces, player stacks, and grill state', 'Enforce core scoring and tile stealing rules'],
          fields: [],
          methods: [],
          dependencyIds: [],
          designNotes: 'Draft boundary: keep strictly pure Java with zero UI imports.',
          ownerUid: uid,
          status: 'draft',
          sortOrder: 1,
        },
      },
      {
        id: layerEngineId,
        data: {
          parentId: '',
          kind: 'layer',
          name: 'Application & Engine Layer',
          purpose: 'Turn orchestration, state transitions, action validation, and event emission.',
          responsibilities: ['Advance turn phases (Roll -> Select -> Decide -> Resolve)', 'Emit state snapshots to presentation layer'],
          fields: [],
          methods: [],
          dependencyIds: [layerDomainId],
          designNotes: 'Draft: decouple state machine from user input adapters.',
          ownerUid: '',
          status: 'draft',
          sortOrder: 2,
        },
      },
      {
        id: layerUiId,
        data: {
          parentId: '',
          kind: 'layer',
          name: 'Presentation Layer',
          purpose: 'View adapters, input controllers, and visual feedback independent of rendering dimension.',
          responsibilities: ['Render current board state, grill tiles, and player stacks', 'Dispatch player commands to TurnEngine'],
          fields: [],
          methods: [],
          dependencyIds: [layerEngineId, layerDomainId],
          designNotes: 'Draft: rendering toolkit TBD by team.',
          ownerUid: '',
          status: 'draft',
          sortOrder: 3,
        },
      },
      {
        id: pkgModelId,
        data: {
          parentId: layerDomainId,
          kind: 'package',
          name: 'heckmeck.domain.model',
          purpose: 'Primary value objects and aggregate state for a Heckmeck match.',
          responsibilities: ['Group core domain classes cleanly'],
          fields: [],
          methods: [],
          dependencyIds: [],
          designNotes: '',
          ownerUid: uid,
          status: 'draft',
          sortOrder: 1,
        },
      },
      {
        id: clsGameStateId,
        data: {
          parentId: pkgModelId,
          kind: 'class',
          name: 'GameState',
          purpose: 'Aggregate snapshot of active players, the central tile grill, current turn context, and round status.',
          responsibilities: ['Hold ordered players and active player index', 'Track grill tiles and end-of-game condition'],
          fields: [
            '- players: List<Player>',
            '- grill: Grill',
            '- activePlayerIndex: int',
            '- phase: TurnPhase',
          ],
          methods: [
            '+ getActivePlayer(): Player',
            '+ isGameOver(): boolean',
            '+ getLeaderboard(): List<PlayerScore>',
          ],
          dependencyIds: [clsGrillId],
          designNotes: 'Draft class — verify whether immutable snapshots or mutable state with listeners fits better.',
          ownerUid: uid,
          status: 'draft',
          sortOrder: 1,
        },
      },
      {
        id: clsGrillId,
        data: {
          parentId: pkgModelId,
          kind: 'class',
          name: 'Grill',
          purpose: 'Manages the row of available worm tiles (21 to 36) and face-down flipped tiles on failed turns.',
          responsibilities: ['Track available tiles', 'Find exact or next-lower claimable tile', 'Flip highest available tile on bust'],
          fields: [
            '- availableTiles: NavigableMap<Integer, WormTile>',
            '- flippedTiles: Set<Integer>',
          ],
          methods: [
            '+ claimTile(int total): Optional<WormTile>',
            '+ returnTile(WormTile tile): void',
            '+ flipHighestAvailable(): Optional<WormTile>',
            '+ isEmpty(): boolean',
          ],
          dependencyIds: [],
          designNotes: 'Draft: NavigableMap.floorEntry(total) handles next-lower tile lookup cleanly in O(log n).',
          ownerUid: '',
          status: 'draft',
          sortOrder: 2,
        },
      },
      {
        id: clsDicePoolId,
        data: {
          parentId: pkgModelId,
          kind: 'class',
          name: 'DicePool',
          purpose: 'Tracks the 8 dice across rolled and set-aside groups during a single player turn.',
          responsibilities: ['Roll remaining uncollected dice', 'Reserve all dice matching a chosen unused face', 'Compute turn sum and worm presence'],
          fields: [
            '- activeDice: List<DieFace>',
            '- keptFaces: Map<DieFace, Integer>',
            '- rng: RandomGenerator',
          ],
          methods: [
            '+ rollRemaining(): List<DieFace>',
            '+ keepFace(DieFace face): boolean',
            '+ getCurrentSum(): int',
            '+ hasWorm(): boolean',
            '+ hasValidMove(): boolean',
          ],
          dependencyIds: [enumDieFaceId],
          designNotes: 'Inject RandomGenerator so unit tests can run deterministic sequences.',
          ownerUid: '',
          status: 'draft',
          sortOrder: 3,
        },
      },
      {
        id: enumDieFaceId,
        data: {
          parentId: pkgModelId,
          kind: 'enum',
          name: 'DieFace',
          purpose: 'The six sides of a Heckmeck die (1..5 and Worm valued at 5).',
          responsibilities: ['Provide numeric point value per face'],
          fields: [
            '+ ONE(1)',
            '+ TWO(2)',
            '+ THREE(3)',
            '+ FOUR(4)',
            '+ FIVE(5)',
            '+ WORM(5)',
          ],
          methods: [
            '+ getValue(): int',
            '+ isWorm(): boolean',
          ],
          dependencyIds: [],
          designNotes: '',
          ownerUid: '',
          status: 'draft',
          sortOrder: 4,
        },
      },
      {
        id: clsTurnEngineId,
        data: {
          parentId: layerEngineId,
          kind: 'class',
          name: 'TurnEngine',
          purpose: 'Coordinates roll, keep-face, stop-and-claim, and bust resolution for each turn.',
          responsibilities: ['Validate commands via RuleValidator', 'Resolve tile claims or steals from opponents', 'Trigger bust penalty when no legal pick exists'],
          fields: [
            '- state: GameState',
            '- dicePool: DicePool',
            '- validator: RuleValidator',
          ],
          methods: [
            '+ startTurn(): TurnResult',
            '+ selectFace(DieFace face): TurnResult',
            '+ claimOrSteal(): ClaimOutcome',
            '+ resolveBust(): void',
          ],
          dependencyIds: [clsGameStateId, clsDicePoolId, ifaceRuleValidatorId],
          designNotes: 'Draft coordinator — check how steal-vs-grill priority should be surfaced in UI.',
          ownerUid: '',
          status: 'draft',
          sortOrder: 1,
        },
      },
      {
        id: ifaceRuleValidatorId,
        data: {
          parentId: layerEngineId,
          kind: 'interface',
          name: 'RuleValidator',
          purpose: 'Contract verifying legal face selections, bust states, and steal eligibility.',
          responsibilities: ['Keep rule checks testable and isolated from state mutation'],
          fields: [],
          methods: [
            '+ canKeepFace(DicePool pool, DieFace face): boolean',
            '+ canClaimFromGrill(GameState state, int sum): boolean',
            '+ findStealTarget(GameState state, int sum): Optional<Player>',
          ],
          dependencyIds: [clsGameStateId, clsDicePoolId, enumDieFaceId],
          designNotes: '',
          ownerUid: '',
          status: 'draft',
          sortOrder: 2,
        },
      },
    ];

    for (const a of archDocs) {
      b1.set(doc(db, 'workspaces', WORKSPACE_ID, 'architectureNodes', a.id), {
        ...a.data,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const gddDocs: Array<{ id: string; data: Record<string, unknown> }> = [
      {
        id: 'gdd_core_rules_draft',
        data: {
          category: 'rules',
          title: 'Core Heckmeck Rules (Draft Checklist)',
          decisionStatus: 'unverified-draft',
          content: `> **Unverified Draft** — Confirm every edge case against the official *Heckmeck am Bratwurmeck* rulebook before freezing implementation.\n\n## Components\n- **16 Grill Tiles** numbered \`21\` through \`36\`, carrying 1 to 4 worms.\n- **8 Dice**, each showing \`1, 2, 3, 4, 5, Worm (value 5)\`.\n\n## Turn Loop (To Verify)\n1. Roll all remaining uncollected dice.\n2. Pick **one** face value that has **not** yet been set aside during this turn and move **all** dice showing that face to the kept area.\n3. If no uncollected face exists in the roll, the turn **busts**.\n4. After setting dice aside, decide to **roll again** or **stop and take a tile** (requires at least one Worm kept).\n\n## Bust Resolution (To Confirm)\n- Return the player's top-most tile (if any) back to the grill.\n- Flip the highest face-up tile on the grill face-down (unless the returned tile itself is now the highest).`,
          referenceImages: [],
          embeddedCanvasIds: [cvsFlowId],
          linkedArchIds: [clsTurnEngineId, clsGrillId, clsDicePoolId],
        },
      },
      {
        id: 'gdd_game_states_draft',
        data: {
          category: 'states',
          title: 'Match & Turn State Machine (Draft)',
          decisionStatus: 'unverified-draft',
          content: `## Proposed States\n| State | Allowed Actions | Exit Condition |\n| --- | --- | --- |\n| \`LOBBY\` | Configure players (2–7) | Start Match |\n| \`ROLLING\` | Roll remaining dice | Roll resolves -> \`SELECTING_FACE\` or \`BUST\` |\n| \`SELECTING_FACE\` | Choose legal face | Face kept -> \`DECIDING\` |\n| \`DECIDING\` | Roll Again / Claim / Steal | Claim resolves -> \`NEXT_TURN\` |\n| \`BUST\` | Apply penalty | Next player or \`GAME_OVER\` |\n| \`GAME_OVER\` | Tally worms & tie-breaker | Rematch |\n\n*Open question*: How do we handle tie-breakers if two players have identical worm counts? (Highest single tile value — verify.)`,
          referenceImages: [],
          embeddedCanvasIds: [cvsDomainId],
          linkedArchIds: [clsGameStateId, clsTurnEngineId],
        },
      },
      {
        id: 'gdd_board_layout_draft',
        data: {
          category: 'board',
          title: 'Board Layout & Visual Hierarchy (Draft)',
          decisionStatus: 'unverified-draft',
          content: `## Presentation-Agnostic Layout Zones\n1. **Central Grill Row**: Displays tiles \`21..36\` in ascending order with clear distinction between available, claimed, and flipped-out tiles.\n2. **Active Turn Tray**: Separates freshly rolled dice from already-kept face groups, displaying live running sum and Worm indicator.\n3. **Player Stacks Strip**: Shows each player's visible top tile (stealable target) and stack height.\n\n*Note*: Exact presentation library and styling remain open until core domain rules pass team review.`,
          referenceImages: [],
          embeddedCanvasIds: [],
          linkedArchIds: [layerUiId, clsGrillId],
        },
      },
    ];

    for (const g of gddDocs) {
      b1.set(doc(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs', g.id), {
        ...g.data,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const workDocs: Array<{ id: string; data: Record<string, unknown> }> = [
      {
        id: 'wrk_domain_model',
        data: {
          title: 'Domain Model: Grill, WormTile & DicePool',
          description: 'Finalize Java data structures and invariants for the grill row, tile stealing, and dice reservation.',
          ownerUid: uid,
          status: 'in-progress',
          dependencyItemIds: [],
          linkedArchIds: [clsGrillId, clsDicePoolId, enumDieFaceId],
          linkedCanvasIds: [cvsDomainId],
        },
      },
      {
        id: 'wrk_turn_engine',
        data: {
          title: 'TurnEngine & RuleValidator',
          description: 'Implement turn phase state machine, bust penalty, and legal move checks.',
          ownerUid: '',
          status: 'planned',
          dependencyItemIds: ['wrk_domain_model'],
          linkedArchIds: [clsTurnEngineId, ifaceRuleValidatorId, clsGameStateId],
          linkedCanvasIds: [cvsDomainId, cvsFlowId],
        },
      },
      {
        id: 'wrk_ui_adapter',
        data: {
          title: 'Presentation Shell & Command Controller',
          description: 'Design board view contract and connect player actions to TurnEngine without leaking UI types into Domain.',
          ownerUid: '',
          status: 'unassigned',
          dependencyItemIds: ['wrk_turn_engine'],
          linkedArchIds: [layerUiId],
          linkedCanvasIds: [cvsFlowId],
        },
      },
    ];

    for (const w of workDocs) {
      b1.set(doc(db, 'workspaces', WORKSPACE_ID, 'workItems', w.id), {
        ...w.data,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const nbDocs: Array<{ id: string; data: Record<string, unknown> }> = [
      {
        id: 'nb_adr_layered_arch',
        data: {
          folder: 'Architecture Decisions',
          title: 'ADR-001: Keep Domain Layer Framework-Agnostic',
          kind: 'adr',
          content: `## Context\nWe want our Java implementation of Heckmeck to remain clean, testable, and independent of whichever UI toolkit the team selects.\n\n## Decision (Draft)\nIsolate all game state and rules inside \`heckmeck.domain\` and \`heckmeck.engine\` using pure Java standard library types.\n\n## Consequences\n- Core logic can be tested headlessly without launching UI windows.\n- UI adapters observe immutable snapshots or typed events from \`TurnEngine\`.`,
          embeddedCanvasIds: [cvsDomainId],
          linkedArchIds: [layerDomainId, layerEngineId, layerUiId],
        },
      },
      {
        id: 'nb_dice_bust_math',
        data: {
          folder: 'Probability & Math',
          title: 'Bust Probability & Expected Value Notes',
          kind: 'calculation',
          content: `## Single-Roll Bust Probability\nSuppose a player has already set aside $k$ distinct faces (out of $6$) and rolls $n$ remaining dice.\n\nThe probability that **all** $n$ dice land on already-used faces (causing an immediate bust) is:\n\n$$P(\\text{bust} \\mid k, n) = \\left(\\frac{k}{6}\\right)^n$$\n\n### Quick Reference\n| Used Faces ($k$) | Remaining Dice ($n$) | Bust Risk |\n| --- | --- | --- |\n| 3 | 4 | $6.25\\%$ |\n| 4 | 3 | $29.63\\%$ |\n| 5 | 2 | $69.44\\%$ |\n\nOpen the **Calculator** drawer (\`Alt+M\`) to test custom $k, n$ scenarios or expected sums.`,
          embeddedCanvasIds: [],
          linkedArchIds: [clsDicePoolId],
        },
      },
    ];

    for (const n of nbDocs) {
      b1.set(doc(db, 'workspaces', WORKSPACE_ID, 'notebookPages', n.id), {
        ...n.data,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    b1.update(doc(db, 'workspaces', WORKSPACE_ID), {
      seededStarter: true,
      updatedAt: now,
    });

    await b1.commit();

    // Batch 2: Starter Canvas 1 (Core Domain UML — live-linked to ArchitectureNodes!)
    const b2 = activityBatch();
    b2.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsDomainId), {
      name: 'Core Domain & Engine UML',
      folder: 'Class Design',
      archived: false,
      createdBy: uid,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
    });

    const domainElements = [
      {
        id: 'el_turn_engine',
        kind: 'uml-class',
        x: 100,
        y: 120,
        width: 260,
        height: 190,
        zIndex: 2,
        groupId: '',
        archEntityId: clsTurnEngineId,
        title: 'TurnEngine',
        body: '',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '#3B82F6', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_rule_validator',
        kind: 'uml-interface',
        x: 470,
        y: 80,
        width: 270,
        height: 150,
        zIndex: 2,
        groupId: '',
        archEntityId: ifaceRuleValidatorId,
        title: 'RuleValidator',
        body: '<<interface>>',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '#10B981', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_game_state',
        kind: 'uml-class',
        x: 100,
        y: 380,
        width: 260,
        height: 185,
        zIndex: 2,
        groupId: '',
        archEntityId: clsGameStateId,
        title: 'GameState',
        body: '',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_grill',
        kind: 'uml-class',
        x: 470,
        y: 390,
        width: 270,
        height: 180,
        zIndex: 2,
        groupId: '',
        archEntityId: clsGrillId,
        title: 'Grill',
        body: '',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_dice_pool',
        kind: 'uml-class',
        x: 470,
        y: 250,
        width: 270,
        height: 120,
        zIndex: 2,
        groupId: '',
        archEntityId: clsDicePoolId,
        title: 'DicePool',
        body: '',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '', shapeVariant: '', collapsed: true },
      },
    ];

    for (const el of domainElements) {
      b2.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsDomainId, 'elements', el.id), {
        ...el,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const domainEdges = [
      {
        id: 'edge_turn_validator',
        sourceId: 'el_turn_engine',
        targetId: 'el_rule_validator',
        sourceAnchor: 'right',
        targetAnchor: 'left',
        relationType: 'dependency',
        routing: 'orthogonal',
        label: 'validates via',
        sourceMultiplicity: '1',
        targetMultiplicity: '1',
      },
      {
        id: 'edge_turn_state',
        sourceId: 'el_turn_engine',
        targetId: 'el_game_state',
        sourceAnchor: 'bottom',
        targetAnchor: 'top',
        relationType: 'association',
        routing: 'orthogonal',
        label: 'mutates',
        sourceMultiplicity: '1',
        targetMultiplicity: '1',
      },
      {
        id: 'edge_state_grill',
        sourceId: 'el_game_state',
        targetId: 'el_grill',
        sourceAnchor: 'right',
        targetAnchor: 'left',
        relationType: 'composition',
        routing: 'orthogonal',
        label: 'owns',
        sourceMultiplicity: '1',
        targetMultiplicity: '1',
      },
      {
        id: 'edge_turn_dice',
        sourceId: 'el_turn_engine',
        targetId: 'el_dice_pool',
        sourceAnchor: 'right',
        targetAnchor: 'left',
        relationType: 'aggregation',
        routing: 'orthogonal',
        label: 'uses',
        sourceMultiplicity: '1',
        targetMultiplicity: '1',
      },
    ];

    for (const ed of domainEdges) {
      b2.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsDomainId, 'edges', ed.id), {
        ...ed,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    await b2.commit();

    // Batch 3: Starter Canvas 2 (Turn Flow Diagram)
    const b3 = activityBatch();
    b3.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsFlowId), {
      name: 'Turn Phase State Flow',
      folder: 'Game Flow',
      archived: false,
      createdBy: uid,
      updatedBy: uid,
      createdAt: now,
      updatedAt: now,
    });

    const flowElements = [
      {
        id: 'el_st_roll',
        kind: 'state-node',
        x: 120,
        y: 180,
        width: 180,
        height: 76,
        zIndex: 2,
        groupId: '',
        archEntityId: '',
        title: 'Roll Remaining Dice',
        body: 'n = 8 - keptDiceCount',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '#3B82F6', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_st_pick',
        kind: 'state-node',
        x: 380,
        y: 180,
        width: 190,
        height: 76,
        zIndex: 2,
        groupId: '',
        archEntityId: '',
        title: 'Pick Unused Face',
        body: 'Reserve all matching dice',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_st_claim',
        kind: 'state-node',
        x: 660,
        y: 110,
        width: 190,
        height: 76,
        zIndex: 2,
        groupId: '',
        archEntityId: '',
        title: 'Claim or Steal Tile',
        body: 'Requires Worm + sum >= 21',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '#10B981', shapeVariant: '', collapsed: false },
      },
      {
        id: 'el_st_bust',
        kind: 'state-node',
        x: 660,
        y: 260,
        width: 190,
        height: 76,
        zIndex: 2,
        groupId: '',
        archEntityId: '',
        title: 'Bust Penalty',
        body: 'Return top tile & flip highest',
        umlFields: [],
        umlMethods: [],
        pathData: '',
        imageUrl: '',
        style: { fill: '', stroke: '#EF4444', shapeVariant: '', collapsed: false },
      },
    ];

    for (const el of flowElements) {
      b3.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsFlowId, 'elements', el.id), {
        ...el,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }

    const flowEdges = [
      {
        id: 'edge_f1',
        sourceId: 'el_st_roll',
        targetId: 'el_st_pick',
        sourceAnchor: 'right',
        targetAnchor: 'left',
        relationType: 'flow',
        routing: 'orthogonal',
        label: 'legal face exists',
        sourceMultiplicity: '',
        targetMultiplicity: '',
      },
      {
        id: 'edge_f2',
        sourceId: 'el_st_pick',
        targetId: 'el_st_claim',
        sourceAnchor: 'right',
        targetAnchor: 'left',
        relationType: 'flow',
        routing: 'orthogonal',
        label: 'stop',
        sourceMultiplicity: '',
        targetMultiplicity: '',
      },
      {
        id: 'edge_f3',
        sourceId: 'el_st_roll',
        targetId: 'el_st_bust',
        sourceAnchor: 'bottom',
        targetAnchor: 'left',
        relationType: 'flow',
        routing: 'orthogonal',
        label: 'no unused face',
        sourceMultiplicity: '',
        targetMultiplicity: '',
      },
    ];

    for (const ed of flowEdges) {
      b3.set(doc(db, 'workspaces', WORKSPACE_ID, 'canvases', cvsFlowId, 'edges', ed.id), {
        ...ed,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    await b3.commit();

    return cvsDomainId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `workspaces/${WORKSPACE_ID}`);
  }
}
