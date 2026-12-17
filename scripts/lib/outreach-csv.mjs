/**
 * Shared IO for the outreach pipeline (agents/outreach_plan.md).
 * Used by scripts/outreach-queue.mjs and scripts/outreach-gmail.mjs.
 * Lead rows come from the CRM (scripts/lib/crm-client.mjs#legacyRows).
 */

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * Stands in for the Hereday link until the map is built. Deliberately ugly
 * and greppable: a draft can now reach Gmail before the map exists, so the
 * placeholder has to be impossible to send by accident.
 */
export const LINK_PLACEHOLDER = '>>> PASTE MAP LINK HERE <<<';

/**
 * Bookkeeping placeholders that mean "we looked and found nothing".
 * They belong in leads.csv — they're the audit trail proving a field was
 * researched rather than skipped — but they must never reach a rendered
 * page or an email header.
 */
const PLACEHOLDER = /^(NOT_FOUND|PENDING|TBD|N\/?A|NONE|-+)$/i;
const real = (v) => {
  const s = (v ?? '').trim();
  return PLACEHOLDER.test(s) ? '' : s;
};
export const DIR = join(ROOT, 'outreach');
export const DRAFTS = join(DIR, 'drafts');
export const LEADS = join(DIR, 'leads.csv');

/** Minimal RFC-4180 reader: quoted fields, embedded commas, "" escapes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];

    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else field += c;
      continue;
    }

    if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  const clean = rows.filter((r) => r.some((v) => v.trim() !== ''));
  const header = (clean.shift() ?? []).map((h) => h.trim());
  return {
    header,
    rows: clean.map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] ?? '').trim()]))),
  };
}

export function toCsv(header, rows) {
  const cell = (v = '') => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [
    header.join(','),
    ...rows.map((r) => header.map((h) => cell(r[h] ?? '')).join(',')),
  ].join('\n') + '\n';
}

/**
 * leads.csv was the source of truth until 2026-10-12. The CRM is now
 * (/admin/crm, or scripts/crm.mjs); scripts/lib/crm-client.mjs#legacyRows
 * returns deals in the row shape readDrafts expects. These stay as loud
 * stubs so a stale script fails instead of writing a file nobody reads.
 */
const RETIRED =
  'outreach/leads.csv is retired. The CRM is the source of truth: use scripts/crm.mjs, ' +
  'or legacyRows() from scripts/lib/crm-client.mjs.';

export function readLeads() {
  throw new Error(RETIRED);
}

export function writeLeads() {
  throw new Error(RETIRED);
}

/** Splits `---\nkey: value\n---\nbody` into { meta, body }. */
export function parseDraft(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) return { meta: {}, body: text.trim() };

  const meta = {};
  for (const line of match[1].split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at === -1) continue;
    meta[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { meta, body: match[2].trim() };
}

export const PLAYS = ['built', 'rebuilt', 'offer'];

/** Every draft on disk, joined to its leads.csv row. */
export function readDrafts(leadRows) {
  if (!existsSync(DRAFTS)) return [];
  const bySlug = Object.fromEntries(leadRows.map((l) => [l.slug, l]));

  return readdirSync(DRAFTS)
    .filter((f) => f.endsWith('.md'))
    .map((file) => {
      const { meta, body } = parseDraft(readFileSync(join(DRAFTS, file), 'utf8'));
      const slug = meta.slug || file.replace(/\.md$/, '').replace(/-followup$/, '');
      const lead = bySlug[slug] || {};
      const link = real(meta.hereday_link || lead.hereday_link);
      const isFollowup = file.endsWith('-followup.md');
      // Which of the three emails this is (outreach-batch.md "Choose the
      // play"): built (our map), rebuilt (our version of their map), or
      // offer (the Pro offer, no map: not enough published to build one).
      // Older drafts say `type: intro` for what is now an offer.
      const play = PLAYS.includes(meta.play) ? meta.play : meta.type === 'intro' ? 'offer' : 'built';
      const isIntro = play === 'offer';

      // Belt and braces: strip the known placeholders, then require an "@".
      // Without this a draft could go "ready" and reach Gmail addressed to
      // the literal string NOT_FOUND.
      const rawTo = real(meta.to || lead.email);
      const to = rawTo.includes('@') ? rawTo : '';

      return {
        file, slug, lead, isFollowup, play, to, body, link,
        race: meta.race || lead.race || slug,
        town: lead.town || '',
        date: lead.date || '',
        tier: lead.tier || '',
        phone: real(lead.phone),
        subject: meta.subject || '',
        // A follow-up is "sent" once the follow-up is logged, not when the
        // original went out — otherwise a follow-up draft could never be pushed.
        sent: isFollowup ? !!lead.followup_date : (lead.status || '') === 'sent' || !!lead.sent_date,
        // Hard stop: Gmail can't hold a draft with no recipient.
        blockers: [!to && 'no verified email address'].filter(Boolean),
        // Soft: the draft still goes to Gmail, carrying a loud placeholder
        // where the map link belongs. A follow-up or an intro never
        // carries a map link.
        needsLink: !isFollowup && !isIntro && (!link || link === 'PENDING'),
      };
    })
    .sort((a, b) =>
      Number(a.sent) - Number(b.sent) ||
      (a.tier || '9').localeCompare(b.tier || '9') ||
      (a.date || '').localeCompare(b.date || ''));
}
