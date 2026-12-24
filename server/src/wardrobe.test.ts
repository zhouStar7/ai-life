import { wardrobePatch } from '../../web/src/wardrobePatch.js';
import { monthCounts } from '../../shared/calendar.js';
import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { adviseOutfit, adviceFromModel, outfitFromModel, outfitsFromModel } from './adapters/outfit.js';
import { defaultOccasion, resolveModelLook, adviseOutfitRules, isValidOutfitCombination, planOutfits } from '../../shared/wardrobe.js';
import { localDate } from './localDate.js';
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

test('workbench previews keep constraints local and offer only owned replacements', async () => {
  const preview = (route: string, input: object) =>
    json('/api/wardrobe/' + route, { method: 'POST', body: JSON.stringify(input) });
  const initial = await preview('suggestions', {});
  assert.equal(initial.status, 200);
  const looks: string[][] = initial.body.options.map((look: { itemIds: string[] }) => look.itemIds);
  assert.equal(looks.length, 3);
  assert.equal(new Set(looks.map(ids => [...ids].sort().join(','))).size, 3);
  const filtered = await preview('suggestions', {
    anchorItemId: 'w1', excludeItemIds: ['w5'], prompt: '降温加外套', weatherLabel: '8°C 阴',
  });
  assert.equal(filtered.status, 200);
  assert.ok(filtered.body.options.length);
  for (const { itemIds } of filtered.body.options) {
    assert.ok(itemIds.includes('w1') && itemIds.includes('w3') && !itemIds.includes('w5'));
  }
  const result = await preview('advise', { itemIds: looks[0], anchorItemId: 'w1' });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body.scores).sort(), ['color', 'occasion', 'silhouette', 'weather']);
  assert.ok(result.body.swaps.length);
  for (const swap of result.body.swaps) {
    assert.notEqual(swap.replaceItemId, 'w1');
    assert.ok(looks[0].includes(swap.replaceItemId));
    assert.ok(!looks[0].includes(swap.replacementItemId));
    assert.ok(SEED_ITEMS.some(item => item.id === swap.replacementItemId));
  }
  assert.equal((await preview('advise', { itemIds: ['not-owned'] })).status, 400);
  assert.deepEqual((await preview('suggestions', {})).body.options, initial.body.options);
});

test('invalid advice looks fail before model or fallback', async t => {
  const original = globalThis.fetch;
  let calls = 0;
  const baseUrl = 'https://model.example/v1';
  t.mock.method(globalThis, 'fetch', (url: string, init?: RequestInit) => {
    if (!String(url).startsWith(baseUrl)) return original(url, init);
    calls++;
    const content = JSON.stringify({ scores: { color: { comment: '协调' } } });
    return Promise.resolve(Response.json({ choices: [{ message: { content } }] }));
  });
  try {
    for (const config of [null, { baseUrl, model: 'test', apiKey: '' }]) {
      await db.profile.update({ where: { id: 'local' }, data: { modelBase: config?.baseUrl ?? '' } });
      for (const input of [
        { itemIds: ['w5'], excludeItemIds: [] },
        { itemIds: ['w1', 'w2', 'w5'], excludeItemIds: ['w5'] },
      ]) {
        assert.equal((await json('/api/wardrobe/advise', { method: 'POST', body: JSON.stringify(input) })).status, 400);
        await assert.rejects(adviseOutfit(config, SEED_ITEMS, input.itemIds, input), /Invalid outfit/);
        assert.equal(calls, 0);
      }
    }
    const valid = await adviseOutfit({ baseUrl, model: 'test', apiKey: '' }, SEED_ITEMS, ['w1', 'w2', 'w5']);
    assert.equal(valid.source, 'model');
    assert.equal(calls, 1);
  } finally {
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '' } });
  }
});

function assertRotation(ids: string[], first: string[]) {
  assert.ok(ids.length > 0);
  assert.ok(resolveModelLook(ids, new Map(SEED_ITEMS.map(item => [item.id, item]))));
  assert.notDeepEqual([...ids].sort(), [...first].sort());
}

