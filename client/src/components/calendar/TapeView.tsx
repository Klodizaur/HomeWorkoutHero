import { ReactElement, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronLeft, ChevronRight, CircleAlert, Clock, LayoutGrid, List, Moon, Play, Snowflake, Sun } from 'lucide-react';
import { useMetaLabels } from '../../lib/labels';
import { profileStore } from '../../lib/profileStorage';
import { useIsMobile } from '../../lib/useIsMobile';
import { TagRow } from '../library/LibraryCards';
import { PlanSchedule, ScheduleDay, ScheduleVideo, nextWorkoutAfter, parseDay, scheduleVideoTags, unionDates, workoutState, itemsOf, textItemsOf } from './calendarModel';
import { NoteEntry } from './NoteDay';
import { calendarSlotKey } from '../../lib/takeItEasy';
import PausedIcon from '../PausedIcon';
import { useRowArrows } from '../home/useRowArrows';
import { pausedLabelKey } from '../../lib/freeze';

interface Props {
  plans: PlanSchedule[];
  selectedDate: string;
  onSelect: (date: string) => void;
  today: string;
  onOpen: (videoId: string, workoutId: string) => void;
  onUnfreeze: (planId: string, date: string) => void;
  /** `${planId}:${date}` of the day being unfrozen, so only its button disables. */
  busyKey: string | null;
  /** Marks a note (placeholder) day done or not, then refreshes. */
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
}

type VideosView = 'list' | 'cards';
const VIDEOS_VIEW_KEY = 'calendarDayVideos';

const planTag = (slot: 'main' | 'extra' | 'break') => slot;

/**
 * The tape: a strip of day pills grouped into week bands, and beneath it the
 * open day — one card per plan that has something on it, with a list of its videos
 * when there are several.
 */
