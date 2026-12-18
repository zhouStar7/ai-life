import { execSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-voice-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

type MockState = { entity_id: string; state: string; attributes: Record<string, unknown> };
const states = new Map<string, MockState>([
  ['light.living_main', { entity_id: 'light.living_main', state: 'on', attributes: { friendly_name: '客厅主灯', brightness: 128 } }],
  ['climate.living_ac', { entity_id: 'climate.living_ac', state: 'cool', attributes: { friendly_name: '客厅空调', current_temperature: 25, temperature: 24 } }],
  ['lock.front_door', { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: '入户门锁' } }],
  ['switch.nas_plug', { entity_id: 'switch.nas_plug', state: 'on', attributes: { friendly_name: 'NAS 插座' } }],
  ['sensor.living_temp', { entity_id: 'sensor.living_temp', state: '24.6', attributes: { friendly_name: '客厅温度', device_class: 'temperature', unit_of_measurement: '°C' } }],
  ['sensor.living_hum', { entity_id: 'sensor.living_hum', state: '51', attributes: { friendly_name: '客厅湿度', device_class: 'humidity', unit_of_measurement: '%' } }],
  ['scene.away', { entity_id: 'scene.away', state: 'unknown', attributes: { friendly_name: '离家' } }],
]);

const haCalls: { url: string; body: Record<string, unknown> }[] = [];
const ha = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString();
  const url = req.url || '';
  if (url === '/api/states') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([...states.values()]));
    return;
  }
  if (url.startsWith('/api/states/')) {
    const id = decodeURIComponent(url.slice('/api/states/'.length));
    const found = states.get(id);
    res.setHeader('content-type', 'application/json');
    if (!found) { res.statusCode = 404; res.end('{}'); return; }
    res.end(JSON.stringify(found));
    return;
  }
  if (url === '/api/template') {
    res.setHeader('content-type', 'text/plain');
    res.end('light.living_main||客厅\nclimate.living_ac||客厅\nlock.front_door||玄关\nswitch.nas_plug||书房\nsensor.living_temp||客厅\nsensor.living_hum||客厅\n');
    return;
  }
  if (url.startsWith('/api/services/')) {
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    haCalls.push({ url, body });
    const id = String(body.entity_id ?? '');
    const cur = states.get(id);
    if (cur) {
      if (url === '/api/services/light/turn_on') {
        cur.state = 'on';
        if (typeof body.brightness_pct === 'number') cur.attributes.brightness = Math.round((body.brightness_pct / 100) * 255);
      } else if (url === '/api/services/light/turn_off') {
        cur.state = 'off';
      }
    }
    res.setHeader('content-type', 'application/json');
    res.end('[]');
    return;
  }
  res.setHeader('content-type', 'application/json');
  res.end('[]');
});

await new Promise<void>((resolve) => ha.listen(0, '127.0.0.1', () => resolve()));
const haAddr = ha.address();
if (!haAddr || typeof haAddr === 'string') throw new Error('ha');
const haBase = `http://127.0.0.1:${haAddr.port}`;

const db = new PrismaClient();
await seedIfEmpty(db);
const server = serve({ fetch: createApp(db, { demo: true }).fetch, port: 0, hostname: '127.0.0.1' });
await new Promise<void>((resolve) => {
  if (server.listening) resolve();
  else server.once('listening', () => resolve());
});
const addr = server.address();
if (!addr || typeof addr === 'string') throw new Error('port');
const base = `http://127.0.0.1:${addr.port}`;

after(async () => {
  server.close();
  ha.close();
  await db.$disconnect();
});

