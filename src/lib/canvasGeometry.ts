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

export interface SnapGuide {
  orientation: 'v' | 'h';
  pos: number;
  from: number;
  to: number;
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

export function getAnchorPoint(
  el: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height'>,
  side: Exclude<AnchorSide, 'auto'>
): Point {
  switch (side) {
    case 'top':
      return { x: el.x + el.width / 2, y: el.y };
    case 'right':
      return { x: el.x + el.width, y: el.y + el.height / 2 };
    case 'bottom':
      return { x: el.x + el.width / 2, y: el.y + el.height };
    case 'left':
      return { x: el.x, y: el.y + el.height / 2 };
  }
}

export function chooseAutoSides(
  src: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height'>,
  tgt: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height'>
): { srcSide: Exclude<AnchorSide, 'auto'>; tgtSide: Exclude<AnchorSide, 'auto'> } {
  const sx = src.x + src.width / 2;
  const sy = src.y + src.height / 2;
  const tx = tgt.x + tgt.width / 2;
  const ty = tgt.y + tgt.height / 2;
  const dx = tx - sx;
  const dy = ty - sy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? { srcSide: 'right', tgtSide: 'left' } : { srcSide: 'left', tgtSide: 'right' };
  }
  return dy >= 0 ? { srcSide: 'bottom', tgtSide: 'top' } : { srcSide: 'top', tgtSide: 'bottom' };
}

export function buildEdgePath(
  edge: CanvasEdge,
  src: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height'>,
  tgt: Pick<CanvasElement, 'x' | 'y' | 'width' | 'height'>
): {
  d: string;
  start: Point;
  end: Point;
  mid: Point;
  srcOffset: Point;
  tgtOffset: Point;
} {
  const auto = chooseAutoSides(src, tgt);
  const sSide = edge.sourceAnchor === 'auto' ? auto.srcSide : edge.sourceAnchor;
  const tSide = edge.targetAnchor === 'auto' ? auto.tgtSide : edge.targetAnchor;
  const start = getAnchorPoint(src, sSide);
  const end = getAnchorPoint(tgt, tSide);

  const nudge = (p: Point, side: Exclude<AnchorSide, 'auto'>, dist: number): Point => {
    if (side === 'left') return { x: p.x - dist, y: p.y };
    if (side === 'right') return { x: p.x + dist, y: p.y };
    if (side === 'top') return { x: p.x, y: p.y - dist };
    return { x: p.x, y: p.y + dist };
  };

  const srcOffset = nudge(start, sSide, 18);
  const tgtOffset = nudge(end, tSide, 18);

  if (edge.routing === 'straight') {
    const mid = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
    return { d: `M ${start.x} ${start.y} L ${end.x} ${end.y}`, start, end, mid, srcOffset, tgtOffset };
  }

  if (edge.routing === 'curved') {
    const c1 = nudge(start, sSide, 70);
    const c2 = nudge(end, tSide, 70);
    const mid = {
      x: 0.125 * start.x + 0.375 * c1.x + 0.375 * c2.x + 0.125 * end.x,
      y: 0.125 * start.y + 0.375 * c1.y + 0.375 * c2.y + 0.125 * end.y,
    };
    return {
      d: `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`,
      start,
      end,
      mid,
      srcOffset,
      tgtOffset,
    };
  }

  // Orthogonal routing (StarUML / Figma technical elbow)
  const p1 = nudge(start, sSide, 24);
  const p2 = nudge(end, tSide, 24);
  const horizontalStart = sSide === 'left' || sSide === 'right';
  const horizontalEnd = tSide === 'left' || tSide === 'right';

  let pts: Point[];
  if (horizontalStart && horizontalEnd) {
    const midX = (p1.x + p2.x) / 2;
    pts = [start, p1, { x: midX, y: p1.y }, { x: midX, y: p2.y }, p2, end];
  } else if (!horizontalStart && !horizontalEnd) {
    const midY = (p1.y + p2.y) / 2;
    pts = [start, p1, { x: p1.x, y: midY }, { x: p2.x, y: midY }, p2, end];
  } else if (horizontalStart) {
    pts = [start, p1, { x: p2.x, y: p1.y }, p2, end];
  } else {
    pts = [start, p1, { x: p1.x, y: p2.y }, p2, end];
  }

  const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${Math.round(p.x)} ${Math.round(p.y)}`).join(' ');
  const midIdx = Math.floor(pts.length / 2);
  const mid = {
    x: (pts[midIdx - 1].x + pts[midIdx].x) / 2,
    y: (pts[midIdx - 1].y + pts[midIdx].y) / 2,
  };
  return { d, start, end, mid, srcOffset, tgtOffset };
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
 * Generates a crisp standalone SVG document of the current canvas with UML compartments and markers.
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

  const edgeSvg = edges
    .map((edge) => {
      const s = elMap.get(edge.sourceId);
      const t = elMap.get(edge.targetId);
      if (!s || !t) return '';
      const geom = buildEdgePath(edge, s, t);
      const markers = getEdgeMarkerIds(edge.relationType);
      return `<g>
        <path d="${geom.d}" fill="none" stroke="${edgeStroke}" stroke-width="1.6" ${
        markers.dashed ? 'stroke-dasharray="6 4"' : ''
      } ${markers.markerStart ? `marker-start="${markers.markerStart}"` : ''} ${
        markers.markerEnd ? `marker-end="${markers.markerEnd}"` : ''
      } />
        ${
          edge.label
            ? `<text x="${geom.mid.x}" y="${geom.mid.y - 6}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-size="11" fill="${muted}">${escapeXml(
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
