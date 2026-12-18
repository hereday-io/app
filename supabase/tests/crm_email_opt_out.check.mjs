// Unsubscribing reaches the CRM (20261218120000): someone who used the
// unsubscribe link can't be drafted or emailed by a rep, while calls stay
// open; and do-not-contact people get no lifecycle emails even when only
// their email ties them to the CRM. Fixtures only.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const MIGRATION = '20261218120000_crm_email_opt_out.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

const { db } = await createDb(REPO_ROOT, { stopBefore: MIGRATION });
const { ok, as, asPostgres, rpc, expectError, mkUser: addUser, done } = testKit(db);
const mkUser = async (email) => {
  await asPostgres();
  return addUser(email, 'google');
};

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
await db.exec(migrationSql);
ok(true, 'applies, and applies again');
{
  const { rows } = await db.query(`
    SELECT p.proname, has_function_privilege('anon', p.oid, 'execute') AS anon,
           has_function_privilege('authenticated', p.oid, 'execute') AS auth
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE (n.nspname, p.proname) IN (('crm_internal','deal_email_opted_out_at'), ('crm_internal','require_emailable'),
       ('crm_internal','deal_json'), ('public','crm_get_draft'), ('public','crm_save_draft'), ('public','crm_update_deal'),
       ('public','crm_set_stage'), ('public','crm_log_activity'), ('public','crm_list_signups'), ('public','lifecycle_email_candidates'))`);
  ok(rows.length === 10 && rows.every((r) => !r.anon), 'anon can call none of them', rows);
  const staffOnly = rows.filter((r) => r.auth).map((r) => r.proname).sort();
  ok(JSON.stringify(staffOnly) === JSON.stringify(['crm_get_draft', 'crm_list_signups', 'crm_log_activity', 'crm_save_draft', 'crm_set_stage', 'crm_update_deal']),
    'signed-in users reach only the crm_* RPCs, which check for staff', staffOnly);
}

const ADMIN = await mkUser('founder@example.com');
await db.query(`UPDATE public.profiles SET is_admin = true WHERE user_id = $1`, [ADMIN]);
const REP = await mkUser('pat@hereday.io');

const optOut = async (id, ago = '0 seconds') => {
  await asPostgres();
  await db.query(`UPDATE public.profiles SET lifecycle_unsubscribed_at = now() - $2::interval WHERE user_id = $1`, [id, ago]);
};
const dealFor = async (race, email) => {
  await as(ADMIN);
  const created = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: race, race_date: '2027-05-01' }) });
  const id = created.id ?? created.deal.id;
  if (email) await rpc('crm_upsert_contact', { p_deal_id: id, p_contact: JSON.stringify({ full_name: 'Lee Park', email, email_source: 'https://example.org/contact', phone: '815 555 0100', phone_source: 'https://example.org/contact' }) });
  return id;
};
const dealIn = async (id) => (await rpc('crm_list_deals', { p_include_closed: true })).find((d) => d.id === id);
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString();
const DRAFT = JSON.stringify({ play: 'offer', subject: 'A course map', body: 'Hi Lee,\n\n{{opening}}.\n\n{{rep_name}}' });

console.log('\nBefore they unsubscribe');
const LEE = await mkUser('Lee@Example.org');
const A = await dealFor('Alpha 5K', 'lee@example.org');
ok((await dealIn(A)).email_opted_out_at === null, 'no opt-out on the deal');
await rpc('crm_save_draft', { p_deal_id: A, p_draft: DRAFT });
ok((await rpc('crm_get_draft', { p_deal_id: A })).play === 'offer', 'drafts work');

