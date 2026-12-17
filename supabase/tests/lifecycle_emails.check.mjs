// Organizer lifecycle emails (20261217140000): which organizer gets which
// email today, the once-per-event and cooldown caps, suppressions, the
// dry-run simulation, the live-mode postal-address guard and who may call
// the functions. Fixtures only.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const MIGRATION = '20261217140000_lifecycle_emails.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

const { db } = await createDb(REPO_ROOT);
const { ok, as, asPostgres, expectError, mkUser, done } = testKit(db);

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
ok(true, 'applies again on top of itself');

const { rows: [{ today }] } = await db.query(
  `SELECT ((now() AT TIME ZONE 'America/Chicago')::date)::text AS today`);
const day = (n) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

let seq = 0;
const organizer = async (name, opts = {}) => {
  const email = `${name.toLowerCase()}${++seq}@example.com`;
  const id = await mkUser(email, 'google');
  await db.query(`UPDATE auth.users SET raw_user_meta_data = $2 WHERE id = $1`,
    [id, JSON.stringify(opts.meta ?? { full_name: `${name} Racer` })]);
  return id;
};
// Inserted as postgres with triggers off, so timestamps and paid_at stick.
const event = async (userId, f) => {
  await db.exec(`SET session_replication_role = replica`);
  const { rows: [{ id }] } = await db.query(
    `INSERT INTO public.events (user_id, name, slug, status, event_date, route_count, poi_count,
                                created_at, updated_at, paid_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now() - $8::interval, now() - $8::interval, $9)
     RETURNING id`,
    [userId, f.name, `${f.name.toLowerCase().replace(/\W+/g, '-')}-${++seq}`,
      f.status ?? 'draft', f.date ?? null, f.routes ?? 1, f.pois ?? 0,
      f.edited ?? '1 minute', f.paid ? new Date().toISOString() : null]);
  await db.exec(`SET session_replication_role = DEFAULT`);
  return id;
};
const productEvent = (userId, eventId, type, ago, props = {}) => db.query(
  `INSERT INTO public.product_events (event_type, user_id, event_id, properties, created_at)
   VALUES ($1, $2, $3, $4, now() - $5::interval)`, [type, userId, eventId, JSON.stringify(props), ago]);
const logSend = (userId, eventId, key, status, ago) => db.query(
  `INSERT INTO public.lifecycle_emails (user_id, event_id, email_key, status, created_at)
   VALUES ($1, $2, $3, $4, now() - $5::interval)`, [userId, eventId, key, status, ago]);

const candidates = async (simulate = false) => {
  await asPostgres();
  const { rows } = await db.query(
    `SELECT * FROM public.lifecycle_email_candidates($1)`, [simulate]);
  return rows;
};
const keyFor = (rows, userId) => rows.find((r) => r.user_id === userId)?.email_key ?? null;

// ── Fixtures ──────────────────────────────────────────────────────────
await asPostgres();
const RESUME = await organizer('Resume');
await event(RESUME, { name: 'Resume 10K', date: day(30), edited: '26 hours' });

const RESUME_NODATE = await organizer('Nodate');
await event(RESUME_NODATE, { name: 'Undated Fun Run', date: null, edited: '2 days' });

const FRESH = await organizer('Fresh');
await event(FRESH, { name: 'Fresh 5K', date: day(30), edited: '2 hours' });

const STALE = await organizer('Stale');
await event(STALE, { name: 'Stale 5K', date: day(30), edited: '10 days' });

const NUDGE = await organizer('Nudge');
const NUDGE_EV = await event(NUDGE, { name: 'Nudge Half', date: day(5), edited: '3 days', pois: 4 });

const TOO_LATE = await organizer('Late');
await event(TOO_LATE, { name: 'Tomorrow 5K', date: day(1), edited: '3 days' });

const NOROUTE = await organizer('Noroute');
await event(NOROUTE, { name: 'Blank 5K', date: day(5), routes: 0, edited: '2 days' });

const LIVE = await organizer('Live');
const LIVE_EV = await event(LIVE, { name: 'Live Marathon', status: 'published', date: day(20) });
await productEvent(LIVE, LIVE_EV, 'event_published', '5 hours');

const OLD_PUB = await organizer('Oldpub');
const OLD_PUB_EV = await event(OLD_PUB, { name: 'Old Pub 5K', status: 'published', date: day(40) });
await productEvent(OLD_PUB, OLD_PUB_EV, 'event_published', '30 days');

const WEEK = await organizer('Week');
const WEEK_EV = await event(WEEK, { name: 'Race Week 10K', status: 'published', date: day(5), pois: 6 });
await productEvent(WEEK, WEEK_EV, 'event_published', '20 days');

