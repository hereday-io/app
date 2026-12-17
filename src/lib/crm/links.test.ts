import { describe, expect, it } from 'vitest';
import type { Deal, DealAccount, DealEvent } from './types';
import { dealLinks, gmailDraftUrl, gmailThreadUrl, splitLinks } from './links';

const deal = (over: Partial<Deal> = {}): Deal =>
  ({
    race_name: 'Woodstock Reindeer Run',
    town: 'Woodstock, IL',
    race_date: '2027-01-09',
    race_url: null,
    results_url: null,
    date_source_url: null,
    course_map_url: null,
    hereday_link: null,
    ...over,
  }) as Deal;

const event = (over: Partial<DealEvent>): DealEvent =>
  ({ event_id: 'e', name: 'Map', slug: 'map', status: 'published', ...over }) as DealEvent;

const kinds = (d: Deal, account: DealAccount | null = null, events: DealEvent[] = []) =>
  dealLinks({ deal: d, account, events }).map((l) => `${l.kind}:${l.href}`);

describe('dealLinks', () => {
  it('lists the research links in working order', () => {
    const d = deal({
      race_url: 'https://runsignup.com/Race/IL/Woodstock/ReindeerRun',
      contact_form_url: 'https://runsignup.com/Race/Info/IL/Woodstock/ReindeerRun#contactFormSection',
      course_map_url: 'https://example.org/map.pdf',
      results_url: 'https://runsignup.com/Race/Results/1',
      date_source_url: 'https://woodstockrotary.org/reindeer',
    });
    expect(kinds(d)).toEqual([
      'race:https://runsignup.com/Race/IL/Woodstock/ReindeerRun',
      'form:https://runsignup.com/Race/Info/IL/Woodstock/ReindeerRun#contactFormSection',
      'their_map:https://example.org/map.pdf',
      'results:https://runsignup.com/Race/Results/1',
      'date_source:https://woodstockrotary.org/reindeer',
    ]);
  });

  it('shows a URL once, under its first label', () => {
    const d = deal({ race_url: 'https://race.org/', date_source_url: 'https://race.org' });
    expect(kinds(d)).toEqual(['race:https://race.org/']);
  });

  it('skips anything that is not a web address', () => {
    expect(kinds(deal({ race_url: 'race.org', results_url: 'javascript:alert(1)' }))).toEqual([
      expect.stringMatching(/^search:/),
    ]);
  });

  it('offers a web search only when no race page or website is saved', () => {
    const [only] = dealLinks({ deal: deal(), account: null, events: [] });
    expect(only.kind).toBe('search');
    expect(only.href).toBe('https://www.google.com/search?q=Woodstock%20Reindeer%20Run%20Woodstock%2C%20IL%202027');
    const account = { website: 'https://woodstockrotary.org' } as DealAccount;
    expect(kinds(deal(), account)).toEqual(['website:https://woodstockrotary.org']);
  });

  it('links published Hereday maps, falling back to the pasted link', () => {
    const d = deal({ race_url: 'https://race.org', hereday_link: 'https://hereday.io/event/old' });
    expect(kinds(d, null, [event({ slug: 'woodstock-5k' }), event({ slug: 'draft-one', status: 'draft' })])).toContain(
      'hereday:https://hereday.io/event/woodstock-5k',
    );
    expect(kinds(d)).toContain('hereday:https://hereday.io/event/old');
  });

  it('prefers the Gmail thread over the draft', () => {
    const d = deal({ race_url: 'https://race.org', gmail_draft_id: 'r-123', gmail_thread_id: '18c2f0a1' });
    expect(kinds(d)).toContain('gmail_thread:https://mail.google.com/mail/u/0/#all/18c2f0a1');
    expect(kinds({ ...d, gmail_thread_id: null })).toContain(
      'gmail_draft:https://mail.google.com/mail/u/0/#drafts?compose=r-123',
    );
  });
});

describe('gmail urls', () => {
  it('opens the right mailbox', () => {
    expect(gmailDraftUrl('r-1', 'kyle@hereday.io')).toBe('https://mail.google.com/mail/u/kyle%40hereday.io/#drafts?compose=r-1');
    expect(gmailThreadUrl('abc')).toBe('https://mail.google.com/mail/u/0/#all/abc');
  });
});

describe('splitLinks', () => {
  it('links URLs and leaves sentence punctuation outside them', () => {
    expect(splitLinks('382 finishers (https://runsignup.com/Race/Results/1). Form: https://x.org/contact.')).toEqual([
      { text: '382 finishers (' },
      { href: 'https://runsignup.com/Race/Results/1', text: 'https://runsignup.com/Race/Results/1' },
      { text: '). Form: ' },
      { href: 'https://x.org/contact', text: 'https://x.org/contact' },
      { text: '.' },
    ]);
  });

  it('keeps balanced brackets that belong to the URL', () => {
    expect(splitLinks('see https://en.wikipedia.org/wiki/Run_(race)')).toEqual([
      { text: 'see ' },
      { href: 'https://en.wikipedia.org/wiki/Run_(race)', text: 'https://en.wikipedia.org/wiki/Run_(race)' },
    ]);
  });

  it('returns plain text untouched', () => {
    expect(splitLinks('no links here')).toEqual([{ text: 'no links here' }]);
  });
});
