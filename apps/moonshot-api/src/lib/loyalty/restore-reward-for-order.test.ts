import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restoreRewardConsumedByOrder } from './restore-reward-for-order.js';

describe('restoreRewardConsumedByOrder', () => {
  const query = vi.fn();
  const db = { query };

  beforeEach(() => {
    query.mockReset();
  });

  it('is a no-op when the order has no reward_redeemed ledger row', async () => {
    query.mockResolvedValueOnce({ rows: [] });

    const result = await restoreRewardConsumedByOrder({
      db: db as never,
      cafeId: 'cafe-1',
      orderId: 'order-1',
    });

    expect(result).toEqual({ restoredRewardId: null });
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![0]).toMatch(/reward_redeemed/);
    expect(query.mock.calls[0]![1]).toEqual(['order-1', 'cafe-1']);
  });

  it('clears redeemed_at and deletes the ledger row for the order', async () => {
    query
      .mockResolvedValueOnce({
        rows: [{ txn_id: 'txn-1', reward_id: 'reward-1' }],
      })
      .mockResolvedValueOnce({ rows: [{ id: 'reward-1' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'txn-1' }] });

    const result = await restoreRewardConsumedByOrder({
      db: db as never,
      cafeId: 'cafe-1',
      orderId: 'order-1',
    });

    expect(result).toEqual({ restoredRewardId: 'reward-1' });
    expect(query).toHaveBeenCalledTimes(3);

    const updateSql = String(query.mock.calls[1]![0]);
    expect(updateSql).toMatch(/UPDATE loyalty_rewards/i);
    expect(updateSql).toMatch(/redeemed_at = NULL/);
    expect(query.mock.calls[1]![1]).toEqual(['reward-1', 'cafe-1']);

    const deleteSql = String(query.mock.calls[2]![0]);
    expect(deleteSql).toMatch(/DELETE FROM loyalty_transactions/i);
    expect(query.mock.calls[2]![1]).toEqual(['txn-1', 'cafe-1']);
  });
});
