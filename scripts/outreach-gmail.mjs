#!/usr/bin/env node
/**
 * Pushes outreach drafts into Gmail as real drafts.
 *
 *   node scripts/outreach-gmail.mjs auth    one-time OAuth consent
 *   node scripts/outreach-gmail.mjs push    create/update drafts in Gmail
 *
 * This script NEVER sends. It only calls users.drafts.create / .update.
 * There is no messages.send call anywhere in this file, on purpose — the
 * campaign in agents/outreach_plan.md depends on every cold email leaving
 * from a human who read it first.
 *
 * Idempotent: the Gmail draft and thread ids are recorded on the deal in
 * the CRM, so re-running push updates the existing draft rather than
 * creating a duplicate. Only deals you own are pushed (this is your
 * mailbox), and never one marked do not contact.
 *
 * Needs a CRM session as well as the Gmail token:
 *   node scripts/crm.mjs login
 *
 * No dependencies — Node 18+ built-in fetch and node:http only.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';
import { DIR, readDrafts, LINK_PLACEHOLDER } from './lib/outreach-csv.mjs';
import { connect, legacyRows, setGmailDraft } from './lib/crm-client.mjs';

// Absolute, so every hint below is copy-pasteable from any working
// directory — paths here resolve against the script, never the shell.
const SELF = `node "${fileURLToPath(import.meta.url)}"`;

const CREDS = join(DIR, '.gmail-credentials.json');
const TOKEN = join(DIR, '.gmail-token.json');
const PORT = 5731;
const REDIRECT = `http://localhost:${PORT}`;
// Narrowest scope Google offers that can create a draft. The script only
// ever creates and updates drafts; it does not call send.
const SCOPE = 'https://www.googleapis.com/auth/gmail.compose';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me/drafts';

/* ---------- credentials ---------- */

function loadCreds() {
  if (!existsSync(CREDS)) {
    console.error(
      `\nMissing ${CREDS}\n\n` +
      `Download the OAuth client JSON from Google Cloud Console\n` +
      `(APIs & Services > Credentials > your Desktop client > Download JSON)\n` +
      `and save it to that exact path. See outreach/README.md.\n`);
    process.exit(1);
  }
  const raw = JSON.parse(readFileSync(CREDS, 'utf8'));
  // Accept Google's downloaded shape verbatim, or a hand-written flat one.
  const c = raw.installed ?? raw.web ?? raw;
  if (!c.client_id || !c.client_secret) {
    console.error(`${CREDS} has no client_id/client_secret.`);
    process.exit(1);
  }
  return { clientId: c.client_id, clientSecret: c.client_secret };
}

const loadToken = () =>
  existsSync(TOKEN) ? JSON.parse(readFileSync(TOKEN, 'utf8')) : null;

/* ---------- one-time consent ---------- */

