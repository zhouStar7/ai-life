import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-mealplan-'));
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

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function apiJson(pathname: string, init?: RequestInit) {
  const res = await app.request(pathname, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: await res.json() };
}

test('M2 planning a meal does not change eaten intake; confirming scales servings and stays idempotent', async () => {
  const createdRecipe = await apiJson('/api/recipes', {
    method: 'POST',
    body: JSON.stringify({
      name: '番茄炒蛋',
      slot: '晚餐',
      tags: ['家常', '快手'],
      servings: 2,
      prepMinutes: 15,
      kcal: 520,
      protein: 28,
      carb: 24,
      fat: 34,
      cover: TINY_PNG,
      ingredients: [
        { name: '西红柿', quantity: 2, unit: '个' },
        { name: '鸡蛋', quantity: 3, unit: '颗' },
      ],
      steps: ['番茄切块，鸡蛋打散', '炒蛋盛出再炒番茄，合炒调味'],
      sourceUrl: 'https://www.xiachufang.com/recipe/123/',
      sourcePlatform: 'xiachufang',
    }),
  });
  assert.equal(createdRecipe.status, 200);
  const recipe = createdRecipe.body.snapshot.recipes.find((r: { name: string }) => r.name === '番茄炒蛋');
  assert.ok(recipe);
  assert.equal(recipe.servings, 2);
  assert.equal(recipe.prepMinutes, 15);
  assert.equal(recipe.ingredients.length, 2);
  assert.equal(recipe.ingredients[1].unit, '个');
  assert.match(recipe.cover, /^\/api\/recipes\/.+\/cover\?v=/);

  const coverRes = await app.request(recipe.cover);
  assert.equal(coverRes.status, 200);
  assert.equal(coverRes.headers.get('cache-control'), 'private, no-store');

  const mealsBefore = createdRecipe.body.snapshot.meals.length;

  // Plan 2 servings for 2026-12-06 dinner -> MUST NOT create any Meal.
  const planned = await apiJson('/api/meal-plans', {
    method: 'POST',
    body: JSON.stringify({ date: '2026-12-06', slot: '晚餐', recipeId: recipe.id, plannedServings: 2 }),
  });
  assert.equal(planned.status, 200);
  assert.equal(planned.body.snapshot.meals.length, mealsBefore);
  assert.equal(planned.body.snapshot.mealPlans.length, 1);

  const planId = planned.body.id as string;
  const listed = await apiJson('/api/meal-plans?from=2026-12-06&to=2026-12-06');
  assert.equal(listed.status, 200);
  assert.equal(listed.body.mealPlans.length, 1);

  // Confirm eaten with actualServings = 0.5 (recipe base is 2 servings -> 0.25x = 130 kcal).
  // Fire concurrently to verify idempotency: only 1 Meal created!
  const [c1, c2] = await Promise.all([
    apiJson(`/api/meal-plans/${planId}/complete`, { method: 'POST', body: JSON.stringify({ actualServings: 0.5, time: '19:10' }) }),
    apiJson(`/api/meal-plans/${planId}/complete`, { method: 'POST', body: JSON.stringify({ actualServings: 0.5, time: '19:10' }) }),
  ]);
  assert.equal(c1.status, 200);
  assert.equal(c2.status, 200);
  assert.equal(c1.body.mealId, c2.body.mealId);

  const afterComplete = await apiJson('/api/snapshot');
  const createdMeals = afterComplete.body.meals.filter((m: { name: string }) => m.name === '番茄炒蛋');
  assert.equal(createdMeals.length, 1);
  assert.equal(createdMeals[0].kcal, 130);
  assert.equal(createdMeals[0].protein, 7);
  assert.equal(createdMeals[0].servings, 0.5);
  assert.equal(createdMeals[0].source, 'plan');

  // Updating recipe kcal MUST NOT alter historical confirmed Meal.
  const updatedRecipe = await apiJson(`/api/recipes/${recipe.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ kcal: 999, protein: 88 }),
  });
  assert.equal(updatedRecipe.status, 200);
  const mealAfterEdit = updatedRecipe.body.snapshot.meals.find((m: { id: string }) => m.id === createdMeals[0].id);
  assert.equal(mealAfterEdit.kcal, 130);
  assert.equal(mealAfterEdit.protein, 7);

  // Deleting recipe MUST keep historical Meal and keep MealPlan title while clearing recipeId.
  const deletedRecipe = await apiJson(`/api/recipes/${recipe.id}`, { method: 'DELETE' });
  assert.equal(deletedRecipe.status, 200);
  assert.equal((await app.request(recipe.cover)).status, 404);
  const mealAfterDel = deletedRecipe.body.snapshot.meals.find((m: { id: string }) => m.id === createdMeals[0].id);
  assert.equal(mealAfterDel.kcal, 130);
  const planAfterDel = deletedRecipe.body.snapshot.mealPlans.find((p: { id: string }) => p.id === planId);
  assert.equal(planAfterDel.title, '番茄炒蛋');
  assert.equal(planAfterDel.recipeId, '');
});
