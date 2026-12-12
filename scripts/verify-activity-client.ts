import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { terminate } from 'firebase/firestore';
import { deleteApp } from 'firebase/app';

// Exercise the real service and Firebase SDK with an isolated demo app. Replace only
// the Firebase initialization module, never the writes, queries, cache or rules.
export async function verifyActivityClient(port: number) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    plugins: [{
      name: 'local-demo-firestore',
      enforce: 'pre',
      load(id) {
        if (!id.endsWith('/src/lib/firebase.ts')) return;
        return `
          import { initializeApp } from 'firebase/app';
          import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
          export const app = initializeApp({projectId:'demo-studio-activity'}, 'verify');
          export const db = getFirestore(app);
          connectFirestoreEmulator(db, '127.0.0.1', ${port}, {mockUserToken:{sub:'a', email_verified:true}});
          export const auth = {currentUser:{uid:'a',displayName:'Minh'}};
          export const OperationType = {};
          export function handleFirestoreError(err) { throw err; }
        `;
      },
    }],
  });
  const firebase = await vite.ssrLoadModule('/src/lib/firebase.ts');
  try {
    assert.equal(firebase.app?.options.projectId, 'demo-studio-activity');
    const service = await vite.ssrLoadModule('/src/lib/workspaceService.ts');
    const store = await vite.ssrLoadModule('/src/lib/activityStore.ts');
    const task = await service.createWorkItem('a', { title: 'Review', status: 'planned', description: 'private' });
    await service.updateWorkItem('a', task, { title: 'Review UML' }, { expectedRev: 1 });
    await service.updateWorkItem('a', task, { description: 'secret' }, { expectedRev: 2 });
    await service.updateWorkItem('a', task, { status: 'done', ownerUid: 'b' });
    await assert.rejects(service.updateWorkItem('a', task, { archived: true }, { expectedRev: 2 }), service.RevisionConflictError);
    const rows = await store.readActivity(task);
    assert.deepEqual(rows.map((e: {action: string}) => e.action), ['status', 'edit', 'create']);
    assert.equal(rows[0].rev, 4);
    assert.match(rows[0].changes, /status=planned→done/);
    assert.deepEqual(rows[1].fields, ['description', 'title']);
    assert.equal(rows[1].rev, 3);
    assert.equal(rows[1].title, 'Review UML');
    assert.doesNotMatch(JSON.stringify(rows), /secret|private/);
    await service.deleteWorkItem(task);
    assert.equal((await store.readActivity(task))[0].action, 'delete');
    console.log('PASS: SDK create, merged edits, transition, rejected stale CAS without phantom event and delete');
  } finally {
    await terminate(firebase.db);
    await deleteApp(firebase.app);
    await vite.close();
  }
}
