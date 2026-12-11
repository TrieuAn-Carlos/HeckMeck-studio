/**
 * Conflict-safe draft syncing for text documents edited by several teammates at once.
 *
 * One DraftSession per document holds:
 *  - base:   the last server state the drafts were derived from (rev + field values)
 *  - drafts: what the inputs show
 *  - conflicts: fields both the teammate and I changed, keyed to the teammate's value
 *
 * Rules that keep it safe:
 *  - Incoming server state is merged per field (three-way): a field I did not touch takes the
 *    teammate's value, a field only I touched keeps mine, a field we both changed differently
 *    becomes a conflict and is never saved until I resolve it.
 *  - Saves are compare-and-set on `rev` (Firestore rules require rev == existing + 1), and only ONE
 *    save per document is in flight. Edits made meanwhile are coalesced into the next save, which is
 *    only built after the previous one settled. A chain of optimistic writes can therefore never
 *    commit on top of a rejected one.
 *  - Unsaved drafts are mirrored to a local stash so a reload, a crash or a long offline spell does
 *    not lose them; on restore they are merged against the server like any other change.
 *
 * Framework-free so it can be unit tested (scripts/verify-draft-sync.ts).
 */

export type FieldValues = Record<string, string>;

export interface ServerDoc {
  id: string;
  rev: number;
  values: FieldValues;
  archived?: boolean;
}

export type SaveResult = { kind: 'ok' } | { kind: 'conflict'; server: ServerDoc | null };

export interface FieldSpec {
  /** Canonical form used for comparisons and for what gets saved (e.g. trimmed title). */
  normalize?: (value: string) => string;
  /** A field whose canonical value is empty is never saved (e.g. a title). */
  required?: boolean;
}

export type DraftIssue =
  | { kind: 'conflict'; fields: string[] }
  | { kind: 'deleted' }
  | { kind: 'archived' }
  | { kind: 'error'; error: unknown };

export interface DraftStash {
  v: 1;
  docId: string;
  base: { rev: number; values: FieldValues };
  drafts: FieldValues;
  conflicts: FieldValues;
  savedAt: number;
}

export interface StashStore {
  load(docId: string): DraftStash | null;
  save(stash: DraftStash): void;
  clear(docId: string): void;
}

export interface DraftSessionOptions {
  fields: Record<string, FieldSpec>;
  save: (docId: string, patch: FieldValues, expectedRev: number) => Promise<SaveResult>;
  stash?: StashStore | null;
  autosaveMs?: number;
  onChange?: () => void;
  onIssue?: (issue: DraftIssue, session: DraftSession) => void;
  /** Timer hooks, injectable for tests. */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

const MAX_SAVE_ATTEMPTS = 4;
const STASH_DEBOUNCE_MS = 400;
const STASH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Three-way merge of one field. Pure. */
export function mergeField(
  base: string,
  server: string,
  draft: string,
  eq: (a: string, b: string) => boolean
): { draft: string; conflict: boolean } {
  if (eq(server, base)) return { draft, conflict: false }; // teammate did not change it
  if (eq(draft, base)) return { draft: server, conflict: false }; // I did not change it
  if (eq(draft, server)) return { draft, conflict: false }; // we converged
  return { draft, conflict: true };
}

export class DraftSession {
  readonly docId: string;
  base: { rev: number; values: FieldValues };
  drafts: FieldValues;
  conflicts: FieldValues = {};
  status: 'idle' | 'saving' | 'error' = 'idle';
  gone: null | 'deleted' = null;
  archivedRemotely = false;
  lastError: unknown = null;

  private opts: DraftSessionOptions;
  private keys: string[];
  private inflight: Promise<void> | null = null;
  private latest: ServerDoc | null = null;
  private autosaveTimer: unknown = null;
  private stashTimer: unknown = null;
  private disposed = false;

  constructor(initial: ServerDoc, opts: DraftSessionOptions) {
    this.docId = initial.id;
    this.opts = opts;
    this.keys = Object.keys(opts.fields);
    this.base = { rev: initial.rev, values: this.pick(initial.values) };
    this.drafts = { ...this.base.values };
    this.archivedRemotely = Boolean(initial.archived);
    this.restoreStash(initial);
  }

  // ---------- comparisons ----------

  private norm(k: string, v: string): string {
    const f = this.opts.fields[k]?.normalize;
    return f ? f(v) : v;
  }

  eq(k: string, a: string, b: string): boolean {
    return this.norm(k, a) === this.norm(k, b);
  }

  private pick(values: FieldValues): FieldValues {
    const out: FieldValues = {};
    for (const k of this.keys) out[k] = typeof values[k] === 'string' ? values[k] : '';
    return out;
  }

  /** Fields with unsaved, savable changes (conflicted fields excluded). */
  dirtyKeys(): string[] {
    return this.keys.filter((k) => {
      if (k in this.conflicts) return false;
      if (this.eq(k, this.drafts[k], this.base.values[k])) return false;
      if (this.opts.fields[k]?.required && this.norm(k, this.drafts[k]) === '') return false;
      return true;
    });
  }

