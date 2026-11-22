import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  poolQuery,
  normalisedOrdersFromRows,
  expireStaleOpenOrders,
  fetchOrderWithItems,
  expireUnpaidStripeCheckoutForOrder,
} = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  normalisedOrdersFromRows: vi.fn(),
  expireStaleOpenOrders: vi.fn(),
  fetchOrderWithItems: vi.fn(),
  expireUnpaidStripeCheckoutForOrder: vi.fn(),
}));

vi.mock('../../db.js', () => ({
  pool: { query: poolQuery },
}));

vi.mock('./order-read.js', () => ({
  fetchOrderWithItems,
  normalisedOrdersFromRows,
}));

vi.mock('./order-checkout.js', () => ({
  expireUnpaidStripeCheckoutForOrder,
}));

vi.mock('./order-expire-stale.js', () => ({
  expireStaleOpenOrders,
}));

import type { NormalisedOrder } from '@moonshot/types';
import { cancelOrderAtCafe, listCustomerOrdersForUser } from './order-customer.js';

function mockOrder(overrides: Partial<NormalisedOrder> = {}): NormalisedOrder {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    cafeId: 'cafe-1',
    source: 'app',
    customerName: 'Sam',
    customerId: 'user-1',
    items: [],
    notes: null,
    orderType: 'takeaway',
    status: 'pending',
    paymentStatus: 'unpaid',
    cancelReason: null,
    totalMinor: 350,
    currency: 'GBP',
    pickup: {
      quotedPickupTime: null,
      pickupTime: null,
      completedAt: null,
      etaMode: 'auto',
    },
    createdAt: '2026-05-18T12:00:00.000Z',
    updatedAt: '2026-05-18T12:00:00.000Z',
    posOrderId: null,
    editToken: null,
    parentOrderId: null,
    detailsPending: false,
    ...overrides,
  };
}

describe('listCustomerOrdersForUser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    poolQuery.mockResolvedValue({ rows: [] });
    normalisedOrdersFromRows.mockResolvedValue([]);
  });

  it('lists only the caller rows and does not expire cafe-wide stale tickets', async () => {
    await listCustomerOrdersForUser({ cafeId: 'cafe-1', userId: 'user-1' });

    expect(expireStaleOpenOrders).not.toHaveBeenCalled();
    expect(poolQuery).toHaveBeenCalledTimes(2);
    for (const [sql, params] of poolQuery.mock.calls as [string, unknown[]][]) {
      expect(sql.trimStart().toUpperCase().startsWith('SELECT')).toBe(true);
      expect(sql).not.toMatch(/\bUPDATE\s+orders\b/i);
      expect(sql).toContain('cafe_id = $1 AND user_id = $2');
      expect(params[0]).toBe('cafe-1');
      expect(params[1]).toBe('user-1');
    }
  });
});

describe('cancelOrderAtCafe unpaid Stripe checkout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    expireUnpaidStripeCheckoutForOrder.mockResolvedValue(undefined);
  });

  it('expires the Checkout session when cancelling an unpaid pending draft', async () => {
    const pending = mockOrder();
    const cancelled = mockOrder({ status: 'cancelled', cancelReason: 'customer' });
    fetchOrderWithItems.mockResolvedValueOnce(pending).mockResolvedValueOnce(cancelled);
    poolQuery.mockResolvedValue({ rows: [{ id: pending.id }] });

    const result = await cancelOrderAtCafe(pending.id, pending.cafeId);

    expect(result).toEqual({ kind: 'cancelled', order: cancelled });
    expect(expireUnpaidStripeCheckoutForOrder).toHaveBeenCalledWith({
      orderId: pending.id,
      cafeId: pending.cafeId,
    });
  });

  it('does not expire Checkout when cancelling an already-paid order', async () => {
    const paid = mockOrder({ status: 'confirmed', paymentStatus: 'paid' });
    const cancelled = mockOrder({
      status: 'cancelled',
      paymentStatus: 'paid',
      cancelReason: 'customer',
    });
    fetchOrderWithItems.mockResolvedValueOnce(paid).mockResolvedValueOnce(cancelled);
    poolQuery.mockResolvedValue({ rows: [{ id: paid.id }] });

    const result = await cancelOrderAtCafe(paid.id, paid.cafeId);

    expect(result.kind).toBe('cancelled');
    expect(expireUnpaidStripeCheckoutForOrder).not.toHaveBeenCalled();
  });
});
