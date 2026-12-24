import type { HomeLayoutData } from '../../../shared/homeLayout.js';
import { productImport } from '../adapters/productImport.js';
import { replica } from '../adapters/outfitReplica.js';
import { splitClothing } from '../adapters/vision.js';
import { learn, rank, registerStyle, scene } from '../styleLearning.js';
import { readLayers } from '../../../shared/wardrobeLayout.js';
import { standardize } from '../adapters/imageStandardize.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { adviseOutfit, resolveAdviceLook, suggestOutfit, suggestOutfits } from '../adapters/outfit.js';
import { candidates, extractWear } from '../adapters/wearMatch.js';
import { recognizeClothing } from '../adapters/vision.js';
import { readJson, uid } from '../ids.js';
import { isLocalDate, localDate } from '../localDate.js';
import { mediaImage } from '../mediaStorage.js';
import { yuanToCents } from '../money.js';
import { coverUrl, outfitPhotoUrl, photoData, readPhoto, removeUnusedPhoto, storePhoto } from '../photos.js';
import { adoptPlan, closetHasIds, itemReferenced } from '../wardrobeRecords.js';
import { registerWardrobeRecords } from './wardrobeRecords.js';
import { currentMemberId } from '../requestContext.js';
import { readSnapshot } from '../snapshot.js';
import { blankDraft, draftsFromOrder } from '../wardrobePlan.js';
import { importTaobao } from '../taobaoImport.js';
import { MAX_TAOBAO_ROWS, MAX_TAOBAO_TEXT, taobaoProducts } from '../../../shared/taobaoImport.js';
import { isWardrobeCategory } from '../../../shared/wardrobe.js';

const archiveKeys = ['brand', 'purchaseDate', 'purchaseChannel', 'sourceUrl', 'sizeInfo', 'style', 'fit', 'material', 'thickness', 'careInfo', 'fitFeeling', 'tempMin', 'tempMax', 'comfort', 'liking'] as const;
export function archiveFields(body: Partial<ItemBody>) {
  return Object.fromEntries(archiveKeys.filter(key => body[key] !== undefined).map(key => [key, body[key] || body[key] === 0 ? body[key] : null]));
}
type ItemBody = { status?: 'wearing' | 'seasonal' | 'idle'; brand?: string | null; purchaseDate?: string | null; purchaseChannel?: string | null; sourceUrl?: string | null; sizeInfo?: string | null; style?: string | null; fit?: string | null; material?: string | null; thickness?: string | null; careInfo?: string | null; fitFeeling?: string | null; tempMin?: number | null; tempMax?: number | null; comfort?: number | null; liking?: number | null;  standardized?: boolean; storageLocation?: string | null; homeLayoutId?: string | null; homeRoomId?: string | null; homeFurnitureId?: string | null;  name: string; category: string; color: string; season?: string; occasion?: string; cover?: string; originalCover?: string; price?: unknown };

