// CRM deal links (20261217120000): the backfill from import metadata on a
// deal imported the old way, note cleanup, masking of the contact form,
// crm_import / crm_update_deal taking the links, and the URL CHECK.
// Fixtures only; touches no real database.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';
import { toImportRow } from '../../scripts/lib/discovery.mjs';

const MIGRATION = '20261217120000_crm_deal_links.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

// Everything before this migration, so a deal can be imported the old way.
const { db } = await createDb(REPO_ROOT, { stopBefore: MIGRATION });
const { ok, as, asPostgres, rpc, expectError, mkUser, done } = testKit(db);

await asPostgres();
const KEVIN = await mkUser('founder@gmail.com', 'google');
await db.query(`UPDATE public.profiles SET is_admin = true, display_name = 'Kevin' WHERE user_id = $1`, [KEVIN]);
const REP = await mkUser('pat@hereday.io', 'google');

const RACE_PAGE = 'https://runsignup.com/Race/IL/Woodstock/ReindeerRun';
const RACE_SITE = 'https://woodstockrotary.org/reindeer';
const FORM = 'https://runsignup.com/Race/Info/IL/Woodstock/ReindeerRun#contactFormSection';
const RESULTS = 'https://runsignup.com/Race/Results/12345';

const candidate = (over = {}) => ({
  race_name: 'Woodstock Reindeer Run', race_date: '2027-01-09', date_verified: true,
  date_source: RACE_SITE, town: 'Woodstock, IL', tier: 1,
  distances: ['5K'], est_participants: 350, participants_source: RESULTS,
  org: { name: 'Woodstock Rotary', type: 'service_club', description: null },
  contact: { full_name: 'Lee', role: 'Race director', form_url: FORM },
  course_map_url: null, map_type: 'none', fit_flags: [],
  found_via: [RACE_PAGE, RACE_SITE],
  why: 'Rotary-run 5K, 350 finishers last year, no published map.',
  ...over,
});

console.log('\nBefore: a deal imported the old way');
await as(KEVIN);
{
  // What discovery wrote before this change: links only in notes and raw.
  const row = toImportRow(candidate(), { discoveredOn: '2026-10-19' });
  for (const k of ['race_url', 'contact_form_url', 'results_url', 'date_source_url']) delete row[k];
  row.notes = [
    'Rotary-run 5K, 350 finishers last year, no published map.',
    'Found by weekly discovery on 2026-10-19.',
    'Contact: Lee, Race director.',
    `Contact form: ${FORM}`,
    'Distances: 5K.',
    `350 finishers last year (${RESULTS}).`,
  ].join('\n');
  const applied = await rpc('crm_import', { p_rows: JSON.stringify([row]), p_source: 'discovered', p_dry_run: false });
  ok(applied.counts.created === 1, 'old-shape import created', applied.counts);
}

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
await db.exec(migrationSql); // pasted twice by mistake: harmless
ok(true, 'applies, and applies again');

console.log('\nBackfill');
await as(KEVIN);
{
  const { deal } = await rpc('crm_get_deal', { p_slug: 'woodstock-reindeer-run-2027' });
  ok(deal.race_url === RACE_PAGE, 'race_url is the first found_via URL', deal.race_url);
  ok(deal.contact_form_url === FORM, 'contact_form_url from raw.contact_form', deal.contact_form_url);
  ok(deal.results_url === RESULTS, 'results_url from raw.participants_source', deal.results_url);
  ok(deal.date_source_url === RACE_SITE, 'date_source_url from raw.date_source', deal.date_source_url);
  ok(!deal.notes.includes('Contact form:'), 'the repeated contact-form line is gone', deal.notes);
  ok(deal.notes.includes('350 finishers last year.') && !deal.notes.includes(RESULTS),
    'the finishers line keeps its count, loses the repeated URL', deal.notes);
  ok(deal.notes.startsWith('Rotary-run 5K') && deal.notes.includes('Distances: 5K.'), 'the rest of the notes is untouched');
}