console.log('\nAfter: matched by email, whatever its case');
await optOut(LEE, '2 days');
await as(ADMIN);
{
  const d = await dealIn(A);
  ok(!!d.email_opted_out_at, 'the list shows when', d.email_opted_out_at);
  ok(d.is_dnc === false && d.stage !== 'closed', 'it is not do not contact, and the deal stays open', { dnc: d.is_dnc, stage: d.stage });
}
await expectError(() => rpc('crm_save_draft', { p_deal_id: A, p_draft: DRAFT }), 'CR005', 'no new draft');
await expectError(() => rpc('crm_get_draft', { p_deal_id: A }), 'CR005', 'the draft already written is withheld');
await expectError(() => rpc('crm_update_deal', { p_deal_id: A, p_patch: JSON.stringify({ gmail_draft_id: 'r1' }) }), 'CR005', 'no Gmail draft recorded');
await expectError(() => rpc('crm_set_stage', { p_deal_id: A, p_stage: 'drafted' }), 'CR005', 'not Drafted');
await expectError(() => rpc('crm_set_stage', { p_deal_id: A, p_stage: 'sent' }), 'CR005', 'not Sent');
for (const t of ['email_sent', 'followup_sent', 'form_submitted']) {
  await expectError(() => rpc('crm_log_activity', { p_deal_id: A, p_type: t }), 'CR005', `no ${t}`);
}
try {
  await rpc('crm_log_activity', { p_deal_id: A, p_type: 'email_sent' });
} catch (e) {
  ok(/Alpha 5K unsubscribed on \w{3} \d{1,2}, \d{4}\. Calls are still OK\./.test(e.message), 'the reason is plain', e.message);
}
{
  const gone = await rpc('crm_save_draft', { p_deal_id: A, p_draft: JSON.stringify({ body: '' }) });
  ok(gone === null && (await dealIn(A)).has_draft === false, 'the old draft can still be deleted');
  const patched = await rpc('crm_update_deal', { p_deal_id: A, p_patch: JSON.stringify({ notes: 'Prefers calls', gmail_draft_id: '' }) });
  ok(patched.deal.notes === 'Prefers calls', 'other edits still save, and a Gmail draft can be cleared');
}

console.log('\nCalls and history stay open');
{
  const r = await rpc('crm_log_activity', { p_deal_id: A, p_type: 'call', p_body: 'Talked' });
  ok(r.deal.stage === 'sent', 'a call is logged and moves the stage', r.deal.stage);
  await rpc('crm_log_activity', { p_deal_id: A, p_type: 'reply', p_body: 'They wrote back' });
  ok((await dealIn(A)).stage === 'replied', 'their reply is logged');
  const B = await dealFor('Bravo 5K', 'lee@example.org');
  ok(!!(await dealIn(B)).email_opted_out_at, 'a deal added after the opt-out is covered too');
  const sent = await rpc('crm_log_activity', { p_deal_id: B, p_type: 'email_sent', p_occurred_at: daysAgo(5) });
  ok(sent.deal.stage === 'sent', 'an email from before they unsubscribed can be recorded', sent.deal.stage);
  const fu = await rpc('crm_set_stage', { p_deal_id: B, p_stage: 'followed_up', p_occurred_on: daysAgo(4).slice(0, 10) });
  ok(fu.stage === 'followed_up', '…and so can a stage dated before it', fu.stage);
  const closed = await rpc('crm_set_stage', { p_deal_id: B, p_stage: 'closed', p_outcome: 'no_response' });
  ok(closed.stage === 'closed', 'the deal can be closed');
}

console.log('\nMatched by account, and by the linked map');
const linkEvent = async (deal, owner, slug) => {
  await asPostgres();
  const { rows: [{ id }] } = await db.query(
    `INSERT INTO public.events (user_id, name, slug, status, event_date, route_count)
     VALUES ($1, $2, $2, 'draft', (now() AT TIME ZONE 'America/Chicago')::date + 5, 1) RETURNING id`, [owner, slug]);
  await db.query(`INSERT INTO public.crm_event_links (event_id, deal_id, disposition, link_source) VALUES ($1, $2, 'linked', 'manual')`, [id, deal]);
  return id;
};
{
  const SAM = await mkUser('sam.personal@example.com');
  const C = await dealFor('Charlie 5K', 'race@charlie.example');
  await asPostgres();
  await db.query(`UPDATE public.crm_contacts SET user_id = $1 WHERE email = 'race@charlie.example'`, [SAM]);
  const D = await dealFor('Delta 5K', 'race@delta.example');
  const KIM = await mkUser('kim.personal@example.com');
  await linkEvent(D, KIM, 'delta-5k');
  const E = await dealFor('Echo 5K', 'race@echo.example');
  await linkEvent(E, REP, 'echo-5k');
  await as(ADMIN);
  ok([await dealIn(C), await dealIn(D), await dealIn(E)].every((d) => d.email_opted_out_at === null), 'none of them opted out yet');
  for (const u of [SAM, KIM, REP]) await optOut(u);
  await as(ADMIN);
  ok(!!(await dealIn(C)).email_opted_out_at, 'the account on the contact, under another address');
  ok(!!(await dealIn(D)).email_opted_out_at, 'a customer who owns the linked map');
  ok((await dealIn(E)).email_opted_out_at === null, "a rep's own opt-out never marks a customer's deal");
  const kim = (await rpc('crm_list_signups', { p_scope: 'all' })).find((s) => s.user_id === KIM);
  ok(!!kim?.email_opted_out_at, 'Signups shows it per account');
}