test('outfit plan uses the closet, ignores wear frequency, and rotates', () => {
  const first = planOutfit(SEED_ITEMS, 0, true, '22°C 多云');
  assert.deepEqual(first.itemIds, ['w1', 'w2', 'w5']);
  assert.match(first.reason, /22°C 多云/);
  assert.deepEqual(planOutfit(SEED_ITEMS.map(item => ({ ...item, wears: 100 - item.wears })), 0, true, '22°C 多云').itemIds, first.itemIds);
  const second = planOutfit(SEED_ITEMS, 1, true, '22°C 多云');
  assertRotation(second.itemIds, first.itemIds);
  assert.deepEqual(planOutfit(SEED_ITEMS.map(item => ({ ...item, wears: 100 - item.wears })), 1, true, '22°C 多云').itemIds, second.itemIds);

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

  const automatic = await json('/api/wardrobe/suggestion');
  const explicit = await json('/api/wardrobe/suggestion?occasion=' + encodeURIComponent(defaultOccasion(localDate())));
  assert.deepEqual(automatic.body.itemIds, explicit.body.itemIds);
  const suggested = await json('/api/wardrobe/suggestion?occasion=');
  assert.deepEqual(suggested.body.itemIds, ['w1', 'w2', 'w5']);
  assert.doesNotMatch(suggested.body.reason, /实穿记录较少/);
  const refreshed = await json('/api/wardrobe/suggestion/refresh', { method: 'POST' });
  assert.equal(refreshed.status, 200);
  const next = await json('/api/wardrobe/suggestion?occasion=');
  assert.equal(next.status, 200);
  assertRotation(next.body.itemIds, suggested.body.itemIds);
  assert.doesNotMatch(next.body.reason, /实穿记录较少/);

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
    assert.equal((await json('/api/wardrobe/suggestion')).body.source, 'rules');
    modelAnswer = { itemIds: ['w1', 'w2', 'w5'], reason: '完整搭配' };
    const { body } = await json('/api/wardrobe/suggestion');
    assert.equal(body.source, 'model');
    assert.deepEqual(body.itemIds, ['w1', 'w2', 'w5']);
    assert.match(requestText, /w1/);
    assert.equal(requestText.includes('data:image/'), false);
    assert.equal((await json('/api/wardrobe/suggestion?avoid=w1&avoid=w2&avoid=w5')).body.source, 'rules');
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

test('dress, cold layers, bags and limited inventory use distinct slots', () => {
  const [top, pants, coat, shoe] = SEED_ITEMS;
  const dress = { ...top, category: '连衣裙', name: '长裙', id: 'dress' };
  const bag = { ...top, category: '包袋', name: '手袋', id: 'bag' };
  const knit = { ...top, name: '针织毛衣', id: 'knit' };
  assert.equal(isValidOutfitCombination([dress, pants]), false);
  assert.equal(isValidOutfitCombination([dress, top]), false);
  assert.equal(isValidOutfitCombination([dress, bag]), false);
  assert.equal(isValidOutfitCombination([dress, shoe, bag]), true);
  const cold = planOutfits([top, knit, pants, coat, shoe], { weatherLabel: '5°C 阴', prompt: '想叠穿' });
  assert.ok(cold.options.some(look => [top, knit, coat].every(item => look.itemIds.includes(item.id))));
  const limited = planOutfits([top, { ...shoe, status: 'archived' }]);
  assert.equal(limited.options.length, 1);
  assert.deepEqual(limited.options[0].itemIds, [top.id]);
  assert.ok(limited.options[0].missingSlots.includes('鞋'));
});

test('model looks are accepted whole or rejected, including incomplete looks', () => {
  const [top, pants, coat, shoe] = SEED_ITEMS;
  const ids = [top.id, pants.id, shoe.id];
  const invalid = [[...ids, 'unknown'], [...ids, coat.id], [...ids, shoe.id], ids.slice(0, 2), [shoe.id]];
  for (const itemIds of invalid) {
    assert.equal(outfitFromModel(JSON.stringify({ itemIds }), SEED_ITEMS, undefined, [coat.id]), null);
  }
  const outfits = [...invalid, ids].map(itemIds => ({ itemIds }));
  assert.deepEqual(outfitsFromModel(JSON.stringify({ outfits }), SEED_ITEMS, {
    excludeItemIds: [coat.id],
  }).map(look => look.itemIds), [ids]);
});

test('empty or unusable advice keeps rule attribution', () => {
  const ids = ['w1', 'w2', 'w5'];
  const fallback = adviseOutfitRules(SEED_ITEMS, ids);
  for (const scores of [{}, { color: {} }, { weather: { verdict: '未知', comment: ' ' } }]) {
    const parsed = adviceFromModel(JSON.stringify({ scores, summary: ' ', swaps: [{}] }), SEED_ITEMS, ids, fallback);
    assert.equal(parsed, null);
    assert.equal((parsed ?? fallback).source, 'rules');
  }
  assert.equal(adviceFromModel('{"scores":{"color":{"comment":"协调"}}}', SEED_ITEMS, ids, fallback)?.source, 'model');
});

test('5°C layers pair a base with outerwear and never two heavy sweaters', () => {
  const [top, pants, coat, shoe] = SEED_ITEMS;
  const inner = { ...top, name: '保暖打底衫', season: '冬' };
  const a = { ...inner, id: 'a', name: '长袖厚毛衣' };
  const b = { ...inner, id: 'b', name: '厚毛衣' };
  assert.equal(isValidOutfitCombination([a, b, pants, coat, shoe]), false);
  assert.equal(isValidOutfitCombination([inner, a, pants, coat, shoe]), true);
  const looks = planOutfits([inner, a, b, pants, coat, shoe], { weatherLabel: '5°C 阴' }).options;
  assert.ok(looks.some(look => look.itemIds.includes(inner.id) && look.itemIds.includes(coat.id)));
  assert.ok(looks.every(look => !(look.itemIds.includes(a.id) && look.itemIds.includes(b.id))));
});

test('calendar scopes days, notes, historical weather and storage', async () => {
  const date = '2024-02-29';
  const write = (path: string, data: unknown, method = 'PUT') => json(path, { method, body: JSON.stringify(data) });
  assert.equal(defaultOccasion('2024-02-29'), '通勤');
  assert.equal(defaultOccasion('2024-03-02'), '休闲');
  const entry = '/api/calendar/entries/' + date;
  await db.meal.create({ data: { id: 'calendar-meal', date, slot: '午餐', name: '面', time: '12:00', kcal: 300, fat: 5, protein: 10, carb: 50 } });
  await db.mealPlan.create({ data: { id: 'calendar-menu', date, slot: '午餐', title: '汤面' } });
  await db.trip.create({ data: { id: 'calendar-trip', title: '上海', transport: '火车', startDate: '2024-02-28', endDate: '2024-03-01',
    status: 'planned', dateLabel: '', tickets: '[]', timeline: '[]', packing: '[]' } });
  await write('/api/wardrobe/plans', { date, itemIds: ['w1'], title: '会议' }, 'POST');
  assert.equal((await write(entry, { occasion: '运动', note: '晨跑' })).status, 200);
  assert.equal((await write(entry, { occasion: '正式', note: '会议' })).status, 200);
  assert.equal((await json('/api/calendar?month=2024-13')).status, 400);
  assert.equal((await json('/api/calendar?month=2024-02')).body.days.length, 29);
  const log = await write('/api/wardrobe/wear-logs', { date, itemIds: ['w1'], confirmed: true, weatherSnapshot: '今日晴' }, 'POST');
  const days = (await json('/api/calendar?date=' + date)).body.days;
  assert.equal(days.length, 1);
  assert.deepEqual(days[0].entry, { date, occasion: '正式', note: '会议' });
  assert.equal(days[0].wearLogs[0].weatherSnapshot, null);
  assert.equal(days[0].outfitPlans[0].title, '会议');
  assert.equal(days[0].mealPlans[0].title, '汤面');
  assert.equal(days[0].meals[0].name, '面');
  assert.equal(days[0].trips[0].title, '上海');
  const app = createApp(db, { auth: true });
  const cookie = 'ailife=' + await openSession(db, 'wardrobe-peer');
  const peer = await app.request('/api/calendar?date=' + date, { headers: { cookie } });
  assert.deepEqual((await peer.json()).days[0], { date, entry: null, trips: [], outfitPlans: [], wearLogs: [], meals: [], mealPlans: [] });
  assert.equal((await write('/api/wardrobe/wear-logs/' + log.body.id, {}, 'DELETE')).status, 200);
  const binding = { homeLayoutId: 'home', homeRoomId: 'room', homeFurnitureId: 'cabinet' };
  const layoutJson = JSON.stringify({ rooms: [{ id: 'room' }], furniture: [
    { kind: 'wardrobe', id: 'cabinet', roomId: 'room' }, { kind: 'bed', id: 'bed', roomId: 'room' },
  ] });
  await db.homeLayout.create({ data: { id: 'home', name: '家', active: true, layoutJson } });
  for (const bad of [{ homeRoomId: 'other' }, { homeFurnitureId: 'bed' }, { homeLayoutId: 'inactive' }]) {
    assert.equal((await write('/api/items/w1', { ...binding, ...bad }, 'PATCH')).status, 400);
  }
  const draft = { ...binding, name: '测试衬衣', category: '上衣', color: '白色' };
  const invalid = { ...draft, homeFurnitureId: 'bed' };
  assert.equal((await write('/api/items', invalid, 'POST')).status, 400);
  assert.equal((await write('/api/items/batch', { items: [draft, invalid] }, 'POST')).status, 400);
  assert.equal(await db.wardrobeItem.count({ where: { name: draft.name } }), 0);
  assert.equal((await write('/api/items/w1', binding, 'PATCH')).status, 200);
  const other = await app.request('/api/snapshot', { headers: { cookie } });
  assert.equal(other.status, 200);
  assert.ok((await other.json()).items.every((row: { homeFurnitureId: string }) => row.homeFurnitureId !== 'cabinet'));
  const result = await write('/api/items/w1', { storageLocation: '  玄关  ' }, 'PATCH');
  const item = result.body.snapshot.items.find((row: { id: string }) => row.id === 'w1');
  assert.deepEqual([item.storageLocation, item.homeRoomId, item.homeFurnitureId], ['玄关', 'room', 'cabinet']);
  assert.equal(item.homeLayoutId, 'home');
  // The second scheme deliberately reuses both IDs. A stale client must not silently rebind.
  await db.homeLayout.update({ where: { id: 'home' }, data: { active: false } });
  await db.homeLayout.create({ data: { id: 'second', name: '新家', active: true, layoutJson } });
  const previous = await db.wardrobeItem.findUniqueOrThrow({ where: { id: 'w1' } });
  const current = { ...draft, homeLayoutId: 'second' };
  for (const homeLayoutId of [undefined, null, '', 42, 'unknown', 'home']) {
    const stale = { ...draft, homeLayoutId };
    assert.equal((await write('/api/items', stale, 'POST')).status, 400);
    assert.equal((await write('/api/items/batch', { items: [current, stale] }, 'POST')).status, 400);
    assert.equal((await write('/api/items/w1', stale, 'PATCH')).status, 400);
    assert.deepEqual(await db.wardrobeItem.findUnique({ where: { id: 'w1' } }), previous);
    assert.equal(await db.wardrobeItem.count({ where: { name: draft.name } }), 0);
  }
  const rebound = await write('/api/items/w1', { ...binding, homeLayoutId: 'second' }, 'PATCH');
  assert.equal(rebound.status, 200);
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: 'w1' } })).homeLayoutId, 'second');
  const cleared = await write('/api/items/w1', { homeRoomId: null, homeFurnitureId: null }, 'PATCH');
  assert.equal(cleared.body.snapshot.items.find((row: { id: string }) => row.id === 'w1').homeLayoutId, null);
});

