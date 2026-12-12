import { activityFor, mergeEdits, type TimedActivity } from './activity';
import { addPracticeProject } from './practiceProject';
import type {
  ArchitectureNode,
  CanvasEdge,
  CanvasElement,
  CanvasMeta,
  GameDesignDoc,
  NotebookPage,
  WorkItem,
  WorkspaceMember,
} from '../types/studio';
import type { TutorialStepId } from '../components/tutorial/tutorialSteps';

export const TUTORIAL_CANVAS_ID = 'tut_cvs_main';
export const TUTORIAL_ARCH_PKG_ID = 'tut_arch_pkg_domain';
export const TUTORIAL_ARCH_DICE_ID = 'tut_arch_diceroller';
export const TUTORIAL_ARCH_TURN_ID = 'tut_arch_turnengine';
export const TUTORIAL_WORK_MINE_ID = 'tut_work_mine';

export interface TutorialSandboxState {
  activity: TimedActivity[];
  active: boolean;
  sessionId: string;
  uid: string;
  members: WorkspaceMember[];
  canvases: CanvasMeta[];
  elementsByCanvas: Record<string, CanvasElement[]>;
  edgesByCanvas: Record<string, CanvasEdge[]>;
  archNodes: ArchitectureNode[];
  gameDocs: GameDesignDoc[];
  workItems: WorkItem[];
  notebookPages: NotebookPage[];
  /** Monotonic version counter incremented on every practice edit */
  version: number;
  exampleDates?: Record<string, string>;
}

type SandboxListener = (state: TutorialSandboxState | null) => void;

let currentState: TutorialSandboxState | null = null;
const listeners = new Set<SandboxListener>();

// The sandbox replaces edited records, so comparing references also catches batch operations.
function records(state: TutorialSandboxState) {
  const rows = new Map<string, Record<string, unknown>>();
  const add = (path: string, items: { id: string }[]) => {
    for (const item of items) rows.set(path + '/' + item.id, item);
  };
  add('workItems', state.workItems);
  add('architectureNodes', state.archNodes);
  add('notebookPages', state.notebookPages);
  add('gameDesignDocs', state.gameDocs);
  add('canvases', state.canvases);
  for (const { id } of state.canvases) {
    add('canvases/' + id + '/elements', state.elementsByCanvas[id] || []);
    add('canvases/' + id + '/edges', state.edgesByCanvas[id] || []);
  }
  return rows;
}
let previous = new Map<string, Record<string, unknown>>();

function emit(preparing = false) {
  if (currentState) {
    const state = currentState;
    const next = records(state);
    if (!preparing) for (const path of new Set([...previous.keys(), ...next.keys()])) {
      const before = previous.get(path);
      const after = next.get(path);
      if (before === after) continue;
      const event = activityFor(path, before, after ?? null, state.uid, state.members[0].displayName,
        !after ? 'delete' : before ? 'update' : 'create');
      if (!event) continue;
      const timed = { ...event, at: new Date().toISOString() };
      const index = state.activity.findIndex(e => e.entityId === event.entityId && e.entityType === event.entityType && e.canvasId === event.canvasId);
      const merged = index >= 0 && mergeEdits(state.activity[index], timed);
      if (merged) state.activity.splice(index, 1);
      state.activity.unshift(merged || timed);
      state.activity.length = Math.min(300, state.activity.length);
    }
    previous = next;
    currentState = { ...state, version: state.version + 1 };
  }
  listeners.forEach((fn) => fn(currentState));
}

