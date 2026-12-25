import type {
  MenuItemCreateBody,
  MenuItemPatchBody,
  NormalisedMenuItem,
  NormalisedModifierGroup,
} from '@moonshot/types';
import { ApiErrorCode } from '@moonshot/types';
import { isDrinkArchetypeId, menuTemplateDrinkImageUrl, resolveMenuTemplateDrinkKeyByExactName } from '@moonshot/domain';
import type { Pool } from 'pg';
import { ApiHttpError } from '../http-errors.js';
import { fetchMenuItemsByIds } from './menu-fetch.js';
import {
  MenuImageValidationError,
  readMenuImageStorageConfig,
  uploadMenuItemThumbnail,
} from './menu-image-storage.js';
import { normalizeSizes, setMenuItemModifierGroups } from './menu-modifier-library.js';
import {
  assertValidMenuSectionKey,
  enableMenuSectionByKey,
  ensureSystemMenuSections,
} from './menu-sections.js';
import { UUID_RE } from '../uuid.js';

function parseModifierGroupIds(body: MenuItemPatchBody | MenuItemCreateBody): string[] | undefined {
  if (!('modifierGroupIds' in body) || body.modifierGroupIds === undefined) return undefined;
  if (!Array.isArray(body.modifierGroupIds)) return [];
  return body.modifierGroupIds.filter((id): id is string => typeof id === 'string' && UUID_RE.test(id));
}

function parseArchetype(body: MenuItemPatchBody | MenuItemCreateBody): string | null | undefined {
  if (!('archetype' in body)) return undefined;
  if (body.archetype === null || body.archetype === '') return null;
  if (typeof body.archetype !== 'string' || !isDrinkArchetypeId(body.archetype)) {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'Invalid drink archetype');
  }
  return body.archetype;
}

function parseWaiveMilk(body: MenuItemPatchBody | MenuItemCreateBody): boolean | undefined {
  if (!('waiveMilkSurcharge' in body)) return undefined;
  if (typeof body.waiveMilkSurcharge !== 'boolean') {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'waiveMilkSurcharge must be a boolean');
  }
  return body.waiveMilkSurcharge;
}

function parseAllowNoMilk(body: MenuItemPatchBody | MenuItemCreateBody): boolean | undefined {
  if (!('allowNoMilk' in body)) return undefined;
  if (typeof body.allowNoMilk !== 'boolean') {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'allowNoMilk must be a boolean');
  }
  return body.allowNoMilk;
}

async function loadMergedItem(db: Pool, cafeId: string, itemId: string): Promise<NormalisedMenuItem | null> {
  const map = await fetchMenuItemsByIds(db, cafeId, [itemId]);
  return map.get(itemId) ?? null;
}

export function assertMenuItemId(itemId: string | undefined): string {
  if (!itemId || !UUID_RE.test(itemId)) {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'Invalid item id');
  }
  return itemId;
}

