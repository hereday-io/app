# Apply or roll back a migration

There is one database and it is live. **Never run `supabase db push`.** The
migration history recorded in Supabase doesn't match the file names here, so
a push would try to run old migrations again.

## Write it

1. Add `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`.
2. Grant access to new tables in the same file. See
   [supabase/README.md](../../supabase/README.md).
3. Make it safe to run twice where you can (`IF NOT EXISTS`,
   `CREATE OR REPLACE`).
4. End the file with a comment that holds the read-only check to run
   afterwards and the rollback SQL.
   `20261019120000_events_lock_billing_columns.sql` is a good model.

Before replacing or dropping something, look at what production has now. It
has been changed outside these files before:

```sql
SELECT policyname, roles, cmd, qual, with_check
  FROM pg_policies WHERE schemaname = 'public' AND tablename = '<table>';

SELECT pg_get_functiondef('public.<function>'::regproc);
```

## Test it

```
npm run test:db
```

This replays every migration in a local in-process Postgres. Add a
`supabase/tests/<name>.check.mjs` for new behaviour, and add it to `test:db`
in `package.json`.

## Apply it

Order matters, because the app and the database deploy separately:

- **Adding something** (column, table, function): apply the migration, then
  merge the code that uses it.
- **Removing or tightening something**: merge the code that stops using it,
  wait for the deploy, then apply the migration.

Then:

1. If the migration changes or deletes existing rows, count them first with
   a `SELECT`, and check under Database → Backups that there is a recent
   backup.
2. Paste the one file into the Supabase SQL editor and run it. The Supabase
   MCP's `apply_migration` works too.
3. Run the check from the end of the file.
4. Use the part of the app it touches, signed in as an ordinary user. Admins
   pass checks that other people fail.
5. If tables, columns or functions changed, regenerate the types and review
   the diff:

   ```
   npx supabase gen types typescript --project-id vbhpvboccvufdkujgnmd --schema public
   ```

   The output belongs in `src/integrations/supabase/types.ts`.

## Roll it back

1. If the app is broken too, roll that back first in Vercel.
2. Run the rollback SQL from the end of the migration file. If it has none,
   write it now and run it against PGlite before production.
3. Add the rollback to the repo as a **new** migration. Don't edit or delete
   the old file, because `test:db` replays them all in order.

Rolling back structure doesn't bring back deleted data. That needs a backup,
and restoring one also undoes everything customers saved since it was taken.
Prefer copying back only the rows you lost.
