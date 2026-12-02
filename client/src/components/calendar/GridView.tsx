import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Leaf, Moon, Play } from 'lucide-react';
import { formatDuration } from '../../lib/videoTags';
import { PlanSchedule, ScheduleDay, ScheduleTextItem, ScheduleVideo, itemsOf, parseDay, unionDates, workoutState } from './calendarModel';
import { NoteBlock, NoteIcon } from './NoteDay';
import Marquee from './Marquee';
import { calendarSlotKey } from '../../lib/takeItEasy';
import PausedIcon from '../PausedIcon';
import { pausedLabelKey } from '../../lib/freeze';

interface Props {
  plans: PlanSchedule[];
  today: string;
  onOpen: (videoId: string, workoutId: string) => void;
  onDetails: (date: string) => void;
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}

interface Item {
  plan: PlanSchedule;
  day: ScheduleDay;
  kind: 'workout' | 'rest' | 'frozen';
}

/** A video on the day, with what it belongs to: the rows of a day card. */
interface Row {
  plan: PlanSchedule;
  workoutId: string;
  video: ScheduleVideo;
  title: string;
}

/** Rows a card lists before "+N more"; the rest are a tap away in the day's details. */
const MAX_ROWS = 4;

/**
 * Weeks as bands of cards: one card per day, holding everything on it. Its
 * picture is the day's videos side by side, its body lists them (each one tap
 * from playing), and the button plays whatever is next.
 */
