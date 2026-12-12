import { z } from 'zod';
import { actions, activityFor, activityLine, types, type TimedActivity } from '../src/lib/activity.ts';
import { makeServerId, WORKSPACE_ID } from './mcpConfig.ts';
import type { AtomicCommitWrite, FirestoreRestClient } from './firebaseAuthRest.ts';

const collection = 'workspaces/' + WORKSPACE_ID + '/activity';
export function proposalEvent(write: AtomicCommitWrite, before: Record<string, unknown> | undefined,
  uid: string, proposalId: string, rollback = false): AtomicCommitWrite {
  const event = activityFor(write.path, before, write.data ?? null, uid, 'MCP', write.type, proposalId, rollback)!;
  return { type: 'create', path: collection + '/' + makeServerId('evt'), data: { ...event }, serverTimestampFields: ['at'] };
}

const instant = z.string().datetime({ offset: true });
export const activityInput = z.strictObject({
  from: instant.optional().describe('Inclusive ISO time'),
  to: instant.optional().describe('Exclusive ISO time'),
  person: z.string().trim().min(1).max(128).optional().describe('UID or exact display name'),
  entityId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional(),
  canvasId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/).optional().describe('Include shapes and edges'),
  action: z.enum(actions).optional(),
  mode: z.enum(['person', 'day', 'detail']).default('person'),
  limit: z.number().int().min(1).max(50).default(20),
  cursor: z.string().max(180).regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z\|[a-zA-Z0-9_-]{1,128}$/).optional(),
});

function digest(events: TimedActivity[], byDay: boolean) {
  const groups = new Map<string, Map<string, number>>();
  for (const e of events) {
    const key = byDay ? e.at.slice(0, 10) : e.proposalId ? 'MCP' : e.actor + ' [' + e.uid + ']';
    const group = groups.get(key) ?? new Map<string, number>();
    groups.set(key, group);
    const status = e.changes.match(/(?:^| )(?:status|decisionStatus)=[^ ]*→([\w-]+)/)?.[1];
    const label = types[e.entityType] + ' ' + (status && e.action === 'status' ? '→ ' + status : e.action);
    group.set(label, (group.get(label) ?? 0) + 1);
  }
  return [...groups].map(([key, counts]) =>
    key.replace(/[\r\n]/g, ' ') + ': ' + [...counts].map(([k, n]) => n + ' ' + k).join(', '));
}

export async function activityPage(fs: FirestoreRestClient, input: z.output<typeof activityInput>) {
  const { from, to, person, entityId, action, canvasId, mode, limit, cursor } = input;
  if (from && to && Date.parse(from) >= Date.parse(to)) throw Error('from must precede to');
  const [at, id] = cursor?.split('|') ?? [];
  if (at && !instant.safeParse(at).success) throw Error('Invalid cursor timestamp');
  const filters: object[] = [];
  const filter = (fieldPath: string, op: string, value: object) =>
    filters.push({ fieldFilter: { field: { fieldPath }, op, value } });
  if (entityId) filter('entityId', 'EQUAL', { stringValue: entityId });
  else if (canvasId) filter('canvasId', 'EQUAL', { stringValue: canvasId });
  if (from) filter('at', 'GREATER_THAN_OR_EQUAL', { timestampValue: from });
  if (to) filter('at', 'LESS_THAN', { timestampValue: to });
  // Keep the index set small. Post-filter within one bounded scan, continuing even on a sparse/empty page.
  const scan = person || action || (entityId && canvasId) ? 80 : limit;
  const rows = await fs.listDocs<TimedActivity>(collection, scan + 1, {
    structured: {
      ...(filters.length ? { where: { compositeFilter: { op: 'AND', filters } } } : {}),
      orderBy: ['at', '__name__'].map(fieldPath => ({ field: { fieldPath }, direction: 'DESCENDING' })),
      ...(at ? { startAt: { before: false, values: [{ timestampValue: at }, { referenceValue: fs.fullDocName(collection + '/' + id) }] } } : {}),
    },
  });
  const selected: TimedActivity[] = [];
  let i = 0;
  while (i < Math.min(rows.length, scan) && selected.length < limit) {
    const e = rows[i++];
    if (person && person !== e.uid && person.toLowerCase() !== e.actor.toLowerCase()) continue;
    if (action && action !== e.action || canvasId && canvasId !== e.canvasId) continue;
    selected.push(e);
  }
  const last = rows[i - 1];
  return { mode, count: selected.length, lines: mode === 'detail' ? selected.map(activityLine) : digest(selected, mode === 'day'),
    nextCursor: i < rows.length ? last.at + '|' + last.id : null };
}