async function apiJson(pathname: string, init?: RequestInit) {
  const res = await fetch(`${base}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: await res.json() };
}

test('V1/V2 voice gateway supports home-mate OpenAI API (JSON + SSE), L1 fast path, L2 15s confirm, and L3 hard block', async () => {
  await apiJson('/api/home', { method: 'PUT', body: JSON.stringify({ baseUrl: haBase, token: 'ha-token' }) });
  await apiJson('/api/home/sync', { method: 'POST' });
  await apiJson('/api/home/preferences/switch.nas_plug', {
    method: 'PATCH',
    body: JSON.stringify({ safetyLevel: 'protected' }),
  });

  // Model list for home-mate
  const models = await apiJson('/api/voice/v1/models');
  assert.equal(models.status, 200);
  assert.equal(models.body.data[0].id, 'ai-life-butler');

  // L1 fast path via OpenAI chat/completions (non-stream)
  haCalls.length = 0;
  const lightTurn = await apiJson('/api/voice/v1/chat/completions', {
    method: 'POST',
    body: JSON.stringify({
      model: 'ai-life-butler',
      messages: [{ role: 'user', content: '把客厅主灯亮度调到 70%' }],
    }),
  });
  assert.equal(lightTurn.status, 200);
  assert.match(lightTurn.body.choices[0].message.content, /客厅主灯/);
  assert.equal(haCalls.some((c) => c.url === '/api/services/light/turn_on' && c.body.brightness_pct === 70), true);

  // Environment query via OpenAI streaming SSE (home-mate streaming TTS mode)
  const streamRes = await fetch(`${base}/api/voice/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model: 'ai-life-butler',
      stream: true,
      messages: [{ role: 'user', content: '客厅现在多少度' }],
    }),
  });
  assert.equal(streamRes.status, 200);
  const sseBody = await streamRes.text();
  assert.match(sseBody, /24\.6/);
  assert.match(sseBody, /\[DONE\]/);

  // L3 hard block on lock unlock and protected NAS plug
  haCalls.length = 0;
  const lockAttempt = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '解锁入户门锁', source: 'simulator' }),
  });
  assert.equal(lockAttempt.body.safetyBlocked, 'L3');
  assert.equal(haCalls.length, 0);

  const nasAttempt = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '关掉 NAS 插座', source: 'simulator' }),
  });
  assert.equal(nasAttempt.body.safetyBlocked, 'L3');
  assert.equal(haCalls.length, 0);

  // L2 15-second verbal confirmation for scene
  const awayAsk = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '开离家模式', source: 'simulator', sessionId: 'sim-1' }),
  });
  assert.ok(awayAsk.body.pendingConfirmationId);
  assert.equal(haCalls.length, 0);

  const awayConfirm = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '确认执行', source: 'simulator', sessionId: 'sim-1' }),
  });
  assert.equal(awayConfirm.body.route, 'confirm_l2');
  assert.equal(haCalls.some((c) => c.url === '/api/services/scene/turn_on' && c.body.entity_id === 'scene.away'), true);
});

test('V2 voice commands orchestrate 衣/食/住/行/支 and XiaoAI HA TTS with echo dedup', async () => {
  // Expense logging
  const exp = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '记一笔打车 45 块', source: 'simulator' }),
  });
  assert.match(exp.body.replyText, /行类支出 45 元/);

  // Meal logging
  const meal = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '午饭吃了鸡胸肉沙拉', source: 'simulator' }),
  });
  assert.match(meal.body.replyText, /鸡胸肉沙拉/);

  // Shopping list
  const shop = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '把牛奶加入购物清单', source: 'simulator' }),
  });
  assert.match(shop.body.replyText, /牛奶/);

  // Packing list
  const pack = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '行李清单加上充电宝和雨伞', source: 'simulator' }),
  });
  assert.match(pack.body.replyText, /充电宝/);

  // Cross-module summary
  const cross = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '帮我安排一下今天衣食住行', source: 'simulator' }),
  });
  assert.match(cross.body.replyText, /衣：/);
  assert.match(cross.body.replyText, /食：/);
  assert.match(cross.body.replyText, /住：/);

  // Verify persistence in snapshot
  const snap = await apiJson('/api/snapshot');
  assert.ok(snap.body.expenses.some((e: { amount: number; tag: string }) => e.amount === 45 && e.tag === '行'));
  assert.ok(snap.body.shoppingItems.some((s: { name: string }) => s.name === '牛奶'));

  // Speaker registration + HA TTS dispatch + echo window protection
  const spk = await apiJson('/api/voice/speakers', {
    method: 'POST',
    body: JSON.stringify({
      id: 'xiaoai-living',
      name: '客厅小爱',
      mode: 'ha_xiaoai',
      haEntityId: 'notify.xiaomi_speaker',
    }),
  });
  assert.equal(spk.status, 200);

  haCalls.length = 0;
  const ttsTest = await apiJson('/api/voice/tts-test', {
    method: 'POST',
    body: JSON.stringify({ haEntityId: 'notify.xiaomi_speaker', text: '测试播报' }),
  });
  assert.equal(ttsTest.body.tts.dispatched, true);
  assert.equal(haCalls.some((c) => c.url === '/api/services/notify/send_message'), true);

  // Immediately receiving ha_xiaoai ingress within 3s echo window must be ignored
  const echo = await apiJson('/api/voice/ingress', {
    method: 'POST',
    body: JSON.stringify({ utterance: '测试播报', source: 'ha_xiaoai', speakerId: 'xiaoai-living' }),
  });
  assert.equal(echo.body.route, 'echo_ignored');
});

test('spoken adoption saves the requested day once without counting a wear', async () => {
  const before = await db.wardrobeItem.findMany();
  const request = { method: 'POST', body: JSON.stringify({ utterance: '采纳 2027-03-08 的穿搭', source: 'simulator' }) };
  const reply = await apiJson('/api/voice/ingress', request);
  assert.match(reply.body.replyText, /2027-03-08穿搭计划/);
  await apiJson('/api/voice/ingress', request);
  assert.equal(await db.outfitPlan.count({ where: { date: '2027-03-08', source: 'voice' } }), 1);
  assert.deepEqual(await db.wardrobeItem.findMany(), before);
});
