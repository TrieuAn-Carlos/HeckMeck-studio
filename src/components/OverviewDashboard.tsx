import { ActivityFeed } from './ui/Activity';
import { ProcessStory } from './ProcessStory';
import { ProjectDeadline } from './ProjectDeadline';
import { TeamQueue } from './TeamQueue';
import { getTutorialSandboxState, type TutorialSandboxState } from '../lib/tutorialSandboxStore';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Compass,
  FolderKanban,
  GraduationCap,
  PenTool,
  Plus,
  Presentation,
  RotateCw,
  Search,
  Terminal,
} from 'lucide-react';
import {
  getCachedGameDocs,
  getCachedNotebookPages,
  getCachedWorkItems,
  prefetchCanvasData,
  setCachedWorkItems,
} from '../lib/studioCache';
import {
  createCanvas,
  createWorkItem,
  fetchWorkItemsCacheFirst,
  updateWorkItem,
  RevisionConflictError,
} from '../lib/workspaceService';
import type { UserResumeState } from '../lib/userSessionPrefs';
import {
  DEFAULT_CANVAS_FOLDERS,
  type ArchitectureNode,
  type CanvasMeta,
  type StudioRoom,
  type WorkItem,
  type Workspace,
  type WorkspaceMember,
} from '../types/studio';
import { getErrorMessage, useStudioFeedback } from './ui/StudioFeedback';

interface OverviewDashboardProps {
  uid: string;
  practice: TutorialSandboxState | null;
  onExplore: () => void;
  onOpenNote: (id: string) => void;
  onOpenSpec: (id: string) => void;
  workspace: Workspace;
  members: WorkspaceMember[];
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  resumeState: UserResumeState | null;
  tutorialDone: boolean;
  isMcpOwner: boolean;
  onResumeLast: () => void;
  onOpenRoom: (room: StudioRoom) => void;
  onOpenCanvas: (canvasId: string) => void;
  onOpenArchEntity: (archId: string) => void;
  onOpenWorkItem: (itemId: string) => void;
  onOpenCommandPalette?: () => void;
  onStartTutorial: () => void;
  onOpenMcpConsole?: () => void;
}

const ROOM_SHORTCUTS: {
  id: Exclude<StudioRoom, 'overview'>;
  label: string;
  shortcut: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'canvas', label: 'Design Canvas', shortcut: 'Alt+1', icon: PenTool },
  { id: 'architecture', label: 'Java Architecture', shortcut: 'Alt+2', icon: Boxes },
  { id: 'game-design', label: 'Game Design', shortcut: 'Alt+3', icon: Compass },
  { id: 'work', label: 'Work Division', shortcut: 'Alt+4', icon: FolderKanban },
  { id: 'notebook', label: 'Notebook', shortcut: 'Alt+5', icon: BookOpen },
];

const ROOM_LABELS: Record<StudioRoom, string> = {
  overview: 'Overview',
  canvas: 'Design Canvas',
  architecture: 'Java Architecture',
  'game-design': 'Game Design',
  work: 'Work Division',
  notebook: 'Notebook',
};

function getTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: number }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  return 0;
}

