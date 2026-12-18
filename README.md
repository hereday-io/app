# Hereday

Course maps for race directors. An organizer draws routes and markers,
publishes a map at `hereday.io/event/<slug>`, and runs race day from the
Ops Center. Free events have limits; Pro is a one-time payment per event.

## Stack

| Part | What it is | Where |
| --- | --- | --- |
| App | Vite, React 18, TypeScript, Tailwind, shadcn/ui | `src/` |
| Server-rendered pages | Vercel functions for event and marketing pages | `api/` |
| Database and auth | Supabase Postgres with row-level security | `supabase/migrations/` |
| Edge functions | Stripe, email, tokens, live tracking (Deno) | `supabase/functions/` |
| Maps | Mapbox GL | `src/hooks/editor/`, `src/lib/mapMarkers.ts` |
| Payments, email, analytics | Stripe, Resend, PostHog | |

## Run it locally

You need Node 22 and npm.

1. Copy `.env.example` to `.env` and fill in the values.
2. Install and start:

   ```
   npm ci
   npm run dev
   ```

3. Open http://localhost:8080.

**There is no staging database.** A local app pointed at the Hereday
Supabase project reads and writes live data, so use a test account and
test events.

## Checks

| Command | What it covers |
| --- | --- |
| `npm run typecheck` | Types, app and tooling |
| `npm run lint` | ESLint. Warnings are allowed, errors are not |
| `npm test` | Unit and page tests (Vitest) |
| `npm run test:scripts` | The Node scripts in `scripts/` |
| `npm run test:db` | Every migration, replayed in an in-process Postgres |
| `npm run build` | Production build and prerender. Needs the `VITE_SUPABASE_*` values |

CI runs the first five on every pull request.

## Shipping

`main` is protected. Changes land through a pull request that is up to
date with `main` and has a green "Typecheck, lint, test" check.

| What changed | How it reaches production |
| --- | --- |
| `src/`, `api/`, `public/` | Vercel deploys `main` after the merge |
| `supabase/functions/` | By hand, one function at a time. See below |
| `supabase/migrations/` | By hand, one migration at a time. See [migrations](docs/runbooks/migrations.md) |

Merging does not deploy edge functions or migrations. To deploy a
function, run this from an up-to-date `main`:

```
npx supabase functions deploy <name> --project-ref vbhpvboccvufdkujgnmd
```

That applies the function's `verify_jwt` setting from
`supabase/config.toml`. Functions that are called without a Supabase
login must be listed there, or the deploy locks their callers out. A
change under `supabase/functions/_shared/` needs every function that
imports it redeployed.

To undo a bad app deploy, use Instant Rollback on the project's
Deployments page in Vercel, then revert the pull request. Vercel stops
promoting new `main` deploys after a rollback until you undo it there.

## Where things are

- `src/pages/`: one file per route. `src/hooks/` and `src/components/`
  hold the pieces they share.
- `api/_shared/plans.ts`: the price and the free-plan limits. See
  [changing the price or limits](docs/runbooks/price-and-limits.md).
- `supabase/README.md`: grants and conventions for new tables.
- `supabase/functions/.env.example`: every secret the edge functions read.

## Runbooks

- [Stripe webhooks: paid but not Pro, and replays](docs/runbooks/stripe-webhooks.md)
- [Grant or remove Pro by hand](docs/runbooks/manual-pro-grant.md)
- [Rotate a secret](docs/runbooks/secret-rotation.md)
- [Apply or roll back a migration](docs/runbooks/migrations.md)
- [Change the price or free limits](docs/runbooks/price-and-limits.md)
