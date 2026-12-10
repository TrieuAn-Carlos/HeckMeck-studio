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
    <div className="border border-[#DFE1DC] dark:border-[#252A34] rounded-md overflow-hidden bg-[#F6F6F4] dark:bg-[#0D0F12]">
      <div className="flex items-center justify-between px-3 py-2 bg-white dark:bg-[#13161B] border-b border-[#DFE1DC] dark:border-[#252A34]">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <span className="font-medium text-[#14171C] dark:text-[#ECEFF4] truncate">{canvas.name}</span>
          <span className="text-[#5B6370] dark:text-[#8E98A8]">· {canvas.folder}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onOpenCanvas(canvas.id)}
            className="inline-flex items-center gap-1 text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
          >
            Open Canvas
            <ArrowUpRight className="w-3 h-3" />
          </button>
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="text-xs text-[#5B6370] hover:text-red-500 cursor-pointer"
            >
              Unlink
            </button>
          )}
        </div>
      </div>

      <div className="h-48 w-full relative">
        {loading ? (
          <div className="h-full flex items-center justify-center text-xs font-mono text-[#5B6370] dark:text-[#8E98A8]">
            Loading diagram…
          </div>
        ) : elements.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-[#5B6370] dark:text-[#8E98A8]">
            Empty canvas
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
                    fillOpacity={0.05}
                    stroke={el.style?.stroke || 'currentColor'}
                    strokeOpacity={0.45}
                    strokeWidth={1.5}
                  />
                  <text
                    x={el.x + 12}
                    y={el.y + 24}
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
      </div>
    </div>
  );
};