function formatShortTime(ts: unknown): string {
  const ms = getTimestampMs(ts);
  if (!ms) return '';
  const diffMin = Math.floor((Date.now() - ms) / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(ms).toLocaleDateString();
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  uid, practice, onExplore, onOpenNote, onOpenSpec,
  workspace,
  members,
  canvases,
  archNodes,
  resumeState,
  tutorialDone,
  isMcpOwner,
  onResumeLast,
  onOpenRoom,
  onOpenCanvas,
  onOpenArchEntity,
  onOpenWorkItem,
  onOpenCommandPalette,
  onStartTutorial,
  onOpenMcpConsole,
}) => {
  const { toast, dismissToast } = useStudioFeedback();
  // Reuse warm cache first; fetch work items once on-demand without adding a duplicate live listener
  const [liveItems, setWorkItems] = useState<WorkItem[]>(() => practice ? [] : getCachedWorkItems());
  const workItems = practice?.workItems ?? liveItems;
  const [loadingWork, setLoadingWork] = useState<boolean>(() => !practice && getCachedWorkItems().length === 0);
  const [workError, setWorkError] = useState(false);

  // Inline quick-create states (zero modal clutter)
  const storyTrigger = useRef<HTMLButtonElement>(null);
  const [presenting, setPresenting] = useState(false);
  const [creatingCanvas, setCreatingCanvas] = useState(false);
  const [newCanvasName, setNewCanvasName] = useState('');
  const [creatingTask, setCreatingTask] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [submittingQuick, setSubmittingQuick] = useState(false);

  const requestId = useRef(0);
  const loadWorkItems = useCallback(() => {
    if (practice) return;
    const run = ++requestId.current;
    setLoadingWork(true);
    setWorkError(false);
    fetchWorkItemsCacheFirst()
      .then(items => {
        if (run !== requestId.current) return;
        setCachedWorkItems(items);
        setWorkItems(items);
      })
      .catch(() => { if (run === requestId.current) setWorkError(true); })
      .finally(() => { if (run === requestId.current) setLoadingWork(false); });
  }, [practice]);

  useEffect(() => {
    loadWorkItems();
    return () => { requestId.current++; };
  }, [loadWorkItems]);

  // The queue is a snapshot, so both a change and its Undo must check the revision.
  const [changing, setChanging] = useState(false);
  const mounted = useRef(true);
  const undoId = useRef<string | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (undoId.current) dismissToast(undoId.current);
    };
  }, [dismissToast]);

  async function changeStatus(task: WorkItem, status: WorkItem['status'], undo = false) {
    if (task.status === status || !mounted.current) return;
    const sandbox = getTutorialSandboxState();
    if (sandbox?.sessionId !== practice?.sessionId) return;
    setChanging(true);
    try {
      if (sandbox && sandbox.workItems.find(item => item.id === task.id)?.rev !== task.rev) {
        toast({ message: 'Task changed. Check its current status first.', tone: 'warning' });
        return;
      }
      await updateWorkItem(uid, task.id, { status }, { expectedRev: task.rev });
      if (!mounted.current) return;
      const updated = { ...task, status, rev: task.rev + 1, updatedBy: uid };
      if (!practice) {
        const replace = (list: WorkItem[]) => list.map(item => item.id === task.id && item.rev === task.rev ? updated : item);
        setWorkItems(replace);
        setCachedWorkItems(replace(getCachedWorkItems()));
      }
      if (undoId.current) dismissToast(undoId.current);
      undoId.current = toast({
        message: undo ? 'Previous status restored' : status === 'done' ? 'Task completed' : 'Status updated',
        description: task.title,
        tone: 'success',
        action: undo ? undefined : { label: 'Undo', onClick: () => changeStatus(updated, task.status, true) },
      });
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof RevisionConflictError) {
        loadWorkItems();
        toast({ message: 'Task changed elsewhere. Refreshing the list.', tone: 'warning' });
      } else {
        toast({ message: 'Status was not saved', tone: 'error', description: getErrorMessage(error) });
      }
    } finally { if (mounted.current) setChanging(false); }
  }

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.uid, m])),
    [members]
  );

  const activeCanvasCount = useMemo(
    () => canvases.filter((c) => !c.archived).length,
    [canvases]
  );

  const activeArchNodes = useMemo(
    () => archNodes.filter((a) => !a.archived),
    [archNodes]
  );

  const activeArchCount = activeArchNodes.length;

  const activeWorkItems = useMemo(
    () => workItems.filter((w) => !w.archived),
    [workItems]
  );

  const openWorkCount = useMemo(
    () => activeWorkItems.filter((w) => w.status !== 'done').length,
    [activeWorkItems]
  );

  const workStats = useMemo(() => {
    const total = activeWorkItems.length;
    const done = activeWorkItems.filter((w) => w.status === 'done').length;
    const inProgress = activeWorkItems.filter((w) => w.status === 'in-progress' || w.status === 'review').length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, inProgress, pct };
  }, [activeWorkItems]);

  const archStats = useMemo(() => {
    const total = activeArchNodes.length;
    const implemented = activeArchNodes.filter((a) => a.status === 'implemented').length;
    const inProgress = activeArchNodes.filter((a) => a.status === 'in-progress').length;
    const designed = activeArchNodes.filter((a) => a.status === 'designed').length;
    const pct = total > 0 ? Math.round((implemented / total) * 100) : 0;
    return { total, implemented, inProgress, designed, pct };
  }, [activeArchNodes]);

  const handleQuickCreateCanvas = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCanvasName.trim();
    if (!trimmed || submittingQuick) return;
    setSubmittingQuick(true);
    try {
      const id = await createCanvas(uid, trimmed, DEFAULT_CANVAS_FOLDERS[0]);
      setNewCanvasName('');
      setCreatingCanvas(false);
      toast({ message: `Created canvas "${trimmed}"`, tone: 'success' });
      onOpenCanvas(id);
    } catch (err) {
      toast({
        message: 'Could not create canvas',
        description: getErrorMessage(err),
        tone: 'error',
      });
    } finally {
      setSubmittingQuick(false);
    }
  };

  const handleQuickCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed || submittingQuick) return;
    setSubmittingQuick(true);
    try {
      const id = await createWorkItem(uid, {
        title: trimmed,
        description: '',
        ownerUid: uid,
        status: 'planned',
        dependencyItemIds: [],
        linkedArchIds: [],
        linkedCanvasIds: [],
      });
      const optimisticItem: WorkItem = {
        id,
        title: trimmed,
        description: '',
        ownerUid: uid,
        status: 'planned',
        dependencyItemIds: [],
        linkedArchIds: [],
        linkedCanvasIds: [],
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      };
      if (!practice) {
        setWorkItems(prev => [optimisticItem, ...prev.filter(w => w.id !== id)]);
        loadWorkItems();
      }
      setNewTaskTitle('');
      setCreatingTask(false);
      toast({ message: `Added "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not add task',
        description: getErrorMessage(err),
        tone: 'error',
      });
    } finally {
      setSubmittingQuick(false);
    }
  };

  const cachedGameDocsCount = useMemo(
    () => (practice?.gameDocs ?? getCachedGameDocs()).filter((d) => !d.archived).length,
    [practice]
  );

  const cachedNotebookCount = useMemo(
    () => (practice?.notebookPages ?? getCachedNotebookPages()).filter((p) => !p.archived).length,
    [practice]
  );

  const roomMeta = useMemo<Record<Exclude<StudioRoom, 'overview'>, string>>(
    () => ({
      canvas: `${activeCanvasCount} ${activeCanvasCount === 1 ? 'diagram' : 'diagrams'}`,
      architecture: `${activeArchCount} ${activeArchCount === 1 ? 'entity' : 'entities'}`,
      'game-design':
        cachedGameDocsCount > 0
          ? `${cachedGameDocsCount} ${cachedGameDocsCount === 1 ? 'spec' : 'specs'}`
          : 'Rules & specs',
      work: loadingWork
        ? 'Loading…'
        : `${openWorkCount} open ${openWorkCount === 1 ? 'task' : 'tasks'}`,
      notebook:
        cachedNotebookCount > 0
          ? `${cachedNotebookCount} ${cachedNotebookCount === 1 ? 'note' : 'notes'}`
          : 'Notes & math',
    }),
    [activeCanvasCount, activeArchCount, cachedGameDocsCount, cachedNotebookCount, openWorkCount, loadingWork]
  );

  const recentCanvases = useMemo(
    () =>
      canvases
        .filter((c) => !c.archived)
        .sort((a, b) => getTimestampMs(b.updatedAt) - getTimestampMs(a.updatedAt))
        .slice(0, 6),
    [canvases]
  );

  const myWorkItems = useMemo(
    () =>
      workItems
        .filter((w) => !w.archived && w.ownerUid === uid && w.status !== 'done')
        .slice(0, 6),
    [workItems, uid]
  );

  const myArchNodes = useMemo(
    () =>
      archNodes
        .filter((a) => !a.archived && a.ownerUid === uid)
        .slice(0, 6),
    [archNodes, uid]
  );

  const resumeSummary = useMemo(() => {
    if (!resumeState || resumeState.room === 'overview') return null;
    if (resumeState.room === 'canvas' && resumeState.canvasId) {
      const c = canvases.find((item) => item.id === resumeState.canvasId && !item.archived);
      if (c) return { roomLabel: 'Design Canvas', docLabel: c.name };
    }
    if (resumeState.room === 'architecture' && resumeState.archId) {
      const a = archNodes.find((item) => item.id === resumeState.archId && !item.archived);
      if (a) return { roomLabel: 'Java Architecture', docLabel: a.name };
    }
    return { roomLabel: ROOM_LABELS[resumeState.room], docLabel: null };
  }, [resumeState, canvases, archNodes]);

  if (presenting) return (
    <div className="h-full overflow-y-auto bg-[#F6F6F4] text-[#14171C] dark:bg-[#0D0F12] dark:text-[#ECEFF4]">
      <ProcessStory practice={practice} members={members} diagrams={canvases} nodes={archNodes} title={workspace.title}
        close={() => {
          setPresenting(false);
          requestAnimationFrame(() => storyTrigger.current?.focus({ preventScroll: true }));
        }} openNote={onOpenNote} openSpec={onOpenSpec}
        openCanvas={onOpenCanvas} openNode={onOpenArchEntity} openTask={onOpenWorkItem} openDesign={() => onOpenRoom('game-design')} />
    </div>
  );

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4]">
      <div className="mx-auto max-w-6xl px-4 py-6 md:px-10 md:py-8 space-y-5">
        {/* Clean Header */}
        <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <p className="text-xs font-medium text-[#666E7B] dark:text-[#8A94A6]">
              {practice ? 'Heckmeck · Sample workspace' : workspace.title}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#14171C] dark:text-[#F2F4F7]">
              Team overview
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button ref={storyTrigger} type="button" onClick={() => setPresenting(true)} className="studio-btn-primary px-3 py-2 text-xs">
              <Presentation className="size-4" />Process story
            </button>
            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                className="studio-btn-secondary px-3 py-2 text-xs text-[#5B6370] dark:text-[#9CA5B4]"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Search</span>
                <kbd className="font-mono text-[10px] opacity-70 ml-0.5">⌘K</kbd>
              </button>
            )}
            {!practice && <>
            <button type="button" onClick={onExplore} className="studio-btn-secondary px-3 py-2 text-xs">Explore sample</button>
            <button
              type="button"
              onClick={() => onStartTutorial()}
              className="studio-btn-ghost px-3 py-2 text-xs"
            >
              <GraduationCap className="w-3.5 h-3.5" />
              <span>{tutorialDone ? 'Thực hành lại (VI)' : 'Hướng dẫn thực hành (VI)'}</span>
            </button>
            </>}
            {resumeSummary && (
              <button
                type="button"
                onClick={onResumeLast}
                className="studio-btn-secondary group max-w-52 px-3.5 py-2 text-xs"
              >
                <span className="truncate">
                  Resume {resumeSummary.docLabel || resumeSummary.roomLabel}
                </span>
                <ArrowRight className="w-3.5 h-3.5 studio-chevron-nudge" />
              </button>
            )}
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <ProjectDeadline uid={uid} practicePages={practice?.notebookPages} open={onOpenNote} />
          <span role="status" className="text-xs tabular-nums text-slate-600 dark:text-slate-400">{loadingWork ? 'Loading…' : `${workStats.done} of ${workStats.total} tasks complete`}</span>
        </div>

        <TeamQueue uid={uid} members={members} items={activeWorkItems} canvases={canvases} nodes={archNodes}
          changing={changing} changeStatus={changeStatus}
          loading={loadingWork} error={workError} refresh={practice ? undefined : loadWorkItems}
          openTask={onOpenWorkItem} openCanvas={onOpenCanvas} openNode={onOpenArchEntity} openBoard={() => onOpenRoom('work')} />

        <ActivityFeed />

        {/* Workspace Progress Strip — real project completion & architecture readiness */}
        <section
          aria-label="Project progress"
          className="grid grid-cols-1 sm:grid-cols-2 gap-4"
        >
          <button
            type="button"
            onClick={() => onOpenRoom('work')}
            className="studio-press group text-left rounded-xl border border-[#E2E4DF] dark:border-[#222730] bg-white dark:bg-[#13161B] px-5 py-4 hover:border-[#C5C8C0] dark:hover:border-[#343B49] transition-colors cursor-pointer"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                Work Division Progress
              </span>
              <span className="text-xs font-mono tabular-nums text-[#14171C] dark:text-[#ECEFF4]">
                {loadingWork ? '…' : `${workStats.done}/${workStats.total} done`}
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#ECEEE9] dark:bg-[#1E232C] overflow-hidden">
              <div
                className="h-full rounded-full bg-emerald-600 dark:bg-emerald-500 origin-left motion-safe:transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${workStats.pct / 100})` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[#666E7B] dark:text-[#8A94A6] tabular-nums">
              <span>
                {loadingWork
                  ? 'Loading tasks…'
                  : workStats.total === 0
                  ? 'No tasks tracked yet'
                  : `${workStats.inProgress} active · ${openWorkCount} remaining`}
              </span>
              <span className="inline-flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                <span>Board</span>
                <ArrowRight className="w-3 h-3 studio-chevron-nudge" />
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onOpenRoom('architecture')}
            className="studio-press group text-left rounded-xl border border-[#E2E4DF] dark:border-[#222730] bg-white dark:bg-[#13161B] px-5 py-4 hover:border-[#C5C8C0] dark:hover:border-[#343B49] transition-colors cursor-pointer"
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
                Java Architecture Readiness
              </span>
              <span className="text-xs font-mono tabular-nums text-[#14171C] dark:text-[#ECEFF4]">
                {archStats.implemented}/{archStats.total} implemented
              </span>
            </div>
            <div className="mt-2.5 h-1.5 w-full rounded-full bg-[#ECEEE9] dark:bg-[#1E232C] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#181B20] dark:bg-[#DCE2EC] origin-left motion-safe:transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${archStats.pct / 100})` }}
              />
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-[#666E7B] dark:text-[#8A94A6] tabular-nums">
              <span>
                {archStats.total === 0
                  ? 'No Java entities defined yet'
                  : `${archStats.designed} designed · ${archStats.inProgress} in progress`}
              </span>
              <span className="inline-flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                <span>Architecture</span>
                <ArrowRight className="w-3 h-3 studio-chevron-nudge" />
              </span>
            </div>
          </button>
        </section>

        {/* Main Navigation Grid: 1) Where did I leave off?  2) What am I responsible for? */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Column 1: Recent Canvases (Where did I leave off?) */}
          <section className="lg:col-span-7 rounded-xl border border-[#E2E4DF] dark:border-[#222730] bg-white dark:bg-[#13161B] p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-baseline gap-2">
                <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#F2F4F7]">
                  Recent Canvases
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-[#666E7B] dark:text-[#8A94A6]">
                  {activeCanvasCount}
                </span>
              </div>
              <div className="flex items-center gap-1 -mr-1.5">
                <button
                  type="button"
                  onClick={() => setCreatingCanvas((v) => !v)}
                  className="studio-btn-ghost px-2 py-1 text-xs"
                >
                  <Plus className="w-3 h-3" />
                  New
                </button>
                <button
                  type="button"
                  onClick={() => onOpenRoom('canvas')}
                  className="studio-btn-ghost px-2 py-1 text-xs"
                >
                  Open Canvas
                </button>
              </div>
            </div>

            {creatingCanvas && (
              <form
                onSubmit={handleQuickCreateCanvas}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingCanvas(false);
                    setNewCanvasName('');
                  }
                }}
                className="studio-popover-in mb-3.5 flex items-center gap-2 pb-3 border-b border-[#ECEEE9] dark:border-[#1E232C]"
              >
                <input
                  autoFocus
                  type="text"
                  value={newCanvasName}
                  onChange={(e) => setNewCanvasName(e.target.value)}
                  placeholder="New diagram title (e.g. Turn State Machine)…"
                  maxLength={100}
                  className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-[7px] border border-[#DFE1DC] dark:border-[#252A34] bg-[#F8F8F6] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#8E96A4] focus:outline-none focus:border-[#9CA3AF] dark:focus:border-[#495366]"
                />
                <button
                  type="submit"
                  disabled={!newCanvasName.trim() || submittingQuick}
                  className="studio-btn-primary px-3 py-1.5 text-xs shrink-0"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatingCanvas(false);
                    setNewCanvasName('');
                  }}
                  className="studio-btn-ghost px-2 py-1.5 text-xs shrink-0"
                >
                  Cancel
                </button>
              </form>
            )}

            {recentCanvases.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-xs text-[#666E7B] dark:text-[#8A94A6] mb-3.5">
                  No canvases yet. Start by creating a diagram or running the practice tutorial.
                </p>
                <button
                  type="button"
                  onClick={() => setCreatingCanvas(true)}
                  className="studio-btn-primary px-3.5 py-2 text-xs"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  Create Canvas
                </button>
              </div>
            ) : (
              <ul className="divide-y divide-[#ECEEE9] dark:divide-[#1E232C]">
                {recentCanvases.map((canvas) => {
                  const editor = memberMap.get(canvas.updatedBy);
                  const isLast = resumeState?.room === 'canvas' && resumeState.canvasId === canvas.id;
                  return (
                    <li key={canvas.id}>
                      <button
                        type="button"
                        onMouseEnter={() => !practice && prefetchCanvasData(canvas.id)}
                        onClick={() => onOpenCanvas(canvas.id)}
                        className="group w-full flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-md text-left hover:bg-[#F3F4F1] dark:hover:bg-[#191D24] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">
                              {canvas.name}
                            </span>
                            {isLast && (
                              <span className="text-[10.5px] font-mono text-[#666E7B] dark:text-[#8A94A6]">
                                last open
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] truncate">
                            {canvas.folder}
                            {editor ? ` · ${editor.displayName}` : ''}
                          </p>
                        </div>
                        <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#666E7B] dark:text-[#8A94A6]">
                          <span>{formatShortTime(canvas.updatedAt)}</span>
                          <ArrowRight className="w-3 h-3 opacity-0 group-hover:opacity-75 studio-chevron-nudge" />
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Column 2: Personal Responsibilities (What am I responsible for?) */}
          <section className="lg:col-span-5 rounded-xl border border-[#E2E4DF] dark:border-[#222730] bg-white dark:bg-[#13161B] p-5 flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#F2F4F7]">
                  My Responsibilities
                </h2>
                <div className="flex items-center gap-1 -mr-1.5">
                  <button
                    type="button"
                    onClick={() => setCreatingTask((v) => !v)}
                    className="studio-btn-ghost px-2 py-1 text-xs"
                  >
                    <Plus className="w-3 h-3" />
                    Task
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenRoom('work')}
                    className="studio-btn-ghost px-2 py-1 text-xs"
                  >
                    View Board
                  </button>
                </div>
              </div>

              {creatingTask && (
                <form
                  onSubmit={handleQuickCreateTask}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setCreatingTask(false);
                      setNewTaskTitle('');
                    }
                  }}
                  className="studio-popover-in mb-3.5 flex items-center gap-1.5 pb-3 border-b border-[#ECEEE9] dark:border-[#1E232C]"
                >
                  <input
                    autoFocus
                    type="text"
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder="Add a task for yourself…"
                    maxLength={140}
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-[7px] border border-[#DFE1DC] dark:border-[#252A34] bg-[#F8F8F6] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4] placeholder:text-[#8E96A4] focus:outline-none focus:border-[#9CA3AF] dark:focus:border-[#495366]"
                  />
                  <button
                    type="submit"
                    disabled={!newTaskTitle.trim() || submittingQuick}
                    className="studio-btn-primary px-2.5 py-1.5 text-xs shrink-0"
                  >
                    Add
                  </button>
                </form>
              )}

              {loadingWork && myArchNodes.length === 0 ? (
                <div className="space-y-2.5 py-2" aria-busy="true" aria-label="Loading responsibilities">
                  <div className="h-3.5 w-28 rounded bg-black/[0.06] dark:bg-white/[0.06] animate-pulse" />
                  <div className="h-7 w-full rounded bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                  <div className="h-7 w-5/6 rounded bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                </div>
              ) : workError && myWorkItems.length === 0 && myArchNodes.length === 0 ? (
                <div className="py-4 flex items-center justify-between gap-3 text-xs text-[#666E7B] dark:text-[#8A94A6]">
                  <span>Could not load assigned tasks.</span>
                  <button
                    type="button"
                    onClick={loadWorkItems}
                    className="studio-btn-ghost px-2 py-1 text-xs"
                  >
                    <RotateCw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              ) : myWorkItems.length === 0 && myArchNodes.length === 0 ? (
                <div className="py-4 space-y-3">
                  <p className="text-xs text-[#666E7B] dark:text-[#8A94A6] leading-relaxed">
                    Nothing is directly assigned to you yet. Add a task above or claim a module in Work Division.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreatingTask(true)}
                    className="studio-btn-secondary px-3 py-1.5 text-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add My First Task
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  {myWorkItems.length > 0 && (
                    <div>
                      <p className="text-[11.5px] font-medium text-[#666E7B] dark:text-[#8A94A6] mb-1.5">
                        Assigned Tasks
                      </p>
                      <ul className="space-y-1">
                        {myWorkItems.map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => onOpenWorkItem(item.id)}
                              className="group w-full flex items-center justify-between gap-2 py-1.5 px-2 -mx-2 rounded text-left hover:bg-[#F3F4F1] dark:hover:bg-[#191D24] transition-colors cursor-pointer"
                            >
                              <span className="text-xs text-[#14171C] dark:text-[#ECEFF4] truncate">
                                {item.title}
                              </span>
                              <span className="shrink-0 text-[11px] font-mono text-[#666E7B] dark:text-[#8A94A6]">
                                {item.status}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {myArchNodes.length > 0 && (
                    <div>
                      <p className="text-[11.5px] font-medium text-[#666E7B] dark:text-[#8A94A6] mb-1.5">
                        Owned Java Entities
                      </p>
                      <ul className="space-y-1">
                        {myArchNodes.map((node) => (
                          <li key={node.id}>
                            <button
                              type="button"
                              onClick={() => onOpenArchEntity(node.id)}
                              className="group w-full flex items-center justify-between gap-2 py-1.5 px-2 -mx-2 rounded text-left hover:bg-[#F3F4F1] dark:hover:bg-[#191D24] transition-colors cursor-pointer"
                            >
                              <span className="text-xs font-mono text-[#14171C] dark:text-[#ECEFF4] truncate">
                                {node.name}
                              </span>
                              <span className="shrink-0 text-[11px] text-[#666E7B] dark:text-[#8A94A6]">
                                {node.kind} · {node.status}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compact Team Roster */}
            <div className="border-t border-[#ECEEE9] dark:border-[#1E232C] pt-3.5">
              <p className="text-[11.5px] font-medium text-[#666E7B] dark:text-[#8A94A6] mb-2 tabular-nums">
                Team ({members.length}/3)
              </p>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                {members.map((m) => (
                  <div key={m.uid} className="flex items-center gap-2 text-xs">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: m.color || '#3B82F6' }}
                    />
                    <span className="font-medium text-[#14171C] dark:text-[#ECEFF4]">
                      {m.displayName}
                    </span>
                    <span className="text-[11px] text-[#666E7B] dark:text-[#8A94A6]">
                      {m.roleLabel}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Section 3: Where should I start? (Quick Studio Room Access) */}
        <section>
          <h2 className="text-xs font-medium text-[#666E7B] dark:text-[#8A94A6] mb-3">
            Studio Rooms
          </h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {ROOM_SHORTCUTS.map((room) => {
              const Icon = room.icon;
              return (
                <button
                  key={room.id}
                  type="button"
                  onClick={() => onOpenRoom(room.id)}
                  className="studio-press studio-card-hover group flex flex-col items-start justify-between gap-3 rounded-xl border border-[#E2E4DF] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 text-left hover:border-[#BFC3BB] dark:hover:border-[#394150] hover:shadow-sm cursor-pointer"
                >
                  <div className="w-full flex items-center justify-between">
                    <Icon className="w-4 h-4 text-[#666E7B] dark:text-[#8A94A6] group-hover:text-[#14171C] dark:group-hover:text-[#ECEFF4] transition-colors" />
                    <span className="text-[10px] font-mono text-[#7C8594] dark:text-[#7E8899]">
                      {room.shortcut}
                    </span>
                  </div>
                  <div className="w-full">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">
                        {room.label}
                      </span>
                      <ArrowRight className="w-3 h-3 text-[#7C8594] opacity-0 group-hover:opacity-100 studio-chevron-nudge shrink-0" />
                    </div>
                    <p className="mt-0.5 text-[11px] font-mono tabular-nums text-[#666E7B] dark:text-[#8A94A6] truncate">
                      {roomMeta[room.id]}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Owner-Only Private MCP Entry (STRICTLY NEVER RENDERED FOR TEAMMATES) */}
        {isMcpOwner && onOpenMcpConsole && (
          <section className="pt-5 border-t border-[#E2E4DF] dark:border-[#222730] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Terminal className="w-4 h-4 text-[#666E7B] dark:text-[#8A94A6] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4]">
                  Remote MCP Access
                </p>
                <p className="text-[11px] text-[#666E7B] dark:text-[#8A94A6] truncate">
                  Private endpoint tokens, staged proposals, and rollback history.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenMcpConsole}
              className="studio-btn-secondary shrink-0 px-3 py-1.5 text-xs"
            >
              Open MCP Settings
            </button>
          </section>
        )}
      </div>
    </div>
  );
};

