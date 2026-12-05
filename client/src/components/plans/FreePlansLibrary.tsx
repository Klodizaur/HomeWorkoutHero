/**
 * Free plans: ready-made plans from the public catalogue, browsed and
 * added without leaving the app.
 *
 * Two views in one dialog: the list (search, filters, grid or list) and one
 * plan's preview (what it is, who made the videos, and every day with its
 * videos), from which it's added. Everything shown comes from the published
 * plan file, through the server (`/api/free-plans`).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { profileStore } from '../../lib/profileStorage';
import { useTranslation } from 'react-i18next';
import {
  Activity, ArrowLeft, CalendarRange, Check, ChevronRight, Clock, Dumbbell, Flame, Footprints, HeartPulse, LayoutGrid,
  Leaf, Library, List, ListPlus, Loader2, Music, PersonStanding, Play, Plus, RefreshCw, Search, SlidersHorizontal,
  Smile, Sparkles, Timer, Waves, WifiOff, X,
} from 'lucide-react';
import YouTubeGlyph from '../icons/YouTubeGlyph';
import { Line, PlaylistCover, PlaylistDays } from './PlanPreviewModal';
import { groupBySlots } from '../../lib/builderModel';
import Modal, { CloseButton } from '../modal/Modal';
import { useMetaLabels } from '../../lib/labels';
import PlanFacts, { PLAN_FLAGS, PLAN_LEVELS, PlanFactsData } from './PlanFacts';
import { appLangCode, inLanguageFirst } from '../../lib/planLanguage';
import '../../styles/freeplans.css';

/** A language's own name in the app's language ("pl" → "Polish" / "Polski"). */
function languageName(code: string, uiLang: string): string {
  try {
    const name = new Intl.DisplayNames([uiLang], { type: 'language' }).of(code);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code;
  } catch {
    return code.toUpperCase();
  }
}

/** Every category a plan is listed under: a plan mixing kinds (yoga and dance) is under each. */
export const catsOf = (p: { category: string | null; categories?: string[] }): string[] =>
  p.categories && p.categories.length ? p.categories : p.category ? [p.category] : [];

export interface FreePlan extends PlanFactsData {
  /** Every category it's listed under (newer feeds); `category` is the first. */
  categories?: string[];
  /** The language(s) its videos are in. */
  languages?: string[];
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
  tags: { trainingType: string[]; bodyParts: string[]; equipment: string[]; intensity: string[]; themes?: string[] };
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
  videos: { title: string; externalId: string | null; durationSeconds: number | null; trainingType: string[]; channelName?: string | null }[];
  /** The day in order, when the plan file lists it: videos by their place in `videos`. */
  items?: ({ type: 'video'; index: number } | { type: 'activity' | 'placeholder'; text: string; minutes: number | null; activity: string | null; tags?: { trainingType?: string[]; bodyParts?: string[] } })[] | null;
}

type LoadState = 'loading' | 'ready' | 'offline';
type View = 'grid' | 'list';
const ALL = '__all';
/** Plans without a category, as a section of their own. */
const NONE = '__none';
/** Plans a category's row shows before "View all". */
const ROW_MAX = 6;
const VIEW_KEY = 'freePlansView';

/* --- Filters -----------------------------------------------------------------
   Level, focus and "only show" come from what each plan's author set; length
   groups are buckets; training types come from the plans' own videos. Within a
   group any choice matches, across groups all must: "Beginner, and short
   sessions". "Only show" is the exception: every flag picked must apply. */
/** The main categories, in the order they're shown (the plans feed allows only these).
 *  What's inside a plan (Yoga, HIIT…) is the Workout type filter, from its videos. */
const MAIN_CATEGORIES = ['reduction', 'strength', 'cardio', 'dance', 'low-impact', 'stretching', 'yoga', 'balance', 'kids'];
const mainRank = (c: string) => { if (c === SEASON) return -1; const i = MAIN_CATEGORIES.indexOf(c); return i === -1 ? 99 : i; };

/**
 * In season (as on the website): plans built around this time of year —
 * Christmas from mid November, Halloween in October… — from their videos'
 * Theme tags. They're the first category, named after the season, and step
 * back by themselves when it's over.
 */
