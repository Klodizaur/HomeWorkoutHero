import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import PausedIcon from './PausedIcon';
import { notify } from '../lib/notify';
import { confirmEndBreak, EasyInfo, endTakeItEasy } from '../lib/takeItEasy';
import '../styles/take-it-easy.css';

/**
 * While a Take it easy break runs (or is coming up): which day of it this is,
 * what today holds, when the plan picks up, and a way back early.
 * Shown on Home and on the Calendar.
 */
export default function EasyBanner({ easy, mainPlanName, todayName, onChanged }: {
  easy: EasyInfo;
  mainPlanName: string;
  /** Today's lighter workout, if the break has one today. */
  todayName?: string | null;
  onChanged: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const fmt = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'short' });
  const running = easy.day >= 1;

  const finish = async () => {
    if (!(await confirmEndBreak(t, easy, mainPlanName))) return;
    setBusy(true);
    const ok = await endTakeItEasy();
    setBusy(false);
    if (!ok) { notify(t('easy.err_generic')); return; }
    notify(running ? t('easy.ended', { plan: mainPlanName }) : t('easy.cancelled'), 'ok');
    onChanged();
  };

  return (
    <aside className="tie-banner" aria-live="polite">
      <span className={`tie-banner-icon is-${easy.reason ?? 'easy'}`}><PausedIcon reason={easy.reason ?? 'easy'} size={20} /></span>
      <div className="tie-banner-text">
        <strong>{running
          ? t(`easy.banner_now_${easy.reason ?? 'easy'}`, { day: easy.day, days: easy.days })
          : t(`easy.banner_soon_${easy.reason ?? 'easy'}`, { date: fmt(easy.start) })}</strong>
        <span>
          {!running
            // Not started yet: today is an ordinary day, so say so.
            ? t(easy.planName ? 'easy.banner_soon_with' : 'easy.banner_soon_rest', { count: easy.days, easyPlan: easy.planName ?? '', plan: mainPlanName, date: fmt(easy.resumes) })
            : todayName
              ? t('easy.banner_plan', { easy: todayName, plan: mainPlanName, date: fmt(easy.resumes) })
              : t(easy.planName ? 'easy.banner_with' : 'easy.banner_rest', { easyPlan: easy.planName ?? '', plan: mainPlanName, date: fmt(easy.resumes) })}
        </span>
        <div className="tie-banner-track" aria-hidden="true">
          {Array.from({ length: easy.days }, (_, i) => (
            <i key={i} className={i + 1 < easy.day ? 'is-past' : i + 1 === easy.day ? 'is-now' : ''} />
          ))}
        </div>
      </div>
      <button type="button" className="tie-banner-btn" disabled={busy} onClick={finish}>
        {running ? t('easy.back') : t('easy.back_soon')}
      </button>
    </aside>
  );
}

/**
 * On a calendar day from today on: swap the days from here for a lighter
 * plan (or rest), and come back to this plan after. Nothing while a break
 * is on: the banner above has it.
 */
export function SwapDaysCard({ date, today, easy, onSwap }: {
  date: string;
  today: string;
  easy: EasyInfo | null;
  onSwap: (date: string) => void;
}) {
  const { t, i18n } = useTranslation();
  if (date < today) return null;
  const fmt = (iso: string) =>
    new Date(`${iso}T12:00:00`).toLocaleDateString(i18n.language, { weekday: 'long', day: 'numeric', month: 'short' });
  // A break already on: the banner at the top of the calendar says so, with its way back.
  if (easy) return null;
  return (
    <button type="button" className="tie-swap" onClick={() => onSwap(date)}>
      <span className="tie-swap-icon"><RefreshCw size={18} /></span>
      <span className="tie-swap-text">
        <strong>{t('easy.swap_title')}</strong>
        <span>{t('easy.swap_text', { date: fmt(date) })}</span>
      </span>
      <span className="tie-swap-go">{t('easy.swap_go')}</span>
    </button>
  );
}
