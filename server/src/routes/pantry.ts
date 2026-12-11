import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import {
  inferIngredientCategory,
  normalizeIngredientName,
  normalizeUnit,
  PANTRY_CATEGORIES,
  PANTRY_STORAGES,
  pantryExpiryInfo,
  round2,
  type PantryCategory,
  type PantryStockStatus,
  type PantryStorage,
  type PantryTrackingMode,
} from '../../../shared/diet.js';
import { uid } from '../ids.js';
import { isLocalDate, localDate } from '../localDate.js';
import { readSnapshot } from '../snapshot.js';

const CATEGORY_SET = new Set<string>(PANTRY_CATEGORIES);
const STORAGE_SET = new Set<string>(PANTRY_STORAGES);
const TRACKING_MODES = new Set<PantryTrackingMode>(['quantity', 'status']);
const STOCK_STATUSES = new Set<PantryStockStatus>(['plenty', 'low', 'out']);

type ParsedPantryCreate = {
  id: string;
  name: string;
  normalizedName: string;
  category: PantryCategory;
  storage: PantryStorage;
  trackingMode: PantryTrackingMode;
  quantity: number | null;
  unit: string;
  stockStatus: PantryStockStatus;
  purchasedAt: string;
  expiresAt: string | null;
  remindDaysBefore: number;
  note: string;
};

function parseRemindDays(value: unknown, fallback = 3): number | null {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isInteger(num) || num < 0 || num > 60) return null;
  return num;
}

function parseCreateInput(raw: Record<string, unknown>, today: string): ParsedPantryCreate | { error: string } {
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
  if (!name) return { error: 'invalid_name' };
  const normalizedName = normalizeIngredientName(name) || name.toLowerCase();

  const category: PantryCategory = typeof raw.category === 'string' && CATEGORY_SET.has(raw.category)
    ? (raw.category as PantryCategory)
    : inferIngredientCategory(name);

  let storage: PantryStorage = category === '调料粮油' ? '常温' : '冷藏';
  if (raw.storage !== undefined && raw.storage !== '') {
    if (typeof raw.storage !== 'string' || !STORAGE_SET.has(raw.storage)) return { error: 'invalid_storage' };
    storage = raw.storage as PantryStorage;
  }

  let trackingMode: PantryTrackingMode = category === '调料粮油' ? 'status' : 'quantity';
  if (raw.trackingMode !== undefined && raw.trackingMode !== '') {
    if (typeof raw.trackingMode !== 'string' || !TRACKING_MODES.has(raw.trackingMode as PantryTrackingMode)) {
      return { error: 'invalid_tracking_mode' };
    }
    trackingMode = raw.trackingMode as PantryTrackingMode;
  }

  let quantity: number | null = null;
  if (trackingMode === 'quantity') {
    if (raw.quantity !== undefined && raw.quantity !== null && raw.quantity !== '') {
      const q = Number(raw.quantity);
      if (!Number.isFinite(q) || q < 0) return { error: 'invalid_quantity' };
      quantity = round2(q);
    } else {
      quantity = 1;
    }
  }

  const unit = trackingMode === 'quantity' && typeof raw.unit === 'string'
    ? normalizeUnit(raw.unit.slice(0, 20))
    : '';

  let stockStatus: PantryStockStatus = trackingMode === 'quantity' && quantity === 0 ? 'out' : 'plenty';
  if (raw.stockStatus !== undefined && raw.stockStatus !== '') {
    if (typeof raw.stockStatus !== 'string' || !STOCK_STATUSES.has(raw.stockStatus as PantryStockStatus)) {
      return { error: 'invalid_stock_status' };
    }
    stockStatus = raw.stockStatus as PantryStockStatus;
  }

  let purchasedAt = today;
  if (raw.purchasedAt !== undefined && raw.purchasedAt !== null && raw.purchasedAt !== '') {
    if (!isLocalDate(raw.purchasedAt)) return { error: 'invalid_date' };
    purchasedAt = raw.purchasedAt;
  }

  let expiresAt: string | null = null;
  if (raw.expiresAt !== undefined && raw.expiresAt !== null && raw.expiresAt !== '') {
    if (!isLocalDate(raw.expiresAt)) return { error: 'invalid_date' };
    expiresAt = raw.expiresAt;
  }

  const remindDaysBefore = parseRemindDays(raw.remindDaysBefore, 3);
  if (remindDaysBefore === null) return { error: 'invalid_remind_days' };

  const note = typeof raw.note === 'string' ? raw.note.trim().slice(0, 200) : '';

  return {
    id: uid('pi'),
    name,
    normalizedName,
    category,
    storage,
    trackingMode,
    quantity,
    unit,
    stockStatus,
    purchasedAt,
    expiresAt,
    remindDaysBefore,
    note,
  };
}

