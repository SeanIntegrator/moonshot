import { describe, expect, it } from 'vitest';
import { stripeCheckoutSessionReadyToFulfill } from './stripe-checkout-fulfillment.js';

describe('stripeCheckoutSessionReadyToFulfill', () => {
  it('accepts paid complete sessions', () => {
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'paid',
        amount_total: 350,
        status: 'complete',
      }),
    ).toBe(true);
  });

  it('accepts 100% loyalty coupon sessions (no_payment_required, £0)', () => {
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'no_payment_required',
        amount_total: 0,
        status: 'complete',
      }),
    ).toBe(true);
  });

  it('rejects unpaid and missing totals', () => {
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'unpaid',
        amount_total: 350,
        status: 'complete',
      }),
    ).toBe(false);
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'unpaid',
        amount_total: 350,
        status: 'open',
      }),
    ).toBe(false);
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'paid',
        amount_total: null,
        status: 'complete',
      }),
    ).toBe(false);
  });

  it('rejects no_payment_required until Checkout is complete', () => {
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'no_payment_required',
        amount_total: 0,
        status: 'open',
      }),
    ).toBe(false);
    expect(
      stripeCheckoutSessionReadyToFulfill({
        payment_status: 'no_payment_required',
        amount_total: 0,
        status: 'expired',
      }),
    ).toBe(false);
  });
});
