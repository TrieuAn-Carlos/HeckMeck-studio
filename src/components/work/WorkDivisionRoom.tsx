import React, { useEffect, useMemo, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { Archive, ArrowRight, ArrowUpRight, Plus, X } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedWorkItems, setCachedWorkItems } from '../../lib/studioCache';
import { createWorkItem, updateWorkItem } from '../../lib/workspaceService';
import {
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type WorkItem,
  type WorkItemStatus,
  type WorkspaceMember,
} from '../../types/studio';

interface WorkDivisionRoomProps {
  uid: string;
  members: WorkspaceMember[];
  archNodes: ArchitectureNode[];
  canvases: CanvasMeta[];
  onOpenArchEntity: (archId: string) => void;
  onOpenCanvas: (canvasId: string) => void;
}

const COLUMNS: { id: WorkItemStatus; label: string }[] = [
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'planned', label: 'Planned' },
  { id: 'in-progress', label: 'In Progress' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

export const WorkDivisionRoom: React.FC<WorkDivisionRoomProps> = ({
  uid,
  members,
  archNodes,
  canvases,
  onOpenArchEntity,
  onOpenCanvas,
}) => {
  const [items, setItems] = useState<WorkItem[]>(() => getCachedWorkItems());

  // Lazy room-scoped Firestore subscription: only active while Work Division is open
  useEffect(() => {
    const path = `workspaces/${WORKSPACE_ID}/workItems`;
    const unsub = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'workItems'), limit(100)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<WorkItem, 'id'>) }));
        setCachedWorkItems(next);
        setItems(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, []);

  const activeItems = useMemo(() => items.filter((i) => !i.archived), [items]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);
  const itemMap = useMemo(() => new Map(activeItems.map((i) => [i.id, i])), [activeItems]);

  const [view, setView] = useState<'board' | 'members' | 'deps'>('board');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? itemMap.get(selectedId) || null : null;

  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOwner, setNewOwner] = useState('');

  // Slide-over drawer drafts
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');

  useEffect(() => {
    if (selected) {
      setTitleDraft(selected.title);
      setDescDraft(selected.description);
    }
  }, [selected?.id, selected?.rev]);

  const commit = async (item: WorkItem, patch: Partial<WorkItem>) => {
    await updateWorkItem(uid, item.id, { ...patch, rev: item.rev + 1 });
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const id = await createWorkItem(uid, {
      title: newTitle.trim(),
      description: '',
      ownerUid: newOwner,
      status: newOwner ? 'planned' : 'unassigned',
      dependencyItemIds: [],
      linkedArchIds: [],
      linkedCanvasIds: [],
    });
    setNewTitle('');
    setNewOwner('');
    setAdding(false);
    setSelectedId(id);
  };

  // Cross-teammate dependency edges
  const teammateDeps = useMemo(() => {
    const pairs: { item: WorkItem; dep: WorkItem; fromOwner?: WorkspaceMember; toOwner?: WorkspaceMember }[] = [];
    activeItems.forEach((item) => {
      item.dependencyItemIds.forEach((depId) => {
        const dep = itemMap.get(depId);
        if (dep) {
          pairs.push({
            item,
            dep,
            fromOwner: item.ownerUid ? memberMap.get(item.ownerUid) : undefined,
            toOwner: dep.ownerUid ? memberMap.get(dep.ownerUid) : undefined,
          });
        }
      });
    });
    return pairs;
  }, [activeItems, itemMap, memberMap]);

  const renderCard = (item: WorkItem) => {
    const owner = item.ownerUid ? memberMap.get(item.ownerUid) : undefined;
    const firstArch = item.linkedArchIds[0] ? archMap.get(item.linkedArchIds[0]) : undefined;
    const blockingCount = item.dependencyItemIds.filter((id) => {
      const d = itemMap.get(id);
      return d && d.status !== 'done';
    }).length;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => setSelectedId(item.id)}
        className={`w-full text-left p-3 rounded-md border bg-white dark:bg-[#13161B] transition-colors cursor-pointer ${
          selected?.id === item.id
            ? 'border-blue-500'
            : 'border-[#DFE1DC] dark:border-[#252A34] hover:border-[#B5B9B0] dark:hover:border-[#394150]'
        }`}
      >
        <div className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] leading-snug">
          {item.title}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
          <span>{owner ? owner.displayName : 'Unassigned'}</span>
          {firstArch && (
            <>
              <span>·</span>
              <span className="font-mono truncate max-w-[140px]">{firstArch.name}</span>
            </>
          )}
          {blockingCount > 0 && (
            <>
              <span>·</span>
              <span className="text-amber-600 dark:text-amber-400">
                waiting on {blockingCount}
              </span>
            </>
          )}
        </div>
      </button>
    );
  };

  return (
    <div className="relative flex flex-col h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Focused Single-Row Header */}
      <header className="h-12 px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
            Work Division
          </span>
          <div className="flex items-center gap-1 p-0.5 rounded-md bg-[#F6F6F4] dark:bg-[#0D0F12] border border-[#DFE1DC] dark:border-[#252A34]">
            {(
              [
                { id: 'board', label: 'Board' },
                { id: 'members', label: 'By Teammate' },
                { id: 'deps', label: 'Dependencies' },
              ] as const
            ).map((v) => (
              <button
                key={v.id}
                type="button"
                onClick={() => setView(v.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer whitespace-nowrap ${
                  view === v.id
                    ? 'bg-white dark:bg-[#191D24] text-[#14171C] dark:text-[#ECEFF4]'
                    : 'text-[#5B6370] dark:text-[#8E98A8]'
                }`}
              >
                {v.label}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-500 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Assign Work
        </button>
      </header>

      {/* Inline Creation Bar */}
      {adding && (
        <form
          onSubmit={handleCreate}
          className="px-5 py-3 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-wrap items-center gap-2"
        >
          <input
            autoFocus
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Module, package, or class responsibility…"
            maxLength={140}
            className="flex-1 min-w-[220px] px-3 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
          />
          <select
            value={newOwner}
            onChange={(e) => setNewOwner(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
          >
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={m.uid} value={m.uid}>{m.displayName}</option>
            ))}
          </select>
          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="px-3 py-1.5 text-xs font-medium rounded bg-blue-600 text-white hover:bg-blue-500 disabled:opacity-40 cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="px-2.5 py-1.5 text-xs text-[#5B6370] cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Primary View Surface */}
      <div className="flex-1 overflow-auto p-5">
        {view === 'board' && (
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 min-w-[820px]">
            {COLUMNS.map((col) => {
              const colItems = activeItems.filter((i) => i.status === col.id);
              return (
                <div key={col.id} className="space-y-2.5">
                  <div className="flex items-center justify-between px-1 pb-1.5 border-b border-[#DFE1DC] dark:border-[#252A34]">
                    <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      {col.label}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8]">
                      {colItems.length}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {colItems.map(renderCard)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {view === 'members' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 max-w-6xl mx-auto">
            {members.map((m) => {
              const owned = activeItems.filter((i) => i.ownerUid === m.uid);
              const unfinished = owned.filter((i) => i.status !== 'done').length;
              return (
                <div key={m.uid} className="space-y-3">
                  <div className="pb-2 border-b border-[#DFE1DC] dark:border-[#252A34]">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: m.color }} />
                      <span className="text-sm font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                        {m.displayName}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-0.5 tabular-nums">
                      {m.roleLabel || 'Developer'} · {unfinished} open / {owned.length} total
                    </div>
                  </div>
                  <div className="space-y-2">
                    {owned.map(renderCard)}
                    {owned.length === 0 && (
                      <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">No assigned items.</p>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Unassigned bucket */}
            <div className="space-y-3">
              <div className="pb-2 border-b border-[#DFE1DC] dark:border-[#252A34]">
                <div className="text-sm font-semibold text-[#5B6370] dark:text-[#8E98A8]">
                  Unassigned
                </div>
                <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-0.5 tabular-nums">
                  {activeItems.filter((i) => !i.ownerUid).length} items available
                </div>
              </div>
              <div className="space-y-2">
                {activeItems.filter((i) => !i.ownerUid).map(renderCard)}
              </div>
            </div>
          </div>
        )}

        {view === 'deps' && (
          <div className="max-w-3xl mx-auto space-y-4">
            <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Teammate Dependency Links
            </h2>
            {teammateDeps.length === 0 ? (
              <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                No work dependencies linked yet. Click any work item to declare which upstream component it depends on.
              </p>
            ) : (
              <div className="divide-y divide-[#DFE1DC] dark:divide-[#252A34] border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] rounded-md">
                {teammateDeps.map(({ item, dep, fromOwner, toOwner }) => (
                  <div
                    key={`${item.id}-${dep.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      className="text-left hover:text-blue-500 cursor-pointer"
                    >
                      <div className="font-medium text-[#14171C] dark:text-[#ECEFF4]">{item.title}</div>
                      <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                        {fromOwner?.displayName || 'Unassigned'} · {item.status}
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                      <span>depends on</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedId(dep.id)}
                      className="text-right hover:text-blue-500 cursor-pointer"
                    >
                      <div className="font-medium text-[#14171C] dark:text-[#ECEFF4]">{dep.title}</div>
                      <div
                        className={`text-[11px] ${
                          dep.status === 'done'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {toOwner?.displayName || 'Unassigned'} · {dep.status}
                      </div>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Progressive-Disclosure Slide-Over Detail Drawer (only when a work item is clicked) */}
      {selected && (
        <aside className="fixed top-12 right-0 bottom-0 w-full max-w-[380px] z-30 border-l border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col shadow-lg">
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#DFE1DC] dark:border-[#252A34]">
            <span className="text-xs font-semibold">Work Item</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  commit(selected, { archived: true });
                  setSelectedId(null);
                }}
                title="Archive to Trash"
                className="p-1 text-[#5B6370] hover:text-red-500 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="p-1 text-[#5B6370] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Title</label>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => {
                  if (titleDraft.trim() && titleDraft.trim() !== selected.title) {
                    commit(selected, { title: titleDraft.trim() });
                  }
                }}
                maxLength={140}
                className="w-full px-2.5 py-1.5 text-sm font-medium rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Owner</label>
                <select
                  value={selected.ownerUid}
                  onChange={(e) => commit(selected, { ownerUid: e.target.value })}
                  className="w-full px-2 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.uid} value={m.uid}>{m.displayName}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Status</label>
                <select
                  value={selected.status}
                  onChange={(e) => commit(selected, { status: e.target.value as WorkItemStatus })}
                  className="w-full px-2 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
                >
                  {COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>{c.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Description</label>
              <textarea
                rows={4}
                value={descDraft}
                onChange={(e) => setDescDraft(e.target.value)}
                onBlur={() => {
                  if (descDraft !== selected.description) {
                    commit(selected, { description: descDraft });
                  }
                }}
                maxLength={4000}
                className="w-full px-2.5 py-2 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Dependencies */}
            <div>
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1.5">Depends On</div>
              <div className="space-y-1 mb-2">
                {selected.dependencyItemIds.map((depId) => {
                  const dep = itemMap.get(depId);
                  if (!dep) return null;
                  return (
                    <div key={depId} className="flex items-center justify-between py-1">
                      <button
                        type="button"
                        onClick={() => setSelectedId(depId)}
                        className="text-blue-600 dark:text-blue-400 hover:underline truncate cursor-pointer"
                      >
                        {dep.title} ({dep.status})
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commit(selected, {
                            dependencyItemIds: selected.dependencyItemIds.filter((id) => id !== depId),
                          })
                        }
                        className="text-[#5B6370] hover:text-red-500 ml-2 cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <select
                value=""
                onChange={(e) => {
                  if (!e.target.value || selected.dependencyItemIds.includes(e.target.value)) return;
                  commit(selected, {
                    dependencyItemIds: [...selected.dependencyItemIds, e.target.value],
                  });
                }}
                className="w-full px-2 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
              >
                <option value="">+ Add dependency…</option>
                {activeItems
                  .filter((i) => i.id !== selected.id && !selected.dependencyItemIds.includes(i.id))
                  .map((i) => (
                    <option key={i.id} value={i.id}>{i.title}</option>
                  ))}
              </select>
            </div>

            {/* Related Java Architecture Elements */}
            <div>
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1.5">
                Related Architecture Elements
              </div>
              <div className="flex flex-wrap gap-2 mb-2">
                {selected.linkedArchIds.map((aid) => {
                  const node = archMap.get(aid);
                  if (!node || node.archived) return null;
                  return (
                    <span key={aid} className="inline-flex items-center gap-1 font-mono">
                      <button
                        type="button"
                        onClick={() => onOpenArchEntity(aid)}
                        className="inline-flex items-center gap-0.5 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {node.name}
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commit(selected, {
                            linkedArchIds: selected.linkedArchIds.filter((id) => id !== aid),
                          })
                        }
                        className="text-[#5B6370] hover:text-red-500 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <select
                value=""
                onChange={(e) => {
                  if (!e.target.value || selected.linkedArchIds.includes(e.target.value)) return;
                  commit(selected, {
                    linkedArchIds: [...selected.linkedArchIds, e.target.value],
                  });
                }}
                className="w-full px-2 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
              >
                <option value="">+ Link Java class / package / layer…</option>
                {archNodes
                  .filter((a) => !a.archived && !selected.linkedArchIds.includes(a.id))
                  .map((a) => (
                    <option key={a.id} value={a.id}>{a.name} ({a.kind})</option>
                  ))}
              </select>
            </div>

            {/* Related Canvases */}
            <div>
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1.5">
                Related Design Canvases
              </div>
              <div className="space-y-1 mb-2">
                {selected.linkedCanvasIds.map((cid) => {
                  const cvs = canvasMap.get(cid);
                  if (!cvs || cvs.archived) return null;
                  return (
                    <div key={cid} className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => onOpenCanvas(cid)}
                        className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                      >
                        {cvs.name}
                        <ArrowUpRight className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          commit(selected, {
                            linkedCanvasIds: selected.linkedCanvasIds.filter((id) => id !== cid),
                          })
                        }
                        className="text-[#5B6370] hover:text-red-500 cursor-pointer"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
              <select
                value=""
                onChange={(e) => {
                  if (!e.target.value || selected.linkedCanvasIds.includes(e.target.value)) return;
                  commit(selected, {
                    linkedCanvasIds: [...selected.linkedCanvasIds, e.target.value],
                  });
                }}
                className="w-full px-2 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
              >
                <option value="">+ Link canvas…</option>
                {canvases
                  .filter((c) => !c.archived && !selected.linkedCanvasIds.includes(c.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
              </select>
            </div>
          </div>
        </aside>
      )}
    </div>
  );
};