const DONE = await organizer('Done');
const DONE_EV = await event(DONE, { name: 'Done Trail Run', status: 'published', date: day(-2) });
await productEvent(DONE, DONE_EV, 'event_published', '15 days');
await productEvent(null, DONE_EV, 'public_view', '3 days');
await productEvent(null, DONE_EV, 'public_view', '3 days');
await productEvent(DONE, DONE_EV, 'public_view', '3 days'); // the organizer's own view doesn't count

const GHOST = await organizer('Ghost');
await event(GHOST, { name: 'Ghost 5K', date: day(-3), edited: '20 days' });

const ANNUAL = await organizer('Annual');
const ANNUAL_DATE = (() => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 66);
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  return d.toISOString().slice(0, 10);
})();
await event(ANNUAL, { name: 'Annual Turkey Trot', status: 'published', date: ANNUAL_DATE, edited: '300 days' });

const PLANNED = await organizer('Planned');
await event(PLANNED, { name: 'Planned Turkey Trot', status: 'published', date: ANNUAL_DATE, edited: '300 days' });
await event(PLANNED, { name: 'Planned Turkey Trot 2', date: day(66), edited: '5 days' });

const WALL = await organizer('Wall');
const WALL_EV = await event(WALL, { name: 'Wall 10K', date: day(40), edited: '1 hour' });
await productEvent(WALL, WALL_EV, 'paywall_hit', '30 hours', { trigger: 'routes' });

const PRO_WALL = await organizer('Prowall');
const PRO_WALL_EV = await event(PRO_WALL, { name: 'Pro Wall 10K', date: day(40), edited: '1 hour', paid: true });
await productEvent(PRO_WALL, PRO_WALL_EV, 'paywall_hit', '30 hours', { trigger: 'routes' });

const TWO = await organizer('Two');
await event(TWO, { name: 'Two Later 10K', date: day(30), edited: '2 days' });
await event(TWO, { name: 'Two Soon 5K', date: day(4), edited: '2 days' });

// People who should never get anything.
const UNSUB = await organizer('Unsub');
await event(UNSUB, { name: 'Unsub 5K', date: day(5), edited: '2 days' });
await db.query(`UPDATE public.profiles SET lifecycle_unsubscribed_at = now() WHERE user_id = $1`, [UNSUB]);

const ADMIN = await organizer('Admin');
await event(ADMIN, { name: 'Admin 5K', date: day(5), edited: '2 days' });
await db.query(`UPDATE public.profiles SET is_admin = true WHERE user_id = $1`, [ADMIN]);

const STAFF = await mkUser('coach@hereday.io', 'google');
await event(STAFF, { name: 'Staff 5K', date: day(5), edited: '2 days' });

const COHORT = await organizer('Cohort');
await event(COHORT, { name: 'Cohort 5K', date: day(5), edited: '2 days' });
await db.query(`INSERT INTO public.lifecycle_email_suppressions (user_id, reason) VALUES ($1, 'early adopter')`, [COHORT]);

const UNVERIFIED = await organizer('Unverified');
await event(UNVERIFIED, { name: 'Unverified 5K', date: day(5), edited: '2 days' });
await db.query(`UPDATE auth.users SET email_confirmed_at = NULL WHERE id = $1`, [UNVERIFIED]);

const DNC = await organizer('Dnc');
await event(DNC, { name: 'Dnc 5K', date: day(5), edited: '2 days' });
const { rows: [{ id: dncAcct }] } = await db.query(
  `INSERT INTO public.crm_accounts (name) VALUES ('DNC Running Club') RETURNING id`);
await db.query(`INSERT INTO public.crm_contacts (account_id, full_name, email, email_source, user_id, do_not_contact, dnc_at)
                VALUES ($1, 'Dnc Racer', 'dnc@example.com', 'hereday_signup', $2, true, now())`, [dncAcct, DNC]);

const WORKED = await organizer('Worked');
const WORKED_EV = await event(WORKED, { name: 'Worked 5K', date: day(5), edited: '2 days' });
{
  const { rows: [{ id: acct }] } = await db.query(
    `INSERT INTO public.crm_accounts (name) VALUES ('Worked Club') RETURNING id`);
  const { rows: [{ id: deal }] } = await db.query(
    `INSERT INTO public.crm_deals (slug, account_id, race_name, race_date, stage, source)
     VALUES ('worked-5k', $1, 'Worked 5K', $2, 'replied', 'manual') RETURNING id`, [acct, day(5)]);
  await db.query(`INSERT INTO public.crm_event_links (event_id, deal_id, disposition, link_source)
                  VALUES ($1, $2, 'linked', 'manual')`, [WORKED_EV, deal]);
  await db.query(`INSERT INTO public.crm_activities (deal_id, type, occurred_at, body)
                  VALUES ($1, 'note', now() - interval '2 days', 'Talked on the phone')`, [deal]);
}

