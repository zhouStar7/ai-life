import type { PrismaClient } from '@prisma/client';
import type { Context, Hono } from 'hono';
import { readJson } from '../ids.js';
import { bindScene, syncHome } from '../homeLink.js';
import { homeActions, homeControlEngine, type HomeTarget } from '../homeActions.js';
import { toHomeEntityView, type HomeBridge } from '../homeBridge.js';
import { SEED_DEVICES } from '../seedData.js';
import { readSnapshot } from '../snapshot.js';
import { currentMemberId } from '../requestContext.js';

const SCENES = ['回家', '离家', '睡眠', '影院'];
const VISIBILITIES = new Set(['auto', 'show', 'hide']);
const SAFETY_LEVELS = new Set(['auto', 'instant', 'confirm', 'protected']);

export function registerHome(app: Hono, db: PrismaClient, bridge?: HomeBridge) {
  const run = homeActions(db);
  const engine = homeControlEngine(db, bridge);

  async function control(c: Context, target: HomeTarget) {
    const body = await c.req.json().catch(() => ({}));
    const result = await run(target, body?.confirmation);
    if (result.error) return c.json(result, 409);
    if (result.preview) return c.json(result);
    return c.json({ ...result, snapshot: await readSnapshot(db) });
  }

  app.get('/api/home/events', async (c) => {
    const [profile, session] = await Promise.all([
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      db.sessionState.findUniqueOrThrow({ where: { id: 'local' } }),
    ]);
    const encoder = new TextEncoder();
    let cleanup: (() => void) | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const write = (event: string, data: unknown) => {
          try {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          } catch {
            // stream closed
          }
        };
        write('connection', {
          configured: Boolean(profile.haToken),
          connected: session.haConnected && Boolean(profile.haToken),
          realtimeConnected: Boolean(bridge?.wsConnected && profile.haToken),
          syncedAt: session.haSyncedAt,
          lastError: session.haLastError,
        });
        const unsubscribe = bridge?.subscribe((event, payload) => write(event, payload)) ?? (() => undefined);
        const keepAlive = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(': ping\n\n'));
          } catch {
            // stream closed
          }
        }, 25_000);
        keepAlive.unref?.();
        cleanup = () => {
          clearInterval(keepAlive);
          unsubscribe();
        };
        c.req.raw.signal.addEventListener('abort', () => {
          cleanup?.();
          try { controller.close(); } catch { /* ignore */ }
        });
      },
      cancel() {
        cleanup?.();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  app.post('/api/devices/bind-sample', async (c) => {
    const existing = new Set((await db.device.findMany()).map((device) => device.id));
    const missing = SEED_DEVICES.filter((device) => !existing.has(device.id));
    if (missing.length > 0) {
      await db.device.createMany({
        data: missing.map((device) => ({
          ...device,
          paramLabel: device.paramLabel ?? null,
          paramValue: device.paramValue ?? null,
          offline: Boolean(device.offline),
        })),
      });
    }
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/sync', async (c) => {
    const error = await syncHome(db, bridge);
    return c.json({ snapshot: await readSnapshot(db), ...(error ? { error } : {}) });
  });

  app.post('/api/home/entities/:id/control', async (c) => {
    const entityId = c.req.param('id');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const action = typeof body.action === 'string' ? body.action.trim() : '';
    if (!action) return c.json({ error: '缺少控制动作 action' }, 400);
    const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
      ? (body.params as Record<string, unknown>)
      : {};
    const result = await engine.controlEntity({
      entityId,
      action,
      params,
      confirmation: body.confirmation,
      source: body.source === 'agent' || body.source === 'voice' ? body.source : 'web',
    });
    if (result.status !== 200 || 'preview' in result.body) {
      return c.json(result.body, result.status);
    }
    return c.json({ ...result.body, snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/batch/control', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const items = Array.isArray(body.items) ? body.items : [];
    const result = await engine.controlBatch({
      items,
      confirmation: body.confirmation,
      source: body.source === 'agent' || body.source === 'voice' ? body.source : 'web',
    });
    if (result.status !== 200 || 'preview' in result.body) {
      return c.json(result.body, result.status);
    }
    return c.json({ ...result.body, snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/scripts/:id/trigger', async (c) => {
    const entityId = c.req.param('id');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const result = await engine.controlEntity({
      entityId,
      action: 'trigger',
      confirmation: body.confirmation,
    });
    if (result.status !== 200 || 'preview' in result.body) {
      return c.json(result.body, result.status);
    }
    return c.json({ ...result.body, snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/automations/:id/toggle', async (c) => {
    const entityId = c.req.param('id');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const device = await db.device.findUnique({ where: { id: entityId } });
    if (!device) return c.json({ error: '自动化不存在' }, 404);
    const turnOn = typeof body.on === 'boolean' ? body.on : !device.on;
    const result = await engine.controlEntity({
      entityId,
      action: turnOn ? 'turn_on' : 'turn_off',
    });
    if (result.status !== 200 || 'preview' in result.body) {
      return c.json(result.body, result.status);
    }
    return c.json({ ...result.body, snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/automations/:id/trigger', async (c) => {
    const entityId = c.req.param('id');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const result = await engine.controlEntity({
      entityId,
      action: 'trigger',
      confirmation: body.confirmation,
    });
    if (result.status !== 200 || 'preview' in result.body) {
      return c.json(result.body, result.status);
    }
    return c.json({ ...result.body, snapshot: await readSnapshot(db) });
  });

  app.patch('/api/home/preferences/:entityId', async (c) => {
    const entityId = c.req.param('entityId');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const existing = await db.homeEntityPreference.findUnique({ where: { entityId } });
    const data: {
      pinned: boolean;
      visibility: string;
      customName: string;
      voiceAliases: string;
      customRoom: string;
      safetyLevel: string;
      sortOrder: number;
    } = {
      pinned: typeof body.pinned === 'boolean' ? body.pinned : existing?.pinned ?? false,
      visibility: typeof body.visibility === 'string' && VISIBILITIES.has(body.visibility)
        ? body.visibility
        : existing?.visibility ?? 'auto',
      customName: typeof body.customName === 'string' ? body.customName.trim().slice(0, 60) : existing?.customName ?? '',
      voiceAliases: Array.isArray(body.voiceAliases)
        ? JSON.stringify(body.voiceAliases.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).map((a) => a.trim()).slice(0, 12))
        : existing?.voiceAliases ?? '[]',
      customRoom: typeof body.customRoom === 'string' ? body.customRoom.trim().slice(0, 40) : existing?.customRoom ?? '',
      safetyLevel: typeof body.safetyLevel === 'string' && SAFETY_LEVELS.has(body.safetyLevel)
        ? body.safetyLevel
        : existing?.safetyLevel ?? 'auto',
      sortOrder: typeof body.sortOrder === 'number' && Number.isFinite(body.sortOrder)
        ? Math.trunc(body.sortOrder)
        : existing?.sortOrder ?? 0,
    };
    const saved = await db.homeEntityPreference.upsert({
      where: { entityId },
      create: { entityId, ...data },
      update: data,
    });
    const device = await db.device.findUnique({ where: { id: entityId } });
    if (device) {
      bridge?.broadcast('entity_updated', { entity: toHomeEntityView(device, saved), syncedAt: new Date().toISOString() });
    }
    return c.json({ preference: saved, snapshot: await readSnapshot(db) });
  });

  app.get('/api/home/catalog', async (c) => {
    const [profile, devices, areas, prefs] = await Promise.all([
      db.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      db.device.findMany({ orderBy: [{ room: 'asc' }, { name: 'asc' }] }),
      db.homeArea.findMany({ orderBy: { sortOrder: 'asc' } }),
      db.homeEntityPreference.findMany(),
    ]);
    const haConfigured = Boolean(profile.haToken);
    const filtered = haConfigured
      ? devices.filter((d) => d.source === 'ha')
      : devices.filter((d) => d.source !== 'ha');
    const prefById = new Map(prefs.map((p) => [p.entityId, p]));
    return c.json({
      areas,
      entities: filtered.map((d) => toHomeEntityView(d, prefById.get(d.id))),
    });
  });

  app.get('/api/home/logs', async (c) => {
    const requested = Number(c.req.query('limit') ?? 50);
    const limit = Number.isFinite(requested) ? Math.min(200, Math.max(1, Math.trunc(requested))) : 50;
    const rows = await db.homeControlLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    return c.json({
      logs: rows.map((row) => ({
        id: row.id,
        memberId: row.memberId,
        memberName: row.memberName,
        entityId: row.entityId,
        entityName: row.entityName,
        action: row.action,
        params: readJson<Record<string, unknown>>(row.paramsJson, {}),
        via: row.via,
        outcome: row.outcome,
        status: row.status,
        error: row.error,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  });

  app.post('/api/devices/:id/toggle', async (c) => {
    return control(c, { device: c.req.param('id') });
  });

  app.delete('/api/devices/:id', async (c) => {
    await db.device.delete({ where: { id: c.req.param('id') } });
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/home/scenes/:name', async (c) => {
    const name = c.req.param('name');
    const body = await c.req.json().catch(() => ({} as { target?: unknown }));
    const target = typeof body.target === 'string' ? body.target : '';
    const error = await bindScene(db, name, target);
    if (error) return c.json({ error }, 400);
    return c.json({ snapshot: await readSnapshot(db) });
  });

  app.post('/api/scenes/:name', async (c) => {
    const name = c.req.param('name');
    if (!SCENES.includes(name)) return c.json({ error: 'invalid' }, 400);
    return control(c, { scene: name });
  });

  app.post('/api/alerts/:id/handle', async (c) => {
    const id = c.req.param('id');
    await db.$transaction(async (tx) => {
      await tx.alert.update({ where: { id }, data: { handled: true } });
      if (id === 'a-filter') {
        const where = { memberId: currentMemberId() };
        const state = await tx.memberState.findUniqueOrThrow({ where });
        const tips = readJson<string[]>(state.adoptedTips, []);
        if (!tips.includes('filter')) {
          await tx.memberState.update({ where, data: { adoptedTips: JSON.stringify([...tips, 'filter']) } });
        }
      }
    });
    return c.json({ snapshot: await readSnapshot(db) });
  });
}
