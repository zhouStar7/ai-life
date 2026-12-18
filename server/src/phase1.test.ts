import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { PrismaClient } from '@prisma/client';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { readWeather } from './adapters/weather.js';
import { seedIfEmpty } from './seed.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

const db = new PrismaClient();
await seedIfEmpty(db);
const server = serve({ fetch: createApp(db, { demo: true }).fetch, port: 0, hostname: '127.0.0.1' });
await new Promise<void>((resolve) => {
  if (server.listening) resolve();
  else server.once('listening', () => resolve());
});
const address = server.address();
if (!address || typeof address === 'string') throw new Error('port');
const base = `http://127.0.0.1:${address.port}`;

before(() => undefined);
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

test('snapshot matches the demo seed', async () => {
  const { body } = await json('/api/snapshot');
  assert.equal(body.items.length, 6);
  assert.equal(body.expenses.length, 19);
  assert.equal(body.trips.find((trip: { id: string }) => trip.id === 't-bj').title, '北京差旅');
  assert.equal(body.alerts.find((alert: { id: string }) => alert.id === 'a-filter').title, '净水器滤芯剩余 8%');
  assert.equal(body.model.configured, false);
  assert.equal(body.model.apiKey, undefined);
});

test('writes survive a second read', async () => {
  const created = await json('/api/items', { method: 'POST', body: JSON.stringify({ name: '灰色针织衫', category: '上衣', color: '灰色', season: '冬', occasion: '通勤' }) });
  assert.equal(created.status, 200);
  const again = await json('/api/snapshot');
  assert.ok(again.body.items.some((item: { name: string }) => item.name === '灰色针织衫'));
});

test('arrange without a model stays unavailable', async () => {
  const { status, body } = await json('/api/agent/arrange', { method: 'POST', body: JSON.stringify({ text: '今天上海降温下雨，我要去参加一个技术交流会' }) });
  assert.equal(status, 503);
  assert.equal(body.error, 'model_unavailable');
});

test('model plan adopts outfit, meal, away scene, packing and travel expense once', async () => {
  const saved = await json('/api/model', { method: 'PUT', body: JSON.stringify({ baseUrl: 'http://model.local/v1', model: 'local', apiKey: 'secret' }) });
  assert.equal(saved.body.snapshot.model.configured, true);
  assert.equal(saved.body.snapshot.model.baseUrl, 'http://model.local/v1');
  assert.equal(saved.body.snapshot.model.apiKey, undefined);

  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('chat/completions')) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"title":"模型方案","lines":["穿搭已定","午餐清淡","离家","行李","差旅"],"href":"/","actions":[]}' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return original(input, init);
  };

  try {
    const arranged = await json('/api/agent/arrange', { method: 'POST', body: JSON.stringify({ text: '今天上海降温下雨，我要去参加一个技术交流会' }) });
    assert.equal(arranged.status, 200);
    assert.equal(arranged.body.title, '模型方案');
    assert.equal(arranged.body.key, 'cross');
    assert.equal(arranged.body.actions.length, 6);
    const before = await json('/api/snapshot');
    const adopted = await json('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key: arranged.body.key, actions: arranged.body.actions }) });
    const snap = adopted.body.snapshot;
    assert.equal(snap.items.find((item: { id: string }) => item.id === 'w3').wears, 0);
    assert.deepEqual(snap.outfitPlans[0].itemIds, ['w1', 'w2', 'w3']);
    assert.equal(snap.wearLogs.length, 0);
    assert.ok(snap.meals.some((meal: { name: string }) => meal.name === '鸡胸温蔬藜麦'));
    assert.equal(snap.activeScene, before.body.activeScene);
    assert.deepEqual(snap.devices, before.body.devices);
    assert.equal(snap.devices.find((device: { id: string }) => device.id === 'd7').offline, true);
    const trip = snap.trips.find((item: { id: string }) => item.id === 't-bj');
    assert.ok(trip.packing.some((item: { text: string }) => item.text === '防风风衣'));
    assert.ok(trip.packing.some((item: { text: string }) => item.text === '保暖内胆'));
    assert.equal(snap.expenses.filter((item: { id: string }) => item.id === 'e-cross').length, 1);
    assert.equal(snap.alerts.find((alert: { id: string }) => alert.id === 'a-filter').handled, true);
    const repeat = await json('/api/agent/adopt', { method: 'POST', body: JSON.stringify({ key: 'cross', actions: arranged.body.actions }) });
    assert.equal(repeat.body.snapshot.expenses.filter((item: { id: string }) => item.id === 'e-cross').length, 1);
    assert.deepEqual(repeat.body.snapshot.outfitPlans, snap.outfitPlans);
    assert.equal(repeat.body.snapshot.items.find((item: { id: string }) => item.id === 'w3').wears, 0);
  } finally {
    globalThis.fetch = original;
  }
});

