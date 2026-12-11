import type { WorkItem, WorkspaceMember } from '../types/studio';

const priority = { 'in-progress': 0, review: 1, planned: 2, unassigned: 3, done: 4 };

export function teamQueue(items: WorkItem[], members: WorkspaceMember[], uid: string) {
  const people = [...members].sort((a, b) => Number(b.uid === uid) - Number(a.uid === uid));
  const open = items.filter(item => !item.archived && item.status !== 'done');
  const pending = new Map(open.map(item => [item.id, item]));
  const blockers = (task: WorkItem) => task.dependencyItemIds.flatMap(id => pending.get(id) ?? []);
  const queues = people.map(person => ({
    person, tasks: open.filter(item => item.ownerUid === person.uid)
  }));
  const unassigned = open.filter(item => !people.some(person => person.uid === item.ownerUid));
  if (unassigned.length) queues.push({ person: { ...people[0], uid: '', displayName: 'Unassigned' }, tasks: unassigned });
  return queues.map(({ person, tasks }) => {
    const [next] = tasks.sort((a, b) => blockers(a).length - blockers(b).length ||
      priority[a.status] - priority[b.status] || a.title.localeCompare(b.title));
    return {
      person, next, remaining: tasks.length,
      blockedBy: next ? blockers(next) : [],
      releases: next ? open.filter(item => item.dependencyItemIds.includes(next.id)) : [],
    };
  });
}

export function ownerName(uid: string, members: WorkspaceMember[]) {
  return members.find(person => person.uid === uid)?.displayName || 'Unassigned';
}

export function taskStatus(task: WorkItem) {
  return task.status === 'in-progress' ? 'In progress' : task.status[0].toUpperCase() + task.status.slice(1);
}
