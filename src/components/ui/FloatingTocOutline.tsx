import React, { useEffect, useRef, useState } from 'react';
import { ListTree } from 'lucide-react';
import type { MarkdownHeading } from '../../lib/markdownMath';

interface TocSharedProps {
  headings: MarkdownHeading[];
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
}

/**
 * Tracks which rendered heading is closest to the top of the given scroll container.
 */
function useActiveHeading(
  headings: MarkdownHeading[],
  scrollContainerRef: React.RefObject<HTMLDivElement | null>
): string {
  const [activeId, setActiveId] = useState<string>(headings[0]?.id || '');

  useEffect(() => {
    setActiveId(headings[0]?.id || '');
  }, [headings]);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container || headings.length === 0) return;

    let rafId = 0;
    const updateActive = () => {
      rafId = 0;
      const containerTop = container.getBoundingClientRect().top;
      let current = headings[0].id;
      for (const h of headings) {
        const el = container.querySelector<HTMLElement>(`#${CSS.escape(h.id)}`);
        if (!el) continue;
        const offset = el.getBoundingClientRect().top - containerTop;
        if (offset <= 88) {
          current = h.id;
        } else {
          break;
        }
      }
      setActiveId(current);
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(updateActive);
      }
    };

    updateActive();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      container.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [headings, scrollContainerRef]);

  return activeId;
}

function scrollToHeading(
  scrollContainerRef: React.RefObject<HTMLDivElement | null>,
  id: string
) {
  const container = scrollContainerRef.current;
  if (!container) return;
  const target = container.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
  if (!target) return;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const nextTop = container.scrollTop + (targetRect.top - containerRect.top) - 24;
  container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
}

/**
 * Quiet sticky right-rail outline shown on wide viewports when a document has >= 2 headings.
 */
export const FloatingTocRail: React.FC<TocSharedProps> = ({ headings, scrollContainerRef }) => {
  const activeId = useActiveHeading(headings, scrollContainerRef);

  if (headings.length < 2) return null;

  return (
    <aside
      aria-label="Document outline"
      className="hidden xl:block w-[206px] shrink-0 self-start sticky top-6 pl-4 border-l border-[#DFE1DC] dark:border-[#252A34]"
    >
      <div className="flex items-center justify-between mb-2.5 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8]">
        <span>On this page</span>
        <span className="font-mono tabular-nums opacity-70">{headings.length}</span>
      </div>
      <nav className="space-y-0.5 max-h-[calc(100vh-180px)] overflow-y-auto pr-1">
        {headings.map((h) => {
          const isActive = activeId === h.id;
          const indentClass =
            h.level === 1 ? 'pl-1.5' : h.level === 2 ? 'pl-3' : 'pl-5';
          return (
            <button
              key={h.id}
              type="button"
              onClick={() => scrollToHeading(scrollContainerRef, h.id)}
              title={h.text}
              className={`w-full text-left py-1 pr-2 rounded text-[12px] leading-snug truncate transition-colors cursor-pointer ${indentClass} ${
                isActive
                  ? 'text-blue-600 dark:text-blue-400 font-medium bg-blue-500/8'
                  : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
              }`}
            >
              {h.text}
            </button>
          );
        })}
      </nav>
    </aside>
  );
};

/**
 * Compact header popover button for viewing and jumping through the document outline
 * on narrower viewports or in Split mode.
 */
export const TocOutlineButton: React.FC<TocSharedProps & { alwaysVisible?: boolean }> = ({
  headings,
  scrollContainerRef,
  alwaysVisible = false,
}) => {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const activeId = useActiveHeading(headings, scrollContainerRef);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  if (headings.length < 2) return null;

  return (
    <div ref={wrapRef} className={`relative ${alwaysVisible ? '' : 'xl:hidden'}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Table of contents"
        className={`studio-press inline-flex items-center gap-1.5 px-2.5 py-1 rounded border text-xs transition-colors cursor-pointer whitespace-nowrap ${
          open
            ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-500/10'
            : 'border-[#DFE1DC] dark:border-[#252A34] text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
        }`}
      >
        <ListTree className="w-3.5 h-3.5" />
        <span>Outline</span>
        <span className="font-mono text-[10px] opacity-70 tabular-nums">{headings.length}</span>
      </button>

      {open && (
        <div className="studio-popover-in absolute right-0 top-full mt-1.5 z-40 w-[252px] rounded-lg border border-[#DFE1DC] dark:border-[#252A34] bg-white/95 dark:bg-[#13161B]/95 backdrop-blur-md shadow-lg p-2">
          <div className="px-2 py-1 text-[11px] font-medium text-[#5B6370] dark:text-[#8E98A8] border-b border-[#DFE1DC] dark:border-[#252A34] mb-1">
            Table of Contents
          </div>
          <div className="max-h-[300px] overflow-y-auto space-y-0.5">
            {headings.map((h) => {
              const isActive = activeId === h.id;
              const indentClass =
                h.level === 1 ? 'pl-2' : h.level === 2 ? 'pl-4' : 'pl-6';
              return (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => {
                    scrollToHeading(scrollContainerRef, h.id);
                    setOpen(false);
                  }}
                  className={`w-full text-left py-1.5 pr-2 rounded text-xs truncate transition-colors cursor-pointer ${indentClass} ${
                    isActive
                      ? 'text-blue-600 dark:text-blue-400 font-medium bg-blue-500/10'
                      : 'text-[#14171C] dark:text-[#ECEFF4] hover:bg-[#EFEFED] dark:hover:bg-[#191D24]'
                  }`}
                >
                  {h.text}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
