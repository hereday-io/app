// Follow-ups from Change stage (20261217130000): moving a deal to Sent by
// hand sets its follow-up like logging the send does, a first Followed up
// sets the last chaser, a reply clears the automatic reminders, and the
// backfill dates deals already marked Sent. Fixtures only.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const MIGRATION = '20261217130000_crm_stage_followups.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

const { db } = await createDb(REPO_ROOT, { stopBefore: MIGRATION });
const { ok, as, asPostgres, rpc, mkUser, done } = testKit(db);

await asPostgres();
const KEVIN = await mkUser('founder@gmail.com', 'google');
await db.query(`UPDATE public.profiles SET is_admin = true, display_name = 'Kevin' WHERE user_id = $1`, [KEVIN]);

const CHASE = "Follow up once (call if there's a phone)";
const LAST = 'No reply? Close as no response';
// Computed as postgres: client roles can't call crm_internal.
const { rows: [due] } = await db.query(
  `SELECT crm_internal.add_business_days('2026-10-23', 5)::text AS old_due,
          crm_internal.add_business_days(crm_internal.today(), 5)::text AS new_due`);

const create = async (name) => {
  const d = await rpc('crm_create_deal', { p_deal: JSON.stringify({ race_name: name, race_date: '2027-03-01' }) });
  return d.deal?.id ?? d.id;
};

console.log('\nBefore: marked Sent by hand the old way');
await as(KEVIN);
const OLD = await create('Old Way 5K');
{
  const d = await rpc('crm_set_stage', { p_deal_id: OLD, p_stage: 'sent', p_occurred_on: '2026-10-23' });
  ok(d.next_step_at === null, 'the old crm_set_stage left no follow-up (the bug)', d.next_step_at);
}

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
await db.exec(migrationSql);
ok(true, 'applies, and applies again');

console.log('\nBackfill');
await as(KEVIN);
{
  const { deal } = await rpc('crm_get_deal', { p_slug: 'old-way-5k-2027' });
  ok(deal.next_step === CHASE, 'gets the follow-up step', deal.next_step);
  ok(deal.next_step_at === due.old_due, 'dated 5 business days after it was sent', deal.next_step_at);
  ok(deal.is_due === true, 'and shows under Follow-ups due, because it is overdue', deal.is_due);
}

console.log('\nChange stage now');
await as(KEVIN);
{
  const id = await create('New Way 5K');
  const sent = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'sent' });
  ok(sent.next_step === CHASE && sent.next_step_at === due.new_due,
    'Sent → follow up in 5 business days', { s: sent.next_step, at: sent.next_step_at });

  const followed = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'followed_up' });
  ok(followed.next_step === LAST && followed.next_step_at === due.new_due,
    'first Followed up → the last chaser', { s: followed.next_step, at: followed.next_step_at });

  const replied = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'replied' });
  ok(replied.next_step == null && replied.next_step_at === null, 'Replied clears the automatic reminder', replied);
}
{
  const id = await create('Typed Step 5K');
  await rpc('crm_update_deal', { p_deal_id: id, p_patch: JSON.stringify({ next_step: 'Call Tuesday', next_step_at: '2027-01-05' }) });
  const sent = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'sent' });
  ok(sent.next_step === 'Call Tuesday' && sent.next_step_at === '2027-01-05', 'a typed next step survives Sent', sent);
  const replied = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'replied' });
  ok(replied.next_step === 'Call Tuesday', '…and survives Replied', replied.next_step);
}
{
  const id = await create('Closed 5K');
  await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'sent' });
  const closed = await rpc('crm_set_stage', { p_deal_id: id, p_stage: 'closed', p_outcome: 'no_response' });
  ok(closed.next_step == null && closed.next_step_at === null && closed.is_due === false, 'closing still clears it', closed);
}

done();
