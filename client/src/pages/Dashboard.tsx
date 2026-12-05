import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Play, RotateCcw, ChevronLeft, ChevronRight, Check, Moon, BookOpen, ExternalLink, X, Clock, SlidersHorizontal, Pin, RefreshCw } from 'lucide-react';
import { NoteIcon } from '../components/calendar/NoteDay';
import type { ScheduleItem, ScheduleTextItem } from '../components/calendar/calendarModel';
import { togglePlaceholderDone } from '../components/calendar/NoteDay';
import YouTubeGlyph from '../components/icons/YouTubeGlyph';
import { CompletedBadge } from '../components/library/LibraryCards';
import { useTranslation } from 'react-i18next';
import { albumKeyForVideo, isExternalAlbumKey, toAlbumRouteParam } from '../lib/paths';
import { timeAgo, useToday } from '../lib/dates';
import { inLibrary, Video } from '../types/video';
import { guideUrl } from '../lib/links';
import { notify } from '../lib/notify';
import TakeItEasySheet from '../components/TakeItEasySheet';
import EasyBanner from '../components/EasyBanner';
import HomeSections from '../components/home/HomeSections';
import FreePlansStrip from '../components/plans/FreePlansStrip';
import { DEFAULT_HOME_LAYOUT, HomeLayout, HomeSectionId, HomeSettings, normalizeHomeLayout, UPCOMING_COUNTS } from '../lib/homeLayout';
import PlansWidget from '../components/home/PlansWidget';
import BreakdownWidget from '../components/home/BreakdownWidget';
import { EasyInfo, Slot, slotLabelKey } from '../lib/takeItEasy';
import '../styles/dashboard.css';
import '../styles/take-it-easy.css';
import '../styles/home-sections.css';

/** How many of the newest videos the "Recently added" strip shows. */
const RECENT_COUNT = 8;

interface ScheduleDay {
  date: string;
  isWorkoutDay: boolean;
  workout: {
    id: string;
    name: string;
    /** A text-only day: its name is the note, it has no videos. */
    placeholder?: boolean;
    /** A placeholder's planned length in minutes, when given. */
    minutes?: number | null;
    /** What a text day is: videos still to come, or an activity of its own. */
    kind?: 'placeholder' | 'activity' | null;
    /** Which activity (swimming…), for its icon. */
    activity?: string | null;
    /** The day in order, with its activities and placeholders (see calendarModel). */
    items?: ScheduleItem[];
    videos: {
      id: string;
      filename: string;
      thumbnail?: string;
      isCompleted?: boolean;
    }[];
    isCompleted?: boolean;
    videosCompletedCount: number;
    totalVideosCount: number;
  } | null;
}

interface PlanInfo {
  name: string;
  totalWorkouts: number;
  completedWorkouts: number;
  firstDate: string;
  lastDate: string;
}

/** An upcoming day, marked when it comes from another plan (a Take it easy break). */
type UpcomingDay = ScheduleDay & { slot?: Slot; planName?: string };

/** One active plan's schedule. Two can run at once: a main plan and an extra. */
interface PlanSchedule {
  slot: Slot;
  planId: string;
  planName: string;
  startDate: string;
  schedule: ScheduleDay[];
}

