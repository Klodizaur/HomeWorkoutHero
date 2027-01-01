import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MIX_COLOURS, mixColour } from '../src/lib/mixColours';

const css = readFileSync(new URL('../src/styles/log.css', import.meta.url), 'utf8');
const rules = [...css.matchAll(/^(?:\[data-theme='([\w-]+)'\] )?\.lg \[data-dim='(\w+)'\] \{ (--lg-1:.*) \}$/gm)]
  .map(([, theme = 'pastel-orange', tab, body]) => ({ theme, tab, colours: body.match(/#[0-9A-F]{6}/g) ?? [] }));

/** Hue in OKLab, in degrees. */
function hue(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return (Math.atan2(bb, a) * 180 / Math.PI + 360) % 360;
}

describe('colours of what you trained', () => {
  it('never uses a colour twice', () => {
    const colours = Array.from({ length: 48 }, (_, i) => mixColour(i));
    expect(new Set(colours).size).toBe(48);
  });

  it('has every tab in all 8 themes, each with its own main colour', () => {
    const themes = new Set(rules.map(r => r.theme));
    expect(themes.size).toBe(8);
    for (const theme of themes) {
      const tabs = rules.filter(r => r.theme === theme);
      expect(tabs.map(r => r.tab)).toEqual(['type', 'body', 'equipment', 'intensity']);
      expect(new Set(tabs.map(r => r.colours[0])).size).toBe(4);
    }
  });

  it.each(rules)('$theme $tab stays within one family', ({ colours }) => {
    expect(new Set(colours).size).toBe(MIX_COLOURS);
    // The arc the hues cover is the circle less the widest gap between them.
    const hues = colours.map(hue).sort((a, b) => a - b);
    const gaps = hues.map((h, i) => (i ? h - hues[i - 1] : h + 360 - hues[hues.length - 1]));
    expect(360 - Math.max(...gaps)).toBeLessThan(95);
  });
});
