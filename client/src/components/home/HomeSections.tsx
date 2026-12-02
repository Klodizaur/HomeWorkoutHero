import { DragEvent, ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, EyeOff, GripVertical, Plus, RotateCcw, Settings2 } from 'lucide-react';
import { DEFAULT_HOME_LAYOUT, HALF_SECTIONS, HomeLayout, HomeSectionId } from '../../lib/homeLayout';
import '../../styles/home-sections.css';

/**
 * Home's sections in the user's order, and the editor for it: drag a section
 * by its handle (or use the arrows) to move it, the eye to hide it, and the
 * Hidden list to bring it back. Moves glide into place.
 */
export default function HomeSections({ sections, options = {}, layout, editing, onChange, onDone }: {
  sections: Record<HomeSectionId, ReactNode>;
  /** A section's own settings (how many, which first…), opened from its cog while editing. */
  options?: Partial<Record<HomeSectionId, ReactNode>>;
  layout: HomeLayout;
  editing: boolean;
  onChange: (layout: HomeLayout) => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  // While dragging, the order changes live on screen; it's saved on drop.
  const [dragOrder, setDragOrder] = useState<HomeSectionId[] | null>(null);
  const [openOpts, setOpenOpts] = useState<HomeSectionId | null>(null);
  const dragging = useRef<HomeSectionId | null>(null);
  const order = dragOrder ?? layout.order;
  const shown = order.filter(id => !layout.hidden.includes(id));
  const hidden = layout.order.filter(id => layout.hidden.includes(id));

  // FLIP: each section remembers where it was, and glides from there to its new place.
  const root = useRef<HTMLDivElement>(null);
  const lastTops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[data-hs]') || [])];
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const el of items) {
      const id = el.dataset.hs!;
      const top = el.getBoundingClientRect().top;
      const before = lastTops.current.get(id);
      lastTops.current.set(id, top);
      if (still || before === undefined || Math.abs(before - top) < 1) continue;
      el.style.transition = 'none';
      el.style.transform = `translateY(${before - top}px)`;
      requestAnimationFrame(() => {
        el.style.transition = 'transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)';
        el.style.transform = '';
      });
    }
  });

  const move = (id: HomeSectionId, delta: number) => {
    const visible = shown;
    const at = visible.indexOf(id);
    const target = visible[at + delta];
    if (!target) return;
    const next = [...layout.order];
    const a = next.indexOf(id), b = next.indexOf(target);
    [next[a], next[b]] = [next[b], next[a]];
    onChange({ ...layout, order: next });
  };
  const hide = (id: HomeSectionId) => onChange({ ...layout, hidden: [...layout.hidden, id] });
  const show = (id: HomeSectionId) => onChange({ ...layout, hidden: layout.hidden.filter(h => h !== id) });

  const onDragStart = (id: HomeSectionId) => (e: DragEvent) => {
    dragging.current = id;
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', id); } catch { /* some browsers are picky */ }
    setDragOrder(layout.order);
  };
  const onDragOver = (over: HomeSectionId) => (e: DragEvent<HTMLElement>) => {
    const id = dragging.current;
    if (!id) return;
    e.preventDefault();
    if (id === over) return;
    const box = e.currentTarget.getBoundingClientRect();
    const after = e.clientY > box.top + box.height / 2;
    const base = (dragOrder ?? layout.order).filter(x => x !== id);
    const at = base.indexOf(over) + (after ? 1 : 0);
    const next = [...base.slice(0, at), id, ...base.slice(at)];
    if (next.join() !== (dragOrder ?? layout.order).join()) setDragOrder(next);
  };
  const endDrag = () => {
    if (dragOrder && dragOrder.join() !== layout.order.join()) onChange({ ...layout, order: dragOrder });
    dragging.current = null;
    setDragOrder(null);
  };

  if (!editing) {
    // Upcoming and Your collection sit side by side on a wide screen when they're neighbours.
    const blocks: (HomeSectionId | [HomeSectionId, HomeSectionId])[] = [];
    const present = shown.filter(id => sections[id] !== null && sections[id] !== false && sections[id] !== undefined);
    for (let i = 0; i < present.length; i++) {
      const id = present[i], nextId = present[i + 1];
      if (HALF_SECTIONS.has(id) && nextId && HALF_SECTIONS.has(nextId)) { blocks.push([id, nextId]); i++; }
      else blocks.push(id);
    }
    return (
      <div ref={root} className="hs">
        {blocks.map(block => Array.isArray(block) ? (
          <div key={block.join('+')} data-hs={block.join('+')} className="dash-cols hs-item">
            {sections[block[0]]}
            {sections[block[1]]}
          </div>
        ) : (
          <div key={block} data-hs={block} className="hs-item">{sections[block]}</div>
        ))}
      </div>
    );
  }

  return (
    <div ref={root} className="hs is-editing">
      <div className="hs-bar">
        <div className="hs-bar-text">
          <strong>{t('home.edit_title')}</strong>
          <span>{t('home.edit_hint')}</span>
        </div>
        <button type="button" className="hs-reset" onClick={() => onChange(DEFAULT_HOME_LAYOUT)}>
          <RotateCcw size={14} />{t('home.reset')}
        </button>
        <button type="button" className="rx-btn rx-btn--primary hs-done" onClick={onDone}>{t('home.done')}</button>
      </div>

      {shown.map((id, i) => (
        <div
          key={id}
          data-hs={id}
          className={`hs-frame${dragOrder && dragging.current === id ? ' is-dragging' : ''}`}
          onDragOver={onDragOver(id)}
          onDrop={e => { e.preventDefault(); endDrag(); }}
        >
          <div className="hs-tools">
            <span className="hs-grip" draggable onDragStart={onDragStart(id)} onDragEnd={endDrag} aria-hidden="true" title={t('home.drag')}>
              <GripVertical size={18} />
            </span>
            <span className="hs-name">{t(`home.section_${id}`)}</span>
            {options[id] && (
              <button type="button" className={`hs-tool${openOpts === id ? ' is-on' : ''}`} aria-expanded={openOpts === id} onClick={() => setOpenOpts(o => (o === id ? null : id))} aria-label={t('home.settings')}>
                <Settings2 size={16} /><span className="hs-tool-text">{t('home.settings')}</span>
              </button>
            )}
            <button type="button" className="hs-tool" disabled={i === 0} onClick={() => move(id, -1)} aria-label={t('home.move_up')}><ArrowUp size={16} /></button>
            <button type="button" className="hs-tool" disabled={i === shown.length - 1} onClick={() => move(id, 1)} aria-label={t('home.move_down')}><ArrowDown size={16} /></button>
            <button type="button" className="hs-tool hs-hide" onClick={() => hide(id)} aria-label={t('home.hide')}><EyeOff size={16} /><span>{t('home.hide')}</span></button>
          </div>
          {options[id] && (
            <div className={`hs-opts${openOpts === id ? ' is-open' : ''}`}>
              <div><div className="hs-opts-body">{options[id]}</div></div>
            </div>
          )}
          <div className="hs-preview" aria-hidden="true" inert={true as any}>
            {sections[id] || <div className="hs-empty">{t('home.nothing_now')}</div>}
          </div>
        </div>
      ))}

      <div className="hs-hidden">
        <div className="hs-hidden-title">{t('home.add_section')}</div>
        {hidden.length === 0
          ? <p className="hs-hidden-none">{t('home.hidden_none')}</p>
          : (
            <div className="hs-chips">
              {hidden.map(id => (
                <button key={id} type="button" className="hs-chip" onClick={() => show(id)}>
                  <Plus size={14} />{t(`home.section_${id}`)}
                </button>
              ))}
            </div>
          )}
      </div>
    </div>
  );
}
