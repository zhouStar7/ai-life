import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import { buildShoppingDiff } from '../../shared/diet.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-shopping-'));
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

test('M5 buildShoppingDiff covers all inventory comparison branches and serving scaling', () => {
  const today = '2026-12-06';
  const recipes = [
    {
      id: 'r1',
      servings: 2,
      ingredients: [
        { name: '鸡胸肉', quantity: 200, unit: 'g' },         // scaled x2 -> 400g; no pantry -> need_buy 400g
        { name: '鲜牛奶', quantity: 250, unit: 'ml' },         // scaled x2 -> 500ml; expired pantry -> need_buy 500ml (not deducted!)
        { name: '鸡蛋', quantity: 2, unit: '个' },             // scaled x2 -> 4个; pantry 6个 -> in_stock
        { name: '番茄', quantity: 2, unit: '个' },             // scaled x2 -> 4个; pantry 1个 -> need_buy gap 3个
        { name: '土豆', quantity: 300, unit: 'g' },            // scaled x2 -> 600g; pantry 2个 (unit mismatch) -> need_confirm
        { name: '香菜', quantity: null, unit: '', note: '少许' }, // fuzzy + pantry 1把 -> need_confirm
        { name: '生抽', quantity: null, unit: '', note: '2勺' },  // status plenty -> in_stock
        { name: '蚝油', quantity: null, unit: '', note: '1勺' },  // status low -> need_confirm
        { name: '料酒', quantity: null, unit: '', note: '1勺' },  // status out -> need_buy
      ],
    },
  ];
  const plans = [
    { id: 'p1', recipeId: 'r1', plannedServings: 4, status: 'planned' }, // 2x scaling
    { id: 'p2', recipeId: 'r1', plannedServings: 2, status: 'cooked' },  // ignored
  ];
  const pantry = [
    { id: 'i1', name: '鲜牛奶', trackingMode: 'quantity', quantity: 1000, unit: 'ml', stockStatus: 'plenty', expiresAt: '2026-12-05', remindDaysBefore: 3 },
    { id: 'i2', name: '土鸡蛋', trackingMode: 'quantity', quantity: 6, unit: '颗', stockStatus: 'plenty', expiresAt: '2026-12-08', remindDaysBefore: 3 },
    { id: 'i3', name: '西红柿', trackingMode: 'quantity', quantity: 1, unit: '个', stockStatus: 'plenty', expiresAt: '2026-12-10', remindDaysBefore: 3 },
    { id: 'i4', name: '土豆', trackingMode: 'quantity', quantity: 2, unit: '个', stockStatus: 'plenty', expiresAt: null, remindDaysBefore: 3 },
    { id: 'i5', name: '香菜', trackingMode: 'quantity', quantity: 1, unit: '把', stockStatus: 'plenty', expiresAt: '2026-12-08', remindDaysBefore: 3 },
    { id: 'i6', name: '生抽', trackingMode: 'status', quantity: null, unit: '', stockStatus: 'plenty', expiresAt: null, remindDaysBefore: 7 },
    { id: 'i7', name: '蚝油', trackingMode: 'status', quantity: null, unit: '', stockStatus: 'low', expiresAt: null, remindDaysBefore: 7 },
    { id: 'i8', name: '料酒', trackingMode: 'status', quantity: null, unit: '', stockStatus: 'out', expiresAt: null, remindDaysBefore: 7 },
  ];

  const diff = buildShoppingDiff(plans, recipes, pantry, today);
  const byName = new Map(diff.map((d) => [d.normalizedName, d]));

  assert.equal(byName.get('鸡胸肉')?.status, 'need_buy');
  assert.equal(byName.get('鸡胸肉')?.quantity, 400);

  assert.equal(byName.get('牛奶')?.status, 'need_buy');
  assert.equal(byName.get('牛奶')?.quantity, 500);
  assert.match(byName.get('牛奶')?.pantrySummary ?? '', /已过期/);

  assert.equal(byName.get('鸡蛋')?.status, 'in_stock');
  assert.match(byName.get('鸡蛋')?.pantrySummary ?? '', /含临期优先使用/);

  assert.equal(byName.get('番茄')?.status, 'need_buy');
  assert.equal(byName.get('番茄')?.quantity, 3);
  assert.match(byName.get('番茄')?.pantrySummary ?? '', /补买 3个/);

  assert.equal(byName.get('土豆')?.status, 'need_confirm');
  assert.match(byName.get('土豆')?.pantrySummary ?? '', /单位不同/);

  assert.equal(byName.get('香菜')?.status, 'need_confirm');
  assert.equal(byName.get('生抽')?.status, 'in_stock');
  assert.equal(byName.get('蚝油')?.status, 'need_confirm');
  assert.equal(byName.get('料酒')?.status, 'need_buy');
});

