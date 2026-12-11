import React, { useEffect, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowLeftRight,
  ArrowUpRight,
  Group,
  Layers,
  Link2,
  Plus,
  Trash2,
  Ungroup,
  Unlink,
  X,
} from 'lucide-react';
import { resolveElementDisplay } from '../../lib/canvasGeometry';
import { stringArraysEqual } from '../../lib/katexCache';
import { useMergedDrafts } from '../../lib/useMergedDrafts';
import { useStudioFeedback } from '../ui/StudioFeedback';
import { StudioSelect, UML_RELATION_SELECT_OPTIONS, type StudioSelectOption } from './StudioSelect';
import { useResizablePanel } from '../ui/StudioResizeHandle';
import type {
  AnchorSide,
  ArchitectureNode,
  CanvasEdge,
  CanvasElement,
  EdgeRelationType,
  EdgeRouting,
} from '../../types/studio';

interface CanvasInspectorProps {
  practiceMode?: boolean;
  selectedElements: CanvasElement[];
  selectedEdge: CanvasEdge | null;
  archNodes: ArchitectureNode[];
  archMap: Map<string, ArchitectureNode>;
  onClose: () => void;
  onUpdateElement: (id: string, updates: Partial<CanvasElement>) => void;
  onUpdateArchEntity: (archId: string, updates: Partial<ArchitectureNode>) => void;
  onPromoteToArch: (el: CanvasElement) => Promise<void>;
  onOpenArchEntity: (archId: string) => void;
  onUpdateEdge: (id: string, updates: Partial<CanvasEdge>) => void;
  onDeleteEdge: (id: string) => void;
  onAlignSelected: (mode: 'left' | 'centerX' | 'top' | 'distributeH') => void;
  onGroupSelected: () => void;
  onUngroupSelected: () => void;
  onDeleteSelected: () => void;
}

