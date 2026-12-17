// Outreach drafts on the deal (20261217143000): an admin drafts an
// unclaimed lead, reps see only that a draft exists until they claim it,
// the owner's name and opening line fill the tokens, and the campaign's
// rules (no dashes, a map link for built/rebuilt, never a do-not-contact
// deal) are enforced. Fixtures only.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';
import { toImportRow } from '../../scripts/lib/discovery.mjs';

const MIGRATION = '20261217143000_crm_drafts.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

const { db } = await createDb(REPO_ROOT, { stopBefore: MIGRATION });
const { ok, as, asPostgres, rpc, expectError, mkUser, done } = testKit(db);

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
await db.exec(migrationSql);
ok(true, 'applies, and applies again');

const KEVIN = await mkUser('founder@gmail.com', 'google');
await db.query(`UPDATE public.profiles SET is_admin = true, display_name = 'kevin' WHERE user_id = $1`, [KEVIN]);
await db.query(`INSERT INTO crm_internal.rep_openings (user_id, opening) VALUES ($1, 'I built a mapping tool for race directors')`, [KEVIN]);
const REP = await mkUser('pat@hereday.io', 'google');
const STRANGER = await mkUser('runner@gmail.com', 'google');

{
  const { rows } = await db.query(`
    SELECT has_function_privilege('anon', 'public.crm_get_draft(uuid)', 'execute') AS get,
           has_function_privilege('anon', 'public.crm_save_draft(uuid, jsonb)', 'execute') AS save,
           has_table_privilege('authenticated', 'public.crm_drafts', 'select') AS tbl`);
  ok(!rows[0].get && !rows[0].save && !rows[0].tbl, 'anon cannot call the RPCs; nobody reads the table directly', rows[0]);
}

const candidate = (name, over = {}) => ({
  race_name: name, race_date: '2027-02-06', date_verified: true,
  date_source: 'https://example.org/race', town: 'Woodstock, IL', tier: 1,
  distances: ['5K'], est_participants: 300, participants_source: 'https://runsignup.com/Race/Results/1',
  org: { name: `${name} Rotary`, type: 'service_club', description: null },
  contact: { full_name: 'Lee Park', role: 'Race director', email: 'lee@example.org', email_source: 'https://example.org/contact' },
  course_map_url: null, map_type: 'description', fit_flags: [],
  found_via: ['https://runsignup.com/Race/IL/Woodstock/X'],
  why: 'Rotary-run 5K with a route description and no map.',
  ...over,
});

await as(KEVIN);
const rows = ['Snowshoe Shuffle', 'Frosty Five', 'Quiet Pond Run'].map((n) => toImportRow(candidate(n), { discoveredOn: '2026-12-21' }));
const imported = await rpc('crm_import', { p_rows: JSON.stringify(rows), p_source: 'discovered', p_dry_run: false });
ok(imported.counts.created === 3, 'three unclaimed leads imported', imported.counts);
const slugs = imported.rows.map((r) => r.slug);
const idOf = async (slug) => (await rpc('crm_get_deal', { p_slug: slug })).deal.id;
const [A, B, C] = await Promise.all(slugs.map(idOf));

const BUILT = {
  play: 'built',
  subject: 'Made you a course map for Snowshoe Shuffle',
  body: 'Hi Lee,\n\n{{opening}}, and I made one for the Snowshoe Shuffle:\n\n{{map_link}}\n\n{{rep_name}}\nhereday.io',
  notes: 'Routes: 5K\nStart/finish: Main St and 1st Ave',
};

console.log('\nAn admin drafts an unclaimed lead');
{
  const d = await rpc('crm_save_draft', { p_deal_id: A, p_draft: JSON.stringify(BUILT) });
  ok(d.play === 'built' && d.body.includes('{{map_link}}') && d.written_by === 'kevin', 'saved', d);
  ok(d.rep_name === null && d.opening === null, 'no name or opening while nobody owns it', d);
  const again = await rpc('crm_save_draft', { p_deal_id: A, p_draft: JSON.stringify({ ...BUILT, subject: 'Made you a map' }) });
  ok(again.subject === 'Made you a map', 'saving again replaces it', again.subject);
}

