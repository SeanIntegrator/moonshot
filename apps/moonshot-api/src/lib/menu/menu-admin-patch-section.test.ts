import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { patchMenuItem } from './menu-admin-service.js';

const enableMenuSectionByKey = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('./menu-sections.js', () => ({
  assertValidMenuSectionKey: vi.fn(async () => undefined),
  enableMenuSectionByKey,
  ensureSystemMenuSections: vi.fn(async () => undefined),
}));

vi.mock('./menu-fetch.js', () => ({
  fetchMenuItemsByIds: vi.fn(async (_db: Pool, _cafeId: string, ids: string[]) => {
    const map = new Map();
    for (const id of ids) {
      map.set(id, {
        id,
        posItemId: null,
        name: 'Croissant',
        description: null,
        priceMinor: 280,
        currency: 'GBP',
        category: 'food',
        subcategory: null,
        imageUrl: null,
        imageSource: null,
        useDefaultImage: false,
        emoji: null,
        isAvailable: true,
        sizes: [],
        modifierGroups: [],
        tags: [],
        archetype: null,
        waiveMilkSurcharge: false,
        allowNoMilk: false,
      });
    }
    return map;
  }),
}));

vi.mock('./menu-modifier-library.js', () => ({
  normalizeSizes: (sizes: unknown) => sizes ?? [],
  setMenuItemModifierGroups: vi.fn(async () => undefined),
}));

vi.mock('./menu-image-storage.js', () => ({
  readMenuImageStorageConfig: vi.fn(),
  uploadMenuItemThumbnail: vi.fn(),
  MenuImageValidationError: class extends Error {},
}));

function createDb(handler: (sql: string, params?: unknown[]) => { rows: unknown[]; rowCount?: number }) {
  return {
    query: vi.fn(async (sql: string, params?: unknown[]) => handler(sql, params)),
  } as unknown as Pool;
}

describe('patchMenuItem section enable', () => {
  beforeEach(() => {
    enableMenuSectionByKey.mockClear();
  });

  it('does not re-enable a hidden section when category is resent unchanged', async () => {
    const db = createDb((sql) => {
      if (sql.includes('SELECT category FROM menu_items')) {
        return { rows: [{ category: 'food' }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await patchMenuItem(db, 'cafe-1', 'mi-1', {
      name: 'Almond croissant',
      priceMinor: 320,
      category: 'food',
    });

    expect(enableMenuSectionByKey).not.toHaveBeenCalled();
  });

  it('enables the destination section when the item actually moves', async () => {
    const db = createDb((sql) => {
      if (sql.includes('SELECT category FROM menu_items')) {
        return { rows: [{ category: 'hot_drinks' }] };
      }
      return { rows: [], rowCount: 1 };
    });

    await patchMenuItem(db, 'cafe-1', 'mi-1', {
      category: 'food',
    });

    expect(enableMenuSectionByKey).toHaveBeenCalledWith(db, 'cafe-1', 'food');
  });
});
