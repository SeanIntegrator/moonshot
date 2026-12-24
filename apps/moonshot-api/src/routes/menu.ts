import { Router } from 'express';
import { ApiErrorCode, type MenuItemCreateBody, type MenuItemDefaultImageBody, type MenuItemPatchBody } from '@moonshot/types';
import { pool } from '../db.js';
import { ApiHttpError } from '../lib/http-errors.js';
import {
  assertMenuItemId,
  createMenuItem,
  patchMenuItem,
  setMenuItemUseDefaultImage,
  softHideMenuItem,
  uploadMenuItemImage,
} from '../lib/menu/menu-admin-service.js';
import { fetchMenuForCafe } from '../lib/menu/menu-fetch.js';
import { listOutOptionIds } from '../lib/menu/option-availability.js';
import { notifyStockChanged } from '../lib/menu/stock-notify.js';
import { ensureSystemMenuSections, listMenuSectionsForCafe } from '../lib/menu/menu-sections.js';
import { UUID_RE } from '../lib/uuid.js';
import { requireCafeContext } from '../middleware/cafe-context.js';
import { menuItemImageUpload } from '../middleware/menu-item-image-upload.js';
import { requireMenuMutationAuth } from '../middleware/menu-mutation-auth.js';
import { modifierGroupsRouter } from './modifier-groups.js';
import { menuSectionsRouter } from './menu-sections.js';
import { drinkArchetypesRouter } from './drink-archetypes.js';

/** Literal path segments that must not be handled by GET /:segment */
const RESERVED_MENU_SEGMENTS = new Set([
  'manage',
  'sections',
  'modifier-groups',
  'drink-archetypes',
]);

export const menuRouter: Router = Router();

menuRouter.use(requireCafeContext);
menuRouter.use('/modifier-groups', modifierGroupsRouter);
menuRouter.use('/sections', menuSectionsRouter);
menuRouter.use('/drink-archetypes', drinkArchetypesRouter);

// Static GET routes before parameterized handlers (Express matches in registration order).
menuRouter.get('/manage', requireMenuMutationAuth, async (req, res) => {
  const menu = await fetchMenuForCafe(pool, req.cafe!.cafeId, false);
  return res.json({ ok: true, data: menu });
});

// Customer menu always reads Postgres — POS adapters are for sync/ingress only.
menuRouter.get('/', async (req, res) => {
  const menu = await fetchMenuForCafe(pool, req.cafe!.cafeId, true);
  res.set('Cache-Control', 'public, max-age=300');
  return res.json({ ok: true, data: menu });
});

menuRouter.post('/', requireMenuMutationAuth, async (req, res) => {
  const item = await createMenuItem(pool, req.cafe!.cafeId, req.body as MenuItemCreateBody);
  return res.status(201).json({ ok: true, data: item });
});

menuRouter.patch('/:itemId', requireMenuMutationAuth, async (req, res) => {
  const rawId = req.params.itemId;
  const itemId = assertMenuItemId(Array.isArray(rawId) ? rawId[0] : rawId);
  const body = req.body as MenuItemPatchBody;
  const item = await patchMenuItem(pool, req.cafe!.cafeId, itemId, body);
  if ('isAvailable' in body) {
    notifyStockChanged({
      cafeId: req.cafe!.cafeId,
      outOptionIds: await listOutOptionIds(pool, req.cafe!.cafeId),
    });
  }
  return res.json({ ok: true, data: item });
});

menuRouter.post(
  '/:itemId/image',
  requireMenuMutationAuth,
  menuItemImageUpload,
  async (req, res) => {
    const rawId = req.params.itemId;
    const itemId = assertMenuItemId(Array.isArray(rawId) ? rawId[0] : rawId);
    const file = req.file;
    if (!file?.buffer?.length) {
      throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'image file is required');
    }
    const item = await uploadMenuItemImage(pool, req.cafe!.cafeId, itemId, file.buffer);
    return res.json({ ok: true, data: item });
  },
);

menuRouter.post('/:itemId/default-image', requireMenuMutationAuth, async (req, res) => {
  const rawId = req.params.itemId;
  const itemId = assertMenuItemId(Array.isArray(rawId) ? rawId[0] : rawId);
  const body = req.body as MenuItemDefaultImageBody;
  if (typeof body.useDefaultImage !== 'boolean') {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'useDefaultImage must be a boolean');
  }
  const item = await setMenuItemUseDefaultImage(
    pool,
    req.cafe!.cafeId,
    itemId,
    body.useDefaultImage,
  );
  return res.json({ ok: true, data: item });
});

menuRouter.delete('/:itemId', requireMenuMutationAuth, async (req, res) => {
  const rawDel = req.params.itemId;
  const itemId = assertMenuItemId(Array.isArray(rawDel) ? rawDel[0] : rawDel);
  await softHideMenuItem(pool, req.cafe!.cafeId, itemId);
  notifyStockChanged({
    cafeId: req.cafe!.cafeId,
    outOptionIds: await listOutOptionIds(pool, req.cafe!.cafeId),
  });
  return res.json({ ok: true, data: { removed: true } });
});

menuRouter.get('/:segment', async (req, res) => {
  const rawSeg = req.params.segment;
  const segment = Array.isArray(rawSeg) ? rawSeg[0] : rawSeg;
  if (!segment) {
    throw new ApiHttpError(400, ApiErrorCode.VALIDATION, 'Missing segment');
  }
  if (RESERVED_MENU_SEGMENTS.has(segment) || UUID_RE.test(segment)) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Not found');
  }

  const cafeId = req.cafe!.cafeId;
  await ensureSystemMenuSections(pool, cafeId);
  const sections = await listMenuSectionsForCafe(pool, cafeId);
  const section = sections.find((s) => s.key === segment);
  if (!section || !section.enabled) {
    throw new ApiHttpError(404, ApiErrorCode.NOT_FOUND, 'Unknown category');
  }

  const menu = await fetchMenuForCafe(pool, cafeId, true);
  const filtered = {
    ...menu,
    items: menu.items.filter((item) => item.category === segment),
  };
  res.set('Cache-Control', 'public, max-age=300');
  return res.json({ ok: true, data: filtered });
});
