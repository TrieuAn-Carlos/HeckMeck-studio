import assert from 'node:assert/strict';
import { activityFor, mergeEdits, editWindow } from '../src/lib/activity';
import { startTutorialSandbox, resetTutorialSandbox, getTutorialSandboxState, stopTutorialSandbox, tutorialSandboxApi } from '../src/lib/tutorialSandboxStore';

const before = { name: 'TurnEngine', methods: ['secret'], designNotes: 'private', rev: 1 };
const edit = activityFor('architectureNodes/turn', before, { methods: ['other secret'], rev: 2 }, 'm', 'Minh', 'update')!;
assert.deepEqual(edit.fields, ['methods']);
assert(!JSON.stringify(edit).includes('secret'));
assert.equal(activityFor('architectureNodes/turn', before, before, 'm', 'Minh', 'update'), null);
const linked = activityFor('workItems/task1', { linkedArchIds: ['aa','bb','cc'] },
  { linkedArchIds: ['aa','bb','cc','dd'] }, 'm', 'Minh', 'update')!;
assert.equal(linked.changes, 'linkedArchIdsΔ=–→dd');
const first = { ...edit, at: new Date(0).toISOString() };
const second = { ...first, fields: ['designNotes'], at: new Date(2000).toISOString(), rev: 3 };
assert.deepEqual(mergeEdits(first, second)?.fields, ['designNotes', 'methods']);
for (const patch of [{ uid: 'other' }, { entityId: 'other' }, { rev: 4 }, { action: 'archive' as const },
  { at: new Date(editWindow).toISOString() }]) assert.equal(mergeEdits(first, { ...second, ...patch }), null);
const sb = startTutorialSandbox('m', 'Minh');
const id = sb.workItems[0].id;
const history = () => getTutorialSandboxState()!.activity;
assert.equal(history().length, 0);
tutorialSandboxApi.updateWorkItem('m', id, { title: 'Release' });
tutorialSandboxApi.updateWorkItem('m', id, { description: 'do not log' });
assert.equal(history().length, 1);
assert.deepEqual(history()[0].fields, ['description', 'title']);
tutorialSandboxApi.updateWorkItem('m', id, { status: 'done', ownerUid: 'b', linkedArchIds: ['turn'] });
assert.equal(history().length, 2);
assert.match(history()[0].changes, /ownerUid=m→b/);
assert.match(history()[0].changes, /linkedArchIds=tut_arch_turnengine→turn/);
assert(!JSON.stringify(history()).includes('do not log'));
resetTutorialSandbox('m', 'Minh');
assert.equal(history().length, 0);
stopTutorialSandbox();
console.log('PASS: activity redaction, edit windows, transitions and sandbox reset');
