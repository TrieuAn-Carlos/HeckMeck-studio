import { collection, doc, getDocFromCache, getDocs, limit, orderBy, query, serverTimestamp,
  where, writeBatch, type DocumentReference } from 'firebase/firestore';
import { auth, db } from './firebase';
import { WORKSPACE_ID } from '../types/studio';
import { activityFor, editWindow, mergeEdits, type Activity, type TimedActivity } from './activity';
import { getTutorialSandboxState, isPracticeId, isTutorialSandboxActive } from './tutorialSandboxStore';

const log = () => collection(db, 'workspaces', WORKSPACE_ID, 'activity');
const pending = new Map<string, { event: TimedActivity; timer: ReturnType<typeof setTimeout>; start: number }>();

// Only acknowledged plain edits wait. State changes and proposal actions are separate milestones.
export function flushActivity(path?: string) {
  if (isTutorialSandboxActive()) return;
  const batch = writeBatch(db);
  let count = 0;
  for (const [key, { event, timer }] of pending) {
    if (path && path !== key) continue;
    pending.delete(key);
    clearTimeout(timer);
    if (event.uid !== auth.currentUser?.uid) continue;
    batch.set(doc(log()), { ...event, at: serverTimestamp() });
    count++;
  }
  if (count) void batch.commit().catch(() => console.warn('Could not save recent edit history.'));
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => flushActivity());

function enqueue(path: string, entry: Activity) {
  const prior = pending.get(path);
  const event = { ...entry, at: new Date().toISOString() };
  const merged = prior && mergeEdits(prior.event, event);
  if (merged) clearTimeout(prior.timer);
  else if (prior) flushActivity(path);
  if (!merged && pending.size >= 400) flushActivity();
  const start = merged ? prior.start : Date.now();
  const timer = setTimeout(() => flushActivity(path), Math.min(editWindow, start + 120_000 - Date.now()));
  pending.set(path, { event: merged ?? event, timer, start });
}

type Data = Record<string, unknown>;

// Keep sanitization and existing increment/CAS transforms at the service boundary.
// The local Firestore cache provides the pre-image without a second network read.
export function activityBatch() {
  const batch = writeBatch(db);
  const mutations: { ref: DocumentReference; data: Data | null; op: 'create' | 'update' | 'delete' }[] = [];
  return {
    set(ref: DocumentReference, data: Data) {
      batch.set(ref, data);
      mutations.push({ ref, data, op: 'create' });
    },
    update(ref: DocumentReference, data: Data) {
      batch.update(ref, data);
      if (ref.parent.id !== 'workspaces') mutations.push({ ref, data, op: 'update' });
    },
    delete(ref: DocumentReference) {
      batch.delete(ref);
      mutations.push({ ref, data: null, op: 'delete' });
    },
    async commit() {
      const user = auth.currentUser;
      if (!user || isTutorialSandboxActive()) throw new Error('Live workspace unavailable');
      const [profile, previous] = await Promise.all([
        getDocFromCache(doc(db, 'workspaces', WORKSPACE_ID, 'members', user.uid)).catch(() => null),
        Promise.all(mutations.map(m => m.op === 'create' ? null : getDocFromCache(m.ref).catch(() => null))),
      ]);
      if (isTutorialSandboxActive() || auth.currentUser?.uid !== user.uid) throw new Error('Workspace changed');
      const actor = profile?.data()?.displayName || user.displayName || user.uid;
      const edits = new Map<string, Activity>();
      mutations.forEach(({ ref, op, data }, i) => {
        const event = activityFor(ref.path, previous[i]?.data(), data, user.uid, actor, op);
        if (!event) return;
        if (event.action === 'edit') edits.set(ref.path, event);
        else {
          flushActivity(ref.path);
          batch.set(doc(log()), { ...event, at: serverTimestamp() });
        }
      });
      await batch.commit();
      for (const [path, event] of edits) enqueue(path, event);
    },
  };
}

export function recordCreate(ref: DocumentReference, data: Data) {
  const batch = activityBatch();
  batch.set(ref, data);
  return batch.commit();
}
export function recordUpdate(ref: DocumentReference, data: Data) {
  const batch = activityBatch();
  batch.update(ref, data);
  return batch.commit();
}
export function recordDelete(ref: DocumentReference) {
  const batch = activityBatch();
  batch.delete(ref);
  return batch.commit();
}

export async function readActivity(id = '', diagram = false, size = 12): Promise<TimedActivity[]> {
  const sb = getTutorialSandboxState();
  const field = diagram ? 'canvasId' : 'entityId';
  if (sb) return sb.activity.filter(e => !id || e[field] === id).slice(0, size);
  if (isPracticeId(id)) return [];
  flushActivity();
  const result = await getDocs(query(log(), ...(id ? [where(field, '==', id)] : []), orderBy('at', 'desc'), limit(size)));
  return result.docs.map(d => {
    const { at, ...data } = d.data({ serverTimestamps: 'estimate' });
    return { ...data, at: at.toDate().toISOString() } as TimedActivity;
  });
}
