import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clampMenuPosition, formatShortcut } from '../../lib/studioNavigation';

export type ContextMenuItem =
  | {
      type: 'separator';
      id: string;
    }
  | {
      type: 'label';
      id: string;
      label: string;
    }
  | {
      type?: 'item';
      id: string;
      label: string;
      icon?: React.ReactNode;
      shortcut?: string;
      danger?: boolean;
      disabled?: boolean;
      checked?: boolean;
      onSelect: () => void;
    };

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

interface StudioContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export const StudioContextMenu: React.FC<StudioContextMenuProps> = ({ menu, onClose }) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number } | null>(null);
  const [activeIdx, setActiveIdx] = useState<number>(-1);

  const actionableIds = useMemo(() => {
    if (!menu) return [];
    return menu.items
      .filter((it): it is Extract<ContextMenuItem, { onSelect: () => void }> => {
        return it.type !== 'separator' && it.type !== 'label' && !it.disabled;
      })
      .map((it) => it.id);
  }, [menu]);

  useEffect(() => {
    setActiveIdx(-1);
  }, [menu]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    // offset* ignores the scale-in animation, so the menu keeps its full margin from the edges
    const { offsetWidth, offsetHeight } = menuRef.current;
    setCoords(
      clampMenuPosition({
        x: menu.x,
        y: menu.y,
        menuWidth: offsetWidth || 216,
        menuHeight: offsetHeight || 180,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      })
    );
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onScroll = () => onClose();
    const onBlur = () => onClose();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (actionableIds.length === 0) return;
      // While the menu is open these keys belong to it, not to the canvas or tree underneath
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || (e.key === 'Enter' && activeIdx >= 0)) {
        e.stopPropagation();
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((cur) => (cur + 1) % actionableIds.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((cur) => (cur <= 0 ? actionableIds.length - 1 : cur - 1));
      } else if (e.key === 'Enter' && activeIdx >= 0) {
        e.preventDefault();
        const targetId = actionableIds[activeIdx];
        const found = menu.items.find(
          (it): it is Extract<ContextMenuItem, { onSelect: () => void }> =>
            it.type !== 'separator' && it.type !== 'label' && it.id === targetId
        );
        if (found) {
          onClose();
          found.onSelect();
        }
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('blur', onBlur);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menu, actionableIds, activeIdx, onClose]);

  if (!menu || typeof document === 'undefined') return null;

  const activeId = activeIdx >= 0 ? actionableIds[activeIdx] : null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label="Context actions"
      // Portal events still bubble through React parents: without this the canvas stage closes the
      // menu on pointerdown and the click never lands.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      style={{
        left: coords ? `${coords.left}px` : `${menu.x}px`,
        top: coords ? `${coords.top}px` : `${menu.y}px`,
        visibility: coords ? 'visible' : 'hidden',
      }}
      className="studio-context-in studio-glass-strong fixed z-[105] min-w-[208px] max-w-[272px] p-1.5 rounded-[12px] text-[12px] text-[#14171C] dark:text-[#ECEFF4] select-none"
    >
      {menu.items.map((item) => {
        if (item.type === 'separator') {
          return (
            <div
              key={item.id}
              role="separator"
              className="my-1 mx-1.5 h-px bg-black/[0.07] dark:bg-white/[0.08]"
            />
          );
        }
        if (item.type === 'label') {
          return (
            <div
              key={item.id}
              className="px-2.5 pt-1 pb-0.5 text-[10.5px] font-medium text-[#7C8594] dark:text-[#7E8899] truncate"
            >
              {item.label}
            </div>
          );
        }
        const isActive = activeId === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            disabled={item.disabled}
            onMouseEnter={() => {
              const idx = actionableIds.indexOf(item.id);
              if (idx >= 0) setActiveIdx(idx);
            }}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            className={`w-full flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-[7px] text-left transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              item.danger
                ? isActive
                  ? 'bg-red-500/14 text-red-600 dark:text-red-400'
                  : 'text-red-600 dark:text-red-400 hover:bg-red-500/12'
                : isActive
                ? 'bg-black/[0.06] dark:bg-white/[0.09] text-[#14171C] dark:text-white'
                : 'text-[#1F242D] dark:text-[#DDE2EC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
            }`}
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              {item.icon && <span className="shrink-0 opacity-75">{item.icon}</span>}
              <span className="truncate font-medium">{item.label}</span>
            </span>
            {item.shortcut && (
              <kbd className="shrink-0 font-mono text-[10px] text-[#7C8594] dark:text-[#8A94A6]">
                {formatShortcut(item.shortcut)}
              </kbd>
            )}
          </button>
        );
      })}
    </div>,
    document.body
  );
};
