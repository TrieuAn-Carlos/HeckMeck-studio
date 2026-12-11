import type {
  AnchorSide,
  ArchitectureNode,
  CanvasEdge,
  CanvasElement,
  EdgeRelationType,
} from '../types/studio';

export interface Point {
  x: number;
  y: number;
}

export interface RectBox {
  kind?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CardSide = Exclude<AnchorSide, 'auto'>;

export interface SnapGuide {
  orientation: 'v' | 'h';
  pos: number;
  from: number;
  to: number;
}

export interface EdgeRouteOptions {
  parallelIndex?: number;
  parallelCount?: number;
  obstacles?: Array<RectBox & { id?: string; kind?: string }>;
}

export interface ParallelEdgeSlot {
  index: number;
  count: number;
}

export interface MagneticTargetResult {
  element: CanvasElement;
  side: CardSide;
  snapPoint: Point;
}

export function resolveElementDisplayWithNode(
  el: CanvasElement,
  linked: ArchitectureNode | undefined
): {
  title: string;
  stereotype: string;
  fields: string[];
  methods: string[];
  linkedNode: ArchitectureNode | undefined;
} {
  if (linked) {
    const stereotype =
      linked.kind === 'interface'
        ? '«interface»'
        : linked.kind === 'enum'
        ? '«enumeration»'
        : el.body?.trim() || '';
    return {
      title: linked.name,
      stereotype,
      fields: linked.fields,
      methods: linked.methods,
      linkedNode: linked,
    };
  }
  const stereotype =
    el.kind === 'uml-interface'
      ? el.body?.trim() || '«interface»'
      : el.kind === 'uml-enum'
      ? el.body?.trim() || '«enumeration»'
      : el.body?.trim() || '';
  return {
    title: el.title,
    stereotype,
    fields: el.umlFields || [],
    methods: el.umlMethods || [],
    linkedNode: undefined,
  };
}

export function resolveElementDisplay(
  el: CanvasElement,
  archMap: Map<string, ArchitectureNode>
): {
  title: string;
  stereotype: string;
  fields: string[];
  methods: string[];
  linkedNode: ArchitectureNode | undefined;
} {
  const linked = el.archEntityId ? archMap.get(el.archEntityId) : undefined;
  return resolveElementDisplayWithNode(el, linked);
}

/**
 * Computes deterministic parallel-edge lane indices so multiple edges between
 * the same two UML nodes separate cleanly instead of overlapping.
 */
export function computeParallelEdgeMap(edges: CanvasEdge[]): Map<string, ParallelEdgeSlot> {
  const groups = new Map<string, CanvasEdge[]>();
  for (const edge of edges) {
    const key =
      edge.sourceId < edge.targetId
        ? `${edge.sourceId}::${edge.targetId}`
        : `${edge.targetId}::${edge.sourceId}`;
    const list = groups.get(key);
    if (list) list.push(edge);
    else groups.set(key, [edge]);
  }
  const map = new Map<string, ParallelEdgeSlot>();
  groups.forEach((list) => {
    list.sort((a, b) => a.id.localeCompare(b.id));
    list.forEach((edge, idx) => {
      map.set(edge.id, { index: idx, count: list.length });
    });
  });
  return map;
}

export function getAnchorPoint(el: RectBox, side: CardSide, laneOffset = 0): Point {
  const clamp = (val: number, min: number, max: number) =>
    min <= max ? Math.max(min, Math.min(max, val)) : (min + max) / 2;
  const edgePad = 14;
  switch (side) {
    case 'top':
      return {
        x: clamp(el.x + el.width / 2 + laneOffset, el.x + edgePad, el.x + el.width - edgePad),
        y: el.y,
      };
    case 'right':
      return {
        x: el.x + el.width,
        y: clamp(el.y + el.height / 2 + laneOffset, el.y + edgePad, el.y + el.height - edgePad),
      };
    case 'bottom':
      return {
        x: clamp(el.x + el.width / 2 + laneOffset, el.x + edgePad, el.x + el.width - edgePad),
        y: el.y + el.height,
      };
    case 'left':
      return {
        x: el.x,
        y: clamp(el.y + el.height / 2 + laneOffset, el.y + edgePad, el.y + el.height - edgePad),
      };
  }
}

/**
 * StarUML-style optimal face selection considering actual box gaps & aspect ratios,
 * not just raw center-to-center delta.
 */
export function chooseAutoSides(
  src: RectBox,
  tgt: RectBox
): { srcSide: CardSide; tgtSide: CardSide } {
  const sx = src.x + src.width / 2;
  const sy = src.y + src.height / 2;
  const tx = tgt.x + tgt.width / 2;
  const ty = tgt.y + tgt.height / 2;
  const dx = tx - sx;
  const dy = ty - sy;

  const rightGap = tgt.x - (src.x + src.width);
  const leftGap = src.x - (tgt.x + tgt.width);
  const bottomGap = tgt.y - (src.y + src.height);
  const topGap = src.y - (tgt.y + tgt.height);

  const horizSeparated = rightGap > 8 || leftGap > 8;
  const vertSeparated = bottomGap > 8 || topGap > 8;

  // Strictly separated along one axis (overlapping on the other)
  if (horizSeparated && !vertSeparated) {
    return dx >= 0 ? { srcSide: 'right', tgtSide: 'left' } : { srcSide: 'left', tgtSide: 'right' };
  }
  if (vertSeparated && !horizSeparated) {
    return dy >= 0 ? { srcSide: 'bottom', tgtSide: 'top' } : { srcSide: 'top', tgtSide: 'bottom' };
  }

  // Diagonally separated or overlapping: compare aspect-normalized ratios
  const normX = Math.abs(dx) / Math.max(40, (src.width + tgt.width) / 2);
  const normY = Math.abs(dy) / Math.max(40, (src.height + tgt.height) / 2);

  if (normX >= normY) {
    return dx >= 0 ? { srcSide: 'right', tgtSide: 'left' } : { srcSide: 'left', tgtSide: 'right' };
  }
  return dy >= 0 ? { srcSide: 'bottom', tgtSide: 'top' } : { srcSide: 'top', tgtSide: 'bottom' };
}

/**
 * Picks the edge of a box that best faces an external cursor point.
 */
export function chooseSideFacingPoint(box: RectBox, pt: Point): CardSide {
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  const normX = Math.abs(dx) / Math.max(24, box.width / 2);
  const normY = Math.abs(dy) / Math.max(24, box.height / 2);
  if (normX >= normY) {
    return dx >= 0 ? 'right' : 'left';
  }
  return dy >= 0 ? 'bottom' : 'top';
}

/**
 * Finds the best magnetic target element under or near the cursor for StarUML-style
 * full-body connector dropping. Prioritizes non-container nodes over frames/layers.
 */
export function findMagneticConnectTarget(
  cursor: Point,
  elements: CanvasElement[],
  excludeId: string,
  magneticPad = 14
): MagneticTargetResult | null {
  const eligible = elements
    .filter((el) => el.id !== excludeId && el.kind !== 'path')
    .sort((a, b) => b.zIndex - a.zIndex);

  const nonContainers = eligible.filter((el) => el.kind !== 'frame' && el.kind !== 'arch-layer');
  const containers = eligible.filter((el) => el.kind === 'frame' || el.kind === 'arch-layer');

  const distToRect = (r: RectBox, p: Point) => {
    const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.width));
    const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.height));
    return Math.hypot(dx, dy);
  };

  // 1. Direct inside-body hit on non-container (topmost zIndex wins)
  for (const el of nonContainers) {
    if (
      cursor.x >= el.x - 4 &&
      cursor.x <= el.x + el.width + 4 &&
      cursor.y >= el.y - 4 &&
      cursor.y <= el.y + el.height + 4
    ) {
      const side = chooseSideFacingPoint(el, cursor);
      return { element: el, side, snapPoint: getAnchorPoint(el, side) };
    }
  }

  // 2. Magnetic halo hit around non-container (closest distance within magneticPad)
  let best: { el: CanvasElement; dist: number } | null = null;
  for (const el of nonContainers) {
    const d = distToRect(el, cursor);
    if (d <= magneticPad && (!best || d < best.dist)) {
      best = { el, dist: d };
    }
  }
  if (best) {
    const side = chooseSideFacingPoint(best.el, cursor);
    return { element: best.el, side, snapPoint: getAnchorPoint(best.el, side) };
  }

  // 3. Fallback: direct hit on container border/header (within 18px of edges)
  for (const el of containers) {
    const insideOuter =
      cursor.x >= el.x - 6 &&
      cursor.x <= el.x + el.width + 6 &&
      cursor.y >= el.y - 6 &&
      cursor.y <= el.y + el.height + 6;
    const insideInner =
      cursor.x > el.x + 20 &&
      cursor.x < el.x + el.width - 20 &&
      cursor.y > el.y + 32 &&
      cursor.y < el.y + el.height - 20;
    if (insideOuter && !insideInner) {
      const side = chooseSideFacingPoint(el, cursor);
      return { element: el, side, snapPoint: getAnchorPoint(el, side) };
    }
  }

  return null;
}

