import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarPlus } from 'lucide-react';
import { PlanThumb, planThumbEmpty } from '../plans/PlanCards';
import QuickPlanPicker from '../plans/QuickPlanPicker';
import StartPlanSheet, { Slot } from '../plans/StartPlanSheet';
import { useToday } from '../../lib/dates';
import { notify } from '../../lib/notify';

interface PlanRow {
  id: string;
  name: string;
  background_image?: string | null;
  background_blur?: number;
  preview_thumbs?: string[];
  workout_count?: number;
  is_favorite?: number;
  uploaded_at?: string;
}

/** Plans shown as cards; the rest are behind "All my plans". */
const SHOWN = 4;

/**
 * The calendar with no plan running: start one of yours from here (the same start
 * sheet as on Plans), or, with none yet, go and add one.
 */
export default function NoPlan({ onStarted }: { onStarted: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const today = useToday();
  const [plans, setPlans] = useState<PlanRow[] | null>(null);
  const [picking, setPicking] = useState(false);
  const [startId, setStartId] = useState<string | null>(null);

  const load = () => fetch('/api/plan')
    .then(r => r.json())
    .then(data => setPlans(Array.isArray(data) ? data : []))
    .catch(() => setPlans([]));
  useEffect(() => { load(); }, []);

  const start = async (id: string, slot: Slot, startDate: string) => {
    setStartId(null);
    try {
      const res = await fetch(`/api/plan/activate/${id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ startDate, slot }),
      });
      const data = await res.json();
      if (!data.success) throw new Error();
      // A plan you'd finished starts over: say so, and that the first time is kept.
      if (data.restarted) notify(t('plans.restarted_notice'), 'ok');
      onStarted();
    } catch {
      notify(t('plans.failed_activate'));
    }
  };

  if (!plans) return null;

  const cards = [...plans]
    .sort((a, b) => (b.is_favorite || 0) - (a.is_favorite || 0) || (b.uploaded_at || '').localeCompare(a.uploaded_at || ''))
    .map(p => ({
      id: p.id,
      name: p.name,
      cover: p.background_image || null,
      blur: Boolean(p.background_blur),
      thumbs: (p.preview_thumbs || []).map(path => `/thumbnails/${path}`),
      workoutCount: p.workout_count ?? 0,
      favorite: p.is_favorite === 1,
      addedAt: p.uploaded_at || '',
    }));
  const starting = cards.find(p => p.id === startId);

  return (
    <div className="cal-none">
      <span className="cal-none-icon"><CalendarPlus size={24} /></span>
      <h2>{t('calendar.none_title')}</h2>
      <p>{t(cards.length ? 'calendar.none_pick' : 'calendar.none_add')}</p>

      {cards.length > 0 && (
        <div className="cal-none-plans">
          {cards.slice(0, SHOWN).map(p => (
            <button key={p.id} type="button" className="cal-none-plan" onClick={() => setStartId(p.id)}>
              <span className={`cal-none-cover${planThumbEmpty(p.cover, p.thumbs) ? ' is-empty' : ''}`}>
                <PlanThumb cover={p.cover} blur={p.blur} thumbs={p.thumbs} />
              </span>
              <span className="cal-none-name">{p.name}</span>
              <span className="cal-none-meta">{t('plans.workout_count', { count: p.workoutCount })}</span>
            </button>
          ))}
        </div>
      )}

      <div className="cal-none-actions">
        {cards.length > SHOWN && (
          <button type="button" className="rx-btn rx-btn--primary" onClick={() => setPicking(true)}>{t('calendar.none_all')}</button>
        )}
        {cards.length === 0 && (
          <button type="button" className="rx-btn rx-btn--primary" onClick={() => navigate('/plans')}>{t('calendar.none_go')}</button>
        )}
        <button type="button" className="rx-btn" onClick={() => navigate('/plans?free=all')}>{t('calendar.none_free')}</button>
      </div>

      {picking && (
        <QuickPlanPicker
          plans={cards}
          onPick={id => { setPicking(false); setStartId(id); }}
          onClose={() => setPicking(false)}
          onOpenFree={slug => navigate(`/plans?free=${slug ?? 'all'}`)}
          onAddFree={async id => { setPicking(false); await load(); setStartId(id); }}
        />
      )}
      {starting && (
        <StartPlanSheet
          plan={{ ...starting, equipment: [], hasExternal: false, completions: 0 }}
          occupied={{ main: null, extra: null }}
          defaultSlot="main"
          defaultDate={today}
          onClose={() => setStartId(null)}
          onConfirm={(slot, date) => start(starting.id, slot, date)}
        />
      )}
    </div>
  );
}
