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

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-home-ctrl-'));
process.env.DATABASE_URL = `file:${path.join(dir, 'test.sqlite')}`;
execSync('npx prisma db push --skip-generate', {
  cwd: path.join(import.meta.dirname, '..'),
  env: process.env,
  stdio: 'pipe',
});

type MockState = { entity_id: string; state: string; attributes: Record<string, unknown> };
const stateStore = new Map<string, MockState>([
  ['light.living_main', { entity_id: 'light.living_main', state: 'on', attributes: { friendly_name: '客厅主灯', brightness: 128, color_temp_kelvin: 4000, supported_color_modes: ['color_temp', 'rgb'] } }],
  ['climate.living_ac', { entity_id: 'climate.living_ac', state: 'cool', attributes: { friendly_name: '客厅空调', current_temperature: 25, temperature: 24, hvac_modes: ['off', 'cool', 'heat', 'auto'], fan_modes: ['auto', 'low', 'high'] } }],
  ['switch.nas_plug', { entity_id: 'switch.nas_plug', state: 'on', attributes: { friendly_name: 'NAS 插座' } }],
  ['fan.purifier', { entity_id: 'fan.purifier', state: 'on', attributes: { friendly_name: '小米空气净化器', percentage: 50, preset_modes: ['Auto', 'Silent', 'Favorite'], preset_mode: 'Auto' } }],
  ['vacuum.roborock', { entity_id: 'vacuum.roborock', state: 'docked', attributes: { friendly_name: '石头扫地机', battery_level: 95, fan_speed_list: ['Quiet', 'Balanced', 'Turbo'], fan_speed: 'Balanced' } }],
  ['lock.front_door', { entity_id: 'lock.front_door', state: 'locked', attributes: { friendly_name: '入户门锁', battery_level: 82 } }],
  ['sensor.living_temp', { entity_id: 'sensor.living_temp', state: '24.8', attributes: { friendly_name: '客厅温度', device_class: 'temperature', unit_of_measurement: '°C' } }],
  ['binary_sensor.kitchen_leak', { entity_id: 'binary_sensor.kitchen_leak', state: 'on', attributes: { friendly_name: '厨房水浸', device_class: 'moisture' } }],
  ['script.good_night', { entity_id: 'script.good_night', state: 'off', attributes: { friendly_name: '晚安脚本' } }],
  ['automation.night_lights', { entity_id: 'automation.night_lights', state: 'on', attributes: { friendly_name: '夜间起夜灯', last_triggered: '2026-12-10T23:00:00Z' } }],
  ['camera.living_cam', { entity_id: 'camera.living_cam', state: 'streaming', attributes: { friendly_name: '客厅摄像头' } }],
]);

const serviceLog: { url: string; body: Record<string, unknown> }[] = [];

