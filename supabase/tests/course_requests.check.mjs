// "Send us your course" (20261226120000): an organizer's request from a
// phone lands in the CRM as work due today, on the right deal, and the
// function gives a caller nothing they couldn't already reach.
// Fixtures only; touches no real database.
//
//   npm run test:db
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const { db } = await createDb(REPO_ROOT);
const { ok, as, asPostgres, rpc, expectError, mkUser, done } = testKit(db);

const LINK = 'https://www.strava.com/routes/123';
const STEP = 'Build their map from the course they sent (promised in 2 business days)';

const KEVIN = await mkUser('founder@gmail.com', 'google');
await db.query(`UPDATE public.profiles SET is_admin = true, display_name = 'Kevin' WHERE user_id = $1`, [KEVIN]);
const ME = await mkUser('director@example.org', 'email');
const OTHER = await mkUser('other@example.org', 'email');
const LEAD = await mkUser('lead@example.org', 'email');
const DNC = await mkUser('dnc@example.org', 'email');

const mkEvent = async (owner, name, slug, date = '2027-04-10') => (await db.query(
  `INSERT INTO public.events (user_id, name, slug, city, event_date, status)
   VALUES ($1, $2, $3, 'Lincolnwood', $4::date, 'draft') RETURNING id`, [owner, name, slug, date])).rows[0].id;
const MINE = await mkEvent(ME, 'Spring Fling 5K', 'spring-fling-5k');
const THEIRS = await mkEvent(OTHER, 'Other 5K', 'other-5k');
const DISMISSED = await mkEvent(OTHER, 'Test Then Real 5K', 'test-then-real-5k');
const KNOWN = await mkEvent(LEAD, 'Harbor Run 10K', 'harbor-run-10k');
const BLOCKED = await mkEvent(DNC, 'Quiet 5K', 'quiet-5k');

const request = (event, link = null, notes = null) =>
  rpc('request_course_build', { p_event_id: event, p_link: link, p_notes: notes });
const dealFor = async (event) => {
  await asPostgres();
  const { rows } = await db.query(
    `SELECT d.*, d.next_step_at = crm_internal.today() AS due_today
       FROM public.crm_event_links l JOIN public.crm_deals d ON d.id = l.deal_id
      WHERE l.event_id = $1`, [event]);
  return rows[0];
};
const count = async (sql, params) => {
  await asPostgres();
  return (await db.query(`SELECT count(*)::int AS n FROM ${sql}`, params)).rows[0].n;
};

console.log('\nRefused');
await as(ME);
await expectError(() => request(MINE), '22023', 'nothing sent');
await expectError(() => request(MINE, 'javascript:alert(1)'), '22023', 'a javascript: link');
await expectError(() => request(MINE, 'https://a b'), '22023', 'a link with a space');
await expectError(() => request(MINE, null, 'x'.repeat(2001)), '22023', 'a 2,001-character note');
await expectError(() => request(THEIRS, LINK), 'P0002', "someone else's event");
await asPostgres();
await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'anon' })]);
await db.exec('SET ROLE anon');
await expectError(() => request(MINE, LINK), '42501', 'signed out');
ok(await count('public.crm_deals') === 0, 'and none of it reached the CRM');

console.log('\nFirst request');
await as(ME);
{
  const r = await request(MINE, LINK, 'Starts at the park. Two water stops.');
  ok(JSON.stringify(r) === '{"ok":true}', 'the caller learns only that it worked', r);
  const d = await dealFor(MINE);
  ok(d?.source === 'inbound' && d.race_name === 'Spring Fling 5K' && d.town === 'Lincolnwood', 'creates an inbound deal', d);
  ok(d?.course_map_url === LINK, 'with the course link');
  ok(d?.next_step === STEP && d.due_today, 'and the build due today', d);
  ok(d?.owner_id === null, 'unclaimed');
  const { rows: [c] } = await db.query(`SELECT email, email_source, user_id FROM public.crm_contacts WHERE id = $1`, [d.primary_contact_id]);
  ok(c.email === 'director@example.org' && c.email_source === 'hereday_signup' && c.user_id === ME, 'the contact is their account', c);

  await as(KEVIN);
  const { deal, timeline } = await rpc('crm_get_deal', { p_slug: 'spring-fling-5k-2027' });
  ok(deal.is_due === true, 'an admin sees it under Follow-ups due');
  const note = timeline?.find((t) => t.meta?.kind === 'course_request');
  ok(note?.quote === 'Starts at the park. Two water stops.' && note.body.includes(LINK), 'with their words and the link', note);
  const list = await rpc('crm_list_signups', { p_scope: 'untriaged' });
  ok(!list.some((s) => s.email === 'director@example.org'), 'and it leaves the signups queue');
}

console.log('\nSecond request for the same event');
await as(ME);
{
  await request(MINE, 'https://example.org/better-map.pdf');
  ok(await count('public.crm_deals') === 1, 'reuses the deal');
  ok((await dealFor(MINE)).course_map_url === LINK, 'keeps the first link on the deal');
  ok(await count(`public.crm_activities WHERE meta->>'kind' = 'course_request'`) === 2, 'and logs both requests');
}

console.log('\nA race already in the CRM');
await as(KEVIN);
{
  const created = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: 'Harbor Run 10K', race_date: '2027-04-11' }) });
  const id = created.deal.id;
  await rpc('crm_upsert_contact', { p_deal_id: id, p_contact: JSON.stringify({ email: 'lead@example.org', email_source: 'https://example.org/contact' }) });
  await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'closed', p_outcome: 'no_response' });
  await as(LEAD);
  await request(KNOWN, null, 'Out and back on the harbor path');
  const d = await dealFor(KNOWN);
  ok(d?.id === id, 'goes on the deal we already had', d?.slug);
  ok(d?.stage === 'replied' && d.outcome === null && d.closed_at === null && d.due_today, 'and reopens it', d);
  ok(d?.owner_id === KEVIN, 'keeping its owner');
}

console.log('\nAn event dismissed as not a customer');
await as(KEVIN);
await rpc('crm_triage_event', { p_event_id: DISMISSED, p_action: 'dismiss', p_reason: 'test event' });
await as(OTHER);
await request(DISMISSED, LINK);
ok((await dealFor(DISMISSED))?.next_step === STEP, 'comes back as a deal');

console.log('\nDo not contact');
await as(KEVIN);
{
  const created = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: 'Quiet 5K', race_date: '2027-04-10' }) });
  await rpc('crm_upsert_contact', { p_deal_id: created.deal.id, p_contact: JSON.stringify({ email: 'dnc@example.org', email_source: 'https://example.org/contact' }) });
  await rpc('crm_mark_dnc', { p_deal_id: created.deal.id, p_scope: 'contact', p_reason: 'asked' });
  await as(DNC);
  await expectError(() => request(BLOCKED, LINK), 'CR002', 'is refused, not filed where nobody looks');
  ok(!(await dealFor(BLOCKED)), 'and leaves nothing behind');
}

console.log('\nDaily limit');
await as(ME);
for (let i = 0; i < 8; i++) await request(MINE, LINK);
await expectError(() => request(MINE, LINK), '54000', 'the 11th request in a day');

done();
