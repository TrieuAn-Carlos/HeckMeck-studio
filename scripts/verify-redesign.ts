import { activityFor } from '../src/lib/activity';
import assert from 'node:assert/strict';
import { startTutorialSandbox, stopTutorialSandbox, tutorialSandboxApi } from '../src/lib/tutorialSandboxStore';
import { teamQueue, deadlineInfo } from '../src/lib/teamWork';
import { buildStory, storyText } from '../src/lib/processStory';
import { storyDeck } from '../src/lib/storyDeck';
import { buildEdgePath } from '../src/lib/canvasGeometry';

const sb = startTutorialSandbox('student', 'An');
const [mine, peer, review] = sb.workItems;
const queue = () => teamQueue(sb.workItems, sb.members, sb.uid);
assert.deepEqual(queue().map(row => row.next?.id), [mine.id, peer.id, review.id]);
assert.equal(queue()[0].releases[0].id, peer.id);
assert.equal(queue()[1].blockedBy[0].id, mine.id);
assert.equal(teamQueue([peer, { ...mine, ownerUid: peer.ownerUid }], sb.members, sb.uid)[1].next?.id, mine.id);
assert.equal(teamQueue([{ ...peer, ownerUid: 'departed' }], [], sb.uid)[0].person.displayName, 'Unassigned');
tutorialSandboxApi.updateWorkItem(sb.uid, mine.id, { status: 'done' });
assert.equal(queue()[1].blockedBy.length, 0);
assert.equal(queue()[0].next, undefined);
const today = new Date(2026, 2, 28, 22);
assert.equal(deadlineInfo('2026-03-30\nNotes', today)?.days, 2);
assert.equal(deadlineInfo('2026-03-28', today)?.label, 'Due today');
assert.equal(deadlineInfo('2026-03-27', today)?.label, '1 day overdue');
assert.equal(deadlineInfo('2026-02-29', today), null);

const source = { exampleDates: sb.exampleDates, specs: sb.gameDocs, notes: sb.notebookPages, diagrams: sb.canvases, nodes: sb.archNodes, tasks: sb.workItems, members: sb.members };
const entries = buildStory(source);
assert.equal(entries.length, 4);
assert.equal(entries[0].source.id, 'tut_gdd_rules');
assert.equal(entries[0].label, 'rules · in review');
const adr = entries.at(-1)!;
assert.equal(adr.work.length, 1, 'A class and diagram match must not duplicate the task');
assert.deepEqual(adr.work[0].via, ['Turn classes', 'TurnEngine']);
assert.match(storyText(entries, 'Example'), /Define when a turn ends → An \(Done\)/);
assert.equal(entries[2].gaps.length, 1);
const sameName = { ...adr.canvases[0], id: 'tut_other' };
const orphan = buildStory({ ...source, diagrams: [sameName], nodes: [], tasks: [{ ...mine, linkedCanvasIds: [sameName.id] }] }).at(-1)!;
assert.equal(orphan.work.length, 0);
assert.ok(orphan.gaps.length >= 2);
assert.equal(buildStory({ ...source, tasks: [{ ...mine, archived: true }] }).at(-1)?.work.length, 0);
assert.equal(buildStory({ ...source, notes: [{ ...sb.notebookPages[1], archived: true }] }).length, 2);
assert.equal(buildStory({ ...source, members: [] })[0].work[0].assigned, false);
const dated = buildStory({ ...source, activity: [{
  ...activityFor('gameDesignDocs/tut_gdd_rules', { title: 'Rules' }, { content: 'changed' }, 'a', 'An', 'update')!,
  at: '2030-01-02T12:00:00Z',
}] });
assert.match(dated.at(-1)!.date, /2030 · edit by An/);
assert.match(dated[0].date, /created/);
const deck = storyDeck(entries, '<script>bad()</script>', sb.archNodes, new Map());
assert.doesNotMatch(deck, /<script>/);
assert.equal(deck.match(/<section>/g)?.length, 4);

const lines = sb.elementsByCanvas.tut_sequence;
const edge = sb.edgesByCanvas.tut_sequence[0];
const message = buildEdgePath(edge, lines[0], lines[1]);
assert.equal(message.start.y, message.end.y);
assert.equal(message.start.x, lines[0].x + lines[0].width / 2);
assert.equal(buildEdgePath({ ...edge, sourceAnchor: 'right' }, lines[0], lines[1]).start.x, lines[0].x + lines[0].width);
stopTutorialSandbox();
console.log('PASS: practice handoffs, deadline, story provenance, deck escaping and lifelines');