const ha = createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString();
  const url = req.url || '';

  if (url === '/api/states') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify([...stateStore.values()]));
    return;
  }
  if (url.startsWith('/api/states/')) {
    const id = decodeURIComponent(url.slice('/api/states/'.length));
    const found = stateStore.get(id);
    res.setHeader('content-type', 'application/json');
    if (!found) { res.statusCode = 404; res.end('{}'); return; }
    res.end(JSON.stringify(found));
    return;
  }
  if (url === '/api/template') {
    res.setHeader('content-type', 'text/plain');
    res.end('light.living_main||客厅\nclimate.living_ac||客厅\nswitch.nas_plug||书房\nfan.purifier||客厅\nvacuum.roborock||客厅\nlock.front_door||玄关\nsensor.living_temp||客厅\nbinary_sensor.kitchen_leak||厨房\n');
    return;
  }
  if (url.startsWith('/api/services/')) {
    const body = raw ? JSON.parse(raw) as Record<string, unknown> : {};
    serviceLog.push({ url, body });
    const entityId = String(body.entity_id ?? '');
    const current = stateStore.get(entityId);
    if (current) {
      if (url === '/api/services/light/turn_on') {
        current.state = 'on';
        if (typeof body.brightness_pct === 'number') current.attributes.brightness = Math.round((body.brightness_pct / 100) * 255);
        if (typeof body.color_temp_kelvin === 'number') current.attributes.color_temp_kelvin = body.color_temp_kelvin;
      } else if (url === '/api/services/light/turn_off') {
        current.state = 'off';
      } else if (url === '/api/services/climate/set_temperature') {
        current.attributes.temperature = body.temperature;
      } else if (url === '/api/services/fan/set_percentage') {
        current.attributes.percentage = body.percentage;
        current.state = Number(body.percentage) > 0 ? 'on' : 'off';
      } else if (url === '/api/services/vacuum/start') {
        current.state = 'cleaning';
      } else if (url === '/api/services/lock/unlock') {
        current.state = 'unlocked';
      } else if (url === '/api/services/switch/turn_off') {
        current.state = 'off';
      } else if (url === '/api/services/automation/turn_off') {
        current.state = 'off';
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
const server = serve({ fetch: createApp(db).fetch, port: 0, hostname: '127.0.0.1' });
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

test('M1/M2 syncs full domains, excludes camera, derives security alert, and supports L1 instant control with readback', async () => {
  await apiJson('/api/home', { method: 'PUT', body: JSON.stringify({ baseUrl: haBase, token: 'ha-secret' }) });
  const sync = await apiJson('/api/home/sync', { method: 'POST' });
  assert.equal(sync.status, 200);
  assert.equal(sync.body.error, undefined);

  const entities = sync.body.snapshot.home.entities as { id: string; domain: string; room: string }[];
  assert.equal(entities.some((e) => e.id === 'camera.living_cam'), false);
  assert.equal(entities.some((e) => e.id === 'fan.purifier'), true);
  assert.equal(entities.some((e) => e.id === 'vacuum.roborock'), true);
  assert.equal(entities.some((e) => e.id === 'lock.front_door'), true);
  assert.equal(entities.some((e) => e.id === 'sensor.living_temp'), true);
  assert.equal(entities.some((e) => e.id === 'automation.night_lights'), true);
  assert.equal(entities.some((e) => e.id === 'script.good_night'), true);

  // Moisture leak security alert derived
  const alerts = sync.body.snapshot.alerts as { id: string; level: string; title: string }[];
  assert.ok(alerts.some((a) => a.id === 'ha-security-binary_sensor.kitchen_leak' && a.level === '高'));

  // L1 instant light brightness control + readback confirmation
  serviceLog.length = 0;
  const lightRes = await apiJson('/api/home/entities/light.living_main/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'set_brightness', params: { brightness_pct: 80, color_temp_kelvin: 4500 } }),
  });
  assert.equal(lightRes.status, 200);
  assert.equal(lightRes.body.preview, undefined);
  assert.equal(lightRes.body.control.safetyLevel, 'L1');
  assert.equal(lightRes.body.control.outcome, 'confirmed');
  assert.equal(lightRes.body.entity.paramValue, '80%');
  assert.equal(serviceLog[0].url, '/api/services/light/turn_on');
  assert.equal(serviceLog[0].body.brightness_pct, 80);

  // L1 climate, fan, vacuum
  const fanRes = await apiJson('/api/home/entities/fan.purifier/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'set_percentage', params: { percentage: 75 } }),
  });
  assert.equal(fanRes.body.control.outcome, 'confirmed');
  assert.equal(fanRes.body.entity.paramValue, '75%');

  const vacRes = await apiJson('/api/home/entities/vacuum.roborock/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'start' }),
  });
  assert.equal(vacRes.body.entity.state, 'cleaning');
});

