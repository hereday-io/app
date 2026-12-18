# Stripe webhooks: paid but not Pro, and replays

Stripe calls the `stripe-webhook` edge function, which sets
`events.paid_at`. That column is the only thing that makes an event Pro.
Use this page when someone has paid and their event is still Free, or when
Stripe or PostHog reports failed deliveries.

## 1. Find out what happened

Run `supabase/tests/billing_reconcile_prod_checks.sql` in the Supabase SQL
editor. It only reads. `"ok": true` means every sale the database knows
about is Pro. The comment at the top of the file explains each list.

Then look at the delivery in Stripe (Developers → Webhooks → the Hereday
endpoint) and find its row in our ledger:

```sql
SELECT event_id, event_type, processed_at, completed_at
  FROM public.stripe_webhook_events
 WHERE event_id = 'evt_...';
```

| What you see | Meaning | Do this |
| --- | --- | --- |
| No row | The delivery never arrived, or its signature failed | Fix the cause, then resend (step 2) |
| `completed_at` is empty | The handler failed or is still running | Check the function logs. Stripe retries for up to 3 days, or resend |
| `completed_at` is set | The handler finished | A resend does nothing. See step 3 |

Common causes:

- **400 Invalid signature:** `STRIPE_WEBHOOK_SECRET` doesn't match the
  endpoint. See [rotate a secret](secret-rotation.md).
- **401:** the function was deployed with JWT checks on. It must keep
  `verify_jwt = false` in `supabase/config.toml`. Redeploy it.
- **409 Claim in progress:** another delivery claimed this event in the
  last 10 minutes. Wait, then resend.
- **500:** a database or Stripe error. The function logs name it.

## 2. Resend the event

In Stripe, open the event and choose Resend. The dashboard allows this for
15 days. The Stripe CLI allows it for 30:

```
stripe events resend evt_... --webhook-endpoint=we_...
```

An unfinished claim is only picked up again once it is 10 minutes old.
Resending sooner returns 409.

Resending a sale is safe. It only changes an event that isn't Pro yet, and
it records the sale once.

## 3. Run a finished event again

Most "finished but still Free" cases can't be fixed by a replay:

- **The checkout had no `hereday_event_id`, or the event was deleted.**
  Refund the customer, or [grant Pro by hand](manual-pro-grant.md).
- **The payment was still pending.** Bank debits settle later and arrive
  as `checkout.session.async_payment_succeeded`, which is a separate event.

If a replay really is the fix, reopen the claim and then resend from Stripe:

```sql
UPDATE public.stripe_webhook_events
   SET completed_at = NULL,
       processed_at = now() - interval '1 hour'
 WHERE event_id = 'evt_...';
```

Check the event's history first, because a replay acts on how things are now:

- Replaying an old **refund** removes Pro even if the customer has bought
  it again since.
- Replaying a **sale** that was later refunded gives Pro back.

## 4. Confirm

```sql
SELECT id, name, paid_at, plan, stripe_session_id, stripe_payment_id
  FROM public.events
 WHERE id = '<event id>';
```

`paid_at` should be set. Run the reconcile query again and check that it
says `"ok": true`.
