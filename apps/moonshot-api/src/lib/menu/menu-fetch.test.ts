import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { ITEM_IN_DISABLED_SECTION_SQL, fetchMenuForCafe, fetchMenuItemsByIds } from './menu-fetch.js';

vi.mock('./menu-sections.js', () => ({
  ensureSystemMenuSections: vi.fn(async () => undefined),
  listMenuSectionsForCafe: vi.fn(async () => []),
}));

vi.mock('./option-availability.js', () => ({
  loadOptionAvailabilityMap: vi.fn(async () => new Map()),
  overlayGroupAvailability: (_group: unknown) => _group,
}));

function fakeDb(handler: (sql: string, params: unknown[]) => { rows: unknown[] }): Pool {
  return {
    query: async (sql: string, params?: unknown[]) => handler(sql, params ?? []),
  } as unknown as Pool;
}

describe('ITEM_IN_DISABLED_SECTION_SQL', () => {
  it('blocks only the item’s own disabled section, not a disabled parent', () => {
    expect(ITEM_IN_DISABLED_SECTION_SQL).toContain('s.enabled = FALSE');
    expect(ITEM_IN_DISABLED_SECTION_SQL).toContain('s.key = mi.category');
    expect(ITEM_IN_DISABLED_SECTION_SQL).not.toContain('parent');
  });
});

describe('fetchMenuForCafe', () => {
  it('excludes disabled-section items from the customer catalogue', async () => {
    const seen: string[] = [];
    const db = fakeDb((sql) => {
      seen.push(sql);
      return { rows: [] };
    });

    await fetchMenuForCafe(db, 'cafe-1', true);

    const itemSql = seen.find((s) => s.includes('FROM menu_items mi'));
    expect(itemSql).toBeDefined();
    expect(itemSql).toContain('mi.is_available = TRUE');
    expect(itemSql).toContain(ITEM_IN_DISABLED_SECTION_SQL);
  });

  it('keeps disabled-section items on the admin manage catalogue', async () => {
    const seen: string[] = [];
    const db = fakeDb((sql) => {
      seen.push(sql);
      return { rows: [] };
    });

    await fetchMenuForCafe(db, 'cafe-1', false);

    const itemSql = seen.find((s) => s.includes('FROM menu_items mi'));
    expect(itemSql).toBeDefined();
    expect(itemSql).not.toContain('mi.is_available = TRUE');
    expect(itemSql).not.toContain(ITEM_IN_DISABLED_SECTION_SQL);
  });
});

describe('fetchMenuItemsByIds', () => {
  it('rejects hidden-section items when resolving a customer order', async () => {
    const seen: string[] = [];
    const db = fakeDb((sql) => {
      seen.push(sql);
      return { rows: [] };
    });

    await fetchMenuItemsByIds(db, 'cafe-1', ['11111111-1111-1111-1111-111111111111'], {
      requireEnabledSection: true,
    });

    const itemSql = seen.find((s) => s.includes('FROM menu_items mi'));
    expect(itemSql).toBeDefined();
    expect(itemSql).toContain(ITEM_IN_DISABLED_SECTION_SQL);
  });

  it('still loads available items in a disabled section for admin merge', async () => {
    const seen: string[] = [];
    const db = fakeDb((sql) => {
      seen.push(sql);
      return { rows: [] };
    });

    await fetchMenuItemsByIds(db, 'cafe-1', ['11111111-1111-1111-1111-111111111111']);

    const itemSql = seen.find((s) => s.includes('FROM menu_items mi'));
    expect(itemSql).toBeDefined();
    expect(itemSql).toContain('mi.is_available = TRUE');
    expect(itemSql).not.toContain(ITEM_IN_DISABLED_SECTION_SQL);
  });
});
