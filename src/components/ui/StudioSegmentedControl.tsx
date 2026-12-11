import React, { useLayoutEffect, useRef, useState } from 'react';

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
}

interface StudioSegmentedControlProps<T extends string> {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (next: T) => void;
  compact?: boolean;
  ariaLabel?: string;
}

/**
 * Apple-style segmented control with a GPU-composited sliding active thumb.
 */
export function StudioSegmentedControl<T extends string>({
  value,
  options,
  onChange,
  compact = false,
  ariaLabel,
}: StudioSegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const update = () => {
      const container = containerRef.current;
      const btn = btnRefs.current.get(value);
      if (!container || !btn) return;
      const cRect = container.getBoundingClientRect();
      const bRect = btn.getBoundingClientRect();
      setThumb({ x: bRect.left - cRect.left, w: bRect.width });
    };
    update();
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      const ro = new ResizeObserver(update);
      ro.observe(containerRef.current);
      return () => ro.disconnect();
    }
    return undefined;
  }, [value, options.length, compact]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className="relative inline-flex items-center p-[2.5px] rounded-[8px] bg-[#EFEFED] dark:bg-[#0D0F12] border border-[#DFE1DC] dark:border-[#232833] select-none"
    >
      {thumb && (
        <span
          aria-hidden="true"
          style={{
            width: `${thumb.w}px`,
            transform: `translate3d(${thumb.x}px, 0, 0)`,
          }}
          className="studio-segmented-thumb pointer-events-none absolute left-0 top-[2.5px] bottom-[2.5px] rounded-[6px] bg-white dark:bg-[#1E232D] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.08),inset_0_1px_0_rgba(255,255,255,0.65)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.07)]"
        />
      )}
      {options.map((opt, index) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.id, el);
              else btnRefs.current.delete(opt.id);
            }}
            type="button"
            role="tab"
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onKeyDown={e => {
              if (e.altKey || e.ctrlKey || e.metaKey) return;
              const n = options.length;
              const target = { ArrowRight: (index + 1) % n, ArrowLeft: (index + n - 1) % n, Home: 0, End: n - 1 };
              if (!Object.hasOwn(target, e.key)) return;
              e.preventDefault();
              e.stopPropagation();
              const next = options[target[e.key as keyof typeof target]].id;
              btnRefs.current.get(next)?.focus({ preventScroll: true });
              if (next !== value) onChange(next);
            }}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 inline-flex items-center gap-1.5 ${
              compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
            } font-medium rounded-[6px] transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
              active
                ? 'text-[#14171C] dark:text-[#F4F6FA]'
                : 'text-[#5B6370] dark:text-[#8E98A8] hover:text-[#14171C] dark:hover:text-[#ECEFF4]'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}
