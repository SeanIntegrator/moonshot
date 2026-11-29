import type { NormalisedOrder } from '@moonshot/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  poolQuery,
  poolConnect,
  clientQuery,
  clientRelease,
  normalisedOrdersFromRows,
  expireStaleOpenOrders,
  fetchOrderWithItems,
  restoreRewardConsumedByOrder,
} = vi.hoisted(() => ({
  poolQuery: vi.fn(),
  poolConnect: vi.fn(),
  clientQuery: vi.fn(),
  clientRelease: vi.fn(),
  normalisedOrdersFromRows: vi.fn(),
  expireStaleOpenOrders: vi.fn(),
  fetchOrderWithItems: vi.fn(),
  restoreRewardConsumedByOrder: vi.fn(),
}));

vi.mock('../../db.js', () => ({
  pool: { query: poolQuery, connect: poolConnect },
}));

vi.mock('./order-read.js', () => ({
  fetchOrderWithItems,
  normalisedOrdersFromRows,
}));

vi.mock('./order-expire-stale.js', () => ({
  expireStaleOpenOrders,
}));

vi.mock('../loyalty/restore-reward-for-order.js', () => ({
  restoreRewardConsumedByOrder,
}));

import { cancelOrderAtCafe, listCustomerOrdersForUser } from './order-customer.js';

const ORDER_ID = '11111111-1111-4111-8111-111111111111';
const CAFE_ID = '22222222-2222-4222-8222-222222222222';

function order(partial: Partial<NormalisedOrder>): NormalisedOrder {
  return {
    id: ORDER_ID,
    cafeId: CAFE_ID,
    source: 'app',
    customerName: 'Member',
    customerId: 'user-1',
    items: [],
    notes: null,
    orderType: 'takeaway',
    status: 'confirmed',
    paymentStatus: 'unpaid',
    totalMinor: 0,
    currency: 'GBP',
    pickup: {
      quotedPickupTime: null,
      pickupTime: null,
      completedAt: null,
      etaMode: 'auto',
    },
    createdAt: '2026-11-29T10:00:00.000Z',
    updatedAt: '2026-11-29T10:00:00.000Z',
    posOrderId: null,
    editToken: null,
    parentOrderId: null,
    detailsPending: false,
    ...partial,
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

describe('cancelOrderAtCafe', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    restoreRewardConsumedByOrder.mockResolvedValue({ restoredRewardId: 'reward-1' });
    clientQuery.mockImplementation(async (sql: string) => {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (/\bUPDATE\s+orders\b/i.test(sql)) return { rows: [{ id: ORDER_ID }] };
      return { rows: [] };
    });
    poolConnect.mockResolvedValue({
      query: clientQuery,
      release: clientRelease,
    });
  });

  it('restores a consumed loyalty reward when an unpaid pay-in-store order is cancelled', async () => {
    const existing = order({ status: 'confirmed', paymentStatus: 'unpaid' });
    const cancelled = order({ status: 'cancelled', paymentStatus: 'unpaid', cancelReason: 'customer' });
    fetchOrderWithItems.mockResolvedValueOnce(existing).mockResolvedValueOnce(cancelled);

    const result = await cancelOrderAtCafe(ORDER_ID, CAFE_ID);

    expect(result).toEqual({ kind: 'cancelled', order: cancelled });
    expect(restoreRewardConsumedByOrder).toHaveBeenCalledWith({
      db: expect.objectContaining({ query: clientQuery }),
      cafeId: CAFE_ID,
      orderId: ORDER_ID,
    });
    expect(clientQuery).toHaveBeenCalledWith('COMMIT');
    expect(clientRelease).toHaveBeenCalled();
  });

  it('does not restore a reward when the cancelled order was already paid', async () => {
    const existing = order({ status: 'confirmed', paymentStatus: 'paid' });
    const cancelled = order({ status: 'cancelled', paymentStatus: 'paid', cancelReason: 'customer' });
    fetchOrderWithItems.mockResolvedValueOnce(existing).mockResolvedValueOnce(cancelled);

    const result = await cancelOrderAtCafe(ORDER_ID, CAFE_ID);

    expect(result.kind).toBe('cancelled');
    expect(restoreRewardConsumedByOrder).not.toHaveBeenCalled();
    expect(clientQuery).toHaveBeenCalledWith('COMMIT');
  });

  it('does not restore a reward when the order is already cancelled', async () => {
    fetchOrderWithItems.mockResolvedValueOnce(
      order({ status: 'cancelled', paymentStatus: 'unpaid', cancelReason: 'customer' }),
    );

    const result = await cancelOrderAtCafe(ORDER_ID, CAFE_ID);

    expect(result.kind).toBe('already_cancelled');
    expect(poolConnect).not.toHaveBeenCalled();
    expect(restoreRewardConsumedByOrder).not.toHaveBeenCalled();
  });
});