async function auth() {
  const { clientId, clientSecret } = loadCreds();

  const url = 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: clientId,
    redirect_uri: REDIRECT,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
  });

  console.log('\nOpening your browser to authorise Gmail draft access.');
  console.log('If it does not open, paste this into a browser:\n');
  console.log(url + '\n');

  const opener = process.platform === 'win32' ? `start "" "${url}"`
    : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(opener, () => {});

  const code = await new Promise((resolve, reject) => {
    let timeout;
    // Clearing the timer matters: a pending setTimeout keeps Node's event
    // loop alive, so without this the script hangs for five minutes after
    // it has already succeeded and printed everything.
    const done = (fn, arg) => { clearTimeout(timeout); server.close(); fn(arg); };

    const server = createServer((req, res) => {
      const q = new URL(req.url, REDIRECT).searchParams;
      const ok = q.get('code');
      const err = q.get('error');

      // Browsers also ask for /favicon.ico — ignore anything that isn't
      // Google's callback so it can't be mistaken for a failed auth.
      if (!ok && !err) { res.writeHead(204); res.end(); return; }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><meta charset="utf-8">
        <body style="font:16px/1.6 -apple-system,Segoe UI,sans-serif;
                     max-width:32rem;margin:22vh auto;padding:0 1.5rem;text-align:center">
        <h1 style="font-size:20px">${ok ? 'Connected' : 'Authorisation failed'}</h1>
        <p style="color:#6e6e73">${ok
          ? 'Close this tab and go back to the terminal.'
          : `Google said: ${err || 'unknown error'}`}</p>`);

      ok ? done(resolve, ok) : done(reject, new Error(err || 'no code returned'));
    });

    server.on('error', (e) => done(reject, e));
    server.listen(PORT, () => console.log(`Waiting for Google on ${REDIRECT} ...`));
    timeout = setTimeout(() => done(reject, new Error('timed out after 5 minutes')), 300_000);
  });

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: clientId, client_secret: clientSecret,
      redirect_uri: REDIRECT, grant_type: 'authorization_code',
    }),
  });
  const tok = await res.json();
  if (!res.ok || !tok.refresh_token) {
    console.error('Token exchange failed:', JSON.stringify(tok, null, 2));
    console.error('\nIf refresh_token is missing, revoke the app at');
    console.error('https://myaccount.google.com/permissions and run auth again.');
    process.exit(1);
  }

  writeFileSync(TOKEN, JSON.stringify({ refresh_token: tok.refresh_token }, null, 2), 'utf8');
  console.log(`\nSaved refresh token to ${TOKEN} (gitignored).`);
  console.log(`Now run:  ${SELF} push\n`);
}

async function accessToken() {
  const { clientId, clientSecret } = loadCreds();
  const saved = loadToken();
  if (!saved?.refresh_token) {
    console.error(`Not authorised yet. Run:\n  ${SELF} auth`);
    process.exit(1);
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      refresh_token: saved.refresh_token, client_id: clientId,
      client_secret: clientSecret, grant_type: 'refresh_token',
    }),
  });
  const tok = await res.json();
  if (!res.ok) {
    console.error('Could not refresh access token:', JSON.stringify(tok, null, 2));
    console.error(`Re-run:\n  ${SELF} auth`);
    process.exit(1);
  }
  return tok.access_token;
}

/* ---------- message ---------- */

/** The address the Gmail token belongs to, recorded with each draft. */
async function mailboxAddress(token) {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', {
    headers: { Authorization: `Bearer ${token}` },
  });
  return res.ok ? (await res.json()).emailAddress ?? null : null;
}

/** RFC-2822 message, base64url encoded for the Gmail API. */
function buildRaw({ to, subject, body }) {
  const ascii = /^[\x20-\x7E]*$/.test(subject);
  const subjectHeader = ascii
    ? subject
    : `=?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`;

  const encoded = Buffer.from(body, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');

  const message = [
    `To: ${to}`,
    `Subject: ${subjectHeader}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    encoded,
  ].join('\r\n');

  return Buffer.from(message, 'utf8').toString('base64url');
}

/* ---------- push ---------- */

async function push() {
  const token = await accessToken();
  let crm;
  try {
    crm = await connect();
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const rows = await legacyRows({ mine: true, client: crm });
  const drafts = readDrafts(rows);
  const mailbox = await mailboxAddress(token);

  // A draft file with no deal in `rows` belongs to a deal you don't own.
  const why = (d) =>
    !d.lead.slug ? 'not your deal in the CRM (claim it first)'
      : d.lead.is_dnc ? 'do not contact'
        : d.lead.email_opted_out_at ? 'unsubscribed from our emails (call instead; delete any draft already in Gmail)'
        : d.blockers.join(', ');
  const ready = drafts.filter((d) => !d.sent && d.lead.slug && !d.lead.is_dnc && !d.lead.email_opted_out_at && d.blockers.length === 0);
  const skipped = drafts.filter((d) => !d.sent && !ready.includes(d));

  if (!ready.length) {
    console.log('Nothing ready to push.');
    skipped.forEach((d) => console.log(`  skip ${d.slug} — ${why(d)}`));
    return;
  }

  let created = 0, updated = 0, failed = 0;

  for (const d of ready) {
    const row = rows.find((r) => r.slug === d.slug);
    const existing = row?.gmail_draft_id || '';
    // A follow-up goes into the original's thread when we know it.
    const threadId = d.isFollowup && row?.gmail_thread_id ? row.gmail_thread_id : undefined;
    const payload = JSON.stringify({ message: { raw: buildRaw(d), ...(threadId ? { threadId } : {}) } });
    const call = (id) => fetch(id ? `${API}/${id}` : API, {
      method: id ? 'PUT' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: payload,
    });

    let res = await call(existing);
    // Draft was deleted in Gmail since last push — recreate it.
    if (existing && res.status === 404) res = await call(null);

    if (!res.ok) {
      console.error(`  FAIL ${d.slug} — ${res.status} ${(await res.text()).slice(0, 200)}`);
      failed++;
      continue;
    }

    const { id, message } = await res.json();
    try {
      await setGmailDraft(crm, row.deal_id, { draftId: id, threadId: message?.threadId ?? null, mailbox });
    } catch (e) {
      console.error(`  WARN ${d.slug} — pushed, but the CRM didn't record draft ${id}: ${e.message}`);
    }
    existing && res.status !== 404 ? updated++ : created++;
    console.log(`  ${existing ? 'updated' : 'created'} ${d.slug} -> ${d.to}`
      + (d.needsLink ? '   [NO MAP LINK YET]' : ''));
  }

  console.log(`\n${created} created, ${updated} updated${failed ? `, ${failed} failed` : ''}.`);
  skipped.forEach((d) => console.log(`  skip ${d.slug} — ${why(d)}`));

  const pending = ready.filter((d) => d.needsLink);
  if (pending.length) {
    console.log(`\n!! ${pending.length} draft(s) have no map link yet:`);
    pending.forEach((d) => console.log(`     ${d.race}`));
    console.log(`   Each contains the line "${LINK_PLACEHOLDER}".`);
    console.log('   Replace it in Gmail before sending, and delete the WORKING NOTES');
    console.log('   block at the bottom in the same edit. Search your drafts for');
    console.log('   PASTE MAP LINK or WORKING NOTES to find any you missed.');
  }

  console.log('\nDrafts are in Gmail. Read each one, then send it yourself.');
}

/* ---------- main ---------- */

const cmd = process.argv[2];
if (cmd === 'auth') await auth();
else if (cmd === 'push') await push();
else {
  console.log(`Usage:\n  ${SELF} auth    one-time Google consent`);
  console.log(`  ${SELF} push    create/update Gmail drafts`);
  process.exit(1);
}
