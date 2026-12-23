import { learn } from '../styleLearning.js';
import { readLayers } from '../../../shared/wardrobeLayout.js';
import type { PrismaClient } from '@prisma/client';
import type { Context, Hono } from 'hono';
import { readJson, uid } from '../ids.js';
import { isLocalDate, localDate } from '../localDate.js';
import { mediaImage } from '../mediaStorage.js';
import { readPhoto, removeUnusedPhoto, storePhoto, wearPhotoUrl } from '../photos.js';
import { currentMemberId } from '../requestContext.js';
import { readSnapshot } from '../snapshot.js';
import { closetHasIds, listPlans, listWearLogs, recomputeWears } from '../wardrobeRecords.js';

function validFields(body: Record<string, unknown>, strings: string[]) {
  return body && typeof body === 'object' && !Array.isArray(body)
    && (body.date === undefined || isLocalDate(body.date))
    && strings.every(key => body[key] === undefined || typeof body[key] === 'string')
    && (body.itemIds === undefined || (Array.isArray(body.itemIds) && body.itemIds.every(id => typeof id === 'string' && id)));
}

async function respond(c: Context, db: PrismaClient, result: 400 | 404 | string) {
  if (result === 404) return c.json({ error: 'missing' }, 404);
  if (result === 400) return c.json({ error: 'invalid' }, 400);
  return c.json({ id: result, snapshot: await readSnapshot(db) });
}

export function registerWardrobeRecords(app: Hono, db: PrismaClient) {
  for (const resource of ['plans', 'wear-logs'] as const) {
    app.get(`/api/wardrobe/${resource}`, async c => {
      const date = c.req.query('date');
      if (date !== undefined && !isLocalDate(date)) return c.json({ error: 'invalid' }, 400);
      return c.json(resource === 'plans' ? await listPlans(db, date) : await listWearLogs(db, date));
    });
  }

  async function savePlan(c: Context) {
    const body = await c.req.json();
    if (!validFields(body, ['title', 'occasion', 'source', 'weatherSummary', 'layoutJson'])
      || (body.tripId != null && typeof body.tripId !== 'string')) return c.json({ error: 'invalid' }, 400);
    const id = c.req.param('id');
    const result = await db.$transaction(async tx => {
      const previous = id ? await tx.outfitPlan.findUnique({ where: { id } }) : null;
      if (id && !previous) return 404;
      const date = body.date ?? previous?.date;
      const retained = readJson<string[]>(previous?.itemIds ?? '[]', []);
      const ids = [...new Set<string>(body.itemIds ?? retained)];
      const layoutJson = body.layoutJson ?? (ids.length === retained.length ? previous?.layoutJson : undefined) ?? '[]';
      if (!readLayers(layoutJson, ids.length)) return 400;
      if (!date || !ids.length || !await closetHasIds(tx, ids, retained)) return 400;
      if (body.tripId != null && !await tx.trip.findUnique({ where: { id: body.tripId } })) return 400;
      const data = {
        date, itemIds: JSON.stringify(ids), title: body.title?.trim().slice(0, 100), occasion: body.occasion,
        weatherSummary: body.weatherSummary, source: body.source, tripId: body.tripId, layoutJson,
      };
      const original = previous ? retained : Array.isArray(body.originalIds) ? body.originalIds : [];
      const added = ids.filter(key => !original.includes(key));
      if (original.length && original.some((key:string)=>!ids.includes(key)) && added.length) {
        await learn(tx,'替换',added,date,body.occasion ?? previous?.occasion);
      } else if (!previous) await learn(tx,'采纳',ids,date,body.occasion);
      if (previous) return (await tx.outfitPlan.update({ where: { id }, data: previous.tripId && ['travel-daily', 'travel-edited', 'travel'].includes(previous.source)
        ? { ...data, source: 'travel-edited', tripId: previous.tripId } : data })).id;
      return (await tx.outfitPlan.create({ data: { id: uid('plan'), ...data } })).id;
    });
    return respond(c, db, result);
  }
  app.post('/api/wardrobe/plans', savePlan);
  app.patch('/api/wardrobe/plans/:id', savePlan);
  app.delete('/api/wardrobe/plans/:id', async c => {
    const id = c.req.param('id');
    const { count } = await db.outfitPlan.deleteMany({ where: { id } });
    return respond(c, db, count ? id : 404);
  });

  app.get('/api/wardrobe/wear-logs/:id/photo', async c => {
    const log = await db.wearLog.findUnique({ where: { id: c.req.param('id') } });
    const image = log && await readPhoto(db, log.photo);
    c.header('Cache-Control', 'private, no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    if (!image) return c.notFound();
    c.header('Content-Type', image.mime);
    return c.body(new Uint8Array(image.bytes));
  });

  async function saveLog(c: Context) {
    const body = await c.req.json();
    if (!validFields(body, ['photo', 'note', 'occasion'])
      || (body.confirmed !== undefined && typeof body.confirmed !== 'boolean')
      || (body.weatherSnapshot != null && typeof body.weatherSnapshot !== 'string')) return c.json({ error: 'invalid' }, 400);
    const id = c.req.param('id');
    const result = await db.$transaction(async tx => {
      const previous = id ? await tx.wearLog.findUnique({ where: { id } }) : null;
      if (id && !previous) return 404;
      const date = body.date ?? previous?.date;
      const retained = readJson<string[]>(previous?.itemIds ?? '[]', []);
      const ids = [...new Set<string>(body.itemIds ?? retained)];
      if (!date || !await closetHasIds(tx, ids, retained)) return 400;
      let photo = previous?.photo ?? '';
      if (body.photo !== undefined && body.photo !== wearPhotoUrl(id ?? '', photo)) {
        if (body.photo && !mediaImage(body.photo)) return 400;
        photo = body.photo ? await storePhoto(body.photo, 'outfit-photo') : '';
      }
      if (!ids.length && !photo) return 400;
      const sameDayWeather = previous && previous.date === date ? previous.weatherSnapshot : null;
      const data = {
        date, itemIds: JSON.stringify(ids), photo, confirmed: body.confirmed, occasion: body.occasion,
        note: body.note?.trim().slice(0, 300), weatherSnapshot: date === localDate() ? body.weatherSnapshot ?? sameDayWeather : sameDayWeather,
      };
      const log = previous
        ? await tx.wearLog.update({ where: { id }, data })
        : await tx.wearLog.create({ data: { id: uid('wear'), ...data } });
      if (log.confirmed && (!previous?.confirmed || previous.itemIds !== log.itemIds))
        await learn(tx,'实穿',ids,date,log.occasion);
      if (previous && previous.photo !== photo) await removeUnusedPhoto(tx, previous.photo);
      await recomputeWears(tx, currentMemberId(), [...new Set([...retained, ...ids])]);
      return log.id;
    });
    return respond(c, db, result);
  }
  app.post('/api/wardrobe/wear-logs', saveLog);
  app.patch('/api/wardrobe/wear-logs/:id', saveLog);
  app.delete('/api/wardrobe/wear-logs/:id', async c => {
    const id = c.req.param('id');
    const result = await db.$transaction(async tx => {
      const log = await tx.wearLog.findUnique({ where: { id } });
      if (!log) return 404;
      await tx.wearLog.delete({ where: { id } });
      await removeUnusedPhoto(tx, log.photo);
      await recomputeWears(tx, currentMemberId(), readJson<string[]>(log.itemIds, []));
      return id;
    });
    return respond(c, db, result);
  });
}
