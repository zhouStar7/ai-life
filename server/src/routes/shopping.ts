import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import {
  buildShoppingDiff,
  inferIngredientCategory,
  normalizeIngredientName,
  normalizeUnit,
  PANTRY_CATEGORIES,
  PANTRY_STORAGES,
  round2,
  type PantryCategory,
  type PantryStorage,
  type PantryTrackingMode,
  type RecipeIngredient,
  type ShoppingItemStatus,
} from '../../../shared/diet.js';
import { readJson, uid } from '../ids.js';
import { isLocalDate, localDate } from '../localDate.js';
import { readSnapshot } from '../snapshot.js';

const CATEGORY_SET = new Set<string>(PANTRY_CATEGORIES);
const STORAGE_SET = new Set<string>(PANTRY_STORAGES);
const SHOPPING_STATUSES = new Set<ShoppingItemStatus>(['need_buy', 'need_confirm', 'in_stock', 'bought']);

export function registerShopping(app: Hono, db: PrismaClient) {
  app.post('/api/shopping/generate', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const today = localDate();
    const from = body.from ? String(body.from) : today;
    const to = body.to ? String(body.to) : from;
    if (!isLocalDate(from) || !isLocalDate(to) || from > to) {
      return c.json({ error: 'invalid_date_range' }, 400);
    }
    const mode = body.mode === 'append' ? 'append' : 'replace_unbought';
    const planIds = Array.isArray(body.planIds) ? body.planIds.filter((x: unknown): x is string => typeof x === 'string') : null;
    const dateRange = from === to ? from : `${from}~${to}`;

    const [plans, recipes, pantry] = await Promise.all([
      db.mealPlan.findMany({
        where: planIds && planIds.length > 0
          ? { id: { in: planIds }, status: 'planned' }
          : { date: { gte: from, lte: to }, status: 'planned' },
      }),
      db.recipe.findMany(),
      db.pantryItem.findMany(),
    ]);

    const diff = buildShoppingDiff(
      plans,
      recipes.map((r) => ({
        id: r.id,
        servings: r.servings,
        ingredients: readJson<RecipeIngredient[]>(r.ingredientsJson, []),
      })),
      pantry,
      today,
    );

    await db.$transaction(async (tx) => {
      if (mode === 'replace_unbought') {
        // Replace previously auto-generated unbought items while keeping manual items and already-bought records.
        await tx.shoppingItem.deleteMany({
          where: {
            status: { in: ['need_buy', 'need_confirm', 'in_stock'] },
            dateRange: { not: '' },
          },
        });
      }
      for (const item of diff) {
        await tx.shoppingItem.create({
          data: {
            id: uid('si'),
            name: item.name,
            normalizedName: item.normalizedName,
            category: item.category,
            quantity: item.quantity,
            unit: item.unit,
            rawAmount: item.rawAmount,
            status: item.status,
            pantrySummary: item.pantrySummary,
            sourcePlanIds: JSON.stringify(item.sourcePlanIds),
            dateRange,
            checked: false,
            pantrySynced: false,
          },
        });
      }
    });

    const summary = {
      needBuy: diff.filter((d) => d.status === 'need_buy').length,
      needConfirm: diff.filter((d) => d.status === 'need_confirm').length,
      inStock: diff.filter((d) => d.status === 'in_stock').length,
    };

    return c.json({ summary, snapshot: await readSnapshot(db) });
  });

  app.post('/api/shopping', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '';
    if (!name) return c.json({ error: 'invalid' }, 400);
    const normalizedName = normalizeIngredientName(name) || name.toLowerCase();
    const category: PantryCategory = typeof body.category === 'string' && CATEGORY_SET.has(body.category)
      ? (body.category as PantryCategory)
      : inferIngredientCategory(name);
    const rawQty = body.quantity;
    const qtyNum = rawQty === null || rawQty === undefined || rawQty === '' ? null : Number(rawQty);
    const quantity = qtyNum !== null && Number.isFinite(qtyNum) && qtyNum > 0 ? round2(qtyNum) : null;
    const unit = typeof body.unit === 'string' ? normalizeUnit(body.unit.slice(0, 20)) : '';
    const rawAmount = typeof body.rawAmount === 'string' && body.rawAmount.trim()
      ? body.rawAmount.trim().slice(0, 80)
      : (quantity !== null ? `${quantity}${unit}` : '1份');

    const item = await db.shoppingItem.create({
      data: {
        id: uid('si'),
        name,
        normalizedName,
        category,
        quantity,
        unit,
        rawAmount,
        status: 'need_buy',
        pantrySummary: '',
        sourcePlanIds: '[]',
        dateRange: '',
        checked: false,
        pantrySynced: false,
      },
    });
    return c.json({ id: item.id, snapshot: await readSnapshot(db) });
  });

  app.patch('/api/shopping/:id', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const existing = await db.shoppingItem.findUniqueOrThrow({ where: { id: c.req.param('id') } });
    const data: Record<string, unknown> = {};
    if (typeof body.checked === 'boolean') data.checked = body.checked;
    if (typeof body.status === 'string') {
      if (!SHOPPING_STATUSES.has(body.status as ShoppingItemStatus)) return c.json({ error: 'invalid_status' }, 400);
      data.status = body.status;
    }
    if (body.quantity !== undefined) {
      if (body.quantity === null || body.quantity === '') {
        data.quantity = null;
      } else {
        const q = Number(body.quantity);
        if (!Number.isFinite(q) || q < 0) return c.json({ error: 'invalid_quantity' }, 400);
        data.quantity = round2(q);
        data.rawAmount = `${round2(q)}${body.unit !== undefined ? normalizeUnit(String(body.unit)) : existing.unit}`;
      }
    }
    if (body.unit !== undefined) {
      data.unit = normalizeUnit(String(body.unit ?? '').slice(0, 20));
    }
    if (typeof body.rawAmount === 'string') {
      data.rawAmount = body.rawAmount.trim().slice(0, 80);
    }
    await db.shoppingItem.update({ where: { id: existing.id }, data });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/shopping/:id', async (c) => {
    await db.shoppingItem.delete({ where: { id: c.req.param('id') } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/shopping/clear-bought', async (c) => {
    await db.shoppingItem.deleteMany({ where: { OR: [{ status: 'bought' }, { checked: true }] } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/shopping/restock', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 60) {
      return c.json({ error: 'invalid' }, 400);
    }
    const today = localDate();

    // Validate all inputs before starting transaction
    type RestockRow = {
      shoppingItemId: string;
      name: string;
      category: PantryCategory;
      storage: PantryStorage;
      trackingMode: PantryTrackingMode;
      quantity: number | null;
      unit: string;
      expiresAt: string | null;
      remindDaysBefore: number;
    };
    const parsed: RestockRow[] = [];
    for (const raw of body.items) {
      if (!raw || typeof raw !== 'object') return c.json({ error: 'invalid' }, 400);
      const r = raw as Record<string, unknown>;
      const shoppingItemId = typeof r.shoppingItemId === 'string' ? r.shoppingItemId.trim() : '';
      const name = typeof r.name === 'string' ? r.name.trim().slice(0, 60) : '';
      if (!shoppingItemId || !name) return c.json({ error: 'invalid' }, 400);
      const category: PantryCategory = typeof r.category === 'string' && CATEGORY_SET.has(r.category)
        ? (r.category as PantryCategory)
        : inferIngredientCategory(name);
      const storage: PantryStorage = typeof r.storage === 'string' && STORAGE_SET.has(r.storage)
        ? (r.storage as PantryStorage)
        : (category === '调料粮油' ? '常温' : '冷藏');
      const trackingMode: PantryTrackingMode = r.trackingMode === 'status' ? 'status' : 'quantity';
      let quantity: number | null = null;
      if (trackingMode === 'quantity') {
        const q = r.quantity !== undefined && r.quantity !== null && r.quantity !== '' ? Number(r.quantity) : 1;
        if (!Number.isFinite(q) || q <= 0) return c.json({ error: 'invalid_quantity' }, 400);
        quantity = round2(q);
      }
      const unit = trackingMode === 'quantity' && typeof r.unit === 'string' ? normalizeUnit(r.unit.slice(0, 20)) : '';
      let expiresAt: string | null = null;
      if (r.expiresAt !== undefined && r.expiresAt !== null && r.expiresAt !== '') {
        if (!isLocalDate(r.expiresAt)) return c.json({ error: 'invalid_date' }, 400);
        expiresAt = String(r.expiresAt);
      }
      const remindDaysBefore = r.remindDaysBefore !== undefined ? Math.min(60, Math.max(0, Math.round(Number(r.remindDaysBefore) || 3))) : 3;
      parsed.push({ shoppingItemId, name, category, storage, trackingMode, quantity, unit, expiresAt, remindDaysBefore });
    }

    let restocked = 0;
    await db.$transaction(async (tx) => {
      for (const row of parsed) {
        // Atomic claim prevents duplicate restock under retries or concurrent calls.
        const claimed = await tx.shoppingItem.updateMany({
          where: { id: row.shoppingItemId, pantrySynced: false },
          data: { status: 'bought', checked: true, pantrySynced: true },
        });
        if (claimed.count === 0) continue;

        const normalizedName = normalizeIngredientName(row.name) || row.name.toLowerCase();
        if (row.trackingMode === 'status') {
          const existing = await tx.pantryItem.findFirst({
            where: { normalizedName, storage: row.storage, trackingMode: 'status' },
          });
          if (existing) {
            await tx.pantryItem.update({
              where: { id: existing.id },
              data: { stockStatus: 'plenty', purchasedAt: today, ...(row.expiresAt ? { expiresAt: row.expiresAt } : {}) },
            });
          } else {
            await tx.pantryItem.create({
              data: {
                id: uid('pi'),
                name: row.name,
                normalizedName,
                category: row.category,
                storage: row.storage,
                trackingMode: 'status',
                quantity: null,
                unit: '',
                stockStatus: 'plenty',
                purchasedAt: today,
                expiresAt: row.expiresAt,
                remindDaysBefore: row.remindDaysBefore,
                note: '',
              },
            });
          }
        } else {
          const existing = await tx.pantryItem.findFirst({
            where: {
              normalizedName,
              storage: row.storage,
              trackingMode: 'quantity',
              unit: row.unit,
              expiresAt: row.expiresAt,
            },
          });
          if (existing) {
            const nextQty = round2((existing.quantity ?? 0) + (row.quantity ?? 0));
            await tx.pantryItem.update({
              where: { id: existing.id },
              data: { quantity: nextQty, stockStatus: 'plenty', purchasedAt: today },
            });
          } else {
            await tx.pantryItem.create({
              data: {
                id: uid('pi'),
                name: row.name,
                normalizedName,
                category: row.category,
                storage: row.storage,
                trackingMode: 'quantity',
                quantity: row.quantity,
                unit: row.unit,
                stockStatus: 'plenty',
                purchasedAt: today,
                expiresAt: row.expiresAt,
                remindDaysBefore: row.remindDaysBefore,
                note: '',
              },
            });
          }
        }
        restocked += 1;
      }
    });

    return c.json({ restocked, snapshot: await readSnapshot(db) });
  });
}
