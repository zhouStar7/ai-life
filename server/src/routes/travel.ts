import { readWeather, weatherCredentials } from '../adapters/weather.js';
import { tripDays, travelLooks } from '../tripPlan.js';
import { closetHasIds, adoptPlan } from '../wardrobeRecords.js';
import { isMonth } from '../../../shared/spending.js';
import { tripLooksByDate, inferTripDates, tripDateLabel, tripStatus } from '../../../shared/trips.js';
import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { complete } from '../adapters/model.js';
import { draftFromModel, ITINERARY_MODEL_PROMPT, parseItinerary, type ItineraryDraft } from '../adapters/itinerary.js';
import { readJson, uid } from '../ids.js';
import { readSnapshot } from '../snapshot.js';
import { localDate } from '../localDate.js';
import { centsToYuan, yuanToCents } from '../money.js';
import { randomUUID, createHash } from 'node:crypto';
import { destinationOf, mealReason, pickTravelOutfit, suggestTripMeal } from '../tripPlan.js';
import { parseTripDates } from '../tripDates.js';
import { currentMemberId, LOCAL_MEMBER_ID } from '../requestContext.js';

function packingItems(lines: string[]) {
  return lines.map((text) => ({ id: uid('p'), text, done: false }));
}

function importId(key: string) {
  return `trip-${createHash('sha256').update(key).digest('hex')}`;
}

function scopedImportId(key: string) {
  const memberId = currentMemberId();
  return memberId === LOCAL_MEMBER_ID ? key : importId(JSON.stringify([memberId, key]));
}

async function previewTrip(db: PrismaClient, draft: ItineraryDraft, text: string, source: 'rules' | 'model') {
  const key = importId(text.normalize('NFKC').replace(/\s+/g, ' ').trim());
  const existingTrip = await db.trip.findUnique({ where: { id: scopedImportId(key) }, select: { id: true, title: true } });
  return { draft: { ...draft, status: tripStatus(draft, localDate()), source, importId: key, existingTrip } };
}

