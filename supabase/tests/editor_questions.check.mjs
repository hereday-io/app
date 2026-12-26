// "Ask us" in the phone editor (20261226170000): a question lands in the
// CRM as work due today, on the right deal, and the function gives a caller
// nothing they couldn't already reach. Fixtures only; touches no real
// database.
//
//   npm run test:db
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const { db } = await createDb(REPO_ROOT);
const { ok, as, asPostgres, rpc, expectError, mkUser, done } = testKit(db);

const STEP = 'Answer their question from the map editor';
const QUESTION = 'How do I show two laps?';

const ADMIN = await mkUser('founder@example.com', 'google');
await db.query(`UPDATE public.profiles SET is_admin = true, display_name = 'Admin' WHERE user_id = $1`, [ADMIN]);
const ME = await mkUser('director@example.org', 'email');
const OTHER = await mkUser('other@example.org', 'email');
const LEAD = await mkUser('lead@example.org', 'email');
const DNC = await mkUser('dnc@example.org', 'email');

const mkEvent = async (owner, name, slug) => (await db.query(
  `INSERT INTO public.events (user_id, name, slug, city, event_date, status)
   VALUES ($1, $2, $3, 'Lincolnwood', '2027-04-10', 'draft') RETURNING id`, [owner, name, slug])).rows[0].id;
const MINE = await mkEvent(ME, 'Spring Fling 5K', 'spring-fling-5k');
const THEIRS = await mkEvent(OTHER, 'Other 5K', 'other-5k');
const KNOWN = await mkEvent(LEAD, 'Harbor Run 10K', 'harbor-run-10k');
const BLOCKED = await mkEvent(DNC, 'Quiet 5K', 'quiet-5k');

const ask = (event, question = QUESTION, context = null) =>
  rpc('ask_editor_question', { p_event_id: event, p_question: question, p_context: context });
const dealFor = async (event) => {
  await asPostgres();
  return (await db.query(
    `SELECT d.*, d.next_step_at = crm_internal.today() AS due_today
       FROM public.crm_event_links l JOIN public.crm_deals d ON d.id = l.deal_id
      WHERE l.event_id = $1`, [event])).rows[0];
};
const count = async (sql) => {
  await asPostgres();
  return (await db.query(`SELECT count(*)::int AS n FROM ${sql}`)).rows[0].n;
};

console.log('\nRefused');
await as(ME);
await expectError(() => ask(MINE, '   '), '22023', 'an empty question');
await expectError(() => ask(MINE, 'x'.repeat(2001)), '22023', 'a 2,001-character question');
await expectError(() => ask(THEIRS), 'P0002', "someone else's event");
await asPostgres();
await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ role: 'anon' })]);
await db.exec('SET ROLE anon');
await expectError(() => ask(MINE), '42501', 'signed out');
ok(await count('public.crm_deals') === 0, 'and none of it reached the CRM');

console.log('\nFirst question');
await as(ME);
{
  const r = await ask(MINE, QUESTION, `drawing the course,\n 1.2 mi ${'x'.repeat(300)}`);
  ok(JSON.stringify(r) === '{"ok":true}', 'the caller learns only that it worked', r);
  const d = await dealFor(MINE);
  ok(d?.source === 'inbound' && d.race_name === 'Spring Fling 5K', 'creates an inbound deal', d);
  ok(d?.next_step === STEP && d.due_today, 'and the answer is due today', d);

  await as(ADMIN);
  const { deal, timeline } = await rpc('crm_get_deal', { p_slug: 'spring-fling-5k-2027' });
  ok(deal.is_due === true, 'an admin sees it under Follow-ups due');
  const note = timeline?.find((t) => t.meta?.kind === 'editor_question');
  ok(note?.quote === QUESTION, 'with their words', note);
  ok(note?.meta.context.startsWith('drawing the course, 1.2 mi') && note.meta.context.length === 200,
    'and where they were, on one short line', note?.meta);
}

console.log('\nSecond question');
await as(ME);
await ask(MINE, 'And how do I print it?');
ok(await count('public.crm_deals') === 1, 'reuses the deal');
ok(await count(`public.crm_activities WHERE meta->>'kind' = 'editor_question'`) === 2, 'and keeps both questions');

console.log('\nA race already in the CRM, closed');
await as(ADMIN);
{
  const { deal: { id } } = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: 'Harbor Run 10K', race_date: '2027-04-11' }) });
  await rpc('crm_upsert_contact', { p_deal_id: id, p_contact: JSON.stringify({ email: 'lead@example.org', email_source: 'https://example.org/contact' }) });
  await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'closed', p_outcome: 'no_response' });
  await as(LEAD);
  await ask(KNOWN);
  const d = await dealFor(KNOWN);
  ok(d?.id === id && d.stage === 'replied' && d.outcome === null && d.due_today, 'goes on that deal and reopens it', d);
}

console.log('\nDo not contact');
await as(ADMIN);
{
  const { deal: { id } } = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: 'Quiet 5K', race_date: '2027-04-10' }) });
  await rpc('crm_upsert_contact', { p_deal_id: id, p_contact: JSON.stringify({ email: 'dnc@example.org', email_source: 'https://example.org/contact' }) });
  await rpc('crm_mark_dnc', { p_deal_id: id, p_scope: 'contact', p_reason: 'asked' });
  await as(DNC);
  await expectError(() => ask(BLOCKED), 'CR002', 'is refused, not filed where nobody looks');
  ok(!(await dealFor(BLOCKED)), 'and leaves nothing behind');
}

console.log('\nDaily limit');
await as(ME);
for (let i = 0; i < 18; i++) await ask(MINE);
await expectError(() => ask(MINE), '54000', 'the 21st question in a day');

done();
