import React, { useCallback, useEffect, useState } from 'react';
import { clampSidebarWidth } from '../../lib/studioNavigation';

export function useResizablePanel(
  storageKey: string,
  defaultWidth: number,
  minWidth: number,
  maxWidth: number
): {
  width: number;
  isDragging: boolean;
  startResize: (e: React.PointerEvent, edge: 'right' | 'left') => void;
  resetWidth: () => void;
} {
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return defaultWidth;
    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed)) {
          return clampSidebarWidth(parsed, minWidth, maxWidth);
        }
      }
    } catch {
      // ignore storage errors
    }
    return defaultWidth;
  });
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(storageKey, String(width));
    } catch {
      // ignore storage errors
    }
  }, [storageKey, width]);

  const startResize = useCallback(
    (e: React.PointerEvent, edge: 'right' | 'left') => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const initWidth = width;
      setIsDragging(true);
      const prevCursor = document.body.style.cursor;
      const prevUserSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      let rafId: number | null = null;
      let latestWidth = initWidth;

      const onMove = (mv: PointerEvent) => {
        const delta = edge === 'right' ? mv.clientX - startX : startX - mv.clientX;
        latestWidth = clampSidebarWidth(initWidth + delta, minWidth, maxWidth);
        if (rafId === null) {
          rafId = window.requestAnimationFrame(() => {
            rafId = null;
            setWidth(latestWidth);
          });
        }
      };

      const onUp = () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevUserSelect;
        setWidth(latestWidth);
        setIsDragging(false);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    },
    [width, minWidth, maxWidth]
  );

  const resetWidth = useCallback(() => {
    setWidth(defaultWidth);
  }, [defaultWidth]);

  return { width, isDragging, startResize, resetWidth };
}

interface StudioResizeHandleProps {
  edge: 'right' | 'left';
  isDragging: boolean;
  onPointerDown: (e: React.PointerEvent) => void;
  onDoubleClick: () => void;
  ariaLabel?: string;
}

/**
 * Hairline VS Code / macOS split-pane divider with a comfortable 7px invisible drag zone.
 * Double-click resets the panel to its default architectural width.
 */
export const StudioResizeHandle: React.FC<StudioResizeHandleProps> = ({
  edge,
  isDragging,
  onPointerDown,
  onDoubleClick,
  ariaLabel = 'Resize sidebar (double-click to reset)',
}) => {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      title="Drag to resize · Double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onDoubleClick();
      }}
      className={`group relative w-0 shrink-0 z-20 cursor-col-resize select-none ${
        edge === 'right' ? '-ml-[3px] mr-[3px]' : '-mr-[3px] ml-[3px]'
      }`}
    >
      <div
        className={`absolute inset-y-0 w-[7px] -left-[3px] flex justify-center`}
      >
        <div
          className={`h-full transition-all duration-150 ${
            isDragging
              ? 'w-[2px] bg-blue-500/85'
              : 'w-[1px] bg-transparent group-hover:w-[2px] group-hover:bg-blue-500/55'
          }`}
        />
      </div>
    </div>
  );
};