export function registerTravel(app: Hono, db: PrismaClient) {
  const previews = new Map<string, {
    owner: string; tripId: string; city: string; startDate: string; endDate: string;
    manualRevision: string; days: ReturnType<typeof travelLooks>; expires: number; revision: string;
  }>();
  const revision = (trip: { destination: string; startDate: string | null; endDate: string | null }) =>
    JSON.stringify([trip.destination, trip.startDate, trip.endDate]);

  app.post('/api/trips/outfit-preview', async c => {
    const { tripId, city, startDate, endDate } = await c.req.json();
    const dates = tripDays(startDate, endDate);
    if (!dates.length || typeof tripId !== 'string' || typeof city !== 'string' || !city.trim() || city.length > 60)
      return c.json({ error: 'invalid' }, 400);
    const trip = await db.trip.findUnique({ where: { id: tripId } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const report = await readWeather(undefined, city.trim(), weatherCredentials(profile));
    const items = await db.wardrobeItem.findMany({ where: { status: { not: 'archived' } } });
    const manual = tripLooksByDate(await db.outfitPlan.findMany({
      where: { tripId, source: { not: 'travel-daily' } },
    }), startDate, endDate);
    const byDate = new Map(manual.map(plan => [plan.date, plan]));
    const days = travelLooks(dates, city.trim(), report.daily, items, trip.title + trip.timeline).map(day => {
      const plan = byDate.get(day.date);
      if (!plan) return day;
      return { ...day, title: plan.title, itemIds: readJson<string[]>(plan.itemIds, []),
        source: plan.source };
    });
    const token = randomUUID();
    for (const [key, value] of previews) if (value.expires < Date.now()) previews.delete(key);
    if (previews.size >= 100) previews.delete(previews.keys().next().value!);
    previews.set(token, { owner: currentMemberId(), tripId, city: city.trim(), startDate, endDate,
      manualRevision: JSON.stringify(manual), days, expires: Date.now() + 600000, revision: revision(trip) });
    return c.json({ token, days });
  });

  app.post('/api/trips/:id/outfits', async c => {
    const { token } = await c.req.json();
    const preview = previews.get(token);
    const id = c.req.param('id');
    if (!preview || preview.owner !== currentMemberId() || preview.tripId !== id || preview.expires < Date.now())
      return c.json({ error: 'refresh' }, 409);
    const { city, startDate, endDate, days } = preview;
    const saved = await db.$transaction(async tx => {
      const trip = await tx.trip.findUnique({ where: { id } });
      const manual = tripLooksByDate(await tx.outfitPlan.findMany({
        where: { tripId: id, source: { not: 'travel-daily' } },
      }), startDate, endDate);
      if (JSON.stringify(manual) !== preview.manualRevision) return false;
      const protectedDates = new Set(manual.map(plan => plan.date));
      const generated = days.filter(day => !protectedDates.has(day.date));
      const ids = [...new Set(generated.flatMap(day => day.itemIds))];
      if (!trip || revision(trip) !== preview.revision || (!ids.length && !manual.length) || (ids.length && !await closetHasIds(tx, ids))) return false;
      const dates = { startDate, endDate };
      await tx.trip.update({ where: { id }, data: { ...dates, destination: city,
        dateLabel: tripDateLabel(dates), status: tripStatus(dates, localDate()) } });
      // Manual choices belong to the user, but the forecast belongs to the current itinerary.
      const weatherByDate = new Map(days.map(day => [day.date, day.weatherSummary]));
      for (const plan of manual) {
        const weatherSummary = weatherByDate.get(plan.date);
        if (weatherSummary !== undefined && weatherSummary !== plan.weatherSummary) {
          await tx.outfitPlan.update({ where: { id: plan.id }, data: { weatherSummary } });
        }
      }
      const old = await tx.outfitPlan.findMany({ where: { tripId: id, source: 'travel-daily' } });
      const keep = new Set<string>();
      for (const day of generated) {
        if (!day.itemIds.length) continue;
        const prior = old.find(row => row.date === day.date);
        const data = { ...day, itemIds: JSON.stringify(day.itemIds) };
        if (prior) {
          keep.add(prior.id);
          if (prior.itemIds !== data.itemIds || prior.weatherSummary !== data.weatherSummary || prior.title !== data.title)
            await tx.outfitPlan.update({ where: { id: prior.id }, data });
        } else await tx.outfitPlan.create({ data: { ...data, id: uid('plan'), tripId: id, source: 'travel-daily', memberId: currentMemberId() } });
      }
      const removed = old.filter(row => !keep.has(row.id)).map(row => row.id);
      if (removed.length) await tx.outfitPlan.deleteMany({ where: { id: { in: removed } } });
      return true;
    });
    if (!saved) return c.json({ error: 'refresh' }, 409);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/parse', async (c) => {
    const body = await c.req.json();
    const text = String(body.text ?? '');
    const ruled = parseItinerary(text);
    if (ruled) return c.json(await previewTrip(db, ruled, text, 'rules'));
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ error: 'unreadable' }, 422);
    try {
      const content = await complete(
        { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName },
        [
          { role: 'system', content: ITINERARY_MODEL_PROMPT },
          { role: 'user', content: text },
        ],
      );
      const drafted = draftFromModel(content);
      if (!drafted) return c.json({ error: 'unreadable' }, 422);
      return c.json(await previewTrip(db, drafted, text, 'model'));
    } catch {
      return c.json({ error: 'unreadable' }, 422);
    }
  });

  app.post('/api/trips/import', async (c) => {
    const body = await c.req.json();
    const draft = body.draft as ItineraryDraft | undefined;
    if (!draft || typeof draft.title !== 'string' || !draft.title.trim() || !Array.isArray(draft.timeline) || !draft.timeline.length
      || !draft.timeline.every(node => node && [node.time, node.title, node.detail].every(value => typeof value === 'string' && value.trim()))
      || !Array.isArray(draft.tickets) || !draft.tickets.every(ticket => ticket && typeof ticket.label === 'string' && typeof ticket.status === 'string')
      || !Array.isArray(draft.packing) || !draft.packing.every(text => typeof text === 'string')) return c.json({ error: 'invalid' }, 400);
    const today = localDate();
    const dateLabel = typeof draft.dateLabel === 'string' ? draft.dateLabel.trim() : '';
    const provided = parseTripDates(draft.startDate, draft.endDate);
    if (!provided) return c.json({ error: 'invalid_date' }, 400);
    const dates = provided.startDate ? provided : inferTripDates(dateLabel, draft.timeline.map(node => node.time), today);
    const key = typeof body.draft.importId === 'string' && /^trip-[a-f0-9]{64}$/.test(body.draft.importId)
      ? body.draft.importId : importId(JSON.stringify([draft.dateLabel, draft.tickets, draft.timeline]));
    const id = scopedImportId(key);
    const memberId = currentMemberId();
    const duplicate = await db.$transaction(async tx => {
      const exists = await tx.trip.findUnique({ where: { id }, select: { id: true } });
      if (!exists) await tx.trip.create({ data: {
        id, title: draft.title.trim(), status: tripStatus(dates, today), transport: draft.transport || '其他',
        dateLabel: dateLabel || tripDateLabel(dates), ...dates,
        tickets: JSON.stringify(draft.tickets), timeline: JSON.stringify(draft.timeline), packing: JSON.stringify(packingItems(draft.packing.map(text => text.trim()).filter(Boolean))),
      } });
      await tx.memberState.update({ where: { memberId }, data: { activeTripId: id } });
      return Boolean(exists);
    });
    return c.json({ snapshot: await readSnapshot(db), duplicate });
  });

  app.post('/api/trips/:id/chain', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    const session = await db.sessionState.findUniqueOrThrow({ where: { id: 'local' } });
    const items = await db.wardrobeItem.findMany({ where: { status: { not: 'archived' } } });
    const timeline = readJson<{ detail: string }[]>(trip.timeline, []);
    const destination = trip.destination || destinationOf(trip.title, timeline.map((node) => node.detail));
    const outfit = pickTravelOutfit(items, destination, session.weatherLabel, session.weatherOn);
    const packing = readJson<{ text: string }[]>(trip.packing, []).map((item) => item.text);
    const confirmation = prepKey(trip.id, trip.startDate || localDate(), outfit.itemIds, packing);
    const scene = { name: '离家', via: session.haConnected ? 'home-assistant' : 'local' };
    const date = localDate();
    const meals = await db.meal.findMany({ where: { date } });
    const recipes = await db.recipe.findMany();
    const meal = suggestTripMeal(recipes.map((recipe) => ({
      slot: recipe.slot,
      name: recipe.name,
      kcal: recipe.kcal,
      protein: recipe.protein,
      carb: recipe.carb,
      fat: recipe.fat,
    })), meals.map((item) => item.name));
    const month = c.req.query('month');
    if (month !== undefined && !isMonth(month)) return c.json({ error: 'invalid' }, 400);
    const snapshot = await readSnapshot(db, month);
    if (!snapshot.budgets) return c.json({ error: 'module_disabled' }, 409);
    const tripSpend = await db.expense.aggregate({ where: { tripId: trip.id, tag: '行' }, _sum: { amountCents: true } });
    return c.json({
      snapshot,
      chain: {
        trip: { id: trip.id, title: trip.title },
        outfit, packing, confirmation,
        scene,
        meal: { ...meal, reason: mealReason(meal, destination) },
        budget: {
          month: snapshot.spending.month,
          spent: snapshot.spending.byTag.行,
          budget: snapshot.budgets.行,
          remain: Math.round((snapshot.budgets.行 - snapshot.spending.byTag.行) * 100) / 100,
          trip: centsToYuan(tripSpend._sum.amountCents ?? 0n),
        },
      },
    });
  });

  app.post('/api/trips/:id/meal', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    const body = await c.req.json().catch(() => ({} as { name?: unknown }));
    const recipes = await db.recipe.findMany();
    const date = localDate();
    const meals = await db.meal.findMany({ where: { date } });
    const suggested = suggestTripMeal(recipes.map((recipe) => ({
      slot: recipe.slot,
      name: recipe.name,
      kcal: recipe.kcal,
      protein: recipe.protein,
      carb: recipe.carb,
      fat: recipe.fat,
    })), meals.map((item) => item.name));
    const recipe = recipes.find((item) => item.name === (typeof body.name === 'string' ? body.name.trim() : ''))
      ?? recipes.find((item) => item.name === suggested.name);
    if (!recipe) return c.json({ error: 'missing' }, 404);
    const exists = await db.meal.findFirst({ where: { name: recipe.name, date } });
    if (!exists) {
      await db.meal.create({
        data: {
          id: uid('m'),
          slot: recipe.slot,
          name: recipe.name,
          time: '12:30',
          date,
          kcal: recipe.kcal,
          protein: recipe.protein,
          carb: recipe.carb,
          fat: recipe.fat,
        },
      });
    }
    return c.json({ snapshot: await readSnapshot(db), meal: { name: recipe.name, slot: recipe.slot } });
  });

  app.post('/api/trips', async (c) => {
    const body = await c.req.json();
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title) return c.json({ error: 'invalid' }, 400);
    const today = localDate();
    const dateLabel = typeof body.dateLabel === 'string' ? body.dateLabel.trim() : '';
    const provided = parseTripDates(body.startDate, body.endDate);
    if (!provided) return c.json({ error: 'invalid_date' }, 400);
    const dates = provided.startDate ? provided : inferTripDates(dateLabel, [], today);
    const id = uid('trip');
    const memberId = currentMemberId();
    await db.$transaction(async tx => {
      await tx.trip.create({ data: {
        id,
        title,
        status: tripStatus(dates, today),
        transport: body.transport || '高铁',
        dateLabel: dateLabel || tripDateLabel(dates),
        ...dates,
        tickets: '[]',
        timeline: JSON.stringify([{ time: dates.startDate || '待定', title: '出发', detail: dates.startDate ? '时间待确认' : '时间补上之后会出现在这里' }]),
        packing: JSON.stringify(packingItems(['身份证', '充电器', '换洗衣物'])),
        prepAdopted: false,
      } });
      await tx.memberState.update({ where: { memberId }, data: { activeTripId: id } });
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.delete('/api/trips/:id', async (c) => {
    const id = c.req.param('id');
    const memberId = currentMemberId();
    const removed = await db.$transaction(async tx => {
      const { count } = await tx.trip.deleteMany({ where: { id } });
      if (!count) return false;
      await tx.outfitPlan.deleteMany({ where: { tripId: id, source: 'travel-daily' } });
      const state = await tx.memberState.findUniqueOrThrow({ where: { memberId } });
      if (state.activeTripId === id) {
        const remaining = await tx.trip.findFirst();
        await tx.memberState.update({ where: { memberId }, data: { activeTripId: remaining?.id ?? '' } });
      }
      return true;
    });
    if (!removed) return c.json({ error: 'missing' }, 404);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/select', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') }, select: { id: true } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    await db.memberState.update({ where: { memberId: currentMemberId() }, data: { activeTripId: trip.id } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/packing', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    const body = await c.req.json().catch(() => ({} as { text?: unknown }));
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) return c.json({ error: 'invalid' }, 400);
    const packing = readJson<{ id: string; text: string; done: boolean }[]>(trip.packing, []);
    if (!packing.some((item) => item.text === text)) packing.push({ id: uid('p'), text, done: false });
    await db.trip.update({ where: { id: trip.id }, data: { packing: JSON.stringify(packing) } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.patch('/api/trips/:id/packing/:packId', async c => {
    const body = await c.req.json();
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text) return c.json({ error: 'invalid' }, 400);
    const changed = await db.$transaction(async tx => {
      const trip = await tx.trip.findUnique({ where: { id: c.req.param('id') } });
      if (!trip) return false;
      const items = readJson<{ id: string; text: string; done: boolean }[]>(trip.packing, []);
      const item = items.find(item => item.id === c.req.param('packId'));
      if (!item) return false;
      item.text = text;
      await tx.trip.update({ where: { id: trip.id }, data: { packing: JSON.stringify(items) } });
      return true;
    });
    if (!changed) return c.json({ error: 'missing' }, 404);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/packing-templates', async (c) => {
    const body = await c.req.json().catch(() => ({} as { name?: unknown; tripId?: unknown }));
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const trip = typeof body.tripId === 'string' ? await db.trip.findUnique({ where: { id: body.tripId } }) : null;
    if (!name || !trip) return c.json({ error: 'invalid' }, 400);
    const packing = readJson<{ text: string }[]>(trip.packing, []);
    const items = [...new Set(packing.map((item) => item.text).filter(Boolean))];
    if (items.length === 0) return c.json({ error: 'invalid' }, 400);
    await db.packingTemplate.create({ data: { id: uid('pack'), name, items: JSON.stringify(items) } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/packing-template', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    const body = await c.req.json().catch(() => ({} as { templateId?: unknown }));
    const template = typeof body.templateId === 'string'
      ? await db.packingTemplate.findUnique({ where: { id: body.templateId } })
      : null;
    if (!trip || !template) return c.json({ error: 'missing' }, 404);
    const packing = readJson<{ id: string; text: string; done: boolean }[]>(trip.packing, []);
    const owned = new Set(packing.map((item) => item.text));
    for (const text of readJson<string[]>(template.items, [])) {
      if (!owned.has(text)) packing.push({ id: uid('p'), text, done: false });
    }
    await db.trip.update({ where: { id: trip.id }, data: { packing: JSON.stringify(packing) } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/expenses', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    const body = await c.req.json().catch(() => ({} as { amount?: unknown; merchant?: unknown; kind?: unknown }));
    const amountCents = yuanToCents(body.amount);
    const kind = body.kind === '食宿' ? '食宿' : body.kind === '票务' ? '票务' : '';
    const merchant = typeof body.merchant === 'string' ? body.merchant.trim() : '';
    if (!kind || !merchant || !amountCents) return c.json({ error: 'invalid' }, 400);
    await db.expense.create({
      data: {
        id: uid('e'),
        tag: '行',
        amountCents,
        date: localDate(),
        merchant,
        note: kind,
        tripId: trip.id,
      },
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/packing/:itemId', async (c) => {
    const trip = await db.trip.findUniqueOrThrow({ where: { id: c.req.param('id') } });
    const packing = readJson<{ id: string; text: string; done: boolean }[]>(trip.packing, []);
    const next = packing.map((item) => (item.id === c.req.param('itemId') ? { ...item, done: !item.done } : item));
    await db.trip.update({ where: { id: trip.id }, data: { packing: JSON.stringify(next) } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/trips/:id/adopt-prep', async (c) => {
    const trip = await db.trip.findUnique({ where: { id: c.req.param('id') } });
    if (!trip) return c.json({ error: 'missing' }, 404);
    if (trip.prepAdopted) return c.json({ snapshot: await readSnapshot(db) });
    const body = await c.req.json().catch(() => ({}));
    const session = await db.sessionState.findUniqueOrThrow({ where: { id: 'local' } });
    const timeline = readJson<{ detail: string }[]>(trip.timeline, []);
    const destination = trip.destination || destinationOf(trip.title, timeline.map((node) => node.detail));
    const outfit = pickTravelOutfit(await db.wardrobeItem.findMany({ where: { status: { not: 'archived' } } }), destination, session.weatherLabel, session.weatherOn);
    const packing = readJson<{ text: string }[]>(trip.packing, []).map((item) => item.text);
    if (body.confirmation !== prepKey(trip.id, trip.startDate || localDate(), outfit.itemIds, packing)) return c.json({ error: '请重新预览准备包' }, 409);
    await db.$transaction(async (tx) => {
      const claimed = await tx.trip.updateMany({ where: { id: trip.id, prepAdopted: false }, data: { prepAdopted: true } });
      if (!claimed.count) return;
      if (outfit.itemIds.length) {
        const plan = await adoptPlan(tx, {
          itemIds: outfit.itemIds, title: outfit.title, tripId: trip.id, date: trip.startDate || localDate(), source: 'travel',
        });
        if (!plan) throw new Error('出行单品已变更，请重新预览准备包');
      }
      const memberId = currentMemberId();
      const current = await tx.memberState.findUniqueOrThrow({ where: { memberId } });
      const tips = new Set(readJson<string[]>(current.adoptedTips, []));
      tips.add('prep');
      await tx.memberState.update({ where: { memberId }, data: { adoptedTips: JSON.stringify([...tips]) } });
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });
}

function prepKey(id: string, date: string, outfit: string[], packing: string[]) {
  return createHash('sha256').update(JSON.stringify([id, date, outfit, packing])).digest('hex');
}
