import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { readWeather, weatherCredentials, weatherHost } from './adapters/weather.js';
import { seedIfEmpty } from './seed.js';

const dir = mkdtempSync(join(tmpdir(), 'ai-life-weather-'));
process.env.DATABASE_URL = 'file:' + join(dir, 'weather.sqlite');
delete process.env.WEATHER_URL;
delete process.env.QWEATHER_API_HOST;
delete process.env.QWEATHER_API_KEY;
execFileSync('npx', ['prisma', 'db', 'push', '--skip-generate'], { cwd: join(import.meta.dirname, '..'), stdio: 'pipe' });
const db = new PrismaClient();
await seedIfEmpty(db);
after(async () => { await db.$disconnect(); rmSync(dir, { recursive: true, force: true }); });
const app = createApp(db);
const host = 'demo.re.qweatherapi.com';
const secret = randomUUID();
async function send(path: string, body: object, method = 'POST', status = 200) {
  const response = await app.request('/api/' + path, {
    method, headers: { 'idempotency-key': randomUUID() }, body: JSON.stringify(body),
  });
  assert.equal(response.status, status);
  const raw = await response.text();
  assert.ok(!raw.includes(secret));
  return JSON.parse(raw);
}

test('QWeather hosts reject untrusted destinations and environment credentials stay paired', () => {
  for (const value of ['http://' + host, host + '/path', host + '.example.com', 'user@' + host, host + '?key=x', 'localhost']) {
    assert.equal(weatherHost(value), '');
  }
  process.env.QWEATHER_API_HOST = host;
  process.env.QWEATHER_API_KEY = secret;
  const empty = { weatherApiHost: '', weatherApiKey: '', weatherProvider: 'open-meteo' };
  assert.ok(weatherCredentials(empty)?.key === secret);
  assert.equal(weatherCredentials({ ...empty, weatherApiHost: 'another.re.qweatherapi.com' }), undefined);
  assert.equal(weatherCredentials({ ...empty, weatherProvider: 'open-meteo-only' }), undefined);
  delete process.env.QWEATHER_API_HOST;
  delete process.env.QWEATHER_API_KEY;
});

test('QWeather preview, save, refresh, cache, key preservation and explicit Open-Meteo fallback', async t => {
  const calls: string[] = [];
  const days = Array.from({ length: 7 }, (_, i) => '2026-12-' + (18 + i));
  t.mock.method(globalThis, 'fetch', async (input: URL, options: RequestInit) => {
    const url = new URL(input);
    calls.push(url.pathname);
    assert.ok(!url.href.includes(secret));
    assert.equal(options.redirect, 'error');
    const key = new Headers(options.headers).get('X-QW-Api-Key');
    if (url.hostname === host) {
      assert.ok(key === secret);
      if (url.pathname === '/geo/v2/city/lookup') {
        assert.equal(url.searchParams.get('location'), '哈尔滨');
        return Response.json({ code: '200', location: [{ id: '101050101' }] });
      }
      assert.equal(url.searchParams.get('location'), '101050101');
      if (url.pathname === '/v7/weather/now') return Response.json({ code: '200',
        now: { temp: '-8', feelsLike: '-15', humidity: '73', precip: '0', text: '晴', windSpeed: '12' } });
      assert.equal(url.pathname, '/v7/weather/7d');
      return Response.json({ code: '200', daily: days.map(fxDate => ({
        fxDate, tempMax: '-6', tempMin: '-13', humidity: '71', precip: '0.2', textDay: '雪', windSpeedDay: '20',
      })) });
    }
    assert.equal(key, null);
    if (url.hostname === 'geocoding-api.open-meteo.com') {
      assert.equal(url.searchParams.get('name'), '三亚');
      return Response.json({ results: [{ latitude: 18.25, longitude: 109.51 }] });
    }
    assert.equal(url.hostname, 'api.open-meteo.com');
    assert.equal(url.searchParams.get('latitude'), '18.25');
    assert.equal(url.searchParams.get('timezone'), 'auto');
    assert.match(url.searchParams.get('daily')!, /precipitation_sum/);
    return Response.json({
      current: { temperature_2m: 28, weather_code: 0, apparent_temperature: 30, precipitation: 0, wind_speed_10m: 4, relative_humidity_2m: 75 },
      daily: { time: days, temperature_2m_min: days.map(() => 21), temperature_2m_max: days.map(() => 31), precipitation_sum: [2] },
    });
  });
  const input = { city: '哈尔滨', apiHost: 'https://' + host + '/', apiKey: secret };
  const preview = await send('weather/check', input);
  assert.equal(preview.current.feelsLike, -15);
  assert.equal(preview.daily.length, 7);
  assert.deepEqual(preview.daily[0], { date: days[0], high: -6, low: -13, humidity: 71, precipitation: 0.2, windSpeed: 20, condition: '雪' });
  assert.equal((await db.profile.findFirstOrThrow()).weatherApiHost, '');
  assert.equal(await db.mutationReceipt.count(), 0);
  const saved = await send('weather', input, 'PUT');
  assert.deepEqual(saved.snapshot.weatherSettings, { configured: true, apiHost: host, provider: 'qweather' });
  await send('weather', { apiHost: host, apiKey: '' }, 'PUT');
  await send('weather', { apiHost: 'other.re.qweatherapi.com', apiKey: '' }, 'PUT', 400);
  await send('weather/check', { city: input.city });
  assert.equal(calls.length, 3);
  const refreshed = await send('weather/refresh', {});
  assert.equal(refreshed.snapshot.weatherLabel, '-8°C 晴');
  assert.equal(calls.length, 6);
  const cleared = await send('weather', { clear: true, city: '三亚' }, 'PUT');
  assert.equal(cleared.snapshot.weatherSettings.provider, 'open-meteo');
  assert.equal(cleared.snapshot.weatherOn, false);
  assert.ok(!(await db.profile.findFirstOrThrow()).weatherApiKey);
  const result = await send('weather/refresh', {});
  assert.equal(result.snapshot.weatherCity, '三亚');
  assert.equal(result.report.current.feelsLike, 30);
  assert.equal(result.report.daily[0].precipitation, 2);
  assert.equal(result.report.daily.length, 7);
  assert.equal(calls.length, 8);
});