test('M2 L3 lock unlock and protected switch require confirmation and preferences survive re-sync', async () => {
  // Lock unlock requires L3 preview
  serviceLog.length = 0;
  const lockPreview = await apiJson('/api/home/entities/lock.front_door/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'unlock' }),
  });
  assert.equal(lockPreview.status, 200);
  assert.equal(lockPreview.body.preview.safetyLevel, 'L3');
  assert.equal(serviceLog.length, 0);

  const lockExec = await apiJson('/api/home/entities/lock.front_door/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'unlock', confirmation: lockPreview.body.preview.token }),
  });
  assert.equal(lockExec.status, 200);
  assert.equal(lockExec.body.control.outcome, 'confirmed');
  assert.equal(lockExec.body.entity.state, 'unlocked');

  // Reused confirmation token must fail 409
  const replay = await apiJson('/api/home/entities/lock.front_door/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'unlock', confirmation: lockPreview.body.preview.token }),
  });
  assert.equal(replay.status, 409);

  // Mark NAS plug protected + custom name + pinned + voice aliases
  const pref = await apiJson('/api/home/preferences/switch.nas_plug', {
    method: 'PATCH',
    body: JSON.stringify({
      pinned: true,
      customName: '主服务器电源',
      voiceAliases: ['NAS 电源', '服务器插座'],
      safetyLevel: 'protected',
    }),
  });
  assert.equal(pref.status, 200);

  // Re-sync must preserve preferences
  const resync = await apiJson('/api/home/sync', { method: 'POST' });
  const nas = resync.body.snapshot.home.entities.find((e: { id: string }) => e.id === 'switch.nas_plug');
  assert.equal(nas.name, '主服务器电源');
  assert.equal(nas.pinned, true);
  assert.equal(nas.safetyLevel, 'protected');
  assert.deepEqual(nas.voiceAliases, ['NAS 电源', '服务器插座']);

  // Protected switch now triggers L3 preview
  const nasPreview = await apiJson('/api/home/entities/switch.nas_plug/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'turn_off' }),
  });
  assert.equal(nasPreview.body.preview.safetyLevel, 'L3');
});

test('M2 batch control, scripts, automations, audit logs, and SSE stream work end-to-end', async () => {
  // Batch control returns L2 preview then executes
  const batchPrev = await apiJson('/api/home/batch/control', {
    method: 'POST',
    body: JSON.stringify({
      items: [
        { entityId: 'light.living_main', action: 'turn_off' },
        { entityId: 'climate.living_ac', action: 'set_temperature', params: { temperature: 26 } },
      ],
    }),
  });
  assert.equal(batchPrev.body.preview.safetyLevel, 'L2');
  const batchExec = await apiJson('/api/home/batch/control', {
    method: 'POST',
    body: JSON.stringify({
      items: [
        { entityId: 'light.living_main', action: 'turn_off' },
        { entityId: 'climate.living_ac', action: 'set_temperature', params: { temperature: 26 } },
      ],
      confirmation: batchPrev.body.preview.token,
    }),
  });
  assert.equal(batchExec.body.scene.status, 'done');

  // Script trigger (L2) and automation toggle (L1)
  const scriptPrev = await apiJson('/api/home/scripts/script.good_night/trigger', { method: 'POST', body: '{}' });
  assert.equal(scriptPrev.body.preview.safetyLevel, 'L2');
  const scriptExec = await apiJson('/api/home/scripts/script.good_night/trigger', {
    method: 'POST',
    body: JSON.stringify({ confirmation: scriptPrev.body.preview.token }),
  });
  assert.equal(scriptExec.body.control.status, 'done');

  const autoToggle = await apiJson('/api/home/automations/automation.night_lights/toggle', {
    method: 'POST',
    body: JSON.stringify({ on: false }),
  });
  assert.equal(autoToggle.body.entity.on, false);

  // Audit logs populated
  const logs = await apiJson('/api/home/logs?limit=20');
  assert.equal(logs.status, 200);
  assert.ok(logs.body.logs.length >= 5);

  // Invalid service rejected with 400
  const bad = await apiJson('/api/home/entities/light.living_main/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'reboot_os' }),
  });
  assert.equal(bad.status, 400);

  // SSE stream emits initial connection event and live entity_updated event
  const controller = new AbortController();
  const sseRes = await fetch(`${base}/api/home/events`, { signal: controller.signal });
  assert.equal(sseRes.status, 200);
  const reader = sseRes.body!.getReader();
  const decoder = new TextDecoder();
  let received = '';
  const first = await reader.read();
  received += decoder.decode(first.value, { stream: true });
  assert.match(received, /event: connection/);

  // Trigger a live control while SSE is open
  await apiJson('/api/home/entities/light.living_main/control', {
    method: 'POST',
    body: JSON.stringify({ action: 'turn_on', params: { brightness_pct: 55 } }),
  });
  const second = await reader.read();
  received += decoder.decode(second.value, { stream: true });
  assert.match(received, /event: entity_updated/);
  assert.match(received, /light\.living_main/);
  controller.abort();
});
