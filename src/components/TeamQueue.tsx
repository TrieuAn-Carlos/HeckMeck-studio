import { ArrowUpRight, Boxes, Circle, CircleDashed, CircleDot, GitBranch, PanelsTopLeft, RotateCw } from 'lucide-react';
import { ownerName, taskStatus, teamQueue } from '../lib/teamWork';
import type { ArchitectureNode, CanvasMeta, WorkItem, WorkspaceMember } from '../types/studio';

interface Props {
  uid: string;
  members: WorkspaceMember[];
  items: WorkItem[];
  canvases: CanvasMeta[];
  nodes: ArchitectureNode[];
  loading: boolean;
  error: boolean;
  refresh?: () => void;
  openTask: (id: string) => void;
  openCanvas: (id: string) => void;
  openNode: (id: string) => void;
  openBoard: () => void;
}

export function TeamQueue({ uid, members, items, canvases, nodes, openTask, openCanvas, openNode, openBoard, loading, error, refresh }: Props) {
  const rows = teamQueue(items, members, uid);
  return (
    <section aria-label="Team priorities" className="overflow-hidden rounded-xl border border-[#DFE1DC] bg-white dark:border-[#252A34] dark:bg-[#13161B]">
      <div className="flex items-center gap-2 px-5 py-3">
        <h2 className="text-sm font-semibold">Up next</h2>
        {refresh && <button aria-label="Refresh tasks" disabled={loading} onClick={refresh} className="studio-btn-ghost p-1">
          <RotateCw className={`size-3.5 ${loading ? 'motion-safe:animate-spin' : ''}`} />
        </button>}
        <button onClick={openBoard} className="studio-btn-ghost ml-auto px-2 py-1 text-xs">All tasks <ArrowUpRight className="size-3.5" /></button>
      </div>
      {error && <p role="alert" className="px-5 pb-3 text-xs text-amber-700 dark:text-amber-300">Couldn’t refresh tasks. Showing the last available list.</p>}
      {!rows.length && !loading && !error && <p className="px-5 pb-4 text-sm text-slate-600 dark:text-slate-300">Open All tasks to add a first assignment.</p>}
      {loading && !items.length ? <p role="status" className="px-5 pb-5 text-sm">Loading tasks…</p> :
        rows.map(({ person, next, remaining, blockedBy, releases }) => {
          const mine = person.uid === uid;
          const diagram = next && canvases.find(c => !c.archived && next.linkedCanvasIds.includes(c.id));
          const node = next && nodes.find(n => !n.archived && next.linkedArchIds.includes(n.id));
          const Status = next?.status === 'in-progress' ? CircleDot : next?.status === 'review' ? CircleDashed : Circle;
          return (
            <div key={person.uid} className={`grid gap-3 border-t border-[#E6E7E3] px-5 py-4 dark:border-[#252A34] md:grid-cols-[10rem_minmax(0,1fr)_minmax(0,12rem)] md:items-center ${mine ? 'bg-blue-50/75 dark:bg-blue-500/10' : ''}`}>
              <div className="flex min-w-0 items-center gap-2.5">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg border border-black/10 bg-white text-sm font-semibold text-slate-700 dark:border-white/10 dark:bg-[#1E2430] dark:text-slate-200">{person.uid ? person.displayName.slice(0, 1).toUpperCase() : '?'}</span>
                <div className="min-w-0">
                  <div className="truncate text-sm font-medium">{person.displayName}{mine && <span className="text-blue-700 dark:text-blue-300"> · You</span>}</div>
                  <div className="text-xs tabular-nums text-slate-600 dark:text-slate-400">{remaining} open</div>
                </div>
              </div>
              {next ? <>
                <div className="min-w-0 space-y-1">
                  <button className="block cursor-pointer text-left text-sm font-semibold hover:underline [overflow-wrap:anywhere]" onClick={() => openTask(next.id)}>{next.title}</button>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1"><Status className="size-3" />{taskStatus(next)}</span>
                    {blockedBy.map(task => <button key={task.id} onClick={() => openTask(task.id)} className="cursor-pointer text-left text-amber-800 hover:underline dark:text-amber-300">Waiting for {ownerName(task.ownerUid, members)} · {task.title}</button>)}
                    {!blockedBy.length && releases.map(task => <button key={task.id} onClick={() => openTask(task.id)} title={task.title} className="inline-flex cursor-pointer items-center gap-1 text-blue-700 hover:underline dark:text-blue-300"><GitBranch className="size-3" />Needed by {ownerName(task.ownerUid, members)}</button>)}
                  </div>
                </div>
                {(diagram || node) && <button onClick={() => diagram ? openCanvas(diagram.id) : node && openNode(node.id)} className="studio-btn-secondary max-w-full justify-self-start px-3 py-2 text-xs md:justify-self-end">
                  {diagram ? <PanelsTopLeft className="size-3.5 shrink-0" /> : <Boxes className="size-3.5 shrink-0" />}
                  <span className="truncate">{diagram?.name ?? node?.name}</span>
                </button>}
              </> : <button onClick={openBoard} className="cursor-pointer text-left text-sm text-slate-600 hover:underline dark:text-slate-400">No open tasks · Browse backlog</button>}
            </div>
          );
        })}
    </section>
  );
}
