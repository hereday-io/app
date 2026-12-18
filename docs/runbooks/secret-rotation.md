# Rotate a secret

Edge function secrets live in Supabase (Edge Functions → Secrets), and
functions pick up a new value without a redeploy. Vercel variables are read
at build time or when a deployment is created, so **redeploy production**
after changing one.

In general: create the new key, store it, check that it works, and only then
delete the old one. If a secret has leaked, revoke the old one first and
accept the short outage.

Never paste a secret into a commit, pull request or issue. This repository
is public.

## Where each one lives

| Secret | Stored in | Check after changing it |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | Supabase | `/billing` loads charges, and Unlock Pro opens Stripe |
| `STRIPE_WEBHOOK_SECRET` | Supabase | Resend a recent event from Stripe. Expect a 200 |
| `RESEND_API_KEY` | Supabase | Send yourself a test email from `/admin/emails` |
| `UNSUBSCRIBE_HMAC_SECRET` | Supabase | Open an unsubscribe link from a new email |
| `lifecycle_cron_secret` | Supabase Vault | See below |
| `MAPBOX_TOKEN` | Supabase | Open an event map |
| `VITE_MAPBOX_TOKEN` | Vercel | Open an event page after redeploying |
| `POSTHOG_PERSONAL_API_KEY` | Supabase **and** Vercel | Traffic panel on `/admin`, and source map upload in the Vercel build log |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Supabase | Search panel on `/admin` |

Supabase provides `SUPABASE_URL`, `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` to every function itself.

`POSTHOG_KEY` (`phc_…`), `VITE_SUPABASE_PUBLISHABLE_KEY` and the Mapbox
tokens (`pk.…`) reach every visitor's browser by design. They are not
secrets. Restrict the Mapbox tokens by URL rather than trying to hide them.

## Stripe webhook signing secret

1. In Stripe, open the endpoint and roll its secret. Keep the old one valid
   for a few hours. Stripe signs with both during that time, so nothing
   fails while you switch.
2. Set `STRIPE_WEBHOOK_SECRET` in Supabase.
3. Resend a recent event and check for a 200.

With the wrong value every delivery returns 400, and customers pay without
getting Pro. Stripe retries for up to 3 days, so fixing the secret inside
that time loses nothing.

## Unsubscribe signing secret

Rotate this only if it leaked. Links are signed with it and last about a
year, so a new secret breaks the unsubscribe link in **every email already
sent**. Until those emails age out, handle requests to hello@hereday.io by
hand. The value must be at least 32 characters.

## Lifecycle email cron secret

The daily job and the function both read this from Vault, so one statement
changes both:

```sql
SELECT vault.update_secret(
  (SELECT id FROM vault.secrets WHERE name = 'lifecycle_cron_secret'),
  encode(extensions.gen_random_bytes(32), 'hex'));
```

After the next run (15:00 UTC), check the `lifecycle-emails` logs for
`cron run`.

## Supabase keys

Several functions are called by signed-out visitors and have JWT checks on,
so `VITE_SUPABASE_PUBLISHABLE_KEY` has to be the project's `anon` JWT. A
newer `sb_publishable_…` key isn't a JWT, and those functions would reject
it. Turn the check off for them before changing key types.
