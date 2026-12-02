import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useMetaLabels } from '../../lib/labels';

interface Entry { completedDate: string; workoutId?: string | null; workoutName?: string | null; id: string; durationSeconds?: number | null; trainingType?: string[] }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** The Log's Breakdown in small: this week (or month) in three numbers and what you trained most. */
export default function BreakdownWidget({ range }: { range: 'week' | 'month' }) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const navigate = useNavigate();
  const [entries, setEntries] = useState<Entry[] | null>(null);

  useEffect(() => {
    let live = true;
    fetch('/api/profile/history').then(r => r.json()).then(d => { if (live) setEntries(d.entries || []); }).catch(() => live && setEntries([]));
    return () => { live = false; };
  }, []);

  const data = useMemo(() => {
    const now = new Date();
    const start = range === 'week'
      ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7))
      : new Date(now.getFullYear(), now.getMonth(), 1);
    const from = iso(start);
    const inRange = (entries || []).filter(e => e.completedDate >= from && e.completedDate <= iso(now));
    const workouts = new Set(inRange.map(e => `${e.completedDate}|${e.workoutId || e.workoutName || e.id}`)).size;
    const days = new Set(inRange.map(e => e.completedDate)).size;
    const minutes = Math.round(inRange.reduce((s, e) => s + (e.durationSeconds || 0), 0) / 60);
    const counts = new Map<string, number>();
    for (const e of inRange) for (const v of e.trainingType || []) counts.set(v, (counts.get(v) || 0) + 1);
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
    return { workouts, days, minutes, top, max: top[0]?.[1] || 1 };
  }, [entries, range]);

  return (
    <section>
      <div className="dash-section-head">
        <h3 className="rx-section-title">{t(range === 'week' ? 'home.breakdown_week' : 'home.breakdown_month')}</h3>
        <button type="button" className="rx-link" onClick={() => navigate('/profile')}>{t('nav.profile')}</button>
      </div>
      <div className="rx-card hw-bd">
        <div className="hw-bd-stats">
          <div><b>{data.workouts}</b><span>{t('home.bd_workouts', { count: data.workouts })}</span></div>
          <div><b>{data.days}</b><span>{t('home.bd_days', { count: data.days })}</span></div>
          <div><b>{data.minutes}</b><span>{t('calendar.duration_min')}</span></div>
        </div>
        {data.top.length > 0 ? (
          <ul className="hw-bd-bars">
            {data.top.map(([key, n]) => (
              <li key={key}>
                <span className="hw-bd-label">{labels.trainingType(key)}</span>
                <span className="hw-bd-track"><i style={{ width: `${(n / data.max) * 100}%` }} /></span>
                <span className="hw-bd-n">{n}</span>
              </li>
            ))}
          </ul>
        ) : entries && <p className="hw-bd-none">{t('home.bd_none')}</p>}
      </div>
    </section>
  );
}
