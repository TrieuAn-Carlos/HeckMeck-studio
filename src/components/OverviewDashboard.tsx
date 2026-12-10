import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Boxes,
  Compass,
  FolderKanban,
  GraduationCap,
  PenTool,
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
import { fetchWorkItemsCacheFirst } from '../lib/workspaceService';
import type { UserResumeState } from '../lib/userSessionPrefs';
import type {
  ArchitectureNode,
  CanvasMeta,
  StudioRoom,
  WorkItem,
  Workspace,
  WorkspaceMember,
} from '../types/studio';

interface OverviewDashboardProps {
  uid: string;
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
  uid,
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
  // Reuse warm cache first; fetch work items once on-demand without adding a duplicate live listener
  const [workItems, setWorkItems] = useState<WorkItem[]>(() => getCachedWorkItems());
  const [loadingWork, setLoadingWork] = useState<boolean>(() => getCachedWorkItems().length === 0);
  const [workError, setWorkError] = useState(false);

  const loadWorkItems = useCallback(() => {
    setLoadingWork(true);
    setWorkError(false);
    fetchWorkItemsCacheFirst()
      .then((items) => {
        if (items.length > 0) {
          setCachedWorkItems(items);
          setWorkItems(items);
        }
        setLoadingWork(false);
      })
      .catch(() => {
        setWorkError(true);
        setLoadingWork(false);
      });
  }, []);

