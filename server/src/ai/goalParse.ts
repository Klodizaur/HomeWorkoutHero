/**
 * What someone's own words already say about the plan they want — "3 runs a
 * week for 2 weeks, 30 minutes, on my treadmill" — so the AI builder's steps
 * start out matching what they wrote instead of asking it all again. Read
 * locally, the same way video titles are tagged (no model call), in English
 * and Polish. Everything it finds stays editable in the steps.
 */
import { autoTagFromTitle } from '../autoTag.js';

export interface GoalHints {
  /** Workout days in the whole plan, when the text says how many or how long. */
  workoutDays?: number;
  /** Workouts in a week, when said ("3 times a week", "3 razy w tygodniu"). */
  perWeek?: number;
  weeks?: number;
  /** Minutes a workout day should take. */
  minutes?: number;
  trainingTypes: string[];
  equipment: string[];
  bodyParts: string[];
  themes: string[];
  intensity?: string;
  level?: string;
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12,
  raz: 1, jeden: 1, jedna: 1, dwa: 2, dwie: 2, trzy: 3, cztery: 4, piec: 5, szesc: 6, siedem: 7, osiem: 8, dziewiec: 9, dziesiec: 10,
};

function fold(text: string): string {
  return text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/** Number words become digits ("three times" → "3 times"). */
function digits(text: string): string {
  return text.replace(/\b([a-z]+)\b/g, word => (word in NUMBER_WORDS ? String(NUMBER_WORDS[word]) : word));
}

const WEEK = '(?:weeks?|wk|tyg(?:odni(?:e|a|u)?|odnie|odniowy|odniowa)?|tydzien|tydzień)';

export function parseGoal(raw: string, ownThemes: readonly string[] = []): GoalHints {
  const text = digits(fold(raw || ''));
  const hints: GoalHints = { trainingTypes: [], equipment: [], bodyParts: [], themes: [] };

  // How often: "3 times a week", "3x a week", "3 runs per week", "3 razy w tygodniu", "3 treningi w tygodniu".
  const per = text.match(new RegExp(`(\\d{1,2})\\s*(?:x|times|razy|runs?|workouts?|sessions?|days?|dni|treningi|treningow|biegi|razy)?\\s*(?:a|per|each|every|w|na|/)\\s*${WEEK}\\b`));
  if (per) hints.perWeek = Math.min(7, Math.max(1, Number(per[1])));
  else if (/\b(every ?day|daily|codziennie|kazdego dnia)\b/.test(text)) hints.perWeek = 7;

  // How long: "for 2 weeks", "2-week plan", "przez 2 tygodnie", "a month" / "miesiac".
  const span = text.match(new RegExp(`(\\d{1,2})[\\s-]*${WEEK}\\b`));
  if (span && !(per && span.index === per.index)) hints.weeks = Math.min(52, Number(span[1]));
  else if (/\b(a|one|1) month\b|\bmiesiac\b|\bmiesiaca\b/.test(text)) hints.weeks = 4;
  else if (/\b(2|two) months\b|\b2 miesiace\b/.test(text)) hints.weeks = 8;

  // Or a total: "12 workouts", "10 treningów" (not "… a week").
  const total = text.match(/(\d{1,3})\s*(?:workouts?|sessions?|treningow|treningi|days of training|dni treningowych)\b(?!\s*(?:a|per|w|na)\s*(?:week|tyg))/);
  if (hints.perWeek && hints.weeks) hints.workoutDays = hints.perWeek * hints.weeks;
  else if (total) hints.workoutDays = Number(total[1]);
  else if (hints.weeks) hints.workoutDays = hints.weeks * (hints.perWeek ?? 0) || undefined;

  // Minutes per day: "30 minutes", "30 min", "pół godziny", "an hour".
  const minutes = text.match(/(\d{1,3})\s*(?:-|\s)?(?:minutes?|mins?|minut(?:y|ek)?)\b/);
  if (minutes) hints.minutes = Number(minutes[1]);
  else if (/\b(half an hour|pol godziny)\b/.test(text)) hints.minutes = 30;
  else if (/\b(an hour|1 hour|godzin[aey]?)\b/.test(text)) hints.minutes = 60;

  // What, with what, for what: the same reading as video titles.
  const tags = autoTagFromTitle(raw || '', ownThemes);
  hints.trainingTypes = tags.training_type;
  hints.equipment = tags.equipment;
  hints.bodyParts = tags.body_parts;
  hints.themes = tags.themes;
  if (tags.intensity) hints.intensity = tags.intensity;
  if (/\b(beginner|poczatkuj|for beginners|dla poczatkujacych|newbie)/.test(text)) hints.level = 'beginner';
  else if (/\b(advanced|zaawansowan)/.test(text)) hints.level = 'advanced';
  else if (/\b(intermediate|srednio ?zaawansowan)/.test(text)) hints.level = 'intermediate';
  return hints;
}