function nudgePoint(p: Point, side: CardSide, dist: number): Point {
  if (side === 'left') return { x: p.x - dist, y: p.y };
  if (side === 'right') return { x: p.x + dist, y: p.y };
  if (side === 'top') return { x: p.x, y: p.y - dist };
  return { x: p.x, y: p.y + dist };
}

function expandRect(r: RectBox, pad: number): RectBox {
  return {
    x: r.x - pad,
    y: r.y - pad,
    width: r.width + pad * 2,
    height: r.height + pad * 2,
  };
}

function segmentIntersectsRect(a: Point, b: Point, r: RectBox): boolean {
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  const rRight = r.x + r.width;
  const rBottom = r.y + r.height;

  // Quick AABB reject
  if (maxX <= r.x || minX >= rRight || maxY <= r.y || minY >= rBottom) {
    return false;
  }

  // Horizontal segment
  if (Math.abs(a.y - b.y) < 0.5) {
    return a.y > r.y && a.y < rBottom && maxX > r.x && minX < rRight;
  }
  // Vertical segment
  if (Math.abs(a.x - b.x) < 0.5) {
    return a.x > r.x && a.x < rRight && maxY > r.y && minY < rBottom;
  }
  return true;
}

function simplifyOrthoPoints(raw: Point[]): Point[] {
  const dedup: Point[] = [];
  for (const p of raw) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.abs(prev.x - p.x) > 0.5 || Math.abs(prev.y - p.y) > 0.5) {
      dedup.push({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
    }
  }
  if (dedup.length <= 2) return dedup;

  const out: Point[] = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const prev = out[out.length - 1];
    const cur = dedup[i];
    const next = dedup[i + 1];
    const sameX = Math.abs(prev.x - cur.x) < 0.5 && Math.abs(cur.x - next.x) < 0.5;
    const sameY = Math.abs(prev.y - cur.y) < 0.5 && Math.abs(cur.y - next.y) < 0.5;
    if (!sameX && !sameY) {
      out.push(cur);
    }
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}

