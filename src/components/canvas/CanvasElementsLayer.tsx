import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Image as ImageIcon,
  Link2,
  SlidersHorizontal,
  Trash2,
  Ungroup,
} from 'lucide-react';
import { renderKatexToHtml } from '../../lib/katexCache';
import { resolveElementDisplayWithNode } from '../../lib/canvasGeometry';
import type {
  AnchorSide,
  ArchitectureNode,
  CanvasElement,
  CanvasTool,
} from '../../types/studio';

interface CanvasElementsLayerProps {
  elements: CanvasElement[];
  archMap: Map<string, ArchitectureNode>;
  selectedIds: Set<string>;
  tool: CanvasTool;
  editingId: string | null;
  onSelectElement: (id: string, additive: boolean) => void;
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  onStartResize: (e: React.PointerEvent, id: string, handle: string) => void;
  onStartConnect: (e: React.PointerEvent, id: string, side: AnchorSide) => void;
  onFinishConnect: (id: string, side: AnchorSide, keepConnect?: boolean) => void;
  onDoubleClickElement: (id: string) => void;
  onCommitInlineTitle: (id: string, value: string) => void;
  onOpenArchEntity: (archId: string) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onToggleInspector: () => void;
  onUngroupSelected: () => void;
  onContextMenuElement?: (e: React.MouseEvent, id: string) => void;
  onInlineDirtyChange: (dirty: boolean) => void;
  onAutosaveInlineText: (id: string, value: string) => void;
  connectingFromId: string | null;
  magneticTargetId: string | null;
}

const RESIZE_HANDLES = ['nw', 'ne', 'sw', 'se', 'n', 's', 'e', 'w'] as const;

const RESIZE_POS_MAP: Record<string, string> = {
  nw: '-top-1 -left-1 cursor-nwse-resize',
  ne: '-top-1 -right-1 cursor-nesw-resize',
  sw: '-bottom-1 -left-1 cursor-nesw-resize',
  se: '-bottom-1 -right-1 cursor-nwse-resize',
  n: '-top-1 left-1/2 -translate-x-1/2 cursor-ns-resize',
  s: '-bottom-1 left-1/2 -translate-x-1/2 cursor-ns-resize',
  e: 'top-1/2 -right-1 -translate-y-1/2 cursor-ew-resize',
  w: 'top-1/2 -left-1 -translate-y-1/2 cursor-ew-resize',
};

interface CanvasElementItemProps {
  el: CanvasElement;
  linkedNode: ArchitectureNode | undefined;
  isSelected: boolean;
  isSingleSelection: boolean;
  isEditing: boolean;
  isMagneticTarget: boolean;
  tool: CanvasTool;
  connectingFromId: string | null;
  onSelectElement: (id: string, additive: boolean) => void;
  onStartDrag: (e: React.PointerEvent, id: string) => void;
  onStartResize: (e: React.PointerEvent, id: string, handle: string) => void;
  onStartConnect: (e: React.PointerEvent, id: string, side: AnchorSide) => void;
  onFinishConnect: (id: string, side: AnchorSide, keepConnect?: boolean) => void;
  onDoubleClickElement: (id: string) => void;
  onCommitInlineTitle: (id: string, value: string) => void;
  onOpenArchEntity: (archId: string) => void;
  onDuplicateSelected: () => void;
  onDeleteSelected: () => void;
  onToggleInspector: () => void;
  onUngroupSelected: () => void;
  onContextMenuElement?: (e: React.MouseEvent, id: string) => void;
  onInlineDirtyChange: (dirty: boolean) => void;
  onAutosaveInlineText: (id: string, value: string) => void;
}

