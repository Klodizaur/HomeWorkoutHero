/** A frozen calendar day: the plan keeps running underneath, this just
 *  overrides what that day's card shows (see server/src/routes/schedule.ts). */
export type FreezeReason = 'unwell' | 'period' | 'freeze' | 'easy';

/** The reasons you can pick. 'easy' isn't one: Take it easy sets it. */
export const FREEZE_REASONS: FreezeReason[] = ['unwell', 'period', 'freeze'];

export const FREEZE_REASON_EMOJI: Record<FreezeReason, string> = {
  unwell: '🤒',
  period: '🩸',
  freeze: '❄️',
  easy: '🌿',
};

export function isFreezeReason(v: unknown): v is FreezeReason {
  return typeof v === 'string' && (FREEZE_REASONS as string[]).includes(v);
}

/**
 * Why a Take it easy break pauses the days. It sets how they're labelled and
 * which icon they get; the break works the same for each.
 */
export type BreakReason = 'easy' | 'unwell' | 'period';
export const BREAK_REASONS: BreakReason[] = ['easy', 'unwell', 'period'];

/** The calendar's word for a paused day, whether a break or a freeze made by hand. */
export const pausedLabelKey = (reason: string | null | undefined) =>
  reason === 'easy' ? 'easy.frozen_day' : reason === 'unwell' || reason === 'period' ? `calendar.freeze_reason_${reason}` : 'calendar.frozen';
