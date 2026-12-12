import { verifyActivityClient } from './verify-activity-client';
import { FirestoreRestClient } from '../server/firebaseAuthRest';
import { activityPage } from '../server/mcpActivity';
// Local demo project only. This never uses Firebase CLI credentials or the configured app.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { activityFor } from '../src/lib/activity';
import { toFsFields } from '../server/firebaseAuthRest';

const dir = process.env.FIREBASE_EMULATORS_PATH || homedir() + '/.cache/firebase/emulators';
const jar = readdirSync(dir).filter(f => /^cloud-firestore-emulator-.*\.jar$/.test(f)).sort().at(-1);
assert(jar, 'Install the Firestore emulator first (firebase setup:emulators:firestore).');
const socket = createServer().listen(0, '127.0.0.1');
await once(socket, 'listening');
const address = socket.address();
assert(address && typeof address !== 'string');
const { port } = address;
socket.close();
await once(socket, 'close');
const project = 'demo-studio-activity';
const proc = spawn('java', ['-jar', dir + '/' + jar, '--host', '127.0.0.1', '--port', String(port),
  '--project_id', project, '--rules', 'firestore.rules'], { stdio: ['ignore', 'pipe', 'pipe'] });
let tail = '';
for (const stream of [proc.stdout, proc.stderr]) stream.on('data', chunk => { tail = (tail + chunk).slice(-1800); });
const root = 'http://127.0.0.1:' + port + '/v1/';
const docs = 'projects/' + project + '/databases/(default)/documents';
const ws = docs + '/workspaces/heckmeck-main';
const path = ws + '/activity/';
const base = activityFor('workItems/task1', { status: 'planned', rev: 1 }, { status: 'done' }, 'a', 'Minh', 'update')!;
function token(uid: string, verified = true) {
  const b64 = (obj: object) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return b64({ alg: 'none' }) + '.' + b64({ sub: uid, user_id: uid, aud: project, email_verified: verified,
    email: uid === 'o' ? 'trieuan0505@gmail.com' : uid + '@example.test', iat: 1, exp: 4102444800 }) + '.';
}
async function request(expected: number, url: string, auth: string, body?: object) {
  const res = await fetch(root + url, { method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body) });
  assert.equal(res.status, expected, (await res.text()).slice(0, 500));
}
const commit = (expected: number, auth: string, write: object) => request(expected, docs + ':commit', auth, { writes: [write] });
function write(id: string, fields: object, stamp = true) {
  return { update: { name: path + id, fields: toFsFields({ ...base, ...fields }) },
    updateTransforms: stamp ? [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] : [] };
}
try {
  for (let i = 0; i < 150; i++) {
    if (proc.exitCode !== null || i === 149) throw Error(tail);
    if (await fetch(root).catch(() => null)) break;
    await delay(100);
  }
  await commit(200, 'owner', { update: { name: ws, fields: toFsFields({ memberUids: ['o', 'a', 'b'], ownerUid: 'o' }) } });
  await commit(200, token('a'), write('valid', {}));
  await commit(200, token('a'), write('longLinks', { fields: ['linkedArchIds'], changes: 'linkedArchIdsΔ=–→dd' }));
  await commit(200, token('o'), write('mcp', { uid: 'o', action: 'apply', proposalId: 'p1' }));
  await request(200, path + 'valid', token('b'));
  await request(403, path + 'valid', token('outside'));
  await commit(403, token('a', false), write('unverified', {}));
  await commit(403, token('outside'), write('external', { uid: 'outside' }));
  await commit(403, token('a'), write('clock', { at: '2020-01-01' }, false));
  for (const fields of [{ uid: 'b' }, { content: 'body' }, { fields: ['unsafe'] }, { title: 'x'.repeat(161) },
    { action: 'apply', proposalId: 'p1' }, { changes: 'content=secret' }, { rev: -1 }, { action: 'unknown' }]) {
    await commit(403, token('a'), write('bad', fields));
  }
  for (const uid of ['a','b','o']) {
    await commit(403, token(uid), write('valid', { uid }));
    await commit(403, token(uid), { delete: path + 'valid' });
  }
  // Same commit timestamp for two rows. A timestamp-only cursor would lose the second.
  await request(200, docs + ':commit', token('a'), { writes: ['tieA', 'tieB'].map(id => write(id, { entityId: 'tied' })) });
  const local = new FirestoreRestClient(token('o'));
  Object.assign(local, { baseDocPrefix: docs, baseUrl: root + docs });
  const args = { mode: 'detail' as const, limit: 1, entityId: 'tied', from: '2000-01-01T00:00:00Z' };
  const page = await activityPage(local, args);
  assert.equal(page.count, 1);
  assert(page.nextCursor?.endsWith('|tieB'));
  const next = await activityPage(local, { ...args, cursor: page.nextCursor! });
  assert.equal(next.count, 1);
  assert.equal(next.nextCursor, null);
  assert.equal((await activityPage(local, { ...args, to: '2001-01-01T00:00:00Z' })).count, 0);
  await verifyActivityClient(port);
  console.log('PASS: activity permissions, forged identities, fields, timestamps, MCP attribution and immutability');
} finally {
  proc.kill();
}
