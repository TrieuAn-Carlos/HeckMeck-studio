import { EntityHistory } from '../ui/Activity';
import { SaveIndicator } from '../ui/SaveIndicator';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Folder,
  FolderInput,
  FolderOpen,
  GripVertical,
  PanelLeft,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedNotebookPages, setCachedNotebookPages } from '../../lib/studioCache';
import { computeTreeKeyAction, isEditableTarget, type FlatTreeRow } from '../../lib/studioNavigation';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { extractMarkdownHeadings, type WikiLinkTarget } from '../../lib/markdownMath';
import { createNotebookPage, updateNotebookPage } from '../../lib/workspaceService';
import { useDraftSync } from '../../lib/useDraftSync';
import { DraftConflictNotice } from '../ui/DraftConflictNotice';
import {
  DEFAULT_NOTEBOOK_FOLDERS,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type NotebookPage,
  type NotebookPageKind,
} from '../../types/studio';
import { CanvasPreviewEmbed } from '../CanvasPreviewEmbed';
import { FloatingTocRail, TocOutlineButton } from '../ui/FloatingTocOutline';
import { StudioContextMenu, type ContextMenuState } from '../ui/StudioContextMenu';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import {
  StudioMarkdownEditor,
  StudioMarkdownModeSwitch,
  type MarkdownEditorMode,
} from '../ui/StudioMarkdownEditor';
import { StudioResizeHandle, useResizablePanel } from '../ui/StudioResizeHandle';
import { StudioSelect } from '../ui/StudioSelect';
import { StudioTooltip } from '../ui/StudioTooltip';
import { EngineeringCalculatorDrawer } from './EngineeringCalculatorDrawer';

interface NotebookRoomProps {
  uid: string;
  canvases: CanvasMeta[];
  archNodes: ArchitectureNode[];
  onOpenCanvas: (canvasId: string) => void;
  onOpenArchEntity: (archId: string) => void;
  initialSelectedId?: string | null;
  onSelectedIdChange?: (id: string | null) => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  practiceMode?: boolean;
}

const NOTEBOOK_DRAFT_FIELDS = {
  title: { normalize: (v: string) => v.trim(), required: true },
  content: {},
};
const NOTEBOOK_DRAFT_LABELS = { title: 'Title', content: 'Content' };

const KIND_LABELS: Record<NotebookPageKind, string> = {
  note: 'Technical Note',
  algorithm: 'Algorithm',
  calculation: 'Calculation',
  adr: 'Architecture Decision',
};

