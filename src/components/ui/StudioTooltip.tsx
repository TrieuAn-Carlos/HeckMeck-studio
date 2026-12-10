import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatShortcut } from '../../lib/studioNavigation';

export type TooltipSide = 'top' | 'bottom' | 'left' | 'right';

export interface StudioTooltipProps {
  label: string;
  shortcut?: string;
  side?: TooltipSide;
  delayMs?: number;
  disabled?: boolean;
  children: React.ReactElement<Record<string, unknown>>;
}

// Shared warm-group timestamp so gliding across adjacent toolbar/rail buttons opens tooltips immediately
let lastTooltipClosedAt = 0;
const WARM_GROUP_WINDOW_MS = 420;
const VIEWPORT_PADDING = 8;
const OFFSET_PX = 8;

interface Coords {
  top: number;
  left: number;
  actualSide: TooltipSide;
}

export const StudioTooltip: React.FC<StudioTooltipProps> = ({
  label,
  shortcut,
  side = 'top',
  delayMs = 175,
  disabled = false,
  children,
}) => {
  const tooltipId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<Coords | null>(null);
  const anchorRectRef = useRef<DOMRect | null>(null);
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen((prev) => {
      if (prev) lastTooltipClosedAt = Date.now();
      return false;
    });
  }, [clearTimer]);

  const computePosition = useCallback((rect: DOMRect, tipW: number, tipH: number): Coords => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let actualSide = side;
    if (side === 'top' && rect.top - tipH - OFFSET_PX < VIEWPORT_PADDING) {
      actualSide = 'bottom';
    } else if (side === 'bottom' && rect.bottom + tipH + OFFSET_PX > vh - VIEWPORT_PADDING) {
      actualSide = 'top';
    } else if (side === 'right' && rect.right + tipW + OFFSET_PX > vw - VIEWPORT_PADDING) {
      actualSide = 'left';
    } else if (side === 'left' && rect.left - tipW - OFFSET_PX < VIEWPORT_PADDING) {
      actualSide = 'right';
    }

    let top = 0;
    let left = 0;
    if (actualSide === 'top') {
      top = rect.top - tipH - OFFSET_PX;
      left = rect.left + rect.width / 2 - tipW / 2;
    } else if (actualSide === 'bottom') {
      top = rect.bottom + OFFSET_PX;
      left = rect.left + rect.width / 2 - tipW / 2;
    } else if (actualSide === 'right') {
      top = rect.top + rect.height / 2 - tipH / 2;
      left = rect.right + OFFSET_PX;
    } else {
      top = rect.top + rect.height / 2 - tipH / 2;
      left = rect.left - tipW - OFFSET_PX;
    }

    left = Math.max(VIEWPORT_PADDING, Math.min(vw - tipW - VIEWPORT_PADDING, left));
    top = Math.max(VIEWPORT_PADDING, Math.min(vh - tipH - VIEWPORT_PADDING, top));
    return { top, left, actualSide };
  }, [side]);

  const showForTarget = useCallback(
    (target: EventTarget | null, immediate = false) => {
      if (disabled || !label) return;
      if (!(target instanceof HTMLElement)) return;
      anchorRectRef.current = target.getBoundingClientRect();
      clearTimer();

      const warm = immediate || Date.now() - lastTooltipClosedAt < WARM_GROUP_WINDOW_MS;
      if (warm || delayMs <= 0) {
        setOpen(true);
      } else {
        timerRef.current = window.setTimeout(() => {
          setOpen(true);
        }, delayMs);
      }
    },
    [clearTimer, delayMs, disabled, label]
  );

  // Measure and clamp portal tooltip once visible
  useEffect(() => {
    if (!open || !anchorRectRef.current) return;
    const tipEl = tipRef.current;
    const tipW = tipEl?.offsetWidth || Math.min(260, label.length * 7 + (shortcut ? 56 : 24));
    const tipH = tipEl?.offsetHeight || 28;
    setCoords(computePosition(anchorRectRef.current, tipW, tipH));
  }, [open, label, shortcut, computePosition]);

  // Dismiss cleanly on Escape, scroll, or window blur
  useEffect(() => {
    if (!open) return;
    const onDismiss = () => hide();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('blur', onDismiss);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('blur', onDismiss);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, hide]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const childProps = children.props as Record<string, unknown>;
  const existingEnter = childProps.onMouseEnter as ((e: React.MouseEvent) => void) | undefined;
  const existingLeave = childProps.onMouseLeave as ((e: React.MouseEvent) => void) | undefined;
  const existingFocus = childProps.onFocus as ((e: React.FocusEvent) => void) | undefined;
  const existingBlur = childProps.onBlur as ((e: React.FocusEvent) => void) | undefined;
  const existingDown = childProps.onPointerDown as ((e: React.PointerEvent) => void) | undefined;

  const cloned = React.cloneElement(children, {
    'aria-describedby': open ? tooltipId : (childProps['aria-describedby'] as string | undefined),
    onMouseEnter: (e: React.MouseEvent) => {
      existingEnter?.(e);
      showForTarget(e.currentTarget, false);
    },
    onMouseLeave: (e: React.MouseEvent) => {
      existingLeave?.(e);
      hide();
    },
    onFocus: (e: React.FocusEvent) => {
      existingFocus?.(e);
      if (e.currentTarget instanceof HTMLElement && e.currentTarget.matches(':focus-visible')) {
        showForTarget(e.currentTarget, true);
      }
    },
    onBlur: (e: React.FocusEvent) => {
      existingBlur?.(e);
      hide();
    },
    onPointerDown: (e: React.PointerEvent) => {
      existingDown?.(e);
      hide();
    },
  });

  return (
    <>
      {cloned}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tipRef}
            id={tooltipId}
            role="tooltip"
            style={{
              top: coords ? `${coords.top}px` : '-9999px',
              left: coords ? `${coords.left}px` : '-9999px',
              visibility: coords ? 'visible' : 'hidden',
            }}
            className="studio-tooltip-in fixed z-[110] pointer-events-none select-none inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[9px] border border-white/12 bg-[#14171C]/92 dark:bg-[#1C212C]/92 text-[#F4F6FA] shadow-[0_12px_32px_rgba(0,0,0,0.38),inset_0_1px_0_rgba(255,255,255,0.1)] backdrop-blur-xl text-[11.5px] font-medium leading-none whitespace-nowrap"
          >
            <span>{label}</span>
            {shortcut && (
              <kbd className="inline-flex items-center px-1.5 py-0.5 rounded-[4px] bg-white/12 text-[#D5DCE8] font-mono text-[10px] leading-none">
                {formatShortcut(shortcut)}
              </kbd>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
