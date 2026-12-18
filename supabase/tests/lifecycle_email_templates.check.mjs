// Editable lifecycle email templates (20261217160000): the table takes
// appended versions from the edge function only, keeps its history, and
// is closed to the client. Fixtures only.
//
//   npm run test:db
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createDb, testKit, REPO_ROOT } from './pglite.mjs';

const MIGRATION = '20261217160000_lifecycle_email_templates.sql';
const migrationSql = readFileSync(join(REPO_ROOT, 'supabase', 'migrations', MIGRATION), 'utf8');

const { db } = await createDb(REPO_ROOT);
const { ok, as, asPostgres, expectError, mkUser, done } = testKit(db);

console.log('\nMigration');
await asPostgres();
await db.exec(migrationSql);
ok(true, 'applies again on top of itself');

const admin = await mkUser('admin@example.com', 'google');
const organizer = await mkUser('organizer@example.com', 'google');

console.log('\nService role (the edge function)');
await asPostgres();
await db.exec('SET ROLE service_role');
const save = (variant, fields) => db.query(
  `INSERT INTO public.lifecycle_email_templates (variant, fields, created_by) VALUES ($1, $2, $3) RETURNING id`,
  [variant, fields === null ? null : JSON.stringify(fields), admin]);
await save('publish_nudge', { subject: 'v1' });
await save('publish_nudge', { subject: 'v2' });
await save('resume_draft.no_course', { subject: 'draft' });
await save('publish_nudge', null);
{
  const { rows } = await db.query(
    `SELECT DISTINCT ON (variant) variant, fields FROM public.lifecycle_email_templates
     ORDER BY variant, id DESC`);
  const current = Object.fromEntries(rows.map((r) => [r.variant, r.fields]));
  ok(current.publish_nudge === null, 'the newest row wins, and a reset is a NULL row');
  ok(current['resume_draft.no_course']?.subject === 'draft', 'dotted variant names are accepted');
  const { rows: [{ n }] } = await db.query(
    `SELECT count(*)::int AS n FROM public.lifecycle_email_templates WHERE variant = 'publish_nudge'`);
  ok(n === 3, 'every version is kept');
}
await expectError(() => save('Bad Name', {}), '23514', 'variant names are checked');
await expectError(() => save('publish_nudge', ['not', 'an', 'object']), '23514', 'fields must be an object');
await expectError(() => db.query(`UPDATE public.lifecycle_email_templates SET fields = NULL`), '42501',
  'the function can’t rewrite history');
await expectError(() => db.query(`DELETE FROM public.lifecycle_email_templates`), '42501',
  'the function can’t delete history');

console.log('\nClient roles');
await as(organizer);
await expectError(() => db.query(`SELECT * FROM public.lifecycle_email_templates`), '42501',
  'signed-in users can’t read templates');
await expectError(
  () => db.query(`INSERT INTO public.lifecycle_email_templates (variant, fields) VALUES ('published', '{}')`),
  '42501', 'signed-in users can’t write templates');
await asPostgres();
await db.exec('SET ROLE anon');
await expectError(() => db.query(`SELECT * FROM public.lifecycle_email_templates`), '42501',
  'anon can’t read templates');
await asPostgres();

done();