// ── Rules ─────────────────────────────────────────────────────────────
console.log('\nWho gets what today');
let rows = await candidates();
ok(keyFor(rows, RESUME) === 'resume_draft', 'draft untouched for a day → resume_draft', keyFor(rows, RESUME));
ok(keyFor(rows, RESUME_NODATE) === 'resume_draft', 'a draft with no date still gets resume_draft', keyFor(rows, RESUME_NODATE));
ok(keyFor(rows, FRESH) === null, 'a draft edited 2 hours ago gets nothing yet', keyFor(rows, FRESH));
ok(keyFor(rows, STALE) === null, 'a draft abandoned 10 days ago is left alone', keyFor(rows, STALE));
ok(keyFor(rows, NUDGE) === 'publish_nudge', 'race in 5 days, still a draft → publish_nudge', keyFor(rows, NUDGE));
ok(keyFor(rows, TOO_LATE) === null, 'race tomorrow → too late to nag', keyFor(rows, TOO_LATE));
ok(keyFor(rows, NOROUTE) === 'resume_draft', 'no route yet, race close → resume_draft (draw it), not publish', keyFor(rows, NOROUTE));
ok(keyFor(rows, LIVE) === 'published', 'just published → published', keyFor(rows, LIVE));
ok(keyFor(rows, OLD_PUB) === null, 'published a month ago, race not close → nothing', keyFor(rows, OLD_PUB));
ok(keyFor(rows, WEEK) === 'race_week', 'published, race in 5 days → race_week', keyFor(rows, WEEK));
ok(keyFor(rows, DONE) === 'post_race', 'published, race 2 days ago → post_race', keyFor(rows, DONE));
ok(rows.find((r) => r.user_id === DONE)?.view_count === 2, 'view count leaves out the organizer’s own views',
  rows.find((r) => r.user_id === DONE)?.view_count);
ok(keyFor(rows, GHOST) === 'never_published', 'never published, race 3 days ago → never_published', keyFor(rows, GHOST));
ok(keyFor(rows, ANNUAL) === 'next_year', 'anniversary in 66 days → next_year', keyFor(rows, ANNUAL));
ok(keyFor(rows, PLANNED) !== 'next_year', 'next year’s event already exists → no next_year', keyFor(rows, PLANNED));
ok(keyFor(rows, WALL) === 'paywall', 'hit the route limit 30 hours ago → paywall', keyFor(rows, WALL));
ok(rows.find((r) => r.user_id === WALL)?.paywall_trigger === 'routes', 'carries the paywall trigger');
ok(keyFor(rows, PRO_WALL) === null, 'already Pro → no paywall email', keyFor(rows, PRO_WALL));
{
  const two = rows.filter((r) => r.user_id === TWO);
  ok(two.length === 1 && two[0].event_name === 'Two Soon 5K' && two[0].email_key === 'publish_nudge',
    'two events → one email, about the sooner race', two);
}
ok(rows.find((r) => r.user_id === RESUME)?.first_name === 'Resume', 'first name from the Google profile',
  rows.find((r) => r.user_id === RESUME)?.first_name);

console.log('\nNever emailed');
for (const [label, id] of [['unsubscribed', UNSUB], ['an admin', ADMIN], ['a @hereday.io address', STAFF],
  ['suppressed (early adopter)', COHORT], ['unverified email', UNVERIFIED], ['CRM do-not-contact', DNC],
  ['a CRM deal worked in the last week', WORKED]]) {
  ok(keyFor(rows, id) === null, label, keyFor(rows, id));
}

// ── Caps ──────────────────────────────────────────────────────────────
console.log('\nCaps');
await asPostgres();
await logSend(RESUME, (await db.query(`SELECT id FROM public.events WHERE user_id = $1`, [RESUME])).rows[0].id,
  'resume_draft', 'sent', '1 day');
rows = await candidates();
ok(keyFor(rows, RESUME) === null, 'resume_draft goes once per event', keyFor(rows, RESUME));

await logSend(LIVE, OLD_PUB_EV, 'published', 'sent', '30 hours'); // another event's email, to LIVE's address
rows = await candidates();
ok(keyFor(rows, LIVE) === null, 'an email 30 hours ago blocks the next one (3-day cooldown)', keyFor(rows, LIVE));
await db.query(`DELETE FROM public.lifecycle_emails WHERE user_id = $1`, [LIVE]);

await logSend(WEEK, WEEK_EV, 'published', 'sent', '46 hours');
rows = await candidates();
ok(keyFor(rows, WEEK) === 'race_week', 'race week shortens the cooldown to 2 days', keyFor(rows, WEEK));

await logSend(NUDGE, NUDGE_EV, 'publish_nudge', 'sent', '50 hours');
rows = await candidates();
ok(keyFor(rows, NUDGE) === null, 'publish_nudge_2 waits for an edit after the first nudge', keyFor(rows, NUDGE));

