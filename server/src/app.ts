import { registerUpdate } from './routes/update.js';
import { registerWishlist } from "./routes/wishlist.js";
import { timingSafeEqual } from 'node:crypto';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { Prisma, type PrismaClient } from '@prisma/client';
import { accountOwnerId, isAccountOwner, PasswordBusyError, sessionFromRequest } from './auth.js';
import { mutations } from './mutations.js';
import { currentMemberId, contextualDb, requestContext } from './requestContext.js';
import { registerAuth } from './routes/auth.js';
import { registerAgent } from './routes/agent.js';
import { registerDiet } from './routes/diet.js';
import { registerPantry } from './routes/pantry.js';
import { registerShopping } from './routes/shopping.js';
import { registerQuickMeal } from './routes/quickMeal.js';
import { registerHome } from './routes/home.js';
import { registerHomeLayout } from './routes/homeLayout.js';
import { HomeBridge } from './homeBridge.js';
import { syncHome } from './homeLink.js';
import { registerSearch } from './routes/search.js';
import { registerSettings } from './routes/settings.js';
import { registerSnapshot } from './routes/snapshot.js';
import { registerSpending } from './routes/spending.js';
import { registerTravel } from './routes/travel.js';
import { registerVoice } from './routes/voice.js';
import { registerCalendar } from './routes/calendar.js';
import { registerWardrobe } from './routes/wardrobe.js';

const publicAuth = new Set([
  'GET /api/auth/session', 'POST /api/auth/register', 'POST /api/auth/login', 'POST /api/auth/logout',
]);

const voiceBearerPaths = new Set([
  'GET /api/voice/v1/models',
  'POST /api/voice/v1/chat/completions',
  'POST /api/voice/ingress',
]);

function sameSecret(left: string, right: string) {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function ownerOnly(method: string, path: string) {
  return (method === 'PUT' && (path === '/api/model' || path === '/api/weather' || path === '/api/home' || /^\/api\/home\/layouts\/[^/]+$/.test(path)))
    || (method === 'GET' && (path === '/api/home/catalog' || path === '/api/voice/config'))
    || (method === 'PATCH' && /^\/api\/home\/preferences\/[^/]+$/.test(path))
    || (method === 'POST' && (
      path === '/api/update' || path === '/api/model/check' || path === '/api/weather/check'
      || path === '/api/devices/bind-sample'
      || /^\/api\/home\/scenes\/[^/]+$/.test(path)
      || path === '/api/home/layouts'
      || path === '/api/home/layouts/generate'
      || path === '/api/home/layouts/floorplan'
      || /^\/api\/home\/layouts\/[^/]+\/activate$/.test(path)
      || path === '/api/voice/key/rotate'
      || path === '/api/voice/speakers'
      || path === '/api/voice/tts-test'
    ))
    || (method === 'DELETE' && (/^\/api\/devices\/[^/]+$/.test(path) || /^\/api\/voice\/speakers\/[^/]+$/.test(path) || /^\/api\/home\/layouts\/[^/]+$/.test(path)));
}

export function createApp(rawDb: PrismaClient, options: { auth?: boolean; demo?: boolean; shortcutToken?: string; realtimeHome?: boolean; bridge?: HomeBridge } = {}) {
  const db = contextualDb(rawDb);
  const bridge = options.bridge ?? new HomeBridge(rawDb, { realtime: options.realtimeHome === true });
  bridge.setSyncHandler(async () => {
    await syncHome(rawDb, bridge);
  });
  const app = new Hono();
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof PasswordBusyError) {
      c.header('Retry-After', '1');
      return c.json({ error: 'busy' }, 429);
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      return c.json({ error: 'missing' }, 404);
    }
    console.error(error);
    return c.json({ error: 'server' }, 500);
  });
  app.get('/api/health', (c) => c.json({ ok: true }, 200, { 'Cache-Control': 'no-store' }));
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const { method, path } = c.req;
    if (!options.auth || publicAuth.has(`${method} ${path}`)) {
      return requestContext.run({ memberId: 'local' }, next);
    }
    if (method === 'POST' && path === '/api/shortcuts/meal-drafts') {
      return requestContext.run({ memberId: await accountOwnerId(rawDb) }, next);
    }
    if (voiceBearerPaths.has(`${method} ${path}`)) {
      const authHeader = c.req.header('authorization') ?? '';
      if (authHeader.startsWith('Bearer ')) {
        const supplied = authHeader.slice(7).trim();
        const profile = await rawDb.profile.findUnique({ where: { id: 'local' }, select: { voiceApiKey: true } });
        if (profile?.voiceApiKey && sameSecret(supplied, profile.voiceApiKey)) {
          return requestContext.run({ memberId: await accountOwnerId(rawDb) }, next);
        }
        return c.json({ error: 'unauthorized' }, 401);
      }
    }
    const session = await sessionFromRequest(rawDb, c);
    const expected = c.req.header('x-account-session');
    if (!session || (expected && expected !== session.hint)) return c.json({ error: 'unauthorized' }, 401);
    const memberId = session.member.id;
    const managesShortcutDraft = /^\/api\/meals\/shortcut-drafts(?:\/[^/]+)?$/.test(path);
    if ((managesShortcutDraft || ownerOnly(method, path)) && !await isAccountOwner(rawDb, memberId)) {
      return c.json({ error: 'forbidden' }, 403);
    }
    return requestContext.run({ memberId }, next);
  });
  registerUpdate(app, options.auth === true && !options.demo);
  app.use('/api/*', mutations(rawDb));
  app.get('/api/modules', async c => {
    const state = await db.memberState.findUniqueOrThrow({ where: { memberId: currentMemberId() } });
    return c.json({ mask: state.moduleMask });
  });
  app.put('/api/modules', async c => {
    const body = await c.req.json().catch(() => null);
    if (!Number.isInteger(body?.mask) || body.mask < 0 || body.mask > 31) return c.json({ error: 'invalid' }, 400);
    const state = await db.memberState.update({ where: { memberId: currentMemberId() }, data: { moduleMask: body.mask } });
    return c.json({ mask: state.moduleMask });
  });
  registerAuth(app, rawDb, options.auth === true);
  registerSnapshot(app, db);
  registerCalendar(app, db);
  registerWardrobe(app, db); registerWishlist(app, db);
  registerDiet(app, db);
  registerPantry(app, db);
  registerShopping(app, db);
  registerQuickMeal(app, db, options.shortcutToken);
  registerHome(app, db, bridge);
  registerHomeLayout(app, db);
  registerVoice(app, rawDb, bridge, options.demo === true);
  registerTravel(app, db);
  registerSpending(app, db);
  registerSearch(app, db);
  registerSettings(app, db, bridge);
  registerAgent(app, db, options.demo === true);
  return app;
}