const CanvasElementItem = React.memo<CanvasElementItemProps>(
  ({
    el,
    linkedNode,
    isSelected,
    isSingleSelection,
    isEditing,
    isMagneticTarget,
    tool,
    connectingFromId,
    onSelectElement,
    onStartDrag,
    onStartResize,
    onStartConnect,
    onFinishConnect,
    onDoubleClickElement,
    onCommitInlineTitle,
    onOpenArchEntity,
    onDuplicateSelected,
    onDeleteSelected,
    onToggleInspector,
    onUngroupSelected,
    onContextMenuElement,
    onInlineDirtyChange,
    onAutosaveInlineText,
  }) => {
    const [inlineDraft, setInlineDraft] = useState('');
    const [imageBroken, setImageBroken] = useState(false);

    useEffect(() => {
      setImageBroken(false);
    }, [el.imageUrl]);

    const disp = resolveElementDisplayWithNode(el, linkedNode);
    const isUml = el.kind === 'uml-class' || el.kind === 'uml-interface' || el.kind === 'uml-enum';
    const isContainer = el.kind === 'frame' || el.kind === 'arch-layer';
    const strokeColor = el.style?.stroke || '';
    const fillColor = el.style?.fill || '';
    const alwaysShowPorts = isSelected || tool === 'connect' || Boolean(connectingFromId);

    const katexHtml = useMemo(() => {
      if (el.kind !== 'math' || isEditing) return '';
      return renderKatexToHtml(el.body || 'P(\\text{bust}) = (k/6)^n', false);
    }, [el.kind, el.body, isEditing]);

    const editsBody = el.kind === 'math' || el.kind === 'sticky' || el.kind === 'text';
    const savedInlineText = editsBody ? el.body || el.title : disp.title;

    // Load the saved text whenever editing starts, however it was started (double-click, menu)
    const [wasEditing, setWasEditing] = useState(false);
    const [inlineTouched, setInlineTouched] = useState(false);
    if (isEditing !== wasEditing) {
      setWasEditing(isEditing);
      setInlineTouched(false);
      if (isEditing) setInlineDraft(savedInlineText);
    }
    const editInline = (value: string) => {
      setInlineTouched(true);
      onInlineDirtyChange(true); // same batch as the keystroke, so an instant room switch still saves
      setInlineDraft(value);
    };
    // Without typing, commit what is saved now, so an open editor never reverts a teammate's change
    const commitInline = () =>
      onCommitInlineTitle(el.id, inlineTouched ? inlineDraft : editsBody ? el.body : disp.title);

    // Debounced autosave for note text so a reload mid-typing does not lose it. Titles save on
    // finish only: they rename linked Java classes, which must not see half-typed names.
    useEffect(() => {
      if (!isEditing) return;
      const dirty = inlineTouched && inlineDraft !== savedInlineText;
      onInlineDirtyChange(dirty);
      if (!dirty || !editsBody) return;
      const timer = window.setTimeout(() => onAutosaveInlineText(el.id, inlineDraft), 800);
      return () => window.clearTimeout(timer);
    }, [isEditing, inlineTouched, inlineDraft, savedInlineText, editsBody, el.id, onInlineDirtyChange, onAutosaveInlineText]);

    const baseStyle: React.CSSProperties = {
      transform: `translate3d(${el.x}px, ${el.y}px, 0)`,
      width: el.width,
      height: el.height,
      zIndex: isContainer ? Math.max(0, el.zIndex) : Math.max(2, el.zIndex),
    };

    return (
      <div
        data-element-id={el.id}
        style={baseStyle}
        onPointerDown={(e) => {
          if (e.button === 2) {
            e.stopPropagation();
            return;
          }
          if (tool === 'pan') return;
          e.stopPropagation();
          if (tool === 'connect') {
            if (connectingFromId && connectingFromId !== el.id) {
              onFinishConnect(el.id, 'auto', e.shiftKey);
            } else {
              onStartConnect(e, el.id, 'auto');
            }
            return;
          }
          onSelectElement(el.id, e.shiftKey);
          onStartDrag(e, el.id);
        }}
        onContextMenu={(e) => {
          if (!onContextMenuElement || isEditing) return;
          e.preventDefault();
          e.stopPropagation();
          onContextMenuElement(e, el.id);
        }}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onDoubleClickElement(el.id);
        }}
        className={`absolute top-0 left-0 select-none group rounded-[5px] transition-shadow duration-150 ${
          tool === 'connect' ? 'cursor-crosshair' : 'cursor-move'
        } ${
          isMagneticTarget
            ? 'ring-2 ring-blue-500 shadow-[0_0_0_6px_rgba(59,130,246,0.18)]'
            : ''
        }`}
        data-tour-element={el.id}
      >
        {/* Contextual floating quick-action strip for single selected item */}
        {isSingleSelection && !isEditing && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="studio-glass absolute -top-9 left-0 flex items-center gap-0.5 px-1 py-0.5 rounded-[8px] z-30"
          >
            <button
              type="button"
              data-tour="element-inspect-btn"
              onClick={onToggleInspector}
              title="Inspect properties"
              className="p-1 text-[#5B6370] dark:text-[#9AA4B5] hover:text-[#14171C] dark:hover:text-[#ECEFF4] rounded cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
            {disp.linkedNode && (
              <button
                type="button"
                onClick={() => onOpenArchEntity(disp.linkedNode!.id)}
                title={`Open ${disp.linkedNode.name} in Java Architecture`}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-mono text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 rounded cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-3 h-3" />
                Arch
              </button>
            )}
            {el.groupId && (
              <button
                type="button"
                onClick={onUngroupSelected}
                title="Ungroup"
                className="p-1 text-[#5B6370] dark:text-[#9AA4B5] hover:text-[#14171C] dark:hover:text-[#ECEFF4] rounded cursor-pointer"
              >
                <Ungroup className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onDuplicateSelected}
              title="Duplicate (Ctrl+D)"
              className="p-1 text-[#5B6370] dark:text-[#9AA4B5] hover:text-[#14171C] dark:hover:text-[#ECEFF4] rounded cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onDeleteSelected}
              title="Delete"
              className="p-1 text-[#5B6370] dark:text-[#9AA4B5] hover:text-red-500 rounded cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Element visual body */}
        {isUml && (
          <div
            style={{
              borderColor: isSelected ? '#3B82F6' : strokeColor || undefined,
              backgroundColor: fillColor || undefined,
            }}
            className={`w-full h-full rounded-[4px] border bg-white dark:bg-[#141820] overflow-hidden flex flex-col ${
              isSelected
                ? 'ring-1 ring-blue-500 border-blue-500'
                : 'border-[#CFD3CB] dark:border-[#2A313D]'
            }`}
          >
            <div className="px-2.5 py-2 border-b border-[#DFE1DC] dark:border-[#252A34] bg-[#F8F9F7] dark:bg-[#191E28] text-center relative">
              {disp.linkedNode && (
                <span
                  title="Live-linked to Java Architecture Explorer"
                  className="absolute right-2 top-2 text-blue-600 dark:text-blue-400"
                >
                  <Link2 className="w-3 h-3" />
                </span>
              )}
              {disp.stereotype && (
                <div className="text-[10px] font-mono text-[#5B6370] dark:text-[#8E98A8] leading-tight">
                  {disp.stereotype}
                </div>
              )}
              {isEditing ? (
                <input
                  autoFocus
                  value={inlineDraft}
                  onChange={(e) => editInline(e.target.value)}
                  data-inline-editor
                onBlur={() => commitInline()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitInline();
                    if (e.key === 'Escape') onCommitInlineTitle(el.id, disp.title);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="w-full text-center text-xs font-semibold bg-transparent border-b border-blue-500 focus:outline-none text-[#14171C] dark:text-[#ECEFF4]"
                />
              ) : (
                <div className="text-xs font-semibold tracking-tight text-[#14171C] dark:text-[#ECEFF4] truncate px-3">
                  {disp.title || 'ClassName'}
                </div>
              )}
            </div>

            {!el.style?.collapsed && (
              <>
                <div className="px-2.5 py-1.5 border-b border-[#DFE1DC] dark:border-[#252A34] min-h-[26px] space-y-0.5 overflow-hidden">
                  {disp.fields.length === 0 ? (
                    <div className="text-[10px] font-mono text-[#9AA2AF] dark:text-[#525B6B] italic">
                      fields…
                    </div>
                  ) : (
                    disp.fields.map((f, i) => (
                      <div
                        key={i}
                        className="text-[11px] font-mono text-[#2A303B] dark:text-[#CBD3DF] truncate leading-snug"
                      >
                        {f}
                      </div>
                    ))
                  )}
                </div>
                <div className="px-2.5 py-1.5 flex-1 space-y-0.5 overflow-hidden">
                  {disp.methods.length === 0 ? (
                    <div className="text-[10px] font-mono text-[#9AA2AF] dark:text-[#525B6B] italic">
                      methods…
                    </div>
                  ) : (
                    disp.methods.map((m, i) => (
                      <div
                        key={i}
                        className="text-[11px] font-mono text-[#2A303B] dark:text-[#CBD3DF] truncate leading-snug"
                      >
                        {m}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {el.kind === 'sequence-lifeline' && (
          <div className="w-full h-full flex flex-col items-center">
            <div
              style={{ borderColor: isSelected ? '#3B82F6' : strokeColor || undefined }}
              className={`w-full px-3 py-2 rounded-[4px] border bg-white dark:bg-[#141820] text-center ${
                isSelected ? 'ring-1 ring-blue-500 border-blue-500' : 'border-[#CFD3CB] dark:border-[#2A313D]'
              }`}
            >
              {isEditing ? (
                <input
                  autoFocus
                  value={inlineDraft}
                  onChange={(e) => editInline(e.target.value)}
                  data-inline-editor
                onBlur={() => commitInline()}
                  onKeyDown={(e) => e.key === 'Enter' && commitInline()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="w-full text-center text-xs font-semibold bg-transparent focus:outline-none"
                />
              ) : (
                <div className="text-xs font-semibold truncate">{el.title || ':Participant'}</div>
              )}
            </div>
            <div className="flex-1 w-0 border-l border-dashed border-[#8E98A8]/70 relative">
              <div className="w-2.5 h-12 -ml-[5px] mt-6 bg-blue-500/20 border border-blue-500/60 rounded-[2px]" />
            </div>
          </div>
        )}

        {(el.kind === 'state-node' || el.kind === 'activity-node' || el.kind === 'flowchart') && (
          <div
            style={{
              borderColor: isSelected ? '#3B82F6' : strokeColor || undefined,
              backgroundColor: fillColor || undefined,
            }}
            className={`w-full h-full border bg-white dark:bg-[#141820] px-3 py-2 flex flex-col justify-center ${
              el.kind === 'state-node'
                ? 'rounded-xl'
                : el.kind === 'activity-node'
                ? 'rounded-full text-center'
                : 'rounded-[4px]'
            } ${isSelected ? 'ring-1 ring-blue-500 border-blue-500' : 'border-[#CFD3CB] dark:border-[#2A313D]'}`}
          >
            {isEditing ? (
              <input
                autoFocus
                value={inlineDraft}
                onChange={(e) => editInline(e.target.value)}
                data-inline-editor
                onBlur={() => commitInline()}
                onKeyDown={(e) => e.key === 'Enter' && commitInline()}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-full text-xs font-semibold bg-transparent focus:outline-none text-center"
              />
            ) : (
              <>
                <div className="text-xs font-semibold text-[#14171C] dark:text-[#ECEFF4] truncate">
                  {el.title || (el.kind === 'state-node' ? 'State' : 'Step')}
                </div>
                {el.body && (
                  <div className="text-[11px] font-mono text-[#5B6370] dark:text-[#8E98A8] truncate mt-0.5">
                    {el.body}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {(el.kind === 'arch-layer' || el.kind === 'frame') && (
          <div
            style={{
              borderColor: isSelected ? '#3B82F6' : strokeColor || undefined,
              backgroundColor: fillColor || undefined,
            }}
            className={`w-full h-full rounded-md border ${
              el.kind === 'frame'
                ? 'border-dashed bg-transparent'
                : 'bg-blue-500/[0.03] dark:bg-blue-400/[0.03]'
            } ${isSelected ? 'border-blue-500' : 'border-[#CFD3CB] dark:border-[#2A313D]'}`}
          >
            <div className="px-3 py-1.5 border-b border-[#DFE1DC]/70 dark:border-[#252A34]/80 flex items-center justify-between">
              {isEditing ? (
                <input
                  autoFocus
                  value={inlineDraft}
                  onChange={(e) => editInline(e.target.value)}
                  data-inline-editor
                onBlur={() => commitInline()}
                  onKeyDown={(e) => e.key === 'Enter' && commitInline()}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="text-xs font-semibold bg-transparent focus:outline-none w-full"
                />
              ) : (
                <span className="text-xs font-semibold text-[#5B6370] dark:text-[#8E98A8] truncate">
                  {el.title || (el.kind === 'arch-layer' ? 'Architectural Layer' : 'Frame')}
                </span>
              )}
            </div>
          </div>
        )}

        {el.kind === 'sticky' && (
          <div
            style={{
              borderColor: isSelected ? '#3B82F6' : strokeColor || undefined,
              backgroundColor: fillColor || undefined,
            }}
            className={`w-full h-full rounded-[4px] border p-3 bg-[#FCF8E3] dark:bg-[#221F15] text-[#2A2618] dark:text-[#E8DFC5] flex flex-col ${
              isSelected ? 'ring-1 ring-blue-500 border-blue-500' : 'border-[#E5DBA8] dark:border-[#3D3620]'
            }`}
          >
            {el.title && (
              <div className="text-[11px] font-semibold mb-1 opacity-75 truncate">{el.title}</div>
            )}
            {isEditing ? (
              <textarea
                autoFocus
                value={inlineDraft}
                onChange={(e) => editInline(e.target.value)}
                data-inline-editor
                onBlur={() => commitInline()}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-full flex-1 text-xs bg-transparent resize-none focus:outline-none leading-relaxed"
              />
            ) : (
              <div className="text-xs leading-relaxed whitespace-pre-wrap overflow-hidden">
                {el.body || 'Double-click to write note…'}
              </div>
            )}
          </div>
        )}

        {el.kind === 'text' && (
          <div
            className={`w-full h-full px-2 py-1 rounded-[3px] ${
              isSelected ? 'ring-1 ring-blue-500' : ''
            }`}
          >
            {isEditing ? (
              <textarea
                autoFocus
                value={inlineDraft}
                onChange={(e) => editInline(e.target.value)}
                data-inline-editor
                onBlur={() => commitInline()}
                onPointerDown={(e) => e.stopPropagation()}
                className="w-full h-full text-sm bg-transparent resize-none focus:outline-none text-[#14171C] dark:text-[#ECEFF4]"
              />
            ) : (
              <div className="text-sm text-[#14171C] dark:text-[#ECEFF4] whitespace-pre-wrap leading-snug">
                {el.body || el.title || 'Text'}
              </div>
            )}
          </div>
        )}

        {el.kind === 'math' && (
          <div
            style={{ borderColor: isSelected ? '#3B82F6' : strokeColor || undefined }}
            className={`w-full h-full rounded-[4px] border bg-white dark:bg-[#141820] px-3 py-2 flex items-center justify-center overflow-hidden ${
              isSelected ? 'ring-1 ring-blue-500 border-blue-500' : 'border-[#CFD3CB] dark:border-[#2A313D]'
            }`}
          >
            {isEditing ? (
              <input
                autoFocus
                value={inlineDraft}
                onChange={(e) => editInline(e.target.value)}
                data-inline-editor
                onBlur={() => commitInline()}
                onKeyDown={(e) => e.key === 'Enter' && commitInline()}
                onPointerDown={(e) => e.stopPropagation()}
                placeholder="P(bust) = (k/6)^n"
                className="w-full text-xs font-mono bg-transparent focus:outline-none text-center"
              />
            ) : (
              <div
                className="text-sm text-[#14171C] dark:text-[#ECEFF4] pointer-events-none"
                dangerouslySetInnerHTML={{ __html: katexHtml }}
              />
            )}
          </div>
        )}

        {el.kind === 'path' && (
          <svg
            width={el.width}
            height={el.height}
            viewBox={`0 0 ${el.width} ${el.height}`}
            className={`overflow-visible ${isSelected ? 'outline outline-1 outline-blue-500' : ''}`}
          >
            <path
              d={el.pathData}
              fill="none"
              stroke={strokeColor || '#3B82F6'}
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {el.kind === 'image' && (
          <div
            className={`w-full h-full rounded-[4px] border overflow-hidden bg-white dark:bg-[#141820] flex flex-col ${
              isSelected ? 'ring-1 ring-blue-500 border-blue-500' : 'border-[#CFD3CB] dark:border-[#2A313D]'
            }`}
          >
            {el.imageUrl && !imageBroken ? (
              <img
                src={el.imageUrl}
                alt={el.title || 'Reference image'}
                referrerPolicy="no-referrer"
                onError={() => setImageBroken(true)}
                className="w-full h-full object-contain pointer-events-none"
              />
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center gap-1.5 p-3 text-[#5B6370] dark:text-[#8E98A8]">
                <ImageIcon className="w-5 h-5 opacity-60" />
                <span className="text-[11px] text-center truncate max-w-full">
                  {el.title || 'Set image URL in Inspector'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Connection anchor ports (always visible when selected/connecting, softly revealed on hover in select mode) */}
        {el.kind !== 'path' && (
          <>
            {(['top', 'right', 'bottom', 'left'] as const).map((side) => {
              const posCls =
                side === 'top'
                  ? '-top-1.5 left-1/2 -translate-x-1/2'
                  : side === 'right'
                  ? '-right-1.5 top-1/2 -translate-y-1/2'
                  : side === 'bottom'
                  ? '-bottom-1.5 left-1/2 -translate-x-1/2'
                  : '-left-1.5 top-1/2 -translate-y-1/2';
              return (
                <button
                  key={side}
                  type="button"
                  title={`Kéo từ cạnh ${side} để nối UML`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onStartConnect(e, el.id, side);
                  }}
                  onPointerUp={(e) => {
                    if (connectingFromId && connectingFromId !== el.id) {
                      e.stopPropagation();
                      onFinishConnect(el.id, side, e.shiftKey);
                    }
                  }}
                  className={`absolute ${posCls} w-3 h-3 rounded-full bg-white dark:bg-[#0D0F12] border-2 border-blue-500 hover:scale-125 transition-all duration-150 z-20 cursor-crosshair ${
                    alwaysShowPorts
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-90 pointer-events-none group-hover:pointer-events-auto'
                  }`}
                />
              );
            })}
          </>
        )}

        {/* Resize handles (single selection) */}
        {isSingleSelection && el.kind !== 'path' && (
          <>
            {RESIZE_HANDLES.map((h) => (
              <div
                key={h}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onStartResize(e, el.id, h);
                }}
                className={`absolute ${RESIZE_POS_MAP[h]} w-2 h-2 bg-white border border-blue-500 z-20`}
              />
            ))}
          </>
        )}
      </div>
    );
  }
);
CanvasElementItem.displayName = 'CanvasElementItem';

export const CanvasElementsLayer: React.FC<CanvasElementsLayerProps> = React.memo(
  ({
    elements,
    archMap,
    selectedIds,
    tool,
    editingId,
    onSelectElement,
    onStartDrag,
    onStartResize,
    onStartConnect,
    onFinishConnect,
    onDoubleClickElement,
    onCommitInlineTitle,
    onOpenArchEntity,
    onDuplicateSelected,
    onDeleteSelected,
    onToggleInspector,
    onUngroupSelected,
    onContextMenuElement,
    onInlineDirtyChange,
    onAutosaveInlineText,
    connectingFromId,
    magneticTargetId,
  }) => {
    const sorted = useMemo(
      () => [...elements].sort((a, b) => a.zIndex - b.zIndex),
      [elements]
    );
    const singleSelectedId = selectedIds.size === 1 ? selectedIds.values().next().value : null;

    return (
      <>
        {sorted.map((el) => {
          const isSelected = selectedIds.has(el.id);
          return (
            <CanvasElementItem
              key={el.id}
              el={el}
              linkedNode={el.archEntityId ? archMap.get(el.archEntityId) : undefined}
              isSelected={isSelected}
              isSingleSelection={singleSelectedId === el.id}
              isEditing={editingId === el.id}
              isMagneticTarget={magneticTargetId === el.id}
              tool={tool}
              connectingFromId={connectingFromId}
              onSelectElement={onSelectElement}
              onStartDrag={onStartDrag}
              onStartResize={onStartResize}
              onStartConnect={onStartConnect}
              onFinishConnect={onFinishConnect}
              onDoubleClickElement={onDoubleClickElement}
              onCommitInlineTitle={onCommitInlineTitle}
              onOpenArchEntity={onOpenArchEntity}
              onDuplicateSelected={onDuplicateSelected}
              onDeleteSelected={onDeleteSelected}
              onToggleInspector={onToggleInspector}
              onUngroupSelected={onUngroupSelected}
              onContextMenuElement={onContextMenuElement}
              onInlineDirtyChange={onInlineDirtyChange}
              onAutosaveInlineText={onAutosaveInlineText}
            />
          );
        })}
      </>
    );
  }
);
CanvasElementsLayer.displayName = 'CanvasElementsLayer';
