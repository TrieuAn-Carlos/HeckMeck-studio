/**
 * Multiplayer draft-sync verification (pure, no Firebase).
 * Run: npx tsx scripts/verify-draft-sync.ts
 *
 * A fake server applies writes with the same compare-and-set rule as firestore.rules
 * (incoming rev must equal existing rev + 1) and lets tests hold writes "offline".
 */
import assert from 'node:assert/strict';
import {
  DraftSession,
  mergeField,
  type DraftIssue,
  type DraftStash,
  type FieldValues,
  type SaveResult,
  type ServerDoc,
  type StashStore,
} from '../src/lib/draftSync';

const eq = (a: string, b: string) => a === b;
let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`PASS: ${name}`);
}

class FakeServer {
  doc: { rev: number; values: FieldValues } | null;
  writes: Array<{ patch: FieldValues; expectedRev: number }> = [];
  offline = false;
  private held: Array<() => void> = [];
  constructor(values: FieldValues, rev = 1) {
    this.doc = { rev, values: { ...values } };
  }
  snapshot(id = 'd1'): ServerDoc {
    if (!this.doc) throw new Error('deleted');
    return { id, rev: this.doc.rev, values: { ...this.doc.values } };
  }
  /** Teammate write (or any increment-based write). */
  teammate(patch: FieldValues) {
    if (!this.doc) return;
    this.doc = { rev: this.doc.rev + 1, values: { ...this.doc.values, ...patch } };
  }
  private apply(patch: FieldValues, expectedRev: number): SaveResult {
    if (!this.doc) return { kind: 'conflict', server: null };
    if (this.doc.rev !== expectedRev) return { kind: 'conflict', server: this.snapshot() };
    this.doc = { rev: expectedRev + 1, values: { ...this.doc.values, ...patch } };
    return { kind: 'ok' };
  }
  save = (_id: string, patch: FieldValues, expectedRev: number): Promise<SaveResult> => {
    this.writes.push({ patch, expectedRev });
    if (!this.offline) return Promise.resolve(this.apply(patch, expectedRev));
    return new Promise((resolve) => this.held.push(() => resolve(this.apply(patch, expectedRev))));
  };
  async reconnect() {
    this.offline = false;
    const held = this.held.splice(0);
    held.forEach((r) => r());
    await tick();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function makeSession(server: FakeServer, extra: Partial<ConstructorParameters<typeof DraftSession>[1]> = {}) {
  const issues: DraftIssue[] = [];
  const s = new DraftSession(server.snapshot(), {
    fields: {
      title: { normalize: (v) => v.trim(), required: true },
      content: {},
    },
    save: server.save,
    onIssue: (i) => issues.push(i),
    ...extra,
  });
  return { s, issues };
}

function memoryStash(): StashStore & { data: Map<string, DraftStash> } {
  const data = new Map<string, DraftStash>();
  return {
    data,
    load: (id) => data.get(id) ?? null,
    save: (st) => void data.set(st.docId, JSON.parse(JSON.stringify(st))),
    clear: (id) => void data.delete(id),
  };
}

async function main() {
  await check('three-way merge: untouched, mine-only, converged, both-changed', () => {
    assert.deepEqual(mergeField('a', 'a', 'mine', eq), { draft: 'mine', conflict: false });
    assert.deepEqual(mergeField('a', 'theirs', 'a', eq), { draft: 'theirs', conflict: false });
    assert.deepEqual(mergeField('a', 'same', 'same', eq), { draft: 'same', conflict: false });
    assert.deepEqual(mergeField('a', 'theirs', 'mine', eq), { draft: 'mine', conflict: true });
  });

  await check('own save echo never wipes text typed while the save is in flight', async () => {
    const srv = new FakeServer({ title: 'T', content: 'hello' });
    const { s } = makeSession(srv);
    srv.offline = true;
    s.set('content', 'hello wor');
    const p = s.flush();
    // latency-compensated echo of my own pending write arrives, then I keep typing
    s.serverUpdate({ id: 'd1', rev: 2, values: { title: 'T', content: 'hello wor' } });
    s.set('content', 'hello world');
    assert.equal(s.drafts.content, 'hello world');
    await srv.reconnect();
    await p;
    await s.flush();
    assert.equal(srv.doc!.values.content, 'hello world');
    assert.equal(s.drafts.content, 'hello world');
  });

  await check('teammate edit of another field is adopted, mine is kept and saved', async () => {
    const srv = new FakeServer({ title: 'T', content: 'c' });
    const { s, issues } = makeSession(srv);
    s.set('content', 'my text');
    srv.teammate({ title: 'Their title' });
    s.serverUpdate(srv.snapshot());
    assert.equal(s.drafts.title, 'Their title');
    assert.equal(s.drafts.content, 'my text');
    await s.flush();
    assert.deepEqual(srv.doc!.values, { title: 'Their title', content: 'my text' });
    assert.equal(issues.length, 0);
  });

  await check('same field edited by both: conflict, nothing overwritten until resolved', async () => {
    const srv = new FakeServer({ title: 'T', content: 'base' });
    const { s, issues } = makeSession(srv);
    s.set('content', 'mine');
    srv.teammate({ content: 'theirs' });
    s.serverUpdate(srv.snapshot());
    assert.equal(s.drafts.content, 'mine');
    assert.equal(s.conflicts.content, 'theirs');
    assert.deepEqual(issues.map((i) => i.kind), ['conflict']);
    await s.flush();
    assert.equal(srv.doc!.values.content, 'theirs', 'conflicted field must not be auto-saved');
    s.resolve('content', 'theirs');
    assert.equal(s.drafts.content, 'theirs');
    assert.equal(s.hasUnsavedWork(), false);
  });

  await check('"Keep mine" deliberately overwrites after a conflict', async () => {
    const srv = new FakeServer({ title: 'T', content: 'base' });
    const { s } = makeSession(srv);
    s.set('content', 'mine');
    srv.teammate({ content: 'theirs' });
    s.serverUpdate(srv.snapshot());
    s.resolve('content', 'mine');
    await s.flush();
    assert.equal(srv.doc!.values.content, 'mine');
  });

  await check('CAS rejection (teammate wrote first, unseen): untouched fields re-saved, clash flagged', async () => {
    const srv = new FakeServer({ title: 'T', content: 'base' });
    const { s } = makeSession(srv);
    s.set('title', 'My title');
    s.set('content', 'mine');
    srv.teammate({ content: 'theirs' }); // snapshot not delivered yet
    await s.flush();
    assert.equal(srv.doc!.values.title, 'My title', 'non-conflicting field saved after rebase');
    assert.equal(srv.doc!.values.content, 'theirs', 'teammate text preserved');
    assert.equal(s.conflicts.content, 'theirs');
    assert.equal(s.drafts.content, 'mine', 'my text kept locally');
  });

  await check('offline: only one write queued; a rejected first write cannot be bypassed', async () => {
    const srv = new FakeServer({ title: 'T', content: 'v0' });
    const { s } = makeSession(srv);
    srv.offline = true;
    s.set('content', 'v1');
    const p = s.flush();
    s.set('content', 'v2');
    void s.flush();
    s.set('content', 'v3');
    void s.flush();
    assert.equal(srv.writes.length, 1, 'must not chain optimistic CAS writes');
    srv.teammate({ content: 'theirs' }); // server moves on while I am offline
    await srv.reconnect();
    await p;
    await tick();
    assert.equal(srv.doc!.values.content, 'theirs');
    assert.equal(s.drafts.content, 'v3', 'latest local text kept');
    assert.equal(s.conflicts.content, 'theirs');
  });

  await check('interleaved increment write (e.g. move to folder) is rebased transparently', async () => {
    const srv = new FakeServer({ title: 'T', content: 'c' });
    const { s, issues } = makeSession(srv);
    s.set('content', 'new');
    srv.teammate({}); // rev bump only (folder/status/archive field outside the draft)
    await s.flush();
    assert.equal(srv.doc!.values.content, 'new');
    assert.equal(issues.length, 0);
  });

  await check('deleted document: saving stops, stash kept, issue raised', async () => {
    const srv = new FakeServer({ title: 'T', content: 'c' });
    const stash = memoryStash();
    const { s, issues } = makeSession(srv, { stash });
    s.set('content', 'unsaved');
    srv.doc = null;
    await s.flush();
    assert.equal(s.gone, 'deleted');
    assert.equal(issues.at(-1)?.kind, 'deleted');
    assert.equal(stash.data.get('d1')?.drafts.content, 'unsaved');
  });

  await check('stash restore after reload merges against newer server state', async () => {
    const srv = new FakeServer({ title: 'T', content: 'base' });
    const stash = memoryStash();
    const a = makeSession(srv, { stash });
    srv.offline = true;
    a.s.set('content', 'typed before crash');
    a.s.set('title', 'New T');
    void a.s.flush();
    a.s.writeStashNow();
    // crash: the held write never reaches the server; teammate edits the title meanwhile
    srv.offline = false;
    srv.teammate({ title: 'Their T' });
    const b = makeSession(srv, { stash });
    assert.equal(b.s.drafts.content, 'typed before crash');
    assert.equal(b.s.conflicts.title, 'Their T');
    await b.s.flush();
    assert.equal(srv.doc!.values.content, 'typed before crash');
    assert.equal(srv.doc!.values.title, 'Their T');
  });

  await check('normalisation: trailing space while typing is not wiped by own echo; empty title never saved', async () => {
    const srv = new FakeServer({ title: 'T', content: 'c' });
    const { s } = makeSession(srv);
    s.set('title', 'Hello ');
    await s.flush();
    s.serverUpdate(srv.snapshot());
    assert.equal(s.drafts.title, 'Hello ');
    assert.equal(srv.doc!.values.title, 'Hello');
    s.set('title', '   ');
    await s.flush();
    assert.equal(srv.doc!.values.title, 'Hello');
  });

  await check('older cached snapshot after a save is ignored', async () => {
    const srv = new FakeServer({ title: 'T', content: 'c' });
    const { s } = makeSession(srv);
    s.set('content', 'new');
    await s.flush();
    s.serverUpdate({ id: 'd1', rev: 1, values: { title: 'T', content: 'c' } });
    assert.equal(s.drafts.content, 'new');
  });

  console.log(`\nALL ${passed} DRAFT-SYNC CHECKS PASSED.`);
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
