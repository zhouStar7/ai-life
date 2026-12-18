import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { openSession } from './auth.js';
import { ensureMemberData } from './members.js';
import { SEED_ITEMS } from './seedData.js';
import { seedIfEmpty } from './seed.js';
import { draftsFromOrder, planOutfit, similarItems } from './wardrobePlan.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-wardrobe-'));
process.env.AI_LIFE_MEDIA_DIR = path.join(dir, 'media');
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const db = new PrismaClient();
await seedIfEmpty(db);
const server = serve({ fetch: createApp(db).fetch, port: 0, hostname: '127.0.0.1' });
await new Promise<void>((resolve) => {
  if (server.listening) resolve();
  else server.once('listening', () => resolve());
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('port');
const base = `http://127.0.0.1:${address.port}`;

after(async () => {
  server.close();
  await db.$disconnect();
});

async function json(pathname: string, init?: RequestInit) {
  const response = await fetch(`${base}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await response.json();
  return { status: response.status, body };
}

test('outfit plan uses the closet, prefers rarely worn pieces, and rotates', () => {
  const first = planOutfit(SEED_ITEMS, 0, true, '22°C 多云');
  assert.deepEqual(first.itemIds, ['w1', 'w6', 'w5']);
  assert.match(first.reason, /22°C 多云/);
  assert.match(first.reason, /实穿记录较少：碎花半身裙/);
  const second = planOutfit(SEED_ITEMS, 1, true, '22°C 多云');
  assert.deepEqual(second.itemIds, ['w1', 'w6', 'w4']);
  assert.notDeepEqual(second.itemIds, first.itemIds);

  const cold = planOutfit(SEED_ITEMS, 0, true, '8°C 阴');
  assert.ok(cold.itemIds.includes('w3'));
  assert.match(cold.reason, /8°C 阴/);

  const indoor = planOutfit(SEED_ITEMS, 0, false, '22°C 多云');
  assert.match(indoor.reason, /没拿到天气/);
  assert.equal(indoor.reason.includes('°'), false);
  assert.equal(planOutfit([], 0, true, '22°C 多云').itemIds.length, 0);
});

test('duplicate check uses category, name and normalized color', () => {
  const hits = similarItems(SEED_ITEMS, { name: '牛津衬衫', color: '黑色', category: '上衣' });
  assert.deepEqual(hits.map((item) => item.id), ['w1']);
  const styled = similarItems(SEED_ITEMS, { name: '新乐福', color: '黑', category: '鞋' });
  assert.equal(similarItems(SEED_ITEMS, { name: '黑裤', color: '黑', category: '裤装' }).length, 0);
  assert.deepEqual(styled.map((item) => item.id), ['w5']);
  const different = similarItems(SEED_ITEMS, { name: '亚麻衬衫', color: '白色', category: '上衣' }, 'w1');
  assert.equal(different.some((item) => item.id === 'w1'), false);
});

test('order text becomes clothing drafts and skips totals', () => {
  const drafts = draftsFromOrder('订单号 998\n商品名称：白色牛津衬衫\n藏青大衣 外套 正式 ¥899\n合计 ¥899');
  assert.equal(drafts.length, 2);
  assert.equal(drafts[0].category, '上衣');
  assert.equal(drafts[0].color, '白色');
  assert.equal(drafts[1].category, '外套');
  assert.equal(drafts[1].occasion, '正式');
  assert.equal(drafts[1].color, '藏青');
  assert.equal(drafts[0].price, undefined);
  assert.equal(drafts[1].price, 899);
  assert.equal(draftsFromOrder('黑色外套 ￥1,299.90')[0].price, 1299.9);
  assert.equal(draftsFromOrder('黑色外套 ¥19.999')[0].price, undefined);
});

test('suggestion and order drafts stay on the closet without a model', async () => {
  const blocked = await json('/api/wardrobe/recognize', { method: 'POST', body: JSON.stringify({ image: 'data:image/png;base64,aaaa' }) });
  assert.equal(blocked.status, 503);
  assert.equal(blocked.body.error, 'model_unavailable');

  const suggested = await json('/api/wardrobe/suggestion');
  assert.deepEqual(suggested.body.itemIds, ['w1', 'w2', 'w4']);
  assert.match(suggested.body.reason, /实穿记录较少/);
  const refreshed = await json('/api/wardrobe/suggestion/refresh', { method: 'POST' });
  assert.equal(refreshed.status, 200);
  const next = await json('/api/wardrobe/suggestion');
  assert.deepEqual(next.body.itemIds, ['w1', 'w2', 'w5']);

  const order = await json('/api/wardrobe/drafts', { method: 'POST', body: JSON.stringify({ text: '深蓝直筒牛仔裤\n白色运动鞋' }) });
  assert.equal(order.status, 200);
  assert.equal(order.body.drafts[0].category, '裤装');
  assert.equal(order.body.drafts[1].category, '鞋');

  const manual = await json('/api/wardrobe/drafts', { method: 'POST', body: JSON.stringify({ image: 'data:image/png;base64,aaaa' }) });
  assert.equal(manual.status, 200);
  assert.equal(manual.body.manual, true);
  assert.equal(manual.body.drafts[0].name, '');
  assert.equal(JSON.stringify(manual.body).includes('eyJ'), false);
});

test('Taobao preview resolves public links, keeps share titles and downloads allowed covers', async (t) => {
  const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const fetchLocal = globalThis.fetch;
  const requests: string[] = [];
  let modelRequest: unknown;
  let modelFails = false;
  t.mock.method(globalThis, 'fetch', async (input: URL | string, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(base)) return fetchLocal(input, init);
    if (url === 'https://model.example/v1/chat/completions') {
      const { messages } = JSON.parse(String(init?.body));
      modelRequest = JSON.parse(messages.find((message: { role: string }) => message.role === 'user').content);
      return modelFails ? new Response(null, { status: 503 }) : Response.json({
        choices: [{ message: { content: JSON.stringify({ items: [{ index: 0, category: '外套', color: '米白色', price: 999 }] }) } }],
      });
    }
    requests.push(url);
    assert.equal(init?.redirect, 'manual');
    if (url === 'https://m.tb.cn/h.product') {
      return new Response(null, { status: 302, headers: { Location: 'https://item.taobao.com/item.htm?id=12345&tracking=ignored' } });
    }
    if (url === 'https://item.taobao.com/item.htm?id=12345') {
      return new Response(`<meta content="白色衬衫 &amp; 亚麻" property="og:title"><meta property="og:image" content="//img.alicdn.com/jacket.png">`, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }
    if (url === 'https://img.alicdn.com/jacket.png') {
      return new Response(Buffer.from(cover, 'base64'), { headers: { 'Content-Type': 'image/png' } });
    }
    if (url === 'https://m.tb.cn/h.no-public-page') {
      return new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1:3550/private' } });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  });
  const preview = (taobao: unknown) => json('/api/wardrobe/drafts', { method: 'POST', body: JSON.stringify({ taobao }) });
  const count = await db.wardrobeItem.count();
  const text = 'https://m.tb.cn/h.product\n【淘宝】 https://m.tb.cn/h.no-public-page 「黑色外套」 点击链接打开\nhttps://m.tb.cn/h.no-public-page\n蓝色牛仔裤 ¥99.50';
  const result = await preview({ text });
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.drafts.map((draft: { name: string }) => draft.name), ['白色衬衫 & 亚麻', '黑色外套', '蓝色牛仔裤']);
  assert.equal(result.body.drafts[0].cover, `data:image/png;base64,${cover}`);
  assert.equal(result.body.drafts[0].price, undefined);
  assert.equal(result.body.drafts[2].price, 99.5);
  assert.equal(result.body.unreadLinks, 1);
  assert.equal(result.body.missingCovers, 0);
  assert.equal(requests.length, 5);
  assert.ok(requests.every((url) => !url.includes('127.0.0.1') && !url.includes('tracking')));

  const bookmark = await preview({ products: [
    { title: '白色运动鞋', variant: '42 码', image: 'https://img.alicdn.com/jacket.png', displayPrice: 199 },
    { title: '黑色短裙', variant: 'L', price: 87.55, image: 'https://img.alicdn.com.attacker.example/file.png' },
  ] });
  assert.equal(bookmark.status, 200);
  assert.equal(bookmark.body.drafts[0].name, '白色运动鞋 · 42 码');
  assert.equal(bookmark.body.drafts[0].displayPrice, 199);
  assert.equal(bookmark.body.drafts[0].price, undefined);
  assert.equal(bookmark.body.drafts[1].price, 87.55);
  assert.equal(bookmark.body.drafts[1].cover, undefined);
  assert.equal(requests.length, 6);
  assert.equal(await db.wardrobeItem.count(), count);
  assert.equal((await preview({ products: [{ title: '' }] })).status, 400);

  await db.profile.update({ where: { id: 'local' }, data: { modelBase: 'https://model.example/v1' } });
  try {
    const text = '【淘宝】复制口令 SAMPLE123 「短版翻领」 打开淘宝';
    const local = await preview({ text });
    assert.equal(local.body.drafts[0].name, '短版翻领');
    assert.equal(modelRequest, undefined);
    const enriched = await preview({ text, useModel: true });
    assert.deepEqual(modelRequest, [{ index: 0, name: '短版翻领' }]);
    assert.equal(enriched.body.drafts[0].category, '外套');
    assert.equal(enriched.body.drafts[0].color, '米白色');
    assert.equal(enriched.body.drafts[0].price, undefined);
    modelFails = true;
    assert.deepEqual((await preview({ text, useModel: true })).body, local.body);
  } finally {
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '' } });
  }
});

test('similarity hints allow all ten synthetic garments to be saved and read back', async () => {
  const items = Array.from({ length: 10 }, (_, index) => ({
    name: `试穿外套 ${index + 1}`, category: '外套', color: '米色', occasion: '通勤', season: '春秋',
  }));
  assert.ok(similarItems(SEED_ITEMS, items[0]).length > 0);
  const saved = await json('/api/items/batch', { method: 'POST', body: JSON.stringify({ items }) });
  assert.equal(saved.status, 200);
  const { body } = await json('/api/snapshot');
  const garments = body.items.filter((item: { name: string }) => item.name.startsWith('试穿外套 '));
  assert.deepEqual(garments.map((item: { name: string }) => item.name).sort(), items.map(item => item.name).sort());
});

test('wardrobe price and photo persist privately without creating an expense', async () => {
  const cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const name = '成员通过照片录入的黑色上衣';
  for (const id of ['local', 'wardrobe-peer']) {
    await db.member.create({ data: { id, username: id, name: id, passwordHash: '', createdAt: '2026-01-01' } });
    await ensureMemberData(db, id);
  }
  const owner = `ailife=${await openSession(db, 'local')}`;
  const peer = `ailife=${await openSession(db, 'wardrobe-peer')}`;
  const app = createApp(db, { auth: true });
  const write = (path: string, body: unknown, cookie = owner, method = 'POST') => app.request(path, {
    method, headers: { cookie, 'content-type': 'application/json', 'idempotency-key': `wardrobe-test-${crypto.randomUUID()}` },
    body: JSON.stringify(body),
  });
  const expenseCount = await db.expense.count();
  const created = await write('/api/items/batch', {
    createdAt: '2026-05-07', items: [{ name, category: '上衣', color: '黑色', cover, price: 109.99 }],
  });
  assert.equal(created.status, 200);
  const { snapshot } = await created.json();
  const item = snapshot.items.find((row: { name: string }) => row.name === name);
  assert.ok(item);
  assert.equal(item.price, 109.99);
  assert.equal(item.createdAt, '2026-05-07');
  assert.equal(item.priceCents, undefined);
  assert.equal(item.memberId, undefined);
  assert.equal(await db.expense.count(), expenseCount);
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).priceCents, 10999n);
  assert.match(item.cover, /^\/api\/items\/[^/]+\/cover\?v=/);

  const expense = await write('/api/expenses', { tag: '衣', date: item.createdAt, amount: item.price, merchant: name });
  assert.equal(expense.status, 200);
  const recorded = await db.expense.findFirstOrThrow({ where: { merchant: name } });
  assert.equal(recorded.date, '2026-05-07');
  assert.equal(recorded.amountCents, 10999n);

  const image = await app.request(item.cover, { headers: { cookie: owner } });
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.equal(image.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await image.arrayBuffer()).toString('base64'), cover.split(',')[1]);
  assert.equal((await app.request(item.cover)).status, 401);
  assert.equal((await app.request(item.cover, { headers: { cookie: peer } })).status, 404);
  assert.equal((await write(`/api/items/${item.id}`, { price: 2 }, peer, 'PATCH')).status, 404);
  assert.equal((await write('/api/outfits', { itemIds: [item.id] }, peer)).status, 400);
  assert.equal((await write('/api/wardrobe/suggestion/adopt', { itemIds: [item.id] }, peer)).status, 400);

  const edited = await write(`/api/items/${item.id}`, { price: null, cover: item.cover }, owner, 'PATCH');
  assert.equal(edited.status, 200);
  const editedItem = (await edited.json()).snapshot.items.find((row: { id: string }) => row.id === item.id);
  assert.equal(editedItem.price, null);
  assert.equal(editedItem.cover, item.cover);
  assert.equal((await write(`/api/items/${item.id}`, { cover: '' }, owner, 'PATCH')).status, 200);
  assert.equal((await app.request(item.cover, { headers: { cookie: owner } })).status, 404);
  assert.equal(await db.wardrobePhoto.count(), 0);
});

test('configured model uses closet IDs and falls back when no valid choice is returned', async () => {
  const mock = new Hono();
  let modelAnswer = { itemIds: ['missing', 'w1', 'w1', 'w5'], reason: '选择两件衣橱单品' };
  let requestText = '';
  mock.post('/v1/chat/completions', async (c) => {
    requestText = await c.req.text();
    return c.json({ choices: [{ message: { content: JSON.stringify(modelAnswer) } }] });
  });
  const provider = serve({ fetch: mock.fetch, port: 0, hostname: '127.0.0.1' });
  try {
    if (!provider.listening) await new Promise<void>((resolve) => provider.once('listening', resolve));
    const address = provider.address();
    assert.ok(address && typeof address !== 'string');
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: `http://127.0.0.1:${address.port}/v1` } });
    const { body } = await json('/api/wardrobe/suggestion');
    assert.equal(body.source, 'model');
    assert.deepEqual(body.itemIds, ['w1', 'w5']);
    assert.match(requestText, /w1/);
    assert.equal(requestText.includes('data:image/'), false);
    assert.equal((await json('/api/wardrobe/suggestion?avoid=w1&avoid=w5')).body.source, 'rules');
    modelAnswer = { itemIds: ['unknown'], reason: '' };
    const fallback = await json('/api/wardrobe/suggestion');
    assert.equal(fallback.body.source, 'rules');
    assert.ok(fallback.body.itemIds.length);
    const before = await db.wardrobeItem.findMany({ where: { id: { in: body.itemIds } }, orderBy: { id: 'asc' } });
    const payload = { method: 'POST', body: JSON.stringify({ itemIds: body.itemIds }) };
    assert.equal((await json('/api/wardrobe/suggestion/adopt', payload)).body.adopted, true);
    assert.equal((await json('/api/wardrobe/suggestion/adopt', payload)).body.adopted, false);
    const updated = await db.wardrobeItem.findMany({ where: { id: { in: body.itemIds } }, orderBy: { id: 'asc' } });
    assert.equal(await db.outfitPlan.count({ where: { source: 'suggestion' } }), 1);
    assert.deepEqual(updated.map((item) => item.wears), before.map((item) => item.wears));
  } finally {
    provider.close();
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '' } });
  }
});

