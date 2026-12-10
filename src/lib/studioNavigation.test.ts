import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampMenuPosition,
  clampSidebarWidth,
  computeCanvasArrowAction,
  computeTreeKeyAction,
  createNavHistory,
  formatShortcut,
  pushNavEntry,
  stepNavHistory,
} from './studioNavigation';

test('formatShortcut adapts to Mac and Windows/Linux conventions', () => {
  assert.equal(formatShortcut('Mod+K', true), '⌘K');
  assert.equal(formatShortcut('Mod+K', false), 'Ctrl+K');
  assert.equal(formatShortcut('Mod+Shift+P', true), '⌘⇧P');
  assert.equal(formatShortcut('Mod+Shift+P', false), 'Ctrl+Shift+P');
  assert.equal(formatShortcut('Alt+Left', true), '⌥←');
  assert.equal(formatShortcut('Alt+Left', false), 'Alt+←');
});

test('navigation history deduplicates consecutive entries and supports back/forward', () => {
  let hist = createNavHistory({ room: 'overview' });
  hist = pushNavEntry(hist, { room: 'overview' });
  assert.equal(hist.entries.length, 1);

  hist = pushNavEntry(hist, { room: 'canvas', canvasId: 'c1' });
  hist = pushNavEntry(hist, { room: 'architecture', archId: 'a1' });
  assert.equal(hist.index, 2);

  const back1 = stepNavHistory(hist, -1);
  assert.equal(back1.entry?.room, 'canvas');
  assert.equal(back1.entry?.canvasId, 'c1');

  const fwd1 = stepNavHistory(back1.state, 1);
  assert.equal(fwd1.entry?.room, 'architecture');

  // Pushing from middle truncates forward branch
  const branched = pushNavEntry(back1.state, { room: 'notebook', notebookId: 'n1' });
  assert.equal(branched.entries.length, 3);
  assert.equal(branched.entries[2].room, 'notebook');
  assert.equal(stepNavHistory(branched, 1).entry, null);
});

test('a room resolving its default document does not create a dead Back step', () => {
  let hist = createNavHistory({ room: 'overview' });
  hist = pushNavEntry(hist, { room: 'notebook', notebookId: null });
  hist = pushNavEntry(hist, { room: 'notebook', notebookId: 'n1' });
  assert.equal(hist.entries.length, 2);
  assert.equal(stepNavHistory(hist, -1).entry?.room, 'overview');

  // Closing a document inside a room is not a navigation step either
  hist = pushNavEntry(hist, { room: 'work', workItemId: 'w1' });
  assert.equal(pushNavEntry(hist, { room: 'work', workItemId: null }), hist);
});

test('canvas arrow keys pan viewport when empty or Alt held, and nudge when selected', () => {
  const panRight = computeCanvasArrowAction({
    key: 'ArrowRight',
    hasSelection: false,
    shiftKey: false,
    altKey: false,
    snapToGrid: true,
  });
  assert.deepEqual(panRight, { kind: 'pan', dx: -64, dy: 0 });

  const fastPanDown = computeCanvasArrowAction({
    key: 'ArrowDown',
    hasSelection: true,
    shiftKey: true,
    altKey: true,
    snapToGrid: true,
  });
  assert.deepEqual(fastPanDown, { kind: 'pan', dx: 0, dy: -180 });

  const nudgeGrid = computeCanvasArrowAction({
    key: 'ArrowUp',
    hasSelection: true,
    shiftKey: false,
    altKey: false,
    snapToGrid: true,
  });
  assert.deepEqual(nudgeGrid, { kind: 'nudge', dx: 0, dy: -16 });

  const nudgeFree = computeCanvasArrowAction({
    key: 'ArrowLeft',
    hasSelection: true,
    shiftKey: false,
    altKey: false,
    snapToGrid: false,
  });
  assert.deepEqual(nudgeFree, { kind: 'nudge', dx: -4, dy: 0 });
});

test('context menu and sidebar width clamping stay within safe bounds', () => {
  const pos = clampMenuPosition({
    x: 1400,
    y: 880,
    menuWidth: 220,
    menuHeight: 260,
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.equal(pos.left, 1210);
  assert.equal(pos.top, 630);

  assert.equal(clampSidebarWidth(120, 200, 420), 200);
  assert.equal(clampSidebarWidth(500, 200, 420), 420);
  assert.equal(clampSidebarWidth(292.6, 200, 420), 293);
});

test('VS Code tree keyboard navigation handles arrows, expand, collapse, and parent jump', () => {
  const rows = [
    { id: 'layer-1', parentId: '', hasChildren: true, isCollapsed: false },
    { id: 'pkg-1', parentId: 'layer-1', hasChildren: true, isCollapsed: true },
    { id: 'cls-1', parentId: 'layer-1', hasChildren: false, isCollapsed: false },
  ];

  assert.deepEqual(computeTreeKeyAction(rows, 'layer-1', 'ArrowDown'), {
    type: 'select',
    id: 'pkg-1',
  });
  assert.deepEqual(computeTreeKeyAction(rows, 'pkg-1', 'ArrowRight'), {
    type: 'expand',
    id: 'pkg-1',
  });
  assert.deepEqual(computeTreeKeyAction(rows, 'layer-1', 'ArrowLeft'), {
    type: 'collapse',
    id: 'layer-1',
  });
  assert.deepEqual(computeTreeKeyAction(rows, 'cls-1', 'ArrowLeft'), {
    type: 'select',
    id: 'layer-1',
  });
  assert.deepEqual(computeTreeKeyAction(rows, 'layer-1', 'End'), {
    type: 'select',
    id: 'cls-1',
  });
});
