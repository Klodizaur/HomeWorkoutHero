import { describe, expect, it } from 'vitest';
import { currentPlans, isArchived, seasonTheme } from '../src/lib/planSeasons';

const plan = (...themes: string[]) => ({ tags: { themes } });
const on = (day: string) => new Date(`${day}T12:00:00`);
const christmas = plan('christmas');
const newYear = plan('new_year');
const all = [christmas, newYear, plan('halloween'), plan('winter'), plan('movies'), plan()];

describe('the free plans calendar', () => {
  it('leads with New Year on 31 December, with Christmas put away', () => {
    expect(seasonTheme(all, on('2026-12-31'))).toBe('new_year');
    expect(isArchived(christmas, on('2026-12-31'))).toBe(true);
    expect(isArchived(newYear, on('2026-12-31'))).toBe(false);
  });

  it('hands over from Christmas to New Year between 26 and 27 December', () => {
    expect(seasonTheme(all, on('2026-12-26'))).toBe('christmas');
    expect(isArchived(christmas, on('2026-12-26'))).toBe(false);
    expect(seasonTheme(all, on('2026-12-27'))).toBe('new_year');
    expect(isArchived(christmas, on('2026-12-27'))).toBe(true);
  });

  it('brings Christmas back on 15 November', () => {
    expect(isArchived(christmas, on('2027-11-14'))).toBe(true);
    expect(seasonTheme(all, on('2027-11-15'))).toBe('christmas');
  });

  it('keeps New Year until the end of January', () => {
    expect(seasonTheme([newYear], on('2027-01-31'))).toBe('new_year');
    expect(isArchived(newYear, on('2027-02-01'))).toBe(true);
  });

  it('never puts away plans without a holiday', () => {
    for (const p of [plan('winter'), plan('summer'), plan('movies'), plan(), {}]) expect(isArchived(p, on('2026-05-10'))).toBe(false);
  });

  it('keeps a plan of two holidays while either is on, and out of other seasons once both are over', () => {
    expect(isArchived(plan('christmas', 'new_year'), on('2027-01-10'))).toBe(false);
    // Winter is on, but a past Christmas plan doesn't bring it up.
    expect(seasonTheme([plan('christmas', 'winter')], on('2027-02-20'))).toBeNull();
  });

  it('suggests only plans that are not put away', () => {
    expect(currentPlans(all, on('2026-12-31'))).toEqual([newYear, plan('winter'), plan('movies'), plan()]);
  });
});
