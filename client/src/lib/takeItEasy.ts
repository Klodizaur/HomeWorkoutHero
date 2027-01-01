/**
 * Take it easy, client side: the plan slots (a break is a third one), and
 * what the schedule says about a break that's running or coming up.
 * See server/src/takeItEasy.ts.
 */
import type { TFunction } from 'i18next';
import { confirmDialog } from './confirm';

export type Slot = 'main' | 'extra' | 'break';

export interface EasyInfo {
  start: string;
  until: string;
  days: number;
  /** 1-based day of the break; 0 while it hasn't started yet. */
  day: number;
  resumes: string;
  planId: string | null;
  planName: string | null;
  /** Why: 'easy', 'unwell' or 'period'. */
  reason?: string;
}

/** "Main" / "Extra" / "Take it easy", as the soft pills say it. */
export const slotLabelKey = (slot: string | null | undefined) =>
  slot === 'extra' ? 'plans.slot_extra' : slot === 'break' ? 'easy.slot' : 'plans.slot_main';

/** The same, short enough in every language to share a line with the date and the video count. */
export const cardSlotKey = (slot: string | null | undefined) =>
  slot === 'extra' ? 'dashboard.card_extra' : slot === 'break' ? 'easy.slot' : 'dashboard.card_main';

/** The calendar's badge wording for a slot. */
export const calendarSlotKey = (slot: string | null | undefined) =>
  slot === 'main' ? 'calendar.plan_main' : slot === 'break' ? 'easy.slot' : 'calendar.plan_extra';

export function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Back to the plan early. Resolves true when it worked. */
export async function endTakeItEasy(): Promise<boolean> {
  try {
    const res = await fetch('/api/schedule/take-it-easy/end', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Ask before ending a break: say what's left of it, and that the plan carries
 * on from today. Resolves true to go ahead.
 */
export function confirmEndBreak(t: TFunction, easy: EasyInfo | null, mainPlanName: string): Promise<boolean> {
  const running = Boolean(easy && easy.day >= 1);
  // Ending a running break also gives today back to the plan.
  const left = easy ? (running ? easy.days - easy.day + 1 : easy.days) : 0;
  return confirmDialog({
    title: t(running ? 'easy.confirm_back_title' : 'easy.confirm_cancel_title', { plan: mainPlanName }),
    message: t(running ? 'easy.confirm_back_text' : 'easy.confirm_cancel_text', { plan: mainPlanName, count: left }),
    confirmLabel: t(running ? 'easy.back' : 'easy.back_soon'),
    cancelLabel: t('easy.keep_break'),
  });
}