  useEffect(() => {
    if (getCachedWorkItems().length > 0) {
      setLoadingWork(false);
      return;
    }
    let alive = true;
    setLoadingWork(true);
    fetchWorkItemsCacheFirst()
      .then((items) => {
        if (!alive) return;
        if (items.length > 0) {
          setCachedWorkItems(items);
          setWorkItems(items);
        }
        setLoadingWork(false);
      })
      .catch(() => {
        if (!alive) return;
        setWorkError(true);
        setLoadingWork(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const currentMember = useMemo(
    () => members.find((m) => m.uid === uid) || null,
    [members, uid]
  );

  const memberMap = useMemo(
    () => new Map(members.map((m) => [m.uid, m])),
    [members]
  );

  const activeCanvasCount = useMemo(
    () => canvases.filter((c) => !c.archived).length,
    [canvases]
  );

  const activeArchCount = useMemo(
    () => archNodes.filter((a) => !a.archived).length,
    [archNodes]
  );

  const openWorkCount = useMemo(
    () => workItems.filter((w) => !w.archived && w.status !== 'done').length,
    [workItems]
  );

  const cachedGameDocsCount = useMemo(
    () => getCachedGameDocs().filter((d) => !d.archived).length,
    []
  );

  const cachedNotebookCount = useMemo(
    () => getCachedNotebookPages().filter((p) => !p.archived).length,
    []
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

  return (
    <div className="h-full w-full overflow-y-auto bg-[#F6F6F4] dark:bg-[#0D0F12] text-[#14171C] dark:text-[#ECEFF4]">
      <div className="mx-auto max-w-5xl px-6 py-8 md:px-10 md:py-10 space-y-8">
        {/* Clean Header */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#DFE1DC] dark:border-[#222730] pb-6">
          <div>
            <p className="text-xs font-medium text-[#5B6370] dark:text-[#8E98A8]">
              {workspace.title}
            </p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[#14171C] dark:text-[#F2F4F7]">
              {currentMember ? `Welcome back, ${currentMember.displayName}` : 'Studio Overview'}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onOpenCommandPalette && (
              <button
                type="button"
                onClick={onOpenCommandPalette}
                className="studio-press inline-flex items-center gap-2 rounded-md border border-[#D4D7D0] dark:border-[#2A303B] bg-white dark:bg-[#13161B] px-3 py-2 text-xs text-[#5B6370] dark:text-[#8E98A8] hover:border-blue-500/60 hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
              >
                <Search className="w-3.5 h-3.5" />
                <span>Quick Jump</span>
                <kbd className="font-mono text-[10px] text-[#7C8594]">⌘K</kbd>
              </button>
            )}
            {resumeSummary && (
              <button
                type="button"
                onClick={onResumeLast}
                className="studio-press group inline-flex items-center gap-2 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 transition-colors cursor-pointer"
              >
                <span>
                  Continue: {resumeSummary.docLabel || resumeSummary.roomLabel}
                </span>
                <ArrowRight className="w-3.5 h-3.5 studio-chevron-nudge" />
              </button>
            )}
            <button
              type="button"
              onClick={onStartTutorial}
              className="studio-press inline-flex items-center gap-2 rounded-md border border-[#D4D7D0] dark:border-[#2A303B] bg-white dark:bg-[#13161B] px-3.5 py-2 text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] hover:border-blue-500/60 transition-colors cursor-pointer"
            >
              <GraduationCap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>{tutorialDone ? 'Thực hành lại (Tiếng Việt)' : 'Hướng dẫn thực hành (Tiếng Việt)'}</span>
            </button>
          </div>
        </header>

        {/* Main Navigation Grid: 1) Where did I leave off?  2) What am I responsible for? */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Column 1: Recent Canvases (Where did I leave off?) */}
          <section className="lg:col-span-7 rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-baseline gap-2">
                <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#F2F4F7]">
                  Recent Canvases
                </h2>
                <span className="text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8]">
                  {activeCanvasCount}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onOpenRoom('canvas')}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Open Canvas
              </button>
            </div>

            {recentCanvases.length === 0 ? (
              <div className="py-8 text-center">
                <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] mb-3">
                  No canvases yet. Start by opening the Design Canvas or running the practice tutorial.
                </p>
                <button
                  type="button"
                  onClick={() => onOpenRoom('canvas')}
                  className="studio-press inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
                >
                  <PenTool className="w-3.5 h-3.5" />
                  New Canvas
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
                        onMouseEnter={() => prefetchCanvasData(canvas.id)}
                        onClick={() => onOpenCanvas(canvas.id)}
                        className="group w-full flex items-center justify-between gap-3 py-2.5 px-2 -mx-2 rounded-md text-left hover:bg-[#F3F4F1] dark:hover:bg-[#191D24] transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">
                              {canvas.name}
                            </span>
                            {isLast && (
                              <span className="text-[10.5px] font-mono text-blue-600 dark:text-blue-400">
                                last open
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] truncate">
                            {canvas.folder}
                            {editor ? ` · ${editor.displayName}` : ''}
                          </p>
                        </div>
                        <span className="shrink-0 inline-flex items-center gap-1.5 text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8]">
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
          <section className="lg:col-span-5 rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-5 flex flex-col justify-between gap-5">
            <div>
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-sm font-semibold text-[#14171C] dark:text-[#F2F4F7]">
                  My Responsibilities
                </h2>
                <button
                  type="button"
                  onClick={() => onOpenRoom('work')}
                  className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Work Division
                </button>
              </div>

              {loadingWork && myArchNodes.length === 0 ? (
                <div className="space-y-2.5 py-2" aria-busy="true" aria-label="Loading responsibilities">
                  <div className="h-3.5 w-28 rounded bg-black/[0.06] dark:bg-white/[0.06] animate-pulse" />
                  <div className="h-7 w-full rounded bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                  <div className="h-7 w-5/6 rounded bg-black/[0.04] dark:bg-white/[0.04] animate-pulse" />
                </div>
              ) : workError && myWorkItems.length === 0 && myArchNodes.length === 0 ? (
                <div className="py-4 flex items-center justify-between gap-3 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  <span>Could not load assigned tasks.</span>
                  <button
                    type="button"
                    onClick={loadWorkItems}
                    className="studio-press inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    <RotateCw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              ) : myWorkItems.length === 0 && myArchNodes.length === 0 ? (
                <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] py-4">
                  Nothing is directly assigned to you yet. Open Work Division or Java Architecture to claim a module.
                </p>
              ) : (
                <div className="space-y-4">
                  {myWorkItems.length > 0 && (
                    <div>
                      <p className="text-[11.5px] font-medium text-[#5B6370] dark:text-[#8E98A8] mb-1.5">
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
                              <span className="shrink-0 text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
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
                      <p className="text-[11.5px] font-medium text-[#5B6370] dark:text-[#8E98A8] mb-1.5">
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
                              <span className="shrink-0 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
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
              <p className="text-[11.5px] font-medium text-[#5B6370] dark:text-[#8E98A8] mb-2 tabular-nums">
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
                    <span className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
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
          <h2 className="text-xs font-semibold text-[#5B6370] dark:text-[#8E98A8] mb-3">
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
                  className="studio-press studio-card-hover group flex flex-col items-start justify-between gap-3 rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] p-4 text-left hover:border-blue-500/60 hover:shadow-sm cursor-pointer"
                >
                  <div className="w-full flex items-center justify-between">
                    <Icon className="w-4 h-4 text-blue-600 dark:text-blue-400" />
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
                    <p className="mt-0.5 text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8] truncate">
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
          <section className="rounded-lg border border-[#DFE1DC] dark:border-[#222730] bg-white dark:bg-[#13161B] px-4 py-3 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#14171C] dark:text-[#ECEFF4]">
                  Owner MCP Console
                </p>
                <p className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] truncate">
                  Private remote MCP access, staged AI proposals, and audit rollback.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenMcpConsole}
              className="studio-press shrink-0 rounded-md border border-[#D4D7D0] dark:border-[#2A303B] px-3 py-1.5 text-xs font-medium hover:border-blue-500/60 transition-colors cursor-pointer"
            >
              Open Console
            </button>
          </section>
        )}
      </div>
    </div>
  );
};

