// Runs under Node via vitest (npm test).

import { describe, expect, it } from "vitest";
import { buildSessionParams } from "./session.ts";

const input = {
  customerId: "cus_1",
  priceId: "price_1",
  eventId: "event-1",
  userId: "user-1",
  returnUrl: "https://hereday.io/billing",
  promotionCodeId: null,
};

describe("buildSessionParams", () => {
  // Stripe: "You may only specify one of these parameters:
  // allow_promotion_codes, discounts." A false value counts.
  it("applies a saved code without sending allow_promotion_codes at all", () => {
    const params = buildSessionParams({ ...input, promotionCodeId: "promo_1", promoCode: "FIRSTMAP" });
    expect(params.discounts).toEqual([{ promotion_code: "promo_1" }]);
    expect(params).not.toHaveProperty("allow_promotion_codes");
    expect(params.metadata).toEqual({
      hereday_event_id: "event-1",
      hereday_user_id: "user-1",
      hereday_promo_code: "FIRSTMAP",
      hereday_promotion_code_id: "promo_1",
    });
  });

  it("shows Stripe's code box when no code is saved", () => {
    const params = buildSessionParams(input);
    expect(params.allow_promotion_codes).toBe(true);
    expect(params).not.toHaveProperty("discounts");
    expect(params.metadata).toEqual({ hereday_event_id: "event-1", hereday_user_id: "user-1" });
  });

  it("doesn't label the sale with a code that isn't being applied", () => {
    const params = buildSessionParams({ ...input, promoCode: "FIRSTMAP" });
    expect(params.metadata).not.toHaveProperty("hereday_promo_code");
  });

  it("returns to the page it came from, with or without a query string", () => {
    expect(buildSessionParams(input).success_url).toBe("https://hereday.io/billing?paid=1&event=event-1");
    const editor = buildSessionParams({ ...input, returnUrl: "https://hereday.io/editor?id=event-1" });
    expect(editor.success_url).toBe("https://hereday.io/editor?id=event-1&paid=1&event=event-1");
    expect(editor.cancel_url).toBe("https://hereday.io/editor?id=event-1&canceled=1&event=event-1");
  });
});
