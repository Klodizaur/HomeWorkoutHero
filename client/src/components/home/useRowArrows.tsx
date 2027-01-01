import { RefObject, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import '../../styles/scroll-row.css';

/**
 * The arrows of a row that scrolls sideways: each press moves it by one card.
 * `arrows` is null while everything fits. Call `measure` when the row scrolls.
 */
export function useRowArrows(row: RefObject<HTMLElement | null>, className = '') {
  const { t } = useTranslation();
  const [more, setMore] = useState({ left: false, right: false });

  const measure = () => {
    const el = row.current;
    if (!el) return;
    const left = el.scrollLeft > 4;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setMore(m => (m.left === left && m.right === right ? m : { left, right }));
  };
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => resized.disconnect();
  }, []);
  // A different number of cards changes what's off screen without resizing the row.
  useEffect(measure);

  const go = (direction: number) => {
    const el = row.current;
    const card = el?.firstElementChild;
    if (!el || !card) return;
    const step = card.getBoundingClientRect().width + (parseFloat(getComputedStyle(el).columnGap) || 0);
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * step, behavior: still ? 'auto' : 'smooth' });
  };

  // Out of the tab order: the keyboard already reaches every card, and scrolls to it.
  const arrows = (more.left || more.right) ? (
    <div className={`sr-nav ${className}`.trim()}>
      <button type="button" tabIndex={-1} disabled={!more.left} aria-label={t('home.scroll_back')} onClick={() => go(-1)}><ChevronLeft size={18} /></button>
      <button type="button" tabIndex={-1} disabled={!more.right} aria-label={t('home.scroll_on')} onClick={() => go(1)}><ChevronRight size={18} /></button>
    </div>
  ) : null;

  return { arrows, measure };
}
