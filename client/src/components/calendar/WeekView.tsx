import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Info, Moon, Play } from 'lucide-react';
import { formatDuration } from '../../lib/videoTags';
import { PlanSchedule, ScheduleDay, WorkoutState, itemsOf, parseDay, textItemsOf, unionDates, workoutState } from './calendarModel';
import { NoteBlock, NoteIcon } from './NoteDay';
import { calendarSlotKey } from '../../lib/takeItEasy';
import PausedIcon from '../PausedIcon';
import { pausedLabelKey } from '../../lib/freeze';

interface Props {
  plans: PlanSchedule[];
  today: string;
  onOpen: (videoId: string, workoutId: string) => void;
  onDetails: (date: string) => void;
  /** Ticks a day's activity alongside its videos (with the activity part). */
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}

interface Item {
  plan: PlanSchedule;
  day: ScheduleDay;
  kind: 'workout' | 'rest' | 'frozen';
}

/**
 * Weeks as bands of day cards: three across on a desktop, one on a phone. A
 * workout day lists every one of its videos (tap one to play it), so a day with
 * three parts shows all three at once instead of stepping through them. Rest,
 * frozen and note days are quiet dashed cards; the ⓘ, or tapping one of those,
 * opens the day's details.
 */
export default function WeekView({ plans, today, onOpen, onDetails, onToggleNote }: Props) {
  const { t, i18n } = useTranslation();

  const dates = useMemo(() => unionDates(plans), [plans]);
  const lookups = useMemo(() => plans.map(plan => ({ plan, days: new Map(plan.schedule.map(d => [d.date, d])) })), [plans]);

  const weeks = useMemo(() => {
    const out: string[][] = [];
    dates.forEach((date, i) => { (out[Math.floor(i / 7)] ||= []).push(date); });
    return out;
  }, [dates]);

  const fmt = (date: string, options: Intl.DateTimeFormatOptions) => parseDay(date).toLocaleDateString(i18n.language, options);

  /** What a day shows: its workouts if it has any, otherwise a single rest or frozen note. */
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
        const cells = week.map(date => ({ date, items: itemsFor(date) }));
        const workouts = cells.flatMap(c => c.items.filter(i => i.kind === 'workout'));
        const doneCount = workouts.filter(i => i.day.workout?.isCompleted).length;

        return (
          <section key={w} className={`cal-wk${w % 2 ? ' is-even' : ''}`}>
            <div className="cal-wk-head">
              <span className="cal-wk-label">{t('calendar.week_label', { number: w + 1 })}</span>
              <span className="cal-wk-range">
                {fmt(week[0], { day: 'numeric', month: 'short' })} – {fmt(week[week.length - 1], { day: 'numeric', month: 'short' })}
              </span>
              <span className="cal-wk-progress">{t('calendar.week_progress', { done: doneCount, total: workouts.length })}</span>
            </div>
            <div className="cal-wd-grid">
              {cells.map(cell => (
                <DayCard key={cell.date} date={cell.date} items={cell.items} today={today} onOpen={onOpen} onDetails={onDetails} onToggleNote={onToggleNote} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DayCard({ date, items, today, onOpen, onDetails, onToggleNote }: {
  date: string; items: Item[]; today: string;
  onOpen: (videoId: string, workoutId: string) => void; onDetails: (date: string) => void;
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}) {
  const { t, i18n } = useTranslation();
  const isToday = date === today;
  const day = parseDay(date);
  const videoItems = items.filter(i => i.kind === 'workout' && !i.day.workout?.placeholder);
  const noteItems = items.filter(i => i.kind === 'workout' && i.day.workout?.placeholder);
  const pausedItems = items.filter(i => i.kind === 'frozen');
  const hasW = videoItems.length > 0;
  // An activity (swimming) looks the same on a day of its own as next to
  // videos: a row with its icon and minutes.
  const loneNote = false;
  const active = hasW || noteItems.length > 0;
  const activeItems = items.filter(i => i.kind === 'workout');
  const allDone = activeItems.length > 0 && activeItems.every(i => i.day.workout?.isCompleted);
  const dow = day.toLocaleDateString(i18n.language, { weekday: 'short' });
  const month = day.toLocaleDateString(i18n.language, { month: 'short' });

  // The day's totals, across every plan running on it (an activity's minutes too).
  const videoCount = videoItems.reduce((n, i) => n + (i.day.workout?.videos.length || 0), 0);
  const seconds = videoItems.flatMap(i => i.day.workout?.videos || []).reduce((sum, v) => sum + (v.duration || 0), 0)
    + activeWorkouts(items).flatMap(i => textItemsOf(i.day.workout)).reduce((sum, it) => sum + (it.minutes || 0) * 60, 0);
  // Plan labels only when there's more than one thing on the day, or it isn't the main plan.
  const showPlan = (item: Item) => activeItems.length > 1 || pausedItems.length > 0 || item.plan.slot !== 'main';

  // A date no plan reaches (between one plan ending and the next starting) has nothing to open.
  const empty = items.length === 0;
  const cls = `cal-wd${active ? '' : ' is-quiet'}${empty ? ' is-empty' : ''}${allDone && active ? ' is-done' : ''}${isToday ? ' is-today' : ''}`;

  return (
    <div className={cls} data-date={date} onClick={active || empty ? undefined : () => onDetails(date)}>
      <div className="cal-wd-head">
        <span className="cal-wd-num">{day.getDate()}</span>
        <span className="cal-wd-date">
          <span className={`cal-wd-dow${isToday ? ' is-today' : ''}`}>{(isToday ? t('calendar.today') : dow).toUpperCase()}</span>
          <span className="cal-wd-month">{month}</span>
        </span>
        {active && (
          <span className="cal-wd-sum">
            {videoCount > 0 && t('calendar.n_videos', { count: videoCount })}
            {seconds > 0 && <b>{Math.round(seconds / 60)} {t('calendar.duration_min')}</b>}
          </span>
        )}
        {active && (
          <button type="button" className="cal-info" title={t('calendar.details')} aria-label={t('calendar.details')} onClick={e => { e.stopPropagation(); onDetails(date); }}>
            <Info size={15} />
          </button>
        )}
      </div>

      {active ? (
        <>
          {/* A plan paused for the day: one quiet line, not a block in the middle of the workouts. */}
          {pausedItems.map(item => {
            const easy = Boolean(item.day.breakDay);
            return (
              <div key={`${item.plan.planId}:p`} className={`cal-wd-pause${easy ? ' is-easy' : ''}`}>
                <PausedIcon reason={item.day.frozen} size={14} />
                <span>{t('easy.paused_line', { plan: item.plan.planName, why: t(pausedLabelKey(item.day.frozen)) })}</span>
              </div>
            );
          })}
          {activeItems.map(item => (
            <WorkoutList key={item.plan.planId} item={item} today={today} showPlan={showPlan(item)} onOpen={onOpen} onToggleNote={onToggleNote} />
          ))}
        </>
      ) : loneNote ? (
        <NoteBlock
          className="cal-rest cal-wd-note"
          text={noteItems[0].day.workout!.name}
          done={Boolean(noteItems[0].day.workout!.isCompleted)}
          minutes={noteItems[0].day.workout!.minutes}
          kind={noteItems[0].day.workout!.kind}
          activity={noteItems[0].day.workout!.activity}
          size={18}
        />
      ) : items.map(item => {
        const frozen = item.kind === 'frozen';
        const easy = Boolean(item.day.breakDay);
        return (
          <div key={`${item.plan.planId}:r`} className={`cal-rest cal-wd-rest${easy ? ' is-easy' : frozen ? ' is-frozen' : ''}`}>
            {frozen ? <PausedIcon reason={item.day.frozen} size={18} /> : <Moon size={18} />}
            {t(frozen ? pausedLabelKey(item.day.frozen) : 'calendar.rest_day')}
          </div>
        );
      })}
    </div>
  );
}

/** One plan's workout for the day: every video, each one tap from playing. */
function WorkoutList({ item, today, showPlan, onOpen, onToggleNote }: {
  item: Item; today: string; showPlan: boolean;
  onOpen: (videoId: string, workoutId: string) => void;
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}) {
  const { t } = useTranslation();
  const s: WorkoutState = workoutState(item.plan, item.day, today);

  return (
    <div className="cal-wd-workout">
      {showPlan && (
        <div className="cal-wd-plan">
          <span className={`rx-badge rx-badge--${item.plan.slot}`}>{t(calendarSlotKey(item.plan.slot))}</span>
          <span className="cal-wd-plan-name">{item.plan.planName}</span>
        </div>
      )}
      <ul className="cal-wd-videos">
        {itemsOf(s.workout).map((it, n) => {
          if (it.type === 'video') {
            const video = s.videos[it.videoIndex];
            if (!video) return null;
            const i = it.videoIndex;
            return (
              <li key={`${video.id}-${i}`}>
                <button
                  type="button"
                  className={`cal-wd-video${video.isCompleted ? ' is-done' : ''}`}
                  onClick={e => { e.stopPropagation(); onOpen(video.id, s.workout.id); }}
                  title={t('calendar.play')}
                >
                  <span className="cal-wd-thumb">
                    {video.thumbnail ? <img src={`/thumbnails/${video.thumbnail}`} alt="" loading="lazy" /> : null}
                    <span className={`cal-wd-play${video.isCompleted ? ' is-done' : ''}`}>
                      {video.isCompleted ? <Check size={13} strokeWidth={3} /> : <Play size={12} />}
                    </span>
                    {video.duration ? <span className="cal-wd-dur">{formatDuration(video.duration)}</span> : null}
                  </span>
                  <span className="cal-wd-title">{s.titles[i] || video.filename}</span>
                </button>
              </li>
            );
          }
          // An activity or placeholder: a row like the videos, tapped to tick it off.
          return (
            <li key={`${it.key}-${n}`}>
              <button
                type="button"
                className={`cal-wd-video cal-wd-noterow${it.isCompleted ? ' is-done' : ''}`}
                onClick={e => { e.stopPropagation(); void onToggleNote?.(s.workout.id, it.part ?? undefined); }}
                title={t(it.isCompleted ? 'calendar.note_undo' : 'calendar.note_mark_done')}
              >
                <span className="cal-wd-thumb cal-wd-notetile">
                  <NoteIcon kind={it.type === 'activity' ? 'activity' : 'placeholder'} activity={it.activity} text={it.text} size={22} />
                  {it.isCompleted && <span className="cal-wd-play is-done"><Check size={13} strokeWidth={3} /></span>}
                  {it.minutes ? <span className="cal-wd-dur">{t('calendar.note_minutes', { count: it.minutes })}</span> : null}
                </span>
                <span className="cal-wd-title">{it.text}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The plans with something to do on a day. */
const activeWorkouts = (items: Item[]) => items.filter(i => i.kind === 'workout');
