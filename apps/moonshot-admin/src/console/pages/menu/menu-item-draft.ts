import type { CafeModifierGroup, MenuItemPatchBody, NormalisedMenuItem } from '@moonshot/types';
import type { DrinkArchetypeDef, DrinkArchetypeId } from '@moonshot/domain';
import { defaultAllowNoMilk, DRINK_ARCHETYPE_SLOT_GROUP_NAMES } from '@moonshot/domain';

export type DraftItem = NormalisedMenuItem & { attachedGroupIds: string[] };

export function toDraft(item: NormalisedMenuItem, _library: CafeModifierGroup[]): DraftItem {
  return {
    ...structuredClone(item),
    sizes: item.sizes ?? [],
    archetype: item.archetype ?? null,
    waiveMilkSurcharge: item.waiveMilkSurcharge ?? false,
    allowNoMilk: item.allowNoMilk ?? false,
    // Keep every attached list, including Moonshot-only groups hidden from a POS-filtered library.
    // Filtering here made Save POST modifierGroupIds: [] and DELETE milks/shots/prep after Connect Square.
    attachedGroupIds: item.modifierGroups.map((g) => g.id),
  };
}

export function emptyDraft(defaultCategory: string): DraftItem {
  return {
    id: '',
    posItemId: null,
    name: '',
    description: null,
    priceMinor: 0,
    currency: 'GBP',
    category: defaultCategory,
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
    attachedGroupIds: [],
  };
}

export function applyArchetypeToDraft(
  draft: DraftItem,
  archetypeId: DrinkArchetypeId | null,
  recipe: DrinkArchetypeDef | null,
  library: CafeModifierGroup[],
): DraftItem {
  if (!archetypeId || !recipe) {
    return { ...draft, archetype: null, waiveMilkSurcharge: false, allowNoMilk: false };
  }
  const byName = new Map(library.map((g) => [g.name, g]));
  const bySlot = new Map(
    library.filter((g) => g.slot && g.slot !== 'other').map((g) => [g.slot, g] as const),
  );
  const libraryIds = new Set(library.map((g) => g.id));
  // POS-filtered libraries hide seeded Milks/Shots/prep. Dropping those ids on a recipe
  // change would POST an incomplete list and wipe kitchen prep / milk upcharges.
  const attachedGroupIds = draft.attachedGroupIds.filter((id) => {
    if (!libraryIds.has(id)) return true;
    const g = library.find((x) => x.id === id);
    return g?.options.some((o) => o.posOptionId != null) === true || g?.posGroupId != null;
  });
  for (const slot of recipe.slots) {
    const group = bySlot.get(slot) ?? byName.get(DRINK_ARCHETYPE_SLOT_GROUP_NAMES[slot]);
    if (!group) continue;
    if (group.options.length === 0) continue;
    if (!attachedGroupIds.includes(group.id)) attachedGroupIds.push(group.id);
  }
  return {
    ...draft,
    archetype: archetypeId,
    waiveMilkSurcharge: recipe.milkCharge === 'waived',
    allowNoMilk: defaultAllowNoMilk(archetypeId, { name: draft.name }),
    attachedGroupIds,
  };
}

export function isPosOwnedItem(item: Pick<NormalisedMenuItem, 'posItemId'>): boolean {
  return item.posItemId != null && item.posItemId !== '';
}

export function toggleAttachedGroup(
  draft: DraftItem,
  groupId: string,
  library: CafeModifierGroup[] = [],
): DraftItem {
  const group = library.find((g) => g.id === groupId);
  // Square list attachments are rewritten on catalog sync — don't let admin toggle them.
  if (group?.posGroupId) return draft;
  const has = draft.attachedGroupIds.includes(groupId);
  return {
    ...draft,
    attachedGroupIds: has
      ? draft.attachedGroupIds.filter((id) => id !== groupId)
      : [...draft.attachedGroupIds, groupId],
  };
}

function sameGroupIds(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

/** PATCH body: POS-linked items omit catalogue fields Square will overwrite. */
export function itemPatchBody(draft: DraftItem): MenuItemPatchBody {
  // Omit attachments unless they actually changed — same pattern as hide-on-menu.
  // Always sending modifierGroupIds made a price/photo save DELETE-then-INSERT the list.
  const attachmentsChanged = !sameGroupIds(
    draft.attachedGroupIds,
    draft.modifierGroups.map((g) => g.id),
  );
  const display: MenuItemPatchBody = {
    imageUrl: draft.imageUrl,
    isAvailable: draft.isAvailable,
    archetype: draft.archetype,
    waiveMilkSurcharge: draft.waiveMilkSurcharge,
    allowNoMilk: draft.allowNoMilk,
  };
  if (attachmentsChanged) {
    display.modifierGroupIds = draft.attachedGroupIds;
  }
  if (isPosOwnedItem(draft)) return display;
  return {
    name: draft.name,
    description: draft.description,
    priceMinor: draft.priceMinor,
    category: draft.category,
    subcategory: draft.subcategory,
    sizes: draft.sizes,
    ...display,
  };
}

function saveShape(draft: DraftItem) {
  return {
    name: draft.name,
    description: draft.description,
    priceMinor: draft.priceMinor,
    category: draft.category,
    subcategory: draft.subcategory,
    imageUrl: draft.imageUrl,
    sizes: draft.sizes,
    attachedGroupIds: draft.attachedGroupIds,
    archetype: draft.archetype,
    waiveMilkSurcharge: draft.waiveMilkSurcharge,
    allowNoMilk: draft.allowNoMilk,
  };
}

export function itemDraftDirty(
  draft: DraftItem,
  original: NormalisedMenuItem,
  library: CafeModifierGroup[],
): boolean {
  return JSON.stringify(saveShape(draft)) !== JSON.stringify(saveShape(toDraft(original, library)));
}
