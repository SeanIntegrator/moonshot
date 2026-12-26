import type { Pool } from 'pg';

export type LoyaltySectionKeys = {
  foodSectionKeys: string[];
  drinkSectionKeys: string[];
};

/**
 * Loyalty checkout keys must match the customer menu (`menu_sections.kind`).
 * `kds_config.foodSectionKeys` is a KDS mirror and can lag (e.g. after
 * migration 034 reclassified Square food heuristics to unclassified).
 *
 * Unclassified Square sections are omitted from both lists so free_coffee
 * cannot discount pastries/bakery that never sat under a Food/Drinks parent.
 */
export async function loadLoyaltySectionKeysForCafe(
  db: Pool,
  cafeId: string,
): Promise<LoyaltySectionKeys> {
  const { rows } = await db.query<{ key: string; kind: 'food' | 'drink' }>(
    `SELECT key, kind FROM menu_sections
     WHERE cafe_id = $1 AND kind IN ('food', 'drink')
     ORDER BY sort_order, label`,
    [cafeId],
  );
  return {
    foodSectionKeys: rows.filter((r) => r.kind === 'food').map((r) => r.key),
    drinkSectionKeys: rows.filter((r) => r.kind === 'drink').map((r) => r.key),
  };
}