console.log('\nSecond publish nudge');
await asPostgres();
await db.exec(`SET session_replication_role = replica`);
await db.query(`UPDATE public.events SET event_date = $2, updated_at = now() - interval '1 hour' WHERE id = $1`,
  [NUDGE_EV, day(3)]);
await db.exec(`SET session_replication_role = DEFAULT`);
rows = await candidates();
ok(keyFor(rows, NUDGE) === 'publish_nudge_2', 'edited after the nudge, race in 3 days → publish_nudge_2', keyFor(rows, NUDGE));

console.log('\nFive per event');
{
  const id = await organizer('Capped');
  const ev = await event(id, { name: 'Capped 5K', status: 'published', date: day(-3) });
  await productEvent(id, ev, 'event_published', '20 days');
  for (const [k, ago] of [['resume_draft', '30 days'], ['publish_nudge', '25 days'], ['published', '20 days'],
    ['race_week', '10 days'], ['paywall', '8 days']]) {
    await logSend(id, ev, k, 'sent', ago);
  }
  rows = await candidates();
  ok(keyFor(rows, id) === null, 'a sixth email for the same event is dropped', keyFor(rows, id));
}

console.log('\nFailures and dry runs');
await logSend(GHOST, null, 'resume_draft', 'failed', '1 hour');
rows = await candidates();
ok(keyFor(rows, GHOST) === 'never_published', 'a failed send doesn’t count toward caps', keyFor(rows, GHOST));
{
  const ghostEv = (await db.query(`SELECT id FROM public.events WHERE user_id = $1`, [GHOST])).rows[0].id;
  await logSend(GHOST, ghostEv, 'never_published', 'dry_run', '1 hour');
  ok(keyFor(await candidates(false), GHOST) === 'never_published', 'live mode ignores dry-run rows');
  ok(keyFor(await candidates(true), GHOST) === null, 'a simulated run counts them, so it doesn’t repeat itself');
  await expectError(() => logSend(GHOST, ghostEv, 'never_published', 'dry_run', '1 minute'), '23505',
    'one dry-run row per event and email');
  await logSend(GHOST, ghostEv, 'never_published', 'sending', '1 minute');
  await expectError(() => logSend(GHOST, ghostEv, 'never_published', 'sent', '1 minute'), '23505',
    'a second claim on the same email is refused (no double send)');
}

// ── Settings ──────────────────────────────────────────────────────────
console.log('\nSettings');
await asPostgres();
{
  const { rows: [s] } = await db.query(`SELECT * FROM public.lifecycle_email_settings`);
  ok(s.mode === 'dry_run', 'starts in dry_run', s.mode);
  ok(s.from_address === 'Kevin at Hereday <kevin@hereday.io>', 'sends as Kevin', s.from_address);
  await expectError(() => db.query(`UPDATE public.lifecycle_email_settings SET mode = 'live'`), '23514',
    'live is refused without a postal address');
  await db.query(`UPDATE public.lifecycle_email_settings SET postal_address = '1 Main St, Austin, TX 78701', mode = 'live'`);
  ok(true, 'live is allowed once the address is set');
  await expectError(() => db.query(`UPDATE public.lifecycle_email_settings SET feedback_url = 'javascript:alert(1)'`),
    '23514', 'feedback URL must be https');
  await expectError(() => db.query(`INSERT INTO public.lifecycle_email_settings (id) VALUES (false)`),
    '23514', 'only one settings row');
}

// ── Access ────────────────────────────────────────────────────────────
console.log('\nAccess');
await as(RESUME);
await expectError(() => db.query(`SELECT * FROM public.lifecycle_email_candidates(false)`), '42501',
  'signed-in users can’t list candidates');
await expectError(() => db.query(`SELECT public.lifecycle_cron_secret_ok('x')`), '42501',
  'signed-in users can’t probe the cron secret');
await expectError(() => db.query(`SELECT * FROM public.lifecycle_emails`), '42501',
  'signed-in users can’t read the send log');
await expectError(() => db.query(`UPDATE public.profiles SET lifecycle_unsubscribed_at = NULL WHERE user_id = $1`, [RESUME]),
  '42501', 'organizers can’t clear their opt-out from the client');
await asPostgres();
await db.exec(`SET ROLE service_role`);
{
  const { rows: r } = await db.query(`SELECT count(*)::int AS n FROM public.lifecycle_email_candidates(false)`);
  ok(r[0].n > 0, 'service_role can list candidates');
  const { rows: [c] } = await db.query(`SELECT public.lifecycle_cron_secret_ok('anything') AS ok`);
  ok(c.ok === false, 'no Vault here → the cron secret check fails closed');
}
await asPostgres();

done();
