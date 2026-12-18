import { describe, expect, it } from 'vitest';
import { canEmail, unsubscribedBy } from './optOut';

// Noon local, so the calendar day is the same in every time zone.
const OUT = new Date(2026, 11, 18, 12).toISOString();

describe('canEmail', () => {
  it('needs neither do not contact nor an unsubscribe', () => {
    expect(canEmail({ is_dnc: false, email_opted_out_at: null })).toBe(true);
    expect(canEmail({ is_dnc: true, email_opted_out_at: null })).toBe(false);
    expect(canEmail({ is_dnc: false, email_opted_out_at: OUT })).toBe(false);
  });
});

describe('unsubscribedBy', () => {
  it('blocks the day they unsubscribed and after, not before', () => {
    const deal = { is_dnc: false, email_opted_out_at: OUT };
    expect(unsubscribedBy(deal, '2026-12-17')).toBe(false);
    expect(unsubscribedBy(deal, '2026-12-18')).toBe(true);
    expect(unsubscribedBy(deal, '2027-01-02')).toBe(true);
  });
  it('is false for someone who never unsubscribed', () => {
    expect(unsubscribedBy({ is_dnc: false, email_opted_out_at: null }, '2026-12-18')).toBe(false);
  });
});
