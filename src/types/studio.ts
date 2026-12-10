import type { Timestamp } from 'firebase/firestore';

export const WORKSPACE_ID = 'heckmeck-main';
export const AUTHORIZED_MCP_EMAIL = 'trieuan0505@gmail.com';

export type StudioRoom = 'overview' | 'canvas' | 'architecture' | 'game-design' | 'work' | 'notebook';

export type CanvasElementKind =
  | 'uml-class'
  | 'uml-interface'
  | 'uml-enum'
  | 'sequence-lifeline'
  | 'state-node'
  | 'activity-node'
  | 'arch-layer'
  | 'flowchart'
  | 'sticky'
  | 'text'
  | 'math'
  | 'path'
  | 'image'
  | 'frame';

export type EdgeRelationType =
  | 'association'
  | 'inheritance'
  | 'implementation'
  | 'composition'
  | 'aggregation'
  | 'dependency'
  | 'sequence-msg'
  | 'flow';

export type EdgeRouting = 'orthogonal' | 'straight' | 'curved';
export type AnchorSide = 'auto' | 'top' | 'right' | 'bottom' | 'left';

export type ArchNodeKind =
  | 'layer'
  | 'module'
  | 'package'
  | 'folder'
  | 'file'
  | 'class'
  | 'interface'
  | 'enum';

export type ArchStatus = 'draft' | 'designed' | 'in-progress' | 'implemented';

export type GameDesignCategory =
  | 'rules'
  | 'flow'
  | 'states'
  | 'interactions'
  | 'board'
  | 'animation'
  | 'ui';

export type DecisionStatus = 'unverified-draft' | 'in-review' | 'confirmed';

export type WorkItemStatus = 'unassigned' | 'planned' | 'in-progress' | 'review' | 'done';

export type NotebookPageKind = 'note' | 'algorithm' | 'calculation' | 'adr';

export interface Workspace {
  id: string;
  title: string;
  ownerUid: string;
  inviteCode: string;
  lastClaimedCode?: string;
  allowedEmails: string[];
  memberUids: string[];
  seededStarter: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WorkspaceMember {
  id: string;
  uid: string;
  displayName: string;
  roleLabel: string;
  color: string;
  photoURL: string;
  joinedAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CanvasMeta {
  id: string;
  name: string;
  folder: string;
  archived: boolean;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CanvasElementStyle {
  fill?: string;
  stroke?: string;
  shapeVariant?: string;
  collapsed?: boolean;
}

export interface CanvasElement {
  id: string;
  kind: CanvasElementKind;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  groupId: string;
  archEntityId: string;
  title: string;
  body: string;
  umlFields: string[];
  umlMethods: string[];
  pathData: string;
  imageUrl: string;
  style: CanvasElementStyle;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CanvasEdge {
  id: string;
  sourceId: string;
  targetId: string;
  sourceAnchor: AnchorSide;
  targetAnchor: AnchorSide;
  relationType: EdgeRelationType;
  routing: EdgeRouting;
  label: string;
  sourceMultiplicity: string;
  targetMultiplicity: string;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ArchitectureNode {
  id: string;
  parentId: string;
  kind: ArchNodeKind;
  name: string;
  purpose: string;
  responsibilities: string[];
  fields: string[];
  methods: string[];
  dependencyIds: string[];
  designNotes: string;
  ownerUid: string;
  status: ArchStatus;
  sortOrder: number;
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface GameDesignDoc {
  id: string;
  category: GameDesignCategory;
  title: string;
  decisionStatus: DecisionStatus;
  content: string;
  referenceImages: string[];
  embeddedCanvasIds: string[];
  linkedArchIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WorkItem {
  id: string;
  title: string;
  description: string;
  ownerUid: string;
  status: WorkItemStatus;
  dependencyItemIds: string[];
  linkedArchIds: string[];
  linkedCanvasIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface NotebookPage {
  id: string;
  folder: string;
  title: string;
  kind: NotebookPageKind;
  content: string;
  embeddedCanvasIds: string[];
  linkedArchIds: string[];
  archived: boolean;
  rev: number;
  createdBy: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WorkspaceSnapshot {
  id: string;
  label: string;
  notes: string;
  counts: {
    canvases: number;
    architectureNodes: number;
    gameDesignDocs: number;
    workItems: number;
    notebookPages: number;
  };
  createdBy: string;
  createdAt: Timestamp | null;
}

/** Strictly personal local camera state — NEVER synced to Firestore */
export interface LocalViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export type CanvasTool =
  | 'select'
  | 'pan'
  | 'uml-class'
  | 'uml-interface'
  | 'uml-enum'
  | 'sequence-lifeline'
  | 'state-node'
  | 'activity-node'
  | 'arch-layer'
  | 'flowchart'
  | 'sticky'
  | 'text'
  | 'math'
  | 'path'
  | 'image'
  | 'frame'
  | 'connect';

export interface ElementConflict {
  elementId: string;
  elementTitle: string;
  localDraft: Partial<CanvasElement>;
  remoteVersion: CanvasElement;
}

export const DEFAULT_CANVAS_FOLDERS = [
  'System Architecture',
  'Class Design',
  'Game Flow',
  'UI Concepts',
  'Brainstorming',
] as const;

export const GAME_DESIGN_CATEGORIES: { id: GameDesignCategory; label: string }[] = [
  { id: 'rules', label: 'Game Rules' },
  { id: 'flow', label: 'Gameplay Flow' },
  { id: 'states', label: 'Game States' },
  { id: 'interactions', label: 'Player Interactions' },
  { id: 'board', label: 'Board & Visual Layout' },
  { id: 'animation', label: 'Animation & Feedback' },
  { id: 'ui', label: 'UI & Visual References' },
];

export const DEFAULT_NOTEBOOK_FOLDERS = [
  'Architecture Decisions',
  'Algorithms & Logic',
  'Probability & Math',
  'Design Discussions',
] as const;

export const MEMBER_COLORS = ['#3B82F6', '#10B981', '#F59E0B'] as const;