export async function createMenuItem(
  db: Pool,
  cafeId: string,
  body: MenuItemCreateBody,
): Promise<NormalisedMenuItem> {
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  const priceMinor = typeof body.priceMinor === 'number' ? body.priceMinor : Number.NaN;

  if (!name || !category || !Number.isFinite(priceMinor)) {
    throw new ApiHttpError(
      400,
      ApiErrorCode.VALIDATION,
      'name, category (valid menu section), and priceMinor are required',
    );
  }

  await ensureSystemMenuSections(db, cafeId);
  await assertValidMenuSectionKey(db, cafeId, category);

  const description = typeof body.description === 'string' ? body.description : null;
  const currency = typeof body.currency === 'string' ? body.currency : 'GBP';
  const subcategory = typeof body.subcategory === 'string' ? body.subcategory : null;
  const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl : null;
  const emoji = typeof body.emoji === 'string' ? body.emoji : null;
  const posItemId = typeof body.posItemId === 'string' ? body.posItemId : null;
  const tags = Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string') : [];
  const modifierGroups: NormalisedModifierGroup[] = Array.isArray(body.modifierGroups)
    ? body.modifierGroups
    : [];
  const sizes = normalizeSizes(body.sizes);
  const sortOrder = typeof body.sortOrder === 'number' ? body.sortOrder : 0;
  const modifierGroupIds = parseModifierGroupIds(body) ?? [];
  const archetype = parseArchetype(body) ?? null;
  const waiveMilkSurcharge = parseWaiveMilk(body) ?? false;
  const allowNoMilk = parseAllowNoMilk(body) ?? false;

  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO menu_items (
      cafe_id, pos_item_id, name, description, price_minor, currency, category, subcategory,
      image_url, emoji, is_available, tags, modifier_groups, sizes, sort_order,
      archetype, waive_milk_surcharge, allow_no_milk
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE, $11, $12::jsonb, $13::jsonb, $14, $15, $16, $17)
    RETURNING id`,
    [
      cafeId,
      posItemId,
      name,
      description,
      priceMinor,
      currency,
      category,
      subcategory,
      imageUrl,
      emoji,
      tags,
      JSON.stringify(modifierGroups),
      JSON.stringify(sizes),
      sortOrder,
      archetype,
      waiveMilkSurcharge,
      allowNoMilk,
    ],
  );

  const itemId = rows[0]!.id;
  if (modifierGroupIds.length > 0) {
    await setMenuItemModifierGroups(db, itemId, modifierGroupIds);
  }

  // First item in a disabled section (e.g. Food) turns the section on.
  await enableMenuSectionByKey(db, cafeId, category);

  const item = await loadMergedItem(db, cafeId, itemId);
  if (!item) {
    throw new ApiHttpError(500, ApiErrorCode.INTERNAL, 'Menu item created but could not be loaded');
  }
  return item;
}

export async function patchMenuItem(
  db: Pool,
  cafeId: string,
  itemId: string,
  body: MenuItemPatchBody,
): Promise<NormalisedMenuItem> {
  const sets: string[] = [];
  const values: unknown[] = [];
  let i = 1;
  const modifierGroupIds = parseModifierGroupIds(body);
  const archetype = parseArchetype(body);
  const waiveMilkSurcharge = parseWaiveMilk(body);
  const allowNoMilk = parseAllowNoMilk(body);

  const optionalString = (
    key: 'name' | 'description' | 'subcategory' | 'imageUrl' | 'emoji' | 'currency' | 'posItemId',
    col: string,
  ) => {
    if (key in body) {
      const v = body[key];
      sets.push(`${col} = $${i++}`);
      values.push(typeof v === 'string' ? v : v === null ? null : String(v));
    }
  };

  optionalString('name', 'name');
  optionalString('description', 'description');
  optionalString('subcategory', 'subcategory');
  optionalString('imageUrl', 'image_url');
  optionalString('emoji', 'emoji');
  optionalString('currency', 'currency');
  optionalString('posItemId', 'pos_item_id');

  if ('priceMinor' in body && typeof body.priceMinor === 'number') {
    sets.push(`price_minor = $${i++}`);
    values.push(body.priceMinor);
  }
  // Admin item save always resends category even when unchanged. Only a real
  // move into a section should turn that section back on — otherwise hiding
  // Food (or any section) is undone by the next price/name edit.
  let previousCategory: string | undefined;
  if ('category' in body && typeof body.category === 'string') {
    await ensureSystemMenuSections(db, cafeId);
    await assertValidMenuSectionKey(db, cafeId, body.category.trim());
    const current = await db.query<{ category: string }>(
      `SELECT category FROM menu_items WHERE id = $1 AND cafe_id = $2`,
      [itemId, cafeId],
    );
    previousCategory = current.rows[0]?.category;
    sets.push(`category = $${i++}`);
    values.push(body.category.trim());
  }
  if ('isAvailable' in body && typeof body.isAvailable === 'boolean') {
    sets.push(`is_available = $${i++}`);
    values.push(body.isAvailable);
  }
  if ('tags' in body && Array.isArray(body.tags)) {
    sets.push(`tags = $${i++}`);
    values.push(body.tags);
  }
  if ('modifierGroups' in body && Array.isArray(body.modifierGroups)) {
    sets.push(`modifier_groups = $${i++}::jsonb`);
    values.push(JSON.stringify(body.modifierGroups));
  }
  if ('sizes' in body) {
    sets.push(`sizes = $${i++}::jsonb`);
    values.push(JSON.stringify(normalizeSizes(body.sizes)));
  }
  if ('sortOrder' in body && typeof body.sortOrder === 'number') {
    sets.push(`sort_order = $${i++}`);
    values.push(body.sortOrder);
  }
  if (archetype !== undefined) {
    sets.push(`archetype = $${i++}`);
    values.push(archetype);
  }
  if (waiveMilkSurcharge !== undefined) {
    sets.push(`waive_milk_surcharge = $${i++}`);
    values.push(waiveMilkSurcharge);
  }
  if (allowNoMilk !== undefined) {
    sets.push(`allow_no_milk = $${i++}`);
    values.push(allowNoMilk);
  }

  if (sets.length === 0 && modifierGroupIds === undefined) {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'No fields to update');
  }

  if (sets.length > 0) {
    values.push(itemId, cafeId);
    const { rowCount } = await db.query(
      `UPDATE menu_items SET ${sets.join(', ')}
       WHERE id = $${i++} AND cafe_id = $${i++}`,
      values,
    );
    if (rowCount === 0) {
      throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
    }
  } else {
    const exists = await db.query(`SELECT 1 FROM menu_items WHERE id = $1 AND cafe_id = $2`, [
      itemId,
      cafeId,
    ]);
    if (exists.rows.length === 0) {
      throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
    }
  }

  if (modifierGroupIds !== undefined) {
    await setMenuItemModifierGroups(db, itemId, modifierGroupIds);
  }

  if (
    'category' in body &&
    typeof body.category === 'string' &&
    previousCategory !== undefined &&
    previousCategory !== body.category.trim()
  ) {
    await enableMenuSectionByKey(db, cafeId, body.category.trim());
  }

  const item = await loadMergedItem(db, cafeId, itemId);
  if (!item) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }
  return item;
}

export async function uploadMenuItemImage(
  db: Pool,
  cafeId: string,
  itemId: string,
  fileBuffer: Buffer,
): Promise<NormalisedMenuItem> {
  const existing = await db.query<{ image_url: string | null; pos_item_id: string | null }>(
    `SELECT image_url, pos_item_id FROM menu_items WHERE id = $1 AND cafe_id = $2`,
    [itemId, cafeId],
  );
  if (existing.rows.length === 0) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }
  if (existing.rows[0]!.pos_item_id) {
    throw new ApiHttpError(
      400,
      ApiErrorCode.VALIDATION,
      'Photos for this item come from Square',
    );
  }

  try {
    const imageUrl = await uploadMenuItemThumbnail({
      cafeId,
      itemId,
      fileBuffer,
      previousImageUrl: existing.rows[0]!.image_url,
    });

    await db.query(
      `UPDATE menu_items SET image_url = $1, image_source = 'upload' WHERE id = $2 AND cafe_id = $3`,
      [imageUrl, itemId, cafeId],
    );
  } catch (e) {
    if (e instanceof MenuImageValidationError) {
      throw new ApiHttpError(e.status, ApiErrorCode.VALIDATION, e.message);
    }
    throw e;
  }

  const item = await loadMergedItem(db, cafeId, itemId);
  if (!item) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }
  return item;
}

/**
 * Opt in/out of shared template default photos for POS (or blank) items.
 * Rejected while a custom POS or uploaded photo is in place.
 */
export async function setMenuItemUseDefaultImage(
  db: Pool,
  cafeId: string,
  itemId: string,
  useDefaultImage: boolean,
): Promise<NormalisedMenuItem> {
  const { rows } = await db.query<{
    name: string;
    image_source: string | null;
    pos_item_id: string | null;
  }>(
    `SELECT name, image_source, pos_item_id FROM menu_items WHERE id = $1 AND cafe_id = $2`,
    [itemId, cafeId],
  );
  if (rows.length === 0) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }

  const row = rows[0]!;
  if (row.image_source === 'pos' || row.image_source === 'upload') {
    throw new ApiHttpError(
      400,
      ApiErrorCode.VALIDATION,
      'Cannot use default image while a custom photo is in place',
    );
  }

  if (useDefaultImage) {
    const templateKey = resolveMenuTemplateDrinkKeyByExactName(row.name);
    if (!templateKey) {
      throw new ApiHttpError(
        400,
        ApiErrorCode.VALIDATION,
        'No default photo for this item name',
      );
    }
    const config = readMenuImageStorageConfig();
    if (!config) {
      throw new ApiHttpError(
        503,
        ApiErrorCode.CONFIG,
        'Menu image storage is not configured',
      );
    }
    const imageUrl = menuTemplateDrinkImageUrl(templateKey, config.publicBaseUrl);
    await db.query(
      `UPDATE menu_items SET
         use_default_image = TRUE,
         image_url = $1,
         image_source = 'template'
       WHERE id = $2 AND cafe_id = $3`,
      [imageUrl, itemId, cafeId],
    );
  } else {
    await db.query(
      `UPDATE menu_items SET
         use_default_image = FALSE,
         image_url = NULL,
         image_source = NULL
       WHERE id = $1 AND cafe_id = $2`,
      [itemId, cafeId],
    );
  }

  const item = await loadMergedItem(db, cafeId, itemId);
  if (!item) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }
  return item;
}

/** Soft-hide: sets is_available = false (does not delete rows). */
export async function softHideMenuItem(db: Pool, cafeId: string, itemId: string): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE menu_items SET is_available = FALSE WHERE id = $1 AND cafe_id = $2`,
    [itemId, cafeId],
  );
  if (rowCount === 0) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Menu item not found');
  }
}
