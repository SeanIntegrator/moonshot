import { describe, expect, it } from 'vitest';
import type { DrinkArchetypeDef } from '@moonshot/domain';
import type { CafeModifierGroup, NormalisedMenuItem } from '@moonshot/types';
import {
  applyArchetypeToDraft,
  itemDraftDirty,
  itemPatchBody,
  toDraft,
  toggleAttachedGroup,
} from './menu-item-draft.js';

const item: NormalisedMenuItem = {
  id: '1',
  posItemId: 'sq',
  name: 'Latte',
  description: null,
  priceMinor: 380,
  currency: 'GBP',
  category: 'coffee',
  subcategory: null,
  imageUrl: null,
  imageSource: null,
  useDefaultImage: true,
  emoji: null,
  isAvailable: true,
  sizes: [],
  modifierGroups: [],
  tags: [],
  archetype: null,
  waiveMilkSurcharge: false,
  allowNoMilk: false,
};

const library: CafeModifierGroup[] = [
  {
    id: 'milk',
    name: 'Milk',
    selectionType: 'single',
    required: true,
    options: [],
    sortOrder: 0,
    posGroupId: 'MODLIST_MILK',
    slot: 'milk',
  },
  {
    id: 'shots',
    name: 'Shots',
    selectionType: 'single',
    required: true,
    options: [],
    sortOrder: 1,
    posGroupId: null,
    slot: 'shots',
  },
];

const squareOnlyLibrary: CafeModifierGroup[] = [
  {
    id: 'sq-milk',
    name: 'Milk Options',
    selectionType: 'single',
    required: true,
    options: [{ id: 'sq-oat', posOptionId: 'SQ_OAT', name: 'Oat', priceMinor: 50, isDefault: false }],
    sortOrder: 0,
    posGroupId: 'MODLIST_MILK',
    slot: 'milk',
  },
];

const milkForwardHot: DrinkArchetypeDef = {
  id: 'milk-forward-hot',
  label: 'Milk-forward hot',
  description: 'Latte',
  slots: ['milk', 'shots'],
  milkCharge: 'standard',
};

function leftoverTemplateLatte(): NormalisedMenuItem {
  return {
    ...item,
    posItemId: null,
    modifierGroups: [
      {
        id: 'moonshot-milks',
        name: 'Milks',
        selectionType: 'single',
        required: true,
        options: [{ id: 'oat', posOptionId: null, name: 'Oat', priceMinor: 50, isDefault: false }],
      },
      {
        id: 'moonshot-shots',
        name: 'Shots',
        selectionType: 'single',
        required: false,
        options: [{ id: 'dbl', posOptionId: null, name: 'Double', priceMinor: 0, isDefault: true }],
      },
    ],
  };
}

describe('itemDraftDirty', () => {
  it('is clean for an unmodified draft', () => {
    expect(itemDraftDirty(toDraft(item, library), item, library)).toBe(false);
  });

  it('is dirty when a recipe-related field changes', () => {
    const draft = { ...toDraft(item, library), waiveMilkSurcharge: true };
    expect(itemDraftDirty(draft, item, library)).toBe(true);
  });

  it('ignores availability because On the menu PATCHes immediately', () => {
    const draft = { ...toDraft(item, library), isAvailable: false };
    expect(itemDraftDirty(draft, item, library)).toBe(false);
  });
});

describe('toggleAttachedGroup', () => {
  it('does not toggle Square-owned lists', () => {
    const draft = toDraft(item, library);
    expect(toggleAttachedGroup(draft, 'milk', library).attachedGroupIds).toEqual([]);
  });

  it('toggles Moonshot-owned lists', () => {
    const draft = toDraft(item, library);
    expect(toggleAttachedGroup(draft, 'shots', library).attachedGroupIds).toEqual(['shots']);
  });
});

describe('itemPatchBody', () => {
  it('omits catalogue fields for POS-linked items', () => {
    const body = itemPatchBody(toDraft(item, library));
    expect(body).not.toHaveProperty('name');
    expect(body).not.toHaveProperty('priceMinor');
    expect(body).not.toHaveProperty('sizes');
    expect(body).not.toHaveProperty('category');
    expect(body).toMatchObject({
      waiveMilkSurcharge: false,
      allowNoMilk: false,
    });
  });

  it('includes catalogue fields for Moonshot-owned items', () => {
    const body = itemPatchBody(toDraft({ ...item, posItemId: null }, library));
    expect(body.name).toBe('Latte');
    expect(body.priceMinor).toBe(380);
    expect(body.category).toBe('coffee');
  });

  it('omits modifierGroupIds when attachments are unchanged', () => {
    const leftover = leftoverTemplateLatte();
    const body = itemPatchBody(toDraft(leftover, squareOnlyLibrary));
    expect(body).not.toHaveProperty('modifierGroupIds');
  });

  it('sends modifierGroupIds when the owner detaches a Moonshot list', () => {
    const leftover = leftoverTemplateLatte();
    const draft = toggleAttachedGroup(
      toDraft(leftover, squareOnlyLibrary),
      'moonshot-shots',
      squareOnlyLibrary,
    );
    expect(itemPatchBody(draft).modifierGroupIds).toEqual(['moonshot-milks']);
  });
});

describe('POS-filtered library after Connect Square', () => {
  it('keeps Moonshot attachments that the visible library hides', () => {
    const leftover = leftoverTemplateLatte();
    expect(toDraft(leftover, squareOnlyLibrary).attachedGroupIds).toEqual([
      'moonshot-milks',
      'moonshot-shots',
    ]);
  });

  it('does not mark a leftover drink dirty just because Square hid its lists', () => {
    const leftover = leftoverTemplateLatte();
    expect(itemDraftDirty(toDraft(leftover, squareOnlyLibrary), leftover, squareOnlyLibrary)).toBe(
      false,
    );
  });

  it('preserves hidden Moonshot lists when the recipe template is reapplied', () => {
    const leftover = leftoverTemplateLatte();
    const draft = toDraft(leftover, squareOnlyLibrary);
    const next = applyArchetypeToDraft(draft, 'milk-forward-hot', milkForwardHot, squareOnlyLibrary);
    expect(next.attachedGroupIds).toEqual(
      expect.arrayContaining(['moonshot-milks', 'moonshot-shots', 'sq-milk']),
    );
  });
});
