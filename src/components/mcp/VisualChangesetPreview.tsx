import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, Layers, ShieldAlert } from 'lucide-react';

export interface PreviewVisualElement {
  id: string;
  kind: string;
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  umlFields: string[];
  umlMethods: string[];
  archEntityId: string;
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface PreviewVisualEdge {
  id: string;
  sourceId: string;
  targetId: string;
  relationType: string;
  label: string;
  sourceAnchor: string;
  targetAnchor: string;
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface PreviewVisualCanvas {
  canvasId: string;
  canvasName: string;
  isNewCanvas: boolean;
  beforeElements: PreviewVisualElement[];
  beforeEdges: PreviewVisualEdge[];
  afterElements: PreviewVisualElement[];
  afterEdges: PreviewVisualEdge[];
}

export interface PreviewArchItem {
  id: string;
  parentId: string;
  kind: string;
  name: string;
  status: string;
  fields: string[];
  methods: string[];
  changeStatus: 'unchanged' | 'added' | 'modified';
}

export interface PreviewDiffItem {
  index: number;
  op: string;
  action: 'create' | 'update';
  entityType: string;
  entityId: string;
  label: string;
  canvasId?: string;
  expectedRev: number | null;
  liveRev: number | null;
  stale: boolean;
  before: Record<string, unknown> | null;
  after: Record<string, unknown>;
}

export interface ValidationIssueItem {
  code: string;
  severity: 'error' | 'advisory';
  message: string;
  entityType: string;
  entityId: string;
}

export interface ChangesetPreviewData {
  proposalId: string;
  title: string;
  summary: string;
  status: 'pending' | 'approved' | 'rejected' | 'applied' | 'stale';
  changesetHash: string;
  approvedHash: string | null;
  canApply: boolean;
  staleConflicts: Array<{ docPath: string; expectedRev: number; liveRev: number | null; label: string }>;
  diffs: PreviewDiffItem[];
  visualCanvases: PreviewVisualCanvas[];
  architectureDiff: PreviewArchItem[];
  postApplyValidation: {
    disclaimer: string;
    summary: {
      confirmedErrors: number;
      advisoryWarnings: number;
      checkedArchitectureNodes: number;
      checkedCanvases: number;
    };
    confirmedErrors: ValidationIssueItem[];
    advisoryWarnings: ValidationIssueItem[];
  };
}

function getAnchorPoint(el: PreviewVisualElement, side: string): { x: number; y: number } {
  if (side === 'top') return { x: el.x + el.width / 2, y: el.y };
  if (side === 'bottom') return { x: el.x + el.width / 2, y: el.y + el.height };
  if (side === 'left') return { x: el.x, y: el.y + el.height / 2 };
  if (side === 'right') return { x: el.x + el.width, y: el.y + el.height / 2 };
  return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
}

function DiagramSvg({
  elements,
  edges,
  emptyLabel,
}: {
  elements: PreviewVisualElement[];
  edges: PreviewVisualEdge[];
  emptyLabel: string;
}) {
  const bounds = useMemo(() => {
    if (elements.length === 0) {
      return { minX: 0, minY: 0, width: 640, height: 320 };
    }
    const pad = 48;
    const minX = Math.min(...elements.map((e) => e.x)) - pad;
    const minY = Math.min(...elements.map((e) => e.y)) - pad;
    const maxX = Math.max(...elements.map((e) => e.x + e.width)) + pad;
    const maxY = Math.max(...elements.map((e) => e.y + e.height)) + pad;
    return {
      minX,
      minY,
      width: Math.max(420, maxX - minX),
      height: Math.max(240, maxY - minY),
    };
  }, [elements]);

  const elMap = useMemo(() => new Map(elements.map((e) => [e.id, e])), [elements]);

  if (elements.length === 0) {
    return (
      <div className="h-56 flex items-center justify-center rounded border border-dashed border-[#D4D7D0] dark:border-[#2A303B] text-xs text-[#5B6370] dark:text-[#8E98A8]">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#FAFBF9] dark:bg-[#0B0D10] overflow-hidden">
      <svg
        viewBox={`${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}`}
        className="w-full h-64 block"
        preserveAspectRatio="xMidYMid meet"
      >
        <defs>
          <marker id="prev-arrow-unchanged" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748B" />
          </marker>
          <marker id="prev-arrow-added" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#10B981" />
          </marker>
          <marker id="prev-arrow-modified" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#F59E0B" />
          </marker>
        </defs>

        {/* Edges */}
        {edges.map((ed) => {
          const src = elMap.get(ed.sourceId);
          const dst = elMap.get(ed.targetId);
          if (!src || !dst) return null;
          const p1 = getAnchorPoint(src, ed.sourceAnchor);
          const p2 = getAnchorPoint(dst, ed.targetAnchor);
          const color =
            ed.changeStatus === 'added'
              ? '#10B981'
              : ed.changeStatus === 'modified'
              ? '#F59E0B'
              : '#64748B';
          const marker =
            ed.changeStatus === 'added'
              ? 'url(#prev-arrow-added)'
              : ed.changeStatus === 'modified'
              ? 'url(#prev-arrow-modified)'
              : 'url(#prev-arrow-unchanged)';
          const dashed =
            ed.relationType === 'dependency' || ed.relationType === 'implementation'
              ? '6 4'
              : undefined;
          return (
            <g key={ed.id}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={color}
                strokeWidth={ed.changeStatus === 'unchanged' ? 1.5 : 2.2}
                strokeDasharray={dashed}
                markerEnd={marker}
              />
              {(ed.label || ed.relationType) && (
                <text
                  x={(p1.x + p2.x) / 2}
                  y={(p1.y + p2.y) / 2 - 6}
                  textAnchor="middle"
                  fill={color}
                  fontSize="11"
                  fontFamily="ui-monospace, monospace"
                >
                  {ed.label || ed.relationType}
                </text>
              )}
            </g>
          );
        })}

        {/* Elements */}
        {elements.map((el) => {
          const stroke =
            el.changeStatus === 'added'
              ? '#10B981'
              : el.changeStatus === 'modified'
              ? '#F59E0B'
              : '#475569';
          const fill =
            el.changeStatus === 'added'
              ? 'rgba(16,185,129,0.10)'
              : el.changeStatus === 'modified'
              ? 'rgba(245,158,11,0.10)'
              : 'rgba(148,163,184,0.08)';
          const fields = (el.umlFields || []).slice(0, 4);
          const methods = (el.umlMethods || []).slice(0, 4);

          return (
            <g key={el.id}>
              <rect
                x={el.x}
                y={el.y}
                width={el.width}
                height={el.height}
                rx={6}
                fill={fill}
                stroke={stroke}
                strokeWidth={el.changeStatus === 'unchanged' ? 1.2 : 2}
              />
              <line
                x1={el.x}
                y1={el.y + 30}
                x2={el.x + el.width}
                y2={el.y + 30}
                stroke={stroke}
                strokeOpacity={0.45}
              />
              <text
                x={el.x + 10}
                y={el.y + 20}
                fill="currentColor"
                fontSize="13"
                fontWeight="600"
                fontFamily="ui-monospace, monospace"
              >
                {(el.title || el.kind).slice(0, 28)}
              </text>
              {fields.map((f, idx) => (
                <text
                  key={`f-${idx}`}
                  x={el.x + 10}
                  y={el.y + 48 + idx * 15}
                  fill="#94A3B8"
                  fontSize="11"
                  fontFamily="ui-monospace, monospace"
                >
                  {f.slice(0, 32)}
                </text>
              ))}
              {methods.map((m, idx) => (
                <text
                  key={`m-${idx}`}
                  x={el.x + 10}
                  y={el.y + 52 + fields.length * 15 + idx * 15}
                  fill="currentColor"
                  fontSize="11"
                  fontFamily="ui-monospace, monospace"
                >
                  {m.slice(0, 32)}
                </text>
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export const VisualChangesetPreview: React.FC<{ preview: ChangesetPreviewData }> = ({ preview }) => {
  const [viewMode, setViewMode] = useState<'side-by-side' | 'after' | 'before'>('side-by-side');

  const changedArch = useMemo(
    () => preview.architectureDiff.filter((a) => a.changeStatus !== 'unchanged'),
    [preview.architectureDiff]
  );

  return (
    <div className="space-y-5">
      {preview.status === 'applied' && (
        <div className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>Applied. These changes were written to the workspace. To undo them, use History &amp; Rollback.</span>
        </div>
      )}

      {/* Stale Conflict Alert */}
      {preview.staleConflicts.length > 0 && (
        <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 space-y-1">
          <div className="flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Stale Revision Conflicts Detected ({preview.staleConflicts.length})</span>
          </div>
          <p className="text-[11px]">
            Workspace data changed since this proposal was created. Applying is blocked until a fresh preview is generated.
          </p>
          <ul className="list-disc pl-5 text-[11px] font-mono">
            {preview.staleConflicts.map((c) => (
              <li key={c.docPath}>
                {c.label}: expected rev {c.expectedRev}, live rev {c.liveRev ?? 'missing'}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Visual UML Before/After Canvas Previews */}
      {preview.visualCanvases.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold">
              <Eye className="w-3.5 h-3.5 text-[#5B6370] dark:text-[#8E98A8]" />
              <span>Visual UML Diagram Diff</span>
              <span className="ml-2 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                ■ Added
              </span>
              <span className="text-[10px] font-mono text-amber-600 dark:text-amber-400">
                ■ Modified
              </span>
              <span className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
                ■ Preserved
              </span>
            </div>
            <div className="inline-flex rounded-md border border-[#E2E4DF] dark:border-[#252A34] overflow-hidden text-[11px]">
              {(['side-by-side', 'before', 'after'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setViewMode(m)}
                  className={`px-2.5 py-1 capitalize transition-colors cursor-pointer ${
                    viewMode === m
                      ? 'bg-[#181B20] text-[#F9F9F8] dark:bg-[#ECEFF4] dark:text-[#111317] font-medium'
                      : 'bg-white dark:bg-[#13161B] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
                  }`}
                >
                  {m.replace('-', ' ')}
                </button>
              ))}
            </div>
          </div>

          {preview.visualCanvases.map((vc) => (
            <div key={vc.canvasId} className="space-y-2">
              <div className="text-xs font-medium flex items-center gap-2">
                <span>{vc.canvasName}</span>
                {vc.isNewCanvas && (
                  <span className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    New diagram
                  </span>
                )}
              </div>
              <div
                className={
                  viewMode === 'side-by-side'
                    ? 'grid grid-cols-1 xl:grid-cols-2 gap-3'
                    : 'grid grid-cols-1 gap-3'
                }
              >
                {(viewMode === 'side-by-side' || viewMode === 'before') && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
                      Before ({vc.beforeElements.length} elements, {vc.beforeEdges.length} edges)
                    </p>
                    <DiagramSvg
                      elements={vc.beforeElements}
                      edges={vc.beforeEdges}
                      emptyLabel="New canvas — no existing elements"
                    />
                  </div>
                )}
                {(viewMode === 'side-by-side' || viewMode === 'after') && (
                  <div className="space-y-1">
                    <p className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8]">
                      After ({vc.afterElements.length} elements, {vc.afterEdges.length} edges)
                    </p>
                    <DiagramSvg
                      elements={vc.afterElements}
                      edges={vc.afterEdges}
                      emptyLabel="No elements"
                    />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Architecture Tree Diff */}
      {changedArch.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold">
            <Layers className="w-3.5 h-3.5 text-[#5B6370] dark:text-[#8E98A8]" />
            <span>Java Architecture Impact ({changedArch.length} changed)</span>
          </div>
          <div className="rounded-md border border-[#DFE1DC] dark:border-[#252A34] divide-y divide-[#ECEEE9] dark:divide-[#1E232C] text-xs">
            {changedArch.map((node) => (
              <div key={node.id} className="px-3 py-2 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 font-mono">
                    <span
                      className={
                        node.changeStatus === 'added'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400 font-semibold'
                      }
                    >
                      {node.changeStatus === 'added' ? '+' : '~'}
                    </span>
                    <span className="text-[#5B6370] dark:text-[#8E98A8]">{node.kind}</span>
                    <span className="font-semibold">{node.name}</span>
                  </div>
                  {(node.fields.length > 0 || node.methods.length > 0) && (
                    <p className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8] mt-1 truncate">
                      {node.fields.length} fields · {node.methods.length} methods
                    </p>
                  )}
                </div>
                <span className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8] shrink-0">
                  {node.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Post-Apply Validation Summary */}
      <div className="rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-[#FAFBF9] dark:bg-[#101318] p-3 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            {preview.status === 'applied' ? 'Current Workspace Validation' : 'Simulated Post-Apply Validation'}
          </span>
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span
              className={
                preview.postApplyValidation.summary.confirmedErrors > 0
                  ? 'text-red-600 dark:text-red-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }
            >
              {preview.postApplyValidation.summary.confirmedErrors} errors
            </span>
            <span className="text-amber-600 dark:text-amber-400">
              {preview.postApplyValidation.summary.advisoryWarnings} advisory warnings
            </span>
          </div>
        </div>
        {preview.postApplyValidation.confirmedErrors.length === 0 &&
        preview.postApplyValidation.advisoryWarnings.length === 0 ? (
          <div className="flex items-center gap-1.5 text-[11px] text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>No structural inconsistencies detected.</span>
          </div>
        ) : (
          <div className="space-y-1 max-h-36 overflow-y-auto text-[11px]">
            {preview.postApplyValidation.confirmedErrors.map((e, i) => (
              <div key={`err-${i}`} className="flex items-start gap-1.5 text-red-600 dark:text-red-400">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{e.message}</span>
              </div>
            ))}
            {preview.postApplyValidation.advisoryWarnings.slice(0, 8).map((w, i) => (
              <div key={`warn-${i}`} className="flex items-start gap-1.5 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>[Advisory] {w.message}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Field-Level Operations Diff */}
      <div className="space-y-2">
        <p className="text-xs font-semibold">
          Operations in Changeset ({preview.diffs.length})
        </p>
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {preview.diffs.map((d) => (
            <div
              key={`${d.index}-${d.entityId}`}
              className="rounded-md border border-[#DFE1DC] dark:border-[#252A34] bg-white dark:bg-[#13161B] p-2.5 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <span className="font-mono font-semibold">
                  <span
                    className={
                      d.action === 'create'
                        ? 'text-emerald-600 dark:text-emerald-400 mr-1.5'
                        : 'text-amber-600 dark:text-amber-400 mr-1.5'
                    }
                  >
                    {d.action === 'create' ? 'Create' : 'Update'}
                  </span>
                  {d.label}
                </span>
                <span className="font-mono text-[10px] text-[#5B6370] dark:text-[#8E98A8]">
                  {d.expectedRev !== null ? `rev ${d.expectedRev} → ${d.expectedRev + 1}` : 'rev 1'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 font-mono text-[10px]">
                {d.before && (
                  <pre className="rounded bg-[#FAFBF9] dark:bg-[#0B0D10] p-2 overflow-x-auto text-[#5B6370] dark:text-[#98A2B3]">
                    Before: {JSON.stringify(d.before, null, 2)}
                  </pre>
                )}
                <pre className="rounded bg-[#FAFBF9] dark:bg-[#0B0D10] p-2 overflow-x-auto text-[#14171C] dark:text-[#ECEFF4]">
                  After: {JSON.stringify(d.after, null, 2)}
                </pre>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