  /** True while anything local is not yet on the server (unsaved, saving or conflicted). */
  hasUnsavedWork(): boolean {
    return this.dirtyKeys().length > 0 || Object.keys(this.conflicts).length > 0 || this.inflight !== null;
  }

  isSaving(): boolean {
    return this.inflight !== null;
  }

  // ---------- local edits ----------

  set(k: string, value: string): void {
    if (!this.keys.includes(k) || this.disposed) return;
    this.drafts = { ...this.drafts, [k]: value };
    if (k in this.conflicts && this.eq(k, value, this.conflicts[k])) {
      const next = { ...this.conflicts };
      delete next[k];
      this.conflicts = next;
    }
    this.scheduleAutosave();
    this.scheduleStash();
    this.emit();
  }

  /** Resolve a conflicted field. 'mine' deliberately overwrites the teammate's value on next save. */
  resolve(k: string, choice: 'mine' | 'theirs'): void {
    if (!(k in this.conflicts)) return;
    const theirs = this.conflicts[k];
    const next = { ...this.conflicts };
    delete next[k];
    this.conflicts = next;
    if (choice === 'theirs') this.drafts = { ...this.drafts, [k]: theirs };
    // base already holds the teammate's server value, so 'mine' is now an ordinary dirty field.
    this.scheduleStash();
    this.emit();
    if (choice === 'mine') void this.flush();
  }

  // ---------- server updates ----------

  /** Feed every snapshot of this document. Deferred while a save is in flight. */
  serverUpdate(doc: ServerDoc): void {
    if (doc.id !== this.docId || this.disposed) return;
    this.latest = doc;
    if (this.inflight) return; // reconciled once the in-flight save settles
    this.reconcile(doc);
  }

  private reconcile(doc: ServerDoc, force = false): void {
    if (!force && doc.rev < this.base.rev) return; // older cached snapshot
    const values = this.pick(doc.values);
    const unchanged =
      doc.rev === this.base.rev && this.keys.every((k) => values[k] === this.base.values[k]);
    if (doc.archived && !this.archivedRemotely) {
      this.archivedRemotely = true;
      this.opts.onIssue?.({ kind: 'archived' }, this);
    } else if (!doc.archived) {
      this.archivedRemotely = false;
    }
    if (unchanged) return;

    const drafts = { ...this.drafts };
    const conflicts = { ...this.conflicts };
    const newConflicts: string[] = [];
    for (const k of this.keys) {
      if (k in conflicts) {
        if (this.eq(k, drafts[k], values[k])) delete conflicts[k];
        else conflicts[k] = values[k];
        continue;
      }
      const r = mergeField(this.base.values[k], values[k], drafts[k], (a, b) => this.eq(k, a, b));
      drafts[k] = r.draft;
      if (r.conflict) {
        conflicts[k] = values[k];
        newConflicts.push(k);
      }
    }
    this.drafts = drafts;
    this.conflicts = conflicts;
    this.base = { rev: doc.rev, values };
    if (newConflicts.length > 0) this.opts.onIssue?.({ kind: 'conflict', fields: newConflicts }, this);
    this.scheduleStash();
    this.emit();
  }

  // ---------- saving ----------

  /**
   * Save every dirty field. Resolves when nothing savable is left or saving stopped (conflict,
   * deletion, error). Concurrent callers share the same run; at most one write is in flight.
   */
  flush(): Promise<void> {
    this.clearAutosave();
    if (this.inflight) return this.inflight;
    if (this.dirtyKeys().length === 0 || this.gone) return Promise.resolve();
    const run = this.runSaveLoop().finally(() => {
      if (this.inflight === run) this.inflight = null;
      // Anything typed while the last write was settling is saved by the next autosave tick.
      if (this.dirtyKeys().length > 0 && this.status !== 'error' && !this.gone) this.scheduleAutosave();
      if (this.latest && this.latest.rev > this.base.rev) this.reconcile(this.latest);
      this.writeStashNow();
      this.emit();
    });
    this.inflight = run;
    this.emit();
    return run;
  }

