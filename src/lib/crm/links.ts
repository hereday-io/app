import type { DealDetail } from './types.ts';

const SITE_URL = 'https://hereday.io';
const URL_RE = /^https?:\/\/\S+$/i;

/** A deal's own page in the CRM: what the pipeline rows and match links point at. */
export const dealPath = (slug: string) => `/admin/crm/${encodeURIComponent(slug)}`;

export const isWebUrl =(v: string | null | undefined): v is string => !!v && URL_RE.test(v.trim());

export type DealLinkKind =
  | 'race'
  | 'website'
  | 'form'
  | 'their_map'
  | 'results'
  | 'date_source'
  | 'hereday'
  | 'gmail_thread'
  | 'gmail_draft'
  | 'search';

export interface DealLink {
  kind: DealLinkKind;
  label: string;
  href: string;
  /** Shown on hover: the host, or what the link does. */
  title: string;
}

const host = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return url;
  }
};

/** Gmail's web UI takes a mailbox address in place of the /u/0 index. */
const gmailBase = (mailbox: string | null | undefined) =>
  `https://mail.google.com/mail/u/${mailbox ? encodeURIComponent(mailbox) : '0'}/`;

/** Same URL scripts/outreach-queue.mjs opens a pushed draft with. */
export const gmailDraftUrl = (draftId: string, mailbox?: string | null) =>
  `${gmailBase(mailbox)}#drafts?compose=${encodeURIComponent(draftId)}`;

export const gmailThreadUrl = (threadId: string, mailbox?: string | null) =>
  `${gmailBase(mailbox)}#all/${encodeURIComponent(threadId)}`;

/** For deals with no researched race page (the old leads.csv rows, manual adds). */
export const webSearchUrl = (raceName: string, town: string | null, year: string | null) =>
  `https://www.google.com/search?q=${encodeURIComponent([raceName, town, year].filter(Boolean).join(' '))}`;

/**
 * Every outside page a rep opens for a deal, in the order they need them:
 * the race, how to reach them, their current map, the facts that sized
 * and dated it, then our map and the email thread. A URL appears once,
 * under its first label (the date is often confirmed on the race page).
 * The contact form is absent, not null, until the caller may see contact
 * details, so it only shows after a claim.
 */
export const dealLinks = ({ deal, account, events }: Pick<DealDetail, 'deal' | 'account' | 'events'>): DealLink[] => {
  const out: DealLink[] = [];
  const seen = new Set<string>();
  const add = (kind: DealLinkKind, label: string, href: string | null | undefined, title?: string) => {
    if (!isWebUrl(href)) return;
    const url = href.trim();
    const key = url.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ kind, label, href: url, title: title ?? host(url) });
  };

  add('race', 'Race page', deal.race_url);
  add('website', 'Website', account?.website);
  add('form', 'Contact form', deal.contact_form_url);
  add('their_map', 'Their map', deal.course_map_url);
  add('results', "Last year's results", deal.results_url);
  add('date_source', 'Date source', deal.date_source_url);

  const published = events.filter((e) => e.status === 'published' && e.slug);
  if (published.length) {
    for (const e of published) {
      add('hereday', published.length === 1 ? 'Hereday map' : `Hereday: ${e.name}`, `${SITE_URL}/event/${e.slug}`);
    }
  } else {
    add('hereday', 'Hereday map', deal.hereday_link);
  }

  if (deal.gmail_thread_id) {
    add('gmail_thread', 'Email thread', gmailThreadUrl(deal.gmail_thread_id, deal.gmail_draft_mailbox), 'Opens the thread in Gmail');
  } else if (deal.gmail_draft_id) {
    add('gmail_draft', 'Gmail draft', gmailDraftUrl(deal.gmail_draft_id, deal.gmail_draft_mailbox), 'Opens the draft in Gmail');
  }

  if (!out.some((l) => l.kind === 'race' || l.kind === 'website')) {
    add('search', 'Search the web', webSearchUrl(deal.race_name, deal.town, deal.race_date?.slice(0, 4) ?? null),
      'No race page saved yet: searches Google for it');
  }
  return out;
};

export type TextPart = { text: string } | { href: string; text: string };

/** Splits free text into plain runs and http(s) links, for notes and timeline bodies. */
export const splitLinks = (text: string): TextPart[] => {
  const parts: TextPart[] = [];
  const re = /https?:\/\/[^\s<>"]+/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    let url = m[0];
    // Sentence punctuation and a closing bracket around a URL aren't part of it.
    while (/[.,;:!?)\]'"]$/.test(url)) {
      if (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break;
      url = url.slice(0, -1);
    }
    const start = m.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ href: url, text: url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
};