export const NotebookRoom: React.FC<NotebookRoomProps> = ({
  uid,
  canvases,
  archNodes,
  onOpenCanvas,
  onOpenArchEntity,
  initialSelectedId = null,
  onSelectedIdChange,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  practiceMode = false,
}) => {
  const { toast, registerDirtyDraft } = useStudioFeedback();
  const [pages, setPages] = useState<NotebookPage[]>(() =>
    practiceMode ? getTutorialSandboxState()?.notebookPages || [] : getCachedNotebookPages()
  );

  // Lazy room-scoped Firestore subscription: bypassed completely in Practice Mode
  useEffect(() => {
    if (practiceMode) {
      setPages(getTutorialSandboxState()?.notebookPages || []);
      return subscribeTutorialSandbox((sb) => {
        setPages(sb?.notebookPages || []);
      });
    }
    const path = `workspaces/${WORKSPACE_ID}/notebookPages`;
    const unsub = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'notebookPages'), limit(100)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<NotebookPage, 'id'>) }));
        setCachedNotebookPages(next);
        setPages(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [practiceMode]);

  const activePages = useMemo(() => pages.filter((p) => !p.archived), [pages]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = activePages.find((p) => p.id === selectedId) || activePages[0] || null;

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  useEffect(() => {
    // A cold deep link may arrive before the full snapshot. A different cached first
    // document must not replace the requested ID in navigation history.
    if (selected?.id && (!selectedId || selected.id === selectedId)) onSelectedIdChange?.(selected.id);
  }, [selected?.id, selectedId, onSelectedIdChange]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const {
    width: sidebarWidth,
    isDragging: isResizingSidebar,
    startResize: startSidebarResize,
    resetWidth: resetSidebarWidth,
  } = useResizablePanel('heckmeck-notebook-sidebar-w', 264, 200, 420);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [calcOpen, setCalcOpen] = useState(false); // Hidden by default — progressive disclosure!
  const [mode, setMode] = useState<MarkdownEditorMode>('read');
  const [search, setSearch] = useState('');

  const [saving, setSaving] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});

  // Drag-and-drop state for moving pages between folders
  const [draggingPageId, setDraggingPageId] = useState<string | null>(null);
  const [dropFolder, setDropFolder] = useState<string | null>(null);

  // New page form
  const [creating, setCreating] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newFolder, setNewFolder] = useState<string>(DEFAULT_NOTEBOOK_FOLDERS[0]);
  const [newKind, setNewKind] = useState<NotebookPageKind>('note');

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);

  const wikiTargets = useMemo<WikiLinkTarget[]>(() => {
    return [
      ...archNodes.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: 'arch' as const })),
      ...canvases.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, type: 'canvas' as const })),
    ];
  }, [archNodes, canvases]);

  // Shortcuts: Cmd/Ctrl+B sidebar, F2 rename, Alt+M calculator, Escape dismiss
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'b') {
        if (inInput) return;
        e.preventDefault();
        setSidebarOpen((v) => !v);
        return;
      }
      if (e.key === 'F2' && !inInput && selected) {
        e.preventDefault();
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
        return;
      }
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setCalcOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (creating) {
          e.preventDefault();
          setCreating(false);
          setNewTitle('');
        } else if (calcOpen) {
          e.preventDefault();
          setCalcOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [creating, calcOpen, selected]);

  const commit = useCallback(
    async (page: NotebookPage, patch: Partial<NotebookPage>): Promise<boolean> => {
      setSaving(true);
      try {
        await updateNotebookPage(uid, page.id, { ...patch, rev: page.rev + 1 });
        return true;
      } catch (err) {
        toast({
          message: 'Could not save notebook page',
          description: getErrorMessage(err),
          tone: 'error',
          action: {
            label: 'Retry',
            onClick: async () => {
              await commit(page, patch);
            },
          },
        });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [uid, toast]
  );

  // Title & content: multiplayer-safe drafts (per-field merge, compare-and-set saves, local stash).
  const draft = useDraftSync<NotebookPage, 'title' | 'content'>({
    scope: 'notebookPages',
    uid,
    practiceMode,
    doc: selected,
    allDocs: pages,
    fields: NOTEBOOK_DRAFT_FIELDS,
    fieldLabels: NOTEBOOK_DRAFT_LABELS,
    noun: 'page',
    read: (p) => ({ title: p.title, content: p.content }),
    label: (p) => p.title,
    write: (id, patch, expectedRev) => updateNotebookPage(uid, id, patch, { expectedRev }),
  });
  const titleDraft = draft.values.title;
  const contentDraft = draft.values.content;

  // The page being left keeps saving in the background (useDraftSync).
  const handleSelectPage = (nextId: string) => {
    setSelectedId(nextId);
  };

  const handleMoveFolder = async (page: NotebookPage, targetFolder: string) => {
    if (page.folder === targetFolder) return;
    const prevFolder = page.folder;
    setCollapsedFolders((p) => ({ ...p, [targetFolder]: false }));
    const ok = await commit(page, { folder: targetFolder });
    if (ok) {
      toast({
        message: `Moved "${page.title}" to ${targetFolder}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...page, rev: page.rev + 1 }, { folder: prevFolder });
          },
        },
      });
    }
  };

  const handleArchiveSelected = async (page: NotebookPage) => {
    const ok = await commit(page, { archived: true });
    if (ok) {
      toast({
        message: `Archived "${page.title}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...page, rev: page.rev + 1 }, { archived: false });
            setSelectedId(page.id);
          },
        },
      });
    }
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    try {
      const id = await createNotebookPage(uid, {
        folder: newFolder.trim() || 'Design Discussions',
        title: trimmed,
        kind: newKind,
        content: new FormData(e.currentTarget).has('outline')
          ? newKind === 'adr'
            ? '## Decision and rationale\n\n## Alternatives considered\n\n## Consequences\n'
            : '## Agreed today\n\n## Open questions\n\n## Next steps and owners\n'
          : '',
        embeddedCanvasIds: [],
        linkedArchIds: [],
      });
      setNewTitle('');
      setCreating(false);
      setSelectedId(id);
      setMode('split');
      toast({ message: `Created "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create notebook page',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

  const lowerSearch = search.trim().toLowerCase();

  const allFolderNames = useMemo(() => {
    const set = new Set<string>(DEFAULT_NOTEBOOK_FOLDERS);
    activePages.forEach((p) => {
      if (p.folder) set.add(p.folder);
    });
    return Array.from(set);
  }, [activePages]);

  const pagesByFolder = useMemo(() => {
    const map = new Map<string, NotebookPage[]>();
    allFolderNames.forEach((f) => map.set(f, []));
    activePages.forEach((p) => {
      if (
        lowerSearch &&
        !p.title.toLowerCase().includes(lowerSearch) &&
        !p.content.toLowerCase().includes(lowerSearch)
      ) {
        return;
      }
      const list = map.get(p.folder) || [];
      list.push(p);
      map.set(p.folder, list);
    });
    return Array.from(map.entries());
  }, [activePages, allFolderNames, lowerSearch]);

  const headings = useMemo(() => extractMarkdownHeadings(contentDraft), [contentDraft]);

  const handleInsertFromCalc = async (snippet: string) => {
    if (!selected) return;
    draft.set('content', `${contentDraft}${snippet}`);
    if (await draft.flush()) {
      toast({ message: `Inserted formula into "${selected.title}"`, tone: 'success' });
    }
  };

  const visiblePageRows = useMemo<FlatTreeRow[]>(() => {
    const out: FlatTreeRow[] = [];
    for (const [folder, list] of pagesByFolder) {
      const isClosed = collapsedFolders[folder] && !lowerSearch;
      if (isClosed) continue;
      for (const p of list) {
        out.push({ id: p.id });
      }
    }
    return out;
  }, [pagesByFolder, collapsedFolders, lowerSearch]);

  const handleSidebarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || isEditableTarget(e.target)) return;
    if (e.key === 'F2' && selected) {
      e.preventDefault();
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
      return;
    }
    const action = computeTreeKeyAction(visiblePageRows, selected?.id || null, e.key);
    if (action.type === 'select') {
      e.preventDefault();
      handleSelectPage(action.id);
    }
  };

  const openFolderContextMenu = (e: React.MouseEvent, folder: string, isClosed: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'label', id: 'hdr', label: folder },
        {
          id: 'new-in-folder',
          label: 'New Page Here',
          icon: <Plus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setNewFolder(folder);
            setCreating(true);
            setCollapsedFolders((p) => ({ ...p, [folder]: false }));
          },
        },
        {
          id: 'toggle-folder',
          label: isClosed ? 'Expand Folder' : 'Collapse Folder',
          icon: isClosed ? <FolderOpen className="w-3.5 h-3.5" /> : <Folder className="w-3.5 h-3.5" />,
          onSelect: () => setCollapsedFolders((p) => ({ ...p, [folder]: !p[folder] })),
        },
      ],
    });
  };

  const openPageContextMenu = (e: React.MouseEvent, page: NotebookPage) => {
    e.preventDefault();
    e.stopPropagation();
    const otherFolders = allFolderNames.filter((f) => f !== page.folder);
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'label', id: 'hdr', label: page.title },
        {
          id: 'rename',
          label: 'Rename',
          shortcut: 'F2',
          icon: <Edit3 className="w-3.5 h-3.5" />,
          onSelect: () => {
            handleSelectPage(page.id);
            window.requestAnimationFrame(() => {
              titleInputRef.current?.focus();
              titleInputRef.current?.select();
            });
          },
        },
        ...(otherFolders.length > 0
          ? [
              { type: 'separator' as const, id: 'sep-move' },
              { type: 'label' as const, id: 'lbl-move', label: 'Move to Folder' },
              ...otherFolders.slice(0, 5).map((f) => ({
                id: `move-${f}`,
                label: f,
                icon: <FolderInput className="w-3.5 h-3.5" />,
                onSelect: () => void handleMoveFolder(page, f),
              })),
            ]
          : []),
        { type: 'separator', id: 'sep-danger' },
        {
          id: 'archive',
          label: 'Archive to Trash',
          danger: true,
          icon: <Archive className="w-3.5 h-3.5" />,
          onSelect: () => void handleArchiveSelected(page),
        },
      ],
    });
  };

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible & Resizable Notebook Folder Tree */}
      {sidebarOpen && (
        <>
        <aside
          style={{ width: `${sidebarWidth}px` }}
          className="studio-drawer-left-in shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col"
        >
          <div className="px-3.5 py-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Engineering Notebook
            </span>
            <StudioTooltip label="New notebook page" side="right">
              <button
                type="button"
                data-tour="notebook-add-btn"
                aria-label="New notebook page"
                onClick={() => setCreating((v) => !v)}
                className="studio-press p-1 text-[#5B6370] hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
          </div>

          <div className="px-2.5 py-2 border-b border-[#DFE1DC] dark:border-[#252A34]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#5B6370] pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter pages…"
                className="w-full pl-8 pr-7 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-[#9CA3AF] dark:focus:border-[#495366]"
              />
              {search && (
                <button
                  type="button"
                  aria-label="Clear filter"
                  onClick={() => setSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7C8594] hover:text-[#14171C] dark:hover:text-white cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {creating && (
            <form
              data-tour="notebook-create-form"
              onSubmit={handleCreate}
              className="studio-popover-in p-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] space-y-1.5"
            >
              <input
                autoFocus
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Page title…"
                maxLength={140}
                className="w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
              />
              <StudioSelect
                value={newFolder}
                onChange={(val) => setNewFolder(val)}
                size="xs"
                ariaLabel="Notebook folder"
                options={allFolderNames.map((f) => ({ value: f, label: f }))}
              />
              {(newKind === 'note' || newKind === 'adr') && (
                <label key={newKind} className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input type="checkbox" name="outline" />
                  {newKind === 'adr' ? 'Decision outline' : 'Meeting outline'}
                </label>
              )}
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <StudioSelect<NotebookPageKind>
                    value={newKind}
                    onChange={(val) => setNewKind(val)}
                    size="xs"
                    ariaLabel="Notebook page kind"
                    options={(Object.keys(KIND_LABELS) as NotebookPageKind[]).map((k) => ({
                      value: k,
                      label: KIND_LABELS[k],
                    }))}
                  />
                </div>
                <button
                  type="submit"
                  className="studio-btn-primary px-2.5 py-1 text-xs"
                >
                  Create Page
                </button>
              </div>
            </form>
          )}

          <div
            tabIndex={0}
            role="tree"
            aria-label="Notebook folders and pages"
            onKeyDown={handleSidebarKeyDown}
            className="flex-1 overflow-y-auto p-2 space-y-1.5 focus:outline-none"
          >
            {pagesByFolder.map(([folder, list]) => {
              const isClosed = collapsedFolders[folder] && !lowerSearch;
              const draggingPage = draggingPageId
                ? activePages.find((p) => p.id === draggingPageId)
                : null;
              const canDropHere = Boolean(draggingPage && draggingPage.folder !== folder);
              const isDropTarget = dropFolder === folder && canDropHere;

              return (
                <div
                  key={folder}
                  onDragOver={(e) => {
                    if (!canDropHere) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropFolder !== folder) setDropFolder(folder);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropFolder((cur) => (cur === folder ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropFolder(null);
                    const id = e.dataTransfer.getData('text/plain') || draggingPageId;
                    setDraggingPageId(null);
                    const page = activePages.find((p) => p.id === id);
                    if (page && page.folder !== folder) {
                      void handleMoveFolder(page, folder);
                    }
                  }}
                  className={`rounded-md p-1 transition-colors ${
                    isDropTarget
                      ? 'ring-1 ring-blue-500/70 bg-blue-500/8'
                      : draggingPage && canDropHere
                      ? 'bg-[#F6F6F4]/60 dark:bg-[#0D0F12]/40'
                      : ''
                  }`}
                >
                  <button
                    type="button"
                    onContextMenu={(e) => openFolderContextMenu(e, folder, isClosed)}
                    onClick={() => setCollapsedFolders((p) => ({ ...p, [folder]: !p[folder] }))}
                    className="w-full flex items-center gap-1.5 px-1.5 py-1 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                  >
                    {isClosed ? <Folder className="w-3.5 h-3.5 shrink-0" /> : <FolderOpen className="w-3.5 h-3.5 shrink-0" />}
                    <span className="truncate">{folder}</span>
                    {isDropTarget ? (
                      <span className="ml-auto text-[10px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                        Drop here
                      </span>
                    ) : (
                      <span className="ml-auto font-mono text-[10px] opacity-60 tabular-nums shrink-0">
                        {list.length}
                      </span>
                    )}
                  </button>
                  {!isClosed && (
                    <div className="pl-2 space-y-0.5 mt-0.5">
                      {list.map((page) => {
                        const isDragging = draggingPageId === page.id;
                        return (
                          <div
                            key={page.id}
                            draggable
                            onDragStart={(e) => {
                              e.dataTransfer.setData('text/plain', page.id);
                              e.dataTransfer.effectAllowed = 'move';
                              setDraggingPageId(page.id);
                            }}
                            onDragEnd={() => {
                              setDraggingPageId(null);
                              setDropFolder(null);
                            }}
                            onContextMenu={(e) => openPageContextMenu(e, page)}
                            onClick={() => handleSelectPage(page.id)}
                            className={`group flex items-center gap-1.5 px-1.5 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                              isDragging
                                ? 'opacity-45'
                                : selected?.id === page.id
                                ? 'bg-[#EFEFED] dark:bg-[#1E232C] text-[#14171C] dark:text-[#F2F4F8] font-medium'
                                : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#F3F3F0] dark:hover:bg-[#191D24]'
                            }`}
                          >
                            <GripVertical
                              className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-45 cursor-grab active:cursor-grabbing transition-opacity"
                              aria-hidden="true"
                            />
                            <span className="truncate flex-1">{page.title}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
            {lowerSearch && pagesByFolder.every(([, list]) => list.length === 0) && (
              <div className="p-4 text-center space-y-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                <p>No matching notebook pages.</p>
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="studio-btn-ghost px-2.5 py-1 text-xs"
                >
                  Clear filter
                </button>
              </div>
            )}
          </div>
        </aside>
        <StudioResizeHandle
          edge="right"
          isDragging={isResizingSidebar}
          onPointerDown={(e) => startSidebarResize(e, 'right')}
          onDoubleClick={resetSidebarWidth}
          ariaLabel="Resize Engineering Notebook sidebar"
        />
        </>
      )}

      {/* Calm Focused Writing Surface */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-4 sm:px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white/90 dark:bg-[#13161B]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <StudioTooltip label={sidebarOpen ? 'Hide folders' : 'Show folders'} shortcut="Mod+B" side="bottom">
              <button
                type="button"
                aria-label="Toggle folders"
                onClick={() => setSidebarOpen((v) => !v)}
                className="studio-press p-1.5 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            </StudioTooltip>
            {(onGoBack || onGoForward) && (
              <div className="hidden sm:inline-flex items-center gap-0.5 pr-1">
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
            {selected && <div data-tour="notebook-mode-switch"><StudioMarkdownModeSwitch mode={mode} onChange={setMode} /></div>}
            {selected && (
              <div className="hidden lg:flex items-center gap-1.5 pl-2 text-xs text-[#6B7280] dark:text-[#8A94A6] min-w-0 truncate">
                <span className="truncate max-w-[140px]">{selected.folder}</span>
                <span className="opacity-50">/</span>
                <span className="truncate font-medium text-[#14171C] dark:text-[#ECEFF4] max-w-[200px]">
                  {selected.title}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            {selected && <SaveIndicator saving={saving || draft.isSaving} dirty={draft.hasUnsavedWork}
              conflict={Object.keys(draft.conflicts).length > 0} practice={practiceMode} />}
            {selected && (
              <TocOutlineButton
                headings={headings}
                scrollContainerRef={scrollContainerRef}
                alwaysVisible={mode === 'split'}
              />
            )}
            <StudioTooltip label="Math & Probability Calculator" shortcut="Alt+M" side="bottom">
              <button
                type="button"
                onClick={() => setCalcOpen((v) => !v)}
                className={
                  calcOpen
                    ? 'studio-btn-primary px-2.5 py-1 text-xs'
                    : 'studio-btn-secondary px-2.5 py-1 text-xs'
                }
              >
                <Calculator className="w-3.5 h-3.5" />
                Math Calculator
              </button>
            </StudioTooltip>
            {selected && <EntityHistory id={selected.id} />}
            {selected && (
              <StudioTooltip label="Archive page to Trash" side="bottom">
                <button
                  type="button"
                  aria-label="Archive notebook page"
                  onClick={() => handleArchiveSelected(selected)}
                  className="studio-btn-danger-ghost p-1.5"
                >
                  <Archive className="w-3.5 h-3.5" />
                </button>
              </StudioTooltip>
            )}
          </div>
        </header>

        {!selected ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[#5B6370] dark:text-[#8E98A8]">
            <p>
              {activePages.length === 0
                ? 'Capture architecture decisions, algorithms, and probability derivations.'
                : 'Select a notebook page from the sidebar.'}
            </p>
            {activePages.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setSidebarOpen(true);
                  setCreating(true);
                }}
                className="studio-btn-primary px-3.5 py-2 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Page
              </button>
            )}
          </div>
        ) : (
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-6 sm:px-10 py-8">
            <div
              className={`mx-auto flex items-start gap-8 ${
                mode === 'split'
                  ? 'max-w-6xl'
                  : headings.length >= 2 && mode === 'read'
                  ? 'max-w-5xl'
                  : 'max-w-3xl'
              }`}
            >
              <article className="flex-1 min-w-0 space-y-7">
                <div className="space-y-3 pb-5 border-b border-[#DFE1DC] dark:border-[#252A34]">
                  <input
                    ref={titleInputRef}
                    type="text"
                    value={titleDraft}
                    onChange={(e) => draft.set('title', e.target.value)}
                    onBlur={() => void draft.flush()}
                    maxLength={140}
                    className="w-full text-2xl font-semibold tracking-tight bg-transparent text-[#14171C] dark:text-[#ECEFF4] focus:outline-none"
                  />
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                    <div className="flex items-center gap-1.5">
                      <span>Folder</span>
                      <div className="w-[186px]">
                        <StudioSelect
                          value={selected.folder}
                          onChange={(val) => void handleMoveFolder(selected, val)}
                          size="xs"
                          ariaLabel="Move page to folder"
                          options={allFolderNames.map((f) => ({ value: f, label: f }))}
                        />
                      </div>
                    </div>
                    <span aria-hidden="true">·</span>
                    <div className="flex items-center gap-1.5">
                      <span>Type</span>
                      <div className="w-[172px]">
                        <StudioSelect<NotebookPageKind>
                          value={selected.kind}
                          onChange={(val) => void commit(selected, { kind: val })}
                          size="xs"
                          ariaLabel="Page kind"
                          options={(Object.keys(KIND_LABELS) as NotebookPageKind[]).map((k) => ({
                            value: k,
                            label: KIND_LABELS[k],
                          }))}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Shared Markdown Studio Editor */}
                <DraftConflictNotice
                  conflicts={draft.conflicts}
                  labels={NOTEBOOK_DRAFT_LABELS}
                  mine={draft.values}
                  onResolve={draft.resolve}
                />
                <StudioMarkdownEditor
                  value={contentDraft}
                  onChange={(next) => draft.set('content', next)}
                  onCommit={(next) => {
                    draft.set('content', next);
                    void draft.flush();
                  }}
                  mode={mode}
                  onModeChange={setMode}
                  wikiTargets={wikiTargets}
                  onOpenArchEntity={onOpenArchEntity}
                  onOpenCanvas={onOpenCanvas}
                  maxLength={25000}
                  placeholder="Write in Markdown — type / for commands, [[ to link classes or canvases, $inline$ and $$block$$ for LaTeX math…"
                  emptyHint="Empty page — switch to Write or Split to document algorithms, decisions, or math derivations."
                />

                {/* Embedded Live Canvas Previews */}
                <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      Embedded Diagrams
                    </h3>
                    <div className="w-[196px]">
                      <StudioSelect
                        value=""
                        placeholder="+ Embed canvas…"
                        size="xs"
                        ariaLabel="Embed design canvas"
                        onChange={(val) => {
                          if (!val || selected.embeddedCanvasIds.includes(val)) return;
                          void commit(selected, {
                            embeddedCanvasIds: [...selected.embeddedCanvasIds, val],
                          });
                        }}
                        options={canvases
                          .filter((c) => !c.archived && !selected.embeddedCanvasIds.includes(c.id))
                          .map((c) => ({ value: c.id, label: c.name, badge: c.folder }))}
                      />
                    </div>
                  </div>

                  {selected.embeddedCanvasIds.map((cid) => {
                    const cvs = canvasMap.get(cid);
                    if (!cvs || cvs.archived) return null;
                    return (
                      <CanvasPreviewEmbed
                        key={cid}
                        canvas={cvs}
                        archMap={archMap}
                        onOpenCanvas={onOpenCanvas}
                        onRemove={() =>
                          void commit(selected, {
                            embeddedCanvasIds: selected.embeddedCanvasIds.filter((id) => id !== cid),
                          })
                        }
                      />
                    );
                  })}
                </section>

                {/* Linked Architecture Entities */}
                <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      Linked Architecture Entities
                    </h3>
                    <div className="w-[196px]">
                      <StudioSelect
                        value=""
                        placeholder="+ Link entity…"
                        size="xs"
                        ariaLabel="Link architecture entity"
                        onChange={(val) => {
                          if (!val || selected.linkedArchIds.includes(val)) return;
                          void commit(selected, {
                            linkedArchIds: [...selected.linkedArchIds, val],
                          });
                        }}
                        options={archNodes
                          .filter((a) => !a.archived && !selected.linkedArchIds.includes(a.id))
                          .map((a) => ({ value: a.id, label: a.name, badge: a.kind }))}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 text-xs">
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
                              void commit(selected, {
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
                </section>
              </article>

              {/* Floating Table-of-Contents Outline Rail (visible in Read mode on xl+ screens) */}
              {mode === 'read' && (
                <FloatingTocRail headings={headings} scrollContainerRef={scrollContainerRef} />
              )}
            </div>
          </div>
        )}
      </main>

      {/* Progressive-Disclosure Calculator Drawer (closed by default) */}
      <EngineeringCalculatorDrawer
        open={calcOpen}
        onClose={() => setCalcOpen(false)}
        onInsertSnippet={handleInsertFromCalc}
      />

      <StudioContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
};
