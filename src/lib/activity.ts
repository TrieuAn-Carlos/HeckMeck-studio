// Shared by the browser, practice sessions and both MCP runtimes. Never spread a source document into an event.
export const actions = ['create', 'edit', 'status', 'assign', 'link', 'archive', 'restore', 'delete', 'apply', 'rollback'] as const;
export type Action = typeof actions[number];
export const types = {
  workItems: 'task', architectureNodes: 'Java', canvases: 'diagram', elements: 'shape',
  edges: 'edge', notebookPages: 'note', gameDesignDocs: 'spec', snapshots: 'snapshot',
};
export type EntityType = keyof typeof types;
export interface Activity {
  uid: string;
  actor: string;
  action: Action;
  entityType: EntityType;
  entityId: string;
  canvasId: string;
  title: string;
  fields: string[];
  changes: string;
  rev: number;
  proposalId: string;
}
export type TimedActivity = Activity & { at: string };
export const editWindow = 45_000;
const linkFields = ['ownerUid', 'parentId', 'dependencyIds', 'dependencyItemIds', 'linkedArchIds',
  'linkedCanvasIds', 'embeddedCanvasIds', 'sourceId', 'targetId', 'groupId', 'archEntityId'];
const transitions = ['status', 'decisionStatus', ...linkFields];
const allowed = new Set([...transitions, 'archived', 'name', 'title', 'folder', 'kind', 'purpose', 'responsibilities',
  'fields', 'methods', 'designNotes', 'sortOrder', 'category', 'content', 'referenceImages', 'description',
  'x', 'y', 'width', 'height', 'zIndex', 'body', 'umlFields', 'umlMethods', 'pathData', 'imageUrl', 'style',
  'sourceAnchor', 'targetAnchor', 'relationType', 'routing', 'label', 'sourceMultiplicity', 'targetMultiplicity',
  'counts', 'notes']);
const clean = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n);
function identifiers(value: unknown) {
  const values = Array.isArray(value) ? value : [value];
  const ids = values.filter(v => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(v));
  return (ids.slice(0, 3).join(',') || '–') + (ids.length > 3 ? '+' + (ids.length - 3) : '');
}

type Data = Record<string, unknown>;
export function activityFor(path: string, before: Data | undefined, patch: Data | null,
  uid: string, actor: string, operation: 'create' | 'update' | 'delete',
  proposalId = '', rollback = false): Activity | null {
  const parts = path.split('/');
  const entityType = parts.at(-2) as EntityType;
  const entityId = parts.at(-1)!;
  const canvasId = entityType === 'canvases' ? entityId : parts.at(-4) === 'canvases' ? parts.at(-3)! : '';
  const after = { ...before, ...patch };
  const fields = Object.keys(patch ?? {}).filter(k => allowed.has(k) &&
    JSON.stringify(before?.[k]) !== JSON.stringify(patch![k])).sort();
  if (!fields.length && operation === 'update' && !proposalId) return null;
  const deltas = fields.filter(k => transitions.includes(k)).map(k => {
    const old = before?.[k];
    const next = after[k];
    // For longer lists show removed → added IDs so an appended fourth link stays visible.
    if (Array.isArray(old) && Array.isArray(next) && Math.max(old.length, next.length) > 3) {
      const removed = old.filter(id => !next.includes(id));
      const added = next.filter(id => !old.includes(id));
      if (removed.length || added.length) return k + 'Δ=' + identifiers(removed) + '→' + identifiers(added);
    }
    const from = !before && operation === 'update' ? '?' : identifiers(old);
    return k + '=' + from + '→' + identifiers(next);
  });
  const action: Action = proposalId ? (rollback ? 'rollback' : 'apply') :
    operation !== 'update' ? operation :
    fields.includes('archived') ? (after.archived ? 'archive' : 'restore') :
    fields.some(k => k === 'status' || k === 'decisionStatus') ? 'status' :
    fields.includes('ownerUid') ? 'assign' : deltas.length ? 'link' : 'edit';
  const rev = typeof patch?.rev === 'number' ? patch.rev :
    typeof before?.rev === 'number' ? before.rev + Number(operation === 'update') : 0;
  return {
    uid, actor: clean(actor, 80) || uid.slice(0, 80), entityType, entityId, canvasId, action, proposalId, rev,
    title: clean(String(after.title || after.name || after.label || entityId), 160) || entityId,
    fields, changes: deltas.filter((_, i) => deltas.slice(0, i + 1).join(' ').length <= 1600).join(' '),
  };
}

export function mergeEdits(older: TimedActivity, newer: TimedActivity): TimedActivity | null {
  const elapsed = Date.parse(newer.at) - Date.parse(older.at);
  if (older.action !== 'edit' || newer.action !== 'edit' || elapsed < 0 || elapsed >= editWindow ||
      older.uid !== newer.uid || older.entityType !== newer.entityType || older.entityId !== newer.entityId ||
      older.canvasId !== newer.canvasId || (newer.rev && older.rev + 1 !== newer.rev)) return null;
  return { ...newer, fields: [...new Set([...older.fields, ...newer.fields])].sort() };
}

export function fieldNames(e: Activity) {
  return e.fields.filter(k => !e.changes.includes(k + '=') && !e.changes.includes(k + 'Δ='));
}

export function activityLine(e: TimedActivity) {
  const who = e.proposalId ? 'MCP/' + e.proposalId : e.actor + ' [' + e.uid + ']';
  const id = (e.canvasId && e.canvasId !== e.entityId ? e.canvasId + '/' : '') + e.entityId;
  return clean([e.at, who, e.action, types[e.entityType], id, e.title.slice(0, 64),
    e.rev ? 'r' + e.rev : '', fieldNames(e).join(','), e.changes].filter(Boolean).join(' '), 600);
}
