import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { getErrorMessage, useStudioFeedback } from '../components/ui/StudioFeedback';
import {
  createLocalStash,
  DraftSession,
  type DraftIssue,
  type FieldSpec,
  type FieldValues,
  type SaveResult,
  type ServerDoc,
} from './draftSync';
import { RevisionConflictError } from './workspaceService';
import { requestVersionCheck } from './appVersion';

interface SyncableDoc {
  id: string;
  rev: number;
  archived?: boolean;
}

export interface UseDraftSyncOptions<T extends SyncableDoc, K extends string> {
  /** Stable name of the document type, used for stash keys and the dirty-draft registry. */
  scope: string;
  uid: string;
  /** Practice mode: no local stash (the sandbox is throwaway and single-user). */
  practiceMode: boolean;
  doc: T | null;
  /** Every doc of this type the room has loaded; keeps background sessions (pages you left while
   *  they were still saving) informed, e.g. that a teammate archived one. */
  allDocs?: T[];
  fields: Record<K, FieldSpec>;
  /** Labels for conflict messages, e.g. { content: 'Content' }. */
  fieldLabels: Record<K, string>;
  /** Noun for messages, e.g. 'page'. */
  noun: string;
  read: (doc: T) => Record<K, string>;
  label: (doc: T) => string;
  /** Persist a patch with compare-and-set on expectedRev. Throw RevisionConflictError on a lost race. */
  write: (docId: string, patch: Partial<Record<K, string>>, expectedRev: number) => Promise<void>;
  autosaveMs?: number;
}

export interface DraftSyncApi<K extends string> {
  values: Record<K, string>;
  set: (key: K, value: string) => void;
  /** Save now (blur, Cmd+S). Resolves when settled: true if everything is on the server. */
  flush: () => Promise<boolean>;
  conflicts: Partial<Record<K, string>>;
  resolve: (key: K, choice: 'mine' | 'theirs') => void;
  isSaving: boolean;
  hasUnsavedWork: boolean;
}

function signature(values: FieldValues): string {
  return JSON.stringify(values);
}

/**
 * Multiplayer-safe drafts for one selected document (see draftSync.ts for the rules).
 * Each document gets its own session that survives switching away, so a page you leave keeps
 * saving (and reporting conflicts) in the background and comes back intact if you return.
 */
