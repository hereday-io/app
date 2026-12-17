import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Deal } from './types';
import { comparePipeline, raceCountdown } from './pipeline';

const deal = (slug: string, over: Partial<Deal> = {}): Deal =>
  ({
    slug,
    stage: 'new',
    effective_stage: 'new',
    is_due: false,
    next_step_at: null,
    race_date: null,
    tier: 1,
    created_at: '2026-12-01T00:00:00Z',
    ...over,
  }) as Deal;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 17, 9, 0));
});
afterEach(() => vi.useRealTimers());

describe('comparePipeline', () => {
  it('puts due follow-ups first, then upcoming races soonest-first, then undated, then past', () => {
    const rows = [
      deal('past-recent', { race_date: '2026-12-12' }),
      deal('later', { race_date: '2027-03-01' }),
      deal('undated-old', { created_at: '2026-10-01T00:00:00Z' }),
      deal('due-newer', { is_due: true, next_step_at: '2026-12-10', race_date: '2027-01-20' }),
      deal('soon', { race_date: '2027-01-02' }),
      deal('past-old', { race_date: '2026-11-01' }),
      deal('undated-new', { created_at: '2026-12-10T00:00:00Z' }),
      deal('due-oldest', { is_due: true, next_step_at: '2026-10-31', race_date: '2027-02-01' }),
    ];
    expect(rows.sort(comparePipeline).map((d) => d.slug)).toEqual([
      'due-oldest',
      'due-newer',
      'soon',
      'later',
      'undated-new',
      'undated-old',
      'past-recent',
      'past-old',
    ]);
  });

  it('breaks a race-date tie on tier', () => {
    const rows = [deal('t2', { race_date: '2027-01-02', tier: 2 }), deal('t1', { race_date: '2027-01-02', tier: 1 })];
    expect(rows.sort(comparePipeline).map((d) => d.slug)).toEqual(['t1', 't2']);
  });
});

describe('raceCountdown', () => {
  it('counts down in days, then weeks, and stays quiet past 90 days', () => {
    expect(raceCountdown(deal('a', { race_date: '2026-12-17' }))).toEqual({ text: 'race today', tone: 'soon' });
    expect(raceCountdown(deal('a', { race_date: '2026-12-27' }))).toEqual({ text: 'in 10d', tone: 'soon' });
    expect(raceCountdown(deal('a', { race_date: '2027-01-02' }))).toEqual({ text: 'in 2 wk', tone: 'soon' });
    expect(raceCountdown(deal('a', { race_date: '2027-02-20' }))).toEqual({ text: 'in 9 wk', tone: 'later' });
    expect(raceCountdown(deal('a', { race_date: '2027-06-01' }))).toBeNull();
    expect(raceCountdown(deal('a'))).toBeNull();
  });

  it('flags a race that already ran only while the deal is still open', () => {
    expect(raceCountdown(deal('a', { race_date: '2026-12-12', stage: 'sent', effective_stage: 'sent' }))).toEqual({
      text: 'race passed',
      tone: 'passed',
    });
    expect(raceCountdown(deal('a', { race_date: '2026-12-12', stage: 'closed', effective_stage: 'closed' }))).toBeNull();
    expect(raceCountdown(deal('a', { race_date: '2026-12-12', effective_stage: 'paid' }))).toBeNull();
  });
});
