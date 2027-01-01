import { ReactNode, useRef, useState } from 'react';
import { HomeLayout, HomeSectionId } from '../../lib/homeLayout';
import CustomisePanel from './CustomisePanel';
import { useGlide } from './useGlide';
import '../../styles/home-sections.css';

/** Home's sections in the user's order and, while customising, the panel that arranges them. */
export default function HomeSections({ sections, options = {}, layout, editing, onChange, onDone }: {
  sections: Record<HomeSectionId, ReactNode>;
  /** A section's own settings (how many, which first…), opened from its row in the panel. */
  options?: Partial<Record<HomeSectionId, ReactNode>>;
  layout: HomeLayout;
  editing: boolean;
  onChange: (layout: HomeLayout) => void;
  onDone: () => void;
}) {
  // While a row is dragged, Home follows along; the order is saved on drop.
  const [dragOrder, setDragOrder] = useState<HomeSectionId[] | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useGlide(root, 'data-hs', editing);

  const present = (dragOrder ?? layout.order).filter(id => !layout.hidden.includes(id) && sections[id]);

  // Upcoming can share its row with the section after it (its own setting).
  const blocks: HomeSectionId[][] = [];
  for (let i = 0; i < present.length; i++) {
    const id = present[i], nextId = present[i + 1];
    if (id === 'upcoming' && layout.settings.upcoming.layout === 'columns' && nextId) { blocks.push([id, nextId]); i++; }
    else blocks.push([id]);
  }

  // After the section has glided into place, bring it into view and light it up for a moment.
  const reveal = (id: HomeSectionId) => window.setTimeout(() => {
    const el = [...(root.current?.querySelectorAll<HTMLElement>('[data-hs]') || [])].find(e => e.dataset.hs!.split('+').includes(id));
    if (!el) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    el.classList.remove('is-spot');
    void el.offsetWidth;
    el.classList.add('is-spot');
    el.addEventListener('animationend', e => { if (e.target === el) el.classList.remove('is-spot'); });
  }, 350);

  return (
    <>
      <div ref={root} className="hs">
        {blocks.map(block => (
          <div key={block.join('+')} data-hs={block.join('+')} className={`hs-item${block.length > 1 ? ' dash-cols' : ''}`}>
            {block.length > 1 ? <>{sections[block[0]]}{sections[block[1]]}</> : sections[block[0]]}
          </div>
        ))}
      </div>
      {editing && (
        <CustomisePanel
          layout={layout}
          sections={sections}
          options={options}
          onChange={onChange}
          onDragOrder={setDragOrder}
          onReveal={reveal}
          onDone={onDone}
        />
      )}
    </>
  );
}
