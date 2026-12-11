import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import {
  generateStarterLayout,
  MAX_FLOORPLAN_BYTES,
  MAX_LAYOUT_JSON_BYTES,
  validateLayoutData,
  type HomeLayoutData,
  type HomeLayoutSchemeView,
} from '../../../shared/homeLayout.js';
import { toHomeEntityView } from '../homeBridge.js';
import { readJson, uid } from '../ids.js';

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);

function toSchemeView(row: {
  id: string;
  name: string;
  active: boolean;
  version: number;
  layoutJson: string;
  floorplanId: string;
  updatedAt: Date;
}): HomeLayoutSchemeView {
  const parsed = readJson<HomeLayoutData>(row.layoutJson, { unit: 'meters', floorplan: null, rooms: [], furniture: [], devices: [] });
  return {
    id: row.id,
    name: row.name,
    active: row.active,
    version: row.version,
    floorplanId: row.floorplanId,
    data: parsed,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function registerHomeLayout(app: Hono, db: PrismaClient) {
  app.get('/api/home/layouts', async (c) => {
    const rows = await db.homeLayout.findMany({ orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }] });
    return c.json({ layouts: rows.map(toSchemeView) });
  });

  // Auto-generate a starter layout from synced HA areas & entities without saving unless requested
  app.post('/api/home/layouts/generate', async (c) => {
    const [profile, areas, devices, prefs] = await Promise.all([
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      db.homeArea.findMany({ orderBy: { sortOrder: 'asc' } }),
      db.device.findMany(),
      db.homeEntityPreference.findMany(),
    ]);
    const haConfigured = Boolean(profile.haToken);
    const filtered = haConfigured
      ? devices.filter((d) => d.source === 'ha')
      : devices.filter((d) => d.source !== 'ha');
    const prefById = new Map(prefs.map((p) => [p.entityId, p]));
    const entities = filtered.map((d) => toHomeEntityView(d, prefById.get(d.id)));
    const data = generateStarterLayout(areas, entities);
    return c.json({ data });
  });

  // Create a new layout scheme (optionally activating it)
  app.post('/api/home/layouts', async (c) => {
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_LAYOUT_JSON_BYTES) {
      return c.json({ error: '布局数据超过大小限制（2 MB）' }, 413);
    }
    let body: Record<string, unknown>;
    try { body = JSON.parse(rawText) as Record<string, unknown>; } catch { return c.json({ error: '无效 JSON' }, 400); }
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 48) : '默认户型';
    const checked = validateLayoutData(body.data);
    if (!checked.ok) return c.json({ error: checked.error }, 400);
    const activate = body.active !== false;
    const floorplanId = checked.data.floorplan?.imageId ?? '';

    const created = await db.$transaction(async (tx) => {
      if (activate) {
        await tx.homeLayout.updateMany({ where: { active: true }, data: { active: false } });
      }
      return tx.homeLayout.create({
        data: {
          id: uid('lay'),
          name,
          active: activate,
          version: 1,
          layoutJson: JSON.stringify(checked.data),
          floorplanId,
        },
      });
    });

    const rows = await db.homeLayout.findMany({ orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }] });
    return c.json({ layout: toSchemeView(created), layouts: rows.map(toSchemeView) });
  });

  // Save existing scheme with optimistic version locking (CAS)
  app.put('/api/home/layouts/:id', async (c) => {
    const id = c.req.param('id');
    const rawText = await c.req.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_LAYOUT_JSON_BYTES) {
      return c.json({ error: '布局数据超过大小限制（2 MB）' }, 413);
    }
    let body: Record<string, unknown>;
    try { body = JSON.parse(rawText) as Record<string, unknown>; } catch { return c.json({ error: '无效 JSON' }, 400); }
    const checked = validateLayoutData(body.data);
    if (!checked.ok) return c.json({ error: checked.error }, 400);

    const existing = await db.homeLayout.findUnique({ where: { id } });
    if (!existing) return c.json({ error: '布局方案不存在' }, 404);
    const expectedVersion = typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined;
    if (expectedVersion !== undefined && expectedVersion !== existing.version) {
      return c.json({
        error: '其他页面已保存新版本，请先导出当前草稿再刷新重试',
        code: 'version_conflict',
        currentVersion: existing.version,
      }, 409);
    }

    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 48) : existing.name;
    const floorplanId = checked.data.floorplan?.imageId ?? '';

    const updated = await db.homeLayout.update({
      where: { id },
      data: {
        name,
        version: existing.version + 1,
        layoutJson: JSON.stringify(checked.data),
        floorplanId,
      },
    });

    const rows = await db.homeLayout.findMany({ orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }] });
    return c.json({ layout: toSchemeView(updated), layouts: rows.map(toSchemeView) });
  });

  app.post('/api/home/layouts/:id/activate', async (c) => {
    const id = c.req.param('id');
    const existing = await db.homeLayout.findUnique({ where: { id } });
    if (!existing) return c.json({ error: '布局方案不存在' }, 404);
    await db.$transaction(async (tx) => {
      await tx.homeLayout.updateMany({ where: { active: true }, data: { active: false } });
      await tx.homeLayout.update({ where: { id }, data: { active: true } });
    });
    const rows = await db.homeLayout.findMany({ orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }] });
    return c.json({ layouts: rows.map(toSchemeView) });
  });

  app.delete('/api/home/layouts/:id', async (c) => {
    const id = c.req.param('id');
    const existing = await db.homeLayout.findUnique({ where: { id } });
    if (!existing) return c.json({ error: '布局方案不存在' }, 404);
    await db.homeLayout.delete({ where: { id } });
    const rows = await db.homeLayout.findMany({ orderBy: [{ active: 'desc' }, { updatedAt: 'desc' }] });
    if (existing.active && rows.length > 0) {
      await db.homeLayout.update({ where: { id: rows[0].id }, data: { active: true } });
      rows[0].active = true;
    }
    return c.json({ layouts: rows.map(toSchemeView) });
  });

  // Upload floorplan image (PNG / JPEG / WebP data URL)
  app.post('/api/home/layouts/floorplan', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl.trim() : '';
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!match || !ALLOWED_IMAGE_MIMES.has(match[1])) {
      return c.json({ error: '户型图仅支持 PNG、JPG、WebP 格式' }, 400);
    }
    const mime = match[1];
    const base64 = match[2];
    const byteLen = Math.floor((base64.length * 3) / 4);
    if (byteLen <= 0 || byteLen > MAX_FLOORPLAN_BYTES) {
      return c.json({ error: '户型图体积需小于 10 MB' }, 413);
    }
    const created = await db.homeFloorplanImage.create({
      data: { id: uid('fp'), mime, data: base64 },
    });
    return c.json({ imageId: created.id, url: `/api/home/layouts/floorplan/${created.id}` });
  });

  // Serve floorplan image privately
  app.get('/api/home/layouts/floorplan/:id', async (c) => {
    const id = c.req.param('id');
    const img = await db.homeFloorplanImage.findUnique({ where: { id } });
    if (!img) return c.json({ error: 'missing' }, 404);
    const bytes = Buffer.from(img.data, 'base64');
    return new Response(bytes, {
      status: 200,
      headers: {
        'Content-Type': img.mime,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });
}