test('M5 shopping generate and atomic restock prevent duplicate pantry addition', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 6, 12) });
  t.after(() => t.mock.timers.reset());
  const createdRecipe = await apiJson('/api/recipes', {
    method: 'POST',
    body: JSON.stringify({
      name: '西红柿炒蛋',
      slot: '晚餐',
      servings: 2,
      kcal: 420,
      ingredients: [
        { name: '番茄', quantity: 3, unit: '个' },
        { name: '鸡蛋', quantity: 4, unit: '个' },
      ],
    }),
  });
  const recipeId = createdRecipe.body.snapshot.recipes.find((r: { name: string }) => r.name === '西红柿炒蛋').id;

  await apiJson('/api/pantry', {
    method: 'POST',
    body: JSON.stringify({ name: '番茄', storage: '冷藏', trackingMode: 'quantity', quantity: 1, unit: '个', expiresAt: '2026-12-20' }),
  });

  await apiJson('/api/meal-plans', {
    method: 'POST',
    body: JSON.stringify({ date: '2026-12-06', slot: '晚餐', recipeId, plannedServings: 2 }),
  });

  const gen = await apiJson('/api/shopping/generate', {
    method: 'POST',
    body: JSON.stringify({ from: '2026-12-06', to: '2026-12-06' }),
  });
  assert.equal(gen.status, 200);
  assert.equal(gen.body.summary.needBuy, 2);

  const tomatoShop = gen.body.snapshot.shoppingItems.find((s: { normalizedName: string }) => s.normalizedName === '番茄');
  const eggShop = gen.body.snapshot.shoppingItems.find((s: { normalizedName: string }) => s.normalizedName === '鸡蛋');
  assert.equal(tomatoShop.quantity, 2);
  assert.equal(eggShop.quantity, 4);

  // Restock both; run twice concurrently to verify pantrySynced prevents double-restocking!
  const payload = {
    items: [
      { shoppingItemId: tomatoShop.id, name: '番茄', storage: '冷藏', trackingMode: 'quantity', quantity: 2, unit: '个', expiresAt: '2026-12-20' },
      { shoppingItemId: eggShop.id, name: '鸡蛋', storage: '冷藏', trackingMode: 'quantity', quantity: 4, unit: '个', expiresAt: '2026-12-25' },
    ],
  };
  const [r1, r2] = await Promise.all([
    apiJson('/api/shopping/restock', { method: 'POST', body: JSON.stringify(payload) }),
    apiJson('/api/shopping/restock', { method: 'POST', body: JSON.stringify(payload) }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r1.body.restocked + r2.body.restocked, 2);

  const snap = (await apiJson('/api/snapshot')).body;
  // Tomato had 1 + restocked 2 = 3 (not 5!).
  const tomatoPantry = snap.pantryItems.find((p: { normalizedName: string }) => p.normalizedName === '番茄');
  const eggPantry = snap.pantryItems.find((p: { normalizedName: string }) => p.normalizedName === '鸡蛋');
  assert.equal(tomatoPantry.quantity, 3);
  assert.equal(eggPantry.quantity, 4);

  // Shopping items marked bought + pantrySynced = true.
  const syncedShop = snap.shoppingItems.find((s: { id: string }) => s.id === tomatoShop.id);
  assert.equal(syncedShop.status, 'bought');
  assert.equal(syncedShop.pantrySynced, true);
});