function validItemFields(body: Partial<ItemBody>) {
  return typeof body === 'object' && !Array.isArray(body)
    && (body.status === undefined || ['wearing', 'seasonal', 'idle'].includes(body.status))
    && archiveKeys.every(key => {
      const value = body[key];
      if (value == null) return true;
      if (key === 'comfort' || key === 'liking') return Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 5;
      if (key === 'tempMin' || key === 'tempMax') return Number.isInteger(value) && Math.abs(Number(value)) <= 80;
      return typeof value === 'string' && value.length <= (key === 'sourceUrl' ? 4096 : 80)
        && (!value || key !== 'purchaseDate' || isLocalDate(value))
        && (!value || key !== 'sourceUrl' || /^https?:\/\//i.test(value));
    })
    && (body.tempMin == null || body.tempMax == null || body.tempMin <= body.tempMax)
    && (body.name === undefined || (typeof body.name === 'string' && Boolean(body.name.trim())))
    && (body.category === undefined || isWardrobeCategory(body.category))
    && (body.color === undefined || (typeof body.color === 'string' && Boolean(body.color.trim())))
    && (body.season === undefined || typeof body.season === 'string')
    && [body.storageLocation, body.homeLayoutId, body.homeRoomId, body.homeFurnitureId].every(v => v == null || (typeof v === 'string' && v.length <= 160))
    && (body.occasion === undefined || typeof body.occasion === 'string')
    && (body.price == null || yuanToCents(body.price) !== null);
}

export function validItem(body: Partial<ItemBody> | null): body is ItemBody {
  return Boolean(body && body.name && body.category && body.color && validItemFields(body)
    && [body.fit, body.material, body.style].every(v => v == null || (typeof v === 'string' && v.length <= 80))
    && (body.cover === undefined || body.cover === '' || mediaImage(body.cover))
    && (body.originalCover === undefined || body.originalCover === '' || (body.cover && mediaImage(body.originalCover, true))));
}

export async function storeCovers(cover: string, original?: string, standardized?: boolean) {
  if (!cover) return { cover: '', originalCover: '' };
  const originalCover = await storePhoto(original || cover, 'wardrobe-orig');
  return {
    originalCover,
    cover: standardized === true && original ? await storePhoto(cover, 'wardrobe-cutout')
      : original && original !== cover ? await storePhoto(cover, 'wardrobe-std') : originalCover,
  };
}

async function validBindings(tx: Prisma.TransactionClient, rows: Partial<ItemBody>[]) {
  const bound = rows.filter(row => row.homeRoomId != null || row.homeFurnitureId != null || row.homeLayoutId != null);
  if (!bound.length) return true;
  const active = await tx.homeLayout.findFirst({ where: { active: true } });
  if (!active) return false;
  const data: HomeLayoutData = JSON.parse(active.layoutJson);
  return bound.every(row => {
    if (row.homeLayoutId !== active.id) return false;
    if (!data.rooms?.some(room => room.id === row.homeRoomId)
      || !data.furniture?.some(f => f.kind === 'wardrobe' && f.id === row.homeFurnitureId && f.roomId === row.homeRoomId)) return false;
    return true;
  });
}

async function createItem(db: Prisma.TransactionClient, body: ItemBody, createdAt: string) {
  return db.wardrobeItem.create({ data: {
    ...archiveFields(body), status: body.status,
    id: uid('w'), name: body.name.trim(), category: body.category, color: body.color.trim(),
    season: body.season?.trim() || '四季', occasion: body.occasion?.trim() || '通勤',
    storageLocation: body.storageLocation?.trim(), homeLayoutId: body.homeLayoutId, homeRoomId: body.homeRoomId, homeFurnitureId: body.homeFurnitureId,
    ...await storeCovers(body.cover ?? '', body.originalCover, body.standardized), legacyWears: 0,
    priceCents: yuanToCents(body.price), wears: 0, createdAt,
  } });
}

function readItemIds(value: unknown): string[] {
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string')) return [];
  return [...new Set(value)];
}

export function registerWardrobe(app: Hono, db: PrismaClient) {
  async function todayOccasion() {
    return scene(db,localDate());
  }

  registerStyle(app, db);
  registerWardrobeRecords(app, db);

  app.get('/api/items/:id/cover', async (c) => {
    const item = await db.wardrobeItem.findUnique({ where: { id: c.req.param('id') }, select: { cover: true, originalCover: true } });
    const image = item && await readPhoto(db, c.req.query('original') === '1' ? item.originalCover || item.cover : item.cover);
    c.header('Cache-Control', 'private, no-store');
    if (!image) return c.notFound();
    c.header('Content-Type', image.mime);
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(image.bytes));
  });

  app.post('/api/wardrobe/standardize', async c => {
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    const body = await c.req.json();
    let image = body?.image;
    if (typeof body?.itemId === 'string') {
      const item = await db.wardrobeItem.findUnique({ where: { id: body.itemId, memberId: currentMemberId() } });
      if (!item) return c.json({ error: 'missing' }, 404);
      const source = await readPhoto(db, item.originalCover || item.cover);
      if (!source) return c.json({ error: 'missing' }, 404);
      image = 'data:' + source.mime + ';base64,' + source.bytes.toString('base64');
    }
    if (!mediaImage(image, true)) return c.json({ error: 'invalid' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    return c.json(await standardize(profile, image));
  });

  app.post('/api/wardrobe/wear-logs/match', async c => {
    const body = await c.req.json();
    const memberId = currentMemberId();
    let image = body?.image;
    if (typeof body?.logId === 'string') {
      const log = await db.wearLog.findFirst({ where: { memberId, id: body.logId } });
      const source = log && await readPhoto(db, log.photo);
      if (!source) return c.notFound();
      image = 'data:' + source.mime + ';base64,' + source.bytes.toString('base64');
    }
    if (!photoData(image)) return c.json({ error: 'invalid' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ error: 'model_unavailable' }, 503);
    let pieces;
    try {
      pieces = await extractWear({ baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName }, image);
    } catch {
      return c.json({ error: 'model_unavailable' }, 503);
    }
    if (!pieces.length) return c.json({ error: 'unreadable' }, 422);
    const items = await db.wardrobeItem.findMany({
      where: { memberId, status: { not: 'archived' } },
      select: { id: true, category: true, name: true, color: true, style: true, occasion: true, fit: true, material: true },
    });
    return c.json(pieces.map(piece => ({ piece, candidates: candidates(piece, items) })));
  });

  app.post('/api/wardrobe/product', async c => {
    const { text } = await c.req.json();
    if (typeof text !== 'string' || !text.trim() || text.length > 4096) return c.json({ error: 'invalid' }, 400);
    return c.json(await productImport(text));
  });

  for (const mode of ['split', 'replica']) {
    app.post('/api/wardrobe/' + mode, async c => {
      const { image } = await c.req.json();
      if (!photoData(image)) return c.json({ error: 'invalid' }, 400);
      const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
      if (!profile.modelBase) return c.json({ error: 'model_unavailable' }, 503);
      const drafts = await splitClothing({ baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName }, image).catch(() => []);
      if (!drafts.length) return c.json({ error: 'unreadable' }, 422);
      if (mode === 'split') return c.json({ drafts });
      const items = await db.wardrobeItem.findMany({ where: { status: { not: 'archived' } } });
      return c.json(replica(drafts, items, await db.wardrobeProfile.findUnique({ where: { memberId: currentMemberId() } })));
    });
  }

  app.post('/api/wardrobe/recognize', async (c) => {
    const body = await c.req.json();
    const image = body?.image;
    if (!photoData(image)) return c.json({ error: 'invalid' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ error: 'model_unavailable' }, 503);
    try {
      const draft = await recognizeClothing(
        { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName },
        image,
      );
      if (!draft) return c.json({ error: 'unreadable' }, 422);
      return c.json(draft);
    } catch {
      return c.json({ error: 'model_unavailable' }, 503);
    }
  });

  app.get('/api/items', async (c) => {
    const snap = await readSnapshot(db);
    return c.json(c.req.query('archived') === 'true' ? snap.archivedItems : snap.items);
  });

  app.post('/api/items', async (c) => {
    const body = await c.req.json();
    if (!validItem(body)) return c.json({ error: 'invalid' }, 400);
    const { createdAt } = body as ItemBody & { createdAt?: unknown };
    const item = await db.$transaction(async (tx) =>
      await validBindings(tx, [body]) ? createItem(tx, body, isLocalDate(createdAt) ? createdAt : localDate()) : null);
    if (!item) return c.json({ error: 'invalid_binding' }, 400);
    return c.json({ itemId: item.id, snapshot: await readSnapshot(db) });
  });

  app.post('/api/items/batch', async (c) => {
    const body = await c.req.json();
    const items: ItemBody[] = Array.isArray(body?.items) ? body.items : [];
    if (items.length === 0 || items.some((item) => !validItem(item))) return c.json({ error: 'invalid' }, 400);
    const createdAt = isLocalDate(body.createdAt) ? body.createdAt : localDate();
    const saved = await db.$transaction(async (tx) => {
      if (!await validBindings(tx, items)) return false;
      for (const item of items) await createItem(tx, item, createdAt);
      return true;
    });
    if (!saved) return c.json({ error: 'invalid_binding' }, 400);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.patch('/api/items/:id', async (c) => {
    const body: Partial<ItemBody> & { status?: string } = await c.req.json();
    if (!body || !validItemFields(body)) return c.json({ error: 'invalid' }, 400);
    const id = c.req.param('id');
    const status = await db.$transaction(async (tx) => {
      const item = await tx.wardrobeItem.findUnique({ where: { id }, select: { cover: true, originalCover: true, tempMin: true, tempMax: true } });
      if (!item) return 404;
      const keys = ['homeLayoutId', 'homeRoomId', 'homeFurnitureId'] as const;
      if (keys.some(key => body[key] !== undefined)) {
        if (body.homeRoomId === undefined || body.homeFurnitureId === undefined) return 400;
        if (body.homeRoomId === null && body.homeFurnitureId === null && body.homeLayoutId == null) body.homeLayoutId = null;
        if (!await validBindings(tx, [body])) return 400;
      }
      const min = body.tempMin === undefined ? item.tempMin : body.tempMin;
      const max = body.tempMax === undefined ? item.tempMax : body.tempMax;
      if (min != null && max != null && min > max) return 400;
      const replacing = body.cover !== undefined && body.cover !== coverUrl(id, item.cover);
      const original = body.originalCover;
      const sameOriginal = original === undefined || original === coverUrl(id, item.originalCover, true);
      if (replacing && body.cover !== '' && !mediaImage(body.cover)) return 400;
      if (!sameOriginal && !replacing) return 400;
      if (!sameOriginal && original !== '' && (!body.cover || !mediaImage(original, true))) return 400;
      const retry = replacing && body.standardized === true && body.cover && sameOriginal;
      if (retry && (!item.cover || original === undefined)) return 400;
      const covers = retry
        ? { originalCover: item.originalCover || item.cover, cover: await storePhoto(body.cover!, 'wardrobe-cutout') }
        : replacing ? await storeCovers(body.cover!, sameOriginal ? undefined : original, body.standardized) : {};
      await tx.wardrobeItem.update({ where: { id }, data: {
        name: body.name?.trim(), category: body.category, season: body.season, color: body.color?.trim(), occasion: body.occasion,
        ...archiveFields(body),
        storageLocation: body.storageLocation === null ? null : body.storageLocation?.trim(),
        homeLayoutId: body.homeLayoutId, homeRoomId: body.homeRoomId, homeFurnitureId: body.homeFurnitureId,
        ...covers, ...(body.status ? { status: body.status, archivedAt: null } : {}),
        priceCents: body.price === undefined ? undefined : yuanToCents(body.price),
      } });
      if (replacing) {
        for (const ref of new Set([item.cover, item.originalCover])) await removeUnusedPhoto(tx, ref);
      }
      return null;
    });
    if (status) return c.json({ error: status === 404 ? 'missing' : 'invalid' }, status);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    const removed = await db.$transaction(async (tx) => {
      const item = await tx.wardrobeItem.findUnique({ where: { id }, select: { cover: true, originalCover: true } });
      if (!item) return false;
      if (c.req.query('force') !== 'true' || await itemReferenced(tx, id)) {
        await tx.wardrobeItem.updateMany({
          where: { id, status: { not: 'archived' } }, data: { status: 'archived', archivedAt: localDate() },
        });
        return true;
      }
      await tx.wardrobeItem.delete({ where: { id } });
      for (const ref of new Set([item.cover, item.originalCover])) await removeUnusedPhoto(tx, ref);
      return true;
    });
    if (!removed) return c.json({ error: 'missing' }, 404);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.get('/api/outfits/:id/photo', async (c) => {
    const outfit = await db.outfit.findUnique({ where: { id: c.req.param('id') }, select: { photo: true } });
    const image = outfit && await readPhoto(db, outfit.photo);
    c.header('Cache-Control', 'private, no-store');
    if (!image) return c.notFound();
    c.header('Content-Type', image.mime);
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(image.bytes));
  });

  app.post('/api/outfits', async (c) => {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    if (body.itemIds !== undefined && (!Array.isArray(body.itemIds) || body.itemIds.some((id: unknown) => typeof id !== 'string'))) {
      return c.json({ error: 'invalid' }, 400);
    }
    const itemIds = readItemIds(body.itemIds);
    if (body.layoutJson !== undefined && !readLayers(body.layoutJson, itemIds.length)) return c.json({ error: 'invalid' }, 400);
    const rawPhoto = body.photo === undefined || body.photo === '' ? '' : body.photo;
    if (rawPhoto && !mediaImage(rawPhoto)) return c.json({ error: 'invalid' }, 400);
    if (itemIds.length === 0 && !rawPhoto) return c.json({ error: 'empty' }, 400);
    const date = body.date === undefined || body.date === '' ? '' : isLocalDate(body.date) ? body.date : null;
    if (date === null) return c.json({ error: 'invalid' }, 400);
    if (body.name !== undefined && typeof body.name !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.note !== undefined && typeof body.note !== 'string') return c.json({ error: 'invalid' }, 400);
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
    const favorite = body.favorite === true;
    const result = await db.$transaction(async (tx) => {
      if (itemIds.length > 0 && !await closetHasIds(tx, itemIds)) return null;
      const outfits = await tx.outfit.findMany();
      const joined = itemIds.join();
      if (!rawPhoto && body.allowDuplicate !== true && itemIds.length > 0 && outfits.some((outfit) => outfit.date === date && readJson<string[]>(outfit.itemIds, []).join() === joined)) {
        return { duplicate: true, id: null as string | null };
      }
      const id = uid('o');
      const photo = rawPhoto ? await storePhoto(rawPhoto, 'outfit-photo') : '';
      await tx.outfit.create({
        data: {
          id,
          name: name || `今日推荐 ${outfits.length + 1}`,
          itemIds: JSON.stringify(itemIds),
          favorite,
          layoutJson: body.layoutJson,
          date,
          photo,
          note,
        },
      });
      if (favorite) await learn(tx,'收藏',itemIds,date || localDate(),typeof body.occasion === 'string' ? body.occasion : '');
      return { duplicate: false, id };
    });
    if (result === null) return c.json({ error: 'invalid' }, 400);
    return c.json({ snapshot: await readSnapshot(db), duplicate: result.duplicate, id: result.id });
  });

  app.patch('/api/outfits/:id', async (c) => {
    const body = await c.req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) return c.json({ error: 'invalid' }, 400);
    if (body.date !== undefined && body.date !== '' && !isLocalDate(body.date)) return c.json({ error: 'invalid' }, 400);
    if (body.itemIds !== undefined && (!Array.isArray(body.itemIds) || body.itemIds.some((id: unknown) => typeof id !== 'string'))) {
      return c.json({ error: 'invalid' }, 400);
    }
    if (body.note !== undefined && typeof body.note !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.favorite !== undefined && typeof body.favorite !== 'boolean') return c.json({ error: 'invalid' }, 400);
    if (body.photo !== undefined && typeof body.photo !== 'string') return c.json({ error: 'invalid' }, 400);

    const id = c.req.param('id');
    const status = await db.$transaction(async (tx) => {
      const existing = await tx.outfit.findUnique({ where: { id } });
      if (!existing) return 404;
      const nextItemIds = body.itemIds !== undefined ? readItemIds(body.itemIds) : readJson<string[]>(existing.itemIds, []);
      if (body.itemIds !== undefined && nextItemIds.length > 0 && !await closetHasIds(tx, nextItemIds, readJson<string[]>(existing.itemIds, []))) return 400;
      if (body.layoutJson !== undefined && !readLayers(body.layoutJson, nextItemIds.length)) return 400;
      const layoutJson = body.layoutJson ?? (nextItemIds.length === readJson<string[]>(existing.itemIds, []).length
        ? existing.layoutJson : null);
      let nextPhoto = existing.photo;
      if (body.photo !== undefined && body.photo !== outfitPhotoUrl(id, existing.photo)) {
        if (body.photo !== '' && !mediaImage(body.photo)) return 400;
        nextPhoto = body.photo ? await storePhoto(body.photo, 'outfit-photo') : '';
      }
      if (nextItemIds.length === 0 && !nextPhoto) return 400;
      await tx.outfit.update({
        where: { id },
        data: {
          name: body.name !== undefined ? body.name.trim().slice(0, 80) : undefined,
          date: body.date !== undefined ? body.date : undefined,
          itemIds: body.itemIds !== undefined ? JSON.stringify(nextItemIds) : undefined,
          layoutJson,
          photo: nextPhoto,
          note: body.note !== undefined ? body.note.trim().slice(0, 300) : undefined,
          favorite: body.favorite !== undefined ? body.favorite : undefined,
        },
      });
      if (body.favorite && !existing.favorite) await learn(tx,'收藏',nextItemIds,existing.date || localDate());
      if (nextPhoto !== existing.photo) await removeUnusedPhoto(tx, existing.photo);
      return null;
    });
    if (status) return c.json({ error: status === 404 ? 'missing' : 'invalid' }, status);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/outfits/:id', async (c) => {
    const id = c.req.param('id');
    const removed = await db.$transaction(async (tx) => {
      const outfit = await tx.outfit.findUnique({ where: { id }, select: { photo: true } });
      if (!outfit) return false;
      await tx.outfit.delete({ where: { id } });
      await removeUnusedPhoto(tx, outfit.photo);
      await tx.memberState.updateMany({ where: { memberId: currentMemberId(), activeOutfitId: id }, data: { activeOutfitId: null } });
      return true;
    });
    if (!removed) return c.json({ error: 'missing' }, 404);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/outfits/:id/favorite', async (c) => {
    const outfit = await db.outfit.findUnique({ where: { id: c.req.param('id') } });
    if (!outfit) return c.json({ error: 'missing' }, 404);
    await db.$transaction(async tx => {
      await tx.outfit.update({ where: { id: outfit.id }, data: { favorite: !outfit.favorite } });
      if (!outfit.favorite) await learn(tx,'收藏',readJson(outfit.itemIds,[]),outfit.date || localDate());
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/outfits/:id/apply', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json().catch(() => ({}));
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    const date = body.date === undefined ? localDate() : body.date;
    if (!isLocalDate(date)) return c.json({ error: 'invalid' }, 400);
    const result = await db.$transaction(async (tx) => {
      const outfit = await tx.outfit.findUnique({ where: { id } });
      if (!outfit) return 404;
      const plan = await adoptPlan(tx, { date, title: outfit.name, source: 'outfit', itemIds: readJson<string[]>(outfit.itemIds, []) });
      if (!plan) return 400;
      await tx.memberState.update({ where: { memberId: currentMemberId() }, data: { activeOutfitId: id } });
      return plan;
    });
    if (result === 404) return c.json({ error: 'missing' }, 404);
    if (result === 400) return c.json({ error: 'invalid' }, 400);
    return c.json({ snapshot: await readSnapshot(db), ...result });
  });

  app.post('/api/wardrobe/drafts', async (c) => {
    const body = await c.req.json();
    if (body?.taobao !== undefined) {
      const { text, products, useModel } = body.taobao ?? {};
      const rows = taobaoProducts(products);
      const validText = typeof text === 'string' && Boolean(text.trim()) && text.length <= MAX_TAOBAO_TEXT && products === undefined;
      const validProducts = text === undefined && Array.isArray(products) && rows.length > 0 && rows.length === products.length && rows.length <= MAX_TAOBAO_ROWS;
      if (!validText && !validProducts) return c.json({ error: 'invalid' }, 400);
      const profile = useModel === true ? await db.profile.findUniqueOrThrow({ where: { id: 'local' } }) : null;
      const config = profile?.modelBase ? { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName } : null;
      c.header('Cache-Control', 'private, no-store');
      return c.json(await importTaobao(validText ? text : rows, config));
    }
    if (typeof body?.text === 'string') return c.json({ drafts: draftsFromOrder(body.text) });
    const image = body?.image;
    if (!photoData(image)) return c.json({ error: 'invalid' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ drafts: [blankDraft()], manual: true });
    try {
      const draft = await recognizeClothing(
        { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName },
        image,
      );
      if (!draft) return c.json({ error: 'unreadable' }, 422);
      return c.json({ drafts: [draft], manual: false });
    } catch {
      return c.json({ drafts: [blankDraft()], manual: true });
    }
  });

  app.get('/api/wardrobe/suggestion', async (c) => {
    const [state, session, items, profile] = await Promise.all([
      db.memberState.findUniqueOrThrow({ where: { memberId: currentMemberId() } }),
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
      db.wardrobeItem.findMany({ where: { status: { not: 'archived' } }, select: { id: true, name: true, category: true, color: true, season: true, occasion: true, wears: true, status: true } }),
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
    ]);
    const config = profile.modelBase ? { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName } : null;
    const rawCount = Number(c.req.query('count'));
    const count = Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= 6 ? rawCount : 3;
    const anchorItemId = c.req.query('anchorItemId')?.trim() || undefined;
    const excludeItemIds = (c.req.queries('excludeItemIds') ?? []).flatMap(v => v.split(',')).map(v => v.trim()).filter(Boolean);
    const prompt = c.req.query('prompt')?.trim().slice(0, 200) || '';
    const occasion = c.req.query('occasion')?.trim().slice(0, 40) ?? await todayOccasion();
    c.header('Cache-Control', 'private, no-store');
    return c.json(await suggestOutfit(
      config,
      items,
      state.suggestionIndex,
      session.weatherOn,
      session.weatherLabel,
      c.req.queries('avoid') ?? [],
      { anchorItemId, excludeItemIds, prompt, occasion, count },
    ));
  });

  app.post('/api/wardrobe/suggestions', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    if (body.anchorItemId !== undefined && body.anchorItemId !== null && typeof body.anchorItemId !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.prompt !== undefined && typeof body.prompt !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.occasion !== undefined && typeof body.occasion !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.excludeItemIds !== undefined && (!Array.isArray(body.excludeItemIds) || body.excludeItemIds.some((id: unknown) => typeof id !== 'string'))) {
      return c.json({ error: 'invalid' }, 400);
    }
    if (body.avoidSets !== undefined && (!Array.isArray(body.avoidSets) || body.avoidSets.some((set: unknown) => !Array.isArray(set) || set.some((id: unknown) => typeof id !== 'string')))) {
      return c.json({ error: 'invalid' }, 400);
    }
    const [state, session, items, profile] = await Promise.all([
      db.memberState.findUniqueOrThrow({ where: { memberId: currentMemberId() } }),
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
      db.wardrobeItem.findMany({ where: { status: { not: 'archived' } }, select: { id: true, name: true, category: true, color: true, season: true, occasion: true, wears: true, status: true } }),
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
    ]);
    const weatherLabel = typeof body.weatherLabel === 'string' ? body.weatherLabel.trim().slice(0, 80)
      : session.weatherOn ? session.weatherLabel : '';
    const config = profile.modelBase ? { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName } : null;
    const rawCount = Number(body.count);
    const count = Number.isInteger(rawCount) && rawCount >= 1 && rawCount <= 6 ? rawCount : 3;
    const rawIndex = Number(body.index);
    const index = Number.isInteger(rawIndex) && rawIndex >= 0 ? rawIndex : state.suggestionIndex;
    c.header('Cache-Control', 'private, no-store');
    const occasion = typeof body.occasion === 'string' ? body.occasion.trim().slice(0,40) : await todayOccasion();
    const result = await suggestOutfits(config, items, {
      index,
      weatherOn: Boolean(weatherLabel),
      weatherLabel,
      count,
      anchorItemId: typeof body.anchorItemId === 'string' && body.anchorItemId.trim() ? body.anchorItemId.trim() : undefined,
      excludeItemIds: readItemIds(body.excludeItemIds),
      prompt: typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 200) : '',
      occasion,
      avoidSets: Array.isArray(body.avoidSets) ? body.avoidSets.slice(0, 12) : [],
    });
    const signals = await db.styleSignal.findMany({where:{memberId:currentMemberId(),occasion}});
    return c.json({...result,options:rank(result.options,signals,occasion)});
  });

  app.post('/api/wardrobe/advise', async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return c.json({ error: 'invalid' }, 400);
    const itemIds = readItemIds(body.itemIds);
    if (itemIds.length === 0) return c.json({ error: 'empty' }, 400);
    if (body.prompt !== undefined && typeof body.prompt !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.occasion !== undefined && typeof body.occasion !== 'string') return c.json({ error: 'invalid' }, 400);
    if (body.excludeItemIds !== undefined && (!Array.isArray(body.excludeItemIds) || body.excludeItemIds.some((id: unknown) => typeof id !== 'string'))) {
      return c.json({ error: 'invalid' }, 400);
    }
    const [session, items, profile] = await Promise.all([
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
      db.wardrobeItem.findMany({ where: { status: { not: 'archived' } }, select: { id: true, name: true, category: true, color: true, season: true, occasion: true, wears: true, status: true } }),
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
    ]);
    const excludeItemIds = readItemIds(body.excludeItemIds);
    if (!resolveAdviceLook(items, itemIds, excludeItemIds)) return c.json({ error: 'invalid' }, 400);
    const weatherLabel = typeof body.weatherLabel === 'string' ? body.weatherLabel.trim().slice(0, 80)
      : session.weatherOn ? session.weatherLabel : '';
    const config = profile.modelBase ? { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName } : null;
    c.header('Cache-Control', 'private, no-store');
    return c.json(await adviseOutfit(config, items, itemIds, {
      weatherOn: Boolean(weatherLabel),
      weatherLabel,
      occasion: typeof body.occasion === 'string' ? body.occasion.trim().slice(0, 40) : '',
      prompt: typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 200) : '',
      excludeItemIds,
      anchorItemId: typeof body.anchorItemId === 'string' && body.anchorItemId.trim() ? body.anchorItemId.trim() : undefined,
    }));
  });

  app.post('/api/wardrobe/suggestion/refresh', async (c) => {
    await db.memberState.update({
      where: { memberId: currentMemberId() },
      data: { suggestionIndex: { increment: 1 } },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/wardrobe/suggestion/adopt', async (c) => {
    const body = await c.req.json();
    const itemIds = readItemIds(body?.itemIds);
    if (itemIds.length === 0) return c.json({ error: 'empty' }, 400);
    const date = body.date === undefined ? localDate() : body.date;
    if (!isLocalDate(date)) return c.json({ error: 'invalid' }, 400);
    const result = await db.$transaction(tx => adoptPlan(tx, {
      itemIds, date, source: 'suggestion',
      title: typeof body.title === 'string' ? body.title.trim().slice(0, 100) : '推荐穿搭',
    }));
    if (!result) return c.json({ error: 'invalid' }, 400);
    return c.json({ snapshot: await readSnapshot(db), ...result });
  });

  app.post('/api/session/weather', async (c) => {
    await db.$transaction(async (tx) => {
      const session = await tx.sessionState.findUniqueOrThrow({ where: { id: 'local' } });
      await tx.sessionState.update({ where: { id: 'local' }, data: {
        weatherOn: !session.weatherOn && Boolean(session.weatherLabel && session.weatherLabel !== '天气未知'),
      } });
      await tx.memberState.update({ where: { memberId: currentMemberId() }, data: { suggestionIndex: 0 } });
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/session/tips', async (c) => {
    const body = await c.req.json();
    const memberId = currentMemberId();
    const state = await db.memberState.findUniqueOrThrow({ where: { memberId } });
    const tips = readJson<string[]>(state.adoptedTips, []);
    if (body.id && !tips.includes(body.id)) tips.push(String(body.id));
    await db.memberState.update({ where: { memberId }, data: { adoptedTips: JSON.stringify(tips) } });
    return c.json({ snapshot: await readSnapshot(db) });
  });
}
