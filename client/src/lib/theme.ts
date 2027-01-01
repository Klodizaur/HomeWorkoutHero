/**
 * Show a theme across the app (styles/tokens.css). It goes on <body>, and on
 * <html> as well, which paints the page's scrollbar and whatever shows past the
 * page's edges; browsers colour their own bar from the theme-color tag.
 */
export function applyTheme(id: string): void {
  document.documentElement.setAttribute('data-theme', id);
  document.body.setAttribute('data-theme', id);
  tintBrowserBar();
}

/** A theme colour as the browser works it out, as plain rgb(): browsers' own bars know nothing newer. */
function resolved(css: string): string {
  const probe = document.createElement('i');
  probe.style.cssText = `display:none;color:${css}`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  const mixed = color.match(/^color\(srgb ([\d.]+) ([\d.]+) ([\d.]+)/);
  return mixed ? `rgb(${mixed.slice(1).map(v => Math.round(Number(v) * 255)).join(', ')})` : color;
}

/**
 * The browser's own bars in the colour of the page beside them: the theme's, or, with
 * the glass look, the light along the screen's top and bottom (styles/glass.css). A flat
 * page colour there would frame the app's bars.
 */
export function tintBrowserBar(): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', resolved('var(--g-top, var(--t-page))'));
  document.documentElement.style.backgroundColor = document.body.hasAttribute('data-glass') ? resolved('var(--g-foot)') : '';
}
