import type { PrismaClient } from '@prisma/client';
import { readJson, uid } from '../ids.js';
import { localDate } from '../localDate.js';
import type { ArrangeResult } from './planner.js';

export type StoredArrangement = {
  id: string;
  date: string;
  request: string;
  key: string;
  title: string;
  lines: string[];
  href: string;
  actions: unknown[];
  adopted: boolean;
  at: string;
};

const KEEP_PER_MEMBER = 60;

export async function recordArrangement(
  db: PrismaClient,
  memberId: string,
  request: string,
  plan: ArrangeResult,
): Promise<string> {
  const id = uid('plan');
  await db.arrangement.create({
    data: {
      id,
      memberId,
      date: localDate(),
      request: request.slice(0, 500),
      key: plan.key,
      title: plan.title,
      lines: JSON.stringify(plan.lines.slice(0, 8)),
      href: plan.href,
      actions: JSON.stringify(plan.actions),
    },
  });
  // 历史只保留最近 60 条，避免本地 SQLite 无限增长。
  const stale = await db.arrangement.findMany({
    where: { memberId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: KEEP_PER_MEMBER,
    select: { id: true },
  });
  if (stale.length > 0) {
    await db.arrangement.deleteMany({ where: { memberId, id: { in: stale.map((row) => row.id) } } });
  }
  return id;
}

export async function listArrangements(db: PrismaClient, memberId: string, limit: number): Promise<StoredArrangement[]> {
  const rows = await db.arrangement.findMany({
    where: { memberId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit,
  });
  return rows.map((row) => ({
    id: row.id,
    date: row.date,
    request: row.request,
    key: row.key,
    title: row.title,
    lines: readJson<string[]>(row.lines, []),
    href: row.href,
    actions: readJson<unknown[]>(row.actions, []),
    adopted: row.adopted,
    at: row.createdAt.toISOString(),
  }));
}

export async function markArrangementAdopted(db: PrismaClient, memberId: string, id: string | undefined) {
  if (!id) return;
  await db.arrangement.updateMany({ where: { id, memberId }, data: { adopted: true } });
}
