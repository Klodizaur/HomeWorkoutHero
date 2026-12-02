import { describe, expect, it } from 'vitest';
import { parseGoal } from '../src/ai/goalParse.js';

/** The AI builder starts from what the goal already says. */
describe('parseGoal', () => {
  it('reads how often, how long and how much', () => {
    const g = parseGoal('I want to get better at running on my treadmill, 3 runs a week for 2 weeks, with fun video game run-alongs, plus one short stretch after.');
    expect(g).toMatchObject({ perWeek: 3, weeks: 2, workoutDays: 6 });
    expect(g.trainingTypes).toEqual(expect.arrayContaining(['Running', 'Stretching']));
    expect(g.equipment).toContain('treadmill');
    expect(g.themes).toContain('video_games');
  });

  it('reads Polish', () => {
    const g = parseGoal('Chcę ćwiczyć 4 razy w tygodniu przez 3 tygodnie, po 30 minut, joga i pilates dla początkujących');
    expect(g).toMatchObject({ perWeek: 4, weeks: 3, workoutDays: 12, minutes: 30, level: 'beginner' });
    expect(g.trainingTypes).toEqual(expect.arrayContaining(['Yoga', 'Pilates']));
  });

  it('reads number words, totals and hours', () => {
    expect(parseGoal('three times a week, half an hour').perWeek).toBe(3);
    expect(parseGoal('three times a week, half an hour').minutes).toBe(30);
    expect(parseGoal('12 workouts of Christmas dance').workoutDays).toBe(12);
    expect(parseGoal('12 workouts of Christmas dance').themes).toContain('christmas');
    expect(parseGoal('every day for a month').workoutDays).toBe(28);
  });

  it("leaves out what the goal doesn't say", () => {
    const g = parseGoal('I want to feel better');
    expect(g.workoutDays).toBeUndefined();
    expect(g.perWeek).toBeUndefined();
    expect(g.minutes).toBeUndefined();
  });
});
