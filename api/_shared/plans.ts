// What Pro costs and what the free plan includes. Change them here.
//
// App code imports this through src/lib/plans.ts. The file itself lives
// under api/ because Vercel only packages api/ into the serverless
// functions (see homepageSchema.ts). Keep it dependency-free.
//
// Five places can't import it and need changing by hand:
//   - Stripe: the Price behind STRIPE_PRICE_ID is what customers are
//     actually charged.
//   - The database: enforce_pro_event_gates() enforces the free limits and
//     quotes the price in its errors. Changing it takes a migration.
//   - supabase/functions/lifecycle-emails/copy.ts, which also needs a
//     redeploy.
//   - Saved edits to those emails, made in /admin/emails.
//   - public/llms.txt, which quotes the price and the limits.
// src/lib/plans.test.ts fails if the function, copy.ts or llms.txt falls
// out of step. Steps in order: docs/runbooks/price-and-limits.md

/** One-time price of Pro for one event, in US dollars. */
export const PRO_PRICE_USD = 49;

/** The price as shown in copy: "$49". */
export const PRO_PRICE = `$${PRO_PRICE_USD}`;

// Sized so a typical small-race organizer can finish one real event
// without hitting a wall:
//   - 3 routes fits the common 5K / 10K / half-marathon trio
//   - 30 markers fits start/finish + ~5 water stops + registration,
//     parking, restrooms, medical and a few sponsors, with headroom
// Marathon weekends (4+ distances) and larger races outgrow it. Pro is
// unlimited on all three.
export const FREE_LIMITS = {
  routes: 3,
  markers: 30,
  /** Sponsors shown with logo and link on the public map. Extras show as
   *  generic pins. */
  brandedSponsors: 1,
} as const;
