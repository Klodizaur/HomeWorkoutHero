import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Info, Leaf, Moon, Play, Snowflake } from 'lucide-react';
import { formatDuration } from '../../lib/videoTags';
import { PlanSchedule, ScheduleDay, WorkoutState, parseDay, unionDates, workoutState } from './calendarModel';
import { NoteBlock } from './NoteDay';
import { calendarSlotKey } from '../../lib/takeItEasy';

interface Props {
  plans: PlanSchedule[];
  today: string;
  onOpen: (videoId: string, workoutId: string) => void;
  onDetails: (date: string) => void;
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
export default function WeekView({ plans, today, onOpen, onDetails }: Props) {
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
    return all.filter((item, i, arr) => arr.findIndex(o => o.kind === item.kind) === i);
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
                <DayCard key={cell.date} date={cell.date} items={cell.items} today={today} onOpen={onOpen} onDetails={onDetails} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function DayCard({ date, items, today, onOpen, onDetails }: {
  date: string; items: Item[]; today: string;
  onOpen: (videoId: string, workoutId: string) => void; onDetails: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const isToday = date === today;
  const day = parseDay(date);
  // A note day has nothing to play either, so it reads as a quiet card like rest.
  const workoutItems = items.filter(i => i.kind === 'workout' && !i.day.workout?.placeholder);
  const hasW = workoutItems.length > 0;
  const allDone = hasW && workoutItems.every(i => i.day.workout?.isCompleted);
  const dow = day.toLocaleDateString(i18n.language, { weekday: 'short' });
  const month = day.toLocaleDateString(i18n.language, { month: 'short' });

  // The day's totals, across every plan running on it.
  const videoCount = workoutItems.reduce((n, i) => n + (i.day.workout?.videos.length || 0), 0);
  const seconds = workoutItems.flatMap(i => i.day.workout?.videos || []).reduce((sum, v) => sum + (v.duration || 0), 0);

  // A date no plan reaches (between one plan ending and the next starting) has nothing to open.
  const empty = items.length === 0;
  const cls = `cal-wd${hasW ? '' : ' is-quiet'}${empty ? ' is-empty' : ''}${allDone ? ' is-done' : ''}${isToday ? ' is-today' : ''}`;

  return (
    <div className={cls} onClick={hasW || empty ? undefined : () => onDetails(date)}>
      <div className="cal-wd-head">
        <span className="cal-wd-num">{day.getDate()}</span>
        <span className="cal-wd-date">
          <span className={`cal-wd-dow${isToday ? ' is-today' : ''}`}>{(isToday ? t('calendar.today') : dow).toUpperCase()}</span>
          <span className="cal-wd-month">{month}</span>
        </span>
        {hasW && (
          <span className="cal-wd-sum">
            {t('calendar.n_videos', { count: videoCount })}
            {seconds > 0 && <b>{Math.round(seconds / 60)} {t('calendar.duration_min')}</b>}
          </span>
        )}
        {hasW && (
          <button type="button" className="cal-info" title={t('calendar.details')} aria-label={t('calendar.details')} onClick={e => { e.stopPropagation(); onDetails(date); }}>
            <Info size={15} />
          </button>
        )}
      </div>

      {items.map(item => {
        if (item.kind === 'workout' && item.day.workout?.placeholder) {
          return (
            <NoteBlock
              key={`${item.plan.planId}:n`}
              className="cal-rest cal-wd-note"
              text={item.day.workout.name}
              done={Boolean(item.day.workout.isCompleted)}
              minutes={item.day.workout.minutes}
              kind={item.day.workout.kind}
              size={18}
            />
          );
        }
        if (item.kind !== 'workout') {
          const frozen = item.kind === 'frozen';
          const easy = item.day.frozen === 'easy';
          return (
            <div key={`${item.plan.planId}:r`} className={`cal-rest cal-wd-rest${easy ? ' is-easy' : frozen ? ' is-frozen' : ''}`}>
              {easy ? <Leaf size={18} /> : frozen ? <Snowflake size={18} /> : <Moon size={18} />}
              {t(easy ? 'easy.frozen_day' : frozen ? 'calendar.frozen' : 'calendar.rest_day')}
            </div>
          );
        }
        return <WorkoutList key={item.plan.planId} item={item} today={today} showPlan={items.length > 1 || item.plan.slot === 'extra'} onOpen={onOpen} />;
      })}
    </div>
  );
}

/** One plan's workout for the day: every video, each one tap from playing. */
function WorkoutList({ item, today, showPlan, onOpen }: {
  item: Item; today: string; showPlan: boolean;
  onOpen: (videoId: string, workoutId: string) => void;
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
        {s.videos.map((video, i) => (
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
        ))}
      </ul>
    </div>
  );
}