function polylineMidpoint(pts: Point[]): Point {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  let totalLen = 0;
  const segLens: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    segLens.push(len);
    totalLen += len;
  }
  if (totalLen < 1) return pts[0];
  let target = totalLen / 2;
  for (let i = 0; i < segLens.length; i++) {
    if (target <= segLens[i] || i === segLens.length - 1) {
      const t = segLens[i] > 0 ? Math.max(0, Math.min(1, target / segLens[i])) : 0.5;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
      };
    }
    target -= segLens[i];
  }
  return pts[Math.floor(pts.length / 2)];
}

function buildObstacleAwareOrthogonal(
  start: Point,
  end: Point,
  sSide: CardSide,
  tSide: CardSide,
  src: RectBox,
  tgt: RectBox,
  laneShift: number,
  obstacles: RectBox[]
): Point[] {
  const horizStart = sSide === 'left' || sSide === 'right';
  const horizEnd = tSide === 'left' || tSide === 'right';

  // Adaptive stub length so closely-spaced boxes don't overshoot into each other
  const rawDist = Math.hypot(end.x - start.x, end.y - start.y);
  const stub = Math.max(12, Math.min(24, rawDist * 0.25));
  const p1 = nudgePoint(start, sSide, stub);
  const p2 = nudgePoint(end, tSide, stub);

  // Obstacles padded cleanly so lines maintain crisp breathing space without false hits in narrow gaps
  const obsPadded = obstacles.map((o) => expandRect(o, 6));
  const srcTight = expandRect(src, 1);
  const tgtTight = expandRect(tgt, 1);

  const scoreCandidate = (rawPts: Point[]): { pts: Point[]; score: number } => {
    const pts = simplifyOrthoPoints(rawPts);
    let hits = 0;
    let totalLen = 0;

    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      totalLen += Math.hypot(b.x - a.x, b.y - a.y);

      const isFirst = i === 0;
      const isLast = i === pts.length - 2;

      // Check intermediate segments against source/target interiors so line never cuts through them
      if (!isFirst && segmentIntersectsRect(a, b, srcTight)) hits += 2;
      if (!isLast && segmentIntersectsRect(a, b, tgtTight)) hits += 2;

      // Check against all other UML/diagram obstacles
      for (const obs of obsPadded) {
        if (segmentIntersectsRect(a, b, obs)) {
          hits += 3;
        }
      }
    }

    const bends = Math.max(0, pts.length - 2);
    return { pts, score: hits * 100000 + bends * 32 + totalLen };
  };

  const candidates: Point[][] = [];

  // Primary clean Z / L routes (with parallel laneShift on the shared middle track)
  if (horizStart && horizEnd) {
    const midX = (p1.x + p2.x) / 2 + laneShift;
    candidates.push([start, p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2, end]);
    if (Math.abs(start.y - end.y) < 1 && ((sSide === 'right' && end.x > start.x) || (sSide === 'left' && end.x < start.x))) {
      candidates.push([start, end]);
    }
  } else if (!horizStart && !horizEnd) {
    const midY = (p1.y + p2.y) / 2 + laneShift;
    candidates.push([start, p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2, end]);
    if (Math.abs(start.x - end.x) < 1 && ((sSide === 'bottom' && end.y > start.y) || (sSide === 'top' && end.y < start.y))) {
      candidates.push([start, end]);
    }
  } else if (horizStart) {
    candidates.push([start, p1, { x: p2.x, y: p1.y }, p2, end]);
    candidates.push([start, p1, { x: p1.x, y: p2.y }, p2, end]);
  } else {
    candidates.push([start, p1, { x: p1.x, y: p2.y }, p2, end]);
    candidates.push([start, p1, { x: p2.x, y: p1.y }, p2, end]);
  }

  // Evaluate primary candidates first — fast path when there is no collision!
  let best = scoreCandidate(candidates[0]);
  for (let i = 1; i < candidates.length; i++) {
    const res = scoreCandidate(candidates[i]);
    if (res.score < best.score) best = res;
  }
  if (best.score < 100000) {
    return best.pts;
  }

  // Corridor detour generation around src, tgt, and obstacles (test both normal stub & tight stub for narrow gaps)
  const allBoxes = [src, tgt, ...obstacles];
  const minTop = Math.min(...allBoxes.map((b) => b.y)) - 20 + laneShift * 0.5;
  const maxBottom = Math.max(...allBoxes.map((b) => b.y + b.height)) + 20 + laneShift * 0.5;
  const minLeft = Math.min(...allBoxes.map((b) => b.x)) - 20 + laneShift * 0.5;
  const maxRight = Math.max(...allBoxes.map((b) => b.x + b.width)) + 20 + laneShift * 0.5;

  const yCorridors = new Set<number>([minTop, maxBottom]);
  const xCorridors = new Set<number>([minLeft, maxRight]);

  const pathMinX = Math.min(start.x, end.x) - 40;
  const pathMaxX = Math.max(start.x, end.x) + 40;
  const pathMinY = Math.min(start.y, end.y) - 40;
  const pathMaxY = Math.max(start.y, end.y) + 40;

  for (const b of allBoxes) {
    if (b.x + b.width >= pathMinX && b.x <= pathMaxX && b.y + b.height >= pathMinY && b.y <= pathMaxY) {
      yCorridors.add(b.y - 18 + laneShift * 0.4);
      yCorridors.add(b.y + b.height + 18 + laneShift * 0.4);
      xCorridors.add(b.x - 18 + laneShift * 0.4);
      xCorridors.add(b.x + b.width + 18 + laneShift * 0.4);
    }
  }

  const stubPairs: [Point, Point][] = [
    [p1, p2],
    [nudgePoint(start, sSide, 10), nudgePoint(end, tSide, 10)],
  ];

  const detourCandidates: Point[][] = [];
  for (const [sp1, sp2] of stubPairs) {
    yCorridors.forEach((cy) => {
      detourCandidates.push([start, sp1, { x: sp1.x, y: cy }, { x: sp2.x, y: cy }, sp2, end]);
    });
    xCorridors.forEach((cx) => {
      detourCandidates.push([start, sp1, { x: cx, y: sp1.y }, { x: cx, y: sp2.y }, sp2, end]);
    });
  }

  // 2-corner outer wrap for reversed perpendicular anchors
  if (horizStart && !horizEnd) {
    yCorridors.forEach((cy) => {
      xCorridors.forEach((cx) => {
        if (detourCandidates.length < 64) {
          detourCandidates.push([start, p1, { x: cx, y: p1.y }, { x: cx, y: cy }, { x: p2.x, y: cy }, p2, end]);
        }
      });
    });
  } else if (!horizStart && horizEnd) {
    xCorridors.forEach((cx) => {
      yCorridors.forEach((cy) => {
        if (detourCandidates.length < 64) {
          detourCandidates.push([start, p1, { x: p1.x, y: cy }, { x: cx, y: cy }, { x: cx, y: p2.y }, p2, end]);
        }
      });
    });
  }

  for (const cand of detourCandidates) {
    const res = scoreCandidate(cand);
    if (res.score < best.score) best = res;
  }

  return best.pts;
}

