/**
 * A row of the newest free plans on the Plans page, so they're found without
 * knowing where to look. Tapping one opens its preview; "Browse all" opens the
 * library. Closable: the choice is kept per profile, and the library offers to
 * bring it back. Shows nothing while loading, offline, or with no plans.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, X } from 'lucide-react';
import { FreePlan, PlanCover, PlanStats } from './FreePlansLibrary';
import { appLangCode, inLanguageFirst } from '../../lib/planLanguage';
import { currentPlans } from '../../lib/planSeasons';
import PlanFacts from './PlanFacts';
import ScrollRow from '../home/ScrollRow';
import '../../styles/freeplans.css';


export default function FreePlansStrip({ count = 4, onOpen, onBrowse, onHide }: {
  /** How many plans: four in a row on the Plans page, more where the row scrolls. */
  count?: number;
  /** Open the library on one plan's preview. */
  onOpen: (slug: string) => void;
  onBrowse: () => void;
  /** The ×: on the Plans page. Home hides its sections from Customise instead, so it passes none. */
  onHide?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [plans, setPlans] = useState<FreePlan[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/free-plans')
      .then(res => (res.ok ? res.json() : Promise.reject()))
      .then(data => { if (live) setPlans(Array.isArray(data.plans) ? data.plans : []); })
      .catch(() => { if (live) setPlans([]); });
    return () => { live = false; };
  }, []);

  const pl = i18n.language?.startsWith('pl');
  // The feed lists the newest first; plans in the app's language lead. Past holidays' stay in the library.
  const shown = inLanguageFirst(currentPlans(plans || []), appLangCode(i18n.language)).slice(0, count);
  if (shown.length === 0) return null;

  return (
    <section className="fps" aria-label={t('free_plans.title')}>
      <div className="fps-head">
        <h3 className="rx-section-title">{t('free_plans.strip_title')}</h3>
        <button type="button" className="rx-link" onClick={onBrowse}>{t('free_plans.view_all')}</button>
        {onHide && (
          <button type="button" className="fps-close" onClick={onHide} aria-label={t('free_plans.strip_hide')} title={t('free_plans.strip_hide')}>
            <X size={16} />
          </button>
        )}
      </div>
      <ScrollRow className="fps-row">
        {shown.map(p => (
          <button key={p.slug} type="button" className="fps-card" onClick={() => onOpen(p.slug)}>
            <span className="fpl-cover fps-cover">
              <PlanCover plan={p} />
              {p.ownPlanId && <span className="fpl-owned"><Check size={13} /><span>{t('free_plans.in_your_plans')}</span></span>}
            </span>
            <span className="fps-body">
              <span className="fps-name">{p.name}</span>
              <PlanFacts plan={p} />
              <span className="fps-sum">{(pl && p.summary.pl) || p.summary.en}</span>
              <PlanStats plan={p} />
            </span>
          </button>
        ))}
      </ScrollRow>
    </section>
  );
}
