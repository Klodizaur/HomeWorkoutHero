/**
 * Pick a plan for an empty slot without scrolling the whole page:
 * favourites and the newest plans up front, or type to find any plan. Below
 * them, a few free plans not added yet and a way into the whole Free plans
 * library. Picking one of yours hands over to the usual start sheet (slot and
 * start date); a free plan opens its preview in the library, or its Add button
 * adds it straight away and goes on to the same start sheet.
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Heart, Library, Search } from 'lucide-react';
import { FreePlan, PlanCover, QuickAddButton } from './FreePlansLibrary';
import { appLangCode, inLanguageFirst } from '../../lib/planLanguage';
import { currentPlans } from '../../lib/planSeasons';
import { PlanThumb, planThumbEmpty } from './PlanCards';
import Modal, { CloseButton } from '../modal/Modal';
import '../../styles/plans.css';

export interface QuickPlan {
  id: string;
  name: string;
  cover: string | null;
  blur: boolean;
  /** Its first video pictures, for a collage when it has no cover. */
  thumbs?: string[];
  workoutCount: number;
  favorite: boolean;
  /** When it was added, for "Recently added". */
  addedAt: string;
}

const SECTION_SIZE = 6;
/** Free plans shown here; the rest are a tap away in the library. */
const FREE_SIZE = 4;

export default function QuickPlanPicker({ plans, onPick, onClose, onOpenFree, onAddFree }: {
  plans: QuickPlan[];
  onPick: (id: string) => void;
  onClose: () => void;
  /** Open the Free plans library: on one plan's preview, or (null) the whole list. */
  onOpenFree?: (slug: string | null) => void;
  /** A free plan was added from here: start it (the usual start sheet). */
  onAddFree?: (planId: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState('');
  const needle = query.trim().toLowerCase();
  const [free, setFree] = useState<FreePlan[]>([]);
  useEffect(() => {
    if (!onOpenFree) return;
    let cancelled = false;
    fetch('/api/free-plans')
      .then(r => (r.ok ? r.json() : { plans: [] }))
      .then(data => { if (!cancelled) setFree(data.plans || []); })
      .catch(() => { /* offline: the section just doesn't show */ });
    return () => { cancelled = true; };
  }, [onOpenFree]);
  const lang = i18n.language?.startsWith('pl') ? 'pl' : 'en';
  // Ones not added yet, in the app's language first, then newest first; matching the search too, when there is one.
  // Past holidays' plans are only found by searching, never suggested.
  const freeShown = useMemo(() => inLanguageFirst((needle ? free : currentPlans(free))
    .filter(p => !p.ownPlanId)
    .filter(p => !needle || [p.name, p.summary.en, p.summary.pl].some(s => s?.toLowerCase().includes(needle)))
    .sort((a, b) => (b.added || '').localeCompare(a.added || '')), appLangCode(i18n.language))
    .slice(0, FREE_SIZE), [free, needle, i18n.language]);

  const sections = useMemo(() => {
    if (needle) {
      return [{ key: 'results', title: t('plans.quick_results'), items: plans.filter(p => p.name.toLowerCase().includes(needle)) }];
    }
    const favorites = plans.filter(p => p.favorite).slice(0, SECTION_SIZE);
    const recent = [...plans]
      .filter(p => !p.favorite)
      .sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''))
      .slice(0, SECTION_SIZE);
    return [
      { key: 'fav', title: t('plans.favorites'), items: favorites },
      { key: 'recent', title: t('plans.quick_recent'), items: recent },
    ].filter(s => s.items.length > 0);
  }, [plans, needle, t]);

  return (
    <Modal width={520} onClose={onClose} label={t('plans.quick_title')}>
      <div className="md-head">
        <div className="md-head-text">
          <h2 className="md-title">{t('plans.quick_title')}</h2>
        </div>
        <CloseButton onClick={onClose} />
      </div>
      <div className="md-body pl-quick">
        <label className="pl-search">
          <Search size={18} />
          <input
            autoFocus
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('plans.search_placeholder')}
            aria-label={t('plans.search_placeholder')}
          />
        </label>
        {sections.length === 0 && freeShown.length === 0 && <p className="pl-quick-none">{t('plans.no_match')}</p>}
        {sections.map(section => (
          <section key={section.key} className="pl-quick-section">
            <h3>{section.title}</h3>
            <div className="pl-quick-list">
              {section.items.map(p => (
                <button key={p.id} type="button" className="pl-quick-item" onClick={() => onPick(p.id)}>
                  <span className={`pl-quick-thumb${planThumbEmpty(p.cover, p.thumbs) ? ' is-empty' : ''}`}>
                    <PlanThumb cover={p.cover} blur={p.blur} thumbs={p.thumbs} />
                  </span>
                  <span className="pl-quick-text">
                    <span className="pl-quick-name">{p.name}</span>
                    <span className="pl-quick-meta">{t('plans.workout_count', { count: p.workoutCount })}</span>
                  </span>
                  {p.favorite && <Heart size={15} className="pl-quick-heart" aria-hidden />}
                </button>
              ))}
            </div>
          </section>
        ))}
        {onOpenFree && (
          <section className="pl-quick-section">
            <h3>{t('free_plans.title')}</h3>
            {freeShown.length > 0 && (
              <div className="pl-quick-list">
                {freeShown.map(p => (
                  <div key={p.slug} className="pl-quick-free">
                    <button type="button" className={`pl-quick-item${onAddFree ? ' has-add' : ''}`} onClick={() => onOpenFree(p.slug)}>
                      <span className="pl-quick-thumb pl-quick-thumb--free"><PlanCover plan={p} /></span>
                      <span className="pl-quick-text">
                        <span className="pl-quick-name">{p.name}</span>
                        <span className="pl-quick-meta">{(lang === 'pl' && p.summary.pl) || p.summary.en}</span>
                      </span>
                      {!onAddFree && <ChevronRight size={16} className="pl-quick-go" aria-hidden />}
                    </button>
                    {onAddFree && <QuickAddButton plan={p} onAdded={onAddFree} className="fpl-quick-add--row" />}
                  </div>
                ))}
              </div>
            )}
            <button type="button" className="pl-quick-browse" onClick={() => onOpenFree(null)}>
              <Library size={17} />
              <span>{t('plans.quick_browse_free')}</span>
              <ChevronRight size={16} />
            </button>
          </section>
        )}
      </div>
    </Modal>
  );
}
