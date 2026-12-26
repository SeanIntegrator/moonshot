/**
 * Normalised catalogue types — POS adapters write these shapes to Postgres;
 * apps read the same contract from the API.
 */

import type { ModifierSlot } from './modifier-family.js';

/**
 * Section key on a menu item (`menu_items.category`).
 * Built-ins: `hot_drinks`, `cold_drinks`, `food`, `extras`.
 * Cafés may also define custom keys (e.g. `ube`, `pandan`) via `menu_sections`.
 */
export type MenuCategory = string;

/** Built-in section keys always provisioned for a café. */
export const SYSTEM_MENU_SECTION_KEYS = ['hot_drinks', 'cold_drinks', 'food'] as const;
export type SystemMenuSectionKey = (typeof SYSTEM_MENU_SECTION_KEYS)[number];

export const SYSTEM_MENU_SECTION_LABELS: Record<SystemMenuSectionKey, string> = {
  hot_drinks: 'Hot drinks',
  cold_drinks: 'Cold drinks',
  food: 'Food',
};

/** Section kind — food vs drink for KDS / loyalty; unclassified when Square tree lacks Food/Drink parents. */
export type MenuSectionKind = 'drink' | 'food' | 'unclassified';

/** Café-scoped menu section (Items tab grouping / order-ahead nav). May nest via parentKey. */
export interface CafeMenuSection {
  id: string;
  cafeId: string;
  key: string;
  label: string;
  enabled: boolean;
  isSystem: boolean;
  sortOrder: number;
  /** Parent section key; null for top-level. */
  parentKey?: string | null;
  /** POS category id when synced from Square/Lightspeed. */
  posCategoryId?: string | null;
  /** Food vs drink — defaults to drink when omitted (legacy rows). */
  kind?: MenuSectionKind;
}

/**
 * True when a category key should be treated as food (KDS / loyalty).
 * Pass keys from `menu_sections.kind === 'food'` (same list the customer menu uses).
 * Empty / omitted falls back to the built-in `food` key.
 */
export function isFoodMenuCategory(
  category: string,
  foodSectionKeys?: readonly string[] | null,
): boolean {
  if (!foodSectionKeys || foodSectionKeys.length === 0) {
    return category === 'food';
  }
  return foodSectionKeys.includes(category);
}

/**
 * True when a category key earns a free-drink loyalty reward.
 * Prefer section `kind`: food keys never match; when drink keys are passed
 * (including an empty list from a Square café with no drink-kind sections),
 * only those keys match. Omitted drink keys keep the legacy default-to-drink
 * behaviour for callers that have not loaded `menu_sections`.
 *
 * Unclassified Square sections (Pastries, Bakery, Sandwiches with no Food/Drinks
 * parent) must not be treated as drinks — otherwise free_coffee discounts food.
 */
export function isDrinkMenuCategory(
  category: string,
  foodSectionKeys?: readonly string[] | null,
  drinkSectionKeys?: readonly string[] | null,
): boolean {
  if (isFoodMenuCategory(category, foodSectionKeys)) return false;
  if (category === 'extras') return false;
  // null/undefined = caller did not load drink kinds; [] = loaded, none are drinks.
  if (drinkSectionKeys != null) {
    return drinkSectionKeys.includes(category);
  }
  return true;
}

export type ModifierSelectionType = 'single' | 'multi';

/** Optional KDS chip styling — baristas map colours to brands (e.g. pink = almond). */
export interface ModifierDisplayMeta {
  colorHex?: string | null;
  chipLabel?: string | null;
}

export interface NormalisedModifierOption extends ModifierDisplayMeta {
  /** Internal UUID */
  id: string;
  posOptionId: string | null;
  name: string;
  /** Minor units; 0 for free options */
  priceMinor: number;
  isDefault: boolean;
  /**
   * Overlay from `modifier_option_availability` — never stored on the JSONB array.
   * Missing / true = sellable; false = greyed out on the customer menu.
   */
  isAvailable?: boolean;
}

export interface NormalisedModifierGroup {
  id: string;
  name: string;
  selectionType: ModifierSelectionType;
  required: boolean;
  /** Max selections when `selectionType` is `multi`; omit for unlimited */
  maxSelect?: number | null;
  options: NormalisedModifierOption[];
}

/** Per-item size with absolute price — empty `sizes` means single-price item uses `priceMinor`. */
export interface NormalisedItemSize extends ModifierDisplayMeta {
  id: string;
  name: string;
  priceMinor: number;
  isDefault: boolean;
}

/** Where `imageUrl` came from — drives admin “use default image” toggle. */
export type MenuItemImageSource = 'pos' | 'upload' | 'template';

export interface NormalisedMenuItem {
  /** Internal UUID — never a POS id */
  id: string;
  posItemId: string | null;
  name: string;
  description: string | null;
  priceMinor: number;
  currency: string;
  category: MenuCategory;
  subcategory: string | null;
  imageUrl: string | null;
  /** Origin of `imageUrl`; null when unset or legacy unknown. */
  imageSource: MenuItemImageSource | null;
  /**
   * When true (default), POS sync may apply a shared template photo if the item
   * has no custom image and the name exactly matches a template drink.
   */
  useDefaultImage: boolean;
  emoji: string | null;
  isAvailable: boolean;
  /** Ordered sizes; when non-empty, customer must pick one and `priceMinor` is the fallback/list anchor */
  sizes: NormalisedItemSize[];
  modifierGroups: NormalisedModifierGroup[];
  tags: string[];
  /** Drink archetype id when set — drives default modifier attachment in admin. */
  archetype: string | null;
  /**
   * When true, Milks option prices are treated as £0 for this item
   * (display + checkout). Typical for low-milk drinks (americano, tea).
   */
  waiveMilkSurcharge: boolean;
  /**
   * When true, a synthetic “No milk” option is injected into the Milks group
   * for this item (americano, iced americano, tea). Off for macchiato etc.
   */
  allowNoMilk: boolean;
}

/** Stable id for the synthetic “No milk” option injected when `allowNoMilk` is set. */
export const NO_MILK_OPTION_ID = '00000000-0000-4000-8000-00000000a001';

/** Café-scoped reusable modifier section (Milks, Syrups, Toppings) — admin library shape */
export interface CafeModifierGroup extends NormalisedModifierGroup {
  sortOrder: number;
  /** Set when this list is Square/POS-owned; null for Moonshot prep groups. */
  posGroupId?: string | null;
  /** Semantic slot — Moonshot-owned; drives Menu/Stock families and KDS buckets. */
  slot: ModifierSlot;
}

export interface NormalisedMenu {
  cafeId: string;
  items: NormalisedMenuItem[];
  /** Café section registry — drives admin grouping and order-ahead nav labels. */
  sections: CafeMenuSection[];
  /** ISO timestamp when this snapshot was produced */
  fetchedAt: string;
}
