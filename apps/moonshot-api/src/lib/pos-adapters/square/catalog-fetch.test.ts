import { describe, expect, it } from 'vitest';
import type { CatalogObject } from 'square';
import {
  collectReferencedCategoryIds,
  collectReferencedImageIds,
  collectReferencedModifierListIds,
} from './catalog-fetch.js';

describe('collectReferencedCategoryIds', () => {
  it('prefers reportingCategory and unions categories[] + legacy categoryId', () => {
    const items: CatalogObject.Item[] = [
      {
        type: 'ITEM',
        id: 'ITEM_1',
        isDeleted: false,
        itemData: {
          name: 'Ham',
          reportingCategory: { id: 'CAT_SAVORY' },
          categories: [{ id: 'CAT_FOOD' }, { id: 'CAT_SAVORY' }],
          categoryId: 'CAT_LEGACY',
        },
      },
      {
        type: 'ITEM',
        id: 'ITEM_2',
        isDeleted: true,
        itemData: {
          name: 'Gone',
          reportingCategory: { id: 'CAT_GONE' },
        },
      },
    ];
    expect(collectReferencedCategoryIds(items).sort()).toEqual(
      ['CAT_FOOD', 'CAT_LEGACY', 'CAT_SAVORY'].sort(),
    );
  });

  it('returns empty when items have no category refs', () => {
    expect(
      collectReferencedCategoryIds([
        { type: 'ITEM', id: 'ITEM_X', isDeleted: false, itemData: { name: 'X' } },
      ]),
    ).toEqual([]);
  });
});

describe('collectReferencedModifierListIds', () => {
  it('unions enabled modifierListInfo ids and skips disabled / deleted items', () => {
    const items: CatalogObject.Item[] = [
      {
        type: 'ITEM',
        id: 'ITEM_LATTE',
        isDeleted: false,
        itemData: {
          name: 'Latte',
          modifierListInfo: [
            { modifierListId: 'LIST_MILKS', enabled: true },
            { modifierListId: 'LIST_SYRUPS' },
            { modifierListId: 'LIST_HIDDEN', enabled: false },
          ],
        },
      },
      {
        type: 'ITEM',
        id: 'ITEM_GONE',
        isDeleted: true,
        itemData: {
          name: 'Gone',
          modifierListInfo: [{ modifierListId: 'LIST_GONE' }],
        },
      },
    ];
    expect(collectReferencedModifierListIds(items).sort()).toEqual(
      ['LIST_MILKS', 'LIST_SYRUPS'].sort(),
    );
  });
});

describe('collectReferencedImageIds', () => {
  it('unions imageIds from live items', () => {
    expect(
      collectReferencedImageIds([
        {
          type: 'ITEM',
          id: 'ITEM_1',
          isDeleted: false,
          itemData: { name: 'Latte', imageIds: ['IMG_A', 'IMG_B'] },
        },
        {
          type: 'ITEM',
          id: 'ITEM_2',
          isDeleted: true,
          itemData: { name: 'Gone', imageIds: ['IMG_GONE'] },
        },
      ]).sort(),
    ).toEqual(['IMG_A', 'IMG_B'].sort());
  });
});
