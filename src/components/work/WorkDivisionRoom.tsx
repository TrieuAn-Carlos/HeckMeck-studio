import { EntityHistory } from '../ui/Activity';
import { SaveIndicator } from '../ui/SaveIndicator';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Edit3,
  GripVertical,
  Plus,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedWorkItems, setCachedWorkItems } from '../../lib/studioCache';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { createWorkItem, updateWorkItem } from '../../lib/workspaceService';
import { useDraftSync } from '../../lib/useDraftSync';
import { DraftConflictNotice } from '../ui/DraftConflictNotice';

import {
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type WorkItem,
  type WorkItemStatus,
  type WorkspaceMember,
} from '../../types/studio';
import { StudioContextMenu, type ContextMenuState } from '../ui/StudioContextMenu';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import { StudioSegmentedControl } from '../ui/StudioSegmentedControl';
import { StudioSelect } from '../ui/StudioSelect';
import { StudioTooltip } from '../ui/StudioTooltip';

const WORK_DRAFT_FIELDS = {
  title: { normalize: (v: string) => v.trim(), required: true },
  description: {},
};
const WORK_DRAFT_LABELS = { title: 'Title', description: 'Description' };

interface WorkDivisionRoomProps {
  uid: string;
  members: WorkspaceMember[];
  archNodes: ArchitectureNode[];
  canvases: CanvasMeta[];
  onOpenArchEntity: (archId: string) => void;
  onOpenCanvas: (canvasId: string) => void;
  initialSelectedId?: string | null;
  onSelectedIdChange?: (id: string | null) => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  practiceMode?: boolean;
}

const COLUMNS: { id: WorkItemStatus; label: string }[] = [
  { id: 'unassigned', label: 'Unassigned' },
  { id: 'planned', label: 'Planned' },
  { id: 'in-progress', label: 'In Progress' },
  { id: 'review', label: 'Review' },
  { id: 'done', label: 'Done' },
];

const STATUS_LABEL_MAP: Record<WorkItemStatus, string> = {
  unassigned: 'Unassigned',
  planned: 'Planned',
  'in-progress': 'In Progress',
  review: 'Review',
  done: 'Done',
};

