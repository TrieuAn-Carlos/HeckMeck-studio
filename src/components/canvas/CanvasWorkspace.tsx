import { EntityHistory } from '../ui/Activity';
import { SaveIndicator } from '../ui/SaveIndicator';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import {
  Archive,
  ArrowLeftRight,
  ArrowUpRight,
  Box,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Eye,
  EyeOff,
  Folder,
  FolderOpen,
  Frame,
  GitBranch,
  Grid,
  Group,
  Hand,
  Image as ImageIcon,
  Layers,
  Link2,
  Map as MapIcon,
  Maximize2,
  Minus,
  MousePointer2,
  PanelLeft,
  Pencil,
  Plus,
  Redo2,
  Sigma,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Type,
  Undo2,
  Ungroup,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  getCachedCanvasData,
  prefetchCanvasData,
  setCachedCanvasEdges,
  setCachedCanvasElements,
} from '../../lib/studioCache';
import {
  getTutorialSandboxState,
  subscribeTutorialSandbox,
} from '../../lib/tutorialSandboxStore';
import {
  batchUpdateCanvasElements,
  createArchitectureNode,
  createCanvas,
  createCanvasEdge,
  createCanvasElement,
  deleteCanvasEdge,
  deleteCanvasElementsAndEdges,
  makeId,
  sanitizeEdgePayload,
  sanitizeElementPayload,
  updateArchitectureNode,
  updateCanvasEdge,
  updateCanvasElement,
  updateCanvasMeta,
} from '../../lib/workspaceService';
import { requestVersionCheck } from '../../lib/appVersion';
import {
  buildEdgePath,
  buildLiveConnectPreviewPath,
  buildStandaloneCanvasSvg,
  computeParallelEdgeMap,
  computeSnapAndGuides,
  downloadPngFromSvg,
  downloadSvgFile,
  findMagneticConnectTarget,
  getEdgeMarkerIds,
  pointsToSvgPath,
  resolveElementDisplay,
  type MagneticTargetResult,
  type ParallelEdgeSlot,
  type Point,
  type SnapGuide,
} from '../../lib/canvasGeometry';
import {
  DEFAULT_CANVAS_FOLDERS,
  WORKSPACE_ID,
  type AnchorSide,
  type ArchitectureNode,
  type CanvasEdge,
  type CanvasElement,
  type CanvasElementKind,
  type CanvasMeta,
  type CanvasTool,
  type EdgeRelationType,
  type ElementConflict,
  type LocalViewport,
  type WorkItem,
  type WorkspaceMember,
} from '../../types/studio';
import { CanvasElementsLayer } from './CanvasElementsLayer';
import { CanvasTasks } from './CanvasTasks';
import { CanvasInspector } from './CanvasInspector';
import {
  StudioSelect,
  UML_RELATION_META,
  UML_RELATION_SELECT_OPTIONS,
  UmlRelationGlyph,
} from './StudioSelect';
import { getErrorMessage, useStudioFeedback } from '../ui/StudioFeedback';
import { StudioTooltip } from '../ui/StudioTooltip';
import { StudioContextMenu, type ContextMenuItem, type ContextMenuState } from '../ui/StudioContextMenu';
import { useResizablePanel } from '../ui/StudioResizeHandle';
import { computeCanvasArrowAction } from '../../lib/studioNavigation';

/**
 * Blurs the open inline editor so its onBlur saves the text. Unmounting it directly (by clearing
 * editingId) never fires onBlur in React, which silently dropped whatever was typed.
 */
function finishInlineEdit(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.hasAttribute('data-inline-editor')) active.blur();
}

interface CanvasWorkspaceProps {
  uid: string;
  canvases: CanvasMeta[];
  activeCanvasId: string | null;
  onSelectCanvas: (canvasId: string) => void;
  archNodes: ArchitectureNode[];
  isDark: boolean;
  onOpenArchEntity: (archId: string) => void;
  members: WorkspaceMember[];
  practiceItems?: WorkItem[];
  onOpenTask: (id: string) => void;
  onToggleStudioNav: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onGoBack?: () => void;
  onGoForward?: () => void;
  practiceMode?: boolean;
}

interface HistoryAction {
  undo: () => Promise<void>;
  redo: () => Promise<void>;
}

const GRID_SIZE = 16;

/** Stable deep comparison for undo guards (Firestore map key order is not guaranteed). */
function stableJson(v: unknown): string {
  if (v === undefined) return 'null';
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(',')}}`;
}

/**
 * Does the live value still equal what this client wrote? For style, only the sub-keys this
 * client actually set are compared.
 */
function historyValueMatches(current: unknown, canonical: unknown, raw: unknown): boolean {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && current && typeof current === 'object') {
    const cur = current as Record<string, unknown>;
    const can = (canonical ?? {}) as Record<string, unknown>;
    return Object.keys(raw as Record<string, unknown>).every((k) => stableJson(cur[k]) === stableJson(can[k]));
  }
  return stableJson(current) === stableJson(canonical);
}

function loadLocalViewport(canvasId: string | null): LocalViewport {
  if (!canvasId) return { panX: 60, panY: 60, zoom: 1 };
  try {
    const raw = localStorage.getItem(`heckmeck-vp-${canvasId}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed.panX === 'number' && typeof parsed.panY === 'number' && typeof parsed.zoom === 'number') {
        return {
          panX: parsed.panX,
          panY: parsed.panY,
          zoom: Math.max(0.2, Math.min(2.5, parsed.zoom)),
        };
      }
    }
  } catch {
    // ignore storage errors
  }
  return { panX: 60, panY: 60, zoom: 1 };
}

interface CanvasEdgeItemProps {
  edge: CanvasEdge;
  sourceEl: CanvasElement;
  targetEl: CanvasElement;
  parallelSlot?: ParallelEdgeSlot;
  obstacles: CanvasElement[];
  isSelected: boolean;
  edgeStroke: string;
  isDark: boolean;
  onSelectEdge: (edgeId: string) => void;
  onStartReattach: (e: React.PointerEvent, edgeId: string, endpoint: 'source' | 'target') => void;
  onContextMenuEdge?: (e: React.MouseEvent, edgeId: string) => void;
}

const CanvasEdgeItem = React.memo<CanvasEdgeItemProps>(
  ({
    edge,
    sourceEl,
    targetEl,
    parallelSlot,
    obstacles,
    isSelected,
    edgeStroke,
    isDark,
    onSelectEdge,
    onStartReattach,
    onContextMenuEdge,
  }) => {
    const geom = buildEdgePath(edge, sourceEl, targetEl, {
      parallelIndex: parallelSlot?.index,
      parallelCount: parallelSlot?.count,
      obstacles,
    });
    const markers = getEdgeMarkerIds(edge.relationType);

    return (
      <g
        className="pointer-events-auto cursor-pointer"
        onContextMenu={(e) => {
          if (!onContextMenuEdge) return;
          e.preventDefault();
          e.stopPropagation();
          onContextMenuEdge(e, edge.id);
        }}
      >
        {/* Wide invisible hit target */}
        <path
          d={geom.d}
          fill="none"
          stroke="transparent"
          strokeWidth={14}
          onPointerDown={(e) => {
            if (e.button === 2) {
              e.stopPropagation();
              return;
            }
            e.stopPropagation();
            onSelectEdge(edge.id);
          }}
        />
        {isSelected && (
          <path
            d={geom.d}
            fill="none"
            stroke="#3B82F6"
            strokeOpacity={0.22}
            strokeWidth={6}
            strokeLinejoin="round"
            pointerEvents="none"
          />
        )}
        <path
          d={geom.d}
          fill="none"
          stroke={isSelected ? '#3B82F6' : edgeStroke}
          strokeWidth={isSelected ? 2.1 : 1.55}
          strokeLinejoin="round"
          strokeDasharray={markers.dashed ? '6 4' : undefined}
          markerStart={markers.markerStart}
          markerEnd={markers.markerEnd}
        />
        {isSelected && (
          <>
            <circle
              cx={geom.start.x}
              cy={geom.start.y}
              r={5}
              fill={isDark ? '#0D0F12' : '#FFFFFF'}
              stroke="#3B82F6"
              strokeWidth={2}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                e.stopPropagation();
                onStartReattach(e, edge.id, 'source');
              }}
            />
            <circle
              cx={geom.end.x}
              cy={geom.end.y}
              r={5}
              fill={isDark ? '#0D0F12' : '#FFFFFF'}
              stroke="#3B82F6"
              strokeWidth={2}
              className="cursor-grab active:cursor-grabbing"
              onPointerDown={(e) => {
                e.stopPropagation();
                onStartReattach(e, edge.id, 'target');
              }}
            />
          </>
        )}
        {edge.label && (
          <g transform={`translate(${geom.mid.x}, ${geom.mid.y - 8})`}>
            <text
              textAnchor="middle"
              fontSize={11}
              fontFamily="Plus Jakarta Sans, sans-serif"
              paintOrder="stroke"
              stroke={isDark ? '#0D0F12' : '#F6F6F4'}
              strokeWidth={4}
              fill={isSelected ? '#3B82F6' : isDark ? '#9BA5B5' : '#4B5563'}
            >
              {edge.label}
            </text>
          </g>
        )}
        {edge.sourceMultiplicity && (
          <text
            x={geom.srcOffset.x}
            y={geom.srcOffset.y - 5}
            textAnchor="middle"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
            fill={isDark ? '#8E98A8' : '#5B6370'}
          >
            {edge.sourceMultiplicity}
          </text>
        )}
        {edge.targetMultiplicity && (
          <text
            x={geom.tgtOffset.x}
            y={geom.tgtOffset.y - 5}
            textAnchor="middle"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
            fill={isDark ? '#8E98A8' : '#5B6370'}
          >
            {edge.targetMultiplicity}
          </text>
        )}
      </g>
    );
  }
);
CanvasEdgeItem.displayName = 'CanvasEdgeItem';

