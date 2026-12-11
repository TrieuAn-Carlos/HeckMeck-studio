import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, getDocsFromCache, limit, query, where } from 'firebase/firestore';
import {
  Archive,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Folder,
  GitBranch,
  GripVertical,
  Layers,
  PanelLeft,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import { db } from '../../lib/firebase';
import { stringArraysEqual } from '../../lib/katexCache';
import { extractMarkdownHeadings, type WikiLinkTarget } from '../../lib/markdownMath';
import { getCachedCanvasData } from '../../lib/studioCache';
import { computeTreeKeyAction, isEditableTarget, type FlatTreeRow } from '../../lib/studioNavigation';
import { getTutorialSandboxState } from '../../lib/tutorialSandboxStore';
import { createArchitectureNode, updateArchitectureNode } from '../../lib/workspaceService';
import {
  WORKSPACE_ID,
  type ArchNodeKind,
  type ArchStatus,
  type ArchitectureNode,
  type CanvasMeta,
  type WorkspaceMember,
} from '../../types/studio';
import { FloatingTocRail, TocOutlineButton } from '../ui/FloatingTocOutline';
import { StudioContextMenu, type ContextMenuState } from '../ui/StudioContextMenu';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import { StudioMarkdownEditor, type MarkdownEditorMode } from '../ui/StudioMarkdownEditor';
import { StudioResizeHandle, useResizablePanel } from '../ui/StudioResizeHandle';
import { StudioSegmentedControl } from '../ui/StudioSegmentedControl';
import { StudioSelect } from '../ui/StudioSelect';
import { StudioTooltip } from '../ui/StudioTooltip';

interface ArchitectureRoomProps {
  uid: string;
  nodes: ArchitectureNode[];
  canvases: CanvasMeta[];
  members: WorkspaceMember[];
  selectedNodeId: string | null;
  onSelectNode: (id: string | null) => void;
  onOpenCanvas: (canvasId: string) => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  practiceMode?: boolean;
}

const KIND_LABELS: Record<ArchNodeKind, string> = {
  layer: 'Layer',
  module: 'Module',
  package: 'Package',
  folder: 'Folder',
  file: 'Java File',
  class: 'Class',
  interface: 'Interface',
  enum: 'Enum',
};

const KIND_MONO_TAG: Record<ArchNodeKind, string> = {
  layer: 'L',
  module: 'M',
  package: 'P',
  folder: 'D',
  file: 'F',
  class: 'C',
  interface: 'I',
  enum: 'E',
};

const STATUS_OPTIONS: { id: ArchStatus; label: string; colorClass: string }[] = [
  { id: 'draft', label: 'Draft', colorClass: 'text-[#5B6370] dark:text-[#8E98A8]' },
  { id: 'designed', label: 'Designed', colorClass: 'text-blue-600 dark:text-blue-400' },
  { id: 'in-progress', label: 'In Progress', colorClass: 'text-amber-600 dark:text-amber-400' },
  { id: 'implemented', label: 'Implemented', colorClass: 'text-emerald-600 dark:text-emerald-400' },
];

export const ArchitectureRoom: React.FC<ArchitectureRoomProps> = ({
  uid,
  nodes,
  canvases,
  members,
  selectedNodeId,
  onSelectNode,
  onOpenCanvas,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  practiceMode = false,
}) => {
  const { toast, registerDirtyDraft } = useStudioFeedback();
  const activeNodes = useMemo(() => nodes.filter((n) => !n.archived), [nodes]);
  const nodeMap = useMemo(() => new Map(activeNodes.map((n) => [n.id, n])), [activeNodes]);
  const selected = (selectedNodeId ? nodeMap.get(selectedNodeId) : null) || activeNodes[0] || null;

  const [treeOpen, setTreeOpen] = useState(true);
  const {
    width: sidebarWidth,
    isDragging: isResizingSidebar,
    startResize: startSidebarResize,
    resetWidth: resetSidebarWidth,
  } = useResizablePanel('heckmeck-arch-sidebar-w', 276, 210, 440);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [viewMode, setViewMode] = useState<'spec' | 'map'>('spec');
  const [notesMode, setNotesMode] = useState<MarkdownEditorMode>('read');
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);

  // Add entity inline state
  const [addingUnder, setAddingUnder] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<ArchNodeKind>('class');

  useEffect(() => {
    if (addingUnder === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setAddingUnder(null);
        setNewName('');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addingUnder]);

  // Local editable drafts (save on blur or quiet debounce for notes)
  const [nameDraft, setNameDraft] = useState('');
  const [purposeDraft, setPurposeDraft] = useState('');
  const [respText, setRespText] = useState('');
  const [fieldsText, setFieldsText] = useState('');
  const [methodsText, setMethodsText] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [linkedCanvases, setLinkedCanvases] = useState<CanvasMeta[]>([]);
  const [refreshingLinks, setRefreshingLinks] = useState(false);
  const [saving, setSaving] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const linkedCacheRef = useRef<Map<string, CanvasMeta[]>>(new Map());

  // VS Code shortcuts: Cmd/Ctrl+B toggles tree sidebar; F2 focuses rename field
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
        setTreeOpen((v) => !v);
        return;
      }
      if (e.key === 'F2' && !inInput && selected) {
        e.preventDefault();
        setViewMode('spec');
        window.requestAnimationFrame(() => {
          nameInputRef.current?.focus();
          nameInputRef.current?.select();
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);
  const nonArchivedCanvases = useMemo(
    () => canvases.filter((c) => !c.archived).slice(0, 12),
    [canvases]
  );
  const canvasesSignature = useMemo(
    () => nonArchivedCanvases.map((c) => c.id).join(','),
    [nonArchivedCanvases]
  );

  const wikiTargets = useMemo<WikiLinkTarget[]>(() => {
    return [
      ...activeNodes.map((a) => ({ id: a.id, name: a.name, type: 'arch' as const })),
      ...canvases.filter((c) => !c.archived).map((c) => ({ id: c.id, name: c.name, type: 'canvas' as const })),
    ];
  }, [activeNodes, canvases]);

  // Clear session link cache only when the set of active canvases changes
  useEffect(() => {
    linkedCacheRef.current.clear();
  }, [canvasesSignature]);

  useEffect(() => {
    if (selected) {
      setNameDraft(selected.name);
      setPurposeDraft(selected.purpose);
      setRespText(selected.responsibilities.join('\n'));
      setFieldsText(selected.fields.join('\n'));
      setMethodsText(selected.methods.join('\n'));
      setNotesDraft(selected.designNotes);
    }
  }, [selected?.id, selected?.rev]);

  const fetchLinkedCanvases = useCallback(
    async (entityId: string, forceRefresh = false): Promise<CanvasMeta[]> => {
      if (practiceMode) {
        const sb = getTutorialSandboxState();
        if (!sb) return [];
        return nonArchivedCanvases.filter((c) =>
          (sb.elementsByCanvas[c.id] || []).some((el) => el.archEntityId === entityId)
        );
      }
      if (!forceRefresh) {
        const cached = linkedCacheRef.current.get(entityId);
        if (cached) return cached;
      }
      const checks = await Promise.all(
        nonArchivedCanvases.map(async (c) => {
          // 1. Zero-latency check against in-memory warm canvas cache
          if (!forceRefresh) {
            const warm = getCachedCanvasData(c.id);
            if (warm) {
              return warm.elements.some((el) => el.archEntityId === entityId) ? c : null;
            }
          }
          const q = query(
            collection(db, 'workspaces', WORKSPACE_ID, 'canvases', c.id, 'elements'),
            where('archEntityId', '==', entityId),
            limit(1)
          );
          try {
            // 2. Try IndexedDB local cache before waiting on Firestore network
            if (!forceRefresh) {
              const localSnap = await getDocsFromCache(q).catch(() => null);
              if (localSnap && !localSnap.empty) return c;
            }
            const snap = await getDocs(q);
            return snap.empty ? null : c;
          } catch {
            return null;
          }
        })
      );
      const found = checks.filter((c): c is CanvasMeta => c !== null);
      linkedCacheRef.current.set(entityId, found);
      return found;
    },
    [nonArchivedCanvases, practiceMode]
  );

  // Discover linked canvases with parallel session caching (0 redundant reads on repeated clicks)
  useEffect(() => {
    if (!selected) {
      setLinkedCanvases([]);
      return;
    }
    const cached = linkedCacheRef.current.get(selected.id);
    if (cached) {
      setLinkedCanvases(cached);
      return;
    }
    let alive = true;
    fetchLinkedCanvases(selected.id).then((found) => {
      if (alive) setLinkedCanvases(found);
    });
    return () => {
      alive = false;
    };
  }, [selected?.id, fetchLinkedCanvases]);

  const isDescendant = useCallback(
    (ancestorId: string, candidateId: string): boolean => {
      let cur = nodeMap.get(candidateId);
      let guard = 0;
      while (cur && guard < 30) {
        if (cur.parentId === ancestorId) return true;
        cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
        guard++;
      }
      return false;
    },
    [nodeMap]
  );

  const commitUpdate = useCallback(
    async (node: ArchitectureNode, patch: Partial<ArchitectureNode>): Promise<boolean> => {
      setSaving(true);
      try {
        await updateArchitectureNode(uid, node.id, { ...patch, rev: node.rev + 1 });
        return true;
      } catch (err) {
        toast({
          message: 'Could not save architecture change',
          description: getErrorMessage(err),
          tone: 'error',
          action: {
            label: 'Retry',
            onClick: async () => {
              await commitUpdate(node, patch);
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

  // Build pending patch across all draft fields so room switches or tab closes never drop edits
  const buildPendingPatch = useCallback((): Partial<ArchitectureNode> | null => {
    if (!selected) return null;
    const patch: Partial<ArchitectureNode> = {};
    const trimmedName = nameDraft.trim();
    if (trimmedName && trimmedName !== selected.name) patch.name = trimmedName;
    if (purposeDraft !== selected.purpose) patch.purpose = purposeDraft;
    const nextResp = respText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!stringArraysEqual(nextResp, selected.responsibilities)) patch.responsibilities = nextResp;
    const nextFields = fieldsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!stringArraysEqual(nextFields, selected.fields)) patch.fields = nextFields;
    const nextMethods = methodsText.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!stringArraysEqual(nextMethods, selected.methods)) patch.methods = nextMethods;
    if (notesDraft !== selected.designNotes) patch.designNotes = notesDraft;
    return Object.keys(patch).length > 0 ? patch : null;
  }, [selected, nameDraft, purposeDraft, respText, fieldsText, methodsText, notesDraft]);

  const hasUnsavedDraft = useMemo(() => buildPendingPatch() !== null, [buildPendingPatch]);

  const flushPendingRef = useRef<() => Promise<void>>(async () => {});
  flushPendingRef.current = async () => {
    if (!selected) return;
    const patch = buildPendingPatch();
    if (patch) {
      await commitUpdate(selected, patch);
    }
  };

  useEffect(() => {
    if (!hasUnsavedDraft) return;
    return registerDirtyDraft('architecture-spec-draft', () => flushPendingRef.current());
  }, [hasUnsavedDraft, registerDirtyDraft]);

  // Quiet debounced autosave for Design Notes
  useEffect(() => {
    if (!selected || notesDraft === selected.designNotes) return;
    const timer = window.setTimeout(() => {
      void commitUpdate(selected, { designNotes: notesDraft });
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [notesDraft, selected, commitUpdate]);

  const handleSelectEntity = (nextId: string) => {
    if (selected && selected.id !== nextId) {
      const patch = buildPendingPatch();
      if (patch) {
        void commitUpdate(selected, patch);
      }
    }
    onSelectNode(nextId);
    setViewMode('spec');
  };

  const handleMoveToParent = async (moving: ArchitectureNode, targetParentId: string) => {
    if (moving.id === targetParentId) return;
    if (targetParentId && isDescendant(moving.id, targetParentId)) return;
    if (moving.parentId === targetParentId) return;

    const prevParentId = moving.parentId;
    if (targetParentId) {
      setCollapsed((c) => ({ ...c, [targetParentId]: false }));
    }
    const ok = await commitUpdate(moving, { parentId: targetParentId });
    if (ok) {
      const targetName = targetParentId ? nodeMap.get(targetParentId)?.name || 'parent' : 'Top-Level Root';
      toast({
        message: `Moved "${moving.name}" to ${targetName}`,
        action: {
          label: 'Undo',
          onClick: async () => {
            await commitUpdate({ ...moving, rev: moving.rev + 1 }, { parentId: prevParentId });
          },
        },
      });
    }
  };

  const handleArchiveSelected = async (node: ArchitectureNode) => {
    const ok = await commitUpdate(node, { archived: true });
    if (ok) {
      toast({
        message: `Archived "${node.name}"`,
        description: 'Moved to Workspace Trash',
        action: {
          label: 'Undo',
          onClick: async () => {
            await commitUpdate({ ...node, rev: node.rev + 1 }, { archived: false });
            onSelectNode(node.id);
          },
        },
      });
    }
  };

  const handleDropOnParent = async (targetParentId: string, rawId?: string) => {
    setDropTargetId(null);
    const id = rawId || draggedId;
    setDraggedId(null);
    if (!id) return;
    const moving = nodeMap.get(id);
    if (!moving) return;
    await handleMoveToParent(moving, targetParentId);
  };

  const handleCreateNode = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const parentId = addingUnder === '__root__' ? '' : addingUnder || '';
    try {
      const id = await createArchitectureNode(uid, {
        parentId,
        kind: newKind,
        name: trimmed,
        purpose: '',
        responsibilities: [],
        fields: [],
        methods: [],
        dependencyIds: [],
        designNotes: '',
        ownerUid: '',
        status: 'draft',
        sortOrder: activeNodes.length + 1,
      });
      setNewName('');
      setAddingUnder(null);
      if (parentId) {
        setCollapsed((c) => ({ ...c, [parentId]: false }));
      }
      onSelectNode(id);
      toast({ message: `Created ${KIND_LABELS[newKind]} "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create architecture entity',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

  // Breadcrumb lineage for selected entity (Root -> Ancestors -> Selected)
  const breadcrumbTrail = useMemo(() => {
    if (!selected) return [];
    const trail: ArchitectureNode[] = [];
    let cur: ArchitectureNode | undefined = selected;
    let guard = 0;
    while (cur && guard < 20) {
      trail.unshift(cur);
      cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
      guard++;
    }
    return trail;
  }, [selected, nodeMap]);

  // Valid parent choices for Move-to-Parent menu (excludes self & descendants)
  const validParentOptions = useMemo(() => {
    if (!selected) return [];
    return [
      { value: '', label: 'Top-Level Root', badge: 'Root' },
      ...activeNodes
        .filter((n) => n.id !== selected.id && !isDescendant(selected.id, n.id))
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((n) => ({
          value: n.id,
          label: n.name,
          badge: KIND_LABELS[n.kind],
        })),
    ];
  }, [selected, activeNodes, isDescendant]);

  // Build parent -> children map
  const childrenByParent = useMemo(() => {
    const map = new Map<string, ArchitectureNode[]>();
    const lowerSearch = search.trim().toLowerCase();
    activeNodes.forEach((n) => {
      if (lowerSearch && !n.name.toLowerCase().includes(lowerSearch) && !n.purpose.toLowerCase().includes(lowerSearch)) {
        return;
      }
      const key = lowerSearch ? '' : n.parentId && nodeMap.has(n.parentId) ? n.parentId : '';
      const arr = map.get(key) || [];
      arr.push(n);
      map.set(key, arr);
    });
    map.forEach((arr) => arr.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)));
    return map;
  }, [activeNodes, nodeMap, search]);

  const draggedNode = draggedId ? nodeMap.get(draggedId) || null : null;

  const visibleFlatRows = useMemo<FlatTreeRow[]>(() => {
    const out: FlatTreeRow[] = [];
    const walk = (parentId: string) => {
      const children = childrenByParent.get(parentId) || [];
      for (const node of children) {
        const sub = childrenByParent.get(node.id) || [];
        const isClosed = Boolean(collapsed[node.id]);
        out.push({
          id: node.id,
          parentId: parentId || undefined,
          hasChildren: sub.length > 0,
          isCollapsed: isClosed,
        });
        if (!isClosed && sub.length > 0) {
          walk(node.id);
        }
      }
    };
    walk('');
    return out;
  }, [childrenByParent, collapsed]);

  const handleTreeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.metaKey || e.ctrlKey || isEditableTarget(e.target)) return;
    if (e.key === 'F2' && selected) {
      e.preventDefault();
      setViewMode('spec');
      window.requestAnimationFrame(() => {
        nameInputRef.current?.focus();
        nameInputRef.current?.select();
      });
      return;
    }
    const action = computeTreeKeyAction(visibleFlatRows, selected?.id || null, e.key);
    if (action.type === 'none') return;
    e.preventDefault();
    if (action.type === 'select') {
      handleSelectEntity(action.id);
    } else if (action.type === 'expand') {
      setCollapsed((c) => ({ ...c, [action.id]: false }));
    } else if (action.type === 'collapse') {
      setCollapsed((c) => ({ ...c, [action.id]: true }));
    }
  };

  const openNodeContextMenu = (e: React.MouseEvent, node: ArchitectureNode, hasChildren: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    const isClosed = Boolean(collapsed[node.id]);
    const defaultChildKind: ArchNodeKind = node.kind === 'layer' ? 'package' : 'class';
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { type: 'label', id: 'hdr', label: `${node.name} · ${KIND_LABELS[node.kind]}` },
        {
          id: 'add-child',
          label: 'New Child Entity',
          icon: <Plus className="w-3.5 h-3.5" />,
          onSelect: () => {
            setAddingUnder(node.id);
            setNewKind(defaultChildKind);
          },
        },
        {
          id: 'rename',
          label: 'Rename',
          shortcut: 'F2',
          icon: <Edit3 className="w-3.5 h-3.5" />,
          onSelect: () => {
            handleSelectEntity(node.id);
            window.requestAnimationFrame(() => {
              nameInputRef.current?.focus();
              nameInputRef.current?.select();
            });
          },
        },
        ...(hasChildren
          ? [
              {
                id: 'toggle-collapse',
                label: isClosed ? 'Expand Children' : 'Collapse Children',
                icon: isClosed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />,
                onSelect: () => setCollapsed((c) => ({ ...c, [node.id]: !c[node.id] })),
              },
            ]
          : []),
        { type: 'separator', id: 'sep-danger' },
        {
          id: 'archive',
          label: 'Archive to Trash',
          danger: true,
          icon: <Archive className="w-3.5 h-3.5" />,
          onSelect: () => void handleArchiveSelected(node),
        },
      ],
    });
  };

  const renderTree = (parentId: string, depth: number): React.ReactNode => {
    const children = childrenByParent.get(parentId) || [];
    return children.map((node) => {
      const sub = childrenByParent.get(node.id) || [];
      const isClosed = collapsed[node.id];
      const isSel = selected?.id === node.id;
      const isDragging = draggedId === node.id;
      const canDropHere = Boolean(
        draggedId &&
          draggedId !== node.id &&
          draggedNode?.parentId !== node.id &&
          !isDescendant(draggedId, node.id)
      );
      const isDrop = dropTargetId === node.id && canDropHere;

      return (
        <div key={node.id}>
          <div
            draggable
            onDragStart={(e) => {
              e.stopPropagation();
              e.dataTransfer.setData('text/plain', node.id);
              e.dataTransfer.effectAllowed = 'move';
              setDraggedId(node.id);
            }}
            onDragEnd={() => {
              setDraggedId(null);
              setDropTargetId(null);
            }}
            onDragOver={(e) => {
              if (!canDropHere) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = 'move';
              if (dropTargetId !== node.id) setDropTargetId(node.id);
            }}
            onDragLeave={(e) => {
              e.stopPropagation();
              setDropTargetId((cur) => (cur === node.id ? null : cur));
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const rawId = e.dataTransfer.getData('text/plain');
              void handleDropOnParent(node.id, rawId);
            }}
            onContextMenu={(e) => openNodeContextMenu(e, node, sub.length > 0)}
            onClick={() => handleSelectEntity(node.id)}
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            className={`group flex items-center gap-1 pr-2 py-1.5 text-xs rounded-md cursor-pointer transition-colors ${
              isDragging
                ? 'opacity-45'
                : isDrop
                ? 'ring-1 ring-blue-500/70 bg-blue-500/10'
                : isSel
                ? 'bg-[#EFEFED] dark:bg-[#1E232C] text-[#14171C] dark:text-[#F2F4F8] font-medium'
                : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#F3F3F0] dark:hover:bg-[#191D24]'
            }`}
          >
            <GripVertical
              className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-45 cursor-grab active:cursor-grabbing transition-opacity"
              aria-hidden="true"
            />
            {sub.length > 0 ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsed((c) => ({ ...c, [node.id]: !c[node.id] }));
                }}
                className="p-0.5 text-[#5B6370] dark:text-[#8E98A8] cursor-pointer"
              >
                {isClosed ? <ChevronRight className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            ) : (
              <span className="w-3.5 shrink-0" />
            )}
            <span className="font-mono text-[10px] w-4 text-center text-[#5B6370] dark:text-[#8E98A8] shrink-0">
              {KIND_MONO_TAG[node.kind]}
            </span>
            <span className="truncate flex-1 font-mono text-[11.5px]">{node.name}</span>
            {isDrop ? (
              <span className="text-[10px] font-medium text-blue-600 dark:text-blue-400 shrink-0">
                Move inside
              </span>
            ) : (
              <StudioTooltip label={`Add inside ${node.name}`} side="right">
                <button
                  type="button"
                  aria-label={`Add child inside ${node.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAddingUnder(node.id);
                    setNewKind(
                      node.kind === 'layer'
                        ? 'package'
                        : node.kind === 'package' || node.kind === 'folder' || node.kind === 'module'
                        ? 'class'
                        : 'class'
                    );
                  }}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[#5B6370] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                </button>
              </StudioTooltip>
            )}
          </div>
          {!isClosed && sub.length > 0 && renderTree(node.id, depth + 1)}
        </div>
      );
    });
  };

  // Layer Dependency Map geometry
  const layers = useMemo(() => activeNodes.filter((n) => n.kind === 'layer'), [activeNodes]);
  const getRootLayerId = (node: ArchitectureNode): string => {
    let cur: ArchitectureNode | undefined = node;
    let guard = 0;
    while (cur && guard < 20) {
      if (cur.kind === 'layer') return cur.id;
      cur = cur.parentId ? nodeMap.get(cur.parentId) : undefined;
      guard++;
    }
    return '';
  };

  const notesHeadings = useMemo(() => extractMarkdownHeadings(notesDraft), [notesDraft]);
  const notesSaveState: 'saved' | 'dirty' | 'saving' = saving
    ? 'saving'
    : selected && notesDraft !== selected.designNotes
    ? 'dirty'
    : 'saved';

  return (
    <div className="flex h-full w-full bg-[#F6F6F4] dark:bg-[#0D0F12] overflow-hidden">
      {/* Collapsible & Resizable Hierarchical Java Tree */}
      {treeOpen && (
        <>
        <aside
          style={{ width: `${sidebarWidth}px` }}
          className="studio-drawer-left-in shrink-0 border-r border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] flex flex-col"
        >
          <div className="px-3 py-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
              Java Architecture
            </span>
            <StudioTooltip label="Add top-level layer or module" side="bottom">
              <button
                type="button"
                onClick={() => {
                  setAddingUnder('__root__');
                  setNewKind('layer');
                }}
                className="studio-btn-secondary px-2.5 py-1 text-[11px]"
              >
                <Plus className="w-3 h-3" /> Add Layer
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
                placeholder="Filter classes, packages…"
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

          {addingUnder !== null && (
            <form
              onSubmit={handleCreateNode}
              className="studio-popover-in p-2.5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] space-y-1.5"
            >
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                {addingUnder === '__root__'
                  ? 'New root entity'
                  : `Inside ${nodeMap.get(addingUnder)?.name || 'parent'}`}
              </div>
              <input
                autoFocus
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. TurnEngine"
                maxLength={120}
                className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
              />
              <div className="flex items-center gap-1.5">
                <div className="flex-1 min-w-0">
                  <StudioSelect<ArchNodeKind>
                    value={newKind}
                    onChange={(val) => setNewKind(val)}
                    size="xs"
                    ariaLabel="New entity kind"
                    options={(Object.keys(KIND_LABELS) as ArchNodeKind[]).map((k) => ({
                      value: k,
                      label: KIND_LABELS[k],
                      badge: KIND_MONO_TAG[k],
                    }))}
                  />
                </div>
                <button
                  type="submit"
                  className="studio-btn-primary px-2.5 py-1 text-xs"
                >
                  Create
                </button>
                <button
                  type="button"
                  onClick={() => setAddingUnder(null)}
                  className="studio-btn-ghost px-2 py-1 text-xs"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Explicit Top-Level Root Drop Zone while dragging a nested node */}
          {draggedNode && draggedNode.parentId !== '' && (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
                if (dropTargetId !== '__root__') setDropTargetId('__root__');
              }}
              onDragLeave={() => setDropTargetId((cur) => (cur === '__root__' ? null : cur))}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rawId = e.dataTransfer.getData('text/plain');
                void handleDropOnParent('', rawId);
              }}
              className={`mx-2 mt-2 px-2.5 py-2 rounded-md border border-dashed text-[11px] text-center transition-colors ${
                dropTargetId === '__root__'
                  ? 'border-blue-500 bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium'
                  : 'border-[#DFE1DC] dark:border-[#252A34] text-[#5B6370] dark:text-[#8E98A8]'
              }`}
            >
              Drop here to move to Top-Level Root
            </div>
          )}

          <div
            tabIndex={0}
            role="tree"
            aria-label="Java architecture hierarchy"
            onKeyDown={handleTreeKeyDown}
            className="flex-1 overflow-y-auto p-2 space-y-0.5 focus:outline-none"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const rawId = e.dataTransfer.getData('text/plain');
              void handleDropOnParent('', rawId);
            }}
          >
            {renderTree('', 0)}
            {activeNodes.length === 0 ? (
              <div className="p-4 space-y-2.5 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                <p>No Java layers or classes yet.</p>
                <button
                  type="button"
                  onClick={() => {
                    setAddingUnder('__root__');
                    setNewKind('layer');
                  }}
                  className="studio-btn-secondary px-2.5 py-1.5 text-xs"
                >
                  <Plus className="w-3 h-3" />
                  Add First Layer
                </button>
              </div>
            ) : search.trim() && (childrenByParent.get('') || []).length === 0 ? (
              <div className="p-4 text-center space-y-2 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                <p>No matching classes or packages.</p>
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="studio-btn-ghost px-2.5 py-1 text-xs"
                >
                  Clear filter
                </button>
              </div>
            ) : null}
          </div>
        </aside>
        <StudioResizeHandle
          edge="right"
          isDragging={isResizingSidebar}
          onPointerDown={(e) => startSidebarResize(e, 'right')}
          onDoubleClick={resetSidebarWidth}
          ariaLabel="Resize Java Architecture sidebar"
        />
        </>
      )}

      {/* Primary Technical Design Viewport */}
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <header className="h-12 px-4 sm:px-5 border-b border-[#DFE1DC] dark:border-[#252A34] bg-white/90 dark:bg-[#13161B]/90 backdrop-blur-md flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <StudioTooltip label={treeOpen ? 'Hide hierarchy tree' : 'Show hierarchy tree'} shortcut="Mod+B" side="bottom">
              <button
                type="button"
                aria-label="Toggle hierarchy tree"
                onClick={() => setTreeOpen((v) => !v)}
                className="studio-press p-1.5 rounded hover:bg-[#EFEFED] dark:hover:bg-[#191D24] text-[#5B6370] dark:text-[#8E98A8] transition-colors cursor-pointer"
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
            <StudioSegmentedControl<'spec' | 'map'>
              value={viewMode}
              onChange={setViewMode}
              ariaLabel="Architecture view mode"
              options={[
                { id: 'spec', label: 'Specification', icon: <Folder className="w-3.5 h-3.5" /> },
                { id: 'map', label: 'Layer Map', icon: <Layers className="w-3.5 h-3.5" /> },
              ]}
            />
          </div>

          <div className="flex items-center gap-2.5 text-xs text-[#5B6370] dark:text-[#8E98A8]">
            {viewMode === 'spec' && selected && (
              <TocOutlineButton
                headings={notesHeadings}
                scrollContainerRef={scrollContainerRef}
                alwaysVisible={notesMode === 'split'}
              />
            )}
            <span className="tabular-nums">
              {saving ? 'Saving…' : `${activeNodes.length} entities`}
            </span>
          </div>
        </header>

        {viewMode === 'map' ? (
          /* Clean Interactive Layer Dependency Map */
          <div className="flex-1 overflow-auto p-8">
            <div className="max-w-4xl mx-auto space-y-6">
              {layers.length === 0 ? (
                <p className="text-sm text-[#5B6370] dark:text-[#8E98A8]">
                  Define Layer nodes in the hierarchy tree to visualize layer boundaries and dependencies.
                </p>
              ) : (
                layers.map((layer) => {
                  const membersInLayer = activeNodes.filter(
                    (n) => n.id !== layer.id && getRootLayerId(n) === layer.id
                  );
                  const deps = layer.dependencyIds
                    .map((id) => nodeMap.get(id))
                    .filter((x): x is ArchitectureNode => Boolean(x));

                  return (
                    <div
                      key={layer.id}
                      className="border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] rounded-lg p-5"
                    >
                      <div className="flex items-baseline justify-between gap-4 pb-3 border-b border-[#DFE1DC] dark:border-[#252A34]">
                        <div>
                          <button
                            type="button"
                            onClick={() => handleSelectEntity(layer.id)}
                            className="text-sm font-semibold text-[#14171C] dark:text-[#ECEFF4] hover:text-blue-500 cursor-pointer"
                          >
                            {layer.name}
                          </button>
                          {layer.purpose && (
                            <p className="text-xs text-[#5B6370] dark:text-[#8E98A8] mt-0.5">{layer.purpose}</p>
                          )}
                        </div>
                        {deps.length > 0 && (
                          <div className="text-xs font-mono text-[#5B6370] dark:text-[#8E98A8] shrink-0">
                            depends on {deps.map((d) => d.name).join(', ')}
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-3.5">
                        {membersInLayer.map((item) => {
                          const owner = members.find((m) => m.uid === item.ownerUid);
                          const statusMeta = STATUS_OPTIONS.find((s) => s.id === item.status);
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleSelectEntity(item.id)}
                              className="text-left p-3 rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] hover:border-blue-500/60 transition-colors cursor-pointer"
                            >
                              <div className="font-mono text-xs font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">
                                {item.name}
                              </div>
                              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mt-1 flex items-center gap-1.5">
                                <span>{KIND_LABELS[item.kind]}</span>
                                <span>·</span>
                                <span className={statusMeta?.colorClass}>{statusMeta?.label}</span>
                                {owner && (
                                  <>
                                    <span>·</span>
                                    <span className="truncate">{owner.displayName}</span>
                                  </>
                                )}
                              </div>
                            </button>
                          );
                        })}
                        {membersInLayer.length === 0 && (
                          <div className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                            Drag packages or classes into this layer in the tree.
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : !selected ? (
          <div className="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center text-sm text-[#5B6370] dark:text-[#8E98A8]">
            <p>
              {activeNodes.length === 0
                ? 'Start mapping your Heckmeck Java packages, classes, and interfaces.'
                : 'Select an entity from the Java hierarchy tree.'}
            </p>
            {activeNodes.length === 0 && (
              <button
                type="button"
                onClick={() => {
                  setTreeOpen(true);
                  setAddingUnder('__root__');
                  setNewKind('layer');
                }}
                className="studio-btn-primary px-3.5 py-2 text-xs"
              >
                <Plus className="w-3.5 h-3.5" />
                Add First Layer
              </button>
            )}
          </div>
        ) : (
          /* Clean Technical Entity Specification Sheet */
          <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-6 sm:px-8 py-7">
            <div
              className={`mx-auto flex items-start gap-8 ${
                notesMode === 'split'
                  ? 'max-w-5xl'
                  : notesHeadings.length >= 2 && notesMode === 'read'
                  ? 'max-w-5xl'
                  : 'max-w-3xl'
              }`}
            >
              <div className="flex-1 min-w-0 space-y-6">
                {/* Entity Breadcrumb, Title & Controls */}
                <div className="pb-5 border-b border-[#DFE1DC] dark:border-[#252A34] space-y-3">
                  {/* Hierarchy Breadcrumb Trail */}
                  <nav
                    aria-label="Entity hierarchy path"
                    className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[#5B6370] dark:text-[#8E98A8]"
                  >
                    <span>Root</span>
                    {breadcrumbTrail.map((crumb, idx) => {
                      const isCurrent = idx === breadcrumbTrail.length - 1;
                      return (
                        <React.Fragment key={crumb.id}>
                          <span aria-hidden="true">/</span>
                          {isCurrent ? (
                            <span className="font-mono text-[#14171C] dark:text-[#ECEFF4] font-medium">
                              {crumb.name}
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSelectEntity(crumb.id)}
                              className="font-mono hover:text-blue-600 dark:hover:text-blue-400 hover:underline cursor-pointer"
                            >
                              {crumb.name}
                            </button>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </nav>

                  <div className="flex items-center justify-between gap-4">
                    <input
                      ref={nameInputRef}
                      type="text"
                      data-tour="arch-name-input"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onBlur={() => {
                        if (nameDraft.trim() && nameDraft.trim() !== selected.name) {
                          void commitUpdate(selected, { name: nameDraft.trim() });
                        }
                      }}
                      maxLength={120}
                      className="flex-1 text-xl font-semibold font-mono tracking-tight bg-transparent text-[#14171C] dark:text-[#ECEFF4] focus:outline-none focus:border-b focus:border-blue-500"
                    />
                    <StudioTooltip label="Move entity to Workspace Trash" side="bottom">
                      <button
                        type="button"
                        onClick={() => handleArchiveSelected(selected)}
                        className="studio-btn-danger-ghost px-2.5 py-1.5 text-xs"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        Archive
                      </button>
                    </StudioTooltip>
                  </div>

                  {/* Metadata row — clean unboxed typography & unified StudioSelect controls */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 text-xs">
                    <div className="flex items-center gap-2 text-[#5B6370] dark:text-[#8E98A8]">
                      <span>Kind</span>
                      <div className="w-[126px]">
                        <StudioSelect<ArchNodeKind>
                          value={selected.kind}
                          onChange={(val) => void commitUpdate(selected, { kind: val })}
                          size="xs"
                          ariaLabel="Entity kind"
                          options={(Object.keys(KIND_LABELS) as ArchNodeKind[]).map((k) => ({
                            value: k,
                            label: KIND_LABELS[k],
                            badge: KIND_MONO_TAG[k],
                          }))}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[#5B6370] dark:text-[#8E98A8]">
                      <span>Parent</span>
                      <div className="w-[172px]">
                        <StudioSelect
                          value={selected.parentId || ''}
                          onChange={(val) => void handleMoveToParent(selected, val)}
                          size="xs"
                          ariaLabel="Move entity to parent"
                          options={validParentOptions}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[#5B6370] dark:text-[#8E98A8]">
                      <span>Status</span>
                      <div className="w-[132px]">
                        <StudioSelect<ArchStatus>
                          value={selected.status}
                          onChange={(val) => void commitUpdate(selected, { status: val })}
                          size="xs"
                          ariaLabel="Entity status"
                          options={STATUS_OPTIONS.map((s) => ({
                            value: s.id,
                            label: s.label,
                          }))}
                        />
                      </div>
                    </div>

                    <div className="flex items-center gap-2 text-[#5B6370] dark:text-[#8E98A8]">
                      <span>Owner</span>
                      <div className="w-[152px]">
                        <StudioSelect
                          value={selected.ownerUid}
                          onChange={(val) => void commitUpdate(selected, { ownerUid: val })}
                          size="xs"
                          ariaLabel="Entity owner"
                          options={[
                            { value: '', label: 'Unassigned' },
                            ...members.map((m) => ({ value: m.uid, label: m.displayName })),
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Purpose */}
                <div>
                  <label className="block text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-1.5">
                    Purpose
                  </label>
                  <textarea
                    rows={2}
                    value={purposeDraft}
                    onChange={(e) => setPurposeDraft(e.target.value)}
                    onBlur={() => {
                      if (purposeDraft !== selected.purpose) {
                        void commitUpdate(selected, { purpose: purposeDraft });
                      }
                    }}
                    maxLength={600}
                    placeholder="Concise statement of why this entity exists in the Heckmeck architecture…"
                    className="w-full px-3 py-2 text-sm rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                  />
                </div>

                {/* Responsibilities */}
                <div>
                  <label className="block text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-1.5">
                    Responsibilities (one per line)
                  </label>
                  <textarea
                    rows={3}
                    value={respText}
                    onChange={(e) => setRespText(e.target.value)}
                    onBlur={() => {
                      const arr = respText.split('\n').map((s) => s.trim()).filter(Boolean);
                      if (!stringArraysEqual(arr, selected.responsibilities)) {
                        void commitUpdate(selected, { responsibilities: arr });
                      }
                    }}
                    placeholder="Validate legal die selections&#10;Resolve tile stealing priority"
                    className="w-full px-3 py-2 text-sm rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                  />
                </div>

                {/* Fields & Methods (synced live to all linked UML boxes!) */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-1.5">
                      Fields / Attributes
                    </label>
                    <textarea
                      rows={6}
                      value={fieldsText}
                      onChange={(e) => setFieldsText(e.target.value)}
                      onBlur={() => {
                        const arr = fieldsText.split('\n').map((s) => s.trim()).filter(Boolean);
                        if (!stringArraysEqual(arr, selected.fields)) {
                          void commitUpdate(selected, { fields: arr });
                        }
                      }}
                      placeholder="- grill: Grill&#10;- activePlayerIndex: int"
                      className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-1.5">
                      Methods / Contracts
                    </label>
                    <textarea
                      rows={6}
                      data-tour="arch-methods-input"
                      value={methodsText}
                      onChange={(e) => setMethodsText(e.target.value)}
                      onBlur={() => {
                        const arr = methodsText.split('\n').map((s) => s.trim()).filter(Boolean);
                        if (!stringArraysEqual(arr, selected.methods)) {
                          void commitUpdate(selected, { methods: arr });
                        }
                      }}
                      placeholder="+ selectFace(DieFace face): TurnResult&#10;+ resolveBust(): void"
                      className="w-full px-3 py-2 text-xs font-mono rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* Dependencies */}
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] mb-2">
                    <GitBranch className="w-3.5 h-3.5 text-[#5B6370]" />
                    <span>Dependencies</span>
                  </div>
                  <div className="flex flex-wrap gap-2 mb-2">
                    {selected.dependencyIds.map((depId) => {
                      const dep = nodeMap.get(depId);
                      if (!dep) return null;
                      return (
                        <span
                          key={depId}
                          className="inline-flex items-center gap-1.5 text-xs font-mono text-[#14171C] dark:text-[#ECEFF4]"
                        >
                          <button
                            type="button"
                            onClick={() => handleSelectEntity(depId)}
                            className="text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                          >
                            {dep.name}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void commitUpdate(selected, {
                                dependencyIds: selected.dependencyIds.filter((d) => d !== depId),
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
                  <div className="max-w-[260px]">
                    <StudioSelect
                      value=""
                      placeholder="+ Add dependency…"
                      size="xs"
                      ariaLabel="Add architecture dependency"
                      onChange={(val) => {
                        if (!val || selected.dependencyIds.includes(val)) return;
                        void commitUpdate(selected, {
                          dependencyIds: [...selected.dependencyIds, val],
                        });
                      }}
                      options={activeNodes
                        .filter((n) => n.id !== selected.id && !selected.dependencyIds.includes(n.id))
                        .map((n) => ({
                          value: n.id,
                          label: n.name,
                          badge: KIND_LABELS[n.kind],
                        }))}
                    />
                  </div>
                </div>

                {/* Linked UML Canvases */}
                <div className="pt-4 border-t border-[#DFE1DC] dark:border-[#252A34]">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <h3 className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
                      Linked Design Canvases
                    </h3>
                    <button
                      type="button"
                      disabled={refreshingLinks}
                      onClick={async () => {
                        setRefreshingLinks(true);
                        try {
                          const found = await fetchLinkedCanvases(selected.id, true);
                          setLinkedCanvases(found);
                        } finally {
                          setRefreshingLinks(false);
                        }
                      }}
                      title="Refresh linked canvas scan"
                      className="inline-flex items-center gap-1 text-[11px] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] disabled:opacity-40 cursor-pointer"
                    >
                      <RefreshCw className={`w-3 h-3 ${refreshingLinks ? 'animate-spin' : ''}`} />
                      Refresh
                    </button>
                  </div>
                  {linkedCanvases.length === 0 ? (
                    <p className="text-xs text-[#5B6370] dark:text-[#8E98A8]">
                      Not yet placed on a canvas. Drag <span className="font-mono">{selected.name}</span> from the Canvas Explorer drawer to link it live.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-3">
                      {linkedCanvases.map((c, index) => (
                        <button
                          key={c.id}
                          data-tour={index === 0 ? 'arch-linked-canvas' : undefined}
                          type="button"
                          onClick={() => onOpenCanvas(c.id)}
                          className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          <span>{c.name}</span>
                          <span className="text-[#5B6370] dark:text-[#8E98A8]">/ {c.folder}</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {/* Rich Markdown Design Notes (Read / Split / Write + Toolbar + / Slash + [[ Links + Expand) */}
                <div className="pt-4 border-t border-[#DFE1DC] dark:border-[#252A34]">
                  <StudioMarkdownEditor
                    compact
                    label="Design Notes"
                    saveState={notesSaveState}
                    value={notesDraft}
                    onChange={setNotesDraft}
                    onCommit={(next) => {
                      if (next !== selected.designNotes) {
                        void commitUpdate(selected, { designNotes: next });
                      }
                    }}
                    mode={notesMode}
                    onModeChange={setNotesMode}
                    wikiTargets={wikiTargets}
                    onOpenArchEntity={(id) => handleSelectEntity(id)}
                    onOpenCanvas={onOpenCanvas}
                    maxLength={5000}
                    placeholder="Document trade-offs, invariants, Java snippets, or open questions — type / for commands or [[ to link classes…"
                    emptyHint="No design notes yet — switch to Write or Split to document invariants, trade-offs, or Java snippets."
                  />
                </div>
              </div>

              {/* Floating Table-of-Contents Outline Rail when Design Notes has >= 2 headings */}
              {notesMode === 'read' && (
                <FloatingTocRail headings={notesHeadings} scrollContainerRef={scrollContainerRef} />
              )}
            </div>
          </div>
        )}
      </main>
      <StudioContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
};