export default function Dashboard() {
  const { t, i18n } = useTranslation();
  const [planSchedules, setPlanSchedules] = useState<PlanSchedule[]>([]);
  // Which active plan the hero is showing. Both plans run at once, so the
  // dashboard shows one at a time and lets you step between them rather than
  // stacking two heroes or silently hiding the second.
  const [planIndex, setPlanIndex] = useState(0);
  const today = useToday();
  // Every album (folder or playlist); Home shows the pinned ones first, then the rest.
  const [allAlbums, setAllAlbums] = useState<{ key: string; title: string; cover?: string | null; count: number; isExternal: boolean }[]>([]);
  const [recentVideos, setRecentVideos] = useState<Video[]>([]);
  const navigate = useNavigate();
  // The guide banner stays hidden until settings say this profile hasn't
  // closed it, so it never flashes up for someone who already has.
  const [showGuide, setShowGuide] = useState(false);
  // Home's layout (order, hidden sections), per profile, and whether it's being arranged.
  const [homeLayout, setHomeLayout] = useState<HomeLayout>(DEFAULT_HOME_LAYOUT);
  const [editingHome, setEditingHome] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => {
        setShowGuide(data?.guide_dismissed === false);
        setHomeLayout(normalizeHomeLayout(data?.home_layout));
      })
      .catch(() => {});
  }, []);

  const saveHomeLayout = (layout: HomeLayout) => {
    setHomeLayout(layout);
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ home_layout: layout }),
    }).catch(() => notify(t('settings.failed_save')));
  };

  const dismissGuide = () => {
    setShowGuide(false);
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ guide_dismissed: true }),
    }).catch(() => {});
    notify(t('dashboard.guide_dismissed'), 'ok');
  };

  // Take it easy: the break running (or coming up), and its sheet.
  const [easy, setEasy] = useState<EasyInfo | null>(null);
  const [easyOpen, setEasyOpen] = useState(false);
  const loadSchedules = () =>
    fetch('/api/schedule')
      .then(res => res.json())
      .then(data => {
        const list: PlanSchedule[] = data.schedules || [];
        // While a break runs, its day leads: the main plan is paused anyway.
        const ordered = data.takeItEasy?.day >= 1
          ? [...list.filter(p => p.slot === 'break'), ...list.filter(p => p.slot !== 'break')]
          : list;
        setPlanSchedules(ordered);
        setEasy(data.takeItEasy ?? null);
        setPlanIndex(i => (i < ordered.length ? (data.takeItEasy?.day >= 1 ? 0 : i) : 0));
      });
  useEffect(() => { loadSchedules(); }, []);

  // A note day (placeholder) has nothing to play, so it's ticked off right here.
  const [noteBusy, setNoteBusy] = useState(false);
  const toggleNoteDay = async (workoutId: string, part?: string) => {
    setNoteBusy(true);
    try { if (await togglePlaceholderDone(workoutId, part)) await loadSchedules(); } finally { setNoteBusy(false); }
  };

  /** Today's activities and placeholders (beyond the one a text day is titled after), each with its own tick. */
  const alsoToday = (skipFirst: boolean) => {
    const w = todaySchedule?.workout;
    const list = (w?.items || []).filter((i): i is ScheduleTextItem => i.type !== 'video').slice(skipFirst ? 1 : 0);
    if (!w || list.length === 0) return null;
    return (
      <ul className="dash-also">
        {list.map(it => (
          <li key={it.key}>
            <button type="button" className={`dash-also-item${it.isCompleted ? ' is-done' : ''}`} disabled={noteBusy}
              onClick={() => toggleNoteDay(w.id, it.part ?? undefined)}
              title={t(it.isCompleted ? 'calendar.note_undo' : 'calendar.note_mark_done')}>
              <span className="dash-also-icon">{it.isCompleted ? <Check size={14} strokeWidth={3} /> : <NoteIcon kind={it.type} activity={it.activity} text={it.text} size={15} />}</span>
              <span className="dash-also-text">{it.text}</span>
              {it.minutes ? <span className="dash-also-min">{t('calendar.note_minutes', { count: it.minutes })}</span> : null}
            </button>
          </li>
        ))}
      </ul>
    );
  };

  const selectedPlan = planSchedules[planIndex] || null;
  const upcomingCount = homeLayout.settings.upcoming.count;
  const pinned = homeLayout.settings.collection.pinned;
  const libraryPreview = useMemo(() => {
    const first = pinned.map(key => allAlbums.find(a => a.key === key)).filter(Boolean) as typeof allAlbums;
    const rest = allAlbums.filter(a => !pinned.includes(a.key));
    return [...first, ...rest].slice(0, Math.max(4, first.length));
  }, [allAlbums, pinned]);

  // Everything the page renders is derived from whichever plan is selected, so
  // stepping to the extra plan moves the hero, the banner and the progress
  // panels together.
  const { todaySchedule, upcomingWorkouts, planInfo } = useMemo(() => {
    const schedule = selectedPlan?.schedule || [];
    if (schedule.length === 0) {
      return { todaySchedule: null as ScheduleDay | null, upcomingWorkouts: [] as UpcomingDay[], planInfo: null as PlanInfo | null };
    }

    const workoutDays = schedule.filter(d => d.isWorkoutDay);
    const info: PlanInfo = {
      name: selectedPlan?.planName || '',
      totalWorkouts: workoutDays.length,
      completedWorkouts: workoutDays.filter(d => d.workout?.isCompleted).length,
      firstDate: schedule[0].date,
      lastDate: schedule[schedule.length - 1].date,
    };

    const todayIndex = schedule.findIndex(d => d.date === today);
    if (todayIndex === -1) {
      return { todaySchedule: null as ScheduleDay | null, upcomingWorkouts: [] as UpcomingDay[], planInfo: info };
    }

    // Next two workouts, skipping rest days. On the main plan, a Take it easy
    // break's days count too: they're what's next while the plan is paused.
    const own: UpcomingDay[] = schedule.slice(todayIndex + 1).filter(d => d.isWorkoutDay);
    // The main plan and its break are one story: whichever of the two is shown,
    // what's next comes from both (the lighter days, then where the plan picks up).
    const partner = selectedPlan?.slot === 'main' ? planSchedules.find(p => p.slot === 'break')
      : selectedPlan?.slot === 'break' ? planSchedules.find(p => p.slot === 'main') : undefined;
    const fromBreak: UpcomingDay[] = partner
      ? partner.schedule.filter(d => d.date > today && d.isWorkoutDay && d.workout).map(d => ({ ...d, slot: partner.slot as Slot, planName: partner.planName }))
      : [];
    return {
      todaySchedule: schedule[todayIndex],
      upcomingWorkouts: [...own, ...fromBreak].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, upcomingCount),
      planInfo: info,
    };
  }, [selectedPlan, today, planSchedules, upcomingCount]);

  useEffect(() => {
    fetch('/api/library/videos')
      .then(r => r.json())
      .then((all: any[]) => {
        const data = (all || []).filter(inLibrary);
        // Newest arrivals first: a file's creation date on disk, or when an
        // imported video was added. Videos without a date sort last.
        setRecentVideos(
          (data || [])
            .filter((v: Video) => v.added_at)
            .sort((a: Video, b: Video) => (b.added_at! < a.added_at! ? -1 : b.added_at! > a.added_at! ? 1 : 0))
            .slice(0, RECENT_COUNT)
        );
        const map = new Map<string, any[]>();
        for (const v of data || []) {
          // Group the way the Library does. Grouping by folder path instead
          // puts every imported video in one bucket, because an imported video
          // has no folder — which is where the bogus "Root" album came from.
          const key = albumKeyForVideo(v);
          const arr = map.get(key) || [];
          arr.push(v);
          map.set(key, arr);
        }
        const albums = Array.from(map.entries())
          // '.' is videos sitting loose in the library folder — not an album
          // anyone made, so it isn't shown as one.
          .filter(([key]) => key !== '.')
          .map(([key, vids]) => ({
            key,
            title: isExternalAlbumKey(key)
              ? (vids[0]?.external_playlist_title || t('library.untitled_playlist'))
              : key,
            cover: vids[0]?.thumbnail_path ? `/thumbnails/${vids[0].thumbnail_path}` : null,
            count: vids.length,
            isExternal: isExternalAlbumKey(key),
          }));
        setAllAlbums(albums);
      }).catch(() => {});
  // `t` is used for the untitled-playlist fallback, so re-run on language change.
  }, [t]);

  const firstPendingVideo = todaySchedule?.workout?.videos.find(v => !v.isCompleted) || todaySchedule?.workout?.videos[0];

  // Where "today" falls relative to the active plan's schedule window.
  const todayStr = today;
  const planStatus: 'none' | 'upcoming' | 'active' | 'ended' = !planInfo
    ? 'none'
    : todayStr < planInfo.firstDate
    ? 'upcoming'
    : todayStr > planInfo.lastDate
    ? 'ended'
    : 'active';
  const planDaysLeft = planInfo
    ? Math.max(0, Math.round((new Date(planInfo.lastDate).getTime() - new Date(todayStr).getTime()) / 86400000))
    : 0;

  const stripExt = (name: string) => name.replace(/\.[^/.]+$/, '');



  /** The schedule returns a bare thumbnail filename, not a URL. */
  const thumbUrl = (file?: string | null) => (file ? `/thumbnails/${file}` : null);

  const heroImage = thumbUrl(firstPendingVideo?.thumbnail);
  const workoutDone = Boolean(todaySchedule?.workout?.isCompleted);
  const isRestDay = Boolean(todaySchedule && !todaySchedule.isWorkoutDay);
  const planPct = planInfo && planInfo.totalWorkouts
    ? Math.round((planInfo.completedWorkouts / planInfo.totalWorkouts) * 100)
    : 0;

  /** The first workout day after today — what a rest day counts down to. */
  const nextWorkout = upcomingWorkouts[0] || null;

  const openWorkout = () => {
    if (!todaySchedule?.workout || !firstPendingVideo) return;
    navigate(`/player/${firstPendingVideo.id}/${todaySchedule.workout.id}`);
  };

  // Take it easy: offered on the main plan's card; a banner while one runs.
  const mainSchedule = planSchedules.find(p => p.slot === 'main') || null;
  const extraSchedule = planSchedules.find(p => p.slot === 'extra') || null;
  const breakToday = planSchedules.find(p => p.slot === 'break')?.schedule.find(d => d.date === today) || null;
  const easyEntry = !easy && mainSchedule && selectedPlan?.slot === 'main' ? (
    <button type="button" className="rx-btn tie-entry" onClick={() => setEasyOpen(true)}>
      <RefreshCw size={17} />
      {t('easy.swap_go')}
    </button>
  ) : null;
  const dateLine = new Date().toLocaleDateString(i18n.language, {
    weekday: 'long', month: 'long', day: 'numeric',
  });

  const setHomeSetting = <K extends keyof HomeSettings>(key: K, value: HomeSettings[K]) =>
    saveHomeLayout({ ...homeLayout, settings: { ...homeLayout.settings, [key]: value } });
  const togglePin = (key: string) => setHomeSetting('collection', {
    pinned: pinned.includes(key) ? pinned.filter(k => k !== key) : [...pinned, key],
  });

  // Each section's own settings, behind its cog while arranging Home.
  const homeOptions: Partial<Record<HomeSectionId, React.ReactNode>> = {
    upcoming: (
      <div className="hs-opt-row">
        <span>{t('home.opt_show_next')}</span>
        <div className="hs-seg">
          {UPCOMING_COUNTS.map(n => (
            <button key={n} type="button" className={upcomingCount === n ? 'is-on' : ''} onClick={() => setHomeSetting('upcoming', { count: n })}>{n}</button>
          ))}
        </div>
        <span>{t('home.opt_workouts', { count: upcomingCount })}</span>
      </div>
    ),
    collection: (
      <div className="hs-opt-row" style={{ alignItems: 'flex-start', flexDirection: 'column' }}>
        <span>{t('home.opt_pin')}</span>
        <div className="hs-pins">
          {allAlbums.map(a => {
            const at = pinned.indexOf(a.key);
            return (
              <button key={a.key} type="button" className={`hs-pin${at >= 0 ? ' is-on' : ''}`} aria-pressed={at >= 0} onClick={() => togglePin(a.key)}>
                <Pin size={13} /><span>{a.title}</span>{at >= 0 && <i className="hs-pin-n">{at + 1}</i>}
              </button>
            );
          })}
        </div>
      </div>
    ),
    plans: (
      <div className="hs-opt-row">
        <span>{t('home.opt_plans')}</span>
        <div className="hs-seg">
          <button type="button" className={homeLayout.settings.plans.mode === 'favourites' ? 'is-on' : ''} onClick={() => setHomeSetting('plans', { mode: 'favourites' })}>{t('home.opt_favourites')}</button>
          <button type="button" className={homeLayout.settings.plans.mode === 'latest' ? 'is-on' : ''} onClick={() => setHomeSetting('plans', { mode: 'latest' })}>{t('home.opt_latest')}</button>
        </div>
      </div>
    ),
    breakdown: (
      <div className="hs-opt-row">
        <span>{t('home.opt_period')}</span>
        <div className="hs-seg">
          <button type="button" className={homeLayout.settings.breakdown.range === 'week' ? 'is-on' : ''} onClick={() => setHomeSetting('breakdown', { range: 'week' })}>{t('home.opt_week')}</button>
          <button type="button" className={homeLayout.settings.breakdown.range === 'month' ? 'is-on' : ''} onClick={() => setHomeSetting('breakdown', { range: 'month' })}>{t('home.opt_month')}</button>
        </div>
      </div>
    ),
  };

  // Home's sections, by name: the layout (order, hidden ones) is the user's.
  const homeSections: Record<HomeSectionId, React.ReactNode> = {
    today: (todaySchedule && !isRestDay && todaySchedule.workout?.placeholder ? (
        /* A note day: the rest-day card with the note as its title, and a
           done button instead of Start, since there's nothing to play. */
        <section className="dash-today">
          <div className="dash-today-media dash-today-rest-media">
            <div className="dash-today-rest-panel">
              {workoutDone ? <Check size={30} /> : <NoteIcon kind={todaySchedule.workout.kind} activity={todaySchedule.workout.activity} text={todaySchedule.workout.name} size={30} />}
              <span>{workoutDone ? t('dashboard.workout_finished') : t(todaySchedule.workout.kind === 'activity' ? 'dashboard.activity_day' : 'dashboard.note_day')}</span>
            </div>
          </div>
          <div className="dash-today-body">
            <div className="dash-today-meta">
              {selectedPlan && (
                <span className={`dash-plan-pill${selectedPlan.slot === 'break' ? ' is-break' : ''}`}>
                  {t(slotLabelKey(selectedPlan.slot))}
                </span>
              )}
              <span style={{ fontWeight: 600 }}>{planInfo?.name}</span>
              {todaySchedule.workout.minutes ? (
                <span className="dash-note-min"><Clock size={14} />{t('calendar.note_minutes', { count: todaySchedule.workout.minutes })}</span>
              ) : null}
            </div>
            <h2 className="dash-today-title">{todaySchedule.workout.name}</h2>
            {alsoToday(true)}
            <p className="rx-muted" style={{ margin: 0 }}>{t(todaySchedule.workout.kind === 'activity' ? 'dashboard.activity_day_msg' : 'dashboard.note_day_msg')}</p>
            <div className="dash-today-actions">
              <button
                type="button"
                className={`rx-btn ${workoutDone ? '' : 'rx-btn--primary'}`}
                disabled={noteBusy}
                onClick={() => toggleNoteDay(todaySchedule.workout!.id)}
              >
                {workoutDone ? <RotateCcw size={17} /> : <Check size={17} />}
                {workoutDone ? t('calendar.note_undo') : t('calendar.note_mark_done')}
              </button>
              <button type="button" className="rx-btn" onClick={() => navigate('/calendar')}>
                {t('dashboard.full_plan')}
              </button>
              {easyEntry}
            </div>
            {planInfo && (
              <div className="dash-today-progress">
                <div className="dash-today-progress-row">
                  <span style={{ fontWeight: 600 }}>
                    {t('dashboard.plan_progress', { completed: planInfo.completedWorkouts, total: planInfo.totalWorkouts })}
                  </span>
                </div>
                <div className="rx-progress"><span style={{ width: `${planPct}%` }} /></div>
              </div>
            )}
          </div>
        </section>
      ) : todaySchedule && !isRestDay && todaySchedule.workout ? (
        <section className="dash-today">
          <div className="dash-today-media">
            {heroImage ? (
              <img src={heroImage} alt="" />
            ) : (
              <div className="dash-today-noimg" />
            )}
            <span className="dash-today-pill">{t('dashboard.todays_workout')}</span>
            {workoutDone && (
              <div className="dash-today-done">
                <span><Check size={18} /> {t('dashboard.workout_finished')}</span>
              </div>
            )}
          </div>

          <div className="dash-today-body">
            <div className="dash-today-meta">
              {/* The Dashboard mock uses a soft tint pill here, not the solid
                  MAIN/EXTRA badge the plan cards use — the hero already says
                  which plan it is, so it doesn't need to shout. */}
              {selectedPlan && (
                <span className={`dash-plan-pill${selectedPlan.slot === 'break' ? ' is-break' : ''}`}>
                  {t(slotLabelKey(selectedPlan.slot))}
                </span>
              )}
              <span style={{ fontWeight: 600 }}>{planInfo?.name}</span>
            </div>

            <h2 className="dash-today-title">{stripExt(firstPendingVideo?.filename || '')}</h2>
            {alsoToday(false)}

            <div className="dash-today-actions">
              <button
                type="button"
                className={`rx-btn ${workoutDone ? '' : 'rx-btn--primary'}`}
                onClick={openWorkout}
              >
                {workoutDone ? <RotateCcw size={17} /> : <Play size={17} />}
                {workoutDone ? t('dashboard.review_workout') : t('dashboard.start_training')}
              </button>
              <button type="button" className="rx-btn" onClick={() => navigate('/calendar')}>
                {t('dashboard.full_plan')}
              </button>
              {easyEntry}
            </div>

            {planInfo && (
              <div className="dash-today-progress">
                <div className="dash-today-progress-row">
                  <span style={{ fontWeight: 600 }}>
                    {t('dashboard.plan_progress', {
                      completed: planInfo.completedWorkouts,
                      total: planInfo.totalWorkouts,
                    })}
                  </span>
                  <span className="rx-muted">
                    {planStatus === 'ended'
                      ? t('dashboard.plan_finished')
                      : planDaysLeft === 0
                        ? t('dashboard.plan_last_day')
                        : t('dashboard.plan_days_left', { count: planDaysLeft })}
                  </span>
                </div>
                <div className="rx-progress"><span style={{ width: `${planPct}%` }} /></div>
              </div>
            )}
          </div>
        </section>
      ) : (
        /* A rest day keeps the same card: the plan, the progress and the same
           proportions. Only the middle changes, so stepping between an active
           plan and a resting one doesn't resize the whole page. */
        <section className="dash-today">
          <div className="dash-today-media dash-today-rest-media">
            <div className="dash-today-rest-panel">
              <Moon size={30} />
              <span>{t('dashboard.rest_day')}</span>
            </div>
          </div>

          <div className="dash-today-body">
            <div className="dash-today-meta">
              {selectedPlan && (
                <span className={`dash-plan-pill${selectedPlan.slot === 'break' ? ' is-break' : ''}`}>
                  {t(slotLabelKey(selectedPlan.slot))}
                </span>
              )}
              <span style={{ fontWeight: 600 }}>{planInfo?.name}</span>
            </div>

            <h2 className="dash-today-title">{t('dashboard.rest_recovery')}</h2>

            {nextWorkout ? (
              <div className="dash-next">
                <span className="dash-next-label">{t('dashboard.next_workout')}</span>
                <span className="dash-next-date">
                  {new Date(nextWorkout.date).toLocaleDateString(i18n.language, {
                    weekday: 'long', day: 'numeric', month: 'long',
                  })}
                </span>
              </div>
            ) : (
              <p className="rx-muted" style={{ margin: 0 }}>{t('dashboard.rest_msg')}</p>
            )}

            <div className="dash-today-actions">
              <button type="button" className="rx-btn" onClick={() => navigate('/calendar')}>
                {t('dashboard.full_plan')}
              </button>
              {easyEntry}
            </div>

            {planInfo && (
              <div className="dash-today-progress">
                <div className="dash-today-progress-row">
                  <span style={{ fontWeight: 600 }}>
                    {t('dashboard.plan_progress', {
                      completed: planInfo.completedWorkouts,
                      total: planInfo.totalWorkouts,
                    })}
                  </span>
                  <span className="rx-muted">
                    {planStatus === 'ended'
                      ? t('dashboard.plan_finished')
                      : planDaysLeft === 0
                        ? t('dashboard.plan_last_day')
                        : t('dashboard.plan_days_left', { count: planDaysLeft })}
                  </span>
                </div>
                <div className="rx-progress"><span style={{ width: `${planPct}%` }} /></div>
              </div>
            )}
          </div>
        </section>
      )),
    upcoming: (<section>
          <div className="dash-section-head">
            <h3 className="rx-section-title">{t('dashboard.upcoming')}</h3>
            <button type="button" className="rx-link" onClick={() => navigate('/calendar')}>
              {t('dashboard.view_calendar')}
            </button>
          </div>
          <div className="rx-card dash-upcoming">
            {upcomingWorkouts.length === 0 ? (
              <p className="dash-empty rx-muted">{t('dashboard.no_upcoming')}</p>
            ) : (
              upcomingWorkouts.map(day => {
                const date = new Date(day.date);
                // A workout day can hold several videos. Show the first two —
                // enough to know what the day is, without the list becoming the
                // page — and count the rest.
                const videos = day.workout?.videos || [];
                const shown = videos.slice(0, 2);
                const extra = videos.length - shown.length;
                return (
                  <div className="dash-up-row" key={day.date}>
                    <span className="dash-up-date">
                      <span className="dash-up-dow">
                        {date.toLocaleDateString(i18n.language, { weekday: 'short' }).toUpperCase()}
                      </span>
                      <span className="dash-up-day">{date.getDate()}</span>
                    </span>

                    <div className="dash-up-main">
                      <div className="dash-up-plan">
                        {selectedPlan && (
                          <span className={`dash-plan-pill${(day.slot ?? selectedPlan.slot) === 'break' ? ' is-break' : ''}`}>
                            {t(slotLabelKey(day.slot ?? selectedPlan.slot))}
                          </span>
                        )}
                        <span className="dash-up-plan-name">{day.planName ?? planInfo?.name}</span>
                      </div>

                      {day.workout?.placeholder && (
                        <div className="dash-up-note"><NoteIcon kind={day.workout.kind} activity={day.workout.activity} text={day.workout.name} size={16} /><span>{day.workout.name}</span>{day.workout.minutes ? <span className="dash-up-note-min">{t('calendar.note_minutes', { count: day.workout.minutes })}</span> : null}</div>
                      )}

                      {shown.map(video => (
                        <button
                          type="button"
                          key={video.id}
                          className="dash-up-video"
                          onClick={() => day.workout && navigate(`/player/${video.id}/${day.workout.id}`)}
                        >
                          {video.thumbnail
                            ? <img className="dash-up-thumb" src={thumbUrl(video.thumbnail)!} alt="" loading="lazy" />
                            : <span className="dash-up-thumb" />}
                          <span className="dash-up-title rx-clamp-2">{stripExt(video.filename)}</span>
                        </button>
                      ))}

                      {extra > 0 && (
                        <button type="button" className="dash-up-more" onClick={() => navigate('/calendar')}>
                          {t('dashboard.more_videos', { count: extra })}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>),
    collection: (<section>
          <div className="dash-section-head">
            <h3 className="rx-section-title">{t('dashboard.your_collection')}</h3>
            <button type="button" className="rx-link" onClick={() => navigate('/library')}>
              {t('nav.library')}
            </button>
          </div>
          {/* A grid on desktop; on mobile it becomes a strip that bleeds to the
              page edges, so a fifth album is visibly cut off rather than hidden. */}
          <div className="dash-collection">
            {libraryPreview.map(album => (
              <button
                type="button"
                key={album.key}
                className="dash-album"
                onClick={() => navigate(`/library/${toAlbumRouteParam(album.key)}`)}
              >
                <span className="dash-album-cover">
                  {album.cover
                    ? <img src={album.cover} alt="" loading="lazy" />
                    : <span className="dash-album-noimg" />}
                  {/* An imported album streams from YouTube; say so on the cover,
                      the same as the Library does. */}
                  {album.isExternal && (
                    <span className="rx-yt-badge" title={t('library.external_needs_internet')}>
                      <YouTubeGlyph size={14} />
                    </span>
                  )}
                </span>
                <span className="dash-album-name">{album.title}</span>
                <span className="dash-album-count rx-muted">
                  {t('dashboard.album_videos', { count: album.count })}
                </span>
              </button>
            ))}
          </div>
        </section>),
    recent: (recentVideos.length > 0 && (
        <section>
          <div className="dash-section-head">
            <h3 className="rx-section-title">{t('dashboard.recently_added')}</h3>
            <button type="button" className="rx-link" onClick={() => navigate('/library')}>
              {t('nav.library')}
            </button>
          </div>
          <div className="dash-recent">
            {recentVideos.map(video => (
              <button
                type="button"
                key={video.id}
                className="dash-recent-item"
                onClick={() => navigate(`/player/${video.id}`)}
              >
                <span className="dash-album-cover">
                  {video.thumbnail_path
                    ? <img src={thumbUrl(video.thumbnail_path)!} alt="" loading="lazy" />
                    : <span className="dash-album-noimg" />}
                  <CompletedBadge count={video.completed_count} />
                  {video.source === 'youtube' && (
                    <span className="rx-yt-badge" title={t('library.external_needs_internet')}>
                      <YouTubeGlyph size={14} />
                    </span>
                  )}
                </span>
                <span className="dash-recent-title rx-clamp-2">{stripExt(video.filename)}</span>
                <span className="dash-album-count rx-muted">{timeAgo(video.added_at!, i18n.language)}</span>
              </button>
            ))}
          </div>
        </section>
      )),
    free_plans: (
      <FreePlansStrip
        onOpen={slug => navigate(`/plans?free=${slug}`)}
        onBrowse={() => navigate('/plans?free=all')}
      />
    ),
    plans: <PlansWidget mode={homeLayout.settings.plans.mode} />,
    breakdown: <BreakdownWidget range={homeLayout.settings.breakdown.range} />,
  };

  return (
    <div className="rx-wrap dash">
      <header className="dash-head">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="rx-eyebrow">{dateLine}</div>
          <h1 className="rx-h1">{t('dashboard.welcome_back')}</h1>
        </div>
        {!editingHome && (
          <button type="button" className="dash-edit" onClick={() => setEditingHome(true)} aria-label={t('home.customise')} title={t('home.customise')}>
            <SlidersHorizontal size={16} />
            <span>{t('home.customise')}</span>
          </button>
        )}
        {/* Both plans run at once, so the hero shows one at a time rather than
            stacking two or quietly hiding the second. */}
        {planSchedules.length > 1 && (
          <div className="dash-plan-step">
            <button
              type="button"
              aria-label={t('dashboard.previous_plan')}
              onClick={() => setPlanIndex(i => (i - 1 + planSchedules.length) % planSchedules.length)}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              type="button"
              aria-label={t('dashboard.next_plan')}
              onClick={() => setPlanIndex(i => (i + 1) % planSchedules.length)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </header>

      {showGuide && (
        <aside className="dash-guide">
          <span className="dash-guide-icon"><BookOpen size={20} /></span>
          <div className="dash-guide-text">
            <strong>{t('dashboard.guide_title')}</strong>
            <span>{t('dashboard.guide_text')}</span>
          </div>
          <a className="rx-btn dash-guide-open" href={guideUrl(i18n.language)} target="_blank" rel="noopener noreferrer">
            {t('dashboard.guide_open')}
            <ExternalLink size={15} />
          </a>
          <button type="button" className="dash-guide-x" onClick={dismissGuide} aria-label={t('dashboard.guide_dismiss')} title={t('dashboard.guide_dismiss')}>
            <X size={18} />
          </button>
        </aside>
      )}

      {easy && (
        <EasyBanner easy={easy} mainPlanName={mainSchedule?.planName ?? ''} todayName={breakToday?.workout?.name ?? null} onChanged={loadSchedules} />
      )}

      <HomeSections
        sections={homeSections}
        options={homeOptions}
        layout={homeLayout}
        editing={editingHome}
        onChange={saveHomeLayout}
        onDone={() => setEditingHome(false)}
      />

      {easyOpen && mainSchedule && (
        <TakeItEasySheet
          mainPlanId={mainSchedule.planId}
          mainPlanName={mainSchedule.planName}
          extraPlanName={extraSchedule?.planName ?? null}
          onClose={() => setEasyOpen(false)}
          onStarted={loadSchedules}
        />
      )}
    </div>
  );
}
