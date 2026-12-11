import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';
import { addLocalDays, pantryExpiryInfo } from '../../shared/diet.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-pantry-'));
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

test('M4 pantryExpiryInfo handles expired, today, threshold, leap year 2028-02-29, and null', () => {
  assert.deepEqual(pantryExpiryInfo('2028-02-28', '2028-02-29', 3), { status: 'expired', daysLeft: -1, label: '已过期 1 天' });
  assert.deepEqual(pantryExpiryInfo('2028-02-29', '2028-02-29', 3), { status: 'expiring_soon', daysLeft: 0, label: '今天到期' });
  assert.deepEqual(pantryExpiryInfo('2028-03-03', '2028-02-29', 3), { status: 'expiring_soon', daysLeft: 3, label: '剩 3 天' });
  assert.deepEqual(pantryExpiryInfo('2028-03-04', '2028-02-29', 3), { status: 'fresh', daysLeft: 4, label: '剩 4 天' });
  assert.deepEqual(pantryExpiryInfo(null, '2028-02-29', 3), { status: 'none', daysLeft: null, label: '未设保质期' });
  assert.equal(addLocalDays('2028-02-28', 1), '2028-02-29');
});

test('M4 pantry CRUD, batch add, consume to zero -> out, and invalid date rejection', async () => {
  // Invalid date must return 400.
  const badDate = await apiJson('/api/pantry', {
    method: 'POST',
    body: JSON.stringify({ name: '牛奶', expiresAt: '2028-02-30' }),
  });
  assert.equal(badDate.status, 400);

  // Batch create fresh item + pantry seasoning.
  const created = await apiJson('/api/pantry', {
    method: 'POST',
    body: JSON.stringify({
      items: [
        { name: '西红柿', storage: '冷藏', trackingMode: 'quantity', quantity: 4, unit: '颗', expiresAt: '2026-12-08', remindDaysBefore: 3 },
        { name: '生抽酱油', storage: '常温', trackingMode: 'status', stockStatus: 'plenty' },
      ],
    }),
  });
  assert.equal(created.status, 200);
  assert.equal(created.body.ids.length, 2);

  const [tomatoId, soyId] = created.body.ids as string[];
  const tomato = created.body.snapshot.pantryItems.find((i: { id: string }) => i.id === tomatoId);
  assert.equal(tomato.normalizedName, '番茄');
  assert.equal(tomato.unit, '个');

  // Consume 2 -> 2 left (plenty); consume 2 more -> 0 left and auto stockStatus = 'out'.
  const c1 = await apiJson(`/api/pantry/${tomatoId}/consume`, { method: 'POST', body: JSON.stringify({ delta: 2 }) });
  assert.equal(c1.status, 200);
  const t1 = c1.body.snapshot.pantryItems.find((i: { id: string }) => i.id === tomatoId);
  assert.equal(t1.quantity, 2);
  assert.equal(t1.stockStatus, 'plenty');

  const c2 = await apiJson(`/api/pantry/${tomatoId}/consume`, { method: 'POST', body: JSON.stringify({ delta: 5 }) });
  assert.equal(c2.status, 200);
  const t2 = c2.body.snapshot.pantryItems.find((i: { id: string }) => i.id === tomatoId);
  assert.equal(t2.quantity, 0);
  assert.equal(t2.stockStatus, 'out');

  // Status-mode consume switches plenty -> low -> out.
  const s1 = await apiJson(`/api/pantry/${soyId}/consume`, { method: 'POST', body: JSON.stringify({}) });
  assert.equal(s1.body.snapshot.pantryItems.find((i: { id: string }) => i.id === soyId).stockStatus, 'low');

  // Patch expiry and delete.
  const patched = await apiJson(`/api/pantry/${tomatoId}`, {
    method: 'PATCH',
    body: JSON.stringify({ quantity: 3, expiresAt: '2026-12-12' }),
  });
  assert.equal(patched.status, 200);
  assert.equal(patched.body.snapshot.pantryItems.find((i: { id: string }) => i.id === tomatoId).stockStatus, 'plenty');

  const deleted = await apiJson(`/api/pantry/${tomatoId}`, { method: 'DELETE' });
  assert.equal(deleted.status, 200);
  assert.equal(deleted.body.snapshot.pantryItems.some((i: { id: string }) => i.id === tomatoId), false);
});

test('M4 pantry endpoints enforce multi-member isolation', async () => {
  const authDir = mkdtempSync(path.join(tmpdir(), 'ai-life-pantry-auth-'));
  const authUrl = `file:${path.join(authDir, 'auth.sqlite')}`;
  execSync('npx prisma db push --skip-generate', {
    cwd: path.join(import.meta.dirname, '..'),
    env: { ...process.env, DATABASE_URL: authUrl },
    stdio: 'pipe',
  });
  const authDb = new PrismaClient({ datasourceUrl: authUrl });
  await seedIfEmpty(authDb, 'personal');
  const authApp = createApp(authDb, { auth: true });
  try {
    const reg = await authApp.request('/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'alice', password: 'password123', name: 'Alice' }),
    });
    const aliceCookie = reg.headers.get('set-cookie')?.split(';')[0] ?? '';
    await authApp.request('/api/auth/members', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({ username: 'bob', password: 'password123', name: 'Bob' }),
    });
    const loginBob = await authApp.request('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'bob', password: 'password123' }),
    });
    const bobCookie = loginBob.headers.get('set-cookie')?.split(';')[0] ?? '';

    const created = await authApp.request('/api/pantry', {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aliceCookie },
      body: JSON.stringify({ name: '鲜牛奶', expiresAt: '2026-12-07' }),
    });
    const { ids } = await created.json();
    const aliceItemId = ids[0];

    const bobList = await (await authApp.request('/api/pantry', { headers: { cookie: bobCookie } })).json();
    assert.equal(bobList.items.length, 0);

    const bobPatch = await authApp.request(`/api/pantry/${aliceItemId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie: bobCookie },
      body: JSON.stringify({ quantity: 0 }),
    });
    assert.equal(bobPatch.status, 404);
  } finally {
    await authDb.$disconnect();
  }
});