console.log('\nMasking');
await as(REP);
{
  const w = (await rpc('crm_list_deals')).find((x) => x.slug === 'woodstock-reindeer-run-2027');
  ok(w.race_url === RACE_PAGE && w.results_url === RESULTS && w.date_source_url === RACE_SITE,
    'a rep sees the public links before claiming', w);
  ok(w.has_contact_form === true && w.contact_form_url === undefined,
    'the contact form is masked until claimed, like email and phone', w);
  const claimed = await rpc('crm_claim_deal', { p_deal_id: w.id });
  ok(claimed.contact_form_url === FORM, 'claiming unlocks the contact form', claimed.contact_form_url);
}

console.log('\nImport takes links as fields');
await as(KEVIN);
{
  const row = toImportRow(candidate({
    race_name: 'Belvidere Frost Five', race_date: '2027-02-06',
    found_via: ['https://runsignup.com/Race/IL/Belvidere/FrostFive'],
  }), { discoveredOn: '2026-12-21' });
  const bad = { ...row, slug: 'bad-links-race-2027', race_name: 'Bad Links Race', contact_form_url: 'mailto:x@y.org' };
  const dry = await rpc('crm_import', { p_rows: JSON.stringify([row, bad]), p_source: 'discovered', p_dry_run: true });
  ok(dry.rows[1].warnings.some((w) => w.includes('contact_form_url dropped')), 'a non-URL link is dropped with a warning', dry.rows[1]);
  await rpc('crm_import', { p_rows: JSON.stringify([row]), p_source: 'discovered', p_dry_run: false });
  const { deal } = await rpc('crm_get_deal', { p_slug: row.slug });
  ok(deal.race_url === 'https://runsignup.com/Race/IL/Belvidere/FrostFive' && deal.contact_form_url === FORM
     && deal.results_url === RESULTS && deal.date_source_url === RACE_SITE, 'new imports land with all four links', deal);
  ok(!/https?:\/\//.test(deal.notes), 'and with no URLs in the notes', deal.notes);

  // fill_blanks never overwrites a link someone already set.
  await rpc('crm_update_deal', { p_deal_id: deal.id, p_patch: JSON.stringify({ race_url: 'https://frostfive.org' }) });
  const refill = await rpc('crm_import', { p_rows: JSON.stringify([row]), p_source: 'discovered', p_mode: 'fill_blanks', p_dry_run: false });
  ok(refill.rows[0].action === 'filled', 'fill_blanks run', refill.rows[0]);
  const after = (await rpc('crm_get_deal', { p_slug: row.slug })).deal;
  ok(after.race_url === 'https://frostfive.org', 'fill_blanks keeps an edited link', after.race_url);
}

console.log('\nEditing links');
await as(KEVIN);
{
  const { deal } = await rpc('crm_get_deal', { p_slug: 'woodstock-reindeer-run-2027' });
  const r = await rpc('crm_update_deal', {
    p_deal_id: deal.id,
    p_patch: JSON.stringify({ results_url: ' https://runsignup.com/Race/Results/99 ', date_source_url: '' }),
    p_expected_updated_at: deal.updated_at,
  });
  ok(r.deal.results_url === 'https://runsignup.com/Race/Results/99', 'a link is trimmed and saved', r.deal.results_url);
  ok(r.deal.date_source_url === null, 'an empty link clears it', r.deal.date_source_url);
  await expectError(() => rpc('crm_update_deal', {
    p_deal_id: deal.id, p_patch: JSON.stringify({ race_url: 'woodstockrotary.org' }) }), '22023', 'a link without http(s) → 22023');
  const g = await rpc('crm_update_deal', { p_deal_id: deal.id, p_patch: JSON.stringify({ gmail_thread_id: '18c2f0a1b2c3d4e5' }) });
  ok(g.deal.gmail_thread_id === '18c2f0a1b2c3d4e5', 'gmail_thread_id is accepted (the 20261013 fields prod was missing)');
}
await as(REP);
{
  const { deal } = await rpc('crm_get_deal', { p_slug: 'belvidere-frost-five-2027' });
  await expectError(() => rpc('crm_update_deal', { p_deal_id: deal.id, p_patch: JSON.stringify({ race_url: 'https://x.org' }) }),
    '42501', "a rep can't edit links on a deal they don't own");
}

console.log('\nCHECK');
await asPostgres();
await expectError(() => db.query(`UPDATE public.crm_deals SET race_url = 'javascript:alert(1)' WHERE slug = 'woodstock-reindeer-run-2027'`),
  '23514', 'the table refuses a non-http link even from postgres');

done();
