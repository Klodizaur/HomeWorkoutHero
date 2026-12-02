import { useEffect, useRef } from 'react';

/**
 * Drag a box with the mouse to pick many videos at once, like a file manager.
 * Starts anywhere in `area` (cards included, not on buttons or fields) once
 * the mouse has moved a few pixels, so a plain click still opens a video.
 * Everything the box touches is added to what was already picked; hold Alt
 * to take them off instead. Near the top or bottom of the window the page
 * scrolls along. Mouse only: touch keeps scrolling as usual.
 *
 * Cards say which video they are with `data-sel-id`.
 */
export function useDragSelect(
  el: HTMLElement | null,
  current: () => Set<string>,
  apply: (ids: Set<string>) => void,
) {
  // Latest callbacks, so the listeners never go stale.
  const cb = useRef({ current, apply });
  cb.current = { current, apply };

  useEffect(() => {
    if (!el) return;
    let drag: null | {
      // Where it started, relative to the area, so scrolling moves it with the page.
      x: number; y: number; px: number; py: number;
      base: Set<string>; remove: boolean; active: boolean; last: string;
    } = null;
    let box: HTMLDivElement | null = null;
    let raf = 0;
    let scroller: HTMLElement | null = null;

    const scrollParent = (node: HTMLElement): HTMLElement => {
      for (let p = node.parentElement; p; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
      }
      return (document.scrollingElement as HTMLElement) || document.documentElement;
    };

    const update = () => {
      if (!drag?.active || !box) return;
      const r = el.getBoundingClientRect();
      const sx = r.left + drag.x, sy = r.top + drag.y;
      const left = Math.min(sx, drag.px), top = Math.min(sy, drag.py);
      const right = Math.max(sx, drag.px), bottom = Math.max(sy, drag.py);
      Object.assign(box.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });

      const next = new Set(drag.base);
      el.querySelectorAll<HTMLElement>('[data-sel-id]').forEach(card => {
        const c = card.getBoundingClientRect();
        if (c.right < left || c.left > right || c.bottom < top || c.top > bottom) return;
        const id = card.dataset.selId!;
        if (drag!.remove) next.delete(id); else next.add(id);
      });
      const key = [...next].sort().join('|');
      if (key !== drag.last) { drag.last = key; cb.current.apply(next); }
    };

    // Scroll along while the mouse is near the window's top or bottom edge.
    const tick = () => {
      raf = 0;
      if (!drag?.active) return;
      const edge = 70;
      const speed = drag.py < edge ? -(edge - drag.py) / 3 : drag.py > innerHeight - edge ? (drag.py - (innerHeight - edge)) / 3 : 0;
      if (speed && scroller) scroller.scrollBy(0, speed);
      update();
      if (speed) raf = requestAnimationFrame(tick);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(tick); };

    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      drag.px = e.clientX; drag.py = e.clientY;
      if (!drag.active) {
        const r = el.getBoundingClientRect();
        if (Math.hypot(e.clientX - (r.left + drag.x), e.clientY - (r.top + drag.y)) < 8) return;
        drag.active = true;
        box = document.createElement('div');
        box.className = 'sel-box';
        document.body.appendChild(box);
        document.body.classList.add('is-box-selecting');
        window.getSelection()?.removeAllRanges();
      }
      schedule();
    };

    const swallowClick = (e: MouseEvent) => { e.stopPropagation(); e.preventDefault(); };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (drag?.active) {
        // The click that ends a drag shouldn't also open the card under it.
        window.addEventListener('click', swallowClick, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallowClick, { capture: true }), 0);
      }
      box?.remove();
      box = null;
      document.body.classList.remove('is-box-selecting');
      drag = null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select, [contenteditable="true"], .lib-check, .rx-heart, .lib-hover-actions, .lib-video-row-menu')) return;
      if (target.closest('button, a') && !target.closest('[data-sel-id]')) return;
      const r = el.getBoundingClientRect();
      drag = {
        x: e.clientX - r.left, y: e.clientY - r.top, px: e.clientX, py: e.clientY,
        base: new Set(cb.current.current()), remove: e.altKey, active: false, last: '',
      };
      scroller = scrollParent(el);
      // No image dragging or text highlighting while sweeping a box.
      e.preventDefault();
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    const onScroll = () => { if (drag?.active) schedule(); };
    // Pointer events don't stop the browser picking up an image or text by themselves.
    const onMouseDown = (e: MouseEvent) => { if (drag) e.preventDefault(); };
    const onDragStart = (e: DragEvent) => { if (drag) e.preventDefault(); };

    el.addEventListener('pointerdown', onDown);
    el.addEventListener('mousedown', onMouseDown);
    el.addEventListener('dragstart', onDragStart);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('mousedown', onMouseDown);
      el.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('scroll', onScroll, true);
      onUp();
    };
  }, [el]);
}