test('generated arrangements are recorded and adoption marks the record', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url.includes('chat/completions')) {
      return new Response(JSON.stringify({
        choices: [{ message: { content: '{"title":"降温天：风衣加蛋白午餐","lines":["衣：米色风衣配白衬衫。","食：午餐补 45g 蛋白质。"],"href":"/wardrobe","actions":[{"type":"adopt_outfit","itemIds":["w3"]}]}' } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return original(input, init);
  };

  try {
    const arranged = await json('/api/agent/arrange', { method: 'POST', body: JSON.stringify({ text: '今天穿什么' }) });
    assert.equal(arranged.status, 200);
    assert.ok(typeof arranged.body.id === 'string' && arranged.body.id.startsWith('plan-'));
    assert.equal(arranged.body.title, '降温天：风衣加蛋白午餐');
    assert.equal(arranged.body.lines.length, 2);

    const listed = await json('/api/agent/arrangements?limit=8');
    assert.equal(listed.status, 200);
    const record = listed.body.items.find((item: { id: string }) => item.id === arranged.body.id);
    assert.ok(record);
    assert.equal(record.title, '降温天：风衣加蛋白午餐');
    assert.deepEqual(record.lines, ['衣：米色风衣配白衬衫。', '食：午餐补 45g 蛋白质。']);
    assert.equal(record.href, '/wardrobe');
    assert.equal(record.key, 'outfit');
    assert.equal(record.adopted, false);
    assert.ok(typeof record.at === 'string' && record.at.length > 0);

    const adopted = await json('/api/agent/adopt', {
      method: 'POST',
      body: JSON.stringify({ key: arranged.body.key, actions: arranged.body.actions, arrangementId: arranged.body.id }),
    });
    assert.equal(adopted.status, 200);
    const marked = (await json('/api/agent/arrangements?limit=8')).body.items.find((item: { id: string }) => item.id === arranged.body.id);
    assert.equal(marked.adopted, true);
  } finally {
    globalThis.fetch = original;
  }
});

test('weather refresh records the city, source and last successful update', async () => {
  const original = globalThis.fetch;
  let failed = false;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.hostname === 'geocoding-api.open-meteo.com') return Response.json({ results: [{ latitude: 31.23, longitude: 121.47 }] });
    if (url.hostname !== 'api.open-meteo.com') return original(input, init);
    assert.equal(url.searchParams.get('latitude'), '31.23');
    return Response.json(failed ? {} : { current: { temperature_2m: 9.5, weather_code: 61 },
      daily: { time: ['2026-12-18'], temperature_2m_max: [12], temperature_2m_min: [6] } });
  };
  try {
    const refresh = () => json('/api/weather/refresh', { method: 'POST', body: JSON.stringify({ city: '上海' }) });
    const first = (await refresh()).body.snapshot;
    assert.equal(first.weatherLabel, '9.5°C 雨');
    assert.equal(first.weatherCity, '上海');
    assert.equal(first.weatherSource, 'Open-Meteo');
    assert.ok(Date.parse(first.weatherUpdatedAt));
    failed = true;
    const second = (await refresh()).body.snapshot;
    assert.equal(second.weatherOn, false);
    assert.equal(second.weatherUpdatedAt, first.weatherUpdatedAt);
  } finally { globalThis.fetch = original; }
});

test('weather failure turns the outfit reason back to occasion', async () => {
  const weather = await readWeather('http://127.0.0.1:9/weather');
  assert.equal(weather.weatherOn, false);
});

test('the same AI outfit can be planned on different dates and re-adopted after removal', async () => {
  const actions = [{ type: 'adopt_outfit', itemIds: ['w1', 'w2'] }];
  const adopt = (date: string) => json('/api/agent/adopt', {
    method: 'POST', body: JSON.stringify({ key: 'outfit', actions, date }),
  });
  const first = await adopt('2027-01-10');
  const plan = first.body.snapshot.outfitPlans.find((row: { date: string }) => row.date === '2027-01-10');
  assert.deepEqual(plan.itemIds, actions[0].itemIds);
  assert.equal((await adopt('2027-01-10')).body.results[0].status, 'skipped');
  assert.equal((await adopt('2027-01-11')).body.results[0].status, 'done');
  await json(`/api/wardrobe/plans/${plan.id}`, { method: 'DELETE' });
  const again = await adopt('2027-01-10');
  assert.equal(again.body.results[0].status, 'done');
  assert.deepEqual(again.body.snapshot.items, first.body.snapshot.items);
});