console.log('\nThe rules');
await expectError(() => rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ ...BUILT, body: 'Hi Lee — {{map_link}}' }) }),
  '22023', 'an em dash is refused');
await expectError(() => rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ ...BUILT, subject: 'Map – free' }) }),
  '22023', 'an en dash in the subject is refused');
await expectError(() => rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ ...BUILT, play: 'rebuilt', body: 'Hi Lee, no link' }) }),
  '22023', 'a rebuilt draft without {{map_link}} is refused');
await expectError(() => rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ ...BUILT, play: 'sent' }) }),
  '22023', 'an unknown play is refused');
await expectError(() => rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ ...BUILT, subject: ' ' }) }),
  '22023', 'a draft needs a subject');
{
  const offer = await rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ play: 'offer', subject: 'A course map for Frosty Five, half off', body: 'Hi Lee,\n\n{{opening}}.\n\n{{rep_name}}' }) });
  ok(offer.play === 'offer', 'an offer draft needs no map link', offer.play);
}

console.log('\nWhat a rep sees before claiming');
await as(REP);
{
  const list = await rpc('crm_list_deals', {});
  const a = list.find((d) => d.id === A);
  ok(a.has_draft === true && a.draft_play === 'built', 'has_draft and draft_play in the list', { has: a.has_draft, play: a.draft_play });
  ok(list.find((d) => d.id === C).has_draft === false, 'no draft, has_draft false');
  await expectError(() => rpc('crm_get_draft', { p_deal_id: A }), '42501', 'cannot read the draft of an unclaimed deal');
  await expectError(() => rpc('crm_save_draft', { p_deal_id: A, p_draft: JSON.stringify(BUILT) }), '42501', 'cannot write it either');
}

console.log('\nAfter claiming');
await as(REP);
{
  await rpc('crm_claim_deal', { p_deal_id: A });
  const d = await rpc('crm_get_draft', { p_deal_id: A });
  ok(d.rep_name === 'Pat', "the owner's first name", d.rep_name);
  ok(d.opening === 'I work on Hereday, a mapping tool for race directors', 'a rep without a set opening gets the default', d.opening);
  ok(d.map_link === null, 'no map linked yet', d.map_link);
  await rpc('crm_update_deal', { p_deal_id: A, p_patch: JSON.stringify({ hereday_link: 'https://hereday.io/e/snowshoe-shuffle' }) });
  ok((await rpc('crm_get_draft', { p_deal_id: A })).map_link === 'https://hereday.io/e/snowshoe-shuffle', 'the linked map fills {{map_link}}');
  const edited = await rpc('crm_save_draft', { p_deal_id: A, p_draft: JSON.stringify({ ...BUILT, notes: 'Mine now' }) });
  ok(edited.updated_by === 'pat' && edited.written_by === 'kevin', 'the owner can edit it; who wrote it is kept', edited);
}

console.log("An admin's own opening line");
await as(KEVIN);
{
  await rpc('crm_claim_deal', { p_deal_id: B });
  const d = await rpc('crm_get_draft', { p_deal_id: B });
  ok(d.rep_name === 'Kevin' && d.opening === 'I built a mapping tool for race directors', 'rep_openings wins', d);
}

console.log('\nDo not contact, deleting, strangers');
await as(KEVIN);
{
  await rpc('crm_mark_dnc', { p_deal_id: C, p_scope: 'account', p_reason: 'Asked us to stop' });
  await expectError(() => rpc('crm_save_draft', { p_deal_id: C, p_draft: JSON.stringify(BUILT) }), 'CR002', 'never drafts a do-not-contact deal');
  const gone = await rpc('crm_save_draft', { p_deal_id: B, p_draft: JSON.stringify({ body: '' }) });
  ok(gone === null && (await rpc('crm_get_draft', { p_deal_id: B })) === null, 'an empty body deletes the draft');
  const list = await rpc('crm_list_deals', {});
  ok(list.find((d) => d.id === B).has_draft === false, '…and has_draft goes false');
}
await as(STRANGER);
await expectError(() => rpc('crm_get_draft', { p_deal_id: A }), '42501', 'a signed-in non-staff user is refused');

done();
