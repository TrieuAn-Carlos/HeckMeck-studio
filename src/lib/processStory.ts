import { ownerName, taskStatus } from './teamWork';
import type { ArchitectureNode, CanvasMeta, GameDesignDoc, NotebookPage, WorkItem, WorkspaceMember } from '../types/studio';

interface Sources {
  exampleDates?: Record<string, string>;
  specs: GameDesignDoc[];
  notes: NotebookPage[];
  diagrams: CanvasMeta[];
  nodes: ArchitectureNode[];
  tasks: WorkItem[];
  members: WorkspaceMember[];
}

// A short source excerpt, never a generated rationale. Skip headings, images and fenced examples.
function excerpt(text: string) {
  const clean = text.replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .split('\n').map(line => line.trim()).filter(line => line && !/^(#|\||> \[!|> Unverified Draft|As a player, I want …)/.test(line))
    .map(line => line.replace(/^[-*>]\s+/, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|`|\[\[|\]\]/g, ''));
  const summary = clean[0]?.length >= 60 ? clean[0] : clean.join(' ');
  return summary.length > 230 ? summary.slice(0, 227).replace(/\s+\S*$/, '') + '…' : summary;
}

export function buildStory({ specs, notes, diagrams, nodes, tasks, members, exampleDates }: Sources) {
  const created = (source: GameDesignDoc | NotebookPage) => {
    const sample = exampleDates?.[source.id];
    return sample ? new Date(sample + 'T12:00:00') : source.createdAt?.toDate();
  };
  const sources = [...specs, ...notes.filter(note => note.kind === 'adr' ||
    (note.kind === 'note' && (note.embeddedCanvasIds.length || note.linkedArchIds.length)))];
  return sources.filter(source => !source.archived)
    .sort((a, b) => (created(a)?.getTime() ?? Infinity) - (created(b)?.getTime() ?? Infinity) || a.title.localeCompare(b.title))
    .map(source => {
      const canvases = diagrams.filter(d => !d.archived && source.embeddedCanvasIds.includes(d.id));
      const entities = nodes.filter(n => !n.archived && source.linkedArchIds.includes(n.id));
      const work = tasks.filter(task => !task.archived).flatMap(task => {
        const via = [...canvases.filter(c => task.linkedCanvasIds.includes(c.id)).map(c => c.name),
          ...entities.filter(n => task.linkedArchIds.includes(n.id)).map(n => n.name)];
        if (!via.length) return [];
        const assigned = members.some(person => person.uid === task.ownerUid);
        return [{ task, via, assigned, owner: ownerName(task.ownerUid, members), status: taskStatus(task) }];
      });
      const spec = 'decisionStatus' in source;
      const label = spec ? `${source.category} · ${source.decisionStatus.replaceAll('-', ' ')}` :
        source.kind === 'adr' ? 'Decision record' : 'Linked note';
      const date = created(source)?.toLocaleDateString('en-GB', { dateStyle: 'medium' }) ?? 'Date unknown';
      const why = excerpt(source.content);
      const gaps = [
        !why && 'Add a short explanation',
        !canvases.length && 'Embed a diagram',
        !work.length && 'Link a task to the same diagram or class',
        work.some(w => !w.assigned) && 'Assign an owner',
      ].filter((line): line is string => !!line);
      return { source, spec, label, date, why, canvases, entities, work, gaps };
    });
}

export type StoryEntry = ReturnType<typeof buildStory>[number];

export function slideText(entry: StoryEntry) {
  const { date, label, source, why, canvases, entities, work, gaps } = entry;
  return [
    `## ${source.title}`, `${date} · ${label}`, why,
    canvases.length && `Diagram · ${canvases.map(c => c.name).join(', ')}`,
    entities.length && `Design · ${entities.map(n => n.name).join(', ')}`,
    ...work.map(w => `- ${w.via.join(' / ')} → ${w.task.title} → ${w.owner} (${w.status})`),
    gaps.length && `Follow up · ${gaps.join(' · ')}`,
  ].filter(Boolean).join('\n\n');
}

export function storyText(entries: StoryEntry[], title: string) {
  return `# ${title}\n\nSource creation dates · Current assignments and status\n\n` +
    entries.map(slideText).join('\n\n---\n\n');
}