export function useDraftSync<T extends SyncableDoc, K extends string>(
  opts: UseDraftSyncOptions<T, K>
): DraftSyncApi<K> {
  const { toast, registerDirtyDraft } = useStudioFeedback();
  const [, rerender] = useReducer((x: number) => x + 1, 0);

  const optsRef = useRef(opts);
  optsRef.current = opts;
  const sessionsRef = useRef(new Map<string, DraftSession>());
  const labelsRef = useRef(new Map<string, string>());
  const currentIdRef = useRef<string | null>(opts.doc?.id ?? null);
  currentIdRef.current = opts.doc?.id ?? null;

  const stash = useMemo(
    () => (opts.practiceMode || !opts.uid ? null : createLocalStash(opts.uid, opts.scope)),
    [opts.practiceMode, opts.uid, opts.scope]
  );

  const toServerDoc = useCallback((doc: T): ServerDoc => {
    return { id: doc.id, rev: doc.rev, values: optsRef.current.read(doc), archived: Boolean(doc.archived) };
  }, []);

  const copyToClipboard = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        toast({ message: 'Copied your version to the clipboard', tone: 'success' });
      } catch {
        toast({ message: 'Could not access the clipboard', tone: 'error' });
      }
    },
    [toast]
  );

  const describeMine = useCallback((session: DraftSession, keys?: string[]) => {
    const labels = optsRef.current.fieldLabels as Record<string, string>;
    const ks = keys && keys.length > 0 ? keys : Object.keys(session.drafts);
    return ks.map((k) => `${labels[k] ?? k}:\n${session.drafts[k]}`).join('\n\n');
  }, []);

  const handleIssue = useCallback(
    (issue: DraftIssue, session: DraftSession) => {
      const o = optsRef.current;
      const label = labelsRef.current.get(session.docId) || `this ${o.noun}`;
      const foreground = session.docId === currentIdRef.current;
      const labels = o.fieldLabels as Record<string, string>;
      if (issue.kind === 'conflict') {
        const names = issue.fields.map((k) => labels[k] ?? k).join(', ');
        if (foreground) {
          toast({
            message: `A teammate edited this ${o.noun} while you were typing`,
            description: `Your text is kept. Choose which version to keep for: ${names}.`,
            tone: 'warning',
          });
        } else {
          toast({
            message: `Your edits to "${label}" clash with a teammate's`,
            description: `Nothing was overwritten. Reopen it to choose a version (${names}).`,
            tone: 'warning',
            durationMs: 12000,
            action: { label: 'Copy my version', onClick: () => copyToClipboard(describeMine(session, issue.fields)) },
          });
        }
      } else if (issue.kind === 'deleted') {
        toast({
          message: `A teammate deleted "${label}"`,
          description: 'Your unsaved text could not be saved there.',
          tone: 'error',
          durationMs: 15000,
          action: { label: 'Copy my text', onClick: () => copyToClipboard(describeMine(session)) },
        });
      } else if (issue.kind === 'archived') {
        toast({
          message: `A teammate archived "${label}"`,
          description: 'Your edits are still saved into it. Restore it from Workspace Settings → Archive.',
          tone: 'warning',
        });
      } else {
        requestVersionCheck(); // an outdated tab is a common cause of rejected writes
        toast({
          message: `Could not save ${o.noun} "${label}"`,
          description: `${getErrorMessage(issue.error)} Your text is kept on this device.`,
          tone: 'error',
          durationMs: 10000,
          action: { label: 'Retry', onClick: () => session.flush() },
        });
      }
    },
    [toast, copyToClipboard, describeMine]
  );

  const save = useCallback(
    async (docId: string, patch: FieldValues, expectedRev: number): Promise<SaveResult> => {
      try {
        await optsRef.current.write(docId, patch as Partial<Record<K, string>>, expectedRev);
        return { kind: 'ok' };
      } catch (err) {
        if (err instanceof RevisionConflictError) {
          if (!err.server) return { kind: 'conflict', server: null };
          const raw = { ...err.server, id: docId } as unknown as T;
          return { kind: 'conflict', server: toServerDoc(raw) };
        }
        throw err;
      }
    },
    [toServerDoc]
  );

  // Sessions are keyed by doc id and created lazily for the selected doc.
  const doc = opts.doc;
  let session: DraftSession | null = null;
  if (doc) {
    labelsRef.current.set(doc.id, opts.label(doc));
    session = sessionsRef.current.get(doc.id) ?? null;
    if (!session) {
      session = new DraftSession(toServerDoc(doc), {
        fields: opts.fields as Record<string, FieldSpec>,
        save,
        stash,
        autosaveMs: opts.autosaveMs ?? 1200,
        onChange: rerender,
        onIssue: handleIssue,
      });
      sessionsRef.current.set(doc.id, session);
    }
  }

  // Feed every server change of the selected doc into its session.
  const serverSig = doc ? `${doc.rev}|${doc.archived ? 1 : 0}|${signature(opts.read(doc))}` : '';
  useEffect(() => {
    if (!doc || !session) return;
    session.serverUpdate(toServerDoc(doc));
    // serverSig captures every field the session cares about
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id, serverSig]);

  // Background sessions (docs left while unsaved) still follow their docs' server changes.
  const allDocs = opts.allDocs;
  useEffect(() => {
    if (!allDocs) return;
    for (const [id, s] of sessionsRef.current) {
      if (id === currentIdRef.current) continue;
      const d = allDocs.find((x) => x.id === id);
      if (d) s.serverUpdate(toServerDoc(d));
    }
  }, [allDocs, toServerDoc]);

  // Leaving a doc: keep saving it in the background, drop the session once it is clean.
  const releaseIfClean = useCallback((id: string) => {
    const s = sessionsRef.current.get(id);
    if (!s || id === currentIdRef.current) return;
    if (!s.hasUnsavedWork() || s.gone) {
      s.dispose();
      sessionsRef.current.delete(id);
    }
  }, []);

  useEffect(() => {
    const id = doc?.id;
    if (!id) return;
    return () => {
      const s = sessionsRef.current.get(id);
      if (!s) return;
      void s.flush().finally(() => releaseIfClean(id));
    };
  }, [doc?.id, releaseIfClean]);

  // Unmount (room switch): flush everything, then stop timers. Guarded so a StrictMode
  // mount/unmount/mount cycle never disposes sessions that are still in use.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    const sessions = sessionsRef.current;
    return () => {
      mountedRef.current = false;
      for (const s of sessions.values()) {
        void s.flush().finally(() => {
          if (!mountedRef.current) s.dispose();
        });
      }
    };
  }, []);

  // Reload, tab close or mobile background: persist unsaved drafts synchronously (no debounce).
  useEffect(() => {
    const persist = () => {
      for (const s of sessionsRef.current.values()) s.writeStashNow();
    };
    window.addEventListener('pagehide', persist);
    return () => window.removeEventListener('pagehide', persist);
  }, []);

  const flushAll = useCallback(async () => {
    await Promise.allSettled(Array.from(sessionsRef.current.values()).map((s) => s.flush()));
  }, []);

  // Room switches and tab close flush every session with unsaved work.
  const anyUnsaved = Array.from(sessionsRef.current.values()).some((s) => s.hasUnsavedWork() && !s.gone);
  useEffect(() => {
    if (!anyUnsaved) return;
    return registerDirtyDraft(`draft-sync:${opts.scope}`, flushAll);
  }, [anyUnsaved, registerDirtyDraft, flushAll, opts.scope]);

  const keys = Object.keys(opts.fields) as K[];
  const empty = useMemo(() => {
    const out = {} as Record<K, string>;
    for (const k of keys) out[k] = '';
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys.join('|')]);

  const current = session;
  return {
    values: (current ? current.drafts : empty) as Record<K, string>,
    set: (key, value) => current?.set(key, value),
    flush: async () => {
      if (!current) return true;
      await current.flush();
      return !current.hasUnsavedWork() && !current.gone;
    },
    conflicts: (current ? current.conflicts : {}) as Partial<Record<K, string>>,
    resolve: (key, choice) => current?.resolve(key, choice),
    isSaving: current ? current.isSaving() : false,
    hasUnsavedWork: current ? current.hasUnsavedWork() : false,
  };
}
