/**
 * A free plan's at-a-glance facts, as small chips: its level (1–3 bars, so it
 * reads the same in any language), what it focuses on, and the flags that
 * apply — Light, No equipment, No jumping. Themes come from the catalogue's
 * video tags.
 */
import { useTranslation } from 'react-i18next';
import { Leaf } from 'lucide-react';
import { useMetaLabels } from '../../lib/labels';

export const PLAN_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type PlanFlag = 'light' | 'noEquipment' | 'noJumping';
export const PLAN_FLAGS: PlanFlag[] = ['light', 'noEquipment', 'noJumping'];

export interface PlanFactsData {
  level?: string | null;
  focus?: string[];
  light?: boolean;
  noEquipment?: boolean;
  noJumping?: boolean;
  tags?: { themes?: string[] };
}

/** Three bars, as many filled as the level is high. */
export function LevelBars({ level }: { level: string }) {
  const filled = PLAN_LEVELS.indexOf(level as typeof PLAN_LEVELS[number]) + 1;
  return (
    <svg className="pf-bars" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      {[0, 1, 2].map(i => (
        <rect key={i} x={i * 4.5} y={8 - i * 3.5} width="3" height={4 + i * 3.5} rx="1" className={i < filled ? 'is-on' : ''} />
      ))}
    </svg>
  );
}

export default function PlanFacts({ plan, className = '' }: { plan: PlanFactsData; className?: string }) {
  const { t } = useTranslation();
  const labels = useMetaLabels();
  const flags = PLAN_FLAGS.filter(f => plan[f]);
  const focus = plan.focus || [];
  const themes = plan.tags?.themes || [];
  if (!plan.level && focus.length === 0 && flags.length === 0 && themes.length === 0) return null;
  return (
    <span className={`pf ${className}`}>
      {plan.level && (
        <span className="pf-chip pf-chip--level"><LevelBars level={plan.level} />{labels.level(plan.level)}</span>
      )}
      {focus.length > 0 && <span className="pf-chip">{focus.map(v => labels.bodyPart(v)).join(' · ')}</span>}
      {themes.map(theme => (
        <span key={theme} className="pf-chip pf-chip--theme">{labels.theme(theme)}</span>
      ))}
      {flags.map(f => (
        <span key={f} className={`pf-chip pf-chip--flag${f === 'light' ? ' pf-chip--light' : ''}`}>
          {f === 'light' && <Leaf size={12} />}{t(`free_plans.flag_${f}`)}
        </span>
      ))}
    </span>
  );
}