test('frontend rename and photo retry preserve stale cabinet bindings without resubmitting them', async () => {
  const cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const room = { homeRoomId: 'same-room', homeFurnitureId: 'same-cabinet' };
  const layout = { rooms: [{ id: room.homeRoomId }], furniture: [
    { id: room.homeFurnitureId, roomId: room.homeRoomId, kind: 'wardrobe' },
  ] };
  await db.homeLayout.updateMany({ data: { active: false } });
  for (const id of ['old', 'live']) {
    await db.homeLayout.create({ data: { id, name: id, active: id === 'live', layoutJson: JSON.stringify(layout) } });
  }
  for (const [scenario, homeLayoutId] of [['switched', 'old'], ['deleted', 'live'], ['legacy', null]] as const) {
    const location = { ...room, homeLayoutId };
    await db.homeLayout.update({ where: { id: 'live' }, data: {
      layoutJson: JSON.stringify(scenario === 'deleted' ? { ...layout, furniture: [] } : layout),
    } });
    const created = await json('/api/items', { method: 'POST', body: JSON.stringify({
      name: '原名', category: '上衣', color: '白色', cover,
    }) });
    assert.equal(created.status, 200);
    const id = created.body.itemId;
    const path = '/api/items/' + id;
    await db.wardrobeItem.update({ where: { id }, data: location });
    const find = (snapshot: typeof created.body.snapshot) => snapshot.items.find((row: { id: string }) => row.id === id);
    const editing = find((await json('/api/snapshot')).body);
    const rename = wardrobePatch(editing, { ...editing, name: scenario });
    const renamed = await json(path, rename);
    assert.equal(renamed.status, 200);
    const saved = find(renamed.body.snapshot);
    assert.equal(saved.name, scenario);
    const retry = wardrobePatch(saved, { ...saved, cover, standardized: true, originalCover: saved.originalCover ?? '' });
    const retried = await json(path, retry);
    assert.equal(retried.status, 200);
    assert.equal(find(retried.body.snapshot).standardized, true);
    for (const request of [rename, retry]) {
      const payload = JSON.parse(request.body);
      for (const key of Object.keys(location)) assert.ok(!(key in payload));
    }
    const explicit = await json(path, { method: 'PATCH', body: JSON.stringify({ ...location, name: '拒绝' }) });
    assert.equal(explicit.status, 400);
    const stored = await db.wardrobeItem.findUniqueOrThrow({ where: { id } });
    assert.equal(stored.name, scenario);
    assert.equal(stored.homeLayoutId, homeLayoutId);
    assert.equal(stored.homeRoomId, room.homeRoomId);
    assert.equal(stored.homeFurnitureId, room.homeFurnitureId);
    const unbound = { homeLayoutId: null, homeRoomId: null, homeFurnitureId: null };
    const clear = await json(path, wardrobePatch(location, unbound));
    assert.equal(clear.status, 200);
    assert.equal(find(clear.body.snapshot).homeFurnitureId, null);
    if (scenario === 'switched') {
      const change = await json(path, wardrobePatch(unbound, { ...room, homeLayoutId: 'live' }));
      assert.equal(change.status, 200);
      assert.equal(find(change.body.snapshot).homeLayoutId, 'live');
    }
  }
});

