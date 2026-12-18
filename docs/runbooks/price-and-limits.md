# Change the price or free limits

The app reads both from `api/_shared/plans.ts`. A few other places hold
their own copy. `npm test` fails if the database function, the email copy or
`public/llms.txt` falls out of step with `plans.ts`, but nothing checks
Stripe.

1. **Code.** Change `plans.ts`, `public/llms.txt` and
   `supabase/functions/lifecycle-emails/copy.ts`.
2. **Database.** Add a migration that replaces `enforce_pro_event_gates()`
   with the new limits and price text. Start from the live definition. See
   [migrations](migrations.md).
3. **Stripe.** For a new price, create a Price on the Pro product and set
   `STRIPE_PRICE_ID` in Supabase. **This is what customers are charged.**
   Check promotion codes that take off a fixed amount.
4. **Emails.** Redeploy `lifecycle-emails`, then check `/admin/emails` for
   saved edits that mention the old price.

Do it in this order so nobody is charged more than they were shown:

- **Raising the price:** ship the new copy first, then switch
  `STRIPE_PRICE_ID`.
- **Lowering the price:** switch `STRIPE_PRICE_ID` first.
- **Raising a limit:** apply the migration first, then merge.
- **Lowering a limit:** merge first, then apply the migration. Events already
  over the new limit keep what they have and can still be saved.

Finish by opening checkout on a test event and reading the amount on
Stripe's page.
