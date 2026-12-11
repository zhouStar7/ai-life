import { callService, DEFAULT_HA_BASE, homeError } from './home-assistant.js';

const lastBroadcastAt = new Map<string, number>();

export interface XiaoAiSpeakResult {
  dispatched: boolean;
  mode: 'ha_notify' | 'ha_text' | 'ha_miot' | 'simulated';
  reason?: string;
}

export function isInEchoWindow(haEntityId: string, windowMs = 3_000): boolean {
  if (!haEntityId) return false;
  const ts = lastBroadcastAt.get(haEntityId);
  return ts !== undefined && Date.now() - ts < windowMs;
}

export async function speakViaXiaoAi(input: {
  base?: string;
  token?: string;
  haEntityId?: string;
  text: string;
  dryRun?: boolean;
}): Promise<XiaoAiSpeakResult> {
  const cleanText = input.text.replace(/\s+/g, ' ').trim().slice(0, 240);
  if (!cleanText) return { dispatched: false, mode: 'simulated', reason: '播报内容为空' };
  if (input.dryRun || !input.token || !input.haEntityId) {
    return {
      dispatched: false,
      mode: 'simulated',
      reason: !input.token
        ? '未配置 Home Assistant 令牌（已以模拟播报返回）'
        : !input.haEntityId
          ? '未绑定 HA 小爱音箱播报实体（已以模拟播报返回）'
          : '模拟调试模式，未向真实音箱下发',
    };
  }

  const base = input.base || DEFAULT_HA_BASE;
  const entityId = input.haEntityId.trim();
  const domain = entityId.split('.')[0];

  try {
    if (domain === 'notify') {
      await callService(base, input.token, 'notify', 'send_message', entityId, {
        message: JSON.stringify([cleanText]),
      });
      lastBroadcastAt.set(entityId, Date.now());
      return { dispatched: true, mode: 'ha_notify' };
    }
    if (domain === 'text') {
      await callService(base, input.token, 'text', 'set_value', entityId, {
        value: JSON.stringify([cleanText]),
      });
      lastBroadcastAt.set(entityId, Date.now());
      return { dispatched: true, mode: 'ha_text' };
    }
    // Fallback for hass-xiaomi-miot media_player.* / speaker entity
    await callService(base, input.token, 'xiaomi_miot', 'intelligent_speaker', entityId, {
      text: cleanText,
      execute: false,
      silent: false,
    });
    lastBroadcastAt.set(entityId, Date.now());
    return { dispatched: true, mode: 'ha_miot' };
  } catch (error) {
    return { dispatched: false, mode: 'simulated', reason: homeError(error) };
  }
}
