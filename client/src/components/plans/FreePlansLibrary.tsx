/**
 * Free plans: ready-made plans published on homeworkouthero.com, browsed and
 * added without leaving the app.
 *
 * Two views in one dialog: the list (search, filters, grid or list) and one
 * plan's preview (what it is, who made the videos, and every day with its
 * videos), from which it's added. Everything shown comes from the published
 * plan file, through the server (`/api/free-plans`).
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity, ArrowLeft, CalendarRange, Check, ChevronRight, Clock, Dumbbell, Flame, HeartPulse, LayoutGrid, Library, List,
  ListPlus, Play, RefreshCw, Search, SlidersHorizontal, StickyNote, Timer, WifiOff,
} from 'lucide-react';
import YouTubeGlyph from '../icons/YouTubeGlyph';
import Modal, { CloseButton } from '../modal/Modal';
import { useMetaLabels } from '../../lib/labels';
import { formatDuration } from '../../lib/videoTags';
import '../../styles/freeplans.css';

export interface FreePlan {
  slug: string;
  name: string;
  category: string | null;
  description: string | null;
  summary: { en: string; pl?: string };
  credits: { name: string; url: string }[];
  author: string | null;
  added: string;
  coverUrl: string | null;
  stats: { workouts: number; videos: number; sessionMinutes: number | null; weeks: number | null };
  tags: { trainingType: string[]; bodyParts: string[]; equipment: string[]; intensity: string[] };
  /** The plan's first few YouTube video IDs: its cover when it has no image of its own. */
  preview?: string[];
  /** This profile's plan of the same name, when it was added before. */
  ownPlanId: string | null;
}

interface PreviewDay {
  name: string;
  placeholder: boolean;
  kind: 'placeholder' | 'activity' | null;
  minutes: number | null;
  videos: { title: string; externalId: string | null; durationSeconds: number | null; trainingType: string[] }[];
}

type LoadState = 'loading' | 'ready' | 'offline';
type View = 'grid' | 'list';
const ALL = '__all';
const VIEW_KEY = 'freePlansView';

/* --- Filters -----------------------------------------------------------------
   Tag groups come from the plans' own videos; length groups are buckets. Within
   a group any choice matches, across groups all must: "Cardio or HIIT, and short
   sessions". */
type TagGroup = 'trainingType' | 'bodyParts' | 'equipment';
type Filters = { trainingType: string[]; bodyParts: string[]; equipment: string[]; session: string[]; length: string[] };
const NO_FILTERS: Filters = { trainingType: [], bodyParts: [], equipment: [], session: [], length: [] };
const SESSION_BUCKETS: { key: string; test: (minutes: number) => boolean }[] = [
  { key: 'short', test: m => m <= 20 },
  { key: 'medium', test: m => m > 20 && m <= 35 },
  { key: 'long', test: m => m > 35 },
];
const LENGTH_BUCKETS: { key: string; test: (weeks: number) => boolean }[] = [
  { key: 'short', test: w => w <= 3 },
  { key: 'medium', test: w => w >= 4 && w <= 6 },
  { key: 'long', test: w => w >= 7 },
];
const MAX_TAG_OPTIONS = 12;

function matchesFilters(p: FreePlan, f: Filters): boolean {
  const anyOf = (chosen: string[], values: string[]) => chosen.length === 0 || chosen.some(v => values.includes(v));
  if (!anyOf(f.trainingType, p.tags.trainingType)) return false;
  if (!anyOf(f.bodyParts, p.tags.bodyParts)) return false;
  if (!anyOf(f.equipment, p.tags.equipment)) return false;
  const m = p.stats.sessionMinutes;
  if (f.session.length && !(m && SESSION_BUCKETS.some(b => f.session.includes(b.key) && b.test(m)))) return false;
  const w = p.stats.weeks;
  if (f.length.length && !(w && LENGTH_BUCKETS.some(b => f.length.includes(b.key) && b.test(w)))) return false;
  return true;
}

/** A tag group's choices: values some plans have but not all (those narrow nothing), most common first. */
function tagOptions(plans: FreePlan[], group: TagGroup): string[] {
  const counts = new Map<string, number>();
  for (const p of plans) for (const v of new Set(p.tags[group])) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()]
    .filter(([, n]) => n < plans.length)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_TAG_OPTIONS)
    .map(([v]) => v);
}

