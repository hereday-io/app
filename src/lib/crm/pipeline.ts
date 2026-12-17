import type { Deal } from './types.ts';
import type { EffectiveStage } from './vocab.ts';
import { daysUntil } from './format.ts';

export const CUSTOMER_STAGES: EffectiveStage[] = ['signed_up', 'published', 'paid'];
export const IN_CONVERSATION: EffectiveStage[] = ['sent', 'followed_up', 'replied'];

/** Still being worked: not closed, not already a customer. */
export const isOpenLead = (d: Pick<Deal, 'stage' | 'effective_stage'>) =>
  d.stage !== 'closed' && !CUSTOMER_STAGES.includes(d.effective_stage);

/**
 * What to work first: follow-ups that are due (most overdue first), then
 * races coming up (soonest first, since the race date is the deadline),
 * then deals with no date, then races already run (most recent first).
 */
const bucket = (d: Deal) => {
  if (d.is_due) return 0;
  const days = daysUntil(d.race_date);
  if (days === null) return 2;
  return days >= 0 ? 1 : 3;
};

const asc = (a: string | null, b: string | null) => (a ?? '\uffff').localeCompare(b ?? '\uffff');

export const comparePipeline = (a: Deal, b: Deal): number => {
  const ba = bucket(a);
  const bb = bucket(b);
  if (ba !== bb) return ba - bb;
  switch (ba) {
    case 0:
      return asc(a.next_step_at, b.next_step_at) || asc(a.race_date, b.race_date);
    case 1:
      return asc(a.race_date, b.race_date) || (a.tier ?? 9) - (b.tier ?? 9);
    case 2:
      return b.created_at.localeCompare(a.created_at);
    default:
      return asc(b.race_date, a.race_date);
  }
};

export interface RaceCountdown {
  text: string;
  tone: 'passed' | 'soon' | 'later';
}

/**
 * How long until race day, for the row under the race name. A race that
 * has already run is flagged only while the deal is still open: that
 * deal needs closing, not chasing.
 */
export const raceCountdown = (d: Pick<Deal, 'race_date' | 'stage' | 'effective_stage'>): RaceCountdown | null => {
  const days = daysUntil(d.race_date);
  if (days === null) return null;
  if (days < 0) return isOpenLead(d) ? { text: 'race passed', tone: 'passed' } : null;
  if (days === 0) return { text: 'race today', tone: 'soon' };
  if (days > 90) return null;
  return { text: days < 14 ? `in ${days}d` : `in ${Math.round(days / 7)} wk`, tone: days <= 21 ? 'soon' : 'later' };
};
