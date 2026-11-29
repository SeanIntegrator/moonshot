import type { Pool, PoolClient } from 'pg';

type Db = Pool | PoolClient;

/**
 * Reverse a checkout redemption when the order never settled.
 *
 * Pay-in-store consumes the reward in the create transaction. Customer cancel
 * (and other unpaid voids) must put it back: `redeemed_at` cleared and the
 * `reward_redeemed` ledger row removed so `/loyalty/me` shows it as available.
 *
 * No-op when the order did not consume a reward. Caller should skip this for
 * `payment_status = paid` — those redemptions stay consumed (refund is separate).
 */
export async function restoreRewardConsumedByOrder(params: {
  db: Db;
  cafeId: string;
  orderId: string;
}): Promise<{ restoredRewardId: string | null }> {
  const { db, cafeId, orderId } = params;

  const found = await db.query<{ txn_id: string; reward_id: string }>(
    `SELECT lt.id AS txn_id, lt.metadata->>'rewardId' AS reward_id
     FROM loyalty_transactions lt
     WHERE lt.order_id = $1
       AND lt.cafe_id = $2
       AND lt.transaction_type = 'reward_redeemed'
       AND lt.metadata->>'rewardId' IS NOT NULL`,
    [orderId, cafeId],
  );

  const row = found.rows[0];
  if (!row) return { restoredRewardId: null };

  await db.query(
    `UPDATE loyalty_rewards
     SET redeemed_at = NULL
     WHERE id = $1 AND cafe_id = $2 AND redeemed_at IS NOT NULL`,
    [row.reward_id, cafeId],
  );

  await db.query(
    `DELETE FROM loyalty_transactions
     WHERE id = $1 AND cafe_id = $2 AND transaction_type = 'reward_redeemed'`,
    [row.txn_id, cafeId],
  );

  return { restoredRewardId: row.reward_id };
}