function makePracticeId(prefix: string): string {
  return `tut_${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function buildInitialState(uid: string, displayName: string): TutorialSandboxState {
  const safeName = displayName.trim() || 'Bạn';
  return addPracticeProject({
    activity: [],
    active: true,
    sessionId: makePracticeId('session'),
    uid,
    version: 1,
    members: [
      {
        id: uid,
        uid,
        displayName: safeName,
        roleLabel: 'Thành viên thực hành',
        color: '#3B82F6',
        photoURL: '',
        joinedAt: null,
        updatedAt: null,
      },
      {
        id: 'tut_peer_minh',
        uid: 'tut_peer_minh',
        displayName: 'Minh',
        roleLabel: 'UI & Bàn chơi',
        color: '#10B981',
        photoURL: '',
        joinedAt: null,
        updatedAt: null,
      },
      {
        id: 'tut_peer_linh',
        uid: 'tut_peer_linh',
        displayName: 'Linh',
        roleLabel: 'Kiểm thử & Luật',
        color: '#F59E0B',
        photoURL: '',
        joinedAt: null,
        updatedAt: null,
      },
    ],
    canvases: [
      {
        id: TUTORIAL_CANVAS_ID,
        name: 'Thực hành — Heckmeck Turn UML',
        folder: 'Class Design',
        archived: false,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
    ],
    elementsByCanvas: {
      [TUTORIAL_CANVAS_ID]: [
        {
          id: 'tut_el_diceroller',
          kind: 'uml-class',
          x: 112,
          y: 128,
          width: 260,
          height: 156,
          zIndex: 1,
          groupId: '',
          archEntityId: TUTORIAL_ARCH_DICE_ID,
          title: 'DiceRoller',
          body: '',
          umlFields: ['- dice: List<DieFace>', '- keptFaces: Set<DieFace>'],
          umlMethods: ['+ rollRemaining(): List<DieFace>', '+ keepFace(face: DieFace): boolean'],
          pathData: '',
          imageUrl: '',
          style: { fill: '', stroke: '', shapeVariant: '', collapsed: false },
          rev: 1,
          createdBy: uid,
          updatedBy: uid,
          createdAt: null,
          updatedAt: null,
        },
      ],
    },
    edgesByCanvas: {
      [TUTORIAL_CANVAS_ID]: [],
    },
    archNodes: [
      {
        id: TUTORIAL_ARCH_PKG_ID,
        parentId: '',
        kind: 'package',
        name: 'heckmeck.domain',
        purpose: 'Gói chứa các thực thể lõi của luật chơi Heckmeck (dữ liệu thực hành)',
        responsibilities: ['Quản lý lượt tung xúc xắc và gạch giun'],
        fields: [],
        methods: [],
        dependencyIds: [],
        designNotes: 'Bản mẫu thực hành trên máy của bạn.',
        ownerUid: uid,
        status: 'designed',
        sortOrder: 1,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
      {
        id: TUTORIAL_ARCH_DICE_ID,
        parentId: TUTORIAL_ARCH_PKG_ID,
        kind: 'class',
        name: 'DiceRoller',
        purpose: 'Tung 8 viên xúc xắc và giữ lại mặt đã chọn trong lượt',
        responsibilities: ['Tung các viên xúc xắc chưa giữ', 'Kiểm tra mặt có hợp lệ hay không'],
        fields: ['- dice: List<DieFace>', '- keptFaces: Set<DieFace>'],
        methods: ['+ rollRemaining(): List<DieFace>', '+ keepFace(face: DieFace): boolean'],
        dependencyIds: [],
        designNotes: 'Đã liên kết sẵn với hộp DiceRoller trên Design Canvas.',
        ownerUid: uid,
        status: 'designed',
        sortOrder: 2,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
      {
        id: TUTORIAL_ARCH_TURN_ID,
        parentId: TUTORIAL_ARCH_PKG_ID,
        kind: 'class',
        name: 'TurnEngine',
        purpose: 'Điều phối một lượt chơi Heckmeck: tung, tính tổng điểm, kiểm tra trượt lượt và bốc gạch',
        responsibilities: [
          'Tính tổng điểm xúc xắc đã giữ (mặt Giun = 5 điểm)',
          'Xác định khi nào người chơi bị mất lượt (bust)',
        ],
        fields: ['- currentTotal: int', '- hasWorm: boolean'],
        methods: ['+ evaluateTurn(): TurnOutcome', '+ claimTile(score: int): WormTile'],
        dependencyIds: [TUTORIAL_ARCH_DICE_ID],
        designNotes: 'Hãy thử gắn một khối UML Class mới trên bảng vẽ với thực thể này!',
        ownerUid: uid,
        status: 'draft',
        sortOrder: 3,
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
    ],
    gameDocs: [
      {
        id: 'tut_gdd_rules',
        category: 'rules',
        title: 'Luật tung xúc xắc & điều kiện bốc gạch (Mẫu)',
        decisionStatus: 'in-review',
        content:
          '# Luật lượt chơi (Bản thử nghiệm)\n\n- Mỗi lượt tung **8 viên xúc xắc**.\n- Mặt Giun (Worm) tính **5 điểm** và bắt buộc phải có ít nhất 1 mặt Giun để bốc gạch.\n- Nếu không chọn được mặt mới nào chưa giữ → **mất lượt (bust)**.',
        referenceImages: [],
        embeddedCanvasIds: [TUTORIAL_CANVAS_ID],
        linkedArchIds: [TUTORIAL_ARCH_DICE_ID, TUTORIAL_ARCH_TURN_ID],
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
    ],
    workItems: [
      {
        id: TUTORIAL_WORK_MINE_ID,
        title: 'Hoàn thiện thiết kế TurnEngine & kiểm tra trượt lượt',
        description: 'Xác định rõ danh sách method của TurnEngine và nối sơ đồ UML với DiceRoller.',
        ownerUid: uid,
        status: 'planned',
        dependencyItemIds: [],
        linkedArchIds: [TUTORIAL_ARCH_TURN_ID],
        linkedCanvasIds: [TUTORIAL_CANVAS_ID],
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
      {
        id: 'tut_work_peer',
        title: 'Dựng giao diện hàng gạch Grill 21–36',
        description: 'Hiển thị các viên gạch còn lại trên bàn và trạng thái lật úp.',
        ownerUid: 'tut_peer_minh',
        status: 'in-progress',
        dependencyItemIds: [TUTORIAL_WORK_MINE_ID],
        linkedArchIds: [],
        linkedCanvasIds: [],
        archived: false,
        rev: 1,
        createdBy: 'tut_peer_minh',
        updatedBy: 'tut_peer_minh',
        createdAt: null,
        updatedAt: null,
      },
    ],
    notebookPages: [
      {
        id: 'tut_note_1',
        folder: 'Design Discussions',
        title: 'Ghi chú luật xúc xắc (Mẫu)',
        kind: 'note',
        content:
          '## Điểm cần thống nhất\n\n- Khi bị trượt lượt, viên gạch trên cùng của người chơi được trả lại hàng Grill.\n- Xem thêm [[TurnEngine]] và [[DiceRoller]].',
        embeddedCanvasIds: [],
        linkedArchIds: [TUTORIAL_ARCH_TURN_ID],
        archived: false,
        rev: 1,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
    ],
  });
}

export function isTutorialSandboxActive(): boolean {
  return currentState !== null && currentState.active;
}

export function isPracticeId(id: string): boolean {
  return id.startsWith('tut_');
}

export function clearTutorialViewports(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key?.startsWith('heckmeck-vp-tut_')) localStorage.removeItem(key);
    }
  } catch {
    // Storage can be unavailable in private browsing.
  }
}

export function getTutorialSandboxState(): TutorialSandboxState | null {
  return currentState;
}

export function startTutorialSandbox(uid: string, displayName: string): TutorialSandboxState {
  clearTutorialViewports();
  currentState = buildInitialState(uid, displayName);
  previous = records(currentState);
  listeners.forEach((fn) => fn(currentState));
  return currentState;
}

export function resetTutorialSandbox(uid: string, displayName: string): TutorialSandboxState {
  clearTutorialViewports();
  currentState = buildInitialState(uid, displayName);
  previous = records(currentState);
  listeners.forEach((fn) => fn(currentState));
  return currentState;
}

export function stopTutorialSandbox(): void {
  previous.clear();
  currentState = null;
  listeners.forEach((fn) => fn(null));
}

export function subscribeTutorialSandbox(listener: SandboxListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function resolveArchFocus(sandbox: TutorialSandboxState): string {
  const turn = sandbox.archNodes.find((node) => node.id === TUTORIAL_ARCH_TURN_ID && !node.archived);
  const linked = (sandbox.elementsByCanvas[TUTORIAL_CANVAS_ID] || []).some(
    (element) => element.archEntityId === TUTORIAL_ARCH_TURN_ID
  );
  return turn && linked ? TUTORIAL_ARCH_TURN_ID : TUTORIAL_ARCH_DICE_ID;
}

export function prepareTutorialStep(stepId: TutorialStepId): void {
  const state = currentState;
  if (!state) return;
  const fresh = buildInitialState(state.uid, state.members[0]?.displayName || 'Bạn');
  let changed = false;
  const restore = <T extends { id: string; archived?: boolean }>(items: T[], initial: T): T[] => {
    const found = items.find((item) => item.id === initial.id);
    if (found && !found.archived) return items;
    changed = true;
    return [...items.filter((item) => item.id !== initial.id), initial];
  };
  const restoreDice = () => {
    const list = state.elementsByCanvas[TUTORIAL_CANVAS_ID] || [];
    const next = restore(list, fresh.elementsByCanvas[TUTORIAL_CANVAS_ID][0]);
    if (next !== list) state.elementsByCanvas = { ...state.elementsByCanvas, [TUTORIAL_CANVAS_ID]: next };
  };
  const restoreNewClass = () => {
    const list = state.elementsByCanvas[TUTORIAL_CANVAS_ID] || [];
    if (list.filter((el) => el.kind.startsWith('uml-')).length >= 2 &&
        list.some((el) => el.kind.startsWith('uml-') && !el.archEntityId)) return;
    const initial = fresh.elementsByCanvas[TUTORIAL_CANVAS_ID][0];
    const sample: CanvasElement = {
      ...initial, id: 'tut_el_new_class', x: initial.x + initial.width + 72,
      archEntityId: '', title: 'NewClass', umlFields: [], umlMethods: [], zIndex: 2,
    };
    const existing = list.find((el) => el.id === sample.id);
    const next = existing && existing.archEntityId
      ? [...list.filter((el) => el.id !== sample.id), sample]
      : restore(list, sample);
    if (existing?.archEntityId) changed = true;
    if (next !== list) state.elementsByCanvas = { ...state.elementsByCanvas, [TUTORIAL_CANVAS_ID]: next };
  };
  if (['canvas-create', 'canvas-connect', 'canvas-link', 'arch-edit', 'arch-sync'].includes(stepId)) {
    restoreDice();
    const list = state.canvases;
    state.canvases = restore(list, fresh.canvases[0]);
  }
  if (stepId === 'canvas-connect' || stepId === 'canvas-link') restoreNewClass();
  if (stepId === 'arch-edit' || stepId === 'arch-sync') {
    for (const id of [TUTORIAL_ARCH_DICE_ID, TUTORIAL_ARCH_TURN_ID]) {
      state.archNodes = restore(state.archNodes, fresh.archNodes.find((node) => node.id === id)!);
    }
    const focus = resolveArchFocus(state);
    if (!(state.elementsByCanvas[TUTORIAL_CANVAS_ID] || []).some((el) => el.archEntityId === focus)) {
      restoreNewClass();
      state.elementsByCanvas = {
        ...state.elementsByCanvas,
        [TUTORIAL_CANVAS_ID]: (state.elementsByCanvas[TUTORIAL_CANVAS_ID] || []).map((el) =>
          el.id === 'tut_el_new_class' ? { ...el, archEntityId: focus } : el
        ),
      };
      changed = true;
    }
  }
  if (stepId === 'gdd-status') state.gameDocs = restore(state.gameDocs, fresh.gameDocs[0]);
  if (stepId === 'work-status' || stepId === 'work-views') {
    state.workItems = restore(state.workItems, fresh.workItems[0]);
    const mine = state.workItems.find((item) => item.id === TUTORIAL_WORK_MINE_ID);
    if (mine && mine.ownerUid !== state.uid) {
      state.workItems = state.workItems.map((item) => item.id === TUTORIAL_WORK_MINE_ID ? { ...item, ownerUid: state.uid } : item);
      changed = true;
    }
  }
  if (stepId === 'note-write') state.notebookPages = restore(state.notebookPages, fresh.notebookPages[0]);
  if (changed) emit(true);
}

/**
 * Pure in-memory mutations invoked by workspaceService when Practice Mode is active.
 * Guarantees 0 Firestore reads and 0 Firestore writes during onboarding practice.
 */
export // Updates mirror Firestore: rev always advances by exactly 1, whatever the caller passed.
const tutorialSandboxApi = {
  createCanvas(uid: string, name: string, folder: string): string {
    if (!currentState) return makePracticeId('cvs');
    const id = makePracticeId('cvs');
    currentState.canvases = [
      ...currentState.canvases,
      {
        id,
        name: name.trim() || 'Untitled Canvas',
        folder: folder.trim() || 'System Architecture',
        archived: false,
        createdBy: uid,
        updatedBy: uid,
        createdAt: null,
        updatedAt: null,
      },
    ];
    currentState.elementsByCanvas = { ...currentState.elementsByCanvas, [id]: [] };
    currentState.edgesByCanvas = { ...currentState.edgesByCanvas, [id]: [] };
    emit();
    return id;
  },

  updateCanvasMeta(uid: string, canvasId: string, updates: Partial<Pick<CanvasMeta, 'name' | 'folder' | 'archived'>>): void {
    if (!currentState) return;
    currentState.canvases = currentState.canvases.map((c) =>
      c.id === canvasId ? { ...c, ...updates, updatedBy: uid } : c
    );
    emit();
  },

  createCanvasElement(
    uid: string,
    canvasId: string,
    el: Omit<CanvasElement, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): void {
    if (!currentState) return;
    const list = currentState.elementsByCanvas[canvasId] || [];
    const nextEl: CanvasElement = {
      ...el,
      createdBy: uid,
      updatedBy: uid,
      createdAt: null,
      updatedAt: null,
    };
    currentState.elementsByCanvas = {
      ...currentState.elementsByCanvas,
      [canvasId]: [...list.filter((item) => item.id !== el.id), nextEl],
    };
    emit();
  },

  updateCanvasElement(uid: string, canvasId: string, elementId: string, updates: Partial<CanvasElement>): void {
    if (!currentState) return;
    const list = currentState.elementsByCanvas[canvasId] || [];
    currentState.elementsByCanvas = {
      ...currentState.elementsByCanvas,
      [canvasId]: list.map((el) =>
        el.id === elementId
          ? {
              ...el,
              ...updates,
              style: updates.style ? { ...el.style, ...updates.style } : el.style,
              rev: (el.rev || 1) + 1,
              updatedBy: uid,
            }
          : el
      ),
    };
    emit();
  },

  batchUpdateCanvasElements(
    uid: string,
    canvasId: string,
    items: { id: string; updates: Partial<CanvasElement> }[]
  ): void {
    if (!currentState || items.length === 0) return;
    const patchMap = new Map(items.map((i) => [i.id, i.updates]));
    const list = currentState.elementsByCanvas[canvasId] || [];
    currentState.elementsByCanvas = {
      ...currentState.elementsByCanvas,
      [canvasId]: list.map((el) => {
        const u = patchMap.get(el.id);
        return u
          ? { ...el, ...u, style: u.style ? { ...el.style, ...u.style } : el.style, rev: (el.rev || 1) + 1, updatedBy: uid }
          : el;
      }),
    };
    emit();
  },

  deleteCanvasElementsAndEdges(canvasId: string, elementIds: string[], edgeIds: string[]): void {
    if (!currentState) return;
    const elSet = new Set(elementIds);
    const edSet = new Set(edgeIds);
    currentState.elementsByCanvas = {
      ...currentState.elementsByCanvas,
      [canvasId]: (currentState.elementsByCanvas[canvasId] || []).filter((el) => !elSet.has(el.id)),
    };
    currentState.edgesByCanvas = {
      ...currentState.edgesByCanvas,
      [canvasId]: (currentState.edgesByCanvas[canvasId] || []).filter(
        (ed) => !edSet.has(ed.id) && !elSet.has(ed.sourceId) && !elSet.has(ed.targetId)
      ),
    };
    emit();
  },

  createCanvasEdge(
    uid: string,
    canvasId: string,
    edge: Omit<CanvasEdge, 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): void {
    if (!currentState) return;
    const list = currentState.edgesByCanvas[canvasId] || [];
    const nextEdge: CanvasEdge = {
      ...edge,
      createdBy: uid,
      updatedBy: uid,
      createdAt: null,
      updatedAt: null,
    };
    currentState.edgesByCanvas = {
      ...currentState.edgesByCanvas,
      [canvasId]: [...list.filter((item) => item.id !== edge.id), nextEdge],
    };
    emit();
  },

  updateCanvasEdge(uid: string, canvasId: string, edgeId: string, updates: Partial<CanvasEdge>): void {
    if (!currentState) return;
    const list = currentState.edgesByCanvas[canvasId] || [];
    currentState.edgesByCanvas = {
      ...currentState.edgesByCanvas,
      [canvasId]: list.map((ed) => (ed.id === edgeId ? { ...ed, ...updates, rev: (ed.rev || 1) + 1, updatedBy: uid } : ed)),
    };
    emit();
  },

  deleteCanvasEdge(canvasId: string, edgeId: string): void {
    if (!currentState) return;
    const list = currentState.edgesByCanvas[canvasId] || [];
    currentState.edgesByCanvas = {
      ...currentState.edgesByCanvas,
      [canvasId]: list.filter((ed) => ed.id !== edgeId),
    };
    emit();
  },

  createArchitectureNode(
    uid: string,
    input: Omit<ArchitectureNode, 'id' | 'archived' | 'rev' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): string {
    if (!currentState) return makePracticeId('arch');
    const id = makePracticeId('arch');
    const nextNode: ArchitectureNode = {
      ...input,
      id,
      archived: false,
      rev: 1,
      createdBy: uid,
      updatedBy: uid,
      createdAt: null,
      updatedAt: null,
    };
    currentState.archNodes = [...currentState.archNodes, nextNode];
    emit();
    return id;
  },

  updateArchitectureNode(uid: string, nodeId: string, updates: Partial<ArchitectureNode>): void {
    if (!currentState) return;
    currentState.archNodes = currentState.archNodes.map((n) =>
      n.id === nodeId ? { ...n, ...updates, rev: (n.rev || 1) + 1, updatedBy: uid } : n
    );
    emit();
  },

  createGameDesignDoc(
    uid: string,
    input: Omit<GameDesignDoc, 'id' | 'archived' | 'rev' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): string {
    if (!currentState) return makePracticeId('gdd');
    const id = makePracticeId('gdd');
    currentState.gameDocs = [
      ...currentState.gameDocs,
      { ...input, id, archived: false, rev: 1, createdBy: uid, updatedBy: uid, createdAt: null, updatedAt: null },
    ];
    emit();
    return id;
  },

  updateGameDesignDoc(uid: string, docId: string, updates: Partial<GameDesignDoc>): void {
    if (!currentState) return;
    currentState.gameDocs = currentState.gameDocs.map((d) =>
      d.id === docId ? { ...d, ...updates, rev: (d.rev || 1) + 1, updatedBy: uid } : d
    );
    emit();
  },

  createWorkItem(
    uid: string,
    input: Omit<WorkItem, 'id' | 'archived' | 'rev' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): string {
    if (!currentState) return makePracticeId('work');
    const id = makePracticeId('work');
    currentState.workItems = [
      ...currentState.workItems,
      { ...input, id, archived: false, rev: 1, createdBy: uid, updatedBy: uid, createdAt: null, updatedAt: null },
    ];
    emit();
    return id;
  },

  updateWorkItem(uid: string, itemId: string, updates: Partial<WorkItem>): void {
    if (!currentState) return;
    currentState.workItems = currentState.workItems.map((w) =>
      w.id === itemId ? { ...w, ...updates, rev: (w.rev || 1) + 1, updatedBy: uid } : w
    );
    emit();
  },

  createNotebookPage(
    uid: string,
    input: Omit<NotebookPage, 'id' | 'archived' | 'rev' | 'createdBy' | 'updatedBy' | 'createdAt' | 'updatedAt'>
  ): string {
    if (!currentState) return makePracticeId('note');
    const id = makePracticeId('note');
    currentState.notebookPages = [
      ...currentState.notebookPages,
      { ...input, id, archived: false, rev: 1, createdBy: uid, updatedBy: uid, createdAt: null, updatedAt: null },
    ];
    emit();
    return id;
  },

  updateNotebookPage(uid: string, pageId: string, updates: Partial<NotebookPage>): void {
    if (!currentState) return;
    currentState.notebookPages = currentState.notebookPages.map((p) =>
      p.id === pageId ? { ...p, ...updates, rev: (p.rev || 1) + 1, updatedBy: uid } : p
    );
    emit();
  },
};
