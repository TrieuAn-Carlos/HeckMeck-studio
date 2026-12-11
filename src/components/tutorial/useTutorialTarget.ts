import { useEffect, useRef, useState } from 'react';
import type { TutorialCue, TutorialProbe } from './tutorialSteps';

export type TutorialTargetStatus = 'ok' | 'waiting' | 'missing' | 'offscreen' | 'covered';
export interface TutorialTargetResult {
  cue: TutorialCue;
  rect: DOMRect | null;
  /** Horizontal bounds the card must stay clear of when the target opens a dropdown. */
  panelRect: DOMRect | null;
  secondaryRect: DOMRect | null;
  modalOpen: boolean;
  status: TutorialTargetStatus;
  regionUnavailable: boolean;
}
const sameRect = (a: DOMRect | null, b: DOMRect | null) =>
  a === b || Boolean(a && b && Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1);
const same = (a: TutorialTargetResult, b: TutorialTargetResult) =>
  a.status === b.status && a.regionUnavailable === b.regionUnavailable && a.modalOpen === b.modalOpen &&
  a.cue.key === b.cue.key && a.cue.title === b.cue.title && a.cue.body === b.cue.body &&
  a.cue.target === b.cue.target && a.cue.secondaryTarget === b.cue.secondaryTarget &&
  sameRect(a.rect, b.rect) && sameRect(a.panelRect, b.panelRect) && sameRect(a.secondaryRect, b.secondaryRect);

export const browserProbe: TutorialProbe = {
  has: (selector) => Boolean(document.querySelector(selector)),
  attr: (selector, name) => {
    const node = document.querySelector(selector);
    return name === 'textContent' ? node?.textContent ?? null : node?.getAttribute(name) ?? null;
  },
};

export function useTutorialTarget(getCue: () => TutorialCue, enabled: boolean): TutorialTargetResult {
  const [result, setResult] = useState<TutorialTargetResult>(() => ({ cue: getCue(), rect: null, panelRect: null, secondaryRect: null, status: 'waiting', regionUnavailable: false, modalOpen: false }));
  const getCueRef = useRef(getCue);
  getCueRef.current = getCue;
  const seenRef = useRef({ key: '', since: 0, covered: 0, scrolled: false });

  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const measure = () => {
      const cue = getCueRef.current();
      if (seenRef.current.key !== cue.key) seenRef.current = { key: cue.key, since: Date.now(), covered: 0, scrolled: false };
      const selector = cue.regionBeside || cue.target;
      const node = selector ? document.querySelector(selector) as HTMLElement | null : null;
      let rect = node?.getBoundingClientRect() || null;
      let regionUnavailable = false;
      if (rect && cue.regionBeside) {
        const side = new DOMRect(rect.right + 48, rect.top, rect.width, rect.height);
        const below = new DOMRect(rect.left, rect.bottom + 48, rect.width, rect.height);
        const inspector = document.querySelector('[data-tour="inspector-arch-select"]')?.closest('aside')?.getBoundingClientRect();
        const fits = (r: DOMRect) => r.left >= 8 && r.right < window.innerWidth - 8 && r.top >= 48 && r.bottom < window.innerHeight - 8 && (!inspector || r.right < inspector.left - 8 || r.left > inspector.right + 8);
        if (fits(side)) rect = side;
        else if (fits(below)) rect = below;
        else { rect = null; regionUnavailable = true; }
      }
      let status: TutorialTargetStatus = 'ok';
      if (!selector || regionUnavailable) status = 'ok';
      else if (!rect || rect.width < 1 || rect.height < 1) status = Date.now() - seenRef.current.since < 1500 ? 'waiting' : 'missing';
      else if (rect.bottom <= 44 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
        status = 'offscreen';
        if (!seenRef.current.scrolled && node && !cue.regionBeside && !cue.target?.includes('data-tour-element')) {
          seenRef.current.scrolled = true;
          node.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
        }
      } else if (!cue.regionBeside && node) {
        const centerX = Math.max(0, Math.min(window.innerWidth - 1, rect.left + rect.width / 2));
        const centerY = Math.max(0, Math.min(window.innerHeight - 1, rect.top + rect.height / 2));
        const top = document.elementFromPoint(centerX, centerY);
        const acceptable = !top || node.contains(top) || top.contains(node) || Boolean(top.closest('[data-tutorial-overlay]')) || Boolean(top.closest('[role="listbox"]'));
        seenRef.current.covered = acceptable ? 0 : seenRef.current.covered + 1;
        if (seenRef.current.covered >= 2) status = 'covered';
      }
      if (status !== 'ok') rect = null;
      let panelRect: DOMRect | null = null;
      const dropdown = rect && node && !cue.regionBeside
        ? node.matches('[aria-haspopup="listbox"]') ? node : node.querySelector('[aria-haspopup="listbox"]')
        : null;
      if (rect && node && dropdown) {
        panelRect = (node.closest('aside') || node).getBoundingClientRect();
        // The open list belongs to the target, so keep it lit and uncovered.
        const list = dropdown.getAttribute('aria-expanded') === 'true' ? document.querySelector('[role="listbox"]')?.getBoundingClientRect() : null;
        if (list) {
          const left = Math.min(rect.left, list.left);
          const top = Math.min(rect.top, list.top);
          rect = new DOMRect(left, top, Math.max(rect.right, list.right) - left, Math.max(rect.bottom, list.bottom) - top);
        }
      }
      const secondaryNode = cue.secondaryTarget ? document.querySelector(cue.secondaryTarget) : null;
      const secondaryRect = secondaryNode?.getBoundingClientRect() || null;
      const modalOpen = Boolean(document.querySelector('[role="dialog"]:not([data-tutorial-overlay])'));
      const next = { cue, rect, panelRect, secondaryRect, status, regionUnavailable, modalOpen };
      setResult((old) => same(old, next) ? old : next);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); }); };
    measure();
    const interval = window.setInterval(measure, 150);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => { window.clearInterval(interval); window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule, true); if (raf) cancelAnimationFrame(raf); };
  }, [enabled]);
  return result;
}
