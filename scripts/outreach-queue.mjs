#!/usr/bin/env node
/**
 * Builds outreach/queue.html — the review-and-send queue for the cold
 * outreach campaign in agents/outreach_plan.md.
 *
 * Works with or without the Gmail integration:
 *  - drafts pushed to Gmail (scripts/outreach-gmail.mjs) show an
 *    "Open in Gmail Drafts" link straight to the real draft
 *  - anything not pushed falls back to a prefilled Gmail compose link
 *
 * Nothing here sends mail. A human presses send.
 *
 * Lists your deals from the CRM (scripts/crm.mjs login first).
 *
 *   node scripts/outreach-queue.mjs
 */

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIR, readDrafts, LINK_PLACEHOLDER } from './lib/outreach-csv.mjs';
import { legacyRows } from './lib/crm-client.mjs';

const OUT = join(DIR, 'queue.html');

const esc = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

let leads;
try {
  leads = await legacyRows({ mine: true });
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
// Drafts for deals you don't own (or no longer own) aren't yours to send.
const mine = readDrafts(leads).filter((c) => c.lead.slug);
// Nor is anything to someone who asked us to stop, even if it was written before.
const offLimits = (c) => !c.sent && (c.lead.is_dnc || c.lead.email_opted_out_at);
const cards = mine.filter((c) => !offLimits(c));
for (const c of mine.filter(offLimits)) {
  console.log(`Left out ${c.slug}: ${c.lead.is_dnc ? 'do not contact' : 'unsubscribed from our emails'}. Delete any draft already in Gmail.`);
}

/* ---------- funnel ---------- */

const count = (fn) => leads.filter(fn).length;
const stats = {
  total: leads.length,
  ready: cards.filter((c) => !c.sent && !c.blockers.length && !c.needsLink).length,
  needsLink: cards.filter((c) => !c.sent && !c.blockers.length && c.needsLink).length,
  blocked: cards.filter((c) => !c.sent && c.blockers.length).length,
  inGmail: cards.filter((c) => !c.sent && c.lead.gmail_draft_id).length,
  contacted: count((l) => !!l.sent_date),
  replied: count((l) => l.status === 'replied' || !!l.objection),
  published: count((l) => l.outcome === 'published' || l.outcome === 'paid'),
  paid: count((l) => l.outcome === 'paid'),
  noContact: count((l) => l.status === 'no_contact'),
  untouched: count((l) => l.status === 'new'),
};

const funnel = [
  ['Contacted', '70', stats.contacted],
  ['Replied', '18–24', stats.replied],
  ['Published', '7–10', stats.published],
  ['Paid $49', '4 by 2026-10-01', stats.paid],
];

/* ---------- render ---------- */

const PLAY_LABELS = { built: 'A · built map', rebuilt: 'B · rebuilt map', offer: 'C · Pro offer' };

const cardHtml = (c, i) => {
  const blocked = c.blockers.length > 0;
  const draftId = c.lead.gmail_draft_id || '';

  return `
  <article class="card${c.sent ? ' is-sent' : ''}${blocked || (!c.sent && c.needsLink) ? ' is-blocked' : ''}">
    <header>
      <div>
        <h2>${esc(c.race)}${c.isFollowup ? ' <span class="tag">follow-up</span>' : ''} <span class="tag">${esc(PLAY_LABELS[c.play] ?? c.play)}</span></h2>
        <p class="meta">${[c.town, c.date, c.tier && `Tier ${c.tier}`].filter(Boolean).map(esc).join(' · ')}</p>
      </div>
      ${c.sent ? '<span class="pill pill-sent">Sent</span>'
      : blocked ? '<span class="pill pill-blocked">No address</span>'
        : c.needsLink ? '<span class="pill pill-blocked">Needs map link</span>'
          : draftId ? '<span class="pill pill-gmail">In Gmail</span>'
            : '<span class="pill pill-ready">Ready</span>'}
    </header>

    ${blocked ? `<p class="warn">Can't draft yet — ${esc(c.blockers.join(' and '))}.</p>` : ''}
    ${!blocked && !c.sent && c.needsLink
      ? `<p class="warn">Map not built yet. ${draftId ? 'This draft is in Gmail' : 'This draft will go to Gmail'} carrying <code>${esc(LINK_PLACEHOLDER)}</code> — replace it before you send.</p>`
      : ''}

    <dl>
      <div><dt>To</dt><dd>${c.to ? esc(c.to) : '<em>not found</em>'}</dd></div>
      ${c.phone ? `<div><dt>Phone</dt><dd>${esc(c.phone)}</dd></div>` : ''}
      <div><dt>Map</dt><dd>${c.link && c.link !== 'PENDING'
      ? `<a href="${esc(c.link)}" target="_blank" rel="noopener">${esc(c.link)}</a>`
      : '<em>not published yet</em>'}</dd></div>
    </dl>

    <label class="lbl" for="su-${i}">Subject</label>
    <input id="su-${i}" class="subject" value="${esc(c.subject)}">

    <label class="lbl" for="bd-${i}">Body${draftId
      ? ' — this draft is already in Gmail; edit it there, not here'
      : ' — edit here, changes carry into Gmail'}</label>
    <textarea id="bd-${i}" class="body" rows="14">${esc(c.body)}</textarea>

    <footer>
      ${draftId
      ? `<a class="btn primary" href="https://mail.google.com/mail/u/0/#drafts?compose=${esc(draftId)}" target="_blank" rel="noopener">Open in Gmail Drafts</a>`
      : `<button class="btn primary" data-to="${esc(c.to)}" data-i="${i}" ${blocked ? 'disabled' : ''}>Open in Gmail</button>`}
      <button class="btn" data-copy="${i}">Copy body</button>
      <span class="file">${esc(c.file)}</span>
    </footer>
  </article>`;
};

const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Outreach queue — Hereday</title>
<style>
  :root {
    --bg:#fbfbfd; --panel:#fff; --ink:#1d1d1f; --muted:#6e6e73; --line:#e3e3e7;
    --accent:#0071e3; --ok:#2a9d5c; --warn:#b25000; --radius:14px;
  }
  @media (prefers-color-scheme:dark) {
    :root { --bg:#141416; --panel:#1c1c1f; --ink:#f2f2f4; --muted:#9a9aa0;
            --line:#2c2c31; --accent:#4c9bf5; --ok:#4cc47f; --warn:#e08b3a; }
  }
  * { box-sizing:border-box }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.55 -apple-system,
         BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; -webkit-font-smoothing:antialiased }
  .wrap { max-width:780px; margin:0 auto; padding:48px 24px 96px }
  h1 { font-size:26px; letter-spacing:-.02em; margin:0 0 6px }
  .sub { color:var(--muted); margin:0 0 32px }
  .stats { display:flex; flex-wrap:wrap; gap:10px; margin-bottom:14px }
  .stat { background:var(--panel); border:1px solid var(--line); border-radius:10px;
          padding:10px 14px; min-width:96px }
  .stat b { display:block; font-size:20px; letter-spacing:-.02em }
  .stat span { color:var(--muted); font-size:12px }
  table.funnel { width:100%; border-collapse:collapse; background:var(--panel);
                 border:1px solid var(--line); border-radius:10px; overflow:hidden; margin-bottom:36px }
  table.funnel td,table.funnel th { padding:9px 14px; text-align:left; font-size:13px;
                 border-bottom:1px solid var(--line) }
  table.funnel tr:last-child td { border-bottom:0 }
  table.funnel th { color:var(--muted); font-weight:500 }
  .card { background:var(--panel); border:1px solid var(--line); border-radius:var(--radius);
          padding:22px; margin-bottom:18px }
  .card.is-sent { opacity:.5 }
  .card.is-blocked { border-color:var(--warn) }
  .card header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px }
  .card h2 { font-size:17px; margin:0 0 3px; letter-spacing:-.01em }
  .meta { color:var(--muted); font-size:13px; margin:0 }
  .tag { font-size:11px; color:var(--muted); font-weight:400 }
  .pill { font-size:11px; padding:3px 9px; border-radius:99px; white-space:nowrap; font-weight:500 }
  .pill-ready { background:color-mix(in srgb,var(--ok) 14%,transparent); color:var(--ok) }
  .pill-gmail { background:color-mix(in srgb,var(--accent) 16%,transparent); color:var(--accent) }
  .pill-sent { background:color-mix(in srgb,var(--muted) 16%,transparent); color:var(--muted) }
  .pill-blocked { background:color-mix(in srgb,var(--warn) 16%,transparent); color:var(--warn) }
  .warn { color:var(--warn); font-size:13px; margin:14px 0 0 }
  dl { margin:16px 0 0; font-size:13px }
  dl div { display:flex; gap:10px; padding:3px 0 }
  dt { color:var(--muted); width:52px; flex:none }
  dd { margin:0; overflow-wrap:anywhere }
  a { color:var(--accent) }
  .lbl { display:block; font-size:12px; color:var(--muted); margin:18px 0 6px }
  input.subject, textarea.body { width:100%; background:var(--bg); color:var(--ink);
          border:1px solid var(--line); border-radius:9px; padding:10px 12px; font:inherit }
  textarea.body { resize:vertical; line-height:1.6 }
  input.subject:focus, textarea.body:focus { outline:2px solid var(--accent); outline-offset:-1px; border-color:transparent }
  .card footer { display:flex; align-items:center; gap:10px; margin-top:16px }
  .btn { border:1px solid var(--line); background:var(--panel); color:var(--ink);
         border-radius:99px; padding:8px 16px; font:inherit; font-size:13px; cursor:pointer;
         text-decoration:none; display:inline-block; line-height:1.4 }
  .btn:hover:not(:disabled) { border-color:var(--muted) }
  .btn.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:500 }
  .btn.primary:hover:not(:disabled) { filter:brightness(1.08) }
  .btn:disabled { opacity:.4; cursor:not-allowed }
  .file { margin-left:auto; color:var(--muted); font-size:11px }
  .empty { background:var(--panel); border:1px solid var(--line); border-radius:var(--radius);
           padding:40px 28px; text-align:center }
  .empty h2 { font-size:16px; margin:0 0 8px }
  .empty p { color:var(--muted); margin:0 0 6px; font-size:14px }
  code { background:var(--bg); border:1px solid var(--line); border-radius:5px;
         padding:2px 6px; font-size:12.5px }
</style>
</head><body><div class="wrap">

<h1>Outreach queue</h1>
<p class="sub">Review, edit, send. Nothing leaves this page on its own.</p>

<div class="stats">
  <div class="stat"><b>${stats.ready}</b><span>ready to send</span></div>
  <div class="stat"><b>${stats.needsLink}</b><span>need map link</span></div>
  <div class="stat"><b>${stats.inGmail}</b><span>in Gmail drafts</span></div>
  <div class="stat"><b>${stats.blocked}</b><span>no address</span></div>
  <div class="stat"><b>${stats.untouched}</b><span>not researched</span></div>
  <div class="stat"><b>${stats.total}</b><span>on the list</span></div>
</div>

<table class="funnel">
  <tr><th>Stage</th><th>Plan</th><th>Actual</th></tr>
  ${funnel.map(([k, plan, actual]) => `<tr><td>${k}</td><td>${plan}</td><td><b>${actual}</b></td></tr>`).join('\n  ')}
</table>

${cards.length
    ? cards.map(cardHtml).join('\n')
    : `<div class="empty">
        <h2>No drafts yet</h2>
        <p>Run <code>/outreach-batch 10</code> to research and draft the next ten races.</p>
        <p>Then build those maps in the editor and come back here.</p>
      </div>`}

<script>
document.querySelectorAll('.btn[data-to]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const i = btn.dataset.i;
    const url = 'https://mail.google.com/mail/?view=cm&fs=1'
      + '&to=' + encodeURIComponent(btn.dataset.to)
      + '&su=' + encodeURIComponent(document.getElementById('su-' + i).value)
      + '&body=' + encodeURIComponent(document.getElementById('bd-' + i).value);
    window.open(url, '_blank', 'noopener');
  });
});
document.querySelectorAll('.btn[data-copy]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(document.getElementById('bd-' + btn.dataset.copy).value);
    const was = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = was; }, 1200);
  });
});
</script>
</div></body></html>`;

writeFileSync(OUT, html, 'utf8');
console.log(
  `outreach/queue.html — ${cards.length} draft(s): ${stats.ready} ready ` +
  `(${stats.inGmail} in Gmail), ${stats.blocked} blocked. ` +
  `${stats.untouched}/${stats.total} leads not yet researched.`
);
