import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Leaf, Minus, Moon, Plus, RefreshCw, Sparkles } from 'lucide-react';
import Modal, { CloseButton } from './modal/Modal';
import { addDays } from './calendar/calendarModel';
import { NoteIcon } from './calendar/NoteDay';
import { notify } from '../lib/notify';
import { localToday } from '../lib/takeItEasy';
import { BREAK_REASONS, BreakReason } from '../lib/freeze';
import PausedIcon from './PausedIcon';
import { appLangCode, inLanguageFirst } from '../lib/planLanguage';
import { currentPlans } from '../lib/planSeasons';
import { PlanThumb } from './plans/PlanCards';
import '../styles/take-it-easy.css';

/**
 * Take it easy: a few lighter days without losing your place. Pick how many
 * days, then what fills them: just rest, a gentle free plan, or one of your
 * own. The main plan pauses and picks up exactly where it stopped. The sheet
 * previews the days as you choose, so there's no guessing what you'll get.
 */

const MAX_DAYS = 14;
const QUICK_DAYS = [2, 3, 5, 7];
/** Plans shown per group before "Show all": a long list would bury the choice. */
const OWN_SHOWN = 4;

type Source =
  | { kind: 'rest' }
  | { kind: 'own'; id: string; name: string; cover: string | null; thumbs: string[] }
  | { kind: 'free'; slug: string; name: string; cover: string | null; thumbs: string[]; ownPlanId: string | null; easy: boolean };

interface PreviewDay { name: string; placeholder: boolean; kind: string | null; activity?: string | null; videos: number }

type Props = {
  mainPlanId: string;
  mainPlanName: string;
  /** The extra plan, when one is running: it can pause too. */
  extraPlanName?: string | null;
  onClose: () => void;
  /** After the break was set up, so the page can reload its schedule. */
  onStarted: () => void;
  /** The day picked on the calendar to swap from (YYYY-MM-DD). Without it: today or tomorrow. */
  startDate?: string;
  /** Opened from the extra plan's day: pause that one too. */
  pauseExtraDefault?: boolean;
};

const sourceKey = (s: Source) => (s.kind === 'rest' ? 'rest' : s.kind === 'own' ? `own:${s.id}` : `free:${s.slug}`);