test('failed requests do not expose upstream diagnostics or poison the cache', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(secret, { status: 403 }));
  for (let i = 0; i < 2; i++) {
    const result = await readWeather(undefined, '东京', { host, key: secret });
    assert.equal(result.weatherOn, false);
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  assert.equal(fetch.mock.callCount(), 2);
});

test('image generation and edits use the selected connection, redact keys and reject empty responses', async t => {
  const imageModel = { useSameEndpoint: false, baseUrl: 'https://image.invalid/v1', apiKey: secret, model: 'example-image' };
  const saved = await send('model', { baseUrl: 'https://chat.invalid/v1', model: 'example-chat', apiKey: 'chat-test', imageModel }, 'PUT');
  assert.equal(saved.snapshot.imageModel.configured, true);
  await send('model', { imageModel: { ...imageModel, apiKey: '' } }, 'PUT');
  let expected = 'image.invalid';
  let key: string | null = 'Bearer ' + secret;
  let empty = false;
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(new URL(url).hostname, expected);
    assert.ok(new Headers(options.headers).get('authorization') === key);
    assert.equal(options.redirect, 'error');
    if (url.endsWith('/models')) return Response.json({ data: [{ id: secret }, { id: 'safe' }] });
    if (url.endsWith('/images/edits')) {
      assert.ok(options.body instanceof FormData);
      assert.ok(options.body.get('image') instanceof Blob);
      assert.equal(options.body.get('model'), imageModel.model);
    } else {
      assert.ok(url.endsWith('/images/generations'));
      assert.equal(JSON.parse(String(options.body)).model, imageModel.model);
    }
    return Response.json({ data: empty ? [] : [{ b64_json: secret }] });
  });
  const check = (capability: string) => send('model/check', { capability });
  assert.deepEqual((await send('model/check', { capability: 'list', imageModel: {} })).models, ['safe']);
  await check('image_gen');
  await check('image_edit');
  expected = 'other.invalid';
  key = null;
  await send('model/check', { capability: 'image_gen', imageModel: { baseUrl: 'https://other.invalid' } });
  expected = 'chat.invalid';
  key = 'Bearer chat-test';
  await send('model', { imageModel: { useSameEndpoint: true } }, 'PUT');
  await check('image_gen');
  empty = true;
  assert.equal((await send('model/check', { capability: 'image_gen' }, 'POST', 502)).code, 'invalid_response');
});
