import { RefObject, useLayoutEffect, useRef } from 'react';

/**
 * Glides children marked with `attr` from where they were to their new place whenever
 * the order changes (FLIP). Only while `active`: when Home opens, sections also move as
 * their contents load, and gliding after those would send them all over the page. Places
 * are read from the layout (offsetTop), so neither scrolling nor a glide under way counts
 * as a move.
 */
export function useGlide(root: RefObject<HTMLElement | null>, attr: string, active: boolean) {
  const lastTops = useRef<Map<string, number> | null>(null);
  useLayoutEffect(() => {
    if (!active) { lastTops.current = null; return; }
    const before = lastTops.current;
    const tops = new Map<string, number>();
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const el of root.current?.querySelectorAll<HTMLElement>(`[${attr}]`) || []) {
      const id = el.getAttribute(attr)!;
      const top = el.offsetTop;
      tops.set(id, top);
      const from = before?.get(id);
      if (still || from === undefined || Math.abs(from - top) < 1) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${from - top}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = '';
      });
    }
    lastTops.current = tops;
  });
}