export function buildEdgePath(
  edge: CanvasEdge,
  src: RectBox,
  tgt: RectBox,
  options?: EdgeRouteOptions
): {
  d: string;
  start: Point;
  end: Point;
  mid: Point;
  srcOffset: Point;
  tgtOffset: Point;
  resolvedSrcSide: CardSide;
  resolvedTgtSide: CardSide;
} {
  const auto = chooseAutoSides(src, tgt);
  const sSide = edge.sourceAnchor === 'auto' ? auto.srcSide : edge.sourceAnchor;
  const tSide = edge.targetAnchor === 'auto' ? auto.tgtSide : edge.targetAnchor;

  const parallelCount = options?.parallelCount ?? 1;
  const parallelIndex = options?.parallelIndex ?? 0;
  // Flip offset sign when sourceId > targetId so opposite-direction edges still spread cleanly
  const dirSign = edge.sourceId < edge.targetId ? 1 : -1;
  const laneSpacing = 20;
  const laneOffset =
    parallelCount > 1
      ? (parallelIndex - (parallelCount - 1) / 2) * laneSpacing * dirSign
      : 0;

  const start = getAnchorPoint(src, sSide, laneOffset);
  const end = getAnchorPoint(tgt, tSide, laneOffset);

  // Auto-routed synchronous messages meet the lifelines at one instant.
  // Leave explicit anchors, self calls and non-overlapping lifelines alone.
  if (edge.relationType === 'sequence-msg' && edge.routing === 'straight' &&
      src.kind === 'sequence-lifeline' && tgt.kind === 'sequence-lifeline' &&
      edge.sourceAnchor === 'auto' && edge.targetAnchor === 'auto' && edge.sourceId !== edge.targetId) {
    const top = Math.max(src.y, tgt.y) + 52;
    const bottom = Math.min(src.y + src.height, tgt.y + tgt.height) - 12;
    if (bottom > top) {
      start.x = src.x + src.width / 2;
      end.x = tgt.x + tgt.width / 2;
      start.y = end.y = Math.max(top, Math.min(bottom, (top + bottom) / 2 + laneOffset));
    }
  }

  const srcOffset = nudgePoint(start, sSide, 18);
  const tgtOffset = nudgePoint(end, tSide, 18);

  if (edge.routing === 'straight') {
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    return {
      d: `M ${Math.round(start.x)} ${Math.round(start.y)} L ${Math.round(end.x)} ${Math.round(end.y)}`,
      start,
      end,
      mid,
      srcOffset,
      tgtOffset,
      resolvedSrcSide: sSide,
      resolvedTgtSide: tSide,
    };
  }

  if (edge.routing === 'curved') {
    const curveDist = Math.max(48, Math.min(110, Math.hypot(end.x - start.x, end.y - start.y) * 0.35));
    const c1 = nudgePoint(start, sSide, curveDist);
    const c2 = nudgePoint(end, tSide, curveDist);
    const mid = {
      x: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x,
      y: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y,
    };
    return {
      d: `M ${Math.round(start.x)} ${Math.round(start.y)} C ${Math.round(c1.x)} ${Math.round(c1.y)}, ${Math.round(c2.x)} ${Math.round(c2.y)}, ${Math.round(end.x)} ${Math.round(end.y)}`,
      start,
      end,
      mid,
      srcOffset,
      tgtOffset,
      resolvedSrcSide: sSide,
      resolvedTgtSide: tSide,
    };
  }

  // Filter out source, target, paths, and background container frames from obstacles
  const obstacles: RectBox[] = (options?.obstacles || []).filter(
    (o) =>
      o.id !== edge.sourceId &&
      o.id !== edge.targetId &&
      o.kind !== 'path' &&
      o.kind !== 'frame' &&
      o.kind !== 'arch-layer'
  );

  const pts = buildObstacleAwareOrthogonal(start, end, sSide, tSide, src, tgt, laneOffset * 0.65, obstacles);
  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${Math.round(p.x)} ${Math.round(p.y)}`).join(' ');
  const mid = polylineMidpoint(pts);

  return {
    d,
    start,
    end,
    mid,
    srcOffset,
    tgtOffset,
    resolvedSrcSide: sSide,
    resolvedTgtSide: tSide,
  };
}

/**
 * Builds a live StarUML-style orthogonal preview path while dragging a connector
 * toward either a magnetically snapped target box or free cursor position.
 */
export function buildLiveConnectPreviewPath(
  src: RectBox,
  fromAnchor: AnchorSide,
  cursor: Point,
  snappedTarget: MagneticTargetResult | null,
  obstacles?: Array<RectBox & { id?: string; kind?: string }>,
  sourceId?: string
): { d: string; start: Point; end: Point } {
  if (snappedTarget) {
    const pseudoEdge: CanvasEdge = {
      id: '__preview__',
      sourceId: sourceId || '__src__',
      targetId: snappedTarget.element.id,
      sourceAnchor: fromAnchor,
      targetAnchor: 'auto',
      relationType: 'association',
      routing: 'orthogonal',
      label: '',
      sourceMultiplicity: '',
      targetMultiplicity: '',
      rev: 0,
      createdBy: '',
      updatedBy: '',
      createdAt: null,
      updatedAt: null,
    };
    const res = buildEdgePath(pseudoEdge, src, snappedTarget.element, { obstacles });
    return { d: res.d, start: res.start, end: res.end };
  }

  const sSide: CardSide = fromAnchor === 'auto' ? chooseSideFacingPoint(src, cursor) : fromAnchor;
  const start = getAnchorPoint(src, sSide);
  const p1 = nudgePoint(start, sSide, 20);
  const horiz = sSide === 'left' || sSide === 'right';
  const pts = horiz
    ? simplifyOrthoPoints([start, p1, { x: (p1.x + cursor.x) / 2, y: p1.y }, { x: (p1.x + cursor.x) / 2, y: cursor.y }, cursor])
    : simplifyOrthoPoints([start, p1, { x: p1.x, y: (p1.y + cursor.y) / 2 }, { x: cursor.x, y: (p1.y + cursor.y) / 2 }, cursor]);

  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${Math.round(p.x)} ${Math.round(p.y)}`).join(' ');
  return { d, start, end: cursor };
}

