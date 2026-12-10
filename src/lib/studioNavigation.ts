import type { StudioRoom } from '../types/studio';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface NavHistoryEntry {
  room: StudioRoom;
  canvasId?: string | null;
  archId?: string | null;
  gameDocId?: string | null;
  workItemId?: string | null;
  notebookId?: string | null;
}

export interface NavHistoryState {
  entries: NavHistoryEntry[];
  index: number;
}

export function detectIsMac(): boolean {
  if (typeof navigator === 'undefined') return true;
  const platform = (navigator.platform || navigator.userAgent || '').toLowerCase();
  return platform.includes('mac') || platform.includes('iphone') || platform.includes('ipad');
}

/**
 * Formats platform-neutral shortcuts (e.g. "Mod+K", "Mod+Shift+P", "Alt+Left")
 * into native Mac symbols or Windows/Linux labels.
 */
export function formatShortcut(shortcut: string, isMac = detectIsMac()): string {
  if (!shortcut) return '';
  let out = shortcut;
  if (isMac) {
    out = out
      .replace(/\bMod\+/gi, '⌘')
      .replace(/\bCtrl\+/gi, '⌘')
      .replace(/\bAlt\+/gi, '⌥')
      .replace(/\bShift\+/gi, '⇧')
      .replace(/\bLeft\b/g, '←')
      .replace(/\bRight\b/g, '→')
      .replace(/\bUp\b/g, '↑')
      .replace(/\bDown\b/g, '↓');
  } else {
    out = out
      .replace(/\bMod\+/gi, 'Ctrl+')
      .replace(/⌘/g, 'Ctrl+')
      .replace(/⌥/g, 'Alt+')
      .replace(/⇧/g, 'Shift+')
      .replace(/\bLeft\b/g, '←')
      .replace(/\bRight\b/g, '→')
      .replace(/\bUp\b/g, '↑')
      .replace(/\bDown\b/g, '↓');
  }
  return out;
}

/** True when typing should win over room-level keyboard shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el?.tagName) return false;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || Boolean(el.isContentEditable);
}

function navDocId(entry: NavHistoryEntry): string | null {
  if (entry.room === 'canvas') return entry.canvasId || null;
  if (entry.room === 'architecture') return entry.archId || null;
  if (entry.room === 'game-design') return entry.gameDocId || null;
  if (entry.room === 'work') return entry.workItemId || null;
  if (entry.room === 'notebook') return entry.notebookId || null;
  return null;
}

export function navEntriesEqual(a: NavHistoryEntry | undefined, b: NavHistoryEntry | undefined): boolean {
  if (!a || !b) return false;
  return a.room === b.room && navDocId(a) === navDocId(b);
}

export function createNavHistory(initial: NavHistoryEntry): NavHistoryState {
  return { entries: [initial], index: 0 };
}

export function pushNavEntry(
  state: NavHistoryState,
  next: NavHistoryEntry,
  maxEntries = 50
): NavHistoryState {
  const current = state.entries[state.index];
  if (navEntriesEqual(current, next)) {
    return state;
  }
  if (current.room === next.room) {
    // Rooms cannot be navigated to "no document", so it never earns its own history step.
    if (!navDocId(next)) return state;
    // A room resolving its default document refines the current step instead of adding one.
    if (!navDocId(current)) {
      const entries = state.entries.slice();
      entries[state.index] = next;
      return { ...state, entries };
    }
  }
  const truncated = state.entries.slice(0, state.index + 1);
  truncated.push(next);
  const trimmed =
    truncated.length > maxEntries
      ? truncated.slice(truncated.length - maxEntries)
      : truncated;
  return {
    entries: trimmed,
    index: trimmed.length - 1,
  };
}

export function stepNavHistory(
  state: NavHistoryState,
  delta: -1 | 1
): { state: NavHistoryState; entry: NavHistoryEntry | null } {
  const targetIdx = state.index + delta;
  if (targetIdx < 0 || targetIdx >= state.entries.length) {
    return { state, entry: null };
  }
  return {
    state: { ...state, index: targetIdx },
    entry: state.entries[targetIdx],
  };
}

export type CanvasArrowAction =
  | { kind: 'pan'; dx: number; dy: number }
  | { kind: 'nudge'; dx: number; dy: number };

/**
 * Pure arrow-key behavior for the Design Canvas:
 * - When nothing is selected (or Alt is held), arrow keys glide the camera viewport
 *   so users can navigate freely without switching to the Hand/Pan tool.
 * - When elements are selected (and Alt is not held), arrow keys nudge them precisely.
 */