const SEASON = '__season';
const SEASONS: [theme: string, from: string, to: string][] = [
  ['christmas', '11-15', '12-31'], ['halloween', '10-01', '10-31'], ['valentines', '01-25', '02-14'], ['easter', '03-01', '04-25'],
  ['new_year', '12-27', '01-15'], ['summer', '06-01', '08-31'], ['winter', '12-01', '02-28'],
];
/** The season now that some plan is themed for (the first, when two overlap), or null. */
export function seasonTheme(plans: { tags: { themes?: string[] } }[], now = new Date()): string | null {
  const md = `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const current = SEASONS.filter(([, from, to]) => (from <= to ? md >= from && md <= to : md >= from || md <= to));
  return current.map(([theme]) => theme).find(theme => plans.some(p => (p.tags.themes || []).includes(theme))) ?? null;
}
type TagGroup = 'trainingType';
type Filters = { level: string[]; focus: string[]; flags: string[]; lang: string[]; trainingType: string[]; session: string[]; length: string[]; equip: string[]; theme: string[] };
const NO_FILTERS: Filters = { level: [], focus: [], flags: [], lang: [], trainingType: [], session: [], length: [], equip: [], theme: [] };

/** The kit a plan's videos use beyond a mat (as on the website): a gym ball, a treadmill… */
export const kitOf = (p: FreePlan): string[] => (p.tags.equipment || []).filter(v => v !== 'no_equipment' && v !== 'mat');
const themesOf = (p: FreePlan): string[] => p.tags.themes || [];

/** Each main category's picture, as on the website. */
const CATEGORY_ICONS: Record<string, typeof Flame> = {
  reduction: Flame, strength: Dumbbell, cardio: HeartPulse, dance: Music, 'low-impact': Footprints,
  stretching: Waves, yoga: Leaf, balance: PersonStanding, kids: Smile, [SEASON]: Sparkles,
};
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
  if (!anyOf(f.level, p.level ? [p.level] : [])) return false;
  if (!anyOf(f.focus, p.focus || [])) return false;
  if (!anyOf(f.lang, p.languages || [])) return false;
  if (!f.flags.every(flag => p[flag as keyof PlanFactsData] === true)) return false;
  if (!anyOf(f.trainingType, p.tags.trainingType)) return false;
  if (!anyOf(f.theme, themesOf(p))) return false;
  // "none" is a plan needing no kit; anything else, a plan using that piece.
  if (f.equip.length && !f.equip.some(v => (v === 'none' ? kitOf(p).length === 0 : kitOf(p).includes(v)))) return false;
  const m = p.stats.sessionMinutes;
  if (f.session.length && !(m && SESSION_BUCKETS.some(b => f.session.includes(b.key) && b.test(m)))) return false;
  const w = p.stats.weeks;
  if (f.length.length && !(w && LENGTH_BUCKETS.some(b => f.length.includes(b.key) && b.test(w)))) return false;
  return true;
}

/** A tag group's choices: the values the plans have, most common first. */
function tagOptions(plans: FreePlan[], group: TagGroup): string[] {
  const counts = new Map<string, number>();
  for (const p of plans) for (const v of new Set(p.tags[group])) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()]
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
  if (/danc|taniec/.test(c)) return Music;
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
  // The categories picked; none is all of them (as on the website: tap to add, tap again to take off).
  const [cats, setCats] = useState<string[]>([]);
  const toggleCat = (key: string) => setCats(prev => (prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]));
  const [openSlug, setOpenSlug] = useState<string | null>(initialSlug ?? null);
  // Another link while the library is already open: go to that plan.
  useEffect(() => { if (initialSlug) setOpenSlug(initialSlug); }, [initialSlug]);
  const [view, setViewState] = useState<View>(() => {
    try { return profileStore.get(VIEW_KEY) === 'list' ? 'list' : 'grid'; } catch { return 'grid'; }
  });
  const setView = (next: View) => {
    setViewState(next);
    try { profileStore.set(VIEW_KEY, next); } catch { /* memory only */ }
  };
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const langDefaulted = useRef(false);
  const labels = useMetaLabels();

  const load = async (refresh = false) => {
    setState('loading');
    try {
      const res = await fetch(`/api/free-plans${refresh ? '?refresh=1' : ''}`);
      if (!res.ok) throw new Error('feed');
      const list: FreePlan[] = (await res.json()).plans || [];
      setPlans(list);
      // The first time it opens, only plans in the app's language are shown
      // (when there are any): a chip under Filters, one tap to take off.
      if (!langDefaulted.current) {
        langDefaulted.current = true;
        const code = appLangCode(i18n.language);
        if (list.some(p => (p.languages || []).includes(code))) setFilters(f => ({ ...f, lang: [code] }));
      }
      setState('ready');
    } catch {
      setState('offline');
    }
  };
  useEffect(() => { load(); }, []);

  const lang = i18n.language?.startsWith('pl') ? 'pl' : 'en';
  const summaryOf = (p: FreePlan) => (lang === 'pl' && p.summary.pl) || p.summary.en;
  // Categories are short codes ("movement breaks"); one this version doesn't
  // know yet shows as written, but always capitalised.
  const season = useMemo(() => seasonTheme(plans), [plans]);
  const inSeason = (p: FreePlan) => season !== null && themesOf(p).includes(season);
  const categoryLabel = (key: string) => key === SEASON ? labels.theme(season || '') :
    t(`plans.category_${key.trim().toLowerCase().replace(/\s+/g, '_')}`, { defaultValue: key.charAt(0).toUpperCase() + key.slice(1) });

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of plans) for (const c of catsOf(p)) counts.set(c, (counts.get(c) || 0) + 1);
    // A category every plan has filters nothing: it stays out of the row (as on the website).
    const seasonal = plans.filter(inSeason).length;
    return [...counts.entries(), ...(seasonal ? [[SEASON, seasonal] as [string, number]] : [])]
      .filter(([c, n]) => n < plans.length || cats.includes(c))
      .sort((a, b) => mainRank(a[0]) - mainRank(b[0]) || a[0].localeCompare(b[0]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plans, cats, season]);

  // Search ignores case and Polish letters, and looks at everything a card
  // says, in both languages (as on the website): "pilka" finds Piłka
  // gimnastyczna, "beginner" or "początkujący" the beginner plans.
  const fold = (text: string) => text.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const tEn = i18n.getFixedT('en');
  const tPl = i18n.getFixedT('pl');
  const both = (key: string, fallback: string) => `${tEn(key, { defaultValue: fallback })} ${tPl(key, { defaultValue: fallback })}`;
  const haystack = (p: FreePlan) => fold([
    p.name, p.summary.en, p.summary.pl, p.description, ...p.credits.map(c => c.name),
    ...p.tags.trainingType, ...p.tags.trainingType.map(v => both(`metadata.training_type.${v}`, v)),
    ...catsOf(p).map(c => both(`plans.category_${c.replace(/\s+/g, '_')}`, c)),
    ...kitOf(p).map(v => both(`metadata.equipment.${v}`, v.replace(/_/g, ' '))),
    ...themesOf(p).map(v => both(`metadata.theme.${v}`, v)),
    ...(p.focus || []).map(v => both(`metadata.body_part.${v}`, v.replace(/_/g, ' '))),
    p.level ? both(`metadata.level.${p.level}`, p.level) : '',
    p.level === 'beginner' ? 'poczatkujacy poczatkujacych easy latwy' : p.level === 'advanced' ? 'zaawansowany hard' : '',
  ].filter(Boolean).join(' \n '));
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  const shown = inLanguageFirst(plans, appLangCode(i18n.language)).filter(p =>
    (cats.length === 0 || catsOf(p).some(c => cats.includes(c)) || (cats.includes(SEASON) && inSeason(p)))
    && matchesFilters(p, filters)
    && (words.length === 0 || words.every(w => haystack(p).includes(w)))
  );

  // Every group offers only what the published plans actually have.
  const filterGroups = useMemo(() => {
    const tagGroup = (group: TagGroup, title: string, label: (v: string) => string) =>
      ({ key: group, title, options: tagOptions(plans, group).map(v => ({ value: v, label: label(v) })) });
    const bucketGroup = (key: 'session' | 'length', title: string, buckets: typeof SESSION_BUCKETS, value: (p: FreePlan) => number | null) =>
      ({ key, title, options: buckets.filter(b => plans.some(p => { const n = value(p); return n !== null && b.test(n); })).map(b => ({ value: b.key, label: t(`free_plans.${key}_${b.key}`) })) });
    // Focus: every body part some plan names, most common first.
    const focusCounts = new Map<string, number>();
    for (const p of plans) for (const v of p.focus || []) focusCounts.set(v, (focusCounts.get(v) || 0) + 1);
    const focus = [...focusCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
    return [
      // Language first: it decides whether a plan is any use at all.
      { key: 'lang', title: t('free_plans.filter_language'), options: [...new Set(plans.flatMap(p => p.languages || []))].map(code => ({ value: code, label: languageName(code, i18n.language) })), min: 1 },
      { key: 'level', title: t('free_plans.filter_level'), options: PLAN_LEVELS.filter(l => plans.some(p => p.level === l)).map(l => ({ value: l, label: labels.level(l) })), min: 1 },
      { key: 'focus', title: t('free_plans.filter_focus'), options: focus.map(v => ({ value: v, label: labels.bodyPart(v) })), min: 1 },
      // What you'll need: nothing, or each piece of kit some plan uses ("No equipment" lives here, not under "Only show").
      { key: 'equip', title: t('free_plans.filter_equipment'), options: [
        ...(plans.some(p => kitOf(p).length === 0) && plans.some(p => kitOf(p).length > 0) ? [{ value: 'none', label: labels.equipment('no_equipment') }] : []),
        ...[...new Set(plans.flatMap(kitOf))].sort().map(v => ({ value: v, label: labels.equipment(v) })),
      ], min: 1 },
      { key: 'flags', title: t('free_plans.filter_flags'), options: PLAN_FLAGS.filter(f => f !== 'noEquipment' && plans.some(p => p[f])).map(f => ({ value: f, label: t(`free_plans.flag_${f}`) })), min: 0 },
      { ...bucketGroup('session', t('free_plans.filter_session'), SESSION_BUCKETS, p => p.stats.sessionMinutes), min: 1 },
      { ...bucketGroup('length', t('free_plans.filter_length'), LENGTH_BUCKETS, p => p.stats.weeks), min: 1 },
      // Workout types, without the ones the category row already has (Strength, Cardio…) or "Only show" (No jumping).
      { ...(g => ({ ...g, options: g.options.filter(o => o.value !== 'No Jumping' && !MAIN_CATEGORIES.some(c => categoryLabel(c).toLowerCase() === o.label.toLowerCase())) }))(tagGroup('trainingType', labels.sections.trainingType, v => labels.trainingType(v))), min: 1 },
      // Last: a season or a film a plan is built around.
      { key: 'theme', title: labels.sections.themes, options: [...new Set(plans.flatMap(themesOf))].map(v => ({ value: v, label: labels.theme(v) })).sort((a, b) => a.label.localeCompare(b.label)), min: 1 },
    // Every group there's anything in: a filter that matches all of them still says what's on offer.
    ].filter(g => g.options.length > 0);
  }, [plans, labels, t, i18n.language]);
  const filterCount = Object.values(filters).reduce((n, list) => n + list.length, 0);
  const toggleFilter = (group: keyof Filters, value: string) =>
    setFilters(f => ({ ...f, [group]: f[group].includes(value) ? f[group].filter(v => v !== value) : [...f[group], value] }));

  // As on the website: the plans are always under their category headings —
  // only the picked categories when some are, each plan under each of its
  // categories, plans with none last. Several sections are rows to swipe
  // through; a single one is a grid or list, with the usual layout switch.
  const sections = useMemo(() => {
    const keys = [...new Set(shown.flatMap(catsOf))]
      .filter(c => cats.length === 0 || cats.includes(c))
      .sort((a, b) => mainRank(a) - mainRank(b) || a.localeCompare(b));
    const list: { key: string; plans: FreePlan[] }[] = keys.map(key => ({ key, plans: shown.filter(p => catsOf(p).includes(key)) }));
    // In season: first, the plans of the time of year.
    const seasonal = shown.filter(inSeason);
    if (seasonal.length && (cats.length === 0 || cats.includes(SEASON))) list.unshift({ key: SEASON, plans: seasonal });
    const loose = shown.filter(p => catsOf(p).length === 0);
    if (loose.length) list.push({ key: NONE, plans: loose });
    return list;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, cats, season]);
  const sectioned = sections.length > 1;
  const single = sections.length === 1 ? sections[0] : null;
  const resetAll = () => { setCats([]); setFilters(NO_FILTERS); setQuery(''); };

  // Added from its "+": marked as yours here and on the Plans page.
  const quickAdded = (p: FreePlan) => (planId: string) => { markAdded(p.slug, planId); onAdded(planId); };
  const card = (p: FreePlan, extra = '') => (
    <div key={p.slug} className={`fpl-card-wrap${extra ? ' fpl-card-wrap--row' : ''}`}>
    <button type="button" className={`fpl-card${extra}`} onClick={() => setOpenSlug(p.slug)}>
      <span className="fpl-cover">
        <PlanCover plan={p} />
        {p.ownPlanId && <span className="fpl-owned"><Check size={13} /><span>{t('free_plans.in_your_plans')}</span></span>}
      </span>
      <span className="fpl-card-body">
        {catsOf(p).length > 0 && !extra && <span className="fpl-kicker">{catsOf(p).map(categoryLabel).join(' · ')}</span>}
        <span className="fpl-name">{p.name}</span>
        <PlanFacts plan={p} />
        <span className="fpl-summary">{summaryOf(p)}</span>
        <PlanStats plan={p} />
        <span className="fpl-credit">
          <YouTubeGlyph size={14} knockout="var(--t-surface)" />
          <span>{p.credits.map(c => c.name).join(', ')}</span>
        </span>
      </span>
    </button>
    {!p.ownPlanId && <QuickAddButton plan={p} onAdded={quickAdded(p)} badge />}
    </div>
  );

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
                {!sectioned && shown.length > 0 && <div className="rx-seg rx-seg--icons fpl-view" role="group" aria-label={t('free_plans.view')}>
                  <button type="button" className={view === 'grid' ? 'is-on' : ''} aria-pressed={view === 'grid'} onClick={() => setView('grid')} title={t('plans.view_grid')} aria-label={t('plans.view_grid')}>
                    <LayoutGrid size={16} />
                  </button>
                  <button type="button" className={view === 'list' ? 'is-on' : ''} aria-pressed={view === 'list'} onClick={() => setView('list')} title={t('plans.view_list')} aria-label={t('plans.view_list')}>
                    <List size={16} />
                  </button>
                </div>}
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
                  <div className="fpl-filters-foot">
                    {filterCount > 0 ? <button type="button" className="fpl-clear" onClick={() => setFilters(NO_FILTERS)}>{t('free_plans.clear_filters')}</button> : <span />}
                    <button type="button" className="md-btn md-btn--primary fpl-filters-done" onClick={() => setFiltersOpen(false)}>{t('free_plans.show_plans', { count: shown.length })}</button>
                  </div>
                </div>
              )}
              {/* With the panel closed, what's picked stays in sight, each a tap to remove. */}
              {!filtersOpen && filterCount > 0 && (
                <div className="fpl-active">
                  {filterGroups.flatMap(group => group.options.filter(o => filters[group.key as keyof Filters].includes(o.value)).map(o => (
                    <button key={`${group.key}:${o.value}`} type="button" className="fpl-chip is-on" title={t('free_plans.remove_filter')} onClick={() => toggleFilter(group.key as keyof Filters, o.value)}>
                      {o.label}<X size={13} />
                    </button>
                  )))}
                  <button type="button" className="fpl-clear" onClick={() => setFilters(NO_FILTERS)}>{t('free_plans.clear_filters')}</button>
                </div>
              )}
              {/* The main categories, each with its picture: tap to add one, again to take it off; All clears. */}
              {categories.length > 0 && (
                <div className="fpl-types" role="group" aria-label={t('free_plans.categories')}>
                  {[ALL, ...categories.map(([key]) => key)].map(key => {
                    const on = key === ALL ? cats.length === 0 : cats.includes(key);
                    const Icon = key === ALL ? LayoutGrid : CATEGORY_ICONS[key] || Activity;
                    return (
                      <button key={key} type="button" className={`fpl-type${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => (key === ALL ? setCats([]) : toggleCat(key))}>
                        <span className="fpl-type-ic"><Icon size={18} /></span>
                        {key === ALL ? t('plans.filter_all') : categoryLabel(key)}
                      </button>
                    );
                  })}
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
            {state === 'ready' && shown.length === 0 && (
              <div className="fpl-state">
                <span>{filterCount ? t('free_plans.no_match_filters') : t('free_plans.no_match')}</span>
                <button type="button" className="md-btn" onClick={resetAll}>{t('free_plans.show_every_plan')}</button>
              </div>
            )}

            {state === 'ready' && sectioned && (
              <div className="fpl-sections">
                {sections.map(sec => (
                  <section key={sec.key} className="fpl-section">
                    <div className="fpl-section-head">
                      <h3>{sec.key === NONE ? t('free_plans.other') : categoryLabel(sec.key)}<span>{sec.plans.length}</span></h3>
                      {cats.length === 0 && sec.plans.length > ROW_MAX && (
                        <button type="button" className="rx-link fpl-section-all" onClick={() => setCats([sec.key])}>
                          {t('free_plans.view_all')}<ChevronRight size={15} />
                        </button>
                      )}
                    </div>
                    <div className="fpl-row-scroll">
                      {(cats.length === 0 ? sec.plans.slice(0, ROW_MAX) : sec.plans).map(p => card(p, ' fpl-card--row'))}
                    </div>
                  </section>
                ))}
              </div>
            )}
            {state === 'ready' && single && (
              <div className="fpl-section-head fpl-section-head--solo">
                <h3>{single.key === NONE ? t('free_plans.other') : categoryLabel(single.key)}<span>{single.plans.length}</span></h3>
              </div>
            )}
            {state === 'ready' && !sectioned && shown.length > 0 && view === 'grid' && (
              <div className="fpl-grid">
                {shown.map(p => card(p))}
              </div>
            )}
            {state === 'ready' && !sectioned && shown.length > 0 && view === 'list' && (
              <div className="fpl-list">
                {shown.map(p => (
                  <div key={p.slug} className="fpl-row-wrap">
                  <button type="button" className={`fpl-row${p.ownPlanId ? '' : ' has-add'}`} onClick={() => setOpenSlug(p.slug)}>
                    <span className="fpl-cover fpl-cover--row"><PlanCover plan={p} /></span>
                    <span className="fpl-row-body">
                      {catsOf(p).length > 0 && <span className="fpl-kicker">{catsOf(p).map(categoryLabel).join(' · ')}</span>}
                      <span className="fpl-name">{p.name}</span>
                      <PlanFacts plan={p} />
                      <PlanStats plan={p} />
                      {p.ownPlanId && <span className="fpl-row-owned"><Check size={13} />{t('free_plans.in_your_plans')}</span>}
                    </span>
                    {p.ownPlanId && <ChevronRight size={18} className="fpl-row-chevron" />}
                  </button>
                  {!p.ownPlanId && <QuickAddButton plan={p} onAdded={quickAdded(p)} className="fpl-quick-add--row" />}
                  </div>
                ))}
              </div>
            )}
            {/* With categories picked, a pill stays at the bottom to go back to all of them. */}
            {cats.length > 0 && !filtersOpen && (
              <button type="button" className="fpl-clearcats" title={cats.map(categoryLabel).join(', ')} onClick={() => setCats([])}>
                <span className="fpl-clearcats-what">{categoryLabel([...cats].sort((a, b) => mainRank(a) - mainRank(b))[0])}{cats.length > 1 ? ` +${cats.length - 1}` : ''}</span>
                <span className="fpl-clearcats-go"><X size={14} />{t('free_plans.show_all_plans')}</span>
              </button>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

/**
 * A small "+" on a free plan that adds it to your plans without opening its
 * preview. Spins while adding; if it fails it turns red and says why on hover.
 */
export function QuickAddButton({ plan, onAdded, className = '', badge = false }: {
  plan: FreePlan;
  onAdded: (planId: string) => void;
  className?: string;
  /** On a card's cover: shaped like the "In your plans" badge it turns into, with a word when there's room. */
  badge?: boolean;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const add = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(`/api/free-plans/${plan.slug}/import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json();
      if (!res.ok || !data.planId) throw new Error(data?.code);
      onAdded(data.planId);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const label = failed ? t('plans.quick_add_failed') : t('free_plans.add');
  return (
    <button type="button" className={`${badge ? 'fpl-owned fpl-add-badge' : 'fpl-quick-add'}${failed ? ' is-error' : ''} ${className}`} onClick={add} disabled={busy} title={label} aria-label={`${label}: ${plan.name}`}>
      {busy ? <Loader2 size={badge ? 13 : 16} className="fpl-spin" /> : <Plus size={badge ? 13 : 16} />}
      {badge && <span>{t('free_plans.quick_add')}</span>}
    </button>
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
  const { t, i18n } = useTranslation();
  const labels = useMetaLabels();
  const [days, setDays] = useState<PreviewDay[] | null>(null);
  const [rhythm, setRhythm] = useState<number[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState('');
  /** Set once added here, so the button turns into "Start it". */
  const [addedId, setAddedId] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/free-plans/${plan.slug}`)
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(data => { if (live) { setDays(data.days); setRhythm(Array.isArray(data.rhythm) ? data.rhythm.map((v: unknown) => (v ? 1 : 0)) : null); } })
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

  // The fuller picture, below the facts: what kinds of workout it mixes.
  // What kinds of workout are inside, from the videos.
  const topTags = plan.tags.trainingType.slice(0, 6).map(v => labels.trainingType(v));
  const ytThumb = (id: string | null) => (id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : null);

  // Each day in order: its videos, activities and placeholders, as the plan file lists them.
  const dayLines: Line[][] = (days || []).map(day => {
    const video = (v: PreviewDay['videos'][number]): Line => ({ kind: 'video', thumb: ytThumb(v.externalId), title: v.title, seconds: v.durationSeconds, by: v.channelName || null });
    if (day.items?.length) {
      return day.items.flatMap((it): Line[] => it.type === 'video'
        ? (day.videos[it.index] ? [video(day.videos[it.index])] : [])
        : [{ kind: 'text', type: it.type, text: it.text, minutes: it.minutes, activity: it.activity,
            tags: [...(it.tags?.trainingType || []).map(v => labels.trainingType(v)), ...(it.tags?.bodyParts || []).map(v => labels.bodyPart(v))].slice(0, 3) }]);
    }
    if (day.placeholder) return [{ kind: 'text', type: day.kind === 'activity' ? 'activity' : 'placeholder', text: day.name, minutes: day.minutes, activity: null, tags: [] }];
    return day.videos.map(video);
  });
  const weeks = groupBySlots(dayLines.length, rhythm && rhythm.some(Boolean) ? rhythm : [1, 1, 1, 1, 1, 1, 1]).map(({ start, size }) => ({ start, size }));
  const thumbs = [
    ...(plan.preview || []).map(id => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`),
    ...(days || []).flatMap(d => d.videos).map(v => ytThumb(v.externalId)).filter((u): u is string => Boolean(u)),
  ];

  return (
    <>
      <button type="button" className="ppx-x" onClick={onClose} aria-label={t('library.close')}><X size={18} /></button>
      <div className="ppx">
        <aside className="ppx-side">
          <button type="button" className="fpl-back ppx-back" onClick={onBack} aria-label={t('free_plans.back')} title={t('free_plans.back')}>
            <ArrowLeft size={18} /><span>{t('free_plans.back')}</span>
          </button>
          <PlaylistCover cover={plan.coverUrl} thumbs={thumbs} />
          {catsOf(plan).length > 0 && <div className="ppx-badges">{catsOf(plan).map(c => <span key={c} className="ppx-badge ppx-badge--kind">{categoryLabel(c)}</span>)}</div>}
          <h1 className="ppx-title">{plan.name}</h1>
          <PlanFacts plan={plan} className="pf--preview" />
          <PlanStats plan={plan} />
          <p className="ppx-desc">{summary}</p>
          {topTags.length > 0 && <div className="fpl-tags">{topTags.map(tag => <span key={tag}>{tag}</span>)}</div>}
          {/* The longer description is in the plan's own language: shown only when that's the app's. */}
          {plan.description && plan.description !== summary && ((plan.languages || [])[0] || 'en') === (i18n.language?.startsWith('pl') ? 'pl' : 'en')
            && <p className="ppx-desc">{plan.description}</p>}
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
        </aside>
        <section className="ppx-list" aria-label={t('free_plans.days_title', { count: plan.stats.workouts })}>
          {failed && <div className="fpl-state"><WifiOff size={20} />{t('free_plans.preview_failed')}</div>}
          {!days && !failed && <div className="fpl-state"><RefreshCw size={20} className="fpl-spin" />{t('free_plans.loading')}</div>}
          {days && <PlaylistDays days={dayLines.map((lines, i) => ({ key: String(i), lines }))} weeks={weeks} />}
        </section>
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