export function getEdgeMarkerIds(rel: EdgeRelationType): {
  markerStart?: string;
  markerEnd?: string;
  dashed: boolean;
} {
  switch (rel) {
    case 'inheritance':
      return { markerEnd: 'url(#uml-hollow-triangle)', dashed: false };
    case 'implementation':
      return { markerEnd: 'url(#uml-hollow-triangle)', dashed: true };
    case 'composition':
      return { markerStart: 'url(#uml-filled-diamond)', markerEnd: 'url(#uml-open-arrow)', dashed: false };
    case 'aggregation':
      return { markerStart: 'url(#uml-hollow-diamond)', markerEnd: 'url(#uml-open-arrow)', dashed: false };
    case 'dependency':
      return { markerEnd: 'url(#uml-open-arrow)', dashed: true };
    case 'sequence-msg':
      return { markerEnd: 'url(#uml-filled-arrow)', dashed: false };
    case 'flow':
      return { markerEnd: 'url(#uml-filled-arrow)', dashed: false };
    case 'association':
    default:
      return { markerEnd: 'url(#uml-open-arrow)', dashed: false };
  }
}

export function computeSnapAndGuides(
  moving: { x: number; y: number; width: number; height: number },
  others: CanvasElement[],
  gridSize: number,
  snapToGrid: boolean
): { x: number; y: number; guides: SnapGuide[] } {
  const THRESHOLD = 6;
  let x = moving.x;
  let y = moving.y;
  const guides: SnapGuide[] = [];

  const mLeft = x;
  const mCenterX = x + moving.width / 2;
  const mRight = x + moving.width;
  const mTop = y;
  const mCenterY = y + moving.height / 2;
  const mBottom = y + moving.height;

  let snappedX = false;
  let snappedY = false;

  for (const o of others) {
    const oLeft = o.x;
    const oCenterX = o.x + o.width / 2;
    const oRight = o.x + o.width;
    const oTop = o.y;
    const oCenterY = o.y + o.height / 2;
    const oBottom = o.y + o.height;

    if (!snappedX) {
      const pairs: [number, number][] = [
        [mLeft, oLeft],
        [mCenterX, oCenterX],
        [mRight, oRight],
        [mLeft, oRight],
        [mRight, oLeft],
      ];
      for (const [mVal, oVal] of pairs) {
        if (Math.abs(mVal - oVal) <= THRESHOLD) {
          x += oVal - mVal;
          snappedX = true;
          guides.push({
            orientation: 'v',
            pos: oVal,
            from: Math.min(mTop, oTop) - 16,
            to: Math.max(mBottom, oBottom) + 16,
          });
          break;
        }
      }
    }

    if (!snappedY) {
      const pairs: [number, number][] = [
        [mTop, oTop],
        [mCenterY, oCenterY],
        [mBottom, oBottom],
        [mTop, oBottom],
        [mBottom, oTop],
      ];
      for (const [mVal, oVal] of pairs) {
        if (Math.abs(mVal - oVal) <= THRESHOLD) {
          y += oVal - mVal;
          snappedY = true;
          guides.push({
            orientation: 'h',
            pos: oVal,
            from: Math.min(mLeft, oLeft) - 16,
            to: Math.max(mRight, oRight) + 16,
          });
          break;
        }
      }
    }
  }

  if (snapToGrid) {
    if (!snappedX) x = Math.round(x / gridSize) * gridSize;
    if (!snappedY) y = Math.round(y / gridSize) * gridSize;
  }

  return { x: Math.round(x), y: Math.round(y), guides };
}

