/**
 * What the Billing page says under "Unlocked <date>" for a Pro event.
 *
 * Amounts come only from Stripe's own charge. An event can be Pro with no
 * charge at all: comped by Hereday, or unlocked at checkout with a
 * 100%-off code (Stripe creates a session but takes no payment).
 */

export interface ReceiptEvent {
  stripe_session_id: string | null;
  stripe_payment_id: string | null;
}

export interface ReceiptCharge {
  id: string;
  amount: number;
  amount_refunded: number;
  currency: string;
}

export const formatMoney = (amountCents: number, currency = 'usd'): string =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: currency.toUpperCase() })
    .format(amountCents / 100);

/** Compact display id: the last 5 characters of the Stripe id. */
const shortReceipt = (id: string): string => `hd_${id.slice(-5).toUpperCase()}`;

export function describeReceipt(
  event: ReceiptEvent,
  charge: ReceiptCharge | null,
): { label: string; hasReceipt: boolean } {
  if (charge) {
    const net = formatMoney(charge.amount - charge.amount_refunded, charge.currency);
    return { label: `Receipt ${shortReceipt(event.stripe_session_id || charge.id)} · ${net}`, hasReceipt: true };
  }
  // Paid, but the charge isn't loaded (or isn't on this account's Stripe
  // customer), so the amount isn't known.
  if (event.stripe_payment_id) {
    return { label: `Receipt ${shortReceipt(event.stripe_session_id || event.stripe_payment_id)}`, hasReceipt: true };
  }
  return { label: event.stripe_session_id ? 'Promo code · no charge' : 'Complimentary · no charge', hasReceipt: false };
}
