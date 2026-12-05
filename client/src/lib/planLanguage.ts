/** The app's language as the two-letter code free plans use. */
export const appLangCode = (language: string | undefined) => (language?.toLowerCase().startsWith('pl') ? 'pl' : 'en');

/**
 * Plans in the app's language first, then ones that don't say, then the rest;
 * otherwise in the order given (the feed's, newest first). An English app
 * doesn't lead with Polish plans, and the other way round.
 */
export function inLanguageFirst<T extends { languages?: string[] }>(plans: T[], lang: string): T[] {
  const rank = (p: T) => (!p.languages || p.languages.length === 0 ? 1 : p.languages.includes(lang) ? 0 : 2);
  return plans.map((p, i) => [p, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
}
