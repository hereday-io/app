// What create-checkout asks Stripe for. Kept apart from index.ts so it
// runs under Node as well as Deno: no Deno globals, and only type
// imports from npm: specifiers (erased at runtime).

import type Stripe from "npm:stripe@17.3.1";

export interface CheckoutSessionInput {
  customerId: string;
  priceId: string;
  eventId: string;
  userId: string;
  /** Absolute URL to bounce back to; may already have a query string. */
  returnUrl: string;
  /** The saved promotion code (promo_…) to apply, or null for none. */
  promotionCodeId: string | null;
  /** The saved code as the customer typed it. Only labels the sale. */
  promoCode?: string | null;
}

export function buildSessionParams(
  { customerId, priceId, eventId, userId, returnUrl, promotionCodeId, promoCode }: CheckoutSessionInput,
): Stripe.Checkout.SessionCreateParams {
  // Append status params with & or ? depending on whether returnUrl
  // already has a query string (e.g. /editor?id=<id>).
  const sep = returnUrl.includes("?") ? "&" : "?";
  return {
    mode: "payment",
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${returnUrl}${sep}paid=1&event=${encodeURIComponent(eventId)}`,
    cancel_url: `${returnUrl}${sep}canceled=1&event=${encodeURIComponent(eventId)}`,
    // Apply the saved code, or let them type one at checkout. Never send
    // both keys: Stripe refuses the session if allow_promotion_codes is
    // present next to discounts, even when it's false. That used to drop
    // every code saved on /billing and charge full price.
    ...(promotionCodeId
      ? { discounts: [{ promotion_code: promotionCodeId }] }
      : { allow_promotion_codes: true }),
    metadata: {
      hereday_event_id: eventId,
      hereday_user_id: userId,
      ...(promotionCodeId && promoCode ? { hereday_promo_code: promoCode } : {}),
      ...(promotionCodeId ? { hereday_promotion_code_id: promotionCodeId } : {}),
    },
  };
}
