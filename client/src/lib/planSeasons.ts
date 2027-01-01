/**
 * The free plans' calendar, by the same rule as the website
 * (assets/plans-page.js there: change both together).
 *
 * Plans built around a time of year say so with their videos' Theme tags. In
 * season they lead the list; a holiday's plans, once it's over, wait in "Past
 * seasons" instead of their usual categories, and come back by themselves next
 * time.
 */
type Themed = { tags?: { themes?: string[] } };

/** Month-day ranges, both ends included. When two overlap, the first with a plan leads. */
const SEASONS: [theme: string, from: string, to: string][] = [
  ['christmas', '11-15', '12-26'], ['halloween', '10-01', '10-31'], ['valentines', '01-25', '02-14'], ['easter', '03-01', '04-25'],
  ['new_year', '12-27', '01-31'], ['summer', '06-01', '08-31'], ['winter', '12-01', '02-28'],
];
/** Seasons whose plans are put away afterwards. Summer and winter ones suit any time, so they stay. */
const HOLIDAYS = ['christmas', 'halloween', 'valentines', 'easter', 'new_year'];

const themesOf = (plan: Themed): string[] => plan.tags?.themes || [];

function seasonsOn(now: Date): string[] {
  const md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return SEASONS
    .filter(([, from, to]) => (from <= to ? md >= from && md <= to : md >= from || md <= to))
    .map(([theme]) => theme);
}

/** A holiday's plan while none of its holidays is on. */
export function isArchived(plan: Themed, now = new Date()): boolean {
  const mine = themesOf(plan).filter(theme => HOLIDAYS.includes(theme));
  return mine.length > 0 && !seasonsOn(now).some(theme => mine.includes(theme));
}

/** The season now that some plan is themed for (the first, when two overlap), or null. */
export function seasonTheme(plans: Themed[], now = new Date()): string | null {
  return seasonsOn(now).find(theme => plans.some(p => !isArchived(p, now) && themesOf(p).includes(theme))) ?? null;
}

/** The plans to suggest anywhere outside the full library: without the past holidays'. */
export const currentPlans = <T extends Themed>(plans: T[], now = new Date()): T[] => plans.filter(p => !isArchived(p, now));
