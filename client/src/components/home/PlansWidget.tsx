import { CoverCollage } from '../plans/PlanCards';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import ScrollRow from './ScrollRow';
import { Heart, ListChecks } from 'lucide-react';

interface PlanRow { id: string; name: string; is_favorite?: number; uploaded_at?: string; background_image?: string | null; background_blur?: number; workout_count?: number; is_active?: number; preview_thumbs?: string[] }

/** Your favourite plans, or your newest ones: one tap from opening. */
export default function PlansWidget({ mode }: { mode: 'favourites' | 'latest' }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [plans, setPlans] = useState<PlanRow[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/plan').then(r => r.json()).then(data => { if (live) setPlans(Array.isArray(data) ? data : []); }).catch(() => live && setPlans([]));
    return () => { live = false; };
  }, []);

  const list = (plans || [])
    .filter(p => mode === 'latest' || p.is_favorite)
    .sort((a, b) => (mode === 'latest' ? String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || '')) : 0))
    .slice(0, 16);

  return (
    <section>
      <div className="dash-section-head">
        <h3 className="rx-section-title">{t(mode === 'latest' ? 'home.plans_latest' : 'home.plans_favourites')}</h3>
        <button type="button" className="rx-link" onClick={() => navigate('/plans')}>{t('nav.plans')}</button>
      </div>
      {plans && list.length === 0 ? (
        <div className="rx-card hw-empty"><Heart size={16} />{t(mode === 'latest' ? 'home.plans_none' : 'home.plans_no_favourites')}</div>
      ) : (
        <ScrollRow className="hw-plans">
          {list.map(p => (
            <button key={p.id} type="button" className="hw-plan" onClick={() => navigate(`/plans?open=${encodeURIComponent(p.id)}`)}>
              <span className="hw-plan-cover">
                {p.background_image
                  ? <img src={p.background_image} alt="" loading="lazy" className={p.background_blur ? 'is-blurred' : ''} />
                  : p.preview_thumbs?.length
                    ? <CoverCollage thumbs={p.preview_thumbs.map(path => `/thumbnails/${path}`)} />
                    : <ListChecks size={22} />}
                {p.is_favorite ? <span className="hw-plan-fav"><Heart size={12} fill="currentColor" /></span> : null}
              </span>
              <span className="hw-plan-name">{p.name}</span>
              <span className="hw-plan-meta">{t('plans.workout_count', { count: p.workout_count || 0 })}</span>
            </button>
          ))}
        </ScrollRow>
      )}
    </section>
  );
}