export function pointsToSvgPath(pts: Point[]): { d: string; x: number; y: number; width: number; height: number } {
  if (pts.length === 0) return { d: '', x: 0, y: 0, width: 20, height: 20 };
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);

  // Simplify points by minimum distance
  const simplified: Point[] = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = simplified[simplified.length - 1];
    if (Math.hypot(pts[i].x - prev.x, pts[i].y - prev.y) >= 3) {
      simplified.push(pts[i]);
    }
  }
  const d = simplified
    .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${Math.round(p.x - minX)} ${Math.round(p.y - minY)}`)
    .join(' ');

  return {
    d,
    x: Math.round(minX),
    y: Math.round(minY),
    width: Math.max(20, Math.round(maxX - minX)),
    height: Math.max(20, Math.round(maxY - minY)),
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Generates a crisp standalone SVG document of the current canvas with UML compartments,
 * smart obstacle-aware routing, parallel lane offsets, and UML markers.
 */
export function buildStandaloneCanvasSvg(
  elements: CanvasElement[],
  edges: CanvasEdge[],
  archMap: Map<string, ArchitectureNode>,
  isDark: boolean
): string {
  const pad = 48;
  const minX = elements.length ? Math.min(...elements.map((e) => e.x)) - pad : 0;
  const minY = elements.length ? Math.min(...elements.map((e) => e.y)) - pad : 0;
  const maxX = elements.length ? Math.max(...elements.map((e) => e.x + e.width)) + pad : 960;
  const maxY = elements.length ? Math.max(...elements.map((e) => e.y + e.height)) + pad : 600;
  const w = Math.max(400, maxX - minX);
  const h = Math.max(300, maxY - minY);

  const bg = isDark ? '#0D0F12' : '#F6F6F4';
  const cardBg = isDark ? '#151921' : '#FFFFFF';
  const ink = isDark ? '#ECEFF4' : '#14171C';
  const muted = isDark ? '#8E98A8' : '#5B6370';
  const border = isDark ? '#2A313D' : '#D5D8D2';
  const edgeStroke = isDark ? '#7B879B' : '#4B5563';

  const elMap = new Map(elements.map((e) => [e.id, e]));
  const sorted = [...elements].sort((a, b) => a.zIndex - b.zIndex);
  const parallelMap = computeParallelEdgeMap(edges);

  const edgeSvg = edges
    .map((edge) => {
      const s = elMap.get(edge.sourceId);
      const t = elMap.get(edge.targetId);
      if (!s || !t) return '';
      const slot = parallelMap.get(edge.id);
      const geom = buildEdgePath(edge, s, t, {
        parallelIndex: slot?.index,
        parallelCount: slot?.count,
        obstacles: elements,
      });
      const markers = getEdgeMarkerIds(edge.relationType);
      return `<g>
        <path d="${geom.d}" fill="none" stroke="${edgeStroke}" stroke-width="1.6" ${
        markers.dashed ? 'stroke-dasharray="6 4"' : ''
      } ${markers.markerStart ? `marker-start="${markers.markerStart}"` : ''} ${
        markers.markerEnd ? `marker-end="${markers.markerEnd}"` : ''
      } />
        ${
          edge.label
            ? `<text x="${geom.mid.x}" y="${geom.mid.y - 6}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="11" stroke="${bg}" stroke-width="4" paint-order="stroke" fill="${muted}">${escapeXml(
                edge.label
              )}</text>`
            : ''
        }
        ${
          edge.sourceMultiplicity
            ? `<text x="${geom.srcOffset.x}" y="${geom.srcOffset.y - 4}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="${muted}">${escapeXml(
                edge.sourceMultiplicity
              )}</text>`
            : ''
        }
        ${
          edge.targetMultiplicity
            ? `<text x="${geom.tgtOffset.x}" y="${geom.tgtOffset.y - 4}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="${muted}">${escapeXml(
                edge.targetMultiplicity
              )}</text>`
            : ''
        }
      </g>`;
    })
    .join('\n');

  const nodeSvg = sorted
    .map((el) => {
      const stroke = el.style?.stroke || border;
      if (el.kind === 'path' && el.pathData) {
        return `<g transform="translate(${el.x},${el.y})"><path d="${el.pathData}" fill="none" stroke="${
          el.style?.stroke || '#3B82F6'
        }" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></g>`;
      }
      if (el.kind === 'uml-class' || el.kind === 'uml-interface' || el.kind === 'uml-enum') {
        const disp = resolveElementDisplay(el, archMap);
        const headerH = disp.stereotype ? 44 : 32;
        const fieldsH = Math.max(24, disp.fields.length * 16 + 10);
        const linesFields = disp.fields
          .map(
            (f, i) =>
              `<text x="${el.x + 10}" y="${el.y + headerH + 16 + i * 16}" font-family="JetBrains Mono, monospace" font-size="11" fill="${ink}">${escapeXml(
                f
              )}</text>`
          )
          .join('');
        const linesMethods = disp.methods
          .map(
            (m, i) =>
              `<text x="${el.x + 10}" y="${el.y + headerH + fieldsH + 16 + i * 16}" font-family="JetBrains Mono, monospace" font-size="11" fill="${ink}">${escapeXml(
                m
              )}</text>`
          )
          .join('');
        return `<g>
          <rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="4" fill="${cardBg}" stroke="${stroke}" stroke-width="1.5" />
          ${
            disp.stereotype
              ? `<text x="${el.x + el.width / 2}" y="${el.y + 16}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-size="10" fill="${muted}">${escapeXml(
                  disp.stereotype
                )}</text>`
              : ''
          }
          <text x="${el.x + el.width / 2}" y="${el.y + (disp.stereotype ? 34 : 21)}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-weight="600" font-size="13" fill="${ink}">${escapeXml(
          disp.title || 'Class'
        )}</text>
          <line x1="${el.x}" y1="${el.y + headerH}" x2="${el.x + el.width}" y2="${el.y + headerH}" stroke="${border}" />
          ${!el.style?.collapsed ? linesFields : ''}
          ${
            !el.style?.collapsed
              ? `<line x1="${el.x}" y1="${el.y + headerH + fieldsH}" x2="${el.x + el.width}" y2="${
                  el.y + headerH + fieldsH
                }" stroke="${border}" />${linesMethods}`
              : ''
          }
        </g>`;
      }
      if (el.kind === 'sequence-lifeline') {
        return `<g>
          <rect x="${el.x}" y="${el.y}" width="${el.width}" height="40" rx="4" fill="${cardBg}" stroke="${stroke}" stroke-width="1.5" />
          <text x="${el.x + el.width / 2}" y="${el.y + 24}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-weight="600" font-size="12" fill="${ink}">${escapeXml(
          el.title || 'Participant'
        )}</text>
          <line x1="${el.x + el.width / 2}" y1="${el.y + 40}" x2="${el.x + el.width / 2}" y2="${
          el.y + el.height
        }" stroke="${muted}" stroke-dasharray="5 5" stroke-width="1.4" />
        </g>`;
      }
      if (el.kind === 'frame' || el.kind === 'arch-layer') {
        return `<g>
          <rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="6" fill="${
          isDark ? 'rgba(59,130,246,0.04)' : 'rgba(59,130,246,0.03)'
        }" stroke="${stroke}" stroke-dasharray="${el.kind === 'frame' ? '4 4' : ''}" stroke-width="1.2" />
          <text x="${el.x + 12}" y="${el.y + 20}" font-family="Plus Jakarta Sans, sans-serif" font-weight="600" font-size="12" fill="${muted}">${escapeXml(
          el.title || (el.kind === 'arch-layer' ? 'Layer' : 'Frame')
        )}</text>
        </g>`;
      }
      const rx = el.kind === 'state-node' ? 14 : el.kind === 'activity-node' ? 999 : 4;
      const fill =
        el.kind === 'sticky'
          ? isDark
            ? '#242117'
            : '#FEF9E7'
          : el.kind === 'text'
          ? 'none'
          : cardBg;
      return `<g>
        ${
          el.kind !== 'text'
            ? `<rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.4" />`
            : ''
        }
        <text x="${el.x + 12}" y="${el.y + 24}" font-family="Plus Jakarta Sans, sans-serif" font-weight="600" font-size="13" fill="${ink}">${escapeXml(
        el.title || ''
      )}</text>
        ${
          el.body
            ? `<text x="${el.x + 12}" y="${el.y + 44}" font-family="Public Sans, sans-serif" font-size="11" fill="${muted}">${escapeXml(
                el.body.slice(0, 72)
              )}</text>`
            : ''
        }
      </g>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${minX} ${minY} ${w} ${h}">
  <defs>
    <marker id="uml-hollow-triangle" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="11" markerHeight="11" orient="auto-start-reverse">
      <path d="M 1 1 L 11 6 L 1 11 Z" fill="${bg}" stroke="${edgeStroke}" stroke-width="1.4" />
    </marker>
    <marker id="uml-filled-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
      <path d="M 1 1 L 9 5 L 1 9 Z" fill="${edgeStroke}" />
    </marker>
    <marker id="uml-open-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse">
      <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="${edgeStroke}" stroke-width="1.4" />
    </marker>
    <marker id="uml-filled-diamond" viewBox="0 0 14 10" refX="1" refY="5" markerWidth="12" markerHeight="9" orient="auto-start-reverse">
      <path d="M 1 5 L 7 1 L 13 5 L 7 9 Z" fill="${edgeStroke}" stroke="${edgeStroke}" stroke-width="1" />
    </marker>
    <marker id="uml-hollow-diamond" viewBox="0 0 14 10" refX="1" refY="5" markerWidth="12" markerHeight="9" orient="auto-start-reverse">
      <path d="M 1 5 L 7 1 L 13 5 L 7 9 Z" fill="${bg}" stroke="${edgeStroke}" stroke-width="1.4" />
    </marker>
  </defs>
  <rect x="${minX}" y="${minY}" width="${w}" height="${h}" fill="${bg}" />
  ${edgeSvg}
  ${nodeSvg}
</svg>`;
}

export function downloadSvgFile(svgContent: string, filename: string): void {
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function downloadPngFromSvg(svgContent: string, filename: string): Promise<void> {
  const blob = new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  await new Promise<void>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          if (pngBlob) {
            const pngUrl = URL.createObjectURL(pngBlob);
            const a = document.createElement('a');
            a.href = pngUrl;
            a.download = filename;
            a.click();
            URL.revokeObjectURL(pngUrl);
          }
          URL.revokeObjectURL(url);
          resolve();
        }, 'image/png');
      } else {
        URL.revokeObjectURL(url);
        resolve();
      }
    };
    img.onerror = (e) => {
      URL.revokeObjectURL(url);
      reject(e);
    };
    img.src = url;
  });
}