export default function TakeItEasySheet({ mainPlanId, mainPlanName, extraPlanName, onClose, onStarted, startDate, pauseExtraDefault = false }: Props) {
  const { t, i18n } = useTranslation();
  const [days, setDays] = useState(3);
  const [tomorrow, setTomorrow] = useState(false);
  const [source, setSource] = useState<Source>({ kind: 'rest' });
  const [pauseExtra, setPauseExtra] = useState(pauseExtraDefault);
  const [reason, setReason] = useState<BreakReason>('easy');
  const [saving, setSaving] = useState(false);
  // Groups unfolded with "Show all".
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [ownPlans, setOwnPlans] = useState<Source[]>([]);
  const [freePlans, setFreePlans] = useState<Source[]>([]);
  const [profileRhythm, setProfileRhythm] = useState<number[]>([1]);
  // The chosen plan's days and rhythm, for the preview.
  const [plan, setPlan] = useState<{ key: string; rhythm: number[]; days: PreviewDay[] } | null>(null);

  useEffect(() => {
    fetch('/api/plan').then(r => r.json()).then((all: any[]) => {
      // Favourites first, then newest (the list's own order).
      const usable = (all || []).filter(p => p.id !== mainPlanId && p.workout_count !== 0);
      setOwnPlans([...usable.filter(p => p.is_favorite), ...usable.filter(p => !p.is_favorite)]
        .map(p => ({ kind: 'own' as const, id: p.id, name: p.name, cover: p.background_image || null, thumbs: ((p.preview_thumbs || []) as string[]).map(path => `/thumbnails/${path}`) })));
    }).catch(() => {});
    // Only gentle, low-impact free plans (marked easy in the library): that's what these days are for. Offline is fine: the section just isn't there.
    fetch('/api/free-plans').then(r => (r.ok ? r.json() : { plans: [] })).then(data => {
      // Plans in the app's language first; not ones for a holiday that's over.
      const all = inLanguageFirst(currentPlans((data.plans || []) as any[]), appLangCode(i18n.language))
        .map(p => ({ kind: 'free' as const, slug: p.slug, name: p.name, cover: p.coverUrl || null, thumbs: ((p.preview || []) as string[]).slice(0, 4).map(id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`), ownPlanId: p.ownPlanId ?? null, easy: Boolean(p.easy) }));
      setFreePlans(all.filter(p => p.easy));
    }).catch(() => {});
    fetch('/api/settings').then(r => r.json()).then(s => {
      if (Array.isArray(s?.workout_pattern) && s.workout_pattern.some(Boolean)) setProfileRhythm(s.workout_pattern.map((v: unknown) => (v ? 1 : 0)));
    }).catch(() => {});
  }, [mainPlanId]);

  // Load the chosen plan's days once, for the preview.
  useEffect(() => {
    if (source.kind === 'rest') { setPlan(null); return; }
    const key = sourceKey(source);
    let live = true;
    const url = source.kind === 'own' ? `/api/plan/${source.id}` : `/api/free-plans/${source.slug}`;
    fetch(url).then(r => r.json()).then(data => {
      if (!live) return;
      let rhythm: number[] | null = null;
      try {
        const raw = source.kind === 'own' ? JSON.parse(data.plan?.workout_pattern || 'null') : data.rhythm;
        if (Array.isArray(raw) && raw.some(Boolean)) rhythm = raw.map((v: unknown) => (v ? 1 : 0));
      } catch { /* the profile's rhythm, then */ }
      const list = (data.days || []).map((d: any) => ({
        name: d.name, placeholder: Boolean(d.placeholder), kind: d.kind ?? null, activity: d.activity ?? null, videos: (d.videos || []).length,
      }));
      setPlan({ key, rhythm: rhythm ?? profileRhythm, days: list });
    }).catch(() => live && setPlan({ key, rhythm: profileRhythm, days: [] }));
    return () => { live = false; };
  }, [source, profileRhythm]);

  const today = localToday();
  const start = startDate && startDate >= today ? startDate : tomorrow ? addDays(today, 1) : today;
  const resumes = addDays(start, days);

  // Day by day: what each easy day holds. Mirrors the server: the plan's own
  // rhythm from its first day, as many of its workouts as fit.
  const preview = useMemo(() => {
    const ready = plan && source.kind !== 'rest' && plan.key === sourceKey(source);
    let next = 0;
    return Array.from({ length: days }, (_, i) => {
      const date = addDays(start, i);
      if (!ready) return { date, day: null as PreviewDay | null };
      const workoutDay = plan!.rhythm[i % plan!.rhythm.length] === 1;
      const day = workoutDay && next < plan!.days.length ? plan!.days[next++] : null;
      return { date, day };
    });
  }, [plan, source, days, start]);

  const fmt = (iso: string, options: Intl.DateTimeFormatOptions) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.language, options);

  const confirm = async () => {
    setSaving(true);
    try {
      let planId: string | null = null;
      if (source.kind === 'own') planId = source.id;
      if (source.kind === 'free') {
        planId = source.ownPlanId;
        if (!planId) {
          const res = await fetch(`/api/free-plans/${encodeURIComponent(source.slug)}/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
          if (!res.ok) throw new Error('import');
          planId = (await res.json()).planId;
        }
      }
      const res = await fetch('/api/schedule/take-it-easy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ days, planId, startDate: start, pauseExtra, reason }),
      });
      if (!res.ok) {
        const code = (await res.json().catch(() => ({})))?.code;
        notify(t(code === 'already_easy' ? 'easy.err_already' : 'easy.err_generic'), 'error');
        return;
      }
      notify(t(`easy.started_${reason}`, { plan: mainPlanName, date: fmt(resumes, { weekday: 'long', day: 'numeric', month: 'short' }) }), 'ok');
      onStarted();
      onClose();
    } catch {
      notify(t('easy.err_generic'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const options: { group: string | null; items: Source[] }[] = [
    { group: null, items: [{ kind: 'rest' }] },
    ...(freePlans.length ? [{ group: t('easy.group_free'), items: freePlans }] : []),
    ...(ownPlans.length ? [{ group: t('easy.group_own'), items: ownPlans }] : []),
  ];
  // The picked plan always stays in view, even when the list is folded.
  const visible = (group: string | null, items: Source[]) => {
    if (group === null || expanded[group] || items.length <= OWN_SHOWN + 1) return items;
    const first = items.slice(0, OWN_SHOWN);
    const picked = items.find(i => sourceKey(i) === sourceKey(source));
    return picked && !first.includes(picked) ? [...first, picked] : first;
  };

  return (
    <Modal width={600} onClose={onClose} busy={saving} label={t('easy.title')}>
      <div className="md-head">
        <div className="md-head-text">
          <div className="tie-eyebrow"><Leaf size={14} />{t('easy.eyebrow')}</div>
          <h2 className="md-title" style={{ fontSize: 22 }}>{t('easy.title')}</h2>
          <div className="md-text" style={{ marginTop: 4 }}>{t('easy.subtitle', { plan: mainPlanName })}</div>
        </div>
        <CloseButton onClick={onClose} disabled={saving} />
      </div>

      <div className="md-body tie-body">
        {/* Why: it only changes how the days are labelled, so it's one tap. */}
        <section className="tie-step">
          <div className="tie-label">{t('easy.why')}</div>
          <div className="tie-reasons" role="radiogroup" aria-label={t('easy.why')}>
            {BREAK_REASONS.map(r => (
              <button key={r} type="button" role="radio" aria-checked={reason === r} className={`tie-reason is-${r}${reason === r ? ' is-on' : ''}`} onClick={() => setReason(r)}>
                <PausedIcon reason={r} size={20} />
                <span>{t(`easy.reason_${r}`)}</span>
              </button>
            ))}
          </div>
        </section>

        {/* How long, and from when */}
        <section className="tie-step">
          <div className="tie-label">{t('easy.how_long')}</div>
          <div className="tie-days">
            <div className="tie-stepper">
              <button type="button" disabled={saving || days <= 1} onClick={() => setDays(d => Math.max(1, d - 1))} aria-label={t('calendar.freeze_days_decrease')}><Minus size={18} /></button>
              <strong key={days} className="tie-count">{days}</strong>
              <button type="button" disabled={saving || days >= MAX_DAYS} onClick={() => setDays(d => Math.min(MAX_DAYS, d + 1))} aria-label={t('calendar.freeze_days_increase')}><Plus size={18} /></button>
              <span className="tie-count-unit">{t('easy.days_unit', { count: days })}</span>
            </div>
            <div className="tie-quick">
              {QUICK_DAYS.map(n => (
                <button key={n} type="button" className={days === n ? 'is-on' : ''} aria-pressed={days === n} onClick={() => setDays(n)}>{n}</button>
              ))}
            </div>
          </div>
          {startDate ? (
            <div className="tie-from">
              <span>{t('easy.starting')}</span>
              <strong>{start === today ? t('easy.start_today') : fmt(start, { weekday: 'long', day: 'numeric', month: 'long' })}</strong>
              <span className="tie-from-until">→ {fmt(addDays(start, days - 1), { weekday: 'short', day: 'numeric', month: 'short' })}</span>
            </div>
          ) : (
            <div className="tie-seg" role="radiogroup" aria-label={t('easy.starting')}>
              <span className="tie-seg-thumb" style={{ transform: `translateX(${tomorrow ? 100 : 0}%)` }} />
              <button type="button" role="radio" aria-checked={!tomorrow} className={!tomorrow ? 'is-on' : ''} onClick={() => setTomorrow(false)}>{t('easy.start_today')}</button>
              <button type="button" role="radio" aria-checked={tomorrow} className={tomorrow ? 'is-on' : ''} onClick={() => setTomorrow(true)}>{t('easy.start_tomorrow')}</button>
            </div>
          )}
        </section>

        {/* What fills the days */}
        <section className="tie-step">
          <div className="tie-label">{t('easy.fill_with')}</div>
          {options.map(({ group, items }) => (
            <div key={group ?? 'rest'} className="tie-group">
              {group && <div className="tie-group-title">{group}</div>}
              <div className="tie-options">
                {visible(group, items).map((item, index) => {
                  const on = sourceKey(item) === sourceKey(source);
                  return (
                    <button key={sourceKey(item)} type="button" className={`tie-opt${on ? ' is-on' : ''}`} aria-pressed={on} disabled={saving} onClick={() => setSource(item)}
                      style={index >= OWN_SHOWN ? { animationDelay: `${Math.min(index - OWN_SHOWN, 12) * 25}ms` } : undefined}>
                      <span className="tie-opt-art">
                        {item.kind === 'rest'
                          ? <Moon size={20} />
                          : <PlanThumb cover={item.cover} thumbs={item.thumbs} fallback={<Leaf size={20} />} />}
                      </span>
                      <span className="tie-opt-text">
                        <span className="tie-opt-name">{item.kind === 'rest' ? t('easy.just_rest') : item.name}</span>
                        <span className="tie-opt-note">
                          {item.kind === 'rest' ? t('easy.just_rest_note') : item.kind === 'free' ? (item.ownPlanId ? t('easy.free_have') : t('easy.free_add')) : t('easy.own_note')}
                        </span>
                      </span>
                      <span className="tie-opt-check"><Check size={14} /></span>
                    </button>
                  );
                })}
              </div>
              {visible(group, items).length < items.length && (
                <button type="button" className="tie-more" onClick={() => setExpanded(e => ({ ...e, [group as string]: true }))}>
                  {t('easy.show_all', { count: items.length })}
                </button>
              )}
            </div>
          ))}
          {!freePlans.length && !ownPlans.length && <p className="tie-hint">{t('easy.no_plans')}</p>}
        </section>

        {/* The days, as they'll be */}
        <section className="tie-step">
          <div className="tie-label">{t('easy.your_days')}</div>
          <div className="tie-strip" key={`${sourceKey(source)}:${start}`}>
            {preview.map(({ date, day }, i) => (
              <div key={date} className={`tie-day${day ? ' is-workout' : ''}`} style={{ animationDelay: `${Math.min(i, 10) * 35}ms` }}>
                <span className="tie-day-dow">{fmt(date, { weekday: 'short' })}</span>
                <span className="tie-day-num">{fmt(date, { day: 'numeric' })}</span>
                <span className="tie-day-icon">
                  {day ? (day.placeholder ? <NoteIcon kind={day.kind as any} activity={day.activity} text={day.name} size={16} /> : <Sparkles size={16} />) : <Moon size={16} />}
                </span>
                <span className="tie-day-name">{day ? day.name : t('easy.rest')}</span>
              </div>
            ))}
          </div>
          <div className="tie-resume">
            <span className="tie-resume-dot" />
            <span>{t('easy.resumes', { plan: mainPlanName, date: fmt(resumes, { weekday: 'long', day: 'numeric', month: 'long' }) })}</span>
          </div>
          {extraPlanName && (
            <label className="tie-check">
              <input type="checkbox" checked={pauseExtra} onChange={e => setPauseExtra(e.target.checked)} disabled={saving} />
              <span className="tie-check-box"><Check size={13} /></span>
              <span>{t('easy.pause_extra', { plan: extraPlanName })}</span>
            </label>
          )}
        </section>
      </div>

      <div className="md-foot">
        <button type="button" className="md-btn" onClick={onClose} disabled={saving}>{t('profile.cancel')}</button>
        <button type="button" className="md-btn md-btn--primary tie-go" onClick={confirm} disabled={saving} style={{ flex: 2 }}>
          <RefreshCw size={17} />
          {t('easy.confirm', { count: days })}
        </button>
      </div>
    </Modal>
  );
}
