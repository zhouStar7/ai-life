import { accessSync, constants } from 'node:fs';
import { extname, join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { PrismaClient } from '@prisma/client';
import { configureDatabase } from './databaseEnvironment.js';
import { secureLegacyCredentials } from './auth.js';
import { createApp } from './app.js';
import { HomeBridge } from './homeBridge.js';
import { seedIfEmpty } from './seed.js';

const mode = configureDatabase();
const db = new PrismaClient();
await seedIfEmpty(db, mode);
if (mode === 'personal' && await secureLegacyCredentials(db, process.env.AI_LIFE_LEGACY_PASSWORD) === 'required') {
  console.warn('The legacy owner password requires replacement. Set AI_LIFE_LEGACY_PASSWORD and restart the personal server.');
}
const port = Number(process.env.PORT || 8787);
const hostname = process.env.HOST || '127.0.0.1';
const homeBridge = new HomeBridge(db, { realtime: mode === 'personal' });
const app = createApp(db, {
  auth: mode === 'personal',
  demo: mode === 'demo',
  shortcutToken: mode === 'personal' ? process.env.AI_LIFE_SHORTCUT_TOKEN : undefined,
  bridge: homeBridge,
});
void homeBridge.start();
const webRoot = process.env.AI_LIFE_WEB_ROOT;
if (webRoot) {
  accessSync(join(webRoot, 'index.html'), constants.R_OK);
  const serveWeb = serveStatic({
    root: webRoot,
    rewriteRequestPath(path) {
      // Client-side routes have no extension. Missing static assets still return 404.
      return path === '/assets' || path.startsWith('/assets/') || extname(path) ? path : '/index.html';
    },
  });
  app.get('*', async (c, next) => {
    const path = c.req.path;
    if (path === '/api' || path.startsWith('/api/')) return next();
    const response = await serveWeb(c, next);
    response?.headers.set('Cache-Control', path.startsWith('/assets/')
      ? 'public, max-age=31536000, immutable'
      : 'no-cache');
    return response;
  });
}

serve({ fetch: app.fetch, port, hostname }, () => {
  console.log(`ai-life api http://${hostname}:${port}`);
});
