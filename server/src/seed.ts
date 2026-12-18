import type { Prisma, PrismaClient } from '@prisma/client';
import type { DataMode } from './databaseEnvironment.js';
import { migrateLegacyCategory } from '../../shared/wardrobe.js';
import { recomputeWears } from './wardrobeRecords.js';
import { localDate } from './localDate.js';
import { ensureMemberData } from './members.js';
import { inferTripDates } from '../../shared/trips.js';
import { SEED_ALERTS, SEED_DEVICES, SEED_EXPENSES, SEED_ITEMS, SEED_MEALS, SEED_OUTFITS, SEED_PANTRY, SEED_RECIPES, SEED_TRIPS } from './seedData.js';

function shiftDate(base: string, days: number) {
  const value = new Date(`${base}T12:00:00`);
  value.setDate(value.getDate() + days);
  return localDate(value);
}

async function isEmpty(db: Prisma.TransactionClient) {
  if (await db.profile.count()) return false;
  const counts = await Promise.all([
    db.sessionState.count(), db.nutritionTarget.count(), db.budget.count(), db.notice.count(),
    db.outfitPlan.count(), db.wearLog.count(), db.wardrobeProfile.count(), db.styleSignal.count(),
    db.wishlistItem.count(), db.calendarEntry.count(),
    db.wardrobeItem.count(), db.outfit.count(), db.meal.count(), db.recipe.count(),
    db.mealPlan.count(), db.pantryItem.count(), db.shoppingItem.count(),
    db.device.count(), db.alert.count(), db.trip.count(), db.expense.count(), db.packingTemplate.count(),
  ]);
  return counts.every((count) => count === 0);
}

export async function seedIfEmpty(db: PrismaClient, mode: DataMode = 'demo') {
  await db.$transaction(async (tx) => {
    const demo = mode === 'demo' && await isEmpty(tx);
    const local = { id: 'local' };
    await tx.profile.upsert({ where: local, create: { ...local, name: demo ? '星宇' : '' }, update: {} });
    await tx.sessionState.upsert({
      where: local,
      create: { ...local, weatherOn: demo, weatherLabel: demo ? '22°C 多云' : '' },
      update: {},
    });
    await ensureMemberData(tx, local.id, { demo });
    const members = await tx.member.findMany({ where: { id: { not: local.id } }, select: { id: true } });
    for (const { id } of members) await ensureMemberData(tx, id);
    if (demo) await seedDemoContent(tx);
    // M0 already captured some legacy counts. Rebuild only the derived counter, including for those rows.
    await tx.$executeRaw`UPDATE WardrobeItem SET legacyWears = wears WHERE legacyWears IS NULL`;
    for (const { id } of [local, ...members]) await recomputeWears(tx, id);
    const legacy = await tx.wardrobeItem.findMany({
      where: { category: { in: ['裙装', '鞋包'] } }, select: { id: true, category: true, name: true },
    });
    const groups = new Map<string, string[]>();
    for (const item of legacy) {
      const category = migrateLegacyCategory(item.category, item.name);
      if (category === item.category) continue;
      if (!groups.has(category)) groups.set(category, []);
      groups.get(category)!.push(item.id);
    }
    for (const [category, ids] of groups) {
      for (let start = 0; start < ids.length; start += 500) {
        await tx.wardrobeItem.updateMany({ where: { id: { in: ids.slice(start, start + 500) } }, data: { category } });
      }
    }
  });
}

async function seedDemoContent(db: Prisma.TransactionClient) {
  const today = localDate();
  await db.wardrobeItem.createMany({ data: SEED_ITEMS });
  await db.outfit.createMany({
    data: SEED_OUTFITS.map(({ offsetDays, ...outfit }) => ({
      ...outfit,
      date: shiftDate(today, offsetDays),
      itemIds: JSON.stringify(outfit.itemIds),
    })),
  });
  await db.meal.createMany({ data: SEED_MEALS });
  await db.recipe.createMany({
    data: SEED_RECIPES.map(({ ingredients, steps, tags, ...recipe }) => ({
      ...recipe,
      tags: JSON.stringify(tags),
      ingredientsJson: JSON.stringify(ingredients ?? []),
      stepsJson: JSON.stringify(steps ?? []),
    })),
  });
  await db.pantryItem.createMany({ data: SEED_PANTRY });
  await db.device.createMany({
    data: SEED_DEVICES.map((device) => ({
      ...device,
      paramLabel: device.paramLabel ?? null,
      paramValue: device.paramValue ?? null,
      offline: device.offline ?? false,
    })),
  });
  await db.alert.createMany({ data: SEED_ALERTS });
  await db.trip.createMany({
    data: SEED_TRIPS.map((trip) => ({
      ...trip,
      ...inferTripDates(trip.dateLabel, trip.timeline.map(({ time }) => time), '2026-09-01'),
      tickets: JSON.stringify(trip.tickets),
      timeline: JSON.stringify(trip.timeline),
      packing: JSON.stringify(trip.packing),
    })),
  });
  await db.expense.createMany({
    data: SEED_EXPENSES.map(({ amount, ...expense }) => ({ ...expense, amountCents: BigInt(amount) * 100n, tripId: 'tripId' in expense ? expense.tripId : '' })),
  });
}
