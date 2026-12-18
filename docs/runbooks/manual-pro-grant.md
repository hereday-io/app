# Grant or remove Pro by hand

An event is Pro when `events.paid_at` is set. Pick the narrowest option.

| Situation | Use |
| --- | --- |
| They paid and the webhook failed | [Resend the webhook](stripe-webhooks.md) first. It also records the sale |
| Free Pro for everything one person makes | A comp, below |
| Free Pro for one event | A 100%-off promotion code in Stripe, or the SQL below |

## Comp a person

Go to `/admin/comps` (admins only), look the person up by email and choose
**Grant comp**. A reason is required.

This makes all their events Pro, including ones they create later. Two kinds
of event are left alone: ones already paid through Stripe, and ones that
were paid and then refunded. For a refunded event, use the SQL below.

**Revoke** on the same page undoes it. Events paid through Stripe stay Pro.

## Grant Pro to one event

In the Supabase SQL editor, check that you have the right event:

```sql
SELECT id, name, slug, user_id, paid_at, plan, comp_grant_id, stripe_payment_id
  FROM public.events
 WHERE slug = '<slug>';
```

Then grant it:

```sql
UPDATE public.events
   SET paid_at = now(), plan = 'pro'
 WHERE id = '<event id>' AND paid_at IS NULL
RETURNING id, name, paid_at;
```

One row should come back. The app treats the event as Pro and shows no
receipt for it.

If they did pay and a resend isn't possible, record the payment as well, so
a later refund in Stripe can still find the event:

```sql
UPDATE public.events
   SET paid_at = now(), plan = 'pro',
       stripe_session_id = 'cs_...', stripe_payment_id = 'ch_...'
 WHERE id = '<event id>' AND paid_at IS NULL
RETURNING id, name, paid_at;
```

`stripe_payment_id` is the **charge** id (`ch_` or `py_`), not the payment
intent (`pi_`). This doesn't add the sale to the revenue log.

## Remove Pro from one event

For a paid event, refund the charge in full in Stripe and let the webhook do
it. A partial refund doesn't remove Pro.

For an event you granted by SQL:

```sql
UPDATE public.events
   SET paid_at = NULL, plan = 'free'
 WHERE id = '<event id>'
   AND stripe_payment_id IS NULL AND comp_grant_id IS NULL
RETURNING id, name;
```

Nothing is deleted. An event already over the free limits keeps its routes
and markers, and the organizer can still save it. The database only stops
an event from going over a limit it was under.
