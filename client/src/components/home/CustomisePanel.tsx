import { KeyboardEvent, PointerEvent, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, ChevronDown, GripVertical, Pin, RotateCcw } from 'lucide-react';
import { DEFAULT_HOME_LAYOUT, HomeLayout, HomeSectionId } from '../../lib/homeLayout';
import { isTv } from '../../lib/tv';
import SectionThumb from './SectionThumb';
import { useGlide } from './useGlide';

/**
 * Arranging Home: one short list of every section, beside the page on a computer and
 * in a sheet under it on a phone, while Home itself changes along. Drag a row (or use
 * the arrow keys on its handle) to move it and switch it on or off. A name with an arrow
 * opens that section's own settings or, while it's off, a small look at it.
 * Today's workout stays first: its row doesn't move, and nothing goes above it.
 */
export default function CustomisePanel({ layout, sections, options, onChange, onDragOrder, onReveal, onDone }: {
  layout: HomeLayout;
  sections: Record<HomeSectionId, ReactNode>;
  options: Partial<Record<HomeSectionId, ReactNode>>;
  onChange: (layout: HomeLayout) => void;
  /** The order while a row is being dragged; null once it's let go. */
  onDragOrder: (order: HomeSectionId[] | null) => void;
  /** Bring a section into view on Home. */
  onReveal: (id: HomeSectionId) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<HomeSectionId | null>(null);
  const [drag, setDrag] = useState<{ id: HomeSectionId; order: HomeSectionId[] } | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const refocus = useRef<HomeSectionId | null>(null);
  useGlide(list, 'data-hc', true);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape') onDone(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  // Moving a row in the page drops the focus from its handle, so a second press would go nowhere.
  useLayoutEffect(() => {
    if (!refocus.current) return;
    list.current?.querySelector<HTMLElement>(`[data-hc="${refocus.current}"] .hc-grip`)?.focus();
    refocus.current = null;
  }, [layout.order]);

  // Settings opened near the end of the list would unfold out of sight.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const box = list.current, row = box?.querySelector<HTMLElement>(`[data-hc="${open}"]`);
      if (!box || !row) return;
      const past = row.offsetTop + row.offsetHeight + 8 - (box.scrollTop + box.clientHeight);
      if (past > 0) box.scrollBy({ top: Math.min(past, row.offsetTop - box.scrollTop), behavior: 'smooth' });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [open]);

  const toggle = (id: HomeSectionId, on: boolean) => {
    onChange({ ...layout, hidden: on ? layout.hidden.filter(h => h !== id) : [...layout.hidden, id] });
    if (on) onReveal(id);
    else if (open === id) setOpen(null);
  };

  const move = (id: HomeSectionId, delta: number) => {
    const order = [...layout.order];
    const from = order.indexOf(id), to = from + delta;
    if (to < 1 || to >= order.length) return;
    [order[from], order[to]] = [order[to], order[from]];
    onChange({ ...layout, order });
  };
  const onGripKey = (id: HomeSectionId) => (e: KeyboardEvent) => {
    const delta = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!delta) return;
    e.preventDefault();
    refocus.current = id;
    move(id, delta);
  };

  const onGripDown = (id: HomeSectionId) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setOpen(null);
    setDrag({ id, order: layout.order });
  };
  const onGripMove = (e: PointerEvent) => {
    if (!drag || !list.current) return;
    const y = e.clientY - list.current.getBoundingClientRect().top;
    const others = drag.order.filter(id => id !== drag.id);
    // It goes after every row whose middle the pointer has passed, and always after today's workout.
    const at = Math.max(1, others.filter(id => {
      const row = list.current!.querySelector<HTMLElement>(`[data-hc="${id}"]`)!;
      return row.offsetTop + row.offsetHeight / 2 < y;
    }).length);
    const order = [...others.slice(0, at), drag.id, ...others.slice(at)];
    if (order.join() === drag.order.join()) return;
    setDrag({ id: drag.id, order });
    onDragOrder(order);
  };
  const endDrag = (save: boolean) => () => {
    if (!drag) return;
    if (save && drag.order.join() !== layout.order.join()) {
      onChange({ ...layout, order: drag.order });
      if (!layout.hidden.includes(drag.id)) onReveal(drag.id);
    }
    setDrag(null);
    onDragOrder(null);
  };

  return createPortal(
    <aside className="hc" role="dialog" aria-label={t('home.edit_title')}>
      <div className="hc-head">
        <div className="hc-head-text">
          <strong>{t('home.edit_title')}</strong>
          {!isTv && <span>{t('home.edit_hint')}</span>}
        </div>
      </div>

      <div ref={list} className={`hc-list${drag ? ' is-sorting' : ''}`}>
        {layout.order.map(id => {
          const on = !layout.hidden.includes(id);
          const name = t(`home.section_${id}`);
          const fixed = id === 'today';
          const unfolds = !on || !!options[id];
          const isOpen = unfolds && open === id;
          const label = (
            <span className="hc-name">
              {name}
              {on && !sections[id] && <small>{t('home.nothing_now')}</small>}
            </span>
          );
          return (
            <div
              key={id}
              data-hc={id}
              className={`hc-row${on ? '' : ' is-off'}${drag?.id === id ? ' is-dragging' : ''}`}
              // Rows keep their place in the document while one is dragged, or it would let go of the pointer.
              style={drag ? { order: drag.order.indexOf(id) } : undefined}
            >
              <div className="hc-line">
                {fixed ? (
                  <span className="hc-pin" role="img" aria-label={t('home.always_first')} title={t('home.always_first')}><Pin size={16} /></span>
                ) : !isTv && <button
                  type="button"
                  className="hc-grip"
                  aria-label={t('home.drag', { name })}
                  title={t('home.drag', { name })}
                  onKeyDown={onGripKey(id)}
                  onPointerDown={onGripDown(id)}
                  onPointerMove={onGripMove}
                  onPointerUp={endDrag(true)}
                  onPointerCancel={endDrag(false)}
                >
                  <GripVertical size={18} />
                </button>}
                <SectionThumb id={id} />
                {unfolds ? (
                  <button type="button" className="hc-open" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : id); if (!isOpen && on) onReveal(id); }}>
                    {label}
                    <ChevronDown size={18} className="hc-chev" />
                  </button>
                ) : <div className="hc-open">{label}</div>}
                {/* A remote can't drag, and its arrows move the focus. */}
                {isTv && !fixed && <>
                  <button type="button" className="hc-step" aria-label={`${name}: ${t('home.move_up')}`} onClick={() => move(id, -1)}><ArrowUp size={16} /></button>
                  <button type="button" className="hc-step" aria-label={`${name}: ${t('home.move_down')}`} onClick={() => move(id, 1)}><ArrowDown size={16} /></button>
                </>}
                <button type="button" className="hc-switch" role="switch" aria-checked={on} aria-label={name} onClick={() => toggle(id, !on)}><i /></button>
              </div>
              {unfolds && (
                <div className={`hs-opts${isOpen ? ' is-open' : ''}`} inert={!isOpen}>
                  <div>
                    {on ? <div className="hs-opts-body">{options[id]}</div> : isOpen && (
                      <div className="hc-live" inert>{sections[id] || <p>{t('home.nothing_now')}</p>}</div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="hc-foot">
        <button type="button" className="hs-reset" onClick={() => { setOpen(null); onChange(DEFAULT_HOME_LAYOUT); }}>
          <RotateCcw size={14} />{t('home.reset')}
        </button>
        <button type="button" className="rx-btn rx-btn--primary" onClick={onDone}>{t('home.done')}</button>
      </div>
    </aside>,
    document.body
  );
}
