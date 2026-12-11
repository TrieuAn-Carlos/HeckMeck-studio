import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { EdgeRelationType } from '../../types/studio';

export interface StudioSelectOption<T extends string = string> {
  value: T;
  label: string;
  badge?: string;
  icon?: React.ReactNode;
}

interface StudioSelectProps<T extends string = string> {
  value: T;
  options: StudioSelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  ariaLabel?: string;
  placement?: 'auto' | 'top' | 'bottom';
  size?: 'sm' | 'xs';
  className?: string;
  menuMinWidth?: number;
  disabled?: boolean;
  dataTour?: string;
}

/**
 * Crisp 24×12 inline SVG glyphs for UML relationship notation (replaces raw Unicode arrows).
 */
export const UmlRelationGlyph: React.FC<{ type: EdgeRelationType; className?: string }> = ({
  type,
  className = 'w-6 h-3 shrink-0',
}) => {
  switch (type) {
    case 'inheritance':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <line x1="1" y1="6" x2="15" y2="6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M 15 2 L 22.5 6 L 15 10 Z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case 'implementation':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <line x1="1" y1="6" x2="14.5" y2="6" stroke="currentColor" strokeWidth="1.35" strokeDasharray="3 2.2" />
          <path d="M 15 2 L 22.5 6 L 15 10 Z" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
        </svg>
      );
    case 'composition':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <path d="M 1.5 6 L 6 2.5 L 10.5 6 L 6 9.5 Z" fill="currentColor" stroke="currentColor" strokeWidth="1" />
          <line x1="10.5" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M 18 3 L 22.5 6 L 18 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'aggregation':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <path d="M 1.5 6 L 6 2.5 L 10.5 6 L 6 9.5 Z" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <line x1="10.5" y1="6" x2="22" y2="6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M 18 3 L 22.5 6 L 18 9" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'dependency':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <line x1="1" y1="6" x2="21" y2="6" stroke="currentColor" strokeWidth="1.35" strokeDasharray="3 2.2" />
          <path d="M 16.5 2.5 L 22 6 L 16.5 9.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case 'sequence-msg':
    case 'flow':
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <line x1="1" y1="6" x2="16" y2="6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M 15.5 2.5 L 22.5 6 L 15.5 9.5 Z" fill="currentColor" />
        </svg>
      );
    case 'association':
    default:
      return (
        <svg viewBox="0 0 24 12" className={className} fill="none" aria-hidden="true">
          <line x1="1" y1="6" x2="21" y2="6" stroke="currentColor" strokeWidth="1.35" />
          <path d="M 16.5 2.5 L 22 6 L 16.5 9.5" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
  }
};

export const UML_RELATION_META: Array<{
  id: EdgeRelationType;
  label: string;
  shortLabel: string;
}> = [
  { id: 'association', label: 'Association', shortLabel: 'Assoc' },
  { id: 'inheritance', label: 'Inheritance', shortLabel: 'Extends' },
  { id: 'implementation', label: 'Implementation', shortLabel: 'Impl' },
  { id: 'composition', label: 'Composition', shortLabel: 'Comp' },
  { id: 'aggregation', label: 'Aggregation', shortLabel: 'Aggr' },
  { id: 'dependency', label: 'Dependency', shortLabel: 'Dep' },
  { id: 'sequence-msg', label: 'Sequence Message', shortLabel: 'Seq' },
  { id: 'flow', label: 'Control Flow', shortLabel: 'Flow' },
];

export const UML_RELATION_SELECT_OPTIONS: StudioSelectOption<EdgeRelationType>[] =
  UML_RELATION_META.map((item) => ({
    value: item.id,
    label: item.label,
    icon: <UmlRelationGlyph type={item.id} className="w-5 h-3 shrink-0 opacity-80" />,
  }));

/**
 * Shared Apple-minimalist compact popover select replacing all OS-native <select> controls.
 * Portaled to document.body with smooth micro-motion, keyboard navigation, and viewport auto-flip.
 */