export function registerPantry(app: Hono, db: PrismaClient) {
  app.get('/api/pantry', async (c) => {
    const today = localDate();
    const rows = await db.pantryItem.findMany({ orderBy: { updatedAt: 'desc' } });
    const items = rows.map(({ memberId: _memberId, updatedAt, ...row }) => ({
      ...row,
      updatedAt: updatedAt.toISOString(),
      expiry: pantryExpiryInfo(row.expiresAt, today, row.remindDaysBefore),
    }));
    return c.json({ items });
  });

  app.post('/api/pantry', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const today = localDate();
    const rawList: Record<string, unknown>[] = Array.isArray(body.items)
      ? body.items
      : [body];
    if (rawList.length === 0 || rawList.length > 50) return c.json({ error: 'invalid' }, 400);

    const parsed: ParsedPantryCreate[] = [];
    for (const entry of rawList) {
      if (!entry || typeof entry !== 'object') return c.json({ error: 'invalid' }, 400);
      const item = parseCreateInput(entry as Record<string, unknown>, today);
      if ('error' in item) return c.json({ error: item.error }, 400);
      parsed.push(item);
    }

    await db.$transaction(async (tx) => {
      for (const data of parsed) {
        await tx.pantryItem.create({ data });
      }
    });

    return c.json({
      ids: parsed.map((p) => p.id),
      snapshot: await readSnapshot(db),
    });
  });

  app.patch('/api/pantry/:id', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const existing = await db.pantryItem.findUniqueOrThrow({ where: { id: c.req.param('id') } });

    const data: Record<string, unknown> = {};
    if (body.name !== undefined) {
      const name = String(body.name ?? '').trim().slice(0, 60);
      if (!name) return c.json({ error: 'invalid_name' }, 400);
      data.name = name;
      data.normalizedName = normalizeIngredientName(name) || name.toLowerCase();
    }
    if (body.category !== undefined) {
      if (typeof body.category !== 'string' || !CATEGORY_SET.has(body.category)) return c.json({ error: 'invalid_category' }, 400);
      data.category = body.category;
    }
    if (body.storage !== undefined) {
      if (typeof body.storage !== 'string' || !STORAGE_SET.has(body.storage)) return c.json({ error: 'invalid_storage' }, 400);
      data.storage = body.storage;
    }
    const nextMode: PantryTrackingMode = body.trackingMode !== undefined
      ? (TRACKING_MODES.has(body.trackingMode) ? body.trackingMode : (existing.trackingMode as PantryTrackingMode))
      : (existing.trackingMode as PantryTrackingMode);
    if (body.trackingMode !== undefined) {
      if (!TRACKING_MODES.has(body.trackingMode)) return c.json({ error: 'invalid_tracking_mode' }, 400);
      data.trackingMode = body.trackingMode;
    }
    if (body.quantity !== undefined) {
      if (body.quantity === null || body.quantity === '') {
        data.quantity = null;
      } else {
        const q = Number(body.quantity);
        if (!Number.isFinite(q) || q < 0) return c.json({ error: 'invalid_quantity' }, 400);
        data.quantity = round2(q);
        if (body.stockStatus === undefined && nextMode === 'quantity') {
          data.stockStatus = q <= 0 ? 'out' : 'plenty';
        }
      }
    }
    if (body.unit !== undefined) {
      data.unit = typeof body.unit === 'string' ? normalizeUnit(body.unit.slice(0, 20)) : '';
    }
    if (body.stockStatus !== undefined) {
      if (!STOCK_STATUSES.has(body.stockStatus)) return c.json({ error: 'invalid_stock_status' }, 400);
      data.stockStatus = body.stockStatus;
    }
    if (body.purchasedAt !== undefined) {
      if (body.purchasedAt !== '' && !isLocalDate(body.purchasedAt)) return c.json({ error: 'invalid_date' }, 400);
      data.purchasedAt = body.purchasedAt || '';
    }
    if (body.expiresAt !== undefined) {
      if (body.expiresAt !== null && body.expiresAt !== '' && !isLocalDate(body.expiresAt)) {
        return c.json({ error: 'invalid_date' }, 400);
      }
      data.expiresAt = body.expiresAt ? String(body.expiresAt) : null;
    }
    if (body.remindDaysBefore !== undefined) {
      const days = parseRemindDays(body.remindDaysBefore);
      if (days === null) return c.json({ error: 'invalid_remind_days' }, 400);
      data.remindDaysBefore = days;
    }
    if (body.note !== undefined) {
      data.note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
    }

    await db.pantryItem.update({ where: { id: existing.id }, data });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/pantry/:id', async (c) => {
    await db.pantryItem.delete({ where: { id: c.req.param('id') } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/pantry/:id/consume', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const existing = await db.pantryItem.findUniqueOrThrow({ where: { id: c.req.param('id') } });
    const removeWhenZero = body.removeWhenZero === true;

    if (existing.trackingMode === 'quantity') {
      const delta = body.delta !== undefined ? Number(body.delta) : (existing.quantity ?? 1);
      if (!Number.isFinite(delta) || delta < 0) return c.json({ error: 'invalid_delta' }, 400);
      const nextQty = round2(Math.max(0, (existing.quantity ?? 0) - delta));
      if (nextQty <= 0 && removeWhenZero) {
        await db.pantryItem.delete({ where: { id: existing.id } });
      } else {
        await db.pantryItem.update({
          where: { id: existing.id },
          data: {
            quantity: nextQty,
            stockStatus: nextQty <= 0 ? 'out' : (existing.stockStatus === 'out' ? 'plenty' : existing.stockStatus),
          },
        });
      }
    } else {
      const nextStatus: PantryStockStatus = body.nextStatus && STOCK_STATUSES.has(body.nextStatus)
        ? body.nextStatus
        : (existing.stockStatus === 'plenty' ? 'low' : 'out');
      await db.pantryItem.update({
        where: { id: existing.id },
        data: { stockStatus: nextStatus },
      });
    }

    return c.json({ snapshot: await readSnapshot(db) });
  });
}
