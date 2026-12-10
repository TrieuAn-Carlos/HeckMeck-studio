/**
 * Deterministic UML & Architecture Diagram Layout Engine.
 * - Produces clean, non-overlapping layered diagrams for newly created elements.
 * - Strictly preserves manual coordinates of existing elements when editing a diagram.
 */

export interface LayoutBoxInput {
  id: string;
  kind: string;
  title: string;
  umlFields?: string[];
  umlMethods?: string[];
  body?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  isExisting?: boolean;
  layerHint?: number;
}

export interface LayoutEdgeInput {
  sourceId: string;
  targetId: string;
  relationType: string;
  sourceAnchor?: string;
  targetAnchor?: string;
}

export interface PositionedBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export function estimateElementSize(box: LayoutBoxInput): { width: number; height: number } {
  if (typeof box.width === 'number' && typeof box.height === 'number' && box.width >= 60 && box.height >= 40) {
    return {
      width: Math.max(60, Math.min(1200, Math.round(box.width))),
      height: Math.max(40, Math.min(1000, Math.round(box.height))),
    };
  }
  const fields = box.umlFields || [];
  const methods = box.umlMethods || [];
  const isUml =
    box.kind === 'uml-class' || box.kind === 'uml-interface' || box.kind === 'uml-enum';

  if (isUml) {
    const longestLine = Math.max(
      box.title.length,
      ...fields.map((f) => f.length),
      ...methods.map((m) => m.length),
      18
    );
    const width = Math.max(220, Math.min(380, Math.round(longestLine * 7.2 + 44)));
    const rows = Math.max(1, fields.length) + Math.max(1, methods.length);
    const height = Math.max(128, Math.min(460, 56 + rows * 20 + 24));
    return { width, height };
  }

  if (box.kind === 'arch-layer' || box.kind === 'frame') {
    return { width: 520, height: 220 };
  }

  if (box.kind === 'sticky' || box.kind === 'text') {
    const lines = Math.max(2, Math.ceil((box.body || '').length / 34));
    return { width: 220, height: Math.max(96, Math.min(280, 44 + lines * 18)) };
  }

  return { width: 220, height: 120 };
}

function boxesOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  margin = 36
): boolean {
  return !(
    a.x + a.width + margin <= b.x ||
    b.x + b.width + margin <= a.x ||
    a.y + a.height + margin <= b.y ||
    b.y + b.height + margin <= a.y
  );
}

/**
 * Computes deterministic, non-overlapping positions for newly created elements while
 * NEVER modifying coordinates of existing manually positioned elements.
 */