export function StudioSelect<T extends string = string>({
  value,
  options,
  onChange,
  placeholder = 'Select…',
  ariaLabel,
  placement = 'auto',
  size = 'sm',
  className = '',
  menuMinWidth,
  disabled = false,
  dataTour,
}: StudioSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [coords, setCoords] = useState<{
    left: number;
    top: number;
    width: number;
    maxHeight: number;
    openUp: boolean;
  } | null>(null);

  const listId = useId();
  const search = useRef({ prefix: '', at: 0 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) || null;

  const updatePosition = () => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const estHeight = Math.min(264, Math.max(1, options.length) * 30 + 10);
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUp =
      placement === 'top'
        ? true
        : placement === 'bottom'
        ? false
        : spaceBelow < estHeight && spaceAbove > spaceBelow;

    const width = Math.min(window.innerWidth - 16, Math.max(rect.width, menuMinWidth || 0));
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, rect.left));
    const maxHeight = Math.max(120, Math.min(272, openUp ? spaceAbove - 6 : spaceBelow - 6));
    const top = openUp
      ? Math.max(8, rect.top - Math.min(estHeight, maxHeight) - 6)
      : rect.bottom + 5;

    setCoords({ left, top, width, maxHeight, openUp });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const selIdx = Math.max(
      0,
      options.findIndex((o) => o.value === value)
    );
    setHighlightIdx(selIdx);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, options.length, value]);

  useLayoutEffect(() => {
    if (open && coords) menuRef.current?.focus({ preventScroll: true });
  }, [open, Boolean(coords)]);

  useLayoutEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    const row = menu?.querySelector<HTMLElement>('[data-highlighted="true"]');
    if (!menu || !row) return;
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight) {
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight;
    }
  }, [open, highlightIdx, coords]);

  const choose = (index: number) => {
    const option = options[index];
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
    if (option) onChange(option.value);
  };

  useEffect(() => {
    if (!open) { search.current.prefix = ''; return; }
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Tab') {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
        return;
      }
      if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) {
        if ((e.ctrlKey || e.metaKey) && ['k', 'p'].includes(e.key.toLowerCase())) setOpen(false);
        return;
      }
      const count = options.length;
      const key = e.key;
      if (!['Escape', 'Home', 'End', 'ArrowDown', 'ArrowUp', 'Enter', ' '].includes(key) && key.length !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      if (key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus({ preventScroll: true });
      } else if (key === 'Enter' || key === ' ') choose(highlightIdx);
      else if (count) {
        if (key === 'Home') setHighlightIdx(0);
        else if (key === 'End') setHighlightIdx(count - 1);
        else if (key === 'ArrowDown') setHighlightIdx(i => (i + 1) % count);
        else if (key === 'ArrowUp') setHighlightIdx(i => (i - 1 + count) % count);
        else {
          const now = performance.now();
          const prefix = (now - search.current.at < 600 ? search.current.prefix : '') + key.toLowerCase();
          search.current = { prefix, at: now };
          const match = options.findIndex(opt => opt.label.toLowerCase().startsWith(prefix));
          if (match >= 0) setHighlightIdx(match);
        }
      }
    };
    const onScrollOrResize = () => updatePosition();
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', onScrollOrResize);
    window.addEventListener('scroll', onScrollOrResize, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', onScrollOrResize);
      window.removeEventListener('scroll', onScrollOrResize, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, highlightIdx, options, onChange]);

  const padCls =
    size === 'xs' ? 'px-2 py-1 text-[11px] h-[27px]' : 'px-2.5 py-1.5 text-[12px] h-[31px]';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-tour={dataTour}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onKeyDown={e => {
          if (!e.altKey && !open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
        onClick={() => !disabled && setOpen((v) => !v)}
        className={`w-full inline-flex items-center justify-between gap-1.5 rounded-md border transition-colors cursor-pointer text-left disabled:opacity-45 disabled:cursor-not-allowed ${padCls} ${
          open
            ? 'border-blue-500 ring-1 ring-blue-500/30 bg-white dark:bg-[#141821]'
            : 'border-[#DFE1DC] dark:border-[#262C37] bg-[#F6F6F4] dark:bg-[#0E1116] hover:border-[#C5C9C0] dark:hover:border-[#363E4D]'
        } ${
          selected ? 'text-[#14171C] dark:text-[#ECEFF4]' : 'text-[#6E7785] dark:text-[#8E98A8]'
        } ${className}`}
      >
        <span className="inline-flex items-center gap-2 min-w-0 flex-1">
          {selected?.icon}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        {selected?.badge && (
          <span className="text-[10px] font-mono text-[#7C8594] dark:text-[#7E8899] shrink-0">
            {selected.badge}
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#7C8594] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            id={listId}
            tabIndex={-1}
            aria-label={ariaLabel || placeholder}
            aria-activedescendant={options.length ? listId + '-' + highlightIdx : undefined}
            onPointerDown={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              left: coords.left,
              top: coords.top,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
            className={`${
              coords.openUp ? 'studio-popover-up-in' : 'studio-popover-in'
            } z-[92] overflow-y-auto rounded-[10px] border border-black/10 dark:border-white/10 bg-white/95 dark:bg-[#161A22]/96 backdrop-blur-xl shadow-[0_14px_36px_rgba(0,0,0,0.24)] p-1 select-none`}
          >
            {options.length === 0 ? (
              <div className="px-2.5 py-2 text-[11.5px] text-[#7C8594] dark:text-[#7E8899]">
                No options available
              </div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHi = idx === highlightIdx;
                return (
                  <button
                    key={`${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    id={listId + '-' + idx}
                    tabIndex={-1}
                    data-highlighted={isHi}
                    onMouseMove={() => setHighlightIdx(idx)}
                    onClick={() => choose(idx)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] text-[12px] leading-tight transition-colors cursor-pointer text-left ${
                      isSelected
                        ? 'bg-[#EFEFED] dark:bg-[#222834] text-[#14171C] dark:text-[#F2F4F8] font-medium'
                        : isHi
                        ? 'bg-black/[0.04] dark:bg-white/[0.06] text-[#14171C] dark:text-[#F2F4F8]'
                        : 'text-[#242932] dark:text-[#D7DCE5]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0 flex-1">
                      {opt.icon}
                      <span className="truncate">{opt.label}</span>
                    </span>
                    <span className="inline-flex items-center gap-1.5 shrink-0">
                      {opt.badge && (
                        <span className="text-[10px] font-mono text-[#7C8594] dark:text-[#7E8899]">
                          {opt.badge}
                        </span>
                      )}
                      <span className="w-3.5 h-3.5 inline-flex items-center justify-center">
                        {isSelected && <Check className="w-3 h-3 stroke-[2.5]" />}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>,
          document.body
        )}
    </>
  );
}