export default function GridView({ plans, today, onOpen, onDetails, onToggleNote }: Props) {
  const { t, i18n } = useTranslation();

  const dates = useMemo(() => unionDates(plans), [plans]);
  const lookups = useMemo(() => plans.map(plan => ({ plan, days: new Map(plan.schedule.map(d => [d.date, d])) })), [plans]);
  const weeks = useMemo(() => {
    const out: string[][] = [];
    dates.forEach((date, i) => { (out[Math.floor(i / 7)] ||= []).push(date); });
    return out;
  }, [dates]);

  const fmt = (date: string, options: Intl.DateTimeFormatOptions) => parseDay(date).toLocaleDateString(i18n.language, options);

  /** What a day holds: its workouts and any plan paused on it, or else a single rest or frozen note. */
  const itemsFor = (date: string): Item[] => {
    const all: Item[] = [];
    for (const { plan, days } of lookups) {
      const day = days.get(date);
      if (!day) continue;
      all.push({ plan, day, kind: day.frozen ? 'frozen' : day.isWorkoutDay && day.workout ? 'workout' : 'rest' });
    }
    if (all.some(i => i.kind === 'workout')) return all.filter(i => i.kind !== 'rest');
    // Nothing to do that day: one quiet note, the pause (unwell, period…) over
    // a plain rest day, since a day can't be both.
    const paused = all.find(i => i.kind === 'frozen');
    return paused ? [paused] : all.slice(0, 1);
  };

  return (
    <div className="cal-weeks">
      {weeks.map((week, w) => {
        const days = week.map(date => ({ date, items: itemsFor(date) })).filter(d => d.items.length > 0);
        const workouts = days.flatMap(d => d.items.filter(i => i.kind === 'workout'));
        const doneCount = workouts.filter(i => i.day.workout?.isCompleted).length;
        return (
          <section key={w} className={`cal-wk${w % 2 ? ' is-even' : ''}`}>
            <div className="cal-wk-head">
              <span className="cal-wk-label">{t('calendar.week_label', { number: w + 1 })}</span>
              <span className="cal-wk-range">{fmt(week[0], { day: 'numeric', month: 'short' })} – {fmt(week[week.length - 1], { day: 'numeric', month: 'short' })}</span>
              <span className="cal-wk-progress">{t('calendar.week_progress', { done: doneCount, total: workouts.length })}</span>
            </div>
            <div className="cal-gr">
              {days.map(d => (
                <DayCard
                  key={d.date}
                  date={d.date}
                  items={d.items}
                  today={today}
                  dateLabel={fmt(d.date, { day: 'numeric', month: 'short' })}
                  dow={fmt(d.date, { weekday: 'short' })}
                  onOpen={onOpen}
                  onDetails={() => onDetails(d.date)}
                  onToggleNote={onToggleNote}
                />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DayCard({ date, items, today, dateLabel, dow, onOpen, onDetails, onToggleNote }: {
  date: string; items: Item[]; today: string; dateLabel: string; dow: string;
  onOpen: (videoId: string, workoutId: string) => void; onDetails: () => void;
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}) {
  const { t } = useTranslation();
  const isToday = date === today;
  // The video picked in the list (shown big, and what the button plays), and
  // the one under the pointer (previewed while hovering).
  const [picked, setPicked] = useState<number | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const head = (extra?: React.ReactNode) => (
    <div className="cal-gc-head">
      <span className={`cal-gc-dow${isToday ? ' is-today' : ''}`}>{(isToday ? t('calendar.today') : dow).toUpperCase()}</span>
      <span className="cal-gc-date">{dateLabel}</span>
      <span className="cal-gc-spacer" />
      {extra}
    </div>
  );

  const workouts = items.filter(i => i.kind === 'workout');
  const notes = workouts.filter(i => i.day.workout?.placeholder);
  const withVideos = workouts.filter(i => !i.day.workout?.placeholder);
  const paused = items.filter(i => i.kind === 'frozen');

  // Nothing to do: one quiet card (rest, frozen, or a lone note like swimming).
  if (workouts.length === 0) {
    const note = notes[0]?.day.workout;
    const item = items[0];
    const frozen = item.kind === 'frozen';
    const easy = Boolean(item.day.breakDay);
    return (
      <div className={`cal-gc is-rest${isToday ? ' is-today' : ''}`} data-date={date} onClick={onDetails}>
        <div className="cal-gc-body">
          {head()}
          {note ? (
            <NoteBlock className="cal-gc-rest" text={note.name} done={Boolean(note.isCompleted)} minutes={note.minutes} kind={note.kind} activity={note.activity} size={24} />
          ) : (
            <div className={`cal-gc-rest${easy ? ' is-easy' : frozen ? ' is-frozen' : ''}`}>
              {frozen ? <PausedIcon reason={item.day.frozen} size={24} /> : <Moon size={24} />}
              {t(frozen ? pausedLabelKey(item.day.frozen) : 'calendar.rest_day')}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Every video on the day, plan by plan, in order.
  const rows: Row[] = withVideos.flatMap(item => {
    const s = workoutState(item.plan, item.day, today);
    return s.videos.map((video, i) => ({ plan: item.plan, workoutId: s.workout.id, video, title: s.titles[i] || video.filename }));
  });
  const nextIndex = Math.max(0, rows.findIndex(r => !r.video.isCompleted));
  const focus = hovered ?? picked;
  const shownPic = focus !== null ? rows[focus] : null;
  const next = rows[picked ?? nextIndex];
  const allDone = workouts.every(i => i.day.workout?.isCompleted);
  const started = rows.some(r => r.video.isCompleted);
  // Everything on the day in its order: videos (by their place in `rows`),
  // activities and placeholders.
  const rowStart = new Map<string, number>();
  let rowAt = 0;
  for (const item of withVideos) { rowStart.set(item.plan.planId, rowAt); rowAt += item.day.workout?.videos.length || 0; }
  type Line = { kind: 'video'; row: number } | { kind: 'text'; item: Item; it: ScheduleTextItem };
  const lines: Line[] = workouts.flatMap(item => itemsOf(item.day.workout).flatMap((it): Line[] => it.type === 'video'
    ? (rows[(rowStart.get(item.plan.planId) ?? 0) + it.videoIndex] ? [{ kind: 'video', row: (rowStart.get(item.plan.planId) ?? 0) + it.videoIndex }] : [])
    : [{ kind: 'text', item, it }]));
  const texts = lines.filter((l): l is Extract<Line, { kind: 'text' }> => l.kind === 'text');
  const minutes = Math.round((rows.reduce((s, r) => s + (r.video.duration || 0), 0) + texts.reduce((s, l) => s + (l.it.minutes || 0) * 60, 0)) / 60);
  const pics = rows.filter(r => r.video.thumbnail).slice(0, 4);
  const shownLines = lines.slice(0, MAX_ROWS);
  const more = lines.length - shownLines.length;

  return (
    <div className={`cal-gc${isToday ? ' is-today' : ''}${allDone ? ' is-done' : ''}`} data-date={date} onClick={onDetails}>
      <div className="cal-gc-media">
        <div className={`cal-gc-collage is-${Math.max(pics.length, 1)}${shownPic ? ' is-hidden' : ''}`}>
          {pics.length
            ? pics.map((r, i) => <img key={i} src={`/thumbnails/${r.video.thumbnail}`} alt="" loading="lazy" />)
            : <span className="cal-gc-noimg cal-gc-noteart">{texts[0] ? <NoteIcon kind={texts[0].it.type} activity={texts[0].it.activity} text={texts[0].it.text} size={34} /> : null}</span>}
        </div>
        {/* The picked or hovered video, big, fading in over the collage. */}
        {shownPic && (
          shownPic.video.thumbnail
            ? <img key={`${shownPic.workoutId}:${shownPic.video.id}:${focus}`} className="cal-gc-focus" src={`/thumbnails/${shownPic.video.thumbnail}`} alt="" />
            : <span key={`none:${focus}`} className="cal-gc-focus cal-gc-noimg" />
        )}
        {minutes > 0 && <span className="cal-gc-dur">{minutes} {t('calendar.duration_min')}</span>}
        {allDone && <span className="cal-gc-donemark"><Check size={18} strokeWidth={3} /></span>}
      </div>
      <div className="cal-gc-body">
        {head()}

        {paused.map(item => {
          const easy = Boolean(item.day.breakDay);
          return (
            <div key={`${item.plan.planId}:p`} className={`cal-wd-pause${easy ? ' is-easy' : ''}`}>
              <PausedIcon reason={item.day.frozen} size={14} />
              <span>{t('easy.paused_line', { plan: item.plan.planName, why: t(pausedLabelKey(item.day.frozen)) })}</span>
            </div>
          );
        })}

        <ul className="cal-gc-list">
          {shownLines.map((line, n) => {
            if (line.kind === 'text') {
              const { it, item } = line;
              return (
                <li key={`${item.plan.planId}:${it.key}:${n}`}>
                  <button type="button" className={`cal-gc-row is-note${it.isCompleted ? ' is-done' : ''}`}
                    title={t(it.isCompleted ? 'calendar.note_undo' : 'calendar.note_mark_done')}
                    onClick={e => { e.stopPropagation(); void onToggleNote?.(item.day.workout!.id, it.part ?? undefined); }}>
                    <NoteIcon kind={it.type} activity={it.activity} text={it.text} size={14} />
                    <span className="cal-gc-row-title">{it.text}</span>
                    {it.isCompleted
                      ? <Check size={14} strokeWidth={3} className="cal-gc-row-check" />
                      : it.minutes ? <span className="cal-gc-row-dur">{t('calendar.note_minutes', { count: it.minutes })}</span> : null}
                  </button>
                </li>
              );
            }
            const i = line.row;
            const r = rows[i];
            return (
              <li key={`${r.workoutId}:${r.video.id}:${i}`}>
                <button
                  type="button"
                  className={`cal-gc-row${r.video.isCompleted ? ' is-done' : ''}${picked === i ? ' is-picked' : ''}`}
                  aria-pressed={picked === i}
                  onMouseEnter={() => setHovered(i)}
                  onMouseLeave={() => setHovered(null)}
                  // First tap shows it (picture and button); tapping it again plays it.
                  onClick={e => { e.stopPropagation(); if (picked === i) onOpen(r.video.id, r.workoutId); else setPicked(i); }}
                >
                  {r.plan.slot === 'break'
                    ? <Leaf size={12} className="cal-gc-row-leaf" aria-label={t('easy.slot')} />
                    : <span className={`cal-dot cal-dot--${r.plan.slot}`} title={t(calendarSlotKey(r.plan.slot))} />}
                  <Marquee className="cal-gc-row-title" text={r.title} active={hovered === i || picked === i} />
                  {r.video.isCompleted
                    ? <Check size={14} strokeWidth={3} className="cal-gc-row-check" />
                    : r.video.duration ? <span className="cal-gc-row-dur">{formatDuration(r.video.duration)}</span> : null}
                </button>
              </li>
            );
          })}
          {more > 0 && <li className="cal-gc-more">{t('calendar.more_on_day', { count: more })}</li>}
        </ul>

        <div className="cal-entry-spacer" />
        {next && (
          <button
            type="button"
            className={`cal-gc-btn${allDone ? ' is-done' : isToday ? ' is-today' : ''}`}
            onClick={e => { e.stopPropagation(); onOpen(next.video.id, next.workoutId); }}
          >
            {allDone && picked === null ? <Check size={14} /> : <Play size={14} />}
            {picked !== null
              ? t(next?.video.isCompleted ? 'calendar.watch_again' : 'calendar.play_this')
              : allDone ? t('calendar.done_plain') : started ? t('calendar.continue_plain') : t('calendar.start_workout_plain')}
          </button>
        )}
      </div>
    </div>
  );
}
