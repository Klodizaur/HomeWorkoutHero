/** How many colours each tab of "What you trained" has (styles/log.css). */
export const MIX_COLOURS = 16;

/**
 * The colour of a bar or slice by its place, biggest first. Past the last one, halfway
 * between two of them, so a colour still isn't used twice.
 */
export function mixColour(rank: number): string {
  if (rank < MIX_COLOURS) return `var(--lg-${rank + 1})`;
  const a = rank % MIX_COLOURS, step = Math.floor(rank / MIX_COLOURS);
  return `color-mix(in oklab, var(--lg-${a + 1}), var(--lg-${(a + step) % MIX_COLOURS + 1}))`;
}