test('month counts keep wardrobe and diet independent on shared dates and month boundaries', () => {
  const date = '2026-12-22';
  const wardrobe = monthCounts('2026-12', [{ date }, { date: '2027-01-01' }], [{ date }, { date }]);
  const diet = monthCounts('2026-12', [{ date }, { date }, { date: '2026-12-23' }], [{ date }]);
  assert.deepEqual([...wardrobe], [[date, { plans: 1, records: 2 }]]);
  assert.deepEqual([...diet], [[date, { plans: 2, records: 1 }], ['2026-12-23', { plans: 1, records: 0 }]]);
});

test('wear matching sends one photo, ranks only current active items and writes nothing', async () => {
  const mock = new Hono();
  let sent = '';
  const piece = { category: '上衣', color: '紫色', name: '秘密格纹衫', material: '麻', fit: '修身' };
  mock.post('/v1/chat/completions', async c => {
    sent = await c.req.text();
    const content = JSON.stringify([piece, { ...piece, category: '配饰', color: '紫色' }, {}]);
    return c.json({ choices: [{ message: { content } }] });
  });
  const provider = serve({ fetch: mock.fetch, port: 0, hostname: '127.0.0.1' });
  try {
    if (!provider.listening) await new Promise<void>(resolve => provider.once('listening', resolve));
    const address = provider.address();
    assert.ok(address && typeof address !== 'string');
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: `http://127.0.0.1:${address.port}/v1` } });
    for (let i = 0; i < 8; i++) {
      await db.wardrobeItem.create({ data: { ...piece, id: 'match-' + i, memberId: i === 0 ? 'peer' : 'local',
        status: i === 1 ? 'archived' : 'wearing', season: '春', occasion: '休闲', wears: 0, createdAt: localDate() } });
    }
    const before = await db.wardrobeItem.count();
    const logs = await db.wearLog.count();
    const image = 'data:image/png;base64,aaaa';
    const { status, body } = await json('/api/wardrobe/wear-logs/match', { method: 'POST', body: JSON.stringify({ image }) });
    assert.equal(status, 200);
    assert.equal(sent.split(image).length, 2);
    assert.doesNotMatch(sent, /秘密格纹衫|match-|白色牛津/);
    assert.equal(body.length, 2);
    assert.deepEqual(body[0].candidates.map((row: { id: string }) => row.id), ['match-2', 'match-3', 'match-4']);
    assert.deepEqual(body[1].candidates, []);
    const init = { method: 'POST', body: JSON.stringify({ image }) };
    const split = await json('/api/wardrobe/split', init);
    assert.equal(split.body.drafts.length, 2);
    const copied = await json('/api/wardrobe/replica', init);
    assert.equal(copied.body.itemIds[0], 'match-2');
    assert.ok(!copied.body.itemIds.includes('match-0') && !copied.body.itemIds.includes('match-1'));
    assert.equal(await db.wardrobeItem.count(), before);
    assert.equal(await db.wearLog.count(), logs);
  } finally {
    provider.close();
    await db.wardrobeItem.deleteMany({ where: { id: { startsWith: 'match-' } } });
    await db.profile.update({ where: { id: 'local' }, data: { modelBase: '' } });
  }
});

