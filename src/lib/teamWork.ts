import type { WorkItem, WorkspaceMember } from '../types/studio';

const priority = { 'in-progress': 0, review: 1, planned: 2, unassigned: 3, done: 4 };

export function teamQueue(items: WorkItem[], members: WorkspaceMember[], uid: string) {
  const people = [...members].sort((a, b) => Number(b.uid === uid) - Number(a.uid === uid));
  const open = items.filter(item => !item.archived && item.status !== 'done');
  const pending = new Map(open.map(item => [item.id, item]));
  const blockers = (task: WorkItem) => task.dependencyItemIds.flatMap(id => pending.get(id) ?? []);
  const queues = people.map(({ uid: id, displayName }) => ({
    person: { uid: id, displayName }, tasks: open.filter(item => item.ownerUid === id)
  }));
  const unassigned = open.filter(item => !people.some(person => person.uid === item.ownerUid));
  if (unassigned.length) queues.push({ person: { uid: '', displayName: 'Unassigned' }, tasks: unassigned });
  return queues.map(({ person, tasks }) => {
    const [next] = tasks.sort((a, b) => blockers(a).length - blockers(b).length ||
      priority[a.status] - priority[b.status] || a.title.localeCompare(b.title));
    return {
      person, next, tasks, remaining: tasks.length,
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

export function deadlineInfo(content: string, now = new Date()) {
  const iso = content.split('\n', 1)[0].trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const target = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(target.getTime()) || target.toISOString().slice(0, 10) !== iso) return null;
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const days = (target.getTime() - today) / 86400000;
  const date = target.toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
  const count = Math.abs(days) === 1 ? '1 day' : Math.abs(days) + ' days';
  return { date, days, label: days === 0 ? 'Due today' : count + (days < 0 ? ' overdue' : ' left') };
}
