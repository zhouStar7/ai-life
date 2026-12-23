import { learn } from './styleLearning.js';
import type { Prisma } from '@prisma/client';
import { samePieces, wearCounts } from '../../shared/wardrobe.js';
import { readJson, uid } from './ids.js';
import { isLocalDate } from './localDate.js';
import { wearPhotoUrl } from './photos.js';
import { currentMemberId } from './requestContext.js';

type Tx = Prisma.TransactionClient;

export async function listPlans(tx: Tx, date?: string | Prisma.StringFilter) {
  const plans = await tx.outfitPlan.findMany({
    where: { memberId: currentMemberId(), date }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
  });
  return plans.map(({ memberId: _memberId, itemIds, ...plan }) => ({
    ...plan, itemIds: readJson<string[]>(itemIds, []),
  }));
}

export async function listWearLogs(tx: Tx, date?: string | Prisma.StringFilter) {
  const logs = await tx.wearLog.findMany({ where: { memberId: currentMemberId(), date }, orderBy: { date: 'desc' } });
  return logs.map(({ memberId: _memberId, itemIds, photo, ...log }) => ({
    ...log, itemIds: readJson<string[]>(itemIds, []), photo: wearPhotoUrl(log.id, photo),
  }));
}

export async function recomputeWears(tx: Tx, memberId: string, affectedItemIds?: string[]) {
  if (affectedItemIds?.length === 0) return;
  const logs = await tx.wearLog.findMany({
    where: { memberId, confirmed: true }, select: { date: true, itemIds: true, confirmed: true },
  });
  const counts = wearCounts(logs.map(log => ({ ...log, itemIds: readJson<string[]>(log.itemIds, []) })));
  const items = await tx.wardrobeItem.findMany({
    where: { memberId, id: affectedItemIds ? { in: affectedItemIds } : undefined }, select: { id: true, wears: true },
  });
  const changed = new Map<number, string[]>();
  for (const { id, wears } of items) {
    const next = counts.get(id) ?? 0;
    if (next === wears) continue;
    if (!changed.has(next)) changed.set(next, []);
    changed.get(next)!.push(id);
  }
  for (const [wears, ids] of changed) {
    for (let start = 0; start < ids.length; start += 500) {
      await tx.wardrobeItem.updateMany({ where: { memberId, id: { in: ids.slice(start, start + 500) } }, data: { wears } });
    }
  }
}

export async function closetHasIds(tx: Tx, ids: string[], retained: string[] = []) {
  const count = await tx.wardrobeItem.count({
    where: { memberId: currentMemberId(), id: { in: ids }, OR: [{ status: { not: 'archived' } }, { id: { in: retained } }] },
  });
  return count === ids.length;
}

export async function itemReferenced(tx: Tx, id: string) {
  const query = { where: { memberId: currentMemberId(), itemIds: { contains: id } }, select: { itemIds: true } };
  const rows = await Promise.all([tx.outfit.findMany(query), tx.outfitPlan.findMany(query), tx.wearLog.findMany(query)]);
  return rows.flat().some(row => readJson<string[]>(row.itemIds, []).includes(id));
}

// The plans themselves are the idempotency boundary. A deleted plan can be adopted again.
export async function adoptPlan(tx: Tx, input: {
  itemIds: string[]; date: string; source: string; title?: string; tripId?: string; weatherSummary?: string;
}) {
  const memberId = currentMemberId();
  const ids = [...new Set(input.itemIds)];
  if (!isLocalDate(input.date) || !ids.length || !await closetHasIds(tx, ids)) return null;
  const plans = await tx.outfitPlan.findMany({ where: { memberId, date: input.date, tripId: input.tripId ?? null } });
  const existing = plans.find(plan => samePieces(ids, readJson<string[]>(plan.itemIds, [])));
  if (existing) return { id: existing.id, adopted: false };
  const id = uid('plan');
  await tx.outfitPlan.create({ data: { ...input, id, memberId, itemIds: JSON.stringify(ids) } });
  await learn(tx,'采纳',ids,input.date);
  return { id, adopted: true };
}