test('style ranking only rewards the replacement in its own scene', async () => {
  const { rank } = await import('./styleLearning.js');
  const looks = [{itemIds:['shirt','old']},{itemIds:['shirt','new']}];
  const signals = [{occasion:'通勤',kind:'替换',itemIds:'["new"]'}];
  assert.deepEqual(rank(looks,signals,'休闲'),looks);
  assert.equal(rank(looks,signals,'通勤')[0],looks[1]);
  assert.equal(rank(looks,[...signals,{occasion:'通勤',kind:'实穿',itemIds:'["old"]'}],'通勤')[0],looks[0]);
});

test('profile toggles, manual plan priority and preference correction are member scoped', async () => {
  const path = '/api/wardrobe/profile';
  const data = {gender:'',occupation:'设计',age:30,workEnvironment:'室内',lifestyle:'步行',occasions:'休闲、通勤',today:true,tomorrow:false};
  const save = (today:boolean) => json(path,{method:'PUT',body:JSON.stringify({...data,today})});
  assert.equal((await save(true)).status,200);
  assert.equal((await json(path)).body.occupation,'设计');
  const date = localDate();
  const item = await db.wardrobeItem.findFirstOrThrow({where:{memberId:'local',status:{not:'archived'}}});
  const plan = await db.outfitPlan.create({data:{id:'manual-m7',date,itemIds:JSON.stringify([item.id]),occasion:'正式'}});
  const home = await json('/api/wardrobe/home');
  assert.equal(home.body.length,1);
  assert.equal(home.body[0].title,item.name);
  assert.equal(home.body[0].occasion,'正式');
  assert.deepEqual(await db.outfitPlan.findUnique({where:{id:plan.id}}),plan);
  await save(false);
  assert.deepEqual((await json('/api/wardrobe/home')).body,[]);
  await db.styleSignal.createMany({data:[{id:'peer-m7',memberId:'peer',kind:'收藏'},{id:'local-m7',kind:'采纳'}]});
  const remove = (id:string) => json('/api/wardrobe/preferences/'+id,{method:'DELETE'});
  await remove('local-m7');
  assert.equal(await db.styleSignal.count({where:{id:'local-m7'}}),0);
  await remove('all');
  assert.equal((await json(path)).body.signals.length,0);
  assert.equal(await db.styleSignal.count({where:{id:'peer-m7'}}),1);
});

