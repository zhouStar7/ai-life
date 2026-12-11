import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import { shiftWeek, shiftYear, spendingSettlement, weekRange } from '../../shared/spending.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-settlement-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const db = new PrismaClient();
await seedIfEmpty(db, 'personal');
const app = createApp(db);

after(async () => {
  await db.$disconnect();
});

async function apiJson(pathname: string, init?: RequestInit) {
  const res = await app.request(pathname, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: await res.json() };
}

test('M6 weekRange handles cross-month, cross-year, Monday and Sunday boundaries accurately', () => {
  // 2026-12-06 is Sunday; its week is 2026-11-30 (Mon) ~ 2026-12-06 (Sun)
  const w1 = weekRange('2026-12-06');
  assert.equal(w1.start, '2026-11-30');
  assert.equal(w1.end, '2026-12-06');
  assert.equal(w1.prevStart, '2026-11-23');
  assert.equal(w1.prevEnd, '2026-11-29');
  assert.equal(w1.dates.length, 7);

  // Monday boundary
  const wMon = weekRange('2026-11-30');
  assert.equal(wMon.start, '2026-11-30');
  assert.equal(wMon.end, '2026-12-06');

  // Cross-year week: 2027-01-01 (Fri) -> 2026-12-28 (Mon) ~ 2027-01-03 (Sun)
  const wYear = weekRange('2027-01-01');
  assert.equal(wYear.start, '2026-12-28');
  assert.equal(wYear.end, '2027-01-03');

  assert.equal(shiftWeek('2026-12-06', -1), '2026-11-29');
  assert.equal(shiftYear('2028-02-29', 1), '2029-02-28');
});

test('M6 spendingSettlement aggregates exact cents across week/month/year with subCategories and tag focus', () => {
  const rows = [
    { date: '2025-12-01', tag: '食', subCategory: '买菜食材', merchant: '盒马', amountCents: 100_00n },
    { date: '2026-11-25', tag: '食', subCategory: '外卖', merchant: '美团', amountCents: 50_00n },
    { date: '2026-11-30', tag: '食', subCategory: '买菜食材', merchant: '盒马', amountCents: 33_33n },
    { date: '2026-12-02', tag: '食', subCategory: '外卖', merchant: '美团', amountCents: 26_67n },
    { date: '2026-12-06', tag: '行', subCategory: '', merchant: '滴滴', amountCents: 40_00n },
  ];

  // Week 2026-11-30 ~ 2026-12-06: all tags total = 33.33 + 26.67 + 40.00 = 100.00; prev week = 50.00 -> +100%
  const wk = spendingSettlement(rows, { granularity: 'week', anchorDate: '2026-12-06' }, (r) => r.amountCents);
  assert.equal(wk.total, 100);
  assert.equal(wk.prevTotal, 50);
  assert.equal(wk.changePercent, 100);
  assert.equal(wk.byTag.食, 60);
  assert.equal(wk.byTag.行, 40);
  assert.equal(wk.buckets.length, 7);

  // Tag focused on 食 for the same week: 60 vs 50 -> +20%
  const wkFood = spendingSettlement(rows, { granularity: 'week', anchorDate: '2026-12-06', tag: '食' }, (r) => r.amountCents);
  assert.equal(wkFood.total, 60);
  assert.equal(wkFood.prevTotal, 50);
  assert.equal(wkFood.changePercent, 20);
  assert.equal(wkFood.bySubCategory.length, 2);
  assert.equal(wkFood.bySubCategory[0].name, '买菜食材');
  assert.equal(wkFood.bySubCategory[0].amount, 33.33);

  // Year 2026: total = 50 + 33.33 + 26.67 + 40 = 150 vs 2025 total = 100 -> +50%
  const yr = spendingSettlement(rows, { granularity: 'year', anchorDate: '2026-12-06' }, (r) => r.amountCents);
  assert.equal(yr.total, 150);
  assert.equal(yr.prevTotal, 100);
  assert.equal(yr.changePercent, 50);
  assert.equal(yr.buckets.length, 12);
  assert.equal(yr.peakBucket?.key, '2026-11');
});

test('M6 POST /api/meals atomically creates Meal + Expense and GET /api/spending/settlement validates params', async () => {
  const mealsBefore = await db.meal.count();
  const expBefore = await db.expense.count();

  // Bad expense amount must roll back / reject without creating meal.
  const bad = await apiJson('/api/meals', {
    method: 'POST',
    body: JSON.stringify({
      name: '无效账单餐',
      slot: '午餐',
      date: '2026-12-06',
      kcal: 500,
      expense: { amount: -10 },
    }),
  });
  assert.equal(bad.status, 400);
  assert.equal(await db.meal.count(), mealsBefore);

  // Valid meal + expense creates both in one transaction.
  const ok = await apiJson('/api/meals', {
    method: 'POST',
    body: JSON.stringify({
      name: '兰州牛肉面',
      slot: '午餐',
      date: '2026-12-06',
      kcal: 580,
      protein: 24,
      carb: 76,
      fat: 16,
      expense: { amount: 28.5, merchant: '马记永', subCategory: '堂食', note: '加牛肉' },
    }),
  });
  assert.equal(ok.status, 200);
  assert.equal(await db.meal.count(), mealsBefore + 1);
  assert.equal(await db.expense.count(), expBefore + 1);

  const createdExp = ok.body.snapshot.expenses.find((e: { merchant: string }) => e.merchant === '马记永');
  assert.ok(createdExp);
  assert.equal(createdExp.tag, '食');
  assert.equal(createdExp.subCategory, '堂食');
  assert.equal(createdExp.amount, 28.5);

  // Direct POST /api/expenses with subCategory
  const grocery = await apiJson('/api/expenses', {
    method: 'POST',
    body: JSON.stringify({
      tag: '食',
      subCategory: '买菜食材',
      amount: 64.2,
      date: '2026-12-05',
      merchant: '叮咚买菜',
      note: '买菜：番茄、鸡蛋',
    }),
  });
  assert.equal(grocery.status, 200);

  // Settlement API validation & results
  assert.equal((await apiJson('/api/spending/settlement?granularity=day&date=2026-12-06')).status, 400);
  assert.equal((await apiJson('/api/spending/settlement?granularity=week&date=2026-02-30')).status, 400);
  assert.equal((await apiJson('/api/spending/settlement?granularity=week&date=2026-12-06&tag=无效')).status, 400);

  const settle = await apiJson('/api/spending/settlement?granularity=week&date=2026-12-06&tag=%E9%A3%9F');
  assert.equal(settle.status, 200);
  assert.equal(settle.body.total, 92.7);
  assert.equal(settle.body.bySubCategory.length, 2);

  // Filtered GET /api/expenses with from/to/subCategory
  const filtered = await apiJson('/api/expenses?from=2026-12-01&to=2026-12-06&subCategory=%E4%B9%B0%E8%8F%9C%E9%A3%9F%E6%9D%90');
  assert.equal(filtered.status, 200);
  assert.equal(filtered.body.length, 1);
  assert.equal(filtered.body[0].merchant, '叮咚买菜');
});
