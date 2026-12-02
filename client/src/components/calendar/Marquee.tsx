import { CSSProperties, useLayoutEffect, useRef, useState } from 'react';

/**
 * A one-line title that, while `active`, slowly slides to show the rest of a
 * name too long for its space, then back, like an old MP3 player's display.
 * Short names just sit still. Turned off when the system asks for less motion.
 */
export default function Marquee({ text, active, className }: { text: string; active: boolean; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState(0);

  useLayoutEffect(() => {
    if (!active) { setShift(0); return; }
    const measure = () => {
      const over = (inner.current?.scrollWidth || 0) - (box.current?.clientWidth || 0);
      setShift(over > 2 ? over : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, [active, text]);

  // About 30px a second, so it reads like a slow scroll rather than a jump.
  const style = shift
    ? ({ '--mq-shift': `-${shift}px`, '--mq-time': `${Math.max(3, shift / 30 + 2)}s` } as CSSProperties)
    : undefined;

  return (
    <span ref={box} className={`mq${shift ? ' is-rolling' : ''}${className ? ` ${className}` : ''}`}>
      <span ref={inner} className="mq-text" style={style}>{text}</span>
    </span>
  );
}
