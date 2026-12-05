import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useToday } from '../lib/dates';
import { togglePlaceholderDone } from '../components/calendar/NoteDay';
import TapeView from '../components/calendar/TapeView';
import WeekView from '../components/calendar/WeekView';
import GridView from '../components/calendar/GridView';
import DayDetails from '../components/calendar/DayDetails';
import { PlanSchedule, unionDates } from '../components/calendar/calendarModel';
import { PlanThumb, planThumbEmpty, scheduleThumbs } from '../components/plans/PlanCards';
import '../styles/calendar.css';
import { calendarSlotKey, EasyInfo } from '../lib/takeItEasy';
import TakeItEasySheet from '../components/TakeItEasySheet';
import EasyBanner from '../components/EasyBanner';
import { RefreshCw } from 'lucide-react';
import '../styles/take-it-easy.css';

export default function Calendar() {
  const { t } = useTranslation();
  const [planSchedules, setPlanSchedules] = useState<PlanSchedule[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [view, setView] = useState<CalendarViewKey | null>(null);
  // "all" shows every active plan together; otherwise a single plan's id.
  const [planFilter, setPlanFilter] = useState<string>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [tapeDate, setTapeDate] = useState<string | null>(null);
  // The day whose details popup is open (Week and Grid).
  const [detailsDate, setDetailsDate] = useState<string | null>(null);
  // Take it easy: the break running or coming up, and the day being swapped from.
  const [easy, setEasy] = useState<EasyInfo | null>(null);
  const [swapDate, setSwapDate] = useState<string | null>(null);
  const today = useToday();
  const navigate = useNavigate();

  // A note day has nothing to play; it's marked done from the day itself.
  const toggleNote = async (workoutId: string, part?: string) => {
    if (await togglePlaceholderDone(workoutId, part)) await loadSchedule();
  };

  const loadSchedule = () =>
    fetch('/api/schedule')
      .then(res => res.json())
      .then(data => { setPlanSchedules(data.schedules || []); setEasy(data.takeItEasy ?? null); })
      .finally(() => setLoaded(true));

  useEffect(() => {
    // The default view comes from Settings. Older installs stored "list" or
    // "slider", which read as Grid.
    fetch('/api/settings')
      .then(res => res.json())
      .then(data => setView(prev => prev ?? (data.calendar_view === 'tape' || data.calendar_view === 'week' ? data.calendar_view : 'grid')))
      .catch(() => setView(prev => prev ?? 'tape'));
    loadSchedule();
  }, []);

  // Switching view here also becomes the default, the same setting Settings
  // edits, so it is still what you chose after a refresh.
  const chooseView = (next: CalendarViewKey) => {
    setView(next);
    fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ calendar_view: next }),
    }).catch(() => { /* the view still changed on screen; it just won't be remembered */ });
  };

  const shown = planFilter === 'all'
    ? planSchedules
    : planSchedules.filter(p => p.planId === planFilter);
  // A plan that was deactivated while its chip was selected falls back to all.
  const effectiveShown = shown.length > 0 ? shown : planSchedules;

  const dates = useMemo(() => unionDates(effectiveShown), [effectiveShown]);

  // Open on today when the schedule reaches it; otherwise the next scheduled
  // day, or the last one. Re-picked whenever the chosen date drops out of range
  // (switching plan chips, or the schedule loading in).
  useEffect(() => {
    if (dates.length === 0) return;
    if (tapeDate && dates.includes(tapeDate)) return;
    setTapeDate(dates.includes(today) ? today : dates.find(d => d >= today) ?? dates[dates.length - 1]);
  }, [dates, today, tapeDate]);

  // Opening the calendar (or switching view or plan) lands on today, or the next
  // day with something on it, instead of week 1: far into a plan, that's a long
  // scroll on a phone. Once per view and plan, so it never fights your scrolling.
  const landedOn = useRef('');
  useEffect(() => {
    if (!loaded || !view || planSchedules.length === 0) return;
    const key = `${view}|${planFilter}`;
    if (landedOn.current === key) return;
    // Tape opens on today by itself; remembering it means coming back to Week
    // or Grid counts as a switch, and glides to today again.
    if (view === 'tape') { landedOn.current = key; return; }
    const frame = requestAnimationFrame(() => {
      const cells = [...document.querySelectorAll<HTMLElement>('.cal-weeks [data-date]')];
      const target = cells.find(el => (el.dataset.date || '') >= today) || cells[cells.length - 1];
      if (!target) return;
      landedOn.current = key;
      // Already near the top of the screen: no jump needed.
      if (target.getBoundingClientRect().top < window.innerHeight * 0.4) return;
      // A smooth glide to today, unless the system asks for less motion.
      const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({ block: 'start', behavior: still ? 'auto' : 'smooth' });
    });
    return () => cancelAnimationFrame(frame);
  }, [loaded, view, planFilter, planSchedules, today]);

  if (loaded && planSchedules.length === 0) {
    return (
      <div className="rx-wrap cal-empty-page">
        <h1 className="rx-h1">{t('nav.calendar')}</h1>
        <div className="cal-none">
          <strong>{t('calendar.no_active_schedule')}</strong>
          <div>{t('calendar.upload_in_settings')}</div>
        </div>
      </div>
    );
  }
  if (!loaded || view === null) return null;


  const handleUnfreeze = async (planId: string, date: string) => {
    setBusyKey(`${planId}:${date}`);
    try {
      const res = await fetch(`/api/schedule/freeze/${encodeURIComponent(planId)}/${encodeURIComponent(date)}`, { method: 'DELETE' });
      if (res.ok) loadSchedule();
    } finally {
      setBusyKey(null);
    }
  };

  // Swapping days pauses the main plan, so it's offered when there is one.
  const mainPlan = planSchedules.find(p => p.slot === 'main') || null;
  const extraPlan = planSchedules.find(p => p.slot === 'extra') || null;
  const breakPlan = planSchedules.find(p => p.slot === 'break') || null;
  const onSwap = mainPlan ? (date: string) => { setDetailsDate(null); setSwapDate(date); } : undefined;

  return (
    <div className="cal">
      <div className="rx-wrap cal-head">
        <div className="cal-title-row">
          <h1 className="rx-h1">{t('nav.calendar')}</h1>
          <div className="rx-seg">
            {(['tape', 'week', 'grid'] as CalendarViewKey[]).map(key => (
              <button key={key} type="button" className={view === key ? 'is-on' : ''} onClick={() => chooseView(key)}>
                {t(`calendar.view_${key}`)}
              </button>
            ))}
          </div>
        </div>

        {onSwap && !easy && (
          <div className="cal-swap-row">
            <button type="button" className="cal-swap-pill" onClick={() => onSwap(tapeDate && tapeDate >= today && view === 'tape' ? tapeDate : today)}>
              <span className="cal-swap-pill-icon"><RefreshCw size={15} /></span>
              <span className="cal-swap-pill-text">{t('easy.swap_go')}</span>
              <span className="cal-swap-pill-hint">{t('easy.swap_hint')}</span>
            </button>
          </div>
        )}

        {easy && mainPlan && (
          <div className="cal-easy-banner">
            <EasyBanner easy={easy} mainPlanName={mainPlan.planName} todayName={breakPlan?.schedule.find(d => d.date === today)?.workout?.name ?? null} onChanged={loadSchedule} />
          </div>
        )}

        {planSchedules.length > 1 && (
          <div className="cal-chips">
            <PlanChip selected={planFilter === 'all'} onClick={() => setPlanFilter('all')} eyebrow={t('calendar.show')} name={t('calendar.all_plans')} />
            {planSchedules.map(plan => (
              <PlanChip
                key={plan.planId}
                selected={planFilter === plan.planId}
                onClick={() => setPlanFilter(plan.planId)}
                slot={plan.slot}
                image={plan.backgroundImage}
                thumbs={scheduleThumbs(plan.schedule)}
                name={plan.planName}
              />
            ))}
          </div>
        )}
      </div>

      {view === 'tape' ? (
        <div className="rx-wrap cal-body">
          {tapeDate && (
            <TapeView
              plans={effectiveShown}
              selectedDate={tapeDate}
              onSelect={setTapeDate}
              today={today}
              onOpen={(videoId, workoutId) => navigate(`/player/${videoId}/${workoutId}`)}
              onUnfreeze={handleUnfreeze}
              busyKey={busyKey}
              onToggleNote={toggleNote}
            />
          )}
        </div>
      ) : view === 'week' ? (
        <div className="rx-wrap cal-body">
          <WeekView
            plans={effectiveShown}
            today={today}
            onOpen={(videoId, workoutId) => navigate(`/player/${videoId}/${workoutId}`)}
            onDetails={setDetailsDate}
            onToggleNote={toggleNote}
          />
        </div>
      ) : (
        <div className="rx-wrap cal-body">
          <GridView
            plans={effectiveShown}
            today={today}
            onOpen={(videoId, workoutId) => navigate(`/player/${videoId}/${workoutId}`)}
            onDetails={setDetailsDate}
            onToggleNote={toggleNote}
          />
        </div>
      )}

      {detailsDate && (
        <DayDetails
          date={detailsDate}
          plans={effectiveShown}
          today={today}
          onClose={() => setDetailsDate(null)}
          onOpen={(videoId, workoutId) => navigate(`/player/${videoId}/${workoutId}`)}
          onUnfreeze={handleUnfreeze}
          busyKey={busyKey}
          onToggleNote={toggleNote}
          onSwap={onSwap}
          easy={easy}
        />
      )}

      {swapDate && mainPlan && (
        <TakeItEasySheet
          mainPlanId={mainPlan.planId}
          mainPlanName={mainPlan.planName}
          extraPlanName={extraPlan?.planName ?? null}
          startDate={swapDate}
          pauseExtraDefault={planFilter !== 'all' && planFilter === extraPlan?.planId}
          onClose={() => setSwapDate(null)}
          onStarted={loadSchedule}
        />
      )}

    </div>
  );
}

type CalendarViewKey = 'tape' | 'week' | 'grid';

/** A plan filter chip: the plan's cover, its MAIN/EXTRA badge and its name. */
function PlanChip({ selected, onClick, eyebrow, slot, image, thumbs, name }: {
  selected: boolean; onClick: () => void; eyebrow?: string; slot?: 'main' | 'extra' | 'break'; image?: string | null; thumbs?: string[]; name: string;
}) {
  const { t } = useTranslation();
  return (
    <button type="button" className={`cal-chip${selected ? ' is-on' : ''}${slot ? ' has-img' : ''}`} onClick={onClick} aria-pressed={selected}>
      {slot && (
        <span className={`cal-chip-img${planThumbEmpty(image, thumbs) ? ' is-empty' : ''}`}>
          <PlanThumb cover={image} thumbs={thumbs} />
        </span>
      )}
      <span className="cal-chip-text">
        {slot
          ? <span className={`rx-badge rx-badge--${slot}`}>{t(calendarSlotKey(slot))}</span>
          : <span className="cal-chip-eyebrow">{eyebrow}</span>}
        <span className="cal-chip-name">{name}</span>
      </span>
    </button>
  );
}
