import { useEffect } from 'react';

/** How far the edge bends what's behind it, and how thick that edge is (px). */
const BEND = 46;
const EDGE = 12;
const SVG = 'http://www.w3.org/2000/svg';

/**
 * A picture telling the filter where to look for each pixel: red for sideways,
 * blue for up and down, mid-grey for "right here". So the middle is grey, and
 * only a soft edge all round is bent.
 */
function edgeMap(w: number, h: number, radius: number): string {
  const inner = `x="${EDGE / 2}" y="${EDGE / 2}" width="${w - EDGE}" height="${h - EDGE}" rx="${Math.max(0, radius - EDGE / 2)}"`;
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="${SVG}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs>`
    + '<linearGradient id="x" x1="1" x2="0" y1="0" y2="0"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="red"/></linearGradient>'
    + '<linearGradient id="y" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="blue"/></linearGradient></defs>'
    + `<rect width="${w}" height="${h}"/><rect width="${w}" height="${h}" fill="url(#x)"/>`
    + `<rect width="${w}" height="${h}" fill="url(#y)" style="mix-blend-mode:screen"/>`
    + `<rect ${inner} fill="#808080" style="filter:blur(${EDGE / 2}px)"/></svg>`,
  )}`;
}

/**
 * The glass look's thick edge (styles/glass.css): the bar at the top of a wide
 * screen bends what passes behind it. A phone's bars reach the edges of the
 * screen, where the bend only reads as a coloured frame, so they're frosted.
 * Only Chromium (the desktop app, Chrome, Edge) can run a custom filter behind an
 * element; Safari would drop the blur along with it, so there the bar is plainly
 * frosted too. Remounted when the bar itself changes.
 */
export default function GlassLens() {
  useEffect(() => {
    if (!/\bChrome\//.test(navigator.userAgent)) return;
    const host = document.createElementNS(SVG, 'svg');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    document.body.append(host);

    const bars = [...document.querySelectorAll<HTMLElement>('.rx-nav')];
    const draw = (bar: HTMLElement, i: number) => {
      const w = bar.offsetWidth;
      const h = bar.offsetHeight;
      if (!w || !h) return;
      const id = `glass-lens-${i}`;
      const box = `x="0" y="0" width="${w}" height="${h}"`;
      host.querySelector(`#${id}`)?.remove();
      host.insertAdjacentHTML('beforeend',
        `<filter id="${id}" ${box} filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">`
        + `<feImage href="${edgeMap(w, h, parseFloat(getComputedStyle(bar).borderTopLeftRadius) || 0)}" ${box} preserveAspectRatio="none" result="map"/>`
        + `<feDisplacementMap in="SourceGraphic" in2="map" scale="${-BEND}" xChannelSelector="R" yChannelSelector="B" result="bent"/>`
        // Looking past the bar's edge finds nothing: fill that in, or the page shows through sharp.
        + '<feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="bent"/></feMerge></filter>');
      bar.style.setProperty('--g-lens', `url(#${id})`);
      // Bent, the page needs less blur; without the lens the bar keeps its full frost.
      bar.style.setProperty('--g-frost', '5px');
    };
    const resized = new ResizeObserver(entries => {
      for (const { target } of entries) draw(target as HTMLElement, bars.indexOf(target as HTMLElement));
    });
    bars.forEach(bar => resized.observe(bar));
    return () => {
      resized.disconnect();
      bars.forEach(bar => { bar.style.removeProperty('--g-lens'); bar.style.removeProperty('--g-frost'); });
      host.remove();
    };
  }, []);
  return null;
}
