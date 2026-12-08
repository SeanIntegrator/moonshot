import { describe, expect, it, vi } from 'vitest';
import type { PosCatalogSection } from '@moonshot/domain';
import { upsertPosSections } from './menu-catalog-upsert.js';

function section(overrides: Partial<PosCatalogSection> = {}): PosCatalogSection {
  return {
    key: 'pastries',
    label: 'Pastries',
    parentKey: null,
    posCategoryId: 'CAT_PASTRIES',
    kind: 'unclassified',
    enabled: true,
    sortOrder: 3,
    ...overrides,
  };
}

describe('upsertPosSections', () => {
  it('does not copy Square enabled/kind onto an existing pos_category_id row', async () => {
    const updates: string[] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('AND pos_category_id = $2')) {
        return { rows: [{ id: 'sec-1', key: 'pastries' }] };
      }
      if (sql.includes('UPDATE menu_sections')) {
        updates.push(sql);
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql} ${JSON.stringify(params)}`);
    });

    await upsertPosSections({ query } as never, 'cafe-1', [
      section({ enabled: true, kind: 'unclassified' }),
    ]);

    expect(updates).toHaveLength(2);
    const firstPass = updates[0]!;
    expect(firstPass).toContain('label');
    expect(firstPass).toContain('sort_order');
    expect(firstPass).toContain('pos_category_id');
    expect(firstPass).not.toMatch(/\benabled\b/);
    expect(firstPass).not.toMatch(/\bkind\b/);
  });

  it('does not copy Square enabled/kind onto an existing key-matched row', async () => {
    const updates: string[] = [];
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('AND pos_category_id = $2')) {
        return { rows: [] };
      }
      if (sql.includes('AND key = $2')) {
        return { rows: [{ id: 'sec-key' }] };
      }
      if (sql.includes('UPDATE menu_sections')) {
        updates.push(sql);
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    });

    await upsertPosSections({ query } as never, 'cafe-1', [section()]);

    const firstPass = updates.find((sql) => sql.includes('sort_order'));
    expect(firstPass).toBeDefined();
    expect(firstPass).not.toMatch(/\benabled\b/);
    expect(firstPass).not.toMatch(/\bkind\b/);
  });

  it('inserts new sections with POS enabled and kind', async () => {
    const inserts: unknown[][] = [];
    const query = vi.fn(async (sql: string, params?: unknown[]) => {
      if (sql.includes('AND pos_category_id = $2') || sql.includes('AND key = $2')) {
        return { rows: [] };
      }
      if (sql.includes('INSERT INTO menu_sections')) {
        inserts.push(params ?? []);
        return { rows: [{ id: 'sec-new' }] };
      }
      if (sql.includes('UPDATE menu_sections SET parent_id')) {
        return { rows: [] };
      }
      throw new Error(`unexpected sql: ${sql}`);
    });

    await upsertPosSections({ query } as never, 'cafe-1', [
      section({ enabled: true, kind: 'food' }),
    ]);

    expect(inserts[0]).toEqual([
      'cafe-1',
      'pastries',
      'Pastries',
      true,
      3,
      'CAT_PASTRIES',
      'food',
    ]);
  });
});
