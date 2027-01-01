/**
 * Home's layout: which sections show, in what order, and each one's own
 * settings. Each profile keeps its own (settings: home_layout). Sections added
 * in later versions turn up at the end; the optional widgets start switched off.
 * Today's workout always comes first: it can be switched off, but not moved.
 */
export type HomeSectionId = 'today' | 'upcoming' | 'collection' | 'recent' | 'free_plans' | 'plans' | 'breakdown';

export const HOME_SECTIONS: HomeSectionId[] = ['today', 'upcoming', 'collection', 'recent', 'free_plans', 'plans', 'breakdown'];

/** Widgets you add yourself: hidden until you do. */
export const EXTRA_SECTIONS = new Set<HomeSectionId>(['plans', 'breakdown']);

export const UPCOMING_COUNTS = [2, 3, 5, 7] as const;

export interface HomeSettings {
  /**
   * `columns`: on a wide screen, the section after Upcoming sits beside it instead of below.
   * `plans`: every running plan's days together, or only the plan Home is showing.
   */
  upcoming: { count: number; layout: 'rows' | 'columns'; plans: 'both' | 'viewed' };
  collection: { pinned: string[] };
  plans: { mode: 'favourites' | 'latest' };
  breakdown: { range: 'week' | 'month' };
}

export interface HomeLayout {
  order: HomeSectionId[];
  hidden: HomeSectionId[];
  settings: HomeSettings;
}

export const DEFAULT_SETTINGS: HomeSettings = {
  upcoming: { count: 2, layout: 'rows', plans: 'both' },
  collection: { pinned: [] },
  plans: { mode: 'favourites' },
  breakdown: { range: 'week' },
};

export const DEFAULT_HOME_LAYOUT: HomeLayout = {
  order: [...HOME_SECTIONS],
  hidden: HOME_SECTIONS.filter(id => EXTRA_SECTIONS.has(id)),
  settings: DEFAULT_SETTINGS,
};

const isSection = (v: unknown): v is HomeSectionId => typeof v === 'string' && (HOME_SECTIONS as string[]).includes(v);

function normalizeSettings(raw: unknown): HomeSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as any;
  const count = Math.round(Number(v.upcoming?.count));
  const pinned = Array.isArray(v.collection?.pinned) ? v.collection.pinned.filter((p: unknown) => typeof p === 'string') : [];
  return {
    upcoming: {
      count: count >= 1 && count <= 14 ? count : DEFAULT_SETTINGS.upcoming.count,
      layout: v.upcoming?.layout === 'columns' ? 'columns' : 'rows',
      plans: v.upcoming?.plans === 'viewed' ? 'viewed' : 'both',
    },
    collection: { pinned: pinned.filter((p: string, i: number) => pinned.indexOf(p) === i).slice(0, 24) },
    plans: { mode: v.plans?.mode === 'latest' ? 'latest' : 'favourites' },
    breakdown: { range: v.breakdown?.range === 'month' ? 'month' : 'week' },
  };
}

/** A saved layout made safe: unknown names dropped, new sections added at the end. */
export function normalizeHomeLayout(raw: unknown): HomeLayout {
  if (!raw || typeof raw !== 'object') return DEFAULT_HOME_LAYOUT;
  const value = raw as { order?: unknown; hidden?: unknown; settings?: unknown };
  const order = (Array.isArray(value.order) ? value.order : []).filter(isSection);
  const unique: HomeSectionId[] = ['today', ...order.filter((id, i) => id !== 'today' && order.indexOf(id) === i)];
  const hidden = (Array.isArray(value.hidden) ? value.hidden : []).filter(isSection);
  const hiddenSet = new Set(hidden);
  for (const id of HOME_SECTIONS) {
    if (unique.includes(id)) continue;
    unique.push(id);
    // A widget this layout has never had starts hidden, ready to be added.
    if (EXTRA_SECTIONS.has(id)) hiddenSet.add(id);
  }
  return { order: unique, hidden: unique.filter(id => hiddenSet.has(id)), settings: normalizeSettings(value.settings) };
}
