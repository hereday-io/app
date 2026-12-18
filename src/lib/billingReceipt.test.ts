import { describe, expect, it } from 'vitest';
import { describeReceipt } from './billingReceipt';

const charge = (amount: number, amount_refunded = 0) => ({ id: 'ch_12345', amount, amount_refunded, currency: 'usd' });
const paid = { stripe_session_id: 'cs_live_abcde', stripe_payment_id: 'ch_12345' };

describe('describeReceipt', () => {
  it('shows what was actually charged, not the list price', () => {
    expect(describeReceipt(paid, charge(4900))).toEqual({ label: 'Receipt hd_ABCDE · $49.00', hasReceipt: true });
    expect(describeReceipt(paid, charge(3675)).label).toBe('Receipt hd_ABCDE · $36.75');
    expect(describeReceipt(paid, charge(4900, 1000)).label).toBe('Receipt hd_ABCDE · $39.00');
  });

  it('leaves the amount out when the charge is not known', () => {
    expect(describeReceipt(paid, null)).toEqual({ label: 'Receipt hd_ABCDE', hasReceipt: true });
  });

  it('says there was no charge for a comped event, with no receipt to wait for', () => {
    expect(describeReceipt({ stripe_session_id: null, stripe_payment_id: null }, null))
      .toEqual({ label: 'Complimentary · no charge', hasReceipt: false });
  });

  it('says there was no charge when a 100%-off code covered it', () => {
    expect(describeReceipt({ stripe_session_id: 'cs_live_abcde', stripe_payment_id: null }, null))
      .toEqual({ label: 'Promo code · no charge', hasReceipt: false });
  });
});