const thumb = (id: string, size: 'mq' | 'hq' = 'mq') => `https://i.ytimg.com/vi/${id}/${size}default.jpg`;

/** A card's icon when it has no cover: by what kind of plan it is. */
function categoryIcon(category: string | null) {
  const c = (category || '').toLowerCase();
  if (/reduc|burn|hiit/.test(c)) return Flame;
  if (/strength|core|siła/.test(c)) return Dumbbell;
  if (/cardio|endurance/.test(c)) return HeartPulse;
  if (/20|min|quick/.test(c)) return Timer;
  if (/mobil|flex|stretch/.test(c)) return Activity;
  return CalendarRange;
}

/**
 * A plan's picture: its own cover image when it has one, otherwise its first
 * four videos as a collage (one if that's all it has), otherwise an icon.
 */
export function PlanCover({ plan }: { plan: FreePlan }) {
  if (plan.coverUrl) return <img className="fpl-cover-img" src={plan.coverUrl} alt="" loading="lazy" />;
  const ids = plan.preview || [];
  if (ids.length >= 4) {
    return <span className="fpl-collage">{ids.slice(0, 4).map(id => <img key={id} src={thumb(id)} alt="" loading="lazy" />)}</span>;
  }
  if (ids.length > 0) return <img className="fpl-cover-img" src={thumb(ids[0], 'hq')} alt="" loading="lazy" />;
  const Icon = categoryIcon(plan.category);
  return <Icon size={34} strokeWidth={1.6} />;
}

