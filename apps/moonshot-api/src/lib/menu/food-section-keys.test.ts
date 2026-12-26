import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { loadLoyaltySectionKeysForCafe } from './food-section-keys.js';

describe('loadLoyaltySectionKeysForCafe', () => {
  it('reads food and drink kinds from menu_sections, omitting unclassified', async () => {
    const query = vi.fn().mockResolvedValue({
      rows: [
        { key: 'food', kind: 'food' },
        { key: 'hot_drinks', kind: 'drink' },
        { key: 'ube', kind: 'drink' },
      ],
    });
    const keys = await loadLoyaltySectionKeysForCafe({ query } as unknown as Pool, 'cafe-1');
    expect(keys).toEqual({
      foodSectionKeys: ['food'],
      drinkSectionKeys: ['hot_drinks', 'ube'],
    });
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]?.[0])).toMatch(/kind IN \('food', 'drink'\)/);
    expect(query.mock.calls[0]?.[1]).toEqual(['cafe-1']);
  });

  it('returns empty drink keys when a Square café has only unclassified sections', async () => {
    const query = vi.fn().mockResolvedValue({ rows: [] });
    const keys = await loadLoyaltySectionKeysForCafe({ query } as unknown as Pool, 'cafe-1');
    expect(keys).toEqual({ foodSectionKeys: [], drinkSectionKeys: [] });
  });
});