  private async runSaveLoop(): Promise<void> {
    let attempts = 0;
    for (;;) {
      if (this.disposed || this.gone) return;
      const keys = this.dirtyKeys();
      if (keys.length === 0) {
        this.status = 'idle';
        return;
      }
      if (attempts++ >= MAX_SAVE_ATTEMPTS) {
        this.status = 'error';
        this.lastError = new Error('Too many concurrent edits; please try again.');
        this.opts.onIssue?.({ kind: 'error', error: this.lastError }, this);
        return;
      }
      const patch: FieldValues = {};
      for (const k of keys) patch[k] = this.norm(k, this.drafts[k]);
      const expectedRev = this.base.rev;
      this.status = 'saving';
      this.emit();

      let result: SaveResult;
      try {
        result = await this.opts.save(this.docId, patch, expectedRev);
      } catch (error) {
        this.status = 'error';
        this.lastError = error;
        this.opts.onIssue?.({ kind: 'error', error }, this);
        return;
      }
      this.lastError = null;

      if (result.kind === 'ok') {
        // CAS succeeded: the server was exactly at base.rev, so base + patch is the new server state.
        this.base = { rev: expectedRev + 1, values: { ...this.base.values, ...patch } };
        if (this.latest && this.latest.rev > this.base.rev) this.reconcile(this.latest);
        continue; // pick up anything typed meanwhile
      }

      // CAS rejected: someone else wrote first (or the doc is gone).
      if (!result.server) {
        this.gone = 'deleted';
        this.status = 'idle';
        this.opts.onIssue?.({ kind: 'deleted' }, this);
        this.writeStashNow();
        this.emit();
        return;
      }
      this.latest = result.server;
      this.reconcile(result.server, true);
      // Loop: fields the teammate did not touch are saved again against the new rev.
    }
  }

  // ---------- timers & stash ----------

  private scheduleAutosave(): void {
    const ms = this.opts.autosaveMs;
    if (!ms || this.disposed) return;
    this.clearAutosave();
    const setT = this.opts.setTimer ?? ((fn: () => void, t: number) => setTimeout(fn, t));
    this.autosaveTimer = setT(() => {
      this.autosaveTimer = null;
      void this.flush();
    }, ms);
  }

  private clearAutosave(): void {
    if (this.autosaveTimer === null) return;
    const clearT = this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    clearT(this.autosaveTimer);
    this.autosaveTimer = null;
  }

  private scheduleStash(): void {
    if (!this.opts.stash || this.disposed) return;
    if (this.stashTimer !== null) return;
    const setT = this.opts.setTimer ?? ((fn: () => void, t: number) => setTimeout(fn, t));
    this.stashTimer = setT(() => {
      this.stashTimer = null;
      this.writeStashNow();
    }, STASH_DEBOUNCE_MS);
  }

  writeStashNow(): void {
    const store = this.opts.stash;
    if (!store) return;
    try {
      if (this.hasUnsavedWork() || this.gone) {
        store.save({
          v: 1,
          docId: this.docId,
          base: this.base,
          drafts: this.drafts,
          conflicts: this.conflicts,
          savedAt: Date.now(),
        });
      } else {
        store.clear(this.docId);
      }
    } catch {
      // Storage full or disabled: drafts stay in memory.
    }
  }

  private restoreStash(server: ServerDoc): void {
    const store = this.opts.stash;
    if (!store) return;
    let stash: DraftStash | null = null;
    try {
      stash = store.load(this.docId);
    } catch {
      stash = null;
    }
    if (!stash || stash.v !== 1 || stash.docId !== this.docId) return;
    if (Date.now() - stash.savedAt > STASH_MAX_AGE_MS) {
      store.clear(this.docId);
      return;
    }
    const stashBase = this.pick(stash.base.values);
    const stashDrafts = this.pick(stash.drafts);
    const drafts: FieldValues = { ...this.base.values };
    const conflicts: FieldValues = {};
    for (const k of this.keys) {
      const serverV = this.base.values[k];
      if (k in (stash.conflicts || {})) {
        drafts[k] = stashDrafts[k];
        if (!this.eq(k, stashDrafts[k], serverV)) conflicts[k] = serverV;
        continue;
      }
      const r = mergeField(stashBase[k], serverV, stashDrafts[k], (a, b) => this.eq(k, a, b));
      drafts[k] = r.draft;
      if (r.conflict) conflicts[k] = serverV;
    }
    this.drafts = drafts;
    this.conflicts = conflicts;
    if (this.dirtyKeys().length > 0) this.scheduleAutosave();
    if (!this.hasUnsavedWork()) store.clear(this.docId);
  }

  private emit(): void {
    if (!this.disposed) this.opts.onChange?.();
  }

  /** Stop timers. Any in-flight write still settles; its stash is kept if work was left. */
  dispose(): void {
    this.clearAutosave();
    if (this.stashTimer !== null) {
      const clearT = this.opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
      clearT(this.stashTimer);
      this.stashTimer = null;
    }
    this.writeStashNow();
    this.disposed = true;
  }
}

/** localStorage-backed stash, namespaced per signed-in user and per document type. */
export function createLocalStash(uid: string, scope: string): StashStore | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  const key = (docId: string) => `heckmeck-draft:${uid}:${scope}:${docId}`;
  return {
    load(docId) {
      const raw = window.localStorage.getItem(key(docId));
      return raw ? (JSON.parse(raw) as DraftStash) : null;
    },
    save(stash) {
      window.localStorage.setItem(key(stash.docId), JSON.stringify(stash));
    },
    clear(docId) {
      window.localStorage.removeItem(key(docId));
    },
  };
}
