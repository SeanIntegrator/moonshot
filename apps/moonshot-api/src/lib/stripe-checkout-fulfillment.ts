/**
 * Stripe Checkout Session fields needed to decide whether Moonshot should
 * confirm the pending order (webhook + browser return recovery).
 */
export type StripeCheckoutFulfillmentFields = {
  payment_status: string | null;
  amount_total: number | null;
  status?: string | null;
};

/**
 * Loyalty 100% coupons complete Checkout with `payment_status: no_payment_required`
 * and `amount_total: 0` (no PaymentIntent). Gating on `paid` alone leaves the
 * order pending and off the KDS.
 *
 * Open/expired sessions must not fulfill even if amount_total is already 0.
 */
export function stripeCheckoutSessionReadyToFulfill(
  session: StripeCheckoutFulfillmentFields,
): boolean {
  if (session.amount_total == null) return false;
  if (session.status != null && session.status !== 'complete') return false;
  return session.payment_status === 'paid' || session.payment_status === 'no_payment_required';
}