const STROKE_SWATCHES = ['', '#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

const ANCHOR_OPTIONS: StudioSelectOption<AnchorSide>[] = [
  { value: 'auto', label: 'Auto (Smart)' },
  { value: 'top', label: 'Top' },
  { value: 'right', label: 'Right' },
  { value: 'bottom', label: 'Bottom' },
  { value: 'left', label: 'Left' },
];

export const CanvasInspector: React.FC<CanvasInspectorProps> = ({
  practiceMode = false,
  selectedElements,
  selectedEdge,
  archNodes,
  archMap,
  onClose,
  onUpdateElement,
  onUpdateArchEntity,
  onPromoteToArch,
  onOpenArchEntity,
  onUpdateEdge,
  onDeleteEdge,
  onAlignSelected,
  onGroupSelected,
  onUngroupSelected,
  onDeleteSelected,
}) => {
  const el = selectedElements.length === 1 ? selectedElements[0] : null;
  const disp = el ? resolveElementDisplay(el, archMap) : null;
  const isUml = el ? ['uml-class', 'uml-interface', 'uml-enum'].includes(el.kind) : false;
  const {
    width: inspectorWidth,
    isDragging: resizingInspector,
    startResize: startResizeInspector,
    resetWidth: resetInspectorWidth,
  } = useResizablePanel('heckmeck-canvas-inspector-w', 276, 232, 420);

  // Inspector inputs follow live changes (a teammate moving or editing this element) without
  // wiping what is being typed here. Saves stay last-writer-wins per field on blur.
  const { toast } = useStudioFeedback();
  const clashToast = (field: string) =>
    toast({
      message: `A teammate also changed ${field} on this item`,
      description: 'Your edit is kept and replaces theirs when you finish typing.',
      tone: 'warning',
    });
  const [elDrafts, setElDraft] = useMergedDrafts<'title' | 'body' | 'imageUrl' | 'fields' | 'methods'>(
    el && disp ? `${el.id}:${disp.linkedNode?.id ?? ''}` : null,
    el && disp
      ? {
          title: disp.title,
          body: el.body || '',
          imageUrl: el.imageUrl || '',
          fields: disp.fields.join('\n'),
          methods: disp.methods.join('\n'),
        }
      : null,
    (f) => clashToast(f === 'imageUrl' ? 'the image URL' : f)
  );
  const [edgeDrafts, setEdgeDraft] = useMergedDrafts<'label' | 'srcMult' | 'tgtMult'>(
    selectedEdge ? selectedEdge.id : null,
    selectedEdge
      ? {
          label: selectedEdge.label || '',
          srcMult: selectedEdge.sourceMultiplicity || '',
          tgtMult: selectedEdge.targetMultiplicity || '',
        }
      : null,
    (f) => clashToast(f === 'label' ? 'the label' : 'a multiplicity')
  );
  const titleVal = elDrafts.title ?? '';
  const bodyVal = elDrafts.body ?? '';
  const imageUrlVal = elDrafts.imageUrl ?? '';
  const fieldsText = elDrafts.fields ?? '';
  const methodsText = elDrafts.methods ?? '';
  const edgeLabel = edgeDrafts.label ?? '';
  const srcMult = edgeDrafts.srcMult ?? '';
  const tgtMult = edgeDrafts.tgtMult ?? '';
  const setTitleVal = (v: string) => setElDraft('title', v);
  const setBodyVal = (v: string) => setElDraft('body', v);
  const setImageUrlVal = (v: string) => setElDraft('imageUrl', v);
  const setFieldsText = (v: string) => setElDraft('fields', v);
  const setMethodsText = (v: string) => setElDraft('methods', v);
  const setEdgeLabel = (v: string) => setEdgeDraft('label', v);
  const setSrcMult = (v: string) => setEdgeDraft('srcMult', v);
  const setTgtMult = (v: string) => setEdgeDraft('tgtMult', v);

  if (!el && !selectedEdge && selectedElements.length <= 1) return null;

  const linkableArch = archNodes.filter(
    (a) => !a.archived && (a.kind === 'class' || a.kind === 'interface' || a.kind === 'enum')
  );

  const commitTitle = () => {
    if (!el || !disp) return;
    if (disp.linkedNode) {
      if (titleVal.trim() && titleVal !== disp.linkedNode.name) {
        onUpdateArchEntity(disp.linkedNode.id, { name: titleVal.trim(), rev: disp.linkedNode.rev + 1 });
      }
    } else if (titleVal !== el.title) {
      onUpdateElement(el.id, { title: titleVal, rev: el.rev + 1 });
    }
  };

  const commitFields = () => {
    if (!el || !disp) return;
    const next = fieldsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (disp.linkedNode) {
      if (stringArraysEqual(next, disp.linkedNode.fields)) return;
      onUpdateArchEntity(disp.linkedNode.id, { fields: next, rev: disp.linkedNode.rev + 1 });
    } else {
      if (stringArraysEqual(next, el.umlFields || [])) return;
      onUpdateElement(el.id, { umlFields: next, rev: el.rev + 1 });
    }
  };

  const commitMethods = () => {
    if (!el || !disp) return;
    const next = methodsText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    if (disp.linkedNode) {
      if (stringArraysEqual(next, disp.linkedNode.methods)) return;
      onUpdateArchEntity(disp.linkedNode.id, { methods: next, rev: disp.linkedNode.rev + 1 });
    } else {
      if (stringArraysEqual(next, el.umlMethods || [])) return;
      onUpdateElement(el.id, { umlMethods: next, rev: el.rev + 1 });
    }
  };

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      style={{ width: `${inspectorWidth}px` }}
      className={`studio-drawer-right-in studio-glass-strong fixed ${practiceMode ? 'top-[92px]' : 'top-14'} right-3 bottom-16 z-30 flex flex-col rounded-[14px] overflow-hidden`}
    >
      {/* Left-edge drag handle to resize inspector (double-click to reset) */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize inspector panel"
        title="Drag to resize · Double-click to reset"
        onPointerDown={(e) => startResizeInspector(e, 'left')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          resetInspectorWidth();
        }}
        className="group absolute inset-y-0 left-0 w-[6px] z-20 cursor-col-resize"
      >
        <div
          className={`h-full transition-all duration-150 ${
            resizingInspector
              ? 'w-[2px] bg-blue-500/80'
              : 'w-[1px] bg-transparent group-hover:w-[2px] group-hover:bg-blue-500/50'
          }`}
        />
      </div>
      <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-black/[0.07] dark:border-white/[0.08]">
        <span className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4]">
          {selectedEdge
            ? 'Connector'
            : selectedElements.length > 1
            ? `${selectedElements.length} Selected`
            : el?.kind.replace('-', ' ')}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] cursor-pointer"
          aria-label="Hide inspector"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-4 text-xs">
        {/* Multi-selection alignment & grouping */}
        {selectedElements.length > 1 && (
          <div className="space-y-3">
            <div>
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1.5">Alignment</div>
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => onAlignSelected('left')}
                  title="Align left edges"
                  className="flex items-center justify-center py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  <AlignStartVertical className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onAlignSelected('centerX')}
                  title="Align horizontal centers"
                  className="flex items-center justify-center py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  <AlignCenterHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onAlignSelected('top')}
                  title="Align top edges"
                  className="flex items-center justify-center py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  <AlignStartHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onAlignSelected('distributeH')}
                  title="Distribute horizontally"
                  className="flex items-center justify-center py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer font-mono text-[10px]"
                >
                  Dist
                </button>
              </div>
            </div>

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={onGroupSelected}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <Group className="w-3.5 h-3.5" /> Group
              </button>
              <button
                type="button"
                onClick={onUngroupSelected}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5" /> Ungroup
              </button>
            </div>

            <button
              type="button"
              onClick={onDeleteSelected}
              className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete {selectedElements.length} items
            </button>
          </div>
        )}

        {/* Single Element Inspector */}
        {el && disp && (
          <>
            {/* Architecture Canonical Binding for UML */}
            {isUml && (
              <div className="pb-3 border-b border-[#DFE1DC] dark:border-[#252A34] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8]">
                    Java Architecture Link
                  </span>
                  {disp.linkedNode && (
                    <button
                      type="button"
                      onClick={() => onOpenArchEntity(disp.linkedNode!.id)}
                      className="inline-flex items-center gap-0.5 text-[11px] text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Open <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="flex gap-1.5" data-tour="inspector-arch-select">
                  <div className="flex-1 min-w-0">
                    <StudioSelect
                      ariaLabel="Java Architecture Link"
                      value={el.archEntityId}
                      options={[
                        { value: '', label: 'Unlinked local UML' },
                        ...linkableArch.map((a) => ({
                          value: a.id,
                          label: a.name,
                          badge: a.kind,
                        })),
                      ]}
                      onChange={(nextArchId) => {
                        const found = archMap.get(nextArchId);
                        onUpdateElement(el.id, {
                          archEntityId: nextArchId,
                          title: found ? found.name : el.title,
                          kind: found
                            ? found.kind === 'interface'
                              ? 'uml-interface'
                              : found.kind === 'enum'
                              ? 'uml-enum'
                              : 'uml-class'
                            : el.kind,
                          rev: el.rev + 1,
                        });
                      }}
                    />
                  </div>
                  {el.archEntityId && (
                    <button
                      type="button"
                      title="Unlink from architecture"
                      onClick={() =>
                        onUpdateElement(el.id, {
                          archEntityId: '',
                          title: disp.title,
                          umlFields: disp.fields,
                          umlMethods: disp.methods,
                          rev: el.rev + 1,
                        })
                      }
                      className="p-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {!el.archEntityId && (
                  <button
                    type="button"
                    onClick={() => onPromoteToArch(el)}
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 text-[11px] font-medium rounded border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Promote to Java Architecture
                  </button>
                )}

                {disp.linkedNode && (
                  <p className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] leading-snug">
                    <Link2 className="w-3 h-3 inline mr-1 text-blue-500" />
                    Edits below update <span className="font-mono">{disp.linkedNode.name}</span> across all linked diagrams.
                  </p>
                )}
              </div>
            )}

            {/* Title / Name */}
            {el.kind !== 'path' && (
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                  {isUml ? 'Class / Type Name' : 'Title'}
                </label>
                <input
                  type="text"
                  value={titleVal}
                  onChange={(e) => setTitleVal(e.target.value)}
                  onBlur={commitTitle}
                  onKeyDown={(e) => e.key === 'Enter' && commitTitle()}
                  className="w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {/* UML Attributes & Methods */}
            {isUml && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[#5B6370] dark:text-[#8E98A8]">Compact header only</span>
                  <input
                    type="checkbox"
                    checked={Boolean(el.style?.collapsed)}
                    onChange={(e) =>
                      onUpdateElement(el.id, {
                        style: { ...el.style, collapsed: e.target.checked },
                        rev: el.rev + 1,
                      })
                    }
                    className="accent-blue-600 cursor-pointer"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                    Attributes (one per line: + - # ~)
                  </label>
                  <textarea
                    rows={4}
                    value={fieldsText}
                    onChange={(e) => setFieldsText(e.target.value)}
                    onBlur={commitFields}
                    placeholder="- diceCount: int&#10;- activePlayer: Player"
                    className="w-full px-2.5 py-1.5 text-[11px] font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500 resize-y"
                  />
                </div>

                <div>
                  <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                    Methods (one per line)
                  </label>
                  <textarea
                    rows={4}
                    value={methodsText}
                    onChange={(e) => setMethodsText(e.target.value)}
                    onBlur={commitMethods}
                    placeholder="+ rollRemaining(): List<DieFace>&#10;+ isBust(): boolean"
                    className="w-full px-2.5 py-1.5 text-[11px] font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500 resize-y"
                  />
                </div>
              </>
            )}

            {/* Body / LaTeX / Sticky / Notes */}
            {!isUml && el.kind !== 'path' && el.kind !== 'image' && (
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                  {el.kind === 'math' ? 'LaTeX Expression' : 'Content'}
                </label>
                <textarea
                  rows={el.kind === 'math' ? 3 : 4}
                  value={bodyVal}
                  onChange={(e) => setBodyVal(e.target.value)}
                  onBlur={() => {
                    if (bodyVal !== el.body) {
                      onUpdateElement(el.id, { body: bodyVal, rev: el.rev + 1 });
                    }
                  }}
                  className={`w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500 ${
                    el.kind === 'math' ? 'font-mono' : ''
                  }`}
                />
              </div>
            )}

            {/* Image URL */}
            {el.kind === 'image' && (
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                  Image Reference URL
                </label>
                <input
                  type="url"
                  value={imageUrlVal}
                  onChange={(e) => setImageUrlVal(e.target.value)}
                  onBlur={() => {
                    if (imageUrlVal !== el.imageUrl) {
                      onUpdateElement(el.id, { imageUrl: imageUrlVal.trim(), rev: el.rev + 1 });
                    }
                  }}
                  placeholder="https://..."
                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
                />
              </div>
            )}

            {/* Accent Stroke */}
            <div>
              <div className="text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1.5">Accent Stroke</div>
              <div className="flex items-center gap-1.5">
                {STROKE_SWATCHES.map((swatch) => (
                  <button
                    key={swatch || 'default'}
                    type="button"
                    onClick={() =>
                      onUpdateElement(el.id, {
                        style: { ...el.style, stroke: swatch },
                        rev: el.rev + 1,
                      })
                    }
                    className={`w-5 h-5 rounded border cursor-pointer ${
                      (el.style?.stroke || '') === swatch
                        ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-[#13161B]'
                        : 'border-[#DFE1DC] dark:border-[#252A34]'
                    }`}
                    style={{
                      backgroundColor: swatch || 'transparent',
                    }}
                    title={swatch || 'Default neutral'}
                  />
                ))}
              </div>
            </div>

            {/* Geometry & Layering */}
            <div className="pt-2 border-t border-[#DFE1DC] dark:border-[#252A34] space-y-2">
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="flex items-center justify-between px-2 py-1 rounded bg-[#F6F6F4] dark:bg-[#0D0F12]">
                  <span className="text-[#5B6370]">X</span>
                  <span>{Math.round(el.x)}</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded bg-[#F6F6F4] dark:bg-[#0D0F12]">
                  <span className="text-[#5B6370]">Y</span>
                  <span>{Math.round(el.y)}</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded bg-[#F6F6F4] dark:bg-[#0D0F12]">
                  <span className="text-[#5B6370]">W</span>
                  <span>{Math.round(el.width)}</span>
                </div>
                <div className="flex items-center justify-between px-2 py-1 rounded bg-[#F6F6F4] dark:bg-[#0D0F12]">
                  <span className="text-[#5B6370]">H</span>
                  <span>{Math.round(el.height)}</span>
                </div>
              </div>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => onUpdateElement(el.id, { zIndex: el.zIndex + 2, rev: el.rev + 1 })}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  <Layers className="w-3 h-3" /> Front
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateElement(el.id, { zIndex: Math.max(0, el.zIndex - 2), rev: el.rev + 1 })}
                  className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
                >
                  Back
                </button>
              </div>
            </div>
          </>
        )}

        {/* Selected Connector / UML Edge Inspector */}
        {selectedEdge && (
          <div className="space-y-3.5">
            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                UML Relationship
              </label>
              <StudioSelect<EdgeRelationType>
                ariaLabel="UML Relationship"
                value={selectedEdge.relationType}
                options={UML_RELATION_SELECT_OPTIONS}
                onChange={(nextRel) =>
                  onUpdateEdge(selectedEdge.id, {
                    relationType: nextRel,
                    rev: selectedEdge.rev + 1,
                  })
                }
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                Routing Style
              </label>
              <div className="grid grid-cols-3 gap-1">
                {(['orthogonal', 'straight', 'curved'] as EdgeRouting[]).map((rt) => (
                  <button
                    key={rt}
                    type="button"
                    onClick={() =>
                      onUpdateEdge(selectedEdge.id, { routing: rt, rev: selectedEdge.rev + 1 })
                    }
                    className={`py-1 text-[11px] rounded border capitalize cursor-pointer ${
                      selectedEdge.routing === rt
                        ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-500/10'
                        : 'border-[#DFE1DC] dark:border-[#252A34]'
                    }`}
                  >
                    {rt}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Label</label>
              <input
                type="text"
                value={edgeLabel}
                onChange={(e) => setEdgeLabel(e.target.value)}
                onBlur={() => {
                  if (edgeLabel !== selectedEdge.label) {
                    onUpdateEdge(selectedEdge.id, { label: edgeLabel, rev: selectedEdge.rev + 1 });
                  }
                }}
                placeholder="e.g. validates, owns, «use»"
                className="w-full px-2.5 py-1.5 text-xs rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12] focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                  Source Mult.
                </label>
                <input
                  type="text"
                  value={srcMult}
                  onChange={(e) => setSrcMult(e.target.value)}
                  onBlur={() => {
                    if (srcMult !== selectedEdge.sourceMultiplicity) {
                      onUpdateEdge(selectedEdge.id, { sourceMultiplicity: srcMult, rev: selectedEdge.rev + 1 });
                    }
                  }}
                  placeholder="1"
                  className="w-full px-2 py-1 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">
                  Target Mult.
                </label>
                <input
                  type="text"
                  value={tgtMult}
                  onChange={(e) => setTgtMult(e.target.value)}
                  onBlur={() => {
                    if (tgtMult !== selectedEdge.targetMultiplicity) {
                      onUpdateEdge(selectedEdge.id, { targetMultiplicity: tgtMult, rev: selectedEdge.rev + 1 });
                    }
                  }}
                  placeholder="0..*"
                  className="w-full px-2 py-1 text-xs font-mono rounded border border-[#DFE1DC] dark:border-[#252A34] bg-[#F6F6F4] dark:bg-[#0D0F12]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">Start Port</label>
                <StudioSelect<AnchorSide>
                  ariaLabel="Start Port"
                  size="xs"
                  value={selectedEdge.sourceAnchor}
                  options={ANCHOR_OPTIONS}
                  onChange={(nextAnchor) =>
                    onUpdateEdge(selectedEdge.id, {
                      sourceAnchor: nextAnchor,
                      rev: selectedEdge.rev + 1,
                    })
                  }
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#5B6370] dark:text-[#8E98A8] mb-1">End Port</label>
                <StudioSelect<AnchorSide>
                  ariaLabel="End Port"
                  size="xs"
                  value={selectedEdge.targetAnchor}
                  options={ANCHOR_OPTIONS}
                  onChange={(nextAnchor) =>
                    onUpdateEdge(selectedEdge.id, {
                      targetAnchor: nextAnchor,
                      rev: selectedEdge.rev + 1,
                    })
                  }
                />
              </div>
            </div>

            <div className="flex gap-1.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  onUpdateEdge(selectedEdge.id, {
                    sourceId: selectedEdge.targetId,
                    targetId: selectedEdge.sourceId,
                    sourceAnchor: selectedEdge.targetAnchor,
                    targetAnchor: selectedEdge.sourceAnchor,
                    sourceMultiplicity: selectedEdge.targetMultiplicity,
                    targetMultiplicity: selectedEdge.sourceMultiplicity,
                    rev: selectedEdge.rev + 1,
                  })
                }
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded border border-[#DFE1DC] dark:border-[#252A34] hover:bg-[#EFEFED] dark:hover:bg-[#191D24] cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" /> Reverse
              </button>
              <button
                type="button"
                onClick={() => onDeleteEdge(selectedEdge.id)}
                className="inline-flex items-center justify-center gap-1 px-3 py-1.5 rounded border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