export function computeCanvasArrowAction(params: {
  key: 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';
  hasSelection: boolean;
  shiftKey: boolean;
  altKey: boolean;
  snapToGrid: boolean;
}): CanvasArrowAction {
  const { key, hasSelection, shiftKey, altKey, snapToGrid } = params;
  const dirX = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  const dirY = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;

  if (!hasSelection || altKey) {
    // Natural viewport panning: ArrowRight reveals content to the right -> panX decreases
    const panStep = shiftKey ? 180 : 64;
    return {
      kind: 'pan',
      dx: dirX === 0 ? 0 : -dirX * panStep,
      dy: dirY === 0 ? 0 : -dirY * panStep,
    };
  }

  const nudgeStep = snapToGrid
    ? shiftKey
      ? 48
      : 16
    : shiftKey
    ? 20
    : 4;
  return {
    kind: 'nudge',
    dx: dirX * nudgeStep,
    dy: dirY * nudgeStep,
  };
}

export function clampMenuPosition(params: {
  x: number;
  y: number;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  padding?: number;
}): { left: number; top: number } {
  const pad = params.padding ?? 10;
  const maxLeft = Math.max(pad, params.viewportWidth - params.menuWidth - pad);
  const maxTop = Math.max(pad, params.viewportHeight - params.menuHeight - pad);
  return {
    left: Math.max(pad, Math.min(maxLeft, params.x)),
    top: Math.max(pad, Math.min(maxTop, params.y)),
  };
}

export function clampSidebarWidth(width: number, min: number, max: number): number {
  if (!Number.isFinite(width)) return min;
  return Math.round(Math.max(min, Math.min(max, width)));
}

export interface FlatTreeRow {
  id: string;
  parentId?: string;
  hasChildren?: boolean;
  isCollapsed?: boolean;
}

export type TreeKeyResult =
  | { type: 'select'; id: string }
  | { type: 'expand'; id: string }
  | { type: 'collapse'; id: string }
  | { type: 'none' };

/**
 * VS Code Explorer-style keyboard navigation for flat visible tree rows.
 */
export function computeTreeKeyAction(
  rows: FlatTreeRow[],
  activeId: string | null,
  key: string
): TreeKeyResult {
  if (rows.length === 0) return { type: 'none' };
  const idx = activeId ? rows.findIndex((r) => r.id === activeId) : -1;

  if (key === 'ArrowDown') {
    const nextIdx = idx < 0 ? 0 : Math.min(rows.length - 1, idx + 1);
    return { type: 'select', id: rows[nextIdx].id };
  }
  if (key === 'ArrowUp') {
    const prevIdx = idx < 0 ? rows.length - 1 : Math.max(0, idx - 1);
    return { type: 'select', id: rows[prevIdx].id };
  }
  if (key === 'Home') {
    return { type: 'select', id: rows[0].id };
  }
  if (key === 'End') {
    return { type: 'select', id: rows[rows.length - 1].id };
  }
  if (idx < 0) return { type: 'none' };

  const cur = rows[idx];
  if (key === 'ArrowRight') {
    if (cur.hasChildren && cur.isCollapsed) {
      return { type: 'expand', id: cur.id };
    }
    if (cur.hasChildren && idx + 1 < rows.length && rows[idx + 1].parentId === cur.id) {
      return { type: 'select', id: rows[idx + 1].id };
    }
    return { type: 'none' };
  }
  if (key === 'ArrowLeft') {
    if (cur.hasChildren && !cur.isCollapsed) {
      return { type: 'collapse', id: cur.id };
    }
    if (cur.parentId && rows.some((r) => r.id === cur.parentId)) {
      return { type: 'select', id: cur.parentId };
    }
    return { type: 'none' };
  }
  return { type: 'none' };
}
