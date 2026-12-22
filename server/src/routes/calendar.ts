import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { uid } from '../ids.js';
import { isLocalDate, localDate } from '../localDate.js';
import { currentMemberId } from '../requestContext.js';
import { readSnapshot } from '../snapshot.js';
import { listPlans, listWearLogs } from '../wardrobeRecords.js';

export function registerCalendar(app: Hono, db: PrismaClient) {
  app.get('/api/calendar', async c => {
    const day = c.req.query('date');
    const month = c.req.query('month') ?? (day ?? localDate()).slice(0, 7);
    if (!isLocalDate(month + '-01') || (day !== undefined && (!isLocalDate(day) || !day.startsWith(month)))) {
      return c.json({ error: 'invalid' }, 400);
    }
    const first = day ?? month + '-01';
    const count = new Date(month + '-01T12:00:00');
    count.setMonth(count.getMonth() + 1, 0);
    const last = day ?? localDate(count);
    const date = { gte: first, lte: last };
    const [plans, logs, mealPlans, meals, entries, trips] = await Promise.all([
      listPlans(db, date), listWearLogs(db, date),
      db.mealPlan.findMany({ where: { date }, select: { id: true, date: true, slot: true, title: true, status: true } }),
      db.meal.findMany({ where: { date }, select: { id: true, date: true, slot: true, name: true, kcal: true } }),
      db.calendarEntry.findMany({ where: { date }, select: { date: true, occasion: true, note: true } }),
      db.trip.findMany({ where: { startDate: { lte: last }, OR: [{ endDate: { gte: first } }, { endDate: null }] },
        select: { id: true, title: true, transport: true, startDate: true, endDate: true } }),
    ]);
    const days = [];
    for (const cursor = new Date(first + 'T12:00:00'); localDate(cursor) <= last; cursor.setDate(cursor.getDate() + 1)) {
      const date = localDate(cursor);
      const matches = (row: { date: string }) => row.date === date;
      days.push({ date, outfitPlans: plans.filter(matches), wearLogs: logs.filter(matches),
        mealPlans: mealPlans.filter(matches), meals: meals.filter(matches), entry: entries.find(matches) ?? null,
        trips: trips.filter(t => t.startDate && t.startDate <= date && (t.endDate || t.startDate) >= date) });
      if (date === last) break;
    }
    return c.json({ month, days });
  });

  app.put('/api/calendar/entries/:date', async c => {
    const date = c.req.param('date');
    const body = await c.req.json().catch(() => null);
    if (!isLocalDate(date) || typeof body?.occasion !== 'string' || typeof body.note !== 'string'
      || body.occasion.length > 40 || body.note.length > 300) return c.json({ error: 'invalid' }, 400);
    const data = { occasion: body.occasion.trim(), note: body.note.trim() };
    const memberId = currentMemberId();
    await db.calendarEntry.upsert({ where: { memberId_date: { memberId, date } },
      create: { id: uid('calendar'), memberId, date, ...data }, update: data });
    return c.json({ snapshot: await readSnapshot(db) });
  });
}
