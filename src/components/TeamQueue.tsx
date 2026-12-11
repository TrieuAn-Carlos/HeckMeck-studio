import { useId, useRef, useState } from 'react';
import { ArrowUpRight, Boxes, ChevronDown, Circle, CircleCheck, CircleDashed, CircleDot, GitBranch, PanelsTopLeft, RotateCw } from 'lucide-react';
import { ownerName, taskStatus, teamQueue } from '../lib/teamWork';
import type { ArchitectureNode, CanvasMeta, WorkItem, WorkspaceMember } from '../types/studio';
import { StudioSelect } from './ui/StudioSelect';

interface Props {
  uid: string;
  members: WorkspaceMember[];
  items: WorkItem[];
  canvases: CanvasMeta[];
  nodes: ArchitectureNode[];
  loading: boolean;
  changing: boolean;
  changeStatus: (task: WorkItem, status: WorkItem['status']) => Promise<void>;
  error: boolean;
  refresh?: () => void;
  openTask: (id: string) => void;
  openCanvas: (id: string) => void;
  openNode: (id: string) => void;
  openBoard: () => void;
}

const states = [
  { value: 'planned', label: 'Planned', icon: <Circle className="size-3" /> },
  { value: 'in-progress', label: 'In progress', icon: <CircleDot className="size-3 text-blue-600 dark:text-blue-400" /> },
  { value: 'review', label: 'Review', icon: <CircleDashed className="size-3 text-amber-700 dark:text-amber-400" /> },
  { value: 'done', label: 'Done', icon: <CircleCheck className="size-3 text-emerald-700 dark:text-emerald-400" /> },
] as const;

