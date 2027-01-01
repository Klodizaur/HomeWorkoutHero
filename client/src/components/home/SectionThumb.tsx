import { ReactNode } from 'react';
import { HomeSectionId } from '../../lib/homeLayout';

/* Each drawing uses three inks (styles/home-sections.css): `b` a box, `l` a line of
   text, `a` the theme's accent. */
const play = (x: number, y: number) => <path className="a" d={`M${x - 2} ${y - 3}v6l5-3z`} />;
const cards = (draw: (x: number) => ReactNode) => [5, 24, 43].map(x => (
  <g key={x}>
    <rect className="b" x={x} y="13" width="16" height="13" rx="2.5" />
    {draw(x)}
    <rect className="l" x={x} y="29" width="12" height="2.5" rx="1.25" />
  </g>
));
const heading = <rect className="l" x="5" y="6" width="18" height="3" rx="1.5" />;
const day = (y: number, w: number) => (
  <g key={y}>
    <rect className="a" x="5" y={y} width="8" height="8" rx="2" />
    <rect className="l" x="16" y={y + 2.5} width={w} height="3" rx="1.5" />
  </g>
);

const DRAWINGS: Record<HomeSectionId, ReactNode> = {
  today: <>
    <rect className="b" x="5" y="6" width="27" height="30" rx="3" />
    {play(18.5, 21)}
    <rect className="l" x="36" y="9" width="21" height="4" rx="2" />
    <rect className="l" x="36" y="17" width="16" height="2.5" rx="1.25" />
    <rect className="a" x="36" y="26" width="15" height="8" rx="3" />
  </>,
  upcoming: <>{heading}{day(13, 38)}{day(25, 30)}</>,
  collection: <>{heading}{cards(x => <path className="a" d={`M${x + 4} 17h3l1 1.5h4v4.5h-8z`} />)}</>,
  recent: <>{heading}{cards(x => play(x + 7.5, 19.5))}</>,
  free_plans: <>
    {heading}
    {[5, 34].map(x => (
      <g key={x}>
        {[[0, 0], [12, 0], [0, 9], [12, 9]].map(([dx, dy], i) => (
          <rect key={i} className={i === 0 || i === 3 ? 'a' : 'b'} x={x + dx} y={13 + dy} width="11" height="8" rx="1.5" />
        ))}
        <rect className="l" x={x} y="33" width="17" height="2.5" rx="1.25" />
      </g>
    ))}
  </>,
  plans: <>{heading}{cards(x => <path className="a" d={`M${x + 8} 23l-3.6-3.5a2.1 2.1 0 0 1 3.6-2.3 2.1 2.1 0 0 1 3.6 2.3z`} />)}</>,
  breakdown: <>
    {heading}
    {[[6, 10], [15, 17], [24, 7], [33, 22], [42, 13], [51, 18]].map(([x, h]) => (
      <rect key={x} className={h > 16 ? 'a' : 'b'} x={x} y={37 - h} width="6" height={h} rx="1.5" />
    ))}
  </>,
};

/** A small drawing of what a Home section looks like, for its row in Customise. */
export default function SectionThumb({ id }: { id: HomeSectionId }) {
  return <svg className="hc-thumb" viewBox="0 0 62 42" aria-hidden="true">{DRAWINGS[id]}</svg>;
}