export const CanvasWorkspace: React.FC<CanvasWorkspaceProps> = ({
  uid,
  canvases,
  activeCanvasId,
  onSelectCanvas,
  archNodes,
  isDark,
  onOpenArchEntity,
  onToggleStudioNav, members, practiceItems, onOpenTask,
  canGoBack = false,
  canGoForward = false,
  onGoBack,
  onGoForward,
  practiceMode = false,
}) => {
  const { toast, registerDirtyDraft } = useStudioFeedback();
  const {
    width: explorerWidth,
    isDragging: resizingExplorer,
    startResize: startResizeExplorer,
    resetWidth: resetExplorerWidth,
  } = useResizablePanel('heckmeck-canvas-explorer-w', 268, 212, 420);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const activeCanvases = useMemo(() => canvases.filter((c) => !c.archived), [canvases]);
  const currentCanvas = activeCanvases.find((c) => c.id === activeCanvasId) || activeCanvases[0] || null;
  const effectiveCanvasId = currentCanvas?.id || null;

  // --- Shared Firestore canvas data (per-object subcollections, hydrated instantly from warm cache) ---
  const [elements, setElements] = useState<CanvasElement[]>(
    () => practiceMode ? [] : getCachedCanvasData(effectiveCanvasId)?.elements || []
  );
  const [edges, setEdges] = useState<CanvasEdge[]>(
    () => practiceMode ? [] : getCachedCanvasData(effectiveCanvasId)?.edges || []
  );
  // Keep failed operations visible until that same operation is retried.
  const [saves, setSaves] = useState<Map<symbol, { canvas: string | null; failed: boolean }>>(new Map());
  const currentSaves = Array.from(saves.values()).filter(save => save.canvas === effectiveCanvasId);

  // --- Strictly Local Per-User UI State (NEVER synced to Firestore) ---
  const [viewport, setViewport] = useState<LocalViewport>(() => loadLocalViewport(effectiveCanvasId));
  const [tool, setTool] = useState<CanvasTool>('select');
  const [defaultEdgeType, setDefaultEdgeType] = useState<EdgeRelationType>('association');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inlineDirty, setInlineDirty] = useState(false);
  const inlineCommitRef = useRef<Promise<void>>(Promise.resolve());

  // Progressive disclosure defaults: BOTH Explorer and Inspector start COLLAPSED!
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [explorerTab, setExplorerTab] = useState<'canvases' | 'arch'>('canvases');
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [snapToGrid, setSnapToGrid] = useState(true);
  const [distractionFree, setDistractionFree] = useState(false);
  const [umlMenuOpen, setUmlMenuOpen] = useState(false);
  const [diagramMenuOpen, setDiagramMenuOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  // Local transient 60fps interaction states (zero Firestore writes while dragging/drawing)
  const [draftBoxes, setDraftBoxes] = useState<Record<string, { x: number; y: number; width: number; height: number }>>({});
  const [guides, setGuides] = useState<SnapGuide[]>([]);
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);
  const [drawingPts, setDrawingPts] = useState<Point[] | null>(null);
  const [connecting, setConnecting] = useState<{
    fromId: string;
    fromSide: AnchorSide;
    cursor: Point;
    snappedTarget: MagneticTargetResult | null;
    mode: 'create' | 'reattach-source' | 'reattach-target';
    reattachEdgeId?: string;
    stickyClick?: boolean;
  } | null>(null);
  const [conflict, setConflict] = useState<ElementConflict | null>(null);

  // Local per-user Undo/Redo stacks
  const [undoStack, setUndoStack] = useState<HistoryAction[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryAction[]>([]);

  // Explorer creation form state
  const [newCanvasName, setNewCanvasName] = useState('');
  const [newCanvasFolder, setNewCanvasFolder] = useState<string>(DEFAULT_CANVAS_FOLDERS[0]);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [spaceHeld, setSpaceHeld] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const activeInteractionRef = useRef<string | null>(null);
  // Text the inline editor started from: a conflict is only raised when a teammate changes this
  // text, not when they merely move or restyle the element being edited.
  const editingBaseRevRef = useRef<{ id: string; rev: number; title: string; body: string } | null>(null);

  const archMap = useMemo(() => new Map(archNodes.map((a) => [a.id, a])), [archNodes]);

  // Live refs so memoized element/edge callbacks keep stable identities at 60fps
  const elementsRef = useRef(elements);
  elementsRef.current = elements;
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const snapToGridRef = useRef(snapToGrid);
  snapToGridRef.current = snapToGrid;
  const connectingRef = useRef(connecting);
  connectingRef.current = connecting;
  const archMapRef = useRef(archMap);
  archMapRef.current = archMap;
  const effectiveCanvasIdRef = useRef(effectiveCanvasId);
  effectiveCanvasIdRef.current = effectiveCanvasId;
  const defaultEdgeTypeRef = useRef(defaultEdgeType);
  defaultEdgeTypeRef.current = defaultEdgeType;

  // Restore strictly personal local viewport when switching canvases
  useEffect(() => {
    setViewport(loadLocalViewport(effectiveCanvasId));
    setSelectedIds(new Set());
    setSelectedEdgeId(null);
    setInspectorOpen(false);
    setEditingId(null);
    setDraftBoxes({});
    setUndoStack([]);
    setRedoStack([]);
    setConflict(null);
  }, [effectiveCanvasId]);

  // Persist strictly personal local viewport to browser localStorage (throttled)
  useEffect(() => {
    if (!effectiveCanvasId) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(`heckmeck-vp-${effectiveCanvasId}`, JSON.stringify(viewport));
      } catch {
        // ignore quota
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [effectiveCanvasId, viewport]);

  // Subscribe ONLY to active canvas's per-object subcollections (or isolated client practice store)
  useEffect(() => {
    if (!effectiveCanvasId) {
      setElements([]);
      setEdges([]);
      return;
    }

    if (practiceMode) {
      const syncFromPractice = () => {
        const sb = getTutorialSandboxState();
        setElements(sb?.elementsByCanvas[effectiveCanvasId] || []);
        setEdges(sb?.edgesByCanvas[effectiveCanvasId] || []);
      };
      syncFromPractice();
      return subscribeTutorialSandbox(syncFromPractice);
    }

    // Synchronously show cached elements/edges on frame 0 while live snapshot reconciles
    const warm = getCachedCanvasData(effectiveCanvasId);
    if (warm) {
      setElements(warm.elements);
      setEdges(warm.edges);
    } else {
      setElements([]);
      setEdges([]);
    }

    const elPath = `workspaces/${WORKSPACE_ID}/canvases/${effectiveCanvasId}/elements`;
    const edPath = `workspaces/${WORKSPACE_ID}/canvases/${effectiveCanvasId}/edges`;

    const unsubEl = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases', effectiveCanvasId, 'elements'), limit(250)),
      (snap) => {
        const next = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CanvasElement, 'id'>) }));
        // Same-object conflict check if user is currently editing a specific element
        if (editingBaseRevRef.current) {
          const base = editingBaseRevRef.current;
          const remote = next.find((e) => e.id === base.id);
          const textChanged = remote && (remote.title !== base.title || remote.body !== base.body);
          if (remote && remote.rev > base.rev && remote.updatedBy !== uid && textChanged) {
            // Advance the base so the same remote change is reported once.
            editingBaseRevRef.current = { id: base.id, rev: remote.rev, title: remote.title, body: remote.body };
            setConflict({
              elementId: base.id,
              elementTitle: remote.title || remote.kind,
              localDraft: {},
              remoteVersion: remote,
            });
          }
        }
        setCachedCanvasElements(effectiveCanvasId, next);
        setElements(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, elPath)
    );

    const unsubEd = onSnapshot(
      query(collection(db, 'workspaces', WORKSPACE_ID, 'canvases', effectiveCanvasId, 'edges'), limit(250)),
      (snap) => {
        const nextEdges = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CanvasEdge, 'id'>) }));
        setCachedCanvasEdges(effectiveCanvasId, nextEdges);
        setEdges(nextEdges);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, edPath)
    );

    return () => {
      unsubEl();
      unsubEd();
    };
  }, [effectiveCanvasId, uid, practiceMode]);

  // Merge live Firestore elements with local 60fps drag/resize drafts
  const renderedElements = useMemo(() => {
    return elements.map((el) => {
      const draft = draftBoxes[el.id];
      return draft ? { ...el, ...draft } : el;
    });
  }, [elements, draftBoxes]);

  const elementMap = useMemo(() => new Map(renderedElements.map((e) => [e.id, e])), [renderedElements]);
  const parallelEdgeMap = useMemo(() => computeParallelEdgeMap(edges), [edges]);
  const edgesRef = useRef(edges);
  edgesRef.current = edges;

  const selectedElements = useMemo(
    () => renderedElements.filter((e) => selectedIds.has(e.id)),
    [renderedElements, selectedIds]
  );
  const selectedEdge = useMemo(
    () => edges.find((e) => e.id === selectedEdgeId) || null,
    [edges, selectedEdgeId]
  );
  const selectedEdgeGeom = useMemo(() => {
    if (!selectedEdge) return null;
    const s = elementMap.get(selectedEdge.sourceId);
    const t = elementMap.get(selectedEdge.targetId);
    if (!s || !t) return null;
    const slot = parallelEdgeMap.get(selectedEdge.id);
    return buildEdgePath(selectedEdge, s, t, {
      parallelIndex: slot?.index,
      parallelCount: slot?.count,
      obstacles: renderedElements,
    });
  }, [selectedEdge, elementMap, parallelEdgeMap, renderedElements]);

  // Auto-hide inspector when nothing is selected
  useEffect(() => {
    if (selectedIds.size === 0 && !selectedEdgeId) {
      setInspectorOpen(false);
    }
  }, [selectedIds.size, selectedEdgeId]);

  const pushHistory = useCallback((action: HistoryAction) => {
    setUndoStack((prev) => [...prev.slice(-39), action]);
    setRedoStack([]);
  }, []);

  const runSave = useCallback(
    async (fn: () => Promise<void>, token = Symbol(), canvas = effectiveCanvasIdRef.current) => {
      setSaves(prev => new Map(prev).set(token, { canvas, failed: false }));
      try {
        await fn();
        setSaves(prev => {
          const next = new Map(prev);
          next.delete(token);
          return next;
        });
      } catch (err) {
        setSaves(prev => new Map(prev).set(token, { canvas, failed: true }));
        requestVersionCheck(); // an outdated tab is a common cause of rejected writes
        toast({
          message: 'Canvas change could not be saved',
          description: getErrorMessage(err),
          tone: 'error',
          action: {
            label: 'Retry',
            onClick: () => runSave(fn, token, canvas),
          },
        });
      }
    },
    [toast]
  );

  // ---------- Teammate-aware undo/redo ----------
  // Undo and redo only touch fields that still hold the value this client wrote. If a teammate
  // changed a field (or deleted the item) since, that part is skipped instead of overwritten.
  const notifyHistorySkipped = useCallback(() => {
    toast({
      message: 'Part of this undo was skipped',
      description: 'A teammate changed or removed those items after you did, so their work was kept.',
      tone: 'warning',
    });
  }, [toast]);

  const guardedElementWrites = useCallback(
    async (
      canvasId: string,
      writes: Array<{ id: string; expect: Partial<CanvasElement>; apply: Partial<CanvasElement> }>
    ) => {
      const items: { id: string; updates: Partial<CanvasElement> }[] = [];
      let skipped = false;
      for (const w of writes) {
        const cur = elementsRef.current.find((e) => e.id === w.id);
        if (!cur) {
          skipped = true;
          continue;
        }
        const expect = sanitizeElementPayload(w.expect);
        const patch: Record<string, unknown> = {};
        for (const k of Object.keys(w.apply) as (keyof CanvasElement)[]) {
          if (k === 'rev') continue;
          if (k in expect && !historyValueMatches(cur[k], expect[k], (w.expect as Record<string, unknown>)[k])) {
            skipped = true;
            continue;
          }
          patch[k] = w.apply[k];
        }
        if (Object.keys(patch).length > 0) items.push({ id: w.id, updates: patch as Partial<CanvasElement> });
      }
      if (items.length === 1) await runSave(() => updateCanvasElement(uid, canvasId, items[0].id, items[0].updates));
      else if (items.length > 1) await runSave(() => batchUpdateCanvasElements(uid, canvasId, items));
      if (skipped) notifyHistorySkipped();
    },
    [notifyHistorySkipped, runSave, uid]
  );

  const guardedEdgeWrite = useCallback(
    async (canvasId: string, id: string, expect: Partial<CanvasEdge>, apply: Partial<CanvasEdge>) => {
      const cur = edgesRef.current.find((e) => e.id === id);
      if (!cur) {
        notifyHistorySkipped();
        return;
      }
      const canonical = sanitizeEdgePayload(expect);
      const patch: Record<string, unknown> = {};
      let skipped = false;
      for (const k of Object.keys(apply) as (keyof CanvasEdge)[]) {
        if (k === 'rev') continue;
        if (k in canonical && !historyValueMatches(cur[k], canonical[k], undefined)) {
          skipped = true;
          continue;
        }
        patch[k] = apply[k];
      }
      if (Object.keys(patch).length > 0) {
        await runSave(() => updateCanvasEdge(uid, canvasId, id, patch as Partial<CanvasEdge>));
      }
      if (skipped) notifyHistorySkipped();
    },
    [notifyHistorySkipped, runSave, uid]
  );

  /** Delete items this client created/restored, unless a teammate has edited them since. */
  const guardedDelete = useCallback(
    async (canvasId: string, elementIds: string[], edgeIds: string[]) => {
      const mine = <T extends { id: string; updatedBy?: string }>(list: T[], ids: string[]) =>
        ids.filter((id) => {
          const cur = list.find((x) => x.id === id);
          return cur ? cur.updatedBy === uid : false;
        });
      const els = mine(elementsRef.current, elementIds);
      const eds = mine(edgesRef.current, edgeIds);
      const keptEls = new Set(elementIds.filter((id) => !els.includes(id)));
      // Never leave an edge pointing at an element that stays.
      const safeEdges = eds.filter((edId) => {
        const ed = edgesRef.current.find((x) => x.id === edId);
        return ed ? !keptEls.has(ed.sourceId) && !keptEls.has(ed.targetId) : false;
      });
      const presentEls = elementIds.filter((id) => elementsRef.current.some((x) => x.id === id));
      const presentEds = edgeIds.filter((id) => edgesRef.current.some((x) => x.id === id));
      if (els.length > 0 || safeEdges.length > 0) {
        await runSave(() =>
          els.length === 0 && safeEdges.length === 1
            ? deleteCanvasEdge(canvasId, safeEdges[0])
            : deleteCanvasElementsAndEdges(canvasId, els, safeEdges)
        );
      }
      if (els.length < presentEls.length || safeEdges.length < presentEds.length) notifyHistorySkipped();
    },
    [notifyHistorySkipped, runSave, uid]
  );

  /** Re-create deleted items, skipping any that exist again or whose connector ends are gone. */
  const guardedRestore = useCallback(
    async (
      canvasId: string,
      els: Array<Omit<CanvasElement, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>>,
      eds: Array<Omit<CanvasEdge, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>>
    ) => {
      const existingEls = new Set(elementsRef.current.map((e) => e.id));
      const existingEds = new Set(edgesRef.current.map((e) => e.id));
      const elToCreate = els.filter((e) => !existingEls.has(e.id));
      const willExist = new Set([...existingEls, ...elToCreate.map((e) => e.id)]);
      const edToCreate = eds.filter(
        (e) => !existingEds.has(e.id) && willExist.has(e.sourceId) && willExist.has(e.targetId)
      );
      if (elToCreate.length > 0 || edToCreate.length > 0) {
        await runSave(async () => {
          for (const el of elToCreate) await createCanvasElement(uid, canvasId, { ...el, rev: 1 });
          for (const ed of edToCreate) await createCanvasEdge(uid, canvasId, { ...ed, rev: 1 });
        });
      }
      if (elToCreate.length < els.length || edToCreate.length < eds.length) notifyHistorySkipped();
    },
    [notifyHistorySkipped, runSave, uid]
  );

  const screenToCanvas = useCallback((clientX: number, clientY: number): Point => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const vp = viewportRef.current;
    return {
      x: (clientX - rect.left - vp.panX) / vp.zoom,
      y: (clientY - rect.top - vp.panY) / vp.zoom,
    };
  }, []);

  // Create element helper
  const spawnElement = useCallback(
    async (kind: CanvasElementKind, x: number, y: number, extra?: Partial<CanvasElement>) => {
      if (!effectiveCanvasId) return;
      const defaults: Record<CanvasElementKind, { w: number; h: number; title: string; body: string }> = {
        'uml-class': { w: 230, h: 150, title: 'NewClass', body: '' },
        'uml-interface': { w: 230, h: 130, title: 'NewInterface', body: '«interface»' },
        'uml-enum': { w: 210, h: 130, title: 'NewEnum', body: '«enumeration»' },
        'sequence-lifeline': { w: 140, h: 280, title: ':Participant', body: '' },
        'state-node': { w: 170, h: 72, title: 'State', body: '' },
        'activity-node': { w: 150, h: 48, title: 'Action', body: '' },
        'arch-layer': { w: 520, h: 220, title: 'Architectural Layer', body: '' },
        flowchart: { w: 170, h: 76, title: 'Process Step', body: '' },
        sticky: { w: 190, h: 140, title: '', body: '' },
        text: { w: 180, h: 44, title: '', body: 'Annotation' },
        math: { w: 240, h: 64, title: '', body: 'P(\\text{bust}) = (k/6)^n' },
        path: { w: 120, h: 80, title: '', body: '' },
        image: { w: 260, h: 180, title: 'Reference Image', body: '' },
        frame: { w: 480, h: 320, title: 'Frame', body: '' },
      };
      const d = defaults[kind];
      const snappedX = snapToGrid ? Math.round(x / GRID_SIZE) * GRID_SIZE : Math.round(x);
      const snappedY = snapToGrid ? Math.round(y / GRID_SIZE) * GRID_SIZE : Math.round(y);
      const id = makeId('el');
      const newEl: Omit<CanvasElement, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'> = {
        id,
        kind,
        x: extra?.x ?? snappedX,
        y: extra?.y ?? snappedY,
        width: extra?.width ?? d.w,
        height: extra?.height ?? d.h,
        zIndex: kind === 'frame' || kind === 'arch-layer' ? 0 : Math.max(2, elements.length + 2),
        groupId: extra?.groupId ?? '',
        archEntityId: extra?.archEntityId ?? '',
        title: extra?.title ?? d.title,
        body: extra?.body ?? d.body,
        umlFields: extra?.umlFields ?? (kind === 'uml-class' ? ['- field: Type'] : []),
        umlMethods: extra?.umlMethods ?? (kind.startsWith('uml-') ? ['+ execute(): void'] : []),
        pathData: extra?.pathData ?? '',
        imageUrl: extra?.imageUrl ?? '',
        style: extra?.style ?? { fill: '', stroke: '', shapeVariant: '', collapsed: false },
        rev: 1,
      };
      await runSave(() => createCanvasElement(uid, effectiveCanvasId, newEl));
      setSelectedIds(new Set([id]));
      setSelectedEdgeId(null);
      if (kind !== 'path') {
        setTool('select');
      }
      pushHistory({
        undo: () => guardedDelete(effectiveCanvasId, [id], []),
        redo: () => guardedRestore(effectiveCanvasId, [newEl], []),
      });
    },
    [effectiveCanvasId, elements.length, guardedDelete, guardedRestore, pushHistory, runSave, snapToGrid, uid]
  );

  // Update element with history
  const handleUpdateElement = useCallback(
    async (id: string, updates: Partial<CanvasElement>) => {
      if (!effectiveCanvasId) return;
      const prev = elements.find((e) => e.id === id);
      await runSave(() => updateCanvasElement(uid, effectiveCanvasId, id, updates));
      if (prev) {
        const revert: Partial<CanvasElement> = {};
        for (const k of Object.keys(updates) as (keyof CanvasElement)[]) {
          (revert as Record<string, unknown>)[k] = prev[k];
        }
        const applied: Partial<CanvasElement> = { ...updates };
        delete applied.rev;
        delete revert.rev;
        pushHistory({
          undo: () => guardedElementWrites(effectiveCanvasId, [{ id, expect: applied, apply: revert }]),
          redo: () => guardedElementWrites(effectiveCanvasId, [{ id, expect: revert, apply: applied }]),
        });
      }
    },
    [effectiveCanvasId, elements, guardedElementWrites, pushHistory, runSave, uid]
  );

  const handleDeleteEdgeById = useCallback(
    async (edgeId: string) => {
      if (!effectiveCanvasId) return;
      const targetEdge = edges.find((e) => e.id === edgeId);
      setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
      await runSave(() => deleteCanvasEdge(effectiveCanvasId, edgeId));
      if (targetEdge) {
        const restore = () => guardedRestore(effectiveCanvasId, [], [targetEdge]);
        pushHistory({
          undo: restore,
          redo: () => guardedDelete(effectiveCanvasId, [], [targetEdge.id]),
        });
        toast({
          message: 'Removed UML connector',
          action: { label: 'Undo', onClick: restore },
        });
      }
    },
    [edges, effectiveCanvasId, guardedDelete, guardedRestore, pushHistory, runSave, toast]
  );

  const handleDeleteSelected = useCallback(async () => {
    if (!effectiveCanvasId) return;
    if (selectedEdgeId) {
      await handleDeleteEdgeById(selectedEdgeId);
      return;
    }
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    const removedEls = elements.filter((e) => selectedIds.has(e.id));
    const connectedEdges = edges.filter((ed) => selectedIds.has(ed.sourceId) || selectedIds.has(ed.targetId));
    const edgeIds = connectedEdges.map((e) => e.id);
    setSelectedIds(new Set());
    await runSave(() => deleteCanvasElementsAndEdges(effectiveCanvasId, ids, edgeIds));
    const restoreAll = () => guardedRestore(effectiveCanvasId, removedEls, connectedEdges);
    pushHistory({
      undo: restoreAll,
      redo: () => guardedDelete(effectiveCanvasId, ids, edgeIds),
    });
    toast({
      message:
        ids.length === 1
          ? `Deleted "${removedEls[0]?.title || removedEls[0]?.kind || 'item'}"`
          : `Deleted ${ids.length} canvas items`,
      action: { label: 'Undo', onClick: restoreAll },
    });
  }, [edges, effectiveCanvasId, elements, guardedDelete, guardedRestore, handleDeleteEdgeById, pushHistory, runSave, selectedEdgeId, selectedIds, toast]);

  const handleDuplicateSelected = useCallback(async () => {
    if (!effectiveCanvasId || selectedIds.size === 0) return;
    const created: string[] = [];
    await runSave(async () => {
      for (const el of selectedElements) {
        const id = makeId('el');
        created.push(id);
        await createCanvasElement(uid, effectiveCanvasId, {
          ...el,
          id,
          x: el.x + 28,
          y: el.y + 28,
          groupId: '',
          rev: 1,
        });
      }
    });
    setSelectedIds(new Set(created));
  }, [effectiveCanvasId, runSave, selectedElements, selectedIds.size, uid]);

  const handleGroupSelected = useCallback(async () => {
    if (!effectiveCanvasId || selectedIds.size < 2) return;
    const gid = makeId('grp');
    await runSave(() =>
      batchUpdateCanvasElements(
        uid,
        effectiveCanvasId,
        selectedElements.map((e) => ({ id: e.id, updates: { groupId: gid, rev: e.rev + 1 } }))
      )
    );
  }, [effectiveCanvasId, runSave, selectedElements, selectedIds.size, uid]);

  const handleUngroupSelected = useCallback(async () => {
    if (!effectiveCanvasId || selectedIds.size === 0) return;
    await runSave(() =>
      batchUpdateCanvasElements(
        uid,
        effectiveCanvasId,
        selectedElements.map((e) => ({ id: e.id, updates: { groupId: '', rev: e.rev + 1 } }))
      )
    );
  }, [effectiveCanvasId, runSave, selectedElements, selectedIds.size, uid]);

  const handleAlignSelected = useCallback(
    async (mode: 'left' | 'centerX' | 'top' | 'distributeH') => {
      if (!effectiveCanvasId || selectedElements.length < 2) return;
      const items: { id: string; updates: Partial<CanvasElement> }[] = [];
      if (mode === 'left') {
        const minX = Math.min(...selectedElements.map((e) => e.x));
        selectedElements.forEach((e) => items.push({ id: e.id, updates: { x: minX, rev: e.rev + 1 } }));
      } else if (mode === 'top') {
        const minY = Math.min(...selectedElements.map((e) => e.y));
        selectedElements.forEach((e) => items.push({ id: e.id, updates: { y: minY, rev: e.rev + 1 } }));
      } else if (mode === 'centerX') {
        const avg = selectedElements.reduce((s, e) => s + e.x + e.width / 2, 0) / selectedElements.length;
        selectedElements.forEach((e) =>
          items.push({ id: e.id, updates: { x: Math.round(avg - e.width / 2), rev: e.rev + 1 } })
        );
      } else if (mode === 'distributeH' && selectedElements.length >= 3) {
        const sorted = [...selectedElements].sort((a, b) => a.x - b.x);
        const first = sorted[0];
        const last = sorted[sorted.length - 1];
        const span = last.x - first.x;
        const step = span / (sorted.length - 1);
        sorted.forEach((e, idx) =>
          items.push({ id: e.id, updates: { x: Math.round(first.x + idx * step), rev: e.rev + 1 } })
        );
      }
      await runSave(() => batchUpdateCanvasElements(uid, effectiveCanvasId, items));
    },
    [effectiveCanvasId, runSave, selectedElements, uid]
  );

  const handleUndo = useCallback(async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack((s) => s.slice(0, -1));
    await last.undo();
    setRedoStack((s) => [...s.slice(-39), last]);
  }, [undoStack]);

  const handleRedo = useCallback(async () => {
    const last = redoStack[redoStack.length - 1];
    if (!last) return;
    setRedoStack((s) => s.slice(0, -1));
    await last.redo();
    setUndoStack((s) => [...s.slice(-39), last]);
  }, [redoStack]);

  const handleFitView = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect || elements.length === 0) {
      setViewport({ panX: 60, panY: 60, zoom: 1 });
      return;
    }
    const minX = Math.min(...elements.map((e) => e.x));
    const minY = Math.min(...elements.map((e) => e.y));
    const maxX = Math.max(...elements.map((e) => e.x + e.width));
    const maxY = Math.max(...elements.map((e) => e.y + e.height));
    const pad = 96;
    const zoom = Math.max(
      0.3,
      Math.min(1.25, Math.min((rect.width - pad * 2) / Math.max(1, maxX - minX), (rect.height - pad * 2) / Math.max(1, maxY - minY)))
    );
    const panX = rect.width / 2 - ((minX + maxX) / 2) * zoom;
    const panY = rect.height / 2 - ((minY + maxY) / 2) * zoom;
    setViewport({ panX, panY, zoom });
  }, [elements]);

  const handleResetZoom = useCallback(() => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) {
      setViewport((v) => ({ ...v, zoom: 1 }));
      return;
    }
    setViewport((v) => {
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const scaleChange = 1 / v.zoom;
      return {
        zoom: 1,
        panX: cx - (cx - v.panX) * scaleChange,
        panY: cy - (cy - v.panY) * scaleChange,
      };
    });
  }, []);

  // Arrow-key nudging moves elements instantly but saves once per burst: holding a key must never
  // become one Firestore write (and one undo step) per key repeat.
  const pendingNudgeRef = useRef<{
    canvasId: string;
    boxes: Map<string, { fromX: number; fromY: number; x: number; y: number; rev: number }>;
    timer: number;
  } | null>(null);

  const flushNudge = useCallback(() => {
    const pending = pendingNudgeRef.current;
    if (!pending) return;
    pendingNudgeRef.current = null;
    window.clearTimeout(pending.timer);
    const { canvasId } = pending;
    const boxes = Array.from(pending.boxes.entries()).filter(([, b]) => b.x !== b.fromX || b.y !== b.fromY);
    if (boxes.length === 0) return;
    void runSave(() =>
      batchUpdateCanvasElements(
        uid,
        canvasId,
        boxes.map(([id, b]) => ({ id, updates: { x: b.x, y: b.y } }))
      )
    );
    const to = (id: string, b: { x: number; y: number }) => ({ x: b.x, y: b.y });
    const from = (id: string, b: { fromX: number; fromY: number }) => ({ x: b.fromX, y: b.fromY });
    pushHistory({
      undo: () =>
        guardedElementWrites(canvasId, boxes.map(([id, b]) => ({ id, expect: to(id, b), apply: from(id, b) }))),
      redo: () =>
        guardedElementWrites(canvasId, boxes.map(([id, b]) => ({ id, expect: from(id, b), apply: to(id, b) }))),
    });
  }, [guardedElementWrites, pushHistory, runSave, uid]);

  const cancelPendingNudge = useCallback((): boolean => {
    const pending = pendingNudgeRef.current;
    if (!pending) return false;
    pendingNudgeRef.current = null;
    window.clearTimeout(pending.timer);
    setElements((prev) =>
      prev.map((el) => {
        const box = pending.boxes.get(el.id);
        return box ? { ...el, x: box.fromX, y: box.fromY } : el;
      })
    );
    return true;
  }, []);

  const nudgeSelected = useCallback(
    (dx: number, dy: number) => {
      const canvasId = effectiveCanvasIdRef.current;
      if (!canvasId) return;
      const selected = selectedIdsRef.current;
      const current = pendingNudgeRef.current;
      if (
        current &&
        (current.canvasId !== canvasId ||
          current.boxes.size !== selected.size ||
          !Array.from(selected).every((id) => current.boxes.has(id)))
      ) {
        flushNudge();
      }
      let pending = pendingNudgeRef.current;
      if (!pending) {
        const boxes = new Map(
          elementsRef.current
            .filter((el) => selected.has(el.id))
            .map((el) => [el.id, { fromX: el.x, fromY: el.y, x: el.x, y: el.y, rev: el.rev }])
        );
        if (boxes.size === 0) return;
        pending = { canvasId, boxes, timer: 0 };
        pendingNudgeRef.current = pending;
      }
      pending.boxes.forEach((box) => {
        box.x += dx;
        box.y += dy;
      });
      const { boxes } = pending;
      setElements((prev) =>
        prev.map((el) => {
          const box = boxes.get(el.id);
          return box ? { ...el, x: box.x, y: box.y } : el;
        })
      );
      window.clearTimeout(pending.timer);
      pending.timer = window.setTimeout(flushNudge, 350);
    },
    [flushNudge]
  );

  // Save a pending nudge before any pointer interaction, canvas switch, or unmount
  useEffect(() => {
    window.addEventListener('pointerdown', flushNudge, true);
    return () => {
      window.removeEventListener('pointerdown', flushNudge, true);
      flushNudge();
    };
  }, [flushNudge, effectiveCanvasId]);

  // Keyboard shortcuts: VS Code Cmd+B, Arrow-key viewport panning (no Hand tool needed) & element nudging
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const inInput =
        tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target?.isContentEditable);
      if (e.code === 'Space' && !inInput) {
        setSpaceHeld(true);
      }
      if (inInput) return;

      const isUndo = (e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z';
      if (isUndo && cancelPendingNudge()) {
        e.preventDefault();
        return;
      }
      if (!e.key.startsWith('Arrow') && !['Shift', 'Alt', 'Meta', 'Control'].includes(e.key)) {
        flushNudge();
      }

      // Cmd/Ctrl+B toggles Canvas Explorer (consistent with VS Code & all other Studio rooms)
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setExplorerOpen((v) => !v);
        return;
      }

      // Arrow keys: Pan viewport seamlessly when nothing is selected (or Alt held),
      // or nudge selected elements precisely on grid when selected.
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        const currentSelected = selectedIdsRef.current;
        const action = computeCanvasArrowAction({
          key: e.key,
          hasSelection: currentSelected.size > 0,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          snapToGrid: snapToGridRef.current,
        });
        if (action.kind === 'pan') {
          setViewport((v) => ({
            ...v,
            panX: v.panX + action.dx,
            panY: v.panY + action.dy,
          }));
        } else {
          nudgeSelected(action.dx, action.dy);
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        handleDuplicateSelected();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'g') {
        e.preventDefault();
        if (e.shiftKey) handleUngroupSelected();
        else handleGroupSelected();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        handleFitView();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === '1') {
        e.preventDefault();
        handleResetZoom();
        return;
      }
      if (e.key === '\\') {
        e.preventDefault();
        setDistractionFree((v) => !v);
        return;
      }
      if (e.key === 'Escape') {
        if (distractionFree) setDistractionFree(false);
        setContextMenu(null);
        setTool('select');
        setConnecting(null);
        setUmlMenuOpen(false);
        setDiagramMenuOpen(false);
        setExportMenuOpen(false);
        if (selectedIds.size > 0 || selectedEdgeId) {
          setSelectedIds(new Set());
          setSelectedEdgeId(null);
        } else if (explorerOpen) {
          setExplorerOpen(false);
        }
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        handleDeleteSelected();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'v') setTool('select');
      else if (k === 'h') setTool('pan');
      else if (k === 'c') setTool('uml-class');
      else if (k === 'l') setTool('connect');
      else if (k === 'n') setTool('sticky');
      else if (k === 't') setTool('text');
      else if (k === 'm') setTool('math');
      else if (k === 'p') setTool('path');
      else if (k === 'f') setTool('frame');
      else if (k === 'i') setTool('image');
      else if (k === 'b') setExplorerOpen((v) => !v);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [
    distractionFree,
    explorerOpen,
    handleDeleteSelected,
    handleDuplicateSelected,
    handleFitView,
    handleGroupSelected,
    handleRedo,
    handleResetZoom,
    handleUndo,
    handleUngroupSelected,
    cancelPendingNudge,
    flushNudge,
    nudgeSelected,
    selectedEdgeId,
    selectedIds.size,
  ]);

  // Smooth zoom toward cursor
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      const factor = e.deltaY < 0 ? 1.09 : 0.92;
      const nextZoom = Math.max(0.2, Math.min(2.5, viewport.zoom * factor));
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const scaleChange = nextZoom / viewport.zoom;
      setViewport({
        zoom: nextZoom,
        panX: mx - (mx - viewport.panX) * scaleChange,
        panY: my - (my - viewport.panY) * scaleChange,
      });
    }
  };

  // Pointer interactions on background canvas (rAF-coalesced at 60fps)
  const handleStagePointerDown = (e: React.PointerEvent) => {
    finishInlineEdit();
    setContextMenu(null);
    setUmlMenuOpen(false);
    setDiagramMenuOpen(false);
    setExportMenuOpen(false);
    setEditingId(null);
    editingBaseRevRef.current = null;

    if (e.button === 2) return;
    if (!effectiveCanvasId) return;

    // Middle click, Space+drag, or Pan tool
    if (e.button === 1 || spaceHeld || tool === 'pan') {
      const startX = e.clientX;
      const startY = e.clientY;
      const initPanX = viewportRef.current.panX;
      const initPanY = viewportRef.current.panY;
      let rafId: number | null = null;
      let nextPanX = initPanX;
      let nextPanY = initPanY;
      const onMove = (mv: PointerEvent) => {
        nextPanX = initPanX + (mv.clientX - startX);
        nextPanY = initPanY + (mv.clientY - startY);
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setViewport((v) => ({ ...v, panX: nextPanX, panY: nextPanY }));
          });
        }
      };
      const onUp = () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setViewport((v) => ({ ...v, panX: nextPanX, panY: nextPanY }));
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    const pt = screenToCanvas(e.clientX, e.clientY);

    // Freehand vector path drawing
    if (tool === 'path') {
      const pts: Point[] = [pt];
      setDrawingPts(pts);
      let rafId: number | null = null;
      const onMove = (mv: PointerEvent) => {
        pts.push(screenToCanvas(mv.clientX, mv.clientY));
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setDrawingPts([...pts]);
          });
        }
      };
      const onUp = async () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setDrawingPts(null);
        if (pts.length >= 2) {
          const pathInfo = pointsToSvgPath(pts);
          await spawnElement('path', pathInfo.x, pathInfo.y, {
            width: pathInfo.width,
            height: pathInfo.height,
            pathData: pathInfo.d,
            style: { stroke: '#3B82F6', fill: '', shapeVariant: '', collapsed: false },
          });
        }
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      return;
    }

    // Placement tools
    if (tool !== 'select' && tool !== 'connect') {
      spawnElement(tool as CanvasElementKind, pt.x - 90, pt.y - 45);
      return;
    }

    // Marquee selection on empty canvas
    setSelectedIds(new Set());
    setSelectedEdgeId(null);
    setConnecting(null);
    const startPt = pt;
    setMarquee({ x1: startPt.x, y1: startPt.y, x2: startPt.x, y2: startPt.y });
    let rafId: number | null = null;
    let lastPt = startPt;
    const onMove = (mv: PointerEvent) => {
      lastPt = screenToCanvas(mv.clientX, mv.clientY);
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setMarquee({ x1: startPt.x, y1: startPt.y, x2: lastPt.x, y2: lastPt.y });
        });
      }
    };
    const onUp = (up: PointerEvent) => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      const cur = screenToCanvas(up.clientX, up.clientY);
      const minX = Math.min(startPt.x, cur.x);
      const maxX = Math.max(startPt.x, cur.x);
      const minY = Math.min(startPt.y, cur.y);
      const maxY = Math.max(startPt.y, cur.y);
      setMarquee(null);
      if (maxX - minX > 6 || maxY - minY > 6) {
        const hit = elementsRef.current
          .filter((el) => el.x + el.width >= minX && el.x <= maxX && el.y + el.height >= minY && el.y <= maxY)
          .map((el) => el.id);
        setSelectedIds(new Set(hit));
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Dragging one or multiple elements (rAF-coalesced, 0 Firestore writes during move, 1 batch on pointerUp)
  const handleStartDrag = useCallback(
    (e: React.PointerEvent, id: string) => {
      const canvasId = effectiveCanvasIdRef.current;
      if (!canvasId) return;
      const curElements = elementsRef.current;
      const clicked = curElements.find((el) => el.id === id);
      if (!clicked) return;

      // Expand selection to include group members
      const curSelected = selectedIdsRef.current;
      let activeIds: string[];
      if (curSelected.has(id)) {
        activeIds = Array.from(curSelected);
      } else if (clicked.groupId) {
        activeIds = curElements.filter((el) => el.groupId === clicked.groupId).map((el) => el.id);
        setSelectedIds(new Set(activeIds));
      } else {
        activeIds = [id];
      }

      const startMouse = screenToCanvas(e.clientX, e.clientY);
      const initial = new Map<string, { x: number; y: number; width: number; height: number; rev: number }>();
      activeIds.forEach((aid) => {
        const item = curElements.find((el) => el.id === aid);
        if (item) initial.set(aid, { x: item.x, y: item.y, width: item.width, height: item.height, rev: item.rev });
      });

      const activeSet = new Set(activeIds);
      const others = curElements.filter((el) => !activeSet.has(el.id));
      let moved = false;
      let latestDrafts: Record<string, { x: number; y: number; width: number; height: number }> = {};
      let latestGuides: SnapGuide[] = [];
      let rafId: number | null = null;
      activeInteractionRef.current = id;

      const onMove = (mv: PointerEvent) => {
        const cur = screenToCanvas(mv.clientX, mv.clientY);
        const dx = cur.x - startMouse.x;
        const dy = cur.y - startMouse.y;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return;
        moved = true;

        const primaryInit = initial.get(id);
        if (!primaryInit) return;
        const snapped = computeSnapAndGuides(
          { x: primaryInit.x + dx, y: primaryInit.y + dy, width: primaryInit.width, height: primaryInit.height },
          others,
          GRID_SIZE,
          snapToGridRef.current
        );
        const adjDx = snapped.x - primaryInit.x;
        const adjDy = snapped.y - primaryInit.y;
        latestGuides = snapped.guides;

        const nextDrafts: Record<string, { x: number; y: number; width: number; height: number }> = {};
        initial.forEach((box, aid) => {
          nextDrafts[aid] = {
            x: Math.round(box.x + adjDx),
            y: Math.round(box.y + adjDy),
            width: box.width,
            height: box.height,
          };
        });
        latestDrafts = nextDrafts;

        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setGuides(latestGuides);
            setDraftBoxes(latestDrafts);
          });
        }
      };

      const onUp = async () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        activeInteractionRef.current = null;
        setGuides([]);
        if (!moved) return;

        const moves = Object.entries(latestDrafts).map(([aid, box]) => {
          const init = initial.get(aid)!;
          return { id: aid, to: { x: box.x, y: box.y }, from: { x: init.x, y: init.y } };
        });
        setDraftBoxes({});
        await runSave(() =>
          batchUpdateCanvasElements(uid, canvasId, moves.map((m) => ({ id: m.id, updates: m.to })))
        );
        pushHistory({
          undo: () => guardedElementWrites(canvasId, moves.map((m) => ({ id: m.id, expect: m.to, apply: m.from }))),
          redo: () => guardedElementWrites(canvasId, moves.map((m) => ({ id: m.id, expect: m.from, apply: m.to }))),
        });
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [guardedElementWrites, pushHistory, runSave, screenToCanvas, uid]
  );

  // Resizing single element (rAF-coalesced, 0 Firestore writes during move, 1 write on pointerUp)
  const handleStartResize = useCallback(
    (e: React.PointerEvent, id: string, handle: string) => {
      const canvasId = effectiveCanvasIdRef.current;
      if (!canvasId) return;
      const item = elementsRef.current.find((el) => el.id === id);
      if (!item) return;
      const startMouse = screenToCanvas(e.clientX, e.clientY);
      const orig = { x: item.x, y: item.y, width: item.width, height: item.height, rev: item.rev };
      let latest = { x: orig.x, y: orig.y, width: orig.width, height: orig.height };
      let resized = false;
      let rafId: number | null = null;

      const onMove = (mv: PointerEvent) => {
        const cur = screenToCanvas(mv.clientX, mv.clientY);
        const dx = cur.x - startMouse.x;
        const dy = cur.y - startMouse.y;
        let { x, y, width, height } = orig;
        if (handle.includes('e')) width = Math.max(80, orig.width + dx);
        if (handle.includes('s')) height = Math.max(40, orig.height + dy);
        if (handle.includes('w')) {
          width = Math.max(80, orig.width - dx);
          x = orig.x + (orig.width - width);
        }
        if (handle.includes('n')) {
          height = Math.max(40, orig.height - dy);
          y = orig.y + (orig.height - height);
        }
        if (snapToGridRef.current) {
          x = Math.round(x / GRID_SIZE) * GRID_SIZE;
          y = Math.round(y / GRID_SIZE) * GRID_SIZE;
          width = Math.max(80, Math.round(width / GRID_SIZE) * GRID_SIZE);
          height = Math.max(40, Math.round(height / GRID_SIZE) * GRID_SIZE);
        }
        resized = true;
        latest = { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setDraftBoxes({ [id]: latest });
          });
        }
      };

      const onUp = async () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        setDraftBoxes({});
        if (!resized) return;
        const after = { ...latest };
        const before = { x: orig.x, y: orig.y, width: orig.width, height: orig.height };
        await runSave(() => updateCanvasElement(uid, canvasId, id, after));
        pushHistory({
          undo: () => guardedElementWrites(canvasId, [{ id, expect: after, apply: before }]),
          redo: () => guardedElementWrites(canvasId, [{ id, expect: before, apply: after }]),
        });
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [guardedElementWrites, pushHistory, runSave, screenToCanvas, uid]
  );

  // Keep sticky click-click live magnetic preview moving with cursor
  useEffect(() => {
    if (!connecting?.stickyClick) return;
    let rafId: number | null = null;
    let latestPt = connecting.cursor;
    const fromId = connecting.fromId;
    const onMove = (mv: PointerEvent) => {
      latestPt = screenToCanvas(mv.clientX, mv.clientY);
      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          const hit = findMagneticConnectTarget(latestPt, elementsRef.current, fromId);
          setConnecting((prev) =>
            prev && prev.stickyClick ? { ...prev, cursor: latestPt, snappedTarget: hit } : prev
          );
        });
      }
    };
    window.addEventListener('pointermove', onMove);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
    };
  }, [connecting?.stickyClick, connecting?.fromId, screenToCanvas]);

  const handleFinishConnect = useCallback(
    async (targetId: string, targetSide: AnchorSide, keepConnect = false) => {
      const canvasId = effectiveCanvasIdRef.current;
      const curConnecting = connectingRef.current;
      if (!canvasId || !curConnecting || curConnecting.fromId === targetId) return;

      setConnecting(null);

      // Handle endpoint reattachment on an existing edge
      if (curConnecting.reattachEdgeId && curConnecting.mode !== 'create') {
        const existing = edgesRef.current.find((e) => e.id === curConnecting.reattachEdgeId);
        if (!existing) return;
        const updates: Partial<CanvasEdge> =
          curConnecting.mode === 'reattach-target'
            ? { targetId, targetAnchor: targetSide, rev: existing.rev + 1 }
            : { sourceId: targetId, sourceAnchor: targetSide, rev: existing.rev + 1 };
        const revert: Partial<CanvasEdge> =
          curConnecting.mode === 'reattach-target'
            ? { targetId: existing.targetId, targetAnchor: existing.targetAnchor, rev: existing.rev + 2 }
            : { sourceId: existing.sourceId, sourceAnchor: existing.sourceAnchor, rev: existing.rev + 2 };
        delete updates.rev;
        delete revert.rev;
        await runSave(() => updateCanvasEdge(uid, canvasId, existing.id, updates));
        pushHistory({
          undo: () => guardedEdgeWrite(canvasId, existing.id, updates, revert),
          redo: () => guardedEdgeWrite(canvasId, existing.id, revert, updates),
        });
        return;
      }

      const edgeId = makeId('edge');
      const newEdge: Omit<CanvasEdge, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'> = {
        id: edgeId,
        sourceId: curConnecting.fromId,
        targetId,
        sourceAnchor: curConnecting.fromSide,
        targetAnchor: targetSide,
        relationType: defaultEdgeTypeRef.current,
        routing: 'orthogonal',
        label: '',
        sourceMultiplicity: '',
        targetMultiplicity: '',
        rev: 1,
      };
      await runSave(() => createCanvasEdge(uid, canvasId, newEdge));
      setSelectedEdgeId(edgeId);
      setSelectedIds(new Set());
      // Auto-revert to Select cursor after connecting (hold Shift to keep connecting continuously)
      if (!keepConnect) {
        setTool('select');
      }
      pushHistory({
        undo: () => guardedDelete(canvasId, [], [edgeId]),
        redo: () => guardedRestore(canvasId, [], [newEdge]),
      });
    },
    [guardedDelete, guardedEdgeWrite, guardedRestore, pushHistory, runSave, uid]
  );

  const handleFinishConnectRef = useRef(handleFinishConnect);
  handleFinishConnectRef.current = handleFinishConnect;

  // StarUML-style magnetic full-body connector drag (with click-click fallback & Shift multi-connect)
  const handleStartConnect = useCallback(
    (e: React.PointerEvent, fromId: string, side: AnchorSide) => {
      // Clicking the same node again while stickyClick is active cancels connect & selects the node
      const existingSticky = connectingRef.current;
      if (existingSticky?.stickyClick && existingSticky.fromId === fromId) {
        setConnecting(null);
        setTool('select');
        setSelectedEdgeId(null);
        setSelectedIds(new Set([fromId]));
        return;
      }

      const startPt = screenToCanvas(e.clientX, e.clientY);
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      setConnecting({
        fromId,
        fromSide: side,
        cursor: startPt,
        snappedTarget: null,
        mode: 'create',
        stickyClick: false,
      });

      let rafId: number | null = null;
      let latestPt = startPt;
      let dragged = false;

      const onMove = (mv: PointerEvent) => {
        if (!dragged && Math.hypot(mv.clientX - startClientX, mv.clientY - startClientY) > 6) {
          dragged = true;
        }
        latestPt = screenToCanvas(mv.clientX, mv.clientY);
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            const hit = findMagneticConnectTarget(latestPt, elementsRef.current, fromId);
            setConnecting((prev) =>
              prev ? { ...prev, cursor: latestPt, snappedTarget: hit } : null
            );
          });
        }
      };

      const onUp = (up: PointerEvent) => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);

        // If a port's onPointerUp already finished connecting, connectingRef is already null
        if (!connectingRef.current) return;

        if (!dragged) {
          // Single click without drag: enable click-click connect mode with live magnetic preview
          setConnecting((prev) => (prev ? { ...prev, stickyClick: true } : null));
          return;
        }

        const upPt = screenToCanvas(up.clientX, up.clientY);
        const hit = findMagneticConnectTarget(upPt, elementsRef.current, fromId);
        if (hit && hit.element.id !== fromId) {
          // Body drop uses 'auto' target anchor so moving classes later keeps smart StarUML routing
          handleFinishConnectRef.current(hit.element.id, 'auto', up.shiftKey);
        } else {
          setConnecting(null);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [screenToCanvas]
  );

  // Dragging either tip of a selected edge to reattach it to another UML box
  const handleStartReattach = useCallback(
    (e: React.PointerEvent, edgeId: string, endpoint: 'source' | 'target') => {
      const edge = edgesRef.current.find((ed) => ed.id === edgeId);
      if (!edge) return;
      const fixedId = endpoint === 'target' ? edge.sourceId : edge.targetId;
      const fixedSide = endpoint === 'target' ? edge.sourceAnchor : edge.targetAnchor;
      const startPt = screenToCanvas(e.clientX, e.clientY);

      setConnecting({
        fromId: fixedId,
        fromSide: fixedSide,
        cursor: startPt,
        snappedTarget: null,
        mode: endpoint === 'target' ? 'reattach-target' : 'reattach-source',
        reattachEdgeId: edgeId,
        stickyClick: false,
      });

      let rafId: number | null = null;
      let latestPt = startPt;

      const onMove = (mv: PointerEvent) => {
        latestPt = screenToCanvas(mv.clientX, mv.clientY);
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            const hit = findMagneticConnectTarget(latestPt, elementsRef.current, fixedId);
            setConnecting((prev) =>
              prev ? { ...prev, cursor: latestPt, snappedTarget: hit } : null
            );
          });
        }
      };

      const onUp = (up: PointerEvent) => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        if (!connectingRef.current) return;
        const upPt = screenToCanvas(up.clientX, up.clientY);
        const hit = findMagneticConnectTarget(upPt, elementsRef.current, fixedId);
        if (hit && hit.element.id !== fixedId) {
          handleFinishConnectRef.current(hit.element.id, 'auto', false);
        } else {
          setConnecting(null);
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [screenToCanvas]
  );

  const handleUpdateElementRef = useRef(handleUpdateElement);
  handleUpdateElementRef.current = handleUpdateElement;

  const handleCommitInlineTitle = useCallback(
    async (id: string, value: string) => {
      setEditingId(null);
      setInlineDirty(false);
      editingBaseRevRef.current = null;
      if (!effectiveCanvasIdRef.current) return;
      const el = elementsRef.current.find((e) => e.id === id);
      if (!el) return;
      const disp = resolveElementDisplay(el, archMapRef.current);
      if (el.kind === 'math' || el.kind === 'sticky' || el.kind === 'text') {
        if (value !== el.body) {
          setElements((prev) => prev.map((e) => (e.id === id ? { ...e, body: value } : e)));
          await handleUpdateElementRef.current(id, { body: value, rev: el.rev + 1 });
        }
        return;
      }
      if (disp.linkedNode) {
        if (value.trim() && value.trim() !== disp.linkedNode.name) {
          await runSave(() =>
            updateArchitectureNode(uid, disp.linkedNode!.id, {
              name: value.trim(),
              rev: disp.linkedNode!.rev + 1,
            })
          );
        }
      } else if (value !== el.title) {
        await handleUpdateElementRef.current(id, { title: value, rev: el.rev + 1 });
      }
    },
    [runSave, uid]
  );

  const trackedCommitInlineTitle = useCallback(
    (id: string, value: string) => {
      inlineCommitRef.current = handleCommitInlineTitle(id, value);
    },
    [handleCommitInlineTitle]
  );

  const handleAutosaveInlineText = useCallback((id: string, value: string) => {
    const el = elementsRef.current.find((e) => e.id === id);
    if (!el || el.body === value) return;
    void handleUpdateElementRef.current(id, { body: value, rev: el.rev + 1 });
  }, []);

  // Unsaved inline text is flushed before room switches and warns before the tab closes
  useEffect(() => {
    if (!editingId || !inlineDirty) return;
    return registerDirtyDraft('canvas-inline-text', async () => {
      finishInlineEdit();
      await inlineCommitRef.current;
    });
  }, [editingId, inlineDirty, registerDirtyDraft]);

  // Stable action refs for CanvasElementsLayer so memoized items don't re-render on selection changes
  const duplicateRef = useRef(handleDuplicateSelected);
  duplicateRef.current = handleDuplicateSelected;
  const deleteRef = useRef(handleDeleteSelected);
  deleteRef.current = handleDeleteSelected;
  const ungroupRef = useRef(handleUngroupSelected);
  ungroupRef.current = handleUngroupSelected;

  const stableSelectElement = useCallback((id: string, additive: boolean) => {
    setSelectedEdgeId(null);
    setSelectedIds((prev) => {
      if (additive) {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }
      return prev.has(id) && prev.size > 1 ? prev : new Set([id]);
    });
  }, []);

  const stableDoubleClickElement = useCallback((id: string) => {
    const target = elementsRef.current.find((e) => e.id === id);
    if (target) {
      editingBaseRevRef.current = { id, rev: target.rev, title: target.title, body: target.body };
    }
    setEditingId(id);
  }, []);

  const stableDuplicateSelected = useCallback(() => {
    duplicateRef.current();
  }, []);

  const stableDeleteSelected = useCallback(() => {
    deleteRef.current();
  }, []);

  const stableUngroupSelected = useCallback(() => {
    ungroupRef.current();
  }, []);

  const stableToggleInspector = useCallback(() => {
    setInspectorOpen((v) => !v);
  }, []);

  const stableSelectEdge = useCallback((edgeId: string) => {
    setSelectedEdgeId(edgeId);
    setSelectedIds(new Set());
  }, []);

  const handlePromoteToArch = async (el: CanvasElement) => {
    if (!effectiveCanvasId) return;
    const archKind =
      el.kind === 'uml-interface' ? 'interface' : el.kind === 'uml-enum' ? 'enum' : 'class';
    const defaultParent = archNodes.find((a) => !a.archived && a.kind === 'package')?.id ||
      archNodes.find((a) => !a.archived && a.kind === 'layer')?.id || '';
    const newArchId = await createArchitectureNode(uid, {
      parentId: defaultParent,
      kind: archKind,
      name: el.title || 'NewClass',
      purpose: '',
      responsibilities: [],
      fields: el.umlFields || [],
      methods: el.umlMethods || [],
      dependencyIds: [],
      designNotes: 'Promoted from UML Canvas.',
      ownerUid: uid,
      status: 'draft',
      sortOrder: archNodes.length + 1,
    });
    await handleUpdateElement(el.id, { archEntityId: newArchId, rev: el.rev + 1 });
    toast({
      message: `Promoted "${el.title || 'NewClass'}" to Java Architecture`,
      tone: 'success',
    });
  };

  const handleCreateNewCanvas = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCanvasName.trim();
    if (!trimmed) return;
    try {
      const id = await createCanvas(uid, trimmed, newCanvasFolder);
      setNewCanvasName('');
      onSelectCanvas(id);
      toast({ message: `Created canvas "${trimmed}"`, tone: 'success' });
    } catch (err) {
      toast({
        message: 'Could not create canvas',
        description: getErrorMessage(err),
        tone: 'error',
      });
    }
  };

  const handleDropArchOnCanvas = async (e: React.DragEvent) => {
    e.preventDefault();
    const archId = e.dataTransfer.getData('text/heckmeck-arch-id');
    if (!archId || !effectiveCanvasId) return;
    const node = archMap.get(archId);
    if (!node) return;
    const pt = screenToCanvas(e.clientX, e.clientY);
    const kind: CanvasElementKind =
      node.kind === 'interface' ? 'uml-interface' : node.kind === 'enum' ? 'uml-enum' : 'uml-class';
    await spawnElement(kind, pt.x - 115, pt.y - 70, {
      archEntityId: node.id,
      title: node.name,
      width: 240,
      height: Math.max(130, 64 + (node.fields.length + node.methods.length) * 18),
    });
  };

  // Group canvases by folder for collapsible Explorer
  const canvasesByFolder = useMemo(() => {
    const map = new Map<string, CanvasMeta[]>();
    DEFAULT_CANVAS_FOLDERS.forEach((f) => map.set(f, []));
    activeCanvases.forEach((c) => {
      const list = map.get(c.folder) || [];
      list.push(c);
      map.set(c.folder, list);
    });
    return Array.from(map.entries());
  }, [activeCanvases]);

  const linkableArchNodes = useMemo(
    () => archNodes.filter((a) => !a.archived && ['class', 'interface', 'enum', 'layer'].includes(a.kind)),
    [archNodes]
  );

  // Minimap bounds calculation
  const minimapBounds = useMemo(() => {
    if (renderedElements.length === 0) return { minX: 0, minY: 0, width: 1200, height: 800 };
    const minX = Math.min(...renderedElements.map((e) => e.x)) - 120;
    const minY = Math.min(...renderedElements.map((e) => e.y)) - 120;
    const maxX = Math.max(...renderedElements.map((e) => e.x + e.width)) + 120;
    const maxY = Math.max(...renderedElements.map((e) => e.y + e.height)) + 120;
    return { minX, minY, width: Math.max(600, maxX - minX), height: Math.max(400, maxY - minY) };
  }, [renderedElements]);

  const edgeStroke = isDark ? '#7B879B' : '#4B5563';
  const canvasBgHex = isDark ? '#0D0F12' : '#F6F6F4';

  const handleStageContextMenu = useCallback(
    (e: React.MouseEvent) => {
      // Floating panels keep the native menu (paste, spellcheck) instead of "Add at Cursor"
      if ((e.target as HTMLElement).closest('aside, button, input, textarea, [contenteditable="true"]')) return;
      e.preventDefault();
      if (!effectiveCanvasId) return;
      const pt = screenToCanvas(e.clientX, e.clientY);
      const items: ContextMenuItem[] = [
        { type: 'label', id: 'lbl-add', label: 'Add at Cursor' },
        {
          id: 'add-class',
          label: 'New UML Class',
          icon: <Box className="w-3.5 h-3.5" />,
          shortcut: 'C',
          onSelect: () => void spawnElement('uml-class', pt.x - 110, pt.y - 60),
        },
        {
          id: 'add-sticky',
          label: 'New Sticky Note',
          icon: <StickyNote className="w-3.5 h-3.5" />,
          shortcut: 'N',
          onSelect: () => void spawnElement('sticky', pt.x - 95, pt.y - 55),
        },
        {
          id: 'add-text',
          label: 'New Text Label',
          icon: <Type className="w-3.5 h-3.5" />,
          shortcut: 'T',
          onSelect: () => void spawnElement('text', pt.x - 75, pt.y - 20),
        },
        {
          id: 'add-frame',
          label: 'New Section Frame',
          icon: <Frame className="w-3.5 h-3.5" />,
          shortcut: 'F',
          onSelect: () => void spawnElement('frame', pt.x - 180, pt.y - 120),
        },
        { type: 'separator', id: 'sep-view' },
        {
          id: 'fit-view',
          label: 'Fit Diagram to View',
          icon: <Maximize2 className="w-3.5 h-3.5" />,
          shortcut: 'Mod+0',
          onSelect: handleFitView,
        },
        {
          id: 'reset-zoom',
          label: 'Reset Zoom to 100%',
          shortcut: 'Mod+1',
          onSelect: handleResetZoom,
        },
        {
          id: 'toggle-grid',
          label: snapToGrid ? 'Disable Grid Snapping' : 'Enable Grid Snapping',
          icon: <Grid className="w-3.5 h-3.5" />,
          onSelect: () => setSnapToGrid((v) => !v),
        },
        {
          id: 'toggle-explorer',
          label: explorerOpen ? 'Hide Explorer' : 'Show Explorer',
          icon: <PanelLeft className="w-3.5 h-3.5" />,
          shortcut: 'Mod+B',
          onSelect: () => setExplorerOpen((v) => !v),
        },
      ];
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [effectiveCanvasId, screenToCanvas, spawnElement, handleFitView, handleResetZoom, snapToGrid, explorerOpen]
  );

  const handleElementContextMenu = useCallback(
    (e: React.MouseEvent, id: string) => {
      const el = elementsRef.current.find((item) => item.id === id);
      if (!el) return;
      setSelectedEdgeId(null);
      const currentSel = selectedIdsRef.current;
      const nextSelectionSize = currentSel.has(id) ? currentSel.size : 1;
      if (!currentSel.has(id)) {
        setSelectedIds(new Set([id]));
      }
      const disp = resolveElementDisplay(el, archMapRef.current);
      const isUml = ['uml-class', 'uml-interface', 'uml-enum'].includes(el.kind);
      const items: ContextMenuItem[] = [
        { type: 'label', id: 'lbl-el', label: nextSelectionSize > 1 ? `${nextSelectionSize} Elements` : disp.title || el.kind },
        {
          id: 'inspect',
          label: inspectorOpen ? 'Hide Inspector' : 'Inspect Properties',
          icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
          onSelect: () => setInspectorOpen((v) => !v),
        },
        {
          id: 'rename',
          label: 'Edit Inline Text',
          onSelect: () => stableDoubleClickElement(id),
        },
      ];
      if (disp.linkedNode) {
        items.push({
          id: 'open-arch',
          label: `Open ${disp.linkedNode.name} in Java Arch`,
          icon: <ArrowUpRight className="w-3.5 h-3.5" />,
          onSelect: () => onOpenArchEntity(disp.linkedNode!.id),
        });
      } else if (isUml) {
        items.push({
          id: 'promote-arch',
          label: 'Promote to Java Architecture',
          icon: <Link2 className="w-3.5 h-3.5" />,
          onSelect: () => void handlePromoteToArch(el),
        });
      }
      items.push(
        { type: 'separator', id: 'sep-ops' },
        {
          id: 'dup',
          label: 'Duplicate',
          icon: <Copy className="w-3.5 h-3.5" />,
          shortcut: 'Mod+D',
          onSelect: () => duplicateRef.current(),
        }
      );
      if (nextSelectionSize > 1) {
        items.push({
          id: 'group',
          label: 'Group Selection',
          icon: <Group className="w-3.5 h-3.5" />,
          shortcut: 'Mod+G',
          onSelect: () => handleGroupSelected(),
        });
      }
      if (el.groupId) {
        items.push({
          id: 'ungroup',
          label: 'Ungroup',
          icon: <Ungroup className="w-3.5 h-3.5" />,
          shortcut: 'Mod+Shift+G',
          onSelect: () => ungroupRef.current(),
        });
      }
      items.push(
        { type: 'separator', id: 'sep-del' },
        {
          id: 'delete',
          label: nextSelectionSize > 1 ? `Delete ${nextSelectionSize} Items` : 'Delete',
          icon: <Trash2 className="w-3.5 h-3.5" />,
          shortcut: 'Del',
          danger: true,
          onSelect: () => deleteRef.current(),
        }
      );
      setContextMenu({ x: e.clientX, y: e.clientY, items });
    },
    [inspectorOpen, onOpenArchEntity, stableDoubleClickElement, handleGroupSelected, handlePromoteToArch]
  );

  const handleEdgeContextMenu = useCallback(
    (e: React.MouseEvent, edgeId: string) => {
      const edge = edgesRef.current.find((ed) => ed.id === edgeId);
      if (!edge || !effectiveCanvasIdRef.current) return;
      const canvasId = effectiveCanvasIdRef.current;
      setSelectedEdgeId(edgeId);
      setSelectedIds(new Set());
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: [
          { type: 'label', id: 'lbl-edge', label: `Connector · ${edge.relationType}` },
          {
            id: 'edge-reverse',
            label: 'Reverse Arrow Direction',
            icon: <ArrowLeftRight className="w-3.5 h-3.5" />,
            onSelect: () =>
              void runSave(() =>
                updateCanvasEdge(uid, canvasId, edge.id, {
                  sourceId: edge.targetId,
                  targetId: edge.sourceId,
                  sourceAnchor: edge.targetAnchor,
                  targetAnchor: edge.sourceAnchor,
                  sourceMultiplicity: edge.targetMultiplicity,
                  targetMultiplicity: edge.sourceMultiplicity,
                  rev: edge.rev + 1,
                })
              ),
          },
          {
            id: 'edge-inspect',
            label: 'Inspect Connector',
            icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
            onSelect: () => setInspectorOpen(true),
          },
          { type: 'separator', id: 'sep-edge-del' },
          {
            id: 'edge-delete',
            label: 'Delete Connector',
            icon: <Trash2 className="w-3.5 h-3.5" />,
            shortcut: 'Del',
            danger: true,
            onSelect: () => handleDeleteEdgeById(edge.id),
          },
        ],
      });
    },
    [runSave, uid, handleDeleteEdgeById]
  );

  return (
    <div
      ref={stageRef}
      data-tour="canvas-stage"
      data-canvas-tool={tool}
      onWheel={handleWheel}
      onPointerDown={handleStagePointerDown}
      onContextMenu={handleStageContextMenu}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDropArchOnCanvas}
      className={`relative w-full h-full overflow-hidden select-none bg-[#F6F6F4] dark:bg-[#0D0F12] ${
        tool === 'pan' || spaceHeld ? 'cursor-grab active:cursor-grabbing' : tool === 'path' || tool === 'connect' ? 'cursor-crosshair' : ''
      }`}
    >
      {/* Subtle architectural dot/grid background scaled with local camera */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: isDark
            ? 'radial-gradient(circle, rgba(148,157,170,0.16) 1px, transparent 1px)'
            : 'radial-gradient(circle, rgba(20,23,28,0.14) 1px, transparent 1px)',
          backgroundSize: `${Math.max(12, GRID_SIZE * viewport.zoom)}px ${Math.max(12, GRID_SIZE * viewport.zoom)}px`,
          backgroundPosition: `${viewport.panX}px ${viewport.panY}px`,
        }}
      />

      {/* Empty workspace state (no canvases yet) */}
      {!currentCanvas && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 z-10"
        >
          <p className="text-sm text-[#5B6370] dark:text-[#8E98A8]">No design canvases yet.</p>
          <button
            type="button"
            onClick={async () => {
              const id = await createCanvas(uid, 'System Architecture', 'System Architecture');
              onSelectCanvas(id);
            }}
            className="studio-btn-primary px-4 py-2 text-xs"
          >
            <Plus className="w-3.5 h-3.5" /> Create First Canvas
          </button>
        </div>
      )}

      {/* Infinite Transformed World Layer */}
      {currentCanvas && (
        <div
          style={{
            transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
            transformOrigin: '0 0',
          }}
          className="absolute top-0 left-0 w-0 h-0 overflow-visible"
        >
          {/* Vector SVG Layer for UML Connectors, Live Draft Path, Alignment Guides & Marquee */}
          <svg
            className="absolute top-0 left-0 overflow-visible pointer-events-none"
            width={1}
            height={1}
          >
            <defs>
              <marker id="uml-hollow-triangle" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse">
                <path d="M 1 1 L 11 6 L 1 11 Z" fill={canvasBgHex} stroke={edgeStroke} strokeWidth="1.4" />
              </marker>
              <marker id="uml-filled-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                <path d="M 1 1 L 9 5 L 1 9 Z" fill={edgeStroke} />
              </marker>
              <marker id="uml-open-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke={edgeStroke} strokeWidth="1.4" />
              </marker>
              <marker id="uml-open-arrow-preview" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="#3B82F6" strokeWidth="1.6" />
              </marker>
              <marker id="uml-filled-diamond" viewBox="0 0 14 10" refX="1" refY="5" markerWidth="12" markerHeight="9" orient="auto-start-reverse">
                <path d="M 1 5 L 7 1 L 13 5 L 7 9 Z" fill={edgeStroke} stroke={edgeStroke} strokeWidth="1" />
              </marker>
              <marker id="uml-hollow-diamond" viewBox="0 0 14 10" refX="1" refY="5" markerWidth="12" markerHeight="9" orient="auto-start-reverse">
                <path d="M 1 5 L 7 1 L 13 5 L 7 9 Z" fill={canvasBgHex} stroke={edgeStroke} strokeWidth="1.4" />
              </marker>
            </defs>

            {/* Edges (memoized per edge, with parallel lane spreading & obstacle-aware routing) */}
            {edges.map((edge) => {
              if (connecting?.reattachEdgeId === edge.id) return null;
              const s = elementMap.get(edge.sourceId);
              const t = elementMap.get(edge.targetId);
              if (!s || !t) return null;
              return (
                <CanvasEdgeItem
                  key={edge.id}
                  edge={edge}
                  sourceEl={s}
                  targetEl={t}
                  parallelSlot={parallelEdgeMap.get(edge.id)}
                  obstacles={renderedElements}
                  isSelected={selectedEdgeId === edge.id}
                  edgeStroke={edgeStroke}
                  isDark={isDark}
                  onSelectEdge={stableSelectEdge}
                  onStartReattach={handleStartReattach}
                  onContextMenuEdge={handleEdgeContextMenu}
                />
              );
            })}

            {/* Live StarUML-style orthogonal connector rubber-band preview */}
            {connecting && (() => {
              const s = elementMap.get(connecting.fromId);
              if (!s) return null;
              const preview = buildLiveConnectPreviewPath(
                s,
                connecting.fromSide,
                connecting.cursor,
                connecting.snappedTarget,
                renderedElements,
                connecting.fromId
              );
              const locked = Boolean(connecting.snappedTarget);
              return (
                <g pointerEvents="none">
                  <path
                    d={preview.d}
                    fill="none"
                    stroke="#3B82F6"
                    strokeWidth={locked ? 2.1 : 1.6}
                    strokeLinejoin="round"
                    strokeDasharray={locked ? undefined : '5 4'}
                    markerEnd="url(#uml-open-arrow-preview)"
                  />
                  <circle cx={preview.start.x} cy={preview.start.y} r={3.5} fill="#3B82F6" />
                  {locked && (
                    <circle
                      cx={preview.end.x}
                      cy={preview.end.y}
                      r={5}
                      fill="#3B82F6"
                      fillOpacity={0.25}
                      stroke="#3B82F6"
                      strokeWidth={1.8}
                    />
                  )}
                </g>
              );
            })()}

            {/* Live freehand vector stroke */}
            {drawingPts && drawingPts.length > 1 && (
              <path
                d={drawingPts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ')}
                fill="none"
                stroke="#3B82F6"
                strokeWidth={2}
                strokeLinecap="round"
              />
            )}

            {/* Smart alignment snap guides */}
            {guides.map((g, i) =>
              g.orientation === 'v' ? (
                <line key={i} x1={g.pos} y1={g.from} x2={g.pos} y2={g.to} stroke="#3B82F6" strokeWidth={1} strokeDasharray="3 3" />
              ) : (
                <line key={i} x1={g.from} y1={g.pos} x2={g.to} y2={g.pos} stroke="#3B82F6" strokeWidth={1} strokeDasharray="3 3" />
              )
            )}

            {/* Marquee selection box */}
            {marquee && (
              <rect
                x={Math.min(marquee.x1, marquee.x2)}
                y={Math.min(marquee.y1, marquee.y2)}
                width={Math.abs(marquee.x2 - marquee.x1)}
                height={Math.abs(marquee.y2 - marquee.y1)}
                fill="rgba(59,130,246,0.08)"
                stroke="#3B82F6"
                strokeWidth={1 / viewport.zoom}
              />
            )}
          </svg>

          {/* Interactive Vector Elements */}
          <CanvasElementsLayer
            elements={renderedElements}
            archMap={archMap}
            selectedIds={selectedIds}
            tool={tool}
            editingId={editingId}
            connectingFromId={connecting?.fromId || null}
            magneticTargetId={connecting?.snappedTarget?.element.id || null}
            onSelectElement={stableSelectElement}
            onStartDrag={handleStartDrag}
            onStartResize={handleStartResize}
            onStartConnect={handleStartConnect}
            onFinishConnect={handleFinishConnect}
            onDoubleClickElement={stableDoubleClickElement}
            onCommitInlineTitle={trackedCommitInlineTitle}
            onInlineDirtyChange={setInlineDirty}
            onAutosaveInlineText={handleAutosaveInlineText}
            onOpenArchEntity={onOpenArchEntity}
            onDuplicateSelected={stableDuplicateSelected}
            onDeleteSelected={stableDeleteSelected}
            onToggleInspector={stableToggleInspector}
            onUngroupSelected={stableUngroupSelected}
            onContextMenuElement={handleElementContextMenu}
          />
        </div>
      )}

      {/* Floating Edge Quick-Relation Bar (1-click UML relation switch right above selected arrow) */}
      {!distractionFree && selectedEdge && selectedEdgeGeom && !connecting && !marquee && !drawingPts && (() => {
        const screenX = selectedEdgeGeom.mid.x * viewport.zoom + viewport.panX;
        const screenY = selectedEdgeGeom.mid.y * viewport.zoom + viewport.panY;
        const stageW = stageRef.current?.clientWidth || 1200;
        const stageH = stageRef.current?.clientHeight || 800;
        const barW = 316;
        const left = Math.max(12, Math.min(stageW - barW - 12, screenX - barW / 2));
        const top = Math.max(practiceMode ? 52 : 16, Math.min(stageH - 96, screenY - 48));
        const quickTypes = UML_RELATION_META.slice(0, 6);

        return (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            style={{ left, top }}
            className="studio-popover-in studio-glass-strong absolute z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-[11px] select-none"
          >
            {quickTypes.map((rel) => {
              const active = selectedEdge.relationType === rel.id;
              return (
                <StudioTooltip key={rel.id} label={rel.label} side="top">
                  <button
                    type="button"
                    onClick={() => {
                      if (!effectiveCanvasId) return;
                      setDefaultEdgeType(rel.id);
                      runSave(() =>
                        updateCanvasEdge(uid, effectiveCanvasId, selectedEdge.id, {
                          relationType: rel.id,
                          rev: selectedEdge.rev + 1,
                        })
                      );
                    }}
                    className={`studio-press inline-flex items-center justify-center px-1.5 py-1.5 rounded-[7px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-[#4B5563] dark:text-[#A4AEBF] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-[#14171C] dark:hover:text-white'
                    }`}
                  >
                    <UmlRelationGlyph type={rel.id} className="w-5 h-3" />
                  </button>
                </StudioTooltip>
              );
            })}
            <div className="w-px h-4 bg-black/10 dark:bg-white/10 mx-0.5" />
            <StudioTooltip label="Reverse arrow direction" side="top">
              <button
                type="button"
                onClick={() => {
                  if (!effectiveCanvasId) return;
                  runSave(() =>
                    updateCanvasEdge(uid, effectiveCanvasId, selectedEdge.id, {
                      sourceId: selectedEdge.targetId,
                      targetId: selectedEdge.sourceId,
                      sourceAnchor: selectedEdge.targetAnchor,
                      targetAnchor: selectedEdge.sourceAnchor,
                      sourceMultiplicity: selectedEdge.targetMultiplicity,
                      targetMultiplicity: selectedEdge.sourceMultiplicity,
                      rev: selectedEdge.rev + 1,
                    })
                  );
                }}
                className="studio-press p-1.5 rounded-[7px] text-[#5B6370] dark:text-[#9AA4B5] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-[#14171C] dark:hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
            <StudioTooltip label="Toggle edge inspector" side="top">
              <button
                type="button"
                onClick={() => setInspectorOpen((v) => !v)}
                className={`studio-press p-1.5 rounded-[7px] transition-colors cursor-pointer ${
                  inspectorOpen
                    ? 'bg-blue-600/15 text-blue-600 dark:text-blue-400'
                    : 'text-[#5B6370] dark:text-[#9AA4B5] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-[#14171C] dark:hover:text-white'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
            <StudioTooltip label="Delete connector" shortcut="Del" side="top">
              <button
                type="button"
                onClick={() => handleDeleteEdgeById(selectedEdge.id)}
                className="studio-press p-1.5 rounded-[7px] text-[#5B6370] dark:text-[#9AA4B5] hover:bg-red-500/10 hover:text-red-500 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
          </div>
        );
      })()}

      {/* Element-level Concurrent Conflict Banner (only if 2 teammates edit the exact same element) */}
      {conflict && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="studio-popover-in fixed top-14 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2 rounded-lg border border-amber-500/40 bg-white/95 dark:bg-[#161A22]/95 backdrop-blur-xl text-xs shadow-lg"
        >
          <span>
            Teammate updated <strong className="font-mono">{conflict.elementTitle}</strong> while you were editing it.
          </span>
          <button
            type="button"
            onClick={() => {
              setEditingId(null);
              editingBaseRevRef.current = null;
              setConflict(null);
            }}
            className="studio-btn-primary px-2.5 py-1 text-xs"
          >
            Use Teammate&apos;s Version
          </button>
          <button
            type="button"
            onClick={() => setConflict(null)}
            className="studio-btn-secondary px-2.5 py-1 text-xs"
          >
            Keep Mine
          </button>
        </div>
      )}

      {/* Distraction-Free Exit Trigger */}
      {distractionFree && (
        <StudioTooltip label="Exit distraction-free mode" shortcut="\" side="bottom">
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setDistractionFree(false)}
            className="studio-press fixed top-3 right-3 z-40 inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded-md border border-[#DFE1DC]/70 dark:border-[#252A34]/70 bg-white/80 dark:bg-[#13161B]/80 backdrop-blur-sm opacity-45 hover:opacity-100 transition-opacity cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5" />
            Exit Focus
          </button>
        </StudioTooltip>
      )}

      {/* Minimal Top-Left Floating Canvas Bar (hidden in distraction-free mode) */}
      {!distractionFree && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className={`studio-glass fixed left-3 z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-[11px] ${
            practiceMode ? 'top-12' : 'top-3'
          }`}
        >
          {onGoBack && onGoForward && (
            <div className="flex items-center gap-0.5 pr-0.5 mr-0.5 border-r border-black/[0.07] dark:border-white/[0.08]">
              <StudioTooltip label="Navigate back" side="bottom">
                <button
                  type="button"
                  disabled={!canGoBack}
                  onClick={onGoBack}
                  aria-label="Navigate back"
                  className="studio-press p-1 rounded-[6px] text-[#5B6370] dark:text-[#8E98A8] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#14171C] dark:hover:text-[#ECEFF4] disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              </StudioTooltip>
              <StudioTooltip label="Navigate forward" side="bottom">
                <button
                  type="button"
                  disabled={!canGoForward}
                  onClick={onGoForward}
                  aria-label="Navigate forward"
                  className="studio-press p-1 rounded-[6px] text-[#5B6370] dark:text-[#8E98A8] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-[#14171C] dark:hover:text-[#ECEFF4] disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </StudioTooltip>
            </div>
          )}
          <StudioTooltip label="Switch studio room" side="bottom">
            <button
              type="button"
              data-tour="canvas-menu-btn"
              onClick={onToggleStudioNav}
              className="studio-press px-2 py-1 text-xs font-semibold tracking-tight text-[#14171C] dark:text-[#ECEFF4] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] rounded-[7px] transition-colors cursor-pointer whitespace-nowrap"
            >
              Heckmeck
            </button>
          </StudioTooltip>
          <span className="text-black/15 dark:text-white/15">/</span>
          <StudioTooltip label="Canvases & Java classes" shortcut="Mod+B" side="bottom">
            <button
              type="button"
              onClick={() => setExplorerOpen((v) => !v)}
              className={`studio-press inline-flex items-center gap-1.5 px-2 py-1 text-xs rounded-[7px] transition-colors cursor-pointer whitespace-nowrap ${
                explorerOpen
                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                  : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
              }`}
            >
              <PanelLeft className="w-3.5 h-3.5" />
              <span className="max-w-[180px] truncate">{currentCanvas?.name || 'Canvases'}</span>
            </button>
          </StudioTooltip>
          {currentCanvas && (
            <span className="hidden sm:inline text-[11px] text-[#5B6370] dark:text-[#8E98A8] px-1.5 whitespace-nowrap tabular-nums">
              <SaveIndicator saving={currentSaves.some(save => !save.failed)} dirty={inlineDirty}
                failed={currentSaves.some(save => save.failed)} practice={practiceMode} />
            </span>
          )}
        </div>
      )}

      {/* Minimal Top-Right Floating Utility Controls */}
      {!distractionFree && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          data-tour="canvas-utility-bar"
          className={`studio-glass fixed right-3 z-30 flex items-center gap-1 px-1.5 py-1 rounded-[11px] ${
            practiceMode ? 'top-12' : 'top-3'
          }`}
        >
          {currentCanvas && <EntityHistory id={currentCanvas.id} diagram />}
          <StudioTooltip label="Undo" shortcut="Mod+Z" side="bottom">
            <button
              type="button"
              disabled={undoStack.length === 0}
              onClick={handleUndo}
              className="studio-press p-1.5 rounded-[7px] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>
          <StudioTooltip label="Redo" shortcut="Mod+Shift+Z" side="bottom">
            <button
              type="button"
              disabled={redoStack.length === 0}
              onClick={handleRedo}
              className="studio-press p-1.5 rounded-[7px] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] disabled:opacity-30 transition-colors cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>

          <div className="relative">
            <StudioTooltip label="Export SVG or PNG" side="bottom" disabled={exportMenuOpen}>
              <button
                type="button"
                onClick={() => setExportMenuOpen((v) => !v)}
                className="studio-press inline-flex items-center gap-1 px-2 py-1 text-xs text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] rounded-[7px] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Export</span>
              </button>
            </StudioTooltip>
            {exportMenuOpen && currentCanvas && (
              <div className="studio-popover-in studio-glass-strong absolute right-0 mt-1.5 w-44 p-1 rounded-[11px] z-40">
                <button
                  type="button"
                  onClick={() => {
                    const filename = `${currentCanvas.name.toLowerCase().replace(/\s+/g, '-')}.svg`;
                    const svg = buildStandaloneCanvasSvg(elements, edges, archMap, isDark);
                    downloadSvgFile(svg, filename);
                    setExportMenuOpen(false);
                    toast({ message: `Exported ${filename}`, tone: 'success' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-[7px] text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Export SVG (Vector)
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const filename = `${currentCanvas.name.toLowerCase().replace(/\s+/g, '-')}.png`;
                    const svg = buildStandaloneCanvasSvg(elements, edges, archMap, isDark);
                    await downloadPngFromSvg(svg, filename);
                    setExportMenuOpen(false);
                    toast({ message: `Exported ${filename}`, tone: 'success' });
                  }}
                  className="w-full text-left px-2.5 py-1.5 rounded-[7px] text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  Export PNG (2x)
                </button>
              </div>
            )}
          </div>

          <StudioTooltip label="Distraction-free mode" shortcut="\" side="bottom">
            <button
              type="button"
              onClick={() => setDistractionFree(true)}
              className="studio-press p-1.5 rounded-[7px] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
            >
              <EyeOff className="w-3.5 h-3.5" />
            </button>
          </StudioTooltip>
        </div>
      )}

      {/* Collapsible Resizable Floating Explorer Drawer (Collapsed by default while drawing!) */}
      {!distractionFree && explorerOpen && (
        <aside
          onPointerDown={(e) => e.stopPropagation()}
          style={{ width: `${explorerWidth}px` }}
          className={`studio-drawer-left-in studio-glass-strong fixed ${practiceMode ? 'top-[92px]' : 'top-14'} left-3 bottom-16 z-30 flex flex-col rounded-[14px] overflow-hidden`}
        >
          {/* Right-edge drag handle to resize explorer (double-click to reset) */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize canvas explorer"
            title="Drag to resize · Double-click to reset"
            onPointerDown={(e) => startResizeExplorer(e, 'right')}
            onDoubleClick={(e) => {
              e.stopPropagation();
              resetExplorerWidth();
            }}
            className="group absolute inset-y-0 right-0 w-[6px] z-20 cursor-col-resize"
          >
            <div
              className={`ml-auto h-full transition-all duration-150 ${
                resizingExplorer
                  ? 'w-[2px] bg-blue-500/80'
                  : 'w-[1px] bg-transparent group-hover:w-[2px] group-hover:bg-blue-500/50'
              }`}
            />
          </div>
          <div className="flex items-center border-b border-[#DFE1DC] dark:border-[#252A34] px-2 pt-2 gap-1">
            <button
              type="button"
              onClick={() => setExplorerTab('canvases')}
              className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                explorerTab === 'canvases'
                  ? 'border-blue-500 text-[#14171C] dark:text-[#ECEFF4]'
                  : 'border-transparent text-[#5B6370] dark:text-[#8E98A8]'
              }`}
            >
              Canvases
            </button>
            <button
              type="button"
              onClick={() => setExplorerTab('arch')}
              className={`flex-1 pb-2 text-xs font-medium border-b-2 transition-colors cursor-pointer ${
                explorerTab === 'arch'
                  ? 'border-blue-500 text-[#14171C] dark:text-[#ECEFF4]'
                  : 'border-transparent text-[#5B6370] dark:text-[#8E98A8]'
              }`}
            >
              Java Classes
            </button>
          </div>

          {explorerTab === 'canvases' ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {canvasesByFolder.map(([folder, items]) => {
                  const isClosed = collapsedFolders[folder];
                  return (
                    <div key={folder}>
                      <button
                        type="button"
                        onClick={() => setCollapsedFolders((p) => ({ ...p, [folder]: !p[folder] }))}
                        className="w-full flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
                      >
                        {isClosed ? <Folder className="w-3.5 h-3.5" /> : <FolderOpen className="w-3.5 h-3.5" />}
                        <span className="truncate">{folder}</span>
                        <span className="ml-auto font-mono text-[10px] opacity-60">{items.length}</span>
                      </button>
                      {!isClosed && (
                        <div className="pl-4 space-y-0.5 mt-0.5">
                          {items.map((c) => (
                            <div
                              key={c.id}
                              onMouseEnter={() => {
                                if (!practiceMode && c.id !== effectiveCanvasId) {
                                  prefetchCanvasData(c.id);
                                }
                              }}
                              className={`group flex items-center justify-between px-2 py-1 rounded text-xs cursor-pointer ${
                                c.id === effectiveCanvasId
                                  ? 'bg-blue-500/12 text-blue-600 dark:text-blue-400 font-medium'
                                  : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                              }`}
                              onClick={() => {
                                onSelectCanvas(c.id);
                                setExplorerOpen(false);
                              }}
                            >
                              <span className="truncate">{c.name}</span>
                              {activeCanvases.length > 1 && (
                                <StudioTooltip label="Archive canvas to Trash" side="right">
                                  <button
                                    type="button"
                                    aria-label={`Archive ${c.name}`}
                                    onClick={async (ev) => {
                                      ev.stopPropagation();
                                      try {
                                        await updateCanvasMeta(uid, c.id, { archived: true });
                                        toast({
                                          message: `Archived "${c.name}"`,
                                          description: 'Moved to Workspace Trash',
                                          action: {
                                            label: 'Undo',
                                            onClick: async () => {
                                              await updateCanvasMeta(uid, c.id, { archived: false });
                                              onSelectCanvas(c.id);
                                            },
                                          },
                                        });
                                      } catch (err) {
                                        toast({
                                          message: 'Could not archive canvas',
                                          description: getErrorMessage(err),
                                          tone: 'error',
                                        });
                                      }
                                    }}
                                    className="opacity-0 group-hover:opacity-100 p-0.5 text-[#5B6370] hover:text-red-500 transition-colors cursor-pointer"
                                  >
                                    <Archive className="w-3 h-3" />
                                  </button>
                                </StudioTooltip>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={handleCreateNewCanvas}
                className="p-2.5 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-1.5"
              >
                <input
                  type="text"
                  value={newCanvasName}
                  onChange={(e) => setNewCanvasName(e.target.value)}
                  placeholder="New canvas title…"
                  maxLength={100}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
                <div className="flex gap-1.5">
                  <div className="flex-1 min-w-0">
                    <StudioSelect
                      ariaLabel="Canvas folder"
                      size="xs"
                      placement="top"
                      value={newCanvasFolder}
                      options={DEFAULT_CANVAS_FOLDERS.map((f) => ({ value: f, label: f }))}
                      onChange={(val) => setNewCanvasFolder(val)}
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={!newCanvasName.trim()}
                    className="studio-btn-primary px-2.5 py-1 text-xs shrink-0"
                  >
                    Create
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              <div className="px-2 py-1 text-[11px] text-[#5B6370] dark:text-[#8E98A8]">
                Drag or click to place a live-linked UML entity
              </div>
              {linkableArchNodes.map((node) => (
                <div
                  key={node.id}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData('text/heckmeck-arch-id', node.id)}
                  onClick={() => {
                    const rect = stageRef.current?.getBoundingClientRect();
                    const cx = rect ? (rect.width / 2 - viewport.panX) / viewport.zoom : 200;
                    const cy = rect ? (rect.height / 2 - viewport.panY) / viewport.zoom : 200;
                    const kind: CanvasElementKind =
                      node.kind === 'interface'
                        ? 'uml-interface'
                        : node.kind === 'enum'
                        ? 'uml-enum'
                        : node.kind === 'layer'
                        ? 'arch-layer'
                        : 'uml-class';
                    spawnElement(kind, cx - 115, cy - 70, {
                      archEntityId: node.kind === 'layer' ? '' : node.id,
                      title: node.name,
                      width: node.kind === 'layer' ? 500 : 240,
                      height: node.kind === 'layer' ? 200 : Math.max(130, 64 + (node.fields.length + node.methods.length) * 18),
                    });
                    setExplorerOpen(false);
                  }}
                  className="flex items-center justify-between px-2.5 py-1.5 rounded text-xs hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-grab active:cursor-grabbing"
                >
                  <span className="font-mono truncate">{node.name}</span>
                  <span className="text-[10px] text-[#5B6370] dark:text-[#8E98A8] ml-2 shrink-0">
                    {node.kind}
                  </span>
                </div>
              ))}
              {linkableArchNodes.length === 0 && (
                <div className="px-2 py-4 text-xs text-[#5B6370] dark:text-[#8E98A8]">
                  Define classes in Java Architecture to drag them here.
                </div>
              )}
            </div>
          )}
        </aside>
      )}

      {effectiveCanvasId && <CanvasTasks canvasId={effectiveCanvasId} members={members}
        practiceItems={practiceItems} openTask={onOpenTask}
        selected={!distractionFree && !explorerOpen && !editingId && selectedElements.length === 1 ? selectedElements[0] : undefined} />}

      {/* Progressive-Disclosure Floating Contextual Inspector (ONLY shown when selected & opened) */}
      {!distractionFree && inspectorOpen && (
        <CanvasInspector
          practiceMode={practiceMode}
          selectedElements={selectedElements}
          selectedEdge={selectedEdge}
          archNodes={archNodes}
          archMap={archMap}
          onClose={() => setInspectorOpen(false)}
          onUpdateElement={handleUpdateElement}
          onUpdateArchEntity={(archId, updates) =>
            runSave(() => updateArchitectureNode(uid, archId, updates))
          }
          onPromoteToArch={handlePromoteToArch}
          onOpenArchEntity={onOpenArchEntity}
          onUpdateEdge={(id, updates) =>
            effectiveCanvasId
              ? runSave(() => updateCanvasEdge(uid, effectiveCanvasId, id, updates))
              : undefined
          }
          onDeleteEdge={handleDeleteEdgeById}
          onAlignSelected={handleAlignSelected}
          onGroupSelected={handleGroupSelected}
          onUngroupSelected={handleUngroupSelected}
          onDeleteSelected={handleDeleteSelected}
        />
      )}

      {/* Compact Floating Tool Dock (Bottom-Center) */}
      {!distractionFree && currentCanvas && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="studio-glass fixed bottom-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-0.5 px-1.5 py-1 rounded-[12px]"
        >
          <ToolBtn active={tool === 'select'} onClick={() => setTool('select')} label="Select (Arrow keys pan canvas)" shortcut="V" dataTour="canvas-select-btn">
            <MousePointer2 className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'pan'} onClick={() => setTool('pan')} label="Pan canvas (or use Arrow keys / Space)" shortcut="H">
            <Hand className="w-3.5 h-3.5" />
          </ToolBtn>

          <div className="w-px h-4 bg-black/10 dark:bg-white/10 mx-1" />

          {/* UML Types Popover */}
          <div className="relative" data-tour="canvas-uml-group">
            <StudioTooltip label="UML Class / Interface / Enum" shortcut="C" side="top" disabled={umlMenuOpen}>
              <button
                type="button"
                data-tour="canvas-uml-btn"
                onClick={() => {
                  setUmlMenuOpen((v) => !v);
                  setDiagramMenuOpen(false);
                }}
                className={`studio-press inline-flex items-center gap-1 px-2 py-1.5 rounded-[8px] text-xs transition-colors cursor-pointer ${
                  tool.startsWith('uml-')
                    ? 'bg-blue-600 text-white'
                    : 'text-[#5B6370] dark:text-[#9AA4B5] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span className="hidden sm:inline font-medium">UML</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
            </StudioTooltip>
            {umlMenuOpen && (
              <div
                data-tour="canvas-uml-menu"
                className="studio-popover-up-in studio-glass-strong absolute bottom-full mb-2 left-0 w-42 p-1 rounded-[11px]"
              >
                {(
                  [
                    { id: 'uml-class', label: 'UML Class' },
                    { id: 'uml-interface', label: 'UML Interface' },
                    { id: 'uml-enum', label: 'UML Enum' },
                  ] as { id: CanvasTool; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    data-tour={item.id === 'uml-class' ? 'canvas-uml-class-item' : undefined}
                    onClick={() => {
                      setTool(item.id);
                      setUmlMenuOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Diagrams & Layers Popover */}
          <div className="relative">
            <StudioTooltip label="Sequence, State, Activity & Layer" side="top" disabled={diagramMenuOpen}>
              <button
                type="button"
                onClick={() => {
                  setDiagramMenuOpen((v) => !v);
                  setUmlMenuOpen(false);
                }}
                className={`studio-press inline-flex items-center gap-1 px-2 py-1.5 rounded text-xs transition-colors cursor-pointer ${
                  ['sequence-lifeline', 'state-node', 'activity-node', 'arch-layer', 'flowchart'].includes(tool)
                    ? 'bg-blue-600 text-white'
                    : 'text-[#5B6370] dark:text-[#9AA4B5] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                <span className="hidden sm:inline font-medium">Diagram</span>
                <ChevronDown className="w-3 h-3 opacity-70" />
              </button>
            </StudioTooltip>
            {diagramMenuOpen && (
              <div className="studio-popover-up-in studio-glass-strong absolute bottom-full mb-2 left-0 w-44 p-1 rounded-[11px]">
                {(
                  [
                    { id: 'sequence-lifeline', label: 'Sequence Lifeline' },
                    { id: 'state-node', label: 'State Node' },
                    { id: 'activity-node', label: 'Activity Node' },
                    { id: 'arch-layer', label: 'Architectural Layer' },
                    { id: 'flowchart', label: 'Flowchart Step' },
                  ] as { id: CanvasTool; label: string }[]
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setTool(item.id);
                      setDiagramMenuOpen(false);
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <ToolBtn
            active={tool === 'connect'}
            onClick={() => setTool('connect')}
            label="UML Connector"
            shortcut="L"
            dataTour="canvas-connect-btn"
          >
            <GitBranch className="w-3.5 h-3.5" />
          </ToolBtn>

          <div className="w-px h-4 bg-[#DFE1DC] dark:bg-[#252A34] mx-1" />

          <ToolBtn active={tool === 'sticky'} onClick={() => setTool('sticky')} label="Sticky Note" shortcut="N">
            <StickyNote className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'text'} onClick={() => setTool('text')} label="Text Label" shortcut="T">
            <Type className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'math'} onClick={() => setTool('math')} label="Math / LaTeX" shortcut="M">
            <Sigma className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'path'} onClick={() => setTool('path')} label="Freehand Vector" shortcut="P">
            <Pencil className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'image'} onClick={() => setTool('image')} label="Reference Image" shortcut="I">
            <ImageIcon className="w-3.5 h-3.5" />
          </ToolBtn>
          <ToolBtn active={tool === 'frame'} onClick={() => setTool('frame')} label="Section Frame" shortcut="F">
            <Frame className="w-3.5 h-3.5" />
          </ToolBtn>

          {tool === 'connect' && (
            <StudioTooltip label="Default UML relation (hold Shift to chain)" side="top">
              <div className="ml-1 w-[144px]">
                <StudioSelect<EdgeRelationType>
                  ariaLabel="Default UML connector type"
                  placement="top"
                  size="xs"
                  menuMinWidth={196}
                  value={defaultEdgeType}
                  options={UML_RELATION_SELECT_OPTIONS}
                  onChange={(val) => setDefaultEdgeType(val)}
                />
              </div>
            </StudioTooltip>
          )}
        </div>
      )}

      {/* Subtle Bottom-Right Local Viewport & Minimap Controls (Per-User Only) */}
      {!distractionFree && currentCanvas && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fixed bottom-3 right-3 z-30 flex flex-col items-end gap-2"
        >
          {minimapOpen && (
            <div className="studio-popover-up-in studio-glass-strong w-48 h-32 rounded-[12px] p-1.5 overflow-hidden">
              <svg
                viewBox={`${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.width} ${minimapBounds.height}`}
                className="w-full h-full cursor-pointer"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const rx = (e.clientX - rect.left) / rect.width;
                  const ry = (e.clientY - rect.top) / rect.height;
                  const targetX = minimapBounds.minX + rx * minimapBounds.width;
                  const targetY = minimapBounds.minY + ry * minimapBounds.height;
                  const stage = stageRef.current?.getBoundingClientRect();
                  if (stage) {
                    setViewport((v) => ({
                      ...v,
                      panX: stage.width / 2 - targetX * v.zoom,
                      panY: stage.height / 2 - targetY * v.zoom,
                    }));
                  }
                }}
              >
                {renderedElements.map((el) => (
                  <rect
                    key={el.id}
                    x={el.x}
                    y={el.y}
                    width={el.width}
                    height={el.height}
                    fill={selectedIds.has(el.id) ? '#3B82F6' : isDark ? '#4B5563' : '#94A3B8'}
                    fillOpacity={0.75}
                    rx={4}
                  />
                ))}
                {stageRef.current && (
                  <rect
                    x={-viewport.panX / viewport.zoom}
                    y={-viewport.panY / viewport.zoom}
                    width={stageRef.current.clientWidth / viewport.zoom}
                    height={stageRef.current.clientHeight / viewport.zoom}
                    fill="rgba(59,130,246,0.08)"
                    stroke="#3B82F6"
                    strokeWidth={Math.max(4, minimapBounds.width / 120)}
                  />
                )}
              </svg>
            </div>
          )}

          <div className="studio-glass flex items-center gap-0.5 px-1.5 py-1 rounded-[11px] text-xs">
            <StudioTooltip label={snapToGrid ? 'Grid snapping on' : 'Grid snapping off'} side="top">
              <button
                type="button"
                onClick={() => setSnapToGrid((v) => !v)}
                className={`studio-press p-1 rounded-[6px] transition-colors cursor-pointer ${
                  snapToGrid ? 'text-blue-600 dark:text-blue-400' : 'text-[#5B6370] dark:text-[#8E98A8]'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
            <StudioTooltip label={minimapOpen ? 'Hide minimap' : 'Show minimap'} side="top">
              <button
                type="button"
                onClick={() => setMinimapOpen((v) => !v)}
                className={`studio-press p-1 rounded-[6px] transition-colors cursor-pointer ${
                  minimapOpen ? 'text-blue-600 dark:text-blue-400' : 'text-[#5B6370] dark:text-[#8E98A8]'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
              </button>
            </StudioTooltip>
            <div className="w-px h-3.5 bg-black/10 dark:bg-white/10 mx-0.5" />
            <StudioTooltip label="Zoom out" side="top">
              <button
                type="button"
                onClick={() => setViewport((v) => ({ ...v, zoom: Math.max(0.2, +(v.zoom - 0.15).toFixed(2)) }))}
                className="studio-press p-1 text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
              >
                <Minus className="w-3 h-3" />
              </button>
            </StudioTooltip>
            <StudioTooltip label="Reset zoom to 100%" shortcut="Mod+1" side="top">
              <button
                type="button"
                onClick={handleResetZoom}
                className="studio-press px-1.5 font-mono text-[11px] tabular-nums text-[#14171C] dark:text-[#ECEFF4] hover:text-blue-500 transition-colors cursor-pointer"
              >
                {Math.round(viewport.zoom * 100)}%
              </button>
            </StudioTooltip>
            <StudioTooltip label="Zoom in" side="top">
              <button
                type="button"
                onClick={() => setViewport((v) => ({ ...v, zoom: Math.min(2.5, +(v.zoom + 0.15).toFixed(2)) }))}
                className="studio-press p-1 text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
              >
                <Plus className="w-3 h-3" />
              </button>
            </StudioTooltip>
            <StudioTooltip label="Fit diagram to viewport" shortcut="Mod+0" side="top">
              <button
                type="button"
                onClick={handleFitView}
                className="studio-press p-1 text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3 h-3" />
              </button>
            </StudioTooltip>
          </div>
        </div>
      )}

      {/* Native macOS-style Frosted Right-Click Context Menu */}
      <StudioContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
    </div>
  );
};

const ToolBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  label: string;
  shortcut?: string;
  dataTour?: string;
  children: React.ReactNode;
}> = ({ active, onClick, label, shortcut, dataTour, children }) => (
  <StudioTooltip label={label} shortcut={shortcut} side="top">
    <button
      type="button"
      data-tour={dataTour}
      onClick={onClick}
      className={`studio-press p-1.5 rounded transition-colors cursor-pointer ${
        active
          ? 'bg-blue-600 text-white'
          : 'text-[#5B6370] dark:text-[#9AA4B5] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
      }`}
    >
      {children}
    </button>
  </StudioTooltip>
);