export const WorkDivisionRoom: React.FC<WorkDivisionRoomProps> = ({
  uid,
  members,
  archNodes,
  canvases,
  onOpenArchEntity,
  onOpenCanvas,
  initialSelectedId = null,
  onSelectedIdChange,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  practiceMode = false,
}) => {
  const { toast, registerDirtyDraft } = useStudioFeedback();
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [items, setItems] = useState<WorkItem[]>(() =>
    practiceMode ? getTutorialSandboxState()?.workItems || [] : getCachedWorkItems()
  );
  const [optimisticPatches, setOptimisticPatches] = useState<Record<string, Partial<WorkItem>>>({});
  const [saving, setSaving] = useState(false);

  // Quick filter & drag-and-drop state
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropZoneKey, setDropZoneKey] = useState<string | null>(null);

  // Per-column inline quick-add state
  const [quickAddKey, setQuickAddKey] = useState<string | null>(null);
  const [quickAddTitle, setQuickAddTitle] = useState('');

  // Lazy room-scoped Firestore subscription: bypassed completely in Practice Mode
  useEffect(() => {
    if (practiceMode) {
      setItems(getTutorialSandboxState()?.workItems || []);
      return subscribeTutorialSandbox((sb) => {
        setItems(sb?.workItems || []);
      });
    }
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
  }, [practiceMode]);

  const effectiveItems = useMemo(
    () =>
      items.map((item) => {
        const patch = optimisticPatches[item.id];
        return patch ? { ...item, ...patch } : item;
      }),
    [items, optimisticPatches]
  );

  const activeItems = useMemo(() => effectiveItems.filter((i) => !i.archived), [effectiveItems]);
  const memberMap = useMemo(() => new Map(members.map((m) => [m.uid, m])), [members]);
  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);
  const itemMap = useMemo(() => new Map(activeItems.map((i) => [i.id, i])), [activeItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeItems.filter((item) => {
      if (onlyMine && item.ownerUid !== uid) return false;
      if (!q) return true;
      const ownerName = item.ownerUid ? memberMap.get(item.ownerUid)?.displayName || '' : 'unassigned';
      const linkedArchNames = item.linkedArchIds
        .map((id) => archMap.get(id)?.name || '')
        .join(' ');
      const haystack = `${item.title} ${item.description} ${ownerName} ${item.status} ${linkedArchNames}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [activeItems, onlyMine, uid, searchQuery, memberMap, archMap]);

  const [view, setView] = useState<'board' | 'members' | 'deps'>('board');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = selectedId ? itemMap.get(selectedId) || null : null;

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  useEffect(() => {
    onSelectedIdChange?.(selectedId);
  }, [selectedId, onSelectedIdChange]);

  const [adding, setAdding] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newOwner, setNewOwner] = useState('');

  // Slide-over drawer drafts
  // Title & description: multiplayer-safe drafts (per-field merge, compare-and-set saves, local stash).
  const draft = useDraftSync<WorkItem, 'title' | 'description'>({
    scope: 'workItems',
    uid,
    practiceMode,
    doc: selected,
    allDocs: items,
    fields: WORK_DRAFT_FIELDS,
    fieldLabels: WORK_DRAFT_LABELS,
    noun: 'task',
    read: (w) => ({ title: w.title, description: w.description }),
    label: (w) => w.title,
    write: (id, patch, expectedRev) => updateWorkItem(uid, id, patch, { expectedRev }),
  });
  const titleDraft = draft.values.title;
  const descDraft = draft.values.description;

  const clearOptimistic = useCallback((itemId: string) => {
    setOptimisticPatches((prev) => {
      if (!(itemId in prev)) return prev;
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  }, []);

  const commit = useCallback(
    async (
      item: WorkItem,
      patch: Partial<WorkItem>,
      opts?: { optimistic?: boolean }
    ): Promise<boolean> => {
      if (opts?.optimistic) {
        setOptimisticPatches((prev) => ({
          ...prev,
          [item.id]: { ...(prev[item.id] || {}), ...patch },
        }));
      }
      setSaving(true);
      try {
        await updateWorkItem(uid, item.id, { ...patch, rev: item.rev + 1 });
        clearOptimistic(item.id);
        return true;
      } catch (err) {
        if (opts?.optimistic) {
          clearOptimistic(item.id);
        }
        toast({
          message: 'Could not update work item',
          description: getErrorMessage(err),
          tone: 'error',
          action: {
            label: 'Retry',
            onClick: async () => {
              await commit(item, patch, opts);
            },
          },
        });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [uid, clearOptimistic, toast]
  );


  // The task being left keeps saving in the background (useDraftSync).
  const cardTrigger = useRef<HTMLElement | null>(null);
  const closeDetails = useRef<HTMLButtonElement>(null);
  const selectItem = useCallback((nextId: string | null) => {
    setSelectedId(nextId);
    if (!nextId) {
      requestAnimationFrame(() => cardTrigger.current?.focus({ preventScroll: true }));
    }
  }, []);

  useEffect(() => {
    if (selectedId && cardTrigger.current) closeDetails.current?.focus({ preventScroll: true });
  }, [selectedId]);

  // Escape closes slide-over detail drawer or inline creation bars cleanly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (quickAddKey) {
        e.preventDefault();
        setQuickAddKey(null);
        setQuickAddTitle('');
        return;
      }
      if (adding) {
        e.preventDefault();
        setAdding(false);
        return;
      }
      if (selectedId) {
        e.preventDefault();
        selectItem(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickAddKey, adding, selectedId, selectItem]);

  const handleArchiveSelected = async (item: WorkItem) => {
    setSelectedId(null);
    const ok = await commit(item, { archived: true }, { optimistic: true });
    if (ok) {
      toast({
        message: `Archived "${item.title}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...item, rev: item.rev + 1 }, { archived: false }, { optimistic: true });
            setSelectedId(item.id);
          },
        },
      });
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    const ownerSnapshot = newOwner;
    try {
      const id = await createWorkItem(uid, {
        title: trimmed,
        description: '',
        ownerUid: ownerSnapshot,
        status: ownerSnapshot ? 'planned' : 'unassigned',
        dependencyItemIds: [],
        linkedArchIds: [],
        linkedCanvasIds: [],
      });
      setNewTitle('');
      setNewOwner('');
      setAdding(false);
      setSelectedId(id);
      toast({ message: `Created "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create work item',
        description: getErrorMessage(err),
        tone: 'error',
        action: {
          label: 'Retry',
          onClick: async () => {
            const id = await createWorkItem(uid, {
              title: trimmed,
              description: '',
              ownerUid: ownerSnapshot,
              status: ownerSnapshot ? 'planned' : 'unassigned',
              dependencyItemIds: [],
              linkedArchIds: [],
              linkedCanvasIds: [],
            });
            setSelectedId(id);
            toast({ message: `Created "${trimmed}"`, tone: 'success' });
          },
        },
      });
    }
  };

  const handleQuickAddSubmit = async (
    e: React.FormEvent,
    defaults: { status: WorkItemStatus; ownerUid: string }
  ) => {
    e.preventDefault();
    const trimmed = quickAddTitle.trim();
    if (!trimmed) return;
    setQuickAddTitle('');
    setQuickAddKey(null);
    try {
      await createWorkItem(uid, {
        title: trimmed,
        description: '',
        ownerUid: defaults.ownerUid,
        status: defaults.status,
        dependencyItemIds: [],
        linkedArchIds: [],
        linkedCanvasIds: [],
      });
      toast({ message: `Added "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not add work item',
        description: getErrorMessage(err),
        tone: 'error',
        action: {
          label: 'Retry',
          onClick: async () => {
            await createWorkItem(uid, {
              title: trimmed,
              description: '',
              ownerUid: defaults.ownerUid,
              status: defaults.status,
              dependencyItemIds: [],
              linkedArchIds: [],
              linkedCanvasIds: [],
            });
            toast({ message: `Added "${trimmed}"`, tone: 'success' });
          },
        },
      });
    }
  };

  const handleQuickToggleDone = async (e: React.MouseEvent, item: WorkItem) => {
    e.stopPropagation();
    const prevStatus = item.status;
    const nextStatus: WorkItemStatus = item.status === 'done' ? 'in-progress' : 'done';
    const ok = await commit(item, { status: nextStatus }, { optimistic: true });
    if (ok) {
      toast({
        message:
          nextStatus === 'done' ? `Completed "${item.title}"` : `Reopened "${item.title}"`,
        tone: nextStatus === 'done' ? 'success' : 'neutral',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...item, rev: item.rev + 1 }, { status: prevStatus }, { optimistic: true });
          },
        },
      });
    }
  };

  const handleDropToStatus = async (targetStatus: WorkItemStatus, draggedItemId: string) => {
    const item = itemMap.get(draggedItemId);
    if (!item || item.status === targetStatus) return;
    const prevStatus = item.status;
    const ok = await commit(item, { status: targetStatus }, { optimistic: true });
    if (ok) {
      toast({
        message: `Moved "${item.title}" to ${STATUS_LABEL_MAP[targetStatus]}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...item, rev: item.rev + 1 }, { status: prevStatus }, { optimistic: true });
          },
        },
      });
    }
  };

  const handleDropToMember = async (targetOwnerUid: string, draggedItemId: string) => {
    const item = itemMap.get(draggedItemId);
    if (!item || item.ownerUid === targetOwnerUid) return;
    const prevOwnerUid = item.ownerUid;
    const prevStatus = item.status;
    const nextStatus: WorkItemStatus =
      targetOwnerUid && item.status === 'unassigned' ? 'planned' : item.status;
    const patch: Partial<WorkItem> =
      nextStatus !== item.status
        ? { ownerUid: targetOwnerUid, status: nextStatus }
        : { ownerUid: targetOwnerUid };

    const ok = await commit(item, patch, { optimistic: true });
    if (ok) {
      const targetName = targetOwnerUid
        ? memberMap.get(targetOwnerUid)?.displayName || 'teammate'
        : 'Unassigned';
      toast({
        message: targetOwnerUid
          ? `Assigned "${item.title}" to ${targetName}`
          : `Unassigned "${item.title}"`,
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit(
              { ...item, rev: item.rev + 1 },
              { ownerUid: prevOwnerUid, status: prevStatus },
              { optimistic: true }
            );
          },
        },
      });
    }
  };

  // Cross-teammate dependency edges
  const teammateDeps = useMemo(() => {
    const pairs: { item: WorkItem; dep: WorkItem; fromOwner?: WorkspaceMember; toOwner?: WorkspaceMember }[] = [];
    filteredItems.forEach((item) => {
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
  }, [filteredItems, itemMap, memberMap]);

  const renderCard = (item: WorkItem) => {
    const owner = item.ownerUid ? memberMap.get(item.ownerUid) : undefined;
    const firstArch = item.linkedArchIds[0] ? archMap.get(item.linkedArchIds[0]) : undefined;
    const blockingCount = item.dependencyItemIds.filter((id) => {
      const d = itemMap.get(id);
      return d && d.status !== 'done';
    }).length;
    const isDone = item.status === 'done';
    const isDragging = draggingId === item.id;

    return (
      <div
        key={item.id}
        draggable
        data-tour={item.ownerUid === uid ? 'work-task-mine' : undefined}
        onDragStart={(e) => {
          setDraggingId(item.id);
          e.dataTransfer.setData('text/plain', item.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          setDraggingId(null);
          setDropZoneKey(null);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            items: [
              { type: 'label', id: 'hdr', label: item.title },
              {
                id: 'open',
                label: 'Open Details',
                icon: <Edit3 className="w-3.5 h-3.5" />,
                onSelect: () => selectItem(item.id),
              },
              {
                id: 'toggle-done',
                label: isDone ? 'Reopen to In Progress' : 'Mark as Done',
                icon: <Check className="w-3.5 h-3.5" />,
                onSelect: () => {
                  const nextStatus: WorkItemStatus = isDone ? 'in-progress' : 'done';
                  void handleDropToStatus(nextStatus, item.id);
                },
              },
              { type: 'separator', id: 'sep-status' },
              { type: 'label', id: 'lbl-status', label: 'Move Status' },
              ...COLUMNS.filter((c) => c.id !== item.status).map((c) => ({
                id: `st-${c.id}`,
                label: c.label,
                onSelect: () => void handleDropToStatus(c.id, item.id),
              })),
              { type: 'separator', id: 'sep-danger' },
              {
                id: 'archive',
                label: 'Archive to Trash',
                danger: true,
                icon: <Archive className="w-3.5 h-3.5" />,
                onSelect: () => void handleArchiveSelected(item),
              },
            ],
          });
        }}
        onClick={e => { cardTrigger.current = e.currentTarget; selectItem(item.id); }}
        role="button"
        aria-expanded={selectedId === item.id}
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            cardTrigger.current = e.currentTarget;
            selectItem(item.id);
          }
        }}
        className={`group studio-card-hover w-full text-left p-3 rounded-md border bg-white dark:bg-[#13161B] cursor-pointer select-none ${
          isDragging ? 'opacity-45 scale-[0.98]' : ''
        } ${
          selected?.id === item.id
            ? 'border-blue-500 shadow-[0_0_0_1px_rgba(37,99,235,0.22)]'
            : 'border-[#DFE1DC] dark:border-[#252A34] hover:border-[#B5B9B0] dark:hover:border-[#394150] hover:shadow-sm'
        }`}
      >
        <div className="flex items-start gap-2">
          <StudioTooltip label={isDone ? 'Reopen to In Progress' : 'Mark as Done'} side="top">
            <button
              type="button"
              aria-label={isDone ? `Reopen ${item.title}` : `Complete ${item.title}`}
              onClick={(e) => handleQuickToggleDone(e, item)}
              className={`studio-press relative mt-0.5 w-4 h-4 after:absolute after:-inset-1.5 after:rounded-full rounded-full border shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                isDone
                  ? 'bg-emerald-600 border-emerald-600 text-white'
                  : 'border-[#C6CBD2] dark:border-[#3B4352] text-transparent hover:border-blue-500 hover:text-blue-500/60'
              }`}
            >
              <Check className="w-2.5 h-2.5 stroke-[2.5]" />
            </button>
          </StudioTooltip>

          <div className="min-w-0 flex-1">
            <div
              className={`text-xs font-medium leading-snug ${
                isDone
                  ? 'line-through text-[#7C8594] dark:text-[#7E8899]'
                  : 'text-[#14171C] dark:text-[#ECEFF4]'
              }`}
            >
              {item.title}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
              <span>{owner ? owner.displayName : 'Unassigned'}</span>
              {firstArch && (
                <>
                  <span>·</span>
                  <span className="font-mono truncate max-w-[130px]">{firstArch.name}</span>
                </>
              )}
              {blockingCount > 0 && (
                <>
                  <span>·</span>
                  <span className="text-amber-600 dark:text-amber-400 tabular-nums">
                    waiting on {blockingCount}
                  </span>
                </>
              )}
            </div>
          </div>

          <GripVertical
            aria-hidden="true"
            className="w-3.5 h-3.5 shrink-0 text-[#9CA3AF] opacity-0 group-hover:opacity-65 transition-opacity mt-0.5 cursor-grab"
          />
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex flex-col h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Focused Single-Row Header */}
      <header className="h-12 px-4 sm:px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white/90 dark:bg-[#13161B]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {(onGoBack || onGoForward) && (
            <div className="hidden sm:inline-flex items-center gap-0.5 pr-0.5">
              <StudioTooltip label="Back" shortcut="Alt+Left" side="bottom">
                <button
                  type="button"
                  aria-label="Go back"
                  disabled={!canGoBack}
                  onClick={() => onGoBack?.()}
                  className="studio-press p-1 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              </StudioTooltip>
              <StudioTooltip label="Forward" shortcut="Alt+Right" side="bottom">
                <button
                  type="button"
                  aria-label="Go forward"
                  disabled={!canGoForward}
                  onClick={() => onGoForward?.()}
                  className="studio-press p-1 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] disabled:opacity-30 cursor-pointer disabled:cursor-default"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </StudioTooltip>
            </div>
          )}
          <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] shrink-0">
            Work Division
          </span>
          <div data-tour="work-view-switch">
          <StudioSegmentedControl<'board' | 'members' | 'deps'>
            value={view}
            onChange={setView}
            ariaLabel="Work division view"
            options={[
              { id: 'board', label: 'Board' },
              { id: 'members', label: 'By Teammate' },
              { id: 'deps', label: 'Dependencies' },
            ]}
          />
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {saving && !selected && (
            <span className="text-xs text-[#5B6370] dark:text-[#8E98A8]">Saving…</span>
          )}
          <button
            type="button"
            onClick={() => setAdding((v) => !v)}
            className="studio-btn-primary px-3 py-1.5 text-xs shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Task
          </button>
        </div>
      </header>

      {/* Slim Search & Filter Utility Strip */}
      <div className="px-5 py-2 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#FBFBFA] dark:bg-[#101318] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2 flex-1 min-w-[200px] max-w-sm">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-[#7C8594] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter tasks, owners, or Java classes…"
              className="w-full pl-8 pr-7 py-1 text-xs rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#8E96A4] focus:outline-none focus:border-blue-500"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7C8594] hover:text-[#14171C] dark:hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setOnlyMine((v) => !v)}
            aria-pressed={onlyMine}
            className={`studio-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
              onlyMine
                ? 'border-transparent bg-[#181B20] text-[#F9F9F8] dark:bg-[#ECEFF4] dark:text-[#111317]'
                : 'border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            My Tasks
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[#5B6370] dark:text-[#8E98A8] tabular-nums">
          <span>
            Showing {filteredItems.length} of {activeItems.length}
          </span>
          {(view === 'board' || view === 'members') && (
            <span className="hidden sm:inline text-[#7C8594] dark:text-[#7E8899]">
              Drag cards across columns to update
            </span>
          )}
        </div>
      </div>

      {/* Inline Creation Bar */}
      {adding && (
        <form
          onSubmit={handleCreate}
          className="studio-popover-in px-5 py-3 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-wrap items-center gap-2 shrink-0"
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
          <div className="w-[164px]">
            <StudioSelect
              value={newOwner}
              onChange={(val) => setNewOwner(val)}
              size="sm"
              ariaLabel="Assign owner"
              options={[
                { value: '', label: 'Unassigned' },
                ...members.map((m) => ({ value: m.uid, label: m.displayName })),
              ]}
            />
          </div>
          <button
            type="submit"
            disabled={!newTitle.trim()}
            className="studio-btn-primary px-3 py-1.5 text-xs"
          >
            Create Task
          </button>
          <button
            type="button"
            onClick={() => setAdding(false)}
            className="studio-btn-ghost px-2.5 py-1.5 text-xs"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Primary View Surface */}
      <div className="flex-1 overflow-auto p-5">
        {activeItems.length > 0 && filteredItems.length === 0 && (
          <div className="mb-4 max-w-md mx-auto rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] px-4 py-3 flex items-center justify-between gap-3 text-xs">
            <span className="text-[#5B6370] dark:text-[#8E98A8]">
              No tasks match your current filter.
            </span>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setOnlyMine(false);
              }}
              className="studio-btn-secondary px-2.5 py-1 text-xs shrink-0"
            >
              Clear filters
            </button>
          </div>
        )}

        {view === 'board' && (
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4 min-w-[820px] items-start">
            {COLUMNS.map((col) => {
              const colItems = filteredItems.filter((i) => i.status === col.id);
              const zoneKey = `status:${col.id}`;
              const isDropTarget = dropZoneKey === zoneKey;
              return (
                <div
                  key={col.id}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropZoneKey !== zoneKey) setDropZoneKey(zoneKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropZoneKey((cur) => (cur === zoneKey ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dragged = e.dataTransfer.getData('text/plain') || draggingId;
                    setDropZoneKey(null);
                    setDraggingId(null);
                    if (dragged) void handleDropToStatus(col.id, dragged);
                  }}
                  className={`rounded-lg p-2 -m-2 transition-colors min-h-[160px] space-y-2.5 ${
                    isDropTarget
                      ? 'bg-blue-500/[0.06] ring-1 ring-blue-500/45'
                      : ''
                  }`}
                >
                  <div className="flex items-center justify-between px-1 pb-1.5 border-b border-[#DFE1DC] dark:border-[#252A34]">
                    <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      {col.label}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8]">
                        {colItems.length}
                      </span>
                      <StudioTooltip label={`Quick add to ${col.label}`} side="top">
                        <button
                          type="button"
                          aria-label={`Quick add task to ${col.label}`}
                          onClick={() => {
                            setQuickAddKey(zoneKey);
                            setQuickAddTitle('');
                          }}
                          className="studio-press p-0.5 rounded text-[#7C8594] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </StudioTooltip>
                    </div>
                  </div>

                  {quickAddKey === zoneKey && (
                    <form
                      onSubmit={(e) =>
                        handleQuickAddSubmit(e, {
                          status: col.id,
                          ownerUid: onlyMine ? uid : '',
                        })
                      }
                      className="studio-popover-in rounded-lg border border-[#C8CBC4] dark:border-[#3A4150] bg-white dark:bg-[#13161B] p-2.5 space-y-2 shadow-sm"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={quickAddTitle}
                        onChange={(e) => setQuickAddTitle(e.target.value)}
                        placeholder={`Add to ${col.label}…`}
                        maxLength={140}
                        className="w-full text-xs bg-transparent text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#8E96A4] focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAddKey(null);
                            setQuickAddTitle('');
                          }}
                          className="studio-btn-ghost px-2 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!quickAddTitle.trim()}
                          className="studio-btn-primary px-2.5 py-1 text-[11px]"
                        >
                          Add Task
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="space-y-2">
                    {colItems.map(renderCard)}
                    {colItems.length === 0 && quickAddKey !== zoneKey && (
                      <div className="rounded-md border border-dashed border-[#DFE1DC] dark:border-[#252A34] px-3 py-4 text-center text-[11px] text-[#7C8594] dark:text-[#6E7787]">
                        {isDropTarget ? 'Drop here' : 'No items'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {view === 'members' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5 max-w-6xl mx-auto items-start">
            {members.map((m) => {
              const owned = filteredItems.filter((i) => i.ownerUid === m.uid);
              const doneCount = owned.filter((i) => i.status === 'done').length;
              const unfinished = owned.length - doneCount;
              const donePct = owned.length > 0 ? Math.round((doneCount / owned.length) * 100) : 0;
              const zoneKey = `member:${m.uid}`;
              const isDropTarget = dropZoneKey === zoneKey;
              return (
                <div
                  key={m.uid}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropZoneKey !== zoneKey) setDropZoneKey(zoneKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropZoneKey((cur) => (cur === zoneKey ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dragged = e.dataTransfer.getData('text/plain') || draggingId;
                    setDropZoneKey(null);
                    setDraggingId(null);
                    if (dragged) void handleDropToMember(m.uid, dragged);
                  }}
                  className={`rounded-lg p-2.5 -m-2.5 transition-colors min-h-[180px] space-y-3 ${
                    isDropTarget ? 'bg-blue-500/[0.06] ring-1 ring-blue-500/45' : ''
                  }`}
                >
                  <div className="pb-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ backgroundColor: m.color }} />
                          <span className="text-sm font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                            {m.displayName}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-0.5 tabular-nums">
                          {m.roleLabel || 'Developer'} · {unfinished} open · {doneCount}/{owned.length} done
                        </div>
                      </div>
                      <StudioTooltip label={`Assign task to ${m.displayName}`} side="top">
                        <button
                          type="button"
                          aria-label={`Add task for ${m.displayName}`}
                          onClick={() => {
                            setQuickAddKey(zoneKey);
                            setQuickAddTitle('');
                          }}
                          className="studio-press p-1 rounded text-[#7C8594] hover:text-[#14171C] dark:hover:text-[#ECEFF4] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </StudioTooltip>
                    </div>
                    {owned.length > 0 && (
                      <div className="h-1 w-full rounded-full bg-[#ECEEE9] dark:bg-[#1E232C] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 transition-[width] duration-300 ease-out"
                          style={{ width: `${donePct}%` }}
                        />
                      </div>
                    )}
                  </div>

                  {quickAddKey === zoneKey && (
                    <form
                      onSubmit={(e) =>
                        handleQuickAddSubmit(e, { status: 'planned', ownerUid: m.uid })
                      }
                      className="studio-popover-in rounded-lg border border-[#C8CBC4] dark:border-[#3A4150] bg-white dark:bg-[#13161B] p-2.5 space-y-2 shadow-sm"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={quickAddTitle}
                        onChange={(e) => setQuickAddTitle(e.target.value)}
                        placeholder={`Assign to ${m.displayName}…`}
                        maxLength={140}
                        className="w-full text-xs bg-transparent text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#8E96A4] focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setQuickAddKey(null);
                            setQuickAddTitle('');
                          }}
                          className="studio-btn-ghost px-2 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={!quickAddTitle.trim()}
                          className="studio-btn-primary px-2.5 py-1 text-[11px]"
                        >
                          Add Task
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="space-y-2">
                    {owned.map(renderCard)}
                    {owned.length === 0 && quickAddKey !== zoneKey && (
                      <div className="rounded-md border border-dashed border-[#DFE1DC] dark:border-[#252A34] px-3 py-4 text-center text-[11px] text-[#7C8594] dark:text-[#6E7787]">
                        {isDropTarget ? `Drop to assign to ${m.displayName}` : 'No assigned items.'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Unassigned bucket */}
            {(() => {
              const unassignedItems = filteredItems.filter((i) => !i.ownerUid);
              const zoneKey = 'member:unassigned';
              const isDropTarget = dropZoneKey === zoneKey;
              return (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropZoneKey !== zoneKey) setDropZoneKey(zoneKey);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropZoneKey((cur) => (cur === zoneKey ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const dragged = e.dataTransfer.getData('text/plain') || draggingId;
                    setDropZoneKey(null);
                    setDraggingId(null);
                    if (dragged) void handleDropToMember('', dragged);
                  }}
                  className={`rounded-lg p-2.5 -m-2.5 transition-colors min-h-[180px] space-y-3 ${
                    isDropTarget ? 'bg-blue-500/[0.06] ring-1 ring-blue-500/45' : ''
                  }`}
                >
                  <div className="pb-2 border-b border-[#DFE1DC] dark:border-[#252A34]">
                    <div className="text-sm font-semibold text-[#5B6370] dark:text-[#8E98A8]">
                      Unassigned
                    </div>
                    <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-0.5 tabular-nums">
                      {unassignedItems.length} items available
                    </div>
                  </div>
                  <div className="space-y-2">
                    {unassignedItems.map(renderCard)}
                    {unassignedItems.length === 0 && (
                      <div className="rounded-md border border-dashed border-[#DFE1DC] dark:border-[#252A34] px-3 py-4 text-center text-[11px] text-[#7C8594] dark:text-[#6E7787]">
                        {isDropTarget ? 'Drop to unassign' : 'Everything assigned'}
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}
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
                      onClick={() => selectItem(item.id)}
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
                      onClick={() => selectItem(dep.id)}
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
        <aside
          aria-label="Work item details"
          className={`studio-drawer-right-in studio-glass-strong fixed ${practiceMode ? 'top-[84px]' : 'top-12'} right-0 bottom-0 w-full max-w-[380px] z-30 border-l flex flex-col`}
        >
          <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-[#E7E8E4] dark:border-[#222730]">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                Task Details
              </span>
              <SaveIndicator saving={saving || draft.isSaving} dirty={draft.hasUnsavedWork}
              conflict={Object.keys(draft.conflicts).length > 0} practice={practiceMode} />
            </div>
            <div className="flex items-center gap-1">
              {selected && <EntityHistory id={selected.id} />}
              <StudioTooltip label="Archive to Trash" side="bottom">
                <button
                  type="button"
                  aria-label="Archive work item"
                  onClick={() => handleArchiveSelected(selected)}
                  className="studio-btn-danger-ghost p-1.5"
                >
                  <Archive className="w-3.5 h-3.5" />
                </button>
              </StudioTooltip>
              <StudioTooltip label="Close drawer" shortcut="Esc" side="bottom">
                <button
                  type="button"
                  aria-label="Close detail drawer"
                  ref={closeDetails}
                  onClick={() => selectItem(null)}
                  className="studio-btn-ghost p-1.5 -mr-1"
                >
                  <X className="w-4 h-4" />
                </button>
              </StudioTooltip>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
            <DraftConflictNotice
              conflicts={draft.conflicts}
              labels={WORK_DRAFT_LABELS}
              mine={draft.values}
              onResolve={draft.resolve}
            />
            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Title</label>
              <input
                type="text"
                value={titleDraft}
                onChange={(e) => draft.set('title', e.target.value)}
                onBlur={() => void draft.flush()}
                maxLength={140}
                className="w-full px-2.5 py-1.5 text-sm font-medium rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Owner</label>
                <StudioSelect
                  value={selected.ownerUid}
                  onChange={(val) => commit(selected, { ownerUid: val }, { optimistic: true })}
                  size="sm"
                  ariaLabel="Work item owner"
                  options={[
                    { value: '', label: 'Unassigned' },
                    ...members.map((m) => ({ value: m.uid, label: m.displayName })),
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Status</label>
                <StudioSelect<WorkItemStatus>
                  dataTour="work-status-select"
                  value={selected.status}
                  onChange={(val) => { if (val !== selected.status) void commit(selected, { status: val }, { optimistic: true }); }}
                  size="sm"
                  ariaLabel="Work item status"
                  options={COLUMNS.map((c) => ({ value: c.id, label: c.label }))}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Description</label>
              <textarea
                rows={4}
                value={descDraft}
                onChange={(e) => draft.set('description', e.target.value)}
                onBlur={() => void draft.flush()}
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
                        onClick={() => selectItem(depId)}
                        className="text-blue-600 dark:text-blue-400 hover:underline truncate cursor-pointer"
                      >
                        {dep.title} ({dep.status})
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove dependency ${dep.title}`}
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
              <StudioSelect
                value=""
                placeholder="+ Add dependency…"
                size="sm"
                ariaLabel="Add work item dependency"
                onChange={(val) => {
                  if (!val || selected.dependencyItemIds.includes(val)) return;
                  commit(selected, {
                    dependencyItemIds: [...selected.dependencyItemIds, val],
                  });
                }}
                options={activeItems
                  .filter((i) => i.id !== selected.id && !selected.dependencyItemIds.includes(i.id))
                  .map((i) => ({ value: i.id, label: i.title, badge: i.status }))}
              />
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
                        aria-label={`Unlink ${node.name}`}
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
              <StudioSelect
                value=""
                placeholder="+ Link Java class / package / layer…"
                size="sm"
                ariaLabel="Link Java architecture element"
                onChange={(val) => {
                  if (!val || selected.linkedArchIds.includes(val)) return;
                  commit(selected, {
                    linkedArchIds: [...selected.linkedArchIds, val],
                  });
                }}
                options={archNodes
                  .filter((a) => !a.archived && !selected.linkedArchIds.includes(a.id))
                  .map((a) => ({ value: a.id, label: a.name, badge: a.kind }))}
              />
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
                        aria-label={`Unlink ${cvs.name}`}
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
              <StudioSelect
                value=""
                placeholder="+ Link canvas…"
                size="sm"
                ariaLabel="Link design canvas"
                onChange={(val) => {
                  if (!val || selected.linkedCanvasIds.includes(val)) return;
                  commit(selected, {
                    linkedCanvasIds: [...selected.linkedCanvasIds, val],
                  });
                }}
                options={canvases
                  .filter((c) => !c.archived && !selected.linkedCanvasIds.includes(c.id))
                  .map((c) => ({ value: c.id, label: c.name, badge: c.folder }))}
              />
            </div>
          </div>
        </aside>
      )}
      <StudioContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
};