test('M8 product previews never fetch untrusted hosts, preserve five sources and fall back to editable text', async () => {
  const { productImport } = await import('./adapters/productImport.js');
  for (const [domain, channel] of [['tb.cn','淘宝'],['tmall.com','天猫'],['jd.com','京东'],['douyin.com','抖音'],['xhslink.com','小红书']]) {
    const result = await productImport('白色衬衫 https://' + domain + '/item', {
      lookupFn: async () => ['127.0.0.1'], fetchFn: async () => { throw Error('blocked'); },
    });
    assert.equal(result.drafts[0].purchaseChannel, channel);
    assert.equal(result.drafts[0].category, '上衣');
    assert.equal(result.drafts[0].color, '白色');
  }
  assert.equal((await productImport('https://jd.com.invalid/a')).drafts[0].sourceUrl, '');
});

test('M8 replica uses each owned item once and reports missing pieces', async () => {
  const { replica } = await import('./adapters/outfitReplica.js');
  const piece = { category: '上衣' as const, name: '衬衫', color: '黑色', fit: '修身', material: '棉', style: '通勤', detail: '', occasion: '通勤', season: '四季' };
  const look = replica([piece,piece], [{ ...piece, id: 'owned', color: '白色' }], { lifestyle: '通勤' });
  assert.deepEqual(look.itemIds, ['owned']);
  assert.match(look.differences.join(''), /白色.*缺件/);
  assert.match(look.fit, /相符/);
});

test('M8 archive edits validate fields and travel revisions leave calendar and wear logs independent', async t => {
  const write = (url: string, data: unknown, method = 'POST') => json(url, { method, body: JSON.stringify(data) });
  const item = await db.wardrobeItem.findFirstOrThrow({ where: { status: 'wearing' } });
  const fields = { brand: '棉', tempMin: 0, tempMax: 35, comfort: 5, careInfo: '手洗', sizeInfo: 'S' };
  assert.equal((await write('/api/items/' + item.id, fields, 'PATCH')).status, 200);
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({where:{id:item.id}})).tempMin, 0);
  assert.equal((await write('/api/items/' + item.id, { liking: 7 }, 'PATCH')).status, 400);
  const patch = (data: object) => write('/api/items/' + item.id, data, 'PATCH');
  assert.equal((await patch({ tempMin: 36 })).status, 400);
  assert.equal((await patch({ tempMax: -1 })).status, 400);
  assert.equal((await patch({ tempMax: 0 })).status, 200);
  assert.equal((await patch({ tempMin: 1 })).status, 400);
  assert.equal((await patch({ tempMax: null })).status, 200);
  assert.equal((await patch({ tempMin: 10 })).status, 200);
  assert.equal((await patch({ tempMin: null, tempMax: 0 })).status, 200);
  const updated = await db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } });
  assert.deepEqual([updated.tempMin,updated.tempMax], [null,0]);
  const trip = await db.trip.findFirstOrThrow();
  const logs = await db.wearLog.findMany();
  const original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url: string | URL, init?: RequestInit) => {
    if (String(url).startsWith(base)) return original(url, init);
    const target = new URL(url);
    if (target.searchParams.get('name') === '上海') return Response.json({ results: [{ latitude: 31, longitude: 121 }] });
    if (target.searchParams.get('latitude') === '31') return Response.json({
      current: { temperature_2m: 18, weather_code: 0 },
      daily: { time: ['2030-01-01','2030-01-02','2030-01-03'], temperature_2m_min: [11,12,13],
        temperature_2m_max: [20,21,22], weather_code: [0,0,0] },
    });
    return Response.json({ results: [] });
  });
  const apply = async (city: string, startDate: string, endDate: string) => {
    const preview = await write('/api/trips/outfit-preview', { tripId: trip.id, city, startDate, endDate });
    assert.equal(preview.status, 200);
    if (city === '上海') {
      assert.equal(preview.body.days.length, 3);
      for (const [i, day] of preview.body.days.entries()) {
        assert.ok(day.weatherSummary.startsWith('上海 · ' + (11 + i) + '–' + (20 + i) + '°C'));
      }
      assert.equal(preview.body.days[0].title, '保留');
      assert.deepEqual(preview.body.days[0].itemIds, [item.id]);
    } else assert.match(preview.body.days.at(-1).weatherSummary, /待临近更新/);
    const result = await write('/api/trips/' + trip.id + '/outfits', { token: preview.body.token });
    assert.equal(result.status, 200);
    return db.outfitPlan.findMany({ where: { tripId: trip.id, source: 'travel-daily' }, orderBy: { date: 'asc' } });
  };
  const first = await apply('杭州','2030-01-01','2030-01-03');
  assert.equal(first.length, 3);
  assert.match(first[0].weatherSummary, /^杭州/);
  assert.equal((await write('/api/wardrobe/plans/' + first[0].id, { title: '保留' }, 'PATCH')).status, 200);
  const previewInput = { tripId: trip.id, city: '上海', startDate: '2030-01-01', endDate: '2030-01-03' };
  const stale = await write('/api/trips/outfit-preview', previewInput);
  assert.equal((await write('/api/wardrobe/plans/' + first[0].id, {
    source: 'manual', tripId: null, itemIds: [item.id], title: '保留',
  }, 'PATCH')).status, 200);
  assert.equal((await write('/api/trips/' + trip.id + '/outfits', { token: stale.body.token })).status, 409);
  const fresh = await write('/api/trips/outfit-preview', previewInput);
  assert.equal(fresh.body.days.length, 3);
  assert.equal(fresh.body.days[0].source, 'travel-edited');
  assert.deepEqual(fresh.body.days[0].itemIds, [item.id]);
  for (let i = 0; i < 2; i++) {
    assert.equal((await apply('上海','2030-01-01','2030-01-03')).length, 2);
    const persisted = await db.outfitPlan.findUniqueOrThrow({ where: { id: first[0].id } });
    assert.equal(persisted.weatherSummary, fresh.body.days[0].weatherSummary);
    assert.match(persisted.weatherSummary, /^上海 · 11–20°C/);
    assert.equal(persisted.source, 'travel-edited');
    assert.equal(persisted.title, '保留');
    assert.deepEqual(JSON.parse(persisted.itemIds), [item.id]);
    assert.deepEqual(await db.wearLog.findMany(), logs);
    assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).wears, item.wears);
    assert.equal(await db.outfitPlan.count({ where: { tripId: trip.id, date: { gte: '2030-01-01', lte: '2030-01-03' } } }), 3);
  }
  const next = await apply('北京','2030-01-02','2030-01-04');
  assert.equal(next[0].id, first[1].id);
  assert.match(next[0].weatherSummary, /北京/);
  assert.equal((await db.outfitPlan.findUniqueOrThrow({ where: { id: first[0].id } })).title, '保留');
  assert.deepEqual(await db.wearLog.findMany(), logs);
  assert.equal((await db.wardrobeItem.findUniqueOrThrow({ where: { id: item.id } })).wears, item.wears);
});