console.log('\nWhat reps see');
await as(REP);
{
  const d = await dealIn(A);
  ok(!!d.email_opted_out_at && !('contact_email' in d), 'the opt-out shows before claiming; contact details do not', Object.keys(d).length);
}
await as(LEE);
await expectError(() => rpc('crm_get_draft', { p_deal_id: A }), '42501', 'non-staff are refused as before');

console.log('\nResubscribing clears it');
await asPostgres();
await db.query(`UPDATE public.profiles SET lifecycle_unsubscribed_at = NULL WHERE user_id = $1`, [LEE]);
await as(ADMIN);
ok((await dealIn(A)).email_opted_out_at === null, 'worked out on read, nothing left behind');

console.log('\nDo not contact stops the lifecycle emails');
const candidateIds = async () => {
  await asPostgres();
  return (await db.query(`SELECT user_id FROM public.lifecycle_email_candidates(false)`)).rows.map((r) => r.user_id);
};
{
  // Only the address ties Ana to her contact; only the map ties Bo to his deal.
  const ANA = await mkUser('Ana@Example.net');
  const BO = await mkUser('bo.personal@example.net');
  const F = await dealFor('Foxtrot 5K', 'ana@example.net');
  const G = await dealFor('Golf 5K', 'race@golf.example');
  await asPostgres();
  await db.query(`INSERT INTO public.events (user_id, name, slug, status, event_date, route_count)
                  VALUES ($1, 'Ana 5K', 'ana-5k', 'draft', (now() AT TIME ZONE 'America/Chicago')::date + 5, 1)`, [ANA]);
  await linkEvent(G, BO, 'golf-5k');
  // Every logged activity counts as a rep's touch. The log is append-only, so age it with triggers off.
  const ageOut = async () => {
    await asPostgres();
    await db.exec(`SET session_replication_role = replica;
                   UPDATE public.crm_activities SET occurred_at = now() - interval '30 days';
                   SET session_replication_role = DEFAULT;`);
  };
  await ageOut();
  let ids = await candidateIds();
  ok(ids.includes(ANA) && ids.includes(BO), 'both are due an email to start with');

  await as(ADMIN);
  await rpc('crm_log_activity', { p_deal_id: F, p_type: 'call' });
  ids = await candidateIds();
  ok(!ids.includes(ANA) && ids.includes(BO), 'a rep called Ana this week, so no automated email');
  await ageOut();

  await as(ADMIN);
  await rpc('crm_save_draft', { p_deal_id: F, p_draft: DRAFT });
  await rpc('crm_mark_dnc', { p_deal_id: F, p_scope: 'contact', p_reason: 'Asked us to stop' });
  await rpc('crm_mark_dnc', { p_deal_id: G, p_scope: 'contact', p_reason: 'Asked us to stop' });
  await expectError(() => rpc('crm_get_draft', { p_deal_id: F }), 'CR002', 'a do-not-contact draft is withheld too');
  await asPostgres();
  await ageOut();
  ids = await candidateIds();
  ok(!ids.includes(ANA), 'do not contact, matched by email');
  ok(!ids.includes(BO), 'do not contact, matched by the linked map');
}

done();
