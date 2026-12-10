import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { getCachedCanvasData, prefetchCanvasData } from '../lib/studioCache';
import {
  getTutorialSandboxState,
  isTutorialSandboxActive,
  subscribeTutorialSandbox,
} from '../lib/tutorialSandboxStore';
import {
  buildEdgePath,
  computeParallelEdgeMap,
  getEdgeMarkerIds,
} from '../lib/canvasGeometry';
import {
  type ArchitectureNode,
  type CanvasEdge,
  type CanvasElement,
  type CanvasMeta,
} from '../types/studio';

interface CanvasPreviewEmbedProps {
  canvas: CanvasMeta;
  archMap: Map<string, ArchitectureNode>;
  onOpenCanvas: (canvasId: string) => void;
  onRemove?: () => void;
}

/**
 * Quota-efficient read-only vector preview of a linked canvas (warm cache & IndexedDB first).
 */
export const CanvasPreviewEmbed: React.FC<CanvasPreviewEmbedProps> = ({
  canvas,
  archMap,
  onOpenCanvas,
  onRemove,
}) => {
  const initialSandbox = isTutorialSandboxActive() ? getTutorialSandboxState() : null;
  const initialWarm = initialSandbox ? null : getCachedCanvasData(canvas.id);
  const [elements, setElements] = useState<CanvasElement[]>(() =>
    initialSandbox ? initialSandbox.elementsByCanvas[canvas.id] || [] : initialWarm?.elements || []
  );
  const [edges, setEdges] = useState<CanvasEdge[]>(() =>
    initialSandbox ? initialSandbox.edgesByCanvas[canvas.id] || [] : initialWarm?.edges || []
  );
  const [loading, setLoading] = useState(() => !initialSandbox && !initialWarm);

  useEffect(() => {
    if (isTutorialSandboxActive()) {
      const sync = (sb: ReturnType<typeof getTutorialSandboxState>) => {
        setElements(sb?.elementsByCanvas[canvas.id] || []);
        setEdges(sb?.edgesByCanvas[canvas.id] || []);
        setLoading(false);
      };
      sync(getTutorialSandboxState());
      return subscribeTutorialSandbox(sync);
    }
    const warm = getCachedCanvasData(canvas.id);
    if (warm) {
      setElements(warm.elements);
      setEdges(warm.edges);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    prefetchCanvasData(canvas.id)
      .then((res) => {
        if (!active) return;
        if (res) {
          setElements(res.elements);
          setEdges(res.edges);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canvas.id]);

  // Compute SVG bounding box
  let minX = 0;
  let minY = 0;
  let maxX = 800;
  let maxY = 420;
  if (elements.length > 0) {
    minX = Math.min(...elements.map((e) => e.x)) - 40;
    minY = Math.min(...elements.map((e) => e.y)) - 40;
    maxX = Math.max(...elements.map((e) => e.x + e.width)) + 40;
    maxY = Math.max(...elements.map((e) => e.y + e.height)) + 40;
  }
  const vbW = Math.max(300, maxX - minX);
  const vbH = Math.max(180, maxY - minY);
  const elMap = new Map(elements.map((e) => [e.id, e]));

  return (
    <div className="group/embed border border-[#DFE1DC] dark:border-[#252A34] hover:border-[#C5C8C0] dark:hover:border-[#343B49] rounded-lg overflow-hidden bg-[#F6F6F4] dark:bg-[#0D0F12] transition-colors">
      <div className="flex items-center justify-between gap-2 px-3 py-2 bg-white dark:bg-[#13161B] border-b border-[#DFE1DC] dark:border-[#252A34]">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <span className="font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">{canvas.name}</span>
          <span className="text-[#666E7B] dark:text-[#8A94A6] truncate">· {canvas.folder}</span>
          {!loading && elements.length > 0 && (
            <span className="hidden sm:inline text-[11px] font-mono tabular-nums text-[#7C8594] dark:text-[#7E8899] shrink-0">
              · {elements.length} {elements.length === 1 ? 'node' : 'nodes'}
              {edges.length > 0 ? ` · ${edges.length} ${edges.length === 1 ? 'link' : 'links'}` : ''}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => onOpenCanvas(canvas.id)}
            className="studio-btn-ghost px-2 py-1 text-xs"
          >
            Open Canvas
            <ArrowUpRight className="w-3 h-3" />
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="studio-btn-danger-ghost px-2 py-1 text-xs"
            >
              Unlink
            </button>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onOpenCanvas(canvas.id)}
        aria-label={`Open ${canvas.name} in Design Canvas`}
        className="block h-48 w-full relative text-left cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#181B20]/30 dark:focus-visible:ring-white/30"
      >
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs font-mono text-[#5B6370] dark:text-[#8E98A8]">
            Loading diagram…
          </div>
        ) : elements.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-[#5B6370] dark:text-[#8E98A8]">
            Empty canvas — click to start drawing
          </div>
        ) : (
          <svg
            viewBox={`${minX} ${minY} ${vbW} ${vbH}`}
            className="w-full h-full"
            preserveAspectRatio="xMidYMid meet"
          >
            <defs>
              <marker id={`embed-arrow-${canvas.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 1 1.5 L 9 5 L 1 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </marker>
            </defs>
            {(() => {
              const parallelMap = computeParallelEdgeMap(edges);
              return edges.map((ed) => {
                const s = elMap.get(ed.sourceId);
                const t = elMap.get(ed.targetId);
                if (!s || !t) return null;
                const slot = parallelMap.get(ed.id);
                const geom = buildEdgePath(ed, s, t, {
                  parallelIndex: slot?.index,
                  parallelCount: slot?.count,
                  obstacles: elements,
                });
                const markers = getEdgeMarkerIds(ed.relationType);
                return (
                  <path
                    key={ed.id}
                    d={geom.d}
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity={0.5}
                    strokeWidth={1.5}
                    strokeDasharray={markers.dashed ? '5 4' : undefined}
                    markerEnd={`url(#embed-arrow-${canvas.id})`}
                  />
                );
              });
            })()}
            {elements.map((el) => {
              const linked = el.archEntityId ? archMap.get(el.archEntityId) : undefined;
              const label = linked?.name || el.title || el.kind;
              const isUmlBox = el.kind.startsWith('uml-');
              if (el.kind === 'path' && el.pathData) {
                return (
                  <path
                    key={el.id}
                    d={el.pathData}
                    fill="none"
                    stroke={el.style?.stroke || '#3B82F6'}
                    strokeWidth={2}
                  />
                );
              }
              return (
                <g key={el.id}>
                  <rect
                    x={el.x}
                    y={el.y}
                    width={el.width}
                    height={el.height}
                    rx={el.kind === 'state-node' ? 14 : 4}
                    fill="currentColor"
                    fillOpacity={isUmlBox ? 0.06 : 0.04}
                    stroke={el.style?.stroke || 'currentColor'}
                    strokeOpacity={0.45}
                    strokeWidth={1.5}
                  />
                  {isUmlBox && el.height >= 44 && (
                    <line
                      x1={el.x}
                      y1={el.y + 32}
                      x2={el.x + el.width}
                      y2={el.y + 32}
                      stroke={el.style?.stroke || 'currentColor'}
                      strokeOpacity={0.28}
                      strokeWidth={1}
                    />
                  )}
                  <text
                    x={el.x + 12}
                    y={el.y + 22}
                    fontSize={13}
                    fontFamily="JetBrains Mono, monospace"
                    fill="currentColor"
                  >
                    {label.slice(0, 28)}
                  </text>
                </g>
              );
            })}
          </svg>
        )}
        <span className="pointer-events-none absolute bottom-2.5 right-2.5 px-2 py-1 rounded-[6px] border border-black/10 dark:border-white/10 bg-white/90 dark:bg-[#161A22]/90 backdrop-blur-sm text-[11px] font-medium text-[#14171C] dark:text-[#ECEFF4] opacity-0 group-hover/embed:opacity-100 transition-opacity inline-flex items-center gap-1">
          Open in Canvas
          <ArrowUpRight className="w-3 h-3" />
        </span>
      </button>
    </div>
  );
};
