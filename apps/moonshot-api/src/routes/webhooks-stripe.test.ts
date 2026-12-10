import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const {
  constructEvent,
  claimStripeWebhookForProcessing,
  completeStripeWebhookProcessing,
  confirmOrderPaidFromStripeCheckout,
  findCafeById,
  notifyOrderReadyForKitchen,
  poolQuery,
} = vi.hoisted(() => ({
  constructEvent: vi.fn(),
  claimStripeWebhookForProcessing: vi.fn(),
  completeStripeWebhookProcessing: vi.fn(),
  confirmOrderPaidFromStripeCheckout: vi.fn(),
  findCafeById: vi.fn(),
  notifyOrderReadyForKitchen: vi.fn(),
  poolQuery: vi.fn(),
}));

vi.mock('../db.js', () => ({
  pool: { query: poolQuery },
}));

vi.mock('../lib/config.js', () => ({
  config: { stripeWebhookSecret: 'whsec_test' },
}));

vi.mock('../lib/payments/stripe-client.js', () => ({
  getStripeOrNull: () => ({
    webhooks: { constructEvent },
  }),
}));

vi.mock('../lib/payments/repository.js', () => ({
  claimStripeWebhookForProcessing,
  completeStripeWebhookProcessing,
  failStripeWebhookProcessing: vi.fn(),
  updateCafePaymentConfig: vi.fn(),
}));

vi.mock('../lib/cafes-repository.js', () => ({
  findCafeById,
  findCafesByStripeAccountId: vi.fn(),
}));

vi.mock('../lib/orders/order-checkout.js', () => ({
  confirmOrderPaidFromStripeCheckout,
}));

vi.mock('../lib/orders/order-lifecycle-notify.js', () => ({
  notifyOrderReadyForKitchen,
}));

import { handleStripeWebhook } from './webhooks-stripe.js';

function mockRes(): Response {
  const res = {
    statusCode: 200,
    status: vi.fn(function (this: Response, code: number) {
      (this as { statusCode: number }).statusCode = code;
      return this;
    }),
    json: vi.fn(function (this: Response, body: unknown) {
      (this as { body: unknown }).body = body;
      return this;
    }),
    send: vi.fn(function (this: Response, body: unknown) {
      (this as { body: unknown }).body = body;
      return this;
    }),
  } as unknown as Response;
  return res;
}

function checkoutCompletedEvent(session: Record<string, unknown>) {
  return {
    id: 'evt_test',
    type: 'checkout.session.completed',
    data: { object: session },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  claimStripeWebhookForProcessing.mockResolvedValue({ kind: 'process' });
  completeStripeWebhookProcessing.mockResolvedValue(undefined);
  poolQuery.mockResolvedValue({ rows: [{ user_id: 'user-1' }] });
  findCafeById.mockResolvedValue({ id: 'cafe-1', kdsConfig: {} });
  confirmOrderPaidFromStripeCheckout.mockResolvedValue({
    id: 'order-1',
    status: 'confirmed',
    paymentStatus: 'paid',
  });
  notifyOrderReadyForKitchen.mockResolvedValue(undefined);
});

describe('handleStripeWebhook checkout.session.completed', () => {
  it('confirms a 100% loyalty coupon session (no_payment_required, £0)', async () => {
    constructEvent.mockReturnValue(
      checkoutCompletedEvent({
        id: 'cs_free',
        payment_status: 'no_payment_required',
        amount_total: 0,
        status: 'complete',
        currency: 'gbp',
        payment_intent: null,
        metadata: {
          moonshot_order_id: 'order-1',
          moonshot_cafe_id: 'cafe-1',
          moonshot_redeem_reward_id: 'reward-1',
        },
      }),
    );

    const req = {
      headers: { 'stripe-signature': 'sig_test' },
      body: Buffer.from('{}'),
    } as unknown as Request;
    const res = mockRes();

    await handleStripeWebhook(req, res);

    expect(confirmOrderPaidFromStripeCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        orderId: 'order-1',
        cafeId: 'cafe-1',
        stripeSessionId: 'cs_free',
        paymentIntentId: null,
        amountMinor: 0,
        currency: 'GBP',
        redeemRewardId: 'reward-1',
        userId: 'user-1',
      }),
    );
    expect(notifyOrderReadyForKitchen).toHaveBeenCalled();
    expect(completeStripeWebhookProcessing).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'evt_test' }),
    );
  });

  it('does not confirm an unpaid Checkout session', async () => {
    constructEvent.mockReturnValue(
      checkoutCompletedEvent({
        id: 'cs_open',
        payment_status: 'unpaid',
        amount_total: 350,
        status: 'complete',
        currency: 'gbp',
        metadata: {
          moonshot_order_id: 'order-1',
          moonshot_cafe_id: 'cafe-1',
        },
      }),
    );

    const req = {
      headers: { 'stripe-signature': 'sig_test' },
      body: Buffer.from('{}'),
    } as unknown as Request;
    const res = mockRes();

    await handleStripeWebhook(req, res);

    expect(confirmOrderPaidFromStripeCheckout).not.toHaveBeenCalled();
    expect(notifyOrderReadyForKitchen).not.toHaveBeenCalled();
    expect(completeStripeWebhookProcessing).toHaveBeenCalled();
  });
});
