import React, { useEffect, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { getCachedCanvasData, prefetchCanvasData } from '../lib/studioCache';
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
  const initialWarm = getCachedCanvasData(canvas.id);
  const [elements, setElements] = useState<CanvasElement[]>(() => initialWarm?.elements || []);
  const [edges, setEdges] = useState<CanvasEdge[]>(() => initialWarm?.edges || []);
  const [loading, setLoading] = useState(() => !initialWarm);

  useEffect(() => {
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
            {edges.map((ed) => {
              const s = elMap.get(ed.sourceId);
              const t = elMap.get(ed.targetId);
              if (!s || !t) return null;
              const x1 = s.x + s.width / 2;
              const y1 = s.y + s.height / 2;
              const x2 = t.x + t.width / 2;
              const y2 = t.y + t.height / 2;
              const dashed = ed.relationType === 'dependency' || ed.relationType === 'implementation';
              return (
                <line
                  key={ed.id}
                  x1={x1}
                  y1={y1}
                  x2={x2}
                  y2={y2}
                  stroke="currentColor"
                  strokeOpacity={0.45}
                  strokeWidth={1.5}
                  strokeDasharray={dashed ? '5 4' : undefined}
                />
              );
            })}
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
