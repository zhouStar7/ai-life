import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { complete } from '../adapters/model.js';
import { readJson } from '../ids.js';
import { adopt } from '../agent/adopt.js';
import { crossActions, parseActions } from '../agent/actions.js';
import { listArrangements, markArrangementAdopted, recordArrangement } from '../agent/arrangements.js';
import { buildContext } from '../agent/context.js';
import { planFromModel, planIsUsable } from '../agent/planner.js';
import { buildArrangeMessages } from '../agent/prompt.js';
import { routeIntent } from '../agent/router.js';
import { isLocalDate, localDate } from '../localDate.js';
import { currentMemberId } from '../requestContext.js';

export function registerAgent(app: Hono, db: PrismaClient, demo = false) {
  app.post('/api/agent/arrange', async (c) => {
    const body = await c.req.json();
    const text = String(body.text ?? '').trim();
    if (!text) return c.json({ error: 'empty' }, 400);
    const profile = await db.profile.findUniqueOrThrow({ where: { id: 'local' } });
    if (!profile.modelBase) return c.json({ error: 'model_unavailable' }, 503);
    const state = await db.memberState.findUniqueOrThrow({ where: { memberId: currentMemberId() } });
    const tips = readJson<string[]>(state.adoptedTips, []);
    try {
      const summary = await buildContext(db);
      const intent = routeIntent(text);
      const messages = buildArrangeMessages(summary, text, intent, localDate());
      const config = { baseUrl: profile.modelBase, apiKey: profile.modelKey, model: profile.modelName };
      let content = await complete(config, messages);
      if (!planIsUsable(content)) {
        // 小模型偶尔会回一段解释而不是 JSON；给它一次机会，只重述格式要求。
        content = await complete(config, [
          ...messages,
          { role: 'assistant', content: content.slice(0, 2000) },
          { role: 'user', content: '上面的输出无法解析。请严格只输出约定的 JSON 对象，不要任何解释、前后缀或代码块。' },
        ]);
      }
      const plan = planFromModel(text, content, tips, demo);
      const id = await recordArrangement(db, currentMemberId(), text, plan);
      return c.json({ ...plan, id });
    } catch {
      return c.json({ error: 'model_unavailable' }, 503);
    }
  });

  app.get('/api/agent/arrangements', async (c) => {
    const requested = Number(c.req.query('limit') ?? 12);
    const limit = Number.isFinite(requested) ? Math.min(50, Math.max(1, Math.trunc(requested))) : 12;
    return c.json({ items: await listArrangements(db, currentMemberId(), limit) });
  });

  app.post('/api/agent/adopt', async (c) => {
    const body = await c.req.json();
    if (body.actions !== undefined && !Array.isArray(body.actions)) return c.json({ error: 'invalid_actions' }, 400);
    const key = typeof body.key === 'string' ? body.key : undefined;
    const arrangementId = typeof body.arrangementId === 'string' ? body.arrangementId : undefined;
    const actions = body.actions === undefined
      ? demo && key === 'cross' ? crossActions() : undefined
      : parseActions(body.actions);
    if (body.date !== undefined && !isLocalDate(body.date)) return c.json({ error: 'invalid' }, 400);
    const result = await adopt(db, key, actions, demo, body.date);
    if (result.results.some((item) => item.status === 'done')) {
      await markArrangementAdopted(db, currentMemberId(), arrangementId);
    }
    return c.json(result);
  });
}
