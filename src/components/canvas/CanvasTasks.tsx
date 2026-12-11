import { useEffect, useState } from 'react';
import { ArrowUpRight, RotateCw } from 'lucide-react';
import { getCachedWorkItems } from '../../lib/studioCache';
import { fetchWorkItemsCacheFirst } from '../../lib/workspaceService';
import { ownerName, taskStatus } from '../../lib/teamWork';
import type { CanvasElement, WorkItem, WorkspaceMember } from '../../types/studio';

interface Props {
  selected?: CanvasElement;
  canvasId: string;
  members: WorkspaceMember[];
  practiceItems?: WorkItem[];
  openTask: (id: string) => void;
}

// Mount once per Canvas visit. A selection triggers one bounded read, never a Work listener.
export function CanvasTasks({ selected, canvasId, members, practiceItems, openTask }: Props) {
  const [tasks, setTasks] = useState(() => practiceItems ?? getCachedWorkItems());
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(!practiceItems);
  const [failed, setFailed] = useState(false);
  const [requested, setRequested] = useState(false);
  useEffect(() => {
    if (selected && !practiceItems) setRequested(true);
  }, [selected, practiceItems]);
  useEffect(() => {
    if (!requested || practiceItems) return;
    let active = true;
    setFailed(false);
    setLoading(true);
    fetchWorkItemsCacheFirst()
      .then(items => { if (active) setTasks(items); })
      .catch(() => { if (active) setFailed(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [requested, reload, practiceItems]);

  if (!selected) return null;
  const active = (practiceItems ?? tasks).filter(task => !task.archived);
  const specific = active.filter(task => selected.archEntityId && task.linkedArchIds.includes(selected.archEntityId));
  const related = active.filter(task => task.linkedCanvasIds.includes(canvasId) && !specific.includes(task));
  const empty = !specific.length && !related.length;
  if (empty && !selected.archEntityId && !failed) return null;
  return (
    <aside key={selected.id} aria-label="Linked tasks" aria-busy={loading} onPointerDown={e => e.stopPropagation()}
      className="studio-reveal studio-glass-strong fixed bottom-17 left-3 z-20 max-h-44 w-72 max-w-[85vw] overflow-auto rounded-xl p-2 text-xs text-[#14171C] dark:text-[#ECEFF4]">
      {failed && <div role="alert" className="text-amber-700 dark:text-amber-300">Couldn’t refresh tasks.</div>}
      {empty && !failed && <span role="status" className="inline-block px-2 py-1">{loading ? 'Checking linked tasks…' : 'No linked tasks yet'}</span>}
      {!practiceItems && <button disabled={loading} className="studio-btn-ghost float-right p-1" onClick={() => setReload(x => x + 1)} aria-label="Refresh linked tasks"><RotateCw className={loading ? "size-3 motion-safe:animate-spin" : "size-3"} /></button>}
      {[{ label: 'Linked to this class', items: specific }, { label: 'On this diagram', items: related }].map(group =>
        group.items.length > 0 && <div key={group.label}>
          <h3 className="px-2 py-1 text-[11px] text-slate-600 dark:text-slate-400">{group.label}</h3>
          {group.items.map(task => <button key={task.id} onClick={() => openTask(task.id)}
            className="group studio-press block w-full cursor-pointer rounded-lg px-2 py-1.5 text-left hover:bg-black/5 dark:hover:bg-white/5">
            <ArrowUpRight className="studio-chevron-nudge float-right size-4" />
            <span className="block truncate font-semibold">{task.title}</span>
            <span className="text-blue-700 dark:text-blue-300">{ownerName(task.ownerUid, members)} · {taskStatus(task)}</span>
          </button>)}
        </div>)}
    </aside>
  );
}
