import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  Calculator,
  Folder,
  FolderOpen,
  GripVertical,
  PanelLeft,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedNotebookPages, setCachedNotebookPages } from '../../lib/studioCache';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { extractMarkdownHeadings, type WikiLinkTarget } from '../../lib/markdownMath';
import { createNotebookPage, updateNotebookPage } from '../../lib/workspaceService';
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
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import {
  StudioMarkdownEditor,
  StudioMarkdownModeSwitch,
  type MarkdownEditorMode,
} from '../ui/StudioMarkdownEditor';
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
  practiceMode?: boolean;
}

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
    if (selected?.id) onSelectedIdChange?.(selected.id);
  }, [selected?.id, onSelectedIdChange]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [calcOpen, setCalcOpen] = useState(false); // Hidden by default — progressive disclosure!
  const [mode, setMode] = useState<MarkdownEditorMode>('read');
  const [search, setSearch] = useState('');

  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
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

  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);

  const wikiTargets = useMemo<WikiLinkTarget[]>(() => {
    return [
      ...archNodes.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: 'arch' as const })),
      ...canvases.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, type: 'canvas' as const })),
    ];
  }, [archNodes, canvases]);

  useEffect(() => {
    if (selected) {
      setTitleDraft(selected.title);
      setContentDraft(selected.content);
    }
  }, [selected?.id, selected?.rev]);

  // Alt+M shortcut toggles on-demand Calculator drawer; Escape closes creation form or calculator
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
  }, [creating, calcOpen]);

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

  const isDirty = Boolean(
    selected && (contentDraft !== selected.content || titleDraft.trim() !== selected.title)
  );

  // Quiet debounced autosave while typing
  useEffect(() => {
    if (!selected || contentDraft === selected.content) return;
    const timer = window.setTimeout(() => {
      void commit(selected, { content: contentDraft });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [contentDraft, selected, commit]);

  // Register dirty draft flush handler so room switching or tab close never loses recent typing
  const flushDraftRef = useRef<() => Promise<void>>(async () => {});
  flushDraftRef.current = async () => {
    if (!selected) return;
    const patch: Partial<NotebookPage> = {};
    if (titleDraft.trim() && titleDraft.trim() !== selected.title) {
      patch.title = titleDraft.trim();
    }
    if (contentDraft !== selected.content) {
      patch.content = contentDraft;
    }
    if (Object.keys(patch).length > 0) {
      await commit(selected, patch);
    }
  };

  useEffect(() => {
    if (!isDirty) return;
    return registerDirtyDraft('notebook-draft', () => flushDraftRef.current());
  }, [isDirty, registerDirtyDraft]);

  const handleSelectPage = (nextId: string) => {
    if (selected && selected.id !== nextId) {
      const patch: Partial<NotebookPage> = {};
      if (titleDraft.trim() && titleDraft.trim() !== selected.title) {
        patch.title = titleDraft.trim();
      }
      if (contentDraft !== selected.content) {
        patch.content = contentDraft;
      }
      if (Object.keys(patch).length > 0) {
        void commit(selected, patch);
      }
    }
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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    try {
      const id = await createNotebookPage(uid, {
        folder: newFolder.trim() || 'Design Discussions',
        title: trimmed,
        kind: newKind,
        content: '',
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
  const saveLabel = saving ? 'Saving…' : isDirty ? 'Unsaved' : 'Saved';

  const handleInsertFromCalc = async (snippet: string) => {
    if (!selected) return;
    const next = `${contentDraft}${snippet}`;
    setContentDraft(next);
    const ok = await commit(selected, { content: next });
    if (ok) {
      toast({ message: `Inserted formula into "${selected.title}"`, tone: 'success' });
    }
  };

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible Notebook Folder Tree with Search & Drag-and-Drop */}
      {sidebarOpen && (
        <aside className="studio-drawer-left-in w-[264px] shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col">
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

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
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
      )}

      {/* Calm Focused Writing Surface */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <StudioTooltip label={sidebarOpen ? 'Hide folders' : 'Show folders'} side="bottom">
              <button
                type="button"
                aria-label="Toggle folders"
                onClick={() => setSidebarOpen((v) => !v)}
                className="studio-press p-1.5 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
              >
                <PanelLeft className="w-4 h-4" />
              </button>
            </StudioTooltip>
            {selected && <StudioMarkdownModeSwitch mode={mode} onChange={setMode} />}
          </div>

          <div className="flex items-center gap-2.5 text-xs">
            <span className="text-[#5B6370] dark:text-[#8E98A8]">{saveLabel}</span>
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
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => {
                      if (titleDraft.trim() && titleDraft.trim() !== selected.title) {
                        void commit(selected, { title: titleDraft.trim() });
                      }
                    }}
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
                <StudioMarkdownEditor
                  value={contentDraft}
                  onChange={setContentDraft}
                  onCommit={(next) => {
                    if (next !== selected.content) {
                      void commit(selected, { content: next });
                    }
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
    </div>
  );
};