test('M8 forecast layers, shared shoes and rotation stay consistent across date shifts', async () => {
  const { travelLooks, tripDays } = await import('./tripPlan.js');
  const dates = tripDays('2030-12-31', '2031-01-02');
  const items = ['上衣','上衣','裤装','鞋','外套'].map((category,i) => ({
    id: String(i), name: category, category, occasion: '通勤', season: '四季',
  }));
  const forecast = dates.map((date,i) => ({ date, low: i ? 24 : 10, high: i ? 31 : 16,
    condition: i ? '晴' : '雨', precipitation: null, windSpeed: null, humidity: null }));
  const days = travelLooks(dates, '杭州', forecast, items, '出差');
  assert.ok(days[0].itemIds.includes('4') && !days[1].itemIds.includes('4'));
  assert.ok(days.every(d => d.itemIds.includes('3') && d.itemIds.includes('2')));
  assert.notDeepEqual(days[1].itemIds, days[2].itemIds);
  assert.deepEqual(days.slice(1), travelLooks(dates.slice(1), '杭州', forecast, items, '出差'));
});

test('M8 validates product hosts and all DNS results before each redirect', async () => {
  const { productImport } = await import('./adapters/productImport.js');
  const { safeFetchText, BlockedUrlError } = await import('./adapters/recipeImport.js');
  let requests = 0;
  const lookupFn = async () => ['93.184.216.34'];
  const fetchFn = async () => {
    requests++;
    return Response.redirect('https://other.example/item');
  };
  for (const url of ['https://jd.com.invalid/', 'https://user@jd.com/', 'https://jd.com:8080/', 'https://127.0.0.1/'])
    await productImport(url, { lookupFn, fetchFn });
  assert.equal(requests, 0);
  await productImport('https://item.jd.com/123', { lookupFn, fetchFn });
  assert.equal(requests, 1);
  for (const privateIp of ['::1', '::ffff:7f00:1', '127.0.0.1', '169.254.169.254', '2001:db8::1']) {
    await assert.rejects(safeFetchText('https://jd.com/', {
      lookupFn: async () => ['93.184.216.34', privateIp], fetchFn,
    }), BlockedUrlError);
  }
  assert.equal(requests, 1);
  let resolutions = 0;
  await assert.rejects(safeFetchText('https://jd.com/', {
    lookupFn: async () => ++resolutions === 1 ? ['93.184.216.34'] : ['10.0.0.1'],
    fetchFn: async () => { requests++; return Response.redirect('https://jd.com/next'); },
  }), BlockedUrlError);
  assert.equal(requests, 2);
});