test('daily outfits support dates, private OOTD photos, editing, and deletion cleanup', async () => {
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const owner = `ailife=${await openSession(db, 'local')}`;
  const peer = `ailife=${await openSession(db, 'wardrobe-peer')}`;
  const app = createApp(db, { auth: true });
  const write = (pathname: string, body?: unknown, cookie = owner, method = 'POST') => app.request(pathname, {
    method,
    headers: { cookie, 'content-type': 'application/json', 'idempotency-key': `outfit-test-${crypto.randomUUID()}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  // Same-date duplicate check vs different date allowed
  const day1 = await write('/api/outfits', { name: '周一通勤', date: '2026-12-07', itemIds: ['w1', 'w2'], note: '晴朗' });
  assert.equal(day1.status, 200);
  const day1Body = await day1.json();
  assert.equal(day1Body.duplicate, false);
  const day1Outfit = day1Body.snapshot.outfits.find((row: { id: string }) => row.id === day1Body.id);
  assert.equal(day1Outfit.date, '2026-12-07');
  assert.equal(day1Outfit.note, '晴朗');
  assert.equal(day1Outfit.photo, '');

  const sameDayDup = await write('/api/outfits', { name: '重复', date: '2026-12-07', itemIds: ['w1', 'w2'] });
  assert.equal(sameDayDup.status, 200);
  assert.equal((await sameDayDup.json()).duplicate, true);

  const day2 = await write('/api/outfits', { name: '周二通勤', date: '2026-12-08', itemIds: ['w1', 'w2'] });
  assert.equal(day2.status, 200);
  assert.equal((await day2.json()).duplicate, false);

  // Photo-only daily outfit with private serving
  const photoOnly = await write('/api/outfits', { name: '全身 OOTD', date: '2026-12-09', itemIds: [], photo, note: '镜前自拍' });
  assert.equal(photoOnly.status, 200);
  const photoBody = await photoOnly.json();
  const saved = photoBody.snapshot.outfits.find((row: { id: string }) => row.id === photoBody.id);
  assert.match(saved.photo, /^\/api\/outfits\/[^/]+\/photo\?v=/);

  const fetched = await app.request(saved.photo, { headers: { cookie: owner } });
  assert.equal(fetched.status, 200);
  assert.equal(fetched.headers.get('cache-control'), 'private, no-store');
  assert.equal(fetched.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await fetched.arrayBuffer()).toString('base64'), photo.split(',')[1]);
  assert.equal((await app.request(saved.photo)).status, 401);
  assert.equal((await app.request(saved.photo, { headers: { cookie: peer } })).status, 404);
  assert.equal((await write(`/api/outfits/${saved.id}`, { name: '偷改' }, peer, 'PATCH')).status, 404);
  assert.equal((await write(`/api/outfits/${saved.id}`, undefined, peer, 'DELETE')).status, 404);

  // PATCH preserves photo URL when unchanged, updates fields, and rejects empty outfit
  const patched = await write(`/api/outfits/${saved.id}`, {
    name: '周三 OOTD', date: '2026-12-10', itemIds: ['w1'], photo: saved.photo, note: '加了白衬衫',
  }, owner, 'PATCH');
  assert.equal(patched.status, 200);
  const patchedOutfit = (await patched.json()).snapshot.outfits.find((row: { id: string }) => row.id === saved.id);
  assert.equal(patchedOutfit.name, '周三 OOTD');
  assert.equal(patchedOutfit.date, '2026-12-10');
  assert.deepEqual(patchedOutfit.itemIds, ['w1']);
  assert.equal(patchedOutfit.photo, saved.photo);
  assert.equal((await write(`/api/outfits/${saved.id}`, { itemIds: [], photo: '' }, owner, 'PATCH')).status, 400);

  // Apply then delete clears activeOutfitId and deletes unused photo
  assert.equal((await write(`/api/outfits/${saved.id}/apply`, {}, owner, 'POST')).status, 200);
  const removed = await write(`/api/outfits/${saved.id}`, undefined, owner, 'DELETE');
  assert.equal(removed.status, 200);
  const removedSnap = (await removed.json()).snapshot;
  assert.equal(removedSnap.activeOutfitId, null);
  assert.equal(removedSnap.outfits.some((row: { id: string }) => row.id === saved.id), false);
  assert.equal((await app.request(saved.photo, { headers: { cookie: owner } })).status, 404);
  assert.equal(await db.wardrobePhoto.count(), 0);
});

test('plans, templates and confirmed daily wear have independent lifecycles', async () => {
  const date = '2026-09-18';
  const otherDate = '2026-09-19';
  const plans = '/api/wardrobe/plans';
  const logs = '/api/wardrobe/wear-logs';
  const write = (url: string, data: unknown, method = 'POST') => json(url, { method, body: JSON.stringify(data) });
  const counts = async () => (await db.wardrobeItem.findMany({
    where: { id: { in: ['w1', 'w2'] } }, orderBy: { id: 'asc' },
  })).map(row => row.wears);
  const itemIds = ['w1', 'w2'];
  const template = await write('/api/outfits', { name: '两件套', itemIds, favorite: true });
  const saved = await db.outfit.findUniqueOrThrow({ where: { id: template.body.id } });
  assert.equal(saved.date, '');
  const applied = await write(`/api/outfits/${saved.id}/apply`, { date });
  assert.equal(applied.status, 200);
  assert.equal((await json(`${plans}?date=${date}`)).body.length, 1);
  const plan = await write(plans, { date, itemIds: ['w1'], title: '备用' });
  assert.equal((await json(`${plans}?date=${date}`)).body.length, 2);
  assert.equal((await write(`${plans}/${plan.body.id}`, { date: otherDate }, 'PATCH')).status, 200);
  assert.equal((await write(`${plans}/${plan.body.id}`, {}, 'DELETE')).status, 200);
  assert.equal((await write(plans, { date: '2026-02-29', itemIds })).status, 400);
  assert.equal((await write(logs, { date, itemIds, confirmed: 'true' })).status, 400);
  const draft = await write(logs, { date, itemIds });
  const draftUrl = `${logs}/${draft.body.id}`;
  assert.deepEqual(await counts(), [0, 0]);
  assert.equal((await write(draftUrl, { confirmed: true }, 'PATCH')).status, 200);
  const second = await write(logs, { date, itemIds: ['w1', 'w1'], confirmed: true });
  assert.deepEqual(await counts(), [1, 1]);
  await write(draftUrl, { date: otherDate }, 'PATCH');
  assert.deepEqual(await counts(), [2, 1]);
  await write(draftUrl, { itemIds: ['w2'] }, 'PATCH');
  assert.deepEqual(await counts(), [1, 1]);
  await seedIfEmpty(db);
  assert.deepEqual(await counts(), [1, 1]);
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: 'w1' } })).legacyWears, 12);
  await write(draftUrl, { confirmed: false }, 'PATCH');
  assert.deepEqual(await counts(), [1, 0]);
  await write(`${logs}/${second.body.id}`, {}, 'DELETE');
  assert.deepEqual(await counts(), [0, 0]);
  assert.equal((await json(`${logs}?date=${date}`)).body.length, 0);
  assert.deepEqual(await db.outfit.findUnique({ where: { id: saved.id } }), saved);
});

test('archive protects each kind of reference and its private media, with isolated restore and force deletion', async () => {
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const owner = `ailife=${await openSession(db, 'local')}`;
  const peer = `ailife=${await openSession(db, 'wardrobe-peer')}`;
  const app = createApp(db, { auth: true });
  const write = (url: string, data: unknown, method = 'POST', cookie = owner) => app.request(url, {
    method, headers: { cookie, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(data),
  });
  const read = (url: string, cookie = owner) => app.request(url, { headers: { cookie } });
  const date = '2026-06-05';
  for (const resource of ['/api/wardrobe/wear-logs', '/api/wardrobe/plans', '/api/outfits']) {
    const name = '归档测试' + resource;
    const created = await (await write('/api/items', { name, color: '白', category: '上衣', cover: photo })).json();
    const item = created.snapshot.items.find((row: { name: string }) => row.name === name);
    const url = `/api/items/${item.id}`;
    const wear = resource.endsWith('wear-logs');
    const data = { date, itemIds: [item.id], ...(wear && { confirmed: true, photo }) };
    assert.equal((await write(resource, data, 'POST', peer)).status, 400);
    const { id, snapshot } = await (await write(resource, data)).json();
    assert.ok(id);
    const recordUrl = `${resource}/${id}`;
    assert.equal((await write(recordUrl, {}, 'PATCH', peer)).status, 404);
    assert.equal((await write(recordUrl, {}, 'DELETE', peer)).status, 404);
    const hidden = (await (await write(url + '?force=true', {}, 'DELETE')).json()).snapshot;
    assert.equal(hidden.items.some((row: { id: string }) => row.id === item.id), false);
    const archived = hidden.archivedItems.find((row: { id: string }) => row.id === item.id);
    assert.equal(archived.name, name);
    assert.equal(archived.cover, item.cover);
    assert.equal(archived.wears, wear ? 1 : 0);
    assert.ok(archived.archivedAt);
    assert.equal((await read(archived.cover)).status, 200);
    assert.equal((await read(archived.cover, peer)).status, 404);
    assert.deepEqual(await (await read('/api/items?archived=true', peer)).json(), []);
    assert.equal((await write('/api/wardrobe/suggestion/adopt', data)).status, 400);
    assert.equal((await write(url, { status: 'wearing' }, 'PATCH', peer)).status, 404);
    if (wear) {
      const image = snapshot.wearLogs.find((row: { id: string }) => row.id === id).photo;
      assert.equal((await read(image)).headers.get('cache-control'), 'private, no-store');
      assert.equal((await read(image, peer)).status, 404);
      assert.equal((await write(recordUrl, { ...data, photo: image, note: '保留归档关联' }, 'PATCH')).status, 200);
      assert.equal((await write(recordUrl, {}, 'DELETE')).status, 200);
      assert.equal((await read(image)).status, 404);
      assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).wears, 0);
    } else {
      assert.equal((await write(recordUrl, {}, 'DELETE')).status, 200);
    }
    const restored = (await (await write(url, { status: 'wearing' }, 'PATCH')).json()).snapshot;
    assert.equal(restored.items.find((row: { id: string }) => row.id === item.id).archivedAt, null);
    assert.equal((await write(url, {}, 'DELETE')).status, 200);
    assert.equal((await read(item.cover)).status, 200);
    assert.equal((await write(url + '?force=true', {}, 'DELETE')).status, 200);
    assert.equal((await read(item.cover)).status, 404);
  }
});
