import type { NormalisedOrder } from '@moonshot/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const poolConnect = vi.hoisted(() => vi.fn());
const fetchOrderWithItems = vi.hoisted(() => vi.fn());
const consumeRewardForOrder = vi.hoisted(() => vi.fn());

vi.mock('../../db.js', () => ({
  pool: { connect: poolConnect, query: vi.fn() },
}));

vi.mock('./order-read.js', () => ({
  fetchOrderWithItems,
}));

vi.mock('../loyalty/consume-reward-for-order.js', () => ({
  consumeRewardForOrder,
}));

import { confirmOrderPaidFromStripeCheckout } from './order-checkout.js';

const ORDER_ID = 'order-1';
const CAFE_ID = 'cafe-1';

function mockOrder(overrides: Partial<NormalisedOrder> = {}): NormalisedOrder {
  return {
    id: ORDER_ID,
    cafeId: CAFE_ID,
    customerId: 'user-1',
    customerName: 'Patron',
    totalMinor: 500,
    currency: 'GBP',
    orderType: 'takeaway',
    source: 'app',
    status: 'pending',
    paymentStatus: 'unpaid',
    cancelReason: null,
    items: [],
    pickup: { quotedPickupTime: null, pickupTime: null, completedAt: null, etaMode: 'auto' },
    notes: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    posOrderId: null,
    editToken: null,
    parentOrderId: null,
    detailsPending: false,
    ...overrides,
  };
}

describe('confirmOrderPaidFromStripeCheckout', () => {
  const client = {
    query: vi.fn(),
    release: vi.fn(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    poolConnect.mockResolvedValue(client);
    client.query.mockImplementation(async (sql: string) => {
      if (typeof sql === 'string' && sql.includes('UPDATE orders')) {
        return { rows: [{ id: ORDER_ID }] };
      }
      return { rows: [] };
    });
  });

  const paidParams = {
    orderId: ORDER_ID,
    cafeId: CAFE_ID,
    stripeSessionId: 'cs_test_abc',
    paymentIntentId: 'pi_test',
    amountMinor: 500,
    currency: 'GBP',
  };

  it('opens the KDS window at pay time, not draft insert time', async () => {
    const pending = mockOrder();
    const confirmed = mockOrder({ status: 'confirmed', paymentStatus: 'paid' });
    fetchOrderWithItems.mockResolvedValueOnce(pending).mockResolvedValueOnce(confirmed);

    const result = await confirmOrderPaidFromStripeCheckout(paidParams);

    expect(result).toEqual(confirmed);
    const updateSql = String(
      client.query.mock.calls.find((c) => String(c[0]).includes('UPDATE orders'))?.[0]
    );
    expect(updateSql).toContain('board_opened_at = NOW()');
    expect(updateSql).toContain("status = 'confirmed'");
    expect(updateSql).toContain("payment_status = 'paid'");
    expect(client.query).toHaveBeenCalledWith('COMMIT');
  });

  it('returns the existing row when already paid without rewriting board_opened_at', async () => {
    const paid = mockOrder({ status: 'confirmed', paymentStatus: 'paid' });
    fetchOrderWithItems.mockResolvedValueOnce(paid);

    const result = await confirmOrderPaidFromStripeCheckout(paidParams);

    expect(result).toEqual(paid);
    expect(client.query.mock.calls.some((c) => String(c[0]).includes('UPDATE orders'))).toBe(false);
  });

  it('does not confirm a non-pending unpaid order', async () => {
    fetchOrderWithItems.mockResolvedValueOnce(
      mockOrder({ status: 'cancelled', cancelReason: 'auto_expire' })
    );

    const result = await confirmOrderPaidFromStripeCheckout(paidParams);

    expect(result).toBeNull();
    expect(client.query).toHaveBeenCalledWith('ROLLBACK');
    expect(client.query.mock.calls.some((c) => String(c[0]).includes('UPDATE orders'))).toBe(false);
  });
});