export default function TapeView({ plans, selectedDate, onSelect, today, onOpen, onUnfreeze, busyKey , onToggleNote }: Props) {
  const { t, i18n } = useTranslation();
  const isMobile = useIsMobile();
  const scrollerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  // How a day's videos are listed: one choice for every plan and day, kept per profile.
  const [videosView, setVideosView] = useState<VideosView>(() => (profileStore.get(VIDEOS_VIEW_KEY) === 'cards' ? 'cards' : 'list'));
  const changeVideosView = (next: VideosView) => {
    setVideosView(next);
    profileStore.set(VIDEOS_VIEW_KEY, next);
  };

  const dates = useMemo(() => unionDates(plans), [plans]);
  const byPlan = useMemo(
    () => plans.map(plan => ({ plan, days: new Map(plan.schedule.map(d => [d.date, d])) })),
    [plans]
  );

  // Grouped into 7-day blocks counted from the first day shown — the plan's own
  // start date, not the calendar week — so "Week 1" is the plan's first week.
  const weeks = useMemo(() => {
    const out: string[][] = [];
    dates.forEach((date, i) => {
      const w = Math.floor(i / 7);
      (out[w] ||= []).push(date);
    });
    return out;
  }, [dates]);

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    // Only when the day changes — not on every render, which would fight the
    // user's own scrolling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedDate]);

  const scrollBy = (dir: 1 | -1) => scrollerRef.current?.scrollBy({ left: dir * 420, behavior: 'smooth' });

  const fmt = (date: string, options: Intl.DateTimeFormatOptions) =>
    parseDay(date).toLocaleDateString(i18n.language, options);

  /**
   * At most three small marks under a day, however many plans run on it:
   * duplicates merge (a paused plan and its lighter workout are one leaf),
   * and anything past three becomes "+".
   */
  const dayMarks = (date: string, selected: boolean) => {
    type Mark = 'easy' | 'main' | 'extra' | 'frozen' | 'done';
    const pending = new Set<Mark>();
    const info = new Set<Mark>();
    let done = 0;
    let breakReason: string | null = 'easy';
    for (const { plan, days } of byPlan) {
      const day = days.get(date);
      if (!day) continue;
      if (day.frozen) { info.add(day.breakDay ? 'easy' : 'frozen'); if (day.breakDay) breakReason = day.frozen; }
      else if (day.isWorkoutDay && day.workout) {
        if (day.workout.isCompleted) done++;
        else pending.add(plan.slot === 'break' ? 'easy' : plan.slot);
      }
    }
    // Everything on the day done: one tick says it all.
    const found = pending.size === 0 && done > 0
      ? new Set<Mark>(['done'])
      : new Set<Mark>([...pending, ...info, ...(done > 0 ? ['done' as Mark] : [])]);
    const list = (['easy', 'main', 'extra', 'frozen', 'done'] as Mark[]).filter(m => found.has(m));
    const shown = list.length > 3 ? list.slice(0, 2) : list;
    const sel = selected ? ' is-sel' : '';
    const marks: ReactElement[] = shown.map(m =>
      m === 'easy' ? <span key={m} className={`cal-mark cal-mark--easy${sel}`}><PausedIcon reason={breakReason} size={12} /></span>
      : m === 'frozen' ? <Snowflake key={m} size={12} className={`cal-mark cal-mark--frozen${sel}`} />
      : m === 'done' ? <Check key={m} size={12} strokeWidth={3} className={`cal-mark cal-mark--done${sel}`} />
      : <span key={m} className={`cal-dot cal-dot--${m}`} />
    );
    if (list.length > 3) marks.push(<span key="more" className={`cal-mark-more${sel}`}>+</span>);
    return marks;
  };

  return (
    <div className="cal-tape">
      <div className="cal-strip rx-card">
        <div className="cal-strip-head">
          <div className="cal-strip-month">{fmt(selectedDate, { month: 'long', year: 'numeric' })}</div>
          <button type="button" className="cal-mini-btn" onClick={() => onSelect(today)}>{t('calendar.today')}</button>
          {!isMobile && (
            <>
              <button type="button" className="cal-mini-icon" aria-label={t('calendar.scroll_back')} onClick={() => scrollBy(-1)}>
                <ChevronLeft size={17} />
              </button>
              <button type="button" className="cal-mini-icon" aria-label={t('calendar.scroll_forward')} onClick={() => scrollBy(1)}>
                <ChevronRight size={17} />
              </button>
            </>
          )}
        </div>

        <div className="cal-scroller" ref={scrollerRef} role="tablist" aria-label={t('calendar.day')}>
          {weeks.map((week, w) => (
            <div key={w} className={`cal-week${w % 2 ? ' is-even' : ''}`}>
              <div className="cal-week-label">{t('calendar.week_label', { number: w + 1 })}</div>
              <div className="cal-week-days">
                {week.map(date => {
                  const selected = date === selectedDate;
                  return (
                    <button
                      key={date}
                      ref={selected ? selectedRef : undefined}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={`cal-pill${selected ? ' is-sel' : ''}${date === today ? ' is-today' : ''}${date < today ? ' is-past' : ''}`}
                      onClick={() => onSelect(date)}
                      title={fmt(date, { weekday: 'long', month: 'short', day: 'numeric' })}
                    >
                      <span className="cal-pill-dow">{fmt(date, { weekday: 'narrow' })}</span>
                      <span className="cal-pill-num">{parseDay(date).getDate()}</span>
                      <span className="cal-pill-marks">{dayMarks(date, selected)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="cal-sel">
        <span className="cal-sel-dow">
          {fmt(selectedDate, { weekday: 'long' }).toUpperCase()}
          {selectedDate === today && ` · ${t('calendar.today').toUpperCase()}`}
        </span>
        <span className="cal-sel-date">{fmt(selectedDate, { day: 'numeric', month: 'long' })}</span>
      </div>

      <div className="cal-entries">
        {byPlan.map(({ plan, days }) => {
          const day = days.get(selectedDate);
          if (!day) return null;
          const key = `${plan.planId}:${selectedDate}`;

          if (day.frozen || !day.isWorkoutDay) {
            const next = nextWorkoutAfter(plan, selectedDate);
            return (
              <RestEntry
                key={key}
                plan={plan}
                frozen={Boolean(day.frozen)}
                easy={Boolean(day.breakDay)}
                reason={day.frozen}
                note={next
                  ? t(day.frozen ? 'calendar.workouts_continue' : 'calendar.next_workout', {
                      date: fmt(next, { weekday: 'long', day: 'numeric', month: 'short' }),
                    })
                  : ''}
                busy={busyKey === key}
                onUnfreeze={() => onUnfreeze(plan.planId, selectedDate)}
              />
            );
          }

          if (day.workout?.placeholder) {
            const w = day.workout;
            return (
              <div key={key} className="cal-entry cal-entry--rest rx-card cal-entry--note">
                <PlanLine plan={plan} />
                {itemsOf(w).map(it => it.type === 'video' ? null : (
                  <NoteEntry key={it.key} text={it.text} done={it.isCompleted} minutes={it.minutes} kind={it.type} activity={it.activity} iconSize={22}
                    onToggle={onToggleNote ? () => onToggleNote(w.id, it.part ?? undefined) : undefined} />
                ))}
              </div>
            );
          }

          return (
            <WorkoutEntry
              key={key}
              plan={plan}
              day={day}
              today={today}
              onOpen={onOpen}
              onToggleNote={onToggleNote}
              videosView={videosView}
              onVideosView={changeVideosView}
            />
          );
        })}

        {byPlan.every(({ days }) => !days.has(selectedDate)) && (
          <div className="cal-none">{t('calendar.no_workouts_day')}</div>
        )}

        {/* Swap days lives in the pill above the calendar, which follows the open day. */}
      </div>
    </div>
  );
}

function PlanLine({ plan, suffix }: { plan: PlanSchedule; suffix?: string }) {
  const { t } = useTranslation();
  return (
    <div className="cal-planline">
      <span className={`rx-badge rx-badge--${planTag(plan.slot)}`}>{t(calendarSlotKey(plan.slot))}</span>
      <span className="cal-planline-name">{plan.planName}{suffix ? ` · ${suffix}` : ''}</span>
    </div>
  );
}

function RestEntry({ plan, frozen, easy = false, reason = null, note, busy, onUnfreeze }: {
  plan: PlanSchedule; frozen: boolean; easy?: boolean; reason?: string | null; note: string; busy: boolean; onUnfreeze: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="cal-entry cal-entry--rest rx-card">
      <div className={`cal-rest-icon${easy ? ' is-easy' : frozen ? ' is-frozen' : ''}`}>{frozen ? <PausedIcon reason={reason} size={22} /> : <Moon size={22} />}</div>
      <div className="cal-rest-text">
        <PlanLine plan={plan} />
        <div className="cal-rest-title">{t(frozen ? pausedLabelKey(reason) : 'calendar.rest_day')}</div>
        {note && <div className="cal-rest-note">{note}</div>}
      </div>
      {/* A Take it easy day ends from Home's banner, for the whole break at once. */}
      {frozen && !easy && (
        <button type="button" className="cal-ghost-btn" disabled={busy} onClick={onUnfreeze}>
          {t('calendar.unfreeze_button')}
        </button>
      )}
    </div>
  );
}

function WorkoutEntry({ plan, day, today, onOpen, onToggleNote, videosView, onVideosView }: {
  plan: PlanSchedule; day: ScheduleDay; today: string;
  onOpen: (videoId: string, workoutId: string) => void;
  onToggleNote?: (workoutId: string, part?: string) => Promise<unknown> | void;
  videosView: VideosView;
  onVideosView: (view: VideosView) => void;
}) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const s = workoutState(plan, day, today);
  const { workout, videos, titles, done, multi, isToday, isPast, daysAway } = s;

  // Opens on the first part still to do; the arrows browse the rest. The title,
  // tags, length and button all follow the part on screen.
  const [part, setPart] = useState(s.current);
  const index = Math.min(part, Math.max(videos.length - 1, 0));
  const video = videos[index];
  const step = (delta: number) => setPart((index + delta + videos.length) % videos.length);

  const partMin = video?.duration ? Math.round(video.duration / 60) : null;
  const shownMin = multi ? partMin : s.totalMin;
  const durLabel = shownMin ? `${shownMin} ${t('calendar.duration_min')}` : '';

  const status = done
    ? { label: t('calendar.done'), Icon: Check, tone: 'done' }
    : isToday
      ? { label: t('calendar.today'), Icon: Sun, tone: 'today' }
      : isPast
        ? { label: t('calendar.missed'), Icon: CircleAlert, tone: 'past' }
        : { label: daysAway === 1 ? t('calendar.tomorrow') : t('calendar.in_days', { count: daysAway }), Icon: Clock, tone: 'future' };

  const tags = video ? scheduleVideoTags(video, labels) : [];
  const partDone = Boolean(video?.isCompleted);
  const buttonLabel = partDone
    ? (multi ? t('calendar.review_part_plain', { index: index + 1 }) : t('calendar.review_workout_plain'))
    : multi
      ? t('calendar.play_part_plain', { index: index + 1 })
      : t('calendar.start_workout_plain');

  return (
    <>
    <div className="cal-entry rx-card">
      <div className="cal-entry-media">
        {video?.thumbnail
          ? <img src={`/thumbnails/${video.thumbnail}`} alt="" />
          : <div className="cal-entry-noimg">{t('calendar.no_preview')}</div>}
        <span className={`cal-status cal-status--${status.tone}`}>
          <status.Icon size={13} />
          {status.label}
        </span>
        {durLabel && <span className="cal-entry-dur">{durLabel}</span>}

        {multi && (
          // One control, not three scattered pieces: the arrows flank the label.
          <div className="cal-entry-switch">
            <button type="button" aria-label={t('calendar.prev_part')} onClick={() => step(-1)}>
              <ChevronLeft size={16} />
            </button>
            <span>{t('calendar.part_of', { index: index + 1, total: videos.length })}</span>
            <button type="button" aria-label={t('calendar.next_part')} onClick={() => step(1)}>
              <ChevronRight size={16} />
            </button>
          </div>
        )}
      </div>

      <div className="cal-entry-body">
        <PlanLine plan={plan} suffix={`${s.position}/${s.total}`} />
        <div className="cal-entry-title">{titles[index] || workout.name}</div>

        <TagRow tags={tags} rows={2} />
        {/* The day's activities and placeholders, each ticked on its own. */}
        {textItemsOf(workout).map(it => (
          <NoteEntry key={it.key} text={it.text} done={it.isCompleted} minutes={it.minutes} kind={it.type} activity={it.activity}
            onToggle={onToggleNote ? () => onToggleNote(workout.id, it.part ?? undefined) : undefined} />
        ))}

        <div className="cal-entry-spacer" />
        {video ? (
          <div className="cal-entry-actions">
            <button
              type="button"
              className={`cal-play${partDone ? ' is-done' : isToday ? ' is-today' : ''}`}
              onClick={() => onOpen(video.id, workout.id)}
            >
              {partDone ? <Check size={16} /> : <Play size={16} />}
              {buttonLabel}
            </button>
          </div>
        ) : (
          <div className="cal-rest-note">{t('calendar.no_video_matched')}</div>
        )}
      </div>
    </div>
    {multi && (
      <DayVideos videos={videos} titles={titles} totalMin={s.totalMin} shown={index} view={videosView} onView={onVideosView} onPlay={id => onOpen(id, workout.id)} />
    )}
    </>
  );
}

/**
 * Every video of a day with several, in order, under its card. Each one plays from here.
 * As cards they're one row that scrolls sideways, and it follows the part shown above.
 */
function DayVideos({ videos, titles, totalMin, shown, view, onView, onPlay }: {
  videos: ScheduleVideo[]; titles: string[]; totalMin: number | null;
  /** The part the card above is showing. */
  shown: number;
  view: VideosView;
  onView: (view: VideosView) => void;
  onPlay: (videoId: string) => void;
}) {
  const { t } = useTranslation();
  const row = useRef<HTMLOListElement>(null);
  const { arrows, measure } = useRowArrows(row, 'cal-vids-nav');

  // Only the row moves: scrollIntoView would pull the page along.
  useEffect(() => {
    const el = row.current, card = el?.children[shown] as HTMLElement | undefined;
    if (!el || !card || view !== 'cards') return;
    const box = el.getBoundingClientRect(), at = card.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(el).paddingLeft) || 0;
    const by = at.left < box.left + pad ? at.left - box.left - pad : at.right > box.right - pad ? at.right - box.right + pad : 0;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (by) el.scrollBy({ left: by, behavior: still ? 'auto' : 'smooth' });
  }, [shown, view]);

  return (
    <section className="cal-vids rx-card">
      <div className="cal-vids-head">
        <h3>{t('calendar.day_videos')}</h3>
        <span>{t('dashboard.album_videos', { count: videos.length })}{totalMin ? ` · ${totalMin} ${t('calendar.duration_min')}` : ''}</span>
        {arrows}
        <div className="rx-seg rx-seg--icons" role="group" aria-label={t('calendar.day_videos')}>
          {(['cards', 'list'] as const).map(v => (
            <button key={v} type="button" className={view === v ? 'is-on' : ''} aria-pressed={view === v} aria-label={t(`calendar.videos_${v}`)} title={t(`calendar.videos_${v}`)} onClick={() => onView(v)}>
              {v === 'cards' ? <LayoutGrid size={16} /> : <List size={16} />}
            </button>
          ))}
        </div>
      </div>
      <ol ref={row} className={view === 'cards' ? 'is-cards' : ''} onScroll={measure}>
        {videos.map((v, i) => (
          <li key={v.id + i}>
            <button type="button" className={`cal-vid${i === shown ? ' is-shown' : ''}${v.isCompleted ? ' is-done' : ''}`} onClick={() => onPlay(v.id)}>
              <span className="cal-vid-n">{i + 1}</span>
              <span className="cal-vid-thumb">
                {v.thumbnail && <img src={`/thumbnails/${v.thumbnail}`} alt="" loading="lazy" />}
                <i><Play size={16} /></i>
                {v.isCompleted && <span className="cal-vid-done" role="img" aria-label={t('calendar.done')}><Check size={12} strokeWidth={3} /></span>}
              </span>
              <span className="cal-vid-text">
                <span className="cal-vid-title">{titles[i]}</span>
                {v.duration ? <span className="cal-vid-dur">{Math.round(v.duration / 60)} {t('calendar.duration_min')}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
