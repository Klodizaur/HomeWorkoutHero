import { CSSProperties, ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRowArrows } from './useRowArrows';

/**
 * A row of cards that, on Home, runs from one edge of the window to the other and
 * settles on a card, as on the website (styles/scroll-row.css). The arrows sit by the
 * row's heading and move it one card at a time; swiping and trackpads just work.
 *
 * Beside Upcoming, the cards stack into as many rows as fit the height of its list.
 */
export default function ScrollRow({ className, children }: { className: string; children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null);
  const { arrows, measure } = useRowArrows(row);
  const [rows, setRows] = useState(1);

  const upcomingBeside = () => {
    const list = row.current?.closest('.dash-cols')?.querySelector<HTMLElement>('.dash-upcoming');
    return list && list !== row.current ? list : null;
  };
  const fitRows = () => {
    const el = row.current, list = upcomingBeside();
    if (!el || !list) return setRows(1);
    const cards = [...el.children] as HTMLElement[];
    const style = getComputedStyle(el);
    const gap = parseFloat(style.columnGap) || 0;
    const height = Math.max(...cards.map(c => c.offsetHeight)) + gap;
    const width = (cards[0]?.offsetWidth || 0) + gap;
    if (!cards.length || height <= gap || width <= gap) return;
    // A little taller than the list is fine; a whole row missing isn't.
    const fit = Math.floor((list.offsetHeight + gap + 24) / height);
    // But never so many that the cards run out before the window's edge.
    const across = Math.ceil((el.clientWidth - parseFloat(style.paddingRight)) / width);
    setRows(Math.max(1, Math.min(fit, Math.floor(cards.length / across))));
  };
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const resized = new ResizeObserver(fitRows);
    resized.observe(el);
    const list = upcomingBeside();
    if (list) resized.observe(list);
    return () => resized.disconnect();
  }, []);
  useLayoutEffect(fitRows);

  return (
    <div className="sr">
      {arrows}
      <div ref={row} className={`sr-row ${className}${rows > 1 ? ' is-stacked' : ''}`} style={{ '--sr-rows': rows } as CSSProperties} onScroll={measure}>{children}</div>
    </div>
  );
}
