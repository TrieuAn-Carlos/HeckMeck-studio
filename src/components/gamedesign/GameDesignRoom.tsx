import { EntityHistory } from '../ui/Activity';
import { SaveIndicator } from '../ui/SaveIndicator';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Edit3,
  FolderInput,
  GripVertical,
  Image as ImageIcon,
  PanelLeft,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { getCachedGameDocs, setCachedGameDocs } from '../../lib/studioCache';
import { computeTreeKeyAction, isEditableTarget, type FlatTreeRow } from '../../lib/studioNavigation';
import { getTutorialSandboxState, subscribeTutorialSandbox } from '../../lib/tutorialSandboxStore';
import { extractMarkdownHeadings, type WikiLinkTarget } from '../../lib/markdownMath';
import { createGameDesignDoc, updateGameDesignDoc } from '../../lib/workspaceService';
import { useDraftSync } from '../../lib/useDraftSync';
import { DraftConflictNotice } from '../ui/DraftConflictNotice';
import {
  GAME_DESIGN_CATEGORIES,
  WORKSPACE_ID,
  type ArchitectureNode,
  type CanvasMeta,
  type DecisionStatus,
  type GameDesignCategory,
  type GameDesignDoc,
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

interface GameDesignRoomProps {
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

const GDD_DRAFT_FIELDS = {
  title: { normalize: (v: string) => v.trim(), required: true },
  content: {},
};
const GDD_DRAFT_LABELS = { title: 'Title', content: 'Content' };

const DECISION_OPTIONS: { id: DecisionStatus; label: string; tone: string }[] = [
  { id: 'unverified-draft', label: 'Unverified Draft', tone: 'text-amber-600 dark:text-amber-400' },
  { id: 'in-review', label: 'In Review', tone: 'text-blue-600 dark:text-blue-400' },
  { id: 'confirmed', label: 'Confirmed Decision', tone: 'text-emerald-600 dark:text-emerald-400' },
];

const CATEGORY_LABEL_MAP: Record<GameDesignCategory, string> = Object.fromEntries(
  GAME_DESIGN_CATEGORIES.map((c) => [c.id, c.label])
) as Record<GameDesignCategory, string>;

export const GameDesignRoom: React.FC<GameDesignRoomProps> = ({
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
  const [docs, setDocs] = useState<GameDesignDoc[]>(() =>
    practiceMode ? getTutorialSandboxState()?.gameDocs || [] : getCachedGameDocs()
  );

  // Lazy room-scoped Firestore subscription: bypassed completely in Practice Mode
  useEffect(() => {
    if (practiceMode) {
      setDocs(getTutorialSandboxState()?.gameDocs || []);
      return subscribeTutorialSandbox((sb) => {
        setDocs(sb?.gameDocs || []);
      });
    }
    const path = `workspaces/${WORKSPACE_ID}/gameDesignDocs`;
    const unsub = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'gameDesignDocs'), limit(100)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<GameDesignDoc, 'id'>) }));
        setCachedGameDocs(next);
        setDocs(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path)
    );
    return unsub;
  }, [practiceMode]);

  const activeDocs = useMemo(() => docs.filter((d) => !d.archived), [docs]);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const selected = activeDocs.find((d) => d.id === selectedId) || activeDocs[0] || null;

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialSelectedId]);

  useEffect(() => {
    // A cold deep link may arrive before the full snapshot. A different cached first
    // document must not replace the requested ID in navigation history.
    if (selected?.id && (!selectedId || selected.id === selectedId)) onSelectedIdChange?.(selected.id);
  }, [selected?.id, selectedId, onSelectedIdChange]);

  const [outlineOpen, setOutlineOpen] = useState(true);
  const {
    width: sidebarWidth,
    isDragging: isResizingSidebar,
    startResize: startSidebarResize,
    resetWidth: resetSidebarWidth,
  } = useResizablePanel('heckmeck-gdd-sidebar-w', 264, 200, 420);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [mode, setMode] = useState<MarkdownEditorMode>('read');
  const [search, setSearch] = useState('');
  const [newImgUrl, setNewImgUrl] = useState('');
  const [addingCat, setAddingCat] = useState<GameDesignCategory | null>(null);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [brokenUrls, setBrokenUrls] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  // Drag-and-drop state for moving specs across categories
  const [draggingDocId, setDraggingDocId] = useState<string | null>(null);
  const [dropCategory, setDropCategory] = useState<GameDesignCategory | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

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
        setOutlineOpen((v) => !v);
        return;
      }
      if (e.key === 'F2' && !inInput && selected) {
        e.preventDefault();
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
        return;
      }
      if (e.key === 'Escape' && addingCat) {
        e.preventDefault();
        setAddingCat(null);
        setNewDocTitle('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addingCat, selected]);

  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);
  const canvasMap = useMemo(() => new Map(canvases.map((c) => [c.id, c])), [canvases]);

  const wikiTargets = useMemo<WikiLinkTarget[]>(() => {
    return [
      ...archNodes.filter((a) => !a.archived).map((a) => ({ id: a.id, name: a.name, type: 'arch' as const })),
      ...canvases.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, type: 'canvas' as const })),
    ];
  }, [archNodes, canvases]);

  const commit = useCallback(
    async (docItem: GameDesignDoc, patch: Partial<GameDesignDoc>): Promise<boolean> => {
      setSaving(true);
      try {
        await updateGameDesignDoc(uid, docItem.id, { ...patch, rev: docItem.rev + 1 });
        return true;
      } catch (err) {
        toast({
          message: 'Could not save design specification',
          description: getErrorMessage(err),
          tone: 'error',
          action: {
            label: 'Retry',
            onClick: async () => {
              await commit(docItem, patch);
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
  const draft = useDraftSync<GameDesignDoc, 'title' | 'content'>({
    scope: 'gameDesignDocs',
    uid,
    practiceMode,
    doc: selected,
    allDocs: docs,
    fields: GDD_DRAFT_FIELDS,
    fieldLabels: GDD_DRAFT_LABELS,
    noun: 'design spec',
    read: (d) => ({ title: d.title, content: d.content }),
    label: (d) => d.title,
    write: (id, patch, expectedRev) => updateGameDesignDoc(uid, id, patch, { expectedRev }),
  });
  const titleDraft = draft.values.title;
  const contentDraft = draft.values.content;

  // The spec being left keeps saving in the background (useDraftSync).
  const handleSelectDoc = (nextId: string) => {
    setSelectedId(nextId);
  };

  const handleMoveCategory = async (docItem: GameDesignDoc, targetCat: GameDesignCategory) => {
    if (docItem.category === targetCat) return;
    const prevCat = docItem.category;
    const ok = await commit(docItem, { category: targetCat });
    if (ok) {
      toast({
        message: `Moved "${docItem.title}" to ${CATEGORY_LABEL_MAP[targetCat]}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...docItem, rev: docItem.rev + 1 }, { category: prevCat });
          },
        },
      });
    }
  };

  const handleArchiveSelected = async (docItem: GameDesignDoc) => {
    const ok = await commit(docItem, { archived: true });
    if (ok) {
      toast({
        message: `Archived "${docItem.title}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commit({ ...docItem, rev: docItem.rev + 1 }, { archived: false });
            setSelectedId(docItem.id);
          },
        },
      });
    }
  };

  const handleCreate = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = newDocTitle.trim();
    if (!addingCat || !trimmed) return;
    try {
      const id = await createGameDesignDoc(uid, {
        category: addingCat,
        title: trimmed,
        decisionStatus: 'unverified-draft',
        content: new FormData(e.currentTarget).has('story')
          ? '## Player goal\n\nAs a player, I want … so that …\n\n## Example turn\n\n## Edge case\n\n## Design choice and rationale\n'
          : `> [!NOTE]\n> Unverified Draft — Edit freely and mark as Confirmed once all three teammates agree.\n\n## Overview\n\n`,
        referenceImages: [],
        embeddedCanvasIds: [],
        linkedArchIds: [],
      });
      setNewDocTitle('');
      setAddingCat(null);
      setSelectedId(id);
      setMode('split');
      toast({ message: `Created "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create specification',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

  const headings = useMemo(() => extractMarkdownHeadings(contentDraft), [contentDraft]);
  const lowerSearch = search.trim().toLowerCase();


  const visibleSpecRows = useMemo<FlatTreeRow[]>(() => {
    const out: FlatTreeRow[] = [];
    for (const cat of GAME_DESIGN_CATEGORIES) {
      for (const d of activeDocs) {
        if (d.category !== cat.id) continue;
        if (
          lowerSearch &&
          !d.title.toLowerCase().includes(lowerSearch) &&
          !d.content.toLowerCase().includes(lowerSearch)
        ) {
          continue;
        }
        out.push({ id: d.id });
      }
    }
    return out;
  }, [activeDocs, lowerSearch]);

  const handleSidebarKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || isEditableTarget(e.target)) return;
    if (e.key === 'F2' && selected) {
      e.preventDefault();
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
      return;
    }
    const action = computeTreeKeyAction(visibleSpecRows, selected?.id || null, e.key);
    if (action.type === 'select') {
      e.preventDefault();
      handleSelectDoc(action.id);
    }
  };

  const openCategoryContextMenu = (e: React.MouseEvent, catId: GameDesignCategory, label: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'label', id: 'hdr', label },
        {
          id: 'new-spec',
          label: `New ${label} Spec`,
          icon: <Plus className="w-3.5 h-3.5" />,
          onSelect: () => setAddingCat(catId),
        },
      ],
    });
  };

  const openDocContextMenu = (e: React.MouseEvent, docItem: GameDesignDoc) => {
    e.preventDefault();
    e.stopPropagation();
    const otherCats = GAME_DESIGN_CATEGORIES.filter((c) => c.id !== docItem.category);
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'label', id: 'hdr', label: docItem.title },
        {
          id: 'rename',
          label: 'Rename',
          shortcut: 'F2',
          icon: <Edit3 className="w-3.5 h-3.5" />,
          onSelect: () => {
            handleSelectDoc(docItem.id);
            window.requestAnimationFrame(() => {
              titleInputRef.current?.focus();
              titleInputRef.current?.select();
            });
          },
        },
        { type: 'separator', id: 'sep-move' },
        { type: 'label', id: 'lbl-move', label: 'Move to Category' },
        ...otherCats.map((c) => ({
          id: `cat-${c.id}`,
          label: c.label,
          icon: <FolderInput className="w-3.5 h-3.5" />,
          onSelect: () => void handleMoveCategory(docItem, c.id),
        })),
        { type: 'separator', id: 'sep-danger' },
        {
          id: 'archive',
          label: 'Archive to Trash',
          danger: true,
          icon: <Archive className="w-3.5 h-3.5" />,
          onSelect: () => void handleArchiveSelected(docItem),
        },
      ],
    });
  };

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible & Resizable Section Outline */}
      {outlineOpen && (
        <>
        <aside
          style={{ width: `${sidebarWidth}px` }}
          className="studio-drawer-left-in shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col"
        >
          <div className="px-3.5 py-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between">
            <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Game Design Room
            </span>
            <span className="text-[11px] font-mono tabular-nums text-[#5B6370] dark:text-[#8E98A8]">
              {activeDocs.length}
            </span>
          </div>

          <div className="px-2.5 py-2 border-b border-[#DFE1DC] dark:border-[#252A34]">
            <div className="relative">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#5B6370] pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter specs…"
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

          <div
            tabIndex={0}
            role="tree"
            aria-label="Game design specifications"
            onKeyDown={handleSidebarKeyDown}
            className="flex-1 overflow-y-auto p-2 space-y-2.5 focus:outline-none"
          >
            {GAME_DESIGN_CATEGORIES.map((cat) => {
              const items = activeDocs.filter(
                (d) =>
                  d.category === cat.id &&
                  (!lowerSearch ||
                    d.title.toLowerCase().includes(lowerSearch) ||
                    d.content.toLowerCase().includes(lowerSearch))
              );
              const draggingDoc = draggingDocId
                ? activeDocs.find((d) => d.id === draggingDocId)
                : null;
              const canDropHere = Boolean(draggingDoc && draggingDoc.category !== cat.id);
              const isDropTarget = dropCategory === cat.id && canDropHere;

              return (
                <div
                  key={cat.id}
                  onDragOver={(e) => {
                    if (!canDropHere) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropCategory !== cat.id) setDropCategory(cat.id);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDropCategory((cur) => (cur === cat.id ? null : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDropCategory(null);
                    const id = e.dataTransfer.getData('text/plain') || draggingDocId;
                    setDraggingDocId(null);
                    const docItem = activeDocs.find((d) => d.id === id);
                    if (docItem && docItem.category !== cat.id) {
                      void handleMoveCategory(docItem, cat.id);
                    }
                  }}
                  className={`rounded-md p-1 transition-colors ${
                    isDropTarget
                      ? 'ring-1 ring-blue-500/70 bg-blue-500/8'
                      : draggingDoc && canDropHere
                      ? 'bg-[#F6F6F4]/60 dark:bg-[#0D0F12]/40'
                      : ''
                  }`}
                >
                  <div
                    onContextMenu={(e) => openCategoryContextMenu(e, cat.id, cat.label)}
                    className="flex items-center justify-between px-1.5 py-1"
                  >
                    <span className="text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] truncate">
                      {cat.label}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isDropTarget && (
                        <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400">
                          Drop here
                        </span>
                      )}
                      <StudioTooltip label={`New ${cat.label} spec`} side="right">
                        <button
                          type="button"
                          aria-label={`New ${cat.label} spec`}
                          onClick={() => setAddingCat(cat.id)}
                          className="p-0.5 text-[#5B6370] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </StudioTooltip>
                    </div>
                  </div>

                  {addingCat === cat.id && (
                    <form onSubmit={handleCreate} className="studio-popover-in px-1.5 py-1.5 space-y-1.5">
                      <input
                        autoFocus
                        type="text"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        placeholder="Spec title…"
                        className="w-full px-2 py-1 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-[#9CA3AF] dark:focus:border-[#495366]"
                      />
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        <input type="checkbox" name="story" /> User story outline
                      </label>
                      <div className="flex gap-1.5">
                        <button
                          type="submit"
                          className="studio-btn-primary px-2.5 py-1 text-[11px]"
                        >
                          Create Spec
                        </button>
                        <button
                          type="button"
                          onClick={() => setAddingCat(null)}
                          className="studio-btn-ghost px-2 py-1 text-[11px]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="space-y-0.5 mt-0.5">
                    {items.map((docItem) => {
                      const isDragging = draggingDocId === docItem.id;
                      const statusDot =
                        docItem.decisionStatus === 'confirmed'
                          ? 'bg-emerald-500'
                          : docItem.decisionStatus === 'in-review'
                          ? 'bg-blue-500'
                          : 'bg-amber-500/80';
                      return (
                        <div
                          key={docItem.id}
                          draggable
                          onDragStart={(e) => {
                            e.dataTransfer.setData('text/plain', docItem.id);
                            e.dataTransfer.effectAllowed = 'move';
                            setDraggingDocId(docItem.id);
                          }}
                          onDragEnd={() => {
                            setDraggingDocId(null);
                            setDropCategory(null);
                          }}
                          onContextMenu={(e) => openDocContextMenu(e, docItem)}
                          onClick={() => handleSelectDoc(docItem.id)}
                          className={`group flex items-center gap-1.5 px-1.5 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                            isDragging
                              ? 'opacity-45'
                              : selected?.id === docItem.id
                              ? 'bg-[#EFEFED] dark:bg-[#1E232C] text-[#14171C] dark:text-[#F2F4F8] font-medium'
                              : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#F3F3F0] dark:hover:bg-[#191D24]'
                          }`}
                        >
                          <GripVertical
                            className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-45 cursor-grab active:cursor-grabbing transition-opacity"
                            aria-hidden="true"
                          />
                          <span className="truncate flex-1">{docItem.title}</span>
                          <span
                            aria-hidden="true"
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
            {lowerSearch &&
              activeDocs.filter(
                (d) =>
                  d.title.toLowerCase().includes(lowerSearch) ||
                  d.content.toLowerCase().includes(lowerSearch)
              ).length === 0 && (
                <div className="p-4 text-center space-y-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  <p>No matching specifications.</p>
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
          ariaLabel="Resize Game Design sidebar"
        />
        </>
      )}

      {/* Centered Editorial Specification Surface */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-4 sm:px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white/90 dark:bg-[#13161B]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <StudioTooltip label={outlineOpen ? 'Hide section outline' : 'Show section outline'} shortcut="Mod+B" side="bottom">
              <button
                type="button"
                aria-label="Toggle section outline"
                onClick={() => setOutlineOpen((v) => !v)}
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
            {selected && <StudioMarkdownModeSwitch mode={mode} onChange={setMode} />}
            {selected && (
              <div className="hidden lg:flex items-center gap-1.5 pl-2 text-xs text-[#6B7280] dark:text-[#8A94A6] min-w-0 truncate">
                <span className="truncate max-w-[140px]">{CATEGORY_LABEL_MAP[selected.category]}</span>
                <span className="opacity-50">/</span>
                <span className="truncate font-medium text-[#14171C] dark:text-[#ECEFF4] max-w-[200px]">
                  {selected.title}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2.5 text-xs text-[#5B6370] dark:text-[#8E98A8]">
            {selected && <SaveIndicator saving={saving || draft.isSaving} dirty={draft.hasUnsavedWork}
              conflict={Object.keys(draft.conflicts).length > 0} practice={practiceMode} />}
            {selected && (
              <TocOutlineButton
                headings={headings}
                scrollContainerRef={scrollContainerRef}
                alwaysVisible={mode === 'split'}
              />
            )}
            {selected && <EntityHistory id={selected.id} />}
            {selected && (
              <StudioTooltip label="Archive specification to Trash" side="bottom">
                <button
                  type="button"
                  aria-label="Archive specification"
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
              {activeDocs.length === 0
                ? 'Draft rules, scoring formulas, and edge-case decisions for Heckmeck.'
                : 'Select a specification from the sidebar.'}
            </p>
            {activeDocs.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setOutlineOpen(true);
                  setAddingCat(GAME_DESIGN_CATEGORIES[0].id);
                }}
                className="studio-btn-primary px-3.5 py-2 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Specification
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
                {/* Document Header with Inline Move-to-Category Menu */}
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

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <div className="flex items-center gap-1.5 text-[#5B6370] dark:text-[#8E98A8]">
                      <span>Category</span>
                      <div className="w-[186px]">
                        <StudioSelect<GameDesignCategory>
                          value={selected.category}
                          onChange={(val) => void handleMoveCategory(selected, val)}
                          size="xs"
                          ariaLabel="Move specification to category"
                          options={GAME_DESIGN_CATEGORIES.map((c) => ({
                            value: c.id,
                            label: c.label,
                          }))}
                        />
                      </div>
                    </div>
                    <span className="text-[#5B6370] dark:text-[#8E98A8]" aria-hidden="true">
                      ·
                    </span>
                    <div data-tour="gdd-status-group" className="inline-flex items-center gap-1">
                      {DECISION_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => void commit(selected, { decisionStatus: opt.id })}
                          className={`px-2 py-0.5 rounded text-xs transition-colors cursor-pointer ${
                            selected.decisionStatus === opt.id
                              ? `bg-white dark:bg-[#191D24] border border-[#DFE1DC] dark:border-[#252A34] font-medium ${opt.tone}`
                              : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Shared Markdown Studio Editor (Read / Split / Write + Toolbar + / Slash + [[ Links) */}
                <DraftConflictNotice
                  conflicts={draft.conflicts}
                  labels={GDD_DRAFT_LABELS}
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
                  maxLength={20000}
                  placeholder="Write specification in Markdown — type / for blocks, [[ for Java classes or canvases, $math$ for LaTeX…"
                  emptyHint="Empty specification — switch to Write or Split to draft rules or flows."
                />

                {/* Embedded Live Canvases */}
                <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      Embedded Canvases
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

                {/* Linked Java Architecture Entities */}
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

                {/* Visual Reference Images */}
                <section className="pt-5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                  <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                    Visual References
                  </h3>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const cleaned = newImgUrl.trim();
                      if (!cleaned || selected.referenceImages.length >= 12) return;
                      void commit(selected, {
                        referenceImages: [...selected.referenceImages, cleaned],
                      });
                      setNewImgUrl('');
                    }}
                    className="flex gap-2"
                  >
                    <input
                      type="url"
                      value={newImgUrl}
                      onChange={(e) => setNewImgUrl(e.target.value)}
                      placeholder="Attach reference image URL (https://…)"
                      className="flex-1 px-3 py-1.5 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      disabled={!newImgUrl.trim()}
                      className="studio-btn-secondary px-3 py-1.5 text-xs"
                    >
                      Attach Image
                    </button>
                  </form>

                  {selected.referenceImages.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {selected.referenceImages.map((url, idx) => (
                        <div
                          key={idx}
                          className="relative group border border-[#DFE1DC] dark:border-[#252A34] rounded-md overflow-hidden bg-white dark:bg-[#13161B]"
                        >
                          {!brokenUrls[url] ? (
                            <img
                              src={url}
                              alt={`Reference ${idx + 1}`}
                              referrerPolicy="no-referrer"
                              onError={() => setBrokenUrls((p) => ({ ...p, [url]: true }))}
                              className="w-full h-44 object-cover"
                            />
                          ) : (
                            <div className="h-44 flex flex-col items-center justify-center gap-1.5 text-xs text-[#5B6370]">
                              <ImageIcon className="w-5 h-5 opacity-60" />
                              <span className="truncate max-w-[220px] font-mono">{url}</span>
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              void commit(selected, {
                                referenceImages: selected.referenceImages.filter((_, i) => i !== idx),
                              })
                            }
                            className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 px-2 py-0.5 text-[11px] rounded bg-black/70 text-white cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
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
      <StudioContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
};
