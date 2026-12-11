import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import { mealFromModel } from './adapters/mealVision.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-diet-photo-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const db = new PrismaClient();
await seedIfEmpty(db, 'personal');

after(async () => {
  await db.$disconnect();
});

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('mealFromModel aggregates multi-dish items, fixes bad arithmetic, and infers slot', () => {
  const raw = JSON.stringify({
    name: '番茄炒蛋配米饭',
    slot: '未知餐次',
    items: [
      { name: '米饭', portion: '1碗', kcal: 210, protein: 4, carb: 46, fat: 0 },
      { name: '番茄炒蛋', portion: '1盘', kcal: 260, protein: 13, carb: 12, fat: 18 },
      { name: '  ', portion: '忽略', kcal: 999, protein: 0, carb: 0, fat: 0 },
    ],
    kcal: 9999,
    protein: -5,
    carb: 1,
    fat: 1,
    confidence: 'medium',
    note: '估算含炒菜用油',
  });
  const noon = new Date(2026, 11, 6, 12, 35);
  const parsed = mealFromModel(raw, noon);
  assert.ok(parsed);
  assert.equal(parsed.name, '番茄炒蛋配米饭');
  assert.equal(parsed.slot, '午餐');
  assert.equal(parsed.time, '12:35');
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.kcal, 470);
  assert.equal(parsed.protein, 17);
  assert.equal(parsed.carb, 58);
  assert.equal(parsed.fat, 18);
  assert.equal(parsed.accuracy, 'estimated');
  assert.equal(parsed.source, 'photo');

  assert.equal(mealFromModel('not json at all'), null);
  assert.equal(mealFromModel('{"name":"","items":[]}'), null);
});

test('recognize-photo returns 503 without model, parses model response when configured, and handles unreadable output', async () => {
  const app = createApp(db);

  const badImg = await app.request('/api/meals/recognize-photo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: 'not-a-data-url' }),
  });
  assert.equal(badImg.status, 400);

  const unavailable = await app.request('/api/meals/recognize-photo', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ image: TINY_PNG }),
  });
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error, 'model_unavailable');

  await db.profile.update({
    where: { id: 'local' },
    data: { modelBase: 'http://vision.local/v1', modelName: 'vision-test', modelKey: 'k' },
  });

  const originalFetch = globalThis.fetch;
  let mockContent = JSON.stringify({
    name: '鸡腿饭',
    slot: '晚餐',
    items: [
      { name: '卤鸡腿', portion: '1只', kcal: 320, protein: 28, carb: 4, fat: 21 },
      { name: '米饭', portion: '1碗', kcal: 220, protein: 4, carb: 48, fat: 0 },
    ],
    kcal: 540,
    protein: 32,
    carb: 52,
    fat: 21,
  });
  globalThis.fetch = async (input, init) => {
    if (String(input).includes('chat/completions')) {
      return new Response(JSON.stringify({ choices: [{ message: { content: mockContent } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const ok = await app.request('/api/meals/recognize-photo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': 'photo-preview-1' },
      body: JSON.stringify({ image: TINY_PNG, note: '半碗饭' }),
    });
    assert.equal(ok.status, 200);
    const body = await ok.json();
    assert.equal(body.draft.name, '鸡腿饭');
    assert.equal(body.draft.kcal, 540);
    assert.equal(body.draft.items.length, 2);

    mockContent = '抱歉，我看不清这张图';
    const unreadable = await app.request('/api/meals/recognize-photo', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ image: TINY_PNG }),
    });
    assert.equal(unreadable.status, 422);
    assert.equal((await unreadable.json()).error, 'unreadable');
  } finally {
    globalThis.fetch = originalFetch;
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '', modelName: '', modelKey: '' } });
  }
});

test('meal photo persists, serves with security headers, degrades with accuracy=unknown, and cleans up on delete', async () => {
  const app = createApp(db);

  const created = await app.request('/api/meals', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: '拍图未估餐',
      slot: '午餐',
      date: '2026-12-06',
      time: '12:15',
      kcal: 0,
      protein: 0,
      carb: 0,
      fat: 0,
      photo: TINY_PNG,
      accuracy: 'unknown',
      source: 'photo',
      note: '无视觉模型先存照片',
      items: [{ name: '家常小炒', portion: '1盘', kcal: 0, protein: 0, carb: 0, fat: 0 }],
    }),
  });
  assert.equal(created.status, 200);
  const { snapshot } = await created.json();
  const meal = snapshot.meals.find((m: { name: string }) => m.name === '拍图未估餐');
  assert.ok(meal);
  assert.equal(meal.accuracy, 'unknown');
  assert.equal(meal.source, 'photo');
  assert.equal(meal.items.length, 1);
  assert.match(meal.photo, /^\/api\/meals\/.+\/photo\?v=/);

  const imgRes = await app.request(meal.photo);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/png');
  assert.equal(imgRes.headers.get('cache-control'), 'private, no-store');
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');

  const countBefore = await db.dietPhoto.count();
  assert.ok(countBefore >= 1);

  const deleted = await app.request(`/api/meals/${meal.id}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  const afterRes = await app.request(meal.photo);
  assert.equal(afterRes.status, 404);
  assert.equal(await db.dietPhoto.count(), countBefore - 1);
});

test('cross-member access to GET /api/meals/:id/photo returns 404', async () => {
  const authDir = mkdtempSync(path.join(tmpdir(), 'ai-life-diet-photo-auth-'));
  const authUrl = `file:${path.join(authDir, 'auth.sqlite')}`;
  execSync('npx prisma db push --skip-generate', {
    cwd: path.join(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: authUrl },
    stdio: 'pipe',
  });
  const authDb = new PrismaClient({ datasourceUrl: authUrl });
  await seedIfEmpty(authDb, 'personal');
  const app = createApp(authDb, { auth: true });
  try {
    const regOwner = await app.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123', name: 'Alice' }),
    });
    assert.equal(regOwner.status, 200);
    const aliceCookie = regOwner.headers.get('set-cookie')?.split(';')[0] ?? '';

    const createMember = await app.request('/api/auth/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({ username: 'bob', password: 'password123', name: 'Bob' }),
    });
    assert.equal(createMember.status, 200);

    const loginBob = await app.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'password123' }),
    });
    assert.equal(loginBob.status, 200);
    const bobCookie = loginBob.headers.get('set-cookie')?.split(';')[0] ?? '';

    const created = await app.request('/api/meals', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({
        name: 'Alice 私密午餐',
        slot: '午餐',
        date: '2026-12-06',
        kcal: 400,
        photo: TINY_PNG,
      }),
    });
    assert.equal(created.status, 200);
    const meal = (await created.json()).snapshot.meals.find((m: { name: string }) => m.name === 'Alice 私密午餐');
    assert.ok(meal?.photo);

    assert.equal((await app.request(meal.photo, { headers: { cookie: aliceCookie } })).status, 200);
    assert.equal((await app.request(meal.photo, { headers: { cookie: bobCookie } })).status, 404);
  } finally {
    await authDb.$disconnect();
  }
});