test('M8 HTTPS transport connects to the approved address, retaining Host and TLS server name', async t => {
  const { default: https } = await import('node:https');
  const { safeFetchText } = await import('./adapters/recipeImport.js');
  const seen: unknown[] = [];
  t.mock.method(https, 'request', (options: import('node:https').RequestOptions) => {
    seen.push([options.hostname, options.servername, options.headers, options.agent]);
    throw new Error('stop before network');
  });
  let queries = 0;
  await assert.rejects(safeFetchText('https://item.jd.com/123', {
    lookupFn: async () => ++queries === 1 ? ['93.184.216.34'] : ['127.0.0.1'],
  }), /stop before network/);
  assert.equal(queries, 1);
  assert.equal(seen.length, 1);
  assert.deepEqual((seen[0] as unknown[]).slice(0,2), ['93.184.216.34','item.jd.com']);
  assert.equal(((seen[0] as unknown[])[2] as Record<string,string>).Host, 'item.jd.com');
  assert.equal((seen[0] as unknown[])[3], false);
});

test('wishlist isolates photos, previews and purchases, moving one item exactly once', async () => {
  const app = createApp(db, { auth: true });
  const owner = 'ailife=' + await openSession(db, 'local');
  const peer = 'ailife=' + await openSession(db, 'wardrobe-peer');
  const request = (path: string, body?: unknown, cookie = owner) => app.request(path, {
    method: body ? 'POST' : 'GET',
    headers: { cookie, 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(body),
  });
  const cover = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4hQAAAAASUVORK5CYII=';
  const name = '待购秋衣';
  const count = await db.wardrobeItem.count();
  assert.equal((await request('/api/wishlist', { name, category: '上衣', color: '白', cover, price: '123.45', material: '棉' })).status, 200);
  const wish = await db.wishlistItem.findFirstOrThrow({ where: { name } });
  assert.equal(await db.wardrobeItem.count(), count);
  const base = '/api/wishlist/' + wish.id;
  assert.equal((await request(base + '/photo', undefined, peer)).status, 404);
  const image = await request(base + '/photo');
  assert.equal(image.headers.get('cache-control'), 'private, no-store');
  assert.equal(image.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(image.status, 200);
  assert.equal((await request('/api/wishlist/compare', { ids: [wish.id] }, peer)).status, 404);
  assert.equal((await request('/api/wishlist/compare', { ids: [wish.id] })).status, 200);
  assert.equal((await request(base + '/purchase', {}, peer)).status, 404);
  assert.equal((await request(base + '/purchase', {})).status, 200);
  assert.equal((await request(base + '/purchase', {})).status, 404);
  const saved = await db.wardrobeItem.findFirstOrThrow({ where: { name } });
  assert.equal(saved.priceCents, 12345n);
  assert.equal(saved.material, '棉');
  assert.equal(saved.cover, wish.cover);
  assert.equal(saved.originalCover, wish.originalCover);
  assert.equal(await db.wardrobeItem.count(), count + 1);
  assert.equal(await db.wishlistItem.count({ where: { id: wish.id } }), 0);
});

test('idle review counts distinct in-season confirmed days after acquisition only', async () => {
  const { idleAudit } = await import('./wardrobeAudit.js');
  const item = await db.wardrobeItem.findFirstOrThrow();
  const items = ['a', 'b'].map(id => ({ ...item, id, createdAt: '2026-06-01', season: '夏' }));
  const logs = Array.from({ length: 10 }, (_, i) => ({
    id: String(i), memberId: 'local', date: '2026-06-' + String(i + 1).padStart(2, '0'),
    confirmed: true, itemIds: '["a"]', photo: '', weatherSnapshot: null, occasion: '', note: '',
  }));
  const review = (data: typeof logs) => idleAudit(items, data, '夏', '2026-12-01');
  assert.match(review([...logs.slice(1), logs[1], { ...logs[0], confirmed: false },
    { ...logs[0], date: '2026-10-01' }])[0].advice, /缺少记录/);
  const invalid = ['2026-06-31', '2026-07-00', '2026-07-1', '2026-07-01T12:00:00']
    .map(date => ({ ...logs[0], date }));
  const sparse = review([...logs.slice(1), ...invalid]);
  assert.equal(sparse[0].days, 9);
  assert.match(sparse[0].advice, /缺少记录/);
  assert.deepEqual(review([...logs, { ...logs[0], date: '2026-06-31', itemIds: '["b"]' }]), review(logs));
  assert.deepEqual(review(logs).map(row => row.id), ['b']);
  assert.equal(review(logs)[0].days, 10);
  assert.deepEqual(idleAudit(items, logs, '冬'), []);
});
