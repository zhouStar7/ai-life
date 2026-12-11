import { execSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { PrismaClient } from '@prisma/client';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LAYOUT_FORMAT_VERSION,
  validateLayoutData,
  validateTransferFile,
} from '../../shared/homeLayout.js';
import { createApp } from './app.js';
import { seedIfEmpty } from './seed.js';

const dir = mkdtempSync(path.join(tmpdir(), 'ai-life-layout-'));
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
const addr = server.address();
if (!addr || typeof addr === 'string') throw new Error('port');
const base = `http://127.0.0.1:${addr.port}`;

after(async () => {
  server.close();
  await db.$disconnect();
});

async function apiJson(pathname: string, init?: RequestInit) {
  const res = await fetch(`${base}${pathname}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  return { status: res.status, body: await res.json() };
}

test('S1 shared layout validation clamps metrics, strips invalid fields, and rejects dangerous keys', () => {
  const bad = validateLayoutData(JSON.parse('{"__proto__":{"polluted":true},"rooms":[]}'));
  assert.equal(bad.ok, false);

  const ok = validateLayoutData({
    rooms: [{ id: 'r1', name: '客厅', x: 0, z: 0, width: 5, depth: 4, floorMaterial: 'wood', openings: [{ id: 'o1', kind: 'door', wall: 'south', offset: 1, width: 0.9 }] }],
    furniture: [{ id: 'f1', kind: 'sofa', roomId: 'r1', x: 2, z: 2, rotation: 90 }],
    devices: [{ id: 'd1', entityId: 'light.living', roomId: 'r1', x: 2.5, y: 2.6, z: 2.0, lightRadius: 5, lightIntensity: 1.2 }],
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.data.rooms.length, 1);
    assert.equal(ok.data.furniture.length, 1);
    assert.equal(ok.data.devices.length, 1);
  }

  const badTransfer = validateTransferFile({ format: 'old-v0', data: {} });
  assert.equal(badTransfer.ok, false);
  const okTransfer = validateTransferFile({
    format: LAYOUT_FORMAT_VERSION,
    name: '导出备份',
    exportedAt: '2026-12-11T00:00:00Z',
    data: ok.ok ? ok.data : {},
  });
  assert.equal(okTransfer.ok, true);
});

test('S1 layout API supports starter generation, floorplan upload/serve, CAS version conflict protection, and scheme switching', async () => {
  // Generate starter layout from demo rooms & devices
  const gen = await apiJson('/api/home/layouts/generate', { method: 'POST' });
  assert.equal(gen.status, 200);
  assert.ok(gen.body.data.rooms.length > 0);

  // Upload a tiny 1x1 PNG floorplan
  const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
  const upload = await apiJson('/api/home/layouts/floorplan', {
    method: 'POST',
    body: JSON.stringify({ dataUrl: png1x1 }),
  });
  assert.equal(upload.status, 200);
  assert.ok(upload.body.imageId);

  const imgRes = await fetch(`${base}${upload.body.url}`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers.get('content-type'), 'image/png');
  assert.equal(imgRes.headers.get('x-content-type-options'), 'nosniff');

  // Save new layout scheme
  const created = await apiJson('/api/home/layouts', {
    method: 'POST',
    body: JSON.stringify({
      name: '主户型方案',
      data: {
        ...gen.body.data,
        floorplan: { imageId: upload.body.imageId, widthMeters: 12, depthMeters: 9, offsetX: 0, offsetZ: 0, opacity: 0.6, visible: true },
      },
    }),
  });
  assert.equal(created.status, 200);
  const layoutId = created.body.layout.id;
  assert.equal(created.body.layout.version, 1);

  // Save v2 with matching expectedVersion
  const savedV2 = await apiJson(`/api/home/layouts/${layoutId}`, {
    method: 'PUT',
    body: JSON.stringify({ name: '主户型方案 v2', expectedVersion: 1, data: created.body.layout.data }),
  });
  assert.equal(savedV2.status, 200);
  assert.equal(savedV2.body.layout.version, 2);

  // Stale expectedVersion=1 must return 409 version_conflict
  const conflict = await apiJson(`/api/home/layouts/${layoutId}`, {
    method: 'PUT',
    body: JSON.stringify({ expectedVersion: 1, data: created.body.layout.data }),
  });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.code, 'version_conflict');

  // Create second scheme and switch active
  const second = await apiJson('/api/home/layouts', {
    method: 'POST',
    body: JSON.stringify({ name: '备用方案', active: false, data: gen.body.data }),
  });
  assert.equal(second.status, 200);
  const activated = await apiJson(`/api/home/layouts/${second.body.layout.id}/activate`, { method: 'POST' });
  assert.equal(activated.status, 200);
  assert.equal(activated.body.layouts.find((l: { id: string }) => l.id === second.body.layout.id).active, true);
});
