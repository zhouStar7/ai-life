import { randomBytes, randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { Hono } from 'hono';
import { speakViaXiaoAi } from '../adapters/xiaoai.js';
import type { HomeBridge } from '../homeBridge.js';
import { uid } from '../ids.js';
import { createVoiceGateway } from '../voice/gateway.js';

const SPEAKER_MODES = new Set(['homemate', 'ha_xiaoai', 'webhook', 'simulator']);

function extractLastUserText(messages: unknown): string {
  if (!Array.isArray(messages)) return '';
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const msg = messages[i];
    if (!msg || typeof msg !== 'object') continue;
    const row = msg as { role?: unknown; content?: unknown };
    if (row.role !== 'user') continue;
    if (typeof row.content === 'string') return row.content.trim();
    if (Array.isArray(row.content)) {
      const texts = row.content
        .filter((part): part is { type?: string; text?: string } => Boolean(part && typeof part === 'object'))
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .filter(Boolean);
      if (texts.length > 0) return texts.join(' ').trim();
    }
  }
  return '';
}

export function registerVoice(app: Hono, rawDb: PrismaClient, bridge?: HomeBridge, demo = false) {
  const gateway = createVoiceGateway(rawDb, bridge, demo);

  // OpenAI-compatible Model Discovery for yes999zc/home-mate
  app.get('/api/voice/v1/models', (c) => {
    return c.json({
      object: 'list',
      data: [
        { id: 'ai-life-butler', object: 'model', created: 1735689600, owned_by: 'ai-life' },
      ],
    });
  });

  // OpenAI-compatible Chat Completions endpoint for yes999zc/home-mate (LLM / Master Brain)
  app.post('/api/voice/v1/chat/completions', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const utterance = extractLastUserText(body.messages);
    const speakerId = c.req.header('x-hm-device-id')
      || c.req.header('x-voice-speaker')
      || (typeof body.user === 'string' ? body.user : undefined);
    const areaId = c.req.header('x-voice-area') || undefined;
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'ai-life-butler';
    const stream = body.stream === true;

    const result = await gateway.handle({
      utterance,
      source: 'homemate',
      speakerId,
      areaId,
      sessionId: speakerId || 'homemate',
      dispatchTts: false,
    });

    const id = `chatcmpl-${randomUUID()}`;
    const created = Math.floor(Date.now() / 1000);
    const content = result.replyText || '好的。';

    if (stream) {
      const encoder = new TextEncoder();
      const chunk1 = {
        id,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: { role: 'assistant', content }, finish_reason: null }],
      };
      const chunk2 = {
        id,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      };
      const sse = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk1)}\n\n`));
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk2)}\n\n`));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      });
      return new Response(sse, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
        },
      });
    }

    return c.json({
      id,
      object: 'chat.completion',
      created,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content },
          finish_reason: 'stop',
        },
      ],
      usage: { prompt_tokens: utterance.length, completion_tokens: content.length, total_tokens: utterance.length + content.length },
      ai_life: result,
    });
  });

  // Generic Voice Ingress for XiaoAI Bridge, HA Automation Webhook, iOS Shortcuts, and Built-in Web Simulator
  app.post('/api/voice/ingress', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const utterance = typeof body.utterance === 'string'
      ? body.utterance
      : typeof body.text === 'string'
        ? body.text
        : '';
    if (!utterance.trim()) return c.json({ error: '缺少语音文本 utterance' }, 400);

    const source = body.source === 'homemate' || body.source === 'ha_xiaoai' || body.source === 'webhook' || body.source === 'simulator'
      ? body.source
      : 'webhook';
    const result = await gateway.handle({
      utterance,
      source,
      speakerId: typeof body.speakerId === 'string' ? body.speakerId : undefined,
      areaId: typeof body.areaId === 'string' ? body.areaId : undefined,
      memberId: typeof body.memberId === 'string' ? body.memberId : undefined,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
      dispatchTts: body.dispatchTts === true,
      dryRunTts: body.dryRunTts === true || source === 'simulator',
    });
    return c.json(result);
  });

  // Owner Voice Configuration & Speaker Registry
  app.get('/api/voice/config', async (c) => {
    const [profile, speakers, areas, members] = await Promise.all([
      rawDb.profile.findUniqueOrThrow({ where: { id: 'local' } }),
      rawDb.voiceSpeaker.findMany({ orderBy: { name: 'asc' } }),
      rawDb.homeArea.findMany({ orderBy: { sortOrder: 'asc' } }),
      rawDb.member.findMany({ select: { id: true, name: true, username: true }, orderBy: { createdAt: 'asc' } }),
    ]);
    return c.json({
      voiceApiKeyConfigured: Boolean(profile.voiceApiKey),
      voiceApiKeyPreview: profile.voiceApiKey ? `${profile.voiceApiKey.slice(0, 6)}••••${profile.voiceApiKey.slice(-4)}` : '',
      speakers,
      areas,
      members,
    });
  });

  app.post('/api/voice/key/rotate', async (c) => {
    const key = `ailife_${randomBytes(18).toString('base64url')}`;
    await rawDb.profile.update({ where: { id: 'local' }, data: { voiceApiKey: key } });
    return c.json({ voiceApiKey: key });
  });

  app.post('/api/voice/speakers', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return c.json({ error: '请填写音箱名称' }, 400);
    const id = typeof body.id === 'string' && /^[A-Za-z0-9_-]{2,48}$/.test(body.id.trim())
      ? body.id.trim()
      : uid('spk');
    const mode = typeof body.mode === 'string' && SPEAKER_MODES.has(body.mode) ? body.mode : 'homemate';
    const created = await rawDb.voiceSpeaker.upsert({
      where: { id },
      create: {
        id,
        name: name.slice(0, 48),
        mode,
        haEntityId: typeof body.haEntityId === 'string' ? body.haEntityId.trim() : '',
        areaId: typeof body.areaId === 'string' ? body.areaId.trim() : '',
        defaultMemberId: typeof body.defaultMemberId === 'string' && body.defaultMemberId.trim() ? body.defaultMemberId.trim() : 'local',
        allowL1Voice: body.allowL1Voice !== false,
        allowL2Confirm: body.allowL2Confirm !== false,
        enabled: body.enabled !== false,
      },
      update: {
        name: name.slice(0, 48),
        mode,
        haEntityId: typeof body.haEntityId === 'string' ? body.haEntityId.trim() : '',
        areaId: typeof body.areaId === 'string' ? body.areaId.trim() : '',
        defaultMemberId: typeof body.defaultMemberId === 'string' && body.defaultMemberId.trim() ? body.defaultMemberId.trim() : 'local',
        allowL1Voice: body.allowL1Voice !== false,
        allowL2Confirm: body.allowL2Confirm !== false,
        enabled: body.enabled !== false,
      },
    });
    return c.json({ speaker: created });
  });

  app.delete('/api/voice/speakers/:id', async (c) => {
    await rawDb.voiceSpeaker.delete({ where: { id: c.req.param('id') } });
    return c.json({ ok: true });
  });

  app.post('/api/voice/tts-test', async (c) => {
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const text = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : '你好，AI 生活管家语音播报测试成功。';
    const haEntityId = typeof body.haEntityId === 'string' ? body.haEntityId.trim() : '';
    const profile = await rawDb.profile.findUniqueOrThrow({ where: { id: 'local' } });
    const result = await speakViaXiaoAi({
      base: profile.haBase,
      token: profile.haToken,
      haEntityId,
      text,
      dryRun: body.dryRun === true,
    });
    return c.json({ tts: result, text });
  });
}