export default function FreePlansLibrary({ initialSlug, stripHidden, onShowStrip, onClose, onAdded, onStart }: {
  /** Open on this plan's preview (a link from the website), not the list. */
  initialSlug?: string | null;
  /** The Plans page's Free plans strip was closed: offer it back here. */
  stripHidden?: boolean;
  onShowStrip?: () => void;
  onClose: () => void;
  /** A plan was added: the page refreshes its list. */
  onAdded: (planId: string) => void;
  /** Start the plan that was just added (opens the usual start sheet). */
  onStart: (planId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<LoadState>('loading');
  const [plans, setPlans] = useState<FreePlan[]>([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  const [openSlug, setOpenSlug] = useState<string | null>(initialSlug ?? null);
  // Another link while the library is already open: go to that plan.
  useEffect(() => { if (initialSlug) setOpenSlug(initialSlug); }, [initialSlug]);
  const [view, setViewState] = useState<View>(() => {
    try { return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  const setView = (next: View) => {
    setViewState(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* memory only */ }
  };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const labels = useMetaLabels();

  const load = async (refresh = false) => {
    setState('loading');
    try {
      const res = await fetch(`/api/free-plans${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error('feed');
      setPlans((await res.json()).plans || []);
      setState('ready');
    } catch {
      setState('offline');
    }
  };
  useEffect(() => { load(); }, []);

  const lang = i18n.language?.startsWith('pl') ? 'pl' : 'en';
  const summaryOf = (p: FreePlan) => (lang === 'pl' && p.summary.pl) || p.summary.en;
  const categoryLabel = (key: string) => t(`plans.category_${key}`, { defaultValue: key });

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of plans) if (p.category) counts.set(p.category, (counts.get(p.category) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [plans]);

  const needle = query.trim().toLowerCase();
  const shown = plans.filter(p =>
    (category === ALL || p.category === category)
    && matchesFilters(p, filters)
    && (!needle || [p.name, p.summary.en, p.summary.pl, p.description, ...p.credits.map(c => c.name), ...p.tags.trainingType]
      .some(text => text?.toLowerCase().includes(needle)))
  );

  // Every group offers only what the published plans actually have.
  const filterGroups = useMemo(() => {
    const tagGroup = (group: TagGroup, title: string, label: (v: string) => string) =>
      ({ key: group, title, options: tagOptions(plans, group).map(v => ({ value: v, label: label(v) })) });
    const bucketGroup = (key: 'session' | 'length', title: string, buckets: typeof SESSION_BUCKETS, value: (p: FreePlan) => number | null) =>
      ({ key, title, options: buckets.filter(b => plans.some(p => { const n = value(p); return n !== null && b.test(n); })).map(b => ({ value: b.key, label: t(`free_plans.${key}_${b.key}`) })) });
    return [
      tagGroup('trainingType', labels.sections.trainingType, v => labels.trainingType(v)),
      tagGroup('bodyParts', labels.sections.bodyParts, v => labels.bodyPart(v)),
      tagGroup('equipment', labels.sections.equipment, v => labels.equipment(v)),
      bucketGroup('session', t('free_plans.filter_session'), SESSION_BUCKETS, p => p.stats.sessionMinutes),
      bucketGroup('length', t('free_plans.filter_length'), LENGTH_BUCKETS, p => p.stats.weeks),
    ].filter(g => g.options.length > 1);
  }, [plans, labels, t]);
  const filterCount = Object.values(filters).reduce((n, list) => n + list.length, 0);
  const toggleFilter = (group: keyof Filters, value: string) =>
    setFilters(f => ({ ...f, [group]: f[group].includes(value) ? f[group].filter(v => v !== value) : [...f[group], value] }));

  const open = plans.find(p => p.slug === openSlug) || null;
  const markAdded = (slug: string, planId: string) =>
    setPlans(list => list.map(p => (p.slug === slug ? { ...p, ownPlanId: planId } : p)));

  return (
    <Modal width={1040} onClose={onClose} label={t('free_plans.title')}>
      {open ? (
        <PlanPreview
          plan={open}
          summary={summaryOf(open)}
          categoryLabel={categoryLabel}
          onBack={() => setOpenSlug(null)}
          onClose={onClose}
          onAdded={planId => { markAdded(open.slug, planId); onAdded(planId); }}
          onStart={onStart}
        />
      ) : (
        <>
          <div className="md-head">
            <div className="md-head-text">
              <h2 className="md-title">{t('free_plans.title')}</h2>
              <div className="md-sub">{t('free_plans.subtitle')}</div>
            </div>
            <CloseButton onClick={onClose} />
          </div>
          <div className="md-body fpl-body">
            {stripHidden && onShowStrip && (
              <div className="fpl-restore">
                <span>{t('free_plans.strip_restore_text')}</span>
                <button type="button" onClick={onShowStrip}>{t('free_plans.strip_restore')}</button>
              </div>
            )}
            <div className="fpl-find">
              <div className="fpl-find-row">
                <label className="pl-search">
                  <Search size={18} />
                  <input
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    placeholder={t('free_plans.search')}
                    aria-label={t('free_plans.search')}
                  />
                </label>
                {filterGroups.length > 0 && (
                  <button
                    type="button"
                    className={`fpl-filter-btn${filtersOpen || filterCount ? ' is-on' : ''}`}
                    aria-expanded={filtersOpen}
                    onClick={() => setFiltersOpen(o => !o)}
                    title={t('free_plans.filters')}
                  >
                    <SlidersHorizontal size={17} />
                    <span className="fpl-filter-label">{t('free_plans.filters')}</span>
                    {filterCount > 0 && <span className="fpl-filter-count">{filterCount}</span>}
                  </button>
                )}
                <div className="rx-seg rx-seg--icons fpl-view" role="group" aria-label={t('free_plans.view')}>
                  <button type="button" className={view === 'grid' ? 'is-on' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')} title={t('plans.view_grid')} aria-label={t('plans.view_grid')}>
                    <LayoutGrid size={16} />
                  </button>
                  <button type="button" className={view === 'list' ? 'is-on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')} title={t('plans.view_list')} aria-label={t('plans.view_list')}>
                    <List size={16} />
                  </button>
                </div>
              </div>
              {filtersOpen && (
                <div className="fpl-filters">
                  {filterGroups.map(group => (
                    <div key={group.key} className="fpl-filter-group">
                      <div className="fpl-filter-title">{group.title}</div>
                      <div className="fpl-filter-chips">
                        {group.options.map(o => {
                          const on = filters[group.key as keyof Filters].includes(o.value);
                          return (
                            <button key={o.value} type="button" className={`fpl-chip${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggleFilter(group.key as keyof Filters, o.value)}>
                              {on && <Check size={13} />}{o.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  {filterCount > 0 && (
                    <button type="button" className="fpl-clear" onClick={() => setFilters(NO_FILTERS)}>{t('free_plans.clear_filters')}</button>
                  )}
                </div>
              )}
              {categories.length > 1 && (
                <div className="pl-cats">
                  {[[ALL, plans.length] as [string, number], ...categories].map(([key, n]) => (
                    <button key={key} type="button" className={`pl-cat${category === key ? ' is-on' : ''}`} onClick={() => setCategory(key)}>
                      {key === ALL ? t('plans.filter_all') : categoryLabel(key)}<span>{n}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {state === 'loading' && <div className="fpl-state"><RefreshCw size={20} className="fpl-spin" />{t('free_plans.loading')}</div>}
            {state === 'offline' && (
              <div className="fpl-state">
                <WifiOff size={22} />
                <strong>{t('free_plans.offline_title')}</strong>
                <span>{t('free_plans.offline_body')}</span>
                <button type="button" className="md-btn" onClick={() => load(true)}><RefreshCw size={16} />{t('free_plans.retry')}</button>
              </div>
            )}
            {state === 'ready' && shown.length === 0 && <div className="fpl-state">{t('free_plans.no_match')}</div>}

            {state === 'ready' && shown.length > 0 && view === 'grid' && (
              <div className="fpl-grid">
                {shown.map(p => (
                  <button key={p.slug} type="button" className="fpl-card" onClick={() => setOpenSlug(p.slug)}>
                    <span className="fpl-cover">
                      <PlanCover plan={p} />
                      {p.ownPlanId && <span className="fpl-owned"><Check size={13} /><span>{t('free_plans.in_your_plans')}</span></span>}
                    </span>
                    <span className="fpl-card-body">
                      {p.category && <span className="fpl-kicker">{categoryLabel(p.category)}</span>}
                      <span className="fpl-name">{p.name}</span>
                      <span className="fpl-summary">{summaryOf(p)}</span>
                      <PlanStats plan={p} />
                      <span className="fpl-credit"><YouTubeGlyph size={14} knockout="var(--t-surface)" />{p.credits.map(c => c.name).join(', ')}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            {state === 'ready' && shown.length > 0 && view === 'list' && (
              <div className="fpl-list">
                {shown.map(p => (
                  <button key={p.slug} type="button" className="fpl-row" onClick={() => setOpenSlug(p.slug)}>
                    <span className="fpl-cover fpl-cover--row"><PlanCover plan={p} /></span>
                    <span className="fpl-row-body">
                      {p.category && <span className="fpl-kicker">{categoryLabel(p.category)}</span>}
                      <span className="fpl-name">{p.name}</span>
                      <PlanStats plan={p} />
                      {p.ownPlanId && <span className="fpl-row-owned"><Check size={13} />{t('free_plans.in_your_plans')}</span>}
                    </span>
                    <ChevronRight size={18} className="fpl-row-chevron" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

export function PlanStats({ plan }: { plan: FreePlan }) {
  const { t } = useTranslation();
  return (
    <span className="fpl-stats">
      {plan.stats.weeks && <span><CalendarRange size={14} />{t('free_plans.weeks', { count: plan.stats.weeks })}</span>}
      <span><ListPlus size={14} />{t('plans.workout_count', { count: plan.stats.workouts })}</span>
      {plan.stats.sessionMinutes && <span><Clock size={14} />{t('free_plans.session', { count: plan.stats.sessionMinutes })}</span>}
    </span>
  );
}

function PlanPreview({ plan, summary, categoryLabel, onBack, onClose, onAdded, onStart }: {
  plan: FreePlan;
  summary: string;
  categoryLabel: (key: string) => string;
  onBack: () => void;
  onClose: () => void;
  onAdded: (planId: string) => void;
  onStart: (planId: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const [days, setDays] = useState<PreviewDay[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  /** Set once added here, so the button turns into "Start it". */
  const [addedId, setAddedId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/free-plans/${plan.slug}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(data => { if (live) setDays(data.days); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [plan.slug]);

  const add = async () => {
    setAdding(true);
    setAddError('');
    try {
      const res = await fetch(`/api/free-plans/${plan.slug}/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.code);
      setAddedId(data.planId);
      onAdded(data.planId);
    } catch {
      setAddError(t('free_plans.add_failed'));
    } finally {
      setAdding(false);
    }
  };

  const topTags = [...plan.tags.trainingType.slice(0, 4).map(v => labels.trainingType(v)), ...plan.tags.equipment.slice(0, 2).map(v => labels.equipment(v))];

  return (
    <>
      <div className="md-head fpl-head">
        <button type="button" className="fpl-back" onClick={onBack} aria-label={t('free_plans.back')} title={t('free_plans.back')}>
          <ArrowLeft size={20} />
        </button>
        <div className="md-head-text">
          {plan.category && <div className="fpl-kicker">{categoryLabel(plan.category)}</div>}
          <h2 className="md-title">{plan.name}</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="md-body fpl-body">
        <div className="fpl-intro">
          <p className="fpl-lede">{summary}</p>
          <PlanStats plan={plan} />
          {topTags.length > 0 && <div className="fpl-tags">{topTags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          {plan.description && plan.description !== summary && <p className="fpl-desc">{plan.description}</p>}
          <p className="fpl-credits">
            <YouTubeGlyph size={15} knockout="var(--t-surface-warm)" />
            <span>
              {t('free_plans.videos_by')}{' '}
              {plan.credits.map((c, i) => (
                <span key={c.url}>{i > 0 && ', '}<a href={c.url} target="_blank" rel="noopener noreferrer">{c.name}</a></span>
              ))}
            </span>
          </p>
          <p className="fpl-note">{t('free_plans.health')}</p>
        </div>

        <h3 className="fpl-days-title">{t('free_plans.days_title', { count: plan.stats.workouts })}</h3>
        {failed && <div className="fpl-state"><WifiOff size={20} />{t('free_plans.preview_failed')}</div>}
        {!days && !failed && <div className="fpl-state"><RefreshCw size={20} className="fpl-spin" />{t('free_plans.loading')}</div>}
        {days && (
          <ol className="fpl-days">
            {days.map((day, i) => {
              const total = day.videos.reduce((s, v) => s + (v.durationSeconds || 0), 0);
              return (
                <li key={i} className="fpl-day">
                  <div className="fpl-day-head">
                    <span className="fpl-day-n">{t('plans.details_day_n', { n: i + 1 })}</span>
                    {total > 0 && <span className="fpl-day-len">{formatDuration(total)}</span>}
                    {day.placeholder && day.minutes ? <span className="fpl-day-len">{t('calendar.note_minutes', { count: day.minutes })}</span> : null}
                  </div>
                  {day.placeholder ? (
                    <div className="fpl-note-day">
                      {day.kind === 'activity' ? <Activity size={16} /> : <StickyNote size={16} />}
                      <span>{day.name}</span>
                    </div>
                  ) : (
                    <ul className="fpl-videos">
                      {day.videos.map((v, j) => (
                        <li key={j}>
                          <span className="fpl-thumb">
                            {v.externalId ? <img src={`https://i.ytimg.com/vi/${v.externalId}/mqdefault.jpg`} alt="" loading="lazy" /> : <Play size={16} />}
                          </span>
                          <span className="fpl-video-title">{v.title}</span>
                          {v.durationSeconds ? <span className="fpl-video-len">{formatDuration(v.durationSeconds)}</span> : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
      <div className="md-foot md-foot--line fpl-foot">
        {addError && <span className="fpl-error" role="alert">{addError}</span>}
        {addedId ? (
          <>
            <span className="fpl-added"><Check size={16} />{t('free_plans.added')}</span>
            <button type="button" className="md-btn" onClick={onClose}>{t('free_plans.done')}</button>
            <button type="button" className="md-btn md-btn--primary" onClick={() => { onClose(); onStart(addedId); }}>
              <Play size={16} />{t('free_plans.start_it')}
            </button>
          </>
        ) : (
          <>
            {plan.ownPlanId && <span className="fpl-added is-quiet"><Library size={15} />{t('free_plans.already_have')}</span>}
            <button type="button" className="md-btn md-btn--primary" disabled={adding} onClick={add}>
              <ListPlus size={16} />{adding ? t('free_plans.adding') : plan.ownPlanId ? t('free_plans.add_again') : t('free_plans.add')}
            </button>
          </>
        )}
      </div>
    </>
  );
}
