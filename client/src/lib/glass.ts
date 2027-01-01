import { tintBrowserBar } from './theme';
import { isTv } from './tv';

/**
 * The glass look (styles/glass.css) on or off, for this profile. Never on the
 * TV: blurring what's behind a dialog is more than most TV sticks can keep up with.
 * With `motion`, the colours behind the glass drift slowly.
 */
export function applyGlass(on: boolean, motion: boolean): void {
  document.body.toggleAttribute('data-glass', on && !isTv);
  document.body.toggleAttribute('data-glass-motion', on && motion && !isTv);
  tintBrowserBar();
}
