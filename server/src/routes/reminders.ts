import { FastifyInstance } from 'fastify';
import db from '../db.js';
import { getProfileSetting, isLocalRequest, listProfiles, profileCookieHeader, setProfileSetting } from '../profiles.js';

/**
 * Desktop reminders: one gentle nudge a day, from the desktop app.
 *
 * The app's main process asks here every few minutes; this answers with what's
 * due, at most one per profile per day, and remembers it said so. What it says:
 *   - a workout is waiting today, not done yet → "You've got a workout today"
 *   - no workout today, and nothing done for 3+ days → "I miss you" (and that
 *     at most every 3 days, so it never nags)
 *   - otherwise (done already, rest day, taking it easy) → nothing.
 * Each profile turns it on or off and picks the time in Settings. Only the
 * computer running the app can ask: other devices on the network get a 403.
 */

const DEFAULT_TIME = '18:00';
const MISS_AFTER_DAYS = 3;
const MISS_EVERY_DAYS = 3;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const TEXT = {
  en: {
    today_title: "You've got a workout today",
    today_title_named: "{name}, you've got a workout today",
    today_body: '{workout} is waiting for you.',
    today_body_min: '{workout} is waiting for you. About {min} minutes.',
    miss_title: 'I miss you',
    miss_title_named: 'I miss you, {name}',
    miss_body: "It's been {days} days. Even ten easy minutes count. Shall we?",
    miss_body_never: 'Your first workout is one click away. Shall we?',
    test_title: 'Reminders are on',
    test_body: "This is how they'll look. See you at {time}.",
  },
  pl: {
    today_title: 'Dziś masz trening',
    today_title_named: '{name}, dziś masz trening',
    today_body: '{workout} czeka na Ciebie.',
    today_body_min: '{workout} czeka na Ciebie. Około {min} minut.',
    miss_title: 'Tęsknię za Tobą',
    miss_title_named: 'Tęsknię, {name}',
    miss_body: 'Minęło już {days} dni. Nawet dziesięć spokojnych minut się liczy. Może dziś?',
    miss_body_never: 'Twój pierwszy trening jest o jedno kliknięcie. Zaczynamy?',
    test_title: 'Przypomnienia włączone',
    test_body: 'Tak będą wyglądać. Do zobaczenia o {time}.',
  },
} as const;
type Lang = keyof typeof TEXT;
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_, k) => String(values[k] ?? ''));

function localDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);

export function reminderSettings(profileId: string): { enabled: boolean; time: string } {
  const time = getProfileSetting(profileId, 'reminder_time');
  return { enabled: getProfileSetting(profileId, 'reminders') !== '0', time: time && TIME.test(time) ? time : DEFAULT_TIME };
}

export function saveReminderSettings(profileId: string, body: { reminders?: unknown; reminder_time?: unknown }): void {
  if (body.reminders !== undefined) setProfileSetting(profileId, 'reminders', body.reminders ? '1' : '0');
  if (typeof body.reminder_time === 'string' && TIME.test(body.reminder_time)) setProfileSetting(profileId, 'reminder_time', body.reminder_time);
}

export interface Reminder { profileId: string; kind: 'today' | 'miss'; title: string; body: string }

export default async function reminderRoutes(fastify: FastifyInstance) {
  fastify.get('/due', async (request, reply) => {
    if (!isLocalRequest(request)) return reply.code(403).send({ error: 'local_only' });
    const query = request.query as { lang?: string; at?: string };
    const lang: Lang = String(query.lang || '').toLowerCase().startsWith('pl') ? 'pl' : 'en';
    const words = TEXT[lang];
    const now = new Date();
    const today = localDate(now);
    // The clock time to judge by: now, or a given HH:MM (tests).
    const clock = typeof query.at === 'string' && TIME.test(query.at)
      ? query.at
      : `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    const profiles = listProfiles();
    const reminders: Reminder[] = [];
    for (const profile of profiles) {
      const { enabled, time } = reminderSettings(profile.id);
      if (!enabled || clock < time) continue;
      if (getProfileSetting(profile.id, 'reminder_sent_on') === today) continue;
      // Whatever happens next, today is settled for this profile.
      setProfileSetting(profile.id, 'reminder_sent_on', today);

      const res = await fastify.inject({ method: 'GET', url: '/api/schedule', headers: { cookie: profileCookieHeader(profile) } });
      const data = res.statusCode === 200 ? res.json() : { schedules: [] };
      const todays = ((data.schedules || []) as any[])
        .map(s => (s.schedule || []).find((d: any) => d.date === today))
        .filter(Boolean);
      const loggedToday = Boolean(db.prepare('SELECT 1 FROM workout_log WHERE profile_id = ? AND completed_date = ? LIMIT 1').get(profile.id, today));
      if (loggedToday) continue;

      const name = profiles.length > 1 ? profile.name : '';
      const waiting = todays.find((d: any) => d.isWorkoutDay && d.workout && !d.workout.isCompleted);
      if (waiting) {
        const w = waiting.workout;
        const seconds = w.placeholder
          ? (w.minutes || 0) * 60
          : (w.videos || []).reduce((sum: number, v: any) => sum + (typeof v.duration === 'number' ? v.duration : 0), 0);
        const min = Math.round(seconds / 60);
        reminders.push({
          profileId: profile.id,
          kind: 'today',
          title: fill(name ? words.today_title_named : words.today_title, { name }),
          body: fill(min > 0 ? words.today_body_min : words.today_body, { workout: String(w.name).replace(/\.(mp4|m4v|mkv|mov|webm|avi)$/i, ''), min }),
        });
        continue;
      }

      // No workout today. Taking it easy on purpose isn't something to miss.
      if (todays.some((d: any) => d.frozen) || data.takeItEasy) continue;
      const last = (db.prepare('SELECT MAX(completed_date) AS d FROM workout_log WHERE profile_id = ?').get(profile.id) as { d: string | null }).d;
      const since = last ? daysBetween(last, today) : null;
      if (last && (since as number) < MISS_AFTER_DAYS) continue;
      if (!last && !todays.length) continue; // never trained and no plan yet: nothing to miss
      const missed = getProfileSetting(profile.id, 'reminder_missed_on');
      if (missed && daysBetween(missed, today) < MISS_EVERY_DAYS) continue;
      setProfileSetting(profile.id, 'reminder_missed_on', today);
      reminders.push({
        profileId: profile.id,
        kind: 'miss',
        title: fill(name ? words.miss_title_named : words.miss_title, { name }),
        body: last ? fill(words.miss_body, { days: since as number }) : words.miss_body_never,
      });
    }
    return reply.send({ reminders });
  });

  /** A sample, for the Settings "Send a test" button. Marks nothing. */
  fastify.get('/sample', async (request, reply) => {
    const { lang, time } = request.query as { lang?: string; time?: string };
    const words = TEXT[String(lang || '').toLowerCase().startsWith('pl') ? 'pl' : 'en'];
    return reply.send({ title: words.test_title, body: fill(words.test_body, { time: time && TIME.test(time) ? time : DEFAULT_TIME }) });
  });
}
