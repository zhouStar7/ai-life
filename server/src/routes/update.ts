import { createConnection } from 'node:net';
import { createRequire } from 'node:module';
import type { Hono } from 'hono';

const current = createRequire(import.meta.url)('../../package.json').version;
const revision = /^[0-9a-f]{40}$/;
const unavailable = { current, configured: false, busy: false, phase: '未连接宿主更新服务，请按飞牛 OS 首次配置说明检查。' };

function host(version?: string) {
  return new Promise<Record<string, unknown>>((resolve, reject) => {
    const socket = createConnection('/run/ai-life/update.sock');
    let data = '';
    socket.setTimeout(3000, () => socket.destroy(new Error('timeout')));
    socket.on('connect', () => socket.write(JSON.stringify(version ? {version} : {}) + '\n'));
    socket.on('error', reject);
    socket.on('data', chunk => {
      data += chunk.toString('latin1');
      if (data.length > 32768) socket.destroy(new Error('invalid'));
    });
    socket.on('end', () => {
      try {
        const result = JSON.parse(Buffer.from(data, 'latin1').toString());
        if (!revision.test(result.current) || typeof result.phase !== 'string') throw new Error('invalid');
        resolve({ current: result.current, configured: true, busy: result.busy === true,
          result: typeof result.result === 'string' ? result.result.slice(0, 200) : '',
          phase: result.phase.slice(0, 200), accepted: result.accepted === true,
          available: revision.test(result.available) ? result.available : undefined,
          notes: typeof result.notes === 'string' ? result.notes.slice(0, 1500) : '' });
      } catch { reject(new Error('invalid')); }
    });
  });
}

export function registerUpdate(app: Hono, authenticated: boolean) {
  app.get('/api/update', async c => c.json(authenticated ? await host().catch(() => unavailable) : unavailable));
  app.post('/api/update', async c => {
    if (!authenticated || c.req.header('sec-fetch-site') === 'cross-site' ||
        !c.req.header('x-account-session') || !c.req.header('content-type')?.startsWith('application/json')) {
      return c.json({ error:'forbidden' },403);
    }
    const body = await c.req.json().catch(() => null);
    if (typeof body?.version !== 'string' || !revision.test(body.version)) return c.json({error:'invalid'},400);
    const result = await host(body.version).catch(() => null);
    if (!result) return c.json({error:'宿主服务不可用，请检查连接。'},503);
    if (!result.accepted) return c.json({error:'版本已变化或更新正在执行，请刷新。'},409);
    return c.json(result,202);
  });
}