export function TeamQueue({ uid, members, items, canvases, nodes, openTask, openCanvas, openNode, openBoard, loading, changing, changeStatus, error, refresh }: Props) {
  const rows = teamQueue(items, members, uid);
  const [expanded, setExpanded] = useState<string | null>(null);
  const listId = useId();
  const self = useRef<HTMLButtonElement>(null);

  return (
    <section aria-label="Team priorities" className="overflow-hidden rounded-xl border border-[#DFE1DC] bg-white dark:border-[#252A34] dark:bg-[#13161B]">
      <div className="flex items-center gap-2 px-5 py-3">
        <h2 className="text-sm font-semibold">Up next</h2>
        {refresh && <button aria-label="Refresh tasks" disabled={loading || changing} onClick={refresh} className="studio-btn-ghost p-1.5">
          <RotateCw className={`size-3.5 ${loading ? 'motion-safe:animate-spin' : ''}`} />
        </button>}
        <button onClick={openBoard} className="studio-btn-ghost group ml-auto px-2 py-1 text-xs">All tasks <ArrowUpRight className="studio-chevron-nudge size-3.5" /></button>
      </div>
      {error && <p role="alert" className="px-5 pb-3 text-xs text-amber-700 dark:text-amber-300">Couldn’t refresh tasks. Showing the last available list.</p>}
      {!rows.length && !loading && !error && <p className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-300">Open All tasks to add a first assignment.</p>}
      {loading && !items.length ? <p role="status" className="px-5 pb-5 text-sm">Loading tasks…</p> :
        rows.map(({ person, next, tasks, remaining, blockedBy, releases }, index) => {
          const mine = person.uid === uid;
          const show = expanded === person.uid && !!remaining;
          const diagram = next && canvases.find(c => !c.archived && next.linkedCanvasIds.includes(c.id));
          const node = next && nodes.find(n => !n.archived && next.linkedArchIds.includes(n.id));
          const title = person.displayName || 'Teammate';
          const panelId = listId + index;
          return (
            <div key={person.uid} className="border-t border-[#E6E7E3] dark:border-[#252A34]">
              <div className={`grid gap-x-4 gap-y-2 px-4 py-3.5 motion-safe:transition-colors md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,11rem)] md:items-center md:px-5 ${mine ? 'bg-blue-50/80 dark:bg-blue-500/10' : 'hover:bg-black/[.018] dark:hover:bg-white/[.025]'}`}>
                <button ref={mine ? self : undefined} aria-expanded={remaining ? show : undefined} aria-controls={show ? panelId : undefined}
                  onClick={() => remaining ? setExpanded(show ? null : person.uid) : openBoard()}
                  className="studio-press group flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg text-left">
                  <span aria-hidden className={`grid size-9 shrink-0 place-items-center rounded-xl text-sm font-semibold ${mine ? 'bg-blue-600 text-white dark:bg-blue-500' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>{person.uid ? title.slice(0,1).toUpperCase() : '?'}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold">{title}{mine && <span className="font-normal text-blue-700 dark:text-blue-300"> · You</span>}</span>
                    <span className="flex items-center gap-1 text-xs text-slate-600 group-hover:underline dark:text-slate-400">{remaining} open
                      {remaining > 0 && <ChevronDown className={`size-3.5 motion-safe:transition-transform ${show ? 'rotate-180' : ''}`} />}
                    </span>
                  </span>
                </button>
                {next ? <>
                  <div key={next.id} className="min-w-0 space-y-1">
                    <button className="group flex cursor-pointer items-center gap-1 rounded text-left text-sm font-semibold hover:text-blue-700 dark:hover:text-blue-300 [overflow-wrap:anywhere]" onClick={() => openTask(next.id)}>
                      {next.title}<ArrowUpRight aria-hidden className="studio-chevron-nudge size-3.5 shrink-0 opacity-40 group-hover:opacity-100" />
                    </button>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                      {mine ? <div className="w-34">
                        {changing ? <span role="status">Saving…</span> :
                          <StudioSelect<WorkItem['status']> size="xs" value={next.status} disabled={loading}
                            placeholder="Unassigned" ariaLabel={'Change status of ' + next.title} menuMinWidth={164}
                            options={[...states]} onChange={value => {
                              if (value === next.status) return;
                              self.current?.focus({ preventScroll: true });
                              void changeStatus(next, value);
                            }} />}
                      </div> : <span className="inline-flex items-center gap-1">{states.find(s => s.value === next.status)?.icon}{taskStatus(next)}</span>}
                      {blockedBy.map(task => <button key={task.id} onClick={() => openTask(task.id)} className="cursor-pointer rounded text-left text-amber-800 hover:underline dark:text-amber-300">Waiting for {ownerName(task.ownerUid, members)} · {task.title}</button>)}
                      {!blockedBy.length && releases.map(task => <button key={task.id} onClick={() => openTask(task.id)} title={task.title} className="inline-flex cursor-pointer items-center gap-1 rounded text-blue-700 hover:underline dark:text-blue-300"><GitBranch className="size-3" />Needed by {ownerName(task.ownerUid, members)}</button>)}
                    </div>
                  </div>
                  {(diagram || node) && <button onClick={() => diagram ? openCanvas(diagram.id) : node && openNode(node.id)} className="studio-btn-secondary max-w-full justify-self-start px-3 py-2 text-xs md:justify-self-end">
                    {diagram ? <PanelsTopLeft className="size-3.5 shrink-0" /> : <Boxes className="size-3.5 shrink-0" />}
                    <span className="truncate">{diagram?.name ?? node?.name}</span>
                  </button>}
                </> : <button onClick={openBoard} className="inline-flex cursor-pointer items-center gap-2 text-left text-sm text-slate-600 hover:underline dark:text-slate-400"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" />No open tasks · Browse backlog</button>}
              </div>
              {show && <div id={panelId} className="studio-reveal divide-y divide-black/5 px-5 pb-2 text-xs dark:divide-white/10 md:pl-49">
                {tasks.map(task => <div key={task.id} className="space-y-1.5 py-3 [overflow-wrap:anywhere]">
                  <button className="cursor-pointer text-left font-semibold hover:underline" onClick={() => openTask(task.id)}>{task.title} · {taskStatus(task)}</button>
                  {task.description && <p className="line-clamp-3 max-w-prose leading-relaxed text-slate-600 dark:text-slate-300">{task.description}</p>}
                  <div className="flex flex-wrap gap-3 text-blue-700 dark:text-blue-300">
                    {nodes.filter(n => !n.archived && task.linkedArchIds.includes(n.id)).map(n =>
                      <button key={n.id} className="flex cursor-pointer items-center gap-1 hover:underline" onClick={() => openNode(n.id)}><Boxes className="size-3.5" />{n.name}</button>)}
                    {canvases.filter(c => !c.archived && task.linkedCanvasIds.includes(c.id)).map(c =>
                      <button key={c.id} className="flex cursor-pointer items-center gap-1 hover:underline" onClick={() => openCanvas(c.id)}><PanelsTopLeft className="size-3.5" />{c.name}</button>)}
                  </div>
                </div>)}
              </div>}
            </div>
          );
        })}
    </section>
  );
}