export function computeDiagramLayout(
  boxes: LayoutBoxInput[],
  edges: LayoutEdgeInput[]
): Map<string, PositionedBox> {
  const placed = new Map<string, PositionedBox>();
  const existingBoxes: PositionedBox[] = [];
  const newBoxesNeedingLayout: LayoutBoxInput[] = [];

  for (const box of boxes) {
    const size = estimateElementSize(box);
    if (box.isExisting || (typeof box.x === 'number' && typeof box.y === 'number')) {
      const pos: PositionedBox = {
        id: box.id,
        x: Math.round(box.x ?? 80),
        y: Math.round(box.y ?? 80),
        width: size.width,
        height: size.height,
      };
      placed.set(box.id, pos);
      existingBoxes.push(pos);
    } else {
      newBoxesNeedingLayout.push(box);
    }
  }

  if (newBoxesNeedingLayout.length === 0) {
    return placed;
  }

  // Compute topological depth (rank) among new boxes using directed edges
  // Inheritance / implementation puts base class/interface above subclass
  const newIds = new Set(newBoxesNeedingLayout.map((b) => b.id));
  const incomingCount = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const b of newBoxesNeedingLayout) {
    incomingCount.set(b.id, 0);
    adj.set(b.id, []);
  }

  for (const edge of edges) {
    if (!newIds.has(edge.sourceId) || !newIds.has(edge.targetId) || edge.sourceId === edge.targetId) {
      continue;
    }
    const isGeneralization =
      edge.relationType === 'inheritance' || edge.relationType === 'implementation';
    // Parent/interface on top row, subtype below
    const parent = isGeneralization ? edge.targetId : edge.sourceId;
    const child = isGeneralization ? edge.sourceId : edge.targetId;
    adj.get(parent)!.push(child);
    incomingCount.set(child, (incomingCount.get(child) || 0) + 1);
  }

  const rankMap = new Map<string, number>();
  const queue: string[] = [];
  for (const b of newBoxesNeedingLayout) {
    if (typeof b.layerHint === 'number') {
      rankMap.set(b.id, Math.max(0, b.layerHint));
    } else if ((incomingCount.get(b.id) || 0) === 0) {
      rankMap.set(b.id, 0);
      queue.push(b.id);
    }
  }

  // Kahn-like rank relaxation with cycle guard
  let guard = 0;
  while (queue.length > 0 && guard < newBoxesNeedingLayout.length * 4) {
    guard++;
    const cur = queue.shift()!;
    const curRank = rankMap.get(cur) || 0;
    for (const nxt of adj.get(cur) || []) {
      const nextRank = Math.min(6, Math.max(rankMap.get(nxt) || 0, curRank + 1));
      rankMap.set(nxt, nextRank);
      const deg = (incomingCount.get(nxt) || 1) - 1;
      incomingCount.set(nxt, deg);
      if (deg <= 0) queue.push(nxt);
    }
  }

  for (const b of newBoxesNeedingLayout) {
    if (!rankMap.has(b.id)) {
      rankMap.set(b.id, b.kind === 'uml-interface' ? 0 : b.kind === 'uml-enum' ? 2 : 1);
    }
  }

  // Group by rank and wrap wide rows cleanly (max 4 boxes per row)
  const rowsByRank = new Map<number, LayoutBoxInput[]>();
  for (const b of newBoxesNeedingLayout) {
    const r = rankMap.get(b.id) || 0;
    const list = rowsByRank.get(r) || [];
    list.push(b);
    rowsByRank.set(r, list);
  }

  // Determine clean starting origin:
  // If editing an existing diagram, place new elements into open whitespace to the right
  // (or below if the diagram is already wide) without touching existing manual coordinates!
  let originX = 80;
  let originY = 80;
  if (existingBoxes.length > 0) {
    const minX = Math.min(...existingBoxes.map((b) => b.x));
    const maxX = Math.max(...existingBoxes.map((b) => b.x + b.width));
    const minY = Math.min(...existingBoxes.map((b) => b.y));
    const maxY = Math.max(...existingBoxes.map((b) => b.y + b.height));
    if (maxX - minX > 1200) {
      originX = Math.round(minX);
      originY = Math.round(maxY + 96);
    } else {
      originX = Math.round(maxX + 112);
      originY = Math.round(minY);
    }
  }

  const gapX = 80;
  const gapY = 76;
  const maxPerRow = 4;
  let cursorY = originY;
  const sortedRanks = Array.from(rowsByRank.keys()).sort((a, b) => a - b);

  for (const rank of sortedRanks) {
    const group = rowsByRank.get(rank) || [];
    for (let i = 0; i < group.length; i += maxPerRow) {
      const slice = group.slice(i, i + maxPerRow);
      let cursorX = originX;
      let rowMaxHeight = 0;

      for (const box of slice) {
        const size = estimateElementSize(box);
        const candidate: PositionedBox = {
          id: box.id,
          x: Math.round(cursorX / 16) * 16,
          y: Math.round(cursorY / 16) * 16,
          width: size.width,
          height: size.height,
        };

        // Ensure zero overlap against any existing or already-placed boxes
        let tries = 0;
        while (
          tries < 20 &&
          Array.from(placed.values()).some((other) => boxesOverlap(candidate, other, 32))
        ) {
          candidate.x += size.width + gapX;
          tries++;
        }

        placed.set(box.id, candidate);
        cursorX = candidate.x + candidate.width + gapX;
        rowMaxHeight = Math.max(rowMaxHeight, candidate.height);
      }

      cursorY += rowMaxHeight + gapY;
    }
  }

  return placed;
}

/**
 * Picks clean source & target anchor sides based on relative positions of connected boxes.
 */
export function pickSmartAnchors(
  source: PositionedBox | undefined,
  target: PositionedBox | undefined
): { sourceAnchor: 'top' | 'right' | 'bottom' | 'left'; targetAnchor: 'top' | 'right' | 'bottom' | 'left' } {
  if (!source || !target) {
    return { sourceAnchor: 'right', targetAnchor: 'left' };
  }
  const sx = source.x + source.width / 2;
  const sy = source.y + source.height / 2;
  const tx = target.x + target.width / 2;
  const ty = target.y + target.height / 2;
  const dx = tx - sx;
  const dy = ty - sy;

  if (Math.abs(dy) >= Math.abs(dx)) {
    return dy >= 0
      ? { sourceAnchor: 'bottom', targetAnchor: 'top' }
      : { sourceAnchor: 'top', targetAnchor: 'bottom' };
  }
  return dx >= 0
    ? { sourceAnchor: 'right', targetAnchor: 'left' }
    : { sourceAnchor: 'left', targetAnchor: 'right' };
}
